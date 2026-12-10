// ============================================================
// better-sqlite3 shim untuk Cloudflare Workers
// ------------------------------------------------------------
// Menggantikan modul native better-sqlite3 dengan API yang sama,
// dibackend oleh Durable Object SQLite storage (state.storage.sql)
// yang synchron — persis seperti better-sqlite3.
//
// - Semua `new Database("database.db")` → SATU singleton (database utama).
// - Path lain (file backup sementara .db) → pseudo-DB in-memory baca-saja
//   dari dump JSON yang ditulis db.backup() (fitur backup di Workers).
// - db.backup(path) → ekspor semua tabel ke JSON (format file .db SQLite
//   tidak bisa dibuat di Workers), tetap bisa diunduh admin via Telegram.
// - PRAGMA WAL/busy_timeout dll → no-op (DO SQLite mengatur sendiri).
// ============================================================

// state di-set oleh runtime.js saat boot (dipasang di bawah, setelah
// module.exports = Database, agar tidak tertimpa assignment)

function sql() {
  if (!__STATE) throw new Error('[sqlite-shim] belum di-init (backend DO belum di-set)');
  return __STATE.storage.sql;
}

// ---------- helper SQL ----------
function convertParam(v) {
  if (v === undefined) return null;
  if (v === null) return null;
  const t = typeof v;
  if (t === 'boolean') return v ? 1 : 0;
  if (t === 'number' || t === 'string') return v;
  if (t === 'bigint') return v > Number.MAX_SAFE_INTEGER ? v.toString() : Number(v);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof ArrayBuffer) return v;
  if (ArrayBuffer.isView(v)) {
    // Buffer / Uint8Array → ArrayBuffer (blob)
    return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
  }
  return String(v);
}

// pecah string multi-statement (hormati string literal)
function splitStatements(sqlText) {
  const out = [];
  let cur = '';
  let inStr = false;
  for (let i = 0; i < sqlText.length; i++) {
    const c = sqlText[i];
    if (inStr) {
      cur += c;
      if (c === "'") {
        if (sqlText[i + 1] === "'") { cur += "'"; i++; }
        else inStr = false;
      }
      continue;
    }
    if (c === "'") { inStr = true; cur += c; continue; }
    if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// urai placeholder bernama ($x/:x/@x) + objek → daftar param posisi
function bindParams(sqlText, params) {
  if (!Array.isArray(params)) {
    if (params && typeof params === 'object') {
      const names = [];
      const re = /[$:@][A-Za-z0-9_]+/g;
      let m;
      // lewati string literal dulu
      let cleaned = '';
      let inStr = false;
      for (const ch of sqlText) {
        if (ch === "'") inStr = !inStr;
        cleaned += inStr ? ' ' : ch;
      }
      inStr = false;
      while ((m = re.exec(cleaned)) !== null) names.push(m[0].slice(1));
      return { text: sqlText, args: names.map((n) => convertParam(params[n])) };
    }
    params = params === undefined || params === null ? [] : [params];
  }
  return { text: sqlText, args: params.map(convertParam) };
}

function execOne(text, args) {
  const cursor = sql().exec(text, ...args);
  const rows = cursor.toArray();
  return { rows, rowsWritten: cursor.rowsWritten || 0, rowsRead: cursor.rowsRead || 0 };
}

// ---------- Statement ----------
class Statement {
  constructor(text, ns) {
    // 🟩 MERGE-3BOT: rewrite nama tabel utk database ber-namespace (ppob_)
    this.__text = ns ? __nsRewriteSql(text, ns) : String(text);
    this.__isInsert = /^\s*(INSERT|REPLACE)\b/i.test(this.__text);
    this.reading = false;
  }
  __exec(params) {
    const { text, args } = bindParams(this.__text, params);
    return execOne(text, args);
  }
  run(...params) {
    const res = this.__exec(params);
    let lastInsertRowid = 0;
    if (this.__isInsert) {
      try { lastInsertRowid = Number(sql().exec('SELECT last_insert_rowid() AS id').toArray()[0].id) || 0; }
      catch (e) { lastInsertRowid = 0; }
    }
    return { changes: res.rowsWritten, lastInsertRowid, nativeInfo: undefined };
  }
  get(...params) {
    const res = this.__exec(params);
    return res.rows.length ? res.rows[0] : undefined;
  }
  all(...params) {
    return this.__exec(params).rows;
  }
  raw() { // mode raw tidak dipakai kode bot; sediakan minimal
    const self = this;
    return {
      get(...p) { const r = self.__exec(p); return r.rows.length ? Object.values(r.rows[0]) : undefined; },
      all(...p) { return self.__exec(p).rows.map((o) => Object.values(o)); },
    };
  }
  iterate(...params) {
    const rows = this.all(...params);
    let i = 0;
    return { [Symbol.iterator]() { return { next: () => (i < rows.length ? { value: rows[i++], done: false } : { value: undefined, done: true }) }; } };
  }
}

// ---------- pseudo-DB dari dump JSON (untuk file backup sementara) ----------
function pseudoDbFromFile(p) {
  const FS = require('./fs.js');
  let data = null;
  try { data = JSON.parse(FS.readFileSync(p, 'utf8')); } catch (e) { return null; }
  const tables = data && data.tables ? data.tables : null;
  if (!tables) return null;
  const getTable = (name) => (Array.isArray(tables[name]) ? tables[name] : []);
  return {
    __pseudo: true,
    prepare(text) {
      const t = text.replace(/\s+/g, ' ').trim();
      const countMatch = t.match(/^SELECT COUNT\(\*\) as c FROM (\S+)$/i) || t.match(/^SELECT COUNT\(\*\) as c FROM [`"']?(\w+)[`"']?$/i);
      const sumMatch = t.match(/^SELECT COALESCE\(SUM\((\w+)\), 0\) as s FROM (\S+)$/i);
      return {
        get(...args) {
          if (countMatch) {
            const name = countMatch[1].replace(/["'`]/g, '');
            return { c: getTable(name).length };
          }
          if (sumMatch) {
            const name = sumMatch[2].replace(/["'`]/g, '');
            const col = sumMatch[1];
            const s = getTable(name).reduce((acc, row) => acc + (Number(row[col]) || 0), 0);
            return { s };
          }
          return undefined;
        },
        all() { return []; },
        run() { return { changes: 0 }; },
      };
    },
    exec() {},
    pragma() { return []; },
    close() {},
  };
}

// ---------- Database ----------
// 🟩 MERGE-3BOT: NAMESPACING DATABASE PPOB
//   Semua tabel di Workers hidup dalam SATU SQLite Durable Object.
//   Tabel Gmail/Buyer (database.db) & PPOB (data-db/database.db) saling
//   bertabrakan (dua-duanya punya tabel "users" & "bot_settings"), jadi
//   Database yang dibuka dengan path di folder "data-db" otomatis di-
//   PREFIX-kan "ppob_" pada SEMUA nama tabel (rewrite SQL di shim —
//   logika ppob.js TIDAK diubah).
const __NS_EXCLUDE = new Set(['sqlite_master', 'sqlite_sequence', 'sqlite_temp_master', 'sqlite_stat1']);
function __nsSegRewrite(seg, ns) {
  let r = seg;
  // CREATE TABLE [IF NOT EXISTS] name | ALTER TABLE name | DROP TABLE [IF EXISTS] name
  r = r.replace(/\b(CREATE\s+(?:TEMP|TEMPORARY)?\s*TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?)("?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (m, a, q, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q);
  // 🟩 FIX-WEBKUOTA: CREATE [UNIQUE] INDEX <nama> ON <tabel> — dulu TIDAK di-
  //   rewrite sehingga di DB namespace (data-db → ppob_) index gagal dengan
  //   "no such table: main.<tabel>: SQLITE_ERROR" saat boot webkuota di
  //   Durable Object (tabelnya sudah jadi ppob_<tabel>, target index tidak).
  r = r.replace(/\b(CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[A-Za-z_][A-Za-z0-9_]*\s+ON\s+)("?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (m, a, q, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q);
  r = r.replace(/\b(ALTER\s+TABLE\s+)("?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (m, a, q, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q);
  r = r.replace(/\b(DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?)("?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (m, a, q, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q);
  // FROM name / INTO name / JOIN name (UPDATE khusus pola "UPDATE name SET ...")
  r = r.replace(/\b(FROM|INTO|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    (m, kw, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : kw + ' ' + ns + name);
  r = r.replace(/\bUPDATE\s+([A-Za-z_][A-Za-z0-9_]*)\s+SET\b/gi,
    (m, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : 'UPDATE ' + ns + name + ' SET');
  // PRAGMA table_info(name)
  r = r.replace(/\b(PRAGMA\s+table_info\s*\(\s*)("?)([A-Za-z_][A-Za-z0-9_]*)\2(\s*\))/gi,
    (m, a, q, name, b) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q + b);
  // 🟩 MERGE-3BOT FIX-BULKADD: REFERENCES name (target FOREIGN KEY) ikut
  //   di-prefix — kalau tidak, FK menunjuk tabel asli yang tidak ada di
  //   namespace -> "no such table: main.<tabel>" saat INSERT dgn FK ON.
  r = r.replace(/\b(REFERENCES\s+)("?)([A-Za-z_][A-Za-z0-9_]*)\2/gi,
    (m, a, q, name) => (__NS_EXCLUDE.has(name.toLowerCase()) || name.toLowerCase().startsWith('ppob_')) ? m : a + q + ns + name + q);
  return r;
}
function __nsRewriteSql(sqlText, ns) {
  if (!ns) return sqlText;
  const s = String(sqlText);
  let out = '';
  let seg = '';
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") {
      if (inStr && s[i + 1] === "'") { seg += "''"; i++; continue; }
      // kutip buka/tutup: proses segmen non-literal yang sudah terkumpul
      out += inStr ? seg : __nsSegRewrite(seg, ns);
      seg = '';
      inStr = !inStr;
      out += c;
      continue;
    }
    seg += c;
  }
  out += inStr ? seg : __nsSegRewrite(seg, ns);
  return out;
}

class Database {
  constructor(pathOrOptions, options) {
    let p = pathOrOptions;
    if (p && typeof p === 'object') { options = p; p = undefined; }
    this.__path = String(p || 'database.db');
    this.__opts = options || {};
    this.__pseudo = null;
    const norm = this.__path.replace(/\\/g, '/').replace(/^\.\//, '');
    // 🟩 MERGE-3BOT: path di folder data-db/ -> namespace prefix ppob_
    this.__ns = /(^|\/)data-db\//i.test(norm) ? 'ppob_' : null;
    // hanya file database utama yang nyata; file lain (backup sementara)
    // dibaca dari dump JSON bila ada
    if (norm.endsWith('database.db') || norm === ':main:' || !/\.(db|sqlite|sqlite3)$/i.test(norm)) {
      if (!/\.(db|sqlite|sqlite3)$/i.test(norm) && norm !== ':main:') {
        // path tanpa ekstensi .db → anggap database utama juga (pola 'database.db' relatif)
        if (!/database/i.test(norm)) { const pseudo = pseudoDbFromFile(norm); if (pseudo) { this.__pseudo = pseudo; this.open = true; return; } }
      }
      this.__main = true;
    } else {
      const pseudo = pseudoDbFromFile(norm);
      if (pseudo) this.__pseudo = pseudo;
      else {
        // di Workers file .db lain tidak ada → DB kosong (query menghasilkan undefined)
        this.__main = false;
        this.__empty = true;
      }
    }
    this.open = true;
    if (this.__main && __ENV && __ENV.__ensureSeeded) __ENV.__ensureSeeded();
  }

  prepare(text) {
    if (this.__pseudo) return this.__pseudo.prepare(text);
    if (this.__empty) {
      const empty = { get: () => undefined, all: () => [], run: () => ({ changes: 0 }), iterate: function* () {}, raw: () => ({ get: () => undefined, all: () => [] }) };
      return empty;
    }
    return new Statement(text, this.__ns);
  }

  exec(sqlText) {
    if (this.__pseudo) return this.__pseudo.exec(sqlText);
    for (const s of splitStatements(String(sqlText))) {
      sql().exec(__nsRewriteSql(s, this.__ns));
    }
    return this;
  }

  pragma(source, options) {
    if (this.__pseudo) return this.__pseudo.pragma(source);
    const s = String(source).trim().toLowerCase();
    const val = (k) => [{ [k]: 'ok' }];
    if (s.startsWith('quick_check') || s.startsWith('integrity_check')) return [{ quick_check: 'ok' }];
    if (s.startsWith('wal_checkpoint')) return [{ busy: 0, log: 0, checkpointed: 0 }];
    if (s.startsWith('journal_mode')) return [{ journal_mode: 'wal' }];
    if (s.startsWith('table_info')) {
      try {
        const name = s.match(/table_info\((.+)\)/)[1].replace(/["']/g, '');
        return sql().exec(`PRAGMA table_info("${this.__ns || ''}${name}")`).toArray();
      } catch (e) { return []; }
    }
    return []; // set pragma (foreign_keys, cache_size, dll) → no-op
  }

  transaction(fn) {
    const db = this;
    return function (...args) {
      let began = false;
      try { sql().exec('BEGIN'); began = true; } catch (e) { began = false; }
      try {
        const r = fn.apply(null, args);
        if (began) { try { sql().exec('COMMIT'); } catch (e) {} }
        return r;
      } catch (e) {
        if (began) { try { sql().exec('ROLLBACK'); } catch (e2) {} }
        throw e;
      }
    };
  }

  async backup(destPath, options) {
    // Ekspor tabel → JSON (format .db SQLite tidak dapat dibuat di Workers)
    const FS = require('./fs.js');
    const tables = {};
    const names = sql().exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").toArray().map((r) => r.name);
    for (const n of names) tables[n] = sql().exec(`SELECT * FROM "${n}"`).toArray();
    FS.writeFileSync(destPath, JSON.stringify({ format: 'bot-gmail-buyer-workers-db-dump', version: 1, exported_at: new Date().toISOString(), tables }, null, 1));
    return { success: true };
  }

  close() { this.open = false; }
  get inTransaction() { return false; }
  function() { return () => {}; }
  aggregate() { return this; }
}

module.exports = Database;
// hook internal runtime — dipasang SETELAH module.exports agar tidak tertimpa
let __STATE = null;
let __ENV = null;
Database.__setBackend = function (state, env) {
  __STATE = state;
  __ENV = env;
};
module.exports.default = Database;
module.exports.Database = Database;
module.exports.constants = { SQLITE_OPEN_READONLY: 1, SQLITE_OPEN_READWRITE: 2, SQLITE_OPEN_CREATE: 4, SQLITE_OPEN_FULLMUTEX: 0x00010000 };

// Dump seluruh isi DB → objek {tables:{nama:[rows]}} (sinkron, dipakai
// fitur backup GLOBAL di Workers karena database.db bukan file fisik)
module.exports.__dumpSync = function () {
  const names = sql().exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").toArray().map((r) => r.name);
  const tables = {};
  for (const n of names) {
    try { tables[n] = sql().exec(`SELECT * FROM "${n}"`).toArray(); } catch (e) { tables[n] = []; }
  }
  return { format: 'bot-gmail-buyer-workers-db-dump', version: 1, exported_at: new Date().toISOString(), tables };
};

// 🟩 [RESTORE-WORKERS] Pulihkan dump {format, version, tables:{nama:[rows]}}
//    ke DO SQLite (pasangan __dumpSync) — dipakai alur RESTORE GLOBAL dari
//    app.js. Aturan:
//    - tabel SUDAH ada   -> isi lama dihapus, baris backup dimasukkan ulang
//    - tabel BELUM ada   -> dibuat otomatis dari kolom baris backup
//      (tanpa tipe ketat — SQLite dynamic typing; PRIMARY KEY/INDEX yang
//      dibuat kode bot saat boot tetap aman karena CREATE IF NOT EXISTS)
//    - tabel kosong dlm backup -> dihapus isinya juga (fidelity penuh)
//    Semua nilai lewat binding '?' (convertParam) — anti SQL injection &
//    aman utk string berisi quote/newline. Transaksi per tabel (BEGIN/COMMIT).
module.exports.__restoreSync = function (dump, opts) {
  opts = opts || {};
  if (!dump || dump.format !== 'bot-gmail-buyer-workers-db-dump' || !dump.tables || typeof dump.tables !== 'object') {
    throw new Error('format dump tidak dikenali (bukan bot-gmail-buyer-workers-db-dump)');
  }
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  const existing = new Set(sql().exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").toArray().map((r) => r.name));
  const skip = new Set(Array.isArray(opts.skipTables) ? opts.skipTables : []);
  const summary = { tablesRestored: 0, tablesCreated: [], tablesEmptied: 0, rowsInserted: 0 };
  for (const name of Object.keys(dump.tables)) {
    if (skip.has(name)) continue;
    if (!/^[A-Za-z0-9_]+$/.test(name)) continue; // hanya nama tabel polos (anti-injection via nama)
    const rows = Array.isArray(dump.tables[name]) ? dump.tables[name] : [];
    if (!existing.has(name)) {
      // buat tabel dari gabungan kolom baris backup (butuh >= 1 baris utk tahu kolom)
      const cols0 = [];
      for (const r of rows) for (const k of Object.keys(r)) if (!cols0.includes(k)) cols0.push(k);
      if (!cols0.length) { summary.tablesEmptied++; continue; }
      sql().exec(`CREATE TABLE ${q(name)} (${cols0.map(q).join(', ')})`);
      summary.tablesCreated.push(name);
      existing.add(name);
    }
    sql().exec('BEGIN');
    try {
      sql().exec(`DELETE FROM ${q(name)}`);
      if (rows.length) {
        // kolom = union kunci semua baris (urut stabil: baris pertama dulu)
        const cols = [];
        for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
        const insText = `INSERT INTO ${q(name)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
        for (const r of rows) {
          execOne(insText, cols.map((c) => convertParam(r[c])));
          summary.rowsInserted++;
        }
      } else {
        summary.tablesEmptied++;
      }
      sql().exec('COMMIT');
      summary.tablesRestored++;
    } catch (e) {
      try { sql().exec('ROLLBACK'); } catch (e2) {}
      throw e;
    }
  }
  return summary;
};
