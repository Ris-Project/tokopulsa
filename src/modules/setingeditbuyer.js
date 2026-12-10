// ==========================================================
// 🏷️ [v9.22] MODUL EDIT SETING-BUYER.JS — "add setedit seting-buyer.js di semua bot"
//    Panel 🏷️ untuk melihat & mengedit file config BOT BUYER langsung dari bot,
//    tanpa SSH — dipasang di SEMUA bot:
//      • Bot utama (app.js)        -> mengedit seting-buyer.js folder utama
//      • Bot buyer utama (bot-buyer.js, standalone / ikut proses utama)
//                                  -> mengedit config dirinya sendiri
//      • Bot sewaan (app.js instance)  -> mengedit seting-buyer.json MILIK
//                                         sewaan itu (folder instance, CWD)
//      • Buyer sewaan (bot-buyer.js instance SEWA_BUYER=1)
//                                  -> mengedit seting-buyer.json miliknya
//    Pola sama dengan modules/setingedit.js (panel ⚙️ seting.json): path
//    relatif CWD, jadi tiap bot/instance TIDAK PERNAH menyentuh bot lain.
//
//    Fitur:
//      • 📋 Daftar semua kunci (paginasi) + nilai ter.sensor (🔑/🔓 toggle).
//      • ✏️ Ubah nilai (via chat) — tipe dijaga pintar (angka/boolean/JSON).
//      • BOT_TOKEN (mode utama) DIVALIDASI: format, getMe ke Telegram, dan
//        wajib BEDA dari token bot utama (seting.json) — anti 409 conflict.
//      • ➕ Tambah kunci baru   • 🗑️ Hapus kunci (konfirmasi).
//      • ♻️ Restart Bot Buyer — menyalakan ulang proses buyer supaya kunci
//        yang dibaca saat boot (BOT_TOKEN, ADMIN_ID, harga, dsb.) aktif.
//        Mode utama: proses buyer ikut proses ini / dicari via pm2.
//        Mode sewaan: proses buyer sewaan (pm2 swbb-* / pid bot-buyer.pid).
//
//    Tulis file .js dilakukan BEDAH BARIS (bukan timpa template) — komentar
//    & format asli seting-buyer.js dipertahankan; seting-buyer.json (instance)
//    ditulis ulang sebagai JSON rapi.
//
//    Kunci TERLINDUNGI (tidak bisa diubah dari panel):
//      • Mode instance sewaan: BOT_TOKEN & ADMIN_ID — dikelola panel
//        🏷️ Bot Buyer di bot utama (kolom DB sewa_inst; ubah manual = desync).
//      • Semua mode: SEWA_* (kendali modul sewa), APIQRIS_*, PORT,
//        USER_ID.
//
//    Pintu masuk: /setbuyer (alias /setbuyered, /setingbuyer, /editbuyered)
//    + tombol "🏷️ Edit Seting-Buyer.js" di 🛠️ ADMIN BOT UTAMA (bot utama)
//    + tombol "⚙️ Edit Seting-Buyer.js" di 🛠️ Panel Admin (bot buyer).
// ==========================================================

module.exports = function (D) {
    const {
        bot, adminIds, fs, path, https,
        LINE_SHORT, PBTN, DBTN, SBTN, escapeHtml,
        safeReply, safeEdit,
    } = D;
    const IS_BUYER_HOST = !!D.isBuyerBot; // true = dipanggil dari bot-buyer.js
    const TAG = '[SETING-BUYER-EDIT]';
    const IS_SEWA_INST = !!process.env.SEWA_INSTANCE;
    const IS_JSON_MODE = IS_SEWA_INST; // instance sewaan -> seting-buyer.json
    const FILE_NAME = IS_JSON_MODE ? 'seting-buyer.json' : 'seting-buyer.js';
    const FILE_PATH = path.join(process.cwd(), FILE_NAME);
    const STATE_TTL = 30 * 60 * 1000;
    const PER_PAGE = 8;
    const LINE_FALLBACK = '─────────────────────';

    const IS_ADM = (id) => {
        try { return Array.isArray(adminIds) && adminIds.map(String).includes(String(id)); }
        catch (e) { return false; }
    };
    const esc = (s) => { try { return escapeHtml(String(s == null ? '' : s)); } catch (e) { return String(s || ''); } };

    // ── KUNCI TERLINDUNGI ────────────────────────────────────────────
    function isProtectedKey(k) {
        if (/^(PORT|USER_ID|ADMIN_ID|BOT_TOKEN)$/i.test(String(k)) && IS_JSON_MODE) return true; // instance: dikelola panel sewa
        return /^SEWA_/i.test(String(k)) || /^APIQRIS_/i.test(String(k));
    }
    function protReason(k) {
        if (/^APIQRIS_/i.test(String(k))) return 'sumber live-nya database bot buyer — atur lewat panel 🔵 API QRIS di bot buyer (/setapiqris).';
        if (/^SEWA_/i.test(String(k))) return 'kendali internal modul sewa.';
        if (/^(BOT_TOKEN|ADMIN_ID)$/i.test(String(k))) return 'token & admin buyer sewaan dikelola panel 🏷️ Bot Buyer di bot utama (Panel Sewa → sewaan → 🏷️ Bot Buyer).';
        return 'kunci kendali sistem.';
    }

    // ── SENSOR NILAI ─────────────────────────────────────────────────
    function isSecretKey(k) {
        if (/(_MIN|_MAX|_SLOT|_HARGA|_EXPIRED|_MULTIPLIER|_REWARD|_MARGIN|_PRICE|_WD|_ID_WAJIB|_CHANNEL_ID|_LOG_ID|_ADMIN_ID|_USERNAME|_URL|_CITY|_COUNTRY)$/i.test(String(k))) return false;
        return /(TOKEN|KEY|PASSWORD|_PASS$|PIN|SECRET|QRIS|MEMBER)/i.test(String(k));
    }
    function maskSecret(t) {
        const s = String(t || '');
        if (!s) return '-';
        if (s.length <= 8) return '••••••';
        if (s.length <= 14) return `${s.slice(0, 3)}••••${s.slice(-2)}`;
        return `${s.slice(0, 6)}••••${s.slice(-4)}`;
    }
    function tampilVal(cfg, k, full) {
        const ada = Object.prototype.hasOwnProperty.call(cfg, k);
        const v = ada ? cfg[k] : undefined;
        if (!ada || v === '' || v === null || v === undefined) return '<i>(kosong)</i>';
        if (typeof v === 'object') return `<code>${esc(JSON.stringify(v))}</code>`;
        const s = String(v);
        if (!full && isSecretKey(k)) return `<code>${esc(maskSecret(s))}</code>`;
        return `<code>${esc(s)}</code>`;
    }

    // ── KONVERSI NILAI (jaga tipe) ───────────────────────────────────
    function coerceVal(cur, txt) {
        const t = String(txt || '').trim();
        if (!t) return { ok: false, why: 'nilai kosong' };
        if (cur !== null && typeof cur === 'object') {
            let j;
            try { j = JSON.parse(t); } catch (e) {
                return { ok: false, why: 'kunci ini bertipe ' + (Array.isArray(cur) ? 'ARRAY' : 'OBJECT') + ' — kirim JSON valid, contoh: ' + (Array.isArray(cur) ? '["a","b"]' : '{"2c2":25000}') };
            }
            if (j === null || typeof j !== 'object') return { ok: false, why: 'JSON harus berupa ' + (Array.isArray(cur) ? 'array' : 'object') };
            if (Array.isArray(j) !== Array.isArray(cur)) return { ok: false, why: 'tipe JSON harus sama dengan nilai sekarang (' + (Array.isArray(cur) ? 'array' : 'object') + ')' };
            return { ok: true, val: j };
        }
        if (/^-?\d+$/.test(t)) return { ok: true, val: Number(t) };
        if (/^-?\d+\.\d+$/.test(t)) return { ok: true, val: Number(t) };
        if (/^(true|false)$/i.test(t)) return { ok: true, val: /^true$/i.test(t) };
        return { ok: true, val: t };
    }

    // ── SERIALISASI nilai utk file .js ───────────────────────────────
    function jsVal(v) {
        if (typeof v === 'string') return JSON.stringify(v);
        if (typeof v === 'number' || typeof v === 'boolean') return String(v);
        try { return JSON.stringify(v); } catch (e) { return 'undefined'; }
    }

    // ── BEDAH BARIS seting-buyer.js (pertahankan komentar/format) ────
    // Cari blok baris milik satu kunci (nilai multiline {..} / [..] ikut).
    function keyBlockRange(lines, key) {
        const re = new RegExp('^\\s*,?\\s*' + key + '\\s*:');
        for (let i = 0; i < lines.length; i++) {
            if (!re.test(lines[i])) continue;
            let j = i, depth = 0, inStr = null, escN = false, seen = false;
            for (;;) {
                const line = lines[j];
                for (let c = 0; c < line.length; c++) {
                    const ch = line[c];
                    if (inStr) { if (escN) escN = false; else if (ch === '\\') escN = true; else if (ch === inStr) inStr = null; continue; }
                    if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
                    if (ch === '/' && line[c + 1] === '/') break; // komentar baris
                    if (ch === '{' || ch === '[' || ch === '(') { depth++; seen = true; }
                    else if (ch === '}' || ch === ']' || ch === ')') depth--;
                }
                if (seen && depth > 0 && j + 1 < lines.length) { j++; continue; }
                break;
            }
            return { start: i, end: j };
        }
        return null;
    }
    // Buang komentar "// ..." di luar string (untuk parse nilai per baris).
    function stripLineComment(s) {
        let inStr = null, escN = false;
        for (let c = 0; c < s.length; c++) {
            const ch = s[c];
            if (inStr) { if (escN) escN = false; else if (ch === '\\') escN = true; else if (ch === inStr) inStr = null; continue; }
            if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue; }
            if (ch === '/' && s[c + 1] === '/') return s.slice(0, c);
        }
        return s;
    }
    function parseValText(t) {
        const s = String(t || '').trim();
        if (!s) return undefined;
        if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
        if (/^(true|false)$/i.test(s)) return /^true$/i.test(s);
        if ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'")) {
            const inner = s.slice(1, -1);
            if (s[0] === '"') { try { return JSON.parse(s); } catch (e) { return inner; } }
            return inner;
        }
        if (s[0] === '{' || s[0] === '[') { try { return JSON.parse(s); } catch (e) { return s; } }
        return s;
    }
    // Parse nilai .js tanpa require: baris "KEY: value," di level object.
    function parseJsValues(raw) {
        const out = {};
        const lines = String(raw || '').split('\n');
        for (const line of lines) {
            const m = line.match(/^\s*,?\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+)$/);
            if (!m) continue;
            const valRaw = stripLineComment(m[2]).trim().replace(/,\s*$/, '').trim();
            if (!valRaw) continue;
            const v = parseValText(valRaw);
            if (v !== undefined) out[m[1]] = v;
        }
        return out;
    }
    const TEMPLATE_JS = [
        '// ======================================================',
        '// ⚙️ CONFIG KHUSUS "BOT BUYER" (Toko Gmail Only) — dibuat otomatis',
        '//    oleh panel 🏷️ Edit Seting-Buyer (modules/setingeditbuyer.js).',
        '//    ⚠️ BOT_TOKEN harus BERBEDA dari token bot utama (seting.json).',
        '//    Semua kunci bisa diubah dari bot: /setbuyer',
        '// ======================================================',
        '',
        'module.exports = {',
        '    BOT_TOKEN: "MASUKAN_TOKEN_BOT_KEDUA",',
        '    ADMIN_ID: "MASUKAN_ID_ADMIN",',
        '    ADMIN_USERNAME: "MASUKAN_USERNAME_ADMIN",',
        '    BOT_USERNAME: "MASUKAN_USERNAME_BOT",',
        '    GMAIL_SELL_PRICE: 5000,',
        '    APIQRIS_API_KEY: "MASUKAN_API_KEY_APIQRIS"',
        '};',
        '',
    ].join('\n');

    // ── BACA / TULIS config (milik bot ini — CWD) ────────────────────
    function readRaw() {
        try { return fs.readFileSync(FILE_PATH, 'utf8'); } catch (e) { return null; }
    }
    function readCfg() {
        const raw = readRaw();
        if (raw === null) return { cfg: {}, exists: false };
        if (IS_JSON_MODE) {
            try { return { cfg: JSON.parse(raw) || {}, exists: true }; }
            catch (e) { return { cfg: {}, exists: true }; }
        }
        // .js: coba require segar (akurat utk nilai multiline), fallback bedah baris
        try {
            delete require.cache[require.resolve(FILE_PATH)];
            const o = require(FILE_PATH);
            if (o && typeof o === 'object') return { cfg: o, exists: true };
        } catch (e) { /* file rusak / sintaks salah -> fallback */ }
        try { return { cfg: parseJsValues(raw), exists: true }; } catch (e) { return { cfg: {}, exists: true }; }
    }
    function writeRawText(txt) {
        try { fs.writeFileSync(FILE_PATH, txt); return true; }
        catch (e) { console.error(`${TAG} tulis ${FILE_NAME}: ` + e.message); return false; }
    }
    function writeJsKey(key, val) { // val '' = hapus; null+key = tambah/ubah
        let raw = readRaw();
        if (raw === null) raw = TEMPLATE_JS;
        const lines = raw.split('\n');
        const blk = keyBlockRange(lines, key);
        if (val === '' || val === null || val === undefined) {
            if (!blk) return true; // kunci memang tidak ada
            lines.splice(blk.start, blk.end - blk.start + 1);
            return writeRawText(lines.join('\n'));
        }
        const newLine = '    ' + key + ': ' + jsVal(val) + ',';
        if (blk) { lines.splice(blk.start, blk.end - blk.start + 1, newLine); return writeRawText(lines.join('\n')); }
        // tambah kunci: sisip sebelum baris penutup "};", pastikan koma penutup
        let close = -1;
        for (let i = lines.length - 1; i >= 0; i--) { if (/^\s*\}\s*;?\s*$/.test(lines[i])) { close = i; break; } }
        if (close === -1) return false;
        for (let i = close - 1; i >= 0; i--) {
            const t = lines[i].trim();
            if (!t || /^\/\//.test(t) || /^\/\*/.test(t) || /^\*/.test(t)) continue;
            if (!/[,{}\[]$/.test(t)) lines[i] = lines[i].replace(/\s*$/, ',');
            break;
        }
        lines.splice(close, 0, newLine);
        return writeRawText(lines.join('\n'));
    }
    function writeJsonKey(key, val) {
        let cfg = {};
        try { cfg = JSON.parse(readRaw() || '{}') || {}; } catch (e) {}
        if (val === '' || val === null || val === undefined) delete cfg[key]; else cfg[key] = val;
        return writeRawText(JSON.stringify(cfg, null, 4));
    }
    function saveCfgKey(key, val) {
        try {
            const ok = IS_JSON_MODE ? writeJsonKey(key, val) : writeJsKey(key, val);
            if (ok) console.log(`${TAG} kunci "${key}" disimpan di ${FILE_NAME}`);
            return ok;
        } catch (e) { console.error(`${TAG} simpan ${key}: ` + e.message); return false; }
    }

    // ── VALIDASI TOKEN (getMe Telegram) — mode utama ─────────────────
    function tgGetMe(token) {
        return new Promise((resolve) => {
            let done = false;
            const fin = (r) => { if (!done) { done = true; resolve(r); } };
            try {
                const req = https.get(`https://api.telegram.org/bot${String(token).trim()}/getMe`, { timeout: 8000 }, (res) => {
                    let data = '';
                    res.on('data', (c) => { data += c; });
                    res.on('end', () => {
                        try { const j = JSON.parse(data); fin(j && j.ok ? { ok: true, username: j.result && j.result.username } : { ok: false, why: 'token ditolak Telegram (401) — token salah/belum aktif' }); }
                        catch (e) { fin({ ok: false, why: 'jawaban Telegram tidak bisa dibaca' }); }
                    });
                });
                req.on('timeout', () => { try { req.destroy(new Error('timeout')); } catch (e) {} fin({ ok: false, why: 'timeout menghubungi Telegram (8s) — coba lagi' }); });
                req.on('error', (e) => fin({ ok: false, why: 'tidak bisa menghubungi Telegram: ' + (e && e.message) }));
            } catch (e) { fin({ ok: false, why: 'gagal membuat request: ' + (e && e.message) }); }
        });
    }
    async function validateBuyerToken(token) {
        const t = String(token || '').trim();
        if (!t || t.includes('MASUKAN_')) return { ok: false, why: 'token masih placeholder — ambil token bot KEDUA dari @BotFather' };
        if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(t)) return { ok: false, why: 'format token salah — contoh benar: 123456789:AAHh... (dari @BotFather)' };
        // wajib BEDA dari token bot utama (seting.json di folder ini) — anti 409
        try {
            const st = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'seting.json'), 'utf8'));
            if (st && String(st.BOT_TOKEN || '').trim() === t) return { ok: false, why: 'token SAMA dengan bot utama (seting.json) — buat bot kedua baru di @BotFather (anti 409 conflict)' };
        } catch (e) {}
        const g = await tgGetMe(t);
        if (!g.ok) return g;
        return { ok: true, username: g.username };
    }

    // ── RESTART AMAN ─────────────────────────────────────────────────
    function restartMode() {
        try { if (process.env.pm_id !== undefined) return 'pm2'; } catch (e) {}
        return 'spawn';
    }
    function shOut(cmd, args, timeoutMs) {
        return new Promise((resolve) => {
            try {
                const CP = require('child_process');
                CP.execFile(cmd, args, { timeout: timeoutMs || 15000 }, (err, stdout) => resolve(err ? null : String(stdout || '')));
            } catch (e) { resolve(null); }
        });
    }
    async function pm2BuyerProcs() {
        // proses pm2 bot-buyer.js dengan CWD = folder bot ini (bukan diri sendiri)
        const out = await shOut('pm2', ['jlist'], 15000);
        if (!out) return [];
        try {
            const arr = JSON.parse(out.slice(out.indexOf('[')));
            return (Array.isArray(arr) ? arr : []).filter((p) => {
                try {
                    const env = p.pm2_env || {};
                    const exec = String(env.pm_exec_path || '');
                    const cwd = String(env.cwd || '');
                    if (Number(p.pid) === process.pid) return false;
                    return /bot-buyer\.js$/.test(exec) && cwd === process.cwd();
                } catch (e) { return false; }
            }).map((p) => ({ name: p.name, pid: p.pid }));
        } catch (e) { return []; }
    }
    function respawnBuyerSpawnMode() {
        // mode tanpa pm2 di instance sewaan: nyalakan ulang buyer dari bot-buyer.pid
        try {
            const pidFile = path.join(process.cwd(), 'bot-buyer.pid');
            let oldPid = 0;
            try { oldPid = parseInt(String(fs.readFileSync(pidFile, 'utf8')).trim(), 10) || 0; } catch (e) {}
            if (oldPid && oldPid !== process.pid) { try { process.kill(oldPid, 'SIGTERM'); } catch (e) {} }
            const CP = require('child_process');
            const buyerScript = path.join(__dirname, '..', 'bot-buyer.js');
            const out = fs.openSync(path.join(process.cwd(), 'bot-buyer.log'), 'a');
            const env = Object.assign({}, process.env, { SEWA_BUYER: '1' });
            delete env.PM2_NAME; // pm2 name sewa bot bukan milik buyer
            const child = CP.spawn(process.execPath, [buyerScript], {
                cwd: process.cwd(), detached: true, stdio: ['ignore', out, out], env,
            });
            child.unref();
            try { fs.writeFileSync(pidFile, String(child.pid)); } catch (e) {}
            return true;
        } catch (e) { console.error(`${TAG} respawn buyer: ` + e.message); return false; }
    }
    function doSelfRestart() {
        if (restartMode() === 'pm2') {
            console.log(`${TAG} restart: keluar rapi — pm2 menyalakan ulang otomatis.`);
            setTimeout(() => process.exit(0), 300);
            return;
        }
        try {
            const CP = require('child_process');
            let out = 'ignore';
            try { if (fs.existsSync(path.join(process.cwd(), 'bot.log'))) out = fs.openSync(path.join(process.cwd(), 'bot.log'), 'a'); } catch (e) {}
            const script = (process.argv[1] && fs.existsSync(process.argv[1])) ? process.argv[1] : '';
            const child = CP.spawn(process.execPath, script ? [script] : [], {
                cwd: process.cwd(), detached: true, stdio: ['ignore', out, out], env: process.env,
            });
            child.unref();
            console.log(`${TAG} restart: proses baru #${child.pid} dinyalakan, proses lama keluar.`);
        } catch (e) { console.error(`${TAG} self-restart gagal: ` + e.message); }
        setTimeout(() => process.exit(0), 500);
    }
    // Jalur restart sesuai konteks bot saat ini.
    async function restartBuyerTargets() {
        if (IS_SEWA_INST && !IS_BUYER_HOST) {
            // bot sewaan (app.js instance): buyer = proses terpisah milik folder ini
            const procs = await pm2BuyerProcs();
            if (procs.length) {
                for (const p of procs) { await shOut('pm2', ['restart', String(p.name), '--silent'], 15000); }
                return { kind: 'pm2', names: procs.map((p) => p.name) };
            }
            if (fs.existsSync(path.join(process.cwd(), 'bot-buyer.pid'))) {
                return { kind: respawnBuyerSpawnMode() ? 'spawn-respawn' : 'spawn-fail' };
            }
            return { kind: 'none' };
        }
        if (!IS_SEWA_INST && !IS_BUYER_HOST) {
            // bot utama: buyer biasanya ikut proses ini; kalau buyer jalan terpisah (pm2), restart proses itu
            const procs = await pm2BuyerProcs();
            if (procs.length) {
                for (const p of procs) { await shOut('pm2', ['restart', String(p.name), '--silent'], 15000); }
                return { kind: 'pm2', names: procs.map((p) => p.name) };
            }
        }
        // buyer host / fallback: restart proses ini (buyer ikut proses utama / standalone)
        return { kind: 'self' };
    }

    // ── SESI INPUT ───────────────────────────────────────────────────
    const sbState = {};
    const setState = (id, s) => { sbState[id] = Object.assign({ ts: Date.now() }, s); };
    const clearState = (id) => { delete sbState[id]; };
    const __gcIv = setInterval(() => {
        const cut = Date.now() - STATE_TTL;
        for (const k of Object.keys(sbState)) { if (!sbState[k] || sbState[k].ts < cut) delete sbState[k]; }
    }, 60000);
    if (__gcIv.unref) __gcIv.unref();

    const sbPage = {};
    const sbFull = {};
    const keyList = (cfg) => Object.keys(cfg).sort();

    // ── TAMPILAN: DAFTAR KUNCI ───────────────────────────────────────
    function modeLabel() {
        if (IS_SEWA_INST) return IS_BUYER_HOST ? '🏷️ Buyer sewaan (instance)' : '🤖 Bot sewaan (instance)';
        return IS_BUYER_HOST ? '🛒 Bot Buyer utama' : '🏠 Bot utama';
    }
    function buildListText(cfg, exists) {
        const keys = keyList(cfg);
        const nProt = keys.filter(isProtectedKey).length;
        const nSecret = keys.filter((k) => isSecretKey(k) && !isProtectedKey(k)).length;
        let txt = ` ${LINE_SHORT || LINE_FALLBACK}
🏷️ <b>EDIT SETING-BUYER (${esc(FILE_NAME)})</b>
 ${LINE_SHORT || LINE_FALLBACK}
📍 <b>Konteks:</b> ${modeLabel()}
📄 File: <code>${esc(FILE_NAME)}</code> (folder bot ini sendiri)
📊 <b>Total:</b> ${keys.length} kunci (${nProt} terlindungi 🚫, ${nSecret} rahasia 🔑)
 ${LINE_SHORT || LINE_FALLBACK}
💡 <i>Ketuk kunci untuk ✏️ ubah / 🗑️ hapus. Kunci rahasia tampil ter.sensor —
🔓 untuk membuka. Perubahan tersimpan PERMANEN di file; kunci yang dibaca saat
boot (BOT_TOKEN, ADMIN_ID, harga, dsb.) butuh ♻️ Restart Bot Buyer.</i>
 ${LINE_SHORT || LINE_FALLBACK}`;
        if (!exists) {
            txt += `\n⚠️ <i>File <code>${esc(FILE_NAME)}</code> belum ada di folder ini${IS_JSON_MODE ? ' — set dulu token buyer lewat panel 🏷️ Bot Buyer (bot utama: Panel Sewa → sewaan → 🏷️ Bot Buyer)' : ''}. Menyimpan kunci pertama akan membuat file-nya otomatis.</i>\n ${LINE_SHORT || LINE_FALLBACK}`;
        }
        return txt;
    }
    function listKb(cfg, exists, uid) {
        const tombolKeys = keyList(cfg).filter((k) => k.length <= 55);
        const total = tombolKeys.length;
        const pages = Math.max(1, Math.ceil(total / PER_PAGE));
        let page = Math.min(Math.max(1, Number(sbPage[uid]) || 1), pages);
        const start = (page - 1) * PER_PAGE;
        const kb = { inline_keyboard: [] };
        for (let i = start; i < Math.min(start + PER_PAGE, total); i++) {
            const k = tombolKeys[i];
            const prot = isProtectedKey(k);
            const icon = prot ? '🚫' : (isSecretKey(k) ? '🔑' : '⚙️');
            kb.inline_keyboard.push([PBTN(`${icon} ${k}`, `sb_k_${k}`)]);
        }
        if (pages > 1) {
            const nav = [];
            if (page > 1) nav.push(DBTN('⬅️', `sb_pg_${page - 1}`));
            nav.push(SBTN(`📄 ${page}/${pages}`, 'sb_pg_x'));
            if (page < pages) nav.push(PBTN('➡️', `sb_pg_${page + 1}`));
            kb.inline_keyboard.push(nav);
        }
        kb.inline_keyboard.push([
            sbFull[uid] ? DBTN('🔒 Sensor ulang', 'sb_mask') : SBTN('🔓 Tampilkan penuh', 'sb_full'),
            PBTN('➕ Kunci baru', 'sb_add'),
        ]);
        kb.inline_keyboard.push([PBTN('♻️ Restart Bot Buyer (terapkan)', 'sb_restart')]);
        return kb;
    }
    async function showList(ctx, uid, edit) {
        const { cfg, exists } = readCfg();
        const txt = buildListText(cfg, exists);
        if (edit && ctx.callbackQuery && ctx.callbackQuery.message) {
            return safeEdit(ctx, txt, { parse_mode: 'HTML', reply_markup: listKb(cfg, exists, uid), disable_web_page_preview: true });
        }
        return safeReply(ctx, txt, { parse_mode: 'HTML', reply_markup: listKb(cfg, exists, uid), disable_web_page_preview: true });
    }

    // ── TAMPILAN: DETAIL KUNCI ───────────────────────────────────────
    function keyOfCb(cfg, raw) {
        return (raw && Object.prototype.hasOwnProperty.call(cfg, raw)) ? raw : null;
    }
    async function showKey(ctx, uid, k, edit) {
        const { cfg } = readCfg();
        if (!keyOfCb(cfg, k)) return showList(ctx, uid, true);
        const cur = cfg[k];
        const tipe = typeof cur === 'object' && cur !== null ? (Array.isArray(cur) ? 'array' : 'object') : typeof cur;
        const prot = isProtectedKey(k);
        let txt = ` ${LINE_SHORT || LINE_FALLBACK}
🏷️ <b>KUNCI: ${esc(k)}</b> — ${esc(FILE_NAME)}
 ${LINE_SHORT || LINE_FALLBACK}
├ Tipe: <b>${tipe}</b>${prot ? ' | 🚫 TERLINDUNGI' : ''}
└ Nilai: ${tampilVal(cfg, k, !!sbFull[uid])}
 ${LINE_SHORT || LINE_FALLBACK}`;
        let kb;
        if (prot) {
            txt += `🚫 <i>Kunci ini tidak bisa diubah dari panel — ${protReason(k)}</i>\n ${LINE_SHORT || LINE_FALLBACK}`;
            kb = { inline_keyboard: [[PBTN('🔙 Daftar Kunci', 'sb_menu')]] };
        } else {
            const warn = /^BOT_TOKEN$/i.test(k) && !IS_JSON_MODE
                ? '\n⚠️ <i>Token baru DIVALIDASI ke Telegram & wajib BEDA dari token bot utama (anti 409). Setelah simpan, wajib ♻️ Restart.</i>'
                : (/^ADMIN_ID$/i.test(k) && !IS_JSON_MODE ? '\n⚠️ <i>Salah ID = akses admin buyer hilang. Pastikan ID benar (angka saja).</i>' : '');
            txt += `✏️ <b>Ubah nilai</b> = ketuk tombol bawah, kirim nilai baru di chat.
🗑️ <b>Hapus kunci</b> = keluar dari ${esc(FILE_NAME)} (kembali ke default).${warn}
♻️ <i>Setelah ubah, kunci yang dibaca saat boot butuh Restart Bot Buyer.</i>
 ${LINE_SHORT || LINE_FALLBACK}`;
            kb = { inline_keyboard: [
                [PBTN('✏️ Ubah Nilai', `sb_set_${k}`), DBTN('🗑️ Hapus Kunci', `sb_del_${k}`)],
                [PBTN('🔙 Daftar Kunci', 'sb_menu')],
            ] };
        }
        if (edit && ctx.callbackQuery && ctx.callbackQuery.message) {
            return safeEdit(ctx, txt, { parse_mode: 'HTML', reply_markup: kb });
        }
        return safeReply(ctx, txt, { parse_mode: 'HTML', reply_markup: kb });
    }

    // ── HANDLER AKSI ─────────────────────────────────────────────────
    function admOnly(ctx) {
        if (IS_ADM(ctx.from.id)) return true;
        try { ctx.answerCbQuery('⛔ Khusus admin bot.', { show_alert: true }).catch(() => {}); } catch (e) {}
        return false;
    }
    const CMD_RE = /^\/(start|menu|cancel|stop|setbuyer|setbuyered|setingbuyer|editbuyered)$/i;

    bot.command(['setbuyer', 'setbuyered', 'setingbuyer', 'editbuyered'], async (ctx) => {
        const uid = String(ctx.from.id);
        if (!IS_ADM(uid)) return safeReply(ctx, '⛔ Khusus admin bot.', { parse_mode: 'HTML' }).catch(() => {});
        clearState(uid);
        sbPage[uid] = 1;
        return showList(ctx, uid, false);
    });

    bot.action('sb_menu', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        clearState(uid);
        sbPage[uid] = 1;
        return showList(ctx, uid, true);
    });
    bot.action(/^sb_pg_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        sbPage[uid] = Number(ctx.match[1]) || 1;
        return showList(ctx, uid, true);
    });
    bot.action('sb_pg_x', async (ctx) => { try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {} });
    bot.action('sb_full', async (ctx) => {
        try { await ctx.answerCbQuery('🔓 Nilai ditampilkan penuh — jangan disebar!').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        sbFull[uid] = true;
        return showList(ctx, uid, true);
    });
    bot.action('sb_mask', async (ctx) => {
        try { await ctx.answerCbQuery('🔒 Nilai di-sensor ulang.').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        sbFull[uid] = false;
        return showList(ctx, uid, true);
    });
    bot.action(/^sb_k_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        return showKey(ctx, uid, ctx.match[1], true);
    });

    // ✏️ mulai sesi ubah nilai
    bot.action(/^sb_set_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const { cfg } = readCfg();
        const k = keyOfCb(cfg, ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        const cur = cfg[k];
        const isObj = cur !== null && typeof cur === 'object';
        setState(uid, { step: 'sb_edit', data: { key: k } });
        let hint;
        if (isObj) hint = `Kunci ini bertipe <b>${Array.isArray(cur) ? 'ARRAY' : 'OBJECT'}</b> — kirim JSON valid.\nContoh: <code>${esc(JSON.stringify(cur))}</code>`;
        else if (/^BOT_TOKEN$/i.test(k)) hint = 'Kirim <b>token bot buyer</b> dari @BotFather (format: <code>123456789:AAHh...</code>).\nToken dicek ke Telegram dulu — harus BEDA dari bot utama.';
        else if (typeof cur === 'number') hint = 'Kirim <b>angka</b> (contoh: <code>5000</code>).';
        else hint = 'Kirim nilai baru (teks). Angka otomatis jadi angka, true/false jadi boolean.';
        return safeReply(ctx,
            `✏️ <b>UBAH KUNCI: ${esc(k)}</b> (${esc(FILE_NAME)})\n\nNilai sekarang: ${tampilVal(cfg, k, true)}\n\n${hint}\n\nKetik <code>/cancel</code> untuk membatalkan.`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'sb_batal')]] } });
    });

    // ➕ tambah kunci baru
    bot.action('sb_add', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        setState(uid, { step: 'sb_addname', data: {} });
        const protTxt = IS_JSON_MODE ? 'BOT_TOKEN, ADMIN_ID, PORT, USER_ID, SEWA_*, APIQRIS_*' : 'SEWA_*, APIQRIS_*';
        return safeReply(ctx,
            `➕ <b>TAMBAH KUNCI BARU — ${esc(FILE_NAME)}</b>\n\nKirim <b>nama kunci</b> dulu (HURUF_BESAR_ANGKA, contoh: <code>GMAIL_SELL_PRICE</code>).\n\n🚫 Kunci terlindungi (${protTxt}) ditolak.\n\nKetik <code>/cancel</code> untuk membatalkan.`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'sb_batal')]] } });
    });

    // 🗑️ hapus kunci (konfirmasi)
    bot.action(/^sb_del_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const { cfg } = readCfg();
        const k = keyOfCb(cfg, ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        return safeReply(ctx,
            `⚠️ <b>HAPUS KUNCI "${esc(k)}" DARI ${esc(FILE_NAME)}?</b>\n\nKunci hilang permanen dari file (bot buyer memakai nilai default-nya).\n\nLanjutkan?`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [DBTN('🗑️ YA, HAPUS KUNCI', `sb_del2_${k}`)],
                [PBTN('❌ Batal', `sb_k_${k}`)],
            ] } });
    });
    bot.action(/^sb_del2_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery('🗑️ Menghapus...').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const { cfg } = readCfg();
        const k = keyOfCb(cfg, ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        if (!saveCfgKey(k, '')) return safeReply(ctx, '❌ Gagal menulis file — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
        return safeReply(ctx,
            `🗑️ <b>Kunci "${esc(k)}" DIHAPUS</b> dari ${esc(FILE_NAME)} bot ini.\n\n♻️ <i>Restart Bot Buyer agar default dipakai.</i>`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [PBTN('♻️ Restart Bot Buyer', 'sb_restart'), PBTN('🔙 Daftar Kunci', 'sb_menu')],
            ] } });
    });

    // ♻️ restart (konfirmasi -> eksekusi)
    bot.action('sb_restart', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        let cara;
        if (IS_SEWA_INST && !IS_BUYER_HOST) {
            cara = 'proses BOT BUYER sewaan ini yang dinyalakan ulang (pm2 swbb-* atau respawn dari bot-buyer.pid) — bot sewaan tetap jalan.';
        } else if (IS_BUYER_HOST && IS_SEWA_INST) {
            cara = restartMode() === 'pm2' ? 'pm2 menyalakan ulang buyer sewaan otomatis (±3-5 detik).' : 'buyer sewaan menyalakan ulang dirinya sendiri (proses baru).';
        } else if (IS_BUYER_HOST) {
            cara = restartMode() === 'pm2' ? 'pm2 menyalakan ulang otomatis (±3-5 detik).' : 'bot menyalakan ulang DIRINYA SENDIRI otomatis (proses baru), lalu proses lama keluar.';
        } else {
            cara = 'proses buyer dicari (pm2 / ikut proses ini) lalu dinyalakan ulang — bot utama tetap jalan bila buyer proses terpisah.';
        }
        return safeReply(ctx,
            `♻️ <b>RESTART BOT BUYER untuk terapkan ${esc(FILE_NAME)}?</b>\n\n${cara}\n\n⚠️ Transaksi QRIS pending tetap aman di database (dicek ulang setelah nyala).\n\nLanjutkan?`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [DBTN('♻️ YA, RESTART SEKARANG', 'sb_restart2')],
                [PBTN('❌ Batal', 'sb_menu')],
            ] } });
    });
    bot.action('sb_restart2', async (ctx) => {
        try { await ctx.answerCbQuery('♻️ Me-restart buyer...').catch(() => {}); } catch (e) {}
        if (!admOnly(ctx)) return;
        const r = await restartBuyerTargets();
        if (r.kind === 'pm2') {
            return safeReply(ctx, `✅ <b>Proses buyer di-restart</b> (pm2: <code>${esc((r.names || []).join(', '))}</code>).\n\nCek: <code>pm2 list</code> — lalu tes bot buyer.`,
                { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('🔙 Daftar Kunci', 'sb_menu')]] } }).catch(() => {});
        }
        if (r.kind === 'spawn-respawn') {
            return safeReply(ctx, `✅ <b>Buyer sewaan dinyalakan ulang</b> (proses baru, log: <code>bot-buyer.log</code>).`,
                { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('🔙 Daftar Kunci', 'sb_menu')]] } }).catch(() => {});
        }
        if (r.kind === 'spawn-fail' || r.kind === 'none') {
            return safeReply(ctx, `⚠️ <b>Proses buyer tidak ketemu</b> (bukan pm2 & tidak ada bot-buyer.pid).\n\nRestart manual: Bot Utama → 🤖 Sewa Bot → sewaan ini → ♻️ Restart (buyer ikut restart), atau jalankan ulang buyer secara manual.`,
                { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('🔙 Daftar Kunci', 'sb_menu')]] } }).catch(() => {});
        }
        await safeReply(ctx, `♻️ <b>Bot di-restart...</b> Tunggu ±5 detik lalu ketik /start.`, { parse_mode: 'HTML' }).catch(() => {});
        doSelfRestart();
    });

    bot.action('sb_batal', async (ctx) => {
        try { await ctx.answerCbQuery('❌ Dibatalkan').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        clearState(uid);
        return showList(ctx, uid, true);
    });

    // ══ INPUT TEKS (sesi ubah/tambah kunci; selalu next() bila tidak ada sesi) ══
    bot.on('text', async (ctx, next) => {
        const uid = String(ctx.from.id);
        const st = sbState[uid];
        if (!st) return next();
        const txt = String((ctx.message && ctx.message.text) || '').trim();
        if (CMD_RE.test(txt)) { clearState(uid); return next(); }
        try { await ctx.deleteMessage().catch(() => {}); } catch (e) {}
        try {
            if (st.step === 'sb_edit') {
                const k = st.data.key;
                if (!k || isProtectedKey(k)) { clearState(uid); return next(); }
                // BOT_TOKEN mode utama: validasi penuh sebelum simpan
                if (/^BOT_TOKEN$/i.test(k) && !IS_JSON_MODE) {
                    const v = await validateBuyerToken(txt);
                    if (!v.ok) {
                        setState(uid, { step: 'sb_edit', data: st.data });
                        return safeReply(ctx, `❌ <b>Token ditolak:</b> ${esc(v.why)}\n\nKirim ulang token untuk <b>${esc(k)}</b> (atau /cancel):`, { parse_mode: 'HTML' }).catch(() => {});
                    }
                    if (!saveCfgKey(k, txt)) return safeReply(ctx, '❌ Gagal menulis file — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
                    clearState(uid);
                    return safeReply(ctx,
                        `✅ <b>Token bot buyer TERSIMPAN</b> di ${esc(FILE_NAME)} (permanen).${v.username ? `\n🤖 Bot: @${esc(v.username)}` : ''}\n\n♻️ <b>WAJIB Restart Bot Buyer</b> agar token baru dipakai.`,
                        { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('♻️ Restart Bot Buyer', 'sb_restart'), PBTN('🔙 Daftar Kunci', 'sb_menu')]] } });
                }
                const { cfg } = readCfg();
                const c = coerceVal(Object.prototype.hasOwnProperty.call(cfg, k) ? cfg[k] : undefined, txt);
                if (!c.ok) {
                    setState(uid, { step: 'sb_edit', data: st.data });
                    return safeReply(ctx, `❌ ${esc(c.why)}\n\nKirim ulang nilai untuk <b>${esc(k)}</b> (atau /cancel):`, { parse_mode: 'HTML' }).catch(() => {});
                }
                if (!saveCfgKey(k, c.val)) return safeReply(ctx, '❌ Gagal menulis file — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
                clearState(uid);
                return safeReply(ctx,
                    `✅ <b>Kunci "${esc(k)}" TERSIMPAN</b> di ${esc(FILE_NAME)} (permanen).\n\n♻️ Kunci yang dibaca saat boot butuh <b>Restart Bot Buyer</b> agar sepenuhnya aktif.`,
                    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('♻️ Restart Bot Buyer', 'sb_restart'), PBTN('🔙 Daftar Kunci', 'sb_menu')]] } });
            }
            if (st.step === 'sb_addname') {
                const name = txt.toUpperCase().replace(/\s+/g, '_');
                if (!/^[A-Z_][A-Z0-9_]{1,49}$/.test(name)) {
                    setState(uid, { step: 'sb_addname', data: st.data });
                    return safeReply(ctx, '❌ Nama kunci harus HURUF_BESAR_ANGKA_GARISBAWAH (contoh: <code>API_KUNCI_BARU</code>). Kirim ulang:', { parse_mode: 'HTML' }).catch(() => {});
                }
                if (isProtectedKey(name)) {
                    setState(uid, { step: 'sb_addname', data: st.data });
                    return safeReply(ctx, `🚫 <b>${esc(name)}</b> kunci terlindungi — pilih nama lain:`, { parse_mode: 'HTML' }).catch(() => {});
                }
                setState(uid, { step: 'sb_addval', data: { key: name } });
                return safeReply(ctx, `✍️ Kunci baru: <b>${esc(name)}</b>\n\nSekarang kirim <b>nilainya</b> (angka otomatis jadi angka, true/false jadi boolean):`, { parse_mode: 'HTML' }).catch(() => {});
            }
            if (st.step === 'sb_addval') {
                const k = st.data.key;
                const c = coerceVal(undefined, txt);
                if (!c.ok) {
                    setState(uid, { step: 'sb_addval', data: st.data });
                    return safeReply(ctx, `❌ ${esc(c.why)}\n\nKirim ulang nilai untuk <b>${esc(k)}</b>:`, { parse_mode: 'HTML' }).catch(() => {});
                }
                if (!saveCfgKey(k, c.val)) return safeReply(ctx, '❌ Gagal menulis file — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
                clearState(uid);
                return safeReply(ctx,
                    `✅ <b>Kunci baru "${esc(k)}" DITAMBAHKAN</b> ke ${esc(FILE_NAME)} (permanen).\n\n♻️ Kunci baru umumnya dibaca saat boot — lakukan <b>Restart Bot Buyer</b> agar bot buyer memakainya.`,
                    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('♻️ Restart Bot Buyer', 'sb_restart'), PBTN('🔙 Daftar Kunci', 'sb_menu')]] } });
            }
        } catch (e) {
            console.error(`${TAG} input: ` + e.message);
            clearState(uid);
        }
        return next();
    });

    // [v9.22] test hooks — dipakai skrip uji; tanpa efek runtime
    module.exports.__testHooks = {
        isProtectedKey, protReason, isSecretKey, coerceVal, jsVal,
        keyBlockRange, parseJsValues, readRaw, readCfg, saveCfgKey,
        writeJsKey, writeJsonKey, restartMode, FILE_PATH, FILE_NAME,
        IS_JSON_MODE, IS_SEWA_INST, validateBuyerToken, restartBuyerTargets,
    };

    console.log(`🏷️ [SETING-BUYER-EDIT] Panel Edit ${FILE_NAME} aktif (/setbuyer${IS_BUYER_HOST ? ' + tombol 🛠️ Panel Admin buyer' : ' + tombol 🛠️ Admin Bot Utama'}) — konteks: ${modeLabel()} — file: ${FILE_PATH}`);
};
