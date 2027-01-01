// ==========================================================
// 🚀 TOKOPULSA — LAUNCHER BOT PPOB (versi ramping)
// ----------------------------------------------------------
// 🟩 [UPDATE 2027-01-01] BOT GMAIL & BOT BUYER DIHAPUS (REQ-OWNER).
//   Sistem kini hanya menjalankan SATU bot Telegram:
//     • Bot PPOB (OkeConnect H2H) -> src/seting-ppob.js (bot-ppob.js)
//   Bot PPOB memuat sendiri seluruh sistem pendukungnya:
//     • Web toko TokoPulsa      : src/webkuota.js  (root "/" + /api/*)
//     • API aplikasi TokoPulsa  : src/apkapi.js    (/api/toko/*, /apk)
//     • Sinkron DB ke GitHub    : src/modules/githubsync.js (databaseglobal.json)
//     • Uptime bot              : src/modules/uptimebot.js
//   File bot gmail & buyer (modules/gmail.js, bot-buyer.js, dll.) sudah
//   DIHAPUS dari repo — token-nya tidak dipakai lagi.
// Jalankan lewat PANEL hosting (Pterodactyl dkk.): start command "npm start"
// atau "node app.js". Di Cloudflare Workers: boot lewat shims/runtime.js,
// webhook masuk ke /webhook/ppob (main/buyer tidak lagi dipasang).
// ==========================================================
process.env.UV_THREADPOOL_SIZE = 50;

const fs = require('fs');
const path = require('path');
const express = require('express');

// ==========================================================
// 🛡️ JARING PENGAMAN PROSES — bot tidak boleh mati/restart sendiri
//    karena error async liar (promise tanpa catch, dsb.).
// ==========================================================
process.on('unhandledRejection', (reason) => {
    const msg = (reason && reason.message) || String(reason);
    console.error('🛡️ [GUARD] unhandledRejection ditangkap (bot tetap jalan):', msg);
});
process.on('uncaughtException', (err) => {
    const msg = (err && err.message) || String(err);
    console.error('🛡️ [GUARD] uncaughtException ditangkap (bot tetap jalan):', msg);
});

// ── Config minimal (seting.json dipakai bot PPOB sbg fallback OKEC/WEB) ──
let vars = {};
try { vars = JSON.parse(fs.readFileSync(path.join(__dirname, 'seting.json'), 'utf8')); } catch (e) { vars = {}; }
const port = parseInt(process.env.SERVER_PORT, 10) || parseInt(process.env.PORT, 10) || vars.PORT || 50123;
const NAMA_STORE = vars.NAMA_STORE || 'TOKOPULSA';

// ==========================================================
// 🏷️ [SATU-VERSI + AUTO-NAIK] Sumber tunggal versi bot — dipakai
//   /health, tick FIX-VERSI-STUCK (worker-entry) & menu bot PPOB.
//   Naik +1 otomatis pada segmen angka terakhir setiap app.js
//   berubah (mtime). Tersimpan di versi-bot.json. Admin tetap bisa
//   menimpa manual via Panel Admin PPOB ("🏷️ Set Versi").
// ==========================================================
if (typeof global.botVersionMap === 'undefined' || !(global.botVersionMap instanceof Map)) {
    global.botVersionMap = new Map();
}
const DEFAULT_BOT_VERSION = 'v9.21';
const __VERSI_FILE = path.join(__dirname, 'versi-bot.json');
// Instance sewaan (env SEWA_INSTANCE / seting SEWA_SLAVE=1) hanya PEMBACA.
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
// Naikkan segmen angka TERAKHIR: v9.19 -> v9.20, v9.19.1 -> v9.19.2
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
// [BOOT VERSI] muat versi tersimpan & naikkan bila file app.js berubah.
(function __versiBoot() {
    const __stored = __versiRead();
    const __mtime = __appMtime();
    let __ver = __stored.version ? String(__stored.version) : DEFAULT_BOT_VERSION;
    // 🟩 FIX-VERSI-STUCK: versi dari bundle deploy SELALU MENANG atas storage.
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
// Versi bot siap-HTML (sudah di-escape) — dipakai teks menu modul mana pun.
global.getBotVersionHtml = function () {
    try {
        return String(global.getBotVersion()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    } catch (e) { return DEFAULT_BOT_VERSION; }
};

// ── Server status (panel hosting butuh port terbuka; Workers: shim express) ──
const app = express();
app.use(express.json());
app.get('/', (req, res) => res.send('Bot PPOB TokoPulsa is Running! 🤖'));
try {
    const __srv = app.listen(port, () => console.log(`🚀 Server berjalan di port: ${port} 🌐`));
    __srv.on('error', (e) => {
        if (e && e.code === 'EADDRINUSE') {
            console.error(`⚠️ Port ${port} sedang dipakai proses lain — bot tetap berjalan (mode polling).`);
        } else {
            console.error('❌ Server error:', (e && e.message) || e);
        }
    });
} catch (e) { console.warn('⚠️ Server status dilewati:', (e && e.message) || e); }

// ==========================================================
// 🚀 START BOT PPOB (OkeConnect H2H) — SATU-SATUNYA BOT
//   Token dari seting-ppob.js. Modul PPOB memuat sendiri:
//   webkuota (web toko) + apkapi (API APK) + githubsync (backup DB
//   ke GitHub) + uptimebot.
// ==========================================================
(async () => {
    console.log(`🤖 ${NAMA_STORE} — mode 1 BOT (PPOB saja; bot Gmail & Buyer sudah dihapus).`);
    console.log(`🏷️ Versi bot: ${global.getBotVersion()}`);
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
        console.error('⚠️ [PPOB] bot-ppob.js gagal dimuat:', (__ppobErr && __ppobErr.message) || __ppobErr);
        // 🛡️ ANTI-LATCH: setelah 15x cepat (60 dtk), lanjut tiap 10 menit
        //   SELAMANYA — bot PPOB selalu bangun sendiri begitu penyebab gagal
        //   hilang (kuota DB reset), tanpa deploy ulang.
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
                        console.log(`🔁 [PPOB] retry require ke-${__ppobRetryN}...`);
                        const __m = require('./bot-ppob.js');
                        if (__m && typeof __m.startPpobBot === 'function') {
                            Promise.resolve().then(() => __m.startPpobBot()).catch((eR2) => console.error('⚠️ [PPOB] Error runtime (retry):', (eR2 && eR2.message) || eR2));
                        }
                        try { globalThis.__PPOB_STAGE = 'module-loaded'; globalThis.__PPOB_BOOT_ERROR = null; } catch (eS2) {}
                        console.log('✅ [PPOB] retry require sukses — bot menyala kembali.');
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
})();

async function combinedShutdown(signal) {
    console.log(`\n🛑 [${signal}] Mematikan Bot PPOB TokoPulsa...`);
    process.exit(0);
}
process.once('SIGINT', () => combinedShutdown('SIGINT'));
process.once('SIGTERM', () => combinedShutdown('SIGTERM'));
