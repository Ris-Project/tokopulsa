// ============================================================
// sqlite3 (callback API) shim — dibackend singleton DO SQLite yang sama
// dengan shim better-sqlite3. Dipakai app.js untuk cek integritas DB
// & baca data backup (OPEN_READONLY).
// ============================================================
const BS = require('./better-sqlite3.js');

function makeDb(file, mode, cb) {
  const db = new BS(file || 'database.db');
  const api = {
    all(sql, params, cbFn) {
      const c = typeof params === 'function' ? params : cbFn;
      const p = typeof params === 'function' ? [] : params || [];
      try {
        const rows = db.prepare(sql).all(...p);
        if (c) c(null, rows);
        return api;
      } catch (e) { if (c) c(e); return api; }
    },
    get(sql, params, cbFn) {
      const c = typeof params === 'function' ? params : cbFn;
      const p = typeof params === 'function' ? [] : params || [];
      try {
        const row = db.prepare(sql).get(...p);
        if (c) c(null, row);
        return api;
      } catch (e) { if (c) c(e); return api; }
    },
    run(sql, params, cbFn) {
      const c = typeof params === 'function' ? params : cbFn;
      const p = typeof params === 'function' ? [] : params || [];
      try {
        const info = db.prepare(sql).run(...p);
        // 🟩 FIX: konvensi npm sqlite3 — callback dipanggil dengan `this` =
        //   { lastID, changes }. Tanpa ini, kode yang membaca `this.lastID`
        //   (mis. dbRun di modules/ppob.js) crash "Cannot read properties
        //   of undefined (reading 'lastID')".
        if (c) c.call({ lastID: Number(info.lastInsertRowid) || 0, changes: Number(info.changes) || 0 }, null);
        return api;
      } catch (e) { if (c) c(e); return api; }
    },
    exec(sql, cbFn) { try { db.exec(sql); if (cbFn) cbFn(null); } catch (e) { if (cbFn) cbFn(e); } return api; },
    close(cbFn) { try { db.close(); if (cbFn) cbFn(null); } catch (e) { if (cbFn) cbFn(e); } return api; },
    serialize(fn) { if (fn) fn(); return api; },
    parallelize(fn) { if (fn) fn(); return api; },
    configure: () => api,
    on: () => api,
  };
  return api;
}

function sqlite3() {}
sqlite3.verbose = () => sqlite3;
sqlite3.Database = function (file, mode, cb) {
  const cbFn = typeof mode === 'function' ? mode : cb;
  if (cbFn) { try { const d = makeDb(file, mode); cbFn(null); return d; } catch (e) { cbFn(e); return {}; } }
  return makeDb(file, mode);
};
sqlite3.OPEN_READONLY = 1;
sqlite3.OPEN_READWRITE = 2;
sqlite3.OPEN_CREATE = 4;
sqlite3.OPEN_FULLMUTEX = 0x00010000;
sqlite3.OPEN_SHAREDCACHE = 0x00020000;
sqlite3.OPEN_PRIVATECACHE = 0x00040000;
sqlite3.OPEN_URI = 0x00000040;
sqlite3.cached = { Database: sqlite3.Database };
sqlite3.RunResult = class {};

module.exports = sqlite3;
module.exports.default = sqlite3;
module.exports.sqlite3 = sqlite3;
