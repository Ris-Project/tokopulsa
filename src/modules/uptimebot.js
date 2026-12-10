// ==========================================================
// ⏱️ MODULE UPTIMEBOT — UPTIME BOT + PERSIST "uptime.json" KE GITHUB
// 🟩 REQ-OWNER (2026-12-06): "add tampilkan uptime bot, agar tahan
//    restart simpan di github uptime.json"
// ----------------------------------------------------------
// Apa yang dilakukan modul ini:
//   1. Menghitung UPTIME bot (total + sesi ini) — tampil di menu utama
//      PPOB, panel admin, /health, dan perintah /uptime.
//   2. TOTAL uptime TIDAK di-reset saat bot restart/deploy:
//      • checkpoint tiap menit ditulis ke DB (bot_settings → 'uptime_json_cache')
//      • tiap 5 menit (default) di-COMMIT ke repo GitHub sebagai "uptime.json"
//        lewat GitHub Contents API (commit ber-[skip ci] — tidak memicu redeploy)
//      • saat boot: muat dari DB cache → kalau kosong (DO storage baru) ambil
//        dari GitHub uptime.json → uptime lama lanjut, bukan mulai dari 0.
//
// Konfigurasi (src/seting.json — dipakai ulang dari sinkron databaseglobal):
//   GITHUB_DB_TOKEN              PAT GitHub (Contents: Read & Write)
//   GITHUB_DB_REPO               "Ris-Project/bot-gmail-buyer"
//   GITHUB_DB_BRANCH             "main" (default)
//   GITHUB_DB_ENABLED            1 = aktif (uptime ikut switch ini)
//   GITHUB_UPTIME_FILE           "uptime.json" (default)
//   GITHUB_UPTIME_INTERVAL_MINUTES  5 (default, min 1)
//
// Keamanan: semua error ditangkap — kegagalan uptime TIDAK PERNAH
// mengganggu bot (pola sama dengan modules/githubsync.js).
// ==========================================================

module.exports = function initUptimeBot(CTX) {
    const TAG = '[UPTIME]';

    // ---------- dependensi (CTX dulu, fallback global) ----------
    const fs = (CTX && CTX.fs) || require('fs');
    const path = (CTX && CTX.path) || require('path');

    const __dirname = CTX.__dirname || (typeof globalThis.__dirname !== 'undefined' ? globalThis.__dirname : '/');
    const CFG_CANDIDATES = [
        path.join(__dirname, '..', 'seting.json'),
        path.join(__dirname, '..', '..', 'seting.json'),
        'seting.json',
        './seting.json',
        '/seting.json',
    ];

    // ---------- waktu boot SESI (isolate) ini ----------
    const BOOT_TS = Date.now();

    // ---------- state global (anti dobel-init bila modul di-require 2x) ----------
    if (globalThis.__UPTIME_STATE && globalThis.__UPTIME_STATE.loaded) {
        return globalThis.__UPTIME_STATE.api;
    }
    const ST = globalThis.__UPTIME_STATE = {
        loaded: true,
        bootTs: BOOT_TS,
        totalBase: 0,        // detik uptime yang sudah terakumulasi sebelum sesi ini
        firstSeen: null,     // ISO — kapan pertama kali bot online (dari uptime.json)
        dbLoaded: false,     // checkpoint DB sudah dimuat?
        ghLoaded: false,     // uptime.json GitHub sudah dimuat? (fallback)
        lastCacheWrite: 0,
        lastPushAt: 0,
        lastPushResult: '',
        lastError: '',
        dbGet: null, dbRun: null,
    };

    // ---------- config ----------
    function readCfg() {
        const def = {
            enabled: false, token: '', repo: '', branch: 'main',
            file: 'uptime.json', intervalMin: 5,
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
                    branch: String(j.GITHUB_DB_BRANCH || 'main').trim() || 'main',
                    file: String(j.GITHUB_UPTIME_FILE || 'uptime.json').trim().replace(/^\/+/, '') || 'uptime.json',
                    intervalMin: Math.max(1, parseInt(j.GITHUB_UPTIME_INTERVAL_MINUTES, 10) || 5),
                };
            } catch (e) { /* coba kandidat berikutnya */ }
        }
        return def;
    }

    // ---------- GitHub Contents API ----------
    const GH_API = 'https://api.github.com';
    function ghHeaders(cfg) {
        return {
            'Authorization': 'Bearer ' + cfg.token,
            'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'bot-gmail-buyer-uptime',
            'Content-Type': 'application/json',
        };
    }
    function ghFileUrl(cfg) {
        const segs = String(cfg.file).split('/').map(encodeURIComponent);
        return `${GH_API}/repos/${encodeURIComponent(cfg.repo).replace('%2F', '/')}/contents/${segs.join('/')}?ref=${encodeURIComponent(cfg.branch)}`;
    }

    // ---------- hitung uptime ----------
    function sessionSeconds() { return Math.max(0, Math.floor((Date.now() - ST.bootTs) / 1000)); }
    function totalSeconds() { return Math.max(0, Math.floor(ST.totalBase + sessionSeconds())); }

    function fmtDur(sec) {
        sec = Math.max(0, Math.floor(sec));
        const d = Math.floor(sec / 86400);
        const h = Math.floor((sec % 86400) / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        let t = '';
        if (d > 0) t += `${d} hari `;
        if (h > 0 || d > 0) t += `${h} jam `;
        if (m > 0 || h > 0 || d > 0) t += `${m} menit `;
        return (t + `${s} detik`).trim();
    }

    // ---------- DB checkpoint (dipasang dari ppobInit setelah DB siap) ----------
    globalThis.__UPTIME_SETDB = function (dbGet, dbRun) {
        try { ST.dbGet = dbGet; ST.dbRun = dbRun; } catch (e) {}
    };

    async function loadFromDb() {
        try {
            if (!ST.dbGet) return false;
            // 🟩 v9.82b: hard timeout 3 dtk — DB macet TIDAK BOLEH menahan boot
            const row = await Promise.race([
                Promise.resolve(ST.dbGet(`SELECT value FROM bot_settings WHERE key = 'uptime_json_cache'`)),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
            ]);
            if (row && row.value) {
                const j = JSON.parse(row.value);
                if (j && Number(j.total_seconds) >= 0) {
                    ST.totalBase = Number(j.total_seconds) + Math.max(0, (Date.now() - (Number(j.updated_ms) || Date.now())) / 1000);
                    if (j.first_seen) ST.firstSeen = j.first_seen;
                    ST.dbLoaded = true;
                    console.log(TAG, `checkpoint DB dimuat — total uptime lanjut: ${fmtDur(totalSeconds())}`);
                    return true;
                }
            }
        } catch (e) { console.warn(TAG, 'loadFromDb gagal:', (e && e.message) || e); }
        return false;
    }

    async function loadFromGithub() {
        try {
            const cfg = readCfg();
            if (!cfg.enabled || !cfg.token || !/^[^\/]+\/[^\/]+$/.test(cfg.repo)) return false;
            // 🟩 v9.82b: hard timeout 8 dtk — jaringan lambat TIDAK BOLEH menahan boot
            const res = await Promise.race([
                fetch(ghFileUrl(cfg), { headers: ghHeaders(cfg) }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
            ]);
            if (res.status !== 200) return false;
            const j = await res.json();
            const parsed = JSON.parse(Buffer.from(String((j.content || '').replace(/\n/g, '')), 'base64').toString('utf8'));
            if (parsed && Number(parsed.total_seconds) >= 0) {
                ST.totalBase = Number(parsed.total_seconds) + Math.max(0, (Date.now() - (Date.parse(parsed.updated_at) || Date.now())) / 1000);
                ST.firstSeen = parsed.first_seen || null;
                ST.ghLoaded = true;
                console.log(TAG, `uptime.json GitHub dimuat — total uptime lanjut: ${fmtDur(totalSeconds())}`);
                return true;
            }
        } catch (e) { console.warn(TAG, 'loadFromGithub gagal:', (e && e.message) || e); }
        return false;
    }

    // 🟩 dipanggil ppobInit (setelah database siap) — muat checkpoint.
    //   v9.82b: SELURUH proses dibungkus timeout total 12 dtk — dijamin
    //   TIDAK PERNAH menahan boot bot lebih lama dari itu.
    globalThis.__UPTIME_BOOTLOAD = async function () {
        try {
            return await Promise.race([
                (async () => {
                    if (await loadFromDb()) return true;
                    return await loadFromGithub();
                })(),
                new Promise((resolve) => setTimeout(() => resolve(false), 12000)),
            ]);
        } catch (e) { return false; }
    };

    // ---------- penyimpanan ----------
    async function saveDbCache() {
        try {
            if (!ST.dbRun) return false;
            const payload = {
                total_seconds: totalSeconds(),
                updated_ms: Date.now(),
                first_seen: ST.firstSeen || new Date(BOOT_TS).toISOString(),
                boot_ts: ST.bootTs,
            };
            // 🟩 v9.82b: hard timeout 3 dtk (tick jalan per menit — gagal 1x tak masalah)
            await Promise.race([
                ST.dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type, updated_at) VALUES ('uptime_json_cache', ?, 'json', CURRENT_TIMESTAMP)`, [JSON.stringify(payload)]),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
            ]);
            ST.lastCacheWrite = Date.now();
            return true;
        } catch (e) { return false; }
    }

    async function pushGithub(reason) {
        const cfg = readCfg();
        if (!cfg.enabled) return { ok: false, skipped: 'disabled' };
        if (!cfg.token) return { ok: false, skipped: 'token-kosong' };
        if (!cfg.repo || !/^[^\/]+\/[^\/]+$/.test(cfg.repo)) return { ok: false, skipped: 'repo-tidak-valid' };
        const nowIso = new Date().toISOString();
        const total = totalSeconds();
        const body = JSON.stringify({
            format: 'bot-gmail-buyer-uptime',
            version: 1,
            bot: '3-in-1 worker (main Gmail + buyer + PPOB)',
            total_seconds: total,
            total_human: fmtDur(total),
            first_seen: ST.firstSeen || nowIso,
            updated_at: nowIso,
            session_started: new Date(ST.bootTs).toISOString(),
            session_seconds: sessionSeconds(),
            session_human: fmtDur(sessionSeconds()),
            reason: reason || 'periodik',
        }, null, 2);
        // sha file saat ini (utk update)
        let sha = null;
        try {
            const g = await Promise.race([
                fetch(ghFileUrl(cfg), { headers: ghHeaders(cfg) }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000)),
            ]);
            if (g.status === 200) { sha = (await g.json()).sha; }
            else if (g.status !== 404) throw new Error('GitHub GET ' + g.status);
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e) };
        }
        const putBody = {
            message: `⏱️ uptime.json — catatan uptime bot (${reason || 'periodik'}) [skip ci]`,
            content: Buffer.from(body, 'utf8').toString('base64'),
            branch: cfg.branch,
        };
        if (sha) putBody.sha = sha;
        let putRes = await Promise.race([
            fetch(ghFileUrl(cfg), { method: 'PUT', headers: ghHeaders(cfg), body: JSON.stringify(putBody) }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000)),
        ]);
        if (putRes.status === 409 || putRes.status === 422) {
            const g2 = await fetch(ghFileUrl(cfg), { headers: ghHeaders(cfg) });
            if (g2.status === 200) { putBody.sha = (await g2.json()).sha; putRes = await fetch(ghFileUrl(cfg), { method: 'PUT', headers: ghHeaders(cfg), body: JSON.stringify(putBody) }); }
        }
        if (putRes.status !== 200 && putRes.status !== 201) {
            const t = await putRes.text().catch(() => '');
            throw new Error('GitHub PUT ' + putRes.status + ': ' + (t.slice(0, 160) || 'gagal push uptime.json'));
        }
        console.log(TAG, `uptime.json ter-push ke ${cfg.repo}@${cfg.branch} — total: ${fmtDur(total)} (${reason || 'periodik'})`);
        return { ok: true, pushed: true, total_seconds: total };
    }

    // ---------- tick (dipanggil cron per menit Workers / interval panel) ----------
    async function tick() {
        try {
            // 1) checkpoint DB tiap tick (murah, anti hilang saat isolate restart)
            if (!ST.lastCacheWrite || (Date.now() - ST.lastCacheWrite) > 55 * 1000) await saveDbCache();
            // 2) push GitHub tiap interval (default 5 menit)
            const cfg = readCfg();
            if (cfg.enabled && (!ST.lastPushAt || (Date.now() - ST.lastPushAt) >= cfg.intervalMin * 60 * 1000)) {
                ST.lastPushAt = Date.now();
                try {
                    const r = await pushGithub('periodik');
                    ST.lastPushResult = (r && r.pushed) ? 'pushed' : ('skip: ' + ((r && (r.skipped || r.error)) || '?'));
                    ST.lastError = '';
                } catch (e) {
                    ST.lastError = String((e && e.message) || e).slice(0, 300);
                    ST.lastPushResult = 'error: ' + ST.lastError;
                    console.error(TAG, 'push uptime.json gagal:', ST.lastError);
                }
            }
        } catch (e) { console.error(TAG, 'tick error:', (e && e.message) || e); }
    }
    globalThis.__CF_TICK_UPTIME = tick;

    // Panel/VPS: interval sendiri (Workers memakai cron per menit DO)
    if (typeof globalThis.__CF_WORKERS === 'undefined' || !globalThis.__CF_WORKERS) {
        const __iv = setInterval(() => { Promise.resolve(tick()).catch(() => {}); }, 60 * 1000);
        if (__iv && typeof __iv.unref === 'function') __iv.unref();
    }

    // ---------- status ringkas (menu, panel admin, /health, /uptime) ----------
    function status() {
        const cfg = readCfg();
        const total = totalSeconds();
        return {
            total_seconds: total,
            total_human: fmtDur(total),
            session_seconds: sessionSeconds(),
            session_human: fmtDur(sessionSeconds()),
            since_iso: ST.firstSeen ? new Date(ST.firstSeen).toISOString() : new Date(BOOT_TS).toISOString(),
            boot_iso: new Date(ST.bootTs).toISOString(),
            persisted: ST.dbLoaded ? 'db-checkpoint' : (ST.ghLoaded ? 'uptime.json (GitHub)' : 'baru (belum ada checkpoint)'),
            gh: { enabled: !!cfg.enabled, tokenSet: !!cfg.token, repo: cfg.repo || '', branch: cfg.branch, file: cfg.file, intervalMin: cfg.intervalMin, lastPushAt: ST.lastPushAt || 0, lastPushResult: ST.lastPushResult || '' },
        };
    }
    globalThis.__UPTIME_STATUS = status;
    globalThis.__UPTIME_PUSH = async function (reason) { ST.lastPushAt = Date.now(); return pushGithub(reason || 'manual'); };

    const api = { tick, status, fmtDur, totalSeconds, sessionSeconds };
    ST.api = api; // 🟩 anti dobel-init: panggilan berikutnya balikkan api yang sama
    console.log(TAG, 'modul siap — uptime dilacak, checkpoint DB per menit, push uptime.json ke GitHub tiap ' + (readCfg().intervalMin) + ' menit (bila GITHUB_DB_ENABLED=1).');
    return api;
};
