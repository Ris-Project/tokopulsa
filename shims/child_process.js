// ============================================================
// child_process shim (Workers)
// ------------------------------------------------------------
// spawn() asli dipakai untuk membuat zip backup via proses node
// terpisah — di Workers digantikan zip in-process (patch app.js),
// jadi shim ini hanya pengaman: segera emit 'error'+'close' agar
// pemanggil tidak menggantung.
// ============================================================
const { EventEmitter } = require('node:events');

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 0;
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  const noopEE = () => {
    const e = new EventEmitter();
    e.on = () => e; // tidak ada data
    return e;
  };
  child.stdout = noopEE();
  child.stderr = noopEE();
  child.stdin = { write: () => {}, end: () => {}, destroy: () => {} };
  child.stdout.on = () => {};
  child.stderr.on = () => {};
  setImmediate(() => {
    child.emit('error', new Error('[child_process] spawn tidak didukung di Cloudflare Workers'));
    child.emit('close', 1, null);
  });
  return child;
}

module.exports = {
  spawn: () => fakeChild(),
  exec: (cmd, cb) => { if (cb) cb(new Error('[child_process] exec tidak didukung di Workers'), '', ''); },
  execFile: (f, args, cb) => { if (cb) cb(new Error('[child_process] execFile tidak didukung di Workers'), '', ''); },
  spawnSync: () => ({ status: 1, error: new Error('[child_process] spawnSync tidak didukung di Workers') }),
  fork: () => fakeChild(),
};
module.exports.default = module.exports;
