// ==========================================================
// 🗄️ MODULE GITHUBSYNC — DATABASE GLOBAL KE REPO GITHUB
// 🟩 REQ-OWNER: seluruh data bot (Gmail + buyer + PPOB) & toko web
//    di-dump menjadi SATU file "databaseglobal.json" lalu di-commit
//    otomatis ke repo GitHub (default: Ris-Project/bot-gmail-buyer).
// ----------------------------------------------------------
// Cara kerja:
//   • Dump DB: di Workers memakai Database.__dumpSync() dari shim
//     better-sqlite3 (SELURUH tabel DO SQLite — tabel Gmail tanpa
//     prefix, tabel PPOB/web dengan prefix ppob_*). Di panel/VPS
//     fallback ke koneksi better-sqlite3 biasa.
//   • Push : GitHub Contents API (GET sha → PUT base64). File belum
//     ada → dibuat; sudah ada → di-update (1 commit per perubahan).
//   • Jadwal: tick cron per menit (Workers) / setInterval (panel),
//     default tiap 5 menit. Push HANYA bila isi DB benar-benar
//     berubah (digest SHA-256 dibandingkan dengan isi file di repo —
//     aman walau DO hibernate/ restart).
//   • Aman gagal: semua error ditangkap & dicatat; bot/web TIDAK
//     pernah terganggu oleh kegagalan sinkronisasi.
//   • Commit message memakai penanda [skip ci] supaya push sinkron
//     TIDAK memicu redeploy GitHub Actions (anti loop deploy).
//
// Konfigurasi (src/seting.json — token juga bisa via Secret):
//   GITHUB_DB_ENABLED           1 = aktif (default), 0 = mati
//   GITHUB_DB_TOKEN             PAT GitHub (Contents: Read & Write)
//                               — disarankan via Secret Workers
//                                 GITHUB_DB_TOKEN (di-override runtime.js)
//   GITHUB_DB_REPO              "owner/nama-repo"
//   GITHUB_DB_FILE              "databaseglobal.json" (default)
//   GITHUB_DB_BRANCH            "main" (default)
//   GITHUB_DB_INTERVAL_MINUTES  5 (default)
//   GITHUB_DB_SKIP_TABLES       tabel yang TIDAK ikut di-dump,
//                               default "web_sessions" (token login web
//                               tidak boleh tersebar) — isi kosong = dump semua
// ⚠️  KEAMANAN: file ini berisi DATA USER. Repo tujuan WAJIB PRIVATE.
// ==========================================================

module.exports = function initGithubSync(CTX) {
    const TAG = '[DB-GLOBAL]';

    // ---------- dependensi (CTX dulu, fallback global) ----------
    const fs = (CTX && CTX.fs) || require('fs');
    const path = (CTX && CTX.path) || require('path');
    const NAMA_STORE = (CTX && CTX.NAMA_STORE) || 'bot-gmail-buyer';

    // 🟩 FIX-1712: JANGAN pakai __dirname mentah — loader bundle Workers tidak
    //   menyediakannya → ReferenceError saat init → modul "gagal dimuat" diam-diam
    //   (tertelan try/catch bot-ppob) → sinkron tidak pernah jalan.
    //   Pola aman sama dengan webkuota.js: CTX.__dirname → globalThis → '/'.
    //   Candidate 'seting.json' polos tetap ketemu via toKey() di shim fs (VFS).
    const __dirname = CTX.__dirname || (typeof globalThis.__dirname !== 'undefined' ? globalThis.__dirname : '/');
    const CFG_CANDIDATES = [
        path.join(__dirname, '..', 'seting.json'),
        path.join(__dirname, '..', '..', 'seting.json'),
        'seting.json',
        './seting.json',
        '/seting.json',
    ];

    function readCfg() {
        const def = {
            enabled: false, token: '', repo: '', file: 'databaseglobal.json',
            branch: 'main', intervalMin: 5, skip: 'web_sessions',
        };
        for (const p of CFG_CANDIDATES) {
            try {
                if (!fs.existsSync(p) || fs.statSync(p).size === 0) continue;
                const j = JSON.parse(fs.readFileSync(p, 'utf8'));
                const enabled = (j.GITHUB_DB_ENABLED === 1 || j.GITHUB_DB_ENABLED === '1' || j.GITHUB_DB_ENABLED === true || String(j.GITHUB_DB_ENABLED).toLowerCase() === 'true');
                return {
                    enabled,
                    token: String(j.GITHUB_DB_TOKEN || '').trim(),
                    repo: String(j.GITHUB_DB_REPO || '').trim().replace(/^\/+|\/+$/g, ''),
                    file: String(j.GITHUB_DB_FILE || def.file).trim().replace(/^\/+/, '') || def.file,
                    branch: String(j.GITHUB_DB_BRANCH || def.branch).trim() || def.branch,
                    intervalMin: Math.max(1, parseInt(j.GITHUB_DB_INTERVAL_MINUTES, 10) || def.intervalMin),
                    skip: String(j.GITHUB_DB_SKIP_TABLES === undefined ? def.skip : j.GITHUB_DB_SKIP_TABLES).trim(),
                };
            } catch (e) { /* coba kandidat berikutnya */ }
        }
        return def;
    }

    // ---------- dump seluruh database ----------
    function toB64(buf) {
        try { return Buffer.from(new Uint8Array(buf)).toString('base64'); } catch (e) { return String(buf); }
    }
    // replacer JSON: BLOB (ArrayBuffer/TypedArray) → {__blob: base64},
    // BigInt → string (anti JSON.stringify crash)
    function jsonReplacer(k, v) {
        if (typeof v === 'bigint') return v.toString();
        if (v instanceof ArrayBuffer) return { __blob: toB64(v) };
        if (ArrayBuffer.isView(v)) return { __blob: toB64(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)) };
        return v;
    }

    function dumpDatabase() {
        const Db = require('better-sqlite3');
        if (typeof Db.__dumpSync === 'function') return Db.__dumpSync(); // Workers (shim DO SQLite)
        // fallback panel/VPS: koneksi better-sqlite3 asli
        const db = new Db('database.db', { readonly: true });
        try {
            const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
            const tables = {};
            for (const r of names) {
                const n = r && (r.name || r.NAME);
                if (!n) continue;
                try { tables[n] = db.prepare(`SELECT * FROM "${String(n).replace(/"/g, '""')}"`).all(); } catch (e) { tables[n] = []; }
            }
            return { format: 'bot-gmail-buyer-workers-db-dump', version: 1, exported_at: new Date().toISOString(), tables };
        } finally { try { db.close(); } catch (e) {} }
    }

    function buildPayload(cfg) {
        const dump = dumpDatabase();
        const skipList = String(cfg.skip || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
        const tables = {};
        const stats = {};
        for (const [name, rows] of Object.entries(dump.tables || {})) {
            if (skipList.indexOf(String(name).toLowerCase()) !== -1) continue;
            tables[name] = rows;
            stats[name] = Array.isArray(rows) ? rows.length : 0;
        }
        return {
            format: 'bot-gmail-buyer-databaseglobal',
            version: 1,
            exported_at: new Date().toISOString(),
            store: String(NAMA_STORE || ''),
            source: 'sinkron-otomatis (bot Gmail + buyer + PPOB + web)',
            tables_count: Object.keys(tables).length,
            rows_total: Object.values(stats).reduce((a, b) => a + b, 0),
            stats,
            tables,
        };
    }

    // ---------- GitHub Contents API ----------
    const GH_API = 'https://api.github.com';
    function ghHeaders(cfg) {
        return {
            'Authorization': 'Bearer ' + cfg.token,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bot-gmail-buyer-sync',
            'Content-Type': 'application/json',
        };
    }
    function ghFileUrl(cfg) {
        const segs = String(cfg.file).split('/').map(encodeURIComponent);
        return `${GH_API}/repos/${encodeURIComponent(cfg.repo).replace('%2F', '/')}/contents/${segs.join('/')}?ref=${encodeURIComponent(cfg.branch)}`;
    }

    async function sha256Hex(str) {
        const data = new (globalThis.TextEncoder || TextEncoder)().encode(str);
        const dig = await (globalThis.crypto || crypto).subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(dig)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    // ---------- sinkronisasi utama ----------
    let __busy = false;
    async function syncNow(reason) {
        if (__busy) return { ok: false, skipped: 'busy' };
        __busy = true;
        try {
            const cfg = readCfg();
            if (!cfg.enabled) return { ok: false, skipped: 'disabled' };
            if (!cfg.token) return { ok: false, skipped: 'token-kosong' };
            if (!cfg.repo || !/^[^\/]+\/[^\/]+$/.test(cfg.repo)) return { ok: false, skipped: 'repo-tidak-valid' };

            // 1) dump + serialize
            const payload = buildPayload(cfg);
            const body = JSON.stringify(payload, jsonReplacer);
            if (body.length > 90 * 1024 * 1024) throw new Error('Dump terlalu besar utk GitHub Contents API (' + Math.round(body.length / 1048576) + ' MB)');
            // digest dibandingkan HANYA dari isi tabel (bukan meta seperti
            // exported_at yang selalu berubah) — anti push tiap tick tanpa perubahan
            const digest = await sha256Hex(JSON.stringify({ tables: payload.tables }, jsonReplacer));

            // 2) cek isi file di repo (sekalian ambil sha untuk update)
            let sha = null, remoteDigest = null;
            const getRes = await fetch(ghFileUrl(cfg), { headers: ghHeaders(cfg) });
            if (getRes.status === 200) {
                const j = await getRes.json();
                sha = j && j.sha;
                try {
                    const remoteParsed = JSON.parse(Buffer.from(String((j.content || '').replace(/\n/g, '')), 'base64').toString('utf8'));
                    remoteDigest = await sha256Hex(JSON.stringify({ tables: remoteParsed.tables || {} }, jsonReplacer));
                } catch (e) { remoteDigest = null; }
            } else if (getRes.status !== 404) {
                // 404 = file baru ATAU repo private tanpa akses — ditangani saat PUT
                const t = await getRes.text().catch(() => '');
                throw new Error('GitHub GET ' + getRes.status + ': ' + (t.slice(0, 180) || 'gagal memeriksa file'));
            }

            // 3) sama persis? tidak perlu push
            if (sha && remoteDigest && remoteDigest === digest) {
                return { ok: true, pushed: false, unchanged: true, size: body.length, rows: payload.rows_total };
            }

            // 4) PUT (buat / update file) — [skip ci] anti redeploy loop
            const putBody = {
                message: `🗄️ databaseglobal.json — sinkron otomatis bot & web (${reason || 'periodik'}) [skip ci]`,
                content: Buffer.from(body, 'utf8').toString('base64'),
                branch: cfg.branch,
            };
            if (sha) putBody.sha = sha;
            let putRes = await fetch(ghFileUrl(cfg), { method: 'PUT', headers: ghHeaders(cfg), body: JSON.stringify(putBody) });
            // 409/422 sha konflik (file diubah pihak lain sejak GET) → retry dgn sha baru.
            // 🟩 [v9.83] 1x retry ternyata masih kurang: dua push (bot & web) bisa
            //   saling mengalahkan berturut-turut (kasus nyata: PUT 409 tercatat di
            //   /wk-dbsync). Kini sampai 3x retry + jeda 1 dtk antar percobaan.
            for (let __att = 0; __att < 3 && (putRes.status === 409 || putRes.status === 422); __att++) {
                await new Promise((r) => setTimeout(r, 1000 * (__att + 1)));
                const g2 = await fetch(ghFileUrl(cfg), { headers: ghHeaders(cfg) });
                if (g2.status !== 200) break;
                const j2 = await g2.json();
                putBody.sha = j2 && j2.sha;
                putRes = await fetch(ghFileUrl(cfg), { method: 'PUT', headers: ghHeaders(cfg), body: JSON.stringify(putBody) });
            }
            const putText = await putRes.text().catch(() => '');
            if (putRes.status !== 200 && putRes.status !== 201) {
                const hints = {
                    401: 'token invalid/kadaluarsa',
                    403: 'token tidak punya izin Contents Read & Write / terkena rate limit',
                    404: 'repo tidak ditemukan (cek GITHUB_DB_REPO; repo private butuh PAT dengan akses repo tsb)',
                    422: 'branch tidak ada / payload ditolak GitHub',
                };
                throw new Error('GitHub PUT ' + putRes.status + ': ' + (putText.slice(0, 200) || hints[putRes.status] || 'gagal push'));
            }
            console.log(TAG, `databaseglobal.json ter-push ke ${cfg.repo}@${cfg.branch} (${(body.length / 1024).toFixed(1)} KB, ${payload.rows_total} baris, ${payload.tables_count} tabel, alasan: ${reason || 'periodik'})`);
            return { ok: true, pushed: true, size: body.length, rows: payload.rows_total, tables: payload.tables_count, commit: (function () { try { return JSON.parse(putText).commit.sha; } catch (e) { return null; } })() };
        } finally { __busy = false; }
    }

    // ---------- jadwal: tick per menit (Workers) / interval (panel) ----------
    let lastRunAt = 0;
    // 🟩 DIAG: status terakhir — dibaca endpoint /wk-dbsync (tanpa data rahasia)
    const __state = { lastTickAt: 0, lastRunAt: 0, lastSkip: '', lastError: '', lastPushAt: 0, lastPushResult: '' };
    // log penyebab skip (throttle: hanya saat ganti alasan / max 1x per 10 menit)
    let lastSkip = { reason: '', at: 0 };
    function logSkip(reason) {
        __state.lastSkip = reason;
        const now = Date.now();
        if (reason === lastSkip.reason && (now - lastSkip.at) < 10 * 60 * 1000) return;
        lastSkip = { reason, at: now };
        console.log(TAG, 'sinkron skip:', reason);
    }
    async function tick() {
        try {
            __state.lastTickAt = Date.now();
            const cfg = readCfg();
            if (!cfg.enabled) return logSkip('GITHUB_DB_ENABLED != 1 (aktifkan di seting.json yang ter-deploy)');
            const now = Date.now();
            if (lastRunAt && (now - lastRunAt) < cfg.intervalMin * 60 * 1000) return;
            lastRunAt = now;
            __state.lastRunAt = now;
            try {
                const r = await syncNow('periodik');
                if (r && r.skipped) {
                    const __skipHints = {
                        'token-kosong': 'GITHUB_DB_TOKEN kosong — isi PAT di seting.json (repo GitHub) atau Secret Cloudflare GITHUB_DB_TOKEN',
                        'repo-tidak-valid': 'GITHUB_DB_REPO harus format owner/nama-repo',
                    };
                    logSkip(r.skipped + (__skipHints[r.skipped] ? ' — ' + __skipHints[r.skipped] : ''));
                } else if (r && r.ok) {
                    __state.lastSkip = '';
                    __state.lastError = '';
                }
            }
            catch (e) {
                __state.lastError = String((e && e.message) || e).slice(0, 300);
                console.error(TAG, 'sinkron gagal:', (e && e.message) || e);
            }
        } catch (e) { console.error(TAG, 'tick error:', (e && e.message) || e); }
    }
    globalThis.__CF_TICK_GITHUBSYNC = tick;
    // 🟩 DIAG: PUSH dibungkus — catat hasil terakhir untuk endpoint /wk-dbsync
    globalThis.__GITHUBSYNC_PUSH = function (reason) {
        __state.lastPushAt = Date.now();
        return Promise.resolve(syncNow(reason)).then(function (r) {
            __state.lastPushResult = (r && r.ok)
                ? (r.pushed ? ('pushed (' + (r.rows || '?') + ' baris, ' + ((r.size || 0) / 1024).toFixed(1) + ' KB)') : (r.unchanged ? 'unchanged' : 'ok'))
                : ('skip: ' + ((r && r.skipped) || '?'));
            return r;
        }, function (e) {
            __state.lastPushResult = 'error: ' + String((e && e.message) || e).slice(0, 300);
            __state.lastError = __state.lastPushResult;
            throw e;
        });
    };
    // 🟩 DIAG: status modul (config tersanitasi + state) — tanpa data rahasia
    globalThis.__GITHUBSYNC_STATUS = function () {
        let cfg;
        try {
            const c = readCfg();
            cfg = { enabled: !!c.enabled, tokenSet: !!c.token, repo: c.repo || '', branch: c.branch || '', file: c.file || '', intervalMin: c.intervalMin || 0, skipTables: c.skip || '' };
        } catch (e) { cfg = { error: String((e && e.message) || e) }; }
        return { loaded: true, cfg: cfg, state: __state };
    };
    if (typeof globalThis.__CF_WORKERS === 'undefined' || !globalThis.__CF_WORKERS) {
        // Panel/VPS: interval sendiri (Workers memakai cron per menit DO)
        const __iv = setInterval(() => { Promise.resolve(tick()).catch(() => {}); }, 60 * 1000);
        if (__iv && typeof __iv.unref === 'function') __iv.unref();
    }
    console.log(TAG, 'modul siap — tick dipasang (dump databaseglobal.json → repo GitHub bila GITHUB_DB_ENABLED=1).');
    // 📋 status config saat boot (token TIDAK dicetak — hanya ADA/KOSONG)
    try {
        const __c0 = readCfg();
        console.log(TAG, `status: enabled=${__c0.enabled} | token=${__c0.token ? 'ADA' : 'KOSONG'} | repo=${__c0.repo || '(kosong)'} | branch=${__c0.branch} | interval=${__c0.intervalMin}m | skip-tabel=${__c0.skip || '(tidak ada)'}`);
        if (__c0.enabled && !__c0.token) console.warn(TAG, '⚠️ Sinkron AKTIF tapi TOKEN kosong — isi GITHUB_DB_TOKEN (PAT) di seting.json repo ATAU Cloudflare Secret GITHUB_DB_TOKEN, lalu deploy ulang.');
    } catch (e) {}

    // ⚙️ hook pengujian
    globalThis.__GITHUBSYNC_TEST = { readCfg, buildPayload, syncNow, tick, dumpDatabase };
    return { syncNow, tick };
};
