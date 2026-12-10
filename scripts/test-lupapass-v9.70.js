// ============================================================
// TEST LUPA KATA SANDI WEB (v9.70)
// ------------------------------------------------------------
// Alur lengkap (REQ-OWNER 2026-12-06):
//   1) POST api/auth/forgot (No. HP wajib terdaftar) → notip
//      "🔑 LUPA KATA SANDI (WEB)" ke SEMUA admin — kata sandi user
//      OTOMATIS TAMPIL + tombol "📤 Kirim Ulang Kata Sandi"
//      (adm:lupapass_send_<id>).
//   2) GET api/auth/forgot/status?phone= → polling WAITING/SENT.
//   3) Admin klik tombol (globalThis.__WEBKUOTA_LUPAPASS_KIRIM) →
//      status SENT → web otomatis tampil "Kata sandi anda adalah ..."
//      → user login kembali (hash tetap valid / sandi baru utk user lama).
//   4) Regresi: HTML halaman berisi UI lupa sandi; ppob.js punya router
//      adm:lupapass_send_.
// Jalankan: node scripts/test-lupapass-v9.70.js
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-v970-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); }
}

const sent = [];
const fakeBot = { telegram: { sendMessage: async (id, text, opts) => { sent.push({ id, text, opts }); return { message_id: sent.length }; } } };
const AXIOS_STUB = { get: async () => { throw new Error('offline test'); }, post: async () => { throw new Error('offline test'); } };
const sqlite3Real = require(path.join(__dirname, 'lib', 'sqlite3-real'));

process.env.WEBKUOTA_PORT = '50137';
const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
initWebKuota({
    bot: fakeBot,
    adminIds: [9001, 9002],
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

const apiReq = (p, opts = {}) => {
    const url = new URL('http://localhost/api/' + p);
    const fn = globalThis.__WEBKUOTA_TEST._internals.handleWebKuotaRequest;
    return fn(new Request(url.toString(), opts), url);
};

(async () => {
    const T = globalThis.__WEBKUOTA_TEST;
    if (!T) { console.error('hook __WEBKUOTA_TEST hilang'); process.exit(1); }
    const I = T._internals;
    const { ensureInit, dbRun, dbGet, dbAll, handleWebKuotaRequest } = I;

    console.log('== 1) Init: tabel web_lupapass ==');
    await ensureInit();
    const tbls = await dbAll(`SELECT name FROM sqlite_master WHERE type='table' AND name='web_lupapass'`);
    check('tabel web_lupapass ada', tbls.map(r => r.name).includes('web_lupapass'), JSON.stringify(tbls));
    check('index idx_web_lupapass_phone ada', (await dbAll(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_web_lupapass_phone'`)).length === 1);

    console.log('== 2) Siap user (register web v9.69) ==');
    sent.length = 0;
    let res = await apiReq('auth/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.9' }, body: JSON.stringify({ phone: '081234567890', password: 'rahasia123', name: 'Akbar' }) });
    let j = await res.json();
    check('register ok', !!(j && j.ok), JSON.stringify(j));
    const uid = j.user.id;

    console.log('== 3) Lupa sandi: nomor TIDAK terdaftar → ditolak, tanpa notip ==');
    sent.length = 0;
    res = await apiReq('auth/forgot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.1' }, body: JSON.stringify({ phone: '089999999999' }) });
    j = await res.json();
    check('ditolak (404) + pesan jelas', !!(j && !j.ok && /belum terdaftar/.test(j.error || '')), JSON.stringify(j));
    check('tidak ada notip', sent.length === 0, 'n=' + sent.length);

    console.log('== 4) Lupa sandi: nomor terdaftar → notip ke semua admin (sandi tampil) ==');
    sent.length = 0;
    res = await apiReq('auth/forgot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.2' }, body: JSON.stringify({ phone: '081234567890' }) });
    j = await res.json();
    check('ok + waiting:true', !!(j && j.ok && j.waiting === true), JSON.stringify(j));
    const reqId = j.reqId;
    const lpNotifs = sent.filter((n) => /LUPA KATA SANDI/.test(n.text));
    check('notip LUPA KATA SANDI terkirim ke 2 admin', lpNotifs.length === 2, 'n=' + lpNotifs.length);
    const n0 = lpNotifs[0] || {};
    check('notip berisi No. HP', /081234567890/.test(n0.text || ''), n0.text);
    check('notip: kata sandi OTOMATIS tampil (rahasia123)', /rahasia123/.test(n0.text || ''), n0.text);
    check('notip berisi waktu WIB', /WIB/.test(n0.text || ''));
    const kbLp = n0.opts && n0.opts.reply_markup;
    const btnLp = kbLp && kbLp.inline_keyboard.flat().find((b) => (b.callback_data || '').startsWith('adm:lupapass_send_'));
    check('tombol "📤 Kirim Ulang Kata Sandi" → adm:lupapass_send_' + reqId, !!btnLp && btnLp.callback_data === 'adm:lupapass_send_' + reqId, JSON.stringify(kbLp));

    console.log('== 5) Status: masih WAITING (tanpa password) ==');
    res = await apiReq('auth/forgot/status?phone=081234567890', { headers: { 'x-forwarded-for': '198.51.100.2' } });
    j = await res.json();
    check('status WAITING', j && j.ok && j.status === 'WAITING', JSON.stringify(j));
    check('belum ada password di respons', j.password === undefined, JSON.stringify(j));

    console.log('== 6) Permintaan ganda (masih WAITING) → tidak spam notip ==');
    sent.length = 0;
    res = await apiReq('auth/forgot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.2' }, body: JSON.stringify({ phone: '081234567890' }) });
    j = await res.json();
    check('ok + dup:true (permintaan lama dipakai)', !!(j && j.ok && j.dup === true), JSON.stringify(j));
    check('TIDAK ada notip baru', !sent.some((n) => /LUPA KATA SANDI/.test(n.text)), 'n=' + sent.filter((n) => /LUPA KATA SANDI/.test(n.text)).length);
    check('row tetap 1', (await dbGet(`SELECT COUNT(*) AS c FROM web_lupapass`)).c === 1);

    console.log('== 7) Admin klik tombol (approve) → SENT + password sama ==');
    const rKirim = await globalThis.__WEBKUOTA_LUPAPASS_KIRIM(reqId);
    check('approve ok', !!(rKirim && rKirim.ok), JSON.stringify(rKirim));
    check('password = rahasia123 (dari password_plain)', rKirim && rKirim.password === 'rahasia123', JSON.stringify(rKirim));
    check('baru:false (sandi lama masih tercatat)', rKirim && rKirim.baru === false);
    check('row jadi SENT', (await dbGet(`SELECT status FROM web_lupapass WHERE id = ?`, [reqId])).status === 'SENT');
    check('password_sent tersimpan', (await dbGet(`SELECT password_sent FROM web_lupapass WHERE id = ?`, [reqId])).password_sent === 'rahasia123');
    const rKirim2 = await globalThis.__WEBKUOTA_LUPAPASS_KIRIM(reqId);
    check('dobel-klik → sudah:true (idempotent)', !!(rKirim2 && rKirim2.ok && rKirim2.sudah === true), JSON.stringify(rKirim2));

    console.log('== 8) Status: SENT + password → web otomatis tampilkan ==');
    res = await apiReq('auth/forgot/status?phone=081234567890', { headers: { 'x-forwarded-for': '198.51.100.2' } });
    j = await res.json();
    check('status SENT', j && j.ok && j.status === 'SENT', JSON.stringify(j));
    check('password dikirim ke halaman (otomatis tampil)', j.password === 'rahasia123', JSON.stringify(j));

    console.log('== 9) Login kembali (sandi lama tetap valid) ==');
    res = await apiReq('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '081234567890', password: 'rahasia123' }) });
    j = await res.json();
    check('login dgn sandi lama → ok', !!(j && j.ok), JSON.stringify(j));

    console.log('== 10) User LAMA (sandi tidak tercatat) → sandi BARU otomatis ==');
    const { hash, salt } = await I.hashPassword('apaajalah');
    await dbRun(`INSERT INTO web_users (phone, password_hash, salt, password_plain, name, saldo) VALUES ('081234567891', ?, ?, '', 'User Lama', 0)`, [hash, salt]);
    sent.length = 0;
    res = await apiReq('auth/forgot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.3' }, body: JSON.stringify({ phone: '081234567891' }) });
    j = await res.json();
    check('permintaan ok', !!(j && j.ok && j.waiting), JSON.stringify(j));
    const reqId2 = j.reqId;
    const n2 = sent.find((n) => /LUPA KATA SANDI/.test(n.text)) || {};
    check('notip memberi tahu sandi lama tidak tercatat', /tidak tercatat/.test(n2.text || ''), n2.text);
    const rKirim3 = await globalThis.__WEBKUOTA_LUPAPASS_KIRIM(reqId2);
    check('approve → ok + baru:true', !!(rKirim3 && rKirim3.ok && rKirim3.baru === true), JSON.stringify(rKirim3));
    check('sandi baru 8 digit angka', rKirim3 && /^\d{8}$/.test(rKirim3.password), rKirim3 && rKirim3.password);
    const u2 = await dbGet(`SELECT * FROM web_users WHERE phone = '081234567891'`);
    check('password_plain user lama ter-update', u2.password_plain === rKirim3.password, u2.password_plain);
    check('password_hash user lama ter-update (bukan hash lama)', u2.password_hash !== hash && u2.password_hash.length === 64);
    res = await apiReq('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '081234567891', password: rKirim3.password }) });
    j = await res.json();
    check('login dgn SANDI BARU → ok', !!(j && j.ok), JSON.stringify(j));
    res = await apiReq('auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: '081234567891', password: 'apaajalah' }) });
    j = await res.json();
    check('login dgn sandi LAMA → ditolak (401)', !!(j && !j.ok), JSON.stringify(j));
    res = await apiReq('auth/forgot/status?phone=081234567891', { headers: { 'x-forwarded-for': '198.51.100.3' } });
    j = await res.json();
    check('status SENT dgn sandi BARU', j && j.ok && j.status === 'SENT' && j.password === rKirim3.password, JSON.stringify(j));

    console.log('== 11) Nomor HP format aneh di polling → NONE (tanpa error) ==');
    res = await apiReq('auth/forgot/status?phone=abc', { headers: { 'x-forwarded-for': '198.51.100.4' } });
    j = await res.json();
    check('status NONE', j && j.ok && j.status === 'NONE', JSON.stringify(j));

    console.log('== 12) Halaman web berisi UI Lupa Kata Sandi ==');
    res = await handleWebKuotaRequest(new Request('http://localhost/'), new URL('http://localhost/'));
    const html = await res.text();
    check('link "Lupa kata sandi?" ada di tab Masuk', html.includes('Lupa kata sandi?') && html.includes('showForgot()'));
    check('form lupa sandi (doForgot + Kirim Permintaan)', html.includes('function doForgot()') && html.includes('Kirim Permintaan'));
    check('layar menunggu (lpWait + polling 4000)', html.includes('function lpWait()') && html.includes(',4000)'));
    check('polling endpoint auth/forgot/status dipakai frontend', html.includes('auth/forgot/status?phone='));
    check('hasil: "Kata sandi anda adalah:" + "Silakan login kembali."', html.includes('Kata sandi anda adalah:') && html.includes('Silakan login kembali.'));
    check('tombol "Login Kembali" + auto-isi sandi (lpLogin)', html.includes('function lpLogin()') && html.includes('Login Kembali'));

    console.log('== 13) Router bot ppob.js punya handler adm:lupapass_send_ ==');
    const ppobSrc = fs.readFileSync(path.join(REPO, 'src', 'modules', 'ppob.js'), 'utf8');
    check("ada blok action.startsWith('lupapass_send_')", ppobSrc.includes("action.startsWith('lupapass_send_')"));
    check('memanggil hook __WEBKUOTA_LUPAPASS_KIRIM', ppobSrc.includes('__WEBKUOTA_LUPAPASS_KIRIM'));
    check('pesan TERKIRIM + tombol Detail User Web', ppobSrc.includes('TERKIRIM') && ppobSrc.includes('adm:websaldo_user_'));

    console.log(`\n===================== HASIL: ${pass} lolos, ${fail} gagal =====================`);
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH:', e); process.exit(1); });
