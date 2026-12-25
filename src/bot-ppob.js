// ==========================================================
// ⚡ BOT PPOB (TOKEN KE-3) — bot-ppob.js
// 🟩 MERGE-3BOT: hasil gabungan BOT-DIGITAL BUYER (modul PPOB OkeConnect
//   H2H dari app.js HUB) + bot-gmail-buyer (repo Workers).
// ----------------------------------------------------------
// 1 PROSES / 1 DEPLOY — 3 BOT dengan 3 TOKEN dari @BotFather:
//   1) Bot utama Gmail   -> src/seting.json      (app.js)
//   2) Bot buyer Toko    -> src/seting-buyer.js  (bot-buyer.js)
//   3) Bot PPOB (ini)    -> src/seting-ppob.js   (bot-ppob.js)  ← BARU
//
// - Modul PPOB lengkap dipindah verbatim dari BOT-DIGITAL BUYER:
//   modules/ppob.js + menuppob.js + notipppob.js + depositppob.js
// - Transaksi: OkeConnect H2H (pulsa/kuota/masaaktif/PLN/game/ewallet)
// - Topup saldo: Casaku QRIS bila diisi, fallback otomatis API QRIS
//   (APIQris) — lihat seting-ppob.js.
// - Database PPOB: data-db/database.db (otomatis di-NAMESPACEd "ppob_"
//   oleh shim better-sqlite3 di Workers — tidak bentrok dengan tabel
//   database.db milik Gmail/Buyer).
// - /start & /menu di bot PPOB langsung membuka MENU PPOB (tanpa HUB).
// - Di Cloudflare Workers: mode webhook (global.__PPOB_HANDLE +
//   __CF_TOKENS_PPOB + __CF_TICK_PPOB) — sama polanya dengan bot buyer.
// - Jalankan lewat panel: "node app.js" / "npm start" (ikut proses bot
//   utama) ATAU standalone: "node bot-ppob.js".
// ==========================================================

process.env.UV_THREADPOOL_SIZE = 50;

const { Telegraf, session, Markup } = require('telegraf');
const axios = require('axios');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
const sqlite3 = require('sqlite3').verbose();

// ── Konfigurasi bot ke-3 ─────────────────────────────────────
const setingPpob = require('./seting-ppob.js');
let varsMain = {};
try { varsMain = JSON.parse(fs.readFileSync(path.join(__dirname, 'seting.json'), 'utf8')); } catch (e) { varsMain = {}; }

const BOT_TOKEN = String(setingPpob.BOT_TOKEN || '').trim();
const BOT_USERNAME = String(setingPpob.BOT_USERNAME || '').trim();
const ADMIN_ID = String(setingPpob.ADMIN_ID || varsMain.USER_ID || varsMain.ADMIN_ID || '').trim();
const NAMA_STORE = varsMain.NAMA_STORE || 'DigiStoreBot';

// 🟩 FIX-BUKABOT (v9.55): tombol "🤖 Buka Bot" di notip channel & struk grup
//   PPOB dulu memakai global.botUrl milik BOT UTAMA (app.js → t.me/<bot-gmail>)
//   — akibatnya tombol membuka bot yang SALAH (notip topup DOR- dikirim bot
//   PPOB, tapi tombolnya ke bot utama). Kini ada URL khusus PPOB:
global.ppobBotUrl = BOT_USERNAME ? ('https://t.me/' + BOT_USERNAME.replace(/^@/, '')) : '';

// Kredensial OkeConnect H2H: seting.json dulu, fallback seting-ppob.js
const OKEC_MEMBER_ID = String(varsMain.OKEC_MEMBER_ID || setingPpob.OKEC_MEMBER_ID || '').trim();
const OKEC_PIN = String(varsMain.OKEC_PIN || setingPpob.OKEC_PIN || '').trim();
const OKEC_PASSWORD = String(varsMain.OKEC_PASSWORD || setingPpob.OKEC_PASSWORD || '').trim();
const OKEC_H2H_URL = String(varsMain.OKEC_H2H_URL || setingPpob.OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx').trim();

// Gateway topup PPOB: Casaku (opsional) + APIQris (fallback)
const CASAKU_LICENSE_KEY = String(setingPpob.CASAKU_LICENSE_KEY || '').trim();
const CASAKU_QRIS_ID = String(setingPpob.CASAKU_QRIS_ID || '').trim();
const APIQRIS_API_KEY = String(setingPpob.APIQRIS_API_KEY || '').trim();
const APIQRIS_PRIVATE_KEY = String(setingPpob.APIQRIS_PRIVATE_KEY || '').trim();
const APIQRIS_MERCHANT_CODE = String(setingPpob.APIQRIS_MERCHANT_CODE || '').trim();

// 🏷️ [v9.62 FIX-VERSI] versi default dibaca dari versi-bot.json (sumber kebenaran
//   rilis — ikut naik otomatis tiap patch/deploy). Konstanta di bawah hanya
//   fallback terakhir kalau file tidak terbaca. Dulu hardcode 'v9.26' dan tidak
//   pernah di-update → tampilan versi di bot & footer web jadi basi.
let __versiJsonCache = null;
function bacaVersiBotJson() {
    if (__versiJsonCache) return __versiJsonCache;
    try {
        const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'versi-bot.json'), 'utf8'));
        const v = (j && j.version) ? String(j.version).trim() : '';
        if (v) { __versiJsonCache = v; return v; }
    } catch (e) { /* file tidak ada/rusak → pakai fallback */ }
    return 'v9.62';
}
const DEFAULT_BOT_VERSION = bacaVersiBotJson();

if (!BOT_TOKEN || /^MASUKAN_/i.test(BOT_TOKEN)) {
    console.log('⏭️  [PPOB] BOT_TOKEN di seting-ppob.js masih kosong/placeholder — Bot PPOB (token ke-3) TIDAK dijalankan (bot utama & buyer tetap jalan normal).');
    console.log('   👉 Buat bot ke-3 di @BotFather lalu isi BOT_TOKEN di src/seting-ppob.js, commit -> auto-deploy.');
} else if (!/^\d+:[A-Za-z0-9_-]+$/.test(BOT_TOKEN)) {
    console.log('❌ [PPOB] BOT_TOKEN di seting-ppob.js formatnya salah (harusnya 123456789:AAxxxx...) — Bot PPOB TIDAK dijalankan.');
}

const __PPOB_OK = !!BOT_TOKEN && /^\d+:[A-Za-z0-9_-]+$/.test(BOT_TOKEN) && !/^MASUKAN_/i.test(BOT_TOKEN);

// 🟩 [v9.85 DIAG-BOOT] telemetri stage boot PPOB — terbaca via /health.
//   Kasus nyata: buyer:false & ppob:false di /health berhari-hari tanpa jejak
//   (log console Worker tak terlihat owner). Kini tiap tahap boot mencatat
//   stage + error terakhir ke globalThis, sehingga /health langsung
//   menunjukkan DI MANA bot berhenti (token, init, getMe, atau ready).
try {
    globalThis.__PPOB_STAGE = __PPOB_OK ? 'module-loaded' : 'token-invalid';
    if (!__PPOB_OK) globalThis.__PPOB_BOOT_ERROR = 'BOT_TOKEN kosong/placeholder/format salah di seting-ppob.js';
} catch (e) {}

// ⚡ anti token jelek → jangan launch (401 sia-sia)
function __ppobTokenUjek(t) { return !t || /^MASUKAN_/i.test(String(t)); }

// ── Instance Telegraf ke-3 ───────────────────────────────────
const bot = new Telegraf(BOT_TOKEN || "0:PPOB_TOKEN_BELUM_DIISI");

// 🧱 blockquote + tema tampilan — sama seperti bot lain
try { require('./modules/blockquote')(bot.telegram); } catch (eBq) { console.error('⚠️ [PPOB] modules/blockquote.js gagal dimuat:', (eBq && eBq.message) || eBq); }

// 🎨 STYLE PPOB (khusus bot ke-3): SEMUA teks pesan tebal + semua tombol
//   inline_keyboard seragam satu warna (🔹) dengan teks tebal. Patch di
//   prototype Telegram TAPI hanya aktif utk token bot PPOB — bot utama &
//   buyer tidak tersentuh. Dipasang SETELAH blockquote agar urutan wrapper:
//   styleppob(teks tebal) -> blockquote(<blockquote>) -> Telegram.
try { require('./modules/styleppob')(bot); } catch (eStyle) { console.error('⚠️ [PPOB] modules/styleppob.js gagal dimuat:', (eStyle && eStyle.message) || eStyle); }

// 🌈 [RAINBOW v1] SEMUA tombol bot PPOB (inline + reply keyboard) berwarna
//    pelangi (bukan emoji): cycle 3 warna resmi `style` per posisi.
//    Dipasang SETELAH styleppob → patch ini paling luar = jalan pertama,
//    warna akhir selalu pola pelangi (style eksplisit styleppob ikut
//    ditimpa — REQ-OWNER "semua tombol pelangi"). Detail: modules/rainbow.js
try { require('./modules/rainbow')(bot.telegram); } catch (eRainbow) { console.error('⚠️ [PPOB] modules/rainbow.js gagal dimuat:', (eRainbow && eRainbow.message) || eRainbow); }

// ── Module tombol & banner (infrastruktur bersama) ──────────
const __TOMBOL_MOD = require('./modules/tombol');
const __BANNER_MOD = require('./modules/banner');
const { B, PBTN, DBTN, SBTN, makeKb, escapeHtml, wrapBQ } = __TOMBOL_MOD;

// 🟩 PENTING: instance bot PPOB untuk helper banner PPOB (tombol.js &
//   banner.js membaca global.__ppobBotInstance). Dipanggil DI SINI (setelah
//   app.js) sehingga seluruh helper PPOB mengirim via bot ke-3.
__TOMBOL_MOD.setBotInstance(bot);
global.__PPOB_BOT_USERNAME = BOT_USERNAME;
global.__PPOB_HAS_HUB = false; // bot ke-3 berdiri sendiri (tanpa HUB VPN/Gmail)

const adminIds = String(ADMIN_ID || '').split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));

// Registry webhook Casaku/APIQris (diisi modul depositppob saat init)
const casakuWebhookHandlers = [];

// ── Middleware dasar (pola sama dengan app.js & bot-buyer.js) ──
bot.use(async (ctx, next) => {
    try {
        if (ctx && typeof ctx.answerCbQuery === 'function' && !ctx.__answerSafeWrapped) {
            const __origAnswer = ctx.answerCbQuery.bind(ctx);
            // 🟩 FIX-ANSWER-SAFE v2: promise yang DIKEMBALIKAN wajib tak pernah
            //   reject. Versi lama hanya memasang .catch(() => {}) pada promise
            //   ASLI lalu tetap mengembalikan promise asli -> `await
            //   ctx.answerCbQuery()` di handler MASIH melempar (mis. 400
            //   "query is too old" saat klik tombol lama) -> seluruh aksi
            //   callback gagal "Terjadi kesalahan" padahal tombolnya valid.
            ctx.answerCbQuery = function (...a) {
                try {
                    const r = __origAnswer(...a);
                    return Promise.resolve(r).catch(() => ({ ok: false }));
                } catch (e) { return Promise.resolve({ ok: false }); }
            };
            ctx.__answerSafeWrapped = true;
        }
    } catch (e) {}
    return next();
});

// 🛡️ SAFETY-ANSWER: tombol tidak boleh diam (pola bot buyer)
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

const earlyGates = [];
bot.use(async (ctx, next) => {
    for (const gate of earlyGates) {
        let passed = false;
        const localNext = () => { passed = true; };
        const res = await gate(ctx, localNext);
        if (!passed) return res;
    }
    return next();
});

// ── Util bersama ─────────────────────────────────────────────
const __GUARD_LOG_MAX = 5 * 1024 * 1024;
const __guardLogLastCheck = {};
function __guardLog(file, text) {
    try {
        const __now = Date.now();
        if (!__guardLogLastCheck[file] || (__now - __guardLogLastCheck[file] > 60000)) {
            __guardLogLastCheck[file] = __now;
            try { if (fs.existsSync(file) && fs.statSync(file).size > __GUARD_LOG_MAX) fs.renameSync(file, file + '.old'); } catch (e) {}
        }
        fs.appendFile(file, text, () => {});
    } catch (e) {}
}

function __healSqliteFileSync(label, file) {
    // Di Workers file bukan fisik; pemeriksaan quick_check dilakukan shim
    // better-sqlite3 (pragma quick_check selalu 'ok'). Versi panel memakai
    // implementasi app.js — di sini cukup no-op aman.
    try { if (typeof global.__healSqliteFileSync === 'function' && global.__healSqliteFileSync !== __healSqliteFileSync) return global.__healSqliteFileSync(label, file); } catch (e) {}
}

// Fallback global (di proses gabungan, app.js mendefinisikan dulu —
// bagian ini hanya untuk mode standalone "node bot-ppob.js").
if (typeof global.getBotVersion !== 'function') {
    global.getBotVersion = () => DEFAULT_BOT_VERSION;
}
if (typeof global.setBotVersion !== 'function') {
    global.setBotVersion = (v) => DEFAULT_BOT_VERSION;
}
if (typeof global.isFiturOn !== 'function') {
    global.isFiturOn = () => true; // di bot ke-3 semua fitur PPOB selalu ON
}

// ── CTX untuk modules/ppob.js (dependency injection ala app.js HUB) ──
const ROOT_REQUIRE = require('module').createRequire(path.join(__dirname, 'bot-ppob.js'));
// 🟩 MERGE-3BOT FIX-WORKERS: modul sibling PPOB + shim database WAJIB di-require
//   STATIS di sini supaya esbuild memasukkannya ke bundle Cloudflare Workers.
//   Di workerd, createRequire TIDAK bisa me-resolve file relatif yang tidak
//   di-bundle -> sebelumnya muncul `No such module "notipppob"` saat boot ->
//   modul ppob.js gagal dimuat -> bot PPOB mati (ppob:false di /health).
//   Dengan map statis ini, CTX.require melayani 3 sub-modul + shim dari bundle,
//   sisanya fallback ke ROOT_REQUIRE (builtin 'fs', dll.) — perilaku di
//   VPS/panel (Node asli) tetap sama seperti sebelumnya.
const __PP_STATIC_MODS = {
    'modules/notipppob': require('./modules/notipppob'),
    'modules/menuppob': require('./modules/menuppob'),
    'modules/depositppob': require('./modules/depositppob'),
    // 🟩 WEB-SALDO: statis supaya esbuild memasukkan modul ke bundle Workers
    'modules/websaldo': require('./modules/websaldo'),
    // 🟩 REQ-APK: download APK Tokopulsa (route web /apk + tombol bot) — statis
    'modules/apkfile': require('./modules/apkfile'),
    // 🟩 [v9.82] UPTIME BOT: uptime + persist uptime.json ke GitHub — statis
    'modules/uptimebot': require('./modules/uptimebot'),
    'notipppob': require('./modules/notipppob'),
    'menuppob': require('./modules/menuppob'),
    'depositppob': require('./modules/depositppob'),
    'websaldo': require('./modules/websaldo'),
    'apkfile': require('./modules/apkfile'),
    'uptimebot': require('./modules/uptimebot'),
    'better-sqlite3': require('better-sqlite3'),
};
const __PP_REQUIRE = (p) => {
    const __k = String(p).replace(/^\.\//, '');
    if (Object.prototype.hasOwnProperty.call(__PP_STATIC_MODS, __k)) return __PP_STATIC_MODS[__k];
    return ROOT_REQUIRE(p);
};
const CTX = {
    // CJS BRIDGE
    __dirname,
    require: __PP_REQUIRE,
    module: { exports: {} },
    // INSTANCE & STATE
    bot, adminIds, casakuWebhookHandlers, earlyGates,
    // KONFIGURASI
    CASAKU_LICENSE_KEY, CASAKU_QRIS_ID,
    APIQRIS_API_KEY, APIQRIS_PRIVATE_KEY, APIQRIS_MERCHANT_CODE,
    DEFAULT_BOT_VERSION,
    OKEC_MEMBER_ID, OKEC_PIN, OKEC_PASSWORD, OKEC_H2H_URL,
    NAMA_STORE,
    // LIBRARY
    axios, fs, https, path, os, crypto, net,
    sqlite3,
    winston: require('winston'), // 🟩 shim winston (Workers) / asli (panel)
    // HELPER TOMBOL
    __TOMBOL_MOD, B, PBTN, DBTN, SBTN, makeKb, escapeHtml, wrapBQ,
    // HELPER BANNER
    __BANNER_MOD,
    // UTIL BERSAMA
    __healSqliteFileSync,
};

// ── /start & /menu → LANGSUNG MENU PPOB ──────────────────────
// 🟩 WAJIB didaftarkan SEBELUM modul PPOB dimuat (modul PPOB punya
//   bot.on('text') yang bisa menelan /start — pola sama dengan app.js HUB
//   yang mendaftarkan bot.command(['start','menu']) di modules/vpn.js).
//   Callback body membaca global saat update datang (modul sudah ter-muat).
//
// 🛡️ [v9.86] DB-GUARD: bila DB gagal (kuota Durable Objects free tier habis),
//   /start TETAP DIBALAS dengan PEMBERITAHUAN SISTEM ala halaman web toko
//   (dulu: error ditelan → bot DIAM total saat kuota habis).
let __DBG_PPOB = null;
try { __DBG_PPOB = require('./db-guard'); } catch (eDbgPpob) { __DBG_PPOB = null; }
async function __ppobDegradedReply(ctx, eDb) {
    try { if (eDb && __DBG_PPOB) __DBG_PPOB.noteError(eDb); } catch (e) {}
    const v = (typeof global.getBotVersion === 'function') ? String(global.getBotVersion()) : 'v9.86';
    const adminU = String((typeof varsMain !== 'undefined' && varsMain && varsMain.ADMIN_USERNAME) || (typeof setingPpob !== 'undefined' && setingPpob && setingPpob.ADMIN_USERNAME) || '').replace('@', '');
    let kb = null;
    try {
        const { Markup } = require('telegraf');
        const rows = [];
        if (adminU) rows.push([Markup.button.url('💬 Chat Admin', `https://t.me/${adminU}`)]);
        rows.push([Markup.button.url('🌐 Web Toko', 'https://tokopulsa.riswanxproject.workers.dev')]);
        kb = Markup.inlineKeyboard(rows);
    } catch (eKb) { kb = null; }
    try {
        if (__DBG_PPOB) return await ctx.reply(__DBG_PPOB.degradedNotice('BOT PPOB', v, 'https://tokopulsa.riswanxproject.workers.dev'), { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
    } catch (e2) {}
    try { await ctx.reply('⚠️ Menu belum siap — database toko sedang sibuk. Coba lagi beberapa menit (pulih otomatis).'); } catch (e3) {}
}
bot.command(['start', 'menu'], async (ctx) => {
    try {
        if (ctx.chat && ctx.chat.type !== 'private') return;
        if (typeof global.ppobStartHandler === 'function') {
            try {
                // 🟩 APK-TOKO: deep-link t.me/<bot>?start=beli_<kode> sudah
                //   dijawab startHandler (kartu produk) — JANGAN tampilkan
                //   menu utama lagi supaya tidak dobel.
                const __stHandled = await global.ppobStartHandler(ctx);
                if (__stHandled === true) return;
            } catch (eRef) { console.error('[PPOB] start-handler error:', (eRef && eRef.message) || eRef); }
        }
        if (typeof global.ppobShowMainMenu === 'function') return await global.ppobShowMainMenu(ctx);
        return await ctx.reply('⚠️ Menu PPOB belum siap, coba lagi sebentar.');
    } catch (e) {
        console.error('❌ [PPOB][START] Error:', (e && e.message) || e);
        // 🛡️ [v9.86] JANGAN DIAM: balas pemberitahuan sistem ala web
        return __ppobDegradedReply(ctx, e);
    }
});
bot.command('ppob', async (ctx) => {
    try {
        if (ctx.chat && ctx.chat.type !== 'private') return;
        if (typeof global.ppobShowMainMenu === 'function') return await global.ppobShowMainMenu(ctx);
    } catch (e) { console.error('❌ [PPOB][CMD] Error:', (e && e.message) || e); }
});

// 🟩 WEBKUOTA (DIPULIHKAN 2026-12-25): toko web kembali sebagai mesin
//   pembelian & top up DI DALAM APK TokoPulsa (WebView) — /namatoko &
//   /temaweb ikut diaktifkan kembali.

// 🟩 WEBKUOTA: /namatoko — ganti nama toko WEB tanpa deploy ulang (admin saja).
//   WAJIB didaftarkan SEBELUM require('./modules/ppob') supaya tidak ditelan
//   handler bot.on('text') milik modul PPOB (pola sama dengan /start & /menu).
//   Implementasi ada di webkuota.js → globalThis.__webkuotaSetStoreName.
bot.command('namatoko', async (ctx) => {
    try {
        if (!ctx.from || !adminIds.includes(ctx.from.id)) return; // hanya admin, diam saja
        if (typeof global.__webkuotaSetStoreName === 'function') return await global.__webkuotaSetStoreName(ctx);
        return await ctx.reply('⚠️ Modul webkuota belum siap, coba lagi sebentar.');
    } catch (e) { console.error('❌ [PPOB][NAMATOKO] Error:', (e && e.message) || e); }
});

// 🟩 TEMA-WEB v1: /temaweb — ganti TEMA TAMPILAN HALAMAN WEB toko (admin saja).
//   30 tema: 10 polosan + 10 anime transparan + 10 cewek cantik transparan.
//   • /temaweb          → buka panel tema (3 kategori, preview, terapkan)
//   Tema tersimpan permanen di bot_settings (key 'webkuota_tema') dan
//   berlaku saat halaman web dibuka/refresh — TANPA deploy ulang.
//   WAJIB didaftarkan SEBELUM require('./modules/ppob') (pola /namatoko —
//   anti ditelan handler bot.on('text') milik modul PPOB).
//   Implementasi ada di modules/temaweb.js → globalThis.__webkuotaTemaPanel.
bot.command('temaweb', async (ctx) => {
    try {
        if (!ctx.from || !adminIds.includes(ctx.from.id)) return; // hanya admin, diam saja
        if (typeof global.__webkuotaTemaPanel === 'function') return await global.__webkuotaTemaPanel(ctx);
        return await ctx.reply('⚠️ Modul tema web belum siap, coba lagi sebentar.');
    } catch (e) { console.error('❌ [PPOB][TEMAWEB] Error:', (e && e.message) || e); }
});

// 🟩 WEB-SALDO: /websaldo — kelola SALDO WEB user web dari bot (admin saja).
//   • /websaldo                          → buka menu saldo web
//   • /websaldo 6281234567890 50000      → tambah saldo web Rp 50.000
//   • /websaldo 6281234567890 -50000     → kurangi saldo web Rp 50.000
//   WAJIB didaftarkan SEBELUM require('./modules/ppob') (pola /start —
//   anti ditelan handler bot.on('text') milik modul PPOB).
//   Implementasi ada di modules/websaldo.js → globalThis.__WEB_SALDO_QUICK.
bot.command('websaldo', async (ctx) => {
    try {
        if (!ctx.from || !adminIds.includes(ctx.from.id)) return; // hanya admin, diam saja
        if (typeof global.__WEB_SALDO_QUICK === 'function') return await global.__WEB_SALDO_QUICK(ctx);
        return await ctx.reply('⚠️ Modul saldo web belum siap, coba lagi sebentar.');
    } catch (e) { console.error('❌ [PPOB][WEBSALDO] Error:', (e && e.message) || e); }
});

// 🗄️ /dbpush — PAKSA sinkron databaseglobal.json ke repo GitHub SEKARANG (admin).
//   Alat diagnosa sinkronisasi: balasan Telegram menampilkan hasil NYATA
//   (ter-push / unchanged / alasan skip / pesan error GitHub).
//   WAJIB didaftarkan SEBELUM require('./modules/ppob') (pola /namatoko).
bot.command('dbpush', async (ctx) => {
    try {
        if (!ctx.from || !adminIds.includes(ctx.from.id)) return; // hanya admin, diam saja
        if (typeof global.__GITHUBSYNC_PUSH !== 'function') {
            return await ctx.reply('⚠️ Modul githubsync BELUM TERMUAT di Worker.\n💡 Kemungkinan besar deploy GitHub Actions masih GAGAL — buka tab Actions di repo GitHub, lihat run terakhir: "Deploy ke Cloudflare Workers" harus HIJAU. Penyebab gagal paling umum: Secret CLOUDFLARE_API_TOKEN & CLOUDFLARE_ACCOUNT_ID belum terpasang di Settings → Secrets and variables → Actions.');
        }
        await ctx.reply('🗄️ Memaksa sinkron databaseglobal.json ke GitHub...');
        const r = await Promise.resolve(global.__GITHUBSYNC_PUSH('manual /dbpush'));
        if (r && r.ok && r.pushed) {
            return await ctx.reply('✅ <b>databaseglobal.json TER-PUSH</b>\n📦 ' + (r.size / 1024).toFixed(1) + ' KB | ' + r.rows + ' baris | ' + r.tables + ' tabel\n🧩 commit: <code>' + String(r.commit || '').slice(0, 8) + '</code>\n🗄️ Cek file di repo GitHub sekarang.', { parse_mode: 'HTML' });
        }
        if (r && r.ok && r.unchanged) {
            return await ctx.reply('ℹ️ Database tidak berubah — file di repo sudah versi terbaru. Sinkron otomatis tetap aktif (tiap ada perubahan data).');
        }
        const __skipHints = {
            'disabled': 'GITHUB_DB_ENABLED bukan 1 di seting.json yang ter-deploy.',
            'token-kosong': 'GITHUB_DB_TOKEN kosong — isi PAT di seting.json (repo GitHub) atau Secret Cloudflare GITHUB_DB_TOKEN.',
            'repo-tidak-valid': 'GITHUB_DB_REPO salah format (harus owner/nama-repo).',
            'busy': 'sinkron sedang berjalan — coba lagi beberapa detik.',
        };
        return await ctx.reply('⏸️ Skip: ' + ((r && r.skipped) || 'tidak diketahui') + '\n💡 ' + (__skipHints[(r && r.skipped)] || 'Cek log Worker di dashboard Cloudflare.'));
    } catch (e) {
        return await ctx.reply('❌ Push GAGAL:\n<code>' + String((e && e.message) || e).slice(0, 300).replace(/</g, '&lt;') + '</code>\n💡 401=token salah | 403=izin kurang/rate limit | 404=repo tidak ada/tanpa akses | 422=branch salah', { parse_mode: 'HTML' });
    }
});

// 🟩 [v9.82] UPTIME BOT: /uptime — tampilkan uptime bot (admin & user).
//   Total uptime TIDAK reset saat restart/deploy: checkpoint per menit di DB
//   + uptime.json di-commit otomatis ke repo GitHub (req-owner 2026-12-06).
bot.command('uptime', async (ctx) => {
    try {
        if (ctx.chat && ctx.chat.type !== 'private') return;
        if (typeof globalThis.__UPTIME_STATUS !== 'function') {
            return await ctx.reply('⏱️ Modul uptime belum siap, coba lagi sebentar.');
        }
        const u = globalThis.__UPTIME_STATUS();
        const __esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const since = (u.since_iso || '').replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
        return await ctx.reply(
            `⏱️ <b>UPTIME BOT</b>\n\n` +
            `🕰️ <b>Total uptime:</b> <code>${__esc(u.total_human)}</code>\n` +
            `🔁 <b>Sesi ini (sejak boot):</b> <code>${__esc(u.session_human)}</code>\n` +
            `📅 <b>Online sejak:</b> <code>${__esc(since)}</code>\n` +
            `💾 <b>Simpanan:</b> ${__esc(String(u.persisted || '-'))} → <code>uptime.json</code> (GitHub)\n\n` +
            `♻️ Uptime lama TIDAK hilang saat bot restart — checkpoint per menit + commit uptime.json tiap ${__esc(String((u.gh && u.gh.intervalMin) || 5))} menit.`,
            { parse_mode: 'HTML' }
        );
    } catch (e) { console.error('❌ [PPOB][UPTIME] Error:', (e && e.message) || e); }
});

// ── Muat MODUL PPOB (verbatim dari BOT-DIGITAL BUYER) ─────────
// Modul mendaftarkan seluruh handler (callback/text/photo/document) ke
// instance `bot` di atas + global.ppobInit / ppobStartHandler / dsb.
require('./modules/ppob')(CTX);

// 🟩 APK-API: BACKEND JSON APLIKASI TOKOPULSA (katalog offline APK).
//   - GET /api/toko/catalog : katalog produk utk APK (harga jual server-side
//     rumus sama dgn bot: markup + promo)
//   - GET /api/toko/info    : info toko (nama, bot PPOB, channel)
//   - GET /apk | /download-apk : redirect APK terbaru (GitHub Release)
//   Dipanggil SETELAH modul PPOB supaya database & config sudah siap.
//   Kegagalan load apkapi TIDAK boleh mematikan bot PPOB.
try {
    require('./apkapi')(CTX);
} catch (eAK) {
    console.error('⚠️ [PPOB] apkapi.js gagal dimuat (bot PPOB tetap jalan normal):', (eAK && eAK.message) || eAK);
}

// 🟩 WEBKUOTA (DIPULIHKAN 2026-12-25): TOKO WEB — mesin PEMBELIAN & TOP UP
//   DI DALAM APK TokoPulsa (MainActivity menampilkan halaman web ini di
//   WebView dgn UA TokoPulsaAPK; tombol Beli/Top Up di APK membuka halaman
//   ini, BUKAN bot Telegram) + tetap bisa dibuka di browser.
//   - Cloudflare Workers : halaman dilayani DO di ROOT "/" & "/api/*"
//     (globalThis.__WEBKUOTA_FETCH dipasang otomatis oleh modul ini).
//   - Panel / VPS        : server HTTP sendiri di port WEBKUOTA_PORT
//     (default 50124) — http://<ip>:50124/
//   Dipanggil SETELAH modul PPOB supaya database & config sudah siap.
//   Kegagalan load webkuota TIDAK boleh mematikan bot PPOB.
try {
    require('./webkuota')(CTX);
} catch (eWK) {
    console.error('⚠️ [PPOB] webkuota.js gagal dimuat (bot PPOB tetap jalan normal):', (eWK && eWK.message) || eWK);
}

// 🗄️ DATABASE GLOBAL KE GITHUB: seluruh isi database (bot Gmail + buyer +
//   PPOB + toko web) di-dump menjadi databaseglobal.json lalu di-commit
//   otomatis ke repo GitHub (default Ris-Project/bot-gmail-buyer).
//   - Config  : GITHUB_DB_* di seting.json (GITHUB_DB_ENABLED/GITHUB_DB_TOKEN/
//     GITHUB_DB_REPO/GITHUB_DB_FILE/GITHUB_DB_BRANCH/GITHUB_DB_INTERVAL_MINUTES)
//   - Secret  : token juga bisa via Secret Workers GITHUB_DB_TOKEN
//     (di-override ke seting.json oleh shims/runtime.js saat boot).
//   - Jadwal  : tick cron per menit (Workers) / interval (panel), tiap 5 menit
//     cek perubahan → push HANYA bila isi DB berubah (commit ber-[skip ci]
//     supaya TIDAK memicu redeploy GitHub Actions).
//   Gagal sinkron TIDAK boleh mematikan bot PPOB.
try {
    require('./modules/githubsync')(CTX);
} catch (eGh) {
    console.error('⚠️ [PPOB] modules/githubsync.js gagal dimuat (bot tetap jalan normal):', (eGh && eGh.message) || eGh);
}

// ⏱️ UPTIME BOT (v9.82): pelacak uptime + persist "uptime.json" ke repo GitHub
//   (req-owner: "add tampilkan uptime bot, agar tahan restart simpan di github
//   uptime.json"). Dipakai ulang config GITHUB_DB_* dari seting.json.
//   • Tick cron per menit Workers (globalThis.__CF_TICK_UPTIME) / interval panel
//   • Checkpoint DB tiap menit (bot_settings 'uptime_json_cache')
//   • Push uptime.json tiap GITHUB_UPTIME_INTERVAL_MINUTES (default 5) menit
//   • Menu utama & panel admin PPOB menampilkan uptime; ada juga /uptime
try {
    require('./modules/uptimebot')(CTX);
} catch (eUp) {
    console.error('⚠️ [PPOB] modules/uptimebot.js gagal dimuat (bot tetap jalan normal):', (eUp && eUp.message) || eUp);
}

// 🛡️ FALLBACK callback tidak dikenal (pola bot buyer) — terdaftar PALING AKHIR
bot.on('callback_query', async (ctx) => {
    try { await ctx.answerCbQuery('⚠️ Tombol ini sudah tidak berfungsi (kemungkinan dari pesan lama). Kirim /start untuk membuka menu terbaru.', { show_alert: true }); }
    catch (e) { try { await ctx.answerCbQuery(); } catch (e2) {} }
});

// ⚙️ Error handler global bot ke-3
bot.catch((err, ctx) => {
    const errStr = String((err && err.message) || (err && err.description) || '').toLowerCase();
    if (errStr.includes("can't parse") || errStr.includes("message is not modified") || errStr.includes("message to edit not found") || errStr.includes("query is too old")) return;
    const __errMsg = (err && err.message) || String(err);
    console.error('❌ [PPOB] Global Bot Error:', __errMsg);
    __guardLog('bot-ppob-errors.log', `[${new Date().toISOString()}] update=${(ctx && ctx.updateType) || '?'} cb=${((ctx && ctx.callbackQuery && ctx.callbackQuery.data) || '-')}\n${(err && err.stack) || __errMsg}\n\n`);
    if (ctx && ctx.callbackQuery) {
        ctx.answerCbQuery(`❌ Error: ${__errMsg.slice(0, 180)}`, { show_alert: true }).catch(() => {});
    }
    if (ctx && ctx.from) { try { global.userCallbackLock.delete(ctx.from.id); } catch (e) {} }
});

// ── Boot ─────────────────────────────────────────────────────
let __PPOB_POLLING = false;
let __PPOB_NET_OFF = false;
let __PPOB_STARTED = false;
function __ppobSleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function __ppobIsAuthError(err) {
    const c = String((err && err.response && err.response.error_code) || (err && err.code) || '');
    const m = String((err && err.message) || ((err && typeof err === 'object') ? JSON.stringify(err) : err));
    return c === '401' || c === '409' || m.includes('401') || m.includes('409');
}
function __ppobGetMeTimeout(ms = 20000) {
    return Promise.race([
        bot.telegram.getMe(),
        __ppobSleep(ms).then(() => { throw new Error('ETIMEDOUT getMe >' + Math.round(ms / 1000) + 's (internet nyangkut/gangguan)'); }),
    ]);
}

// 🟦 CLOUDFLARE WORKERS: tick terjadwal PPOB — pulihkan polling QRIS pending
//   & transaksi H2H stuck saat DO di-evict (cron per menit worker-entry).
async function __cfTickPpob() {
    try { if (typeof global.__ppobTickDepositCheck === 'function') await global.__ppobTickDepositCheck(); } catch (e) {}
    try { if (typeof global.__ppobTickPendingTrx === 'function') await global.__ppobTickPendingTrx(); } catch (e) {}
    // 🟩 REQ-OWNER (2026-12-05 v9.60): auto-sync produk DEFAULT MATI — tick
    //   ini no-op kecuali admin sengaja set 'sync_harga_minutes' > 0.
    //   Sync produk kini manual saja: Panel Admin → 🔄 Sync Produk Provider.
    try { if (typeof global.__ppobTickHargaSync === 'function') global.__ppobTickHargaSync(); } catch (e) {}
}

function __ppobLaunchError(err) {
    const __pmsg = (err && err.message) || String(err);
    const __pcode = (err && err.response && err.response.error_code) || (err && err.code) || '';
    __guardLog('bot-merger-errors.log', `[${new Date().toISOString()}] PPOB LAUNCH GAGAL: ${__pmsg}\n${(err && err.stack) || ''}\n\n`);
    if (String(__pcode) === '409' || String(__pmsg).includes('409')) {
        console.error('\n🚨 [PPOB] GAGAL 409: TOKEN PPOB SEDANG DIPAKAI PROSES LAIN (Conflict).');
        console.error('   👉 Pastikan BOT_TOKEN di seting-ppob.js BEDA dengan seting.json & seting-buyer.js.');
        console.error('   👉 Matikan instance lama yang masih polling token yang sama, lalu restart.');
    } else if (String(__pcode) === '401' || String(__pmsg).includes('401')) {
        console.error('\n🚨 [PPOB] GAGAL 401: TOKEN BOT PPOB SALAH. Periksa BOT_TOKEN di seting-ppob.js, lalu redeploy/restart.');
    } else {
        console.error('❌ [PPOB] Gagal start bot:', __pmsg);
    }
    console.error('➡️  Bot utama & bot buyer tetap berjalan normal.\n');
}

async function startPpobBot() {
    if (!__PPOB_OK) return; // token placeholder → lewati (bot lain tetap jalan)
    if (__PPOB_STARTED) { console.log('⏭️  [PPOB] Start dilewati: bot PPOB sudah berjalan (anti start ganda).'); return; }
    __PPOB_STARTED = true;
    try { globalThis.__PPOB_STAGE = 'init'; } catch (e) {}
    console.log('🔄 [PPOB] Inisialisasi modul PPOB (data-db/database.db)...');
    try {
        if (typeof global.ppobInit === 'function') await global.ppobInit();
    } catch (eInit) {
        // 🛡️ init gagal TIDAK mematikan bot utama — log jelas & lanjut
        __PPOB_STARTED = false;
        try { globalThis.__PPOB_STAGE = 'init-failed'; globalThis.__PPOB_BOOT_ERROR = String((eInit && eInit.message) || eInit).slice(0, 300); } catch (e) {}
        console.error('❌ [PPOB] ppobInit gagal:', (eInit && eInit.message) || eInit);
        if (eInit && eInit.__cfExit) throw eInit;
        return;
    }

    // 🟦 CLOUDFLARE WORKERS MODE — webhook, bukan polling
    if (global.__CF_WORKERS) {
        try { globalThis.__PPOB_STAGE = 'getme'; } catch (e) {}
        try { await __ppobGetMeTimeout(); }
        catch (err) {
            if (__ppobIsAuthError(err)) { __PPOB_STARTED = false; try { globalThis.__PPOB_STAGE = 'getme-auth-error'; globalThis.__PPOB_BOOT_ERROR = String((err && err.message) || err).slice(0, 300); } catch (e) {} __ppobLaunchError(err); return; }
            console.warn('⚠️ [WORKERS][PPOB] getMe gagal saat boot:', (err && err.message) || err);
        }
        global.__PPOB_HANDLE = (update) => bot.handleUpdate(update);
        global.__CF_TOKENS_PPOB = BOT_TOKEN;
        global.__CF_TICK_PPOB = __cfTickPpob;
        try { globalThis.__PPOB_STAGE = 'ready'; globalThis.__PPOB_BOOT_ERROR = null; } catch (e) {}
        try {
            const me = await bot.telegram.getMe().catch(() => null);
            if (me && me.username) global.__PPOB_BOT_USERNAME = me.username;
        } catch (e) {}
        console.log('🟦 [WORKERS] Bot PPOB siap (mode webhook) — 3 bot aktif: main + buyer + ppob.');
        return;
    }

    // Mode PANEL / standalone: NET-GUARD polling loop (pola bot buyer)
    for (;;) {
        try { await __ppobGetMeTimeout(); break; }
        catch (err) {
            if (__ppobIsAuthError(err)) { __PPOB_STARTED = false; __ppobLaunchError(err); return; }
            if (!__PPOB_NET_OFF) {
                console.error('📵 [NET-GUARD][PPOB] Internet belum nyambung — bot PPOB MENUNGGU & mencoba lagi otomatis tiap 10 detik.');
            }
            __PPOB_NET_OFF = true;
            await __ppobSleep(10000);
        }
    }
    if (__PPOB_NET_OFF) { console.log('✅ [NET-GUARD][PPOB] Internet kembali — bot PPOB menyala sekarang.'); __PPOB_NET_OFF = false; }
    __PPOB_POLLING = true;
    bot.launch({ dropPendingUpdates: true, allowedUpdates: ['message', 'callback_query'] }).then(() => { __PPOB_POLLING = false; }).catch((err) => {
        __PPOB_POLLING = false;
        if (__ppobIsAuthError(err)) { __ppobLaunchError(err); return; }
        console.warn('⚠️ [NET-GUARD][PPOB] Loop polling berhenti: ' + ((err && err.message) || err));
        console.warn('   ♻️ Bot PPOB standby — nyala ulang otomatis begitu internet kembali.');
        __PPOB_STARTED = false;
        __ppobSleep(5000).then(() => { startPpobBot().catch((e2) => console.error('❌ [PPOB] startPpobBot error:', (e2 && e2.message) || e2)); });
    });
    console.log('✅ Bot PPOB (OkeConnect H2H) berjalan — pulsa/kuota/masaaktif/PLN/game.');
    console.log(`👤 Admin PPOB: ${ADMIN_ID || '(ikut seting.json)'}`);
    console.log(`⚡ H2H: ${OKEC_H2H_URL} (member ${OKEC_MEMBER_ID ? OKEC_MEMBER_ID : 'BELUM DIISI'})`);
    console.log(`💳 Topup: ${(CASAKU_LICENSE_KEY && CASAKU_QRIS_ID) ? 'Casaku QRIS' : (APIQRIS_API_KEY ? 'API QRIS (APIQris) — fallback' : 'BELUM DIKONFIGURASI')}`);
}

module.exports = { startPpobBot };

// Mode standalone: jalankan langsung dengan "node bot-ppob.js"
if (require.main === module) {
    if (!__PPOB_OK) process.exit(0);
    startPpobBot().catch((e) => console.error('❌ [PPOB] startPpobBot error:', (e && e.message) || e));
}
