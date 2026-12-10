// ============================================================
// TEST PEMBELIAN WEB (SUKSES & GAGAL) — jalur NYATA dgn DB SQLite asli
// ------------------------------------------------------------
// Memuat webkuota.js langsung (bukan stub no-op) dengan sqlite3 shim
// berbasis node:sqlite → semua path pembelian dijalankan sungguhan:
//   1) SUKSES    : saldo cukup → potong saldo → H2H "SUKSES" → order
//                  SUCCESS + SN, saldo tetap terpotong, mirror + notif
//   2) GAGAL-1   : saldo kurang → ditolak atomik, saldo tidak berubah
//   3) GAGAL-2   : H2H "GAGAL" → konfirmasi 2x → order FAILED +
//                  AUTO-REFUND saldo kembali, mirror + notif gagal
//   4) GAGAL-3   : H2H pending > 60 dtk (timeout) → FAILED + refund
//   5) UNMASK    : /api/me mengembalikan nomor HP PENUH (tanpa ***)
//   6) QRIS      : gateway belum diisi → pesan error jelas
// Jalankan: node scripts/test-web-purchase.js
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

// DB uji di folder sementara (tidak menyentuh data-db asli)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-purchase-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true }); // DB_FILE = TMP/data-db/database.db
const AXIOS_STUB = require('/home/z/my-project/scripts/stubs/node_modules/axios');
const sqlite3Real = require('./lib/sqlite3-real');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---- bot palsu: rekam notifikasi admin ----
const notifications = [];
const fakeBot = { telegram: { sendMessage: async (id, text) => { notifications.push(text); } } };

// ---- muat webkuota langsung dengan CTX minimal ----
process.env.WEBKUOTA_PORT = '50129'; // port aneh: hindari bentrok panel
const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
initWebKuota({
    bot: fakeBot,
    adminIds: [9001],
    axios: AXIOS_STUB,
    fs, path, crypto, https,
    sqlite3: sqlite3Real,
    __dirname: TMP, // → DB file: TMP/data-db/database.db
    NAMA_STORE: 'TOKO-TEST',
    OKEC_MEMBER_ID: 'OKTEST', OKEC_PIN: '1234', OKEC_PASSWORD: 'pwtest',
    OKEC_H2H_URL: 'https://h2h.okeconnect.com/trx',
    APIQRIS_API_KEY: '', APIQRIS_PRIVATE_KEY: '', APIQRIS_MERCHANT_CODE: '',
    CASAKU_LICENSE_KEY: '', CASAKU_QRIS_ID: '',
});

(async () => {
    const T = globalThis.__WEBKUOTA_TEST;
    check('hook __WEBKUOTA_TEST terpasang', !!T && !!T._internals);
    if (!T) process.exit(1);
    const I = T._internals;
    const { ensureInit, dbRun, dbGet, dbAll, createPurchaseOrder, advanceOrder, handleWebKuotaRequest, createSession, hashPassword } = I;

    console.log('== Init DB uji + tabel pendukung ==');
    await ensureInit();
    // tabel milik modul PPOB yang ikut dipakai webkuota
    await dbRun(`CREATE TABLE IF NOT EXISTS markup_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT UNIQUE, nominal INTEGER DEFAULT 0, persen INTEGER DEFAULT 0)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ref_id TEXT UNIQUE, user_id INTEGER, produk TEXT, nomor TEXT,
        harga_modal INTEGER DEFAULT 0, harga_jual INTEGER DEFAULT 0, untung INTEGER DEFAULT 0, status TEXT,
        sn TEXT DEFAULT '', message TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS operators (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, status INTEGER DEFAULT 1)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER, code TEXT, name TEXT, cost INTEGER,
        description TEXT DEFAULT '', is_hidden INTEGER DEFAULT 0)`);
    // produk uji: Pulsa Telkomsel 5.000, harga modal 5.000, tanpa markup
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (1, 'Telkomsel', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost, is_hidden) VALUES (11, 1, 'TS5', 'Telkomsel 5.000', 5000, 0)`);

    console.log('== Seed user web ==');
    const hp1 = '08581234245';
    const { hash: h1, salt: s1 } = await hashPassword('rahasia123');
    const r1 = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, [hp1, h1, s1, 'Akbar Test', 50000]);
    const uid1 = r1.lastID;
    const saldo0 = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('saldo awal user = 50000', saldo0 === 50000, 'dapet ' + saldo0);

    const getUser = async (id) => dbGet(`SELECT * FROM web_users WHERE id = ?`, [id]);

    // ---------- 1) SUKSES ----------
    console.log('== PATH SUKSES: beli dgn saldo cukup, H2H SUKSES ==');
    const ok = await createPurchaseOrder(await getUser(uid1), 11, '081234567890', 'saldo');
    check('order dibuat tanpa error', !!ok || !!ok.order, JSON.stringify(ok && ok.error || ok));
    const ordOk = ok.order;
    check('status awal PAID_UNPROCESSED', ordOk && ordOk.status === 'PAID_UNPROCESSED', ordOk && ordOk.status);
    check('harga jual = 5000 (modal + markup 0)', ordOk && ordOk.harga === 5000, ordOk && String(ordOk.harga));
    const saldoAfterBuy = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('saldo terpotong atomik 50000→45000', saldoAfterBuy === 45000, 'dapet ' + saldoAfterBuy);
    // H2H sukses
    T.impl.okeRequestH2H = async () => 'T#210286229 R#777 Telkomsel 5.000 SUKSES. SN: R230512.1911.2100F1. Saldo 278.334';
    T.impl.okeCheckStatus = async () => 'R#777 status Sukses. SN: R230512.1911.2100F1. Saldo 278.334';
    const advOk = await advanceOrder(ordOk, hp1);
    check('order final SUCCESS', advOk && advOk.status === 'SUCCESS', advOk && advOk.status);
    check('SN tersimpan', advOk && /R230512/.test(advOk.sn || ''), advOk && advOk.sn);
    const saldoAfterOk = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('saldo tetap 45000 (tidak di-refund utk trx sukses)', saldoAfterOk === 45000, 'dapet ' + saldoAfterOk);
    const mirOk = await dbGet(`SELECT * FROM transactions WHERE ref_id = ?`, ['WK' + ordOk.id]);
    check('mirror transactions status SUCCESS', mirOk && mirOk.status === 'SUCCESS', mirOk && mirOk.status);
    check('notifikasi admin SUKSES terkirim', notifications.some(n => /PEMBELIAN WEB SUKSES/.test(n)));
    check('saldo_refunded tetap 0', !advOk.saldo_refunded);

    // ---------- 2) GAGAL: saldo kurang ----------
    console.log('== PATH GAGAL-1: saldo kurang (ditolak atomik) ==');
    const { hash: h2, salt: s2 } = await hashPassword('rahasia123');
    const r2 = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, ['08589990001', h2, s2, 'User Kecil', 1000]);
    const uid2 = r2.lastID;
    const ordersBefore = (await dbGet(`SELECT COUNT(*) AS c FROM web_orders`)).c;
    const bad = await createPurchaseOrder(await getUser(uid2), 11, '081234567890', 'saldo');
    check('ditolak dgn pesan saldo kurang', !!(bad && bad.error) && /Saldo tidak cukup/i.test(bad.error), JSON.stringify(bad));
    const saldo2 = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid2])).saldo;
    check('saldo user kecil tetap 1000', saldo2 === 1000, 'dapet ' + saldo2);
    const ordersAfter = (await dbGet(`SELECT COUNT(*) AS c FROM web_orders`)).c;
    check('tidak ada order baru dibuat', ordersAfter === ordersBefore, `${ordersBefore} → ${ordersAfter}`);

    // ---------- 3) GAGAL: H2H GAGAL → refund ----------
    console.log('== PATH GAGAL-2: H2H GAGAL → konfirmasi 2x → auto-refund ==');
    notifications.length = 0;
    const pf = await createPurchaseOrder(await getUser(uid1), 11, '081298765432', 'saldo');
    const ordF = pf.order;
    const saldoBeforeFail = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('order gagal dibuat (saldo terpotong dulu)', ordF && ordF.status === 'PAID_UNPROCESSED' && saldoBeforeFail === 40000,
        'status=' + (ordF && ordF.status) + ' saldo=' + saldoBeforeFail);
    T.impl.okeRequestH2H = async () => 'T#41169572 R#888 Telkomsel 5.000 GAGAL. Nomor tujuan salah. Saldo 10.795.667';
    T.impl.okeCheckStatus = async () => 'R#888 status Gagal. Nomor tujuan salah. Saldo 10.795.667';
    const advF = await advanceOrder(ordF, hp1);
    check('order final FAILED', advF && advF.status === 'FAILED', advF && advF.status);
    check('saldo_refunded = 1', !!(advF && advF.saldo_refunded));
    const saldoAfterFail = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('saldo di-refund 40000→45000', saldoAfterFail === 45000, 'dapet ' + saldoAfterFail);
    const mirF = await dbGet(`SELECT * FROM transactions WHERE ref_id = ?`, ['WK' + ordF.id]);
    check('mirror transactions status FAILED', mirF && mirF.status === 'FAILED', mirF && mirF.status);
    check('notifikasi admin GAGAL + info refund terkirim', notifications.some(n => /PEMBELIAN WEB GAGAL/.test(n) && /dikembalikan/.test(n)));

    // ---------- 4) GAGAL: pending > 60 dtk → timeout refund ----------
    console.log('== PATH GAGAL-3: H2H pending >60 dtk → timeout → refund ==');
    notifications.length = 0;
    const pt = await createPurchaseOrder(await getUser(uid1), 11, '081277766655', 'saldo');
    const ordT = pt.order;
    T.impl.okeRequestH2H = async () => 'Mhn tunggu trx sblmnya selesai: status Menunggu Jawaban.';
    T.impl.okeCheckStatus = async () => 'Mhn tunggu trx sblmnya selesai: status Menunggu Jawaban.';
    const advT1 = await advanceOrder(ordT, hp1);
    check('status PROCESSING (menunggu jawaban)', advT1 && advT1.status === 'PROCESSING', advT1 && advT1.status);
    // umurkan processing_at > 60 dtk lalu poll lagi
    await dbRun(`UPDATE web_orders SET processing_at = ? WHERE id = ?`, [Date.now() - 61000, ordT.id]);
    const ordT2 = await dbGet(`SELECT * FROM web_orders WHERE id = ?`, [ordT.id]);
    const advT2 = await advanceOrder(ordT2, hp1);
    check('timeout → order FAILED', advT2 && advT2.status === 'FAILED', advT2 && advT2.status);
    const saldoAfterTO = (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [uid1])).saldo;
    check('saldo di-refund kembali 45000', saldoAfterTO === 45000, 'dapet ' + saldoAfterTO);

    // ---------- 5) UNMASK: /api/me nomor HP penuh ----------
    console.log('== UNMASK: halaman Akun web menampilkan nomor penuh ==');
    const token = await createSession(uid1);
    const req = new Request('http://localhost/api/me', { headers: { authorization: 'Bearer ' + token } });
    const res = await handleWebKuotaRequest(req, new URL('http://localhost/api/me'));
    const me = await res.json();
    check('/api/me ok', !!(me && me.ok), JSON.stringify(me).slice(0, 120));
    check('nomor HP tampil PENUH (08581234245, tanpa ***)', me && me.user && me.user.phone === '08581234245', me && me.user && me.user.phone);
    check('password TIDAK bocor ke respons', !JSON.stringify(me).toLowerCase().includes('password_hash'));

    // ---------- 6) QRIS tanpa gateway ----------
    console.log('== QRIS: gateway belum diisi → pesan jelas ==');
    const q = await createPurchaseOrder(await getUser(uid1), 11, '081234567890', 'qris');
    check('ditolak dgn pesan QRIS', !!(q && q.error) && /QRIS/i.test(q.error), JSON.stringify(q));

    // ---------- bersih ----------
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}

    console.log(`\n===== PEMBELIAN: ${pass} lolos, ${fail} gagal =====`);
    process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL:', e && e.stack || e); process.exit(1); });
