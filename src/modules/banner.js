// ==========================================================
// 🖼️ MODULE BANNER (v3.1 - REFACTOR ANTI-LEBOT)
// ==========================================================
// Seluruh sistem banner bot dipisah dari app.js, mencakup:
//   1. Banner lokal VPN   : folder banners/<key>.jpg (36 key tombol)
//   2. Auto-generate      : placeholder online + CACHE RAM permanen
//   3. Banner foto PPOB   : file_id Telegram (tabel bot_settings)
//   4. Panel admin banner : kelola/upload/hapus banner (handler)
//   5. Prewarm            : pemanasan cache saat bot start
//
// ⚡ OPTIMASI ANTI-LEBOT (penyebab lag lama sudah dihilangkan):
//   - LAMA: setiap klik menu tanpa banner = fetch HTTP ke
//     placehold.co dengan timeout 8 detik x 4 sumber
//     => user menunggu sampai ±32 detik! (INI SUMBER "LEBOT")
//   - BARU: path banner lokal di-cache di RAM (tanpa cek disk
//     tiap klik), hasil auto-generate di-cache PERMANEN di RAM,
//     dan jika banner belum siap -> menu teks tampil INSTAN,
//     generate dikerjakan di background untuk klik berikutnya.
// ==========================================================

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const https = require('https');

// Helper tombol dipakai dari module tombol (satu sumber, tanpa duplikasi)
const { B, makeKb, safeEdit, safeReply, escapeHtml, userActiveMsg } = require('./tombol');

// ==========================================================
// STATE MODULE (diisi oleh initBannerSystem)
// ==========================================================
const __deps = {
    bot: null, baseDir: process.cwd(), adminIds: [], userState: null,
    dbGet: null, dbRun: null, logger: console,
    getNotifChannel: () => null, ensureBotUsername: async () => false,
    sendChannelNotif: async () => {}, LINE_SEP: '━', LINE_SHORT: '━', NAMA_STORE: 'STORE',
};

const DEFAULT_BANNER_URL = "https://i.ibb.co.com/rKyHX2xJ/image.jpg";

// ==========================================================
// 📋 DAFTAR TOMBOL YANG BISA PUNYA BANNER (36 key, sama persis dgn app.js)
// ==========================================================
const BANNER_BUTTONS = [
    { key: 'send_main_menu',       name: '🏠 Menu Utama' },
    { key: 'menu_vpn_ssh',         name: '🚀 Layanan VPN' },
    { key: 'menu_sewa_script',     name: '📜 Menu Script' }, // [v9.16] label baru Menu Script
    { key: 'topup_select_type',    name: '💳 TopUp Saldo' },
    { key: 'cek_saldo',            name: '💰 Cek Saldo' },
    { key: 'my_accounts',          name: '👤 Akun Saya' },
    { key: 'referral_menu',        name: '🎁 Ajak Teman' },
    { key: 'menu_jadi_reseller',   name: '👑 Jadi Reseller' },
    { key: 'menu_more_info',       name: '✨ Selanjutnya' },
    { key: 'menu_trial_mode',      name: '🌟 Trial Gratis' },
    { key: 'menu_create_mode',     name: '🆕 Create Akun' },
    { key: 'menu_renew_mode',      name: '♻️ Renew Akun' },
    { key: 'listserver',           name: '🖥️ Status Server' },
    { key: 'user_finance_history', name: '📊 Riwayat' },
    { key: 'top_pengguna_menu',    name: '🏆 Top Pengguna' },
    { key: 'adzan_user_view',      name: '🕌 Jadwal Adzan' },
    { key: 'chat_admin_start',     name: '💬 Chat Admin' },
    { key: 'pilih_server',         name: '📋 Pilih Server' },
    { key: 'pilih_bug',            name: '🐛 Pilih Bug' },
    { key: 'pilih_mode_bug',       name: '🔧 Pilih Mode Bug' },
    { key: 'pilih_durasi',         name: '⏳ Pilih Durasi' },
    { key: 'custom_hari',          name: '📅 Custom Hari' },
    { key: 'tambah_ip',            name: '📶 Tambah IP Login' },
    { key: 'rincian_pembelian',    name: '🛒 Rincian Pembelian' },
    { key: 'input_username',       name: '📝 Input Username' },
    { key: 'notif_topup_sukses',   name: '🎉 Notif TopUp Sukses' },
    { key: 'notif_pembelian',      name: '🛍️ Notif Pembelian' },
    { key: 'notif_topup_channel',  name: '💳 Notif TopUp Channel' },
    { key: 'notif_trial',          name: '🌟 Notif Trial' },
    { key: 'notif_sewa_script',    name: '📜 Notif Sewa Script' },
    { key: 'welcome_broadcast',    name: '📢 Banner Welcome' },
    { key: 'notif_adzan',          name: '🕌 Notif Adzan' },
    { key: 'user_all_features',    name: '📋 Semua Fitur' },
    { key: 'user_list_all_buttons',name: '📋 List Tombol User' },
    { key: 'user_stats_detail',    name: '📊 Statistik Detail' },
    { key: 'admin_debug_info',     name: '🔍 Debug Info' },
];

let BANNER_DIR = path.join(process.cwd(), 'banners');

// ⚡ [TUNING] SATU agent TLS dipakai ulang untuk semua auto-generate banner
//    (dulu: https.Agent BARU untuk SETIAP request = TLS handshake berulang)
const __TLS_AGENT = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

// ==========================================================
// ⚡ CACHE RAM #1: PATH BANNER LOKAL (hindari existsSync tiap klik)
// ==========================================================
const _pathCache = new Map();          // key -> path | null
const _pathCacheTs = new Map();        // key -> timestamp
const PATH_TTL = 300000;               // ⚡ 5 menit (dulu 15 dtk = stat disk tiap 15 dtk; upload/hapus banner tetap invalidate instan)

function __bannerDir() { return BANNER_DIR; }

function getBannerPath(buttonKey) {
    if (!buttonKey) return null;
    const now = Date.now();
    if (_pathCache.has(buttonKey) && (now - (_pathCacheTs.get(buttonKey) || 0) < PATH_TTL)) {
        return _pathCache.get(buttonKey);
    }
    const filePath = path.join(__bannerDir(), `${buttonKey}.jpg`);
    let result = null;
    try {
        if (fs.existsSync(filePath)) result = filePath;
    } catch (e) {}
    _pathCache.set(buttonKey, result);
    _pathCacheTs.set(buttonKey, now);
    return result;
}

function invalidateBannerCache(buttonKey) {
    try {
        if (buttonKey) {
            _pathCache.delete(buttonKey);
            _pathCacheTs.delete(buttonKey);
            _bufferCache.delete(buttonKey);
            // ⚡ file_id lama ikut dibuang agar banner baru langsung terpakai
            for (const k of Array.from(_photoFileIdCache.keys())) {
                if (k.startsWith(String(buttonKey) + '::')) _photoFileIdCache.delete(k);
            }
        } else {
            _pathCache.clear();
            _pathCacheTs.clear();
            _bufferCache.clear();
            _photoFileIdCache.clear();
        }
    } catch (e) {}
}

function deleteBannerFile(buttonKey) {
    const filePath = path.join(__bannerDir(), `${buttonKey}.jpg`);
    try {
        invalidateBannerCache(buttonKey);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            return true;
        }
    } catch (e) {}
    return false;
}

// ==========================================================
// ⚡ CACHE RAM #1b: FILE_ID TELEGRAM (anti upload ulang banner)
// ==========================================================
// Upload foto dari disk/Buffer SETIAP klik = 100-500KB diunggah ulang
// ke Telegram tiap kali = LAMBAT & boros kuota. Setelah kirim pertama,
// file_id foto disimpan & dipakai ulang (kirim via file_id jauh lebih
// cepat — tidak ada upload sama sekali). Invalidate otomatis saat
// banner di-upload ulang/dihapus (invalidateBannerCache).
// ==========================================================
const _photoFileIdCache = new Map();   // cacheKey -> { fid, ts }
const FILEID_TTL = 24 * 60 * 60 * 1000; // 24 jam (aman: file_id tetap valid, TTL utk kebersihan RAM)

function __capturePhotoFileId(sent, cacheKey) {
    try {
        if (!sent || !cacheKey) return;
        const ph = (sent.photo && Array.isArray(sent.photo)) ? sent.photo[sent.photo.length - 1] : null;
        if (ph && ph.file_id) _photoFileIdCache.set(String(cacheKey), { fid: ph.file_id, ts: Date.now() });
    } catch (e) {}
}

function __photoFileId(cacheKey) {
    try {
        const hit = _photoFileIdCache.get(String(cacheKey));
        if (!hit) return null;
        if (Date.now() - hit.ts > FILEID_TTL) { _photoFileIdCache.delete(String(cacheKey)); return null; }
        return hit.fid;
    } catch (e) { return null; }
}

// Kirim foto banner PINTAR: 1) file_id cache (instan, tanpa upload)
// 2) sumber asli (path/buffer/url) + simpan file_id-nya utk klik berikutnya.
async function __sendBannerPhotoSmart(tg, chatId, cacheKey, source, captionText, extra) {
    const sendOpts = { caption: captionText, parse_mode: 'HTML', ...(extra || {}) };
    const fid = __photoFileId(cacheKey);
    if (fid) {
        try { return await tg.sendPhoto(chatId, fid, sendOpts); } catch (e) { _photoFileIdCache.delete(String(cacheKey)); }
    }
    const src = (source && source.isUrl) ? { url: source.value } : { source: source.value };
    const sent = await tg.sendPhoto(chatId, src, sendOpts);
    __capturePhotoFileId(sent, cacheKey);
    return sent;
}

// ==========================================================
// ⚡ CACHE RAM #2: HASIL AUTO-GENERATE (permanen + anti dobel-HTTP)
// ==========================================================
const _bufferCache = new Map();        // nama -> Buffer (permanen selama bot hidup)
const _inflightGen = new Map();        // nama -> Promise (anti fetch dobel paralel)

async function generateDefaultBannerBuffer(buttonName = '') {
    const cacheKey = String(buttonName || __deps.NAMA_STORE || 'STORE');
    if (_bufferCache.has(cacheKey)) return _bufferCache.get(cacheKey);
    if (_inflightGen.has(cacheKey)) return _inflightGen.get(cacheKey);

    const job = (async () => {
        try {
            const text = encodeURIComponent(cacheKey);
            const sources = [
                `https://placehold.co/800x300/0f3460/ffffff.jpg?text=${text}&font=montserrat`,
                `https://via.placeholder.com/800x300/0f3460/ffffff?text=${text}`,
                `https://dummyimage.com/800x300/0f3460/ffffff.jpg&text=${text}`,
                DEFAULT_BANNER_URL,
            ];
            for (const url of sources) {
                try {
                    const response = await axios.get(url, {
                        responseType: 'arraybuffer',
                        timeout: 8000,
                        httpsAgent: __TLS_AGENT,
                        httpAgent: __TLS_AGENT
                    });
                    const buf = Buffer.from(response.data);
                    if (buf && buf.length > 1000) {
                        _bufferCache.set(cacheKey, buf);
                        return buf;
                    }
                } catch (e) { continue; }
            }
            return null;
        } catch (e) { return null; }
        finally { _inflightGen.delete(cacheKey); }
    })();

    _inflightGen.set(cacheKey, job);
    return job;
}

// Generate DI BACKGROUND tanpa membuat klik menunggu (kunci anti-lemot)
function kickGenerateDefaultBanner(buttonName = '') {
    try {
        const cacheKey = String(buttonName || __deps.NAMA_STORE || 'STORE');
        if (_bufferCache.has(cacheKey) || _inflightGen.has(cacheKey)) return;
        setImmediate(() => { generateDefaultBannerBuffer(cacheKey).catch(() => {}); });
    } catch (e) {}
}

// ==========================================================
// POTONG CAPTION AGAR MUAT DI FOTO (maks 1024 char, utuh blokquote)
// ==========================================================
function truncateCaptionForPhoto(text, maxLen = 1024) {
    if (!text || text.length <= maxLen) return text;
    let cutPos = maxLen - 15;
    let safePos = text.lastIndexOf('</blockquote>', cutPos);
    if (safePos > 200) return text.substring(0, safePos + 13);
    safePos = text.lastIndexOf('\n', cutPos);
    if (safePos > 200) {
        let result = text.substring(0, safePos);
        const openCount = (result.match(/<blockquote/g) || []).length;
        const closeCount = (result.match(/<\/blockquote/g) || []).length;
        for (let i = 0; i < openCount - closeCount; i++) result += '</blockquote>';
        return result;
    }
    let result = text.substring(0, maxLen - 10);
    const openTags = (result.match(/<blockquote/g) || []).length;
    const closeTags = (result.match(/<\/blockquote/g) || []).length;
    for (let i = 0; i < openTags - closeTags; i++) result += '</blockquote>';
    return result;
}

// ==========================================================
// 🚀 SEND WITH BANNER (VERSI CEPAT — dipakai 32 menu VPN)
// ==========================================================
// Urutan pengiriman baru (semua jalur cepat dulu):
//   1. Banner lokal (path dari RAM cache)  -> instan
//   2. Buffer auto-generate dari RAM       -> instan
//   3. URL banner default (Telegram unduh) -> cepat, tanpa timeout lokal
//   4. Menu teks                           -> INSTAN (tidak pernah nunggu!)
//      + generate banner di background utk klik berikutnya
// ==========================================================
async function sendWithBanner(ctx, buttonKey, text, kb, buttonName = '') {
    const userId = ctx.from.id;

    // ⚡ [TUNING] 2 pesan lama dihapus BERSAMAAN & paralel dgn kirim menu baru
    //    (dulu: 2x await berurutan = klik menunggu 2x bolak-balik Telegram)
    const __delPrev = userActiveMsg.has(userId)
        ? ctx.telegram.deleteMessage(userId, userActiveMsg.get(userId)).catch(() => {}) : null;
    userActiveMsg.delete(userId);
    const __delCur = ctx.callbackQuery ? ctx.deleteMessage().catch(() => {}) : null;

    const captionText = truncateCaptionForPhoto(text, 1024);
    let sentMsg = null;

    // ⚡ [TUNING] kirim banner pakai file_id cache — klik ke-2 dst TANPA upload
    const sendPhotoSafe = async (source, isUrl = false) => {
        const __chatId = (ctx.chat && ctx.chat.id) || userId;
        return await __sendBannerPhotoSmart(ctx.telegram, __chatId, `${buttonKey}::main`,
            { isUrl, value: source }, captionText, { reply_markup: kb });
    };

    // 1) Banner lokal (RAM-cached path)
    const bannerPath = getBannerPath(buttonKey);
    if (bannerPath) {
        try { sentMsg = await sendPhotoSafe(bannerPath, false); } catch (e1) {}
    }

    // 2) Buffer auto-generate yang SUDAH ada di RAM (instan, tanpa HTTP)
    if (!sentMsg) {
        const cachedBuf = _bufferCache.get(String(buttonName || buttonKey));
        if (cachedBuf) {
            try { sentMsg = await sendPhotoSafe(cachedBuf, false); } catch (e2) {}
        }
    }

    // 3) URL banner default (Telegram yang mengunduh — tidak memakan waktu proses bot)
    if (!sentMsg && DEFAULT_BANNER_URL && DEFAULT_BANNER_URL !== '') {
        try { sentMsg = await sendPhotoSafe(DEFAULT_BANNER_URL, true); } catch (e3) {}
    }

    // 4) Menu teks INSTAN + panaskan cache banner di background
    if (!sentMsg) {
        try { sentMsg = await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true }); } catch (e) {}
        if (buttonKey) kickGenerateDefaultBanner(buttonName || buttonKey);
    }

    if (sentMsg) {
        userActiveMsg.set(userId, sentMsg.message_id);
    }
    // bersihkan pesan lama di background (sudah dimulai di atas, tinggal ditunggu)
    await Promise.all([__delPrev, __delCur].filter(Boolean)).catch(() => {});
    return sentMsg;
}

// ==========================================================
// NOTIFIKASI CHANNEL + BANNER (perilaku sama, kini dengan cache RAM)
// ==========================================================
async function sendChannelNotifWithBanner(message, buttonKey = '', buttonName = '') {
    const notifChannel = __deps.getNotifChannel();
    if (!notifChannel) return;
    try {
        if (!global.botUrl || global.botUrl === 'https://t.me/') await __deps.ensureBotUsername();
        let target = String(notifChannel);
        if (!target.startsWith('-') && !target.startsWith('@')) target = `@${target}`;

        let existingKb = [];
        if (global.botUrl && global.botUrl !== 'https://t.me/') {
            existingKb.push([B('🤖 Buka Bot', global.botUrl, true)]);
        }
        const replyMarkup = existingKb.length > 0 ? { inline_keyboard: existingKb } : undefined;
        const captionText = truncateCaptionForPhoto(message, 1024);

        const bannerPath = buttonKey ? getBannerPath(buttonKey) : null;
        if (bannerPath) {
            try {
                // ⚡ file_id cache: notif channel berulang tanpa upload ulang
                await __sendBannerPhotoSmart(__deps.bot.telegram, target, `${buttonKey}::notif`,
                    { isUrl: false, value: bannerPath }, captionText, { reply_markup: replyMarkup });
                return;
            } catch (e) { console.warn('Banner lokal gagal, fallback...', e.message); }
        }

        if (buttonKey) {
            // ⚡ [TUNING ANTI-HANG] TIDAK pernah menunggu generate banner (dulu
            //    await 4 sumber x 8 dtk = notif bisa tertunda sampai ±32 dtk).
            //    Pakai buffer yang SUDAH ada di RAM; kalau belum, kirim teks
            //    INSTAN + generate di background utk notif berikutnya.
            const cachedBuf = _bufferCache.get(String(buttonName || buttonKey));
            if (cachedBuf) {
                try {
                    await __sendBannerPhotoSmart(__deps.bot.telegram, target, `${buttonKey}::notif`,
                        { isUrl: false, value: cachedBuf }, captionText, { reply_markup: replyMarkup });
                    return;
                } catch (e) { console.warn('Auto-generate banner gagal...', e.message); }
            }
            kickGenerateDefaultBanner(buttonName || buttonKey);
        }

        await __deps.bot.telegram.sendMessage(target, message, {
            parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: replyMarkup
        });
    } catch (e) {
        console.error('❌ Notif Banner Error:', e.message);
        try { await __deps.sendChannelNotif(message); } catch(_) {}
    }
}

// ==========================================================
// NOTIFIKASI USER + BANNER (perilaku sama, kini dengan cache RAM)
// ==========================================================
async function sendUserNotifWithBanner(userId, message, buttonKey = '', buttonName = '', extraKb = []) {
    try {
        let existingKb = [...extraKb];
        const replyMarkup = existingKb.length > 0 ? { inline_keyboard: existingKb } : undefined;
        const captionText = truncateCaptionForPhoto(message, 1024);

        const bannerPath = buttonKey ? getBannerPath(buttonKey) : null;
        const __ck = `${buttonKey}::notif`;
        if (bannerPath) {
            try {
                // ⚡ file_id cache: broadcast 30 worker = upload 1x, sisanya instan
                return await __sendBannerPhotoSmart(__deps.bot.telegram, userId, __ck,
                    { isUrl: false, value: bannerPath }, captionText, { reply_markup: replyMarkup });
            } catch (e) {}
        }

        if (buttonKey) {
            // ⚡ [TUNING ANTI-HANG] tidak pernah menunggu generate (dulu ±32 dtk)
            const cachedBuf = _bufferCache.get(String(buttonName || buttonKey));
            if (cachedBuf) {
                try {
                    return await __sendBannerPhotoSmart(__deps.bot.telegram, userId, __ck,
                        { isUrl: false, value: cachedBuf }, captionText, { reply_markup: replyMarkup });
                } catch (e) {}
            }
            kickGenerateDefaultBanner(buttonName || buttonKey);
        }

        return await __deps.bot.telegram.sendMessage(userId, message, {
            parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: replyMarkup
        });
    } catch (e) {
        console.error('❌ User Notif Banner Error:', e.message);
        try { return await __deps.bot.telegram.sendMessage(userId, message, { parse_mode: 'HTML' }); } catch(_) { return null; }
    }
}

// ==========================================================
// 🧩 BANNER FOTO PPOB (file_id Telegram — tabel bot_settings)
// ==========================================================
// Dipindah utuh dari modul PPOB app.js. State tetap disimpan di
// global.bannerCache supaya semua kode lama tetap kompatibel.
//
// ⚠️ [FIX v3.1.1] PENTING: tabel bot_settings ada di DATABASE PPOB
// (data-db/database.db), BUKAN di sellvpn.db (DB VPN). Modul PPOB
// wajib memanggil setPpobDb(dbGet, dbRun) agar fungsi di bawah
// memakai koneksi DB yang benar.
// ==========================================================
const __ppobDb = { dbGet: null, dbRun: null };

// Dipanggil MODUL PPOB dari app.js (bukan modul VPN)
function setPpobDb(dbGet, dbRun) {
    __ppobDb.dbGet = dbGet;
    __ppobDb.dbRun = dbRun;
    console.log('🖼️ [BANNER] Koneksi DB PPOB (bot_settings) terhubung ke module banner.');
}

function __ppDb() {
    return {
        dbGet: __ppobDb.dbGet || __deps.dbGet,
        dbRun: __ppobDb.dbRun || __deps.dbRun,
    };
}

async function ppobLoadBannerCache() {
    try {
        const { dbGet } = __ppDb();
        const row = await dbGet(`SELECT * FROM bot_settings WHERE key = 'banner'`);
        const __fid = (row && row.file_id) ? row.file_id : null;
        if (!__fid) { global.bannerCache = null; return false; }
        // [MERGER FIX v2.6] file_id dari token bot lama tidak valid -> matikan otomatis
        // 🟩 MERGE-3BOT: validasi file_id PAKAI instance BOT PPOB (bot ke-3,
        //   global.__ppobBotInstance di-set bot-ppob.js) — file_id Telegram
        //   hanya berlaku utk token bot yang meng-upload-nya. Di HUB gabungan
        //   instance tsb = bot HUB (perilaku lama tetap sama).
        // 🟩 REQ-OWNER (2026-12-04 v9.49): FIX "BANNER HILANG SENDIRI" —
        //   instance bot belum siap ATAU getFile gagal sesaat (cold start
        //   Workers, gangguan jaringan, rate limit) TIDAK LAGI MENGHAPUS
        //   banner dari DB. Dulu 1 kegagalan validasi = file_id di-NULL-kan
        //   permanen + banner hilang. Sekarang: dicoba 2x, dan kalau tetap
        //   gagal cukup matikan CACHE SEMENTARA — data DB DIPERTAHANKAN,
        //   tick pemulihan banner (ppob.js, tiap 2 menit) mencoba lagi
        //   otomatis sampai berhasil. Banner hilang-nyata hanya kalau admin
        //   memang menghapusnya (ppobRemoveBanner).
        const __ppBot = global.__ppobBotInstance || __deps.bot;
        if (!__ppBot || !__ppBot.telegram) { global.bannerCache = null; return false; }
        let okCache = false, lastErr = '';
        for (let i = 0; i < 2 && !okCache; i++) {
            try { await __ppBot.telegram.getFile(__fid); okCache = true; }
            catch (e) { lastErr = (e && e.message) || String(e); if (!okCache && i === 0) await new Promise(r => setTimeout(r, 1200)); }
        }
        if (okCache) { global.bannerCache = __fid; return true; }
        console.warn('⚠️ [BANNER] file_id gagal divalidasi 2x — cache dimatikan SEMENTARA, data banner di DB DIPERTAHANKAN (tick pemulihan coba lagi otomatis):', lastErr);
        global.bannerCache = null;
        return false;
    } catch (e) { console.error('Load banner cache error:', e.message); global.bannerCache = null; }
}

async function ppobSaveBanner(fileId) {
    const { dbRun } = __ppDb();
    await dbRun(`INSERT INTO bot_settings (key, value, type, file_id, updated_at) VALUES ('banner', '', 'image', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='', type='image', file_id=excluded.file_id, updated_at=CURRENT_TIMESTAMP`, [fileId]);
    global.bannerCache = fileId;
}

async function ppobRemoveBanner() {
    const { dbRun } = __ppDb();
    await dbRun(`UPDATE bot_settings SET value = '', type = 'text', file_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE key = 'banner'`);
    global.bannerCache = null;
}

// 🟩 v9.49: hook muat-ulang banner dari DB — dipakai tombol.js saat file_id
//   benar-benar mati & oleh tick pemulihan; aman dipanggil kapan saja.
try { global.__ppobReloadBanner = () => Promise.resolve(ppobLoadBannerCache()).catch(() => {}); } catch (eRel) {}

// ==========================================================
// 🛠️ PANEL ADMIN BANNER (dipindah utuh dari app.js — 5 handler)
// ==========================================================
// PENTING: handler DIDFTAR lewat fungsi ini SETELAH middleware gate
// (maintenance/wajib-join) supaya urutan eksekusi Telegraf tetap
// sama persis seperti sebelum refactor.
// ==========================================================
function registerBannerAdminHandlers() {
    const bot = __deps.bot;
    const adminIds = __deps.adminIds;
    const userState = __deps.userState;
    const LINE_SHORT = __deps.LINE_SHORT;

    bot.action('admin_banner_menu', async (ctx) => {
        if (!adminIds.includes(ctx.from.id)) return;

        const validBannerKeys = new Set(BANNER_BUTTONS.map(b => b.key));
        const bannerKeys = new Set();
        const orphanFiles = [];

        try {
            if (fs.existsSync(__bannerDir())) {
                const files = fs.readdirSync(__bannerDir());
                files.forEach(file => {
                    if (file.endsWith('.jpg')) {
                        const key = file.replace('.jpg', '');
                        if (validBannerKeys.has(key)) {
                            bannerKeys.add(key);
                        } else {
                            orphanFiles.push(file);
                        }
                    }
                });
            }
        } catch (e) {}

        const bannerCount = bannerKeys.size;
        const orphanCount = orphanFiles.length;

        let kb = makeKb();
        for (let i = 0; i < BANNER_BUTTONS.length; i += 2) {
            const row = [];
            const has1 = bannerKeys.has(BANNER_BUTTONS[i].key);
            row.push(B(`${has1 ? '✅' : '❌'} ${BANNER_BUTTONS[i].name}`, `set_banner_${BANNER_BUTTONS[i].key}`));
            if (BANNER_BUTTONS[i + 1]) {
                const has2 = bannerKeys.has(BANNER_BUTTONS[i + 1].key);
                row.push(B(`${has2 ? '✅' : '❌'} ${BANNER_BUTTONS[i + 1].name}`, `set_banner_${BANNER_BUTTONS[i + 1].key}`));
            }
            kb.inline_keyboard.push(row);
        }

        if (orphanCount > 0) {
            kb.inline_keyboard.push([B(`🧹 Bersihkan ${orphanCount} File Yatim`, 'cleanup_orphan_banners')]);
        }

        kb.inline_keyboard.push([B('🗑 Hapus Semua Banner', 'clear_all_banners')]);
        kb.inline_keyboard.push([B('🔙 Menu Pengaturan', 'admin_settings_menu')]);

        const percentage = BANNER_BUTTONS.length > 0
            ? Math.round((bannerCount / BANNER_BUTTONS.length) * 100)
            : 0;

        let orphanInfo = '';
        if (orphanCount > 0) {
            orphanInfo = `\n⚠️ <b>File Yatim:</b> ${orphanCount} file (tidak terpakai)\n📄 <code>${orphanFiles.slice(0, 5).join(', ')}${orphanFiles.length > 5 ? '...' : ''}</code>\n`;
        }

        await safeEdit(ctx, ` ${LINE_SHORT}
🖼 <b>KELOLA BANNER MENU</b> 🎨
 ${LINE_SHORT}
✅ = Banner sudah di-upload (Lokal)
❌ = Banner belum ada (auto-generate)

📊 <b>Total Tombol:</b> ${BANNER_BUTTONS.length}
📊 <b>Sudah Di-set:</b> ${bannerCount}
📊 <b>Persentase:</b> ${percentage}%
 ${orphanInfo}${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
    });

    bot.action(/set_banner_(.+)/, async (ctx) => {
        if (!adminIds.includes(ctx.from.id)) return;
        const buttonKey = ctx.match[1];
        const buttonInfo = BANNER_BUTTONS.find(b => b.key === buttonKey);

        if (!buttonInfo) return ctx.answerCbQuery('❌ Tombol tidak ditemukan!', { show_alert: true });

        const hasBanner = getBannerPath(buttonKey) !== null;
        userState[ctx.from.id] = {
            step: 'awaiting_banner_upload',
            buttonKey,
            buttonName: buttonInfo.name,
            isPermanent: true
        };

        let kb = makeKb();
        if (hasBanner) kb.inline_keyboard.push([B('🗑 Hapus Banner Ini', `delete_banner_${buttonKey}`)]);
        kb.inline_keyboard.push([B('🔙 Batal', 'admin_banner_menu')]);

        let msg = ` ${LINE_SHORT}
🖼 <b>SET BANNER — UPLOAD GAMBAR</b> 📤
 ${LINE_SHORT}
🎯 <b>Tombol:</b> ${buttonInfo.name}
🔑 <b>Key:</b> <code>${buttonKey}</code>
📊 <b>Status:</b> ${hasBanner ? '✅ Sudah ada banner (Lokal)' : '❌ Belum ada (akan auto-generate)'}

📤 <b>Silakan kirim GAMBAR untuk dijadikan banner</b>
 ${LINE_SHORT}
⚠️ <i>Gambar akan disimpan di folder banners/</i> 🤖
 ${LINE_SHORT}`;

        await safeEdit(ctx, msg, { parse_mode: 'HTML', reply_markup: kb });
    });

    bot.action(/delete_banner_(.+)/, async (ctx) => {
        if (!adminIds.includes(ctx.from.id)) return;
        const buttonKey = ctx.match[1];
        deleteBannerFile(buttonKey);

        let kb = makeKb();
        kb.inline_keyboard.push([B('🔙 Menu Banner', 'admin_banner_menu')]);

        await safeEdit(ctx, `${LINE_SHORT}\n✅ <b>BANNER DIHAPUS!</b> 🗑️\n🎯 Tombol: <code>${buttonKey}</code>\nℹ️ Banner akan auto-generate jika dibutuhkan. 🤖\n${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
    });

    bot.action('cleanup_orphan_banners', async (ctx) => {
        if (!adminIds.includes(ctx.from.id)) return;

        const validBannerKeys = new Set(BANNER_BUTTONS.map(b => b.key));
        let deletedCount = 0;
        const deletedFiles = [];

        try {
            if (fs.existsSync(__bannerDir())) {
                const files = fs.readdirSync(__bannerDir());
                files.forEach(file => {
                    if (file.endsWith('.jpg')) {
                        const key = file.replace('.jpg', '');
                        if (!validBannerKeys.has(key)) {
                            try {
                                fs.unlinkSync(path.join(__bannerDir(), file));
                                deletedCount++;
                                deletedFiles.push(file);
                            } catch (e) {}
                        }
                    }
                });
            }
        } catch (e) {}
        invalidateBannerCache();

        let kb = makeKb();
        kb.inline_keyboard.push([B('🔙 Menu Banner', 'admin_banner_menu')]);

        let msg = ` ${LINE_SHORT}
🧹 <b>PEMBERSIHAN FILE YATIM</b> 🗑️
 ${LINE_SHORT}
✅ <b>File dihapus:</b> ${deletedCount}\n`;

        if (deletedFiles.length > 0) {
            msg += `\n📄 <b>Daftar file yatim yang dihapus:</b>\n`;
            deletedFiles.forEach((f, i) => {
                msg += `${i + 1}. <code>${f}</code>\n`;
            });
        }
        msg += ` ${LINE_SHORT}`;

        await safeEdit(ctx, msg, { parse_mode: 'HTML', reply_markup: kb });
    });

    bot.action('clear_all_banners', async (ctx) => {
        if (!adminIds.includes(ctx.from.id)) return;
        try {
            if (fs.existsSync(__bannerDir())) {
                fs.readdirSync(__bannerDir()).forEach(file => {
                    if (file.endsWith('.jpg')) {
                        fs.unlinkSync(path.join(__bannerDir(), file));
                    }
                });
            }
        } catch (e) {}
        invalidateBannerCache(); // kosongkan seluruh cache RAM banner

        let kb = makeKb(); kb.inline_keyboard.push([B('🔙 Menu Banner', 'admin_banner_menu')]);
        await safeEdit(ctx, `${LINE_SHORT}\n✅ <b>SEMUA BANNER DIHAPUS!</b> 🗑️\nℹ️ Semua tombol akan auto-generate banner. 🤖\n${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
    });
}

// ==========================================================
// 🔥 PREWARM — PANASKAN CACHE BANNER SAAT BOT START (background)
// ==========================================================
// 1. Pindai folder banners/ -> isi cache path untuk semua key.
// 2. Key tanpa banner lokal -> generate placeholder STAGGERED
//    (berurutan + jeda 400ms, tidak membebani saat start).
// Hasilnya: klik pertama user pun sudah dijamin cepat.
// ==========================================================
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function warmupBannerCache() {
    const t0 = Date.now();
    let adaLokal = 0;
    const perluGenerate = [];
    try {
        for (const b of BANNER_BUTTONS) {
            if (getBannerPath(b.key)) adaLokal++;
            else perluGenerate.push(b);
        }
        console.log(`🔥 [BANNER-PREWARM] Banner lokal terdeteksi: ${adaLokal}/${BANNER_BUTTONS.length} — menyiapkan ${perluGenerate.length} banner auto-generate di background...`);

        // Generate staggered: 1 per 400ms, tidak serentak (ramah jaringan)
        let sukses = 0;
        for (const b of perluGenerate) {
            try {
                const buf = await generateDefaultBannerBuffer(b.name);
                if (buf) sukses++;
            } catch (e) {}
            await sleep(400);
        }
        console.log(`✅ [BANNER-PREWARM] Selesai dalam ${((Date.now() - t0) / 1000).toFixed(1)}s — lokal: ${adaLokal}, auto-generate baru: ${sukses}. Klik menu kini instan. ⚡`);
    } catch (e) {
        console.error('⚠️ [BANNER-PREWARM] gagal (tidak fatal):', e.message);
    }
}

// ==========================================================
// INIT — panggil SATU KALI dari app.js
// ==========================================================
function initBannerSystem(deps = {}) {
    Object.assign(__deps, deps);
    if (deps.baseDir) BANNER_DIR = path.join(deps.baseDir, 'banners');

    // Pastikan folder banners ada
    try { if (!fs.existsSync(BANNER_DIR)) fs.mkdirSync(BANNER_DIR, { recursive: true }); } catch (e) {}

    // Ekspos ke global agar kode lama (mis. updateFeatureCounts) tetap dapat data
    global.__BANNER_BUTTONS = BANNER_BUTTONS;
    global.__BANNER_DIR = BANNER_DIR;

    // Info singkat di console
    const lokal = BANNER_BUTTONS.filter(b => getBannerPath(b.key)).length;
    console.log(`🖼️  [BANNER] Module banner aktif — folder: ${BANNER_DIR}`);
    console.log(`🖼️  [BANNER] Banner lokal siap: ${lokal}/${BANNER_BUTTONS.length} key (sisanya auto-generate + cache RAM)`);
    return module.exports;
}

// ==========================================================
// EXPORTS
// ==========================================================
module.exports = {
    // init & registrasi
    initBannerSystem, registerBannerAdminHandlers, warmupBannerCache,
    // koneksi DB PPOB (wajib dipanggil dari modul PPOB — bot_settings ada di DB PPOB)
    setPpobDb,
    // konstanta
    get BANNER_DIR() { return __bannerDir(); },
    DEFAULT_BANNER_URL, BANNER_BUTTONS,
    // banner lokal VPN
    getBannerPath, deleteBannerFile, invalidateBannerCache,
    generateDefaultBannerBuffer, truncateCaptionForPhoto,
    sendWithBanner, sendChannelNotifWithBanner, sendUserNotifWithBanner,
    // banner foto PPOB (file_id)
    ppobLoadBannerCache, ppobSaveBanner, ppobRemoveBanner,
};
