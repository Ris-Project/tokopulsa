// ==========================================================
// 📩 MODUL GMAIL (ASLI: BuatGmail-PastiCuan) — modules/gmail.js
// ==========================================================
// [REFACTOR v4 — MODULAR] Diekstrak VERBATIM dari app.js (baris 10990–16980).
// - TIDAK ada satu baris logika pun yang diubah — body di bawah adalah
//   salinan byte-per-byte dari IIFE asli di app.js lama.
// - Semua dependensi lintas-scope di-inject lewat objek CTX dari app.js
//   (pola yang sama dengan modules/tombol.js & modules/banner.js).
// - Urutan load tetap sama seperti app.js asli: vpn -> ppob -> gmail -> otp.
// Modul ini mendeklarasikan BOT_TOKEN internalnya sendiri (dari seting
//   Gmail), jadi sengaja TIDAK di-inject dari CTX — sama seperti aslinya.
// ==========================================================

module.exports = function initGmailModule(CTX) {
    // ------------------------------------------------------
    // DEPENDENSI DARI app.js (di-inject lewat CTX)
    // ------------------------------------------------------
    const {
        // CJS BRIDGE — 🟦 WORKERS: `require` dari CTX dihapus; semua require()
        //               di file ini kini statis (di-bundle esbuild + alias shim)
        __dirname,

        // INSTANCE & STATE
        bot, earlyGates, vars,

        // KONFIGURASI (seting.json)
        ADMIN, ADZAN_CITY, OKEC_H2H_URL, OKEC_MEMBER_ID,
        OKEC_PASSWORD, OKEC_PIN,

        // LIBRARY (require top-level)
        axios, fs, https, Markup,
        path,

        // UTIL BERSAMA
        __healSqliteFileSync,

    } = CTX;
// ---------- KONFIG & DEPENDENSI MODUL GMAIL ----------
const Database = require('better-sqlite3');
const seting = {
    BOT_TOKEN: vars.BOT_TOKEN,
    ADMIN_ID: Number(ADMIN || vars.GMAIL_ADMIN_ID || 0),
    CURRENCY: vars.CURRENCY || 'IDR',
    REGISTER_REWARD: vars.GMAIL_REGISTER_REWARD || 3000,
    MIN_WITHDRAWAL: vars.GMAIL_MIN_WITHDRAWAL || 1000,
    AUTO_WD_ENABLED: (vars.GMAIL_AUTO_WD_ENABLED !== undefined) ? vars.GMAIL_AUTO_WD_ENABLED : 1,
    AUTO_WD_MIN: vars.GMAIL_AUTO_WD_MIN || 1000,
    AUTO_WD_MAX: vars.GMAIL_AUTO_WD_MAX || 50000,
    CHANNEL_ID: vars.GMAIL_CHANNEL_ID || vars.ID_CHANNEL_WAJIB || '',
    OKEC_MEMBER_ID: OKEC_MEMBER_ID,
    OKEC_PIN: OKEC_PIN,
    OKEC_PASSWORD: OKEC_PASSWORD
};
// ---------- HELPER OKECONNECT (transferDana utk withdraw) ----------
let okec;
try { okec = require('../okeconnect'); } catch (e) { okec = null; }
if (!okec || typeof okec.transferDana !== 'function') {
    okec = {
        OKEC_H2H_URL: OKEC_H2H_URL,
        OKEC_MEMBER_ID: OKEC_MEMBER_ID,
        OKEC_PIN: OKEC_PIN,
        OKEC_PASSWORD: OKEC_PASSWORD,
        // [FIX OKECONNECT] Fallback tanpa ./okeconnect — mengikuti dokumentasi resmi:
        // transaksi global = /trx?product=&dest=&refID=&memberID=&pin=&password=
        // DANA bebas nominal (>= 10000) pakai BBSDN + qty; refID hanya digit.
        async transferDana(number, amount, refId) {
            try {
                if (!this.OKEC_MEMBER_ID || !this.OKEC_PIN || !this.OKEC_PASSWORD) return { success: false, message: 'OkeConnect belum dikonfigurasi', raw: '', trxId: '' };
                const base = String(this.OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx').replace(/\/+$/, '');
                const ref = String(refId || '').replace(/\D/g, '') || String(Date.now());
                const amountNum = Math.floor(Number(amount) || 0);
                let url;
                if (amountNum >= 10000) {
                    // Open denom resmi (docs): product=BBSDN&dest=..&qty=<nominal>
                    url = `${base}?product=BBSDN&dest=${encodeURIComponent(number)}&qty=${amountNum}&refID=${encodeURIComponent(ref)}&memberID=${encodeURIComponent(this.OKEC_MEMBER_ID)}&pin=${encodeURIComponent(this.OKEC_PIN)}&password=${encodeURIComponent(this.OKEC_PASSWORD)}`;
                } else {
                    const produk = 'D' + (amountNum / 1000);
                    url = `${base}?product=${encodeURIComponent(produk)}&dest=${encodeURIComponent(number)}&refID=${encodeURIComponent(ref)}&memberID=${encodeURIComponent(this.OKEC_MEMBER_ID)}&pin=${encodeURIComponent(this.OKEC_PIN)}&password=${encodeURIComponent(this.OKEC_PASSWORD)}`;
                }
                // 🟩 FIX-RELAY-H2H: transport relay-aware (https shim → relay IP statis),
                //   dulu axios adapter fetch → langsung dari Workers → IP gonta-ganti.
                const raw = await new Promise((resolve, reject) => {
                    try {
                        const u = new URL(url);
                        const req = https.request({
                            hostname: u.hostname, port: u.port || 443,
                            path: u.pathname + u.search, method: 'GET', timeout: 60000,
                            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'text/plain' },
                        }, (r2) => {
                            let d2 = '';
                            r2.on('data', (c) => { d2 += c; });
                            r2.on('end', () => resolve(d2));
                        });
                        req.on('error', reject);
                        req.on('timeout', () => { try { req.destroy(); } catch (e2) {} reject(new Error('timeout 60000ms (H2H)')); });
                        req.end();
                    } catch (e) { reject(e); }
                });
                const upper = raw.toUpperCase();
                // [FIX OKECONNECT] kata status resmi server: "SUKSES" / "GAGAL" / "akan diproses"
                const fail = /\bGAGAL\b|\bFAILED\b/.test(upper);
                const ok = !fail && ( /\bSUKSES\b/.test(upper) || /\bSUCCESS\b/.test(upper) || /\bBERHASIL\b/.test(upper) || /AKAN\s+DIPROSES/.test(upper) );
                const trxId = (raw.match(/T#(\w+)/i) || [])[1] || (raw.match(/SN(?:\/Ref)?[\s:=\/]*([A-Z0-9\-\.]{4,})/i) || [])[1] || ref;
                return { success: ok, message: raw, raw, trxId, status: ok ? ((/AKAN\s+DIPROSES/.test(upper) && !/\bSUKSES\b/.test(upper)) ? 'PENDING' : 'SUCCESS') : 'FAILED' };
            } catch (e) { return { success: false, message: e.message, raw: '', trxId: '' }; }
        }
    };
}
// ---------- REGISTRY AKSI GMAIL (untuk scoping gate) ----------
const gmlActionSet = new Set();
const __gmlOrigAction = bot.action.bind(bot);
bot.action = (trg, ...rest) => { try { gmlActionSet.add(trg); } catch (e) {} return __gmlOrigAction(trg, ...rest); };
// ---------- PEMILIK UPDATE: apakah update ini milik modul Gmail? ----------
//    "🔍 Cek Gmail" DIHAPUS (tombol menu cek gmail sudah dihapus —
//    teks ini tinggal di komentar untuk jejak riwayat, tidak dikenali lagi
//    sebagai milik modul supaya tidak ada handler aktif untuk tombol lama)
const GML_TEXTS = new Set([
    "📧 Setor Akun Gmail", "💸 Withdraw", "📜 Riwayat WD", "🛒 Beli Gmail", "📜 Riwayat Setor",
    "👥 Ajak teman", "👤 My Account", "📜 Rules",
    "🛠️ Admin Panel",
    "💬 Live Chat Admin", "ℹ️ Info"
]);
function gmailOwnsUpdate(ctx) {
    try {
        if (ctx && ctx.callbackQuery && ctx.callbackQuery.data) {
            const d = ctx.callbackQuery.data;
            if (d === 'gml_check_join' || d === 'back_to_main' || d === 'gmail_menu') return true;
            for (const a of gmlActionSet) {
                if (typeof a === 'string') { if (a === d) return true; }
                else if (a && typeof a.test === 'function') { try { if (a.test(d)) return true; } catch (e) {} }
            }
            return false;
        }
        if (ctx && ctx.message && ctx.message.text) {
            const t = ctx.message.text.trim();
            if (GML_TEXTS.has(t)) return true;
            if (t.startsWith('/')) return false;
            const s = getSession(ctx.from.id);
            if (s && Object.keys(s).length > 0) return true;
            return false;
        }
        return false;
    } catch (e) { return false; }
}
// ---------- GUARD HAPUS PESAN (dipakai router text PPOB) ----------
global.gmailShouldKeepText = function (userId, txt) {
    try {
        if (typeof txt !== 'string') return false;
        const t = txt.trim();
        if (t.startsWith('/')) return true;
        if (GML_TEXTS.has(t)) return true;
        const s = getSession(userId);
        return !!(s && Object.keys(s).length > 0);
    } catch (e) { return false; }
};
global.gmailInit = async () => {};


const BOT_TOKEN = seting.BOT_TOKEN;
const ADMIN_ID = Number(seting.ADMIN_ID);

// ======================================================
// ✨ GARIS PEMISAH (ATAS & BAWAH)
// ======================================================
const SEP = "✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨";

if (!BOT_TOKEN) { console.log("❌ BOT_TOKEN belum diisi di seting.js"); process.exit(1); }
if (!ADMIN_ID) { console.log("❌ ADMIN_ID belum diisi di seting.js"); process.exit(1); }

// ======================================================
// HELPER: NATIVE HTTPS FETCH (UNTUK KOMPATIBILITAS NODE VERSI LAMA)
// ======================================================
function fetchUrl(url) {
    return new Promise((resolve, reject) => {
        // ⚡ [TUNING ANTI-HANG] timeout 15 dtk + destroy. Dulu TANPA timeout:
        //    koneksi nyangkut = Promise TIDAK PERNAH selesai -> poller saldo
        //    H2H & restore DB menggantung selamanya (bot pelan-pelan "berhenti").
        const __req = https.get(url, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                const dataStr = buffer.toString('utf8');
                resolve({
                    ok: res.statusCode >= 200 && res.statusCode < 300,
                    status: res.statusCode,
                    json: () => Promise.resolve(JSON.parse(dataStr)),
                    arrayBuffer: () => Promise.resolve(buffer),
                    text: () => Promise.resolve(dataStr)
                });
            });
        }).on('error', reject);
        try { __req.setTimeout(15000, () => __req.destroy(new Error('fetchUrl timeout >15s'))); } catch (e) {}
    });
}

// ======================================================
// BOT INIT
// ======================================================




// ======================================================
// BOT UPTIME TRACKER
// ======================================================
const BOT_START_TIME = Date.now();

function getBotUptimeInfo() {
    const uptimeMs = Date.now() - BOT_START_TIME;
    const seconds = Math.floor(uptimeMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    const remainingMinutes = minutes % 60;
    const remainingSeconds = seconds % 60;
    let text = '';
    if (days > 0) text += `${days} hari `;
    if (remainingHours > 0 || days > 0) text += `${remainingHours} jam `;
    if (remainingMinutes > 0 || remainingHours > 0 || days > 0) text += `${remainingMinutes} menit `;
    text += `${remainingSeconds} detik`;
    return { text: text.trim(), ms: uptimeMs, days, hours: remainingHours, minutes: remainingMinutes, seconds: remainingSeconds };
}

function getBotUptimeText() {
    const uptime = getBotUptimeInfo();
    return `⏱️ <b>Bot Uptime:</b> <code>${uptime.text}</code>`;
}

// ======================================================
// 🖥️ VPS COUNTDOWN HELPERS
// ======================================================
function getVpsCountdownInfo() {
    if (!VPS_EXPIRY) return null;
    try {
        const expiryMs = new Date(VPS_EXPIRY).getTime();
        if (isNaN(expiryMs)) return null;
        const nowMs = Date.now();
        const diff = expiryMs - nowMs;
        if (diff <= 0) return { expired: true, diff: 0, expiryDate: new Date(VPS_EXPIRY) };
        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);
        return { expired: false, diff, days, hours, minutes, seconds, expiryDate: new Date(VPS_EXPIRY) };
    } catch (e) { return null; }
}

function getVpsCountdownText() {
    const info = getVpsCountdownInfo();
    if (!info) return '';
    
    const expiryDate = new Date(VPS_EXPIRY);
    const dateStr = expiryDate.toLocaleDateString("id-ID", {
        weekday: 'long', 
        day: 'numeric', 
        month: 'long', 
        year: 'numeric',
        timeZone: "Asia/Jakarta"
    });
    
    const timeStr = expiryDate.toLocaleTimeString("id-ID", {
        hour: '2-digit', 
        minute: '2-digit',
        timeZone: "Asia/Jakarta",
        hour12: false
    });

    if (info.expired) {
        return `🖥️ <b>VPS: ${escapeHtml(VPS_NAME)}</b>\n🔴 <b>STATUS: EXPIRED</b> ⚠️\n📅 <b>Habis Pada:</b> ${dateStr} ${timeStr} WIB\n`;
    }
    
    let text = `🖥️ <b>VPS: ${escapeHtml(VPS_NAME)}</b>\n`;
    text += `📅 <b>Habis Pada: ${dateStr}</b>\n`;
    text += `⏰ <b>Sisa Waktu: ${info.days}h ${info.hours}j ${info.minutes}m ${info.seconds}d</b>\n`;
    return text;
}

// ======================================================
// RATE LIMITER
// ======================================================
const rateLimitMap = new Map();
const RATE_LIMIT_MS = 1000;

earlyGates.push(async (ctx, next) => {
    if (!gmailOwnsUpdate(ctx)) return next();
    if (!ctx.from || ctx.from.id === ADMIN_ID) return next();
    const userId = ctx.from.id;
    const now = Date.now();
    const lastAction = rateLimitMap.get(userId);
    if (lastAction && (now - lastAction) < RATE_LIMIT_MS) {
        // [MERGER FIX v2.6] klik yg di-rate-limit kini dijawab, bukan diam total
        if (ctx.callbackQuery) { try { await ctx.answerCbQuery('⏳ Terlalu cepat, tunggu sebentar ya...', { show_alert: false }); } catch (e) {} }
        return;
    }
    rateLimitMap.set(userId, now);
    return next();
});

setInterval(() => {
    const now = Date.now();
    for (const [key, time] of rateLimitMap) {
        if (now - time > 60000) rateLimitMap.delete(key);
    }
}, 5 * 60 * 1000);

// ======================================================
// MEMORY SESSION & LIVE CHAT TRACKING
// ======================================================
const sessions = new Map();
const adminReplyMap = new Map();

function getSession(userId) {
    if (!sessions.has(userId)) sessions.set(userId, {});
    const __s = sessions.get(userId);
    try { __s.__ts = Date.now(); } catch (e) {} // ⚡ timestamp utk sweep anti-bocor RAM
    return __s;
}

// ⚡ [TUNING ANTI-LEAK] Sweep session berbasis WAKTU (TTL 6 jam).
//    Dulu: hanya session KOSONG {} yang dihapus — session berisi data apapun
//    (liveChat, setorPage, dsb.) TIDAK PERNAH dihapus -> tiap user yang
//    pernah ngetik apa pun meninggalkan 1 entry SELAMANYA (RAM terus naik).
//    Sekarang: session idle > 6 jam dihapus (kecuali sedang withdrawing/liveChat).
setInterval(() => {
    try {
        const __now = Date.now();
        for (const [userId, session] of sessions) {
            const __busy = session.withdrawing === true || session.liveChat === true || session.awaitingLiveChat === true;
            const __ts = Number(session.__ts) || 0;
            if (!__busy && __ts && (__now - __ts) > 6 * 60 * 60 * 1000) sessions.delete(userId);
        }
        if (sessions.size > 50000) { // pengaman ekstrem
            const __drop = sessions.size - 40000;
            let __i = 0;
            for (const k of sessions.keys()) { if (__i++ >= __drop) break; sessions.delete(k); }
        }
    } catch (e) {}
}, 30 * 60 * 1000).unref();

// ======================================================
// PRESET WITHDRAWAL NOMINALS & DANA MANAGEMENT
// ======================================================
const WITHDRAW_NOMINALS = [
    2000, 3000, 4000, 5000,
    10000, 15000, 20000, 25000,
    30000, 35000, 40000, 45000,
    50000
];

function formatNominalShort(amount) { return amount.toLocaleString('id-ID'); }

function getUserDanaNumbers(userId) {
    return db.prepare(`SELECT * FROM dana_numbers WHERE user_id = ? ORDER BY id DESC`).all(userId);
}

function normalizeDanaNumber(raw) {
    let num = raw.replace(/^\s*dana\s*[-:\s]?\s*/i, '').trim();
    if (num.startsWith('+62')) return '0' + num.substring(3);
    if (num.startsWith('62')) return '0' + num.substring(2);
    return num;
}

function danaListKeyboard(userId) {
    const isEN = getUserLang(userId) === 'en';
    const numbers = getUserDanaNumbers(userId);
    const buttons = [];
    for (const n of numbers) {
        buttons.push([
            Markup.button.callback(`💳 ${n.number}`, `select_dana:${n.id}`),
            Markup.button.callback('🗑️ ' + boldBtn(isEN ? 'Delete' : 'Hapus'), `del_dana:${n.id}`)
        ]);
    }
    buttons.push([Markup.button.callback('➕ ' + boldBtn(isEN ? 'Add New DANA Number' : 'Tambah Nomor Dana Baru'), "add_dana")]);
    buttons.push([Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Withdrawal' : 'Batalkan Penarikan'), "cancel_wd_inline")]);
    buttons.push([Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), "back_to_main")]);
    return Markup.inlineKeyboard(buttons);
}

function nominalKeyboard(currentNumber, userBalance = 0, userId = null) {
    const isEN = getUserLang(userId) === 'en';
    const buttons = [];
    const rowSize = 3;
    for (let i = 0; i < WITHDRAW_NOMINALS.length; i += rowSize) {
        const row = WITHDRAW_NOMINALS.slice(i, i + rowSize).map(nominal => {
            const emoji = '💸';
            return Markup.button.callback(`${emoji} Rp ${boldBtn(formatNominalShort(nominal))}`, `wd_amount:${nominal}`);
        });
        buttons.push(row);
    }
    if (currentNumber) buttons.push([Markup.button.callback(`💳 ${boldBtn(isEN ? 'Change Number' : 'Ganti Nomor')}: ${currentNumber}`, "change_dana")]);
    buttons.push([Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Withdrawal' : 'Batalkan Penarikan'), "cancel_wd_inline")]);
    buttons.push([Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), "back_to_main")]);
    return Markup.inlineKeyboard(buttons);
}

// ======================================================
// DATABASE & INDEXING
// ======================================================
__healSqliteFileSync('GMAIL (database.db)', 'database.db');
const db = new Database("database.db");
// [SPLIT v4.0] 🧭 SUB-MODUL MENU GMAIL -> modules/menugmail.js
// Dipisah VERBATIM dari gmail.js. Dependensi di-inject lewat objek D.
const MENU_GMAIL_MOD = require('./menugmail')({
    // [SPLIT v4.0] S = getter LIVE: nilai dibaca dari let gmail.js SETIAP akses,
    // sehingga perubahan dari menu admin langsung terlihat oleh sub-modul ini.
    S: {
        get registerReward() { return REGISTER_REWARD; },
        get referralReward() { return REFERRAL_REWARD; },
        get minWd() { return MIN_WITHDRAWAL; },
        get garansiMinutes() { return getGaransiHoldMinutesLive(); }, // 🛡️ [GARANSI LIVE] ikut settings (panel mana pun)
    },
    Markup, ADMIN_ID, SEP, db, formatRupiah, getBotUptimeInfo, getCurrentDateTimeInfo, getVpsCountdownText });
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("cache_size = -64000");
db.pragma("temp_store = MEMORY");
db.pragma("mmap_size = 268435456");
db.pragma("busy_timeout = 5000");

db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        user_id INTEGER PRIMARY KEY,
        username TEXT,
        first_name TEXT,
        balance INTEGER DEFAULT 0,
        referred_by INTEGER DEFAULT NULL,
        created_at TEXT,
        is_blocked INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        reward INTEGER DEFAULT 0,
        status TEXT DEFAULT 'active',
        created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        task_id INTEGER,
        proof TEXT,
        status TEXT DEFAULT 'pending',
        created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS withdrawals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        amount INTEGER,
        payment TEXT,
        status TEXT DEFAULT 'pending',
        created_at TEXT,
        ref_id TEXT,
        api_response TEXT,
        processed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS emails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT UNIQUE,
        email TEXT NOT NULL,
        password TEXT NOT NULL,
        first_name TEXT,
        last_name TEXT,
        birth_year TEXT,
        status TEXT DEFAULT 'available',
        used_by INTEGER DEFAULT NULL,
        task_status TEXT DEFAULT NULL,
        taken_at TEXT DEFAULT NULL,
        created_at TEXT,
        pending_at TEXT,
        reject_reason TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS dana_numbers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        number TEXT NOT NULL,
        created_at TEXT,
        UNIQUE(user_id, number)
    );
    CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT
    );
    CREATE TABLE IF NOT EXISTS balance_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        admin_id INTEGER,
        amount INTEGER,
        type TEXT,
        old_balance INTEGER,
        new_balance INTEGER,
        note TEXT,
        created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS referral_codes (
        user_id INTEGER PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        created_at TEXT
    );
    CREATE TABLE IF NOT EXISTS referral_clicks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL,
        referrer_id INTEGER,
        clicker_id INTEGER,
        clicker_name TEXT,
        clicker_username TEXT,
        is_new_user INTEGER DEFAULT 0,
        clicked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_emails_used_by ON emails(used_by);
    CREATE INDEX IF NOT EXISTS idx_emails_status ON emails(status);
    CREATE INDEX IF NOT EXISTS idx_emails_task_status ON emails(task_status);
    CREATE INDEX IF NOT EXISTS idx_emails_taken_at ON emails(taken_at);
    CREATE INDEX IF NOT EXISTS idx_emails_created_at ON emails(created_at);
    CREATE INDEX IF NOT EXISTS idx_emails_task_id ON emails(task_id);
    CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);
    CREATE INDEX IF NOT EXISTS idx_users_balance ON users(balance);
    CREATE INDEX IF NOT EXISTS idx_submissions_user_id ON submissions(user_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_status ON submissions(status);
    CREATE INDEX IF NOT EXISTS idx_withdrawals_user_id ON withdrawals(user_id);
    CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);
    CREATE INDEX IF NOT EXISTS idx_balance_logs_user_id ON balance_logs(user_id);
    CREATE INDEX IF NOT EXISTS idx_balance_logs_created_at ON balance_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_balance_logs_type ON balance_logs(type);
    CREATE INDEX IF NOT EXISTS idx_dana_numbers_user_id ON dana_numbers(user_id);
    CREATE INDEX IF NOT EXISTS idx_referral_codes_code ON referral_codes(code);
    CREATE INDEX IF NOT EXISTS idx_referral_clicks_code ON referral_clicks(code);
    CREATE INDEX IF NOT EXISTS idx_referral_clicks_referrer ON referral_clicks(referrer_id);
`);

// ======================================================
// 🛡️ [NEW GARANSI v1.0] SISTEM GARANSI PEMBELI (ESCROW REWARD 60 MENIT)
// ------------------------------------------------------
// Reward worker TIDAK langsung masuk saat gmail terjual. Reward DITAHAN
// (escrow) selama 60 menit sebagai masa garansi pembeli:
//   - Pembeli klik "✅ Done"                -> reward langsung cair
//   - Pembeli klik "🛡️ Minta Garansi"       -> kirim bukti -> admin putuskan
//       · Garansi DISETUJUI (akun bermasalah) -> reward DIBATALKAN + refund ke pembeli
//       · Garansi DITOLAK (klaim tidak valid) -> reward cair ke worker
//   - Tidak ada aksi sampai 60 menit        -> reward OTOMATIS cair ke worker
// Tabel ini dibagi SATU DATABASE (database.db) dengan bot-buyer.js.
// ======================================================
db.exec(`
    CREATE TABLE IF NOT EXISTS reward_holds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_id INTEGER NOT NULL UNIQUE,
        purchase_id INTEGER,
        buyer_id INTEGER,
        worker_id INTEGER,
        amount INTEGER DEFAULT 0,
        status TEXT DEFAULT 'holding',
        hold_until TEXT,
        created_at TEXT,
        claim_text TEXT,
        claim_at TEXT,
        resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_reward_holds_status ON reward_holds(status);
    CREATE INDEX IF NOT EXISTS idx_reward_holds_purchase ON reward_holds(purchase_id);
    CREATE INDEX IF NOT EXISTS idx_reward_holds_worker ON reward_holds(worker_id);
`);
// Migrasi aman: kolom purchase_id di tabel emails (penanda gmail dibeli lewat purchase mana)
try { db.prepare(`ALTER TABLE emails ADD COLUMN purchase_id INTEGER`).run(); } catch (e) {}
// 🟩 [ALASAN TOLAK] (REQ-OWNER 2026-12-21) Alasan penolakan Gmail disimpan di
//    DB → ikut dump databaseglobal.json → webgmail menampilkan "📝 Alasan:" di
//    riwayat worker + notifikasi (7 alasan standar tombol Tolak Gmail).
try { db.prepare(`ALTER TABLE emails ADD COLUMN reject_reason TEXT DEFAULT ''`).run(); } catch (e) {}
// Migrasi aman: penanda pembeli klik Done (reward cair cepat)
try { db.prepare(`ALTER TABLE reward_holds ADD COLUMN done_at TEXT`).run(); } catch (e) {}
// 🛠️ [WD MANUAL] Metode penarikan: 'auto' (transfer OkeConnect) / 'manual' (dibayar admin)
try { db.prepare(`ALTER TABLE withdrawals ADD COLUMN method TEXT DEFAULT 'auto'`).run(); } catch (e) {}
// 🌐 [BAHASA] Preferensi bahasa user: 'id' (default) / 'en'
try { db.prepare(`ALTER TABLE users ADD COLUMN lang TEXT DEFAULT 'id'`).run(); } catch (e) {}

// ======================================================
// 🌐 [BAHASA] & 🔠 [TOMBOL TEBAL]
// ======================================================
// Tombol inline Telegram tidak mendukung format HTML -> teks tombol
// dibuat "tebal" dengan karakter Unicode Mathematical Sans-Serif Bold.
function boldBtn(s) {
    try {
        let out = '';
        for (const ch of String(s)) {
            const c = ch.codePointAt(0);
            if (c >= 65 && c <= 90) out += String.fromCodePoint(0x1D5D4 + c - 65);        // A-Z
            else if (c >= 97 && c <= 122) out += String.fromCodePoint(0x1D5EE + c - 97);  // a-z
            else if (c >= 48 && c <= 57) out += String.fromCodePoint(0x1D7EC + c - 48);   // 0-9
            else out += ch;
        }
        return out;
    } catch (e) { return String(s); }
}

function getUserLang(userId) {
    // 🔒 [BAHASA] pilihan bahasa dihapus — semua teks terkunci Bahasa Indonesia
    return 'id';
}
function setUserLang(userId, lang) {
    try {
        db.prepare(`INSERT OR IGNORE INTO users (user_id, username, first_name, balance, created_at) VALUES (?, '', 'User', 0, ?)`)
          .run(userId, new Date().toISOString());
        db.prepare(`UPDATE users SET lang = ? WHERE user_id = ?`).run(lang === 'en' ? 'en' : 'id', userId);
    } catch (e) {}
}

// 📊 [STAT GMAIL] Total akun Gmail yang telah dibuat/disetorkan (semua status)
function getTotalGmailDibuat() {
    try { return db.prepare(`SELECT COUNT(*) AS c FROM emails`).get().c || 0; } catch (e) { return 0; }
}
// Baris stat menu utama — ikut bahasa user (ID/EN)
function gmailDibuatLine(userId) {
    const n = getTotalGmailDibuat();
    return getUserLang(userId) === 'en'
        ? `📊 <b>Total Gmail Created:</b> ${n} accounts\n`
        : `📊 <b>Total Gmail Dibuat:</b> ${n} akun\n`;
}

// 🔒 [BAHASA] pilihan bahasa dihapus — semua teks terkunci Bahasa Indonesia.
bot.command('language', async (ctx) => {
    try {
        createUser(ctx);
        return await sendNew(ctx,
            `🔒 <b>BAHASA DIKUNCI</b>\n${SEP}\n` +
            `🇮🇩 Semua teks bot sekarang memakai <b>Bahasa Indonesia</b>.\n` +
            `💡 Pilihan bahasa lain sudah tidak tersedia.`);
    } catch (e) {}
});

// ======================================================
// DYNAMIC SETTINGS LOADER
// ======================================================
function loadSetting(key, defaultVal) {
    const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key);
    if (row) {
        if (typeof defaultVal === 'number') return Number(row.value);
        return row.value;
    }
    return defaultVal;
}

function saveSetting(key, value) {
    db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`).run(key, String(value));
}

// 🛡️ [GARANSI LIVE] Durasi garansi terkini — PRIORITAS baca tabel settings
// (satu sumber kebenaran, shared dgn bot toko bot-buyer.js: durasi bisa diubah
// dari panel mana pun dan tampilan/notip berikutnya langsung mengikuti tanpa
// restart), cache 5 detik agar tidak spam query; fallback ke nilai in-memory
// GARANSI_HOLD_MINUTES (di-reassign panel admin bot ini) -> 60.
let _garansiLive = { v: null, at: 0 };
function getGaransiHoldMinutesLive() {
    const now = Date.now();
    if (_garansiLive.at && (now - _garansiLive.at) < 5000 && _garansiLive.v != null) return _garansiLive.v;
    let v = null;
    try {
        const row = db.prepare(`SELECT value FROM settings WHERE key = 'garansi_hold_minutes'`).get();
        if (row && row.value != null && row.value !== '') {
            const n = Number(row.value);
            if (Number.isFinite(n) && n >= 1) v = Math.round(n);
        }
    } catch (e) { v = null; }
    if (v == null) v = (Number.isFinite(GARANSI_HOLD_MINUTES) && GARANSI_HOLD_MINUTES >= 1) ? GARANSI_HOLD_MINUTES : 60;
    _garansiLive = { v, at: now };
    return v;
}
function resetGaransiLiveCache() { _garansiLive = { v: null, at: 0 }; }

let REGISTER_REWARD = loadSetting('register_reward', Number(seting.REGISTER_REWARD) || 3000);
let REFERRAL_REWARD = loadSetting('referral_reward', 200);
let MIN_WITHDRAWAL = loadSetting('min_withdrawal', Number(seting.MIN_WITHDRAWAL) || 1000);
let WITHDRAWAL_FEE = 0;

let AUTO_WD_ENABLED = loadSetting('auto_wd_enabled', Number(seting.AUTO_WD_ENABLED) || 1);
let AUTO_WD_MIN = loadSetting('auto_wd_min', Number(seting.AUTO_WD_MIN) || 1000);
let AUTO_WD_MAX = loadSetting('auto_wd_max', Number(seting.AUTO_WD_MAX) || 50000);
// 🛠️ [WD MANUAL] Batas nominal penarikan manual oleh admin (lebih besar dari otomatis)
let WD_MANUAL_MAX = loadSetting('wd_manual_max', Number(seting.WD_MANUAL_MAX) || 5000000);

let BOT_ACTIVE = loadSetting('bot_active', 1);
let LIVE_CHAT_ENABLED = loadSetting('live_chat_enabled', 1);
let ADZAN_ENABLED = loadSetting('adzan_enabled', 1);
global.__adzanEnabled = () => !!ADZAN_ENABLED; // [v2.9] jembatan lintas-modul: scheduler adzan (scope modul lain) membaca flag ini

let AUTO_BACKUP_MINUTES = loadSetting('auto_backup_minutes', 120); // default 2 jam

// 📢 JOIN & NOTIF CHANNEL CONFIG (DYNAMIC)
let FORCE_JOIN_ENABLED = loadSetting('force_join_enabled', Number(seting.FORCE_JOIN_ENABLED) || 1);
let CHANNEL_ID = loadSetting('join_channel_id', seting.CHANNEL_ID || '');
let INFO_CHANNEL = loadSetting('join_channel_url', 'https://t.me/infogmail2026');

let NOTIF_CHANNEL_ENABLED = loadSetting('notif_channel_enabled', 1);
let NOTIF_CHANNEL_ID = loadSetting('notif_channel_id', seting.CHANNEL_ID || '');

// 📢 AUTO BROADCAST SETTINGS
let AUTO_BROADCAST_ENABLED = loadSetting('auto_broadcast_enabled', 1);
let AUTO_BROADCAST_INTERVAL_MINUTES = loadSetting('auto_broadcast_interval_minutes', 360); // 6 jam default
let AUTO_BROADCAST_TEXT = loadSetting('auto_broadcast_text', `🚀 <b>PELUANG EMAS DAPATKAN SALDO!</b>\n\n🔥 Ayo kerjakan tugas registrasi Gmail sekarang!\n💵 Kamu bisa dapatkan saldo <b>{REWARD}</b> untuk setiap akun yang berhasil terjual.\n\n👥 Ajak teman juga bisa dapat bonus <b>{REFERRAL}</b> loh!\n💸 Bisa langsung ditarik mulai dari <b>{MINWD}</b> saja via DANA otomatis!\n\n⏰ Jangan sampai kehabisan, buruan mulai setor akunmu sekarang! 🏃‍♂️💨`);
let AUTO_BROADCAST_LAST_RUN = loadSetting('auto_broadcast_last_run', '');
let globalH2HBalance = null; // ⚡ Cache saldo H2H untuk Admin

function setJoinChannelData(id, url) {
    CHANNEL_ID = id;
    INFO_CHANNEL = url;
    saveSetting('join_channel_id', id);
    saveSetting('join_channel_url', url);
    CHANNEL_USERNAME = extractChannelUsername();
}
function clearJoinChannelData() {
    CHANNEL_ID = '';
    INFO_CHANNEL = 'https://t.me/telegram';
    saveSetting('join_channel_id', '');
    saveSetting('join_channel_url', '');
    FORCE_JOIN_ENABLED = 0;
    saveSetting('force_join_enabled', 0);
    CHANNEL_USERNAME = extractChannelUsername();
}
function setNotifChannelData(id) {
    NOTIF_CHANNEL_ID = id;
    saveSetting('notif_channel_id', id);
}
function clearNotifChannelData() {
    NOTIF_CHANNEL_ID = '';
    saveSetting('notif_channel_id', '');
    NOTIF_CHANNEL_ENABLED = 0;
    saveSetting('notif_channel_enabled', 0);
}

// ======================================================
// 🖼️ MULTI BANNER UNTUK SEMUA MENU & NOTIP PENARIKAN
// ======================================================
const BANNER_TYPES = {
    main: { key: 'img_banner_main', label: '🖼️ Banner Utama (Menu)', file_id: '' },
    withdraw: { key: 'img_banner_withdraw', label: '💸 Banner Penarikan (User)', file_id: '' },
    admin: { key: 'img_banner_admin', label: '🛠️ Banner Notif Admin', file_id: '' },
    channel: { key: 'img_banner_channel', label: '📢 Banner Notif Channel', file_id: '' }
};

// Load all banners from DB
for (const k in BANNER_TYPES) {
    BANNER_TYPES[k].file_id = loadSetting(BANNER_TYPES[k].key, '');
}

// Migration: if old single banner exists, move to main
const oldBannerId = loadSetting('img_banner', '');
if (oldBannerId && !BANNER_TYPES.main.file_id) {
    BANNER_TYPES.main.file_id = oldBannerId;
    saveSetting('img_banner_main', oldBannerId);
}

function getBanner(type = 'main') {
    const conf = BANNER_TYPES[type] || BANNER_TYPES.main;
    return conf.file_id || BANNER_TYPES.main.file_id || '';
}

function ensureBannerExists() {
    const settingsTable = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='settings'`).get();
    if (!settingsTable) {
        console.log('⚠️ Tabel settings tidak ditemukan! Banner tidak akan terbackup/restore.');
        return false;
    }
    console.log(`✅ Multi-Banner siap backup/restore (tabel settings OK)`);
    return true;
}
ensureBannerExists();

let VPS_EXPIRY = loadSetting('vps_expiry', '');
let VPS_NAME = loadSetting('vps_name', 'VPS Server');

let GMAIL_PREFIX         = loadSetting('gmail_prefix', 'riswan');
let GMAIL_PREFIX_ENABLED = loadSetting('gmail_prefix_enabled', 1); // <-- BARU: TOGGLE PREFIX
let GMAIL_SUFFIX         = loadSetting('gmail_suffix', 'boy');
let GMAIL_SUFFIX_ENABLED = loadSetting('gmail_suffix_enabled', 1);
let GMAIL_BIRTH_YEAR     = loadSetting('gmail_birth_year', '1998');
let GMAIL_PASSWORD       = loadSetting('gmail_password', 'Siliwangi112');
let GMAIL_RANDOM_DIGITS_ENABLED = loadSetting('gmail_random_digits_enabled', 1);
let GMAIL_RANDOM_MIN     = loadSetting('gmail_random_min', 3);
let GMAIL_RANDOM_MAX     = loadSetting('gmail_random_max', 6);
let GMAIL_LAST_NAME      = loadSetting('gmail_last_name', '');

// ======================================================
// 📛 GENERATOR NAMA TANPA BATAS (PRONOUNCEABLE NAMES)
// ======================================================
const VOWELS = ['a', 'i', 'u', 'e', 'o'];
const CONS_START = ['b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'w', 'y'];
const CONS_END = ['n', 'm', 'r', 's', 't', 'w', 'y', 'ng', 'h', 'l'];

function generateSyllable() {
    let syl = CONS_START[Math.floor(Math.random() * CONS_START.length)];
    syl += VOWELS[Math.floor(Math.random() * VOWELS.length)];
    if (Math.random() > 0.5) {
        syl += CONS_END[Math.floor(Math.random() * CONS_END.length)];
    }
    return syl;
}

function generateLimitlessName(minSyllables = 3, maxSyllables = 5) {
    const sylCount = Math.floor(Math.random() * (maxSyllables - minSyllables + 1)) + minSyllables;
    let name = '';
    for (let i = 0; i < sylCount; i++) {
        name += generateSyllable();
    }
    return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

let AUTO_GENERATE_ENABLED = loadSetting('auto_generate_enabled', 1);

let STOCK_TIME_MINUTES = loadSetting('stock_time_minutes', 120);
let STOCK_WARNING_MINUTES = loadSetting('stock_warning_minutes', 5);

let AUTO_JUAL_ENABLED = loadSetting('auto_jual_enabled', 1);
let AUTO_JUAL_MINUTES = loadSetting('auto_jual_minutes', 1440); // 1 hari
let GARANSI_HOLD_MINUTES = loadSetting('garansi_hold_minutes', 60); // 🛡️ [GARANSI v1.0] masa tahan reward (menit)
console.log(`⚙️ Reward Settings loaded: Register=${REGISTER_REWARD}, Referral=${REFERRAL_REWARD}, MinWD=${MIN_WITHDRAWAL}, Fee=${WITHDRAWAL_FEE}`);
console.log(`🛡️ Garansi Pembeli: reward ditahan ${GARANSI_HOLD_MINUTES} menit sebelum cair (escrow dinamis, ikut setting admin)`);
console.log(`💸 Auto Withdraw OKEConnect: ${AUTO_WD_ENABLED ? 'AKTIF' : 'MATI'} (Min: ${AUTO_WD_MIN}, Max: ${AUTO_WD_MAX})`);
console.log(`🖼️ Multi-Banner System: AKTIF (${Object.keys(BANNER_TYPES).length} jenis banner)`);

// ======================================================
// HELPER FUNCTIONS
// ======================================================
let botLink = '';

function botLinkKeyboard() {
    if (!botLink) return {};
    return Markup.inlineKeyboard([[Markup.button.url("🤖 Buka Bot", botLink)]]);
}

function generateTaskId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let id = '';
    for (let i = 0; i < 9; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
    return id;
}

function generateUniqueTaskId() {
    let task_id, attempts = 0;
    do {
        task_id = generateTaskId();
        attempts++;
        if (attempts > 10) break;
    } while (db.prepare(`SELECT id FROM emails WHERE task_id = ?`).get(task_id));
    return task_id;
}

try {
    const missingTaskId = db.prepare(`SELECT id FROM emails WHERE task_id IS NULL`).all();
    if (missingTaskId.length > 0) {
        const updateTaskIdStmt = db.prepare(`UPDATE emails SET task_id = ? WHERE id = ?`);
        for (const row of missingTaskId) updateTaskIdStmt.run(generateUniqueTaskId(), row.id);
        console.log(`✅ Backfill TASK-ID untuk ${missingTaskId.length} data lama`);
    }
} catch (e) { console.log("⚠️ Skip backfill TASK-ID:", e.message); }

// ======================================================
// 🆔 REFERRAL CODE (REPID) HELPERS
// ======================================================
function generateReferralCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
    return code;
}

function generateUniqueReferralCode() {
    let code, attempts = 0;
    do {
        code = generateReferralCode();
        attempts++;
        if (attempts > 20) break;
    } while (db.prepare(`SELECT user_id FROM referral_codes WHERE code = ?`).get(code));
    return code;
}

function getOrCreateReferralCode(userId) {
    const row = db.prepare(`SELECT code FROM referral_codes WHERE user_id = ?`).get(userId);
    if (row) return row.code;
    const code = generateUniqueReferralCode();
    try {
        db.prepare(`INSERT INTO referral_codes (user_id, code, created_at) VALUES (?, ?, ?)`)
            .run(userId, code, new Date().toISOString());
    } catch (e) {
        const row2 = db.prepare(`SELECT code FROM referral_codes WHERE user_id = ?`).get(userId);
        if (row2) return row2.code;
        const code2 = generateUniqueReferralCode();
        db.prepare(`INSERT INTO referral_codes (user_id, code, created_at) VALUES (?, ?, ?)`)
            .run(userId, code2, new Date().toISOString());
        return code2;
    }
    return code;
}

function getReferrerByCode(code) {
    const row = db.prepare(`SELECT user_id FROM referral_codes WHERE code = ?`).get(code);
    return row ? row.user_id : null;
}

// ======================================================
// 🎁 REFERRAL BONUS HELPER — DIBERIKAN SAAT GMAIL TERJUAL
// ======================================================
async function giveReferralBonus(userId, emailData) {
    try {
        const user = getUser(userId);
        if (!user || !user.referred_by) return;
        
        const referrerId = user.referred_by;
        const referrer = getUser(referrerId);
        if (!referrer) return;
        
        addBalance(referrerId, REFERRAL_REWARD);
        
        try {
            await sendToChat(referrerId,
                `🎉 <b>BONUS REFERRAL MASUK!</b>\n` +
                `${SEP}\n\n` +
                `👤 Referral kamu <b>${escapeHtml(user.first_name || '-')}</b> berhasil menjual Gmail!\n` +
                `📧 Gmail: <code>${escapeHtml(emailData.email)}</code>\n` +
                `💰 Bonus: <b>${formatRupiah(REFERRAL_REWARD)}</b> masuk ke saldo Anda!\n\n` +
                `Terus ajak teman untuk dapat bonus lagi! 🚀\n` +
                `${SEP}`
            );
        } catch (e) { console.log('⚠️ Gagal kirim notip referral bonus:', e.message); }

        // 📢 NOTIP KE CHANNEL: BONUS REFERRAL
        try {
            await sendReferralChannelNotif(referrer, user.first_name, emailData);
        } catch (e) {}

        console.log(`[ReferralBonus] Referrer ${referrerId} dapat bonus ${REFERRAL_REWARD} dari user ${userId}`);
    } catch (e) {
        console.log('⚠️ Gagal give referral bonus:', e.message);
    }
}

// 🎁 [GARANSI v1.2] Versi BATCH: beberapa akun cair sekaligus (mis. pembeli beli 4 gmail langsung)
// -> referrer cukup menerima 1 pesan berisi rincian + TOTAL bonus (bukan 4 pesan terpisah)
async function giveReferralBonusBatch(userId, emailList) {
    try {
        const list = (emailList || []).filter(Boolean);
        if (list.length === 0) return;
        const user = getUser(userId);
        if (!user || !user.referred_by) return;

        const referrerId = user.referred_by;
        const referrer = getUser(referrerId);
        if (!referrer) return;

        const totalBonus = REFERRAL_REWARD * list.length;
        addBalance(referrerId, totalBonus);

        try {
            const rows = list.map((em, i) => {
                const bullet = (i === list.length - 1) ? '└' : '├';
                return `${bullet} 📧 <code>${escapeHtml(em.email)}</code>`;
            });
            await sendToChat(referrerId,
                `🎉 <b>BONUS REFERRAL MASUK!</b>\n` +
                `${SEP}\n\n` +
                `👤 Referral kamu <b>${escapeHtml(user.first_name || '-')}</b> menjual <b>${list.length} Gmail!</b>\n` +
                `${rows.join('\n')}\n` +
                `💰 Bonus: <b>${formatRupiah(REFERRAL_REWARD)}</b>/akun\n` +
                `💰 <b>TOTAL: ${formatRupiah(totalBonus)}</b> masuk ke saldo Anda!\n\n` +
                `Terus ajak teman untuk dapat bonus lagi! 🚀\n` +
                `${SEP}`
            );
        } catch (e) { console.log('⚠️ Gagal kirim notip referral bonus:', e.message); }

        // 📢 NOTIP KE CHANNEL (tetap per akun — log penjualan channel)
        for (const em of list) {
            try { await sendReferralChannelNotif(referrer, user.first_name, em); } catch (e) {}
        }

        console.log(`[ReferralBonus] Referrer ${referrerId} dapat bonus ${totalBonus} (${list.length} akun) dari user ${userId}`);
    } catch (e) {
        console.log('⚠️ Gagal give referral bonus (batch):', e.message);
    }
}

// Migration: generate REPID untuk semua user lama yang belum punya
try {
    const usersWithoutCode = db.prepare(`
        SELECT user_id FROM users 
        WHERE user_id NOT IN (SELECT user_id FROM referral_codes)
    `).all();
    if (usersWithoutCode.length > 0) {
        const insertStmt = db.prepare(`INSERT OR IGNORE INTO referral_codes (user_id, code, created_at) VALUES (?, ?, ?)`);
        const insertAll = db.transaction((users) => {
            for (const u of users) {
                let code, attempts = 0;
                do {
                    code = generateReferralCode();
                    attempts++;
                    if (attempts > 10) break;
                } while (db.prepare(`SELECT user_id FROM referral_codes WHERE code = ?`).get(code));
                insertStmt.run(u.user_id, code, new Date().toISOString());
            }
        });
        insertAll(usersWithoutCode);
        console.log(`✅ Backfill REPID untuk ${usersWithoutCode.length} user lama`);
    }
} catch (e) { console.log("⚠️ Skip backfill REPID:", e.message); }

function generateRandomLetters(length) {
    const chars = 'abcdefghijklmnopqrstuvwxyz';
    let result = '';
    for (let i = 0; i < length; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
    return result;
}

function generateRandomDigits(length = 4) {
    let result = '';
    for (let i = 0; i < length; i++) result += Math.floor(Math.random() * 10);
    return result;
}

function generateGmailPassword() {
    const base = GMAIL_PASSWORD || 'prabujaya';
    if (Number(GMAIL_RANDOM_DIGITS_ENABLED) === 1) {
        return `${base}${generateRandomDigits(4)}`;
    }
    return base;
}

// ======================================================
// ======================================================
// 📧 GENERATOR EMAIL TANPA TITIK, TANPA GARIS BAWAH, TANPA ANGKA & TANPA NAMA BELAKANG
// ======================================================
function generateAutoEmail(firstName) {
    const fName = firstName.toLowerCase();
    
    // Prefix & Suffix dari config admin (jika ada)
    const prefix = Number(GMAIL_PREFIX_ENABLED) === 1 ? (GMAIL_PREFIX || '') : '';
    const suffix = Number(GMAIL_SUFFIX_ENABLED) === 1 ? (GMAIL_SUFFIX || '') : '';
    
    // Gabungkan langsung tanpa nama belakang
    let emailUsername = `${prefix}${fName}${suffix}`;
    
    return `${emailUsername}@gmail.com`;
}

function generateUniqueAutoEmail(firstName) {
    let email, attempts = 0;
    do {
        email = generateAutoEmail(firstName);
        attempts++;
        if (attempts > 10) break;
    } while (db.prepare(`SELECT id FROM emails WHERE email = ?`).get(email));
    return email;
}

// ======================================================
// 👤 EKSTRAK NAMA DEPAN DARI EMAIL (HANYA JIKA DIPERLUKAN)
// ======================================================
function generateFirstNameFromEmail(email) {
    const username = email.split('@')[0];
    let cleanName = username;
    
    // Hapus prefix & suffix dari config (jika enabled)
    if (GMAIL_PREFIX && Number(GMAIL_PREFIX_ENABLED) === 1) {
        cleanName = cleanName.replace(new RegExp(`^${GMAIL_PREFIX}`), '');
    }
    if (GMAIL_SUFFIX && Number(GMAIL_SUFFIX_ENABLED) === 1) {
        cleanName = cleanName.replace(new RegExp(`${GMAIL_SUFFIX}$`), '');
    }
    
    // Kapitalisasi huruf pertama
    let firstName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1).toLowerCase();
    
    return firstName || 'User';
}

function sqliteNow() {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function getRemainingSec(takenAt) {
    if (!takenAt) return 0;
    try {
        const iso = takenAt.includes('T') ? takenAt : takenAt.replace(' ', 'T') + 'Z';
        const taken = new Date(iso).getTime();
        if (isNaN(taken)) return 0;
        const elapsed = Math.floor((Date.now() - taken) / 1000);
        return Math.max(0, 3600 - elapsed);
    } catch (e) { return 0; }
}

function formatDuration(sec) {
    if (sec <= 0) return '0 detik';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m > 0) return `${m} menit ${s} detik`;
    return `${s} detik`;
}
// ⬇️ TAMBAHKAN FUNGSI INI ⬇️
function formatAutoJualTime(minutes) {
    if (minutes < 60) return `${minutes} menit`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (hours < 24) {
        return mins > 0 ? `${hours} jam ${mins} menit` : `${hours} jam`;
    }
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (days === 1 && remHours === 0) return '1 hari';
    return remHours > 0 ? `${days} hari ${remHours} jam` : `${days} hari`;
}
function getEmailCreatedMs(createdAt) {
    if (!createdAt) return null;
    try {
        if (typeof createdAt === 'number') {
            return createdAt < 1000000000000 ? createdAt * 1000 : createdAt;
        }
        const iso = createdAt.includes('T') ? createdAt : createdAt.replace(' ', 'T') + 'Z';
        const ms = new Date(iso).getTime();
        return isNaN(ms) ? null : ms;
    } catch (e) { return null; }
}

function generateAndAssignAutoGmail(userId) {
    // 1. Generate nama khusus untuk pembuatan Email
    const emailName = generateLimitlessName(3, 5);
    
    // 2. Generate nama depan yang BERBEDA dari nama email
    let firstName = generateLimitlessName(3, 5);
    while (firstName.toLowerCase() === emailName.toLowerCase()) {
        firstName = generateLimitlessName(3, 5); // Pastikan tidak sama
    }
    
    // 3. Buat email menggunakan emailName
    const email = generateUniqueAutoEmail(emailName);
    
    // Nama belakang dikosongkan
    const lastName = '';
    const birthYear = GMAIL_BIRTH_YEAR || '1998';
    const password = generateGmailPassword();
    const taskId = generateUniqueTaskId();
    const now = sqliteNow();
    
    db.prepare(`
        INSERT INTO emails (task_id, email, password, first_name, last_name, birth_year, status, used_by, task_status, taken_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'used', ?, 'Active', ?, ?)
    `).run(taskId, email, password, firstName, lastName, birthYear, userId, now, now);
    
    const insertId = db.prepare(`SELECT last_insert_rowid() as id`).get().id;
    return {
        id: insertId, task_id: taskId, email, password,
        first_name: firstName, last_name: lastName, birth_year: birthYear,
        status: 'used', used_by: userId, task_status: 'Active', taken_at: now, created_at: now
    };
}

async function reportError(ctx, handlerName, error) {
    console.error(`❌ Error di ${handlerName}:`, error);
    try {
        await sendToChat(ADMIN_ID,
            `🚨 ERROR ${handlerName}\n\n👤 User: ${ctx.from ? ctx.from.id : '-'} (${ctx.from ? ctx.from.first_name : '-'})\n❌ Error: ${error.message}\n\nStack: ${(error.stack || '-').substring(0, 500)}`,
            null, 'admin'
        );
    } catch (e) {}
}

function assignNewGmail(userId) {
    const purgeMs = STOCK_TIME_MINUTES * 60 * 1000;
    const warningMs = STOCK_WARNING_MINUTES * 60 * 1000;
    const nowMs = Date.now();
    // ⚡ [TUNING] Dulu: SELECT * ... ORDER BY RANDOM() = scan+sort SELURUH
    //    tabel stok di SETIAP klik "Setor Akun" (sinkron, memblokir semua
    //    user). Sekarang: ambil maksimal 50 baris saja — pilihan acak tetap
    //    terasa acak, biaya tetap kecil berapapun besar stok.
    const stocks = db.prepare(`SELECT * FROM emails WHERE status = 'available' LIMIT 50`).all();
    for (const s of stocks) {
        const createdMs = getEmailCreatedMs(s.created_at);
        if (!createdMs) {
            db.prepare(`UPDATE emails SET created_at = ? WHERE id = ?`).run(sqliteNow(), s.id);
            const now = sqliteNow();
            db.prepare(`UPDATE emails SET status = 'used', used_by = ?, task_status = 'Active', taken_at = ? WHERE id = ?`).run(userId, now, s.id);
            s.status = 'used'; s.used_by = userId; s.task_status = 'Active'; s.taken_at = now;
            return s;
        }
        const timeLeft = (createdMs + purgeMs) - nowMs;
        if (timeLeft > warningMs) {
            const now = sqliteNow();
            db.prepare(`UPDATE emails SET status = 'used', used_by = ?, task_status = 'Active', taken_at = ? WHERE id = ?`).run(userId, now, s.id);
            s.status = 'used'; s.used_by = userId; s.task_status = 'Active'; s.taken_at = now;
            return s;
        }
    }
    if (stocks.length > 0 && AUTO_GENERATE_ENABLED !== 1) return { expired: true };
    if (AUTO_GENERATE_ENABLED === 1) return generateAndAssignAutoGmail(userId);
    return null;
}

function escapeHtml(str) {
    if (str == null) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// [SPLIT v4.0] maskPaymentForChannel dipindah VERBATIM ke modules/notipgmail.js
function maskPaymentForChannel(payment) { return NOTIP_GMAIL_MOD.maskPaymentForChannel(payment); }

// 📧 SENSOR EMAIL UNTUK NOTIP CHANNEL (misal: ris*****@gmail.com)
// [SPLIT v4.0] maskEmailForChannel dipindah VERBATIM ke modules/notipgmail.js
function maskEmailForChannel(email) { return NOTIP_GMAIL_MOD.maskEmailForChannel(email); }

// ======================================================
// 💎 [PREMIUM NOTIF v1] NOTIP KE CHANNEL: GMAIL TERJUAL
// (DIPAKAI MANUAL & AUTO — tampilan bagus, reward cair)
// ======================================================
// [SPLIT v4.0] sendSoldChannelNotif dipindah VERBATIM ke modules/notipgmail.js
async function sendSoldChannelNotif(emailData) { return NOTIP_GMAIL_MOD.sendSoldChannelNotif(emailData); }

// ======================================================
// 💎 [GARANSI v1.1] NOTIP KE CHANNEL: GARANSI DIKABULKAN
// (reward hangus + gmail dihapus dari stok)
// ======================================================
async function sendGaransiCancelledChannelNotif(emailData, hold) { return NOTIP_GMAIL_MOD.sendGaransiCancelledChannelNotif(emailData, hold); }

// ======================================================
// 💎 [GARANSI v1.2] NOTIP KE CHANNEL: REWARD CAIR (GARANSI SELESAI)
// (garansi berakhir tanpa klaim / Done pembeli / klaim ditolak -> reward masuk saldo worker)
// ======================================================
async function sendGaransiReleasedChannelNotif(emailData, hold) { return NOTIP_GMAIL_MOD.sendGaransiReleasedChannelNotif(emailData, hold); }

// ======================================================
// 💎 [ADMIN AKSI v1] NOTIP KE CHANNEL: ADMIN JUAL & REJECT
// (admin klik 📦 Jual -> akun siap dijual; admin klik ❌ Reject -> akun ditolak + alasan)
// ======================================================
// 🛡️ [ADMIN AKSI v1.1] Guard: modules/notipgmail.js versi LAMA tidak punya fungsi ini.
// Tanpa guard, pemanggilan undefined = TypeError yang diam-diam dimakan catch handler
// -> notip ga muncul TANPA jejak log + refresh list admin ikut ke-skip. Sekarang:
// log jelas di konsol + alur handler lanjut normal.
async function sendJualChannelNotif(emailData) {
    if (typeof NOTIP_GMAIL_MOD.sendJualChannelNotif !== 'function') {
        console.error('⚠️ [NOTIP CHANNEL] modules/notipgmail.js VERSI LAMA (tanpa sendJualChannelNotif) — upload modules/notipgmail.js terbaru lalu restart bot!');
        return;
    }
    return NOTIP_GMAIL_MOD.sendJualChannelNotif(emailData);
}
async function sendRejectedChannelNotif(emailData, reasonText) {
    if (typeof NOTIP_GMAIL_MOD.sendRejectedChannelNotif !== 'function') {
        console.error('⚠️ [NOTIP CHANNEL] modules/notipgmail.js VERSI LAMA (tanpa sendRejectedChannelNotif) — upload modules/notipgmail.js terbaru lalu restart bot!');
        return;
    }
    return NOTIP_GMAIL_MOD.sendRejectedChannelNotif(emailData, reasonText);
}

// ======================================================
// 💎 [PREMIUM NOTIF v1] NOTIP KE CHANNEL: TUGAS BARU DIAMBIL
// (tampilan bagus, worker tag @username/DB, progress bar)
// ======================================================
// [SPLIT v4.0] sendTakenChannelNotif dipindah VERBATIM ke modules/notipgmail.js
async function sendTakenChannelNotif(emailData, fromUser) { return NOTIP_GMAIL_MOD.sendTakenChannelNotif(emailData, fromUser); }

// ======================================================
// 💎 [PREMIUM NOTIF v1] NOTIP KE CHANNEL: BONUS REFERRAL CAIR
// (tampilan bagus, referrer tag @username/DB)
// ======================================================
// [SPLIT v4.0] sendReferralChannelNotif dipindah VERBATIM ke modules/notipgmail.js
async function sendReferralChannelNotif(referrer, workerName, emailData) { return NOTIP_GMAIL_MOD.sendReferralChannelNotif(referrer, workerName, emailData); }

// ======================================================
// 💎 [PREMIUM NOTIF v1] NOTIP PENARIKAN KE CHANNEL (TAMPILAN BAGUS)
// ------------------------------------------------------
// SATU fungsi untuk SEMUA status penarikan (mode):
//   'success'  -> WD otomatis (OKEConnect) sukses ⚡
//   'manual'   -> WD dibayar manual oleh admin 🛠️
//   'failed'   -> WD otomatis gagal, saldo direfund 😥
//   'rejected' -> WD ditolak admin / nomor DANA invalid 🚫
//   'timeout'  -> WD pending >5 menit, auto-refund ⏰
// Fitur: header premium, badge status, nomor DANA di-sensor
// (maskPaymentForChannel), nama worker dari DB, tanggal WIB
// rapi (fmtWibDate), ref & trx provider, tombol Buka Bot.
// ======================================================
function fmtWibDate(dateStr) {
    try {
        let d = dateStr ? new Date(dateStr) : new Date();
        if (isNaN(d.getTime())) d = new Date();
        const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
        const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const wib = new Date(d.getTime() + (7 * 60 * 60 * 1000));
        const hh = String(wib.getUTCHours()).padStart(2, '0');
        const mm = String(wib.getUTCMinutes()).padStart(2, '0');
        return `${days[wib.getUTCDay()]}, ${wib.getUTCDate()} ${months[wib.getUTCMonth()]} ${wib.getUTCFullYear()} • ${hh}:${mm} WIB`;
    } catch (e) {
        return new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    }
}

function getWorkerTagById(userId) {
    try {
        if (userId) {
            const u = getUser(userId);
            if (u && u.username) return `@${escapeHtml(String(u.username))}`;
            if (u && u.first_name) return escapeHtml(String(u.first_name));
        }
    } catch (e) {}
    return `ID:${escapeHtml(String(userId == null ? '-' : userId))}`;
}

// Tag worker dari objek user (ctx.from / row DB) + fallback ID dari DB
function tagFromUserObj(userObj, fallbackId, defaultLabel) {
    try {
        if (userObj && userObj.username) return `@${escapeHtml(String(userObj.username))}`;
        if (userObj && userObj.first_name) return escapeHtml(String(userObj.first_name));
        if (fallbackId) return getWorkerTagById(fallbackId);
    } catch (e) {}
    return escapeHtml(String(defaultLabel || 'Worker'));
}

// [SPLIT v4.0] WD_NOTIF_STYLES dipindah VERBATIM ke modules/notipgmail.js

// [SPLIT v4.0] sendWdChannelNotif dipindah VERBATIM ke modules/notipgmail.js
async function sendWdChannelNotif(wd, opts = {}) { return NOTIP_GMAIL_MOD.sendWdChannelNotif(wd, opts); }

// ======================================================
// 💎 [PREMIUM NOTIF v1] NOTIP REGISTER GMAIL KE CHANNEL
// (TAMPILAN BAGUS) — dipanggil saat worker menyetor /
// konfirmasi akun Gmail selesai diregistrasi (tombol Done).
// ======================================================
// [SPLIT v4.0] sendRegisterGmailChannelNotif dipindah VERBATIM ke modules/notipgmail.js
async function sendRegisterGmailChannelNotif(emailData, workerUser) { return NOTIP_GMAIL_MOD.sendRegisterGmailChannelNotif(emailData, workerUser); }

function formatGmailMessage(emailData) {
    const taskId = emailData.task_id || `#${emailData.id}`;
    const lastNameDisplay = emailData.last_name ? emailData.last_name : '❌ Tidak perlu diisi';
    const remaining = getRemainingSec(emailData.taken_at);
    return `📧 <b>TUGAS REGISTRASI GMAIL</b>\n${SEP}\n🆔 <b>Task-ID:</b> <code>${escapeHtml(taskId)}</code>\n\n📨 <b>Daftarkan akun Gmail dengan</b>\n📋 <b>data di bawah ini & dapatkan</b>\n💰 <b>Reward:</b> 💵 ${formatRupiah(REGISTER_REWARD)} 💵 <b>/ akun</b> ✨\n\n👤 <b>Nama depan:</b> <code>${escapeHtml(emailData.first_name || '-')}</code>\n👥 <b>Nama belakang:</b> <code>${escapeHtml(lastNameDisplay)}</code>\n📧 <b>Email:</b> <code>${escapeHtml(emailData.email)}</code>\n🔑 <b>Password:</b> <code>${escapeHtml(emailData.password)}</code>\n🎂 <b>Tahun lahir:</b> <code>${escapeHtml(emailData.birth_year || '-')}</code>\n\n⏳ <b>Sisa waktu: ${formatDuration(remaining)}</b>\n\n🔐 <b>Gunakan data yang diberikan bot</b>\n📖 <b>& sesuai rules.</b>\n💸 <b>Jika tidak, akun tidak dibayar.</b> ❌\n\n🚨 <b>PERINGATAN:</b> ⚠️\n📵 <b>Jangan ada nomor pemulihan!</b> 🚫\n📭 <b>Jangan ada email pemulihan!</b> 🚫\n⏰ <b>Batas waktu 60 menit!</b>\n❌ <b>Lebih dari itu → Expired</b>\n${SEP}`;
}

function getUser(userId) {
    return db.prepare(`SELECT * FROM users WHERE user_id = ?`).get(userId);
}

function createUser(ctx, referredBy = null) {
    const user = ctx.from;
    const exists = getUser(user.id);
    if (exists) return exists;
    db.prepare(`INSERT INTO users (user_id, username, first_name, balance, referred_by, created_at) VALUES (?, ?, ?, 0, ?, ?)`)
      .run(user.id, user.username || "", user.first_name || "", referredBy, new Date().toISOString());
    return getUser(user.id);
}

function getBalance(userId) {
    const user = db.prepare(`SELECT balance FROM users WHERE user_id = ?`).get(userId);
    return user ? user.balance : 0;
}

function addBalance(userId, amount) {
    db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(amount, userId);
}

function formatRupiah(number) {
    return new Intl.NumberFormat("id-ID", {
        style: "currency", currency: seting.CURRENCY || "IDR", maximumFractionDigits: 0
    }).format(number);
}

// [REFACTOR MENU] infoChannelButton() DIHAPUS — tombol '📢 Info Channel'
// tidak lagi dipakai di layar mana pun (permintaan user, sama seperti bot
// buyer). Link channel tetap tampil sebagai TEKS di pesan-pesan informatif.

function isLiveChatOpen() {
    const hourStr = new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: '2-digit', hour12: false });
    const hour = parseInt(hourStr, 10);
    return hour >= 6 && hour < 22;
}

function getLiveChatClosedMessage(firstName) {
    return `${SEP}\n🚫 <b>LIVE CHAT DITUTUP</b>\n\n` +
           `Halo <b>${escapeHtml(firstName)}</b>! 👋\n\n` +
           `Saat ini Live Chat Admin sedang di luar jam operasional.\n` +
           `🕒 <b>Jam Operasional:</b> 06:00 - 22:00 WIB\n\n` +
           `Silakan hubungi kembali saat jam operasional. Terima kasih! 🙏\n${SEP}`;
}

function extractChannelUsername() {
    if (!INFO_CHANNEL) return null;
    return INFO_CHANNEL.replace(/^https?:\/\/t\.me\//, '').replace(/^@/, '');
}
let CHANNEL_USERNAME = extractChannelUsername();

async function checkChannelMembership(userId, force = false) {
    if (!FORCE_JOIN_ENABLED) return true;
    const chatId = CHANNEL_ID || (CHANNEL_USERNAME ? `@${CHANNEL_USERNAME}` : null);
    if (!chatId) return true;
    // [PERF v3.2] cache hasil cek join: API Telegram (getChatMember) tidak
    // dipanggil di setiap klik tombol lagi. Positif di-cache 5 menit, negatif
    // 30 detik. Tombol "Saya Sudah Join" (gml_check_join) selalu force cek.
    try {
        const __jc = global.__gmlJoinCache = global.__gmlJoinCache || new Map();
        if (!force) {
            const c = __jc.get(userId);
            if (c && (Date.now() - c.ts) < (c.member ? 300000 : 30000)) return c.member;
        }
        const member = await bot.telegram.getChatMember(chatId, userId);
        const isMember = ['member', 'administrator', 'creator'].includes(member.status);
        __jc.set(userId, { ts: Date.now(), member: isMember });
        if (__jc.size > 5000) { const __now = Date.now(); for (const [k, v] of __jc) { if (__now - v.ts > 600000) __jc.delete(k); } }
        return isMember;
    } catch (e) {
        console.log("⚠️ Gagal cek membership channel:", e.message);
        return true;
    }
}

function forceJoinKeyboard() {
    return Markup.inlineKeyboard([
        [Markup.button.url("📢 Join Channel Sekarang", INFO_CHANNEL)],
        [Markup.button.callback("✅ Saya Sudah Join", "gml_check_join")]
    ]);
}

// [PATCH v3.5 TURBO] Jumlah member channel di-cache 5 menit di RAM.
// Dulu: SETIAP buka menu utama gmail (/start, back_to_main, gml_check_join)
// memanggil API Telegram getChatMemberCount dulu (300ms-1.5dtk) SEBELUM menu
// tampil -> ini penyebab utama tombol menu gmail terasa lemot. Angka tetap
// wajar (berubah per menit), cache kunci = chatId (ikut jika admin ganti channel).
let __chanMemberCache = { ts: 0, chatId: null, count: null };
async function getChannelMemberCount() {
    const chatId = CHANNEL_ID || (CHANNEL_USERNAME ? `@${CHANNEL_USERNAME}` : null);
    if (!chatId) return null;
    try {
        if (__chanMemberCache.count !== null && __chanMemberCache.chatId === chatId && (Date.now() - __chanMemberCache.ts) < 300000) {
            return __chanMemberCache.count;
        }
        let count = null;
        if (typeof bot.telegram.getChatMemberCount === 'function') count = await bot.telegram.getChatMemberCount(chatId);
        else if (typeof bot.telegram.getChatMembersCount === 'function') count = await bot.telegram.getChatMembersCount(chatId);
        if (count !== null) __chanMemberCache = { ts: Date.now(), chatId, count };
        return count;
    } catch (e) { return null; }
}

function formatMemberCount(count) {
    if (count === null || count === undefined) return '-';
    return count.toLocaleString('id-ID');
}

// ======================================================
// 🗂️ MAPP: Map Cache untuk smartSend
// ======================================================
const smartSendMap = new Map(); // ✅ pake Map (mapp)

function getSendCache(key) {
    if (!smartSendMap.has(key)) smartSendMap.set(key, {});
    return smartSendMap.get(key);
}

setInterval(() => {
    const now = Date.now();
    for (const [key, val] of smartSendMap) {
        if (val?.ts && (now - val.ts) > 5 * 60 * 1000) smartSendMap.delete(key);
    }
}, 5 * 60 * 1000);

// ======================================================
// 🚀 smartSend - Unified Message Sender (Photo + Text + Edit + Reply)
// ======================================================
async function smartSend(ctx, opts = {}) {
    const {
        text = '',
        photo = null,
        keyboard = null,
        editMode = false,
        bannerType = 'main',
        chatId = null,
        disableNotification = false,
        cacheKey = null
    } = opts;

    if (cacheKey) {
        const cache = getSendCache(cacheKey);
        if (cache.ts && (Date.now() - cache.ts) < 1500) return cache.result || null;
        cache.ts = Date.now();
    }

    // [v9.20 TOMBOL KEYBOARD] Reply keyboard (tombol keyboard ala bot buyer)
    // TIDAK BISA menempel di pesan — editMessageText/editMessageCaption hanya
    // menerima inline keyboard. Kalau keyboard = reply keyboard:
    //   • editMode DIPAKSA kirim pesan BARU -> klik tetap instan (tidak buang
    //     1-3 API call edit yang pasti gagal dulu = anti lemot, anti hang),
    //   • pesan lama yang diklik dihapus di BACKGROUND (tidak menahan kirim
    //     menu baru) supaya chat rapi / anti numpuk,
    //   • keyboard tetap terpasang di HP user (reply_markup ikut di pesan baru).
    // ⚠️ CATATAN FIX v9.20.1: editMode berasal dari destructuring `const`, jadi
    //    TIDAK BOLEH di-reassign (sebelumnya bikin crash "Assignment to
    //    constant variable" saat /start). Pakai variabel lokal `useEdit`.
    let useEdit = editMode;
    const isReplyKb = !!(keyboard && keyboard.reply_markup && Array.isArray(keyboard.reply_markup.keyboard));
    if (isReplyKb) {
        if (useEdit && ctx && ctx.callbackQuery) {
            try { ctx.deleteMessage().catch(() => {}); } catch (e) {}
        }
        useEdit = false;
    }

    // [PATCH v3.5 BANNER-GMAIL] Fallback banner: kalau banner gmail milik sendiri
    // (img_banner_main/withdraw/admin/channel) belum di-set admin, pakai banner
    // toko bersama `global.bannerCache` (banner yang sama dengan notif PPOB,
    // dikelola modules/banner.js) -> notif channel & menu gmail SELALU tampil
    // dengan banner foto tanpa perlu setup tambahan. Kalau admin sudah upload
    // banner gmail sendiri, banner itu yang dipakai (prioritas tetap sama).
    const banner = photo || getBanner(bannerType) || global.bannerCache || '';
    const finalText = text;
    const opts2 = { parse_mode: 'HTML', disable_notification: disableNotification };
    if (keyboard) opts2.reply_markup = keyboard.reply_markup || keyboard;

    const target = chatId || (ctx?.chat?.id);
    if (!target && !ctx) return null;

    let result = null;

    try {
        if (useEdit && ctx?.callbackQuery) {
            // ⚡ [TURBO v9.23 ANTI LEMOT] Pesan yang diklik berupa FOTO (menu banner):
            // editMessageText di pesan foto PASTI gagal ("there is no text in the
            // message to edit") → dulu SETIAP klik menu buang 1 roundtrip Telegram
            // (± 100-300 ms) sebelum fallback jalan. Sekarang dipendekkan:
            //   • foto + tanpa banner  → langsung kirim pesan baru (0 RTT gagal);
            //   • foto + banner        → media/caption saja, edit teks dilewati.
            const __cbPhoto = !!(ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
            if (banner) {
                try {
                    result = await ctx.editMessageMedia(
                        { type: 'photo', media: banner, caption: finalText, parse_mode: 'HTML' },
                        opts2.reply_markup ? { reply_markup: opts2.reply_markup } : undefined
                    );
                } catch (e1) {
                    try { result = await ctx.editMessageCaption(finalText, opts2); }
                    catch (e2) {
                        if (!__cbPhoto) {
                            try { result = await ctx.editMessageText(finalText, opts2); }
                            catch (e3) { result = null; }
                        } else { result = null; }
                    }
                }
            } else if (!__cbPhoto) {
                try { result = await ctx.editMessageText(finalText, opts2); }
                catch (e) { result = null; }
            }

            if (!result) {
                if (banner) {
                    opts2.caption = finalText;
                    try { result = await ctx.replyWithPhoto(banner, opts2); }
                    catch (e) { try { result = await ctx.reply(finalText, opts2); } catch (_) {} }
                } else {
                    try { result = await ctx.reply(finalText, opts2); } catch (_) {}
                }
            }
        } else {
            if (chatId && !ctx) {
                if (banner) {
                    opts2.caption = finalText;
                    try { result = await bot.telegram.sendPhoto(chatId, banner, opts2); }
                    catch (e) { try { result = await bot.telegram.sendMessage(chatId, finalText, opts2); } catch (_) {} }
                } else {
                    try { result = await bot.telegram.sendMessage(chatId, finalText, opts2); } catch (_) {}
                }
            } else if (ctx) {
                if (banner) {
                    opts2.caption = finalText;
                    try { result = await ctx.replyWithPhoto(banner, opts2); }
                    catch (e) { try { result = await ctx.reply(finalText, opts2); } catch (_) {} }
                } else {
                    try { result = await ctx.reply(finalText, opts2); } catch (_) {}
                }
            }
        }
    } catch (err) {
        console.error('[smartSend] Error:', err.message);
    }

    if (cacheKey) {
        const cache = getSendCache(cacheKey);
        cache.result = result;
    }
    return result;
}

const sendNew = (ctx, text, keyboard, bannerType = 'main') =>
    smartSend(ctx, { text, keyboard, editMode: false, bannerType });

const sendEdit = (ctx, text, keyboard, bannerType = 'main') =>
    smartSend(ctx, { text, keyboard, editMode: true, bannerType });

const sendToChat = (chatId, text, keyboard, bannerType = 'main') =>
    smartSend(null, { text, keyboard, chatId, bannerType });
// [SPLIT v4.0] 📢 SUB-MODUL NOTIP CHANNEL GMAIL -> modules/notipgmail.js
// Dipisah VERBATIM dari gmail.js. Dependensi di-inject lewat objek D.
const NOTIP_GMAIL_MOD = require('./notipgmail')({
    // [SPLIT v4.0] S = getter LIVE: nilai dibaca dari let gmail.js SETIAP akses,
    // sehingga perubahan dari menu admin langsung terlihat oleh sub-modul ini.
    S: {
        get enabled() { return NOTIF_CHANNEL_ENABLED; },
        get id() { return NOTIF_CHANNEL_ID; },
        get registerReward() { return REGISTER_REWARD; },
        get referralReward() { return REFERRAL_REWARD; },
        get garansiMinutes() { return getGaransiHoldMinutesLive(); }, // 🛡️ [GARANSI LIVE] utk notip channel — live dari settings
    },
    escapeHtml, formatRupiah, SEP, sendToChat, botLinkKeyboard, fmtWibDate, getWorkerTagById, tagFromUserObj });

// ======================================================
// ⚠️ EMPTY STOCK PROMO HELPER (TANPA QR)
// ======================================================
async function sendEmptyStockPromo(ctx, editMode = false) {
    try {
        const userName = escapeHtml(ctx.from.first_name || "User");
        const botInfo = (bot.botInfo && bot.botInfo.username) ? bot.botInfo : await bot.telegram.getMe(); // [PERF v3.2] pakai botInfo cache, tanpa API call
        const refLink = `https://t.me/${botInfo.username}?start=ref${ctx.from.id}`;
        
        const caption = `${SEP}\n⚠️ <b>STOK GMAIL SEDANG KOSONG</b>\n${SEP}\n\n` +
            `Hai <b>${userName}</b>! 👋\n` +
            `Saat ini stok Gmail masih kosong nih. 😱\n\n` +
            `🔥 <b>Buruan Setor Sekarang!</b>\n` +
            `Mumpung nunggu stok refresh, yuk ajak teman-temanmu gabung pakai link referral mu!\n` +
            `💰 Kamu dapat bonus <b>${formatRupiah(REFERRAL_REWARD)}</b> setiap kali temanmu berhasil menjual Gmail.\n\n` +
            `🔗 <b>Link Referral Kamu:</b>\n<code>${refLink}</code>\n\n` +
            `📢 Jangan lupa join channel info resmi:\n${INFO_CHANNEL}\n${SEP}`;

        if (editMode) { try { await ctx.deleteMessage(); } catch (e) {} }
        return await sendNew(ctx, caption, mainMenu(ctx.from.id));
    } catch (e) { console.log("Error sendEmptyStockPromo:", e.message); }
}

// ======================================================
// MAIN MENU — [v9.20 TOMBOL KEYBOARD] ALA BOT BUYER
// Permintaan user: tombol menu Gmail DISAMAKAN dengan bot buyer = jadi
// TOMBOL KEYBOARD (reply keyboard nempel di keyboard HP), BUKAN lagi
// tombol inline tempel di bawah pesan. Definisi keyboard ada di
// modules/menugmail.js (mainMenu).
// Jalur klik TETAP DUAL-MODE lewat regMenuHandler() di bawah:
//   - bot.hears(text)   -> jalur UTAMA sekarang (tombol keyboard mengirim
//                          teks persis -> handler langsung jalan)
//   - bot.action(gml_*) -> jalur CADANGAN untuk pesan-pesan lama yang
//                          masih membawa tombol inline versi sebelumnya
// Keyboard panel admin & semua submenu TETAP inline (persis pola bot
// buyer: yang jadi reply keyboard hanya MENU UTAMA-nya saja).
// ======================================================
// [SPLIT v4.0] mainMenu dipindah VERBATIM ke modules/menugmail.js
function mainMenu(userId = null) { return MENU_GMAIL_MOD.mainMenu(userId); }

// ======================================================
// [v9.20 TOMBOL KEYBOARD] Pembersih reply keyboard lama -> NO-OP
// DULU (v3.2, menu inline): keyboard lama dihapus paksa dgn trik
// kirim pesan remove_keyboard lalu pesannya dihapus.
// SEKARANG: menu utama Gmail kembali pakai TOMBOL KEYBOARD ala bot
// buyer, jadi keyboard HARUS TETAP ADA di HP user — fungsi ini sengaja
// dibikin no-op (tidak menghapus apa pun) supaya semua pemanggilan
// lama (regMenuHandler, /start, back_to_main) tetap aman tanpa diedit
// satu per satu.
// ======================================================
const __gmlKbCleaned = new Set();
async function cleanupReplyKeyboard(ctx) {
    // [v9.20] NO-OP — keyboard dipertahankan (menu kini tombol keyboard)
    return;
}

// ======================================================
// [v9.20] REGISTRASI MENU DUAL-MODE (keyboard + inline lama)
// 1 tombol menu = 2 jalur akses:
//   - bot.hears(text)   -> jalur UTAMA: tombol keyboard baru (teks persis)
//   - bot.action(action)-> jalur CADANGAN: tombol inline versi lama (gml_*)
// Jalur inline otomatis: answerCbQuery, akhiri live chat
// aktif, lalu jalankan handler.
// Catatan: cleanupReplyKeyboard kini NO-OP (keyboard dipertahankan),
// pemanggilannya dibiarkan demi kompatibilitas.
// ======================================================
function regMenuHandler(text, action, handler) {
    const wrapped = async (ctx) => {
        await cleanupReplyKeyboard(ctx);
        return handler(ctx);
    };
    bot.hears(text, wrapped);
    bot.action(action, async (ctx) => {
        try { await ctx.answerCbQuery(); } catch (e) {}
        try {
            const s = getSession(ctx.from.id);
            if (s && s.liveChat) s.liveChat = false;
        } catch (e) {}
        return wrapped(ctx);
    });
}

// ======================================================
// AUTO WITHDRAW VIA OKECONNECT API
// ======================================================
async function processAutoWithdraw(wdId, userId, amount, paymentRaw) {
    try {
        const wd = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(wdId);
        if (!wd) return { success: false, message: 'Withdrawal tidak ditemukan' };
        if (wd.status !== 'pending') return { success: false, message: 'Sudah diproses' };

        const nomorMatch = paymentRaw.match(/(\+?62|0)8\d{6,13}/);
        if (!nomorMatch) {
            const refundTx = db.transaction(() => {
                db.prepare(`UPDATE withdrawals SET status = 'rejected', api_response = ? WHERE id = ?`).run('Nomor tidak valid', wdId);
                db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(amount, userId);
            });
            refundTx();
            // 💎 [PREMIUM] Notip channel: WD ditolak (nomor DANA invalid)
            await sendWdChannelNotif(wd, { mode: 'rejected', reason: 'Nomor DANA tujuan tidak valid' });
            return { success: false, message: 'Nomor DANA tidak valid' };
        }

        const refId = `WD${wdId}_${Date.now()}`;
        db.prepare(`UPDATE withdrawals SET ref_id = ? WHERE id = ?`).run(refId, wdId);

        await sendToChat(ADMIN_ID,
            `${SEP}\n⏳ <b>MEMPROSES PENARIKAN!</b>\n\n🆔 ID: #${wdId}\n👤 User: ${userId}\n💰 Total: ${formatRupiah(amount)}\n💳 Tujuan: ${paymentRaw}\n\n📡 Memanggil OKEConnect API...\n${SEP}`,
            null, 'admin'
        );

        const response = await okec.transferDana(nomorMatch[0], amount, refId);

        if (response.success) {
            db.prepare(`UPDATE withdrawals SET status = 'approved', api_response = ?, processed_at = ? WHERE id = ?`)
                .run(response.raw, new Date().toISOString(), wdId);

            await sendToChat(userId,
                `${SEP}\n✅ <b>PENARIKAN BERHASIL!</b>\n\n🆔 ID: #${wdId}\n💰 Total: ${formatRupiah(amount)}\n💵 Diterima: ${formatRupiah(amount)}\n💳 Tujuan: ${paymentRaw}\n🔖 Ref ID: <code>${escapeHtml(refId)}</code>\n📝 Trx ID Provider: <code>${escapeHtml(response.trxId || '-')}</code>\n\n✅ Dana telah dikirim otomatis ke dompet DANA Anda.\n${SEP}`,
                null, 'withdraw'
            );

            // 💎 [PREMIUM] Notip channel: WD sukses dibayar otomatis (tampilan bagus)
            await sendWdChannelNotif(wd, { mode: 'success', refId, trxId: response.trxId || '' });
            return { success: true, response };
        } else {
            const refundTx = db.transaction(() => {
                db.prepare(`UPDATE withdrawals SET status = 'rejected', api_response = ?, processed_at = ? WHERE id = ?`)
                    .run(response.raw, new Date().toISOString(), wdId);
                db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(amount, userId);
            });
            refundTx();
            await sendToChat(userId,
                `${SEP}\n❌ <b>PENARIKAN OTOMATIS GAGAL</b>\n\n🆔 ID: #${wdId}\n💰 Saldo ${formatRupiah(amount)} telah dikembalikan ke akunmu.\n🙏 Mohon maaf admin belum melakukan topup\n💡 Silakan coba lagi Nanti\n${SEP}`,
                null, 'withdraw'
            );
            // 💎 [PREMIUM] Notip channel: WD otomatis gagal (refund)
            await sendWdChannelNotif(wd, { mode: 'failed', reason: (response && response.message) ? response.message : 'Transfer otomatis OKEConnect gagal' });
            return { success: false, response, refunded: true };
        }
    } catch (error) {
        console.error('[AutoWithdraw] Error:', error);
        try {
            const refundTx = db.transaction(() => {
                db.prepare(`UPDATE withdrawals SET status = 'rejected', api_response = ?, processed_at = ? WHERE id = ? AND status = 'pending'`)
                    .run(`Error: ${error.message}`, new Date().toISOString(), wdId);
                db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(amount, userId);
            });
            refundTx();
            await sendToChat(userId,
                `${SEP}\n❌ <b>PENARIKAN GAGAL DIPROSES</b>\n\n🆔 ID: #${wdId}\n💰 Saldo ${formatRupiah(amount)} telah dikembalikan ke akunmu.\n📝 Alasan: ${escapeHtml(error.message)}\n\n💡 Silakan coba lagi.\n${SEP}`,
                null, 'withdraw'
            );
            // 💎 [PREMIUM] Notip channel: WD error diproses (refund)
            await sendWdChannelNotif(wd, { mode: 'failed', reason: error.message });
        } catch (refundErr) {
            console.error('[AutoWithdraw] Gagal refund:', refundErr.message);
        }
        return { success: false, error: error.message };
    }
}

// ======================================================
// MIDDLEWARE: BLOKIR USER YANG DIBANNED
// ======================================================
earlyGates.push(async (ctx, next) => {
    if (!gmailOwnsUpdate(ctx)) return next();
    if (!ctx.from) return next();
    if (ctx.from.id === ADMIN_ID) return next();
    const user = getUser(ctx.from.id);
    if (user && user.is_blocked === 1) {
        if (ctx.callbackQuery) {
            try { await ctx.answerCbQuery("🚫 Anda telah diblokir dari bot ini!", { show_alert: true }); } catch (e) {}
        }
        if (ctx.message && ctx.message.text && ctx.message.text.startsWith("/start")) {
            return sendNew(ctx, "🚫 Maaf, Anda telah diblokir dari bot ini dan tidak dapat menggunakan layanan kami.");
        }
        return;
    }
    return next();
});

// ======================================================
// MIDDLEWARE: BOT ON/OFF (MAINTENANCE MODE)
// ======================================================
earlyGates.push(async (ctx, next) => {
    if (!gmailOwnsUpdate(ctx)) return next();
    if (!ctx.from) return next();
    if (ctx.from.id === ADMIN_ID) return next();
    if (BOT_ACTIVE) return next();
    if (ctx.callbackQuery) {
        try { await ctx.answerCbQuery("😢 Bot dimatikan dulu nih, stoknya masih banyak yang belum pada laku. Doain laku ya biar nyala lagi! 🙏", { show_alert: true }); } catch (e) {}
        return;
    }
    if (ctx.message && ctx.message.text && ctx.message.text.startsWith("/start")) {
        return sendNew(ctx, 
            `${SEP}\n😢 <b>BOT DIMATIKAN DULU NIH</b>\n\n` +
            `👋 Halo <b>${escapeHtml(ctx.from.first_name)}</b>!\n\n` +
            `Stoknya masih banyak yang belum pada laku. 😢\n` +
            `Doain laku ya biar bot nyala lagi! 🙏\n\n` +
            `📢 Untuk info terbaru, join channel resmi:\n${INFO_CHANNEL}\n${SEP}`,
            null
        );
    }
    return sendNew(ctx, 
        `${SEP}\n😢 <b>BOT DIMATIKAN DULU NIH</b>\n\n` +
        `Stoknya masih banyak yang belum pada laku.\n` +
        `Doain laku ya biar bot nyala lagi! 🙏\n\n` +
        `📢 Info: ${INFO_CHANNEL}\n${SEP}`
    );
});

// ======================================================
// MIDDLEWARE: FORCE JOIN CHANNEL
// ======================================================
earlyGates.push(async (ctx, next) => {
    if (!gmailOwnsUpdate(ctx)) return next();
    if (!ctx.from) return next();
    if (ctx.from.id === ADMIN_ID) return next();
    if (!FORCE_JOIN_ENABLED) return next();
    if (ctx.callbackQuery && ctx.callbackQuery.data === 'gml_check_join') return next();
    try {
        const isMember = await checkChannelMembership(ctx.from.id);
        if (isMember) return next();
        const text = `${SEP}\n🔒 <b>JOIN CHANNEL DULU!</b>\n\n👋 Halo <b>${escapeHtml(ctx.from.first_name)}</b>!\n\nUntuk menggunakan bot ini, Anda <b>wajib</b> join channel resmi kami terlebih dahulu.\n\n📢 <b>Channel:</b> ${INFO_CHANNEL}\n\n👇 Silakan klik tombol di bawah untuk join, lalu tekan tombol <b>"Saya Sudah Join"</b> untuk verifikasi.\n${SEP}`;
        if (ctx.callbackQuery) {
            try { await ctx.answerCbQuery("⚠️ Anda belum join channel!", { show_alert: true }); } catch (e) {}
            try { await sendEdit(ctx, text, forceJoinKeyboard()); return; }
            catch (e) { return sendNew(ctx, text, forceJoinKeyboard()); }
        }
        return sendNew(ctx, text, forceJoinKeyboard());
    } catch (e) {
        console.log("⚠️ Force join check error:", e.message);
        return next();
    }
});

bot.action('gml_check_join', async (ctx) => {
    try {
        const isMember = await checkChannelMembership(ctx.from.id, true); // [PERF v3.2] force cek langsung
        if (isMember) {
            await ctx.answerCbQuery("✅ Verifikasi berhasil! Selamat datang!");
            createUser(ctx);
            const balance = getBalance(ctx.from.id);
            const totalUsers = { total: getTotalUsersCached() }; // ⚡ cache 60 dtk (anti full-scan tiap menu)
            const stockInfoText = getStockInfoText();
            const dateTimeInfo = getCurrentDateTimeInfo();
            const ratesText = getRatesText();
            const userUsername = ctx.from.username ? `@${escapeHtml(ctx.from.username)}` : '❌ Tidak ada';
            const caption = `${SEP}\n✅ <b>VERIFIKASI BERHASIL!</b>\n\n👋 <b>Halo ${escapeHtml(ctx.from.first_name)}!</b>\n\n${dateTimeInfo.text}\n\n🆔 <b>ID User:</b> <code>${ctx.from.id}</code>\n📛 <b>Username:</b> ${userUsername}\n👥 <b>Total Pengguna Bot:</b> ${totalUsers.total} orang\n\n🤖 Selamat datang di <b>Bot Gmail</b>\n\n${ratesText}\n\n📋 Kerjakan tugas yang tersedia\n💰 Dapatkan reward setelah disetujui admin\n👥 Ajak teman (Bonus ${formatRupiah(REFERRAL_REWARD)}/teman)\n\n💰 <b>Saldo kamu:</b> ${formatRupiah(balance)}\n\n${stockInfoText}\n\n⬇️ <b>Silakan pilih menu di bawah.</b>\n${SEP}`;
            await sendEdit(ctx, caption, mainMenu(ctx.from.id));
        } else {
            await ctx.answerCbQuery("❌ Anda belum join channel! Join dulu, lalu tekan tombol ini lagi.", { show_alert: true });
        }
    } catch (e) {
        await ctx.answerCbQuery("⚠️ Terjadi kesalahan, coba lagi.", { show_alert: true });
    }
});

// ======================================================
// LIVE CHAT MIDDLEWARE
// ======================================================
bot.use(async (ctx, next) => {
    if (!ctx.from || !ctx.message || !ctx.message.text) return next();
    const text = ctx.message.text.trim();
    const session = getSession(ctx.from.id);

    if (ctx.from.id === ADMIN_ID) {
        if (session.adminReplyTarget) {
            if (text.startsWith('/')) {
                if (text.toLowerCase() === '/cancel') {
                    session.adminReplyTarget = null;
                    await sendNew(ctx, "❌ Balasan dibatalkan.", null, 'admin');
                    return;
                }
                return next();
            }
            const targetUserId = session.adminReplyTarget;
            session.adminReplyTarget = null;
            try {
                await sendToChat(targetUserId,
                    `${SEP}\n💬 <b>BALASAN ADMIN</b>\n\n${escapeHtml(text)}\n${SEP}`,
                    Markup.inlineKeyboard([[Markup.button.callback("💬 Balas Admin", "usr_reply_prompt")]])
                );
                const confirmMsg = await sendNew(ctx, "✅ <i>Terkirim ke user...</i>", null, 'admin');
                setTimeout(() => ctx.deleteMessage(confirmMsg.message_id).catch(() => {}), 3000);
            } catch (e) { await sendNew(ctx, `❌ Gagal mengirim: ${e.message}`, null, 'admin'); }
            return;
        }
        if (ctx.message.reply_to_message) {
            const replyMsgId = ctx.message.reply_to_message.message_id;
            const targetUserId = adminReplyMap.get(replyMsgId);
            if (targetUserId) {
                try {
                    await sendToChat(targetUserId,
                        `${SEP}\n💬 <b>BALASAN ADMIN</b>\n\n${escapeHtml(text)}\n${SEP}`,
                        Markup.inlineKeyboard([[Markup.button.callback("💬 Balas Admin", "usr_reply_prompt")]])
                    );
                    const confirmMsg = await sendNew(ctx, "✅ <i>Terkirim ke user...</i>", null, 'admin');
                    setTimeout(() => ctx.deleteMessage(confirmMsg.message_id).catch(() => {}), 3000);
                    if (adminReplyMap.size > 100) {
                        const oldestKey = adminReplyMap.keys().next().value;
                        adminReplyMap.delete(oldestKey);
                    }
                } catch (e) { await sendNew(ctx, `❌ Gagal mengirim: ${e.message}`, null, 'admin'); }
                return;
            }
        }
        if (text.startsWith('/reply')) return next();
    }

    if (session.liveChat && ctx.from.id !== ADMIN_ID) {
        if (text.toLowerCase() === '/endchat') {
            session.liveChat = false;
            await sendNew(ctx, "✅ Sesi live chat diakhiri.", mainMenu(ctx.from.id));
            await sendToChat(ADMIN_ID, `${SEP}\n❌ <b>LIVE CHAT DIKHIRI OLEH USER</b>\n👤 ${escapeHtml(ctx.from.first_name)} (<code>${ctx.from.id}</code>)\n${SEP}`, null, 'admin');
            return;
        }
        if (text.startsWith('/')) return next();
        const menuButtons = ["📧 Setor Akun Gmail", "💸 Withdraw", "📜 Riwayat WD", "🛒 Beli Gmail", "📜 Riwayat Setor", "👥 Ajak teman", "👤 My Account", "📜 Rules", "🛠️ Admin Panel", "💬 Live Chat Admin", "ℹ️ Info"];
        if (menuButtons.includes(text)) {
            session.liveChat = false;
            await sendNew(ctx, "ℹ️ Live chat diakhiri otomatis.", null);
            return next();
        }
        try {
            const sentMsg = await sendToChat(ADMIN_ID,
                `${SEP}\n💬 <b>PESAN DARI USER</b>\n👤 ${escapeHtml(ctx.from.first_name)} (<code>${ctx.from.id}</code>)\n📛 ${ctx.from.username ? '@' + escapeHtml(ctx.from.username) : '❌ Tidak ada'}\n\n${escapeHtml(text)}\n${SEP}`,
                Markup.inlineKeyboard([
                    [Markup.button.callback("💬 Balas User", `adm_reply:${ctx.from.id}`)],
                    [Markup.button.callback("🚫 Blokir User", `adm_block:${ctx.from.id}`), Markup.button.callback("❌ Tutup Sesi", `admin_end_chat:${ctx.from.id}`)]
                ]),
                'admin'
            );
            adminReplyMap.set(sentMsg.message_id, ctx.from.id);
            const delMsg = await sendNew(ctx, "✅ <i>Terkirim ke Admin...</i>", null);
            setTimeout(() => ctx.deleteMessage(delMsg.message_id).catch(() => {}), 3000);
        } catch (e) { await sendNew(ctx, "❌ Gagal mengirim pesan. Coba lagi.", null); }
        return;
    }
    return next();
});

// ======================================================
// START
// ======================================================
global.gmailStartHandler = async (ctx, showMenu) => {
    try {
        let referredBy = null;
        const startPayload = ctx.startPayload;
        const existingUser = getUser(ctx.from.id);
        
        getOrCreateReferralCode(ctx.from.id);

        if (startPayload) {
            if (startPayload.startsWith('ref')) {
                const refId = Number(startPayload.substring(3));
                if (refId && Number.isInteger(refId) && refId !== ctx.from.id) {
                    const referrer = getUser(refId);
                    if (referrer) {
                        referredBy = refId;
                        const isNew = !existingUser;
                        
                        try {
                            db.prepare(`INSERT INTO referral_clicks (code, referrer_id, clicker_id, clicker_name, clicker_username, is_new_user, clicked_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
                                .run(`ref${refId}`, refId, ctx.from.id, ctx.from.first_name || '', ctx.from.username || '', isNew ? 1 : 0, new Date().toISOString());
                        } catch (e) { console.log('⚠️ Gagal record referral click:', e.message); }
                        
                        try {
                            const clickerName = ctx.from.first_name || 'Seseorang';
                            const clickerUsername = ctx.from.username ? `@${ctx.from.username}` : '❌ Tidak ada';
                            await sendToChat(refId,
                                `${SEP}\n🔔 <b>LINK REFERRAL KAMU DIKLIK!</b>\n\n` +
                                `Seseorang baru saja klik link referral kamu! 👀\n\n` +
                                `👤 Nama: <b>${escapeHtml(clickerName)}</b>\n` +
                                `📛 Username: ${clickerUsername}\n` +
                                `🆔 ID: <code>${ctx.from.id}</code>\n` +
                                `📌 Status: ${isNew ? '🆕 User Baru' : '👥 User Lama (sudah terdaftar)'}\n\n` +
                                (isNew 
                                    ? `💰 Kamu akan mendapat bonus <b>${formatRupiah(REFERRAL_REWARD)}</b> SETIAP KALI user ini berhasil menjual Gmail!\n\n📌 Bonus tidak langsung diberikan, melainkan setiap Gmail yang berhasil terjual.`
                                    : `⚠️ User sudah terdaftar sebelumnya.\n${SEP}`)
                            );
                        } catch (e) { console.log('⚠️ Gagal kirim notip klik:', e.message); }
                    }
                }
            } else {
                const refId = NaN; // format numerik dinonaktifkan (dipakai modul OTP)
                if (Number.isInteger(refId) && refId !== ctx.from.id) {
                    const referrer = getUser(refId);
                    if (referrer && !existingUser) {
                        referredBy = refId;
                        try {
                            db.prepare(`INSERT INTO referral_clicks (code, referrer_id, clicker_id, clicker_name, clicker_username, is_new_user, clicked_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
                                .run(String(refId), refId, ctx.from.id, ctx.from.first_name || '', ctx.from.username || '', 1, new Date().toISOString());
                        } catch (e) {}
                        
                        try {
                            await sendToChat(refId,
                                `${SEP}\n🔔 <b>LINK REFERRAL KAMU DIKLIK!</b>\n\n` +
                                `Seseorang baru saja bergabung menggunakan link referral kamu!\n` +
                                `💰 Kamu akan mendapat bonus <b>${formatRupiah(REFERRAL_REWARD)}</b> SETIAP KALI user ini berhasil menjual Gmail!\n\n` +
                                `📌 Bonus diberikan otomatis setiap Gmail terjual.\n${SEP}`
                            );
                        } catch (e) {}
                    }
                }
            }
        }
        createUser(ctx, referredBy);
        const balance = getBalance(ctx.from.id);
        const totalUsers = { total: getTotalUsersCached() }; // ⚡ cache 60 dtk (anti full-scan tiap menu)
        const channelMembers = await getChannelMemberCount();
        const channelText = channelMembers !== null ? `\n📢 <b>Member Channel: ${formatMemberCount(channelMembers)} orang</b>` : '';
        const stockInfoText = getStockInfoText();
        const dateTimeInfo = getCurrentDateTimeInfo();
        const ratesText = getRatesText();
        const uptimeText = getBotUptimeText();
        const userUsername = ctx.from.username ? `@${escapeHtml(ctx.from.username)}` : '❌ Tidak ada';
        const vpsCountdownText = getVpsCountdownText();
        let h2hSaldoText = "";
        if (ctx.from.id === ADMIN_ID) {
            // 🛡️ [FIX CEKSALDO v2] tampilkan juga status gagal + alasan singkat
            // (dulu "Memuat..." terus tanpa info kalau fetch gagal)
            if (globalH2HBalance !== null) {
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> ${formatRupiah(globalH2HBalance)}`;
            } else if (globalH2HBalanceError) {
                const shortReason = String(globalH2HBalanceError.reason || '').slice(0, 90);
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> ❌ Gagal\n↳ <i>${escapeHtml(shortReason)}</i>`;
            } else {
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> Memuat...`;
            }
        }
        const caption = ` <blockquote>
👋 <b>Halo, ${escapeHtml(ctx.from.first_name)}</b>!
🔥 <b>BuatGmail-PastiCuan</b> 🔥

💌 <b>Mau penghasilan tambahan?</b>
💰 <b>Yuk, mulai dari Buat Gmail!</b>
🚀 <b>Kerja simpel, peluang cuan terbuka lebar!</b>
🤝 <b>Gabung sekarang dan mulai kumpulkan cuanmu!</b>

👤 <b>Info Akun</b>
🆔 <b>ID User:</b> <code>${ctx.from.id}</code>
📛 <b>Username:</b> ${userUsername}
💰 <b>Balance:</b> ${formatRupiah(balance)}${h2hSaldoText}
${gmailDibuatLine(ctx.from.id)}🤖 <b>Versi Bot saat ini:</b> <code>${escapeHtml(typeof global.getBotVersion === 'function' ? global.getBotVersion() : 'v9.19')}</code>
</blockquote>`;
       if (showMenu) {
            await cleanupReplyKeyboard(ctx); // [v3.2] hapus reply keyboard lama (menu sekarang inline)
            await sendNew(ctx, caption, mainMenu(ctx.from.id));
        }
    } catch (error) { await reportError(ctx, "start", error); }
};
global.showGmailMenu = async (ctx) => { try { await global.gmailStartHandler(ctx, true); } catch (e) { console.error('[MERGER] showGmailMenu:', e.message); } };

// ======================================================
// ?? KEMBALI KE MENU UTAMA (INLINE BUTTON HANDLER)
// ======================================================
bot.action("back_to_main", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        
        const session = getSession(ctx.from.id);
        session.liveChat = false;
        session.withdrawing = false;
        session.withdrawStep = null;
        session.wdAmount = null;
        session.wdNumber = null;
        session.submitTask = null;
        
        // Reset semua session admin
        session.adminAddGmail = false;
        session.adminAddTask = false;
        session.adminBroadcast = false;
        session.adminSaldoFlow = null;
        session.adminCekSaldoUser = false;
        session.adminCekReferral = false;
        session.adminListLogs = false;
        session.adminTestTransfer = null;
        session.adminSetStockTime = null;
        session.setRewardInput = null;
        session.setGmailConfigInput = null;
        session.adminSetAutoJualTime = false;
        session.adminSetVps = null;
        session.adminSetBanner = false;
        session.adminSetBackupTime = false;
        session.adminSetJoinChannel = false;
        session.adminSetNotifChannel = false;
        session.adminSetAutoBcInterval = false;
        session.adminSetAutoBcText = false;
        
        // [PATCH v3.5 TURBO] hapus menu lama di BACKGROUND (tidak menahan render
        // menu baru; dulu await di sini menambah 200-500ms per klik Menu Utama)
        try { ctx.deleteMessage().catch(() => {}); } catch (e) {}
        
        createUser(ctx);
        const balance = getBalance(ctx.from.id);
        const totalUsers = { total: getTotalUsersCached() }; // ⚡ cache 60 dtk (anti full-scan tiap menu)
        const channelMembers = await getChannelMemberCount();
        const channelText = channelMembers !== null ? `\n📢 <b>Member Channel: ${formatMemberCount(channelMembers)} orang</b>` : '';
        const stockInfoText = getStockInfoText();
        const dateTimeInfo = getCurrentDateTimeInfo();
        const ratesText = getRatesText();
        const uptimeText = getBotUptimeText();
        const userUsername = ctx.from.username ? `@${escapeHtml(ctx.from.username)}` : '❌ Tidak ada';
        const vpsCountdownText = getVpsCountdownText();
        const isAdmin = ctx.from.id === ADMIN_ID;
        let h2hSaldoText = "";
        if (isAdmin) {
            // 🛡️ [FIX CEKSALDO v2] idem — panel kedua juga tampil alasan singkat saat gagal
            if (globalH2HBalance !== null) {
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> ${formatRupiah(globalH2HBalance)}`;
            } else if (globalH2HBalanceError) {
                const shortReason = String(globalH2HBalanceError.reason || '').slice(0, 90);
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> ❌ Gagal\n↳ <i>${escapeHtml(shortReason)}</i>`;
            } else {
                h2hSaldoText = `\n📡 <b>Balance H2H:</b> Memuat...`;
            }
        }
        
        const caption = ` <blockquote>
👋 <b>Halo, ${escapeHtml(ctx.from.first_name)}</b>!
🔥 <b>BuatGmail-PastiCuan</b> 🔥

💌 <b>Mau penghasilan tambahan?</b>
💰 <b>Yuk, mulai dari Buat Gmail!</b>
🚀 <b>Kerja simpel, peluang cuan terbuka lebar!</b>
🤝 <b>Gabung sekarang dan mulai kumpulkan cuanmu!</b>

👤 <b>Info Akun</b>
🆔 <b>ID User:</b> <code>${ctx.from.id}</code>
📛 <b>Username:</b> ${userUsername}
💰 <b>Balance:</b> ${formatRupiah(balance)}${h2hSaldoText}
${gmailDibuatLine(ctx.from.id)}🤖 <b>Versi Bot saat ini:</b> <code>${escapeHtml(typeof global.getBotVersion === 'function' ? global.getBotVersion() : 'v9.19')}</code>
</blockquote>`;

        await cleanupReplyKeyboard(ctx); // [v3.2] hapus reply keyboard lama (menu sekarang inline)
        await sendNew(ctx, caption, mainMenu(ctx.from.id), isAdmin ? 'admin' : 'main');
    } catch (error) { 
        await reportError(ctx, "back_to_main", error); 
    }
});

// ======================================================
// LIVE CHAT ADMIN (USER ONLY)
// ======================================================
regMenuHandler("💬 Live Chat Admin", "gml_livechat", async (ctx) => {
    if (ctx.from.id === ADMIN_ID) return;
    try {
        createUser(ctx);
        if (!LIVE_CHAT_ENABLED) return sendNew(ctx, "ℹ️ Maaf, fitur Live Chat Admin sedang dinonaktifkan sementara oleh Admin.");
        if (!isLiveChatOpen()) return sendNew(ctx, getLiveChatClosedMessage(ctx.from.first_name), mainMenu(ctx.from.id));
        const session = getSession(ctx.from.id);
        session.liveChat = true;
        const caption = `${SEP}\n💬 <b>LIVE CHAT ADMIN</b>\n\nHalo <b>${escapeHtml(ctx.from.first_name)}</b>! 👋\n\n Anda sekarang terhubung dengan Admin.\n💬 Silakan ketik pesan Anda.\n Admin akan membalas sesegera mungkin.\n\n⚠️ <b>Ketik /endchat</b> atau klik tombol di bawah\nuntuk mengakhiri sesi live chat.\n\nℹ️ Jika Anda menekan tombol menu lain,\nlive chat akan otomatis berakhir.\n${SEP}`;
        await sendNew(ctx, caption, Markup.inlineKeyboard([
            [Markup.button.callback("❌ Akhiri Live Chat", "end_livechat")],
            [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
        ]));
        const adminMsg = await sendToChat(ADMIN_ID,
            `${SEP}\n💬 <b>LIVE CHAT BARU</b>\n\n👤 User: <b>${escapeHtml(ctx.from.first_name)}</b>\n🆔 ID: <code>${ctx.from.id}</code>\n📛 Username: ${ctx.from.username ? '@' + escapeHtml(ctx.from.username) : '❌ Tidak ada'}\n\n💡 Klik tombol di bawah untuk membalas user.\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("💬 Balas User", `adm_reply:${ctx.from.id}`)],
                [Markup.button.callback("🚫 Blokir User", `adm_block:${ctx.from.id}`), Markup.button.callback("❌ Tutup Sesi", `admin_end_chat:${ctx.from.id}`)]
            ]),
            'admin'
        );
        adminReplyMap.set(adminMsg.message_id, ctx.from.id);
    } catch (error) { await reportError(ctx, "Live Chat Start", error); }
});

bot.action("end_livechat", async (ctx) => {
    if (ctx.from.id === ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.liveChat = false;
        await ctx.answerCbQuery("❌ Live chat diakhiri");
        await ctx.deleteMessage().catch(() => {});
        await sendNew(ctx, `${SEP}\n✅ <b>Sesi live chat telah diakhiri.</b>\n\nTerima kasih telah menghubungi Admin. 👋\nJika butuh bantuan lagi, silakan mulai live chat baru.\n${SEP}`, mainMenu(ctx.from.id));
        await sendToChat(ADMIN_ID, `${SEP}\n❌ <b>LIVE CHAT DIKHIRI OLEH USER</b>\n👤 ${escapeHtml(ctx.from.first_name)} (<code>${ctx.from.id}</code>)\n${SEP}`, null, 'admin');
    } catch (e) {}
});

bot.action(/^admin_end_chat:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const userId = Number(ctx.match[1]);
        const session = getSession(userId);
        session.liveChat = false;
        await ctx.answerCbQuery("✅ Sesi ditutup");
        await sendEdit(ctx, `${SEP}\n✅ <b>Sesi live chat ditutup oleh Admin.</b>\n👤 User: <code>${userId}</code>\n${SEP}`, null, 'admin');
        await sendToChat(userId, `${SEP}\n❌ <b>Admin telah menutup sesi live chat.</b>\n\nJika butuh bantuan lagi, silakan mulai live chat baru. 👋\n${SEP}`, mainMenu(userId));
    } catch (e) {}
});

bot.action(/^adm_reply:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const userId = Number(ctx.match[1]);
        const session = getSession(ctx.from.id);
        session.adminReplyTarget = userId;
        await ctx.answerCbQuery("💬 Ketik balasan Anda sekarang");
        await sendNew(ctx, `💬 <i>Anda akan membalas User (<code>${userId}</code>).\nSilakan ketik pesan Anda di bawah ini.\n\nKetik /cancel untuk membatalkan.</i>`, null, 'admin');
    } catch (e) { await ctx.answerCbQuery("❌ Gagal: " + e.message); }
});

bot.action("usr_reply_prompt", async (ctx) => {
    if (ctx.from.id === ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await ctx.deleteMessage().catch(() => {});
        const promptMsg = await sendNew(ctx, "⌨️ <i>Silakan kirimkan pesan Anda kepada Admin sekarang...</i>", null);
        setTimeout(() => ctx.deleteMessage(promptMsg.message_id).catch(() => {}), 5000);
    } catch (e) {}
});

bot.action(/^adm_block:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const userId = Number(ctx.match[1]);
        const user = getUser(userId);
        if (!user) return ctx.answerCbQuery("❌ User tidak ditemukan.", { show_alert: true });
        db.prepare(`UPDATE users SET is_blocked = 1 WHERE user_id = ?`).run(userId);
        const session = getSession(userId);
        session.liveChat = false;
        await ctx.answerCbQuery("🚫 User berhasil diblokir");
        await sendEdit(ctx, `${SEP}\n🚫 <b>USER DIBLOKIR</b>\n👤 ${escapeHtml(user.first_name)} (<code>${userId}</code>)\n\nUser ini tidak dapat menggunakan bot lagi sampai Anda melakukan unblock.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("✅ Unblock User", `adm_unblock:${userId}`)]]), 'admin');
        await sendToChat(userId, `${SEP}\n🚫 <b>ANDA TELAS DIBLOKIR ADMIN</b>\n\nAkses Anda ke bot ini telah dinonaktifkan.\nJika merasa ini adalah kesalahan, silakan hubungi admin melalui channel resmi.\n${SEP}`);
    } catch (e) { await ctx.answerCbQuery("❌ Gagal: " + e.message, { show_alert: true }); }
});

bot.action(/^adm_unblock:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const userId = Number(ctx.match[1]);
        const user = getUser(userId);
        if (!user) return ctx.answerCbQuery("❌ User tidak ditemukan.", { show_alert: true });
        db.prepare(`UPDATE users SET is_blocked = 0 WHERE user_id = ?`).run(userId);
        await ctx.answerCbQuery("✅ User berhasil di-unblock");
        await sendEdit(ctx, `${SEP}\n✅ <b>USER DI-UNBLOCK</b>\n👤 ${escapeHtml(user.first_name)} (<code>${userId}</code>)\n\nUser sekarang dapat menggunakan bot kembali.\n${SEP}`, null, 'admin');
        await sendToChat(userId, `${SEP}\n✅ <b>Akses Anda telah dikembalikan.</b>\n\nAnda dapat menggunakan bot kembali. 👋\n${SEP}`, mainMenu(userId));
    } catch (e) { await ctx.answerCbQuery("❌ Gagal: " + e.message, { show_alert: true }); }
});

bot.command("endchat", async (ctx) => {
    const session = getSession(ctx.from.id);
    if (session.liveChat) {
        session.liveChat = false;
        await sendNew(ctx, "✅ Sesi live chat diakhiri.", mainMenu(ctx.from.id));
        if (ctx.from.id !== ADMIN_ID) {
            await sendToChat(ADMIN_ID, `${SEP}\n❌ <b>LIVE CHAT DIKHIRI OLEH USER</b>\n👤 ${escapeHtml(ctx.from.first_name)} (<code>${ctx.from.id}</code>)\n${SEP}`, null, 'admin');
        }
    } else { await sendNew(ctx, "ℹ️ Anda tidak sedang dalam sesi live chat."); }
});

bot.command("reply", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const text = ctx.message.text;
        const parts = text.split(/\s+/);
        const userId = Number(parts[1]);
        const message = parts.slice(2).join(' ').trim();
        if (!userId || !message) return sendNew(ctx, "❌ Format salah!\n\nGunakan: <code>/reply &lt;user_id&gt; &lt;pesan&gt;</code>\nContoh: <code>/reply 123456789 Halo, ada yang bisa dibantu?</code>", null, 'admin');
        const user = getUser(userId);
        if (!user) return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin');
        const userSession = getSession(userId);
        if (!userSession.liveChat) {
            userSession.liveChat = true;
            await sendToChat(userId, `${SEP}\n💬 <b>ADMIN MEMULAI LIVE CHAT</b>\n\nAdmin telah memulai sesi chat dengan Anda.\n💬 Silakan balas pesan admin.\n\n⚠️ Ketik /endchat untuk mengakhiri.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Akhiri Live Chat", "end_livechat")]]));
        }
        await sendToChat(userId, `${SEP}\n💬 <b>BALASAN ADMIN</b>\n\n${escapeHtml(message)}\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("💬 Balas Admin", "usr_reply_prompt")]]));
        const confirmMsg = await sendNew(ctx, `✅ <i>Terkirim ke ${escapeHtml(user.first_name)}...</i>`, null, 'admin');
        setTimeout(() => ctx.deleteMessage(confirmMsg.message_id).catch(() => {}), 3000);
    } catch (e) { await sendNew(ctx, `❌ Gagal: ${e.message}`, null, 'admin'); }
});

// ======================================================
// 🖥️ COMMAND /vps — CEK STATUS VPS
// ======================================================
bot.command("vps", async (ctx) => {
    try {
        createUser(ctx);
        const info = getVpsCountdownInfo();
        let text = `${SEP}\n🖥️ <b>STATUS VPS SERVER</b>\n\n`;
        text += `📛 Nama: <code>${escapeHtml(VPS_NAME)}</code>\n`;

        if (!VPS_EXPIRY) {
            text += `📅 Expirasi: <b>Belum diatur</b>\n`;
        } else if (info) {
            text += `📅 Tanggal Exp: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n\n`;
            if (info.expired) {
                text += `🔴 <b>STATUS: EXPIRED</b> ⚠️\n\n`;
                text += `⚠️ VPS sudah kadaluarsa!\n`;
                text += `Silakan hubungi Admin untuk perpanjangan.`;
            } else {
                text += `🟢 <b>STATUS: AKTIF</b> ✅\n\n`;
                text += `⏰ <b>HITUNG MUNDUR:</b>\n`;
                text += `   📅 <b>${info.days}</b> hari\n`;
                text += `   🕐 <b>${info.hours}</b> jam\n`;
                text += `   🕐 <b>${info.minutes}</b> menit\n`;
                text += `   🕐 <b>${info.seconds}</b> detik\n`;
            }
        }
        text += `\n${SEP}`;
        await sendNew(ctx, text, mainMenu(ctx.from.id));
    } catch (error) {
        await reportError(ctx, "vps command", error);
    }
});

// ======================================================
// REGISTER AKUN GMAIL
// ======================================================
regMenuHandler("📧 Setor Akun Gmail", "gml_setor", async (ctx) => {
    try {
        createUser(ctx);
        const emailData = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND task_status = 'Active'`).get(ctx.from.id);
        if (emailData) {
            const remaining = getRemainingSec(emailData.taken_at);
            if (remaining <= 0) {
                const oldTaskId = emailData.task_id || `#${emailData.id}`;
                db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`).run(emailData.id);
                const newEmail = assignNewGmail(ctx.from.id);
                if (!newEmail) return await sendEmptyStockPromo(ctx, false);
                if (newEmail.expired) return await sendEmptyStockPromo(ctx, false);
                sendTakenChannelNotif(newEmail, ctx.from);
                await sendNew(ctx, `${SEP}\n⏰ WAKTU HABIS\n\nTugas registrasi sebelumnya (TASK-ID: ${oldTaskId}) telah dibatalkan dan dikembalikan ke stok karena melebihi batas 60 menit.\n\nBerikut tugas baru untuk Anda:\n${SEP}`);
                return sendNew(ctx, formatGmailMessage(newEmail), Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
            }
            const taskId = emailData.task_id || `#${emailData.id}`;
            const lastNameDisplay = emailData.last_name ? emailData.last_name : '❌ Tidak perlu diisi';
            const text = `${SEP}\n⚠️ <b>Anda sudah memiliki registrasi yang masih aktif</b> 🔔\n🆔 <b>(TASK-ID:</b> <code>${escapeHtml(taskId)}</code>).\n${SEP}\n📌 <b>Silakan selesaikan atau batalkan registrasi</b>\n📌 <b>terlebih dahulu.</b>\n📨 <b>Daftarkan akun Gmail menggunakan data</b>\n📋 <b>di bawah ini Dan dapatkan</b> 💵 ${formatRupiah(REGISTER_REWARD)} 💵\n💰 <b>untuk setiap akun.</b> ✨\n\n👤 <b>Nama depan:</b> <code>${escapeHtml(emailData.first_name || '-')}</code>\n👥 <b>Nama belakang:</b> <code>${escapeHtml(lastNameDisplay)}</code>\n📧 <b>Email:</b> <code>${escapeHtml(emailData.email)}</code>\n🔑 <b>Password:</b> <code>${escapeHtml(emailData.password)}</code>\n🎂 <b>Tahun lahir:</b> <code>${escapeHtml(emailData.birth_year || '-')}</code>\n\n⏳ <b>Sisa waktu: ${formatDuration(remaining)}</b>\n\n🔐 <b>Pastikan untuk menggunakan data yang</b>\n📖 <b>Sudah ditentukan dan sesuai rules,</b>\n💸 <b>jika tidak akun tidak akan dibayar.</b> ❌\n\n🚨 <b>PERINGATAN:</b> ⚠️\n⏰ <b>Jika waktu habis, tugas akan dibatalkan</b>\n${SEP}`;
            return sendNew(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
        }
        const newEmail = assignNewGmail(ctx.from.id);
        if (!newEmail) return await sendEmptyStockPromo(ctx, false);
        if (newEmail.expired) return await sendEmptyStockPromo(ctx, false);
        sendTakenChannelNotif(newEmail, ctx.from);
        return sendNew(ctx, formatGmailMessage(newEmail), Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
    } catch (error) { await reportError(ctx, "Register", error); }
});

// ======================================================
// RIWAYAT SETOR GMAIL
// ======================================================
const ITEMS_PER_PAGE = 5;

// ⚡ [TUNING] COUNT user di-cache 60 dtk (dulu: full scan tabel users di
//    SETIAP menu utama dibuka — makin banyak user = makin lambat semua menu).
let __totalUsersCache = { val: null, ts: 0 };
function getTotalUsersCached() {
    try {
        const __now = Date.now();
        if (__totalUsersCache.val !== null && (__now - __totalUsersCache.ts) < 60000) return __totalUsersCache.val;
        const row = db.prepare(`SELECT COUNT(*) as total FROM users`).get();
        __totalUsersCache = { val: (row && row.total) || 0, ts: __now };
        return __totalUsersCache.val;
    } catch (e) { return (__totalUsersCache && __totalUsersCache.val) || 0; }
}

function formatSetorHistory(userId, page = 1) {
    const offset = (page - 1) * ITEMS_PER_PAGE;
    const emails = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND status = 'used' ORDER BY id DESC LIMIT ? OFFSET ?`).all(userId, ITEMS_PER_PAGE, offset);
    const total = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE used_by = ? AND status = 'used'`).get(userId).c;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));

    // ===== HITUNG TOTAL PER STATUS (⚡ [TUNING] 6 query -> 1 GROUP BY) =====
    const __byStatus = {};
    for (const r of db.prepare(`SELECT task_status, COUNT(*) as c FROM emails WHERE used_by = ? AND status = 'used' GROUP BY task_status`).all(userId)) {
        __byStatus[r.task_status || ''] = r.c;
    }
    const sedangDijual = __byStatus['Checking'] || 0;
    const rejected = __byStatus['Rejected'] || 0;
    const sudahTerjual = (__byStatus['Approved'] || 0) + (__byStatus['SoldBuyer'] || 0) + (__byStatus['GaransiHold'] || 0);
    const pending = __byStatus['Pending'] || 0;
    const active = __byStatus['Active'] || 0;

    if (total === 0) return { empty: true, text: `${SEP}\n📭 <b>RIWAYAT SETOR GMAIL</b>\n\nAnda belum memiliki riwayat setor Gmail.\n${SEP}`, page, totalPages, total };

    let text = `${SEP}\n📜 <b>RIWAYAT SETOR GMAIL</b>\n\n`;
    text += `📊 Total: <b>${total}</b> akun | Halaman: <b>${page}/${totalPages}</b>\n`;
    text += `${SEP}\n`;
    text += `📋 <b>RINGKASAN STATUS</b>\n`;
    text += `🟢 <b>Active: ${active} akun</b>\n`;
    text += `⏳ <b>Menunggu Pemeriksaan: ${pending} akun</b>\n`;
    text += `🔍 <b>Sedang Dijual Menunggu Pembeli: ${sedangDijual} akun</b>\n`;
    text += `❌ <b>Rejected: ${rejected} akun</b>\n`;
    text += `✅ <b>Sudah Terjual: ${sudahTerjual} akun</b>\n`;
    text += `${SEP}\n\n`;

    for (const e of emails) {
        let statusEmoji = 'ℹ️', statusLabel = e.task_status || 'Unknown';
        if (e.task_status === 'Active') { statusEmoji = '🟢'; statusLabel = 'Active'; }
        else if (e.task_status === 'Pending') { statusEmoji = '⏳'; statusLabel = 'Menunggu Pemeriksaan'; }
        else if (e.task_status === 'Checking') { statusEmoji = '🔍'; statusLabel = 'Sedang Dijual Menunggu Pembeli'; }
        else if (e.task_status === 'Approved') { statusEmoji = '✅'; statusLabel = 'Sudah Terjual'; }
        else if (e.task_status === 'SoldBuyer') { statusEmoji = '✅'; statusLabel = 'Sudah Terjual'; }
        else if (e.task_status === 'GaransiHold') { statusEmoji = '🛡️'; statusLabel = `Sudah Terjual (Garansi ${getGaransiHoldMinutesLive()} Menit)`; } // 🛡️ [GARANSI DINAMIS v3] ikut setting admin, bukan hardcode 60
        else if (e.task_status === 'Rejected') { statusEmoji = '❌'; statusLabel = 'Rejected'; }
        text += `${statusEmoji} <b>#${e.id}</b> | <code>${escapeHtml(e.task_id || '-')}</code>\n📧 Email: <code>${escapeHtml(e.email)}</code>\n📆 Status: <b>${statusLabel}</b>\n\n`;
    }
    text += `${SEP}`;
    return { empty: false, text, page, totalPages, total };
}

function setorHistoryKeyboard(page, totalPages) {
    const buttons = [];
    const navRow = [];
    if (page > 1) navRow.push(Markup.button.callback("⬅️ Sebelumnya", `setor_page:${page - 1}`));
    navRow.push(Markup.button.callback(`📄 ${page}/${totalPages}`, "noop"));
    if (page < totalPages) navRow.push(Markup.button.callback("Berikutnya ➡️", `setor_page:${page + 1}`));
    if (navRow.length > 1) buttons.push(navRow);
    buttons.push([Markup.button.callback("🔄 Refresh Riwayat", "refresh_history")]);
    buttons.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
    buttons.push([Markup.button.callback("🏠 Menu Utama", "back_to_main")]);
    return Markup.inlineKeyboard(buttons);
}
regMenuHandler("📜 Riwayat Setor", "gml_riwayat_setor", async (ctx) => {
    try {
        createUser(ctx);
        const session = getSession(ctx.from.id);
        session.setorPage = 1;
        const result = formatSetorHistory(ctx.from.id, 1);
        await sendNew(ctx, result.text, setorHistoryKeyboard(1, result.totalPages));
    } catch (error) { await reportError(ctx, "Riwayat Setor", error); }
});

bot.action("refresh_history", async (ctx) => {
    try {
        await ctx.answerCbQuery("🔄 Riwayat diperbarui");
        const session = getSession(ctx.from.id);
        const page = session.setorPage || 1;
        const result = formatSetorHistory(ctx.from.id, page);
        await sendEdit(ctx, result.text, setorHistoryKeyboard(page, result.totalPages));
    } catch (error) { await reportError(ctx, "refresh_history", error); }
});

bot.action(/^setor_page:(\d+)$/, async (ctx) => {
    try {
        const page = Number(ctx.match[1]);
        const session = getSession(ctx.from.id);
        session.setorPage = page;
        await ctx.answerCbQuery(`📄 Halaman ${page}`);
        const result = formatSetorHistory(ctx.from.id, page);
        await sendEdit(ctx, result.text, setorHistoryKeyboard(page, result.totalPages));
    } catch (error) { await reportError(ctx, "setor_page", error); }
});

bot.action("noop", async (ctx) => { await ctx.answerCbQuery(); });

// ======================================================
// RIWAYAT WITHDRAW
// ======================================================
function formatWdHistory(userId, filter = 'all', page = 1) {
    let query = `SELECT * FROM withdrawals WHERE user_id = ?`;
    const params = [userId];
    if (filter === 'pending') query += ` AND status = 'pending'`;
    else if (filter === 'approved') query += ` AND status = 'approved'`;
    else if (filter === 'rejected') query += ` AND status = 'rejected'`;
    const countQuery = query.replace('SELECT *', 'SELECT COUNT(*) as c');
    const total = db.prepare(countQuery).get(...params).c;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
    query += ` ORDER BY id DESC LIMIT ? OFFSET ?`;
    params.push(ITEMS_PER_PAGE, (page - 1) * ITEMS_PER_PAGE);
    const wds = db.prepare(query).all(...params);
    const filterLabel = { all: 'Semua', pending: 'Pending', approved: 'Dibayar', rejected: 'Ditolak' }[filter] || 'Semua';
    const allWds = db.prepare(`SELECT status, COUNT(*) as c, COALESCE(SUM(amount),0) as total FROM withdrawals WHERE user_id = ? GROUP BY status`).all(userId);
    const stats = { pending: 0, approved: 0, rejected: 0, timeout: 0 };
    let totalWithdrawn = 0;
    for (const s of allWds) {
        if (stats[s.status] !== undefined) stats[s.status] = s.c;
        if (s.status === 'approved') totalWithdrawn = s.total;
    }
    if (total === 0) return { empty: true, text: `${SEP}\n📭 <b>RIWAYAT PENARIKAN (${filterLabel})</b>\n\n📊 <b>Ringkasan:</b>\n⏳ Pending: ${stats.pending} | ✅ Dibayar: ${stats.approved}\n❌ Ditolak: ${stats.rejected} | ⏰ Timeout: ${stats.timeout}\n💰 Total Ditarik: ${formatRupiah(totalWithdrawn)}\n${SEP}\n\nTidak ada data penarikan dengan status "${filterLabel}".\n\n💡 Klik tombol 💸 Withdraw di menu utama untuk melakukan penarikan.\n${SEP}`, filter, page, totalPages, total };
    let text = `${SEP}\n📜 <b>RIWAYAT PENARIKAN (${filterLabel})</b>\n\n📊 <b>Ringkasan:</b>\n⏳ Pending: ${stats.pending} | ✅ Dibayar: ${stats.approved}\n❌ Ditolak: ${stats.rejected} | ⏰ Timeout: ${stats.timeout}\n💰 Total Ditarik: ${formatRupiah(totalWithdrawn)}\n${SEP}\n\n📄 Halaman: <b>${page}/${totalPages}</b> | Total: <b>${total}</b> data\n\n`;
    for (const wd of wds) {
        let statusEmoji = 'ℹ️', statusText = 'Unknown';
        if (wd.status === 'pending') { statusEmoji = '⏳'; statusText = 'Pending'; }
        else if (wd.status === 'approved') { statusEmoji = '✅'; statusText = 'Dibayar'; }
        else if (wd.status === 'rejected') { statusEmoji = '❌'; statusText = 'Ditolak'; }
        else if (wd.status === 'timeout') { statusEmoji = '⏰'; statusText = 'Timeout (Refund)'; }
        const date = new Date(wd.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        // ✅ SENSOR NOMOR DANA DI RIWAYAT WD
        const maskedPayment = maskPaymentForChannel(wd.payment);
        text += `${statusEmoji} <b>#${wd.id}</b> • <b>${statusText}</b>\n   💰 Total: ${formatRupiah(wd.amount)}\n   💳 Tujuan: <code>${escapeHtml(maskedPayment)}</code>\n   📆 Tanggal: ${date}\n\n`;
    }
    text += `💡 Gunakan tombol di bawah untuk filter,\n✅ Navigasi halaman, atau refresh.\n${SEP}`;
    return { empty: false, text, filter, page, totalPages, total };
}

function wdHistoryKeyboard(filter, page, totalPages) {
    const buttons = [];
    const navRow = [];
    if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `wd_page:${filter}:${page - 1}`));
    navRow.push(Markup.button.callback(`📄 ${page}/${totalPages}`, "noop"));
    if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `wd_page:${filter}:${page + 1}`));
    if (navRow.length > 1) buttons.push(navRow);
    buttons.push([Markup.button.callback("🔄 Refresh", "refresh_wd_history")]);
    buttons.push([Markup.button.callback((filter === 'all' ? '◉ ' : '○ ') + 'Semua', "wd_filter:all"), Markup.button.callback((filter === 'pending' ? '◉ ' : '○ ') + 'Pending', "wd_filter:pending")]);
    buttons.push([Markup.button.callback((filter === 'approved' ? '◉ ' : '○ ') + 'Dibayar', "wd_filter:approved"), Markup.button.callback((filter === 'rejected' ? '◉ ' : '○ ') + 'Ditolak', "wd_filter:rejected")]);
    buttons.push([Markup.button.callback("🏠 Menu Utama", "back_to_main")]);
    return Markup.inlineKeyboard(buttons);
}

regMenuHandler("📜 Riwayat WD", "gml_riwayat_wd", async (ctx) => {
    try {
        createUser(ctx);
        const session = getSession(ctx.from.id);
        session.wdFilter = 'all'; session.wdPage = 1;
        const result = formatWdHistory(ctx.from.id, 'all', 1);
        await sendNew(ctx, result.text, wdHistoryKeyboard('all', 1, result.totalPages));
    } catch (error) { await reportError(ctx, "Riwayat WD", error); }
});

bot.action("refresh_wd_history", async (ctx) => {
    try {
        await ctx.answerCbQuery("🔄 Riwayat diperbarui");
        const session = getSession(ctx.from.id);
        const filter = session.wdFilter || 'all';
        const page = session.wdPage || 1;
        const result = formatWdHistory(ctx.from.id, filter, page);
        await sendEdit(ctx, result.text, wdHistoryKeyboard(filter, page, result.totalPages));
    } catch (error) { await reportError(ctx, "refresh_wd_history", error); }
});

bot.action(/^wd_filter:(all|pending|approved|rejected)$/, async (ctx) => {
    try {
        const filter = ctx.match[1];
        await ctx.answerCbQuery(`🔍 Filter: ${filter}`);
        const session = getSession(ctx.from.id);
        session.wdFilter = filter; session.wdPage = 1;
        const result = formatWdHistory(ctx.from.id, filter, 1);
        await sendEdit(ctx, result.text, wdHistoryKeyboard(filter, 1, result.totalPages));
    } catch (error) { await reportError(ctx, "wd_filter", error); }
});

bot.action(/^wd_page:(all|pending|approved|rejected):(\d+)$/, async (ctx) => {
    try {
        const filter = ctx.match[1];
        const page = Number(ctx.match[2]);
        await ctx.answerCbQuery(`📄 Halaman ${page}`);
        const session = getSession(ctx.from.id);
        session.wdFilter = filter; session.wdPage = page;
        const result = formatWdHistory(ctx.from.id, filter, page);
        await sendEdit(ctx, result.text, wdHistoryKeyboard(filter, page, result.totalPages));
    } catch (error) { await reportError(ctx, "wd_page", error); }
});

bot.action("refresh_status", async (ctx) => {
    try {
        await ctx.answerCbQuery("🔄 Status diperbarui");
        const emailData = db.prepare(`SELECT * FROM emails WHERE used_by = ? ORDER BY id DESC LIMIT 1`).get(ctx.from.id);
        if (!emailData) return sendEdit(ctx, "❌ Tidak ada tugas.\nSilakan klik \"📧 Setor Akun Gmail\"\nuntuk mengambil tugas baru.");
        if (emailData.task_status === 'Active' && emailData.taken_at) {
            const remaining = getRemainingSec(emailData.taken_at);
            if (remaining <= 0) {
                const oldTaskId = emailData.task_id || `#${emailData.id}`;
                db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`).run(emailData.id);
                return sendEdit(ctx, `${SEP}\n⏰ <b>WAKTU HABIS</b>\n${SEP}\n\nTugas registrasi\n(TASK-ID: ${oldTaskId})\n❌ Telah dibatalkan & dikembalikan\n↳ ke stok (melebihi 10 menit).\n\nSilakan klik "📧 Setor Akun Gmail"\n👉 untuk mengambil tugas baru.\n${SEP}`);
            }
        }
        const taskId = emailData.task_id || `#${emailData.id}`;
        const lastNameDisplay = emailData.last_name ? emailData.last_name : '❌ Tidak perlu diisi';
        let text = `${SEP}\n📋 <b>STATUS REGISTRASI GMAIL</b>\n🔖 TASK-ID: <code>${escapeHtml(taskId)}</code>\n\n👤 Nama depan: <code>${escapeHtml(emailData.first_name || '-')}</code>\n👤 Nama belakang: <code>${escapeHtml(lastNameDisplay)}</code>\n📧 Email: <code>${escapeHtml(emailData.email)}</code>\n🔑 Password: <code>${escapeHtml(emailData.password)}</code>\n📅 Tahun lahir: <code>${escapeHtml(emailData.birth_year || '-')}</code>\n\n`;
        let keyboard = [];
        if (emailData.task_status === 'Active') {
            const remaining = getRemainingSec(emailData.taken_at);
            text += `🟢 Status: <b>Active</b>\n⏳ Sisa waktu: <b>${formatDuration(remaining)}</b>\n\nSilakan selesaikan pendaftaran lalu klik Done.`;
            keyboard.push([Markup.button.callback("✅ Done", "done_reg")]);
            keyboard.push([Markup.button.callback("❌ Batalkan Tugas", "cancel_task")]);
        } else if (emailData.task_status === 'Pending') {
            text += `⏳ Status: <b>Menunggu Pemeriksaan</b>\n\nAkun menunggu verifikasi admin.\n🔄 Dalam ${AUTO_JUAL_MINUTES} menit, otomatis berubah menjadi "Sedang Dijual".\n\n💡 Anda bisa mengambil tugas baru sambil menunggu!`;
            keyboard.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
            keyboard.push([Markup.button.callback("🔄 Refresh Status", "refresh_status")]);
        } else if (emailData.task_status === 'Checking') {
            text += `🔍 Status: <b>Sedang Dijual Menunggu Pembeli</b>\n\n📦 Akun Anda sudah masuk ke Bot Buyer dan siap dijual.\n💰 Reward akan masuk otomatis setelah terjual.\n\n💡 Anda bisa mengambil tugas baru sambil menunggu!`;
            keyboard.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
            keyboard.push([Markup.button.callback("🔄 Refresh Status", "refresh_status")]);
        } else if (emailData.task_status === 'Approved') {
            text += `✅ Status: <b>Sudah Terjual</b>\n\nSelamat! Saldo reward sudah masuk.`;
            keyboard.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
        } else if (emailData.task_status === 'GaransiHold') {
            text += `🛡️ Status: <b>Sudah Terjual — Masa Garansi Pembeli</b>\n\n💰 Reward ditahan dulu selama <b>${getGaransiHoldMinutesLive()} menit</b> sebagai garansi pembeli.\n✅ Jika pembeli Done / tidak minta garansi, reward otomatis masuk saldo.`;
            keyboard.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
        } else if (emailData.task_status === 'Rejected') {
            text += `❌ Status: <b>Rejected</b>\n\nPendaftaran ditolak.`;
            keyboard.push([Markup.button.callback("📝 Ambil Tugas Baru", "new_task")]);
        }
        text += `\n${SEP}`;
        keyboard.push([Markup.button.callback("🏠 Menu Utama", "back_to_main")]);
        if (keyboard.length === 0) keyboard.push([Markup.button.callback("🔄 Refresh", "refresh_status")]);
        await sendEdit(ctx, text, Markup.inlineKeyboard(keyboard));
    } catch (error) {
        await reportError(ctx, "refresh_status", error);
        await ctx.answerCbQuery("⚠️ Terjadi kesalahan", { show_alert: true });
    }
});

bot.action("done_reg", async (ctx) => {
    try {
        const emailData = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND task_status = 'Active'`).get(ctx.from.id);
        if (!emailData) return ctx.answerCbQuery("Tugas aktif tidak ditemukan.", { show_alert: true });
        if (emailData.taken_at) {
            const remaining = getRemainingSec(emailData.taken_at);
            if (remaining <= 0) {
                db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`).run(emailData.id);
                return ctx.answerCbQuery("⏰ Waktu habis! Tugas telah dikembalikan ke stok. Silakan ambil tugas baru.", { show_alert: true });
            }
        }
        const nowPending = sqliteNow();
        db.prepare(`UPDATE emails SET task_status = 'Pending', pending_at = ? WHERE id = ?`).run(nowPending, emailData.id);
        await ctx.answerCbQuery("✅ Dikonfirmasi! Akun sedang menunggu pemeriksaan.");
        await sendEdit(ctx,
            `${SEP}\n✅ <b>Tugas Dikonfirmasi!</b>\n\n🔖 ID: <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n📧 Email: <code>${escapeHtml(emailData.email)}</code>\n🔄 Status: <b>Menunggu Pemeriksaan</b>\n\n⏳ Akunmu masuk antrian pemeriksaan.\n🔄 Kurang Dalam <b>${formatAutoJualTime(AUTO_JUAL_MINUTES)}</b>, status akan otomatis berubah\n🙏 menjadi Sedang Dijual Menunggu Pembeli.\n\n💰 Saldo <b>${formatRupiah(REGISTER_REWARD)}</b> akan masuk otomatis\n✅ Setelah akun terjual.\n\n💡 Kamu bisa ambil tugas baru sekarang!\n\n📢 Jangan lupa join channel info resmi:\n👌🏻 ${INFO_CHANNEL}\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("📝 Ambil Tugas Baru", "new_task")],
                [Markup.button.callback("🔄 Refresh Status", "refresh_status")],
                [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
            ])
        );
        try {
            await sendToChat(ADMIN_ID,
                `${SEP}\n📥 <b>KONFIRMASI REGISTRASI GMAIL</b>\n\n🔖 TASK-ID: <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n🆔 ID Gmail: #${emailData.id}\n👤 User: ${ctx.from.id} (${ctx.from.first_name})\n📧 Email: <code>${escapeHtml(emailData.email)}</code>\n🔑 Password: <code>${escapeHtml(emailData.password)}</code>\n👤 Nama: ${escapeHtml(emailData.first_name || '-')} ${escapeHtml(emailData.last_name || '')}\n\n✅ Status: Menunggu Pemeriksaan\n\n👉 Cek di Admin Panel -> List Pending\n${SEP}`,
                Markup.inlineKeyboard([
                    [Markup.button.callback("📦 Jual", `ap_jual:${emailData.id}`), Markup.button.callback("❌ Reject", `ap_reject:${emailData.id}`)]
                ]),
                'admin'
            );
        } catch (e) {}
        // 📢 [PREMIUM] NOTIP KE CHANNEL: REGISTER GMAIL BARU (tampilan bagus)
        await sendRegisterGmailChannelNotif(emailData, ctx.from);
    } catch (error) { await reportError(ctx, "done_reg", error); }
});
bot.action("cancel_reg", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n❌ <b>KONFIRMASI DIBATALKAN</b>\n${SEP}\n\nAnda masih berstatus 'Active'.\nKlik "📧 Setor Akun Gmail"\nuntuk melihat detail akun.\n${SEP}`, mainMenu(ctx.from.id));
    } catch (error) { await reportError(ctx, "cancel_reg", error); }
});

bot.action("cancel_task", async (ctx) => {
    try {
        const emailData = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND task_status = 'Active'`).get(ctx.from.id);
        if (!emailData) return ctx.answerCbQuery("Tugas aktif tidak ditemukan.", { show_alert: true });
        const taskId = emailData.task_id || `#${emailData.id}`;
        db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`).run(emailData.id);
        await ctx.answerCbQuery("Tugas berhasil dibatalkan & dikembalikan ke stok.", { show_alert: true });
        const cancelText = `${SEP}\n❌ <b>TUGAS DIBATALKAN</b>\n${SEP}\n\n🆔 Task: ${taskId}\n❌ Akun dikembalikan ke stok.\n\n👉 Silakan klik "📧 Setor Akun Gmail"\n↳ untuk mengambil tugas baru.\n${SEP}`;
        try {
            await sendEdit(ctx, cancelText, Markup.inlineKeyboard([[Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
        } catch (editError) {
            try { await sendNew(ctx, cancelText, Markup.inlineKeyboard([[Markup.button.callback("🏠 Menu Utama", "back_to_main")]])); }
            catch (_) {}
        }
    } catch (error) { await reportError(ctx, "cancel_task", error); }
});

bot.action("new_task", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        const activeEmail = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND task_status = 'Active'`).get(ctx.from.id);
        if (activeEmail) return ctx.answerCbQuery("⚠️ Anda masih punya tugas aktif. Selesaikan/batalkan dulu.", { show_alert: true });
        const newEmail = assignNewGmail(ctx.from.id);
        if (!newEmail) return await sendEmptyStockPromo(ctx, true);
        if (newEmail.expired) return await sendEmptyStockPromo(ctx, true);
        sendTakenChannelNotif(newEmail, ctx.from);
        await sendEdit(ctx, formatGmailMessage(newEmail), Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
    } catch (error) { await reportError(ctx, "new_task", error); }
});

// ======================================================
// AUTO CANCEL 10 MENIT
// ======================================================
setInterval(() => {
    try {
        const now = sqliteNow();
        // ⚡ [TUNING] kolom spesifik (dulu SELECT * — tarik semua kolom sia-sia)
        const expiredEmails = db.prepare(`SELECT id, email, task_id, used_by FROM emails WHERE task_status = 'Active' AND taken_at IS NOT NULL AND datetime(taken_at, '+60 minutes') < datetime(?)`).all(now);
        if (expiredEmails.length > 0) {
            const resetStmt = db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`);
            const resetAll = db.transaction((emails) => { for (const email of emails) resetStmt.run(email.id); });
            resetAll(expiredEmails);
            for (const email of expiredEmails) {
                sendToChat(email.used_by, `${SEP}\n⏰ <b>WAKTU HABIS</b>\n${SEP}\n\nAnda tidak menyelesaikan\npendaftaran dalam 60 menit.\n\n📧 Akun: ${email.email}\n🆔 Task: ${email.task_id || '#' + email.id}\n❌ Tugas dibatalkan & akun\n↳ dikembalikan ke stok.\n\n👉 Klik "📧 Setor Akun Gmail"\n↳ untuk mengambil tugas baru.\n${SEP}`).catch(() => {});
            }
            console.log(`[Auto-Cancel] ${expiredEmails.length} gmail dikembalikan ke stok karena timeout.`);
        }
    } catch (error) { console.error("❌ Error di auto-cancel:", error); }
}, 30 * 1000);

// ======================================================
// AUTO-JUAL: Pending → Checking
// ======================================================
setInterval(() => {
    try {
        if (!AUTO_JUAL_ENABLED) return;
        const nowMs = Date.now();
        const thresholdMs = AUTO_JUAL_MINUTES * 60 * 1000;
        // ⚡ [TUNING] kolom spesifik + hanya yang sudah lewat batas waktu
        //    (dulu: SEMUA row Pending ditarik tiap 30 dtk lalu disaring di JS)
        const pendingEmails = db.prepare(`SELECT id, email, used_by, pending_at FROM emails WHERE task_status = 'Pending' AND pending_at IS NOT NULL`).all();
        const toJual = [];
        for (const e of pendingEmails) {
            const pendingMs = getEmailCreatedMs(e.pending_at);
            if (pendingMs && (nowMs - pendingMs) >= thresholdMs) toJual.push(e);
        }
        if (toJual.length === 0) return;
        const updateStmt = db.prepare(`UPDATE emails SET task_status = 'Checking' WHERE id = ?`);
        const updateAll = db.transaction(() => { for (const r of toJual) updateStmt.run(r.id); });
        updateAll();
        for (const e of toJual) {
            if (e.used_by) {
                sendToChat(e.used_by, `${SEP}\n🔍 <b>STATUS UPDATE OTOMATIS</b>\n\nAkun Gmail <code>${escapeHtml(e.email)}</code>\nKini berstatus: <b>"Sedang Dijual Menunggu Pembeli"</b>\n\n⏱️ Otomatis diproses setelah ${AUTO_JUAL_MINUTES} menit menunggu pemeriksaan.\nMohon tunggu hingga ada pembeli.\n${SEP}`).catch(() => {});
            }
        }
        sendToChat(ADMIN_ID, `${SEP}\n🔄 <b>AUTO-JUAL OTOMATIS</b>\n\n✅ <b>${toJual.length} Gmail</b> berpindah dari <b>Pending → Sedang Dijual</b>.\n${SEP}`, null, 'admin').catch(() => {});
        console.log(`[Auto-Jual] ${toJual.length} email Pending → Checking otomatis.`);
    } catch (err) { console.error('❌ Error Auto-Jual worker:', err); }
}, 30 * 1000);

// ======================================================
// STOCK INFO HELPERS
// ======================================================
let __stockInfoCache = null, __stockInfoCacheTs = 0; // ⚡ cache menu stok

function getStockInfoForMenu() {
    // ⚡ [TUNING ANTI-LELAG MENU] cache RAM 3 detik.
    //    Dulu: SETIAP menu utama dibuka = scan seluruh stok + parse tanggal
    //    per baris (sinkron) -> menu makin lambat saat stok banyak & saat
    //    banyak user online. Semua user melihat hitungan yang sama, jadi
    //    1 hitungan per 3 detik cukup & tetap akurat.
    const __t0 = Date.now();
    if (__stockInfoCache && (__t0 - __stockInfoCacheTs) < 3000) return __stockInfoCache;
    try {
        const available = db.prepare(`SELECT COUNT(*) AS total FROM emails WHERE status = 'available'`).get();
        const stocks = db.prepare(`SELECT created_at FROM emails WHERE status = 'available' AND created_at IS NOT NULL AND created_at != ''`).all();
        let countdownText = "Tidak ada stok tersedia";
        let warningCount = 0;
        let minTimeLeftMs = null;
        if (stocks.length > 0) {
            let minTimeLeft = Infinity;
            const nowMs = Date.now();
            const purgeMs = STOCK_TIME_MINUTES * 60 * 1000;
            const warningMs = STOCK_WARNING_MINUTES * 60 * 1000;
            for (const s of stocks) {
                const createdMs = getEmailCreatedMs(s.created_at);
                if (createdMs) {
                    const timeLeft = (createdMs + purgeMs) - nowMs;
                    if (timeLeft < minTimeLeft) { minTimeLeft = timeLeft; minTimeLeftMs = timeLeft; }
                    if (timeLeft <= warningMs) warningCount++;
                }
            }
            if (minTimeLeft !== Infinity) {
                const totalSeconds = Math.max(0, Math.floor(minTimeLeft / 1000));
                const hours = Math.floor(totalSeconds / 3600);
                const minutes = Math.floor((totalSeconds % 3600) / 60);
                const seconds = totalSeconds % 60;
                countdownText = hours > 0 ? `${hours} jam ${minutes} menit ${seconds} detik` : `${minutes} menit ${seconds} detik`;
            }
        }
        const safeStock = Math.max(0, available.total - warningCount);
        const __result = { available: available.total, safeStock, warningCount, countdown: countdownText, minTimeLeftMs, isLow: warningCount > 0 };
        __stockInfoCache = __result; __stockInfoCacheTs = Date.now();
        return __result;
    } catch (e) {
        return { available: 0, safeStock: 0, warningCount: 0, countdown: "Tidak ada stok", minTimeLeftMs: null, isLow: false };
    }
}

function getStockInfoText() {
    if (Number(AUTO_GENERATE_ENABLED) === 1) return "";
    const info = getStockInfoForMenu();
    let stockEmoji = "📦";
    if (info.available === 0) stockEmoji = "❌";
    else if (info.isLow) stockEmoji = "⚠️";
    else if (info.safeStock <= 5) stockEmoji = "📉";
    else stockEmoji = "✅";
    let text = `📦 <b>Stok Gmail: ${info.available} akun</b> ${stockEmoji}`;
    if (info.available > 0) {
        text += `\n⏰ <b>Auto-hapus:</b> <code>${info.countdown}</code>`;
        if (info.warningCount > 0) text += `\n🚨 <b>Hampir habis:</b> ${info.warningCount} akun (≤${STOCK_WARNING_MINUTES} menit)`;
    }
    return text;
}

function getCurrentDateTimeInfo() {
    const now = new Date();
    const dateStr = now.toLocaleDateString("id-ID", { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: "Asia/Jakarta" });
    const timeStr = now.toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit', timeZone: "Asia/Jakarta", hour12: false });
    return { dateStr, timeStr, text: `🕒 Waktu: ${timeStr} WIB\n📅 Hari: ${dateStr}` };
}

function getRatesText() {
    return `💵 Rate Saat Ini\n📝 Reward Gmail: ${formatRupiah(REGISTER_REWARD)} / akun\n👥 Reward Referral: ${formatRupiah(REFERRAL_REWARD)} / teman\n📉 Min. Penarikan: ${formatRupiah(MIN_WITHDRAWAL)}`;
}

// ======================================================
// AUTO DELETE STOK MANUAL
// ======================================================
setInterval(() => {
    try {
        const stocks = db.prepare(`SELECT id, email, task_id, created_at FROM emails WHERE status = 'available'`).all();
        const nowMs = Date.now();
        const purgeMs = STOCK_TIME_MINUTES * 60 * 1000;
        const toDelete = [];
        for (const s of stocks) {
            const createdMs = getEmailCreatedMs(s.created_at);
            if (createdMs) { if ((nowMs - createdMs) > purgeMs) toDelete.push(s); }
            else { db.prepare(`UPDATE emails SET created_at = ? WHERE id = ?`).run(sqliteNow(), s.id); }
        }
        if (toDelete.length > 0) {
            const ids = toDelete.map(e => e.id);
            const placeholders = ids.map(() => '?').join(',');
            const deleteTransaction = db.transaction(() => { db.prepare(`DELETE FROM emails WHERE id IN (${placeholders})`).run(...ids); });
            deleteTransaction();
            try {
                const listText = toDelete.slice(0, 10).map(e => `• #${e.id} — ${e.email} (TASK: ${e.task_id || '-'})`).join('\n');
                sendToChat(ADMIN_ID, `${SEP}\n🗑️ <b>AUTO-DELETE STOK GMAIL</b>\n\n✅ Berhasil menghapus ${toDelete.length} stok Gmail secara otomatis.\n⏰ Alasan: Sudah lebih dari ${STOCK_TIME_MINUTES} menit di database & tidak digunakan.\n\n📋 Daftar (maks 10):\n${listText}${toDelete.length > 10 ? `\n... dan ${toDelete.length - 10} lainnya` : ''}\n\n💡 Silakan tambah stok baru di Admin Panel jika diperlukan.\n${SEP}`, null, 'admin').catch(() => {});
            } catch (e) {}
        }
    } catch (error) { console.error("❌ Error di auto-delete stock:", error); }
}, 1 * 60 * 1000);

// ======================================================
// BACKUP DATABASE
// ======================================================
// [NEW v9.5] Pemisahan data INSTANCE SEWAAN: di dalam bot sewaan (env
// SEWA_INSTANCE / seting SEWA_SLAVE=1) backup Gmail & file restore sementara
// ditulis di FOLDER INSTANCE (process.cwd()) — bukan folder modules/ bot
// utama — jadi file backup & restore Gmail penyewa 100% terpisah (tidak
// bentrok dengan bot utama / penyewa lain). Database Gmail sendiri memang
// sudah relatif CWD (database.db di folder kerja masing-masing bot).
const __GMAIL_IS_SEWA = (function () {
    try { if (process.env.SEWA_INSTANCE) return true; } catch (e) {}
    try { if (String(process.env.SEWA_SLAVE) === '1') return true; } catch (e) {}
    try {
        const __s = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'seting.json'), 'utf8'));
        if (Number(__s && __s.SEWA_SLAVE) === 1) return true;
    } catch (e) {}
    return false;
})();
const __GMAIL_DATA_ROOT = __GMAIL_IS_SEWA ? process.cwd() : __dirname;
const BACKUP_DIR = path.join(__GMAIL_DATA_ROOT, "backups");
const BACKUP_LOCAL_FILE = "backup-gmail.db";
const BACKUP_FILE_PATH = path.join(BACKUP_DIR, BACKUP_LOCAL_FILE);

if (!fs.existsSync(BACKUP_DIR)) {
    try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); console.log("📁 Folder 'backups' dibuat."); }
    catch (e) { console.log("⚠️ Gagal membuat folder backups:", e.message); }
}

function getNextBackupFileName() {
    // [FIX NAMA FILE] nama file backup tanpa tanggal (permintaan user)
    return 'bot-gmail-buyer.db';
}
async function performBackupLocal() {
    try {
        try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch (e) {}
        const sourcePath = path.join(__GMAIL_DATA_ROOT, "database.db");   // [v9.5] DB Gmail live = database.db di folder kerja bot masing-masing
        if (!fs.existsSync(sourcePath)) {
            // 🟦 WORKERS: database hidup di DO SQLite — ekspor dump JSON dulu
            try {
                const BS = require('better-sqlite3');
                if (typeof BS.__dumpSync === 'function') {
                    fs.writeFileSync(sourcePath, Buffer.from(JSON.stringify(BS.__dumpSync(), null, 1)));
                }
            } catch (eDump) {}
        }
        if (!fs.existsSync(sourcePath)) return false;
        // ⚡ [TUNING ANTI-BEKU] copy file DB ASINKRON (dulu copyFileSync =
        //    event loop beku selama file DB disalin penuh tiap backup)
        await fs.promises.copyFile(sourcePath, BACKUP_FILE_PATH);
        console.log(`💾 Backup lokal selesai. Banner Utama: ${BANNER_TYPES.main.file_id ? 'TERPASANG' : 'MODE TEKS'}`);
        return true;
    } catch (error) { console.error("❌ Backup lokal error:", error); return false; }
}

// [v7.5 FIX] NOTIP FILE AUTO BACKUP DIHAPUS (permintaan user) — modul Gmail
// tidak lagi mengirim file backup ke chat admin. Backup terpusat di
// GLOBAL BACKUP panel ADMIN BOT UTAMA (bot utama). Backup LOKAL (file di
// server) tetap berjalan senyap sebagai safety net; fungsi ini kini hanya
// mencatat ke log — tanpa kirim file apapun ke Telegram.
async function sendBackupToTelegram(reason = "auto") {
    try {
        if (!fs.existsSync(BACKUP_FILE_PATH)) return false;
        const stats = fs.statSync(BACKUP_FILE_PATH);
        const sizeKB = (stats.size / 1024).toFixed(2);
        const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
        const sizeStr = stats.size > 1024 * 1024 ? `${sizeMB} MB` : `${sizeKB} KB`;
        console.log(`💾 [Backup Gmail] ${reason}: ${BACKUP_FILE_PATH} (${sizeStr}) — TIDAK dikirim ke chat (notif file dihapus v7.5; backup terpusat di GLOBAL BACKUP Admin Bot Utama).`);
        return true;
    } catch (e) { console.log("[Backup] ⚠️ Gagal:", e.message); return false; }
}

// ======================================================
// AUTO BACKUP SCHEDULER (Recursive - Configurable)
// ======================================================
let autoBackupTimer = null;

async function scheduleAutoBackup() {
    const intervalMs = Math.max(1, Number(AUTO_BACKUP_MINUTES) || 120) * 60 * 1000;
    autoBackupTimer = setTimeout(async () => {
        try {
            console.log(`💾 [Auto Backup] Menjalankan backup (interval: ${AUTO_BACKUP_MINUTES} menit)...`);
            await performBackupLocal();
            await sendBackupToTelegram(`auto (${AUTO_BACKUP_MINUTES} menit)`);
        } catch (e) {
            console.error("❌ [Auto Backup] Error:", e.message);
        }
        scheduleAutoBackup();
    }, intervalMs);
}

function rescheduleAutoBackup() {
    if (autoBackupTimer) {
        clearTimeout(autoBackupTimer);
        autoBackupTimer = null;
    }
    scheduleAutoBackup();
}

setTimeout(async () => { 
    console.log("⏳ Melakukan backup awal..."); 
    await performBackupLocal(); 
    scheduleAutoBackup();
}, 30 * 1000);

// ======================================================
// PHOTO SUBMISSION (TASK + BANNER UPLOAD MULTI)
// ======================================================
bot.on("photo", async (ctx, next) => {
    try {
        const session = getSession(ctx.from.id);

        if (ctx.from.id === ADMIN_ID && session.adminSetBanner) {
            const type = session.adminSetBanner;
            session.adminSetBanner = null;
            const photo = ctx.message.photo[ctx.message.photo.length - 1];
            const fileId = photo.file_id;

            BANNER_TYPES[type].file_id = fileId;
            saveSetting(BANNER_TYPES[type].key, fileId);

            return sendNew(ctx, 
                `${SEP}\n✅ <b>${BANNER_TYPES[type].label} BERHASIL DIUPLOAD!</b>\n\n🖼️ File ID: <code>${escapeHtml(fileId)}</code>\n📊 Status: <b>Terpasang</b>\n\nBanner aktif!\n${SEP}`,
                Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali ke Banner", `ap_banner_view:${type}`)]]),
                'admin'
            );
        }

        if (!session.submitTask) return next();
        const taskId = session.submitTask;
        const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId);
        if (!task) { delete session.submitTask; return; }
        const photo = ctx.message.photo[ctx.message.photo.length - 1];
        const proof = `PHOTO:${photo.file_id}`;
        const result = db.prepare(`INSERT INTO submissions (user_id, task_id, proof, status, created_at) VALUES (?, ?, ?, 'pending', ?)`).run(ctx.from.id, taskId, proof, new Date().toISOString());
        const submissionId = result.lastInsertRowid;
        delete session.submitTask;
        await sendNew(ctx, `${SEP}\n✅ <b>Bukti berhasil dikirim!</b>\n\n🆔 Submission: <code>#${submissionId}</code>\n📋 Task: <b>${escapeHtml(task.title)}</b>\n\n⏳ Status: Menunggu pemeriksaan admin.\n${SEP}`);
        try {
            await sendToChat(ADMIN_ID, `${SEP}\n📤 <b>SUBMISSION BARU</b>\n\n🆔 ID: <code>#${submissionId}</code>\n👤 User: <code>${ctx.from.id}</code>\n📋 Task: <b>${escapeHtml(task.title)}</b>\n\nCek di Admin Panel → Manajemen Task → List Submission Pending.\n${SEP}`, null, 'admin');
            await bot.telegram.sendPhoto(ADMIN_ID, photo.file_id, { caption: `${SEP}\n📸 <b>Bukti Submission #${submissionId}</b>\n\n👤 User: <code>${ctx.from.id}</code>\n📋 Task: <b>${escapeHtml(task.title)}</b>\n${SEP}`, parse_mode: "HTML" });
        } catch (error) { console.log("Gagal mengirim notifikasi admin:", error.message); }
    } catch (error) { await reportError(ctx, "photo submission", error); }
});

// ======================================================
// ACCOUNT & BALANCE
// ======================================================
regMenuHandler("👤 My Account", "gml_my_account", async (ctx) => {
    try {
        createUser(ctx);
        const user = getUser(ctx.from.id);
        const totalUsers = { total: getTotalUsersCached() }; // ⚡ cache 60 dtk (anti full-scan tiap menu)
        const stockInfoText = getStockInfoText();
        const dateTimeInfo = getCurrentDateTimeInfo();
        const ratesText = getRatesText();
        const vpsCountdownText = getVpsCountdownText();
        const userUsername = user.username ? `@${escapeHtml(user.username)}` : '❌ Tidak ada';
        
        // Hitung total gmail yang sudah terjual oleh user
        const soldEmails = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE used_by = ? AND task_status IN ('Approved', 'SoldBuyer', 'GaransiHold')`).get(ctx.from.id).c;
        
        // Hitung total referral user
        const refCount = db.prepare(`SELECT COUNT(*) as c FROM users WHERE referred_by = ?`).get(ctx.from.id).c;
        
        // Hitung total withdraw yang sudah dibayar
        const totalWd = db.prepare(`SELECT COALESCE(SUM(amount),0) as t FROM withdrawals WHERE user_id = ? AND status = 'approved'`).get(ctx.from.id).t;
        
        const caption = `${SEP}
👤 <b>MY ACCOUNT</b>

🕒 Waktu: ${dateTimeInfo.timeStr} WIB
📅 Hari: ${dateTimeInfo.dateStr}

🆔 ID: <code>${user.user_id}</code>
📛 Username: <b>${userUsername}</b>
👤 Nama: ${escapeHtml(user.first_name)}
💰 Balance: <b>${formatRupiah(user.balance)}</b>

📊 <b>Statistik Aktivitas</b>
✅ Gmail Terjual: <b>${soldEmails} akun</b>
👥 Total Referral: <b>${refCount} orang</b>
💸 Total Withdrawn: <b>${formatRupiah(totalWd)}</b>

📊 <b>Statistik Komunitas</b>
👥 Total User Bot: <b>${totalUsers.total} orang</b>

 ${vpsCountdownText ? vpsCountdownText + '\n' : ''}💵 <b>Rate Saat Ini</b>
📝 Reward Gmail: <b>${formatRupiah(REGISTER_REWARD)} / akun</b>
👥 Reward Referral: <b>${formatRupiah(REFERRAL_REWARD)} / teman</b>
📉 Min. Penarikan: <b>${formatRupiah(MIN_WITHDRAWAL)}</b>
 ${SEP}`;
        
        await sendNew(ctx, caption, Markup.inlineKeyboard([
            [Markup.button.callback("💸 Withdraw", "wd_quick"), Markup.button.callback("👥 Ajak Teman", "ref_quick")],
            [Markup.button.callback("📜 Riwayat Setor", "setor_quick"), Markup.button.callback("📜 Riwayat WD", "wdhist_quick")],
            [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
        ]));
    } catch (error) { await reportError(ctx, "My Account", error); }
});

// ======================================================
// 🚀 QUICK ACTION HANDLERS (Tombol Cepat dari My Account)
// ======================================================
// 💸 Alur withdraw dibuka dari menu maupun tombol cepat (satu sumber)
async function openWdMenu(ctx) {
    createUser(ctx);
    const balance = getBalance(ctx.from.id);
    const isEN = getUserLang(ctx.from.id) === 'en';
    if (balance < MIN_WITHDRAWAL) {
        const caption = isEN
            ? `${SEP}\n❌ <b>INSUFFICIENT BALANCE</b>\n${SEP}\n` +
              `💰 <b>Your balance:</b> ${formatRupiah(balance)}\n` +
              `📉 <b>Minimum withdrawal:</b> ${formatRupiah(MIN_WITHDRAWAL)}\n` +
              `${SEP}\n` +
              `💡 Keep completing tasks to increase your balance!`
            : `${SEP}\n❌ <b>SALDO BELUM CUKUP</b>\n${SEP}\n` +
              `💰 <b>Saldo kamu:</b> ${formatRupiah(balance)}\n` +
              `📉 <b>Minimal tarik:</b> ${formatRupiah(MIN_WITHDRAWAL)}\n` +
              `${SEP}\n` +
              `💡 Lanjutkan kerja tugas untuk menambah saldo!`;
        return sendNew(ctx, caption, Markup.inlineKeyboard([[Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), 'back_to_main')]]));
    }
    const session = getSession(ctx.from.id);
    session.withdrawing = true;
    session.wdAmount = null;
    session.wdNumber = null;
    const numbers = getUserDanaNumbers(ctx.from.id);
    if (numbers.length === 0) {
        session.withdrawStep = 'input_number';
        const caption = isEN
            ? `${SEP}\n💸 <b>BALANCE WITHDRAWAL</b>\n${SEP}\n` +
              `💰 <b>Your balance:</b> ${formatRupiah(balance)}\n` +
              `📉 <b>Minimum withdrawal:</b> ${formatRupiah(MIN_WITHDRAWAL)}\n` +
              `💳 <b>Method:</b> DANA only\n` +
              `${SEP}\n` +
              `⚠️ <b>You have no saved DANA number yet.</b>\n` +
              `${SEP}\n` +
              `📝 Please <b>type</b> the DANA number to save.\n` +
              `✅ <b>Accepted formats:</b>\n` +
              `• 08123456789\n` +
              `• 628123456789\n` +
              `${SEP}\n` +
              `✋ Type /cancelwd to cancel.`
            : `${SEP}\n💸 <b>PENARIKAN SALDO</b>\n${SEP}\n` +
              `💰 <b>Saldo kamu:</b> ${formatRupiah(balance)}\n` +
              `📉 <b>Minimal penarikan:</b> ${formatRupiah(MIN_WITHDRAWAL)}\n` +
              `💳 <b>Metode:</b> DANA saja\n` +
              `${SEP}\n` +
              `⚠️ <b>Anda belum punya nomor DANA tersimpan.</b>\n` +
              `${SEP}\n` +
              `📝 Silakan <b>ketik</b> nomor DANA tujuan penarikan untuk disimpan.\n` +
              `✅ <b>Contoh format:</b>\n` +
              `• 08123456789\n` +
              `• 628123456789\n` +
              `${SEP}\n` +
              `✋ Ketik /cancelwd untuk membatalkan.`;
        return sendNew(ctx, caption, Markup.inlineKeyboard([[Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Withdrawal' : 'Batalkan Penarikan'), 'cancel_wd_inline')], [Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), 'back_to_main')]]));
    }
    session.withdrawStep = 'select_amount';
    session.wdNumber = numbers[0].number;
    const caption = isEN
        ? `${SEP}\n💸 <b>BALANCE WITHDRAWAL</b>\n${SEP}\n` +
          `💰 <b>Your balance:</b> ${formatRupiah(balance)}\n` +
          `💳 <b>DANA number:</b> <code>${session.wdNumber}</code>\n` +
          `${SEP}\n` +
          `📋 <b>Choose a withdrawal amount:</b>\n` +
          `⚠️ Make sure your balance is sufficient.\n` +
          `${SEP}\n` +
          `✋ Type /cancelwd to cancel.`
        : `${SEP}\n💸 <b>PENARIKAN SALDO</b>\n${SEP}\n` +
          `💰 <b>Saldo kamu:</b> ${formatRupiah(balance)}\n` +
          `💳 <b>Nomor DANA:</b> <code>${session.wdNumber}</code>\n` +
          `${SEP}\n` +
          `📋 <b>Silakan pilih nominal penarikan:</b>\n` +
          `⚠️ Pastikan saldo mencukupi.\n` +
          `${SEP}\n` +
          `✋ Ketik /cancelwd untuk membatalkan.`;
    return sendNew(ctx, caption, nominalKeyboard(session.wdNumber, balance, ctx.from.id));
}

bot.action("wd_quick", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await ctx.deleteMessage().catch(() => {});
        return await openWdMenu(ctx);
    } catch (error) { await reportError(ctx, "wd_quick", error); }
});

bot.action("ref_quick", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await ctx.deleteMessage().catch(() => {});
        createUser(ctx);
        const result = db.prepare(`SELECT COUNT(*) AS total FROM users WHERE referred_by = ?`).get(ctx.from.id);
        const clicksResult = db.prepare(`SELECT COUNT(*) AS total FROM referral_clicks WHERE referrer_id = ?`).get(ctx.from.id);
        const newClicksResult = db.prepare(`SELECT COUNT(*) AS total FROM referral_clicks WHERE referrer_id = ? AND is_new_user = 1`).get(ctx.from.id);
        const botInfo = (bot.botInfo && bot.botInfo.username) ? bot.botInfo : await bot.telegram.getMe(); // [PERF v3.2] pakai botInfo cache, tanpa API call
        const link = `https://t.me/${botInfo.username}?start=ref${ctx.from.id}`;
        const caption = `${SEP}\n👥 <b>MY REFERRALS</b>\n\n🆔 <b>ID Referral:</b> <code>${ctx.from.id}</code>\n👤 Jumlah referral: <b>${result.total} orang</b>\n🖱️ Total Klik: <b>${clicksResult.total} klik</b> (User Baru: ${newClicksResult.total})\n💰 Bonus per Gmail terjual: ${formatRupiah(REFERRAL_REWARD)}\n\n📌 <b>Cara Kerja Bonus:</b>\n✅ Bonus <b>${formatRupiah(REFERRAL_REWARD)}</b> diberikan SETIAP KALI\n✅ referral kamu berhasil menjual Gmail\n❌ Jika Gmail ditolak (Rejected), bonus tidak ada\n🔄 Bonus terus mengalir setiap kali referral\n🔥 menjual Gmail baru\n\n🔗 <b>Link referral kamu:</b>\n<code>${link}</code>\n\n📤 Bagikan link tersebut kepada teman!\n🔔 Kamu akan dapet notip setiap ada\n✅ yang klik link kamu.\n${SEP}`;
        await sendNew(ctx, caption, Markup.inlineKeyboard([
            [Markup.button.switchToChat("📤 Bagikan Link", link)],
            [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
        ]));
    } catch (error) { await reportError(ctx, "ref_quick", error); }
});

bot.action("setor_quick", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await ctx.deleteMessage().catch(() => {});
        createUser(ctx);
        const session = getSession(ctx.from.id);
        session.setorPage = 1;
        const result = formatSetorHistory(ctx.from.id, 1);
        await sendNew(ctx, result.text, setorHistoryKeyboard(1, result.totalPages));
    } catch (error) { await reportError(ctx, "setor_quick", error); }
});

bot.action("wdhist_quick", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await ctx.deleteMessage().catch(() => {});
        createUser(ctx);
        const session = getSession(ctx.from.id);
        session.wdFilter = 'all'; session.wdPage = 1;
        const result = formatWdHistory(ctx.from.id, 'all', 1);
        await sendNew(ctx, result.text, wdHistoryKeyboard('all', 1, result.totalPages));
    } catch (error) { await reportError(ctx, "wdhist_quick", error); }
});

// ======================================================
// WITHDRAWAL
// ======================================================
regMenuHandler("💸 Withdraw", "gml_withdraw", async (ctx) => {
    try {
        return await openWdMenu(ctx);
    } catch (error) { await reportError(ctx, "Withdraw Init", error); }
});

bot.action("cancel_wd_inline", async (ctx) => {
    try {
        const session = getSession(ctx.from.id);
        session.withdrawing = false;
        session.withdrawStep = null;
        session.wdAmount = null;
        session.wdNumber = null;
        await ctx.answerCbQuery("❌ Penarikan dibatalkan");
        await ctx.deleteMessage().catch(() => {});
        await sendNew(ctx, "❌ Penarikan dibatalkan.", mainMenu(ctx.from.id));
    } catch (e) {}
});

bot.command("cancelwd", async (ctx) => {
    const session = getSession(ctx.from.id);
    if (session.withdrawing) {
        session.withdrawing = false;
        session.withdrawStep = null;
        session.wdAmount = null;
        session.wdNumber = null;
        await sendNew(ctx, "❌ Penarikan dibatalkan.", null);
    }
});

bot.action("change_dana", async (ctx) => {
    try {
        const session = getSession(ctx.from.id);
        session.withdrawStep = 'select_number';
        session.wdNumber = null;
        const numbers = getUserDanaNumbers(ctx.from.id);
        let text = `${SEP}\n💳 <b>GANTI NOMOR DANA</b>\nPilih nomor DANA yang ingin digunakan\nAtau tambah nomor baru.\n\n`;
        for (const n of numbers) { text += `• Nomer Dana: <code>${n.number}</code>\n`; }
        text += `${SEP}`;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, danaListKeyboard(ctx.from.id));
    } catch (e) { console.log(e.message); }
});

bot.action("add_dana", async (ctx) => {
    try {
        const session = getSession(ctx.from.id);
        session.withdrawStep = 'input_number';
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n➕ <b>TAMBAH NOMOR DANA</b>\n\nSilakan <b>ketik</b> nomor DANA tujuan penarikan.\n\n✅ Contoh:\n• 08123456789\n• 628123456789\n\nKetik /cancelwd untuk membatalkan.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali ke Pilihan Nomor", "change_dana")], [Markup.button.callback("❌ Batalkan Penarikan", "cancel_wd_inline")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
    } catch (e) { console.log(e.message); }
});

bot.action(/^select_dana:(\d+)$/, async (ctx) => {
    try {
        const danaId = Number(ctx.match[1]);
        const dana = db.prepare(`SELECT * FROM dana_numbers WHERE id = ? AND user_id = ?`).get(danaId, ctx.from.id);
        if (!dana) return ctx.answerCbQuery("❌ Nomor tidak ditemukan", { show_alert: true });
        const session = getSession(ctx.from.id);
        session.wdNumber = dana.number;
        session.withdrawStep = 'select_amount';
        const balance = getBalance(ctx.from.id);
        const isEN = getUserLang(ctx.from.id) === 'en';
        await ctx.answerCbQuery(`✅ Dipilih: ${dana.number}`).catch(() => {});
        const text = isEN
            ? `${SEP}\n💸 <b>BALANCE WITHDRAWAL</b>\n${SEP}\n` +
              `💰 <b>Balance:</b> ${formatRupiah(balance)}\n` +
              `💳 <b>DANA number:</b> <code>${dana.number}</code>\n` +
              `${SEP}\n` +
              `📋 <b>Choose a withdrawal amount:</b>\n${SEP}`
            : `${SEP}\n💸 <b>PENARIKAN SALDO</b>\n${SEP}\n` +
              `💰 <b>Saldo:</b> ${formatRupiah(balance)}\n` +
              `💳 <b>Nomor DANA:</b> <code>${dana.number}</code>\n` +
              `${SEP}\n` +
              `📋 <b>Silakan pilih nominal penarikan:</b>\n${SEP}`;
        await sendEdit(ctx, text, nominalKeyboard(dana.number, balance, ctx.from.id));
    } catch (e) { console.log(e.message); }
});

bot.action(/^del_dana:(\d+)$/, async (ctx) => {
    try {
        const danaId = Number(ctx.match[1]);
        const dana = db.prepare(`SELECT * FROM dana_numbers WHERE id = ? AND user_id = ?`).get(danaId, ctx.from.id);
        if (!dana) return ctx.answerCbQuery("❌ Nomor tidak ditemukan", { show_alert: true });
        db.prepare(`DELETE FROM dana_numbers WHERE id = ? AND user_id = ?`).run(danaId, ctx.from.id);
        await ctx.answerCbQuery(`🗑️ ${dana.number} dihapus`);
        const session = getSession(ctx.from.id);
        session.wdNumber = null;
        const numbers = getUserDanaNumbers(ctx.from.id);
        if (numbers.length === 0) {
            session.withdrawStep = 'input_number';
            await sendEdit(ctx, `${SEP}\n⚠️ <b>Anda tidak punya nomor DANA tersimpan lagi.</b>\n\nSilakan <b>ketik</b> nomor DANA tujuan penarikan.\n\nKetik /cancelwd untuk membatalkan.\n${SEP}`,
                Markup.inlineKeyboard([[Markup.button.callback("❌ Batalkan Penarikan", "cancel_wd_inline")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
        } else {
            let text = `${SEP}\n💳 <b>GANTI NOMOR DANA</b>\n\n✅ Nomor <code>${dana.number}</code> dihapus.\n\nPilih nomor DANA lain, atau tambah baru.\n\n`;
            for (const n of numbers) { text += `• <code>${n.number}</code>\n`; }
            text += `${SEP}`;
            await sendEdit(ctx, text, danaListKeyboard(ctx.from.id));
        }
    } catch (e) { console.log(e.message); }
});

bot.action(/^wd_amount:(\d+)$/, async (ctx) => {
    try {
        const amount = Number(ctx.match[1]);
        const userId = ctx.from.id;
        const session = getSession(userId);
        const isEN = getUserLang(userId) === 'en';
        if (!session.wdNumber) return ctx.answerCbQuery(isEN ? "❌ Choose a DANA number first" : "❌ Silakan pilih nomor DANA dulu", { show_alert: true });
        const balance = getBalance(userId);
        if (amount > balance) return ctx.answerCbQuery(isEN ? `❌ Insufficient balance! Balance: ${formatRupiah(balance)}` : `❌ Saldo tidak cukup! Saldo: ${formatRupiah(balance)}`, { show_alert: true });
        if (amount < MIN_WITHDRAWAL) return ctx.answerCbQuery(isEN ? `❌ Minimum ${formatRupiah(MIN_WITHDRAWAL)}` : `❌ Minimal ${formatRupiah(MIN_WITHDRAWAL)}`, { show_alert: true });
        // 🛠️ [WD MANUAL] Nominal di atas batas otomatis tetap BISA ditarik via jalur manual
        const autoOk = AUTO_WD_ENABLED && amount <= AUTO_WD_MAX;
        if (!autoOk) {
            // Otomatis nonaktif / nominal > AUTO_WD_MAX -> langsung jalur manual
            return submitManualWd(ctx, amount);
        }
        await ctx.answerCbQuery(isEN ? "💳 Choose method" : "💳 Pilih metode").catch(() => {});
        const text = isEN
            ? `${SEP}\n💳 <b>CHOOSE WITHDRAWAL METHOD</b>\n${SEP}\n` +
              `💰 <b>Amount:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Destination:</b> <code>${escapeHtml(session.wdNumber)}</code>\n` +
              `${SEP}\n` +
              `⚡ <b>Automatic Transfer</b>\n` +
              `↳ <i>Paid instantly by the bot</i>\n` +
              `🛠️ <b>Manual</b>\n` +
              `↳ <i>Paid by admin (awaiting confirmation)</i>\n` +
              `${SEP}`
            : `${SEP}\n💳 <b>PILIH METODE PENARIKAN</b>\n${SEP}\n` +
              `💰 <b>Nominal:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Tujuan:</b> <code>${escapeHtml(session.wdNumber)}</code>\n` +
              `${SEP}\n` +
              `⚡ <b>Transfer Otomatis</b>\n` +
              `↳ <i>Langsung dibayar bot (instan)</i>\n` +
              `🛠️ <b>Manual</b>\n` +
              `↳ <i>Dibayar oleh admin (menunggu konfirmasi)</i>\n` +
              `${SEP}`;
        await sendEdit(ctx, text,
            Markup.inlineKeyboard([
                [Markup.button.callback('⚡ ' + boldBtn(isEN ? 'Automatic Transfer' : 'Transfer Otomatis'), `wd_method_auto:${amount}`)],
                [Markup.button.callback('🛠️ ' + boldBtn(isEN ? 'Manual (Admin Pays)' : 'Manual (Admin Bayar)'), `wd_method_manual:${amount}`)],
                [Markup.button.callback('❌ ' + boldBtn(isEN ? 'Cancel Withdrawal' : 'Batalkan Penarikan'), 'cancel_wd_inline')],
            ]));
    } catch (error) { await reportError(ctx, "wd_amount", error); }
});

// 🛠️ [WD MANUAL] Buat pengajuan penarikan manual: saldo dipotong,
// status 'pending' + method='manual', admin dinotifikasi dengan tombol
// ✅ Bayar / ❌ Tolak (reuse handler ap_paywd_exec & ap_rejectwd_exec).
// TIDAK diproses otomatis & TIDAK kena auto-refund 5 menit.
async function submitManualWd(ctx, amount) {
    try {
        const userId = ctx.from.id;
        const isEN = getUserLang(userId) === 'en';
        // 🛠️ [FIX TOMBOL MANUAL BAYAR] Jawab callback DI PALING AWAL — dulu
        //    answerCbQuery baru dipanggil SETELAH cek saldo + INSERT DB, sehingga
        //    kalau proses DB lambat/gagal, tombol "Manual (Admin Bayar)" terlihat
        //    DIAM (spinner terus, tidak ada reaksi sama sekali).
        if (ctx.callbackQuery) { try { await ctx.answerCbQuery(isEN ? "🛠️ Creating manual request..." : "🛠️ Membuat pengajuan manual...").catch(() => {}); } catch (e) {} }
        const session = getSession(userId);
        const admEN = getUserLang(ADMIN_ID) === 'en';
        if (!session.wdNumber) return ctx.answerCbQuery(isEN ? "❌ Choose a DANA number first" : "❌ Pilih nomor DANA dulu", { show_alert: true }).catch(() => {});
        const balance = getBalance(userId);
        if (amount > balance) return ctx.answerCbQuery(isEN ? `❌ Insufficient balance! Balance: ${formatRupiah(balance)}` : `❌ Saldo tidak cukup! Saldo: ${formatRupiah(balance)}`, { show_alert: true }).catch(() => {});
        if (amount < MIN_WITHDRAWAL) return ctx.answerCbQuery(isEN ? `❌ Minimum ${formatRupiah(MIN_WITHDRAWAL)}` : `❌ Minimal ${formatRupiah(MIN_WITHDRAWAL)}`, { show_alert: true }).catch(() => {});
        if (amount > WD_MANUAL_MAX) return ctx.answerCbQuery(isEN ? `❌ Manual withdrawal maximum ${formatRupiah(WD_MANUAL_MAX)}` : `❌ Maksimal penarikan manual ${formatRupiah(WD_MANUAL_MAX)}`, { show_alert: true }).catch(() => {});
        const dup = db.prepare(`SELECT id FROM withdrawals WHERE user_id = ? AND status = 'pending'`).get(userId);
        if (dup) return ctx.answerCbQuery(isEN ? "⚠️ You still have a pending withdrawal. Wait for it to be processed/refunded first." : "⚠️ Masih ada penarikan pending. Tunggu diproses/direfund dulu.", { show_alert: true }).catch(() => {});
        addBalance(userId, -amount);
        const payment = `Dana - ${session.wdNumber}`;
        const result = db.prepare(`INSERT INTO withdrawals (user_id, amount, payment, status, method, created_at) VALUES (?, ?, ?, 'pending', 'manual', ?)`).run(userId, amount, payment, new Date().toISOString());
        const wdId = result.lastInsertRowid;
        session.withdrawing = false;
        session.withdrawStep = null;
        session.wdAmount = null;
        session.wdNumber = null;
        await ctx.answerCbQuery(isEN ? "🛠️ Manual request created" : "🛠️ Pengajuan manual dibuat").catch(() => {});
        const userTxt = isEN
            ? `${SEP}\n🛠️ <b>MANUAL WITHDRAWAL REQUEST</b>\n${SEP}\n` +
              `🆔 <b>ID:</b> #${wdId}\n` +
              `💰 <b>Amount:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Destination:</b> <code>${escapeHtml(payment)}</code>\n` +
              `${SEP}\n` +
              `⏳ The admin will review and pay manually.\n` +
              `🔔 You will be notified once it is paid / rejected.`
            : `${SEP}\n🛠️ <b>PENGAJUAN PENARIKAN MANUAL</b>\n${SEP}\n` +
              `🆔 <b>ID:</b> #${wdId}\n` +
              `💰 <b>Nominal:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Tujuan:</b> <code>${escapeHtml(payment)}</code>\n` +
              `${SEP}\n` +
              `⏳ Admin akan memeriksa & membayar manual.\n` +
              `🔔 Kamu dapat notifikasi saat sudah dibayar / ditolak.`;
        await sendEdit(ctx, userTxt,
            Markup.inlineKeyboard([[Markup.button.callback('📜 ' + boldBtn(isEN ? 'Withdrawal History' : 'Lihat Riwayat WD'), 'refresh_wd_history')], [Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), 'back_to_main')]]));
        try {
            const adminTxt = admEN
                ? `${SEP}\n🛠️ <b>NEW MANUAL WITHDRAWAL</b>\n${SEP}\n` +
                  `🆔 <b>ID:</b> #${wdId}\n` +
                  `👤 <b>User:</b> <code>${userId}</code>\n` +
                  `💰 <b>Amount:</b> ${formatRupiah(amount)}\n` +
                  `💳 <b>Destination:</b> <code>${escapeHtml(payment)}</code>\n` +
                  `${SEP}\n` +
                  `⚡ Quick action below, or via Admin Panel ➔ Withdrawals:\n` +
                  `✅ <b>Yes, Pay</b> — marks it as paid\n` +
                  `❌ <b>Reject</b> — balance is refunded to the user\n${SEP}`
                : `${SEP}\n🛠️ <b>WD MANUAL BARU</b>\n${SEP}\n` +
                  `🆔 <b>ID:</b> #${wdId}\n` +
                  `👤 <b>User:</b> <code>${userId}</code>\n` +
                  `💰 <b>Nominal:</b> ${formatRupiah(amount)}\n` +
                  `💳 <b>Tujuan:</b> <code>${escapeHtml(payment)}</code>\n` +
                  `${SEP}\n` +
                  `⚡ Proses cepat di bawah, atau via Panel Admin ➔ Penarikan:\n` +
                  `✅ <b>Ya, Bayar</b> — status dibayar\n` +
                  `❌ <b>Tolak</b> — saldo direfund ke user\n${SEP}`;
            // 🛠️ [FIX NOTIF RAPIH] Telegraf sendMessage hanya terima (chatId, text, EXTRA)
            //    — dulu parse_mode dikirim sebagai ARGUMEN KE-4 sehingga DIABAIKAN
            //    Telegram: notif admin tampil <b> mentah / acak-acakan.
            //    Sekarang parse_mode + keyboard digabung dalam 1 objek extra ->
            //    HTML dirender rapi (bold/monospace) persis seperti desainnya.
            await bot.telegram.sendMessage(ADMIN_ID, adminTxt,
                { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('✅ ' + boldBtn(admEN ? 'Yes, Pay' : 'Ya, Bayar'), `ap_paywd_exec:${wdId}`), Markup.button.callback('❌ ' + boldBtn(admEN ? 'Reject' : 'Tolak'), `ap_rejectwd_exec:${wdId}`)]]) });
        } catch (e) { console.error('[WD-Manual] notif admin gagal:', e.message); }
        console.log(`[WD-Manual] #${wdId} pengajuan manual ${formatRupiah(amount)} oleh user ${userId}`);
    } catch (error) { await reportError(ctx, "submitManualWd", error); }
}

bot.action(/^wd_method_manual:(\d+)$/, async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        await submitManualWd(ctx, Number(ctx.match[1]));
    } catch (error) { await reportError(ctx, "wd_method_manual", error); }
});

bot.action(/^wd_method_auto:(\d+)$/, async (ctx) => {
    try {
        const amount = Number(ctx.match[1]);
        const userId = ctx.from.id;
        const session = getSession(userId);
        const isEN = getUserLang(userId) === 'en';
        if (!session.wdNumber) return ctx.answerCbQuery(isEN ? "❌ Choose a DANA number first" : "❌ Pilih nomor DANA dulu", { show_alert: true }).catch(() => {});
        const balance = getBalance(userId);
        if (amount > balance) return ctx.answerCbQuery(isEN ? `❌ Insufficient balance! Balance: ${formatRupiah(balance)}` : `❌ Saldo tidak cukup! Saldo: ${formatRupiah(balance)}`, { show_alert: true }).catch(() => {});
        if (amount < MIN_WITHDRAWAL) return ctx.answerCbQuery(isEN ? `❌ Minimum ${formatRupiah(MIN_WITHDRAWAL)}` : `❌ Minimal ${formatRupiah(MIN_WITHDRAWAL)}`, { show_alert: true }).catch(() => {});
        if (amount > AUTO_WD_MAX) return ctx.answerCbQuery(isEN ? `❌ Automatic max ${formatRupiah(AUTO_WD_MAX)} — use the Manual method` : `❌ Otomatis maks ${formatRupiah(AUTO_WD_MAX)} — pakai metode Manual`, { show_alert: true }).catch(() => {});
        const payment = `Dana - ${session.wdNumber}`;
        addBalance(userId, -amount);
        const result = db.prepare(`INSERT INTO withdrawals (user_id, amount, payment, status, method, created_at) VALUES (?, ?, ?, 'pending', 'auto', ?)`).run(userId, amount, payment, new Date().toISOString());
        const wdId = result.lastInsertRowid;
        session.withdrawing = false;
        session.withdrawStep = null;
        session.wdAmount = null;
        session.wdNumber = null;
        await ctx.answerCbQuery(isEN ? "⏳ Processing withdrawal..." : "⏳ Memproses penarikan...").catch(() => {});
        const userTxt = isEN
            ? `${SEP}\n✅ <b>WITHDRAWAL REQUEST PROCESSED</b>\n${SEP}\n` +
              `🆔 <b>ID:</b> #${wdId}\n` +
              `💰 <b>Total:</b> ${formatRupiah(amount)}\n` +
              `💵 <b>You receive:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Destination:</b> <code>${escapeHtml(payment)}</code>\n` +
              `${SEP}\n` +
              `⏳ Processing the automatic DANA transfer...`
            : `${SEP}\n✅ <b>PENGAJUAN PENARIKAN DIPROSES</b>\n${SEP}\n` +
              `🆔 <b>ID:</b> #${wdId}\n` +
              `💰 <b>Total:</b> ${formatRupiah(amount)}\n` +
              `💵 <b>Diterima:</b> ${formatRupiah(amount)}\n` +
              `💳 <b>Tujuan:</b> <code>${escapeHtml(payment)}</code>\n` +
              `${SEP}\n` +
              `⏳ Sedang memproses transfer DANA otomatis...`;
        await sendEdit(ctx, userTxt,
            Markup.inlineKeyboard([[Markup.button.callback('📜 ' + boldBtn(isEN ? 'Withdrawal History' : 'Lihat Riwayat WD'), 'refresh_wd_history')], [Markup.button.callback('🏠 ' + boldBtn(isEN ? 'Main Menu' : 'Menu Utama'), 'back_to_main')]]));
        processAutoWithdraw(wdId, userId, amount, payment)
            .then(res => console.log(`[AutoWithdraw] #${wdId} result:`, res.success ? 'SUCCESS' : 'FAILED'))
            .catch(err => console.error(`[AutoWithdraw] #${wdId} error:`, err));
    } catch (error) { await reportError(ctx, "wd_method_auto", error); }
});

regMenuHandler("📜 Rules", "gml_rules", async (ctx) => {
    try {
        createUser(ctx);
        const text = `${SEP}\n📜 <b>RULES & PERATURAN BOT</b>\n${SEP}\n\n` +
            `🤖 <b>ALUR SETOR GMAIL:</b>\n` +
            `1️⃣ Klik "📧 <b>Setor Akun Gmail</b>"\n` +
            `↳ ambil data akun dari bot\n` +
            `2️⃣ Daftarkan Gmail sesuai data bot\n` +
            `3️⃣ Klik "✅ <b>Done</b>" jika selesai\n` +
            `4️⃣ Tunggu verifikasi admin (24 jam)\n` +
            `5️⃣ Jika disetujui (Sudah Terjual):\n` +
            `↳ 🛡️ Reward ditahan ${getGaransiHoldMinutesLive()} menit\n` +
            `↳ (garansi pembeli)\n` +
            `💳 Garansi selesai → saldo masuk otomatis\n` +
            `❌ Reward hangus jika klaim garansi\n` +
            `↳ disetujui admin (akun bermasalah)\n\n` +
            `⚠️ <b>PERATURAN WAJIB:</b>\n` +
            `❌ Jangan tambah Nomor Pemulihan\n` +
            `❌ Jangan tambah Email Pemulihan\n` +
            `✅ Password & tahun lahir sesuai data\n` +
            `⚠️ Logout dari HP setelah selesai\n` +
            `⏳ Batas pengerjaan 60 menit\n` +
            `🚫 Akun Done jangan diutak-atik lagi\n` +
            `🤖 Ada verifikasi robot? Diamkan saja\n` +
            `🔐 Jangan ganti password akun\n\n` +
            `💸 <b>PERATURAN PENARIKAN:</b>\n` +
            `🏦 Penarikan hanya via <b>DANA</b>\n` +
            `💰 Minimal: ${formatRupiah(MIN_WITHDRAWAL)}\n` +
            `📱 Nomor DANA harus valid & aktif\n\n` +
            `🚫 <b>LARANGAN:</b>\n` +
            `⛔ Dilarang menggunakan VPN/Proxy\n\n` +
            `⚠️ Melanggar = akun ditolak (Rejected)!\n\n` +
            `📢 Butuh bantuan? Join channel resmi:\n` +
            `📢 ${INFO_CHANNEL}\n${SEP}`;
        await sendNew(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
    } catch (error) { await reportError(ctx, "Rules Menu", error); }
});

regMenuHandler("👥 Ajak teman", "gml_referral", async (ctx) => {
    try {
        createUser(ctx);
        const result = db.prepare(`SELECT COUNT(*) AS total FROM users WHERE referred_by = ?`).get(ctx.from.id);
        const clicksResult = db.prepare(`SELECT COUNT(*) AS total FROM referral_clicks WHERE referrer_id = ?`).get(ctx.from.id);
        const newClicksResult = db.prepare(`SELECT COUNT(*) AS total FROM referral_clicks WHERE referrer_id = ? AND is_new_user = 1`).get(ctx.from.id);
        const botInfo = (bot.botInfo && bot.botInfo.username) ? bot.botInfo : await bot.telegram.getMe(); // [PERF v3.2] pakai botInfo cache, tanpa API call
        const link = `https://t.me/${botInfo.username}?start=ref${ctx.from.id}`;
        const caption = `${SEP}\n👥 <b>MY REFERRALS</b>\n\n🆔 <b>ID Referral:</b> <code>${ctx.from.id}</code>\n👤 Jumlah referral: <b>${result.total} orang</b>\n🖱️ Total Klik: <b>${clicksResult.total} klik</b> (User Baru: ${newClicksResult.total})\n💰 Bonus per Gmail terjual: ${formatRupiah(REFERRAL_REWARD)}\n\n📌 <b>Cara Kerja Bonus:</b>\n✅ Bonus <b>${formatRupiah(REFERRAL_REWARD)}</b> diberikan SETIAP KALI\n✅ referral kamu berhasil menjual Gmail\n❌ Jika Gmail ditolak (Rejected), bonus tidak ada\n🔄 Bonus terus mengalir setiap kali referral\n🔥 menjual Gmail baru\n\n🔗 <b>Link referral kamu:</b>\n<code>${link}</code>\n\n📤 Bagikan link tersebut kepada teman!\n🔔 Kamu akan dapet notip setiap ada\n✅ yang klik link kamu.\n${SEP}`;
        await sendNew(ctx, caption, Markup.inlineKeyboard([
            [Markup.button.switchToChat("📤 Bagikan Link", link)],
            [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
        ]));
    } catch (error) { await reportError(ctx, "Referrals", error); }
});

regMenuHandler("ℹ️ Info", "gml_info", async (ctx) => {
    const caption = `${SEP}\nℹ️ <b>INFORMASI BOT</b>\n\nBot ini digunakan untuk sistem task dan reward Gmail.\n\n📌 <b>ALUR STATUS</b>\n\n1️⃣ <b>Active</b>: Mengambil akun Gmail (waktu 60 Menit).\n2️⃣ <b>Menunggu Pemeriksaan</b>: Menunggu verifikasi admin (24-36 Jam).\n3️⃣ <b>Sedang Dijual Menunggu Pembeli</b>: Akun sedang dicarikan pembeli.\n4️⃣ <b>Sudah Terjual</b>: Akun laku → reward ditahan\n🛡️ <b>Garansi ${getGaransiHoldMinutesLive()} menit</b> (masa cek pembeli).\n5️⃣ <b>Reward Cair</b>: Masuk saldo jika pembeli Done /\n🛡️ tidak minta garansi dalam ${getGaransiHoldMinutesLive()} menit / klaim ditolak.\n6️⃣ <b>Rejected</b>: Akun ditolak.\n\n💰 <b>MINIMAL PENARIKAN DANA</b>\n\n✨ Minimal penarikan hanya Rp2.000\n\n📢 <b>Channel Info Resmi:</b> ${INFO_CHANNEL}\n\n© 2026\n${SEP}`;
    await sendNew(ctx, caption, Markup.inlineKeyboard([[Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
});

// [REFACTOR MENU] Handler '📢 Info Channel' (gml_info_channel) DIHAPUS —
// tombolnya sudah tidak ada di menu utama (permintaan user, sama seperti
// bot buyer). Tombol pada pesan lama tidak lagi merespons.
// [REFACTOR MENU] Handler '🔍 Cek Gmail' (gml_cek_gmail) DIHAPUS —
// tombolnya sudah tidak ada di menu utama (permintaan user). Tombol pada
// pesan lama tidak lagi merespons.

// ======================================================
// ADMIN PANEL
// ======================================================
// [SPLIT v4.0] adminPanelText dipindah VERBATIM ke modules/menugmail.js
function adminPanelText() { return MENU_GMAIL_MOD.adminPanelText(); }

// [SPLIT v4.0] adminPanelMainKb dipindah VERBATIM ke modules/menugmail.js
function adminPanelMainKb() { return MENU_GMAIL_MOD.adminPanelMainKb(); }

// ======================================================
// 🖼️ MANAJEMEN BANNER (MULTI BANNER)
// ======================================================
function adminBannerText() {
    let text = `${SEP}\n🖼️ <b>MANAJEMEN BANNER MULTI</b>\n\nPilih jenis banner untuk diatur:\n\n`;
    for (const [key, conf] of Object.entries(BANNER_TYPES)) {
        text += `${conf.file_id ? '✅' : '❌'} ${conf.label}\n`;
    }
    text += `${SEP}`;
    return text;
}

function adminBannerKb() {
    const buttons = [];
    for (const [key, conf] of Object.entries(BANNER_TYPES)) {
        buttons.push([Markup.button.callback(`${conf.file_id ? '✅' : '❌'} ${conf.label}`, `ap_banner_view:${key}`)]);
    }
    buttons.push([Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]);
    return Markup.inlineKeyboard(buttons);
}

bot.action("ap:banner", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, adminBannerText(), adminBannerKb(), 'admin');
    } catch (e) {}
});

bot.action(/^ap_banner_view:(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const conf = BANNER_TYPES[type];
        if (!conf) return;
        const text = `${SEP}\n${conf.label}\n\nStatus: ${conf.file_id ? '✅ Terpasang' : '❌ Kosong'}\n\n💡 Klik upload untuk mengganti.\n💡 Jika kosong, otomatis pakai Banner Utama.\n${SEP}`;
        const kb = Markup.inlineKeyboard([
            [Markup.button.callback("🖼️ Upload/Ganti Banner", `ap_banner_set:${type}`)],
            [Markup.button.callback("🗑️ Hapus Banner", `ap_banner_del:${type}`)],
            [Markup.button.callback("⬅️ Kembali ke List Banner", "ap:banner")]
        ]);
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, kb, type);
    } catch (e) {}
});

bot.action(/^ap_banner_set:(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const session = getSession(ctx.from.id);
        session.adminSetBanner = type;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, 
            `${SEP}\n🖼️ <b>UPLOAD ${BANNER_TYPES[type].label}</b>\n\nSilakan <b>kirim foto</b> ke chat ini.\n\n⚠️ <b>Catatan:</b>\n• Banner ini digunakan untuk: ${BANNER_TYPES[type].label}\n• Disarankan ukuran landscape\n• Bot simpan file_id Telegram\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", `ap_banner_view:${type}`)]]),
            type, 'admin'
        );
    } catch (e) {}
});

bot.action(/^ap_banner_del:(\w+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const conf = BANNER_TYPES[type];
        if (!conf.file_id) return ctx.answerCbQuery("⚠️ Banner belum ada", { show_alert: true });
        saveSetting(conf.key, '');
        conf.file_id = '';
        await ctx.answerCbQuery("✅ Banner dihapus");
        await sendEdit(ctx, `${SEP}\n${conf.label} berhasil dihapus.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:banner")]]), 'admin');
    } catch (e) {}
});

function adminGmailText() {
    const available = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE status = 'available'`).get();
    const pending = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE task_status = 'Pending'`).get();
    const checking = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE task_status = 'Checking'`).get();
    return `${SEP}\n📦 <b>MANAJEMEN GMAIL</b>\n\n📊 <b>Ringkasan:</b>\n📦 Stok Tersedia: <b>${available.t}</b>\n⏳ Menunggu Pemeriksaan: <b>${pending.t}</b>\n🔍 Sedang Dijual: <b>${checking.t}</b>\n🤖 Auto-Generate: ${AUTO_GENERATE_ENABLED ? '✅ ON' : '❌ OFF'}\n⏰ Waktu Stok: ${STOCK_TIME_MINUTES} menit | Warning: ≤${STOCK_WARNING_MINUTES} menit\n🔄 Auto-Jual: ${AUTO_JUAL_ENABLED ? '✅ ON' : '❌ OFF'} (${AUTO_JUAL_MINUTES} menit)\n${SEP}`;
}

function adminGmailKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback("⏳ List Pending", "ap_lg:pending:1"), Markup.button.callback("🔍 List Dijual", "ap_lg:checking:1")],
        [Markup.button.callback("📋 List All", "ap_lg:all:1")],
        [Markup.button.callback("➕ Tambah Stok", "ap_addgmail")],
        [Markup.button.callback("📊 Cek Stok", "ap_stock")],
        [Markup.button.callback("🗑️ Hapus Semua Stok", "ap_clearstock_confirm")],
        [Markup.button.callback(`🤖 AutoGen: ${AUTO_GENERATE_ENABLED ? 'ON' : 'OFF'}`, "ap_autogen_toggle")],
        [Markup.button.callback("⚙️ Config Generator", "ap_setgmail")],
        [Markup.button.callback("⏰ Set Waktu Stok", "ap_setstocktime")],
        [Markup.button.callback(`🔄 Auto-Jual: ${AUTO_JUAL_ENABLED ? 'ON' : 'OFF'} (${AUTO_JUAL_MINUTES}m)`, "ap_autojual")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function formatListGmailAdmin(statusFilter, page = 1) {
    let query = `SELECT * FROM emails`;
    let countQuery = `SELECT COUNT(*) as c FROM emails`;
    let params = [];
    let label = "ALL";
    if (statusFilter === 'pending') { query += ` WHERE task_status = 'Pending'`; countQuery += ` WHERE task_status = 'Pending'`; label = "PENDING"; }
    else if (statusFilter === 'checking') { query += ` WHERE task_status = 'Checking'`; countQuery += ` WHERE task_status = 'Checking'`; label = "SEDANG DIJUAL"; }
    else { query += ` WHERE task_status IN ('Pending', 'Checking')`; countQuery += ` WHERE task_status IN ('Pending', 'Checking')`; label = "ALL"; }
    const total = db.prepare(countQuery).get(...params).c;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
    query += ` ORDER BY id DESC LIMIT ? OFFSET ?`;
    params.push(ITEMS_PER_PAGE, (page - 1) * ITEMS_PER_PAGE);
    const emails = db.prepare(query).all(...params);
    if (total === 0) return { text: `${SEP}\n📋 DAFTAR GMAIL (${label})\n\n📭 Tidak ada data.\n${SEP}`, keyboard: Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:gmail")]]), page, totalPages, total };
    let text = `${SEP}\n📋 DAFTAR GMAIL (${label})\n📄 Halaman: ${page}/${totalPages} | Total: ${total}\n\n`;
    const buttons = [];
    for (const e of emails) {
        const user = getUser(e.used_by);
        const userName = user ? escapeHtml(user.first_name) : '-';
        const statusEmoji = e.task_status === 'Pending' ? '⏳' : '🔍';
        const statusDisplay = e.task_status === 'Checking' ? 'sedangdijual' : e.task_status;
        text += `${statusEmoji} <b>#${e.id}</b> | <code>${escapeHtml(e.task_id || '-')}</code>\n👤 ${userName} (<code>${e.used_by}</code>)\n📧 <code>${escapeHtml(e.email)}</code>\n🔑 <code>${escapeHtml(e.password)}</code>\n📊 Status: ${statusDisplay}\n\n`;
        if (e.task_status === 'Pending') {
            buttons.push([Markup.button.callback(`📦 Jual #${e.id}`, `ap_jual:${e.id}`), Markup.button.callback(`❌ Reject #${e.id}`, `ap_reject:${e.id}`)]);
        } else if (e.task_status === 'Checking') {
            buttons.push([Markup.button.callback(`✅ Terjual #${e.id}`, `ap_terjual:${e.id}`), Markup.button.callback(`❌ Reject #${e.id}`, `ap_reject:${e.id}`)]);
        }
    }
    const navRow = [];
    if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `ap_lg:${statusFilter}:${page - 1}`));
    navRow.push(Markup.button.callback(`${page}/${totalPages}`, "noop"));
    if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `ap_lg:${statusFilter}:${page + 1}`));
    if (navRow.length > 1) buttons.push(navRow);
    if (statusFilter === 'pending') buttons.push([Markup.button.callback("📦 Jual Semua", "ap_jualsemuah")]);
    if (statusFilter === 'checking') buttons.push([Markup.button.callback("✅ Terjual Semua", "ap_terjualsemuah")]);
    buttons.push([Markup.button.callback("⏳ Pending", `ap_lg:pending:1`), Markup.button.callback("🔍 Dijual", `ap_lg:checking:1`), Markup.button.callback("📋 All", `ap_lg:all:1`)]);
    buttons.push([Markup.button.callback("🔄 Refresh", `ap_lg:${statusFilter}:${page}`)]);
    buttons.push([Markup.button.callback("⬅️ Kembali", "ap:gmail")]);
    text += `${SEP}`;
    return { text, keyboard: Markup.inlineKeyboard(buttons), page, totalPages, total };
}

function adminTaskText() {
    const tasks = db.prepare(`SELECT COUNT(*) as c FROM tasks WHERE status = 'active'`).get();
    const subs = db.prepare(`SELECT COUNT(*) as c FROM submissions WHERE status = 'pending'`).get();
    return `${SEP}\n📋 <b>MANAJEMEN TASK</b>\n\n📝 Task Aktif: <b>${tasks.c}</b>\n📤 Submission Pending: <b>${subs.c}</b>\n${SEP}`;
}

function adminTaskKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback("📋 List Task", "ap_tasks_list")],
        [Markup.button.callback("➕ Tambah Task", "ap_addtask")],
        [Markup.button.callback("📤 List Submission Pending", "ap_subs:1")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function formatListSubmissionsAdmin(page = 1) {
    const total = db.prepare(`SELECT COUNT(*) as c FROM submissions WHERE status = 'pending'`).get().c;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
    const subs = db.prepare(`SELECT * FROM submissions WHERE status = 'pending' ORDER BY id DESC LIMIT ? OFFSET ?`).all(ITEMS_PER_PAGE, (page - 1) * ITEMS_PER_PAGE);
    if (total === 0) return { text: `${SEP}\n📤 DAFTAR SUBMISSION PENDING\n\n📭 Tidak ada submission pending.\n${SEP}`, keyboard: Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:task")]]) };
    let text = `${SEP}\n📤 DAFTAR SUBMISSION PENDING\n📄 ${page}/${totalPages} | Total: ${total}\n\n`;
    const buttons = [];
    for (const s of subs) {
        const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(s.task_id);
        const user = getUser(s.user_id);
        text += `📤 <b>#${s.id}</b>\n👤 ${user ? escapeHtml(user.first_name) : '-'} (<code>${s.user_id}</code>)\n📝 ${task ? escapeHtml(task.title) : '?'}\n💰 ${task ? formatRupiah(task.reward) : '-'}\n`;
        if (s.proof && s.proof.startsWith('PHOTO:')) text += `📸 Bukti: Foto\n`;
        else if (s.proof) text += `📄 Bukti: ${escapeHtml(s.proof.substring(0, 80))}...\n`;
        text += `\n`;
        buttons.push([Markup.button.callback(`✅ Approve`, `ap_approve:${s.id}`), Markup.button.callback(`❌ Reject`, `ap_rejectsub:${s.id}`)]);
        if (s.proof && s.proof.startsWith('PHOTO:')) buttons.push([Markup.button.callback(`📸 Lihat Foto`, `ap_viewphoto:${s.id}`)]);
    }
    const navRow = [];
    if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `ap_subs:${page - 1}`));
    navRow.push(Markup.button.callback(`${page}/${totalPages}`, "noop"));
    if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `ap_subs:${page + 1}`));
    if (navRow.length > 1) buttons.push(navRow);
    buttons.push([Markup.button.callback("🔄 Refresh", `ap_subs:${page}`)]);
    buttons.push([Markup.button.callback("⬅️ Kembali", "ap:task")]);
    text += `${SEP}`;
    return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

function adminSaldoKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback("🔍 Cek Saldo User", "ap_ceksaldouser")],
        [Markup.button.callback("➕ Tambah Saldo", "ap_addsaldo")],
        [Markup.button.callback("➖ Kurangi Saldo", "ap_minsaldo")],
        [Markup.button.callback("🔧 Set Saldo Absolut", "ap_setsaldo")],
        [Markup.button.callback("📜 Riwayat Log Saldo", "ap_listlogs")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function adminWdText() {
    const pending = db.prepare(`SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'`).get();
    return `${SEP}\n💸 <b>MANAJEMEN WITHDRAWAL</b>\n\n⏳ Pending: <b>${pending.c}</b>\n🤖 Auto WD: ${AUTO_WD_ENABLED ? '✅ ON' : '❌ OFF'}\n📊 Min: ${formatRupiah(AUTO_WD_MIN)} | Max: ${formatRupiah(AUTO_WD_MAX)}\n${SEP}`;
}

function adminWdKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback("⏳ List Pending", "ap_lwd:pending:1"), Markup.button.callback("✅ List Approved", "ap_lwd:approved:1")],
        [Markup.button.callback("❌ List Rejected", "ap_lwd:rejected:1"), Markup.button.callback("📋 List All", "ap_lwd:all:1")],
        [Markup.button.callback(`🤖 Auto WD: ${AUTO_WD_ENABLED ? 'ON' : 'OFF'}`, "ap_autowd_toggle")],
        [Markup.button.callback("📊 Status Auto WD", "ap_autowd_status")],
        [Markup.button.callback("🧪 Test Transfer", "ap_testtransfer")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function formatListWdAdmin(statusFilter, page = 1) {
    let query = `SELECT * FROM withdrawals`;
    let countQuery = `SELECT COUNT(*) as c FROM withdrawals`;
    let params = [];
    if (statusFilter !== 'all') { query += ` WHERE status = ?`; countQuery += ` WHERE status = ?`; params.push(statusFilter); }
    const total = db.prepare(countQuery).get(...params).c;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
    query += ` ORDER BY id DESC LIMIT ? OFFSET ?`;
    params.push(ITEMS_PER_PAGE, (page - 1) * ITEMS_PER_PAGE);
    const wds = db.prepare(query).all(...params);
    if (total === 0) return { text: `${SEP}\n💸 DAFTAR PENARIKAN (${statusFilter.toUpperCase()})\n\n📭 Tidak ada data.\n${SEP}`, keyboard: Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:wd")]]) };
    let text = `${SEP}\n💸 DAFTAR PENARIKAN (${statusFilter.toUpperCase()})\n📄 ${page}/${totalPages} | Total: ${total}\n\n`;
    const buttons = [];
    for (const wd of wds) {
        const user = getUser(wd.user_id);
        const emoji = wd.status === 'pending' ? '⏳' : wd.status === 'approved' ? '✅' : '❌';
        text += `${emoji} <b>#${wd.id}</b> | ${user ? escapeHtml(user.first_name) : '-'} (<code>${wd.user_id}</code>)\n💰 ${formatRupiah(wd.amount)}\n💳 <code>${escapeHtml(wd.payment)}</code>\n\n`;
        if (wd.status === 'pending') buttons.push([Markup.button.callback(`✅ Bayar`, `ap_paywd:${wd.id}`), Markup.button.callback(`❌ Tolak`, `ap_rejectwd:${wd.id}`)]);
    }
    const navRow = [];
    if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `ap_lwd:${statusFilter}:${page - 1}`));
    navRow.push(Markup.button.callback(`${page}/${totalPages}`, "noop"));
    if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `ap_lwd:${statusFilter}:${page + 1}`));
    if (navRow.length > 1) buttons.push(navRow);
    buttons.push([Markup.button.callback("⏳ Pending", "ap_lwd:pending:1"), Markup.button.callback("✅ Approved", "ap_lwd:approved:1"), Markup.button.callback("❌ Rejected", "ap_lwd:rejected:1"), Markup.button.callback("📋 All", "ap_lwd:all:1")]);
    buttons.push([Markup.button.callback("🔄 Refresh", `ap_lwd:${statusFilter}:${page}`)]);
    buttons.push([Markup.button.callback("⬅️ Kembali", "ap:wd")]);
    text += `${SEP}`;
    return { text, keyboard: Markup.inlineKeyboard(buttons) };
}

function adminBotText() {
    const joinIdText = CHANNEL_ID ? `<code>${CHANNEL_ID}</code>` : '<i>Belum diset</i>';
    const notifIdText = NOTIF_CHANNEL_ID ? `<code>${NOTIF_CHANNEL_ID}</code>` : '<i>Belum diset</i>';
    return `${SEP}\n🔒 <b>KONTROL BOT</b>\n\n🔌 Bot: ${BOT_ACTIVE ? '✅ AKTIF' : '❌ MATI'}\n🔒 Force Join: ${FORCE_JOIN_ENABLED ? '✅ AKTIF' : '❌ MATI'} (${joinIdText})\n📢 Notif Channel: ${NOTIF_CHANNEL_ENABLED ? '✅ AKTIF' : '❌ MATI'} (${notifIdText})\n💸 Auto WD: ${AUTO_WD_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n🕌 Adzan: ${ADZAN_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n💬 Live Chat: ${LIVE_CHAT_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n${SEP}`;
}

function adminBotKb() {
    const buttons = [
        [Markup.button.callback(`🔌 Bot: ${BOT_ACTIVE ? 'ON' : 'OFF'}`, "ap_bot_toggle")],
        [Markup.button.callback(`🔒 Force Join: ${FORCE_JOIN_ENABLED ? 'ON' : 'OFF'}`, "ap_forcejoin_toggle")],
        [Markup.button.callback(`✏️ Set ID & URL Join`, "ap_set_join_channel_prompt")]
    ];
    if (CHANNEL_ID) {
        buttons.push([Markup.button.callback(`🗑️ Hapus ID Join Channel`, "ap_del_join_channel_confirm")]);
    }
    buttons.push([Markup.button.callback(`📢 Notif Channel: ${NOTIF_CHANNEL_ENABLED ? 'ON' : 'OFF'}`, "ap_toggle_notif_channel"),
                  Markup.button.callback(`✏️ Set ID Notif`, "ap_set_notif_channel_prompt")]);
    if (NOTIF_CHANNEL_ID) {
        buttons.push([Markup.button.callback(`🗑️ Hapus ID Notif Channel`, "ap_del_notif_channel_confirm")]);
    }
    buttons.push([Markup.button.callback("📊 Status Lengkap", "ap_bot_status")]);
    buttons.push([Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]);
    return Markup.inlineKeyboard(buttons);
}

function adminAdzanText() {
    // [v2.9] panel membaca jadwal dari sistem adzan utama via jembatan lintas-modul
    let text = `${SEP}\n🕌 <b>ADZAN OTOMATIS</b>\n\n🔌 Status: ${ADZAN_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n📍 Lokasi: ${ADZAN_CITY} (WIB)\n`;
    const __adzanCache = (global.__adzanBridge && typeof global.__adzanBridge.cache === 'function') ? global.__adzanBridge.cache() : null;
    if (__adzanCache?.timings) {
        const s = __adzanCache.timings;
        text += `\n📅 <b>Jadwal Hari Ini:</b>\n🌅 Subuh: <code>${s.Fajr || '-'}</code>\n☀️ Dzuhur: <code>${s.Dhuhr || '-'}</code>\n🌤️ Ashar: <code>${s.Asr || '-'}</code>\n🌆 Maghrib: <code>${s.Maghrib || '-'}</code>\n🌙 Isya: <code>${s.Isha || '-'}</code>`;
    }
    text += `\n${SEP}`;
    return text;
}

function adminAdzanKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback(`🕌 Adzan: ${ADZAN_ENABLED ? 'ON' : 'OFF'}`, "ap_adzan_toggle")],
        [Markup.button.callback("🔄 Refresh Jadwal", "ap_adzan_refresh")],
        [Markup.button.callback("🧪 Test Broadcast", "ap_adzan_test")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function adminOkecKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback("💰 Cek Saldo OKEConnect", "ap_ceksaldo")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function adminStatKb() {
    // [v7.1 HAPUS] Tombol backup DIHAPUS dari panel Gmail:
    // '⏱️ Set Auto Backup' (ap_setbackup), '💾 Backup Manual' (ap_backup),
    // '📥 Get Backup' (ap_getbackup), '📋 Restore Info' (ap_restoreinfo),
    // '🗑️ Hapus Backup' (ap_delbackup_confirm)
    // -> backup/restore kini TERPUSAT di ADMIN BOT UTAMA (menu utama HUB):
    //    Global Backup + Restore Global Backup + Set Auto Backup.
    return Markup.inlineKeyboard([
        [Markup.button.callback("📊 Statistik Bot", "ap_totalusers")],
        [Markup.button.callback("📢 Broadcast Manual", "ap_broadcast")],
        [Markup.button.callback(`🤖 Auto Broadcast: ${AUTO_BROADCAST_ENABLED ? 'ON' : 'OFF'} (${AUTO_BROADCAST_INTERVAL_MINUTES}m)`, "ap_autobc")],
        [Markup.button.callback("🔍 Check Database", "ap_checkdb")],
        [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
    ]);
}

function setGmailConfigText() {
    const prefixStatus = Number(GMAIL_PREFIX_ENABLED) === 1 ? `✅ ON (${escapeHtml(GMAIL_PREFIX)})` : `❌ OFF`;
    const suffixStatus = Number(GMAIL_SUFFIX_ENABLED) === 1 ? `✅ ON (${escapeHtml(GMAIL_SUFFIX)})` : `❌ OFF`;
    const randomDigitsStatus = Number(GMAIL_RANDOM_DIGITS_ENABLED) === 1 ? `✅ ON (+${GMAIL_RANDOM_MIN}-${GMAIL_RANDOM_MAX} angka acak)` : `❌ OFF`;
    const samplePassword = Number(GMAIL_RANDOM_DIGITS_ENABLED) === 1 ? `${GMAIL_PASSWORD}1234` : GMAIL_PASSWORD;
    const samplePrefix = Number(GMAIL_PREFIX_ENABLED) === 1 ? escapeHtml(GMAIL_PREFIX) : '';
    const sampleSuffix = Number(GMAIL_SUFFIX_ENABLED) === 1 ? escapeHtml(GMAIL_SUFFIX || '') : '';
    return `${SEP}\n⚙️ <b>CUSTOM INI - GMAIL GENERATOR</b>\n\n📧 <b>Konfigurasi Saat Ini:</b>\n\n🔹 Prefix Email: <b>${prefixStatus}</b>\n🔹 Suffix Email: <b>${suffixStatus}</b>\n🔹 Password: <code>${escapeHtml(GMAIL_PASSWORD)}</code>\n🔹 Random Digits: <b>${randomDigitsStatus}</b>\n🔹 Birth Year: <code>${escapeHtml(GMAIL_BIRTH_YEAR)}</code>\n🔹 Last Name: <code>${escapeHtml(GMAIL_LAST_NAME || '(tidak perlu)')}</code>\n🔹 Random Letters: <code>${GMAIL_RANDOM_MIN} - ${GMAIL_RANDOM_MAX}</code>\n\n📝 <b>Contoh Email:</b> <code>${samplePrefix}xxx${sampleSuffix}@gmail.com</code>\n🔑 <b>Contoh Password:</b> <code>${escapeHtml(samplePassword)}</code>\n\n💡 Klik tombol di bawah untuk mengubah nilai atau On/Off Prefix, Suffix & Random Digits.\n⚠️ Perubahan berlaku untuk pembuatan Gmail baru saja.\n${SEP}`;
}

function setGmailConfigKeyboard() {
    const prefixStatus = Number(GMAIL_PREFIX_ENABLED) === 1 ? `✅ ON` : `❌ OFF`;
    const suffixStatus = Number(GMAIL_SUFFIX_ENABLED) === 1 ? `✅ ON` : `❌ OFF`;
    const randomDigitsStatus = Number(GMAIL_RANDOM_DIGITS_ENABLED) === 1 ? `✅ ON` : `❌ OFF`;
    return Markup.inlineKeyboard([
        [Markup.button.callback(`🔹 Prefix: ${GMAIL_PREFIX}`, "gc_edit:prefix"), Markup.button.callback(`🔹 Suffix: ${GMAIL_SUFFIX}`, "gc_edit:suffix")],
        [Markup.button.callback(`⚙️ Prefix: ${prefixStatus}`, "gc_toggle:prefix"), Markup.button.callback(`⚙️ Suffix: ${suffixStatus}`, "gc_toggle:suffix")],
        [Markup.button.callback(`🔑 Pass: ${GMAIL_PASSWORD}`, "gc_edit:password"), Markup.button.callback(`🔢 Random Digits: ${randomDigitsStatus}`, "gc_toggle:random_digits")],
        [Markup.button.callback(`📅 Year: ${GMAIL_BIRTH_YEAR}`, "gc_edit:birth_year"), Markup.button.callback(`👤 Last: ${GMAIL_LAST_NAME || '-'}`, "gc_edit:last_name")],
        [Markup.button.callback(`🎲 Random: ${GMAIL_RANDOM_MIN}-${GMAIL_RANDOM_MAX}`, "gc_edit:random")],
        [Markup.button.callback("🔄 Refresh", "gc_refresh")],
        [Markup.button.callback("⬅️ Kembali ke Admin Panel", "ap:main")]
    ]);
}

function setRewardMenuText() {
    return `${SEP}\n⚙️ <b>KONTROL REWARD & WITHDRAWAL</b>\n\n💰 <b>Pengaturan Saat Ini:</b>\n\n📝 Reward Registrasi Gmail: <b>${formatRupiah(REGISTER_REWARD)}</b>\n👥 Reward Referral: <b>${formatRupiah(REFERRAL_REWARD)}</b>\n💸 Minimal Withdrawal: <b>${formatRupiah(MIN_WITHDRAWAL)}</b>\n🛡️ Waktu Garansi Pembeli: <b>${getGaransiHoldMinutesLive()} menit</b>\n\n💡 Klik tombol di bawah untuk ubah nilai.\n${SEP}`;
}

function setRewardKeyboard() {
    return Markup.inlineKeyboard([
        [Markup.button.callback(`📝 Register: ${formatRupiah(REGISTER_REWARD)}`, "sr_edit:register"), Markup.button.callback(`👥 Referral: ${formatRupiah(REFERRAL_REWARD)}`, "sr_edit:referral")],
        [Markup.button.callback(`💸 Min WD: ${formatRupiah(MIN_WITHDRAWAL)}`, "sr_edit:minwd")],
        [Markup.button.callback(`🛡️ Waktu Garansi: ${getGaransiHoldMinutesLive()} menit`, "sr_edit:garansi")],
        [Markup.button.callback("🔄 Refresh", "sr_refresh")],
        [Markup.button.callback("⬅️ Kembali ke Admin Panel", "ap:main")]
    ]);
}

// [v4.1] Handler panel admin diekstrak jadi fungsi bernama __gmlAdminPanelOpen
// dan dipajang di global, supaya tombol '🛠️ ADMIN GMAIL' di menu utama (Hub)
// memakai FUNGSI ASLI YANG SAMA PERSIS dgn tombol '🛠️ Admin Panel' di menu
// Gmail (bukan replika) -> tampilan 100% identik otomatis.
var __gmlAdminPanelOpen = async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await sendNew(ctx, adminPanelText(), adminPanelMainKb(), 'admin'); }
    catch (e) { await reportError(ctx, "admin_panel", e); }
};
regMenuHandler("🛠️ Admin Panel", "gml_admin_panel", __gmlAdminPanelOpen);
global.__gmlAdminPanelOpen = __gmlAdminPanelOpen;

bot.action("ap:main", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminPanelText(), adminPanelMainKb(), 'admin'); } catch (e) {}
});

bot.action("ap:close", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery("Panel ditutup");
        await ctx.deleteMessage().catch(() => {});
        const balance = getBalance(ctx.from.id);
        await sendNew(ctx, `${SEP}\n👋 <b>Halo Admin!</b>\n\n💰 Saldo: <b>${formatRupiah(balance)}</b>\n\n👇 Pilih menu di bawah.\n${SEP}`, mainMenu(ctx.from.id), 'admin');
    } catch (e) {}
});

// ======================================================
// 🖥️ VPS EXPIRY ADMIN HANDLERS
// ======================================================
bot.action("ap:vps", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const info = getVpsCountdownInfo();
        let text = `${SEP}\n🖥️ <b>SET EXPIRASI VPS</b>\n\n`;
        text += `📛 Nama VPS: <code>${escapeHtml(VPS_NAME)}</code>\n`;
        if (VPS_EXPIRY) {
            text += `📅 Tanggal Exp: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n`;
            if (info) {
                if (info.expired) {
                    text += `🔴 Status: <b>EXPIRED</b> ⚠️\n`;
                } else {
                    text += `🟢 Status: <b>AKTIF</b>\n`;
                    text += `⏰ Sisa: <b>${info.days} hari ${info.hours} jam ${info.minutes} menit ${info.seconds} detik</b>\n`;
                }
            }
        } else {
            text += `📅 Tanggal Exp: <b>Belum diatur</b>\n`;
        }
        text += `\n💡 Klik tombol di bawah untuk mengatur:\n${SEP}`;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard([
            [Markup.button.callback("📅 Set Tanggal Exp", "ap_vps:setdate"), Markup.button.callback("📛 Set Nama VPS", "ap_vps:setname")],
            [Markup.button.callback("🗑️ Hapus Setting VPS", "ap_vps:clear")],
            [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
        ]), 'admin');
    } catch (e) { console.log("ap:vps error:", e.message); }
});

bot.action("ap_vps:setdate", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetVps = 'date';
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n📅 <b>SET TANGGAL EXPIRASI VPS</b>\n\n` +
            `Silakan <b>ketik</b> tanggal expirasi VPS.\n\n` +
            `✅ Format yang didukung:\n` +
            `• <code>2026-12-31</code> (tanggal saja, jam 23:59)\n` +
            `• <code>2026-12-31 23:59</code> (tanggal + jam)\n` +
            `• <code>31/12/2026</code> (format Indonesia)\n` +
            `• <code>31-12-2026 23:59</code>\n\n` +
            `Ketik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:vps")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_vps:setname", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetVps = 'name';
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n📛 <b>SET NAMA VPS</b>\n\n` +
            `Nama saat ini: <code>${escapeHtml(VPS_NAME)}</code>\n\n` +
            `Silakan <b>ketik</b> nama VPS baru.\n\n` +
            `Ketik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:vps")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_vps:clear", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n🗑️ <b>KONFIRMASI HAPUS SETTING VPS</b>\n\n` +
            `Yakin ingin menghapus setting VPS?\n\n` +
            `Data yang akan dihapus:\n` +
            `• Nama VPS\n` +
            `• Tanggal Expirasi\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("✅ Ya, Hapus", "ap_vps:clear_exec")],
                [Markup.button.callback("❌ Batal", "ap:vps")]
            ]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_vps:clear_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        VPS_EXPIRY = '';
        VPS_NAME = 'VPS Server';
        saveSetting('vps_expiry', '');
        saveSetting('vps_name', 'VPS Server');
        await ctx.answerCbQuery("✅ Setting VPS dihapus");
        await sendEdit(ctx, adminPanelText(), adminPanelMainKb(), 'admin');
    } catch (e) {}
});

bot.action("ap:gmail", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminGmailText(), adminGmailKb(), 'admin'); } catch (e) {}
});

bot.action(/^ap_lg:(pending|checking|all):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const filter = ctx.match[1];
        const page = Number(ctx.match[2]);
        const session = getSession(ctx.from.id);
        session.apLgFilter = filter; session.apLgPage = page;
        await ctx.answerCbQuery(`📄 ${filter} - Hal ${page}`);
        const result = formatListGmailAdmin(filter, page);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_jual:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const id = Number(ctx.match[1]);
        const emailData = db.prepare(`SELECT * FROM emails WHERE id = ?`).get(id);
        if (!emailData) return ctx.answerCbQuery("❌ ID tidak ditemukan", { show_alert: true });
        db.prepare(`UPDATE emails SET task_status = 'Checking' WHERE id = ?`).run(id);
        await ctx.answerCbQuery(`✅ #${id} → Sedang Dijual`);
        try { await sendToChat(emailData.used_by, `${SEP}\nℹ️ Status Gmail (${emailData.email})\n✅ Diperbarui menjadi\n✅ Sedang Dijual Menunggu Pembeli.\n${SEP}`); } catch (e) {}
        await sendJualChannelNotif(emailData); // 📦 [ADMIN AKSI v1] notip channel: akun siap dijual
        const session = getSession(ctx.from.id);
        const result = formatListGmailAdmin(session.apLgFilter || 'pending', session.apLgPage || 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action("ap_jualsemuah", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const pendingEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'Pending'`).all();
        if (pendingEmails.length === 0) return ctx.answerCbQuery("⚠️ Tidak ada Gmail pending", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📦 <b>KONFIRMASI JUAL SEMUA</b>\n\n⚠️ Anda akan mengubah <b>${pendingEmails.length} Gmail Pending</b> menjadi "Sedang Dijual".\n\nYakin?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Jual Semua", "ap_jualsemuah_exec")], [Markup.button.callback("❌ Batal", "ap_lg:pending:1")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_jualsemuah_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const pendingEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'Pending'`).all();
        if (pendingEmails.length === 0) return ctx.answerCbQuery("⚠️ Tidak ada data", { show_alert: true });
        const updateStmt = db.prepare(`UPDATE emails SET task_status = 'Checking' WHERE id = ?`);
        const updateAll = db.transaction((emails) => { for (const email of emails) updateStmt.run(email.id); });
        updateAll(pendingEmails);
        for (const email of pendingEmails) {
            try { await sendToChat(email.used_by, `${SEP}\nℹ️ Status Gmail (${email.email}) diperbarui menjadi "Sedang Dijual Menunggu Pembeli".\n${SEP}`); } catch (e) {}
            await sendJualChannelNotif(email); // 📦 [ADMIN AKSI v1] notip channel per akun (sejajar pola Terjual Semua)
        }
        await ctx.answerCbQuery(`✅ ${pendingEmails.length} Gmail dijual`);
        const result = formatListGmailAdmin('pending', 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action("ap_terjualsemuah", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const checkingEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'Checking'`).all();
        if (checkingEmails.length === 0) return ctx.answerCbQuery("⚠️ Tidak ada Gmail sedang dijual", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n✅ <b>KONFIRMASI TERJUAL SEMUA</b>\n\n⚠️ Anda akan menandai <b>${checkingEmails.length} Gmail</b> sebagai "Sudah Terjual".\n💰 Reward per akun: ${formatRupiah(REGISTER_REWARD)}\n💰 Total: ${formatRupiah(REGISTER_REWARD * checkingEmails.length)}\n\nYakin?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Terjual Semua", "ap_terjualsemuah_exec")], [Markup.button.callback("❌ Batal", "ap_lg:checking:1")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_terjualsemuah_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const checkingEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'Checking'`).all();
        if (checkingEmails.length === 0) return ctx.answerCbQuery("⚠️ Tidak ada data", { show_alert: true });
        const transaction = db.transaction(() => {
            for (const email of checkingEmails) {
                db.prepare(`UPDATE emails SET task_status = 'Approved' WHERE id = ?`).run(email.id);
                db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(REGISTER_REWARD, email.used_by);
            }
        });
        transaction();
        for (const email of checkingEmails) {
            try { await sendToChat(email.used_by, `${SEP}\n✅ <b>TASK DISETUJUI</b>\n\nAkun Gmail (${email.email}) telah terjual.\n💰 Reward: ${formatRupiah(REGISTER_REWARD)} masuk ke saldo.\n${SEP}`, null, 'withdraw'); } catch (e) {}
            await giveReferralBonus(email.used_by, email);
            await sendSoldChannelNotif(email);
        }
        await ctx.answerCbQuery(`✅ ${checkingEmails.length} Gmail terjual`);
        const result = formatListGmailAdmin('checking', 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_terjual:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const id = Number(ctx.match[1]);
        const emailData = db.prepare(`SELECT * FROM emails WHERE id = ?`).get(id);
        if (!emailData) return ctx.answerCbQuery("❌ ID tidak ditemukan", { show_alert: true });
        const transaction = db.transaction(() => {
            db.prepare(`UPDATE emails SET task_status = 'Approved' WHERE id = ?`).run(id);
            db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(REGISTER_REWARD, emailData.used_by);
        });
        transaction();
        await ctx.answerCbQuery(`✅ #${id} → Sudah Terjual`);
        try { await sendToChat(emailData.used_by, `${SEP}\n✅ <b>TASK DISETUJUI</b>\n\nAkun Gmail (${emailData.email}) telah terjual.\n💰 Reward: ${formatRupiah(REGISTER_REWARD)} masuk ke saldo.\n${SEP}`, null, 'withdraw'); } catch (e) {}
        await giveReferralBonus(emailData.used_by, emailData);
        await sendSoldChannelNotif(emailData);
        const session = getSession(ctx.from.id);
        const result = formatListGmailAdmin(session.apLgFilter || 'pending', session.apLgPage || 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_reject:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const id = Number(ctx.match[1]);
        const emailData = db.prepare(`SELECT * FROM emails WHERE id = ?`).get(id);
        if (!emailData) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        const text = `${SEP}\n🚫 <b>TOLAK GMAIL #${id}</b>\n📧 <code>${escapeHtml(emailData.email)}</code>\n\n👉 Pilih alasan penolakan:\n${SEP}`;
        const keyboard = Markup.inlineKeyboard([
            [Markup.button.callback("📞 Nomor Pemulihan", `ap_rej_gmail:${id}:phone`), Markup.button.callback("📧 Email Pemulihan", `ap_rej_gmail:${id}:email_rec`)],
            [Markup.button.callback("🔑 Password Salah", `ap_rej_gmail:${id}:pass`), Markup.button.callback("👤 Nama Tidak Sesuai", `ap_rej_gmail:${id}:name`)],
            [Markup.button.callback("📅 Tahun Lahir Salah", `ap_rej_gmail:${id}:year`), Markup.button.callback("🚫 Gmail Bermasalah", `ap_rej_gmail:${id}:gmail_issue`)],
            [Markup.button.callback("❌ Lainnya", `ap_rej_gmail:${id}:other`)],
            [Markup.button.callback("⬅️ Batal", "ap:gmail")]
        ]);
        await sendEdit(ctx, text, keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_rej_gmail:(\d+):(.+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const id = Number(ctx.match[1]);
        const rule = ctx.match[2];
        const emailData = db.prepare(`SELECT * FROM emails WHERE id = ?`).get(id);
        if (!emailData) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        const reasons = {
            phone: "Anda menambahkan Nomor Pemulihan.",
            email_rec: "Anda menambahkan Email Pemulihan.",
            pass: "Password salah.",
            name: "Nama tidak sesuai instruksi.",
            year: "Tahun lahir salah.",
            gmail_issue: "Akun tidak terjual karena Gmail bermasalah (terdeteksi diblokir/suspend).",
            other: "Tidak mematuhi rules."
        };
        const reasonText = reasons[rule] || "Tidak mematuhi rules.";
        // 🟩 [ALASAN TOLAK] simpan alasan ke DB → ikut dump → webgmail tampilkan
        db.prepare(`UPDATE emails SET task_status = 'Rejected', reject_reason = ? WHERE id = ?`).run(reasonText, id);
        await ctx.answerCbQuery("✅ Ditolak");
        try { await sendToChat(emailData.used_by, `${SEP}\n❌ <b>TASK DITOLAK</b>\n\n🙏 Akun (${emailData.email}) ditolak.\n🚫 Alasan: ${reasonText}\n${SEP}`); } catch (e) {}
        await sendRejectedChannelNotif(emailData, reasonText); // ❌ [ADMIN AKSI v1] notip channel: akun ditolak + alasan
        await sendEdit(ctx, adminGmailText(), adminGmailKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_addgmail", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminAddGmail = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n➕ <b>TAMBAH STOK GMAIL (BATCH)</b>\n\nSilakan <b>ketik</b> email Gmail (bisa banyak baris, pisahkan ENTER).\n\n• Maksimal 100 per batch\n• Cukup masukkan email saja\n• Data lain otomatis dari config\n\nKetik /cancel untuk membatalkan.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:gmail")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_stock", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const available = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE status = 'available'`).get();
        const used = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE status = 'used'`).get();
        const stocks = db.prepare(`SELECT created_at FROM emails WHERE status = 'available' AND created_at IS NOT NULL`).all();
        let countdownText = "Tidak ada stok.";
        let warningCount = 0;
        if (stocks.length > 0) {
            let minTimeLeft = Infinity;
            const nowMs = Date.now();
            const purgeMs = STOCK_TIME_MINUTES * 60 * 1000;
            const warningMs = STOCK_WARNING_MINUTES * 60 * 1000;
            for (const s of stocks) {
                const createdMs = getEmailCreatedMs(s.created_at);
                if (createdMs) {
                    const timeLeft = (createdMs + purgeMs) - nowMs;
                    if (timeLeft < minTimeLeft) minTimeLeft = timeLeft;
                    if (timeLeft <= warningMs) warningCount++;
                }
            }
            if (minTimeLeft !== Infinity) {
                const sec = Math.max(0, Math.floor(minTimeLeft / 1000));
                const h = Math.floor(sec / 3600);
                const m = Math.floor((sec % 3600) / 60);
                const s = sec % 60;
                countdownText = h > 0 ? `${h}j ${m}m ${s}d` : `${m}m ${s}d`;
            }
        }
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📊 <b>STOK GMAIL</b>\n\n✅ Tersedia: <b>${available.t}</b>\n✅ Dipakai: <b>${used.t}</b>\n⏰ Autohapus terdekat: <code>${countdownText}</code>\n⚙️ Batas: ${STOCK_TIME_MINUTES} menit\n⚠️ Warning: ≤${STOCK_WARNING_MINUTES} menit\n🚨 Hampir Habis: ${warningCount} akun\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("🔄 Refresh", "ap_stock")], [Markup.button.callback("⬅️ Kembali", "ap:gmail")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_clearstock_confirm", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const available = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE status = 'available'`).get();
        if (available.t === 0) return ctx.answerCbQuery("⚠️ Tidak ada stok", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🗑️ <b>KONFIRMASI HAPUS STOK</b>\n\n⚠️ Anda akan menghapus <b>${available.t} akun Gmail</b> dari stok.\n\nYakin?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Hapus Semua", "ap_clearstock_exec")], [Markup.button.callback("❌ Batal", "ap:gmail")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_clearstock_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const result = db.prepare(`DELETE FROM emails WHERE status = 'available'`).run();
        await ctx.answerCbQuery(`✅ ${result.changes} stok dihapus`);
        await sendEdit(ctx, adminGmailText(), adminGmailKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autogen_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        AUTO_GENERATE_ENABLED = AUTO_GENERATE_ENABLED ? 0 : 1;
        saveSetting('auto_generate_enabled', AUTO_GENERATE_ENABLED);
        await ctx.answerCbQuery(`AutoGen ${AUTO_GENERATE_ENABLED ? 'ON' : 'OFF'}`);
        await sendEdit(ctx, adminGmailText(), adminGmailKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_setgmail", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        delete session.setGmailConfigInput;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, setGmailConfigText(), setGmailConfigKeyboard(), 'admin');
    } catch (e) {}
});

bot.action("ap_setstocktime", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n⏰ <b>SET WAKTU STOK</b>\n\n⏰ Durasi Stok: <b>${STOCK_TIME_MINUTES} menit</b>\n⚠️ Warning: <b>≤${STOCK_WARNING_MINUTES} menit</b>\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("⏰ Set Durasi", "ap_sst:time"), Markup.button.callback("⚠️ Set Warning", "ap_sst:warning")], [Markup.button.callback("⬅️ Kembali", "ap:gmail")]]), 'admin');
    } catch (e) {}
});

bot.action(/^ap_sst:(time|warning)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const field = ctx.match[1];
        const session = getSession(ctx.from.id);
        session.adminSetStockTime = field;
        const label = field === 'time' ? 'DURASI STOK' : 'WARNING THRESHOLD';
        const current = field === 'time' ? STOCK_TIME_MINUTES : STOCK_WARNING_MINUTES;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n✏️ <b>SET ${label}</b>\n\nNilai saat ini: <b>${current} menit</b>\n\nSilakan <b>ketik</b> nilai baru (dalam menit).\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_setstocktime")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_autojual", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🔄 <b>AUTO-JUAL OTOMATIS</b>\n\n⚙️ Status: ${AUTO_JUAL_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n⏱️ Waktu: <b>${AUTO_JUAL_MINUTES} menit</b>\n\n📌 <b>Cara Kerja:</b>\nSaat user klik <b>Done → Konfirmasi</b>, status menjadi <i>Pending</i>.\nSetelah <b>${AUTO_JUAL_MINUTES} menit</b>, otomatis berubah menjadi <b>Sedang Dijual</b>.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback(`🔄 Toggle: ${AUTO_JUAL_ENABLED ? 'ON → OFF' : 'OFF → ON'}`, "ap_autojual_toggle")], [Markup.button.callback("⏱️ Set Waktu (menit)", "ap_autojual_settime")], [Markup.button.callback("⬅️ Kembali", "ap:gmail")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_autojual_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        AUTO_JUAL_ENABLED = AUTO_JUAL_ENABLED ? 0 : 1;
        saveSetting('auto_jual_enabled', AUTO_JUAL_ENABLED);
        await ctx.answerCbQuery(`Auto-Jual ${AUTO_JUAL_ENABLED ? 'AKTIF' : 'MATI'}`);
        await sendEdit(ctx, adminGmailText(), adminGmailKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autojual_settime", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetAutoJualTime = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n⏱️ <b>SET WAKTU AUTO-JUAL</b>\n\nNilai saat ini: <b>${AUTO_JUAL_MINUTES} menit</b>\n\nSilakan <b>ketik</b> nilai baru (dalam menit, minimal 1).\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_autojual")]]), 'admin');
    } catch (e) {}
});

bot.action("ap:task", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminTaskText(), adminTaskKb(), 'admin'); } catch (e) {}
});

bot.action("ap_tasks_list", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const tasks = db.prepare(`SELECT * FROM tasks ORDER BY id DESC`).all();
        let text = `${SEP}\n📋 <b>DAFTAR TASK</b>\n\n`;
        if (!tasks.length) text += `📭 Belum ada task.`;
        else for (const t of tasks) text += `#${t.id} <b>${escapeHtml(t.title)}</b>\n💰 ${formatRupiah(t.reward)} | 📌 ${t.status}\n\n`;
        text += `${SEP}`;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:task")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_addtask", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminAddTask = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n➕ <b>TAMBAH TASK</b>\n\nKetik dengan format:\n\n<code>Judul|Deskripsi|Reward</code>\n\nContoh:\n<code>Follow IG|Follow akun resmi|3000</code>\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:task")]]), 'admin');
    } catch (e) {}
});

bot.action(/^ap_subs:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const page = Number(ctx.match[1]);
        await ctx.answerCbQuery(`📄 Hal ${page}`);
        const result = formatListSubmissionsAdmin(page);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_approve:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const subId = Number(ctx.match[1]);
        const submission = db.prepare(`SELECT * FROM submissions WHERE id = ?`).get(subId);
        if (!submission) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        if (submission.status !== "pending") return ctx.answerCbQuery("⚠️ Sudah diproses", { show_alert: true });
        const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(submission.task_id);
        if (!task) return ctx.answerCbQuery("❌ Task tidak ditemukan", { show_alert: true });
        const transaction = db.transaction(() => {
            db.prepare(`UPDATE submissions SET status = 'approved' WHERE id = ?`).run(subId);
            db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(task.reward, submission.user_id);
        });
        transaction();
        await ctx.answerCbQuery(`✅ #${subId} Approved`);
        try { await sendToChat(submission.user_id, `${SEP}\n✅ <b>TASK DISETUJUI</b>\n\n📝 ${task.title}\n💰 Reward: ${formatRupiah(task.reward)}\n${SEP}`, null, 'withdraw'); } catch (e) {}
        const result = formatListSubmissionsAdmin(1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_rejectsub:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const subId = Number(ctx.match[1]);
        const submission = db.prepare(`SELECT * FROM submissions WHERE id = ?`).get(subId);
        if (!submission) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        if (submission.status !== "pending") return ctx.answerCbQuery("⚠️ Sudah diproses", { show_alert: true });
        db.prepare(`UPDATE submissions SET status = 'rejected' WHERE id = ?`).run(subId);
        await ctx.answerCbQuery(`❌ #${subId} Rejected`);
        try { await sendToChat(submission.user_id, `${SEP}\n❌ <b>TASK DITOLAK</b>\n\nSubmission #${subId} ditolak.\n${SEP}`); } catch (e) {}
        const result = formatListSubmissionsAdmin(1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_viewphoto:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const subId = Number(ctx.match[1]);
        const submission = db.prepare(`SELECT * FROM submissions WHERE id = ?`).get(subId);
        if (!submission || !submission.proof || !submission.proof.startsWith('PHOTO:')) return ctx.answerCbQuery("❌ Foto tidak ada", { show_alert: true });
        const fileId = submission.proof.replace('PHOTO:', '');
        await ctx.answerCbQuery("📸 Mengirim...");
        await bot.telegram.sendPhoto(ADMIN_ID, fileId, { caption: `${SEP}\n📸 Foto Submission #${subId}\n${SEP}`, parse_mode: "HTML" });
    } catch (e) {}
});

bot.action("ap:saldo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, `${SEP}\n💰 <b>MANAJEMEN SALDO USER</b>\n\nPilih aksi:\n${SEP}`, adminSaldoKb(), 'admin'); } catch (e) {}
});

bot.action("ap_ceksaldouser", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminCekSaldoUser = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🔍 <b>CEK SALDO USER</b>\n\nSilakan <b>ketik</b> User ID.\n\nKetik /cancel untuk batal.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:saldo")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_addsaldo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSaldoFlow = { step: 'userid', type: 'add' };
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n➕ <b>TAMBAH SALDO USER</b>\n\nStep 1/3: Silakan <b>ketik</b> User ID.\n\nKetik /cancel untuk batal.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:saldo")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_minsaldo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSaldoFlow = { step: 'userid', type: 'min' };
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n➖ <b>KURANGI SALDO USER</b>\n\nStep 1/3: Silakan <b>ketik</b> User ID.\n\nKetik /cancel untuk batal.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:saldo")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_setsaldo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSaldoFlow = { step: 'userid', type: 'set' };
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🔧 <b>SET SALDO USER</b>\n\nStep 1/3: Silakan <b>ketik</b> User ID.\n\nKetik /cancel untuk batal.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:saldo")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_listlogs", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminListLogs = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📜 <b>RIWAYAT LOG SALDO</b>\n\nSilakan <b>ketik</b> User ID.\n\nKetik /cancel untuk batal.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:saldo")]]), 'admin');
    } catch (e) {}
});

bot.action("ap:reward", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, setRewardMenuText(), setRewardKeyboard(), 'admin'); } catch (e) {}
});

bot.action(/^sr_edit:(register|referral|minwd|garansi)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const labels = {
            register: { name: 'Reward Registrasi Gmail', current: REGISTER_REWARD },
            referral: { name: 'Reward Referral', current: REFERRAL_REWARD },
            minwd: { name: 'Minimal Withdrawal', current: MIN_WITHDRAWAL },
            garansi: { name: 'Waktu Garansi Pembeli', current: getGaransiHoldMinutesLive() }
        };
        const info = labels[type];
        await ctx.answerCbQuery().catch(() => {});
        // 🛡️ Garansi = satuan MENIT (bukan rupiah); preset lain tetap nominal uang
        const presets = type === 'garansi' ? [15, 30, 60, 90, 120, 180] : type === 'register' ? [1000, 2000, 3000, 5000, 10000] : type === 'referral' ? [50, 100, 200, 500, 1000] : [500, 1000, 2000, 5000, 10000];
        const fmtVal = (v) => type === 'garansi' ? `${v} menit` : formatRupiah(v);
        const presetButtons = [];
        for (let i = 0; i < presets.length; i += 3) {
            const row = presets.slice(i, i + 3).map(v => Markup.button.callback(fmtVal(v), `sr_set:${type}:${v}`));
            presetButtons.push(row);
        }
        presetButtons.push([Markup.button.callback("✏️ Input Manual", `sr_input:${type}`)]);
        presetButtons.push([Markup.button.callback("⬅️ Kembali", "ap:reward")]);
        await sendEdit(ctx, `${SEP}\n⚙️ <b>UBAH ${info.name.toUpperCase()}</b>\n\n💰 Nilai saat ini: <b>${fmtVal(info.current)}</b>\n\nPilih nilai preset di bawah atau input manual:\n${SEP}`, Markup.inlineKeyboard(presetButtons), 'admin');
    } catch (e) {}
});

bot.action(/^sr_set:(register|referral|minwd|garansi):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const val = Number(ctx.match[2]);
        if (type === 'register') { REGISTER_REWARD = val; saveSetting('register_reward', val); }
        else if (type === 'referral') { REFERRAL_REWARD = val; saveSetting('referral_reward', val); }
        else if (type === 'minwd') { MIN_WITHDRAWAL = val; saveSetting('min_withdrawal', val); }
        else if (type === 'garansi') {
            // 🛡️ [SET WAKTU GARANSI] simpan ke settings -> ikut terbaca bot toko (bot-buyer.js)
            if (val < 1) return ctx.answerCbQuery("❌ Minimal 1 menit", { show_alert: true });
            if (val > 1440) return ctx.answerCbQuery("❌ Maksimal 1440 menit (24 jam)", { show_alert: true });
            GARANSI_HOLD_MINUTES = val; saveSetting('garansi_hold_minutes', val); resetGaransiLiveCache(); // 🛡️ [GARANSI LIVE] refresh cache
        }
        await ctx.answerCbQuery(type === 'garansi' ? `✅ ${val} menit` : `✅ ${formatRupiah(val)}`);
        await sendEdit(ctx, setRewardMenuText(), setRewardKeyboard(), 'admin');
    } catch (e) {}
});

bot.action(/^sr_input:(register|referral|minwd|garansi)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const type = ctx.match[1];
        const session = getSession(ctx.from.id);
        session.setRewardInput = type;
        await ctx.answerCbQuery().catch(() => {});
        const hintText = type === 'garansi'
            ? `Silakan <b>ketik</b> durasi garansi baru (menit, angka saja).\n\nContoh: <code>60</code> = 1 jam\nMin: 1 menit • Maks: 1440 menit (24 jam)`
            : `Silakan <b>ketik</b> nilai baru (angka tanpa titik/koma).\n\nContoh: <code>5000</code>`;
        await sendEdit(ctx, `${SEP}\n✏️ <b>INPUT MANUAL</b>\n\n${hintText}\n\nKetik /cancel untuk membatalkan.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:reward")]]), 'admin');
    } catch (e) {}
});

bot.action("sr_refresh", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery("🔄 Diperbarui"); await sendEdit(ctx, setRewardMenuText(), setRewardKeyboard(), 'admin'); } catch (e) {}
});

bot.action("ap:wd", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminWdText(), adminWdKb(), 'admin'); } catch (e) {}
});

bot.action(/^ap_lwd:(pending|approved|rejected|all):(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const filter = ctx.match[1];
        const page = Number(ctx.match[2]);
        await ctx.answerCbQuery(`📄 ${filter} - Hal ${page}`);
        const result = formatListWdAdmin(filter, page);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_paywd:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const wdId = Number(ctx.match[1]);
        const wd = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(wdId);
        if (!wd) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        if (wd.status !== "pending") return ctx.answerCbQuery("⚠️ Sudah diproses", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n✅ <b>KONFIRMASI PEMBAYARAN</b>\n\n🆔 #${wdId}\n👤 User: <code>${wd.user_id}</code>\n💰 ${formatRupiah(wd.amount)}\n💳 <code>${escapeHtml(wd.payment)}</code>\n\nYakin bayar manual?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Bayar", `ap_paywd_exec:${wdId}`)], [Markup.button.callback("❌ Batal", "ap_lwd:pending:1")]]), 'admin');
    } catch (e) {}
});

bot.action(/^ap_paywd_exec:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const wdId = Number(ctx.match[1]);
        const wd = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(wdId);
        if (!wd || wd.status !== "pending") return ctx.answerCbQuery("❌ Invalid", { show_alert: true });
        db.prepare(`UPDATE withdrawals SET status = 'approved' WHERE id = ?`).run(wdId);
        await ctx.answerCbQuery(`✅ #${wdId} Dibayar`).catch(() => {});
        try { await sendToChat(wd.user_id, `${SEP}\n✅ <b>PENARIKAN DIBAYARKAN</b>\n\n#${wdId} - ${formatRupiah(wd.amount)}\n💳 <code>${escapeHtml(wd.payment)}</code>\n${SEP}`, null, 'withdraw'); } catch (e) {}
        // 💎 [PREMIUM] Notip channel: WD dibayar manual oleh admin (tampilan bagus)
        await sendWdChannelNotif(wd, { mode: 'manual' });
        const result = formatListWdAdmin('pending', 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action(/^ap_rejectwd:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const wdId = Number(ctx.match[1]);
        const wd = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(wdId);
        if (!wd) return ctx.answerCbQuery("❌ Tidak ditemukan", { show_alert: true });
        if (wd.status !== "pending") return ctx.answerCbQuery("⚠️ Sudah diproses", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n❌ <b>KONFIRMASI TOLAK PENARIKAN</b>\n\n🆔 #${wdId}\n👤 User: <code>${wd.user_id}</code>\n💰 ${formatRupiah(wd.amount)}\n\nSaldo akan dikembalikan. Yakin?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Tolak", `ap_rejectwd_exec:${wdId}`)], [Markup.button.callback("❌ Batal", "ap_lwd:pending:1")]]), 'admin');
    } catch (e) {}
});

bot.action(/^ap_rejectwd_exec:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const wdId = Number(ctx.match[1]);
        const wd = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(wdId);
        if (!wd || wd.status !== "pending") return ctx.answerCbQuery("❌ Invalid", { show_alert: true });
        const transaction = db.transaction(() => {
            db.prepare(`UPDATE withdrawals SET status = 'rejected' WHERE id = ?`).run(wdId);
            db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(wd.amount, wd.user_id);
        });
        transaction();
        await ctx.answerCbQuery(`❌ #${wdId} Ditolak`).catch(() => {});
        try { await sendToChat(wd.user_id, `${SEP}\n❌ <b>PENARIKAN DITOLAK</b>\n\n#${wdId} - ${formatRupiah(wd.amount)} dikembalikan ke saldo.\n💳 <code>${escapeHtml(wd.payment)}</code>\n${SEP}`); } catch (e) {}
        // 💎 [PREMIUM] Notip channel: WD ditolak admin (tampilan bagus)
        await sendWdChannelNotif(wd, { mode: 'rejected', reason: 'Ditolak oleh admin — saldo sudah dikembalikan' });
        const result = formatListWdAdmin('pending', 1);
        await sendEdit(ctx, result.text, result.keyboard, 'admin');
    } catch (e) {}
});

bot.action("ap_autowd_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        AUTO_WD_ENABLED = AUTO_WD_ENABLED ? 0 : 1;
        saveSetting('auto_wd_enabled', AUTO_WD_ENABLED);
        await ctx.answerCbQuery(`Auto WD ${AUTO_WD_ENABLED ? 'ON' : 'OFF'}`);
        await sendEdit(ctx, adminWdText(), adminWdKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autowd_status", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n⚙️ <b>STATUS AUTO WITHDRAW</b>\n\n🔌 Status: ${AUTO_WD_ENABLED ? '✅ AKTIF' : '❌ MATI'}\n📊 Min: ${formatRupiah(AUTO_WD_MIN)}\n📊 Max: ${formatRupiah(AUTO_WD_MAX)}\n📡 API: <code>${escapeHtml(okec.OKEC_H2H_URL || '-')}</code>\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:wd")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_testtransfer", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminTestTransfer = { step: 'nomor' };
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🧪 <b>TEST TRANSFER</b>\n\n⚠️ Ini akan benar-benar transfer dana!\n\nStep 1/2: Ketik nomor DANA tujuan.\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:wd")]]), 'admin');
    } catch (e) {}
});

bot.action("ap:bot", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin'); } catch (e) {}
});

bot.action("ap_bot_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🔌 <b>KONFIRMASI</b>\n\nStatus: ${BOT_ACTIVE ? '✅ AKTIF' : '❌ MATI'}\n\nYakin ${BOT_ACTIVE ? 'MEMATIKAN' : 'MENGAKTIFKAN'} bot?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback(`✅ Ya, ${BOT_ACTIVE ? 'Matikan' : 'Aktifkan'}`, "ap_bot_exec")], [Markup.button.callback("❌ Batal", "ap:bot")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_bot_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        BOT_ACTIVE = BOT_ACTIVE ? 0 : 1;
        saveSetting('bot_active', BOT_ACTIVE);
        await ctx.answerCbQuery(`Bot ${BOT_ACTIVE ? 'AKTIF' : 'MATI'}`);
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_forcejoin_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        if (!CHANNEL_ID && !FORCE_JOIN_ENABLED) return ctx.answerCbQuery("❌ ID Join Channel masih kosong! Silakan set ID dulu.", { show_alert: true });
        FORCE_JOIN_ENABLED = FORCE_JOIN_ENABLED ? 0 : 1;
        saveSetting('force_join_enabled', FORCE_JOIN_ENABLED);
        await ctx.answerCbQuery(`Force Join ${FORCE_JOIN_ENABLED ? 'ON' : 'OFF'}`);
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_set_join_channel_prompt", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetJoinChannel = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n✏️ <b>SET ID & URL JOIN CHANNEL</b>\n\nID Saat Ini: <code>${CHANNEL_ID || 'Belum diset'}</code>\nURL: <code>${INFO_CHANNEL || '-'}</code>\n\n💬 Silakan ketik ID Channel baru.\n• Untuk Channel Publik: <code>@usernamechannel</code>\n• Untuk Channel Privat: <code>-1001234567890</code>\n\nURL akan otomatis dibuat dari ID.\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:bot")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_del_join_channel_confirm", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n🗑️ <b>HAPUS ID JOIN CHANNEL?</b>\n\nID Saat Ini: <code>${CHANNEL_ID}</code>\n\nYakin ingin menghapus? Jika dihapus, wajib join channel akan otomatis nonaktif sampai ID baru diset.\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("✅ Ya, Hapus", "ap_del_join_channel_yes")],
                [Markup.button.callback("❌ Batal", "ap:bot")]
            ]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_del_join_channel_yes", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        clearJoinChannelData();
        await ctx.answerCbQuery("✅ ID Join Channel dihapus & dinonaktifkan!");
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_toggle_notif_channel", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        if (!NOTIF_CHANNEL_ID && !NOTIF_CHANNEL_ENABLED) return ctx.answerCbQuery("❌ ID Notif Channel masih kosong! Silakan set ID dulu.", { show_alert: true });
        NOTIF_CHANNEL_ENABLED = NOTIF_CHANNEL_ENABLED ? 0 : 1;
        saveSetting('notif_channel_enabled', NOTIF_CHANNEL_ENABLED);
        await ctx.answerCbQuery(`📢 Notif Channel: ${NOTIF_CHANNEL_ENABLED ? 'AKTIF' : 'NONAKTIF'}`);
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_set_notif_channel_prompt", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetNotifChannel = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n✏️ <b>SET ID NOTIF CHANNEL</b>\n\nID Saat Ini: <code>${NOTIF_CHANNEL_ID || 'Belum diset'}</code>\n\n💬 Silakan ketik ID Channel baru.\n• Untuk Channel Publik: <code>@usernamechannel</code>\n• Untuk Channel Privat: <code>-1001234567890</code>\n\n⚠️ Pastikan bot sudah menjadi admin di channel tersebut!\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:bot")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_del_notif_channel_confirm", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n🗑️ <b>HAPUS ID NOTIF CHANNEL?</b>\n\nID Saat Ini: <code>${NOTIF_CHANNEL_ID}</code>\n\nYakin ingin menghapus? Jika dihapus, notifikasi channel akan otomatis nonaktif sampai ID baru diset.\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("✅ Ya, Hapus", "ap_del_notif_channel_yes")],
                [Markup.button.callback("❌ Batal", "ap:bot")]
            ]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_del_notif_channel_yes", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        clearNotifChannelData();
        await ctx.answerCbQuery("✅ ID Notif Channel dihapus & dinonaktifkan!");
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_adzan_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        ADZAN_ENABLED = ADZAN_ENABLED ? 0 : 1;
        saveSetting('adzan_enabled', ADZAN_ENABLED);
        // [v2.9] cukup ubah flag - scheduler adzan utama membaca flag ini tiap 30 detik
        await ctx.answerCbQuery(`Adzan ${ADZAN_ENABLED ? 'ON' : 'OFF'}`);
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_livechat_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        LIVE_CHAT_ENABLED = LIVE_CHAT_ENABLED ? 0 : 1;
        saveSetting('live_chat_enabled', LIVE_CHAT_ENABLED);
        await ctx.answerCbQuery(`Live Chat ${LIVE_CHAT_ENABLED ? 'AKTIF' : 'MATI'}`);
        await sendEdit(ctx, adminBotText(), adminBotKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_bot_status", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📊 <b>STATUS LENGKAP</b>\n\n🔌 Bot: ${BOT_ACTIVE ? '✅' : '❌'}\n🔒 Force Join: ${FORCE_JOIN_ENABLED ? '✅' : '❌'}\n💸 Auto WD: ${AUTO_WD_ENABLED ? '✅' : '❌'}\n🕌 Adzan: ${ADZAN_ENABLED ? '✅' : '❌'}\n💬 Live Chat: ${LIVE_CHAT_ENABLED ? '✅' : '❌'}\n🤖 AutoGen: ${AUTO_GENERATE_ENABLED ? '✅' : '❌'}\n⏰ Stock: ${STOCK_TIME_MINUTES}m\n📝 Register: ${formatRupiah(REGISTER_REWARD)}\n👥 Referral: ${formatRupiah(REFERRAL_REWARD)}\n💸 Min WD: ${formatRupiah(MIN_WITHDRAWAL)}\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:bot")]]), 'admin');
    } catch (e) {}
});

bot.action("ap:adzan", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, adminAdzanText(), adminAdzanKb(), 'admin'); } catch (e) {}
});

bot.action("ap_adzan_refresh", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery("🔄 Memuat..."); if (global.__adzanBridge && typeof global.__adzanBridge.fetch === 'function') await global.__adzanBridge.fetch(); await sendEdit(ctx, adminAdzanText(), adminAdzanKb(), 'admin'); } catch (e) {}
});

bot.action("ap_adzan_test", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🧪 <b>TEST ADZAN</b>\n\n⚠️ Kirim ke SEMUA user!\n\nPilih jenis:\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("🌅 Subuh", "testadzan:Fajr"), Markup.button.callback("☀️ Dzuhur", "testadzan:Dhuhr")],
                [Markup.button.callback("🌤️ Ashar", "testadzan:Asr"), Markup.button.callback("🌆 Maghrib", "testadzan:Maghrib")],
                [Markup.button.callback("🌙 Isya", "testadzan:Isha")],
                [Markup.button.callback("⬅️ Kembali", "ap:adzan")]
            ]), 'admin');
    } catch (e) {}
});

bot.action(/^testadzan:(Fajr|Dhuhr|Asr|Maghrib|Isha)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const prayerKey = ctx.match[1];
        const __az = global.__adzanBridge;
        if (!__az || typeof __az.broadcast !== 'function') { await ctx.answerCbQuery('❌ Sistem adzan belum siap, coba lagi'); return; }
        const prayerName = (__az.names && __az.names[prayerKey]) || prayerKey; // [v2.9] nama dari sistem adzan utama
        const currentTime = __az.nowStr ? __az.nowStr() : new Date().toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit', timeZone: "Asia/Jakarta", hour12: false });
        await ctx.answerCbQuery(`🧪 Mengirim test ${prayerName}...`);
        await sendEdit(ctx, `🧪 Mengirim test adzan ${prayerName} ke semua user... Mohon tunggu...`, null, 'admin');
        await __az.broadcast(prayerKey, currentTime);
        await sendNew(ctx, `${SEP}\n✅ Test adzan ${prayerName} telah dikirim ke semua user.\n${SEP}`, null, 'admin');
    } catch (error) { await reportError(ctx, "testadzan_action", error); }
});

bot.action("ap:okec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, `${SEP}\n📡 <b>OKECONNECT API</b>\n\n📡 API: <code>${escapeHtml(okec.OKEC_H2H_URL || '-')}</code>\n${SEP}`, adminOkecKb(), 'admin'); } catch (e) {}
});

bot.action("ap_ceksaldo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery("⏳ Mengecek saldo OKEConnect...").catch(() => {});
        // 🛡️ [FIX CEKSALDO v2] Cek LANGSUNG ke server (real-time) via client resmi.
        const res = await fetchAndCacheH2HBalance();
        const cekTime = new Date(res && res.ts ? res.ts : Date.now()).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + ' WIB';
        let text;
        if (res && res.ok) {
            text = `${SEP}\n💰 <b>SALDO OKECONNECT</b>\n${SEP}\n` +
                   `💵 Saldo: <b>${formatRupiah(res.balance)}</b>\n` +
                   `📊 Status: ✅ Aktif\n` +
                   `📡 Endpoint: <code>${escapeHtml((okec.OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx') + '/balance')}</code>\n` +
                   `🕒 Dicek: ${cekTime}\n${SEP}`;
        } else {
            // ❌ GAGAL — tampilkan ALASAN (bukan cuma "Pastikan memberID, pin, password benar")
            const reason = (res && res.reason) || 'Alasan tidak diketahui.';
            const rawSnippet = (res && res.raw) ? `\n\n📄 <b>Respons server:</b>\n<code>${escapeHtml(String(res.raw).slice(0, 200))}</code>` : '';
            text = `${SEP}\n❌ <b>GAGAL CEK SALDO OKECONNECT</b>\n${SEP}\n` +
                   `🔍 <b>Alasan:</b> ${escapeHtml(reason)}\n${rawSnippet}\n` +
                   `🕒 Dicoba: ${cekTime}\n` +
                   `💡 Perbaiki penyebabnya lalu klik 🔄 Refresh.\n${SEP}`;
        }
        await sendEdit(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("🔄 Refresh", "ap_ceksaldo")], [Markup.button.callback("⬅️ Kembali", "ap:okec")]]), 'admin');
    } catch (e) {
        // 🛡️ jangan diam — admin harus tahu kenapa tombol tidak bereaksi
        try { await ctx.answerCbQuery('❌ Error: ' + String((e && e.message) || e).slice(0, 120), { show_alert: true }); } catch (e2) {}
    }
});

bot.action("ap:stat", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery(); await sendEdit(ctx, `${SEP}\n📊 <b>STATISTIK BOT</b>\n\nPilih aksi:\n${SEP}`, adminStatKb(), 'admin'); } catch (e) {}
});

bot.action("ap_totalusers", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const tu = db.prepare(`SELECT COUNT(*) as c FROM users`).get();
        const te = db.prepare(`SELECT COUNT(*) as c FROM emails`).get();
        const av = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE status = 'available'`).get();
        const pe = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE task_status = 'Pending'`).get();
        const ce = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE task_status = 'Checking'`).get();
        const ae = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE task_status = 'Approved'`).get();
        const re = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE task_status = 'Rejected'`).get();
        const pw = db.prepare(`SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'`).get();
        const tb = db.prepare(`SELECT COALESCE(SUM(balance), 0) as total FROM users`).get();
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📊 <b>STATISTIK BOT</b>\n\n👥 Total User: ${tu.c}\n💰 Total Saldo: ${formatRupiah(tb.total)}\n\n📧 Total: ${te.c}\n📦 Stok: ${av.c}\n⏳ Pending: ${pe.c}\n🔍 Checking: ${ce.c}\n✅ Approved: ${ae.c}\n❌ Rejected: ${re.c}\n\n💸 WD Pending: ${pw.c}\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("🔄 Refresh", "ap_totalusers")], [Markup.button.callback("⬅️ Kembali", "ap:stat")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_broadcast", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminBroadcast = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n📢 <b>BROADCAST</b>\n\nKetik pesan untuk kirim ke SEMUA user.\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:stat")]]), 'admin');
    } catch (e) {}
});

// ======================================================
// 🤖 AUTO BROADCAST MANAGER
// ======================================================
function adminAutoBcText() {
    const lastRunText = AUTO_BROADCAST_LAST_RUN 
        ? new Date(AUTO_BROADCAST_LAST_RUN).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + ' WIB'
        : 'Belum pernah berjalan';
    
    return `${SEP}
🤖 <b>AUTO BROADCAST MANAGER</b>

📊 <b>Pengaturan Saat Ini:</b>
🔌 Status: ${AUTO_BROADCAST_ENABLED ? '✅ AKTIF' : '❌ MATI'}
⏱️ Interval: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b> (${formatAutoJualTime(AUTO_BROADCAST_INTERVAL_MINUTES)})
🔄 Terakhir Berjalan: <code>${lastRunText}</code>

💬 <b>Pesan Auto Broadcast:</b>
 ${escapeHtml(AUTO_BROADCAST_TEXT)}

📌 <b>Variabel yang tersedia:</b>
• <code>{REWARD}</code> → Reward Gmail (Rp${REGISTER_REWARD.toLocaleString('id-ID')})
• <code>{REFERRAL}</code> → Bonus Referral (Rp${REFERRAL_REWARD.toLocaleString('id-ID')})
• <code>{MINWD}</code> → Min Withdrawal (Rp${MIN_WITHDRAWAL.toLocaleString('id-ID')})

⚠️ Auto broadcast mengirim ke SEMUA user (kecuali admin).
 ${SEP}`;
}

function adminAutoBcKb() {
    return Markup.inlineKeyboard([
        [Markup.button.callback(`🔌 Toggle: ${AUTO_BROADCAST_ENABLED ? 'ON → OFF' : 'OFF → ON'}`, "ap_autobc_toggle")],
        [Markup.button.callback("⏱️ Set Interval", "ap_autobc_setinterval")],
        [Markup.button.callback("✏️ Edit Pesan", "ap_autobc_settext")],
        [Markup.button.callback("🧪 Test Kirim Sekarang", "ap_autobc_test")],
        [Markup.button.callback("🔄 Refresh", "ap_autobc_refresh")],
        [Markup.button.callback("⬅️ Kembali ke Statistik", "ap:stat")]
    ]);
}

bot.action("ap_autobc", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, adminAutoBcText(), adminAutoBcKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autobc_refresh", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery("🔄 Diperbarui");
        await sendEdit(ctx, adminAutoBcText(), adminAutoBcKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autobc_toggle", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        AUTO_BROADCAST_ENABLED = AUTO_BROADCAST_ENABLED ? 0 : 1;
        saveSetting('auto_broadcast_enabled', AUTO_BROADCAST_ENABLED);
        if (AUTO_BROADCAST_ENABLED === 1) {
            // Reset last run to trigger immediate execution
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveSetting('auto_broadcast_last_run', AUTO_BROADCAST_LAST_RUN);
        }
        await ctx.answerCbQuery(`🤖 Auto Broadcast ${AUTO_BROADCAST_ENABLED ? 'AKTIF' : 'MATI'}`);
        await sendEdit(ctx, adminAutoBcText(), adminAutoBcKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_autobc_setinterval", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        const presets = [30, 60, 120, 180, 360, 720, 1440];
        const presetButtons = [];
        for (let i = 0; i < presets.length; i += 3) {
            const row = presets.slice(i, i + 3).map(v =>
                Markup.button.callback(
                    v === AUTO_BROADCAST_INTERVAL_MINUTES ? `◉ ${v}m` : `○ ${v}m`,
                    `ap_autobc_setval:${v}`
                )
            );
            presetButtons.push(row);
        }
        presetButtons.push([Markup.button.callback("✏️ Input Manual", "ap_autobc_inputinterval")]);
        presetButtons.push([Markup.button.callback("⬅️ Kembali", "ap_autobc")]);
        
        await sendEdit(ctx,
            `${SEP}
⏱️ <b>SET INTERVAL AUTO BROADCAST</b>

⏱️ Nilai saat ini: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b> (${formatAutoJualTime(AUTO_BROADCAST_INTERVAL_MINUTES)})

📌 <b>Preset Interval:</b>
• 30m = 30 menit
• 60m = 1 jam
• 120m = 2 jam
• 180m = 3 jam
• 360m = 6 jam
• 720m = 12 jam
• 1440m = 24 jam

⚠️ Minimal 5 menit.
 ${SEP}`,
            Markup.inlineKeyboard(presetButtons), 'admin'
        );
    } catch (e) {}
});

bot.action(/^ap_autobc_setval:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const val = Number(ctx.match[1]);
        if (val < 5) return ctx.answerCbQuery("❌ Minimal 5 menit", { show_alert: true });
        
        const oldVal = AUTO_BROADCAST_INTERVAL_MINUTES;
        AUTO_BROADCAST_INTERVAL_MINUTES = val;
        saveSetting('auto_broadcast_interval_minutes', val);
        
        // Reset last run agar langsung dipicu dengan interval baru
        AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
        saveSetting('auto_broadcast_last_run', AUTO_BROADCAST_LAST_RUN);
        
        await ctx.answerCbQuery(`✅ ${val} menit`);
        await sendEdit(ctx,
            `${SEP}
✅ <b>INTERVAL DIUBAH</b>

⏱️ Lama: ${oldVal} menit
⏱️ Baru: <b>${val} menit</b>

🔄 Auto broadcast telah di-reset & akan berjalan sesuai interval baru.
 ${SEP}`,
            adminAutoBcKb(), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_autobc_inputinterval", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetAutoBcInterval = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}
✏️ <b>INPUT MANUAL INTERVAL AUTO BROADCAST</b>

⏱️ Nilai saat ini: <b>${AUTO_BROADCAST_INTERVAL_MINUTES} menit</b>

Silakan <b>ketik</b> nilai baru (dalam menit).
⚠️ Minimal: <b>5 menit</b>

Contoh: <code>180</code> (3 jam)

Ketik /cancel untuk batal.
 ${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_autobc_setinterval")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_autobc_settext", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetAutoBcText = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}
✏️ <b>EDIT PESAN AUTO BROADCAST</b>

💬 <b>Pesan saat ini:</b>
 ${escapeHtml(AUTO_BROADCAST_TEXT)}

📌 <b>Variabel yang tersedia:</b>
• <code>{REWARD}</code> → Rp${REGISTER_REWARD.toLocaleString('id-ID')}
• <code>{REFERRAL}</code> → Rp${REFERRAL_REWARD.toLocaleString('id-ID')}
• <code>{MINWD}</code> → Rp${MIN_WITHDRAWAL.toLocaleString('id-ID')}

💡 <b>Contoh:</b>
<code>🔥 Ayo kerjakan tugas Gmail dan dapatkan saldo Rp{REWARD} untuk setiap akun yang terjual!</code>

Silakan <b>ketik</b> pesan baru di bawah ini.

Ketik /cancel untuk batal.
 ${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_autobc")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_autobc_test", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery("🧪 Mengirim test...");
        await sendEdit(ctx, "🧪 Mengirim test auto broadcast ke SEMUA user... Mohon tunggu...", null, 'admin');
        await sendAutoBroadcastToAllUsers(true);
        await sendNew(ctx, `${SEP}\n✅ <b>Test auto broadcast telah dikirim ke semua user.</b>\n${SEP}`, adminAutoBcKb(), 'admin');
    } catch (e) {}
});

// ======================================================
// 🤖 AUTO BROADCAST WORKER FUNCTION
// ======================================================
async function sendAutoBroadcastToAllUsers(isTest = false) {
    try {
        const users = db.prepare(`SELECT user_id FROM users`).all();
        if (users.length === 0) return { success: 0, failed: 0, total: 0 };
        
        // Replace variables
        let finalText = AUTO_BROADCAST_TEXT
            .replace(/{REWARD}/g, formatRupiah(REGISTER_REWARD))
            .replace(/{REFERRAL}/g, formatRupiah(REFERRAL_REWARD))
            .replace(/{MINWD}/g, formatRupiah(MIN_WITHDRAWAL));
        
        const message = `${SEP}\n📢 <b>PESAN OTOMATIS DARI ADMIN</b>\n\n${escapeHtml(finalText)}\n\n💡 Yuk kerjakan tugas Gmail sekarang!\n👉 Klik tombol "📧 Setor Akun Gmail" di menu utama.\n${SEP}`;
        
        let success = 0, failed = 0;
        const keyboard = Markup.inlineKeyboard([
            [Markup.button.callback("📝 Kerjakan Tugas Sekarang", "new_task_prompt")],
            [Markup.button.callback("🏠 Menu Utama", "back_to_main")]
        ]);
        
        for (let i = 0; i < users.length; i++) {
            const userId = users[i].user_id;
            if (userId === ADMIN_ID) { success++; continue; }
            try {
                await sendToChat(userId, message, keyboard);
                success++;
            } catch (e) { failed++; }
            if ((i + 1) % 25 === 0) await new Promise(r => setTimeout(r, 1000));
        }
        
        if (!isTest) {
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveSetting('auto_broadcast_last_run', AUTO_BROADCAST_LAST_RUN);
        }
        
        try {
            await sendToChat(ADMIN_ID,
                `${SEP}\n🤖 <b>AUTO BROADCAST ${isTest ? '(TEST)' : 'TERKIRIM'}</b>\n\n📊 Total User: ${users.length}\n✅ Berhasil: ${success}\n❌ Gagal: ${failed}\n⏰ Waktu: ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB\n📝 Pesan: <code>${escapeHtml(AUTO_BROADCAST_TEXT.substring(0, 80))}...</code>\n${SEP}`,
                null, 'admin'
            );
        } catch (e) {}
        
        console.log(`[AutoBroadcast] ${isTest ? 'TEST' : 'AUTO'} - Success: ${success}, Failed: ${failed}`);
        return { success, failed, total: users.length };
    } catch (error) {
        console.error('[AutoBroadcast] Error:', error);
        return { success: 0, failed: 0, total: 0, error: error.message };
    }
}

// ======================================================
// ⏰ AUTO BROADCAST SCHEDULER (Cek setiap 1 menit)
// ======================================================
setInterval(async () => {
    try {
        if (!AUTO_BROADCAST_ENABLED) return;
        
        if (!AUTO_BROADCAST_LAST_RUN) {
            // First run - set to now, will trigger after interval
            AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
            saveSetting('auto_broadcast_last_run', AUTO_BROADCAST_LAST_RUN);
            console.log('[AutoBroadcast] 🚀 Inisialisasi pertama, auto broadcast akan berjalan setelah interval.');
            return;
        }
        
        const lastRunMs = new Date(AUTO_BROADCAST_LAST_RUN).getTime();
        const nowMs = Date.now();
        const elapsedMs = nowMs - lastRunMs;
        const intervalMs = AUTO_BROADCAST_INTERVAL_MINUTES * 60 * 1000;
        
        if (elapsedMs >= intervalMs) {
            console.log(`[AutoBroadcast] ⏰ Waktunya kirim! (Elapsed: ${Math.floor(elapsedMs / 60000)}m, Interval: ${AUTO_BROADCAST_INTERVAL_MINUTES}m)`);
            await sendAutoBroadcastToAllUsers(false);
        }
    } catch (error) {
        console.error('[AutoBroadcast] Scheduler error:', error);
    }
}, 60 * 1000); // Cek setiap 1 menit

bot.action("new_task_prompt", async (ctx) => {
    try {
        await ctx.answerCbQuery().catch(() => {});
        if (ctx.from.id === ADMIN_ID) {
            return sendEdit(ctx, "ℹ️ Admin tidak bisa mengambil tugas.", Markup.inlineKeyboard([[Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
        }
        createUser(ctx);
        const activeEmail = db.prepare(`SELECT * FROM emails WHERE used_by = ? AND task_status = 'Active'`).get(ctx.from.id);
        if (activeEmail) {
            const remaining = getRemainingSec(activeEmail.taken_at);
            if (remaining <= 0) {
                const oldTaskId = activeEmail.task_id || `#${activeEmail.id}`;
                db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL WHERE id = ?`).run(activeEmail.id);
                const newEmail = assignNewGmail(ctx.from.id);
                if (!newEmail || newEmail.expired) return await sendEmptyStockPromo(ctx, true);
                sendTakenChannelNotif(newEmail, ctx.from);
                await sendNew(ctx, `${SEP}\n⏰ WAKTU HABIS\n\nTugas sebelumnya (${oldTaskId}) dibatalkan. Berikut tugas baru:\n${SEP}`);
                return sendNew(ctx, formatGmailMessage(newEmail), Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
            }
            const taskId = activeEmail.task_id || `#${activeEmail.id}`;
            const lastNameDisplay = activeEmail.last_name ? activeEmail.last_name : '❌ Tidak perlu diisi';
            const text = `${SEP}\n⚠️ <b>Anda masih punya tugas aktif!</b>\n🆔 TASK-ID: <code>${escapeHtml(taskId)}</code>\n${SEP}\n📨 Daftarkan Gmail & dapatkan 💵 ${formatRupiah(REGISTER_REWARD)} 💵\n\n👤 <b>Nama depan:</b> <code>${escapeHtml(activeEmail.first_name || '-')}</code>\n👥 <b>Nama belakang:</b> <code>${escapeHtml(lastNameDisplay)}</code>\n📧 <b>Email:</b> <code>${escapeHtml(activeEmail.email)}</code>\n🔑 <b>Password:</b> <code>${escapeHtml(activeEmail.password)}</code>\n🎂 <b>Tahun lahir:</b> <code>${escapeHtml(activeEmail.birth_year || '-')}</code>\n\n⏳ <b>Sisa waktu: ${formatDuration(remaining)}</b>\n${SEP}`;
            return sendNew(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
        }
        const newEmail = assignNewGmail(ctx.from.id);
        if (!newEmail || newEmail.expired) return await sendEmptyStockPromo(ctx, true);
        sendTakenChannelNotif(newEmail, ctx.from);
        return sendNew(ctx, formatGmailMessage(newEmail), Markup.inlineKeyboard([[Markup.button.callback("✅ Done", "done_reg")], [Markup.button.callback("❌ Batalkan Tugas", "cancel_task")], [Markup.button.callback("🏠 Menu Utama", "back_to_main")]]));
    } catch (error) { await reportError(ctx, "new_task_prompt", error); }
});

bot.action("ap_backup", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery("⏳ Backup...");
        const localOk = await performBackupLocal();
        const tgOk = await sendBackupToTelegram("manual (button)");
        await sendNew(ctx, localOk && tgOk ? "✅ Backup berhasil! File dikirim." : "❌ Backup gagal.", null, 'admin');
    } catch (e) {}
});

bot.action("ap_getbackup", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        if (!fs.existsSync(BACKUP_FILE_PATH)) return ctx.answerCbQuery("⚠️ File belum ada", { show_alert: true });
        await ctx.answerCbQuery("📥 Mengirim...");
        const name = getNextBackupFileName();
        await ctx.replyWithDocument({ source: BACKUP_FILE_PATH, filename: name });
    } catch (e) {}
});

bot.action("ap_restoreinfo", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\nℹ️ <b>PANDUAN RESTORE</b>\n\n1️⃣ Kirim file .db backup Gmail ke chat ini\n    (nama bawaan: <code>bot-gmail-buyer.db</code>)\n2️⃣ Bot otomatis restore\n3️⃣ Bot restart otomatis\n\n⚠️ Data setelah backup akan ditimpa.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:stat")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_delbackup_confirm", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        if (!fs.existsSync(BACKUP_FILE_PATH)) return ctx.answerCbQuery("⚠️ File belum ada", { show_alert: true });
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🗑️ <b>HAPUS BACKUP?</b>\n\nYakin hapus file backup?\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("✅ Ya, Hapus", "ap_delbackup_exec")], [Markup.button.callback("❌ Batal", "ap:stat")]]), 'admin');
    } catch (e) {}
});

bot.action("ap_delbackup_exec", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        if (fs.existsSync(BACKUP_FILE_PATH)) fs.unlinkSync(BACKUP_FILE_PATH);
        await ctx.answerCbQuery("✅ Dihapus");
        await sendEdit(ctx, `${SEP}\n📊 <b>STATISTIK & BACKUP</b>\n\n✅ Backup dihapus.\n${SEP}`, adminStatKb(), 'admin');
    } catch (e) {}
});

bot.action("ap_checkdb", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const emailCols = db.prepare(`PRAGMA table_info(emails)`).all();
        const userCols = db.prepare(`PRAGMA table_info(users)`).all();
        const te = db.prepare(`SELECT COUNT(*) as c FROM emails`).get();
        const tu = db.prepare(`SELECT COUNT(*) as c FROM users`).get();
        let text = `${SEP}\n📋 <b>CHECK DATABASE</b>\n\n📧 Emails: ${emailCols.length} cols, ${te.c} rows\n👤 Users: ${userCols.length} cols, ${tu.c} rows\n\n📧 Columns:\n`;
        for (const c of emailCols) text += `• ${c.name} (${c.type || 'any'})\n`;
        text += `${SEP}`;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:stat")]]), 'admin');
    } catch (e) {}
});

// ======================================================
// ⏱️ SET AUTO BACKUP INTERVAL
// ======================================================
bot.action("ap_setbackup", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        const presets = [1, 5, 15, 30, 60, 120, 360, 720, 1440];
        const presetButtons = [];
        for (let i = 0; i < presets.length; i += 3) {
            const row = presets.slice(i, i + 3).map(v =>
                Markup.button.callback(
                    v === AUTO_BACKUP_MINUTES ? `◉ ${v}m` : `○ ${v}m`,
                    `ap_setbackup_set:${v}`
                )
            );
            presetButtons.push(row);
        }
        presetButtons.push([Markup.button.callback("✏️ Input Manual", "ap_setbackup_input")]);
        presetButtons.push([Markup.button.callback("⬅️ Kembali", "ap:stat")]);

        await sendEdit(ctx,
            `${SEP}⏱️ <b>SET AUTO BACKUP</b>\n\n` +
            `Nilai saat ini: <b>${AUTO_BACKUP_MINUTES} menit</b>\n\n` +
            `📌 <b>Cara kerja:</b>\n` +
            `• Backup lokal + kirim ke Telegram setiap interval\n` +
            `• Minimal: <b>1 menit</b>\n` +
            `• Default: <b>120 menit (2 jam)</b>\n\n` +
            `⚠️ Interval terlalu pendek dapat membebani bot.\n\n` +
            `Pilih preset di bawah atau input manual:\n${SEP}`,
            Markup.inlineKeyboard(presetButtons), 'admin'
        );
    } catch (e) {}
});

bot.action(/^ap_setbackup_set:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const val = Number(ctx.match[1]);
        if (val < 1) return ctx.answerCbQuery("❌ Minimal 1 menit", { show_alert: true });

        const oldVal = AUTO_BACKUP_MINUTES;
        AUTO_BACKUP_MINUTES = val;
        saveSetting('auto_backup_minutes', val);

        if (oldVal !== val) rescheduleAutoBackup();

        await ctx.answerCbQuery(`✅ ${val} menit`);
        await sendEdit(ctx,
            `${SEP}\n✅ <b>AUTO BACKUP DIUBAH</b>\n\n` +
            `⏱️ Interval lama: <b>${oldVal} menit</b>\n` +
            `⏱️ Interval baru: <b>${val} menit</b>\n\n` +
            `🔄 Scheduler telah di-reschedule otomatis.\n` +
            `💾 Backup berikutnya akan berjalan sesuai interval baru.\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.callback("⬅️ Kembali ke Statistik", "ap:stat")]
            ]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap_setbackup_input", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminSetBackupTime = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n✏️ <b>INPUT MANUAL AUTO BACKUP</b>\n\n` +
            `Nilai saat ini: <b>${AUTO_BACKUP_MINUTES} menit</b>\n\n` +
            `Silakan <b>ketik</b> nilai baru (dalam menit).\n` +
            `⚠️ Minimal: <b>1 menit</b>\n\n` +
            `Contoh: <code>5</code> (backup tiap 5 menit)\n\n` +
            `Ketik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_setbackup")]]), 'admin'
        );
    } catch (e) {}
});

bot.action("ap:setoran", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, `${SEP}\n🌐 <b>SETORAN WEB & BOT GMAIL</b>\n\n🌐 Web 1: <code>setorangmail.com</code>\n🌐 Web 2: <code>setorgmail.simuru-store.com</code>\n🤖 Bot 2: <code>@botbuat_gmail_bot</code>\n${SEP}`,
            Markup.inlineKeyboard([
                [Markup.button.url("🌐 Web 1", "https://setorangmail.com")],
                [Markup.button.url("🌐 Web 2", "https://setorgmail.simuru-store.com")],
                [Markup.button.url("🤖 Bot 2", "https://t.me/botbuat_gmail_bot")],
                [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
            ]), 'admin');
    } catch (e) {}
});

bot.action("gc_toggle:prefix", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const newStatus = Number(GMAIL_PREFIX_ENABLED) === 1 ? 0 : 1;
        GMAIL_PREFIX_ENABLED = newStatus;
        saveSetting('gmail_prefix_enabled', newStatus);
        await ctx.answerCbQuery(`Prefix ${newStatus === 1 ? 'AKTIF' : 'DIMATIKAN'}`);
        await sendEdit(ctx, setGmailConfigText(), setGmailConfigKeyboard(), 'admin');
    } catch (e) {}
});

bot.action("gc_toggle:suffix", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const newStatus = Number(GMAIL_SUFFIX_ENABLED) === 1 ? 0 : 1;
        GMAIL_SUFFIX_ENABLED = newStatus;
        saveSetting('gmail_suffix_enabled', newStatus);
        await ctx.answerCbQuery(`Suffix ${newStatus === 1 ? 'AKTIF' : 'DIMATIKAN'}`);
        await sendEdit(ctx, setGmailConfigText(), setGmailConfigKeyboard(), 'admin');
    } catch (e) {}
});
bot.action("gc_toggle:random_digits", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const newStatus = Number(GMAIL_RANDOM_DIGITS_ENABLED) === 1 ? 0 : 1;
        GMAIL_RANDOM_DIGITS_ENABLED = newStatus;
        saveSetting('gmail_random_digits_enabled', newStatus);
        await ctx.answerCbQuery(`Random Digits ${newStatus === 1 ? 'AKTIF (+4 angka)' : 'DIMATIKAN'}`);
        await sendEdit(ctx, setGmailConfigText(), setGmailConfigKeyboard(), 'admin');
    } catch (e) {}
});

bot.action(/^gc_edit:(prefix|suffix|password|birth_year|last_name|random)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const field = ctx.match[1];
        const session = getSession(ctx.from.id);
        session.setGmailConfigInput = field;
        const labels = {
            prefix: 'PREFIX EMAIL (AWALAN)', suffix: 'SUFFIX EMAIL (AKHIRAN)',
            password: 'PASSWORD GMAIL', birth_year: 'TAHUN LAHIR',
            last_name: 'NAMA BELAKANG', random: 'RANGE RANDOM LETTERS'
        };
        const currentValues = {
            prefix: GMAIL_PREFIX, suffix: GMAIL_SUFFIX || '(kosong)', password: GMAIL_PASSWORD,
            birth_year: GMAIL_BIRTH_YEAR, last_name: GMAIL_LAST_NAME || '(kosong)',
            random: `${GMAIL_RANDOM_MIN}-${GMAIL_RANDOM_MAX}`
        };
        const hints = {
            prefix: 'Ketik awalan email (contoh: riswan)',
            suffix: 'Ketik akhiran email (contoh: boy), atau ketik "kosong"',
            password: 'Ketik password Gmail baru',
            birth_year: 'Ketik 4 digit tahun lahir (contoh: 1998)',
            last_name: 'Ketik nama belakang, atau ketik "kosong"',
            random: 'Ketik range dengan format min-max (contoh: 3-6)'
        };
        const text = `${SEP}\n✏️ <b>UBAH ${labels[field]}</b>\n\nNilai saat ini: <code>${escapeHtml(currentValues[field])}</code>\n\n💡 ${hints[field]}\n\nKetik /cancel untuk membatalkan.\n${SEP}`;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap_setgmail")]]), 'admin');
    } catch (e) {}
});

bot.action("gc_refresh", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try { await ctx.answerCbQuery("🔄 Diperbarui"); await sendEdit(ctx, setGmailConfigText(), setGmailConfigKeyboard(), 'admin'); } catch (e) {}
});

// ======================================================
// 👥 MANAJEMEN REFERRAL (ADMIN)
// ======================================================
bot.action("ap:referral", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const totalCodes = db.prepare(`SELECT COUNT(*) as c FROM referral_codes`).get().c;
        const totalReferrals = db.prepare(`SELECT COUNT(*) as c FROM users WHERE referred_by IS NOT NULL`).get().c;
        const totalClicks = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks`).get().c;
        const newClicks = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks WHERE is_new_user = 1`).get().c;
        
        const topReferrers = db.prepare(`
            SELECT u.user_id, u.first_name, u.username,
                   (SELECT COUNT(*) FROM users r WHERE r.referred_by = u.user_id) as referral_count,
                   (SELECT COUNT(*) FROM referral_clicks c WHERE c.referrer_id = u.user_id) as clicks
            FROM users u
            WHERE u.user_id IN (SELECT DISTINCT referred_by FROM users WHERE referred_by IS NOT NULL)
            ORDER BY referral_count DESC
            LIMIT 10
        `).all();
        
        let text = `${SEP}\n👥 <b>MANAJEMEN REFERRAL</b>\n\n`;
        text += `📊 <b>Statistik Global:</b>\n`;
        text += `🆔 Total Kode Referral: <b>${totalCodes}</b>\n`;
        text += `👥 Total Referral: <b>${totalReferrals}</b>\n`;
        text += `🖱️ Total Klik: <b>${totalClicks}</b> (User Baru: ${newClicks})\n`;
        text += `💰 Bonus per Referral: <b>${formatRupiah(REFERRAL_REWARD)}</b>\n\n`;
        
        if (topReferrers.length > 0) {
            text += `🏆 <b>Top 10 Referrer:</b>\n\n`;
            for (let i = 0; i < topReferrers.length; i++) {
                const r = topReferrers[i];
                const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i+1}.`;
                text += `${medal} <b>${escapeHtml(r.first_name || '-')}</b> (<code>${r.user_id}</code>)\n   👥 ${r.referral_count} referral | 🖱️ ${r.clicks} klik\n\n`;
            }
        } else {
            text += `📭 Belum ada data referral.\n`;
        }
        text += `${SEP}`;
        
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard([
            [Markup.button.callback("🔍 Cek Referral User", "ap_ref:cek")],
            [Markup.button.callback("📜 List Semua Klik", "ap_ref:clicks:1")],
            [Markup.button.callback("📜 List Semua Referral", "ap_ref:list:1")],
            [Markup.button.callback("🔄 Refresh", "ap:referral")],
            [Markup.button.callback("⬅️ Kembali ke Panel", "ap:main")]
        ]), 'admin');
    } catch (e) { console.log("ap:referral error:", e.message); }
});

bot.action("ap_ref:cek", async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const session = getSession(ctx.from.id);
        session.adminCekReferral = true;
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx,
            `${SEP}\n🔍 <b>CEK REFERRAL USER</b>\n\nSilakan <b>ketik</b> User ID untuk melihat detail referral.\n\nKetik /cancel untuk batal.\n${SEP}`,
            Markup.inlineKeyboard([[Markup.button.callback("❌ Batal", "ap:referral")]]), 'admin');
    } catch (e) {}
});

bot.action(/^ap_ref:clicks:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const page = Number(ctx.match[1]);
        const offset = (page - 1) * ITEMS_PER_PAGE;
        const clicks = db.prepare(`SELECT * FROM referral_clicks ORDER BY id DESC LIMIT ? OFFSET ?`).all(ITEMS_PER_PAGE, offset);
        const total = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks`).get().c;
        const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
        
        let text = `${SEP}\n📜 <b>DAFTAR KLIK REFERRAL</b>\n📄 Hal ${page}/${totalPages} | Total: ${total}\n\n`;
        if (clicks.length === 0) {
            text += `📭 Belum ada klik.\n`;
        } else {
            for (const c of clicks) {
                const refUser = getUser(c.referrer_id);
                text += `🖱️ <b>#${c.id}</b>\n`;
                text += `   👤 Referrer: ${refUser ? escapeHtml(refUser.first_name) : '-'} (<code>${c.referrer_id}</code>)\n`;
                text += `   👤 Clicker: ${escapeHtml(c.clicker_name || '-')} (<code>${c.clicker_id}</code>)\n`;
                text += `   🆕 Status: ${c.is_new_user ? 'User Baru' : 'User Lama'}\n`;
                text += `   📆 ${new Date(c.clicked_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}\n\n`;
            }
        }
        text += `${SEP}`;
        
        const buttons = [];
        const navRow = [];
        if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `ap_ref:clicks:${page - 1}`));
        navRow.push(Markup.button.callback(`${page}/${totalPages}`, "noop"));
        if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `ap_ref:clicks:${page + 1}`));
        if (navRow.length > 1) buttons.push(navRow);
        buttons.push([Markup.button.callback("🔄 Refresh", `ap_ref:clicks:${page}`)]);
        buttons.push([Markup.button.callback("⬅️ Kembali", "ap:referral")]);
        
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard(buttons), 'admin');
    } catch (e) {}
});

bot.action(/^ap_ref:list:(\d+)$/, async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    try {
        const page = Number(ctx.match[1]);
        const offset = (page - 1) * ITEMS_PER_PAGE;
        const refs = db.prepare(`
            SELECT u.user_id, u.first_name, u.username, u.referred_by, u.created_at,
                   ref.first_name as ref_first_name
            FROM users u
            LEFT JOIN users ref ON ref.user_id = u.referred_by
                        WHERE u.referred_by IS NOT NULL
            ORDER BY u.user_id DESC
            LIMIT ? OFFSET ?
        `).all(ITEMS_PER_PAGE, offset);
        const total = db.prepare(`SELECT COUNT(*) as c FROM users WHERE referred_by IS NOT NULL`).get().c;
        const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
        
        let text = `${SEP}\n📜 <b>DAFTAR REFERRAL</b>\n📄 Hal ${page}/${totalPages} | Total: ${total}\n\n`;
        if (refs.length === 0) {
            text += `📭 Belum ada referral.\n`;
        } else {
            for (const r of refs) {
                text += `👤 <b>${escapeHtml(r.first_name || '-')}</b> (<code>${r.user_id}</code>)\n`;
                text += `   👥 Direfer oleh: ${r.ref_first_name ? escapeHtml(r.ref_first_name) : '-'} (<code>${r.referred_by}</code>)\n`;
                text += `   📆 ${new Date(r.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}\n\n`;
            }
        }
        text += `${SEP}`;
        
        const buttons = [];
        const navRow = [];
        if (page > 1) navRow.push(Markup.button.callback("⬅️ Prev", `ap_ref:list:${page - 1}`));
        navRow.push(Markup.button.callback(`${page}/${totalPages}`, "noop"));
        if (page < totalPages) navRow.push(Markup.button.callback("Next ➡️", `ap_ref:list:${page + 1}`));
        if (navRow.length > 1) buttons.push(navRow);
        buttons.push([Markup.button.callback("🔄 Refresh", `ap_ref:list:${page}`)]);
        buttons.push([Markup.button.callback("⬅️ Kembali", "ap:referral")]);
        
        await ctx.answerCbQuery().catch(() => {});
        await sendEdit(ctx, text, Markup.inlineKeyboard(buttons), 'admin');
    } catch (e) {}
});

// ======================================================
// TEXT HANDLER (FULL)
// ======================================================
bot.on("text", async (ctx, next) => {
    try {
        const session = getSession(ctx.from.id);
        const text = ctx.message.text.trim();

        if (ctx.from.id === ADMIN_ID) {
            const inAdminFlow = (
                session.adminAddGmail ||
                session.adminAddTask ||
                session.adminBroadcast ||
                session.adminSaldoFlow ||
                session.adminCekSaldoUser ||
                session.adminCekReferral ||
                session.adminListLogs ||
                session.adminTestTransfer ||
                session.adminSetStockTime ||
                session.setRewardInput ||
                session.setGmailConfigInput ||
                session.adminSetAutoJualTime ||
                session.adminSetVps ||
                session.adminSetBanner ||
                session.adminSetBackupTime ||
                session.adminSetJoinChannel ||
                session.adminSetNotifChannel ||
                session.adminSetAutoBcInterval ||
                session.adminSetAutoBcText
            );

            if (text.toLowerCase() === "/cancel" && inAdminFlow) {
                session.adminAddGmail = false;
                session.adminAddTask = false;
                session.adminBroadcast = false;
                session.adminSaldoFlow = null;
                session.adminCekSaldoUser = false;
                session.adminCekReferral = false;
                session.adminListLogs = false;
                session.adminTestTransfer = null;
                session.adminSetStockTime = null;
                session.setRewardInput = null;
                session.setGmailConfigInput = null;
                session.adminSetAutoJualTime = false;
                session.adminSetVps = null;
                session.adminSetBanner = false;
                session.adminSetBackupTime = false;
                session.adminSetJoinChannel = false;
                session.adminSetNotifChannel = false;
                session.adminSetAutoBcInterval = false;
                session.adminSetAutoBcText = false;
                await sendNew(ctx, "❌ Dibatalkan. Klik 🛠️ Admin Panel untuk kembali.", mainMenu(ctx.from.id), 'admin');
                return;
            }

            if (session.adminSetJoinChannel) {
                session.adminSetJoinChannel = false;
                if (text.startsWith("/")) return next();
                let newId = text.trim();
                if (!newId.startsWith('@') && !newId.startsWith('-100')) {
                    return sendNew(ctx, "❌ Format ID tidak valid! Harus diawali <code>@</code> (publik) atau <code>-100</code> (privat).", null, 'admin');
                }
                let newUrl = "";
                if (newId.startsWith('@')) newUrl = `https://t.me/${newId.substring(1)}`;
                else newUrl = `https://t.me/c/${newId.substring(4)}`;
                setJoinChannelData(newId, newUrl);
                return sendNew(ctx, `✅ ID & URL Join Channel diubah!\nID: <code>${newId}</code>\nURL: <code>${newUrl}</code>`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:bot")]]), 'admin');
            }

            if (session.adminSetNotifChannel) {
                session.adminSetNotifChannel = false;
                if (text.startsWith("/")) return next();
                let newId = text.trim();
                if (!newId.startsWith('@') && !newId.startsWith('-100')) {
                    return sendNew(ctx, "❌ Format ID tidak valid! Harus diawali <code>@</code> (publik) atau <code>-100</code> (privat).", null, 'admin');
                }
                setNotifChannelData(newId);
                return sendNew(ctx, `✅ ID Notif Channel diubah!\nID: <code>${newId}</code>`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:bot")]]), 'admin');
            }

            if (session.adminSetBackupTime) {
                session.adminSetBackupTime = false;
                if (text.startsWith("/")) return next();
                const val = Number(text.replace(/[^\d]/g, ''));
                if (isNaN(val) || val < 1) {
                    session.adminSetBackupTime = true;
                    return sendNew(ctx, "❌ Nilai tidak valid! Minimal 1 menit.\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                }
                const oldVal = AUTO_BACKUP_MINUTES;
                AUTO_BACKUP_MINUTES = val;
                saveSetting('auto_backup_minutes', val);
                if (oldVal !== val) rescheduleAutoBackup();
                return sendNew(ctx, `${SEP}\n✅ <b>AUTO BACKUP DIUBAH</b>\n\n⏱️ Lama: ${oldVal} menit\n⏱️ Baru: <b>${val} menit</b>\n\n🔄 Scheduler telah di-reschedule otomatis.\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:stat")]]), 'admin');
            }

            if (session.adminSetAutoBcInterval) {
                session.adminSetAutoBcInterval = false;
                if (text.startsWith("/")) return next();
                const val = Number(text.replace(/[^\d]/g, ''));
                if (isNaN(val) || val < 5) {
                    session.adminSetAutoBcInterval = true;
                    return sendNew(ctx, "❌ Nilai tidak valid! Minimal 5 menit.\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                }
                const oldVal = AUTO_BROADCAST_INTERVAL_MINUTES;
                AUTO_BROADCAST_INTERVAL_MINUTES = val;
                saveSetting('auto_broadcast_interval_minutes', val);
                AUTO_BROADCAST_LAST_RUN = new Date().toISOString();
                saveSetting('auto_broadcast_last_run', AUTO_BROADCAST_LAST_RUN);
                return sendNew(ctx, 
                    `${SEP}\n✅ <b>INTERVAL AUTO BROADCAST DIUBAH</b>\n\n⏱️ Lama: ${oldVal} menit\n⏱️ Baru: <b>${val} menit</b> (${formatAutoJualTime(val)})\n\n🔄 Scheduler di-reset & akan berjalan sesuai interval baru.\n${SEP}`,
                    adminAutoBcKb(), 'admin'
                );
            }

            if (session.adminSetAutoBcText) {
                session.adminSetAutoBcText = false;
                if (text.startsWith("/")) return next();
                if (text.length < 5) {
                    session.adminSetAutoBcText = true;
                    return sendNew(ctx, "❌ Pesan terlalu pendek! Minimal 5 karakter.\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                }
                AUTO_BROADCAST_TEXT = text;
                saveSetting('auto_broadcast_text', text);
                return sendNew(ctx, 
                    `${SEP}\n✅ <b>PESAN AUTO BROADCAST DIUBAH</b>\n\n💬 <b>Pesan baru:</b>\n${escapeHtml(text)}\n\n📌 <b>Preview dengan variabel:</b>\n${escapeHtml(text.replace(/{REWARD}/g, formatRupiah(REGISTER_REWARD)).replace(/{REFERRAL}/g, formatRupiah(REFERRAL_REWARD)).replace(/{MINWD}/g, formatRupiah(MIN_WITHDRAWAL)))}\n${SEP}`,
                    adminAutoBcKb(), 'admin'
                );
            }

            if (session.adminSetAutoJualTime) {
                session.adminSetAutoJualTime = false;
                if (text.startsWith("/")) return next();
                const val = Number(text.replace(/[^\d]/g, ''));
                if (isNaN(val) || val < 1) return sendNew(ctx, "❌ Nilai tidak valid. Minimal 1 menit.", null, 'admin');
                AUTO_JUAL_MINUTES = val;
                saveSetting('auto_jual_minutes', val);
                return sendNew(ctx, `${SEP}\n✅ Waktu Auto-Jual diubah menjadi: <b>${val} menit</b>\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap_autojual")]]), 'admin');
            }

            if (session.adminSetVps) {
                const field = session.adminSetVps;
                session.adminSetVps = null;
                if (text.startsWith("/")) return next();

                if (field === 'name') {
                    VPS_NAME = text.trim().substring(0, 50);
                    saveSetting('vps_name', VPS_NAME);
                    return sendNew(ctx, `${SEP}\n✅ Nama VPS diubah: <code>${escapeHtml(VPS_NAME)}</code>\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:vps")]]), 'admin');
                }

                if (field === 'date') {
                    let parsedDate = null;
                    const trimmed = text.trim();

                    let m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/);
                    if (m) parsedDate = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+07:00`);

                    if (!parsedDate) {
                        m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                        if (m) parsedDate = new Date(`${m[1]}-${m[2]}-${m[3]}T23:59:00+07:00`);
                    }

                    if (!parsedDate) {
                        m = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\s+(\d{2}):(\d{2})$/);
                        if (m) parsedDate = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T${m[4]}:${m[5]}:00+07:00`);
                    }

                    if (!parsedDate) {
                        m = trimmed.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
                        if (m) parsedDate = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T23:59:00+07:00`);
                    }

                    if (!parsedDate || isNaN(parsedDate.getTime())) {
                        session.adminSetVps = 'date';
                        return sendNew(ctx, `❌ Format tanggal tidak valid!\n\n✅ Contoh format yang benar:\n• <code>2026-12-31</code>\n• <code>2026-12-31 23:59</code>\n• <code>31/12/2026</code>\n• <code>31-12-2026 23:59</code>\n\nSilakan coba lagi atau ketik /cancel.`, null, 'admin');
                    }

                    VPS_EXPIRY = parsedDate.toISOString();
                    saveSetting('vps_expiry', VPS_EXPIRY);

                    const info = getVpsCountdownInfo();
                    let replyText = `${SEP}\n✅ <b>Tanggal expirasi VPS disimpan!</b>\n\n📛 VPS: <code>${escapeHtml(VPS_NAME)}</code>\n📅 Tanggal: <code>${parsedDate.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n`;
                    if (info && !info.expired) replyText += `⏰ Sisa: <b>${info.days} hari ${info.hours} jam ${info.minutes} menit</b>`;
                    else if (info && info.expired) replyText += `⚠️ Tanggal yang diatur sudah lewat!`;
                    replyText += `\n${SEP}`;

                    return sendNew(ctx, replyText, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:vps")]]), 'admin');
                }
            }

            if (session.adminAddGmail) {
                session.adminAddGmail = false;
                if (text.startsWith("/")) return next();
                const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
                if (lines.length === 0) return sendNew(ctx, "❌ Tidak ada data.", null, 'admin');
                if (lines.length > 100) return sendNew(ctx, `❌ Maksimal 100. Anda kirim ${lines.length}.`, null, 'admin');
                const insertStmt = db.prepare(`INSERT INTO emails (task_id, email, password, first_name, last_name, birth_year, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'available', ?)`);
                const checkStmt = db.prepare(`SELECT id FROM emails WHERE email = ?`);
                let success = 0, failed = 0;
                const now = sqliteNow();
                const seen = new Set();
                const insertAll = db.transaction((entries) => {
                    for (const email of entries) {
                        try {
                            if (!email.includes('@') || !email.includes('.')) { failed++; continue; }
                            if (seen.has(email.toLowerCase())) { failed++; continue; }
                            if (checkStmt.get(email)) { failed++; continue; }
                            seen.add(email.toLowerCase());
                            
                            // Generate nama depan acak yang berbeda dari email
                            let manualFirstName = generateLimitlessName(3, 5);
                            while (email.toLowerCase().includes(manualFirstName.toLowerCase())) {
                                manualFirstName = generateLimitlessName(3, 5);
                            }

                            insertStmt.run(generateUniqueTaskId(), email, generateGmailPassword(), manualFirstName, '', GMAIL_BIRTH_YEAR || '1998', now);
                            success++;
                        } catch (e) { failed++; }
                    }
                });
                const entries = lines.filter(l => l.includes('@'));
                insertAll(entries);
                const available = db.prepare(`SELECT COUNT(*) AS t FROM emails WHERE status = 'available'`).get();
                return sendNew(ctx, `${SEP}\n📦 <b>ADD GMAIL BATCH</b>\n\n✅ Berhasil: ${success}\n❌ Gagal: ${failed}\n📦 Stok sekarang: ${available.t}\n${SEP}`, null, 'admin');
            }

            if (session.adminAddTask) {
                session.adminAddTask = false;
                if (text.startsWith("/")) return next();
                const parts = text.split("|");
                if (parts.length !== 3) return sendNew(ctx, "❌ Format salah. Gunakan: Judul|Deskripsi|Reward\nContoh: Follow IG|Follow akun|3000", null, 'admin');
                const title = parts[0].trim();
                const desc = parts[1].trim();
                const reward = Number(parts[2].trim());
                const result = db.prepare(`INSERT INTO tasks (title, description, reward, status, created_at) VALUES (?, ?, ?, 'active', ?)`).run(title, desc, reward, new Date().toISOString());
                return sendNew(ctx, `${SEP}\n✅ <b>TASK DIBUAT</b>\n\n🆔 #${result.lastInsertRowid}\n📝 ${title}\n💰 ${formatRupiah(reward)}\n${SEP}`, null, 'admin');
            }

            if (session.adminBroadcast) {
                session.adminBroadcast = false;
                if (text.startsWith("/")) return next();
                const users = db.prepare(`SELECT user_id FROM users`).all();
                if (users.length === 0) return sendNew(ctx, "⚠️ Belum ada user.", null, 'admin');
                const statusMsg = await sendNew(ctx, `⏳ Mengirim ke ${users.length} user...`, null, 'admin');
                let success = 0, failed = 0;
                for (let i = 0; i < users.length; i++) {
                    if (users[i].user_id === ADMIN_ID) { success++; continue; }
                    try { await sendToChat(users[i].user_id, `${SEP}\n📢 <b>PENGUMUMAN ADMIN</b>\n\n${escapeHtml(text)}\n${SEP}`); success++; }
                    catch (e) { failed++; }
                    if ((i + 1) % 25 === 0) await new Promise(r => setTimeout(r, 1000));
                }
                try { await ctx.deleteMessage(statusMsg.message_id).catch(() => {}); } catch (e) {}
                return sendNew(ctx, `${SEP}\n✅ <b>BROADCAST SELESAI</b>\n\n📊 Total: ${users.length}\n✅ Berhasil: ${success}\n❌ Gagal: ${failed}\n${SEP}`, null, 'admin');
            }

            if (session.adminSaldoFlow) {
                const flow = session.adminSaldoFlow;
                if (text.startsWith("/")) { session.adminSaldoFlow = null; return next(); }
                if (flow.step === 'userid') {
                    const userId = Number(text);
                    if (!userId) return sendNew(ctx, "❌ User ID tidak valid. Ketik angka.", null, 'admin');
                    const user = getUser(userId);
                    if (!user) { session.adminSaldoFlow = null; return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin'); }
                    flow.userId = userId;
                    flow.step = 'amount';
                    const label = flow.type === 'add' ? 'TAMBAH' : flow.type === 'min' ? 'KURANGI' : 'SET';
                    return sendNew(ctx, `✅ User ditemukan: ${escapeHtml(user.first_name)} (${userId})\n💰 Saldo: ${formatRupiah(user.balance)}\n\nStep 2/3: Ketik jumlah ${label === 'TAMBAH' ? 'yang ditambah' : label === 'KURANGI' ? 'yang dikurangi' : 'saldo baru'}.\n\nKetik /cancel untuk batal.`, null, 'admin');
                }
                if (flow.step === 'amount') {
                    const amount = Number(text.replace(/[^\d-]/g, ''));
                    if (isNaN(amount)) return sendNew(ctx, "❌ Jumlah tidak valid. Ketik angka.", null, 'admin');
                    flow.amount = amount;
                    flow.step = 'note';
                    return sendNew(ctx, `✅ Jumlah: ${formatRupiah(Math.abs(amount))}\n\nStep 3/3: Ketik catatan (atau ketik "skip" untuk tanpa catatan).\n\nKetik /cancel untuk batal.`, null, 'admin');
                }
                if (flow.step === 'note') {
                    const note = text.toLowerCase() === 'skip' ? '' : text;
                    const user = getUser(flow.userId);
                    if (!user) { session.adminSaldoFlow = null; return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin'); }
                    const oldBalance = user.balance;
                    let newBalance;
                    const typeLabel = flow.type === 'add' ? 'TAMBAH SALDO' : flow.type === 'min' ? 'KURANGI SALDO' : 'SET SALDO';
                    if (flow.type === 'add') {
                        newBalance = oldBalance + flow.amount;
                        if (newBalance < 0) { session.adminSaldoFlow = null; return sendNew(ctx, "❌ Saldo tidak boleh negatif.", null, 'admin'); }
                        db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(flow.amount, flow.userId);
                        db.prepare(`INSERT INTO balance_logs (user_id, admin_id, amount, type, old_balance, new_balance, note, created_at) VALUES (?, ?, ?, 'credit', ?, ?, ?, ?)`).run(flow.userId, ctx.from.id, flow.amount, oldBalance, newBalance, note || 'Penambahan manual', new Date().toISOString());
                    } else if (flow.type === 'min') {
                        newBalance = oldBalance - flow.amount;
                        if (newBalance < 0) { session.adminSaldoFlow = null; return sendNew(ctx, "❌ Saldo tidak cukup.", null, 'admin'); }
                        db.prepare(`UPDATE users SET balance = balance - ? WHERE user_id = ?`).run(flow.amount, flow.userId);
                        db.prepare(`INSERT INTO balance_logs (user_id, admin_id, amount, type, old_balance, new_balance, note, created_at) VALUES (?, ?, ?, 'debit', ?, ?, ?, ?)`).run(flow.userId, ctx.from.id, -flow.amount, oldBalance, newBalance, note || 'Pengurangan manual', new Date().toISOString());
                    } else {
                        newBalance = flow.amount;
                        if (newBalance < 0) { session.adminSaldoFlow = null; return sendNew(ctx, "❌ Saldo tidak boleh negatif.", null, 'admin'); }
                        db.prepare(`UPDATE users SET balance = ? WHERE user_id = ?`).run(newBalance, flow.userId);
                        db.prepare(`INSERT INTO balance_logs (user_id, admin_id, amount, type, old_balance, new_balance, note, created_at) VALUES (?, ?, ?, 'set', ?, ?, ?, ?)`).run(flow.userId, ctx.from.id, newBalance - oldBalance, oldBalance, newBalance, note || 'Set absolut', new Date().toISOString());
                    }
                    session.adminSaldoFlow = null;
                    try { await sendToChat(flow.userId, `${SEP}\n💰 <b>${typeLabel}</b>\n\nSebelumnya: ${formatRupiah(oldBalance)}\nSekarang: ${formatRupiah(newBalance)}\n📝 ${escapeHtml(note || '-')}\n${SEP}`); } catch (e) {}
                    return sendNew(ctx, `${SEP}\n✅ <b>${typeLabel} BERHASIL</b>\n\n👤 ${escapeHtml(user.first_name)} (${flow.userId})\n💰 ${formatRupiah(oldBalance)} → ${formatRupiah(newBalance)}\n📝 ${escapeHtml(note || '-')}\n${SEP}`, null, 'admin');
                }
            }

            if (session.adminCekSaldoUser) {
                session.adminCekSaldoUser = false;
                if (text.startsWith("/")) return next();
                const userId = Number(text);
                if (!userId) return sendNew(ctx, "❌ User ID tidak valid.", null, 'admin');
                const user = getUser(userId);
                if (!user) return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin');
                const approved = db.prepare(`SELECT COALESCE(SUM(amount),0) as t FROM withdrawals WHERE user_id = ? AND status = 'approved'`).get(userId);
                const pending = db.prepare(`SELECT COALESCE(SUM(amount),0) as t FROM withdrawals WHERE user_id = ? AND status = 'pending'`).get(userId);
                const apprEmails = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE used_by = ? AND task_status = 'Approved'`).get(userId);
                const pendEmails = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE used_by = ? AND task_status IN ('Pending', 'Checking')`).get(userId);
                return sendNew(ctx, `${SEP}\n🔍 <b>INFO SALDO USER</b>\n\n👤 ${escapeHtml(user.first_name)}\n🆔 <code>${user.user_id}</code>\n💰 Saldo: <b>${formatRupiah(user.balance)}</b>\n\n✅ Gmail Terjual: ${apprEmails.c}\n⏳ Gmail Pending: ${pendEmails.c}\n💸 Total Withdrawn: ${formatRupiah(approved.t)}\n⏳ WD Pending: ${formatRupiah(pending.t)}\n${SEP}`, null, 'admin');
            }

            if (session.adminCekReferral) {
                session.adminCekReferral = false;
                if (text.startsWith("/")) return next();
                const userId = Number(text);
                if (!userId) return sendNew(ctx, "❌ User ID tidak valid.", null, 'admin');
                const user = getUser(userId);
                if (!user) return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin');
                
                const refCode = db.prepare(`SELECT code FROM referral_codes WHERE user_id = ?`).get(userId);
                const refCount = db.prepare(`SELECT COUNT(*) as c FROM users WHERE referred_by = ?`).get(userId).c;
                const clickCount = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks WHERE referrer_id = ?`).get(userId).c;
                const newClicks = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks WHERE referrer_id = ? AND is_new_user = 1`).get(userId).c;
                const oldClicks = db.prepare(`SELECT COUNT(*) as c FROM referral_clicks WHERE referrer_id = ? AND is_new_user = 0`).get(userId).c;
                
                const recentRefs = db.prepare(`SELECT user_id, first_name, username, created_at FROM users WHERE referred_by = ? ORDER BY user_id DESC LIMIT 5`).all(userId);
                const recentClicks = db.prepare(`SELECT * FROM referral_clicks WHERE referrer_id = ? ORDER BY id DESC LIMIT 5`).all(userId);
                
                const refBy = user.referred_by;
                const refByUser = refBy ? getUser(refBy) : null;
                
                let text2 = `${SEP}\n🔍 <b>DETAIL REFERRAL USER</b>\n\n👤 Nama: <b>${escapeHtml(user.first_name || '-')}</b>\n🆔 User ID: <code>${user.user_id}</code>\n💰 Saldo: <b>${formatRupiah(user.balance)}</b>\n\n📊 <b>Statistik Referral:</b>\n👥 Total Referral: <b>${refCount}</b>\n🖱️ Total Klik: <b>${clickCount}</b> (Baru: ${newClicks} | Lama: ${oldClicks})\n💰 Bonus diberikan: <b>${formatRupiah(newClicks * REFERRAL_REWARD)}</b>\n\n`;
                
                if (refBy) text2 += `👤 <b>Direfer oleh:</b> ${refByUser ? escapeHtml(refByUser.first_name) : '-'} (<code>${refBy}</code>)\n\n`;
                
                if (recentRefs.length > 0) {
                    text2 += `📋 <b>5 Referral Terbaru:</b>\n`;
                    for (const r of recentRefs) text2 += `• ${escapeHtml(r.first_name || '-')} (<code>${r.user_id}</code>) - ${new Date(r.created_at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" })}\n`;
                    text2 += `\n`;
                }
                if (recentClicks.length > 0) {
                    text2 += `🖱️ <b>5 Klik Terbaru:</b>\n`;
                    for (const c of recentClicks) text2 += `• ${escapeHtml(c.clicker_name || '-')} (<code>${c.clicker_id}</code>) - ${c.is_new_user ? '🆕' : '👥'} ${new Date(c.clicked_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}\n`;
                }
                text2 += `${SEP}`;
                return sendNew(ctx, text2, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:referral")]]), 'admin');
            }

            if (session.adminListLogs) {
                session.adminListLogs = false;
                if (text.startsWith("/")) return next();
                const userId = Number(text);
                if (!userId) return sendNew(ctx, "❌ User ID tidak valid.", null, 'admin');
                const user = getUser(userId);
                if (!user) return sendNew(ctx, "❌ User tidak ditemukan.", null, 'admin');
                const logs = db.prepare(`SELECT * FROM balance_logs WHERE user_id = ? ORDER BY id DESC LIMIT 20`).all(userId);
                if (logs.length === 0) return sendNew(ctx, `${SEP}\n📜 Riwayat: ${escapeHtml(user.first_name)} (${userId})\n💰 Saldo: ${formatRupiah(user.balance)}\n\n📭 Belum ada riwayat.\n${SEP}`, null, 'admin');
                let text2 = `${SEP}\n📜 <b>RIWAYAT SALDO</b>\n\n👤 ${escapeHtml(user.first_name)} (${userId})\n💰 Saldo: ${formatRupiah(user.balance)}\n\n`;
                for (const log of logs) {
                    const emoji = log.type === 'credit' ? '➕' : log.type === 'debit' ? '➖' : '🔧';
                    text2 += `${emoji} #${log.id} • ${log.type.toUpperCase()}\n💰 ${formatRupiah(log.old_balance)} → ${formatRupiah(log.new_balance)}\n📝 ${escapeHtml(log.note || '-')}\n\n`;
                }
                text2 += `${SEP}`;
                return sendNew(ctx, text2, null, 'admin');
            }

            if (session.adminTestTransfer) {
                const flow = session.adminTestTransfer;
                if (text.startsWith("/")) { session.adminTestTransfer = null; return next(); }
                if (flow.step === 'nomor') {
                    const nomor = text.trim();
                    flow.nomor = nomor;
                    flow.step = 'jumlah';
                    return sendNew(ctx, `✅ Nomor: ${nomor}\n\nStep 2/2: Ketik jumlah transfer.\n\n⚠️ Ini akan benar-benar transfer!\n\nKetik /cancel untuk batal.`, null, 'admin');
                }
                if (flow.step === 'jumlah') {
                    const jumlah = Number(text.replace(/[^\d]/g, ''));
                    if (!jumlah || jumlah < 1000) return sendNew(ctx, "❌ Jumlah tidak valid. Minimal 1000.", null, 'admin');
                    session.adminTestTransfer = null;
                    const nomor = flow.nomor;
                    await sendNew(ctx, `⏳ Transfer ${formatRupiah(jumlah)} ke ${nomor}...`, null, 'admin');
                    const refId = `TEST_${Date.now()}`;
                    try {
                        const response = await okec.transferDana(nomor, jumlah, refId);
                        return sendNew(ctx, `${SEP}\n🧪 <b>HASIL TEST TRANSFER</b>\n\n💳 Nomor: ${nomor}\n💰 Jumlah: ${formatRupiah(jumlah)}\n📊 Status: ${response.success ? '✅ SUCCESS' : '❌ FAILED'}\n📝 Trx ID: ${response.trxId || '-'}\n📡 Message: ${response.message}\n\nRaw:\n<code>${escapeHtml(response.raw)}</code>\n${SEP}`, null, 'admin');
                    } catch (e) { return sendNew(ctx, `❌ Error: ${e.message}`, null, 'admin'); }
                }
            }

            if (session.adminSetStockTime) {
                const field = session.adminSetStockTime;
                session.adminSetStockTime = null;
                if (text.startsWith("/")) return next();
                const val = Number(text);
                if (isNaN(val) || val < 0) return sendNew(ctx, "❌ Nilai tidak valid.", null, 'admin');
                if (field === 'time') {
                    if (val < 1) return sendNew(ctx, "❌ Minimal 1 menit.", null, 'admin');
                    STOCK_TIME_MINUTES = val; saveSetting('stock_time_minutes', val);
                    return sendNew(ctx, `${SEP}\n✅ Durasi Stok: <b>${val} menit</b>\n${SEP}`, null, 'admin');
                } else {
                    STOCK_WARNING_MINUTES = val; saveSetting('stock_warning_minutes', val);
                    return sendNew(ctx, `${SEP}\n✅ Warning Threshold: <b>≤${val} menit</b>\n${SEP}`, null, 'admin');
                }
            }

            if (session.setRewardInput) {
                if (text.startsWith("/")) { delete session.setRewardInput; return next(); }
                const val = Number(text.replace(/[^\d]/g, ''));
                if (isNaN(val) || val < 0) return sendNew(ctx, "❌ Nilai tidak valid. Silakan ketik angka yang benar (contoh: 5000).", null, 'admin');
                const type = session.setRewardInput;
                if (type === 'register') { REGISTER_REWARD = val; saveSetting('register_reward', val); }
                else if (type === 'referral') { REFERRAL_REWARD = val; saveSetting('referral_reward', val); }
                else if (type === 'minwd') { MIN_WITHDRAWAL = val; saveSetting('min_withdrawal', val); }
                else if (type === 'garansi') {
                    // 🛡️ [SET WAKTU GARANSI] validasi menit: 1 - 1440 (24 jam)
                    if (val < 1) return sendNew(ctx, "❌ Durasi garansi minimal 1 menit. Silakan ketik ulang atau ketik /cancel.", null, 'admin');
                    if (val > 1440) return sendNew(ctx, "❌ Durasi garansi maksimal 1440 menit (24 jam). Silakan ketik ulang atau ketik /cancel.", null, 'admin');
                    GARANSI_HOLD_MINUTES = val; saveSetting('garansi_hold_minutes', val); resetGaransiLiveCache(); // 🛡️ [GARANSI LIVE] refresh cache
                }
                delete session.setRewardInput;
                const successText = type === 'garansi'
                    ? `${SEP}\n✅ Waktu Garansi Pembeli diubah menjadi:\n🛡️ <b>${val} menit</b>\n\n📌 Berlaku untuk pembelian BERIKUTNYA (hold garansi baru).\n📌 Bot toko otomatis ikut memakai nilai ini.\n${SEP}`
                    : `${SEP}\n✅ Berhasil diubah menjadi:\n💰 ${formatRupiah(val)}\n${SEP}`;
                return sendNew(ctx, successText, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap:reward")]]), 'admin');
            }

            if (session.setGmailConfigInput) {
                if (text.startsWith("/")) { delete session.setGmailConfigInput; return next(); }
                const field = session.setGmailConfigInput;
                if (field === 'random') {
                    const match = text.match(/^(\d+)\s*-\s*(\d+)$/);
                    if (!match) return sendNew(ctx, "❌ Format salah! Gunakan format: min-max (contoh: 3-6)\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                    const min = Number(match[1]); const max = Number(match[2]);
                    if (min < 1 || max < min) return sendNew(ctx, "❌ Nilai tidak valid! Max harus lebih besar dari Min.\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                    delete session.setGmailConfigInput;
                    GMAIL_RANDOM_MIN = min; saveSetting('gmail_random_min', min);
                    GMAIL_RANDOM_MAX = max; saveSetting('gmail_random_max', max);
                    return sendNew(ctx, `${SEP}\n✅ Random letters diubah: <code>${min}-${max}</code>\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap_setgmail")]]), 'admin');
                }
                if (field === 'birth_year') {
                    if (!/^\d{4}$/.test(text)) return sendNew(ctx, "❌ Tahun lahir harus 4 digit angka! Contoh: 1998\n\nSilakan coba lagi atau ketik /cancel.", null, 'admin');
                    delete session.setGmailConfigInput;
                    GMAIL_BIRTH_YEAR = text; saveSetting('gmail_birth_year', text);
                    return sendNew(ctx, `${SEP}\n✅ Berhasil diubah menjadi: <code>${escapeHtml(text)}</code>\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap_setgmail")]]), 'admin');
                }
                let finalValue = text;
                if ((field === 'suffix' || field === 'last_name') && text.toLowerCase() === 'kosong') finalValue = '';
                delete session.setGmailConfigInput;
                if (field === 'prefix')         { GMAIL_PREFIX = finalValue;     saveSetting('gmail_prefix', finalValue); }
                else if (field === 'suffix')   { GMAIL_SUFFIX = finalValue;     saveSetting('gmail_suffix', finalValue); }
                else if (field === 'password') { GMAIL_PASSWORD = finalValue;   saveSetting('gmail_password', finalValue); }
                else if (field === 'last_name'){ GMAIL_LAST_NAME = finalValue;  saveSetting('gmail_last_name', finalValue); }
                return sendNew(ctx, `${SEP}\n✅ Berhasil diubah menjadi: <code>${escapeHtml(finalValue || '(kosong)')}</code>\n${SEP}`, Markup.inlineKeyboard([[Markup.button.callback("⬅️ Kembali", "ap_setgmail")]]), 'admin');
            }
        }

        if (session.withdrawing) {
            if (text.startsWith("/")) return next();
            if (session.withdrawStep === 'input_number') {
                const lowerText = text.toLowerCase();
                if (lowerText.includes('pulsa')) {
                    return sendNew(ctx, `${SEP}\n❌ METODE PENARIKAN TIDAK VALID\n\n🚫 Penarikan hanya via <b>DANA</b>. Silakan ketik nomor DANA Anda.\nKetik /cancelwd untuk membatalkan.\n${SEP}`);
                }
                const rawPayment = text.replace(/^\s*dana\s*[-:\s]?\s*/i, '').trim();
                const phoneMatch = rawPayment.match(/^(\+?62|0)8\d{6,13}$/);
                if (!phoneMatch) {
                    return sendNew(ctx, `${SEP}\n❌ NOMOR DANA TIDAK VALID\n\n✅ Contoh format yang benar:\n• 08123456789\n• 628123456789\n\nKetik /cancelwd untuk membatalkan.\n${SEP}`);
                }
                const normalizedNumber = normalizeDanaNumber(rawPayment);
                const existing = db.prepare(`SELECT id FROM dana_numbers WHERE user_id = ? AND number = ?`).get(ctx.from.id, normalizedNumber);
                if (!existing) {
                    db.prepare(`INSERT INTO dana_numbers (user_id, number, created_at) VALUES (?, ?, ?)`).run(ctx.from.id, normalizedNumber, new Date().toISOString());
                }
                session.wdNumber = normalizedNumber;
                session.withdrawStep = 'select_amount';
                const balance = getBalance(ctx.from.id);
                const isEN = getUserLang(ctx.from.id) === 'en';
                const savedTxt = isEN
                    ? `${SEP}\n✅ <b>DANA number saved!</b>\n${SEP}\n` +
                      `💳 <b>Number:</b> <code>${normalizedNumber}</code>\n` +
                      `💰 <b>Balance:</b> ${formatRupiah(balance)}\n` +
                      `${SEP}\n` +
                      `📋 <b>Choose a withdrawal amount below:</b>\n${SEP}`
                    : `${SEP}\n✅ <b>Nomor DANA tersimpan!</b>\n${SEP}\n` +
                      `💳 <b>Nomor:</b> <code>${normalizedNumber}</code>\n` +
                      `💰 <b>Saldo:</b> ${formatRupiah(balance)}\n` +
                      `${SEP}\n` +
                      `📋 <b>Silakan pilih nominal penarikan di bawah:</b>\n${SEP}`;
                return sendNew(ctx, savedTxt, nominalKeyboard(normalizedNumber, balance, ctx.from.id));
            }
            return next();
        }

        if (!session.submitTask) return next();
        const taskId = session.submitTask;
        const task = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(taskId);
        if (!task) return;
        const proof = ctx.message.text;
        const result = db.prepare(`INSERT INTO submissions (user_id, task_id, proof, status, created_at) VALUES (?, ?, ?, 'pending', ?)`).run(ctx.from.id, taskId, proof, new Date().toISOString());
        const submissionId = result.lastInsertRowid;
        delete session.submitTask;
        await sendNew(ctx, `${SEP}\n✅ <b>Bukti berhasil dikirim!</b>\n\n🆔 Submission: #${submissionId}\n\n⏳ Menunggu pemeriksaan admin.\n${SEP}`);
        try {
            await sendToChat(ADMIN_ID, `${SEP}\n📤 <b>SUBMISSION BARU</b>\n\n🆔 Submission: #${submissionId}\n👤 User: ${ctx.from.id}\n📋 Task: ${task.title}\n\nBukti:\n${proof}\n\nCek di Admin Panel -> Manajemen Task -> List Submission Pending.\n${SEP}`, null, 'admin');
        } catch (error) { console.log(error.message); }
    } catch (error) {
        await reportError(ctx, "text handler", error);
        try { await sendNew(ctx, "❌ Terjadi kesalahan. Silakan coba lagi."); } catch (e) {}
    }
});

// ======================================================
// RESTORE DATABASE VIA FILE UPLOAD
// ======================================================
const BUYER_BOT_TABLES_TO_PRESERVE = [
    'gmail_purchases',
    'quota_purchases',
    'admin_balance',
    'admin_balance_log',
    'bot_users'
];

bot.on("document", async (ctx, next) => {
    if (ctx.from.id !== ADMIN_ID) return next();
    try {
        const doc = ctx.message.document;
        if (!doc) return;
        if (!doc.file_name) return next();
        if (!doc.file_name.toLowerCase().endsWith('.db'))
            return next();

        // [v2.8] Tolak file backup modul lain berdasarkan nama
        const __gnm = doc.file_name.toLowerCase();
        if (__gnm.includes('backup-vpn') || __gnm.includes('datariswan') || __gnm.includes('sellvpn') || __gnm.includes('backup-ppob') || __gnm.includes('backup-buyer') || __gnm.startsWith('database_')) {
            await sendNew(ctx, "⚠️ <b>File ini backup modul LAIN</b> (VPN/PPOB/Buyer), bukan database Gmail.\n\n✅ Nama file backup Gmail: <code>bot-gmail-buyer.db</code>\n❌ Restore dibatalkan - database Gmail aman.", null, 'admin');
            return;
        }

        if (global.__CF_WORKERS) {
            // 🟦 WORKERS: tidak ada disk — restore .db dinonaktifkan (ATTACH tidak didukung DO SQLite)
            await sendNew(ctx, "🟦 <b>RESTORE .DB TIDAK TERSEDIA DI CLOUDFLARE WORKERS</b>\n\nDi Workers tidak ada disk — restore database dari file .db dinonaktifkan.\nData utama tetap aman. Untuk mengunduh data: gunakan GLOBAL BACKUP di Admin Bot Utama (berisi dump JSON).", null, 'admin');
            return;
        }
        const waitMsg = await sendNew(ctx, "⏳ Mengunduh & merestore database (Mode Aman), mohon tunggu...", null, 'admin');
        
        const fileLink = await ctx.telegram.getFileLink(doc.file_id);
        const response = await fetchUrl(fileLink.href);
        if (!response.ok) throw new Error(`Gagal mengunduh file: HTTP ${response.status}`);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const tempDbPath = path.join(__GMAIL_DATA_ROOT, "restore_temp.db");   // [v9.5] file sementara di folder bot masing-masing
        fs.writeFileSync(tempDbPath, buffer);

        let testDb = null;
        try {
            testDb = new Database(tempDbPath);
            testDb.close();
        } catch (e) {
            fs.unlinkSync(tempDbPath);
            throw new Error("File backup bukan database SQLite yang valid.");
        }

        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const preRestoreName = `pre-restore_${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.db`;
        const preRestorePath = path.join(BACKUP_DIR, preRestoreName);
        try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch (e) {}
        fs.copyFileSync(path.join(__GMAIL_DATA_ROOT, "database.db"), preRestorePath);   // [v9.5] ikut folder bot masing-masing

        try { db.exec(`DETACH DATABASE backup_db`); } catch(e) {}
        db.exec(`ATTACH DATABASE '${tempDbPath.replace(/'/g, "''")}' AS backup_db`);

        const tablesToRestore = [
            'users', 'tasks', 'submissions', 'withdrawals', 'emails',
            'dana_numbers', 'settings', 'balance_logs'
        ];

        db.pragma("foreign_keys = OFF");
        db.exec('BEGIN TRANSACTION');
        try {
            for (const table of tablesToRestore) {
                const tempTable = db.prepare(`SELECT name FROM backup_db.sqlite_master WHERE type='table' AND name=?`).get(table);
                if (!tempTable) continue;

                const mainCols = db.prepare(`PRAGMA table_info('${table}')`).all().map(c => c.name);
                const backupCols = db.prepare(`PRAGMA backup_db.table_info('${table}')`).all().map(c => c.name);
                const commonCols = mainCols.filter(c => backupCols.includes(c));

                if (commonCols.length === 0) continue;

                const colList = commonCols.map(c => `"${c}"`).join(', ');
                
                db.exec(`DELETE FROM main."${table}"`);
                db.exec(`INSERT INTO main."${table}" (${colList}) SELECT ${colList} FROM backup_db."${table}"`);
            }
            db.exec('COMMIT');
            db.pragma("foreign_keys = ON");
        } catch (err) {
            try { db.exec('ROLLBACK'); } catch(e) {}
            db.pragma("foreign_keys = ON");
            throw err;
        }

        try { db.exec(`DETACH DATABASE backup_db`); } catch(e) {}

        let restoredBanner = '';
        try {
            const tempDbCheck = new Database(tempDbPath);
            const row = tempDbCheck.prepare(`SELECT value FROM settings WHERE key = ?`).get('img_banner_main');
            restoredBanner = row ? row.value : '';
            tempDbCheck.close();
        } catch (e) {}

        fs.unlinkSync(tempDbPath);

        try {
            for (const k in BANNER_TYPES) {
                const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(BANNER_TYPES[k].key);
                BANNER_TYPES[k].file_id = row ? row.value : '';
            }
        } catch (e) {}

        const bannerRestoreInfo = restoredBanner 
            ? `\n🖼️ Banner Utama: <b>✅ Terestor</b>\n🆔 File ID: <code>${escapeHtml(restoredBanner.substring(0, 50))}...</code>`
            : `\n🖼️ Banner Utama: <b>❌ Tidak ada (mode teks)</b>`;

        await bot.telegram.editMessageText(ctx.chat.id, waitMsg.message_id, null,
            `${SEP}\n✅ <b>RESTORE BERHASIL</b>\n\n📦 Data Main Bot telah dipulihkan.\n🛡️ Data Bot Buyer aman (tidak tersentuh).\n💾 Backup kondisi sebelum restore: <code>${preRestoreName}</code>${bannerRestoreInfo}\n\n⚠️ <b>BOT UTAMA AKAN RESTART</b> dalam 2 detik.\n${SEP}`,
            { parse_mode: "HTML" }
        );
        
        console.log("[Restore] Main bot database restored safely. Banner:", restoredBanner ? 'TERPASANG' : 'MODE TEKS');
        console.log("[Restore] Restarting...");
        setTimeout(() => process.exit(0), 2000);
    } catch (error) {
        await reportError(ctx, "restore via file upload", error);
        await sendNew(ctx, `⚠️ Terjadi kesalahan saat restore: ${error.message}\n\nBot akan direstart untuk memulihkan koneksi database.`, null, 'admin');
        setTimeout(() => process.exit(1), 2000);
    }
});

// ======================================================
// [v2.9 ADZAN-SINGLE] SISTEM ADZAN LAMA (PPOB) DIHAPUS
// Sebelumnya ada 2 sistem adzan sehingga user dapat 2 notif
// di tiap waktu shalat. Notif adzan kini hanya dari 1 sistem
// utama (dengan banner) - lihat bagian
// "JADWAL ADZAN OTOMATIS (DENGAN BANNER)".
// Panel admin "ADZAN OTOMATIS", tombol ON/OFF, Refresh
// Jadwal, dan Test Broadcast tetap berfungsi dan kini
// mengatur sistem utama tersebut.
// ======================================================

// ======================================================
// FETCH BOT INFO UNTUK LINK CHANNEL
// ======================================================
bot.telegram.getMe().then(info => {
    botLink = `https://t.me/${info.username}`;
    console.log(`✅ Bot Link untuk Channel: ${botLink}`);
}).catch(err => { console.log("⚠️ Gagal mendapatkan info bot:", err.message); });

// ======================================================
// ERROR HANDLER & LAUNCH
// ======================================================


// ======================================================
// 🛡️ AUTO PAY WORKER + SISTEM GARANSI PEMBELI (MULTIBOT STORE TRIGGER)
// ------------------------------------------------------
// [GARANSI v1.0] Alur baru (pengganti bayar-langsung):
//   1. Gmail terjual (task_status = 'SoldBuyer')
//      -> reward worker DITAHAN (escrow) 60 menit di tabel reward_holds
//      -> status email jadi 'GaransiHold', worker & channel dinotifikasi
//   2. Selama masa tahan, pembeli (bot toko) bisa:
//      - klik "✅ Done"        -> status hold jadi 'release_requested' (cair cepat)
//      - klik "🛡️ Minta Garansi" -> kirim bukti -> status 'claimed' -> admin putuskan:
//          · 💸 Refund Pembeli -> 'cancel_requested' (reward hangus + gmail DIHAPUS dari stok
//                                     + harga di-refund jadi saldo pembeli oleh bot toko)
//          · ✅ Reward Cair    -> 'release_requested' (reward cair normal)
//   3. Tanpa aksi 60 menit -> OTOMATIS 'release_requested' (cair)
//   [GARANSI v2 SATU-SATU] Struk pembeli dikirim SATU-PER-SATU oleh bot toko:
//   tiap akun punya tombol ✅ Done & 🛡️ Minta Garansi sendiri (per hold/per akun),
//   jadi klaim/refund hanya berlaku untuk 1 akun, bukan seluruh order.
// Semua pembayaran & notif worker diproses DI SINI (bot utama) tiap 10 detik.
// ======================================================
function __garansiCreateHold(email, amount) {
    try {
        const existing = db.prepare(`SELECT id FROM reward_holds WHERE email_id = ?`).get(email.id);
        if (existing) return false;
        let purchaseId = email.purchase_id || null;
        let buyerId = null;
        if (purchaseId) {
            try {
                const pur = db.prepare(`SELECT id, buyer_id FROM gmail_purchases WHERE id = ?`).get(purchaseId);
                if (pur) buyerId = pur.buyer_id; else purchaseId = null;
            } catch (e) {}
        }
        db.prepare(`INSERT OR IGNORE INTO reward_holds (email_id, purchase_id, buyer_id, worker_id, amount, status, hold_until, created_at)
                    VALUES (?, ?, ?, ?, ?, 'holding', ?, ?)`)
            .run(email.id, purchaseId, buyerId, email.used_by || null, amount || 0,
                 new Date(Date.now() + getGaransiHoldMinutesLive() * 60 * 1000).toISOString(), new Date().toISOString());
        return true;
    } catch (e) { console.error("[Garansi] Gagal create hold:", e.message); return false; }
}

function __garansiPayWorker(hold, emailData) {
    const workerId = hold.worker_id || (emailData ? emailData.used_by : null);
    const amount = (hold.amount && hold.amount > 0) ? hold.amount : REGISTER_REWARD;
    if (workerId) {
        db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`).run(amount, workerId);
    }
    db.prepare(`UPDATE reward_holds SET status = 'released', resolved_at = ? WHERE id = ?`).run(new Date().toISOString(), hold.id);
    if (emailData) db.prepare(`UPDATE emails SET task_status = 'Approved' WHERE id = ?`).run(emailData.id);
    return { workerId, amount };
}

// 🛡️ [GARANSI v2 SATU-SATU] kirim OBJEK HOLD agar struk per akun yang diedit
// (hook __garansiEditReceipt di bot toko mendukung objek hold & angka purchaseId lama)
function __garansiEditReceiptSafe(holdRef, mode) {
    try {
        if (typeof global.__garansiEditReceipt === 'function') {
            Promise.resolve(global.__garansiEditReceipt(holdRef, mode)).catch(() => {});
        }
    } catch (e) {}
}

// ⚡ [TUNING ANTI-TUMPUK] Guard anti-tumpuk: dulu kalau Telegram lambat,
//    tick berikutnya tetap jalan -> DUA proses berjalan bersamaan = hold
//    dobel + notip dobel + beban numpuk. Sekarang: tick yang tumpuk langsung skip.
let __autoPayRunning = false;
// 🟩 REWARD-CEPAT (2026-12-21): begitu ada event REWARD (gmail terjual-ditahan /
//    reward cair / reward batal / pembeli klik Done), databaseglobal.json
//    langsung di-push ke GitHub — TIDAK menunggu tick periodik (2 menit).
//    Web gmail membaca dump ini untuk mencairkan saldo reward web worker —
//    dengan push instan ini saldo web ikut cair hitungan DETIK setelah bot,
//    sama cepatnya dengan saldo bot.
let __rewardPushAt = 0;
function __rewardDumpCepat(reason) {
    try {
        const now = Date.now();
        if (now - __rewardPushAt < 5000) return; // anti spam: min 5 dtk antar push
        __rewardPushAt = now;
        if (typeof globalThis.__GITHUBSYNC_PUSH === 'function') {
            globalThis.__GITHUBSYNC_PUSH(reason).catch(() => {});
        }
    } catch (e) {}
}
globalThis.__REWARD_DUMP_CEPAT = __rewardDumpCepat; // dipakai bot-buyer (tombol Done pembeli)
setInterval(async () => {
    if (__autoPayRunning) return;
    __autoPayRunning = true;
    try {
        // ---------- [1] Gmail baru terjual -> buat escrow reward (tahan 60 menit) ----------
        const soldEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'SoldBuyer'`).all();
        if (soldEmails.length > 0) {
            // 🛡️ [GARANSI v1.2] Notif worker dikelompokkan per worker:
            // pembeli beli 4 gmail sekaligus -> 1 pesan "TERJUAL & DITAHAN" berisi rincian + TOTAL
            const groupedSold = new Map(); // workerId -> [email]
            const __holdStmt = db.prepare(`UPDATE emails SET task_status = 'GaransiHold' WHERE id = ?`); // ⚡ prepare sekali, bukan per email
            for (const email of soldEmails) {
                __garansiCreateHold(email, REGISTER_REWARD);
                __holdStmt.run(email.id);
                // ⚡ [TUNING] notip channel dikirim background (dulu await satu-per-satu
                //    di dalam loop -> 1 tick bisa macet bermenit-menit saat banyak terjual)
                sendSoldChannelNotif(email).catch(() => {});
                const workerId = email.used_by;
                if (!workerId) continue;
                if (!groupedSold.has(workerId)) groupedSold.set(workerId, []);
                groupedSold.get(workerId).push(email);
            }
            for (const [workerId, wEmails] of groupedSold) {
                try {
                    const totalReward = wEmails.length * REGISTER_REWARD;
                    let text;
                    if (wEmails.length > 1) {
                        const rows = wEmails.map((e, i) => {
                            const bullet = (i === wEmails.length - 1) ? '└' : '├';
                            return `${bullet} 📧 <code>${escapeHtml(e.email)}</code>`;
                        });
                        text = `${SEP}\n🎉 <b>${wEmails.length} GMAIL KAMU TERJUAL!</b>\n\n${rows.join('\n')}\n\n💰 Reward: <b>${formatRupiah(REGISTER_REWARD)}</b>/akun\n💰 <b>TOTAL ${formatRupiah(totalReward)}</b> ⏳ <b>DITAHAN DULU (GARANSI)</b>\n\n🛡️ Pembeli punya masa garansi <b>${getGaransiHoldMinutesLive()} menit</b> untuk cek akun.\n✅ Reward otomatis masuk saldo jika:\n├ Pembeli klik Done / tidak minta garansi\n└ Klaim garansi ditolak admin\n❌ Reward batal jika klaim garansi dikabulkan admin.\n${SEP}`;
                    } else {
                        const email = wEmails[0];
                        text = `${SEP}\n🎉 <b>GMAIL KAMU TERJUAL!</b>\n\n📧 Email: <code>${escapeHtml(email.email)}</code>\n💰 Reward: <b>${formatRupiah(REGISTER_REWARD)}</b> ⏳ <b>DITAHAN DULU (GARANSI)</b>\n\n🛡️ Pembeli punya masa garansi <b>${getGaransiHoldMinutesLive()} menit</b> untuk cek akun.\n✅ Reward otomatis masuk saldo jika:\n├ Pembeli klik Done / tidak minta garansi\n└ Klaim garansi ditolak admin\n❌ Reward batal jika klaim garansi dikabulkan admin.\n${SEP}`;
                    }
                    await sendToChat(workerId, text, null, 'withdraw');
                } catch (e) {}
            }
            console.log(`[Garansi] ⏳ ${soldEmails.length} reward worker DITAHAN (garansi ${getGaransiHoldMinutesLive()} menit). Status: 'GaransiHold'.`);
            __rewardDumpCepat('reward-ditahan (gmail terjual)'); // 🟩 REWARD-CEPAT: push dump seketika
        }

        // ---------- [2] Proses hold yang sudah jatuh tempo (60 menit tanpa klaim -> cair otomatis) ----------
        // ⚡ [TUNING] satu UPDATE transactional (dulu: re-SELECT + UPDATE per hold = N+1)
        const expiredHolds = db.prepare(`SELECT id FROM reward_holds WHERE status = 'holding' AND hold_until IS NOT NULL AND hold_until <= ?`).all(new Date().toISOString());
        if (expiredHolds.length > 0) {
            const __relStmt = db.prepare(`UPDATE reward_holds SET status = 'release_requested' WHERE id = ? AND status = 'holding'`); // guard status = anti race
            const __relTx = db.transaction((hs) => { for (const h of hs) __relStmt.run(h.id); });
            __relTx(expiredHolds);
        }

        // ---------- [3] Eksekusi release (Done / tanpa klaim / klaim ditolak) ----------
        // 🛡️ [GARANSI v1.2] Notif "REWARD CAIR" dikelompokkan per worker:
        // pembeli beli 4 gmail sekaligus -> 1 pesan berisi rincian tiap akun + TOTAL reward
        const releaseHolds = db.prepare(`SELECT * FROM reward_holds WHERE status = 'release_requested'`).all();
        if (releaseHolds.length > 0) {
            const __emailStmt = db.prepare(`SELECT * FROM emails WHERE id = ?`); // ⚡ prepare sekali (dulu compile ulang per hold)
            const groupedRelease = new Map(); // workerId -> [{hold, emailData}]
            const receiptDone = new Set();    // 🛡️ [v2] hindari edit struk berulang utk hold (akun) yang sama
            for (const hold of releaseHolds) {
                try {
                    const emailData = __emailStmt.get(hold.email_id);
                    const workerId = hold.worker_id || (emailData ? emailData.used_by : null);
                    if (!workerId) {
                        // Tanpa worker: selesaikan hold saja (tanpa notif)
                        __garansiPayWorker(hold, emailData);
                        if (!receiptDone.has(hold.id)) { receiptDone.add(hold.id); __garansiEditReceiptSafe(hold, 'released'); }
                        continue;
                    }
                    if (!groupedRelease.has(workerId)) groupedRelease.set(workerId, []);
                    groupedRelease.get(workerId).push({ hold, emailData });
                } catch (e) { console.error("[Garansi] Error grouping release:", e.message); }
            }
            for (const [workerId, items] of groupedRelease) {
                try {
                    let total = 0;
                    const rows = [];
                    const refEmails = [];
                    for (const { hold, emailData } of items) {
                        const { amount } = __garansiPayWorker(hold, emailData);
                        total += amount;
                        let tag;
                        if (hold.claim_text) tag = 'klaim ditolak admin';
                        else if (hold.done_at) tag = 'Done pembeli';
                        else tag = 'garansi berakhir';
                        rows.push(`├ 📧 <code>${escapeHtml(emailData ? emailData.email : ('#' + hold.email_id))}</code> — <b>${formatRupiah(amount)}</b> (${tag})`);
                        if (emailData) refEmails.push(emailData);
                        // ⚡ [TUNING] notip channel background (dulu await satu-per-satu di loop)
                        sendGaransiReleasedChannelNotif(emailData, hold).catch(() => {}); // 🎉 [GARANSI v1.2] notip channel reward cair
                        if (!receiptDone.has(hold.id)) { receiptDone.add(hold.id); __garansiEditReceiptSafe(hold, 'released'); }
                        console.log(`[Garansi] ✅ Reward hold #${hold.id} CAIR ke worker ${workerId} (+${amount}).`);
                    }
                    if (rows.length > 0) rows[rows.length - 1] = rows[rows.length - 1].replace('├', '└');
                    let text;
                    if (rows.length > 1) {
                        text = `${SEP}\n💸 <b>REWARD CAIR! (GARANSI SELESAI)</b>\n\n🎉 <b>${rows.length} akun gmail kamu laku & garansi selesai:</b>\n${rows.join('\n')}\n\n💰 <b>TOTAL: ${formatRupiah(total)}</b> masuk ke saldo Anda!\n\n🙏 Terima kasih sudah bekerja keras! 👋\n${SEP}`;
                    } else {
                        // 1 akun — format lama dengan alasan lengkap
                        const { hold, emailData } = items[0];
                        let reasonLine;
                        if (hold.claim_text) reasonLine = `⚖️ Klaim garansi pembeli DITOLAK admin — akun dinyatakan sesuai.`;
                        else if (hold.done_at) reasonLine = `✅ Pembeli sudah konfirmasi <b>Done</b> (akun aman).`;
                        else reasonLine = `🛡️ Masa garansi ${getGaransiHoldMinutesLive()} menit berakhir tanpa klaim.`;
                        text = `${SEP}\n💸 <b>REWARD CAIR! (GARANSI SELESAI)</b>\n\n📧 Email: <code>${escapeHtml(emailData ? emailData.email : ('#' + hold.email_id))}</code>\n💰 Reward: <b>${formatRupiah(total)}</b> masuk ke saldo Anda!\n✅ ${reasonLine}\n\n🙏 Terima kasih sudah bekerja keras! 👋\n${SEP}`;
                    }
                    try {
                        await sendToChat(workerId, text, null, 'withdraw');
                    } catch (e) {}
                    // 🎁 Bonus referral sekali per worker (1 pesan rincian + total)
                    if (refEmails.length > 0) await giveReferralBonusBatch(workerId, refEmails);
                } catch (e) { console.error("[Garansi] Error release:", e.message); }
            }
            __rewardDumpCepat('reward-cair (saldo worker bot)'); // 🟩 REWARD-CEPAT: push dump seketika
        }

        // ---------- [4] Eksekusi cancel (klaim garansi DIKABULKAN admin -> refund pembeli) ----------
        // [GARANSI v1.1] Konsekuensi klaim dikabulkan: reward worker HANGUS + gmail DIHAPUS dari stok
        const cancelHolds = db.prepare(`SELECT * FROM reward_holds WHERE status = 'cancel_requested'`).all();
        const __emailStmt2 = db.prepare(`SELECT * FROM emails WHERE id = ?`); // ⚡ prepare sekali (dulu compile ulang per hold)
        for (const hold of cancelHolds) {
            try {
                const emailData = __emailStmt2.get(hold.email_id);
                db.prepare(`UPDATE reward_holds SET status = 'cancelled', resolved_at = ? WHERE id = ?`).run(new Date().toISOString(), hold.id);
                if (emailData) {
                    // 🟩 [ALASAN GARANSI] (2026-12-21) gmail TIDAK lagi DIHAPUS —
                    //    ditandai 'Rejected' + alasan. Efek sama (keluar dari stok:
                    //    buyer bot hanya mengambil 'Checking', tidak bisa dibeli
                    //    lagi; statistik benar — masuk Rejected), TAPI datanya tetap
                    //    ada → ikut dump databaseglobal.json → webgmail ikut
                    //    menolak akun + menampilkan ALASAN ke worker, escrow web
                    //    dibatalkan (dulu: web tidak pernah tahu, reward web malah
                    //    cair padahal pembeli sudah direfund = bayar 2x).
                    // 🟩 [ALASAN LENGKAP v2] (2026-12-21) reject_reason ikutkan
                    //    KELUHAN PEMBELI (claim_text) → webgmail menampilkan
                    //    alasan yang utuh di riwayat worker ("📝 Alasan: …"),
                    //    bukan cuma kalimat generik (REQ-OWNER: "ikut tidak
                    //    terjual dengan alasan nya").
                    const __claim = String(hold.claim_text || '').trim().replace(/\s+/g, ' ').slice(0, 120);
                    db.prepare(`UPDATE emails SET task_status = 'Rejected', reject_reason = ? WHERE id = ?`)
                      .run('Klaim garansi pembeli DIKABULKAN — reward hangus & pembeli direfund.' +
                           (__claim ? ` Keluhan pembeli: "${__claim}"` : ''), emailData.id);
                }
                const workerId = hold.worker_id || (emailData ? emailData.used_by : null);
                if (workerId) {
                    try {
                        await sendToChat(workerId,
                            `${SEP}\n❌ <b>REWARD BATAL (GARANSI DIKABULKAN)</b>\n\n📧 Email: <code>${escapeHtml(emailData ? emailData.email : ('#' + hold.email_id))}</code>\n🛡️ Klaim garansi pembeli <b>DIKABULKAN ADMIN</b> (akun bermasalah).\n💰 Reward <b>${formatRupiah((hold.amount && hold.amount > 0) ? hold.amount : REGISTER_REWARD)}</b> TIDAK dikirim.\n🗑️ Akun gmail keluar dari stok toko (ditandai Rejected — tidak dijual lagi).\n\n📌 Pastikan akun yang disetor sesuai rules:\n├ Tanpa nomor/email pemulihan\n├ Password & tahun lahir sesuai data\n└ Jangan ganti password setelah setor.\n${SEP}`,
                            null, 'withdraw'
                        );
                    } catch (e) {}
                }
                try { sendGaransiCancelledChannelNotif(emailData, hold).catch(() => {}); } catch (e) {} // ⚡ background
                __garansiEditReceiptSafe(hold, 'cancelled');
                console.log(`[Garansi] ❌ Reward hold #${hold.id} HANGUS + gmail #${hold.email_id} DIHAPUS dari stok (garansi dikabulkan). Worker: ${workerId}.`);
            } catch (e) { console.error("[Garansi] Error cancel:", e.message); }
            __rewardDumpCepat('reward-batal (klaim garansi dikabulkan)'); // 🟩 REWARD-CEPAT: push dump seketika
        }

        const errorEmails = db.prepare(`SELECT * FROM emails WHERE task_status = 'ErrorBuyer' OR task_status = 'CasakuTimeout' OR task_status = 'TokoshoppTimeout' OR task_status = 'BuyerError'`).all();
        if (errorEmails.length > 0) {
            const restoreStmt = db.prepare(`UPDATE emails SET status = 'available', used_by = NULL, task_status = NULL, taken_at = NULL, pending_at = NULL, purchase_id = NULL WHERE id = ?`);
            const restoreAll = db.transaction((emails) => { for (const e of emails) restoreStmt.run(e.id); });
            restoreAll(errorEmails);
            console.log(`[AutoPay] ⚠️ ${errorEmails.length} stok dikembalikan karena error di buyer bot (payment timeout).`);
        }
    } catch (error) { console.error("❌ Error di AutoPay Worker:", error); }
    finally { __autoPayRunning = false; }
}, 10 * 1000);

// ======================================================
// 🖥️ VPS EXPIRY WARNING — NOTIFIKASI OTOMATIS KE ADMIN
// ======================================================
let vpsWarningSent = { '7d': false, '3d': false, '1d': false, 'expired': false };

setInterval(() => {
    try {
        const info = getVpsCountdownInfo();
        if (!info) return;

        if (info.expired && !vpsWarningSent.expired) {
            vpsWarningSent.expired = true;
            sendToChat(ADMIN_ID,
                `${SEP}\n🔴 <b>VPS EXPIRED!</b>\n\n🖥️ VPS: <b>${escapeHtml(VPS_NAME)}</b>\n⚠️ VPS sudah kadaluarsa!\n📅 Tanggal: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n${SEP}`,
                null, 'admin'
            ).catch(() => {});
        } else if (!info.expired) {
            const totalHoursLeft = info.days * 24 + info.hours;

            if (info.days <= 7 && info.days > 3 && !vpsWarningSent['7d']) {
                vpsWarningSent['7d'] = true;
                sendToChat(ADMIN_ID,
                    `${SEP}\n⚠️ <b>VPS AKAN EXPIRED DALAM ~7 HARI</b>\n\n🖥️ VPS: <b>${escapeHtml(VPS_NAME)}</b>\n⏰ Sisa: <b>${info.days} hari ${info.hours} jam</b>\n📅 Tanggal: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n${SEP}`,
                    null, 'admin'
                ).catch(() => {});
            } else if (info.days <= 3 && info.days > 1 && !vpsWarningSent['3d']) {
                vpsWarningSent['3d'] = true;
                sendToChat(ADMIN_ID,
                    `${SEP}\n⚠️ <b>VPS AKAN EXPIRED DALAM ~3 HARI</b>\n\n🖥️ VPS: <b>${escapeHtml(VPS_NAME)}</b>\n⏰ Sisa: <b>${info.days} hari ${info.hours} jam</b>\n📅 Tanggal: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n${SEP}`,
                    null, 'admin'
                ).catch(() => {});
            } else if (info.days <= 1 && totalHoursLeft <= 24 && totalHoursLeft > 0 && !vpsWarningSent['1d']) {
                vpsWarningSent['1d'] = true;
                sendToChat(ADMIN_ID,
                    `${SEP}\n🚨 <b>VPS AKAN EXPIRED DALAM 24 JAM!</b>\n\n🖥️ VPS: <b>${escapeHtml(VPS_NAME)}</b>\n⏰ Sisa: <b>${info.hours} jam ${info.minutes} menit</b>\n📅 Tanggal: <code>${new Date(VPS_EXPIRY).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</code>\n${SEP}`,
                    null, 'admin'
                ).catch(() => {});
            }

            if (info.days > 7) {
                vpsWarningSent = { '7d': false, '3d': false, '1d': false, 'expired': false };
            }
        }
    } catch (e) { console.error('[VPS Warning] Error:', e.message); }
}, 60 * 60 * 1000);

// ======================================================
// ⏰ AUTO-REFUND: PENARIKAN PENDING > 5 MENIT
// ======================================================
const WD_TIMEOUT_MS = 5 * 60 * 1000; // 5 menit

global.__cfProcessPendingWdsSync = () => {
    try {
        const nowMs = Date.now();
        // 🛠️ [WD MANUAL] method='manual' TIDAK di-auto-refund — menunggu keputusan admin
        const pendingWds = db.prepare(`SELECT * FROM withdrawals WHERE status = 'pending' AND (method IS NULL OR method != 'manual')`).all();
        if (pendingWds.length === 0) return;

        const refundStmt = db.prepare(`UPDATE withdrawals SET status = 'timeout', api_response = ?, processed_at = ? WHERE id = ?`);
        const balanceStmt = db.prepare(`UPDATE users SET balance = balance + ? WHERE user_id = ?`);
        const logStmt = db.prepare(`INSERT INTO balance_logs (user_id, admin_id, amount, type, old_balance, new_balance, note, created_at) VALUES (?, 0, ?, 'credit', ?, ?, ?, ?)`);

        for (const wd of pendingWds) {
            if (!wd.created_at) continue;

            let createdMs = null;
            try {
                if (typeof wd.created_at === 'number') {
                    createdMs = wd.created_at < 1000000000000 ? wd.created_at * 1000 : wd.created_at;
                } else {
                    const iso = wd.created_at.includes('T') ? wd.created_at : wd.created_at.replace(' ', 'T') + 'Z';
                    createdMs = new Date(iso).getTime();
                }
            } catch (e) { continue; }

            if (!createdMs || isNaN(createdMs)) continue;

            const elapsedMs = nowMs - createdMs;
            if (elapsedMs <= WD_TIMEOUT_MS) continue;

            try {
                const user = getUser(wd.user_id);
                if (!user) {
                    refundStmt.run('Timeout 5 menit - user not found', new Date().toISOString(), wd.id);
                    console.log(`[AutoRefund] WD #${wd.id} timeout (user not found)`);
                    continue;
                }

                const oldBalance = user.balance;
                const newBalance = oldBalance + wd.amount;

                const refundTx = db.transaction(() => {
                    const current = db.prepare(`SELECT status FROM withdrawals WHERE id = ?`).get(wd.id);
                    if (!current || current.status !== 'pending') return false;

                    refundStmt.run('Timeout 5 menit - auto refund otomatis', new Date().toISOString(), wd.id);
                    balanceStmt.run(wd.amount, wd.user_id);
                    logStmt.run(wd.user_id, wd.amount, oldBalance, newBalance, `Auto refund WD #${wd.id} timeout 5 menit`, new Date().toISOString());
                    return true;
                });

                const didRefund = refundTx();
                if (!didRefund) continue;

                console.log(`[AutoRefund] ✅ WD #${wd.id} (User ${wd.user_id}) - ${formatRupiah(wd.amount)} refunded (timeout 5 menit)`);

                sendToChat(wd.user_id,
                    `${SEP}\n⏰ <b>PENARIKAN DIBATALKAN OTOMATIS</b>\n\n🆔 ID: #${wd.id}\n💰 Total: ${formatRupiah(wd.amount)}\n💳 Tujuan: <code>${escapeHtml(wd.payment)}</code>\n\n📝 <b>Alasan:</b> Penarikan masih pending melebihi batas waktu <b>5 menit</b>.\n\n💵 Saldo <b>${formatRupiah(wd.amount)}</b> telah dikembalikan ke akun Anda.\n\n💡 Silakan coba lakukan penarikan kembali.\n${SEP}`,
                    null, 'withdraw'
                ).catch(() => {});

                sendToChat(ADMIN_ID,
                    `${SEP}\n⏰ <b>AUTO-REFUND PENARIKAN (TIMEOUT 5 MENIT)</b>\n\n🆔 ID: #${wd.id}\n👤 User: <code>${wd.user_id}</code>\n💰 Total: ${formatRupiah(wd.amount)}\n💳 Tujuan: <code>${escapeHtml(wd.payment)}</code>\n\n📝 Alasan: Penarikan pending > 5 menit, otomatis dibatalkan & saldo dikembalikan.\n\n💵 Saldo otomatis dikembalikan ke user.\n${SEP}`,
                    null, 'admin'
                ).catch(() => {});

                // 💎 [PREMIUM] Notip channel: WD timeout 5 menit (auto refund)
                sendWdChannelNotif(wd, { mode: 'timeout', reason: 'Pending lebih dari 5 menit — otomatis dibatalkan & saldo dikembalikan' }).catch(() => {});
            } catch (e) {
                console.error(`[AutoRefund] Error refund WD #${wd.id}:`, e.message);
            }
        }
    } catch (error) {
        console.error('❌ Error di auto-refund WD:', error);
    }
};
setInterval(global.__cfProcessPendingWdsSync, 30 * 1000); 

// ======================================================
// 💰 AUTO CEK SALDO H2H (OKECONNECT)
// ======================================================
// [FIX CEKSALDO v2] Sekarang memakai client resmi okec.checkBalance()
// (endpoint /trx/balance + parser dokumentasi), MENGEMBALIKAN hasil
// { ok, balance, reason, raw, ts } dan menyimpan:
//   • globalH2HBalance      -> saldo terakhir yang VALID (tidak diubah saat gagal)
//   • globalH2HBalanceError -> { reason, raw, ts } ALASAN kegagalan terakhir
//     (dulu gagal hanya ke log console, admin tidak tahu kenapa "Gagal cek saldo")
let globalH2HBalanceError = null; // { reason, raw, ts } | null saat sukses
let globalH2HBalanceLastTs = 0;

async function fetchAndCacheH2HBalance() {
    const ts = Date.now();
    globalH2HBalanceLastTs = ts;
    try {
        if (!okec || typeof okec.checkBalance !== 'function') {
            globalH2HBalanceError = { reason: 'Modul okeconnect.js tidak termuat (cek file src/okeconnect.js).', raw: '', ts };
            return { ok: false, balance: null, reason: globalH2HBalanceError.reason, raw: '', ts };
        }
        const r = await okec.checkBalance();
        if (r && r.success) {
            globalH2HBalance = Number(r.balance) || 0;
            globalH2HBalanceError = null;
            console.log(`[H2H] Saldo OKEConnect diperbarui: ${formatRupiah(globalH2HBalance)}`);
            return { ok: true, balance: globalH2HBalance, reason: null, raw: r.raw || '', ts };
        }
        const reason = (r && r.reason) || (r && r.message) || 'Alasan tidak diketahui (respons kosong).';
        globalH2HBalanceError = { reason, raw: (r && r.raw) || '', ts };
        console.log(`[H2H] Gagal cek saldo: ${String(reason).slice(0, 160)}`);
        return { ok: false, balance: null, reason, raw: (r && r.raw) || '', ts };
    } catch (e) {
        const reason = 'Error cek saldo: ' + (e && e.message ? e.message : String(e));
        globalH2HBalanceError = { reason, raw: '', ts };
        console.log(`[H2H] ${reason}`);
        return { ok: false, balance: null, reason, raw: '', ts };
    }
}
fetchAndCacheH2HBalance(); // Ambil pertama kali saat bot start
// [FIX OKECONNECT] refresh tiap 60 detik (sebelumnya 1 detik -> risiko rate-limit/banned IP)
setInterval(fetchAndCacheH2HBalance, 60 * 1000); // Refresh setiap 60 detik

// ======================================================
// BOT LAUNCH
// ======================================================


console.log("=================================");
console.log("🤖 TELEGRAM BOT BERHASIL START");
console.log("📦 Node.js + Telegraf (Optimized)");
console.log("🗄️ SQLite Database (Tuned + Indexed)");
console.log("💸 Auto Withdraw OKEConnect: " + (AUTO_WD_ENABLED ? "AKTIF" : "MATI"));
console.log("💸 Penarikan Tanpa Potongan Admin");
console.log("💸 Validasi Kelipatan 1000 (D1 - D100)");
console.log(`🤖 AUTO-GENERATE GMAIL: ${AUTO_GENERATE_ENABLED ? 'AKTIF' : 'MATI (Manual Stock Only)'}`);
console.log("📥 Manual Add Gmail Active (Max 100, Hanya Input Email)");
console.log(`🗑️ Auto-Delete Manual Stock (${STOCK_TIME_MINUTES} Mins) Active`);
console.log("🔌 Bot ON/OFF Control: Admin Panel");
console.log("🕌 Notif Adzan Otomatis Aktif (1 sistem, dengan banner) [v2.9]");
console.log("⏰ Auto-Cancel Task (60 menit, RETURN TO STOCK) Active");
console.log("✅ Tap-to-Copy (HTML <code>) Active");
console.log("✅ Remaining Timer Display Active");
console.log(`⏰ Custom Stock Time: ${STOCK_TIME_MINUTES} menit (Warning ≤${STOCK_WARNING_MINUTES} menit → "Maaf stok habis")`);
console.log(`🔄 Auto-Jual Pending→Checking: ${AUTO_JUAL_ENABLED ? 'AKTIF' : 'MATI'} (${AUTO_JUAL_MINUTES} menit)`);
console.log("🌐 Admin Panel Button: AKTIF (Admin Only)");
console.log("💬 Live Chat Admin: AKTIF (06:00 - 22:00 WIB)");
console.log("💾 Backup File Naming: bot-gmail-buyer.db (tanpa tanggal)");
console.log(`⏱️ Auto Backup: setiap ${AUTO_BACKUP_MINUTES} menit (min 1 menit, configurable via Admin Panel)`);
console.log(`🖥️ VPS Expiry Countdown: ${VPS_EXPIRY ? 'AKTIF' : 'BELUM DIATUR'}`);
console.log(`🖼️ Multi-Banner System: AKTIF (${Object.keys(BANNER_TYPES).length} jenis banner)`);
console.log(`📢 Force Join Channel: ${FORCE_JOIN_ENABLED ? 'AKTIF' : 'MATI'} (ID: ${CHANNEL_ID || '-'})`);
console.log(`📢 Notif Channel: ${NOTIF_CHANNEL_ENABLED ? 'AKTIF' : 'MATI'} (ID: ${NOTIF_CHANNEL_ID || '-'})`);
// 📦 [ADMIN AKSI v1.1] Self-check: pastikan sub-modul notipgmail versi BARU (ada fungsi JUAL/REJECT)
if (typeof NOTIP_GMAIL_MOD.sendJualChannelNotif !== 'function' || typeof NOTIP_GMAIL_MOD.sendRejectedChannelNotif !== 'function') {
    console.error('⚠️  modules/notipgmail.js VERSI LAMA! Notip channel JUAL/REJECT TIDAK AKAN MUNCUL — upload modules/notipgmail.js terbaru ke folder modules/ lalu restart bot.');
} else {
    console.log('📦 Notip channel JUAL/REJECT (Admin Aksi): siap');
}
console.log(`🤖 Auto Broadcast: ${AUTO_BROADCAST_ENABLED ? 'AKTIF' : 'MATI'} (Interval: ${AUTO_BROADCAST_INTERVAL_MINUTES} menit)`);
console.log("👥 Referral System: User ID format + Click notification + Bonus on Gmail Sold");
console.log("🚀 Blockquote Mode: DIMATIKAN (Semua pesan dikirim dalam teks biasa)");
console.log("⏰ Auto-Refund WD Pending > 5 menit: AKTIF (cek tiap 30 detik)");
console.log("✨ Separator Line Updated: ✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨");
console.log("🔐 Sensor Nomor DANA di Riwayat WD: AKTIF");
console.log("=================================");

// [v2.9] Init scheduler adzan lama dihapus - notif adzan hanya dari
// setInterval(checkAdzanSchedule, 30000) di sistem utama (dengan banner).

// ======================================================
// GRACEFUL SHUTDOWN
// ======================================================

// ---------- FOOTER MODUL GMAIL ----------
bot.action = __gmlOrigAction;
// 🟦 CLOUDFLARE WORKERS: tick terjadwal modul Gmail — proses WD pending
// (auto-refund > 5 menit) + refresh saldo OKEConnect saat DO nyala lagi.
global.__CF_TICK_GMAIL = async () => {
    try { if (typeof global.__cfProcessPendingWdsSync === 'function') global.__cfProcessPendingWdsSync(); } catch (e) {}
    try { if (typeof fetchAndCacheH2HBalance === 'function') await fetchAndCacheH2HBalance(); } catch (e) {}
};

global.gmailGracefulShutdown = () => { try { db.pragma("wal_checkpoint(FULL)"); db.close(); } catch (e) {} };
};
