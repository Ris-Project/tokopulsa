// ============================================================
// SMOKE TEST — muat seluruh bot-ppob.js persis seperti runtime
// (stub telegraf/winston/axios/better-sqlite3 via NODE_PATH).
// Tujuan: pastikan ppob.js + websaldo.js + webkuota.js termuat
// tanpa error wiring (ReferenceError, deps salah, dll).
// Jalankan: NODE_PATH=/home/z/my-project/scripts/stubs/node_modules node smoke-ppob-load.js
// ============================================================
const path = require('path');

const REPO = '/home/z/my-project/work/bot/bot-gmail-buyer-main';
process.chdir(REPO);

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}

// Tangkap console untuk menampilkan log penting bot
const origLog = console.log.bind(console);
console.log = (...a) => { const s = a.join(' '); if (/PPOB|WEBKUOTA|WEB-SALDO|DB-|WORKERS|Gmail|Buyer/.test(s)) origLog('   [bot]', s); };
const origErr = console.error.bind(console);
console.error = (...a) => { const s = a.join(' '); origLog('   [bot-err]', s); };

(async () => {
    console.log('== Muat src/bot-ppob.js (semua handler + sub-modul) ==');
    let mod;
    try {
        mod = require(path.join(REPO, 'src', 'bot-ppob.js'));
        check('bot-ppob.js termuat tanpa error', true);
    } catch (e) {
        check('bot-ppob.js termuat tanpa error', false, (e && e.stack) || String(e));
        process.exit(1);
    }
    console.error = origErr; console.log = origLog;

    check('module.exports.startPpobBot ada', typeof mod.startPpobBot === 'function');

    console.log('== Global yang diekspos modul-modul ==');
    check('global.ppobInit (fungsi init DB PPOB)', typeof global.ppobInit === 'function');
    check('global.ppobShowMainMenu', typeof global.ppobShowMainMenu === 'function');
    check('global.ppobStartHandler', typeof global.ppobStartHandler === 'function');
    check('global.__WEB_SALDO_QUICK (🟩 baru — /websaldo)', typeof global.__WEB_SALDO_QUICK === 'function');
    check('global.__WEB_SALDO_MENU (🟩 baru)', typeof global.__WEB_SALDO_MENU === 'function');
    check('global.__WEB_SALDO_APPLY (🟩 baru)', typeof global.__WEB_SALDO_APPLY === 'function');
    check('global.__webkuotaSetStoreName', typeof global.__webkuotaSetStoreName === 'function');
    check('global.__GITHUBSYNC_PUSH', typeof global.__GITHUBSYNC_PUSH === 'function');
    check('global.__WEBKUOTA_FETCH (route toko web)', typeof global.__WEBKUOTA_FETCH === 'function');

    console.log('== Simulasi DB init PPOB + enskrip tabel saldo web ==');
    // Panggil ppobInit dengan sqlite3 asli dari node:sqlite? bot-ppob memakai
    // shim better-sqlite3 untuk data-db/database.db HANYA di Workers. Di
    // smoke test ini sqlite3 stub → ppobInit akan gagal membuka DB.
    // Cukup verifikasi WIRING: WEB_SALDO_APPLY menerima (ctx,id,mode,amount,via).
    check('tanda __WEB_SALDO_APPLY dapat dipanggil (fungsi)', global.__WEB_SALDO_APPLY.length >= 4);

    console.log(`\n===== SMOKE: ${pass} lolos, ${fail} gagal =====`);
    process.exit(fail ? 1 : 0);
})();
