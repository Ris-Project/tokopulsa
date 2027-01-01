// Render BERANDA (sudah login) untuk verifikasi visual desain biru baru.
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-home-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });

const AXIOS_STUB = { get: async () => ({ data: '' }), post: async () => ({ data: '' }), put: async () => ({ data: '' }), defaults: { headers: { common: {} } } };
const sqlite3Real = require('./lib/sqlite3-real');
const fakeBot = { telegram: { sendMessage: async () => {} } };
process.env.WEBKUOTA_PORT = '50134';
const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
initWebKuota({
    bot: fakeBot, adminIds: [9001], axios: AXIOS_STUB,
    fs, path, crypto, https, sqlite3: sqlite3Real,
    __dirname: TMP, NAMA_STORE: 'TOKOPULSA',
    OKEC_MEMBER_ID: 'OKTEST', OKEC_PIN: '1234', OKEC_PASSWORD: 'pwtest',
    OKEC_H2H_URL: 'https://h2h.okeconnect.com/trx',
    APIQRIS_API_KEY: '', APIQRIS_PRIVATE_KEY: '', APIQRIS_QRIS_API_KEY: '',
    APIQRIS_MERCHANT_CODE: '', CASAKU_LICENSE_KEY: '', CASAKU_QRIS_ID: '',
});

(async () => {
    const I = globalThis.__WEBKUOTA_TEST._internals;
    await I.ensureInit();
    const { dbRun, dbGet, hashPassword } = I;
    await dbRun(`CREATE TABLE IF NOT EXISTS operators (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, status INTEGER DEFAULT 1)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER, code TEXT, name TEXT, cost INTEGER, description TEXT DEFAULT '', is_hidden INTEGER DEFAULT 0)`);
    // operator & produk contoh
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (1, 'Telkomsel', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (2, 'XL', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (11, 1, 'TS5', 'Telkomsel 5.000', 5000)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (12, 2, 'XL5', 'XL 5.000', 5200)`);
    // user
    const { hash, salt } = await hashPassword('rahasia123');
    const rU = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, ['08581234245', hash, salt, 'Reza', 3500136452]);
    const token = await I.createSession(rU.lastID);
    const hdr = { authorization: 'Bearer ' + token };
    const res = await I.handleWebKuotaRequest(new Request('http://localhost/', { headers: hdr }), new URL('http://localhost/'));
    const html = await res.text();
    // inject token agar halaman statis otomatis login saat dibuka browser
    const htmlTok = html.replace('<script>', '<script>try{localStorage.setItem("wk_token",' + JSON.stringify(token) + ')}catch(e){}</script>\n<script>', 1);
    fs.writeFileSync(path.join(REPO, 'preview-home.html'), htmlTok);
    console.log('OK —', html.length, 'chars (sudah login); token:', token);
    process.exit(0);
})().catch(e => { console.error('GAGAL:', e); process.exit(1); });
