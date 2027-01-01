// ==========================================================
// 🌐 WEBKUOTA — TOKO WEB PPOB TANPA TELEGRAM (src/webkuota.js)
// 🟩 WEBKUOTA: modul baru untuk bot-gmail-buyer (3 bot Workers)
// ----------------------------------------------------------
// Fitur:
//   • Pembelian pulsa/kuota/masaaktif/token PLN/topup game LANGSUNG
//     dari WEB — user TIDAK perlu punya / login Telegram.
//   • Login web pakai NOMOR HP + PASSWORD (terpisah dari akun Telegram).
//   • Katalog produk diambil dari database PPOB yang sama
//     (data-db/database.db → tabel products/operators) — harga ikut
//     markup admin + promo global yang diset lewat bot Telegram.
//   • Pembayaran QRIS OTOMATIS (APIQris / Casaku — kredensial sama
//     dengan topup bot) ATAU pakai saldo web.
//   • Transaksi H2H OkeConnect — logika status sama dengan bot
//     (confirm 2x saat FAILED, poll saat PENDING, timeout 60 dtk
//     auto-refund saldo).
//   • Gagal kirim → saldo otomatis dikembalikan ke saldo web user.
//   • Riwayat transaksi + topup saldo QRIS dari web.
//   • Semua pembelian/berhasil/gagal diberitahukan ke ADMIN via bot
//     Telegram (prefix 🌐 [WEB]) + dicatat ke tabel `transactions`
//     (user_id negatif) supaya Laporan Keuntungan bot tetap akurat.
//
// Cara jalan (2 mode, otomatis):
//   1) Cloudflare Workers : halaman web dilayani oleh Durable Object
//      di ROOT domain (URL: https://<worker-kamu>/ -- bukan /webkuota;
//      jalur /webkuota tetap hidup sebagai alias lama).
//      Modul ini mendaftarkan globalThis.__WEBKUOTA_FETCH + tick.
//   2) Panel / VPS (Node) : server HTTP berdiri sendiri di port
//      WEBKUOTA_PORT (default 50124) → http://<ip>:50124/
//
// Keamanan:
//   • Password di-hash PBKDF2-SHA256 (100.000 iterasi) + salt acak.
//   • Sesi token acak 32 byte, disimpan di DB, kadaluarsa 30 hari.
//   • Rate limit sederhana utk login/daftar/buat pesanan.
//   • Semua SQL pakai parameter binding (anti SQL injection).
//   • Harga SELALU dihitung ulang di server dari DB (bukan dari client).
//   • Tidak ada kredensial yang dikirim ke browser.
// ==========================================================

module.exports = function initWebKuota(CTX) {
    // ------------------------------------------------------
    // DEPENDENSI DARI bot-ppob.js (di-inject lewat CTX)
    // ------------------------------------------------------
    const {
        bot, adminIds,
        axios, fs, path, crypto, https, sqlite3,
        NAMA_STORE,
        OKEC_MEMBER_ID, OKEC_PIN, OKEC_PASSWORD, OKEC_H2H_URL,
        APIQRIS_API_KEY, APIQRIS_PRIVATE_KEY, APIQRIS_MERCHANT_CODE,
        CASAKU_LICENSE_KEY, CASAKU_QRIS_ID,
    } = CTX;

    const __dirname = CTX.__dirname || (typeof globalThis.__dirname !== 'undefined' ? globalThis.__dirname : '/');
    const __WK_TAG = '[WEBKUOTA]';

    // 🟩 REQ-OWNER (2026-12-11): 40 OPERATOR GAME DIHAPUS dari WEB & BOT —
    //   katalog web menyaring operator di daftar blokir ini (EXACT, case-
    //   insensitive, spasi dinormalisasi) di 2 jalur: getCatalog() (DB utama)
    //   dan __katalogDariBaris() (mode darurat snapshot/seed). DB-nya sendiri
    //   dibersihkan tiap boot oleh modules/ppob.js (cleanup HAPUS_OPERATOR_
    //   BLOKIR) + sync provider diblokir (filter HAPUS_OP_HIT) — pola sama
    //   dgn FLAZZ BCA. Varian ejaan "BERLANGGANAN VCR VIDIO" ikut diblokir.
    // 🟩 REQ-OWNER (2026-12-11 rev.6): TOL MANDIRI + operator GENERIK "+MASA
    //   AKTIF" DIHAPUS dari WEB. CATATAN: yang dihapus CUMA yang generik —
    //   operator PER-OPERATOR (+MASA AKTIF XL/TRI/AXIS/INDOSAT) TETAP ADA
    //   (REQ-OWNER: "yang di hapus bukan 5-5 nya"), kategori 'masaaktif'
    //   TIDAK lagi difilter utuh di getCatalog()/__katalogDariBaris().
    const HAPUS_OPERATOR_BLOKIR_WEB = [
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
    const __normOpBlokirWeb = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const HAPUS_OPERATOR_SET_WEB = new Set(HAPUS_OPERATOR_BLOKIR_WEB.map(__normOpBlokirWeb));
    function HAPUS_OP_HIT_WEB(name) {
        const n = __normOpBlokirWeb(name);
        if (!n) return false;
        if (HAPUS_OPERATOR_SET_WEB.has(n)) return true;
        const m = n.replace(/^TOP UP SALDO\s+/g, '').replace(/^TPG\s+/g, '').trim();
        return m !== n && HAPUS_OPERATOR_SET_WEB.has(m);
    }

    // 🟩 REQ-OWNER (2026-12-03 v4.2): fitur CHANNEL TELEGRAM di tab Info (v4.1)
    //   DIHAPUS seluruhnya atas permintaan owner — tampilannya tidak sesuai
    //   foto. Helper fetch/parser preview t.me & rute /api/tginfo dihapus.
    // 🟩 REQ-OWNER (2026-12-04 v10): fitur dibuat ULANG sebagai TAB CHANNEL —
    //   tab ke-5 "Channel" di navigasi bawah berisi salinan setia halaman
    //   channel Telegram TOKO PULSA (https://t.me/TokoPulsaa) PERSIS seperti
    //   foto: header biru, bar channel + tombol JOIN, feed hijau doodle
    //   Telegram, gelembung pesan dengan jumlah views + jam. Terhubung LIVE
    //   via GET /api/tginfo (blok TG_CHANNEL di bawah, sebelum ROUTER UTAMA).

    // 🟩 REQ-OWNER (2027-01-01): PWA DIHAPUS TOTAL ("sudah punya apk") —
    //   manifest/meta install/registrasi SW hilang; /sw.js = kill-switch
    //   pembersih SW lama. (modules/apkfile.js tetap kode mati agar registry
    //   modul bot-ppob.js tidak rusak — tidak lagi dirujuk UI mana pun.)

    // 🟩 REQ-OWNER (2026-12-04 v7): BALASAN OTOMATIS CS WEB — 2 BARIS, tiap ada
    //   yang chat dijawab OTOMATIS (tanpa manual di bot), dibatasi MAKS 1x PER
    //   JAM per user (penanda jam greeting terakhir di bot_settings).
    const CS_WEB_GREETING = 'Selamat datang di Toko Pulsa kak\nAda yang harus kami bantu?';
    // 🟩 REQ-OWNER (2026-12-03 v4.3): RIWAYAT TRANSAKSI — hanya 10 TERBARU dan
    //   transaksi lebih tua dari 30 HARI auto-hapus dari DB. Pembersihan global
    //   (semua user) di-gate maksimal sekali per jam agar request tetap ringan.
    const WEB_ORDERS_MAX_AGE_SQL = "datetime('now','-30 days')";
    let lastWebOrdersClean = 0;

    // ======================================================
    // KONFIGURASI
    // ======================================================
    const WK_PORT = (() => {
        try { const p = parseInt(process.env.WEBKUOTA_PORT, 10); if (p > 0) return p; } catch (e) {}
        return 50124;
    })();
    // 🟩 REQ-OWNER (2026-12-11 rev.4): sesi login web PERMANEN — "jangan ada
    //   sesi login berakhir agar tetep login" (dulu 30 hari). Diisi 10 tahun:
    //   diperpanjang otomatis tiap token dipakai & sesi lama dimajukan massal
    //   saat init, jadi praktis tidak pernah logout lagi (kecuali logout manual).
    const WK_SESSION_MS = 10 * 365 * 24 * 60 * 60 * 1000;   // sesi login 10 tahun (permanen)
    const WK_TRX_TIMEOUT_MS = 60 * 1000;              // batas H2H (sama dgn bot)
    const WK_TOPUP_FEE_MIN = 250;                     // biaya admin topup (parity bot)
    const WK_TOPUP_FEE_MAX = 500;
    // 🟩 REQ-OWNER: minimal top up web Rp 1.000 (sebelumnya Rp 10.000)
    const WK_TOPUP_MIN_DEFAULT = 1000;
    const WK_TOPUP_MAX_DEFAULT = 5000000;
    const WK_QRIS_EXPIRED_MIN_DEFAULT = 15;           // parity bot (topup_expired)
    const WK_ORDER_EXPIRED_GRACE_MS = 2 * 60 * 1000;  // jeda sebelum invoice di-cancel
    const WK_CACHE_MS = 20 * 1000;                    // cache katalog & config

    const KATEGORI_LABEL = {
        kuota: '📶 Paket Kuota', pulsa: '📱 Pulsa', masaaktif: '⏳ Masa Aktif',
        pln: '⚡ Token PLN', game: '🎮 Top Up Game', ewallet: '👛 E-Wallet',
    };

    // ======================================================
    // UTIL DASAR
    // ======================================================
    function formatRupiah(n) { return 'Rp ' + (parseInt(n, 10) || 0).toLocaleString('id-ID'); }
    function nowIso() { return new Date().toISOString(); }
    function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
    function escapeHtmlLocal(s) {
        if (s === null || s === undefined) return '';
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }
    const escapeHtml = CTX.escapeHtml || escapeHtmlLocal;
    function maskPhone(phone) {
        const p = String(phone || '');
        if (p.length < 6) return '***';
        return p.slice(0, 4) + '***' + p.slice(-3);
    }
    function randomHex(bytes) {
        try { return crypto.randomBytes(bytes).toString('hex'); }
        catch (e) {
            // fallback langka: Web Crypto / Math.random
            try {
                const arr = new Uint8Array(bytes);
                (globalThis.crypto || {}).getRandomValues ? globalThis.crypto.getRandomValues(arr) : arr.forEach((_, i) => { arr[i] = Math.floor(Math.random() * 256); });
                return Array.from(arr).map(b => ('0' + b.toString(16)).slice(-2)).join('');
            } catch (e2) {
                let s = ''; for (let i = 0; i < bytes * 2; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)];
                return s;
            }
        }
    }
    function getClientIp(request) {
        try {
            return (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '0.0.0.0').split(',')[0].trim();
        } catch (e) { return '0.0.0.0'; }
    }
    function json(data, status = 200, extraHeaders = {}) {
        return new Response(JSON.stringify(data), {
            status,
            headers: Object.assign({
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
                'access-control-allow-origin': '*',
                'access-control-allow-headers': 'content-type, authorization',
                'access-control-allow-methods': 'GET, POST, OPTIONS',
            }, extraHeaders),
        });
    }
    function html(text, status = 200) {
        return new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }

    // Rate limit sederhana (per IP, in-memory)
    const __rlMap = new Map();
    function rateLimit(ip, key, max, windowMs) {
        const now = Date.now();
        const k = key + ':' + ip;
        const arr = (__rlMap.get(k) || []).filter(t => now - t < windowMs);
        if (arr.length >= max) { __rlMap.set(k, arr); return false; }
        arr.push(now); __rlMap.set(k, arr);
        if (__rlMap.size > 5000) { for (const [kk, v] of __rlMap) { if (!v.some(t => now - t < windowMs)) __rlMap.delete(kk); } }
        return true;
    }

    // ======================================================
    // DATABASE (koneksi sendiri ke DB PPOB yang sama)
    // ------------------------------------------------------
    // Workers : sqlite3 shim → Durable Object SQLite, tabel otomatis
    //           ber-prefix "ppob_" (ppob_web_users, dst) — aman.
    // Panel   : file asli data-db/database.db (WAL, multi-koneksi aman).
    // ======================================================
    const DB_FILE = path.join(__dirname, 'data-db', 'database.db');
    let wkdb = null;
    let __initPromise = null;

    function dbRun(sql, params = []) {
        return new Promise((resolve, reject) => {
            if (!wkdb) return reject(new Error('DB webkuota belum dibuka'));
            wkdb.run(sql, params, function (err) {
                if (err) return reject(err);
                resolve({ lastID: this.lastID, changes: this.changes });
            });
        });
    }
    function dbGet(sql, params = []) {
        return new Promise((resolve, reject) => {
            if (!wkdb) return reject(new Error('DB webkuota belum dibuka'));
            wkdb.get(sql, params, (err, row) => { if (err) return reject(err); resolve(row); });
        });
    }
    function dbAll(sql, params = []) {
        return new Promise((resolve, reject) => {
            if (!wkdb) return reject(new Error('DB webkuota belum dibuka'));
            wkdb.all(sql, params, (err, rows) => { if (err) return reject(err); resolve(rows || []); });
        });
    }

    // 🟩 v9.65 LIFELINE-KUOTA (2026-12-06): init web TAHAN kehabisan kuota
    //   tulis Durable Objects ("Exceeded allowed rows written" — free tier
    //   100.000 baris/hari, reset 00:00 UTC). Dulu: SATU SAJA statement init
    //   yang gagal membuat ensureInit() melempar error -> SEMUA request web
    //   (beranda /api/config /api/catalog — padahal jalur BACA) ikut 500
    //   seharian sampai reset. Kini error kuota pada statement init DILEWATI
    //   (tabel/index memang sudah ada dari hari sebelumnya — init idempoten)
    //   sehingga toko web tetap hidup walau kuota tulis habis. Penulisan
    //   nyata (login, order, topup) tetap dibalikkan error jelas bila kuota
    //   benar-benar 0 — tidak bisa dihindari (batas platform Cloudflare).
    //   Status diekspos globalThis.__WK_KUOTA_LIMIT utk diagnosa.
    function __kuotaHabis(e) {
        return /exceeded allowed rows written|rows written/i.test(String((e && e.message) || e || ''));
    }
    function __warnKuota(e, apa) {
        if (__kuotaHabis(e)) {
            try { globalThis.__WK_KUOTA_LIMIT = true; } catch (eG) {}
            console.warn(__WK_TAG, 'KUOTA TULIS DO HABIS — skip ' + apa + ' (jalur baca tetap hidup)');
        } else {
            console.warn(__WK_TAG, 'skip ' + apa + ':', (e && e.message) || e);
        }
    }

    // 🟩 v9.66 MODE DARURAT TANPA DB (SNAPSHOT/SEED): saat kuota tulis DO
    //   terlampaui, Cloudflare menolak SEMUA query Durable Object — baca pun.
    //   Agar toko tetap bisa dibuka, jalur baca punya SUMBER CADANGAN tanpa SQL:
    //     1) SNAPSHOT 'web-fallback-snap.json' (dipakai tick saat DB hidup —
    //        config + markup + katalog TERBARU), lalu
    //     2) SEED 'web-fallback-seed.json' dari bundle deploy (dibuat
    //        scripts/generate-bundled.js dari databaseglobal.json repo).
    //   Fitur yang butuh TULIS (login, order, topup) tetap menunggu kuota
    //   pulih / upgrade Workers Paid — batas platform, bukan kode.
    function __dbDown(e) {
        return __kuotaHabis(e) || /belum dibuka|belum di-init/i.test(String((e && e.message) || e || ''));
    }
    function __versiLive() {
        try { if (typeof globalThis.getBotVersion === 'function') { const v = String(globalThis.getBotVersion() || '').trim(); if (v) return v; } } catch (e) {}
        try { return String((JSON.parse(fs.readFileSync(path.join(__dirname, 'versi-bot.json'), 'utf8')) || {}).version || '').trim(); } catch (e) {}
        return '';
    }
    function __bacaSeedFallback() {
        if (globalThis.__WK_SEED) return globalThis.__WK_SEED;
        try {
            const raw = fs.readFileSync(path.join(__dirname, 'web-fallback-seed.json'), 'utf8');
            globalThis.__WK_SEED = JSON.parse(raw);
            console.log(__WK_TAG, 'SEED fallback dimuat (', Object.keys((globalThis.__WK_SEED && globalThis.__WK_SEED.tables) || {}).join(', '), ')');
            return globalThis.__WK_SEED;
        } catch (e) { return null; }
    }
    let __snapCache = null;
    function __muatSnapshot() {
        if (__snapCache) return __snapCache;
        try {
            const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'web-fallback-snap.json'), 'utf8'));
            if (j && j.cfg && Array.isArray(j.catalog)) { __snapCache = j; return j; }
        } catch (e) {}
        return null;
    }
    function __simpanSnapshot(cfg, markupRows, catalog) {
        try {
            const j = { at: new Date().toISOString(), cfg: cfg, markupRows: markupRows, catalog: catalog };
            fs.writeFileSync(path.join(__dirname, 'web-fallback-snap.json'), JSON.stringify(j));
            __snapCache = j;
        } catch (e) { /* VFS gagal — snapshot lama tetap berlaku */ }
    }
    /* Bangun katalog dari baris products/operators mentah (tanpa SQL) —
       logika harga/sort/filter IDENTIK dengan getCatalog(). */
    async function __katalogDariBaris(products, operators) {
        const byOp = {};
        (operators || []).forEach(o => { byOp[o.id] = o; });
        const rows = [];
        (products || []).forEach(p => {
            if (p.is_hidden) return;
            const o = byOp[p.operator_id];
            if (!o) return;
            rows.push({ id: p.id, code: p.code, name: p.name, cost: p.cost, description: p.description, operator_name: o.name, category: o.category });
        });
        rows.sort((a, b) => (String(a.category) < String(b.category) ? -1 : String(a.category) > String(b.category) ? 1 : 0) ||
            (String(a.operator_name) < String(b.operator_name) ? -1 : String(a.operator_name) > String(b.operator_name) ? 1 : 0) ||
            ((Number(a.cost) || 0) - (Number(b.cost) || 0)) || ((Number(a.id) || 0) - (Number(b.id) || 0)));
        const __reFlazz = /flazz/i;
        const out = {};
        for (const p of rows) {
            if (__reFlazz.test(String(p.operator_name || '')) || __reFlazz.test(String(p.name || ''))) continue;
            // 🟩 REQ-OWNER (2026-12-11): 40 operator game blokir — juga difilter di jalur darurat
            if (HAPUS_OP_HIT_WEB(p.operator_name)) continue;
            // 🟩 REQ-OWNER (2026-12-11 rev.6): operator generik "+MASA AKTIF" &
            //   TOL MANDIRI tetap difilter di jalur darurat (via HAPUS_OP_HIT_WEB
            //   di atas) — operator per-operator masa aktif BOLEH lewat.
            const hInfo = await hitungHargaWeb(p.cost, p.category);
            const field = destFieldInfo(p.category, p.operator_name, p.name);
            const cat = p.category || 'lainnya';
            if (!out[cat]) out[cat] = { category: cat, label: KATEGORI_LABEL[cat] || cat, operators: {} };
            if (!out[cat].operators[p.operator_name]) out[cat].operators[p.operator_name] = { name: p.operator_name, products: [] };
            out[cat].operators[p.operator_name].products.push({ id: p.id, code: p.code, name: p.name, description: p.description || '', price: hInfo.final, priceBefore: hInfo.pakaiPromo ? hInfo.dasar : null, promo: hInfo.pakaiPromo, field });
        }
        return Object.values(out).map(c => ({ category: c.category, label: c.label, operators: Object.values(c.operators) }));
    }
    /* Config dari pasangan key/value (dipakai jalur normal & mode darurat) */
    function __configDariKv(kv) {
        let promo = { enabled: false, type: 'nominal', value: 0 };
        try { if (kv.global_promo) { const p = JSON.parse(kv.global_promo); promo = { enabled: !!p.enabled, type: p.type === 'persen' ? 'persen' : 'nominal', value: parseFloat(p.value) || 0 }; } } catch (e) {}
        return {
            on: kv.webkuota_on !== '0',
            topupMin: parseInt(kv.webkuota_topup_min, 10) || WK_TOPUP_MIN_DEFAULT,
            topupMax: parseInt(kv.webkuota_topup_max, 10) || WK_TOPUP_MAX_DEFAULT,
            expiredMin: parseInt(kv.topup_expired, 10) || WK_QRIS_EXPIRED_MIN_DEFAULT,
            promo: promo,
            store: (String(kv.nama_store || '').trim()) || NAMA_STORE || 'WebKuota',
            // 🟩 REQ-OWNER (2026-12-03): versi bot utk footer web
            versi: __versiLive(),
        };
    }

    // 🟩 v9.68 ANTI-LATCH DB (2026-12-06): dulu, bila DO boot SAAT kuota tulis
    //   habis, `new Database()` gagal -> wkdb tetap null -> __initPromise
    //   terpasang SELAMANYA -> walau kuota sudah reset (00:00 UTC = 07:00 WIB),
    //   DO yang masih hidup (alarm 60 dtk + cron) TIDAK PERNAH mencoba buka
    //   DB lagi -> error "DB webkuota belum dibuka" abadi sampai deploy baru.
    //   Kini: bila wkdb masih null, init dicoba ULANG otomatis tiap 60 dtk —
    //   DB menyala SENDIRI begitu Cloudflare mengizinkan (kuota reset),
    //   tanpa deploy ulang, tanpa sentuh apa pun.
    const WK_DB_RETRY_MS = 60 * 1000;
    let __lastOpenFail = 0;

    async function ensureInit() {
        if (__initPromise) {
            if (!wkdb && Date.now() - __lastOpenFail > WK_DB_RETRY_MS) {
                console.log(__WK_TAG, 'v9.68: DB gagal dibuka sebelumnya — coba buka ULANG (kuota mungkin sudah reset)...');
                __initPromise = null;
            } else {
                return __initPromise;
            }
        }
        __initPromise = (async () => {
            if (!wkdb) {
                // 🟩 v9.66: pembukaan DB dibungkus — kalau kuota DO habis, query
                //   pertama (baca pun) ditolak Cloudflare; jangan biarkan error
                //   ini meledak dari constructor (dulu bikin SEMUA request 500).
                try { wkdb = new sqlite3.Database(DB_FILE); }
                catch (eOpen) {
                    __lastOpenFail = Date.now(); // 🟩 v9.68: penanda retry otomatis
                    try { globalThis.__WK_DB_DOWN = true; } catch (eG) {}
                    console.warn(__WK_TAG, 'DB web tak bisa dibuka (kuota DO?) — MODE DARURAT: jalur baca pakai snapshot/seed.', (eOpen && eOpen.message) || eOpen);
                    return; // init selesai tanpa throw — handler lanjut ke fallback
                }
                __lastOpenFail = 0;
                try { globalThis.__WK_DB_DOWN = false; } catch (eG) {}
                console.log(__WK_TAG, 'DB aktif:', DB_FILE);
            }
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                password_plain TEXT DEFAULT '',
                name TEXT DEFAULT '',
                saldo INTEGER DEFAULT 0,
                is_blocked INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                last_login TEXT
            )`); } catch (eI1) { __warnKuota(eI1, 'CREATE web_users'); }
            // 🟩 REQ-OWNER (2026-12-06 v9.69): TAMPILKAN PASSWORD USER DI BOT —
            //   kolom password_plain menyimpan password ASLI user web supaya
            //   admin bisa melihatnya dari bot (detail user Saldo Web + notip
            //   daftar web). Login TETAP memakai hash PBKDF2 (password_hash +
            //   salt) — kolom ini hanya untuk tampilan admin di Telegram dan
            //   TIDAK PERNAH dikirim ke browser (publicUser() tidak menyertakan
            //   kolom ini). DB lama (sebelum v9.69) tidak punya kolom ini →
            //   migrasi PRAGMA + ALTER idempotent (parity modules/ppob.js).
            try {
                const __wuCols = await dbAll(`PRAGMA table_info(web_users)`);
                if (Array.isArray(__wuCols) && __wuCols.length && !__wuCols.some((c) => c && c.name === 'password_plain')) {
                    await dbRun(`ALTER TABLE web_users ADD COLUMN password_plain TEXT DEFAULT ''`);
                    console.log(__WK_TAG, 'Kolom web_users.password_plain ditambahkan (v9.69).');
                }
            } catch (ePw) { __warnKuota(ePw, 'ALTER web_users.password_plain'); }
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at INTEGER,
                expires_at INTEGER
            )`); } catch (eI2) { __warnKuota(eI2, 'CREATE web_sessions'); }
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                type TEXT DEFAULT 'purchase',
                product_id INTEGER,
                product_code TEXT DEFAULT '',
                product_name TEXT DEFAULT '',
                kategori TEXT DEFAULT '',
                operator_name TEXT DEFAULT '',
                destination TEXT DEFAULT '',
                harga_modal INTEGER DEFAULT 0,
                harga INTEGER DEFAULT 0,
                fee INTEGER DEFAULT 0,
                total INTEGER DEFAULT 0,
                pay_with TEXT DEFAULT 'qris',
                status TEXT DEFAULT 'WAITING_PAYMENT',
                ref_id TEXT DEFAULT '',
                invoice_id TEXT DEFAULT '',
                gateway TEXT DEFAULT '',
                qris_string TEXT DEFAULT '',
                expires_at INTEGER,
                processing_at INTEGER,
                sn TEXT DEFAULT '',
                message TEXT DEFAULT '',
                saldo_refunded INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`); } catch (eI3) { __warnKuota(eI3, 'CREATE web_orders'); }
            // 🟩 FIX-WEBKUOTA: index TIDAK BOLEH menggagalkan init — kalau
            //   statement index gagal di lingkungan apa pun (mis. rewrite
            //   namespace Workers), toko web tetap jalan (index hanya soal
            //   performa query, bukan fitur).
            try { await dbRun(`CREATE INDEX IF NOT EXISTS idx_web_orders_user ON web_orders (user_id, id)`); }
            catch (eIdx) { __warnKuota(eIdx, 'idx_web_orders_user'); }
            try { await dbRun(`CREATE INDEX IF NOT EXISTS idx_web_sessions_user ON web_sessions (user_id)`); }
            catch (eIdx) { __warnKuota(eIdx, 'idx_web_sessions_user'); }
            // 🟩 REQ-OWNER (2026-12-03): tabel web_info — feed INFORMASI di web.
            //   Diisi admin lewat bot (Panel Admin -> Kirim Info Web); web
            //   HANYA menampilkan SATU info TERBARU — info baru otomatis
            //   MENGGANTIKAN info lama (tidak menumpuk ke bawah).
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_info (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                text TEXT NOT NULL,
                sender TEXT DEFAULT 'Admin',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`); } catch (eI4) { __warnKuota(eI4, 'CREATE web_info'); }
            // 🟩 REQ-OWNER (2026-12-03 v2): tabel web_cs — LIVE CHAT CS langsung
            //   dari web (user web kirim pesan -> admin dapat notip bot Telegram
            //   -> admin balas dari bot -> tampil di chat web user).
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_cs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                sender TEXT DEFAULT 'user',
                text TEXT NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`); } catch (eI5) { __warnKuota(eI5, 'CREATE web_cs'); }
            // 🟩 REQ-OWNER (2026-12-06 v9.67): tabel web_kunjungan — CATATAN
            //   "WEB DIBUKA PADA JAM BERAPA". Setiap kali halaman toko dibuka,
            //   satu baris dicatat (waktu WIB + IP + perangkat + halaman) dan
            //   admin dapat notip Telegram. Owner jadi TAHU kapan saja web
            //   toko dikunjungi. Riwayat dipangkas otomatis (200 terakhir)
            //   supaya DB tetap kecil. Lihat catatKunjungan() di bawah.
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_kunjungan (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts INTEGER NOT NULL,
                waktu TEXT NOT NULL,
                ip TEXT DEFAULT '',
                perangkat TEXT DEFAULT '',
                halaman TEXT DEFAULT '/'
            )`); } catch (eI6) { __warnKuota(eI6, 'CREATE web_kunjungan'); }
            // 🟩 REQ-OWNER (2026-12-06 v9.70): tabel web_lupapass — PERMINTAAN
            //   "LUPA KATA SANDI" dari halaman web. Alur (persis permintaan
            //   owner): user wajib mengirim No. HP terdaftar → admin bot
            //   dapat notip (kata sandi user OTOMATIS TAMPIL di notip) →
            //   admin klik tombol "📤 Kirim Ulang Kata Sandi" → status baris
            //   jadi SENT + password_sent diisi → halaman web user (yang
            //   sedang MENUNGGU, polling tiap 4 dtk) otomatis menampilkan
            //   "Kata sandi anda adalah ... Silakan login kembali."
            try { await dbRun(`CREATE TABLE IF NOT EXISTS web_lupapass (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                phone TEXT DEFAULT '',
                name TEXT DEFAULT '',
                status TEXT DEFAULT 'WAITING',
                password_sent TEXT DEFAULT '',
                ip TEXT DEFAULT '',
                ts INTEGER,
                waktu TEXT DEFAULT '',
                sent_at INTEGER
            )`); } catch (eI7) { __warnKuota(eI7, 'CREATE web_lupapass'); }
            try { await dbRun(`CREATE INDEX IF NOT EXISTS idx_web_lupapass_phone ON web_lupapass (phone, id)`); }
            catch (eIdxLp) { __warnKuota(eIdxLp, 'idx_web_lupapass_phone'); }
            // 🟩 REQ-OWNER (2026-12-05 v9.59): FITUR TANDA GANGGUAN PRODUK DIHAPUS.
            //   Katalog web tidak lagi menampilkan badge "⚠ GANGGUAN"/legenda/
            //   peringatan. Tabel product_gangguan (sumber tanda otomatis v9.44)
            //   dibuang sekali jalan — semua tanda lama hilang setelah deploy.
            // 🟩 v9.65 HEMAT-KUOTA: dua statement ini dulu dijalankan TANPA SYARAT
            //   tiap boot DO — DROP tabel + UPDATE SELURUH products (±2.352 baris
            //   tulis per boot!) padahal tidak ada yang perlu diubah. Ini salah
            //   satu penyebab utama kuota tulis DO free tier (100.000 baris/hari)
            //   cepat habis -> web 500 seharian. Kini dicek dulu (baca) dan
            //   DROP/UPDATE hanya dijalankan bila benar-benar ada yang berubah.
            try {
                const __ggTbl = await dbGet(`SELECT name FROM sqlite_master WHERE type='table' AND name='product_gangguan'`).catch(() => null);
                if (__ggTbl && __ggTbl.name) {
                    await dbRun(`DROP TABLE product_gangguan`);
                    console.log(__WK_TAG, 'Tabel product_gangguan dihapus (v9.59).');
                }
                let __ggN = 0;
                try { const __ggRow = await dbGet(`SELECT COUNT(*) AS c FROM products WHERE is_gangguan = 1`); __ggN = (__ggRow && __ggRow.c) || 0; } catch (eCgg) { __ggN = 0; }
                if (__ggN > 0) {
                    await dbRun(`UPDATE products SET is_gangguan = 0 WHERE is_gangguan = 1`);
                    console.log(__WK_TAG, 'Sisa tanda gangguan dibersihkan (' + __ggN + ' produk).');
                }
            } catch (eGgDrop) { __warnKuota(eGgDrop, 'buang tanda gangguan'); }
            // 🟩 REQ-OWNER (2026-12-03 v2): tabel web_cs siap — detail live chat CS ada di handler rute 'cs'.
            // bot_settings dibuat dulu bila belum ada (dipakai utk webkuota_on,
            // topup_min/max, global_promo) — schema sama dgn modules/ppob.js.
            // Di alur normal, modul PPOB sudah membuatnya lebih dulu (no-op).
            try {
                await dbRun(`CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT, type TEXT DEFAULT 'text', file_id TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
                // Setting bawaan (admin bisa ubah via bot panel/SQL — lihat PANDUAN)
                await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value, type) VALUES ('webkuota_on', '1', 'text')`);
                await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value, type) VALUES ('webkuota_topup_min', ?, 'int')`, [String(WK_TOPUP_MIN_DEFAULT)]);
                // 🟩 REQ-OWNER: migrasi min topup lama (masih default 10.000) → 1.000.
                //   Nilai yang sudah diubah admin sendiri (≠ 10.000) TIDAK disentuh.
                try { await dbRun(`UPDATE bot_settings SET value = ? WHERE key = 'webkuota_topup_min' AND CAST(value AS INTEGER) = 10000`, [String(WK_TOPUP_MIN_DEFAULT)]); }
                catch (eMig) { console.warn(__WK_TAG, 'skip migrasi topup_min:', (eMig && eMig.message) || eMig); }
                await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value, type) VALUES ('webkuota_topup_max', ?, 'int')`, [String(WK_TOPUP_MAX_DEFAULT)]);
            } catch (eSeed) { __warnKuota(eSeed, 'seed bot_settings'); }
            // 🟩 REQ-OWNER (2026-12-03 v2, diperbarui v9.59): bersihkan SISA info
            //   contoh lama di tab Informasi web ("🎉 Fitur Informasi web sudah
            //   AKTIF!" & info daftar gangguan versi lama) supaya tab Informasi
            //   bersih. Reset flag is_gangguan kini dilakukan di blok v9.59 atas.
            try {
                const __cl = await dbRun(`INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('cleanup_gangguan_contoh_v1', '1')`);
                if (__cl && __cl.changes) {
                    try { await dbRun(`DELETE FROM web_info WHERE text LIKE '🎉 Fitur Informasi web sudah AKTIF!%' OR text LIKE 'Produk Gangguan%'`); } catch (eI) {}
                    console.log(__WK_TAG, 'Cleanup info contoh lama selesai (tab Informasi bersih).');
                }
            } catch (eClean) { __warnKuota(eClean, 'cleanup info contoh'); }
            if (globalThis.__WK_KUOTA_LIMIT) {
                console.log(__WK_TAG, 'Init web SELESAI (mode darurat kuota: write init dilewati — jalur baca tetap hidup).');
            } else {
                // 🟩 REQ-OWNER (2026-12-11 rev.4): migrasi sesi PERMANEN sekali-
                //   selamanya — semua sesi lama (TTL 30 hari, termasuk yang
                //   sudah kedaluwarsa tapi belum terhapus cleanup) dimajukan ke
                //   created_at + 10 tahun supaya user lama juga tidak pernah
                //   logout. Idempoten: setelah jalan pertama kali 0 baris cocok
                //   → tanpa rows_written DO.
                try {
                    const __mig = await dbRun(`UPDATE web_sessions SET expires_at = created_at + ${WK_SESSION_MS} WHERE expires_at < created_at + ${WK_SESSION_MS}`);
                    if (__mig && __mig.changes) console.log(__WK_TAG, 'Migrasi sesi permanen:', __mig.changes, 'sesi dimajukan ke 10 tahun.');
                } catch (eMig) { __warnKuota(eMig, 'migrasi sesi permanen'); }
                console.log(__WK_TAG, 'Tabel web_users / web_sessions / web_orders siap.');
            }
        })().catch(e => {
            if (__kuotaHabis(e)) {
                try { globalThis.__WK_DB_DOWN = true; } catch (eG) {}
                console.warn(__WK_TAG, 'Init web gagal karena kuota DO — MODE DARURAT: jalur baca pakai snapshot/seed.');
                return; // jangan reset __initPromise (hindari retry per request)
            }
            __initPromise = null; throw e;
        });
        return __initPromise;
    }

    // ======================================================
    // PASSWORD (PBKDF2-SHA256, 100.000 iterasi)
    // ======================================================
    const PBKDF2_ITER = 100000;
    function hexToBuf(hex) { const a = new Uint8Array(hex.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(hex.substr(i * 2, 2), 16); return a; }
    function bufToHex(buf) { return Array.from(new Uint8Array(buf)).map(b => ('0' + b.toString(16)).slice(-2)).join(''); }
    async function pbkdf2(password, saltHex) {
        const subtle = (globalThis.crypto && globalThis.crypto.subtle) ? globalThis.crypto.subtle : null;
        if (!subtle) {
            // fallback Node crypto (panel mode lama)
            const nc = crypto;
            return nc.pbkdf2Sync(String(password), Buffer.from(saltHex, 'hex'), PBKDF2_ITER, 32, 'sha256').toString('hex');
        }
        const key = await subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
        const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexToBuf(saltHex), iterations: PBKDF2_ITER }, key, 256);
        return bufToHex(bits);
    }
    async function hashPassword(password) {
        const salt = randomHex(16);
        const hash = await pbkdf2(password, salt);
        return { hash, salt };
    }
    async function verifyPassword(password, saltHex, expectedHash) {
        try { const h = await pbkdf2(password, saltHex); return h.length === expectedHash.length && h === expectedHash; }
        catch (e) { return false; }
    }

    // ======================================================
    // SESI LOGIN
    // ======================================================
    async function createSession(userId) {
        const token = randomHex(32);
        const now = Date.now();
        await dbRun(`INSERT INTO web_sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`, [token, userId, now, now + WK_SESSION_MS]);
        return token;
    }
    // 🟩 REQ-OWNER (2026-12-11 rev.4): TIDAK ADA SESI BERAKHIR — token valid
    //   selama barisnya masih ada di DB (user tetep login). Dulu: kedaluwarsa
    //   → token DIHAPUS + user ditolak. Kini: sisa masa < 30 hari otomatis
    //   dimajukan ke +10 tahun (fire-and-forget, hemat rows_written DO).
    //   Sesi lama 30-hari & yang sempat kedaluwarsa dimajukan massal saat
    //   init (migrasi di ensureInit). Logout manual tetap menghapus token.
    const WK_SESSION_RENEW_MS = 30 * 24 * 60 * 60 * 1000;   // perpanjang bila sisa < 30 hari
    async function getUserByToken(token) {
        if (!token) return null;
        const row = await dbGet(`SELECT s.token, s.expires_at, u.id, u.phone, u.name, u.saldo, u.is_blocked, u.created_at
            FROM web_sessions s JOIN web_users u ON u.id = s.user_id WHERE s.token = ?`, [String(token)]);
        if (!row) return null;
        // perpanjang otomatis: sisa < 30 hari (termasuk sesi lama) → +10 tahun
        if (!row.expires_at || row.expires_at < Date.now() + WK_SESSION_RENEW_MS) {
            try { await dbRun(`UPDATE web_sessions SET expires_at = ? WHERE token = ?`, [Date.now() + WK_SESSION_MS, String(token)]); } catch (eR) {}
        }
        if (row.is_blocked) return { blocked: true };
        return row;
    }
    function bearerToken(request) {
        try {
            const h = request.headers.get('authorization') || '';
            const m = h.match(/^Bearer\s+(.+)$/i);
            return m ? m[1].trim() : '';
        } catch (e) { return ''; }
    }

    // ======================================================
    // CONFIG & HARGA (parity dengan logika markup/promo bot)
    // ======================================================
    let __cfgCache = { at: 0, data: null };
    async function getWebConfig(force) {
        const now = Date.now();
        if (!force && __cfgCache.data && (now - __cfgCache.at) < WK_CACHE_MS) return __cfgCache.data;
        // 🟩 REVISI 1.2: key 'nama_store' = override nama toko via /namatoko (admin
        //   Telegram) tanpa deploy ulang — fallback ke NAMA_STORE dari seting.json.
        let rows = null;
        try { rows = await dbAll(`SELECT key, value FROM bot_settings WHERE key IN ('webkuota_on','webkuota_topup_min','webkuota_topup_max','topup_expired','global_promo','nama_store','webkuota_tema')`); }
        catch (eCfg) {
            // 🟩 v9.66 MODE DARURAT: DB tak terjangkau (kuota habis) → snapshot > seed.
            if (!__dbDown(eCfg)) throw eCfg;
            const snap = __muatSnapshot();
            if (snap && snap.cfg) {
                const dataS = Object.assign({}, snap.cfg, { versi: __versiLive() });
                __cfgCache = { at: now, data: dataS };
                return dataS;
            }
            const seed = __bacaSeedFallback();
            const kvS = {};
            if (seed && seed.tables && seed.tables['ppob_bot_settings']) seed.tables['ppob_bot_settings'].forEach(r => { kvS[r.key] = r.value; });
            const data2 = __configDariKv(kvS);
            __cfgCache = { at: now, data: data2 };
            console.warn(__WK_TAG, 'getWebConfig MODE DARURAT dari seed deploy (katalog/config snapshot repo).');
            return data2;
        }
        const kv = {};
        rows.forEach(r => { kv[r.key] = r.value; });
        const data = __configDariKv(kv);
        __cfgCache = { at: now, data };
        return data;
    }
    function promoPotongan(harga, promo) {
        if (!promo || !promo.enabled || !promo.value || promo.value <= 0) return 0;
        let pot = promo.type === 'persen' ? Math.floor(harga * (promo.value / 100)) : promo.value;
        if (pot > harga) pot = harga;
        return Math.max(0, pot);
    }
    let __markupCache = { at: 0, rows: null };
    async function getMarkupRows(force) {
        const now = Date.now();
        if (!force && __markupCache.rows && (now - __markupCache.at) < WK_CACHE_MS) return __markupCache.rows;
        try {
            const rows = await dbAll(`SELECT * FROM markup_settings`);
            __markupCache = { at: now, rows };
            return rows;
        } catch (eMk) {
            // 🟩 v9.66 MODE DARURAT: markup dari snapshot / seed deploy.
            if (!__dbDown(eMk)) throw eMk;
            const snap = __muatSnapshot();
            if (snap && snap.markupRows && snap.markupRows.length) { __markupCache = { at: now, rows: snap.markupRows }; return snap.markupRows; }
            const seed = __bacaSeedFallback();
            let rows2 = (seed && seed.tables && seed.tables['ppob_markup_settings']) || [];
            if (!rows2.length) rows2 = [{ target: 'global', nominal: 0, persen: 0 }];
            __markupCache = { at: now, rows: rows2 };
            return rows2;
        }
    }
    // Rumus sama dengan hitungHarga() di modules/ppob.js (tanpa reseller —
    // web user bukan reseller bot): markup global → markup kategori (menimpa) → promo global.
    async function hitungHargaWeb(hargaModal, kategori) {
        const rows = await getMarkupRows();
        const globalSet = rows.find(r => r.target === 'global');
        const katSet = rows.find(r => r.target === kategori);
        let markupNominal = (globalSet && globalSet.nominal) || 0;
        let markupPersen = (globalSet && globalSet.persen) || 0;
        if (katSet) { markupNominal = katSet.nominal; markupPersen = katSet.persen; }
        const hargaDasar = Math.max(0, Math.round(hargaModal + markupNominal + Math.ceil(hargaModal * (markupPersen / 100))));
        const cfg = await getWebConfig();
        const potongan = promoPotongan(hargaDasar, cfg.promo);
        const final = Math.max(0, hargaDasar - potongan);
        return { dasar: hargaDasar, final, potongan, pakaiPromo: potongan > 0 };
    }

    // ======================================================
    // VALIDASI NOMOR TUJUAN (aturan sama dengan bot, teks polos)
    // ======================================================
    function validateDestination(input, kategori, operatorName, productName) {
        const rawInput = String(input || '').trim();
        const opName = (operatorName || '').toUpperCase();
        const prodName = (productName || '').toUpperCase();
        const digitsOnly = rawInput.replace(/\D/g, '');

        if (kategori === 'pln') {
            if (!digitsOnly) return { valid: false, message: 'Nomor meter PLN kosong.' };
            if (digitsOnly.length < 11 || digitsOnly.length > 12) return { valid: false, message: 'Nomor meter PLN tidak valid (harus 11-12 digit).' };
            if (/[a-zA-Z]/.test(rawInput)) return { valid: false, message: 'Nomor meter PLN tidak boleh mengandung huruf.' };
            return { valid: true, cleanValue: digitsOnly };
        }
        if (kategori === 'game') {
            if (prodName.includes('MOBILE LEGEND') || prodName.includes('MLBB') || opName.includes('MOBILE LEGEND') || opName.includes('MLBB')) {
                const digitGroups = rawInput.match(/\d+/g);
                if (!digitGroups || digitGroups.length === 0) return { valid: false, message: 'ID Mobile Legends tidak valid.' };
                if (digitGroups.length >= 2) {
                    const idPart = digitGroups[0];
                    const serverPart = digitGroups[1];
                    if (idPart.length < 6 || idPart.length > 15) return { valid: false, message: 'ID Mobile Legends tidak valid.' };
                    if (serverPart.length < 3 || serverPart.length > 5) return { valid: false, message: 'Server ID tidak valid (contoh: 1234).' };
                    return { valid: true, cleanValue: idPart + serverPart };
                }
                const allDigits = digitGroups[0];
                if (allDigits.length < 9 || allDigits.length > 20) return { valid: false, message: 'ID Mobile Legends tidak valid. Contoh: 123456789 (1234).' };
                return { valid: true, cleanValue: allDigits };
            }
            if (prodName.includes('FREE FIRE') || opName.includes('FREE FIRE')) {
                if (digitsOnly.length < 8 || digitsOnly.length > 15) return { valid: false, message: 'ID Free Fire tidak valid.' };
                return { valid: true, cleanValue: digitsOnly };
            }
            if (prodName.includes('PUBG') || opName.includes('PUBG')) {
                if (digitsOnly.length < 9 || digitsOnly.length > 15) return { valid: false, message: 'ID PUBG Mobile tidak valid.' };
                return { valid: true, cleanValue: digitsOnly };
            }
            if (digitsOnly.length < 6 || digitsOnly.length > 15) return { valid: false, message: 'ID Game tidak valid.' };
            return { valid: true, cleanValue: digitsOnly };
        }
        if (kategori === 'pulsa' || kategori === 'kuota' || kategori === 'masaaktif' || kategori === 'ewallet') {
            if (!digitsOnly) return { valid: false, message: 'Nomor HP kosong.' };
            if (!digitsOnly.startsWith('08')) {
                if (digitsOnly.startsWith('62')) return { valid: false, message: 'Format nomor salah. Gunakan format 08xxxxxxxxxx.' };
                return { valid: false, message: 'Nomor HP tidak valid. Harus diawali 08.' };
            }
            if (digitsOnly.length < 10 || digitsOnly.length > 13) return { valid: false, message: 'Nomor HP tidak valid. Panjang harus 10-13 digit.' };
            return { valid: true, cleanValue: digitsOnly };
        }
        if (rawInput.length < 6) return { valid: false, message: 'Input terlalu pendek.' };
        return { valid: true, cleanValue: rawInput };
    }
    // Label input tujuan per kategori (dipakai UI web)
    function destFieldInfo(kategori, opName, prodName) {
        const op = (opName || '').toUpperCase();
        const prod = (prodName || '').toUpperCase();
        if (kategori === 'pln') return { label: 'Nomor Meter PLN', example: '12345678901', hint: '11 atau 12 digit sesuai meter' };
        if (kategori === 'game') {
            if (prod.includes('MOBILE LEGEND') || prod.includes('MLBB') || op.includes('MOBILE LEGEND') || op.includes('MLBB')) return { label: 'User ID + Server (Zone ID)', example: '123456789 (1234)', hint: 'ID (Spasi) Server, contoh 123456789 (1234)' };
            if (prod.includes('FREE FIRE') || op.includes('FREE FIRE')) return { label: 'ID Free Fire', example: '123456789', hint: 'ID game saja' };
            return { label: 'ID Game', example: '123456789', hint: 'Masukkan ID game kamu' };
        }
        if (kategori === 'ewallet') return { label: 'Nomor E-Wallet', example: '081234567890', hint: 'Nomor HP terdaftar e-wallet' };
        return { label: 'Nomor HP Tujuan', example: '081234567890', hint: 'Format 08xxxxxxxxxx' };
    }

    // ======================================================
    // KATALOG PRODUK (dari DB PPOB yang sama + harga markup/promo)
    // ======================================================
    let __catalogCache = { at: 0, data: null };
    async function getCatalog(force) {
        const now = Date.now();
        if (!force && __catalogCache.data && (now - __catalogCache.at) < WK_CACHE_MS) return __catalogCache.data;
        // 🟩 v9.59: katalog bersih — tanpa subquery tanda gangguan.
        let products;
        try {
            products = await dbAll(`SELECT p.id, p.code, p.name, p.cost, p.description, o.name AS operator_name, o.category
            FROM products p JOIN operators o ON p.operator_id = o.id
            WHERE p.is_hidden = 0
            ORDER BY o.category ASC, o.name ASC, p.cost ASC, p.id ASC`);
        } catch (eCat) {
            // 🟩 v9.66 MODE DARURAT: DB tak terjangkau (kuota habis) → snapshot > seed.
            if (!__dbDown(eCat)) throw eCat;
            const snap = __muatSnapshot();
            if (snap && Array.isArray(snap.catalog) && snap.catalog.length) { __catalogCache = { at: now, data: snap.catalog }; return snap.catalog; }
            const seed = __bacaSeedFallback();
            const tS = (seed && seed.tables) || {};
            const list2 = await __katalogDariBaris(tS['ppob_products'] || [], tS['ppob_operators'] || []);
            __catalogCache = { at: now, data: list2 };
            console.warn(__WK_TAG, 'getCatalog MODE DARURAT dari seed deploy (' + list2.reduce((n, c) => n + c.operators.reduce((m, o) => m + o.products.length, 0), 0) + ' produk).');
            return list2;
        }
        /* 🟩 REQ-OWNER (2026-12-04): produk FLAZZ BCA DIHAPUS dari web.
           Disaring di lapisan katalog (bukan sekadar di database) karena produk
           tersinkron otomatis dari operator — kalau sinkronisasi menambahkan
           FLAZZ lagi, filter ini tetap menyembunyikannya dari web. */
        const __reFlazz = /flazz/i;
        // 🟩 REQ-OWNER (2026-12-11): 40 operator game DIHAPUS dari web —
        //   disaring di lapisan katalog (bukan sekadar di database) karena
        //   produk tersinkron otomatis dari provider — kalau sinkronisasi
        //   menambahkannya lagi, filter ini tetap menyembunyikannya dari web.
        //   (pola sama dgn filter FLAZZ BCA di bawah)
        const prodsOk = products.filter(p => !__reFlazz.test(String(p.operator_name || '')) && !__reFlazz.test(String(p.name || '')) && !HAPUS_OP_HIT_WEB(p.operator_name));
        const out = {};
        for (const p of prodsOk) {
            const hInfo = await hitungHargaWeb(p.cost, p.category);
            const field = destFieldInfo(p.category, p.operator_name, p.name);
            const cat = p.category || 'lainnya';
            if (!out[cat]) out[cat] = { category: cat, label: KATEGORI_LABEL[cat] || cat, operators: {} };
            if (!out[cat].operators[p.operator_name]) out[cat].operators[p.operator_name] = { name: p.operator_name, products: [] };
            out[cat].operators[p.operator_name].products.push({
                id: p.id,
                code: p.code,
                name: p.name,
                description: p.description || '',
                price: hInfo.final,
                priceBefore: hInfo.pakaiPromo ? hInfo.dasar : null,
                promo: hInfo.pakaiPromo,
                field,
                // 🟩 v9.59: field gangguan/ggCount/ggLast/ggLastWib DIHAPUS dari katalog.
            });
        }
        const list = Object.values(out).map(c => ({ category: c.category, label: c.label, operators: Object.values(c.operators) }));
        __catalogCache = { at: now, data: list };
        return list;
    }

    // ======================================================
    // OKECONNECT H2H CLIENT (port dari modules/ppob.js — disederhanakan)
    // ======================================================
    function normalizeRefId(refId) {
        const digits = String(refId || '').replace(/\D/g, '');
        return digits || String(Date.now());
    }
    function newH2HRef() {
        return String(Date.now()) + String(Math.floor(Math.random() * 900) + 100);
    }
    function okeBuildUrl(params) {
        const base = String(OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx').replace(/\/+$/, '');
        const qs = new URLSearchParams();
        Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && String(v) !== '') qs.append(k, String(v)); });
        qs.append('memberID', OKEC_MEMBER_ID || '');
        qs.append('pin', OKEC_PIN || '');
        qs.append('password', OKEC_PASSWORD || '');
        return base + '?' + qs.toString();
    }
    // 🟩 FIX-RELAY-H2H (sama dgn modules/ppob.js): axios di Workers memakai
    //   adapter 'fetch' → request H2H toko web keluar LANGSUNG dari Cloudflare
    //   Workers → IP gonta-ganti → "IP tidak sesuai". `https` dari CTX adalah
    //   shims/https.js yang merutekan host okeconnect.com ke RELAY IP STATIS.
    //   Di panel/VPS https = https Node asli (egress = IP VPS, memang statis).
    async function okeHttpGet(url, timeoutMs) {
        return await new Promise((resolve, reject) => {
            try {
                const u = new URL(url);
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
                    res.on('end', () => resolve({ status: res.statusCode || 0, body: data }));
                });
                req.on('error', (e) => reject(e));
                req.on('timeout', () => {
                    try { req.destroy(); } catch (e2) {}
                    reject(new Error('timeout ' + (timeoutMs || 30000) + 'ms (H2H web)'));
                });
                req.end();
            } catch (e) { reject(e); }
        }).then(({ body }) => String(body || '').trim());
    }
    async function okeRequestH2H(produk, nomor, refId, maxRetries = 1) {
        if (!OKEC_MEMBER_ID || !OKEC_PIN || !OKEC_PASSWORD) return 'R1 OkeConnect belum dikonfigurasi';
        const url = okeBuildUrl({ product: produk, dest: nomor, refID: normalizeRefId(refId) });
        let retryCount = 0;
        while (retryCount <= maxRetries) {
            try { return await okeHttpGet(url, 30000); }
            catch (e) {
                retryCount++;
                console.warn(__WK_TAG, 'H2H error untuk', normalizeRefId(refId), '-', (e && e.message) || e);
                if (retryCount > maxRetries) return 'P1 Transaksi sedang diproses (timeout)';
                await sleep(3000);
            }
        }
        return 'P1 Transaksi sedang diproses';
    }
    async function okeCheckStatus(refId, produk, nomor) {
        if (!OKEC_MEMBER_ID || !OKEC_PIN || !OKEC_PASSWORD) return 'R1 OkeConnect belum dikonfigurasi';
        try {
            const url = okeBuildUrl({ product: produk, dest: nomor, refID: normalizeRefId(refId), check: 1 });
            return await okeHttpGet(url, 15000);
        } catch (e) { return 'P1 Gagal cek status'; }
    }
    // Parser respons — port setia dari OkeConnect.parseResponse (modules/ppob.js)
    function parseOkeResponse(res) {
        if (!res) return { success: false, status: 'PENDING', message: 'No response', sn: '' };
        let responseStr = String(res).trim();
        const snMatch = responseStr.match(/SN[\s:=\/]*([A-Z0-9\-]{4,})/i);
        let prefixMatch = responseStr.match(/^([SPR])(\d+)[\s\.:;,]+/i);
        let prefix = prefixMatch ? prefixMatch[1].toUpperCase() : '';
        if (!prefix) {
            const m2 = responseStr.match(/^([SPR])(\d+)(?=\D)/i);
            if (m2) prefix = m2[1].toUpperCase();
        }
        if (prefix === 'S') return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch ? snMatch[1] : '' };
        if (prefix === 'P') return { success: false, status: 'PENDING', message: responseStr.replace(/^P\d*[\s\.:;,]*/, ''), sn: '' };
        if (prefix === 'R') return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        if (snMatch && !/\b(gagal|failed|refund|ditolak|dibatalkan|error|saldo\s+kurang|saldo\s+tidak\s+cukup)\b/i.test(responseStr)) {
            return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch[1] };
        }
        const hasSuccessWord = /\b(sukses|berhasil|success|completed|complete|lunas|done|terkirim|processed|settlement|capture|paid)\b/i.test(responseStr);
        const hasFailedWord = /\b(gagal|failed|failure|ditolak|dibatalkan|refund|error)\b/i.test(responseStr);
        if (hasSuccessWord && !hasFailedWord) return { success: true, status: 'SUCCESS', message: responseStr, sn: snMatch ? snMatch[1] : '' };
        if (/\b(refund|saldo\s+dikembalikan|saldo\s+tidak\s+cukup|saldo\s+habis|saldo\s+kurang|insufficient|invalid\s+pin|pin\s+salah|password\s+salah|unauthorized|member\s+id\s+tidak\s+ditemukan|nomor\s+tujuan\s+salah|tujuan\s+tidak\s+valid|dest\s+tidak\s+valid|transaksi\s+dibatalkan)\b/i.test(responseStr)) {
            return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        }
        if (hasFailedWord && !hasSuccessWord) return { success: false, status: 'FAILED', message: responseStr.replace(/^R\d*[\s\.:;,]*/, ''), sn: '' };
        if (/\b(pending|diproses|sedang\s+diproses|dalam\s+antrian|menunggu|waiting|proses|queue)\b/i.test(responseStr)) {
            return { success: false, status: 'PENDING', message: responseStr.replace(/^P\d*[\s\.:;,]*/, ''), sn: '' };
        }
        return { success: false, status: 'PENDING', message: responseStr, sn: '' };
    }
    function cleanH2HMessage(msg) {
        if (!msg) return '';
        let cleaned = String(msg).trim();
        cleaned = cleaned.replace(/^[SPR]\d*[\s\.:;,]*/i, '');
        cleaned = cleaned.replace(/saldo\s*(?:h2h|okeconnect|oke-connect|anda|akun|member|saya|tersisa|current)?\s*[:.]?\s*rp\.?\s*[\d.,]+/gi, '');
        cleaned = cleaned.replace(/saldo\s*(?:h2h|okeconnect|oke-connect|anda|akun|member|saya|tersisa|current)?\s*[:.]?\s*\d{3,}[\d.,]*/gi, '');
        cleaned = cleaned.replace(/balance\s*[:.]?\s*[\d.,]+/gi, '');
        cleaned = cleaned.replace(/member\s*id\s*[:.]?\s*\d+/gi, '');
        cleaned = cleaned.replace(/memberid\s*[:.]?\s*\d+/gi, '');
        cleaned = cleaned.replace(/pin\s*[:.]?\s*\d{4,}/gi, '[PIN HIDDEN]');
        return cleaned.trim() || 'Transaksi diproses';
    }

    // ======================================================
    // GATEWAY QRIS (APIQris utama + Casaku opsional)
    // Port dari modules/depositppob.js
    // ======================================================
    const __PLACEHOLDER_RE = /^(MASUKAN_|PLACEHOLDER|ISI_)/i;
    // 🟩 FIX-QRIS-1: parser nominal yang TERTANAM di payload QRIS (standar EMVCo,
    //   tag "54" = Transaction Amount). Gateway dengan fitur "unique code"
    //   (Casaku useUniqueCode:true) MENAMBAH angka unik ke nominal di dalam QR,
    //   sehingga aplikasi pembayaran (DANA/GoPay/dll) meminta nominal BERBEDA
    //   dari total yang ditampilkan web/bot (contoh: tampil Rp10.440, DANA
    //   menagih Rp10.627). Dengan membaca tag 54, total yang ditampilkan =
    //   nominal yang BENAR-BENAR ditagihkan saat scan. Fungsi ini hanya MEMBACA;
    //   perilaku pembayaran gateway tidak diubah sama sekali.
    function qrisEmbeddedAmount(qrString) {
        try {
            const s = String(qrString || '').trim();
            // Payload EMVCo mengandung CRC hex (tag 63, bisa ada huruf A-F)
            // → jangan filter "numerik semua"; validasi cukup lewat TLV walk.
            if (!s || s.length < 20) return null;
            let i = 0;
            while (i + 4 <= s.length) {
                const tag = s.slice(i, i + 2);
                const len = parseInt(s.slice(i + 2, i + 4), 10);
                if (!/^[0-9]{2}$/.test(tag) || isNaN(len) || len < 0 || i + 4 + len > s.length) return null;
                const val = s.slice(i + 4, i + 4 + len);
                if (tag === '54') {
                    const n = parseFloat(val);
                    return (isNaN(n) || n <= 0) ? null : Math.round(n);
                }
                i += 4 + len;
            }
            return null;
        } catch (e) { return null; }
    }
    function payGateway() {
        try {
            const ck = String(CASAKU_LICENSE_KEY || '').trim();
            const cq = String(CASAKU_QRIS_ID || '').trim();
            if (ck && cq && !__PLACEHOLDER_RE.test(ck) && !__PLACEHOLDER_RE.test(cq)) return 'casaku';
        } catch (e) {}
        try { if (String(APIQRIS_API_KEY || '').trim()) return 'apiqris'; } catch (e) {}
        return null;
    }
    const APIQRIS_HOST = 'app.apiqris.com';
    const APIQRIS_BASE_PATH = '/v1';
    async function apiqrisRequest(apiPath, payload = null, method = 'POST') {
        const apiKey = String(APIQRIS_API_KEY || '').trim();
        if (!apiKey) throw new Error('API Key APIQris belum diatur');
        const headers = {
            'Accept': 'application/json',
            'Authorization': 'Bearer ' + apiKey,
            'x-api-key': apiKey,
            'User-Agent': 'WebKuota/1.0 (apiqris)',
        };
        let data = null;
        if (payload && method === 'POST') { headers['Content-Type'] = 'application/json'; data = JSON.stringify(payload); }
        const res = await axios({
            method: method.toLowerCase(),
            url: 'https://' + APIQRIS_HOST + APIQRIS_BASE_PATH + apiPath,
            data,
            headers,
            timeout: 25000,
        });
        const parsed = (res && res.data) || {};
        if (res && res.status && res.status >= 400) {
            const msg = (parsed && (parsed.message || (parsed.error && (parsed.error.message || parsed.error)))) || ('HTTP ' + res.status);
            const err = new Error(msg); err.data = parsed; err.statusCode = res.status;
            throw err;
        }
        return parsed;
    }
    function detectPaymentStatusApiqris(res) {
        let s = '';
        if (res && typeof res.status === 'string') s = res.status.toLowerCase();
        else if (res && res.data && typeof res.data.status === 'string') s = res.data.status.toLowerCase();
        if (s === 'paid' || s === 'succeeded' || s === 'success' || s === 'settlement' || s === 'settled' || s === 'completed' || s === 'lunas' || s === 'true') return 'paid';
        if (s === 'expired' || s.includes('cancel') || s.includes('expire') || s === 'failed' || s === 'void' || s === 'refunded') return 'expired';
        return 'pending';
    }
    async function generateApiqrisQris(amount, orderId) {
        const res = await apiqrisRequest('/invoices', { amount: Math.round(Number(amount) || 0), order_id: String(orderId) });
        const d = (res && res.data && typeof res.data === 'object') ? res.data : (res || {});
        if (!d || !d.id || d.status === 'failed') throw new Error((res && (res.message || res.error)) || 'Respons APIQris tidak lengkap');
        const __tA = Number(d.total_amount);
        return { trxId: String(d.id), qrString: String(d.qris_content || ''), qrImage: String(d.qr_image_url || ''), total: (__tA > 0 ? __tA : Number(amount)), actual: qrisEmbeddedAmount(String(d.qris_content || '')) || (__tA > 0 ? __tA : null) };
    }
    async function checkApiqrisPaymentStatus(trxId) {
        try {
            if (!trxId) return 'pending';
            const res = await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)), null, 'GET');
            return detectPaymentStatusApiqris(res);
        } catch (err) { return 'pending'; }
    }
    async function cancelApiqrisPayment(trxId) {
        try { if (!trxId) return null; return await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)) + '/cancel', null, 'POST'); } catch (e) { return null; }
    }
    function casakuRequest(endpoint, payload) {
        return new Promise((resolve, reject) => {
            const data = JSON.stringify(payload);
            const options = { hostname: 'api.casaku.id', path: endpoint, method: 'POST', headers: { 'Content-Type': 'application/json', 'x-license-key': CASAKU_LICENSE_KEY, 'Content-Length': Buffer.byteLength(data) } };
            const req = https.request(options, (res) => { let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('Invalid JSON from Casaku')); } }); });
            req.on('error', reject);
            req.setTimeout(15000, () => { req.destroy(); reject(new Error('Casaku Timeout')); });
            req.write(data); req.end();
        });
    }
    function detectPaymentStatusCasaku(res) {
        const status = String((res && res.data && res.data.status) || (res && res.data && res.data.data && res.data.data.status) || (res && res.data && res.data.message) || (res && res.message) || '').toLowerCase();
        if (status.includes('paid') || status.includes('success') || status.includes('lunas') || status.includes('settlement') || status.includes('capture')) return 'paid';
        if (status.includes('expired') || status.includes('cancel') || status.includes('failed')) return 'expired';
        return 'pending';
    }
    async function generateCasakuQris(amount) {
        const res = await casakuRequest('/api/generate/qris', { id: CASAKU_QRIS_ID, amount: amount, useUniqueCode: true, packageIds: ['id.qiospay.android'], expiredInMinutes: 15, prefix: 'DOR' });
        if (!res || res.status !== 200 || !res.data || !res.data.qr_string) throw new Error('Response Casaku invalid');
        const d = res.data;
        const __qrS = String(d.qr_string || d.qris || d.qr || '');
        // 🟩 FIX-QRIS-1: baca nominal asli di dalam QR (termasuk kode unik Casaku)
        return { trxId: String(d.transactionId || d.trx_id || d.id || ''), qrString: __qrS, qrImage: '', actual: qrisEmbeddedAmount(__qrS) };
    }
    async function checkCasakuPaymentStatus(trxId) {
        try {
            if (!trxId) return 'pending';
            const res = await casakuRequest('/api/generate/check-status', { transactionId: trxId });
            return detectPaymentStatusCasaku(res);
        } catch (err) { return 'pending'; }
    }
    async function cancelCasakuPayment(trxId) {
        try { if (!trxId) return null; return await casakuRequest('/api/generate/cancel-status', { transactionId: trxId }); } catch (e) { return null; }
    }
    function gwGenerate(amount, orderRef) {
        const g = payGateway();
        // 🟩 FIX-QRIS-1: `amount` di hasil = nominal yang tertanam di QR
        //   (ground truth yang ditagihkan aplikasi pembayaran saat scan).
        if (g === 'casaku') return generateCasakuQris(amount).then(r => ({ gateway: 'casaku', trxId: r.trxId, qrString: r.qrString, qrImage: r.qrImage, amount: r.actual || null }));
        if (g === 'apiqris') return generateApiqrisQris(amount, orderRef).then(r => ({ gateway: 'apiqris', trxId: r.trxId, qrString: r.qrString, qrImage: r.qrImage, amount: r.actual || null }));
        return Promise.reject(new Error('Gateway QRIS belum dikonfigurasi (isi APIQris/Casaku)'));
    }
    function gwCheck(trxId, gateway) { return (gateway === 'casaku') ? checkCasakuPaymentStatus(trxId) : checkApiqrisPaymentStatus(trxId); }
    function gwCancel(trxId, gateway) { return (gateway === 'casaku') ? cancelCasakuPayment(trxId) : cancelApiqrisPayment(trxId); }

    // ⚙️ HOOK INTERNAL (dipakai untuk pengujian; perilaku default = implement asli)
    const __impl = {
        okeRequestH2H, okeCheckStatus,
        gwGenerate, gwCheck, gwCancel,
        qrisEmbeddedAmount,
    };

    // ======================================================
    // NOTIFIKASI ADMIN (via bot Telegram PPOB)
    // ======================================================
    async function notifyAdmin(text) {
        if (!bot || !bot.telegram || !Array.isArray(adminIds)) return;
        for (const adminId of adminIds) {
            try { await bot.telegram.sendMessage(adminId, text, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } }).catch(() => {}); }
            catch (e) { /* diam — notif tidak boleh mengganggu transaksi */ }
        }
    }

    // ======================================================
    // 🟩 REQ-OWNER (2026-12-04 v9.54): NOTIP WEB → CHANNEL TELEGRAM
    //   Setiap PEMBELIAN WEB BERHASIL diposting OTOMATIS ke channel
    //   TOKO PULSA (@TokoPulsaa) — social proof + ajakan belanja di web.
    //   • Target  : bot_settings key 'notip_web_channel' (default
    //     '@TokoPulsaa'; isi 'off' utk mematikan).
    //   • Kirim   : bot PPOB dulu (CTX.bot — terbukti ADMIN channel, uji
    //     sendMessage 2026-12-04 ok), fallback REST token utama → buyer →
    //     ppob (TG_COUNT_TOKENS) bila PPOB gagal.
    //   • PRIVASI : nomor tujuan di-mask (0812***789), SN/TOKEN sengaja
    //     TIDAK diposting (channel publik — voucher bisa dicuri orang),
    //     data pembeli lain (nama/user/saldo) tidak dikirim.
    //   • Gagal kirim TIDAK PERNAH mengganggu transaksi (try/catch total).
    // ======================================================
    function wibNowStr() {
        const t = new Date(Date.now() + 7 * 3600e3);
        const p2 = (n) => String(n).padStart(2, '0');
        return p2(t.getUTCDate()) + '/' + p2(t.getUTCMonth() + 1) + '/' + t.getUTCFullYear() + ' ' + p2(t.getUTCHours()) + ':' + p2(t.getUTCMinutes()) + ' WIB';
    }

    // ======================================================
    // 🟩 v9.67 LOG "WEB DIBUKA" (REQ-OWNER 2026-12-06)
    //   Setiap halaman toko dibuka → 1 baris di tabel web_kunjungan
    //   (waktu WIB + IP + perangkat + halaman).
    //   🟩 v9.72 (REQ-OWNER 2026-12-06): NOTIP TELEGRAM "🌐 WEB DIBUKA"
    //     DIMATIKAN — admin tidak lagi menerima notip per-kunjungan.
    //     Pencatatan DB tetap jalan; riwayat tetap bisa dibuka admin via
    //     handler adm:kunjunganweb (Panel Admin).
    //   • Anti-spam  : IP yang membuka halaman SAMA dalam < 60 dtk tidak
    //     dicatat ulang (refresh beruntun tidak membanjiri DB).
    //   • Hemat-kuota: penulisan dibungkus __warnKuota — saat kuota tulis
    //     DO habis, kunjungan DILEWATI diam-diam dan halaman TETAP
    //     terbuka normal (pola v9.65/v9.66).
    //   • Ringan     : tabel dipangkas otomatis, sisakan 200 baris terbaru
    //     (pangkas di-gate tiap 25 insert agar hemat kuota tulis).
    //   • Cepat      : hanya INSERT yang di-await (±1 ms) — buka halaman
    //     TIDAK terasa lambat.
    // ======================================================
    const WK_KUNJUNGAN_MAX_ROWS = 200;
    const WK_KUNJUNGAN_DEDUPE_MS = 60 * 1000;
    const __kunjunganLastByIp = new Map();

    function __perangkatDariUa(ua) {
        const s = String(ua || '').toLowerCase();
        if (!s) return 'Tidak diketahui';
        if (/whatsapp|telegrambot|telegram|facebookexternalhit|twitterbot|discordbot|googlebot|bingbot|slurp|preview/.test(s)) return 'Preview Link';
        if (/uptimerobot|pingdom|betteruptime|hetrix|statuscake|monitor/.test(s)) return 'Monitor/Bot';
        if (/curl|wget|python-requests|httpclient|axios|postman|go-http/.test(s)) return 'Bot/Script';
        if (/headlesschrome|lighthouse|pagespeed/.test(s)) return 'Bot/Script';
        const os = /android/.test(s) ? 'Android'
            : /iphone|ipad|ipod/.test(s) ? 'iPhone/iPad'
            : /windows/.test(s) ? 'Windows PC'
            : /mac os|macintosh/.test(s) ? 'Mac'
            : /linux/.test(s) ? 'Linux PC' : '';
        const br = /edg\//.test(s) ? 'Edge'
            : /opr\/|opera/.test(s) ? 'Opera'
            : /chrome\//.test(s) ? 'Chrome'
            : /firefox\//.test(s) ? 'Firefox'
            : /safari/.test(s) ? 'Safari' : '';
        return ([os, br].filter(Boolean).join(' • ')) || 'Browser';
    }

    async function catatKunjungan(request, halaman) {
        // MODE DARURAT (DB tak bisa dibuka — kuota DO habis): lewati diam-diam.
        if (!wkdb) return;
        const ip = getClientIp(request);
        const now = Date.now();
        // Anti-spam: IP + halaman yang sama dalam 60 dtk tidak dicatat ulang.
        const kKey = ip + '|' + halaman;
        const kLast = __kunjunganLastByIp.get(kKey) || 0;
        if (now - kLast < WK_KUNJUNGAN_DEDUPE_MS) return;
        __kunjunganLastByIp.set(kKey, now);
        if (__kunjunganLastByIp.size > 2000) {
            for (const [k, t] of __kunjunganLastByIp) { if (now - t >= WK_KUNJUNGAN_DEDUPE_MS) __kunjunganLastByIp.delete(k); }
        }
        const waktu = wibNowStr();
        const perangkat = __perangkatDariUa(request.headers && request.headers.get('user-agent'));
        // 1) CATAT KE DB (di-await — cepat; inilah "add db" yang diminta owner)
        try {
            const r = await dbRun(`INSERT INTO web_kunjungan (ts, waktu, ip, perangkat, halaman) VALUES (?, ?, ?, ?, ?)`,
                [now, waktu, ip, perangkat, halaman]);
            // Pangkas otomatis — sisakan 200 baris terbaru (tiap 25 insert saja).
            try {
                const lastID = (r && r.lastID) || 0;
                if (lastID > WK_KUNJUNGAN_MAX_ROWS && lastID % 25 === 0) {
                    await dbRun(`DELETE FROM web_kunjungan WHERE id <= ?`, [lastID - WK_KUNJUNGAN_MAX_ROWS]);
                }
            } catch (eCap) { __warnKuota(eCap, 'pangkas web_kunjungan'); }
        } catch (eIns) { __warnKuota(eIns, 'catat kunjungan'); return; }
        // 2) NOTIP TELEGRAM "🌐 WEB DIBUKA" DIMATIKAN (v9.72 — REQ-OWNER
        //    2026-12-06): owner minta notip per-kunjungan TIDAK dikirim lagi
        //    ("jangan kirimkan notif WEB DIBUKA"). Pencatatan ke DB tetap
        //    berjalan — riwayat kunjungan tetap bisa dibuka admin lewat
        //    handler adm:kunjunganweb (Panel Admin).
        const __NOTIP_KUNJUNGAN_DIPATIKAN_v972 = true;
        if (!__NOTIP_KUNJUNGAN_DIPATIKAN_v972) {
            Promise.resolve().then(async () => {
                const kb = { inline_keyboard: [[{ text: '📜 Riwayat Kunjungan Web', callback_data: 'adm:kunjunganweb' }]] };
                for (const adminId of (Array.isArray(adminIds) ? adminIds : [])) {
                    try {
                        await bot.telegram.sendMessage(adminId,
                            '🌐 <b>WEB DIBUKA</b>\n' +
                            '🕒 <b>' + escapeHtml(waktu) + '</b>\n' +
                            '📍 IP: <code>' + escapeHtml(ip) + '</code>\n' +
                            '📱 Perangkat: ' + escapeHtml(perangkat) + '\n' +
                            '🔗 Halaman: <code>' + escapeHtml(halaman) + '</code>',
                            { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kb });
                    } catch (eN) {}
                }
            }).catch((eNotif) => { console.warn(__WK_TAG, 'notip kunjungan gagal:', (eNotif && eNotif.message) || eNotif); });
        }
    }

    async function tgNotipChannelTarget() {
        let target = '';
        try { const r = await dbGet(`SELECT value FROM bot_settings WHERE key = 'notip_web_channel'`); if (r && r.value) target = String(r.value).trim(); } catch (e) {}
        if (!target) target = '@' + TG_CHANNEL.username;
        if (/^(off|mati|disable|disabled|0)$/i.test(target)) return '';
        return target;
    }
    async function tgNotipChannelSend(text, kb) {
        try {
            const target = await tgNotipChannelTarget();
            if (!target) return { ok: false, skipped: 'off' };
            const extra = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
            if (kb) extra.reply_markup = kb;
            // 1) bot PPOB (terbukti admin channel @TokoPulsaa)
            try {
                if (bot && bot.telegram) { await bot.telegram.sendMessage(target, text, extra); return { ok: true, via: 'ppob' }; }
            } catch (ePp) {}
            // 2) fallback REST: token utama → buyer → ppob
            // 🌈 [RAINBOW v1] jalur fetch RAW ini LEWAT patch prototype Telegraf →
            //    warnai tombol manual dgn pola pelangi (sama dgn modules/rainbow.js)
            try { require('./modules/rainbow').__rainbowKeyboard(kb); } catch (eRbKb) {}
            for (let i = 0; i < TG_COUNT_TOKENS.length; i++) {
                try {
                    const res = await fetch('https://api.telegram.org/bot' + TG_COUNT_TOKENS[i] + '/sendMessage', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ chat_id: target, text: text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kb || undefined }),
                    });
                    const j = await res.json();
                    if (j && j.ok) return { ok: true, via: 'token#' + i };
                } catch (eTk) {}
            }
            return { ok: false };
        } catch (e) {
            console.error(__WK_TAG, 'notip channel gagal:', (e && e.message) || e);
            return { ok: false };
        }
    }

    // ======================================================
    // ORDER: PEMBELIAN PRODUK & TOPUP SALDO
    // ======================================================
    function publicOrder(o, userPhone) {
        // 🟩 QRIS-WEB-PPOB: gambar QR dilayani server lewat /api/qris-image/<id>.png —
        //   dirender dengan halaman payment berlogo (modules/qrisimg.js), tampilan
        //   SAMA dengan topup QRIS bot PPOB. Frontend menambah ?token=... ke URL
        //   ini (auth via query karena <img> tidak bisa mengirim header).
        const qrImageUrl = o.qris_string ? ('api/qris-image/' + o.id + '.png') : '';
        return {
            id: o.id,
            ref: 'WK-' + String(o.id).padStart(6, '0'),
            type: o.type,
            product_name: o.type === 'topup' ? ('Top Up Saldo ' + formatRupiah(o.harga)) : o.product_name,
            kategori: o.kategori,
            operator_name: o.operator_name,
            destination: o.destination,
            harga: o.harga,
            fee: o.fee,
            total: o.total,
            pay_with: o.pay_with,
            status: o.status,
            sn: o.sn || '',
            message: o.message || '',
            saldo_refunded: !!o.saldo_refunded,
            expires_at: o.expires_at,
            created_at: o.created_at,
            updated_at: o.updated_at,
            qris_string: o.qris_string || '',
            qris_image: qrImageUrl,
        };
    }
    async function getOrderId(orderId) {
        return dbGet(`SELECT * FROM web_orders WHERE id = ?`, [orderId]);
    }
    async function updateOrder(orderId, fields) {
        const sets = [];
        const params = [];
        for (const [k, v] of Object.entries(fields)) { sets.push(k + ' = ?'); params.push(v === undefined ? null : v); }
        sets.push(`updated_at = ?`); params.push(nowIso());
        params.push(orderId);
        await dbRun(`UPDATE web_orders SET ${sets.join(', ')} WHERE id = ?`, params);
    }
    // Mirror pesanan pembelian ke tabel `transactions` milik bot supaya
    // Laporan Keuntungan & List Transaksi di panel bot mencakup penjualan web.
    // user_id negatif (-(1e9 + webUserId)) → tidak mungkin bentrok ID Telegram.
    async function mirrorToBotTransactions(o, status, sn, message) {
        try {
            const botUserId = -(1000000000 + o.user_id);
            const untung = Math.max(0, (o.harga || 0) - (o.harga_modal || 0));
            const exists = await dbGet(`SELECT ref_id FROM transactions WHERE ref_id = ?`, ['WK' + o.id]);
            if (exists) {
                await dbRun(`UPDATE transactions SET status = ?, sn = ?, message = ?, untung = ?, updated_at = CURRENT_TIMESTAMP WHERE ref_id = ?`,
                    [status, sn || '', String(message || '').slice(0, 400), status === 'SUCCESS' ? untung : 0, 'WK' + o.id]);
            } else {
                await dbRun(`INSERT INTO transactions (ref_id, user_id, produk, nomor, harga_modal, harga_jual, untung, status, sn, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    ['WK' + o.id, botUserId, o.product_name || (o.type === 'topup' ? 'Top Up Saldo Web' : ''), o.destination || '', o.harga_modal || 0, o.harga || 0, status === 'SUCCESS' ? untung : 0, status, sn || '', String(message || 'Transaksi web webkuota').slice(0, 400)]);
            }
        } catch (e) { console.warn(__WK_TAG, 'mirror transactions gagal:', (e && e.message) || e); }
    }
    async function creditSaldo(userId, amount) {
        await dbRun(`UPDATE web_users SET saldo = saldo + ? WHERE id = ?`, [amount, userId]);
    }

    // --- Buat pesanan pembelian produk ---
    async function createPurchaseOrder(user, productId, destination, payWith) {
        const prod = await dbGet(`SELECT p.*, o.name AS op_name, o.category FROM products p JOIN operators o ON p.operator_id = o.id WHERE p.id = ?`, [productId]);
        if (!prod || prod.is_hidden) return { error: 'Produk tidak ditemukan / tidak tersedia.' };
        const cfg = await getWebConfig();
        const gw = payGateway();
        if (payWith === 'qris' && !gw) return { error: 'Pembayaran QRIS belum tersedia. Silakan top up saldo lalu bayar dengan saldo.' };
        const v = validateDestination(destination, prod.category, prod.op_name, prod.name);
        if (!v.valid) return { error: v.message };
        const hInfo = await hitungHargaWeb(prod.cost, prod.category);
        const harga = hInfo.final;
        const pay = (payWith === 'saldo') ? 'saldo' : 'qris';

        // Bayar pakai saldo → potong saldo dulu (atomik: hanya bila saldo cukup)
        if (pay === 'saldo') {
            const res = await dbRun(`UPDATE web_users SET saldo = saldo - ? WHERE id = ? AND saldo >= ?`, [harga, user.id, harga]);
            if (!res || !res.changes) return { error: 'Saldo tidak cukup. Silakan top up saldo terlebih dahulu.' };
            const r = await dbRun(`INSERT INTO web_orders (user_id, type, product_id, product_code, product_name, kategori, operator_name, destination, harga_modal, harga, fee, total, pay_with, status, ref_id, message)
                VALUES (?, 'purchase', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'saldo', 'PAID_UNPROCESSED', ?, 'Dibayar dengan saldo web')`,
                [user.id, prod.id, prod.code, prod.name, prod.category, prod.op_name, v.cleanValue, prod.cost, harga, harga, newH2HRef()]);
            const order = await getOrderId(r.lastID);
            await notifyAdmin(`🛒 <b>PEMBELIAN BARU (WEB — SALDO)</b>\n\n👤 User: <code>${maskPhone(user.phone)}</code>\n📦 Produk: ${escapeHtml(prod.name)}\n🎯 Tujuan: <code>${escapeHtml(v.cleanValue)}</code>\n💵 Harga: ${formatRupiah(harga)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n🚀 Status: segera diproses`);
            return { order };
        }

        // Bayar QRIS → buat invoice gateway (nominal = harga jual, invoice unik per pesanan)
        const orderRef = 'WK' + Date.now() + Math.floor(Math.random() * 1000);
        let inv;
        try { inv = await __impl.gwGenerate(harga, orderRef); }
        catch (e) { return { error: 'Gagal membuat pembayaran QRIS: ' + ((e && e.message) || e) }; }
        if (!inv || !inv.trxId || !inv.qrString) return { error: 'QRIS tidak valid dari gateway, coba lagi.' };
        // 🟩 FIX-QRIS-1: total yang DITAMPILKAN = nominal yang tertanam di QR
        //   (termasuk kode unik gateway). Jadi aplikasi pembayaran menagih PERSIS
        //   sebesar "Total Bayar" di halaman — tidak ada selisih kejutan.
        const __total = (inv.amount && inv.amount > 0) ? Math.round(inv.amount) : harga;
        const __fee = Math.max(0, __total - harga);
        const expiresAt = Date.now() + (cfg.expiredMin * 60 * 1000);
        const r = await dbRun(`INSERT INTO web_orders (user_id, type, product_id, product_code, product_name, kategori, operator_name, destination, harga_modal, harga, fee, total, pay_with, status, invoice_id, gateway, qris_string, expires_at)
            VALUES (?, 'purchase', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qris', 'WAITING_PAYMENT', ?, ?, ?, ?)`,
            [user.id, prod.id, prod.code, prod.name, prod.category, prod.op_name, v.cleanValue, prod.cost, harga, __fee, __total, inv.trxId, inv.gateway, inv.qrString, expiresAt]);
        const order = await getOrderId(r.lastID);
        await notifyAdmin(`📥 <b>PESUNAN WEB DIBUAT (QRIS)</b>\n\n👤 User: <code>${maskPhone(user.phone)}</code>\n📦 Produk: ${escapeHtml(prod.name)}\n🎯 Tujuan: <code>${escapeHtml(v.cleanValue)}</code>\n💵 Total: ${formatRupiah(__total)}${__fee > 0 ? ` (termasuk kode unik QRIS ${formatRupiah(__fee)})` : ''}\n💳 Gateway: ${inv.gateway === 'casaku' ? 'Casaku' : 'APIQris'}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n⏳ Status: menunggu pembayaran`);
        return { order };
    }

    // --- Buat pesanan top up saldo (QRIS, parity bot: + biaya admin unik) ---
    async function createTopupOrder(user, amount) {
        const cfg = await getWebConfig(true);
        if (!amount || isNaN(amount)) return { error: 'Nominal tidak valid.' };
        amount = Math.floor(Number(amount));
        if (amount < cfg.topupMin) return { error: 'Nominal minimal top up ' + formatRupiah(cfg.topupMin) + '.' };
        if (amount > cfg.topupMax) return { error: 'Nominal maksimal top up ' + formatRupiah(cfg.topupMax) + '.' };
        const gw = payGateway();
        if (!gw) return { error: 'Pembayaran QRIS belum dikonfigurasi.' };
        const fee = Math.floor(Math.random() * (WK_TOPUP_FEE_MAX - WK_TOPUP_FEE_MIN + 1)) + WK_TOPUP_FEE_MIN;
        const total = amount + fee;
        const orderRef = 'WKT' + Date.now() + Math.floor(Math.random() * 1000);
        let inv;
        try { inv = await __impl.gwGenerate(total, orderRef); }
        catch (e) { return { error: 'Gagal membuat pembayaran QRIS: ' + ((e && e.message) || e) }; }
        if (!inv || !inv.trxId || !inv.qrString) return { error: 'QRIS tidak valid dari gateway, coba lagi.' };
        // 🟩 FIX-QRIS-1: total yang DITAMPILKAN = nominal yang tertanam di QR.
        //   Gateway unique code (Casaku) menambah angka unik di atas total, contoh:
        //   diminta Rp10.440 → QR menagih Rp10.627. Sebelumnya web menampilkan
        //   10.440 padahal DANA minta 10.627 → user bingung. Kini fee dihitung
        //   ulang = selisih ke nominal, sehingga Nominal + Biaya Admin = Total
        //   = nominal yang ditagih aplikasi saat scan. Saldo dikredit tetap
        //   sebesar NOMINAL (order.harga) — tidak berubah.
        const realTotal = (inv.amount && inv.amount > 0) ? Math.round(inv.amount) : total;
        const realFee = Math.max(0, realTotal - amount);
        const expiresAt = Date.now() + (cfg.expiredMin * 60 * 1000);
        const r = await dbRun(`INSERT INTO web_orders (user_id, type, product_name, destination, harga_modal, harga, fee, total, pay_with, status, invoice_id, gateway, qris_string, expires_at)
            VALUES (?, 'topup', 'Top Up Saldo Web', ?, 0, ?, ?, ?, 'qris', 'WAITING_PAYMENT', ?, ?, ?, ?)`,
            [user.id, maskPhone(user.phone), amount, realFee, realTotal, inv.trxId, inv.gateway, inv.qrString, expiresAt]);
        const order = await getOrderId(r.lastID);
        await notifyAdmin(`📥 <b>TOP UP SALDO WEB</b>\n\n👤 User: <code>${maskPhone(user.phone)}</code>\n💰 Nominal: ${formatRupiah(amount)}\n💸 Biaya Admin: ${formatRupiah(realFee)}\n💵 Total Bayar: ${formatRupiah(realTotal)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n⏳ Status: menunggu pembayaran`);
        return { order };
    }

    // --- Langkah proses 1 pesanan (state machine chunked — aman utk DO) ---
    // Setiap panggilan melakukan MAKSIMAL 1 langkah berat. Client mem-poll
    // tiap 4 detik sehingga transaksi tetap berjalan tanpa membebani satu request.
    async function advanceOrder(order, userPhone) {
        if (!order) return null;
        const now = Date.now();

        // 1) WAITING_PAYMENT → cek invoice / kedaluwarsa
        if (order.status === 'WAITING_PAYMENT') {
            if (order.expires_at && now > order.expires_at + WK_ORDER_EXPIRED_GRACE_MS) {
                try { await __impl.gwCancel(order.invoice_id, order.gateway); } catch (e) {}
                await updateOrder(order.id, { status: 'EXPIRED', message: 'Waktu pembayaran habis.' });
                return getOrderId(order.id);
            }
            let payStatus = 'pending';
            try { payStatus = await __impl.gwCheck(order.invoice_id, order.gateway); } catch (e) {}
            if (payStatus === 'paid') {
                if (order.type === 'topup') {
                    // 🟩 FIX v9.61 TOPUP/SALDO DOBEL: klaim ATOMIK status
                    //   WAITING_PAYMENT → SUCCESS di DB. Hanya poll/webhook
                    //   yg berhasil klaim (changes=1) yg meng-kredit saldo.
                    //   Dulu: 2 poll bisa sama-sama melihat WAITING_PAYMENT
                    //   + paid → saldo web terkredit 2x (terus bertambah).
                    const __claimTop = await dbRun(`UPDATE web_orders SET status = 'SUCCESS', message = 'Saldo berhasil ditambahkan (QRIS)', updated_at = ? WHERE id = ? AND status = 'WAITING_PAYMENT'`, [nowIso(), order.id]);
                    if (__claimTop && __claimTop.changes > 0) {
                        await creditSaldo(order.user_id, order.harga);
                        const u = await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [order.user_id]);
                        await notifyAdmin(`✅ <b>TOP UP SALDO WEB BERHASIL</b>\n\n👤 User: <code>${maskPhone(userPhone || order.destination)}</code>\n💰 Nominal: ${formatRupiah(order.harga)}\n💼 Saldo sekarang: ${formatRupiah(u ? u.saldo : 0)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>`);
                    }
                } else {
                    // 🟩 FIX v9.61: klaim atomik WAITING_PAYMENT →
                    //   PAID_UNPROCESSED — cegah notip admin & proses H2H
                    //   dobel bila 2 poll membayar bersamaan.
                    const __claimPaid = await dbRun(`UPDATE web_orders SET status = 'PAID_UNPROCESSED', message = 'Pembayaran diterima, transaksi segera diproses', updated_at = ? WHERE id = ? AND status = 'WAITING_PAYMENT'`, [nowIso(), order.id]);
                    if (__claimPaid && __claimPaid.changes > 0) {
                        await notifyAdmin(`💳 <b>PESUNAN WEB DIBAYAR</b>\n\n📦 ${escapeHtml(order.product_name)}\n🎯 Tujuan: <code>${escapeHtml(order.destination)}</code>\n💵 Harga: ${formatRupiah(order.harga)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n🚀 Status: segera diproses`);
                    }
                }
                return getOrderId(order.id);
            }
            if (payStatus === 'expired') {
                await updateOrder(order.id, { status: 'EXPIRED', message: 'Invoice pembayaran kedaluwarsa.' });
                return getOrderId(order.id);
            }
            return order; // masih menunggu — tidak ada langkah berat
        }

        // 2) PAID_UNPROCESSED → klaim & kirim H2H (1 langkah)
        if (order.status === 'PAID_UNPROCESSED') {
            const refId = newH2HRef();
            const claim = await dbRun(`UPDATE web_orders SET status = 'PROCESSING', ref_id = ?, processing_at = ?, updated_at = ? WHERE id = ? AND status = 'PAID_UNPROCESSED'`,
                [refId, Date.now(), nowIso(), order.id]);
            if (!claim || !claim.changes) return getOrderId(order.id); // sudah diklaim poll lain
            let res;
            try { res = await __impl.okeRequestH2H(order.product_code, order.destination, refId); }
            catch (e) { res = 'P1 Transaksi sedang diproses (' + ((e && e.message) || e) + ')'; }
            const parsed = parseOkeResponse(res);
            if (parsed.status === 'SUCCESS') {
                return await finalizePurchase(await getOrderId(order.id), 'SUCCESS', parsed.sn || '', cleanH2HMessage(parsed.message), userPhone);
            }
            if (parsed.status === 'FAILED') {
                // Konfirmasi 2x seperti bot (anti false-failed)
                await sleep(3000);
                let confirmParsed = { status: 'FAILED' };
                try { confirmParsed = parseOkeResponse(await __impl.okeCheckStatus(refId, order.product_code, order.destination)); } catch (e) {}
                if (confirmParsed.status === 'SUCCESS') return await finalizePurchase(await getOrderId(order.id), 'SUCCESS', confirmParsed.sn || parsed.sn || '', cleanH2HMessage(confirmParsed.message), userPhone);
                if (confirmParsed.status === 'FAILED') return await finalizePurchase(await getOrderId(order.id), 'FAILED', '', cleanH2HMessage(confirmParsed.message || parsed.message), userPhone);
                await updateOrder(order.id, { message: cleanH2HMessage(parsed.message) });
                return getOrderId(order.id); // masih pending → tunggu poll berikutnya
            }
            await updateOrder(order.id, { message: cleanH2HMessage(parsed.message) });
            return getOrderId(order.id);
        }

        // 3) PROCESSING → cek status H2H (1 langkah per poll)
        if (order.status === 'PROCESSING') {
            const elapsed = now - (order.processing_at || now);
            let checkParsed = null;
            try { checkParsed = parseOkeResponse(await __impl.okeCheckStatus(order.ref_id, order.product_code, order.destination)); } catch (e) {}
            const st = checkParsed ? checkParsed.status : 'PENDING';
            if (st === 'SUCCESS') return await finalizePurchase(order, 'SUCCESS', checkParsed.sn || '', cleanH2HMessage(checkParsed.message), userPhone);
            if (st === 'FAILED') {
                // konfirmasi sekali lagi (pola bot)
                await sleep(4000);
                let confirmParsed = { status: 'FAILED' };
                try { confirmParsed = parseOkeResponse(await __impl.okeCheckStatus(order.ref_id, order.product_code, order.destination)); } catch (e) {}
                if (confirmParsed.status === 'SUCCESS') return await finalizePurchase(order, 'SUCCESS', confirmParsed.sn || '', cleanH2HMessage(confirmParsed.message), userPhone);
                if (confirmParsed.status === 'PENDING') return order;
                return await finalizePurchase(order, 'FAILED', '', cleanH2HMessage((confirmParsed && confirmParsed.message) || 'Transaksi gagal'), userPhone);
            }
            // PENDING lebih dari 60 detik → final gagal + refund (parity bot)
            if (elapsed > WK_TRX_TIMEOUT_MS) {
                return await finalizePurchase(order, 'FAILED', '', cleanH2HMessage((order.message || '') + ' (timeout 60 dtk — auto refund)'), userPhone);
            }
            return order;
        }

        return order;
    }

    // --- Finalisasi pembelian (sukses/gagal + refund + mirror + notif) ---
    // 🟩 REQ-OWNER (2026-12-05 v9.59): TANDA GANGGUAN OTOMATIS DIHAPUS —
    //   pesanan web sukses/gagal tidak lagi menandai produk apa pun.
    async function finalizePurchase(order, status, sn, message, userPhone) {
        if (order.status === status) return order;
        // 🟩 FIX v9.61 REFUND DOBEL WEB: klaim ATOMIK di DB —
        //   UPDATE web_orders ... WHERE saldo_refunded = 0. Hanya proses
        //   yg berhasil klaim (changes=1) yg meng-kredit saldo web.
        //   Dulu: guard memakai snapshot order (baca dulu, baru kredit) —
        //   2 poll yg tumpang-tindih (cek FAILED tidur 3-4 dtk, client
        //   poll tiap 4 dtk) sama-sama lolos guard → saldo web nambah
        //   2x, dan cron/isolat lain bisa menambah lagi → terus bertambah.
        if (status === 'FAILED') {
            const __claim = await dbRun(`UPDATE web_orders SET saldo_refunded = 1, updated_at = ? WHERE id = ? AND saldo_refunded = 0`, [nowIso(), order.id]);
            if (__claim && __claim.changes > 0) {
                // Auto-refund ke saldo web (parity bot) — QRIS & saldo sama-sama di-refund ke saldo
                await creditSaldo(order.user_id, order.harga);
            }
        }
        // 🟩 FIX v9.61: parity bot — pesanan akhirnya SUKSES setelah sempat
        //   di-refund (timeout lalu ternyata sukses di provider): pulihkan
        //   saldo web secara atomik (flag 1→0, potong saldo tanpa minus).
        if (status === 'SUCCESS' && order.saldo_refunded) {
            const __undo = await dbRun(`UPDATE web_orders SET saldo_refunded = 0, updated_at = ? WHERE id = ? AND saldo_refunded = 1`, [nowIso(), order.id]);
            if (__undo && __undo.changes > 0) {
                await dbRun(`UPDATE web_users SET saldo = MAX(0, saldo - ?) WHERE id = ?`, [order.harga, order.user_id]).catch(() => {});
            }
        }
        const kat = order.kategori || '';
        const msgText = message || '';
        await updateOrder(order.id, { status, sn: sn || '', message: msgText });
        await mirrorToBotTransactions(order, status, sn, msgText);
        if (status === 'SUCCESS') {
            const snLabel = kat === 'pln' ? 'TOKEN PLN' : 'SN/Ref';
            await notifyAdmin(`🎉 <b>PEMBELIAN WEB SUKSES</b>\n\n👤 User: <code>${maskPhone(userPhone || order.destination)}</code>\n📦 Produk: ${escapeHtml(order.product_name)}\n🎯 Tujuan: <code>${escapeHtml(order.destination)}</code>\n💵 Harga: ${formatRupiah(order.harga)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n${sn ? `🔑 ${snLabel}: <code>${escapeHtml(sn)}</code>\n` : ''}🌐 Sumber: Web`);
            // 🟩 v9.54: NOTIP WEB → CHANNEL TOKO PULSA — posting sukses ke
            //   @TokoPulsaa (social proof). Tanpa SN/token & nomor di-mask.
            try {
                const __line = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
                let __nt = __line + '\n';
                __nt += '🎉 <b>TRANSAKSI WEB BERHASIL</b>\n';
                __nt += __line + '\n';
                __nt += '📦 <b>Produk :</b> ' + escapeHtml(order.product_name || '-') + '\n';
                __nt += '🎯 <b>Tujuan :</b> <code>' + escapeHtml(maskPhone(order.destination)) + '</code>\n';
                __nt += '💵 <b>Harga :</b> ' + formatRupiah(order.harga) + '\n';
                __nt += '🧾 <b>Ref :</b> <code>WK-' + String(order.id).padStart(6, '0') + '</code>\n';
                __nt += '📅 <b>Waktu :</b> ' + wibNowStr() + '\n';
                __nt += __line + '\n';
                __nt += '<b>🛒 Dibeli lewat web Tokopulsa</b>\n💳 <b>dibayar otomatis, diantar instan</b>\n';
                __nt += __line;
                // 🟩 v9.58: URL tombol kini dari seting-ppob.js URL_WEB_TOKO
                //   (fallback: seting.json → env WEBHOOK_URL → link channel)
                const __storeUrl = WEB_TOKO_URL || (String((typeof process !== 'undefined' && process.env && process.env.WEBHOOK_URL) || '').trim()) || TG_CHANNEL.link;
                await tgNotipChannelSend(__nt, { inline_keyboard: [[{ text: '🛒 Belanja di Web', url: __storeUrl }]] });
            } catch (eNc) {}
        } else {
            // 🟩 v9.59: penandaan otomatis saat gagal DIHAPUS (tanpa ggNote).
            await notifyAdmin(`❌ <b>PEMBELIAN WEB GAGAL</b>\n\n👤 User: <code>${maskPhone(userPhone || order.destination)}</code>\n📦 Produk: ${escapeHtml(order.product_name)}\n🎯 Tujuan: <code>${escapeHtml(order.destination)}</code>\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n📝 ${escapeHtml(msgText || 'Transaksi gagal')}\n💰 Harga dikembalikan ke saldo web: ${formatRupiah(order.harga)}`);
        }
        return getOrderId(order.id);
    }

    // ======================================================
    // TICK — pulihkan pesanan yang macet saat user menutup browser
    // (dipanggil cron per menit Workers & interval panel)
    // ======================================================
    async function tickWebKuota() {
        try {
            await ensureInit();
            const stale = await dbAll(`SELECT * FROM web_orders WHERE status IN ('WAITING_PAYMENT','PAID_UNPROCESSED','PROCESSING') ORDER BY id DESC LIMIT 25`);
            for (const o of stale) {
                try { await advanceOrder(o); } catch (e) { console.warn(__WK_TAG, 'tick order', o.id, '-', (e && e.message) || e); }
            }
            // bersihkan sesi kedaluwarsa (maks 1x per menit cukup)
            await dbRun(`DELETE FROM web_sessions WHERE expires_at < ?`, [Date.now()]).catch(() => {});
            // 🟩 v9.66: segarkan SNAPSHOT mode darurat (maks 1x per jam — hemat
            //   rows_read DO): config + markup + katalog utk dipakai jalur baca
            //   saat kuota tulis DO habis (DB diblokir total oleh Cloudflare).
            try {
                const old = __muatSnapshot();
                const __oldMs = old && old.at ? Date.parse(old.at) : 0;
                if (!old || !__oldMs || (Date.now() - __oldMs) > 3600000) {
                    const cfgS = await getWebConfig(true);
                    const mkS = await getMarkupRows(true);
                    const catS = await getCatalog(true);
                    __simpanSnapshot(cfgS, mkS, catS);
                    console.log(__WK_TAG, 'Snapshot mode darurat disegarkan (' + catS.reduce((n, c) => n + c.operators.reduce((m, o) => m + o.products.length, 0), 0) + ' produk).');
                }
            } catch (eSnap) { /* DB down — snapshot lama tetap dipakai */ }
        } catch (e) { console.warn(__WK_TAG, 'tick error:', (e && e.message) || e); }
    }

    // ======================================================
    // API HELPERS
    // ======================================================
    async function readJsonBody(request) {
        try {
            const text = await request.text();
            if (!text) return {};
            return JSON.parse(text);
        } catch (e) { return {}; }
    }
    function publicUser(u) {
        // 🟩 REQ-OWNER: nomor HP TIDAK disensor di halaman Akun web
        //   (sebelumnya 0858***245 → sekarang 08581234245 tampil penuh).
        //   🟩 v9.69: whitelist — password_hash/salt/password_plain (password
        //   asli utk admin bot) TIDAK PERNAH ikut respons API web/browser.
        return { id: u.id, phone: String(u.phone || ''), name: u.name || '', saldo: u.saldo || 0, created_at: u.created_at };
    }
    // Normalisasi nomor HP login: buang non-digit, 62→08, 8→08
    function normalizePhone(raw) {
        let p = String(raw || '').replace(/\D/g, '');
        if (p.startsWith('62')) p = '0' + p.slice(2);
        else if (p.startsWith('8')) p = '0' + p;
        return p;
    }

    // ======================================================
    // 🟩 REQ-OWNER (2026-12-04 v10): TAB CHANNEL INFO — TERHUBUNG LIVE ke
    //   channel Telegram TOKO PULSA (https://t.me/TokoPulsaa).
    //   Server mengambil halaman preview publik t.me/s/TokoPulsaa, mem-parse
    //   pesan (teks/foto/views/waktu) + jumlah subscriber, lalu menyajikannya
    //   via GET /api/tginfo untuk tab "Channel" di halaman web.
    //   • Cache memori 90 detik (anti spam request ke t.me).
    //   • Salinan data terakhir disimpan di bot_settings ('wktg_last') —
    //     bila Telegram tak terjangkau, data terakhir yang masih valid
    //     dikirim dengan flag stale:true agar tab tetap terisi.
    //   • HTML pesan di-SANITASI (allowlist tag: b/i/u/s/a/br/code/pre/
    //     blockquote/tg-emoji) — isi channel tidak bisa menyuntik script.
    // ======================================================
    const TG_CHANNEL = {
        username: 'TokoPulsaa',
        link: 'https://t.me/TokoPulsaa',
        previewUrl: 'https://t.me/s/TokoPulsaa',
        fallbackName: 'TOKO PULSA',
    };
    const TG_CACHE_MS = 90 * 1000;

    // 🟩 REQ-OWNER (2026-12-04 v9.56): URL tombol "🛒 Belanja di Web" di notip
    //   channel bisa DICUSTOM tanpa sentuh kode.
    // 🟩 v9.58 (REQ-OWNER): SUMBER UTAMA PINDAH ke src/seting-ppob.js —
    //   cukup isi URL_WEB_TOKO di seting-ppob.js, contoh:
    //     URL_WEB_TOKO: "https://toko-customer.com"
    //   Kenapa dipindah: di Workers seting.json DIPULIHKAN dari snapshot
    //   bundle (shims/bundled-files.js) tiap boot (FIX-CONFIG-DEPLOY), jadi
    //   edit seting.json bisa "tidak naik" kalau bundle belum diregen —
    //   akibatnya tombol terus memakai link bawaan worker (workers.dev).
    //   Urutan prioritas baru:
    //     seting-ppob.js URL_WEB_TOKO → seting.json URL_WEB_TOKO (fallback
    //     lama, masih jalan bila seting-ppob.js kosong) → env WEBHOOK_URL →
    //     link channel @TokoPulsaa. Kosong/placeholder "MASUKAN_" → diabaikan.
    function __validTokoUrl(u) {
        const s = String(u || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\/\S+$/i.test(s)) return '';
        if (/^MASUKAN_/i.test(s)) return '';
        return s;
    }
    const WEB_TOKO_URL = (function () {
        // 1) seting-ppob.js (SUMBER UTAMA v9.58) — baca dari module agar
        //    ikut patch env PPOB_* runtime & snapshot bundle yang fresh.
        try {
            const p = __validTokoUrl(require('./seting-ppob.js') && require('./seting-ppob.js').URL_WEB_TOKO);
            if (p) return p;
        } catch (ePp) {}
        // 2) fallback lama: seting.json URL_WEB_TOKO
        try {
            const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'seting.json'), 'utf8'));
            const u = __validTokoUrl(j && j.URL_WEB_TOKO);
            if (u) return u;
        } catch (e) {}
        return '';
    })();

    // 🟩 REQ-OWNER (2026-12-04 v9.53): JUMLAH SUBSCRIBER ASLI via Telegram Bot API.
    //   KASUS NYATA: halaman publik t.me/s/TokoPulsaa menampilkan counter
    //   "1 subscriber" PADAHAL Telegram app + Bot API getChatMemberCount
    //   bilang 4 (counter halaman publik t.me sering TELAT berminggu-minggu
    //   untuk channel kecil). Karena itu angka subscriber web kini WAJIB diambil
    //   langsung dari Bot API (sumber kebenaran real-time, bot cukup jadi MEMBER
    //   channel, tidak harus admin). Urutan token: utama → buyer → ppob;
    //   pakai bot pertama yang berhasil. Gagal semua → pakai hasil parse t.me/s
    //   (perilaku lama) supaya tab tetap terisi. Token TIDAK pernah keluar
    //   dari server (dipakai hanya untuk call api.telegram.org server-side).
    const TG_COUNT_TOKENS = (function () {
        const out = [];
        const pushTok = (t) => {
            t = String(t || '').trim();
            if (/^\d+:[A-Za-z0-9_-]+$/.test(t) && out.indexOf(t) < 0) out.push(t);
        };
        // 🟩 [2027-01-01] bot Gmail & Buyer dihapus — notif web & hitung
        //   subscriber channel hanya memakai token BOT PPOB.
        try { pushTok(require('./seting-ppob.js') && require('./seting-ppob.js').BOT_TOKEN); } catch (e) {}
        return out;
    })();

    function tgDecodeEntities(s) {
        return String(s || '')
            .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'");
    }
    function tgEscAttr(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    // Sanitasi HTML teks pesan dari t.me — allowlist tag, semua atribut
    // dibuang (kecuali href aman pada <a>) supaya tidak ada celah XSS.
    function sanitizeTgHtml(raw) {
        let s = String(raw || '');
        s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, '')
             .replace(/<style[\s\S]*?<\/style\s*>/gi, '')
             .replace(/<!--[\s\S]*?-->/g, '');
        const OK = { br: 1, b: 1, strong: 1, i: 1, em: 1, u: 1, s: 1, del: 1, strike: 1, code: 1, pre: 1, blockquote: 1, a: 1, span: 1, 'tg-emoji': 1, p: 1 };
        s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g, function (m, slash, tagRaw, attrs) {
            const t = tagRaw.toLowerCase();
            if (!OK[t]) return '';
            if (slash === '/') return '</' + t + '>';
            if (t === 'a') {
                const hm = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
                let href = hm ? (hm[1] !== undefined ? hm[1] : hm[2]) : '';
                href = String(href).trim();
                if (!href) return '<a>';
                if (/^\/(?!\/)/.test(href)) href = 'https://t.me' + href;
                if (!/^https?:\/\//i.test(href)) return '<a>';
                return '<a href="' + tgEscAttr(href) + '" target="_blank" rel="noopener noreferrer nofollow">';
            }
            return '<' + t + '>';
        });
        return s;
    }
    // Parse halaman preview https://t.me/s/<channel> → JSON data channel.
    function parseTmePage(htmlText) {
        try {
            const S = String(htmlText);
            const titleM = S.match(/<meta[^>]*property="og:title"[^>]*content="([^"]*)"/i) || S.match(/<meta[^>]*content="([^"]*)"[^>]*property="og:title"/i);
            const userM = S.match(/<link[^>]*rel="canonical"[^>]*href="https:\/\/t\.me\/([A-Za-z0-9_]+)"/i) || S.match(/href="https:\/\/t\.me\/([A-Za-z0-9_]+)"[^>]*rel="canonical"/i);
            const avM = S.match(/tgme_page_photo_image[^>]*>\s*<img[^>]*src="([^"]+)"/i) || S.match(/class="tgme_page_photo_image"[^>]*src="([^"]+)"/i);
            // jumlah subscriber: pilih counter dgn type "subscriber" (bukan photos/videos/links)
            let subsText = '';
            const reCt = /tgme_channel_info_counter">\s*<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">([^<]+)<\/span>/gi;
            let mCt;
            while ((mCt = reCt.exec(S)) !== null) {
                if (/subscriber/i.test(mCt[2])) { subsText = mCt[1].trim() + ' ' + mCt[2].trim(); break; }
            }
            if (!subsText) {
                const sA = S.match(/tgme_channel_info_counter_span">([^<]+)<\/span>\s*<span[^>]*class="tgme_channel_info_counter_type"[^>]*>([^<]+)<\/span>/i);
                if (sA) subsText = sA[1].trim() + ' ' + sA[2].trim();
            }
            const messages = [];
            const chunks = S.split(/<div class="tgme_widget_message_wrap/).slice(1);
            for (let ci = 0; ci < chunks.length; ci++) {
                const chunk = chunks[ci];
                if (chunk.indexOf('service_message') >= 0) continue; // "Channel created" dll → lewati
                const pm = chunk.match(/data-post="[^"]*\/(\d+)"/);
                if (!pm) continue;
                const tm = chunk.match(/<time[^>]*datetime="([^"]+)"/i);
                if (!tm) continue;
                const photos = [];
                const rePh = /tgme_widget_message_(?:photo|video)_wrap[^>]*?url\(\s*(?:&quot;|"|')\s*([^"')]+?)\s*(?:&quot;|"|')\s*\)/g;
                let mPh;
                while ((mPh = rePh.exec(chunk)) !== null) {
                    if (photos.indexOf(mPh[1]) < 0) photos.push(mPh[1]);
                }
                const tx = chunk.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
                const vm = chunk.match(/tgme_widget_message_views"[^>]*>([^<]*)</);
                const text = tx ? sanitizeTgHtml(tx[1]).trim() : '';
                if (!text && !photos.length) continue; // pesan servis → lewati
                messages.push({
                    id: parseInt(pm[1], 10) || 0,
                    datetime: tm[1],
                    views: vm ? vm[1].trim() : '',
                    photos: photos,
                    html: text,
                });
            }
            const name = titleM ? tgDecodeEntities(titleM[1]).trim() : '';
            if (!name && !messages.length) return null;
            messages.sort(function (a, b) { return a.id - b.id; });
            const username = userM ? userM[1] : TG_CHANNEL.username;
            return {
                channel: {
                    name: name || TG_CHANNEL.fallbackName,
                    username: username,
                    link: 'https://t.me/' + username,
                    subscribers_text: subsText || 'Telegram Channel',
                    avatar: avM ? avM[1] : '',
                },
                messages: messages,
            };
        } catch (e) { return null; }
    }
    // Ambil + cache data channel; gagal → kirim salinan terakhir (stale).
    async function fetchTgChannel() {
        const mem = globalThis.__WKTG_CACHE;
        if (mem && mem.data && (Date.now() - mem.t) < TG_CACHE_MS) return mem.data;
        try {
            const ctrl = new AbortController();
            const tid = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 9000);
            let res, htmlText;
            try {
                res = await fetch(TG_CHANNEL.previewUrl, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
                    },
                    signal: ctrl.signal,
                });
                htmlText = await res.text();
            } finally { clearTimeout(tid); }
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const parsed = parseTmePage(htmlText);
            if (!parsed || !parsed.channel) throw new Error('parse preview gagal');
            // 🟩 v9.53: OVERRIDE jumlah subscriber dgn angka ASLI real-time dari
            //   Bot API getChatMemberCount (counter halaman t.me/s sering telat —
            //   kasus nyata: t.me tulis "1 subscriber" padahal aslinya sudah 4).
            //   Feed/foto/nama tetap dari parse t.me/s; hanya angka yang dioverride.
            for (let ti = 0; ti < TG_COUNT_TOKENS.length; ti++) {
                try {
                    const ctrlSubs = new AbortController();
                    const tidSubs = setTimeout(function () { try { ctrlSubs.abort(); } catch (e) {} }, 6000);
                    let rSubs, jSubs;
                    try {
                        rSubs = await fetch('https://api.telegram.org/bot' + TG_COUNT_TOKENS[ti] + '/getChatMemberCount?chat_id=@' + TG_CHANNEL.username, { signal: ctrlSubs.signal });
                        jSubs = await rSubs.json();
                    } finally { clearTimeout(tidSubs); }
                    if (jSubs && jSubs.ok && typeof jSubs.result === 'number' && jSubs.result >= 0) {
                        parsed.channel.subscribers_count = jSubs.result;
                        parsed.channel.subscribers_text = jSubs.result.toLocaleString('en-US') + ' subscriber' + (jSubs.result === 1 ? '' : 's');
                        parsed.channel.subscribers_source = 'botapi';
                        break;
                    }
                } catch (eTok) { /* token gagal → coba token bot berikutnya */ }
            }
            const payload = { ok: true, fetched_at: nowIso(), stale: false, channel: parsed.channel, messages: parsed.messages };
            globalThis.__WKTG_CACHE = { t: Date.now(), data: payload };
            try {
                const str = JSON.stringify(payload);
                const row = await dbGet(`SELECT key FROM bot_settings WHERE key = 'wktg_last'`);
                if (row) await dbRun(`UPDATE bot_settings SET value = ?, updated_at = datetime('now') WHERE key = 'wktg_last'`, [str]);
                else await dbRun(`INSERT INTO bot_settings (key, value, type) VALUES ('wktg_last', ?, 'text')`, [str]);
            } catch (e) {}
            return payload;
        } catch (e) {
            try {
                const row = await dbGet(`SELECT value FROM bot_settings WHERE key = 'wktg_last'`);
                if (row && row.value) {
                    const stale = JSON.parse(row.value);
                    if (stale && stale.ok) { stale.stale = true; return stale; }
                }
            } catch (e2) {}
            console.error(__WK_TAG, 'tginfo gagal:', (e && e.message) || e);
            return { ok: false, error: 'Channel Telegram sedang tidak bisa dihubungi. Coba lagi sebentar.' };
        }
    }

    // ======================================================
    // ROUTER UTAMA (Web-standard Request → Response)
    //   Workers : dipasang sebagai globalThis.__WEBKUOTA_FETCH
    //   Panel   : dijadwalkan oleh server http di bawah
    // ======================================================
    // ======================================================
    // 🟩 PWA DIHAPUS (2027-01-01, REQ-OWNER: "hapus PWA karena sudah punya
    //    apk"): manifest + meta install + registrasi service worker DIHAPUS.
    //    Yang TETAP hidup: ikon aplikasi (PNG base64 — favicon + logo header
    //    & APK) dan route /sw.js yang kini hanya KILL-SWITCH pembersih
    //    SW/cache lama di browser maupun WebView APK (anti konten basi).
    // ======================================================
    var __ICO = {
        '/icon-512.png': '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',
        '/icon-192.png': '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',
        '/apple-touch-icon.png': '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'
    };
    /* 🟩 PWA DIHAPUS (2027-01-01): riwayat cache shell (rev.11..rev.17) tidak
       relevan lagi — tidak ada shell PWA yang di-cache. /sw.js kini hanya
       kill-switch: saat SW lama mengecek pembaruan, ia diganti versi kecil
       ini yang menghapus semua cache lalu MENGDISEL-register dirinya. */
    var __SW_SRC = "self.addEventListener('install',function(e){e.waitUntil(self.skipWaiting())});\n" +
        "self.addEventListener('activate',function(e){e.waitUntil((async function(){var ks=await caches.keys();await Promise.all(ks.map(function(k){return caches.delete(k)}));await self.registration.unregister();var cs=await self.clients.matchAll({type:'window'});cs.forEach(function(c){try{if(c.navigate)c.navigate(c.url)}catch(eX){}})})())});\n";

    async function handleWebKuotaRequest(request, url) {
        try {
            await ensureInit();
            if (!url) url = new URL(request.url);
            const pathname = url.pathname.replace(/\/+$/, '') || '/';
            const method = request.method;

            if (method === 'OPTIONS') return json({ ok: true });

            // ---------- Halaman web ----------
            // v-root: halaman utama toko dilayani di ROOT "/" (mis.
            // https://tokopulsa.sanx.cloud/ langsung membuka toko) --
            // jalur /webkuota tetap hidup sebagai alias lama.
            if (pathname === '/' || pathname === '/webkuota' || pathname === '/webkuota/index.html') {
                // 🟩 v9.67 LOG "WEB DIBUKA": catat kunjungan (waktu WIB + IP +
                //   perangkat) ke tabel web_kunjungan + notip Telegram ke admin.
                //   Gagal TIDAK PERNAH mengganggu halaman (try/catch total).
                try { await catatKunjungan(request, pathname); } catch (eKunj) {}
                // 🟩 REVISI 1.2: nama toko ikut override DB (key nama_store via /namatoko)
                const cfgPage = await getWebConfig();
                // 🟩 REQ-OWNER (2026-12-03 v2): versi footer otomatis dari bot (versi-bot.json)
                //   langsung dari server — footer HTML statis sudah berisi versi asli.
                return html(buildPageHtml(cfgPage && cfgPage.store, cfgPage && cfgPage.versi));
            }

            // ---------- PWA DIHAPUS (2027-01-01, REQ-OWNER: sudah punya APK) ----------
            // Route manifest.webmanifest / manifest.json DIHAPUS — web tidak lagi
            // installable (toko jalan lewat APK). /sw.js TETAP hidup sebagai
            // KILL-SWITCH: membersihkan SW & cache lama di browser + WebView APK.
            if (method === 'GET' && pathname === '/sw.js') {
                return new Response(__SW_SRC, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
            }
            const __icoB64 = __ICO[pathname];
            if (method === 'GET' && __icoB64) {
                const __bytes = Uint8Array.from(atob(__icoB64), function (c) { return c.charCodeAt(0); });
                return new Response(__bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' } });
            }

            // ---------- PWA DIHAPUS (🟩 REQ-OWNER 2027-01-01: sudah punya APK) ----------
            // Route manifest DIHAPUS; /sw.js hanya kill-switch pembersih SW lama.

            // API JSON: di root ("/api/...") dan di bawah alias lama ("/webkuota/api/...").
            const wkBase = (pathname === '/' || pathname.startsWith('/api/')) ? '' : '/webkuota';
            if (!pathname.startsWith(wkBase + '/api/')) {
                return json({ ok: false, error: 'Route tidak ditemukan. Halaman web: GET /' }, 404);
            }
            const route = pathname.slice((wkBase + '/api/').length).replace(/\/+$/, '');
            const ip = getClientIp(request);

            // ---------- Publik ----------
            if (route === 'ping' && method === 'GET') {
                return json({ ok: true, service: 'webkuota', time: nowIso() });
            }
            if (route === 'config' && method === 'GET') {
                const cfg = await getWebConfig();
                return json({
                    ok: true,
                    store: cfg.store,
                    versi: cfg.versi,
                    enabled: cfg.on,
                    qris_available: !!payGateway(),
                    topup_min: cfg.topupMin,
                    topup_max: cfg.topupMax,
                    expired_minutes: cfg.expiredMin,
                });
            }

            // ---------- 🟩 REQ-OWNER (2026-12-04 v10): CHANNEL INFO TAB ----------
            // GET /api/tginfo — data LIVE channel Telegram TOKO PULSA untuk
            // tab "Channel" (tampilan persis halaman Telegram seperti foto).
            if (route === 'tginfo' && method === 'GET') {
                if (!rateLimit(ip, 'tginfo', 30, 60000)) return json({ ok: false, error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, 429);
                return json(await fetchTgChannel());
            }

            // ---------- QRIS IMAGE (🟩 QRIS-WEB-PPOB) ----------
            // Gambar QRIS gaya halaman payment bot PPOB (brand/logo + instruksi
            // scan + peringatan 15 menit) — dibuat dengan modules/qrisimg.js,
            // komposit murni JS yang sama persis dipakai depositppob.js.
            // Auth: token boleh lewat ?token=<sesi web> (untuk <img>) ATAU
            // header Authorization Bearer seperti API lain.
            if (route.startsWith('qris-image/') && method === 'GET') {
                if (!rateLimit(ip, 'qrisimg', 30, 60000)) return json({ ok: false, error: 'Terlalu banyak permintaan. Coba lagi nanti.' }, 429);
                const qToken = (url.searchParams && url.searchParams.get('token')) || '';
                const imgUser = await getUserByToken(bearerToken(request) || qToken);
                if (!imgUser || imgUser.blocked) return json({ ok: false, error: 'Sesi berakhir. Silakan masuk kembali.' }, 401);
                const oid = parseInt(String(route.slice('qris-image/'.length)).replace(/\.png$/i, ''), 10);
                if (!oid) return json({ ok: false, error: 'ID pesanan tidak valid' }, 400);
                const ord = await dbGet(`SELECT id, user_id, qris_string, total, expires_at FROM web_orders WHERE id = ?`, [oid]);
                if (!ord || ord.user_id !== imgUser.id) return json({ ok: false, error: 'Pesanan tidak ditemukan' }, 404);
                if (!ord.qris_string) return json({ ok: false, error: 'QRIS belum tersedia untuk pesanan ini' }, 404);
                const imgHdrs = { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' };
                /* 🟩 2026-12-10: TOTAL BAYAR & BERLAKU SAMPAI otomatis dicetak
                   ke strip gambar QRIS (permintaan owner). Format WIB manual
                   (workforce worker = UTC, +7 jam). */
                const __qrisRp = (n) => { n = Math.round(Number(n) || 0); let s = String(n), o = ''; while (s.length > 3) { o = '.' + s.slice(-3) + o; s = s.slice(0, -3); } return 'Rp ' + (s + o); };
                const __qrisWib = (ms) => { const t = Number(ms); if (!t) return ''; const d = new Date(t + 7 * 3600 * 1000); const p = (x) => String(x).padStart(2, '0'); return p(d.getUTCDate()) + '-' + p(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' WIB'; };
                const __ordInfo = { total: __qrisRp(ord.total), expiry: __qrisWib(ord.expires_at) };
                try {
                    // SAMA dengan bot PPOB (depositppob.js): QR 560px ECC-H →
                    // halaman payment berlogo via composeAnimePage().
                    const r = await fetch('https://api.qrserver.com/v1/create-qr-code/?size=560x560&margin=2&ecc=H&format=png&data=' + encodeURIComponent(ord.qris_string));
                    if (!r.ok) throw new Error('qrserver HTTP ' + r.status);
                    const ct = String(r.headers.get('content-type') || '');
                    if (ct.indexOf('image') === -1) throw new Error('bukan gambar: ' + ct);
                    const page = await require('./modules/qrisimg').composeAnimePage(new Uint8Array(await r.arrayBuffer()), null, __ordInfo);
                    return new Response(Buffer.from(page), { headers: imgHdrs });
                } catch (eImg) {
                    // Fallback: QR polos (perilaku lama) — pembayaran tidak pernah
                    // terganggu bila pembuatan halaman berlogo gagal.
                    try {
                        const r2 = await fetch('https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=12&data=' + encodeURIComponent(ord.qris_string));
                        if (!r2.ok) throw new Error('qrserver HTTP ' + r2.status);
                        const ct2 = String(r2.headers.get('content-type') || '');
                        if (ct2.indexOf('image') === -1) throw new Error('bukan gambar: ' + ct2);
                        return new Response(Buffer.from(await r2.arrayBuffer()), { headers: imgHdrs });
                    } catch (e2) {
                        console.error(__WK_TAG, 'qris-image gagal:', (eImg && eImg.message) || eImg, '/', (e2 && e2.message) || e2);
                        return json({ ok: false, error: 'Gagal membuat gambar QRIS' }, 502);
                    }
                }
            }

            // ---------- Auth ----------
            if (route === 'auth/register' && method === 'POST') {
                if (!rateLimit(ip, 'reg', 5, 60000)) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
                const body = await readJsonBody(request);
                const phone = normalizePhone(body.phone);
                const password = String(body.password || '');
                const name = String(body.name || '').trim().slice(0, 40);
                if (!/^08\d{8,11}$/.test(phone)) return json({ ok: false, error: 'Nomor HP tidak valid. Gunakan format 08xxxxxxxxxx.' }, 400);
                if (password.length < 6) return json({ ok: false, error: 'Password minimal 6 karakter.' }, 400);
                const exists = await dbGet(`SELECT id FROM web_users WHERE phone = ?`, [phone]);
                if (exists) return json({ ok: false, error: 'Nomor HP sudah terdaftar. Silakan masuk.' }, 409);
                const { hash, salt } = await hashPassword(password);
                // 🟩 REQ-OWNER (2026-12-06 v9.69): password ASLI ikut disimpan di
                //   kolom password_plain (tampilan admin di bot Telegram — detail
                //   user Saldo Web & notip daftar web). Login tetap validasi pakai
                //   hash PBKDF2; kolom ini tidak pernah dikirim ke browser.
                const r = await dbRun(`INSERT INTO web_users (phone, password_hash, salt, password_plain, name) VALUES (?, ?, ?, ?, ?)`, [phone, hash, salt, password, name]);
                const user = await dbGet(`SELECT * FROM web_users WHERE id = ?`, [r.lastID]);
                const token = await createSession(user.id);
                // 🟩 REQ-OWNER (2026-12-06 v9.69): NOTIF DAFTAR WEB — setiap ada
                //   user BARU mendaftar di halaman web toko, SEMUA admin bot PPOB
                //   langsung menerima notip Telegram: nama, No. HP, password
                //   (fitur "tampilkan password user di bot") + waktu WIB, dengan
                //   tombol "💠 Detail User Web" yang membuka detail user di menu
                //   Saldo Web (adm:websaldo_user_<id>, router modules/ppob.js).
                //   Gagal kirim TIDAK PERNAH menggagalkan pendaftaran (try/catch).
                try {
                    const kbReg = { inline_keyboard: [[{ text: '💠 Detail User Web', callback_data: 'adm:websaldo_user_' + user.id }]] };
                    const txtReg = '🆕 <b>DAFTAR WEB BARU</b>\n\n' +
                        '👤 <b>Nama:</b> ' + escapeHtml(name || '-') + '\n' +
                        '📱 <b>No. HP:</b> <code>' + escapeHtml(phone) + '</code>\n' +
                        '🔑 <b>Password:</b> <code>' + escapeHtml(password) + '</code>\n' +
                        '🕒 <b>Waktu:</b> ' + escapeHtml(wibNowStr()) + '\n' +
                        '🌐 <b>Sumber:</b> Halaman Web Toko';
                    if (bot && bot.telegram && Array.isArray(adminIds) && adminIds.length) {
                        for (const adminId of adminIds) {
                            try { await bot.telegram.sendMessage(adminId, txtReg, { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kbReg }); }
                            catch (eN) { console.warn(__WK_TAG, 'notip daftar web GAGAL ke admin ' + adminId + ':', (eN && eN.message) || eN); }
                        }
                    } else {
                        console.warn(__WK_TAG, 'notip daftar web tidak terkirim — bot/adminIds belum siap');
                    }
                } catch (eNotif) { console.warn(__WK_TAG, 'notip daftar web gagal:', (eNotif && eNotif.message) || eNotif); }
                return json({ ok: true, token, user: publicUser(user) });
            }
            if (route === 'auth/login' && method === 'POST') {
                if (!rateLimit(ip, 'login', 10, 60000)) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
                const body = await readJsonBody(request);
                const phone = normalizePhone(body.phone);
                const password = String(body.password || '');
                const user = await dbGet(`SELECT * FROM web_users WHERE phone = ?`, [phone]);
                if (!user) return json({ ok: false, error: 'Nomor HP belum terdaftar.' }, 401);
                if (user.is_blocked) return json({ ok: false, error: 'Akun diblokir. Hubungi admin.' }, 403);
                const ok = await verifyPassword(password, user.salt, user.password_hash);
                if (!ok) return json({ ok: false, error: 'Password salah.' }, 401);
                const token = await createSession(user.id);
                await dbRun(`UPDATE web_users SET last_login = ? WHERE id = ?`, [nowIso(), user.id]).catch(() => {});
                return json({ ok: true, token, user: publicUser(user) });
            }

            // ---------- 🟩 REQ-OWNER (2026-12-06 v9.70): LUPA KATA SANDI ----------
            // POST api/auth/forgot {phone} — user WAJIB mengirim No. HP yang
            // terdaftar di web. Bila terdaftar: 1 permintaan dibuat (tabel
            // web_lupapass, status WAITING) + SEMUA admin bot PPOB langsung
            // menerima notip berisi kata sandi user (OTOMATIS TAMPIL dari
            // kolom password_plain v9.69) + tombol "📤 Kirim Ulang Kata
            // Sandi" (adm:lupapass_send_<id>, router modules/ppob.js).
            // Permintaan ganda (masih WAITING) TIDAK mengirim notip lagi
            // (anti-spam) — frontend tetap masuk layar menunggu.
            if (route === 'auth/forgot' && method === 'POST') {
                if (!rateLimit(ip, 'forgot', 3, 60000)) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
                const body = await readJsonBody(request);
                const phone = normalizePhone(body.phone);
                if (!/^08\d{8,11}$/.test(phone)) return json({ ok: false, error: 'Nomor HP tidak valid. Gunakan format 08xxxxxxxxxx.' }, 400);
                const uLp = await dbGet(`SELECT * FROM web_users WHERE phone = ?`, [phone]);
                if (!uLp) return json({ ok: false, error: 'Nomor HP belum terdaftar. Silakan daftar terlebih dahulu.' }, 404);
                if (uLp.is_blocked) return json({ ok: false, error: 'Akun diblokir. Hubungi admin.' }, 403);
                // 🟩 FIX NOTIP (2026-12-09): permintaan yang MASIH WAITING tidak
                //   lagi membisukan percobaan berikutnya selamanya. Bila permintaan
                //   tertunda terakhir sudah lebih dari 5 MENIT, notip ke admin
                //   DIKIRIM ULANG (row sama — tombol "Kirim Ulang" tetap valid).
                //   Sebelumnya: bila notip pertama terlewat (mis. row tertinggal
                //   dari worker lama), SEMUA percobaan user berikutnya diam total
                //   — admin tidak pernah diberi tahu lagi (akar masalah "tidak
                //   ada notip ke admin"). Jarak < 5 menit = tetap senyap
                //   (anti-spam, user yang spam tombol tidak membanjiri admin).
                const LP_RESEND_MS = 5 * 60 * 1000;
                const waktuLp = wibNowStr();
                const dupLp = await dbGet(`SELECT * FROM web_lupapass WHERE user_id = ? AND status = 'WAITING' ORDER BY id DESC LIMIT 1`, [uLp.id]).catch(() => null);
                let lpReqId = 0, lpNeedNotip = true, lpDup = false;
                if (dupLp && dupLp.id) {
                    lpDup = true; lpReqId = dupLp.id;
                    lpNeedNotip = ((Date.now() - (dupLp.ts || 0)) > LP_RESEND_MS);
                    if (lpNeedNotip) { try { await dbRun(`UPDATE web_lupapass SET ts = ? WHERE id = ?`, [Date.now(), dupLp.id]); } catch (eTsLp) {} }
                } else {
                    const rLp = await dbRun(`INSERT INTO web_lupapass (user_id, phone, name, status, ip, ts, waktu) VALUES (?, ?, ?, 'WAITING', ?, ?, ?)`,
                        [uLp.id, uLp.phone, uLp.name || '', ip, Date.now(), waktuLp]);
                    lpReqId = (rLp && rLp.lastID) || 0;
                    // Pangkas otomatis — sisakan 200 permintaan terbaru (gate tiap 25
                    // insert agar hemat kuota tulis DO — pola sama dgn web_kunjungan).
                    try {
                        const lastIDLp = (rLp && rLp.lastID) || 0;
                        if (lastIDLp > 200 && lastIDLp % 25 === 0) await dbRun(`DELETE FROM web_lupapass WHERE id <= ?`, [lastIDLp - 200]);
                    } catch (eCapLp) { __warnKuota(eCapLp, 'pangkas web_lupapass'); }
                }
                // Notip ke SEMUA admin (awaited — cepat; gagal kirim tidak
                // menggagalkan permintaan user). Kata sandi otomatis tampil di
                // notip; bila user lama (password_plain kosong) admin tetap bisa
                // kirim — kata sandi BARU dibuat otomatis saat tombol diklik.
                if (lpNeedNotip) {
                    try {
                        const kbLp = { inline_keyboard: [[{ text: '📤 Kirim Ulang Kata Sandi', callback_data: 'adm:lupapass_send_' + lpReqId }]] };
                    const txtLp = '🔑 <b>LUPA KATA SANDI (WEB)</b>' + (lpDup ? ' <i>(dikirim ulang — permintaan masih tertunda)</i>' : '') + '\n\n' +
                        '👤 <b>Nama:</b> ' + escapeHtml(uLp.name || '-') + '\n' +
                        '📱 <b>No. HP:</b> <code>' + escapeHtml(uLp.phone) + '</code>\n' +
                        (uLp.password_plain
                            ? '🔑 <b>Kata Sandi:</b> <code>' + escapeHtml(uLp.password_plain) + '</code>\n'
                            : '⚠️ <b>Kata sandi lama tidak tercatat</b> (user lama) — klik tombol di bawah, kata sandi BARU dibuat otomatis.\n') +
                        '🕒 <b>Waktu:</b> ' + escapeHtml(waktuLp) + '\n' +
                        '📍 IP: <code>' + escapeHtml(ip) + '</code>\n\n' +
                        '👇 Klik tombol di bawah → kata sandi OTOMATIS tampil di halaman web user (user sedang menunggu).';
                        if (bot && bot.telegram && Array.isArray(adminIds) && adminIds.length) {
                            for (const adminId of adminIds) {
                                try { await bot.telegram.sendMessage(adminId, txtLp, { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kbLp }); }
                                catch (eN) { console.warn(__WK_TAG, 'notip lupa kata sandi GAGAL ke admin ' + adminId + ':', (eN && eN.message) || eN); }
                            }
                        } else {
                            console.warn(__WK_TAG, 'notip lupa kata sandi tidak terkirim — bot/adminIds belum siap');
                        }
                    } catch (eNotifLp) { console.warn(__WK_TAG, 'notip lupa kata sandi gagal:', (eNotifLp && eNotifLp.message) || eNotifLp); }
                }
                return json({ ok: true, waiting: true, dup: lpDup, resent: lpDup && lpNeedNotip, reqId: lpReqId });
            }
            // GET api/auth/forgot/status?phone=08xx — dipakai FRONTEND utk
            // POLLING (tiap 4 dtk) selama layar "menunggu admin" terbuka.
            // Bila admin sudah kirim (status SENT): response menyertakan
            // password_sent → halaman web menampilkan "Kata sandi anda adalah
            // ... Silakan login kembali." HANYA permintaan TERBARU per No. HP.
            if (route === 'auth/forgot/status' && method === 'GET') {
                if (!rateLimit(ip, 'forgotst', 40, 60000)) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
                const qPhone = normalizePhone((url.searchParams && url.searchParams.get('phone')) || '');
                if (!/^08\d{8,11}$/.test(qPhone)) return json({ ok: true, status: 'NONE' });
                const rowLp = await dbGet(`SELECT * FROM web_lupapass WHERE phone = ? ORDER BY id DESC LIMIT 1`, [qPhone]).catch(() => null);
                if (!rowLp) return json({ ok: true, status: 'NONE' });
                if (rowLp.status === 'SENT' && rowLp.password_sent) return json({ ok: true, status: 'SENT', password: rowLp.password_sent });
                return json({ ok: true, status: rowLp.status || 'WAITING' });
            }

            // ---------- Berikut wajib login ----------
            const token = bearerToken(request);
            const authUser = await getUserByToken(token);
            if (route === 'auth/logout' && method === 'POST') {
                if (token) { try { await dbRun(`DELETE FROM web_sessions WHERE token = ?`, [token]); } catch (e) {} }
                return json({ ok: true });
            }
            if (!authUser || authUser.blocked) return json({ ok: false, error: 'Sesi berakhir. Silakan masuk kembali.' }, 401);
            const user = authUser;

            if (route === 'me' && method === 'GET') {
                return json({ ok: true, user: publicUser(user) });
            }
            if (route === 'catalog' && method === 'GET') {
                const cfg = await getWebConfig();
                const catalog = await getCatalog();
                return json({ ok: true, enabled: cfg.on, categories: catalog, promo: cfg.promo });
            }
            // 🟩 REQ-OWNER (2026-12-03 v2): INFORMASI — web HANYA menampilkan
            //   SATU info TERBARU (item pertama). Info baru otomatis MENGGANTIKAN
            //   info lama (tidak menumpuk ke bawah).
            if (route === 'info' && method === 'GET') {
                const rows = await dbAll(`SELECT id, text, sender, created_at FROM web_info ORDER BY id DESC LIMIT 1`);
                return json({ ok: true, items: rows });
            }
            // 🟩 REQ-OWNER (2026-12-03 v2): LIVE CHAT CS — user web kirim pesan
            //   ke CS langsung dari web; admin balas dari bot Telegram (tombol
            //   "💬 Balas Chat Web" di notip). Riwayat chat tersimpan per user.
            if (route === 'cs' && method === 'GET') {
                const rows = await dbAll(`SELECT id, sender, text, created_at FROM web_cs WHERE user_id = ? ORDER BY id DESC LIMIT 60`, [user.id]);
                return json({ ok: true, messages: rows.slice().reverse() });
            }
            if (route === 'cs' && method === 'POST') {
                if (!rateLimit(ip, 'cs', 30, 60000)) return json({ ok: false, error: 'Terlalu banyak pesan. Coba lagi nanti.' }, 429);
                const body = await readJsonBody(request);
                const text = String(body.text || '').trim().slice(0, 700);
                if (!text) return json({ ok: false, error: 'Pesan kosong.' }, 400);
                const r = await dbRun(`INSERT INTO web_cs (user_id, sender, text) VALUES (?, 'user', ?)`, [user.id, text]);
                const row = await dbGet(`SELECT id, sender, text, created_at FROM web_cs WHERE id = ?`, [r.lastID]);
                // 🟩 REQ-OWNER (2026-12-04 v7): BALASAN OTOMATIS — SEKARANG tiap
                //   chat dijawab greeting 2 baris otomatis, maksimal 1x PER JAM
                //   per user: penanda epoch ms greeting terakhir disimpan di
                //   bot_settings (webcs_greet_<id>). Chat pertama = langsung
                //   digreet; chat lagi < 1 jam = tidak di-spam; >= 1 jam =
                //   digreet lagi. Tanpa aksi manual admin di bot.
                let autoGreetNote = '';
                try {
                    const gKey = 'webcs_greet_' + user.id;
                    const gRow = await dbGet(`SELECT value FROM bot_settings WHERE key = ?`, [gKey]);
                    const gLast = gRow ? (parseInt(gRow.value, 10) || 0) : 0;
                    if (Date.now() - gLast >= 3600000) {
                        await dbRun(`INSERT INTO web_cs (user_id, sender, text) VALUES (?, 'cs', ?)`, [user.id, CS_WEB_GREETING]);
                        await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, type) VALUES (?, ?, 'text')`, [gKey, String(Date.now())]);
                        autoGreetNote = '\n🤖 <b>Balasan otomatis terkirim ke user:</b>\n<i>' + escapeHtml(CS_WEB_GREETING) + '</i>';
                    }
                } catch (eGreet) {}
                // 🟩 REQ-OWNER (2026-12-03 v4.5): daftar 10 ANGKA DIHAPUS
                //   (permintaan owner "jangan 10 angka") — tinggal 1 tombol
                //   ANGKA "1" = balasan otomatis (teks = CS_QUICK_REPLIES di
                //   modules/ppob.js, handler adm:cswebquick_<id>_1). Tombol
                //   "💬 Balas Chat Web" (ketik manual) TETAP ADA.
                try {
                    const kb = { inline_keyboard: [
                        [{ text: '1', callback_data: 'adm:cswebquick_' + user.id + '_1' }],
                        [{ text: '💬 Balas Chat Web', callback_data: 'adm:cswebreply_' + user.id }],
                    ] };
                    for (const adminId of (Array.isArray(adminIds) ? adminIds : [])) {
                        try {
                            await bot.telegram.sendMessage(adminId,
                                '💬 <b>LIVE CHAT WEB — Pesan Baru</b>\n\n' +
                                '👤 <b>' + escapeHtml(user.name || 'Pengguna Web') + '</b>\n' +
                                '📱 <code>' + escapeHtml(user.phone) + '</code> • 🆔 <code>W' + user.id + '</code>\n' +
                                '💬 <b>Pesan:</b>\n' + escapeHtml(text) + autoGreetNote,
                                { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: kb });
                        } catch (eN) {}
                    }
                } catch (eNotif) { console.warn(__WK_TAG, 'notif CS gagal:', (eNotif && eNotif.message) || eNotif); }
                return json({ ok: true, message: row });
            }
            // 🟩 REQ-OWNER (2026-12-03 v4.3): riwayat transaksi user — HANYA 10
            //   TERBARU, dan transaksi lebih tua dari 30 HARI otomatis DIHAPUS
            //   (pembersihan global semua user di-gate maks. sekali per jam).
            if (route === 'orders' && method === 'GET') {
                const nowClean = Date.now();
                if (nowClean - lastWebOrdersClean > 3600000) {
                    lastWebOrdersClean = nowClean;
                    try { await dbRun(`DELETE FROM web_orders WHERE created_at < ${WEB_ORDERS_MAX_AGE_SQL}`); } catch (eClean) {}
                }
                const rows = await dbAll(`SELECT * FROM web_orders WHERE user_id = ? AND created_at >= ${WEB_ORDERS_MAX_AGE_SQL} ORDER BY id DESC LIMIT 10`, [user.id]);
                return json({ ok: true, orders: rows.map(o => publicOrder(o)) });
            }
            if (route === 'orders' && method === 'POST') {
                if (!rateLimit(ip, 'order', 20, 60000)) return json({ ok: false, error: 'Terlalu banyak pesanan. Coba lagi nanti.' }, 429);
                const cfg = await getWebConfig();
                if (!cfg.on) return json({ ok: false, error: 'Toko web sedang nonaktif. Hubungi admin.' }, 503);
                const body = await readJsonBody(request);
                const result = await createPurchaseOrder(user, parseInt(body.product_id, 10), body.destination, body.pay_with === 'saldo' ? 'saldo' : 'qris');
                if (result.error) return json({ ok: false, error: result.error }, 400);
                return json({ ok: true, order: publicOrder(result.order) });
            }
            if (route === 'topup' && method === 'POST') {
                if (!rateLimit(ip, 'topup', 10, 60000)) return json({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
                const cfg = await getWebConfig();
                if (!cfg.on) return json({ ok: false, error: 'Toko web sedang nonaktif. Hubungi admin.' }, 503);
                const body = await readJsonBody(request);
                const result = await createTopupOrder(user, Number(body.amount));
                if (result.error) return json({ ok: false, error: result.error }, 400);
                return json({ ok: true, order: publicOrder(result.order) });
            }
            // orders/<id> & orders/<id>/cancel
            const mOrder = route.match(/^orders\/(\d+)(\/cancel)?$/);
            if (mOrder) {
                const orderId = parseInt(mOrder[1], 10);
                const order = await getOrderId(orderId);
                if (!order || order.user_id !== user.id) return json({ ok: false, error: 'Pesanan tidak ditemukan.' }, 404);
                if (mOrder[2] === '/cancel') {
                    if (method !== 'POST') return json({ ok: false, error: 'Metode tidak diizinkan.' }, 405);
                    if (order.status !== 'WAITING_PAYMENT') return json({ ok: false, error: 'Pesanan tidak bisa dibatalkan (sudah diproses/dibayar).' }, 400);
                    try { await __impl.gwCancel(order.invoice_id, order.gateway); } catch (e) {}
                    await updateOrder(order.id, { status: 'CANCELLED', message: 'Dibatalkan oleh user.' });
                    return json({ ok: true, order: publicOrder(await getOrderId(order.id)) });
                }
                if (method !== 'GET') return json({ ok: false, error: 'Metode tidak diizinkan.' }, 405);
                // SETIAP poll menajakan 1 langkah state machine
                const advanced = await advanceOrder(order, user.phone);
                return json({ ok: true, order: publicOrder(advanced || order), saldo: (await dbGet(`SELECT saldo FROM web_users WHERE id = ?`, [user.id])).saldo });
            }

            return json({ ok: false, error: 'API tidak dikenali: ' + route }, 404);
        } catch (e) {
            console.error(__WK_TAG, 'handler error:', (e && e.stack) || e);
            // 🟩 v9.66: pesan ramah saat kuota tulis DO habis (bukan jejak teknis)
            if (__kuotaHabis(e)) {
                return json({ ok: false, maintenance: true, error: 'Sistem sedang pemeliharaan singkat (batas harian platform). Halaman & katalog tetap bisa dilihat — fitur tulis (login/order) menyusul otomatis.' }, 503);
            }
            // 🟩 v9.68: error "DB webkuota belum dibuka" (DO boot saat kuota
            //   habis) ikut pesan ramah — dulu jejak teknis mentah tampil ke
            //   user (HTTP 500 "DB webkuota belum dibuka"). DB pulih OTOMATIS
            //   (anti-latch v9.68) begitu kuota reset 07:00 WIB.
            if (__dbDown(e)) {
                return json({ ok: false, maintenance: true, error: 'Database toko sedang tidak bisa diakses (batas harian platform Cloudflare). Halaman & katalog tetap bisa dilihat; login/daftar/order/topup pulih OTOMATIS paling lambat jam 07:00 WIB — mohon coba lagi nanti.' }, 503);
            }
            return json({ ok: false, error: (e && e.message) || 'Kesalahan server' }, 500);
        }
    }

    // ======================================================
    // HALAMAN WEB (SPA — HTML/CSS/JS inline)
    // 🟩 REVISI 1.2: tampilan bergaya APLIKASI (referensi Orderkuota):
    //    tema terang teal, header "Hai, <nama>", saldo card, quick actions,
    //    banner promo berputar, grid tile "Best Seller" & "Kemitraan"
    //    (v3.8: grid "Kemitraan" DIPULIHKAN atas permintaan owner),
    //    bottom navigation (Beranda/Transaksi/Info/Akun).
    // 🟩 REVISI 1.3: tile "Masa Aktif" dipindah TEPAT DI SEBELAH tile XL
    //    di grid Best Seller (urutan sama seperti aplikasi Orderkuota).
    // Catatan: JS client sengaja TIDAK memakai backtick/template literal.
    // ======================================================
    function buildPageHtml(storeOverride, versiOverride) {
        // 🟩 REVISI 1.2: storeOverride = nama toko dari getWebConfig() (override DB
        //   'nama_store' via /namatoko) — fallback NAMA_STORE dari seting.json.
        const __storeRaw = String(storeOverride || NAMA_STORE || 'WebKuota');
        const storeName = escapeHtml(__storeRaw);
        /* 🟩 rev.12: inisial huruf toko DIGANTI logo aplikasi ASLI —
           header kini merender <img class="hlogo" src="/icon-192.png?v=18">. */
        // 🟩 REQ-OWNER (2026-12-03 v2): footer VERSI otomatis — teks awal footer HTML
        //   sudah diisi versi bot asli (mis. v9.27) langsung dari server.
        const __shortNm = (__storeRaw.split(/\s+[Xx\u00d7]\s+/)[0].trim() || 'TOKOPULSA');
        const footerText = '\u00a9 COPYRIGHT ' + new Date().getFullYear() + ' \u2014 ' + escapeHtml(__shortNm) + (versiOverride ? (' VERSI ' + escapeHtml(versiOverride)) : '');
        let __page = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#EEF2FB">
<!-- 🟩 WEB-SEPERTI-APLIKASI (2027-01-01, REQ-OWNER "tampilan web disamakan
     dengan aplikasi"): theme-color kini #EEF2FB TERANG persis seperti bar
     status aplikasi — bilah alamat Chrome di HP ikut terang senada splash
     aplikasi, bukan biru gelap lagi. -->
<!-- 🟩 REQ-OWNER (2027-01-01): penanda mode APLIKASI (APK Android, UA
     "TokoPulsaAPK") — dipasang SEBELUM CSS supaya gaya khusus APK
     (icon lebih kecil, html[data-apk]) aktif sejak paint pertama. -->
<script>try{if(navigator.userAgent&&navigator.userAgent.indexOf('TokoPulsaAPK')>-1){document.documentElement.setAttribute('data-apk','1')}}catch(e){}</script>
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=18">
<link rel="icon" href="/icon-192.png?v=18" sizes="192x192" type="image/png">
<link rel="icon" href="/icon-512.png?v=18" sizes="512x512" type="image/png">
<title>` + storeName + ` — Beli Pulsa, Kuota & PPOB</title>
<style>
:root{--t1:#2E7BFF;--t2:#0F5BE0;--t3:#1D6FF2;--tdk:#0B47B8;--bg:#EEF2FB;--card:#ffffff;--line:#DCE4F2;--txt:#1B2B4B;--mut:#7C8AA5;--err:#d64545}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;background:var(--bg);color:var(--txt);min-height:100vh;display:flex;justify-content:center}
/* 🟩 WEB-SEPERTI-APLIKASI (2027-01-01): latar luar kolom app kini #EEF2FB
   senada aplikasi (dulu #E3E9F4 abu kebiruan — di layar lebar beda rasa). */
/* 🟩 PWA-APP MODE (2026-12-11) — rasa aplikasi asli:
   tanpa zoom double-tap (touch-action), tanpa bounce/pull-to-refresh browser
   (overscroll), teks UI tak bisa diseleksi (kecuali input & chat), gambar
   tidak bisa di-drag, tinggi layar pakai dvh, header menembus status bar
   (safe-area) saat standalone, font input 16px (anti auto-zoom iOS).
   🟩 REFRESH MODE APLIKASI (2026-12-11): pull-to-refresh browser TETAP
   dimatikan, tapi diganti sistem refresh milik aplikasi sendiri — tombol ⟳
   di header + indikator tarik-turun #ptr + auto-refresh saat kembali ke
   aplikasi (lihat fungsi appRefresh() di bagian JS). */
html{overscroll-behavior:none}
body{min-height:100dvh;overscroll-behavior:none;touch-action:manipulation;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
img{-webkit-user-drag:none}
input,select,textarea{user-select:text;-webkit-user-select:text}
.bub{user-select:text;-webkit-user-select:text}
.chips{scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
#app{width:100%;max-width:480px;min-height:100vh;min-height:100dvh;background:var(--bg);display:flex;flex-direction:column;box-shadow:0 0 34px rgba(0,0,0,.10)}
header{position:sticky;top:0;z-index:20;background:var(--bg);color:var(--txt);padding:calc(12px + env(safe-area-inset-top)) 14px 12px;display:flex;align-items:center;gap:10px}
/* 🟩 rev.12: logo header = IMG ikon aplikasi asli (rounded, spt di homescreen) */
.hlogo{width:38px;height:38px;border-radius:12px;box-shadow:0 2px 7px rgba(8,20,60,.30);flex:none}
.hmid{flex:1;min-width:0}
.hgreet{font-size:14.5px;font-weight:800;color:var(--txt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hstore{font-size:10.5px;opacity:1;color:var(--mut);font-weight:700;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hacts{display:flex;gap:8px}
.hbtn{width:36px;height:36px;border-radius:50%;border:none;background:#DDE8FB;color:#1D6FF2;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
/* 🟩 REFRESH MODE APLIKASI (2026-12-11): gelembung indikator tarik-turun —
   muncul di bawah header saat layar digeser ke bawah dari posisi paling atas,
   memutar saat memuat, lalu hilang. Seperti indikator refresh aplikasi asli. */
#ptr{position:fixed;top:calc(68px + env(safe-area-inset-top));left:50%;width:34px;height:34px;margin-left:-17px;border-radius:50%;background:#fff;box-shadow:0 3px 14px rgba(8,20,60,.25);display:none;align-items:center;justify-content:center;z-index:45;opacity:0;pointer-events:none;transition:opacity .15s}
#ptr .pspin{width:18px;height:18px;border:2.5px solid #D7E6FA;border-top-color:var(--t3);border-radius:50%;animation:sp 1s linear infinite}
#ptr.on{display:flex;opacity:1}
.hbtn svg{color:currentColor}
main{flex:1;padding:0 14px;min-height:320px}
.hero{background:transparent;margin:0 -14px 2px;padding:4px 14px 24px}
.saldo-card{background:#fff;border-radius:28px;box-shadow:0 2px 10px rgba(27,43,75,.08);padding:16px 18px;display:flex;align-items:center;justify-content:space-between;gap:10px}
.s-lab{font-size:12px;color:var(--mut);font-weight:800;letter-spacing:.6px}
.s-amt{font-size:17px;font-weight:900;color:#1B2B4B}
.qa-row{display:flex;background:#fff;border-radius:26px;padding:15px 8px;margin-top:10px;box-shadow:0 2px 10px rgba(27,43,75,.07)}
/* 🟩 TAMPILAN BARU (2027-01-01): tema tunggal sesuai screenshot owner —
   latar gradien biru penuh, kartu putih membulat, tile biru muda #DBE9FC
   dengan ikon biru #1668E8, aksen oranye & kuning. Sistem 30 tema DIHAPUS. */
.qa2{flex:1;display:flex;flex-direction:column;align-items:center;gap:7px;cursor:pointer;background:none;border:none;font-family:inherit;min-width:0}
.qa-ic{width:56px;height:56px;border-radius:18px;background:#DCE7FA;color:#1D6FF2;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(27,43,75,.08);transition:transform .12s ease}
.qa2:active .qa-ic{transform:scale(.93)}
.qa2 .lbl{font-size:11px;font-weight:700;color:var(--qa-lab,var(--txt));line-height:1.25;text-align:center;word-break:break-word}
/* 🟩 REQ-OWNER (2026-12-03 v3.8): karosel DISEDERHANAKAN jadi 720x210 (sama
   dgn banner GERBANG) — permintaan owner "jadi sama 720x210 tapi tetep
   kelihatan jangan terpotong semuanya": SEMUA konten slide (tag/judul/
   subjudul/pill/deretan logo/baut) dipertahankan 100% — disusun ulang lebih
   ringkas di atas bg gradient senada, BUKAN di-crop.
   (pelajaran v2: object-fit:cover memotong ±36% bagian bawah; v3.6 hanya
   memangkas area kosong 720x380→720x344; v3.8: re-komposisi penuh 720x210.) */
.ban{position:relative;border-radius:20px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 3px 12px rgba(27,43,75,.12)}
.ban .bs{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:16px 64px 16px 18px;opacity:0;transition:opacity .55s;background:linear-gradient(135deg,#2E7BFF 0%,#0F5BE0 100%)}
.ban .bs::before{content:'';position:absolute;right:-34px;top:-44px;width:150px;height:150px;border-radius:50%;background:rgba(255,255,255,.12)}
.ban .bs::after{content:'';position:absolute;right:26px;bottom:-64px;width:130px;height:130px;border-radius:50%;background:rgba(255,212,0,.20)}
.ban .bs.on{opacity:1}
.bs .b1{font-size:22px;font-weight:900;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.20);letter-spacing:.4px;position:relative;z-index:1}
.bs .byl{color:#FFD400;font-style:italic}
.bs .b2{position:relative;z-index:1;max-width:78%}
.bs .bper{display:inline-flex;align-items:center;gap:5px;margin-top:9px;background:#FFD400;color:#0A3BBF;font-size:10px;font-weight:900;padding:4px 10px;border-radius:99px;width:max-content;position:relative;z-index:1}
.bs .b2{font-size:12px;color:rgba(255,255,255,.93);margin-top:5px;font-weight:700}
/* 🟩 REQ-OWNER (2026-12-03): tile operator LOGO ASLI — tile putih + logo contain */
.tb.optb{background:#fff;border:1px solid var(--line)}
.opimg{width:78%;height:78%;object-fit:contain;display:block}
/* 🟩 REQ-OWNER (2026-12-03): banner gambar di GERBANG (halaman login) */
/* 🟩 REQ-OWNER (2026-12-03 v3.6): banner GERBANG dipendekkan SEDIKIT —
   720x380 → 720x210: teks hanya di baris 145-336, area gradient kosong
   atas/bawah di-crop langsung di data-URI (semua teks tetap utuh terlihat). */
.aban{display:block;width:100%;aspect-ratio:720/210;height:auto;object-fit:cover;object-position:center;margin-top:16px;border-radius:16px;box-shadow:0 10px 26px rgba(8,20,60,.24)}
/* 🟩 REQ-OWNER (2026-12-03 v3): titik karosel pindah ke KANAN-ATAS — dulu di
   kiri-bawah menutupi logo game/operator/e-wallet di bagian bawah gambar.
   Pil gelap transparan tetap terlihat jelas di slide terang & gelap. */
.dots{position:absolute;right:16px;top:14px;display:flex;gap:5px;z-index:2;background:rgba(8,20,60,.28);padding:5px 8px;border-radius:99px;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.dots i{width:6px;height:6px;border-radius:99px;background:rgba(255,255,255,.45)}
.dots i.on{background:#fff;width:15px}
.sect{display:flex;align-items:center;justify-content:space-between;margin:14px 2px 8px}
.sect h2{font-size:17px;font-weight:800;margin-bottom:0}
.pill{border:1.5px solid var(--t3);color:var(--t3);background:#fff;font-size:10px;font-weight:800;padding:4px 10px;border-radius:99px;letter-spacing:.4px}
/* 🟩 REVISI 3.3 (v9.96) — pemisah garis berlabel antar grup kategori di Beranda:
   label kecil + badge jumlah + garis tipis memudar (beda dgn .sect lama). */
.sdiv{display:flex;align-items:center;gap:9px;margin:16px 2px 9px}
.sdiv .sdl{font-size:16px;font-weight:800;white-space:nowrap}
.sdiv .sdn{background:var(--t3);color:#fff;font-size:9.5px;font-weight:800;min-width:20px;padding:2.5px 7px;border-radius:99px;text-align:center;letter-spacing:.3px}
.sdiv .sdline{flex:1;height:2px;border-radius:2px;background:linear-gradient(90deg,var(--line) 0%,var(--line) 55%,transparent 100%);min-width:26px}
/* 🟩 REVISI 3.2 (v9.95) — REQ-OWNER: "perbaris 5 jangan 4" — grid makin kompak.
   🟩 REVISI 3.4 (v9.97) — REQ-OWNER (2026-12-11): "grid perbaris 4 jangan 5,
   rapih tanpa slot kosong". Grid → FLEX wrap rata TENGAH: tepat 4 tile per
   baris (lebar tile = (100% - 3 gap kolom)/4); baris terakhir yang tidak
   penuh otomatis di-center, jadi tidak ada ruang kosong menyolok di kanan. */
.grid{display:flex;flex-wrap:wrap;justify-content:center;gap:14px 5px;padding:2px 0 6px}
.tile{width:calc((100% - 15px)/4);display:flex;flex-direction:column;align-items:center;cursor:pointer;min-width:0}
.tile:active{transform:scale(.96)}
.tb{width:60px;height:60px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;color:#1D6FF2;box-shadow:0 2px 8px rgba(27,43,75,.08)}
.btx{min-width:32px;height:26px;padding:0 6px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;letter-spacing:.3px}
/* label tile: warna dari tema (--tile-lab) + rapi: max 2 baris dgn tinggi baris
   tetap supaya semua baris grid sejajar rata (tidak ada label menjulur). */
.tl{font-size:11px;font-weight:700;color:var(--tile-lab,var(--txt));margin-top:5px;text-align:center;line-height:1.25;max-width:76px;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card{background:var(--card);border-radius:22px;padding:16px;margin-top:12px;box-shadow:0 2px 10px rgba(27,43,75,.07)}
h2{font-size:15.5px;margin-bottom:8px;font-weight:800}
.mut{color:var(--mut);font-size:12.5px;line-height:1.55}
.hero .mut,.authhero .mut,.atag{color:var(--mut)}
input,select{width:100%;background:#fff;border:1.5px solid var(--line);border-radius:12px;color:var(--txt);padding:12px 14px;font-size:16px;outline:none;margin-top:6px;font-family:inherit}
input:focus{border-color:var(--t3)}
label{font-size:12px;color:var(--mut);font-weight:700;letter-spacing:.3px;display:block;margin-top:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;width:100%;border:none;border-radius:14px;padding:13px;font-size:15px;font-weight:800;cursor:pointer;margin-top:14px;background:var(--t3);color:#fff;font-family:inherit;box-shadow:0 4px 12px rgba(29,111,242,.25)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.btn.ghost{background:#fff;border:1.5px solid var(--t3);color:var(--t3);box-shadow:none}
.btn.small{width:auto;padding:9px 16px;font-size:12.5px;border-radius:12px;margin-top:0}
.tabs{display:flex;gap:6px;background:#DBE9FC;border-radius:13px;padding:4px;margin-bottom:6px}
.tabs button{flex:1;border:none;background:transparent;color:var(--mut);padding:10px;border-radius:10px;font-weight:800;font-size:13.5px;cursor:pointer;font-family:inherit}
.tabs button.on{background:var(--t3);color:#fff}
.chips{display:flex;gap:8px;overflow-x:auto;padding:2px 0 8px}
.chip{white-space:nowrap;border:1.5px solid var(--line);background:#fff;color:var(--mut);border-radius:99px;padding:8px 14px;font-size:12.5px;font-weight:700;cursor:pointer}
.chip.on{background:var(--t3);color:#fff;border-color:var(--t3)}
.subh{display:flex;align-items:center;gap:10px;margin:16px 0 10px}
.backbtn{width:36px;height:36px;border-radius:12px;border:1.5px solid var(--line);background:#fff;color:var(--t3);display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.subt{font-size:17px;font-weight:800}
.prod{background:#fff;border:1px solid var(--line);border-radius:14px;padding:13px 14px;margin-bottom:10px;display:flex;justify-content:space-between;gap:10px;align-items:center;cursor:pointer;box-shadow:0 1px 5px rgba(12,42,110,.05)}
.prod:active{border-color:var(--t3)}
.prod .nm{font-size:14px;font-weight:700}
.prod .ds{font-size:11.5px;color:var(--mut);margin-top:3px;line-height:1.4}
.price{text-align:right;white-space:nowrap}
.price b{font-size:14px;color:var(--t3)}
.price s{display:block;font-size:11px;color:var(--err)}
.promo-badge{display:inline-block;background:#e2574c;color:#fff;font-size:9.5px;font-weight:800;border-radius:6px;padding:2px 6px;margin-top:3px}
/* 🟩 v9.59: CSS .gangguan-badge/.gangguan-legend DIHAPUS (tanda gangguan tidak ada lagi). */
/* 🟩 REQ-OWNER (2026-12-03): feed INFORMASI gaya percakapan (info terbaru tersemat di atas) */
.chat{display:flex;gap:10px;margin-bottom:12px;align-items:flex-start}
.chat .av{width:38px;height:38px;border-radius:50%;background:linear-gradient(160deg,var(--t1),var(--t2));color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:15px;flex:none;box-shadow:0 3px 8px rgba(22,104,232,.25)}
.chat .bub{background:#fff;border:1px solid var(--line);border-radius:4px 14px 14px 14px;padding:10px 12px;font-size:15px;line-height:1.6;box-shadow:0 1px 5px rgba(12,42,110,.05);min-width:0;flex:1;word-break:break-word}
.chat .meta{font-size:10px;color:var(--mut);margin-top:6px;font-weight:700;display:flex;align-items:center;gap:6px}
.chat.new .bub{border:1.5px solid var(--t3);background:#F0F6FE}
.pinned{display:inline-block;background:var(--t3);color:#fff;font-size:8.5px;font-weight:800;border-radius:6px;padding:2px 7px;letter-spacing:.5px}
/* 🟩 REQ-OWNER (2026-12-03 v2): tombol MATA — sembunyikan/tampilkan saldo */
.s-eye{width:34px;height:34px;border-radius:50%;border:none;background:#DDEBFC;color:var(--t3);display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.s-eye:active{background:#C6DCF8}
/* 🟩 REQ-OWNER (2026-12-03 v2): LIVE CHAT CS — tombol melayang + gelembung chat */
/* 🟩 REQ-OWNER (2026-12-10): tombol melayang CS BULAT (.csfab) DIHAPUS TOTAL —
   CS cukup lewat "Live Chat CS (Web)" & "Hubungi CS via WhatsApp" di tab Info. */
/* 🟩 REQ-OWNER (2026-12-03 v4.0): LIVE CHAT CS gaya TELEGRAM — layar PENUH
   ("pull layar": tarik ke BAWAH untuk menutup), header teal + status online,
   latar pola, gelembung chat sisi kanan/kiri dgn jam di dalam gelembung,
   bar input pill + tombol kirim bulat (ikon pesawat kertas). */
/* 🟩 REQ-OWNER (2026-12-04 v7): tema chat CS gaya TELEGRAM — wallpaper
   gradasi teal + ornamen doodle bintang/hati/gelombang (SVG inline, tidak
   polos lagi), gelembung keluar hijau Telegram dgn teks gelap + centang
   hijau, chip tanggal gelap transparan, composer pil melayang. */
.cschat{position:fixed;inset:0;left:50%;width:100%;max-width:480px;z-index:60;display:flex;flex-direction:column;transform:translate(-50%,100%);visibility:hidden;transition:transform .30s cubic-bezier(.22,.9,.30,1),visibility .30s;box-shadow:0 0 34px rgba(0,0,0,.18);background-color:#CFE0FA;background-image:url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='170'%20height='170'%20viewBox='0%200%20170%20170'%3E%3Cg%20fill='none'%20stroke='%23ffffff'%20stroke-opacity='.13'%20stroke-width='2.2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='M28,26l4,8,9,1-6,6,1,9-8-4-8,4,1-9-6-6,9-1z'/%3E%3Cpath%20d='M132,22c-4,0-7,3-7,7,0,5,7,11,7,11s7-6,7-11c0-4-3-7-7-7z'/%3E%3Ccircle%20cx='86'%20cy='64'%20r='9'/%3E%3Cpath%20d='M30,96q10,-12,20,0t20,0'/%3E%3Cpath%20d='M118,92l7,14,15,2-11,11,3,15-14-7-14,7,3-15-11-11,15-2z'/%3E%3Ccircle%20cx='67'%20cy='149'%20r='11'/%3E%3Cpath%20d='M148,140l10,-10M148,130l10,10'/%3E%3C/g%3E%3Cg%20fill='%23ffffff'%20fill-opacity='.10'%3E%3Ccircle%20cx='12'%20cy='118'%20r='6'/%3E%3Cpath%20d='M160,56l3,7,7,1-5,5,1,7-6-3-6,3,1-7-5-5,7-1z'/%3E%3C/g%3E%3C/svg%3E"),radial-gradient(120% 90% at 12% 6%,rgba(255,255,255,.50),rgba(255,255,255,0) 55%),radial-gradient(110% 80% at 88% 96%,rgba(255,255,255,.30),rgba(255,255,255,0) 60%),linear-gradient(168deg,#9CC4F8 0%,#E4F0FE 52%,#BFD8F8 100%);background-size:170px 170px,auto,auto,auto}
.cschat.open{transform:translate(-50%,0);visibility:visible}
.cshead{position:relative;z-index:2;background:linear-gradient(95deg,var(--t1),var(--t2));color:#fff;padding:14px 12px 10px;display:flex;align-items:center;gap:10px;flex:none;touch-action:none;cursor:grab;box-shadow:0 2px 10px rgba(8,20,60,.22)}
.cshead .grab{position:absolute;top:5px;left:50%;transform:translateX(-50%);width:44px;height:4px;border-radius:99px;background:rgba(255,255,255,.45)}
.csback{width:34px;height:34px;border-radius:50%;border:none;background:rgba(255,255,255,.16);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.csav{width:42px;height:42px;border-radius:50%;background:linear-gradient(160deg,#4D9BF5,#1668E8);color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900;flex:none;box-shadow:0 2px 6px rgba(0,0,0,.20);border:2px solid rgba(255,255,255,.85)}
.cshn{flex:1;min-width:0}
.cshn b{display:block;font-size:15px;font-weight:800;letter-spacing:.2px}
.cstt{display:flex;align-items:center;gap:5px;font-size:11px;color:rgba(255,255,255,.92);margin-top:1px}
.cstt i{width:7px;height:7px;border-radius:99px;background:#4ade80;display:inline-block}
.csbody{flex:1;overflow-y:auto;padding:14px 12px 10px;display:flex;flex-direction:column}
.csday{text-align:center;margin:4px 0 12px}
.csday span{display:inline-block;max-width:92%;background:rgba(8,20,60,.34);color:#fff;font-size:10.5px;font-weight:800;padding:4px 12px;border-radius:99px;letter-spacing:.3px;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);box-shadow:0 1px 4px rgba(0,0,0,.10)}
.tmsg{max-width:82%;padding:8px 11px 5px;font-size:13.5px;line-height:1.55;word-break:break-word;box-shadow:0 1px 2px rgba(8,20,60,.14)}
.tmsg.c{align-self:flex-start;background:#fff;color:var(--txt);border-radius:4px 16px 16px 16px;margin-bottom:9px}
.tmsg.u{align-self:flex-end;background:linear-gradient(160deg,#DDEBFC,#C6DDF8);color:#0F3E8C;border-radius:16px 4px 16px 16px;margin-bottom:9px;box-shadow:0 1px 2px rgba(20,70,160,.18)}
.tmt{font-size:9px;text-align:right;opacity:.7;margin-top:3px;font-weight:700}
.tmsg.u .tmt{opacity:.9;color:#2E6FD6}
.ttick{font-weight:800;letter-spacing:1px;color:#2E86F5}
.csinpbar{flex:none;display:flex;align-items:center;gap:9px;background:linear-gradient(180deg,rgba(233,244,240,0),rgba(228,243,238,.92) 42%);border-top:none;padding:14px 10px calc(10px + env(safe-area-inset-bottom))}
.csinpbar input{flex:1;margin-top:0;border-radius:22px;background:#fff;border:1.5px solid rgba(255,255,255,.9);padding:12px 16px;font-size:14.5px;box-shadow:0 2px 10px rgba(10,30,100,.12)}
.csinpbar input:focus{border-color:var(--t3)}
.cssend{width:46px;height:46px;border-radius:50%;border:none;background:linear-gradient(160deg,var(--t1),var(--t2));color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none;box-shadow:0 5px 14px rgba(22,104,232,.35)}
/* 🟩 REQ-OWNER (2026-12-03 v4.5): banner profil Akun masih dianggap POLOS
   (v4.2 transparan = tampil kosong). Tetap KOTAK (tanpa lengkung/sudut
   bulat) tapi kini berisi DESAIN: gradasi teal senada header atas
   (#2E86F5→#1668E8) penuh lebar layar, ornamen lingkaran lembut, avatar di
   tengah dgn ring putih, nama & nomor putih di dalam banner. Kartu channel
   Telegram (v4.1) tetap dihapus (v4.2). */
.profbanner{position:relative;overflow:hidden;margin:12px -14px 0;background:#fff;border-radius:24px;box-shadow:0 2px 10px rgba(27,43,75,.08);padding:22px 15px 18px;text-align:center;color:var(--txt)}
.profbanner::before,.profbanner::after{content:'';position:absolute;border-radius:50%;background:rgba(255,255,255,.10)}
.profbanner::before{width:130px;height:130px;top:-48px;left:-38px;background:rgba(29,111,242,.06)}
.profbanner::after{width:180px;height:180px;bottom:-84px;right:-56px;background:rgba(29,111,242,.05)}
.profbanner h2{margin-bottom:2px;color:var(--txt)}
.profbanner .mut{color:var(--mut)}
.profbanner .avatar{position:relative;z-index:1;width:76px;height:76px;font-size:32px;border:3px solid rgba(255,255,255,.92);box-shadow:0 4px 12px rgba(0,0,0,.18)}
.profbanner h2,.profbanner .mut{position:relative;z-index:1}
/* 🟩 REQ-OWNER (2026-12-04): wordmark TOKOPULSA (PNG transparan) di banner
   profil + jam & tanggal live (hari, tanggal, bulan, tahun — WIB). */
.pblogo{display:block;width:min(250px,72%);height:auto;margin:0 auto 8px;filter:drop-shadow(0 4px 10px rgba(8,20,60,.28))}
.nouser{display:inline-flex;align-items:center;gap:6px;margin:6px auto 2px;background:#DDE8FB;border:1px solid rgba(29,111,242,.22);border-radius:999px;padding:6px 14px;color:#1D6FF2;font-size:12.5px;font-weight:700;font-family:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s ease,background .12s ease}
.nouser:active{transform:scale(.96);background:#CBDDF8}
.nouser svg{opacity:.9}
.nouser b{font-weight:800;letter-spacing:.3px;-webkit-user-select:all;user-select:all}
.pbclock{margin-top:8px;font-size:11.5px;font-weight:800;letter-spacing:.4px;background:#DDE8FB;border:1px solid rgba(29,111,242,.22);border-radius:999px;padding:5px 12px;display:inline-block;color:#1D6FF2}
.buybox{background:#EAF3FE;border-radius:12px;padding:4px 12px;margin-top:8px}
.row{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px dashed var(--line);font-size:13.5px}
.row:last-child{border-bottom:none}
.row .k{color:var(--mut)}
.row .v{font-weight:700;text-align:right;word-break:break-word}
.qrbox{text-align:center;margin:14px auto}
/* 🟩 REQ-OWNER: QR diperbesar penuh ke samping (mengikuti lebar sheet, max 448px)
   + tinggi otomatis sesuai rasio gambar asli — QR lebih mudah discan. */
.qrbox img{width:100%;max-width:448px;height:auto;border-radius:12px;background:#fff;padding:8px;border:1.5px solid var(--line)}
.countdown{font-size:22px;font-weight:800;letter-spacing:1px;color:#b45309}
.status{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:800;border-radius:999px;padding:4px 10px;white-space:nowrap}
.st-WAITING_PAYMENT{background:#fef3d8;color:#b45309}
.st-PAID_UNPROCESSED,.st-PROCESSING{background:#dbeafe;color:#1d4ed8}
.st-SUCCESS{background:#d1fae5;color:#047857}
.st-FAILED,.st-EXPIRED,.st-CANCELLED{background:#fee2e2;color:#b91c1c}
.sn-box{background:#EAF3FE;border:1.5px dashed var(--t3);border-radius:12px;padding:14px;margin-top:10px;text-align:center}
.sn-box code{font-size:15px;font-weight:800;color:var(--tdk);word-break:break-all}
.hist{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-bottom:10px;cursor:pointer;box-shadow:0 1px 5px rgba(12,42,110,.05)}
.hist .t{font-size:13.5px;font-weight:700}
.hist .s{font-size:11.5px;color:var(--mut);margin-top:5px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.toast{position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#101A46;color:#fff;padding:11px 18px;border-radius:12px;font-size:13px;font-weight:700;z-index:99;display:none;max-width:90%;text-align:center}
.toast.ok{background:var(--t2)}
.pay-methods{display:flex;gap:10px;margin-top:8px}
.pm{flex:1;border:1.5px solid var(--line);border-radius:12px;padding:12px;text-align:center;cursor:pointer;background:#fff}
.pm.on{border-color:var(--t3);background:#DBE9FC}
.pm b{font-size:13.5px;display:block}
.pm span{font-size:11px;color:var(--mut)}
/* 🟩 REQ-OWNER (2026-12-04): tombol nominal top up jadi 8 — grid rapih 4x2,
   tiap tombol punya WARNA gradien sendiri (merah, oranye, hijau, toska, biru,
   indigo, ungu, pink). State terpilih = cincin putih dalam + membesar. */
.quick-amts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}
.qa{border:1.5px solid var(--line);background:#fff;color:var(--txt);border-radius:12px;padding:12px 2px;font-size:clamp(10.5px,3.3vw,12.5px);font-weight:800;cursor:pointer;text-align:center;white-space:nowrap;box-shadow:0 1px 4px rgba(27,43,75,.06);transition:transform .12s ease,box-shadow .12s ease,border-color .12s ease}
.qa:hover{transform:translateY(-1px)}
.qa:active{transform:scale(.95)}
.qa.on{transform:scale(1.04);border-color:var(--t3);background:var(--t3);color:#fff;box-shadow:0 4px 12px rgba(29,111,242,.30)}
.spin{width:18px;height:18px;border:2.5px solid #D7E6FA;border-top-color:var(--t3);border-radius:50%;animation:sp 1s linear infinite;display:inline-block;vertical-align:-3px}
@keyframes sp{to{transform:rotate(360deg)}}
.hidden{display:none!important}
.center{text-align:center}
.mt8{margin-top:8px}.mt14{margin-top:14px}
.warnbox{background:#fef2f2;border:1px solid #fecaca;color:#8a2525;border-radius:12px;padding:12px;font-size:12.5px;line-height:1.5;margin-top:10px}
.okbox{background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:12px;padding:12px;font-size:12.5px;line-height:1.5;margin-top:10px}
.step{display:flex;gap:10px;margin-top:11px;align-items:flex-start}
.step .n{width:22px;height:22px;border-radius:50%;background:var(--t3);color:#fff;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;flex:none;margin-top:1px}
.mrow{display:flex;align-items:center;gap:12px;padding:13px 2px;border-bottom:1px solid var(--line);cursor:pointer;font-size:14px;font-weight:700;color:var(--txt)}
.mrow:last-child{border-bottom:none}
.mrow svg{color:var(--t3);flex:none}
.mrow span{flex:1}
.mrow .c{display:inline-flex;flex:none}
.mrow .c svg{color:#b7c8c4}
.avatar{width:64px;height:64px;border-radius:50%;background:linear-gradient(160deg,var(--t1),var(--t2));color:#fff;font-size:27px;font-weight:900;display:inline-flex;align-items:center;justify-content:center}
.prof{padding-top:20px}
.saldo-row{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#EAF3FE;border-radius:14px;padding:12px 14px}
.authhero{background:transparent;margin:0 -14px;padding:26px 20px 30px;text-align:center}
/* 🟩 rev.12: logo gerbang = IMG ikon aplikasi asli (rounded, spt di homescreen) */
.alogo{width:64px;height:64px;border-radius:20px;box-shadow:0 4px 12px rgba(8,20,60,.28)}
.aname{color:var(--txt);font-size:19px;font-weight:900;margin-top:10px;letter-spacing:.3px}
.atag{color:var(--mut);font-size:12.5px;line-height:1.55;margin-top:6px}
.authcard{margin-top:6px}
footer{padding:18px 0 128px;text-align:center;color:var(--mut);font-size:11px}
/* 🟩 REQ-OWNER (2026-12-04): footer © COPYRIGHT jadi PELANGI BERKEDIP —
   gradien 2 siklus mulus (warna awal=akhir) bergeser terus + opacity berkedip.
   Bungkus @supports: browser tanpa background-clip:text tetap menampilkan
   teks abu-abu normal (tidak hilang). */
.rbow{font-weight:900;letter-spacing:.5px}
@supports ((-webkit-background-clip:text) or (background-clip:text)){
.rbow{color:transparent;-webkit-background-clip:text;background-clip:text;background-image:linear-gradient(90deg,#ff4d4d,#ff9e2c,#ffe94d,#4dff88,#4dc3ff,#a855f7,#ff4dd2,#ff4d4d,#ff9e2c,#ffe94d,#4dff88,#4dc3ff,#a855f7,#ff4dd2,#ff4d4d);background-size:200% 100%;animation:rbmove 6s linear infinite,rbblink 1.5s ease-in-out infinite}
}
@keyframes rbmove{0%{background-position:0% 50%}100%{background-position:100% 50%}}
@keyframes rbblink{0%,100%{opacity:1}50%{opacity:.4}}
.nav{position:fixed;bottom:calc(12px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:calc(100% - 24px);max-width:456px;background:#fff;border:1px solid #E6EDF7;border-radius:28px;display:flex;z-index:20;padding:8px 4px;box-shadow:0 6px 20px rgba(27,43,75,.12)}
.nav button{flex:1;background:none;border:none;color:var(--mut);padding:6px 0;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px;font-family:inherit}
.nav button span{font-size:10.5px;font-weight:700}
.nav button.on{color:var(--t3)}
/* 🟩 DESAIN BARU (2027-01-01): tab bawah sesuai screenshot owner — Beranda
   tile BIRU (aktif), Transaksi & Channel tile BIRU MUDA (#DBE9FC) + ikon biru,
   Info hijau, Akun ungu. Tab aktif menyala naik + glow senada. */
/* 🟩 TEMA MINIMALIS (2027-01-01): nav putih — ikon BIRU SERAGAM; tab AKTIF =
   tile biru royal + ikon putih; label aktif biru, lainnya abu. */
.nav button .nic{width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--t3);margin:0 auto;opacity:.85;transition:transform .18s,box-shadow .18s,opacity .2s}
.nav button .nic svg{display:block}
.nb-home .nic,.nb-trx .nic,.nb-info .nic,.nb-akun .nic,.nb-channel .nic{background:transparent}
.nav button.on .nic{background:var(--t3);color:#fff;opacity:1;transform:translateY(-2px);box-shadow:0 4px 10px rgba(29,111,242,.30)}
.nav button.on{color:var(--t3)}
/* 🟩 REQ-OWNER (2026-12-04 v9.51): tab Channel pakai LOGO TELEGRAM RESMI
   (lingkaran biru gradient #2AABEE→#229ED9 + pesawat putih) — bukan lagi
   outline pesawat polos tanpa warna. Chip .nic dibuat transparan agar logo
   bulat tampil penuh, nonaktif tetap jelas (opacity .6), aktif menyala +
   glow biru Telegram senada tab lain. */
.nav button.nb-channel .nic{background:none;opacity:.6}
.nav button.on.nb-channel .nic{opacity:1;box-shadow:0 5px 12px rgba(34,158,217,.42)}
.nav button.on span{font-weight:800}
/* 🟩 REQ-OWNER (2026-12-04 v10): TAB CHANNEL INFO — salinan setia halaman
   channel Telegram TOKO PULSA (persis foto): header biru #0081ca, bar
   channel putih + tombol JOIN #2481cc, feed hijau doodle Telegram,
   gelembung pesan putih (nama channel biru, views + jam abu-abu). */
/*__TG_CSS_V10__*/
.tgwrap{margin:0 -14px}
.tghead{position:sticky;top:0;z-index:26;background:#0081ca;height:56px;display:flex;align-items:center;gap:4px;padding:0 6px;color:#fff}
.tgh-btn{background:none;border:none;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;width:40px;height:44px;padding:0}
.tgh-title{flex:1;text-align:center;font-size:18.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.1px}
.tgbar{position:sticky;top:56px;z-index:25;background:#fff;display:flex;align-items:center;gap:10px;padding:9px 10px;border-bottom:1px solid #e8edf0}
.tgav{width:44px;height:44px;border-radius:50%;background:linear-gradient(180deg,#00a6f2,#0086db);color:#fff;display:flex;align-items:center;justify-content:center;font-size:19px;font-weight:900;overflow:hidden;flex-shrink:0}
.tgav img{width:100%;height:100%;object-fit:cover;display:block}
.tgmeta{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;text-align:left}
.tgmeta b{font-size:16.5px;color:#0f1720;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tgmeta span{font-size:12.5px;color:#7d7f81;font-weight:600}
.tgjoin{display:flex;align-items:center;gap:7px;background:#2481cc;color:#fff;border:none;border-radius:8px;padding:9px 15px;font-family:inherit;font-size:14.5px;font-weight:800;cursor:pointer;flex-shrink:0}
.tgjoin:active{filter:brightness(.92)}
.tgsearch{background:none;border:none;color:#2481cc;cursor:pointer;display:flex;align-items:center;padding:4px;flex-shrink:0}
/* 🟩 v9.57: tombol refresh (muat pesan terbaru) di bar channel */
.tgrefresh{background:none;border:none;color:#2481cc;cursor:pointer;display:flex;align-items:center;padding:4px;flex-shrink:0}
.tgrefresh.spin svg{animation:tgspin 1s linear infinite}
@keyframes tgspin{to{transform:rotate(360deg)}}
.tgfeed{min-height:calc(100vh - 150px);padding:8px 0 calc(128px + env(safe-area-inset-bottom));position:relative;background:radial-gradient(115% 85% at 100% 0%,rgba(216,224,178,.92) 0%,rgba(216,224,178,0) 55%),radial-gradient(115% 85% at 0% 100%,rgba(208,212,136,.85) 0%,rgba(208,212,136,0) 55%),linear-gradient(135deg,#68a088 0%,#78a888 52%,#8dba87 100%)}
.tgfeed::before{content:'';position:absolute;inset:0;background-image:url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='300'%20height='300'%20fill='none'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cg%20stroke='%23ffffff'%20stroke-opacity='0.12'%20stroke-width='2.2'%3E%3Cpath%20d='M42%2058%20L108%2033%20L82%2092%20L68%2076%20Z'/%3E%3Cpath%20d='M82%2092%20L108%2033%20L66%2066%20Z'/%3E%3Cpath%20d='M232%2052%20c-9%20-15%20-33%20-9%20-33%209%20c0%2015%2020%2026%2033%2037%20c13%20-11%2033%20-22%2033%20-37%20c0%20-18%20-24%20-24%20-33%20-9%20Z'/%3E%3Cpath%20d='M62%20152%20l9%2019%2021%203%20-15%2014%204%2021%20-19%20-10%20-19%2010%204%20-21%20-15%20-14%2021%20-3%20Z'/%3E%3Cpath%20d='M178%20132%20h64%20a12%2012%200%200%201%2012%2012%20v30%20a12%2012%200%200%201%20-12%2012%20h-40%20l-16%2016%20v-58%20a12%2012%200%200%201%2012%20-12%20Z'/%3E%3Cpath%20d='M40%20252%20a26%2026%200%200%201%2052%200%20Z'/%3E%3Cpath%20d='M66%20252%20v24'/%3E%3Cpath%20d='M40%20252%20q13%209%2026%200%20t26%200'/%3E%3Ccircle%20cx='252'%20cy='242'%20r='22'/%3E%3Cpath%20d='M252%20230%20v13%20l9%207'/%3E%3C/g%3E%3Cg%20stroke='%2300a6f3'%20stroke-opacity='0.18'%20stroke-width='2.2'%3E%3Cpath%20d='M150%20190%20L216%20165%20L190%20224%20L176%20208%20Z'/%3E%3Cpath%20d='M190%20224%20L216%20165%20L174%20198%20Z'/%3E%3Ccircle%20cx='130'%20cy='80'%20r='17'/%3E%3C/g%3E%3C/svg%3E");background-size:300px 300px;pointer-events:none}
.tgfeed>*{position:relative;z-index:1}
.tgday{text-align:center;margin:13px 0 12px}
.tgday span{display:inline-block;background:rgba(100,157,94,.92);color:#fff;font-size:13px;font-weight:700;padding:5px 14px;border-radius:16px;max-width:92%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tgday.sys span{background:rgba(84,104,116,.93)}
.tgrow{display:flex;align-items:flex-start;gap:8px;padding:0 9px;margin:0 0 11px}
.tgmsgav{width:38px;height:38px;border-radius:50%;background:linear-gradient(180deg,#00a6f2,#0086db);color:#fff;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:900;overflow:hidden;flex-shrink:0;margin-top:2px}
.tgmsgav img{width:100%;height:100%;object-fit:cover;display:block}
.tgbub{position:relative;background:#fff;border-radius:12px;border-top-left-radius:4px;padding:8px 11px 6px;max-width:82%;box-shadow:0 1px 2px rgba(35,55,45,.20);word-break:break-word}
.tgbub::before{content:'';position:absolute;top:0;left:-6px;width:0;height:0;border-top:9px solid #fff;border-right:7px solid transparent}
.tgbname{color:#2481cc;font-size:14.5px;font-weight:800;margin:0 0 3px;line-height:1.25}
.tgbtext{font-size:15px;color:#0f1720;line-height:1.38}
.tgbtext b{color:#0f1720}
.tgbtext a{color:#2481cc;text-decoration:none}
.tgbtext blockquote{margin:4px 0;padding:3px 10px;border-left:3px solid #cfe3f5}
.tgbimg{width:100%;border-radius:10px;display:block;margin:1px 0 6px}
.tgbmeta{display:flex;justify-content:flex-end;align-items:center;gap:4px;color:#7d7f81;font-size:12px;font-weight:700;margin-top:3px}
.tgbmeta svg{flex-shrink:0;opacity:.9}
.tgload{display:flex;align-items:center;gap:8px;justify-content:center;padding:28px 10px;color:#f0f6ec;font-weight:700}
/*__TG_CSS_V10_END__*/
.modal{position:fixed;inset:0;background:rgba(10,25,60,.45);backdrop-filter:blur(2px);z-index:50;display:none;align-items:flex-end;justify-content:center}
.modal.open{display:flex}
.sheet{background:#fff;border-radius:22px 22px 0 0;width:100%;max-width:480px;max-height:92vh;overflow-y:auto;padding:16px 16px 26px;color:var(--txt)}
.sheet .grab{width:44px;height:5px;border-radius:99px;background:#D7E6FA;margin:0 auto 14px}
/* 🟩 REQ-OWNER (2026-12-03): tombol MELAYANG "Hubungi CS" DIHAPUS —
   cukup tombol "Hubungi CS via WhatsApp" di tab Info (anti tombol ganda). */
/* 🟩 REQ-OWNER: SEMUA TEKS TEBAL — bold global di seluruh halaman web.
   Bobot dasar 700 (bold); judul/angka penting tetap 800-900 (lebih tebal). */
*{font-weight:700}
/* 🟩 REQ-OWNER (2027-01-01): di APLIKASI (APK Android — WebView dgn UA
   "TokoPulsaAPK", penanda html[data-apk]) SEMUA ICON DIKECILKAN SEDIKIT
   supaya tampilan lebih ringkas & tidak terlalu besar di layar HP.
   Hanya berlaku di aplikasi — web di browser tetap ukuran lama.
   Ringkasan pengecilan (±14-16%):
   • Menu cepat  (.qa-ic)  : 50px -> 42px (icon dalam 24 -> 20)
   • Tile logo   (.tb)     : 58px -> 50px (logo/svg ikut mengecil otomatis)
   • Nav bawah   (.nic)    : 36px -> 31px (icon dalam 22 -> 19)
   • Tombol atas (.hbtn)   : 36px -> 31px (icon dalam 19 -> 16) */
html[data-apk] .qa-ic{width:42px;height:42px;border-radius:14px}
html[data-apk] .qa-ic svg{width:20px;height:20px}
html[data-apk] .qa2{gap:5px}
html[data-apk] .tb{width:50px;height:50px;border-radius:15px}
html[data-apk] .tb svg{width:20px;height:20px}
html[data-apk] .nav button .nic{width:31px;height:31px;border-radius:10px}
html[data-apk] .nav button .nic svg{width:19px;height:19px}
html[data-apk] .hbtn{width:31px;height:31px}
html[data-apk] .hbtn svg{width:16px;height:16px}
/* 🟩 WEB-SEPERTI-APLIKASI (2027-01-01): SPLASH COLD-START web — komposisi
   PERSIS sama dengan splash aplikasi (logo TP 112px + nama 2 warna +
   tagline + spinner + "Membuka toko..." di latar #EEF2FB). Muncul sejak
   paint pertama saat halaman dibuka di browser, memudar halus begitu UI
   siap (renderAuth/afterLogin) — buka web terasa seperti buka aplikasi. */
#splash{position:fixed;inset:0;z-index:9999;background:#EEF2FB;display:flex;align-items:center;justify-content:center;transition:opacity .35s ease}
#splash.off{opacity:0;pointer-events:none}
.sp-box{display:flex;flex-direction:column;align-items:center;padding:0 24px}
.sp-logo{width:112px;height:112px;border-radius:25px;box-shadow:0 4px 14px rgba(8,20,60,.16)}
.sp-name{margin-top:14px;font-size:26px;font-weight:800;color:#1B2B4B;letter-spacing:.2px}
.sp-name span{color:#1D6FF2}
.sp-tag{margin-top:4px;font-size:12px;font-weight:600;color:#7C8AA5;text-align:center}
.sp-spin{margin-top:18px;width:28px;height:28px;border:3px solid #D7E6FA;border-top-color:#1D6FF2;border-radius:50%;animation:sp 1s linear infinite}
.sp-msg{margin-top:14px;font-size:12px;color:#7C8AA5}
</style>
</head>
<body>
<!-- 🟩 WEB-SEPERTI-APLIKASI: splash cold-start (lihat catatan di CSS). -->
<div id="splash"><div class="sp-box">
  <img class="sp-logo" src="/icon-512.png?v=18" alt="Logo TokoPulsa">
  <div class="sp-name">Toko<span>Pulsa</span></div>
  <div class="sp-tag">Beli Pulsa · Kuota · PPOB · Game</div>
  <div class="sp-spin"></div>
  <div class="sp-msg">Membuka toko...</div>
</div></div>
<script>
/* Penyembunyi splash: dipanggil saat UI siap (renderAuth/afterLogin) atau
   gagal-aman 10 dtk — di APK (data-apk) splash native sudah menutupi cold
   start, splash web ini melanjutkannya mulus karena desainnya sama. */
function __splashHide(){
  var s=document.getElementById('splash');
  if(s&&!s.classList.contains('off')){
    s.classList.add('off');
    setTimeout(function(){var x=document.getElementById('splash');if(x&&x.parentNode)x.parentNode.removeChild(x)},450);
  }
}
setTimeout(__splashHide,10000);
</script>
<div id="app">
  <header>
    <img class="hlogo" src="/icon-192.png?v=18" alt="Logo toko">
    <div class="hmid"><div class="hgreet" id="greetName">Hai, Selamat Datang</div><div class="hstore" id="storeName">` + storeName + `</div></div>
    <div class="hacts">
      <button class="hbtn" onclick="appRefresh()" aria-label="Segarkan"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 8.5A8.5 8.5 0 1 0 21 12.5"/><path d="M21 3.5v5.2h-5.2"/></svg></button>
      <button class="hbtn" onclick="goTab(2)" aria-label="Info"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 13.5a7.5 7.5 0 0 1 15 0"/><rect x="3.5" y="13.5" width="4" height="6" rx="1.8"/><rect x="16.5" y="13.5" width="4" height="6" rx="1.8"/><path d="M19.5 19.5a2.5 2.5 0 0 1-2.5 2.5h-3.5"/></svg></button>
      <button class="hbtn" onclick="goTab(1)" aria-label="Transaksi"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5h12V21l-3-1.8-3 1.8-3-1.8L6 21z"/><path d="M9.5 7.5h5M9.5 11h5"/></svg></button>
    </div>
  </header>
  <main id="main"></main>
  <nav class="nav" id="nav" style="display:none">
    <button id="nav-home" class="on nb-home" onclick="goTab(0)"><span class="nic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.7V21h14V9.7"/><path d="M9.5 21v-6h5v6"/></svg></span><span>Beranda</span></button>
    <button id="nav-trx" class="nb-trx" onclick="goTab(1)"><span class="nic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5h12V21l-3-1.8-3 1.8-3-1.8L6 21z"/><path d="M9.5 7.5h5M9.5 11h5"/></svg></span><span>Transaksi</span></button>
    <button id="nav-info" class="nb-info" onclick="goTab(2)"><span class="nic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8.2h.01"/><path d="M12 11.5V16"/></svg></span><span>Info</span></button>
    <button id="nav-akun" class="nb-akun" onclick="goTab(3)"><span class="nic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M5 20.5c.6-3.6 3.4-5.3 7-5.3s6.4 1.7 7 5.3"/></svg></span><span>Akun</span></button>
    <!-- 🟩 REQ-OWNER (2026-12-04 v10 + v9.51): tab ke-5 CHANNEL — salinan halaman channel Telegram, ikon = LOGO TELEGRAM RESMI -->
    <button id="nav-channel" class="nb-channel" onclick="goTab(4)"><span class="nic"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.5 3.5 2.5 10.7l6 2.3 2.5 6.5 3.2-5.4 5.8 3.4z"/><path d="M21.5 3.5 8.5 13"/></svg></span><span>Channel</span></button>
  </nav>
  <footer id="footToko" class="rbow">` + footerText + `</footer>
</div>
<div class="modal" id="modal"><div class="sheet" id="sheet"></div></div>
<div class="toast" id="toast"></div>
<div id="ptr"><span class="pspin"></span></div>
<!-- 🟩 REQ-OWNER (2026-12-10): tombol melayang CS bulat (csFab) DIHAPUS TOTAL atas permintaan owner -->
<script>
var WK_BASE=(location.pathname.indexOf('/webkuota')===0?'/webkuota':'');
var API=WK_BASE+'/api/';
var token=localStorage.getItem('wk_token')||'';
var user=null,catalog=[],cfg=null,pollTimer=null,pollOrderId=null;
/* 🟩 REQ-OWNER (2026-12-04): banner profil = wordmark TOKOPULSA (PNG
   transparan di-embed base64, tanpa file/route tambahan). */
var PBB='data:image/png;base64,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';
var selCat=null,selOp=null,selProd=null,payMode=0,topupAmt=0,banTimer=null,banI=0,OC=[];var curTab=0;
var IC={
 home:'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.7V21h14V9.7"/><path d="M9.5 21v-6h5v6"/>',
 receipt:'<path d="M6 2.5h12V21l-3-1.8-3 1.8-3-1.8L6 21z"/><path d="M9.5 7.5h5M9.5 11h5"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 8.2h.01"/><path d="M12 11.5V16"/>',
 user:'<circle cx="12" cy="8" r="3.6"/><path d="M5 20.5c.6-3.6 3.4-5.3 7-5.3s6.4 1.7 7 5.3"/>',
 plus:'<circle cx="12" cy="12" r="9"/><path d="M12 8.5v7M8.5 12h7"/>',
 wallet:'<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18"/><path d="M15.5 14.5H17"/>',
 phone:'<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M10.5 18.5h3"/>',
 globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.8 2.6 15.2 0 18M12 3c-2.6 2.8-2.6 15.2 0 18"/>',
 bolt:'<path d="M13 2.5 4.5 13.5H11l-1 8L18.5 10.5H12z"/>',
 pad:'<rect x="2.5" y="7" width="19" height="10" rx="5"/><path d="M8 10.5v3M6.5 12h3"/><path d="M15.5 11h.01M18 13h.01"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 tag:'<path d="M3.5 11V3.5H11l9 9-7.5 7.5z"/><circle cx="8" cy="8" r="1.4"/>',
 chevR:'<path d="m9.5 6.5 5.5 5.5-5.5 5.5"/>',
 chevL:'<path d="m14.5 6.5-5.5 5.5 5.5 5.5"/>',
 copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5.5 15V5.5A2 2 0 0 1 7.5 3.5H17"/>',
 /* 🟩 REQ-OWNER (2026-12-03 v2): ikon MATA — sembunyikan/tampilkan saldo */
 eye:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3.2"/>',
 eyeoff:'<path d="M4 4l16 16"/><path d="M10.1 5.7A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17.2 17.2 0 0 1-3.3 4M6.5 7.3A16.8 16.8 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.2 3.3-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
 /* 🟩 REQ-OWNER (2026-12-03 v2): ikon KIRIM — kirim pesan live chat CS */
 send:'<path d="M21 3.5 3.5 10.5l6 2.5 2.5 6z"/><path d="M21 3.5 9.5 13"/>',
 logout:'<path d="M9.5 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.5"/><path d="m15.5 16.5 4.5-4.5-4.5-4.5"/><path d="M20 12H9.5"/>'
};
/* 🟩 REQ-OWNER (2026-12-03): GAMBAR ASLI tersimpan sebagai data-URI WebP (tanpa request
   eksternal, ikut ter-bundle di worker): banner gerbang+karosel TOKOPULSA X ORDERKUOTA
   + logo operator ASLI — Telkomsel / Indosat / XL / AXIS / Smartfren / Tri(3) / by.U. */
var OPLOGO={
 TELKOMSEL:'data:image/webp;base64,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',
 INDOSAT:'data:image/webp;base64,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',
 XL:'data:image/webp;base64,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',
 AXIS:'data:image/webp;base64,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',
 SMARTFREN:'data:image/webp;base64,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',
 TRI:'data:image/webp;base64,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',
 'BY.U':'data:image/webp;base64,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',
 GOPAY:'data:image/webp;base64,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',
 DANA:'data:image/webp;base64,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',
 OVO:'data:image/webp;base64,UklGRmADAABXRUJQVlA4IFQDAACwGQCdASrSANIAPmEwl0gkIyIhIjO4aIAMCWdu4XNBEZy66DGYCAeYDoAbwB6AHS04CXNO1gMsCp0fUIVJZ8UHNh2mqUgZPVT4oObDtNUpAyeqnxQc2HaapSBk9VPSOYDXCto2xISHMR9bev2rZcnRA2XDVNqnpHHX+wLMhWMakd/2kq3do4R+U1W4N5dsKWtbijetZNMfGWeZV/jq8a5Cw7I5tD5J6Qq0dpqldZXO9HQKDMnqp8UHNh2mqUgZPVT4oObDtNUpAyeqnxQc2HaapSBk9UkAAP7+bU//8lP/Zb+83f9xL8AAAAHDZRvn/+zfZferp/iLXlnWHV7CJFJtaSkXWfRC6pA47CgXO1oaN6vreAalOJOfq10VPjeHFV862119tuYPsAvixo0swEl6qYQd83e7+CIWAX9mvoT/v531EeKnP/xPwtzfjIHA/ykCLMKtUpDewoQbtqDdeYhCak7fp5Ex9iOb8yz83//ho8MZv43aev0DZ8arYrgnhDX//oUQD/6B8C1M3BU/muoMUAjn/ZNuQOoY/JvnDzdRMl2VjS2SbU5rYvzRR1yx3yZfZwa56Xp3FmwGGegnMCduvLITdSsy7gM/a5q3+QVfAhtpVuefzYEz3lUEvkznh+JfXSztVpESLuH5Zu0GPNdzmRYugxH0IeRugk7WS4HBLfN8InIs/4TPD06x3gw+l6Cqnilci6LX5LXu75puMS/Z17OCFnhn82TC+8OPWU9tGdcwP47YbsbWbaFw/m1TkhG+EWllS9gROTSfwr/CEGvC+ipk0y6fiPbboNymQtT2Es3i/4gUcxlyu5rjUM4hX+jspTYc2gqYZ7zt7iOOzOr6an/af0YOp/dmMtm3zTloODippF+6klfkXx4/YhqCUe/e4xGYs2c2hGk0l0i6+VtPsoVk9RXrww/LKA4Jpqfcu/cknbT1Z7VUUCANUjwo/PjEAeZ4NRJaLXwMi/e9oGK892XYwJBAmrgHF6ULbHQ2fRguxUJlAhh5XR0fpqq99zGOke9VHUFSWK+zEXApqmgaK8TOklcd/C2jIUVmnGRSxWOWaEqL/d/F2eoAVX/efMDfqq6JQVPn5bFNfj3JVc5Ffh/M+dj1/b64Ne6kHAAAAAAAAAA=',
 SHOPEEPAY:'data:image/webp;base64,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',
 LINKAJA:'data:image/webp;base64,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',
 ISAKU:'data:image/webp;base64,UklGRowFAABXRUJQVlA4IIAFAABQIgCdASrSAE0APmEsk0YkIqGhLNUpIIAMCUAakUnv2DsODi3x+Wo4E4//zv3Ve/b/Jewzbt+Yf9qPWP9DfoAftj1j3ou+Wx7Hn98/5f7Y+1JqvXlXsm/yFoBdkeFnfDtQZCD9c/1ng4agV5dxslAD+Tf3H9VfdN/uvG/9J/9P/C/AJ/Kf61/y/7cYnrUwEwrnjI6Fpe2HL5XgbkOAENG+PYfzV2sXNEMKfagiYYqvJEqbR25aiCC4+MFL3+YKJTRuqk8/9E3aUZ32EAw0qRBZnaqxMwcYEtpJNAnCPbR5qmNBeQDUNz2ZEWzuttiQ6LViU3urPpezSqdrLGaPYkf4nDbagIgtpD8se9+pzJM06duaRUlgFlhBqTyAAP785fUFTp9zePYgeP8WvYP0K5FkDiAvgH2LvWzdGnUY+aTtoJsc2KWNtDbHAM6+f1CzJdGq7Esznd87f6OwbGFj/vY687I+hGNDpMV3pssUGRWbC20Lh/Oa/qzZt9zu0TQvhiAWiSZ1gDa/idbEvI9i+4nPjsqBTi2QiAx+nD5I6YUKZOWQarRqCusLglanIfSaXXiPBuT+BmzrOEUP42DD3ZbAbybrE32z7EWP7kLHb5RzMcByLh10qteSPgN9McbRnXAoXWiOPgWTUzktuO2gMSG9fstd3ruJa56wNBMIOjj/hHRpvV/aYYObIbzdwLP4DJ8PiRWw5t7SWMTaJF89MYsDum3cF32oyckM4qs3S/8/Gn43d3aOZu/4Elt6n7oT1G/1gSYfTc/X/NL9jxsehQbsQMJfHzdPEZuWhUXC6JJfoI4oakAFEGxV1aFtZCCf6fs/WHH/Hb/13pySc1+uL8Ds3cIkfRZAACCDPueH4IdFbxP+HHdAotXAxxri8gIIKSPxNA6o5rijOPyPn+lwPOawf4PsyUpbkDOYp4+T9C6kAwT6tGwKosAlV+e/UoozauXpFLcTesMowQF1PIBI+tOKgjt1pSgCo/o2iR+ajwRUVtqwjhU6/Do/ur5TteleD/Ajkfgg+YKaM85g/vgsEsSmzrTrnfinw7IAiAicDN5Vk+TRuIH82qjSwOWTHaHCePJUZhm3Dkn9MXjt2bKy9/B4JjZ9yWZNXHlLThBKArITDOqVBcBSLEiiHsZyaBV6xYPnYUCoKE8oRgIgMJ3Ap78y/L3iy39PBJQMwqUOYs4wVDGAOwbyNaAQYcfVBYuJAWP9GbrsgBHZm1u908wRckWKGGYAPPxTWBN7PflmJ3ZU4Pql+w8+kcEO6L8kDk6TWl3qBsq8VcLhIVY0XbA/ZIgLsyNG+tKCPcWoQAR24YWyla5h0fwnXI68HIpCXCucoEQ2/LGDp+mbecmRZqAOwgexhAgTSsSudOvJb7ws3Xy6bRrspqy37a1QSVbv/yu/kb5w/1s3cCGs52tAKnPJErNvr84ktdxIx5Sl23wTTsEi9fg1+uY4oYqBoxw1nGDmDvAHH+hJdR9hv0+MXArPiJ0JxVWHmgOqSIzItd/18W9F83QWEGULssfEwy0XDlsyI11zMc9m5XX5u5C8f9Q6r6T63H8ZZtrTUXboann/58rt6j3PmZYyBVb+mNJeVgs23ahsJ1spRGfGdaUloMB4/m4iFcIPpGpwhtXCYmpEuTAfXbhRaVHyALw+mBk+tEEwXisqwHSbib7sh21aHwvx7jkeJLeddcE7Gbqe7rRjLMjoyd83L/bY1NWqXN60+VE8mN8ZyTU4KTPXBpO0EjxRmGquneGSXQTUfwi3XgmLYhmAygbGRF9Dk3/kRx75Zim5Bmb3AEvAwOAHxad/kZTmvXEeZ5QaHwq+Kecepdz+bQtHg4oLVz9RrpltQ/uhUu1kw8hew7WaZXlUGbj067ESiwAA',
 GRAB:'data:image/webp;base64,UklGRiwFAABXRUJQVlA4ICAFAAAwGQCdASpgAGAAPmEskkYkIqGhKPZqwIAMCWYA1iidO1+7/irz+vJ79l6xtV7OPQftuvMB5vn+H/YD3X/6r1AP236z30AP079Mv9s/hI/aL9qvaN//91p8I65boXtEhk4KvZtZB4gNIpkA9C3QcqG/rkYGRom43Gljy68MbLv6Pjk47r9qAVcum7c8QpWILPlOcd3pZN/v7IXTcnwMEAn0mSPSvwS7DAmThx5ZLenMte5+vhGyXS1K5DXf2TZM161nsFXJNZSLpokR+cOOw2pUGaAA/ueL//MPU+65f//vMj3Mj3Mj9GgAAA+fTKkgBDmaN1LtRhJRaxJXD5KeYrCmM3tuhuSvH0B2KJcE7zHwE+e1zzwaBkCsLkGtImuQTh/vR3Nfw1YMrU9h95FF2UQpLC6Y1ka+roEUzva7JjwMMvGVXu/ZihH5rqcnHYi6a1MNAvwbTv1RcZFprCCeecme+BojKYaHjmgg41+YBAuj/4NH0J823EfSLyVdUQq98Tb81tgwWulEzGTvHFDjgBsWLXfSE+DVQUpcM25wdjPVyjH3awDUP5bqd1Aua6/Hw7enGwTDHXpQIbJhcnIHRoKp50aPxml130lLYSsVFf/0x/bRr+wfmblNym8b/uSkmMi97DorofR6n+bFUHFPIRXIkECdIaJlf1Bi3DtFjrbIg188CbUkQB6L1ni1Y/oXs7a+RVA2xGIcCtpxQ80Ttk8CMC2bvaCOmwRzHQwRn1nJfjSpLGMeMp0iyjCtmUfRnOZQk0DE0EXqiAt2JTJV/sWhGhe1WECsn9K3WbQaC59/3fMnoXRzGp/4RVx1A/tu87Jel/EY7mzmSMgd+bm4tuFpd1OxT6ybRt2v9yRtUmaGyp+0Z3yAWVbPzU2Xd9w3WnxD/wFq/DdXbbPsJ0EopdCaDr+OWKnP5F/OlAN5gXt7+Gw/RJAVGk/27NIU7Pr8zg/REzrAqffpVBeW7H4BLKGcbdJZ2R+Bn9mRSZx8cWfEMyXe7QgEX1fXaPJriy8A8faUbRJ9RdfzinA9Yj42SQuFrGadOImMuvjpbLKLUyiGCKfO5AM+y24wnhda9pYCwVzxHYm3LVeNfw84DGvfE3xbH3hDFAFkbz8FjFdK2jVhyHIogOdVvx4NhjJdoNzMEQ4q9n78lt3vzcuryvmz/oeRu8Guav4O6xO/M/W3Dik50n16byfo/olfaxhBx8/UjUIvf5Adp3ZGZZJvl+pFan54f3PdewGf7kXNCaZKUbrqKZReaWs84qSNClfCb3JsQyVlTBiayCVU7/Y6tr98GxkEiSC7kGTfODrZHF1oOKh085p8MNYPmBECbU3kspMT52OiqyALaypNGe/D7T7nWz0xKKQopKlC0IQWEgvt3kl2Oo6DbqjFDBNcDmoqgCrJ6oCeRE/+OzX4hQMvJTl8b3ugTia8TpXSmyJ70fAS1IkmBeapoIcshflXbmIespGU4+JVd77VoX5ENJfpMQbFFz3v/5jxr8Pgxd424ucLy9vsl9mQnkxwtafFPerxiOrDlO6ewtfo945Sh93CRHRmt7/xfIzIQxU9MtB6vCOglDWWP7+n4NaRPOYB6JDSsME8FtWz8Acl8e0afWTuU+2jCwrXxgbKalMSnQ1bQ9HqEFI7PZcGHbUP30/REZTif9UvkIog3QrJiRxuloZ0x+JFmDqrVh+Z3vQUS2pCLv3JQH07uqivUI+ImGCExdtBEoQMof4oGdhcAJwQFIBqt24AAAAA',
 GOJEK:'data:image/webp;base64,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',
 MLBB:'data:image/webp;base64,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',
 FREEFIRE:'data:image/webp;base64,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',
 PUBG:'data:image/webp;base64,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',
 BYU:'data:image/webp;base64,UklGRiIFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSNAAAAABgBvt/7rmh2uSkpZjC5agpI2NwAiUsUnYgDbacWwQd//L7773vU/zk+oTl4iYAPN5WO3vHF2SPNrpV+KKw1NQPR4WIxZ2ASvKQsUCuwtBC1dIFFQ1weVCQHGGDHQzzIq+dWQgnGHdU08ElCWpuwawnCwGrgmEk2DiugPtOxeI//vv33///vtClPBKXFMoJ8XUtQzLyWLZtaTCSXTJZcbIGGUYG2/tQYSPyEPNZ7qAZWOBrgntPUFFeagonnomvLkBshtNE90ZzZWFzkcd83kIVlA4ICwEAACwGQCdASqAAIAAPqFMoUsmJKMhqRR5kMAUCWoA0TzIBk/MflHzUfM+LPyJjE+l/yTOY8wDnF+YD9nPVf/0vqo3hH0AP4p/tetl/uP5Ae1G8jUdHYlGWK/G/KhVBBppdw1lxX7lfcTNKaWIcztQss03x42qJwXQw+gQ091iVs9WQ4jfF7pgZdYv44WqNwJdtS5fht0CUXLv84tecD+CJeCkjLMTgNr6Og9uZNrNNKhYTwzjqoV9CF2EmecYI8MY99MrUQZmQ88lon8WSXwK5OisCkuHTrXQAP65JmMaAfQLrZUidNsXjh6D/c/5JHS3VYzSOFs5bz68vhGo9+9Ap6tEVdRCniG04nxcJUcbo6Ls8wkzCyZnULEErhHBxQ9qnMQ5KM7KDhWl/bNVt7MZQbHMd/J9Ku80OFtkl6VPnYPfgLmyfUwN/fv8QTBnaF3835NAJ7bPtiybIVPySysQLxOTPwC2lE0JcGzDFmW8e51Mt8eNyEjm8hvGwnIWQV74WICdRpv4xZTrCII11sn+2nBdiM30bFWwydRUkw5p+v45N+BZ3t0teRCOVAzfyyhT0KlcxyL4XK1uV8jMBFF4R1q8qQPtmXIF5howQ0hLwR7m/8Pm0ie2jOgfALkxActleZ0uBQkRG9+0pUG4za2Sk0AM/RaEvF/tRH81xBnidguPmEIjB/IoWMcLY/BVEv7MTN4G4Q5iIpn6FZ2jIRd3DigT8M615B96o3jC9v56lO6RcxMYBAHZX/nrseFtbmCBf9pZwrWHz7g1Iucng7DXcrHwYeCOEyIMWVn6HiwBrsLbaK7b/GMLYVBPerGTNuqx76rlT/7XT0AFmv/sM0856bKGjIZKObOxAikk0M6S2DcVG/9b8zEN9I4NONh67DjOjciRsnULpEyfDzX/Q06OHJ50s7d1neWFX1ZggalssQjNPOPbsxEoAW0ep12OPpvSk2AZdig69cK5PxXLFIE0AtjXsdP0IOYfetxJSKRJ24edV5d81NJ8eXOxDublHeaWXHC5lLq/WZBYlxC6TgxYg6VKPSj6nCuJljsmID8o4BUJiLUPRge8u1u3Umnv2nGbH8jQVyqD+RM9sdc7jqeOjHnfU6GMruoM53/kAZC+gbejTx8vAQ/6vVvHIyBWa8IxQvzRAGs1UDyfMtOcUzOLQZDfmnmzIF2vQNtQ0gwUZqQMBx+z1aQ0K0gUm8csoWDxgF/MK8eEN/lBQRl5elt05c5hyNW9R3c6FVh/tUGh2uOIbt0bAWpdJZUHnBz2g19TwFgZP53w2E3mFQoFAydv5tS4lOuW2RKJaXDvcLs9cjaqG4ps+TvCIRBXj2ciU3VVjOgS5SL3ri+Rg8z2vzDsvtCqXZZvoPJ1fSw4e4evESPsywBBdDai9bwyX9I9QRmG1t1z+SnfkWSbghHAAAA=',
 PLN:'data:image/webp;base64,UklGRhoHAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4INgGAADwIQCdASqAAIAAPqFKnksmJCKnp5VbQPAUCWgAyUphfwHXPdk9H53tpfyfHcl37dsj3rA8wDxsPVP5hf2Q9Wr/E/sB7ov7P6gH966jn0R+ls/eD0umkgO9lvabNpYs0k17rSu2bAy0Lz9GjmUKAx3aFctwikqj7GJiKGwAFWwQSj0WVVJTtQidm08PvClkL3LKKr1jhkNANvgwpBi2T8KdNDq2K1L6zZEbfgmJM5tATrHPJUS8ZMeyo5Zk7T4H9r7qotDC3xpB8srjr2ilr5Tb5VxL2n+k6fg6o9eyROqMAu/Yx4BSCc/Hlg5VkjdVOqEyyHBiDDiBSttNk3ym0CDDNF/Lwj4TNkfrQqrJBH8VyawAEghwSbAAAP7plKwj8Cd2h/a4J6cpnofKwPBT/tG1mBg8mZy/Nmn0umjtvs1mD6WFKmhZC5mosyFILTszeL2dmcWRm9pzShnbX8AkXyd2uW+Wba0iZcD7XwSe5Uqq9K08Rqbb+MdQt1v6GKwQtdGVbto6rZP46Efg2RToA2n19+w7aA/HZgxYGyFQhmn4qHaVqz8A4zMEpEeUrkcADQIcarIB33WUOb7fX4Te7bTszTUB8fBEYB0pT4HSwpDjkQk9uehKiRKIQtXCgqcb0lieyHJtwTKVzVVgxGTPz2zLHF2gwBAH5P8/PjbtFIrNWYlaNzxSJXX3bYcOq/twZ3Jq4fms4IZ/qp0XF0iGADMsxYwODADa3IDsu5/Ov/xPnSKPNJ6Hr9DQWD40715bn8LEfvwty0iM7RxDfatUdiWP+V/bQgz5iOOzmF6vL+YAXG7qutV/G7oHmk+q9wM+toSHBD5b00V0N6iIRwzE41eilMIm/+uNkfaujxYhDkXwOFg3IK1x3MIExSNPUssGVsMTcc0I2LYikeZBdoOTVcrYm22dJOWZ1HqmweE+/MQOGMPneEhTZEPSJTg7D7mYzRszwmMX762mzrM4BptZ/H4GiloPkuPEIOUgp1Bfomn60NrhVheiXDsG1b6J+bMFUvl3wZq0zHcX5J8zHEhLw6Zo9AAv3xgU5Bw38f2M5coYjIzdZyx5dI9+avG/PUCmA1fQ6XF4WA6eTwe19PLiMXOomOEzWnB8NfUdUMrqR+1TwwBUPQz1BFLeHIcMWlpYH+GpxQBCog7w66go2Rx1YyoP2o35ZOCx0aARL5vQj9eYAYO3uYfgF9xID7hc5FSbJ7vkuLZW2Uh6G+fs5uWQoeov++rHS3Dh23U4MVCvcjVv1OSgRbyOE5l31xZUx4J9wdM+sfn5SuiC69KFEJqFudnsgvr5dJu/DNjcr9L30xDvK/CBiz89UNH10T4TmBqRRwSi2jpyc6kI8tLES9wwPdxcJr26gh1ThZd7jXRTtZKgWGFidGGEvjtCR1v2IMbKwFoxWSHDLi0s+D7WjihraBLUOZXEXnTN7v8sByu2wJ/iKOH0//bhxeJOEXTy5dqpZ3rKchwJJbOxr2fqapWvOcOMspEHj4/LRE+OFTyiJCJWGbKZpSh7Jq5DZWkAM9rc7xI05iukFlqG6HkfDTyuzT668zU3i3DOpprXBiR6gsHON3y3kBeBp7OC/XzJzHv9fBaPdpY8KZVyampb2AgUOMcUkwG20XD8nk1K6WI9S12spzt0OVVyspHJRMOv4YWLZJeYMLjmoljr5py2yuCJE/KnyxSNdKzxRxOfjLvS9yRdmwMt+X7NMxLYa1jIBeMkyNw+oBir7lbfk6MNEH4FM9qpL1Et53T/lSZjbeFjHcSZitllmDp+loVAuiZLckXFr/H+e+HCOuLn9xjwKbvFooXiVpnB1jvP6zVHus7vzgJrcYu+R7167stsW3ut5WfxfT7cJ9ncD/nSgzr1M4uz8N/PUumnxeC3TRyko7rzTNLPcm/ceL2F/8lFdRkU2aBE0N2B0FHGIM/0WtTx62HsYlxo6vrMaVK8XlzDMc0cwpFcRYJ6AmsTU0So79cbcq3H4vPwe1MKkWCu9xmoWrkRDG4YvXDjLOdXTG7VaX5ZPZuZtmosgDRsWrTfhK8NARxR0xmEElh78+hsW3Sk1PBwrSnOY0UM45jPhABtMlup1Dnt2ixu/VYZiNSL27TVHyfOGiU1JAi8RCu0KocN2U5yvZEixuDGA+GKHMbm3FOoydMCjUdEDn6n21DVEFEDfTnmfDAIvyspq+JTqYOzrjemvboLh3QIquQGSHmv4CrwHWkGCz4abPQZ1lgQ+uFtGkSkMaC8A4moer4OLcaXNQIT9od+XfDV9ElKW3SkSI90Rlhh1kJZKLDGgl/vf+D9YkjvhflUcA5nQ1vYO8PMF7EjacOzfaH5Y7fAAAA=',
 BRIZZI:'data:image/webp;base64,UklGRpoDAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBgAAAABIJO2qX/TU7C3jYgJwMDveP7Lfx5A/gNWUDggXAMAADAUAJ0BKoAAgAA+oUieSyYkIyGoFAwowBQJYwDUcZX/PswejLbw/y3ooNNgUHNiX8IIs7CcxuXKC8KRL967trnN4qlTQ7vMyrJYB2PAi08Wt0TbJtp4vW+00rtSQkQFVecX3AT1+jcYn6nhlYUv0QsBVvCSZpBXOmX+yup5Wkf/45znZeiMZYW8myUwxfVqr/V5X1hdgPGXeJCbfFI/hpWt4QFyQ8OjrrAgAP7614AS30xJeRmok7dfcCImyumYmicWWCof5rPFmBTetoE2gSCf4/dinTzkmKQLukqRr52pJ5cglYDy/CgOwUJZzJP9NAuiI2GYUnhYrlEJ/2xFr3iTEeIHWMxk8uvOTIq15lVjkSCXH3HYLZ5fBL8SmCQ9fUGGHSJGoVkdsZaF86l57XpTbuK1jP+J2CJC5oCNVTnx5Zwq8cOeoo3o155/gNYVbE8FwFKfb3k/gABoLOy1PwoHBcpd2jku47nE+s1mMTZ/AFv6M0dLfjgY5diDQ+vFwajXeo4u6AOCg6OGnAEqxhy88bu7JLMWA5Hl78zeR5ZDiNS/3boRVDFPzbVwYDLME9kYETSLRoL818yKPmHbsTN4ETF+ETiEjyNHYyAG1dvYUQYXkr9qV+HZ8rmgR4KEp6PD+wYwGYbhWkfSZLefDlyPIN2jqQFKwBKSxKdufGn0uWtXcs6ppjAyXr9jAkgE4bhDskXWKLOKxY5AFuIr5f5d9emdXkw6jwCqJS4nVTu8sdSz3pvpRRoQcp2X25/vgBpB8cGYqaz3trXT3Wo+IBSfEW2hZy+5K2HVF2MJd7lUIRXl4hDD28IbxFWeK+A/lCo1fF0Rc8C10TOBwfr7q/7ExcAyFcTeRPoAEtLMz/iV9DUAaQsio8Bd1eUQmjWkK470ZBmND0yNO88l/zLMf45FzmbwnPXfSZZzoqtidinltv6Yrx8jEpirCxXVZa4OrEEWrwpZbGzBc1Tk4ERc75Ci8tgshEAoIWuRixaoA0yF9WySUxrBncUd/XI53aRwCD1eeyEOOzLqt2hk51j8/3t/K9z3nxfaIbd9cTKNrC5PJP92pBSEZWRSgslNVlU2vYpWvIpagqjNSpGu79kyxYlTovv86ZP/zmWKZID7V9MtEppEW2/Tx5AAAAAA',
 TAPCASH:'data:image/webp;base64,UklGRkQFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBgAAAABMBTAjP6lJfBiu4iYABFgB8d/+K+H4C9WUDggBgUAANAWAJ0BKoAAgAA+oUyfS6YkJqGnlml40BQJZADTWLBWcOQ5ygP/yPqm26HmA83XpAP9B1IXoQdLj/iJqiMrXdy4dMe0Kmv1CmK0KSIzt1JcJwq1Vt9xLqr/AlDt0z/N1TO4ofWzMf0qfz3odY5RqTAWyNvWC2Cd+sHImG4yymL7hBE7dewygu+E7d4/w1RZX1P/8Liuaqm9UF+7yx3fJ0sE5LSKpRyYaNZ3uiAFZG4ESuXT5QAD/LKrPSnQER5AAP78rRAAUP+q5lmH3QzwQ0pb74e4yB6ZO5qCT9CHEb7B+UE++dfqUscurG3v6m0Qm898r43LNWXOFHwRvG79Px3H18w8fwq4/Jv86BcsNWxUj/d9ZdS0fBF9X/Bv0qP9r35ZNzCjNQi/xiTzdJSMLPtLYQdq3fsmL9H75TXSR1sQFl0gxzpaoJjulvJCX2CJaEcYk4zvtLFXydjZeCgasfhqiahFjyt1QhgpqmF+cboUcdZ+Ob1fB72J2vl58pG8NtOHeHYK8w/wEtLr9AlIczq5T5ZbSTpzxn00AQM8kbwVTPR9Ukya6SG6D6inIT4L7sczKPpx5tOl90mECqJeqNSw3PoZuDIgM94fhBK2ecJrAu/Sq9QikJLnqY8HZI888Lbk5DMpAvHgCOxSPsfXKHOuZOUd742qC/G1l9/Z8Wv2/wV29fn304GVzbU/xdq9mbIenLAWkIF0+IvQb8VaJ/jjoB0HB04RTfhkbyw+iYFp5jZFUzeaKlArVgh5VmrtztL2P3yJaJ3lcj3PADopfoGDpi9mNnBundd6U88eYUyN4oKY9Gpz6VE9iVoG5EVVcxtX22ebVkaUCVFHlx1sfaHxyH9EBI5HbTRpYOtBGl/0S4l6kRu3R/BlbaCWQ3pEtUHAK2hV3is0jT6swkAQTam68U7hB/y9aJanybkBFkIQjIZtaaYQi7k/Uok3D0BdTOC//FOxnSwVis5povj6k7CY4hocUHs6UHF/4ONHHDNH5/5OA46ddg0YoXXNlpGKT7itQoVhjKDU/z4+V5RGZLc8SORgNswoz14sqiTX5r8i0ftZBRkHGBxmqd5geqY/+U4NTBbUAXwPF+3Wwa3QnjFFlt6bYnbYdD2zUjaQxs7SSXO4+K3gnehcQVb8DbSC66F8A4lze0CGg6L+io6/7FL/PUNd0rayq9/kgubfXE38iR6D/06DUjl782peU2ePK9QXFX5MG/8IN2yXxlFdlXGRoYUtUIp6IljKVwjxdtEiRpjaUSo9U33SGn+GwFY5GNos8JmfCYJKPZ2sSHjJgt8O4unr5cHs65Quea6q+Txw6lrJJI9tuOHrnOQ6XDCdHpEI83hxgO3JNRb3/c1YrWL48upZ2sg/Nloi6haQfUV9o2tGPp9r5UYOPB+4o5v0Otug/vxpLPQ2SS154zogYQ9dyvCaymc2Qffo7L/gpIkwQgLifn372n0r7+nW1RmzKGK8SCnNkG+gPnNGiMQZPcx4GrmSin+gczY42FD3zgqTGV2o1+1wZRTHs7G5HCJ+YkCwdIAa5bvmej4CIGJF9mlJd8ehekPjjJiLEoKWbTiN+uGbV4I2Ek5oh6+OG++y3hvtcfM43bFLdTVAyoG2exxGuqXijCPWVbZ2Iiracz641UBnvu0z1dWMCx29Xwyyfj9Gw///04Llk7qcmbFSI+Kbvt5tW8HQw599M9mQSygAAAAAAAAA',
 EMONEY:'data:image/webp;base64,UklGRgwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IHoDAABwGACdASqAAIAAPqFGnkmmJCMhMBaIgMAUCWQAy95l/oGwB+f3lORY97fv/xXqz/M2878wHnO/jN7cHQ3e0P+mfsAfqr62f/a9m//QYLD2QSJXYqmpqtm5kagL5s6BHD47wvOuwjBrKGG/ZxJ+RO9RYU+3JT9heiK65P7f/9DfTg7huWOUTDn7VU9KFZfddRivoTh7jLGoDfDMnSfhJctqwpa1tDX0PnhprbcQVfYMSo30T6Wbi9jYrM9PGA1+omXoH0lbAQGQ6P+/bgAA/u0SrKArQKfOp49U5GuvieQaRmBJt3hJOqWrhOVdD+2ABPjNtqp2aeElstxH4QnQoTAI+fx6hv3UqXGmcWuaiPP085PV+DVJ3HHD6GgvR8lU7NjlS3WfVvL8YJiQwgZu0AX/ZSPEdr6GSjf8p1+4vMkdvllWYG9NS9hEoRTja9PhrsmeRRU/AAYCRq23mVTUKoVt2a+0tYPkIrD7D0B0kQDd6757Ef5F9HjiboAASbrgdPeBymitkfbaj7wN4yIsddPk3LQOG+sKppTXTKtEyp1PwbVY5ATqlfkTsIXRPhFthf9tGWD0vgDyoBri0crQYJxMxy4qZO15ygZAZFVdmggGFBUx+c5tLoAhEccHkGeThfmhf9ffoWyNy0fvdNe90ICgYYoEY5uZ1cXDekr2wu/fskct1xz4zhhN11Ttj5XOAowf1Cw3RrIe8chPq8NKa6t1udHfzkRO940Beq1qIvPC4jc0XjmItHDkDo2H1H0w3UWOgPcxpTNfJzXG7kCy4chBMz8aW95DuiDcIA9IV5eP/kiNj8xV+bCKBDU8JSSiDA07kiNpoBUIvIFf1rHViIISbfzm1naQDXxQ78V+LIKfxI/RWL3v87juQoM74OC9T5msHeh+uuJmpbSLM43VrGHWN8ZxzP9LBFrgGnd7PtACHhOmG5fHiRXbgAAAmAzRU42L7w7NCh/YEBuoAFVUtWwE/1mqZkft3knYj2CYi+ryw5oa8Vr/1gj64vYHH18JVw+IrQqNLpoHh9niTpt14hXMsIP4TM6sfMPAkBDWopVf5uoMIzsjj5K6KpKOXCN5ir0ZADaTlyofajW4hneyZzhTy1Gvrzjn2P8//a4d9YUM+qpu/5TrxvQ7UMVNS89PtmjDsQ/fzXWD9VHH++ccQ91egWb+d1tWKAAAAA==',
 KASPRO:'data:image/webp;base64,UklGRh4EAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4INwDAABQFgCdASqAAIAAPqFInkymI6KiJRM68MAUCWkAFePf2TtB/yHKPnukQI5YIBzLX8L+u3m++pPYF8pj19/tp7DpXuNj4hxVv1R0xFqnhahseu8xJMiaGEltq772wm2iQtLJCbuieWPeofiSF4449r+LEacN+6ZvSkY0B0gDKIQ6CyqnepanqHAvuCkdvgMTy0l1UcMdKp4jQ5PbMDd6CQ0TPaEz87gzmBipklitGbSXUUP2DIiCrxT5ncgAAP7614ATTUK8b65cCqouMP819Y43Clse69pDQsgG2/NFcnP/h5BWUvqDE6sptTcSeonhAmyemXMDuh6JqlGvp7pRawpl3irft8h9/e73/TmZOFZCXWobyJp6x/rCmKhE+hAa4ZhJDwVa7LAFvwC2w0eDK1IpAh/n8Lp2/S5jU+PHIb+1YjoTwxk7P0FX3Jy7P9yzjNnSbzHuewt29dbKkb24/nkCHlYjtmiFAnibXjAIkVf5X3m3nEl4S4/PeLCP9OMbwFcSDw+0CRhUPEimJ/PMmdwrXK+v155+ioebBoUZYXxe4hkDwVM7p1ZFaKTGPUgezS9AtChJnkbHx4xiVFQK5GFh125q8w1QXfKnWNF7N/0t9CVo+//crulcyQmvOZLqen5Hj1uh+LkiJuYI5Hp3CThtz1SMF1bCMlaQPMsK3UOuc+fFI2bbbYaZkeXlav//OiR6SDc4sKWlQEYo/PUa09+e1L6LpgpGyaD8paMp8x+/LDSrl8NJk5iYStXY/h06BHht+v/AI188jLppip+def+BATlBWDhG1iynYq7GaFm7XaU3YKybLr0B05PCrUctPsPg5boddiLl+lcd4Zxe35HgHpzWxlv/sbmKOALqksHoHrbIu3K7pXMrJIia7I5YKs7ZYBiiSAFycKrBJKJbUY2TKJWNIKRXlmSOK0IyKZP0kkNEhNM2nh03EbXaTa9gnF95C+Pzb3QOTr7A8CXX203Q/L7dcC6pAqC5x+nzKHMlwUciPklWfHcnj9JOCmNAZPkBcZy/E5fMWLScOFZWfS6auvBfT7B/sennIOASyj2j112Em7bziE33LH/aZfUQAUi1mSFFYunMMI2Cwv5kKllwYtWPz0/AHhF9FWwQ6S7DBZTQ/fQEBZDebiG/ZpjRKcnPdB8JIdo24U8aYFrJ+nI3bgWGHc172vnpVjqNbtLuPwzF+1FVmAKQzF/I9+//KgRxNWT6rahmjQFYYlLYv39MQMmpWd7zOSf4LZ//LpJqx5UKNqq+NjRome9hhwPSyK6aaVvPbix34pvBmLzqGXL4OvEOunHhpAAAAAAA',
 ASTRAPAY:'data:image/webp;base64,UklGRvAIAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSIYBAAABgNxse9uG7r3t0Sbw1b7ZS6TXoVw3yDUrGBlEcCEEgvjxpagG/NJLRDhy28iRJGDyzB5j6QPqU2Klf7bceHBKb7M8G1ReieJwpuGoejYspKd8tAVgjRXXEGssAO+8nI7MZA/4UefcO+UD+0kmBe07wAicVgxw10lMz8AXOK/4MP2EjCEWFFrBKBGjiKMUB8dJzkILaBSNbiwtawREirHNuFe9hwWVFveZaKbwQaaPaSQlbYUNMboUxe3Lmm91HkF+K8KHyL4QZviyZlwNw6zFMmKxDr/Xawgo1eUgA1iAc9UPcg7DicFlkCXvYhnkgfWMYBNkC1q3QUDsv//8+8/PYba8ePxzf2/F3OMl79zneZA+72IQnvtlPaPDDc6ac2Vl/XbMfRf2nHPv27wKew6fcX0b3T0YoVtbXaLvPt6W7kU1+bqfloqzy9Y99ZJkZ1TdV9LwjKl7G6tk9nm6v55Kaoele2zTd58pu9dzz+3udXtUVqktuN39Fl+rex642T33K+ozogJWUDggRAcAAFAmAJ0BKoAAgAA+oUifS6YkIqGmlir4wBQJbADVAgv+q6qz4Dzd6q/NvwT+RvKeUz54PHH+4/qn5AdoDzAP4B/RP891APMB+zf7Ie8R6Hf7p6gH8j/vPWVegB+wHpofuP8IH7b/t57MGaof2Xtm/zHLBeqvLjsP2qt1rhBpLJn3kb+p/936qH/D4DP9oFuyyNIVOoSHuuXWtl63WaeXizHkTI605+5Lo3pyalLXiQHXw9DEkHS2Bo18NdoSg/PsMxlcb9gEiXAG7IKuPshPoQ0MMHkIo9GZOIwZaPmjX1rEGLKH7dclmg2EPTwuhOauXDymmbkql68zyw9gxpOa2JNe8xneQL4vtwU6wVml+RdtbzmcC2uut5jVM5ZiLjfDcbcddHz8KgwvH/BHLKQrmUOorfbzuGVHBQ5ugAD+4UUluv+ZHlkHaPc3mHbvyjlepWk5HxrvYa/g1cBYLrt0G4tJwyD1h8medi81jZAxsvrmiDVvCY20JdZFkEheznnW2uSg5R+l5C7rvi9pICbH4KZZAybW30mDMoM7hvg394xFlhp7vO1PnEou0eiSaCGmszO4Nvanzl+75gP7SxgXeKuhfE38dOyK39weXrwAhrsn430JOV+Wz8U/tZzHLdBdPllOzxqFx6nUiw63VPAlhGV0EYJwEOu27yjZ1/G3ZrFBbFz7pi78oGsuQt2JYkFByIyx0dHafQLPJcfCM2V+Wou1vgYFO57VNVUUQBE0kyO/PeneDABejClcFH7OGeMdzLinm2UV3seOXm/rE0USjMcx6fZArscUPA6XIAzEZW2fJsiBwkz7ROkGehgBacIbhw/vXCxGTzT+FXJUqGazwZqre98Lz1VX5MJ0/IwctqGb/Mpk2ReF+8BSe3uNq9zT9oq76e0ZZTX0sB3xhrrHDno4LnzY1nfzPXyWQdEZIzn+jnakYGYPPZ9LHuQ02U982wmsvVHuYSX2GGYztygthRt8rXN6urbxIFqq827AU8T/wS7WdlqWLidNn+sawmRCyQhCYDCvJRnwVZGbE2sSoio9rZOgHQzuwXBkdattj3znke1iRKgR6v62GQYqp8XktAg8OQ7c7N7LTHQzcPAXJPSIYPdTz0trBYAjwzwb4KG6S2HSvij97GzE8x3VZ80h0bvcWTjCUl7zRoQsUpxrGqTDD8ctsPliq/O5BegHYhc3CHVjwsjPIRRxGRwM2JkPtenghqH1kkmi9L39MJSn98UI2y4qC49qSmuu/rYPX6MJYznvUu0jSPLzao82lJyXO1gLnY+0D5YNoidKMHFftmIx9RRiwRCvyXiPVRMT6ivLkjDMZb5apYY1RMVa8GeUu/zanf2sYpHjbU64Op9jrXu/O4cb9gFhes1+U9YYt8UBhlN5X/hROqM2b+I2aiKwYdRp7meuKBCOP/KfhzLrueXDPqorYnaPdXkzQZEVxBPYaD2ZuEa5eJeVM+Fh+nPR1pqxU+UNPYdh6lZnvqrtdBy7X8g/+O/Bl78O8a3k1VpRkmYaeihOIDSXPvJIAFeDBpHMzEbGNtIGv/h57WAg/F2BdaqxJ3zBdVSHkRNadrtljF59cXHmmdP1vfuC7DvbOZu+2SQ5R4XLiYhamUy311MezT46vFZeMlpwrttioatQVp6lwJGlt7VheR7yLtIRkU7wVDdFQVJEp6SMy0Z0z2UuskGkuA8LsBnFo4WAFt4Gh2cdGtSXehdy7TWpp5Eb/zhtDoAHCM38MFtseK1+foV3B5Z8Xe95CB2PflqPpkVqyCAx+vDJlhSgq5MkOnbe6e84bbW6oEVTJb816ZgkGgE5napILEcR0V9an82aGTR5zIvL+3NzKXDXBO/hqM19gb3mvZzgwQ6jj5Ab/nM33hvqwx6CQoKi6wukWbj33Z4om7vp2Xm/HhRBbwdKKxCis8+5kn93QkUvAnRafkNT0durYgmdmPoYr9D8XvPDFhJKJihl1Bl+6qBXMRmj8xhGjjoDC5sHH5OOoNrIntvEzi6ppALGBQi811UNfAHlAHmYGMZyec20IjqPUNC/SCvnz0zIILhtbqk96i3aa5NVjDtSVNRN3P1PUeNDqjl+zGBR+4Er8ESYqeox0zogtXEs3nMitNg/uxd/fsEybkxG4j/HIIDZw3vZmdxu6BJcYirAcsca/luZiNj+QyzGcz7lKNMuEPP8zT8j5ZpZXfYQrXDLduCVvFYlH8B59RpYkSeDWL32TRZujNrFvanM0b3iOPoWxlt3aBG8Xo89vgLnJuyxoQT8aN9g8S1JmRVKg1jrzMzDgxlExAewp8BYdDzdOyOA1x9fSVhjxKwC8sMsHbPknG/7r70IKDXGSsasN+ZdWkTtkf5V8n6tJu2+JmSe5lCMX3nlhkok7b2QqQsSsVeHuc9oy7bPQqUAApQMXfI5KDva97SQILeH7rH4jilvfhBwgiuPLG8Z9/l1htEdp8opvzHgjtQuTlKxw8OPNV4QEAAAAA==',
 DOKU:'data:image/webp;base64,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',
 AOV:'data:image/webp;base64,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',
 ARENABREAKOUT:'data:image/webp;base64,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',
 BLOODSTRIKE:'data:image/webp;base64,UklGRoARAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4ID4RAADQPwCdASqAAIAAPpE4lkiloyIoNnmcoQASCWwAtN/MTmSpOUe1L4BGLepvtejj+8+oBzy/MZ+0n7M+7f6Nf7X6RnpQ+rL6Bv7VenT7OH+QxfqVRxzxidAftn9s/cXmD9c/8D0R/mP4Z/e/4D9vfbTvl+U2oX7P3ssAX188ADVT7//8T3AP1Y/2HH2+newN+hv2F9lT/o8yv1Z/7/9X8Bf8//u/XJ9IVDtk4LTuZlBFrSphKI0KOs1IuxCAc7wsESrvDqQg+fFR3q4kVknqMqgkDUoNvibcyl1jvrYS2zSIp6uuZm+KB5PqjSQzzeJOfGyMFNVsj/LlXR/h4eRWyOS8TKWmwWKFKbxLqCFHxiy0kfUDyIA91IFf9CnNC1bitsnxfzq9uEFKIXX4c76mSuM1qW/Psj3Y3mPwXnwAn31UwirHJsZFpOBJWQA4R39tRXINz4nFFdn8LUwalLk8/JzVO9/37DyuFmrKQWtg2lu5K76GbcOX9neM5A5s1KIjJ9brHCK06F/frkjue81LL3n/AcIZXBZD8B2II4/rFbqL+ljhLIN9d2wXihtsizanuFugGpH3gZQ9gaL8hciB2qBv6BULLIiNSpCSaCfWIGGQV+G0JgNjuh5ONUk0G8jYJhM2/yNaokztqqEHk0tbmE5RwuYGidbn7n55jx9DT9pAfjVbwiBwncAA/rgsLyvFPjfX6uFnEr+B617xI1CSj6UYXtq2Gv0eoXSEBMdCDknT8f5mB530l04JfJZoCan/5VzfzFs6537P9H/aHLiYoSAn/aYOX7tiXuCFTQafn4Y1Cbnjsg2OK0kAJeE21ZHbpufVev0cd11yW0VVQKEMDYIdUV8t69qGJPJzk3tI/8lW0sYPLDBX7kng0PRTA+1sgD7i5K1kgFIS9lxxRGN412191ffek3kACIRXSw1QqArte0rJ+vVfiK0oWsDXnBkrg33iLPY2RLFWDZ9xn54S3feZZBw1FBZlDnV4gUE4i9oH19MZ9LJbU3Cu+Xh6C/yRja+GaNR/PWgONbXpbNzOR3HkYzAT3u0uODbZL30ZxmQRkReKtDySByROIVCvcTu0q/hKe+S40Q+TgF2ndaqOXZaJHO+ujspN1GhjUq1Rtm4LrdU64J3/jfsdv83/m6W6m+B5CbC6V0zzS8I9t3QlpQX5RSDrofPhG+p1FCfe+yUNEIhIVlXpJ5VBJ1l/0+BkNv/zNa/F5zI5qp3MJgWFqBSOqTTv6EeRDLC5rFIl59IDB/JY7G+dei7SpWYKFZWcHGai2uwwmw9Nm/4I59SVHa4yYuuFTulYqT+BPLa/i/nxox5mvCIGU1Y68AI9V9oJ8EHet/rXW15H3kP6SZ7p18hTXikrbiX14XOGRtfvxRjErB/U6XIqM+ivHkJsk5c1swU6UULTWV6QmB+jzkLBaamB1RMRPxkLHDlZQ/mHvMra/6yQTJz1KIYtTq/7JhUVffZwSFQ73pDxFri8N8+AtqFzBGZmEFf3bXpOj4qHyFvx7bgnHVbuVX4B7Ht5rRuzSPwsv801V4KS/pW7xNleS4k2qUnz8+ERXlLqRkqUQzLMb1jyRGpGvGvZk6Z4m7DBZSymnx91Uu5yXhXwAD0GxUBB63X0duHgzfogsZA42HRo44ExD22hKtnJCUzjedoIMNKa4E9pyqZ1OuEOoHYbY2iGqwJP23DzesFPWdS6bd54iH9g1oT7gxeDlxsCNcLH/74ScLQTGKluaHxird3hjSmQwBxGxl7hq2AGBYko2DQeA7IAN/9pG13e+P0n8lV8mkteCMUFDtKPrZsjh/dyLhVRXISye9dTD/vS93vthe/L/TYldC7PouLLpJZXlxbjRFcmLiEORN6BNASfl3adfBtn9y3Ep/O7xmDPmicXHMlAu49iL/anu6i91WCoYi15cSbjP8t0plMWusx5OVj2YG1L4K0tOoTBgaC1QArd+xBrH8TMK0kDc8GR9PMDkOILwRBx+9VTq52gF0AzPWFvQIBQETKYjkqvmftugl4GB85Qkg5MLhVQwg9/ItR8GaQFCqfRP+uW2phHg9Y0QD1cCkoKJzaqExA5PjAPUpJePTjy0QSf/Yx5bbqEf8ZPpDPgA0rgwwtKSvdcUhHkO845vEr8a5Pp8eD5HVsOFgVzuhy0tXRJhZYe+vudNgz8SmdRKhKXhRHg0TRgEJkL9hITvjRHqUMEm0Zs7TfWJXG88vLBSH/vWvZ7G0oWxFB9vktIFI7kq2mL3BjpYK8pxlgpP24SZStpMSjUipyw94xt732hgsCn04TpG+pljWoZdw8TK1B0wAFRPhxqVIfDPZd/S2eEQlhqNK+9bBzoKCV2s2XQzTBolHH5yfCp6AyZTS3pzIR6BM5m+EL6EcmOSNBtZCdI/wahwkyPuC5tb8R2HmuOr3lqcRC3jdFB1tUZmEqHfs1tJvRUXUqqlkkTFwDZ65xbH4WEhhVFC4kQ09TiAmgZMNeQtxSLuqq5o7RHuV3hYojngkMWZgZb94nWgc1YfXXXp/1ojqdkB/Uuz33y24DZk+wMzMfVfKe+F2qM0cRXPQhl0b20NqDDrWHsisOp72CK+YiS/BOkfGy/qdH0D/v5JR5/6fhIJbEYri/8dSl88wrk1Xiub9dGbkIr1IAXCeE5lxZkGIPdobtsK51Y+yNgHqWFbH+GmcyOEFfpzJWDPuk/WhBzDw1Ew1BATp4yJVfpbQlLAAt06sm+ZBJheWs7nNpTY5dxXxUxVt/kAqSKEC4aBYWXws/bg+mQRwbKUKshq2NWul75BaVDzisYg3kLOmekL/jThVnC3sXgpDBBrNnpH/pf2AkAriCe8x3n+jhNT/e7yx72kfgiV8CeDWUFjKNgY05+X+YsXvI6zUGkJ1PL5l1pkZJTbDZKmYUcb98lBfHqdu05MvtJQyt8DOA7emxfKgvXLk+x6fe7o9v1HZZoKiPECefTYicfn8vB44Gy1oxyOvEoivI3aSRC/shpHNygheuWdhHXqjvpQ0rUS1TfeqPElZ906mWNJmqwExbux9NYJqDCvSP/Knz0uq0Slgs+0TbHTBPM4n4BPTBF8cq1ZhTGGKo7jgZHixRMo0Rkef5AHk1z5tW/W41vpOnk63Ru9OI6yLxcRa/pyeU9GblJZB+jN4For7kX5hUlge49OfS95oDHCiDOCOcTadFd/JSfx0wMLuZ0K5IB7TRLLZr713KZg7Fv9De5un6IOifJoSPXNFObySWnc958ioA0Ow87fAv9G16Lu9nXeyMvf7Kc1Qsk/ORCkjZxO3VPr7mfLnKVKkVJSQQAiMlNxugrCbugC4tMuLEiqau+cu+Y3XtXkR05W5BfUnrGbtz/g+SKv9UPY+52mrYGu/ah+wMrYnicc6arMIqHO/GmL1dBvDYOH7cyMu7T078Z2AFgBOtbUA8uxL1ul6FnABkb5a3pqUGlA7YKWY1RvHmLfIGAaxQbMFemnU55IOk4Ymly6D2G0fFRb8RcQ6LDPAhEylJxBlCMcnRSyO5EWEbiNU8eFAEPNSw1DOBF5MeaLO4qPD6Iwn0bFimaeCWMMlNzVNCU/zMShhlIvIlE8cdsA6Moei0I0tR6UmddBHVhKn1B558sgjQG/bL4hKzmmXXsiKiK49C5gZKo8mEZrOIerjOThNLufTNsWSayoOOWKq9PjHnbg5oMI2GgqLIJNB5xSnI2VfCq5WV2XRJtdPQPFJhgOtcV1waSZPUBwv970k+HcsSMe00VH1XgXy98hTFeZ7+tA0JaFV7kh0xhaiimyvbkF4CMETbc6RD24uwlHxM127H0BTwxMHC29IXP+4LTINjhxPFciFuMiK+2e6+dGLvCyl8KtZXotgWXrmxtqxjlnJIAu8f7p7AXNSAe7qHfB2fpYSjfRIMh+td0Yuwkfiuc9Wn923hQG7ojxnUIG3FwDwt3SRlrlRj/iS4BbXVVsPycwjKe5yGe2HZ9+naBYW5UBX75IU/IpFnJiR18u5cRFqLsbu1QlLdhzGwEkijuzfkJtz2jEPZZZEHeH/bAJciQsx7Ym/OAf7xnxHtWcVx99YurdZ63LRAjjgZhgPnWuQiXEoqcP20zxCTJWqTyHEMCHh+4/s6Mwt0OjBKqu1R2nG/WLgWxOx01hKQPrsjP/XZH2tdhaXSeSDAbOD04jzyBsBYS+R3NzvcwWzv2HFT0VJfgX3NQXG1maxp+U6OyCZCpXFPCXec4hrhASlkGsbQ2DSYFIOeDKp86Ed/lmnJzE+LxY4FS16HMkNldoJzwhjwWwaE+aoshfIfirVJFtZcqxwhhGZKln7ey8ZwEfqISAXEAWq9Jv/wjSFXLXn5HAZSIJJ64vVLtUhp5/EJgs9MqpNu9WzlTZR2EGt/uHKiRWH0DE9g3C0V4/DCt7JkzOgl9qG/R2v+IfzkN1clQmh27VRlMKq5ouUY2MAnRfwGD34psZ6Nh3DnK9cMHHCh1MhqBOcvLfk4AqECt8q3M59sRbjUNlDa0J4vcGsvW/tOh2iiUr3+1gTGspdBl6R87+uLhGUqAT3okEl+xqpdD7/k9FuDTgYoZzdl/BQSfB6x1254UXCE4yEOJe/t39xYlTbrRJ6EkmFYWGe8QGHDmqG2NI8CrzlIEucKk/fidwwWQc12tQeGEIJ3CfTXpNwGPK4Xk5D+vB2AWmN6Fv5RbrDh2CFhzvM3buNecxitv+22jFDyEDAKryg1+sXvFv/GAxrncuvBm4bo7Tf8bu5DujluoD9UXEKhFcJT6vulp5ckH4SMcG+riu4LNl/SIUheqDl/zkENnUEzaDml4m2usA1stol3+pmAn3Sf8Caw0g7y3bUvE6ja+TI6ft1cecM68pDJ1Qz/4jv/RPjILCx8+Fle6QN3SM1u5Wh3q1GVNj4PkCpKgTdO3wy7q/kCm+hxxI8sWncQJakFCYFiLnP5PzZtmWWZwb5b8W/RP5duOrxrKpgLeAt0McbloivqNMNyBD4CWaJWuVHWvHgPQv4r4vg1629d8uTyfZYHuSpsVOscscGP+ftyfVd91Xht/zO0jubD/Sq2U/e7QHX52YSGwtPEVduf5C8nf3oGGlaMy8ayk/dAubTl5oTtYDZg4Tp6eBLnwAN/2GzeugIp+3jsgJ/oY5EpNIP8Jwxyal4xLmmxxla/m7luNh3v/ubYn6/YwPBMxUyapQI9E74mZJyj6S/PvHZht3X0+foqYoibFQQCSHv862jzc4MKPr49c/EfRO5q3FikLSt2of9RQL8J5+3ZQey7ihXANB/bfx5BHQTZPAqaOM3oBITElwKGP6myxKPzbD3g1wd0PZ2aC+bo3NlyLtSE76Vlr907/iAARvHN/poA+2AhuX4AWnPr870XkLAWsyO/4huQBOH7k7N70U3NusM5rV+KWtHx019Dk1VMaNeoLvzvxBfxHVsLWfVdOGcVkZIzLN0vBE/oOtUBMmVEA/2nBrYIa8i0SVZMek5+Agu/hpeRpsHGYNPFMHERf3LKBw6KHBQnMT8MLYS0bcsx7OAN9p5OcZ4DE1WlYYxoI3CI/hD6G1mU6XNzY7UCXJvzepsEPpobiUzk3SjBiv1Honuf3fDpQoTaF+xtm4D1bJfKTMgDHIfKLWk8JHEwJTKjH1h7a51xt/S6q57fxr6E/9/m3QX9O+xfRKzVM4mLWP5ohhx1n/+j1omDijMsgnalVWd2jiwcUzODJVMfvuUH1D+T0aobb/hePLB8itti93T7nx825l/LGzJFNd/+kAF1V44oS0+XLlvlD1Y2q5cSKPpWc3Dt6x5jB2GEsK1iOwsARjQTLUdq9F+arTndvFbemN11+OmCwBwPl9AR3Cx089hx/QDvWu5MjPGKbpeq1w3PdW3cmYAReTDhUhiHTPXy6eiUDl7w4Dceq3tgImAAA',
 COD:'data:image/webp;base64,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',
 COC:'data:image/webp;base64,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',
 CR:'data:image/webp;base64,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',
 DELTAFORCE:'data:image/webp;base64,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',
 FCMOBILE:'data:image/webp;base64,UklGRvIMAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4ILAMAAAwNQCdASqAAIAAPqFEmkmmI6IhLRgMMMAUCWIA0IiPLWwFJwO3eLvb+9Bu3e8wH3Ae8/+AHut3k30AP1m64P/A4MB/gO3n/W+F/mD+MS+bk/rL/C/vHpb4N/HPUL9gf7H0JYanKigP65cVOmV0A/Je/yf2T9H/1T7BX64dcH0fG6YU1un+XST/o3BegLnmL+dZCZ87aYUt0eZms1jL+8pT+k3eEU/WDn24zgizhs9FrzRXdJhYpj1NvEQPWdUvQCEujwXCOWyq6YybKDXu2Lq7dFQX0EPrXPBhGpnGdriaK02SGMtn3rV/d/hQovdATsxzuyh25sx5crBZLLbzBr7iRInGDPDVHL6wzd2sIrU0O8qopl0QyUuraYSpCY/dl9FdSN0FjmfrQW/J2ieBvMhbqOonkjEtLcNKomDN7gbn20Jj7CaXFw1pC4yDhlARi+VgtPMb/xWFwxwUwDU3KxNMbJ4X1liPgZ619x/nWSlYJmaIfjLM350gFZh5STJfvTn9jxp4elUh8IK9VO1sO/8t+SuwfljtcLJ6bLJHtY9vKzFYXrefDd6qGeWKIj7hK5cqYAD+/QsP9YW5u/31CNk2/5tw8Z+UX31734jpDH1YO563OeYhe5fOFVxILdRBuL/itOsQ5eB90g+S6rZfzx75b7KdbJjX/d7H/1YRKghRCOqWrPe9/o9dCgA2nGnsu6HsdLwJ/TTf3KGcDnLeM2UUiuEIe6K7jga5sA3qkcFCo6r1DWyA87+sQ9TPeuRoYvMennCpnyZLFTYicnXJKHjt4/UkZRN5Ri10/nHAverJ74rWevOOw1L8aS3JlDUrXY0lR9Ydq/tTur1OTLG/tmvzQ7QY0WlE0vfJov7VDtYbfhSs3JIpNccdzKnlVo5eoPyvpI/a/2fynTu60dnbDkVoWDTAvPTFZ1Buvl/gY2y8FuDjQ3cieBjHReu88QHPxTLZ5wBqfY2DnFtdjHSBITCzKqAf0KPmLdDVP4gH8pgohTulk53l3keTW7Xm3iluCgfP/CyUcUZo8PGzZCMofl/gcTRTdRryzjbgRar7ZG79b8MLhjsVbjSJ/mbiJyfB1L/QXeM650wed3El7s5l8PMVwGZl1/anZ2HbmpVqO3fWTOcwo0uiMl2el8BBst1w7ZqGy4tMj6Sf4GJVPUnU5QRtPQRzIdgPSRSmWPEp6sXwehMfG4JwOvB1mivx4r52+dSvSNPnGAx3wB+lmRG6qz65JYixcwW/vu9T9OSF4/DKuWWq/kKu/Ooy0Ob2HXPIUA0FODf4KSCwvBp3lbkP6FLtdmfkJc6bFieIMWjOWIAPvHW2acTMC3RyTXbQg/HSd2p4n+njDOm2hvFXuJ+Ga+2MaZVRTZ3FZpCyerc6N7xqPOTW/N7pTP796Slgrew7/r/LoKhVyP2r7YRuDVFVNb4hLPT8Oxz8wLKYB8VNFOpGivnCga5i1ftjsDo5JyK4fW/vkW7/QNhpADLrQ0vbPZvmW44OzASO0/p9EHy4CobkLPRQy44RofZJgE/bPwuIW3gYE7/www7WC8cac3AlBGYctuTLiSYv+cNMroFeqG1UMvP0zBa4ZTvItmdnbmX/e6ZSwI7vvpsl7v+yfrniWDAz/+IJXBGmBKx54jDD9kXhYItRV+nOng04lPrbhTGZVL3y9TzM/e4xG66abyHSw/fIl1xLNrN9Sut5ExEoaqk9v6W3XxpNKtJNacd+nPVVhaF2nPpe0TqAwbS0zsQvAqk6HWm4fBBgFdxKiuY3YTY4N2DrE//FhVy99rOqmSd0jfwcFKqc1DC+pzGap9+9yazw2HHQXhBHTpFsqUlle6a1a4svwmdYOZV11h1AUZax+q5+k7KAO4njyF7Hoiwm7xV47VcUHiYXE6L3E4m42Y4J8tbBwk8+n3dvrAF5xrcORzIzcVsN7xi1q4NOhTo+JlFmsDdDZcA4ueVzAswkbveFOEa0/4UL1bwCSTFOQdTZpBHPLfxHKw/pSZlOTcE/B6wosNXZjUzFJ1RKQ+ZpuJ47PP3HXuk2cDrlxDtVW01dNbWTfV8Zu9+WMqpnARL3aqhcmwSPwm3Vbz4x+FhXQxPOYZbvDCgJuM5tAG+AJ3Piwm9IQ10Axjjcz//ywrnxM6opFUl1o0okgkwSJ/eFGg2EvSdbP72En9kq4dm+6jHSmt+3BwOaBdHj/bOYgzELHClsz2xMdivrSqoj2AMENsw1esZIUDN417jJMEqHgM8+zZrjsYI3/QEavkPa14/t3ayazwve2olpRHOEx8Tz0tNjzpESHgRnGKc1gy1Httagz67q9wmofG0W1OCO9aDDfkav2sAEA7a5w6hqe64aXGwg7qEGtfZg7/OUotSORCDtxvTPsLe9QgSqc/EGTLltvFrE6LEE1Ey1ztpgmfarm1mlJH6ZuS2eegITfk54QJUsLclO0wSd7NGGxmKEz1p/NW2JAiJEgAX0SV195Dd14iooH0vDFg+7J/ltueYkTdxFiWCKtpNvEKs4qT++nG/QjEtj0n1Cmo5Py2pMAb1vdeTmScIAZm9pEcD0onPca3g4o27L9zAgOEjyIdPanTQXRViHBw4O6/o+wkEGxp+lt3ufdwOjCSmdPMdc1kLb8VDwyUbri98j5opLhQlcLtxNom6iC1sBDpbKJomwgCa3L2xyK7ZSF6gfkr0V/sBHgZXDnW4TpxaqCUbIKyWGD71fY+ARSCrgv3GsqeZhocsLGS1GrT8EweAgMPfTlrf2Fgm0RgpHyYF1Bq04eVqVEUMOj7qs9ytnJbGN9nvFfNYiyPzBC0qEEtaKsRbvZefirdCHNAULqbMB9bKy0rJWeNnjuA727No2VpIusvSt/LJ2NL7RLXlIvb5/fc4Fq1xCQ8LUFAjOHcLqSl/CeVpOtkm00BLbDQt2iYquuiMxaTuU+htqZ/gK0F0u6wjOzXxhvw5jXiqmfCrHx4bglnOnt7MpFKICHfxlE4r2HEDEPOyPtADhFHRCSWG+GhqmiXlix8kKuJ/lMx2F5v0H7xjgGtpCC7JNUkpEfwnEVOtdSv7sjRts1yZX/qs3JiwfKhe/l5tiwXF+b2cWekOcxvmkXhiby28ClioVsL3r/yoynzjucRG9+XsTbv+7oHRb75tz5uIIzECqVazTiJ1WiWQCVBg7Y2+6AG8rcQshSORulRsb4quVtRcp9luJ/GyVKd8ifQsUefZnBgXlKUGrbcYPhTY9MlxrB5qj+RGOmpZHqW9lIAKvyl93N1umSl0UvvecJJCDCod/yLVRdIt4LSeHJeoHM6urR2JpvW1NciZQi1Fg2lt+mb+aogXnlVFSSBvyJIXpJXFVNozW+8PmeCxxIBHlRBz445d5n7Kc566Y0zu8h0gtU2hL/Ln2yZFyIPUj7g4wmMQ8PH73YeHSG5LCWdZ6ygQZVu2z+xod0HpmSmcG1pXf0G9FQXe0f7dymE7YwgQW216l5cY6nrzemPpITE1jpi3ffP970nvj82oazUvZgevJli+pSYffoGrSGjVMidfDB8NchhHMw3wBOhbr53ezJHk1+iN78yUOalvXzotGx5vtkSN52rr6Zd9V/zVfKzpY3Zwqqf1zYzPQazbQ8vhyY23GFSCDE6JsNghMzr/3G78KgrYEX8mhZ22f4VSxRGpxfQ+EBliAG5EPgl0Fvhd1DKpImABptfFSOFQv0Soj3rquNHt9wONjWwJrCgALWGpEE5hhfHcg/f0yoEV5S/3FvHg0EX0g4a/latn3Iq4mqTSh3L4cwzua2cbZuHMmnEcISMcjSuuJP7DrfStoncDjH1Y10yb3xSqqUQafFfSKiltvj0Ni41or+L8JOcbzqNdczZAqaBbdWbgyiy6W9qcC2eS72inCDb2Sd5oEt+dcksH5fCjs/mkMWABJNyLJsDXN0DrqDEGNlLq4+Fm987W2MqlWmK41TbDM8Wp4eUforYRiEz4nbg7GAvV2tcIRW+Bxqr7YYKNz6MhlRNaGYAWGVLqgW1zqfBief02r/iCXx0NPhapjCSWthRloVv8WGtoFPvaM9x4rMamgMVYDpn5NOzM/JD6umOmFwzq4EHAmBtr7NxPit7Y8qPPy4AMf7/fc/Y/t6rbN0+upiMeN1FslYksc4TCZfqy+2hjlEGD64EjCnH++hrtaV6E5KbkfYaeAEregUJxZnXh2tDTcYva3YM5cVIw1XeXrRiiawFGPSyPKJKnw1Qv67rh9Mu1qnrToNCrWtEqKfGSfBL2KBgn1cAqaVNZHgtDY5CWGxEMlj1S2Eb+D4mlMiMbGEIeQkCsmABBRgd0f062hnHn8iW1FVQDbhXWQbK5pp/X0EAi+PTjAAA==',
 HOK:'data:image/webp;base64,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',
 PB:'data:image/webp;base64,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',
 ZEPETO:'data:image/webp;base64,UklGRlwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4IBoFAAAQHwCdASqAAIAAPpVEmUilpKKhNPgJGLASiWYAz1fC+h/lLzkvEXgDJ++decB5gH6U+cB+gHum8wHnQf1X9ZvcB6AH90/0vWAehR5cfsnfth6SGamdjf+jkUSw0NHV0TVPKZdOqxJyl5zyHfHkZ8QfzNY+8nnFXgCDR1wKBN2eke4GfauoDGilw3yW+KAxmSyP/tThjJOELBkFekU8tviiX1BcbA3mh0BrJQ3gAvvrrbN7+UIH2Ate+v4Sq/0H/4EOKrOlK+PxHmqnNc8Etun1ohXInFT4vTZAmlrzU+OPOEk3iJA1nktG3+knSnqRZydP3zSr5CWV/j/SiNP9Zq1EAAD++d4bpAYKRb+27HTMKh9Fo2rgAdaf1xheo3/ekuosyWOPR0FhNyusrJMd/4DV3UtvslQJKDJv9Gudx/f164noIqXnuQXag7ynAK0ImI/0wUjCe+b4h1/n8Kr5Qb558/0LNBTTZXax4gwfn9ktHMw4Kx6FegZNRHg0CI7vbQNJurXxp6puQSyGgOPniHMKv9m9aDt+QV64Nr29B459+ABIEiGnzkgwPjB331I9FVULhpout4YyGpGOmQGgLAKdDMuHAOb96/4y0ZVxBQiNIJdlhph7rzs+RywRH//tA3ccJgzY7uSJRdsfO//xL6D8c2wZ122uk6zBIuih91xGVypQKR+nEx6vSMWMm430zCy/RpxUVswMqo5ahonGF26EWXLHm3IBD/jM+0BILdCSixrnnM9+ehV4APECLHux+GvoZNvRlGH/ys5l/H9tlTbPwTh1HnrDvUP23/76LZBgSNRLPoSFlcV/2qBF3XR95FnvZVJKRv9TkAR9ByAgWkZdDAyjtD8DFgd+oOZYCW8vMTGMcBP4ppb4vhS/JNUYcZpdgwrra10+uamLr8cmVDh7iyuPao6yyKVmie0APP1+bXbce8+P573CjCKVoymJK0vtjrL9QXjTDNSXy65YjZS39P0JxK7gVcVYMggCYfCF1mVd9WZuoMlFHqiR+norNkKKNOoV6wY/AtXZNg6EmrpbrwMfbhJt1ytUffF1O4wvrdiacfC55//wTgBTkgfBzs96UTWrlnCHLl0q2pWKRvv6QnWG6QnH+R2xn8oJKyTr1OKgLMeJ4cmXuwH4PtMwjgaPylmR7Q/pVutuB7ouKu1sruMzq2VshpWzT5jf4Px7PrTk40tBerIPM7Xn88YM5EuJEOKWgM5/zJTQKtv34OWNmngpASo46+lO8+HSEzu1cv+DDOqUoyiTXsBOo+ZWlWndld5FFFSUU9YkZNxgiBplqQ5T8eS73HebpCjEWeleg+JIxaJeCjpg0OSPK+S2y7lIks1tA0Wx48QBUa2at1Lo0ADf8aOq54H/NUiOu225ylW79+7GX3zUIXRm04R+hkNRdbzo/0HOKg4fWv/5KB1gRItipa0VkPAugzRcSIut6jPy91T3ss8TUJZoK5T51jFx77K/RQB5WvD5XjZnn6LUSFQN4aBgl9BdeEmj3YaEXgwrAPH4s4xaHZm75UP2OBNxeDda/jT0amIQyEhsaBVpUmDD1sSkLOWpiWNURhDp9LHhHdItc1yGqDBq9Lmyw3aGN+BLWFdWND1LnRkZsxNKl5jUKL83Eito2kahuUWk+D/oUjKDj/bWQqxfe+HnUPJ88UgJ+vMzwmHZmW7Qq3aHYOf13ztY+/dgtZ6asC1S3UUXBWE/y/xIW1Ript0bxssfIH94I70+0AAA',
 MAGICCHESS:'data:image/webp;base64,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',
 OPM:'data:image/webp;base64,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',
 SPEEDDRIFTER:'data:image/webp;base64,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',
 LOKAPALA:'data:image/webp;base64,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',
 LIFEAFTER:'data:image/webp;base64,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',
 ROBLOX:'data:image/webp;base64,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',
 STEAM:'data:image/webp;base64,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',
 GARENA:'data:image/webp;base64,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',
 UNIPIN:'data:image/webp;base64,UklGRngDAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4IDYDAADwFACdASqAAIAAPqFQo02mJKMiIpM5GMAUCWVu4XPwzbiIBWiWcuc7HxHek75gOgB9IHyAf0nqUP1V9lXyxf28+Fes4csd7D5RAaE5FvSOoErC7yS73VYR5aE//A8SmGHc8gfY4AmBLBV4Yu+PKwK8PqBYaTV0kNiZwcehAmIbgWzYyJPlbmlMEXO+z4Dg7kNVW1hmnV6vgAvBpLgDTOgPUYXooMBQifoLNkNFcddMAAD+/vNP/3fYEcpveU8ScDOVOQnwvIgORS47lugAB87xMCQoXquxh/Qz9BXawgJxQXIAXqwTDesyZCaivKQucRd1yARhiCD8tNsPhqMPD5+9j7v9+Z7SQ6wntx7PKVbJ1rb5HtHUYBCiYSYGKcHWxA8LX88ITFypTpkr/O8XKeDLS4qPwgUV+exXCIhpeAy/k744Nbv9DAROL9R65hkBMg/zQ0iqRU7bQbgCxRX2ZAYGZjI9p4xtfkUG99a/45AG9s0Io/YcROIjbnf4BEZziK8M16myi4djiJ4iyPTV8h2yUn6obFSjKs/U43ztdhKbJzQg6mdKQ1lEQeHrktVL8f3o9kMNiBTLmiBaSa4QjFGP5fMojBAXl/KjkTK8wOBh7wtDBB6tliY6vDDMPwVyC+02Q0npUUhtU8ChVPsnIG4E/MTi6qJuadwSWWCk2bzUXZnjfNKTlXelEO8fXbBUVqAZrTkVpcKHspUZ9lKDjvOdJe9/DnBQcY3hQhM6CX9Jcn8L4jLTm+KmOdT8E2qjoYwlr/jLX06vdX37jkCVMWjc+/vVFT30fiA8qe3PgSv9Bp/N/UB1H+oQZXKaIKEMeB64gBNb4w/nqDyxBZe10Yn+52xwEDul8S0dg8uWnIQGK3+L61kWtzjyKDiQEgVQjZqQdEDDXnaxKIEe+53eTTRef/jlH4qDAlR+/a6hKe/q2Q5C/h+8RkBX86qykmH/UaC6+R9QvZe9BMqEqEDHXF3GqxBAT4Ny89TEStO9+hJXpZ0iKSwsXgl/+0T/BJqH5UQCc/x0O/vD8VFbi0qon+SvgL6dOYvPzR6fjF81KsNboOCAG58hgFsJPJ7PYp5SaIjdn6n3QAA=',
 RAZERGOLD:'data:image/webp;base64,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',
 GEMSCOOL:'data:image/webp;base64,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',
 GPLAY:'data:image/webp;base64,UklGRsoEAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBgAAAABIJO2qX/TU7C3jYgJwMDveP7Lfx5A/gNWUDggjAQAABAcAJ0BKoAAgAA+oUafS6YjoqGkFAxIwBQJZgDSbhxe/lj+H/KroAuNPDPR0oB7H/2/n49TnmAfpn0h/MB+xnq6/3b9nfed/gPUA/pfURegb/AP956av7SfCv+7XpKarL5F/w79FWdtq3EZIjMDAvHF6KvwJ6NSqXwJ10p4lRLTOhvavFBt90HkNt4J2sW7s0XwFbbfc2OULEfn4LBya8mZ8d0dqlK+agAqAqTVo7Gpfhfk1IXCaeyjtW92rRwNbYpsnJWG9tmTJLOypfWvROwZQTutS2HwMKt7uxKaVnu/G3u+t0B0H0gAAP78rRAAtP+5RF0PBc6qAuEvmi3G+MS9b8pbOsO4ugpq4+Zd1jIRS4sY1GFjy8MsvjruMGFyd33g+7001nyqbgLVZJ/90AOmaMtwxa4ReIQ2qygyA2AUV2NjFxHuL2YG6eGX29khsLuj3YvnYIAErVp+io9ymyRe3CEI42gtJNdN/j/NcfUefDyBd2fx1nxIJsiZb8prYHuniZqzHvNivL2cUNeUHGee4szw5I1okIBgJvP7fWkD8EvqltAXt/IPyq0z2IWz8cDetfx6A3rhqog6lMVV6V8eKhcdrwNBpZEiJUpvrXROmPq6r5onaJ3nJOkThHDDmLrzlFp+guYeZ5rbY37PkrZ447VQiWsS/WgIEqZxBH7KIAl+jyNtHRYfzTNzIhdgHyxkuepyUyD2svv1yxkh6bOBGkR9EPxaXrRvx1aen+xIesNMCWpbged+gUaf8ncR4Kd0NUpyzr1SOMDNfsdRIEPAYfi3/7X932mCW4HRiFFPOe6mvFRBN1S65t1ELg9hYZRfidsoPkaaCJnhaIrZvgxKr2JNDFo2W60KtOqPuQLjHm8TZdAi6ZmhO6/3dGZND6dUHUALNZhIpFRSqEghsM237J1a7+4XPnMJoCrgH7u4b5FZ8/c2zD5uxFKHsD/qPU8mMc6mej/8bsQUZLxfeH8gL3CjrJcgP6eqB8T0rxtNnzRun/LkU53yz4y3y3cW5FQFmPzNosouexAO3lA6Vy73Uq6J/sRrW1+U1/NIplNFUVWV5e0ZmnNLceRAIf61fuPz2mRg7+wVYid189+Cp9ZSmJG3tc5RmCg8n80LVQDtdWtqoYs6IBflzzIzCBuVqWOIxYTDmRCeRDFkf+Z0o3GscSXXeiGaWwtMtoLU0TIo0i6YdxyiRD5dlWOVNtl7TeA3P11iYZFNTgEAU2xzIVEVpFTeqHF/ZoYIRhWOUW1tSSPjW+KuQori/N2Fz03YpUKHCtMPlUlJ/v41+Lly6TcOR0AKyKurZdS4scP91/w8nZiCgbvmlW1MQ5KJiYCJMR+PCVvpw7EIuq+lrjfZbQTIUuwwc0Cd8RpcXxGlK4TJrEH6Ayytriwrkv6AWU83wAxbskGK/njjY0flJ7IXZJ+mYknsTndcXnE7K2iVaMFZctGuVA982INvnxrs+UAFdPEiYghepy7w/2Eud6yosJ8LiIsedc/4Eu7SKz/gzlAhFp5T3WUK2Htx1b29JnRB43yP6J3DlgAAAAAAAA==',
 SPOTIFY:'data:image/webp;base64,UklGRigFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4IOYEAADQGwCdASqAAIAAPqFKoUqmJKOhqhM6AMAUCWYA1IoBPs8qmy/4PerTzWBvUL92nqTdKHzJfsN+0Xvaedz6gH+G6kv0APLg9nj91sJM7NrQCcZeIybP8/wO0mrSSjQFUB22GK/+A3JySgs0TkBp9G7jX84yv7WEmXkO0xeFUYeyg9Ed6+9LKp0IgliHWoJUufx4n4kMNWki2jGv8RByDWYOffmGKwic+h0W4Vri6tjV2nnPM4BTs6gVlGY3wTOOErHlqjPXdu/vLAbBEEBkepv9IyG4qpzHQGduAv7aD3N1Plnkum2UDAAA/vvukAAhIqk8sAEQDH5q1rxlX1kvPQDeNE/Tmr8IbUpQK303sJ+4/8/GvHyCtlB5s25MJSbNFt2K0WZTc47at6VRVj6w0zJUtVjV2ay8O3+NxBFTpKumfCKgybAXXNLBPsyvBOhhscU829e4nyDdot9jP/mLqbNn/NOuoPRRkVkBZFz8M4bHmzgwo8S8gbP7wd31fR00Kfz8Mq5sUVcenyLmZXP5RrJ0AnzsN/8/espZKicoo1Lvqb8HOY/yoe9qeQs0eZHMqwa2OddgrhpQTsBYfZZEj34CFR+bAmrMoVnMs/w+epzEArgd54C3hqp0G3Uue4x+bQynaV4mb3I+xOOlwunu/Jk9GPD5vEEVLW3M4aR3sUPfd9ynfptrfCU5SDOLI70o/GOyf0Yh+4YFDeXT+TeXP4oUP6/xOZTo2KxVzNkmd9Waa5u3W+6mZvGnSON5aa+NIgyrHPCpzNZ7JHUzu+hHCrbK9qFAZtBbrZ++w6VMvGbo2UxXgDy8jKbRyM9fdNzSPofE4eNIDfqu9mmmrO4pC629aGGsiTkgsi91jvkN4D5Wq+QWeUDtbK8/jFDmVe6At7vrclsg1TL1oXn6ai6+v7G1voBQn+OGO+3m8jMkwqOWeC3nQIvioyRM089oMHrbyeuXv3uhbZbz2gz7oVHaDNRo3ZiDuDPQmimB2Hp09qmBx5H4esZus+m3P/hofABFcUB7uqU0CnAECh2GoCxnh/Gy+eukU7dBgS4fPgoKuUCUOlRMOKPcKjjip8QaXQQbVzW6Y+ki6oeysR/rJWKtSgG82oZofZkteg8+eWnTpF1aOfpx6uq0CYvjhIq3J9Jf4q14C2H6TAr/GANLXIqBK1cnQ4q2/Huhs3gYYgbE6ZOvEEf2wej1OjuyUSRJp3kYAoefPKqLr6PZUZBS0KciQIPysppFpk0QnGLkv/GWxuT5JM5Vvuvr03mATMGK/TBmFvRhpUdjRmWH1KvDOGLgnU1ybg6dg0PLR+cgVMp+/XsjBwSFBkMJdVA1MeT5A7F9eoDd6LjQ0Sri2U3Adh6T5sAGlAP/m3JA7d8Bxt5XhwE8+kYF7U4bTh2wrZjKMb2aLH6k6HzVBWxBEMqpOS4nLmPQ3ff37DXL7X+Q0RLYqeOmel+ns8FQor9DxBwa12UI/dVczOC+q1npLc4NVG+BWPj2motlBNDINOBD1Xy+MBdX5PO5Rzhn7OQ4H+B4/AR746V0TVtZ82Sqr9b15n5YcXZGWiAMWQuIqP9SM51YFtBOh8XX4HMtzf1LGDX1rO3KWSd19Z1UaFDj0UMpssB7yQJ6xebQVadkiR2VHzoowxTr3bro+8ZHNm5kT1mDrzl3flLwAAAAAAA=',
 VIDIO:'data:image/webp;base64,UklGRnAFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4IC4FAADQIACdASqAAIAAPqFKm0qmJCMiKhWbcMAUCWwAyYZeXj6d/veXS618K9KQhmG5t5vMB+137Aehn7w/QA/mf+m61r0D/1j9NX2UP289J68cNBrJtBKbzEZJGKYOEu1m4ZJAsYGa0J4m74LyBXLzwjuxS/gztLEDCCsXn16yGd5EhvxR1rIZ9uF11bKWbdjkOXw4rHudKA8pQvAEHE6huuF72baHSgHECfYRSMUVQHbw8DzsspuwWIMFYEhJQ6QhmVsyZHJVNn/gh/Rwj1GO7SQGto53qIpqoP3QTDJtfKU05jUsGj3MWDwNeMmTeq1Rp2+RYsJ6bYm82WgIzYOAIfUTdL0ft02J5R4NGtC8M9rwAP7rNrqAp0Se9V/8m3HXnXudmeR/P/5S1vT/uHll0L7bxcs8VCucUd+OzAkPi66tr2DzvYgMWKkj4RRI2Ck9cNf9SZPuw6mUB8U699KNUq/SvO7n9HfNVRFvK/9Du/kaa2R90r+d2EINKwPbD6FwVf9ttzOeik/eObmzJcQuzkV1aMAS9KLgPS2pjxVOxU4E7cNn5AlpGH6Mdl18dHFBQzhNAH/lV2QyZ9ZqgBtsbwejQdtRzCwYI5Fvf3J2EH2r1nWZclSoStiN3hrNe4Q6t0KjFfSAJoqN/zKVCk7ywo+WuIseSEkbWSGtc3pmFKo/9ylcuidFm3AmKg5/knUhDQGu4bK0D9QlYz6zLl5Cw9FYddbVOIzRDhg31EtH3B8B5FCqWwsbjEEej90if9kY3JAwmywzFzjmE8FvJ2a89ps6N90q2S60D+mKtKn1rAQ6fA8xDt6xu2+HoRUza90GP4irdmNq1tDOdlzwRnpUPnPzL9k8cyEmhs5L94uugRmxxysny3eX7Ah6QTJaCFrpQ/HAvtiuDHWGHtsxp9AHrjt/0BvzeDPeBz/lxDKkem61DyT77U1dFbX/UL+OZwTT9qQtFhFaWkE3IKlCTVCaRIUhK5bLQpYBEAN4+dDsV/yGBbw/RwRiAWcRYxxC/T/ok63/J058uA+gAP6V02uM/i4nNKqTrBX0XviXv5bdD3nGKTMsdNV7U7qxjLfaDkogi1XUCuAKu7VS25W8/zpTiTkmgspGaJg8YZcOuSM6Rmjqz2Tlm5wFQKv1CC5vN9R9+6ASNpo16rk1r3Cn5DwHLbStTNGTZOhThPjNm+TY6dXyvkGbj1cdr+0AShLBU3xqDGvmh8hvH3HV5mr/0Edf8qHttIjSegP9jwYOoO8tChBxOFMIXNjfuMINtLP0S4g1Jpgh2668Copqxo+LW7uLduJVxj3AqT8BPkC3I7kqfz7S+eF9UCZ4Go7j3YOyhVdSggFBaMcuo7ZbmNdX+yd/pOp36JWXde15/i+ipIav6rvCBNB/ucBa4XPo/WwnT+xWIGcMJd9Kv6xCetPIKikJApYfgm0KIzWCNPJHaCry4kCe9By4Op+beStpw0qwTisdeIBdhsB7UnhFQgr8DpLL9sF4sLd7Hhx1+LpU9qnR/ONY1qEKfj8OS59UDkGFzRezUZSRVqDhyPcvQj3B+inKxztLxuHzHvr4NlQUOr6EvDURcdNBojUMWLBqX4wxeLqU3/UgFDEkS30xXgp32If+OXb5Y7FmuLkbUtm91SigMNwWOyHHvL2MKpMH7+i+M7xpvEvdmZEGGP7Xux462AGncbYfxIgKcSvhYpM//zuzUbUe74nWAkoOmmrC36h8YFvwEYfpUFASqwA90P35C8vj+zfzv7FIPMTAMZC7hthEAAA=',
 WETV:'data:image/webp;base64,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',
 GENFLIX:'data:image/webp;base64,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',
 WIFIID:'data:image/webp;base64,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',
 ALFAMART:'data:image/webp;base64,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',
 INDOMARET:'data:image/webp;base64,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',
 MAXIM:'data:image/webp;base64,UklGRlYRAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSCQFAAAB8AZru2nbtm3limYO27Ztc9q2bdu2bdu25xy2bY9R4osvvvjimSjKueY89SsiJiD8v+Rg84Mf+pqPfeSDjzl2i3GMxX1OeNb7PvLxl9xzz+XMbP6UM2l5wVt3HPUze+A3b6b59p+fsGY+9vsp4KJmZioOnH/vUbfFZ90IqKiZmSrA5zbMwwbfA1GnpVsFZ+7fYfgIBTGn2V0c3jidgQeCGJ1d4dWjNmv9AdTp6mZctfukjT6OGb1axakrTfsb4vSqcP/JmvoeQu/K9evVHYobfbvwtEkafQ8honLzev9yCOJEFJ4xOYMvI0Q1v2o2hN0RJ2rFfSfmqVREVn4QZm5WJ7KwzYRsjhBdecLnUWK7XjE9EcOzzeNh4MQX3joRD0dIUY0UlS0mYP52I5/mP5qARyAZwdg0udGN7jlR/0ByO2Jk1X0+tbejeVGOSGx8FZ6bDyS2OUpenevHaT3Xc4OycVo/xvLzlKSW3Mit8ZtBSnui2cFYSumNORL2T2h4OpYf5SMJre9Kfo3zR+k8iByhbJjOt7E83SuZudvxHBlfS2Z3hBy737qQynPQLFGxZyrn43lSXprImuqZcs5N5CCETDnrpfF5LFNUnJjEWPBcGR9JYjs3cu3IKIVHINnCfOsEBr/B8yU8IYEFcu6cPoh3iGvGgMV4ryBr6odHG56P50x4TbQNMXLufsUo1mPRrGGsF+vLuVN/eKTZyj1zfDvS9iiZN1mM85r8KbtHGfwBy9+boqyFkXvjlGGMk9HsYawZ45tY/pSjI8xchefP+EqErRHy79w629/j0QIgbNPfr7ASKM/qbUncS+Cc3dvBCEX0as2+3ouWoeLAnobX4WVQ3trTlhhldK4a9PMgpBAYm/TzPbwUwsN6maaczk972c21GOCzfTwTKYdyUA/D6/ByCC/pYW2ccjoXDbvd07UgOGt2+yBFUT+p0/St7kXhw522RCmq20yXZ3lhlO27/AArzXM6LLtTVuPng3ZHooVBbbXdxwrEQa3GF+Hl+VirDVFK61wx1eZBLsVB2aTNb7DyCE9osazu5TF+02IPKsrrXi02vQgtEMLODcNT8BIpL29YU8vknNmwL0qZbl+pe2yhcDarexNWJuHQuj/gZVLuVXdRuR5RR6mV59XdWbxT8FI9qu67WKnuVfeaUgmH1d0DKZP75nU7uxbJuWa6buZGvEy/CY0/LZP4w5ruh5TI2LRpDTMvj3HmoCl8GS2P8OjQcjekOK63LrQZ/NEsCfc0PA3luaH1zmgSiTpJulZz7cJH0Hhut95sngBXmSWg3CN0XBDxaMKO+yDRXGXphWg05Xuh825oLOGtIbwJiVVxeBj9FIvk5ivdwhOROMr3hiEMfozGqXh5CGGxMoviwo6hzxdSxVBOnwohhLlT0RgV7wj/uilYBFcODf2+CPXehJ/Oh9r5U5DevOIdg5qw6c1obwqHh74fBtqPCR+eCo3Tn0etH4VHhOa1z0asFxdu3zH0v+0VuHonEzgxtH4IiHVyVa7YM7QdvwnEOrnCNxZDzKlnAGLe5C4Gn1krdFzz02Dq3uQmwKtnQseD/gyq7g3uWsF1hw1C5NW33wm4iqqIAXxz+9Djdt8AMBFVUQeqd6wTug9POgXARFVFAS556ExIcGGvz1xE4/V/vNt6oed1H/S762i85HN7L4R+B5s+6a9KvZz6uh3GIdXxVvuedP8HnHTw9nMh6tx2B5/0gPuftO9W4xB17V0Pv9/97nvofmsPwv8nAlZQOCAMDAAA0DIAnQEqgACAAD6VPppIpaOioTL3LOiwEolsAMySNFseWn3X8sfZPs3+E/D/sh7MOjvMS5O/033efP7+zf6r2FeYf+wP+U9I71E+Yf9b/Vt9G37Afr3/t/kF/qX9d9Jn2VfQd/af00fZU/sP/S9Iv/w5xr/me1D/H8uPK+MPfdrzrxY/ILUI9cbqKAD+m7kbUg75+aJ4ufhCUAP5P/a/Qwz9PWXAzbj6iD4KCN+jePRKOsF60xmprD6AlFmTayj+ONu30CSGtAcphXc8FokrkVK9nZ2s9vPPiO8j9b49h4qZEprRC/k/yj3V+02cXK6K+bwjk4lVW7QRGtXHdWxwbZZWFhb6PWOzGWrNpbBfoX9WSZtAzE4vbXmIKm8kJgoL0e5JVlfnJxG6u+fg+oTYEgf3HzUIhKe78BWYkAARSFBEjLIYFsAmttuuchyzWycZ32UJuhO6FqRTqgkEsEWCk+PqRcTQIKL9KMLY++A0CbL6WftVINDA9TVlwbnrnELZC4RpEBlerqDHzUx3U+fRAVS8M7mw+/+FFVYSk9V4EAD+/W5KTyugcY2hhBIaNpk7fzHz1d25/+OtwCmbRc78iYH+a3/JoySIb8RVzEws+TeNNdAX4zLy2qneL2e7YjoFOY787q1HF8JkwelvB4tM8voNCoGZ51zXR7QxBSEPArMituz+ubqAUMozOLllH371m3kRFPyNLHjCNHiOt/8Pw5nkaAHb1dfzMPS951xbOBchJzfgEtFL2ZCV5rJSLT2MRW0AwCSyVky3QqZXgwpSS14Q4TD3uQUgiQW9Y8TmZr/dV/8+BrrWxIHFFS1jKLu54mpLZWBqROlDW/PXSTbMTYvS/GAhss69eAm5DkprJzUMALhI2WldknJsTvn20t15+MHkah8gQ+aWxgMBJs63r4/0gDpuARxwx0G/wFWdSjIAG7AOnbMZzjk5oXITe6p/F31xDO37fbK/gcYDUcGVhOQK3XQBv4W4K7Hu/3W0E2jw/Clk44XJZGTLELcmsd4+Z3LiHB1U6KlX0k7mhW10VBi4kRQcgccstBZqYQHJqW1G/bANkzd3XM/5iRyAEgjDIRnGpw68qFR/8ltY2PwZuFW6tdfHXUQBqWycy74u7JUmzpw+U2hQoKtFkqqq25IeEyPpmhkP9chswt22e9Y+Ke0hucwLTfP+l62VWrUaCp388s5vyaQq2sHQp+Pnim98z113xSpFENQ4Ycaq0vwZYnf/D5FgGELNBfgtNL/x/hoKCVLVKtZluAeO/g+1aP0ovNiYqzb6biJ/CnduF7kD+qDGGaoWexUmKQoosj/zKYR9yt8C7Wk4XqptACmuSHvJTQVBFA41+INpb3CnzkMOLQVU5pEhe/SPWH1OQ/Rx7Qkzn/3Ieugh/G2yPxTrlTR/gMq01gcSIyQnjKS2qDwE3xcuigBDaey1Kjn9voQwKSco1yR/l1YzXM0zxiPl1t0J9gf3w+9HgZC0C4uBipOoxJhitztiTPCg1FIIO3avmI+gJNjRIt0no1Vf6hDYwbGZEMWrw/Ex4JhX+U5gGJDtIoLSH+7tU/Sx1+xHXd6+dtZFvulubYDTnTJJbnNBWYH9DQRji6yKMsaMf3Mnk3EoFWPJt6EuWhTOD5Amp5G63XUaAONV0FUyUlsbIQB2LT13sUPctncZMYEByE0dLo6E7DBn82wZQJI3z98ift2tsgdwZCTUYC3raC006/P70c6k8Axysv1XX/gqFy1qXwfl90SpR3m0Cjy9npwEGEIrGpi8w2Bao5sEGte4aog9hhdpa5+JhjD/T3sDr9qAdfLdvDEvdPpAvpphzgvn+AA3xw+s+eK+rwesNFjgg7uJSlzedBI2hJITBAe8+KvVzNm/HC6CimufJGXorXdEcGQ/0zSMF4/rTvtoNTuy2/6AmUDgL679KCOnbk75QqFxvF80tsh0+GvNM2nqcT0XmthFI360KCvYNoqQvT2utWnpAAsihKiubwOgC3QY/UxAwAA9cqQ8szGpOXZ6hT5vNbyXVEawIvuEnoUgRDHLNrLTRTPxg7S/qL5vW+ChPD9GO2X6T1IaNxcQ9h9VXqdKTiYJPNvy78VdCaWS5V5/G5XRF3Lgu83ubLqeuj7hDJIkOn0CktBVqoGL9vftDYee0XAxamAKnXGP/0CQBxMYaUKK7tnkVRCDicDDHusWycCrYSf8vDo/wVdyRvOohZfQhOUy6bjDt6Uw8wqM4wsvOgvQhkZfYZti/VEDG6/PHxSigVapZ+4ryd435+3UbQ3mRv1XKnkN5v8yx1hnKNz6t5OQoF54ANsO6Qz/7E7JjtO6nzJjoq6QVwT4919mzfGq3tO3ACHlNjqA67BphXpqr41VsQPY4hi6+rp752bCeOmZHo/qpCvM9P4GFgyNkfPPXwMRe5Yef25sS3/qLUPd5+61QsJ3TQmsXHcV+7nHIfeP1r3cAEcNH7VEQlVaokSM1k3C1phvlTBwFH8type3mhbjgq12BDXY0kE2aZNkreROdTp/DHI0ASkAqOgUXsTSxf8NmhVtZDsq0/sqvcFyi4jqv8lE3kN4vmyLAqE1PBItXpw8K/HBngj13LfX9ydcui8nDcoq5blCOkkNRdH7POIJgl9ysoZW0HS058wwlNMJ1tsD1OthSaU/6/pb6eM8me2UWv8/6TQifCcI6q9qOWBrYxROzK1oizJrIlvGYC64+Q3YQFON+5Lk3/SW1RcV0tMAjCFST2jZRlY5CCU0UIjEty7j2Ye9NxoJS/Cvckr63BOMzMRn7eyqcuk/21JW0JuqaYCy/BETY0Alyp7O2li1I1/MEcwB0FTloYyVaFBbWxASnOVjeP9qFxrRSeoDg6oV+GQYxCPWm7fytMRgNlLKnGn2BGv54/MupodNE/3BUU/a1RD3Ic8RaulDKqmI3UDYAPFxs5fEr71lGBPj1tkJnqwFklOHQDRRMNe2nYRXkax1HEQCTabFI8SCOGNGSs4ttNA1B5FEk/9dcjBCfYeh+lINA2isAsK0UsrVv/2s6B6K1EfS/jx80FXLEBq7Na4RYRDx0t8Ha8SF7q5yF9SI8JGIQCLdw3VknMo0gK88MNu4/SeID1ZHR8MsUPwG5GXCfB5NbCiDnzPxxy/ezV8jI7wxLgYvsfLOwfrqCBOQzLcRNHJDSQQAzKlWZiF5qSoYc3YMgiRN0WJQsn3L/46zg8W0Wxj8luCoW9mJc5wB+44/32dG2c3APMrmz7TK5RgoSRCZBY/GZS7rSDnLpezQI+eepp/N0Txo/zU/Oaw8jgNYyhTApuovfwziZHcM031bFfE5BIPlfpDgGwYscljLovjmrPavWO70QkZ+HifuM/85pNUz5f4llqRhMLOxUdCR/T0UhT9aXnyw9J4wFS9Yqx6qMzKIWDs5GbtJgkLA64DHuxWOWtzKhn0wZXNjZ90VQu9Ph5KJiOJIqnPe8UaZt2VR2ov+WMqNM2iIPAQ2EGA181mJRCZIFm059MyiKzSrQRKymIOH+nAXAxZd5fm3HC0kq+OrUu6mtUGHh01JM8jxYjOmMgJXjDTtibN16rBliJOJFmIDiWJQAts6zqqRKZ101OSom+FRfXIk43Y0RwiF06atgoCUdEst06TUYC5yMlV43NN/iJAi7s27YfyFV2YB46jJtU9nYv8bTUQTe70gImZC3gd7zRlgTRjrOdNPznWf3etHNxLXyjEVi9BwA0CfG2fYJ0ok95IDAVzMWMmDg3wHxx0pYu9vZ32+XOHsHw1ReNXBY1KSaYGbk6qIISKBIXo7nTBPK3TfSF/l/hJC08VfCKo/6GEbzT2H68KmXX0/Dgyb5xIZVf1dN45I7pCS6EYUrnD+zVLu7oh5B+f/vgN9p3JFofW+2r9e9iBoS4eGYgKnTxNzJtCDa8sh7wXMOMrUxUkX0fI4oIOd5MF+A5BVosdSdgRTO+Pxf9ra+10EiEgBVX895yzPdSCr5RvvMplTBFI7Jilb95ebjMxbN68ouVcn2uVjWZqGDNjeB0CB4r0tCoM5pycSlwrR979iy0EGxVjUF0RqLGCXyKaxa5ZtFf0c7YkFeuSy7q1CJ7xBb+ADZ9Q9mY7krMwyab9iMHX3nx04hiKq4dAA',
 INDRIVER:'data:image/webp;base64,UklGRm4DAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4ICwDAADQFgCdASqAAIAAPqFKnEsmJCKhrJPZCMAUCWYA0MkM9EByJnAJmX1eZB/8B7Jdtn5gP1p/XL3nP5L+gHuA9AD/AdQB6AH6zemf+0fwn/ul6QDRBWzoJ7e8pLIooooF1PR5bArsxcOulH2JE0AZd1unycnW9XtLPLtVX9LgSc9fZ8dYKrsL4oXYf6kPT/FQgKYhm9VNR929r0sK6FE9CKd/3+OPnXy/9uV3jYTZpxmJrAb2WlpwmXwxuVQQQPzJIAD+8JCj/GJpEGi6XUuBs/vobzov9DUrNjw0CB1SUyAqkLz2GOjW2xN+79qDdNWH4qQSKxCQ3Ub81y0vDKiyTI1HCxnxjh1vQP3xUSbvjyBj65DTd4hsLYSlbxRAi+1c6GWRj2etoyl6E0NQuZoHYpeR65WZ9YdmY3H3hF8R0gtIPTqo5S5RiLk8rSsdqRq5qfQiqfWSjcnJhV7/9QSO2cLd8pYB1Av7RPmcAz8mMuY62Os7zfwx/PXZuV+HJkTQ8RqMEx0fKrgQD9eiATAQVlj3QkVp7SSUv/0vTC15JM2vqEPkS8kh3DFCwSNqFgR0+Kwa/UiBkUg0VPzOt/lqcDLle2MbmhTTzZWduoCT540Dmxi66ES3NTxrw1yBqHXXV//6G/epncN+3V40QajabIYLHUYp3OUqD+Do17NA/9nbakqKxPpPiKsPtezJ63VpyabNLE8LxHdjS2Iwa4W3it2STloLOfvY3cZf9y0Dl1d25PxDnlee3LQYlfpJ3puxaST9O4EHPu1/dWlnZ7XwmL5NfJRZEAUy8EmBe4RQVvFRc+Nm2Xbdc9XMAtcAv+zF6Mw4EjiLOMsySk2nxM6QBmu5HIi5ayLb/H3Pz6a7xbxv8T0yS12h2b2/3OSKDsy9sXNap2i0Efs60Hh9rdhE5jZkb6xjI8UrtaGhuIhX2kCzDTpU9ff4fg1WbkKCYQjkNp/ob95ixXEk0uhZPM9IBtXVwOZVEbgvtypaFDd/nC5422FJKWl09N+OGlm4xnsMUT9RmtxnQtobNmUAAAIPuL/8md5EuAgGUr/gohu+iiUgNH8vv9Zxv3Q8hQAAAA==',
 NASIONAL:'data:image/webp;base64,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',
 MASAAKTIF:'data:image/webp;base64,UklGRnoFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IOgDAABQGgCdASqAAIAAPqFGnEmmJCKhMBgIAMAUCWQnAtgoQKlRHgCGqaD+q9nRzfz3LPc7a/97d2tzx6If616gPMA5wH7M+pbzk/8h6zP9j6f/nY+zN6In6zetZ/5/aK/yOC6PphY02tMLyGtN3VaKT6tB979Ii73G3J7s41ZTjppS83imB2NjxeE2EjTHlvwt0Mqu/NInmY9oA9u+wCAoG9dAzzjzAbZ9KqF+Rz0g1yJVzJwfSzf3mxv2r+znYeQu6nar+Ay0tL36Q0XM+hHtBLNYKJboMlqcX/Yv34AA/vND8y/eeer0XmflqgORtyCtiBbVa3l0r5kS2xUWQVrAYXdER6T0YQx22CjBuV74RLbG5UOor465AiNXSswa+26TMRhWIZqsUBXNNRAtjvluerltMD5PDFiWN6UbMbBiSoySf8J/YnMDJKNxNfDH0b/Ff5D31RjtJQWQ1BwDv5j/H7dZu2i0cDtNY3q8b+2gvaGDWxBCEGifwR5B98dfxcJoONQQQbG0tIv5LxLyas2io3FNEZxKxsdsuZnhBOPrs0QaDKb9FsxLwcjDGIGlBTkpLLVGTAhfEcqUx8C7IGcqRqtaFevnCnqbQFJte2PWxrpov/5m4C2sAR+FhIEvxkZju0krX2+ypFTILKLGnv1L1eX+WhoVMzZXt6ObsqnNk9G+XhSagPmUL3NYK2f08ZgOzACPuzdhb/7pdgCoGz7YRKSfZjPNUtoAaSMnnqkVEYU+cd2cfjfjrWRkRfdd7qfwOPOJxPN7++L2Tk92JGb6K21IJNKwK+uS8fTp9nziMp7SkbreIRVpqnRELy08x2+wvyRnMWwmvRuPhqLPeTlYTcCtWH9RSVxJcYOWHNZMjlmj1zaaufjcU3dcVHQonIcnLaOeDieyogn7qyk4gzAG+ALgqba790e+FHuCbfdJc+ew7yfG8C9BinQ6yYJs9AcJta4ujTm1U1UNw+LJfLo7Ed2zJnAALM2HG+VVX2NY/6EYYlsWfJe7VpmqGisgBs+waGwJyQstI738RD7q0BdhT7uM3W+JYbMla+0VWHucu7amAFoHU7B5AdUp2DJj1ejfKKPVYHRqWgtYGBKvzq7MH2h8n8AoN5yI3NUNIURzzCilcWatt58ieRI7owPfSxonDkLhcxPJUnxXO8/0hvz8RlTpHubpe2zrsuac/VWNEAOZNHbHwSF1cfszF9RLqAb78WWepHfzbXC+wFMlYjP4wzCCaEq/BPXyaYAWNelwCL21HSELpsL2OwhKoDCCUlqxq9xhYX99tdTEi0Rfo8rZgeq5Z6+AHi2WJV6pe7KOcmUPUyxw3bOEAAAA',
 OKEGAMING:'data:image/webp;base64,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',
 CEKPRODUK:'data:image/webp;base64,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',
 EDC:'data:image/webp;base64,UklGRgwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IHoDAABwGACdASqAAIAAPqFGnkmmJCMhMBaIgMAUCWQAy95l/oGwB+f3lORY97fv/xXqz/M2878wHnO/jN7cHQ3e0P+mfsAfqr62f/a9m//QYLD2QSJXYqmpqtm5kagL5s6BHD47wvOuwjBrKGG/ZxJ+RO9RYU+3JT9heiK65P7f/9DfTg7huWOUTDn7VU9KFZfddRivoTh7jLGoDfDMnSfhJctqwpa1tDX0PnhprbcQVfYMSo30T6Wbi9jYrM9PGA1+omXoH0lbAQGQ6P+/bgAA/u0SrKArQKfOp49U5GuvieQaRmBJt3hJOqWrhOVdD+2ABPjNtqp2aeElstxH4QnQoTAI+fx6hv3UqXGmcWuaiPP085PV+DVJ3HHD6GgvR8lU7NjlS3WfVvL8YJiQwgZu0AX/ZSPEdr6GSjf8p1+4vMkdvllWYG9NS9hEoRTja9PhrsmeRRU/AAYCRq23mVTUKoVt2a+0tYPkIrD7D0B0kQDd6757Ef5F9HjiboAASbrgdPeBymitkfbaj7wN4yIsddPk3LQOG+sKppTXTKtEyp1PwbVY5ATqlfkTsIXRPhFthf9tGWD0vgDyoBri0crQYJxMxy4qZO15ygZAZFVdmggGFBUx+c5tLoAhEccHkGeThfmhf9ffoWyNy0fvdNe90ICgYYoEY5uZ1cXDekr2wu/fskct1xz4zhhN11Ttj5XOAowf1Cw3RrIe8chPq8NKa6t1udHfzkRO940Beq1qIvPC4jc0XjmItHDkDo2H1H0w3UWOgPcxpTNfJzXG7kCy4chBMz8aW95DuiDcIA9IV5eP/kiNj8xV+bCKBDU8JSSiDA07kiNpoBUIvIFf1rHViIISbfzm1naQDXxQ78V+LIKfxI/RWL3v87juQoM74OC9T5msHeh+uuJmpbSLM43VrGHWN8ZxzP9LBFrgGnd7PtACHhOmG5fHiRXbgAAAmAzRU42L7w7NCh/YEBuoAFVUtWwE/1mqZkft3knYj2CYi+ryw5oa8Vr/1gj64vYHH18JVw+IrQqNLpoHh9niTpt14hXMsIP4TM6sfMPAkBDWopVf5uoMIzsjj5K6KpKOXCN5ir0ZADaTlyofajW4hneyZzhTy1Gvrzjn2P8//a4d9YUM+qpu/5TrxvQ7UMVNS89PtmjDsQ/fzXWD9VHH++ccQ91egWb+d1tWKAAAAA==',
 EWALLET:'data:image/webp;base64,UklGRhoFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IIgDAAAQGACdASqAAIAAPqFEm0kmJCKhMPh4AMAUCWInAtgoQKlgJAPwA0gD8AFfqwh+c7dsd+F8tLIg+P5p88H9m9Vu3A8xXnD/7TUhfQA87O+cvQVoMtjSvtBiAusJRjS4UfKh7hUucP9mexZrg9FS6iUiPMlh/GKOf5eakmNjYE2keA3cSaHhe7anvOcuZARPZEhQFA1B5Q+O+5d/FA/iOGVB3LITTtFyBxSEwyBwXs5HPnzw3ORsLoUf7F4FLOUCYW4BGhhQBXQjCAAA/vO5ygv9B+UsOg+ssZFufq/XeCXaJTS6P5gySvto0JKy72wSeiYFDIe3YqCu1bT0xiiKO4YaWZBaLVbzqalItBVzx5I1zuRKba6RBgnlDPjPU2+ZX2MPZlNGW/Za6OFXxicPbfR96H2xXCgjl6x4r+qd0mywlkQM8+C5EsVYif+ur4Oicd7Nfn7snQbmTYnB6abHglPLVZzfs8AHksQJv10jL+iC15TjAaI2vx05chN8l990Yuzv0IVqqMt7DrsXZMlzc1m8cf1o5PSBPxLY8T/XNORyMyAtTEqpFEt35Vg2vJCkEN9Gt0n2/AlETXhNU490XXoQjPrH9AhIShmddu2TuPvHJ8vau7J4ReuiwuJ0pw0sn1dd/TajNu/+IYC77tyROwJY6P1ahOK8cBnF9outevRdKJ9PYxdILVZLf9PxtlVJ77SkCoz8rWB7wEzrlNKKpdkSzqLs5V2tUoYk18j9N1rIvHboiFyUWPM9jyDJwfGbLpTPg90btb+HO6cfstWxIm+L8uZZF8KgsIBeZVeHPDg70qKp/J/CWZxfWWoS0XzhjCXE/Cyf3MqF9BSLtBerF9bWO35+IGuoK61xoNKabSgbGR5AzYl8P2LzIyeCA1mM/IrnU6RkQ4O50LCaSRqrCdb1lIFbpMIE0Z7A3xE3GYk5324m+qmJ8rRLgRCUnbJnybhTLYjuFjq5lKo+RAuZ6Us1/saCehSH8f8erY1VqBsb5TytNraABFAIW0vXKFR+1mBGQKYjZTj/n1ig2TMdMnxLfRI/RGryUs/NLQvaWky4K3Hszyo5dahYei33pw7hz93bWLXyh/Zs9LQ0QfXhg+96LmVigvSa8bS8iARwHOM0HABCUNu1B+WZThztmYpAHHw2CY7tdMrfnWDY79yEfBTrghUtLAis2Qo2TNfG97lc2ZmsndUy1QAA',
 VOUCHERGAME:'data:image/webp;base64,UklGRswGAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IDoFAADwHACdASqAAIAAPqFGn0omI6MhrJUqCMAUCWgAz2Ij/2HbXf08Jy/PMMmt445J6kftu30v63epb9rvXB/t3rS3jH0APLn9mn9t8JV7I5EcsdjTVSc1TyRIn60B7Y4v6YmKATMitoc7loRo3M08ZnQLXXzexlqXXCwk4h41b9eCeKHShsNzysJSUhZ4RaB+slr3K4f3lelDPJ9Rmi7lj2lGe28RAlosLX4LBo/TbJAcnt6a8VTlFqROLsEDtSelbkz8ZUDbjCwsmOGo/fDOdbtrFZ0Wwac3lEUiaAE8emW8HZ4pwVYRpRvn7HK/aRyuPQAA/vKkNHD+wnnBBD/jlL/a7yuX6cTp3cwURDdre3R9hUmWXwY0wu1A9ZRMjPJZECoF+mQJYeCulP4kVLSHuUnWIb8HCEA2slTo/bwP2REFwXbU9riEnU6q23Q08AQNU71PKWH8+D4Uzec24hKLj/gPbTCBIksImLEUsMgZ2Tb2mSo+r7+pcxcB87ek3NgDrZCpV/O1VO7e5O+bfr8xFJw2Y6/OW1G0vnDDGlXnnj/5R2AAAG54xlWu8gFuRPLer1tDNmWVM1syYHwrXcGN84/momPX1+Y3Zjf4TiZS9GkV/OJhlSsvrY7cnDmoyhNoijATIHpSEzc8KQ6fxTn1pjVDBi3lQxvKWKynHEg1dbQ53z+VoD06/sE4rCc0GKaA5UmmcNoCUuXVPIVlNFiz570zfpUMA9xazU7cO+YOwSCAA3mcZWWXpk65meQlBMbDt35GmsBe3ba8fPFgLMplTOFAXCgaMF5u8Q/IOQx7029MpncFu5IHSRsSh4+Fe/nuo1y8WLIz4or7wMFiujrCms4fT6/3E9LT4IL/FwLR1hCeSqftDA/KqkjnnHsItSWuRlSPdRQ7i8J8y2JENAGxu+5c2aFnPbaqBPc7mjNdSU+hT4xfIew6eXVlRjMkxGjMd7yRg/r7jD25oAT9ph/+J/+lATwODveyiHPTXj0u6ph9fMdPMgrhj4+MuVM09F1vuAEE2TRQqNao4Jk6aiGiGIJbjOalADqNtuLuAf6RQB0dX59612/MVL5idMOLh273DjB4/ENI+RadKr6mZJKEkC/RHUiq52vlf/+u9gxwODnMKh3bvj1GHy+R14ShDURg6dhJmRPhmXLeVYrVQB8GcovQ1ZpbprQ5Q9b9XveRdUq0fGjCIo5oJHGh+Hv78z7MeJwMOf9wBYKhAHD9BnKlHYwrTPM6SY+APpBMbdscvJsBONHsPjSc6YJi76fWbIY7f14QX8huExyuRyiwzZ6aAsSwMJn0xqoBNtmAdNHm4uHgAGhmvTdL6Mq0zInXbQ7HyPJkRjH+A/JH9Zd/qO8AbksyeXwt6/c7LAFpk5fWTjir9zxCzSjl6YO8LdohCr8MWn4CMhVWu0rMCeJUsYxfmbo+UD1EpfkLypJHZtQyt/UrN+FqYgEspPIt4RrdlCFGQ/w5z2rPxn9PeaOIWOyGFAF5ujboDhOxwjUuw4xLMxvErrR5TyPO1XJIjiv7lD3+J2m2/MwAAAPyDero+aimBAkKfTDXvOh5JlCoGUmkXZkfTAEvidrtwM92UtS2dHC3/ejQCM8cSODYux2Ax4c2cnAnf3pMzedYAsrHMlEqCcV59lx6EhBrTkBTfXatB8Kj95SRIySKE4nBCBG7FDyRi0WlsqkhQrkyGnhpjsfvHn6dk7NDxTagcHnjyBKklVbwusXP/KIL/zQ8aJnlWlllSi7S9HoaGJ7F2WFuSy6g4usklDVxO+cLE6IAAAA=',
 VCRGAME:'data:image/webp;base64,UklGRlwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IMoDAACwGQCdASqAAIAAPqFEmkimJCKhMfh4AMAUCWQnAtgoQLoX2q8QAvgBgAGFzDj+q2Det0f7rvz2ek3xIOnh5gPOh9AHnx9RT6Fflu+zt/osk08wPoHZRGNKsW6gmXzNUZkZ7tM5Su4rGopwvE6uGVfTUHqNV2fRrQmht2etMND85+OPwCLBq4Z1N+GOMSUV6FbtNVqZqh/wm13GNM5USG2Phpiy0QzEDILySfUdrZWSgvlYkOefC/yPhmyR5iEK3EDus3bQPK17/WtsLTyKfuOOoLZHQLuQAP711dpU8I/W2i9ak5DYyrY3VDuN+o+96zJzJDdScaxXUGkCi7uZvNbDdbAmyka87adZDWrySW0EZkLbqQBb0EkEJU9i9ezU4JU6D5ZjXNgD+xm1u8T0KgmJcwRC6/94RJ3NaN87fwcJx6CVPuUu7uuss7Hfq/n+30U0QA/aBZDK9OiJQ5AD/wt9+/yosnnCRGwb7DKrlq1YOPTQ/mvrogoRfOsnZy/HRF1XD7tQ8nxhBReAhvaZhwuAdgIMXvvyfA133n8jBlnqkP6BTNsgtiL+5HyoNe0S+SWs38l3BN9ZuxKSXy5zXmh2/wWhgcnNj0rgbPJJI7Ghnn9mdSf982G4MEVKTlbdaRESAC+weF+CxLvgGFKYg/8Uvs2ewwQgyWDoqk2xF4aFv0WoQdcuWWv76HYiRLM+aevZ17uw+LLEA6OUuV3ORACwuRxnlip3ra7cHn8nztZAlYvaqN3unVYJG5PPrF+KrzGW+k8VG5uBMFP2DuR2kzSn8QkYCdHZ+a4T6j182GKK6qYYeI75uydA4AE9elFlM3YomVRAJUATZZKX78O1kpkt0BUsC1H1w79ucMpsaGQO1FqxFFaG2aBOvYaOwLKl64AHWrtBQNne0JD2A63oqjIyQcvNo4HYhqqeZFT1dHwy2trSFXfLHR+ZKcb2uixcq4SztgzkrOO9lcWhL3f/5oIl6jB1RQw1sx/Ji9nAC6rw74PbYkgO47lgcqKl54KtwQX15KmYCjPJ3BBBUs0rfObvxvIbk9gJj6as2tkXXuG6quygYQm3WnBvrCrzjOpUaNGKMgAwJA+g1zB9yZa3RONxLf4Na6ZQSD3YoCqtb5//RIMNObN2SnQgPN291cPw/jUXL5alpOVvARkZMDQY9zgWa6HcB29XllNyrrEDKs/TqO1p0ABur94E7J2nh5Glto9OuWW7xhAhRwzwiJA2g9AFGmT4/r8khK1viv9EevQtLnWfyCzsBh5Y4IUCpliSNjf9fCAXnMQEAAAA',
 PULSA:'data:image/webp;base64,UklGRjwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IKoDAABwFwCdASqAAIAAPqFGm0imJCKhMfXIAMAUCWYnW9yEQER8/53ZmvI4TbYzP3eYD9gPVl/0/qP3in+e/8Dgbr947W/8tIgdgQZYqf7jHu4WHnFGaS5KJib9L9sHu4U9gp3jBt6Z3ukP1EQTYEMMd+3FFgCuSHVGWI2ToeF+vOqcmgx8E0cy3MikiZ/fZrc7QVT0ZLmMmw37d+o2Hgw/OifA4ir4bJAL6w6Iehh2qAJ4KMpToGzrAVWDsL7ZeE/bIGEewmhAAP7fkC6qF6VUauKzttht2tVc+UetEx+b3GKREXnE4skMH4apl6FZTOKcqLMyjgWE+ah/yvkxhc87ztLvY/5ZhBMvIW1nGgbJELV8TrBOacVeQMGJVnVRq1IKdD0dgQJMaeH9W5iiPaHQL/eHu7gt+YaeGwTcqR4vUXUDc3IVVOsXhxOQ+6RjmrCrMkWAMir5XDNBpgRosYPW/Ji6kV8HQhwEzc3IWPpJFarECKFPKl/IDgdfP5Z122RuJ3I8f0GEBXORQiCY1Tq2FzHl7N9DLOQ3KA5eoEs7e1mKoN+BjWaXVrkeTb70D9GQFqhb0qKIUcYEeL0NmtQTX7yNT3T1Pi/08QtmNhHlAYJkq85jMbABXH3afm/wA3jsJ6AUC3kjiZiStJEyXABAIA9A93bu1r+aIFaZp40vf34KUfLrX3codrS7r4PeO94aDoeUqIsb2+TEc1ORs76prxLzApd85V3tzIvRVxVnlz1bUY0UTDaP37LQAOAfd9NATUoqNnLxicTdDiaNSgF93Q3/cY/ng9NYk7wVNJ1XL/y972YkK2vqS/Fs/BDKEQxnP6s+OkBoHoTlqexWtvKHkBVFkhaRTvKb9OtrVtdxFDfAiznJlzGUiGavp5VE9BsW7sDdQevezWGxWMU6L2Q5qMj8GkAvHQpIotXv//M6aIv68AL9vtB5E1lLeQ8UkEAaYYJ4Fb1HwJxv9dX5XNCbK8NYqWJ2r1dLwNkDPmulM6k+DQdAQObaSOvxMy0+3n0IBbzFmXEnihiGwD0iNYRyOVW6jHRd4AH7+Kmr7//4nQhEkwQawDY7uJv2pjfGBavIwfExGpwuj4aZ920QyrvbFXvAicF1T59Yc/nvKLH/soyfNbMynb3EDXraWkg2H0BUykN4fAEHFnIqc9UqM5G8uMTP09wviS4vwlD/Ipw7xPLa2uNv98c6OC45+U9y1NsacWm+iXz7n519CWDzfVjO3TkUaxO2DZj2d0GAAA==',
 WEREWOLF:'data:image/webp;base64,UklGRjIFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IKADAACQFwCdASqAAIAAPqFCnUomI6KhrZ0IAMAUCWInAtgZdJ8lpytggPwA0gD8AFobzf+M7a8MHit89l4I7NCXoA4wD3AeYDzjP8z6gP+Hvu3oNfpn6cHswV55XBW0y0NJfNJ8p5s3ocf+2eO/RTBEHi5q62Z2s1fG8ZUejdxe6E76ZIwmlDQtW09OeKFvSkddbPIMAduIB1OKayAp0GWl7XUjaANmZh3AfnoZJ40I5t3Co6VfxzzqV+FJZ7P8/LoNtbAVOdEfAAD+dsTmZ9HucwQhVAdIkPbPrgJBa6JaboSHVlqWb8IOQnB29oeBIUDiyr5xSjHgtoySGI/6MMA2F/N2K9lHaqGlBPMMTKOA5g3YeTCdboH4Cd3BvNdkKcugJvW+I30feh9sW5h1od/KS5OtktolFteHi/RRrEKt+kD/gHBrIkeR8f6kmJPmvFWJfEc5hbskMkzrXdMrgoDe7I+Sgr6/2ZVL4WvOro9j4KXDxDyq4S+c3A617fxCVH4lEsLGmAKuOoKAD7/z0/4JB2s72/X9gbUsrW9RxfcaR3aLpv4f8af5qH7t/y7F/UGXvyVYfvG7ugNuRx9aV5kfy50m42mLZDkBOxX2jbdu4M4SZo9g4y1HemOc0r09pOyvxurMAXhS+RNVvkybEQTobGf/4i/n0bbKMSw6rGYQ5LDWHVdKRZ17itu+C3m3rGxdlZ0i97CHg5k42yoTi4xmAXlN9qGXcUsBpRPDnTQWH8rax9H5mYZh8/jB1wnpEk3yMkH6rFLOfe8Oai1CWaUe+3t3nO+B7kG0Dj/n3zw14i7OyJLu1W+6T+BbFhQ8l+9cb9kgNZ/Ple1M417VKDN7gniTQsruCH4id/hWBzvsrM0k3urZlig041eI4A/kDccDgeXwR5UjohKNpgCD446QiATUOgFb8LUWBGr85vlqun3acSjbLCvpw8LDivXMDtV/eJqefwSle7rZA0HDXltpQkBYSBGl+UAiCWDhjwHqJg5SiWYiwCdRmx9Kw/yd/CANWEMkZ/+0Da/yJKjuK5f2utUe7vY59QyTufqw/iDWbHwN9hOILuiRI0VoYXEQxcqVHizVy3T9tbgSehPqCnNqe4q9I/dfSwPIww1Lv7OS30lAci5tRoK3ODu6NQ7Pjh4NAOpJ1KkvsYZVsy//x1RvOBk/lzXCu2oA+XmdzOKw2rtyX7lN99SkRlv6Lhc+7+m3FNfegLnA46les+5kcYnGSAAA'
};
/* REQ-OWNER (2026-12-03): KAROSEL BANNER GAMBAR PROMO sesuai produk
   (gaya Orderkuota 12.12 Wallet Deals) — 5 slide gambar, TANPA slide teks,
   auto-bergerak tiap 4 detik, tinggi karosel seperti sebelumnya. */
function $(id){return document.getElementById(id)}
function ic(n,s){var x=IC[n]||IC.tag;return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'+(s?' style="width:'+s+'px;height:'+s+'px"':'')+'>'+x+'</svg>'}
function toast(msg,ok){var t=$('toast');t.textContent=msg;t.className='toast'+(ok?' ok':'');t.style.display='block';clearTimeout(t.__h);t.__h=setTimeout(function(){t.style.display='none'},3200)}
function openSheet(h){$('sheet').innerHTML='<div class="grab"></div>'+h;$('modal').classList.add('open')}
function closeSheet(){$('modal').classList.remove('open');stopPoll()}
/* 🟩 REFRESH MODE APLIKASI (2026-12-11) — REQ-OWNER: "kenapa ga bisa di
   refresh". PWA standalone tidak punya tombol refresh & pull-to-refresh
   browser sengaja dimatikan, jadi aplikasi menyediakan refresh SENDIRI:
   tombol ⟳ di header + gestur tarik-turun + auto-refresh saat kembali ke
   aplikasi. appRefresh() memuat ulang config, profil, SALDO & katalog TANPA
   reload halaman (soft refresh — gaya aplikasi asli). */
var __rfBusy=false;
function hidePtr(){var p=$('ptr');if(p){p.classList.remove('on');p.style.opacity='';p.style.transform=''}}
function appRefresh(silent){
  if(__rfBusy)return;
  __rfBusy=true;
  var p=$('ptr');if(p)p.classList.add('on');
  var done=function(){__rfBusy=false;hidePtr();if(!silent)toast('Berhasil diperbarui',true)};
  api('config','GET',null,function(j){
    /* 🟩 SESI TAHAN OFFLINE (v9.99b): config gagal krn internet mati →
       cfg LAMA dipertahankan (jangan dikosongkan). */
    if(j&&j.ok)cfg=j;else if(!(j&&j.__net))cfg=null;
    if(cfg)updGreet();
    /* 🟩 WEB-TERBUKA (2026-12-25, REQ-OWNER: "di web sekarang tidak harus
       install aplikasi — bisa juga via web") — rev.11 DICABUT: refresh di
       browser pun memulihkan sesi via /api/me; tanpa sesi tampil gerbang
       Masuk/Daftar UTUH. Web = jalur belanja normal, tanpa install. */
    if(token){
      api('me','GET',null,function(m){
        if(m&&m.ok){user=m.user;setSaldo(user.saldo);catalog=[];goTab(curTab);done()}
        else if(m&&m.__net){ /* 🟩 v9.99b: internet mati — SESI TIDAK dihapus */
          done();if(!silent)toast('Internet tidak stabil — sesi tetap aman');
        }
        else{token='';localStorage.removeItem('wk_token');renderAuth();done()}
      });
    }else{renderAuth();done()}
  });
}
/* 🟩 PWA DIHAPUS (2027-01-01, REQ-OWNER: sudah punya APK): seluruh logika
   install-card / beforeinstallprompt / getInstalledRelatedApps / display-mode
   DIHAPUS. Web toko = situs biasa; aplikasi resmi = APK Android. */
function api(path,method,body,cb){
  var opts={method:method||'GET',headers:{'Content-Type':'application/json'}};
  if(token)opts.headers['Authorization']='Bearer '+token;
  if(body)opts.body=JSON.stringify(body);
  fetch(API+path,opts).then(function(r){return r.json().then(function(j){return{j:j,status:r.status}})}).then(function(x){
    if(x.status===401&&token){localStorage.removeItem('wk_token');token='';user=null;renderAuth();toast('Sesi berakhir, silakan masuk kembali');return}
    cb(x.j);
  /* 🟩 SESI TAHAN OFFLINE (v9.99b): kegagalan jaringan diberi PENANDA __net
     agar pemanggil bisa membedakan "internet mati" (sesi DIPERTAHANKAN) dari
     penolakan sungguhan server 401 (sesi dihapus). */
  }).catch(function(e){cb({ok:false,__net:true,error:'Koneksi bermasalah, cek internet Anda'})});
}
function rp(n){return 'Rp '+(parseInt(n,10)||0).toLocaleString('id-ID')}
function esc(s){var d=document.createElement('div');d.textContent=s==null?'':String(s);return d.innerHTML}
function stopPoll(){if(pollTimer){clearInterval(pollTimer);pollTimer=null}pollOrderId=null}
function statusBadge(st){
  var map={'WAITING_PAYMENT':'Menunggu Bayar','PAID_UNPROCESSED':'Dibayar','PROCESSING':'Diproses','SUCCESS':'Sukses','FAILED':'Gagal','EXPIRED':'Kedaluwarsa','CANCELLED':'Batal'};
  return '<span class="status st-'+st+'">'+(map[st]||st)+'</span>';
}
/* 🟩 REQ-OWNER (2026-12-03 v2): SALDO bisa DISSEMBUNYIKAN dgn tombol MATA —
   status tersimpan di localStorage (spt aplikasi bank: Rp ••••••). */
var saldoHidden=localStorage.getItem('wk_saldo_hidden')==='1';
function saldoText(v){return saldoHidden?'Rp ••••••':rp(v)}
function eyeIcon(){return ic(saldoHidden?'eyeoff':'eye',17)}
function updEyeBtns(){var b=document.querySelectorAll('.s-eye');for(var i=0;i<b.length;i++)b[i].innerHTML=eyeIcon()}
function toggleSaldoEye(){saldoHidden=!saldoHidden;localStorage.setItem('wk_saldo_hidden',saldoHidden?'1':'0');updEyeBtns();setSaldo(user?user.saldo:0)}
function setSaldo(v){if(user)user.saldo=v;var t=saldoText(v);var a=$('saldoHome');if(a)a.textContent=t;var b=$('saldoAkun');if(b)b.textContent=t}
/* 🟩 REQ-OWNER (2026-12-03 v2): footer = © COPYRIGHT <tahun> — <nama pendek toko>
   VERSI <versi otomatis dari bot (versi-bot.json via /api/config)>. */
function footText(){
  var nm=(cfg&&cfg.store?String(cfg.store):'')||'TOKOPULSA';
  /* backslash s DIGANDAKAN karena kode ini berada di dalam template literal
     server: escape tunggal bakal dimakan evaluasi template (s saja), escape
     ganda menghasilkan regex backslash-s yang benar di browser. */
  nm=nm.split(/\\s+[Xx\u00d7]\\s+/)[0].trim()||'TOKOPULSA';
  var vs=(cfg&&cfg.versi)?String(cfg.versi):'';
  return '\u00a9 COPYRIGHT '+new Date().getFullYear()+' \u2014 '+nm+(vs?' VERSI '+vs:'');
}
/* 🟩 REQ-OWNER (2026-12-04): salam otomatis sesuai jam WIB —
   Pagi 04.00-10.59, Siang 11.00-14.59, Sore 15.00-17.59, Malam 18.00-03.59. */
function salamWib(){
  var h=12;
  try{var p=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hour12:false,timeZone:'Asia/Jakarta'}).format(new Date());h=parseInt(p,10)||0}catch(e){h=new Date().getHours()}
  if(h>=4&&h<=10)return'Selamat Pagi';
  if(h>=11&&h<=14)return'Selamat Siang';
  if(h>=15&&h<=17)return'Selamat Sore';
  return'Selamat Malam';
}
function updGreet(){
  var g='Selamat Datang';
  if(user)g=user.name?user.name:user.phone;
  var el=$('greetName');if(el)el.textContent='Hai, '+g+(user?' — '+salamWib():'');
  var s=$('storeName');if(s&&cfg&&cfg.store)s.textContent=cfg.store;
  var f=$('footToko');if(f)f.textContent=footText();
  /* 🟩 rev.12: hlogo kini <img> ikon aplikasi — tidak diisi inisial lagi. */
}
/* 🟩 REQ-OWNER (2026-12-04): jam & tanggal LIVE di banner Akun —
   hari, tanggal, bulan, tahun + jam:menit:detik WIB, update tiap detik. */
function tickClock(){
  var el=$('profClock');if(!el)return;
  var dTgl='',dJam='';
  try{
    dTgl=new Date().toLocaleDateString('id-ID',{weekday:'long',day:'2-digit',month:'long',year:'numeric',timeZone:'Asia/Jakarta'});
    dJam=new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZone:'Asia/Jakarta'});
  }catch(e){var d=new Date();dTgl=d.toLocaleDateString('id-ID');dJam=d.toLocaleTimeString('id-ID')}
  el.textContent=dTgl+' • '+dJam+' WIB';
}
setInterval(tickClock,1000);
/* 🟩 REQ-OWNER (2026-12-04 v6): tanggal MENDAFTAR di banner Akun —
   created_at tersimpan UTC (SQLite CURRENT_TIMESTAMP) → dinormalisasi
   dgn akhiran Z lalu ditampilkan dlm zona WIB (pola sama dgn fmtTglInfo). */
function fmtTglDaftar(s){
  if(!s)return'—';
  try{
    var v=String(s).replace(' ','T');
    if(v.indexOf('Z')<0&&v.indexOf('+')<0)v+='Z';
    var d=new Date(v);
    if(isNaN(d))return String(s);
    return d.toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric',timeZone:'Asia/Jakarta'})
  }catch(e){return String(s)}
}

/* ---------- AUTH ---------- */
function renderAuth(){
  $('nav').style.display='none';
  __splashHide(); /* 🟩 WEB-SEPERTI-APLIKASI: UI gerbang siap -> splash pudar */
  /* 🟩 v10: pastikan header/footer toko kembali tampil (mis. sesi berakhir
     saat user sedang di tab Channel yang menyembunyikannya). */
  var hd=document.querySelector('header');if(hd)hd.style.display='flex';
  var ft0=$('footToko');if(ft0)ft0.style.display='';
  var sname=cfg&&cfg.store?cfg.store:'Toko Digital';
  /* 🟩 rev.12: inisial huruf gerbang diganti logo aplikasi asli (img /icon-192.png). */
  /* 🟩 REQ-OWNER (2026-12-03): GERBANG disederhanakan — teks hero cukup nama toko
     "TOKOPULSA X ORDERKUOTA" (tagline 2 baris dihapus), BANNER GAMBAR ASLI dipasang
     tepat di bawah nama, teks bantuan login dipecah jadi 2 baris. */
  /* 🟩 WEB-TERBUKA (2026-12-25, REQ-OWNER: "di web sekarang tidak harus
     install aplikasi — bisa juga via web") — rev.9/10/11 DICABUT: gerbang
     Masuk/Daftar UTUH tampil di SEMUA tempat (browser, PWA & APK). Kartu
     "Install aplikasi" TIDAK ADA lagi di gerbang — web bukan pintu install;
     opsi install tetap tersedia di tab Info (kartu hijau). */
  var h='<div class="authhero"><img class="alogo" src="/icon-192.png?v=18" alt="Logo toko"><div class="aname">'+esc(sname)+'</div><div class="atag">Beli pulsa, kuota, e-wallet, PLN & top up game — cepat, aman & terpercaya.</div></div>';
  h+='<div class="card authcard"><div class="tabs"><button id="tLogin" class="on" onclick="authTab(0)">Masuk</button><button id="tReg" onclick="authTab(1)">Daftar</button></div><div id="authForm"></div></div>'+
     '<p class="mut center" style="margin:12px 0 4px;line-height:1.75">Login pakai nomor HP & password.<br>Belum punya akun? Tap <b>Daftar</b>.</p>';
  /* 🟩 REQ-OWNER (2026-12-10): tombol SALURAN WHATSAPP di GERBANG — tampil untuk
     SEMUA pengunjung (sebelum login), tepat di bawah bantuan login. Gaya outline
     hijau WA, sama dengan tombol di kartu "Butuh Bantuan?" tab Info. Ganti link:
     cari whatsapp.com/channel/ di src/webkuota.js. */
  h+='<a class="btn" style="background:#e9fbf2;color:#0e9d58;border:1.5px solid #25d366;box-shadow:none;margin-top:10px;text-decoration:none" href="https://whatsapp.com/channel/0029Vb9E5xuElagoMgEjRo02" target="_blank" rel="noopener">📢 Ikuti Saluran TokoPulsa di WhatsApp</a>';
  h+=(cfg&&!cfg.enabled?'<div class="warnbox">Toko web sedang dinonaktifkan admin. Silakan hubungi admin untuk informasi.</div>':'');
  $('main').innerHTML=h;
  authTab(0); /* 🟩 WEB-TERBUKA: form Masuk langsung aktif di semua tempat */
}
function authTab(n){
  stopLpPoll(); /* 🟩 v9.70: keluar alur lupa sandi saat pindah tab Masuk/Daftar */
  $('tLogin').className=n===0?'on':'';$('tReg').className=n===1?'on':'';
  var f='';
  if(n===1){f+='<label>Nama (opsional)</label><input id="aName" placeholder="Nama kamu" maxlength="40">'}
  f+='<label>Nomor HP</label><input id="aPhone" inputmode="numeric" placeholder="08xxxxxxxxxx" maxlength="15">';
  f+='<label>Password</label><input id="aPass" type="password" placeholder="Minimal 6 karakter">';
  f+='<button class="btn" onclick="'+(n===0?'doLogin()':'doRegister()')+'">'+(n===0?'Masuk Sekarang':'Daftar Sekarang')+'</button>';
  /* 🟩 REQ-OWNER (2026-12-06 v9.70): LUPA KATA SANDI — link di bawah tombol
     Masuk. Alur: user kirim No. HP terdaftar → notip ke admin bot (kata
     sandi tampil) → admin klik "📤 Kirim Ulang Kata Sandi" → halaman ini
     otomatis menampilkan kata sandi + user login kembali. */
  if(n===0){f+='<a class="mut" style="display:block;text-align:center;margin-top:10px;cursor:pointer;color:var(--t3);font-weight:600" onclick="showForgot()">Lupa kata sandi?</a>'}
  $('authForm').innerHTML=f;
}
function doRegister(){
  var phone=$('aPhone').value.trim(),pass=$('aPass').value,name=$('aName')?$('aName').value.trim():'';
  if(!phone||!pass)return toast('Lengkapi nomor HP & password');
  api('auth/register','POST',{phone:phone,password:pass,name:name},function(j){
    if(!j.ok)return toast(j.error||'Gagal daftar');
    token=j.token;localStorage.setItem('wk_token',token);user=j.user;afterLogin();
  });
}
function doLogin(){
  var phone=$('aPhone').value.trim(),pass=$('aPass').value;
  if(!phone||!pass)return toast('Lengkapi nomor HP & password');
  api('auth/login','POST',{phone:phone,password:pass},function(j){
    if(!j.ok)return toast(j.error||'Gagal masuk');
    token=j.token;localStorage.setItem('wk_token',token);user=j.user;afterLogin();
  });
}
/* ---------- 🟩 REQ-OWNER (2026-12-06 v9.70): LUPA KATA SANDI ----------
   Alur lengkap (persis permintaan owner):
   1) User tap "Lupa kata sandi?" → wajib mengirim No. HP yang TERDAFTAR.
   2) POST auth/forgot → admin bot langsung dapat notip (kata sandi user
      OTOMATIS TAMPIL di notip) dgn tombol "📤 Kirim Ulang Kata Sandi".
   3) Halaman web menampilkan layar MENUNGGU (polling status tiap 4 dtk).
   4) Admin klik tombol di bot → kata sandi OTOMATIS tampil di web:
      "Kata sandi anda adalah: XXXX — Silakan login kembali."
      Tombol "Login Kembali" mengisi otomatis No. HP + kata sandi. */
var lpTimer=null,lpPhone='',lpPass='';
function stopLpPoll(){if(lpTimer){clearInterval(lpTimer);lpTimer=null}}
function showForgot(){
  stopLpPoll();
  $('tLogin').className='';$('tReg').className='';
  var f='<label>No. HP (yang terdaftar di web)</label><input id="aPhone" inputmode="numeric" placeholder="08xxxxxxxxxx" maxlength="15">'+
        '<button class="btn" onclick="doForgot()">Kirim Permintaan</button>'+
        '<p class="mut center" style="margin:10px 0 0;line-height:1.6">Admin akan mengirim ulang kata sandi Anda.<br>Kata sandi otomatis tampil di halaman ini.</p>'+
        '<a class="mut" style="display:block;text-align:center;margin-top:10px;cursor:pointer" onclick="backLogin()">← Kembali ke Masuk</a>';
  $('authForm').innerHTML=f;
  var p=$('aPhone');if(p&&lpPhone)p.value=lpPhone;
}
function backLogin(){stopLpPoll();authTab(0)}
function doForgot(){
  var phone=$('aPhone').value.trim();
  if(!phone)return toast('Masukkan No. HP yang terdaftar');
  lpPhone=phone;
  api('auth/forgot','POST',{phone:phone},function(j){
    if(!j.ok)return toast(j.error||'Gagal mengirim permintaan');
    if(j.dup)toast(j.resent?'Permintaan sudah ada — admin diberi tahu ulang, tunggu sebentar':'Permintaan Anda sudah ada — masih menunggu admin');
    lpWait();
  });
}
function lpWait(){
  $('authForm').innerHTML='<div class="card" style="text-align:center;padding:20px 14px">'+
    '<span class="spin" style="width:26px;height:26px;border-width:3px"></span>'+
    '<p style="margin:12px 0 4px;font-weight:800;font-size:15px">Permintaan terkirim!</p>'+
    '<p class="mut" style="margin:0;line-height:1.7">Menunggu admin mengirim ulang kata sandi Anda...<br><b>Jangan tutup halaman ini</b> — kata sandi akan tampil OTOMATIS di sini begitu admin sudah mengirimnya dari bot.</p>'+
    '</div>'+
    '<a class="mut" style="display:block;text-align:center;margin-top:10px;cursor:pointer" onclick="backLogin()">← Batalkan</a>';
  stopLpPoll();
  var t0=Date.now();
  lpTimer=setInterval(function(){
    if(Date.now()-t0>10*60*1000){stopLpPoll();toast('Waktu tunggu habis — silakan kirim permintaan lagi');return}
    api('auth/forgot/status?phone='+encodeURIComponent(lpPhone),'GET',null,function(j){
      if(!j||!j.ok)return;
      if(j.status==='SENT'&&j.password){stopLpPoll();lpShow(j.password)}
    });
  },4000);
}
function lpShow(pass){
  lpPass=pass;
  $('authForm').innerHTML='<div class="card" style="text-align:center;padding:20px 14px;background:#f0fdf4;border-color:#bbf7d0">'+
    '<div style="font-size:30px">✅</div>'+
    '<p style="margin:6px 0 0;font-weight:700">Kata sandi anda adalah:</p>'+
    '<div style="margin:10px auto 4px;display:inline-block;background:#fff;border:2px dashed #86efac;border-radius:10px;padding:8px 18px;font-size:22px;font-weight:800;letter-spacing:2px;color:#15803d">'+esc(pass)+'</div>'+
    '<p class="mut" style="margin:8px 0 0;line-height:1.6">Silakan login kembali.</p>'+
    '</div>'+
    '<button class="btn" onclick="lpLogin()">Login Kembali</button>';
  toast('Kata sandi terkirim — silakan login kembali',true);
}
function lpLogin(){
  stopLpPoll();
  authTab(0);
  var p=$('aPhone'),pw=$('aPass');
  if(p)p.value=lpPhone||'';
  if(pw)pw.value=lpPass||'';
  toast('Kata sandi sudah diisi — tap "Masuk Sekarang"',true);
}
function afterLogin(){
  $('nav').style.display='flex';
  __splashHide(); /* 🟩 WEB-SEPERTI-APLIKASI: dashboard siap -> splash pudar */
  setSaldo(user.saldo);goTab(0);
  /* 🟩 APK-SHELL: setelah masuk dashboard, eksekusi deep-link dari APK
     (?beli=<kode> / ?topup=1 / ?tab=N) — lihat blok di bawah. */
  __apkDeepLink();
}

/* ---------- 🟩 APK-SHELL (2026-12-25): DEEP-LINK DARI APLIKASI TOKOPULSA ----------
   Tombol "Beli" di katalog offline APK & tombol Top Up kini membuka HALAMAN
   WEB INI di dalam aplikasi (WebView), BUKAN bot Telegram — tampilan
   pembelian & top up persis sama dengan web (permintaan pemilik).
   Parameter URL yang didukung (dibaca sekali, lalu URL dibersihkan):
     ?beli=<kode> → buka lembar konfirmasi pembelian produk dengan kode itu
     ?topup=1     → buka lembar Top Up Saldo (QRIS)
     ?tab=N       → buka tab N (0 Beranda, 1 Transaksi, 2 Info, 3 Akun)
   Nilai param dipindah ke sessionStorage supaya tetap berlaku setelah gate
   login/daftar selesai (afterLogin), tapi TIDAK terulang saat user refresh. */
var __apkLinkDone=false;
function __apkReadParam(){
  try{
    var q=location.search;
    if(!q)return;
    var u=new URL(location.href);
    var code=u.searchParams.get('beli');
    if(code)sessionStorage.setItem('wk_apk_beli',code);
    var tp=u.searchParams.get('topup');
    if(tp)sessionStorage.setItem('wk_apk_topup','1');
    var tb=u.searchParams.get('tab');
    if(tb!==null&&tb!==''&&!isNaN(parseInt(tb,10)))sessionStorage.setItem('wk_apk_tab',String(parseInt(tb,10)));
    /* bersihkan parameter dari URL — refresh halaman tidak mengulang aksi */
    try{history.replaceState(null,'',location.pathname)}catch(eH){}
  }catch(eP){}
}
function __apkDeepLink(){
  if(__apkLinkDone)return;
  var beli=null,tp=null,tb=null;
  try{beli=sessionStorage.getItem('wk_apk_beli');tp=sessionStorage.getItem('wk_apk_topup');tb=sessionStorage.getItem('wk_apk_tab');}catch(eS){return}
  if(!beli&&!tp&&(tb===null||tb===undefined))return;
  __apkLinkDone=true;
  try{sessionStorage.removeItem('wk_apk_beli');sessionStorage.removeItem('wk_apk_topup');sessionStorage.removeItem('wk_apk_tab');}catch(eS2){}
  if(beli){openBuyCode(beli);return}
  if(tp){openTopup();return}
  if(tb!==null&&tb!==undefined){try{goTab(parseInt(tb,10)||0)}catch(eT){}}
}
/* Cari produk berdasar KODE (katalog web menyertakan code utk tiap produk). */
function findProdByCode(code){
  var c=String(code||'').toUpperCase();
  for(var i=0;i<catalog.length;i++){var ops=catalog[i].operators;for(var k=0;k<ops.length;k++){for(var m=0;m<ops[k].products.length;m++){if(String(ops[k].products[m].code||'').toUpperCase()===c)return{prod:ops[k].products[m],op:ops[k].name}}}}
  return null;
}
/* Buka lembar beli produk by kode — menunggu katalog termuat bila belum. */
function openBuyCode(code){
  var go=function(){
    var f=findProdByCode(code);
    if(!f){toast('Produk tidak ditemukan: '+code);goTab(0);return}
    openBuy(f.prod.id);
  };
  if(!catalog.length){loadCatalog(function(){go()})}else{go()}
}

/* ---------- NAVIGASI ---------- */
function goTab(n){
  if(!user){renderAuth();return}
  curTab=n;
  /* 🟩 REQ-OWNER (2026-12-04 v10): tambah tab ke-5 "channel" (warna biru
     Telegram, senada tampilan channel di tab itu). */
  var ids=['home','trx','info','akun','channel'];
  /* 🟩 REQ-OWNER (2026-12-04 v9): className tab dipertahankan dgn warna pelangi
     (nb-home/nb-trx/nb-info/nb-akun/nb-channel) — jangan ditimpa saat pindah tab. */
  for(var i=0;i<ids.length;i++){var b=$('nav-'+ids[i]);if(b)b.className=(i===n?'on ':'')+'nb-'+ids[i]}
  /* 🟩 v10: tab Channel menyerahkan SELURUH layar ke tampilan Telegram —
     header & footer toko disembunyikan agar PERSIS seperti foto. */
  var hd=document.querySelector('header');if(hd)hd.style.display=(n===4?'none':'flex');
  var ft=$('footToko');if(ft)ft.style.display=(n===4?'none':'');
  if(n===0)renderHome();else if(n===1)renderRiwayat();else if(n===2)renderInfo();else if(n===4)renderChannel();else renderAkun();
  window.scrollTo(0,0);
}

/* ---------- BERANDA (gaya Orderkuota) ---------- */
function orderCats(){
  var pref=['pulsa','kuota','ewallet','pln','game','masaaktif'];
  var arr=catalog.slice(0);
  arr.sort(function(a,b){var ia=pref.indexOf(a.category);if(ia<0)ia=99;var ib=pref.indexOf(b.category);if(ib<0)ib=99;return ia-ib});
  return arr;
}
function catName(c){var m={pulsa:'Pulsa Nasional',kuota:'Paket Kuota / Data',masaaktif:'Masa Aktif',pln:'Token PLN',game:'Top Up Game',ewallet:'e-Wallet'};return m[c.category]||(String(c.label||'').replace(/[^A-Za-z0-9 &\/.-]/g,'').trim()||c.category)}
function shortCat(c){var m={pulsa:'Pulsa',kuota:'Kuota',pln:'PLN',ewallet:'e-Wallet',game:'Games',masaaktif:'Masa Aktif'};return m[c.category]||catName(c)}
function catIcon(k){var m={pulsa:'phone',kuota:'globe',masaaktif:'clock',pln:'bolt',game:'pad',ewallet:'wallet'};return m[k]||'tag'}
function opBrand(n){
  /* 🟩 REQ-OWNER (2026-12-06): SEMUA operator punya logo ASLI — telco, PLN,
     e-wallet/e-money, game (mobile legends, free fire, pubg, call of duty,
     clash of clans, roblox, steam, garena, dst.), lifestyle (spotify, vidio,
     wetv, alfamart, indomaret, maxim, indrive, ...) + ikon generik utk
     operator tanpa brand. TIDAK ADA lagi tile badge huruf kecuali operator
     benar-benar tak dikenal (fallback terakhir). */
  var u=String(n||'').toUpperCase();
  if(u==='3'&&OPLOGO.TRI)return {img:OPLOGO.TRI,key:'TRI'};
  var L=[
    /* telco — urutan penting: pasangan spesifik dulu */
    ['TELKOMSEL','TELKOMSEL'],['INDOSAT','INDOSAT'],['IM3','INDOSAT'],
    ['XL - AXIS','XL'],['AXIS','AXIS'],['XL','XL'],
    ['SMARTFREN','SMARTFREN'],['SMART','SMARTFREN'],
    ['TRI','TRI'],['THREE','TRI'],
    ['BY U','BY.U'],['BYU','BY.U'],['BY.U','BY.U'],['BY-U','BY.U'],
    ['PLN','PLN'],
    ['MASA AKTIF','MASAAKTIF'],['NASIONAL','NASIONAL'],
    /* e-wallet & e-money */
    ['GOPAY','GOPAY'],['GO-JEK','GOJEK'],['GOJEK','GOJEK'],['DANA','DANA'],
    ['OVO','OVO'],['SHOPEE','SHOPEEPAY'],['LINK AJA','LINKAJA'],['LINKAJA','LINKAJA'],
    ['ISAKU','ISAKU'],['GRAB','GRAB'],
    ['BRIZZI','BRIZZI'],['TAPCASH','TAPCASH'],['MANDIRI','EMONEY'],['KASPRO','KASPRO'],
    ['ASTRAPAY','ASTRAPAY'],['DOKU','DOKU'],['E-MONEY','EMONEY'],['E MONEY','EMONEY'],
    ['E-WALLET','EWALLET'],['E WALLET','EWALLET'],
    /* top up game */
    ['MOBILE LEGEND','MLBB'],['MLBB','MLBB'],['FREE FIRE','FREEFIRE'],['PUBG','PUBG'],
    ['ARENA OF VALOR','AOV'],['ARENA BREAKOUT','ARENABREAKOUT'],['BLOOD STRIKE','BLOODSTRIKE'],
    ['CALL OF DUTY','COD'],['CLASH OF CLANS','COC'],['CLASH ROYALE','CR'],
    ['DELTA FORCE','DELTAFORCE'],['FC MOBILE','FCMOBILE'],['HONOR OF KINGS','HOK'],
    ['POINT BLANK','PB'],['ZEPETO','ZEPETO'],['MAGIC CHESS','MAGICCHESS'],
    ['ONE PUNCH','OPM'],['SPEED DRIFTER','SPEEDDRIFTER'],['LOKAPALA','LOKAPALA'],
    ['LIFE AFTER','LIFEAFTER'],['ROBLOX','ROBLOX'],['STEAM','STEAM'],
    ['GARENA','GARENA'],['UNIPIN','UNIPIN'],['RAZER GOLD','RAZERGOLD'],
    ['GEMSCOOL','GEMSCOOL'],['GEMSCHOOL','GEMSCOOL'],['GOOGLE PLAY','GPLAY'],
    ['WEREWOLF','WEREWOLF'],['OKEGAMING','OKEGAMING'],['CEK PRODUK','CEKPRODUK'],['EDC','EDC'],
    /* langganan / voucher / transport */
    ['SPOTIFY','SPOTIFY'],['VIDIO','VIDIO'],['WETV','WETV'],['GENFLIX','GENFLIX'],
    ['WIFI ID','WIFIID'],['WIFI.ID','WIFIID'],['WIFIID','WIFIID'],
    ['ALFAMART','ALFAMART'],['INDOMARET','INDOMARET'],['MAXIM','MAXIM'],
    ['INDRIVE','INDRIVER'],['INDRIVER','INDRIVER'],
    /* fallback generik terakhir */
    ['VOUCHER GAME','VOUCHERGAME'],['VOUCHER','VCRGAME'],['PULSA','PULSA']
  ];
  for(var i=0;i<L.length;i++){
    if(u.indexOf(L[i][0])>=0&&OPLOGO[L[i][1]])return {img:OPLOGO[L[i][1]],key:L[i][1]};
  }
  /* 🟩 v9.73: key ikut dikembalikan — dipakai bot PPOB utk mengirim foto
     logo asli operator di menu produk (banners-ppob/logos/<KEY>.jpg). */
  var t2=String(n||'OP').replace(/[^A-Za-z0-9]/g,'').slice(0,2).toUpperCase()||'OP';
  return {bg:'#1668E8',fg:'#ffffff',tx:t2};
}
/* 🟩 v9.73 LOGO MENU PPOB: kunci logo utk nama operator — dipakai modul PPOB
   (ppob.js) utk mengirim FOTO logo asli operator di menu produk bot. File
   logonya dibundel di banners-ppob/logos/<KEY>.jpg (generate-bundled.js).
   Kembalikan null bila operator benar-benar tak dikenal (fallback teks). */
globalThis.__webkuotaLogoKey = function (nama) {
  try { var r = opBrand(String(nama || '')); return (r && r.key) ? r.key : null; } catch (e) { return null; }
};
/* 🟩 v9.73: BYTES logo asli (WebP data-URI dari OPLOGO — sudah ter-bundle,
   0 tambahan ukuran) utk dikirim sebagai FOTO menu produk bot PPOB.
   Telegram menerima WebP utk sendPhoto/editMessageMedia (sudah diuji). */
globalThis.__webkuotaLogoBytes = function (nama) {
  try {
    var r = opBrand(String(nama || ''));
    if (!r || !r.img) return null;
    var b64 = String(r.img).split(',')[1];
    return b64 ? Buffer.from(b64, 'base64') : null;
  } catch (e) { return null; }
};
function renderBanner(){
  /* Banner promo CSS murni (gaya "12.12 Wallet Deals" pada desain owner):
     gradien biru tua + judul putih/kuning + pil periode kuning. */
  var SL=[
    {tag:'PROMO SPESIAL',t1:'TOP UP',yl:'MUDAH & CEPAT',sub:'Pulsa, kuota, e-wallet, token PLN & game — proses instan 24 jam.',per:'Berlaku setiap hari — 24 jam nonstop'},
    {tag:'GASPOLL',t1:'TRANSAKSI',yl:'TERBAIK HARI INI',sub:'Lakukan transaksi & raih benefit menarik setiap hari.',per:'Periode 1 - 31 setiap bulan'},
    {tag:'QRIS PAYMENT',t1:'BAYAR',yl:'LEBIH HEMAT',sub:'Semua pembayaran via QRIS — aman, cepat & terpercaya.',per:'Berlaku untuk semua produk'}
  ];
  var s='';
  for(var i=0;i<SL.length;i++){
    var b=SL[i];
    s+='<div class="bs'+(i===0?' on':'')+'">'
      +'<div class="b1">'+b.t1+' <span class="byl">'+b.yl+'</span></div>'
      +'<div class="b2">'+b.sub+'</div>'
      +'<div class="bper">'+b.per+'</div>'
      +'</div>';
  }
  var d='';for(var j=0;j<SL.length;j++){d+='<i'+(j===0?' class="on"':'')+'></i>'}
  if(banTimer)clearInterval(banTimer);
  banI=0;
  banTimer=setInterval(function(){
    var el=$('ban');if(!el){clearInterval(banTimer);banTimer=null;return}
    banI=(banI+1)%SL.length;
    var ss=el.querySelectorAll('.bs');for(var x=0;x<ss.length;x++){if(x===banI)ss[x].classList.add('on');else ss[x].classList.remove('on')}
    var dd=el.querySelectorAll('.dots i');for(var y=0;y<dd.length;y++){dd[y].className=y===banI?'on':''}
  },4000);
  return s+'<div class="dots">'+d+'</div>';
}
function renderHome(){
  if(!user){renderAuth();return}
  if(!catalog.length){$('main').innerHTML='<div class="card center"><span class="spin"></span> <span class="mut">Memuat produk...</span></div>';loadCatalog(function(){renderHome()});return}
  updGreet();
  OC=orderCats();
  var h='<div class="hero"><div class="saldo-card"><div><div class="s-lab">SALDO AKTIF</div><div class="s-amt" id="saldoHome">'+saldoText(user.saldo)+'</div></div><div style="display:flex;align-items:center;gap:8px"><button class="s-eye" onclick="toggleSaldoEye()" aria-label="Sembunyikan saldo">'+eyeIcon()+'</button><button class="btn small" onclick="openTopup()">'+ic('plus',16)+' Top Up</button></div></div></div>';
  /* 🟩 REQ-OWNER (2026-12-03 v3.9): baris quick-action jadi "Topup game, Pulsa,
     Kuota, e-Wallet" — tombol "Top Up" DIGANTI "Topup game" (buka kategori
     game). Top Up Saldo tetap tersedia di grid Kemitraan & menu Akun. */
  var gIdx=-1;
  for(var g0=0;g0<OC.length;g0++){if(OC[g0].category==='game'){gIdx=g0;break}}
  var quick='<div class="qa-row">';
  if(gIdx>=0){quick+='<button class="qa2" onclick="openCat('+gIdx+')"><span class="qa-ic">'+ic(catIcon('game'),24)+'</span><span class="lbl">Topup game</span></button>'}
  else{quick+='<button class="qa2" onclick="openTopup()"><span class="qa-ic">'+ic('plus',24)+'</span><span class="lbl">Top Up</span></button>'}
  var n3=OC.slice(0,3);
  for(var i=0;i<n3.length;i++){quick+='<button class="qa2" onclick="openCat('+i+')"><span class="qa-ic">'+ic(catIcon(n3[i].category),24)+'</span><span class="lbl">'+esc(shortCat(n3[i]))+'</span></button>'}
  if(n3.length<2)quick+='<button class="qa2" onclick="goTab(1)"><span class="qa-ic">'+ic('receipt',24)+'</span><span class="lbl">Transaksi</span></button>';
  if(n3.length<3)quick+='<button class="qa2" onclick="goTab(2)"><span class="qa-ic">'+ic('info',24)+'</span><span class="lbl">Bantuan</span></button>';
  quick+='</div>';
  h+=quick;
  h+='<div class="ban" id="ban">'+renderBanner()+'</div>';
  /* 🟩 REVISI 3.0 (v9.93): semua tile dalam SATU grid kompak tanpa judul
     kategori. 🟩 REVISI 3.1 (v9.94): tile telko di-override membuka KUOTA. */
  /* 🟩 REVISI 3.3 (v9.96) — REQ-OWNER (2026-12-11): "sekarang pake garis, misal
     Pulsa, agar tidak pusing & terpusat — diberi tanda garis seperti
     sebelumnya tapi beda". Grid kompak 5 kolom DIPERTAHANKAN, tapi tile
     dikelompokkan per kategori dengan PEMISAH GARIS berlabel (Pulsa, Kuota,
     e-Wallet, PLN, Games, Masa Aktif): label kecil + badge jumlah operator +
     garis tipis memudar — BEDA dari section lama (tanpa kartu/judul besar).
     Tile di grup KUOTA otomatis membuka kategori Kuota — permintaan v9.94
     ("kuota jangan pulsa") kini terpenuhi secara alami lewat grup; override
     klik v9.94 DIHAPUS karena label grup = tujuan klik (tidak mengecoh). */
  var pillH='<span class="pill">'+(cfg&&cfg.promo&&cfg.promo.enabled?'PROMO AKTIF':'TERLARIS')+'</span>';
  /* 🟩 REVISI 3.5 (v9.98) — REQ-OWNER (2026-12-11): (1) baris MASA AKTIF
     dipindah TEPAT DI BAWAH baris KUOTA; (2) tile GAMES bersatu dengan tile
     PLN dalam SATU grid berlabel "PLN & Games" — tile PLN (1 operator) tidak
     lagi sendirian di barisnya, semua tile mengalir per baris 4 tanpa baris
     setengah kosong. HANYA tampilan Beranda yang digabung — tile tetap
     membuka kategori asalnya (tile PLN → halaman PLN, tile game → Games). */
  var __idxByCat={};
  for(var hc0=0;hc0<OC.length;hc0++){if(OC[hc0]&&OC[hc0].category)__idxByCat[OC[hc0].category]=hc0}
  var __homeGroups=[
    {cats:['pulsa']},
    {cats:['kuota']},
    {cats:['masaaktif']},
    {cats:['ewallet']},
    {cats:['pln','game']}
  ];
  var firstS=true;
  for(var hg0=0;hg0<__homeGroups.length;hg0++){
    var gG=__homeGroups[hg0],gT='',cntC=0,seenC={},labParts=[];
    for(var hg1=0;hg1<gG.cats.length;hg1++){
      var s0=__idxByCat[gG.cats[hg1]];
      if(s0==null)continue; /* kategori tidak ada di katalog -> skip */
      var catS=OC[s0];if(!catS)continue;
      var opsS=catS.operators||[];
      if(!opsS.length)continue; /* kategori tanpa operator = tanpa produk -> skip */
      labParts.push(shortCat(catS));
      for(var s1=0;s1<opsS.length;s1++){
        var opS=opsS[s1];
        var nmK=String(opS.name||'').toUpperCase().replace(/\s+/g,' ').trim();
        if(!nmK||seenC[nmK])continue; /* duplikat nama dalam grup -> sekali saja */
        seenC[nmK]=1;cntC++;
        var brS=opBrand(String(opS.name||''));
        /* logo ASLI operator; fallback badge utk operator tak dikenal */
        var opSIc=brS.img?'<img class="opimg" src="'+brS.img+'" alt="'+esc(String(opS.name||''))+'">':'<span class="btx" style="background:'+brS.bg+';color:'+brS.fg+'">'+esc(brS.tx)+'</span>';
        gT+='<div class="tile" onclick="openCat('+s0+','+s1+')"><div class="tb'+(brS.img?' optb':'')+'">'+opSIc+'</div><div class="tl">'+esc(String(opS.name||''))+'</div></div>';
      }
    }
    if(!gT)continue;
    /* garis pemisah berlabel: [Kategori] [jumlah] ——————— (pill promo di grup pertama) */
    h+='<div class="sdiv"><span class="sdl">'+esc(labParts.join(' & '))+'</span><span class="sdn">'+cntC+'</span><span class="sdline"></span>'+(firstS?pillH:'')+'</div><div class="grid">'+gT+'</div>';
    firstS=false;
  }
  /* 🟩 REQ-OWNER (2026-12-04): grid Kemitraan (LAYANAN) DIHAPUS dari Beranda
     atas permintaan owner — sebelumnya hanya berisi tile "Top Up Saldo".
     Top Up Saldo tetap tersedia lewat tombol "+ Top Up" di kartu saldo
     Beranda dan kartu "Top Up Saldo (QRIS)" di menu Akun. */
  // 🟩 REQ-OWNER (2026-12-03): teks "Pembelian otomatis 24 jam — tanpa Telegram" dihapus
  //   dari Beranda (footer kini: © COPYRIGHT <tahun> — TOKOPULSA VERSI <versi>).
  $('main').innerHTML=h;
  window.scrollTo(0,0);
}
function openCat(ci,oi){
  if(!OC[ci])return;
  selCat=OC[ci].category;
  selOp=(oi!=null&&OC[ci].operators[oi])?OC[ci].operators[oi].name:null;
  renderToko();
}

/* ---------- HALAMAN PRODUK ---------- */
function loadCatalog(cb){
  api('catalog','GET',null,function(j){
    if(!j.ok){$('main').innerHTML='<div class="warnbox">'+esc(j.error||'Gagal memuat katalog')+'</div>';return}
    catalog=j.categories||[];
    if(cb)cb();else renderToko();
  });
}
function renderToko(){
  if(!catalog.length){$('main').innerHTML='<div class="card center"><span class="spin"></span> <span class="mut">Memuat produk...</span></div>';loadCatalog(function(){renderToko()});return}
  var cat=null;
  for(var i=0;i<catalog.length;i++)if(catalog[i].category===selCat)cat=catalog[i];
  if(!cat){cat=catalog[0];selCat=cat.category}
  var h='<div class="subh"><button class="backbtn" onclick="goTab(0)">'+ic('chevL',20)+'</button><div><div class="subt">'+esc(catName(cat))+'</div><div class="mut" style="font-size:11px">'+esc(cfg&&cfg.store?cfg.store:'')+'</div></div></div>';
  if(cat.operators.length>1){
    h+='<div class="chips">'+cat.operators.map(function(o,i){return '<div class="chip'+(o.name===selOp?' on':'')+'" onclick="pickOp('+i+')">'+esc(o.name)+'</div>'}).join('')+'</div>';
  }
  var ops=cat.operators;
  if(selOp){var f=cat.operators.filter(function(o){return o.name===selOp});if(f.length)ops=f}
  var list='';
  ops.forEach(function(o){
    o.products.forEach(function(p){
      /* 🟩 v9.59: badge "⚠ GANGGUAN" DIHAPUS — semua produk tampil normal */
      list+='<div class="prod" onclick="openBuy('+p.id+')"><div style="flex:1;min-width:0"><div class="nm">'+esc(p.name)+'</div>'+(p.description?'<div class="ds">'+esc(p.description)+'</div>':'')+'</div><div class="price">'+(p.priceBefore?'<s>'+rp(p.priceBefore)+'</s>':'')+'<b>'+rp(p.price)+'</b>'+(p.promo?'<span class="promo-badge">PROMO</span>':'')+'</div></div>';
    });
  });
  if(!list)list='<p class="mut">Belum ada produk di kategori ini.</p>';
  h+='<div style="margin-top:4px">'+list+'</div>';
  $('main').innerHTML=h;
  window.scrollTo(0,0);
  // chip operator terpilih otomatis digeser ke tengah (kalau di luar layar)
  var onChip=document.querySelector('.chip.on');
  if(onChip&&onChip.scrollIntoView){try{onChip.scrollIntoView({inline:'center',block:'nearest'})}catch(e2){}}
}
function pickOp(i){
  var cat=null;
  for(var k=0;k<catalog.length;k++)if(catalog[k].category===selCat)cat=catalog[k];
  if(!cat)return;
  selOp=cat.operators[i]?cat.operators[i].name:null;
  renderToko();
}

/* ---------- BELI ---------- */
function findProd(id){
  for(var i=0;i<catalog.length;i++){var ops=catalog[i].operators;for(var k=0;k<ops.length;k++){for(var m=0;m<ops[k].products.length;m++){if(ops[k].products[m].id===id)return{prod:ops[k].products[m],op:ops[k].name}}}}
  return null;
}
function openBuy(id){
  var f=findProd(id);if(!f)return;
  selProd=f.prod;
  var p=f.prod;
  var saldoOk=user&&user.saldo>=p.price;
  var h='<h2>Konfirmasi Pembelian</h2>';
  h+='<div class="buybox"><div class="row"><span class="k">Produk</span><span class="v">'+esc(p.name)+'</span></div><div class="row"><span class="k">Harga</span><span class="v">'+(p.priceBefore?'<s style="font-size:11px">'+rp(p.priceBefore)+'</s> ':'')+rp(p.price)+'</span></div></div>';
  /* 🟩 v9.59: peringatan gangguan di konfirmasi DIHAPUS — halaman beli bersih */
  h+='<label>'+esc(p.field.label)+' <span style="font-weight:700">('+esc(p.field.hint)+')</span></label>';
  h+='<input id="destInput" inputmode="text" placeholder="Contoh: '+esc(p.field.example)+'">';
  h+='<label>Metode Bayar</label><div class="pay-methods">'+
    '<div class="pm'+(payMode===0?' on':'')+'" id="pm0" onclick="pickPay(0)"><b>QRIS</b><span>Scan & bayar otomatis</span></div>'+
    '<div class="pm'+(payMode===1?' on':'')+'" id="pm1" onclick="pickPay(1)"><b>Saldo</b><span>Saldo: '+rp(user.saldo)+'</span></div></div>';
  if(!saldoOk)h+='<div class="warnbox">Saldo kurang dari harga produk. Pilih QRIS, atau top up saldo dulu di Akun.</div>';
  h+='<button class="btn" onclick="submitBuy('+p.id+')">Buat Pesanan</button><button class="btn ghost" onclick="closeSheet()">Batal</button>';
  openSheet(h);
}
function pickPay(m){
  payMode=m;
  var a=$('pm0'),b=$('pm1');
  if(a)a.className='pm'+(m===0?' on':'');
  if(b)b.className='pm'+(m===1?' on':'');
}
function submitBuy(id){
  var dest=$('destInput').value.trim();
  if(!dest)return toast('Isi '+esc(selProd.field.label)+' dulu');
  api('orders','POST',{product_id:id,destination:dest,pay_with:payMode===1?'saldo':'qris'},function(j){
    if(!j.ok)return toast(j.error||'Gagal membuat pesanan');
    if(j.order.status==='PAID_UNPROCESSED'){toast('Pesanan dibuat, diproses otomatis',true)}
    openOrderSheet(j.order.id);
  });
}
/* ---------- LEMBAR PESANAN + POLLING ---------- */
function openOrderSheet(orderId){
  stopPoll();pollOrderId=orderId;
  // 🟩 FIX-UI: buka modal sheet (sebelumnya konten di-set tapi modal tidak
  //   pernah diberi class "open" → klik riwayat terasa mati).
  $('modal').classList.add('open');
  renderOrderSheet(null);
  tickOrder();
  pollTimer=setInterval(tickOrder,4000);
}
function tickOrder(){
  if(!pollOrderId)return;
  api('orders/'+pollOrderId,'GET',null,function(j){
    if(!j.ok){return}
    if(j.saldo!=null){setSaldo(j.saldo)}
    renderOrderSheet(j.order);
    var st=j.order?j.order.status:'';
    if(st==='SUCCESS'||st==='FAILED'||st==='EXPIRED'||st==='CANCELLED'){stopPoll()}
  });
}
function renderOrderSheet(o){
  var h='<h2>'+(o&&o.type==='topup'?'Top Up Saldo':'Pesanan')+'</h2>';
  if(!o){h+='<div class="center mt14"><span class="spin"></span> <span class="mut">Memuat pesanan...</span></div>';$('sheet').innerHTML='<div class="grab"></div>'+h;return}
  var waiting=o.status==='WAITING_PAYMENT';
  var processing=o.status==='PROCESSING'||o.status==='PAID_UNPROCESSED';
  h+='<div class="row"><span class="k">Ref</span><span class="v">'+esc(o.ref)+'</span></div>';
  h+='<div class="row"><span class="k">Produk</span><span class="v">'+esc(o.product_name)+'</span></div>';
  if(o.destination)h+='<div class="row"><span class="k">Tujuan</span><span class="v">'+esc(o.destination)+'</span></div>';
  h+='<div class="row"><span class="k">'+(o.type==='topup'?'Nominal':'Harga')+'</span><span class="v">'+rp(o.harga)+'</span></div>';
  if(o.fee>0)h+='<div class="row"><span class="k">Biaya Admin</span><span class="v">'+rp(o.fee)+'</span></div>';
  h+='<div class="row"><span class="k">Total Bayar</span><span class="v" style="color:#1668E8">'+rp(o.total||o.harga)+'</span></div>';
  h+='<div class="row"><span class="k">Status</span><span class="v">'+statusBadge(o.status)+'</span></div>';
  if(waiting&&o.qris_image){
    var left=o.expires_at?Math.max(0,o.expires_at-Date.now()):0;
    var mm=Math.floor(left/60000),ss=Math.floor((left%60000)/1000);
    /* 🟩 REQ-OWNER (2026-12-10): nama file download QRIS SESUAI REF — contoh
       "WK-000087.png" (sama dgn kolom Ref di sheet). Fallback pola WK-<id>
       bila ref kosong (data lama). */
    h+='<div class="qrbox"><img src="'+API+'qris-image/'+o.id+'.png?token='+encodeURIComponent(token)+'" alt="QRIS">'+
       '<a class="btn ghost" style="text-decoration:none;background:#DBE9FC" download="'+esc(o.ref||('WK-'+String(o.id).padStart(6,'0')))+'.png" href="'+API+'qris-image/'+o.id+'.png?token='+encodeURIComponent(token)+'">⬇ Download QRIS</a>'+
       '<div class="mut mt8">Scan pakai aplikasi bank / e-wallet apa pun</div><div class="countdown">'+(mm<10?'0':'')+mm+':'+(ss<10?'0':'')+ss+'</div></div>';
    h+='<div class="mut center">Halaman ini otomatis memeriksa pembayaran setiap 4 detik.<br>Bayar <b>tepat</b> sesuai total di atas — jumlah yang diminta aplikasi saat scan = total ini.</div>';
    h+='<button class="btn ghost" onclick="cancelOrder('+o.id+')">Batalkan Pesanan</button>';
  }
  if(processing){
    h+='<div class="okbox center">Pembayaran diterima — transaksi sedang diproses ke operator.<br>Halaman otomatis diperbarui tiap 4 detik. Estimasi 5-60 detik.</div>';
  }
  if(o.status==='SUCCESS'){
    if(o.type==='topup'){h+='<div class="okbox">Top up berhasil! Saldo sudah ditambahkan.</div>'}
    else{
      h+='<div class="okbox">Transaksi sukses!</div>';
      if(o.sn)h+='<div class="sn-box"><div class="mut" style="font-size:11px">'+(o.kategori==='pln'?'TOKEN PLN':'SN / REFERENCE')+'</div><code id="snCode">'+esc(o.sn)+'</code><br><button class="btn small mt8" onclick="copySn()">'+ic('copy',14)+' Salin</button></div>';
    }
    h+='<button class="btn" onclick="closeSheet();goTab(0)">Kembali ke Beranda</button>';
  }
  if(o.status==='FAILED'||o.status==='EXPIRED'||o.status==='CANCELLED'){
    if(o.status==='FAILED'){
      h+='<div class="warnbox">Transaksi gagal.'+(o.message?'<br>'+esc(o.message):'')+(o.saldo_refunded?'<br><br>Harga <b>'+rp(o.harga)+'</b> sudah dikembalikan ke <b>saldo web</b> kamu — bisa dipakai beli lagi dengan saldo.':'')+'</div>';
    } else {h+='<div class="warnbox">'+(o.status==='EXPIRED'?'Waktu pembayaran habis.':'Pesanan dibatalkan.')+'</div>'}
    h+='<button class="btn" onclick="closeSheet();goTab(0)">Beli Lagi</button>';
  }
  if(!o.qris_image&&waiting)h+='<div class="warnbox">QRIS belum tersedia untuk pesanan ini.</div>';
  $('sheet').innerHTML='<div class="grab"></div>'+h;
}
function copySn(){
  var el=$('snCode');if(!el)return;
  var t=el.textContent;
  if(navigator.clipboard){navigator.clipboard.writeText(t).then(function(){toast('Tersalin!',true)}) }
  else{var i=document.createElement('input');i.value=t;document.body.appendChild(i);i.select();document.execCommand('copy');document.body.removeChild(i);toast('Tersalin!',true)}
}
function copyNoUser(){
  var t=(user&&user.phone)?String(user.phone):'';
  if(!t)return toast('No user belum tersedia');
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(function(){toast('No user tersalin!',true)},function(){legacyCopyNoUser(t)}) }
  else{legacyCopyNoUser(t)}
}
function legacyCopyNoUser(t){
  var i=document.createElement('input');i.value=t;document.body.appendChild(i);i.select();
  try{document.execCommand('copy');toast('No user tersalin!',true)}catch(e){toast('Gagal menyalin, salin manual ya')}
  document.body.removeChild(i)
}
function cancelOrder(id){
  api('orders/'+id+'/cancel','POST',null,function(j){
    if(!j.ok)return toast(j.error||'Gagal membatalkan');
    toast('Pesanan dibatalkan',true);stopPoll();closeSheet();
  });
}
/* ---------- TOP UP SALDO ---------- */
function openTopup(){
  topupAmt=0;
  /* 🟩 REQ-OWNER (2026-12-04): teks "nominal masuk penuh ke saldo, total bayar
     termasuk biaya admin unik (anti bentrok antrean QRIS)" DIHAPUS dari web.
     Tombol nominal jadi 8, rapih (grid 4x2) & berwarna (gradien beda per tombol). */
  var amts=[1000,5000,10000,15000,20000,25000,50000,100000];
  var qaBg=['','','','','','','','']; /* 🟩 TEMA MINIMALIS: nominal putih polos, pilihan = biru royal */
  var h='<h2>Top Up Saldo</h2><p class="mut">Minimal '+rp(cfg&&cfg.topup_min?cfg.topup_min:1000)+'</p>';
  h+='<div class="quick-amts">'+amts.map(function(a,i){return '<div class="qa" style="background:'+qaBg[i]+'" id="qa'+a+'" onclick="pickAmt('+a+')">'+rp(a)+'</div>'}).join('')+'</div>';
  h+='<label>Nominal Custom</label><input id="amtInput" inputmode="numeric" placeholder="Contoh: 30000" oninput="customAmt(this.value)">';
  h+='<button class="btn" id="btnTopup" onclick="submitTopup()">Lanjut Bayar QRIS</button><button class="btn ghost" onclick="closeSheet()">Batal</button>';
  openSheet(h);
}
function pickAmt(a){topupAmt=a;var el=$('amtInput');if(el)el.value='';var q=document.querySelectorAll('.qa');for(var i=0;i<q.length;i++)q[i].classList.remove('on');var t=$('qa'+a);if(t)t.classList.add('on')}
function customAmt(v){var n=parseInt(String(v).replace(/[^0-9]/g,''),10)||0;topupAmt=n;var q=document.querySelectorAll('.qa');for(var i=0;i<q.length;i++)q[i].classList.remove('on')}
function submitTopup(){
  if(!topupAmt||topupAmt<=0)return toast('Pilih / isi nominal dulu');
  api('topup','POST',{amount:topupAmt},function(j){
    if(!j.ok)return toast(j.error||'Gagal membuat top up');
    openOrderSheet(j.order.id);
  });
}
/* ---------- TRANSAKSI ---------- */
function renderRiwayat(){
  updGreet();
  $('main').innerHTML='<div class="subh"><div class="subt" style="margin-left:2px">Transaksi</div></div><div class="card center"><span class="spin"></span> <span class="mut">Memuat riwayat...</span></div>';
  api('orders','GET',null,function(j){
    if(!j.ok){$('main').innerHTML='<div class="warnbox">'+esc(j.error)+'</div>';return}
    var rows=j.orders||[];
    if(!rows.length){$('main').innerHTML='<div class="subh"><div class="subt" style="margin-left:2px">Transaksi</div></div><div class="card center"><div style="font-size:34px">🧾</div><p class="mut mt8">Belum ada transaksi.<br>Mulai belanja di <b>Beranda</b>.</p></div>';return}
    /* 🟩 REQ-OWNER (2026-12-03 v4.3): riwayat = 10 transaksi terbaru, otomatis
       dihapus dari server setelah 30 hari. */
    var h='<div class="subh"><div class="subt" style="margin-left:2px">Transaksi</div></div><p class="mut" style="margin:-4px 2px 0;font-size:11px">10 transaksi terakhir • otomatis dihapus setelah 30 hari</p>';
    rows.forEach(function(o){
      h+='<div class="hist" onclick="openOrderSheet('+o.id+')"><div class="t">'+esc(o.product_name)+'</div><div class="s"><span>'+esc(o.ref)+' • '+rp(o.harga)+'</span>'+statusBadge(o.status)+'</div></div>';
    });
    $('main').innerHTML=h;
  });
}
/* ---------- INFO ---------- */
function fmtTglInfo(s){
  try{var d=new Date(String(s).replace(' ','T')+(String(s).indexOf('Z')<0?'Z':''));if(isNaN(d))return String(s);
  return d.toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'})+' • '+d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}catch(e){return String(s)}
}
/* 🟩 REQ-OWNER (2026-12-03 v2): tab Informasi HANYA menampilkan SATU
   percakapan TERBARU — info baru otomatis MENGGANTIKAN info lama
   (tidak menumpuk ke bawah). */
function loadInfoFeed(){
  api('info','GET',null,function(j){
    var el=$('infoFeed');if(!el)return;
    var it=(j.ok&&j.items&&j.items.length)?j.items[0]:null;
    if(!it){el.innerHTML='<h2>Informasi</h2><p class="mut">Belum ada informasi terbaru dari admin.</p>';return}
    el.innerHTML='<h2>Informasi Terbaru</h2>'+
      '<div class="chat new"><div class="av">T</div><div class="bub">'+esc(it.text).replace(/\\n/g,'<br>')+
      '<div class="meta">'+esc(it.sender||'Admin')+' • '+esc(fmtTglInfo(it.created_at))+'</div></div></div>';
  });
}
/* 🟩 REQ-OWNER (2026-12-03 v2): fitur "Produk Gangguan" DIHAPUS — semua
   produk normal & tetap bisa dibeli (loadGangguanCard dihapus total). */
/* 🟩 REQ-OWNER (2026-12-10 v2): TEKS OTOMATIS CHAT WA CS — dipanggil on-click
   (inline onclick butuh fungsi GLOBAL, karenanya di level atas, bukan di
   dalam renderInfo). Pesan: sapaan owner + hari/tanggal/waktu/tahun otomatis
   zona WIB saat tombol ditekan, jadi admin tahu kapan user chat. */
function csWaktuLengkap(){
  try{
    var d=new Date();
    var hari=d.toLocaleDateString('id-ID',{weekday:'long',timeZone:'Asia/Jakarta'});
    var tgl=d.toLocaleDateString('id-ID',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta'});
    var jam=d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'});
    return hari+', '+tgl+' • '+jam+' WIB';
  }catch(e){ return ''; }
}
function csWaLink(){
  var t='halo admin cs tokopulsa 👋\\n'
       +'saya ingin bertanya, apakah admin sedang online?\\n\\n'
       +'🕒 '+csWaktuLengkap();
  return 'https://wa.me/6285888801241?text='+encodeURIComponent(t);
}
function renderInfo(){
  updGreet();
  var h='<div class="subh"><div class="subt" style="margin-left:2px">Info & Bantuan</div></div>';
  /* 🟩 REQ-OWNER (2026-12-03 v4.2): kartu CHANNEL TELEGRAM (v4.1) DIHAPUS atas
     permintaan owner — tidak sesuai foto. Tab Info kembali persis seperti
     sebelum v4.1: Informasi Terbaru + Aplikasi + Butuh Bantuan? (CS). */
  /* 🟩 REQ-OWNER (2026-12-03 v2): INFORMASI — hanya SATU info terbaru
     (info baru otomatis menggantikan info lama). Kartu "Produk Gangguan"
     DIHAPUS — semua produk normal & bisa dibeli. */
  h+='<div id="infoFeed" class="card"><div style="display:flex;align-items:center;gap:8px;padding:4px 0"><span class="spin"></span><span class="mut">Memuat informasi...</span></div></div>';
  /* 🟩 PWA DIHAPUS TOTAL (2027-01-01, REQ-OWNER: "hapus PWA karena sudah
     punya apk"): kartu install + seluruh logika PWA dihapus dari halaman —
     tab Info: Informasi Terbaru + Butuh Bantuan? (CS) saja. */
  /* 🟩 REQ-OWNER (2026-12-03 v3.7): kartu "Cara Order" (4 langkah),
     "Metode Pembayaran" dan "Ketentuan" DIHAPUS dari tab Info atas permintaan
     owner — tab Info kini: Informasi Terbaru + Aplikasi + Butuh Bantuan? (CS). */
  /* 🟩 REQ-OWNER (2026-12-03 v2): tombol LIVE CHAT CS langsung dari web
     (chat masuk ke bot admin & dibalas dari bot — tampil di sini real-time). */
  /* 🟩 REQ-OWNER (2026-12-10): kartu SALURAN WHATSAPP — link saluran WA resmi
     TokoPulsa ditambahkan DI BAWAH tombol "Hubungi CS via WhatsApp" (kartu
     Butuh Bantuan?, tab Info). Gaya outline hijau WA agar jelas urutan:
     Live Chat (utama) → CS WA → Saluran WA (ikuti). Ganti link: cari
     whatsapp.com/channel/ di src/webkuota.js. */
  /* 🟩 REQ-OWNER (2026-12-10 v2): chat WA CS TIDAK KOSONG — sapaan otomatis
     "halo admin cs tokopulsa 👋 / saya ingin bertanya, apakah admin sedang
     online?" + stempel hari/tanggal/waktu WIB. Link dibangun SAAT DITEKAN
     lewat csWaLink() (lihat global di atas) agar jam selalu segar. */
  h+='<div class="card"><h2>Butuh Bantuan?</h2><p class="mut">Ada kendala order, pembayaran, atau garansi? CS online setiap hari — chat langsung dari web atau lewat WhatsApp.</p><button class="btn" onclick="openCsChat()">💬 Live Chat CS (Web)</button><a class="btn ghost" style="background:linear-gradient(95deg,#25d366,#0e9d58);color:#fff;border:none;box-shadow:0 5px 14px rgba(18,140,75,.30);text-decoration:none" href="https://wa.me/6285888801241" onclick="this.href=csWaLink()" target="_blank" rel="noopener">💬 Hubungi CS via WhatsApp</a><a class="btn" style="background:#e9fbf2;color:#0e9d58;border:1.5px solid #25d366;box-shadow:none;margin-top:10px;text-decoration:none" href="https://whatsapp.com/channel/0029Vb9E5xuElagoMgEjRo02" target="_blank" rel="noopener">📢 Ikuti Saluran TokoPulsa di WhatsApp</a></div>';
  $('main').innerHTML=h;
  loadInfoFeed();
  window.scrollTo(0,0);
}
/* ---------- 🟩 REQ-OWNER (2026-12-04 v10): TAB CHANNEL INFO ----------
   Salinan setia halaman channel Telegram (persis foto): header biru
   "TOKO PULSA – Telegram", bar channel + tombol JOIN, feed hijau doodle
   Telegram, gelembung pesan (nama channel biru + views + jam).
   TERHUBUNG LIVE ke https://t.me/TokoPulsaa lewat GET /api/tginfo —
   server mengambil preview t.me/s/TokoPulsaa lalu mem-parse pesannya.
   Bila Telegram tak terjangkau & belum ada cache → pesan tersimpan
   (fallback) ditampilkan agar tab tetap terisi seperti foto. */
/*__TG_CLIENT_V10__*/
var TG_LINK='https://t.me/TokoPulsaa',TG_NAME='TOKO PULSA';
var tgCache=null,tgPoll=null,tgSig='';
function tgAvatar(){var d=tgCache&&tgCache.channel&&tgCache.channel.avatar;return d?'<img src="'+esc(d)+'" alt="" loading="lazy">':'T'}
function tgChrome(){
  var d=(tgCache&&tgCache.channel)||{},nm=esc(d.name||TG_NAME),subs=esc(d.subscribers_text||'Telegram Channel');
  return '<div class="tghead">'+
    '<button class="tgh-btn" onclick="goTab(0)" aria-label="Kembali"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 12H5.5"/><path d="M11.5 18l-6-6 6-6"/></svg></button>'+
    '<div class="tgh-title">'+nm+' \\u2013 Telegram</div>'+
    '<button class="tgh-btn" onclick="goTab(0)" aria-label="Beranda"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.6 12 3l9 7.6"/><path d="M5.2 9.8V21h13.6V9.8"/><path d="M9.6 21v-6.2h4.8V21"/></svg></button>'+
    '</div><div class="tgbar">'+
    '<div class="tgav">'+tgAvatar()+'</div>'+
    '<div class="tgmeta"><b>'+nm+'</b><span>'+subs+'</span></div>'+
    '<button class="tgrefresh" id="tgRefreshBtn" onclick="tgManualRefresh()" aria-label="Muat pesan terbaru"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg></button>'+
    '<button class="tgjoin" onclick="openTgChannel()"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M9.04 15.51l-.38 5.34c.54 0 .78-.23 1.06-.51l2.55-2.44 5.29 3.87c.97.53 1.66.26 1.92-.9L23.9 4.6c.31-1.44-.52-2-1.47-1.65L2.7 10.3c-1.4.54-1.38 1.33-.24 1.68l4.94 1.54L19.5 6.2c.54-.36 1.03-.16.63.2z"/></svg>JOIN</button>'+
    '<button class="tgsearch" onclick="openTgChannel()" aria-label="Cari"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.4"/><path d="M15.4 15.4 21 21"/></svg></button>'+
    '</div>';
}
function renderChannel(){
  var m=$('main');
  m.innerHTML='<div class="tgwrap">'+tgChrome()+'<div class="tgfeed" id="tgFeed"><div class="tgload"><span class="spin"></span> Memuat channel...</div></div></div>';
  loadTgFeed(false);
  tgStartPoll();
  window.scrollTo(0,0);
}
/* 🟩 v9.57: AGAR PULL TERBARU — 3 perbaikan:
   1) Buka tab = LANGSUNG di pesan TERBARU (bawah), seperti Telegram asli —
      dulu dibuka di atas (pesan lama), pesan baru ada di bawah & tak terlihat.
   2) Pesan terakhir tidak lagi ketutup nav bawah (padding feed dinaikkan).
   3) Tombol 🔄 di bar channel + auto-update tiap 60 detik selama tab
      terbuka & layar menyala — pesan baru masuk sendiri tanpa reload. */
function tgNearBottom(){return (window.scrollY+window.innerHeight)>=document.body.scrollHeight-320}
function tgStickBottom(force){
  var go=function(){window.scrollTo(0,document.body.scrollHeight)};
  if(force){go();setTimeout(go,300);setTimeout(function(){if(tgNearBottom())go()},850)}
  else if(tgNearBottom()){go()}
}
function tgManualRefresh(){
  var b=$('tgRefreshBtn');
  if(b){b.classList.add('spin');b.style.pointerEvents='none'}
  loadTgFeed(true);
}
function tgStartPoll(){
  if(tgPoll)return;
  tgPoll=setInterval(function(){
    if(curTab!==4||document.visibilityState!=='visible')return;
    api('tginfo','GET',null,function(j){
      if(!j||!j.ok||!j.channel)return;
      var sig=(j.messages&&j.messages.length?j.messages[j.messages.length-1].datetime+'#'+j.messages.length:'0#0')+'|'+(j.channel.subscribers_text||'');
      if(sig===tgSig)return; /* tidak ada yang berubah → jangan render ulang */
      tgSig=sig;tgCache=j;
      try{localStorage.setItem('wk_tgcache',JSON.stringify({t:Date.now(),d:j}))}catch(e){}
      var e=$('tgFeed');if(!e)return;
      tgUpdateBar();renderTgFeed(j);
      if(tgNearBottom())tgStickBottom(false);
    });
  },60000);
}
function loadTgFeed(force){
  /* 🟩 v9.52: render cache instan TANPA berhenti — fetch LIVE selalu jalan di
     belakang supaya jumlah subscriber/nama/avatar selalu ikut data Telegram
     terbaru tiap kali tab dibuka (dulu: begitu ada cache sesi, fetch tidak
     pernah dipanggil lagi → angka subscriber beku sampai reload halaman). */
  if(!force&&tgCache){var e0=$('tgFeed');if(e0)renderTgFeed(tgCache)}
  api('tginfo','GET',null,function(j){
    if(j&&j.ok&&j.channel){tgCache=j;tgSig=(j.messages&&j.messages.length?j.messages[j.messages.length-1].datetime+'#'+j.messages.length:'0#0')+'|'+(j.channel.subscribers_text||'');try{localStorage.setItem('wk_tgcache',JSON.stringify({t:Date.now(),d:j}))}catch(e){}}
    else if(!tgCache){try{var c=JSON.parse(localStorage.getItem('wk_tgcache')||'null');if(c&&c.d&&c.d.ok&&Date.now()-c.t<21600000)tgCache=c.d}catch(e){}}
    var e=$('tgFeed');if(!e)return;
    tgUpdateBar();
    renderTgFeed((j&&j.ok)?j:tgCache);
    var rb=$('tgRefreshBtn');if(rb){rb.classList.remove('spin');rb.style.pointerEvents=''}
    /* 🟩 v9.57: begitu data siap, langsung tampilkan pesan TERBARU (bawah) */
    tgStickBottom(true);
  });
}
/* Perbarui header & bar channel saat data LIVE baru datang (nama, jumlah
   subscriber, avatar, judul "NAMA – Telegram"). */
function tgUpdateBar(){
  var d=(tgCache&&tgCache.channel)||{},nm=esc(d.name||TG_NAME);
  var mt=document.querySelector('.tgmeta');
  if(mt)mt.innerHTML='<b>'+nm+'</b><span>'+esc(d.subscribers_text||'Telegram Channel')+'</span>';
  var tt=document.querySelector('.tgh-title');if(tt)tt.innerHTML=nm+' \\u2013 Telegram';
  var av=document.querySelector('.tgav');if(av)av.innerHTML=tgAvatar();
}
function renderTgFeed(j){
  var el=$('tgFeed');if(!el)return;
  var d=(j&&j.ok)?j:null,fb=false,msgs;
  if(d&&d.messages&&d.messages.length){msgs=d.messages}
  else{msgs=tgFallback();fb=true}
  var nm=(d&&d.channel&&d.channel.name)||TG_NAME;
  var av=tgAvatar(),day='',h='';
  if(fb)h+='<div class="tgday sys"><span>Menampilkan pesan tersimpan \\u2014 buka Telegram untuk pesan terbaru</span></div>';
  else if(d&&d.stale)h+='<div class="tgday sys"><span>Info tersimpan sementara \\u2014 channel sedang tak terjangkau</span></div>';
  for(var i=0;i<msgs.length;i++){
    var m=msgs[i],dt=new Date(m.datetime||'');
    var lb=tgDayLabel(dt);
    if(lb&&lb!==day){day=lb;h+='<div class="tgday"><span>'+esc(lb)+'</span></div>'}
    h+='<div class="tgrow"><div class="tgmsgav">'+av+'</div><div class="tgbub">'+
       '<div class="tgbname">'+esc(nm)+'</div>';
    if(m.photos&&m.photos.length){for(var p=0;p<m.photos.length;p++)h+='<img class="tgbimg" src="'+esc(m.photos[p])+'" alt="" loading="lazy">'}
    if(m.html)h+='<div class="tgbtext">'+m.html+'</div>';
    h+='<div class="tgbmeta">'+(m.views?'<span>'+esc(String(m.views))+'</span>':'')+tgEyeIc()+(dt&&!isNaN(dt)?'<span>'+tgFmtTime(dt)+'</span>':'')+'</div>'+
       '</div></div>';
  }
  el.innerHTML=h;
}
/* Pesan tersimpan (fallback) — dipakai HANYA bila /api/tginfo gagal dan
   belum ada cache, agar tab tetap tampil seperti foto. Teks = contoh
   pengumuman layanan khas toko; begitu Telegram terjangkau, isi channel
   ASLI otomatis menggantikannya. */
function tgFallback(){
  var now=Date.now();
  function mk(hAgo,txt,views){var d=new Date(now-hAgo*3600000);return{datetime:d.toISOString(),views:String(views),photos:[],html:esc(txt).replace(/\\n/g,'<br>')}}
  return [
    mk(4,'\\ud83d\\udce1 Transaksi silakan dilanjut kembali \\ud83d\\udd25\\n\\nTerimakasih dan mohon maaf atas ketidaknyamanan yang terjadi \\ud83d\\ude4f',291),
    mk(28,'\\u2705 Layanan Telah Kembali Normal\\n\\nKami informasikan bahwa gangguan koneksi Data Center telah berhasil ditangani \\ud83c\\udf89\\nSaat ini aplikasi dan website sudah kembali normal dan dapat digunakan seperti biasa.\\n\\nMohon maaf atas ketidaknyamanan yang terjadi dan terima kasih atas kesabaran serta pengertiannya \\ud83d\\ude4f\\n\\nSelamat bertransaksi kembali! \\ud83d\\udc99',227),
    mk(52,'Selamat datang di channel resmi '+TG_NAME+' \\ud83d\\udc99\\n\\nSemua info gangguan, promo, dan pengumuman penting akan selalu diumumkan di channel ini \\u2014 nyalakan notifikasi agar tidak ketinggalan info! \\ud83d\\udd14',198)
  ];
}
function tgDayLabel(dt){
  if(!dt||isNaN(dt))return '';
  var M=['January','February','March','April','May','June','July','August','September','October','November','December'];
  var s=M[dt.getMonth()]+' '+dt.getDate();
  if(dt.getFullYear()!==new Date().getFullYear())s+=' '+dt.getFullYear();
  return s;
}
function tgFmtTime(dt){
  var h=dt.getHours(),m=dt.getMinutes();
  return (h<10?'0':'')+h+':'+(m<10?'0':'')+m;
}
function tgEyeIc(){return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 12S5.8 5.8 12 5.8 21.8 12 21.8 12 18.2 18.2 12 18.2 2.2 12 2.2 12Z"/><circle cx="12" cy="12" r="3.1"/></svg>'}
function openTgChannel(){try{window.open(TG_LINK,'_blank','noopener')}catch(e){}}
/*__TG_CLIENT_V10_END__*/
/* ---------- LIVE CHAT CS (WEB) ----------
   🟩 REQ-OWNER (2026-12-03 v2): chat CS langsung dari web. Pesan user
      -> bot admin dapat notip -> admin balas dari bot -> tampil di sini
      (di-poll tiap 4 detik selama chat terbuka; titik merah di tombol
      melayang bila ada balasan baru saat chat tertutup). */
var csTimer=null,csLastId=0;
var csLastSeen=parseInt(localStorage.getItem('wk_cs_last')||'0',10)||0;
function csStartPoll(){csStopPoll();csTimer=setInterval(function(){csLoad(true)},4000)}
function csStopPoll(){if(csTimer){clearInterval(csTimer);csTimer=null}}
/* id pesan CS terakhir yang SUDAH dilihat user (dipakai titik merah notip) */
function csApplySeen(msgs){var lastCs=0;var ms=msgs||[];for(var i=0;i<ms.length;i++){if(ms[i].sender==='cs'&&ms[i].id>lastCs)lastCs=ms[i].id}
  if(lastCs>csLastSeen){csLastSeen=lastCs;try{localStorage.setItem('wk_cs_last',String(lastCs))}catch(e){}}}
/* 🟩 REQ-OWNER (2026-12-10): poll latar csStartBg/csStopBg DIHAPUS — hanya
   melayani titik merah tombol melayang yang kini dihapus total. */
function csFmtTgl(s){try{var d=new Date(String(s).replace(' ','T')+(String(s).indexOf('Z')<0?'Z':''));if(isNaN(d))return '';return d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}catch(e){return ''}}
function csDayLabel(s){try{var d=new Date(String(s).replace(' ','T')+(String(s).indexOf('Z')<0?'Z':''));if(isNaN(d))return '';
  var t=new Date(),y=new Date(t.getTime()-864e5);
  var same=function(a,b){return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate()};
  if(same(d,t))return 'Hari Ini';if(same(d,y))return 'Kemarin';
  return d.toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'})}catch(e){return ''}}
function csRender(msgs){
  /* 🟩 REQ-OWNER (2026-12-03 v4.0): gelembung gaya TELEGRAM — CS kiri (putih),
     Kamu kanan (teal) + jam di dalam gelembung + tanda terbaca ✓✓, pemisah
     tanggal Hari Ini/Kemarin di tengah, tanpa prefix "CS •"/"Kamu •". */
  var box=$('csBox');if(!box)return;
  var h='',day='';
  if(!msgs||!msgs.length){h='<div class="csday"><span>Belum ada pesan — tulis pesan kamu di bawah, CS balas secepatnya.</span></div>'}
  else{msgs.forEach(function(m){
    var lb=csDayLabel(m.created_at);
    if(lb&&lb!==day){day=lb;h+='<div class="csday"><span>'+esc(lb)+'</span></div>'}
    var me=m.sender!=='cs';
    h+='<div class="tmsg '+(me?'u':'c')+'">'+esc(m.text).replace(/\\n/g,'<br>')+'<div class="tmt">'+esc(csFmtTgl(m.created_at))+(me?' <span class="ttick">✓✓</span>':'')+'</div></div>';
  })}
  box.innerHTML=h;box.scrollTop=box.scrollHeight;
}
function csLoad(silent){
  api('cs','GET',null,function(j){
    if(!j.ok)return;
    csRender(j.messages||[]);
    if(j.messages&&j.messages.length)csLastId=j.messages[j.messages.length-1].id;
    csApplySeen(j.messages);
  });
}
function csEnsureChat(){
  /* 🟩 REQ-OWNER (2026-12-03 v4.0): overlay chat CS gaya TELEGRAM — layar PENUH,
     dibuat sekali lalu dipakai terus. Pull layar: tarik ke BAWAH untuk menutup
     (dari header, atau dari isi chat saat posisi paling atas). */
  if($('csChat'))return;
  var c=document.createElement('div');c.id='csChat';c.className='cschat';
  c.innerHTML='<div class="cshead" id="csHead"><div class="grab"></div>'+
    '<button class="csback" onclick="csCloseChat()" aria-label="Kembali">'+ic('chevL',18)+'</button>'+
    '<div class="csav">CS</div>'+
    '<div class="cshn"><b>Customer Service</b><div class="cstt"><i></i>online</div></div></div>'+
    '<div class="csbody" id="csBox"><div class="center"><span class="spin"></span> <span class="mut">Memuat chat...</span></div></div>'+
    '<div class="csinpbar"><input id="csInput" placeholder="Tulis pesan..." maxlength="700" onkeydown="if(event.key===\\'Enter\\')csSend()"><button class="cssend" onclick="csSend()" aria-label="Kirim">'+ic('send',20)+'</button></div>';
  document.body.appendChild(c);
  var startY=0,dy=0,active=false;
  c.addEventListener('touchstart',function(e){
    var body=$('csBox');
    if(e.target.closest('.csbody')&&body&&body.scrollTop>0)return;
    startY=e.touches[0].clientY;active=true;dy=0;c.style.transition='none';
  },{passive:true});
  c.addEventListener('touchmove',function(e){
    if(!active)return;
    dy=Math.max(0,e.touches[0].clientY-startY);
    if(dy>0){if(e.cancelable)e.preventDefault();c.style.transform='translate(-50%,'+dy+'px)'}
  },{passive:false});
  c.addEventListener('touchend',function(){
    if(!active)return;active=false;c.style.transition='';
    if(dy>110)csCloseChat();else c.style.transform='';
    dy=0;
  });
}
function openCsChat(){
  if(!user){toast('Masuk dulu untuk chat CS');return}
  csEnsureChat();
  stopPoll(); /* hentikan poll pesanan selama chat CS terbuka */
  var c=$('csChat');c.classList.add('open');c.style.transform='';
  document.body.style.overflow='hidden';
  csLoad(false);
  csStartPoll();
  setTimeout(function(){var i=$('csInput');if(i)i.focus()},350);
}
function csCloseChat(){
  var c=$('csChat');if(!c)return;
  c.classList.remove('open');c.style.transform='';
  document.body.style.overflow='';
  csStopPoll();
}
function csSend(){
  var el=$('csInput');if(!el)return;
  var t=el.value.trim();if(!t)return toast('Tulis pesannya dulu');
  el.value='';
  api('cs','POST',{text:t},function(j){
    if(!j.ok)return toast(j.error||'Gagal mengirim pesan');
    csLoad(true);
  });
}
/* ---------- AKUN ---------- */
function renderAkun(){
  updGreet();
  /* 🟩 REQ-OWNER (2026-12-10): tombol CS melayang DIHAPUS TOTAL (sebelumnya
     v3.5 hanya tampil di layar Akun) — CS cukup lewat tombol di tab Info. */
  var init=((user.name||user.phone||'U').trim().charAt(0)||'U').toUpperCase();
  var h='<div class="subh"><div class="subt" style="margin-left:2px">Akun</div></div>';
  /* 🟩 REQ-OWNER (2026-12-03 v4.5): banner profil KOTAK berisi desain gradasi
     teal (tidak polos lagi) — avatar di tengah banner dgn ring putih, nama &
     nomor putih. Baris saldo tetap kartu tersendiri di bawah banner. */
  /* 🟩 REQ-OWNER (2026-12-04 v5): banner profil = GAMBAR TRANSPARAN
     (wordmark TOKOPULSA, PNG alpha — bukan polos lagi) di atas gradasi teal,
     avatar di tengah dgn ring putih, nama & nomor putih, plus pill jam &
     tanggal live (hari • tanggal bulan tahun • jam WIB). */
  h+='<div class="profbanner"><img class="pblogo" src="'+PBB+'" alt="TOKOPULSA"><div class="avatar">'+esc(init)+'</div><h2 class="mt8">'+esc(user.name||'Pengguna Web')+'</h2><button class="nouser" onclick="copyNoUser()" aria-label="Ketuk untuk salin nomor user">No user: <b>'+esc(user.phone)+'</b>'+ic('copy',13)+'</button><p class="mut">Tgl Daftar: '+fmtTglDaftar(user.created_at)+'</p><div class="pbclock" id="profClock">—</div></div>';
  h+='<div class="card"><div class="saldo-row"><div style="text-align:left;flex:1;min-width:0"><div class="s-lab">SALDO WEB</div><div class="s-amt" id="saldoAkun">'+saldoText(user.saldo)+'</div></div><button class="s-eye" onclick="toggleSaldoEye()" aria-label="Sembunyikan saldo">'+eyeIcon()+'</button><button class="btn small" onclick="openTopup()">'+ic('plus',16)+' Top Up</button></div></div>';
  h+='<div class="card" style="padding:4px 15px"><div class="mrow" onclick="goTab(1)">'+ic('receipt',24)+'<span>Riwayat Transaksi</span><span class="c">'+ic('chevR',16)+'</span></div><div class="mrow" onclick="openTopup()">'+ic('wallet',20)+'<span>Top Up Saldo (QRIS)</span><span class="c">'+ic('chevR',16)+'</span></div></div>';
  h+='<div class="card"><button class="btn ghost" onclick="doLogout()">'+ic('logout',18)+' Keluar</button></div>';
  $('main').innerHTML=h;
  tickClock();
  window.scrollTo(0,0);
}
function doLogout(){
  api('auth/logout','POST',null,function(){});
  localStorage.removeItem('wk_token');token='';user=null;stopPoll();csStopPoll();
  renderAuth();toast('Sampai jumpa!',true);
}
/* ---------- 🟩 PWA DIHAPUS (2027-01-01, REQ-OWNER: sudah punya APK) ---------- */
/* 1) Tidak ada lagi registrasi SW — malah dibersihkan: SW lama (web terpasang
      di homescreen / WebView APK) di-UNREGISTER + cache shell lama dihapus
      supaya semua perangkat langsung ambil tampilan segar dari server. */
try{if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){try{r.unregister()}catch(eR){}})}) .catch(function(eR){})}}catch(eSW){}
try{if(window.caches&&caches.keys){caches.keys().then(function(ks){ks.forEach(function(k){try{caches.delete(k)}catch(eC){}})}) .catch(function(eC){})}}catch(eCS){}
/* 2) Transisi halus ala aplikasi saat isi layar utama berganti (ganti tab,
      buka kategori, render beranda) — fade+slide 180ms, tidak mengganggu. */
try{var __mainEl=document.getElementById('main');if(__mainEl&&__mainEl.animate){new MutationObserver(function(){try{__mainEl.animate([{opacity:.35,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:180,easing:'ease-out'})}catch(eAnim){}}).observe(__mainEl,{childList:true})}}catch(eMO){}
/* ---------- BOOT ---------- */
/* 🟩 SESI TAHAN OFFLINE (v9.99b) — REQ-OWNER: "di aplikasi & di web ketika
   internet mati tiba2 keluar sendiri sesi nya perbaiki". Penyebab lama: boot
   & appRefresh menganggap respons 'Koneksi bermasalah' (fetch gagal krn
   internet mati) = token tidak valid → sesi DIHAPUS. Kini hanya 401 SUNGGAHAN
   dari server yang menghapus sesi; internet mati → sesi DIPERTAHANKAN,
   layar "Menyambungkan…" ditampilkan, boot diulang otomatis tiap 4 detik
   + LANGSUNG saat koneksi 'online' kembali (auto-reconnect). */
function boot(){
  api('config','GET',null,function(j){
    cfg=(j&&j.ok)?j:null;
    if(cfg)updGreet();
    /* 🟩 WEB-TERBUKA (2026-12-25, REQ-OWNER: "di web sekarang tidak harus
       install aplikasi — bisa juga via web") — rev.11 DICABUT: browser
       auto-login via /api/me bila ada sesi aktif; tanpa sesi menampilkan
       gerbang Masuk/Daftar UTUH — belanja langsung via web, tanpa install. */
    if(token){
      api('me','GET',null,function(m){
        if(m&&m.ok){__bootMsg=false;user=m.user;afterLogin()}
        else if(m&&m.__net){ /* 🟩 v9.99b: internet mati — sesi DIPERTAHANKAN */
          try{var __mm=$('main');if(__mm)__mm.innerHTML='<div class="card" style="text-align:center;padding:30px 16px"><span class="spin"></span><p class="mut" style="margin-top:10px">Menyambungkan ke server…<br>cek internet Anda — sesi tetap aman.</p></div>'}catch(eBoot){}
          __bootRetry();
        }
        else{token='';localStorage.removeItem('wk_token');renderAuth()}
      });
    } else renderAuth();
  });
}
var __bootT=null,__bootMsg=false;
function __bootRetry(){
  if(!token||user)return;
  if(!__bootMsg){__bootMsg=true;toast('Internet belum tersambung — sesi tetap aman')}
  if(__bootT)return;
  __bootT=setTimeout(function(){__bootT=null;if(token&&!user)boot()},4000);
}
/* 🟩 v9.99b: auto-reconnect — koneksi kembali → langsung lanjutkan boot (masih
   di layar sambung) atau segarkan data senyap (sudah login). */
window.addEventListener('online',function(){
  if(!token)return;
  if(user)appRefresh(true);
  else if(__bootT){clearTimeout(__bootT);__bootT=null;boot()}
});
/* 🟩 APK-SHELL: baca deep-link dari APK SEBELUM boot — param disimpan di
   sessionStorage dan dieksekusi saat dashboard siap (afterLogin). */
__apkReadParam();
boot();

/* 🟩 REFRESH MODE APLIKASI (2026-12-11): gestur TARIK-TURUN (pull-to-refresh
   versi aplikasi) — aktif hanya saat halaman berada di posisi paling atas &
   tidak ada sheet terbuka. Geser ≥56px lalu lepas = refresh data. Indikator
   gelembung #ptr mengikuti jari (efek karet 0.45x). Di desktop & PWA
   standalone tersedia tombol ⟳ di header. Plus: saat pengguna kembali ke
   aplikasi (pindah aplikasi / layar mati), data di-segarkan SENYAP (batas
   30 detik) supaya saldo & status transaksi selalu segar — spt aplikasi bank. */
(function(){
  var sy=0,dy=0,act=false;
  var ptr=$('ptr');
  document.addEventListener('touchstart',function(e){
    if(!user||__rfBusy)return;
    if(window.scrollY>0)return;
    if($('modal').classList.contains('open'))return;
    if(e.touches.length!==1)return;
    sy=e.touches[0].clientY;dy=0;act=true;
  },{passive:true});
  document.addEventListener('touchmove',function(e){
    if(!act)return;
    if(window.scrollY>0){act=false;dy=0;hidePtr();return}
    var d=e.touches[0].clientY-sy;
    if(d<=0){dy=0;hidePtr();return}
    dy=Math.min(d*0.45,84);
    if(ptr){ptr.classList.add('on');ptr.style.opacity=String(Math.min(dy/56,1));ptr.style.transform='translateY('+Math.max(dy-24,0)+'px)'}
  },{passive:true});
  document.addEventListener('touchend',function(){
    if(!act)return;act=false;
    var trig=dy>=56;
    hidePtr();dy=0;
    if(trig)appRefresh(false);
  });
  var __lastVis=0;
  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='visible'&&user&&!__rfBusy&&Date.now()-__lastVis>30000){__lastVis=Date.now();appRefresh(true)}
  });
})();
</script>
</body>
</html>`;
        return __page;
    }


    // ======================================================
    // MODE PANEL / VPS — server HTTP berdiri sendiri
    // ======================================================
    function startPanelServer() {
        const httpMod = require('http');
        const server = httpMod.createServer(async (req, res) => {
            try {
                const host = req.headers.host || ('localhost:' + WK_PORT);
                const url = new URL(req.url, 'http://' + host);
                const chunks = [];
                for await (const chunk of req) chunks.push(chunk);
                const body = Buffer.concat(chunks);
                const headers = Object.assign({}, req.headers);
                delete headers['content-length']; delete headers['transfer-encoding']; delete headers['host']; delete headers['connection'];
                const init = { method: req.method, headers };
                if (req.method !== 'GET' && req.method !== 'HEAD' && body.length) init.body = body;
                const request = new Request(url.toString(), init);
                const resp = await handleWebKuotaRequest(request, url);
                const buf = Buffer.from(await resp.arrayBuffer());
                const outHeaders = {};
                resp.headers.forEach((v, k) => { if (k !== 'content-length') outHeaders[k] = v; });
                res.writeHead(resp.status, outHeaders);
                res.end(buf);
            } catch (e) {
                console.error(__WK_TAG, 'panel server error:', (e && e.message) || e);
                try { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'Kesalahan server' })); } catch (e2) {}
            }
        });
        server.listen(WK_PORT, () => {
            console.log('🌐 [' + __WK_TAG + '] Halaman web aktif: http://<ip-server>:' + WK_PORT + '/  (login pakai No. HP + password, TANPA Telegram)');
        });
        server.on('error', (e) => {
            console.error(__WK_TAG, 'Gagal membuka port ' + WK_PORT + ':', (e && e.message) || e, '— set env WEBKUOTA_PORT untuk port lain.');
        });
        // tick per menit (parity cron Workers)
        try { const t = setInterval(() => { tickWebKuota(); }, 60 * 1000); if (t && t.unref) t.unref(); } catch (e) {}
    }

    // ======================================================
    // PENYAMBUNGAN MODE
    // ======================================================
    globalThis.__WEBKUOTA_FETCH = handleWebKuotaRequest;
    globalThis.__CF_TICK_WEBKUOTA = tickWebKuota;

    // 🟩 REVISI 1.2: hook perintah admin Telegram /namatoko (didaftarkan di
    //   bot-ppob.js SEBELUM modul ppob dimuat, pola sama dgn /start & /menu).
    //   Menulis key 'nama_store' ke bot_settings → nama toko di HALAMAN WEB &
    //   /api/config ikut berubah TANPA deploy ulang. Fallback: seting.json.
    globalThis.__webkuotaSetStoreName = async function (ctx) {
        try {
            await ensureInit();
            const raw = String((ctx.message && ctx.message.text) || '');
            const m = raw.match(/^\/namatoko(?:@\S+)?\s+([\s\S]+)$/);
            if (!m) {
                const cur = (await getWebConfig(true)).store;
                return ctx.reply('📌 Ganti nama toko web.\n\nFormat:\n/namatoko <nama baru>\n\nContoh:\n/namatoko TOKOPULSA X ORDERKUOTA\n\nNama saat ini: ' + cur);
            }
            const newName = m[1].trim().replace(/\s+/g, ' ').slice(0, 40);
            if (!newName) return ctx.reply('❌ Nama toko tidak boleh kosong.');
            await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES ('nama_store', ?, datetime('now'))`, [newName]);
            const shown = (await getWebConfig(true)).store;
            try { await ctx.reply('✅ Nama toko web diganti menjadi:\n\n' + shown + '\n\nBuka halaman web di browser lalu refresh untuk melihat nama baru.'); } catch (e2) {}
            try { await notifyAdmin('🏷️ Nama toko web diganti oleh admin ' + (ctx.from && ctx.from.id) + ' menjadi: ' + shown); } catch (e3) {}
            console.log('🏷️ [' + __WK_TAG + '] Nama toko diganti via /namatoko →', shown);
        } catch (e) {
            console.error(__WK_TAG, '/namatoko error:', (e && e.message) || e);
            try { await ctx.reply('❌ Gagal ganti nama toko: ' + ((e && e.message) || 'kesalahan server')); } catch (e2) {}
        }
    };

    // Reset cache config webkuota (dipanggil modul eksternal bila perlu).
    globalThis.__webkuotaResetCfg = function () {
        __cfgCache = { at: 0, data: null };
    };

    // ======================================================
    // 🟩 REQ-OWNER (2026-12-06 v9.70): LUPA KATA SANDI — KIRIM ULANG DARI BOT
    //   Dipanggil router modules/ppob.js saat admin menekan tombol
    //   "📤 Kirim Ulang Kata Sandi" di notip permintaan (adm:lupapass_send_<id>).
    //   Logika hidup DI SINI (bukan di ppob.js) supaya hash PBKDF2 selalu
    //   IDENTIK dengan web (hashPassword closure webkuota).
    //   Langkah:
    //     1) Baca permintaan (web_lupapass) — idempotent: sudah SENT = return
    //        {sudah:true} tanpa aksi ulang (tombol dobel aman).
    //     2) Kata sandi = password_plain user (v9.69). Bila KOSONG (user lama
    //        pre-v9.69): buat kata sandi BARU 8 digit angka otomatis → update
    //        password_hash + salt + password_plain (login lama otomatis ganti).
    //     3) Tandai permintaan SENT + simpan password_sent → polling GET
    //        api/auth/forgot/status?phone= di halaman web user langsung
    //        menampilkan "Kata sandi anda adalah ... Silakan login kembali."
    //   Return: { ok, phone, name, password, baru, sudah }
    // ======================================================
    globalThis.__WEBKUOTA_LUPAPASS_KIRIM = async function (reqId) {
        await ensureInit();
        const rowLp = await dbGet(`SELECT * FROM web_lupapass WHERE id = ?`, [parseInt(reqId, 10) || 0]);
        if (!rowLp) return { ok: false, error: 'Permintaan tidak ditemukan' };
        if (rowLp.status === 'SENT') return { ok: true, sudah: true, phone: rowLp.phone, password: rowLp.password_sent };
        const uLp2 = await dbGet(`SELECT * FROM web_users WHERE id = ?`, [rowLp.user_id]);
        if (!uLp2) return { ok: false, error: 'User web tidak ditemukan (sudah dihapus?)' };
        let passLp = String(uLp2.password_plain || '');
        let baruLp = false;
        if (!passLp) {
            // User lama (terdaftar sebelum v9.69) — kata sandi tidak tercatat:
            // buat kata sandi BARU 8 digit angka (mudah diketik di HP).
            baruLp = true;
            try { passLp = String(parseInt(randomHex(4), 16) % 100000000).padStart(8, '0'); }
            catch (eRnd) { passLp = String(10000000 + (Date.now() % 89999999)); }
            const hsLp = await hashPassword(passLp);
            await dbRun(`UPDATE web_users SET password_hash = ?, salt = ?, password_plain = ? WHERE id = ?`, [hsLp.hash, hsLp.salt, passLp, uLp2.id]);
        }
        await dbRun(`UPDATE web_lupapass SET status = 'SENT', password_sent = ?, sent_at = ? WHERE id = ?`, [passLp, Date.now(), rowLp.id]);
        return { ok: true, phone: uLp2.phone, name: uLp2.name || '', password: passLp, baru: baruLp };
    };

    if (globalThis.__CF_WORKERS) {
        console.log('🌐 [' + __WK_TAG + '] Mode Workers: halaman web tersedia di https://<worker-kamu>/ (root, login tanpa Telegram).');
    } else {
        startPanelServer();
    }

    // ⚙️ Hook pengujian (tidak dipakai produksi)
    globalThis.__WEBKUOTA_TEST = {
        impl: __impl,
        _internals: {
            ensureInit, dbRun, dbGet, dbAll,
            createPurchaseOrder, createTopupOrder, advanceOrder, finalizePurchase,
            getCatalog, getWebConfig, hitungHargaWeb, validateDestination, parseOkeResponse,
            handleWebKuotaRequest, tickWebKuota, normalizePhone, hashPassword, verifyPassword,
            createSession, getUserByToken, getOrderId, mirrorToBotTransactions, creditSaldo,
            payGateway, notifyAdmin, formatRupiah,
            // 🟩 REQ-OWNER v10: helper channel (utk pengujian parse t.me)
            parseTmePage, sanitizeTgHtml, fetchTgChannel,
        },
    };

    return { handleRequest: handleWebKuotaRequest, tick: tickWebKuota };
};
