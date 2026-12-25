// ==========================================================
// 📩 BOT GMAIL + 🤖 BOT BUYER (versi ringkas — modul lain dihapus)
// 1 token bot utama (Gmail) + 1 token bot buyer (Toko Gmail).
//   - Modul Gmail : database.db  (tugas registrasi & setor akun Gmail,
//                  reward saldo, withdraw DANA via OkeConnect)
//   - Bot Buyer   : bot-buyer.js (dijalankan otomatis bersama bot utama,
//                  menjual stok Gmail: APIQris QRIS otomatis)
// MENU BOT UTAMA (HUB) DIHAPUS (multi 2 bot): /start & /menu di bot utama
//   LANGSUNG membuka MENU GMAIL — tidak ada lagi layar "🏠MENU BOT UTAMA".
//   Panel admin bot utama (backup/tema/ON-OFF/seting) tetap ada, dibuka
//   dari tombol "🛠️ Admin Bot Utama" di Admin Panel Gmail.
// Jalankan lewat PANEL hosting (Pterodactyl dkk.): start command "npm start"
// atau "node app.js" — bot buyer ikut nyala otomatis dalam 1 proses yang sama.
// ==========================================================
process.env.UV_THREADPOOL_SIZE = 100;

const os = require('os');
const sqlite3 = require('sqlite3').verbose();
const express = require('express');
const { Telegraf, session, Markup } = require('telegraf');
const axios = require('axios');
const https = require('https');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { spawn } = require('child_process');

// ==========================================================
// ⚡ [TUNING ANTI-LELAG] DEFAULT TIMEOUT HTTP (axios)
//    Panggilan HTTP tanpa timeout dulu bisa MENGGANTUNG SELAMANYA
//    (koneksi nyangkut) -> handler ikut beku -> bot terasa "hang".
//    Sekarang semua panggilan axios default 45 dtk (yang set timeout
//    sendiri tetap memakai nilai masing-masing).
// ==========================================================
try { axios.defaults.timeout = 45000; } catch (e) {}

// ==========================================================
// ⚡ [TUNING ANTI-LELAG] LOG ERROR ASINKRON + ROTASI UKURAN
//    Dulu: appendFileSync di setiap error -> saat error storm disk
//    ditulis SINKRON berulang-ulang -> event loop mikro-blok -> semua
//    user ikut lemot. Sekarang: appendFile async (fire-and-forget)
//    + rotasi otomatis kalau log > 5 MB (disk tidak membengkak).
// ==========================================================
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

// ==========================================================
// [CATATAN SISTEM AKTIF]
//   • NET-GUARD    : internet mati = bot tetap jalan (blok di bawah).
//   • DB-HEAL      : database SQLite korup -> file dikarantina (rename
//     *.corrupt-<tgl>, tidak dihapus) lalu DB baru dibuat otomatis oleh bot.
//   • SATU-VERSI   : versi bot SATU sumber (global.getBotVersion), naik +1
//     otomatis tiap app.js di-update (tersimpan di versi-bot.json).
//   • ADZAN-SINGLE : notif adzan 1 sistem (panel admin & ON/OFF tetap jalan).
//   • ON/OFF MENU  : panel admin nyalakan/matikan modul Gmail realtime
//     (fitur-status.json) — dibuka dari "🛠️ Admin Bot Utama".
// ==========================================================

// ==========================================================
function __healSqliteFileSync(label, file) {
    try {
        if (!file || !fs.existsSync(file) || fs.statSync(file).size === 0) return;
        let BS;
        try { BS = require('better-sqlite3'); } catch (e) { return; }
        let d = null;
        try {
            d = new BS(file, { timeout: 3000 });
            const __qk = d.pragma('quick_check');
            const __qkText = Array.isArray(__qk)
                ? __qk.map(function (r) { return (r && Object.values(r)[0]); }).join('|')
                : String(__qk);
            try { d.close(); } catch (e2) {}
            if (__qkText === 'ok') return;
            const __err0 = new Error('quick_check: ' + __qkText);
            __err0.code = 'SQLITE_CORRUPT';
            throw __err0;
        } catch (e) {
            try { if (d) d.close(); } catch (e2) {}
            const __code = (e && e.code) || '';
            const __em = (e && e.message) || String(e);
            const __corrupt = __code === 'SQLITE_CORRUPT' || __code === 'SQLITE_NOTADB' ||
                /malformed database schema|file is not a database|database disk image is malformed|unsupported file format/i.test(__em);
            if (!__corrupt) return;
            const __stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const __quarantine = file + '.corrupt-' + __stamp;
            try { fs.renameSync(file, __quarantine); } catch (e2) {
                console.error('⚠️ [DB-HEAL] Gagal mengkarantina ' + file + ': ' + ((e2 && e2.message) || e2));
                return;
            }
            for (const __sfx of ['-wal', '-shm', '-journal']) {
                try { if (fs.existsSync(file + __sfx)) fs.renameSync(file + __sfx, __quarantine + __sfx); } catch (e2) {}
            }
            console.log('🛠️  [DB-HEAL] Database ' + label + ' KORUP: ' + __em.slice(0, 140));
            console.log('🛠️  [DB-HEAL] File korup DIKARANTINA (tidak dihapus) -> ' + __quarantine);
            console.log('🛠️  [DB-HEAL] Database BARU dibuat otomatis (struktur tabel dibuat ulang, isi data mulai kosong).');
        }
    } catch (e) {
        console.error('⚠️ [DB-HEAL] Pemeriksaan ' + label + ' dilewati:', (e && e.message) || e);
    }
}

const SETTING_FILE = './seting.json';
let vars;
try {
    if (!fs.existsSync(SETTING_FILE)) throw new Error(`File '${SETTING_FILE}' tidak ditemukan.`);
    vars = JSON.parse(fs.readFileSync(SETTING_FILE, 'utf8'));
} catch (e) {
    console.error(`❌ Error Fatal Saat Membaca Konfigurasi: ${e.message}`);
    process.exit(1);
}

const BOT_TOKEN = vars.BOT_TOKEN;
const BOT_USERNAME = vars.BOT_USERNAME || '';
// Panel hosting (Pterodactyl) mengisi env SERVER_PORT — dipakai dulu, kalau
// tidak ada baru pakai PORT di seting.json.
const port = parseInt(process.env.SERVER_PORT, 10) || parseInt(process.env.PORT, 10) || vars.PORT || 50123;
const ADMIN = vars.USER_ID || vars.ADMIN_ID || '';
const NAMA_STORE = vars.NAMA_STORE || 'LITESTORE';

const ID_GRUP_WAJIB = vars.ID_GRUP_WAJIB || '';
const ID_CHANNEL_WAJIB = vars.ID_CHANNEL_WAJIB || 'infogmail2026';
const ID_GRUP_NOTIF_DEFAULT = 'infogmail2026';
const ID_GRUP_NOTIF = vars.ID_GRUP_NOTIF || ID_GRUP_NOTIF_DEFAULT;

const ADZAN_API_BASE = 'https://api.aladhan.com/v1';
const ADZAN_CITY = vars.ADZAN_CITY || 'Jakarta';
const ADZAN_COUNTRY = vars.ADZAN_COUNTRY || 'Indonesia';
const ADZAN_METHOD = vars.ADZAN_METHOD || 20;

const OKEC_MEMBER_ID = vars.OKEC_MEMBER_ID || '';
const OKEC_PIN = vars.OKEC_PIN || '';
const OKEC_PASSWORD = vars.OKEC_PASSWORD || '';
const OKEC_H2H_URL = vars.OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx';
// [SATU-VERSI + AUTO-NAIK] Versi bawaan bot kini v9.20 (mengikuti rilis).
// Versi ini tampil di SEMUA menu (bot utama, bot buyer & instance sewaan).
// 🔁 OTOMATIS NAIK +1 pada segmen angka terakhir (v9.20 -> v9.21, dst.)
//   SETIAP KALI file app.js di-upload/di-update (deteksi via tanggal-
//   modifikasi file) — tidak perlu edit manual. Tersimpan di versi-bot.json.
// Admin tetap bisa menimpa manual: Panel Admin PPOB -> "🏷️ Set Versi"
//   (global.setBotVersion) — update berikutnya naik lagi dari nilai itu.
// DB bot_settings 'bot_version' hanya legacy (dimigrasikan otomatis).
const DEFAULT_BOT_VERSION = 'v9.21';

// 🤖 Sumber tunggal versi bot untuk SEMUA menu (HUB, VPN, PPOB, Gmail, OTP,
//   VPS, Sewa Bot, panel admin & BOT BUYER). Didefinisikan SEBELUM modul
//   dimuat; modules/ppob.js TIDAK menimpa — semua delegasi ke sini.
if (typeof global.botVersionMap === 'undefined' || !(global.botVersionMap instanceof Map)) {
    global.botVersionMap = new Map();
}
const __VERSI_FILE = path.join(__dirname, 'versi-bot.json');
// Instance sewaan (env SEWA_INSTANCE / seting SEWA_SLAVE=1) hanya PEMBACA —
//   proses bot utama satu-satunya penulis (anti duplikat & kejar-kejaran tulis).
const __versiIsMain = !(process.env.SEWA_INSTANCE || Number(vars.SEWA_SLAVE) === 1);
let __versiCache = null;
function __versiRead() {
    if (__versiCache) return __versiCache;
    try {
        __versiCache = JSON.parse(fs.readFileSync(__VERSI_FILE, 'utf8'));
        if (!__versiCache || typeof __versiCache !== 'object') __versiCache = {};
    } catch (e) { __versiCache = {}; }
    return __versiCache;
}
// Naikkan segmen angka TERAKHIR: v9.19 -> v9.20, v9.19.1 -> v9.19.2, v3.0.1 -> v3.0.2
function __bumpVersion(v) {
    const __m = String(v || '').trim().match(/^v?(\d+(?:\.\d+)*)(.*)$/i);
    if (!__m) return (String(v || '').trim() || DEFAULT_BOT_VERSION) + '.1';
    const __p = __m[1].split('.');
    __p[__p.length - 1] = String(Number(__p[__p.length - 1] || 0) + 1);
    return 'v' + __p.join('.') + (__m[2] || '');
}
function __appMtime() {
    try { return Math.round(fs.statSync(__filename).mtimeMs); } catch (e) { return 0; }
}
global.getBotVersion = function () {
    try {
        const __v = global.botVersionMap && typeof global.botVersionMap.get === 'function' ? global.botVersionMap.get('version') : null;
        if (__v) return String(__v);
    } catch (e) {}
    try { const __j = __versiRead(); if (__j && __j.version) return String(__j.version); } catch (e) {}
    return DEFAULT_BOT_VERSION;
};
// [BOOT VERSI] jalan sekali di awal: muat versi tersimpan & naikkan bila file
//   app.js berubah (ada update). Skema file rapi: hanya { version, mtime }.
(function __versiBoot() {
    const __stored = __versiRead();
    const __mtime = __appMtime();
    let __ver = __stored.version ? String(__stored.version) : DEFAULT_BOT_VERSION;
    // 🟩 FIX-VERSI-STUCK: versi dari bundle deploy SELALU MENANG atas storage
    //   (storage bisa basi; isolate bisa mempertahankan map versi lama antar
    //   wake DO — gejala /health menampilkan versi lama walau kode sudah
    //   baru). Auto-bump lama hanya berlaku bila runtime tidak menyediakan
    //   __DEPLOY_VERSI (mode lama).
    if (globalThis.__DEPLOY_VERSI) {
        __ver = String(globalThis.__DEPLOY_VERSI);
    } else if (__versiIsMain && __stored.mtime && Number(__stored.mtime) !== __mtime) {
        __ver = __bumpVersion(__ver); // app.js berubah = ada update -> versi naik
    }
    if (__versiIsMain) {
        try {
            const __clean = { version: __ver, mtime: __mtime };
            fs.writeFileSync(__VERSI_FILE, JSON.stringify(__clean));
            __versiCache = __clean;
        } catch (e) {}
    }
    try { global.botVersionMap.set('version', __ver); } catch (e2) {}
})();
// Simpan versi manual BARU — dipanggil panel "🏷️ Set Versi" (modules/ppob.js).
//   Field mtime dipertahankan (penghitung update), field lama dibuang (rapi).
global.setBotVersion = function (v) {
    const __vv = String(v || '').trim();
    if (!__vv) return global.getBotVersion();
    const __norm = /^v/i.test(__vv) ? __vv : ('v' + __vv);
    let __j = {};
    try { __j = JSON.parse(fs.readFileSync(__VERSI_FILE, 'utf8')); } catch (eR) { __j = {}; }
    if (!__j || typeof __j !== 'object') __j = {};
    __j.version = __norm;
    delete __j.build;
    if (!__j.mtime) __j.mtime = __appMtime();
    try { fs.writeFileSync(__VERSI_FILE, JSON.stringify(__j)); __versiCache = __j; } catch (e) {}
    try { global.botVersionMap.set('version', __norm); } catch (e2) {}
    return __norm;
};
// Versi bot siap-HTML (sudah di-escape) — dipakai langsung di teks menu
// modul mana pun tanpa perlu helper escapeHtml masing-masing modul.
global.getBotVersionHtml = function () {
    try {
        return String(global.getBotVersion()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    } catch (e) { return DEFAULT_BOT_VERSION; }
};

const REFERRAL_BONUS_AMOUNT = 250;

const LINE_SEP = '✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨'; // [RAPIH v9.23] sama dgn SEP bot utama — seragam kedua bot
const LINE_SHORT = LINE_SEP;

if (!BOT_TOKEN) { console.error('❌ BOT_TOKEN tidak ditemukan di seting.json.'); process.exit(1); }
if (!ADMIN) console.warn('⚠️ WARNING: USER_ID Admin tidak ditemukan.');
if (!OKEC_MEMBER_ID || !OKEC_PIN || !OKEC_PASSWORD) console.warn('⚠️ WARNING: OKEC_MEMBER_ID / OKEC_PIN / OKEC_PASSWORD belum lengkap - fitur withdraw DANA otomatis (modul Gmail) tidak akan berfungsi.');

// ==========================================================
// 📦 [REFACTOR v3.1] MODULE TOMBOL & BANNER TERPISAH (ANTI-LEBOT)
//   - Infrastruktur tombol  : ./modules/tombol.js
//     (B/PBTN/DBTN/SBTN, makeKb, escapeHtml, wrapBQ, safeEdit,
//      safeReply, safeDelete, userActiveMsg, lock anti-spam,
//      answerFast, statistik tombol)
//   - Seluruh sistem banner : ./modules/banner.js
//     (banner lokal VPN, auto-generate + cache RAM, banner foto
//      PPOB, panel admin banner, prewarm)
// Semua nama fungsi lama tetap tersedia lewat destructure di bawah,
// jadi sisa kode app.js TIDAK perlu diubah sama sekali.
// ==========================================================
const __TOMBOL_MOD = require('./modules/tombol');
const {
    B, PBTN, DBTN, SBTN, makeKb, escapeHtml, wrapBQ,
    safeEdit, safeReply, safeDelete,
    userActiveMsg, clearUserActiveMsg, answerFast,
    isUserAccessibleButton, getUserAccessibleActions,
} = __TOMBOL_MOD;

const __BANNER_MOD = require('./modules/banner');
const {
    DEFAULT_BANNER_URL, BANNER_BUTTONS,
    getBannerPath, deleteBannerFile, invalidateBannerCache,
    generateDefaultBannerBuffer, truncateCaptionForPhoto,
    sendWithBanner, sendChannelNotifWithBanner, sendUserNotifWithBanner,
    initBannerSystem, registerBannerAdminHandlers,
} = __BANNER_MOD;
let BANNER_DIR; // [REFACTOR v4] variabel ini kini hidup di dalam modules/vpn.js (tidak ada pembaca di luar modul VPN)
 // diisi oleh initBannerSystem() (folder banners/ di root app)

// ⚡ [TUNING ANTI-HANG] Agent HTTPS keep-alive khusus API Telegram:
//    1) Socket timeout 45 dtk -> koneksi nyangkut OTOMATIS dibuang
//       (dulu: request nyangkut = handler menggantung selamanya = "hang").
//    2) keepAlive -> socket dipakai ulang (hemat TLS handshake tiap
//       panggilan API = respons menu & tombol lebih cepat).
const __TG_AGENT = new https.Agent({ keepAlive: true, timeout: 45000 });
const bot = new Telegraf(BOT_TOKEN, { telegram: { agent: __TG_AGENT } });

// ==========================================================
// 🛡️ [v9.3 FIX "MENTAL"] JARING PENGAMAN PROSES — bot TIDAK BOLEH
//    mati/restart sendiri ("mental") karena error async liar
//    (promise tanpa catch, dsb). Node >=15 default-nya MEMATIKAN
//    proses saat ada unhandledRejection -> user lihat bot tiba-tiba
//    "mati datar" di tengah alur (kirim token/menu lalu diem).
//    Strategi: catat ke log + TETAP JALAN. pm2 tetap jadi lapisan
//    kedua bila benar-benar crash.
// ==========================================================
process.on('unhandledRejection', (reason) => {
    const msg = (reason && reason.message) || String(reason);
    console.error('🛡️ [GUARD] unhandledRejection ditangkap (bot tetap jalan):', msg);
    __guardLog('bot-guard-errors.log', `[${new Date().toISOString()}] unhandledRejection: ${msg}\n${(reason && reason.stack) || ''}\n\n`);
});
process.on('uncaughtException', (err) => {
    const msg = (err && err.message) || String(err);
    console.error('🛡️ [GUARD] uncaughtException ditangkap (bot tetap jalan):', msg);
    __guardLog('bot-guard-errors.log', `[${new Date().toISOString()}] uncaughtException: ${msg}\n${(err && err.stack) || ''}\n\n`);
});

// ==========================================================
// 🛡️🛡️ [NET-GUARD] INTERNET MATI = BOT TETAP JALAN (anti-crash jaringan)
//   1. START tanpa internet → bot TIDAK exit; tiap 10 detik dicoba lagi
//      sampai internet nyala (token & database aman, tidak ada yang rusak).
//   2. SAAT JALAN internet putus → polling Telegram mencoba ulang sendiri
//      (retry 5 dtk, pesan user tidak hilang); kalau loop-nya sampai
//      berhenti, NET-GUARD menyala-ulang otomatis begitu internet kembali.
//   3. WATCHDOG tiap 60 detik → log status "Internet MATI/KEMBALI" +
//      deteksi polling mati → auto relaunch tanpa restart panel.
//   Token salah (401) / dipakai bot lain (409) = pesan jelas & berhenti
//   (itu memang tidak bisa disembuhkan otomatis — harus dibetulkan dulu).
// ==========================================================
const __NET = { offline: false, pollingAlive: false, launching: false };
function __netErrMsg(err) { return (err && err.message) || ((err && typeof err === 'object') ? JSON.stringify(err) : String(err)); }
function __netErrCode(err) { return (err && err.response && err.response.error_code) || (err && err.code) || ''; }
function __netIsAuthError(err) {
    const __c = String(__netErrCode(err)); const __m = String(__netErrMsg(err));
    return __c === '401' || __c === '409' || __m.includes('401') || __m.includes('409');
}
function __netLog(err, tag) {
    const __m = __netErrMsg(err); const __c = String(__netErrCode(err) || '');
    __guardLog('bot-merger-errors.log', `[${new Date().toISOString()}] ${tag}: ${__m}\n${(err && err.stack) || ''}\n\n`);
    return __m + (__c && !__m.includes(__c) ? ` (kode ${__c})` : '');
}
function __netPrintTokenError(err, siapa) {
    const __m = String(__netErrMsg(err));
    if (String(__netErrCode(err)) === '409' || __m.includes('409')) {
        console.error('\n' + '='.repeat(62));
        console.error(`🚨 GAGAL: TOKEN ${siapa} SEDANG DIPAKAI BOT LAIN (Error 409 Conflict)`);
        console.error('='.repeat(62));
        console.error('Masih ada BOT LAMA / instance lain (server lain / panel lain) yang');
        console.error('jalan dengan token yang sama — pesan user bisa terbagi acak.');
        console.error('');
        console.error('CARA MEMPERBAIKI:');
        console.error('  1) STOP server/instance LAMA yang masih memakai token ini (di panel).');
        console.error('  2) Kalau dulu jalan di VPS dengan pm2: pm2 delete all && pm2 kill.');
        console.error('  3) RESTART bot ini dari panel — hanya boleh ADA SATU proses.');
        console.error('='.repeat(62) + '\n');
    } else {
        console.error(`\n🚨 GAGAL: TOKEN ${siapa} SALAH (401 Unauthorized).`);
        console.error(`   👉 Periksa BOT_TOKEN di ${siapa.includes('BUYER') ? 'seting-buyer.js' : 'seting.json'}, lalu RESTART bot dari panel.\n`);
    }
}
function __netSleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function __netGetMeTimeout(ms = 20000) {
    // getMe dengan batas waktu — supaya koneksi "nyangkut" tidak bikin loop
    // launch menggantung tanpa pesan. Timeout dianggap internet gangguan.
    return Promise.race([
        bot.telegram.getMe(),
        __netSleep(ms).then(() => { throw new Error('ETIMEDOUT getMe >' + Math.round(ms / 1000) + 's (internet nyangkut/gangguan)'); }),
    ]);
}
async function __netLaunchMain() {
    if (__NET.launching) return;
    __NET.launching = true;
    try {
        // 🟦 CLOUDFLARE WORKERS MODE — tidak ada long-polling; update masuk
        //    lewat webhook (shims/worker-entry.js → BotDO). Cukup validasi token.
        if (global.__CF_WORKERS) {
            try { await __netGetMeTimeout(); console.log('🟦 [WORKERS] Bot utama siap (mode webhook).'); }
            catch (err) {
                if (__netIsAuthError(err)) __netPrintTokenError(err, 'BOT UTAMA');
                else console.warn('⚠️ [WORKERS] getMe bot utama gagal saat boot:', __netErrMsg(err));
            }
            __NET.pollingAlive = true;
            return;
        }
        // 🟦 CLOUDFLARE WORKERS MODE — tidak ada long-polling; update masuk
        //    lewat webhook (shims/worker-entry.js → BotDO). Cukup validasi token.
        if (global.__CF_WORKERS) {
            try { await __netGetMeTimeout(); console.log('🟦 [WORKERS] Bot utama siap (mode webhook).'); }
            catch (err) {
                if (__netIsAuthError(err)) __netPrintTokenError(err, 'BOT UTAMA');
                else console.warn('⚠️ [WORKERS] getMe bot utama gagal saat boot:', __netErrMsg(err));
            }
            __NET.pollingAlive = true;
            return;
        }
        for (;;) {
            try { await __netGetMeTimeout(); break; }
            catch (err) {
                if (__netIsAuthError(err)) { __netPrintTokenError(err, 'BOT UTAMA'); process.exit(1); }
                if (!__NET.offline) {
                    console.error('📵 [NET-GUARD] Internet belum nyambung saat start — bot MENUNGGU & mencoba lagi otomatis tiap 10 detik.');
                    console.error('   (Token & database aman — bot aktif sendiri begitu internet kembali, tidak perlu restart panel.)');
                }
                __NET.offline = true;
                await __netSleep(10000);
            }
        }
        if (__NET.offline) { console.log('✅ [NET-GUARD] Internet kembali — bot utama menyala sekarang.'); __NET.offline = false; }
        __NET.pollingAlive = true;
        // ⚡ [TUNING] dropPendingUpdates: true -> backlog pesan lama saat bot
        //    mati/internet putus TIDAK diproses ulang serentak (dulu: banjir
        //    backlog = bot lambat bermenit-menit setelah restart).
        //    allowedUpdates: hanya 2 tipe yang benar-benar dipakai handler
        //    -> Telegram tidak mengirim update tak berguna (channel post,
        //    poll, dsb.) = polling lebih ringan & respons lebih cepat.
        bot.launch({ dropPendingUpdates: true, allowedUpdates: ['message', 'callback_query'] }).then(() => {
            __NET.pollingAlive = false; // berhenti normal (bot.stop / shutdown)
        }).catch((error) => {
            __NET.pollingAlive = false;
            if (__netIsAuthError(error)) { __netPrintTokenError(error, 'BOT UTAMA'); process.exit(1); }
            console.warn('⚠️ [NET-GUARD] Loop polling berhenti: ' + __netLog(error, 'MAIN LAUNCH'));
            console.warn('   ♻️ Bot standby — nyala ulang otomatis begitu internet kembali (pesan user tidak hilang).');
            __netSleep(5000).then(() => __netLaunchMain());
        });
    } finally { __NET.launching = false; }
}
// WATCHDOG koneksi tiap 60 detik (tidak menghambat proses shutdown)
setInterval(() => {
    if (global.__CF_WORKERS) return; // 🟦 WORKERS: watchdog polling tidak perlu
    __netGetMeTimeout(15000).then(() => {
        if (__NET.offline) { __NET.offline = false; console.log('✅ [NET-GUARD] Internet KEMBALI — semua fitur bot aktif normal lagi.'); }
        if (!__NET.pollingAlive && !__NET.launching) {
            console.log('♻️ [NET-GUARD] Polling tidak aktif padahal internet OK — nyala ulang otomatis...');
            __netLaunchMain();
        }
    }).catch(() => {
        if (!__NET.offline) {
            __NET.offline = true;
            console.warn('📵 [NET-GUARD] Internet MATI/GANGGUAN — bot STANDBY & TETAP JALAN (tidak crash).');
            console.warn('   Begitu internet nyala lagi, bot aktif sendiri + memproses pesan tertunda otomatis.');
        }
    });
}, 60000).unref();

// ==========================================================
// 🧩 [v9.13] CEK INTEGRITAS FILE MODUL — deteksi update parsial.
//    Kasus nyata v9.12: modules/paycfg.js tidak ikut ter-upload ke
//    server -> ppob.js crash "Cannot find module './paycfg'" saat
//    start -> seluruh modul di belakangnya gagal didaftarkan -> bot
//    tampak "ga respon" padahal proses jalan. Sekarang: file kurang
//    = PERINGATAN JELAS di log (daftar file + cara fix), bot tetap
//    jalan sebisanya.
// ==========================================================
(function __cekIntegritasModul() {
    const __wajib = [
        'okeconnect.js', 'bot-buyer.js', 'bot-ppob.js', 'seting-ppob.js',
        'modules/banner.js', 'modules/blockquote.js', 'modules/gmail.js',
        'modules/menugmail.js',
        'modules/menutema.js', // [TEMA v1] sistem 5 tema tampilan menu
        'modules/notipgmail.js',
        'modules/setingedit.js', 'modules/setingeditbuyer.js', 'modules/tombol.js',
        // 🟩 MERGE-3BOT: file modul PPOB (dari BOT-DIGITAL BUYER)
        'modules/ppob.js', 'modules/menuppob.js', 'modules/notipppob.js', 'modules/depositppob.js',
    ];
    let __fsC, __pathC;
    try { __fsC = require('fs'); __pathC = require('path'); } catch (e) { return; }
    const __kurang = __wajib.filter((f) => { try { return !__fsC.existsSync(__pathC.join(__dirname, f)); } catch (e) { return false; } });
    if (__kurang.length) {
        console.error('╔══════════════════════════════════════════════════════════════');
        console.error('║ ⚠️  FILE BOT BELUM LENGKAP — TERDETEKSI UPDATE PARSIAL!');
        for (const f of __kurang) console.error(`║   ❌ ${f} TIDAK ADA di folder bot`);
        console.error('║ 👉 Solusi: upload SEMUA file dari ZIP terbaru ke folder bot');
        console.error('║    (timpa semua file), lalu RESTART bot dari panel hosting.');
        console.error('╚══════════════════════════════════════════════════════════════');
    } else {
        console.log(`✅ Integritas file modul OK (${__wajib.length}/${__wajib.length} file lengkap).`);
    }
})();

require('./modules/blockquote')(bot.telegram); // 🧱 [BLOCKQUOTE v1] semua pesan HTML semua modul auto <blockquote>

// ==========================================================
// 🎨 [TEMA v1] SISTEM 5 TEMA TAMPILAN MENU — modules/menutema.js
//   - 5 tema: Klasik (bawaan) | Elegan ✦ | Minimalis | Rainbow Box | VIP Mewah ⚜️
//   - Dipasang SETELAH patch blockquote sehingga transformasi tema
//     berjalan SEBELUM pembungkusan <blockquote> (teks mentah dilihat
//     tema dulu, baru kebungkus) — semua menu semua modul otomatis
//     ikut gaya tema TANPA mengedit teks di tiap modul.
//   - Tema aktif tersimpan permanen di ./tema-menu.json (realtime,
//     tanpa restart). Panel: tombol "🎨 Tema Menu" di 🛠️ ADMIN BOT
//     UTAMA + perintah /tema (khusus admin) + PREVIEW tiap tema.
//   - Detail: README-TEMA-MENU.md
// ==========================================================
const __TEMA_MOD = require('./modules/menutema');
try {
    __TEMA_MOD.install(bot.telegram, __dirname); // 🎨 patch prototype + muat tema tersimpan
} catch (eTemaLoad) {
    console.warn('⚠️ [TEMA] Sistem tema menu gagal dimuat (' + ((eTemaLoad && eTemaLoad.message) || eTemaLoad) + ') — tampilan menu kembali gaya klasik, bot tetap jalan.');
}
__TOMBOL_MOD.setBotInstance(bot); // [REFACTOR v3.1] instance bot utk helper banner PPOB

// 🌈 [RAINBOW v1] SEMUA tombol bot utama berwarna pelangi (bukan emoji):
//    3 warna resmi Bot API 9.4 (primary biru / success hijau / danger merah)
//    di-cycle per posisi (baris+kolom) → diagonal warna-warni di setiap
//    keyboard, inline & reply keyboard. Dipasang TERAKHIR (paling luar =
//    jalan pertama) sehingga warna akhir selalu pola pelangi, menimpa
//    style apa pun dari pabrik tombol/modul. Detail: modules/rainbow.js
try { require('./modules/rainbow')(bot.telegram); } catch (eRainbow) { console.warn('⚠️ [RAINBOW] modules/rainbow.js gagal dimuat (' + ((eRainbow && eRainbow.message) || eRainbow) + ') — tombol kembali gaya biasa, bot tetap jalan.'); }

const adminIds = String(ADMIN || '').split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));
// ⚡ [TUNING] Set admin dihitung SEKALI di awal (dulu: adminIds.map(String)
//    alokasi array BARU untuk SETIAP update yang masuk = sampah CPU).
const ADMIN_ID_SET = new Set(adminIds.map(String));

global.botUsername = (BOT_USERNAME || '').replace('@', '');
global.botUrl = global.botUsername ? `https://t.me/${global.botUsername}` : '';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Registry webhook pembayaran (dipakai modul bila gateway punya callback)
const payWebhookHandlers = [];

// ==========================================================
// GATE AWAL BERSAMA: middleware milik kedua modul dijalankan
// di sini supaya blokir user / maintenance / wajib join channel
// berlaku untuk SEMUA fitur (VPN & PPOB).
// ==========================================================
// ==========================================================
// [MERGER FIX v2.6] ANTI-BENTROK #1: answerCbQuery TIDAK PERNAH reject.
// "query is too old"/rate limit tidak boleh mematikan chain handler apapun
// (penyebab menu "kadang ga muncul" saat klik lambat/dobel).
// ==========================================================
bot.use(async (ctx, next) => {
    try {
        if (ctx && typeof ctx.answerCbQuery === 'function' && !ctx.__answerSafeWrapped) {
            const __origAnswer = ctx.answerCbQuery.bind(ctx);
            ctx.answerCbQuery = function (...a) {
                try {
                    const r = __origAnswer(...a);
                    if (r && typeof r.catch === 'function') r.catch(() => {});
                    return r;
                } catch (e) { return Promise.resolve({ ok: false }); }
            };
            ctx.__answerSafeWrapped = true;
        }
    } catch (e) {}
    return next();
});

// ==========================================================
// 🛡️ [FIX TOMBOL DIAM v1] SAFETY-ANSWER UNTUK SEMUA TOMBOL
//   Keluhan: "ada tombol yang diam dan gak berpungsi".
//   Penyebab: handler error senyap / guard return tanpa answerCbQuery /
//   proses lambat -> spinner Telegram muter terus tanpa reaksi.
//   Solusi (berlaku untuk SEMUA tombol bot utama):
//     • Catat apakah callback sudah dijawab;
//     • 6 detik tanpa jawaban -> jawab otomatis "⏳ Masih diproses..." agar
//       tombol tidak diam (spinner lepas);
//     • Handler selesai tanpa menjawab -> jawab kosong (tombol lepas).
//   Callback yang datanya TIDAK dikenali ditangani fallback terpisah
//   (bot.on('callback_query') di akhir file) dgn pesan "pesan lama".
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

// ==========================================================
// 📩 [CTX] CONTEXT BERSAMA UNTUK MODUL (dependency injection)
// Satu objek berisi seluruh dependensi top-level yang dibutuhkan
// modules/gmail.js + panel admin (dependency injection).
// ==========================================================
const ROOT_REQUIRE = require('module').createRequire(path.join(__dirname, 'app.js'));
const CTX = {
    // INSTANCE & STATE
    bot, app, adminIds, payWebhookHandlers, earlyGates, vars,
    // LIBRARY
    os, sqlite3, express, Telegraf, session, Markup, axios, https, fetch, fs, path, net, crypto, AdmZip,
    // KONFIGURASI
    BOT_TOKEN, BOT_USERNAME, port, ADMIN, NAMA_STORE,
    ID_GRUP_WAJIB, ID_CHANNEL_WAJIB, ID_GRUP_NOTIF_DEFAULT, ID_GRUP_NOTIF,
    ADZAN_API_BASE, ADZAN_CITY, ADZAN_COUNTRY, ADZAN_METHOD,
    OKEC_MEMBER_ID, OKEC_PIN, OKEC_PASSWORD, OKEC_H2H_URL,
    DEFAULT_BOT_VERSION, REFERRAL_BONUS_AMOUNT, LINE_SEP, LINE_SHORT,
    // HELPER TOMBOL
    B, PBTN, DBTN, SBTN, makeKb, escapeHtml, wrapBQ, safeEdit, safeReply, safeDelete,
    userActiveMsg, clearUserActiveMsg, answerFast, isUserAccessibleButton, getUserAccessibleActions,
    __TOMBOL_MOD,
    // HELPER BANNER
    __BANNER_MOD, DEFAULT_BANNER_URL, BANNER_BUTTONS, getBannerPath, deleteBannerFile,
    invalidateBannerCache, generateDefaultBannerBuffer, truncateCaptionForPhoto,
    sendWithBanner, sendChannelNotifWithBanner, sendUserNotifWithBanner,
    initBannerSystem, registerBannerAdminHandlers,
    // UTIL BERSAMA
    __healSqliteFileSync,
    // CJS BRIDGE (require relatif tetap di-root; __dirname tetap folder app;
    // module dummy agar 'module.exports = ...' di dalam modul tidak mengganggu)
    __dirname,
    require: ROOT_REQUIRE,
    module: { exports: {} },
};

// ==========================================================
// [NEW v6.0] 🎛️ SISTEM ON/OFF MENU (PANEL ADMIN BOT UTAMA)
//   - Admin bisa MENYALAKAN/MEMATIKAN tiap MENU MODUL langsung dari menu utama:
//     🚀 VPN | ⚡ PPOB | 📩 Gmail | 📱 OTP
//   - Status tersimpan di ./fitur-status.json (permanen, aman saat bot restart).
//   - Saat modul OFF:
//       * User biasa : teks deskripsi + harga + saldo + tombol modul HILANG dari
//                      menu utama, dan akses callback/command modul DIBLOKIR (alert).
//       * Admin      : tetap bisa akses penuh; tombol di menu utama diberi tanda
//                      "⛔ ... (OFF)" supaya ketahuan menunya sedang dimatikan.
//   - Panel toggle : tombol "🎛️ ON/OFF MENU" (khusus admin) di menu utama ->
//     callback_data: hubfitur | hubfitur_refresh | hubfitur_tgl_<modul>.
//   - Berlaku REALTIME tanpa restart (cache RAM + auto-save ke file).
//   - GATE di bawah terdaftar SEBELUM semua modul dimuat, jadi dicek paling awal
//     untuk setiap update (callback button & command teks).
// ==========================================================
const FITUR_STATUS_FILE = './fitur-status.json';
const __FITUR_DEFAULT = { gmail: true }; // versi ringkas: hanya modul Gmail
let __fiturCache = null;
function __fiturLoad() {
    if (__fiturCache) return __fiturCache;
    let saved = null;
    try {
        if (fs.existsSync(FITUR_STATUS_FILE)) {
            const j = JSON.parse(fs.readFileSync(FITUR_STATUS_FILE, 'utf8'));
            if (j && typeof j === 'object') saved = (j.fitur && typeof j.fitur === 'object') ? j.fitur : j;
        }
    } catch (e) { console.warn('⚠️ [FITUR] Gagal membaca ' + FITUR_STATUS_FILE + ': ' + ((e && e.message) || e)); }
    __fiturCache = Object.assign({}, __FITUR_DEFAULT, saved || {});
    return __fiturCache;
}
function __fiturSave() {
    try { fs.writeFileSync(FITUR_STATUS_FILE, JSON.stringify({ fitur: __fiturLoad() }, null, 2)); } catch (e) {}
}
// Apakah menu/modul sedang AKTIF? (default ON bila belum pernah diatur)
global.isFiturOn = function (key) {
    try { return __fiturLoad()[String(key)] !== false; } catch (e) { return true; }
};
// Set status modul (true=ON / false=OFF) — langsung disimpan permanen ke file
global.setFiturOn = function (key, on) {
    try { __fiturLoad()[String(key)] = !!on; __fiturSave(); } catch (e) {}
    return !!on;
};
// Ambil status semua modul sekaligus (utk panel & log start)
global.fiturStatusAll = function () { return Object.assign({}, __fiturLoad()); };

// ── Pemetaan callback_data / command teks -> modul pemiliknya ──
// 1) EXACT MATCH (pintu masuk menu & panel dari tombol menu utama)
const __FITUR_EXACT = {
    // 📩 GMAIL (BuatGmail)
    'gmail_menu': 'gmail',        // tombol 📩 MENU GMAIL
    'gmail_admin_menu': 'gmail',  // shim pesan HUB lama
    'gml_admin_panel': 'gmail',   // tombol 🛠️ ADMIN GMAIL
};
// 2) WHITELIST (tidak pernah diblokir apapun status modulnya):
//    navigasi HUB, panel ON/OFF, chat admin, kembali ke menu utama
const __FITUR_FREE_RE = /^(hub|chat_admin_start|back_to_main)/i;
// 3) KATA KUNCI callback_data per modul (urutan cek = prioritas; kata kunci
//    dites sebagai SUBSTRING agar cocok utk callback gabungan)
const __FITUR_KW = {
    gmail: ['gmail', 'gml', 'setor'],
};
// 4) POLA command teks (/gmail dst) per modul
const __FITUR_CMD_PATTERNS = [
    ['gmail', /^\/(gmail|gml|setor|withdraw)(@[A-Za-z0-9_]+)?(\s|$)/i],
];
// Deteksi modul pemilik sebuah callback_data (null = netral / bukan milik modul)
global.fiturModuleOfCb = function (d) {
    try {
        if (!d || typeof d !== 'string') return null;
        if (__FITUR_FREE_RE.test(d)) return null;
        if (__FITUR_EXACT[d]) return __FITUR_EXACT[d];
        const s = d.toLowerCase();
        for (const mod of ['gmail']) {
            for (const kw of __FITUR_KW[mod]) { if (s.includes(kw)) return mod; }
        }
    } catch (e) {}
    return null;
};
// Deteksi modul pemilik sebuah command teks (/vpn, /ppob, dst.)
global.fiturModuleOfCmd = function (t) {
    try {
        if (!t || typeof t !== 'string' || !t.startsWith('/')) return null;
        for (const [mod, re] of __FITUR_CMD_PATTERNS) { try { if (re.test(t)) return mod; } catch (e) {} }
    } catch (e) {}
    return null;
};

// ── 🚧 GATE ON/OFF MENU: blokir user NON-ADMIN saat modulnya OFF ──
// Terdaftar SEBELUM modul gmail dimuat -> dicek paling awal.
// Admin TETAP lolos (bisa masuk modul OFF utk pengelolaan).
bot.use(async (ctx, next) => {
    try {
        const __uid = ctx && ctx.from && ctx.from.id;
        const __isAdm = Array.isArray(adminIds) && ADMIN_ID_SET.has(String(__uid));
        if (!__isAdm) {
            let __mod = null, __viaCmd = false;
            // 1) Callback button (termasuk klik tombol di pesan/menu lama)
            const __cb = ctx && ctx.callbackQuery && ctx.callbackQuery.data;
            if (__cb) __mod = global.fiturModuleOfCb(__cb);
            // 2) Command teks (/vpn, /ppob, dst.)
            const __txt = ctx && ctx.message && ctx.message.text;
            if (!__mod && __txt && typeof __txt === 'string' && __txt.startsWith('/')) {
                __mod = global.fiturModuleOfCmd(__txt);
                __viaCmd = true;
            }
            if (__mod && !global.isFiturOn(__mod)) {
                let __msg = '🚫 {menu} saat ini sedang dinonaktifkan dengan alasan\n⚠️ {alasan}';
                try { __msg = __msg.replace('{menu}', global.hubT('btn_' + __mod)); } catch (e) {}
                // [NEW v6.5] sisipkan ALASAN menu dinonaktifkan (konstanta ALASAN_MENU_OFF)
                const __alasan = (ALASAN_MENU_OFF && String(ALASAN_MENU_OFF)) || 'Sedang gangguan atau down. Coba lagi nanti';
                try { __msg = __msg.replace('{alasan}', __alasan); } catch (e) {}
                if (__viaCmd) { try { await ctx.reply(__msg, { disable_web_page_preview: true }); } catch (e2) {} }
                else { try { await ctx.answerCbQuery(__msg, { show_alert: true }); } catch (e2) {} }
                return; // hentikan rantai -> handler modul TIDAK pernah dijalankan
            }
        }
    } catch (eGate) { /* jangan pernah matikan bot karena gate */ }
    return next();
});
try {
    const __fs0 = __fiturLoad();
    const __f0 = (v) => (v === false ? '❌OFF' : '✅ON');
    console.log(`🎛️ Sistem ON/OFF MENU aktif (GMAIL:${__f0(__fs0.gmail)}) — panel admin: tombol "ON/OFF MENU" di menu utama.`);
} catch (e0) {}

// ==========================================================
// 🎨 [TEMA v1] PANEL ADMIN "🎨 TEMA MENU" — didftar PALING AWAL
//    (sebelum modul gmail) supaya:
//    - callback 'menutema*' tetap netral (bebas gate modul),
//    - perintah /tema tidak mungkin ditelan middleware modul mana pun.
//    Isi panel: daftar 5 tema + PREVIEW + tombol terapkan.
// ==========================================================
try {
    __TEMA_MOD.registerAdminPanel({ bot, adminIds, LINE_SHORT });
} catch (eTemaPanel) {
    console.warn('⚠️ [TEMA] Panel admin tema menu gagal didaftarkan (' + ((eTemaPanel && eTemaPanel.message) || eTemaPanel) + ') — tema tetap aktif, panel tidak bisa dibuka.');
}

// ==========================================================
// ⚙️ MODUL EDIT SETING.JSON — panel ⚙️ khusus admin:
//    lihat/ubah/tambah/hapus kunci seting.json MILIK BOT INI
//    (path relatif CWD) + ♻️ Restart aman (pm2 otomatis /
//    self-respawn tanpa pm2). Kunci terlindungi: BOT_TOKEN, PORT,
//    USER_ID, ADMIN_ID, SEWA_*, APIQRIS_*.
//    Pintu: /seting + tombol "⚙️ Edit Seting.json" di 🛠️ ADMIN BOT UTAMA.
// ==========================================================
try {
    require('./modules/setingedit')(CTX);
} catch (eSetingEdit) {
    console.warn('⚠️ [SETING-EDIT] Modul Edit seting.json gagal dimuat (' + ((eSetingEdit && eSetingEdit.message) || eSetingEdit) + ') — panel edit dilewati, modul lain tetap jalan.');
}

// ==========================================================
// 🏷️ MODUL EDIT SETING-BUYER.JS — panel 🏷️ untuk lihat/ubah/tambah/
//    hapus kunci config BOT BUYER langsung dari bot (tanpa SSH):
//      • bot utama -> seting-buyer.js folder utama
//    BOT_TOKEN buyer DIVALIDASI (format + getMe ke Telegram + wajib
//    BEDA dari token bot utama — anti 409). Kunci yang dibaca saat
//    boot butuh ♻️ Restart — buyer dicari otomatis (ikut proses ini /
//    pm2 / respawn bot-buyer.pid). Pintu: /setbuyer (alias /setbuyered,
//    /setingbuyer, /editbuyered) + tombol "🏷️ Edit Seting-Buyer.js"
//    di 🛠️ ADMIN BOT UTAMA.
// ==========================================================
try {
    require('./modules/setingeditbuyer')(CTX);
} catch (eSetBuyerEdit) {
    console.warn('⚠️ [SETING-BUYER-EDIT] Modul Edit seting-buyer gagal dimuat (' + ((eSetBuyerEdit && eSetBuyerEdit.message) || eSetBuyerEdit) + ') — panel edit buyer dilewati, modul lain tetap jalan.');
}

// ==========================================================
// 🧭 TEKS PANEL "🎛️ ON/OFF MENU" — satu-satunya warisan blok HUB lama
//   [REFACTOR: MENU BOT UTAMA (HUB) DIHAPUS — multi 2 bot]
//   Bot utama = BOT GMAIL murni: /start & /menu LANGSUNG membuka
//   MENU GMAIL. Tidak ada lagi layar "🏠MENU BOT UTAMA".
//   Yang tetap dipakai dari blok HUB lama:
//     • hubEscape        : escape HTML (panel admin)
//     • ALASAN_MENU_OFF  : alasan menu OFF (gate ON/OFF MENU)
//     • HUB_I18N / hubT  : teks panel ON/OFF MENU & pesan blokir modul OFF
// ==========================================================
const hubEscape = (t) => String(t === null || t === undefined ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ALASAN_MENU_OFF = 'Sedang gangguan atau down. Coba lagi nanti';
const HUB_I18N = {
        btn_gmail: '📩 MENU GMAIL',
        lbl_version: 'Versi Bot Saat Ini:',
        fitur_title: '🎛️ PANEL ON/OFF MENU',
        fitur_info: 'Ketuk tombol di bawah untuk MENYALAKAN (ON) atau MEMATIKAN (OFF) menu modul.',
        fitur_hint: 'Menu yang OFF disembunyikan dari menu utama user biasa & aksesnya diblokir. Admin tetap bisa masuk.',
        fitur_warn_all: 'Semua menu sedang OFF — user tidak bisa memakai layanan apa pun!',
        fitur_on: '✅ AKTIF (ON)',
        fitur_off: '❌ NONAKTIF (OFF)',
        fitur_toast_on: '✅ {menu} DIAKTIFKAN',
        fitur_toast_off: '❌ {menu} DIMATIKAN',
        fitur_off_notice: '<b>{menu}</b>\n🚫 Mohon maaf saat ini sementara dinonaktifkan\n⚠️ <i>{alasan}</i>\n🔄 Dibuka kembali jika sudah berjalan normal',
};
// Ambil teks panel: global.hubT(key)
global.hubT = function (key) {
    return (HUB_I18N[key] !== undefined) ? HUB_I18N[key] : String(key);
};

// ── [ALIAS NAVIGASI LAMA] ──
// Tombol "🏠 Menu Utama" pada PESAN LAMA (yang masih membawa callback
// 'hub_menu') kini LANGSUNG membuka MENU GMAIL — layar HUB sudah dihapus.
// Modul Gmail OFF -> tampil pemberitahuan OFF (sama seperti aturan v6.3:
// tersembunyi untuk semua, admin nyalakan ulang lewat "🎛️ ON/OFF MENU").
function __hubGmailOffNotice() {
    let s = global.hubT('fitur_off_notice');
    try { s = s.replace('{menu}', global.hubT('btn_gmail')).replace('{alasan}', ALASAN_MENU_OFF); } catch (e) {}
    return s;
}
async function __hubOpenGmailMenu(ctx) {
    if (!global.isFiturOn('gmail')) {
        try { await ctx.reply(__hubGmailOffNotice(), { parse_mode: 'HTML', disable_web_page_preview: true }); } catch (e) {}
        return;
    }
    if (typeof global.showGmailMenu === 'function') return global.showGmailMenu(ctx);
    // 🛡️ [v9.86] JANGAN DIAM: modul Gmail belum siap → tetap dibalas (ala web)
    console.error('⚠️ [MENU] global.showGmailMenu belum siap (modul Gmail gagal dimuat?)');
    try { await ctx.reply('⚠️ Menu GMAIL belum siap (modul gagal dimuat / database gangguan) — coba lagi sebentar.'); } catch (e) {}
}
bot.action('hub_menu', async (ctx) => {
    try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
    try { ctx.deleteMessage().catch(() => {}); } catch (e) {}
    await __hubOpenGmailMenu(ctx);
});



// ==========================================================
// [NEW v6.0] 🎛️ PANEL ON/OFF MENU (KHUSUS ADMIN) — dibuka dari menu utama
//   hubfitur           -> buka panel status & toggle
//   hubfitur_refresh   -> refresh panel
//   hubfitur_tgl_vpn   -> toggle 🚀 MENU VPN
//   hubfitur_tgl_ppob  -> toggle ⚡ MENU PPOB
//   hubfitur_tgl_gmail -> toggle 📩 MENU GMAIL
//   hubfitur_tgl_otp   -> toggle 📱 MENU OTP
//   hubfitur_tgl_vps   -> toggle 🖥️ MENU VPS  [GABUNG v8.2 FIX: sebelumnya
//                        handler-nya tidak terdaftar sehingga tombol ON/OFF
//                        VPS tidak berfungsi (klik tidak merespons)]
// Perubahan langsung disimpan ke fitur-status.json & berlaku REALTIME.
// ==========================================================
const __hubFiturIsAdm = (ctx) => {
    try { return Array.isArray(adminIds) && ADMIN_ID_SET.has(String(ctx.from && ctx.from.id)); } catch (e) { return false; }
};
global.showHubFiturPanel = async function (ctx) {
    try {
        if (!__hubFiturIsAdm(ctx)) {
            try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {}
            return;
        }
        const T = (k) => global.hubT(k);
        const __mods = [
            { key: 'gmail', label: T('btn_gmail') },
        ];
        const __state = global.fiturStatusAll();
        const __nOff = __mods.filter(m => __state[m.key] === false).length;
        const __rows = __mods.map(m => `├ ${m.label} : ${(__state[m.key] === false) ? T('fitur_off') : T('fitur_on')}`).join('\n');
        const __warn = (__nOff === __mods.length) ? `\n⚠️ <b>${T('fitur_warn_all')}</b>\n` : '';
        const text = `<blockquote>${LINE_SEP}
🎛️ <b>${T('fitur_title')}</b>
${LINE_SEP}
💡 ${T('fitur_info')}
${LINE_SEP}
${__rows}
${LINE_SEP}${__warn}
${T('fitur_hint')}
${LINE_SEP}
🤖 <b>${T('lbl_version')}</b> ${hubEscape(global.getBotVersion())}
${LINE_SEP}</blockquote>`;
        const kb = { inline_keyboard: [] };
        for (const m of __mods) {
            const __on = __state[m.key] !== false;
            kb.inline_keyboard.push([{ text: __on ? `🟢 ${m.label} : ON` : `🔴 ${m.label} : OFF`, callback_data: `hubfitur_tgl_${m.key}`, style: __on ? 'success' : 'danger' }]);
        }
        kb.inline_keyboard.push([{ text: '🔄 Refresh', callback_data: 'hubfitur_refresh', style: 'primary' }]);
        // [v7.4] Back button kini ke panel ADMIN BOT UTAMA (satu-satunya pintu panel ini)
        kb.inline_keyboard.push([{ text: '⬅️ Admin Bot Utama', callback_data: 'botutama_menu', style: 'danger' }]);
        try { if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        // Coba edit pesan di tempat (posisi pesan tetap); kalau gagal -> kirim pesan baru
        try {
            await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
        } catch (eEdit) {
            try { ctx.deleteMessage().catch(() => {}); } catch (e2) {}
            await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb, disable_web_page_preview: true });
        }
    } catch (e) {
        console.error('[HUB FITUR] Error:', e.message);
    }
};
bot.action('hubfitur', async (ctx) => { await global.showHubFiturPanel(ctx); });
bot.action('hubfitur_refresh', async (ctx) => { await global.showHubFiturPanel(ctx); });
// Toggle ON/OFF modul
const __fiturToggleKeys = (function () { return ['gmail']; })();
for (const __fkey of __fiturToggleKeys) {
    bot.action(`hubfitur_tgl_${__fkey}`, async (ctx) => {
        try {
            if (!__hubFiturIsAdm(ctx)) {
                try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {}
                return;
            }
            const __newOn = !global.isFiturOn(__fkey);
            global.setFiturOn(__fkey, __newOn);
            const T = (k) => global.hubT(k);
            const __toast = (__newOn ? T('fitur_toast_on') : T('fitur_toast_off')).replace('{menu}', T('btn_' + __fkey));
            try { await ctx.answerCbQuery(__toast).catch(() => {}); } catch (e) {}
            console.log(`🎛️ [FITUR] Admin ${ctx.from && ctx.from.id} ${__newOn ? 'MENYALAKAN (ON)' : 'MEMATIKAN (OFF)'} menu: ${__fkey.toUpperCase()}`);
            await global.showHubFiturPanel(ctx); // render ulang panel dgn status terbaru
        } catch (e) {
            console.error('[HUB FITUR] Toggle error:', e.message);
        }
    });
}

bot.action('gmail_menu', async (ctx) => {
    try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
    try { ctx.deleteMessage().catch(() => {}); } catch (e) {} // [PATCH v3.5 TURBO] background
    if (typeof global.showGmailMenu === 'function') await global.showGmailMenu(ctx);
});
// [v9.23] Shim pesan HUB lama: tombol "🛠️ ADMIN GMAIL" pada pesan menu bot
// utama versi lama kini MEMBUKA ADMIN PANEL GMAIL yang ASLI — fungsi yang
// sama persis dengan tombol "🛠️ Admin Panel" di menu Gmail (bukan replika).
bot.action('gmail_admin_menu', async (ctx) => {
    try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
    // ⚡ [TUNING] log per-klik dihapus (hot path)
    if (typeof global.__gmlAdminPanelOpen !== 'function') {
        return console.error('[ADMIN GMAIL] global.__gmlAdminPanelOpen belum siap (modul Gmail gagal dimuat?)');
    }
    try { await global.__gmlAdminPanelOpen(ctx); } catch (e) { console.error('[ADMIN GMAIL] Error:', e.message); }
    try { ctx.deleteMessage().catch(() => {}); } catch (e2) {} // tutup pesan lama
});

// ==========================================================
// NAVIGASI NETRAL (bukan milik modul manapun — bebas gate ON/OFF modul)
// ==========================================================
global.__hubNavData = new Set(['hub_menu', 'gmail_menu', 'gmail_admin_menu', 'gml_admin_panel',
    'hubfitur', 'hubfitur_refresh', 'hubfitur_tgl_gmail',
    'botutama_menu',
    'global_backup_menu', 'do_global_backup_now', 'do_db_dump_now', 'restore_global_menu', 'list_global_backups',
    'set_autobackup_menu', 'ab_toggle', 'ab_clear', 'abback']);

// ==========================================================
// [NEW v7.1] 🛠️ PANEL ADMIN BOT UTAMA (KHUSUS ADMIN) — dibuka dari Admin Panel Gmail (tombol "🛠️ Admin Bot Utama")
// ==========================================================
// Pusat kendali BOT UTAMA (HUB 4-in-1). Menampung semua tombol backup yang
// sebelumnya tersebar di menu admin tiap modul (VPN/PPOB/Gmail/OTP):
//   - botutama_menu       -> buka panel ini
//   - global_backup_menu  -> 🌍 Global Backup          (handler: modules/vpn.js)
//   - restore_global_menu -> ♻️ Restore Global Backup  (handler: modules/vpn.js)
//   - set_autobackup_menu -> ⏰ Set Auto Backup Global (handler: modules/vpn.js)
//   - hubfitur            -> 🎛️ ON/OFF MENU            (handler: app.js)
// Global Backup sekarang JUGA mengbackup kode bot utama (app.js, bot-buyer.js,
// modules/*.js, package.json, dst.) sehingga bot utama ikut ter-backup &
// bisa di-restore penuh.
// [v7.2 FIX TOMBOL MATI] Handler ini WAJIB terdaftar SEBELUM modul
// PPOB/Gmail/OTP dimuat (require di bawah). Dulu terdaftar paling bawah
// app.js (setelah semua modul) -> klik ditelan middleware compat OTP yang
// tidak meneruskan chain -> tombol "🛠️ ADMIN BOT UTAMA" tidak berfungsi.
// ==========================================================
bot.action('botutama_menu', async (ctx) => {
    try {
        const __uid = ctx.from && ctx.from.id;
        const __isAdm = Array.isArray(adminIds) && ADMIN_ID_SET.has(String(__uid));
        if (!__isAdm) {
            try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {}
            return;
        }
        const __abCfg = (typeof global.__abConfig === 'function') ? global.__abConfig() : { intervalMinutes: 0 };
        const __abStatus = __abCfg.intervalMinutes > 0 ? `Aktif (Setiap ${__abCfg.intervalMinutes} Menit) ⏰` : 'Non-Aktif 🔴';
        const __kb = { inline_keyboard: [] };
        __kb.inline_keyboard.push([{ text: '🌍 Global Backup', callback_data: 'global_backup_menu', style: 'primary' }]);
        __kb.inline_keyboard.push([{ text: '♻️ Restore Global Backup', callback_data: 'restore_global_menu', style: 'primary' }]);
        __kb.inline_keyboard.push([{ text: '⏰ Set Auto Backup', callback_data: 'set_autobackup_menu', style: 'success' }]);
        __kb.inline_keyboard.push([{ text: '🎛️ ON/OFF MENU', callback_data: 'hubfitur', style: 'primary' }]);
        __kb.inline_keyboard.push([{ text: '🎨 Tema Menu', callback_data: 'menutema', style: 'success' }]);
        __kb.inline_keyboard.push([{ text: '⚙️ Edit Seting.json', callback_data: 'seting_menu', style: 'primary' }, { text: '🏷️ Edit Seting-Buyer.js', callback_data: 'sb_menu', style: 'primary' }]);
        __kb.inline_keyboard.push([{ text: '🏠 Menu Utama', callback_data: 'gmail_menu', style: 'danger' }]);
        const __text = ` ${LINE_SHORT}
🛠️ <b>ADMIN BOT UTAMA</b> 🏠
 ${LINE_SHORT}
🤖 <b>Bot:</b> ${NAMA_STORE} (Bot Gmail + Bot Buyer)
🤖 <b>Versi Bot saat ini:</b> <code>${hubEscape(global.getBotVersion())}</code>
✅ <b>Auto Backup:</b> ${__abStatus}
 ${LINE_SHORT}
📌 <b>Kendali Bot Utama:</b> 📋
├ 🌍 Global Backup — backup 1 ZIP semua
│   database, settings & kode bot utama
├ ♻️ Restore Global — pulihkan semua dari ZIP
├ ⏰ Set Auto Backup — atur interval otomatis
├ 🎛️ ON/OFF MENU — hidupkan/matikan menu modul
├ 🎨 Tema Menu — ganti gaya tampilan menu (5 tema)
├ ⚙️ Edit Seting.json — lihat/ubah kunci config bot ini sendiri
└ 🏷️ Edit Seting-Buyer.js — config BOT BUYER (token/admin/harga, dsb.)
 ${LINE_SHORT}
💡 <i>Set API pembayaran (APIQRIS) BOT BUYER
diatur langsung di chat BOT BUYER: /setapiqris.</i> ✅
 ${LINE_SHORT}`;
        try { if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        // ⚡ [TUNING] hapus pesan lama & kirim menu baru DIJALANKAN BERSAMAAN
        //    (dulu berurutan = 2x bolak-balik ke Telegram = klik terasa lemot)
        await Promise.all([
            ctx.deleteMessage().catch(() => {}),
            ctx.reply(__text, { parse_mode: 'HTML', reply_markup: __kb }),
        ]);
    } catch (e) { console.error('[BOT UTAMA MENU] Error:', e.message); }
});

// ==========================================================
// 🌍 SISTEM GLOBAL BACKUP (pengganti handler di modules/vpn.js)
// 1 file ZIP berisi SEMUA data bot Gmail + Buyer: database, banner,
// settings & kode bot utama. Restore via upload file ZIP ke chat.
// ==========================================================
const GLOBAL_BACKUP_DIR = path.join(__dirname, 'backups');
const GLOBAL_BACKUP_MAX = 15;
const GLOBAL_AB_FILE = path.join(__dirname, 'auto-backup.json');

function __gbEnsureDir() { try { if (!fs.existsSync(GLOBAL_BACKUP_DIR)) fs.mkdirSync(GLOBAL_BACKUP_DIR, { recursive: true }); } catch (e) {} }

function __gbLoadAutoCfg() {
    try {
        const j = JSON.parse(fs.readFileSync(GLOBAL_AB_FILE, 'utf8'));
        return { enabled: !!j.enabled, intervalMinutes: Number(j.intervalMinutes) || 0 };
    } catch (e) { return { enabled: false, intervalMinutes: 0 }; }
}
global.__abConfig = function () { const c = __gbLoadAutoCfg(); return { intervalMinutes: (c.enabled && c.intervalMinutes) || 0 }; };

// ── DB helpers read-only (users Gmail utk broadcast & data backup) ──
function __gbSqlAll(file, sql, params = []) {
    return new Promise((resolve) => {
        let db = null;
        const done = (rows) => { try { if (db) db.close(); } catch (e) {} resolve(Array.isArray(rows) ? rows : []); };
        try {
            if (!file || !fs.existsSync(file) || fs.statSync(file).size === 0) return done([]);
            db = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
        } catch (e) { return done([]); }
        const __to = setTimeout(() => done([]), 3000);
        try { db.all(sql, params, (err, rows) => { clearTimeout(__to); done(err ? [] : rows); }); }
        catch (e) { clearTimeout(__to); done([]); }
    });
}

function __gbListBackups() {
    __gbEnsureDir();
    try {
        return fs.readdirSync(GLOBAL_BACKUP_DIR)
            // [FIX NAMA FILE] nama baru bot-gmail-buyer.zip + nama lama
            // backup-global-*.zip (file lama di folder tetap bisa dilihat &
            // direstore dari Riwayat Backup Global).
            .filter(f => /^(bot-gmail-buyer|backup-global-.*)\.zip$/i.test(f))
            .map(f => {
                const fp = path.join(GLOBAL_BACKUP_DIR, f);
                let sz = 0; try { sz = fs.statSync(fp).size; } catch (e) {}
                return { filename: f, file_path: fp, file_size: sz, mtime: fs.statSync(fp).mtimeMs || 0 };
            })
            .sort((a, b) => b.mtime - a.mtime);
    } catch (e) { return []; }
}

function __gbTrimBackups() {
    const list = __gbListBackups();
    for (const b of list.slice(GLOBAL_BACKUP_MAX)) { try { fs.unlinkSync(b.file_path); } catch (e) {} }
}

async function createGlobalBackup(trigger = 'manual') {
    try {
        __gbEnsureDir();
        // [FIX NAMA FILE] Nama file backup & auto backup = bot-gmail-buyer.zip
        //    (tanpa tanggal, permintaan user). Backup baru menimpa file lama;
        //    tanggal/waktu backup tetap tercatat di mtime file & caption chat.
        const filename = 'bot-gmail-buyer.zip';
        const backupPath = path.join(GLOBAL_BACKUP_DIR, filename);
        // ⚡ [TUNING ANTI-BEKU] ZIP dijalankan di PROSES TERPISAH (child).
        //    Dulu: AdmZip membaca+kompres+menulis SEMUA file secara SINKRON di
        //    event loop utama -> SELURUH bot beku beberapa detik tiap backup
        //    (semua user ikut lag; auto-backup = beku berulang sepanjang hari).
        //    Sekarang: event loop utama tetap HIDUP memproses pesan user.
        const dataFiles = ['database.db', 'seting.json', 'seting-buyer.js',
            'fitur-status.json', 'tema-menu.json', 'versi-bot.json', 'auto-backup.json', 'package.json'];
        const files = [];
        let settingsCount = 0;
        for (const f of dataFiles) {
            try { if (fs.existsSync(path.join(__dirname, f))) { files.push(path.join(__dirname, f)); settingsCount++; } } catch (e) {}
        }
        const dirs = [];
        let bannerCount = 0;
        for (const d of ['banners', 'banners-buyer', 'data-db']) {
            try {
                const dp = path.join(__dirname, d);
                if (fs.existsSync(dp) && fs.statSync(dp).isDirectory()) {
                    dirs.push(dp);
                    try { bannerCount += fs.readdirSync(dp).length; } catch (e) {}
                }
            } catch (e) {}
        }
        const codeFiles = ['app.js', 'bot-buyer.js', 'okeconnect.js', 'seting.json'];
        let codeCount = 0;
        for (const f of codeFiles) {
            try { if (fs.existsSync(path.join(__dirname, f))) { files.push(path.join(__dirname, f)); codeCount++; } } catch (e) {}
        }
        try {
            const mp = path.join(__dirname, 'modules');
            if (fs.existsSync(mp)) dirs.push(mp);
        } catch (e) {}
        const __zipDone = await __gbZipInChild(backupPath, files, dirs);
        if (!__zipDone.success) return { success: false, error: __zipDone.error };
        __gbTrimBackups();
        const fileSize = fs.statSync(backupPath).size;
        console.log(`🌍 [GLOBAL-BACKUP] Backup ${trigger} dibuat: ${filename} (${(fileSize / 1024).toFixed(1)} KB) [proses terpisah, tanpa beku]`);
        return { success: true, backupPath, filename, fileSize, summary: { settingsCount, bannerCount, codeCount } };
    } catch (e) {
        console.error('🌍 [GLOBAL-BACKUP] Gagal:', (e && e.message) || e);
        return { success: false, error: (e && e.message) || String(e) };
    }
}

// ⚡ [TUNING ANTI-BEKU] Helper: jalankan AdmZip di proses node terpisah.
//    Daftar file dikirim lewat file JSON sementara (aman dari batas panjang
//    argumen). Child menulis ZIP lalu mengirim status via stdout.
function __gbZipInChild(backupPath, files, dirs) {
    return new Promise((resolve) => {
        const payloadFile = path.join(os.tmpdir(), `gb-zip-payload-${process.pid}-${Date.now()}.json`);
        const cleanup = () => { try { fs.unlinkSync(payloadFile); } catch (e) {} };
        try {
            fs.writeFileSync(payloadFile, JSON.stringify({ files, dirs }));
        } catch (e) { return resolve({ success: false, error: (e && e.message) || String(e) }); }
        const __ZIP_SCRIPT = `
const AdmZip = require('adm-zip');
const fs = require('fs'), path = require('path');
try {
  const outPath = process.argv[1];
  const payload = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const zip = new AdmZip();
  for (const f of (payload.files || [])) { try { if (fs.existsSync(f)) zip.addLocalFile(f); } catch (e) {} }
  for (const d of (payload.dirs || [])) { try { if (fs.existsSync(d) && fs.statSync(d).isDirectory()) zip.addLocalFolder(d, path.basename(d)); } catch (e) {} }
  zip.writeZip(outPath);
  process.stdout.write('OK');
} catch (e) { process.stdout.write('ERR ' + ((e && e.message) || e)); process.exitCode = 1; }
`;
        let child;
        if (global.__CF_WORKERS) {
            // 🟦 WORKERS: zip langsung di proses ini (adm-zip in-memory + fs VFS).
            //    database.db hidup di DO SQLite (bukan file) → disertakan sebagai
            //    dump JSON 'database-dump.json'.
            try {
                const zip = new AdmZip();
                // 🟦 WORKERS: di scope ini parameternya `files` & `dirs` — variabel
                //    `payload` hanya ada di dalam __ZIP_SCRIPT (child Node) → ReferenceError.
                for (const f of (files || [])) { try { if (fs.existsSync(f) && fs.statSync(f).isFile()) zip.addLocalFile(f); } catch (e) {} }
                for (const d of (dirs || [])) { try { if (fs.existsSync(d) && fs.statSync(d).isDirectory()) zip.addLocalFolder(d, path.basename(d)); } catch (e) {} }
                try {
                    const BS = require('better-sqlite3');
                    if (typeof BS.__dumpSync === 'function') {
                        zip.addFile('database-dump.json', Buffer.from(JSON.stringify(BS.__dumpSync(), null, 1)));
                    }
                } catch (eDump) { console.warn('[GLOBAL-BACKUP][WORKERS] dump db gagal:', (eDump && eDump.message) || eDump); }
                zip.writeZip(backupPath);
                cleanup();
                return resolve(fs.existsSync(backupPath) ? { success: true } : { success: false, error: 'zip gagal dibuat (VFS)' });
            } catch (e) { cleanup(); return resolve({ success: false, error: (e && e.message) || String(e) }); }
        }
        try {
            child = spawn(process.execPath, ['-e', __ZIP_SCRIPT, backupPath, payloadFile], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) { cleanup(); return resolve({ success: false, error: (e && e.message) || String(e) }); }
        let out = '';
        const __to = setTimeout(() => { try { child.kill(); } catch (e) {} }, 180000);
        child.stdout.on('data', (d) => { out += String(d); });
        child.on('error', (e) => { clearTimeout(__to); cleanup(); resolve({ success: false, error: (e && e.message) || String(e) }); });
        child.on('close', (code) => {
            clearTimeout(__to);
            cleanup();
            const ok = code === 0 && out.startsWith('OK') && fs.existsSync(backupPath);
            resolve(ok ? { success: true } : { success: false, error: ('ZIP child gagal (code ' + code + '): ' + out.slice(0, 200)).trim() });
        });
    });
}
global.createGlobalBackup = createGlobalBackup;

async function __gbSendToAdmins(backupPath, filename, caption) {
    for (const adminId of adminIds) {
        try {
            const stream = fs.createReadStream(backupPath);
            await bot.telegram.sendDocument(adminId, { source: stream, filename }, { caption, parse_mode: 'HTML' });
        } catch (e) { console.error('🌍 [GLOBAL-BACKUP] Gagal kirim ke admin', adminId, ':', (e && e.message) || e); }
    }
}

async function executeGlobalRestore(ctx, zipPath, backupFilename) {
    if (global.__CF_WORKERS) {
        // 🟩 [RESTORE-WORKERS v2] Restore DATABASE + SETTINGS kini AKTIF di Workers!
        //   Terima file .zip GLOBAL BACKUP (diekstrak database-dump.json) ATAU
        //   file .json dump langsung (database-dump-*.json dari tombol
        //   "💾 Backup DB (JSON)"). Kode bot TIDAK di-restore (kode hidup di
        //   bundle GitHub — deploy ulang repo bila butuh kode versi lain);
        //   data & settings dipulihkan penuh, langsung aktif tanpa restart
        //   (query membaca DO SQLite live).
        try {
            const BS = require('better-sqlite3');
            if (typeof BS.__restoreSync !== 'function') {
                await safeReply(ctx, `${LINE_SHORT}\n❌ <b>RESTORE DIBATALKAN</b> 🛡️\n\nVersi shim database lama (tanpa <code>__restoreSync</code>).\nUpdate repo (shims/better-sqlite3.js + app.js) lalu deploy ulang.\n\n✅ Semua data <b>TIDAK diubah</b>.\n${LINE_SHORT}`, { parse_mode: 'HTML' });
                return false;
            }
            if (!fs.existsSync(zipPath)) {
                await safeReply(ctx, `❌ <b>File backup tidak ditemukan</b> di penyimpanan sementara — upload ulang. 🚫`, { parse_mode: 'HTML' });
                return false;
            }
            const raw = fs.readFileSync(zipPath);
            const lower = String(backupFilename || '').toLowerCase();
            let dump = null, settingsFiles = [], bannerFiles = [];
            if (lower.endsWith('.zip')) {
                let zip = null;
                try { zip = new AdmZip(raw); } catch (e) {
                    await safeReply(ctx, `⚠️ <b>RESTORE DIBATALKAN</b> 🛡️\n\nFile ZIP rusak / tidak bisa dibaca:\n<code>${escapeHtml(String((e && e.message) || e).slice(0, 150))}</code>\n\n✅ Semua data <b>TIDAK diubah</b>.`, { parse_mode: 'HTML' });
                    return false;
                }
                const entry = zip.getEntry('database-dump.json');
                if (!entry) {
                    await safeReply(ctx, `⚠️ <b>RESTORE DIBATALKAN</b> 🛡️\n\nFile <code>database-dump.json</code> tidak ada di dalam ZIP.\nIni bukan <b>GLOBAL BACKUP</b> versi Workers yang valid.\n\n✅ Semua data <b>TIDAK diubah</b>.`, { parse_mode: 'HTML' });
                    return false;
                }
                dump = JSON.parse(zip.readAsText(entry));
                for (const t of ['seting.json', 'seting-buyer.js', 'fitur-status.json', 'tema-menu.json', 'versi-bot.json', 'auto-backup.json']) {
                    const e2 = zip.getEntry(t);
                    if (e2) settingsFiles.push({ name: t, data: e2.getData() });
                }
                for (const en of zip.getEntries()) {
                    if (en.isDirectory) continue;
                    if (/^(banners|banners-buyer)\//.test(en.entryName)) bannerFiles.push({ name: en.entryName, data: en.getData() });
                }
            } else {
                dump = JSON.parse(raw.toString('utf8'));
            }
            if (!dump || dump.format !== 'bot-gmail-buyer-workers-db-dump' || !dump.tables || typeof dump.tables !== 'object') {
                await safeReply(ctx, `⚠️ <b>RESTORE DIBATALKAN</b> 🛡️\n\nFile bukan dump database yang valid\n(format <code>bot-gmail-buyer-workers-db-dump</code> tidak ditemukan).\n\n✅ Semua data <b>TIDAK diubah</b>.`, { parse_mode: 'HTML' });
                return false;
            }
            const tCount = Object.keys(dump.tables).length;
            const rCount = Object.keys(dump.tables).reduce((a, k) => a + (Array.isArray(dump.tables[k]) ? dump.tables[k].length : 0), 0);
            // 🛡️ Backup pengaman kondisi SEKARANG -> file + kirim ke chat admin
            //    (agar hasil restore selalu bisa dibatalkan, bahkan lintas worker)
            let safeName = '-';
            try {
                if (typeof BS.__dumpSync === 'function') {
                    __gbEnsureDir();
                    safeName = `pre-restore-db-${Date.now()}.json`;
                    const safeData = Buffer.from(JSON.stringify(BS.__dumpSync()));
                    fs.writeFileSync(path.join(GLOBAL_BACKUP_DIR, safeName), safeData);
                    await bot.telegram.sendDocument(ctx.from.id, { source: safeData, filename: safeName }, { caption: `${LINE_SHORT}\n🛡️ <b>BACKUP PENGAMAN</b> — kondisi database SEBELUM restore.\n♻️ Simpan file ini; kirim balik ke bot bila perlu mengembalikan.\n${LINE_SHORT}`, parse_mode: 'HTML' }).catch(() => {});
                }
            } catch (eSafe) { console.warn('🌍 [RESTORE-WORKERS] backup pengaman gagal:', (eSafe && eSafe.message) || eSafe); }
            // ♻️ Terapkan dump ke DO SQLite (transaksi per tabel, anti error sebagian)
            const summary = BS.__restoreSync(dump);
            // ⚙️ Pulihkan settings + banner dari ZIP (bila ada)
            let restoredFiles = 0;
            for (const sf of settingsFiles) { try { fs.writeFileSync(path.join(__dirname, sf.name), sf.data); restoredFiles++; } catch (e) {} }
            for (const bf of bannerFiles) { try { const out = path.join(__dirname, bf.name); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, bf.data); restoredFiles++; } catch (e) {} }
            console.log(`🌍 [RESTORE-WORKERS] DB pulih: ${summary.tablesRestored} tabel / ${summary.rowsInserted} baris (+${restoredFiles} file settings/banner) dari ${backupFilename}`);
            await safeReply(ctx, `${LINE_SHORT}
✅ <b>RESTORE DATABASE GLOBAL SELESAI</b> ♻️
 ${LINE_SHORT}
📄 <b>Sumber:</b> <code>${escapeHtml(String(backupFilename || '-'))}</code>
📩 <b>Tabel dipulihkan:</b> ${summary.tablesRestored} / ${tCount}${summary.tablesCreated.length ? ` (dibuat baru: ${summary.tablesCreated.length})` : ''}
🧾 <b>Baris data masuk:</b> ${summary.rowsInserted} / ${rCount}
⚙️ <b>Settings/banner pulih:</b> ${restoredFiles} file
🛡️ <b>Backup pengaman:</b> <code>${escapeHtml(safeName)}</code>
 ${LINE_SHORT}
🟦 <b>Catatan Workers:</b> data langsung AKTIF (tanpa restart).
Kode bot tidak diubah — deploy repo bila butuh kode lama.
💡 Saldo user, produk PPOB, transaksi & settings sudah kembali.
${LINE_SHORT}`, { parse_mode: 'HTML' });
            return true;
        } catch (e) {
            console.error('🌍 [RESTORE-WORKERS] Restore error:', (e && e.message) || e);
            try { await safeReply(ctx, `❌ <b>Restore gagal</b>: ${escapeHtml(String((e && e.message) || e))}\n\n✅ Data lama tetap aman — transaksi per-tabel otomatis dibatalkan bila ada error.`, { parse_mode: 'HTML' }); } catch (e2) {}
            return false;
        }
    }
    try {
        let zip = null;
        // [FIX NAMA FILE] Baca ZIP ke memori SEKARANG (sebelum backup pengaman).
        //    Karena nama backup sekarang tetap (bot-gmail-buyer.zip), backup
        //    pengaman pre-restore bisa menimpa file sumber ini saat restore
        //    dari Riwayat Backup Global — isi ZIP sudah aman di memori.
        try { zip = new AdmZip(fs.readFileSync(zipPath)); } catch (e) {
            await safeReply(ctx, `⚠️ <b>RESTORE DIBATALKAN</b> 🛡️\n\nFile ZIP rusak / tidak bisa dibaca:\n<code>${escapeHtml(String((e && e.message) || e).slice(0, 150))}</code>\n\n✅ Semua data <b>TIDAK diubah</b>.`, { parse_mode: 'HTML' });
            return false;
        }
        const dbEntry = zip.getEntry('database.db');
        if (!dbEntry) {
            await safeReply(ctx, `⚠️ <b>RESTORE DIBATALKAN</b> 🛡️\n\nFile <code>database.db</code> tidak ada di dalam ZIP.\nIni bukan file <b>GLOBAL BACKUP</b> yang valid.\n\n✅ Semua data <b>TIDAK diubah</b>. Bot tetap berjalan normal.`, { parse_mode: 'HTML' });
            return false;
        }
        // Backup pengaman kondisi sekarang
        const safe = await createGlobalBackup('pre-restore');
        // Extract menimpa file-file bot
        const targets = ['database.db', 'seting.json', 'seting-buyer.js',
            'fitur-status.json', 'tema-menu.json', 'versi-bot.json', 'auto-backup.json', 'package.json',
            'app.js', 'bot-buyer.js', 'okeconnect.js'];
        let restored = 0;
        for (const t of targets) {
            const entry = zip.getEntry(t);
            if (!entry) continue;
            try { fs.writeFileSync(path.join(__dirname, t), entry.getData()); restored++; } catch (e) {}
        }
        for (const d of ['banners', 'banners-buyer', 'data-db', 'modules']) {
            const prefix = d + '/';
            for (const entry of zip.getEntries()) {
                if (!entry.entryName.startsWith(prefix) || entry.isDirectory) continue;
                try {
                    const outPath = path.join(__dirname, entry.entryName);
                    fs.mkdirSync(path.dirname(outPath), { recursive: true });
                    fs.writeFileSync(outPath, entry.getData());
                    restored++;
                } catch (e) {}
            }
        }
        console.log(`🌍 [GLOBAL-BACKUP] RESTORE selesai: ${restored} file dipulihkan dari ${backupFilename}`);
        await safeReply(ctx, `✅ <b>RESTORE GLOBAL SELESAI</b> ♻️\n\n📄 <code>${escapeHtml(backupFilename)}</code>\n📦 ${restored} file dipulihkan.\n💾 Backup pengaman kondisi lama: <code>${escapeHtml((safe && safe.filename) || '-')}</code>\n\n🔄 Bot di-restart otomatis...`, { parse_mode: 'HTML' });
        setTimeout(() => { try { process.exit(0); } catch (e) {} }, 2500); // pm2 restart otomatis
        return true;
    } catch (e) {
        console.error('🌍 [GLOBAL-BACKUP] Restore error:', (e && e.message) || e);
        try { await safeReply(ctx, `❌ Gagal restore global: ${escapeHtml(String((e && e.message) || e))}`, { parse_mode: 'HTML' }); } catch (e2) {}
        return false;
    }
}

// ── Handler menu Global Backup ──
bot.action('global_backup_menu', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    let kb = makeKb();
    kb.inline_keyboard.push([B('📦 Backup Global Sekarang', 'do_global_backup_now')]);
    kb.inline_keyboard.push([B('💾 Backup DB (JSON)', 'do_db_dump_now')]);
    kb.inline_keyboard.push([B('♻️ Restore Global Backup', 'restore_global_menu')]);
    kb.inline_keyboard.push([B('📜 Riwayat Backup Global', 'list_global_backups')]);
    kb.inline_keyboard.push([B('🔙 Admin Bot Utama', 'botutama_menu')]);
    const ab = global.__abConfig();
    const text = ` ${LINE_SHORT}
🌍 <b>SISTEM GLOBAL BACKUP</b> 🔄
 ${LINE_SHORT}
✅ <b>Auto Backup:</b> ${ab.intervalMinutes > 0 ? `Aktif (${ab.intervalMinutes} Menit) ⏰` : 'Non-Aktif 🔴'}
📦 <b>Max Backup:</b> ${GLOBAL_BACKUP_MAX} File 📦
📁 <b>Lokasi:</b> <code>backups/</code> 📂
 ${LINE_SHORT}
🌍 <b>ISI BACKUP GLOBAL:</b> 📋
├ 📩 Database Gmail + Bot Buyer (database.db)
├ 🖼 Semua Banner (banners/ + banners-buyer/)
├ ⚙️ Settings (seting.json + seting-buyer.js + status menu)
├ 🛠️ Kode Bot Utama (app.js, modules/, bot-buyer.js)
└ 📦 package.json
 ${LINE_SHORT}`;
    try { await safeEdit(ctx, text, { parse_mode: 'HTML', reply_markup: kb }); } catch (e) {}
});

bot.action('do_global_backup_now', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    try { await ctx.answerCbQuery('⏳ Membuat backup...').catch(() => {}); } catch (e) {}
    try {
        const result = await createGlobalBackup('manual');
        if (result.success) {
            const s = result.summary || {};
            const caption = `${LINE_SHORT}
🌍 <b>GLOBAL BACKUP MANUAL</b> 📦
📅 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} 📆
📦 Size: ${(result.fileSize / 1024).toFixed(2)} KB 📦
 ${LINE_SHORT}
📂 <b>ISI BACKUP:</b> 📋
├ 🖼 Banner: ${s.bannerCount > 0 ? `✅ (${s.bannerCount} file)` : '➖ (kosong)'}
├ 📩 DB Gmail/Buyer: ✅
├ ⚙️ Settings: ${s.settingsCount > 0 ? `✅ (${s.settingsCount} file)` : '➖'}
└ 🤖 Kode Bot Utama: ${s.codeCount > 0 ? `✅ (${s.codeCount} file)` : '➖'}
 ${LINE_SHORT}
♻️ <b>Restore:</b> kirim file ini ke chat bot,
lalu klik "✅ YA, RESTORE GLOBAL"
 ${LINE_SHORT}`;
            await __gbSendToAdmins(result.backupPath, result.filename, caption);
        } else { await safeReply(ctx, `❌ Gagal global backup: ${escapeHtml(result.error)} 🚫`, { parse_mode: 'HTML' }); }
    } catch (e) { await safeReply(ctx, `❌ Error: ${escapeHtml(e.message)} 🚫`, { parse_mode: 'HTML' });
    } finally { try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {} }
});

// 🟩 [BACKUP DB JSON] Dump database DO SQLite (semua tabel: bot utama, buyer
//    & PPOB/namespace ppob_*) menjadi 1 file JSON — dikirim ke chat admin.
//    File inilah yang dikirim balik ke bot untuk RESTORE saat pindah worker.
bot.action('do_db_dump_now', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    try { await ctx.answerCbQuery('⏳ Dump database...').catch(() => {}); } catch (e) {}
    try {
        const BS = require('better-sqlite3');
        if (typeof BS.__dumpSync !== 'function') throw new Error('shim database lama (tanpa __dumpSync) — update repo & deploy ulang');
        const dump = BS.__dumpSync();
        const tCount = Object.keys(dump.tables || {}).length;
        const rCount = Object.keys(dump.tables || {}).reduce((a, k) => a + (Array.isArray(dump.tables[k]) ? dump.tables[k].length : 0), 0);
        if (!tCount) throw new Error('database kosong — tidak ada yang bisa di-dump');
        const fname = `database-dump-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
        const data = Buffer.from(JSON.stringify(dump));
        try { __gbEnsureDir(); fs.writeFileSync(path.join(GLOBAL_BACKUP_DIR, fname), data); } catch (e) {}
        const caption = `${LINE_SHORT}
💾 <b>BACKUP DATABASE (JSON)</b> 📦
📅 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} 📆
📦 Size: ${(data.length / 1024).toFixed(2)} KB 📦
📩 Tabel: <b>${tCount}</b> • Baris: <b>${rCount}</b>
 ${LINE_SHORT}
🌍 <b>Isi:</b> seluruh tabel bot utama + buyer + PPOB —
saldo user, transaksi, produk, settings, referral. 📊
 ${LINE_SHORT}
♻️ <b>Cara pakai saat PINDAH WORKER:</b> 🚚
1️⃣ Deploy repo ke worker baru
2️⃣ Kirim file JSON ini ke chat bot utama
3️⃣ Klik "✅ YA, RESTORE GLOBAL" → semua data kembali ✅
 ${LINE_SHORT}`;
        await bot.telegram.sendDocument(ctx.from.id, { source: data, filename: fname }, { caption, parse_mode: 'HTML' });
    } catch (e) { await safeReply(ctx, `❌ Gagal dump DB: ${escapeHtml(String((e && e.message) || e))} 🚫`, { parse_mode: 'HTML' });
    } finally { try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {} }
});

bot.action('restore_global_menu', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    let kb = makeKb();
    kb.inline_keyboard.push([B('📜 Dari Riwayat Backup Global', 'list_global_backups')]);
    kb.inline_keyboard.push([B('🔙 Menu Global Backup', 'global_backup_menu')]);
    await safeEdit(ctx, `${LINE_SHORT}
♻️ <b>RESTORE GLOBAL BACKUP</b> ♻️

📤 <b>Cara restore via upload:</b> 📤
1️⃣ Kirim file backup ke chat bot ini 📄
   • <code>bot-gmail-buyer.zip</code> (Global Backup), ATAU
   • <code>database-dump-*.json</code> (dump DB saja — 💾 Backup DB)
2️⃣ Bot deteksi otomatis & minta konfirmasi ✅
3️⃣ Klik "✅ YA, RESTORE GLOBAL" 🔄

🌍 <b>Yang dipulihkan:</b> 📋
• Database lengkap: saldo user, transaksi, produk PPOB, 📩
  settings harga/promo, referral & seluruh riwayat 📊
• Semua Banner (bot utama + bot buyer) 🖼
• Settings & status menu bot ⚙️
🟦 <b>Cloudflare Workers:</b> data langsung AKTIF tanpa restart.
Kode bot tidak diubah (mengikuti bundle GitHub).

🚨 <b>PERINGATAN:</b> ⚠️
• SEMUA data saat ini akan <b>DITIMPA</b>! 📝
• Backup pengaman kondisi lama dibuat otomatis dulu 💾
  (dikirim ke chat admin — simpan untuk bisa membatalkan)
${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
});

bot.action('list_global_backups', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const backups = __gbListBackups();
    let kb = makeKb(); kb.inline_keyboard.push([B('🔙 Menu Global Backup', 'global_backup_menu')]);
    if (!backups.length) return safeEdit(ctx, '⚠️ <b>Belum ada GLOBAL BACKUP tersimpan.</b> 🤷', { parse_mode: 'HTML', reply_markup: kb });
    let text = ` ${LINE_SHORT}
📜 <b>RIWAYAT GLOBAL BACKUP</b> 📋
 ${LINE_SHORT}\n`;
    let kb2 = makeKb();
    backups.forEach((b, i) => {
        const date = new Date(b.mtime).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
        const sizeKB = (b.file_size / 1024).toFixed(2);
        text += `${i + 1}. <code>${escapeHtml(b.filename)}</code>\n   📦 ${sizeKB} KB | 📅 ${date}\n`;
        if (i < 10) { kb2.inline_keyboard.push([B(`📥 Download #${i + 1}`, `gdl_backup_${i}`), B(`♻️ Restore #${i + 1}`, `gconfirm_restore_${i}`)]); }
    });
    text += `${LINE_SHORT}`;
    kb2.inline_keyboard.push([B('🔙 Menu Global Backup', 'global_backup_menu')]);
    await safeEdit(ctx, text, { parse_mode: 'HTML', reply_markup: kb2 });
});

bot.action(/^gdl_backup_(\d+)$/, async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const idx = Number(ctx.match[1]);
    const backups = __gbListBackups();
    const backup = backups[idx];
    if (!backup) return safeReply(ctx, '❌ Backup tidak ditemukan. 🚫', { parse_mode: 'HTML' });
    if (!fs.existsSync(backup.file_path)) return safeReply(ctx, '❌ File backup hilang dari server. 🚫', { parse_mode: 'HTML' });
    try {
        const stream = fs.createReadStream(backup.file_path);
        await bot.telegram.sendDocument(ctx.from.id, { source: stream, filename: backup.filename }, { caption: `${LINE_SHORT}\n📥 <b>DOWNLOAD GLOBAL BACKUP</b> 📥\n📄 ${escapeHtml(backup.filename)} 📄\n📦 ${(backup.file_size / 1024).toFixed(2)} KB 📦\n${LINE_SHORT}`, parse_mode: 'HTML' });
        await ctx.answerCbQuery('✅ File dikirim! 📤');
    } catch (e) { await safeReply(ctx, `❌ Gagal download: ${escapeHtml(e.message)} 🚫`, { parse_mode: 'HTML' }); }
});

bot.action(/^gconfirm_restore_(\d+)$/, async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const idx = Number(ctx.match[1]);
    const backups = __gbListBackups();
    const backup = backups[idx];
    if (!backup) return safeReply(ctx, '❌ Backup tidak ditemukan. 🚫', { parse_mode: 'HTML' });
    if (!fs.existsSync(backup.file_path)) return safeReply(ctx, '❌ File backup hilang dari server. 🚫', { parse_mode: 'HTML' });
    if (!global.userState) global.userState = {};
    global.userState[ctx.from.id] = { step: 'awaiting_global_restore_confirmation', backupPath: backup.file_path, backupFilename: backup.filename };
    let kb = makeKb();
    kb.inline_keyboard.push([B('✅ YA, RESTORE GLOBAL', `gexecute_restore_${idx}`)]);
    kb.inline_keyboard.push([B('❌ BATAL', 'global_backup_menu')]);
    await safeEdit(ctx, `${LINE_SHORT}\n⚠️ <b>KONFIRMASI RESTORE GLOBAL</b> 🌍\n📄 <b>File:</b> <code>${escapeHtml(backup.filename)}</code> 📄\n📦 <b>Size:</b> ${(backup.file_size / 1024).toFixed(2)} KB 📦\n\n🚨 <b>PERINGATAN:</b> ⚠️\n• <b>SEMUA</b> database & settings akan <b>DITIMPA</b>! 📝\n• Bot akan direstart otomatis setelah restore. 🔄\n\nLanjutkan restore global? 🤔\n${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
});

bot.action(/^gexecute_restore_(\d+)$/, async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const idx = Number(ctx.match[1]);
    const backups = __gbListBackups();
    const backup = backups[idx];
    if (!backup) return safeReply(ctx, '❌ Backup tidak ditemukan. 🚫', { parse_mode: 'HTML' });
    await ctx.answerCbQuery('♻️ Memulihkan...').catch(() => {});
    await executeGlobalRestore(ctx, backup.file_path, backup.filename);
});

// ── Deteksi upload file backup (bot-gmail-buyer.zip / backup-global-*.zip lama) dari admin ──
bot.use(async (ctx, next) => {
    try {
        const doc = ctx && ctx.message && ctx.message.document;
        const uid = ctx && ctx.from && ctx.from.id;
        const fname = (doc && (doc.file_name || '')) || '';
        if (doc && uid && ADMIN_ID_SET.has(String(uid)) && (/^(bot-gmail-buyer|backup-global-.*)\.zip$/i.test(fname) || /^database-dump.*\.json$/i.test(fname))) {
            const __url = await bot.telegram.getFileLink(doc.file_id);
            // ⚡ [TUNING] fetch dulu TANPA timeout -> bisa menggantung selamanya
            const __resp = await fetch(__url, { timeout: 60000 });
            const __buf = Buffer.from(await __resp.arrayBuffer());
            const __tmp = path.join(os.tmpdir(), fname);
            fs.writeFileSync(__tmp, __buf);
            let kb = makeKb();
            kb.inline_keyboard.push([B('✅ YA, RESTORE GLOBAL', 'gexecute_restore_upload')]);
            kb.inline_keyboard.push([B('❌ BATAL', 'restore_global_menu')]);
            if (!global.userState) global.userState = {};
            global.userState[uid] = { step: 'awaiting_global_restore_confirmation', backupPath: __tmp, backupFilename: fname };
            return safeReply(ctx, `${LINE_SHORT}\n⚠️ <b>KONFIRMASI RESTORE GLOBAL</b> 🌍\n📄 <b>File:</b> <code>${escapeHtml(fname)}</code> 📄\n📦 <b>Size:</b> ${((doc.file_size || __buf.length) / 1024).toFixed(2)} KB 📦\n\n🚨 SEMUA data saat ini akan DITIMPA! 📝\nBackup pengaman dibuat otomatis dulu. 💾\n${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
        }
    } catch (e) { console.error('🌍 [GLOBAL-BACKUP] Deteksi upload error:', (e && e.message) || e); }
    return next();
});
bot.action('gexecute_restore_upload', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const st = (global.userState && global.userState[ctx.from.id]) || null;
    if (!st || !st.backupPath) return safeReply(ctx, '❌ Sesi restore tidak ditemukan. Upload ulang file backup (.zip / database-dump-*.json). 🚫', { parse_mode: 'HTML' });
    await ctx.answerCbQuery('♻️ Memulihkan...').catch(() => {});
    await executeGlobalRestore(ctx, st.backupPath, st.backupFilename);
});

// ── Panel Set Auto Backup ──
const __AB_INTERVALS = [15, 30, 60, 180, 360, 720, 1440];
function __abSaveCfg(cfg) { try { fs.writeFileSync(GLOBAL_AB_FILE, JSON.stringify(cfg, null, 2)); } catch (e) {} }
global.__abSchedule = function () {
    if (global.__abTimer) { try { clearInterval(global.__abTimer); } catch (e) {} global.__abTimer = null; }
    const cfg = __gbLoadAutoCfg();
    if (!cfg.enabled || !cfg.intervalMinutes) return;
    const ms = cfg.intervalMinutes * 60 * 1000;
    global.__abLastRun = 0;
    global.__abRunAuto = async () => {
        // 🟦 WORKERS: juga dipanggil dari tick cron tiap menit (anti DO evict)
        const nowMs = Date.now();
        if (global.__abLastRun && (nowMs - global.__abLastRun) < ms) return;
        global.__abLastRun = nowMs;
        try {
            const result = await createGlobalBackup('auto');
            if (result.success) {
                const caption = `${LINE_SHORT}\n🤖 <b>AUTO BACKUP GLOBAL</b> 📦\n📅 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} 📆\n📦 Size: ${(result.fileSize / 1024).toFixed(2)} KB 📦\n${LINE_SHORT}\n♻️ Kirim file ini kembali ke bot untuk restore.`;
                await __gbSendToAdmins(result.backupPath, result.filename, caption);
            }
        } catch (e) { console.error('🌍 [AUTO-BACKUP] Error:', (e && e.message) || e); }
    };
    global.__abTimer = setInterval(() => { Promise.resolve(global.__abRunAuto()).catch(() => {}); }, ms);
    if (global.__abTimer && typeof global.__abTimer.unref === 'function') global.__abTimer.unref();
    console.log(`⏰ [AUTO-BACKUP] Terjadwal setiap ${cfg.intervalMinutes} menit.`);
};

async function __abRenderPanel(ctx) {
    try {
        const cfg = __gbLoadAutoCfg();
        let kb = makeKb();
        kb.inline_keyboard.push([B(cfg.enabled ? '🔴 MATIKAN Auto Backup' : '🟢 NYALAKAN Auto Backup', 'ab_toggle')]);
        let row = [];
        __AB_INTERVALS.forEach((m) => {
            row.push(B(`${m >= 1440 ? (m / 60) + 'j' : m + 'm'}${cfg.enabled && cfg.intervalMinutes === m ? ' ✅' : ''}`, `ab_iv_${m}`));
            if (row.length === 3) { kb.inline_keyboard.push(row); row = []; }
        });
        if (row.length) kb.inline_keyboard.push(row);
        kb.inline_keyboard.push([B('🔙 Admin Bot Utama', 'botutama_menu')]);
        await safeEdit(ctx, `${LINE_SHORT}
⏰ <b>SET AUTO BACKUP GLOBAL</b> 🤖
 ${LINE_SHORT}
🔌 <b>Status:</b> ${cfg.enabled ? '✅ AKTIF' : '❌ MATI'}
📊 <b>Interval:</b> ${cfg.intervalMinutes > 0 ? cfg.intervalMinutes + ' menit' : '-'}
 ${LINE_SHORT}
💡 <i>Server backup sendiri otomatis tiap interval:
file ZIP GLOBAL BACKUP dikirim ke Telegram admin.
(15m | 30m | 1j | 3j | 6j | 12j | 24j)</i> 💾
${LINE_SHORT}`, { parse_mode: 'HTML', reply_markup: kb });
    } catch (e) { console.error('[AUTO-BACKUP] render error:', (e && e.message) || e); }
}
bot.action('set_autobackup_menu', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
    await __abRenderPanel(ctx);
});
bot.action('ab_toggle', async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const cfg = __gbLoadAutoCfg();
    cfg.enabled = !cfg.enabled;
    if (cfg.enabled && !cfg.intervalMinutes) cfg.intervalMinutes = 180;
    __abSaveCfg(cfg); global.__abSchedule();
    await ctx.answerCbQuery(`Auto Backup ${cfg.enabled ? 'ON ✅' : 'OFF ❌'}`).catch(() => {});
    await __abRenderPanel(ctx);
});
bot.action(/^ab_iv_(\d+)$/, async (ctx) => {
    if (!ADMIN_ID_SET.has(String(ctx.from.id))) return;
    const cfg = __gbLoadAutoCfg();
    cfg.intervalMinutes = Number(ctx.match[1]);
    cfg.enabled = true;
    __abSaveCfg(cfg); global.__abSchedule();
    await ctx.answerCbQuery(`Interval: ${cfg.intervalMinutes} menit ✅`).catch(() => {});
    await __abRenderPanel(ctx);
});

// ==========================================================
// 🕌 SISTEM ADZAN OTOMATIS (dipindah dari modules/vpn.js)
// Notif adzan dipakai panel admin Gmail ("🕌 Adzan Otomatis") via
// global.__adzanBridge. Broadcast: channel notif + semua user Gmail.
// ==========================================================
const PRAYER_NAMES_ID = { Fajr: 'Subuh', Sunrise: 'Terbit', Dhuhr: 'Dzuhur', Asr: 'Ashar', Maghrib: 'Maghrib', Isha: 'Isya' };
const PRAYER_EMOJI = { Fajr: '🌅', Sunrise: '🌄', Dhuhr: '☀️', Asr: '🌤️', Maghrib: '🌇', Isha: '🌙' };
const ADZAN_CACHE_FILE = path.join(__dirname, 'data-adzan', 'adzan_schedule.json');

let adzanScheduleCache = { date: null, timings: null, hijri: null, city: ADZAN_CITY };
let lastNotifiedPrayer = {};

function __adzanNowStr() {
    return new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
function __adzanTodayStr() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

const __ADZAN_AGENT = new https.Agent({ rejectUnauthorized: false, keepAlive: true }); // ⚡ dipakai ulang (dulu: agent baru tiap request = TLS handshake berulang)
async function fetchAdzanSchedule() {
    try {
        const nowWib = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
        const dd = String(nowWib.getDate()).padStart(2, '0');
        const mm = String(nowWib.getMonth() + 1).padStart(2, '0');
        const yyyy = nowWib.getFullYear();
        const url = `${ADZAN_API_BASE}/timingsByCity/${dd}-${mm}-${yyyy}?city=${encodeURIComponent(ADZAN_CITY)}&country=${encodeURIComponent(ADZAN_COUNTRY)}&method=${ADZAN_METHOD}`;
        const response = await axios.get(url, { timeout: 10000, httpsAgent: __ADZAN_AGENT });
        const data = response.data;
        if (data.code === 200 && data.data) {
            const timings = data.data.timings;
            const hijri = data.data.date && data.data.date.hijri;
            const cleanTimings = {};
            for (const key in timings) cleanTimings[key] = String(timings[key]).split(' ')[0];
            adzanScheduleCache = { date: __adzanTodayStr(), timings: cleanTimings, hijri: hijri ? `${hijri.day} ${hijri.month.en} ${hijri.year} H` : null, city: ADZAN_CITY };
            try { fs.mkdirSync(path.dirname(ADZAN_CACHE_FILE), { recursive: true }); fs.writeFileSync(ADZAN_CACHE_FILE, JSON.stringify(adzanScheduleCache, null, 2)); } catch (e) {}
            console.log(`🕌 [ADZAN] Jadwal ${ADZAN_CITY} (WIB) dimuat: Subuh ${cleanTimings.Fajr} | Dzuhur ${cleanTimings.Dhuhr} | Ashar ${cleanTimings.Asr} | Maghrib ${cleanTimings.Maghrib} | Isya ${cleanTimings.Isha}`);
            return adzanScheduleCache;
        }
        console.warn('🕌 [ADZAN] Respons API Aladhan tidak valid (code:', data.code, ')');
        return null;
    } catch (e) {
        console.warn('🕌 [ADZAN] Gagal fetch jadwal Aladhan:', (e && e.message) || e);
        return null;
    }
}

function __adzanFormatAll() {
    if (!adzanScheduleCache || !adzanScheduleCache.timings) return 'Tidak tersedia';
    const t = adzanScheduleCache.timings;
    return `🌅 Subuh: <code>${t.Fajr || '-'}</code>\n☀️ Dzuhur: <code>${t.Dhuhr || '-'}</code>\n🌤️ Ashar: <code>${t.Asr || '-'}</code>\n🌇 Maghrib: <code>${t.Maghrib || '-'}</code>\n🌙 Isya: <code>${t.Isha || '-'}</code>`;
}

function __adzanBuildMessage(prayerKey, prayerTime) {
    const prayerName = PRAYER_NAMES_ID[prayerKey] || prayerKey;
    const emoji = PRAYER_EMOJI[prayerKey] || '🕌';
    return ` ${LINE_SHORT}
 ${emoji} <b>JADWAL ADZAN ${prayerName.toUpperCase()}</b>
 ${LINE_SHORT}
🕌 <b>Waktu Adzan ${prayerName}</b> telah tiba! ⏰
⏰ <b>Pukul:</b> <code>${prayerTime}</code> WIB
📅 <b>Tanggal:</b> ${__adzanTodayStr()} 📆
🌙 <b>Hijriyah:</b> ${adzanScheduleCache && adzanScheduleCache.hijri || '-'}
📍 <b>Kota:</b> ${ADZAN_CITY}
 ${LINE_SHORT}
🕌 <b>Jadwal Shalat Hari Ini:</b> 📋
 ${__adzanFormatAll()}
 ${LINE_SHORT}`;
}

async function broadcastAdzanToAllUsers(prayerKey, prayerTime) {
    try {
        const message = __adzanBuildMessage(prayerKey, prayerTime);
        const buttonName = `🕌 Adzan ${PRAYER_NAMES_ID[prayerKey] || prayerKey}`;
        // 1) Notif channel dulu (tidak tergantung daftar user)
        try { await sendChannelNotifWithBanner(message, 'notif_adzan', buttonName); } catch (eC) {}
        // 2) Semua user Gmail (database.db tabel users)
        const users = await __gbSqlAll('database.db', 'SELECT user_id FROM users');
        if (!users.length) { console.log('🕌 [ADZAN] Tidak ada user terdaftar - hanya notif channel yang dikirim.'); return; }
        let sent = 0, fail = 0, blocked = 0;
        const total = users.length;
        const sendToUser = async (targetId, attempt = 1) => {
            try {
                const result = await sendUserNotifWithBanner(targetId, message, 'notif_adzan', buttonName);
                if (result) return true;
                throw new Error('No result');
            } catch (e) {
                const retryAfter = e && e.response && e.response.parameters && e.response.parameters.retry_after;
                if (retryAfter && attempt <= 3) { await new Promise(r => setTimeout(r, (retryAfter * 1000) + 300)); return sendToUser(targetId, attempt + 1); }
                if (attempt === 1 && (e.message.includes('timeout') || e.message.includes('network'))) { await new Promise(r => setTimeout(r, 1000)); return sendToUser(targetId, attempt + 1); }
                if (String((e && e.response && e.response.description) || '').toLowerCase().includes('blocked') || (e && e.code === 403)) blocked++;
                return false;
            }
        };
        const CONCURRENCY = 30;
        let index = 0;
        async function worker() { while (index < total) { const ok = await sendToUser(users[index++].user_id); if (ok) sent++; else fail++; } }
        await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
        console.log(`🕌 Adzan broadcast selesai - Prayer: ${prayerKey}, Sent: ${sent}, Fail: ${fail}, Blocked: ${blocked}`);
    } catch (e) {
        console.error('❌ broadcastAdzanToAllUsers error:', (e && e.message) || e);
    }
}

function __adzanToMinutes(s) { const p = String(s || '').split(':'); return (parseInt(p[0], 10) * 60) + (parseInt(p[1] || '0', 10)); }

async function checkAdzanSchedule() {
    try {
        if (!global.__adzanEnabled || !global.__adzanEnabled()) return; // tombol Adzan ON/OFF di KONTROL BOT modul Gmail
        if (!adzanScheduleCache || !adzanScheduleCache.timings || adzanScheduleCache.date !== __adzanTodayStr()) await fetchAdzanSchedule();
        if (!adzanScheduleCache || !adzanScheduleCache.timings) return;
        const currentTime = __adzanNowStr(); // selalu WIB
        const today = __adzanTodayStr();
        const nowMin = __adzanToMinutes(currentTime);
        for (const key of ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) {
            const prayerTime = adzanScheduleCache.timings[key];
            if (!prayerTime) continue;
            // Pencocokan JENDELA (0-2 menit setelah waktu adzan) — anti bolong & anti spam
            const diff = nowMin - __adzanToMinutes(prayerTime);
            if (diff >= 0 && diff <= 2) {
                const notifKey = `${today}_${key}_${prayerTime}`;
                if (!lastNotifiedPrayer[notifKey]) { lastNotifiedPrayer[notifKey] = true; await broadcastAdzanToAllUsers(key, prayerTime); }
            }
        }
        for (const k in lastNotifiedPrayer) { if (!k.startsWith(today)) delete lastNotifiedPrayer[k]; }
    } catch (e) { console.warn('🕌 [ADZAN] checkAdzanSchedule error:', (e && e.message) || e); }
}
// ⏱️ [v9.86] interval cek adzan 30 dtk -> 60 dtk: jendela notif tetap tertangkap
//    (jendela 0-2 menit), tetapi DO tidak dibangunkan CPU 2x lebih sering —
//    hemat kuota DURASI Durable Objects free tier.
setInterval(checkAdzanSchedule, 60000).unref();
setTimeout(fetchAdzanSchedule, 10000);
setInterval(fetchAdzanSchedule, 6 * 60 * 60 * 1000).unref();

// Jembatan lintas-modul: panel admin ADZAN OTOMATIS (modules/gmail.js)
// mengatur & membaca sistem adzan utama lewat global ini.
global.__adzanBridge = {
    names: PRAYER_NAMES_ID,             // { Fajr: 'Subuh', ... }
    nowStr: __adzanNowStr,              // 'HH:MM' WIB
    broadcast: broadcastAdzanToAllUsers,
    fetch: fetchAdzanSchedule,
    cache: () => adzanScheduleCache
};

// ==========================================================
// 📩 MODUL GMAIL — satu-satunya modul bot utama (versi ringkas)
// ==========================================================
// ==========================================================
// 📩 MODUL GMAIL — satu-satunya modul bot utama (versi ringkas)
// ==========================================================
try { require('./modules/gmail')(CTX); } catch (eGmLoad) {
    console.error('⚠️ [GMAIL] Modul Gmail gagal dimuat (' + ((eGmLoad && eGmLoad.message) || eGmLoad) + ') — upload ulang modules/gmail.js + dependensinya (menugmail/notipgmail) dari ZIP terbaru.');
}

// ==========================================================
// 🌐 MODUL FREELANCE WEB — proses setoran/WD/user/lupa-pass WEB
//    GMAIL FREELANCE LANGSUNG DARI BOT (tombol fgw:* + /webpanel).
//    Bersatu dengan bot: admin tidak perlu buka panel web lagi.
//    Modul sendiri + aman gagal — web down TIDAK mengganggu bot.
// ==========================================================
try { require('./modules/freelanceweb')(CTX); } catch (eFwLoad) {
    console.error('⚠️ [FWEB] modules/freelanceweb.js gagal dimuat (bot tetap jalan normal):', (eFwLoad && eFwLoad.message) || eFwLoad);
}

// ==========================================================
// 🚀 /START & /MENU BOT UTAMA — LANGSUNG MENU GMAIL (tanpa HUB)
//   [FIX "respon ga muncul"] Dulu bot utama TIDAK PUNYA handler /start
//   (gmailStartHandler hanya didefinisikan modul Gmail, tidak pernah
//   dipasang) — bot Gmail diem total saat di-tes. Sekarang:
//     • /start -> langsung MENU GMAIL (deep link refXXX tetap didukung)
//     • /menu  -> idem
//   Terdaftar SETELAH modul Gmail dimuat agar global.showGmailMenu siap.
//
//   🛡️ [v9.86] DB-GUARD: bila DB gagal (kuota Durable Objects free tier
//   habis), /start TETAP DIBALAS dengan PEMBERITAHUAN SISTEM ala halaman
//   web toko (web selalu tampil + footer versi) — bukan diam total.
// ==========================================================
let __DBG = null;
try { __DBG = require('./db-guard'); } catch (eDbgMain) { __DBG = null; }
async function __mainDegradedReply(ctx, eDb, label) {
    try { if (eDb && __DBG) __DBG.noteError(eDb); } catch (e) {}
    const v = (typeof global.getBotVersion === 'function') ? String(global.getBotVersion()) : 'v9.86';
    try {
        if (__DBG) return await ctx.reply(__DBG.degradedNotice(label || 'BOT UTAMA GMAIL', v, 'https://tokopulsa.riswanxproject.workers.dev'), { parse_mode: 'HTML', disable_web_page_preview: true });
    } catch (e2) {}
    try { await ctx.reply('⚠️ Menu belum siap — database toko sedang sibuk. Coba lagi beberapa menit (pulih otomatis).'); } catch (e3) {}
}
bot.start(async (ctx) => {
    try {
        // ⚡ [TUNING] log per-klik dihapus (console.log di hot path = lambat di panel)
        return await __hubOpenGmailMenu(ctx);
    } catch (e) {
        console.error('❌ [START] Error:', (e && e.message) || e);
        return __mainDegradedReply(ctx, e, 'BOT UTAMA GMAIL');
    }
});
bot.command('menu', async (ctx) => {
    try { return await __hubOpenGmailMenu(ctx); }
    catch (e) {
        console.error('❌ [MENU] Error:', (e && e.message) || e);
        return __mainDegradedReply(ctx, e, 'BOT UTAMA GMAIL');
    }
});

// ==========================================================
// 🛡️ [FIX TOMBOL DIAM v1] FALLBACK CALLBACK TIDAK DIKENALI
//   Terdaftar SETELAH semua handler — hanya kena callback yang TIDAK
//   cocok dengan tombol/bot.action manapun. Ini menyembuhkan tombol DIAM
//   pada PESAN LAMA (dari versi bot sebelumnya yang format callback_data-nya
//   sudah berubah): dulu klik -> tidak ada reaksi sama sekali,
//   sekarang muncul alert jelas + saran membuka menu terbaru.
// ==========================================================
bot.on('callback_query', async (ctx) => {
    try { await ctx.answerCbQuery('⚠️ Tombol ini sudah tidak berfungsi (kemungkinan dari pesan lama). Buka menu terbaru: kirim /start atau klik 🏠 Menu Utama.', { show_alert: true }); }
    catch (e) { try { await ctx.answerCbQuery(); } catch (e2) {} }
});


// ==========================================================
// Panel ADMIN BOT UTAMA ('botutama_menu') terdaftar SEBELUM modul Gmail
// supaya klik tombolnya tidak mungkin ditelan middleware modul manapun.
// ==========================================================

// ==========================================================
// ⚙️ ERROR HANDLER GLOBAL (digabung dari kedua bot)
// ==========================================================
bot.catch((err, ctx) => {
    const errStr = String((err && err.message) || (err && err.description) || '').toLowerCase();
    if (errStr.includes("can't parse") || errStr.includes("message is not modified") || errStr.includes("message to edit not found") || errStr.includes("query is too old")) return;
    const __errMsg = (err && err.message) || String(err);
    console.error('❌ [MERGER] Global Bot Error:', __errMsg);
    // [MERGER FIX] simpan stack penuh ke file agar mudah dilaporkan/didebug (⚡ async + rotasi)
    __guardLog('bot-merger-errors.log', `[${new Date().toISOString()}] update=${(ctx && ctx.updateType) || '?'} cb=${((ctx && ctx.callbackQuery && ctx.callbackQuery.data) || '-')}\n${(err && err.stack) || __errMsg}\n\n`);
    if (ctx && ctx.callbackQuery) {
        ctx.answerCbQuery(`❌ Error: ${__errMsg.slice(0, 180)}`, { show_alert: true }).catch(() => {});
        const __errText = `${LINE_SEP}\n⚠️ <b>Terjadi kesalahan sistem.</b> 🚨\nSilakan coba lagi atau kembali ke menu utama. 🔄\n${LINE_SEP}`;
        const __errBtn = '🏠 Menu Utama';
        try {
            ctx.editMessageText(__errText, { parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: __errBtn, callback_data: "back_to_main" }]] } }).catch(() => {});
        } catch (e) {}
    }
    if (ctx && ctx.from) { try { global.userCallbackLock.delete(ctx.from.id); } catch (e) {} }
});

// ==========================================================
// 🚀 START BOT GABUNGAN
// ==========================================================
(async () => {
    try {
        console.log('🔄 Inisialisasi sistem banner (banners/)...');
        __BANNER_MOD.initBannerSystem({
            bot, baseDir: __dirname, adminIds, userState: (global.userState = global.userState || {}),
            dbGet: null, dbRun: null, logger: console,
            getNotifChannel: () => (ID_GRUP_NOTIF || ID_CHANNEL_WAJIB || ''),
            ensureBotUsername: async () => { try { const me = await bot.telegram.getMe(); global.botUsername = (me && me.username) || global.botUsername; global.botUrl = global.botUsername ? ('https://t.me/' + global.botUsername) : ''; return true; } catch (e) { return false; } },
            sendChannelNotif: async (message, extra = {}) => {
                try {
                    let target = String(ID_GRUP_NOTIF || '');
                    if (!target) return;
                    if (!target.startsWith('-') && !target.startsWith('@')) target = '@' + target;
                    await bot.telegram.sendMessage(target, message, { parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
                } catch (e) { console.warn('[NOTIF-CHANNEL] gagal kirim:', (e && e.message) || e); }
            },
            safeEdit, safeReply, makeKb, B, escapeHtml,
            LINE_SEP, LINE_SHORT, NAMA_STORE,
        });
        console.log('🔄 Inisialisasi modul GMAIL (database.db)...');
        if (typeof global.gmailInit === 'function') await global.gmailInit();
        // 🔥 [TUNING] PANASKAN CACHE BANNER di background saat start (dulu fitur
        //    ini ada tapi tidak pernah dipanggil -> klik pertama user yang
        //    menanggung generate banner). Staggered + background = start tetap cepat.
        try { Promise.resolve(__BANNER_MOD.warmupBannerCache()).catch(() => {}); } catch (eWarm) {}
        // ⏰ Auto Backup Global — jadwal dari auto-backup.json
        try { global.__abSchedule(); } catch (eAb) {}
        app.get('/', (req, res) => res.send('Bot Gmail + Bot Buyer is Running! 🤖'));
        const __mergerServer = app.listen(port, () => console.log(`🚀 Server berjalan di port: ${port} 🌐`));
        // Port bentrok (EADDRINUSE) tidak bikin bot crash — mode polling tidak butuh port.
        __mergerServer.on('error', (e) => {
            if (e && e.code === 'EADDRINUSE') {
                console.error(`⚠️ Port ${port} sedang dipakai proses lain (kemungkinan BOT LAMA masih jalan).`);
                console.error('   Bot ini TETAP berjalan (mode polling).');
                console.error('   Solusi: matikan bot lama (STOP server lama di panel / pm2 delete all) ATAU ubah nilai "PORT" di seting.json lalu nyalakan ulang.');
            } else {
                console.error('❌ Server error:', (e && e.message) || e);
            }
        });
        // [v2.5 FIX] Telegraf 4.16: launch() TIDAK PERNAH resolve saat polling sukses
        // (launch menunggu loop startPolling yang tak berujung), jadi kode penting
        // JANGAN ditaruh di .then(). Pola benar:
        //   1) __netLaunchMain() -> validasi token + launch anti-internet-mati
        //      (internet mati = tunggu & coba lagi; polling putus = nyala ulang)
        //   2) banner sukses + auto-start buyer dijalankan langsung setelah ini
        await __netLaunchMain();
        console.log('🤖 BOT GMAIL + BOT BUYER Berhasil Dijalankan! 📩');
        console.log('🛡️ Proteksi database korup AKTIF: database.db diperiksa otomatis saat start (file korup dikarantina, DB baru dibuat).');
        console.log(`✅ PID proses ini: ${process.pid} (pastikan TIDAK ada bot lain dengan token yang sama)`);
        console.log('🏠 /start & /menu = LANGSUNG MENU GMAIL (menu HUB dihapus — multi 2 bot) | Bot buyer: toko Gmail jalan otomatis bersama bot utama.');
        // 🎛️ Panel ON/OFF MENU — tampilkan status tiap modul saat start
        try {
            const __fs6 = global.fiturStatusAll();
            const __f6 = (v) => (v === false ? '❌ OFF' : '✅ ON');
            console.log(`🎛️ ON/OFF MENU -> GMAIL:${__f6(__fs6.gmail)} | Panel toggle: tombol "ON/OFF MENU" di Admin Bot Utama (khusus admin) | Status: fitur-status.json (realtime).`);
        } catch (eF6) {}
        // 🎨 status tema tampilan menu saat start
        try {
            const __tInfo = __TEMA_MOD.info();
            console.log(`🎨 [TEMA] Tema tampilan menu aktif: ${__tInfo.emoji} ${__tInfo.nama} (tersimpan di tema-menu.json, realtime tanpa restart).`);
            console.log('🎨 [TEMA] 5 tema tersedia: Klasik | Elegan ✦ | Minimalis | Rainbow Box | VIP Mewah ⚜️ — panel admin: tombol "🎨 Tema Menu" (Admin Bot Utama) atau /tema.');
        } catch (eTema6) {}
        // 🟦 CLOUDFLARE WORKERS: expose handler webhook (bot utama) + token + tick
        global.__MAIN_HANDLE = (update) => bot.handleUpdate(update);
        global.__CF_TOKENS_MAIN = BOT_TOKEN;
        global.__CF_TICK_MAIN = async () => {
            try { await checkAdzanSchedule(); } catch (e) {}
            try { if (typeof global.__abRunAuto === 'function') await global.__abRunAuto(); } catch (e) {}
            // 🔁 [v9.86] AUTO-RECOVERY: saat kuota DB menyala lagi (reset 07.00 WIB
            //    / upgrade Paid), skema buyer dibuat ulang & mode penuh hidup sendiri.
            try { if (globalThis.__BUYER_DB_DEGRADED && typeof globalThis.__BUYER_ENSURE_SCHEMA === 'function') globalThis.__BUYER_ENSURE_SCHEMA(); } catch (e) {}
            // 🛡️ [v9.86] bila modul buyer/ppob pernah gagal dimuat (latch lama), kick ulang
            try { if (typeof global.__BUYER_KICK === 'function') global.__BUYER_KICK(); } catch (e) {}
            try { if (typeof global.__PPOB_KICK === 'function') global.__PPOB_KICK(); } catch (e) {}
        };
        // 🤖 AUTO-START BOT BUYER (Toko Gmail) = bot KEDUA, token dari seting-buyer.js
        //   (wajib BEDA dari BOT_TOKEN bot utama — anti error 409 Conflict).
        try {
            const __buyerMod = require('./bot-buyer.js');
            if (__buyerMod && typeof __buyerMod.startBuyerBot === 'function') {
                Promise.resolve().then(() => __buyerMod.startBuyerBot()).catch((e) => {
                    try { globalThis.__BUYER_STAGE = 'runtime-error'; globalThis.__BUYER_BOOT_ERROR = String((e && e.message) || e).slice(0, 300); } catch (eR) {}
                    console.error('⚠️ [BUYER] Error runtime:', (e && e.message) || e);
                });
            }
        } catch (__buyerErr) {
            try { globalThis.__BUYER_STAGE = 'load-failed'; globalThis.__BUYER_BOOT_ERROR = String((__buyerErr && __buyerErr.message) || __buyerErr).slice(0, 300); } catch (eR) {}
            console.error('⚠️ [BUYER] bot-buyer.js gagal dimuat (bot utama tetap jalan):', (__buyerErr && __buyerErr.message) || __buyerErr);
            // 🛡️ [v9.86] ANTI-LATCH: retry require otomatis tiap 60 dtk (maks 15x) —
            //   saat penyebab gagal hilang (kuota reset), buyer menyala SENDIRI.
            // 🛡️ [v9.99 ANTI-LATCH-2] DULU: berhenti PERMANEN setelah 15x gagal —
            //   akibatnya buyer tetap mati berjam-jam walau kuota DB sudah reset
            //   00:00 UTC (kasus nyata 2026-12-11: boot 04.29 WIB gagal, retry
            //   habis 04.44, kuota pulih 07.00 → buyer tidak bangun lagi sampai
            //   deploy manual). KINI: setelah 15 percobaan cepat (60 dtk), lanjut
            //   mencoba tiap 10 menit SELAMANYA — buyer selalu bangun sendiri begitu
            //   DB pulih, tanpa deploy ulang.
            try {
                let __buyerRetryN = 0;
                let __buyerLastTryAt = 0;
                const __retryLoadBuyer = () => {
                    try { if (globalThis.__BUYER_STAGE === 'ready' || globalThis.__BUYER_STAGE === 'module-loaded') return; } catch (eS) {}
                    const __nowTry = Date.now();
                    // 15x cepat (60 dtk), setelah itu throttle 10 menit — TIDAK PERNAH berhenti.
                    if (++__buyerRetryN > 15 && (__nowTry - __buyerLastTryAt) < 10 * 60 * 1000) return;
                    __buyerLastTryAt = __nowTry;
                    const __delayMs = __buyerRetryN > 15 ? 10 * 60 * 1000 : 60000;
                    setTimeout(() => {
                        try {
                            console.log(`🔁 [v9.99][BUYER] retry require ke-${__buyerRetryN}...`);
                            const __m = require('./bot-buyer.js');
                            if (__m && typeof __m.startBuyerBot === 'function') {
                                Promise.resolve().then(() => __m.startBuyerBot()).catch((eR2) => { console.error('⚠️ [BUYER] Error runtime (retry):', (eR2 && eR2.message) || eR2); });
                            }
                            try { globalThis.__BUYER_STAGE = 'module-loaded'; globalThis.__BUYER_BOOT_ERROR = null; } catch (eS2) {}
                            console.log('✅ [v9.99][BUYER] retry require sukses — buyer menyala kembali.');
                        } catch (eRet) {
                            try { globalThis.__BUYER_STAGE = 'load-failed'; globalThis.__BUYER_BOOT_ERROR = String((eRet && eRet.message) || eRet).slice(0, 300); } catch (eS3) {}
                            __retryLoadBuyer();
                        }
                    }, __delayMs);
                };
                global.__BUYER_KICK = () => { try { if (globalThis.__BUYER_STAGE === 'load-failed') __retryLoadBuyer(); } catch (eK) {} };
                setTimeout(() => { try { __retryLoadBuyer(); } catch (eT) {} }, 60000);
            } catch (eHookBuyer) {}
        }
        // ⚡ AUTO-START BOT PPOB (OkeConnect H2H) = bot KETIGA 🟩 MERGE-3BOT,
        //   token dari seting-ppob.js (wajib BEDA dari bot utama & buyer).
        //   Modul PPOB lengkap dari BOT-DIGITAL BUYER: pulsa/kuota/masaaktif/
        //   PLN/game + deposit QRIS (Casaku bila diisi, fallback APIQris).
        try {
            const __ppobMod = require('./bot-ppob.js');
            if (__ppobMod && typeof __ppobMod.startPpobBot === 'function') {
                Promise.resolve().then(() => __ppobMod.startPpobBot()).catch((e) => {
                    try { globalThis.__PPOB_STAGE = 'runtime-error'; globalThis.__PPOB_BOOT_ERROR = String((e && e.message) || e).slice(0, 300); } catch (eR) {}
                    console.error('⚠️ [PPOB] Error runtime:', (e && e.message) || e);
                });
            }
        } catch (__ppobErr) {
            try { globalThis.__PPOB_STAGE = 'load-failed'; globalThis.__PPOB_BOOT_ERROR = String((__ppobErr && __ppobErr.message) || __ppobErr).slice(0, 300); } catch (eR) {}
            console.error('⚠️ [PPOB] bot-ppob.js gagal dimuat (bot utama tetap jalan):', (__ppobErr && __ppobErr.message) || __ppobErr);
            // 🛡️ [v9.86] ANTI-LATCH idem buyer: retry require tiap 60 dtk (maks 15x).
            // 🛡️ [v9.99 ANTI-LATCH-2] idem buyer: setelah 15x cepat lanjut tiap 10
            //   menit SELAMANYA (tidak menyerah permanen) — ppob bangun sendiri saat
            //   kuota DB reset, tanpa deploy ulang.
            try {
                let __ppobRetryN = 0;
                let __ppobLastTryAt = 0;
                const __retryLoadPpob = () => {
                    try { if (globalThis.__PPOB_STAGE === 'ready' || globalThis.__PPOB_STAGE === 'module-loaded' || globalThis.__PPOB_STAGE === 'init-failed') return; } catch (eS) {}
                    const __nowTry = Date.now();
                    if (++__ppobRetryN > 15 && (__nowTry - __ppobLastTryAt) < 10 * 60 * 1000) return;
                    __ppobLastTryAt = __nowTry;
                    const __delayMs = __ppobRetryN > 15 ? 10 * 60 * 1000 : 60000;
                    setTimeout(() => {
                        try {
                            console.log(`🔁 [v9.99][PPOB] retry require ke-${__ppobRetryN}...`);
                            const __m = require('./bot-ppob.js');
                            if (__m && typeof __m.startPpobBot === 'function') {
                                Promise.resolve().then(() => __m.startPpobBot()).catch((eR2) => { console.error('⚠️ [PPOB] Error runtime (retry):', (eR2 && eR2.message) || eR2); });
                            }
                            try { globalThis.__PPOB_STAGE = 'module-loaded'; globalThis.__PPOB_BOOT_ERROR = null; } catch (eS2) {}
                            console.log('✅ [v9.99][PPOB] retry require sukses — ppob menyala kembali.');
                        } catch (eRet) {
                            try { globalThis.__PPOB_STAGE = 'load-failed'; globalThis.__PPOB_BOOT_ERROR = String((eRet && eRet.message) || eRet).slice(0, 300); } catch (eS3) {}
                            __retryLoadPpob();
                        }
                    }, __delayMs);
                };
                global.__PPOB_KICK = () => { try { if (globalThis.__PPOB_STAGE === 'load-failed') __retryLoadPpob(); } catch (eK) {} };
                setTimeout(() => { try { __retryLoadPpob(); } catch (eT) {} }, 60000);
            } catch (eHookPpob) {}
        }
    } catch (error) {
        // [NET-GUARD] error NON-jaringan saat start (modul/DB dll) — ditampilkan jelas.
        // Error jaringan/internet TIDAK pernah sampai sini lagi (ditangani __netLaunchMain).
        const __emsg = (error && error.message) || String(error);
        __guardLog('bot-merger-errors.log', `[${new Date().toISOString()}] START GAGAL: ${__emsg}\n${(error && error.stack) || ''}\n\n`);
        if (__netIsAuthError(error)) { __netPrintTokenError(error, 'BOT UTAMA'); process.exit(1); }
        console.error('❌ Gagal inisialisasi start:', __emsg);
        console.error('   👉 Detail: bot-merger-errors.log — perbaiki lalu RESTART bot dari panel.');
        process.exit(1);
    }
})();

async function combinedShutdown(signal) {
    console.log(`\n🛑 [${signal}] Memulai shutdown Bot Gmail + Bot Buyer...`);
    try { if (typeof global.gmailGracefulShutdown === 'function') global.gmailGracefulShutdown(); } catch (e) {}
    try { bot.stop(signal); } catch (e) {}
    process.exit(0);
}
process.once('SIGINT', () => combinedShutdown('SIGINT'));
process.once('SIGTERM', () => combinedShutdown('SIGTERM'));