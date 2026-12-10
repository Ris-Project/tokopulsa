// ============================================================
// runtime.js — bootstrap bot di dalam Durable Object (CommonJS)
// ------------------------------------------------------------
// Urutan boot (sekali per DO, blockConcurrencyWhile):
//   1. Wrapper timer (setInterval(...).unref() dsb. agar tidak TypeError)
//   2. process.cwd/exit aman
//   3. fs VFS: seed file bundled + overlay dari DO storage
//   4. SQLite backend (DO storage sql) + seed schema/data pertama kali
//   5. Override config dari env (secrets/vars) bila ada
//   6. axios → adapter fetch
//   7. require src/app.js (bot utama + modul) → bot buyer & bot PPOB auto-start
// Hasil: global.__MAIN_HANDLE / __BUYER_HANDLE / __PPOB_HANDLE utk webhook
// ============================================================

let __BOOTED = false;
let __BOOTING = null;
let __BOOTED_STATE = null;

async function boot(state, env) {
  // 🟩 FIX-STALE-BACKEND (2026-12-03 v4.4): __BOOTED bertahan di isolate yang
  //   sama walau DO berganti generasi/state (deploy immediate-reset, wake
  //   setelah idle). Gejala aktual: "Cannot perform I/O on behalf of a
  //   different Durable Object (I/O type: ActorCacheInterface)" di /api/*,
  //   halaman web & tick — karena backend fs/sqlite masih menunjuk state
  //   generasi LAMA yang sudah mati. Kini: kalau state berganti, backend
  //   FS/SQLite di-re-bind ke state baru (closure membaca __STATE secara
  //   lazily → sehat sendiri tanpa perlu re-boot penuh / evict isolate).
  const __rebind = __BOOTED && __BOOTED_STATE !== state;
  if (__BOOTED && !__rebind) return;
  if (__BOOTING) return __BOOTING;
  // 🟩 FIX-STALE-BACKEND v2: rebind HARUS dijalankan SEBELUM guard __BOOTING
  //   (versi pertama salah letak — log muncul tapi rebind tak pernah
  //   tereksekusi karena early-return ke promise boot lama yang tak pernah
  //   null). Rebind di sini sinkron & murah: cukup tunjuk ulang backend
  //   fs/sqlite ke state baru — semua closure membaca __STATE secara lazily.
  if (__rebind) {
    try {
      require('./fs.js').__setBackend(state);
      require('./better-sqlite3.js').__setBackend(state, { __ensureSeeded: () => ensureSeeded(state) });
      __BOOTED_STATE = state;
      console.log('[runtime] FIX-STALE-BACKEND: backend fs/sqlite DI-RE-BIND ke state DO baru (tanpa re-boot penuh).');
      return;
    } catch (eRB) {
      console.warn('[runtime] FIX-STALE-BACKEND rebind gagal — lanjut full boot:', (eRB && eRB.message) || eRB);
    }
  }
  __BOOTING = state.blockConcurrencyWhile(async () => {
    // ---------- 0. flag ----------
    globalThis.__CF_WORKERS = true;
    globalThis.__CF_ENV = env || {};
    // Workers (entry ESM) tidak menyediakan __dirname/__filename — kode bot
    // asli memakai path.join(__dirname, 'seting.json') dll.
    try {
      if (typeof globalThis.__dirname === 'undefined') globalThis.__dirname = '/';
      if (typeof globalThis.__filename === 'undefined') globalThis.__filename = '/app.js';
    } catch (e) {}

    // ---------- 1. timer compat (.unref/.ref + clearInterval kompatibel) ----------
    if (!globalThis.__CF_TIMER_WRAPPED) {
      globalThis.__CF_TIMER_WRAPPED = true;
      const _setTimeout = globalThis.setTimeout.bind(globalThis);
      const _setInterval = globalThis.setInterval.bind(globalThis);
      const _clearTimeout = globalThis.clearTimeout.bind(globalThis);
      const _clearInterval = globalThis.clearInterval.bind(globalThis);
      const wrap = (id) => {
        if (typeof id === 'object' && id && '__cfTimer' in id) return id;
        const t = {
          __cfTimer: true,
          _id: id,
          unref() { return t; },
          ref() { return t; },
          hasRef() { return true; },
          refresh() { return t; },
          [Symbol.toPrimitive]() { return id; },
        };
        return t;
      };
      globalThis.setTimeout = (fn, ms, ...args) => wrap(_setTimeout(fn, ms, ...args));
      globalThis.setInterval = (fn, ms, ...args) => wrap(_setInterval(fn, ms, ...args));
      const unwrap = (t) => (t && typeof t === 'object' && t.__cfTimer ? t._id : t);
      globalThis.clearTimeout = (t) => _clearTimeout(unwrap(t));
      globalThis.clearInterval = (t) => _clearInterval(unwrap(t));
    }

    // ---------- 2. process compat ----------
    if (!globalThis.process.__cfPatched) {
      const proc = globalThis.process;
      proc.__cfPatched = true;
      if (!proc.cwd) proc.cwd = () => '/';
      proc.exit = (code) => {
        // di Workers tidak ada proses yang mati — hentikan handler saja;
        // Telegram akan mengulang update ini nanti
        const e = new Error('process.exit(' + code + ') dipanggil di Workers (diabaikan)');
        e.__cfExit = true;
        console.warn('[runtime] ' + e.message);
        throw e;
      };
      proc.memoryUsage = proc.memoryUsage || (() => ({ rss: 0, heapUsed: 0, heapTotal: 0 }));
    }

    // ---------- 3. fs VFS ----------
    const FS = require('./fs.js');
    FS.__setBackend(state);
    const bundled = require('./bundled-files.js');
    FS.__seedBundled(bundled);
    await FS.__preload();
    // 🟩 FIX-CONFIG-DEPLOY: seting.json dari deploy (repo GitHub) harus MENANG
    //   atas salinan lama di DO storage. __preload menimpa seluruh VFS dengan
    //   isi storage — jadi begitu seting.json pernah ditulis runtime (menu ⚙️
    //   Edit Setelan / backup / env override), perubahan config lewat GitHub
    //   TIDAK PERNAH efektif walau sudah di-commit & deploy (gejala: nama toko
    //   web tidak berubah walau seting.json di repo sudah diganti).
    //   Kini setiap boot, seting.json dipulihkan sesuai repo. Edit lewat menu
    //   bot tetap berlaku SELAMA runtime, tapi bisa tergantikan saat restart/
    //   deploy — perubahan permanen = edit file di repo GitHub.
    try {
      // seting.json: config repo harus menang; versi-bot.json: penanda versi
      // deploy (dipakai auto-heal FIX-DO-STALE) — keduanya BUKAN data user,
      // jadi aman dipulihkan tiap boot dari bundle deploy.
      // 🟩 [v9.85 FIX-CONFIG-DEPLOY-2] seting-buyer.js & seting-ppob.js ikut
      //   dipulihkan tiap boot. Dulu HANYA seting.json + versi-bot.json —
      //   akibatnya copy SALINAN LAMA di DO storage selalu menang untuk kedua
      //   file ini (fs.js.__preload() menimpa VFS dengan storage tiap boot).
      //   Kasus nyata: seting-ppob.js di commit pertama (11-30 22:20) masih
      //   BOT_TOKEN: "MASUKAN_TOKEN_BOT_PPOB" (placeholder) → storage DO
      //   membekukan salinan placeholder itu → walau repo sudah diisi token
      //   asli, /health selalu ppob:false ("Bot PPOB TIDAK dijalankan") dan
      //   selamanya begitu walau commit/deploy ulang berkali-kali.
      //   Paritas perilaku dengan seting.json: edit lewat menu bot berlaku
      //   selama runtime; perubahan permanen = edit file di repo GitHub.
      let __restored = [];
      for (const f of ['seting.json', 'versi-bot.json', 'seting-buyer.js', 'seting-ppob.js']) {
        if (bundled[f]) { FS.__vfs.set(f, Buffer.from(bundled[f], 'base64')); __restored.push(f); }
      }
      if (__restored.length) console.log('[runtime] ' + __restored.join(' & ') + ' dipulihkan dari deploy (repo menang atas storage).');
      // 🟩 FIX-VERSI-STUCK: ekspose versi deploy ke globalThis — app.js
      //   (__versiBoot) memakai ini sebagai sumber kebenaran versi, karena
      //   storage VFS bisa memuat versi basi & state modul bisa bertahan di
      //   isolate antar wake DO (gejala: /health menampilkan versi lama
      //   walau kode sudah baru).
      if (bundled['versi-bot.json']) {
        try {
          const __dv = (JSON.parse(Buffer.from(bundled['versi-bot.json'], 'base64').toString('utf8')) || {}).version;
          if (__dv) {
            globalThis.__DEPLOY_VERSI = String(__dv);
            console.log('[runtime] FIX-VERSI-STUCK: versi deploy = ' + __dv);
          }
        } catch (eDV) {}
      }
    } catch (e) { console.warn('[runtime] force-config seting.json skip:', (e && e.message) || e); }

    // 🟩 DIAG: pulihkan seting.json dari deploy TANPA reboot DO.
    //   Dipakai endpoint /wk-dbsync?reloadcfg=1 — berguna saat DO lama tidak
    //   sempat reboot (tidak pernah idle) tapi VFS-nya masih config lama.
    globalThis.__RUNTIME_RELOAD_CONFIG = function () {
      try {
        const b2 = require('./bundled-files.js');
        if (b2['seting.json']) {
          FS.__vfs.set('seting.json', Buffer.from(b2['seting.json'], 'base64'));
          return true;
        }
      } catch (e) { console.warn('[runtime] reload-config gagal:', (e && e.message) || e); }
      return false;
    };

    // ---------- 4. SQLite backend ----------
    const BS = require('./better-sqlite3.js');
    BS.__setBackend(state, { __ensureSeeded: () => ensureSeeded(state) });

    // ---------- 5. env override (secrets/vars opsional) ----------
    applyEnvOverrides(env);

    // ---------- 6. axios pakai fetch adapter ----------
    try {
      const axios = require('axios');
      axios.defaults.adapter = 'fetch';
    } catch (e) { console.warn('[runtime] axios fetch adapter gagal:', e.message); }

    // ---------- 7. boot bot ----------
    if (!__BOOTED) {
      const __t0 = Date.now();
      console.log('[runtime] Boot bot (Workers mode) — memuat app.js ...');
      require('../src/app.js');
      // 🟩 FREE-TIER FIX: jangan menunggu handle bot terlalu lama di dalam
      // blockConcurrencyWhile — setiap detik boot adalah durasi DO yang
      // di-billing (dan penumpukan boot lambat memicu error free tier
      // "Exceeded allowed duration"). Handle biasanya siap dalam 1-3 dtk;
      // cukup tunggu maksimal 6 dtk. Webhook yang datang lebih cepat dari
      // handle akan 503 stage:'handle' dan otomatis di-retry oleh worker.
      await waitForHandles(6000);
      console.log('[runtime] Bot siap (webhook mode) dalam ' + (Date.now() - __t0) + ' ms.');
    } else {
      console.log('[runtime] FIX-STALE-BACKEND: backend fs/sqlite ter-re-bind — bot & web pakai state baru (tanpa re-boot penuh).');
    }
    __BOOTED = true;
    __BOOTED_STATE = state;
    // 🟩 FIX-STALE-BACKEND v3: promise boot HARUS dinolkan — kalau tidak,
    //   guard `if (__BOOTING) return __BOOTING` di atas mengembalikan promise
    //   lama SELAMANYA (boot berikutnya di generasi/state baru tidak pernah
    //   jalan → backend fs/sqlite tak pernah re-bind → "different Durable
    //   Object"). Ini akar sesungguhnya dari seluruh kasus ini.
    __BOOTING = null;
  });
  return __BOOTING;
}

async function waitForHandles(maxMs = 6000) {
  const t0 = Date.now();
  for (;;) {
    // 🟩 MERGE-3BOT: handle PPOB opsional (bila token bot ke-3 masih
    //   placeholder, bot utama + buyer tetap dianggap siap).
    if (globalThis.__MAIN_HANDLE && globalThis.__BUYER_HANDLE) return;
    if (Date.now() - t0 > maxMs) {
      console.warn('[runtime] handle bot belum lengkap (main=' + !!globalThis.__MAIN_HANDLE + ' buyer=' + !!globalThis.__BUYER_HANDLE + ' ppob=' + !!globalThis.__PPOB_HANDLE + ') — lanjut (buyer/ppob mungkin belum set token).');
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---------- seed DO SQLite pertama kali ----------
let __SEED_DONE = false;
function ensureSeeded(state) {
  if (__SEED_DONE) return;
  const count = state.storage.sql.exec("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'").toArray()[0].c;
  if (count > 0) { __SEED_DONE = true; return; }
  console.log('[runtime] DO SQLite kosong — seed database.db dari dump awal ...');
  const dump = require('./db-dump.js');
  let n = 0;
  for (const stmt of dump) {
    try { state.storage.sql.exec(stmt); n++; }
    catch (e) {
      const msg = (e && e.message) || String(e);
      if (!/already exists/i.test(msg)) console.warn('[runtime] seed skip:', msg.slice(0, 120), '←', stmt.slice(0, 80));
      else n++;
    }
  }
  __SEED_DONE = true;
  console.log('[runtime] Seed selesai (' + n + ' statement).');
}

// ---------- config env override ----------
function applyEnvOverrides(env) {
  if (!env) return;
  const FS = require('./fs.js');
  // seting.json (bot utama)
  try {
    const cur = JSON.parse(FS.readFileSync('seting.json', 'utf8'));
    let changed = false;
    const map = {
      BOT_TOKEN: 'BOT_TOKEN', BOT_USERNAME: 'BOT_USERNAME', USER_ID: 'USER_ID',
      NAMA_STORE: 'NAMA_STORE', ID_GRUP_WAJIB: 'ID_GRUP_WAJIB',
      ID_CHANNEL_WAJIB: 'ID_CHANNEL_WAJIB', ID_GRUP_NOTIF: 'ID_GRUP_NOTIF',
      OKEC_MEMBER_ID: 'OKEC_MEMBER_ID', OKEC_PIN: 'OKEC_PIN',
      OKEC_PASSWORD: 'OKEC_PASSWORD', OKEC_H2H_URL: 'OKEC_H2H_URL',
      // 🟩 FIX-IP-GONTA-GANTI: relay IP statis utk H2H OkeConnect (Secrets/vars)
      OKEC_PROXY_URL: 'OKEC_PROXY_URL', OKEC_PROXY_KEY: 'OKEC_PROXY_KEY',
      OKEC_PROXY_HOSTS: 'OKEC_PROXY_HOSTS',
      GMAIL_ADMIN_ID: 'GMAIL_ADMIN_ID', GMAIL_CHANNEL_ID: 'GMAIL_CHANNEL_ID',
      // 🗄️ databaseglobal.json → GitHub (token sebaiknya via Secret, bukan file)
      GITHUB_DB_TOKEN: 'GITHUB_DB_TOKEN', GITHUB_DB_REPO: 'GITHUB_DB_REPO',
      GITHUB_DB_FILE: 'GITHUB_DB_FILE', GITHUB_DB_BRANCH: 'GITHUB_DB_BRANCH',
    };
    for (const [envKey, cfgKey] of Object.entries(map)) {
      if (env[envKey] !== undefined && env[envKey] !== '' && cur[cfgKey] !== env[envKey]) {
        cur[cfgKey] = env[envKey];
        changed = true;
      }
    }
    if (changed) FS.writeFileSync('seting.json', JSON.stringify(cur, null, 2));
  } catch (e) {}
  // seting-buyer (bot kedua) — patch nilai via env SEBELUM buyer di-require
  try {
    if (env.BUYER_BOT_TOKEN || env.BUYER_ADMIN_ID || env.APIQRIS_API_KEY || env.APIQRIS_PRIVATE_KEY || env.APIQRIS_MERCHANT_CODE) {
      const mod = require('../src/seting-buyer.js');
      if (env.BUYER_BOT_TOKEN) mod.BOT_TOKEN = env.BUYER_BOT_TOKEN;
      if (env.BUYER_ADMIN_ID) mod.ADMIN_ID = env.BUYER_ADMIN_ID;
      if (env.APIQRIS_API_KEY) mod.APIQRIS_API_KEY = env.APIQRIS_API_KEY;
      if (env.APIQRIS_PRIVATE_KEY) mod.APIQRIS_PRIVATE_KEY = env.APIQRIS_PRIVATE_KEY;
      if (env.APIQRIS_MERCHANT_CODE) mod.APIQRIS_MERCHANT_CODE = env.APIQRIS_MERCHANT_CODE;
    }
  } catch (e) {}
  // 🟩 MERGE-3BOT: seting-ppob (bot ketiga) — override via env/secret
  //   PPOB_BOT_TOKEN, PPOB_ADMIN_ID, PPOB_BOT_USERNAME, PPOB_CASAKU_LICENSE_KEY,
  //   PPOB_CASAKU_QRIS_ID, PPOB_APIQRIS_API_KEY, PPOB_APIQRIS_PRIVATE_KEY,
  //   PPOB_APIQRIS_MERCHANT_CODE. Dipatch SEBELUM bot-ppob.js di-require.
  try {
    const hasPpob = env.PPOB_BOT_TOKEN || env.PPOB_ADMIN_ID || env.PPOB_BOT_USERNAME ||
      env.PPOB_CASAKU_LICENSE_KEY || env.PPOB_CASAKU_QRIS_ID ||
      env.PPOB_APIQRIS_API_KEY || env.PPOB_APIQRIS_PRIVATE_KEY || env.PPOB_APIQRIS_MERCHANT_CODE;
    if (hasPpob) {
      const mod = require('../src/seting-ppob.js');
      if (env.PPOB_BOT_TOKEN) mod.BOT_TOKEN = env.PPOB_BOT_TOKEN;
      if (env.PPOB_ADMIN_ID) mod.ADMIN_ID = env.PPOB_ADMIN_ID;
      if (env.PPOB_BOT_USERNAME) mod.BOT_USERNAME = env.PPOB_BOT_USERNAME;
      if (env.PPOB_CASAKU_LICENSE_KEY) mod.CASAKU_LICENSE_KEY = env.PPOB_CASAKU_LICENSE_KEY;
      if (env.PPOB_CASAKU_QRIS_ID) mod.CASAKU_QRIS_ID = env.PPOB_CASAKU_QRIS_ID;
      if (env.PPOB_APIQRIS_API_KEY) mod.APIQRIS_API_KEY = env.PPOB_APIQRIS_API_KEY;
      if (env.PPOB_APIQRIS_PRIVATE_KEY) mod.APIQRIS_PRIVATE_KEY = env.PPOB_APIQRIS_PRIVATE_KEY;
      if (env.PPOB_APIQRIS_MERCHANT_CODE) mod.APIQRIS_MERCHANT_CODE = env.PPOB_APIQRIS_MERCHANT_CODE;
    }
  } catch (e) {}
}

module.exports = { boot };
