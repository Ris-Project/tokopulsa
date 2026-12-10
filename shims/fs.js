// ============================================================
// fs shim (Virtual File System) untuk Cloudflare Workers
// ------------------------------------------------------------
// Workers tidak punya disk. Seluruh file bot (seting.json, kode,
// banner, backup zip, dump db) hidup di memori:
//   - Seed awal : shims/bundled-files.js (hasil generate-bundled.js)
//   - Persisten : DO storage (key "fs:<path>") utk file penting
//                 (seting.json, tema, fitur-status, banner custom,
//                 backup) — ditulis async tiap writeFileSync.
//   - Log       : hanya di memori (rotasi tetap jalan).
// API di Mirror API fs Node yang dipakai bot + telegraf.
// ============================================================
const stream = require('node:stream');

let __STATE = null;
let __VFS = new Map(); // key → Buffer
let __PENDING = []; // promise queue utk persist DO storage

function norm(p) {
  let s = String(p).replace(/\\/g, '/');
  s = s.replace(/^([A-Za-z]:)?\/+/, '/'); // windows drive + leading slash
  const parts = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

function toKey(p) {
  const n = norm(p);
  if (__VFS.has(n)) return n;
  // cocokkan suffix: /some/build/path/src/versi-bot.json → versi-bot.json
  for (const k of __VFS.keys()) {
    if (n.endsWith('/' + k)) return k;
  }
  return n;
}

function asBuffer(data, enc) {
  if (Buffer.isBuffer(data)) return Buffer.from(data);
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data && data.type === 'Buffer' && Array.isArray(data.data)) return Buffer.from(data.data);
  return Buffer.from(String(data), enc || 'utf8');
}

function persist(key) {
  const buf = __VFS.get(key);
  if (!__STATE) return; // sebelum boot (mis. saat bundling) — memori saja
  try {
    const p = __STATE.storage.put('fs:' + key, buf.toString('base64'));
    __PENDING.push(Promise.resolve(p).catch(() => {}));
  } catch (e) {}
}

// hook internal runtime (__setBackend/__preload/__flush/__seedBundled)
// dipasang di AKHIR file setelah module.exports — lihat bagian bawah.

// ---------- API fs Node yang dipakai ----------
function readFileSync(p, enc) {
  const key = toKey(p);
  if (!__VFS.has(key)) {
    const e = new Error('ENOENT: no such file or directory, open \'' + p + '\'');
    e.code = 'ENOENT';
    throw e;
  }
  const buf = __VFS.get(key);
  if (enc === 'utf8' || enc === 'utf-8' || enc === 'ascii' || enc === 'latin1') return buf.toString(enc);
  if (enc === 'base64' || enc === 'hex') return buf.toString(enc);
  if (enc && typeof enc === 'object' && enc.encoding) return buf.toString(enc.encoding);
  return Buffer.from(buf);
}

function writeFileSync(p, data, enc) {
  const key = toKey(p);
  __VFS.set(key, asBuffer(data, enc));
  persist(key);
}

function appendFileSync(p, data) {
  const key = toKey(p);
  const cur = __VFS.has(key) ? __VFS.get(key) : Buffer.alloc(0);
  let next = Buffer.concat([cur, asBuffer(data)]);
  // rotasi memori: log > 5 MB → simpan setengah terakhir
  if (next.length > 5 * 1024 * 1024) next = next.slice(next.length - 2 * 1024 * 1024);
  __VFS.set(key, next); // log tidak dipersistenkan ke storage
}

// 🟦 WORKERS: VFS tidak menyimpan entry direktori (seed hanya berisi file),
//    jadi path dianggap ada bila ada file di bawahnya (mis. 'banners-buyer/…'
//    ada → existsSync('/banners-buyer') harus true + isDirectory()).
function __hasChildren(key) {
  const prefix = key ? key + '/' : '';
  if (!prefix) return false;
  for (const k of __VFS.keys()) { if (k.startsWith(prefix)) return true; }
  return false;
}

function existsSync(p) {
  try { const k = toKey(p); return __VFS.has(k) || __hasChildren(k); } catch (e) { return false; }
}

function statSync(p) {
  const key = toKey(p);
  let isDir = false, buf = null;
  if (__VFS.has(key)) {
    buf = __VFS.get(key);
    isDir = buf.length === 0 && String(key).endsWith('/');
  } else if (__hasChildren(key)) {
    isDir = true; buf = Buffer.alloc(0);
  } else {
    const e = new Error('ENOENT: no such file or directory, stat \'' + p + '\'');
    e.code = 'ENOENT';
    throw e;
  }
  return {
    isFile: () => !isDir,
    isDirectory: () => isDir,
    size: buf.length,
    mtime: new Date(0),
    mtimeMs: 0,
    birthtime: new Date(0),
    ctime: new Date(0),
  };
}

function mkdirSync(p, opts) {
  const key = norm(p);
  if (!__VFS.has(key)) __VFS.set(key + '/', Buffer.alloc(0));
  return undefined;
}

function unlinkSync(p) { __VFS.delete(toKey(p)); }

function renameSync(oldP, newP) {
  const o = toKey(oldP), n = toKey(newP);
  if (__VFS.has(o)) { __VFS.set(n, __VFS.get(o)); __VFS.delete(o); persist(n); }
}

function copyFileSync(src, dest) {
  const s = toKey(src);
  if (!__VFS.has(s)) {
    const e = new Error('ENOENT: ' + src);
    e.code = 'ENOENT';
    throw e;
  }
  writeFileSync(dest, __VFS.get(s));
}

function readdirSync(p) {
  const base = norm(p);
  const seen = new Set();
  for (const k of __VFS.keys()) {
    if (base && !k.startsWith(base + '/')) continue;
    const rest = base ? k.slice(base.length + 1) : k;
    if (!rest) continue;
    seen.add(rest.split('/')[0]);
  }
  return Array.from(seen);
}

function createReadStream(p, opts) {
  let buf;
  try { buf = readFileSync(p); } catch (e) {
    // node fs: error async via stream event; di sini throw sync cukup utk pola bot
    throw e;
  }
  const s = stream.Readable.from([buf]);
  s.path = String(p);
  return s;
}

function createWriteStream(p) {
  const key = toKey(p);
  const chunks = [];
  const W = stream.Writable;
  const ws = new W({
    write(chunk, enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    },
    final(cb) { __VFS.set(key, Buffer.concat(chunks)); persist(key); cb(); },
  });
  ws.path = String(p);
  return ws;
}

function realpathSync(p) { return '/' + norm(p); }
function realpath(p, cb) {
  const v = '/' + norm(p);
  if (typeof cb === 'function') { cb(null, v); return; }
  return Promise.resolve(v);
}

function rmSync(p, opts) {
  const n = norm(p);
  for (const k of Array.from(__VFS.keys())) if (k === n || k.startsWith(n + '/')) __VFS.delete(k);
}

// 🟦 WORKERS: fd API minimal (dibutuhkan adm-zip writeZip -> writeFileTo:
//    openSync/writeSync/closeSync/chmodSync, plus versi callback).
const __FD = new Map();
let __FD_NEXT = 100;

function openSync(p, flags, mode) {
  const key = toKey(p);
  const fl = String(flags || 'r');
  let buf;
  if (fl.startsWith('r')) {
    if (!__VFS.has(key)) { const e = new Error('ENOENT: no such file or directory, open \'' + p + '\''); e.code = 'ENOENT'; throw e; }
    buf = Buffer.from(__VFS.get(key));
  } else if (fl.startsWith('a')) {
    buf = __VFS.has(key) ? Buffer.from(__VFS.get(key)) : Buffer.alloc(0);
  } else {
    buf = Buffer.alloc(0); // 'w'/'w+' — buat/timpa
  }
  const fd = __FD_NEXT++;
  __FD.set(fd, { key, buf, pos: 0, append: fl.startsWith('a') });
  return fd;
}

function writeSync(fd, data, off, len, pos) {
  const h = __FD.get(Number(fd));
  if (!h) { const e = new Error('EBADF: bad file descriptor'); e.code = 'EBADF'; throw e; }
  const src = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  const offI = (off === undefined || off === null || off < 0) ? 0 : Math.min(off, src.length);
  let lenI = (len === undefined || len === null || len < 0) ? src.length - offI : Math.min(len, src.length - offI);
  let at;
  if (pos === undefined || pos === null || pos < 0) { at = h.append ? h.buf.length : h.pos; h.pos = at + lenI; }
  else { at = pos; }
  if (at + lenI > h.buf.length) {
    const nb = Buffer.alloc(at + lenI);
    h.buf.copy(nb, 0);
    h.buf = nb;
  }
  src.copy(h.buf, at, offI, offI + lenI);
  return lenI;
}

function closeSync(fd) {
  const h = __FD.get(Number(fd));
  if (!h) { const e = new Error('EBADF: bad file descriptor'); e.code = 'EBADF'; throw e; }
  __FD.delete(Number(fd));
  __VFS.set(h.key, h.buf);
  persist(h.key);
}

function chmodSync(p, mode) { /* VFS tanpa permission — no-op */ }

function chmod(p, mode, cb) { if (typeof cb === 'function') cb(null); return Promise.resolve(); }

function open(p, flags, mode, cb) {
  const cbFn = typeof mode === 'function' ? mode : cb;
  try {
    const fd = openSync(p, flags, typeof mode === 'function' ? undefined : mode);
    if (cbFn) cbFn(null, fd);
    return fd;
  } catch (e) { if (cbFn) cbFn(e); else throw e; }
}

function write(fd, data, off, len, pos, cb) {
  const args = Array.prototype.slice.call(arguments);
  const cbFn = typeof args[args.length - 1] === 'function' ? args.pop() : undefined;
  try { const n = writeSync.apply(null, args); if (cbFn) cbFn(null, n); return n; }
  catch (e) { if (cbFn) cbFn(e); else throw e; }
}

function close(fd, cb) {
  try { closeSync(Number(fd)); if (typeof cb === 'function') cb(null); }
  catch (e) { if (typeof cb === 'function') cb(e); else throw e; }
}

function readdir(p, cb) {
  try { const list = readdirSync(p); if (typeof cb === 'function') cb(null, list); return list; }
  catch (e) { if (typeof cb === 'function') cb(e); else throw e; }
}

// ---------- promisify-style async (fs.promises / callback) ----------
async function readP(p, enc) { return readFileSync(p, enc); }
async function writeP(p, data, enc) { return writeFileSync(p, data, enc); }
async function statP(p) { return statSync(p); }
async function unlinkP(p) { return unlinkSync(p); }
async function mkdirP(p, o) { return mkdirSync(p, o); }
async function readFileCb(p, enc, cb) {
  const cbFn = typeof enc === 'function' ? enc : cb;
  try {
    const r = readFileSync(p, typeof enc === 'string' ? enc : undefined);
    if (cbFn) cbFn(null, r);
    return r;
  } catch (e) { if (cbFn) cbFn(e); else throw e; }
}
function appendFile(p, data, cb) {
  try { appendFileSync(p, data); if (typeof cb === 'function') cb(null); }
  catch (e) { if (typeof cb === 'function') cb(e); }
}

const promises = {
  readFile: readP, writeFile: writeP, appendFile: async (p, d) => appendFileSync(p, d),
  stat: statP, unlink: unlinkP, mkdir: mkdirP, rm: async (p, o) => rmSync(p, o),
  realpath, copyFile: async (a, b) => copyFileSync(a, b), rename: async (a, b) => renameSync(a, b),
  readdir: async (p) => readdirSync(p), access: async (p) => { if (!existsSync(p)) throw new Error('ENOENT'); },
};

module.exports = {
  // api sinkron
  readFileSync, writeFileSync, appendFileSync, existsSync, statSync, mkdirSync,
  unlinkSync, renameSync, copyFileSync, readdirSync, createReadStream, createWriteStream,
  realpathSync, rmSync, rmdirSync: (p) => unlinkSync(p),
  // 🟦 WORKERS: modul yang require("fs/promises") langsung (mis. telegraf
  //    attachFormMedia -> promises_1.realpath) mendapat module.exports ini
  //    sebagai keseluruhan — realpath & stat harus ada di level atas.
  realpath,
  // 🟦 WORKERS: fd API minim + chmod utk adm-zip writeZip (writeFileTo)
  chmodSync, openSync, writeSync, closeSync,
  chmod, open, write, close, readdir,
  accessSync: (p) => { if (!existsSync(p)) throw new Error('ENOENT: ' + p); },
  // api async / callback
  readFile: readFileCb, writeFile: (p, d, enc, cb) => {
    const cbFn = typeof enc === 'function' ? enc : cb;
    try { writeFileSync(p, d, typeof enc === 'string' ? enc : undefined); if (cbFn) cbFn(null); }
    catch (e) { if (cbFn) cbFn(e); else throw e; }
  },
  appendFile,
  exists: (p, cb) => { const v = existsSync(p); if (cb) cb(v); return v; },
  stat: (p, cb) => { try { const s = statSync(p); if (cb) cb(null, s); return Promise.resolve(s); } catch (e) { if (cb) cb(e); return Promise.reject(e); } },
  unlink: (p, cb) => { try { unlinkSync(p); if (cb) cb(null); } catch (e) { if (cb) cb(e); } },
  mkdir: (p, o, cb) => { const cbFn = typeof o === 'function' ? o : cb; try { mkdirSync(p); if (cbFn) cbFn(null); } catch (e) { if (cbFn) cbFn(e); } },
  // lain-lain
  promises,
  constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 },
  Stats: class Stats {},
};
// hook internal runtime (jangan dihapus — dipakai shims/runtime.js)
module.exports.__setBackend = function (state) { __STATE = state; };
module.exports.__preload = async function () {
  if (!__STATE) return;
  try {
    const entries = await __STATE.storage.list({ prefix: 'fs:' });
    for (const [k, v] of entries) {
      try { __VFS.set(k.slice(3), Buffer.from(String(v), 'base64')); } catch (e) {}
    }
  } catch (e) {}
};
module.exports.__flush = async function () {
  const pend = __PENDING;
  __PENDING = [];
  await Promise.allSettled(pend);
};
module.exports.__seedBundled = function (map) {
  for (const [k, b64] of Object.entries(map || {})) __VFS.set(k, Buffer.from(b64, 'base64'));
};
module.exports.__vfs = __VFS;
module.exports.default = module.exports;
