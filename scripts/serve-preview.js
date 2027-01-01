// Server HTTP mini untuk preview visual beranda webkuota (desain biru baru).
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-srv-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });

const AXIOS_STUB = { get: async () => ({ data: '' }), post: async () => ({ data: '' }), put: async () => ({ data: '' }), defaults: { headers: { common: {} } } };
const sqlite3Real = require('./lib/sqlite3-real');
const fakeBot = { telegram: { sendMessage: async () => {} } };
process.env.WEBKUOTA_PORT = '50135';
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
    const { dbRun } = I;
    await dbRun(`CREATE TABLE IF NOT EXISTS operators (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, status INTEGER DEFAULT 1)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER, code TEXT, name TEXT, cost INTEGER, description TEXT DEFAULT '', is_hidden INTEGER DEFAULT 0)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS markup_settings (id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT UNIQUE, nominal INTEGER DEFAULT 0, persen INTEGER DEFAULT 0)`);
    await dbRun(`INSERT OR IGNORE INTO markup_settings (target, nominal, persen) VALUES ('pulsa', 500, 0)`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (1, 'Telkomsel', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (2, 'XL', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (3, 'Indosat', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (4, 'Tri', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (5, 'Axis', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (6, 'Smartfren', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (7, 'Telkomsel', 'kuota')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (8, 'XL', 'kuota')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (9, 'DANA', 'ewallet')`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (10, 'Mobile Legends', 'game')`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (11, 1, 'TS5', 'Telkomsel 5.000', 5000)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (12, 2, 'XL5', 'XL 5.000', 5200)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (13, 3, 'IS5', 'Indosat 5.000', 4900)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (14, 4, 'TR5', 'Tri 5.000', 4900)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (15, 5, 'AX5', 'Axis 5.000', 4900)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (16, 6, 'SF5', 'Smartfren 5.000', 4800)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (17, 7, 'TSK1', 'Telkomsel Kuota 1GB', 10000)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (18, 8, 'XLK1', 'XL Kuota 1GB', 10500)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (19, 9, 'D10', 'DANA 10.000', 10000)`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost) VALUES (20, 10, 'ML86', 'Mobile Legends 86 Diamond', 19000)`);
    const { hash, salt } = await I.hashPassword('rahasia123');
    const rU = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, ['08581234245', hash, salt, 'Reza', 3500136452]);
    const token = await I.createSession(rU.lastID);

    // Server: inject token ke halaman + proxy /api ke handleWebKuotaRequest
    const http = require('http');
    const srv = http.createServer(async (req, res) => {
        const u = new URL(req.url, 'http://localhost:50990');
        if (u.pathname === '/' || u.pathname === '/inject') {
            let html = await (await I.handleWebKuotaRequest(new Request('http://localhost/', { headers: { authorization: 'Bearer ' + token } }), new URL('http://localhost/'))).text();
            html = html.replace('<script>', '<script>try{localStorage.setItem("wk_token",' + JSON.stringify(token) + ')}catch(e){}</script>\n<script>', 1);
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
            return res.end(html);
        }
        // proxy API (termasuk ikon) dengan token user
        const h = { ...req.headers };
        delete h.host; delete h.connection; delete h['content-length'];
        h.authorization = 'Bearer ' + token;
        const init = { method: req.method, headers: h };
        if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b || undefined)); });
        const r2 = await I.handleWebKuotaRequest(new Request('http://localhost' + req.url, init), u);
        const body = Buffer.from(await r2.arrayBuffer());
        const hdrs = Object.fromEntries(r2.headers.entries());
        delete hdrs['content-encoding']; delete hdrs['transfer-encoding'];
        res.writeHead(r2.status, hdrs);
        res.end(body);
    });
    srv.listen(50990, '127.0.0.1', () => {
        console.log('PREVIEW READY: http://127.0.0.1:50990/ (token injected)');
    });
})().catch(e => { console.error('GAGAL:', e); process.exit(1); });
