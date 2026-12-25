// ======================================================
// ⚠️ CATATAN PENTING UNTUK MAIN BOT:
// 1. Bot Buyer ini sudah diperbaiki: Jika Timeout, stok Gmail akan dikembalikan otomatis.
// 2. Pastikan di MAIN BOT, "AUTO PAY WORKER" menggunakan:
//    db.prepare(`DELETE FROM emails WHERE id = ?`).run(email.id);
//
// 📌 BOT INI HANYA UNTUK PEMBELIAN GMAIL (GMAIL ONLY)
// 📌 Diskon 5% untuk pembelian 4 Gmail ke atas
// 🔥 Pembelian GMAIL menggunakan APIQRIS API (QRIS OTOMATIS)
// 🆕 [APIQRIS] API pembayaran = APIQris (app.apiqris.com):
//    • POST /v1/invoices               { amount, order_id }  -> QRIS dinamis
//    • GET  /v1/invoices/{id}          -> status tagihan (pending/paid/expired/cancelled)
//    • POST /v1/invoices/{id}/cancel   -> batalkan tagihan
//    Base URL: https://app.apiqris.com/v1 (auth: Authorization Bearer / x-api-key)
//    Deteksi pembayaran: polling status tiap ±7 detik + tick cron per menit (Workers).
// 🆕 [APIQRIS] SET API dari bot: API Key bisa di-set/GANTI/DIHAPUS lewat
//    panel 🔵 Set API QRIS (/setapiqris — alias /settokoshopp tetap jalan) —
//    nilai DB menimpa seting-buyer.js; hapus = kembali ke nilai seting-buyer.js.
// 🆕 [APIQRIS] TOPUP SALDO: user topup saldo via 🔵 QRIS APIQris,
//    saldo masuk OTOMATIS (tabel saldo_topups, 1 tagihan aktif per user).
// 🆕 [APIQRIS] Beli Gmail bisa pilih metode: 💎 Saldo / 🔵 QRIS APIQris.
// ✨ ANTI-NUMPUK MAX: Edit Teks, Hapus Teks saat QRIS, Hapus QRIS saat buka menu lain
// ✨ START MENU BOLEH MENUMPUK: Saat ketik /start, pesan lama tidak dihapus
// ✨ AUTO BANNER: Jika banners/banner.jpg tidak ada, auto download dari link default
// ✨ DYNAMIC KEYBOARD: Admin & User memiliki tombol yang berbeda
// ✨ LIVE CHAT 2 ARAH: Dengan tombol Balas & Stop Chat di kedua sisi
// ✨ PERMANENT STATE: State input disimpan di DB (Anti nyangkut saat bot restart)
// ✨ BANNER GAMBAR LOKAL: Upload langsung gambar, tanpa link
// ✅ FIXED: Backup & Restore lengkap (DB + SEMUA Banner + Verifikasi)
// 🆕 [FIX SALDO] 💎 Saldo user sekarang IKUT ter-backup & ter-restore secara UTUH
//    (restore bot_users lengkap: saldo + referral_code + referred_by + referral_history)
// ✅ AUTO BACKUP: Configurable (mulai dari 1 menit)
// ✅ UPTIME BOT: Monitor bot aktif berapa lama & statistik sistem
// ✅ UNIFIED BACKUP: Database + Semua Banner dalam 1 file .bak (gzip)
// ✨ FITUR REFERRAL: Ajak teman dapat saldo SETIAP KALI beli, Saldo bisa beli Gmail
// ✨ FITUR REFERRAL CLICK NOTIF: Referrer dapat notif saat linknya diklik
// ✨ MULTI BANNER: 7 jenis banner untuk berbagai jenis notifikasi
// ✨ SEMUA SUBMENU PUNYA TOMBOL "KEMBALI KE MENU UTAMA"
// ✨ RIWAYAT: TAMPILKAN DETAIL GMAIL (NAMA, EMAIL, PASS, TAHUN LAHIR) SAAT PAID/SUCCESS
// ✨ RIWAYAT: 5 ITEM PER HALAMAN + AUTO HAPUS >10 HARI
// 🆕 FITUR ADMIN ON/OFF, SET ID, & HAPUS ID WAJIB JOIN CHANNEL
// 🆕 FITUR ADMIN ON/OFF, SET ID, & HAPUS ID NOTIF CHANNEL
// 🆕 BACKUP & RESTORE SEKARANG IKUT SERTA SETTINGS (JOIN/NOTIF CHANNEL)
// 🆕 AUTO BROADCAST: Pesan otomatis ke semua user dengan tombol Beli Gmail
// 🛠️ FIXED: HAPUS BANNER (Single & All) - Regex negative lookahead
// 🛒 FIXED: PILIH JUMLAH GMAIL PAKAI TOMBOL 1-6 + CUSTOM JUMLAH
// 🛡️ [GARANSI v2 SATU-SATU] PEMBAYARAN DITERIMA dikirim SATU-PER-SATU:
//    1 pesan ringkasan + 1 pesan PER AKUN gmail. Tiap akun punya tombol
//    ✅ Done & 🛡️ Minta Garansi SENDIRI (per akun, bukan per order).
//    Klaim garansi 1 akun -> refund hanya harga 1 akun, akun lain tetap aman.
// 🛠️ [FIX GARANSI v3] "Minta Garansi" tidak lagi salah bilang "masa garansi sudah berakhir":
//    1) Hold escrow sekarang UPSERT (refresh) — order baru SELALU punya data garansi 60 menit baru
//    2) hold_until kosong/rusak -> fallback created_at + 60 menit (tidak langsung dianggap expired)
//    3) Repair otomatis baris reward_holds lama saat bot start
// 🛠️ [FIX BATAL] Semua proses input bisa dibatalkan cukup dengan TOMBOL "❌ Batal" (tanpa ketik /cancel)
// 📢 [NOTIF REFUND] Pembeli SELALU dapat notifikasi saat refund masuk saldo:
//    1) Approval dari bot toko ATAU dari bot utama (gmail.js) -> sama-sama dinotifikasi (ada dedup anti dobel)
//    2) Notif menampilkan: jumlah refund, order, saldo terbaru, cara pakai saldo
//    3) Kalau notif gagal terkirim (user belum /start / blokir bot) -> admin diberi peringatan
// 🛡️ [SET WAKTU GARANSI] Durasi garansi pembeli kini BISA DIATUR ADMIN (1-1440 menit):
//    1) Panel admin bot toko: tombol "🛡️ Waktu Garansi" (preset + input manual)
//    2) Panel bot utama: ⚙️ Reward & Withdrawal -> 🛡️ Waktu Garansi
//    3) Setelan SHARED di tabel settings (garansi_hold_minutes) -> kedua bot otomatis sinkron
//    4) Struk pembelian, tombol klaim, escrow & fallback expiry semuanya ikut nilai terbaru
// 🛠️ [FIX REFUND MULTI-BELI] Refund garansi per akun = HARGA PENUH 1 akun (getGmailPrice()),
//    BUKAN total tagihan / qty (yang sudah kena diskon). Dulu: beli 5 Gmail (diskon 5%,
//    total 23.750) -> klaim garansi 1 akun cuma dapat refund 4.750 -> kurang dari harga
//    1 akun (5.000) -> saldo refund tidak bisa dipakai beli lagi. Sekarang: refund per
//    akun selalu cukup untuk BELI KEMBALI 1 Gmail pakai saldo, sama seperti refund
//    pembelian 1 Gmail (order 1 akun tidak berubah, tetap refund penuh).
//    ⚠️ Catatan: klaim garansi yang di-approve dari BOT TOKO ini otomatis pakai rumus baru.
//    Kalau ada approval klaim yang diproses lewat panel bot utama (gmail.js), samakan
//    juga di sana: refund per akun = harga penuh 1 akun, bukan total/qty.
// ======================================================

const { Telegraf, Markup } = require("telegraf");
const Database = require("better-sqlite3");
const QRCode = require("qrcode");
const https = require("https");
const axios = require("axios"); 
const fs = require("fs");
const path = require("path");

// ======================================================
// 🤖 [SATU-VERSI] VERSI BOT BUYER — ikut sumber tunggal versi-bot.json,
//    PERSIS sama dengan SEMUA menu bot utama (HUB/VPN/PPOB/Gmail/OTP/VPS).
//    Versi diubah lewat: Panel Admin PPOB bot utama -> "🏷️ Set Versi"
//    (atau global.setBotVersion) — tersimpan permanen di versi-bot.json.
// ======================================================
const DEFAULT_BOT_VERSION = 'v9.19';
// ⚡ [TUNING] versi di-cache RAM 60 dtk (dulu readFileSync + JSON.parse di
//    SETIAP render menu utama & panel admin = baca disk sinkron tiap klik)
let __buyerVerCache = { v: null, ts: 0 };
const getBuyerBotVersion = () => {
    try {
        const __now = Date.now();
        if (__buyerVerCache.v && (__now - __buyerVerCache.ts) < 60000) return __buyerVerCache.v;
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'versi-bot.json'), 'utf8'));
        const __v = (j && j.version) ? String(j.version) : DEFAULT_BOT_VERSION;
        __buyerVerCache = { v: __v, ts: __now };
        return __v;
    } catch (e) { return (__buyerVerCache && __buyerVerCache.v) || DEFAULT_BOT_VERSION; }
};
const escBotVersion = () => String(getBuyerBotVersion()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const zlib = require("zlib");
// 🛡️ [v9.14] JARING PENGAMAN PROSES BOT BUYER — satu error async TIDAK boleh
//    mematikan bot. Node >=15 default-nya MEMATIKAN proses saat unhandledRejection,
//    jadi kalau bot buyer jalan STANDALONE (node bot-buyer.js / pm2 terpisah),
//    satu error liar = crash loop pm2 = "bot buyer ga respon". Dengan guard ini
//    error dicatat ke bot-buyer-guard-errors.log + proses TETAP JALAN.
//    (Saat ikut proses bot utama, guard app.js tetap jalan juga — tidak bentrok.)
// ⚡ [TUNING ANTI-LELAG] LOG ERROR ASINKRON + ROTASI 5MB.
//    Dulu appendFileSync di setiap error = tulis disk SINKRON per error;
//    saat error storm semua user ikut lemot. Sekarang async + rotasi otomatis.
const __BUYER_LOG_MAX = 5 * 1024 * 1024;
const __buyerLogLastCheck = {};
function __buyGuardLog(file, text) {
    try {
        const __now = Date.now();
        if (!__buyerLogLastCheck[file] || (__now - __buyerLogLastCheck[file] > 60000)) {
            __buyerLogLastCheck[file] = __now;
            try { if (fs.existsSync(file) && fs.statSync(file).size > __BUYER_LOG_MAX) fs.renameSync(file, file + '.old'); } catch (e) {}
        }
        fs.appendFile(file, text, () => {});
    } catch (e) {}
}
process.on('unhandledRejection', (reason) => {
    const msg = (reason && reason.message) || String(reason);
    console.error('🛡️ [BUYER-GUARD] unhandledRejection ditangkap (bot buyer tetap jalan):', msg);
    __buyGuardLog('bot-buyer-guard-errors.log', `[${new Date().toISOString()}] unhandledRejection: ${msg}\n${(reason && reason.stack) || ''}\n\n`);
});
process.on('uncaughtException', (err) => {
    const msg = (err && err.message) || String(err);
    console.error('🛡️ [BUYER-GUARD] uncaughtException ditangkap (bot buyer tetap jalan):', msg);
    __buyGuardLog('bot-buyer-guard-errors.log', `[${new Date().toISOString()}] uncaughtException: ${msg}\n${(err && err.stack) || ''}\n\n`);
});

// 🛡️ [v9.14] seting-buyer.js WAJIB ada — hilang (update parsial) = pakai template
//    kosong + peringatan, BUKAN crash "Cannot find module".
//    + PEMULIHAN OTOMATIS: kalau token sekarang kosong/placeholder (mis. file
//      tertimpa template ZIP saat "upload semua file"), dan ada backup
//      seting-buyer.js.bak-<waktu> yang berisi token asli
//      yang valid -> backup TERBARU yang valid otomatis dipulihkan, bot buyer
//      nyala lagi TANPA edit manual. Tidak ada backup valid -> pesan cara manual.
//
// 🏷️ [v9.21 SEWA-BUYER] MODE INSTANCE SEWAAN: saat dijalankan dengan env
//    SEWA_INSTANCE (dari panel 🏷️ Bot Buyer di bot utama), seting dibaca dari
//    seting-buyer.json di FOLDER INSTANCE (cwd) — token & admin penyewa.
//    DB buyer pakai path relatif -> otomatis database.db milik folder instance
//    (terpisah total dari buyer bot utama & buyer sewaan lain).
const IS_SEWA_BUYER = !!process.env.SEWA_INSTANCE;
let seting = null;
try {
    if (IS_SEWA_BUYER) {
        const __pInst = path.join(process.cwd(), 'seting-buyer.json');
        try {
            seting = JSON.parse(fs.readFileSync(__pInst, 'utf8')) || {};
            console.log('🏷️ [BUYER-SEWA] Instance sewaan #' + process.env.SEWA_INSTANCE + ' — seting dari ' + __pInst);
        } catch (eInst) {
            seting = {};
            console.log('ℹ️ [BUYER-SEWA] seting-buyer.json belum ada di folder instance #' + process.env.SEWA_INSTANCE + ' — buyer idle. Set token lewat bot utama: Panel Sewa -> Detail Sewaan -> 🏷️ Bot Buyer.');
        }
    } else {
        seting = require("./seting-buyer");
    }
} catch (eSet) {
    console.error('⚠️ [BUYER] seting-buyer.js TIDAK ADA (' + ((eSet && eSet.message) || eSet) + ') — dipakai config kosong sementara. Pulihkan file itu dari backup/ZIP lalu restart.');
    seting = {};
}
const __TOKEN_JELEK = (t) => !t || String(t).includes('MASUKAN_') || !/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(String(t).trim());
(function __pulihkanSetingBuyer() {
    try {
        if (IS_SEWA_BUYER) return; // mode instance: seting-buyer.json dikelola panel sewa, tidak ada backup .bak-*
        if (!__TOKEN_JELEK(seting.BOT_TOKEN)) return; // token OK — tidak ada yang perlu dipulihkan
        const fsG = require('fs');
        const pathG = require('path');
        const baks = fsG.readdirSync(__dirname)
            .filter((f) => /^seting-buyer\.js\.bak-\d+$/.test(f))
            .map((f) => ({ f, t: fsG.statSync(pathG.join(__dirname, f)).mtimeMs }))
            .sort((a, b) => b.t - a.t); // terbaru dulu
        for (const b of baks) {
            try {
                const cand = require(pathG.join(__dirname, b.f));
                if (cand && !__TOKEN_JELEK(cand.BOT_TOKEN)) {
                    fsG.copyFileSync(pathG.join(__dirname, b.f), pathG.join(__dirname, 'seting-buyer.js'));
                    try { delete require.cache[pathG.join(__dirname, 'seting-buyer.js')]; } catch (e) {}
                    seting = require('./seting-buyer');
                    console.log('✅ [BUYER v9.14] seting-buyer.js OTOMATIS DIPULIHKAN dari backup: ' + b.f);
                    console.log('   (token sebelumnya kosong/placeholder — bot buyer bisa nyala lagi tanpa edit manual)');
                    return;
                }
            } catch (e) { /* backup rusak -> coba backup berikutnya */ }
        }
        console.log('ℹ️ [BUYER v9.14] Token bot buyer kosong/placeholder & tidak ada backup valid (seting-buyer.js.bak-*).');
        console.log('   👉 Isi BOT_TOKEN bot KEDUA dari @BotFather di seting-buyer.js, lalu restart.');
    } catch (e) { /* jangan pernah mati karena pemulihan */ }
})();
// 🧩 [v9.14] Cek integritas file bot buyer — deteksi update parsial (kotak
//    peringatan jelas di log, bot tetap jalan sebisanya).
(function __cekIntegritasBuyer() {
    // [v9.21 SEWA-BUYER] mode instance: seting-buyer.js utama tidak relevan
    const __wajib = IS_SEWA_BUYER ? ['modules/blockquote.js'] : ['seting-buyer.js', 'modules/blockquote.js'];
    let __fsC, __pathC;
    try { __fsC = require('fs'); __pathC = require('path'); } catch (e) { return; }
    const __kurang = __wajib.filter((f) => { try { return !__fsC.existsSync(__pathC.join(__dirname, f)); } catch (e) { return false; } });
    if (__kurang.length) {
        console.error('╔══════════════════════════════════════════════════════════════');
        console.error('║ ⚠️  [BUYER] FILE BOT BUYER BELUM LENGKAP — UPDATE PARSIAL!');
        for (const f of __kurang) console.error(`║   ❌ ${f} TIDAK ADA`);
        console.error('║ 👉 Upload semua file ZIP terbaru (timpa semua) lalu: pm2 restart all');
        console.error('╚══════════════════════════════════════════════════════════════');
    }
})();

// ======================================================
// CONFIG & INIT
// ======================================================
const BOT_TOKEN = seting.BOT_TOKEN;
const ADMIN_ID = Number(seting.ADMIN_ID);

const ADMIN_USERNAME = seting.ADMIN_USERNAME || "";
const ADMIN_LINK = ADMIN_USERNAME 
    ? `https://t.me/${ADMIN_USERNAME.replace('@', '')}` 
    : `tg://user?id=${ADMIN_ID}`;

const SELL_PRICE = Number(seting.GMAIL_SELL_PRICE) || 5000;
// ⏰ [BATAS BAYAR 15 MENIT] Tagihan QRIS (beli Gmail & topup saldo) berlaku
//    15 MENIT — dipakai semua teks "Bayar sebelum"/"berlaku" + durasi polling
//    otomatis (beli & topup) di bawah. SAMAKAN dgn bot PPOB
//    (global.topupExpiredMinutes = 15) supaya cocok dgn tulisan template
//    QRIS: "!! QRIS HANYA BERLAKU 15 MENIT !!".
const QR_EXPIRY_MINUTES = 15;
const POLL_INTERVAL_MS = 7000;

const DISCOUNT_THRESHOLD = 4;
const DISCOUNT_PERCENT = 5;

// 🛡️ [GARANSI v1.0] Masa garansi pembeli (menit) — reward worker ditahan selama ini
// 🛡️ [SET WAKTU GARANSI] Nilai DEFAULT saja — durasi AKTIF dibaca dinamis dari database
//    (tabel settings, kunci 'garansi_hold_minutes', dibagi dengan bot utama gmail.js)
//    lewat getGaransiMinutes(). Admin bisa mengubahnya dari panel admin bot toko
//    maupun panel ⚙️ Reward & Withdrawal di bot utama.
const GARANSI_DEFAULT_MINUTES = 60;
// 🛡️ Map receipt garansi: purchaseId -> { chatId, messageId } (untuk update tombol setelah selesai)
const garansiReceipts = new Map();

const CHANNEL_USERNAME = "@infogmail2026";
const CHANNEL_URL      = "https://t.me/infogmail2026";
const CHANNEL_CHAT_ID  = "@infogmail2026";

const SEPARATOR_LINE = "✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨"; // [RAPIH v9.23] sama dgn SEP bot utama — seragam kedua bot
const SEPARATOR_BOLD = `<b>${SEPARATOR_LINE}</b>`;

// 🔵 [APIQRIS] Helper tagihan QRIS dinamis — format seragam.
//    • AQ_LINE_SEP : garis ━ polos 31 karakter untuk kartu tagihan QRIS.
//    • aqFmtWIB    : format "12 Nov 2026, 12.04 WIB".
//    • aqFmtRp     : "Rp 1.002".
const AQ_LINE_SEP = '━'.repeat(31);
function aqFmtWIB(ts) {
    try {
        return new Date(Number(ts)).toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        }) + ' WIB';
    } catch (e) { return String(new Date(Number(ts)).toISOString()); }
}
function aqFmtRp(n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); }

const REFERRAL_BONUS = 200;
const BOT_USERNAME_FROM_SETING = seting.BOT_USERNAME || "";
const BOT_USERNAME_REF = BOT_USERNAME_FROM_SETING.replace('@', '');

const BANNER_DIR = path.join(__dirname, 'banners-buyer'); // [v2.5] folder terpisah agar tidak ikut terhapus 'Hapus Semua Banner' modul lain
const DEFAULT_BANNER_URL = "https://i.ibb.co.com/rKyHX2xJ/image.jpg";

const BANNER_TYPES = {
    main:             { file: 'banner.jpg',                    label: '🖼️ Banner Utama (Menu)',           desc: 'Banner default untuk menu utama' },
    admin_gmail:      { file: 'banner_admin_gmail.jpg',        label: '🚀 Mode Admin: Gmail Diterima',     desc: 'Saat admin beli Gmail (GRATIS)' },
    payment_received: { file: 'banner_payment_received.jpg',    label: '💰 Pembayaran Diterima',           desc: 'Saat pembayaran user sukses (QRIS/Saldo)' },
    admin_order:      { file: 'banner_admin_order.jpg',         label: '🎁 Order Gmail Admin (Gratis)',    desc: 'Notif channel: Order Admin Gratis' },
    new_order:        { file: 'banner_new_order.jpg',           label: '🛒 Order Gmail Baru',               desc: 'Notif channel: Order baru masuk' },
    order_success:    { file: 'banner_order_success.jpg',       label: '✅ Order Gmail Berhasil',          desc: 'Notif channel: Order sukses' },
    order_cancelled:  { file: 'banner_order_cancelled.jpg',     label: '❌ Order Gmail Kedaluwarsa/Batal', desc: 'Notif channel: Order expired/cancelled' }
};

const BANNER_FILE = path.join(BANNER_DIR, BANNER_TYPES.main.file);

if (!fs.existsSync(BANNER_DIR)) {
    try { fs.mkdirSync(BANNER_DIR, { recursive: true }); } catch(e) {}
}

async function ensureBannerExists() {
    try {
        if (!fs.existsSync(BANNER_DIR)) {
            fs.mkdirSync(BANNER_DIR, { recursive: true });
        }
        if (!fs.existsSync(BANNER_FILE)) {
            console.log("📁 Banner lokal tidak ditemukan. Mengunduh banner default...");
            const response = await axios.get(DEFAULT_BANNER_URL, { 
                responseType: 'arraybuffer',
                timeout: 15000 
            });
            const imageBuffer = Buffer.from(response.data, 'binary');
            fs.writeFileSync(BANNER_FILE, imageBuffer);
            console.log("✅ Banner default berhasil dibuat secara otomatis!");
        }
    } catch (e) {
        console.error("⚠️ Gagal membuat banner otomatis (akan pakai URL):", e.message);
    }
}

const __bannerPathCache = new Map(); // type -> { path|null, ts }
const __BANNER_PATH_TTL = 30000;

function getBannerPath(type = 'main') {
    // ⚡ [TUNING] cache path banner 30 dtk (dulu: 2x existsSync syscall di
    //    SETIAP balasan = overhead disk tiap klik). Upload/hapus/restore
    //    banner otomatis mengosongkan cache (lihat __bannerPathCacheClear).
    try {
        const __now = Date.now();
        const __hit = __bannerPathCache.get(type);
        if (__hit && (__now - __hit.ts) < __BANNER_PATH_TTL) return __hit.path;
        const conf = BANNER_TYPES[type] || BANNER_TYPES.main;
        const filePath = path.join(BANNER_DIR, conf.file);
        let result = null;
        if (fs.existsSync(filePath)) result = filePath;
        else if (type !== 'main' && fs.existsSync(BANNER_FILE)) result = BANNER_FILE;
        __bannerPathCache.set(type, { path: result, ts: __now });
        return result;
    } catch (e) {}
    return null;
}
// Kosongkan cache path + file_id (dipanggil saat banner di-upload/hapus/di-restore)
function __bannerPathCacheClear(type) {
    try {
        if (type) { __bannerPathCache.delete(type); __photoFidCache.delete('buyer::' + type); }
        else { __bannerPathCache.clear(); __photoFidCache.clear(); }
    } catch (e) {}
}

function getBannerInfo() {
    const info = {};
    for (const [key, conf] of Object.entries(BANNER_TYPES)) {
        const filePath = path.join(BANNER_DIR, conf.file);
        let size = 0;
        let exists = false;
        try {
            if (fs.existsSync(filePath)) {
                exists = true;
                size = (fs.statSync(filePath).size / 1024).toFixed(2);
            }
        } catch(e) {}
        info[key] = { ...conf, exists, size, path: filePath };
    }
    return info;
}

function deleteBannerFile(type = 'main') {
    __bannerPathCacheClear(type); // ⚡ cache dibuang dulu (anti banner lama nyangkut)
    try {
        const conf = BANNER_TYPES[type] || BANNER_TYPES.main;
        const filePath = path.join(BANNER_DIR, conf.file);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            return true;
        }
    } catch (e) {
        console.error("[Hapus Banner] Error:", e.message);
    }
    return false;
}

function deleteAllBanners() {
    __bannerPathCacheClear(); // ⚡ kosongkan cache path & file_id semua banner
    let deleted = 0;
    for (const conf of Object.values(BANNER_TYPES)) {
        try {
            const filePath = path.join(BANNER_DIR, conf.file);
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                deleted++;
            }
        } catch(e) {}
    }
    return deleted;
}

// ======================================================
// 🔵 APIQRIS API CONFIG (pengganti TOKOSHOPP + CASAKU + QIOSPAY)
// ------------------------------------------------------
// Sumber API: APIQris resmi — https://apiqris.com (Dokumentasi API).
//   • Base   : https://app.apiqris.com/v1
//   • Auth   : header "Authorization: Bearer <APIQRIS_API_KEY>"
//              (didukung juga header "x-api-key" — dua-duanya dikirim)
//   • CREATE : POST /v1/invoices  { amount, order_id }
//     -> { data: { id, ref_id, amount, unique_code, total_amount, status,
//          qris_content (EMV string), qr_image_url, pay_url, expires_at,
//          merchant_name, merchant_code, mode } }
//   • STATUS : GET  /v1/invoices/{id}  -> { data: { status: 'pending' |
//          'paid' | 'expired' | 'cancelled', paid_at, ... } }
//   • CANCEL : POST /v1/invoices/{id}/cancel -> { data: { status: 'cancelled' } }
//   • LIST   : GET  /v1/invoices  -> { data: [ ... ] } (utk tes koneksi)
//   • CALLBACK (webhook dari dashboard): header
//     "X-APIQris-Signature: t=<unix>,v1=<hmac>" dengan
//     v1 = HMAC-SHA256(APIQRIS_PRIVATE_KEY, t + "." + rawBody);
//     payload: { event: 'invoice.paid', id, order_id, total_amount, status }
//     — verifikasi memakai verifyApiqrisCallbackSignature() di bawah.
//
// Catatan APIQris: dana TIDAK ditampung (tidak ada saldo akun gateway) —
// pembayaran langsung masuk ke QRIS merchant (settlement bank/e-wallet).
// Setiap tagihan diberi KODE UNIK (unique_code) sehingga total_amount
// berbeda per tagihan — pembayaran dicocokkan otomatis oleh APIQris.
//
// Kredensial DINAMIS: panel 🔵 Set API QRIS menyimpan API Key di
// tabel bot_settings (database.db) dan MENIMPA nilai seting-buyer.js.
// Hapus API key dari panel -> kembali memakai nilai seting-buyer.js.
// ======================================================
const APIQRIS_API_KEY_FILE = String(seting.APIQRIS_API_KEY || '').trim();
const APIQRIS_PRIVATE_KEY_FILE = String(seting.APIQRIS_PRIVATE_KEY || '').trim();
const APIQRIS_MERCHANT_CODE_FILE = String(seting.APIQRIS_MERCHANT_CODE || '').trim();
const APIQRIS_HOST = 'app.apiqris.com';
const APIQRIS_BASE_PATH = '/v1';

let __aqCfgCache = { key: undefined, ts: 0 };
function aqCfgApiKey() {
    // ⚡ cache RAM 5 dtk — panel & polling sering memanggil fungsi ini
    const now = Date.now();
    if (__aqCfgCache.key !== undefined && (now - __aqCfgCache.ts) < 5000) return __aqCfgCache.key;
    let v = '';
    try {
        const r = db.prepare(`SELECT value FROM bot_settings WHERE key = 'apiqris_api_key'`).get();
        v = String((r && r.value) || '').trim();
    } catch (e) { v = ''; }
    __aqCfgCache = { key: v, ts: now };
    return v;
}
function aqCfgSetKey(val) {
    try {
        db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('apiqris_api_key', ?, datetime('now'))`)
            .run(String(val || ''));
        __aqCfgCache = { key: String(val || '').trim(), ts: Date.now() };
        return true;
    } catch (e) { console.error('[APIQRIS] set api key: ' + e.message); return false; }
}
function aqCfgClearKey() { return aqCfgSetKey(''); }
// Sumber kunci: database (panel bot) menimpa seting-buyer.js (fallback).
function apiqrisCredsNow() {
    const dbKey = aqCfgApiKey();
    return {
        apiKey: dbKey || APIQRIS_API_KEY_FILE,
        keySrc: dbKey ? 'database' : (APIQRIS_API_KEY_FILE ? 'seting-buyer.js' : 'kosong'),
        privateKey: APIQRIS_PRIVATE_KEY_FILE,
        merchantCode: APIQRIS_MERCHANT_CODE_FILE,
    };
}
const apiqrisReady = () => !!apiqrisCredsNow().apiKey;

// ── CLIENT API APIQRIS (JSON POST/GET + timeout) ────────────────
function apiqrisRequest(apiPath, payload = null, method = 'POST') {
    return new Promise((resolve, reject) => {
        const cred = apiqrisCredsNow();
        if (!cred.apiKey) return reject(new Error('API Key APIQris belum diatur'));
        const data = (payload && method === 'POST') ? JSON.stringify(payload) : null;
        const path = APIQRIS_BASE_PATH + apiPath;
        const options = {
            hostname: APIQRIS_HOST,
            path,
            method: method,
            headers: {
                'Accept': 'application/json',
                'Authorization': 'Bearer ' + cred.apiKey,
                'x-api-key': cred.apiKey,
                'User-Agent': 'BotBuyer-Gmail/1.0 (apiqris)',
            }
        };
        if (data) {
            options.headers['Content-Type'] = 'application/json';
            options.headers['Content-Length'] = Buffer.byteLength(data);
        }
        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    if (res.statusCode >= 400) {
                        const msg = (parsed && (parsed.message || (parsed.error && (parsed.error.message || parsed.error)))) || ('HTTP ' + res.statusCode);
                        const err = new Error(msg);
                        err.data = parsed;
                        err.statusCode = res.statusCode;
                        return reject(err);
                    }
                    resolve(parsed);
                }
                catch (e) {
                    reject(new Error(`Respons bukan JSON dari APIQris (HTTP ${res.statusCode})`));
                }
            });
        });
        req.on('error', reject);
        req.setTimeout(25000, () => { req.destroy(); reject(new Error('APIQris Timeout')); });
        if (data) req.write(data);
        req.end();
    });
}

// Normalisasi status APIQRIS -> 'paid' | 'expired' | 'pending'
function detectPaymentStatusApiqris(res) {
    let s = '';
    if (res && typeof res.status === 'string') s = res.status.toLowerCase();
    else if (res && res.data && typeof res.data.status === 'string') s = res.data.status.toLowerCase();
    if (s === 'paid' || s === 'succeeded' || s === 'success' || s === 'settlement' ||
        s === 'settled' || s === 'completed' || s === 'lunas' || s === 'true') return 'paid';
    if (s === 'expired' || s.includes('cancel') || s.includes('expire') ||
        s === 'failed' || s === 'void' || s === 'refunded') return 'expired';
    return 'pending';
}

// Buat tagihan QRIS APIQRIS. Return selalu bentuk normal:
// { ok, transactionId, qrImage, qrString, nominal, total, expiresAt, payUrl, status, merchantName, merchantCode }
async function generateApiqrisPayment(amount, orderId) {
    const res = await apiqrisRequest('/invoices', { amount: Math.round(Number(amount) || 0), order_id: String(orderId) });
    const d = (res && res.data && typeof res.data === 'object') ? res.data : (res || {});
    const ok = !!(d && d.id && d.status !== 'failed');
    if (!ok) {
        return { ok: false, message: (res && (res.message || res.error)) || 'Respons API tidak lengkap' };
    }
    return {
        ok: true,
        transactionId: String(d.id),
        qrImage: String(d.qr_image_url || ''),
        qrString: String(d.qris_content || ''),
        nominal: Number(d.amount ?? amount),
        total: Number(d.total_amount ?? d.amount ?? amount),
        uniqueCode: Number(d.unique_code ?? 0),
        expiresAt: d.expires_at || null,
        payUrl: d.pay_url || '',
        status: d.status || 'pending',
        merchantName: d.merchant_name || '',
        merchantCode: d.merchant_code || '',
    };
}

async function checkApiqrisPaymentStatus(trxId) {
    try {
        if (!trxId) return 'pending';
        const res = await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)), null, 'GET');
        return detectPaymentStatusApiqris(res);
    } catch (err) {
        return 'pending';
    }
}

async function cancelApiqrisPayment(trxId) {
    try {
        if (!trxId) return null;
        return await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)) + '/cancel', null, 'POST');
    } catch (e) {
        return null;
    }
}

// 🧪 Cek status API & toko APIQRIS (dipakai panel admin: tes koneksi &
//    lihat info merchant + transaksi terbaru). APIQris tidak menampung dana
//    sehingga TIDAK ada endpoint saldo — dana langsung masuk ke QRIS merchant.
async function getApiqrisStatus() {
    return await apiqrisRequest('/invoices?per_page=5', null, 'GET');
}

// 💳 [STATUS APIQRIS] Normalisasi respons GET /v1/invoices.
//    API membungkus datanya di r.data — cek kedua bentuknya.
function parseApiqrisStatus(res) {
    const arr = (res && Array.isArray(res.data)) ? res.data : ((res && res.data && Array.isArray(res.data.data)) ? res.data.data : []);
    const first = arr[0] || {};
    const counts = { paid: 0, pending: 0, expired: 0 };
    for (const it of arr) {
        const st = detectPaymentStatusApiqris(it);
        if (counts[st] !== undefined) counts[st]++;
    }
    return {
        connected: true,
        merchantName: first.merchant_name || '',
        merchantCode: first.merchant_code || apiqrisCredsNow().merchantCode || '',
        qrisLabel: first.qris_account_label || '',
        mode: first.mode || '',
        latest: arr.slice(0, 5).map(it => ({
            id: String(it.id || ''),
            refId: String(it.ref_id || ''),
            status: detectPaymentStatusApiqris(it),
            total: Number(it.total_amount ?? 0),
            createdAt: it.created_at || '',
        })),
        raw: res,
    };
}

// 💳 [STATUS APIQRIS] Teks kartu status — dipakai tombol Panel Admin,
//    Panel API QRIS & perintah /cekapiqris (format seragam).
function buildApiqrisStatusText(r) {
    const p = parseApiqrisStatus(r);
    const latestLines = (p.latest || []).map(t =>
        `│  • <code>${escAq(t.id.slice(0, 8))}</code> ${escAq(t.refId)} — ${t.status === 'paid' ? '✅ lunas' : (t.status === 'expired' ? '⏰ hangus' : '⏳ pending')} (${aqFmtRp(t.total)})`
    );
    const lines = [
        ` ${AQ_LINE_SEP}`,
        `💳 <b>STATUS API QRIS — BOT BUYER</b>`,
        ` ${AQ_LINE_SEP}`,
        `├ 🔌 Koneksi    : <b>✅ OK</b> (app.apiqris.com)`,
        `├ 🏪 Merchant   : ${escAq(p.merchantName || '-')}`,
        `├ 🏷️ Kode Toko  : <code>${escAq(p.merchantCode || '-')}</code>`,
    ];
    if (p.qrisLabel) lines.push(`├ 📱 QRIS       : ${escAq(p.qrisLabel)}`);
    if (p.mode) lines.push(`├ 🧪 Mode       : ${escAq(p.mode)}`);
    lines.push(`├ 🔑 API Key    : ✅ terpasang <i>(${escAq(apiqrisCredsNow().keySrc)})</i>`);
    lines.push(`└ 🕒 Dicek      : ${aqFmtWIB(Date.now())}`);
    lines.push(` ${AQ_LINE_SEP}`);
    if (latestLines.length) {
        lines.push(`🧾 <b>5 transaksi terakhir:</b>`, ...latestLines, ` ${AQ_LINE_SEP}`);
    }
    lines.push(`💡 Dana pembayaran <b>TIDAK ditampung APIQris</b> — langsung masuk ke QRIS merchant Anda (Riswan Acil). Tidak ada saldo gateway untuk dicairkan.`);
    return lines.join('\n');
}

// 🔐 [APIQRIS] Verifikasi tanda tangan callback HMAC SHA-256.
//    Header callback: "X-APIQris-Signature: t=<unix>,v1=<hex>"
//    v1 = HMAC-SHA256(privateKey, t + "." + rawBody); timestamp tolak >300 dtk.
//    Dipakai bila dashboard APIQris mengirim webhook ke server bot
//    (mode polling di bawah TIDAK membutuhkan ini).
function verifyApiqrisCallbackSignature(rawBody, signatureHeader, privateKey) {
    try {
        const crypto = require('crypto');
        const key = String(privateKey || apiqrisCredsNow().privateKey || '');
        if (!key) return { ok: false, reason: 'Private key APIQris belum diatur' };
        const sig = {};
        for (const part of String(signatureHeader || '').split(',')) {
            const idx = part.indexOf('=');
            if (idx > 0) sig[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
        }
        if (!sig.t || !sig.v1) return { ok: false, reason: 'Header tanda tangan tidak lengkap' };
        if (Math.abs(Date.now() / 1000 - Number(sig.t)) > 300) return { ok: false, reason: 'Timestamp callback kedaluwarsa (>300 dtk)' };
        const expected = crypto.createHmac('sha256', key).update(sig.t + '.' + String(rawBody || '')).digest('hex');
        const a = Buffer.from(expected);
        const b = Buffer.from(String(sig.v1));
        const same = (a.length === b.length) && crypto.timingSafeEqual(a, b);
        return { ok: same, reason: same ? '' : 'Tanda tangan tidak cocok', event: null };
    } catch (e) {
        return { ok: false, reason: e.message };
    }
}

// [v2.5] TIDAK ada process.exit: bot buyer hidup dalam SATU PROSES dengan bot utama.
// Kalau token buyer kosong, bot utama TETAP harus jalan normal.
let __BUYER_OK = true;
// 🟩 [v9.85 DIAG-BOOT] telemetri stage boot buyer — terbaca via /health.
try {
    globalThis.__BUYER_STAGE = 'module-loaded';
    globalThis.__BUYER_BOOT_ERROR = null;
} catch (e) {}
if (!BOT_TOKEN) {
    __BUYER_OK = false;
    try { globalThis.__BUYER_STAGE = 'token-invalid'; globalThis.__BUYER_BOOT_ERROR = 'BOT_TOKEN kosong di seting-buyer'; } catch (e) {}
    console.log("❌ [BUYER] BOT_TOKEN kosong di seting-buyer" + (IS_SEWA_BUYER ? ".json (instance sewaan)" : ".js") + " - Bot Buyer TIDAK dijalankan (bot utama tetap jalan normal).");
    if (IS_SEWA_BUYER) {
        console.log("   👉 [BUYER-SEWA] Set token lewat bot utama: Panel Sewa -> Detail Sewaan -> 🏷️ Bot Buyer.");
    } else {
        console.log("   👉 Isi BOT_TOKEN di seting-buyer.js dengan token bot KEDUA (harus BEDA dari seting.json), lalu restart.");
    }
} else if (__TOKEN_JELEK(BOT_TOKEN)) {
    // 🛡️ [v9.14] token placeholder (mis. file tertimpa template ZIP) = jangan
    //    launch (401 sia-sia), kasih instruksi pemulihan yang JELAS.
    __BUYER_OK = false;
    console.log("❌ [BUYER] BOT_TOKEN di seting-buyer" + (IS_SEWA_BUYER ? ".json (instance sewaan)" : ".js") + " masih PLACEHOLDER/salah format — Bot Buyer TIDAK dijalankan.");
    if (IS_SEWA_BUYER) {
        console.log("   👉 [BUYER-SEWA] Set/Ganti token lewat bot utama: Panel Sewa -> Detail Sewaan -> 🏷️ Bot Buyer.");
    } else {
        console.log("   👉 Kemungkinan seting-buyer.js tertimpa template saat upload ZIP (fix v9.13 'upload semua file').");
        console.log("   👉 PULIHKAN: ls -1t seting-buyer.js.bak-*  lalu  cp seting-buyer.js.bak-<waktu> seting-buyer.js");
        console.log("   👉 Atau isi BOT_TOKEN bot KEDUA dari @BotFather (format: 123456789:AAxxxx...), lalu: pm2 restart all");
    }
}

const bot = new Telegraf(BOT_TOKEN || "0:BUYER_TOKEN_BELUM_DIISI");
// 🛡️ [v9.14] anti-crash: modules/blockquote.js hilang = pesan tampil tanpa
//    blockquote + peringatan, BUKAN bot buyer mati total.
try { require('./modules/blockquote')(bot.telegram); } catch (eBq) { console.error('⚠️ [BUYER] modules/blockquote.js gagal dimuat (' + ((eBq && eBq.message) || eBq) + ') — pesan tanpa blockquote. Upload file itu dari ZIP terbaru.'); } // 🧱 [BLOCKQUOTE v1]
// 🌈 [RAINBOW v1] SEMUA tombol bot buyer berwarna pelangi (bukan emoji) —
//    cycle 3 warna resmi `style` (primary/success/danger) per posisi.
//    Detail & cara kerja: modules/rainbow.js
try { require('./modules/rainbow')(bot.telegram); } catch (eRainbow) { console.error('⚠️ [BUYER] modules/rainbow.js gagal dimuat (' + ((eRainbow && eRainbow.message) || eRainbow) + ') — tombol kembali gaya biasa.'); }
// 🛡️ [v9.14] Semua error dari handler Telegraf masuk sini — error user/update
//    TIDAK pernah melempar crash ke proses bot buyer.
bot.catch((err, ctx) => {
    const __cm = (err && err.message) || String(err);
    console.error(`🛡️ [BUYER-CATCH] Error update ${(ctx && ctx.update && ctx.update.update_id) || '-'}:`, __cm);
    __buyGuardLog('bot-buyer-guard-errors.log', `[${new Date().toISOString()}] bot.catch: ${__cm}\n${(err && err.stack) || ''}\n\n`);
});

// ==========================================================
// 🛡️ [FIX TOMBOL DIAM v1] SAFETY-ANSWER UNTUK SEMUA TOMBOL BUYER
//   Dulu: handler error senyap / guard return tanpa answerCbQuery ->
//   tombol terlihat DIAM (spinner terus, tanpa reaksi).
//   Kini: 6 detik tanpa jawaban -> auto-answer "⏳ Masih diproses...";
//   handler selesai tanpa jawaban -> auto-answer kosong (tombol lepas).
// ==========================================================
bot.use(async (ctx, next) => {
    try {
        if (!ctx || !ctx.callbackQuery) return next();
        let __ans = false;
        const __origAns = ctx.answerCbQuery.bind(ctx);
        ctx.answerCbQuery = async (...a) => { __ans = true; return __origAns(...a); };
        const __t = setTimeout(() => {
            if (!__ans) { __ans = true; try { __origAns('⏳ Masih diproses... kalau tidak ada reaksi, klik lagi.').catch(() => {}); } catch (e) {} }
        }, 6000);
        try { await next(); }
        finally {
            clearTimeout(__t);
            if (!__ans) { __ans = true; try { await __origAns(); } catch (e) {} }
        }
    } catch (eSafe) { return next(); }
});

let BOT_START_TIME = Date.now();

// 🛡️ [v9.86 DB-GUARD] Pembukaan DB + pragma dibungkus try/catch: bila kuota
//    DO free tier habis saat boot, modul TETAP dimuat (mode terbatas) —
//    tidak lagi membuat seluruh bot-buyer gagal dimuat (latch v9.85).
const __DBG = require('./db-guard');
let db = null;
try {
    db = new Database("database.db");
    db.pragma("journal_mode = WAL");
    // ⚡ [TUNING] busy_timeout: DB yang sama juga dipakai modul Gmail. Dulu tanpa
    //    busy_timeout -> bentrok tulis antar pengguna = error SQLITE_BUSY acak.
    db.pragma("busy_timeout = 5000");
    db.pragma("synchronous = NORMAL");
} catch (eDbOpen) {
    db = null;
    try { __DBG.noteError(eDbOpen); } catch (eDbN) {}
    console.error('🛡️ [v9.86][BUYER] DB gagal dibuka saat boot — MODE TERBATAS (modul tetap dimuat):', (eDbOpen && eDbOpen.message) || eDbOpen);
}
if (!db) {
    // Proxy "mati": setiap akses DB melempar error yang JELAS — handler
    // menangkapnya lalu menampilkan PEMBERITAHUAN SISTEM ala web (bukan diam).
    const __dbDownMsg = 'DB-GUARD v9.86: database belum tersedia (mode terbatas)';
    db = new Proxy({}, { get: () => (...args) => { throw new Error(__dbDownMsg); } });
}

// 🛡️ [v9.86] Skema buyer dipindah ke fungsi agar BISA DI-RETRY otomatis
//    (dari /start & tick cron per menit) saat kuota DB menyala kembali —
//    pulih tanpa deploy ulang.
function __ensureBuyerSchemaCore() {
db.exec(`
    CREATE TABLE IF NOT EXISTS gmail_purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        buyer_id INTEGER NOT NULL,
        email_id INTEGER NOT NULL,
        email_ids TEXT,
        amount INTEGER NOT NULL,
        quantity INTEGER DEFAULT 1,
        pay_trx_id TEXT UNIQUE,
        qr_string TEXT,
        qr_message_id INTEGER,
        button_message_id INTEGER,
        status TEXT DEFAULT 'pending',
        created_at TEXT,
        paid_at TEXT
    );
`);
// 🔄 MIGRASI: kolom casaku_trx_id (era Casaku) diganti nama pay_trx_id.
// SQLite >= 3.25 mendukung RENAME COLUMN; index ikut diperbarui otomatis.
// DB baru langsung punya pay_trx_id -> ALTER gagal & diabaikan.
try { db.exec(`ALTER TABLE gmail_purchases RENAME COLUMN casaku_trx_id TO pay_trx_id`); }
catch (e) { /* kolom lama tidak ada (DB baru / sudah dimigrasi) — aman */ }

db.exec(`
    CREATE TABLE IF NOT EXISTS bot_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT
    );
`);
db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('gmail_price', ?, datetime('now'))`).run(String(SELL_PRICE));

// ======================================================
// 🛡️ [GARANSI v1.0] TABEL ESCROW REWARD (dibagi dengan bot utama gmail.js)
// Reward worker DITAHAN 60 menit sebagai garansi pembeli:
//   ✅ Done            -> release_requested (cair cepat)
//   🛡️ Minta Garansi   -> claimed (admin putuskan: setujui = hangus+refund / tolak = cair)
//   Tanpa aksi 60 menit-> otomatis cair oleh interval bot utama
// ======================================================
db.exec(`
    CREATE TABLE IF NOT EXISTS reward_holds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_id INTEGER NOT NULL UNIQUE,
        purchase_id INTEGER,
        buyer_id INTEGER,
        worker_id INTEGER,
        amount INTEGER DEFAULT 0,
        status TEXT DEFAULT 'holding',
        hold_until TEXT,
        created_at TEXT,
        claim_text TEXT,
        claim_at TEXT,
        resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_reward_holds_status ON reward_holds(status);
    CREATE INDEX IF NOT EXISTS idx_reward_holds_purchase ON reward_holds(purchase_id);
    CREATE INDEX IF NOT EXISTS idx_reward_holds_worker ON reward_holds(worker_id);
`);
try { db.prepare(`ALTER TABLE emails ADD COLUMN purchase_id INTEGER`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE reward_holds ADD COLUMN done_at TEXT`).run(); } catch(e) {}

db.exec(`
    CREATE TABLE IF NOT EXISTS bot_users (
        user_id INTEGER PRIMARY KEY,
        first_name TEXT,
        username TEXT,
        joined_at TEXT DEFAULT (datetime('now')),
        referral_code TEXT,
        referred_by INTEGER,
        saldo INTEGER DEFAULT 0
    );
`);

try { db.prepare(`ALTER TABLE bot_users ADD COLUMN referral_code TEXT`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE bot_users ADD COLUMN referred_by INTEGER`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE bot_users ADD COLUMN saldo INTEGER DEFAULT 0`).run(); } catch(e) {}
// 🌐 [BAHASA] Preferensi bahasa user: 'id' (default) / 'en'
try { db.prepare(`ALTER TABLE bot_users ADD COLUMN lang TEXT DEFAULT 'id'`).run(); } catch(e) {}

db.exec(`
    CREATE TABLE IF NOT EXISTS referral_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        referrer_id INTEGER NOT NULL,
        referred_id INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        type TEXT DEFAULT 'referral_bonus',
        created_at TEXT DEFAULT (datetime('now'))
    );
`);

db.exec(`
    CREATE TABLE IF NOT EXISTS user_states (
        user_id INTEGER PRIMARY KEY,
        state TEXT,
        target_id INTEGER
    );
`);

db.exec(`
    CREATE INDEX IF NOT EXISTS idx_gmail_buyer_status ON gmail_purchases(buyer_id, status);
    CREATE INDEX IF NOT EXISTS idx_gmail_trx ON gmail_purchases(pay_trx_id);
`);

try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN qr_message_id INTEGER`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN button_message_id INTEGER`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN email_ids TEXT`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN quantity INTEGER`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN payment_method TEXT DEFAULT 'qris'`).run(); } catch(e) {}
try { db.prepare(`ALTER TABLE gmail_purchases ADD COLUMN saldo_used INTEGER DEFAULT 0`).run(); } catch(e) {}
} // ← akhir __ensureBuyerSchemaCore() [v9.86]

// 🛡️ [v9.86] Eksekusi awal skema inti — GAGAL TIDAK MELEMPAR: cukup tandai
//    degraded; dipanggil ulang otomatis via __BUYER_ENSURE_SCHEMA saat DB pulih.
try { __ensureBuyerSchemaCore(); }
catch (eSchema) {
    try { __DBG.noteError(eSchema); } catch (eDbN) {}
    globalThis.__BUYER_DB_DEGRADED = true;
    console.error('🛡️ [v9.86][BUYER] Skema inti tertunda (kuota DB/buka gagal) — akan di-retry otomatis:', (eSchema && eSchema.message) || eSchema);
}

// ======================================================
// 🗑️ AUTO CLEANUP RIWAYAT (HAPUS OTOMATIS >10 HARI)
// ======================================================
function cleanupOldRiwayat() {
    try {
        const result = db.prepare(`DELETE FROM gmail_purchases WHERE created_at < datetime('now', '-10 days')`).run();
        if (result.changes > 0) {
            console.log(`[Cleanup] 🗑️ ${result.changes} riwayat lama (>10 hari) dihapus otomatis`);
        }
        return result.changes;
    } catch (e) {
        console.error('[Cleanup] Error:', e.message);
        return 0;
    }
}

cleanupOldRiwayat();

setInterval(() => {
    cleanupOldRiwayat();
    // ⚡ [ANTI-LEAK] buang cache join-channel yang sudah basi (>10 menit) &
    //    potong Set dedup kalau membengkak (dulu isinya TIDAK PERNAH dibuang
    //    walau TTL-nya lewat -> RAM naik pelan-pelan berbulan-bulan)
    try {
        const __nowC = Date.now();
        for (const [__uid, __c] of channelCache) { if (__nowC - __c.timestamp > 600000) channelCache.delete(__uid); }
    } catch (e) {}
    try {
        for (const __s of [refundNotifSent, garansiEndNotifSent]) {
            if (__s.size > 20000) { let __i = 0; for (const __k of __s) { __s.delete(__k); if (++__i >= 10000) break; } }
        }
    } catch (e) {}
}, 60 * 60 * 1000);

setInterval(() => {
    try { db.pragma("wal_checkpoint(PASSIVE)"); } catch(e) {}
}, 5 * 60 * 1000);

// ======================================================
// 🔵💎 [APIQRIS] API PANEL & TOPUP SALDO (BOT BUYER)
// ======================================================
// 1. API APIQRIS (app.apiqris.com):
//    create / status / cancel invoice QRIS + status API & toko.
//    Panel admin 🔵 Set API QRIS (/setapiqris) — set/ganti/hapus
//    API Key (tersimpan di bot_settings, menimpa seting-buyer.js).
// 2. Tabel saldo_topups (database.db) — audit topup saldo.
// 3. Deteksi pembayaran: POLLING status tiap ±7 detik (POLL_INTERVAL_MS),
//    tanpa callback URL — sama seperti pola sebelumnya.
// ======================================================

// 🛡️ [v9.86 DB-GUARD] Skema saldo_topups juga masuk fungsi retry-able.
function __ensureBuyerSchemaTopups() {
db.exec(`
    CREATE TABLE IF NOT EXISTS saldo_topups (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id       INTEGER,
        amount        INTEGER,
        unique_amount INTEGER,
        method        TEXT DEFAULT 'apiqris',
        ref           TEXT,
        status        TEXT DEFAULT 'pending',
        qr_message_id INTEGER,
        created_at    TEXT,
        paid_at       TEXT
    );
`);

// 🟢 [TOPUP MANUAL + BUKTI FOTO] Kolom bukti transfer (foto) — wajib
//    sebelum admin bisa menyetujui topup manual. ALTER aman utk DB lama.
try { db.prepare(`ALTER TABLE saldo_topups ADD COLUMN proof_file_id TEXT`).run(); } catch (e) {}
try { db.prepare(`ALTER TABLE saldo_topups ADD COLUMN proof_at TEXT`).run(); } catch (e) {}
} // ← akhir __ensureBuyerSchemaTopups() [v9.86]

try { __ensureBuyerSchemaTopups(); }
catch (eSchemaTopups) {
    try { __DBG.noteError(eSchemaTopups); } catch (eDbN) {}
    globalThis.__BUYER_DB_DEGRADED = true;
    console.error('🛡️ [v9.86][BUYER] Skema topup tertunda — akan di-retry otomatis:', (eSchemaTopups && eSchemaTopups.message) || eSchemaTopups);
}

// 🔁 [v9.86] RETRY SKEMA GLOBAL — dipanggil dari: (1) /start buyer, (2) tombol
//    "🔄 Coba Lagi", (3) tick cron per menit (app.js __CF_TICK_MAIN). Saat
//    kuota DB menyala kembali (reset 07.00 WIB / upgrade Paid), skema dibuat
//    dan MODE PENUH hidup SENDIRI — tanpa deploy ulang, tanpa restart.
globalThis.__BUYER_ENSURE_SCHEMA = function () {
    let ok = true;
    try { __ensureBuyerSchemaCore(); } catch (e) { ok = false; try { __DBG.noteError(e); } catch (eN) {} }
    try { __ensureBuyerSchemaTopups(); } catch (e) { ok = false; try { __DBG.noteError(e); } catch (eN) {} }
    // 🛡️ [v9.99 ANTI-LATCH-3] loader setting yang pernah tertunda saat boot
    //    (DB mati) diulang di sini — config backup & broadcast terbaca dari DB
    //    begitu kuota pulih, tanpa deploy ulang.
    try { loadBackupSettings(); } catch (e) { ok = false; try { __DBG.noteError(e); } catch (eN) {} }
    try { loadAutoBcSettings(); } catch (e) { ok = false; try { __DBG.noteError(e); } catch (eN) {} }
    if (ok) {
        if (globalThis.__BUYER_DB_DEGRADED) console.log('✅ [v9.86][BUYER] DB PULIH — skema OK, mode penuh aktif kembali (auto-recovery).');
        globalThis.__BUYER_DB_DEGRADED = false;
    } else {
        globalThis.__BUYER_DB_DEGRADED = true;
    }
    return ok;
};

// ── 🧹 PEMBERSIHAN TAGIHAN LAMA (metode qiospay/casaku/tokoshopp sudah dihapus) ──
// Tagihan pending era Qiospay/Casaku/Tokoshopp tidak bisa diproses lagi
// (engine diganti APIQris). Saat start: tandai expired agar user tidak
// nyangkut "transaksi pending". Untuk pembelian Gmail ber-status pending
// metode lama -> stok dikembalikan ke sistem.
(function cleanupLegacyPendingBills() {
    try {
        const r1 = db.prepare(`UPDATE saldo_topups SET status = 'expired', paid_at = datetime('now') WHERE status = 'pending' AND method IN ('qiospay','casaku','tokoshopp')`).run();
        if (r1.changes) console.log(`[APIQRIS-MIGRASI] ${r1.changes} tagihan topup lama (qiospay/casaku/tokoshopp) ditandai expired`);
        const rows = db.prepare(`SELECT * FROM gmail_purchases WHERE status = 'pending' AND payment_method IN ('qiospay','tokoshopp')`).all();
        if (rows.length) {
            let n = 0;
            for (const p of rows) {
                db.prepare(`UPDATE gmail_purchases SET status = 'expired', qr_message_id = NULL, button_message_id = NULL WHERE id = ? AND status = 'pending'`).run(p.id);
                try {
                    let emailIds = [];
                    try { emailIds = JSON.parse(p.email_ids || `[${p.email_id}]`); } catch (e) { emailIds = [p.email_id]; }
                    if (typeof releaseGmails === 'function' && emailIds.length) releaseGmails(emailIds);
                } catch (e) {}
                n++;
            }
            if (n) console.log(`[APIQRIS-MIGRASI] ${n} pembelian Gmail lama metode qiospay/tokoshopp ditandai expired & stok dikembalikan`);
        }
    } catch (e) { console.error('[APIQRIS-MIGRASI] cleanup tagihan lama: ' + e.message); }
})();

function getPendingTopup(userId) {
    return db.prepare(`SELECT * FROM saldo_topups WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`).get(userId);
}

function ensureBuyerUserRow(uid, name) {
    try { db.prepare(`INSERT OR IGNORE INTO bot_users (user_id, first_name, saldo) VALUES (?, ?, 0)`).run(uid, name || 'Buyer'); } catch (e) {}
}

// ── Kredit saldo (jalur APIQris) ───────────────────────────────
async function creditTopupSaldo(userId, amount, method) {
    ensureBuyerUserRow(userId, 'Buyer');
    addUserSaldo(userId, Number(amount));
    const saldoNow = getUserSaldo(userId);
    const txt =
        `🎉 <b>TOPUP SALDO DITERIMA!</b>\n${SEPARATOR_BOLD}\n` +
        `💰 <b>Saldo Masuk:</b> +${formatRupiah(amount)}\n` +
        `💳 <b>Metode:</b> ${escapeHtml(method)}\n` +
        `💎 <b>Saldo Sekarang:</b> ${formatRupiah(saldoNow)}\n${SEPARATOR_BOLD}\n` +
        `🛒 Saldo bisa langsung dipakai beli Gmail!`;
    await bot.telegram.sendMessage(userId, txt, { parse_mode: 'HTML' }).catch(() => {});
    await bot.telegram.sendMessage(ADMIN_ID,
        `💎 <b>TOPUP SALDO MASUK</b>\n👤 User: <code>${userId}</code>\n💰 +${formatRupiah(amount)} (${escapeHtml(method)})\n💎 Saldo user: <b>${formatRupiah(saldoNow)}</b>`,
        { parse_mode: 'HTML' }).catch(() => {});
    return saldoNow;
}

// ── 💎 TOPUP SALDO — menu & alur (APIQRIS) ─────────────────────
const TOPUP_MIN_AMT = 1000;
const TOPUP_MAX_AMT = 10000000;

async function showTopupMenu(ctx) {
    const userId = ctx.from.id;
    const saldo = getUserSaldo(userId);
    const tspOk = apiqrisReady();
    const mqOk = manualQrisReady();
    const isEN = getUserLang(userId) === 'en';
    const text = isEN
        ? `💎 <b>BALANCE TOP-UP</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Your Balance:</b> ${formatRupiah(saldo)}\n` +
          `${SEPARATOR_LINE}\n` +
          `💳 <b>Top-up Methods:</b>\n` +
          `🔵 <b>QRIS APIQris</b> ${tspOk ? '✅ <i>(automatic)</i>' : '❌ <i>not active</i>'}\n` +
          `🟢 <b>Manual QRIS</b> ${mqOk ? '✅ <i>(manual transfer, admin check)</i>' : '❌ <i>not set by admin</i>'}\n` +
          `${SEPARATOR_LINE}\n` +
          `⏰ <b>Auto QRIS bill</b> valid for <b>${QR_EXPIRY_MINUTES} minutes</b>\n` +
          `✅ Balance arrives <b>automatically</b> once payment is detected.\n` +
          `${SEPARATOR_LINE}\n` +
          `👇 <b>Tap a top-up amount below:</b>`
        : `💎 <b>TOPUP SALDO</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Saldo Kamu:</b> ${formatRupiah(saldo)}\n` +
          `${SEPARATOR_LINE}\n` +
          `💳 <b>Metode Topup:</b>\n` +
          `🔵 <b>QRIS APIQris</b> ${tspOk ? '✅ <i>(otomatis)</i>' : '❌ <i>belum aktif</i>'}\n` +
          `🟢 <b>QRIS Manual</b> ${mqOk ? '✅ <i>(transfer manual, cek admin)</i>' : '❌ <i>belum diatur admin</i>'}\n` +
          `${SEPARATOR_LINE}\n` +
          `⏰ <b>Tagihan QRIS otomatis</b> berlaku <b>${QR_EXPIRY_MINUTES} menit</b>\n` +
          `✅ Saldo masuk <b>OTOMATIS</b> setelah pembayaran terdeteksi.\n` +
          `${SEPARATOR_LINE}\n` +
          `👇 <b>Klik nominal topup di bawah:</b>`;
    const rows = [
        [Markup.button.callback('💰 ' + boldBtn('10.000'), 'topup_amt_10000'), Markup.button.callback('💰 ' + boldBtn('20.000'), 'topup_amt_20000')],
        [Markup.button.callback('💰 ' + boldBtn('50.000'), 'topup_amt_50000'), Markup.button.callback('💰 ' + boldBtn('100.000'), 'topup_amt_100000')],
        [Markup.button.callback('💰 ' + boldBtn('200.000'), 'topup_amt_200000'), Markup.button.callback('✍️ ' + boldBtn(isEN ? 'Other Amount' : 'Nominal Lain'), 'topup_amt_custom')],
        [Markup.button.callback('🔙 ' + boldBtn(isEN ? 'Back to Main Menu' : 'Kembali ke Menu Utama'), 'send_main_menu')],
    ];
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
}

bot.action('topup_saldo', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(ctx.from.id);
    await showTopupMenu(ctx);
});

async function showTopupMethodChoice(ctx, amount) {
    const userId = ctx.from.id;
    const isEN = getUserLang(userId) === 'en';
    if (isNaN(amount) || amount < TOPUP_MIN_AMT || amount > TOPUP_MAX_AMT) {
        const txt = isEN
            ? `❌ <b>Invalid top-up amount.</b>\n${SEPARATOR_LINE}\n` +
              `📌 Enter a number between <b>${formatRupiah(TOPUP_MIN_AMT)}</b> and <b>${formatRupiah(TOPUP_MAX_AMT)}</b>\n` +
              `💡 Example: type <code>50000</code>`
            : `❌ <b>Nominal topup tidak valid.</b>\n${SEPARATOR_LINE}\n` +
              `📌 Masukkan angka <b>${formatRupiah(TOPUP_MIN_AMT)}</b> - <b>${formatRupiah(TOPUP_MAX_AMT)}</b>\n` +
              `💡 Contoh: ketik <code>50000</code>`;
        return smartSendPhoto(ctx, txt, { ...getMainKeyboard(userId) });
    }
    const pend = getPendingTopup(userId);
    if (pend) {
        // 🟢 [TOPUP MANUAL + BUKTI FOTO] tombol aksi langsung: kirim bukti / cek / batal
        //    agar user TIDAK terjebak tagihan lama tanpa jalan keluar
        const isManual = pend.method === 'manual';
        const proofTxt = isManual && pend.proof_file_id
            ? (isEN ? `📸 Proof already sent — waiting for admin approval.` : `📸 Bukti sudah dikirim — menunggu persetujuan admin.`)
            : '';
        const actRows = isManual
            ? [[Markup.button.callback('📸 ' + boldBtn(isEN ? 'Send Transfer Proof' : 'Kirim Bukti Transfer'), `mt_paid_${pend.id}`),
                Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Request' : 'Batalkan Pengajuan'), `mt_cancel_${pend.id}`)]]
            : [[Markup.button.callback('🔄 ' + boldBtn(isEN ? 'Check Payment' : 'Cek Pembayaran'), `topup_cek_${pend.id}`),
                Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Bill' : 'Batalkan Tagihan'), `topup_cancel_${pend.id}`)]];
        const txt = (isEN
            ? `⚠️ <b>You still have an unfinished top-up bill/request.</b>\n${SEPARATOR_LINE}\n` +
              `🆔 Code: <code>${escapeHtml(String(pend.ref || ''))}</code>\n💰 Amount: ${formatRupiah(pend.amount)}\n` +
              (isManual ? `\n${proofTxt ? proofTxt + '\n' : '🚫 Transfer proof photo has NOT been sent yet.\n'}👇 Tap the button below to continue:` : '\n👇 Finish or cancel it below:')
            : `⚠️ <b>Kamu punya tagihan/pengajuan topup yang belum selesai.</b>\n${SEPARATOR_LINE}\n` +
              `🆔 Kode: <code>${escapeHtml(String(pend.ref || ''))}</code>\n💰 Nominal: ${formatRupiah(pend.amount)}\n` +
              (isManual ? `\n${proofTxt ? proofTxt + '\n' : '🚫 Foto bukti transfer BELUM dikirim.\n'}👇 Klik tombol di bawah untuk lanjut:` : '\n👇 Selesaikan / batalkan di bawah:')) +
            `\n${SEPARATOR_LINE}`;
        return smartSendPhoto(ctx, txt, { parse_mode: 'HTML', ...Markup.inlineKeyboard(actRows) });
    }
    const tspOk = apiqrisReady();
    const mqOk = manualQrisReady();
    if (!tspOk && !mqOk) {
        const txt = isEN
            ? `❌ <b>No active top-up method yet.</b>\n${SEPARATOR_LINE}\n` +
              `💳 Admin has not set up the APIQris API / Manual QRIS.\n` +
              `📩 Please contact the admin.`
            : `❌ <b>Belum ada metode topup aktif.</b>\n${SEPARATOR_LINE}\n` +
              `💳 Admin belum mengatur API QRIS (APIQris) / QRIS Manual.\n` +
              `📩 Silakan hubungi admin.`;
        return smartSendPhoto(ctx, txt, { ...getMainKeyboard(userId) });
    }
    // 🟢 [TOPUP MANUAL] satu metode aktif -> langsung; dua-duanya -> pilih metode
    if (!mqOk) return topupViaApiqris(ctx, amount);
    if (!tspOk) return manualTopupStart(ctx, amount);
    const text = isEN
        ? `💎 <b>CHOOSE TOP-UP METHOD</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Amount:</b> ${formatRupiah(amount)}\n` +
          `${SEPARATOR_LINE}\n` +
          `🔵 <b>QRIS APIQris</b>\n` +
          `↳ <i>Automatic — balance arrives by itself</i>\n` +
          `🟢 <b>Manual Transfer</b>\n` +
          `↳ <i>Use admin QRIS — confirmed by admin</i>\n` +
          `${SEPARATOR_LINE}\n` +
          `👇 <b>Choose a payment method:</b>`
        : `💎 <b>PILIH METODE TOPUP</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(amount)}\n` +
          `${SEPARATOR_LINE}\n` +
          `🔵 <b>QRIS APIQris</b>\n` +
          `↳ <i>Otomatis — saldo masuk sendiri</i>\n` +
          `🟢 <b>Transfer Manual</b>\n` +
          `↳ <i>Pakai QRIS admin — dikonfirmasi admin</i>\n` +
          `${SEPARATOR_LINE}\n` +
          `👇 <b>Pilih metode pembayaran:</b>`;
    return smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard([
        [Markup.button.callback('🔵 ' + boldBtn(isEN ? 'QRIS APIQris (Automatic)' : 'QRIS APIQris (Otomatis)'), `topup_pay_tsp_${amount}`)],
        [Markup.button.callback('🟢 ' + boldBtn(isEN ? 'Manual Transfer (Admin QRIS)' : 'Transfer Manual (QRIS Admin)'), `topup_pay_manual_${amount}`)],
        [Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel' : 'Batal'), 'cancel_qty')],
    ]) });
}

bot.action(/^topup_amt_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(ctx.from.id);
    await showTopupMethodChoice(ctx, Number(ctx.match[1]));
});

bot.action('topup_amt_custom', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const kb = Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel_qty')]]);
    await smartSendPhoto(ctx,
        `✍️ <b>KETIK NOMINAL TOPUP SALDO</b>\n${SEPARATOR_LINE}\n` +
        `💰 Min: <code>${formatRupiah(TOPUP_MIN_AMT)}</code> • Max: <code>${formatRupiah(TOPUP_MAX_AMT)}</code>\n` +
        `📌 Contoh: ketik <code>15000</code> untuk topup Rp 15.000\n${SEPARATOR_LINE}\n` +
        `💬 <b>Kirim angka nominal sekarang:</b>`,
        { parse_mode: 'HTML', ...kb });
    setUserState(ctx.from.id, 'topup_amount');
});

bot.action(/^topup_pay_tsp_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(ctx.from.id);
    await topupViaApiqris(ctx, Number(ctx.match[1]));
});

// Kirim gambar QRIS APIQris. qrImage bisa:
//   • data URL "data:image/png;base64,...." -> decode & kirim buffer
//   • URL https://... (qr_image_url APIQris) -> kirim by URL
//   • string EMV QRIS (qr_content / fallback) -> generate QR lokal
async function sendApiqrisQrisImage(chatId, qrImage, caption, extra = {}, qrString = '', info = null) {
    /* 🟩 2026-12-10: info = { total, expiry } (string jadi) — ditulis
       otomatis ke strip gambar QRIS (TOTAL BAYAR & BERLAKU SAMPAI). */
    // 🟩 FIX-QRIS-CERAH: samakan dgn bot PPOB — QR dibalut template
    //   PAYMENT BRIGHT LANDSCAPE (modules/qrisimg.js + qris-anime-bg.js).
    //   Prioritas sumber QR: qrString (dibuat lokal via QRCode, ECC-H 560px,
    //   PNG terjamin) -> data URI PNG dari API. Gagal apa pun -> jatuh ke
    //   perilaku lama di bawah (pembayaran TIDAK PERNAH terganggu).
    try {
        let qrBuf = null;
        if (qrString) {
            try {
                qrBuf = await QRCode.toBuffer(String(qrString), {
                    width: 560, margin: 2, errorCorrectionLevel: 'H', color: { dark: '#000000', light: '#ffffff' }
                });
            } catch (eQrLoc) { console.log('⚠️ [QRIS-CERAH] QRCode lokal gagal:', (eQrLoc && eQrLoc.message) || eQrLoc); }
        }
        if (!qrBuf && qrImage && qrImage.startsWith('data:image/png;base64,')) {
            try { qrBuf = Buffer.from(qrImage.slice('data:image/png;base64,'.length), 'base64'); } catch (eB64) {}
        }
        if (!qrBuf && qrImage && /^https?:\/\//i.test(qrImage)) {
            // qrString kosong & QR dari API berupa URL gambar — unduh;
            // bila berformat PNG -> ikut dibalut template, selain itu abaikan.
            try {
                const __r = await fetch(qrImage);
                if (__r.ok) {
                    const __b = Buffer.from(await __r.arrayBuffer());
                    const __isPng = __b.length > 8 && __b[0] === 0x89 && __b[1] === 0x50 && __b[2] === 0x4e && __b[3] === 0x47;
                    if (__isPng) qrBuf = __b;
                }
            } catch (eUrlF) {}
        }
        if (qrBuf) {
            try {
                // 🟩 2026-12-10: buyer pakai template SENDIRI — logo BeliGmailBot
                // (qris-anime-bg-buyer.js), bukan TokoPulsa. Permintaan owner.
                // info (total/expiry) ikut digambar ke strip gambar.
                const __page = await require('./modules/qrisimg').composeAnimePage(new Uint8Array(qrBuf), require('./modules/qris-anime-bg-buyer'), info || null);
                return await bot.telegram.sendPhoto(chatId, { source: Buffer.from(__page), filename: 'qris-payment.png' }, { caption, parse_mode: 'HTML', ...extra });
            } catch (eTem) {
                console.log('⚠️ [QRIS-CERAH] template gagal (buyer):', (eTem && eTem.message) || eTem);
            }
        }
    } catch (eTem0) {}
    try {
        if (qrImage && qrImage.startsWith('data:image/')) {
            const match = qrImage.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/);
            if (match) {
                const buf = Buffer.from(match[2], 'base64');
                const fname = match[1] === 'jpeg' ? 'qris.jpg' : (match[1] === 'webp' ? 'qris.webp' : 'qris.png');
                return await bot.telegram.sendPhoto(chatId, { source: buf, filename: fname }, { caption, parse_mode: 'HTML', ...extra });
            }
        }
        if (qrImage && /^https?:\/\//i.test(qrImage)) {
            try {
                return await bot.telegram.sendPhoto(chatId, qrImage, { caption, parse_mode: 'HTML', ...extra });
            } catch (eUrl) {
                // Telegram gagal mengambil URL QR (jarang) -> fallback QR lokal dari qris_content
                if (!qrString) throw eUrl;
            }
        }
        // fallback: string EMV QRIS (qris_content APIQris) -> gambar QR lokal
        const emv = qrString || qrImage;
        return await sendQrisImage(chatId, String(emv || ''), caption, extra, info);
    } catch (e) {
        return await bot.telegram.sendMessage(chatId, `${caption}\n\n🔗 QRIS: ${escapeHtml(String(qrString || qrImage || '').slice(0, 120))}`, { parse_mode: 'HTML', ...extra });
    }
}

// ── 🌐 [BAHASA] & 🔠 [TOMBOL TEBAL] ─────────────────────────────
// Tombol inline Telegram tidak mendukung format HTML -> teks tombol
// dibuat "tebal" dengan karakter Unicode Mathematical Sans-Serif Bold.
function boldBtn(s) {
    try {
        let out = '';
        for (const ch of String(s)) {
            const c = ch.codePointAt(0);
            if (c >= 65 && c <= 90) out += String.fromCodePoint(0x1D5D4 + c - 65);        // A-Z
            else if (c >= 97 && c <= 122) out += String.fromCodePoint(0x1D5EE + c - 97);  // a-z
            else if (c >= 48 && c <= 57) out += String.fromCodePoint(0x1D7EC + c - 48);   // 0-9
            else out += ch;
        }
        return out;
    } catch (e) { return String(s); }
}

function getUserLang(userId) {
    // 🔒 [BAHASA] pilihan bahasa dihapus — semua teks terkunci Bahasa Indonesia
    return 'id';
}
function setUserLang(userId, lang) {
    try {
        ensureBuyerUserRow(userId, 'User');
        db.prepare(`UPDATE bot_users SET lang = ? WHERE user_id = ?`).run(lang === 'en' ? 'en' : 'id', userId);
    } catch (e) {}
}

// 🔒 [BAHASA] pilihan bahasa dihapus — semua teks terkunci Bahasa Indonesia.
// 🔒 [BAHASA] pilihan bahasa dihapus — semua teks terkunci Bahasa Indonesia.
bot.command('language', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        return await ctx.reply(
            `🔒 <b>BAHASA DIKUNCI</b>\n${SEPARATOR_LINE}\n` +
            `🇮🇩 Semua teks bot sekarang memakai <b>Bahasa Indonesia</b>.\n` +
            `💡 Pilihan bahasa lain sudah tidak tersedia.`, { parse_mode: 'HTML' });
    } catch (e) { console.error('🌐 [BAHASA] cmd: ' + e.message); }
});

// ── 🟢 [TOPUP MANUAL] QRIS ADMIN ─────────────────────────────────
// Admin upload foto QRIS + info pembayaran (disimpan bot_settings).
// User pilih nominal -> bot kirim QRIS admin -> transfer manual ->
// klik "✅ Saya Sudah Transfer" -> admin setujui/tolak dari notifikasi.
// Saldo dikredit via creditTopupSaldo saat admin menyetujui.
function mqGetSetting(key) {
    try { const r = db.prepare(`SELECT value FROM bot_settings WHERE key = ?`).get(key); return r ? String(r.value) : ''; } catch (e) { return ''; }
}
function mqSaveSetting(key, value) {
    try { db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`).run(key, String(value)); } catch (e) {}
}
function mqDelSetting(key) {
    try { db.prepare(`DELETE FROM bot_settings WHERE key = ?`).run(key); } catch (e) {}
}
function manualQrisReady() { return !!mqGetSetting('manual_qris_file_id'); }

// 🟢 [QRIS MODE] flag "sedang upload QRIS" yang TAHAN-BANTING di tabel
//    bot_settings (bertahan walau user_states terhapus oleh buka menu lain /
//    restart DO). Aktif 15 menit sejak tombol 📤 Upload diklik.
const MANUAL_QRIS_MODE_TTL_MS = 15 * 60 * 1000;
function manualQrisModeStart() {
    mqSaveSetting('manual_qris_mode', '1');
    mqSaveSetting('manual_qris_mode_ts', String(Date.now()));
}
function manualQrisModeClear() {
    mqSaveSetting('manual_qris_mode', '0');
    mqSaveSetting('manual_qris_mode_ts', '0');
}
function manualQrisModeActive() {
    try {
        if (mqGetSetting('manual_qris_mode') !== '1') return false;
        const ts = Number(mqGetSetting('manual_qris_mode_ts') || 0);
        return ts > 0 && (Date.now() - ts) <= MANUAL_QRIS_MODE_TTL_MS;
    } catch (e) { return false; }
}

async function manualTopupStart(ctx, amount) {
    const userId = ctx.from.id;
    const isEN = getUserLang(userId) === 'en';
    if (!manualQrisReady()) {
        const txt = isEN
            ? `❌ <b>Manual QRIS is not set up yet.</b>\n${SEPARATOR_LINE}\n📩 Please contact the admin.`
            : `❌ <b>QRIS Manual belum diatur admin.</b>\n${SEPARATOR_LINE}\n📩 Hubungi admin.`;
        return smartSendPhoto(ctx, txt, { ...getMainKeyboard(userId) });
    }
    if (getPendingTopup(userId)) {
        const pend = getPendingTopup(userId);
        const isManualPend = pend && pend.method === 'manual';
        const actRows = isManualPend
            ? [[Markup.button.callback('📸 ' + boldBtn(isEN ? 'Send Transfer Proof' : 'Kirim Bukti Transfer'), `mt_paid_${pend.id}`),
                Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Request' : 'Batalkan Pengajuan'), `mt_cancel_${pend.id}`)]]
            : [[Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Bill' : 'Batalkan Tagihan'), `topup_cancel_${pend.id}`)]];
        const txt = (isEN
            ? `⚠️ <b>You still have an unfinished top-up bill/request.</b>\n${SEPARATOR_LINE}\n` +
              `🆔 Code: <code>${escapeHtml(String(pend.ref || ''))}</code>\n💰 Amount: ${formatRupiah(pend.amount)}\n\n👇 Finish or cancel it below.`
            : `⚠️ <b>Kamu masih punya pengajuan/tagihan topup yang belum selesai.</b>\n${SEPARATOR_LINE}\n` +
              `🆔 Kode: <code>${escapeHtml(String(pend.ref || ''))}</code>\n💰 Nominal: ${formatRupiah(pend.amount)}\n\n👇 Selesaikan / batalkan di bawah.`);
        return smartSendPhoto(ctx, txt, { parse_mode: 'HTML', ...Markup.inlineKeyboard(actRows) });
    }
    if (!amount || amount < TOPUP_MIN_AMT || amount > TOPUP_MAX_AMT) {
        const txt = isEN
            ? `❌ <b>Invalid top-up amount</b> (min <b>${formatRupiah(TOPUP_MIN_AMT)}</b>, max <b>${formatRupiah(TOPUP_MAX_AMT)}</b>).`
            : `❌ <b>Nominal topup tidak valid</b> (min <b>${formatRupiah(TOPUP_MIN_AMT)}</b>, max <b>${formatRupiah(TOPUP_MAX_AMT)}</b>).`;
        return smartSendPhoto(ctx, txt, { ...getMainKeyboard(userId) });
    }
    const info = mqGetSetting('manual_qris_info');
    const ref = 'MAN' + Date.now() + String(userId).slice(-4);
    let topupId = 0;
    try {
        const r = db.prepare(`INSERT INTO saldo_topups (user_id, amount, unique_amount, method, ref, status, created_at) VALUES (?, ?, ?, 'manual', ?, 'pending', datetime('now'))`).run(userId, amount, amount, ref);
        topupId = r.lastInsertRowid;
    } catch (e) {
        const txt = isEN
            ? `❌ <b>Failed to create a manual top-up request.</b>\n${SEPARATOR_LINE}\n🔁 Please try again.`
            : `❌ <b>Gagal membuat pengajuan topup manual.</b>\n${SEPARATOR_LINE}\n🔁 Coba lagi.`;
        return smartSendPhoto(ctx, txt, { ...getMainKeyboard(userId) });
    }
    const caption = isEN
        ? `🟢 <b>MANUAL TOP-UP — ADMIN QRIS</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Amount:</b> ${formatRupiah(amount)}\n` +
          `🆔 <b>Request Code:</b> <code>${ref}</code>\n` +
          `${SEPARATOR_LINE}\n` +
          `📌 <b>How to pay:</b>\n` +
          `1️⃣ <b>Scan / upload</b> the QRIS below in your payment app\n` +
          `2️⃣ Transfer <b>EXACTLY ${formatRupiah(amount)}</b>\n` +
          (info ? `ℹ️ <b>Payment info:</b> <i>${escapeHtml(info)}</i>\n` : '') +
          `3️⃣ Tap <b>"✅ I Have Transferred"</b> below\n` +
          `4️⃣ 📸 <b>SEND THE PAYMENT PROOF PHOTO</b> (screenshot of your transfer receipt) — <b>REQUIRED</b>\n` +
          `${SEPARATOR_LINE}\n` +
          `🚫 <b>Without a proof photo, the admin CANNOT approve</b> your top-up.\n` +
          `⏳ The admin will review your request.\n` +
          `💎 Balance arrives <b>automatically</b> once approved.\n` +
          `❌ You may cancel anytime before approval.`
        : `🟢 <b>TOPUP MANUAL — QRIS ADMIN</b>\n${SEPARATOR_BOLD}\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(amount)}\n` +
          `🆔 <b>Kode Pengajuan:</b> <code>${ref}</code>\n` +
          `${SEPARATOR_LINE}\n` +
          `📌 <b>Cara bayar:</b>\n` +
          `1️⃣ <b>Scan / upload</b> QRIS di bawah ke aplikasi pembayaran\n` +
          `2️⃣ Transfer <b>TEPAT ${formatRupiah(amount)}</b>\n` +
          (info ? `ℹ️ <b>Info pembayaran:</b> <i>${escapeHtml(info)}</i>\n` : '') +
          `3️⃣ Klik <b>"✅ Saya Sudah Transfer"</b> di bawah\n` +
          `4️⃣ 📸 <b>KIRIM FOTO BUKTI TRANSFER</b> (screenshot bukti transfer) — <b>WAJIB</b>\n` +
          `${SEPARATOR_LINE}\n` +
          `🚫 <b>Tanpa foto bukti transfer, admin TIDAK BISA menyetujui</b> topup kamu.\n` +
          `⏳ Pengajuanmu akan diperiksa admin.\n` +
          `💎 Saldo masuk <b>otomatis</b> setelah disetujui.\n` +
          `❌ Bisa dibatalkan kapan saja sebelum disetujui.`;
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ ' + boldBtn(isEN ? 'I Have Transferred' : 'Saya Sudah Transfer'), `mt_paid_${topupId}`)],
        [Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Request' : 'Batalkan Pengajuan'), `mt_cancel_${topupId}`)],
    ]);
    try {
        await bot.telegram.sendPhoto(userId, mqGetSetting('manual_qris_file_id'), { caption, parse_mode: 'HTML', ...kb });
    } catch (eQris) {
        // file_id invalid (mis. QRIS lama terhapus dari chat) -> fallback teks
        const warn = isEN ? `⚠️ <b>Failed to send the QRIS image</b> — contact the admin for the latest QRIS.` : `⚠️ <b>Gambar QRIS gagal dikirim</b> — hubungi admin untuk QRIS terbaru.`;
        await smartSendPhoto(ctx, `${caption}\n${SEPARATOR_LINE}\n${warn}`, { parse_mode: 'HTML', ...kb });
    }
}

bot.action(/^topup_pay_manual_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(ctx.from.id);
    await manualTopupStart(ctx, Number(ctx.match[1]));
});

// 🟢 [TOPUP MANUAL + BUKTI FOTO] Klik "✅ Saya Sudah Transfer" TIDAK langsung
//    memberitahu admin — user WAJIB mengirim FOTO BUKTI TRANSFER dulu.
//    Foto bukti disimpan (saldo_topups.proof_file_id) lalu diteruskan ke admin
//    bersama tombol Setujui/Tolak (mt_approve_/mt_reject_).
bot.action(/^mt_paid_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const topupId = Number(ctx.match[1]);
    const userId = ctx.from.id;
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (!t || String(t.user_id) !== String(userId) || t.status !== 'pending' || t.method !== 'manual') {
        return ctx.answerCbQuery('❌ Pengajuan tidak ditemukan / sudah diproses', { show_alert: true });
    }
    if (t.proof_file_id) {
        return ctx.answerCbQuery('📸 Bukti transfer SUDAH diterima. Tunggu admin memeriksa & menyetujui — jangan kirim ulang.', { show_alert: true });
    }
    setUserState(userId, 'topup_proof', topupId);
    await ctx.reply(
        `📸 <b>KIRIM FOTO BUKTI TRANSFER</b>\n${SEPARATOR_BOLD}\n` +
        `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
        `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
        `${SEPARATOR_LINE}\n` +
        `👇 <b>Kirim screenshot bukti transfer</b> (struk/saldo masuk dari aplikasi) ke chat ini SEKARANG.\n\n` +
        `🚫 <b>WAJIB:</b> tanpa foto bukti, admin <u>tidak bisa menyetujui</u> topup kamu.\n` +
        `💡 Bisa juga sertakan caption (opsional), mis. nama pengirim.\n` +
        `❌ Batal? Ketik <code>/cancel</code>.`, { parse_mode: 'HTML' }).catch(() => {});
});

// 🟢 [TOPUP MANUAL + BUKTI FOTO] Terima foto bukti dari user (state topup_proof)
async function handleTopupProofPhoto(ctx, topupId) {
    const userId = ctx.from.id;
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (!t || String(t.user_id) !== String(userId) || t.status !== 'pending' || t.method !== 'manual') {
        clearUserState(userId);
        return ctx.reply(`❌ Pengajuan topup tidak ditemukan / sudah diproses. Buka menu 💎 Topup Saldo untuk pengajuan baru.`, { parse_mode: 'HTML' }).catch(() => {});
    }
    if (t.proof_file_id) {
        clearUserState(userId);
        return ctx.reply(`📸 Bukti untuk pengajuan ini sudah pernah dikirim & menunggu pemeriksaan admin.`, { parse_mode: 'HTML' }).catch(() => {});
    }
    let fileId = '';
    try {
        const photos = ctx.message.photo;
        fileId = photos[photos.length - 1].file_id;
    } catch (e) {
        return ctx.reply(`❌ Foto tidak terbaca. Kirim ulang sebagai <b>FOTO</b> (bukan dokumen/teks).`, { parse_mode: 'HTML' }).catch(() => {});
    }
    db.prepare(`UPDATE saldo_topups SET proof_file_id = ?, proof_at = datetime('now') WHERE id = ?`).run(fileId, topupId);
    clearUserState(userId);
    const admEN = getUserLang(ADMIN_ID) === 'en';
    const caption = admEN
        ? `🟢 <b>MANUAL TOP-UP — PROOF RECEIVED</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Code:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Amount:</b> ${formatRupiah(t.amount)}\n` +
          `📅 <b>Requested:</b> ${t.created_at || '-'}\n` +
          `📸 <b>Proof:</b> photo above (sent ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB)\n` +
          `${SEPARATOR_BOLD}\n` +
          `⚠️ <b>Check the proof carefully</b> (amount & recipient) before approving.\n` +
          `✅ <b>Approve</b> — user balance is credited automatically\n` +
          `❌ <b>Reject</b> — user is notified`
        : `🟢 <b>TOPUP MANUAL — BUKTI DITERIMA</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
          `📅 <b>Diajukan:</b> ${t.created_at || '-'}\n` +
          `📸 <b>Bukti:</b> foto di atas (dikirim ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB)\n` +
          `${SEPARATOR_BOLD}\n` +
          `⚠️ <b>Periksa bukti dengan teliti</b> (nominal & tujuan) sebelum menyetujui.\n` +
          `✅ <b>Setujui</b> — saldo user masuk otomatis\n` +
          `❌ <b>Tolak</b> — user dinotifikasi`;
    try {
        await bot.telegram.sendPhoto(ADMIN_ID, fileId, {
            caption, parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('✅ ' + boldBtn(admEN ? 'Approve Top-up' : 'Setujui Topup'), `mt_approve_${t.id}`), Markup.button.callback('❌ ' + boldBtn(admEN ? 'Reject' : 'Tolak'), `mt_reject_${t.id}`)],
            ]),
        });
    } catch (eAdmin) {
        // Gagal kirim foto ke admin (mis. admin blokir bot) -> fallback teks
        try { await bot.telegram.sendMessage(ADMIN_ID, caption + `\n\n⚠️ (Foto bukti gagal dikirim — minta user kirim ulang.)`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([
            [Markup.button.callback('✅ ' + boldBtn(admEN ? 'Approve Top-up' : 'Setujui Topup'), `mt_approve_${t.id}`), Markup.button.callback('❌ ' + boldBtn(admEN ? 'Reject' : 'Tolak'), `mt_reject_${t.id}`)],
        ]) }); } catch (e2) { console.error('🟢 [TOPUP-MANUAL] kirim bukti ke admin: ' + e2.message); }
    }
    console.log(`🟢 [TOPUP-MANUAL] bukti foto #${topupId} diterima dari user ${userId}`);
    await ctx.reply(
        `✅ <b>BUKTI TRANSFER DITERIMA</b>\n${SEPARATOR_BOLD}\n` +
        `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
        `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
        `${SEPARATOR_LINE}\n` +
        `🔔 Bukti foto sudah diteruskan ke admin untuk diperiksa.\n` +
        `💎 Saldo masuk <b>otomatis</b> setelah admin <b>menyetujui</b>.\n` +
        `⏳ Cek status kapan saja lewat menu 💎 Topup Saldo.`, { parse_mode: 'HTML' }).catch(() => {});
}

bot.action(/^mt_cancel_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const topupId = Number(ctx.match[1]);
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (!t || String(t.user_id) !== String(ctx.from.id) || t.status !== 'pending' || t.method !== 'manual') {
        return ctx.answerCbQuery('❌ Pengajuan tidak ditemukan / sudah diproses', { show_alert: true });
    }
    db.prepare(`UPDATE saldo_topups SET status = 'cancelled', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(topupId);
    const isEN = getUserLang(ctx.from.id) === 'en';
    await ctx.reply(isEN
        ? `❌ <b>REQUEST CANCELLED</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Code:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `💰 <b>Amount:</b> ${formatRupiah(t.amount)}\n` +
          `${SEPARATOR_LINE}\n` +
          `🔁 You can top up again anytime.`
        : `❌ <b>PENGAJUAN DIBATALKAN</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
          `${SEPARATOR_LINE}\n` +
          `🔁 Kamu bisa topup lagi kapan saja.`, { parse_mode: 'HTML' }).catch(() => {});
});

bot.action(/^mt_approve_(\d+)$/, async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return ctx.answerCbQuery('⛔ Khusus admin', { show_alert: true });
    const topupId = Number(ctx.match[1]);
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (!t || t.status !== 'pending' || t.method !== 'manual') return ctx.answerCbQuery('⚠️ Sudah diproses / tidak valid', { show_alert: true });
    // 🛡️ [BUKTI FOTO WAJIB] Larang approve kalau user belum kirim foto bukti
    if (!t.proof_file_id) {
        return ctx.answerCbQuery('📸 User belum mengirim FOTO BUKTI TRANSFER. Tidak boleh disetujui! Klik ❌ Tolak, atau minta user kirim bukti lewat "✅ Saya Sudah Transfer".', { show_alert: true });
    }
    db.prepare(`UPDATE saldo_topups SET status = 'paid', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(topupId);
    await ctx.answerCbQuery('✅ Topup disetujui, saldo dikirim').catch(() => {});
    try { await creditTopupSaldo(t.user_id, t.amount, 'Manual (QRIS Admin)'); } catch (e) { console.error('🟢 [TOPUP-MANUAL] kredit: ' + e.message); }
    const admEN = getUserLang(ADMIN_ID) === 'en';
    const doneTxt = admEN
        ? `✅ <b>MANUAL TOP-UP APPROVED</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Code:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Amount:</b> ${formatRupiah(t.amount)}\n` +
          `📸 <b>Proof:</b> received ✅\n` +
          `${SEPARATOR_LINE}\n` +
          `💎 Balance has been sent to the user.`
        : `✅ <b>TOPUP MANUAL DISETUJUI</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
          `📸 <b>Bukti:</b> diterima ✅\n` +
          `${SEPARATOR_LINE}\n` +
          `💎 Saldo sudah dikirim ke user.`;
    // Pesan admin bisa berupa FOTO (caption bukti transfer) atau teks
    const isPhotoMsg = !!(ctx.callbackQuery && ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
    if (isPhotoMsg) { await ctx.editMessageCaption({ caption: doneTxt, parse_mode: 'HTML' }).catch(() => {}); }
    else { await ctx.editMessageText(doneTxt, { parse_mode: 'HTML' }).catch(() => {}); }
});

bot.action(/^mt_reject_(\d+)$/, async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return ctx.answerCbQuery('⛔ Khusus admin', { show_alert: true });
    const topupId = Number(ctx.match[1]);
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (!t || t.status !== 'pending' || t.method !== 'manual') return ctx.answerCbQuery('⚠️ Sudah diproses / tidak valid', { show_alert: true });
    db.prepare(`UPDATE saldo_topups SET status = 'rejected', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(topupId);
    await ctx.answerCbQuery('❌ Pengajuan ditolak').catch(() => {});
    const isEN = getUserLang(t.user_id) === 'en';
    const admEN = getUserLang(ADMIN_ID) === 'en';
    try { await bot.telegram.sendMessage(t.user_id,
        isEN
            ? `❌ <b>TOP-UP REQUEST REJECTED</b>\n${SEPARATOR_BOLD}\n` +
              `🆔 <b>Code:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
              `💰 <b>Amount:</b> ${formatRupiah(t.amount)}\n` +
              `${SEPARATOR_LINE}\n` +
              `Your request was rejected by the admin.\n` +
              `💡 If you <b>have already transferred</b>, contact the admin for a manual check.`
            : `❌ <b>PENGAJUAN TOPUP DITOLAK</b>\n${SEPARATOR_BOLD}\n` +
              `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
              `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
              `${SEPARATOR_LINE}\n` +
              `Pengajuanmu ditolak admin.\n` +
              `💡 Jika kamu <b>sudah transfer</b>, hubungi admin untuk pengecekan manual.`, { parse_mode: 'HTML' }).catch(() => {}); } catch (e) {}
    const doneTxt = admEN
        ? `❌ <b>MANUAL TOP-UP REJECTED</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Code:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Amount:</b> ${formatRupiah(t.amount)}\n` +
          `📸 <b>Proof:</b> ${t.proof_file_id ? 'received (rejected anyway)' : 'never sent'}\n` +
          `${SEPARATOR_LINE}\n` +
          `📩 The user has been notified.`
        : `❌ <b>TOPUP MANUAL DITOLAK</b>\n${SEPARATOR_BOLD}\n` +
          `🆔 <b>Kode:</b> <code>${escapeHtml(String(t.ref || ''))}</code>\n` +
          `👤 <b>User:</b> <code>${t.user_id}</code>\n` +
          `💰 <b>Nominal:</b> ${formatRupiah(t.amount)}\n` +
          `📸 <b>Bukti:</b> ${t.proof_file_id ? 'diterima (tetap ditolak)' : 'tidak pernah dikirim'}\n` +
          `${SEPARATOR_LINE}\n` +
          `📩 User sudah dinotifikasi.`;
    const isPhotoMsg = !!(ctx.callbackQuery && ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
    if (isPhotoMsg) { await ctx.editMessageCaption({ caption: doneTxt, parse_mode: 'HTML' }).catch(() => {}); }
    else { await ctx.editMessageText(doneTxt, { parse_mode: 'HTML' }).catch(() => {}); }
});

// ── 🟢 [TOPUP MANUAL] PANEL ADMIN (upload QRIS + info) ──────────
function mqAdminKb() {
    const admEN = getUserLang(ADMIN_ID) === 'en';
    const hasInfo = !!mqGetSetting('manual_qris_info');
    return Markup.inlineKeyboard([
        [Markup.button.callback('📤 ' + boldBtn(admEN ? 'Upload / Replace QRIS Photo' : 'Upload / Ganti Foto QRIS'), 'mq_upload')],
        [Markup.button.callback('✏️ ' + boldBtn(admEN ? (hasInfo ? 'Edit Payment Info' : 'Set Payment Info') : (hasInfo ? 'Edit Info Pembayaran' : 'Set Info Pembayaran')), 'mq_setinfo')],
        [Markup.button.callback('🗑️ ' + boldBtn(admEN ? 'Delete Manual QRIS' : 'Hapus QRIS Manual'), 'mq_del')],
        [Markup.button.callback('🔙 ' + boldBtn(admEN ? 'Admin Panel' : 'Panel Admin'), 'admin_back_panel')],
    ]);
}
async function showMqPanel(ctx) {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return ctx.reply('⛔ Perintah khusus admin bot buyer.');
    const admEN = getUserLang(ADMIN_ID) === 'en';
    const fileId = mqGetSetting('manual_qris_file_id');
    const info = mqGetSetting('manual_qris_info');
    const text = admEN
        ? `🟢 <b>SET MANUAL QRIS — BUYER BOT</b> 💳\n${SEPARATOR_BOLD}\n` +
          `🖼 <b>QRIS photo:</b> ${fileId ? '✅ <b>set</b>' : '❌ <b>not uploaded</b>'}\n` +
          `ℹ️ <b>Payment info:</b> ${info ? '✅ <b>set</b>' : '➖ <i>(optional)</i>'}\n` +
          `${SEPARATOR_LINE}\n` +
          `📌 <b>How Manual Top-up works:</b>\n` +
          `1️⃣ User opens 💎 <b>Balance Top-up</b> ➔ 🟢 <b>Manual Transfer</b>\n` +
          `2️⃣ Bot sends your QRIS + the requested amount\n` +
          `3️⃣ User transfers manually, taps "✅ I Have Transferred", then MUST send the 📸 <b>proof photo</b>\n` +
          `4️⃣ The proof photo is forwarded to you ➔ tap ✅ Approve / ❌ Reject\n` +
          `5️⃣ User balance is credited <b>automatically</b> on approval (cannot approve without proof)\n` +
          `${SEPARATOR_LINE}\n` +
          `💡 <b>Upload a static QRIS photo</b> (DANA/GoPay/etc).\n` +
          `⚠️ The amount is chosen by the user — always verify the transfer proof before approving.`
        : `🟢 <b>SET QRIS MANUAL — BOT BUYER</b> 💳\n${SEPARATOR_BOLD}\n` +
          `🖼 <b>Foto QRIS:</b> ${fileId ? '✅ <b>terpasang</b>' : '❌ <b>belum diupload</b>'}\n` +
          `ℹ️ <b>Info bayar:</b> ${info ? '✅ <b>terpasang</b>' : '➖ <i>(opsional)</i>'}\n` +
          `${SEPARATOR_LINE}\n` +
          `📌 <b>Cara kerja Topup Manual:</b>\n` +
          `1️⃣ User buka 💎 <b>Topup Saldo</b> ➔ 🟢 <b>Transfer Manual</b>\n` +
          `2️⃣ Bot mengirim QRIS milikmu + nominal yang diminta\n` +
          `3️⃣ User transfer manual, klik "✅ Saya Sudah Transfer", lalu <b>WAJIB kirim 📸 foto bukti transfer</b>\n` +
          `4️⃣ Foto bukti diteruskan ke kamu ➔ klik ✅ Setujui / ❌ Tolak\n` +
          `5️⃣ Saldo user masuk <b>otomatis</b> saat disetujui (tanpa bukti = tidak bisa disetujui)\n` +
          `${SEPARATOR_LINE}\n` +
          `💡 <b>Upload foto QRIS statis</b> milikmu (DANA/GoPay/dll).\n` +
          `⚠️ Nominal ditentukan user — selalu cek bukti transfer sebelum menyetujui.`;
    return ctx.replyWithHTML(text, { reply_markup: mqAdminKb() }).catch(() => {});
}
bot.action('mq_admin', async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
    try { await ctx.answerCbQuery().catch(() => {}); clearUserState(ctx.from.id); return showMqPanel(ctx); }
    catch (e) { console.error('🟢 [TOPUP-MANUAL] panel: ' + e.message); }
});
bot.action('mq_upload', async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        setUserState(ctx.from.id, 'set_manual_qris');
        manualQrisModeStart(); // 🟢 [QRIS MODE] foto tetap diterima 15 menit walau state terhapus
        const admEN = getUserLang(ADMIN_ID) === 'en';
        await ctx.reply(
            admEN
                ? `📤 <b>UPLOAD MANUAL QRIS PHOTO</b>\n${SEPARATOR_LINE}\n` +
                  `📸 Send the <b>QRIS photo</b> now (static, from your payment app).\n` +
                  `${SEPARATOR_LINE}\n` +
                  `💡 This QRIS is sent to users who choose 🟢 <b>Manual Transfer</b>.\n` +
                  `✋ Type /cancel to abort.`
                : `📤 <b>UPLOAD FOTO QRIS MANUAL</b>\n${SEPARATOR_LINE}\n` +
                  `📸 Kirim <b>foto QRIS</b> sekarang (statis, dari aplikasi pembayaranmu).\n` +
                  `${SEPARATOR_LINE}\n` +
                  `💡 QRIS ini yang akan dikirim ke user saat mereka pilih 🟢 <b>Transfer Manual</b>.\n` +
                  `✋ Ketik /cancel untuk membatalkan.`, { parse_mode: 'HTML' });
    } catch (e) { console.error('🟢 [TOPUP-MANUAL] upload: ' + e.message); }
});
bot.action('mq_setinfo', async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        setUserState(ctx.from.id, 'set_manual_qris_info');
        const admEN = getUserLang(ADMIN_ID) === 'en';
        const cur = mqGetSetting('manual_qris_info');
        await ctx.reply(
            admEN
                ? `✏️ <b>SET PAYMENT INFO (optional)</b>\n${SEPARATOR_LINE}\n` +
                  `📝 Send the <b>info text</b> shown in the user's top-up message.\n` +
                  `${SEPARATOR_LINE}\n` +
                  `💡 Example:\n<code>DANA 0812xxxx a.n. Budi — include the request code as transfer note</code>\n` +
                  (cur ? `\n📌 <b>Current:</b> <i>${escapeHtml(cur)}</i>\n` : '') +
                  `${SEPARATOR_LINE}\n` +
                  `✋ Type /cancel to abort.`
                : `✏️ <b>SET INFO PEMBAYARAN (opsional)</b>\n${SEPARATOR_LINE}\n` +
                  `📝 Kirim <b>teks info</b> yang tampil di pesan topup user.\n` +
                  `${SEPARATOR_LINE}\n` +
                  `💡 Contoh:\n<code>DANA 0812xxxx a.n. Budi — sertakan berita transfer kode pengajuan</code>\n` +
                  (cur ? `\n📌 <b>Info saat ini:</b> <i>${escapeHtml(cur)}</i>\n` : '') +
                  `${SEPARATOR_LINE}\n` +
                  `✋ Ketik /cancel untuk membatalkan.`, { parse_mode: 'HTML' });
    } catch (e) { console.error('🟢 [TOPUP-MANUAL] info: ' + e.message); }
});
bot.action('mq_del', async (ctx) => {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
    try {
        const admEN = getUserLang(ADMIN_ID) === 'en';
        await ctx.answerCbQuery('🗑️ QRIS Manual dihapus').catch(() => {});
        mqDelSetting('manual_qris_file_id');
        mqDelSetting('manual_qris_info');
        await ctx.reply(
            admEN
                ? `🗑️ <b>Manual QRIS deleted</b>\n${SEPARATOR_LINE}\n❌ 🟢 <b>Manual Transfer</b> is now <b>inactive</b>.`
                : `🗑️ <b>QRIS Manual dihapus</b>\n${SEPARATOR_LINE}\n❌ Metode 🟢 <b>Transfer Manual</b> kini <b>nonaktif</b>.`, { parse_mode: 'HTML' }).catch(() => {});
    } catch (e) { console.error('🟢 [TOPUP-MANUAL] del: ' + e.message); }
});
bot.command('setqrismanual', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return ctx.reply('⛔ Perintah khusus admin bot buyer.');
        return showMqPanel(ctx);
    } catch (e) { console.error('🟢 [TOPUP-MANUAL] cmd: ' + e.message); }
});

async function topupViaApiqris(ctx, amount) {
    const userId = ctx.from.id;
    if (!apiqrisReady()) {
        return smartSendPhoto(ctx, "❌ QRIS APIQris belum diatur admin. Hubungi admin.", { ...getMainKeyboard(userId) });
    }
    if (getPendingTopup(userId)) {
        return smartSendPhoto(ctx, "⚠️ Kamu punya tagihan topup yang belum selesai. Selesaikan/batalkan dulu lewat tombol di bawah QRIS.", { ...getMainKeyboard(userId) });
    }
    if (!amount || amount < TOPUP_MIN_AMT || amount > TOPUP_MAX_AMT) {
        return smartSendPhoto(ctx, `❌ Nominal topup tidak valid (${formatRupiah(TOPUP_MIN_AMT)} - ${formatRupiah(TOPUP_MAX_AMT)}).`, { ...getMainKeyboard(userId) });
    }
    await smartSendPhoto(ctx, "⏳ <b>Membuat QRIS topup saldo (APIQris)...</b>", { parse_mode: 'HTML' });
    const orderId = 'TOP' + Date.now() + String(userId).slice(-4);
    let res;
    try { res = await generateApiqrisPayment(amount, orderId); }
    catch (eTsp) {
        try { await bot.telegram.sendMessage(ADMIN_ID, `⚠️ <b>Gagal membuat QRIS topup (APIQris)</b>\n└ ❌ ${escapeHtml((eTsp && eTsp.message) || eTsp)}`, { parse_mode: 'HTML' }).catch(() => {}); } catch (e) {}
        return smartSendPhoto(ctx, "❌ Gagal membuat QRIS topup. Detail error telah dikirim ke Admin.", { ...getMainKeyboard(userId) });
    }
    if (!res || !res.ok || !res.qrImage) {
        return smartSendPhoto(ctx, `❌ Gagal membuat QRIS topup${res && res.message ? `: ${escapeHtml(res.message)}` : ''}. Coba lagi / hubungi admin.`, { ...getMainKeyboard(userId) });
    }
    const trxId = res.transactionId || orderId;
    const finalAmount = res.total || amount;
    const ins = db.prepare(`INSERT INTO saldo_topups (user_id, amount, unique_amount, method, ref, status, created_at) VALUES (?, ?, ?, 'apiqris', ?, 'pending', datetime('now'))`)
        .run(userId, amount, finalAmount, trxId);
    const topupId = Number(ins.lastInsertRowid);
    const expTime = aqFmtWIB(Date.now() + QR_EXPIRY_MINUTES * 60000);
    const caption =
        ` ${AQ_LINE_SEP}\n` +
        `🔵 <b>TOPUP OTOMATIS — APIQRIS</b> 🔵\n` +
        ` ${AQ_LINE_SEP}\n` +
        `💳 Modul: <b>Saldo Toko</b>\n` +
        `🆔 ID Transaksi: <code>${escapeHtml(trxId)}</code>\n` +
        `👤 User: ${escapeHtml(ctx.from.first_name || '-')} (<code>${userId}</code>)\n` +
        ` ${AQ_LINE_SEP}\n` +
        `💰 <b>Nominal TopUp:</b> ${aqFmtRp(amount)}\n` +
        `💵 <b>TOTAL BAYAR: ${aqFmtRp(finalAmount)}</b>\n` +
        `⏰ Bayar sebelum: ${expTime}\n` +
        ` ${AQ_LINE_SEP}\n` +
        `📲 <b>Scan QR di atas</b> (DANA/GoPay/OVO/ShopeePay/BCA dll)\n` +
        `🤖 Deteksi <b>OTOMATIS</b> — saldo masuk sendiri 🚀\n` +
        ` ${AQ_LINE_SEP}\n` +
        `⚠️ <i>QR ini khusus 1x bayar dgn nominal yang sudah terpasang.\n` +
        `Saldo masuk otomatis setelah pembayaran terkonfirmasi.</i>\n` +
        ` ${AQ_LINE_SEP}`;
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('🔄 Cek Pembayaran', `topup_cek_${topupId}`)],
        [Markup.button.callback('❌ Batalkan Tagihan', `topup_cancel_${topupId}`)],
        [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')],
    ]);
    // 🟩 2026-12-10: kirim info total & kedaluwarsa -> dicetak di gambar QRIS
    const qrMsg = await sendApiqrisQrisImage(userId, res.qrImage, caption, { reply_markup: kb.reply_markup }, res.qrString, { total: aqFmtRp(finalAmount), expiry: aqFmtWIB(Date.now() + QR_EXPIRY_MINUTES * 60000) }).catch(() => null);
    if (qrMsg && qrMsg.message_id) {
        db.prepare(`UPDATE saldo_topups SET qr_message_id = ? WHERE id = ?`).run(qrMsg.message_id, topupId);
    }
    startTopupPolling(topupId, trxId, userId, amount);
}

// ── Polling tagihan topup via APIQris (pola startPolling Gmail) ─
const activeTopupPollers = new Map();

function stopTopupPolling(trxId) {
    if (activeTopupPollers.has(trxId)) {
        clearInterval(activeTopupPollers.get(trxId));
        activeTopupPollers.delete(trxId);
    }
}

function startTopupPolling(topupId, trxId, userId, amount) {
    if (activeTopupPollers.has(trxId)) return;
    const startTime = Date.now();
    const maxDuration = QR_EXPIRY_MINUTES * 60 * 1000 + 30000;
    let __busy = false; // ⚡ anti-tumpuk: dulu kalau API lambat, interval menumpuk
    const poll = async () => {
        if (__busy) return;
        __busy = true;
        try {
            if (Date.now() - startTime > maxDuration) {
                stopTopupPolling(trxId);
                await expireApiqrisTopup(topupId, trxId, userId);
                return;
            }
            const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ? AND status = 'pending'`).get(topupId);
            if (!t) { stopTopupPolling(trxId); return; }
            try {
                const status = await checkApiqrisPaymentStatus(trxId);
                if (status === 'paid') {
                    stopTopupPolling(trxId);
                    await paidApiqrisTopup(topupId, userId, amount);
                } else if (status === 'expired') {
                    stopTopupPolling(trxId);
                    await expireApiqrisTopup(topupId, trxId, userId);
                }
            } catch (e) {}
        } finally { __busy = false; }
    };
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    activeTopupPollers.set(trxId, interval);
    setTimeout(poll, 2000);
}

async function paidApiqrisTopup(topupId, userId, amount) {
    const upd = db.prepare(`UPDATE saldo_topups SET status = 'paid', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(topupId);
    if (!upd.changes) return;
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (t && t.qr_message_id) await bot.telegram.deleteMessage(userId, t.qr_message_id).catch(() => {});
    await creditTopupSaldo(userId, amount, 'QRIS APIQris');
}

async function expireApiqrisTopup(topupId, trxId, userId) {
    const upd = db.prepare(`UPDATE saldo_topups SET status = 'expired', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(topupId);
    await cancelApiqrisPayment(trxId).catch(() => {});
    if (!upd.changes) return;
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(topupId);
    if (t && t.qr_message_id) await bot.telegram.deleteMessage(userId, t.qr_message_id).catch(() => {});
    await bot.telegram.sendMessage(userId,
        `⏰ <b>Tagihan topup saldo kedaluwarsa.</b>\n\nSaldo tidak ditambahkan. Buat topup baru bila masih dibutuhkan.`,
        { parse_mode: 'HTML' }).catch(() => {});
}

bot.action(/^topup_cek_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery('🔍 Memeriksa pembayaran...').catch(() => {});
    const id = Number(ctx.match[1]);
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(id);
    if (!t || Number(t.user_id) !== Number(ctx.from.id)) return;
    if (t.method !== 'apiqris') return ctx.reply(`⚠️ Tagihan lama (metode lama sudah dihapus). Buat topup baru ya.`, { parse_mode: 'HTML' }).catch(() => {});
    if (t.status === 'paid') return ctx.reply(`✅ <b>Topup sudah DITERIMA</b> — saldo sudah masuk. 🎉`, { parse_mode: 'HTML' }).catch(() => {});
    if (t.status !== 'pending') return ctx.reply(`⚠️ Tagihan topup sudah <b>${escapeHtml(t.status)}</b>. Buat topup baru bila masih dibutuhkan.`, { parse_mode: 'HTML' }).catch(() => {});
    const status = await checkApiqrisPaymentStatus(t.ref).catch(() => 'pending');
    if (status === 'paid') { await paidApiqrisTopup(id, t.user_id, t.amount); return; }
    if (status === 'expired') { stopTopupPolling(t.ref); await expireApiqrisTopup(id, t.ref, t.user_id); return; }
    return ctx.answerCbQuery('⏳ Belum ada pembayaran masuk. Bayar dulu / tunggu deteksi otomatis.', { show_alert: true }).catch(() => {});
});

bot.action(/^topup_cancel_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const id = Number(ctx.match[1]);
    const t = db.prepare(`SELECT * FROM saldo_topups WHERE id = ?`).get(id);
    if (!t || Number(t.user_id) !== Number(ctx.from.id) || t.status !== 'pending') {
        return smartSendPhoto(ctx, "⚠️ Tagihan topup tidak ditemukan / sudah diproses.", { ...getMainKeyboard(ctx.from.id) });
    }
    if (t.method !== 'apiqris') {
        db.prepare(`UPDATE saldo_topups SET status = 'cancelled', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(id);
        return smartSendPhoto(ctx, `❌ Tagihan lama dibatalkan. Buat topup baru dengan metode yang aktif.`, { ...getMainKeyboard(ctx.from.id) });
    }
    db.prepare(`UPDATE saldo_topups SET status = 'cancelled', paid_at = datetime('now') WHERE id = ? AND status = 'pending'`).run(id);
    stopTopupPolling(t.ref);
    await cancelApiqrisPayment(t.ref).catch(() => {});
    if (t.qr_message_id) await bot.telegram.deleteMessage(ctx.from.id, t.qr_message_id).catch(() => {});
    await smartSendPhoto(ctx, `❌ Tagihan topup <code>${escapeHtml(t.ref)}</code> dibatalkan.`, { parse_mode: 'HTML', ...getMainKeyboard(ctx.from.id) });
});

// ══════════════════════════════════════════════════════════════
//  PANEL ADMIN 🔵 APIQRIS (bot buyer) — set / ganti / hapus / tes
// ══════════════════════════════════════════════════════════════
async function showAqPanel(ctx) {
    if (Number(ctx.from.id) !== Number(ADMIN_ID)) {
        try { await ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true }); } catch (e) {}
        return;
    }
    try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
    const c = apiqrisCredsNow();
    const text = ` ${AQ_LINE_SEP}
🔵 <b>SET API QRIS — APIQRIS (BOT BUYER)</b> 💳
 ${AQ_LINE_SEP}
├ 🔑 API Key: ${c.apiKey ? '✅ terpasang' : '❌ belum diatur'} <i>(${escAq(c.keySrc)})</i>
├ 🏪 Merchant: <code>${escAq(c.merchantCode || '-')}</code>
├ 🔐 Private Key: ${c.privateKey ? '✅ terpasang (verifikasi callback)' : '— tidak diatur'}
└ 💳 Status: ${apiqrisReady() ? '<b>✅ SIAP</b> (QRIS otomatis APIQris aktif)' : '<b>❌ BELUM SIAP</b>'}

📌 <b>Cara kerja:</b>
• API Key di-set di sini <b>MENIMPA</b> nilai seting-buyer.js.
• Hapus API Key -> kembali memakai nilai seting-buyer.js.
• Dipakai untuk pembelian Gmail & topup saldo via 🔵 QRIS APIQris.
• Deteksi pembayaran otomatis (polling status ±7 detik).
• Dana TIDAK ditampung APIQris — langsung masuk ke QRIS merchant.
 ${AQ_LINE_SEP}`;
    const kb = { inline_keyboard: [
        [{ text: '💳 Status API & Toko', callback_data: 'aq_saldo' }],
        [{ text: '🔑 Set/Ganti API Key', callback_data: 'aq_setkey' }],
        [{ text: '🧪 Tes Koneksi API', callback_data: 'aq_test' }],
        [{ text: '🗑️ Hapus API Key (DB)', callback_data: 'aq_del' }],
        [{ text: '🔙 Panel Admin', callback_data: 'admin_back_panel' }],
    ] };
    return ctx.replyWithHTML(text, { reply_markup: kb }).catch(() => {});
}
const escAq = (s) => { try { return escapeHtml(String(s == null ? '' : s)); } catch (e) { return String(s || ''); } };
bot.action('aq_admin', (ctx) => showAqPanel(ctx).catch((e) => console.error('[APIQRIS] admin: ' + e.message)));
// Alias lama tsp_admin tetap didaftarkan agar tombol panel di pesan lama tidak mati
bot.action('tsp_admin', (ctx) => showAqPanel(ctx).catch((e) => console.error('[APIQRIS] admin: ' + e.message)));
bot.command(['setapiqris', 'settokoshopp'], async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return ctx.reply('⛔ Perintah khusus admin bot buyer.', { parse_mode: 'HTML' });
        return showAqPanel(ctx);
    } catch (e) { console.error('[APIQRIS] cmd setapiqris: ' + e.message); }
});

// 🔑 Input API Key baru (state 'set_apiqris_key' -> handler teks di bawah)
bot.action('aq_setkey', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery().catch(() => {});
        setUserState(ctx.from.id, 'set_apiqris_key');
        const cur = apiqrisCredsNow().apiKey;
        const showCur = cur ? '\nNilai sekarang: <b>✅ sudah diset</b>\nKirim nilai baru untuk <b>MENGGANTI</b>.' : '';
        return ctx.replyWithHTML(
            `🔑 <b>SET API KEY APIQRIS (BOT BUYER)</b>\n\nKirim <b>API Key</b> APIQris kamu (dari dashboard APIQris, format <code>AQ_LIVE_...</code>).\n\nNilai ini MENIMPA seting-buyer.js.\nKetik <code>hapus</code> untuk mengosongkan.${showCur}`,
            { reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'aq_admin' }]] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] setkey: ' + e.message); }
});

// 🗑️ Hapus API Key dari database (kembali ke seting-buyer.js)
bot.action('aq_del', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery().catch(() => {});
        const dbKey = aqCfgApiKey();
        if (!dbKey) {
            return ctx.replyWithHTML('ℹ️ Tidak ada override API Key APIQris di database — bot memakai nilai seting-buyer.js.', { reply_markup: { inline_keyboard: [[{ text: '🔙 Panel API QRIS', callback_data: 'aq_admin' }]] } }).catch(() => {});
        }
        return ctx.replyWithHTML(
            `⚠️ <b>HAPUS API KEY APIQRIS?</b>\n\nNilai yang di-set lewat bot akan DIHAPUS dan bot kembali memakai nilai <code>seting-buyer.js</code>.`,
            { reply_markup: { inline_keyboard: [
                [{ text: '🗑️ YA, HAPUS', callback_data: 'aq_del_ok' }],
                [{ text: '❌ Batal', callback_data: 'aq_admin' }]
            ] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] del: ' + e.message); }
});
bot.action('aq_del_ok', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery('🗑️ API Key APIQris dihapus.').catch(() => {});
        aqCfgClearKey();
        return ctx.replyWithHTML('🗑️ <b>API Key APIQris DIHAPUS.</b> Kini memakai nilai seting-buyer.js (bila ada).', { reply_markup: { inline_keyboard: [[{ text: '🔵 Panel API QRIS', callback_data: 'aq_admin' }]] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] del_ok: ' + e.message); }
});

// 🧪 Tes koneksi: tarik status API & toko APIQris sekarang
bot.action('aq_test', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery('🧪 Menghubungi APIQris...').catch(() => {});
        let msg;
        try {
            const r = await getApiqrisStatus();
            const p = parseApiqrisStatus(r);
            msg = `✅ <b>KONEKSI APIQRIS OK (BOT BUYER)!</b>\n\n🏪 Merchant: <b>${escAq(p.merchantName || '-')}</b>\n🏷️ Kode Toko: <code>${escAq(p.merchantCode || '-')}</code>\n📱 QRIS: ${escAq(p.qrisLabel || '-')}\n🧪 Mode: ${escAq(p.mode || '-')}`;
        } catch (e) {
            msg = `❌ <b>Gagal terhubung ke APIQris</b>\n${escAq((e && e.message) || e)}\n\nCek koneksi server / API Key di panel.`;
        }
        return ctx.replyWithHTML(msg, { reply_markup: { inline_keyboard: [[{ text: '🔙 Panel API QRIS', callback_data: 'aq_admin' }]] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] test: ' + e.message); }
});

// 💳 [STATUS API QRIS] Tombol khusus — kartu status lengkap dari Panel Admin
//    & Panel API QRIS (🛠️ khusus admin).
bot.action('aq_saldo', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery('💳 Mengambil status APIQris...').catch(() => {});
        let msg;
        if (!apiqrisReady()) {
            msg = `❌ <b>API Key APIQris belum diatur.</b>\n\nSet dulu API Key di panel 🔵 Set API QRIS, lalu cek lagi.`;
        } else {
            try {
                msg = buildApiqrisStatusText(await getApiqrisStatus());
            } catch (e) {
                msg = `❌ <b>Gagal mengambil status APIQris</b>\n${escAq((e && e.message) || e)}\n\nCek koneksi server / API Key di panel.`;
            }
        }
        return ctx.replyWithHTML(msg, { reply_markup: { inline_keyboard: [
            [{ text: '🔄 Cek Lagi', callback_data: 'aq_saldo' }],
            [{ text: '🔙 Panel API QRIS', callback_data: 'aq_admin' }],
            [{ text: '🔙 Panel Admin', callback_data: 'admin_back_panel' }],
        ] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] saldo: ' + e.message); }
});
// Alias lama tsp_saldo tetap jalan (tombol pesan lama)
bot.action('tsp_saldo', async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) return;
        await ctx.answerCbQuery('💳 Mengambil status APIQris...').catch(() => {});
        let msg;
        if (!apiqrisReady()) {
            msg = `❌ <b>API Key APIQris belum diatur.</b>\n\nSet dulu API Key di panel 🔵 Set API QRIS, lalu cek lagi.`;
        } else {
            try {
                msg = buildApiqrisStatusText(await getApiqrisStatus());
            } catch (e) {
                msg = `❌ <b>Gagal mengambil status APIQris</b>\n${escAq((e && e.message) || e)}\n\nCek koneksi server / API Key di panel.`;
            }
        }
        return ctx.replyWithHTML(msg, { reply_markup: { inline_keyboard: [
            [{ text: '🔄 Cek Lagi', callback_data: 'aq_saldo' }],
            [{ text: '🔙 Panel API QRIS', callback_data: 'aq_admin' }],
            [{ text: '🔙 Panel Admin', callback_data: 'admin_back_panel' }],
        ] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] saldo: ' + e.message); }
});

// 💳 [STATUS API QRIS] Perintah cepat admin: /cekapiqris (alias /ceksaldo)
bot.command(['cekapiqris', 'ceksaldo'], async (ctx) => {
    try {
        if (Number(ctx.from.id) !== Number(ADMIN_ID)) {
            return ctx.reply('⛔ Perintah khusus admin bot buyer.', { parse_mode: 'HTML' });
        }
        let msg;
        if (!apiqrisReady()) {
            msg = `❌ <b>API Key APIQris belum diatur.</b>\n\nSet dulu API Key lewat panel 🔵 Set API QRIS (/setapiqris), lalu cek lagi.`;
        } else {
            try {
                msg = buildApiqrisStatusText(await getApiqrisStatus());
            } catch (e) {
                msg = `❌ <b>Gagal mengambil status APIQris</b>\n${escAq((e && e.message) || e)}\n\nCek koneksi server / API Key di panel.`;
            }
        }
        return ctx.replyWithHTML(msg, { reply_markup: { inline_keyboard: [
            [{ text: '🔄 Cek Lagi', callback_data: 'aq_saldo' }],
            [{ text: '🔵 Panel API QRIS', callback_data: 'aq_admin' }],
        ] } }).catch(() => {});
    } catch (e) { console.error('[APIQRIS] cmd ceksaldo: ' + e.message); }
});

function safeParseDate(dateStr) {
    if (!dateStr) return new Date(NaN);
    if (dateStr instanceof Date) return dateStr;
    if (dateStr.endsWith('Z')) return new Date(dateStr);
    if (dateStr.includes(' ') && !dateStr.includes('T')) {
        return new Date(dateStr.replace(' ', 'T') + 'Z');
    }
    return new Date(dateStr + 'Z');
}

// ======================================================
// ⏰ AUTO BACKUP CONFIG
// ======================================================
let AUTO_BACKUP_ENABLED = true;
let AUTO_BACKUP_MINUTES = 120;

function loadBackupSettings() {
    const enabledRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_backup_enabled'`).get();
    if (enabledRow) AUTO_BACKUP_ENABLED = enabledRow.value === '1';

    const minRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_backup_minutes'`).get();
    if (minRow) {
        const val = Number(minRow.value);
        if (!isNaN(val) && val >= 1) AUTO_BACKUP_MINUTES = val;
    }
}
// 🛡️ [v9.99 ANTI-LATCH-3] loadBackupSettings membaca DB langsung di top-level
//    TANPA pelindung. Saat kuota DO free tier habis tepat saat boot, db = proxy
//    yang melempar error → require bot-buyer GAGAL TOTAL (buyer:false di
//    /health sampai deploy ulang — latch lama kambuh walau v9.86 sudah
//    membungkus skema & seed). Kini dibungkus: modul tetap dimuat (mode
//    terbatas, nilai default RAM) dan loader diulang oleh __BUYER_ENSURE_SCHEMA
//    saat DB pulih.
try { loadBackupSettings(); }
catch (eLoadBackup) {
    try { __DBG.noteError(eLoadBackup); } catch (eN) {}
    globalThis.__BUYER_DB_DEGRADED = true;
    console.error('🛡️ [v9.99][BUYER] loadBackupSettings tertunda (DB belum siap) — diulang saat DB pulih:', (eLoadBackup && eLoadBackup.message) || eLoadBackup);
}

function saveBackupSetting(key, value) {
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`).run(key, String(value));
}

// ======================================================
// 📢 AUTO BROADCAST SETTINGS
// ======================================================
let AUTO_BROADCAST_ENABLED = true;
let AUTO_BROADCAST_INTERVAL_MINUTES = 360;
let AUTO_BROADCAST_TEXT = `🚀 <b>YUK BELI GMAIL SEKARANG!</b>\n\n📧 Gmail siap pakai, aman & murah!\n💰 Harga hanya <b>{PRICE}</b> per akun!\n🔥 Beli <b>{DISCOUNT_QTY}</b> Gmail ke atas dapat <b>DISKON {DISCOUNT_PCT}%</b> otomatis!\n💳 Bayar pakai QRIS All Payment atau Saldo\n⚡ Proses otomatis 24 jam non-stop!\n\n🎁 Ajak teman beli Gmail juga bisa dapat bonus <b>{REFERRAL}</b> loh!\n✅ Setiap teman beli Gmail, kamu langsung dapat saldo bonus!\n\n⏰ Jangan sampai kehabisan stok, buruan beli sekarang! 🏃‍♂️💨`;
let AUTO_BROADCAST_LAST_RUN = '';

function loadAutoBcSettings() {
    const enabledRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_bc_enabled'`).get();
    if (enabledRow) AUTO_BROADCAST_ENABLED = enabledRow.value === '1';

    const minRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_bc_minutes'`).get();
    if (minRow) {
        const val = Number(minRow.value);
        if (!isNaN(val) && val >= 1) AUTO_BROADCAST_INTERVAL_MINUTES = val;
    }

    const textRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_bc_text'`).get();
    if (textRow && textRow.value) AUTO_BROADCAST_TEXT = textRow.value;

    const lastRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'auto_bc_last_run'`).get();
    if (lastRow && lastRow.value) AUTO_BROADCAST_LAST_RUN = lastRow.value;
}
// 🛡️ [v9.99 ANTI-LATCH-3] idem loadBackupSettings — jangan biarkan require
//    gagal hanya karena setting broadcast belum bisa dibaca dari DB.
try { loadAutoBcSettings(); }
catch (eLoadAutoBc) {
    try { __DBG.noteError(eLoadAutoBc); } catch (eN) {}
    globalThis.__BUYER_DB_DEGRADED = true;
    console.error('🛡️ [v9.99][BUYER] loadAutoBcSettings tertunda (DB belum siap) — diulang saat DB pulih:', (eLoadAutoBc && eLoadAutoBc.message) || eLoadAutoBc);
}

function saveAutoBcSetting(key, value) {
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`).run(key, String(value));
}

// ======================================================
// 📢 JOIN CHANNEL CONFIG
// ======================================================
let JOIN_CHANNEL_ENABLED = true;
let JOIN_CHANNEL_ID = CHANNEL_CHAT_ID;
let JOIN_CHANNEL_URL = CHANNEL_URL;

function loadJoinChannelSettings() {
    try {
        const enabledRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'join_channel_enabled'`).get();
        if (enabledRow) JOIN_CHANNEL_ENABLED = enabledRow.value === '1';
        
        const idRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'join_channel_id'`).get();
        if (idRow && idRow.value) JOIN_CHANNEL_ID = idRow.value;
        else JOIN_CHANNEL_ID = "";
        
        const urlRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'join_channel_url'`).get();
        if (urlRow && urlRow.value) JOIN_CHANNEL_URL = urlRow.value;
        else JOIN_CHANNEL_URL = "";
    } catch (e) {}
}

function setJoinChannelEnabled(enabled) {
    JOIN_CHANNEL_ENABLED = !!enabled;
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_enabled', ?, datetime('now'))`).run(JOIN_CHANNEL_ENABLED ? '1' : '0');
}

function setJoinChannelData(id, url) {
    JOIN_CHANNEL_ID = id;
    JOIN_CHANNEL_URL = url;
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_id', ?, datetime('now'))`).run(id);
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_url', ?, datetime('now'))`).run(url);
}

function clearJoinChannelData() {
    JOIN_CHANNEL_ID = "";
    JOIN_CHANNEL_URL = "";
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_id', ?, datetime('now'))`).run("");
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_url', ?, datetime('now'))`).run("");
    setJoinChannelEnabled(false);
}

// 🛡️ [v9.86 DB-GUARD] seed default join-channel dibungkus try/catch — bila kuota
//    DB habis saat boot, modul tetap dimuat (nilai default sudah benar di RAM).
try {
    db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_enabled', '1', datetime('now'))`).run();
    db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_id', ?, datetime('now'))`).run(CHANNEL_CHAT_ID);
    db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('join_channel_url', ?, datetime('now'))`).run(CHANNEL_URL);
} catch (eJoinSeed) { try { __DBG.noteError(eJoinSeed); } catch (eN) {} globalThis.__BUYER_DB_DEGRADED = true; }
loadJoinChannelSettings();

// ======================================================
// 📢 NOTIF CHANNEL CONFIG
// ======================================================
let NOTIF_CHANNEL_ENABLED = true;
let NOTIF_CHANNEL_ID = CHANNEL_CHAT_ID;

function loadNotifChannelSettings() {
    try {
        const enabledRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'notif_channel_enabled'`).get();
        if (enabledRow) NOTIF_CHANNEL_ENABLED = enabledRow.value === '1';
        
        const idRow = db.prepare(`SELECT value FROM bot_settings WHERE key = 'notif_channel_id'`).get();
        if (idRow && idRow.value) NOTIF_CHANNEL_ID = idRow.value;
        else NOTIF_CHANNEL_ID = ""; 
    } catch (e) {}
}

function setNotifChannelEnabled(enabled) {
    NOTIF_CHANNEL_ENABLED = !!enabled;
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('notif_channel_enabled', ?, datetime('now'))`).run(NOTIF_CHANNEL_ENABLED ? '1' : '0');
}

function setNotifChannelId(id) {
    NOTIF_CHANNEL_ID = id;
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('notif_channel_id', ?, datetime('now'))`).run(id);
}

function clearNotifChannelId() {
    NOTIF_CHANNEL_ID = "";
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('notif_channel_id', ?, datetime('now'))`).run("");
    setNotifChannelEnabled(false);
}

// 🛡️ [v9.86 DB-GUARD] seed default notif-channel dibungkus try/catch (idem).
try {
    db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('notif_channel_enabled', '1', datetime('now'))`).run();
    db.prepare(`INSERT OR IGNORE INTO bot_settings (key, value, updated_at) VALUES ('notif_channel_id', ?, datetime('now'))`).run(CHANNEL_CHAT_ID);
} catch (eNotifSeed) { try { __DBG.noteError(eNotifSeed); } catch (eN) {} globalThis.__BUYER_DB_DEGRADED = true; }
loadNotifChannelSettings();

// ======================================================
// DYNAMIC MAIN KEYBOARD
// ======================================================
function getMainKeyboard(userId) {
    // 🟩 [v9.74] TOMBOL BERWARNA seperti keyboard Telegram modern (ala INCA
    // STORE): primary = biru, success = hijau, danger = merah. TEKS tombol
    // TIDAK diubah — wajib persis sama dengan registrasi bot.hears() di
    // bawah (klik tombol = kirim teks).
    const kbUser = [
        [{ text: '🛒 Beli Gmail', style: 'primary' }, { text: '🎁 Ajak Teman', style: 'success' }],
        [{ text: '💎 Cek Saldo', style: 'success' }, { text: 'ℹ️ Cara Beli', style: 'primary' }],
        [{ text: '📜 Riwayat', style: 'primary' }, { text: '📡 Uptime Bot', style: 'primary' }],
    ];
    if (Number(userId) === ADMIN_ID) {
        return Markup.keyboard([...kbUser, [{ text: '🛠️ Panel Admin', style: 'danger' }]]).resize(true);
    }
    return Markup.keyboard([...kbUser, [{ text: '💬 Chat Admin', style: 'primary' }]]).resize(true);
}

function getJoinKeyboard() {
    return Markup.inlineKeyboard([
        [Markup.button.url('📢 Join Channel', JOIN_CHANNEL_URL || "https://t.me/telegram")],
        [Markup.button.callback('✅ Saya Sudah Join', 'check_join')]
    ]);
}

let BOT_URL = BOT_USERNAME_FROM_SETING ? `https://t.me/${BOT_USERNAME_FROM_SETING.replace('@', '')}` : "https://t.me/";

const userActiveMsg = new Map();       
const waitingAdminRestore = new Set();

// ⚡ [TUNING] statement SQL di-compile SEKALI (dulu prepare ulang di SETIAP
//    pesan/callback lewat middleware = jalur paling panas bot)
let __stUserStateGet = null, __stUserStateSet = null, __stUserStateDel = null;

function setUserState(userId, state, targetId = null) {
    if (!__stUserStateSet) __stUserStateSet = db.prepare(`INSERT OR REPLACE INTO user_states (user_id, state, target_id) VALUES (?, ?, ?)`);
    return __stUserStateSet.run(userId, state, targetId);
}

function getUserState(userId) {
    if (!__stUserStateGet) __stUserStateGet = db.prepare(`SELECT * FROM user_states WHERE user_id = ?`);
    return __stUserStateGet.get(userId);
}

function clearUserState(userId) {
    if (!__stUserStateDel) __stUserStateDel = db.prepare(`DELETE FROM user_states WHERE user_id = ?`);
    return __stUserStateDel.run(userId);
}

// ======================================================
// 🎁 REFERRAL & SALDO HELPERS
// ======================================================
function getUserSaldo(userId) {
    const row = db.prepare(`SELECT saldo FROM bot_users WHERE user_id = ?`).get(userId);
    return row?.saldo || 0;
}

function addUserSaldo(userId, amount) {
    db.prepare(`UPDATE bot_users SET saldo = saldo + ? WHERE user_id = ?`).run(amount, userId);
}

function deductUserSaldo(userId, amount) {
    const current = getUserSaldo(userId);
    if (current < amount) return false;
    db.prepare(`UPDATE bot_users SET saldo = saldo - ? WHERE user_id = ?`).run(amount, userId);
    return true;
}

function getReferralLink(userId) {
    if (BOT_USERNAME_REF) {
        return `https://t.me/${BOT_USERNAME_REF}?start=ref_${userId}`;
    }
    return `https://t.me/?start=ref_${userId}`;
}

function getReferralStats(userId) {
    const totalReferrals = db.prepare(`SELECT COUNT(*) as c FROM bot_users WHERE referred_by = ?`).get(userId).c;
    const activeReferrals = db.prepare(`
        SELECT COUNT(DISTINCT referred_id) as c 
        FROM referral_history 
        WHERE referrer_id = ? AND type = 'referral_bonus'
    `).get(userId).c;
    const totalEarned = db.prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM referral_history WHERE referrer_id = ?`).get(userId).total;
    return { totalReferrals, activeReferrals, totalEarned };
}

async function checkAndRewardReferrer(buyerId, purchaseId) {
    try {
        const user = db.prepare(`SELECT referred_by FROM bot_users WHERE user_id = ?`).get(buyerId);
        if (!user || !user.referred_by) return;
        const referrerId = user.referred_by;
        if (referrerId === buyerId) return;
        
        addUserSaldo(referrerId, REFERRAL_BONUS);
        db.prepare(`
            INSERT INTO referral_history (referrer_id, referred_id, amount, type, created_at)
            VALUES (?, ?, ?, 'referral_bonus', datetime('now'))
        `).run(referrerId, buyerId, REFERRAL_BONUS);
        
        try {
            const buyerInfo = await bot.telegram.getChat(buyerId).catch(() => ({ first_name: "Teman" }));
            const totalBonusFromThisFriend = db.prepare(`
                SELECT COALESCE(SUM(amount), 0) as total 
                FROM referral_history 
                WHERE referrer_id = ? AND referred_id = ? AND type = 'referral_bonus'
            `).get(referrerId, buyerId).total;
            const friendPurchaseCount = db.prepare(`
                SELECT COUNT(*) as c FROM gmail_purchases WHERE buyer_id = ? AND status = 'paid'
            `).get(buyerId).c;
            
            const notifText = 
                `🎉 <b>SELAMAT! KAMU DAPAT SALDO REFERRAL!</b>\n\n` +
                `👤 Teman yang kamu ajak (<b>${escapeHtml(buyerInfo.first_name || 'Teman')}</b>)\n👥 Baru saja melakukan pembelian Gmail!\n\n` +
                `📦 <b>Pembelian ke:</b> ${friendPurchaseCount}\n` +
                `💰 <b>Bonus Saldo:</b> +${formatRupiah(REFERRAL_BONUS)}\n` +
                `💎 <b>Total Bonus dari Teman Ini:</b> ${formatRupiah(totalBonusFromThisFriend)}\n` +
                `💎 <b>Saldo Sekarang:</b> ${formatRupiah(getUserSaldo(referrerId))}\n\n` +
                `🔥 <b>Terus ajak teman!</b> Kamu akan dapat <b>${formatRupiah(REFERRAL_BONUS)}</b>\n✅ <b>SETIAP KALI</b> teman beli Gmail!`;
            
            const referrerKb = Markup.inlineKeyboard([
                [Markup.button.callback('🎁 Ajak Teman Lagi', 'goto_referral')],
                [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
            ]);
            await bot.telegram.sendMessage(referrerId, notifText, { parse_mode: 'HTML', ...referrerKb });
        } catch(e) {}
    } catch(e) {
        console.error("[Referral Reward] Error:", e.message);
    }
}

function formatRupiah(number) {
    return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(number);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function getAvailableStock() {
    return db.prepare(`SELECT COUNT(*) as c FROM emails WHERE task_status = 'Checking'`).get().c;
}

function maskEmail(email) {
    if (!email) return '';
    const [name, domain] = email.split('@');
    if (!domain) return email;
    const visible = name.length > 2 ? name.substring(0, 2) : name;
    return `${visible}***@${domain}`;
}

function getAnyPendingPurchase(buyerId) {
    const gmailPending = db.prepare(`SELECT * FROM gmail_purchases WHERE buyer_id = ? AND status = 'pending'`).get(buyerId);
    if (gmailPending) return { type: 'gmail', data: gmailPending };
    return null;
}

function reserveGmails(quantity) {
    // ⚡ [TUNING] tanpa ORDER BY RANDOM() (dulu: scan+sort penuh tabel stok
    //    di SETIAP order — sinkron, makin besar stok makin lambat semua user)
    const emails = db.prepare(`SELECT * FROM emails WHERE task_status = 'Checking' LIMIT ?`).all(quantity);
    if (emails.length < quantity) return null;
    const ids = emails.map(e => e.id);
    const placeholders = ids.map(() => '?').join(',');
    db.prepare(`UPDATE emails SET task_status = 'BuyerPending' WHERE id IN (${placeholders})`).run(...ids);
    return emails;
}

function releaseGmails(emailIdsArray) {
    if (!emailIdsArray || emailIdsArray.length === 0) return;
    const placeholders = emailIdsArray.map(() => '?').join(',');
    db.prepare(`UPDATE emails SET task_status = 'Checking' WHERE id IN (${placeholders})`).run(...emailIdsArray);
}

function markAsSolds(emailIdsArray, purchaseId = null) {
    if (!emailIdsArray || emailIdsArray.length === 0) return;
    const placeholders = emailIdsArray.map(() => '?').join(',');
    if (purchaseId) {
        db.prepare(`UPDATE emails SET task_status = 'SoldBuyer', status = 'used', purchase_id = ? WHERE id IN (${placeholders})`).run(purchaseId, ...emailIdsArray);
    } else {
        db.prepare(`UPDATE emails SET task_status = 'SoldBuyer', status = 'used' WHERE id IN (${placeholders})`).run(...emailIdsArray);
    }
}

// ======================================================
// 🛡️ [GARANSI v1.0] HELPER ESCROW REWARD (SISI BOT TOKO)
// ======================================================
// Baca reward register saat ini dari tabel settings (dibagi dgn bot utama)
function getRegisterRewardFromSettings() {
    try {
        const row = db.prepare(`SELECT value FROM settings WHERE key = 'register_reward'`).get();
        const val = row ? Number(row.value) : NaN;
        return (!isNaN(val) && val > 0) ? val : 3000;
    } catch (e) { return 3000; }
}

// ======================================================
// 🛡️ [SET WAKTU GARANSI] Durasi garansi DINAMIS (menit)
// ======================================================
// Sumber utama: tabel settings (kunci 'garansi_hold_minutes') — SAMA dengan yang
// dipakai bot utama gmail.js, jadi perubahan dari panel manapun langsung sinkron.
// Cadangan: tabel bot_settings (kalau bot toko dipakai berdiri sendiri tanpa bot utama).
// Cache 5 detik supaya tidak query berulang-ulang di loop/scheduler.
let __garansiMinCache = { value: GARANSI_DEFAULT_MINUTES, at: 0 };

function getGaransiMinutes() {
    const now = Date.now();
    if (now - __garansiMinCache.at < 5000) return __garansiMinCache.value;
    let val = NaN;
    try {
        const row = db.prepare(`SELECT value FROM settings WHERE key = 'garansi_hold_minutes'`).get();
        if (row) val = Number(row.value);
    } catch (e) { /* tabel settings belum ada (bot toko berdiri sendiri) */ }
    if (isNaN(val) || val <= 0) {
        try {
            const row2 = db.prepare(`SELECT value FROM bot_settings WHERE key = 'garansi_hold_minutes'`).get();
            if (row2) val = Number(row2.value);
        } catch (e) {}
    }
    const minutes = (!isNaN(val) && val >= 1) ? Math.floor(val) : GARANSI_DEFAULT_MINUTES;
    __garansiMinCache = { value: minutes, at: now };
    return minutes;
}

// Ubah durasi garansi (menit). Ditulis ke KEDUA tabel agar tetap sinkron:
// - settings      -> dibaca bot utama gmail.js (sumber utama)
// - bot_settings  -> ikut ter-backup/restore oleh bot toko ini
function setGaransiMinutes(min) {
    min = Math.floor(Number(min) || 0);
    if (min < 1) min = 1;
    if (min > 1440) min = 1440;
    try { db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('garansi_hold_minutes', ?)`).run(String(min)); } catch (e) {}
    try { db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('garansi_hold_minutes', ?, datetime('now'))`).run(String(min)); } catch (e) {}
    __garansiMinCache = { value: min, at: Date.now() };
    return min;
}

// 🛡️ [v7.7 GARANSI IKUT RESTORE] Pulihkan tabel `settings` (berisi 'garansi_hold_minutes')
// dari database backup yang sudah di-ATTACH sebagai `temp_db`.
// MASALAH LAMA: file .bak/.db SELALU berisi data garansi (copy utuh database.db),
// tapi logika restore hanya menimpa bot_users/gmail_purchases/bot_settings/referral_history
// -> waktu garansi TIDAK PERNAH ikut ter-restore (tetap nilai lama / fallback 60).
// PERBAIKAN:
//   1. Upsert tabel settings dari backup (kunci di live tidak ada di backup tetap dipertahankan)
//   2. Nilai garansi final: settings hasil restore -> bot_settings backup -> biarkan nilai live
//   3. Sinkron ke KEDUA tabel (settings + bot_settings) — pola sama dgn setGaransiMinutes
//   4. Reset cache garansi -> nilai baru LANGSUNG aktif tanpa restart
// Dipanggil DI DALAM transaksi restore (sebelum COMMIT) di kedua jalur (.bak & .db).
function __restoreGaransiSettingsFromBackup() {
    // 1) Upsert tabel settings dari backup
    try {
        const has = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='settings'`).get();
        if (has) {
            const mainCols = db.prepare(`PRAGMA table_info('settings')`).all().map(c => c.name);
            const tempCols = db.prepare(`PRAGMA temp_db.table_info('settings')`).all().map(c => c.name);
            const commonCols = mainCols.filter(c => tempCols.includes(c));
            if (commonCols.length > 0) {
                const colList = commonCols.map(c => `"${c}"`).join(', ');
                db.exec(`INSERT OR REPLACE INTO "settings" (${colList}) SELECT ${colList} FROM temp_db."settings"`);
            }
        }
    } catch (e) {}
    // 2) Tentukan nilai garansi final dari backup
    let garansiVal = null;
    try {
        const r = db.prepare(`SELECT value FROM settings WHERE key = 'garansi_hold_minutes'`).get();
        if (r && r.value != null && r.value !== '') garansiVal = r.value;
    } catch (e) {}
    if (garansiVal == null) {
        try {
            const r2 = db.prepare(`SELECT value FROM temp_db.bot_settings WHERE key = 'garansi_hold_minutes'`).get();
            if (r2 && r2.value != null && r2.value !== '') garansiVal = r2.value;
        } catch (e) {}
    }
    // 3) Sinkron ke kedua tabel agar konsisten (pola setGaransiMinutes)
    if (garansiVal != null) {
        try { db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('garansi_hold_minutes', ?)`).run(String(garansiVal)); } catch (e) {}
        try { db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('garansi_hold_minutes', ?, datetime('now'))`).run(String(garansiVal)); } catch (e) {}
    }
    // 4) Reset cache agar nilai baru langsung terbaca tanpa restart
    try { __garansiMinCache = { value: getGaransiMinutes(), at: Date.now() }; } catch (e) {}
    return garansiVal;
}

// Buat baris hold (escrow) untuk SEMUA akun dalam satu purchase
function createHoldsForPurchase(purchase, emails) {
    try {
        if (!purchase || !emails || emails.length === 0) return 0;
        const amount = getRegisterRewardFromSettings();
        // 🛡️ [SET WAKTU GARANSI] durasi aktif diambil dinamis dari setelan admin
        const garansiMinutes = getGaransiMinutes();
        const holdUntil = new Date(Date.now() + garansiMinutes * 60 * 1000).toISOString();
        const now = new Date().toISOString();
        // 🛡️ [FIX GARANSI v3] INSERT OR IGNORE diganti UPSERT (refresh).
        // Dulu: kalau sudah ada baris dengan email_id sama (order lama / race / versi lama),
        // INSERT diabaikan -> order baru TIDAK punya data garansi -> tombol Minta Garansi
        // bilang "masa garansi sudah berakhir" padahal baru saja bayar.
        // Sekarang: baris lama di-REFRESH untuk order terbaru (garansi 60 menit baru dimulai).
        const stmt = db.prepare(`INSERT INTO reward_holds (email_id, purchase_id, buyer_id, worker_id, amount, status, hold_until, created_at)
                                 VALUES (?, ?, ?, ?, ?, 'holding', ?, ?)
                                 ON CONFLICT(email_id) DO UPDATE SET
                                     purchase_id = excluded.purchase_id,
                                     buyer_id = excluded.buyer_id,
                                     worker_id = excluded.worker_id,
                                     amount = excluded.amount,
                                     status = 'holding',
                                     hold_until = excluded.hold_until,
                                     created_at = excluded.created_at,
                                     claim_text = NULL,
                                     claim_at = NULL,
                                     resolved_at = NULL,
                                     done_at = NULL`);
        let created = 0;
        for (const email of emails) {
            const r = stmt.run(email.id, purchase.id, purchase.buyer_id, email.used_by || null, amount, holdUntil, now);
            created += (r.changes > 0 ? 1 : 0);
        }
        if (created > 0) console.log(`🛡️ [GARANSI] ${created} reward DITAHAN (escrow ${garansiMinutes} menit) untuk purchase #${purchase.id}`);
        return created;
    } catch (e) { console.error('🛡️ [GARANSI] createHoldsForPurchase error:', e.message); return 0; }
}

// Ambil semua hold milik satu purchase
function getPurchaseHolds(purchaseId) {
    return db.prepare(`SELECT * FROM reward_holds WHERE purchase_id = ? ORDER BY id ASC`).all(purchaseId);
}

// Ringkasan status garansi sebuah purchase: holding | claimed | resolved | none
function getGaransiState(holds) {
    if (!holds || holds.length === 0) return 'none';
    if (holds.some(h => h.status === 'claimed')) return 'claimed';
    if (holds.some(h => ['holding', 'release_requested', 'cancel_requested'].includes(h.status))) return 'holding';
    return 'resolved';
}

// ======================================================
// 🛡️ [GARANSI v2 SATU-SATU] HELPERS PER AKUN
// Struk "PEMBAYARAN DITERIMA" dikirim SATU-PER-SATU (1 pesan per akun gmail),
// tiap akun punya tombol ✅ Done & 🛡️ Minta Garansi sendiri.
// ======================================================

// 💸 Refund per akun (jika klaim garansi 1 akun dikabulkan)
// 🛠️ [FIX REFUND MULTI-BELI] Dulu: total tagihan / jumlah akun.
//    Contoh beli 5 dgn diskon 5%: total 23.750 -> refund per akun cuma 4.750,
//    lebih kecil dari harga 1 akun (5.000) -> saldo refund TIDAK bisa dipakai
//    beli 1 Gmail lagi (mirip kasus refund beli 1 Gmail yang selalu cukup).
//    Sekarang: refund = HARGA PENUH 1 akun (getGmailPrice()), jadi pembeli yang
//    klaim garansi 1 akun dari order 5 akun TETAP BISA LANGSUNG BELI KEMBALI
//    1 Gmail memakai saldo refund — sama seperti refund pembelian 1 Gmail.
//    Catatan: pakai MAX(harga sekarang, harga per akun yang dibayar) supaya kalau
//    harga turun, pembeli tetap tidak dirugikan; kalau harga naik, saldo refund
//    tetap cukup untuk beli ulang 1 akun.
function getPerAccountRefund(purchase) {
    const qty = Math.max(1, Number(purchase?.quantity) || 1);
    const amount = Number(purchase?.amount) || 0;
    // Pembelian gratis (mode admin) / tanpa nominal -> tidak ada refund
    if (amount <= 0) return 0;
    // 🛠️ [FIX REFUND] Harga 1 akun penuh (harga saat ini) agar saldo refund bisa beli ulang
    let currentPrice = 0;
    try { currentPrice = getGmailPrice(); } catch (e) { currentPrice = SELL_PRICE; }
    const paidPerAccount = Math.floor(amount / qty);
    if (currentPrice > 0) return Math.max(currentPrice, paidPerAccount);
    return paidPerAccount;
}

// Ambil 1 baris hold (escrow) berdasarkan id
function getHoldById(holdId) {
    try { return db.prepare(`SELECT * FROM reward_holds WHERE id = ?`).get(Number(holdId)); } catch (e) { return null; }
}

// Ambil data akun gmail milik sebuah hold
function getHoldEmail(hold) {
    try { return db.prepare(`SELECT * FROM emails WHERE id = ?`).get(hold.email_id); } catch (e) { return null; }
}

// Cek masa garansi sebuah hold masih berjalan?
// 🛡️ [FIX GARANSI v3] TIDAK lagi menganggap expired kalau hold_until kosong/format rusak.
// Fallback: hitung dari created_at + GARANSI_HOLD_MINUTES. Kalau dua-duanya tidak bisa
// diparse -> return false (JANGAN blokir klaim; biarkan admin yang memutuskan).
// Dulu: hold_until NULL/rusak langsung dianggap "masa garansi sudah berakhir" padahal belum 60 menit.
function isHoldExpired(hold) {
    if (!hold) return true;
    let untilMs = NaN;
    try {
        if (hold.hold_until) {
            const t = new Date(hold.hold_until).getTime();
            if (!isNaN(t)) untilMs = t;
        }
    } catch (e) {}
    if (isNaN(untilMs)) {
        try {
            const created = safeParseDate(hold.created_at);
            if (!isNaN(created.getTime())) untilMs = created.getTime() + getGaransiMinutes() * 60 * 1000;
        } catch (e) {}
    }
    if (isNaN(untilMs)) return false;
    return untilMs < Date.now();
}

// 🛡️ [FIX GARANSI v3] Perbaiki baris reward_holds lama yang hold_until-nya kosong,
// supaya tombol "Minta Garansi" tidak salah bilang "masa garansi sudah berakhir".
function repairRewardHolds() {
    try {
        const rows = db.prepare(`SELECT id, created_at, hold_until FROM reward_holds WHERE hold_until IS NULL OR hold_until = ''`).all();
        let fixed = 0;
        for (const r of rows) {
            let baseMs = Date.now();
            try {
                const created = safeParseDate(r.created_at);
                if (!isNaN(created.getTime())) baseMs = created.getTime();
            } catch (e) {}
            const untilIso = new Date(baseMs + getGaransiMinutes() * 60 * 1000).toISOString();
            db.prepare(`UPDATE reward_holds SET hold_until = ? WHERE id = ?`).run(untilIso, r.id);
            fixed++;
        }
        if (fixed > 0) console.log(`🛡️ [GARANSI FIX] ${fixed} baris reward_holds diperbaiki (hold_until kosong -> diisi otomatis)`);
        return fixed;
    } catch (e) { return 0; }
}

// Label status hold utk struk per akun
function holdStatusLabel(hold) {
    if (!hold) return '';
    switch (hold.status) {
        case 'holding': return '🛡️ Garansi Aktif';
        case 'claimed': return '⏳ Klaim Diproses Admin';
        case 'release_requested': return '✅ Done — Reward Diproses';
        case 'cancel_requested': return '💸 Garansi Dikabulkan — Refund Diproses';
        case 'released': return '✅ Garansi Selesai (Cair)';
        case 'cancelled': return '💸 Garansi Dikabulkan (Refund)';
        default: return '';
    }
}

// ======================================================
// 📢 [NOTIF REFUND] Notifikasi otomatis ke pembeli saat refund masuk saldo
// ======================================================
// Dipakai oleh 2 sumber:
//   1) Approval refund dari bot toko ini (handler grw_apr_*)
//   2) Approval refund dari bot utama gmail.js (lewat hook __garansiEditReceipt mode 'cancelled')
// Dilengkapi DEDUP (refundNotifSent): 1 hold / 1 purchase hanya dinotifikasi SEKALI,
// walau fungsi dipanggil berkali-kali dari dua sumber -> tidak ada pesan dobel.
const refundNotifSent = new Set();

async function notifyRefundToUser(purchase, refundAmount, opts = {}) {
    try {
        if (!purchase || !purchase.buyer_id) return false;
        const amount = Number(refundAmount) || 0;
        if (amount <= 0) return false;

        // 🔁 Dedup: kunci per hold (h<id>) utk refund per akun, per purchase (p<id>) utk refund penuh
        const key = opts.dedupKey || `p${purchase.id}`;
        if (refundNotifSent.has(key)) return false;
        refundNotifSent.add(key);

        const perAccount = !!opts.perAccount;
        const saldoNow = getUserSaldo(purchase.buyer_id);

        // 🕒 Waktu dalam WIB (fallback ke UTC kalau timezone tidak tersedia di server)
        let nowStr;
        try {
            nowStr = new Date().toLocaleString('id-ID', {
                timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
                hour: '2-digit', minute: '2-digit', hour12: false
            }) + ' WIB';
        } catch (e) {
            nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16) + ' UTC';
        }

        let text =
            `${SEPARATOR_BOLD}\n💸 <b>REFUND MASUK KE SALDO KAMU!</b>\n${SEPARATOR_BOLD}\n\n` +
            `🛡️ Klaim garansi order <b>#${purchase.id} DIKABULKAN ADMIN</b> ✅\n` +
            (perAccount && opts.email ? `📧 Akun: <code>${escapeHtml(opts.email)}</code>\n` : '') +
            (perAccount
                ? `📦 Jenis: Refund <b>1 akun</b> (akun lain dalam order tetap aman)\n`
                : `📦 Jenis: Refund <b>seluruh order</b>\n`) +
            `💰 Jumlah refund: <b>+${formatRupiah(amount)}</b>\n` +
            `💎 Saldo kamu sekarang: <b>${formatRupiah(saldoNow)}</b>\n` +
            `🕒 Waktu: ${escapeHtml(nowStr)}\n\n` +
            `🛒 Saldo bisa langsung dipakai beli lagi:\n` +
            `└ Klik 🛒 Beli Gmail -> pilih jumlah -> 💎 Bayar pakai Saldo\n\n` +
            `🙏 Mohon maaf atas ketidaknyamanannya ya!\n${SEPARATOR_BOLD}`;

        const sent = await bot.telegram.sendMessage(purchase.buyer_id, text, { parse_mode: 'HTML' }).catch(() => null);
        if (sent) {
            console.log(`📢 [NOTIF REFUND] Terkirim ke user ${purchase.buyer_id}: refund ${amount} (order #${purchase.id}, key=${key})`);
        } else {
            // ⚠️ Gagal kirim (user belum /start, memblokir bot, dll) -> beri tahu admin agar bisa kabari manual
            console.log(`⚠️ [NOTIF REFUND] GAGAL kirim ke user ${purchase.buyer_id} (order #${purchase.id}, key=${key})`);
            try {
                await bot.telegram.sendMessage(ADMIN_ID,
                    `⚠️ <b>NOTIF REFUND GAGAL TERKIRIM</b>\n\n` +
                    `👤 User: <code>${purchase.buyer_id}</code>\n` +
                    `🆔 Order: #${purchase.id}\n` +
                    `💰 Refund: <b>${formatRupiah(amount)}</b> (SUDAH masuk saldo user)\n\n` +
                    `Pesan notifikasi tidak bisa dikirim ke user\n` +
                    `(kemungkinan user belum /start bot ini atau memblokir bot).\n` +
                    `👉 Kabari manual user tersebut lewat chat admin ya.`,
                    { parse_mode: 'HTML' }
                ).catch(() => {});
            } catch (e) {}
        }
        return !!sent;
    } catch (e) {
        console.error('📢 [NOTIF REFUND] error:', e.message);
        return false;
    }
}

// ======================================================
// ⏰ [NOTIF GARANSI BERAKHIR] DM ke pembeli saat masa garansi order berakhir
// ======================================================
// Dipanggil dari __editGaransiReceipt mode 'released'/'released_auto' (dipicu bot utama
// gmail.js setelah reward worker dicairkan). HANYA utk garansi yang berakhir TANPA klaim:
//   - pembeli klik Done       -> done_at terisi   -> TIDAK dinotifikasi (dia sendiri yang klik)
//   - klaim garansi diproses  -> claim_text terisi -> TIDAK dinotifikasi (bukan kasus lewat waktu)
//   - lewat waktu tanpa aksi  -> keduanya kosong   -> DM "MASA GARANSI BERAKHIR"
// Supaya pembeli TAHU garansinya sudah habis & struknya final (tidak bisa klaim lagi).
// Tanpa warning admin saat gagal kirim (pesan informatif; status struk tetap terlihat
// oleh pembeli lewat tombol struk yang berubah jadi "Masa Garansi Berakhir").
const garansiEndNotifSent = new Set();

async function notifyGaransiEndedToUser(purchase, email, dedupKey = null) {
    try {
        if (!purchase || !purchase.buyer_id) return false;

        // 🔁 Dedup: 1 hold / 1 purchase hanya dinotifikasi SEKALI
        const key = dedupKey || `p${purchase.id}`;
        if (garansiEndNotifSent.has(key)) return false;
        garansiEndNotifSent.add(key);

        const mnt = getGaransiMinutes(); // 🛡️ [GARANSI DINAMIS] durasi sesuai setting admin

        // 🕒 Waktu dalam WIB (fallback ke UTC kalau timezone tidak tersedia di server)
        let nowStr;
        try {
            nowStr = new Date().toLocaleString('id-ID', {
                timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
                hour: '2-digit', minute: '2-digit', hour12: false
            }) + ' WIB';
        } catch (e) {
            nowStr = new Date().toISOString().replace('T', ' ').substring(0, 16) + ' UTC';
        }

        const text =
            `${SEPARATOR_BOLD}\n⏰ <b>MASA GARANSI BERAKHIR</b>\n${SEPARATOR_BOLD}\n\n` +
            `🧾 Order <b>#${purchase.id}</b> sudah melewati masa garansi <b>${mnt} menit</b> tanpa klaim.\n` +
            (email ? `📧 Akun: <code>${escapeHtml(email)}</code>\n` : '') +
            `✅ Transaksi <b>SELESAI</b> — akun tidak bisa diklaim garansi lagi.\n` +
            `🕒 Waktu: ${escapeHtml(nowStr)}\n\n` +
            `🙏 Terima kasih sudah berbelanja! Butuh akun lagi?\n` +
            `└ Klik 🛒 Beli Gmail -> pilih jumlah -> bayar\n${SEPARATOR_BOLD}`;

        const sent = await bot.telegram.sendMessage(purchase.buyer_id, text, { parse_mode: 'HTML' }).catch(() => null);
        if (sent) {
            console.log(`⏰ [NOTIF GARANSI] Terkirim ke user ${purchase.buyer_id}: garansi berakhir (order #${purchase.id}, key=${key})`);
        } else {
            console.log(`⚠️ [NOTIF GARANSI] GAGAL kirim ke user ${purchase.buyer_id} (order #${purchase.id}, key=${key})`);
        }
        return !!sent;
    } catch (e) {
        console.error('⏰ [NOTIF GARANSI] error:', e.message);
        return false;
    }
}

// Update tombol receipt garansi (dipanggil handler lokal & hook dari bot utama)
// 🛡️ [GARANSI v2 SATU-SATU] holdRef bisa:
//   - objek hold  { id, purchase_id }  -> edit struk PER AKUN (key "purchaseId_holdId")
//   - angka purchaseId                -> edit struk lama (kompatibel receipt lama)
async function __editGaransiReceipt(holdRef, mode, extraNote = '') {
    try {
        // 📢 [NOTIF REFUND] mode 'cancelled' = refund garansi DIKABULKAN.
        // Dipanggil dari bot toko (pembeli sudah dinotifikasi dulu -> dedup melompat)
        // ATAU dari bot utama gmail.js saat admin menyetujui klaim dari sana
        // -> tanpa ini, pembeli tidak akan pernah tahu refundnya sudah masuk saldo.
        if (mode === 'cancelled') {
            try {
                if (holdRef && typeof holdRef === 'object') {
                    // Refund PER AKUN (satu-satu)
                    const hold = getHoldById(holdRef.id);
                    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(holdRef.purchase_id));
                    if (purchase && hold && ['cancel_requested', 'cancelled'].includes(hold.status)) {
                        const em = getHoldEmail(hold);
                        await notifyRefundToUser(purchase, getPerAccountRefund(purchase),
                            { perAccount: true, email: em ? em.email : null, dedupKey: `h${hold.id}` });
                    }
                } else {
                    // Refund dari referensi purchaseId (struk lama / bot utama gaya lama)
                    const purchaseId = Number(holdRef);
                    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
                    if (purchase) {
                        const holds = getPurchaseHolds(purchaseId) || [];
                        const refundHolds = holds.filter(h => ['cancel_requested', 'cancelled'].includes(h.status));
                        if (holds.length > 0 && refundHolds.length === holds.length) {
                            // Semua akun order ini di-refund -> notif refund PENUH sekali
                            await notifyRefundToUser(purchase, Number(purchase.amount) || 0, { dedupKey: `p${purchase.id}` });
                        } else {
                            // Sebagian akun di-refund -> notif per akun yang belum pernah dinotifikasi
                            for (const h of refundHolds) {
                                const em = getHoldEmail(h);
                                await notifyRefundToUser(purchase, getPerAccountRefund(purchase),
                                    { perAccount: true, email: em ? em.email : null, dedupKey: `h${h.id}` });
                            }
                        }
                    }
                }
            } catch (e) { console.error('📢 [NOTIF REFUND] hook error:', e.message); }
        }
        // ⏰ [NOTIF GARANSI BERAKHIR] mode 'released'/'released_auto' = garansi selesai
        // (dipanggil bot utama gmail.js setelah reward worker dicairkan). Pembeli belum
        // tentu sadar masa garansinya sudah lewat -> DM supaya tahu struknya sudah final.
        // Hanya utk garansi berakhir TANPA klaim: done_at = pembeli klik Done sendiri,
        // claim_text = klaimnya sudah diproses admin (bukan kasus "lewat waktu").
        if (mode === 'released' || mode === 'released_auto') {
            try {
                if (holdRef && typeof holdRef === 'object') {
                    const hold = getHoldById(holdRef.id);
                    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(holdRef.purchase_id));
                    if (purchase && hold && ['released', 'release_requested'].includes(hold.status)
                        && !hold.done_at && !hold.claim_text) {
                        const em = getHoldEmail(hold);
                        await notifyGaransiEndedToUser(purchase, em ? em.email : null, `h${hold.id}`);
                    }
                }
            } catch (e) { console.error('⏰ [NOTIF GARANSI] hook error:', e.message); }
        }
        let rc = null;
        if (holdRef && typeof holdRef === 'object') {
            rc = garansiReceipts.get(`${holdRef.purchase_id}_${holdRef.id}`);
            if (!rc) rc = garansiReceipts.get(Number(holdRef.purchase_id)) || null; // fallback struk lama
        } else {
            rc = garansiReceipts.get(Number(holdRef));
        }
        if (!rc) return;
        let kb;
        if (mode === 'claimed') {
            kb = Markup.inlineKeyboard([[Markup.button.callback('⏳ Klaim Garansi Diproses Admin', 'grw_noop')]]);
        } else if (mode === 'released_done') {
            kb = Markup.inlineKeyboard([[Markup.button.callback('✅ Done — Garansi Selesai, Terima Kasih', 'grw_noop')]]);
        } else if (mode === 'released_auto' || mode === 'released') {
            kb = Markup.inlineKeyboard([[Markup.button.callback('🛡️ Masa Garansi Berakhir (Tanpa Klaim)', 'grw_noop')]]);
        } else if (mode === 'released_reject') {
            kb = Markup.inlineKeyboard([[Markup.button.callback('❌ Klaim Garansi Ditolak Admin', 'grw_noop')]]);
        } else if (mode === 'cancelled') {
            kb = Markup.inlineKeyboard([[Markup.button.callback(`🛡️ Garansi Disetujui — Refund Masuk Saldo${extraNote ? ' (' + extraNote + ')' : ''}`, 'grw_noop')]]);
        } else {
            return;
        }
        await bot.telegram.editMessageReplyMarkup(rc.chatId, rc.messageId, kb).catch(() => {});
    } catch (e) {}
}
// Hook lintas-bot: bot utama (gmail.js) memanggil ini saat hold selesai (auto release / cancel)
// 🛡️ [v2 SATU-SATU] kirim OBJEK HOLD agar struk per akun yang diedit
global.__garansiEditReceipt = (holdRef, mode) => __editGaransiReceipt(holdRef, mode);

function getGmailPrice() {
    const row = db.prepare(`SELECT value FROM bot_settings WHERE key = 'gmail_price'`).get();
    if (!row) return SELL_PRICE;
    const val = Number(row.value);
    return isNaN(val) || val < 0 ? SELL_PRICE : val;
}

function setGmailPrice(newPrice) {
    const price = Math.max(0, Math.floor(Number(newPrice) || 0));
    db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('gmail_price', ?, datetime('now'))`).run(String(price));
    return price;
}

function calculateDiscount(qty, pricePerUnit) {
    const subtotal = qty * pricePerUnit;
    if (qty >= DISCOUNT_THRESHOLD) {
        const discountAmount = Math.floor(subtotal * (DISCOUNT_PERCENT / 100));
        return { subtotal, discountAmount, total: subtotal - discountAmount, applied: true };
    }
    return { subtotal, discountAmount: 0, total: subtotal, applied: false };
}

const channelCache = new Map(); 

async function isMemberChannel(userId) {
    if (!JOIN_CHANNEL_ENABLED || !JOIN_CHANNEL_ID) return true;
    
    if (userId === ADMIN_ID) return true;
    const now = Date.now();
    const cached = channelCache.get(userId);
    if (cached && now - cached.timestamp < 60000) return cached.status;
    try {
        const member = await bot.telegram.getChatMember(JOIN_CHANNEL_ID, userId);
        const status = ['creator', 'administrator', 'member'].includes(member.status);
        channelCache.set(userId, { status, timestamp: now });
        return status;
    } catch (e) { return true; }
}
async function sendJoinWarning(ctx) {
    const text =
        `🔒 <b>AKSES DITOLAK</b>\n\n` +
        `Hai <b>${escapeHtml(ctx.from.first_name)}</b>!\n` +
        `Sebelum menggunakan bot ini, kamu wajib join ke channel resmi kami terlebih dahulu.\n\n` +
        `📢 <b>Channel:</b> ${JOIN_CHANNEL_URL || 'Tidak tersedia'}\n\n` +
        `👉 Setelah join, klik tombol <b>"✅ Saya Sudah Join"</b> di bawah untuk lanjut.`;
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...getJoinKeyboard() });
}

// ======================================================
// ⚡ [TUNING] CACHE FILE_ID BANNER — ANTI UPLOAD-ULANG FOTO
// ======================================================
// Dulu: SETIAP klik menu = file banner di-upload ULANG dari disk ke Telegram
// (100-500KB per klik!) = lambat, boros kuota, gampang kena flood-limit.
// Sekarang: setelah kirim pertama, file_id-nya disimpan & dipakai ulang
// (kirim via file_id = INSTAN, tanpa upload). Cache otomatis dibuang saat
// banner di-upload ulang/dihapus/di-restore (via __bannerPathCacheClear).
// ======================================================
const __photoFidCache = new Map(); // 'buyer::<type>' -> { fid, ts }
const __BUYER_FID_TTL = 24 * 60 * 60 * 1000;
function __buyerCaptureFid(sent, cacheKey) {
    try {
        if (!sent || !cacheKey) return;
        const ph = (sent.photo && Array.isArray(sent.photo)) ? sent.photo[sent.photo.length - 1] : null;
        if (ph && ph.file_id) __photoFidCache.set(String(cacheKey), { fid: ph.file_id, ts: Date.now() });
    } catch (e) {}
}
function __buyerCachedFid(cacheKey) {
    try {
        const hit = __photoFidCache.get(String(cacheKey));
        if (!hit) return null;
        if (Date.now() - hit.ts > __BUYER_FID_TTL) { __photoFidCache.delete(String(cacheKey)); return null; }
        return hit.fid;
    } catch (e) { return null; }
}
async function __buyerSendPhotoSmart(chatId, bannerType, bannerPath, caption, extra = {}) {
    const sendOpts = { caption, parse_mode: 'HTML', ...extra };
    const __ck = 'buyer::' + (bannerType || 'main');
    const __fid = __buyerCachedFid(__ck);
    if (__fid) {
        try { return await bot.telegram.sendPhoto(chatId, __fid, sendOpts); }
        catch (e) { __photoFidCache.delete(__ck); }
    }
    const src = bannerPath ? { source: bannerPath } : DEFAULT_BANNER_URL;
    const sent = await bot.telegram.sendPhoto(chatId, src, sendOpts);
    __buyerCaptureFid(sent, __ck);
    return sent;
}

async function smartSendPhoto(ctx, text, extra = {}, options = {}) {
    const userId = ctx.from.id;
    const skipDelete = options.skipDelete === true;
    const bannerType = options.bannerType || 'main';

    // ⚡ [TUNING] kedua hapus pesan lama dijalankan BERSAMAAN & paralel dengan
    //    kirim menu baru (dulu: 2x await berurutan = klik terasa lambat)
    const __del1 = (!skipDelete && ctx.message) ? ctx.deleteMessage().catch(() => {}) : null;
    let targetId = null;
    if (!skipDelete) {
        if (ctx.callbackQuery?.message?.message_id) {
            targetId = ctx.callbackQuery.message.message_id;
        } else if (userActiveMsg.get(userId)) {
            targetId = userActiveMsg.get(userId);
        }
    }
    if (targetId) userActiveMsg.delete(userId);
    const __del2 = targetId ? bot.telegram.deleteMessage(userId, targetId).catch(() => {}) : null;

    const bannerPath = getBannerPath(bannerType);
    const finalText = text;
    
    try {
        // ⚡ kirim via file_id cache (instan); fallback ke upload dari disk/URL
        const sent = await __buyerSendPhotoSmart(userId, bannerType, bannerPath, finalText, extra);
        userActiveMsg.set(userId, sent.message_id);
    } catch (e) {
        const sent = await ctx.reply(finalText, { parse_mode: 'HTML', ...extra });
        userActiveMsg.set(userId, sent.message_id);
    }
    await Promise.all([__del1, __del2].filter(Boolean)).catch(() => {});
}

async function sendChannelBannerMessage(chatId, text, bannerType = 'main', extra = {}) {
    const bannerPath = getBannerPath(bannerType);
    try {
        // ⚡ file_id cache: notif channel berulang tanpa upload ulang
        return await __buyerSendPhotoSmart(chatId, bannerType, bannerPath, text, extra);
    } catch (e) {
        return await bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML', ...extra });
    }
}

async function sendBannerToUser(chatId, text, bannerType = 'main', extra = {}) {
    const bannerPath = getBannerPath(bannerType);
    try {
        // ⚡ file_id cache: broadcast ke banyak user = upload 1x, sisanya instan
        return await __buyerSendPhotoSmart(chatId, bannerType, bannerPath, text, extra);
    } catch (e) {
        return await bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML', ...extra });
    }
}

async function handleMenuAccess(ctx) {
    const userId = ctx.from.id;
    const pendingTrx = getAnyPendingPurchase(userId);
    if (pendingTrx) {
        const cancelKb = Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batalkan Transaksi', `cancel_trx_${pendingTrx.data.id}`)],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ]);
        const text =
            `⚠️ <b>KAMU MASIH PUNYA TRANSAKSI PENDING!</b>\n\n` +
            `💳 <b>Pembayaran QRIS kamu masih aktif</b>.\n` +
            `🙏 <b>Silakan Selesaikan pembayaran</b>\n` +
            `✨ <b>QRIS di atas tetap bisa kamu scan untuk membayar.</b>`;
        const sent = await ctx.reply(text, { parse_mode: 'HTML', ...cancelKb });
        userActiveMsg.set(userId, sent.message_id);
        return false; 
    }
    return true; 
}

function buildMainMenuText(ctx) {
    const stock = getAvailableStock();
    const currentGmailPrice = getGmailPrice();
    const userSaldo = getUserSaldo(ctx.from.id);
    // 📊 [STAT TOKO] Total akun Gmail yang sudah TERJUAL (pembayaran lunas)
    function getTotalGmailSold() {
        try { const r = db.prepare(`SELECT COALESCE(SUM(quantity),0) AS t FROM gmail_purchases WHERE status = 'paid'`).get(); return r ? (r.t || 0) : 0; } catch (e) { return 0; }
    }
    const soldLine = getUserLang(ctx.from.id) === 'en'
        ? `📊 <b>Total Gmail Sold:</b> ${getTotalGmailSold()} accounts\n`
        : `📊 <b>Total Gmail Terjual:</b> ${getTotalGmailSold()} akun\n`;
    
    const uptimeMs = Date.now() - BOT_START_TIME;
    const seconds = Math.floor(uptimeMs / 1000);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    
    let uptimeText = '';
    if (days > 0) uptimeText += `${days} hari, `;
    if (hours > 0) uptimeText += `${hours} jam, `;
    if (minutes > 0) uptimeText += `${minutes} menit, `;
    uptimeText += `${secs} detik`;
    
    const startTime = new Date(BOT_START_TIME).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const currentTime = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const memoryUsage = process.memoryUsage();
    const ramMB = (memoryUsage.rss / 1024 / 1024).toFixed(2);
       
    
    return (
    `🚀 <b>BeliGmailBot - Toko Gmail #1</b>\n\n` +
    `👤 <b>Selamat datang, ${escapeHtml(ctx.from.first_name)}</b>!\n` +
    `⚡ <b>Gmail siap pakai — beli langsung!</b>\n` +
    `📦 <b>Stok ready, proses otomatis 24 jam</b>\n\n` +
    `💰 <b>Harga Terbaik: ${formatRupiah(currentGmailPrice)}</b>/akun\n` +
    `📦 <b>Stok Melayang:</b> ${stock} akun tersedia\n` +
    `💎 <b>Saldo Kamu:</b> ${formatRupiah(userSaldo)}\n` +
    `${soldLine}\n` +
    `🎉 <b>JANGAN LEWATKAN PROMO INI!</b>\n` +
    `💥 Beli ${DISCOUNT_THRESHOLD} Gmail ke atas → Diskon ${DISCOUNT_PERCENT}%!\n` +
    `🤝 Ajak teman → dapat <b>${formatRupiah(REFERRAL_BONUS)}</b>\n\n` +
    `💸 Bayar pakai <b>QRIS</b> atau <b>Saldo</b>\n`+
    `⚡ Auto-Process 24 Jam Non-Stop!\n` +
    `🤖 <b>Versi Bot saat ini:</b> <code>${escBotVersion()}</code>\n` +
    `👇 Gas beli sekarang, pilih menu di bawah:`
);
}


   //     `${SEPARATOR_BOLD}\n` +
//        `📧 <b>Produk:</b> Gmail Siap Pakai\n` +
//        `💰 <b>Harga:</b> ${formatRupiah(currentGmailPrice)}/akun\n` +
//        `📦 <b>Stok Tersedia:</b> ${stock} akun\n` +
//        `💎 <b>Saldo Kamu:</b> ${formatRupiah(userSaldo)}\n` +
//        `💳 <b>Bayar:</b> QRIS / Saldo\n` +
   //     `${SEPARATOR_BOLD}\n` +
   //     `🟢 <b>Status:</b> ONLINE ✅\n` +
   //     `⏱️ <b>Uptime:</b> ${uptimeText}\n` +
   //     `🚀 <b>Start:</b> <code>${startTime}</code>\n` +
   //    `🕒 <b>Now:</b> <code>${currentTime}</code>\n` +
  //      `💾 <b>RAM Usage:</b> <code>${ramMB} MB</code>\n` +
  //      `${SEPARATOR_BOLD}\n` +


async function showMainMenu(ctx, options = {}) {
    clearUserState(ctx.from.id);
    const text = buildMainMenuText(ctx);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...getMainKeyboard(ctx.from.id) }, options);
}

async function showAdminPanel(ctx) {
    let stock = getAvailableStock();
    let totalUsers = db.prepare(`SELECT COUNT(*) as count FROM bot_users`).get().count;
    let currentGmailPrice = getGmailPrice();
    
    const bannerInfo = getBannerInfo();
    const totalBanners = Object.keys(bannerInfo).length;
    const activeBanners = Object.values(bannerInfo).filter(b => b.exists).length;

    // [v7.3 FIX] UI Backup/Restore/Set Auto Backup DIHAPUS dari Panel Admin bot buyer
    // (permintaan user). Auto backup BACKGROUND bot toko tetap berjalan sebagai
    // safety net; database.db buyer SUDAH ikut terbackup oleh GLOBAL BACKUP di
    // panel ADMIN BOT UTAMA (bot utama). Handler backup/restore lama dibiarkan
    // sebagai dead code (tidak bisa diakses tanpa tombol) - tanpa dampak.

    const joinChannelStatus = JOIN_CHANNEL_ENABLED ? 'ON ✅' : 'OFF ❌';
    const joinChannelIdText = JOIN_CHANNEL_ID ? `<code>${JOIN_CHANNEL_ID}</code>` : '<i>Belum diset</i>';
    
    const notifChannelStatus = NOTIF_CHANNEL_ENABLED ? 'ON ✅' : 'OFF ❌';
    const notifChannelIdText = NOTIF_CHANNEL_ID ? `<code>${NOTIF_CHANNEL_ID}</code>` : '<i>Belum diset</i>';

    const text = 
        `🛠️ <b>PANEL ADMIN</b>\n\n` +
        `👋 Halo, <b>${escapeHtml(ctx.from.first_name)}</b>!\n\n` +
        `🤖 <b>Versi Bot saat ini:</b> <code>${escBotVersion()}</code>\n\n` +
        `📊 <b>INFO SISTEM:</b>\n` +
        `├ 📦 Stok Gmail: <b>${stock} akun</b>\n` +
        `├ 💰 Harga Jual Gmail: <b>${formatRupiah(currentGmailPrice)}</b>\n` +
        `├ 🛡️ Waktu Garansi: <b>${getGaransiMinutes()} menit</b>\n` +
        `├ 👥 Total Pengguna Bot: <b>${totalUsers} orang</b>\n` +
        `├ 🖼️ Banner Aktif: <b>${activeBanners}/${totalBanners} jenis</b>\n` +
        `├ 🚀 Mode Transaksi Admin: <b>Tanpa QRIS (Gratis)</b>\n` +
        `├ 📢 Wajib Join: <b>${joinChannelStatus}</b> (${joinChannelIdText})\n` +
        `└ 📢 Notif Channel: <b>${notifChannelStatus}</b> (${notifChannelIdText})\n\n` +
        `💡 Pilih menu manajemen di bawah:`;

    const adminMenuButtons = [
        [Markup.button.callback('📧 Set Harga Gmail', 'admin_gmail_price_prompt')],
        [Markup.button.callback('⚙️ Edit Seting-Buyer.js', 'sb_menu')], // [v9.22] panel edit config file bot buyer ini sendiri (seting-buyer.js / seting-buyer.json instance) — pola sama dengan panel di bot utama
        [Markup.button.callback('🔵 Set API QRIS (APIQris)', 'aq_admin')],
        [Markup.button.callback('💳 Status API QRIS', 'aq_saldo')],
        [Markup.button.callback('🟢 Set QRIS Manual (Topup Manual)', 'mq_admin')],
        [Markup.button.callback(`🛡️ Waktu Garansi: ${getGaransiMinutes()} menit`, 'admin_set_garansi')],
        [Markup.button.callback('🖼️ Kelola Banner (Multi)', 'admin_banner_menu')],
        // [v7.3 FIX] Baris "📦 Backup bak / 📥 Restore bak" & "⏱️ Set Auto Backup / ⏰ Backup ON-OFF"
        // DIHAPUS (permintaan user) - backup & restore bot toko kini lewat GLOBAL BACKUP
        // di panel ADMIN BOT UTAMA (bot utama).
        [Markup.button.callback(`📢 Wajib Join: ${joinChannelStatus}`, 'admin_toggle_join_channel'),
         Markup.button.callback(`✏️ Set ID Join`, 'admin_set_join_channel_prompt')],
        [Markup.button.callback(`📢 Notif Channel: ${notifChannelStatus}`, 'admin_toggle_notif_channel'),
         Markup.button.callback(`✏️ Set ID Notif`, 'admin_set_notif_channel_prompt')]
    ];

    if (JOIN_CHANNEL_ID) {
        adminMenuButtons.push([Markup.button.callback(`🗑️ Hapus ID Join Channel`, 'admin_del_join_channel_confirm')]);
    }
    if (NOTIF_CHANNEL_ID) {
        adminMenuButtons.push([Markup.button.callback(`🗑️ Hapus ID Notif Channel`, 'admin_del_notif_channel_confirm')]);
    }

    adminMenuButtons.push(
        [Markup.button.callback('📢 Broadcast Pesan', 'admin_broadcast_prompt')],
        [Markup.button.callback(`🤖 Auto Broadcast: ${AUTO_BROADCAST_ENABLED ? 'ON' : 'OFF'} (${AUTO_BROADCAST_INTERVAL_MINUTES}m)`, 'admin_autobc')],
        [Markup.button.callback('🎁 List Ajak Teman', 'admin_list_referral')],
        [Markup.button.callback('🏠 Kembali ke Menu Utama', 'send_main_menu')]
    );

    const adminMenuKeyboard = Markup.inlineKeyboard(adminMenuButtons);

    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...adminMenuKeyboard });
}

// ======================================================
// ✨ CARA BELI
// ======================================================
async function showCaraBeli(ctx) {
    const stock = getAvailableStock();
    const currentGmailPrice = getGmailPrice();
    
    const contohSubtotal = currentGmailPrice * DISCOUNT_THRESHOLD;
    const contohDiskon = Math.floor(contohSubtotal * (DISCOUNT_PERCENT / 100));
    const contohTotal = contohSubtotal - contohDiskon;

    const text =
        `ℹ️ <b>TUTORIAL PEMBELIAN GMAIL</b>\n` +
        `${SEPARATOR_LINE}\n` +
        `📧 <b>CARA BELI GMAIL:</b>\n` +
        `1️⃣ Klik <b>🛒 Beli Gmail</b>\n` +
        `2️⃣ Pilih jumlah: <b>Klik tombol Beli 1-6</b>\n` +
        `3️⃣ Pilih Pembayaran (QRIS / Saldo jika cukup)\n` +
        `4️⃣ Gmail dikirim <b>OTOMATIS</b> ✅\n` +
        `${SEPARATOR_LINE}\n` +
        `🎉 <b>PROMO DISKON ${DISCOUNT_PERCENT}%</b>\n` +
        `• Beli <b>${DISCOUNT_THRESHOLD} Gmail ke atas</b> → dapat diskon ${DISCOUNT_PERCENT}%!\n` +
        `• Contoh: ${DISCOUNT_THRESHOLD} Gmail × ${formatRupiah(currentGmailPrice)} = ${formatRupiah(contohSubtotal)}\n` +
        `• Diskon ${DISCOUNT_PERCENT}% = <b>-${formatRupiah(contohDiskon)}</b>\n` +
        `• Total Bayar = <b>${formatRupiah(contohTotal)}</b>\n` +
        `${SEPARATOR_LINE}\n` +
        `🎁 <b>FITUR AJAK TEMAN:</b>\n` +
        `• Ajak teman pakai link referral\n` +
        `• <b>SETIAP KALI</b> teman beli Gmail → dapat <b>${formatRupiah(REFERRAL_BONUS)}</b>!\n\n` +
        `⚠️ <b>KETENTUAN:</b>\n` +
        `• Batas waktu bayar: <b>${QR_EXPIRY_MINUTES} menit</b>\n` +
        `• Pembayaran: <b>QRIS APIQris / Saldo</b>\n` +
        `• 💎 Saldo bisa diisi lewat tombol <b>Topup Saldo</b> di menu Saldo\n` +
        `• Stok Gmail saat ini: <b>${stock} akun</b>\n` +
        `${SEPARATOR_LINE}\n` +
        `👇 <b>Klik 🛒 Beli Gmail untuk mulai!</b>`;

    const inlineKb = Markup.inlineKeyboard([
        [Markup.button.callback('🛒 Beli Gmail Sekarang', 'trigger_buy_gmail')],
        [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
    ]);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...inlineKb });
}

// ======================================================
// 📜 RIWAYAT PEMBELIAN (5 AKUN PER HALAMAN - PER GMAIL)
// ======================================================
function generateHistoryText(userId, firstName, page = 1) {
    const gRows = db.prepare(`SELECT *, 'gmail' as type FROM gmail_purchases WHERE buyer_id = ? ORDER BY id DESC`).all(userId);
    
    // ⚡ [TUNING ANTI-LELAG RIWAYAT] SEMUA email diambil dengan 1 query BATCH
    //    (dulu: 1 query PER order yang sudah dibayar = N+1 query sinkron di
    //    SETIAP klik "📜 Riwayat" — makin banyak order makin berat semua user).
    const __needIds = [];
    const __seenIds = new Set();
    for (const __r of gRows) {
        if (__r.status === 'paid' || __r.status === 'success') {
            let __ids = [];
            try { __ids = JSON.parse(__r.email_ids || `[${__r.email_id}]`); } catch (e) { __ids = [__r.email_id]; }
            for (const __id of __ids) {
                if (__id && !__seenIds.has(__id)) { __seenIds.add(__id); __needIds.push(__id); }
            }
        }
    }
    const __emailById = new Map();
    if (__needIds.length > 0) {
        for (let __i = 0; __i < __needIds.length; __i += 500) {
            const __chunk = __needIds.slice(__i, __i + 500);
            const __ph = __chunk.map(() => '?').join(',');
            try {
                for (const __e of db.prepare(`SELECT id, first_name, last_name, email, password, birth_year FROM emails WHERE id IN (${__ph})`).all(...__chunk)) {
                    __emailById.set(__e.id, __e);
                }
            } catch (e) {}
        }
    }
    
    let allItems = [];
    
    gRows.forEach(r => {
        const time = safeParseDate(r.created_at).getTime();
        const status = r.status;
        const amount = r.amount;
        const method = r.payment_method || 'qris';
        const qty = r.quantity || 1;
        
        if (status === 'paid' || status === 'success') {
            let emailIds = [];
            try { emailIds = JSON.parse(r.email_ids || `[${r.email_id}]`); } 
            catch (e) { emailIds = [r.email_id]; }
            
            const emails = emailIds.map(__id => __emailById.get(__id)).filter(Boolean);
            
            if (emails.length > 0) {
                emails.forEach((e, i) => {
                    allItems.push({
                        purchaseId: r.id,
                        time: time,
                        status: status,
                        amount: amount,
                        method: method,
                        qty: qty,
                        totalQty: emails.length,
                        itemIndex: i + 1,
                        email: e
                    });
                });
            } else {
                allItems.push({
                    purchaseId: r.id,
                    time: time,
                    status: status,
                    amount: amount,
                    method: method,
                    qty: qty,
                    totalQty: qty,
                    itemIndex: 0,
                    email: null
                });
            }
        } else {
            allItems.push({
                purchaseId: r.id,
                time: time,
                status: status,
                amount: amount,
                method: method,
                qty: qty,
                totalQty: qty,
                itemIndex: 0,
                email: null
            });
        }
    });
    
    allItems.sort((a, b) => b.time - a.time);

    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(allItems.length / pageSize));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * pageSize;
    const pageItems = allItems.slice(startIdx, startIdx + pageSize);
    // ⚡ [TUNING] log debug per-klik dihapus (console.log di hot path)

    if (allItems.length === 0) {
        return { 
            text: `📭 <b>Belum ada riwayat pembelian.</b>\n🛒 <b>Yuk mulai beli sekarang!</b>`, 
            keyboard: Markup.inlineKeyboard([
                [Markup.button.callback('🛒 Beli Gmail', 'trigger_buy_gmail')],
                [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
            ])
        };
    }

    let text = `📜 <b>RIWAYAT PEMBELIAN</b>\n👤 <code>${escapeHtml(firstName || 'User')}</code>\n`;
    text += `📊 Total: <b>${allItems.length} akun</b> | Hal ${currentPage}/${totalPages}\n`;
    text += `ℹ️ Riwayat otomatis terhapus setelah 10 hari\n`;
    text += `${SEPARATOR_LINE}\n`;
    
    const statusEmoji = (s) => {
        if (s === 'paid' || s === 'success') return '✅';
        if (s === 'pending' || s === 'pending_process') return '⏳';
        if (s === 'expired' || s === 'cancelled' || s === 'failed') return '❌';
        return '❔';
    };
    
    const methodText = (m) => {
        if (m === 'saldo') return '💎 Saldo';
        if (m === 'admin') return '🚀 Admin';
        return '📱 QRIS';
    };

    pageItems.forEach((item) => {
        const tgl = new Date(item.time).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        
        text += `${statusEmoji(item.status)} <b>#${item.purchaseId}</b> — ${formatRupiah(item.amount)}\n`;
        text += `📅 ${tgl}\n`;
        text += `📊 Status: <b>${item.status.toUpperCase()}</b>\n`;
        text += `💳 Metode: ${methodText(item.method)}\n`;
        
        if (item.email) {
            if (item.totalQty > 1) {
                text += `📦 Akun ${item.itemIndex}/${item.totalQty} dari transaksi ini\n`;
            }
            text += `\n   <b>📧 DETAIL AKUN GMAIL:</b>\n`;
            text += `   👤 Nama: <code>${escapeHtml(item.email.first_name)} ${escapeHtml(item.email.last_name || '')}</code>\n`;
            text += `   📧 Email: <code>${escapeHtml(item.email.email)}</code>\n`;
            text += `   🔑 Pass: <code>${escapeHtml(item.email.password)}</code>\n`;
            if (item.email.birth_year) {
                text += `   🎂 Tahun Lahir: <code>${escapeHtml(String(item.email.birth_year))}</code>\n`;
            }
        } else if (item.status === 'paid' || item.status === 'success') {
            // 🛡️ [GARANSI v1.1] Data akun tidak ada = gmail dihapus karena klaim garansi dikabulkan
            text += `🛡️ <i>Akun dihapus dari sistem (klaim garansi dikabulkan — dana sudah di-refund jadi saldo)</i>\n`;
        }
        
        text += `\n${SEPARATOR_LINE}\n`;
    });

    const buttons = [];
    
    if (totalPages > 1) {
        const navRow = [];
        if (currentPage > 1) {
            navRow.push(Markup.button.callback('⬅️ Prev', `riwayat_p_${currentPage - 1}`));
        }
        navRow.push(Markup.button.callback(`📄 ${currentPage}/${totalPages}`, 'noop'));
        if (currentPage < totalPages) {
            navRow.push(Markup.button.callback('Next ➡️', `riwayat_p_${currentPage + 1}`));
        }
        buttons.push(navRow);
        
        if (totalPages > 5) {
            const jumpRow = [];
            const startJump = Math.max(1, currentPage - 2);
            const endJump = Math.min(totalPages, startJump + 4);
            for (let p = startJump; p <= endJump; p++) {
                if (p === currentPage) {
                    jumpRow.push(Markup.button.callback(`◉ ${p}`, 'noop'));
                } else {
                    jumpRow.push(Markup.button.callback(`○ ${p}`, `riwayat_p_${p}`));
                }
            }
            buttons.push(jumpRow);
            
            const firstLastRow = [];
            if (currentPage > 3) {
                firstLastRow.push(Markup.button.callback('⏫ First', 'riwayat_p_1'));
            }
            if (currentPage < totalPages - 2) {
                firstLastRow.push(Markup.button.callback('⏭️ Last', `riwayat_p_${totalPages}`));
            }
            if (firstLastRow.length > 0) {
                buttons.push(firstLastRow);
            }
        }
    }
    
    buttons.push([Markup.button.callback('🛒 Beli Gmail Lagi', 'trigger_buy_gmail')]);
    buttons.push([Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]);
    
    return { 
        text, 
        keyboard: Markup.inlineKeyboard(buttons) 
    };
}

async function showRiwayat(ctx, page = 1) {
    const userId = ctx.from.id;
    const result = generateHistoryText(userId, ctx.from.first_name, page);
    
    const extra = { parse_mode: 'HTML' };
    if (result.keyboard && result.keyboard.reply_markup) {
        extra.reply_markup = result.keyboard.reply_markup;
    }
    
    await smartSendPhoto(ctx, result.text, extra);
}

// ======================================================
// 🎁 ADMIN: LIST REFERRAL
// ======================================================
function generateReferralListText(page = 1) {
    const pageSize = 8;

    const referrers = db.prepare(`
        SELECT 
            u.user_id, u.first_name, u.username, u.saldo,
            COUNT(DISTINCT r.user_id) as total_referrals,
            COALESCE((SELECT SUM(amount) FROM referral_history WHERE referrer_id = u.user_id AND type = 'referral_bonus'), 0) as total_earned
        FROM bot_users u
        LEFT JOIN bot_users r ON r.referred_by = u.user_id
        WHERE u.user_id IN (SELECT DISTINCT referred_by FROM bot_users WHERE referred_by IS NOT NULL)
        GROUP BY u.user_id
        ORDER BY total_referrals DESC, total_earned DESC
    `).all();

    const totalReferrers = referrers.length;
    const totalAllReferrals = db.prepare(`SELECT COUNT(*) as c FROM bot_users WHERE referred_by IS NOT NULL`).get().c;
    const totalAllBonus = db.prepare(`SELECT COALESCE(SUM(amount), 0) as t FROM referral_history WHERE type = 'referral_bonus'`).get().t;

    if (totalReferrers === 0) {
        return {
            text: `🎁 <b>LIST AJAK TEMAN (REFERRAL)</b>\n${SEPARATOR_BOLD}\n\n📭 <b>Belum ada data referral.</b>`,
            keyboard: Markup.inlineKeyboard([
                [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
            ])
        };
    }

    const totalPages = Math.max(1, Math.ceil(totalReferrers / pageSize));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * pageSize;
    const pageItems = referrers.slice(startIdx, startIdx + pageSize);

    let text = 
        `🎁 <b>LIST AJAK TEMAN (REFERRAL)</b>\n` +
        `${SEPARATOR_BOLD}\n\n` +
        `📊 <b>STATISTIK GLOBAL:</b>\n` +
        `├ 👥 Total Referrer: <b>${totalReferrers} orang</b>\n` +
        `├ 👤 Total Teman Diajak: <b>${totalAllReferrals} orang</b>\n` +
        `└ 💰 Total Bonus Dibagikan: <b>${formatRupiah(totalAllBonus)}</b>\n\n` +
        `📋 <b>DAFTAR REFERRER</b> (Hal ${currentPage}/${totalPages}):`;

    const buttons = [];
    pageItems.forEach((r) => {
        const rank = startIdx + pageItems.indexOf(r) + 1;
        const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
        const name = (r.first_name || 'Tanpa Nama').substring(0, 20);
        buttons.push([Markup.button.callback(
            `${medal} ${name} | 👥${r.total_referrals} | ${formatRupiah(r.total_earned)}`,
            `admin_refdetail_${r.user_id}`
        )]);
    });

    const navRow = [];
    if (currentPage > 1) navRow.push(Markup.button.callback('⬅️ Prev', `admin_reflist_p_${currentPage - 1}`));
    navRow.push(Markup.button.callback(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(Markup.button.callback('Next ➡️', `admin_reflist_p_${currentPage + 1}`));
    if (totalPages > 1) buttons.push(navRow);
    buttons.push([Markup.button.callback('🔄 Refresh', 'admin_list_referral')]);
    buttons.push([Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')]);
    buttons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);

    return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

function generateReferralDetailText(referrerId, page = 1) {
    const referrer = db.prepare(`SELECT * FROM bot_users WHERE user_id = ?`).get(referrerId);
    if (!referrer) {
        return { 
            text: '❌ Referrer tidak ditemukan.', 
            keyboard: Markup.inlineKeyboard([
                [Markup.button.callback('🔙 Kembali', 'admin_list_referral')],
                [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
            ]) 
        };
    }
    const stats = getReferralStats(referrerId);
    const invited = db.prepare(`
        SELECT u.user_id, u.first_name, u.username, u.joined_at,
            COALESCE((SELECT SUM(amount) FROM referral_history WHERE referrer_id = ? AND referred_id = u.user_id AND type = 'referral_bonus'), 0) as bonus_from_this,
            (SELECT COUNT(*) FROM gmail_purchases WHERE buyer_id = u.user_id AND status = 'paid') as buy_count
        FROM bot_users u WHERE u.referred_by = ? ORDER BY u.joined_at DESC
    `).all(referrerId, referrerId);

    const pageSize = 10;
    const total = invited.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * pageSize;
    const pageItems = invited.slice(startIdx, startIdx + pageSize);

    let text = `🎁 <b>DETAIL REFERRAL</b>\n${SEPARATOR_BOLD}\n\n` +
        `👤 <b>Referrer:</b> ${escapeHtml(referrer.first_name || 'Tanpa Nama')}\n🆔 <b>ID:</b> <code>${referrer.user_id}</code>\n`;
    if (referrer.username) text += `🔗 <b>Username:</b> @${escapeHtml(referrer.username)}\n`;
    text += `💎 <b>Saldo:</b> ${formatRupiah(referrer.saldo)}\n\n` +
        `📊 <b>STATISTIK:</b>\n├ 👥 Total Teman Diajak: <b>${stats.totalReferrals}</b>\n├ ✅ Teman Aktif Beli: <b>${stats.activeReferrals}</b>\n└ 💰 Total Saldo Didapat: <b>${formatRupiah(stats.totalEarned)}</b>\n\n`;

    const buttons = [];
    if (totalPages > 1) {
        const navRow = [];
        if (currentPage > 1) navRow.push(Markup.button.callback('⬅️ Prev', `admin_refdetail_p_${referrerId}_${currentPage - 1}`));
        navRow.push(Markup.button.callback(`📄 ${currentPage}/${totalPages}`, 'noop'));
        if (currentPage < totalPages) navRow.push(Markup.button.callback('Next ➡️', `admin_refdetail_p_${referrerId}_${currentPage + 1}`));
        buttons.push(navRow);
    }
    buttons.push([Markup.button.callback('🔙 Kembali ke List', 'admin_list_referral')]);
    buttons.push([Markup.button.callback('🛠️ Kembali ke Panel', 'admin_back_panel')]);
    buttons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);
    return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

async function showReferralList(ctx, page = 1) {
    const { text, keyboard } = generateReferralListText(page);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...keyboard });
}

async function showReferralDetail(ctx, referrerId, page = 1) {
    const { text, keyboard } = generateReferralDetailText(referrerId, page);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...keyboard });
}

// ======================================================
// FUNGSI NOTIFIKASI CHANNEL
// ======================================================
async function notifChannelNewGmail(purchase, buyer, qty, discountInfo) {
    if (!NOTIF_CHANNEL_ENABLED || !NOTIF_CHANNEL_ID) return;
    try {
        let priceText = `💰 <b>Total Bayar:</b> ${formatRupiah(purchase.amount)}\n`;
        if (discountInfo && discountInfo.applied) {
            priceText = 
                `💼 <b>Subtotal:</b> <s>${formatRupiah(discountInfo.subtotal)}</s>\n` +
                `🎉 <b>Diskon ${DISCOUNT_PERCENT}%:</b> -${formatRupiah(discountInfo.discountAmount)}\n` +
                `💰 <b>Total Bayar:</b> ${formatRupiah(purchase.amount)}\n`;
        }
        const text =
            `🛒 <b>ORDER GMAIL BARU</b>\n\n` +
            `🛍️ <b>Pesanan:</b> <code>#${purchase.id}</code>\n` +
            `👤 <b>Pembeli:</b> <code>${escapeHtml(buyer.first_name || '')} (${buyer.id})</code>\n` +
            `📦 <b>Jumlah:</b> ${qty} Akun\n` +
            priceText +
            `⏳ <b>Status:</b> Menunggu Pembayaran (QRIS)\n\n` +
            `🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
        const keyboard = Markup.inlineKeyboard([[Markup.button.url('🤖 ORDER GMAIL', BOT_URL)]]);
        await sendChannelBannerMessage(NOTIF_CHANNEL_ID, text, 'new_order', keyboard);
    } catch (e) { console.log("[Notif New Gmail] Gagal:", e.message); }
}

async function notifChannelPaid(purchase, buyer, qty, emails) {
    if (!NOTIF_CHANNEL_ENABLED || !NOTIF_CHANNEL_ID) return;
    try {
        let emailListStr = "Tidak ada data";
        if (emails && emails.length > 0) {
            emailListStr = emails.map(e => `• <code>${maskEmail(e.email)}</code>`).join('\n');
        }
        const text =
            `🎉 <b>ORDER GMAIL BERHASIL!</b>\n\n` +
            `🛍️ <b>Pesanan:</b> <code>#${purchase.id}</code>\n` +
            `👤 <b>Pembeli:</b> <code>${escapeHtml(buyer.first_name || '')} (${buyer.id})}</code>\n` +
            `📦 <b>Jumlah:</b> ${qty} Akun\n` +
            `💰 <b>Total Bayar:</b> ${formatRupiah(purchase.amount)}\n` +
            `✅ <b>Status:</b> Done\n` +
            `📦 <b>Gmail Sudah Dikirim:</b>\n${emailListStr}\n\n` +
            `🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
        const keyboard = Markup.inlineKeyboard([[Markup.button.url('🤖 ORDER GMAIL', BOT_URL)]]);
        await sendChannelBannerMessage(NOTIF_CHANNEL_ID, text, 'order_success', keyboard);
    } catch (e) { console.log("[Notif Paid Gmail] Gagal:", e.message); }
}

async function notifChannelGmailCancelled(purchase, buyer, statusType) {
    if (!NOTIF_CHANNEL_ENABLED || !NOTIF_CHANNEL_ID) return;
    try {
        const isExpired = statusType === 'expired';
        const text =
            `${isExpired ? '⏰' : '❌'} <b>ORDER GMAIL ${isExpired ? 'KEDALUWARSA' : 'DIBATALKAN'}</b>\n\n` +
            `🛍️ <b>Pesanan:</b> <code>#${purchase.id}</code>\n` +
            `👤 <b>Pembeli:</b> <code>${escapeHtml(buyer.first_name || '')} (${buyer.id})}</code>\n` +
            `📦 <b>Jumlah:</b> ${purchase.quantity || 1} Akun\n` +
            `💰 <b>Total Bayar:</b> ${formatRupiah(purchase.amount)}\n` +
            `${isExpired ? '⏰' : '❌'} <b>Status:</b> ${isExpired ? 'Kedaluwarsa' : 'Dibatalkan'}\n\n` +
            `🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
        await sendChannelBannerMessage(NOTIF_CHANNEL_ID, text, 'order_cancelled');
    } catch (e) { console.log("[Notif Gmail Cancelled] Gagal:", e.message); }
}

async function notifChannelAdminGmail(purchase, buyer, qty, emails) {
    if (!NOTIF_CHANNEL_ENABLED || !NOTIF_CHANNEL_ID) return;
    try {
        let emailListStr = "Tidak ada data";
        if (emails && emails.length > 0) {
            emailListStr = emails.map(e => `• <code>${maskEmail(e.email)}</code>`).join('\n');
        }
        const text =
            `🚀 <b>ORDER GMAIL ADMIN (GRATIS)</b>\n\n` +
            `🛍️ <b>Pesanan:</b> <code>#${purchase.id}</code>\n` +
            `👤 <b>Pembeli:</b> <code>${escapeHtml(buyer.first_name || '')} (${buyer.id})}</code>\n` +
            `📦 <b>Jumlah:</b> ${qty} Akun\n` +
            `💰 <b>Total Bayar:</b> GRATIS (Mode Admin)\n` +
            `✅ <b>Status:</b> Done (Admin Direct)\n` +
            `📦 <b>Gmail Sudah Dikirim:</b>\n${emailListStr}\n\n` +
            `🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
        const keyboard = Markup.inlineKeyboard([[Markup.button.url('🤖 ORDER GMAIL', BOT_URL)]]);
        await sendChannelBannerMessage(NOTIF_CHANNEL_ID, text, 'admin_order', keyboard);
    } catch (e) { console.log("[Notif Admin Gmail] Gagal:", e.message); }
}

async function sendQrisImage(chatId, qrString, caption, extra = {}, info = null) {
    try {
        // 🟩 FIX-QRIS-CERAH: QR 560px ECC-H dibalut template PAYMENT BRIGHT
        //   LANDSCAPE (sama dgn bot PPOB). Gagal template -> QR polos.
        const qrBuffer = await QRCode.toBuffer(qrString, {
            width: 560, margin: 2, errorCorrectionLevel: 'H', color: { dark: '#000000', light: '#ffffff' }
        });
        const finalCaption = caption;
        try {
            // 🟩 2026-12-10: template buyer sendiri (logo BeliGmailBot) — lihat catatan di atas.
            //   info (total/expiry) digambar ke strip gambar bila tersedia.
            const __page = await require('./modules/qrisimg').composeAnimePage(new Uint8Array(qrBuffer), require('./modules/qris-anime-bg-buyer'), info || null);
            return await bot.telegram.sendPhoto(chatId, { source: Buffer.from(__page), filename: 'qris-payment.png' }, { caption: finalCaption, parse_mode: 'HTML', ...extra });
        } catch (eTem) {
            console.log('⚠️ [QRIS-CERAH] template gagal (buyer, QR polos):', (eTem && eTem.message) || eTem);
            return await bot.telegram.sendPhoto(chatId, { source: qrBuffer, filename: 'qris.png' }, { caption: finalCaption, parse_mode: 'HTML', ...extra });
        }
    } catch (e) {
        return await bot.telegram.sendMessage(chatId, `${caption}\n\n<code>${qrString}</code>`, { parse_mode: 'HTML', ...extra });
    }
}

async function cleanupPaymentMessages(purchase) {
    if (!purchase) return;
    const chatId = purchase.buyer_id;
    if (purchase.qr_message_id) {
        await bot.telegram.deleteMessage(chatId, purchase.qr_message_id).catch(() => {});
    }
}

// ======================================================
// GMAIL POLLING
// ======================================================
const activePollers = new Map();

function startPolling(purchaseId, trxId, buyerId, amount) {
    if (activePollers.has(trxId)) return;
    const startTime = Date.now();
    const maxDuration = QR_EXPIRY_MINUTES * 60 * 1000 + 30000;

    let __busy = false; // ⚡ anti-tumpuk: cek status sebelumnya belum selesai -> skip tick ini
    const poll = async () => {
        if (__busy) return;
        __busy = true;
        try {
            if (Date.now() - startTime > maxDuration) {
                stopPolling(trxId);
                await handleExpired(purchaseId, trxId, buyerId);
                return;
            }
            const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ? AND status = 'pending'`).get(purchaseId);
            if (!purchase) { stopPolling(trxId); return; }
            try {
                const status = await checkApiqrisPaymentStatus(trxId);
                if (status === 'paid') {
                    stopPolling(trxId);
                    await handlePaid(purchaseId, trxId, buyerId);
                } else if (status === 'expired') {
                    stopPolling(trxId);
                    await handleExpired(purchaseId, trxId, buyerId);
                }
            } catch (e) {}
        } finally { __busy = false; }
    };
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    activePollers.set(trxId, interval);
    setTimeout(poll, 2000);
}

function stopPolling(trxId) {
    if (activePollers.has(trxId)) {
        clearInterval(activePollers.get(trxId));
        activePollers.delete(trxId);
    }
}

// ======================================================
// 🛡️ [GARANSI v2 SATU-SATU] STRUK PEMBAYARAN PER AKUN
// 1 pesan ringkasan pembayaran + 1 pesan PER AKUN gmail.
// Tiap pesan akun punya tombol ✅ Done & 🛡️ Minta Garansi SENDIRI,
// jadi garansi/done tidak bingung (tidak menyatu seluruh order).
// ======================================================
function buildAccountCardText(purchase, email, idx, total) {
    const refundInfo = getPerAccountRefund(purchase);
    let text = `${SEPARATOR_BOLD}\n✅ <b>PEMBAYARAN DITERIMA — AKUN #${idx}/${total}</b>\n${SEPARATOR_BOLD}\n\n`;
    text += `🧾 <b>Order:</b> #${purchase.id} (Akun ${idx} dari ${total})\n`;
    text += `👤 Nama: <code>${escapeHtml(email.first_name)} ${escapeHtml(email.last_name || '')}</code>\n`;
    text += `📧 Email: <code>${escapeHtml(email.email)}</code>\n`;
    text += `🔑 Pass: <code>${escapeHtml(email.password)}</code>\n`;
    text += `🎂 Tahun Lahir: <code>${escapeHtml(email.birth_year)}</code>\n\n`;
    text += `${SEPARATOR_BOLD}\n🛡️ <b>GARANSI ${getGaransiMinutes()} MENIT — KHUSUS AKUN #${idx} INI!</b>\n${SEPARATOR_BOLD}\n\n`;
    text += `⏳ Segera cek akun <b>ini saja</b> sekarang.\n\n`;
    text += `⚠️ <b>Akun ini ada masalah?</b> (tidak bisa login, password salah, akun diambil kembali, dll)\n└ Klik <b>"🛡️ Minta Garansi"</b> di bawah lalu kirim alasan\n└ Klaim hanya untuk akun #${idx} ini — akun lain tidak terpengaruh\n\n`;
    text += `✅ <b>Akun ini aman?</b>\n└ Klik <b>"✅ Done"</b> untuk konfirmasi akun #${idx} ini saja\n\n`;
    text += `⏰ Tanpa aksi, garansi akun ini otomatis berakhir dalam <b>${getGaransiMinutes()} menit</b>.\n`;
    if (refundInfo > 0) text += `💸 Klaim dikabulkan <b>OTOMATIS</b> — refund <b>${formatRupiah(refundInfo)}</b> (harga 1 akun) langsung masuk saldo, tanpa nunggu admin.\n`;
    text += SEPARATOR_BOLD;
    return text;
}

async function sendAccountReceipts(chatId, purchase, emails, opts = {}) {
    const holds = getPurchaseHolds(purchase.id);
    const holdByEmail = new Map(holds.map(h => [h.email_id, h]));
    const bannerType = opts.bannerType || 'payment_received';

    // ---------- 1) Pesan ringkasan pembayaran ----------
    let summary = `${SEPARATOR_BOLD}\n${opts.title || '✅ <b>PEMBAYARAN DITERIMA!</b>'}\n${SEPARATOR_BOLD}\n\n`;
    summary += `🧾 <b>Order:</b> #${purchase.id}\n`;
    summary += `📦 <b>Jumlah:</b> ${emails.length} akun Gmail\n`;
    if (opts.freeMode) {
        summary += `💰 <b>Total:</b> GRATIS (Mode Admin)\n`;
    } else {
        summary += `💰 <b>Total Dibayar:</b> ${formatRupiah(purchase.amount)}\n`;
        summary += `💳 <b>Metode:</b> ${escapeHtml((purchase.payment_method || 'qris').toUpperCase())}\n`;
    }
    if (opts.saldoInfo) {
        summary += `💎 <b>Saldo Dipotong:</b> <code>${formatRupiah(opts.saldoInfo.deducted)}</code>\n`;
        summary += `💎 <b>Sisa Saldo:</b> <code>${formatRupiah(opts.saldoInfo.remaining)}</code>\n`;
    }
    summary += `\n📨 <b>${emails.length} akun dikirim SATU-PER-SATU di bawah</b> 👇\n`;
    summary += `🛡️ Tiap akun punya tombol <b>✅ Done</b> & <b>🛡️ Minta Garansi</b> sendiri.\n`;
    summary += `📝 Cek & konfirmasi tiap akun satu-satu supaya tidak bingung.\n${SEPARATOR_BOLD}`;

    const summaryMsg = await sendBannerToUser(chatId, summary, bannerType).catch(() => null);

    // ---------- 2) Struk per akun (1 pesan per gmail) ----------
    let lastMsg = summaryMsg;
    let fallbackLegacy = false;
    for (let i = 0; i < emails.length; i++) {
        const email = emails[i];
        const hold = holdByEmail.get(email.id);
        const text = buildAccountCardText(purchase, email, i + 1, emails.length);

        let kb;
        if (hold) {
            // 🛡️ Tombol garansi KHUSUS akun ini (per hold, bukan per order)
            kb = Markup.inlineKeyboard([
                [Markup.button.callback('✅ Done — Akun Ini Aman', `grw_done_${purchase.id}_${hold.id}`),
                 Markup.button.callback('🛡️ Minta Garansi', `grw_claim_${purchase.id}_${hold.id}`)]
            ]);
        } else {
            // Fallback aman: hold tidak ada -> pakai tombol lama level order
            fallbackLegacy = true;
            kb = Markup.inlineKeyboard([
                [Markup.button.callback('✅ Done — Akun Aman', `grw_done_${purchase.id}`),
                 Markup.button.callback('🛡️ Minta Garansi', `grw_claim_${purchase.id}`)]
            ]);
        }

        const sent = await sendBannerToUser(chatId, text, bannerType, kb).catch(() => null);
        if (sent) {
            lastMsg = sent;
            if (hold) {
                // ⚡ [ANTI-LEAK] potong map receipt kalau membengkak (dulu TIDAK
                //    pernah dibersihkan = 1 entry per akun terjual selamanya)
                if (garansiReceipts.size > 5000) { let __i = 0; for (const __k of garansiReceipts.keys()) { garansiReceipts.delete(__k); if (++__i >= 1000) break; } }
                garansiReceipts.set(`${purchase.id}_${hold.id}`, { chatId, messageId: sent.message_id });
            }
        }
        // jeda kecil agar urutan pesan rapi & tidak kena rate limit
        await new Promise(r => setTimeout(r, 350));
    }

    // Fallback legacy: daftarkan struk ringkasan utk tombol level-order lama
    if (fallbackLegacy && summaryMsg) {
        garansiReceipts.set(Number(purchase.id), { chatId, messageId: summaryMsg.message_id });
    }

    return lastMsg;
}

async function handlePaid(purchaseId, trxId, buyerId) {
    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
    if (!purchase || purchase.status !== 'pending') return;

    await cleanupPaymentMessages(purchase); 
    userActiveMsg.delete(buyerId); 

    let emailIds = [];
    try { emailIds = JSON.parse(purchase.email_ids || `[${purchase.email_id}]`); } 
    catch (e) { emailIds = [purchase.email_id]; }

    const placeholders = emailIds.map(() => '?').join(',');
    const emails = db.prepare(`SELECT * FROM emails WHERE id IN (${placeholders})`).all(...emailIds);

    db.prepare(`UPDATE gmail_purchases SET status = 'paid', paid_at = datetime('now'), qr_message_id = NULL, button_message_id = NULL WHERE id = ?`).run(purchaseId);
    markAsSolds(emailIds, purchaseId);

    await checkAndRewardReferrer(buyerId, purchaseId);

    // 🛡️ [GARANSI v1.0] Reward worker langsung DITAHAN (escrow 60 menit) sejak pembayaran diterima
    createHoldsForPurchase(purchase, emails);

    // 🛡️ [GARANSI v2 SATU-SATU] Struk dikirim SATU-PER-SATU: 1 pesan per akun,
    // tiap akun punya tombol ✅ Done & 🛡️ Minta Garansi sendiri (tidak bingung).
    const lastReceipt = await sendAccountReceipts(buyerId, purchase, emails);
    if (lastReceipt) {
        userActiveMsg.set(buyerId, lastReceipt.message_id);
    }
    
    let buyerInfo = { first_name: "User" };
    try { buyerInfo = await bot.telegram.getChat(buyerId); } catch(e) {}
    
    const adminText = `💰 <b>GMAIL TERJUAL!</b>\n🆔 Purchase: #${purchaseId}\n👤 Buyer: ${buyerId}\n📦 Qty: ${emails.length} Akun\n💰 ${formatRupiah(purchase.amount)}\n💳 Method: ${purchase.payment_method || 'qris'}`;
    await bot.telegram.sendMessage(ADMIN_ID, adminText, { parse_mode: 'HTML' }).catch(() => {});
    await notifChannelPaid(purchase, buyerInfo, emails.length, emails);
}

async function handleExpired(purchaseId, trxId, buyerId) {
    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
    if (!purchase || purchase.status !== 'pending') return;

    await cleanupPaymentMessages(purchase); 
    userActiveMsg.delete(buyerId);
    
    db.prepare(`UPDATE gmail_purchases SET status = 'expired', qr_message_id = NULL, button_message_id = NULL WHERE id = ?`).run(purchaseId);
    
    let emailIds = [];
    try { emailIds = JSON.parse(purchase.email_ids || `[${purchase.email_id}]`); } 
    catch (e) { emailIds = [purchase.email_id]; }
    releaseGmails(emailIds);

    const text = `⏰ <b>ORDER GMAIL KEDALUWARSA</b>\n\nPembayaran kedaluwarsa/dibatalkan. Semua Gmail dikembalikan ke stok.`;
    const sent = await sendBannerToUser(buyerId, text, 'order_cancelled', getMainKeyboard(buyerId)).catch(()=>null);
    if (sent) userActiveMsg.set(buyerId, sent.message_id);

    try {
        const buyerInfo = await bot.telegram.getChat(buyerId).catch(() => ({ first_name: "User" }));
        await notifChannelGmailCancelled(purchase, buyerInfo, 'expired');
    } catch(e) {}
}

async function processPurchase(ctx, qty, forceMethod = null) {
    const userId = ctx.from.id;
    const pendingTrx = getAnyPendingPurchase(userId);
    if (pendingTrx) {
        return smartSendPhoto(ctx, "⚠️ Kamu punya transaksi pending. Selesaikan/batalkan dulu lewat tombol di bawah gambar QRIS.", { ...getMainKeyboard(userId) });
    }

    const stock = getAvailableStock();
    if (stock < qty) {
        return smartSendPhoto(ctx, `❌ Stok tidak cukup. Sisa stok hanya: ${stock}`, { ...getMainKeyboard(userId) });
    }

    await smartSendPhoto(ctx, "⏳ <b>Sedang memproses...</b>\n🥰 <b>Mohon tunggu sebentar.</b>", { parse_mode: 'HTML' });
    
    const isAdmin = userId === ADMIN_ID;
    const currentGmailPrice = getGmailPrice();
    const discountInfo = calculateDiscount(qty, currentGmailPrice);
    const totalAmount = isAdmin ? 0 : discountInfo.total;

    let reservedEmailIds = []; 

    try {
        const emails = reserveGmails(qty);
        if (!emails || emails.length !== qty) {
            if (emails) releaseGmails(emails.map(e => e.id));
            return smartSendPhoto(ctx, "❌ Stok baru saja habis ditangan orang lain.", { ...getMainKeyboard(userId) });
        }

        const emailIds = reservedEmailIds = emails.map(e => e.id);

        if (isAdmin) {
            const adminTrxId = `ADMIN_${Date.now()}`;
            const result = db.prepare(`
                INSERT INTO gmail_purchases (buyer_id, email_id, email_ids, quantity, amount, pay_trx_id, qr_string, status, created_at, paid_at, payment_method)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', datetime('now'), datetime('now'), 'admin')
            `).run(
                userId, emailIds[0], JSON.stringify(emailIds), qty,
                0, adminTrxId, 'ADMIN_DIRECT'
            );
            const purchaseId = result.lastInsertRowid;

            markAsSolds(emailIds, Number(purchaseId));
            await checkAndRewardReferrer(userId, Number(purchaseId));
            // 🛡️ [GARANSI v1.0] Pembelian mode admin ikut ditahan (escrow) — konsisten dgn alur normal
            try { createHoldsForPurchase({ id: Number(purchaseId), buyer_id: userId }, emails); } catch (e) {}

            // 🛡️ [GARANSI v2 SATU-SATU] Mode Admin juga struk satu-per-satu (1 pesan per akun)
            const adminPurchaseRow = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(purchaseId));
            const lastReceipt = await sendAccountReceipts(userId,
                adminPurchaseRow || { id: Number(purchaseId), amount: 0, quantity: qty, payment_method: 'admin' },
                emails,
                { bannerType: 'admin_gmail', title: '🚀 <b>MODE ADMIN: GMAIL DITERIMA!</b>', freeMode: true }
            );
            if (lastReceipt) userActiveMsg.set(userId, lastReceipt.message_id);

            try {
                const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(purchaseId));
                const buyerInfo = await bot.telegram.getChat(userId).catch(() => ({ first_name: "Admin" }));
                await notifChannelAdminGmail(purchase, buyerInfo, emails.length, emails);
            } catch(e) {}
            return;
        }

        const orderId = `GML${Date.now()}${userId.toString().slice(-4)}`;

        if (!apiqrisReady()) {
            releaseGmails(emailIds);
            return smartSendPhoto(ctx, "❌ Sistem Error: API QRIS (APIQris) belum diatur. Hubungi Admin.", { ...getMainKeyboard(userId) });
        }

        let tspRes;
        try { tspRes = await generateApiqrisPayment(totalAmount, orderId); }
        catch (eTsp) {
            try { await bot.telegram.sendMessage(ADMIN_ID, `⚠️ <b>Gagal membuat QRIS Gmail (APIQris)</b>\n└ ❌ ${escapeHtml((eTsp && eTsp.message) || eTsp)}`, { parse_mode: 'HTML' }).catch(() => {}); } catch (e) {}
            releaseGmails(emailIds);
            return smartSendPhoto(ctx, "❌ Gagal membuat QRIS. Detail error telah dikirim ke Admin.", { ...getMainKeyboard(userId) });
        }

        if (!tspRes || !tspRes.ok || !tspRes.qrImage) {
            releaseGmails(emailIds);
            return smartSendPhoto(ctx, `❌ Gagal membuat QRIS${tspRes && tspRes.message ? `: ${escapeHtml(tspRes.message)}` : ''}. Detail error telah dikirim ke Admin.`, { ...getMainKeyboard(userId) });
        }

        const trxId = tspRes.transactionId || orderId;
        const qrisImage = tspRes.qrImage;
        const finalAmount = tspRes.total || totalAmount;

        const result = db.prepare(`
            INSERT INTO gmail_purchases (buyer_id, email_id, email_ids, quantity, amount, pay_trx_id, qr_string, status, created_at, payment_method)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), 'apiqris')
        `).run(
            userId, emailIds[0], JSON.stringify(emailIds), qty,
            finalAmount, trxId, 'APIQRIS_QR'
        );
        const purchaseId = result.lastInsertRowid;

        let priceDetailText = `💰 <b>Harga per Akun:</b> <code>${formatRupiah(currentGmailPrice)}</code>\n`;
        if (discountInfo.applied) {
            priceDetailText = 
                `💰 <b>Harga per Akun:</b> <code>${formatRupiah(currentGmailPrice)}</code>\n` +
                `📦 <b>Jumlah Akun:</b> <code>${qty} Gmail</code>\n` +
                `💼 <b>Subtotal:</b> <s>${formatRupiah(discountInfo.subtotal)}</s>\n` +
                `🎉 <b>Diskon ${DISCOUNT_PERCENT}% (${qty} akun):</b> -${formatRupiah(discountInfo.discountAmount)}\n` +
                `💰 <b>Total Tagihan:</b> <code>${formatRupiah(finalAmount)}</code>\n`;
        } else {
            priceDetailText = 
                `📦 <b>Jumlah Akun:</b> <code>${qty} Gmail</code>\n` +
                `💰 <b>Total Tagihan:</b> <code>${formatRupiah(finalAmount)}</code>\n`;
        }

        const caption =
            ` ${AQ_LINE_SEP}\n` +
            `🔵 <b>PEMBAYARAN OTOMATIS — APIQRIS</b> 🔵\n` +
            ` ${AQ_LINE_SEP}\n` +
            `💳 Modul: <b>Gmail</b>\n` +
            `🆔 ID Transaksi: <code>${escapeHtml(trxId)}</code>\n` +
            `👤 User: ${escapeHtml(ctx.from.first_name || '-')} (<code>${userId}</code>)\n` +
            ` ${AQ_LINE_SEP}\n` +
            priceDetailText +
            `⏰ Bayar sebelum: ${aqFmtWIB(Date.now() + QR_EXPIRY_MINUTES * 60000)}\n` +
            ` ${AQ_LINE_SEP}\n` +
            `📲 <b>Scan QR di atas</b> (DANA/GoPay/OVO/ShopeePay/BCA dll)\n` +
            `🤖 Deteksi <b>OTOMATIS</b> — ${qty} Gmail langsung dikirim 🚀\n` +
            ` ${AQ_LINE_SEP}\n` +
            `⚠️ <i>QR ini khusus 1x bayar dgn nominal yang sudah terpasang.\n` +
            `Order diproses otomatis setelah pembayaran terkonfirmasi.</i>\n` +
            ` ${AQ_LINE_SEP}`;

        const inlineCancelKeyboard = Markup.inlineKeyboard([
            [Markup.button.callback('🔄 Cek Pembayaran', `trx_cek_${purchaseId}`)],
            [Markup.button.callback('❌ Batalkan Transaksi', `cancel_trx_${purchaseId}`)],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ]);

        const lastMsgId = userActiveMsg.get(userId);
        if (lastMsgId) {
            await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
            userActiveMsg.delete(userId);
        }

        // 🟩 2026-12-10: info total & kedaluwarsa -> dicetak di gambar QRIS
        const qrMsg = await sendApiqrisQrisImage(userId, qrisImage, caption, {
            reply_markup: inlineCancelKeyboard.reply_markup
        }, tspRes.qrString, { total: aqFmtRp(finalAmount), expiry: aqFmtWIB(Date.now() + QR_EXPIRY_MINUTES * 60000) });

        db.prepare(`UPDATE gmail_purchases SET qr_message_id = ?, button_message_id = ? WHERE id = ?`)
            .run(qrMsg.message_id, qrMsg.message_id, purchaseId);

        startPolling(purchaseId, trxId, userId, finalAmount);

        try {
            const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(purchaseId));
            const buyerInfo = await bot.telegram.getChat(userId).catch(() => ({ first_name: "User" }));
            await notifChannelNewGmail(purchase, buyerInfo, qty, discountInfo);
        } catch(e) {}

    } catch (err) {
        if (reservedEmailIds.length > 0) {
            releaseGmails(reservedEmailIds);
        }
        await smartSendPhoto(ctx, "❌ Sistem error: " + err.message + "\n\n📦 Stok Gmail tidak diambil & dikembalikan ke sistem. Silakan coba lagi nanti.", { ...getMainKeyboard(userId) });
    }
}

// ======================================================
// MIDDLEWARE 1: User Tracking
// ======================================================
// ⚡ [TUNING] statement SQL di-compile SEKALI + hanya menulis DB saat data
//    user BERUBAH (dulu: compile ulang + UPSERT di SETIAP update, termasuk
//    tiap klik tombol = tulis DB per klik = lemot & file WAL membengkak).
const __stmtUpsertUser = db.prepare(`
    INSERT INTO bot_users (user_id, first_name, username, joined_at) 
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET first_name=excluded.first_name, username=excluded.username
`);
const __lastSeenUserSig = new Map(); // userId -> "nama|username" terakhir ditulis
bot.use(async (ctx, next) => {
    if (ctx.from && !ctx.from.is_bot) {
        const userId = ctx.from.id;
        const firstName = ctx.from.first_name || 'Tanpa Nama';
        const username = ctx.from.username || '';
        const __sig = firstName + '|' + username;
        if (__lastSeenUserSig.get(userId) !== __sig) {
            __lastSeenUserSig.set(userId, __sig);
            queueMicrotask(() => {
                try { __stmtUpsertUser.run(userId, firstName, username); } catch (e) {}
            });
        }
    }
    return next();
});

const processingCallbacks = new Set();
bot.use(async (ctx, next) => {
    if (ctx.callbackQuery) {
        const cbId = ctx.callbackQuery.id;
        if (processingCallbacks.has(cbId)) return;
        processingCallbacks.add(cbId);
        setTimeout(() => processingCallbacks.delete(cbId), 3000);
    }
    return next();
});

bot.use(async (ctx, next) => {
    if (!ctx.message && !ctx.callbackQuery) return next();
    
    if (ctx.message && ctx.message.text) {
        const userId = ctx.from.id;
        const text = ctx.message.text;
        const textLower = text.toLowerCase().trim();

        const userState = getUserState(userId);

        if (userState && (userState.state === 'chatting' || userState.state === 'replying')) {
            if (textLower === '/cancel' || textLower === '/stop') {
                clearUserState(userId);
                await ctx.reply("✅ Sesi chat diakhiri. Kembali ke menu utama.", { parse_mode: 'HTML' }).catch(() => {});
                return showMainMenu(ctx);
            }
            if (textLower === '/start') {
                clearUserState(userId);
                return next();
            }
        } else {
            const reservedCommands = [
                '/start', '/help', '/menu', '/cancel', '/stop',
                '🛒 beli gmail', '📜 riwayat', 'ℹ️ cara beli',
                '🛠️ panel admin', '💬 chat admin', '📡 uptime bot',
                '🎁 ajak teman', '💎 cek saldo',
                'beli gmail', 'riwayat', 'cara beli', 'panel admin', 'chat admin', 'uptime bot',
                'ajak teman', 'cek saldo'
            ];
            const isReserved = reservedCommands.some(cmd => textLower === cmd) || 
                              (textLower.startsWith('/') && !textLower.startsWith('/cancel') && !textLower.startsWith('/stop'));
            
            if (isReserved) {
                clearUserState(userId);
                return next();
            }
        }

        if (userState && userState.state === 'chatting' && userId !== ADMIN_ID) {
            await ctx.reply("✅ Pesan terkirim ke Admin. Silakan tunggu balasannya.", { parse_mode: 'HTML' });
            const adminText = `📨 <b>Pesan dari User</b>\n👤 Nama: <code>${escapeHtml(ctx.from.first_name)}</code>\n🆔 ID: <code>${userId}</code>\n\n💬 ${escapeHtml(text)}`;
            const replyKb = Markup.inlineKeyboard([
                [Markup.button.callback('💬 Balas Pesan Ini', `reply_${userId}`)],
                [Markup.button.callback('🛑 Stop Chat', `stop_chat_admin_${userId}`)]
            ]);
            await bot.telegram.sendMessage(ADMIN_ID, adminText, { parse_mode: 'HTML', ...replyKb });
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'replying') {
            const targetUserId = userState.target_id;
            clearUserState(userId);
            
            try { await ctx.deleteMessage(); } catch(e) {}
            
            const lastMsgId = userActiveMsg.get(userId);
            if (lastMsgId) {
                await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
                userActiveMsg.delete(userId);
            }
            
            const userText = `💬 <b>BALASAN DARI ADMIN</b>\n\n${escapeHtml(text)}`;
            const userKb = Markup.inlineKeyboard([
                [Markup.button.callback('💬 Balas Admin', 'reply_admin')],
                [Markup.button.callback('🛑 Stop Chat', 'stop_chat_user')]
            ]);
            
            let sentToUser = false;
            try {
                await bot.telegram.sendMessage(targetUserId, userText, { 
                    parse_mode: 'HTML', 
                    ...userKb 
                });
                sentToUser = true;
            } catch(e) {}
            
            const confirmText = sentToUser 
                ? `✅ <b>Pesan terkirim ke user!</b>\n👤 ID: <code>${targetUserId}</code>\n\n💬 ${escapeHtml(text)}`
                : `❌ <b>Gagal mengirim pesan!</b>\n👤 ID: <code>${targetUserId}</code>\n\n💬 ${escapeHtml(text)}\n\n⚠️ User mungkin sudah memblokir bot.`;
            
            const adminKb = Markup.inlineKeyboard([
                [Markup.button.callback('💬 Balas Lagi', `reply_${targetUserId}`)],
                [Markup.button.callback('🛑 Stop Chat', `stop_chat_admin_${targetUserId}`)],
                [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
            ]);
            
            const sent = await ctx.reply(confirmText, { 
                parse_mode: 'HTML', 
                ...adminKb 
            });
            userActiveMsg.set(userId, sent.message_id);
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'broadcast') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const lastMsgId = userActiveMsg.get(userId);
            if (lastMsgId) {
                await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
                userActiveMsg.delete(userId);
            }
            const loadingMsg = await ctx.reply("⏳ Mengirim broadcast ke semua pengguna...", { parse_mode: 'HTML' });
            try {
                const users = db.prepare(`SELECT user_id FROM bot_users`).all();
                let success = 0, failed = 0;
                for (const u of users) {
                    try {
                        await bot.telegram.sendMessage(u.user_id, text, { parse_mode: 'HTML' });
                        success++;
                        await new Promise(resolve => setTimeout(resolve, 60)); 
                    } catch (e) { failed++; }
                }
                const resultText = `✅ <b>BROADCAST SELESAI</b>\n\n📤 Terkirim: <b>${success}</b>\n❌ Gagal: <b>${failed}</b>\n👥 Total: <b>${users.length}</b>`;
                await bot.telegram.deleteMessage(userId, loadingMsg.message_id).catch(()=>{});
                const sent = await ctx.reply(resultText, { parse_mode: 'HTML', ...getMainKeyboard(userId) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
            } catch (err) {
                await bot.telegram.deleteMessage(userId, loadingMsg.message_id).catch(()=>{});
                const sent = await ctx.reply(`❌ <b>Broadcast Gagal</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, { parse_mode: 'HTML', ...getMainKeyboard(userId) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
            }
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_autobc_interval') {
            try { await ctx.deleteMessage(); } catch(e) {}
            const val = Number(text.replace(/[^\d]/g, ''));
            if (isNaN(val) || val < 5) {
                // 🛠️ [FIX BATAL] state TIDAK dihapus saat input salah, jadi admin bisa langsung ketik ulang
                const sent = await ctx.reply("❌ Nilai tidak valid! Minimal 5 menit.\n\nSilakan ketik ulang, atau klik tombol Batal untuk membatalkan.", { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel_input')]]) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            clearUserState(userId);
            const oldVal = AUTO_BROADCAST_INTERVAL_MINUTES;
            AUTO_BROADCAST_INTERVAL_MINUTES = val;
            saveAutoBcSetting('auto_bc_minutes', val);
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveAutoBcSetting('auto_bc_last_run', AUTO_BROADCAST_LAST_RUN);
            
            const txt = `✅ <b>INTERVAL AUTO BROADCAST DIUBAH</b>\n\n⏱️ Lama: ${oldVal} menit\n⏱️ Baru: <b>${val} menit</b>\n\n🔄 Scheduler di-reset & akan berjalan sesuai interval baru.\n${SEPARATOR_BOLD}`;
            const kb = adminAutoBcKb();
            const sent = await ctx.reply(txt, { parse_mode: 'HTML', ...kb });
            userActiveMsg.set(userId, sent.message_id);
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_autobc_text') {
            try { await ctx.deleteMessage(); } catch(e) {}
            if (text.length < 5) {
                // 🛠️ [FIX BATAL] state TIDAK dihapus saat input salah, jadi admin bisa langsung ketik ulang
                const sent = await ctx.reply("❌ Pesan terlalu pendek! Minimal 5 karakter.\n\nSilakan ketik ulang, atau klik tombol Batal untuk membatalkan.", { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel_input')]]) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            clearUserState(userId);
            AUTO_BROADCAST_TEXT = text;
            saveAutoBcSetting('auto_bc_text', text);
            
            const previewText = text
                .replace(/{REFERRAL}/g, formatRupiah(REFERRAL_BONUS))
                .replace(/{MINWD}/g, formatRupiah(1000))
                .replace(/{PRICE}/g, formatRupiah(getGmailPrice()))
                .replace(/{DISCOUNT_QTY}/g, DISCOUNT_THRESHOLD)
                .replace(/{DISCOUNT_PCT}/g, DISCOUNT_PERCENT);
            const txt = `✅ <b>PESAN AUTO BROADCAST DIUBAH</b>\n\n💬 <b>Pesan baru:</b>\n${escapeHtml(text)}\n\n📌 <b>Preview dengan variabel:</b>\n${escapeHtml(previewText)}\n${SEPARATOR_BOLD}`;
            const kb = adminAutoBcKb();
            const sent = await ctx.reply(txt, { parse_mode: 'HTML', ...kb });
            userActiveMsg.set(userId, sent.message_id);
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_price') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const newPrice = parseInt(text.replace(/[^\d]/g, ''));
            if (isNaN(newPrice) || newPrice < 0) {
                return smartSendPhoto(ctx, "❌ Input tidak valid! Harus berupa angka positif.", { ...getMainKeyboard(userId) });
            }
            const finalPrice = setGmailPrice(newPrice);
            const txt = `✅ <b>HARGA GMAIL BERHASIL DIUBAH!</b>\n\n📧 Harga Baru: <b>${formatRupiah(finalPrice)}</b> / akun\n🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
            await smartSendPhoto(ctx, txt, { parse_mode: 'HTML', ...getMainKeyboard(userId) });
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_backup_manual') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const val = parseInt(text.replace(/[^\d]/g, ''));
            if (isNaN(val) || val < 1) {
                const sent = await ctx.reply("❌ Input tidak valid! Minimal 1 menit.", { parse_mode: 'HTML', ...getMainKeyboard(userId) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            AUTO_BACKUP_MINUTES = val;
            saveBackupSetting('auto_backup_minutes', val);
            rescheduleAutoBackup();
            const txt = `✅ <b>Interval Auto Backup Diubah!</b>\n\n⏱️ Interval baru: <b>${val} menit</b>`;
            const sent = await ctx.reply(txt, { parse_mode: 'HTML', ...getMainKeyboard(userId) });
            userActiveMsg.set(userId, sent.message_id);
            return;
        }

        // 🛡️ [SET WAKTU GARANSI] Input manual durasi garansi (menit)
        if (userId === ADMIN_ID && userState && userState.state === 'set_garansi_manual') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const val = parseInt(text.replace(/[^\d]/g, ''));
            if (isNaN(val) || val < 1 || val > 1440) {
                const sent = await ctx.reply("❌ Input tidak valid! Masukkan angka menit antara 1 - 1440 (24 jam).\n\nSilakan ketik ulang, atau klik tombol Batal untuk membatalkan.", { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'cancel_input')]]) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                setUserState(userId, 'set_garansi_manual');
                return;
            }
            const applied = setGaransiMinutes(val);
            const txt = `✅ <b>WAKTU GARANSI DIUBAH!</b>\n\n🛡️ Durasi garansi baru: <b>${applied} menit</b>\n📌 Berlaku untuk pembelian BERIKUTNYA (hold garansi baru)\n📌 Bot utama & struk pembelian otomatis mengikuti nilai ini`;
            const sent = await ctx.reply(txt, { parse_mode: 'HTML', ...getMainKeyboard(userId) });
            userActiveMsg.set(userId, sent.message_id);
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_notif_channel') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            let newId = text.trim();
            if (!newId.startsWith('@') && !newId.startsWith('-100')) {
                const sent = await ctx.reply("❌ Format ID tidak valid! Harus diawali <code>@</code> (publik) atau <code>-100</code> (privat).", { parse_mode: 'HTML', ...getMainKeyboard(userId) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            setNotifChannelId(newId);
            const txt = `✅ <b>ID NOTIF CHANNEL DIUBAH!</b>\n\n📢 ID Baru: <code>${newId}</code>`;
            await smartSendPhoto(ctx, txt, { parse_mode: 'HTML', ...getMainKeyboard(userId) });
            return;
        }

        // ======================================================
        // 🔵 [APIQRIS] INPUT API KEY (PANEL ADMIN BOT BUYER)
        // ======================================================
        if (userId === ADMIN_ID && userState && userState.state === 'set_apiqris_key') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const val = String(text || '').trim();
            if (/^(hapus|kosong|kosongkan|reset|-|0)$/i.test(val)) {
                aqCfgClearKey();
                const sent = await ctx.reply("🗑️ <b>API Key APIQris dikosongkan (DB).</b> Kini memakai nilai seting-buyer.js (bila ada).", { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('🔵 Panel API QRIS', 'aq_admin')]]) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            if (!/^[A-Za-z0-9._-]{4,128}$/.test(val)) {
                const sent = await ctx.reply("❌ API Key tidak valid! Harus 4-128 karakter huruf/angka tanpa spasi — salin persis dari dashboard APIQris (format AQ_LIVE_...).", { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'aq_admin')]]) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                setUserState(userId, 'set_apiqris_key');
                return;
            }
            aqCfgSetKey(val);
            const sent = await ctx.reply("✅ <b>API KEY APIQRIS DISIMPAN.</b>\n\n🔵 QRIS APIQris kini aktif untuk pembelian Gmail & topup saldo.", { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('🔵 Panel API QRIS', 'aq_admin')]]) }).catch(()=>{});
            if (sent) userActiveMsg.set(userId, sent.message_id);
            return;
        }

        if (userId === ADMIN_ID && userState && userState.state === 'set_join_channel') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            let newId = text.trim();
            if (!newId.startsWith('@') && !newId.startsWith('-100')) {
                const sent = await ctx.reply("❌ Format ID tidak valid! Harus diawali <code>@</code> (publik) atau <code>-100</code> (privat).", { parse_mode: 'HTML', ...getMainKeyboard(userId) }).catch(()=>{});
                if (sent) userActiveMsg.set(userId, sent.message_id);
                return;
            }
            let newUrl = "";
            if (newId.startsWith('@')) {
                newUrl = `https://t.me/${newId.substring(1)}`;
            } else {
                newUrl = `https://t.me/c/${newId.substring(4)}`;
            }
            setJoinChannelData(newId, newUrl);
            const txt = `✅ <b>ID & URL JOIN CHANNEL DIUBAH!</b>\n\n📢 ID Baru: <code>${newId}</code>\n🔗 URL: <code>${newUrl}</code>`;
            await smartSendPhoto(ctx, txt, { parse_mode: 'HTML', ...getMainKeyboard(userId) });
            return;
        }

        // ======================================================
        // 🛡️ [GARANSI v1.0] INPUT BUKTI KLAIM GARANSI (TEKS)
        // ======================================================
        if (userState && userState.state === 'garansi_proof') {
            const purchaseId = Number(userState.target_id) || 0;
            if (textLower === '/cancel' || textLower === '/stop') {
                clearUserState(userId);
                await ctx.reply(`✅ Klaim garansi dibatalkan. Masa garansi tetap berjalan sampai ${getGaransiMinutes()} menit.`, { parse_mode: 'HTML' }).catch(() => {});
                return;
            }
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            await submitGaransiClaim(ctx, purchaseId, { text, fileId: null });
            return;
        }

        // ======================================================
        // 🛡️ [GARANSI v2 SATU-SATU] INPUT BUKTI KLAIM GARANSI PER AKUN (TEKS)
        // ======================================================
        if (userState && userState.state === 'garansi_proof_hold') {
            const holdId = Number(userState.target_id) || 0;
            if (textLower === '/cancel' || textLower === '/stop') {
                clearUserState(userId);
                await ctx.reply(`✅ Klaim garansi akun ini dibatalkan. Masa garansi akun ini tetap berjalan sampai ${getGaransiMinutes()} menit.`, { parse_mode: 'HTML' }).catch(() => {});
                return;
            }
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            await submitGaransiHoldClaim(ctx, holdId, { text, fileId: null });
            return;
        }

        // ======================================================
        // 📸 [TOPUP MANUAL + BUKTI FOTO] User ketik teks saat diminta bukti
        // ======================================================
        if (userState && userState.state === 'topup_proof') {
            const topupId = Number(userState.target_id) || 0;
            if (textLower === '/cancel' || textLower === '/stop') {
                clearUserState(userId);
                await ctx.reply(`✅ Kirim bukti transfer dibatalkan. Pengajuan topup masih pending — kirim bukti lagi lewat tombol "✅ Saya Sudah Transfer" atau batalkan pengajuannya.`, { parse_mode: 'HTML' }).catch(() => {});
                return;
            }
            await ctx.reply(
                `📸 <b>Kirim FOTO bukti transfer, bukan teks.</b>\n${SEPARATOR_LINE}\n` +
                `👇 Tekan ikon 📎 / kamera lalu pilih/screenshot bukti transfer dari aplikasi (DANA/GoPay/mbanking).\n` +
                `🚫 Tanpa foto bukti, admin TIDAK BISA menyetujui topup.\n` +
                `❌ Batal? Ketik <code>/cancel</code>.`, { parse_mode: 'HTML' }).catch(() => {});
            return;
        }

        // ======================================================
        // 💎 [v9.12] TOPUP SALDO — INPUT NOMINAL CUSTOM
        // ======================================================
        if (userState && userState.state === 'topup_amount') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            const n = parseInt(text.replace(/[^\d]/g, ''));
            return showTopupMethodChoice(ctx, n);
        }

        // ======================================================
        // 🟢 [TOPUP MANUAL] ADMIN — INPUT INFO PEMBAYARAN
        // ======================================================
        if (userId === ADMIN_ID && userState && userState.state === 'set_manual_qris_info') {
            clearUserState(userId);
            try { await ctx.deleteMessage(); } catch(e) {}
            let infoText = String(text || '').trim();
            if (infoText.length > 300) infoText = infoText.slice(0, 300);
            mqSaveSetting('manual_qris_info', infoText);
            const admEN = getUserLang(ADMIN_ID) === 'en';
            return ctx.reply(
                admEN
                    ? `✅ <b>PAYMENT INFO SAVED!</b>\n${SEPARATOR_LINE}\n` +
                      `ℹ️ <b>Info:</b> <i>${escapeHtml(infoText)}</i>\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 This text is shown in the user's manual top-up message.`
                    : `✅ <b>INFO PEMBAYARAN TERSIMPAN!</b>\n${SEPARATOR_LINE}\n` +
                      `ℹ️ <b>Info:</b> <i>${escapeHtml(infoText)}</i>\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 Teks ini tampil di pesan topup manual user.`,
                { parse_mode: 'HTML', reply_markup: mqAdminKb() });
        }

        // ======================================================
        // 🛒 FIX: INPUT_QTY SEKARANG PAKAI processQtySelection()
        // ======================================================
        if (userState && userState.state === 'input_qty') {
            clearUserState(userId);
            const qty = parseInt(text);
            try { await ctx.deleteMessage(); } catch(e) {}
            return processQtySelection(ctx, qty);
        }
    }
    return next();
});

// ======================================================
// BOT START
// ======================================================
// ======================================================
// 🛡️ [v9.86] PEMBERITAHUAN SISTEM "ALA WEB" (bot buyer)
//   Dulu: DB gagal (kuota DO) → /start error → bot DIAM total.
//   Sekarang: /start SELALU dibalas — bila DB gangguan tampil
//   PEMBERITAHUAN SISTEM gaya halaman web toko (halaman selalu
//   tampil + status + footer versi "© TOKOPULSA — VERSI ...").
// ======================================================
async function __buyerDegradedReply(ctx, eDb) {
    try { globalThis.__BUYER_DB_DEGRADED = true; } catch (e) {}
    try { if (eDb) __DBG.noteError(eDb); } catch (e) {}
    const v = getBuyerBotVersion();
    const adminU = String(ADMIN_USERNAME || '').replace('@', '');
    const kb = [];
    if (adminU) kb.push([Markup.button.url('💬 Chat Admin', `https://t.me/${adminU}`)]);
    kb.push([Markup.button.url('🌐 Web Toko', String(BOT_USERNAME_FROM_SETING ? 'https://tokopulsa.riswanxproject.workers.dev' : 'https://tokopulsa.riswanxproject.workers.dev'))]);
    kb.push([Markup.button.callback('🔄 Coba Lagi', 'v986_coba_lagi')]);
    try {
        await ctx.reply(__DBG.degradedNotice('TOKO GMAIL', v, 'https://tokopulsa.riswanxproject.workers.dev'), { parse_mode: 'HTML', reply_markup: Markup.inlineKeyboard(kb), disable_web_page_preview: true });
    } catch (e2) {
        try { await ctx.reply('⚠️ Menu belum siap — database toko sedang sibuk. Coba lagi beberapa menit (pulih otomatis).'); } catch (e3) {}
    }
}

bot.action('v986_coba_lagi', async (ctx) => {
    try { await ctx.answerCbQuery('🔄 Mencoba menyambung database...'); } catch (e) { try { await ctx.answerCbQuery(); } catch (e2) {} }
    let ok = false;
    try { if (globalThis.__BUYER_ENSURE_SCHEMA) ok = !!globalThis.__BUYER_ENSURE_SCHEMA(); } catch (e) { ok = false; }
    if (ok) {
        try { clearUserState(ctx.from.id); await showMainMenu(ctx, { skipDelete: true }); return; } catch (e) { ok = false; }
    }
    return __buyerDegradedReply(ctx, null);
});

bot.start(async (ctx) => {
    // 🔁 [v9.86] Bila sebelumnya degraded, coba pulihkan skema dulu (murah: no-op saat sudah OK)
    if (globalThis.__BUYER_DB_DEGRADED && globalThis.__BUYER_ENSURE_SCHEMA) {
        try { globalThis.__BUYER_ENSURE_SCHEMA(); } catch (e) {}
    }
    try {
        clearUserState(ctx.from.id);
        let referrerId = null;
        let isNewReferral = false;
        
        if (ctx.startPayload && ctx.startPayload.startsWith('ref_')) {
            const refIdStr = ctx.startPayload.substring(4);
            const refId = parseInt(refIdStr);
            if (refId && refId !== ctx.from.id) {
                const referrer = db.prepare(`SELECT user_id FROM bot_users WHERE user_id = ?`).get(refId);
                if (referrer) referrerId = refId;
            }
        }
    
    if (referrerId) {
        const existing = db.prepare(`SELECT referred_by FROM bot_users WHERE user_id = ?`).get(ctx.from.id);
        if (!existing || !existing.referred_by) {
            db.prepare(`UPDATE bot_users SET referred_by = ? WHERE user_id = ?`).run(referrerId, ctx.from.id);
            isNewReferral = true;
            try {
                const newUserInfo = ctx.from;
                const totalReferred = db.prepare(`SELECT COUNT(*) as c FROM bot_users WHERE referred_by = ?`).get(referrerId).c;
                const notifText = 
                    `🔔 <b>LINK REFERRAL KAMU DIKLIK!</b>\n${SEPARATOR_BOLD}\n\n` +
                    `👋 Seseorang baru saja mengklik link referral kamu!\n\n` +
                    `👤 <b>Nama:</b> <code>${escapeHtml(newUserInfo.first_name || 'Teman')}</code>\n` +
                    `🆔 <b>ID Telegram:</b> <code>${newUserInfo.id}</code>\n` +
                    `📊 <b>STATISTIK REFERRAL:</b>\n├ 👥 Total Teman Diajak: <b>${totalReferred}</b>\n└ 💎 Saldo Kamu: <b>${formatRupiah(getUserSaldo(referrerId))}</b>\n\n` +
                    `⏳ <b>BONUS BELUM MASUK!</b>\n💰 Kamu akan dapat <b>${formatRupiah(REFERRAL_BONUS)} SETIAP KALI</b> dia beli Gmail.`;
                const referrerKb = Markup.inlineKeyboard([
                    [Markup.button.callback('🎁 Lihat Link Referral', 'goto_referral')],
                    [Markup.button.callback('💎 Cek Saldo', 'send_main_menu')],
                    [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
                ]);
                await bot.telegram.sendMessage(referrerId, notifText, { parse_mode: 'HTML', ...referrerKb });
            } catch(e) {}
        }
    }
    
    const joined = await isMemberChannel(ctx.from.id);
    if (!joined) return sendJoinWarning(ctx);

    await showMainMenu(ctx, { skipDelete: true });
    } catch (eDbStart) {
        // 🛡️ [v9.86] JANGAN DIAM: DB gagal (kuota DO/terbatas) → tetap dibalas
        // PEMBERITAHUAN SISTEM ala web (menu penuh menyala sendiri saat pulih).
        console.error('🛡️ [v9.86][BUYER][START] DB gagal — balas mode terbatas:', (eDbStart && eDbStart.message) || eDbStart);
        return __buyerDegradedReply(ctx, eDbStart);
    }
});

bot.action('check_join', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    channelCache.delete(ctx.from.id); 
    const joined = await isMemberChannel(ctx.from.id);
    if (joined) {
        await showMainMenu(ctx, { skipDelete: true });
    } else {
        await ctx.answerCbQuery({ text: '❌ KAMU BELUM JOIN!', show_alert: true }).catch(() => {});
        return smartSendPhoto(ctx, `⚠️ <b>GAGAL VERIFIKASI!</b>\n\nSistem mendeteksi kamu belum join.\n👉 ${JOIN_CHANNEL_URL}`, { parse_mode: 'HTML', ...getJoinKeyboard() });
    }
});

// ======================================================
// 🛒 BELI GMAIL - TOMBOL 1-6 + CUSTOM
// ======================================================

// 🔧 FIX: Tampilkan tombol pilih jumlah (1-6 + Custom)
async function showQtyButtons(ctx) {
    const userId = ctx.from.id;
    const stock = getAvailableStock();
    if (stock === 0) return smartSendPhoto(ctx, "❌ Maaf, stok Gmail sedang kosong!", { ...getMainKeyboard(userId) });

    const currentGmailPrice = getGmailPrice();
    
    // 🔧 Bangun tombol Beli 1-6 (hanya tampilkan jika stok cukup)
    const buttons = [];
    const row1 = [];
    const row2 = [];
    
    for (let i = 1; i <= 3; i++) {
        if (i <= stock) {
            // 🔧 Tandai jika dapat diskon
            const diskonTag = (i >= DISCOUNT_THRESHOLD) ? ` 🎉` : '';
            row1.push(Markup.button.callback(`🛒 Beli ${i}${diskonTag}`, `buy_qty_${i}`));
        }
    }
    for (let i = 4; i <= 6; i++) {
        if (i <= stock) {
            const diskonTag = (i >= DISCOUNT_THRESHOLD) ? ` 🎉` : '';
            row2.push(Markup.button.callback(`🛒 Beli ${i}${diskonTag}`, `buy_qty_${i}`));
        }
    }
    
    if (row1.length > 0) buttons.push(row1);
    if (row2.length > 0) buttons.push(row2);
    buttons.push([Markup.button.callback('✏️ Custom Jumlah', 'custom_qty_input')]);
    buttons.push([Markup.button.callback('❌ Batal', 'cancel_qty')]);
    buttons.push([Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]);
    
    const text =
        `🛒 <b>PILIH JUMLAH GMAIL</b>\n${SEPARATOR_LINE}\n` +
        `📦 <b>Stok Tersedia:</b> ${stock} akun\n` +
        `💰 <b>Harga per Akun:</b> ${formatRupiah(currentGmailPrice)}\n` +
        `🎉 <b>Diskon ${DISCOUNT_PERCENT}%</b> beli ${DISCOUNT_THRESHOLD} Gmail ke atas!\n` +
        `${SEPARATOR_LINE}\n👇 <b>Klik tombol di bawah untuk pilih jumlah:</b>`;
    
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
}

// 🔧 Helper: Proses pilihan jumlah (dipakai tombol & custom input)
async function processQtySelection(ctx, qty) {
    const userId = ctx.from.id;
    const stock = getAvailableStock();
    
    if (isNaN(qty) || qty < 1) {
        return smartSendPhoto(ctx, "❌ Jumlah tidak valid! Harus angka lebih dari 0.", { ...getMainKeyboard(userId) });
    }
    if (stock < qty) {
        return smartSendPhoto(ctx, `❌ Stok tidak cukup. Sisa stok hanya ${stock}.`, { ...getMainKeyboard(userId) });
    }
    
    const currentGmailPrice = getGmailPrice();
    const discountInfo = calculateDiscount(qty, currentGmailPrice);
    const totalAmount = discountInfo.total;
    const userSaldo = getUserSaldo(userId);

    // 🔧 [APIQRIS] Metode pembayaran DINAMIS: 💎 Saldo / 🔵 QRIS APIQris
    if (userId === ADMIN_ID) return processPurchase(ctx, qty, 'admin');

    const canSaldo = userSaldo >= totalAmount && totalAmount > 0;
    const canApiqris = apiqrisReady();
    const methodCount = [canSaldo, canApiqris].filter(Boolean).length;

    if (methodCount === 0) {
        return smartSendPhoto(ctx, "❌ Belum ada metode pembayaran aktif.\n\n💳 Admin belum mengatur API QRIS (APIQris). Hubungi admin.", { ...getMainKeyboard(userId) });
    }

    // 🔧 Hanya 1 metode tersedia -> langsung proses tanpa pilihan
    if (methodCount === 1) {
        if (canSaldo) return processSaldoPurchase(ctx, qty);
        return processPurchase(ctx, qty, 'qris');
    }

    // 🔧 Beberapa metode tersedia -> tampilkan pilihan metode pembayaran
    let priceDetailText = `📦 <b>Jumlah Akun:</b> <code>${qty} Gmail</code>\n`;
    if (discountInfo.applied) {
        priceDetailText += `💼 <b>Subtotal:</b> <s>${formatRupiah(discountInfo.subtotal)}</s>\n` +
            `🎉 <b>Diskon ${DISCOUNT_PERCENT}%:</b> -${formatRupiah(discountInfo.discountAmount)}\n`;
    }
    priceDetailText += `💰 <b>Total Tagihan:</b> <code>${formatRupiah(totalAmount)}</code>\n` +
        `💎 <b>Saldo Kamu:</b> <code>${formatRupiah(userSaldo)}</code>\n`;
    if (canSaldo) priceDetailText += `✨ <b>Sisa Saldo Setelah Bayar:</b> <code>${formatRupiah(userSaldo - totalAmount)}</code>\n`;

    const text2 = `💳 <b>PILIH METODE PEMBAYARAN</b>\n${SEPARATOR_BOLD}\n${priceDetailText}${SEPARATOR_BOLD}\n✨ <b>Pilih cara pembayaran di bawah:</b>`;

    const methodRows = [];
    if (canSaldo) methodRows.push([Markup.button.callback(`💎 Bayar pakai Saldo`, `pay_saldo_${qty}`)]);
    if (canApiqris) methodRows.push([Markup.button.callback(`🔵 Bayar pakai QRIS APIQris`, `pay_tsp_${qty}`)]);
    methodRows.push([Markup.button.callback('❌ Batal', 'cancel_qty')]);
    methodRows.push([Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]);
    return smartSendPhoto(ctx, text2, { parse_mode: 'HTML', ...Markup.inlineKeyboard(methodRows) });
}

bot.hears('🛒 Beli Gmail', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        if (!(await handleMenuAccess(ctx))) return;
        await showQtyButtons(ctx);
    } catch (err) {}
});

bot.action('trigger_buy_gmail', async (ctx) => {
    const userId = ctx.from.id;
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(userId);
    
    try { await ctx.deleteMessage(); } catch(e) {}
    const lastMsgId = userActiveMsg.get(userId);
    if (lastMsgId) {
        await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
        userActiveMsg.delete(userId);
    }
    
    await showQtyButtons(ctx);
});

// 🔧 FIX: Handler tombol Beli 1-6
bot.action(/^buy_qty_(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const qty = Number(ctx.match[1]);
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(userId);
    
    const pendingTrx = getAnyPendingPurchase(userId);
    if (pendingTrx) return smartSendPhoto(ctx, "⚠️ Kamu punya transaksi pending. Selesaikan/batalkan dulu.", { ...getMainKeyboard(userId) });
    
    await processQtySelection(ctx, qty);
});

// 🔧 FIX: Handler tombol Custom Jumlah
bot.action('custom_qty_input', async (ctx) => {
    const userId = ctx.from.id;
    await ctx.answerCbQuery().catch(() => {});
    clearUserState(userId);
    
    const stock = getAvailableStock();
    if (stock === 0) return smartSendPhoto(ctx, "❌ Maaf, stok Gmail sedang kosong!", { ...getMainKeyboard(userId) });
    
    const currentGmailPrice = getGmailPrice();
    const cancelKeyboard = Markup.inlineKeyboard([
        [Markup.button.callback('❌ Batal', 'cancel_qty')],
        [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
    ]);
    const text =
        `✍️ <b>MASUKKAN JUMLAH GMAIL CUSTOM</b>\n${SEPARATOR_LINE}\n` +
        `📦 <b>Stok Tersedia:</b> ${stock} akun\n` +
        `💰 <b>Harga per Akun:</b> ${formatRupiah(currentGmailPrice)}\n` +
        `🎉 <b>Diskon ${DISCOUNT_PERCENT}%</b> beli ${DISCOUNT_THRESHOLD} Gmail ke atas!\n` +
        `${SEPARATOR_LINE}\n💬 <b>Ketik jumlah Gmail</b> yang ingin dibeli\n` +
        `📌 Contoh: ketik <code>${DISCOUNT_THRESHOLD}</code> untuk dapat diskon\n` +
        `📌 Contoh: ketik <code>4</code> untuk beli 4 akun\n\n❌ Klik <b>❌ Batal</b> untuk membatalkan\n${SEPARATOR_LINE}`;
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...cancelKeyboard });
    setUserState(ctx.from.id, 'input_qty');
});

bot.action(/^pay_saldo_(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const qty = Number(ctx.match[1]);
    await ctx.answerCbQuery().catch(() => {});
    await processSaldoPurchase(ctx, qty);
});

// 🔧 [v9.12] Proses pembelian pakai SALDO (dipakai tombol & jalur metode tunggal)
async function processSaldoPurchase(ctx, qty) {
    const userId = ctx.from.id;
    
    const pendingTrx = getAnyPendingPurchase(userId);
    if (pendingTrx) return smartSendPhoto(ctx, "⚠️ Kamu punya transaksi pending.", { ...getMainKeyboard(userId) });
    
    const stock = getAvailableStock();
    if (stock < qty) return smartSendPhoto(ctx, `❌ Stok tidak cukup. Sisa: ${stock}`, { ...getMainKeyboard(userId) });
    
    const currentGmailPrice = getGmailPrice();
    const discountInfo = calculateDiscount(qty, currentGmailPrice);
    const totalAmount = discountInfo.total;
    
    const userSaldo = getUserSaldo(userId);
    if (userSaldo < totalAmount) {
        return smartSendPhoto(ctx, `❌ Saldo tidak cukup! Saldo: ${formatRupiah(userSaldo)}, Tagihan: ${formatRupiah(totalAmount)}`, { ...getMainKeyboard(userId) });
    }
    
    await smartSendPhoto(ctx, "⏳ <b>Memproses pembayaran dengan saldo...</b>", { parse_mode: 'HTML' });
    
    let reservedEmailIds = [];
    try {
        const emails = reserveGmails(qty);
        if (!emails || emails.length !== qty) {
            if (emails) releaseGmails(emails.map(e => e.id));
            return smartSendPhoto(ctx, "❌ Stok baru saja habis ditangan orang lain.", { ...getMainKeyboard(userId) });
        }
        const emailIds = reservedEmailIds = emails.map(e => e.id);
        
        const success = deductUserSaldo(userId, totalAmount);
        if (!success) {
            releaseGmails(emailIds);
            return smartSendPhoto(ctx, "❌ Gagal memotong saldo.", { ...getMainKeyboard(userId) });
        }
        
        const orderId = `SALDO_${Date.now()}`;
        const result = db.prepare(`
            INSERT INTO gmail_purchases (buyer_id, email_id, email_ids, quantity, amount, pay_trx_id, qr_string, status, created_at, paid_at, payment_method, saldo_used)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', datetime('now'), datetime('now'), 'saldo', ?)
        `).run(userId, emailIds[0], JSON.stringify(emailIds), qty, totalAmount, orderId, 'SALDO_PAYMENT', totalAmount);
        const purchaseId = result.lastInsertRowid;
        
        markAsSolds(emailIds, Number(purchaseId));
        await checkAndRewardReferrer(userId, Number(purchaseId));
        
        // 🛡️ [GARANSI v1.1] Pembelian via saldo IKUT sistem garansi 60 menit (escrow reward worker)
        // Sebelumnya: hold tidak dibuat & purchase_id tidak tersimpan -> klaim garansi tidak bisa diproses
        try { createHoldsForPurchase({ id: Number(purchaseId), buyer_id: userId }, emails); } catch (e) {}

        // 🛡️ [GARANSI v2 SATU-SATU] Struk SATU-PER-SATU: 1 pesan per akun + tombol Done/Garansi sendiri
        const purchaseRow = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(purchaseId));
        const saldoInfo = { deducted: totalAmount, remaining: getUserSaldo(userId) };
        const lastReceipt = await sendAccountReceipts(userId, purchaseRow || { id: Number(purchaseId), amount: totalAmount, payment_method: 'saldo' }, emails, { saldoInfo });
        if (lastReceipt) userActiveMsg.set(userId, lastReceipt.message_id);
        
        const adminText = `💎 <b>GMAIL TERJUAL (SALDO)</b>\n🆔 Purchase: #${purchaseId}\n👤 Buyer: ${userId}\n📦 Qty: ${emails.length} Akun\n💰 ${formatRupiah(totalAmount)} (Saldo)`;
        await bot.telegram.sendMessage(ADMIN_ID, adminText, { parse_mode: 'HTML' }).catch(() => {});
        
        try {
            const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(Number(purchaseId));
            const buyerInfo = await bot.telegram.getChat(userId).catch(() => ({ first_name: "User" }));
            await notifChannelPaid(purchase, buyerInfo, emails.length, emails);
        } catch(e) {}
    } catch (err) {
        if (reservedEmailIds.length > 0) releaseGmails(reservedEmailIds);
        await smartSendPhoto(ctx, "❌ Sistem error: " + err.message, { ...getMainKeyboard(userId) });
    }
}

bot.action(/^pay_qris_(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const qty = Number(ctx.match[1]);
    await ctx.answerCbQuery().catch(() => {});
    await processPurchase(ctx, qty, 'qris');
});

bot.action(/^pay_tsp_(\d+)$/, async (ctx) => {
    const userId = ctx.from.id;
    const qty = Number(ctx.match[1]);
    await ctx.answerCbQuery().catch(() => {});
    await processPurchase(ctx, qty, 'qris');
});

// 🔄 Cek pembayaran APIQris pada tagihan beli Gmail (tombol di bawah QR)
bot.action(/^trx_cek_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery('🔍 Memeriksa pembayaran...').catch(() => {});
    const purchaseId = Number(ctx.match[1]);
    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ? AND buyer_id = ?`).get(purchaseId, ctx.from.id);
    if (!purchase || purchase.status !== 'pending') {
        return ctx.answerCbQuery('⚠️ Transaksi tidak ditemukan/sudah selesai.').catch(() => {});
    }
    const status = await checkApiqrisPaymentStatus(purchase.pay_trx_id).catch(() => 'pending');
    if (status === 'paid') {
        stopPolling(purchase.pay_trx_id);
        await handlePaid(purchaseId, purchase.pay_trx_id, ctx.from.id);
        return;
    }
    if (status === 'expired') {
        stopPolling(purchase.pay_trx_id);
        await handleExpired(purchaseId, purchase.pay_trx_id, ctx.from.id);
        return;
    }
    return ctx.answerCbQuery('⏳ Belum ada pembayaran masuk. Bayar dulu / tunggu deteksi otomatis.', { show_alert: true }).catch(() => {});
});

bot.action('cancel_qty', async (ctx) => {
    await ctx.answerCbQuery("✅ Dibatalkan.").catch(() => {});
    clearUserState(ctx.from.id);
    return showMainMenu(ctx);
});

bot.action('send_main_menu', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showMainMenu(ctx);
});

bot.action(/^cancel_trx_(\d+)$/, async (ctx) => {
    const purchaseId = Number(ctx.match[1]);
    const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ? AND buyer_id = ?`).get(purchaseId, ctx.from.id);
    if (!purchase || purchase.status !== 'pending') {
        return ctx.answerCbQuery("⚠️ Transaksi tidak ditemukan/sudah selesai.").catch(() => {});
    }
    stopPolling(purchase.pay_trx_id);
    if (purchase.payment_method === 'apiqris' || purchase.payment_method === 'qris' || purchase.payment_method === 'tokoshopp') {
        await cancelApiqrisPayment(purchase.pay_trx_id).catch(() => {});
    }
    
    let emailIds = [];
    try { emailIds = JSON.parse(purchase.email_ids || `[${purchase.email_id}]`); } 
    catch (e) { emailIds = [purchase.email_id]; }
    releaseGmails(emailIds);
    
    db.prepare(`UPDATE gmail_purchases SET status = 'cancelled', qr_message_id = NULL, button_message_id = NULL WHERE id = ?`).run(purchaseId);
    await cleanupPaymentMessages(purchase);
    userActiveMsg.delete(ctx.from.id);
    
    await ctx.answerCbQuery("✅ Transaksi dibatalkan. Stok dikembalikan.").catch(() => {});
    await showMainMenu(ctx);
    
    try {
        const buyerInfo = await bot.telegram.getChat(ctx.from.id).catch(() => ({ first_name: "User" }));
        await notifChannelGmailCancelled(purchase, buyerInfo, 'cancelled');
    } catch(e) {}
});

// ======================================================
// 🛡️ [GARANSI v1.0] TOMBOL DONE & MINTA GARANSI (SISI PEMBELI)
// ======================================================
bot.action('grw_noop', async (ctx) => { await ctx.answerCbQuery('ℹ️ Status garansi ini sudah final.').catch(() => {}); });

// ---------- ✅ DONE: pembeli konfirmasi akun aman -> reward worker langsung cair ----------
bot.action(/^grw_done_(\d+)$/, async (ctx) => {
    try {
        const purchaseId = Number(ctx.match[1]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase || purchase.buyer_id !== ctx.from.id) {
            return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        const holds = getPurchaseHolds(purchaseId);
        const state = getGaransiState(holds);
        if (state === 'none') {
            return ctx.answerCbQuery('⚠️ Data garansi tidak tersedia (masa garansi sudah lewat).', { show_alert: true }).catch(() => {});
        }
        if (state === 'claimed') {
            return ctx.answerCbQuery('⏳ Klaim garansi sedang diproses admin. Tunggu keputusan admin ya.', { show_alert: true }).catch(() => {});
        }
        if (state === 'resolved') {
            return ctx.answerCbQuery('ℹ️ Garansi ini sudah selesai sebelumnya.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        const upd = db.prepare(`UPDATE reward_holds SET status = 'release_requested', done_at = ? WHERE purchase_id = ? AND status = 'holding'`);
        upd.run(now, purchaseId);
        try { globalThis.__REWARD_DUMP_CEPAT && globalThis.__REWARD_DUMP_CEPAT('done-pembeli (semua akun order)'); } catch (eDump) {} // 🟩 REWARD-CEPAT: push dump seketika — saldo web worker cair detik ini juga
        await ctx.answerCbQuery('✅ Done! Terima kasih. Reward seller sedang diproses.').catch(() => {});
        await __editGaransiReceipt(purchaseId, 'released_done');
        console.log(`🛡️ [GARANSI] Pembeli ${ctx.from.id} klik DONE untuk purchase #${purchaseId} -> reward cair cepat.`);
    } catch (e) {
        console.error('🛡️ [GARANSI] grw_done error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- 🛡️ MINTA GARANSI: pembeli klik -> diminta kirim bukti ----------
bot.action(/^grw_claim_(\d+)$/, async (ctx) => {
    try {
        const purchaseId = Number(ctx.match[1]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase || purchase.buyer_id !== ctx.from.id) {
            return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        const holds = getPurchaseHolds(purchaseId);
        const state = getGaransiState(holds);
        if (state === 'none') {
            return ctx.answerCbQuery('⚠️ Data garansi order ini tidak tersedia (order lama / sudah diproses).', { show_alert: true }).catch(() => {});
        }
        if (state === 'claimed') {
            return ctx.answerCbQuery('⏳ Kamu sudah mengirim klaim garansi. Tunggu keputusan admin ya.', { show_alert: true }).catch(() => {});
        }
        if (state === 'resolved') {
            return ctx.answerCbQuery('ℹ️ Garansi ini sudah selesai sebelumnya.', { show_alert: true }).catch(() => {});
        }
        // Cek masa garansi masih berjalan (hold_until belum lewat)
        // 🛡️ [FIX GARANSI v3] pakai isHoldExpired (punya fallback kalau hold_until kosong/rusak)
        const activeHold = holds.find(h => h.status === 'holding');
        if (activeHold && isHoldExpired(activeHold)) {
            return ctx.answerCbQuery(`⏰ Masa garansi ${getGaransiMinutes()} menit sudah berakhir.`, { show_alert: true }).catch(() => {});
        }
        setUserState(ctx.from.id, 'garansi_proof', purchaseId);
        await ctx.answerCbQuery().catch(() => {});
        await ctx.reply(
            `${SEPARATOR_BOLD}\n🛡️ <b>MINTA GARANSI — PURCHASE #${purchaseId}</b>\n${SEPARATOR_BOLD}\n\n` +
            `📝 <b>Jelaskan masalah akun kamu</b> dengan jelas, contoh:\n` +
            `├ Tidak bisa login / password salah\n` +
            `├ Akun diambil kembali oleh penjual\n` +
            `└ Akun diminta verifikasi aneh, dll.\n\n` +
            `📸 Kamu juga bisa kirim <b>foto/screenshot bukti</b> (boleh dengan caption).\n\n` +
            `⚡ <b>Refund OTOMATIS</b> — begitu klaim terkirim, uang langsung kembali ke saldo kamu (tanpa nunggu admin).\n\n` +
            `⏰ Klaim hanya berlaku selama masa garansi <b>${getGaransiMinutes()} menit</b>.\n` +
            `❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.\n${SEPARATOR_BOLD}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('❌ Batal', 'cancel_input')]
                ])
            }
        ).catch(() => {});
    } catch (e) {
        console.error('🛡️ [GARANSI] grw_claim error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ======================================================
// 🛡️ [GARANSI v2 SATU-SATU] TOMBOL PER AKUN
// grw_done_{purchaseId}_{holdId} & grw_claim_{purchaseId}_{holdId}
// Done / Klaim hanya berlaku untuk 1 akun (1 hold), bukan seluruh order.
// ======================================================

// ---------- ✅ DONE PER AKUN: konfirmasi 1 akun aman -> reward hold akun itu yang cair ----------
bot.action(/^grw_done_(\d+)_(\d+)$/, async (ctx) => {
    try {
        const purchaseId = Number(ctx.match[1]);
        const holdId = Number(ctx.match[2]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase || purchase.buyer_id !== ctx.from.id) {
            return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        const hold = getHoldById(holdId);
        if (!hold || Number(hold.purchase_id) !== purchaseId) {
            return ctx.answerCbQuery('❌ Data garansi akun ini tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        if (hold.status === 'claimed') {
            return ctx.answerCbQuery('⏳ Klaim garansi akun ini sedang diproses admin.', { show_alert: true }).catch(() => {});
        }
        if (hold.status !== 'holding') {
            return ctx.answerCbQuery('ℹ️ Garansi akun ini sudah selesai/final sebelumnya.', { show_alert: true }).catch(() => {});
        }
        if (isHoldExpired(hold)) {
            return ctx.answerCbQuery('⏰ Masa garansi akun ini sudah berakhir.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        db.prepare(`UPDATE reward_holds SET status = 'release_requested', done_at = ? WHERE id = ? AND status = 'holding'`).run(now, holdId);
        try { globalThis.__REWARD_DUMP_CEPAT && globalThis.__REWARD_DUMP_CEPAT('done-pembeli (satu akun)'); } catch (eDump) {} // 🟩 REWARD-CEPAT: push dump seketika — saldo web worker cair detik ini juga
        await ctx.answerCbQuery('✅ Done untuk akun ini! Terima kasih.').catch(() => {});
        await __editGaransiReceipt(hold, 'released_done');
        console.log(`🛡️ [GARANSI v2] Pembeli ${ctx.from.id} klik DONE (satu-satu) utk akun hold #${holdId} order #${purchaseId}.`);
    } catch (e) {
        console.error('🛡️ [GARANSI v2] grw_done per-akun error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- 🛡️ MINTA GARANSI PER AKUN: klaim hanya untuk 1 akun ----------
bot.action(/^grw_claim_(\d+)_(\d+)$/, async (ctx) => {
    try {
        const purchaseId = Number(ctx.match[1]);
        const holdId = Number(ctx.match[2]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase || purchase.buyer_id !== ctx.from.id) {
            return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        const hold = getHoldById(holdId);
        if (!hold || Number(hold.purchase_id) !== purchaseId) {
            return ctx.answerCbQuery('❌ Data garansi akun ini tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        if (hold.status === 'claimed') {
            return ctx.answerCbQuery('⏳ Klaim akun ini sudah dikirim. Tunggu keputusan admin ya.', { show_alert: true }).catch(() => {});
        }
        if (hold.status !== 'holding') {
            return ctx.answerCbQuery('ℹ️ Garansi akun ini sudah selesai/final sebelumnya.', { show_alert: true }).catch(() => {});
        }
        if (isHoldExpired(hold)) {
            return ctx.answerCbQuery('⏰ Masa garansi akun ini sudah berakhir.', { show_alert: true }).catch(() => {});
        }
        const em = getHoldEmail(hold);
        setUserState(ctx.from.id, 'garansi_proof_hold', holdId);
        await ctx.answerCbQuery().catch(() => {});
        await ctx.reply(
            `${SEPARATOR_BOLD}\n🛡️ <b>MINTA GARANSI — 1 AKUN</b>\n${SEPARATOR_BOLD}\n\n` +
            `📧 <b>Akun yang diklaim:</b> <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code>\n` +
            `🧾 Order: #${purchaseId} (klaim hanya untuk akun ini)\n\n` +
            `📝 <b>Jelaskan masalah akun ini</b> dengan jelas, contoh:\n` +
            `├ Tidak bisa login / password salah\n` +
            `├ Akun diambil kembali oleh penjual\n` +
            `└ Akun diminta verifikasi aneh, dll.\n\n` +
            `📸 Kamu juga bisa kirim <b>foto/screenshot bukti</b> (boleh dengan caption).\n\n` +
            `⚡ <b>Refund OTOMATIS</b> — begitu klaim terkirim, uang langsung kembali ke saldo kamu (tanpa nunggu admin).\n\n` +
            `⏰ Klaim hanya berlaku selama masa garansi <b>${getGaransiMinutes()} menit</b>.\n` +
            `❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.\n${SEPARATOR_BOLD}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('❌ Batal', 'cancel_input')]
                ])
            }
        ).catch(() => {});
    } catch (e) {
        console.error('🛡️ [GARANSI v2] grw_claim per-akun error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- Proses bukti klaim PER AKUN (teks / foto) ----------
async function submitGaransiHoldClaim(ctx, holdId, proof) {
    try {
        const userId = ctx.from.id;
        const hold = getHoldById(holdId);
        if (!hold) return ctx.reply('❌ Data garansi tidak ditemukan.', { parse_mode: 'HTML' }).catch(() => {});
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(hold.purchase_id);
        if (!purchase || purchase.buyer_id !== userId) {
            return ctx.reply('❌ Purchase tidak ditemukan.', { parse_mode: 'HTML' }).catch(() => {});
        }
        if (hold.status === 'claimed') {
            return ctx.reply('⏳ Klaim akun ini sudah pernah dikirim. Tunggu keputusan admin.', { parse_mode: 'HTML' }).catch(() => {});
        }
        if (hold.status !== 'holding') {
            return ctx.reply('⏰ Masa garansi akun ini sudah berakhir / sudah final, klaim tidak bisa diproses.', { parse_mode: 'HTML' }).catch(() => {});
        }
        if (isHoldExpired(hold)) {
            return ctx.reply('⏰ Masa garansi akun ini sudah berakhir, klaim tidak bisa diproses.', { parse_mode: 'HTML' }).catch(() => {});
        }

        const now = new Date().toISOString();
        // 🟩 [AUTO-REFUND] (REQ-OWNER 2026-12-21): "otomatis refund akun ini
        //    tanpa harus admin manual klik — semuanya otomatis tanpa manual".
        //    Klaim pembeli LANGSUNG DIKABULKAN otomatis, tanpa tombol admin:
        //      1) hold -> 'cancel_requested' → bot utama otomatis menghanguskan
        //         reward seller + menandai gmail Rejected (alasan = keluhan)
        //         + notif worker; webgmail ikut "Tidak Terjual + Alasan".
        //      2) Refund harga 1 akun LANGSUNG masuk saldo pembeli di sini.
        //      3) Admin & pembeli tetap dinotifikasi (kartu FYI tanpa tombol).
        //    Bukti/keluhan TETAP diminta → dipakai sebagai ALASAN yang tampil.
        const claimText = proof.text || '(tanpa deskripsi teks)';
        const upd = db.prepare(`UPDATE reward_holds SET status = 'cancel_requested', claim_text = ?, claim_at = ?, resolved_at = ? WHERE id = ? AND status = 'holding'`);
        upd.run(claimText, now, now, holdId);
        if (upd.changes === 0) {
            return ctx.reply('⏰ Masa garansi akun ini sudah berakhir, klaim tidak bisa diproses.', { parse_mode: 'HTML' }).catch(() => {});
        }

        const em = getHoldEmail(hold);

        // 💸 AUTO-REFUND langsung — tanpa nunggu admin
        const refundAmount = getPerAccountRefund(purchase);
        if (refundAmount > 0) {
            try { db.prepare(`INSERT OR IGNORE INTO bot_users (user_id, first_name, saldo) VALUES (?, 'Buyer', 0)`).run(purchase.buyer_id); } catch (e) {}
            addUserSaldo(purchase.buyer_id, refundAmount);
        }

        // Kirim foto bukti (jika ada) + kartu INFO ke ADMIN — TANPA tombol
        // (keputusan sudah otomatis, admin hanya menerima pemberitahuan)
        if (proof.fileId) {
            await bot.telegram.sendPhoto(ADMIN_ID, proof.fileId, { caption: `📎 Foto bukti klaim garansi 1 akun (hold #${holdId}, order #${purchase.id})` }).catch(() => {});
        }

        let buyerName = 'User';
        try { const c = await bot.telegram.getChat(userId); buyerName = c.first_name || c.username || 'User'; } catch (e) {}

        const card =
            `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI 1 AKUN — AUTO-REFUND OTOMATIS 💸</b> #${purchase.id}\n${SEPARATOR_BOLD}\n\n` +
            `🆔 <b>Order:</b> #${purchase.id} (klaim per akun)\n` +
            `👤 <b>Pembeli:</b> ${escapeHtml(buyerName)} (<code>${userId}</code>)\n` +
            `📧 <b>Akun yang diklaim:</b>\n├ 📧 <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code>\n└ 🔑 <code>${escapeHtml(em ? em.password : '-')}</code>\n\n` +
            `📝 <b>Keluhan Pembeli:</b>\n"${escapeHtml(claimText)}"\n\n` +
            `💸 <b>Refund ${formatRupiah(refundAmount)}</b> LANGSUNG masuk saldo pembeli (otomatis)\n` +
            `❌ Reward seller akun ini otomatis <b>HANGUS</b> + gmail ditolak (tidak terjual)\n` +
            `⏳ <b>Klaim masuk:</b> ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
            `📌 Tanpa klik admin — klaim dikabulkan OTOMATIS (permintaan owner).\n` +
            `📌 Akun lain dalam order #${purchase.id} TIDAK terpengaruh.\n${SEPARATOR_BOLD}`;
        await bot.telegram.sendMessage(ADMIN_ID, card, { parse_mode: 'HTML' }).catch(() => {});

        await ctx.reply(
            `${SEPARATOR_BOLD}\n✅ <b>REFUND OTOMATIS DIPROSES!</b>\n${SEPARATOR_BOLD}\n\n` +
            `🛡️ Akun: <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code> (Order #${purchase.id})\n` +
            `💸 Refund <b>${formatRupiah(refundAmount)}</b> LANGSUNG masuk saldo kamu.\n` +
            `💎 Saldo bisa langsung dipakai beli akun lagi.\n` +
            `📌 Akun lain di order yang sama <b>tidak terpengaruh</b>.\n${SEPARATOR_BOLD}`,
            { parse_mode: 'HTML' }
        ).catch(() => {});
        // 📢 [NOTIF REFUND] notif refund ke pembeli (dedup anti dobel dgn struk)
        await notifyRefundToUser(purchase, refundAmount,
            { perAccount: true, email: em ? em.email : null, dedupKey: `h${holdId}` });
        await __editGaransiReceipt(hold, 'cancelled', formatRupiah(refundAmount));
        try { globalThis.__REWARD_DUMP_CEPAT && globalThis.__REWARD_DUMP_CEPAT('auto-refund garansi 1 akun (buyer bot)'); } catch (eDump) {}
        console.log(`🛡️ [GARANSI v2 AUTO] Klaim per-akun hold #${holdId} order #${purchase.id} dari buyer ${userId} -> AUTO-REFUND ${refundAmount} (tanpa admin).`);
    } catch (e) {
        console.error('🛡️ [GARANSI v2] submitGaransiHoldClaim error:', e.message);
        ctx.reply('⚠️ Gagal mengirim klaim. Coba lagi.', { parse_mode: 'HTML' }).catch(() => {});
    }
}

// ---------- ⚖️ ADMIN PER AKUN: KABULKAN klaim (💸 Refund Akun Ini) ----------
// Hanya akun yang diklaim: reward seller akun itu hangus + gmail itu dihapus + refund harga 1 akun
bot.action(/^grw_apr_(\d+)_(\d+)$/, async (ctx) => {
    try {
        if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true }).catch(() => {});
        const purchaseId = Number(ctx.match[1]);
        const holdId = Number(ctx.match[2]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase) return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        const hold = getHoldById(holdId);
        if (!hold || Number(hold.purchase_id) !== purchaseId) {
            return ctx.answerCbQuery('❌ Data garansi akun tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        if (hold.status !== 'claimed') {
            return ctx.answerCbQuery('ℹ️ Klaim akun ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        const upd = db.prepare(`UPDATE reward_holds SET status = 'cancel_requested', resolved_at = ? WHERE id = ? AND status = 'claimed'`);
        upd.run(now, holdId);
        if (upd.changes === 0) {
            return ctx.answerCbQuery('ℹ️ Klaim ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }

        // 💸 Refund HANYA harga 1 akun ini ke saldo pembeli (bot toko)
        const refundAmount = getPerAccountRefund(purchase);
        if (refundAmount > 0) {
            try { db.prepare(`INSERT OR IGNORE INTO bot_users (user_id, first_name, saldo) VALUES (?, 'Buyer', 0)`).run(purchase.buyer_id); } catch (e) {}
            addUserSaldo(purchase.buyer_id, refundAmount);
        }

        await ctx.answerCbQuery('💸 Klaim akun ini dikabulkan — refund 1 akun dikirim.').catch(() => {});
        const em = getHoldEmail(hold);
        // Update kartu admin
        try {
            await ctx.editMessageText(
                `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI 1 AKUN #${purchase.id} — DIKABULKAN 💸</b>\n${SEPARATOR_BOLD}\n\n` +
                `👤 Pembeli: <code>${purchase.buyer_id}</code>\n` +
                `📧 Akun: <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code>\n` +
                `💰 Refund: <b>${formatRupiah(refundAmount)}</b> (harga 1 akun) -> saldo pembeli (otomatis)\n` +
                `❌ Reward seller akun ini: <b>HANGUS</b> (tidak dibayar)\n` +
                `🗑️ Gmail ini: keluar dari stok (Rejected — tidak terjual)\n` +
                `📅 Keputusan: ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
                `📌 Akun lain dalam order #${purchase.id} TIDAK terpengaruh.\n` +
                `📌 Bot utama otomatis menghanguskan reward & menghapus gmail ini dari stok.\n${SEPARATOR_BOLD}`,
                { parse_mode: 'HTML' }
            );
        } catch (e) {}
        // 📢 [NOTIF REFUND] Kabari pembeli: refund masuk saldo (ada dedup anti dobel,
        // jadi saat __editGaransiReceipt dipanggil di bawah, pembeli tidak dinotifikasi 2x)
        await notifyRefundToUser(purchase, refundAmount,
            { perAccount: true, email: em ? em.email : null, dedupKey: `h${holdId}` });
        await __editGaransiReceipt(hold, 'cancelled', formatRupiah(refundAmount));
        console.log(`🛡️ [GARANSI v2] Admin KABULKAN klaim 1 akun (hold #${holdId}) order #${purchaseId}. Refund ${refundAmount} ke buyer ${purchase.buyer_id}.`);
    } catch (e) {
        console.error('🛡️ [GARANSI v2] grw_apr per-akun error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- ⚖️ ADMIN PER AKUN: TOLAK klaim (✅ Reward Cair) ----------
// Klaim akun ini tidak valid -> reward seller akun itu cair normal, akun tetap terjual
bot.action(/^grw_rej_(\d+)_(\d+)$/, async (ctx) => {
    try {
        if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true }).catch(() => {});
        const purchaseId = Number(ctx.match[1]);
        const holdId = Number(ctx.match[2]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase) return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        const hold = getHoldById(holdId);
        if (!hold || Number(hold.purchase_id) !== purchaseId) {
            return ctx.answerCbQuery('❌ Data garansi akun tidak ditemukan.', { show_alert: true }).catch(() => {});
        }
        if (hold.status !== 'claimed') {
            return ctx.answerCbQuery('ℹ️ Klaim akun ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        const upd = db.prepare(`UPDATE reward_holds SET status = 'release_requested', resolved_at = ? WHERE id = ? AND status = 'claimed'`);
        upd.run(now, holdId);
        if (upd.changes === 0) {
            return ctx.answerCbQuery('ℹ️ Klaim ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }

        await ctx.answerCbQuery('❌ Klaim akun ini ditolak — reward seller dicairkan.').catch(() => {});
        const em = getHoldEmail(hold);
        try {
            await ctx.editMessageText(
                `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI 1 AKUN #${purchase.id} — DITOLAK ❌</b>\n${SEPARATOR_BOLD}\n\n` +
                `👤 Pembeli: <code>${purchase.buyer_id}</code>\n` +
                `📧 Akun: <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code>\n` +
                `✅ Reward seller akun ini: <b>CAIR NORMAL</b> (klaim tidak valid)\n` +
                `📅 Keputusan: ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
                `📌 Akun lain dalam order #${purchase.id} TIDAK terpengaruh.\n` +
                `📌 Seller otomatis dinotifikasi oleh bot utama.\n${SEPARATOR_BOLD}`,
                { parse_mode: 'HTML' }
            );
        } catch (e) {}
        await bot.telegram.sendMessage(purchase.buyer_id,
            `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI 1 AKUN DITOLAK ADMIN</b> ❌\n${SEPARATOR_BOLD}\n\n` +
            `🆔 Order: #${purchaseId}\n` +
            `📧 Akun: <code>${escapeHtml(em ? em.email : ('#' + hold.email_id))}</code>\n` +
            `📌 Setelah pemeriksaan, klaim akun ini dinyatakan <b>tidak valid</b>.\n` +
            `📌 Akun lain dalam order ini tetap aman & garansinya tetap berjalan.\n` +
            `💬 Jika keberatan, hubungi admin: ${ADMIN_LINK}\n${SEPARATOR_BOLD}`,
            { parse_mode: 'HTML' }
        ).catch(() => {});
        await __editGaransiReceipt(hold, 'released_reject');
        console.log(`🛡️ [GARANSI v2] Admin TOLAK klaim 1 akun (hold #${holdId}) order #${purchaseId}. Reward seller dicairkan.`);
    } catch (e) {
        console.error('🛡️ [GARANSI v2] grw_rej per-akun error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- Proses bukti klaim (teks / foto) dari pembeli ----------
async function submitGaransiClaim(ctx, purchaseId, proof) {
    try {
        const userId = ctx.from.id;
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase || purchase.buyer_id !== userId) {
            return ctx.reply('❌ Purchase tidak ditemukan.', { parse_mode: 'HTML' }).catch(() => {});
        }
        const holds = getPurchaseHolds(purchaseId);
        const claimable = holds.filter(h => h.status === 'holding');
        if (claimable.length === 0) {
            const state = getGaransiState(holds);
            const msg = state === 'claimed' ? '⏳ Klaim garansi sudah pernah dikirim. Tunggu keputusan admin.'
                : state === 'none' ? '⚠️ Data garansi tidak tersedia untuk order ini (order lama / sudah diproses).'
                : state === 'resolved' ? 'ℹ️ Garansi ini sudah selesai sebelumnya.'
                : '⏰ Masa garansi sudah berakhir, klaim tidak bisa diproses.';
            return ctx.reply(msg, { parse_mode: 'HTML' }).catch(() => {});
        }
        const now = new Date().toISOString();
        // 🟩 [AUTO-REFUND] (REQ-OWNER 2026-12-21): klaim order-level juga
        //    LANGSUNG DIKABULKAN otomatis — refund penuh tanpa klik admin.
        const claimText = proof.text || '(tanpa deskripsi teks)';
        const upd = db.prepare(`UPDATE reward_holds SET status = 'cancel_requested', claim_text = ?, claim_at = ?, resolved_at = ? WHERE purchase_id = ? AND status = 'holding'`);
        upd.run(claimText, now, now, purchaseId);

        // 💸 AUTO-REFUND penuh harga order ke saldo pembeli (langsung otomatis)
        const refundAmount = Number(purchase.amount) || 0;
        if (refundAmount > 0) {
            try { db.prepare(`INSERT OR IGNORE INTO bot_users (user_id, first_name, saldo) VALUES (?, 'Buyer', 0)`).run(purchase.buyer_id); } catch (e) {}
            addUserSaldo(purchase.buyer_id, refundAmount);
        }

        // Kirim foto bukti (jika ada) + kartu INFO ke ADMIN — TANPA tombol
        if (proof.fileId) {
            await bot.telegram.sendPhoto(ADMIN_ID, proof.fileId, { caption: `📎 Foto bukti klaim garansi purchase #${purchaseId}` }).catch(() => {});
        }

        let accList = '';
        for (const h of holds) {
            const em = db.prepare(`SELECT * FROM emails WHERE id = ?`).get(h.email_id);
            if (em) accList += `├ 📧 <code>${escapeHtml(em.email)}</code> | 🔑 <code>${escapeHtml(em.password)}</code>\n`;
        }
        let buyerName = 'User';
        try { const c = await bot.telegram.getChat(userId); buyerName = c.first_name || c.username || 'User'; } catch (e) {}

        const card =
            `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI — AUTO-REFUND OTOMATIS 💸</b> #${purchaseId}\n${SEPARATOR_BOLD}\n\n` +
            `🆔 <b>Purchase:</b> #${purchase.id}\n` +
            `👤 <b>Pembeli:</b> ${escapeHtml(buyerName)} (<code>${userId}</code>)\n` +
            `📦 <b>Qty:</b> ${purchase.quantity || 1} akun | 💰 <b>Total:</b> ${formatRupiah(purchase.amount)}\n\n` +
            `📧 <b>Akun dibeli:</b>\n${accList || '└ -\n'}` +
            `📝 <b>Keluhan Pembeli:</b>\n"${escapeHtml(claimText)}"\n\n` +
            `💸 <b>Refund ${formatRupiah(refundAmount)}</b> LANGSUNG masuk saldo pembeli (otomatis)\n` +
            `❌ Reward seller otomatis <b>HANGUS</b> + gmail ditolak (tidak terjual)\n` +
            `⏳ <b>Klaim masuk:</b> ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
            `📌 Tanpa klik admin — klaim dikabulkan OTOMATIS (permintaan owner).\n${SEPARATOR_BOLD}`;
        await bot.telegram.sendMessage(ADMIN_ID, card, { parse_mode: 'HTML' }).catch(() => {});

        await ctx.reply(
            `${SEPARATOR_BOLD}\n✅ <b>REFUND OTOMATIS DIPROSES!</b>\n${SEPARATOR_BOLD}\n\n` +
            `🛡️ Purchase #${purchaseId}\n` +
            `💸 Refund <b>${formatRupiah(refundAmount)}</b> LANGSUNG masuk saldo kamu.\n` +
            `💎 Saldo bisa langsung dipakai beli akun lagi.\n${SEPARATOR_BOLD}`,
            { parse_mode: 'HTML' }
        ).catch(() => {});
        // 📢 [NOTIF REFUND] notif refund ke pembeli (dedup anti dobel dgn struk)
        await notifyRefundToUser(purchase, refundAmount, { dedupKey: `p${purchaseId}` });
        await __editGaransiReceipt(purchaseId, 'cancelled', formatRupiah(refundAmount));
        try { globalThis.__REWARD_DUMP_CEPAT && globalThis.__REWARD_DUMP_CEPAT('auto-refund garansi order (buyer bot)'); } catch (eDump) {}
        console.log(`🛡️ [GARANSI AUTO] Klaim purchase #${purchaseId} dari buyer ${userId} -> AUTO-REFUND ${refundAmount} (tanpa admin).`);
    } catch (e) {
        console.error('🛡️ [GARANSI] submitGaransiClaim error:', e.message);
        ctx.reply('⚠️ Gagal mengirim klaim. Coba lagi.', { parse_mode: 'HTML' }).catch(() => {});
    }
}

// ---------- ⚖️ ADMIN: KABULKAN klaim (💸 Refund Pembeli) ----------
// Konsekuensi: reward seller HANGUS + gmail DIHAPUS dari stok + harga di-refund jadi saldo pembeli
bot.action(/^grw_apr_(\d+)$/, async (ctx) => {
    try {
        if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true }).catch(() => {});
        const purchaseId = Number(ctx.match[1]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase) return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        const holds = getPurchaseHolds(purchaseId);
        const claimed = holds.filter(h => h.status === 'claimed');
        if (claimed.length === 0) {
            return ctx.answerCbQuery('ℹ️ Klaim ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        const upd = db.prepare(`UPDATE reward_holds SET status = 'cancel_requested', resolved_at = ? WHERE purchase_id = ? AND status = 'claimed'`);
        upd.run(now, purchaseId);

        // 💸 Refund harga pembelian ke saldo pembeli (bot toko)
        const refundAmount = Number(purchase.amount) || 0;
        if (refundAmount > 0) {
            try { db.prepare(`INSERT OR IGNORE INTO bot_users (user_id, first_name, saldo) VALUES (?, 'Buyer', 0)`).run(purchase.buyer_id); } catch (e) {}
            addUserSaldo(purchase.buyer_id, refundAmount);
        }

        await ctx.answerCbQuery('💸 Klaim dikabulkan — refund dikirim, gmail dihapus.').catch(() => {});
        // Update kartu admin
        try {
            await ctx.editMessageText(
                `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI #${purchaseId} — DIKABULKAN 💸</b>\n${SEPARATOR_BOLD}\n\n` +
                `👤 Pembeli: <code>${purchase.buyer_id}</code>\n` +
                `💰 Refund: <b>${formatRupiah(refundAmount)}</b> -> saldo pembeli (otomatis)\n` +
                `❌ Reward seller: <b>HANGUS</b> (tidak dibayar)\n` +
                `🗑️ Gmail terkait: keluar dari stok (Rejected — tidak terjual)\n` +
                `📅 Keputusan: ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
                `📌 Bot utama otomatis menghanguskan reward & menghapus gmail dari stok.\n` +
                `📌 Pembeli bisa langsung beli lagi memakai saldo.\n${SEPARATOR_BOLD}`,
                { parse_mode: 'HTML' }
            );
        } catch (e) {}
        // 📢 [NOTIF REFUND] Kabari pembeli: refund penuh masuk saldo (ada dedup anti dobel,
        // jadi saat __editGaransiReceipt dipanggil di bawah, pembeli tidak dinotifikasi 2x)
        await notifyRefundToUser(purchase, refundAmount, { dedupKey: `p${purchaseId}` });
        await __editGaransiReceipt(purchaseId, 'cancelled', formatRupiah(refundAmount));
        console.log(`🛡️ [GARANSI] Admin KABULKAN klaim #${purchaseId}. Refund ${refundAmount} ke saldo buyer ${purchase.buyer_id}. Reward seller hangus + gmail dihapus.`);
    } catch (e) {
        console.error('🛡️ [GARANSI] grw_apr error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ---------- ⚖️ ADMIN: TOLAK klaim (✅ Reward Cair) ----------
// Klaim tidak valid -> reward seller cair normal, gmail tetap terjual
bot.action(/^grw_rej_(\d+)$/, async (ctx) => {
    try {
        if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true }).catch(() => {});
        const purchaseId = Number(ctx.match[1]);
        const purchase = db.prepare(`SELECT * FROM gmail_purchases WHERE id = ?`).get(purchaseId);
        if (!purchase) return ctx.answerCbQuery('❌ Purchase tidak ditemukan.', { show_alert: true }).catch(() => {});
        const holds = getPurchaseHolds(purchaseId);
        const claimed = holds.filter(h => h.status === 'claimed');
        if (claimed.length === 0) {
            return ctx.answerCbQuery('ℹ️ Klaim ini sudah diputuskan sebelumnya.', { show_alert: true }).catch(() => {});
        }
        const now = new Date().toISOString();
        const upd = db.prepare(`UPDATE reward_holds SET status = 'release_requested', resolved_at = ? WHERE purchase_id = ? AND status = 'claimed'`);
        upd.run(now, purchaseId);

        await ctx.answerCbQuery('❌ Garansi ditolak — reward seller dicairkan.').catch(() => {});
        try {
            await ctx.editMessageText(
                `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI #${purchaseId} — DITOLAK ❌</b>\n${SEPARATOR_BOLD}\n\n` +
                `👤 Pembeli: <code>${purchase.buyer_id}</code>\n` +
                `✅ Reward seller: <b>CAIR NORMAL</b> (klaim tidak valid)\n` +
                `📅 Keputusan: ${escapeHtml(now.replace('T', ' ').substring(0, 19))} UTC\n\n` +
                `📌 Seller otomatis dinotifikasi oleh bot utama.\n${SEPARATOR_BOLD}`,
                { parse_mode: 'HTML' }
            );
        } catch (e) {}
        await bot.telegram.sendMessage(purchase.buyer_id,
            `${SEPARATOR_BOLD}\n🛡️ <b>KLAIM GARANSI DITOLAK ADMIN</b> ❌\n${SEPARATOR_BOLD}\n\n` +
            `🆔 Purchase: #${purchaseId}\n` +
            `📌 Setelah pemeriksaan, klaim kamu dinyatakan <b>tidak valid</b>.\n` +
            `💬 Jika keberatan, hubungi admin: ${ADMIN_LINK}\n${SEPARATOR_BOLD}`,
            { parse_mode: 'HTML' }
        ).catch(() => {});
        await __editGaransiReceipt(purchaseId, 'released_reject');
        console.log(`🛡️ [GARANSI] Admin TOLAK klaim #${purchaseId}. Reward seller dicairkan.`);
    } catch (e) {
        console.error('🛡️ [GARANSI] grw_rej error:', e.message);
        ctx.answerCbQuery('⚠️ Terjadi kesalahan.', { show_alert: true }).catch(() => {});
    }
});

// ======================================================
// RIWAYAT PEMBELIAN
// ======================================================
bot.hears('📜 Riwayat', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        await showRiwayat(ctx, 1);
    } catch (err) {}
});

bot.action(/^riwayat_p_(\d+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showRiwayat(ctx, parseInt(ctx.match[1]));
});

bot.action('close_riwayat', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showMainMenu(ctx);
});

bot.action('noop', async (ctx) => { await ctx.answerCbQuery().catch(() => {}); });

// ======================================================
// CARA BELI
// ======================================================
bot.hears('ℹ️ Cara Beli', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        await showCaraBeli(ctx);  
    } catch (err) {}
});  

// ======================================================
// 🎁 AJAK TEMAN (REFERRAL MENU)
// ======================================================
async function showReferralMenu(ctx) {
    const userId = ctx.from.id;
    const referralLink = getReferralLink(userId);
    const saldo = getUserSaldo(userId);
    const stats = getReferralStats(userId);
    
    const text = 
        `🎁 <b>AJAK TEMAN, DAPAT SALDO</b>\n${SEPARATOR_BOLD}\n` +
        `👋 Halo <b>${escapeHtml(ctx.from.first_name)}</b>!\n\n` +
        `💰 <b>Hadiah:</b> ${formatRupiah(REFERRAL_BONUS)} SETIAP KALI teman beli!\n` +
        `💎 <b>Saldo Kamu:</b> ${formatRupiah(saldo)}\n\n` +
        `📊 <b>STATISTIK REFERRAL:</b>\n├ 👥 Total Teman Diajak: <b>${stats.totalReferrals}</b>\n├ ✅ Teman Aktif Beli: <b>${stats.activeReferrals}</b>\n└ 💰 Total Saldo Didapat: <b>${formatRupiah(stats.totalEarned)}</b>\n\n` +
        `🔗 <b>LINK REFERRAL KAMU:</b>\n<code>${referralLink}</code>\n\n` +
        `📝 <b>CARA KERJA:</b>\n1️⃣ Bagikan link referral ke teman\n2️⃣ Teman klik link & mulai bot\n3️⃣ Teman melakukan pembelian Gmail\n4️⃣ Kamu otomatis dapat <b>${formatRupiah(REFERRAL_BONUS)}</b> saldo!\n5️⃣ <b>SETIAP KALI</b> teman beli Gmail lagi\n✅ <b>kamu dapat ${formatRupiah(REFERRAL_BONUS)}</b> lagi! 🔥\n\n💡 <b>Saldo bisa dipakai untuk beli Gmail!\n${SEPARATOR_LINE}</b>`;
    
    const shareText = encodeURIComponent('🔥 Yuk beli Gmail murah & aman di sini!');
    const shareKb = Markup.inlineKeyboard([
        [Markup.button.url('📤 Bagikan Link ke Teman', `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${shareText}`)],
        [Markup.button.callback('📋 Copy Link Referral', 'copy_ref_link')],
        [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
    ]);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...shareKb });
}
bot.hears('🎁 Ajak Teman', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        await showReferralMenu(ctx);
    } catch (err) {}
});

bot.action('goto_referral', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showReferralMenu(ctx);
});

bot.action('copy_ref_link', async (ctx) => {
    const link = getReferralLink(ctx.from.id);
    await ctx.answerCbQuery("📋 Link disalin! Cek pesan di bawah.", { show_alert: true }).catch(() => {});
    await ctx.reply(`📋 <b>Link Referral Kamu:</b>\n\n<code>${link}</code>`, { parse_mode: 'HTML' }).catch(() => {});
});

// ======================================================
// 💎 CEK SALDO
// ======================================================
bot.hears('💎 Cek Saldo', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        
        const userId = ctx.from.id;
        const saldo = getUserSaldo(userId);
        const stats = getReferralStats(userId);
        const currentGmailPrice = getGmailPrice();
        const canBuyQty = Math.floor(saldo / currentGmailPrice);
        
        const text =
            `💎 <b>SALDO KAMU</b> ✨\n` +
            `${SEPARATOR_LINE}\n` +
            `👤 <b>Nama:</b> ${escapeHtml(ctx.from.first_name)}\n🆔 <b>ID:</b> <code>${userId}</code>\n\n` +
            `💰 <b>Saldo Saat Ini:</b> ${formatRupiah(saldo)} 💳\n` +
            `📧 <b>Harga Gmail:</b> ${formatRupiah(currentGmailPrice)}/akun 💵\n` +
            `🛒 <b>Bisa Beli:</b> ${canBuyQty} Gmail 🔥\n\n` +
            `📊 <b>RINCIAN REFERRAL</b> 🎁\n👥 <b>Total Teman Diajak:</b> ${stats.totalReferrals}\n✅ <b>Teman Aktif Beli:</b> ${stats.activeReferrals} 💳\n💰 <b>Total Saldo Didapat:</b> ${formatRupiah(stats.totalEarned)} 💎\n\n` +
            `💡 <b>CARA DAPAT SALDO</b> 🚀\n🔗 Ajak teman menggunakan link referral kamu!\n🎁 Dapat <b>${formatRupiah(REFERRAL_BONUS)} tiap teman membeli Gmail! 📧\n${SEPARATOR_LINE}</b>`;
        
        const inlineKb = Markup.inlineKeyboard([
            [Markup.button.callback('💎 Topup Saldo', 'topup_saldo')],
            [Markup.button.callback('🎁 Ajak Teman', 'goto_referral')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ]);
        await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...inlineKb });
    } catch (err) {}
});

// ======================================================
// 📡 UPTIME BOT
// ======================================================
bot.hears('📡 Uptime Bot', async (ctx) => {
    try {
        clearUserState(ctx.from.id);
        const joined = await isMemberChannel(ctx.from.id);
        if (!joined) return sendJoinWarning(ctx);
        
        const uptimeMs = Date.now() - BOT_START_TIME;
        const seconds = Math.floor(uptimeMs / 1000);
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        let uptimeText = '';
        if (days > 0) uptimeText += `${days} hari, `;
        if (hours > 0) uptimeText += `${hours} jam, `;
        if (minutes > 0) uptimeText += `${minutes} menit, `;
        uptimeText += `${secs} detik`;
        
        const stock = getAvailableStock();
        const totalUsers = db.prepare(`SELECT COUNT(*) as count FROM bot_users`).get().count;
        const totalTransactions = db.prepare(`SELECT COUNT(*) as count FROM gmail_purchases`).get().count;
        const successTransactions = db.prepare(`SELECT COUNT(*) as count FROM gmail_purchases WHERE status = 'paid'`).get().count;
        const memoryUsage = process.memoryUsage();
        const ramMB = (memoryUsage.rss / 1024 / 1024).toFixed(2);
        
        const text = 
            `📡 <b>UPTIME BOT STATUS</b>\n${SEPARATOR_BOLD}\n🟢 <b>Status:</b> ONLINE ✅\n⏱️ <b>Uptime:</b> ${uptimeText}\n` +
            `💾 <b>RAM Usage:</b> <code>${ramMB} MB</code>\n${SEPARATOR_BOLD}\n📊 <b>STATISTIK SISTEM:</b>\n├ 📦 Stok Gmail: <b>${stock} akun</b>\n├ 👥 Total User: <b>${totalUsers} orang</b>\n├ 📜 Total Transaksi: <b>${totalTransactions} record</b>\n└ ✅ Transaksi Sukses: <b>${successTransactions} record\n${SEPARATOR_LINE}</b>`;
        
        const inlineKb = Markup.inlineKeyboard([
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ]);
        await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...inlineKb });
    } catch (err) {}
});

// ======================================================
// ADMIN & PANEL ADMIN
// ======================================================
async function handleAdminMenu(ctx) {
    try {
        const isAdmin = ctx.from.id === ADMIN_ID;
        if (isAdmin) {
            clearUserState(ctx.from.id);
            const joined = await isMemberChannel(ctx.from.id);
            if (!joined) return sendJoinWarning(ctx);
            if (!(await handleMenuAccess(ctx))) return;
            return showAdminPanel(ctx);
        }
        clearUserState(ctx.from.id);
        setUserState(ctx.from.id, 'chatting');
        const text = `💬 <b>HUBUNGI ADMIN</b>\n\nHalo <b>${escapeHtml(ctx.from.first_name)}</b>! 👋\nSilakan ketik pesan kamu di bawah.`;
        const cancelKb = Markup.inlineKeyboard([
            [Markup.button.callback('🛑 Stop Chat & Kembali ke Menu', 'stop_chat_user')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ]);
        await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...cancelKb });
    } catch (err) {}
}

bot.hears('🛠️ Panel Admin', handleAdminMenu);
bot.hears('💬 Chat Admin', handleAdminMenu);

bot.action(/^reply_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery({ text: "❌ Bukan admin!", show_alert: true }).catch(() => {});
    const targetUserId = Number(ctx.match[1]);
    setUserState(ctx.from.id, 'replying', targetUserId);
    await ctx.answerCbQuery("✍️ Ketik balasanmu sekarang!").catch(() => {});
    await ctx.reply(`✍️ <b>BALAS USER</b>\n\nKetik pesan balasan untuk user <code>${targetUserId}</code>\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
});

bot.action('reply_admin', async (ctx) => {
    if (ctx.from.id === ADMIN_ID) return;
    setUserState(ctx.from.id, 'chatting');
    await ctx.answerCbQuery("✍️ Ketik balasanmu sekarang!").catch(() => {});
    await ctx.reply(`✍️ <b>BALAS ADMIN</b>\n\nKetik pesan balasan untuk Admin\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'stop_chat_user')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
});

bot.action('stop_chat_user', async (ctx) => {
    const userId = ctx.from.id;
    clearUserState(userId);
    await ctx.answerCbQuery("🛑 Sesi chat diakhiri.").catch(() => {});
    const lastMsgId = userActiveMsg.get(userId);
    if (lastMsgId) {
        await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
        userActiveMsg.delete(userId);
    }
    return showMainMenu(ctx);
});

bot.action(/^stop_chat_admin_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery({ text: "❌ Bukan admin!", show_alert: true }).catch(() => {});
    const targetUserId = Number(ctx.match[1]);
    clearUserState(ctx.from.id);
    clearUserState(targetUserId);
    await ctx.answerCbQuery("🛑 Chat diakhiri.").catch(() => {});
    await ctx.reply("🛑 Anda telah mengakhiri sesi chat dengan user.", { parse_mode: 'HTML' });
    await bot.telegram.sendMessage(targetUserId, "🛑 Admin telah mengakhiri sesi chat. Terima kasih sudah menghubungi kami!", { parse_mode: 'HTML', ...getMainKeyboard(targetUserId) }).catch(() => {});
    return showMainMenu(ctx);
});

// ======================================================
// 🖼️ ADMIN BANNER MANAGEMENT (FIXED: HAPUS BANNER)
// ======================================================
bot.action('admin_banner_menu', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    
    const bannerInfo = getBannerInfo();
    const activeCount = Object.values(bannerInfo).filter(b => b.exists).length;
    const totalCount = Object.keys(bannerInfo).length;
    
    let text = `🖼️ <b>KELOLA BANNER (MULTI)</b>\n${SEPARATOR_BOLD}\n\n` +
        `📊 <b>STATUS BANNER:</b>\n` +
        `├ ✅ Aktif: <b>${activeCount}/${totalCount} jenis</b>\n` +
        `└ 📁 Folder: <code>banners-buyer/</code>\n\n` +
        `📋 <b>DAFTAR BANNER:</b>\n`;
    
    const buttons = [];
    let idx = 1;
    for (const [key, info] of Object.entries(bannerInfo)) {
        const status = info.exists ? '✅' : '⚠️';
        const sizeText = info.exists ? ` (${info.size} KB)` : ' (default)';
        text += `${idx}. ${status} ${info.label}${sizeText}\n   <i>${info.desc}</i>\n`;
        buttons.push([Markup.button.callback(`${info.label}`, `admin_banner_view_${key}`)]);
        idx++;
    }
    
    text += `\n${SEPARATOR_BOLD}\n💡 Klik banner untuk lihat detail & upload`;
    
    buttons.push([Markup.button.callback('🗑️ Hapus Semua Banner Custom', 'admin_banner_delete_all_confirm')]);
    buttons.push([Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')]);
    buttons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);
    
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
});

bot.action(/^admin_banner_view_(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const bannerType = ctx.match[1];
    const info = BANNER_TYPES[bannerType];
    if (!info) return ctx.answerCbQuery("❌ Tipe banner tidak ditemukan").catch(() => {});
    
    const bannerPath = getBannerPath(bannerType);
    const isCustom = fs.existsSync(path.join(BANNER_DIR, info.file));
    
    const text = `${info.label}\n${SEPARATOR_BOLD}\n\n` +
        `📝 <b>Deskripsi:</b> ${info.desc}\n` +
        `📁 <b>File:</b> <code>${info.file}</code>\n` +
        `📊 <b>Status:</b> ${isCustom ? '✅ Custom Aktif' : '⚠️ Pakai Default'}\n` +
        (isCustom ? `📦 <b>Ukuran:</b> <code>${(fs.statSync(path.join(BANNER_DIR, info.file)).size / 1024).toFixed(2)} KB</code>\n` : '') +
        `🔄 <b>Fallback:</b> ${bannerType === 'main' ? 'URL Default' : 'Banner Utama'}\n`;
    
    const buttons = [
        [Markup.button.callback('📤 Upload/Ganti Banner', `admin_banner_upload_${bannerType}`)],
        [Markup.button.callback('👁️ Lihat Banner', `admin_banner_preview_${bannerType}`)]
    ];
    if (isCustom) {
        buttons.push([Markup.button.callback('🗑️ Hapus Banner Ini', `admin_banner_delete_${bannerType}`)]);
    }
    buttons.push([Markup.button.callback('🔙 Kembali ke List Banner', 'admin_banner_menu')]);
    buttons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);
    
    await ctx.answerCbQuery().catch(() => {});
    
    const finalText = text;

    if (bannerPath) {
        try {
            const lastMsgId = userActiveMsg.get(ctx.from.id);
            if (lastMsgId) {
                await bot.telegram.deleteMessage(ctx.from.id, lastMsgId).catch(()=>{});
                userActiveMsg.delete(ctx.from.id);
            }
            const sent = await bot.telegram.sendPhoto(ctx.from.id, { source: bannerPath }, { caption: finalText, parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
            userActiveMsg.set(ctx.from.id, sent.message_id);
        } catch (e) {
            await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
        }
    } else {
        try {
            const lastMsgId = userActiveMsg.get(ctx.from.id);
            if (lastMsgId) {
                await bot.telegram.deleteMessage(ctx.from.id, lastMsgId).catch(()=>{});
                userActiveMsg.delete(ctx.from.id);
            }
            const sent = await bot.telegram.sendPhoto(ctx.from.id, DEFAULT_BANNER_URL, { caption: finalText, parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
            userActiveMsg.set(ctx.from.id, sent.message_id);
        } catch (e) {
            await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
        }
    }
});

bot.action(/^admin_banner_preview_(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const bannerType = ctx.match[1];
    const bannerPath = getBannerPath(bannerType);
    await ctx.answerCbQuery().catch(() => {});
    
    if (bannerPath) {
        await bot.telegram.sendPhoto(ctx.from.id, { source: bannerPath }, { caption: `👁️ Preview: ${BANNER_TYPES[bannerType]?.label || bannerType}`, parse_mode: 'HTML' }).catch(()=>{});
    } else {
        await bot.telegram.sendPhoto(ctx.from.id, DEFAULT_BANNER_URL, { caption: `👁️ Preview (Default): ${BANNER_TYPES[bannerType]?.label || bannerType}`, parse_mode: 'HTML' }).catch(()=>{});
    }
});

bot.action(/^admin_banner_upload_(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const bannerType = ctx.match[1];
    const info = BANNER_TYPES[bannerType];
    if (!info) return;
    
    setUserState(ctx.from.id, 'upload_banner', bannerType);
    
    const text = `📤 <b>UPLOAD BANNER</b>\n\n🖼️ <b>Tipe:</b> ${info.label}\n📝 <b>Deskripsi:</b> ${info.desc}\n\n📸 Silakan <b>KIRIM FOTO/GAMBAR</b> yang ingin dijadikan banner.\n\n⚠️ <b>Catatan:</b>\n• Gambar disimpan LOKAL di <code>banners-buyer/${info.file}</code>\n• File sebelumnya akan ditimpa\n• Disarankan ukuran landscape\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

// ======================================================
// 🔧 FIX HAPUS BANNER: Gunakan negative lookahead (?!confirm_|all_)
// agar regex TIDAK menangkap callback "confirm_xxx" dan "all_xxx"
// ======================================================
bot.action(/^admin_banner_delete_(?!confirm_|all_)(\w+)$/, async (ctx, next) => {
    if (ctx.from.id !== ADMIN_ID) return next();
    const bannerType = ctx.match[1];
    const info = BANNER_TYPES[bannerType];
    if (!info) return next();
    
    const filePath = path.join(BANNER_DIR, info.file);
    const exists = fs.existsSync(filePath);
    
    const text = `🗑️ <b>HAPUS BANNER</b>\n\n🖼️ <b>Tipe:</b> ${info.label}\n📊 <b>Status:</b> ${exists ? 'Custom Aktif' : 'Tidak Ada'}\n\nYakin ingin menghapus? Bot akan fallback ke ${bannerType === 'main' ? 'URL Default' : 'Banner Utama'}.`;
    
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ Ya, Hapus', `admin_banner_delete_confirm_${bannerType}`)],
        [Markup.button.callback('❌ Batal', `admin_banner_view_${bannerType}`)],
        [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
    ]);
    
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

// ======================================================
// 🔧 FIX HAPUS BANNER CONFIRM: Sekarang akan dieksekusi
// karena regex di atas tidak lagi menangkap callback "confirm_*"
// ======================================================
bot.action(/^admin_banner_delete_confirm_(\w+)$/, async (ctx, next) => {
    if (ctx.from.id !== ADMIN_ID) return next();
    const bannerType = ctx.match[1];
    
    // 🔧 Validasi: pastikan type benar-benar ada di BANNER_TYPES
    if (!BANNER_TYPES[bannerType]) {
        await ctx.answerCbQuery("❌ Tipe banner tidak valid!").catch(() => {});
        return next();
    }
    
    const deleted = deleteBannerFile(bannerType);
    const alertText = deleted 
        ? `✅ Banner ${BANNER_TYPES[bannerType].label} berhasil dihapus!` 
        : "ℹ️ Tidak ada banner lokal tersimpan (sudah pakai default).";
    
    await ctx.answerCbQuery(alertText, { show_alert: true }).catch(() => {});
    
    // 🔧 FIX: Bersihkan userActiveMsg agar tidak nyangkut
    const lastMsgId = userActiveMsg.get(ctx.from.id);
    if (lastMsgId) {
        await bot.telegram.deleteMessage(ctx.from.id, lastMsgId).catch(() => {});
        userActiveMsg.delete(ctx.from.id);
    }
    
    await showAdminPanel(ctx);
});

// ======================================================
// 🔧 FIX HAPUS SEMUA BANNER - Konfirmasi
// ======================================================
bot.action('admin_banner_delete_all_confirm', async (ctx, next) => {
    if (ctx.from.id !== ADMIN_ID) return next();
    const text = `🗑️ <b>HAPUS SEMUA BANNER CUSTOM?</b>\n\n⚠️ Semua banner custom akan dihapus dan bot akan kembali pakai default untuk semua.\n\nYakin?`;
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ Ya, Hapus Semua', 'admin_banner_delete_all_yes')],
        [Markup.button.callback('❌ Batal', 'admin_banner_menu')],
        [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
    ]);
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

// ======================================================
// 🔧 FIX HAPUS SEMUA BANNER - Eksekusi
// ======================================================
bot.action('admin_banner_delete_all_yes', async (ctx, next) => {
    if (ctx.from.id !== ADMIN_ID) return next();
    
    const deleted = deleteAllBanners();
    await ctx.answerCbQuery(`✅ ${deleted} banner berhasil dihapus!`, { show_alert: true }).catch(() => {});
    
    // 🔧 FIX: Bersihkan userActiveMsg agar tidak nyangkut
    const lastMsgId = userActiveMsg.get(ctx.from.id);
    if (lastMsgId) {
        await bot.telegram.deleteMessage(ctx.from.id, lastMsgId).catch(() => {});
        userActiveMsg.delete(ctx.from.id);
    }
    
    await showAdminPanel(ctx);
});

bot.on('photo', async (ctx, next) => {
    const userId = ctx.from.id;
    const userState = getUserState(userId);

    // 📸 [TOPUP MANUAL + BUKTI FOTO] Foto bukti transfer dari user
    //    (dicek PALING AWAL — admin juga bisa topup manual, jadi branch ini
    //    harus menang sebelum branch upload QRIS admin)
    if (userState && userState.state === 'topup_proof' && Number(userState.target_id) > 0) {
        const topupId = Number(userState.target_id);
        try { await handleTopupProofPhoto(ctx, topupId); }
        catch (e) { console.error('📸 [TOPUP-MANUAL] terima bukti error:', e.message); }
        return;
    }

    // 🟢 [TOPUP MANUAL] Admin upload foto QRIS (state ATAU flag mode upload aktif)
    if (userId === ADMIN_ID && ((userState && userState.state === 'set_manual_qris') || manualQrisModeActive())) {
        clearUserState(userId);
        manualQrisModeClear();
        try {
            const photos = ctx.message.photo;
            const largest = photos[photos.length - 1];
            mqSaveSetting('manual_qris_file_id', largest.file_id);
            const admEN = getUserLang(ADMIN_ID) === 'en';
            await ctx.reply(
                admEN
                    ? `✅ <b>MANUAL QRIS PHOTO SAVED!</b>\n${SEPARATOR_LINE}\n` +
                      `🟢 <b>Manual Transfer</b> is now <b>ACTIVE</b> in the 💎 Balance Top-up menu.\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 Set the payment info (optional) so users know the account/recipient.`
                    : `✅ <b>FOTO QRIS MANUAL TERSIMPAN!</b>\n${SEPARATOR_LINE}\n` +
                      `Metode 🟢 <b>Transfer Manual</b> sekarang <b>AKTIF</b> di menu 💎 Topup Saldo.\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 Set info pembayaran (opsional) agar user tahu rekening/a.n. tujuan.`,
                { parse_mode: 'HTML', reply_markup: mqAdminKb() });
        } catch (e) {
            console.error('🟢 [TOPUP-MANUAL] simpan QRIS error:', e.message);
        }
        return;
    }

    // 🛡️ [GARANSI v1.0] Foto bukti klaim garansi dari pembeli
    if (userState && userState.state === 'garansi_proof') {
        const purchaseId = Number(userState.target_id) || 0;
        clearUserState(userId);
        try {
            const photos = ctx.message.photo;
            const largest = photos[photos.length - 1];
            const caption = ctx.message.caption || '';
            await submitGaransiClaim(ctx, purchaseId, { text: caption, fileId: largest.file_id });
        } catch (e) {
            console.error('🛡️ [GARANSI] foto bukti error:', e.message);
        }
        return;
    }

    // 🛡️ [GARANSI v2 SATU-SATU] Foto bukti klaim garansi PER AKUN dari pembeli
    if (userState && userState.state === 'garansi_proof_hold') {
        const holdId = Number(userState.target_id) || 0;
        clearUserState(userId);
        try {
            const photos = ctx.message.photo;
            const largest = photos[photos.length - 1];
            const caption = ctx.message.caption || '';
            await submitGaransiHoldClaim(ctx, holdId, { text: caption, fileId: largest.file_id });
        } catch (e) {
            console.error('🛡️ [GARANSI v2] foto bukti per-akun error:', e.message);
        }
        return;
    }

    if (userId === ADMIN_ID && userState && userState.state === 'upload_banner') {
        const bannerType = userState.target_id || 'main';
        const info = BANNER_TYPES[bannerType] || BANNER_TYPES.main;
        clearUserState(userId);
        
        const lastMsgId = userActiveMsg.get(userId);
        if (lastMsgId) {
            await bot.telegram.deleteMessage(userId, lastMsgId).catch(()=>{});
            userActiveMsg.delete(userId);
        }
        
        const loadingMsg = await ctx.reply("⏳ <b>Menyimpan banner...</b>", { parse_mode: 'HTML' });
        
        try {
            const photos = ctx.message.photo;
            const largest = photos[photos.length - 1];
            const fileId = largest.file_id;
            const fileLink = await bot.telegram.getFileLink(fileId);
            // 🟦 WORKERS: getFileLink() mengembalikan objek URL — axios fetch-adapter
            //    memanggil url.indexOf() dan error "url.indexOf is not a function".
            //    Harus dikonversi ke string (pola sama dengan download backup di bawah).
            const response = await axios.get(fileLink.toString(), { responseType: 'arraybuffer', timeout: 30000 });
            
            if (!fs.existsSync(BANNER_DIR)) fs.mkdirSync(BANNER_DIR, { recursive: true });
            const filePath = path.join(BANNER_DIR, info.file);
            const imageBuffer = Buffer.from(response.data, 'binary');
            fs.writeFileSync(filePath, imageBuffer);
            __bannerPathCacheClear(bannerType); // ⚡ banner baru langsung terpakai (cache path & file_id lama dibuang)
            
            await bot.telegram.deleteMessage(userId, loadingMsg.message_id).catch(()=>{});
            
            const txt = `✅ <b>BANNER BERHASIL DISIMPAN!</b>\n\n🖼️ <b>Tipe:</b> ${info.label}\n📁 <b>Lokasi:</b> <code>banners-buyer/${info.file}</code>\n📦 <b>Ukuran:</b> ${(imageBuffer.length / 1024).toFixed(2)} KB`;
            
            const sent = await bot.telegram.sendPhoto(userId, { source: filePath }, { caption: txt, parse_mode: 'HTML', ...Markup.inlineKeyboard([
                [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
            ]) });
            userActiveMsg.set(userId, sent.message_id);
        } catch (err) {
            await bot.telegram.deleteMessage(userId, loadingMsg.message_id).catch(()=>{});
            const sent = await ctx.reply(`❌ <b>GAGAL UPLOAD BANNER</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            }).catch(()=>{});
            if (sent) userActiveMsg.set(userId, sent.message_id);
        }
        return;
    }

    // 💡 [QRIS] Foto admin yang tidak cocok alur manapun (QRIS/garansi/banner)
    //    -> SELALU ada balasan (catch-all). Dulu kondisinya hanya saat state
    //       kosong, sehingga state "state lain" membuat foto admin diabaikan
    //       total (tidak ada respon sama sekali).
    if (userId === ADMIN_ID) {
        const admEN = getUserLang(ADMIN_ID) === 'en';
        await ctx.reply(admEN
            ? `🖼️ <b>Photo received, but no upload process is active.</b>\n${SEPARATOR_LINE}\n` +
              `🟢 <b>To set the top-up QRIS:</b>\n` +
              `1️⃣ Open 🛠️ <b>Admin Panel</b> ➔ 🟢 <b>Set Manual QRIS (Topup Manual)</b>\n` +
              `2️⃣ Tap 📤 <b>Upload / Replace QRIS Photo</b>\n` +
              `3️⃣ Send the QRIS photo HERE in this chat\n\n` +
              `💡 Or tap the button below, then resend the photo.`
            : `🖼️ <b>Foto diterima, tapi tidak ada proses upload yang aktif.</b>\n${SEPARATOR_LINE}\n` +
              `🟢 <b>Untuk set QRIS topup:</b>\n` +
              `1️⃣ Buka 🛠️ <b>Panel Admin</b> ➔ 🟢 <b>Set QRIS Manual (Topup Manual)</b>\n` +
              `2️⃣ Klik 📤 <b>Upload / Ganti Foto QRIS</b>\n` +
              `3️⃣ Kirim foto QRIS-nya DI SINI di chat ini\n\n` +
              `💡 Atau klik tombol di bawah, lalu kirim ulang fotonya.`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([
                [Markup.button.callback('📤 ' + boldBtn(admEN ? 'Start QRIS Upload Now' : 'Mulai Upload QRIS Sekarang'), 'mq_upload')]
            ]) }).catch(() => {});
        return;
    }
    return next();
});

bot.action('admin_gmail_price_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_price');
    const currentPrice = getGmailPrice();
    const text = `📧 <b>SET HARGA GMAIL</b>\n\n💰 Harga saat ini: <b>${formatRupiah(currentPrice)}</b>\n\n💬 Silakan ketik harga baru (angka saja).\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML', 
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_set_backup_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const presets = [1, 5, 15, 30, 60, 120, 360, 720, 1440];
    const presetButtons = [];
    for (let i = 0; i < presets.length; i += 3) {
        const row = presets.slice(i, i + 3).map(v =>
            Markup.button.callback(v === AUTO_BACKUP_MINUTES ? `◉ ${v}m` : `○ ${v}m`, `admin_set_backup_val_${v}`)
        );
        presetButtons.push(row);
    }
    presetButtons.push([Markup.button.callback('✏️ Input Manual', 'admin_set_backup_manual')]);
    presetButtons.push([Markup.button.callback('⬅️ Kembali ke Panel', 'admin_back_panel')]);
    presetButtons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);
    const text = `⏱️ <b>SET AUTO BACKUP INTERVAL</b>\n\nNilai saat ini: <b>${AUTO_BACKUP_MINUTES} menit</b>`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(presetButtons) });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

// ======================================================
// 🛡️ [SET WAKTU GARANSI] Menu pengaturan durasi garansi pembeli (menit)
// Nilai disimpan sinkron ke tabel settings (dibaca bot utama gmail.js)
// dan bot_settings (ikut backup/restore bot toko).
// ======================================================
function renderGaransiMenuText() {
    const m = getGaransiMinutes();
    return `🛡️ <b>SET WAKTU GARANSI PEMBELI</b>\n\n` +
        `⏱️ Durasi saat ini: <b>${m} menit</b>\n` +
        `💡 Masa garansi = waktu pembeli boleh klaim masalah akun\n` +
        `└ Selama itu juga reward worker ditahan (escrow).\n\n` +
        `📌 Pilih preset di bawah, atau ✏️ Input Manual (1-1440 menit).\n` +
        `📌 Setelan ini SHARED: bot utama & bot toko otomatis sama.`;
}

function renderGaransiMenuKb() {
    const current = getGaransiMinutes();
    const presets = [15, 30, 45, 60, 90, 120, 180, 240];
    const presetButtons = [];
    for (let i = 0; i < presets.length; i += 4) {
        const row = presets.slice(i, i + 4).map(v =>
            Markup.button.callback(v === current ? `◉ ${v}m` : `○ ${v}m`, `admin_set_garansi_val_${v}`)
        );
        presetButtons.push(row);
    }
    presetButtons.push([Markup.button.callback('✏️ Input Manual', 'admin_set_garansi_manual')]);
    presetButtons.push([Markup.button.callback('⬅️ Kembali ke Panel', 'admin_back_panel')]);
    presetButtons.push([Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]);
    return Markup.inlineKeyboard(presetButtons);
}

bot.action('admin_set_garansi', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    clearUserState(ctx.from.id);
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch (e) {}
    const sent = await ctx.reply(renderGaransiMenuText(), { parse_mode: 'HTML', ...renderGaransiMenuKb() }).catch(() => null);
    if (sent) userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action(/^admin_set_garansi_val_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const val = Number(ctx.match[1]);
    if (val < 1 || val > 1440) return ctx.answerCbQuery('❌ Nilai harus 1-1440 menit', { show_alert: true });
    const applied = setGaransiMinutes(val);
    await ctx.answerCbQuery(`✅ Garansi: ${applied} menit`).catch(() => {});
    // Refresh menu garansi agar tanda ◉ berpindah
    try { await ctx.editMessageText(renderGaransiMenuText(), { parse_mode: 'HTML', ...renderGaransiMenuKb() }); } catch (e) {}
});

bot.action('admin_set_garansi_manual', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_garansi_manual');
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch (e) {}
    const text = `🛡️ <b>SET WAKTU GARANSI (MANUAL)</b>\n\n⏱️ Durasi saat ini: <b>${getGaransiMinutes()} menit</b>\n\n💬 Silakan ketik durasi baru dalam MENIT (angka saja).\n└ Contoh: <code>45</code>\n└ Min: 1 menit • Maks: 1440 menit (24 jam)\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    const sent = await ctx.reply(text, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    }).catch(() => null);
    if (sent) userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action(/^admin_set_backup_val_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const val = Number(ctx.match[1]);
    if (val < 1) return ctx.answerCbQuery("❌ Minimal 1 menit", { show_alert: true });
    AUTO_BACKUP_MINUTES = val;
    saveBackupSetting('auto_backup_minutes', val);
    rescheduleAutoBackup();
    await ctx.answerCbQuery(`✅ ${val} menit`);
    await showAdminPanel(ctx);
});

bot.action('admin_set_backup_manual', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_backup_manual');
    const text = `✏️ <b>INPUT MANUAL AUTO BACKUP</b>\n\nNilai saat ini: <b>${AUTO_BACKUP_MINUTES} menit</b>\n\nSilakan ketik nilai baru (dalam menit).\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_toggle_backup', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    AUTO_BACKUP_ENABLED = !AUTO_BACKUP_ENABLED;
    saveBackupSetting('auto_backup_enabled', AUTO_BACKUP_ENABLED ? '1' : '0');
    if (AUTO_BACKUP_ENABLED) rescheduleAutoBackup(); else stopAutoBackup();
    await ctx.answerCbQuery(`Auto Backup ${AUTO_BACKUP_ENABLED ? 'AKTIF' : 'MATI'}`);
    await showAdminPanel(ctx);
});

bot.action('admin_toggle_join_channel', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery({ text: "❌ Bukan admin!", show_alert: true }).catch(() => {});
    
    if (!JOIN_CHANNEL_ID && !JOIN_CHANNEL_ENABLED) {
        await ctx.answerCbQuery({ text: "❌ ID Join Channel masih kosong! Silakan set ID dulu.", show_alert: true }).catch(() => {});
        return;
    }

    setJoinChannelEnabled(!JOIN_CHANNEL_ENABLED);
    channelCache.clear();
    
    const statusText = JOIN_CHANNEL_ENABLED ? 'AKTIF ✅' : 'NONAKTIF ❌';
    await ctx.answerCbQuery(`📢 Wajib Join Channel: ${statusText}`, { show_alert: true }).catch(() => {});
    
    await showAdminPanel(ctx);
});

bot.action('admin_set_join_channel_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_join_channel');
    const text = `✏️ <b>SET ID & URL JOIN CHANNEL</b>\n\nID Saat Ini: <code>${JOIN_CHANNEL_ID || 'Belum diset'}</code>\n\n💬 Silakan ketik ID Channel baru.\n• Untuk Channel Publik: <code>@usernamechannel</code>\n• Untuk Channel Privat: <code>-1001234567890</code>\n\nURL akan otomatis dibuat dari ID.\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_del_join_channel_confirm', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const text = `🗑️ <b>HAPUS ID JOIN CHANNEL?</b>\n\nID Saat Ini: <code>${JOIN_CHANNEL_ID}</code>\n\nYakin ingin menghapus? Jika dihapus, wajib join channel akan otomatis nonaktif sampai ID baru diset.`;
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ Ya, Hapus', 'admin_del_join_channel_yes')],
        [Markup.button.callback('❌ Batal', 'admin_back_panel')],
        [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
    ]);
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_del_join_channel_yes', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    clearJoinChannelData();
    channelCache.clear();
    await ctx.answerCbQuery("✅ ID Join Channel dihapus & dinonaktifkan!", { show_alert: true }).catch(() => {});
    await showAdminPanel(ctx);
});

bot.action('admin_toggle_notif_channel', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery({ text: "❌ Bukan admin!", show_alert: true }).catch(() => {});
    
    if (!NOTIF_CHANNEL_ID && !NOTIF_CHANNEL_ENABLED) {
        await ctx.answerCbQuery({ text: "❌ ID Notif Channel masih kosong! Silakan set ID dulu.", show_alert: true }).catch(() => {});
        return;
    }

    setNotifChannelEnabled(!NOTIF_CHANNEL_ENABLED);
    
    const statusText = NOTIF_CHANNEL_ENABLED ? 'AKTIF ✅' : 'NONAKTIF ❌';
    await ctx.answerCbQuery(`📢 Notif Channel: ${statusText}`, { show_alert: true }).catch(() => {});
    
    await showAdminPanel(ctx);
});

bot.action('admin_set_notif_channel_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_notif_channel');
    const text = `✏️ <b>SET ID NOTIF CHANNEL</b>\n\nID Saat Ini: <code>${NOTIF_CHANNEL_ID || 'Belum diset'}</code>\n\n💬 Silakan ketik ID Channel baru.\n• Untuk Channel Publik: <code>@usernamechannel</code>\n• Untuk Channel Privat: <code>-1001234567890</code>\n\n⚠️ Pastikan bot sudah menjadi admin di channel tersebut!\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_del_notif_channel_confirm', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const text = `🗑️ <b>HAPUS ID NOTIF CHANNEL?</b>\n\nID Saat Ini: <code>${NOTIF_CHANNEL_ID}</code>\n\nYakin ingin menghapus? Jika dihapus, notifikasi channel akan otomatis nonaktif sampai ID baru diset.`;
    const kb = Markup.inlineKeyboard([
        [Markup.button.callback('✅ Ya, Hapus', 'admin_del_notif_channel_yes')],
        [Markup.button.callback('❌ Batal', 'admin_back_panel')],
        [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
    ]);
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_del_notif_channel_yes', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    clearNotifChannelId();
    await ctx.answerCbQuery("✅ ID Notif Channel dihapus & dinonaktifkan!", { show_alert: true }).catch(() => {});
    await showAdminPanel(ctx);
});

// ======================================================
// 🤖 AUTO BROADCAST MANAGER
// ======================================================
function formatAutoBcTime(minutes) {
    if (minutes < 60) return `${minutes} menit`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (hours < 24) {
        return mins > 0 ? `${hours} jam ${mins} menit` : `${hours} jam`;
    }
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (days === 1 && remHours === 0) return '1 hari';
    return remHours > 0 ? `${days} hari ${remHours} jam` : `${days} hari`;
}

function adminAutoBcText() {
    const lastRunText = AUTO_BROADCAST_LAST_RUN 
        ? safeParseDate(AUTO_BROADCAST_LAST_RUN).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + ' WIB'
        : 'Belum pernah berjalan';
    
    return `🤖 <b>AUTO BROADCAST MANAGER</b>\n${SEPARATOR_BOLD}\n\n📊 <b>Pengaturan Saat Ini:</b>\n🔌 Status: ${AUTO_BROADCAST_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n⏱️ Interval: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b> (${formatAutoBcTime(AUTO_BROADCAST_INTERVAL_MINUTES)})\n🔄 Terakhir Berjalan: <code>${lastRunText}</code>\n\n💬 <b>Pesan Auto Broadcast:</b>\n${escapeHtml(AUTO_BROADCAST_TEXT)}\n\n📌 <b>Variabel yang tersedia:</b>\n• <code>{PRICE}</code> → Harga Gmail (${formatRupiah(getGmailPrice())})\n• <code>{REFERRAL}</code> → Bonus Referral (${formatRupiah(REFERRAL_BONUS)})\n• <code>{DISCOUNT_QTY}</code> → Min Qty Diskon (${DISCOUNT_THRESHOLD} akun)\n• <code>{DISCOUNT_PCT}</code> → Persen Diskon (${DISCOUNT_PERCENT}%)\n\n⚠️ Auto broadcast mengirim ke SEMUA user (kecuali admin).\n${SEPARATOR_BOLD}`;
}

function adminAutoBcKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback(`🔌 Toggle: ${AUTO_BROADCAST_ENABLED ? 'ON → OFF' : 'OFF → ON'}`, "admin_autobc_toggle")],
        [Markup.button.callback("⏱️ Set Interval", "admin_autobc_setinterval")],
        [Markup.button.callback("✏️ Edit Pesan", "admin_autobc_settext")],
        [Markup.button.callback("🧪 Test Kirim Sekarang", "admin_autobc_test")],
        [Markup.button.callback("🔄 Refresh", "admin_autobc_refresh")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "admin_back_panel")],
        [Markup.button.callback("🏠 Menu Utama", "send_main_menu")]
    ]);
}

bot.action("admin_autobc", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    const text = adminAutoBcText();
    const kb = adminAutoBcKb();
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_refresh", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery("🔄 Diperbarui").catch(() => {});
    const text = adminAutoBcText();
    const kb = adminAutoBcKb();
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    AUTO_BROADCAST_ENABLED = !AUTO_BROADCAST_ENABLED;
    saveAutoBcSetting('auto_bc_enabled', AUTO_BROADCAST_ENABLED ? '1' : '0');
    if (AUTO_BROADCAST_ENABLED) {
        AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
        saveAutoBcSetting('auto_bc_last_run', AUTO_BROADCAST_LAST_RUN);
    }
    await ctx.answerCbQuery(`🤖 Auto Broadcast ${AUTO_BROADCAST_ENABLED ? 'AKTIF' : 'MATI'}`).catch(() => {});
    const text = adminAutoBcText();
    const kb = adminAutoBcKb();
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_setinterval", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    const presets = [30, 60, 120, 180, 360, 720, 1440];
    const presetButtons = [];
    for (let i = 0; i < presets.length; i += 3) {
        const row = presets.slice(i, i + 3).map(v =>
            Markup.button.callback(v === AUTO_BROADCAST_INTERVAL_MINUTES ? `◉ ${v}m` : `○ ${v}m`, `admin_autobc_setval:${v}`)
        );
        presetButtons.push(row);
    }
    presetButtons.push([Markup.button.callback("✏️ Input Manual", "admin_autobc_inputinterval")]);
    presetButtons.push([Markup.button.callback("⬅️ Kembali", "admin_autobc")]);
    presetButtons.push([Markup.button.callback("🏠 Menu Utama", "send_main_menu")]);
    
    const text = `⏱️ <b>SET INTERVAL AUTO BROADCAST</b>\n${SEPARATOR_BOLD}\n\n⏱️ Nilai saat ini: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b> (${formatAutoBcTime(AUTO_BROADCAST_INTERVAL_MINUTES)})\n\n📌 <b>Preset Interval:</b>\n• 30m = 30 menit\n• 60m = 1 jam\n• 120m = 2 jam\n• 180m = 3 jam\n• 360m = 6 jam\n• 720m = 12 jam\n• 1440m = 24 jam\n\n⚠️ Minimal 5 menit.\n${SEPARATOR_BOLD}`;
    
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(presetButtons) });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action(/^admin_autobc_setval:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const val = Number(ctx.match[1]);
    if (val < 5) return ctx.answerCbQuery("❌ Minimal 5 menit", { show_alert: true }).catch(() => {});
    
    const oldVal = AUTO_BROADCAST_INTERVAL_MINUTES;
    AUTO_BROADCAST_INTERVAL_MINUTES = val;
    saveAutoBcSetting('auto_bc_minutes', val);
    AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
    saveAutoBcSetting('auto_bc_last_run', AUTO_BROADCAST_LAST_RUN);
    
    await ctx.answerCbQuery(`✅ ${val} menit`).catch(() => {});
    const text = `✅ <b>INTERVAL DIUBAH</b>\n\n⏱️ Lama: ${oldVal} menit\n⏱️ Baru: <b>${val} menit</b>\n\n🔄 Auto broadcast telah di-reset & akan berjalan sesuai interval baru.\n${SEPARATOR_BOLD}`;
    const kb = adminAutoBcKb();
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_inputinterval", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_autobc_interval');
    const text = `✏️ <b>INPUT MANUAL INTERVAL AUTO BROADCAST</b>\n${SEPARATOR_BOLD}\n\n⏱️ Nilai saat ini: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b>\n\nSilakan <b>ketik</b> nilai baru (dalam menit).\n⚠️ Minimal: <b>5 menit</b>\n\nContoh: <code>180</code> (3 jam)\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.\n${SEPARATOR_BOLD}`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML', 
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_settext", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'set_autobc_text');
    const text = `✏️ <b>EDIT PESAN AUTO BROADCAST</b>\n${SEPARATOR_BOLD}\n\n💬 <b>Pesan saat ini:</b>\n${escapeHtml(AUTO_BROADCAST_TEXT)}\n\n📌 <b>Variabel yang tersedia:</b>\n• <code>{PRICE}</code> → Harga (${formatRupiah(getGmailPrice())})\n• <code>{REFERRAL}</code> → Bonus Referral (${formatRupiah(REFERRAL_BONUS)})\n• <code>{DISCOUNT_QTY}</code> → Min Qty Diskon (${DISCOUNT_THRESHOLD})\n• <code>{DISCOUNT_PCT}</code> → Persen Diskon (${DISCOUNT_PERCENT})\n\n💡 <b>Contoh:</b>\n<code>🚀 Yuk beli Gmail sekarang! Harga {PRICE} per akun. Beli {DISCOUNT_QTY} ke atas dapat diskon {DISCOUNT_PCT}%. Ajak teman dapat {REFERRAL}!</code>\n\nSilakan <b>ketik</b> pesan baru di bawah ini.\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.\n${SEPARATOR_BOLD}`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML', 
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action("admin_autobc_test", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery("🧪 Mengirim test...").catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply("🧪 Mengirim test auto broadcast ke SEMUA user... Mohon tunggu...", { parse_mode: 'HTML' });
    userActiveMsg.set(ctx.from.id, sent.message_id);
    await sendAutoBroadcastToAllUsers(true);
    const text = `✅ <b>Test auto broadcast telah dikirim ke semua user.</b>\n${SEPARATOR_BOLD}`;
    const kb = adminAutoBcKb();
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent2 = await ctx.reply(text, { parse_mode: 'HTML', ...kb });
    userActiveMsg.set(ctx.from.id, sent2.message_id);
});

async function sendAutoBroadcastToAllUsers(isTest = false) {
    try {
        const users = db.prepare(`SELECT user_id FROM bot_users`).all();
        if (users.length === 0) return { success: 0, failed: 0, total: 0 };
        
        let finalText = AUTO_BROADCAST_TEXT
            .replace(/{REFERRAL}/g, formatRupiah(REFERRAL_BONUS))
            .replace(/{MINWD}/g, formatRupiah(1000))
            .replace(/{PRICE}/g, formatRupiah(getGmailPrice()))
            .replace(/{DISCOUNT_QTY}/g, DISCOUNT_THRESHOLD)
            .replace(/{DISCOUNT_PCT}/g, DISCOUNT_PERCENT);
        
        const message = `📢 <b>PESAN OTOMATIS DARI ADMIN</b>\n${SEPARATOR_BOLD}\n\n${escapeHtml(finalText)}\n\n💡 Yuk beli Gmail sekarang!\n👉 Klik tombol di bawah ini.\n${SEPARATOR_BOLD}`;
        
        let success = 0, failed = 0;
        const keyboard = Markup.inlineKeyboard([
            [Markup.button.callback("🛒 Beli Gmail Sekarang", "trigger_buy_gmail")],
            [Markup.button.callback("🎁 Ajak Teman", "goto_referral")],
            [Markup.button.callback("🏠 Menu Utama", "send_main_menu")]
        ]);
        
        for (let i = 0; i < users.length; i++) {
            const userId = users[i].user_id;
            if (userId === ADMIN_ID) { success++; continue; }
            try {
                await sendBannerToUser(userId, message, 'new_order', keyboard);
                success++;
            } catch (e) { failed++; }
            if ((i + 1) % 25 === 0) await new Promise(r => setTimeout(r, 1000));
        }
        
        if (!isTest) {
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveAutoBcSetting('auto_bc_last_run', AUTO_BROADCAST_LAST_RUN);
        }
        
        try {
            const adminMsg = `🤖 <b>AUTO BROADCAST ${isTest ? '(TEST)' : 'TERKIRIM'}</b>\n\n📊 Total User: ${users.length}\n✅ Berhasil: ${success}\n❌ Gagal: ${failed}\n⏰ Waktu: ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB\n📝 Pesan: <code>${escapeHtml(AUTO_BROADCAST_TEXT.substring(0, 80))}...</code>\n${SEPARATOR_BOLD}`;
            await bot.telegram.sendMessage(ADMIN_ID, adminMsg, { parse_mode: 'HTML' });
        } catch (e) {}
        
        console.log(`[AutoBroadcast] ${isTest ? 'TEST' : 'AUTO'} - Success: ${success}, Failed: ${failed}`);
        return { success, failed, total: users.length };
    } catch (error) {
        console.error('[AutoBroadcast] Error:', error);
        return { success: 0, failed: 0, total: 0, error: error.message };
    }
}

setInterval(async () => {
    try {
        if (!AUTO_BROADCAST_ENABLED) return;
        
        if (!AUTO_BROADCAST_LAST_RUN) {
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveAutoBcSetting('auto_bc_last_run', AUTO_BROADCAST_LAST_RUN);
            console.log('[AutoBroadcast] 🚀 Inisialisasi pertama, auto broadcast akan berjalan setelah interval.');
            return;
        }
        
        const lastRunMs = safeParseDate(AUTO_BROADCAST_LAST_RUN).getTime();
        const nowMs = Date.now();
        const elapsedMs = nowMs - lastRunMs;
        const intervalMs = AUTO_BROADCAST_INTERVAL_MINUTES * 60 * 1000;
        
        if (elapsedMs >= intervalMs) {
            console.log(`[AutoBroadcast] ⏰ Waktunya kirim! (Elapsed: ${Math.floor(elapsedMs / 60000)}m, Interval: ${AUTO_BROADCAST_INTERVAL_MINUTES}m)`);
            await sendAutoBroadcastToAllUsers(false);
        }
    } catch (error) {
        console.error('[AutoBroadcast] Scheduler error:', error);
    }
}, 60 * 1000);

// ======================================================
// 📦 UNIFIED BACKUP
// ======================================================
function createUnifiedBackup(dbPath) {
    const files = [];
    
    if (fs.existsSync(dbPath)) {
        files.push({ name: 'database.db', buffer: fs.readFileSync(dbPath) });
    }
    
    const bannerInfo = getBannerInfo();
    let bannerCount = 0;
    for (const [key, info] of Object.entries(bannerInfo)) {
        if (info.exists) {
            files.push({ name: info.file, buffer: fs.readFileSync(info.path) });
            bannerCount++;
        }
    }
    
    if (files.length === 0) {
        throw new Error("Tidak ada file untuk dibackup");
    }
    
    const parts = [];
    const header = Buffer.alloc(4);
    header.writeUInt32BE(files.length, 0);
    parts.push(header);
    
    for (const file of files) {
        const nameBuf = Buffer.from(file.name, 'utf8');
        const nameLen = Buffer.alloc(4);
        nameLen.writeUInt32BE(nameBuf.length, 0);
        parts.push(nameLen, nameBuf);
        const dataLen = Buffer.alloc(4);
        dataLen.writeUInt32BE(file.buffer.length, 0);
        parts.push(dataLen, file.buffer);
    }
    
    return { archive: zlib.gzipSync(Buffer.concat(parts)), bannerCount, totalFiles: files.length };
}

function extractUnifiedBackup(zipBuffer) {
    try {
        const decompressed = zlib.gunzipSync(zipBuffer);
        const files = [];
        let offset = 0;
        const fileCount = decompressed.readUInt32BE(offset);
        offset += 4;
        for (let i = 0; i < fileCount; i++) {
            const nameLen = decompressed.readUInt32BE(offset);
            offset += 4;
            const name = decompressed.toString('utf8', offset, offset + nameLen);
            offset += nameLen;
            const dataLen = decompressed.readUInt32BE(offset);
            offset += 4;
            const data = decompressed.subarray(offset, offset + dataLen);
            offset += dataLen;
            files.push({ name, buffer: Buffer.from(data) });
        }
        return files;
    } catch (err) {
        throw new Error("Format backup tidak valid: " + err.message);
    }
}

async function performBackup(adminId, isAutoBackup = false) {
    const backupFileName = 'bot-gmail-buyer.bak'; // [FIX NAMA FILE] tanpa tanggal (file sementara, langsung dihapus setelah backup)
    const backupPath = path.join(__dirname, backupFileName);
    const tempDbPath = path.join(__dirname, `temp_db_${Date.now()}.db`);
    const backupType = isAutoBackup ? '🤖 AUTO BACKUP' : '📦 MANUAL BACKUP';
    
    try {
        try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch (e) {}
        
        await db.backup(tempDbPath);
        
        const verifyDb = new Database(tempDbPath, { readonly: true });
        const userCount = verifyDb.prepare(`SELECT COUNT(*) as c FROM bot_users`).get().c;
        const riwayatCount = verifyDb.prepare(`SELECT COUNT(*) as c FROM gmail_purchases`).get().c;
        const totalTables = verifyDb.prepare(`SELECT COUNT(*) as c FROM sqlite_master WHERE type='table'`).get().c;
        // 💎 [FIX SALDO] Verifikasi total saldo user ikut masuk dalam file backup
        let totalSaldo = 0;
        try { totalSaldo = verifyDb.prepare(`SELECT COALESCE(SUM(saldo), 0) as s FROM bot_users`).get().s || 0; } catch (e) {}
        verifyDb.close();
        
        const { archive: archiveBuffer, bannerCount, totalFiles } = createUnifiedBackup(tempDbPath);
        fs.writeFileSync(backupPath, archiveBuffer);
        
        const archiveSize = (archiveBuffer.length / 1024).toFixed(2);
        const bannerInfo = getBannerInfo();
        const activeBanners = Object.values(bannerInfo).filter(b => b.exists).length;
        
        const caption = 
            `${backupType} - UNIFIED FILE\n\n` +
            `📦 <b>FILE BACKUP:</b> <code>${backupFileName}</code>\n` +
            `📦 Ukuran: <b>${archiveSize} KB</b>\n\n` +
            `📊 <b>STATISTIK DATA:</b>\n` +
            `├ 👥 Total Pengguna: <b>${userCount} orang</b>\n` +
            `├ 💎 Total Saldo User: <b>${formatRupiah(totalSaldo)}</b> (ikut terbackup)\n` +
            `├ 📜 Riwayat Transaksi: <b>${riwayatCount} record</b>\n` +
            `├ 🗂️ Total Tabel: <b>${totalTables} tabel</b>\n` +
            `├ ⚙️ Settings Bot: <b>Termasuk (Wajib Join & Notif Channel)</b>\n` +
            `└ 🖼️ Banner: <b>${bannerCount} file (dari ${activeBanners} aktif)</b>\n\n` +
            `🕒 <b>Waktu Backup:</b>\n${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n\n` +
            `✅ <b>Database (termasuk 💎 Saldo User) + ${bannerCount} Banner tersimpan dalam 1 file!</b>\n` +
            `📥 Untuk restore: kirim file <code>.bak</code> ini`;
        
        const finalCaption = caption;

        // [v7.5 FIX] Notif file backup DIHAPUS (permintaan user) — bot buyer tidak
        // lagi mengirim file .bak ke chat admin. Backup terpusat di GLOBAL BACKUP
        // (panel ADMIN BOT UTAMA di bot utama; database.db buyer ikut terbackup).
        // File backup tetap dibuat lokal lalu langsung dibersihkan (tanpa kirim).
        console.log(`📦 [BUYER] ${backupType} dibuat: ${backupFileName} (${archiveSize} KB) — TIDAK dikirim ke chat (v7.5).`);
        
        try { fs.unlinkSync(backupPath); } catch(e) {}
        try { fs.unlinkSync(tempDbPath); } catch(e) {}
        
        try {
            db.prepare(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('last_auto_backup', ?, datetime('now'))`).run(new Date().toISOString());
        } catch(e) {}
        
        return { success: true, userCount, riwayatCount, totalSaldo, bannerCount };
    } catch (err) {
        console.error(`❌ [${backupType}] Error:`, err.message);
        if (fs.existsSync(backupPath)) { try { fs.unlinkSync(backupPath); } catch(e) {} }
        if (fs.existsSync(tempDbPath)) { try { fs.unlinkSync(tempDbPath); } catch(e) {} }
        try {
            await bot.telegram.sendMessage(adminId, `❌ <b>${backupType} GAGAL</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, { parse_mode: 'HTML' });
        } catch(e) {}
        return { success: false, error: err.message };
    }
}

let autoBackupTimer = null;

async function runAutoBackupTask() {
    if (!AUTO_BACKUP_ENABLED) return;
    try {
        await bot.telegram.getMe();
        await performBackup(ADMIN_ID, true);
    } catch (e) {}
}

function scheduleAutoBackup() {
    if (autoBackupTimer) clearTimeout(autoBackupTimer);
    if (!AUTO_BACKUP_ENABLED) return;
    const intervalMs = Math.max(1, AUTO_BACKUP_MINUTES) * 60 * 1000;
    autoBackupTimer = setTimeout(async () => {
        await runAutoBackupTask();
        scheduleAutoBackup();
    }, intervalMs);
}

function rescheduleAutoBackup() {
    if (autoBackupTimer) { clearTimeout(autoBackupTimer); autoBackupTimer = null; }
    scheduleAutoBackup();
}

function startAutoBackup() {
    if (!AUTO_BACKUP_ENABLED) return;
    scheduleAutoBackup();
}

function stopAutoBackup() {
    if (autoBackupTimer) { clearTimeout(autoBackupTimer); autoBackupTimer = null; }
}

function getAutoBackupStatus() {
    const lastBackup = db.prepare(`SELECT value, updated_at FROM bot_settings WHERE key = 'last_auto_backup'`).get();
    let lastBackupText = "Belum pernah";
    let nextBackupText = "Tidak ada";
    if (lastBackup && lastBackup.value) {
        const lastDate = safeParseDate(lastBackup.value);
        lastBackupText = lastDate.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        const nextDate = new Date(lastDate.getTime() + (AUTO_BACKUP_MINUTES * 60 * 1000));
        nextBackupText = nextDate.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    }
    return { enabled: AUTO_BACKUP_ENABLED, intervalMinutes: AUTO_BACKUP_MINUTES, lastBackup: lastBackupText, nextBackup: nextBackupText };
}

bot.action('admin_backup_db', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery("📦 Memproses backup...").catch(() => {});
    const loadingMsg = await ctx.reply("⏳ <b>Sedang membuat backup...</b>\n\n📦 Memproses database + semua banner...", { parse_mode: 'HTML' });
    try {
        const result = await performBackup(ADMIN_ID, false);
        await bot.telegram.deleteMessage(ctx.chat.id, loadingMsg.message_id).catch(()=>{});
        if (result.success) {
            const sent = await ctx.reply(
                `✅ <b>BACKUP MANUAL SELESAI!</b>\n\n` +
                `📦 File unified backup (DB + ${result.bannerCount} Banner) telah dikirim.\n\n` +
                `📊 <b>DATA TERBACKUP:</b>\n├ 👥 User: <b>${result.userCount} orang</b>\n├ 💎 Total Saldo: <b>${formatRupiah(result.totalSaldo || 0)}</b>\n└ 📜 Riwayat: <b>${result.riwayatCount} record</b>\n🖼️ Banner: <b>${result.bannerCount} file</b>`,
                { 
                    parse_mode: 'HTML', 
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                        [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                    ])
                }
            );
            userActiveMsg.set(ctx.from.id, sent.message_id);
        }
    } catch (err) {
        await bot.telegram.deleteMessage(ctx.chat.id, loadingMsg.message_id).catch(()=>{});
    }
});

bot.action('admin_restore_db_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return ctx.answerCbQuery({ text: "❌ Bukan admin!", show_alert: true }).catch(() => {});
    await ctx.answerCbQuery().catch(() => {});
    waitingAdminRestore.add(ctx.from.id);
    setTimeout(() => waitingAdminRestore.delete(ctx.from.id), 300000);
    
    const text = 
        `📥 <b>RESTORE BACKUP (UNIFIED)</b>\n\n` +
        `Kirim file backup yang ingin di-restore:\n\n` +
        `📦 <b>File .bak</b> → Restore <b>Database + 💎 Saldo User + Semua Banner + Settings + 🛡️ Waktu Garansi</b> sekaligus\n` +
        `⚠️ <b>PERHATIAN:</b>\n` +
        `• Database akan <b>digabungkan</b>\n` +
        `• 💎 <b>Saldo user dipulihkan sesuai isi file backup</b>\n` +
        `• Banner akan <b>menimpa</b> banner lama\n\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    
    const inlineKb = Markup.inlineKeyboard([
        [Markup.button.callback('❌ Batal', 'cancel_input')],
        [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
    ]);
    await smartSendPhoto(ctx, text, { parse_mode: 'HTML', ...inlineKb });
});

bot.on('document', async (ctx) => {
    // 🟢 [TOPUP MANUAL] Admin upload QRIS sebagai FILE/GAMBAR (document).
    //    Dulu: hanya handler foto yang menangani -> file dikirim = DIAM total.
    if (ctx.from && Number(ctx.from.id) === Number(ADMIN_ID)) {
        const st = getUserState(ctx.from.id);
        if ((st && st.state === 'set_manual_qris') || manualQrisModeActive()) {
            const doc = ctx.message.document || {};
            const mime = String(doc.mime_type || '').toLowerCase();
            const fn = String(doc.file_name || '').toLowerCase();
            const isImg = mime.startsWith('image/') || fn.endsWith('.jpg') || fn.endsWith('.jpeg') || fn.endsWith('.png') || fn.endsWith('.webp');
            const admEN0 = getUserLang(ADMIN_ID) === 'en';
            if (!isImg) {
                return ctx.reply(admEN0
                    ? `⚠️ <b>Unsupported file for the QRIS photo.</b>\n${SEPARATOR_LINE}\n` +
                      `📸 Send it as an IMAGE — a photo or a .jpg/.png file.\n` +
                      `✋ Tap 📤 Upload again if you want to restart.`
                    : `⚠️ <b>File tidak didukung untuk foto QRIS.</b>\n${SEPARATOR_LINE}\n` +
                      `📸 Kirim sebagai GAMBAR — foto atau file .jpg/.png.\n` +
                      `✋ Klik 📤 Upload lagi jika ingin mengulang.`, { parse_mode: 'HTML' }).catch(() => {});
            }
            clearUserState(ctx.from.id);
            manualQrisModeClear();
            try {
                const admEN = getUserLang(ADMIN_ID) === 'en';
                // Unduh file -> re-upload sebagai FOTO agar file_id bertipe photo
                // (sendPhoto ke user wajib file_id photo, bukan file_id document).
                const fileLink = await bot.telegram.getFileLink(doc.file_id);
                const response = await axios.get(fileLink.toString(), { responseType: 'arraybuffer', timeout: 60000 });
                const imageBuffer = Buffer.from(response.data, 'binary');
                const successCaption = admEN
                    ? `✅ <b>MANUAL QRIS PHOTO SAVED!</b>\n${SEPARATOR_LINE}\n` +
                      `🟢 <b>Manual Transfer</b> is now <b>ACTIVE</b> in the 💎 Balance Top-up menu.\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 Set the payment info (optional) so users know the account/recipient.`
                    : `✅ <b>FOTO QRIS MANUAL TERSIMPAN!</b>\n${SEPARATOR_LINE}\n` +
                      `Metode 🟢 <b>Transfer Manual</b> sekarang <b>AKTIF</b> di menu 💎 Topup Saldo.\n` +
                      `${SEPARATOR_LINE}\n` +
                      `💡 Set info pembayaran (opsional) agar user tahu rekening/a.n. tujuan.`;
                const sent = await bot.telegram.sendPhoto(ctx.from.id, { source: imageBuffer, filename: 'qris-manual.png' }, { caption: successCaption, parse_mode: 'HTML', ...mqAdminKb() });
                const ph = (sent && sent.photo && sent.photo.length) ? sent.photo[sent.photo.length - 1] : null;
                if (!ph || !ph.file_id) throw new Error('file_id photo tidak didapat dari hasil konversi');
                mqSaveSetting('manual_qris_file_id', ph.file_id);
            } catch (e) {
                console.error('🟢 [TOPUP-MANUAL] simpan QRIS (document) error:', e.message);
                const admEN = getUserLang(ADMIN_ID) === 'en';
                await ctx.reply(admEN
                    ? `❌ <b>Failed to save the QRIS photo.</b>\n${SEPARATOR_LINE}\n` +
                      `⚠️ Error: <code>${escapeHtml(e.message)}</code>\n` +
                      `🔁 Try again — send the image as a PHOTO (compressed).`
                    : `❌ <b>Gagal menyimpan foto QRIS.</b>\n${SEPARATOR_LINE}\n` +
                      `⚠️ Error: <code>${escapeHtml(e.message)}</code>\n` +
                      `🔁 Coba lagi — kirim gambarnya sebagai FOTO (terkompresi).`, { parse_mode: 'HTML' }).catch(() => {});
            }
            return;
        }
    }
    if (ctx.from.id !== ADMIN_ID || !waitingAdminRestore.has(ctx.from.id)) return;
    
    const doc = ctx.message.document;
    const fileName = (doc.file_name || '').toLowerCase();
    
    const isDbFile = fileName.endsWith('.db') || fileName.endsWith('.sqlite') || fileName.endsWith('.sqlite3');
    const isImageFile = fileName.endsWith('.jpg') || fileName.endsWith('.jpeg') || fileName.endsWith('.png');
    const isUnifiedBackup = fileName.endsWith('.bak');
    if (global.__CF_WORKERS && (isDbFile || isUnifiedBackup)) {
        // 🟦 WORKERS: tidak ada disk — restore database dari file dinonaktifkan
        return ctx.reply("🟦 <b>RESTORE DATABASE TIDAK TERSEDIA DI CLOUDFLARE WORKERS</b>\n\nDi Workers tidak ada disk — restore dari file .db/.bak dinonaktifkan.\nBackup tetap bisa dibuat & diunduh (berisi dump database JSON + banner + settings).\nUntuk memindahkan data antar server: gunakan GLOBAL BACKUP / dump JSON, atau deploy ulang dari GitHub.", { parse_mode: 'HTML' });
    }
    
    if (!isDbFile && !isImageFile && !isUnifiedBackup) {
        return ctx.reply("❌ Format tidak didukung! Kirim .bak, .db, atau .jpg/.png", { parse_mode: 'HTML' });
    }
    
    waitingAdminRestore.delete(ctx.from.id);
    
    const lastMsgId = userActiveMsg.get(ctx.from.id);
    if (lastMsgId) {
        await bot.telegram.deleteMessage(ctx.from.id, lastMsgId).catch(()=>{});
        userActiveMsg.delete(ctx.from.id);
    }
    
    const statusMsg = await ctx.reply("⏳ <b>Mengunduh file...</b>", { parse_mode: 'HTML' });
    
    if (isUnifiedBackup) {
        try {
            const fileLink = await bot.telegram.getFileLink(doc.file_id);
            const response = await axios({ url: fileLink.toString(), responseType: 'arraybuffer', timeout: 60000 });
            const archiveBuffer = Buffer.from(response.data, 'binary');
            const files = extractUnifiedBackup(archiveBuffer);
            
            let dbRestored = false;
            let bannerRestored = 0;
            let usersRestoredCount = 0;
            let refHistRestoredCount = 0;
            let garansiRestoredVal = null; // 🛡️ [v7.7] nilai waktu garansi hasil restore
            const tempDbPath = './database_restore_temp.db';
            
            for (const file of files) {
                if (file.name === 'database.db') {
                    try { if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath); } catch(e) {}
                    fs.writeFileSync(tempDbPath, file.buffer);
                    
                    try { db.exec(`DETACH DATABASE temp_db`); } catch(e) {}
                    db.exec(`ATTACH DATABASE '${tempDbPath}' AS temp_db`);
                    db.exec('BEGIN TRANSACTION');
                    
                    try {
                        // 💎 [FIX SALDO] Restore bot_users SECARA LENGKAP (semua kolom yang cocok:
                        // saldo, referral_code, referred_by ikut ter-restore).
                        // INSERT OR REPLACE = user yang sudah ada di DB live DIPERBARUI sesuai isi backup,
                        // jadi saldo kembali PERSIS seperti saat backup dibuat.
                        // (Sebelumnya: INSERT OR IGNORE hanya 4 kolom -> saldo jadi 0 setelah restore)
                        const tempHasBotUsers = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='bot_users'`).get();
                        if (tempHasBotUsers) {
                            const mainColsU = db.prepare(`PRAGMA table_info('bot_users')`).all().map(c => c.name);
                            const tempColsU = db.prepare(`PRAGMA temp_db.table_info('bot_users')`).all().map(c => c.name);
                            const commonColsU = mainColsU.filter(c => tempColsU.includes(c));
                            if (commonColsU.length > 0) {
                                const colListU = commonColsU.map(c => `"${c}"`).join(', ');
                                const rU = db.prepare(`INSERT OR REPLACE INTO "bot_users" (${colListU}) SELECT ${colListU} FROM temp_db."bot_users"`).run();
                                usersRestoredCount = rU.changes;
                            }
                        }
                        const tempHasGmail = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='gmail_purchases'`).get();
                        if (tempHasGmail) {
                            const mainCols = db.prepare(`PRAGMA table_info('gmail_purchases')`).all().map(c => c.name);
                            const tempCols = db.prepare(`PRAGMA temp_db.table_info('gmail_purchases')`).all().map(c => c.name);
                            const commonCols = mainCols.filter(c => tempCols.includes(c));
                            if (commonCols.length > 0) {
                                const colList = commonCols.map(c => `"${c}"`).join(', ');
                                db.prepare(`INSERT OR IGNORE INTO "gmail_purchases" (${colList}) SELECT ${colList} FROM temp_db."gmail_purchases"`).run();
                            }
                        }
                        const tempHasSettings = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='bot_settings'`).get();
                        if (tempHasSettings) {
                            const mainCols = db.prepare(`PRAGMA table_info('bot_settings')`).all().map(c => c.name);
                            const tempCols = db.prepare(`PRAGMA temp_db.table_info('bot_settings')`).all().map(c => c.name);
                            const commonCols = mainCols.filter(c => tempCols.includes(c));
                            if (commonCols.length > 0) {
                                const colList = commonCols.map(c => `"${c}"`).join(', ');
                                db.prepare(`INSERT OR REPLACE INTO "bot_settings" (${colList}) SELECT ${colList} FROM temp_db."bot_settings"`).run();
                            }
                        }
                        const tempHasStates = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='user_states'`).get();
                        if (tempHasStates) {
                            const mainCols = db.prepare(`PRAGMA table_info('user_states')`).all().map(c => c.name);
                            const tempCols = db.prepare(`PRAGMA temp_db.table_info('user_states')`).all().map(c => c.name);
                            const commonCols = mainCols.filter(c => tempCols.includes(c));
                            if (commonCols.length > 0) {
                                const colList = commonCols.map(c => `"${c}"`).join(', ');
                                db.prepare(`INSERT OR REPLACE INTO "user_states" (${colList}) SELECT ${colList} FROM temp_db."user_states"`).run();
                            }
                        }
                        // 💎 [FIX SALDO] Restore riwayat bonus referral (pendukung statistik saldo user)
                        const tempHasRefHist = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='referral_history'`).get();
                        if (tempHasRefHist) {
                            const mainColsR = db.prepare(`PRAGMA table_info('referral_history')`).all().map(c => c.name);
                            const tempColsR = db.prepare(`PRAGMA temp_db.table_info('referral_history')`).all().map(c => c.name);
                            const commonColsR = mainColsR.filter(c => tempColsR.includes(c));
                            if (commonColsR.length > 0) {
                                const colListR = commonColsR.map(c => `"${c}"`).join(', ');
                                const rR = db.prepare(`INSERT OR IGNORE INTO "referral_history" (${colListR}) SELECT ${colListR} FROM temp_db."referral_history"`).run();
                                refHistRestoredCount = rR.changes;
                            }
                        }
                        // 🛡️ [v7.7 GARANSI IKUT RESTORE] Tabel settings (waktu garansi pembeli) ikut dipulihkan
                        garansiRestoredVal = __restoreGaransiSettingsFromBackup();
                        db.exec('COMMIT');
                        dbRestored = true;
                    } catch (errTrans) {
                        try { db.exec('ROLLBACK'); } catch(e) {}
                        throw errTrans;
                    }
                    try { db.exec(`DETACH DATABASE temp_db`); } catch(e) {}
                    try { fs.unlinkSync(tempDbPath); } catch(e) {}
                }
                
                const bannerFiles = Object.values(BANNER_TYPES).map(b => b.file);
                if (bannerFiles.includes(file.name)) {
                    if (!fs.existsSync(BANNER_DIR)) fs.mkdirSync(BANNER_DIR, { recursive: true });
                    fs.writeFileSync(path.join(BANNER_DIR, file.name), file.buffer);
                    bannerRestored++;
                }
            }
            __bannerPathCacheClear(); // ⚡ cache banner path & file_id dibuang agar banner hasil restore langsung tampil
            
            try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch(e) {}
            
            loadBackupSettings();
            loadJoinChannelSettings();
            loadNotifChannelSettings();
            loadAutoBcSettings();
            rescheduleAutoBackup();
            channelCache.clear();
            
            await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
            
            const afterUsers = db.prepare(`SELECT COUNT(*) as c FROM bot_users`).get().c;
            const afterRiwayat = db.prepare(`SELECT COUNT(*) as c FROM gmail_purchases`).get().c;
            // 💎 [FIX SALDO] Tampilkan total saldo user setelah restore
            let afterSaldo = 0;
            try { afterSaldo = db.prepare(`SELECT COALESCE(SUM(saldo), 0) as s FROM bot_users`).get().s || 0; } catch (e) {}
            const bannerInfo = getBannerInfo();
            const activeBanners = Object.values(bannerInfo).filter(b => b.exists).length;
            
            const successText = 
                `✅ <b>RESTORE UNIFIED BACKUP BERHASIL!</b>\n\n` +
                `📦 <b>File diekstrak:</b> ${files.length} file\n` +
                `📥 <b>HASIL RESTORE:</b>\n` +
                `├ 📊 Database: <b>${dbRestored ? '✅ Berhasil' : '❌ Gagal'}</b>\n` +
                `├ 💎 Saldo User: <b>${dbRestored ? `✅ Dipulihkan (${usersRestoredCount} user)` : '❌ Gagal'}</b>\n` +
                `├ 🎁 Bonus Referral: <b>${dbRestored ? `✅ ${refHistRestoredCount} record` : '❌ Gagal'}</b>\n` +
                `├ ⚙️ Settings: <b>${dbRestored ? '✅ Berhasil (Wajib Join & Notif Channel)' : '❌ Gagal'}</b>\n` +
                `├ 🛡️ Waktu Garansi: <b>${dbRestored ? (garansiRestoredVal != null ? `✅ ${garansiRestoredVal} menit (ikut ter-restore)` : '➖ tetap (tidak ada di backup)') : '❌ Gagal'}</b>\n` +
                `└ 🖼️ Banner: <b>${bannerRestored > 0 ? `✅ ${bannerRestored} file` : '⚠️ Tidak ada di backup'}</b>\n\n` +
                `📊 <b>DATA SAAT INI:</b>\n` +
                `├ 👥 Total User: <b>${afterUsers} orang</b>\n` +
                `├ 💎 Total Saldo User: <b>${formatRupiah(afterSaldo)}</b>\n` +
                `├ 📜 Riwayat: <b>${afterRiwayat} record</b>\n` +
                `└ 🖼️ Banner Aktif: <b>${activeBanners}/${Object.keys(BANNER_TYPES).length} jenis</b>`;
            
            const sent = await ctx.reply(successText, { 
                parse_mode: 'HTML', 
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            });
            userActiveMsg.set(ctx.from.id, sent.message_id);
        } catch (err) {
            try { db.exec(`DETACH DATABASE temp_db`); } catch(e) {}
            if (fs.existsSync('./database_restore_temp.db')) { try { fs.unlinkSync('./database_restore_temp.db'); } catch(e) {} }
            await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
            const sent = await ctx.reply(`❌ <b>GAGAL RESTORE</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, { 
                parse_mode: 'HTML', 
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            }).catch(()=>{});
            if (sent) userActiveMsg.set(ctx.from.id, sent.message_id);
        }
        return;
    }
    
    if (isImageFile) {
        try {
            const fileLink = await bot.telegram.getFileLink(doc.file_id);
            const response = await axios({ url: fileLink.toString(), responseType: 'arraybuffer', timeout: 30000 });
            if (!fs.existsSync(BANNER_DIR)) fs.mkdirSync(BANNER_DIR, { recursive: true });
            const imageBuffer = Buffer.from(response.data, 'binary');
            let targetType = 'main';
            const fileNameLower = fileName.toLowerCase();
            for (const [key, info] of Object.entries(BANNER_TYPES)) {
                if (fileNameLower.includes(key.toLowerCase()) || fileNameLower.includes(info.file.toLowerCase())) {
                    targetType = key;
                    break;
                }
            }
            const targetPath = path.join(BANNER_DIR, BANNER_TYPES[targetType].file);
            fs.writeFileSync(targetPath, imageBuffer);
            
            await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
            const sent = await ctx.reply(`✅ <b>BANNER DIPULIHKAN</b>\n🖼️ Tipe: ${BANNER_TYPES[targetType].label}\n📦 Ukuran: ${(imageBuffer.length / 1024).toFixed(2)} KB`, { 
                parse_mode: 'HTML', 
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            });
            userActiveMsg.set(ctx.from.id, sent.message_id);
        } catch (err) {
            await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
            const sent = await ctx.reply(`❌ <b>GAGAL RESTORE BANNER</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, { 
                parse_mode: 'HTML', 
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            }).catch(()=>{});
            if (sent) userActiveMsg.set(ctx.from.id, sent.message_id);
        }
        return;
    }
    
    let tempAttached = false;
    const tempDbPath = './database_temp.db';
    try {
        if (fs.existsSync(tempDbPath)) { try { fs.unlinkSync(tempDbPath); } catch(e) {} }
        
        const fileLink = await bot.telegram.getFileLink(doc.file_id);
        // 🟦 WORKERS: adapter fetch axios tidak mendukung responseType:'stream' —
        //    unduh arraybuffer lalu tulis sekali (hasil akhirnya sama).
        const response = await axios({ url: fileLink.toString(), responseType: 'arraybuffer', timeout: 30000 });
        fs.writeFileSync(tempDbPath, Buffer.from(response.data));
        
        let testDb = new Database(tempDbPath, { readonly: true });
        const backupStats = {
            users: 0, gmailPurchases: 0, settings: 0,
            tables: testDb.prepare(`SELECT COUNT(*) as c FROM sqlite_master WHERE type='table'`).get().c
        };
        try { backupStats.users = testDb.prepare(`SELECT COUNT(*) as c FROM bot_users`).get().c; } catch(e) {}
        try { backupStats.gmailPurchases = testDb.prepare(`SELECT COUNT(*) as c FROM gmail_purchases`).get().c; } catch(e) {}
        try { backupStats.settings = testDb.prepare(`SELECT COUNT(*) as c FROM bot_settings`).get().c; } catch(e) {}
        testDb.close();
        
        try { db.exec(`DETACH DATABASE temp_db`); } catch(e) {}
        db.exec(`ATTACH DATABASE '${tempDbPath}' AS temp_db`);
        tempAttached = true;
        
        db.exec('BEGIN TRANSACTION');
        const restoreResult = { usersRestored: 0, refHistRestored: 0, gmailInserted: 0, settingsUpdated: 0 };
        
        try {
            // 💎 [FIX SALDO] Restore bot_users SECARA LENGKAP (saldo, referral_code, referred_by ikut)
            // INSERT OR REPLACE = saldo user di DB live diperbarui sesuai isi backup .db
            const tempHasBotUsers = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='bot_users'`).get();
            if (tempHasBotUsers) {
                const mainColsU = db.prepare(`PRAGMA table_info('bot_users')`).all().map(c => c.name);
                const tempColsU = db.prepare(`PRAGMA temp_db.table_info('bot_users')`).all().map(c => c.name);
                const commonColsU = mainColsU.filter(c => tempColsU.includes(c));
                if (commonColsU.length > 0) {
                    const colListU = commonColsU.map(c => `"${c}"`).join(', ');
                    const r = db.prepare(`INSERT OR REPLACE INTO "bot_users" (${colListU}) SELECT ${colListU} FROM temp_db."bot_users"`).run();
                    restoreResult.usersRestored = r.changes;
                }
            }
            const tempHasGmail = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='gmail_purchases'`).get();
            if (tempHasGmail) {
                const mainCols = db.prepare(`PRAGMA table_info('gmail_purchases')`).all().map(c => c.name);
                const tempCols = db.prepare(`PRAGMA temp_db.table_info('gmail_purchases')`).all().map(c => c.name);
                const commonCols = mainCols.filter(c => tempCols.includes(c));
                if (commonCols.length > 0) {
                    const colList = commonCols.map(c => `"${c}"`).join(', ');
                    const r = db.prepare(`INSERT OR IGNORE INTO "gmail_purchases" (${colList}) SELECT ${colList} FROM temp_db."gmail_purchases"`).run();
                    restoreResult.gmailInserted = r.changes;
                }
            }
            const tempHasSettings = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='bot_settings'`).get();
            if (tempHasSettings) {
                const mainCols = db.prepare(`PRAGMA table_info('bot_settings')`).all().map(c => c.name);
                const tempCols = db.prepare(`PRAGMA temp_db.table_info('bot_settings')`).all().map(c => c.name);
                const commonCols = mainCols.filter(c => tempCols.includes(c));
                if (commonCols.length > 0) {
                    const colList = commonCols.map(c => `"${c}"`).join(', ');
                    const r = db.prepare(`INSERT OR REPLACE INTO "bot_settings" (${colList}) SELECT ${colList} FROM temp_db."bot_settings"`).run();
                    restoreResult.settingsUpdated = r.changes;
                }
            }
            // 💎 [FIX SALDO] Restore riwayat bonus referral (pendukung statistik saldo user)
            const tempHasRefHist = db.prepare(`SELECT name FROM temp_db.sqlite_master WHERE type='table' AND name='referral_history'`).get();
            if (tempHasRefHist) {
                const mainColsR = db.prepare(`PRAGMA table_info('referral_history')`).all().map(c => c.name);
                const tempColsR = db.prepare(`PRAGMA temp_db.table_info('referral_history')`).all().map(c => c.name);
                const commonColsR = mainColsR.filter(c => tempColsR.includes(c));
                if (commonColsR.length > 0) {
                    const colListR = commonColsR.map(c => `"${c}"`).join(', ');
                    const rR = db.prepare(`INSERT OR IGNORE INTO "referral_history" (${colListR}) SELECT ${colListR} FROM temp_db."referral_history"`).run();
                    restoreResult.refHistRestored = rR.changes;
                }
            }
            // 🛡️ [v7.7 GARANSI IKUT RESTORE] Tabel settings (waktu garansi pembeli) ikut dipulihkan
            restoreResult.garansi = __restoreGaransiSettingsFromBackup();
            db.exec('COMMIT');
        } catch (errTrans) {
            try { db.exec('ROLLBACK'); } catch(e) {}
            throw errTrans;
        }
        
        try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch(e) {}
        
        loadBackupSettings();
        loadJoinChannelSettings();
        loadNotifChannelSettings();
        loadAutoBcSettings();
        rescheduleAutoBackup();
        channelCache.clear();
        
        try { db.exec(`DETACH DATABASE temp_db`); tempAttached = false; } catch(e) {}
        try { fs.unlinkSync(tempDbPath); } catch(e) {}
        
        await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
        // 💎 [FIX SALDO] Tampilkan total saldo user setelah restore selesai
        let afterSaldoDb = 0;
        try { afterSaldoDb = db.prepare(`SELECT COALESCE(SUM(saldo), 0) as s FROM bot_users`).get().s || 0; } catch (e) {}
        const sent = await ctx.reply(
            `✅ <b>RESTORE DATABASE BERHASIL!</b>\n\n` +
            `📥 <b>HASIL:</b>\n├ ✅ User (💎 saldo ikut dipulihkan): <b>${restoreResult.usersRestored}</b>\n├ ✅ Bonus Referral: <b>+${restoreResult.refHistRestored} record</b>\n├ ✅ Riwayat: <b>+${restoreResult.gmailInserted}</b>\n├ ✅ Settings: <b>${restoreResult.settingsUpdated} (Termasuk Wajib Join & Notif Channel)</b>\n└ 🛡️ Waktu Garansi: <b>${restoreResult.garansi != null ? `✅ ${restoreResult.garansi} menit (ikut ter-restore)` : '➖ tetap (tidak ada di backup)'}</b>\n\n💎 <b>Total Saldo User sekarang: ${formatRupiah(afterSaldoDb)}</b>`,
            { 
                parse_mode: 'HTML', 
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                    [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
                ])
            }
        );
        userActiveMsg.set(ctx.from.id, sent.message_id);
    } catch (err) {
        try { db.exec('ROLLBACK'); } catch(e) {}
        if (tempAttached) { try { db.exec(`DETACH DATABASE temp_db`); } catch(e) {} }
        if (fs.existsSync(tempDbPath)) { try { fs.unlinkSync(tempDbPath); } catch(e) {} }
        await bot.telegram.deleteMessage(ctx.from.id, statusMsg.message_id).catch(()=>{});
        const sent = await ctx.reply(`❌ <b>GAGAL RESTORE</b>\n\nError: <code>${escapeHtml(err.message)}</code>`, { 
            parse_mode: 'HTML', 
            ...Markup.inlineKeyboard([
                [Markup.button.callback('🔙 Kembali ke Panel', 'admin_back_panel')],
                [Markup.button.callback('🏠 Menu Utama', 'send_main_menu')]
            ])
        }).catch(()=>{});
        if (sent) userActiveMsg.set(ctx.from.id, sent.message_id);
    }
});

bot.action('admin_broadcast_prompt', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    setUserState(ctx.from.id, 'broadcast');
    const text = `📢 <b>BROADCAST PESAN</b>\n\n💬 Silakan ketik pesan yang ingin dikirim ke <b>SEMUA PENGGUNA</b>.\n❌ Klik tombol <b>"❌ Batal"</b> di bawah untuk membatalkan.`;
    await ctx.answerCbQuery().catch(() => {});
    try { await ctx.deleteMessage(); } catch(e) {}
    const sent = await ctx.reply(text, { 
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
            [Markup.button.callback('❌ Batal', 'cancel_input')],
            [Markup.button.callback('🔙 Kembali ke Menu Utama', 'send_main_menu')]
        ])
    });
    userActiveMsg.set(ctx.from.id, sent.message_id);
});

bot.action('admin_list_referral', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    await showReferralList(ctx, 1);
});

bot.action(/^admin_reflist_p_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    await showReferralList(ctx, parseInt(ctx.match[1]));
});

bot.action(/^admin_refdetail_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    await showReferralDetail(ctx, Number(ctx.match[1]), 1);
});

bot.action(/^admin_refdetail_p_(\d+)_(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    await ctx.answerCbQuery().catch(() => {});
    await showReferralDetail(ctx, Number(ctx.match[1]), parseInt(ctx.match[2]));
});

bot.action('admin_back_panel', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    // 🛠️ [FIX BATAL] Kembali ke Panel juga menghapus state input yang masih nyangkut
    clearUserState(ctx.from.id);
    waitingAdminRestore.delete(ctx.from.id);
    await ctx.answerCbQuery().catch(() => {});
    await showAdminPanel(ctx);
});

// ======================================================
// ❌ [TOMBOL BATAL UNIVERSAL] Semua proses input (set harga, banner, broadcast,
// restore, klaim garansi, chat, dll) bisa dibatalkan cukup dengan TOMBOL "❌ Batal"
// — tidak perlu lagi mengetik /cancel. Menghapus SEMUA state yang nyangkut,
// lalu kembali ke Panel Admin (admin) / Menu Utama (user biasa).
// ======================================================
bot.action('cancel_input', async (ctx) => {
    await ctx.answerCbQuery('❌ Dibatalkan').catch(() => {});
    clearUserState(ctx.from.id);
    waitingAdminRestore.delete(ctx.from.id);
    userActiveMsg.delete(ctx.from.id);
    if (Number(ctx.from.id) === ADMIN_ID) {
        return showAdminPanel(ctx);
    }
    return showMainMenu(ctx);
});

// ======================================================
// 🏷️ [v9.22] PANEL EDIT SETING-BUYER — "add setedit seting-buyer.js di
//    semua bot" (permintaan user). Panel yang sama (modules/setingeditbuyer.js)
//    juga terpasang di BOT UTAMA & tiap INSTANCE SEWAAN; di sini bot buyer
//    mengedit config file MILIK DIRINYA SENDIRI:
//      • mode utama         -> seting-buyer.js (folder utama, bedah baris —
//                              komentar & format file tetap utuh)
//      • mode instance sewa -> seting-buyer.json folder instance (BOT_TOKEN &
//                              ADMIN_ID terlindungi — dikelola panel 🏷️ sewa)
//    Fitur: daftar kunci (paginasi + sensor 🔑/🔓), ubah nilai (tipe dijaga),
//    tambah/hapus kunci, validasi token (format + getMe + anti 409 vs bot
//    utama), ♻️ Restart Bot Buyer (pm2 otomatis / self-respawn).
//    Pintu: /setbuyer (alias /setbuyered, /setingbuyer, /editbuyered) +
//    tombol "⚙️ Edit Seting-Buyer.js" di 🛠️ Panel Admin.
//    Didaftar DI AKHIR file supaya sesi input teks panel tidak ditelan mesin
//    state di atas (middleware teks selalu next() bila tidak ada state
//    aktif) dan /cancel dsb. tetap diproses bot.command di atasnya.
// ======================================================
try {
    require('./modules/setingeditbuyer')({
        bot,
        adminIds: [String(ADMIN_ID || '')],
        vars: seting,
        fs, path, https,
        LINE_SEP: SEPARATOR_LINE,
        LINE_SHORT: '─────────────────────',
        PBTN: (t, c) => Markup.button.callback(t, c),
        DBTN: (t, c) => Markup.button.callback(t, c),
        SBTN: (t, c) => Markup.button.callback(t, c),
        escapeHtml,
        safeReply: async (ctx, txt, opts) => {
            try { return await ctx.reply(txt, opts); } catch (e) { try { return await ctx.reply(txt); } catch (e2) { return null; } }
        },
        safeEdit: async (ctx, txt, opts) => {
            try { return await ctx.editMessageText(txt, opts); } catch (e) {
                try { return await ctx.editMessageText(txt); } catch (e2) { try { return await ctx.reply(txt); } catch (e3) { return null; } }
            }
        },
        isBuyerBot: true, // [v9.22] tanda host buyer: jalur restart & label konteks menyesuaikan
    });
} catch (eSetBuyerEditOwn) {
    console.error('⚠️ [BUYER] modules/setingeditbuyer.js gagal dimuat (panel edit config nonaktif — bot tetap jalan):', (eSetBuyerEditOwn && eSetBuyerEditOwn.message) || eSetBuyerEditOwn);
}

bot.command('cancel', async (ctx) => {
    clearUserState(ctx.from.id);
    waitingAdminRestore.delete(ctx.from.id);
    await ctx.reply("✅ Semua aksi dibatalkan. Kembali ke menu utama.", { parse_mode: 'HTML' }).catch(() => {});
    return showMainMenu(ctx);
});

bot.command('stop', async (ctx) => { clearUserState(ctx.from.id); try { return await showMainMenu(ctx); } catch (e) { return __buyerDegradedReply(ctx, e); } });
bot.command('menu', async (ctx) => { clearUserState(ctx.from.id); try { return await showMainMenu(ctx); } catch (e) { return __buyerDegradedReply(ctx, e); } });

// ==========================================================
// 🛡️ [NET-GUARD BUYER] INTERNET MATI = BOT BUYER TETAP JALAN
//   • Start tanpa internet → tunggu + coba lagi tiap 10 dtk (dulu: langsung
//     menyerah, buyer mati sampai di-restart manual).
//   • Polling putus di tengah jalan → nyala ulang otomatis 5 dtk setelah
//     loop berhenti (pesan user tidak hilang — offset Telegram aman).
//   • Token salah (401/409) → pesan jelas; buyer berhenti, BOT UTAMA tetap jalan.
// ==========================================================
let __BUYER_POLLING = false;
let __BUYER_NET_OFF = false;
function __buySleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function __buyIsAuthError(err) {
    const c = String((err && err.response && err.response.error_code) || (err && err.code) || '');
    const m = String((err && err.message) || ((err && typeof err === 'object') ? JSON.stringify(err) : err));
    return c === '401' || c === '409' || m.includes('401') || m.includes('409');
}
function __buyGetMeTimeout(ms = 20000) {
    return Promise.race([
        bot.telegram.getMe(),
        __buySleep(ms).then(() => { throw new Error('ETIMEDOUT getMe >' + Math.round(ms / 1000) + 's (internet nyangkut/gangguan)'); }),
    ]);
}

// 🟦 CLOUDFLARE WORKERS: tick terjadwal buyer — pulihkan polling pembayaran
// QRIS pending yang terhenti saat Durable Object di-evict, sehingga status
// bayar tetap dicek tiap menit walau tidak ada interaksi user.
async function __cfTickBuyer() {
    try {
        const tops = db.prepare(`SELECT id, ref, user_id, amount FROM saldo_topups WHERE status='pending' AND method='apiqris' ORDER BY id DESC LIMIT 25`).all();
        for (const t of tops) { try { startTopupPolling(t.id, t.ref, t.user_id, t.amount); } catch (e) {} }
    } catch (e) {}
    try {
        const ps = db.prepare(`SELECT id, pay_trx_id, buyer_id, amount FROM gmail_purchases WHERE status='pending' AND payment_method='apiqris' ORDER BY id DESC LIMIT 25`).all();
        for (const p of ps) { try { startPolling(p.id, p.pay_trx_id, p.buyer_id, p.amount); } catch (e) {} }
    } catch (e) {}
}

// ==========================================================
// 🛡️ [FIX TOMBOL DIAM v1] FALLBACK CALLBACK TIDAK DIKENALI (BOT BUYER)
//   Terdaftar SETELAH semua handler — hanya kena callback yang TIDAK cocok
//   dengan bot.action manapun. Menyembuhkan tombol DIAM pada PESAN LAMA
//   (format callback_data versi lama): dulu klik -> diam total, kini ada
//   alert jelas + saran buka menu terbaru.
// ==========================================================
bot.on('callback_query', async (ctx) => {
    try { await ctx.answerCbQuery('⚠️ Tombol ini sudah tidak berfungsi (kemungkinan dari pesan lama). Buka menu terbaru: kirim /start.', { show_alert: true }); }
    catch (e) { try { await ctx.answerCbQuery(); } catch (e2) {} }
});

async function startBuyerBot() {
    if (!__BUYER_OK) {
        console.log("⏭️  [BUYER] Start dilewati: BOT_TOKEN di seting-buyer.js masih kosong.");
        return;
    }
    if (__BUYER_POLLING) {
        console.log("⏭️  [BUYER] Start dilewati: bot buyer sudah berjalan (anti start ganda).");
        return;
    }
    try { globalThis.__BUYER_STAGE = 'banner'; } catch (e) {}
    await ensureBannerExists();
    try { globalThis.__BUYER_STAGE = 'repair'; } catch (e) {}
    repairRewardHolds(); // 🛡️ [FIX GARANSI v3] pulihkan hold_until kosong agar klaim garansi tidak salah bilang "sudah berakhir"

    // 🟦 CLOUDFLARE WORKERS MODE — webhook, bukan polling
    if (global.__CF_WORKERS) {
        try { globalThis.__BUYER_STAGE = 'getme'; } catch (e) {}
        try { await __buyGetMeTimeout(); }
        catch (err) {
            if (__buyIsAuthError(err)) { try { globalThis.__BUYER_STAGE = 'getme-auth-error'; globalThis.__BUYER_BOOT_ERROR = String((err && err.message) || err).slice(0, 300); } catch (e) {} __buyerLaunchError(err); return; }
            console.warn('⚠️ [WORKERS][BUYER] getMe gagal saat boot:', (err && err.message) || err);
        }
        global.__BUYER_HANDLE = (update) => bot.handleUpdate(update);
        global.__CF_TOKENS_BUYER = seting.BOT_TOKEN;
        global.__CF_TICK_BUYER = __cfTickBuyer;
        try { globalThis.__BUYER_STAGE = 'ready'; globalThis.__BUYER_BOOT_ERROR = null; } catch (e) {}
        BOT_START_TIME = Date.now();
        console.log('🟦 [WORKERS] Bot buyer siap (mode webhook).');
        return;
    }

    // [v2.5 FIX] Telegraf 4.16: launch() tidak pernah resolve saat polling sukses.
    // 🛡️ [NET-GUARD] Internet mati saat start → TUNGGU & COBA LAGI otomatis
    // (tidak menyerah). Token salah (401/409) → pesan jelas, buyer berhenti,
    // bot utama tetap jalan normal.
    for (;;) {
        try { await __buyGetMeTimeout(); break; }
        catch (err) {
            if (__buyIsAuthError(err)) { __buyerLaunchError(err); return; }
            if (!__BUYER_NET_OFF) {
                console.error('📵 [NET-GUARD][BUYER] Internet belum nyambung — bot buyer MENUNGGU & mencoba lagi otomatis tiap 10 detik.');
            }
            __BUYER_NET_OFF = true;
            await __buySleep(10000);
        }
    }
    if (__BUYER_NET_OFF) { console.log('✅ [NET-GUARD][BUYER] Internet kembali — bot buyer menyala sekarang.'); __BUYER_NET_OFF = false; }
    __BUYER_POLLING = true;
    // ⚡ [TUNING] dropPendingUpdates: true -> tanpa banjir backlog lama setelah
    //    restart; allowedUpdates: hanya message+callback_query (yang dipakai
    //    handler) -> Telegram tidak mengirim update tak berguna = polling ringan.
    bot.launch({ dropPendingUpdates: true, allowedUpdates: ['message', 'callback_query'] }).then(() => { __BUYER_POLLING = false; }).catch((err) => {
        __BUYER_POLLING = false;
        if (__buyIsAuthError(err)) { __buyerLaunchError(err); return; }
        console.warn('⚠️ [NET-GUARD][BUYER] Loop polling berhenti: ' + ((err && err.message) || err));
        console.warn('   ♻️ Bot buyer standby — nyala ulang otomatis begitu internet kembali.');
        __buySleep(5000).then(() => { startBuyerBot().catch((e2) => console.error('❌ [BUYER] startBuyerBot error:', (e2 && e2.message) || e2)); });
    });

    BOT_START_TIME = Date.now();
        console.log("✅ Bot Buyer Gmail berjalan...");
        console.log(`🖼️ Multi-Banner System: ${Object.keys(BANNER_TYPES).length} jenis banner`);
        console.log(`👤 Admin ID: ${ADMIN_ID}`);
        console.log(`💳 Payment Gateway: APIQRIS (app.apiqris.com)${apiqrisReady() ? ' READY (sumber: ' + apiqrisCredsNow().keySrc + ')' : ' (belum diatur — /setapiqris)'}`);
        console.log(`💎 Topup Saldo: AKTIF (🔵 QRIS APIQris${apiqrisReady() ? ' ✅' : ' ❌'})`);
        console.log(`📦 Backup: UNIFIED (Database + Semua Banner + Settings dalam 1 file .bak)`);
        console.log(`🎁 Fitur Referral & Saldo: AKTIF`);
        console.log(`📏 Separator Line: Custom (Map)`);
        console.log(`🔙 Tombol Back: Semua submenu memiliki tombol Kembali ke Menu Utama`);
        console.log(`📜 Riwayat: Tampilkan Detail Gmail saat Paid/Success (5 per halaman)`);
        console.log(`🗑️ Auto Cleanup Riwayat: AKTIF (hapus >10 hari)`);
        console.log(`📢 Wajib Join Channel: ${JOIN_CHANNEL_ENABLED ? 'AKTIF' : 'NONAKTIF'} (ID: ${JOIN_CHANNEL_ID || 'Belum Diset'})`);
        console.log(`📢 Notif Channel: ${NOTIF_CHANNEL_ENABLED ? 'AKTIF' : 'NONAKTIF'} (ID: ${NOTIF_CHANNEL_ID || 'Belum Diset'})`);
        console.log(`🤖 Auto Broadcast: ${AUTO_BROADCAST_ENABLED ? 'AKTIF' : 'NONAKTIF'} (Interval: ${AUTO_BROADCAST_INTERVAL_MINUTES} menit)`);
        console.log(`🛠️ FIX Hapus Banner: Negative lookahead (?!confirm_|all_) - AKTIF`);
        console.log(`🛒 FIX Pilih Jumlah: Tombol Beli 1-6 + Custom Jumlah - AKTIF`);
        
        // [v7.5 FIX] startAutoBackup() TIDAK dipanggil lagi (permintaan user) —
        // bot buyer tidak lagi membuat & mengirim file .bak berkala ke admin chat.
        // Backup terpusat di GLOBAL BACKUP (panel ADMIN BOT UTAMA, bot utama).
        console.log('⏰ Auto Backup: DIMATIKAN (v7.5) — backup terpusat di GLOBAL BACKUP (Admin Bot Utama).');
}

function __buyerLaunchError(err) {
    const __bmsg = (err && err.message) || ((err && typeof err === 'object') ? JSON.stringify(err) : String(err));
        const __bcode = (err && err.response && err.response.error_code) || (err && err.code) || '';
        __buyGuardLog('bot-merger-errors.log', `[${new Date().toISOString()}] BUYER LAUNCH GAGAL: ${__bmsg}\n${(err && err.stack) || ''}\n\n`);
        if (String(__bcode) === '409' || String(__bmsg).includes('409')) {
            console.error('\n🚨 [BUYER] GAGAL 409: TOKEN BUYER SEDANG DIPAKAI PROSES LAIN (Conflict).');
            console.error('   👉 Pastikan BOT_TOKEN di seting-buyer.js BEDA dengan BOT_TOKEN di seting.json.');
            console.error('   👉 Jika masih ada bot buyer lama yang jalan, STOP instance lama itu (panel / pm2 delete all), lalu RESTART bot.');
        } else if (String(__bcode) === '401' || String(__bmsg).includes('401')) {
            console.error('\n🚨 [BUYER] GAGAL 401: TOKEN BOT BUYER SALAH. Periksa BOT_TOKEN di seting-buyer.js, lalu RESTART bot dari panel.');
        } else {
            console.error('❌ [BUYER] Gagal start bot:', __bmsg);
        }
        console.error('➡️  Bot utama tetap berjalan normal.\n');
}

module.exports = { startBuyerBot };

// Mode standalone: jalankan langsung dengan "node bot-buyer.js" (tanpa index.js)
if (require.main === module) {
    if (!__BUYER_OK) { process.exit(0); }
    // 🛡️ [v9.14] error saat start dicatat — jangan biarkan unhandled rejection
    startBuyerBot().catch((e) => console.error('❌ [BUYER] startBuyerBot error:', (e && e.message) || e));
}

process.once('SIGINT', () => { try { if (__BUYER_OK) { stopAutoBackup(); bot.stop('SIGINT'); } } catch (e) {} });
process.once('SIGTERM', () => { try { if (__BUYER_OK) { stopAutoBackup(); bot.stop('SIGTERM'); } } catch (e) {} });