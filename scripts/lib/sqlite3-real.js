/**
 * ============================================================
 * sqlite3-REAL — API-compatible shim of the `sqlite3` package,
 * backed by Node.js >= 22 built-in `node:sqlite` (DatabaseSync).
 * ------------------------------------------------------------
 * Purpose: the repo ships a NO-OP sqlite3 stub (scripts/stubs)
 * for load-tests; real DB-path tests (purchase success/failure,
 * saldo atomics, refund) need a REAL database without compiling
 * the native sqlite3 package. This shim speaks the exact
 * callback-style sqlite3 API used by webkuota.js / ppob.js:
 *
 *   const sqlite3 = require('sqlite3-real').verbose();
 *   const db = new sqlite3.Database(file);
 *   db.run(sql, params, function (err) { this.lastID; this.changes; });
 *   db.get(sql, params, (err, row) => {});
 *   db.all(sql, params, (err, rows) => {});
 *   db.exec(sql, cb); db.close(cb);
 * ============================================================
 */
const { DatabaseSync } = require('node:sqlite');

function SQLiteReal() {}
SQLiteReal.verbose = () => SQLiteReal;
SQLiteReal.OPEN_READONLY = 1;
SQLiteReal.OPEN_READWRITE = 2;
SQLiteReal.OPEN_CREATE = 4;
SQLiteReal.cached = { Database: null };
SQLiteReal.RunResult = class {};

SQLiteReal.Database = function (file, mode, cb) {
    if (typeof mode === 'function') { cb = mode; mode = undefined; }
    const real = new DatabaseSync(String(file), { open: true });

    function db() {}
    db.__file = file;

    db.exec = function (sql, cb) {
        try { real.exec(String(sql)); if (cb) cb(null); }
        catch (e) { if (cb) cb(e); else throw e; }
        return db;
    };

    db.run = function (sql, params, cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        const pp = Array.isArray(params) ? params : (params == null ? [] : [params]);
        try {
            // Multi-statement batch (no params) → exec path
            if (!pp.length && /;\s*\S/.test(String(sql))) {
                real.exec(String(sql));
                if (cb) cb.call({ lastID: 0, changes: 0 }, null);
                return db;
            }
            const stmt = real.prepare(String(sql));
            const res = stmt.run(...pp);
            const out = { lastID: Number(res.lastInsertRowid || 0), changes: Number(res.changes || 0) };
            if (cb) cb.call(out, null);
        } catch (e) {
            // Fallback: DDL statements (CREATE/ALTER/…) may reject prepare→run
            try {
                real.exec(String(sql));
                if (cb) cb.call({ lastID: 0, changes: 0 }, null);
            } catch (e2) {
                if (cb) cb(e2); else throw e2;
            }
        }
        return db;
    };

    db.get = function (sql, params, cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        const pp = Array.isArray(params) ? params : (params == null ? [] : [params]);
        try {
            const stmt = real.prepare(String(sql));
            const row = stmt.get(...pp);
            if (cb) cb(null, row === undefined ? undefined : row);
        } catch (e) { if (cb) cb(e); else throw e; }
        return db;
    };

    db.all = function (sql, params, cb) {
        if (typeof params === 'function') { cb = params; params = []; }
        const pp = Array.isArray(params) ? params : (params == null ? [] : [params]);
        try {
            const stmt = real.prepare(String(sql));
            const rows = stmt.all(...pp);
            if (cb) cb(null, rows || []);
        } catch (e) { if (cb) cb(e); else throw e; }
        return db;
    };

    db.close = function (cb) {
        try { real.close(); if (cb) cb(null); } catch (e) { if (cb) cb(e); }
        return db;
    };

    db.serialize = function (f) { if (f) f(); return db; };
    db.parallelize = function (f) { if (f) f(); return db; };
    db.configure = function () { return db; };
    db.on = function () { return db; };
    db.interrupt = function () { return db; };

    SQLiteReal.cached.Database = SQLiteReal.Database;
    if (typeof cb === 'function') cb(null);
    return db;
};

module.exports = SQLiteReal;
module.exports.default = SQLiteReal;
module.exports.sqlite3 = SQLiteReal;
