// ==========================================================
// 📱 APKFILE — DOWNLOAD APK TOKOPULSA (web + bot Telegram)
// ==========================================================
// 🟩 REQ-APK (2026-12-03 v3.1): user bisa mengunduh APK aplikasi
// Android Tokopulsa langsung dari:
//   • WEB  : tombol "⬇️ Download APK" (tab Info & Bantuan) → GET /apk
//   • BOT  : tombol "📱 Download APK" di menu utama → bot kirim file APK
//
// Cara simpan APK — TIDAK di-bundle ke shims/bundled-files.js:
//   Bundle worker sudah ±3 MB; APK di-base64 (+33%) menambah ukuran script
//   worker (batas paket gratis Cloudflare 3 MB) & memperlambat tiap deploy.
//   Sebagai gantinya, file .apk disimpan di folder `apk/` di repo GitHub
//   (repo yang sama dengan sinkron database) dan diambil via GitHub
//   Contents API memakai GITHUB_DB_TOKEN/GITHUB_DB_REPO yang SAMA dengan
//   modules/githubsync.js (sudah terpasang di seting.json).
//
// Cara update APK ke versi baru (TANPA deploy ulang):
//   1. Commit file .apk baru ke folder `apk/` di repo (mis.
//      apk/tokopulsa-v2.0.0-1.apk).
//   2. Selesai — modul otomatis memilih file .apk dengan versi TERBARU
//      dari folder apk/ (cache 5 menit). Tidak perlu ubah kode apa pun.
//   (Alternatif: set "APK_REPO_PATH": "apk/nama-file.apk" di seting.json
//    untuk memaksa satu file tertentu.)
//
// Konfigurasi (src/seting.json — semua opsional kecuali GITHUB_DB_*):
//   APK_ENABLED   1 = aktif (default), 0 = matikan fitur download APK
//   APK_REPO_PATH paksa path APK (default: auto pilih .apk TERBARU di apk/)
//   GITHUB_DB_TOKEN / GITHUB_DB_REPO / GITHUB_DB_BRANCH — sama dengan
//   sinkron database (githubsync.js).
//
// Anti-loop deploy: modul ini HANYA membaca file (tidak pernah commit),
// jadi tidak ada interaksi dengan workflow deploy.
// ==========================================================

module.exports = function initApkFile(CTX) {
    // Singleton global: ppob.js (via static map bot-ppob.js) dan webkuota.js
    // memuat modul ini dari loader BERBEDA di Cloudflare Workers — globalThis
    // menjamin keduanya memakai instance + cache yang sama.
    if (globalThis.__APKFILE_MOD) return globalThis.__APKFILE_MOD;

    const TAG = '[APKFILE]';
    const GH_API = 'https://api.github.com';
    const APK_DIR = 'apk';                       // folder APK di repo GitHub
    const RESOLVE_TTL_MS = 5 * 60 * 1000;        // cache metadata APK 5 menit
    const BYTES_TTL_MS = 10 * 60 * 1000;         // cache bytes APK 10 menit

    // ---------- dependensi (CTX dulu, fallback global — pola githubsync.js) ----------
    const fs = (CTX && CTX.fs) || require('fs');
    const path = (CTX && CTX.path) || require('path');
    // Kandidat lokasi seting.json. CATATAN: di Workers VFS `__dirname` tidak
    // selalu tersedia (pola githubsync.js) — makanya deteksi bertingkat:
    // CTX (webkuota: src/) -> __dirname modul ini (Node: src/modules/) ->
    // process.cwd() (panel/VPS: root repo) -> kandidat polos via VFS shim.
    const __CFG_CANDIDATES = (() => {
        const list = [];
        try { if (CTX && CTX.__dirname) list.push(path.join(CTX.__dirname, 'seting.json'), path.join(CTX.__dirname, '..', 'seting.json')); } catch (e) {}
        try {
            let __self = '/';
            try { __self = __dirname; } catch (eDir) {}
            list.push(path.join(__self, '..', 'seting.json'), path.join(__self, 'seting.json'));
        } catch (e2) {}
        try { list.push(path.join(process.cwd(), 'src', 'seting.json'), path.join(process.cwd(), 'seting.json')); } catch (eCwd) {}
        list.push('seting.json', './seting.json', '/seting.json');
        return list;
    })();

    // Default statis (dipakai sebelum resolve GitHub pertama berhasil — supaya
    // tombol web tetap menampilkan versi/ukuran yang benar tanpa network call).
    const DEFAULT_APK = Object.freeze({
        path: 'apk/tokopulsa-v1.0.0-5.apk',
        name: 'tokopulsa-v1.0.0-5.apk',
        size: 758825,
    });

    function readCfg() {
        const def = {
            enabled: true, token: '', repo: '', branch: 'main',
            apkPath: '', namaStore: 'TOKOPULSA',
        };
        try {
            for (const p of __CFG_CANDIDATES) {
                try {
                    if (!fs.existsSync(p) || fs.statSync(p).size === 0) continue;
                    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
                    const enabled = (j.APK_ENABLED === 0 || j.APK_ENABLED === '0' || j.APK_ENABLED === false || String(j.APK_ENABLED).toLowerCase() === 'false') ? false : true;
                    return {
                        enabled,
                        token: String(j.GITHUB_DB_TOKEN || '').trim(),
                        repo: String(j.GITHUB_DB_REPO || '').trim().replace(/^\/+|\/+$/g, ''),
                        branch: String(j.GITHUB_DB_BRANCH || def.branch).trim() || def.branch,
                        apkPath: String(j.APK_REPO_PATH || '').trim().replace(/^\/+/, ''),
                        namaStore: String(j.NAMA_STORE || '').trim() || def.namaStore,
                    };
                } catch (eC) { /* kandidat berikutnya */ }
            }
        } catch (e) { /* pakai default */ }
        return def;
    }

    function ghHeaders(cfg) {
        return {
            'Authorization': 'Bearer ' + cfg.token,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bot-gmail-buyer-apk',
        };
    }

    // ---------- parse versi dari nama file ----------
    // "tokopulsa-v1.0.0-5.apk" -> [1, 0, 0, 5]; dibandingkan berurutan
    // sehingga file TERBARU otomatis terpilih dari folder apk/.
    function parseVer(name) {
        const m = String(name || '').match(/v(\d+)\.(\d+)\.(\d+)(?:[-_.](\d+))?/i);
        if (!m) return null;
        return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10), parseInt(m[4] || '0', 10)];
    }
    function versionLabel(name) {
        const v = parseVer(name);
        if (!v) return '';
        return 'v' + v[0] + '.' + v[1] + '.' + v[2] + (v[3] ? ' (build ' + v[3] + ')' : '');
    }
    function pickNewest(names) {
        let best = null, bestV = null;
        for (const n of (names || [])) {
            const v = parseVer(n);
            if (!v) continue;
            if (!bestV) { best = n; bestV = v; continue; }
            let newer = false;
            for (let i = 0; i < 4; i++) {
                if (v[i] > bestV[i]) { newer = true; break; }
                if (v[i] < bestV[i]) break;
            }
            if (newer) { best = n; bestV = v; }
        }
        return best;
    }

    // ---------- cache runtime ----------
    let __resolved = null;   // { at, info }
    let __bytes = null;      // { at, buf, info }
    let __lastError = '';

    function __okInfo(info) {
        return {
            available: true,
            name: info.name,
            version: versionLabel(info.name),
            size: info.size || 0,
            path: info.path,
        };
    }

    // Metadata cepat TANPA network — cache resolve kalau ada, kalau tidak
    // default statis (dipakai /api/config & tombol web).
    function quickInfo() {
        if (__resolved && Date.now() - __resolved.at < RESOLVE_TTL_MS) return __okInfo(__resolved.info);
        return Object.assign(__okInfo(DEFAULT_APK), { available: true });
    }

    // Resolve APK mana yang harus dilayani (network, cache 5 menit):
    //   1. APK_REPO_PATH di seting.json (kalau diisi — paksa file itu)
    //   2. daftar folder apk/ di repo -> pilih versi TERBARU
    //   3. default statis
    async function resolve(force) {
        if (!force && __resolved && Date.now() - __resolved.at < RESOLVE_TTL_MS) return __resolved.info;
        const cfg = readCfg();
        try {
            if (cfg.apkPath) {
                const info = { path: cfg.apkPath, name: path.basename(cfg.apkPath), size: 0 };
                __resolved = { at: Date.now(), info };
                return info;
            }
            if (!cfg.token || !cfg.repo) { __lastError = 'GITHUB_DB_TOKEN/REPO belum diisi (seting.json)'; return DEFAULT_APK; }
            const r = await fetch(GH_API + '/repos/' + cfg.repo + '/contents/' + APK_DIR + '?ref=' + encodeURIComponent(cfg.branch), { headers: ghHeaders(cfg) });
            if (!r.ok) { __lastError = 'GitHub HTTP ' + r.status; return DEFAULT_APK; }
            const list = await r.json();
            if (!Array.isArray(list)) { __lastError = 'respon folder apk/ bukan daftar'; return DEFAULT_APK; }
            const names = list.filter(e => e && e.type === 'file' && /\.apk$/i.test(e.name || '')).map(e => e.name);
            if (!names.length) { __lastError = 'folder apk/ kosong (belum ada file .apk)'; return DEFAULT_APK; }
            const newest = pickNewest(names) || names.sort().pop();
            const meta = list.find(e => e && e.name === newest) || {};
            const info = { path: APK_DIR + '/' + newest, name: newest, size: parseInt(meta.size, 10) || 0 };
            __resolved = { at: Date.now(), info };
            __lastError = '';
            return info;
        } catch (e) {
            __lastError = (e && e.message) || String(e);
            return DEFAULT_APK;
        }
    }

    // Ambil bytes APK (raw) — dipakai route web /apk & upload bot.
    async function fetchBytes() {
        if (__bytes && Date.now() - __bytes.at < BYTES_TTL_MS) {
            return { ok: true, buf: __bytes.buf, info: __bytes.info };
        }
        const cfg = readCfg();
        if (!cfg.enabled) return { ok: false, error: 'fitur APK dinonaktifkan (APK_ENABLED=0)' };
        if (!cfg.token || !cfg.repo) return { ok: false, error: 'GITHUB_DB_TOKEN / GITHUB_DB_REPO belum diisi di seting.json' };
        const info = await resolve();
        try {
            const segs = String(info.path).split('/').map(encodeURIComponent);
            const r = await fetch(GH_API + '/repos/' + cfg.repo + '/contents/' + segs.join('/') + '?ref=' + encodeURIComponent(cfg.branch), {
                headers: Object.assign(ghHeaders(cfg), { 'Accept': 'application/vnd.github.raw' }),
            });
            if (!r.ok) return { ok: false, error: 'GitHub HTTP ' + r.status + ' saat mengambil ' + info.name };
            const buf = Buffer.from(await r.arrayBuffer());
            if (!buf || !buf.length) return { ok: false, error: 'APK kosong / gagal terunduh' };
            __bytes = { at: Date.now(), buf, info: Object.assign({}, info, { size: buf.length }) };
            return { ok: true, buf, info: __bytes.info };
        } catch (e) {
            return { ok: false, error: (e && e.message) || String(e) };
        }
    }

    function fmtMb(bytes) {
        try { return (bytes / 1048576).toFixed(1).replace('.', ','); } catch (e) { return '?'; }
    }

    // Kirim APK ke chat Telegram (bot) — dengan cache file_id:
    //   kirim pertama = upload file APK, selanjutnya Telegram cukup di-resend
    //   via file_id (instan, hemat bandwidth worker).
    async function sendToChat(o) {
        const bot = o && o.bot;
        const chatId = o && o.chatId;
        if (!bot || !bot.telegram || !chatId) return { ok: false, error: 'bot/chatId tidak valid' };
        const dbGet = o.dbGet, dbRun = o.dbRun;
        const cfg = readCfg();
        const info = await resolve();
        const nm = cfg.namaStore || 'TOKOPULSA';
        const caption =
            '📱 <b>APLIKASI ' + String(nm).toUpperCase() + '</b>\n' +
            '━━━━━━━━━━━━━━━━━━\n' +
            '📦 <b>Versi:</b> ' + (versionLabel(info.name) || '-') + '\n' +
            '💾 <b>Ukuran:</b> ' + fmtMb(info.size || DEFAULT_APK.size) + ' MB\n' +
            '📂 <b>File:</b> <code>' + info.name + '</code>\n' +
            '━━━━━━━━━━━━━━━━━━\n' +
            '✅ Unduh & install di HP Android kamu.\n' +
            '⚠️ Bila diminta, aktifkan <i>"Install dari sumber tidak dikenal"</i> di pengaturan HP.';
        const keyS = 'apk_file_id::' + info.name;
        // 1) coba kirim ulang via file_id tersimpan (instan)
        let fid = '';
        try {
            if (dbGet) {
                const row = await dbGet('SELECT value FROM bot_settings WHERE key = ?', [keyS]);
                fid = row && row.value ? String(row.value) : '';
            }
        } catch (e) { fid = ''; }
        if (fid) {
            try {
                await bot.telegram.sendDocument(chatId, fid, { caption, parse_mode: 'HTML' });
                return { ok: true, via: 'file_id', name: info.name };
            } catch (e) { fid = ''; /* file_id invalid — lanjut upload ulang */ }
        }
        // 2) upload bytes APK
        const r = await fetchBytes();
        if (!r.ok || !r.buf) return { ok: false, error: r.error || 'APK gagal dimuat', name: info.name };
        const sent = await bot.telegram.sendDocument(chatId, { source: r.buf, filename: r.info.name }, { caption, parse_mode: 'HTML' });
        // 3) simpan file_id utk kirim berikutnya
        try {
            const newFid = sent && sent.document && sent.document.file_id;
            if (newFid && dbRun) await dbRun('INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))', [keyS, newFid]);
        } catch (e) { /* cache gagal — tidak fatal */ }
        return { ok: true, via: 'upload', name: r.info.name };
    }

    function _resetForTest() {
        __resolved = null; __bytes = null; __lastError = '';
    }

    const M = {
        versionLabel, parseVer, pickNewest,
        quickInfo, resolve, fetchBytes, sendToChat,
        _resetForTest,
        get lastError() { return __lastError; },
    };
    globalThis.__APKFILE_MOD = M;
    console.log(TAG, 'siap — APK ' + DEFAULT_APK.name + ' (' + fmtMb(DEFAULT_APK.size) + ' MB) dilayani dari folder apk/ repo GitHub');
    return M;
};
