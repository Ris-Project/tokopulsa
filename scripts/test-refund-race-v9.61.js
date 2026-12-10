// ============================================================
// TES v9.61 — REFUND TIDAK BISA DOBEL (klaim atomik DB)
// Mereplikasi persis pola dbRun produksi (shim sqlite3-real,
// node:sqlite) lalu menembak skenario race:
//  A. 5 proses refund BERSAMAAN (pola lama vs pola baru)
//  B. Undo-refund saat sukses setelah refund (1→0)
//  C. Bonus referral 2 panggilan bersamaan (INSERT OR IGNORE + index unik)
//  D. Refund web (web_orders.saldo_refunded 0→1) + undo web
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const sqlite3 = require(path.join('/home/z/my-project/work/bot-gmail-buyer-main', 'scripts', 'lib', 'sqlite3-real.js')).verbose();

const dbFile = path.join(os.tmpdir(), 'test-refund-' + Date.now() + '.db');
const db = new sqlite3.Database(dbFile);

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => { if (err) return reject(err); resolve(row); });
    });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let ok = 0, gagal = 0;
function cek(nama, kondisi, detail) {
    if (kondisi) { ok++; console.log('  [LOLOS] ' + nama + (detail !== undefined ? ' — ' + detail : '')); }
    else { gagal++; console.log('  [GAGAL] ' + nama + (detail !== undefined ? ' — ' + detail : '')); }
}

async function main() {
    await new Promise((resExec, rejExec) => db.exec(`
        CREATE TABLE transactions (ref_id TEXT PRIMARY KEY, user_id INTEGER, harga_jual INTEGER, status TEXT, saldo_refunded INTEGER DEFAULT 0, updated_at TEXT);
        CREATE TABLE users (user_id INTEGER PRIMARY KEY, saldo INTEGER DEFAULT 0);
        CREATE TABLE referral_earnings (id INTEGER PRIMARY KEY AUTOINCREMENT, referrer_id INTEGER, referred_id INTEGER, transaction_ref TEXT, bonus INTEGER DEFAULT 0);
        CREATE TABLE web_orders (id INTEGER PRIMARY KEY, user_id INTEGER, harga INTEGER, status TEXT, saldo_refunded INTEGER DEFAULT 0, updated_at TEXT);
        CREATE TABLE web_users (id INTEGER PRIMARY KEY, saldo INTEGER DEFAULT 0);
        INSERT INTO users VALUES (111, 50000);
        INSERT INTO transactions VALUES ('REF1', 111, 10000, 'PENDING', 0, '');
        INSERT INTO web_users VALUES (7, 30000);
        INSERT INTO web_orders VALUES (42, 7, 15000, 'PROCESSING', 0, '');
    `, (e) => { if (e) return rejExec(e); resExec(); }));

    console.log('== A. Refund bersamaan 5 proses (simulasi tick + timeout + manual + cron + retry) ==');
    const HARGA = 10000;

    // --- Pola LAMA (bug): baca flag dulu, lalu kredit (check-then-act) ---
    async function refundLama() {
        const trx = await dbGet(`SELECT saldo_refunded FROM transactions WHERE ref_id = 'REF1'`);
        if (trx.saldo_refunded === 1) return;
        await sleep(5); // jendela race (await antara baca & tulis)
        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = 111`, [HARGA]);
        await dbRun(`UPDATE transactions SET saldo_refunded = 1 WHERE ref_id = 'REF1'`);
    }
    await Promise.all([refundLama(), refundLama(), refundLama(), refundLama(), refundLama()]);
    let u = await dbGet(`SELECT saldo FROM users WHERE user_id = 111`);
    cek('Pola LAMA terbukti BOCOR (saldo > harga, bukti bug)', u.saldo > 50000, 'saldo ' + u.saldo + ' (harusnya 60000)');

    // reset
    await dbRun(`UPDATE users SET saldo = 50000 WHERE user_id = 111`);
    await dbRun(`UPDATE transactions SET saldo_refunded = 0 WHERE ref_id = 'REF1'`);

    // --- Pola BARU (fix v9.61): klaim atomik UPDATE ... WHERE flag=0 ---
    async function refundBaru() {
        const claim = await dbRun(`UPDATE transactions SET saldo_refunded = 1, updated_at = CURRENT_TIMESTAMP WHERE ref_id = 'REF1' AND saldo_refunded = 0`);
        if (!(claim && claim.changes > 0)) return; // kalah klaim → dilewati
        await sleep(5);
        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = 111`, [HARGA]);
    }
    await Promise.all([refundBaru(), refundBaru(), refundBaru(), refundBaru(), refundBaru()]);
    u = await dbGet(`SELECT saldo FROM users WHERE user_id = 111`);
    cek('Pola BARU: saldo nambah PASTI sekali saja', u.saldo === 60000, 'saldo ' + u.saldo);
    const flag = await dbGet(`SELECT saldo_refunded FROM transactions WHERE ref_id = 'REF1'`);
    cek('Pola BARU: flag saldo_refunded = 1', flag.saldo_refunded === 1);

    // ulang 10 siklus "tick" — refund kedua dst harus NO-OP
    for (let i = 0; i < 10; i++) await refundBaru();
    u = await dbGet(`SELECT saldo FROM users WHERE user_id = 111`);
    cek('Pola BARU: 10 tick berikutnya TIDAK menambah saldo lagi', u.saldo === 60000, 'saldo tetap ' + u.saldo);

    console.log('== B. Undo-refund (sukses setelah refund) — 5 proses bersamaan ==');
    async function undoBaru() {
        const undo = await dbRun(`UPDATE transactions SET saldo_refunded = 0, updated_at = CURRENT_TIMESTAMP WHERE ref_id = 'REF1' AND saldo_refunded = 1`);
        if (!(undo && undo.changes > 0)) return;
        await sleep(3);
        await dbRun(`UPDATE users SET saldo = saldo - ? WHERE user_id = 111`, [HARGA]);
    }
    await Promise.all([undoBaru(), undoBaru(), undoBaru(), undoBaru(), undoBaru()]);
    u = await dbGet(`SELECT saldo FROM users WHERE user_id = 111`);
    cek('Undo atomik: saldo pulih PASTI sekali (60000-10000)', u.saldo === 50000, 'saldo ' + u.saldo);

    console.log('== C. Bonus referral 2-3 panggilan bersamaan ==');
    await dbRun(`DELETE FROM referral_earnings`);
    await dbRun(`CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_earnings_ref ON referral_earnings(transaction_ref)`);
    async function bonusBaru() {
        const ins = await dbRun(`INSERT OR IGNORE INTO referral_earnings (referrer_id, referred_id, transaction_ref, bonus) VALUES (222, 111, 'REF1', 2000)`);
        if (!(ins && ins.changes > 0)) return;
        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = 222`, [2000]);
    }
    await dbRun(`INSERT INTO users VALUES (222, 0)`);
    await Promise.all([bonusBaru(), bonusBaru(), bonusBaru()]);
    const ref = await dbGet(`SELECT saldo FROM users WHERE user_id = 222`);
    cek('Bonus referral cuma masuk 1x walau dipanggil bersamaan', ref.saldo === 2000, 'saldo referrer ' + ref.saldo);

    console.log('== D. Refund web + undo web (web_orders) ==');
    async function refundWebBaru() {
        const claim = await dbRun(`UPDATE web_orders SET saldo_refunded = 1, updated_at = ? WHERE id = 42 AND saldo_refunded = 0`, [new Date().toISOString()]);
        if (!(claim && claim.changes > 0)) return;
        await sleep(3);
        await dbRun(`UPDATE web_users SET saldo = saldo + ? WHERE id = 7`, [15000]);
    }
    await Promise.all([refundWebBaru(), refundWebBaru(), refundWebBaru(), refundWebBaru()]);
    let w = await dbGet(`SELECT saldo FROM web_users WHERE id = 7`);
    cek('Refund web 4 poll bersamaan: saldo web nambah 1x', w.saldo === 45000, 'saldo ' + w.saldo);
    async function undoWebBaru() {
        const undo = await dbRun(`UPDATE web_orders SET saldo_refunded = 0, updated_at = ? WHERE id = 42 AND saldo_refunded = 1`, [new Date().toISOString()]);
        if (!(undo && undo.changes > 0)) return;
        await dbRun(`UPDATE web_users SET saldo = MAX(0, saldo - ?) WHERE id = 7`, [15000]);
    }
    await Promise.all([undoWebBaru(), undoWebBaru()]);
    w = await dbGet(`SELECT saldo FROM web_users WHERE id = 7`);
    cek('Undo web atomik: saldo kembali sekali', w.saldo === 30000, 'saldo ' + w.saldo);

    console.log('\n== HASIL: ' + ok + ' LOLOS, ' + gagal + ' GAGAL ==');
    db.close();
    fs.unlinkSync(dbFile);
    process.exit(gagal ? 1 : 0);
}
main().catch(e => { console.error('TES ERROR:', e); process.exit(1); });
