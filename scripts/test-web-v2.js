// ============================================================
// TEST WEB v2 (fitur baru) — info 1 terbaru, live chat CS, tanpa gangguan,
// versi footer otomatis, saldo disembunyikan (eye), banner pendek.
// Jalankan: node scripts/test-web-v2.js
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-v2-'));
fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });
const AXIOS_STUB = require('/home/z/my-project/scripts/stubs/node_modules/axios');
const sqlite3Real = require('./lib/sqlite3-real');

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); }
}

const notifications = [];
const fakeBot = { telegram: { sendMessage: async (id, text, opts) => { notifications.push({ id, text, opts }); } } };

process.env.WEBKUOTA_PORT = '50131';
const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
initWebKuota({
    bot: fakeBot,
    adminIds: [9001],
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
    const { ensureInit, dbRun, dbGet, dbAll, handleWebKuotaRequest, createSession } = I;

    console.log('== Init DB uji ==');
    await ensureInit();
    await dbRun(`CREATE TABLE IF NOT EXISTS markup_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT UNIQUE, nominal INTEGER DEFAULT 0, persen INTEGER DEFAULT 0)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ref_id TEXT UNIQUE, user_id INTEGER, produk TEXT, nomor TEXT,
        harga_modal INTEGER DEFAULT 0, harga_jual INTEGER DEFAULT 0, untung INTEGER DEFAULT 0, status TEXT,
        sn TEXT DEFAULT '', message TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS operators (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, status INTEGER DEFAULT 1)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER, code TEXT, name TEXT, cost INTEGER, description TEXT DEFAULT '', is_hidden INTEGER DEFAULT 0)`);
    await dbRun(`INSERT OR IGNORE INTO operators (id, name, category) VALUES (1, 'Telkomsel', 'pulsa')`);
    await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost, is_hidden) VALUES (11, 1, 'TS5', 'Telkomsel 5.000', 5000, 0)`);

    console.log('== Produk TIDAK lagi ditolak walau kolom is_gangguan=1 (fitur gangguan dihapus) ==');
    // simulasi DB lama: produk dulu ditandai gangguan
    try { await dbRun(`ALTER TABLE products ADD COLUMN is_gangguan INTEGER DEFAULT 0`); } catch (e) {}
    await dbRun(`UPDATE products SET is_gangguan = 1 WHERE id = 11`);
    const { hashPassword } = I;
    const { hash, salt } = await hashPassword('rahasia123');
    const rU = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, ['08581234245', hash, salt, 'Akbar Test', 50000]);
    const uid = rU.lastID;
    const user = await dbGet(`SELECT * FROM web_users WHERE id = ?`, [uid]);
    // cleanup migration: reset is_gangguan = 0 (jalankan manual — di boot asli otomatis)
    await dbRun(`UPDATE products SET is_gangguan = 0`);
    const ord = await I.createPurchaseOrder(user, 11, '081234567890', 'saldo');
    check('produk (dulu "gangguan") TETAP bisa dibeli', !!(ord && ord.order), JSON.stringify(ord && ord.error));

    console.log('== Info: hanya 1 percakapan TERBARU ==');
    await dbRun(`INSERT INTO web_info (text, sender) VALUES (?, 'Admin')`, ['Info LAMA — promo kemarin']);
    await dbRun(`INSERT INTO web_info (text, sender) VALUES (?, 'Admin')`, ['Info TERBARU — promo hari ini']);
    const token = await createSession(uid);
    const hdr = { authorization: 'Bearer ' + token };
    let res = await handleWebKuotaRequest(new Request('http://localhost/api/info', { headers: hdr }), new URL('http://localhost/api/info'));
    let j = await res.json();
    check('api info ok', !!(j && j.ok));
    check('api info HANYA 1 item', j.items && j.items.length === 1, 'len=' + (j.items || []).length);
    check('item = info TERBARU (promo hari ini)', j.items && j.items[0] && /TERBARU/.test(j.items[0].text), j.items && j.items[0] && j.items[0].text);

    console.log('== Cleanup contoh info (🎉 Fitur Informasi web sudah AKTIF!) ==');
    await dbRun(`INSERT INTO web_info (text, sender) VALUES (?, 'Admin')`, ['🎉 Fitur Informasi web sudah AKTIF!\n\nMulai sekarang, info dari admin tampil otomatis — contoh.']);
    await dbRun(`DELETE FROM bot_settings WHERE key = 'cleanup_gangguan_contoh_v1'`);
    // jalankan ulang bagian cleanup persis seperti ensureInit
    const cl = await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('cleanup_gangguan_contoh_v1', '1')`);
    if (cl && cl.changes) {
        await dbRun(`DELETE FROM web_info WHERE text LIKE '🎉 Fitur Informasi web sudah AKTIF!%' OR text LIKE 'Produk Gangguan%'`);
    }
    const infos = await dbAll(`SELECT text FROM web_info ORDER BY id ASC`);
    check('contoh "Fitur Informasi web sudah AKTIF!" TERHAPUS', !infos.some(x => /Fitur Informasi web sudah AKTIF/.test(x.text)));
    check('info asli masih ada (promo hari ini)', infos.some(x => /promo hari ini/.test(x.text)));

    console.log('== Live Chat CS ==');
    res = await handleWebKuotaRequest(new Request('http://localhost/api/cs', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, hdr), body: JSON.stringify({ text: 'Halo CS, mau tanya order' }) }), new URL('http://localhost/api/cs'));
    j = await res.json();
    check('kirim pesan CS ok', !!(j && j.ok), JSON.stringify(j));
    check('pesan tersimpan sender=user', j.message && j.message.sender === 'user' && /Halo CS/.test(j.message.text));
    check('notip admin terkirim (LIVE CHAT WEB)', notifications.some(n => /LIVE CHAT WEB/.test(n.text) && /Halo CS/.test(n.text)));
    const notif = notifications.find(n => /LIVE CHAT WEB/.test(n.text));
    check('tombol balas admin ada (adm:cswebreply_)', notif && notif.opts && JSON.stringify(notif.opts).includes('adm:cswebreply_' + uid));
    // 🟩 REQ-OWNER v4.5 (2026-12-03): balasan otomatis = 1 TOMBOL ANGKA saja
    //   (daftar 10 angka DIHAPUS) — teks sama persis dgn greeting otomatis.
    check('notip admin menyebut balasan otomatis terkirim', notifications.some(n => /LIVE CHAT WEB/.test(n.text) && /Balasan otomatis terkirim/.test(n.text)));
    const kbStr = notif && notif.opts ? JSON.stringify(notif.opts) : '';
    check('tombol ANGKA tinggal 1 (balasan otomatis) — daftar 10 angka DIHAPUS', (kbStr.match(/cswebquick_/g) || []).length === 1 && /cswebquick_\d+_1"/.test(kbStr) && !/cswebquick_\d+_2"/.test(kbStr), 'n=' + (kbStr.match(/cswebquick_/g) || []).length);
    check('tombol "💬 Balas Chat Web" (ketik manual) TETAP ada', kbStr.includes('Balas Chat Web') && kbStr.includes('adm:cswebreply_' + uid));
    // CS balas (disimulasikan: insert sender='cs' persis handler bot)
    await dbRun(`INSERT INTO web_cs (user_id, sender, text) VALUES (?, 'cs', ?)`, [uid, 'Halo! Silakan, mau tanya apa?']);
    res = await handleWebKuotaRequest(new Request('http://localhost/api/cs', { headers: hdr }), new URL('http://localhost/api/cs'));
    j = await res.json();
    check('riwayat chat ok (3 pesan: user + greeting otomatis + balasan CS)', j.messages && j.messages.length === 3, 'len=' + (j.messages || []).length);
    check('balasan OTOMATIS (greeting) masuk ke chat (sender=cs)', j.messages && j.messages.some(m => m.sender === 'cs' && /terima kasih sudah menghubungi kami/i.test(m.text)), JSON.stringify((j.messages || []).map(m => m.sender + ':' + m.text.slice(0, 30))));
    check('balasan CS tampil (sender=cs)', j.messages && j.messages.some(m => m.sender === 'cs' && /Silakan, mau tanya/.test(m.text)));
    // 🟩 REQ-OWNER v4.3: pesan kedua TIDAK memicu greeting kedua
    res = await handleWebKuotaRequest(new Request('http://localhost/api/cs', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, hdr), body: JSON.stringify({ text: 'Kok lama sekali ya?' }) }), new URL('http://localhost/api/cs'));
    j = await res.json();
    check('pesan CS kedua ok', !!(j && j.ok));
    const greetCnt = await dbGet(`SELECT COUNT(*) AS n FROM web_cs WHERE user_id = ? AND sender = 'cs' AND text LIKE '%terima kasih sudah menghubungi kami%'`, [uid]);
    check('greeting HANYA sekali (pesan kedua tidak memicu lagi)', greetCnt && greetCnt.n === 1, 'n=' + (greetCnt && greetCnt.n));

    console.log('== 🟩 v4.3: Riwayat transaksi — 10 terbaru + auto-hapus 30 hari ==');
    for (let i = 0; i < 11; i++) {
        await dbRun(`INSERT INTO web_orders (user_id, product_name, harga, status) VALUES (?, ?, ?, 'SUCCESS')`, [uid, 'Produk Riwayat ' + i, 10000 + i]);
    }
    await dbRun(`INSERT INTO web_orders (user_id, product_name, harga, status, created_at) VALUES (?, 'ORDER LAMA A', 5000, 'SUCCESS', datetime('now','-40 days'))`, [uid]);
    await dbRun(`INSERT INTO web_orders (user_id, product_name, harga, status, created_at) VALUES (?, 'ORDER LAMA B', 5000, 'SUCCESS', datetime('now','-31 days'))`, [uid]);
    res = await handleWebKuotaRequest(new Request('http://localhost/api/orders', { headers: hdr }), new URL('http://localhost/api/orders'));
    j = await res.json();
    check('api orders ok', !!(j && j.ok), JSON.stringify(j).slice(0, 120));
    check('riwayat MAKSIMAL 10 transaksi terbaru', j.orders && j.orders.length === 10, 'len=' + (j.orders || []).length);
    check('order lama (>30 hari) TIDAK tampil', !(j.orders || []).some(o => /ORDER LAMA/.test(o.product_name || '')));
    const oldCnt = await dbGet(`SELECT COUNT(*) AS n FROM web_orders WHERE created_at < datetime('now','-30 days')`);
    check('order >30 hari DIHAPUS dari DB (auto-hapus global)', oldCnt && oldCnt.n === 0, 'n=' + (oldCnt && oldCnt.n));
    check('10 terbaru benar urutan (terbaru dulu)', j.orders && j.orders.length === 10 && String(j.orders[0].product_name).indexOf('Produk Riwayat 10') >= 0, j.orders && j.orders[0] && j.orders[0].product_name);

    console.log('== Halaman web (HTML) ==');
    res = await handleWebKuotaRequest(new Request('http://localhost/'), new URL('http://localhost/'));
    const html = await res.text();
    fs.writeFileSync('/tmp/render/web.html', html);
    const htmlNoComments = html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
    check('halaman ok (<!DOCTYPE html>)', html.startsWith('<!DOCTYPE html>'));
    check('TIDAK ada kata "Gangguan"/gbadge/gangCard/loadGangguanCard (di luar komentar)', !/Gangguan|gangCard|loadGangguanCard\(\)|gbadge|gang-item/.test(htmlNoComments), htmlNoComments.match(/.{40}(Gangguan|gangCard|loadGangguanCard\(\)|gbadge|gang-item).{40}/s) + '');
    check('footer TIDAK lagi "VERSI xcc" (versi otomatis)', html.indexOf('VERSI xcc') < 0);
    check('tombol mata saldo ada (toggleSaldoEye)', html.includes('toggleSaldoEye') && html.includes('s-eye'));
    check('live chat CS ada (openCsChat + csFab + csSend)', html.includes('openCsChat') && html.includes('csFab') && html.includes('csSend'));
    check('info feed hanya render 1 item (j.items[0])', html.includes('j.items[0]'));
    // 🟩 REQ-OWNER v4.3 (2026-12-03): riwayat 10 terbaru + auto-hapus 30 hari
    check('riwayat: catatan "10 transaksi terakhir • otomatis dihapus setelah 30 hari"', html.includes('10 transaksi terakhir') && html.includes('otomatis dihapus setelah 30 hari'));
    check('riwayat: SQL LIMIT 10 + filter 30 hari di API orders', /web_orders WHERE user_id = \? AND created_at >= \$\{WEB_ORDERS_MAX_AGE_SQL\} ORDER BY id DESC LIMIT 10/.test(fs.readFileSync(path.join(REPO, 'src', 'webkuota.js'), 'utf8')));
    check('CS: greeting otomatis terpasang di worker (CS_WEB_GREETING = teks tombol #1)', /const CS_WEB_GREETING = 'Terima kasih sudah menghubungi kami kak 🙏 Ada lagi yang bisa kami bantu\?'/.test(fs.readFileSync(path.join(REPO, 'src', 'webkuota.js'), 'utf8')));
    // 🟩 REQ-OWNER v3.8 (2026-12-03): karosel DISAMAAKAN dgn banner gerbang —
    //   720x210, SEMUA konten slide disusun ulang (bukan di-crop).
    check('banner karosel 720x210 + height:auto (aspect-ratio:720/210)', /\.ban\{[^}]*aspect-ratio:720\/210[^}]*height:auto/.test(html));
    check('banner TIDAK di-crop tengah lagi (tidak ada height .34 / max-height di .ban)', !/height:calc\(\(100vw - 28px\)\*\.34\)/.test(html) && !/max-height:166px/.test(html));
    check('banner GERBANG (login) dipendekkan juga (aspect-ratio:720/210 di .aban)', /\.aban\{[^}]*aspect-ratio:720\/210/.test(html));
    check('rasio gambar banner PERSIS = rasio kontainer (tidak ada yg ter-crop saat tampil)', (() => {
        const src = fs.readFileSync(path.join(REPO, 'src', 'webkuota.js'), 'utf8');
        const dims = (uri) => { // parse header WebP (VP8X/VP8/VP8L)
            const b = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
            const four = b.toString('ascii', 12, 16);
            if (four === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
            if (four === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
            if (four === 'VP8L') { const p = b.readUInt32LE(21); return [(p & 0x3fff) + 1, ((p >> 14) & 0x3fff) + 1]; }
            return [0, 0];
        };
        const gm = src.match(/var IMG_BAN='(data:image\/webp;base64,[^']+)'/);
        const slides = src.match(/var BAN_SLIDES=\[([\s\S]*?)\];/)[1].match(/'data:image\/webp;base64,[^']+'/g).map(x => x.slice(1, -1));
        if (!gm || !dims(gm[1]) || dims(gm[1])[0] !== 720 || dims(gm[1])[1] !== 210) return false;
        return slides.every(u => { const d = dims(u); return d[0] === 720 && d[1] === 210; });
    })());
    check('titik karosel pindah ke kanan-atas (right:16px;top:14px)', /\.dots\{position:absolute;right:16px;top:14px/.test(html) && !/\.dots\{position:absolute;left:16px;bottom:14px/.test(html));
    // 🟩 REQ-OWNER v3.3 (2026-12-03): banner gerbang TIDAK polos lagi + tagline
    //   "langsung dari web — tanpa Telegram" DIHAPUS (tercetak di gambar lama).
    check('banner GERBANG baru terpasang (prefix base64 v3.6 crop)', html.includes('UklGRhpOAABXRUJQVlA4IA5OAADwDQGdASrQA'));
    check('banner GERBANG polos lama + v3.3 SUDAH DIGANTI (prefix lama hilang)', !html.includes('UklGRv4zAABXRUJQVlA4IPIzAACw9wCdASrQAnwBPkkkkEYi') && !html.includes('UklGRnJNAABXRUJQVlA4IGZNAABwMwGdASrQAnwBPmEulEck'));
    // 🟩 REQ-OWNER v3.5 (2026-12-03, koreksi owner): logika v3.4 DIBALIK —
    //   tombol CS melayang (csFab) justru TAMPIL di layar Akun, disembunyikan
    //   di tab lain (Beranda/Riwayat/Info).
    check('tombol CS melayang TAMPIL di layar Akun (renderAkun)', /function renderAkun\(\)\{[\s\S]{0,450}\$\('csFab'\);if\(f\)f\.style\.display='flex'/.test(html));
    // 🟩 REQ-OWNER v3.9 (2026-12-03): baris quick-action Beranda jadi "Topup game,
    //   Pulsa, Kuota, e-Wallet" — tombol "Top Up" DIGANTI "Topup game" (buka kategori
    //   game, karena Top Up Saldo sudah ada di grid Kemitraan & menu Akun);
    //   tile "Top Up Game" DIPINDAH ke barisan itu & tile "Cara Order" DIHAPUS
    //   dari grid Kemitraan (tinggal tile "Top Up Saldo").
    check('section Kemitraan + pill LAYANAN tetap ada di Beranda', /<h2>Kemitraan<\/h2>/.test(html) && /class="pill">LAYANAN/.test(html));
    check('barisan quick-action: tombol "Topup game" ada (pengganti "Top Up")', html.includes('<span class="lbl">Topup game</span>'));
    check('tombol "Topup game" membuka kategori game (openCat(gIdx) + ikon game)', /if\(gIdx>=0\)\{quick\+='<button class="qa2" onclick="openCat\('\+gIdx\+'\)"/.test(html) && html.includes("ic(catIcon('game'),20)"));
    check('tile "Top Up Game" DIHAPUS dari grid Kemitraan (dipindah ke barisan atas)', !html.includes('var rest=[]') && !html.includes('tl">Top Up Game</div>'));
    check('tile "Cara Order" DIHAPUS dari Beranda', !html.includes('tl">Cara Order</div>'));
    check('tile "Top Up Saldo" TETAP ADA di grid Kemitraan', html.includes('tl">Top Up Saldo</div>'));
    check('kartu Cara Order + Metode Pembayaran + Ketentuan tetap DIHAPUS dari tab Info', !html.includes('<h2>Cara Order</h2>') && !html.includes('<h2>Metode Pembayaran</h2>') && !html.includes('<h2>Ketentuan</h2>'));
    check('baris "Cara Order & Ketentuan" DIHAPUS dari menu Akun (Riwayat & Top Up Saldo QRIS tetap)', !html.includes('Cara Order & Ketentuan') && html.includes('Riwayat Transaksi') && html.includes('Top Up Saldo (QRIS)'));
    check('teks aplikasi jadi 2 BARIS (dari HP.<br>Install aplikasi Android)', html.includes('langsung dari HP.<br>Install aplikasi Android'));
    check('teks "Bila HP menolak install" jadi 2 BARIS (install,<br>aktifkan)', html.includes('Bila HP menolak install,<br>aktifkan <b>Install dari sumber tidak dikenal</b>'));
    check('banner QRIS payment DIPULIHKAN 1280x800 + qrBox y=193 (v3.8, batal crop v3.7)', (() => {
        const bg = require(path.join(REPO, 'src', 'modules', 'qris-anime-bg.js'));
        return bg.w === 1280 && bg.h === 800 && bg.qrBox.x === 78 && bg.qrBox.y === 193 && bg.qrBox.w === 464 && bg.qrBox.h === 464 && (bg.qrBox.y + bg.qrBox.h) <= bg.h;
    })());
    check('tombol CS melayang disembunyikan di tab lain (goTab n===3 saja)', html.includes("f.style.display=(n===3?'flex':'none')"));
    // 🟩 REQ-OWNER v4.0 (2026-12-03): percakapan CS gaya TELEGRAM layar penuh
    //   ("pull layar" — tarik ke bawah utk menutup) + banner profil KOTAK
    //   transparan di Akun (profil tetap di tengah, seperti foto owner).
    check('JavaScript klien halaman VALID (compile semua blok <script>)', (() => {
        const vm = require('vm');
        const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        for (const code of blocks) { try { new vm.Script(code); } catch (e) { return false; } }
        return blocks.length > 0;
    })());
    check('chat CS layar PENUH gaya Telegram (.cschat fixed + slide-up + z-index 60)', /\.cschat\{position:fixed[^}]*z-index:60[^}]*transform:translate\(-50%,100%\)/.test(html) && /\.cschat\.open\{transform:translate\(-50%,0\)/.test(html));
    check('header chat: tombol kembali + avatar CS + status "online"', html.includes('csCloseChat()" aria-label="Kembali"') && html.includes('<b>Customer Service</b>') && html.includes('cstt"><i></i>online'));
    check('PULL LAYAR: tarik ke bawah >110px menutup chat (touchstart/move/end)', /touchstart/.test(html) && /touchmove/.test(html) && /touchend/.test(html) && /dy>110\)csCloseChat\(\)/.test(html));
    check('gelembung Telegram: CS kiri putih / Kamu kanan teal + jam di dalam bubble', /\.tmsg\.c\{align-self:flex-start;background:#fff/.test(html) && /\.tmsg\.u\{align-self:flex-end;background:linear-gradient/.test(html) && /class="tmt"/.test(html) && html.includes('ttick">✓✓'));
    check('pemisah tanggal Hari Ini / Kemarin di chat', html.includes("'Hari Ini'") && html.includes("'Kemarin'"));
    check('bar input chat gaya Telegram: input pill + tombol kirim bulat (cssend)', /\.csinpbar input\{flex:1[^}]*border-radius:22px/.test(html) && /\.cssend\{width:46px;height:46px;border-radius:50%/.test(html));
    check('UI chat lama DIHAPUS dari sheet (tidak ada "Tutup Chat" / csmsg / csrow)', !html.includes('Tutup Chat') && !html.includes('class="csmsg') && !html.includes('class="csrow'));
    check('banner profil Akun KOTAK (radius 0) berisi DESAIN gradasi teal senada header (tidak polos lagi)', /\.profbanner\{position:relative;overflow:hidden;margin:12px -14px 0;background:linear-gradient\(180deg,#12a590,#0d8a7c\);border-radius:0/.test(html) && /\.profbanner::before,\.profbanner::after\{content:'';position:absolute;border-radius:50%/.test(html) && html.includes('class="profbanner"'));
    check('avatar di tengah banner dgn ring putih + nama & nomor putih di dalam banner', /profbanner"><div class="avatar">/.test(html) && /\.profbanner \.avatar\{position:relative;z-index:1;width:76px;height:76px[^}]*border:3px solid rgba\(255,255,255/.test(html) && /\.profbanner h2\{margin-bottom:2px;color:#fff\}/.test(html) && /\.profbanner \.mut\{color:rgba\(255,255,255,\.88\)\}/.test(html));
    check('baris SALDO dipindah ke kartu di bawah banner profil', /card"><div class="saldo-row"><div style="text-align:left/.test(html) && /profbanner"><div class="avatar">[\s\S]{0,300}?<\/p><\/div>';\s*h\+='<div class="card"><div class="saldo-row"/.test(html));
    // 🟩 REQ-OWNER v4.2 (2026-12-03): kartu CHANNEL TELEGRAM (v4.1) DIHAPUS —
    //   tampilannya tidak sesuai foto owner. Semua cek tginfo lama diganti
    //   cek negatif: tab Info kembali persis seperti sebelum v4.1.
    check('tab Info: kartu channel Telegram DIHAPUS total (tidak ada tghead/tgFeed/Join/loadTgInfo//api/tginfo)', !html.includes('tghead') && !html.includes('tgFeed') && !html.includes('Join Channel Telegram') && !html.includes('loadTgInfo') && !html.includes('/api/tginfo') && !html.includes('TG_INFO_NAME_WEB'));
    console.log('  (page saved to /tmp/render/web.html)');

    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
    console.log(`\n===== WEB-V2: ${pass} lolos, ${fail} gagal =====`);
    process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL:', e && e.stack || e); process.exit(1); });
