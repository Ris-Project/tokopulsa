// ============================================================
// TEST NOTIF DAFTAR WEB + TAMPILKAN PASSWORD (v9.69)
// ------------------------------------------------------------
// Menguji 2 fitur baru (REQ-OWNER 2026-12-06):
//   1) NOTIF DAFTAR WEB   : POST api/auth/register → notip Telegram
//      "🆕 DAFTAR WEB BARU" ke SEMUA admin (nama, No. HP, password,
//      WIB) + tombol "💠 Detail User Web" (adm:websaldo_user_<id>).
//   2) PASSWORD USER DI BOT: kolom web_users.password_plain tersimpan,
//      tampil di DETAIL USER WEB (modules/websaldo.js); user lama
//      (kolom kosong) tampil "(tidak tercatat — user lama)".
//   + regresi: login hash PBKDF2 tetap jalan, API web TIDAK membocorkan
//     password_plain, migrasi DB lama (kolom ditambahkan otomatis).
// Jalankan: node scripts/test-notif-daftar-v9.69.js
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const { DatabaseSync } = require('node:sqlite');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-v969-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); }
}

// ---------- fake bot PPOB (merekam semua sendMessage) ----------
const sent = [];
const fakeBot = {
    telegram: {
        sendMessage: async (id, text, opts) => { sent.push({ id, text, opts }); return { message_id: sent.length }; },
    },
};
const AXIOS_STUB = { get: async () => { throw new Error('offline test'); }, post: async () => { throw new Error('offline test'); } };
const sqlite3Real = require(path.join(__dirname, 'lib', 'sqlite3-real'));

process.env.WEBKUOTA_PORT = '50136';
const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
initWebKuota({
    bot: fakeBot,
    adminIds: [9001, 9002], // 2 admin — notif harus sampai ke SEMUA admin
    axios: AXIOS_STUB,
    fs, path, crypto, https,
    sqlite3: sqlite3Real,
    __dirname: TMP,
    NAMA_STORE: 'TOKOPULSA X ORDERKUOTA',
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
    const { ensureInit, dbRun, dbGet, handleWebKuotaRequest } = I;

    console.log('== 1) Migrasi kolom password_plain (DB baru) ==');
    await ensureInit();
    const cols = await I.dbAll(`PRAGMA table_info(web_users)`);
    check('kolom password_plain ada di web_users', cols.some((c) => c.name === 'password_plain'), JSON.stringify(cols.map(c => c.name)));
    await ensureInit(); // idempotent — tidak meledak
    check('ensureInit idempotent (2x jalan)', true);

    console.log('== 2) Register via web → notip DAFTAR WEB BARU ke semua admin ==');
    sent.length = 0;
    let res = await handleWebKuotaRequest(
        new Request('http://localhost/api/auth/register', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' },
            body: JSON.stringify({ phone: '081234567890', password: 'rahasia123', name: 'Akbar Test' }),
        }),
        new URL('http://localhost/api/auth/register'));
    let j = await res.json();
    check('register ok', !!(j && j.ok), JSON.stringify(j));
    check('response punya token', !!(j && j.token));
    const uid = j && j.user ? j.user.id : 0;

    const regNotifs = sent.filter((n) => /DAFTAR WEB BARU/.test(n.text));
    check('notip DAFTAR WEB BARU terkirim ke 2 admin', regNotifs.length === 2, 'n=' + regNotifs.length);
    check('admin 9001 menerima notip', sent.some((n) => n.id === 9001 && /DAFTAR WEB BARU/.test(n.text)));
    check('admin 9002 menerima notip', sent.some((n) => n.id === 9002 && /DAFTAR WEB BARU/.test(n.text)));
    const notif = regNotifs[0];
    check('notip berisi nama', !!notif && /Akbar Test/.test(notif.text), notif && notif.text);
    check('notip berisi No. HP', !!notif && /081234567890/.test(notif.text));
    check('notip berisi password', !!notif && /rahasia123/.test(notif.text));
    check('notip berisi waktu WIB', !!notif && /WIB/.test(notif.text));
    check('notip berisi sumber (Halaman Web Toko)', !!notif && /Halaman Web Toko/.test(notif.text));
    const kbReg = notif && notif.opts && notif.opts.reply_markup;
    const btnReg = kbReg && kbReg.inline_keyboard && kbReg.inline_keyboard.flat().find((b) => (b.callback_data || '').startsWith('adm:websaldo_user_'));
    check('tombol "💠 Detail User Web" ada → adm:websaldo_user_' + uid, !!btnReg && btnReg.callback_data === 'adm:websaldo_user_' + uid, JSON.stringify(kbReg));
    check('tombol berlabel "Detail User Web"', !!btnReg && /Detail User Web/.test(btnReg.text));

    console.log('== 3) Password tersimpan (password_plain) + hash tetap benar ==');
    const uRow = await dbGet(`SELECT * FROM web_users WHERE id = ?`, [uid]);
    check('password_plain tersimpan = rahasia123', uRow && uRow.password_plain === 'rahasia123', uRow && uRow.password_plain);
    check('password_hash tetap diisi (bukan plaintext saja)', !!(uRow && uRow.password_hash && uRow.password_hash.length === 64));
    check('salt tetap diisi', !!(uRow && uRow.salt && uRow.salt.length >= 16));

    console.log('== 4) Regresi: API web TIDAK membocorkan password_plain ==');
    check('respons register tanpa password_plain/hash/salt', j && j.user && j.user.password_plain === undefined && j.user.password_hash === undefined && j.user.salt === undefined, JSON.stringify(j.user));
    res = await handleWebKuotaRequest(
        new Request('http://localhost/api/me', { headers: { authorization: 'Bearer ' + j.token } }),
        new URL('http://localhost/api/me'));
    j = await res.json();
    check('/api/me tanpa password_plain/hash/salt', j && j.user && j.user.password_plain === undefined && j.user.password_hash === undefined && j.user.salt === undefined, JSON.stringify(j.user));

    console.log('== 5) Regresi: login (validasi hash PBKDF2) tetap jalan ==');
    res = await handleWebKuotaRequest(
        new Request('http://localhost/api/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ phone: '081234567890', password: 'rahasia123' }),
        }),
        new URL('http://localhost/api/auth/login'));
    j = await res.json();
    check('login password benar → ok', !!(j && j.ok), JSON.stringify(j));
    res = await handleWebKuotaRequest(
        new Request('http://localhost/api/auth/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ phone: '081234567890', password: 'salahbanget' }),
        }),
        new URL('http://localhost/api/auth/login'));
    j = await res.json();
    check('login password salah → 401', !!(j && !j.ok && /Password salah/.test(j.error || '')), JSON.stringify(j));

    console.log('== 6) Register duplikat → TIDAK ada notip ==');
    sent.length = 0;
    res = await handleWebKuotaRequest(
        new Request('http://localhost/api/auth/register', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ phone: '081234567890', password: 'xxx12345', name: 'Dup' }),
        }),
        new URL('http://localhost/api/auth/register'));
    j = await res.json();
    check('register duplikat ditolak (409)', !!(j && !j.ok && /sudah terdaftar/.test(j.error || '')), JSON.stringify(j));
    check('tidak ada notip utk pendaftaran gagal', !sent.some((n) => /DAFTAR WEB BARU/.test(n.text)), 'n=' + sent.filter((n) => /DAFTAR WEB BARU/.test(n.text)).length);

    console.log('== 7) BOT: DETAIL USER WEB menampilkan password (websaldo.js) ==');
    // mock DB node:sqlite in-memory (pola sama dgn scripts/test-websaldo.js)
    const sq = new DatabaseSync(':memory:');
    const mRun = (sql, params = []) => { const st = sq.prepare(sql); const info = st.run(...params); return { lastID: Number(info.lastInsertRowid) || 0, changes: Number(info.changes) || 0 }; };
    const mGet = (sql, params = []) => sq.prepare(sql).get(...params);
    const mAll = (sql, params = []) => sq.prepare(sql).all(...params);
    const captured = [];
    const PBTN = (text, data) => ({ text, callback_data: data });
    const DBTN = (text, data) => ({ text, callback_data: data });
    const SBTN = (text, data) => ({ text, callback_data: data });
    const escapeHtml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const formatRupiah = (n) => 'Rp ' + (parseInt(n, 10) || 0).toLocaleString('id-ID');
    const WS_MOD = require(path.join(REPO, 'src', 'modules', 'websaldo.js'))({
        bot: {}, adminIds: [111],
        PBTN, DBTN, SBTN,
        dbGet: mGet, dbRun: mRun, dbAll: mAll,
        escapeHtml, formatRupiah,
        ctxReplyWithBanner: (ctx, text, extra) => { captured.push({ kind: 'reply', text, extra }); return Promise.resolve({}); },
        safeEdit: (ctx, text, extra) => { captured.push({ kind: 'edit', text, extra }); return Promise.resolve({}); },
        setAdminSession: () => {}, clearAdminSession: () => {},
        showAdminPanel: () => {}, notifyAdmins: () => {},
    });
    const ctxFake = { from: { id: 111, first_name: 'Owner' }, chat: { id: 111, type: 'private' } };

    // 7a. DB LAMA (tanpa kolom password_plain) → migrasi otomatis + tampil "(tidak tercatat)"
    mRun(`CREATE TABLE web_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        name TEXT DEFAULT '',
        saldo INTEGER DEFAULT 0,
        is_blocked INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        last_login TEXT)`);
    mRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES ('6281100000001', 'h', 's', 'User Lama', 10000)`);
    await WS_MOD.ensureInit();
    const cols2 = mAll(`PRAGMA table_info(web_users)`);
    check('BOT: kolom password_plain ditambahkan otomatis (DB lama)', cols2.some((c) => c.name === 'password_plain'), JSON.stringify(cols2.map(c => c.name)));
    captured.length = 0;
    const oldId = mGet(`SELECT id FROM web_users WHERE phone = '6281100000001'`).id;
    await WS_MOD.showWebsaldoUserDetail(ctxFake, oldId);
    let cap = captured.filter((c) => c.kind === 'edit').pop();
    check('BOT: user lama → "(tidak tercatat — user lama)"', !!cap && /tidak tercatat — user lama/.test(cap.text), cap && cap.text);

    // 7b. USER BARU (password_plain terisi) → password tampil di detail
    mRun(`INSERT INTO web_users (phone, password_hash, salt, password_plain, name, saldo) VALUES ('6281100000002', 'h2', 's2', 'qwerty99', 'User Baru', 25000)`);
    captured.length = 0;
    const newId = mGet(`SELECT id FROM web_users WHERE phone = '6281100000002'`).id;
    await WS_MOD.showWebsaldoUserDetail(ctxFake, newId);
    cap = captured.filter((c) => c.kind === 'edit').pop();
    check('BOT: detail user baru menampilkan 🔑 Password', !!cap && /🔑 <b>Password:<\/b> <code>qwerty99<\/code>/.test(cap.text), cap && cap.text);
    check('BOT: detail tetap menampilkan No. HP & saldo', !!cap && /6281100000002/.test(cap.text) && /Rp 25\.000/.test(cap.text));
    check('BOT: password ter-escape utk karakter spesial', (() => {
        mRun(`INSERT INTO web_users (phone, password_hash, salt, password_plain, name) VALUES ('6281100000003', 'h3', 's3', '<b>"x"&</b>', 'User XSS')`);
        const xId = mGet(`SELECT id FROM web_users WHERE phone = '6281100000003'`).id;
        captured.length = 0;
        return WS_MOD.showWebsaldoUserDetail(ctxFake, xId).then(() => {
            const c2 = captured.filter((c) => c.kind === 'edit').pop();
            return !!c2 && c2.text.includes('&lt;b&gt;&quot;x&quot;&amp;&lt;/b&gt;') && !c2.text.includes('<b>"x"&</b>');
        });
    })());

    console.log(`\n===================== HASIL: ${pass} lolos, ${fail} gagal =====================`);
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH:', e); process.exit(1); });
