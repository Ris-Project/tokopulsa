// ==========================================================
// ⚡ MODUL PPOB (ASLI: OKECONNECT H2H) — modules/ppob.js
// ==========================================================
// [REFACTOR v4 — MODULAR] Diekstrak VERBATIM dari app.js (baris 6890–10984).
// - TIDAK ada satu baris logika pun yang diubah — body di bawah adalah
//   salinan byte-per-byte dari IIFE asli di app.js lama.
// - Semua dependensi lintas-scope di-inject lewat objek CTX dari app.js
//   (pola yang sama dengan modules/tombol.js & modules/banner.js).
// - Urutan load tetap sama seperti app.js asli: vpn -> ppob -> gmail -> otp.
// 🟩 [v9.85 FIX-BULKADD-HELP]: dulu showBulkAddHelp adalah implicit global yang
//   tidak pernah dideklarasikan -> handler "adm:bulkadd_help" ReferenceError
//   (warisan app.js asli). Kini halaman bantuan bulk-add sudah diimplementasi
//   + tombol "📖 Bantuan Format" ditambahkan di layar Bulk Add (kategori & input
//   teks) sehingga handler ini benar-benar bisa diakses admin.
// ==========================================================

module.exports = function initPpobModule(CTX) {
    // ------------------------------------------------------
    // DEPENDENSI DARI app.js (di-inject lewat CTX)
    // ------------------------------------------------------
    const {
        // CJS BRIDGE
        __dirname, require,

        // HELPER BANNER (modules/banner.js)
        __BANNER_MOD,

        // HELPER TOMBOL (modules/tombol.js)
        __TOMBOL_MOD, DBTN, PBTN, SBTN,
        wrapBQ,

        // INSTANCE & STATE
        adminIds, bot, casakuWebhookHandlers, earlyGates,

        // KONFIGURASI (seting.json)
        CASAKU_LICENSE_KEY, CASAKU_QRIS_ID, DEFAULT_BOT_VERSION, OKEC_H2H_URL,
        OKEC_MEMBER_ID, OKEC_PASSWORD, OKEC_PIN,
        // 🟩 MERGE-3BOT: kredensial APIQris fallback topup PPOB (dari seting-ppob.js)
        APIQRIS_API_KEY, APIQRIS_PRIVATE_KEY, APIQRIS_MERCHANT_CODE,

        // LIBRARY (require top-level)
        axios, fs, https, path,
        sqlite3, winston,

        // UTIL BERSAMA
        __healSqliteFileSync,

    } = CTX;
// [SPLIT v4.0] 📢 SUB-MODUL NOTIP PPOB -> modules/notipppob.js
// Dipisah VERBATIM dari ppob.js. Dependensi di-inject lewat objek D.
const NOTIP_PPOB_MOD = require('./notipppob')({ bot, adminIds, PBTN, wrapBQ, escapeHtml, formatRupiah, maskSensitiveData, maskTokenPLN, formatDateTimeWIB, dbGet });
// [REFACTOR v3.1] Helper tombol & banner kini berasal dari module terpisah.
// Nama-nama lama tetap dipakai di seluruh modul ini lewat alias berikut:
const safeEdit = __TOMBOL_MOD.safeEditPpob;                       // varian PPOB (edit->caption->banner->reply)
const ctxReplyWithBanner = __TOMBOL_MOD.ppobCtxReplyWithBanner;

// ==========================================================
// 🟩 [v9.80] REPLY KEYBOARD PPOB — INFRASTRUKTUR TOMBOL KEYBOARD
// ==========================================================
// Semua tombol MENU bot PPOB kini REPLY KEYBOARD berwarna (keyboard nempel
// di bawah layar HP — persis seperti bot Gmail dgn style hijau/biru/merah),
// bukan lagi inline keyboard. Klik tombol reply keyboard = kirim TEKS →
// router v9.80 di bot.on('text') memetakan teks itu ke aksi yang sama
// dengan callback inline lama. Layar dgn banyak tombol (menu utama, daftar
// operator 78+, daftar produk, panel admin 2 halaman) dibagi per halaman
// lewat tombol "➡️ Next" (req-owner: "kebanyakan tombol pake nex saja").
// Tombol dalam PESAN transaksional (QRIS, konfirmasi cek, struk, banner)
// TETAP inline — mereka aksi spesifik milik pesan tsb.
// ==========================================================
const rkSess = new Map(); // userId -> { screen, page, ...data layar } (cache L1)
// 🟩 [v9.81 FIX-NEXT-GAK-PINDAH #2] state layar RK DIPERSIST ke DB (bot_settings,
//   key "rk80_<userId>"). Dulu hanya Map di memori — begitu DO restart/evict
//   (deploy, isolate tidur) state hilang → Next/Prev di layar daftar operator,
//   daftar produk & panel admin jatuh ke menu utama / diam sama sekali.
//   Tulis DB hanya saat state BENAR-BENAR berubah (signature tanpa ts) agar
//   tidak menimbulkan churn sinkronisasi database.
const RK_DB_PREFIX = 'rk80_';
const rkPersistSig = new Map(); // userId -> signature state terakhir yang dipersist
function rkSet(userId, data) {
    try {
        const merged = { ...(rkSess.get(userId) || {}), ...data, ts: Date.now() };
        rkSess.set(userId, merged);
        const __sig = JSON.stringify({ ...merged, ts: 0 });
        if (rkPersistSig.get(userId) === __sig) return; // tidak berubah → skip tulis DB
        rkPersistSig.set(userId, __sig);
        Promise.resolve().then(() => dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type, updated_at) VALUES (?, ?, 'json', CURRENT_TIMESTAMP)`, [RK_DB_PREFIX + userId, JSON.stringify(merged)])).catch(() => {});
    } catch (e) {}
}
function rkGet(userId) { try { return rkSess.get(userId) || null; } catch (e) { return null; } }
// async getter: cache memori dulu → fallback baca DB (state selamat dari restart).
// State lebih tua 6 jam dianggap basi (anti state lama menyandera tombol Next).
async function rkGetState(userId) {
    try {
        const mem = rkSess.get(userId);
        if (mem && mem.screen) return mem;
        const row = await dbGet(`SELECT value FROM bot_settings WHERE key = ?`, [RK_DB_PREFIX + userId]);
        if (row && row.value) {
            const j = JSON.parse(row.value);
            if (j && j.screen && (Date.now() - (Number(j.ts) || 0) < 6 * 60 * 60 * 1000)) { rkSess.set(userId, j); return j; }
        }
    } catch (e) {}
    return null;
}
function rkClear(userId) {
    try { rkSess.delete(userId); } catch (e) {}
    try { rkPersistSig.delete(userId); } catch (e) {}
    Promise.resolve().then(() => dbRun(`DELETE FROM bot_settings WHERE key = ?`, [RK_DB_PREFIX + userId])).catch(() => {});
}
// Pabrik tombol reply keyboard berwarna (style = primary biru / success hijau / danger merah)
function RK(text, style) { return { text: String(text), style: style || 'primary' }; }
// Markup reply keyboard standar (nempel permanen di bawah layar, tombol ramping)
function rkMarkup(rows) { return { keyboard: rows, resize_keyboard: true, is_persistent: true }; }
// Kirim layar RK: pesan baru (banner foto bila aktif) + reply keyboard.
// Memakai ctxReplyWithBanner -> pesan menu sebelumnya otomatis dihapus (anti numpuk).
async function rkSend(ctx, text, rows, extra = {}) {
    return await ctxReplyWithBanner(ctx, text, { reply_markup: rkMarkup(rows), ...extra });
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-11): 40 OPERATOR GAME DIHAPUS PERMANEN dari BOT & WEB
// 🟩 REQ-OWNER (2026-12-11 rev.6): TOL MANDIRI + operator generik "+MASA AKTIF"
//   DIHAPUS PERMANEN dari BOT & WEB. CATATAN PENTING: yang dihapus CUMA
//   operator GENERIK "+MASA AKTIF" (tile dgn ikon biru generik) — operator
//   PER-OPERATOR (+MASA AKTIF XL/TRI/AXIS/INDOSAT) TETAP ADA, dipulihkan lewat
//   migrasi restore di bawah (REQ-OWNER: "yang di hapus bukan 5-5 nya").
// ==========================================================
// Seluruh operator dalam daftar blokir ini (beserta SELURUH produknya) dihapus
// tiap boot (idempoten, murah) — pola sama dgn cleanup FLAZZ BCA di bawah.
// Sinkronisasi produk provider (manual maupun otomatis) diblokir menambahkan
// operator/produk ini kembali (filter HAPUS_OP_HIT di syncProdukDariProvider).
// Toko web menyaring katalognya sendiri di webkuota.js (jalur normal + fallback).
const HAPUS_OPERATOR_BLOKIR = [
    'ARENA BREAKOUT', 'ARENA OF VALOR', 'BELANGGANAN VCR VIDIO', 'BERLANGGANAN VCR VIDIO',
    'BERLANGGANAN GENFLIX', 'BERLANGGANAN VCR WETV', 'BERLANGGANAN VCR WIFI ID', 'BLOOD STRIKE',
    'CEK PRODUK DIGITAL H2H', 'DELTA FORCE', 'DIAMOND SPEED DRIFTER', 'DOKU',
    'FC MOBILE', 'FREE FIRE MEMBERSHIP', 'GAME MOBILE PUBG', 'GAME MOBILE PUBG GLOBAL',
    'GAME VCR GARENA', 'GAME VCR GEMSCHOOL', 'GAME VCR POINT BLANK', 'GAME VCR PUBG',
    'GAME VCR RAZER GOLD', 'GAME VCR ROBLOX', 'GAME VCR STEAM', 'GAME VCR UNIPIN',
    'GOOGLE PLAY ID', 'HONOR OF KINGS', 'INDRIVER', 'LIFE AFTER CREDIT',
    'LOKAPALA', 'MAGIC CHESS GO GO', 'MAXIM DRIVER', 'PAKET TELKOMSEL OMNI',
    'PEMBELIAN EDC MINI ATM', 'POINT BLANK ZEPETTO', 'PUBG NEW STATE', 'SHOPEE DRIVER',
    'TELKOMSEL COMBO SAKTI OMNI', 'TOP UP MAXIM CUSTOMER', 'VOUCHER BELANJA INDOMARET',
    'WEREWOLF', 'ZEPETO',
    'TOL MANDIRI',
    '+MASA AKTIF',
];
const __normOpBlokir = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
const HAPUS_OPERATOR_SET = new Set(HAPUS_OPERATOR_BLOKIR.map(__normOpBlokir));
// Cek nama operator dgn normalisasi mirip merge anti-operator-kembar sync v9.47
// ("TOP UP SALDO X" / "TPG X" dianggap sama dgn "X") supaya varian penamaan dari
// provider tidak bisa lolos dan menciptakan operator baru yang serupa.
function HAPUS_OP_HIT(name) {
    const n = __normOpBlokir(name);
    if (!n) return false;
    if (HAPUS_OPERATOR_SET.has(n)) return true;
    const m = n.replace(/^TOP UP SALDO\s+/g, '').replace(/^TPG\s+/g, '').trim();
    return m !== n && HAPUS_OPERATOR_SET.has(m);
}

// [SPLIT v4.0] 🧭 SUB-MODUL MENU PPOB -> modules/menuppob.js
// Dipisah VERBATIM dari ppob.js. Dependensi di-inject lewat objek D.
// 🟩 [v9.82] UPTIME BOT — info uptime utk menu utama & panel admin.
//   Sumber: modules/uptimebot.js (checkpoint DB + uptime.json GitHub —
//   total uptime TIDAK reset saat bot restart). Fallback aman bila modul
//   uptime tidak termuat (menampilkan sesi ini saja).
function getUptimeInfo() {
    try {
        if (typeof globalThis.__UPTIME_STATUS === 'function') return globalThis.__UPTIME_STATUS();
    } catch (e) {}
    const __upSec = Math.max(0, Math.floor((Date.now() - (globalThis.__UPTIME_STATE ? globalThis.__UPTIME_STATE.bootTs : Date.now())) / 1000));
    return { total_seconds: __upSec, total_human: 'baru saja', session_seconds: __upSec, session_human: 'baru saja', since_iso: new Date().toISOString(), persisted: 'belum siap' };
}
const MENU_PPOB_MOD = require('./menuppob')({ PBTN, SBTN, DBTN, RK, rkSend, rkSet, safeEdit, ctxReplyWithBanner, dbGet, escapeHtml, formatRupiah, getBotVersion, adminIds, getVpsCountdown, getGlobalPromoLabel, getUptimeInfo });
const telegramSendMessageWithBanner = __TOMBOL_MOD.ppobTelegramSendMessageWithBanner;
const loadBannerCache = __BANNER_MOD.ppobLoadBannerCache;
const saveBanner = __BANNER_MOD.ppobSaveBanner;
const removeBanner = __BANNER_MOD.ppobRemoveBanner;
// (PBTN/DBTN/SBTN/wrapBQ otomatis dari destructure module tombol di app.js)
// ==========================================================
// BOT TELEGRAM - SISTEM PEMBELIAN DIGITAL (OKECONNECT H2H)
// Versi: Smart-Await + Blockquote + Referral + Live Chat
// + Must Join Channel + Notip Channel
// + WAL Mode + Flag-Based Cleanup
// + Safe Restore (Process Restart Approach)
// + All Buttons styled: primary (biru) / danger (merah) / success (hijau)
// + BULK ADD PRODUCTS (Up to 1000+) + Category Pre-Selection
// + FIX v2: parseResponse prioritaskan PREFIX S/P/R + SN sebagai indikator SUCCESS kuat
// + FIX v2: Word boundary \b untuk keyword (anti false-positive)
// + FIX v2: No PENDING in user flow (polling 60s until final)
// + FIX v2: Hide saldo H2H + Hide SN for kuota/pulsa/masaaktif
// + FIX v2: Strict validation per kategori + operator prefix
// + FIX v3: Deteksi UNREG failure pada pembelian kuota
// + CEK SALDO H2H OTOMATIS DI SETIAP TRANSAKSI
// + SALDO H2H TAMPIL DI MENU UTAMA (KHUSUS ADMIN)
// + AUTO-DELETE MESSAGES (MAP-BASED) - ANTI NUMPUK
// + NOTIP CHANNEL PEMBELIAN & TOPUP (dengan Role Info)
// + LIST TRANSAKSI GLOBAL & LIST TOPUP GLOBAL DI ADMIN
// + BOT VERSION MAP-BASED (Tampil di bawah menu utama)
// + FIX v4: parseResponse regex lebih fleksibel (S1. / S20: / S1, dst)
// + FIX v4: checkStatus kirim product & dest asli (bukan kosong)
// + FIX v4: Konfirmasi 2x saat initial FAILED (anti false-failed)
// + FIX v4: Hapus "produk tidak tersedia" dari keyword false-positive
// + FIX v4: Tambah keyword sukses: done, terkirim, processed, settlement, capture, paid
// + FIX v6: Anti Double-Refund Saldo (Flag saldo_refunded di tabel transactions)
// + NON-BLOCKING TRANSACTION: Transaksi berjalan di background, user tetap bisa pakai bot
// + RESELLER SYSTEM: Auto promote, discount, auto-extend/downgrade, manual add/revoke
// + UPDATE: Tampil Role Admin di menu utama & Transaksi tanpa banner
// + BLOCK USER SYSTEM: Blokir user ID agar tidak bisa menggunakan bot lagi
// + ON/OFF METODE TOPUP: QRIS Otomatis bisa di-toggle via admin
// + AUTO-DELETE PESAN DIPROSES (Anti Numpuk)
// + NOTIP CHANNEL: Semua Pembelian & TopUp ke Channel (dengan Role + Masking)
// + VPS EXPIRED COUNTDOWN: Set tanggal expired VPS & notif otomatis
// + REF TOPUP PENDEK: Ref topup QRIS otomatis jadi DOR-XXXXXX (6 karakter, bukan UUID panjang Casaku)
// + CETAK STRUK: Tombol "Cetak Struk" di Notip Channel & Notif Admin (versi publik masked + versi admin lengkap)
// + SET PROMO HARGA GLOBAL: potongan nominal/persen untuk SEMUA pembelian (Panel Admin > Set Promo Harga)
// ==========================================================

process.env.UV_THREADPOOL_SIZE = 50;


// ==========================================================
// HELPER: TOMBOL DENGAN STYLE
// ==========================================================
// [REFACTOR v3.1] PBTN / DBTN / SBTN dipindah ke modules/tombol.js
// (otomatis tersedia di scope ini lewat destructure module di app.js).

// ==========================================================
// DATABASE SQLITE
// ==========================================================
const DATA_DIR = path.join(__dirname, 'data-db');
const DB_FILE = path.join(DATA_DIR, 'database.db');
const BACKUP_DIR = path.join(__dirname, 'data-db-backup');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

let db;

function openDatabase() {
    return new Promise((resolve, reject) => {
        __healSqliteFileSync('PPOB (data-db/database.db)', DB_FILE);
        db = new sqlite3.Database(DB_FILE, err => {
            if (err) return reject(err);
            console.log(`✅ Database aktif: ${DB_FILE}`);
            resolve();
        });
    });
}

function closeDatabase() {
    return new Promise((resolve) => {
        if (!db) return resolve();
        let resolved = false;
        const timeout = setTimeout(() => {
            if (!resolved) {
                resolved = true;
                console.warn('⚠️ closeDatabase timeout (5s), forcing close...');
                try { db.close(() => {}); } catch (e) {}
                db = null;
                resolve();
            }
        }, 5000);
        try {
            db.close(err => {
                if (resolved) return;
                resolved = true;
                clearTimeout(timeout);
                if (err) console.warn('⚠️ closeDatabase error:', err.message);
                db = null;
                resolve();
            });
        } catch (e) {
            if (!resolved) {
                resolved = true;
                clearTimeout(timeout);
                db = null;
                resolve();
            }
        }
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        if (!db) return reject(new Error('Database belum dibuka'));
        db.run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        if (!db) return reject(new Error('Database belum dibuka'));
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        if (!db) return reject(new Error('Database belum dibuka'));
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

// [FIX v3.1.1] BANNER PPOB: sambungkan koneksi DB PPOB (data-db/database.db)
// ke module banner. Tabel bot_settings TIDAK ada di sellvpn.db (DB VPN),
// jadi set/preview/hapus banner PPOB wajib lewat koneksi DB PPOB ini.
__BANNER_MOD.setPpobDb(dbGet, dbRun);

async function setupPragmas() {
    try {
        await dbRun(`PRAGMA journal_mode = WAL;`).catch(() => {});
        await dbRun(`PRAGMA synchronous = NORMAL;`).catch(() => {});
        await dbRun(`PRAGMA wal_autocheckpoint = 1000;`).catch(() => {});
        // 🟩 MERGE-3BOT FIX-BULKADD: foreign_keys TIDAK diaktifkan (dipaksa OFF).
        //   Di Cloudflare Workers, database PPOB ber-namespace: semua tabel di-
        //   prefix "ppob_" oleh shim, tetapi FOREIGN KEY di schema products
        //   menunjuk nama asli "operators" yang tidak ada di namespace ->
        //   dengan FK ON, SEMUA INSERT products gagal
        //   "no such table: main.operators" (gejala: Bulk Add gagal 100%).
        //   Referential integrity dijaga oleh kode (operator selalu dicari/
        //   dibuat dulu sebelum produk disisipkan), jadi FK OFF aman.
        await dbRun(`PRAGMA foreign_keys = OFF;`).catch(() => {});
        await dbRun(`PRAGMA wal_checkpoint(TRUNCATE);`).catch(() => {});
        console.log('✅ PRAGMA settings applied (WAL mode + auto checkpoint).');
    } catch (e) {
        console.warn('⚠️ PRAGMA setup error:', e.message);
    }
}

// ==========================================================
// 🟩 MERGE-3BOT FIX-BULKADD-2: HEAL SKEMA PRODUCTS WARISAN (sekali jalan)
// ----------------------------------------------------------
// DB PPOB di Workers ber-namespace: tabel tersimpan bernama ppob_products,
// dst. Database warisan deploy PERTAMA dibuat oleh shim lama yang belum
// me-rewrite klausa FOREIGN KEY, sehingga skema tersimpan products masih
// menunjuk REFERENCES operators(id) TANPA prefix. Di backend SQLite yang
// meng-enforce FK, SEMUA INSERT products gagal:
//     "no such table: main.operators"
// (gejala laporan owner: Bulk Add produk gagal 100%, e.g. "Gagal: 211").
// Solusi: SEKALI saja (penanda 'ppob_products_fk_heal' di bot_settings),
// tabel products di-rebuild TANPA FOREIGN KEY — data disalin bolak-balik
// agar tidak ada produk yang hilang. Integritas operator_id tetap dijaga
// kode (operator selalu dicari/dibuat dulu sebelum produk disisipkan).
// Urutan langkah anti-crash: kalau boot lama mati di tengah heal, boot
// berikutnya lanjut dari tabel products_nofk (copy toleran).
// ==========================================================
async function __healProductsLegacyFk() {
    let mark = null;
    try { mark = await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('ppob_products_fk_heal', '1')`); }
    catch (eMark) { return; } // bot_settings belum siap — dicoba lagi boot berikutnya
    if (!mark || !mark.changes) return; // sudah pernah heal → skip
    try {
        await dbRun(`DROP TABLE IF EXISTS products_nofk`);
        await dbRun(`CREATE TABLE IF NOT EXISTS products_nofk (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, cost INTEGER NOT NULL, description TEXT, category TEXT NOT NULL, is_hidden INTEGER DEFAULT 0)`);
        let hadData = false;
        try {
            await dbRun(`INSERT INTO products_nofk (id, operator_id, code, name, cost, description, category, is_hidden) SELECT id, operator_id, code, name, cost, description, category, is_hidden FROM products`);
            hadData = true;
        } catch (eCopy) { /* products hilang karena heal crash di boot lama — lanjut rebuild */ }
        await dbRun(`DROP TABLE IF EXISTS products`);
        await dbRun(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, cost INTEGER NOT NULL, description TEXT, category TEXT NOT NULL, is_hidden INTEGER DEFAULT 0)`);
        if (hadData) await dbRun(`INSERT OR IGNORE INTO products (id, operator_id, code, name, cost, description, category, is_hidden) SELECT id, operator_id, code, name, cost, description, category, is_hidden FROM products_nofk`);
        await dbRun(`DROP TABLE IF EXISTS products_nofk`);
        console.log('✅ [FIX-BULKADD] Tabel products di-rebuild tanpa FOREIGN KEY lama — Bulk Add siap jalan.');
    } catch (eHeal) {
        console.warn('⚠️ [FIX-BULKADD] Heal skema products gagal (dilewati, Bulk Add tetap dicoba):', (eHeal && eHeal.message) || eHeal);
    }
}

// ==========================================================
// INIT DATABASE
// ==========================================================
async function initDatabase() {
    await setupPragmas();

    await dbRun(`CREATE TABLE IF NOT EXISTS users (user_id INTEGER PRIMARY KEY, username TEXT DEFAULT '', first_name TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS transactions (ref_id TEXT PRIMARY KEY, user_id INTEGER, produk TEXT, nomor TEXT, harga_modal INTEGER DEFAULT 0, harga_jual INTEGER DEFAULT 0, untung INTEGER DEFAULT 0, status TEXT DEFAULT 'PENDING', sn TEXT DEFAULT '', message TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS markup_settings (target TEXT PRIMARY KEY, nominal INTEGER DEFAULT 0, persen REAL DEFAULT 0)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS operators (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, operator_id INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, cost INTEGER NOT NULL, description TEXT, category TEXT NOT NULL, is_hidden INTEGER DEFAULT 0, FOREIGN KEY (operator_id) REFERENCES operators(id))`);
    await dbRun(`CREATE TABLE IF NOT EXISTS pending_deposits (unique_code TEXT PRIMARY KEY, user_id INTEGER, username TEXT, amount INTEGER, original_amount INTEGER, fee INTEGER, timestamp INTEGER, expires_at INTEGER, status TEXT, qr_message_id INTEGER)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT, type TEXT DEFAULT 'text', file_id TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    await dbRun(`CREATE TABLE IF NOT EXISTS referral_earnings (id INTEGER PRIMARY KEY AUTOINCREMENT, referrer_id INTEGER NOT NULL, referred_id INTEGER NOT NULL, transaction_ref TEXT, bonus INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    // 🟩 FIX v9.61 BONUS DOBEL: transaction_ref dibuat UNIK — satu transaksi
    //   sukses hanya pernah memberi 1 bonus referral, walau handler sukses
    //   terpanggil 2x (race tick/manual/cron). DB lama: duplikat dibersihkan
    //   dulu (sisakan entri pertama), baru index unik dipasang.
    try {
        await dbRun(`DELETE FROM referral_earnings WHERE id NOT IN (SELECT MIN(id) FROM referral_earnings GROUP BY transaction_ref)`);
        await dbRun(`CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_earnings_ref ON referral_earnings(transaction_ref)`);
    } catch (eRefIdx) { console.warn('⚠️ [INIT] index unik referral:', eRefIdx.message); }

    // 🟩 REQ-OWNER (2026-12-05 v9.59): FITUR TANDA GANGGUAN PRODUK DIHAPUS TOTAL.
    //   Semua produk kini SELALU tampil NORMAL — tidak ada lagi tanda ⚠️/badge
    //   "GANGGUAN" di daftar produk bot maupun toko web. Tabel product_gangguan
    //   (sumber tanda otomatis v9.44) DIBUANG sekali jalan: tanda lama yang
    //   sudah tersimpan di DB live langsung hilang semua setelah deploy.
    try {
        await dbRun(`DROP TABLE IF EXISTS product_gangguan`);
        try { await dbRun(`UPDATE products SET is_gangguan = 0`); } catch (eLg) { /* kolom warisan tak ada (DB baru) — aman */ }
        await dbRun(`INSERT INTO bot_settings (key, value) VALUES ('tanda_gangguan_dihapus_v959', '1')
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`).catch(() => {});
        console.log('✅ [INIT] Tanda gangguan produk DIHAPUS — semua produk normal (v9.59).');
    } catch (eGgDrop) { console.warn('⚠️ [INIT] buang tanda gangguan:', eGgDrop.message); }

    // 🟩 MERGE-3BOT FIX-BULKADD-2: sembuhkan skema products warisan (sekali jalan)
    await __healProductsLegacyFk();

    const userCols = await dbAll(`PRAGMA table_info(users)`);
    if (!userCols.some(c => c.name === 'saldo')) await dbRun(`ALTER TABLE users ADD COLUMN saldo INTEGER DEFAULT 0`);
    if (!userCols.some(c => c.name === 'referred_by')) await dbRun(`ALTER TABLE users ADD COLUMN referred_by INTEGER DEFAULT NULL`);
    if (!userCols.some(c => c.name === 'referral_code')) await dbRun(`ALTER TABLE users ADD COLUMN referral_code TEXT DEFAULT ''`);
    
    if (!userCols.some(c => c.name === 'role')) await dbRun(`ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'member'`);
    if (!userCols.some(c => c.name === 'reseller_until')) await dbRun(`ALTER TABLE users ADD COLUMN reseller_until INTEGER DEFAULT NULL`);
    if (!userCols.some(c => c.name === 'reseller_trx_count')) await dbRun(`ALTER TABLE users ADD COLUMN reseller_trx_count INTEGER DEFAULT 0`);
    if (!userCols.some(c => c.name === 'reseller_started_at')) await dbRun(`ALTER TABLE users ADD COLUMN reseller_started_at INTEGER DEFAULT NULL`);

    if (!userCols.some(c => c.name === 'is_blocked')) await dbRun(`ALTER TABLE users ADD COLUMN is_blocked INTEGER DEFAULT 0`);
    if (!userCols.some(c => c.name === 'blocked_reason')) await dbRun(`ALTER TABLE users ADD COLUMN blocked_reason TEXT DEFAULT ''`);
    if (!userCols.some(c => c.name === 'blocked_at')) await dbRun(`ALTER TABLE users ADD COLUMN blocked_at TEXT DEFAULT NULL`);

    const trxCols = await dbAll(`PRAGMA table_info(transactions)`);
    if (!trxCols.some(c => c.name === 'saldo_refunded')) {
        await dbRun(`ALTER TABLE transactions ADD COLUMN saldo_refunded INTEGER DEFAULT 0`);
        console.log('✅ [INIT] Kolom saldo_refunded ditambahkan ke tabel transactions');
    }

    // === REF TOPUP PENDEK: kolom short_ref di pending_deposits ===
    const depCols = await dbAll(`PRAGMA table_info(pending_deposits)`);
    if (!depCols.some(c => c.name === 'short_ref')) {
        await dbRun(`ALTER TABLE pending_deposits ADD COLUMN short_ref TEXT DEFAULT ''`);
        console.log('✅ [INIT] Kolom short_ref ditambahkan ke tabel pending_deposits (Ref Pendek DOR-XXXXXX)');
    }

    // 🟩 MERGE-3BOT: kolom gateway ('casaku' | 'apiqris') — topup PPOB kini
    //   mendukung 2 gateway (Casaku kalau diisi, fallback APIQris). Kolom ini
    //   menyimpan gateway per tagihan agar polling status membaca gateway benar.
    if (!depCols.some(c => c.name === 'gateway')) {
        await dbRun(`ALTER TABLE pending_deposits ADD COLUMN gateway TEXT DEFAULT ''`);
        console.log('✅ [INIT] Kolom gateway ditambahkan ke tabel pending_deposits (Casaku/APIQris)');
    }

    const globalMarkup = await dbGet(`SELECT * FROM markup_settings WHERE target = 'global'`);
    if (!globalMarkup) await dbRun(`INSERT INTO markup_settings (target, nominal, persen) VALUES ('global', 0, 0)`);

    const bannerExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'banner'`);
    if (!bannerExists) await dbRun(`INSERT INTO bot_settings (key, value, type, file_id) VALUES ('banner', '', 'text', NULL)`);

    const topupExpiredExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'topup_expired'`);
    if (!topupExpiredExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('topup_expired', '15', 'int')`);

    const autoBackupExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'auto_backup'`);
    if (!autoBackupExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('auto_backup', ?, 'json')`, [JSON.stringify({ enabled: false, intervalMinutes: 60, lastBackup: 0 })]);

    const referralBonusExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'referral_bonus'`);
    if (!referralBonusExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('referral_bonus', '100', 'int')`);

    const chatScheduleExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'chat_schedule'`);
    if (!chatScheduleExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('chat_schedule', ?, 'json')`, [JSON.stringify({ enabled: false, start: '08:00', end: '22:00' })]);

    const mustJoinExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'must_join_channel'`);
    if (!mustJoinExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('must_join_channel', '', 'text')`);

    const notipChannelExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'notip_channel'`);
    if (!notipChannelExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('notip_channel', '', 'text')`);

    const qrisOtoExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'qris_otomatis_enabled'`);
    if (!qrisOtoExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('qris_otomatis_enabled', '1', 'int')`);

    // === SET PROMO HARGA GLOBAL ===
    const globalPromoExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'global_promo'`);
    if (!globalPromoExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('global_promo', ?, 'json')`, [JSON.stringify({ enabled: false, type: 'nominal', value: 0 })]);

    // === VPS EXPIRED SETTING ===
    const vpsExpiredExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'vps_expired_date'`);
    if (!vpsExpiredExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('vps_expired_date', '', 'text')`);

    const vpsNotifExists = await dbGet(`SELECT key FROM bot_settings WHERE key = 'vps_notif_sent'`);
    if (!vpsNotifExists) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('vps_notif_sent', '{}', 'json')`);

    const cleanupFlag = await dbGet(`SELECT key FROM bot_settings WHERE key = 'default_products_cleanup'`);
    if (!cleanupFlag) {
        await dbRun(`UPDATE products SET is_hidden = 1 WHERE code LIKE 'TEL%' OR code LIKE 'TKS%' OR code LIKE 'TSN%' OR code LIKE 'XL5' OR code LIKE 'AX5' OR code LIKE 'IMD5' OR code LIKE 'MAXL1'`);
        await dbRun(`DELETE FROM operators WHERE UPPER(name) LIKE '%TELKOMSEL%' OR UPPER(name) LIKE '%TELKOM%' OR UPPER(name) LIKE '%TSN%'`);
        await dbRun(`DELETE FROM operators WHERE (UPPER(name) LIKE '%INDOSAT%' OR UPPER(name) LIKE '%IMD%' OR UPPER(name) LIKE '%IM3%' OR UPPER(name) LIKE '%ISAT%') AND category = 'masaaktif'`);
        await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('default_products_cleanup', '1', 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=CURRENT_TIMESTAMP`);
    }

    const gameCleanupFlag = await dbGet(`SELECT key FROM bot_settings WHERE key = 'game_operators_cleanup'`);
    if (!gameCleanupFlag) {
        const gameOpsToDelete = ['FREE FIRE', 'PUBG MOBILE', 'MOBILE LEGENDS'];
        for (const opName of gameOpsToDelete) {
            const ops = await dbAll(`SELECT id, name FROM operators WHERE UPPER(name) = ? AND category = 'game'`, [opName.toUpperCase()]);
            for (const op of ops) {
                await dbRun(`DELETE FROM products WHERE operator_id = ?`, [op.id]);
                await dbRun(`DELETE FROM operators WHERE id = ?`, [op.id]);
            }
        }
        await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('game_operators_cleanup', '1', 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=CURRENT_TIMESTAMP`);
    }

    const opCleanupFlag = await dbGet(`SELECT key FROM bot_settings WHERE key = 'operator_cleanup_v3'`);
    if (!opCleanupFlag) {
        const safeDeleteOperator = async (opName, category) => {
            const ops = await dbAll(`SELECT id FROM operators WHERE UPPER(name) = UPPER(?) AND category = ?`, [opName, category]);
            for (const op of ops) {
                await dbRun(`DELETE FROM products WHERE operator_id = ?`, [op.id]);
                await dbRun(`DELETE FROM operators WHERE id = ?`, [op.id]);
            }
        };
        await safeDeleteOperator('BYU', 'pulsa');
        await safeDeleteOperator('BYU', 'kuota');
        await safeDeleteOperator('UMUM', 'pulsa');
        await safeDeleteOperator('UMUM', 'kuota');
        await safeDeleteOperator('UMUM', 'masaaktif');
        await safeDeleteOperator('UMUM', 'pln');
        await safeDeleteOperator('UMUM', 'game');
        await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('operator_cleanup_v3', '1', 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=CURRENT_TIMESTAMP`);
    }

    const triMergeFlag = await dbGet(`SELECT key FROM bot_settings WHERE key = 'operator_cleanup_three_to_tri'`);
    if (!triMergeFlag) {
        const categories = ['kuota', 'pulsa', 'masaaktif', 'pln', 'game'];
        for (const cat of categories) {
            const threeOps = await dbAll(`SELECT id FROM operators WHERE UPPER(name) = 'THREE' AND category = ?`, [cat]);
            for (const threeOp of threeOps) {
                let triOp = await dbGet(`SELECT id FROM operators WHERE UPPER(name) = 'TRI' AND category = ?`, [cat]);
                if (!triOp) {
                    const result = await dbRun(`INSERT INTO operators (name, category) VALUES (?, ?)`, ['TRI', cat]);
                    triOp = { id: result.lastID };
                }
                await dbRun(`UPDATE products SET operator_id = ? WHERE operator_id = ?`, [triOp.id, threeOp.id]);
                await dbRun(`DELETE FROM operators WHERE id = ?`, [threeOp.id]);
            }
        }
        await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('operator_cleanup_three_to_tri', '1', 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=CURRENT_TIMESTAMP`);
    }

    /* 🟩 REQ-OWNER (2026-12-05 v10): FLAZZ BCA DIHAPUS dari BOT PPOB — sama
       seperti yang sudah dilakukan di toko web (webkuota.js). Sapu bersih
       BERJALAN TIAP BOOT (murah & idempoten): semua operator yang namanya
       mengandung FLAZZ dihapus BESERTA seluruh produknya, jadi menu
       TopUp E-Wallet di bot tidak menampilkan FLAZZ BCA lagi. Sinkronisasi
       harga provider diblokir menambahkannya kembali (filter FLAZZ di
       syncProdukDariProvider) — kebal sync manual maupun otomatis. */
    try {
        const __flOps = await dbAll(`SELECT id, name FROM operators WHERE UPPER(name) LIKE '%FLAZZ%'`);
        let __flProd = 0;
        for (const fop of __flOps) {
            const rDel = await dbRun(`DELETE FROM products WHERE operator_id = ?`, [fop.id]);
            __flProd += (rDel && rDel.changes) || 0;
            await dbRun(`DELETE FROM operators WHERE id = ?`, [fop.id]);
        }
        const rDelName = await dbRun(`DELETE FROM products WHERE UPPER(name) LIKE '%FLAZZ%'`);
        __flProd += (rDelName && rDelName.changes) || 0;
        if (__flOps.length || __flProd) console.log(`🧹 [CLEANUP] FLAZZ BCA dihapus dari bot: ${__flOps.length} operator, ${__flProd} produk`);
    } catch (eFl) { console.warn('⚠️ [CLEANUP] FLAZZ gagal (dilewati, tidak berbahaya):', (eFl && eFl.message) || eFl); }

    /* 🟩 REQ-OWNER (2026-12-11): 40 OPERATOR GAME DIHAPUS dari BOT & WEB —
       daftar lengkap di HAPUS_OPERATOR_BLOKIR (ARENA BREAKOUT, ARENA OF VALOR,
       BLOOD STRIKE, DELTA FORCE, DOKU, FC MOBILE, seluruh GAME VCR *, GOOGLE
       PLAY ID, HONOR OF KINGS, INDRIVER, WEREWOLF, ZEPETO, dll). Sapu bersih
       BERJALAN TIAP BOOT (murah & idempoten): semua operator di daftar blokir
       dihapus BESERTA seluruh produknya. Sinkronisasi harga provider diblokir
       menambahkannya kembali (filter HAPUS_OP_HIT di syncProdukDariProvider) —
       kebal sync manual maupun otomatis. Toko web juga difilter di webkuota.js. */
    try {
        const __hxOps = await dbAll(`SELECT id, name FROM operators`);
        let __hxDel = 0, __hxProd = 0;
        for (const hop of __hxOps) {
            if (!HAPUS_OP_HIT(hop.name)) continue;
            const rDel = await dbRun(`DELETE FROM products WHERE operator_id = ?`, [hop.id]);
            __hxProd += (rDel && rDel.changes) || 0;
            await dbRun(`DELETE FROM operators WHERE id = ?`, [hop.id]);
            __hxDel++;
        }
        if (__hxDel || __hxProd) console.log(`🧹 [CLEANUP] ${__hxDel} operator game blokir dihapus dari bot (beserta ${__hxProd} produk)`);
    } catch (eHx) { console.warn('⚠️ [CLEANUP] blokir operator game gagal (dilewati, tidak berbahaya):', (eHx && eHx.message) || eHx); }

    /* 🟩 REQ-OWNER (2026-12-11 rev.6): PULIHKANA operator masa aktif PER-
       OPERATOR — dulu rev.5 menghapus SELURUH kategori masaaktif, ternyata
       maksud owner hanya operator GENERIK "+MASA AKTIF" (tile biru generik)
       yang dihapus, bukan 5-5 nya. Keempat operator per-operator beserta
       SELURUH produknya dipulihkan SEKALI di boot ini dari data export DB
       (idempoten, flag 'masaaktif_restore_v2'; sync provider menyusul
       memperbarui harga otomatis). Operator generik "+MASA AKTIF" & TOL
       MANDIRI TETAP dihapus (blocklist di atas, kebal sync). */
    try {
        const __maFlag = await dbGet(`SELECT key FROM bot_settings WHERE key = 'masaaktif_restore_v2'`);
        if (!__maFlag) {
            const __maData = [
                { name: '+MASA AKTIF TRI', products: [
                    ['MSTH1', 'Masa Aktif Kartu Tri + 30 Hari', 14330],
                    ['MSTH2', 'Masa Aktif Kartu Tri + 60 Hari', 11650],
                    ['MSTH3', 'Masa Aktif Kartu Tri + 90 Hari', 32601],
                    ['MSTH4', 'Promo Masa Aktif Kartu Tri + 4 Bulan', 25530],
                    ['MSTH4N', 'Masa Aktif Kartu Tri + 4 Bulan', 25150],
                    ['MSTH5', 'Masa Aktif Kartu Tri + 150 Hari', 29150],
                    ['MSTH6', 'Masa Aktif Kartu Tri + 180 Hari', 56220],
                    ['MSTH7', 'Masa Aktif Kartu Tri + 210 Hari', 38200],
                    ['MSTH8', 'Masa Aktif Kartu Tri + 240 Hari', 40200],
                    ['MSTH9', 'Masa Aktif Kartu Tri + 270 Hari', 42200],
                    ['MSTH10', 'Masa Aktif Kartu Tri + 300 Hari', 45200],
                    ['MSTH11', 'Masa Aktif Kartu Tri + 330 Hari', 49200],
                    ['MSTH360', 'Masa Aktif Kartu Tri + 360 Hari', 104200],
                ] },
                { name: '+MASA AKTIF AXIS', products: [
                    ['MASA30', 'Masa Aktif Axis + 30 Hari', 5000],
                    ['MASA120', 'Masa Aktif Axis + 4 Bulan', 7330],
                ] },
                { name: '+MASA AKTIF XL', products: [
                    ['MAXLA', 'Masa Aktif XL + 30 Hari', 5050],
                ] },
                { name: '+MASA AKTIF INDOSAT', products: [
                    ['IMSA1', 'Masa Aktif Indosat + 30 Hari', 13673],
                    ['IMSA15', 'Masa Aktif Indosat + 15 Hari', 7235],
                    ['IMSA90', 'Masa Aktif Indosat + 90 Hari', 32850],
                    ['IMSA180', 'Masa Aktif Indosat + 180 Hari', 57058],
                    ['IMSA360', 'Masa Aktif Indosat + 360 Hari', 105698],
                ] },
            ];
            let __maOps = 0, __maProds = 0;
            for (const grp of __maData) {
                let opr = await dbGet(`SELECT id FROM operators WHERE UPPER(name) = ? AND category = 'masaaktif'`, [String(grp.name).toUpperCase()]);
                if (!opr) { const r = await dbRun(`INSERT INTO operators (name, category) VALUES (?, 'masaaktif')`, [grp.name]); opr = { id: r.lastID }; __maOps++; }
                for (const pr of grp.products) {
                    await dbRun(`INSERT INTO products (operator_id, code, name, cost, description, category, is_hidden) VALUES (?, ?, ?, ?, ?, 'masaaktif', 0)
                        ON CONFLICT(code) DO UPDATE SET operator_id = excluded.operator_id, name = excluded.name, cost = excluded.cost, category = excluded.category, is_hidden = 0`,
                        [opr.id, pr[0], pr[1], pr[2], pr[1]]);
                    __maProds++;
                }
            }
            await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('masaaktif_restore_v2', '1', 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value='1', updated_at=CURRENT_TIMESTAMP`);
            console.log(`✅ [RESTORE] masa aktif per-operator dipulihkan: ${__maOps} operator baru, ${__maProds} produk (generic \"+MASA AKTIF\" tetap dihapus).`);
        }
    } catch (eMar) { console.warn('⚠️ [RESTORE] masa aktif gagal (dilewati, tidak berbahaya):', (eMar && eMar.message) || eMar); }

    const rMinTopup = await dbGet(`SELECT key FROM bot_settings WHERE key = 'reseller_min_topup'`);
    if (!rMinTopup) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('reseller_min_topup', '60000', 'int')`);
    const rDiscount = await dbGet(`SELECT key FROM bot_settings WHERE key = 'reseller_discount'`);
    if (!rDiscount) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('reseller_discount', '1', 'int')`);
    const rMinTrx = await dbGet(`SELECT key FROM bot_settings WHERE key = 'reseller_min_trx'`);
    if (!rMinTrx) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('reseller_min_trx', '35', 'int')`);
    const rDurDays = await dbGet(`SELECT key FROM bot_settings WHERE key = 'reseller_duration_days'`);
    if (!rDurDays) await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('reseller_duration_days', '60', 'int')`);

    // 🟩 REQ-OWNER (2026-12-05 v9.60): AUTO-SYNC PRODUK DIMATIKAN (default 0).
    //   Owner minta sync produk TIDAK jalan otomatis — cukup manual via tombol
    //   "🔄 Sync Produk Provider" di Panel Admin. Nilai lama '360' di DB juga
    //   dipaksa ke '0' sekali jalan (guard v9.60) supaya deploy tidak membuat
    //   notip "AUTO-SYNC PRODUK GAGAL / Sync sedang berjalan" muncul lagi.
    try { const suSync = await dbGet(`SELECT key FROM bot_settings WHERE key = 'sync_harga_url'`); if (!suSync) await dbRun(`INSERT INTO bot_settings (key, value) VALUES ('sync_harga_url', ?)`, [HARGA_SYNC_DEFAULT_URL]); } catch (eSyncSet1) {}
    try { const smSync = await dbGet(`SELECT key FROM bot_settings WHERE key = 'sync_harga_minutes'`); if (!smSync) await dbRun(`INSERT INTO bot_settings (key, value) VALUES ('sync_harga_minutes', '0')`); } catch (eSyncSet2) {}
    try {
        const __asOff = await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('sync_harga_auto_off_v960', '1')`);
        if (__asOff && __asOff.changes) {
            await dbRun(`UPDATE bot_settings SET value = '0' WHERE key = 'sync_harga_minutes'`).catch(() => {});
            console.log('✅ [INIT] AUTO-SYNC produk DIMATIKAN (v9.60) — sync hanya manual via Panel Admin.');
        }
    } catch (eSyncOff) { /* aman — default sudah 0 */ }

    const operatorsSeed = [
        ['XL', 'kuota'], ['AXIS', 'kuota'], ['INDOSAT', 'kuota'],
        ['TRI', 'kuota'], ['SMARTFREN', 'kuota'], ['TELKOMSEL', 'kuota'], ['BY U', 'kuota'],
        ['XL', 'pulsa'], ['AXIS', 'pulsa'], ['INDOSAT', 'pulsa'],
        ['TRI', 'pulsa'], ['SMARTFREN', 'pulsa'], ['TELKOMSEL', 'pulsa'], ['BY U', 'pulsa'],
        ['PLN', 'pln']
    ];
    for (const [name, category] of operatorsSeed) {
        const exists = await dbGet(`SELECT id FROM operators WHERE name = ? AND category = ?`, [name, category]);
        if (!exists) await dbRun(`INSERT INTO operators (name, category) VALUES (?, ?)`, [name, category]);
    }

    // 🟩 REQ-OWNER (2026-12-03 v2): fitur "Produk Gangguan" DIHAPUS — semua
    //   produk dianggap NORMAL & tetap bisa dibeli (kolom is_gangguan tidak
    //   dipakai lagi; flag lama di-reset otomatis oleh webkuota.js saat boot).
    //   Tabel web_info tetap (feed Informasi web — diisi lewat "Kirim Info Web").
    try {
        await dbRun(`CREATE TABLE IF NOT EXISTS web_info (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, sender TEXT DEFAULT 'Admin', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    } catch (eWI) { console.warn('⚠️ [INIT] web_info:', eWI.message); }
    // 🟩 REQ-OWNER (2026-12-03 v2): tabel web_cs — LIVE CHAT CS dari web
    //   (user web kirim pesan di toko web -> admin dapat notip di bot ini ->
    //   admin balas dari bot -> balasan tampil di chat web user).
    try {
        await dbRun(`CREATE TABLE IF NOT EXISTS web_cs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, sender TEXT DEFAULT 'user', text TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
    } catch (eCS) { console.warn('⚠️ [INIT] web_cs:', eCS.message); }

    // 🟩 REQ-OWNER (2026-12-03): SEED produk baru — TopUp E-Wallet + Mobile Legends
    await __seedEwalletMlbbProducts();

    // 🟩 REQ-OWNER (2026-12-04 v9.47): sapu bersih produk duplikat tiap boot —
    //   katalog selalu bebas produk dobel (nama+harga sama di operator sama).
    try { await __hargaDedupAll(); } catch (eDedupBoot) {}

    // 🟩 REQ-OWNER (2026-12-04 v9.48): rapikan operator/kategori tiap boot —
    //   gabung operator dobel (THREE→TRI), hapus operator kosong & produk yatim.
    try { await __opKategoriCleanup(true); } catch (eOpBoot) {}
}

// 🟩 REQ-OWNER (2026-12-03 v2): SEED PRODUK BARU — TopUp E-Wallet (DOMPET DIGITAL,
//    dari daftar harga OkeConnect terbaru owner) + TopUp Game Mobile Legends
//    (keluarga "TPG Diamond Mobile Legends" — dulu dihapus oleh cleanup lama,
//    kini diminta balik oleh owner utk tampil di bot & web).
//    Format baris: [operator, kode, nama, hargaModal]
//    (elemen ke-5 lama (isGangguan) TIDAK dipakai lagi — semua produk normal &
//    bisa dibeli; fitur "Produk Gangguan" dihapus sesuai permintaan owner).
const SEED_EWALLET = [
['GOPAY', 'GJK20', 'GOPAY Customer 20.000', 20839, 1],
        ['GOPAY', 'GJK50', 'GOPAY Customer 50.000', 50550, 1],
        ['GOPAY', 'GJK100', 'GOPAY Customer 100.000', 100839, 1],
        ['GOPAY', 'GJK10', 'GOPAY Customer 10.000', 10839, 1],
        ['GOPAY', 'GJK75', 'GOPAY Customer 75.000', 75839, 1],
        ['GOPAY', 'GJK200', 'GOPAY Customer 200.000', 200839, 1],
        ['GOPAY', 'GJK15', 'GOPAY Customer 15.000', 15839, 1],
        ['GOPAY', 'GJK25', 'GOPAY Customer 25.000', 25839, 1],
        ['GOPAY', 'GJK30', 'GOPAY Customer 30.000', 30839, 1],
        ['GOPAY', 'GJK40', 'GOPAY Customer 40.000', 40550, 1],
        ['GOPAY', 'GJK60', 'GOPAY Customer 60.000', 60839, 1],
        ['GOPAY', 'GJK70', 'GOPAY Customer 70.000', 70839, 1],
        ['GOPAY', 'GJK80', 'GOPAY Customer 80.000', 80839, 1],
        ['GOPAY', 'GJK90', 'GOPAY Customer 90.000', 90839, 1],
        ['GOPAY', 'GJK65', 'GOPAY Customer 65.000', 65839, 1],
        ['GOPAY', 'GJK35', 'GOPAY Customer 35.000', 35550, 1],
        ['GOPAY', 'GJK45', 'GOPAY Customer 45.000', 45550, 1],
        ['GOPAY', 'GJK55', 'GOPAY Customer 55.000', 55839, 1],
        ['GOPAY', 'GJK85', 'GOPAY Customer 85.000', 85839, 1],
        ['GOPAY', 'GJK95', 'GOPAY Customer 95.000', 95839, 1],
        ['GOPAY', 'GJK125', 'GOPAY Customer 125.000', 125839, 1],
        ['GOPAY', 'GJK150', 'GOPAY Customer 150.000', 150839, 1],
        ['GRAB', 'GRB20', 'GRABPAY Penumpang 20.000', 19800, 0],
        ['GRAB', 'GRB50', 'GRABPAY Penumpang 50.000', 49800, 0],
        ['GRAB', 'GRB100', 'GRABPAY Penumpang 100.000', 99800, 0],
        ['GRAB', 'GRB75', 'GRABPAY Penumpang 75.000', 74800, 0],
        ['GRAB', 'GRB200', 'GRABPAY Penumpang 200.000', 199800, 0],
        ['GOJEK', 'GJD20', 'GOPAY Pengemudi 20.000', 20400, 0],
        ['GOJEK', 'GJD50', 'GOPAY Pengemudi 50.000', 50400, 0],
        ['GOJEK', 'GJD75', 'GOPAY Pengemudi 75.000', 75400, 0],
        ['GOJEK', 'GJD100', 'GOPAY Pengemudi 100.000', 100400, 0],
        ['GOJEK', 'GJD10', 'GOPAY Pengemudi 10.000', 10400, 0],
        ['GOJEK', 'GJD200', 'GOPAY Pengemudi 200.000', 200400, 0],
        ['GOJEK', 'GJD15', 'GOPAY Pengemudi 15.000', 15400, 0],
        ['GOJEK', 'GJD30', 'GOPAY Pengemudi 30.000', 30400, 0],
        ['GOJEK', 'GJD35', 'GOPAY Pengemudi 35.000', 35400, 0],
        ['GOJEK', 'GJD55', 'GOPAY Pengemudi 55.000', 55400, 0],
        ['GOJEK', 'GJD60', 'GOPAY Pengemudi 60.000', 60400, 0],
        ['GOJEK', 'GJD65', 'GOPAY Pengemudi 65.000', 65400, 0],
        ['GOJEK', 'GJD45', 'GOPAY Pengemudi 45.000', 45400, 0],
        ['GOJEK', 'GJD25', 'GOPAY Pengemudi 25.000', 25400, 0],
        ['GOJEK', 'GJD80', 'GOPAY Pengemudi 80.000', 80400, 0],
        ['GOJEK', 'GJD85', 'GOPAY Pengemudi 85.000', 85400, 0],
        ['GOJEK', 'GJD90', 'GOPAY Pengemudi 90.000', 90400, 0],
        ['GOJEK', 'GJD40', 'GOPAY Pengemudi 40.000', 40400, 0],
        ['GOJEK', 'GJD70', 'GOPAY Pengemudi 70.000', 70400, 0],
        ['GOJEK', 'GJD95', 'GOPAY Pengemudi 95.000', 95400, 0],
        ['GOJEK', 'GJD125', 'GOPAY Pengemudi 125.000', 125400, 0],
        ['GOJEK', 'GJD150', 'GOPAY Pengemudi 150.000', 150400, 0],
        ['GOJEK', 'GJD250', 'GOPAY Pengemudi 250.000', 250400, 0],
        ['GOJEK', 'GJD300', 'GOPAY Pengemudi 300.000', 300400, 0],
        ['GOJEK', 'GJD400', 'GOPAY Pengemudi 400.000', 400400, 0],
        ['GOJEK', 'GJD500', 'GOPAY Pengemudi 500.000', 500400, 0],
        ['GRAB', 'GRD100', 'GRABPAY Driver 100.000', 100675, 0],
        ['GRAB', 'GRD150', 'GRABPAY Driver 150.000', 150675, 0],
        ['GRAB', 'GRD200', 'GRABPAY Driver 200.000', 201134, 0],
        ['GRAB', 'GRD250', 'GRABPAY Driver 250.000', 251149, 0],
        ['GRAB', 'GRD50', 'GRABPAY Driver 50.000', 50790, 0],
        ['GRAB', 'GRD10', 'GRABPAY Driver 10.000', 11145, 0],
        ['GRAB', 'GRD20', 'GRABPAY Driver 20.000', 21165, 0],
        ['OVO', 'OVO20', 'Saldo OVO 20.000', 19750, 0],
        ['OVO', 'OVO50', 'Saldo OVO 50.000', 49750, 0],
        ['OVO', 'OVO100', 'Saldo OVO 100.000', 99750, 0],
        ['OVO', 'OVO75', 'Saldo OVO 75.000', 74750, 0],
        ['OVO', 'OVO25', 'Saldo OVO 25.000', 24750, 0],
        ['OVO', 'OVO200', 'Saldo OVO 200.000', 199750, 0],
        ['OVO', 'OVO40', 'Saldo OVO 40.000', 39750, 0],
        ['OVO', 'OVO60', 'Saldo OVO 60.000', 59750, 0],
        ['OVO', 'OVO70', 'Saldo OVO 70.000', 69750, 0],
        ['OVO', 'OVO80', 'Saldo OVO 80.000', 79750, 0],
        ['OVO', 'OVO90', 'Saldo OVO 90.000', 89750, 0],
        ['OVO', 'OVO30', 'Saldo OVO 30.000', 29750, 0],
        ['OVO', 'OVO10', 'Saldo OVO 10.000', 9750, 0],
        ['OVO', 'OVO35', 'Saldo OVO 35.000', 34750, 0],
        ['OVO', 'OVO45', 'Saldo OVO 45.000', 44750, 0],
        ['OVO', 'OVO55', 'Saldo OVO 55.000', 54750, 0],
        ['OVO', 'OVO65', 'Saldo OVO 65.000', 64750, 0],
        ['OVO', 'OVO85', 'Saldo OVO 85.000', 84750, 0],
        ['OVO', 'OVO95', 'Saldo OVO 95.000', 94750, 0],
        ['OVO', 'OVO15', 'Saldo OVO 15.000', 14750, 0],
        ['OVO', 'OVO1000', 'Saldo OVO 1000.000', 999750, 0],
        ['OVO', 'OVO125', 'Saldo OVO 125.000', 124750, 0],
        ['OVO', 'OVO150', 'Saldo OVO 150.000', 149750, 0],
        ['OVO', 'OVO250', 'Saldo OVO 250.000', 249750, 0],
        ['OVO', 'OVO300', 'Saldo OVO 300.000', 299750, 0],
        ['OVO', 'OVO400', 'Saldo OVO 400.000', 399750, 0],
        ['OVO', 'OVO500', 'Saldo OVO 500.000', 499750, 0],
        ['OVO', 'OVO600', 'Saldo OVO 600.000', 599750, 0],
        ['OVO', 'OVO700', 'Saldo OVO 700.000', 699750, 0],
        ['OVO', 'OVO800', 'Saldo OVO 800.000', 799750, 0],
        ['OVO', 'OVO900', 'Saldo OVO 900.000', 899750, 0],
        ['OVO', 'OVO350', 'Saldo OVO 350.000', 349750, 0],
        ['OVO', 'OVO450', 'Saldo OVO 450.000', 449750, 0],
        ['OVO', 'OVO550', 'Saldo OVO 550.000', 549750, 0],
        ['OVO', 'OVO650', 'Saldo OVO 650.000', 649750, 0],
        ['OVO', 'OVO750', 'Saldo OVO 750.000', 749750, 0],
        ['OVO', 'OVO850', 'Saldo OVO 850.000', 849750, 0],
        ['OVO', 'OVO950', 'Saldo OVO 950.000', 949750, 0],
        ['LINKAJA', 'LINK10', 'Link Aja 10.000', 10250, 0],
        ['LINKAJA', 'LINK20', 'Link Aja 20.000', 20250, 0],
        ['LINKAJA', 'LINK50', 'Link Aja 50.000', 50250, 0],
        ['LINKAJA', 'LINK75', 'Link Aja 75.000', 75250, 0],
        ['LINKAJA', 'LINK100', 'Link Aja 100.000', 100250, 0],
        ['LINKAJA', 'LINK200', 'LinkAja 200.000', 200250, 0],
        ['LINKAJA', 'LINK70', 'Link Aja 70.000', 70250, 0],
        ['LINKAJA', 'LINK60', 'Link Aja 60.000', 60250, 0],
        ['LINKAJA', 'LINK80', 'Link Aja 80.000', 80250, 0],
        ['LINKAJA', 'LINK90', 'Link Aja 90.000', 90250, 0],
        ['LINKAJA', 'LINK30', 'Link Aja 30.000', 30250, 0],
        ['LINKAJA', 'LINK40', 'Link Aja 40.000', 40250, 0],
        ['LINKAJA', 'LINK25', 'Link Aja 25.000', 25250, 0],
        ['LINKAJA', 'LINK15', 'Link Aja 15.000', 15250, 0],
        ['LINKAJA', 'LINK35', 'Link Aja 35.000', 35250, 0],
        ['LINKAJA', 'LINK45', 'Link Aja 45.000', 45250, 0],
        ['LINKAJA', 'LINK65', 'Link Aja 65.000', 65250, 0],
        ['LINKAJA', 'LINK55', 'Link Aja 55.000', 55250, 0],
        ['LINKAJA', 'LINK85', 'Link Aja 85.000', 85250, 0],
        ['LINKAJA', 'LINK95', 'Link Aja 95.000', 95250, 0],
        ['LINKAJA', 'LINK125', 'Link Aja 125.000', 125250, 0],
        ['LINKAJA', 'LINK1000', 'LinkAja 1.000.000', 1000500, 0],
        ['LINKAJA', 'LINK150', 'LinkAja 150.000', 150250, 0],
        ['LINKAJA', 'LINK250', 'LinkAja 250.000', 250500, 0],
        ['LINKAJA', 'LINK300', 'LinkAja 300.000', 300530, 0],
        ['LINKAJA', 'LINK400', 'LinkAja 400.000', 400500, 0],
        ['LINKAJA', 'LINK500', 'LinkAja 500.000', 500500, 0],
        ['LINKAJA', 'LINK600', 'LinkAja 600.000', 600500, 0],
        ['LINKAJA', 'LINK700', 'LinkAja 700.000', 700500, 0],
        ['LINKAJA', 'LINK900', 'LinkAja 900.000', 900500, 0],
        ['LINKAJA', 'LINK800', 'LinkAja 800.000', 800530, 0],
        ['DANA', 'D100', 'Dana 100.000', 100150, 0],
        ['DANA', 'D20', 'Dana 20.000', 20150, 0],
        ['DANA', 'D50', 'Dana 50.000', 50150, 0],
        ['DANA', 'D75', 'Dana 75.000', 75150, 0],
        ['DANA', 'D200', 'Dana 200.000', 200150, 0],
        ['DANA', 'D25', 'Dana 25.000', 25150, 0],
        ['DANA', 'D30', 'Dana 30.000', 30150, 0],
        ['DANA', 'D40', 'Dana 40.000', 40150, 0],
        ['DANA', 'D60', 'Dana 60.000', 60150, 0],
        ['DANA', 'D70', 'Dana 70.000', 70150, 0],
        ['DANA', 'D80', 'Dana 80.000', 80150, 0],
        ['DANA', 'D90', 'Dana 90.000', 90150, 0],
        ['DANA', 'D10', 'Dana 10.000', 10150, 0],
        ['DANA', 'D15', 'Dana 15.000', 15150, 0],
        ['DANA', 'D35', 'Dana 35.000', 35150, 0],
        ['DANA', 'D45', 'Dana 45.000', 45150, 0],
        ['DANA', 'D55', 'Dana 55.000', 55150, 0],
        ['DANA', 'D65', 'Dana 65.000', 65150, 0],
        ['DANA', 'D85', 'Dana 85.000', 85150, 0],
        ['DANA', 'D95', 'Dana 95.000', 95150, 0],
        ['DANA', 'D1', 'Dana 1.000', 1150, 0],
        ['DANA', 'D2', 'Dana 2.000', 2150, 0],
        ['DANA', 'D3', 'Dana 3.000', 3150, 0],
        ['DANA', 'D4', 'Dana 4.000', 4150, 0],
        ['DANA', 'D5', 'Dana 5.000', 5150, 0],
        ['DANA', 'D150', 'Dana 150.000', 150150, 0],
        ['DANA', 'D1000', 'Dana 1.000.000', 1000150, 0],
        ['DANA', 'D125', 'Dana 125.000', 125150, 0],
        ['DANA', 'D250', 'Dana 250.000', 250150, 0],
        ['DANA', 'D300', 'Dana 300.000', 300150, 0],
        ['DANA', 'D400', 'Dana 400.000', 400150, 0],
        ['DANA', 'D500', 'Dana 500.000', 500150, 0],
        ['DANA', 'D600', 'Dana 600.000', 600150, 0],
        ['DANA', 'D700', 'Dana 700.000', 700150, 0],
        ['DANA', 'D800', 'Dana 800.000', 800150, 0],
        ['DANA', 'D900', 'Dana 900.000', 900150, 0],
        ['SHOPEEPAY', 'SHP10', 'Shopee Pay 10.000', 10500, 0],
        ['SHOPEEPAY', 'SHP100', 'Shopee Pay 100.000', 100500, 0],
        ['SHOPEEPAY', 'SHP20', 'Shopee Pay 20.000', 20500, 0],
        ['SHOPEEPAY', 'SHP50', 'Shopee Pay 50.000', 50500, 0],
        ['SHOPEEPAY', 'SHP75', 'Shopee Pay 75.000', 75500, 0],
        ['SHOPEEPAY', 'SHP200', 'Shopee Pay 200.000', 200500, 0],
        ['SHOPEEPAY', 'SHP15', 'Shopee Pay 15.000', 15500, 0],
        ['SHOPEEPAY', 'SHP25', 'Shopee Pay 25.000', 25500, 0],
        ['SHOPEEPAY', 'SHP30', 'Shopee Pay 30.000', 30500, 0],
        ['SHOPEEPAY', 'SHP40', 'Shopee Pay 40.000', 40500, 0],
        ['SHOPEEPAY', 'SHP60', 'Shopee Pay 60.000', 60500, 0],
        ['SHOPEEPAY', 'SHP70', 'Shopee Pay 70.000', 70500, 0],
        ['SHOPEEPAY', 'SHP80', 'Shopee Pay 80.000', 80500, 0],
        ['SHOPEEPAY', 'SHP90', 'Shopee Pay 90.000', 90500, 0],
        ['SHOPEEPAY', 'SHP35', 'Shopee Pay 35.000', 35500, 0],
        ['SHOPEEPAY', 'SHP45', 'Shopee Pay 45.000', 45500, 0],
        ['SHOPEEPAY', 'SHP55', 'Shopee Pay 55.000', 55500, 0],
        ['SHOPEEPAY', 'SHP65', 'Shopee Pay 65.000', 65500, 0],
        ['SHOPEEPAY', 'SHP85', 'Shopee Pay 85.000', 85500, 0],
        ['SHOPEEPAY', 'SHP95', 'Shopee Pay 95.000', 95500, 0],
        ['SHOPEEPAY', 'SHP1000', 'Shopee Pay 1.000.000', 1000500, 0],
        ['SHOPEEPAY', 'SHP125', 'Shopee Pay 125.000', 125500, 0],
        ['SHOPEEPAY', 'SHP250', 'Shopee Pay 250.000', 250500, 0],
        ['SHOPEEPAY', 'SHP300', 'Shopee Pay 300.000', 300500, 0],
        ['SHOPEEPAY', 'SHP400', 'Shopee Pay 400.000', 400500, 0],
        ['SHOPEEPAY', 'SHP500', 'Shopee Pay 500.000', 500500, 0],
        ['SHOPEEPAY', 'SHP600', 'Shopee Pay 600.000', 600500, 0],
        ['SHOPEEPAY', 'SHP800', 'Shopee Pay 800.000', 800500, 0],
        ['SHOPEEPAY', 'SHP900', 'Shopee Pay 900.000', 900500, 0],
        ['SHOPEEPAY', 'SHP700', 'Shopee Pay 700.000', 700500, 0],
        ['SHOPEEPAY', 'SHP150', 'Shopee Pay 150.000', 150500, 0],
        ['SHOPEEPAY', 'SHP350', 'Shopee Pay 350.000', 350500, 0],
        ['SHOPEEPAY', 'SHP450', 'Shopee Pay 450.000', 450500, 0],
        ['SHOPEEPAY', 'SHP550', 'Shopee Pay 550.000', 550500, 0],
        ['SHOPEEPAY', 'SHP650', 'Shopee Pay 650.000', 650500, 0],
        ['SHOPEEPAY', 'SHP750', 'Shopee Pay 750.000', 750500, 0],
        ['SHOPEEPAY', 'SHP850', 'Shopee Pay 850.000', 850500, 0],
        ['SHOPEEPAY', 'SHP950', 'Shopee Pay 950.000', 950500, 0],
        ['SHOPEEPAY', 'SHP5', 'Shopee Pay 5.000', 5500, 0],
        ['SHOPEEPAY', 'SHP6', 'Shopee Pay 6.000', 6500, 0],
        ['SHOPEEPAY', 'SHP7', 'Shopee Pay 7.000', 7500, 0],
        ['SHOPEEPAY', 'SHP8', 'Shopee Pay 8.000', 8500, 0],
        ['SHOPEEPAY', 'SHP9', 'Shopee Pay 9.000', 9500, 0],
        ['SHOPEEPAY', 'SHP1', 'Shopee Pay 1.000', 1200, 0],
        ['SHOPEEPAY', 'SHP2', 'Shopee Pay 2.000', 2200, 0],
        ['SHOPEEPAY', 'SHP3', 'Shopee Pay 3.000', 3200, 0],
        ['SHOPEEPAY', 'SHP4', 'Shopee Pay 4.000', 4200, 0],
        ['ISAKU', 'ISAKU10', 'Topup Isaku 10.000', 10650, 0],
        ['ISAKU', 'ISAKU20', 'Topup Isaku 20.000', 20650, 0],
        ['ISAKU', 'ISAKU50', 'Topup Isaku 50.000', 50650, 0],
        ['ISAKU', 'ISAKU100', 'Topup Isaku 100.000', 100650, 0],
        ['ISAKU', 'ISAKU75', 'Topup Isaku 75.000', 75650, 0],
        ['ISAKU', 'ISAKU25', 'Topup Isaku 25.000', 25650, 0],
        ['ISAKU', 'ISAKU30', 'Topup Isaku 30.000', 30650, 0],
        ['ISAKU', 'ISAKU40', 'Topup Isaku 40.000', 40650, 0],
        ['ISAKU', 'ISAKU60', 'Topup Isaku 60.000', 60650, 0],
        ['ISAKU', 'ISAKU70', 'Topup Isaku 70.000', 70650, 0],
        ['ISAKU', 'ISAKU200', 'Topup Isaku 200.000', 200650, 0],
        ['ISAKU', 'ISAKU15', 'Topup Isaku 15.000', 15650, 0],
        ['ISAKU', 'ISAKU35', 'Topup Isaku 35.000', 35650, 0],
        ['ISAKU', 'ISAKU45', 'Topup Isaku 45.000', 45650, 0],
        ['ISAKU', 'ISAKU55', 'Topup Isaku 55.000', 55650, 0],
        ['ISAKU', 'ISAKU65', 'Topup Isaku 65.000', 65650, 0],
        ['ISAKU', 'ISAKU80', 'Topup Isaku 80.000', 80650, 0],
        ['ISAKU', 'ISAKU95', 'Topup Isaku 95.000', 95650, 0],
        ['ISAKU', 'ISAKU85', 'Topup Isaku 85.000', 85650, 0],
        ['ISAKU', 'ISAKU90', 'Topup Isaku 90.000', 90650, 0],
        ['ISAKU', 'ISAKU250', 'Topup Isaku 250.000', 250650, 0],
        ['ISAKU', 'ISAKU500', 'Topup Isaku 500.000', 500650, 0],
        ['ISAKU', 'ISAKU400', 'Topup Isaku 400.000', 400650, 0],
        ['ISAKU', 'ISAKU300', 'Topup Isaku 300.000', 300650, 0],
        ['ISAKU', 'ISAKU150', 'Topup Isaku 150.000', 150650, 0],
        ['ISAKU', 'ISAKU600', 'Topup Isaku 600.000', 600650, 0],
        ['ISAKU', 'ISAKU700', 'Topup Isaku 700.000', 700650, 0],
        ['ISAKU', 'ISAKU1000', 'Topup Isaku 1.000.000', 1000650, 0],
        ['ISAKU', 'ISAKU800', 'Topup Isaku 800.000', 800650, 0],
        ['ISAKU', 'ISAKU900', 'Topup Isaku 900.000', 900650, 0],
        ['ISAKU', 'ISAKU125', 'Topup Isaku 125.000', 125650, 0],
        ['ISAKU', 'ISAKU350', 'Topup Isaku 350.000', 350800, 0],
        ['ISAKU', 'ISAKU450', 'Topup Isaku 450.000', 450800, 0],
        ['ISAKU', 'ISAKU550', 'Topup Isaku 550.000', 550800, 0],
        ['ISAKU', 'ISAKU650', 'Topup Isaku 650.000', 650800, 0],
        ['ISAKU', 'ISAKU750', 'Topup Isaku 750.000', 750800, 0],
        ['ISAKU', 'ISAKU850', 'Topup Isaku 850.000', 850800, 0],
        ['ISAKU', 'ISAKU950', 'Topup Isaku 950.000', 950800, 0],
        ['OVO', 'NOVO20', 'Saldo OVO 20.000', 20750, 0],
        ['OVO', 'NOVO200', 'Saldo OVO 200.000', 200750, 0],
        ['OVO', 'NOVO25', 'Saldo OVO 25.000', 25750, 0],
        ['OVO', 'NOVO30', 'Saldo OVO 30.000', 30750, 0],
        ['OVO', 'NOVO40', 'Saldo OVO 40.000', 40750, 0],
        ['OVO', 'NOVO50', 'Saldo OVO 50.000', 50750, 0],
        ['OVO', 'NOVO60', 'Saldo OVO 60.000', 60750, 0],
        ['OVO', 'NOVO70', 'Saldo OVO 70.000', 70750, 0],
        ['OVO', 'NOVO80', 'Saldo OVO 80.000', 80750, 0],
        ['OVO', 'NOVO90', 'Saldo OVO 90.000', 90750, 0],
        ['OVO', 'NOVO75', 'Saldo OVO 75.000', 75750, 0],
        ['OVO', 'NOVO100', 'Saldo OVO 100.000', 100750, 0],
        ['OVO', 'NOVO10', 'Saldo OVO 10.000', 10750, 0],
        ['OVO', 'NOVO35', 'Saldo OVO 35.000', 35750, 0],
        ['OVO', 'NOVO45', 'Saldo OVO 45.000', 45750, 0],
        ['OVO', 'NOVO55', 'Saldo OVO 55.000', 55750, 0],
        ['OVO', 'NOVO65', 'Saldo OVO 65.000', 65750, 0],
        ['OVO', 'NOVO15', 'Saldo OVO 15.000', 15750, 0],
        ['OVO', 'NOVO85', 'Saldo OVO 85.000', 85750, 0],
        ['OVO', 'NOVO95', 'Saldo OVO 95.000', 95750, 0],
        ['OVO', 'NOVO1000', 'Saldo OVO 1000.000', 1000750, 0],
        ['OVO', 'NOVO125', 'Saldo OVO 125.000', 125750, 0],
        ['OVO', 'NOVO150', 'Saldo OVO 150.000', 150750, 0],
        ['OVO', 'NOVO250', 'Saldo OVO 250.000', 250750, 0],
        ['OVO', 'NOVO300', 'Saldo OVO 300.000', 300750, 0],
        ['OVO', 'NOVO400', 'Saldo OVO 400.000', 400750, 0],
        ['OVO', 'NOVO500', 'Saldo OVO 500.000', 500750, 0],
        ['OVO', 'NOVO600', 'Saldo OVO 600.000', 600750, 0],
        ['OVO', 'NOVO700', 'Saldo OVO 700.000', 700750, 0],
        ['OVO', 'NOVO800', 'Saldo OVO 800.000', 800750, 0],
        ['OVO', 'NOVO900', 'Saldo OVO 900.000', 900750, 0],
        ['OVO', 'NOVO450', 'Saldo OVO 450.000', 450750, 0],
        ['OVO', 'NOVO350', 'Saldo OVO 350.000', 350750, 0],
        ['OVO', 'NOVO550', 'Saldo OVO 550.000', 550750, 0],
        ['OVO', 'NOVO650', 'Saldo OVO 650.000', 650750, 0],
        ['OVO', 'NOVO750', 'Saldo OVO 750.000', 750750, 0],
        ['OVO', 'NOVO850', 'Saldo OVO 850.000', 850750, 0],
        ['OVO', 'NOVO950', 'Saldo OVO 950.000', 950750, 0],
];
const SEED_MLBB = [
['TPG DIAMOND MOBILE LEGENDS', 'DML12', '12 (11+1) Diamond Mobile Legend', 3714, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML172', '172 (156+16) Diamond Mobile Legend', 48698, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML36', '36 (33+3) Diamond Mobile Legend', 11155, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML429', '429 (390+39) Diamond Mobile Legend', 121198, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML86', '86 (78+8) Diamond Mobile Legend', 24918, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML600', '600 (568+32) Diamond Mobile Legend', 166796, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLSC', 'Starlight Member Plus', 290845, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLSA', 'Starlight Membership', 86146, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLSB', 'Mobile Legend Twilight Pass', 156970, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML185', '185 (167+18) Diamond Mobile Legend', 52400, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML257', '257 (234+23) Diamond Mobile Legend', 72798, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML344', '344 (312+32) Diamond Mobile Legend', 97573, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML875', '875 (774+101) Diamond Mobile Legend', 239403, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML706', '706 (625+81) Diamond Mobile Legend', 194897, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1050', '1050 (937+113) Diamond Mobile Legend', 292010, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1220B', '1220 (1159+61) Diamond Mobile Legend', 336326, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1412', '1412 (1250+162) Diamond Mobile Legend', 399001, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2195', '2195 (1860+335) Diamond Mobile Legend', 586783, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML514', '514 (468+46) Diamond Mobile Legend', 145048, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML963', '963 (859+104) Diamond Mobile Legend', 267526, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2', '5 Diamond Mobile Legend', 1640, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML19', '19 (17+2) Diamond Mobile Legend', 5941, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML28', '28 (25+3) Diamond Mobile Legend', 8450, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML44', '44 (40+4) Diamond Mobile Legend', 12542, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML112', '112 (102+10) Diamond Mobile Legend', 32219, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML284', '284 (254+30) Diamond Mobile Legend', 80488, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML59', '59 (53+6) Diamond Mobile Legend', 16693, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML56', '56 (51+5) Diamond Mobile Legend', 16398, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DMLWP', '1X Weekly Diamond Pass 220 (80+20/Hari)', 30648, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML74', '74 (69+5) Diamond Mobile Legend', 21498, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'GMLP100', '100 (91+9) Diamond Mobile Legend', 28553, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLW2', '2X Weekly Diamond Pass 440 (80+20/Hari)', 60485, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLW3', '3X Weekly Diamond Pass 660 (80+20/Hari)', 91420, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLW4', '4X Weekly Diamond Pass 880 (80+20/Hari)', 121700, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLW5', '5X Weekly Diamond Pass 1100 (80+20/Hari)', 152250, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML222A', '222 (200+22) Diamond Mobile Legend', 63400, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML264', '264 Diamond Mobile Legend', 83400, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML296', '296 (256+40) Diamond Mobile Legend', 84717, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'GMLCP', 'Mobile Legend Coupon Pass', 74350, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML355', '355 (309+46) Diamond Mobile Legend', 103238, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'GMLP370', '370 (333+37) Diamond Mobile Legend', 106690, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML384', '384 (346+38) Diamond Mobile Legend', 111190, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML448', '448 (403+45) Diamond Mobile Legend', 130695, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML460', '460 (415+45) Diamond Mobile Legend', 133190, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML500', '500 (452+49) Diamond Mobile Legend', 143194, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML518', '518 (469+52) Diamond Mobile Legend', 146773, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'GMLP568', '568 (503+65) Diamond Mobile Legend', 157798, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML642', '642 (570+72) Diamond Mobile Legend', 178790, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML408', '408 (367+41) Diamond Mobile Legend', 116898, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1136', '1136 (1006+130) Diamond Mobile Legend', 327300, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML277', '277 (250+27) Diamond Mobile Legend', 78750, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML977', '977 (867+110) Diamond Mobile Legend', 279082, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML965', '965 (856+109) Diamond Mobile Legend', 275328, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML85', '85 (77+8) Diamond Mobile Legend', 23910, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML717', '717 (638+79) Diamond Mobile Legend', 205080, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML8303', '8303 (7005+1297) Diamond Mobile Legend', 2241742, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML8040', '8040 (6832+1208) Diamond Mobile Legend', 2150423, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML7723', '7723 (6487+1236) Diamond Mobile Legend', 2080584, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML7660', '7660 (6442+1218) Diamond Mobile Legend', 2062380, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML712', '712 (633+79) Diamond Mobile Legend', 203471, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML7195', '7195 (6020+1175) Diamond Mobile Legend', 1930775, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML6840', '6840 (5711+1129) Diamond Mobile Legend', 1827735, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML601', '601 (533+68) Diamond Mobile Legend', 171783, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1134', '1134 (1008+126) Diamond Mobile Legend', 323219, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1139', '1139 (1013+126) Diamond Mobile Legend', 324829, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1159', '1159 (1031+128) Diamond Mobile Legend', 335500, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1164', '1164 (1036+128) Diamond Mobile Legend', 331815, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1183', '1183 (1041+142) Diamond Mobile Legend', 337132, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML144', '144 (130+14) Diamond Mobile Legend', 40600, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1230', '1230 (1083+147) Diamond Mobile Legend', 350558, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1368', '1368 (1218+150) Diamond Mobile Legend', 390344, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1443', '1443 (1277+166) Diamond Mobile Legend', 415000, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1507', '1507 (1335+172) Diamond Mobile Legend', 427897, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1453', '1453 (1295+158) Diamond Mobile Legend', 415543, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1672', '1672 (1484+188) Diamond Mobile Legend', 475687, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML170', '170 (154+16) Diamond Mobile Legend', 48850, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2010', '2010 (1708+302) Diamond Mobile Legend', 537406, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1704', '1704 (1509+195) Diamond Mobile Legend', 484269, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML229', '229 (207+22) Diamond Mobile Legend', 66880, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2380', '2380 (2041+339) Diamond Mobile Legend', 569151, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2382', '2382 (2033+349) Diamond Mobile Legend', 646510, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2350', '2350 (2017+333) Diamond Mobile Legend', 637438, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2180', '2180 (1862+318) Diamond Mobile Legend', 587506, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML345', '345 (301+44) Diamond Mobile Legend', 100556, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML240', '240 (217+23) Diamond Mobile Legend', 68600, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML278', '278 (251+27) Diamond Mobile Legend', 81901, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML374', '374 (326+48) Diamond Mobile Legend', 109240, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML381', '381 (333+48) Diamond Mobile Legend', 110861, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML425', '425 (373+52) Diamond Mobile Legend', 123947, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML512', '512 (461+51) Diamond Mobile Legend', 149226, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML522', '522 (471+51) Diamond Mobile Legend', 152446, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML6257', '6257 (5274+983) Diamond Mobile Legend', 1698653, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML6030', '6030 (5124+906) Diamond Mobile Legend', 1614317, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML4020', '4020 (3416+604) Diamond Mobile Legend', 1076211, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML3693', '3693 (3202+491) Diamond Mobile Legend', 1017014, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML3481', '3481 (3010+471) Diamond Mobile Legend', 955797, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML3453', '3453 (2985+468) Diamond Mobile Legend', 945413, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2885', '2885 (2482+403) Diamond Mobile Legend', 785123, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2536', '2536 (2182+354) Diamond Mobile Legend', 691126, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2578', '2578 (2211+367) Diamond Mobile Legend', 700195, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1750', '1750 (1548+202) Diamond Mobile Legend', 494535, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2199', '2199 (1879+320) Diamond Mobile Legend', 592905, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2904', '2904 (2499+405) Diamond Mobile Legend', 791023, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML301', '301 (261+40) Diamond Mobile Legend', 87605, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML4404', '4404 (3763+641) Diamond Mobile Legend', 1187894, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML4678', '4678 (4001+677) Diamond Mobile Legend', 1263612, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML4830', '4830 (4003+827) Diamond Mobile Legend', 1290629, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML4804', '4804 (4323+481) Diamond Mobile Legend', 1103078, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML5398', '5398 (4506+892) Diamond Mobile Legend', 1451719, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML5372', '5372 (4826+546) Diamond Mobile Legend', 1451719, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML6001', '6001 (5033+968) Diamond Mobile Legend', 1623507, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML5940', '5940 (5118+822) Diamond Mobile Legend', 1619646, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML3', '3 Diamond Mobile Legend', 1710, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML110', '110 (101+9) Diamond Mobile Legend', 32050, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML113', '113 (102+11) Diamond Mobile Legend', 33075, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML118', '118 (59+59) Diamond Mobile Legend', 35000, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1220A', '1220 (1075+145) Diamond Mobile Legend', 352374, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML10', '10 (10+0) Diamond Mobile Legend', 3218, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML129', '129 (117+12) Diamond Mobile Legend', 37350, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1575', '1575 (1396+179) Diamond Mobile Legend', 446430, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML14', '14 (14+0) Diamond Mobile Legend', 4825, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML300', '300 (150+150) Diamond Mobile Legend', 48338, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML15', '15 (15+0) Diamond Mobile Legend', 4825, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1835', '1835 (1625+210) Diamond Mobile Legend', 518736, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML182', '182 (165+17) Diamond Mobile Legend', 53154, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2046', '2046 (1741+305) Diamond Mobile Legend', 548369, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML2977', '2977 (2565+412) Diamond Mobile Legend', 811497, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML324', '324 (281+43) Diamond Mobile Legend', 94260, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML371', '371 (324+47) Diamond Mobile Legend', 108400, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML38', '38 (34+4) Diamond Mobile Legend', 11798, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML427', '427 (384+43) Diamond Mobile Legend', 124280, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML450', '450 (408+42) Diamond Mobile Legend', 131000, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML1000', '1000 (500+500) Diamond Mobile Legend', 162166, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML554', '554 (502+52) Diamond Mobile Legend', 161616, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML50', '50 (50+0) Diamond Mobile Legend', 15798, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML54', '54 (50+4) Diamond Mobile Legend', 16106, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML100', '100 (50+50) Diamond Mobile Legend', 16217, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML716', '716 (638+78) Diamond Mobile Legend', 200488, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML70', '70 (63+7) Diamond Mobile Legend', 20925, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML722', '722 (643+79) Diamond Mobile Legend', 206190, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML71', '71 (64+7) Diamond Mobile Legend', 20932, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML72', '72 (65+7) Diamond Mobile Legend', 21400, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML762', '762 (666+96) Diamond Mobile Legend', 221120, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML750', '750 (668+82) Diamond Mobile Legend', 214243, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML78', '78 (70+8) Diamond Mobile Legend', 23078, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML808', '808 (720+88) Diamond Mobile Legend', 230891, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML80', '80 (74+6) Diamond Mobile Legend', 23810, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML966', '966 (852+114) Diamond Mobile Legend', 279000, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML92', '92 (87+5) Diamond Mobile Legend', 27745, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'DML98', '98 (89+9) Diamond Mobile Legend', 28550, 0],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLMOEB', 'Mobile Legend Epic Bundle Bulanan', 79836, 1],
        ['TPG DIAMOND MOBILE LEGENDS', 'MLWEBU', 'Mobile Legend Weekly Elite Bundle', 16105, 1],
];

// ==========================================================
// 🟩 REQ-OWNER (2026-12-03): SEED PRODUK E-WALLET + MOBILE LEGENDS
// ----------------------------------------------------------
// TopUp E-Wallet (DOMPET DIGITAL, dari daftar harga OkeConnect terbaru
// owner) + TopUp Game Mobile Legends (keluarga "TPG Diamond Mobile
// Legends" — pernah dihapus cleanup lama, owner minta ditampilkan lagi
// di bot & web). Berjalan SEKALI (penanda 'seed_ewallet_mlbb_v2' di
// bot_settings). Format baris: [operator, kode, nama, hargaModal, ...]
// (🟩 2026-12-03 v2: fitur "Produk Gangguan" DIHAPUS — SEMUA produk
//  dianggap NORMAL & bisa dibeli; elemen ke-5 (isGangguan) diabaikan).
// ==========================================================
async function __seedEwalletMlbbProducts() {
    let mark = null;
    try { mark = await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('seed_ewallet_mlbb_v2', '1')`); }
    catch (eMark) { return; } // bot_settings belum siap — dicoba lagi boot berikutnya
    if (!mark || !mark.changes) return; // sudah pernah seed -> skip
    try {
        const opCache = {};
        const getOpId = async (name, category) => {
            const key = category + '::' + name;
            if (opCache[key]) return opCache[key];
            let op = await dbGet(`SELECT id FROM operators WHERE name = ? AND category = ?`, [name, category]);
            if (!op) { const r = await dbRun(`INSERT INTO operators (name, category) VALUES (?, ?)`, [name, category]); op = { id: r.lastID }; }
            opCache[key] = op.id;
            return op.id;
        };
        let okCount = 0;
        const errs = [];
        // 1) E-Wallet: INSERT PER BARIS (bukan multi-row — backend SQLite DO
        //    menolak statement ratusan parameter). ON CONFLICT DO UPDATE agar
        //    idempoten: harga mengikuti daftar harga terbaru (🟩 fitur gangguan
        //    dihapus — produk SELALU normal & bisa dibeli).
        for (const r of SEED_EWALLET) {
            try {
                const opId = await getOpId(r[0], 'ewallet');
                await dbRun(`INSERT INTO products (operator_id, code, name, cost, description, category, is_hidden) VALUES (?, ?, ?, ?, ?, 'ewallet', 0) ON CONFLICT(code) DO UPDATE SET cost=excluded.cost, is_hidden=0`, [opId, r[1], r[2], r[3], r[2]]);
                okCount++;
            } catch (e) { if (errs.length < 5) errs.push(r[1] + ': ' + ((e && e.message) || e)); }
        }
        // 2) Mobile Legends: INSERT OR IGNORE — produk yang SUDAH diatur admin
        //    (harga sendiri) TIDAK disentuh; hanya denom yang belum ada yang
        //    ditambah (🟩 fitur gangguan dihapus — tidak ada lagi update flag).
        for (const r of SEED_MLBB) {
            try {
                const opId = await getOpId(r[0], 'game');
                await dbRun(`INSERT OR IGNORE INTO products (operator_id, code, name, cost, description, category, is_hidden) VALUES (?, ?, ?, ?, ?, 'game', 0)`, [opId, r[1], r[2], r[3], r[2]]);
                okCount++;
            } catch (e) { if (errs.length < 5) errs.push(r[1] + ': ' + ((e && e.message) || e)); }
        }
        console.log('✅ [SEED] ' + okCount + '/' + (SEED_EWALLET.length + SEED_MLBB.length) + ' produk e-wallet & Mobile Legends siap (harga ML milik admin dipertahankan).');
        if (errs.length) console.warn('⚠️ [SEED] contoh baris gagal:', errs.join(' | '));
    } catch (eSeed) {
        console.warn('⚠️ [SEED] gagal total (dicoba lagi boot berikutnya):', (eSeed && eSeed.message) || eSeed);
        try { await dbRun(`DELETE FROM bot_settings WHERE key = 'seed_ewallet_mlbb_v2'`); } catch (e2) {}
    }
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-04 v3): SYNC OTOMATIS SEMUA PRODUK DARI DAFTAR HARGA
//   OKECONNECT (https://okeconnect.com/harga/json?id=...)
// ----------------------------------------------------------
// Sebelumnya produk ditambah MANUAL satu-satu (Panel Admin → Tambah Produk).
// Sekarang katalog bisa mengikuti daftar harga provider OTOMATIS:
//   • Baris status "1" → produk dibuat/di-update (harga modal ikut harga
//     terbaru; harga jual tetap dihitung markup/promo seperti biasa).
//   • Baris status "0" (nonaktif) di provider → TETAP di-import sebagai produk
//     normal (v9.59: TIDAK ada lagi tanda gangguan — semua produk bisa dibeli).
//     Produk baru status 0 → dilewati.
//   • Produk yang tidak ada di daftar → TIDAK dihapus (aman).
//   • is_hidden milik admin TIDAK disentuh (sembunyikan manual tetap berlaku).
// Kategori yang di-import (default): PULSA, KUOTA TELKOMSEL/XL/AXIS/INDOSAT/
//   TRI/SMARTFREN/BYU/NASIONAL, TOKEN PLN (PLN + e-money), DOMPET DIGITAL,
//   DIGITAL (voucher game). Kategori tagihan/bulk (AIR PDAM, FINANCE, BULK *,
//   CETAK VOUCHER, TAGIHAN, TAGIHAN PBB, PASCABAYAR, SMS TELEPON,
//   PULSA TRANSFER, NOMINAL BEBAS) di-skip — bisa dimatikan sebagian via
//   bot_settings 'sync_harga_skip' (contoh: "DIGITAL,PASCABAYAR").
// Konfigurasi (bot_settings):
//   sync_harga_url      : URL daftar harga (default di bawah)
//   sync_harga_minutes  : interval auto-sync menit (default 0 = MATI — v9.60;
//                         sync hanya manual via tombol admin; set > 0 utk aktif)
//   sync_harga_last     : ISO waktu sync terakhir (internal)
//   sync_harga_skip     : kategori yang di-skip, dipisah koma (opsional)
// Tombol admin: Panel Admin → 🔄 Sync Produk Provider (adm:synharga).
// ==========================================================
const HARGA_SYNC_DEFAULT_URL = 'https://okeconnect.com/harga/json?id=905ccd028329b0a';

// Operator name normalizer: UPPERCASE + rapikan spasi — menyatu dgn operator
// seed lama ('XL', 'AXIS', 'GOPAY', 'GOJEK', 'SHOPEEPAY', dst).
function __hargaNormOp(s) {
    // 🟩 v9.48: alias "THREE" → "TRI" (nama kanonik katalog) — supaya sync
    //   tidak menciptakan operator kembar THREE di samping TRI.
    return String(s || '').replace(/Top Up Saldo\s+/i, '').replace(/TPG\s+/i, '').replace(/^THREE\b/i, 'TRI').replace(/\s+/g, ' ').trim().toUpperCase();
}
// Mapping kategori OkeConnect → { category, operator }.
// op:'kategori' = ambil nama operator dari suffix kategori (KUOTA XL → XL),
// op:'produk'   = ambil dari kolom produk (dinormalisasi),
// op:'nama'     = nama operator tetap.
function __hargaMapRow(row) {
    const k = String(row.kategori || '').trim().toUpperCase();
    const prod = __hargaNormOp(row.produk);
    if (k === 'PULSA' || k === 'PULSA TRANSFER') {
        if (k !== 'PULSA') return null; // pulsa transfer: skip (format tujuan beda)
        let op = prod.replace(/^\+/, '');
        // 🟩 v9.48: feed provider menaruh produk MASA AKTIF ("+MASA AKTIF TRI",
        //   "+MASA AKTIF XL", dst — 33 baris) di kategori PULSA. Tanpa routing
        //   ini, sync akan membuat operator kembar "MASA AKTIF ..." di menu
        //   Pulsa dan MENYERET produk masa aktif pindah kategori (dobel kategori
        //   + menu Masa Aktif jadi kosong). Petakan ke kategori 'masaaktif' dgn
        //   nama operator ber-tanda "+" persis seperti operator lama di DB.
        if (/^MASA\s*AKTIF/.test(op)) {
            return { category: 'masaaktif', operator: prod.startsWith('+') ? prod : '+' + prod };
        }
        if (op.startsWith('GOPAY') || op.startsWith('GO-JEK') || op.startsWith('GOJEK')) op = op.startsWith('GO-JEK') ? 'GOJEK' : 'GOPAY';
        return { category: 'pulsa', operator: op || 'PULSA' };
    }
    if (k.startsWith('KUOTA')) {
        const suffix = k.replace(/^KUOTA\s+/, '').trim();
        const opMap = { TELKOMSEL: 'TELKOMSEL', XL: 'XL', AXIS: 'AXIS', INDOSAT: 'INDOSAT', TRI: 'TRI', SMARTFREN: 'SMARTFREN', BYU: 'BY U', NASIONAL: 'NASIONAL' };
        const op = opMap[suffix];
        return op ? { category: 'kuota', operator: op } : null;
    }
    if (k === 'TOKEN PLN') {
        if (/PLN/.test(prod)) return { category: 'pln', operator: 'PLN' };
        // e-money (Tapcash/Tol/Brizzi/Flazz) → ewallet, format tujuan = nomor kartu
        return { category: 'ewallet', operator: prod || 'E-MONEY' };
    }
    if (k === 'DOMPET DIGITAL') {
        let op = prod;
        if (op.startsWith('GOPAY') || op.startsWith('GOJEK') || op.startsWith('GO-JEK')) op = op.startsWith('GO-JEK') ? 'GOJEK' : 'GOPAY';
        else if (op.startsWith('GRAB')) op = 'GRAB';
        else if (op.startsWith('OVO')) op = 'OVO';
        else if (op.startsWith('LINKAJA')) op = 'LINKAJA';
        else if (op.startsWith('DANA')) op = 'DANA';
        else if (op.startsWith('SHOPEE')) op = 'SHOPEEPAY';
        else if (op.startsWith('ISAKU')) op = 'ISAKU';
        return { category: 'ewallet', operator: op || 'E-WALLET' };
    }
    if (k === 'DIGITAL') return { category: 'game', operator: prod || 'VOUCHER GAME' };
    return null; // kategori lain (tagihan/bulk/voucher cetak) → skip
}

let __hargaSyncBusy = false;
async function __hargaSyncSettings() {
    let url = HARGA_SYNC_DEFAULT_URL, minutes = 0, skip = '';
    try { const r = await dbGet(`SELECT value FROM bot_settings WHERE key = 'sync_harga_url'`); if (r && String(r.value || '').trim()) url = String(r.value).trim(); } catch (e) {}
    try { const r = await dbGet(`SELECT value FROM bot_settings WHERE key = 'sync_harga_minutes'`); const n = parseInt(r && r.value, 10); if (!isNaN(n) && n >= 0) minutes = n; } catch (e) {}
    try { const r = await dbGet(`SELECT value FROM bot_settings WHERE key = 'sync_harga_skip'`); if (r && String(r.value || '').trim()) skip = String(r.value).trim(); } catch (e) {}
    let last = '';
    try { const r = await dbGet(`SELECT value FROM bot_settings WHERE key = 'sync_harga_last'`); if (r) last = String(r.value || ''); } catch (e) {}
    return { url, minutes, skip, last };
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-04 v9.47): PEMBERSIH PRODUK DUPLIKAT
// ----------------------------------------------------------
// Duplikat = produk di operator YANG SAMA dengan NAMA & HARGA MODAL persis
// sama (hanya beda kode — provider sering menjual paket yang sama di
// beberapa kode, contoh nyata di DB: "Freedom Mini 22GB 7 Hari" muncul 4x
// dengan kode IFM15A7 + 3 kode lain). Yang disimpan: SATU baris per
// kelompok; sisanya DIHAPUS dari katalog.
//   • Kode duplikat yang masih dipakai transaksi BELUM SELESAI (PENDING/
//     PROCESSING/WAITING_PAYMENT/PAID_UNPROCESSED) hanya DISEMBUNYIKAN
//     (is_hidden=1) supaya cek status transaksi lama tetap menemukan
//     produknya — tidak pernah merusak transaksi berjalan.
//   • Nama sama tapi HARGA BEDA TIDAK dianggap duplikat (varian produk
//     beda — contoh nyata: "XL BEBAS PUAS 3K" punya 30 varian harga).
//   • Baris yang memang sudah disembunyikan admin (is_hidden=1) tidak
//     disentuh sama sekali.
// Dipanggil: (1) sekali di initDatabase saat boot, (2) di akhir setiap
//   syncProdukDariProvider, (3) tombol admin "🧹 Hapus Produk Duplikat".
// ==========================================================
async function __hargaDedupAll() {
    const rep = { groups: 0, deleted: 0, hidden: 0 };
    try {
        const pending = new Set();
        try {
            (await dbAll(`SELECT DISTINCT produk FROM transactions WHERE status IN ('PENDING','PROCESSING','WAITING_PAYMENT','PAID_UNPROCESSED')`))
                .forEach(r => { if (r && r.produk) pending.add(String(r.produk)); });
        } catch (ePend) {}
        const rows = await dbAll(`SELECT id, code, operator_id, name, cost, is_hidden FROM products ORDER BY id ASC`);
        const groups = new Map(); // key "operator|NAMA|cost" → daftar baris
        for (const r of rows) {
            const key = r.operator_id + '|' + String(r.name || '').trim().toUpperCase() + '|' + (Number(r.cost) || 0);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(r);
        }
        for (const [, list] of groups) {
            const visible = list.filter(r => !r.is_hidden);
            if (visible.length < 2) continue; // hanya 1 (atau 0) yang tampil → tidak ada duplikat terlihat
            rep.groups++;
            // keeper: yang dipakai transaksi berjalan diutamakan, kalau tidak ada → id terkecil
            const keeper = visible.find(r => pending.has(String(r.code))) || visible[0];
            for (const r of visible) {
                if (r.id === keeper.id) continue;
                if (pending.has(String(r.code))) {
                    await dbRun(`UPDATE products SET is_hidden = 1 WHERE id = ?`, [r.id]).catch(() => {});
                    rep.hidden++;
                } else {
                    await dbRun(`DELETE FROM products WHERE id = ?`, [r.id]).catch(() => {});
                    rep.deleted++;
                }
            }
        }
        if (rep.deleted || rep.hidden) console.log(`🧹 [DEDUP] ${rep.groups} grup duplikat dibersihkan: ${rep.deleted} dihapus, ${rep.hidden} disembunyikan (dipakai transaksi berjalan)`);
    } catch (eDedup) { console.warn('⚠️ [DEDUP] gagal (dilewati, tidak berbahaya):', (eDedup && eDedup.message) || eDedup); }
    return rep;
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-04 v9.48): BERSIHKAN OPERATOR/KATEGORI DOBEL
//   + OPERATOR KOSONG (otomatis)
// ----------------------------------------------------------
// Temuan cek DB (permintaan owner "cek apakah ada kategori produk yang
// duplikat"):
//   1. Provider memakai nama "THREE", katalog kanonik memakai "TRI"
//      → di Pulsa ada DUA operator (THREE 27 produk + TRI kosong) =
//      tombol dobel di menu. Digabung: produk THREE pindah ke TRI,
//      operator THREE dihapus.
//   2. Operator tanpa satu pun produk (contoh nyata: XL masaaktif,
//      TRI pulsa sebelum digabung) → tombol menu kosong. Dihapus.
//   3. Produk yatim (operator-nya sudah tidak ada) → dihapus.
// Dipanggil: (1) tiap boot setelah seed, (2) di akhir setiap sync,
//   (3) tombol admin 🧹 Hapus Duplikat. Param internal=true dipakai
//   pemanggil dari dalam sync sendiri (tidak di-guard busy).
// ==========================================================
async function __opKategoriCleanup(internal) {
    const rep = { merged: 0, opsDeleted: 0, prodsDeleted: 0 };
    try {
        if (!internal && __hargaSyncBusy) return rep; // sync sedang jalan → jangan sentuh operator
        // a) THREE → TRI (per kategori; TRI dibuat kalau belum ada)
        const threeOps = await dbAll(`SELECT id, category FROM operators WHERE UPPER(name) = 'THREE'`).catch(() => []);
        for (const t of (threeOps || [])) {
            let tri = await dbGet(`SELECT id FROM operators WHERE UPPER(name) = 'TRI' AND category = ?`, [t.category]).catch(() => null);
            if (!tri) { const rIns = await dbRun(`INSERT INTO operators (name, category) VALUES ('TRI', ?)`, [t.category]); tri = { id: rIns.lastID }; }
            await dbRun(`UPDATE products SET operator_id = ? WHERE operator_id = ?`, [tri.id, t.id]);
            await dbRun(`DELETE FROM operators WHERE id = ?`, [t.id]);
            rep.merged++;
        }
        // b) produk yatim — operator-nya sudah tidak ada
        try { const rOr = await dbRun(`DELETE FROM products WHERE operator_id NOT IN (SELECT id FROM operators)`); if (rOr && rOr.changes) rep.prodsDeleted = rOr.changes; } catch (eOr) {}
        // c) operator kosong — tidak punya satu pun produk → tombol menu kosong
        try { const rEm = await dbRun(`DELETE FROM operators WHERE id NOT IN (SELECT DISTINCT operator_id FROM products)`); if (rEm && rEm.changes) rep.opsDeleted = rEm.changes; } catch (eEm) {}
        if (rep.merged || rep.opsDeleted || rep.prodsDeleted) console.log(`🧹 [OP-CLEANUP] THREE→TRI digabung: ${rep.merged}, operator kosong dihapus: ${rep.opsDeleted}, produk yatim: ${rep.prodsDeleted}`);
    } catch (eOp) { console.warn('⚠️ [OP-CLEANUP] gagal (dilewati, tidak berbahaya):', (eOp && eOp.message) || eOp); }
    return rep;
}

// SYNC UTAMA — ambil daftar harga & upsert produk (tanpa tanda gangguan).
async function syncProdukDariProvider(manual) {
    const rep = { ok: false, fetched: 0, added: 0, updated: 0, skippedKat: 0, perKategori: {}, skippedList: {}, dupSkip: 0, dupDel: 0, dupHide: 0, opMerged: 0, opDeleted: 0, skippedFlazz: 0, skippedBlokir: 0, error: '', durasiMs: 0 };
    const t0 = Date.now();
    if (__hargaSyncBusy) { rep.error = 'Sync sedang berjalan, tunggu sebentar.'; return rep; }
    __hargaSyncBusy = true;
    try {
        const cfg = await __hargaSyncSettings();
        const skipArr = cfg.skip.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
        // 1) fetch daftar harga (endpoint publik — tanpa kredensial H2H)
        const fopts = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(60000) } : {};
        const fres = await fetch(cfg.url, fopts);
        if (!fres.ok) throw new Error('HTTP ' + fres.status + ' dari daftar harga');
        const j = JSON.parse(await fres.text());
        if (!Array.isArray(j) || !j.length || !j[0].kode) throw new Error('Format daftar harga tidak dikenali (bukan array produk)');
        rep.fetched = j.length;
        // 2) data awal: kode produk yang sudah ada (bedakan added vs updated)
        //    🟩 v9.47: + peta byRow (id/is_hidden per kode), + claimed (produk
        //    TERLIHAT yang sudah memegang key operator+nama+harga — dgn begitu
        //    paket yang sama yang dijual provider di beberapa kode TIDAK dibuat
        //    dobel), + kode transaksi berjalan (proteksi hapus).
        const existing = {};
        const byRow = {};
        const claimed = new Map(); // "operator_id|NAMA|cost" → kode kanonik
        const pendingCodes = new Set();
        try { (await dbAll(`SELECT DISTINCT produk FROM transactions WHERE status IN ('PENDING','PROCESSING','WAITING_PAYMENT','PAID_UNPROCESSED')`)).forEach(r => { if (r && r.produk) pendingCodes.add(String(r.produk)); }); } catch (ePend2) {}
        try {
            (await dbAll(`SELECT id, code, operator_id, name, cost, is_hidden FROM products`)).forEach(r => {
                const codeS = String(r.code);
                existing[codeS] = 1;
                byRow[codeS] = r;
                if (r.is_hidden) return; // baris tersembunyi tidak mengunci key
                const k = r.operator_id + '|' + String(r.name || '').trim().toUpperCase() + '|' + (Number(r.cost) || 0);
                if (!claimed.has(k)) claimed.set(k, codeS);
            });
        } catch (e) {}
        // hapus baris duplikat (kode beda, paket sama): kalau dipakai transaksi berjalan → sembunyikan saja
        const __dupRemoveRow = async (codeS) => {
            const row = byRow[codeS];
            if (!row) return;
            if (pendingCodes.has(codeS)) { await dbRun(`UPDATE products SET is_hidden = 1 WHERE id = ?`, [row.id]).catch(() => {}); rep.dupHide++; }
            else { await dbRun(`DELETE FROM products WHERE id = ?`, [row.id]).catch(() => {}); rep.dupDel++; }
            delete byRow[codeS];
        };
        const opCache = {};
        const getOpId = async (name, category) => {
            const key = category + '::' + name;
            if (opCache[key]) return opCache[key];
            let op = await dbGet(`SELECT id FROM operators WHERE name = ? AND category = ?`, [name, category]);
            // 🟩 v9.47 ANTI-OPERATOR-KEMBAR: nama provider "TPG Diamond Free Fire"
            //   harus masuk operator lama "TPG DIAMOND FREE FIRE" — kalau tidak,
            //   sync akan membuat operator baru "DIAMOND FREE FIRE" dan
            //   MENDUPLIKASI seluruh katalog game. Cocokkan dulu dgn nama operator
            //   lama setelah normalisasi (TPG/Top Up Saldo/spasi/kapital dibuang).
            if (!op) {
                const __normOpMerge = (s) => String(s || '').toUpperCase().replace(/TOP UP SALDO\s+/g, '').replace(/TPG\s+/g, '').replace(/\s+/g, ' ').trim();
                const tgtOp = __normOpMerge(name);
                if (tgtOp) {
                    const cands = await dbAll(`SELECT id, name FROM operators WHERE category = ?`, [category]).catch(() => []);
                    const hitOp = (cands || []).find(o => __normOpMerge(o.name) === tgtOp);
                    if (hitOp) op = { id: hitOp.id };
                }
            }
            if (!op) { const r = await dbRun(`INSERT INTO operators (name, category) VALUES (?, ?)`, [name, category]); op = { id: r.lastID }; }
            opCache[key] = op.id;
            return op.id;
        };
        // 3) iterasi semua baris
        let i = 0;
        for (const row of j) {
            i++;
            if (i % 400 === 0) await new Promise(r => setTimeout(r, 30)); // yield (jaga CPU DO)
            const kat = String(row.kategori || '').trim().toUpperCase();
            const mapped = __hargaMapRow(row);
            if (!mapped) { rep.skippedKat++; rep.skippedList[kat] = (rep.skippedList[kat] || 0) + 1; continue; }
            if (skipArr.includes(kat)) { rep.skippedKat++; continue; }
            const code = String(row.kode || '').trim();
            const nama = String(row.keterangan || code).trim();
            const cost = parseInt(String(row.harga || '').replace(/\D/g, ''), 10) || 0;
            /* 🟩 REQ-OWNER (2026-12-05 v10): FLAZZ BCA DIHAPUS dari bot — baris
               FLAZZ dari provider TIDAK PERNAH dibuat lagi (kebal sync manual/
               otomatis/berulang). Toko web sudah difilter di webkuota.js. */
            if (/flazz/i.test(nama) || /flazz/i.test(String((mapped && mapped.operator) || ''))) { rep.skippedFlazz++; continue; }
            /* 🟩 REQ-OWNER (2026-12-11): 40 operator game diblokir — baris provider
               dengan operator di daftar blokir TIDAK PERNAH dibuat lagi (kebal
               sync manual/otomatis/berulang). Toko web juga difilter di webkuota.js. */
            if (HAPUS_OP_HIT(String((mapped && mapped.operator) || ''))) { rep.skippedBlokir++; continue; }
            /* 🟩 REQ-OWNER (2026-12-11 rev.6): baris provider operator GENERIK
               "+MASA AKTIF" (tanpa suffix operator) TIDAK PERNAH dibuat lagi —
               sudah diblokir HAPUS_OP_HIT di atas. Operator PER-OPERATOR
               (+MASA AKTIF XL/TRI/AXIS/INDOSAT) BOLEH sync seperti biasa. */
            if (!code || cost <= 0) continue;
            const st = String(row.status || '1').trim();
            const ada = !!existing[code];
            if (!ada && st !== '1') continue; // produk baru tapi nonaktif → jangan dibuat
            try {
                const opId = await getOpId(mapped.operator, mapped.category);
                // 🟩 v9.47 ANTI-DUPLIKAT: provider menjual paket yang sama di
                //   beberapa kode → kalau key operator+nama+harga sudah dipegang
                //   kode lain (kanonik), baris ini JANGAN dibuat/dobel. Duplikat
                //   lama di DB dihapus (atau disembunyikan kalau dipakai transaksi
                //   berjalan). (v9.59: tidak ada lagi tanda gangguan yg diurus.)
                const dkey = opId + '|' + nama.trim().toUpperCase() + '|' + cost;
                const claimedCode = claimed.get(dkey);
                if (claimedCode && claimedCode !== code) {
                    if (byRow[code]) await __dupRemoveRow(code);
                    rep.dupSkip++;
                    continue;
                }
                if (!claimedCode) claimed.set(dkey, code);
                await dbRun(
                    `INSERT INTO products (operator_id, code, name, cost, description, category, is_hidden) VALUES (?, ?, ?, ?, ?, ?, 0)
                     ON CONFLICT(code) DO UPDATE SET operator_id = excluded.operator_id, name = excluded.name, cost = excluded.cost, description = excluded.description, category = excluded.category`,
                    [opId, code, nama, cost, nama, mapped.category]
                );
                if (ada) rep.updated++; else { rep.added++; existing[code] = 1; }
                rep.perKategori[mapped.category] = (rep.perKategori[mapped.category] || 0) + 1;
                // 🟩 v9.59: status provider TIDAK lagi dipakai menandai apa pun —
                //   produk tetap ada & normal (tanda gangguan dihapus total).
            } catch (eRow) { if (rep.skippedKat < 900000) { /* hitung ringan */ } }
        }
        rep.ok = true;
        // 🟩 v9.47: sapu bersih duplikat sisa di SELURUH tabel products (termasuk
        //   produk lama yang tidak ada di daftar harga provider) — katalog bebas dobel.
        const repDedup = await __hargaDedupAll();
        rep.dupDel += repDedup.deleted;
        rep.dupHide += repDedup.hidden;
        // 🟩 v9.48: rapikan operator dobel (THREE→TRI) & operator kosong setelah sync
        const repOpClean = await __opKategoriCleanup(true);
        rep.opMerged += repOpClean.merged;
        rep.opDeleted += repOpClean.opsDeleted;
        try { await dbRun(`INSERT INTO bot_settings (key, value) VALUES ('sync_harga_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [new Date().toISOString()]); } catch (e) {}
        rep.durasiMs = Date.now() - t0;
        console.log(`✅ [SYNC-HARGA] ${rep.fetched} baris diambil: +${rep.added} baru, ${rep.updated} update (${Math.round(rep.durasiMs / 100) / 10}s)`);
        if (rep.skippedFlazz) console.log(`🚫 [SYNC-HARGA] ${rep.skippedFlazz} baris FLAZZ dilewati (dihapus dari katalog)`);
        if (rep.skippedBlokir) console.log(`🚫 [SYNC-HARGA] ${rep.skippedBlokir} baris operator game blokir dilewati (dihapus dari katalog)`);
    } catch (e) {
        rep.error = (e && e.message) || String(e);
        console.warn('⚠️ [SYNC-HARGA] gagal:', rep.error);
    } finally { __hargaSyncBusy = false; }
    return rep;
}

// TICK per menit — auto-sync produk. Sejak v9.60 DEFAULT MATI (sync hanya
// manual via Panel Admin). Tick ini tinggal no-op kecuali admin sengaja set
// bot_settings 'sync_harga_minutes' > 0. Guard busy mencegah trigger dobel
// (dulu tick dari 2 jalur — cron Workers & interval trx pending — bisa
// sama-sama lolos cek interval di menit yang sama → sync kedua ditolak
// "sedang berjalan" → muncul notip palsu "AUTO-SYNC PRODUK GAGAL").
async function __ppobHargaSyncTick() {
    try {
        if (__hargaSyncBusy) return; // sync masih jalan — jangan trigger lagi (anti dobel)
        const cfg = await __hargaSyncSettings();
        if (!cfg.minutes || cfg.minutes < 1) return; // auto-sync dimatikan (default v9.60)
        if (cfg.last) {
            const lastMs = Date.parse(cfg.last);
            if (!isNaN(lastMs) && (Date.now() - lastMs) < cfg.minutes * 60000) return; // belum due
        }
        // tandai waktu SEKARANG dulu (anti dobel saat tick berikutnya), lalu sync di belakang
        try { await dbRun(`INSERT INTO bot_settings (key, value) VALUES ('sync_harga_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [new Date().toISOString()]); } catch (e) {}
        syncProdukDariProvider(false).then(async (rep) => {
            // v9.60: notip gagal HANYA utk error nyata (jaringan/HTTP/DB).
            //   Kasus "sedang berjalan" = bukan kegagalan → JANGAN kirim notip
            //   (dulu ini sumber notip palsu "AUTO-SYNC PRODUK GAGAL").
            if (!rep.ok) {
                if (/sedang berjalan/i.test(String(rep.error || ''))) return;
                notifyAdmins(`⚠️ <b>AUTO-SYNC PRODUK GAGAL</b>\n📝 ${escapeHtml(rep.error)}`).catch(() => {});
                return;
            }
            if (rep.added || rep.updated || rep.dupDel || rep.dupHide || rep.dupSkip || rep.opMerged || rep.opDeleted) {
                const katTxt = Object.entries(rep.perKategori).map(([k, v]) => `${k}: ${v}`).join(', ');
                await notifyAdmins(
                    `🔄 <b>AUTO-SYNC PRODUK PROVIDER (OTOMATIS)</b>\n\n` +
                    `📥 Baris diambil: <b>${rep.fetched}</b>\n` +
                    `➕ Produk baru: <b>${rep.added}</b>\n🔁 Harga/nama di-update: <b>${rep.updated}</b>\n` +
                    `🧹 Duplikat dibersihkan: <b>${(rep.dupDel || 0) + (rep.dupHide || 0)}</b> (baris dobel dilewati: <b>${rep.dupSkip || 0}</b>)\n` +
                    ((rep.opMerged || rep.opDeleted) ? `🔧 Operator dirapikan: <b>${rep.opMerged}</b> digabung, <b>${rep.opDeleted}</b> kosong dihapus\n` : '') +
                    (katTxt ? `\n📦 Per kategori: ${escapeHtml(katTxt)}\n` : '') +
                    `⏱️ Durasi: ${Math.round(rep.durasiMs / 100) / 10}s\n\n` +
                    `ℹ️ Sync berikutnya otomatis dalam ${cfg.minutes} menit. Tombol manual: Panel Admin → 🔄 Sync Produk Provider.`
                ).catch(() => {});
            }
        }).catch(() => {});
    } catch (e) { console.warn('⚠️ [SYNC-HARGA] tick:', (e && e.message) || e); }
}
try { global.__ppobTickHargaSync = () => Promise.resolve(__ppobHargaSyncTick()).catch(() => {}); } catch (eGg3) { try { globalThis.__ppobTickHargaSync = () => Promise.resolve(__ppobHargaSyncTick()).catch(() => {}); } catch (eGg4) {} }

// LAPORAN SYNC (tombol admin 🔄 Sync Produk Provider)
async function showHargaSyncReport(ctx, rep) {
    if (!rep) { const r = await __hargaSyncSettings(); rep = { ok: false, error: 'Sync belum pernah dijalankan. Klik 🔄 Sync sekarang.', fetched: 0, added: 0, updated: 0, skippedKat: 0, perKategori: {}, durasiMs: 0, last: r.last, minutes: r.minutes }; }
    let text = rep.ok
        ? `✅ <b>SYNC PRODUK PROVIDER SELESAI</b>\n\n`
        : `⚠️ <b>SYNC PRODUK PROVIDER</b>\n\n📝 <i>${escapeHtml(String(rep.error || '-'))}</i>\n\n`;
    text += `📥 Baris diambil: <b>${rep.fetched || 0}</b>\n➕ Produk baru: <b>${rep.added || 0}</b>\n🔁 Update harga/nama: <b>${rep.updated || 0}</b>\n🧹 Duplikat dibersihkan: <b>${(rep.dupDel || 0) + (rep.dupHide || 0)}</b> — baris dobel dilewati: <b>${rep.dupSkip || 0}</b>\n🔧 Operator dirapikan: <b>${(rep.opMerged || 0)}</b> digabung, <b>${(rep.opDeleted || 0)}</b> kosong dihapus\n⏭️ Baris di luar kategori aktif: <b>${rep.skippedKat || 0}</b>\n🚫 Baris operator game blokir: <b>${rep.skippedBlokir || 0}</b>\n`;
    const katTxt = Object.entries(rep.perKategori || {}).map(([k, v]) => `├ ${k}: <b>${v}</b>`).join('\n');
    if (katTxt) text += `\n📦 <b>Produk diproses per kategori:</b>\n${katTxt}\n`;
    const cfg = await __hargaSyncSettings();
    text += `\n⏱️ Durasi: ${Math.round((rep.durasiMs || 0) / 100) / 10}s\n🧭 Auto-sync: <b>${cfg.minutes >= 1 ? 'AKTIF tiap ' + cfg.minutes + ' menit' : 'MATI (default v9.60 — sync manual saja)'}</b>\n🕘 Sync terakhir: <b>${escapeHtml(String(cfg.last || 'belum pernah').slice(0, 19).replace('T', ' '))} UTC</b>\n\n` +
        `ℹ️ Harga jual tetap dihitung dari markup/promo kamu. Produk yang disembunyikan manual <b>tidak</b> diubah. Kategori tagihan/bulk di-skip otomatis (atur via setting <code>sync_harga_skip</code>).`;
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: [[PBTN('🔄 Sync Ulang Sekarang', 'adm:synharga')], [PBTN('🔙 Panel Admin', 'adm:menu')]] } });
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-03 v2): LIVE CHAT CS WEB — BALASAN ADMIN
// ----------------------------------------------------------
// User web kirim pesan lewat tombol 💬 Live Chat CS di toko web →
// admin dapat notip "LIVE CHAT WEB" (dari webkuota.js) → admin
// klik "💬 Balas Chat Web" → ketik balasan → tersimpan ke tabel
// web_cs (sender='cs') → tampil otomatis di chat web user.
// ==========================================================
// 🟩 REQ-OWNER (2026-12-03 v4.5): daftar 10 BALASAN CEPAT DIHAPUS (permintaan
//   owner "jangan 10 angka") — tinggal 1 TOMBOL ANGKA "1" di notip "LIVE CHAT
//   WEB" (tombolnya dibuat di webkuota.js, callback adm:cswebquick_<id>_1)
//   yang isinya teks balasan otomatis. Tombol "💬 Balas Chat Web" (ketik
//   manual) TETAP ADA. Handler menolak nomor selain 1 (cswebquick_2..10).
// 🟩 REQ-OWNER (2026-12-03 v4.4): greeting otomatis chat pertama = teks yang
//   sama persis dengan tombol angka 1.
const CS_QUICK_REPLIES = [
    'hayy kak Ada yang bisa kami bantu?',
];
async function quickCsWebReply(ctx, webUserId, no) {
    const text = CS_QUICK_REPLIES[no - 1];
    if (!text) return ctx.answerCbQuery('Nomor balasan tidak valid!', { show_alert: true });
    try {
        await dbRun(`CREATE TABLE IF NOT EXISTS web_cs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, sender TEXT DEFAULT 'user', text TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`).catch(() => {});
        await dbRun(`INSERT INTO web_cs (user_id, sender, text) VALUES (?, 'cs', ?)`, [webUserId, text]);
    } catch (eIns) {
        return ctx.answerCbQuery('❌ Gagal mengirim balasan cepat: ' + String((eIns && eIns.message) || eIns).slice(0, 120), { show_alert: true });
    }
    await ctx.answerCbQuery('✅ Balasan #' + no + ' terkirim ke user web');
    // Tandai status di notip yang sama (teks plain — aman dari entity HTML):
    try {
        const msg = ctx.callbackQuery && ctx.callbackQuery.message;
        if (msg && typeof msg.text === 'string') {
            await ctx.editMessageText(
                msg.text + '\n\n✅ Balasan cepat #' + no + ' terkirim ke W' + webUserId + ':\n' + text,
                { reply_markup: msg.reply_markup });
        }
    } catch (eEd) { /* notip lama/teredit orang lain — abaikan */ }
}
async function promptCsWebReply(ctx, webUserId) {
    setAdminSession(ctx.from.id, { step: 'await_csweb_reply', csWebUserId: webUserId });
    let info = '';
    let riwayat = '';
    try {
        const u = await dbGet(`SELECT id, phone, name, saldo, is_blocked FROM web_users WHERE id = ?`, [webUserId]);
        if (u) {
            info = `👤 <b>Nama:</b> ${escapeHtml(u.name || 'Pengguna Web')}\n📱 <b>No. HP:</b> <code>${escapeHtml(u.phone)}</code>\n💰 <b>Saldo Web:</b> ${formatRupiah(u.saldo || 0)}${u.is_blocked ? '\n⛔ <b>Status: DIBLOKIR</b>' : ''}`;
        }
        const msgs = await dbAll(`SELECT sender, text, created_at FROM web_cs WHERE user_id = ? ORDER BY id DESC LIMIT 6`, [webUserId]);
        if (msgs && msgs.length) {
            riwayat = '\n━━━━━━━━━━━━━━━━━━━━━━━\n💬 <b>Chat terakhir:</b>\n';
            for (const m of msgs.slice().reverse()) {
                riwayat += `${m.sender === 'cs' ? '🟢 CS' : '🔵 User'}: ${escapeHtml(String(m.text || '').slice(0, 150))}\n`;
            }
        }
    } catch (eInfo) { /* web_users/web_cs belum siap — tetap lanjut */ }
    return safeEdit(ctx, `💬 <b>BALAS LIVE CHAT WEB</b>\n\n🎯 <b>User Web ID:</b> <code>W${webUserId}</code>\n${info}${riwayat}\n━━━━━━━━━━━━━━━━━━━━━━━\nSilakan ketik balasan Anda untuk user web ini. Balasan langsung tampil di layar chat web user.`, { reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'adm:menu')]] } });
}
async function saveCsWebReply(ctx, webUserId, replyText) {
    try {
        await dbRun(`CREATE TABLE IF NOT EXISTS web_cs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, sender TEXT DEFAULT 'user', text TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`).catch(() => {});
        await dbRun(`INSERT INTO web_cs (user_id, sender, text) VALUES (?, 'cs', ?)`, [webUserId, replyText.slice(0, 700)]);
    } catch (eIns) {
        return ctxReplyWithBanner(ctx, `❌ Gagal menyimpan balasan:\n<code>${escapeHtml(String((eIns && eIns.message) || eIns).slice(0, 200))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Panel Admin', 'adm:menu')]] } });
    }
    return ctxReplyWithBanner(ctx, `✅ <b>Balasan terkirim ke chat web!</b>\n\n🎯 <b>User Web ID:</b> <code>W${webUserId}</code>\n📨 <b>Balasan:</b>\n${escapeHtml(replyText)}\n\n🌐 Balasan tampil otomatis di layar Live Chat user (jendela chat terbuka) / muncul saat user buka chat lagi.`, { reply_markup: { inline_keyboard: [[PBTN('💬 Balas Lagi', `adm:cswebreply_${webUserId}`)], [PBTN('🔙 Panel Admin', 'adm:menu')]] } });
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-03 v2): KIRIM INFORMASI KE WEB
// ----------------------------------------------------------
// Admin menulis teks di bot -> tersimpan ke tabel web_info ->
// tampil di tab INFORMASI toko web. Web HANYA menampilkan SATU
// info TERBARU — info baru otomatis MENGGANTIKAN info lama.
// ==========================================================
async function promptWebInfo(ctx) {
    setAdminSession(ctx.from.id, { step: 'await_webinfo_text' });
    return safeEdit(ctx, `📢 <b>KIRIM INFORMASI KE WEB</b>\n\nTulis informasi yang akan tampil di halaman <b>Informasi</b> toko web.\n\n• Web hanya menampilkan <b>SATU info terbaru</b> — info ini otomatis <b>menggantikan</b> info lama (tidak menumpuk ke bawah).\n• Teks boleh beberapa baris.\n\nKetik teks informasinya sekarang:`, { reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'adm:menu_2')]] } });
}
async function saveWebInfo(ctx, infoText) {
    try {
        await dbRun(`INSERT INTO web_info (text, sender) VALUES (?, 'Admin')`, [infoText.slice(0, 1500)]);
    } catch (eIns) {
        await dbRun(`CREATE TABLE IF NOT EXISTS web_info (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, sender TEXT DEFAULT 'Admin', created_at TEXT DEFAULT CURRENT_TIMESTAMP)`).catch(() => {});
        await dbRun(`INSERT INTO web_info (text, sender) VALUES (?, 'Admin')`, [infoText.slice(0, 1500)]);
    }
    return ctxReplyWithBanner(ctx, `✅ <b>Informasi terkirim ke web!</b>\n\n📨 <b>Isi:</b>\n${escapeHtml(infoText)}\n\n🌐 Info ini <b>menggantikan</b> info lama — tampil sebagai info terbaru (satu-satunya) di tab <b>Informasi</b> toko web.`, { reply_markup: { inline_keyboard: [[PBTN('📢 Kirim Lagi', 'adm:webinfo')], [PBTN('🔙 Panel Admin', 'adm:menu_2')]] } });
}

// ==========================================================
// LOGGER & EXPRESS
// ==========================================================
const logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(winston.format.timestamp(), winston.format.printf(({ timestamp, level, message }) => `${timestamp} [BOT][${level.toUpperCase()}]: ${message}`)),
    transports: [new winston.transports.File({ filename: 'bot-dor-error.log', level: 'error' }), new winston.transports.File({ filename: 'bot-dor-combined.log' })]
});
if (process.env.NODE_ENV !== 'production') logger.add(new winston.transports.Console({ format: winston.format.simple() }));

// ==========================================================
// 🟩 FIX-RELAY-H2H — TRANSPORT GET YANG RELAY-AWARE
// ----------------------------------------------------------
// MASALAH AKAR (kasus aktual 2026-12-03, "masih gini"):
//   Kelas OkeConnect di bawah memakai axios.get(). Di Workers,
//   runtime.js memasang axios.defaults.adapter = 'fetch' → request H2H
//   keluar LANGSUNG dari Cloudflare Workers (adapter fetch TIDAK lewat
//   shims/https.js) → IP egress gonta-ganti (104.23.225.116/117) →
//   "IP tidak sesuai @..." — walau relay IP statis hidup & sudah di-
//   whitelist (terbukti via /okec-relay-check?saldo=1 = 200 "Saldo ...").
//   Jadi relay hanya pernah dipakai 🌐 Cek IP Server, TIDAK pernah dipakai
//   💼 Cek Saldo / transaksi / cek status / toko web.
// SOLUSI: semua GET H2H lewat `https` yang di-inject lewat CTX.
//   • Di Workers : https = shims/https.js → host allowlist (okeconnect.com)
//                  otomatis di-rute ke RELAY IP STATIS (shims/egress-relay.js,
//                  transport socket cloudflare:sockets utk URL ber-IP literal).
//   • Di panel/VPS: https = https Node asli → egress = IP VPS itu sendiri
//                  (memang statis). Perilaku lama VPS tidak berubah.
async function __okecHttpGet(urlStr, timeoutMs) {
    return await new Promise((resolve, reject) => {
        try {
            const u = new URL(urlStr);
            const req = https.request({
                hostname: u.hostname,
                port: u.port || 443,
                path: u.pathname + u.search,
                method: 'GET',
                timeout: timeoutMs || 30000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                    'Accept': 'text/plain',
                },
            }, (res) => {
                let data = '';
                res.on('data', (c) => { data += c; });
                // Body tetap dikembalikan walau status 4xx/5xx — pesan error
                // OkeConnect ("IP tidak sesuai @...") penting utk diagnosa.
                res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
            });
            req.on('error', (e) => reject(e));
            req.on('timeout', () => {
                try { req.destroy(); } catch (e2) {}
                reject(new Error('timeout ' + (timeoutMs || 30000) + 'ms (H2H)'));
            });
            req.end();
        } catch (e) { reject(e); }
    });
}

// ==========================================================
// OKECONNECT H2H API
// ==========================================================
class OkeConnect {
    constructor(memberId, pin, password, h2hUrl) {
        this.memberId = memberId || '';
        this.pin = pin || '';
        this.password = password || '';
        this.h2hUrl = h2hUrl || 'https://h2h.okeconnect.com/trx';
        this.isConfigured = !!(memberId && pin && password);
    }

    async requestH2H(produk, nomor, refId, maxRetries = 2) {
        if (!this.isConfigured) return 'R1 OkeConnect belum dikonfigurasi';
        const url = `${this.h2hUrl}?product=${encodeURIComponent(produk)}&dest=${encodeURIComponent(nomor)}&refID=${refId}&memberID=${this.memberId}&pin=${this.pin}&password=${this.password}`;
        let retryCount = 0;
        while (retryCount <= maxRetries) {
            try {
                // 🟩 FIX-RELAY-H2H: lewat https shim (relay IP statis) — BUKAN axios
                //   (adapter fetch axios di Workers keluar langsung, IP gonta-ganti).
                const { body } = await __okecHttpGet(url, 60000);
                let result = String(body || '');
                console.log(`📤 [H2H RAW] ${refId} | Produk=${produk} | Dest=${nomor}`);
                console.log(`   └─ Response: "${result.substring(0, 250)}"`);
                return result;
            } catch (e) {
                retryCount++;
                if (retryCount > maxRetries) {
                    console.warn(`⚠️ [H2H] Timeout/Error untuk ${refId}, anggap PENDING`);
                    return 'P1 Transaksi sedang diproses (timeout)';
                }
                await new Promise(r => setTimeout(r, 3000));
            }
        }
        return 'P1 Transaksi sedang diproses';
    }

    async checkStatus(refId, produk = '', nomor = '') {
        if (!this.isConfigured) return 'R1 OkeConnect belum dikonfigurasi';
        try {
            const url = `${this.h2hUrl}?product=${encodeURIComponent(produk)}&dest=${encodeURIComponent(nomor)}&refID=${refId}&memberID=${this.memberId}&pin=${this.pin}&password=${this.password}`;
            // 🟩 FIX-RELAY-H2H: transport relay-aware (lihat catatan __okecHttpGet)
            const { body } = await __okecHttpGet(url, 10000);
            let result = String(body || '');
            return result;
        } catch (e) {
            return 'P1 Gagal cek status';
        }
    }

    async checkBalance() {
        if (!this.isConfigured) return { success: false, balance: 0, raw: 'OkeConnect belum dikonfigurasi' };
        try {
            let baseUrl = this.h2hUrl || 'https://h2h.okeconnect.com/trx';
            baseUrl = baseUrl.replace(/\/+$/, '');
            if (!baseUrl.endsWith('/balance')) baseUrl = baseUrl + '/balance';
            const url = `${baseUrl}?memberID=${encodeURIComponent(this.memberId)}&pin=${this.pin}&password=${this.password}`;
            // 🟩 FIX-RELAY-H2H: transport relay-aware (lihat catatan __okecHttpGet) —
            //   dulu axios adapter fetch → langsung dari Workers → "IP tidak sesuai".
            const { body } = await __okecHttpGet(url, 15000);
            let responseStr = String(body || '').trim();
            let balance = 0;
            const matchRp = responseStr.match(/rp\.?\s*([\d.,]+)/i);
            const matchSaldo = responseStr.match(/saldo[:\s]*([\d.,]+)/i);
            const matchPlain = responseStr.match(/([\d]{1,3}(?:[.,]\d{3})+)/);
            const matchPure = responseStr.match(/(\d{4,})/);
            if (matchRp) balance = parseInt(matchRp[1].replace(/\D/g, '')) || 0;
            else if (matchSaldo) balance = parseInt(matchSaldo[1].replace(/\D/g, '')) || 0;
            else if (matchPlain) balance = parseInt(matchPlain[1].replace(/\D/g, '')) || 0;
            else if (matchPure) balance = parseInt(matchPure[1].replace(/\D/g, '')) || 0;
            const lower = responseStr.toLowerCase();
            // 🟩 FIX-IP: "IP tidak sesuai @x.x.x.x" = penolakan whitelist (bukan data saldo!)
            const isError = lower.includes('gagal') || lower.includes('pin salah') || lower.includes('password salah') || (lower.includes('member') && lower.includes('tidak ditemukan')) || lower.includes('unauthorized') || /ip\s*tidak\s*(sesuai|daftar|terdaftar)/.test(lower);
            if (isError) return { success: false, balance: 0, raw: responseStr };
            return { success: true, balance, raw: responseStr };
        } catch (e) {
            return { success: false, balance: 0, raw: e.message };
        }
    }

    parseResponse(res) {
        if (!res) return { success: false, status: 'PENDING', message: 'No response', sn: '' };
        let responseStr = '';
        if (typeof res === 'string') {
            responseStr = res;
        } else if (typeof res === 'object') {
            if (res.error) return { success: false, status: 'PENDING', message: res.error, sn: '' };
            if (res.data && typeof res.data === 'string') responseStr = res.data;
            else if (res.message) responseStr = res.message;
            else responseStr = JSON.stringify(res);
        }
        responseStr = String(responseStr).trim();
        const lowerStr = responseStr.toLowerCase();
        const snMatch = responseStr.match(/SN[\s:=\/]*([A-Z0-9\-]{4,})/i);
        let prefixMatch = responseStr.match(/^([SPR])(\d+)[\s\.:;,]+/i);
        let prefix = prefixMatch ? prefixMatch[1].toUpperCase() : '';
        if (!prefix) {
            const prefixMatch2 = responseStr.match(/^([SPR])(\d+)(?=\D)/i);
            if (prefixMatch2) prefix = prefixMatch2[1].toUpperCase();
        }
        if (!prefix) {
            const prefixMatch3 = responseStr.match(/^([SPR])[\s\.:;]+/i);
            if (prefixMatch3) {
                const afterPrefix = responseStr.substring(prefixMatch3[0].length).trim().toLowerCase();
                if (afterPrefix.startsWith('transaksi') || afterPrefix.startsWith('berhasil') || afterPrefix.startsWith('sukses') || afterPrefix.startsWith('gagal') || afterPrefix.startsWith('pending') || afterPrefix.startsWith('proses')) {
                    prefix = prefixMatch3[1].toUpperCase();
                }
            }
        }
        if (prefix === 'S') return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch ? snMatch[1] : '' };
        if (prefix === 'P') return { success: false, status: 'PENDING', message: responseStr.replace(/^P\d*[\s\.:;,]*/, ''), sn: '' };
        if (prefix === 'R') return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        if (snMatch && !/\b(gagal|failed|refund|ditolak|dibatalkan|error|saldo\s+kurang|saldo\s+tidak\s+cukup)\b/i.test(responseStr)) {
            return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch[1] };
        }
        const hasSuccessWord = /\b(sukses|berhasil|success|completed|complete|lunas|done|terkirim|processed|settlement|capture|paid)\b/i.test(responseStr);
        const hasFailedWord  = /\b(gagal|failed|failure|ditolak|dibatalkan|refund|error)\b/i.test(responseStr) || /ip\s*tidak\s*(sesuai|daftar|terdaftar)/i.test(responseStr);
        if (hasSuccessWord && !hasFailedWord) {
            return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch ? snMatch[1] : '' };
        }
        if (/\b(refund|saldo\s+dikembalikan|saldo\s+tidak\s+cukup|saldo\s+habis|saldo\s+kurang|insufficient|invalid\s+pin|pin\s+salah|password\s+salah|unauthorized|member\s+id\s+tidak\s+ditemukan|nomor\s+tujuan\s+salah|tujuan\s+tidak\s+valid|dest\s+tidak\s+valid|transaksi\s+dibatalkan)\b/i.test(responseStr) || /ip\s*tidak\s*(sesuai|daftar|terdaftar)/i.test(responseStr)) {
            return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        }
        if (hasFailedWord && !hasSuccessWord) {
            return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        }
        if (/\b(pending|diproses|sedang\s+diproses|dalam\s+antrian|menunggu|waiting|proses|queue)\b/i.test(responseStr)) {
            return { success: false, status: 'PENDING', message: responseStr.replace(/^P\d*[\s\.:;,]*/, ''), sn: '' };
        }
        return { success: false, status: 'PENDING', message: responseStr, sn: '' };
    }
}

const oke = new OkeConnect(OKEC_MEMBER_ID, OKEC_PIN, OKEC_PASSWORD, OKEC_H2H_URL);

// ==========================================================
// GLOBAL CACHE & CONFIG
// ==========================================================
global.dorPendingDeposits = {};
global.dorProcessedTransactions = new Set();
global.lastCountdownUpdate = new Map();
global.lastBotMessageMap = new Map();
global.botVersionMap = new Map();
global.bannerCache = null;
global.topupExpiredMinutes = 15;
global.autoBackupConfig = { enabled: false, intervalMinutes: 60, lastBackup: 0 };
global.autoBackupTimer = null;
global.referralBonusAmount = 100;
global.chatSchedule = { enabled: false, start: '08:00', end: '22:00' };
global.mustJoinChannel = '';
global.notipChannel = '';
global.isRestoring = false;
global.lastH2HBalance = null;

global.resellerMinTopup = 60000;
global.resellerDiscount = 1;
global.resellerMinTrx = 35;
global.resellerDurationDays = 60;

global.qrisOtomatisEnabled = true;

// === SET PROMO HARGA GLOBAL (potongan utk SEMUA pembelian) ===
global.globalPromo = { enabled: false, type: 'nominal', value: 0 }; // type: 'nominal' | 'persen'

// === VPS EXPIRED ===
global.vpsExpiredDate = null; // ISO string atau null
global.vpsNotifSent = {};      // track notifikasi 7/3/1 hari yang sudah dikirim

// ==========================================================
// SMART AWAIT HELPER
// ==========================================================
const _locks = new Map();
const _queues = new Map();

async function smartAwaitLock(key, fn, { skipIfLocked = true } = {}) {
    if (_locks.get(key)) {
        if (skipIfLocked) return null;
        while (_locks.get(key)) await new Promise(r => setTimeout(r, 50));
    }
    _locks.set(key, true);
    try { return await fn(); } catch (e) { console.error(`[SMART-AWAIT][${key}] Error:`, e.message); return null; }
    finally { _locks.set(key, false); }
}

function smartAwaitQueue(key, fn) {
    const prev = _queues.get(key) || Promise.resolve();
    const next = prev.then(() => fn()).catch(e => { console.error(`[SMART-QUEUE][${key}] Error:`, e.message); return null; });
    _queues.set(key, next);
    return next;
}

const safeAsync = (fn) => Promise.resolve().then(fn).catch(e => console.error(`[SAFE-ASYNC] Error:`, e.message));

    // ==========================================================
    // [SPLIT v5.0] Sub-modul 💳 SUB-MODUL DEPOSIT/TOPUP PPOB (DOR — CASAKU QRIS) -> modules/depositppob.js
    // Dipisah VERBATIM dari ppob.js; di-init di sini agar semua
    // tombol/hook deposit terdaftar & delegator siap dipakai.
    // ==========================================================
    const DEPOSIT_PPOB_MOD = require('./depositppob')({ bot, casakuWebhookHandlers, CASAKU_LICENSE_KEY, CASAKU_QRIS_ID, APIQRIS_API_KEY, APIQRIS_PRIVATE_KEY, APIQRIS_MERCHANT_CODE, https, DBTN, PBTN, SBTN, dbGet, dbRun, dbAll, escapeHtml, formatRupiah, maskSensitiveData, notifyAdmins, notifyChannelTopup, getExpiredWarning, makeShortRef, smartAwaitQueue, smartAwaitLock, ctxReplyWithBanner, safeAsync, telegramSendMessageWithBanner });

    // ==========================================================
    // 🟩 WEB-SALDO: sub-modul kelola SALDO WEB toko webkuota dari bot
    //    (REQ-OWNER "di bot ppob add saldo web") — daftar/cari user web,
    //    tambah & kurangi saldo web + riwayat mutasi + perintah cepat
    //    /websaldo (di bot-ppob.js). Tabel: web_users + web_saldo_logs.
    // ==========================================================
    const WEB_SALDO_MOD = require('./websaldo')({ bot, adminIds, PBTN, DBTN, SBTN, dbGet, dbRun, dbAll, escapeHtml, formatRupiah, ctxReplyWithBanner, safeEdit, setAdminSession, clearAdminSession, showAdminPanel, notifyAdmins });


// ==========================================================
// CONCURRENCY LIMITER FOR H2H REQUESTS
// ==========================================================
global.H2H_CONCURRENCY_LIMIT = 5;
global.activeH2HRequests = 0;
global.h2hWaitQueue = [];

function withH2HLimit(fn) {
    return new Promise((resolve, reject) => {
        const run = async () => {
            global.activeH2HRequests++;
            try {
                const result = await fn();
                resolve(result);
            } catch (e) {
                reject(e);
            } finally {
                global.activeH2HRequests--;
                if (global.h2hWaitQueue.length > 0) {
                    const next = global.h2hWaitQueue.shift();
                    setImmediate(next);
                }
            }
        };
        if (global.activeH2HRequests < global.H2H_CONCURRENCY_LIMIT) {
            run();
        } else {
            global.h2hWaitQueue.push(run);
        }
    });
}

// ==========================================================
// BACKGROUND NOTIFICATION HELPER (Tanpa Banner)
// ==========================================================
async function sendBackgroundNotification(userId, text, extra = {}) {
    const wrapped = wrapBQ(text);
    const finalExtra = { parse_mode: 'HTML', ...extra };
    try {
        const sentMsg = await bot.telegram.sendMessage(userId, wrapped, finalExtra);
        global.lastBotMessageMap.set(userId, sentMsg.message_id);
        return sentMsg;
    } catch (e) {
        console.error(`[BG-NOTIF] Gagal kirim ke ${userId}:`, e.message);
    }
}

// ==========================================================
// HELPER
// ==========================================================
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}
function formatRupiah(n) { return 'Rp ' + (parseInt(n) || 0).toLocaleString('id-ID'); }
function generateRefId() { return `TRX${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`; }
// ==========================================================
// REF TOPUP PENDEK (DOR-XXXXXX)
// ID panjang Casaku (DOR-<uuid>) tetap dipakai internal untuk
// cek-status / cancel / webhook. Yang tampil di notip & notif
// cukup ref pendek 6 karakter ini.
// ==========================================================
function makeShortRef() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa I,O,0,1 biar gak membingungkan
    const used = new Set(Object.values(global.dorPendingDeposits || {}).map(d => d.shortRef).filter(Boolean));
    let out = '';
    do {
        out = '';
        for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    } while (used.has(`DOR-${out}`));
    return `DOR-${out}`;
}
function maskSensitiveData(text, visibleStart = 4, visibleEnd = 3) {
    if (!text) return '[HIDDEN]';
    const str = String(text);
    if (str.length <= (visibleStart + visibleEnd)) return '****';
    return `${str.substring(0, visibleStart)}***${str.substring(str.length - visibleEnd)}`;
}
function maskTokenPLN(token) {
    if (!token) return '****';
    const str = String(token).trim();
    if (str.length <= 10) return '****';
    return `${str.substring(0, 6)}****${str.substring(str.length - 4)}`;
}
// [REFACTOR v3.1] wrapBQ dipindah ke modules/tombol.js
// (versi identik: membersihkan tag blockquote, tidak membungkus).

// ==========================================================
// FORMAT TANGGAL RAPI
// ==========================================================
function formatDateTimeWIB() {
    return new Date().toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

// ==========================================================
// DETEKSI UNREG FAILURE
// ==========================================================
function isUnregFailure(message) {
    if (!message) return false;
    const msg = String(message).toLowerCase();
    const unregPatterns = [
        /unreg/i, /unregist/i, /belum\s*(?:di\s*)?unreg/i, /sudah\s+aktif/i, /paket\s+aktif/i,
        /masih\s+aktif/i, /sudah\s+memiliki/i, /sudah\s+punya/i, /masih\s+punya/i, /terdaftar/i,
        /duplicate/i, /already\s+registered/i, /sudah\s+langganan/i, /masih\s+ada\s+(?:paket|produk)/i,
        /tidak\s+dapat\s+memesan/i, /belum\s+bisa\s+memesan/i, /harus\s+menunggu/i, /masih\s+berlangganan/i,
        /pelanggan\s+(?:telah|sudah)\s+(?:memiliki|punya)/i, /paket\s+(?:sedang|masih)\s+(?:berjalan|berlangsung|aktif)/i,
        /transaksi\s+(?:sama|duplikat)/i, /tidak\s+dapat\s+diproses\s+karena/i, /tidak\s+boleh\s+(?:membeli|memesan)/i
    ];
    return unregPatterns.some(pattern => pattern.test(msg));
}

function getUnregInstructions(operatorName) {
    const opName = (operatorName || '').toUpperCase();
    let unregInfo = '';
    if (opName.includes('TELKOMSEL') || opName.includes('TSEL')) {
        unregInfo = `📲 <b>Cara UNREG (Telkomsel):</b>\n   Ketik: <code>UNREG</code> kirim ke <code>363</code>\n   atau ketik: <code>UNREG[NamaPaket]</code> kirim ke <code>363</code>`;
    } else if (opName.includes('XL')) {
        unregInfo = `📲 <b>Cara UNREG (XL):</b>\n   Ketik: <code>UNREG</code> kirim ke <code>818</code>\n   atau via MyXL App → Active Plan → Unsubscribe`;
    } else if (opName.includes('AXIS')) {
        unregInfo = `📲 <b>Cara UNREG (AXIS):</b>\n   Ketik: <code>UNREG</code> kirim ke <code>818</code>\n   atau via AXISnet App → Active Plan → Unsubscribe`;
    } else if (opName.includes('INDOSAT') || opName.includes('IM3') || opName.includes('IMD')) {
        unregInfo = `📲 <b>Cara UNREG (Indosat):</b>\n   Ketik: <code>UNREG</code> kirim ke <code>363</code>\n   atau via MyIM3 App → Active Package → Unsubscribe`;
    } else if (opName.includes('TRI') || opName.includes('THREE')) {
        unregInfo = `📲 <b>Cara UNREG (Tri):</b>\n   Ketik: <code>UNREG[Spasi]NamaPaket</code> kirim ke <code>234</code>\n   atau via BimaTri App → Paket Aktif → Unsubscribe`;
    } else if (opName.includes('SMARTFREN') || opName.includes('SMART')) {
        unregInfo = `📲 <b>Cara UNREG (Smartfren):</b>\n   Ketik: <code>UNREG</code> kirim ke <code>995</code>\n   atau via MySmartfren App → Active Plan → Unsubscribe`;
    } else if (opName.includes('BY U') || opName.includes('BYU')) {
        unregInfo = `📲 <b>Cara UNREG (by.U):</b>\n   Buka aplikasi by.U → Profile → Pilih Paket → Unsubscribe`;
    } else {
        unregInfo = `📲 <b>Cara UNREG:</b>\n   Cek di aplikasi resmi operator Anda\n   atau ketik <code>UNREG</code> kirim ke pusat layanan operator`;
    }
    return unregInfo;
}

// ==========================================================
// CLEAN H2H MESSAGE
// ==========================================================
function cleanH2HMessage(msg, options = {}) {
    if (!msg) return '';
    let cleaned = String(msg).trim();
    cleaned = cleaned.replace(/^[SPR]\d*[\s\.:;,]*/i, '');
    cleaned = cleaned.replace(/saldo\s*(?:h2h|okeconnect|oke-connect|anda|akun|member|saya|tersisa|current)?\s*[:.]?\s*rp\.?\s*[\d.,]+/gi, '');
    cleaned = cleaned.replace(/saldo\s*(?:h2h|okeconnect|oke-connect|anda|akun|member|saya|tersisa|current)?\s*[:.]?\s*\d{3,}[\d.,]*/gi, '');
    cleaned = cleaned.replace(/balance\s*[:.]?\s*[\d.,]+/gi, '');
    cleaned = cleaned.replace(/sisa\s*saldo\s*[:.]?\s*rp\.?\s*[\d.,]+/gi, '');
    cleaned = cleaned.replace(/member\s*id\s*[:.]?\s*\d+/gi, '');
    cleaned = cleaned.replace(/memberid\s*[:.]?\s*\d+/gi, '');
    cleaned = cleaned.replace(/pin\s*[:.]?\s*\d{4,}/gi, '[PIN HIDDEN]');
    if (options.removeSN) {
        cleaned = cleaned.replace(/sn\s*\/\s*ref\s*[:.]?\s*[A-Z0-9\-]{4,}/gi, '');
        cleaned = cleaned.replace(/sn\s*ref\s*[:.]?\s*[A-Z0-9\-]{4,}/gi, '');
        cleaned = cleaned.replace(/sn\s*\/\s*[:.]?\s*[A-Z0-9\-]{4,}/gi, '');
        cleaned = cleaned.replace(/sn\s*[:.]?\s*[A-Z0-9\-]{6,}/gi, '');
        cleaned = cleaned.replace(/serial\s*(?:number|num)?\s*[:.]?\s*[A-Z0-9\-]{4,}/gi, '');
        cleaned = cleaned.replace(/ref\s*[:.]?\s*[A-Z0-9\-]{8,}/gi, '');
    }
    cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/\s+\./g, '.').replace(/\.\s*\./g, '. ').trim();
    cleaned = cleaned.replace(/^[\.,;:\s]+|[\.,;:\s]+$/g, '').trim();
    if (!cleaned || cleaned.length < 3) {
        return options.removeSN ? 'Pembelian sukses diproses' : 'Transaksi telah diproses';
    }
    return cleaned;
}

// ==========================================================
// AMBIL SALDO H2H
// ==========================================================
async function fetchH2HBalanceInfo() {
    try {
        const result = await oke.checkBalance();
        if (result.success) {
            global.lastH2HBalance = result.balance;
            return { ok: true, text: `💼 <b>Saldo H2H:</b> <code>${formatRupiah(result.balance)}</code>`, balance: result.balance, raw: result.raw };
        }
        return { ok: false, text: `💼 <b>Saldo H2H:</b> <i>Gagal dicek</i>`, balance: 0, raw: result.raw || 'Gagal' };
    } catch (e) {
        return { ok: false, text: `💼 <b>Saldo H2H:</b> <i>Gagal dicek</i>`, balance: 0, raw: e.message };
    }
}

// ==========================================================
// VALIDATOR NOMOR TUJUAN
// ==========================================================
function validateDestination(input, kategori, operatorName, productName) {
    const rawInput = String(input || '').trim();
    const opName = (operatorName || '').toUpperCase();
    const prodName = (productName || '').toUpperCase();
    const digitsOnly = rawInput.replace(/\D/g, '');

    if (kategori === 'pln') {
        if (!digitsOnly) return { valid: false, message: `⚠️ <b>Nomor Meter PLN kosong!</b>` };
        if (digitsOnly.length < 11 || digitsOnly.length > 12) return { valid: false, message: `⚠️ <b>Nomor Meter PLN tidak valid!</b>` };
        if (/[a-zA-Z]/.test(rawInput)) return { valid: false, message: `⚠️ <b>Nomor Meter PLN tidak boleh mengandung huruf!</b>` };
        return { valid: true, cleanValue: digitsOnly };
    }

    if (kategori === 'game') {
        if (prodName.includes('MOBILE LEGENDS') || prodName.includes('MLBB') || opName.includes('MOBILE LEGENDS') || opName.includes('MLBB')) {
            const digitGroups = rawInput.match(/\d+/g);
            if (!digitGroups || digitGroups.length === 0) return { valid: false, message: `⚠️ <b>ID Mobile Legends tidak valid!</b>` };
            if (digitGroups.length >= 2) {
                const idPart = digitGroups[0];
                const serverPart = digitGroups[1];
                if (idPart.length < 6 || idPart.length > 15) return { valid: false, message: `⚠️ <b>ID Mobile Legends tidak valid!</b>` };
                if (serverPart.length < 3 || serverPart.length > 5) return { valid: false, message: `⚠️ <b>Server ID tidak valid!</b>` };
                return { valid: true, cleanValue: `${idPart}${serverPart}` };
            } else {
                const allDigits = digitGroups[0];
                if (allDigits.length < 9 || allDigits.length > 20) return { valid: false, message: `⚠️ <b>ID Mobile Legends tidak valid!</b>` };
                return { valid: true, cleanValue: allDigits };
            }
        }
        if (prodName.includes('FREE FIRE') || opName.includes('FREE FIRE')) {
            if (digitsOnly.length < 8 || digitsOnly.length > 15) return { valid: false, message: `⚠️ <b>ID Free Fire tidak valid!</b>` };
            return { valid: true, cleanValue: digitsOnly };
        }
        if (prodName.includes('PUBG') || opName.includes('PUBG')) {
            if (digitsOnly.length < 9 || digitsOnly.length > 15) return { valid: false, message: `⚠️ <b>ID PUBG Mobile tidak valid!</b>` };
            return { valid: true, cleanValue: digitsOnly };
        }
        if (digitsOnly.length < 6 || digitsOnly.length > 15) return { valid: false, message: `⚠️ <b>ID Game tidak valid!</b>` };
        return { valid: true, cleanValue: digitsOnly };
    }

    if (kategori === 'pulsa' || kategori === 'kuota' || kategori === 'masaaktif') {
        if (!digitsOnly) return { valid: false, message: `⚠️ <b>Nomor HP kosong!</b>` };
        if (!digitsOnly.startsWith('08')) {
            if (digitsOnly.startsWith('62')) return { valid: false, message: `⚠️ <b>Format nomor salah!</b> Gunakan format 08xxxxxxxxxx` };
            return { valid: false, message: `⚠️ <b>Nomor HP tidak valid!</b> Harus diawali 08` };
        }
        if (digitsOnly.length < 10 || digitsOnly.length > 13) return { valid: false, message: `⚠️ <b>Nomor HP tidak valid!</b> Panjang harus 10-13 digit` };
        return { valid: true, cleanValue: digitsOnly };
    }

    if (rawInput.length < 6) return { valid: false, message: `⚠️ <b>Input terlalu pendek!</b>` };
    return { valid: true, cleanValue: rawInput };
}

// [REFACTOR v3.1] ctxReplyWithBanner / telegramSendMessageWithBanner /
// safeEdit (varian PPOB) dipindah ke modules/tombol.js.
// Alias nama lama tersedia di bagian atas modul PPOB ini.

// ==========================================================
// NOTIFIKASI ADMIN & CHANNEL
// ==========================================================
// [SPLIT v4.0] notifyAdmins dipindah VERBATIM ke modules/notipppob.js
async function notifyAdmins(text, extra = {}, strukCb = '') { return NOTIP_PPOB_MOD.notifyAdmins(text, extra, strukCb); }

// [SPLIT v4.0] notifyChannel dipindah VERBATIM ke modules/notipppob.js
async function notifyChannel(text, extra = {}) { return NOTIP_PPOB_MOD.notifyChannel(text, extra); }

// ==========================================================
// ROLE LABEL HELPER
// ==========================================================
// [SPLIT v4.0] getRoleLabel dipindah VERBATIM ke modules/notipppob.js
async function getRoleLabel(userId) { return NOTIP_PPOB_MOD.getRoleLabel(userId); }

// ==========================================================
// NOTIP CHANNEL - PEMBELIAN (Semua Status)
// ==========================================================
// [SPLIT v4.0] notifyChannelPurchase dipindah VERBATIM ke modules/notipppob.js
async function notifyChannelPurchase(data) { return NOTIP_PPOB_MOD.notifyChannelPurchase(data); }

// ==========================================================
// NOTIP CHANNEL - TOPUP (Semua Status)
// ==========================================================
// [SPLIT v4.0] notifyChannelTopup dipindah VERBATIM ke modules/notipppob.js
async function notifyChannelTopup(data) { return NOTIP_PPOB_MOD.notifyChannelTopup(data); }
// ==========================================================
// CETAK STRUK (Notip Channel & Admin)
// showFull=false -> versi publik (tujuan & SN/token disamarkan)
// showFull=true  -> versi admin (lengkap + modal & untung)
// ==========================================================
function buildStrukPembelian(trx, showFull = false) {
    const sep = '══════════════════════════════';
    const thin = '──────────────────────────────';
    const statusEmoji = { SUCCESS: '✅', PENDING: '⏳', FAILED: '❌' }[trx.status] || 'ℹ️';
    const statusText = trx.status === 'PENDING' ? 'DALAM PROSES' : trx.status;
    const date = new Date(trx.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const uName = trx.username ? `@${trx.username}` : (trx.first_name || 'User');
    const nomorTampil = showFull ? String(trx.nomor || '-') : maskSensitiveData(String(trx.nomor || '-'));
    let snLine = '';
    if (trx.sn) {
        const sn = String(trx.sn).trim();
        const snTampil = showFull ? sn : (/^\d{20,}$/.test(sn) ? maskTokenPLN(sn) : maskSensitiveData(sn, 4, 3));
        snLine = ` SN      : ${snTampil}\n`;
    }
    let s = `${sep}\n`;
    s += `      🧾 STRUK PEMBELIAN\n`;
    s += `${sep}\n`;
    s += ` Ref     : ${trx.ref_id}\n`;
    s += ` Tanggal : ${date} WIB\n`;
    s += `${thin}\n`;
    s += ` Produk  : ${trx.produk}\n`;
    s += ` Tujuan  : ${nomorTampil}\n`;
    s += ` Harga   : ${formatRupiah(trx.harga_jual)}\n`;
    s += ` Status  : ${statusEmoji} ${statusText}\n`;
    if (snLine) s += snLine;
    s += `${thin}\n`;
    s += ` User    : ${uName} (${maskSensitiveData(String(trx.user_id))})\n`;
    if (showFull) {
        s += ` Modal   : ${formatRupiah(trx.harga_modal)}\n`;
        s += ` Untung  : ${formatRupiah(trx.untung)}\n`;
        if (trx.saldo_refunded === 1 && trx.status !== 'SUCCESS') s += ` Refund  : Saldo sudah dikembalikan\n`;
    }
    s += `${sep}\n`;
    s += `   Terima kasih atas pesanan\n`;
    s += `   Anda. Simpan struk ini 🙏\n`;
    s += `${sep}`;
    return `<pre>${escapeHtml(s)}</pre>`;
}

// [SPLIT v5.0] buildStrukTopup dipindah VERBATIM ke modules/depositppob.js
function buildStrukTopup(dep, showFull = false) { return DEPOSIT_PPOB_MOD.buildStrukTopup(dep, showFull); }

// [REFACTOR v3.1] loadBannerCache / saveBanner / removeBanner dipindah ke
// modules/banner.js (ppobLoadBannerCache / ppobSaveBanner / ppobRemoveBanner).
// Alias nama lama tersedia di bagian atas modul PPOB ini.

// ==========================================================
// CONFIG HELPERS
// ==========================================================
async function loadTopupExpiredConfig() {
    try { const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'topup_expired'`); if (row && row.value) global.topupExpiredMinutes = parseInt(row.value) || 15; }
    catch (e) { console.error('Load topup expired error:', e.message); }
}
async function saveTopupExpiredConfig(minutes) {
    global.topupExpiredMinutes = minutes;
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('topup_expired', ?, 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='int', updated_at=CURRENT_TIMESTAMP`, [String(minutes)]);
}
async function loadReferralBonusConfig() {
    try { const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'referral_bonus'`); if (row && row.value) global.referralBonusAmount = parseInt(row.value) || 100; }
    catch (e) { console.error('Load referral bonus error:', e.message); }
}
async function saveReferralBonusConfig(amount) {
    global.referralBonusAmount = amount;
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('referral_bonus', ?, 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='int', updated_at=CURRENT_TIMESTAMP`, [String(amount)]);
}

// ==========================================================
// SET PROMO HARGA GLOBAL (potongan utk SEMUA pembelian)
// ==========================================================
async function loadGlobalPromoConfig() {
    try {
        const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'global_promo'`);
        if (row && row.value) {
            const p = JSON.parse(row.value);
            global.globalPromo = { enabled: !!p.enabled, type: p.type === 'persen' ? 'persen' : 'nominal', value: parseFloat(p.value) || 0 };
        }
    } catch (e) { console.error('Load global promo error:', e.message); }
}
async function saveGlobalPromoConfig(promo) {
    global.globalPromo = { enabled: !!promo.enabled, type: promo.type === 'persen' ? 'persen' : 'nominal', value: parseFloat(promo.value) || 0 };
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('global_promo', ?, 'json', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='json', updated_at=CURRENT_TIMESTAMP`, [JSON.stringify(global.globalPromo)]);
}
function getGlobalPromoLabel() {
    const p = global.globalPromo || { enabled: false, type: 'nominal', value: 0 };
    if (!p.enabled || !p.value || p.value <= 0) return '🔴 OFF';
    return p.type === 'persen' ? `🟢 -${p.value}%` : `🟢 -${formatRupiah(p.value)}`;
}
// Hitung potongan promo global dari sebuah harga (maksimal = harga itu sendiri)
function getGlobalPromoPotongan(harga) {
    const p = global.globalPromo;
    if (!p || !p.enabled || !p.value || p.value <= 0) return 0;
    let pot = p.type === 'persen' ? Math.floor(harga * (p.value / 100)) : p.value;
    if (pot > harga) pot = harga;
    return Math.max(0, pot);
}
async function loadChatScheduleConfig() {
    try { const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'chat_schedule'`); if (row && row.value) { const p = JSON.parse(row.value); global.chatSchedule = { enabled: p.enabled || false, start: p.start || '08:00', end: p.end || '22:00' }; } }
    catch (e) { console.error('Load chat schedule error:', e.message); }
}
async function saveChatScheduleConfig(enabled, start, end) {
    global.chatSchedule = { enabled, start, end };
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('chat_schedule', ?, 'json', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='json', updated_at=CURRENT_TIMESTAMP`, [JSON.stringify({ enabled, start, end })]);
}
function getCurrentTimeStr() {
    const now = new Date();
    const jakartaTime = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    return `${String(jakartaTime.getHours()).padStart(2, '0')}:${String(jakartaTime.getMinutes()).padStart(2, '0')}`;
}
function isChatOpen() {
    if (!global.chatSchedule.enabled) return true;
    const now = getCurrentTimeStr();
    const { start, end } = global.chatSchedule;
    return start <= end ? (now >= start && now <= end) : (now >= start || now <= end);
}
async function loadMustJoinChannelConfig() {
    try { const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'must_join_channel'`); if (row && row.value) global.mustJoinChannel = row.value; }
    catch (e) { console.error('Load must join channel error:', e.message); }
}
async function saveMustJoinChannelConfig(channel) {
    global.mustJoinChannel = channel || '';
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('must_join_channel', ?, 'text', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='text', updated_at=CURRENT_TIMESTAMP`, [global.mustJoinChannel]);
}
async function loadNotipChannelConfig() {
    try { const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'notip_channel'`); if (row && row.value) global.notipChannel = row.value; }
    catch (e) { console.error('Load notip channel error:', e.message); }
}
async function saveNotipChannelConfig(channel) {
    global.notipChannel = channel || '';
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('notip_channel', ?, 'text', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='text', updated_at=CURRENT_TIMESTAMP`, [global.notipChannel]);
}
async function checkUserJoinedChannel(userId, force = false) {
    if (!global.mustJoinChannel) return true;
    // [PERF v3.2] cache hasil cek join: API Telegram (getChatMember) tidak dipanggil
    // di setiap klik tombol lagi. Positif (sudah join) di-cache 5 menit, negatif
    // (belum join) hanya 30 detik. Tombol "Saya Sudah Join" memanggil dengan
    // force=true sehingga verifikasinya tetap langsung/real-time.
    try {
        const __jc = global.__ppobJoinCache = global.__ppobJoinCache || new Map();
        if (!force) {
            const c = __jc.get(userId);
            if (c && (Date.now() - c.ts) < (c.joined ? 300000 : 30000)) return c.joined;
        }
        const member = await bot.telegram.getChatMember(global.mustJoinChannel, userId);
        const joined = ['member', 'administrator', 'creator'].includes(member.status);
        __jc.set(userId, { ts: Date.now(), joined });
        if (__jc.size > 5000) { const __now = Date.now(); for (const [k, v] of __jc) { if (__now - v.ts > 600000) __jc.delete(k); } }
        return joined;
    } catch (e) { return false; }
}
async function loadAutoBackupConfig() {
    try { const row = await dbGet(`SELECT * FROM bot_settings WHERE key = 'auto_backup'`); if (row && row.value) { const p = JSON.parse(row.value); global.autoBackupConfig = { enabled: p.enabled || false, intervalMinutes: p.intervalMinutes || 60, lastBackup: p.lastBackup || 0 }; } }
    catch (e) { console.error('Load auto backup config error:', e.message); }
}
async function saveAutoBackupConfig(enabled, intervalMinutes, lastBackup = null) {
    const config = { enabled, intervalMinutes, lastBackup: lastBackup !== null ? lastBackup : global.autoBackupConfig.lastBackup };
    global.autoBackupConfig = config;
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('auto_backup', ?, 'json', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='json', updated_at=CURRENT_TIMESTAMP`, [JSON.stringify(config)]);
}

async function loadBotVersionConfig() {
    // 🟩 [v9.62 FIX-VERSI] versi rilis (versi-bot.json → DEFAULT_BOT_VERSION) SELALU
    //   menang saat boot. Dulu baris DB 'bot_version' nyangkut setelan manual lama
    //   (v9.26) bertahun-tahun karena hanya bisa diubah manual dari panel. Sekarang
    //   tiap boot DB di-sinkronkan ke versi rilis (self-heal). Tombol "Ubah Versi"
    //   di panel tetap berlaku selama sesi berjalan, tapi di boot berikutnya versi
    //   rilis dipakai lagi (konsisten dgn bot buyer yang selalu baca versi-bot.json).
    try {
        const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'bot_version'`);
        const dbVer = (row && row.value) ? String(row.value).trim() : '';
        const fileVer = String(DEFAULT_BOT_VERSION || '').trim();
        if (fileVer && dbVer !== fileVer) {
            await saveBotVersionConfig(fileVer);
            console.log('🏷️ [VERSI] bot_version DB disinkronkan ke versi rilis ' + fileVer + (dbVer ? ' (sebelumnya ' + dbVer + ')' : ' (belum ada)'));
        } else if (dbVer) {
            global.botVersionMap.set('version', dbVer);
        } else {
            global.botVersionMap.set('version', fileVer || DEFAULT_BOT_VERSION);
        }
    } catch (e) { global.botVersionMap.set('version', DEFAULT_BOT_VERSION); }
}
async function saveBotVersionConfig(version) {
    global.botVersionMap.set('version', version);
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('bot_version', ?, 'text', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='text', updated_at=CURRENT_TIMESTAMP`, [version]);
}
function getBotVersion() { return global.botVersionMap.get('version') || DEFAULT_BOT_VERSION; }

// ==========================================================
// QRIS TOGGLE CONFIG HELPERS
// ==========================================================
async function loadQrisToggleConfig() {
    try {
        const oto = await dbGet(`SELECT value FROM bot_settings WHERE key = 'qris_otomatis_enabled'`);
        if (oto?.value !== null && oto?.value !== undefined) global.qrisOtomatisEnabled = parseInt(oto.value) === 1;
        console.log(`✅ QRIS Otomatis: ${global.qrisOtomatisEnabled ? 'ON 🟢' : 'OFF 🔴'}`);
    } catch (e) { console.error('Load qris toggle error:', e.message); }
}
async function saveQrisToggleConfig(key, value) {
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES (?, ?, 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`, [key, String(value ? 1 : 0)]);
    if (key === 'qris_otomatis_enabled') global.qrisOtomatisEnabled = value;
}

// ==========================================================
// VPS EXPIRED CONFIG
// ==========================================================
async function loadVpsExpiredConfig() {
    try {
        const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'vps_expired_date'`);
        global.vpsExpiredDate = (row && row.value) ? row.value : null;
        const notif = await dbGet(`SELECT value FROM bot_settings WHERE key = 'vps_notif_sent'`);
        global.vpsNotifSent = (notif && notif.value) ? JSON.parse(notif.value) : {};
        console.log(`✅ VPS Expired: ${global.vpsExpiredDate || 'Belum diset'}`);
    } catch (e) { console.error('Load vps expired error:', e.message); }
}

async function saveVpsExpiredDate(dateStr) {
    global.vpsExpiredDate = dateStr || null;
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('vps_expired_date', ?, 'text', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='text', updated_at=CURRENT_TIMESTAMP`, [dateStr || '']);
}

async function saveVpsNotifSent(notifObj) {
    global.vpsNotifSent = notifObj;
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES ('vps_notif_sent', ?, 'json', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type='json', updated_at=CURRENT_TIMESTAMP`, [JSON.stringify(notifObj)]);
}

// Hitung sisa waktu VPS expired
function getVpsCountdown() {
    if (!global.vpsExpiredDate) return { active: false, text: 'Belum diset', days: -1, hours: 0, minutes: 0, seconds: 0, expired: false };
    const target = new Date(global.vpsExpiredDate);
    if (isNaN(target.getTime())) return { active: false, text: 'Format tanggal salah', days: -1, expired: false };
    
    const now = new Date();
    const diff = target - now;
    
    if (diff <= 0) {
        return { active: true, text: 'VPS SUDAH EXPIRED!', days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
    }
    
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    
    let text = '';
    if (days > 0) text += `${days} hari `;
    if (hours > 0 || days > 0) text += `${hours} jam `;
    text += `${minutes} menit`;
    
    let status = '🟢 AMAN';
    if (days <= 1) status = '🔴 KRITIS';
    else if (days <= 3) status = '🟡 SEGERA';
    else if (days <= 7) status = '⚠️ HAMPIR';
    
    return { active: true, text, days, hours, minutes, seconds, expired: false, status };
}

// Format tanggal yang ramah baca
function formatVpsDate(dateStr) {
    if (!dateStr) return 'Belum diset';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'Format salah';
        return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    } catch (e) { return dateStr; }
}

// ==========================================================
// RESELLER CONFIG
// ==========================================================
async function loadResellerConfig() {
    try {
        const r1 = await dbGet(`SELECT value FROM bot_settings WHERE key = 'reseller_min_topup'`);
        if (r1?.value) global.resellerMinTopup = parseInt(r1.value) || 60000;
        const r2 = await dbGet(`SELECT value FROM bot_settings WHERE key = 'reseller_discount'`);
        if (r2?.value) global.resellerDiscount = parseFloat(r2.value) || 1;
        const r3 = await dbGet(`SELECT value FROM bot_settings WHERE key = 'reseller_min_trx'`);
        if (r3?.value) global.resellerMinTrx = parseInt(r3.value) || 35;
        const r4 = await dbGet(`SELECT value FROM bot_settings WHERE key = 'reseller_duration_days'`);
        if (r4?.value) global.resellerDurationDays = parseInt(r4.value) || 60;
        console.log(`✅ Reseller Config: MinTopup=${formatRupiah(global.resellerMinTopup)} | Discount=${global.resellerDiscount}% | MinTrx=${global.resellerMinTrx} | Duration=${global.resellerDurationDays} hari`);
    } catch (e) { console.error('Load reseller config error:', e.message); }
}
async function saveResellerSetting(key, value) {
    await dbRun(`INSERT INTO bot_settings (key, value, type, updated_at) VALUES (?, ?, 'int', CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`, [key, String(value)]);
    await loadResellerConfig();
}
async function isUserActiveReseller(userId) {
    const u = await dbGet(`SELECT role, reseller_until FROM users WHERE user_id = ?`, [userId]);
    if (!u) return false;
    if (u.role !== 'reseller') return false;
    if (!u.reseller_until || u.reseller_until < Date.now()) return false;
    return true;
}
// [SPLIT v5.0] checkAndPromoteReseller dipindah VERBATIM ke modules/depositppob.js
async function checkAndPromoteReseller(userId, topupAmount) { return DEPOSIT_PPOB_MOD.checkAndPromoteReseller(userId, topupAmount); }
async function incrementResellerTrx(userId) {
    try {
        const u = await dbGet(`SELECT role, reseller_until FROM users WHERE user_id = ?`, [userId]);
        if (!u) return;
        if (u.role !== 'reseller') return;
        if (!u.reseller_until || u.reseller_until < Date.now()) return;
        await dbRun(`UPDATE users SET reseller_trx_count = COALESCE(reseller_trx_count, 0) + 1 WHERE user_id = ?`, [userId]);
    } catch (e) { }
}

setInterval(() => {
    if (global.isRestoring) return;
    safeAsync(async () => {
        const now = Date.now();
        const expired = await dbAll(`SELECT user_id, reseller_until, reseller_trx_count FROM users WHERE role = 'reseller' AND reseller_until IS NOT NULL AND reseller_until < ?`, [now]);
        if (!expired.length) return;
        for (const r of expired) {
            const minTrx = global.resellerMinTrx;
            const durationMs = global.resellerDurationDays * 24 * 60 * 60 * 1000;
            if ((r.reseller_trx_count || 0) >= minTrx) {
                const newUntil = now + durationMs;
                await dbRun(`UPDATE users SET reseller_until = ?, reseller_started_at = ?, reseller_trx_count = 0 WHERE user_id = ?`, [newUntil, now, r.user_id]);
                await telegramSendMessageWithBanner(r.user_id, `🔄 <b>STATUS RESELLER DIPERPANJANG OTOMATIS!</b>\n\n✅ Anda telah memenuhi <b>${minTrx} transaksi</b>.\n⏳ Berlaku sampai: <b>${new Date(newUntil).toLocaleString('id-ID')}</b>`).catch(()=>{});
            } else {
                await dbRun(`UPDATE users SET role = 'member', reseller_until = NULL, reseller_started_at = NULL, reseller_trx_count = 0 WHERE user_id = ?`, [r.user_id]);
                await telegramSendMessageWithBanner(r.user_id, `⚠️ <b>STATUS RESELLER BERAKHIR</b>\n\n❌ Anda <b>tidak memenuhi</b> minimal <b>${minTrx} transaksi</b>.\n📉 Status Anda kembali menjadi <b>MEMBER</b>.`).catch(()=>{});
            }
        }
    });
}, 3600000); 

// ==========================================================
// INTERVAL: NOTIFIKASI VPS EXPIRED OTOMATIS
// ==========================================================
setInterval(() => {
    if (global.isRestoring) return;
    safeAsync(async () => {
        if (!global.vpsExpiredDate) return;
        const countdown = getVpsCountdown();
        if (!countdown.active) return;
        
        const notifKey = countdown.expired ? 'expired' : `d${countdown.days}`;
        const notifSent = global.vpsNotifSent || {};
        
        let shouldNotify = false;
        let notifType = '';
        
        if (countdown.expired && !notifSent['expired']) {
            shouldNotify = true;
            notifType = 'expired';
        } else if (countdown.days === 7 && !notifSent['d7']) {
            shouldNotify = true;
            notifType = 'd7';
        } else if (countdown.days === 3 && !notifSent['d3']) {
            shouldNotify = true;
            notifType = 'd3';
        } else if (countdown.days === 1 && !notifSent['d1']) {
            shouldNotify = true;
            notifType = 'd1';
        }
        
        if (!shouldNotify) return;
        
        let msg = '';
        if (notifType === 'expired') {
            msg = `🚨 <b>VPS SUDAH EXPIRED!</b> 🚨\n\n` +
                  `📅 <b>Tanggal Expired:</b> ${formatVpsDate(global.vpsExpiredDate)}\n\n` +
                  `⚠️ <b>SEGERA PERPANJANG VPS ANDA!</b>\n` +
                  `Bot akan berhenti jika VPS tidak diperpanjang.\n\n` +
                  `🤖 Bot: @${global.__PPOB_BOT_USERNAME || global.botUsername}`;
        } else if (notifType === 'd7') {
            msg = `⚠️ <b>VPS AKAN EXPIRED 7 HARI LAGI!</b>\n\n` +
                  `📅 <b>Tanggal Expired:</b> ${formatVpsDate(global.vpsExpiredDate)}\n` +
                  `⏳ <b>Sisa Waktu:</b> ${countdown.text}\n\n` +
                  `💡 <i>Segera siapkan perpanjangan VPS.</i>`;
        } else if (notifType === 'd3') {
            msg = `🟡 <b>VPS AKAN EXPIRED 3 HARI LAGI!</b>\n\n` +
                  `📅 <b>Tanggal Expired:</b> ${formatVpsDate(global.vpsExpiredDate)}\n` +
                  `⏳ <b>Sisa Waktu:</b> ${countdown.text}\n\n` +
                  `💡 <i>Jangan lupa perpanjang VPS segera!</i>`;
        } else if (notifType === 'd1') {
            msg = `🔴 <b>VPS AKAN EXPIRED BESOK!</b>\n\n` +
                  `📅 <b>Tanggal Expired:</b> ${formatVpsDate(global.vpsExpiredDate)}\n` +
                  `⏳ <b>Sisa Waktu:</b> ${countdown.text}\n\n` +
                  `🚨 <b>WAKTUNYA PERPANJANG VPS SEKARANG!</b>`;
        }
        
        if (msg) {
            notifSent[notifType] = Date.now();
            await saveVpsNotifSent(notifSent);
            
            for (const adminId of adminIds) {
                try {
                    await bot.telegram.sendMessage(adminId, wrapBQ(msg), { parse_mode: 'HTML' });
                } catch (e) { }
            }
            console.log(`🔔 [VPS NOTIF] Notifikasi ${notifType} terkirim ke ${adminIds.length} admin`);
        }
    });
}, 3600000); // Cek setiap 1 jam

// ==========================================================
// BACKUP & RESTORE DATABASE FUNCTIONS
// ==========================================================
async function createBackupFile(prefix = 'backup') {
    return new Promise(async (resolve, reject) => {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFileName = `${prefix}-${timestamp}.db`;
        const backupFilePath = path.join(BACKUP_DIR, backupFileName);
        try {
            if (!fs.existsSync(DB_FILE)) return reject(new Error('Database utama tidak ditemukan'));
            try { await dbRun(`PRAGMA wal_checkpoint(TRUNCATE)`); } catch (e) { }
            await new Promise(r => setTimeout(r, 300));
            fs.copyFileSync(DB_FILE, backupFilePath);
            const walFile = DB_FILE + '-wal';
            const shmFile = DB_FILE + '-shm';
            if (fs.existsSync(walFile)) fs.copyFileSync(walFile, backupFilePath + '-wal');
            if (fs.existsSync(shmFile)) fs.copyFileSync(shmFile, backupFilePath + '-shm');
            const stats = fs.statSync(backupFilePath);
            if (stats.size === 0) return reject(new Error('Ukuran file backup 0 KB'));
            resolve({ path: backupFilePath, filename: backupFileName });
        } catch (err) { reject(err); }
    });
}

async function performBackup(ctx = null) {
    try {
        const result = await createBackupFile('backup-ppob');
        const stats = fs.statSync(result.path);
        const fileSizeKB = (stats.size / 1024).toFixed(2);
        if (ctx) {
            await ctxReplyWithBanner(ctx, `✅ <b>Backup Database Berhasil!</b>\n\n📂 File: <code>${result.filename}</code>\n💾 Ukuran: ${fileSizeKB} KB`);
            await bot.telegram.sendDocument(ctx.from.id, { source: result.path, filename: result.filename }, { caption: wrapBQ(`📦 <b>Backup Database</b>\n🕐 ${new Date().toLocaleString('id-ID')}\n💾 ${fileSizeKB} KB`), parse_mode: 'HTML' });
        } else {
            // [v7.5 FIX] Notif file auto backup DIHAPUS (permintaan user) — PPOB tidak
            // lagi mengirim file backup ke chat admin. Backup terpusat di GLOBAL BACKUP
            // (panel ADMIN BOT UTAMA, bot utama). File backup lokal tetap dibuat senyap.
            console.log(`💾 [PPOB] Backup lokal dibuat: ${result.filename} (${fileSizeKB} KB) — tanpa notif file (v7.5).`);
        }
        return result;
    } catch (e) {
        if (ctx) await ctxReplyWithBanner(ctx, `❌ <b>Backup Gagal!</b>\n\nError: <code>${escapeHtml(e.message)}</code>`);
        return null;
    }
}

async function performAutoBackup() {
    const result = await performBackup(null);
    if (result) await saveAutoBackupConfig(global.autoBackupConfig.enabled, global.autoBackupConfig.intervalMinutes, Date.now());
    scheduleAutoBackup();
}

function scheduleAutoBackup() {
    // [v7.5 FIX] Auto backup berkala PPOB DIMATIKAN (permintaan user) — modul PPOB
    // tidak lagi membuat & mengirim file backup berkala ke admin. Backup terpusat
    // di GLOBAL BACKUP (panel ADMIN BOT UTAMA, bot utama). Semua path pemanggil
    // (init module, toggle/interval lama) jadi aman tanpa timer.
    if (global.autoBackupTimer) { clearTimeout(global.autoBackupTimer); global.autoBackupTimer = null; }
}

async function restoreDatabase(backupFilePath, ctx) {
    try {
        await ctxReplyWithBanner(ctx, `⏳ <b>Memulai proses restore database...</b>\n\n⚠️ Bot akan restart otomatis setelah selesai.`);
        global.isRestoring = true;
        await closeDatabase();
        const walFile = DB_FILE + '-wal';
        const shmFile = DB_FILE + '-shm';
        try {
            if (fs.existsSync(walFile)) fs.unlinkSync(walFile);
            if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
            if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
        } catch (e) { }
        fs.copyFileSync(backupFilePath, DB_FILE);
        try {
            if (fs.existsSync(walFile)) fs.unlinkSync(walFile);
            if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
        } catch (e) {}
        await ctxReplyWithBanner(ctx, `✅ <b>Restore Database Berhasil!</b>\n\n📂 File backup telah dimuat.\n\n🔄 Bot akan restart dalam <b>3 detik</b>...`);
        setTimeout(() => { process.exit(0); }, 3000);
        return true;
    } catch (e) {
        await ctxReplyWithBanner(ctx, `❌ <b>Restore Gagal!</b>\n\nError: <code>${escapeHtml(e.message)}</code>`);
        try {
            await openDatabase();
            await initDatabase();
            await loadBannerCache();
            await loadAutoBackupConfig();
            await loadTopupExpiredConfig();
            await loadReferralBonusConfig();
            await loadChatScheduleConfig();
            await loadMustJoinChannelConfig();
            await loadNotipChannelConfig();
            await loadPendingDeposits();
            await loadQrisToggleConfig();
            await loadGlobalPromoConfig();
            await loadVpsExpiredConfig();
            await loadRelayRuntimeCfg();
        } catch (e2) { }
        global.isRestoring = false;
        return false;
    }
}

// ==========================================================
// MAIN MENU SENDER
// ==========================================================
// [SPLIT v4.0] sendMainMenu dipindah VERBATIM ke modules/menuppob.js
// 🟩 [v9.81 FIX-NEXT-GAK-PINDAH #1 - AKAR MASALAH] wrapper lama hanya meneruskan
//   `ctx` — argumen HALAMAN (page) dibuang! Akibatnya setiap kali user menekan
//   tombol "➡️ Next" (memanggil sendMainMenu(ctx, 2)) menu yang dirender TETAP
//   HALAMAN 1 → tekan Next terasa "tidak berpindah". Kini page diteruskan.
async function sendMainMenu(ctx, page = 1) { return MENU_PPOB_MOD.sendMainMenu(ctx, page); }

// ==========================================================
// CASAKU
// ==========================================================
// [SPLIT v5.0] casakuRequest dipindah VERBATIM ke modules/depositppob.js
function casakuRequest(endpoint, payload) { return DEPOSIT_PPOB_MOD.casakuRequest(endpoint, payload); }
// [SPLIT v5.0] detectPaymentStatusCasaku dipindah VERBATIM ke modules/depositppob.js
function detectPaymentStatusCasaku(res) { return DEPOSIT_PPOB_MOD.detectPaymentStatusCasaku(res); }
// [SPLIT v5.0] generateCasakuQris dipindah VERBATIM ke modules/depositppob.js
async function generateCasakuQris(amount) { return DEPOSIT_PPOB_MOD.generateCasakuQris(amount); }
// [SPLIT v5.0] checkCasakuPaymentStatus dipindah VERBATIM ke modules/depositppob.js
async function checkCasakuPaymentStatus(trxId) { return DEPOSIT_PPOB_MOD.checkCasakuPaymentStatus(trxId); }
// [SPLIT v5.0] cancelCasakuPayment dipindah VERBATIM ke modules/depositppob.js
async function cancelCasakuPayment(trxId) { return DEPOSIT_PPOB_MOD.cancelCasakuPayment(trxId); }
// [SPLIT v5.0] formatCountdown dipindah VERBATIM ke modules/depositppob.js
function formatCountdown(ms) { return DEPOSIT_PPOB_MOD.formatCountdown(ms); }
function getExpiredWarning(remainingMs) { if (remainingMs <= 0) return { emoji: '🚨', text: 'WAKTU HABIS!', color: '🔴' }; if (remainingMs < 60000) return { emoji: '🚨', text: 'WAKTU HAMPIR HABIS! SEGERA BAYAR!', color: '🔴' }; if (remainingMs < 180000) return { emoji: '⚠️', text: 'Waktu makin singkat, segera bayar!', color: '🟡' }; return { emoji: '⏳', text: 'Selesaikan Pembayaran', color: '🟢' }; }
// ==========================================================
// 🔧 MODIFIED: Hapus <blockquote> yang hardcoded di QR caption
// ==========================================================
// [SPLIT v5.0] buildQrCaptionWithCountdown dipindah VERBATIM ke modules/depositppob.js
function buildQrCaptionWithCountdown(requestedAmount, randomAdminFee, totalAmount, expiresAt, username) { return DEPOSIT_PPOB_MOD.buildQrCaptionWithCountdown(requestedAmount, randomAdminFee, totalAmount, expiresAt, username); }
// [SPLIT v5.0] updatePaymentCountdownMessage dipindah VERBATIM ke modules/depositppob.js
async function updatePaymentCountdownMessage(depositData) { return DEPOSIT_PPOB_MOD.updatePaymentCountdownMessage(depositData); }

// ==========================================================
// SUCCESS DEPOSIT
// ==========================================================
// [SPLIT v5.0] successDeposit dipindah VERBATIM ke modules/depositppob.js
async function successDeposit(userId, amount, refId, method, msgId) { return DEPOSIT_PPOB_MOD.successDeposit(userId, amount, refId, method, msgId); }

// ==========================================================
// INTERVALS
// ==========================================================
// [SPLIT v5.0] interval countdown/checker DOR #1 dipindah VERBATIM ke modules/depositppob.js

// [SPLIT v5.0] interval countdown/checker DOR #2 dipindah VERBATIM ke modules/depositppob.js

// ==========================================================
// SAFETY-NET: Otomatis cek transaksi PENDING yang Stuck
// ==========================================================
// 🟩 MERGE-3BOT: isi interval diberi nama + di-expose ke global agar bisa
//   dipanggil juga oleh cron per-menit Workers (global.__CF_TICK_PPOB).
async function __ppobPendingTrxTick() {
    if (global.isRestoring) return;
    await safeAsync(async () => {
        // 🟩 REQ-OWNER (2026-12-05 v9.60): auto-sync produk default MATI — tick
        //   ini no-op kecuali admin set 'sync_harga_minutes' > 0 (guard busy &
        //   interval ada di dalamnya; sync manual tetap via Panel Admin).
        try { if (typeof __ppobHargaSyncTick === 'function') __ppobHargaSyncTick(); } catch (eSyncTick) {}
        const pendingTrx = await dbAll(`
            SELECT * FROM transactions 
            WHERE (status = 'PENDING' 
                   OR (status = 'FAILED' AND message LIKE '%Timeout%'))
              AND created_at <= datetime('now', '-1 minutes') 
            ORDER BY created_at ASC 
            LIMIT 5
        `);
        if (!pendingTrx.length) return;
        for (const trx of pendingTrx) {
            try {
                const res = await oke.checkStatus(trx.ref_id, trx.produk, trx.nomor);
                const parsed = oke.parseResponse(res);
                if (parsed.status === trx.status) continue;
                const cleanMsg = cleanH2HMessage(parsed.message);
                await updateTransactionStatus(trx.ref_id, parsed.status, parsed.sn || '', cleanMsg);
                // 🟩 FIX v9.61 REFUND DOBEL: dulu guard memakai snapshot
                //   trx.saldo_refunded dari query awal — kalau 2 proses (tick
                //   ini + proses trx/manual/cron Workers) membaca 0 bersamaan
                //   sebelum ada yg menulis 1, KEDUANYA menambah saldo → saldo
                //   user terus bertambah tiap siklus. Sekarang: klaim ATOMIK
                //   di DB (UPDATE ... WHERE saldo_refunded = 0/1) — hanya
                //   proses yg berhasil klaim (changes=1) yang boleh memindah
                //   uang; yang lain otomatis dilewati. Mustahil refund dobel.
                if (parsed.status === 'SUCCESS') {
                    const __undo = await dbRun(`UPDATE transactions SET saldo_refunded = 0, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 1`, [trx.ref_id]);
                    if (__undo && __undo.changes > 0 && !adminIds.includes(trx.user_id)) {
                        await dbRun(`UPDATE users SET saldo = saldo - ? WHERE user_id = ?`, [trx.harga_jual, trx.user_id]);
                    }
                } else if (parsed.status === 'FAILED') {
                    const isAdmin = adminIds.includes(trx.user_id);
                    const __claim = await dbRun(`UPDATE transactions SET saldo_refunded = 1, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 0`, [trx.ref_id]);
                    if (!isAdmin && __claim && __claim.changes > 0) {
                        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [trx.harga_jual, trx.user_id]);
                    }
                }
                await new Promise(r => setTimeout(r, 2000));
            } catch (e) { }
        }
    });
}
global.__ppobTickPendingTrx = () => Promise.resolve(__ppobPendingTrxTick()).catch(() => {});
setInterval(() => { try { __ppobPendingTrxTick(); } catch (e) {} }, 60000);

// ==========================================================
// 🟩 REQ-OWNER (2026-12-04 v9.49): TICK PEMULIHAN BANNER (tiap 2 menit)
// ----------------------------------------------------------
// Keluhan owner: banner diset → tampil → beberapa menit kemudian hilang.
// Penyebab: satu kegagalan kirim/validasi sesaat mematikan cache banner
// (global.bannerCache=null) sampai restart, padahal DB masih menyimpan
// file_id-nya. Tick ini memeriksa: kalau cache MATI padahal DB masih
// punya file_id → muat ulang otomatis → banner balik SENDIRI tanpa
// perlu set ulang / restart. Kalau admin memang menghapus banner
// (file_id NULL di DB) → tick diam, banner tetap mati.
// ==========================================================
async function __ppobBannerRecoverTick() {
    try {
        if (global.bannerCache) return; // banner hidup → tidak ada yg perlu dipulihkan
        const rB = await dbGet(`SELECT file_id FROM bot_settings WHERE key = 'banner'`).catch(() => null);
        if (rB && rB.file_id) await loadBannerCache();
    } catch (eB) {}
}
try { global.__ppobTickBannerRecover = () => Promise.resolve(__ppobBannerRecoverTick()).catch(() => {}); } catch (eTb1) {}
setInterval(() => { try { __ppobBannerRecoverTick(); } catch (eTb2) {} }, 120000);

// [SPLIT v5.0] processDeposit dipindah VERBATIM ke modules/depositppob.js
async function processDeposit(ctx, amount) { return DEPOSIT_PPOB_MOD.processDeposit(ctx, amount); }

// ==========================================================
// HELPER HARGA & SESSION
// ==========================================================
// [PROMO v4.1] Perhitungan harga lengkap: markup -> lalu pilih potongan TERBESAR
// antara promo global vs diskon reseller (rumus lama reseller dipertahankan 100%).
async function hitungHarga(hargaModal, kategori = '', userId = null) {
    const globalSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'global'`);
    const katSet = await dbGet(`SELECT * FROM markup_settings WHERE target = ?`, [kategori]);
    let markupNominal = globalSet?.nominal || 0; let markupPersen = globalSet?.persen || 0;
    if (katSet) { markupNominal = katSet.nominal; markupPersen = katSet.persen; }
    const hargaDasar = hargaModal + markupNominal + Math.ceil(hargaModal * (markupPersen / 100));
    // Opsi 1: potongan promo global (berlaku utk SEMUA user & semua kategori)
    const promoPotongan = getGlobalPromoPotongan(hargaDasar);
    const hargaPromo = Math.max(0, hargaDasar - promoPotongan);
    // Opsi 2: diskon reseller (rumus lama dipertahankan 100%)
    let hargaReseller = null;
    if (userId) {
        const isReseller = await isUserActiveReseller(userId);
        if (isReseller) {
            const discount = global.resellerDiscount || 0;
            if (discount > 0) hargaReseller = Math.floor(hargaDasar * (1 - discount / 100));
        }
    }
    let final = hargaPromo;
    let pakaiReseller = false;
    if (hargaReseller !== null && hargaReseller < hargaPromo) { final = hargaReseller; pakaiReseller = true; }
    return {
        dasar: hargaDasar,
        final,
        promoPotongan,
        hargaReseller,
        pakaiReseller,
        pakaiPromo: !pakaiReseller && promoPotongan > 0
    };
}
async function getHargaJual(hargaModal, kategori = '', userId = null) {
    const h = await hitungHarga(hargaModal, kategori, userId);
    return h.final;
}
const ITEMS_PER_PAGE = 8;
const sessions = new Map();
function setSession(userId, data) { sessions.set(userId, { ...sessions.get(userId), ...data, ts: Date.now() }); }
function getSession(userId) { return sessions.get(userId) || {}; }
function clearSession(userId) { sessions.delete(userId); }
const adminSessions = new Map();
function setAdminSession(userId, data) { adminSessions.set(userId, { ...adminSessions.get(userId), ...data, ts: Date.now() }); }
function getAdminSession(userId) { return adminSessions.get(userId) || {}; }
function clearAdminSession(userId) { adminSessions.delete(userId); }
setInterval(() => { const now = Date.now(); for (const [uid, s] of sessions.entries()) if (now - (s.ts || 0) > 5 * 60 * 1000) sessions.delete(uid); for (const [uid, s] of adminSessions.entries()) if (now - (s.ts || 0) > 3 * 60 * 1000) adminSessions.delete(uid); }, 60 * 1000);

// ==========================================================
// MIDDLEWARE
// ==========================================================
// [MERGER FIX v2.6] ANTI-BENTROK #3: kepemilikan callback PPOB.
// Gate wajib-join PPOB hanya berlaku utk update milik PPOB sendiri,
// tidak lagi mengintersep klik/teks modul VPN/Gmail/OTP.
const __PPOB_EXACT = new Set(['back_menu', 'cancel', 'chat_admin', 'check_join', 'dor_refmenu', 'guide_reseller', 'history', 'noop', 'referral_copy', 'struk_del', 'topup_custom', 'topup_menu']);
const __PPOB_PREFIX = ['adm:', 'beli:', 'cek:', 'dor_batal_topup_', 'dor_topup_direct_', 'kat:', 'op:', 'prod:', 'restore_file_', 'struk:'];
function isPPOBOwnedCbData(d) {
    try {
        if (!d) return false;
        if (__PPOB_EXACT.has(d)) return true;
        return __PPOB_PREFIX.some(p => d.startsWith(p));
    } catch (e) { return false; }
}
earlyGates.push(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== 'private') return next();
    if (ctx.from) {
        // [PERF v3.2] upsert info user kini: (1) TIDAK di-await (dijalankan di
        // background), (2) dibatasi maksimal 1x per 60 detik per user.
        // Dulu: SETIAP klik tombol menulis ke SQLite dulu sebelum handler jalan
        // -> inilah penyebab utama klik terasa lambat/lag.
        try {
            const __uc = global.__ppobUserUpCache = global.__ppobUserUpCache || new Map();
            const __sig = `${ctx.from.username || ''}|${ctx.from.first_name || ''}`;
            const __prev = __uc.get(ctx.from.id);
            if (!__prev) {
                // [PERF v3.2] user pertama kali sejak boot: tetap di-await agar
                // baris user pasti sudah ada sebelum handler /start pertama jalan.
                __uc.set(ctx.from.id, { sig: __sig, ts: Date.now() });
                try { await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name`, [ctx.from.id, ctx.from.username || '', ctx.from.first_name || '']); } catch (err) {}
            } else if (__prev.sig !== __sig || (Date.now() - __prev.ts) > 60000) {
                // user lama: cukup background (tidak menahan klik tombol)
                __uc.set(ctx.from.id, { sig: __sig, ts: Date.now() });
                dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name`, [ctx.from.id, ctx.from.username || '', ctx.from.first_name || '']).catch(() => {});
            }
        } catch (err) {}

        if (!adminIds.includes(ctx.from.id)) {
            try {
                // [PERF v3.2] status blokir di-cache 30 detik (dulu: SELECT DB di
                // setiap klik). Admin memblokir/unblokir berlaku maksimal 30 dtk.
                const __bc = global.__ppobBlockCache = global.__ppobBlockCache || new Map();
                let __bEntry = __bc.get(ctx.from.id);
                if (!__bEntry || (Date.now() - __bEntry.ts) > 30000) {
                    const __row = await dbGet(`SELECT is_blocked, blocked_reason FROM users WHERE user_id = ?`, [ctx.from.id]);
                    __bEntry = { ts: Date.now(), row: __row };
                    __bc.set(ctx.from.id, __bEntry);
                }
                const blockInfo = __bEntry.row;
                if (blockInfo && blockInfo.is_blocked === 1) {
                    const blockMsg = `🚫 <b>AKUN ANDA DIBLOKIR</b>\n\nAnda tidak dapat menggunakan bot ini.\n${blockInfo.blocked_reason ? `\n📝 Alasan: <code>${escapeHtml(blockInfo.blocked_reason)}</code>` : ''}\n\nHubungi admin jika ada pertanyaan.`;
                    if (ctx.callbackQuery) {
                        try { await ctx.answerCbQuery('🚫 Akun diblokir!', { show_alert: true }); } catch (e) {}
                        try { return await ctx.editMessageText(wrapBQ(blockMsg), { parse_mode: 'HTML' }); }
                        catch (e) { return await ctxReplyWithBanner(ctx, blockMsg); }
                    } else {
                        return ctxReplyWithBanner(ctx, blockMsg);
                    }
                }
            } catch (e) { }
        }

        if (global.mustJoinChannel && !adminIds.includes(ctx.from.id)) {
            // [MERGER FIX v2.6] hanya berlaku utk update milik PPOB
            const __ppobOwn = ctx.callbackQuery
                ? isPPOBOwnedCbData(ctx.callbackQuery.data || '')
                : !!(getSession(ctx.from.id) && Object.keys(getSession(ctx.from.id)).length > 0);
            if (!__ppobOwn) return next();
            const joined = await checkUserJoinedChannel(ctx.from.id);
            if (!joined) {
                const channelUsername = global.mustJoinChannel.replace('@', '');
                const text = `🔒 <b>AKSES DITOLAK</b>\n\nAnda belum bergabung dengan channel kami!\nSilakan join channel terlebih dahulu.\n\n📢 <b>Channel:</b> ${escapeHtml(global.mustJoinChannel)}\n\n✅ Setelah join, klik tombol <b>"Saya Sudah Join"</b>.`;
                let kb = [[{ text: '📢 Join Channel', url: `https://t.me/${channelUsername}` }], [SBTN('✅ Saya Sudah Join', 'check_join')]];
                if (ctx.callbackQuery) {
                    try { await ctx.answerCbQuery('🔒 Silakan join channel dulu!', { show_alert: true }); } catch (e) {}
                    try { return await ctx.editMessageText(wrapBQ(text), { parse_mode: 'HTML', reply_markup: { inline_keyboard: kb } }); }
                    catch (e) { return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } }); }
                } else { return ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } }); }
            }
        }
    }
    return next();
});

// ==========================================================
// REFERRAL MENU
// ==========================================================
async function showReferralMenu(ctx) {
    const userId = ctx.from.id;
    const refLink = `https://t.me/${global.__PPOB_BOT_USERNAME || global.botUsername}?start=ref_${userId}`;
    const invitedCount = await dbGet(`SELECT COUNT(*) as total FROM users WHERE referred_by = ?`, [userId]);
    const totalEarned = await dbGet(`SELECT COALESCE(SUM(bonus), 0) as total FROM referral_earnings WHERE referrer_id = ?`, [userId]);
    const totalTrxByRef = await dbGet(`SELECT COUNT(*) as total FROM referral_earnings WHERE referrer_id = ?`, [userId]);
    const text = `🎁 <b>PROGRAM AJAK TEMAN</b>\n\n💰 <b>Bonus per Transaksi Teman:</b> ${formatRupiah(global.referralBonusAmount)}\n📝 Bonus diberikan <b>SETIAP KALI</b>\n👥 Teman Anda melakukan pembelian sukses!\n\n━━━━━━━━━━━━━━━━━━━━━━━\n📊 <b>Statistik Referral Anda:</b>\n├ 👥 Total Teman Diajak: <b>${invitedCount?.total || 0}</b>\n├ 🔄 Total Transaksi Teman: <b>${totalTrxByRef?.total || 0}</b>\n└ 💵 Total Bonus Diperoleh: <b>${formatRupiah(totalEarned?.total || 0)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n🔗 <b>Link Referral Anda:</b>\n<code>${refLink}</code>`;
    let kb = [[PBTN('📋 Salin Link Referral', 'referral_copy')], [PBTN('🔙 Menu Utama', 'back_menu')]];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}

// ==========================================================
// PANDUAN RESELLER
// ==========================================================
async function showResellerGuide(ctx) {
    const userId = ctx.from.id;
    const user = await dbGet(`SELECT role, reseller_until, reseller_trx_count FROM users WHERE user_id = ?`, [userId]);
    let statusText = '👤 MEMBER';
    if (user?.role === 'reseller' && user.reseller_until > Date.now()) {
        const sisaHari = Math.ceil((user.reseller_until - Date.now()) / (24*60*60*1000));
        statusText = `💎 RESELLER AKTIF\n📊 Trx: <b>${user.reseller_trx_count || 0}/${global.resellerMinTrx}</b>\n⏳ Sisa: <b>${sisaHari} hari</b>`;
    }
    const text = `💎 <b>PANDUAN RESELLER</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `<b>Status Anda Saat Ini:</b>\n${statusText}\n` +
        `🎁 <b>Keuntungan Menjadi Reseller:</b>\n` +
        `✅ Mendapat diskon <b>${global.resellerDiscount}%</b> untuk SEMUA produk.\n\n` +
        `🚀 <b>Cara Menjadi Reseller:</b>\n` +
        `Lakukan TopUp saldo minimal <b>${formatRupiah(global.resellerMinTopup)}</b> (sekali topup).\n` +
        `Status Reseller aktif selama <b>${global.resellerDurationDays} hari</b>.\n\n` +
        `🔄 <b>Perpanjang Otomatis:</b>\n` +
        `Jika Anda berhasil melakukan <b>${global.resellerMinTrx} transaksi sukses</b> selama masa aktif, status reseller akan <b>otomatis diperpanjang</b> gratis!\n\n` +
        `⚠️ <b>Peringatan:</b>\n` +
        `Jika dalam masa aktif tidak mencapai <b>${global.resellerMinTrx} transaksi</b>, status akan kembali menjadi Member biasa.\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    let kb = [[PBTN('🏧 TopUp Saldo Sekarang', 'topup_menu')], [PBTN('🔙 Menu Utama', 'back_menu')]];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}
async function showReferralList(ctx, page = 1) {
    const ITEMS_PER_PAGE_REF = 5;
    const countRow = await dbGet(`SELECT COUNT(*) as total FROM users WHERE user_id IN (SELECT DISTINCT referred_by FROM users WHERE referred_by IS NOT NULL)`);
    const total = countRow?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE_REF));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const offset = (currentPage - 1) * ITEMS_PER_PAGE_REF;
    const referrers = await dbAll(`SELECT u.user_id, u.username, u.first_name, (SELECT COUNT(*) FROM users r WHERE r.referred_by = u.user_id) as total_invited, (SELECT COUNT(*) FROM referral_earnings re WHERE re.referrer_id = u.user_id) as total_trx, (SELECT COALESCE(SUM(bonus), 0) FROM referral_earnings re WHERE re.referrer_id = u.user_id) as total_bonus FROM users u WHERE u.user_id IN (SELECT DISTINCT referred_by FROM users WHERE referred_by IS NOT NULL) ORDER BY total_bonus DESC LIMIT ? OFFSET ?`, [ITEMS_PER_PAGE_REF, offset]);
    let text = `📋 <b>DAFTAR REFERRAL USER</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    if (referrers.length === 0) { text += `📭 <i>Belum ada user yang melakukan referral.</i>\n`; }
    else { for (let i = 0; i < referrers.length; i++) { const r = referrers[i]; const num = offset + i + 1; const uName = r.username ? `@${r.username}` : escapeHtml(r.first_name || 'User'); text += `<b>${num}.</b> ${uName} (<code>${r.user_id}</code>)\n   👥 Teman Diajak: <b>${r.total_invited}</b> | 🔄 Trx: <b>${r.total_trx}</b>\n   💰 Total Bonus: <b>${formatRupiah(r.total_bonus)}</b>\n\n`; } }
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n📄 Halaman ${currentPage}/${totalPages} | Total: ${total} referrer`;
    let btnList = [];
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:referral_list_${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:referral_list_${currentPage + 1}`));
    if (totalPages > 1) btnList.push(navRow);
    btnList.push([PBTN('🔄 Refresh', 'adm:referral_list')]);
    btnList.push([PBTN('🔙 Panel Admin', 'adm:menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showReferralBonusMenu(ctx) {
    const current = global.referralBonusAmount;
    const text = `🎁 <b>ATUR BONUS REFERRAL</b>\n\nBonus saat ini: <b>${formatRupiah(current)}</b>\n\n⚠️ Bonus diberikan ke referrer <b>SETIAP KALI</b> teman yang diajak melakukan pembelian sukses.\n\nPilih nominal bonus:`;
    const btnList = [
        [PBTN(current === 50 ? '✅ Rp50' : 'Rp50', 'adm:referral_set_50'), PBTN(current === 100 ? '✅ Rp100' : 'Rp100', 'adm:referral_set_100'), PBTN(current === 200 ? '✅ Rp200' : 'Rp200', 'adm:referral_set_200')],
        [PBTN(current === 500 ? '✅ Rp500' : 'Rp500', 'adm:referral_set_500'), PBTN(current === 1000 ? '✅ Rp1.000' : 'Rp1.000', 'adm:referral_set_1000')],
        [PBTN('🔙 Panel Admin', 'adm:menu_2')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showChatScheduleMenu(ctx) {
    const { enabled, start, end } = global.chatSchedule;
    const status = enabled ? `✅ AKTIF (${start} - ${end} WIB)` : '❌ NONAKTIF';
    const text = `⏰ <b>ATUR JAM LIVE CHAT</b>\n\n📊 <b>Status:</b> ${status}\n\nPilih opsi di bawah:`;
    let btnList = [
        enabled ? [DBTN('🔴 Matikan Jam Live Chat', 'adm:chat_off')] : [SBTN('🟢 Aktifkan Jam Live Chat', 'adm:chat_on')],
        [PBTN(`⏰ Atur Jam Mulai (${start})`, 'adm:chat_set_start')],
        [PBTN(`⏰ Atur Jam Selesai (${end})`, 'adm:chat_set_end')],
        [PBTN('🔙 Kembali', 'adm:menu_2')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showJoinChannelMenu(ctx) {
    const current = global.mustJoinChannel;
    const status = current ? `✅ ${escapeHtml(current)}` : '❌ Tidak diatur';
    const text = `📢 <b>SET CHANNEL WAJIB JOIN</b>\n\n📊 <b>Status:</b> ${status}\n\n⚠️ <b>Pastikan bot sudah jadi admin di channel!</b>`;
    let btnList = [];
    if (current) btnList.push([DBTN('🔴 Matikan Wajib Join', 'adm:joinchannel_off')]);
    btnList.push([PBTN('✏️ Set Channel Wajib Join', 'adm:joinchannel_set')]);
    btnList.push([PBTN('🔙 Panel Admin', 'adm:menu_2')]);
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showNotipChannelMenu(ctx) {
    const current = global.notipChannel;
    const status = current ? `✅ ${escapeHtml(current)}` : '❌ Tidak diatur';
    const text = `📣 <b>SET CHANNEL NOTIP</b>\n\n📊 <b>Status:</b> ${status}\n\n⚠️ <b>Pastikan bot sudah jadi admin di channel!</b>`;
    let btnList = [];
    if (current) btnList.push([DBTN('🔴 Matikan Channel Notip', 'adm:notipchannel_off')]);
    btnList.push([PBTN('✏️ Set Channel Notip', 'adm:notipchannel_set')]);
    if (current) btnList.push([PBTN('🧪 Tes Kirim Notip ke Channel', 'adm:notip_test')]);
    btnList.push([PBTN('🔙 Panel Admin', 'adm:menu_2')]);
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// COMMANDS
// ==========================================================
global.ppobStartHandler = async (ctx) => {
    await ctx.deleteMessage().catch(() => {});
    const text = ctx.message.text || '';
    const parts = text.split(/\s+/);
    if (parts.length > 1 && parts[1].startsWith('ref_')) {
        const referrerId = parseInt(parts[1].replace('ref_', ''));
        const newUserId = ctx.from.id;
        if (referrerId && referrerId !== newUserId) {
            await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username, first_name=excluded.first_name`, [newUserId, ctx.from.username || '', ctx.from.first_name || '']);
            const referrer = await dbGet(`SELECT user_id FROM users WHERE user_id = ?`, [referrerId]);
            if (referrer) {
                const existingUser = await dbGet(`SELECT referred_by FROM users WHERE user_id = ?`, [newUserId]);
                if (!existingUser?.referred_by) {
                    await dbRun(`UPDATE users SET referred_by = ? WHERE user_id = ?`, [referrerId, newUserId]);
                    await telegramSendMessageWithBanner(referrerId, `🎉 <b>TEMAN BARU MENDAFTAR!</b>\n\n👤 Seseorang telah bergabung menggunakan link referral Anda!\n💰 Anda akan mendapat bonus <b>${formatRupiah(global.referralBonusAmount)}</b> setiap kali teman ini melakukan pembelian sukses.\n\n♻️ Bonus berlaku SETERUSNYA!`).catch(() => {});
                }
            }
        }
    }
    // 🟩 APK-TOKO (2026-12-25): deep-link dari APLIKASI TOKOPULSA —
    //   tombol "Beli" di APK membuka t.me/<bot>?start=beli_<kode>.
    //   Tampilkan kartu produk + tombol langsung ke alur beli bawaan
    //   (callback prod:<id> → promptDestination — sama seperti di menu bot).
    //   Return true = sudah dijawab (bot-ppob.js TIDAK menampilkan menu lagi).
    if (parts.length > 1 && parts[1].startsWith('beli_')) {
        const kode = parts[1].slice(5).trim();
        try {
            if (!kode) return true;
            const prod = await dbGet(`SELECT p.id, p.code, p.name, p.cost, p.description, o.name AS op_name, o.category
                FROM products p JOIN operators o ON p.operator_id = o.id
                WHERE UPPER(p.code) = UPPER(?) LIMIT 1`, [kode]);
            if (!prod) {
                await ctx.reply(
                    `❌ Produk dengan kode <code>${escapeHtml(kode)}</code> tidak ditemukan.\n\n💡 Produk mungkin sudah diganti admin — buka menu utama untuk daftar terbaru.`,
                    { parse_mode: 'HTML' }
                ).catch(() => {});
                return true;
            }
            const hInfo = await hitungHarga(prod.cost, prod.category);
            const hargaTxt = hInfo.pakaiPromo
                ? `<s>${formatRupiah(hInfo.dasar)}</s> ${formatRupiah(hInfo.final)} 🏷️`
                : formatRupiah(hInfo.final);
            const kb = [
                [PBTN('🛒 Beli Sekarang', `prod:${prod.id}`)],
                [PBTN('🔙 Menu Utama', 'back_menu')],
            ];
            await ctx.reply(
                `🛒 <b>DARI APLIKASI TOKOPULSA</b>\n\n` +
                `📦 <b>${escapeHtml(prod.name)}</b>\n` +
                `🏷️ Kode: <code>${escapeHtml(prod.code)}</code>\n` +
                `🏪 Operator: ${escapeHtml(prod.op_name || '-')}\n` +
                (prod.description ? `📝 ${escapeHtml(prod.description)}\n` : '') +
                `💰 Harga: ${hargaTxt}\n\n` +
                `👇 Tap tombol di bawah, lalu masukkan nomor tujuan.`,
                { parse_mode: 'HTML', reply_markup: { inline_keyboard: kb }, disable_web_page_preview: true }
            ).catch(() => {});
            return true;
        } catch (eBeli) {
            console.error('[PPOB] start beli_ error:', (eBeli && eBeli.message) || eBeli);
            return false; // gagal → biarkan menu utama tampil sebagai fallback
        }
    }
    return;
};
// 🟩 MERGE-3BOT: expose menu utama PPOB — dipakai /start & /menu di bot-ppob.js
//   (bot ke-3 berdiri sendiri: /start langsung membuka MENU PPOB, tanpa HUB).
global.ppobShowMainMenu = async (ctx) => { clearSession(ctx.from.id); clearAdminSession(ctx.from.id); return await sendMainMenu(ctx); };

// ==========================================================
// CALLBACK QUERY HANDLER
// ==========================================================
// 🟩 [v9.80] dispatcher callback diekstrak jadi fungsi bernama — selain
//   dipakai bot.on('callback_query') (tombol inline lama di pesan-pesan lama
//   tetap jalan), dispatcher ini JUGA dipanggil rkSynthCb() utk menjalankan
//   aksi panel admin/chat/apk dari TEKS tombol reply keyboard (v9.80).
async function __ppobCbDispatch(ctx, next) {
    const data = ctx.callbackQuery.data;
    const userId = ctx.from.id;
    const isAdmin = adminIds.includes(userId);
    try {
        if (data === 'noop') return await ctx.answerCbQuery();
        if (data === 'check_join') {
            if (!global.mustJoinChannel) { await ctx.answerCbQuery(); return sendMainMenu(ctx); }
            const joined = await checkUserJoinedChannel(userId, true); // [PERF v3.2] force cek langsung
            if (joined) { await ctx.answerCbQuery('✅ Terima kasih sudah join!', { show_alert: false }); await ctx.deleteMessage().catch(() => {}); return sendMainMenu(ctx); }
            else { return ctx.answerCbQuery('❌ Anda belum join channel! Silakan join dulu.', { show_alert: true }); }
        }
        if (data === 'chat_admin') {
            await ctx.answerCbQuery();
            if (!isChatOpen()) { let kbClosed = [[PBTN('🔙 Menu Utama', 'back_menu')]]; return safeEdit(ctx, `🚫 <b>LIVE CHAT DITUTUP</b>\n\n🙏 <b>Live chat sedang di luar jam operasional.</b>\n\n⏰ <b>Jam Operasional:</b> ${global.chatSchedule.start} - ${global.chatSchedule.end} WIB`, { reply_markup: { inline_keyboard: kbClosed } }); }
            setSession(userId, { step: 'await_chat_to_admin' });
            let kb = [[DBTN('❌ Batal', 'back_menu')]];
            return safeEdit(ctx, `💬 <b>LIVE CHAT ADMIN</b>\n\n💬 Silakan ketik pesan yang ingin Anda kirim ke Admin.\n⏰ <b>Jam Operasional:</b> ${global.chatSchedule.start} - ${global.chatSchedule.end} WIB`, { reply_markup: { inline_keyboard: kb } });
        }
        if (data === 'dor_refmenu') { await ctx.answerCbQuery(); return rkReferralMenu(ctx); }
        // 🟩 REQ-OWNER (2026-12-11): handler 'apk_download' DIHAPUS — tombol
        //   "📱 Download APK" dihapus dari menu bot; install aplikasi kini
        //   lewat tombol "Install App" (PWA) di tab Info halaman web.
        if (data === 'guide_reseller') { await ctx.answerCbQuery(); return rkResellerGuide(ctx); }
        if (data === 'referral_copy') { const refLink = `https://t.me/${global.__PPOB_BOT_USERNAME || global.botUsername}?start=ref_${userId}`; await ctx.answerCbQuery('Link disalin!'); await ctx.reply(refLink).catch(() => {}); return; }
        
        // === TOPUP MENU ===
        if (data === 'topup_menu') {
            await ctx.answerCbQuery();
            // 🟩 [v9.80] menu topup kini REPLY KEYBOARD berwarna (rkTopupMenu)
            return rkTopupMenu(ctx);
        }
        
        // === TOPUP DIRECT ===
        if (data.startsWith('dor_topup_direct_')) {
            if (!global.qrisOtomatisEnabled) {
                return ctx.answerCbQuery('🔴 QRIS Otomatis sedang dinonaktifkan!', { show_alert: true });
            }
            // 🟩 MERGE-3BOT FIX: dulu parseInt(data.split('_')[2]) -> selalu NaN
            //   utk callback "dor_topup_direct_5000" (index 2 = "direct") sehingga
            //   tombol QRIS otomatis selalu menjawab "❌ Nominal tidak valid!".
            //   Bug bawaan BOT-DIGITAL BUYER V02 — kini ambil segmen TERAKHIR.
            const amount = parseInt(data.split('_').pop(), 10);
            if (isNaN(amount) || amount < 1) return ctx.answerCbQuery('❌ Nominal tidak valid!', { show_alert: true });
            await ctx.answerCbQuery('Memproses...');
            if (isAdmin) { await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [amount, userId]); const user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]); let kb = [[PBTN('🔙 Menu Utama', 'back_menu')]]; return safeEdit(ctx, `✅ <b>TopUp Berhasil (Admin)</b>\n\n💸 Nominal: ${formatRupiah(amount)}\n💰 Saldo Sekarang: <b>${formatRupiah(user.saldo)}</b>`, { reply_markup: { inline_keyboard: kb } }); }
            return await processDeposit(ctx, amount);
        }
        
        // === TOPUP CUSTOM ===
        if (data === 'topup_custom') {
            if (!global.qrisOtomatisEnabled) {
                return ctx.answerCbQuery('🔴 QRIS Otomatis sedang dinonaktifkan!', { show_alert: true });
            }
            setSession(userId, { step: 'await_topup_amount' }); await ctx.answerCbQuery(); let kb = [[DBTN('❌ Batal', 'topup_menu')]]; return safeEdit(ctx, `✍️ <b>INPUT NOMINAL TOPUP</b>\n\nKetik nominal topup (Min Rp1).\nContoh: <code>15000</code>\n\nKetik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: kb } });
        }
        
        // === CETAK STRUK (Notip Channel & Admin) ===
        if (data.startsWith('struk:')) {
            const tipe = data.charAt(6);
            const ref = data.slice(8);
            const isPrivateChat = ctx.chat?.type === 'private';
            const showFull = isPrivateChat && adminIds.includes(userId);
            let strukText = '';
            try {
                if (tipe === 'p') {
                    const trx = await dbGet(`SELECT t.*, u.username, u.first_name FROM transactions t LEFT JOIN users u ON u.user_id = t.user_id WHERE t.ref_id = ?`, [ref]);
                    if (!trx) return ctx.answerCbQuery('⚠️ Struk tidak ditemukan!', { show_alert: true });
                    strukText = buildStrukPembelian(trx, showFull);
                } else {
                    const dep = await dbGet(`SELECT * FROM pending_deposits WHERE short_ref = ? OR unique_code = ?`, [ref, ref]);
                    if (!dep) return ctx.answerCbQuery('⚠️ Struk tidak ditemukan!', { show_alert: true });
                    strukText = buildStrukTopup(dep, showFull);
                }
            } catch (e) {
                return ctx.answerCbQuery('⚠️ Gagal mencetak struk!', { show_alert: true });
            }
            await ctx.answerCbQuery('🖨️ Mencetak struk...');
            let kbStruk = [];
            if (showFull) kbStruk.push([DBTN('🗑️ Hapus Struk', 'struk_del')]);
            // 🟩 FIX-BUKABOT (v9.55): struk PPOB di grup/channel → tombol buka BOT PPOB
            if (!isPrivateChat && (global.ppobBotUrl || global.botUrl)) kbStruk.push([{ text: '🤖 Buka Bot', url: global.ppobBotUrl || global.botUrl }]);
            const sentStruk = await ctx.reply(wrapBQ(strukText), { parse_mode: 'HTML', ...(kbStruk.length ? { reply_markup: { inline_keyboard: kbStruk } } : {}) }).catch(() => null);
            if (sentStruk && isPrivateChat) global.lastBotMessageMap.set(userId, sentStruk.message_id);
            return;
        }

        if (data === 'struk_del') {
            await ctx.answerCbQuery('🗑️ Struk dihapus');
            return ctx.deleteMessage().catch(() => {});
        }
        
        if (data.startsWith('dor_batal_topup_')) {
            const trxId = data.replace('dor_batal_topup_', '');
            
            // ✅ Ambil info sebelum di-delete untuk notip channel
            const cancelData = global.dorPendingDeposits[trxId];
            if (cancelData) {
                try {
                    const cancelUser = await dbGet(`SELECT username, first_name FROM users WHERE user_id = ?`, [cancelData.userId]);
                    const cancelUName = cancelUser?.username ? `@${cancelUser.username}` : escapeHtml(cancelUser?.first_name || 'User');
                    await notifyChannelTopup({
                        userId: cancelData.userId,
                        uName: cancelUName,
                        amount: cancelData.originalAmount,
                        type: 'otomatis',
                        refId: cancelData.shortRef || trxId,
                        status: 'cancelled',
                        fee: cancelData.fee,
                        totalBayar: cancelData.amount,
                        saldoAkhir: null
                    });
                } catch (e) {}
            }
            
            // 🟩 MERGE-3BOT: batal sesuai gateway tagihan (apiqris/casaku)
            try {
                if (cancelData && cancelData.gateway === 'apiqris' && DEPOSIT_PPOB_MOD && typeof DEPOSIT_PPOB_MOD.cancelApiqrisPayment === 'function') await DEPOSIT_PPOB_MOD.cancelApiqrisPayment(trxId).catch(() => {});
                else await cancelCasakuPayment(trxId).catch(() => {});
            } catch (e) {}
            await ctx.deleteMessage().catch(() => {});
            delete global.dorPendingDeposits[trxId]; global.lastCountdownUpdate.delete(trxId);
            await dbRun('UPDATE pending_deposits SET status = ? WHERE unique_code = ?', ['cancelled', trxId]).catch(() => {});
            await ctx.answerCbQuery('Dibatalkan');
            let kb = [[PBTN('🔙 Menu', 'back_menu')]];
            return ctxReplyWithBanner(ctx, `❌ Topup dibatalkan.`, { reply_markup: { inline_keyboard: kb } });
        }
        
        // === ADMIN HANDLERS ===
        if (data.startsWith('adm:')) {
            if (!isAdmin) return await ctx.answerCbQuery({ text: 'Akses Ditolak!', show_alert: true });
            const action = data.split(':')[1];
            await ctx.answerCbQuery();
            
            // === QRIS TOGGLE HANDLER ===
            if (action === 'qris_toggle') return showQrisToggleMenu(ctx);
            if (action === 'qris_oto_on') { 
                await saveQrisToggleConfig('qris_otomatis_enabled', true); 
                await ctx.answerCbQuery('✅ QRIS Otomatis diaktifkan!', { show_alert: true });
                return showQrisToggleMenu(ctx); 
            }
            if (action === 'qris_oto_off') { 
                await saveQrisToggleConfig('qris_otomatis_enabled', false); 
                await ctx.answerCbQuery('🔴 QRIS Otomatis dimatikan!', { show_alert: true });
                return showQrisToggleMenu(ctx); 
            }
            // === VPS EXPIRED HANDLER ===
            if (action === 'vps_menu') return showVpsExpiredMenu(ctx);
            if (action === 'vps_set_date') {
                setAdminSession(ctx.from.id, { step: 'await_vps_expired_date' });
                let kb = [[DBTN('❌ Batal', 'adm:vps_menu')]];
                return ctxReplyWithBanner(ctx, 
                    `🖥️ <b>SET TANGGAL EXPIRED VPS</b>\n\n` +
                    `Silakan ketik tanggal expired VPS dengan format:\n` +
                    `<code>YYYY-MM-DD</code> atau <code>DD-MM-YYYY</code>\n\n` +
                    `📌 <b>Contoh:</b>\n` +
                    `<code>2025-12-31</code> (31 Desember 2025)\n` +
                    `<code>31-12-2025</code> (31 Desember 2025)\n\n` +
                    `⚠️ <i>Gunakan tanggal sesuai dengan tanggal expired VPS Anda di penyedia VPS.</i>\n\n` +
                    `Ketik <code>cancel</code> untuk batal.`, 
                    { reply_markup: { inline_keyboard: kb } }
                );
            }
            if (action === 'vps_del_date') {
                await saveVpsExpiredDate('');
                await saveVpsNotifSent({});
                await ctx.answerCbQuery('✅ Tanggal expired VPS dihapus!');
                return showVpsExpiredMenu(ctx);
            }
            
            if (action === 'menu') return showAdminPanel(ctx, 1);
            if (action === 'menu_2') return showAdminPanel(ctx, 2);
            // 🟩 v9.59: aksi admin "gangguan" & "ggact_*" DIHAPUS (fitur tanda
            //   gangguan tidak ada lagi — semua produk tampil normal).
            // 🟩 REQ-OWNER (2026-12-04 v3): 🔄 Sync Produk Provider — tarik semua
            //   produk dr daftar harga OkeConnect + update harga (tanpa tanda).
            if (action === 'synharga') {
                await ctx.answerCbQuery('🔄 Mengambil daftar harga provider...');
                const repSync = await syncProdukDariProvider(true);
                return showHargaSyncReport(ctx, repSync);
            }
            // 🟩 REQ-OWNER (2026-12-04 v9.47): 🧹 Hapus Produk Duplikat — sapu
            //   produk dgn nama+harga sama di operator yang sama (kode beda).
            if (action === 'dedup') {
                await ctx.answerCbQuery('🧹 Menyapu duplikat + merapikan operator...');
                const repDedupMan = await __hargaDedupAll();
                const repOpMan = await __opKategoriCleanup(true);
                const txtDedup = (repDedupMan.deleted || repDedupMan.hidden || repOpMan.merged || repOpMan.opsDeleted || repOpMan.prodsDeleted)
                    ? `🧹 <b>PEMBERSIHAN SELESAI</b>\n\n📦 Grup duplikat: <b>${repDedupMan.groups}</b>\n🗑️ Produk dobel dihapus: <b>${repDedupMan.deleted}</b>\n🙈 Disembunyikan (dipakai transaksi berjalan): <b>${repDedupMan.hidden}</b>\n🔧 Operator dobel digabung (THREE→TRI): <b>${repOpMan.merged}</b>\n⚙️ Operator kosong dihapus: <b>${repOpMan.opsDeleted}</b>${repOpMan.prodsDeleted ? `\n🪦 Produk yatim dihapus: <b>${repOpMan.prodsDeleted}</b>` : ''}\n\n✅ Katalog & menu sudah bersih.`
                    : `✅ <b>TIDAK ADA DUPLIKAT</b>\n\nSemua produk bersih — tidak ada produk dengan nama + harga modal sama di operator yang sama, tidak ada operator dobel/kosong.\n\nℹ️ Duplikat juga dibersihkan OTOMATIS tiap boot & tiap sync produk provider.`;
                return safeEdit(ctx, txtDedup, { reply_markup: { inline_keyboard: [[PBTN('🧹 Sapu Ulang', 'adm:dedup')], [PBTN('🔄 Sync Produk Provider', 'adm:synharga')], [PBTN('🔙 Panel Admin', 'adm:menu')]] } });
            }
            if (action === 'cekh2h') {
                await ctx.answerCbQuery('🔄 Mengecek saldo H2H...');
                const balInfo = await fetchH2HBalanceInfo();
                // 🟩 FIX-IP-GONTA-GANTI: tampilkan IP egress yang dilihat OkeConnect
                // 🟩 FIX-IP-ASLI v2: respons mentah "IP tidak sesuai @x.x.x.x" adalah
                //   FAKTA dari server OkeConnect — IP di situ = IP yang BENAR-BENAR
                //   dilihat server utk request saldo ini. Dulu panel menampilkan IP
                //   relay walau request saldo ternyata keluar langsung dari Workers
                //   (adapter fetch axios bypass relay) → tampilan menyesatkan.
                const __ipSeenRaw = String(balInfo.raw || '').match(/ip\s+tidak\s+sesuai\s*@\s*([\d.]+)/i);
                const ipSeen = __ipSeenRaw ? __ipSeenRaw[1] : '';
                let ipLine = '';
                try {
                    if (typeof global.__OKEC_IPCHECK === 'function') {
                        const ipInfo = await global.__OKEC_IPCHECK();
                        if (ipInfo && ipInfo.ip) {
                            if (ipInfo.via === 'relay') {
                                if (ipSeen && ipSeen !== ipInfo.ip) {
                                    // Request saldo TIDAK lewat relay — IP yang dilihat
                                    // OkeConnect (dari raw) ≠ IP relay.
                                    ipLine = `\n\n⚠️ <b>Request saldo TIDAK lewat relay!</b>\n📍 <b>IP dilihat OkeConnect (dari raw):</b> <code>${escapeHtml(ipSeen)}</code> — BUKAN IP relay <code>${escapeHtml(ipInfo.ip)}</code>\n🔗 <i>Relay terpasang: ${escapeHtml(String(ipInfo.relay || '').replace(/\/+$/, ''))}</i>\n💡 <i>Jalur H2H belum memakai transport relay — deploy versi terbaru (FIX-RELAY-H2H), lalu cek ulang.</i>`;
                                } else {
                                    ipLine = `\n\n🌐 <b>IP Server (dilihat OkeConnect):</b> <code>${escapeHtml(ipSeen || ipInfo.ip)}</code>\n🔗 <i>via relay IP statis ${escapeHtml(String(ipInfo.relay || '').replace(/\/+$/, ''))} — TIDAK gonta-ganti ✅</i>`;
                                }
                            } else {
                                ipLine = `\n\n🌐 <b>IP Server (dilihat OkeConnect):</b> <code>${escapeHtml(ipSeen || ipInfo.ip)}</code>\n⚠️ <i>Langsung dari Cloudflare Workers — IP bisa GONTA-GANTI. Pasang relay IP statis (OKEC_PROXY_URL) lalu whitelist IP-nya di OkeConnect.</i>`;
                            }
                        } else if (ipInfo && ipInfo.via === 'relay-error') {
                            ipLine = `\n\n🌐 <b>IP Server:</b> ⚠️ relay gagal dihubungi (${escapeHtml(ipInfo.error || '-')})\n<i>Relay: ${escapeHtml(ipInfo.relay || '-')} — request H2H otomatis fallback langsung (IP Workers).</i>`;
                        }
                    }
                    if (!ipLine && ipSeen) {
                        ipLine = `\n\n⚠️ <b>IP dilihat OkeConnect (dari raw):</b> <code>${escapeHtml(ipSeen)}</code> — belum di-whitelist / request keluar dari IP lain.`;
                    }
                } catch (e) {}
                let kb = [[PBTN('🌐 Cek IP Server', 'adm:cekipegress'), PBTN('🔄 Refresh', 'adm:cekh2h')], [PBTN('🔙 Panel Admin', 'adm:menu')]];
                const text = `💼 <b>CEK SALDO H2H OKECONNECT</b>\n\n${balInfo.text}${ipLine}\n\n📝 <b>Raw Response:</b>\n<code>${escapeHtml(balInfo.raw || '-')}</code>`;
                return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
            }
            // 🟩 FIX-IP-GONTA-GANTI: diagnosa IP egress H2H (stabil / berganti)
            if (action === 'cekipegress') {
                await ctx.answerCbQuery('🌐 Mengecek IP server...');
                let text, kb;
                try {
                    if (typeof global.__OKEC_IPCHECK !== 'function') {
                        text = `🌐 <b>CEK IP SERVER H2H</b>\n\n⚠️ Diagnostik IP belum tersedia (modul okeconnect belum termuat). Deploy ulang terbaru dulu.`;
                    } else {
                        const info = await global.__OKEC_IPCHECK();
                        const last = global.__OKEC_LAST_EGRESS || '';
                        if (info && info.via === 'relay' && info.ip) {
                            text = `🌐 <b>CEK IP SERVER H2H (OKECONNECT)</b>\n\n` +
                                `✅ <b>Mode:</b> RELAY IP STATIS\n` +
                                `📍 <b>IP relay (yg dilihat OkeConnect utk request H2H):</b> <code>${escapeHtml(info.ip)}</code>\n` +
                                `🔗 <b>Relay:</b> <code>${escapeHtml(String(info.relay || '').replace(/\/+$/, ''))}</code>${info.total > 1 ? ` (${info.total} relay fallback)` : ''}\n\n` +
                                `🧾 <i>Whitelist IP di atas di dashboard OkeConnect. IP ini TIDAK berubah — tidak gonta-ganti.</i>\n` +
                                `⚠️ <i>IP di sini = IP publik relay. Kalau 💼 Cek Saldo masih "IP tidak sesuai" dgn IP lain, berarti jalur H2H belum lewat relay (deploy versi terbaru).</i>\n\n` +
                                (last && last !== info.ip ? `ℹ️ IP sebelumnya: <code>${escapeHtml(last)}</code>\n` : '') +
                                `🔁 Cek ulang kapan saja dgn tombol di bawah.`;
                        } else if (info && info.via === 'langsung' && info.ip) {
                            const changed = last && last !== info.ip;
                            text = `🌐 <b>CEK IP SERVER H2H (OKECONNECT)</b>\n\n` +
                                `⚠️ <b>Mode:</b> LANGSUNG dari Cloudflare Workers (tanpa relay)\n` +
                                `📍 <b>IP saat ini:</b> <code>${escapeHtml(info.ip)}</code>\n` +
                                (last ? `📊 <b>IP cek sebelumnya:</b> <code>${escapeHtml(last)}</code>\n` : '') +
                                (changed ? `🔄 <b>STATUS: BERGANTI-GANTI</b> — IP egress Workers memang tidak tetap!\n\n` : `\n`) +
                                `🛠️ <b>SOLUSI AGAR 1 IP SAJA (TIDAK GONTA-GANTI):</b>\n` +
                                `1. Jalankan <code>bash install-relay.sh</code> di satu VPS ber-IP statis (file: tools/static-ip-relay.js + tools/install-relay.sh)\n` +
                                `2. Panel Admin → 🔧 <b>Relay IP Statis</b> → 📥 Pasang URL: <code>http://IPVPS:8788</code>\n` +
                                `     <i>(kunci sudah terisi otomatis — TIDAK perlu deploy ulang)</i>\n` +
                                `3. Whitelist <b>IP VPS relay</b> di dashboard OkeConnect (min 3 slot → isi IP yang sama)\n` +
                                `4. 🌐 Cek IP Server → IP harus = IP VPS\n\n` +
                                `📄 Panduan lengkap: PANDUAN-IP-STATIS.txt`;
                        } else if (info && info.via === 'relay-error') {
                            text = `🌐 <b>CEK IP SERVER H2H (OKECONNECT)</b>\n\n` +
                                `❌ <b>Relay tidak dapat dihubungi:</b> ${escapeHtml(info.error || '-')}\n` +
                                `🔗 <b>Relay:</b> <code>${escapeHtml(info.relay || '-')}</code>\n\n` +
                                `📌 Cek: VPS hidup? <code>node tools/static-ip-relay.js</code> jalan? PORT dibuka? OKEC_PROXY_KEY sama dgn RELAY_KEY di VPS?\n` +
                                `<i>Selama relay mati, request H2H otomatis fallback langsung dari Workers (IP gonta-ganti).</i>`;
                        } else {
                            text = `🌐 <b>CEK IP SERVER H2H (OKECONNECT)</b>\n\n❌ Gagal menentukan IP egress: ${escapeHtml((info && (info.error || info.via)) || '-')}`;
                        }
                        try { if (info && info.ip) global.__OKEC_LAST_EGRESS = info.ip; } catch (e2) {}
                    }
                } catch (e) {
                    text = `🌐 <b>CEK IP SERVER H2H (OKECONNECT)</b>\n\n❌ Error: ${escapeHtml((e && e.message) || String(e))}`;
                }
                kb = [[PBTN('🔄 Cek Ulang', 'adm:cekipegress'), PBTN('🔧 Relay IP Statis', 'adm:relaymenu')], [PBTN('💼 Saldo H2H', 'adm:cekh2h'), PBTN('🔙 Panel Admin', 'adm:menu')]];
                return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
            }
            // 🟩 FIX-IP-GONTA-GANTI v2: kelola relay IP statis TANPA deploy ulang
            if (action === 'relaymenu') return showRelayMenu(ctx);
            if (action === 'relayset') {
                setAdminSession(ctx.from.id, { step: 'await_okec_relay_url' });
                await ctx.answerCbQuery();
                let kbIn = [[DBTN('❌ Batal', 'adm:relaymenu')]];
                return ctxReplyWithBanner(ctx,
                    `📥 <b>PASANG URL RELAY IP STATIS</b>\n\n` +
                    `Ketik URL relay VPS Anda (satu atau beberapa):\n` +
                    `<code>http://IP_VPS:8788</code>\n\n` +
                    `📌 Contoh 1 relay:\n<code>http://103.12.34.56:8788</code>\n\n` +
                    `📌 Contoh 3 relay (utk dashboard OkeConnect yg minta min. 3 IP):\n<code>http://IP1:8788,http://IP2:8788,http://IP3:8788</code>\n\n` +
                    `❌ Ketik <code>hapus</code> untuk mematikan relay.\n` +
                    `❌ Ketik <code>batal</code> untuk membatalkan.\n\n` +
                    `⚠️ Pastikan relay sudah jalan di VPS (curl http://IP_VPS:8788/ping → {"ok":true}) sebelum dipasang.`,
                    { reply_markup: { inline_keyboard: kbIn } }
                );
            }
            if (action === 'relayclear') {
                await ctx.answerCbQuery('🗑️ Mematikan relay...');
                await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type, updated_at) VALUES ('okec_relay_url', 'off', 'text', CURRENT_TIMESTAMP)`);
                await loadRelayRuntimeCfg();
                return showRelayMenu(ctx);
            }
            if (action === 'trxs') return showListTransactions(ctx);
            if (action.startsWith('trxs_')) { 
                const page = parseInt(action.replace('trxs_', '')); 
                if (isNaN(page) || page < 1) return showListTransactions(ctx, 1); 
                await ctx.answerCbQuery(`Memuat halaman ${page}...`); 
                return showListTransactions(ctx, page); 
            }
            if (action === 'list_topup') return showListTopup(ctx);
            if (action.startsWith('list_topup_')) { 
                const page = parseInt(action.replace('list_topup_', '')); 
                if (isNaN(page) || page < 1) return showListTopup(ctx, 1); 
                await ctx.answerCbQuery(`Memuat halaman ${page}...`); 
                return showListTopup(ctx, page); 
            }
            if (action === 'markup') return showMarkupCategories(ctx);
            // === SET PROMO HARGA GLOBAL ===
            if (action === 'promo') return showPromoMenu(ctx);
            if (action === 'promo_set') { setAdminSession(ctx.from.id, { step: 'await_promo_input' }); await ctx.answerCbQuery(); let kb = [[DBTN('❌ Batal', 'adm:promo')]]; return ctxReplyWithBanner(ctx, `✍️ <b>SET PROMO HARGA GLOBAL</b>

Promo saat ini: ${getGlobalPromoLabel()}

Silakan ketik nilai promo (1 langkah):
• <code>5000</code> → potongan <b>Rp 5.000</b> dari semua produk
• <code>5%</code> → diskon <b>5%</b> dari semua produk
• <code>off</code> → matikan promo

Ketik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'promo_on') { const p = global.globalPromo || {}; if (!p.value || p.value <= 0) return ctx.answerCbQuery('Set nilai promo dulu lewat tombol Set / Ubah Promo!', { show_alert: true }); await saveGlobalPromoConfig({ enabled: true, type: p.type, value: p.value }); await ctx.answerCbQuery('Promo Global diaktifkan!'); return showPromoMenu(ctx); }
            if (action === 'promo_off') { const p = global.globalPromo || { type: 'nominal', value: 0 }; await saveGlobalPromoConfig({ enabled: false, type: p.type || 'nominal', value: p.value || 0 }); await ctx.answerCbQuery('Promo Global dimatikan!'); return showPromoMenu(ctx); }
            if (action === 'add') return showAddProductCategories(ctx);
            if (action === 'del') return showAdminProductList(ctx, 'del', 1);
            if (action === 'desc') return showAdminProductList(ctx, 'desc', 1);
            // 🟩 MERGE-3BOT FITUR-BARU: HAPUS OPERATOR KOSONG
            //   (operator tanpa produk aktif -> "⚠️ Produk tidak tersedia.")
            if (action === 'dellop') return showEmptyOperators(ctx);
            if (action === 'dellop_all') return confirmDeleteAllEmpty(ctx);
            if (action === 'dellop_all_yes') return executeDeleteAllEmpty(ctx);
            if (action.startsWith('dellop_ask_')) return confirmDeleteEmptyOperator(ctx, action.replace('dellop_ask_', ''));
            if (action.startsWith('dellop_yes_')) return executeDeleteEmptyOperator(ctx, action.replace('dellop_yes_', ''));
            if (action === 'profit') return showProfitReport(ctx);
            if (action === 'stats') return showUserStats(ctx);
            if (action === 'referral') return showReferralBonusMenu(ctx);
            if (action === 'referral_list') return showReferralList(ctx, 1);
            if (action.startsWith('referral_list_')) { const page = parseInt(action.replace('referral_list_', '')); if (isNaN(page) || page < 1) return showReferralList(ctx, 1); await ctx.answerCbQuery(`Memuat halaman ${page}...`); return showReferralList(ctx, page); }
            if (action.startsWith('referral_set_')) { const amount = parseInt(action.replace('referral_set_', '')); await saveReferralBonusConfig(amount); await ctx.answerCbQuery(`Bonus referral diatur ke ${formatRupiah(amount)}!`, { show_alert: true }); return showReferralBonusMenu(ctx); }
            if (action === 'banner') return showBannerMenu(ctx);
            if (action === 'banner_image') return promptBannerImage(ctx);
            if (action === 'banner_preview') return previewBanner(ctx);
            if (action === 'banner_del') return deleteBanner(ctx);
            if (action === 'topup') return showTopupExpiredMenu(ctx);
            if (action.startsWith('topup_set_')) { const mins = parseInt(action.replace('topup_set_', '')); await saveTopupExpiredConfig(mins); await ctx.answerCbQuery(`Expired Topup diatur ke ${mins} menit!`); return showTopupExpiredMenu(ctx); }
            if (action === 'backup') return performBackup(ctx);
            if (action === 'restore') return showRestoreMenu(ctx);
            if (action === 'restore_upload') { setAdminSession(ctx.from.id, { step: 'await_restore_file' }); let kb = [[DBTN('❌ Batal', 'adm:restore')]]; return ctxReplyWithBanner(ctx, `📤 <b>UPLOAD FILE BACKUP</b>\n\nSilakan kirim file backup database (<code>.db</code>) untuk di-restore.\n\n⚠️ <b>Peringatan:</b>\n• Database saat ini akan ditimpa\n• Bot akan restart otomatis\n\nKetik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'autobackup') return showAutoBackupMenu(ctx);
            if (action === 'autobackup_on') return toggleAutoBackup(ctx, true);
            if (action === 'autobackup_off') return toggleAutoBackup(ctx, false);
            if (action.startsWith('autobackup_set_')) { const minutes = parseInt(action.replace('autobackup_set_', '')); return setAutoBackupInterval(ctx, minutes); }
            if (action === 'chat_schedule') return showChatScheduleMenu(ctx);
            if (action === 'chat_on') { await saveChatScheduleConfig(true, global.chatSchedule.start, global.chatSchedule.end); await ctx.answerCbQuery('Jam Live Chat diaktifkan!'); return showChatScheduleMenu(ctx); }
            if (action === 'chat_off') { await saveChatScheduleConfig(false, global.chatSchedule.start, global.chatSchedule.end); await ctx.answerCbQuery('Jam Live Chat dimatikan!'); return showChatScheduleMenu(ctx); }
            if (action === 'chat_set_start') { setAdminSession(ctx.from.id, { step: 'await_chat_start' }); await ctx.answerCbQuery(); let kb = [[DBTN('❌ Batal', 'adm:chat_schedule')]]; return ctxReplyWithBanner(ctx, `⏰ <b>ATUR JAM MULAI LIVE CHAT</b>\n\nSilakan ketik jam mulai dengan format <code>HH:MM</code>.\nContoh: <code>08:00</code>`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'chat_set_end') { setAdminSession(ctx.from.id, { step: 'await_chat_end' }); await ctx.answerCbQuery(); let kb = [[DBTN('❌ Batal', 'adm:chat_schedule')]]; return ctxReplyWithBanner(ctx, `⏰ <b>ATUR JAM SELESAI LIVE CHAT</b>\n\nSilakan ketik jam selesai dengan format <code>HH:MM</code>.\nContoh: <code>22:00</code>`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'joinchannel') return showJoinChannelMenu(ctx);
            if (action === 'joinchannel_set') { setAdminSession(ctx.from.id, { step: 'await_join_channel' }); let kb = [[DBTN('❌ Batal', 'adm:joinchannel')]]; return ctxReplyWithBanner(ctx, `📢 <b>SET CHANNEL WAJIB JOIN</b>\n\nSilakan ketik username channel (dengan @) atau Channel ID.\nContoh: <code>@mychannel</code>\n\nUntuk menghapus setting, ketik: <code>off</code>`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'joinchannel_off') { await saveMustJoinChannelConfig(''); await ctx.answerCbQuery('Channel Wajib Join dimatikan!'); return showJoinChannelMenu(ctx); }
            if (action === 'notipchannel') return showNotipChannelMenu(ctx);
            if (action === 'notipchannel_set') { setAdminSession(ctx.from.id, { step: 'await_notip_channel' }); let kb = [[DBTN('❌ Batal', 'adm:notipchannel')]]; return ctxReplyWithBanner(ctx, `📣 <b>SET CHANNEL NOTIP</b>\n\nSilakan ketik username channel (dengan @) atau Channel ID.\nContoh: <code>@mychannel</code>\n\nUntuk menghapus setting, ketik: <code>off</code>`, { reply_markup: { inline_keyboard: kb } }); }
            if (action === 'notipchannel_off') { await saveNotipChannelConfig(''); await ctx.answerCbQuery('Channel Notip dimatikan!'); return showNotipChannelMenu(ctx); }
            if (action === 'notip_test') {
                if (!global.notipChannel) return ctx.answerCbQuery('Channel Notip belum diatur!', { show_alert: true });
                await ctx.answerCbQuery('Test notip dikirim...');
                await notifyChannelPurchase({
                    userId: ctx.from.id,
                    uName: 'TEST USER',
                    keterangan: 'TEST PRODUK',
                    nomor: '081234567890',
                    refId: 'TESTREF123',
                    harga_jual: 25000,
                    finalStatus: 'SUCCESS',
                    finalSn: 'TESTSN1234567890',
                    kategori: 'kuota',
                    finalMsg: ''
                });
                return;
            }
            
            const versionOptions = ['v1.0.0', 'v1.0.1', 'v2.0.0', 'v2.0.1', 'v3.0.0', 'v3.0.1', 'v3.1.0', 'v4.0.0'];
            if (action === 'setversion') {
                const currentVer = getBotVersion();
                let verButtons = [];
                let row = [];
                for (let i = 0; i < versionOptions.length; i++) {
                    let v = versionOptions[i];
                    let btnText = (v === currentVer) ? `✅ ${v}` : v;
                    row.push(PBTN(btnText, `adm:setver_${v}`));
                    if (row.length === 2) { verButtons.push(row); row = []; }
                }
                if (row.length > 0) verButtons.push(row);
                verButtons.push([PBTN('✍️ Input Manual', 'adm:setver_manual')]);
                verButtons.push([PBTN('🔙 Kembali', 'adm:menu_2')]);
                return safeEdit(ctx, `🏷️ <b>SET VERSI BOT</b>\n\nVersi saat ini: <code>${escapeHtml(currentVer)}</code>\n\nPilih versi cepat atau gunakan input manual:`, { reply_markup: { inline_keyboard: verButtons } });
            }
            if (action.startsWith('setver_')) {
                if (action === 'setver_manual') {
                    setAdminSession(ctx.from.id, { step: 'await_bot_version' });
                    let kb = [[DBTN('❌ Batal', 'adm:setversion')]];
                    return ctxReplyWithBanner(ctx, `✍️ <b>INPUT VERSI MANUAL</b>\n\nVersi saat ini: <code>${escapeHtml(getBotVersion())}</code>\n\nSilakan ketik versi bot baru.\nContoh: <code>v3.0.1</code> atau <code>3.0.1</code>\n\nKetik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: kb } });
                }
                const newVersion = action.replace('setver_', '');
                await saveBotVersionConfig(newVersion);
                await ctx.answerCbQuery(`✅ Versi diatur ke ${newVersion}!`, { show_alert: true });
                return showAdminPanel(ctx, 2);
            }

            // === BLOCK USER FEATURE ===
            if (action === 'block_menu') return showBlockMenu(ctx);
            if (action === 'block_add') {
                setAdminSession(ctx.from.id, { step: 'await_block_user_id' });
                let kb = [[DBTN('❌ Batal', 'adm:block_menu')]];
                return ctxReplyWithBanner(ctx, `🚫 <b>BLOKIR USER</b>\n\nMasukkan User ID Telegram yang ingin diblokir.\nContoh: <code>1234567890</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'block_remove') {
                setAdminSession(ctx.from.id, { step: 'await_unblock_user_id' });
                let kb = [[DBTN('❌ Batal', 'adm:block_menu')]];
                return ctxReplyWithBanner(ctx, `🔓 <b>BUKA BLOKIR USER</b>\n\nMasukkan User ID Telegram yang ingin dibuka blokirnya.\nContoh: <code>1234567890</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'block_list') return showBlockedList(ctx, 1);
            if (action.startsWith('block_list_')) {
                const p = parseInt(action.replace('block_list_', ''));
                if (isNaN(p) || p < 1) return showBlockedList(ctx, 1);
                await ctx.answerCbQuery(`Halaman ${p}...`);
                return showBlockedList(ctx, p);
            }
            if (action.startsWith('blockuser_')) {
                const parts = action.replace('blockuser_', '').split('_');
                const targetId = parseInt(parts[0]);
                const returnCtx = parts[1] || null;
                const returnId = parts[2] ? parseInt(parts[2]) : null;
                
                if (isNaN(targetId)) return ctx.answerCbQuery('ID tidak valid!', { show_alert: true });
                if (adminIds.includes(targetId)) return ctx.answerCbQuery('❌ Tidak bisa memblokir Admin!', { show_alert: true });
                
                await dbRun(`UPDATE users SET is_blocked = 1, blocked_reason = ?, blocked_at = CURRENT_TIMESTAMP WHERE user_id = ?`, ['Diblokir oleh admin', targetId]);
                await ctx.answerCbQuery('🚫 User berhasil diblokir!', { show_alert: true });
                
                await telegramSendMessageWithBanner(targetId, `🚫 <b>AKUN ANDA DIBLOKIR</b>\n\nAnda tidak dapat menggunakan bot ini lagi.\n📝 Alasan: <code>Diblokir oleh admin</code>\n\nHubungi admin jika ada pertanyaan.`).catch(() => {});
                
                return showBlockMenu(ctx);
            }
            if (action.startsWith('unblockuser_')) {
                const parts = action.replace('unblockuser_', '').split('_');
                const targetId = parseInt(parts[0]);
                const returnCtx = parts[1] || null;
                const returnId = parts[2] === 'topup' && parts[3] ? parseInt(parts[3]) : null;
                
                if (isNaN(targetId)) return ctx.answerCbQuery('ID tidak valid!', { show_alert: true });
                
                await dbRun(`UPDATE users SET is_blocked = 0, blocked_reason = '', blocked_at = NULL WHERE user_id = ?`, [targetId]);
                await ctx.answerCbQuery('✅ User dibuka blokirnya!', { show_alert: true });
                
                await telegramSendMessageWithBanner(targetId, `✅ <b>AKUN ANDA TELAH DIBUKA BLOKIRNYA</b>\n\nAnda dapat menggunakan bot kembali.`).catch(() => {});
                
                return showBlockMenu(ctx);
            }

            if (action === 'reseller_menu') return showResellerMenu(ctx);
            if (action === 'reseller_set_discount') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_discount' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `💎 <b>SET DISKON RESELLER</b>\n\nDiskon saat ini: <b>${global.resellerDiscount}%</b>\n\nSilakan ketik persentase diskon baru (angka).\nContoh: <code>1</code> atau <code>2.5</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_set_mintopup') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_mintopup' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `💎 <b>SET MINIMAL TOPUP RESELLER</b>\n\nMinimal topup saat ini: <b>${formatRupiah(global.resellerMinTopup)}</b>\n\nSilakan ketik nominal baru (angka).\nContoh: <code>60000</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_set_mintrx') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_mintrx' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `💎 <b>SET MINIMAL TRANSAKSI RESELLER</b>\n\nMinimal transaksi saat ini: <b>${global.resellerMinTrx} transaksi</b>\n\nSilakan ketik jumlah transaksi minimum baru (angka).\nContoh: <code>35</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_set_duration') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_duration' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `💎 <b>SET DURASI RESELLER</b>\n\nDurasi saat ini: <b>${global.resellerDurationDays} hari</b>\n\nSilakan ketik durasi baru dalam hari (angka).\nContoh: <code>60</code> (2 bulan)`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_add_manual') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_add_id' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `➕ <b>TAMBAH RESELLER MANUAL</b>\n\nSilakan masukkan User ID Telegram yang ingin dijadikan Reseller.\nContoh: <code>1234567890</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_revoke_manual') {
                setAdminSession(ctx.from.id, { step: 'await_reseller_revoke_id' });
                let kb = [[DBTN('❌ Batal', 'adm:reseller_menu')]];
                return ctxReplyWithBanner(ctx, `➖ <b>HAPUS RESELLER MANUAL</b>\n\nSilakan masukkan User ID Telegram yang ingin dicabut status Resellernya.\nContoh: <code>1234567890</code>`, { reply_markup: { inline_keyboard: kb } });
            }
            if (action === 'reseller_list') return showResellerList(ctx, 1);
            if (action.startsWith('reseller_list_')) {
                const page = parseInt(action.replace('reseller_list_', ''));
                if (isNaN(page) || page < 1) return showResellerList(ctx, 1);
                await ctx.answerCbQuery(`Memuat halaman ${page}...`);
                return showResellerList(ctx, page);
            }
            if (action.startsWith('reseller_revoke_')) {
                const targetId = parseInt(action.replace('reseller_revoke_', ''));
                if (isNaN(targetId)) return ctx.answerCbQuery('ID tidak valid!', { show_alert: true });
                await dbRun(`UPDATE users SET role = 'member', reseller_until = NULL, reseller_started_at = NULL, reseller_trx_count = 0 WHERE user_id = ?`, [targetId]);
                await ctx.answerCbQuery('Reseller dicabut!', { show_alert: true });
                await telegramSendMessageWithBanner(targetId, `⚠️ <b>STATUS RESELLER DICABUT</b>\n\nAdmin mencabut status reseller Anda.\n📉 Status kembali menjadi <b>MEMBER</b>.`).catch(()=>{});
                return showResellerList(ctx, 1);
            }
            if (action.startsWith('reseller_grant_')) {
                const targetId = parseInt(action.replace('reseller_grant_', ''));
                if (isNaN(targetId)) return ctx.answerCbQuery('ID tidak valid!', { show_alert: true });
                const now = Date.now();
                const durationMs = global.resellerDurationDays * 24 * 60 * 60 * 1000;
                const newUntil = now + durationMs;
                await dbRun(`UPDATE users SET role = 'reseller', reseller_until = ?, reseller_started_at = ?, reseller_trx_count = 0 WHERE user_id = ?`, [newUntil, now, targetId]);
                await ctx.answerCbQuery('Reseller diberikan!', { show_alert: true });
                await telegramSendMessageWithBanner(targetId, `🎁 <b>ANDA DIANGKAT JADI RESELLER!</b>\n\n💎 Status: RESELLER\n💰 Diskon: ${global.resellerDiscount}%\n⏳ Berlaku sampai: ${new Date(newUntil).toLocaleString('id-ID')}\n📊 Minimal ${global.resellerMinTrx} transaksi untuk perpanjangan.`).catch(()=>{});
                return showResellerList(ctx, 1);
            }

            if (action.startsWith('chatreply_')) {
                const targetUserId = parseInt(action.replace('chatreply_', ''));
                if (isNaN(targetUserId)) return ctx.answerCbQuery('ID user tidak valid!', { show_alert: true });
                setAdminSession(ctx.from.id, { step: 'await_chat_reply', targetUserId });
                await ctx.answerCbQuery('✏️ Mode balas user aktif');
                let kb = [[DBTN('❌ Batal', 'adm:menu')]];
                return ctxReplyWithBanner(ctx, `💬 <b>BALAS USER</b>\n\n🎯 <b>Target User ID:</b> <code>${targetUserId}</code>\n\nSilakan ketik pesan balasan Anda.`, { reply_markup: { inline_keyboard: kb } });
            }
            // 🟩 REQ-OWNER (2026-12-03 v4.5): balasan cepat CS WEB — TOMBOL ANGKA 1
            //   (daftar 10 angka DIHAPUS; nomor lain otomatis ditolak di bawah)
            const mCsQuick = action.match(/^cswebquick_(\d+)_(\d+)$/);
            if (mCsQuick) {
                const qUid = parseInt(mCsQuick[1], 10);
                const qNo = parseInt(mCsQuick[2], 10);
                if (isNaN(qUid) || isNaN(qNo) || qNo < 1 || qNo > CS_QUICK_REPLIES.length) return ctx.answerCbQuery('Nomor balasan tidak valid!', { show_alert: true });
                return await quickCsWebReply(ctx, qUid, qNo);
            }
            // 🟩 REQ-OWNER (2026-12-03 v2): balas LIVE CHAT dari user toko web
            if (action.startsWith('cswebreply_')) {
                const csWebUserId = parseInt(action.replace('cswebreply_', ''));
                if (isNaN(csWebUserId)) return ctx.answerCbQuery('ID user web tidak valid!', { show_alert: true });
                await ctx.answerCbQuery('💬 Mode balas chat web aktif');
                return await promptCsWebReply(ctx, csWebUserId);
            }
            // 🟩 REQ-OWNER (2026-12-06 v9.67): RIWAYAT "WEB DIBUKA" — kapan saja
            //   halaman toko web dibuka (tabel web_kunjungan, dibuat webkuota.js
            //   + notip per kunjungan berisi tombol ini). Menampilkan 15 kunjungan
            //   TERAKHIR (waktu WIB, IP, perangkat, halaman) + total kunjungan
            //   hari ini. HANYA admin (guard isAdmin sudah dilakukan di awal
            //   blok adm:). Tabel belum ada / DB down = tampil kosong, tidak error.
            if (action === 'kunjunganweb') {
                let rows = [];
                let hariIni = 0;
                try {
                    rows = await dbAll(`SELECT waktu, ip, perangkat, halaman FROM web_kunjungan ORDER BY id DESC LIMIT 15`);
                    const p2k = (n) => String(n).padStart(2, '0');
                    const tk = new Date(Date.now() + 7 * 3600e3);
                    const ymd = tk.getUTCFullYear() + '-' + p2k(tk.getUTCMonth() + 1) + '-' + p2k(tk.getUTCDate());
                    const todayStart = Date.parse(ymd + 'T00:00:00+07:00');
                    const cRow = await dbGet(`SELECT COUNT(*) AS c FROM web_kunjungan WHERE ts >= ?`, [todayStart]);
                    hariIni = (cRow && cRow.c) || 0;
                } catch (eKw) { /* tabel belum ada / DB sedang down — tampil kosong */ }
                let tKw = '📜 <b>RIWAYAT WEB DIBUKA</b>\n' +
                    '📊 Kunjungan hari ini: <b>' + hariIni + '</b>\n\n';
                if (!rows.length) {
                    tKw += 'Belum ada catatan kunjungan.\n\n💡 Catatan muncul OTOMATIS setiap ada yang membuka halaman toko web. Refresh beruntun dalam 60 dtk dari IP sama tidak dihitung.';
                } else {
                    rows.forEach((rKw, iKw) => {
                        tKw += '<b>' + (iKw + 1) + '.</b> 🕒 ' + escapeHtml(rKw.waktu || '') + '\n' +
                            '    📍 <code>' + escapeHtml(rKw.ip || '-') + '</code> • ' + escapeHtml(rKw.perangkat || '-') + '\n' +
                            '    🔗 <code>' + escapeHtml(rKw.halaman || '/') + '</code>\n';
                    });
                    tKw += '\n💡 Refresh beruntun (&lt; 60 dtk, IP sama) tidak dicatat. Maksimal 200 kunjungan terakhir disimpan di DB.';
                }
                const kbKw = { inline_keyboard: [[PBTN('🔄 Refresh', 'adm:kunjunganweb')], [PBTN('🔙 Panel Admin', 'adm:menu')]] };
                try { await ctx.answerCbQuery(); } catch (eAkw) {}
                return safeEdit(ctx, tKw, { reply_markup: kbKw });
            }
            // 🟩 REQ-OWNER (2026-12-06 v9.70): LUPA KATA SANDI WEB — tombol
            //   "📤 Kirim Ulang Kata Sandi" di notip permintaan lupa sandi
            //   (notip dikirim webkuota.js saat user web mengirim No. HP
            //   terdaftar di halaman "Lupa kata sandi?"). Logika utama (baca
            //   permintaan, buat kata sandi baru bila lama tidak tercatat,
            //   update hash PBKDF2, tandai TERKIRIM) hidup di webkuota.js —
            //   globalThis.__WEBKUOTA_LUPAPASS_KIRIM — supaya hash SELALU
            //   identik dgn web. Setelah dikirim: pesan ini di-EDIT jadi
            //   status "TERKIRIM ✅" (tombol hilang — anti dobel-klik), dan
            //   halaman web user (yang sedang menunggu, polling 4 dtk)
            //   OTOMATIS menampilkan "Kata sandi anda adalah ... Silakan
            //   login kembali."
            if (action.startsWith('lupapass_send_')) {
                const lpId = parseInt(action.replace('lupapass_send_', ''), 10) || 0;
                const fnLp = globalThis.__WEBKUOTA_LUPAPASS_KIRIM;
                if (typeof fnLp !== 'function') {
                    try { await ctx.answerCbQuery('⚠️ Modul web belum siap — coba lagi sebentar', { show_alert: true }); } catch (eAlp) {}
                    return;
                }
                const rLp = await fnLp(lpId).catch((eLp) => ({ ok: false, error: (eLp && eLp.message) || String(eLp) }));
                if (!rLp.ok) {
                    try { await ctx.answerCbQuery('❌ ' + (rLp.error || 'Gagal memproses permintaan'), { show_alert: true }); } catch (eAlp2) {}
                    return;
                }
                if (rLp.sudah) {
                    try { await ctx.answerCbQuery('ℹ️ Kata sandi ini SUDAH dikirim sebelumnya — user web sudah bisa melihatnya di halaman', { show_alert: true }); } catch (eAlp3) {}
                    return;
                }
                // Edit notip → status TERKIRIM (tombol kirim hilang, aman dr dobel-klik)
                let uLp = null;
                try { uLp = await dbGet(`SELECT id FROM web_users WHERE phone = ?`, [rLp.phone || '']); } catch (eUlp) {}
                const kbLp2 = { inline_keyboard: [] };
                if (uLp && uLp.id) kbLp2.inline_keyboard.push([PBTN('👤 Detail User Web', 'adm:websaldo_user_' + uLp.id)]);
                kbLp2.inline_keyboard.push([PBTN('🔙 Panel Admin', 'adm:menu')]);
                const tLp2 = '🔑 <b>LUPA KATA SANDI (WEB) — TERKIRIM ✅</b>\n\n' +
                    '👤 <b>Nama:</b> ' + escapeHtml(rLp.name || '-') + '\n' +
                    '📱 <b>No. HP:</b> <code>' + escapeHtml(rLp.phone || '-') + '</code>\n' +
                    '🔑 <b>Kata Sandi:</b> <code>' + escapeHtml(rLp.password || '') + '</code>' + (rLp.baru ? ' <i>(kata sandi BARU — lama tidak tercatat)</i>' : '') + '\n\n' +
                    '✅ Kata sandi sudah tampil OTOMATIS di halaman web user:\n<i>"Kata sandi anda adalah ... Silakan login kembali."</i>\n\n' +
                    '💡 User tinggal login pakai No. HP + kata sandi di atas.';
                try { await ctx.answerCbQuery('✅ Kata sandi terkirim — web user otomatis melihatnya'); } catch (eAlp4) {}
                return safeEdit(ctx, tLp2, { reply_markup: kbLp2 });
            }
            if (action === 'balance_menu') {
                // 🟩 WEB-SALDO: tombol ke kelola saldo WEB (toko webkuota) ditambahkan
                const kb = { inline_keyboard: [[PBTN('➕ Tambah Saldo User', 'adm:addbal'), PBTN('➖ Kurangi Saldo User', 'adm:subbal')], [PBTN('🔍 Cek Detail User', 'adm:cekuser')], [PBTN('🌐 Saldo Web (Toko)', 'adm:websaldo_menu')], [PBTN('🔙 Kembali', 'adm:menu')]] };
                await safeEdit(ctx, `💸 <b>Kelola Saldo User</b>\n\nPilih opsi di bawah:`, { reply_markup: kb });
                return;
            }
            // 🟩 WEB-SALDO: router kelola saldo toko web (webkuota) — HANYA admin
            //   (guard isAdmin sudah dilakukan di awal blok adm:)
            if (action === 'websaldo_menu') return WEB_SALDO_MOD.showWebsaldoMenu(ctx);
            // 🟩 TEMA-WEB v1 (DIPULIHKAN 2026-12-25): router TEMA HALAMAN WEB
            //   (webkuota) — HANYA admin. Panel 30 tema (10 polosan + 10 anime
            //   transparan + 10 cewek cantik transparan) dari modules/temaweb.js
            //   via globalThis.__webkuotaTemaPanel. Halaman web kini hidup DI
            //   DALAM APK TokoPulsa (WebView) + browser.
            if (action === 'temaweb') {
                try {
                    if (typeof global.__webkuotaTemaPanel === 'function') return await global.__webkuotaTemaPanel(ctx);
                } catch (eTW) { console.error('❌ [PPOB][TEMAWEB] Error:', (eTW && eTW.message) || eTW); }
                return ctx.answerCbQuery('⚠️ Modul tema web belum siap — coba lagi sebentar.', { show_alert: true });
            }            if (action === 'websaldo_list' || action.startsWith('websaldo_list_')) { const pg = parseInt(action.split('_').pop(), 10) || 1; return WEB_SALDO_MOD.showWebsaldoUserList(ctx, pg); }
            if (action === 'websaldo_search') return WEB_SALDO_MOD.promptWebsaldoSearch(ctx);
            if (action.startsWith('websaldo_user_')) return WEB_SALDO_MOD.showWebsaldoUserDetail(ctx, parseInt(action.replace('websaldo_user_', ''), 10));
            if (action.startsWith('websaldo_add_')) return WEB_SALDO_MOD.promptWebsaldoAmount(ctx, parseInt(action.replace('websaldo_add_', ''), 10), 'add');
            if (action.startsWith('websaldo_sub_')) return WEB_SALDO_MOD.promptWebsaldoAmount(ctx, parseInt(action.replace('websaldo_sub_', ''), 10), 'sub');
            if (action === 'websaldo_logs' || action.startsWith('websaldo_logs_')) { const pg = parseInt(action.split('_').pop(), 10) || 1; return WEB_SALDO_MOD.showWebsaldoLogs(ctx, pg); }
            if (action.startsWith('websaldo_ulog_')) { const wswParts = action.split('_'); const wswUid = parseInt(wswParts[2], 10); const wswPg = parseInt(wswParts[3], 10) || 1; if (isNaN(wswUid)) return ctx.answerCbQuery('ID user web tidak valid!', { show_alert: true }); return WEB_SALDO_MOD.showWebsaldoLogs(ctx, wswPg, wswUid); }
            if (action === 'addbal') { setAdminSession(ctx.from.id, { step: 'await_add_bal_id' }); let kb = [[DBTN('❌ Batal', 'adm:balance_menu')]]; await ctxReplyWithBanner(ctx, `➕ <b>TAMBAH SALDO USER</b>\n\nMasukkan User ID Telegram:`, { reply_markup: { inline_keyboard: kb } }); return; }
            if (action === 'subbal') { setAdminSession(ctx.from.id, { step: 'await_sub_bal_id' }); let kb = [[DBTN('❌ Batal', 'adm:balance_menu')]]; await ctxReplyWithBanner(ctx, `➖ <b>KURANGI SALDO USER</b>\n\nMasukkan User ID Telegram:`, { reply_markup: { inline_keyboard: kb } }); return; }
            if (action === 'cekuser') { setAdminSession(ctx.from.id, { step: 'await_cek_user_id' }); let kb = [[DBTN('❌ Batal', 'adm:balance_menu')]]; await ctxReplyWithBanner(ctx, `🔍 <b>CEK DETAIL USER</b>\n\nMasukkan User ID Telegram:`, { reply_markup: { inline_keyboard: kb } }); return; }
            if (action === 'broadcast') { setAdminSession(ctx.from.id, { step: 'await_broadcast_message' }); let kb = [[DBTN('❌ Batal', 'adm:menu')]]; return safeEdit(ctx, `📣 <b>BROADCAST PESAN</b>\n💬 Silakan ketik pesan yang akan dikirim`, { reply_markup: { inline_keyboard: kb } }); }
            
            if (action === 'bulkadd') return showBulkAddCategory(ctx);
            if (action.startsWith('bulkaddcat_')) {
                const category = action.replace('bulkaddcat_', '');
                setAdminSession(ctx.from.id, { bulk_add_cat: category });
                const btnList = [
                    [PBTN('📥 Via Text (Paste)', 'adm:bulkadd_text')],
                    [PBTN('📁 Via File (.txt/.json)', 'adm:bulkadd_file')],
                    [PBTN('🔙 Kembali', 'adm:bulkadd')]
                ];
                return safeEdit(ctx, `✅ <b>Kategori Dipilih:</b> ${category.toUpperCase()}\n\nSekarang pilih metode input produk:`, { reply_markup: { inline_keyboard: btnList } });
            }
            if (action === 'webinfo') return promptWebInfo(ctx);
            if (action === 'bulkadd_text') return promptBulkAddText(ctx);
            if (action === 'bulkadd_file') return promptBulkAddFile(ctx);
            if (action === 'bulkadd_help') return showBulkAddHelp(ctx);
            
            if (action.startsWith('list_')) {
                const parts = action.split('_');
                const act = parts[1];
                const page = parseInt(parts[2]) || 1;
                await ctx.answerCbQuery(`Memuat halaman ${page}...`);
                return showAdminProductList(ctx, act, page);
            }

            if (action.startsWith('mk_')) return promptMarkupInput(ctx, action.replace('mk_', ''));
            if (action.startsWith('addprod_')) return promptAddProduct(ctx, action.replace('addprod_', ''));
            if (action.startsWith('del_')) return deleteProduct(ctx, action.replace('del_', ''));
            if (action.startsWith('desc_')) return promptEditDesc(ctx, action.replace('desc_', ''));
            if (action.startsWith('setop_')) return handleSetOperator(ctx, action.replace('setop_', ''));
            return;
        }
        if (data === 'back_menu') {
            clearSession(userId); clearAdminSession(userId); await ctx.answerCbQuery().catch(() => {});
            // [MERGER FIX v2.6] kirim menu DULU baru hapus pesan lama -> kalau render
            // gagal sekalipun, user tidak pernah stuck dgn layar kosong.
            const __mm = await sendMainMenu(ctx).catch((e) => { console.error('[MERGER] back_menu render gagal:', (e && e.message) || e); return null; });
            await ctx.deleteMessage().catch(() => {});
            return __mm;
        }
        if (data === 'history') {
            await ctx.answerCbQuery();
            // 🟩 [v9.80] riwayat kini REPLY KEYBOARD (rkHistory)
            return rkHistory(ctx);
        }
        if (data.startsWith('kat:')) { await ctx.answerCbQuery('Memuat...'); return await rkShowOperatorMenu(ctx, data.split(':')[1], 1); }
        if (data.startsWith('op:')) { await ctx.answerCbQuery(); const parts = data.split(':'); return await rkShowProductsByOperator(ctx, parseInt(parts[1]), parseInt(parts[2])); }
        if (data.startsWith('prod:')) { await ctx.answerCbQuery(); return await promptDestination(ctx, data.split(':')[1]); }
        if (data.startsWith('beli:')) { await ctx.answerCbQuery('Memproses...'); return await processPurchase(ctx, data.split(':')[1]); }
        if (data === 'cancel') { clearSession(userId); clearAdminSession(userId); await ctx.answerCbQuery('Dibatalkan'); let kb = [[PBTN('🔙 Menu', 'back_menu')]]; return safeEdit(ctx, `❌ Operasi dibatalkan.`, { reply_markup: { inline_keyboard: kb } }); }
        if (data.startsWith('cek:')) { await ctx.answerCbQuery('Cek status...'); return await checkTransactionStatus(ctx, data.split(':')[1]); }
        if (data.startsWith('restore_file_')) {
            const fileName = Buffer.from(data.replace('restore_file_', ''), 'base64').toString('utf8');
            const filePath = path.join(BACKUP_DIR, fileName);
            if (!fs.existsSync(filePath)) return ctx.answerCbQuery('File tidak ditemukan!', { show_alert: true });
            await ctx.answerCbQuery('Memulai restore...');
            await ctxReplyWithBanner(ctx, `⏳ <b>Restore dari file:</b> <code>${escapeHtml(fileName)}</code>\n\n⚠️ Harap tunggu...`);
            return await restoreDatabase(filePath, ctx);
        }
        // [MERGER FIX] data tak dikenal -> lanjutkan chain ke modul Gmail/OTP
        return next();
    } catch (err) {
        console.error('Callback error:', (err && err.message) || err);
        // [MERGER FIX v2.6] simpan stack agar penyebab asli tidak hilang
        try { require('fs').appendFileSync('bot-merger-errors.log', `[${new Date().toISOString()}] PPOB cb=${typeof data !== 'undefined' ? data : '?'}\n${(err && err.stack) || err}\n\n`); } catch (e) {}
        await ctx.answerCbQuery('Terjadi kesalahan').catch(() => {});
    }
}
// 🟩 [v9.80] registrasi dispatcher (body kini fungsi bernama __ppobCbDispatch)
bot.on('callback_query', (ctx, next) => __ppobCbDispatch(ctx, next));

// ==========================================================
// 🟩 [v9.80] LAYAR-LAYAR REPLY KEYBOARD PPOB + ROUTER TOMBOL
// ==========================================================
// Semua layar MENU bot PPOB kini tampil sebagai REPLY KEYBOARD berwarna
// (keyboard nempel di bawah layar — seperti menu utama bot Gmail di foto
// owner). Klik tombol = kirim teks → bot.on('text') memanggil rkRouteMenu().
// Layar yang kebanyakan tombol dibagi per halaman dgn tombol "➡️ Next".
// Struk/QRIS/konfirmasi cek tetap inline (aksi milik pesan tsb).
// ==========================================================
const RK_OP_PER_PAGE = 8; // operator per halaman (2 tombol/baris x 4 baris)

// ---------- 🛒 LAYAR: DAFTAR OPERATOR (kategori) ----------
async function rkShowOperatorMenu(ctx, kategori, page = 1) {
    const userId = ctx.from.id;
    const namaKategori = { kuota: '📶 Beli Kuota', masaaktif: '⏳ Masa Aktif', pln: '⚡ Token PLN', pulsa: '📱 Beli Pulsa', game: '🎮 TopUp Game', ewallet: '👛 TopUp E-Wallet' }[kategori] || kategori;
    // FLAZZ tetap disembunyikan (paritas dengan menu inline v10 2026-12-05)
    const operators = (await dbAll(`SELECT * FROM operators WHERE category = ? ORDER BY name ASC`, [kategori])).filter(o => !/flazz/i.test(String((o && o.name) || '')));
    if (!operators.length) {
        rkSet(userId, { screen: 'main', page: 1 });
        return rkSend(ctx, `⚠️ Tidak ada operator untuk kategori <b>${namaKategori}</b>.`, [[RK('🏠 Menu Utama')]]);
    }
    if (operators.length === 1) return rkShowProductsByOperator(ctx, operators[0].id, 1);
    const totalPages = Math.max(1, Math.ceil(operators.length / RK_OP_PER_PAGE));
    const currentPage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
    const startIdx = (currentPage - 1) * RK_OP_PER_PAGE;
    const slice = operators.slice(startIdx, startIdx + RK_OP_PER_PAGE);
    let textPilih = '⚡ Silahkan Pilih operator di bawah:';
    if (kategori === 'game') textPilih = '⚡ Silahkan Pilih game di bawah:';
    if (kategori === 'ewallet') textPilih = '⚡ Silahkan pilih e-wallet di bawah:';
    let text = `🛒 <b>${namaKategori}</b>\n\n${textPilih}\n📦 Total: <b>${operators.length}</b>`;
    if (totalPages > 1) text += ` • 📄 Halaman ${currentPage}/${totalPages}`;
    const rows = [];
    for (let i = 0; i < slice.length; i += 2) rows.push(slice.slice(i, i + 2).map(op => RK(`${ikonOperator(op.name)} ${op.name}`)));
    const nav = [];
    if (currentPage > 1) nav.push(RK('⬅️ Prev'));
    if (currentPage < totalPages) nav.push(RK('➡️ Next'));
    if (nav.length) rows.push(nav);
    rows.push([RK('⬅️ Kembali'), RK('🏠 Menu Utama')]);
    rkSet(userId, { screen: 'rk_op', kategori, page: currentPage, ops: slice.map(op => ({ id: op.id, name: op.name, btn: `${ikonOperator(op.name)} ${op.name}` })) });
    return rkSend(ctx, text, rows);
}

// ---------- 📦 LAYAR: DAFTAR PRODUK (per operator) ----------
async function rkShowProductsByOperator(ctx, operatorId, page = 1) {
    const userId = ctx.from.id;
    const op = await dbGet(`SELECT * FROM operators WHERE id = ?`, [operatorId]);
    if (!op) {
        rkSet(userId, { screen: 'main', page: 1 });
        return rkSend(ctx, `⚠️ Operator tidak ditemukan.`, [[RK('🏠 Menu Utama')]]);
    }
    // Urutan harga termurah di atas — paritas dengan katalog inline (v9.46)
    const allProducts = await dbAll(`SELECT p.* FROM products p WHERE p.operator_id = ? AND p.is_hidden = 0 ORDER BY p.cost ASC, p.id ASC`, [operatorId]);
    if (!allProducts.length) {
        rkSet(userId, { screen: 'rk_op', kategori: op.category, page: 1 });
        return rkSend(ctx, `⚠️ Produk tidak tersedia.`, [[RK('⬅️ Kembali'), RK('🏠 Menu Utama')]]);
    }
    const totalPages = Math.max(1, Math.ceil(allProducts.length / ITEMS_PER_PAGE));
    const currentPage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
    const startIdx = (currentPage - 1) * ITEMS_PER_PAGE;
    const pageProducts = allProducts.slice(startIdx, startIdx + ITEMS_PER_PAGE);
    let text = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🛒 <b>PRODUK ${op.name.toUpperCase()}</b>\n📦 <b>Total Produk: ${allProducts.length}</b> <i>(urut harga termurah ↑)</i>\n\n`;
    for (let i = 0; i < pageProducts.length; i++) {
        const p = pageProducts[i]; const num = startIdx + i + 1;
        const hInfo = await hitungHarga(p.cost, op.category, ctx.from.id);
        const hargaTxt = hInfo.pakaiPromo ? `<s>${formatRupiah(hInfo.dasar)}</s> ${formatRupiah(hInfo.final)}` : formatRupiah(hInfo.final);
        text += `<b>${num}.</b> <b>${escapeHtml(p.name)}</b>\n`;
        if (p.description) text += `   📝 <i>${escapeHtml(p.description).replace(/\n/g, '\n   ')}</i>\n`;
        text += `   💰 ${hargaTxt}${hInfo.pakaiPromo ? ' 🏷️' : ''}\n\n`;
    }
    text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n👇 <b>Pilih NOMOR produk di keyboard:</b>`;
    const rows = [];
    for (let i = 0; i < pageProducts.length; i += 3) rows.push(pageProducts.slice(i, i + 3).map((p, j) => RK(String(startIdx + i + j + 1))));
    const nav = [];
    if (currentPage > 1) nav.push(RK('⬅️ Prev'));
    nav.push(RK(`📄 ${currentPage}/${totalPages}`));
    if (currentPage < totalPages) nav.push(RK('➡️ Next'));
    if (nav.length) rows.push(nav);
    rows.push([RK('⬅️ Kembali'), RK('🏠 Menu Utama')]);
    rkSet(userId, { screen: 'rk_prod', operatorId, kategori: op.category, page: currentPage, pageItems: pageProducts.map((p, i) => ({ num: startIdx + i + 1, id: p.id })) });
    return rkSend(ctx, text, rows);
}

// ---------- 💳 LAYAR: TOPUP SALDO ----------
async function rkTopupMenu(ctx) {
    const userId = ctx.from.id;
    const user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]);
    const saldo = user?.saldo || 0;
    const otoStatus = global.qrisOtomatisEnabled ? 'ON 🟢' : 'OFF 🔴';
    const text = `💳 <b>TOP UP SALDO PPOB (QRIS OTOMATIS)</b> 💳\n💰 Saldo Saat Ini: <b>${formatRupiah(saldo)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🤖 <b>QRIS OTOMATIS ${otoStatus}</b>\n✅ Saldo masuk otomatis\n💸 Biaya Admin: Rp250-Rp500\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    const rows = [];
    if (global.qrisOtomatisEnabled) {
        rows.push([RK('💰 Rp5.000', 'success'), RK('💰 Rp10.000', 'success')]);
        rows.push([RK('💰 Rp20.000', 'success'), RK('💰 Rp50.000', 'success')]);
        rows.push([RK('✍️ Masukan Nominal')]);
    } else {
        rows.push([RK('🚫 QRIS Otomatis OFF', 'danger')]);
    }
    rows.push([RK('🏠 Menu Utama')]);
    rkSet(userId, { screen: 'rk_topup' });
    return rkSend(ctx, text, rows);
}

// ---------- 💳 HELPER: PROSES TEKS TOPUP CEPAT (Rp5.000 dst / nominal / OFF) ----------
// 🟩 [v9.83] Diekstrak agar tombol topup bisa diproses dari LAYAR SEMBARANG
//   (rk_topup, menu utama, admin, operator, dll) — nol tombol mati.
async function rkProsesTopupCepat(ctx, txt) {
    const userId = ctx.from.id;
    const isAdmin = adminIds.includes(userId);
    if (txt === '✍️ Masukan Nominal') {
        if (!global.qrisOtomatisEnabled) { await ctxReplyWithBanner(ctx, `🔴 <b>QRIS Otomatis sedang dinonaktifkan!</b>\n\nSilakan hubungi admin untuk topup manual.`); return true; }
        setSession(userId, { step: 'await_topup_amount' });
        await rkSend(ctx, `✍️ <b>INPUT NOMINAL TOPUP</b>\n\nKetik nominal topup (Min Rp1).\nContoh: <code>15000</code>\n\nKetik <code>cancel</code> untuk batal.`, [[RK('❌ Batal', 'danger'), RK('🏠 Menu Utama')]]);
        return true;
    }
    const mA = txt.match(/^💰\s*Rp\s*([\d.,]+)$/);
    if (mA) {
        const amount = parseInt(mA[1].replace(/[.,]/g, ''), 10);
        if (!global.qrisOtomatisEnabled) { await ctxReplyWithBanner(ctx, `🔴 <b>QRIS Otomatis sedang dinonaktifkan!</b>\n\nSilakan hubungi admin untuk topup manual.`); return true; }
        if (isNaN(amount) || amount < 1) { await ctxReplyWithBanner(ctx, `❌ Nominal tidak valid!`); return true; }
        if (isAdmin) {
            await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [amount, userId]);
            const user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]);
            rkSet(userId, { screen: 'main', page: 1 });
            await rkSend(ctx, `✅ <b>TopUp Berhasil (Admin)</b>\n\n💸 Nominal: ${formatRupiah(amount)}\n💰 Saldo Sekarang: <b>${formatRupiah(user.saldo)}</b>`, [[RK('🏠 Menu Utama')]]);
            return true;
        }
        await processDeposit(ctx, amount);
        return true;
    }
    if (txt === '🚫 QRIS Otomatis OFF') { await ctxReplyWithBanner(ctx, `🔴 <b>QRIS Otomatis sedang dinonaktifkan admin.</b>\n\nSilakan hubungi admin untuk topup manual.`); return true; }
    return false;
}

// ---------- 🧾 LAYAR: RIWAYAT TRANSAKSI ----------
async function rkHistory(ctx) {
    const userId = ctx.from.id;
    const rows = await dbAll(`SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10`, [userId]);
    rkSet(userId, { screen: 'main', page: 1 });
    if (!rows.length) return rkSend(ctx, `📭 Belum ada riwayat transaksi.`, [[RK('🏠 Menu Utama')]]);
    let text = `📋 <b>Riwayat Transaksi (10 terakhir)</b>\n\n`;
    for (const t of rows) {
        const emoji = { SUCCESS: '✅', PENDING: '⏳', FAILED: '❌' }[t.status] || 'ℹ️';
        const statusText = t.status === 'PENDING' ? 'DALAM PROSES' : t.status;
        text += `${emoji} <code>${t.ref_id}</code>\n   ${escapeHtml(t.produk)} → ${t.nomor}\n   ${formatRupiah(t.harga_jual)} • ${statusText}\n\n`;
    }
    return rkSend(ctx, text, [[RK('🏠 Menu Utama')]]);
}

// ---------- 🎁 LAYAR: AJAK TEMAN (REFERRAL) ----------
async function rkReferralMenu(ctx) {
    const userId = ctx.from.id;
    const refLink = `https://t.me/${global.__PPOB_BOT_USERNAME || global.botUsername}?start=ref_${userId}`;
    const invitedCount = await dbGet(`SELECT COUNT(*) as total FROM users WHERE referred_by = ?`, [userId]);
    const totalEarned = await dbGet(`SELECT COALESCE(SUM(bonus), 0) as total FROM referral_earnings WHERE referrer_id = ?`, [userId]);
    const totalTrxByRef = await dbGet(`SELECT COUNT(*) as total FROM referral_earnings WHERE referrer_id = ?`, [userId]);
    const text = `🎁 <b>PROGRAM AJAK TEMAN</b>\n\n💰 <b>Bonus per Transaksi Teman:</b> ${formatRupiah(global.referralBonusAmount)}\n📝 Bonus diberikan <b>SETIAP KALI</b>\n👥 Teman Anda melakukan pembelian sukses!\n\n━━━━━━━━━━━━━━━━━━━━━━━\n📊 <b>Statistik Referral Anda:</b>\n├ 👥 Total Teman Diajak: <b>${invitedCount?.total || 0}</b>\n├ 🔄 Total Transaksi Teman: <b>${totalTrxByRef?.total || 0}</b>\n└ 💵 Total Bonus Diperoleh: <b>${formatRupiah(totalEarned?.total || 0)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n🔗 <b>Link Referral Anda:</b>\n<code>${refLink}</code>`;
    rkSet(userId, { screen: 'rk_ref', refLink });
    return rkSend(ctx, text, [[RK('📋 Salin Link Referral', 'success')], [RK('🏠 Menu Utama')]]);
}

// ---------- 💎 LAYAR: PANDUAN RESELLER ----------
async function rkResellerGuide(ctx) {
    const userId = ctx.from.id;
    const user = await dbGet(`SELECT role, reseller_until, reseller_trx_count FROM users WHERE user_id = ?`, [userId]);
    let statusText = '👤 MEMBER';
    if (user?.role === 'reseller' && user.reseller_until > Date.now()) {
        const sisaHari = Math.ceil((user.reseller_until - Date.now()) / (24*60*60*1000));
        statusText = `💎 RESELLER AKTIF\n📊 Trx: <b>${user.reseller_trx_count || 0}/${global.resellerMinTrx}</b>\n⏳ Sisa: <b>${sisaHari} hari</b>`;
    }
    const text = `💎 <b>PANDUAN RESELLER</b>\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `<b>Status Anda Saat Ini:</b>\n${statusText}\n` +
        `🎁 <b>Keuntungan Menjadi Reseller:</b>\n` +
        `✅ Mendapat diskon <b>${global.resellerDiscount}%</b> untuk SEMUA produk.\n\n` +
        `🚀 <b>Cara Menjadi Reseller:</b>\n` +
        `Lakukan TopUp saldo minimal <b>${formatRupiah(global.resellerMinTopup)}</b> (sekali topup).\n` +
        `Status Reseller aktif selama <b>${global.resellerDurationDays} hari</b>.\n\n` +
        `🔄 <b>Perpanjang Otomatis:</b>\n` +
        `Jika Anda berhasil melakukan <b>${global.resellerMinTrx} transaksi sukses</b> selama masa aktif, status reseller akan <b>otomatis diperpanjang</b> gratis!\n\n` +
        `⚠️ <b>Peringatan:</b>\n` +
        `Jika dalam masa aktif tidak mencapai <b>${global.resellerMinTrx} transaksi</b>, status akan kembali menjadi Member biasa.\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
    rkSet(userId, { screen: 'rk_reseller' });
    return rkSend(ctx, text, [[RK('🏧 TopUp Saldo Sekarang', 'success')], [RK('🏠 Menu Utama')]]);
}

// ---------- 🛡️ PETA TEKS PANEL ADMIN → DATA CALLBACK ----------
// Teks tombol panel admin (v9.80 reply keyboard) → data callback lama.
// Eksekusi lewat rkSynthCb() yang memanggil dispatcher callback asli,
// jadi SEMUA aksi admin lama tetap jalan tanpa diubah satu baris pun.
const RK_CBDATA = {
    '🛒 List Transaksi': 'adm:trxs',
    '💳 List Topup': 'adm:list_topup',
    '👥 Statistik User': 'adm:stats',
    '💰 Lihat Keuntungan': 'adm:profit',
    '💼 Cek Saldo H2H': 'adm:cekh2h',
    '📈 Set Markup Harga': 'adm:markup',
    '🌐 Cek IP Server': 'adm:cekipegress',
    '🏷️ Set Promo Harga': 'adm:promo',
    '🔧 Relay IP Statis (H2H)': 'adm:relaymenu',
    '➕ Tambah Produk': 'adm:add',
    '🗑️ Hapus Produk': 'adm:del',
    '✏️ Edit Deskripsi': 'adm:desc',
    '🧹 Hapus Operator Kosong': 'adm:dellop',
    '🔄 Sync Produk Provider': 'adm:synharga',
    '🧹 Hapus Produk Duplikat': 'adm:dedup',
    '💸 Kelola Saldo User': 'adm:balance_menu',
    '🚫 Blokir User': 'adm:block_menu',
    '🌐 Saldo Web Toko': 'adm:websaldo_menu',
    '📜 Mutasi Saldo Web': 'adm:websaldo_logs',
    '📜 Riwayat Kunjungan Web': 'adm:kunjunganweb',
    '💎 Setting Reseller': 'adm:reseller_menu',
    '🎁 Set Bonus Referral': 'adm:referral',
    '📋 List Referral': 'adm:referral_list',
    '📢 Set Banner': 'adm:banner',
    '🏷️ Set Versi': 'adm:setversion',
    '⏰ Set Expired Topup': 'adm:topup',
    '⏰ Set Jam Live Chat': 'adm:chat_schedule',
    '📢 Set Channel Wajib Join': 'adm:joinchannel',
    '📣 Set Channel Notip': 'adm:notipchannel',
    '🎛️ ON/OFF Metode Topup': 'adm:qris_toggle',
    '🖥️ Set Expired VPS': 'adm:vps_menu',
    '📣 Broadcast Pesan': 'adm:broadcast',
    '📰 Kirim Info Web': 'adm:webinfo',
    '🎨 Tema Web Toko (30 Tema)': 'adm:temaweb',
    '🧑‍💻 Chat Admin': 'chat_admin',
};

// ---------- 🔁 SINTESIS CALLBACK (teks tombol → dispatcher lama) ----------
// 🟩 [v9.84 FIX-TOMBOL-SINTESIS — AKAR "TOMBOL DOWNLOD APK MATI & SEMUA FITUR
//   ADMIN MATI"] Telegraf: `callbackQuery` adalah GETTER di prototype Context
//   (get callbackQuery() { return this.update.callback_query }) — assignment
//   `ctx.callbackQuery = {...}` adalah SILENT NO-OP (getter-only, tidak bisa
//   di-set) → di dalam dispatcher ctx.callbackQuery TETAP undefined →
//   `ctx.callbackQuery.data` melempar TypeError "Cannot read properties of
//   undefined (reading 'data')" → SEJAK v9.80 SEMUA tombol yang dieksekusi
//   lewat sintesis ini MATI TOTAL: 📱 Download APK, 34 tombol panel admin,
//   🧑‍💻 Chat Admin, dst. FIX: JANGAN mengubah ctx asli — buat context "anak"
//   dgn Object.create(ctx) lalu pasang callbackQuery & answerCbQuery sebagai
//   OWN-PROPERTY (menutupi getter induk). Semua method ctx lain (reply,
//   editMessageText, telegram, from, chat, message, dsb.) mewarisi ctx asli.
//   message_id callback = pesan bot TERAKHIR (lastBotMessageMap) supaya
//   editMessageText mengganti pesan menu/panel → UX sama dgn tombol inline.
async function rkSynthCb(ctx, cbData) {
    const userId = ctx.from.id;
    const __lastMsg = (global.lastBotMessageMap && global.lastBotMessageMap.get(userId)) || (ctx.message && ctx.message.message_id) || 0;
    const __fake = Object.create(ctx);
    // defineProperty WAJIB — assignment biasa diam-diam gagal karena
    // callbackQuery adalah getter-only di prototype chain (lihat catatan atas).
    Object.defineProperty(__fake, 'callbackQuery', {
        value: { id: 'rk80', from: ctx.from, chat_instance: 'rk80', message: { message_id: __lastMsg, chat: { id: userId }, date: Math.floor(Date.now() / 1000) }, data: cbData },
        writable: true, configurable: true, enumerable: true,
    });
    Object.defineProperty(__fake, 'msgId', {
        value: __lastMsg, // editMessageText/deleteMessage mengedit pesan bot terakhir (panel/menu) — UX sama dgn tombol inline
        writable: true, configurable: true, enumerable: true,
    });
    // teks tombol keyboard tidak punya callback asli → jawaban di-no-op-kan
    Object.defineProperty(__fake, 'answerCbQuery', { value: async () => {}, writable: true, configurable: true, enumerable: true });
    return await __ppobCbDispatch(__fake, async () => {});
}

// ---------- 🔒 GATE CHANNEL WAJIB JOIN (paritas dgn tombol inline) ----------
async function rkJoinGate(ctx) {
    const userId = ctx.from.id;
    if (!global.mustJoinChannel || adminIds.includes(userId)) return true;
    try {
        const joined = await checkUserJoinedChannel(userId);
        if (joined) return true;
        const channelUsername = global.mustJoinChannel.replace('@', '');
        const text = `🔒 <b>AKSES DITOLAK</b>\n\nAnda belum bergabung dengan channel kami!\nSilakan join channel terlebih dahulu.\n\n📢 <b>Channel:</b> ${escapeHtml(global.mustJoinChannel)}\n\n✅ Setelah join, klik tombol <b>"Saya Sudah Join"</b>.`;
        const kb = [[{ text: '📢 Join Channel', url: `https://t.me/${channelUsername}` }], [SBTN('✅ Saya Sudah Join', 'check_join')]];
        await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } });
        return false;
    } catch (e) { return true; }
}

// ---------- 🧭 ROUTER UTAMA TOMBOL KEYBOARD ----------
// Dipanggil dari bot.on('text') HANYA bila user tidak sedang menunggu input
// sesi (nomor tujuan, nominal topup, chat admin, input admin, dll).
// Return true = teks sudah ditangani (jangan diteruskan ke handler lain).
async function rkRouteMenu(ctx, txt) {
    const userId = ctx.from.id;
    const rk = await rkGetState(userId); // 🟩 v9.81: baca cache → fallback DB (state selamat dari restart)
    const isAdmin = adminIds.includes(userId);
    // 🔒 gate channel wajib join — hanya untuk teks tombol menu yang dikenal
    //   (chat biasa user TIDAK ikut dicek — paritas dengan tombol inline lama)
    if (RK_KNOWN_TEXTS.has(txt) && !(await rkJoinGate(ctx))) return true;

    // ---------- layar daftar operator ----------
    if (rk && rk.screen === 'rk_op') {
        if (txt === '➡️ Next') { await rkShowOperatorMenu(ctx, rk.kategori, (rk.page || 1) + 1); return true; }
        if (txt === '⬅️ Prev') { await rkShowOperatorMenu(ctx, rk.kategori, (rk.page || 1) - 1); return true; }
        if (txt === '⬅️ Kembali') { await sendMainMenu(ctx, 1); return true; }
        const hit = (rk.ops || []).find(o => o.btn === txt || o.name === txt);
        if (hit) { if (!(await rkJoinGate(ctx))) return true; await rkShowProductsByOperator(ctx, hit.id, 1); return true; }
        // 🟩 [v9.83] bukan tombol layar ini → JANGAN return false di sini; jatuh ke
        //   router global di bawah (peta admin + switch menu utama) supaya SEMUA
        //   tombol lain tetap hidup walau state layar masih menempel.
    }
    // ---------- layar daftar produk ----------
    if (rk && rk.screen === 'rk_prod') {
        if (txt === '➡️ Next') { await rkShowProductsByOperator(ctx, rk.operatorId, (rk.page || 1) + 1); return true; }
        if (txt === '⬅️ Prev') { await rkShowProductsByOperator(ctx, rk.operatorId, (rk.page || 1) - 1); return true; }
        if (txt === '⬅️ Kembali') { await rkShowOperatorMenu(ctx, rk.kategori, 1); return true; }
        // 🟩 [v9.82] indikator "📄 x/y" kini hidup — tampilkan ulang halaman yang sama
        if (/^📄\s*\d+\/\d+$/.test(txt)) { await rkShowProductsByOperator(ctx, rk.operatorId, rk.page || 1); return true; }
        const n = parseInt(String(txt).replace(/[^\d]/g, ''), 10);
        if (!isNaN(n) && String(n) === String(txt).trim()) {
            const hit = (rk.pageItems || []).find(p => p.num === n);
            if (hit) { if (!(await rkJoinGate(ctx))) return true; await promptDestination(ctx, hit.id); return true; }
        }
        // 🟩 [v9.83] jatuh ke router global — tombol menu utama/admin tetap hidup
    }
    // ---------- layar topup saldo ----------
    if (rk && rk.screen === 'rk_topup') {
        if (await rkProsesTopupCepat(ctx, txt)) return true;
        // 🟩 [v9.83] bukan tombol topup → jatuh ke router global (nol tombol mati)
    }
    // ---------- layar ajak teman ----------
    if (rk && rk.screen === 'rk_ref') {
        if (txt === '📋 Salin Link Referral') { await ctx.reply(rk.refLink || '').catch(() => {}); return true; }
        // 🟩 [v9.83] jatuh ke router global
    }
    // ---------- layar reseller ----------
    if (rk && rk.screen === 'rk_reseller') {
        if (txt === '🏧 TopUp Saldo Sekarang') { await rkTopupMenu(ctx); return true; }
        // 🟩 [v9.83] jatuh ke router global
    }
    // ---------- layar panel admin ----------
    if (rk && rk.screen === 'rk_admin') {
        // 🟩 v9.81: Next/Prev panel admin kini ber-guard admin (parity tombol lama)
        if (txt === '➡️ Next') { if (isAdmin) await showAdminPanel(ctx, 2); else await ctxReplyWithBanner(ctx, `🚫 <b>Akses ditolak</b> — tombol ini khusus admin.`); return true; }
        if (txt === '⬅️ Prev') { if (isAdmin) await showAdminPanel(ctx, 1); else await ctxReplyWithBanner(ctx, `🚫 <b>Akses ditolak</b> — tombol ini khusus admin.`); return true; }
        const cb = RK_CBDATA[txt];
        if (cb) {
            if (!isAdmin) { await ctxReplyWithBanner(ctx, `🚫 <b>Akses ditolak</b> — tombol ini khusus admin.`); return true; }
            await rkSynthCb(ctx, cb);
            return true;
        }
        // 🟩 [v9.83] bukan tombol panel admin → jatuh ke router global (dulu:
        //   return false → teks '🛡️ Panel Admin' & semua tombol menu utama MATI
        //   selama user masih di layar rk_admin — akar keluhan tombol mati)
    }
    // ==========================================================
    // 🟩 FIX-PUBLIK (v9.88 → revisi 2026-12-11): tombol MENU UTAMA wajib
    //   publik. '🧑‍💻 Chat Admin' tampil di menu utama SEMUA user (menuppob.js)
    //   dan versi inline-nya memang publik (terdaftar di __PPOB_EXACT). Tapi
    //   teks reply-keyboard-nya ikut terdaftar di peta RK_CBDATA (peta tombol
    //   panel admin) → router di bawah me-gate-nya dgn isAdmin → user biasa
    //   selalu dapat "🚫 Akses ditolak — tombol ini khusus admin". Rutekan
    //   tombol publik ini langsung SEBELUM gate admin — perilaku identik dgn
    //   menekan tombol inline yang sama.
    //   🟩 REQ-OWNER (2026-12-11): '📱 Download APK' DIHAPUS dari menu bot —
    //   install aplikasi kini lewat tombol "Install App" (PWA) di tab Info
    //   halaman web, jadi tidak perlu lagi dirutekan publik di sini.
    // ==========================================================
    const __pubTextCb = RK_CBDATA[txt];
    if (__pubTextCb && __pubTextCb === 'chat_admin') {
        await rkSynthCb(ctx, __pubTextCb);
        return true;
    }
    // ==========================================================
    // 🟩 [v9.82 FIX-TOMBOL-MATI #3] PANEL ADMIN JALAN WALAU STATE HILANG
    // ==========================================================
    // Dulu: tombol admin (mis. "💸 Kelola Saldo User") HANYA diproses saat
    // state layar 'rk_admin' masih ada. Kalau state basi/hilang (DO restart,
    // >6 jam, DB bersih), teks tombol jatuh ke switch menu utama → TIDAK ADA
    // matchnya → bot DIAM. Kini peta admin dicek juga di luar layar — tombol
    // admin tetap jalan kapan pun (guard admin tetap ketat).
    const __admCbAny = RK_CBDATA[txt];
    if (__admCbAny) {
        if (!isAdmin) { await ctxReplyWithBanner(ctx, `🚫 <b>Akses ditolak</b> — tombol ini khusus admin.`); return true; }
        rkSet(userId, { screen: 'rk_admin', page: 1 }); // pulihkan state layar admin
        await rkSynthCb(ctx, __admCbAny);
        return true;
    }
    // ==========================================================
    // 🟩 [v9.83] TOMBOL LAYAR LAIN JALAN DARI SEMBARANG LAYAR — NOL TOMBOL MATI
    // ==========================================================
    // Keyboard reply bersifat persisten di HP: user bisa menekan tombol topup /
    // referral / reseller / indikator halaman / operator halaman lain WALAU state
    // layar aktif bukan layar tombol itu. Semua teks berikut dicocokkan GLOBALLY
    // sehingga tidak ada lagi tombol yang terasa "tidak berfungsi".
    if (await rkProsesTopupCepat(ctx, txt)) return true;
    if (txt === '📋 Salin Link Referral') {
        const rkRef = rk || {};
        if (rkRef.refLink) { await ctx.reply(rkRef.refLink).catch(() => {}); }
        else { await rkReferralMenu(ctx); }
        return true;
    }
    if (txt === '🏧 TopUp Saldo Sekarang') { await rkTopupMenu(ctx); return true; }
    if (/^📄\s*\d+\/\d+$/.test(txt)) {
        if (rk && rk.operatorId) { await rkShowProductsByOperator(ctx, rk.operatorId, rk.page || 1); return true; }
        if (rk && rk.screen === 'rk_op' && rk.kategori) { await rkShowOperatorMenu(ctx, rk.kategori, rk.page || 1); return true; }
    }
    // Tombol OPERATOR dari halaman/keyboard yang sudah basi (state ganti layar
    // atau render gagal) → cocokkan NAMA operator langsung ke DB. Tanpa ini,
    // teks "🔴 TELKOMSEL" dsb. yang tak ada di slice halaman aktif jatuh diam.
    if (rk && rk.screen !== 'rk_prod' && txt.length <= 40 && /\s/.test(txt.trim())) {
        const __nmOp = txt.trim().replace(/^[^\p{L}\p{N}]+/u, '').trim(); // buang ikon emoji di depan
        if (__nmOp.length >= 2) {
            try {
                const __opRow = await dbGet(`SELECT * FROM operators WHERE name = ? COLLATE NOCASE LIMIT 1`, [__nmOp]);
                if (__opRow) { if (!(await rkJoinGate(ctx))) return true; await rkShowProductsByOperator(ctx, __opRow.id, 1); return true; }
            } catch (e) {}
        }
    }
    // ---------- MENU UTAMA (default — jalan walau state RK hilang,
    //             karena keyboard reply bersifat persisten di HP user) ----------
    switch (txt) {
        case '💰 Cek Saldo': {
            const user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]);
            const saldo = user?.saldo || 0;
            rkSet(userId, { screen: 'main', page: 1 });
            await rkSend(ctx, `💰 <b>SALDO KAMU</b>\n\n🆔 ID User: <code>${userId}</code>\n💰 Saldo: <b>${formatRupiah(saldo)}</b>\n\n💡 Isi saldo lewat tombol <b>"💳 TopUp Saldo"</b>.`, MENU_PPOB_MOD.rkMainKeyboardRows(isAdmin, 1));
            return true;
        }
        case '🧾 Riwayat': await rkHistory(ctx); return true;
        case '💳 TopUp Saldo': await rkTopupMenu(ctx); return true;
        case '🎁 Ajak Teman': await rkReferralMenu(ctx); return true;
        case '🛒 Reseller': await rkResellerGuide(ctx); return true;
        case '📡 Beli Kuota': await rkShowOperatorMenu(ctx, 'kuota', 1); return true;
        case '📱 Beli Pulsa': await rkShowOperatorMenu(ctx, 'pulsa', 1); return true;
        case '⏳ Masa Aktif': await rkShowOperatorMenu(ctx, 'masaaktif', 1); return true;
        case '🎮 TopUp Game': await rkShowOperatorMenu(ctx, 'game', 1); return true;
        case '⚡ Token PLN': await rkShowOperatorMenu(ctx, 'pln', 1); return true;
        case '👛 TopUp E-Wallet': await rkShowOperatorMenu(ctx, 'ewallet', 1); return true;
        case '➡️ Next': await sendMainMenu(ctx, 2); return true;
        case '⬅️ Back': await sendMainMenu(ctx, 1); return true;
        case '🧑‍💻 Chat Admin': await rkSynthCb(ctx, 'chat_admin'); return true;
        case '🛡️ Panel Admin':
            if (!isAdmin) { await ctxReplyWithBanner(ctx, `🚫 <b>Akses ditolak</b> — tombol ini khusus admin.`); return true; }
            await showAdminPanel(ctx, 1);
            return true;
        case '🧩 Sewa Script Tunneling':
            await ctxReplyWithBanner(ctx, `🧩 <b>SEWA SCRIPT TUNNELING</b>\n\nKlik tombol di bawah untuk membuka bot sewa script:`, { reply_markup: { inline_keyboard: [[{ text: '🔗 Buka Bot Sewa Script', url: 'https://t.me/RegisterrIP_bot' }]] } });
            return true;
        case '💼 Freelance Akun Gmail':
            await ctxReplyWithBanner(ctx, `💼 <b>FREELANCE AKUN GMAIL</b>\n\nKlik tombol di bawah untuk membuka bot freelance:`, { reply_markup: { inline_keyboard: [[{ text: '🔗 Buka Bot Freelance Gmail', url: 'https://t.me/buatgmail2bot' }]] } });
            return true;
    }
    return false;
}

// Daftar teks menu yang dikenal router (dipakai utk gate channel wajib join —
// cek join hanya dilakukan saat teks BENAR-BENAR tombol menu, bukan chat biasa)
const RK_KNOWN_TEXTS = new Set([
    ...Object.keys(RK_CBDATA),
    '💰 Cek Saldo', '🧾 Riwayat', '💳 TopUp Saldo', '🎁 Ajak Teman', '🛒 Reseller',
    '📡 Beli Kuota', '📱 Beli Pulsa', '⏳ Masa Aktif', '🎮 TopUp Game', '⚡ Token PLN',
    '👛 TopUp E-Wallet', '➡️ Next', '⬅️ Back', '⬅️ Prev', '⬅️ Kembali',
    '🛡️ Panel Admin', '🧩 Sewa Script Tunneling', '💼 Freelance Akun Gmail',
    '✍️ Masukan Nominal', '💰 Rp5.000', '💰 Rp10.000', '💰 Rp20.000', '💰 Rp50.000',
    '🚫 QRIS Otomatis OFF', '📋 Salin Link Referral', '🏧 TopUp Saldo Sekarang',
]);

// ==========================================================
// 🎨 [v9.74] IKON EMOJI PREMIUM PER OPERATOR — tiap operator dapat ikon
// emoji BERWARNA yang mewakili brand/kategorinya di tombol menu.
// (Logo gambar TIDAK bisa ditempel di dalam tombol Telegram — tombol =
// teks — jadi ini representasi logo terdekat yang resmi didukung Telegram.)
// Urutan cek: brand spesifik dulu → kata kategori → fallback 🛒.
// ==========================================================
function ikonOperator(nama) {
    const n = String(nama || '').toUpperCase();
    const has = (...ws) => ws.some(w => n.indexOf(w) >= 0);
    /* ── e-wallet & kartu (warna brand masing-masing) ── */
    if (has('GOPAY')) return '💚';
    if (has('GOJEK')) return '🏍️';
    if (has('GRAB')) return '🟢';
    if (has('OVO')) return '💜';
    if (has('DANA')) return '💙';
    if (has('SHOPEE')) return '🧡';
    if (has('LINKAJA')) return '❤️';
    if (has('SAKUKU')) return '💛';
    if (has('ASTRAPAY')) return '💰';
    if (has('DOKU')) return '🔵';
    if (has('TOL ')) return '🛣️';
    if (has('BRIZZI')) return '🎫';
    if (has('ISAKU', 'KASPRO', 'TAPCASH', 'FLAZZ', 'BRIVA', 'BCA', 'BNI', 'BRI ', 'MANDIRI', 'ATM')) return '💳';
    /* ── game & voucher game ── */
    if (has('GEMSCHOOL')) return '🎓';
    if (has('LIFE AFTER')) return '🧟';
    if (has('GARENA')) return '🔥';
    if (has('FREE FIRE')) return '🔥';
    if (has('MOBILE LEGEND')) return '💎';
    if (has('RAZER')) return '🐍';
    if (has('UNIPIN')) return '🎫';
    if (has('STEAM')) return '🎮';
    if (has('GOOGLE PLAY')) return '▶️';
    if (has('PUBG')) return '🪖';
    if (has('BLOOD STRIKE')) return '🩸';
    if (has('POINT BLANK', 'CALL OF DUTY', 'DELTA FORCE', 'ARENA BREAKOUT')) return '🎯';
    if (has('ARENA OF VALOR', 'LOKAPALA')) return '⚔️';
    if (has('HONOR OF KINGS')) return '👑';
    if (has('ROBLOX')) return '🧱';
    if (has('SPEED DRIFTER')) return '🏎️';
    if (has('FC MOBILE')) return '⚽';
    if (has('MAGIC CHESS')) return '♟️';
    if (has('WEREWOLF')) return '🐺';
    if (has('ZEPETO')) return '👤';
    if (has('MAXIM', 'INDRIVER')) return '🚗';
    if (has('EDC', 'MINI ATM')) return '🏧';
    if (has('INDOMARET')) return '🏪';
    if (has('H2H')) return '🔍';
    /* ── streaming / voucher konten ── */
    if (has('GENFLIX', 'NETFLIX')) return '🎬';
    if (has('VIDIO', 'WETV')) return '📺';
    if (has('WIFI ID')) return '📶';
    /* ── masa aktif (seragam kategori) ── */
    if (has('MASA AKTIF')) return '⏳';
    /* ── telco (warna brand) ── */
    if (has('TELKOMSEL', 'TSEL')) return '🔴';
    if (has('XL', 'AXIS')) return '🔵';
    if (has('INDOSAT', 'IM3', 'ISAT')) return '🟡';
    if (has('TRI', 'THREE')) return '🟣';
    if (has('SMARTFREN', 'BY U', 'BYU')) return '🟠';
    if (has('NASIONAL')) return '📶';
    /* ── kategori umum ── */
    if (has('PLN', 'LISTRIK')) return '⚡';
    if (has('KUOTA', 'DATA', 'INTERNET')) return '📶';
    if (has('PULSA')) return '📱';
    if (has('E-WALLET', 'EWALLET', 'SALDO', 'DOMPET')) return '👛';
    return '🛒';
}

// ==========================================================
// FUNGSI UI USER
// ==========================================================
async function showOperatorMenu(ctx, kategori) {
    const namaKategori = { kuota: '📶 Beli Kuota', masaaktif: '⏳ Masa Aktif', pln: '⚡ Token PLN', pulsa: '📱 Beli Pulsa', game: '🎮 TopUp Game', ewallet: '👛 TopUp E-Wallet' }[kategori] || kategori;
    /* 🟩 REQ-OWNER (2026-12-05 v10): FLAZZ BCA DIHAPUS dari menu bot — operator
       FLAZZ tidak pernah tampil di daftar e-wallet (lapisan UI, cadangan di
       atas sapu bersih boot & filter sync). */
    const operators = (await dbAll(`SELECT * FROM operators WHERE category = ? ORDER BY name ASC`, [kategori])).filter(o => !/flazz/i.test(String((o && o.name) || '')));
    let kb = [[PBTN('🔙 Kembali', 'back_menu')]];
    if (!operators.length) return safeEdit(ctx, `⚠️ Tidak ada operator untuk kategori <b>${namaKategori}</b>.`, { reply_markup: { inline_keyboard: kb } });
    if (operators.length === 1) return await showProductsByOperator(ctx, operators[0].id, 1);
    let keyboard = [];
    // 🟩 v9.74: ikon emoji premium per operator (warna brand), bukan emoji kategori seragam
    operators.forEach(op => { keyboard.push([PBTN(`${ikonOperator(op.name)} ${op.name}`, `op:${op.id}:1`)]); });
    keyboard.push([PBTN('🔙 Kembali', 'back_menu')]);
    let textPilih = '⚡ Silahkan Pilih operator di bawah:';
    if (kategori === 'game') textPilih = '⚡ Silahkan Pilih game di bawah:';
    if (kategori === 'ewallet') textPilih = '⚡ Silahkan pilih e-wallet di bawah:';
    await safeEdit(ctx, `🛒 <b>${namaKategori}</b>\n\n${textPilih}`, { reply_markup: { inline_keyboard: keyboard } });
}

async function showProductsByOperator(ctx, operatorId, page) {
    const op = await dbGet(`SELECT * FROM operators WHERE id = ?`, [operatorId]);
    let kb = [[PBTN('🔙 Kembali', 'back_menu')]];
    if (!op) return safeEdit(ctx, `⚠️ Operator tidak ditemukan.`, { reply_markup: { inline_keyboard: kb } });
    // 🟩 v9.59: tanpa tanda gangguan — query produk bersih (tanpa subquery product_gangguan).
    // 🟩 REQ-OWNER (2026-12-04 v9.46): URUTAN HARGA TERMURAH DI ATAS (ascending).
    //   Markup dihitung per kategori (semua produk dlm 1 operator = 1 kategori) dan
    //   promo potongan flat/persen — keduanya monoton thd harga modal, jadi urut
    //   berdasarkan `cost` = urut berdasarkan harga jual final. Tie-break dgn id
    //   (stabil antar halaman). Tampilan di katalog web (webkuota.js) sdh cost ASC.
    const allProducts = await dbAll(`SELECT p.* FROM products p WHERE p.operator_id = ? AND p.is_hidden = 0 ORDER BY p.cost ASC, p.id ASC`, [operatorId]);
    if (!allProducts.length) return safeEdit(ctx, `⚠️ Produk tidak tersedia.`, { reply_markup: { inline_keyboard: kb } });
    const totalPages = Math.max(1, Math.ceil(allProducts.length / ITEMS_PER_PAGE));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (currentPage - 1) * ITEMS_PER_PAGE;
    const pageProducts = allProducts.slice(startIdx, startIdx + ITEMS_PER_PAGE);
    let text = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🛒 <b>PRODUK ${op.name.toUpperCase()}</b>\n📦 <b>Total Produk: ${allProducts.length}</b> <i>(urut harga termurah ↑)</i>\n\n`;
    const btns = [];
    // 🟩 v9.59: daftar produk bersih — semua produk tampil NORMAL tanpa tanda ⚠️
    for (let i = 0; i < pageProducts.length; i++) { const p = pageProducts[i]; const num = startIdx + i + 1; const hInfo = await hitungHarga(p.cost, op.category, ctx.from.id); const hargaTxt = hInfo.pakaiPromo ? `<s>${formatRupiah(hInfo.dasar)}</s> ${formatRupiah(hInfo.final)}` : formatRupiah(hInfo.final); text += `<b>${num}.</b> <b>${escapeHtml(p.name)}</b>\n`; if (p.description) text += `   📝 <i>${escapeHtml(p.description).replace(/\n/g, '\n   ')}</i>\n`; text += `   💰 ${hargaTxt}${hInfo.pakaiPromo ? ' 🏷️' : ''}\n`; text += `\n`; btns.push(PBTN(String(num), `prod:${p.id}`)); }
    const buttons = [];
    for (let i = 0; i < btns.length; i += 3) buttons.push(btns.slice(i, i + 3));
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `op:${op.id}:${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `op:${op.id}:${currentPage + 1}`));
    if (totalPages > 1) buttons.push(navRow);
    buttons.push([PBTN('⬅️ Kembali', 'back_menu')]);
    text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n👇 <b>Pilih nomor produk di bawah:</b>`;
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: buttons } });
}

// ==========================================================
// PROMPT DESTINATION
// ==========================================================
async function promptDestination(ctx, prodId) {
    const prod = await dbGet(`SELECT p.*, o.name as op_name, o.category FROM products p JOIN operators o ON p.operator_id = o.id WHERE p.id = ?`, [prodId]);
    if (!prod) return ctxReplyWithBanner(ctx, `Produk tidak ditemukan.`);
    /* 🟩 REQ-OWNER (2026-12-03 v2): fitur "Produk Gangguan" DIHAPUS — semua
       produk dianggap normal & TETAP BISA DIBELI (penolakan gangguan dihapus). */
    const hInfo = await hitungHarga(prod.cost, prod.category, ctx.from.id);
    const hargaJual = hInfo.final;
    const kategori = prod.category;
    const opName = (prod.op_name || '').toUpperCase();
    let label, example, note = '';
    let opPrefix = '🏷️';
    let opNameLabel = 'Operator';
    if (kategori === 'game') { opPrefix = '🎮'; opNameLabel = 'Game'; } 
    else if (kategori === 'pln') { opPrefix = '⚡'; opNameLabel = 'PLN'; } 
    else if (kategori === 'kuota') { opPrefix = '📶'; opNameLabel = 'Operator'; } 
    else if (kategori === 'pulsa') { opPrefix = '📱'; opNameLabel = 'Operator'; } 
    else if (kategori === 'masaaktif') { opPrefix = '⌛'; opNameLabel = 'Operator'; }
    if (kategori === 'pln') {
        label = 'Nomor Meter PLN';
        example = '12345678901 (11-12 digit)';
        note = '\n⚠️ <i>Pastikan nomor meter benar (11 atau 12 digit).</i>';
    } else if (kategori === 'game') {
        label = 'User ID / ID Game';
        example = '1234567890';
        if (prod.name.toUpperCase().includes('MOBILE LEGEND') || opName.includes('MOBILE LEGEND')) {
            example = '2110488968 19883';
            note = '\n📌 <b>FORMAT MOBILE LEGENDS:</b>\n✅ <b>ID(spasi)ServerID</b>\n👉 <b>Contoh:</b> <code>2110488968 19883</code>';
        } else if (prod.name.toUpperCase().includes('FREE FIRE') || opName.includes('FREE FIRE')) {
            example = '1234567890';
            note = '\n📌 <b>FORMAT FREE FIRE:</b>\n✅ <b>Hanya ID Akun</b> (8-15 digit)';
        } else if (prod.name.toUpperCase().includes('PUBG') || opName.includes('PUBG')) {
            example = '5123456789';
            note = '\n📌 <b>FORMAT PUBG MOBILE:</b>\n✅ <b>Hanya UID</b> (9-15 digit)';
        } else {
            note = '\n📌 <b>FORMAT ID GAME:</b>\n✅ <b>Hanya User ID</b> (6-15 digit)';
        }
    } else if (kategori === 'pulsa' || kategori === 'kuota' || kategori === 'masaaktif' || kategori === 'ewallet') {
        label = 'Nomor HP Tujuan';
        example = '081234567890';
        note = '\n📌 <i>Format: 08xxxxxxxxxx (10-13 digit).</i>';
    } else {
        label = 'Nomor Tujuan / ID';
        example = '081234567890 / 123456789 (ID)';
        note = '';
    }

    setSession(ctx.from.id, {
        step: 'await_nomor',
        produk: prod.code,
        produkId: prod.id,
        kategori: prod.category,
        harga_modal: prod.cost,
        harga_jual: hargaJual,
        harga_sebelum: hInfo.dasar,
        pakai_promo: hInfo.pakaiPromo,
        keterangan: prod.name,
        op_name: prod.op_name
    });

    const hargaLine = hInfo.pakaiPromo
        ? `💳 <b>Harga:</b> <s>${formatRupiah(hInfo.dasar)}</s> <b>${formatRupiah(hInfo.final)}</b>\n🏷️ <b>Promo Global:</b> HEMAT ${formatRupiah(hInfo.dasar - hInfo.final)}\n\n`
        : `💳 <b>Harga:</b> ${formatRupiah(hargaJual)}\n\n`;
    // 🟩 v9.59: peringatan "PRODUK SEDANG GANGGUAN" DIHAPUS — konfirmasi bersih.
    const text = `✨ <b>Konfirmasi Pembelian</b>\n\n` +
        `${opPrefix} <b>${opNameLabel}:</b> ${escapeHtml(opName)}\n` +
        `🔗 <b>Produk:</b> ${escapeHtml(prod.name)}\n` +
        hargaLine +
        `📨 <b>Ketik ${label}:</b>\n` +
        `📌 <b>Contoh:</b> <code>${example}</code>${note}`;

    const kb = { keyboard: [[RK('❌ Batal', 'danger'), RK('🏠 Menu Utama')]], resize_keyboard: true, is_persistent: true };
    // 🟩 [v9.80] reply keyboard: edit pesan lama PASTI ditolak Telegram (markup
    //   keyboard bukan inline) → safeEdit otomatis jatuh ke kirim pesan baru.
    await safeEdit(ctx, text, { reply_markup: kb }, false);
}

// ==========================================================
// HELPER: REFERRAL BONUS
// ==========================================================
async function giveReferralBonus(userId, refId, produkName, buyerName) {
    try {
        const buyerInfo = await dbGet(`SELECT referred_by FROM users WHERE user_id = ?`, [userId]);
        if (!buyerInfo || !buyerInfo.referred_by) return;
        const referrerId = buyerInfo.referred_by;
        const bonus = global.referralBonusAmount;
        const existingBonus = await dbGet(`SELECT id FROM referral_earnings WHERE transaction_ref = ?`, [refId]);
        if (existingBonus) return;
        // 🟩 FIX v9.61 BONUS DOBEL: klaim atomik — INSERT dulu (index UNIK
        //   transaction_ref menolak duplikat), saldo referrer hanya ditambah
        //   bila INSERT berhasil (changes=1). Dulu: cek-then-insert bisa
        //   dilewati 2 proses bersamaan → saldo referrer nambah 2x.
        const __insBonus = await dbRun(`INSERT OR IGNORE INTO referral_earnings (referrer_id, referred_id, transaction_ref, bonus) VALUES (?, ?, ?, ?)`, [referrerId, userId, refId, bonus]);
        if (!__insBonus || __insBonus.changes === 0) return;
        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [bonus, referrerId]);
        const referrerUser = await dbGet(`SELECT username, first_name, saldo FROM users WHERE user_id = ?`, [referrerId]);
        await telegramSendMessageWithBanner(referrerId, `🎁 <b>BONUS REFERRAL MASUK!</b>\n\n💰 <b>Bonus:</b> ${formatRupiah(bonus)}\n👤 <b>Dari:</b> ${buyerName}\n📦 <b>Produk:</b> ${escapeHtml(produkName)}\n🧾 <b>Ref:</b> <code>${refId}</code>\n💼 <b>Saldo Anda Sekarang:</b> ${formatRupiah(referrerUser?.saldo || 0)}`).catch(() => {});
        await notifyAdmins(`🎁 <b>BONUS REFERRAL DIBAGIKAN</b>\n\n👤 Referrer: <code>${referrerId}</code>\n👤 Buyer: ${buyerName} (<code>${userId}</code>)\n💰 Bonus: ${formatRupiah(bonus)}\n🧾 Ref: <code>${refId}</code>`).catch(() => {});
    } catch (e) { console.error('[REFERRAL] Error:', e.message); }
}

// ==========================================================
// 🟩 REQ-OWNER (2026-12-05 v9.59): FITUR TANDA GANGGUAN PRODUK DIHAPUS.
//   Semua helper tanda gangguan (ggMarkFailed/ggMarkSuccess/ggGetByCode/
//   ggSweepExpired/ggWib/showGangguanReport) dibuang — tidak ada lagi
//   penandaan otomatis dari transaksi gagal maupun dari status provider.
//   Semua produk SELALU tampil normal & bisa dibeli.
// ==========================================================

// ==========================================================
// BACKGROUND TRANSACTION PROCESSOR
// ==========================================================
async function processTransactionInBackground(data) {
    const { userId, produk, nomor, kategori, keterangan, op_name, harga_modal, harga_jual, refId, isAdmin, uName, processingMessageId } = data;

    try {
        let res = await withH2HLimit(() => oke.requestH2H(produk, nomor, refId));
        let parsed = oke.parseResponse(res);
        let finalStatus = parsed.status;
        let finalSn = parsed.sn || '';
        let finalMsg = cleanH2HMessage(parsed.message);

        if (finalStatus === 'FAILED') {
            await new Promise(r => setTimeout(r, 3000));
            try {
                const confirmRes = await withH2HLimit(() => oke.checkStatus(refId, produk, nomor));
                const confirmParsed = oke.parseResponse(confirmRes);
                if (confirmParsed.status === 'SUCCESS') {
                    finalStatus = 'SUCCESS';
                    finalSn = confirmParsed.sn || finalSn;
                    finalMsg = cleanH2HMessage(confirmParsed.message || finalMsg);
                } else if (confirmParsed.status === 'PENDING') {
                    finalStatus = 'PENDING';
                    finalMsg = cleanH2HMessage(confirmParsed.message || finalMsg);
                } else {
                    await new Promise(r => setTimeout(r, 5000));
                    const confirmRes2 = await withH2HLimit(() => oke.checkStatus(refId, produk, nomor));
                    const confirmParsed2 = oke.parseResponse(confirmRes2);
                    if (confirmParsed2.status === 'SUCCESS') {
                        finalStatus = 'SUCCESS';
                        finalSn = confirmParsed2.sn || finalSn;
                        finalMsg = cleanH2HMessage(confirmParsed2.message || finalMsg);
                    } else if (confirmParsed2.status === 'PENDING') {
                        finalStatus = 'PENDING';
                        finalMsg = cleanH2HMessage(confirmParsed2.message || finalMsg);
                    }
                }
            } catch (e) { }
        }

        if (finalStatus === 'PENDING') {
            const maxWaitMs = 60000;
            const pollIntervalMs = 3000;
            const startTime = Date.now();
            let pollCount = 0;
            while (Date.now() - startTime < maxWaitMs && finalStatus === 'PENDING') {
                pollCount++;
                await new Promise(r => setTimeout(r, pollIntervalMs));
                try {
                    const checkRes = await withH2HLimit(() => oke.checkStatus(refId, produk, nomor));
                    const checkParsed = oke.parseResponse(checkRes);
                    if (checkParsed.status === 'SUCCESS') {
                        finalStatus = 'SUCCESS';
                        finalSn = checkParsed.sn || finalSn;
                        finalMsg = cleanH2HMessage(checkParsed.message || finalMsg);
                        break;
                    } else if (checkParsed.status === 'FAILED') {
                        await new Promise(r => setTimeout(r, 5000));
                        const confirmRes = await withH2HLimit(() => oke.checkStatus(refId, produk, nomor));
                        const confirmParsed = oke.parseResponse(confirmRes);
                        if (confirmParsed.status === 'FAILED') {
                            finalStatus = 'FAILED';
                            finalMsg = cleanH2HMessage(confirmParsed.message || finalMsg);
                            break;
                        } else if (confirmParsed.status === 'SUCCESS') {
                            finalStatus = 'SUCCESS';
                            finalSn = confirmParsed.sn || finalSn;
                            finalMsg = cleanH2HMessage(confirmParsed.message || finalMsg);
                            break;
                        }
                    }
                } catch (e) { }
            }
            if (finalStatus === 'PENDING') { }
        }

        await updateTransactionStatus(refId, finalStatus, finalSn, finalMsg);

        // 🟩 v9.59: penandaan gangguan otomatis DIHAPUS — status trx tidak
        //   lagi mengubah apa pun pada produk (semua produk tetap normal).

        const balanceInfo = await fetchH2HBalanceInfo();

        let text;
        let keyboard;

        if (finalStatus === 'SUCCESS') {
            const isPlnTrx = kategori === 'pln';
            const isGameTrx = kategori === 'game';
            // 🟩 FIX v9.61 REFUND DOBEL: undo-refund (sukses setelah refund)
            //   kini KLAIM ATOMIK — hanya satu proses yg berhasil mengubah
            //   flag 1→0 dan memotong saldo (dulu: snapshot bisa basi →
            //   potong/pulihkan dobel saat tick & handler jalan bersamaan).
            const __undoTrx = await dbGet(`SELECT saldo_refunded FROM transactions WHERE ref_id = ?`, [refId]);
            if (__undoTrx?.saldo_refunded === 1 && !isAdmin) {
                const __undo = await dbRun(`UPDATE transactions SET saldo_refunded = 0, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 1`, [refId]);
                if (__undo && __undo.changes > 0) {
                    await dbRun(`UPDATE users SET saldo = saldo - ? WHERE user_id = ?`, [harga_jual, userId]);
                }
            }
            if (isPlnTrx) {
                text = `✅ <b>TRANSAKSI BERHASIL</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Nomor Meter: <code>${nomor}</code>\n💵 Harga: ${formatRupiah(harga_jual)}\n🧾 Ref: <code>${refId}</code>\n`;
                if (finalSn) text += `\n🔑 <b>TOKEN PLN:</b>\n⚡ <code>${finalSn}</code>\n\n⚡ Silakan simpan token listrik Anda.\n❗ Token akan otomatis terhapus\n🏠 jika Anda menekan Menu Utama,\n🔄 Kembali, atau Start Ulang.\n📌 Pastikan token sudah disalin\n📋 Sebelum melanjutkan agar tidak hilang`;
                await notifyAdmins(`🎉 <b>PEMBELIAN SUKSES (PLN)</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n${finalSn ? `🔑 TOKEN PLN: <code>${finalSn}</code>\n` : ''}${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
            } else if (isGameTrx) {
                text = `✅ <b>TRANSAKSI BERHASIL</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 ID Game: <code>${nomor}</code>\n💵 Harga: ${formatRupiah(harga_jual)}\n🧾 Ref: <code>${refId}</code>\n`;
                if (finalSn) text += `🔢 <b>SN:</b> <code>${finalSn}</code>\n`;
                text += `\n✅ <b>Pembelian sukses diproses.</b>`;
                await notifyAdmins(`🎉 <b>PEMBELIAN SUKSES (GAME)</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n${finalSn ? `🔢 SN: <code>${finalSn}</code>\n` : ''}${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
            } else {
                text = `✅ <b>TRANSAKSI BERHASIL</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Nomor: <code>${nomor}</code>\n💵 Harga: ${formatRupiah(harga_jual)}\n🧾 Ref: <code>${refId}</code>\n\n✅ <b>Pembelian sukses diproses.</b>`;
                await notifyAdmins(`🎉 <b>PEMBELIAN SUKSES</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n💵 Harga: ${formatRupiah(harga_jual)}${finalSn ? `\n🔢 SN: <code>${finalSn}</code>` : ''}\n${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
            }
            await giveReferralBonus(userId, refId, keterangan, uName);
            if (!isAdmin) await incrementResellerTrx(userId);
            keyboard = [[PBTN('🏠 Menu Utama', 'back_menu')]];
        } else if (finalStatus === 'FAILED') {
            // 🟩 FIX v9.61 REFUND DOBEL: klaim ATOMIK di DB — proses pertama
            //   yg berhasil mengubah flag 0→1 (changes=1) yg berhak refund;
            //   proses lain (tick/manual/cron) melihat changes=0 → dilewati.
            const __claim = await dbRun(`UPDATE transactions SET saldo_refunded = 1, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 0`, [refId]);
            if (!isAdmin && __claim && __claim.changes > 0) {
                await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [harga_jual, userId]);
            }
            const isKuotaTrx = kategori === 'kuota';
            const isUnregFail = isKuotaTrx && isUnregFailure(finalMsg);
            if (isUnregFail) {
                const unregInfo = getUnregInstructions(op_name);
                text = `⚠️ <b>NOMOR BELUM DI UNREG</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Nomor: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n\n❌ <b>Transaksi ditolak!</b> Nomor Anda <b>masih memiliki paket aktif</b>.\n\n📝 <b>Silakan UNREG terlebih dahulu</b> sebelum membeli paket baru.\n\n${unregInfo}\n\n⚠️ <b>Setelah UNREG, tunggu 1-2 menit</b> lalu coba beli lagi.\n`;
                if (!isAdmin) text += `\n💰 Saldo telah dikembalikan: ${formatRupiah(harga_jual)}`;
                await notifyAdmins(`⚠️ <b>PEMBELIAN GAGAL (UNREG)</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n📝 ${escapeHtml(finalMsg)}${!isAdmin ? `\n💰 Saldo dikembalikan: ${formatRupiah(harga_jual)}` : '\n👑 Mode: Admin Gratis'}\n${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
                keyboard = [[PBTN('🔙 Menu Utama', 'back_menu')]];
            } else {
                text = `❌ <b>TRANSAKSI GAGAL</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n🙏 Maaf, transaksi gagal. Silakan coba lagi nanti.`;
                if (!isAdmin) text += `\n\n💰 Saldo telah dikembalikan: ${formatRupiah(harga_jual)}`;
                await notifyAdmins(`❌ <b>PEMBELIAN GAGAL</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n📝 ${escapeHtml(finalMsg)}${!isAdmin ? `\n💰 Saldo dikembalikan: ${formatRupiah(harga_jual)}` : '\n👑 Mode: Admin Gratis'}\n${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
                keyboard = [[PBTN('🛒 Beli Lagi', 'back_menu')]];
            }
        } else {
            // 🟩 FIX v9.61 REFUND DOBEL: timeout 60 dtk = persis batas tick
            //   safety-net (created_at <= now-1mnt) → dulu tick & handler
            //   timeout bisa refund BERSAMAAN utk trx yg sama (saldo nambah
            //   2x). Kini klaim atomik: hanya satu yg dapat changes=1.
            const __claim = await dbRun(`UPDATE transactions SET saldo_refunded = 1, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 0`, [refId]);
            if (!isAdmin && __claim && __claim.changes > 0) {
                await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [harga_jual, userId]);
            }
            await updateTransactionStatus(refId, 'FAILED', '', `Timeout 60s - transaksi gagal (auto-refund)`);
            text = `❌ <b>TRANSAKSI GAGAL (TIMEOUT)</b>\n\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n🙏 Maaf, transaksi gagal (timeout 60s)`;
            if (!isAdmin) text += `\n\n💰 Saldo telah dikembalikan: ${formatRupiah(harga_jual)}`;
            await notifyAdmins(`❌ <b>TRANSAKSI GAGAL (TIMEOUT 60s)</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(keterangan)}\n🎯 Tujuan: <code>${nomor}</code>\n🧾 Ref: <code>${refId}</code>\n📝 Status: Timeout 60s - auto-refund\n${!isAdmin ? `💰 Saldo dikembalikan: ${formatRupiah(harga_jual)}` : '👑 Mode: Admin Gratis'}\n${balanceInfo.text}`, {}, `struk:p_${refId}`).catch(()=>{});
            keyboard = [[PBTN('🛒 Beli Lagi', 'back_menu')]];
        }
        
        // ✅ KIRIM NOTIP PEMBELIAN KE CHANNEL (semua status)
        await notifyChannelPurchase({
            userId,
            uName,
            keterangan,
            nomor,
            refId,
            harga_jual,
            finalStatus,
            finalSn,
            kategori,
            finalMsg
        });
        
        // ✅ AUTO-DELETE pesan "TRANSAKSI SEDANG DIPROSES" agar tidak menumpuk
        if (processingMessageId) {
            await bot.telegram.deleteMessage(userId, processingMessageId).catch(() => {});
        }
        
        await sendBackgroundNotification(userId, text, { reply_markup: { inline_keyboard: keyboard } });

    } catch (e) {
        // 🟩 FIX v9.61 REFUND DOBEL: catch-error juga klaim atomik (0→1).
        const __claim = await dbRun(`UPDATE transactions SET saldo_refunded = 1, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ? AND saldo_refunded = 0`, [refId]).catch(() => null);
        if (!isAdmin && __claim && __claim.changes > 0) {
            await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [harga_jual, userId]).catch(() => {});
        }
        await updateTransactionStatus(refId, 'FAILED', '', `Error: ${e.message}`).catch(() => {});
        
        // ✅ KIRIM NOTIP ERROR KE CHANNEL
        await notifyChannelPurchase({
            userId,
            uName,
            keterangan,
            nomor,
            refId,
            harga_jual,
            finalStatus: 'FAILED',
            finalSn: '',
            kategori,
            finalMsg: `Error sistem: ${e.message}`
        });
        
        // ✅ AUTO-DELETE pesan processing saat error
        if (processingMessageId) {
            await bot.telegram.deleteMessage(userId, processingMessageId).catch(() => {});
        }
        
        await sendBackgroundNotification(userId, 
            `❌ <b>TRANSAKSI GAGAL (ERROR)</b>\n\n🧾 Ref: <code>${refId}</code>\n📦 Produk: ${escapeHtml(keterangan)}\n📝 Error: <code>${escapeHtml(e.message)}</code>\n${!isAdmin ? `\n💰 Saldo telah dikembalikan: ${formatRupiah(harga_jual)}` : ''}`,
            { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Utama', 'back_menu')]] } }
        ).catch(() => {});
    }
}

// ==========================================================
// PROCESS PURCHASE (NON-BLOCKING / BACKGROUND MODE)
// ==========================================================
async function processPurchase(ctx, prodId) {
    const userId = ctx.from.id;
    const session = getSession(userId);
    let kb = [[PBTN('🔙 Menu', 'back_menu')]];
    
    if (!session.nomor) { 
        clearSession(userId); 
        return safeEdit(ctx, `⚠️ Sesi kedaluwarsa. Silakan ulangi.`, { reply_markup: { inline_keyboard: kb } }, false); 
    }

    const finalValidation = validateDestination(session.nomor, session.kategori, session.op_name, session.keterangan);
    if (!finalValidation.valid) {
        clearSession(userId);
        let kbFail = [[PBTN('🔄 Coba Lagi', `prod:${session.produkId}`)], [PBTN('🔙 Menu', 'back_menu')]];
        return safeEdit(ctx, finalValidation.message, { reply_markup: { inline_keyboard: kbFail } }, false);
    }
    if (finalValidation.cleanValue && finalValidation.cleanValue !== session.nomor) {
        setSession(userId, { nomor: finalValidation.cleanValue });
        session.nomor = finalValidation.cleanValue;
    }

    let user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]);
    if (!user) { 
        await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?) ON CONFLICT(user_id) DO NOTHING`, [userId, ctx.from.username || '', ctx.from.first_name || 'User']); 
        user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]); 
    }
    const isAdmin = adminIds.includes(userId);
    const uName = ctx.from.username ? `@${ctx.from.username}` : escapeHtml(ctx.from.first_name || 'User');
    
    if (!isAdmin) {
        if (!user || user.saldo <= 0) { 
            clearSession(userId); 
            let kbFail = [[PBTN('💳 TopUp Saldo', 'topup_menu')], [PBTN('🔙 Menu', 'back_menu')]]; 
            return safeEdit(ctx, `🚫 <b>GAGAL MEMBELI!</b>\n\nMaaf, saldo Anda saat ini adalah <b>Rp 0</b>.\n💵 Harga Produk: ${formatRupiah(session.harga_jual)}\n\n👉 Silakan lakukan TopUp terlebih dahulu.`, { reply_markup: { inline_keyboard: kbFail } }, false); 
        }
        else if (user.saldo < session.harga_jual) { 
            clearSession(userId); 
            let kbFail = [[PBTN('💳 TopUp Saldo', 'topup_menu')], [PBTN('🔙 Menu', 'back_menu')]]; 
            return safeEdit(ctx, `⚠️ <b>Saldo Tidak Cukup</b>\n\n💰 Saldo Anda: ${formatRupiah(user.saldo)}\n💵 Harga Produk: ${formatRupiah(session.harga_jual)}\n\nSilakan TopUp terlebih dahulu.`, { reply_markup: { inline_keyboard: kbFail } }, false); 
        }
        await dbRun(`UPDATE users SET saldo = saldo - ? WHERE user_id = ?`, [session.harga_jual, userId]);
    }
    
    const refId = generateRefId();
    
    const processingMsg = await safeEdit(ctx, 
        `⏳ <b>TRANSAKSI SEDANG DIPROSES</b>\n\n` +
        `📦 Produk: ${escapeHtml(session.keterangan)}\n` +
        `🎯 Tujuan: <code>${session.nomor}</code>\n` +
        `💵 Harga: ${formatRupiah(session.harga_jual)}\n` +
        `🧾 Ref: <code>${refId}</code>\n\n` +
        `<i>⏱️ Estimasi: 5-60 detik</i>\n<i>📌 Pesan ini akan otomatis terhapus</i>`,
        {},
        false
    );
    
    await saveTransaction(refId, userId, session.produk, session.nomor, session.harga_modal, session.harga_jual);
    await notifyAdmins(`🛒 <b>PEMBELIAN BARU</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n📦 Produk: ${escapeHtml(session.keterangan)}\n🎯 Tujuan: <code>${session.nomor}</code>\n💵 Harga: ${formatRupiah(session.harga_jual)}\n🧾 Ref: <code>${refId}</code>${isAdmin ? '\n👑 Mode: Admin Gratis' : ''}`, {}, `struk:p_${refId}`).catch(()=>{});

    const bgData = {
        userId,
        produk: session.produk,
        nomor: session.nomor,
        kategori: session.kategori,
        keterangan: session.keterangan,
        op_name: session.op_name,
        harga_modal: session.harga_modal,
        harga_jual: session.harga_jual,
        refId,
        isAdmin,
        uName,
        produkId: session.produkId,
        processingMessageId: processingMsg?.message_id || null
    };

    clearSession(userId);
    
    safeAsync(() => processTransactionInBackground(bgData));
    
    return;
}

// ==========================================================
// CHECK TRANSACTION STATUS
// ==========================================================
async function checkTransactionStatus(ctx, refId) {
    const trx = await dbGet(`SELECT * FROM transactions WHERE ref_id = ?`, [refId]);
    if (!trx) return ctxReplyWithBanner(ctx, `⚠️ Transaksi tidak ditemukan.`);
    if (trx.user_id !== ctx.from.id && !adminIds.includes(ctx.from.id)) return ctxReplyWithBanner(ctx, `⚠️ Akses ditolak.`);
    
    const oldStatus = trx.status;
    const res = await oke.checkStatus(refId, trx.produk, trx.nomor);
    const parsed = oke.parseResponse(res);
    const cleanMsg = cleanH2HMessage(parsed.message);
    await updateTransactionStatus(refId, parsed.status, parsed.sn || '', cleanMsg);
    // 🟩 v9.59: sinkronisasi tanda gangguan saat cek status manual DIHAPUS.
    
    const statusEmoji = { SUCCESS: '✅', PENDING: '⏳', FAILED: '❌' }[parsed.status] || 'ℹ️';
    const statusText = parsed.status === 'PENDING' ? 'DALAM PROSES' : parsed.status;
    let text = `${statusEmoji} <b>Status Transaksi</b>\n\n🧾 Ref: <code>${refId}</code>\n📦 Produk: ${escapeHtml(trx.produk)}\n🎯 Tujuan: <code>${trx.nomor}</code>\n📊 Status: <b>${statusText}</b>\n`;
    
    if (parsed.status === 'SUCCESS' && parsed.sn && adminIds.includes(ctx.from.id)) {
        text += `🔢 <b>SN:</b> <code>${parsed.sn}</code>\n`;
    }

    await bot.telegram.sendMessage(ctx.from.id, wrapBQ(text), { parse_mode: 'HTML' }).catch(() => {});
}

// ==========================================================
// FUNGSI UI ADMIN
// ==========================================================
// [SPLIT v4.0] showAdminPanel dipindah VERBATIM ke modules/menuppob.js
async function showAdminPanel(ctx, page = 1) { return MENU_PPOB_MOD.showAdminPanel(ctx, page); }

async function showListTransactions(ctx, page = 1) {
    const ITEMS_PER_PAGE_TRX = 5;
    const totalRow = await dbGet(`SELECT COUNT(*) as total FROM transactions`);
    const total = totalRow?.total || 0;
    const summaryRow = await dbGet(`SELECT COUNT(*) as total_trx, SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as total_sukses, SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) as total_pending, SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as total_gagal, COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN harga_jual ELSE 0 END), 0) as total_omzet, COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN untung ELSE 0 END), 0) as total_untung FROM transactions`);
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE_TRX));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const offset = (currentPage - 1) * ITEMS_PER_PAGE_TRX;
    const trxs = await dbAll(`SELECT * FROM transactions ORDER BY created_at DESC LIMIT ? OFFSET ?`, [ITEMS_PER_PAGE_TRX, offset]);
    let text = `📋 <b>LIST TRANSAKSI GLOBAL</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n📊 <b>RINGKASAN TOTAL TRANSAKSI</b>\n├ 📦 Total: <b>${summaryRow?.total_trx || 0}</b>\n├ ✅ Sukses: <b>${summaryRow?.total_sukses || 0}</b>\n├ ⏳ Pending: <b>${summaryRow?.total_pending || 0}</b>\n├ ❌ Gagal: <b>${summaryRow?.total_gagal || 0}</b>\n├ 💵 Total Omzet: <b>${formatRupiah(summaryRow?.total_omzet || 0)}</b>\n└ 💰 Total Untung: <b>${formatRupiah(summaryRow?.total_untung || 0)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    if (!trxs.length) { text += `📭 <i>Belum ada data transaksi.</i>\n\n`; }
    else { text += `📝 <b>DAFTAR TRANSAKSI TERBARU:</b>\n\n`; for (let i = 0; i < trxs.length; i++) { const t = trxs[i]; const num = offset + i + 1; const statusEmoji = { SUCCESS: '✅', PENDING: '⏳', FAILED: '❌' }[t.status] || 'ℹ️'; const date = new Date(t.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }); text += `<b>${num}.</b> ${statusEmoji} <code>${t.ref_id}</code>\n   📦 ${escapeHtml(t.produk)}\n   🎯 ${t.nomor} | 💵 ${formatRupiah(t.harga_jual)}\n   👤 <code>${t.user_id}</code>\n   📊 ${t.status} | 📅 ${date}\n\n`; } }
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n📄 Halaman ${currentPage}/${totalPages} | Total: ${total} transaksi`;
    const btnList = [];
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:trxs_${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:trxs_${currentPage + 1}`));
    if (totalPages > 1) btnList.push(navRow);
    for (let i = 0; i < trxs.length; i++) btnList.push([PBTN(`🧾 Cetak Struk #${offset + i + 1}`, `struk:p_${trxs[i].ref_id}`)]);
    btnList.push([PBTN('🔄 Refresh', 'adm:trxs')]);
    btnList.push([PBTN('🔙 Panel Admin', 'adm:menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showListTopup(ctx, page = 1) {
    const ITEMS_PER_PAGE_TOPUP = 5;
    const totalRow = await dbGet(`SELECT COUNT(*) as total FROM pending_deposits`);
    const total = totalRow?.total || 0;
    const summaryRow = await dbGet(`SELECT COUNT(*) as total_topup, SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) as total_paid, SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as total_pending, SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as total_expired, SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as total_cancelled, COALESCE(SUM(CASE WHEN status = 'paid' THEN original_amount ELSE 0 END), 0) as total_nominal_paid, COALESCE(SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END), 0) as total_dibayar, COALESCE(SUM(CASE WHEN status = 'paid' THEN fee ELSE 0 END), 0) as total_fee FROM pending_deposits`);
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE_TOPUP));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const offset = (currentPage - 1) * ITEMS_PER_PAGE_TOPUP;
    const deposits = await dbAll(`SELECT * FROM pending_deposits ORDER BY timestamp DESC LIMIT ? OFFSET ?`, [ITEMS_PER_PAGE_TOPUP, offset]);
    let text = `📋 <b>LIST TOPUP GLOBAL</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n📊 <b>RINGKASAN TOTAL TOPUP</b>\n├ 📦 Total: <b>${summaryRow?.total_topup || 0}</b>\n├ ✅ Paid: <b>${summaryRow?.total_paid || 0}</b>\n├ ⏳ Pending: <b>${summaryRow?.total_pending || 0}</b>\n├ ❌ Expired: <b>${summaryRow?.total_expired || 0}</b>\n├ 🚫 Cancelled: <b>${summaryRow?.total_cancelled || 0}</b>\n├ 💰 Total Saldo Masuk: <b>${formatRupiah(summaryRow?.total_nominal_paid || 0)}</b>\n├ 💸 Total Biaya Admin: <b>${formatRupiah(summaryRow?.total_fee || 0)}</b>\n└ 💵 Total Dibayar: <b>${formatRupiah(summaryRow?.total_dibayar || 0)}</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    if (!deposits.length) { text += `📭 <i>Belum ada data topup.</i>\n\n`; }
    else { text += `📝 <b>DAFTAR TOPUP TERBARU:</b>\n\n`; for (let i = 0; i < deposits.length; i++) { const d = deposits[i]; const num = offset + i + 1; const userName = d.username ? `@${escapeHtml(d.username)}` : 'Unknown'; const status = d.status || 'pending'; const statusEmoji = { paid: '✅', pending: '⏳', expired: '❌', cancelled: '🚫' }[status] || 'ℹ️'; const date = new Date(d.timestamp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }); text += `<b>${num}.</b> ${statusEmoji} <b>${userName}</b> (<code>${d.user_id}</code>)\n   💰 Nominal: ${formatRupiah(d.original_amount)} (Total: ${formatRupiah(d.amount)})\n   🧾 Ref: <code>${escapeHtml(String(d.short_ref || d.unique_code))}</code>\n   📅 ${date}\n   📊 Status: <b>${status.toUpperCase()}</b>\n\n`; } }
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n📄 Halaman ${currentPage}/${totalPages} | Total: ${total} topup`;
    const btnList = [];
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:list_topup_${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:list_topup_${currentPage + 1}`));
    if (totalPages > 1) btnList.push(navRow);
    for (let i = 0; i < deposits.length; i++) btnList.push([PBTN(`🧾 Cetak Struk #${offset + i + 1}`, `struk:t_${deposits[i].short_ref || deposits[i].unique_code}`)]);
    btnList.push([PBTN('🔄 Refresh', 'adm:list_topup')]);
    btnList.push([PBTN('🔙 Panel Admin', 'adm:menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// FUNGSI UI QRIS TOGGLE (ADMIN)
// ==========================================================
async function showQrisToggleMenu(ctx) {
    const otoStatus = global.qrisOtomatisEnabled ? '✅ AKTIF 🟢' : '❌ NONAKTIF 🔴';

    const text = `🎛️ <b>ON/OFF METODE TOPUP</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n🤖 <b>QRIS Otomatis:</b> ${otoStatus}\n━━━━━━━━━━━━━━━━━━━━━━━\n\n⚠️ <b>Catatan:</b>\n• Jika QRIS Otomatis OFF, tombol nominal & input nominal tersembunyi\n• User tidak bisa melakukan topup saat metode dimatikan`;

    const btnList = [
        global.qrisOtomatisEnabled
            ? [DBTN('🔴 Matikan QRIS Otomatis', 'adm:qris_oto_off')]
            : [SBTN('🟢 Aktifkan QRIS Otomatis', 'adm:qris_oto_on')],
        [PBTN('🔙 Panel Admin', 'adm:menu_2')]
    ];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// FUNGSI UI VPS EXPIRED (ADMIN)
// ==========================================================
async function showVpsExpiredMenu(ctx) {
    const countdown = getVpsCountdown();
    const dateStr = global.vpsExpiredDate ? formatVpsDate(global.vpsExpiredDate) : 'Belum diset';
    
    let text = `🖥️ <b>SETTING EXPIRED VPS</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    text += `📅 <b>Tanggal Expired:</b> <b>${dateStr}</b>\n`;
    
    if (countdown.active && !countdown.expired) {
        text += `${countdown.status} <b>Sisa Waktu:</b> <b>${countdown.text}</b>\n`;
        text += `📊 <b>Detail:</b> ${countdown.days} hari, ${countdown.hours} jam, ${countdown.minutes} menit\n`;
    } else if (countdown.expired) {
        text += `🔴 <b>Status:</b> VPS SUDAH EXPIRED!\n`;
    } else {
        text += `⚠️ <b>Status:</b> Belum diset\n`;
    }
    
    text += `\n━━━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `<i>💡 Notifikasi otomatis dikirim ke admin:</i>\n`;
    text += `<i>• 7 hari sebelum expired</i>\n`;
    text += `<i>• 3 hari sebelum expired</i>\n`;
    text += `<i>• 1 hari sebelum expired</i>\n`;
    text += `<i>• Saat VPS expired</i>\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━━━`;
    
    const btnList = [
        [PBTN('✏️ Set Tanggal Expired VPS', 'adm:vps_set_date')],
        [PBTN('🗑️ Hapus Tanggal Expired', 'adm:vps_del_date')],
        [PBTN('🔄 Refresh Countdown', 'adm:vps_menu')],
        [PBTN('🔙 Panel Admin', 'adm:menu_2')]
    ];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showUserStats(ctx) {
    const totalUsers = await dbGet(`SELECT COUNT(*) as total FROM users`);
    const totalTrx = await dbGet(`SELECT COUNT(*) as total FROM transactions`);
    const successTrx = await dbGet(`SELECT COUNT(*) as total FROM transactions WHERE status = 'SUCCESS'`);
    const pendingTrx = await dbGet(`SELECT COUNT(*) as total FROM transactions WHERE status = 'PENDING'`);
    const failedTrx = await dbGet(`SELECT COUNT(*) as total FROM transactions WHERE status = 'FAILED'`);
    const totalSaldo = await dbGet(`SELECT COALESCE(SUM(saldo), 0) as total FROM users`);
    const totalUntung = await dbGet(`SELECT COALESCE(SUM(untung), 0) as total FROM transactions WHERE status = 'SUCCESS'`);
    const totalReferralBonus = await dbGet(`SELECT COALESCE(SUM(bonus), 0) as total FROM referral_earnings`);
    const totalReferralTrx = await dbGet(`SELECT COUNT(*) as total FROM referral_earnings`);
    const totalReferredUsers = await dbGet(`SELECT COUNT(*) as total FROM users WHERE referred_by IS NOT NULL`);
    const todayUsers = await dbGet(`SELECT COUNT(*) as total FROM users WHERE DATE(created_at) = DATE('now')`);
    const weekUsers = await dbGet(`SELECT COUNT(*) as total FROM users WHERE created_at >= datetime('now', '-7 days')`);
    const activeUsers = await dbGet(`SELECT COUNT(DISTINCT user_id) as total FROM transactions`);
    const text = `📊 <b>STATISTIK BOT</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n👥 <b>USER</b>\n├ Total User: <b>${totalUsers.total}</b>\n├ User Baru Hari Ini: <b>${todayUsers.total}</b>\n├ User Baru 7 Hari: <b>${weekUsers.total}</b>\n├ User Aktif: <b>${activeUsers.total}</b>\n├ User via Referral: <b>${totalReferredUsers.total}</b>\n└ Total Saldo User: <b>${formatRupiah(totalSaldo.total)}</b>\n\n📊 <b>TRANSAKSI</b>\n├ Total: <b>${totalTrx.total}</b>\n├ ✅ Sukses: <b>${successTrx.total}</b>\n├ ⏳ Pending: <b>${pendingTrx.total}</b>\n└ ❌ Gagal: <b>${failedTrx.total}</b>\n\n💰 <b>KEUNTUNGAN</b>\n└ Total Untung: <b>${formatRupiah(totalUntung.total)}</b>\n\n🎁 <b>REFERRAL</b>\n├ Total Bonus: <b>${formatRupiah(totalReferralBonus.total)}</b>\n└ Total Trx Referral: <b>${totalReferralTrx.total}</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━`;
    let btnList = [[PBTN('🔄 Refresh', 'adm:stats')], [PBTN('🔙 Panel Admin', 'adm:menu')]];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showBannerMenu(ctx) {
    const active = global.bannerCache;
    let bannerInfo = active ? '\n\n✅ <b>Banner aktif (Gambar)</b>' : '\n\n⚠️ <i>Belum ada banner aktif</i>';
    const btnList = [[PBTN('🖼️ Set Banner Gambar', 'adm:banner_image')], [PBTN('👁️ Preview Banner', 'adm:banner_preview')], [DBTN('🗑️ Hapus Banner', 'adm:banner_del')], [PBTN('🔙 Kembali', 'adm:menu_2')]];
    await safeEdit(ctx, `📢 <b>SET BANNER</b>\n\nBanner gambar akan tampil sebagai 1 pesan dengan menu utama.${bannerInfo}\n\nPilih opsi di bawah:`, { reply_markup: { inline_keyboard: btnList } });
}
async function promptBannerImage(ctx) { setAdminSession(ctx.from.id, { step: 'input_banner_image' }); let btnList = [[DBTN('❌ Batal', 'adm:banner')]]; await safeEdit(ctx, `🖼️ <b>SET BANNER GAMBAR</b>\n\nSilakan <b>kirim/upload gambar</b> yang akan dijadikan banner.\n\nKetik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: btnList } }); }
async function previewBanner(ctx) { if (!global.bannerCache) return ctx.answerCbQuery('Banner belum diset!', { show_alert: true }); await ctx.answerCbQuery('Menampilkan preview...'); const userName = ctx.from.username ? `@${ctx.from.username}` : escapeHtml(ctx.from.first_name || 'User'); const previewCaption = wrapBQ(`👋 Halo <b>${userName}</b>!\n\n🤖 Selamat datang di Bot Pembelian Digital.\n💰 Saldo Anda: <b>CONTOH</b>`); let kb = [[PBTN('🔙 Kembali', 'adm:banner')]]; const previewMsg = await ctx.replyWithPhoto(global.bannerCache, { caption: previewCaption, parse_mode: 'HTML', reply_markup: { inline_keyboard: kb } }); global.lastBotMessageMap.set(ctx.from.id, previewMsg.message_id); }
async function deleteBanner(ctx) { await removeBanner(); await ctx.answerCbQuery('Banner dihapus!'); return showBannerMenu(ctx); }

async function showTopupExpiredMenu(ctx) {
    const current = global.topupExpiredMinutes;
    const text = `⏰ <b>ATUR WAKTU EXPIRED TOPUP</b>\n\nWaktu expired saat ini: <b>${current} menit</b>\n\nPilih waktu baru:`;
    const btnList = [[PBTN(current === 5 ? '✅ 5 Menit' : '5 Menit', 'adm:topup_set_5'), PBTN(current === 10 ? '✅ 10 Menit' : '10 Menit', 'adm:topup_set_10'), PBTN(current === 15 ? '✅ 15 Menit' : '15 Menit', 'adm:topup_set_15')], [PBTN(current === 30 ? '✅ 30 Menit' : '30 Menit', 'adm:topup_set_30'), PBTN(current === 60 ? '✅ 60 Menit' : '60 Menit', 'adm:topup_set_60')], [PBTN('🔙 Kembali', 'adm:menu_2')]];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showMarkupCategories(ctx) {
    const globalSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'global'`);
    const kuotaSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'kuota'`);
    const pulsaSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'pulsa'`);
    const gameSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'game'`);
    const masaaktifSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'masaaktif'`);
    const plnSet = await dbGet(`SELECT * FROM markup_settings WHERE target = 'pln'`);
    const formatMarkup = (set) => `+${formatRupiah(set?.nominal || 0)} & +${set?.persen || 0}%`;
    const text = `📈 <b>Set Markup Harga</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📊 <b>Markup Harga Saat Ini:</b>\n├ Global: ${formatMarkup(globalSet)}\n├ Kuota: ${formatMarkup(kuotaSet)}\n├ Pulsa: ${formatMarkup(pulsaSet)}\n├ TopUp Game: ${formatMarkup(gameSet)}\n├ Masa Aktif: ${formatMarkup(masaaktifSet)}\n└ PLN: ${formatMarkup(plnSet)}\n━━━━━━━━━━━━━━━━━━━━━━━━━\n\n<i>Pilih kategori untuk mengubah markup:</i>`;
    const btnList = [
        [PBTN('🌐 Semua Produk (Global)', 'adm:mk_global')],
        [PBTN('📶 Kuota', 'adm:mk_kuota')],
        [PBTN('📱 Pulsa', 'adm:mk_pulsa')],
        [PBTN('🎮 TopUp Game', 'adm:mk_game')],
        [PBTN('⌛ Masa Aktif', 'adm:mk_masaaktif')],
        [PBTN('⚡ PLN', 'adm:mk_pln')],
        [PBTN('🔙 Kembali (Admin)', 'adm:menu')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}
async function promptMarkupInput(ctx, target) { setAdminSession(ctx.from.id, { step: 'input_markup', target }); await safeEdit(ctx, `📝 <b>Input Markup untuk ${target.toUpperCase()}</b>\n\nFormat: <code>Nominal Persen</code>\nContoh: <code>500 2</code> (+Rp500 +2%)\n\nKetik /cancel untuk batal.`); }

// ==========================================================
// SET PROMO HARGA GLOBAL - MENU ADMIN
// ==========================================================
async function showPromoMenu(ctx) {
    const p = global.globalPromo || { enabled: false, type: 'nominal', value: 0 };
    const aktif = p.enabled && p.value > 0;
    const statusTxt = aktif
        ? `🟢 <b>AKTIF</b> — ${p.type === 'persen' ? `Diskon <b>${p.value}%</b>` : `Potongan <b>${formatRupiah(p.value)}</b>`} untuk SEMUA pembelian`
        : '🔴 <b>NONAKTIF</b>';
    let contohTxt = '';
    if (aktif) {
        const contohDasar = 10000;
        const contohPotongan = getGlobalPromoPotongan(contohDasar);
        contohTxt = `\n💡 Contoh: produk ${formatRupiah(contohDasar)} → <b>${formatRupiah(Math.max(0, contohDasar - contohPotongan))}</b>`;
    }
    const text = `🏷️ <b>SET PROMO HARGA (GLOBAL)</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━━━\n📊 <b>Status:</b> ${statusTxt}${contohTxt}\n━━━━━━━━━━━━━━━━━━━━━━━━━\n\nℹ️ Promo berlaku otomatis untuk <b>SEMUA pembelian</b>\n(semua kategori: kuota, pulsa, masaaktif, game, PLN).\n\n💎 <b>Reseller:</b> sistem otomatis mengambil potongan <b>terbesar</b> antara diskon reseller vs promo global (aman utk margin).\n\n<i>Format set promo (1 langkah):</i>\n• <code>5000</code> → potongan Rp 5.000\n• <code>5%</code> → diskon 5%\n• <code>off</code> → matikan promo`;
    let btnList = [
        [PBTN('✍️ Set / Ubah Promo', 'adm:promo_set')],
        [PBTN('🟢 Aktifkan', 'adm:promo_on'), PBTN('🔴 Matikan', 'adm:promo_off')],
        [PBTN('🔙 Panel Admin', 'adm:menu')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showAddProductCategories(ctx) {
    const btnList = [
        [PBTN('━━━ ➕ Tambah 1 Produk ━━━', 'noop')],
        [PBTN('📶 Kuota', 'adm:addprod_kuota')],
        [PBTN('📱 Pulsa', 'adm:addprod_pulsa')],
        [PBTN('🎮 TopUp Game', 'adm:addprod_game')],
        [PBTN('⌛ Masa Aktif', 'adm:addprod_masaaktif')],
        [PBTN('⚡ PLN', 'adm:addprod_pln')],
        [PBTN('━━━ 📥 Bulk Add (Banyak) ━━━', 'noop')],
        [PBTN('📥 Bulk Add Produk', 'adm:bulkadd')],
        [PBTN('🔙 Kembali', 'adm:menu')]
    ];
    await safeEdit(ctx, `➕ <b>TAMBAH PRODUK</b>\n\nPilih metode penambahan produk:`, { reply_markup: { inline_keyboard: btnList } });
}

async function promptAddProduct(ctx, kategori) { setAdminSession(ctx.from.id, { step: 'input_add_kode', kategori }); let btnList = [[DBTN('❌ Batal', 'adm:add')]]; let exampleCode = 'XL5'; if (kategori === 'pulsa') exampleCode = 'TSB5'; if (kategori === 'game') exampleCode = 'ML5'; if (kategori === 'masaaktif') exampleCode = 'MAXL1'; if (kategori === 'pln') exampleCode = 'PLN50'; if (kategori === 'ewallet') exampleCode = 'GJK10'; await safeEdit(ctx, `📝 <b>Tambah Produk (${kategori.toUpperCase()})</b>\n\nSilakan ketik <b>Kode Produk</b> (contoh: <code>${exampleCode}</code>):`, { reply_markup: { inline_keyboard: btnList } }); }

async function showAdminProductList(ctx, action, page = 1) { 
    const ITEMS_PER_PAGE_ADMIN = 15; 
    const totalRow = await dbGet(`SELECT COUNT(*) as total FROM products WHERE is_hidden = 0`); 
    const total = totalRow?.total || 0; 
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE_ADMIN)); 
    const currentPage = Math.min(Math.max(1, page), totalPages); 
    const offset = (currentPage - 1) * ITEMS_PER_PAGE_ADMIN; 
    // 🟩 v9.46: daftar kelola produk ikut urut harga termurah (konsisten dgn bot & web)
    const products = await dbAll(`SELECT p.*, o.name as op_name, o.category FROM products p JOIN operators o ON p.operator_id = o.id WHERE p.is_hidden = 0 ORDER BY o.category, p.cost ASC, p.id ASC LIMIT ? OFFSET ?`, [ITEMS_PER_PAGE_ADMIN, offset]); 
    let kb = [[PBTN('🔙 Kembali', 'adm:menu')]]; 
    if (!products.length && currentPage === 1) return safeEdit(ctx, `⚠️ Tidak ada produk di database.`, { reply_markup: { inline_keyboard: kb } }); 
    let keyboard = []; 
    for (const p of products) { keyboard.push([PBTN(`[${p.op_name}] ${p.name} (${p.code})`, `adm:${action}_${p.id}`)]); } 
    const navRow = []; 
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:list_${action}_${currentPage - 1}`)); 
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop')); 
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:list_${action}_${currentPage + 1}`)); 
    if (totalPages > 1) keyboard.push(navRow); 
    keyboard.push([PBTN('🔙 Kembali', 'adm:menu')]); 
    const txt = action === 'del' ? `🗑️ <b>Pilih Produk untuk Dihapus</b>\n\n<i>Halaman ${currentPage} dari ${totalPages}</i>` : `✏️ <b>Pilih Produk untuk Edit Deskripsi</b>\n\n<i>Halaman ${currentPage} dari ${totalPages}</i>`; 
    await safeEdit(ctx, txt, { reply_markup: { inline_keyboard: keyboard } }); 
}

async function deleteProduct(ctx, prodId) { await dbRun(`UPDATE products SET is_hidden = 1 WHERE id = ?`, [prodId]); await ctx.answerCbQuery('Produk disembunyikan!'); return showAdminProductList(ctx, 'del', 1); }

// ==========================================================
// 🟩 MERGE-3BOT FITUR-BARU: HAPUS OPERATOR KOSONG
// ----------------------------------------------------------
// Operator yang TIDAK punya produk aktif (is_hidden = 0) selalu
// menampilkan "⚠️ Produk tidak tersedia." saat dibuka user —
// biasanya sisa salah tambah produk / Bulk Add gagal / produk
// di-hide semua. Fitur ini memudahkan owner membersihkannya:
//   - hapus 1 operator kosong (dengan konfirmasi), atau
//   - hapus SEMUA operator kosong sekaligus (dengan konfirmasi).
// Produk tersembunyi milik operator ikut dihapus permanen agar
// tidak menyisakan baris yatim (kode produk UNIQUE bebas dipakai ulang).
// ==========================================================
const __CAT_EMOJI_OP = { kuota: '📶', pulsa: '📱', game: '🎮', pln: '⚡', masaaktif: '⌛' };

async function __getEmptyOperators() {
    return await dbAll(`
        SELECT o.id, o.name, o.category,
            (SELECT COUNT(*) FROM products p WHERE p.operator_id = o.id AND p.is_hidden = 0) AS vis_count,
            (SELECT COUNT(*) FROM products p WHERE p.operator_id = o.id) AS all_count
        FROM operators o
        WHERE (SELECT COUNT(*) FROM products p WHERE p.operator_id = o.id AND p.is_hidden = 0) = 0
        ORDER BY o.category ASC, o.name ASC`);
}

async function showEmptyOperators(ctx, note = '') {
    let text = `🧹 <b>HAPUS OPERATOR KOSONG</b>\n\n`;
    const empties = await __getEmptyOperators();
    if (!empties.length) {
        text += `✅ <b>Tidak ada operator kosong.</b>\n\nSemua operator sudah punya produk aktif — daftar menu user bersih.`;
        if (note) text = `${note}\n\n${text}`;
        return safeEdit(ctx, text, { reply_markup: { inline_keyboard: [[PBTN('🔙 Panel Admin', 'adm:menu')]] } });
    }
    const totalHidden = empties.reduce((s, o) => s + (o.all_count || 0), 0);
    text += `Operator di bawah <b>tidak punya produk aktif</b>\n(tampil "⚠️ Produk tidak tersedia." saat dibuka user).\n\n📉 <b>Total operator kosong:</b> ${empties.length}\n🗑️ <b>Produk tersembunyi ikut terhapus:</b> ${totalHidden}\n`;
    if (note) text += `\n${note}\n`;
    text += `\n👇 <b>Klik operator untuk menghapus:</b>`;
    const kb = [];
    for (const o of empties) {
        kb.push([PBTN(`[${String(o.category || '?').toUpperCase()}] ${o.name} (${o.all_count || 0} hidden)`, `adm:dellop_ask_${o.id}`)]);
    }
    kb.push([DBTN(`🧹 HAPUS SEMUA (${empties.length} operator)`, 'adm:dellop_all')]);
    kb.push([PBTN('🔙 Panel Admin', 'adm:menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}

async function confirmDeleteEmptyOperator(ctx, opIdRaw) {
    const opId = parseInt(opIdRaw);
    const op = await dbGet(`SELECT * FROM operators WHERE id = ?`, [opId]);
    if (!op) return showEmptyOperators(ctx, `⚠️ Operator #${escapeHtml(String(opIdRaw))} tidak ditemukan (mungkin sudah dihapus).`);
    const cnt = await dbGet(`SELECT COUNT(*) as total FROM products WHERE operator_id = ?`, [opId]);
    const hiddenCount = cnt?.total || 0;
    const catLabel = `${__CAT_EMOJI_OP[op.category] || '🏷️'} ${String(op.category || '?').toUpperCase()}`;
    const text = `🗑️ <b>KONFIRMASI HAPUS OPERATOR</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━\n🏷️ <b>Nama:</b> ${escapeHtml(op.name)}\n📁 <b>Kategori:</b> ${catLabel}\n📦 <b>Produk aktif:</b> 0 (kosong)\n🗑️ <b>Produk tersembunyi ikut dihapus:</b> ${hiddenCount}\n━━━━━━━━━━━━━━━━━━━━━━━\n\n⚠️ Operator ini <b>AKAN DIHAPUS PERMANEN</b> dari daftar menu user.\n\nLanjutkan?`;
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: [
        [DBTN(`✅ Ya, Hapus Operator Ini`, `adm:dellop_yes_${opId}`)],
        [PBTN('❌ Batal', 'adm:dellop')]
    ] } });
}

async function executeDeleteEmptyOperator(ctx, opIdRaw) {
    const opId = parseInt(opIdRaw);
    const op = await dbGet(`SELECT * FROM operators WHERE id = ?`, [opId]);
    if (!op) return showEmptyOperators(ctx, `⚠️ Operator #${escapeHtml(String(opIdRaw))} tidak ditemukan (mungkin sudah dihapus).`);
    // Guard: cek ulang masih kosong (anti race dengan Bulk Add yang baru menambah produk)
    const vis = await dbGet(`SELECT COUNT(*) as total FROM products WHERE operator_id = ? AND is_hidden = 0`, [opId]);
    if ((vis?.total || 0) > 0) return showEmptyOperators(ctx, `⚠️ Operator <b>${escapeHtml(op.name)}</b> sekarang punya ${vis.total} produk aktif — TIDAK dihapus (bukan operator kosong).`);
    const del = await dbRun(`DELETE FROM products WHERE operator_id = ?`, [opId]);
    await dbRun(`DELETE FROM operators WHERE id = ?`, [opId]);
    console.log(`🧹 [ADMIN] Operator kosong dihapus: ${op.name} (${op.category}) #${opId} + ${del.changes || 0} produk tersembunyi.`);
    return showEmptyOperators(ctx, `✅ <b>Operator dihapus!</b>\n🏷️ ${escapeHtml(op.name)} (${escapeHtml(op.category)}) + ${del.changes || 0} produk tersembunyi ikut dibersihkan.`);
}

async function confirmDeleteAllEmpty(ctx) {
    const empties = await __getEmptyOperators();
    if (!empties.length) return showEmptyOperators(ctx);
    const totalHidden = empties.reduce((s, o) => s + (o.all_count || 0), 0);
    const perCat = {};
    for (const o of empties) perCat[o.category] = (perCat[o.category] || 0) + 1;
    const catLine = Object.keys(perCat).map(c => `${__CAT_EMOJI_OP[c] || '🏷️'} ${String(c).toUpperCase()}: ${perCat[c]}`).join(' • ');
    const text = `🧹 <b>HAPUS SEMUA OPERATOR KOSONG</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━\n📉 <b>Total:</b> ${empties.length} operator tanpa produk aktif\n📊 <b>Rincian:</b> ${catLine}\n🗑️ <b>Produk tersembunyi ikut terhapus:</b> ${totalHidden}\n━━━━━━━━━━━━━━━━━━━━━━━\n\n⚠️ Semua operator di atas <b>AKAN DIHAPUS PERMANEN</b> (menu user langsung bersih).\n\nLanjutkan?`;
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: [
        [DBTN(`✅ Ya, Hapus Semua (${empties.length})`, 'adm:dellop_all_yes')],
        [PBTN('❌ Batal', 'adm:dellop')]
    ] } });
}

async function executeDeleteAllEmpty(ctx) {
    const empties = await __getEmptyOperators();
    if (!empties.length) return showEmptyOperators(ctx, `✅ Tidak ada operator kosong yang perlu dihapus.`);
    let deletedOps = 0, deletedProducts = 0;
    for (const o of empties) {
        // Guard: cek ulang masih kosong sebelum hapus (anti race dengan Bulk Add)
        const vis = await dbGet(`SELECT COUNT(*) as total FROM products WHERE operator_id = ? AND is_hidden = 0`, [o.id]);
        if ((vis?.total || 0) > 0) continue;
        const del = await dbRun(`DELETE FROM products WHERE operator_id = ?`, [o.id]);
        await dbRun(`DELETE FROM operators WHERE id = ?`, [o.id]);
        deletedOps++;
        deletedProducts += (del.changes || 0);
    }
    console.log(`🧹 [ADMIN] Hapus semua operator kosong: ${deletedOps} operator + ${deletedProducts} produk tersembunyi dibersihkan.`);
    return showEmptyOperators(ctx, `✅ <b>Selesai!</b> ${deletedOps} operator kosong dihapus, ${deletedProducts} produk tersembunyi dibersihkan.`);
}
async function promptEditDesc(ctx, prodId) { setAdminSession(ctx.from.id, { step: 'input_edit_desc', prodId }); let btnList = [[DBTN('❌ Batal', 'adm:desc')]]; await safeEdit(ctx, `✏️ <b>Edit Deskripsi</b>\n\nSilakan ketik deskripsi baru:`, { reply_markup: { inline_keyboard: btnList } }); }
async function showProfitReport(ctx) { const row = await dbGet(`SELECT COUNT(ref_id) as total_trx, COALESCE(SUM(untung), 0) as total_untung FROM transactions WHERE status = 'SUCCESS'`); const rowPending = await dbGet(`SELECT COALESCE(SUM(untung), 0) as total_untung FROM transactions WHERE status = 'PENDING'`); const rowReferral = await dbGet(`SELECT COALESCE(SUM(bonus), 0) as total_bonus FROM referral_earnings`); let btnList = [[PBTN('🔄 Refresh', 'adm:profit')], [PBTN('🔙 Kembali', 'adm:menu')]]; await safeEdit(ctx, `💰 <b>Laporan Keuntungan</b>\n\n✅ Transaksi Sukses: <b>${row.total_trx}</b>x\n💵 Keuntungan Real: <b>${formatRupiah(row.total_untung)}</b>\n\n⏳ Estimasi Untung Pending: <b>${formatRupiah(rowPending.total_untung)}</b>\n\n🎁 Total Bonus Referral: <b>${formatRupiah(rowReferral.total_bonus)}</b>`, { reply_markup: { inline_keyboard: btnList } }); }
async function handleSetOperator(ctx, opId) { const sess = getAdminSession(ctx.from.id); if (sess.step !== 'input_add_op') return ctxReplyWithBanner(ctx, `Sesi tidak valid.`); setAdminSession(ctx.from.id, { step: 'input_add_modal', opId }); await safeEdit(ctx, `✅ Operator dipilih.\n\nSekarang ketik <b>Harga Modal</b> (contoh: 15000):`); }

// ==========================================================
// BULK ADD PRODUCTS FUNCTIONS
// ==========================================================
async function showBulkAddCategory(ctx) {
    const btnList = [
        [PBTN('📶 Kuota', 'adm:bulkaddcat_kuota')],
        [PBTN('📱 Pulsa', 'adm:bulkaddcat_pulsa')],
        [PBTN('🎮 TopUp Game', 'adm:bulkaddcat_game')],
        [PBTN('⌛ Masa Aktif', 'adm:bulkaddcat_masaaktif')],
        [PBTN('⚡ PLN', 'adm:bulkaddcat_pln')],
        [PBTN('👛 E-Wallet', 'adm:bulkaddcat_ewallet')],
        // 🟩 [v9.85 FIX-BULKADD-HELP] tombol bantuan format — callback
        //   adm:bulkadd_help kini punya handler sungguhan (showBulkAddHelp).
        [PBTN('📖 Bantuan Format', 'adm:bulkadd_help')],
        [PBTN('🔙 Kembali', 'adm:add')]
    ];
    await safeEdit(ctx, `📥 <b>BULK ADD PRODUK</b>\n\nSilakan pilih <b>Kategori</b> produk yang akan ditambahkan:`, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// 🟩 [v9.85 FIX-BULKADD-HELP] HALAMAN BANTUAN BULK ADD
// ==========================================================
// Dulu: showBulkAddHelp TIDAK PERNAH dideklarasikan (implicit global warisan
//   app.js asli) -> klik "adm:bulkadd_help" melempar ReferenceError dan bot
//   menjawab "❌ Error: showBulkAddHelp is not defined" (tombol mati).
// Kini: halaman bantuan lengkap alur tambah produk massal — format teks,
//   format JSON, aturan upsert & auto-buat operator (paritas dengan
//   parseBulkText / processBulkAdd / handler file .txt/.json di bawah).
// ==========================================================
async function showBulkAddHelp(ctx) {
    const text =
        `📖 <b>BANTUAN BULK ADD PRODUK</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `🧭 <b>Alur:</b> 🛡️ Panel Admin → ➕ Tambah Produk → 📥 Bulk Add Produk → pilih Kategori → masukkan data.\n\n` +
        `📂 <b>Kategori valid:</b> <code>kuota, pulsa, game, masaaktif, pln, ewallet</code>\n\n` +
        `✍️ <b>1) VIA TEXT (PASTE)</b> — satu produk per baris:\n` +
        `<code>KODE|NAMA|HARGA_MODAL|DESKRIPSI|OPERATOR</code>\n\n` +
        `Contoh:\n` +
        `<code>XL5GB|Kuota XL 5GB|15000|30 hari|XL\nTSL10GB|Kuota Telkomsel 10GB|25000|30 hari|TELKOMSEL</code>\n\n` +
        `• Pemisah kolom: tanda <code>|</code> (alternatif: koma <code>,</code>) — minimal 5 kolom.\n` +
        `• Baris mulai <code>//</code> atau <code>#</code> diabaikan (boleh untuk catatan).\n\n` +
        `📁 <b>2) VIA FILE</b> — upload <code>.txt</code> (format sama dgn Via Text) atau <code>.json</code>:\n` +
        `<code>[{"kode":"XL5GB","nama":"Kuota XL 5GB","modal":15000,"keterangan":"30 hari","op":"XL"}]</code>\n\n` +
        `• Alias key JSON diterima: <code>code/kode</code>, <code>name/nama</code>, <code>cost/modal/harga</code>, <code>description/desc/keterangan</code>, <code>operator/op</code>.\n\n` +
        `📌 <b>Aturan penting:</b>\n` +
        `• <b>KODE</b> &amp; <b>NAMA</b> wajib diisi — baris tanpa keduanya dilewati.\n` +
        `• <b>OPERATOR</b> wajib — bila belum ada, operator baru DIBUATKAN otomatis di kategori terpilih.\n` +
        `• Harga = angka (titik/koma/huruf lain diabaikan, kosong = 0).\n` +
        `• KODE yang sudah terdaftar TIDAK dibuat dobel — data produk lama di-<b>UPDATE</b> (harga, nama, deskripsi, operator) dan langsung tampil normal.\n\n` +
        `💡 Setelah selesai, cek hasilnya lewat 🔄 Sync Produk Provider atau daftar produk di panel admin.`;
    const kb = [
        [PBTN('📥 Mulai Bulk Add', 'adm:bulkadd')],
        [PBTN('🔙 Kembali', 'adm:bulkadd')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}
async function promptBulkAddText(ctx) {
    const sess = getAdminSession(ctx.from.id);
    const cat = sess.bulk_add_cat || 'kuota';
    setAdminSession(ctx.from.id, { step: 'await_bulk_add_text', bulk_add_cat: cat });
    const text = `📥 <b>BULK ADD VIA TEXT</b>\n📂 Kategori: <b>${cat.toUpperCase()}</b>\n\nSilakan paste teks produk di sini.\n\n<b>Format per baris:</b>\n<code>KODE|NAMA|HARGA_MODAL|DESKRIPSI|OPERATOR</code>`;
    // 🟩 [v9.85 FIX-BULKADD-HELP] tambah tombol bantuan format di layar input
    let kb = [[DBTN('❌ Batal', 'adm:bulkadd')], [PBTN('📖 Bantuan Format', 'adm:bulkadd_help')]];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}
async function promptBulkAddFile(ctx) {
    const sess = getAdminSession(ctx.from.id);
    const cat = sess.bulk_add_cat || 'kuota';
    setAdminSession(ctx.from.id, { step: 'await_bulk_add_file', bulk_add_cat: cat });
    const text = `📁 <b>BULK ADD VIA FILE</b>\n📂 Kategori: <b>${cat.toUpperCase()}</b>\n\nSilakan upload file <code>.txt</code> atau <code>.json</code>.`;
    let kb = [[DBTN('❌ Batal', 'adm:bulkadd')]];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}

function parseBulkText(text, defaultCategory = 'kuota') {
    const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//') && !l.startsWith('#'));
    const products = [];
    for (const line of lines) {
        let parts = line.split('|').map(p => p.trim());
        if (parts.length < 5) parts = line.split(',').map(p => p.trim());
        if (parts.length < 5) continue;
        products.push({ code: parts[0] || '', name: parts[1] || '', cost: parts[2] || '0', description: parts[3] || '', operator: parts[4] || '', category: defaultCategory });
    }
    return products;
}

async function processBulkAdd(ctx, products, defaultCat = 'kuota') {
    if (!products || !products.length) return ctxReplyWithBanner(ctx, `❌ Tidak ada produk untuk ditambahkan.`);
    const loadingMsg = await ctxReplyWithBanner(ctx, `⏳ <b>Memproses ${products.length} produk...</b>`);
    let success = 0, failed = 0, updated = 0, newOps = 0;
    const errors = [];
    try {
        for (let i = 0; i < products.length; i++) {
            const p = products[i];
            try {
                if (!p.code || !p.name) { errors.push(`Baris ${i + 1}: Kode/Nama kosong`); failed++; continue; }
                const code = String(p.code).toUpperCase().trim();
                const name = String(p.name).trim();
                const cost = parseInt(String(p.cost).replace(/\D/g, '')) || 0;
                const desc = String(p.description || '').trim();
                const opName = String(p.operator || '').toUpperCase().trim();
                let category = String(defaultCat || 'kuota').toLowerCase().trim();
                if (!['kuota', 'masaaktif', 'pln', 'pulsa', 'game', 'ewallet'].includes(category)) category = 'kuota';
                if (!opName) { errors.push(`Baris ${i + 1}: Operator kosong (${code})`); failed++; continue; }
                let op = await dbGet(`SELECT id FROM operators WHERE name = ? AND category = ?`, [opName, category]);
                if (!op) {
                    const result = await dbRun(`INSERT INTO operators (name, category) VALUES (?, ?)`, [opName, category]);
                    op = { id: result.lastID };
                    newOps++;
                }
                const existing = await dbGet(`SELECT id FROM products WHERE code = ?`, [code]);
                if (existing) {
                    await dbRun(`UPDATE products SET operator_id = ?, name = ?, cost = ?, description = ?, category = ?, is_hidden = 0 WHERE code = ?`, [op.id, name, cost, desc, category, code]);
                    updated++;
                } else {
                    await dbRun(`INSERT INTO products (operator_id, code, name, cost, description, category, is_hidden) VALUES (?, ?, ?, ?, ?, ?, 0)`, [op.id, code, name, cost, desc, category]);
                    success++;
                }
            } catch (e) {
                errors.push(`Baris ${i + 1}: ${e.message}`);
                failed++;
            }
        }
        await ctx.deleteMessage(loadingMsg.message_id).catch(() => {});
        let resultText = `📊 <b>HASIL BULK ADD</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n📦 Total Diproses: <b>${products.length}</b>\n✅ Produk Baru: <b>${success}</b>\n♻️ Diupdate: <b>${updated}</b>\n❌ Gagal: <b>${failed}</b>\n🆕 Operator Baru: <b>${newOps}</b>`;
        // 🟩 MERGE-3BOT FIX-BULKADD: tampilkan contoh error supaya kegagalan
        //   bisa langsung diketahui penyebabnya (sebelumnya hanya jumlah).
        if (errors.length) {
            const __show = errors.slice(0, 5).map((e) => `• ${escapeHtml(e)}`).join('\n');
            resultText += `\n\n⚠️ <b>Contoh error</b> (${errors.length} baris):\n<code>${__show}</code>${errors.length > 5 ? `\n<i>...dan ${errors.length - 5} lainnya</i>` : ''}`;
        }
        let kb = [[PBTN('➕ Tambah Lagi', 'adm:bulkadd')], [PBTN('🔙 Panel Admin', 'adm:menu')]];
        await ctxReplyWithBanner(ctx, resultText, { reply_markup: { inline_keyboard: kb } });
    } catch (e) {
        await ctx.deleteMessage(loadingMsg.message_id).catch(() => {});
        await ctxReplyWithBanner(ctx, `❌ <b>Error saat bulk add:</b>\n<code>${escapeHtml(e.message)}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Kembali', 'adm:bulkadd')]] } });
    }
}

// ==========================================================
// FUNGSI UI RESELLER (ADMIN)
// ==========================================================
async function showResellerMenu(ctx) {
    const text = `💎 <b>SETTING RESELLER</b>\n\n━━━━━━━━━━━━━━━━━━━━━━━\n💰 <b>Diskon:</b> ${global.resellerDiscount}%\n🏧 <b>Min Topup:</b> ${formatRupiah(global.resellerMinTopup)}\n📊 <b>Min Transaksi:</b> ${global.resellerMinTrx}\n⏳ <b>Durasi:</b> ${global.resellerDurationDays} hari\n━━━━━━━━━━━━━━━━━━━━━━━`;
    const btnList = [
        [PBTN(`💰 Set Diskon (${global.resellerDiscount}%)`, 'adm:reseller_set_discount')],
        [PBTN(`🏧 Set Min Topup (${formatRupiah(global.resellerMinTopup)})`, 'adm:reseller_set_mintopup')],
        [PBTN(`📊 Set Min Transaksi (${global.resellerMinTrx})`, 'adm:reseller_set_mintrx')],
        [PBTN(`⏳ Set Durasi (${global.resellerDurationDays} hari)`, 'adm:reseller_set_duration')],
        [PBTN('➕ Tambah Reseller (Manual)', 'adm:reseller_add_manual')],
        [PBTN('➖ Hapus Reseller (Manual)', 'adm:reseller_revoke_manual')],
        [PBTN('📋 List Reseller', 'adm:reseller_list')],
        [PBTN('🔙 Panel Admin', 'adm:menu_2')]
    ];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showResellerList(ctx, page = 1) {
    const ITEMS_PER_PAGE = 10;
    const countRow = await dbGet(`SELECT COUNT(*) as total FROM users WHERE role = 'reseller'`);
    const total = countRow?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const offset = (currentPage - 1) * ITEMS_PER_PAGE;
    const resellers = await dbAll(`SELECT user_id, username, first_name, reseller_until, reseller_trx_count, saldo FROM users WHERE role = 'reseller' ORDER BY reseller_until DESC LIMIT ? OFFSET ?`, [ITEMS_PER_PAGE, offset]);
    let text = `📋 <b>DAFTAR RESELLER</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    if (!resellers.length) { text += `📭 <i>Belum ada reseller terdaftar.</i>\n`; }
    else { for (let i = 0; i < resellers.length; i++) { const r = resellers[i]; const num = offset + i + 1; const uName = r.username ? `@${r.username}` : escapeHtml(r.first_name || 'User'); const isActive = r.reseller_until && r.reseller_until > Date.now(); text += `<b>${num}.</b> ${uName} (<code>${r.user_id}</code>)\n   Status: <b>${isActive ? 'AKTIF' : 'EXPIRED'}</b>\n   Trx: <b>${r.reseller_trx_count || 0}/${global.resellerMinTrx}</b>\n   Saldo: ${formatRupiah(r.saldo || 0)}\n\n`; } }
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n📄 Halaman ${currentPage}/${totalPages} | Total: ${total} reseller`;
    const btnList = [];
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:reseller_list_${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:reseller_list_${currentPage + 1}`));
    if (totalPages > 1) btnList.push(navRow);
    btnList.push([PBTN('🔄 Refresh', 'adm:reseller_list')]);
    btnList.push([PBTN('🔙 Setting Reseller', 'adm:reseller_menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// FUNGSI UI BLOCK USER (ADMIN)
// ==========================================================
async function showBlockMenu(ctx) {
    const blockedCount = await dbGet(`SELECT COUNT(*) as total FROM users WHERE is_blocked = 1`);
    const text = `🚫 <b>KELOLA USER DIBLOKIR</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n📊 Total User Diblokir: <b>${blockedCount?.total || 0}</b>\n\nPilih opsi di bawah:`;
    const btnList = [
        [PBTN('➕ Blokir User (Manual)', 'adm:block_add')],
        [PBTN('➖ Buka Blokir User', 'adm:block_remove')],
        [PBTN('📋 List User Diblokir', 'adm:block_list')],
        [PBTN('🔙 Panel Admin', 'adm:menu')]
    ];
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

async function showBlockedList(ctx, page = 1) {
    const ITEMS = 10;
    const totalRow = await dbGet(`SELECT COUNT(*) as total FROM users WHERE is_blocked = 1`);
    const total = totalRow?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / ITEMS));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const offset = (currentPage - 1) * ITEMS;
    const blocked = await dbAll(`SELECT user_id, username, first_name, blocked_reason, blocked_at FROM users WHERE is_blocked = 1 ORDER BY blocked_at DESC LIMIT ? OFFSET ?`, [ITEMS, offset]);
    let text = `📋 <b>LIST USER DIBLOKIR</b>\n━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    if (!blocked.length) { text += `📭 <i>Belum ada user yang diblokir.</i>\n`; }
    else { for (let i = 0; i < blocked.length; i++) { const u = blocked[i]; const num = offset + i + 1; const uName = u.username ? `@${escapeHtml(u.username)}` : escapeHtml(u.first_name || 'User'); text += `<b>${num}.</b> ${uName} (<code>${u.user_id}</code>)\n   📝 ${escapeHtml(u.blocked_reason || '-')}\n   📅 ${u.blocked_at || '-'}\n\n`; } }
    text += `━━━━━━━━━━━━━━━━━━━━━━━\n📄 Halaman ${currentPage}/${totalPages} | Total: ${total}`;
    const btnList = [];
    const navRow = [];
    if (currentPage > 1) navRow.push(PBTN('⬅️ Prev', `adm:block_list_${currentPage - 1}`));
    navRow.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
    if (currentPage < totalPages) navRow.push(PBTN('Next ➡️', `adm:block_list_${currentPage + 1}`));
    if (totalPages > 1) btnList.push(navRow);
    for (const u of blocked) {
        const uName = u.username ? `@${u.username}` : (u.first_name || 'User');
        btnList.push([SBTN(`🔓 Buka Blokir: ${uName}`, `adm:unblockuser_${u.user_id}_list`)]);
    }
    btnList.push([PBTN('🔄 Refresh', 'adm:block_list')]);
    btnList.push([PBTN('🔙 Kembali', 'adm:block_menu')]);
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

// ==========================================================
// FUNGSI RESTORE MENU
// ==========================================================
async function showRestoreMenu(ctx) {
    const files = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).sort().reverse() : [];
    const text = `📂 <b>RESTORE DATABASE</b>\n\n⚠️ <b>PERHATIAN:</b>\n• Restore akan menimpa database saat ini\n• Bot akan restart otomatis setelah restore\n\n`;
    let keyboard = [];
    if (files.length > 0) { keyboard.push([PBTN('━━━ 📁 Backup Terbaru ━━━', 'noop')]); const latestFile = files[0]; const filePath = path.join(BACKUP_DIR, latestFile); const stats = fs.statSync(filePath); const sizeKB = (stats.size / 1024).toFixed(1); keyboard.push([PBTN(`📄 ${latestFile} (${sizeKB} KB)`, `restore_file_${Buffer.from(latestFile).toString('base64')}`)]); }
    else { keyboard.push([PBTN('📭 Belum ada file backup', 'noop')]); }
    keyboard.push([PBTN('📤 Upload File Backup (.db)', 'adm:restore_upload')]);
    keyboard.push([PBTN('🔙 Kembali', 'adm:menu_2')]);
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: keyboard } });
}

// ==========================================================
// AUTO BACKUP MENU
// ==========================================================
async function showAutoBackupMenu(ctx) {
    const status = global.autoBackupConfig.enabled ? '✅ AKTIF' : '❌ NONAKTIF';
    const interval = global.autoBackupConfig.intervalMinutes;
    const text = `🔄 <b>AUTO BACKUP DATABASE</b>\n\n📊 <b>Status:</b> ${status}\n⏰ <b>Interval:</b> Setiap <b>${interval} menit</b>`;
    let btnList = [
        global.autoBackupConfig.enabled ? [DBTN('🔴 Matikan Auto Backup', 'adm:autobackup_off')] : [SBTN('🟢 Aktifkan Auto Backup', 'adm:autobackup_on')],
        [PBTN(interval === 1 ? '✅ 1 Mnt' : '1 Mnt', 'adm:autobackup_set_1'), PBTN(interval === 5 ? '✅ 5 Mnt' : '5 Mnt', 'adm:autobackup_set_5'), PBTN(interval === 15 ? '✅ 15 Mnt' : '15 Mnt', 'adm:autobackup_set_15')],
        [PBTN(interval === 30 ? '✅ 30 Mnt' : '30 Mnt', 'adm:autobackup_set_30'), PBTN(interval === 60 ? '✅ 1 Jam' : '1 Jam', 'adm:autobackup_set_60'), PBTN(interval === 1440 ? '✅ 24 Jam' : '24 Jam', 'adm:autobackup_set_1440')],
        [SBTN('⚡ Backup Sekarang', 'adm:backup')],
        [PBTN('🔙 Kembali', 'adm:menu_2')]
    ];
    await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}
async function toggleAutoBackup(ctx, enable) { await saveAutoBackupConfig(enable, global.autoBackupConfig.intervalMinutes); if (enable) { scheduleAutoBackup(); await ctx.answerCbQuery('Auto Backup diaktifkan!'); } else { if (global.autoBackupTimer) { clearTimeout(global.autoBackupTimer); global.autoBackupTimer = null; } await ctx.answerCbQuery('Auto Backup dimatikan!'); } return showAutoBackupMenu(ctx); }
async function setAutoBackupInterval(ctx, minutes) { await saveAutoBackupConfig(global.autoBackupConfig.enabled, minutes); if (global.autoBackupConfig.enabled) scheduleAutoBackup(); await ctx.answerCbQuery(`Interval diatur ke ${minutes} menit!`); return showAutoBackupMenu(ctx); }

// ==========================================================
// HANDLER PHOTO
// ==========================================================
bot.on('photo', async (ctx, next) => {
    const userId = ctx.from.id;
    const sess = getAdminSession(userId);
    
    if (sess.step === 'input_banner_image') {
        await ctx.deleteMessage().catch(() => {});
        const photos = ctx.message.photo;
        const largestPhoto = photos[photos.length - 1];
        await saveBanner(largestPhoto.file_id);
        clearAdminSession(userId);
        let btnList = [[PBTN('👁️ Preview Banner', 'adm:banner_preview')], [PBTN('🔙 Panel Admin', 'adm:menu_2')]];
        await ctxReplyWithBanner(ctx, `✅ <b>Banner Gambar disimpan!</b>`, { reply_markup: { inline_keyboard: btnList } });
        return;
    }
    
    return next();
});

// ==========================================================
// HANDLER DOCUMENT
// ==========================================================
bot.on('document', async (ctx, next) => {
    const userId = ctx.from.id;
    if (!adminIds.includes(userId)) return next();
    
    await ctx.deleteMessage().catch(() => {});
    const sess = getAdminSession(userId);
    
    if (sess.step === 'await_restore_file') {
        const doc = ctx.message.document;
        const fileName = doc.file_name || '';
        if (!fileName.endsWith('.db') && !fileName.endsWith('.sqlite') && !fileName.endsWith('.sqlite3')) {
            return ctxReplyWithBanner(ctx, `⚠️ File harus berekstensi <code>.db</code>, <code>.sqlite</code>, atau <code>.sqlite3</code>`);
        }
        // [v2.8] Tolak file backup modul lain berdasarkan nama
        const __plLow = fileName.toLowerCase();
        if (__plLow.includes('backup-vpn') || __plLow.includes('datariswan') || __plLow.includes('sellvpn') || __plLow.includes('backup-gmail') || __plLow.includes('backupdata') || __plLow.includes('backup-buyer')) {
            return ctxReplyWithBanner(ctx, `⚠️ <b>File ini backup modul LAIN</b> (VPN/Gmail/Buyer), bukan backup PPOB.\n\n✅ Nama file backup PPOB: <code>backup-ppob-...</code>\n❌ Restore dibatalkan - database PPOB aman.`);
        }
        try {
            const fileLinkRes = await bot.telegram.getFileLink(doc.file_id);
            const fileUrl = typeof fileLinkRes === 'string' ? fileLinkRes : fileLinkRes.href;
            const response = await axios.get(fileUrl, { responseType: 'arraybuffer', timeout: 60000 });
            const buffer = Buffer.from(response.data);
            const tempPath = path.join(BACKUP_DIR, `upload_${Date.now()}_${fileName}`);
            fs.writeFileSync(tempPath, buffer);
            // [v2.8] Sniff isi file: database Gmail/VPN tidak boleh menimpa database PPOB
            try {
                const __SniffDb2 = require('better-sqlite3');
                let __sd = null, __sniffErr = '';
                try {
                    __sd = new __SniffDb2(tempPath, { readonly: true });
                    const __has = (n) => { try { return !!__sd.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(n); } catch (e2) { return false; } };
                    const __isGmailDb = __has('emails') && (__has('tasks') || __has('submissions'));
                    const __isVpnDb2 = __has('Server') || __has('reseller_config') || __has('trial_limits');
                    if (__isGmailDb || __isVpnDb2) {
                        try { __sd.close(); __sd = null; } catch (e2) {}
                        return ctxReplyWithBanner(ctx, `⚠️ File ini terdeteksi database <b>${__isGmailDb ? 'GMAIL' : 'VPN'}</b>, bukan database PPOB.\n\n❌ Restore dibatalkan - database PPOB aman.`);
                    }
                } catch (e2) {
                    __sniffErr = (e2 && e2.message) || String(e2);
                    if (/SQLITE_CORRUPT|SQLITE_NOTADB|malformed|not a database/i.test(__sniffErr)) {
                        return ctxReplyWithBanner(ctx, `⚠️ File RUSAK / bukan database SQLite valid.\n\n❌ Restore dibatalkan - database PPOB aman.`);
                    }
                } finally { try { if (__sd) __sd.close(); } catch (e2) {} }
            } catch (e) {}
            await ctxReplyWithBanner(ctx, `✅ File diterima!\n\n⏳ Memulai proses restore...`);
            await restoreDatabase(tempPath, ctx);
            try { fs.unlinkSync(tempPath); } catch (e) {}
            clearAdminSession(userId);
        } catch (e) {
            await ctxReplyWithBanner(ctx, `❌ Gagal upload file: <code>${escapeHtml(e.message)}</code>`);
            clearAdminSession(userId);
        }
        return;
    }

    if (sess.step === 'await_bulk_add_file') {
        const cat = sess.bulk_add_cat || 'kuota';
        const doc = ctx.message.document;
        const fileName = doc.file_name || '';
        if (!fileName.endsWith('.txt') && !fileName.endsWith('.json')) {
            return ctxReplyWithBanner(ctx, `⚠️ File harus berekstensi <code>.txt</code> atau <code>.json</code>`);
        }
        try {
            const fileLinkRes = await bot.telegram.getFileLink(doc.file_id);
            const fileUrl = typeof fileLinkRes === 'string' ? fileLinkRes : fileLinkRes.href;
            const response = await axios.get(fileUrl, { responseType: 'arraybuffer', timeout: 60000 });
            const fileContent = Buffer.from(response.data).toString('utf8');
            let products = [];
            if (fileName.endsWith('.json')) {
                const parsed = JSON.parse(fileContent);
                if (Array.isArray(parsed)) {
                    products = parsed.map(p => ({
                        code: p.code || p.kode || '',
                        name: p.name || p.nama || '',
                        cost: p.cost || p.modal || p.harga || 0,
                        description: p.description || p.desc || p.keterangan || '',
                        operator: p.operator || p.op || '',
                        category: cat
                    }));
                }
            } else {
                products = parseBulkText(fileContent, cat);
            }
            clearAdminSession(userId);
            if (!products.length) return ctxReplyWithBanner(ctx, `❌ Tidak ada produk valid ditemukan di file.`);
            await ctxReplyWithBanner(ctx, `📊 Ditemukan <b>${products.length}</b> produk. Memproses...`);
            return await processBulkAdd(ctx, products, cat);
        } catch (e) {
            await ctxReplyWithBanner(ctx, `❌ Gagal memproses file: <code>${escapeHtml(e.message)}</code>`);
            clearAdminSession(userId);
        }
        return;
    }
    return next();
});

// ==========================================================
// HANDLER TEXT
// ==========================================================
bot.on('text', async (ctx, next) => {
    const userId = ctx.from.id;
    const txt = ctx.message.text.trim();
    
    if ((typeof global.gmailShouldKeepText === 'function' && global.gmailShouldKeepText(userId, txt)) || (typeof global.otpShouldKeepText === 'function' && global.otpShouldKeepText(userId))) {
        // pesan milik alur modul Gmail/OTP - jangan dihapus
    } else {
        await ctx.deleteMessage().catch(() => {});
    }
    
    if (txt.toLowerCase() === 'cancel') { 
        clearSession(userId); 
        clearAdminSession(userId); 
        let kb = [[PBTN('🔙 Menu', 'back_menu')]]; 
        return ctxReplyWithBanner(ctx, `❌ Operasi dibatalkan.`, { reply_markup: { inline_keyboard: kb}}); 
    }
    
    const userSess = getSession(userId);
    
    // ==========================================================
    // 🟩 [v9.80] ROUTER TOMBOL KEYBOARD PPOB (REPLY KEYBOARD)
    // ==========================================================
    // Tombol menu utama kini REPLY KEYBOARD — klik tombol = kirim teks.
    // Tombol global (🏠 Menu Utama / ❌ Batal) jalan DI SEMUA keadaan
    // (termasuk saat sesi input aktif) = selalu bisa kabur ke menu.
    if (txt === '🏠 Menu Utama' || txt === '❌ Batal' || txt === '🔙 Menu Utama') {
        clearSession(userId); clearAdminSession(userId); rkClear(userId);
        return sendMainMenu(ctx, 1);
    }
    // ==========================================================
    // 🟩 [v9.81 FIX-NEXT-GAK-PINDAH #3] TOMBOL NAVIGASI SELALU HIDUP
    // ==========================================================
    // Next/Prev/Back/Kembali adalah tombol navigasi murni — WAJIB selalu jalan,
    // bahkan saat sesi input/admin masih aktif. Dulu teks-teks ini bisa tertelan
    // gate sesi (di bawah) → user menekan Next dan bot DIAM sama sekali.
    if (txt === '➡️ Next' || txt === '⬅️ Prev' || txt === '⬅️ Back' || txt === '⬅️ Kembali') {
        clearSession(userId); clearAdminSession(userId); // keluar sesi input, TAPI JANGAN hapus state RK (dibutuhkan utk pindah halaman)
        if (await rkRouteMenu(ctx, txt)) return;
        // fallback: state RK hilang total → anggap navigasi menu utama
        if (txt === '➡️ Next') return sendMainMenu(ctx, 2);
        return sendMainMenu(ctx, 1);
    }
    // ==========================================================
    // 🟩 [v9.82 FIX-TOMBOL-MATI #1] GUARD KONFIRMASI PEMBELIAN
    // ==========================================================
    // '✅ Bayar Sekarang' & '✏️ Input Ulang' WAJIB TIDAK PERNAH diam:
    //   • sesi konfirmasi aktif  → proses / ulang input (perilaku lama)
    //   • sesi hilang (restart/DO evict) → pesan jelas + kembali ke menu
    //     (DULU: bot diam total → user kira tombol rusak)
    if (txt === '✅ Bayar Sekarang' || txt === '✏️ Input Ulang') {
        if (userSess.step === 'confirm') {
            if (txt === '✅ Bayar Sekarang') { const __rkPid = userSess.produkId; return await processPurchase(ctx, __rkPid); }
            const __rkPid2 = userSess.produkId; return await promptDestination(ctx, __rkPid2);
        }
        clearSession(userId); clearAdminSession(userId);
        rkSet(userId, { screen: 'main', page: 1 });
        return await rkSend(ctx, `⚠️ <b>Tidak ada transaksi yang menunggu pembayaran.</b>\n\nSesi konfirmasi mungkin sudah kedaluwarsa. Silakan pilih produk lagi dari menu di bawah 👇`, MENU_PPOB_MOD.rkMainKeyboardRows(adminIds.includes(userId), 1));
    }
    // ==========================================================
    // 🟩 [v9.82 FIX-TOMBOL-MATI #2] TOMBOL KEYBOARD SELALU HIDUP
    // ==========================================================
    // AKAR MASALAH "banyak tombol tidak berfungsi": saat ada sesi input yang
    // tertinggal (nomor tujuan, nominal topup, chat admin, input admin, dll —
    // termasuk sesi BASI yang ditinggal user), SEMUA teks tombol keyboard
    // ditolak gate sesi → bot DIAM sama sekali. Kini SEMUA teks tombol yang
    // dikenal (menu utama, panel admin, quick topup, tombol operator/produk
    // di layar aktif) SELALU diproses: sesi basi dibersihkan otomatis.
    if (userSess.step || (() => { try { const s = getAdminSession(userId); return !!(s && s.step); } catch (e) { return false; } })()) {
        const __rkState = await rkGetState(userId);
        const __isBtn = RK_KNOWN_TEXTS.has(txt) ||
            (__rkState && __rkState.screen === 'rk_op' && Array.isArray(__rkState.ops) && __rkState.ops.some(o => o.btn === txt || o.name === txt)) ||
            (__rkState && __rkState.screen === 'rk_prod' && (/^📄\s*\d+\/\d+$/.test(txt) || (() => { const n = parseInt(String(txt).replace(/[^\d]/g, ''), 10); return !isNaN(n) && String(n) === String(txt).trim() && Array.isArray(__rkState.pageItems) && __rkState.pageItems.some(p => p.num === n); })()));
        if (__isBtn) {
            clearSession(userId); clearAdminSession(userId); // sesi basi dibuang — tombol menang
            if (await rkRouteMenu(ctx, txt)) return;
            // routing gagal (state layar hilang/basi) → menu utama. JANGAN jatuh
            // ke handler input di bawah dengan variabel sesi lama (anti aksi hantu).
            rkSet(userId, { screen: 'main', page: 1 });
            return await sendMainMenu(ctx, 1);
        }
    }
    // --- sesi KONFIRMASI PEMBELIAN (teks lain saat konfirmasi → arahkan) ---
    if (userSess.step === 'confirm') {
        return ctxReplyWithBanner(ctx, `⚠️ Ketik <code>cancel</code> atau tekan tombol ❌ Batal untuk membatalkan.`);
    }
    // --- routing layar menu (HANYA bila tidak ada sesi input aktif —
    //     nomor tujuan, nominal topup, chat admin, input admin, dll tetap aman) ---
    const __rkAdmSess = getAdminSession(userId);
    if (!userSess.step && !(__rkAdmSess && __rkAdmSess.step)) {
        if (await rkRouteMenu(ctx, txt)) return;
    }
    
    // === HANDLER NOMOR TUJUAN PEMBELIAN ===
    if (userSess.step === 'await_nomor') {
        const inputText = txt;
        const validation = validateDestination(inputText, userSess.kategori, userSess.op_name, userSess.keterangan);
        if (!validation.valid) {
            let kbRetry = [
                [PBTN('🔄 Input Ulang', `prod:${userSess.produkId}`)],
                [PBTN('🔙 Kategori', 'back_menu')]
            ];
            return ctxReplyWithBanner(ctx, validation.message, { reply_markup: { inline_keyboard: kbRetry } });
        }
        const nomor = validation.cleanValue;
        setSession(userId, { step: 'confirm', nomor });
        const namaTujuan = userSess.kategori === 'pln' ? 'Nomor Meter' : userSess.kategori === 'game' ? 'ID Game' : 'Nomor HP Tujuan';
        // 🟩 [v9.80] tombol konfirmasi kini REPLY KEYBOARD berwarna (klik = kirim
        //   teks → dirouting router v9.80 di atas: ✅ Bayar Sekarang →
        //   processPurchase, ✏️ Input Ulang → promptDestination, ❌ Batal → batal)
        const btnConfirm = { keyboard: [
            [RK('✅ Bayar Sekarang', 'success')],
            [RK('❌ Batal', 'danger'), RK('✏️ Input Ulang')]
        ], resize_keyboard: true, is_persistent: true };
        const hargaLineTrx = (userSess.pakai_promo && userSess.harga_sebelum && userSess.harga_sebelum > userSess.harga_jual)
            ? `💳 Harga: <s>${formatRupiah(userSess.harga_sebelum)}</s> <b>${formatRupiah(userSess.harga_jual)}</b>\n🏷️ Promo Global: HEMAT ${formatRupiah(userSess.harga_sebelum - userSess.harga_jual)}`
            : `💳 Harga: <b>${formatRupiah(userSess.harga_jual)}</b>`;
        const textTrx = `📋 <b>Konfirmasi Transaksi</b>\n\n🏷️ Produk: <b>${escapeHtml(userSess.keterangan)}</b>\n💡 ${namaTujuan}: <code>${escapeHtml(nomor)}</code>\n${hargaLineTrx}`;
        const lastMsgId = global.lastBotMessageMap.get(userId);
        if (lastMsgId) await ctx.deleteMessage(lastMsgId).catch(() => {});
        const sentMsg = await ctx.reply(wrapBQ(textTrx), { parse_mode: 'HTML', reply_markup: btnConfirm });
        global.lastBotMessageMap.set(userId, sentMsg.message_id);
        return;
    }

    // === HANDLER NOMINAL TOPUP OTOMATIS ===
    if (userSess.step === 'await_topup_amount') {
        if (!global.qrisOtomatisEnabled) {
            clearSession(userId);
            let kb = [[PBTN('🔙 Menu', 'back_menu')]];
            return ctxReplyWithBanner(ctx, `🔴 <b>QRIS Otomatis sedang dinonaktifkan!</b>\n\nSilakan gunakan QRIS Manual.`, { reply_markup: { inline_keyboard: kb } });
        }
        const amount = parseInt(txt.replace(/\D/g, ''));
        if (isNaN(amount) || amount < 1) return ctxReplyWithBanner(ctx, `⚠️ Nominal tidak valid. Minimal TopUp adalah Rp1.`);
        clearSession(userId);
        if (adminIds.includes(userId)) { 
            await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [amount, userId]); 
            const user = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [userId]); 
            let kb = [[PBTN('🔙 Menu Utama', 'back_menu')]]; 
            return ctxReplyWithBanner(ctx, `✅ <b>TopUp Berhasil (Admin)</b>\n\n💸 Nominal: ${formatRupiah(amount)}\n💰 Saldo Sekarang: <b>${formatRupiah(user.saldo)}</b>`, { reply_markup: { inline_keyboard: kb } }); 
        }
        return await processDeposit(ctx, amount);
    }
    
    // === HANDLER CHAT TO ADMIN ===
    if (userSess.step === 'await_chat_to_admin') {
        clearSession(userId);
        const user = await dbGet(`SELECT username, first_name FROM users WHERE user_id = ?`, [userId]);
        const uName = user?.username ? `@${user.username}` : escapeHtml(user?.first_name || 'User');
        const chatMsg = `💬 <b>PESAN MASUK DARI USER</b>\n👤 <b>From:</b> ${uName}\n🆔 <b>User ID:</b> <code>${userId}</code>\n📨 <b>Pesan:</b>\n${escapeHtml(txt)}`;
        let kbAdmin = [[PBTN('💬 Balas User', `adm:chatreply_${userId}`)]];
        for (const adminId of adminIds) { 
            try { await bot.telegram.sendMessage(adminId, wrapBQ(chatMsg), { parse_mode: 'HTML', reply_markup: { inline_keyboard: kbAdmin } }); } 
            catch (e) { } 
        }
        let kbUser = [[PBTN('💬 Kirim Lagi', 'chat_admin')], [PBTN('🔙 Menu Utama', 'back_menu')]];
        return ctxReplyWithBanner(ctx, `✅ <b>Pesan Terkirim ke Admin!</b>\n\n📨 <b>Pesan Anda:</b>\n${escapeHtml(txt)}\n\n⏳ <b>Mohon tunggu, admin akan segera membalas.</b>`, { reply_markup: { inline_keyboard: kbUser } });
    }
    
    // === ADMIN SESSIONS ===
    if (adminIds.includes(userId)) {
        const sess = getAdminSession(userId);
        
        if (sess.step === 'await_bot_version') {
            const newVersion = txt.trim();
            if (!newVersion) return ctxReplyWithBanner(ctx, `⚠️ Versi tidak boleh kosong.`);
            await saveBotVersionConfig(newVersion);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Versi Bot diperbarui!</b>\n\n🏷️ Versi Baru: <code>${escapeHtml(newVersion)}</code>`);
            return showAdminPanel(ctx, 2);
        }
        
        if (sess.step === 'await_chat_reply') {
            const targetUserId = sess.targetUserId; 
            clearAdminSession(userId);
            const replyMsg = `💬 <b>BALASAN DARI ADMIN</b>\n\n<b>${escapeHtml(txt)}</b>`;
            let kbUser = [[PBTN('💬 Balas Admin', 'chat_admin')]];
            try { 
                await bot.telegram.sendMessage(targetUserId, wrapBQ(replyMsg), { parse_mode: 'HTML', reply_markup: { inline_keyboard: kbUser } }); 
                let kbAdmin = [[PBTN('💬 Balas Lagi', `adm:chatreply_${targetUserId}`)], [PBTN('🔙 Panel Admin', 'adm:menu')]]; 
                return ctxReplyWithBanner(ctx, `✅ <b>Balasan Terkirim!</b>\n\n🎯 <b>Ke User:</b> <code>${targetUserId}</code>\n📨 <b>Pesan:</b> ${escapeHtml(txt)}`, { reply_markup: { inline_keyboard: kbAdmin } }); 
            }
            catch (e) { return ctxReplyWithBanner(ctx, `❌ <b>Gagal Mengirim Balasan!</b>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Panel Admin', 'adm:menu')]] } }); }
        }
        
        if (sess.step === 'await_webinfo_text') {
            const infoText = txt.trim();
            if (!infoText) return ctxReplyWithBanner(ctx, `⚠️ Teks informasi kosong. Ketik teksnya atau tekan Batal di menu sebelumnya.`);
            clearAdminSession(userId);
            return await saveWebInfo(ctx, infoText);
        }
        
        // 🟩 REQ-OWNER (2026-12-03 v2): balasan admin utk LIVE CHAT user web
        if (sess.step === 'await_csweb_reply') {
            const csWebUserId = sess.csWebUserId;
            const replyText = txt.trim();
            if (!csWebUserId || !replyText) return ctxReplyWithBanner(ctx, `⚠️ Balasan kosong. Ketik balasannya atau tekan Batal di menu sebelumnya.`);
            clearAdminSession(userId);
            return await saveCsWebReply(ctx, csWebUserId, replyText);
        }
        
        if (sess.step === 'await_bulk_add_text') {
            const cat = sess.bulk_add_cat || 'kuota';
            clearAdminSession(userId);
            const products = parseBulkText(txt, cat);
            if (!products.length) {
                let kb = [[PBTN('🔙 Kembali', 'adm:bulkadd')]];
                return ctxReplyWithBanner(ctx, `❌ Tidak ada produk valid ditemukan.`, { reply_markup: { inline_keyboard: kb } });
            }
            return await processBulkAdd(ctx, products, cat);
        }
        
        if (sess.step === 'input_markup') { 
            const parts = txt.split(' '); 
            if (parts.length !== 2) return ctxReplyWithBanner(ctx, `⚠️ Format salah. Ketik: <code>Nominal Persen</code>`); 
            const nominal = parseInt(parts[0]); 
            const persen = parseFloat(parts[1]); 
            if (isNaN(nominal) || isNaN(persen)) return ctxReplyWithBanner(ctx, `⚠️ Nominal dan persen harus angka.`); 
            await dbRun(`INSERT INTO markup_settings (target, nominal, persen) VALUES (?, ?, ?) ON CONFLICT(target) DO UPDATE SET nominal=excluded.nominal, persen=excluded.persen`, [sess.target, nominal, persen]); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Markup ${sess.target.toUpperCase()} disimpan!`); 
            return showAdminPanel(ctx, 1); 
        }
        
        // === SET PROMO HARGA GLOBAL (input 1 langkah: 5000 / 5% / off) ===
        if (sess.step === 'await_promo_input') {
            const raw = txt.trim().toLowerCase();
            if (raw === 'off' || raw === '0') {
                const cur = global.globalPromo || { type: 'nominal', value: 0 };
                await saveGlobalPromoConfig({ enabled: false, type: cur.type || 'nominal', value: cur.value || 0 });
                clearAdminSession(userId);
                await ctxReplyWithBanner(ctx, `🔴 <b>Promo Global dimatikan!</b>\n\nHarga semua produk kembali normal (tanpa potongan promo).`);
                return showPromoMenu(ctx);
            }
            const persenMatch = raw.match(/^(\d+(?:[.,]\d+)?)\s*%$/);
            if (persenMatch) {
                const val = parseFloat(persenMatch[1].replace(',', '.'));
                if (isNaN(val) || val <= 0 || val > 90) return ctxReplyWithBanner(ctx, `⚠️ Persen promo tidak valid (1-90).\nContoh: <code>5%</code>`);
                await saveGlobalPromoConfig({ enabled: true, type: 'persen', value: val });
                clearAdminSession(userId);
                await ctxReplyWithBanner(ctx, `✅ <b>Promo Global AKTIF!</b>\n\n🏷️ Semua pembelian didiskon <b>${val}%</b>`);
                return showPromoMenu(ctx);
            }
            const nominal = parseInt(raw.replace(/\D/g, ''), 10);
            if (isNaN(nominal) || nominal <= 0) return ctxReplyWithBanner(ctx, `⚠️ Format tidak dikenal.\n\nContoh:\n• <code>5000</code> → potongan Rp 5.000\n• <code>5%</code> → diskon 5%\n• <code>off</code> → matikan promo`);
            await saveGlobalPromoConfig({ enabled: true, type: 'nominal', value: nominal });
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Promo Global AKTIF!</b>\n\n🏷️ Semua pembelian dipotong <b>${formatRupiah(nominal)}</b>`);
            return showPromoMenu(ctx);
        }
        
        if (sess.step === 'input_add_kode') { 
            const kode = txt.toUpperCase(); 
            const existing = await dbGet(`SELECT id FROM products WHERE code = ?`, [kode]); 
            if (existing) await dbRun(`DELETE FROM products WHERE code = ?`, [kode]); 
            if (sess.kategori === 'pln') { 
                const plnOp = await dbGet(`SELECT * FROM operators WHERE name = 'PLN' AND category = 'pln'`); 
                setAdminSession(userId, { step: 'input_add_modal', kode, opId: plnOp.id }); 
                return ctxReplyWithBanner(ctx, `✅ Kode: <b>${kode}</b>\nOperator: <b>PLN</b>\n\nSekarang ketik <b>Harga Modal</b>:`); 
            } 
            setAdminSession(userId, { step: 'input_add_op', kode }); 
            const ops = await dbAll(`SELECT * FROM operators WHERE category = ?`, [sess.kategori]); 
            let btnList = ops.map(o => [PBTN(o.name, `adm:setop_${o.id}`)]); 
            return ctxReplyWithBanner(ctx, `✅ Kode: <b>${kode}</b>\n\nPilih Operator:`, { reply_markup: { inline_keyboard: btnList } }); 
        }
        
        if (sess.step === 'input_add_modal') { 
            const modal = parseInt(txt.replace(/\D/g, '')); 
            if (isNaN(modal)) return ctxReplyWithBanner(ctx, `⚠️ Harga modal harus angka.`); 
            setAdminSession(userId, { step: 'input_add_name', modal }); 
            return ctxReplyWithBanner(ctx, `✅ Modal: Rp${modal}\n\nSekarang ketik <b>Nama Produk</b>:`); 
        }
        
        if (sess.step === 'input_add_name') { 
            const name = txt; 
            setAdminSession(userId, { step: 'input_add_desc', name }); 
            return ctxReplyWithBanner(ctx, `✅ Nama: ${escapeHtml(name)}\n\nTerakhir, ketik <b>Deskripsi</b>:`); 
        }
        
        if (sess.step === 'input_add_desc') { 
            const desc = txt; 
            const { kode, kategori, modal, opId, name } = sess; 
            await dbRun(`INSERT INTO products (operator_id, code, name, cost, description, category) VALUES (?, ?, ?, ?, ?, ?)`, [opId, kode, name, modal, desc, kategori]); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Produk <b>${kode}</b> berhasil disimpan!`); 
            return showAdminPanel(ctx, 1); 
        }
        
        if (sess.step === 'input_edit_desc') { 
            await dbRun(`UPDATE products SET description = ? WHERE id = ?`, [txt, sess.prodId]); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✏️ Deskripsi diperbarui!`); 
            return showAdminPanel(ctx, 1); 
        }
        
        if (sess.step === 'await_add_bal_id') { 
            const targetId = parseInt(txt); 
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `❌ User ID tidak valid.`); 
            let userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            if (!userTarget) { 
                await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?)`, [targetId, '', 'Unknown User']); 
                userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            } 
            setAdminSession(userId, { step: 'await_add_bal_amount', targetId }); 
            return ctxReplyWithBanner(ctx, `✅ Ditemukan: ${userTarget.first_name} (Saldo: ${formatRupiah(userTarget.saldo || 0)})\n\nMasukkan nominal:`); 
        }
        
        if (sess.step === 'await_add_bal_amount') { 
            const amount = parseInt(txt.replace(/\D/g, '')); 
            if (isNaN(amount) || amount <= 0) return ctxReplyWithBanner(ctx, `❌ Nominal tidak valid.`); 
            const { targetId } = sess; 
            await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [amount, targetId]); 
            const updatedUser = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [targetId]); 
            await telegramSendMessageWithBanner(targetId, `🎁 <b>SALDO DITAMBAHKAN</b>\n\nAdmin menambahkan saldo <b>${formatRupiah(amount)}</b>.\n💰 Saldo: <b>${formatRupiah(updatedUser.saldo)}</b>`).catch(()=>{}); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Saldo user <code>${targetId}</code> ditambah <b>${formatRupiah(amount)}</b>.`); 
            return showAdminPanel(ctx, 1); 
        }
        
        if (sess.step === 'await_sub_bal_id') { 
            const targetId = parseInt(txt); 
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `❌ User ID tidak valid.`); 
            let userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            if (!userTarget) { 
                await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?)`, [targetId, '', 'Unknown User']); 
                userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            } 
            setAdminSession(userId, { step: 'await_sub_bal_amount', targetId }); 
            return ctxReplyWithBanner(ctx, `✅ Ditemukan: ${userTarget.first_name} (Saldo: ${formatRupiah(userTarget.saldo || 0)})\n\nMasukkan nominal:`); 
        }
        
        if (sess.step === 'await_sub_bal_amount') { 
            const amount = parseInt(txt.replace(/\D/g, '')); 
            if (isNaN(amount) || amount <= 0) return ctxReplyWithBanner(ctx, `❌ Nominal tidak valid.`); 
            const { targetId } = sess; 
            const userTarget = await dbGet(`SELECT saldo FROM users WHERE user_id = ?`, [targetId]); 
            if (!userTarget) return ctxReplyWithBanner(ctx, `❌ User tidak ditemukan.`); 
            let newSaldo = (userTarget.saldo || 0) - amount; 
            if (newSaldo < 0) newSaldo = 0; 
            await dbRun(`UPDATE users SET saldo = ? WHERE user_id = ?`, [newSaldo, targetId]); 
            await telegramSendMessageWithBanner(targetId, `⚠️ <b>SALDO DIKURANGI</b>\n\nAdmin mengurangi saldo <b>${formatRupiah(amount)}</b>.\n💰 Saldo: <b>${formatRupiah(newSaldo)}</b>`).catch(()=>{}); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Saldo user <code>${targetId}</code> dikurangi <b>${formatRupiah(amount)}</b>.`); 
            return showAdminPanel(ctx, 1); 
        }
        
        // 🟩 WEB-SALDO: sesi input admin utk kelola saldo WEB (toko webkuota)
        if (sess.step === 'await_wsw_search') {
            return await WEB_SALDO_MOD.handleWebsaldoSearchInput(ctx, txt);
        }
        if (sess.step === 'await_wsw_amount_add' || sess.step === 'await_wsw_amount_sub') {
            return await WEB_SALDO_MOD.handleWebsaldoAmountInput(ctx, sess, txt);
        }

        // 🟩 FIX-IP-GONTA-GANTI v2: sesi input URL relay IP statis (tanpa deploy)
        if (sess.step === 'await_okec_relay_url') {
            const rawIn = (txt || '').trim();
            if (/^(batal|cancel|off)$/i.test(rawIn)) {
                clearAdminSession(userId);
                return ctxReplyWithBanner(ctx, '❌ Perubahan relay dibatalkan.');
            }
            // "hapus" = matikan relay (URL dikosongkan, kembali ke egress Workers)
            if (/^(hapus|matikan|disable)$/i.test(rawIn)) {
                clearAdminSession(userId);
                await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type, updated_at) VALUES ('okec_relay_url', 'off', 'text', CURRENT_TIMESTAMP)`);
                await loadRelayRuntimeCfg();
                await ctxReplyWithBanner(ctx, '🗑️ <b>Relay dimatikan.</b>\n\nRequest H2H kembali langsung dari Cloudflare Workers (IP bisa gonta-ganti).');
                return showRelayMenu(ctx);
            }
            // validasi URL (boleh beberapa, dipisah spasi/koma)
            const parts = rawIn.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
            if (!parts.length) return ctxReplyWithBanner(ctx, '❌ Input kosong. Contoh: <code>http://103.12.34.56:8788</code>');
            const urls = [];
            for (const p of parts) {
                const cand = /^https?:\/\//i.test(p) ? p : 'http://' + p;
                let okUrl = false;
                try {
                    const u = new URL(cand);
                    okUrl = !!u.hostname && (u.protocol === 'http:' || u.protocol === 'https:');
                } catch (e) { okUrl = false; }
                if (!okUrl) {
                    return ctxReplyWithBanner(ctx,
                        `❌ URL tidak valid: <code>${escapeHtml(p)}</code>\n\n` +
                        `Format benar:\n<code>http://IP_VPS:8788</code>\n\n` +
                        `Contoh:\n<code>http://103.12.34.56:8788</code>\n\n` +
                        `Beberapa relay (utk min. 3 IP):\n<code>http://IP1:8788,http://IP2:8788,http://IP3:8788</code>`);
                }
                urls.push(cand.replace(/\/+$/, ''));
            }
            const joined = urls.join(',');
            await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type, updated_at) VALUES ('okec_relay_url', ?, 'text', CURRENT_TIMESTAMP)`, [joined]);
            await loadRelayRuntimeCfg();
            clearAdminSession(userId);
            const sum = getRelaySummary();
            const aktif = sum && sum.enabled;
            let outMsg = `✅ <b>RELAY IP STATIS TERPASANG</b>\n\n🔗 <b>URL:</b>\n${urls.map(u => `   • <code>${escapeHtml(u)}</code>`).join('\n')}\n` +
                (aktif ? `🔑 <b>Kunci aktif:</b> terisi otomatis dari seting.json (sama dgn RELAY_KEY di VPS)\n\n` : ``) +
                `⚡ <b>AKTIF SEKARANG — tanpa deploy ulang.</b> Semua request H2H keluar dari IP VPS relay (TIDAK gonta-ganti).\n\n` +
                `📌 <b>LANGKAH TERAKHIR (WAJIB):</b>\nWhitelist <b>IP VPS relay</b> di dashboard OkeConnect.\n` +
                `• Bila diminta minimal 3 IP → isi IP VPS yang SAMA di semua slot.\n` +
                `• Bila pasang relay di 3 VPS → masukkan ke-3 IP-nya.\n\n` +
                `🔍 Verifikasi: tombol 🌐 <b>Cek IP Server</b> — IP yang tampil harus = IP VPS.`;
            let kbOk = [
                [PBTN('🌐 Cek IP Server', 'adm:cekipegress'), PBTN('🔧 Menu Relay', 'adm:relaymenu')],
                [PBTN('🔙 Panel Admin', 'adm:menu')],
            ];
            return ctxReplyWithBanner(ctx, outMsg, { reply_markup: { inline_keyboard: kbOk } });
        }
        
        if (sess.step === 'await_cek_user_id') { 
            const targetId = parseInt(txt); 
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `❌ User ID tidak valid.`); 
            let userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            if (!userTarget) { 
                await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?)`, [targetId, '', 'Unknown User']); 
                userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]); 
            } 
            const referralBonus = await dbGet(`SELECT COALESCE(SUM(bonus), 0) as total FROM referral_earnings WHERE referrer_id = ?`, [targetId]); 
            const referralCount = await dbGet(`SELECT COUNT(*) as total FROM users WHERE referred_by = ?`, [targetId]); 
            const referrerInfo = userTarget.referred_by ? `Yes (${userTarget.referred_by})` : 'No'; 
            let roleInfo = '👤 MEMBER';
            if (userTarget.role === 'reseller') {
                const isActive = userTarget.reseller_until && userTarget.reseller_until > Date.now();
                roleInfo = isActive ? `💎 RESELLER (AKTIF)` : `⚠️ RESELLER (EXPIRED)`;
            }
            let blockBtn = userTarget.is_blocked === 1
                ? [SBTN('🔓 Buka Blokir User', `adm:unblockuser_${userTarget.user_id}_cekuser`)]
                : [DBTN('🚫 Blokir User', `adm:blockuser_${userTarget.user_id}_cekuser`)];
            let kb = [
                [PBTN('💬 Chat User', `adm:chatreply_${userTarget.user_id}`)],
                [PBTN('💎 Jadikan Reseller', `adm:reseller_grant_${userTarget.user_id}`), PBTN('🚫 Cabut Reseller', `adm:reseller_revoke_${userTarget.user_id}`)],
                blockBtn,
                [PBTN('🔙 Kembali', 'adm:balance_menu')]
            ];
            const txtMsg = `🔍 <b>DETAIL USER</b>\n\n🆔 <b>ID:</b> <code>${userTarget.user_id}</code>\n👤 <b>Nama:</b> ${escapeHtml(userTarget.first_name || 'Unknown')}\n🗣 <b>Username:</b> @${userTarget.username || '-'}\n💰 <b>Saldo:</b> <b>${formatRupiah(userTarget.saldo || 0)}</b>\n👑 <b>Role:</b> ${roleInfo}\n📅 <b>Join:</b> ${userTarget.created_at}\n\n━━━━━━━━━━━━━━━━━━━━\n🎁 <b>REFERRAL INFO</b>\n├ Referred By: <b>${referrerInfo}</b>\n├ Total Teman Diajak: <b>${referralCount?.total || 0}</b>\n└ Total Bonus: <b>${formatRupiah(referralBonus?.total || 0)}</b>`; 
            clearAdminSession(userId); 
            return ctxReplyWithBanner(ctx, txtMsg, { reply_markup: { inline_keyboard: kb } }); 
        }
        
        // ✅ BETUL
if (sess.step === 'await_chat_start') { 
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/; 
    if (!timeRegex.test(txt)) return ctxReplyWithBanner(ctx, `⚠️ Format salah. Gunakan <code>HH:MM</code>`); 
    clearAdminSession(userId); 
    await saveChatScheduleConfig(global.chatSchedule.enabled, txt, global.chatSchedule.end); 
    await ctxReplyWithBanner(ctx, `✅ Jam Mulai disimpan: <b>${txt} WIB</b>`); 
    return showChatScheduleMenu(ctx); 
}
        
        // ✅ BETUL
if (sess.step === 'await_chat_end') { 
    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/; 
    if (!timeRegex.test(txt)) return ctxReplyWithBanner(ctx, `⚠️ Format salah. Gunakan <code>HH:MM</code>`); 
    clearAdminSession(userId); 
    await saveChatScheduleConfig(global.chatSchedule.enabled, global.chatSchedule.start, txt); 
    await ctxReplyWithBanner(ctx, `✅ Jam Selesai disimpan: <b>${txt} WIB</b>`); 
    return showChatScheduleMenu(ctx); 
}
        
        if (sess.step === 'await_join_channel') { 
            let channel = txt.trim(); 
            if (channel.toLowerCase() === 'off') { 
                await saveMustJoinChannelConfig(''); 
                clearAdminSession(userId); 
                await ctxReplyWithBanner(ctx, `✅ Channel Wajib Join <b>dimatikan</b>.`); 
                return showAdminPanel(ctx, 2); 
            } 
            if (!channel.startsWith('@') && !channel.startsWith('-100') && !/^-\d+$/.test(channel)) { 
                channel = '@' + channel.replace(/^@+/, ''); 
            } 
            try { await bot.telegram.getChat(channel); } 
            catch (e) { return ctxReplyWithBanner(ctx, `❌ Bot tidak dapat mengakses channel <code>${escapeHtml(channel)}</code>`); } 
            await saveMustJoinChannelConfig(channel); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Channel Wajib Join disimpan: <b>${escapeHtml(channel)}</b>`); 
            return showAdminPanel(ctx, 2); 
        }
        
        if (sess.step === 'await_notip_channel') { 
            let channel = txt.trim(); 
            if (channel.toLowerCase() === 'off') { 
                await saveNotipChannelConfig(''); 
                clearAdminSession(userId); 
                await ctxReplyWithBanner(ctx, `✅ Channel Notip <b>dimatikan</b>.`); 
                return showAdminPanel(ctx, 2); 
            } 
            if (!channel.startsWith('@') && !channel.startsWith('-100') && !/^-\d+$/.test(channel)) { 
                channel = '@' + channel.replace(/^@+/, ''); 
            } 
            try { await bot.telegram.sendMessage(channel, wrapBQ(`✅ <b>Test Notip Channel Aktif</b>`), { parse_mode: 'HTML' }); } 
            catch (e) { return ctxReplyWithBanner(ctx, `❌ Bot tidak dapat mengirim pesan ke <code>${escapeHtml(channel)}</code>`); } 
            await saveNotipChannelConfig(channel); 
            clearAdminSession(userId); 
            await ctxReplyWithBanner(ctx, `✅ Channel Notip disimpan: <b>${escapeHtml(channel)}</b>`); 
            return showAdminPanel(ctx, 2); 
        }
        
        // === BLOCK USER INPUT ===
        if (sess.step === 'await_block_user_id') {
            const targetId = parseInt(txt);
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `⚠️ User ID tidak valid.`);
            if (adminIds.includes(targetId)) return ctxReplyWithBanner(ctx, `⚠️ Tidak bisa memblokir Admin!`);
            let userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]);
            if (!userTarget) {
                await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?)`, [targetId, '', 'Unknown User']);
            }
            await dbRun(`UPDATE users SET is_blocked = 1, blocked_reason = ?, blocked_at = CURRENT_TIMESTAMP WHERE user_id = ?`, ['Diblokir oleh admin', targetId]);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ User <code>${targetId}</code> berhasil <b>diblokir</b>!`);
            await telegramSendMessageWithBanner(targetId, 
                `🚫 <b>AKUN ANDA DIBLOKIR</b>\n\nAnda tidak dapat menggunakan bot ini lagi.\n📝 Alasan: <code>Diblokir oleh admin</code>`
            ).catch(() => {});
            return showBlockMenu(ctx);
        }
        if (sess.step === 'await_unblock_user_id') {
            const targetId = parseInt(txt);
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `⚠️ User ID tidak valid.`);
            await dbRun(`UPDATE users SET is_blocked = 0, blocked_reason = '', blocked_at = NULL WHERE user_id = ?`, [targetId]);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ User <code>${targetId}</code> berhasil <b>dibuka blokirnya</b>!`);
            await telegramSendMessageWithBanner(targetId, 
                `✅ <b>AKUN ANDA TELAH DIBUKA BLOKIRNYA</b>\n\nAnda dapat menggunakan bot kembali.`
            ).catch(() => {});
            return showBlockMenu(ctx);
        }
        
        // === RESELLER SETTINGS INPUT ===
        if (sess.step === 'await_reseller_discount') {
            const d = parseFloat(txt.replace(',', '.'));
            if (isNaN(d) || d < 0 || d > 100) return ctxReplyWithBanner(ctx, `⚠️ Diskon harus angka 0-100.`);
            await saveResellerSetting('reseller_discount', d);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Diskon reseller disimpan: ${d}%</b>`);
            return showResellerMenu(ctx);
        }
        if (sess.step === 'await_reseller_mintopup') {
            const v = parseInt(txt.replace(/\D/g, ''));
            if (isNaN(v) || v < 1) return ctxReplyWithBanner(ctx, `⚠️ Nominal tidak valid.`);
            await saveResellerSetting('reseller_min_topup', v);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Min Topup reseller disimpan: ${formatRupiah(v)}</b>`);
            return showResellerMenu(ctx);
        }
        if (sess.step === 'await_reseller_mintrx') {
            const v = parseInt(txt.replace(/\D/g, ''));
            if (isNaN(v) || v < 1) return ctxReplyWithBanner(ctx, `⚠️ Jumlah transaksi tidak valid.`);
            await saveResellerSetting('reseller_min_trx', v);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Min transaksi reseller disimpan: ${v} transaksi</b>`);
            return showResellerMenu(ctx);
        }
        if (sess.step === 'await_reseller_duration') {
            const v = parseInt(txt.replace(/\D/g, ''));
            if (isNaN(v) || v < 1) return ctxReplyWithBanner(ctx, `⚠️ Durasi tidak valid (dalam hari).`);
            await saveResellerSetting('reseller_duration_days', v);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ <b>Durasi reseller disimpan: ${v} hari (${Math.round(v/30)} bulan)</b>`);
            return showResellerMenu(ctx);
        }
        if (sess.step === 'await_reseller_add_id') {
            const targetId = parseInt(txt);
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `⚠️ User ID tidak valid.`);
            let userTarget = await dbGet(`SELECT * FROM users WHERE user_id = ?`, [targetId]);
            if (!userTarget) {
                await dbRun(`INSERT INTO users (user_id, username, first_name) VALUES (?, ?, ?)`, [targetId, '', 'Unknown User']);
            }
            const now = Date.now();
            const durationMs = global.resellerDurationDays * 24 * 60 * 60 * 1000;
            const newUntil = now + durationMs;
            await dbRun(`UPDATE users SET role = 'reseller', reseller_until = ?, reseller_started_at = ?, reseller_trx_count = 0 WHERE user_id = ?`, [newUntil, now, targetId]);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ User <code>${targetId}</code> berhasil dijadikan RESELLER!`);
            await telegramSendMessageWithBanner(targetId, `🎁 <b>ANDA DIANGKAT JADI RESELLER!</b>\n\n💎 Status: RESELLER\n💰 Diskon: ${global.resellerDiscount}%\n⏳ Berlaku sampai: ${new Date(newUntil).toLocaleString('id-ID')}`).catch(()=>{});
            return showResellerMenu(ctx);
        }
        if (sess.step === 'await_reseller_revoke_id') {
            const targetId = parseInt(txt);
            if (isNaN(targetId)) return ctxReplyWithBanner(ctx, `⚠️ User ID tidak valid.`);
            await dbRun(`UPDATE users SET role = 'member', reseller_until = NULL, reseller_started_at = NULL, reseller_trx_count = 0 WHERE user_id = ?`, [targetId]);
            clearAdminSession(userId);
            await ctxReplyWithBanner(ctx, `✅ Status Reseller User <code>${targetId}</code> berhasil dicabut!`);
            await telegramSendMessageWithBanner(targetId, `⚠️ <b>STATUS RESELLER DICABUT</b>\n\nAdmin mencabut status reseller Anda.\n📉 Status kembali menjadi <b>MEMBER</b>.`).catch(()=>{});
            return showResellerMenu(ctx);
        }

        // === VPS EXPIRED DATE INPUT ===
        if (sess.step === 'await_vps_expired_date') {
            const input = txt.trim();
            let parsedDate = null;
            
            // Format YYYY-MM-DD
            let match = input.match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (match) {
                parsedDate = new Date(`${match[1]}-${match[2]}-${match[3]}T23:59:59+07:00`);
            } else {
                // Format DD-MM-YYYY
                match = input.match(/^(\d{2})-(\d{2})-(\d{4})$/);
                if (match) {
                    parsedDate = new Date(`${match[3]}-${match[2]}-${match[1]}T23:59:59+07:00`);
                }
            }
            
            if (!parsedDate || isNaN(parsedDate.getTime())) {
                return ctxReplyWithBanner(ctx, 
                    `⚠️ <b>Format tanggal tidak valid!</b>\n\n` +
                    `Gunakan format:\n` +
                    `<code>YYYY-MM-DD</code> (contoh: <code>2025-12-31</code>)\n` +
                    `atau <code>DD-MM-YYYY</code> (contoh: <code>31-12-2025</code>)`
                );
            }
            
            // Cek apakah tanggal sudah lewat
            const now = new Date();
            if (parsedDate <= now) {
                return ctxReplyWithBanner(ctx, 
                    `⚠️ <b>Tanggal sudah lewat!</b>\n\n` +
                    `Silakan masukkan tanggal yang <b>belum lewat</b>.`
                );
            }
            
            // Simpan sebagai ISO string (YYYY-MM-DD)
            const isoDate = parsedDate.toISOString().split('T')[0];
            await saveVpsExpiredDate(isoDate);
            await saveVpsNotifSent({}); // reset notifikasi
            clearAdminSession(userId);
            
            await ctxReplyWithBanner(ctx, 
                `✅ <b>TANGGAL EXPIRED VPS DISIMPAN!</b>\n\n` +
                `📅 <b>Tanggal:</b> ${formatVpsDate(isoDate)}\n` +
                `⏳ <b>Sisa Waktu:</b> ${getVpsCountdown().text}\n\n` +
                `🔔 <b>Notifikasi otomatis aktif:</b>\n` +
                `• 7 hari sebelum expired\n` +
                `• 3 hari sebelum expired\n` +
                `• 1 hari sebelum expired\n` +
                `• Saat VPS expired`
            );
            return showVpsExpiredMenu(ctx);
        }

        if (sess.step === 'await_broadcast_message') { 
            clearAdminSession(userId); 
            const messageText = txt; 
            let kbInfo = [[PBTN('🔙 Panel Admin', 'adm:menu')]]; 
            await ctxReplyWithBanner(ctx, `⏳ <b>Memulai Broadcast...</b>`, { reply_markup: { inline_keyboard: kbInfo } }); 
            safeAsync(async () => { 
                try { 
                    const users = await dbAll(`SELECT user_id FROM users`); 
                    let success = 0; 
                    let failed = 0; 
                    const totalUsers = users.length; 
                    const wrappedMsg = wrapBQ(`<b>${messageText}</b>`); 
                    for (let i = 0; i < users.length; i++) { 
                        try { 
                            await bot.telegram.sendMessage(users[i].user_id, wrappedMsg, { parse_mode: 'HTML' }); 
                            success++; 
                        } catch (e) { 
                            failed++; 
                        } 
                        if ((i + 1) % 29 === 0) { 
                            await new Promise(r => setTimeout(r, 1000)); 
                        } else { 
                            await new Promise(r => setTimeout(r, 35)); 
                        } 
                    } 
                    await telegramSendMessageWithBanner(userId, `✅ <b>BROADCAST SELESAI</b>\n\n📊 Total User: <b>${totalUsers}</b>\n✅ Berhasil: <b>${success}</b>\n❌ Gagal: <b>${failed}</b>`); 
                } catch (e) { 
                    console.error('Broadcast error:', e.message); 
                    await telegramSendMessageWithBanner(userId, `❌ <b>Broadcast Gagal!</b>\n\nError: <code>${escapeHtml(e.message)}</code>`).catch(()=>{}); 
                } 
            }); 
            return; 
        }
    }

    // ==========================================================
    // 🟩 [v9.82 FIX-TOMBOL-MATI #4] ANTI-DIAM — TEKS TIDAK DIKENAL JUGA DIJAWAB
    // ==========================================================
    // Dulu: teks yang tidak cocok dengan tombol/perintah/sesi mana pun dibuang
    // diam-diam (next() tanpa handler setelahnya) → tombol yang state-nya basi
    // atau ketikan apa pun membuat bot TERLIHAT MATI. Kini SELALU dijawab:
    // pesan singkat + keyboard menu utama dikirim ulang (keyboard "menempel"
    // lagi di layar HP, semua tombol bisa langsung ditekan).
    if (ctx.chat && ctx.chat.type !== 'private') return next();
    rkSet(userId, { screen: 'main', page: 1 });
    const __unkTxt = txt.startsWith('/')
        ? `❓ Perintah <code>${escapeHtml(txt)}</code> tidak dikenali.\n\nGunakan tombol menu di bawah ini 👇`
        : `🤖 Pesan tidak dikenali.\n\n👇 Silakan gunakan tombol menu di bawah ini:`;
    return await rkSend(ctx, __unkTxt, MENU_PPOB_MOD.rkMainKeyboardRows(adminIds.includes(userId), 1));
});

// ==========================================================
// SAVE TRANSACTION & STATUS HELPERS
// ==========================================================
async function saveTransaction(refId, userId, produk, nomor, hargaModal, hargaJual) { 
    const untung = hargaJual - hargaModal; 
    await dbRun(`INSERT INTO transactions (ref_id, user_id, produk, nomor, harga_modal, harga_jual, untung, status, saldo_refunded) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', 0) ON CONFLICT(ref_id) DO UPDATE SET user_id=excluded.user_id, produk=excluded.produk, nomor=excluded.nomor, harga_modal=excluded.harga_modal, harga_jual=excluded.harga_jual, untung=excluded.untung, saldo_refunded=0, updated_at=CURRENT_TIMESTAMP`, [refId, userId, produk, nomor, hargaModal, hargaJual, untung]); 
}

// [SPLIT v5.0] setSaldoRefunded dipindah VERBATIM ke modules/depositppob.js
async function setSaldoRefunded(refId, value = 1) { return DEPOSIT_PPOB_MOD.setSaldoRefunded(refId, value); }

async function updateTransactionStatus(refId, status, sn, message) { 
    await dbRun(`UPDATE transactions SET status = ?, sn = ?, message = ?, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ?`, [status, sn, message, refId]); 
}

// ==========================================================
// WEBHOOK CASAKU (PPOB) - HANDLER REGISTRY GABUNGAN
// ==========================================================
// [SPLIT v5.0] webhook Casaku (PPOB) dipindah VERBATIM ke modules/depositppob.js
// ==========================================================
// LOAD PENDING DEPOSITS
// ==========================================================
// [SPLIT v5.0] loadPendingDeposits dipindah VERBATIM ke modules/depositppob.js
async function loadPendingDeposits() { return DEPOSIT_PPOB_MOD.loadPendingDeposits(); }

// ==========================================================
// 🟩 FIX-IP-GONTA-GANTI v2 — RELAY IP STATIS H2H (panel admin + boot)
// ==========================================================
// URL relay bisa dipasang LANGSUNG dari Telegram (Panel Admin > 🔧 Relay IP
// Statis) tanpa deploy ulang: disimpan di bot_settings ('okec_relay_url' /
// 'okec_relay_key' / 'okec_relay_hosts') lalu diterapkan ke shims/egress-relay
// via globalThis.__OKEC_RELAY_RUNTIME. Kunci default diambil dari
// OKEC_PROXY_KEY di seting.json (sama dgn RELAY_KEY di VPS).
// 🟩 FIX-RELAY-MOD: di Workers, `require` milik modul ini adalah jembatan CJS
//   (ROOT_REQUIRE dari node:module.createRequire di bot-ppob.js) yang me-resolve
//   'https' ke builtin Node workerd — TANPA __EGRESS_RELAY. Akibatnya panel
//   🔧 Relay IP Statis selalu salah tampil "Modul relay belum tersedia di build
//   ini" padahal relay jalan. https SHIM yang benar (berisi __EGRESS_RELAY,
//   dipakai juga oleh jalur H2H) sudah di-inject lewat CTX → pakai itu dulu.
function __relayHttpsMod() {
    try { if (typeof https !== 'undefined' && https && https.__EGRESS_RELAY) return https; } catch (e) {}
    try { return require('https'); } catch (e) { return null; }
}

function getRelaySummary() {
    try {
        const httpsMod = __relayHttpsMod();
        const relay = httpsMod && httpsMod.__EGRESS_RELAY;
        if (relay && typeof relay.relayConfigSummary === 'function') return relay.relayConfigSummary();
    } catch (e) { /* panel/VPS: https Node asli tanpa shim */ }
    return null;
}

async function loadRelayRuntimeCfg() {
    try {
        const httpsMod = __relayHttpsMod();
        const relay = httpsMod && httpsMod.__EGRESS_RELAY;
        if (!relay || typeof relay.__applyRuntimeRelayCfg !== 'function') return; // panel/VPS: egress sudah statis
        let rUrl = null, rKey = null, rHosts = null;
        try { rUrl = await dbGet(`SELECT value FROM bot_settings WHERE key = 'okec_relay_url'`); } catch (e) {}
        try { rKey = await dbGet(`SELECT value FROM bot_settings WHERE key = 'okec_relay_key'`); } catch (e) {}
        try { rHosts = await dbGet(`SELECT value FROM bot_settings WHERE key = 'okec_relay_hosts'`); } catch (e) {}
        const urlVal = String((rUrl && rUrl.value) || '').trim();
        const keyVal = String((rKey && rKey.value) || '').trim();
        const hostsVal = String((rHosts && rHosts.value) || '').trim();
        // 🟩 FIX-RELAY-BOOT-OVERRIDE (akar "IP tidak sesuai" yg bertahan setelah
        //   deploy v9.26): dulu baris DB yang TIDAK ADA pun diterapkan sbg
        //   override {url:''}. Dalam __readRelayCfg, rt.url === '' berarti
        //   "MATI" dan MENIMPA seting.json → relay dipaksa mati di SETIAP boot
        //   walau seting.json bundle berisi OKEC_PROXY_URL+KEY yang benar
        //   (terbukti: /okec-relay-check = {enabled:false, urls:[], hasRuntimeOverride:true}).
        //   Kini:
        //   • Baris panel tidak ada / kosong → override DIBERSIHKAN (null) —
        //     konfigurasi jatuh ke seting.json/env (OKEC_PROXY_URL/KEY).
        //   • 'off' (ditulis tombol 🗑️ Matikan / input "hapus") → relay OFF.
        //   • URL terisi → dipakai; key/hosts kosong otomatis fallback ke seting.json.
        if (urlVal === '' || urlVal === 'off') {
            relay.__applyRuntimeRelayCfg(urlVal === 'off' ? { url: '', key: keyVal, hosts: hostsVal } : null);
            const sum0 = relay.relayConfigSummary();
            console.log('🌐 [RELAY] ' + (urlVal === 'off'
                ? 'Panel menandai relay NONAKTIF (off) — H2H langsung dari Workers.'
                : 'Tidak ada konfigurasi panel — pakai seting.json/env (OKEC_PROXY_URL/KEY). '
                    + ((sum0 && sum0.enabled) ? 'Relay AKTIF → ' + sum0.urls.join(', ') : 'Relay tetap NONAKTIF (seting.json/env tidak berisi URL+KEY).')));
            return;
        }
        relay.__applyRuntimeRelayCfg({ url: urlVal, key: keyVal, hosts: hostsVal });
        const sum = relay.relayConfigSummary();
        if (sum && sum.enabled) console.log('🌐 [RELAY] IP statis AKTIF → ' + sum.urls.join(', ') + ' (hosts: ' + sum.hosts.join(',') + ') — H2H TIDAK gonta-ganti');
        else console.log('🌐 [RELAY] IP statis NONAKTIF — H2H langsung dari Workers (IP bisa gonta-ganti). Pasang via Panel Admin > 🔧 Relay IP Statis.');
    } catch (e) {
        console.warn('🌐 [RELAY] Gagal memuat konfigurasi relay:', (e && e.message) || e);
    }
}

async function showRelayMenu(ctx) {
    try { await ctx.answerCbQuery(); } catch (e) {}
    const sum = getRelaySummary();
    let text, kb;
    if (!sum) {
        text = `🔧 <b>RELAY IP STATIS H2H</b>\n\n⚠️ Modul relay belum tersedia di build ini. Deploy ulang versi terbaru dulu.`;
        kb = [[PBTN('🔙 Panel Admin', 'adm:menu')]];
    } else {
        const statusLine = sum.enabled
            ? `✅ <b>Status:</b> AKTIF — semua request H2H keluar dari IP VPS relay (TIDAK gonta-ganti)`
            : `🔴 <b>Status:</b> NONAKTIF — request H2H langsung dari Cloudflare Workers (IP gonta-ganti, whitelist ketolak)`;
        const urlsLine = sum.urls.length ? sum.urls.map(u => `   • <code>${escapeHtml(u)}</code>`).join('\n') : '   • (belum dipasang)';
        const keyLine = sum.key ? `<code>${escapeHtml(sum.key)}</code>` : '(kosong — isi OKEC_PROXY_KEY di seting.json lalu deploy)';
        text = `🔧 <b>RELAY IP STATIS H2H OKECONNECT</b>\n\n${statusLine}\n\n` +
            `🔗 <b>URL relay:</b>\n${urlsLine}\n` +
            `🌐 <b>Host di-relay:</b> <code>${escapeHtml(sum.hosts.join(', '))}</code>\n` +
            `🔑 <b>Kunci (RELAY_KEY di VPS):</b>\n${keyLine}\n\n` +
            `📌 <b>Cara pakai (SINGKAT):</b>\n` +
            `1️⃣ Upload <code>tools/static-ip-relay.js</code> + <code>tools/install-relay.sh</code> ke satu VPS ber-IP statis\n` +
            `     lalu jalankan: <code>bash install-relay.sh</code>  (kunci di atas dipakai otomatis)\n` +
            `2️⃣ Klik <b>📥 Pasang / Ubah URL</b> → ketik <code>http://IP_VPS:8788</code>\n` +
            `3️⃣ Whitelist IP VPS relay di dashboard OkeConnect\n` +
            `     <i>Bila dashboard minta minimal 3 IP: isi IP VPS yang SAMA di semua slot,\n` +
            `     atau pasang relay di 3 VPS lalu isi 3 URL dipisah koma.</i>\n` +
            `4️⃣ 🌐 Cek IP Server → IP yang tampil = IP VPS (statis) ✅\n\n` +
            (sum.hasRuntimeOverride ? `💾 <i>URL tersimpan di database bot — aktif terus, tanpa deploy ulang.</i>\n` : ``) +
            `🛡️ <i>Bot ⇄ VPS terenkripsi AES-256-GCM. Relay mati → bot otomatis fallback langsung (tetap hidup).</i>`;
        kb = [
            [PBTN('📥 Pasang / Ubah URL', 'adm:relayset'), PBTN('🌐 Cek IP Server', 'adm:cekipegress')],
            sum.enabled ? [PBTN('🗑️ Matikan Relay', 'adm:relayclear'), PBTN('🔄 Refresh', 'adm:relaymenu')] : [PBTN('🔄 Refresh', 'adm:relaymenu')],
            [PBTN('💼 Cek Saldo H2H', 'adm:cekh2h'), PBTN('🔙 Panel Admin', 'adm:menu')],
        ];
    }
    return safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
}

// ==========================================================
// START BOT
// ==========================================================


global.ppobInit = async () => {
    try {
        console.log('🔄 Memulai Bot...');
        await openDatabase();
        await initDatabase();
        await loadBannerCache();
        await loadAutoBackupConfig();
        await loadTopupExpiredConfig();
        await loadReferralBonusConfig();
        await loadChatScheduleConfig();
        await loadMustJoinChannelConfig();
        await loadNotipChannelConfig();
        await loadBotVersionConfig();
        await loadPendingDeposits();
        await loadResellerConfig();
        await loadQrisToggleConfig();
        await loadGlobalPromoConfig();
        await loadVpsExpiredConfig();
        await loadRelayRuntimeCfg();
        // 🟩 [v9.82] UPTIME BOT — sambungkan DB helper & muat checkpoint lama
        //   (total uptime LANJUT dari sesi sebelumnya — checkpoint per menit di
        //   bot_settings + uptime.json di repo GitHub, tahan restart & deploy)
        try {
            if (typeof globalThis.__UPTIME_SETDB === 'function') {
                globalThis.__UPTIME_SETDB(dbGet, dbRun);
                // 🟩 v9.82b: muat checkpoint TANPA menahan boot (fire-and-forget +
                //   timeout internal 12 dtk di modul) — boot bot TIDAK boleh
                //   bergantung pada jaringan/DB untuk fitur uptime.
                Promise.resolve(typeof globalThis.__UPTIME_BOOTLOAD === 'function' ? globalThis.__UPTIME_BOOTLOAD() : false).catch(() => {});
            }
        } catch (eUp) { console.warn('⚠️ [UPTIME] init dilewati:', (eUp && eUp.message) || eUp); }
        scheduleAutoBackup();
        console.log('🤖 [BOT] Berhasil Dijalankan!');
        console.log('✅ [WAL MODE] Auto checkpoint aktif');
        console.log('✅ [SAFE RESTORE] Process restart approach (anti-hang)');
        console.log('✅ [BUTTONS] primary (biru) / danger (merah) / success (hijau)');
        console.log(`✅ [REFERRAL] Bonus ${formatRupiah(global.referralBonusAmount)} per transaksi sukses`);
        console.log('✅ [BULK ADD] Fitur Bulk Add Produk siap digunakan!');
        console.log('✅ [FIX v6] Anti Double-Refund Saldo (Flag saldo_refunded aktif)');
        console.log('✅ [NON-BLOCKING] Transaksi berjalan di background (User tetap bisa pakai bot)');
        console.log(`✅ [RESELLER] Diskon ${global.resellerDiscount}% • Topup min ${formatRupiah(global.resellerMinTopup)} • Min ${global.resellerMinTrx} trx • Durasi ${global.resellerDurationDays} hari`);
        console.log(`✅ [PROMO GLOBAL] ${getGlobalPromoLabel()} • Berlaku otomatis untuk semua pembelian`);
        console.log('✅ [BLOCK USER] Fitur blokir user ID siap digunakan!');
        console.log(`✅ [QRIS TOGGLE] Otomatis: ${global.qrisOtomatisEnabled ? 'ON 🟢' : 'OFF 🔴'}`);
        console.log('✅ [NOTIP CHANNEL] Semua Pembelian & TopUp dikirim ke Channel (dengan Role + Masking)');
        
        const vpsCountdownInfo = getVpsCountdown();
        console.log(`✅ [VPS EXPIRED] ${vpsCountdownInfo.active ? (vpsCountdownInfo.expired ? 'SUDAH EXPIRED!' : `${vpsCountdownInfo.status} ${vpsCountdownInfo.text}`) : 'Belum diset'}`);
        
        const initialBalance = await fetchH2HBalanceInfo();
        if (initialBalance.ok) {
            console.log(`✅ [SALDO H2H] Saldo Awal: ${formatRupiah(initialBalance.balance)}`);
        }
    } catch (error) {
        console.error('❌ Gagal Menjalankan Bot:', error);
        const __emsg3 = (error && error.message) || String(error);
        if (/SQLITE_CORRUPT|malformed database schema|file is not a database|SQLITE_NOTADB/i.test(__emsg3)) {
            console.error('🛠️ [DB-HEAL] Database PPOB (data-db/database.db) KORUP dan tidak bisa dibuka.');
            console.error('   Normalnya file korup sudah otomatis DIKARANTINA (data-db/database.db.corrupt-<tanggal>).');
            console.error('   Jika MASIH gagal: stop bot -> pindahkan/hapus data-db/database.db + -wal/-shm -> nyalakan lagi.');
        }
        // 🟩 [v9.85 DIAG-BOOT] simpan ERROR ASLI ke /health SEBELUM exit — dulu
        //   process.exit(1) di Workers melempar error shim ("process.exit(1)
        //   dipanggil di Workers") yang MENUTUPI penyebab asli gagal init,
        //   sehingga /health hanya menampulkan pesan exit, bukan akar masalah.
        try {
            globalThis.__PPOB_STAGE = 'init-failed';
            globalThis.__PPOB_BOOT_ERROR = 'ppobInit: ' + String((error && error.message) || error).slice(0, 260);
        } catch (eDiag) {}
        // 🟩 [v9.85] di Workers JANGAN process.exit (proses = isolate bersama;
        //   exit melempar error shim & menggagalkan boot chain buyer/ppob).
        //   Cukup kembali: bot utama & buyer tetap jalan, PPOB menunggu boot
        //   ulang berikutnya (tick cron / restart DO).
        if (global.__CF_WORKERS) return;
        process.exit(1);
    }
};

// ==========================================================
// GRACEFUL SHUTDOWN
// ==========================================================
async function gracefulShutdown(signal) {
    console.log(`\n🛑 [${signal}] Memulai shutdown bot...`);
    global.isRestoring = true;
    if (global.autoBackupTimer) clearTimeout(global.autoBackupTimer);
    try { if (db) { await dbRun(`PRAGMA wal_checkpoint(TRUNCATE);`).catch(() => {}); console.log('✅ WAL checkpoint sukses sebelum shutdown.'); } }
    catch (e) { console.warn('⚠️ WAL checkpoint gagal:', e.message); }
    try { await closeDatabase(); } catch (e) {}
    bot.stop(signal);
    console.log(`👋 Bot berhenti dengan sinyal ${signal}`);
    process.exit(0);
}
global.ppobGracefulShutdown = gracefulShutdown;


};
