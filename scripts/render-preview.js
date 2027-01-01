// Render halaman web toko untuk inspeksi visual (desain biru baru).
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-prev-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });

const AXIOS_STUB = {
    get: async () => ({ data: '' }),
    post: async () => ({ data: '' }),
    put: async () => ({ data: '' }),
    defaults: { headers: { common: {} } },
};
const sqlite3Real = require('./lib/sqlite3-real');

const fakeBot = { telegram: { sendMessage: async () => {} } };
process.env.WEBKUOTA_PORT = '50133';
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
    await new Promise(r => setTimeout(r, 1200));
    const res = await I.handleWebKuotaRequest(new Request('http://localhost/', { headers: {} }), new URL('http://localhost/'));
    const html = await res.text();
    fs.writeFileSync(path.join(REPO, 'preview-home.html'), html);
    console.log('OK —', html.length, 'chars -> preview-home.html');
    console.log('cek warna: teal tersisa =', /#12a590|#0d8a7c|#0b7f70/g.test(html) ? 'MASIH ADA!' : '0 (bersih)');
    console.log('biru utama #1668E8 =', (html.match(/#1668E8/gi) || []).length, 'kali');
    console.log('tema tercantum =', /temaweb|TEMAWEB/i.test(html) ? 'MASIH ADA!' : '0 (bersih)');
    process.exit(0);
})().catch(e => { console.error('GAGAL:', e); process.exit(1); });
