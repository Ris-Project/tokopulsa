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

    // 🟩 REQ-OWNER (2026-12-11): fitur DOWNLOAD APK DIHAPUS dari web & bot —
    //   diganti tombol "Install aplikasi tokopulsa" (PWA add-to-homescreen) di tab Info.
    //   (modules/apkfile.js tetap ada di repo sbg kode mati agar registry
    //   modul bot-ppob.js tidak rusak — tidak lagi dirujuk UI mana pun.)

    // 🟩 TEMA-WEB v1: 30 TEMA TAMPILAN HALAMAN WEB (10 polosan + 10 anime
    //   transparan + 10 cewek cantik transparan) — diatur 100% lewat BOT
    //   (perintah /temaweb + tombol "🎨 Tema Web Toko" di Panel Admin PPOB).
    //   Tema aktif disimpan di bot_settings (key 'webkuota_tema'); CSS tema
    //   disuntikkan buildPageHtml(). Panel Telegram didaftarkan modul ini
    //   otomatis (globalThis.__webkuotaTemaPanel).
    const TEMAWEB = require('./modules/temaweb')({ bot, adminIds, dbGet, dbRun, escapeHtml: escapeHtmlLocal });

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
            // 🟩 TEMA-WEB v1: id tema tampilan web aktif (key 'webkuota_tema')
            tema: (String(kv.webkuota_tema || '').trim()) || 'polos-teal',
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
            await notifyAdmin(`🎉 <b>PEMBELIAN WEB SUKSES</b>\n\n👤 User: <code>${maskPhone(userPhone || order.destination)}</code>\n📦 Produk: ${escapeHtml(order.product_name)}\n🎯 Tujuan: <code>${escapeHtml(order.destination)}</code>\n💵 Harga: ${formatRupiah(order.harga)}\n🧾 Ref: <code>WK-${String(order.id).padStart(6, '0')}</code>\n${sn ? `🔑 ${snLabel}: <code>${escapeHtml(sn)}</code>\n` : ''}🌐 Sumber: Web (tanpa Telegram)`);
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
        try {
            const j = JSON.parse(fs.readFileSync(path.join(__dirname, 'seting.json'), 'utf8'));
            pushTok(j && j.BOT_TOKEN);
        } catch (e) {}
        try { pushTok(require('./seting-buyer.js') && require('./seting-buyer.js').BOT_TOKEN); } catch (e) {}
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
    // 🟩 PWA-APP MODE (2026-12-11): ikon aplikasi (PNG base64) + source
    //    service worker /sw.js — web bisa di-install ke homescreen & jalan
    //    STANDALONE tanpa address bar (tampilan seperti aplikasi asli).
    //    Ikon: gradient teal + monogram "T." — full-bleed, zona aman maskable
    //    80% (aman utk Android adaptive icon & iOS rounded). Regenerasi ikon:
    //    python scripts/gen-app-icons.py lalu embed ulang base64 di bawah.
    // ======================================================
    var __ICO = {
        '/icon-512.png': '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',
        '/icon-192.png': 'iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAIAAADdvvtQAAADzUlEQVR42u3bvWpUQRyG8UlI5/oRcEFvwWyIEhBEvAHvwM7KQvAC7LwGba3Eyt5LsFfcgKWFmOyHJmi0PRbCokmImzO7zsyZ34NFjCwcZ959n//sObty5/XLgELYOZjmdklrTdPYmFLIcLNW7UpBbFy6LEDoFGshUFhhGtNA6A4ChEiFMRiFaaCKDmLrfQEChSGlxRzj0ZUEURgoTAFRGCgMFAYFpIFgBkIxFURh8hMXIPmRHwoToZQBQknsfJ1kdT1OYRAgJD2FmYHKmn88kQgKA2YKswgFHcHGGggUBjiF8ZcGggDBKQzV+iu4G18OmW4ThSG2gZC9v76Mcw4QhfFXRIDER/04hWkfQzQKrB8zkP6hMPVDYSg0PcHnQORFYZ2sn1Epl0phECD1k1RhHCY9Gkh6BAglQmHqRwNJjwBJT7EK80li2vRMR0VfvwaSHgGSnoQKK/cQ9mDr5v2N7Q7swcWnT8xAiKHgLaAwRDZQ433rP1KpwiSIwkBhqLlJNRBiZyCoIKcw+aEwOMajQoVBfigMqVi59eJZ5UvwaPv2vWs3Wrzw7qvnbz59rH4G8lB9Wz5MR1aPwiBAoLCkh6C2K9AEq7c6nOx5G7XPT/V/VkMIw8meGCFWYcPx7u8fBv0r1mVe91WvsBM+iZ61kSShTYCqStJwsjf9+UMOYhQ2xyqPu5akxcx8jTvRZ7wbP5zszn4e9K+WFprd5ZzDKCx6P7IN0xJCg7MrbA7HHd2nJJFqGZfWK6CAlvdA2XDy+cTfLyRYi+4VCUqhME5B8L0wM3Qk7sYjyxlIBVFYTTGQHwoDhakgCpM9CgMECP9LYU31z9S1n4CaxuppIAgQkp7CfC+saf9CCvMeggCBwgp1H4WJAQQIKRXGRBEv9FC9NYiLnhkIoDAFRGGGIAoDhSkgBaSBYAYyRVOY/FQRIPmRHwozRVOY/DiFoU6FIWsOz7/986+979dzUxiHxShsuat3eOHd8Tz1vm1RGNqk5/TfCxDmTUk+GaKwYr8XlsfGaSAIECisVPdRmBjkSe9gs/W/ChBOS0k+6QkhrJx7/NBWZX2eX3//V3r2N7O6PHfjs++h/cGR2ccpDJ06hVkEUBhSBUh8QGEwRMMMBAoDKAwUBgoDhQEChGUrjMOggSBAoDBoIECAQGHQQBAg4B8KYzDEzUDupoLCkPAUZhFAYaAwUBg0EGAGAoWBwkBhAIWBwiBA6KrCOAwaCAIECkN9ARIfUBgoDBoIAgScWWEWATEBkiBQGCgMFAYKAygMGghmIFAYQGGgMFAYKAw4xi/8299Mn+CpvQAAAABJRU5ErkJggg==',
        '/apple-touch-icon.png': 'iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAIAAACyr5FlAAADvElEQVR42u3dwU4TURiG4SmysxpIINGNeyONutTECzHxCog34B2414VrY7wDr8C4NGpovQShU1QCXRA3x42CEKe009I5Z87zhoXWmEznfH7v/7cVOo/evSkQE4OD/UiuZDWE4DyiIp4TWXEYsXFnbSOW5nAYUbZHLOGgFemgFczcHIpDcWiOlGbS9Y2iCI1/CQdohVlsK9Jh5gCtKA5aAa2AVtAWrWgOTGoO1RFnc5g5EHNz6A0jh1WWVmilFQx+jGK4DOGAbYVTNAeEA0vSipsQ2zRaag7QCmwraNmqojkMHAbSlGrDzIE0Zg7VwSnV4QCn0ErktfG9jO2SaEVvVIfDyxxqg1ZAK2pjkeGQDcMGraiNGlqB3qCVGGtjGPPl0YpkCAdqaYVX1IbmkAwDqWQscJWVDrsrraiN2ZsDy0rG/jCtC6YVyaAVychhW3l6/+Hj23dTvNeHv45vvXqeUjhCelpJ2INp3W1aQYu0kjAhsdazrXAirYBWFIfmgOZo2yZbpPXpGc0B4UAeq2zKXqEVtIPOg9cvcnvOVzor759sz/q3Xn788Pbrp8FoL6ttJcMXOuo85eH4aFDuGkgB4QCtLGjfCbndK82B6uboj/aKotjavOFeXNg2uXXsH630y92MItKpdcohO62c+X8r/b9LvCJBUfWubL9sc0oGZd0XskJu4ZhIm7rk5LmsrhjDpw1HmO7Onr44uLV5M51A7C60AXKbOWZ/vv0y6qBUBGLuIw60MvdJLDkuF0cBl62VWU7r238fnzM0Cw2B6rg0rdQ83Xje0jRyTIe5HUvUSgqojsi0knw2Aq0AtKI6aEU2aAXCgaVqJeT3GdLaTzn4DClgIDWQWmWlg1ZAK80VR0Er0iEdtAJaMY/SinTQCmjFPEor0kEroBXzqOZATs2RX3UE3xNMc2DO5jByGDloZW6tBFoBTpsDETC+9vnk192je7SS3LZyWT8tZXz9y7mgdA+j+HnstNJ0Z5xNxoQHhUMyIsoHrUS8rTR9NJoDwgFaSWtb6R70xms7VX/U+EuymqNhuge9KR9spDnyO5DI3lzp/uyN13f+/W0k96lz9dm2f76oaI4cqwO0AgMpaAVLD0eQDdAKaAW2FdAKaAW0AlqBcKD9WuEVaA4YSGGVBa2AVkAroBXQCloejiAdoBXQCmwroBXQCjQHUmsO1QHNAeEArUBzQDhAK9AcEA7QCjQHcK459AZoBbSChTaHmwDNgZmbQ3WAVkAroBXQCmgFtAJaAa2AVkArAK1gWn4DVfy81faf+mQAAAAASUVORK5CYII='
    };
    /* 🟩 rev.11: cache shell dinaikkan ke v3 agar semua browser & PWA yang sudah
       terpasang menyegarkan manifest (dgn related_applications) & shell terbaru
       — penting utk deteksi install/uninstal via getInstalledRelatedApps.
       🟩 rev.12 (REQ-OWNER 2026-12-11: "apakah bisa di ganti dengan logo ini"):
       cache shell dinaikkan ke v4 — shell baru dgn LOGO APLIKASI ASLI (img
       ikon) di header & gerbang menggantikan inisial huruf toko. */
    var __SW_SRC = "const CW='toko-shell-v4';\n" +
        "const SHELL=['/','/manifest.webmanifest','/icon-192.png','/icon-512.png','/apple-touch-icon.png'];\n" +
        "self.addEventListener('install',function(e){e.waitUntil(caches.open(CW).then(function(c){return Promise.all(SHELL.map(function(u){return c.add(u).catch(function(){})}))}).then(function(){return self.skipWaiting()}))});\n" +
        "self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.filter(function(k){return k!==CW}).map(function(k){return caches.delete(k)}))}).then(function(){return self.clients.claim()}))});\n" +
        "self.addEventListener('fetch',function(e){\n" +
        " var q=e.request; if(q.method!=='GET')return;\n" +
        " var u=new URL(q.url); if(u.origin!==location.origin)return;\n" +
        " var p=u.pathname;\n" +
        " if(p.indexOf('/api/')===0||p.indexOf('/webkuota/api/')===0||p==='/apk'||p==='/download-apk'||p==='/webkuota/apk')return;\n" +
        " if(q.mode==='navigate'){\n" +
        "  e.respondWith(fetch(q).then(function(r){try{caches.open(CW).then(function(c){c.put('/',r.clone())})}catch(eX){}return r}).catch(function(){return caches.match('/')||fetch(q)}));\n" +
        "  return;\n" +
        " }\n" +
        " if(p==='/manifest.webmanifest'||p.slice(-4)==='.png'){\n" +
        "  e.respondWith(caches.match(q).then(function(m){return m||fetch(q).then(function(r){try{caches.open(CW).then(function(c){c.put(q,r.clone())})}catch(eX){}return r})}));\n" +
        "  return;\n" +
        " }\n" +
        "});\n";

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
                // 🟩 TEMA-WEB v1: CSS tema aktif (key 'webkuota_tema' via /temaweb)
                //   ikut disuntikkan ke halaman.
                return html(buildPageHtml(cfgPage && cfgPage.store, cfgPage && cfgPage.versi, cfgPage && cfgPage.tema));
            }

            // ---------- PWA-APP MODE (🟩 REQ-OWNER 2026-12-11) ----------
            // Aset PWA: manifest + service worker + ikon aplikasi. Membuat web
            // bisa di-install ke homescreen & dibuka TANPA address bar
            // (standalone) — terasa seperti aplikasi asli. Nama & warna tema
            // manifest ikut override DB (nama_store + tema aktif via temaweb).
            if (method === 'GET' && (pathname === '/manifest.webmanifest' || pathname === '/manifest.json')) {
                let __nm = 'TOKOPULSA', __tcol = '#0d8a7c';
                try {
                    const __cMn = await getWebConfig();
                    if (__cMn && __cMn.store) __nm = (String(__cMn.store).split(/\s+[Xx\u00d7]\s+/)[0].trim() || __nm);
                    if (__cMn && __cMn.tema) __tcol = TEMAWEB.metaColorOf(String(__cMn.tema)) || __tcol;
                } catch (eMn) {}
                const __man = {
                    id: '/',
                    name: __nm + ' - Beli Pulsa, Kuota & PPOB',
                    short_name: __nm,
                    description: 'Beli pulsa, kuota, e-wallet, PLN & top up game langsung dari web.',
                    start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
                    background_color: '#f1f4f5', theme_color: __tcol,
                    /* 🟩 rev.8 (REQ-OWNER 2026-12-11): deklarasi related_applications
                       platform 'webapp' — WAJIB agar navigator.getInstalledRelatedApps()
                       di halaman web bisa mendeteksi aplikasi yang sudah terpasang di
                       perangkat (dipakai untuk mengembalikan gerbang utuh di web). */
                    related_applications: [{ platform: 'webapp', url: (url && url.origin ? url.origin : '') + '/manifest.webmanifest' }],
                    icons: [
                        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
                        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
                    ]
                };
                /* 🟩 rev.8: max-age 1800 → 300 dtk (5 menit) supaya manifest baru
                   (dgn related_applications) cepat terbaca browser & service worker. */
                return new Response(JSON.stringify(__man), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
            }
            if (method === 'GET' && pathname === '/sw.js') {
                return new Response(__SW_SRC, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
            }
            const __icoB64 = __ICO[pathname];
            if (method === 'GET' && __icoB64) {
                const __bytes = Uint8Array.from(atob(__icoB64), function (c) { return c.charCodeAt(0); });
                return new Response(__bytes, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' } });
            }

            // ---------- DOWNLOAD APK DIHAPUS (🟩 REQ-OWNER 2026-12-11) ----------
            // Route /apk, /download-apk & /webkuota/apk dihapus — download APK
            // diganti tombol "Install aplikasi tokopulsa" (PWA) di tab Info halaman web.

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
                    tema: cfg.tema, // 🟩 TEMA-WEB v1: id tema aktif (info utk frontend)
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
    function buildPageHtml(storeOverride, versiOverride, temaId) {
        // 🟩 REVISI 1.2: storeOverride = nama toko dari getWebConfig() (override DB
        //   'nama_store' via /namatoko) — fallback NAMA_STORE dari seting.json.
        // 🟩 TEMA-WEB v1: temaId = id tema aktif dari getWebConfig() (key
        //   'webkuota_tema', diganti via /temaweb) — CSS tema disuntikkan di akhir.
        const __storeRaw = String(storeOverride || NAMA_STORE || 'WebKuota');
        const storeName = escapeHtml(__storeRaw);
        /* 🟩 rev.12: inisial huruf toko DIGANTI logo aplikasi ASLI —
           header kini merender <img class="hlogo" src="/icon-192.png">. */
        // 🟩 REQ-OWNER (2026-12-03 v2): footer VERSI otomatis — teks awal footer HTML
        //   sudah diisi versi bot asli (mis. v9.27) langsung dari server.
        const __shortNm = (__storeRaw.split(/\s+[Xx\u00d7]\s+/)[0].trim() || 'TOKOPULSA');
        const footerText = '\u00a9 COPYRIGHT ' + new Date().getFullYear() + ' \u2014 ' + escapeHtml(__shortNm) + (versiOverride ? (' VERSI ' + escapeHtml(versiOverride)) : '');
        // 🟩 TEMA-WEB v1: build dulu ke variabel — bila tema aktif dikenal,
        //   meta theme-color diganti warna tema & <style id="temaweb"> (isi CSS
        //   tema: warna header/hero/tombol + kartu kaca utk tema wallpaper)
        //   disuntikkan SETELAH style utama sehingga menang atas warna bawaan.
        let __page = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0d8a7c">
<!-- 🟩 PWA-APP MODE (2026-12-11): tampilan seperti aplikasi asli —
     installable ke homescreen (Add to Home Screen), jalan STANDALONE tanpa
     address bar browser, ikon app sendiri, status bar transparan di iOS. -->
<link rel="manifest" href="/manifest.webmanifest">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="` + storeName + `">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" href="/icon-192.png" sizes="192x192" type="image/png">
<link rel="icon" href="/icon-512.png" sizes="512x512" type="image/png">
<title>` + storeName + ` — Beli Pulsa, Kuota & PPOB (Tanpa Telegram)</title>
<style>
:root{--t1:#12a590;--t2:#0b7f70;--t3:#0d8a7c;--tdk:#086558;--bg:#f1f4f5;--card:#ffffff;--line:#e2ebe8;--txt:#1d3430;--mut:#7d918d;--err:#d64545}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;background:#dde6e4;color:var(--txt);min-height:100vh;display:flex;justify-content:center}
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
header{position:sticky;top:0;z-index:20;background:linear-gradient(180deg,#12a590,#0d8a7c);color:#fff;padding:calc(12px + env(safe-area-inset-top)) 14px 12px;display:flex;align-items:center;gap:10px}
/* 🟩 rev.12: logo header = IMG ikon aplikasi asli (rounded, spt di homescreen) */
.hlogo{width:38px;height:38px;border-radius:12px;box-shadow:0 2px 7px rgba(4,44,38,.30);flex:none}
.hmid{flex:1;min-width:0}
.hgreet{font-size:16.5px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hstore{font-size:10.5px;opacity:.88;font-weight:700;letter-spacing:.3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hacts{display:flex;gap:8px}
.hbtn{width:36px;height:36px;border-radius:50%;border:none;background:rgba(255,255,255,.16);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
/* 🟩 REFRESH MODE APLIKASI (2026-12-11): gelembung indikator tarik-turun —
   muncul di bawah header saat layar digeser ke bawah dari posisi paling atas,
   memutar saat memuat, lalu hilang. Seperti indikator refresh aplikasi asli. */
#ptr{position:fixed;top:calc(68px + env(safe-area-inset-top));left:50%;width:34px;height:34px;margin-left:-17px;border-radius:50%;background:#fff;box-shadow:0 3px 14px rgba(8,58,50,.25);display:none;align-items:center;justify-content:center;z-index:45;opacity:0;pointer-events:none;transition:opacity .15s}
#ptr .pspin{width:18px;height:18px;border:2.5px solid #dbe8e4;border-top-color:var(--t3);border-radius:50%;animation:sp 1s linear infinite}
#ptr.on{display:flex;opacity:1}
.hbtn svg{color:#fff}
main{flex:1;padding:0 14px;min-height:320px}
.hero{background:linear-gradient(180deg,#0d8a7c 0%,#0d8a7c 52%,rgba(13,138,124,0) 100%);margin:0 -14px 2px;padding:4px 14px 22px}
.saldo-card{background:#fff;border-radius:16px;box-shadow:0 6px 18px rgba(9,80,70,.13);padding:13px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px}
.s-lab{font-size:10.5px;color:var(--mut);font-weight:800;letter-spacing:.6px}
.s-amt{font-size:20px;font-weight:900;color:var(--txt)}
.qa-row{display:flex;background:#fff;border-radius:16px;padding:14px 6px;margin-top:10px;box-shadow:0 2px 10px rgba(10,80,70,.06)}
/* 🟩 REQ-OWNER (2026-12-11): quick-action & tile menu diseragamkan gaya "squircle"
   (kotak membulat + ikon berwarna + label di bawah) persis seperti contoh
   screenshot owner — rapi 4 kolom, jarak seimbang. Warna ikon/label memakai
   variabel --tile-* yang diisi PER TEMA oleh temaweb.js sehingga SELALU
   terlihat jelas di semua 30 tema (fallback aman utk tanpa tema). */
.qa2{flex:1;display:flex;flex-direction:column;align-items:center;gap:7px;cursor:pointer;background:none;border:none;font-family:inherit;min-width:0}
.qa-ic{width:50px;height:50px;border-radius:17px;background:linear-gradient(150deg,var(--tile-a,#e9f5ee),var(--tile-b,#d0ebdc));color:var(--tile-fg,var(--t3));display:flex;align-items:center;justify-content:center;box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 3px 9px rgba(13,138,124,.20);transition:transform .12s ease}
.qa2:active .qa-ic{transform:scale(.93)}
.qa2 .lbl{font-size:11px;font-weight:700;color:var(--qa-lab,var(--txt));line-height:1.25;text-align:center;word-break:break-word}
/* 🟩 REQ-OWNER (2026-12-03 v3.8): karosel DISEDERHANAKAN jadi 720x210 (sama
   dgn banner GERBANG) — permintaan owner "jadi sama 720x210 tapi tetep
   kelihatan jangan terpotong semuanya": SEMUA konten slide (tag/judul/
   subjudul/pill/deretan logo/baut) dipertahankan 100% — disusun ulang lebih
   ringkas di atas bg gradient senada, BUKAN di-crop.
   (pelajaran v2: object-fit:cover memotong ±36% bagian bawah; v3.6 hanya
   memangkas area kosong 720x380→720x344; v3.8: re-komposisi penuh 720x210.) */
.ban{position:relative;border-radius:16px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 3px 12px rgba(10,80,70,.10)}
.ban .bs{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:16px 18px;opacity:0;transition:opacity .55s}
.ban .bs.on{opacity:1}
.bs .b1{font-size:21px;font-weight:900;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.20);letter-spacing:.4px}
.bs .b2{font-size:12px;color:rgba(255,255,255,.93);margin-top:5px;font-weight:700}
.bs .btag{position:absolute;right:12px;bottom:10px;background:rgba(255,255,255,.20);border:1px solid rgba(255,255,255,.45);color:#fff;font-size:9.5px;font-weight:800;padding:3px 9px;border-radius:99px;letter-spacing:.5px}
/* 🟩 REQ-OWNER (2026-12-03): slide 1 = BANNER GAMBAR ASLI TOKOPULSA X ORDERKUOTA
   (teal cerah + teks putih jelas — menggantikan slide kaca transparan yg teksnya
   kurang terbaca). Slide gambar full-bleed, tanpa padding. */
.bs.imgb{padding:0}
.bs.imgb img{width:100%;height:100%;object-fit:cover;display:block}
/* 🟩 REQ-OWNER (2026-12-03): tile operator LOGO ASLI — tile putih + logo contain */
.tb.optb{background:#fff;border:1px solid var(--line)}
.opimg{width:78%;height:78%;object-fit:contain;display:block}
/* 🟩 REQ-OWNER (2026-12-03): banner gambar di GERBANG (halaman login) */
/* 🟩 REQ-OWNER (2026-12-03 v3.6): banner GERBANG dipendekkan SEDIKIT —
   720x380 → 720x210: teks hanya di baris 145-336, area gradient kosong
   atas/bawah di-crop langsung di data-URI (semua teks tetap utuh terlihat). */
.aban{display:block;width:100%;aspect-ratio:720/210;height:auto;object-fit:cover;object-position:center;margin-top:16px;border-radius:16px;box-shadow:0 10px 26px rgba(6,58,50,.24)}
/* 🟩 REQ-OWNER (2026-12-03 v3): titik karosel pindah ke KANAN-ATAS — dulu di
   kiri-bawah menutupi logo game/operator/e-wallet di bagian bawah gambar.
   Pil gelap transparan tetap terlihat jelas di slide terang & gelap. */
.dots{position:absolute;right:16px;top:14px;display:flex;gap:5px;z-index:2;background:rgba(6,58,50,.28);padding:5px 8px;border-radius:99px;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.dots i{width:6px;height:6px;border-radius:99px;background:rgba(255,255,255,.45)}
.dots i.on{background:#fff;width:15px}
.sect{display:flex;align-items:center;justify-content:space-between;margin:14px 2px 8px}
.sect h2{font-size:15.5px;font-weight:800;margin-bottom:0}
.pill{border:1.5px solid var(--t3);color:var(--t3);font-size:10px;font-weight:800;padding:4px 10px;border-radius:99px;letter-spacing:.4px}
/* 🟩 REVISI 3.3 (v9.96) — pemisah garis berlabel antar grup kategori di Beranda:
   label kecil + badge jumlah + garis tipis memudar (beda dgn .sect lama). */
.sdiv{display:flex;align-items:center;gap:9px;margin:16px 2px 9px}
.sdiv .sdl{font-size:13.5px;font-weight:800;white-space:nowrap}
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
.tb{width:58px;height:58px;border-radius:18px;background:linear-gradient(140deg,var(--tile-a,#e9f5ee),var(--tile-b,#d0ebdc));display:flex;align-items:center;justify-content:center;color:var(--tile-fg,var(--t3));box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 3px 8px rgba(13,110,100,.12)}
.btx{min-width:32px;height:26px;padding:0 6px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;letter-spacing:.3px}
/* label tile: warna dari tema (--tile-lab) + rapi: max 2 baris dgn tinggi baris
   tetap supaya semua baris grid sejajar rata (tidak ada label menjulur). */
.tl{font-size:11px;font-weight:700;color:var(--tile-lab,var(--txt));margin-top:5px;text-align:center;line-height:1.25;max-width:76px;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card{background:var(--card);border-radius:16px;padding:15px;margin-top:12px;box-shadow:0 2px 10px rgba(10,80,70,.06)}
h2{font-size:15.5px;margin-bottom:8px;font-weight:800}
.mut{color:var(--mut);font-size:12.5px;line-height:1.55}
input,select{width:100%;background:#fff;border:1.5px solid var(--line);border-radius:12px;color:var(--txt);padding:12px 14px;font-size:16px;outline:none;margin-top:6px;font-family:inherit}
input:focus{border-color:var(--t3)}
label{font-size:12px;color:var(--mut);font-weight:700;letter-spacing:.3px;display:block;margin-top:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;width:100%;border:none;border-radius:13px;padding:13px;font-size:15px;font-weight:800;cursor:pointer;margin-top:14px;background:linear-gradient(95deg,var(--t1),var(--t2));color:#fff;font-family:inherit;box-shadow:0 5px 14px rgba(13,138,124,.30)}
.btn:disabled{opacity:.5;cursor:not-allowed}
.btn.ghost{background:#fff;border:1.5px solid var(--t3);color:var(--t3);box-shadow:none}
.btn.small{width:auto;padding:9px 14px;font-size:12.5px;border-radius:10px;margin-top:0}
.tabs{display:flex;gap:6px;background:#e4f0ec;border-radius:13px;padding:4px;margin-bottom:6px}
.tabs button{flex:1;border:none;background:transparent;color:var(--mut);padding:10px;border-radius:10px;font-weight:800;font-size:13.5px;cursor:pointer;font-family:inherit}
.tabs button.on{background:var(--t3);color:#fff}
.chips{display:flex;gap:8px;overflow-x:auto;padding:2px 0 8px}
.chip{white-space:nowrap;border:1.5px solid var(--line);background:#fff;color:var(--mut);border-radius:99px;padding:8px 14px;font-size:12.5px;font-weight:700;cursor:pointer}
.chip.on{background:var(--t3);color:#fff;border-color:var(--t3)}
.subh{display:flex;align-items:center;gap:10px;margin:16px 0 10px}
.backbtn{width:36px;height:36px;border-radius:12px;border:1.5px solid var(--line);background:#fff;color:var(--t3);display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.subt{font-size:17px;font-weight:800}
.prod{background:#fff;border:1px solid var(--line);border-radius:14px;padding:13px 14px;margin-bottom:10px;display:flex;justify-content:space-between;gap:10px;align-items:center;cursor:pointer;box-shadow:0 1px 5px rgba(10,80,70,.05)}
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
.chat .av{width:38px;height:38px;border-radius:50%;background:linear-gradient(160deg,var(--t1),var(--t2));color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:15px;flex:none;box-shadow:0 3px 8px rgba(13,138,124,.25)}
.chat .bub{background:#fff;border:1px solid var(--line);border-radius:4px 14px 14px 14px;padding:10px 12px;font-size:13px;line-height:1.6;box-shadow:0 1px 5px rgba(10,80,70,.05);min-width:0;flex:1;word-break:break-word}
.chat .meta{font-size:10px;color:var(--mut);margin-top:6px;font-weight:700;display:flex;align-items:center;gap:6px}
.chat.new .bub{border:1.5px solid var(--t3);background:#f2faf7}
.pinned{display:inline-block;background:var(--t3);color:#fff;font-size:8.5px;font-weight:800;border-radius:6px;padding:2px 7px;letter-spacing:.5px}
/* 🟩 REQ-OWNER (2026-12-03 v2): tombol MATA — sembunyikan/tampilkan saldo */
.s-eye{width:34px;height:34px;border-radius:50%;border:none;background:#eef6f3;color:var(--t3);display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.s-eye:active{background:#dcefe9}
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
.cschat{position:fixed;inset:0;left:50%;width:100%;max-width:480px;z-index:60;display:flex;flex-direction:column;transform:translate(-50%,100%);visibility:hidden;transition:transform .30s cubic-bezier(.22,.9,.30,1),visibility .30s;box-shadow:0 0 34px rgba(0,0,0,.18);background-color:#cfe6df;background-image:url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='170'%20height='170'%20viewBox='0%200%20170%20170'%3E%3Cg%20fill='none'%20stroke='%23ffffff'%20stroke-opacity='.13'%20stroke-width='2.2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='M28,26l4,8,9,1-6,6,1,9-8-4-8,4,1-9-6-6,9-1z'/%3E%3Cpath%20d='M132,22c-4,0-7,3-7,7,0,5,7,11,7,11s7-6,7-11c0-4-3-7-7-7z'/%3E%3Ccircle%20cx='86'%20cy='64'%20r='9'/%3E%3Cpath%20d='M30,96q10,-12,20,0t20,0'/%3E%3Cpath%20d='M118,92l7,14,15,2-11,11,3,15-14-7-14,7,3-15-11-11,15-2z'/%3E%3Ccircle%20cx='67'%20cy='149'%20r='11'/%3E%3Cpath%20d='M148,140l10,-10M148,130l10,10'/%3E%3C/g%3E%3Cg%20fill='%23ffffff'%20fill-opacity='.10'%3E%3Ccircle%20cx='12'%20cy='118'%20r='6'/%3E%3Cpath%20d='M160,56l3,7,7,1-5,5,1,7-6-3-6,3,1-7-5-5,7-1z'/%3E%3C/g%3E%3C/svg%3E"),radial-gradient(120% 90% at 12% 6%,rgba(255,255,255,.50),rgba(255,255,255,0) 55%),radial-gradient(110% 80% at 88% 96%,rgba(255,255,255,.30),rgba(255,255,255,0) 60%),linear-gradient(168deg,#9fd4c7 0%,#e4f3ee 52%,#bfe2d7 100%);background-size:170px 170px,auto,auto,auto}
.cschat.open{transform:translate(-50%,0);visibility:visible}
.cshead{position:relative;z-index:2;background:linear-gradient(95deg,var(--t1),var(--t2));color:#fff;padding:14px 12px 10px;display:flex;align-items:center;gap:10px;flex:none;touch-action:none;cursor:grab;box-shadow:0 2px 10px rgba(8,58,50,.22)}
.cshead .grab{position:absolute;top:5px;left:50%;transform:translateX(-50%);width:44px;height:4px;border-radius:99px;background:rgba(255,255,255,.45)}
.csback{width:34px;height:34px;border-radius:50%;border:none;background:rgba(255,255,255,.16);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none}
.csav{width:42px;height:42px;border-radius:50%;background:linear-gradient(160deg,#2fd1b0,#0e8f7c);color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:900;flex:none;box-shadow:0 2px 6px rgba(0,0,0,.20);border:2px solid rgba(255,255,255,.85)}
.cshn{flex:1;min-width:0}
.cshn b{display:block;font-size:15px;font-weight:800;letter-spacing:.2px}
.cstt{display:flex;align-items:center;gap:5px;font-size:11px;color:rgba(255,255,255,.92);margin-top:1px}
.cstt i{width:7px;height:7px;border-radius:99px;background:#4ade80;display:inline-block}
.csbody{flex:1;overflow-y:auto;padding:14px 12px 10px;display:flex;flex-direction:column}
.csday{text-align:center;margin:4px 0 12px}
.csday span{display:inline-block;max-width:92%;background:rgba(6,48,40,.34);color:#fff;font-size:10.5px;font-weight:800;padding:4px 12px;border-radius:99px;letter-spacing:.3px;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);box-shadow:0 1px 4px rgba(0,0,0,.10)}
.tmsg{max-width:82%;padding:8px 11px 5px;font-size:13.5px;line-height:1.55;word-break:break-word;box-shadow:0 1px 2px rgba(10,60,50,.14)}
.tmsg.c{align-self:flex-start;background:#fff;color:var(--txt);border-radius:4px 16px 16px 16px;margin-bottom:9px}
.tmsg.u{align-self:flex-end;background:linear-gradient(160deg,#e3fbc8,#d0f5a6);color:#234d16;border-radius:16px 4px 16px 16px;margin-bottom:9px;box-shadow:0 1px 2px rgba(60,110,30,.18)}
.tmt{font-size:9px;text-align:right;opacity:.7;margin-top:3px;font-weight:700}
.tmsg.u .tmt{opacity:.9;color:#4c7d3a}
.ttick{font-weight:800;letter-spacing:1px;color:#4fae4e}
.csinpbar{flex:none;display:flex;align-items:center;gap:9px;background:linear-gradient(180deg,rgba(233,244,240,0),rgba(228,243,238,.92) 42%);border-top:none;padding:14px 10px calc(10px + env(safe-area-inset-bottom))}
.csinpbar input{flex:1;margin-top:0;border-radius:22px;background:#fff;border:1.5px solid rgba(255,255,255,.9);padding:12px 16px;font-size:14.5px;box-shadow:0 2px 10px rgba(10,70,60,.12)}
.csinpbar input:focus{border-color:var(--t3)}
.cssend{width:46px;height:46px;border-radius:50%;border:none;background:linear-gradient(160deg,var(--t1),var(--t2));color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none;box-shadow:0 5px 14px rgba(13,138,124,.35)}
/* 🟩 REQ-OWNER (2026-12-03 v4.5): banner profil Akun masih dianggap POLOS
   (v4.2 transparan = tampil kosong). Tetap KOTAK (tanpa lengkung/sudut
   bulat) tapi kini berisi DESAIN: gradasi teal senada header atas
   (#12a590→#0d8a7c) penuh lebar layar, ornamen lingkaran lembut, avatar di
   tengah dgn ring putih, nama & nomor putih di dalam banner. Kartu channel
   Telegram (v4.1) tetap dihapus (v4.2). */
.profbanner{position:relative;overflow:hidden;margin:12px -14px 0;background:linear-gradient(180deg,#12a590,#0d8a7c);border-radius:0;box-shadow:0 4px 14px rgba(13,138,124,.22);padding:22px 15px 18px;text-align:center;color:#fff}
.profbanner::before,.profbanner::after{content:'';position:absolute;border-radius:50%;background:rgba(255,255,255,.10)}
.profbanner::before{width:130px;height:130px;top:-48px;left:-38px}
.profbanner::after{width:180px;height:180px;bottom:-84px;right:-56px;background:rgba(255,255,255,.08)}
.profbanner h2{margin-bottom:2px;color:#fff}
.profbanner .mut{color:rgba(255,255,255,.88)}
.profbanner .avatar{position:relative;z-index:1;width:76px;height:76px;font-size:32px;border:3px solid rgba(255,255,255,.92);box-shadow:0 4px 12px rgba(0,0,0,.18)}
.profbanner h2,.profbanner .mut{position:relative;z-index:1}
/* 🟩 REQ-OWNER (2026-12-04): wordmark TOKOPULSA (PNG transparan) di banner
   profil + jam & tanggal live (hari, tanggal, bulan, tahun — WIB). */
.pblogo{display:block;width:min(250px,72%);height:auto;margin:0 auto 8px;filter:drop-shadow(0 4px 10px rgba(4,44,38,.28))}
.pbclock{margin-top:8px;font-size:11.5px;font-weight:800;letter-spacing:.4px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.30);border-radius:999px;padding:5px 12px;display:inline-block;color:#fff}
.buybox{background:#f0f7f4;border-radius:12px;padding:4px 12px;margin-top:8px}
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
.sn-box{background:#f0f7f4;border:1.5px dashed var(--t3);border-radius:12px;padding:14px;margin-top:10px;text-align:center}
.sn-box code{font-size:15px;font-weight:800;color:var(--tdk);word-break:break-all}
.hist{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin-bottom:10px;cursor:pointer;box-shadow:0 1px 5px rgba(10,80,70,.05)}
.hist .t{font-size:13.5px;font-weight:700}
.hist .s{font-size:11.5px;color:var(--mut);margin-top:5px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.toast{position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#143a34;color:#fff;padding:11px 18px;border-radius:12px;font-size:13px;font-weight:700;z-index:99;display:none;max-width:90%;text-align:center}
.toast.ok{background:var(--t2)}
.pay-methods{display:flex;gap:10px;margin-top:8px}
.pm{flex:1;border:1.5px solid var(--line);border-radius:12px;padding:12px;text-align:center;cursor:pointer;background:#fff}
.pm.on{border-color:var(--t3);background:#e9f5f0}
.pm b{font-size:13.5px;display:block}
.pm span{font-size:11px;color:var(--mut)}
/* 🟩 REQ-OWNER (2026-12-04): tombol nominal top up jadi 8 — grid rapih 4x2,
   tiap tombol punya WARNA gradien sendiri (merah, oranye, hijau, toska, biru,
   indigo, ungu, pink). State terpilih = cincin putih dalam + membesar. */
.quick-amts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}
.qa{border:none;background:#fff;color:#fff;border-radius:12px;padding:12px 2px;font-size:clamp(10.5px,3.3vw,12.5px);font-weight:800;cursor:pointer;text-align:center;white-space:nowrap;box-shadow:0 3px 8px rgba(10,80,70,.16);transition:transform .12s ease,box-shadow .12s ease,filter .12s ease}
.qa:hover{transform:translateY(-1px)}
.qa:active{transform:scale(.95)}
.qa.on{transform:scale(1.06);box-shadow:inset 0 0 0 2.5px rgba(255,255,255,.95),0 6px 14px rgba(10,80,70,.32);filter:brightness(.92) saturate(1.2)}
.spin{width:18px;height:18px;border:2.5px solid #dbe8e4;border-top-color:var(--t3);border-radius:50%;animation:sp 1s linear infinite;display:inline-block;vertical-align:-3px}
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
.saldo-row{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#f0f7f4;border-radius:14px;padding:12px 14px}
.authhero{background:linear-gradient(180deg,#12a590,#0d8a7c 62%,rgba(13,138,124,0) 100%);margin:0 -14px;padding:26px 20px 30px;text-align:center}
/* 🟩 rev.12: logo gerbang = IMG ikon aplikasi asli (rounded, spt di homescreen) */
.alogo{width:64px;height:64px;border-radius:20px;box-shadow:0 4px 12px rgba(4,44,38,.28)}
.aname{color:#fff;font-size:19px;font-weight:900;margin-top:10px;letter-spacing:.3px}
.atag{color:rgba(255,255,255,.94);font-size:12.5px;line-height:1.55;margin-top:6px}
.authcard{margin-top:6px}
footer{padding:18px 0 92px;text-align:center;color:var(--mut);font-size:11px}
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
.nav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:480px;background:#fff;border-top:1px solid var(--line);display:flex;z-index:20;padding:6px 0 max(6px,env(safe-area-inset-bottom))}
.nav button{flex:1;background:none;border:none;color:#8aa19c;padding:6px 0;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px;font-family:inherit}
.nav button span{font-size:10.5px;font-weight:700}
.nav button.on{color:var(--t3)}
/* 🟩 REQ-OWNER (2026-12-04 v9): tab bawah WARNA PELANGI — chip ikon tiap tab
   bergradien pelangi (palet SAMA dengan tombol top up 8 warna): Beranda merah,
   Transaksi oranye, Info hijau, Akun ungu. Tab nonaktif = redup, tab aktif =
   menyala naik + glow + teks berwarna senada. */
.nav button .nic{width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;margin:0 auto;opacity:.5;transition:transform .18s,box-shadow .18s,opacity .2s}
.nav button .nic svg{display:block}
.nb-home .nic{background:linear-gradient(135deg,#ef4444,#dc2626)}
.nb-trx .nic{background:linear-gradient(135deg,#f97316,#ea580c)}
.nb-info .nic{background:linear-gradient(135deg,#22c55e,#16a34a)}
.nb-akun .nic{background:linear-gradient(135deg,#a855f7,#9333ea)}
.nav button.on .nic{opacity:1;transform:translateY(-3px);box-shadow:0 5px 12px rgba(15,40,35,.24)}
.nav button.on.nb-home{color:#dc2626}
.nav button.on.nb-trx{color:#ea580c}
.nav button.on.nb-info{color:#16a34a}
.nav button.on.nb-akun{color:#9333ea}
.nav button.on.nb-channel{color:#0081ca}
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
.tgfeed{min-height:calc(100vh - 150px);padding:8px 0 calc(92px + env(safe-area-inset-bottom));position:relative;background:radial-gradient(115% 85% at 100% 0%,rgba(216,224,178,.92) 0%,rgba(216,224,178,0) 55%),radial-gradient(115% 85% at 0% 100%,rgba(208,212,136,.85) 0%,rgba(208,212,136,0) 55%),linear-gradient(135deg,#68a088 0%,#78a888 52%,#8dba87 100%)}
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
.modal{position:fixed;inset:0;background:rgba(10,30,26,.45);backdrop-filter:blur(2px);z-index:50;display:none;align-items:flex-end;justify-content:center}
.modal.open{display:flex}
.sheet{background:#fff;border-radius:22px 22px 0 0;width:100%;max-width:480px;max-height:92vh;overflow-y:auto;padding:16px 16px 26px;color:var(--txt)}
.sheet .grab{width:44px;height:5px;border-radius:99px;background:#dbe8e4;margin:0 auto 14px}
/* 🟩 REQ-OWNER (2026-12-03): tombol MELAYANG "Hubungi CS" DIHAPUS —
   cukup tombol "Hubungi CS via WhatsApp" di tab Info (anti tombol ganda). */
/* 🟩 REQ-OWNER: SEMUA TEKS TEBAL — bold global di seluruh halaman web.
   Bobot dasar 700 (bold); judul/angka penting tetap 800-900 (lebih tebal). */
*{font-weight:700}
</style>
</head>
<body>
<div id="app">
  <header>
    <img class="hlogo" src="/icon-192.png" alt="Logo toko">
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
    <button id="nav-channel" class="nb-channel" onclick="goTab(4)"><span class="nic"><svg viewBox="0 0 24 24" width="27" height="27" aria-hidden="true"><defs><linearGradient id="tgLogoGrad" x1="12" y1="0" x2="12" y2="24" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2AABEE"/><stop offset="1" stop-color="#229ED9"/></linearGradient></defs><circle cx="12" cy="12" r="12" fill="url(#tgLogoGrad)"/><path fill="#ffffff" d="M16.906 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></span><span>Channel</span></button>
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
var PBB='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAABdwAAAGkCAYAAAArC+fbAAEAAElEQVR42uy9Z5gcx3U1XFU9myNyXOScIwEwBzFIDBIVLStRsv1atmzZcvhs2XK2X+coya+DLCtY0cqiGMWcSRAEiEQi57C7wC6wC2ya7v5+bFfj9u1b1T2z0xvveZ7BzM4MZqYr17mnzpWCwWAwGAwGg8FgMBgMBoPBYIx5+L4/q8Qf2Wh4vp1LmzFKEGvjisuEwWAwGAwGg8FgMBgMBoPBYDAYjIGDCXcGg8FgMBgMBoPBYDAYDAaDwWAwSgAm3BkMBoPBYDAYDAaDwWAwGAwGg8EoAZhwZzAYDAaDwWAwGAwGg8FgMBgMBqMEYMKdwWAwGAwGg8FgMBgMBoPBYGSBdsPzjVw0jFEAsh0z4c5gMBgMBoPBYDAYDAaDwWAwhJTyGJcCgzEwMOHOYDAYDAaDwWAwGAwGg8FgMBgMRgnAhDuDwWAwGAwGg8FgMBgMBoPBYDAYJQAT7gwGg8FgMBgMBoPBYDAYDAaDwWCUAEy4MxgMBoPBYDAYDAaDwWAwGAwGg1ECMOHOYDAYDAaDwWAwGAwGg8FgMBgMRgnAhDuDwWAwGAwGg8FgMBgMBoPByArthucbuWgYIxim9tvOhDuDwWAwGAwGg8FgMBgMBoPBYDAYJQAT7gwGg8FgMBgMBoPBYDAYDAZDCCGElPIYlwKDUTyYcGcwGAwGg8FgMBgMBoPBYDAYDAajBGDCncFgMBgMBoPBYDAYDAaDwWAwGIwSgAl3BoPBYDAYDAaDwWAwGAwGg5El2g3PN3LRMEYgGm3tnAl3BoPBYDAYDAaDwWAwGAwGg8FgMEoAJtwZDAaDwWAwGAwGg8FgMBgMRghOnMpgFA8m3BkMBoPBYDAYDAaDwWAwGAzGUKGRi4AxmtorE+4MBoPBYDAYDAaDwWAwGAwGI2u0cxEwxkL7ZsKdwWAwGAwGg8FgMBgMBoPBYDAYjBKACXcGg8FgMBgMBoPBYDAYDAaDwWAwSgAm3BkMBoPBYDAYDAaDwWAwGAxGBBklTm03PN/IJc4YAWhM066ZcGcwGAwGg8FgMBgMBoPBYDAYDAajBGDCncFgMBgMBoPBYDAYDAaDwWAMNRq5CBijoX0y4c5gMBgMBoPBYDAYDAaDwWAwYhhkWxkGYyQi1p6ZcGcwGAwGg8FgMBgMBoPBYDAYDAajBGDCncFgMBgMBoPBYDAYDAaDwWAMBzRyETBGertkwp3BYDAYDAaDwWAwGAwGg8FgDCbauQgYo7UdM+HOYDAYDAaDwWAwGAwGg8FgMEhk5ONuQyOXOmMYoeD2yIQ7g8FgMBgMBoPBYDAYDAaDwRhstHMRMEZj+2XCncFgMBgMBoPBYDAYDAaDwWAwGIwSgAl3BoPBYDAYDAaDwWAwGAwGg2EE28owxiiKaodMuDMYDAaDwWAwGAwGg8FgMBiMoUA7FwFjtLVbJtwZDAaDwWAwGAwGg8FgMBgMhhWscmeMMRTd/phwZzAYDAaDwWAwGAwGg8FgMBhDhXYuAsZoaq9MuDMYDAaDwWAwGAwGg8FgMBiM4YhGLgLGSGt3TLgzGAwGg8FgMBgMBoPBYDAYjERkaCvTzqXLGAFI1U6ZcGcwGAwGg8FgMBgMBoPBYDAYwxWNXASMkdTemHBnMBgMBoPBYDAYDAaDwWAwGKkwRCr3Ri55xiCgscj2GQET7gwGg8FgMBgMBoPBYDAYDAaDwWCUAEy4MxgMBoPBYDAYDAaDwWAwGIzhgHbLa41cPIwM0Vhku4yBCXcGg8FgMBgMBoPBYDAYDAaDkRoZ2soIwaQ7Y/DRWGR7JMGEO4PBYDAYDAaDwWAwGAwGg8FgMBglABPuDAaDwWAwGAwGg8FgMBgMBqMgsMqdMUrQWGQ7NIIJdwaDwWAwGAwGg8FgMBgMBoMxktDIRcAYru2ICXcGg8FgMBgMBoPBYDAYDAaDUTCGUOXOYGSNotsfE+4MBoPBYDAYDAaDwWAwGAwGYzii3fJaIxcPYwBoLLLdJYIJdwaDwWAwGAwGg8FgMBgMBoNRFDJWuQvBpDuj9Ggssr2lAhPuDAaDwWAwGAwGg8FgMBgMBqNoDALpbkMj1wBjOLUXJtwZDAaDwWAwGAwGg8FgMBgMxnBGOxcBY6S0MybcGQwGg8FgMBgMBoPBYDAYDMaAwNYyjBGAxiLbV0Fgwp3BYDAYDAaDwWAwGAwGg8FgjAS0W15r5OJhFNk+2kv5RUy4MxgMBoPBYDAYDAaDwWAwGIwBY4i93IVg0p0xDNoFE+4MBoPBYDAYDAaDwWAwGAwGoyQYYmsZIZh0ZxTWHtpL/YVMuDMYDAaDwWAwGAwGg8FgMBiMkYT2hNcbuYgYYgjIdiGYcGcwGAwGg8FgMBgMBoPBYDAYJcQgWcu0J7zeyDUxptE4wPZTNJhwZzAYDAaDwWAwGAwGg8FgMBgjEe0JrzdyEY1JNA6w3QwIksufwUgP3/dnJXaqoU8QwmAwGAwGg8FgMBgMBoMx5EjDo5QIjQmvt3NtjBkMeVtgwp3ByHByYPKdwWAwGAwGg8FgMBgMxlgGk+6MQcSwaANMuDMYgzAhMPHOYDAYDAaDwWAwGAwGY6yCSXfGWKl7KeUx9nBnMAZhIhjEiYXBYFyZ5FKBS4rB4H7FYDAYDAaDwRg1aE94vZGLaFSicYDtorT7Jq4PBiOKLMlxVroPD4x2Msj3fZ/rjMuYweB+xXXD5cxgMEb7HMJjGoMx4vaqgylGbEx4vZ1rZNRg2NS15v2YcGcwBnnwZ9J9eC76RyoHP9A9xnDapBRTh1nXW6HFw5u+sTOejJS65n41euapIZxneFxjMHhOHPJ5pJihaKyNXwOdZ3i8Zwzi2mI4ke5CMPE+kjGs6hfyfUy4MxhDMOgz6Z79ApIdDUqzWcly4Z22TodjXaYtlpGwcRlsEnCwy2SoSc7her3cr3ieKtU8MZrqZKT19+E+BhZaHsMhKMWEY/q6GC5j2Ghakw3nvsH9hJFBO2LSnTGq6hXzfMxIMRhiaDzWmXQf2OJyIOtO4v+O9LHQL2bjUcymZSAL7BJu3gZ93xFctj9UZTcUm7aBlPFQBnaGmiRIcynD9Hq5Xw2jeSqjucof6BxR6P8fzgG2wRjjhqJ9DmbQbSi632D+7rFEKia1mzRTTdbzayFzx0hal2VYJ4OyrmHynTGAtjXYHExjive0c82MGAy7+mTCncEY+oHe2CHHOkpBXBTLGI01S5lCFsdZraNLuXkzvCdtpRYcsEDv8Qstt8HcnGRJCA5mmx3J/bqUJHwJCHbuVyN0nhqiduuXsl+PpuBasWVR6nY63Mb4YsplpPzOwZ6/h+l4VhCxPtC6LWBssc4dts8a7oKIYssQ/D9pm6cHsJcY9X2EMShj7nAk3YVg4n04Y1jWIcXtMeHO4AF+6BdXY550L2aBGbxWrPJjWChGMtp8+EX+v4LWyMWspdNxIzLN/5dZ1pnh2vwUG4xhs9ErxaYtxUatZHxEqYqgwOsrVaPxi7mOUlZ7sgiO+1UWfSqpfAY4T2W9TvcH0i5LcTqh0HoqNcFe5Bjnl6qvZ3FirMjrT1sOfpbjWJG/WxY3HA1t/Y3Adbex+yXVR4aEe2JftI1Tw6lei5lfSryOGXCHYfKdMcI4mcaU72vn2hl2GJZ1Z+L0mHBn8OA+9IveMUu4F7rALGCDIItZ7A+AYBz0plsEMWLcNA+hYjTNBk4m1GPJjzDbVFJUWRZKFGZZ3sWSMIO4aTNufgvcaJdcTVxoEZSSTCy02osl2Llfjfx5apD6aFFzTrHBkRJMJMNlfPNL3ddLNXYNwamKAU1nQ3EKZCDtdyTna7HMF7b3pxm/SjKPFDp32OrKVE9DRRYXOL+kDZ4b68I0thczVtnKBr/EpDtjGPMyjSnf1841NOQYtnVl4/OYcGfwoD48FsFjinQvZIGZcoMgEz7DOt6VYF83kA/wS9CWi1oTm+wbBpO4KmQDV8jmLyuiAG/I0xKFWZGExVoJDJYFwUAJulK3syRioBR9174HzYxwlNyvBt6vivXLHYx5aqB9sxTK9SLIrcT+PcSnpTId4/zkyXkgfT7N6zLr6y/FtZSw3get/gzj0YhJHGwesmQx80hBQd5i59q0c0AW88dgWGEVUiem+aUU/cRm7VaKeZjJd8Yw5GcaU76vnWtoyDBs6yiJx2PCncED+vBYDI8Zwl3GV+nFvK/YTUEi6VHkRi8zwn0A1hwl24AUoHIpxhtapq1jXL+lqtsCyi226UsgCktGEpairRay6R7opq3QDdsAN2JpN6QlubYS9L2S7DnTEuXcr/xB61NDPU8V2T9jdVQIgZ5Ul2nqKIu1xSCOcSUh7NK002JI9mLVsgWWw4BP8qQ9iFSqflFI/RUShBpOZOJAiHa8RrONbVmcnCp27kiYP/xC6rfUxHshY1SKvZK0/N9i9yZJgY3EuSLtCQIm3RnDkKNpLOC97VxLXC/BeJvI4THhzuDBfHgsikc94Z5y4V/Qot+yICUXokUqvobLODlgNW3SpiPN/0lLDCSUr6l+pKmubPVeBNlivQ6fLhhTufmIKExNEpaaICySFEyzcSvI37iUJyqyaGdJbabYfplmcz6QYEPKUwnWcZL71cD7UxHzlKnMbfOUtd8V0nQLSFbrp+mzBZBbaceErAksKwlY4BiXhpDyE4imAV1zRmN8mvVOIWNZ4tol7d50oLl80g61BRCKqcpiKAnFYon2EswjskTriLR1lmpeMLzPNJ6VXKldIqI9cd2cVNdp9xYFrmUGVI5MvDOGIUfTmPJ97VxTXBdMuDMYw3MgL7rDjlSkUbXbFpkJi/6CSCWR7qi5HP5NOH2SqLQbEbyILkRFmmauSeLzDHWb6j1JG/MCCjZhj+Fby4nY2PlJ5VpMUq+UZERWG7dCyjANSVHQiYokwmgAqmLrAGFTRBbTd0pkJ5FWfSi5XyW3sUK98bOcpwose2lrmwX01QErRos5nZC2jxUbdBqEMc4vZSCigDGgoBMWBSrgCx7nRREJZYu5zix+exaE4nBNvmlYG6Qm2alxr9DAYpH15SfME2ne46eZs4s57Qk/qFDbvgL2QAPd36S6ngL3EannjuHSTxjM1SSgsYD3tnNtjc3yT8vdMeHO4EF8mGC0Eu5Ji/9CifakhX6Ri9SSkkuD1IZJYqKIRXHahXNa5bJtI1wQEUi8Hnlv0gbP9lsKIJpiRB+1eaPKrVCSsBTKx4T+ZiVgChA4F9w2kzZYA1BEmojNgjelFqVnqk13Vio6029LQ7Jzvxr4ht7Wp6ShEoqdpxLmxFKt3QuyfUk7XhVIcCX+jpR1kzQOyAL7USFjXOpgtY2QKqSJmsjnFNdcUBAifTH4qceAYsZ0Wx8otR1QCiFC2rGsZGNPKdfaBbSN2JhlWYtL0/vS9j/bGFVAefvUY6LebPNM6rmjlKcQB7IHKnDdU0i/SD2OpZiP06z5mHRnDEe+prHA97dzjY2dMi+Et2PCncED+DDBaCTck4iDFOqZ2OKeIjqI1xKJjRSbk0FJKpli0Zt6IyIKJNiLfL2Q9XEqgpdiBVPU6UDr00+zQTaUC7mBs5CEqcvcRugUudlOo1pLtVkeCCGVVuGcth9kqBArmrQpRkVHlY1tvZZmDDWMn9yvCuhXCcSmMUBR6nkqLZFW7HySQDwWrR4tgqSP1UvKQK5M0SdM/WegpG0aUpa6/qR+kna8M15LAW3LuNbR77XZ1iVcQ+rTJYX6fadNblykgrdgRXTSaYasycQ0Qbqk9mFZh5nmD+s4Z1t3DKSvpSXZk+YV6j2G9xnrMG21FrBeST23FLiWs+1prHY9SSfNLHWQaq1nC3QxGMOEs2ks8P3tXGuju4wL5eyYcGfw4D1MMNoJ90I3h0lEe6HPmxasBZIagz1mFuUTWiAxZdyoiAKOjabYaKRSSRmeT6uwKnpfZ9owU4Vh2dANhDy0bXzI9iCSldqpT4kUsnkrphzTEheFbLrS+simsfewkD5WwshEuhXrH1vkuCpTqBOpsXJM9yv4nkKSURYSEC7g+RixQv2uUuQdKIQcLCIoaw2C+MmRt6IILBN5ZXrfQIh3k6I5qdzSKkEHOK8ax4OEdlzI+qaY/DDWOi7E5m+gQRNT2aetv+FGuheSuLkEa21JrdMKId7T1lmagAiuEx8NQvE/C5pHEuvY1raLyAEii5hbUtn+mH5TiuTlpnk6bSCD6kfWvQ2T7oxhzNs0FvF/2rn2Rld5FsPXMeHO4IF7mGC0Ee4Wsj1J9Ze0yCTfm0LJWZSS0LJ4zmL8LEhBk0Zhl4bMsm1YTCQitckWycnpEuu2iPosBYFi2nBEystSdtT7yE1eWoKwGCKmSDum1NYiVN2msUdIqSgr+LoTiIWkY/LGdkJddwEJP20BrER7DfyaZdOcWoFIvcb9qqTtK1J+lueKmqeS5tAC6iE1IZiWMC5lIKRQosVAxNr6hZWALGCMMxJIhZzKSEM+2dYfhVpIJYyFBRNzKduQdXyz/YYU67XEukszRxV42iZVv0hTPqVcYye1kULnDGrcKoB4TzrFYxzXDOvKgk9EUXMFelwQIU+QwuR6vcg6K3RuSRXwSNNGUpySTSPOiZUvtbcw9SPqtzDpzhjG3E1jkf+vnWtw5JdhsVwdE+4MHrSHD0E9agj3NMp2QtmM/5ZJBEYSUZtE5hdCKBXgPVmSJpqwWUxDtpML3zQbjbR2DZbfl6jgKbDuCtncDYgYTNpsEGQg3mwYy5IKctgURGkIwkJ8vNMq2QZSlikJKIKn8BPJnaTNeoLyK0kVlqZfJxEAxutKOj2SkmgrhGQn+88o71ex5ywkYKQ9SimF7/upEzsnEe2G8rWNdfGCF6XJsZDGN71Udj+FnE6wtZEC1hpJ/cI21hU1wFFzrWmsK5B4TyLxjMp007UWEHgodE1TSNJEv/BqTZdrpJgTH4VYkqQkZK1kYhZEYjGq9kKDs6b1WJp5xHTEIk0i1TRWbUnrVst8kjTPpBrfqHZfbJu21UvauR33d5EysJimLw8ksJFUhmlOCzEYw5S/aRzA/20fg1U34strIDwdE+4MHrCHD0k9Kgh320bAtOkrdOFPbQDA64lqQ8NG1bh/K/C4dQbNNdkjNc0it0iiy7QwTloQ2+wXrHVr2uQZ6tSa4CthrkskmUwEkk8wgfr5hPeSZJRIVn+nJp8L6WcFEPEFkRlpA0A2QraQsSahLcTIpQESbqVW+poItyTiqWByhPsV2a9MY/6AifZixjrq+5JItQIIdxNxZGvTiWSUaR6xPZdA1CYSzwnjXpo536T0TjvGpT49hhvkAANvSYKFoq2NCiyDJNLZSMKn6HuxOk5B4hY1R6VcOxnfO9ike5o1tq1PJIxhSeOYzGAsS026p1nDJs0p+P+a1siFnPY0zOGpLf9MAdg0c7WtbouYJ5LavhhIGRZ46o+Jd8ZI4HCYeB8D5TNQjo4JdwYP1ky4Z0a4W3yUjZ7dNpLItPA3ke4JFiVFK76GMGlqkqosUWFILJQTSZMkdV4RZKhts2as+6RNiImMSLuxK3RTh7lBy4YucSNoq8MCiZiCiUFBK53JjXJaLroA0o7YcxVk+RH7zWnsOxK8jPH1FtTvCiDeEgkpk21GSpKX6kOjvl8Ju21AQXYAlj4RmVuoOkgRLJYp1O42Hm1Ac0uBntWJp3RSqEmt5HsxBEsWHvq24ktRPtayMrTN1JeeMOYVROClINylKfiR5M1cgoBCKqsgy5hdzByVxoIkVeApK9I9LdleoCVjqrnDNHYVELiVKesrrbI9MmekINap9xtJ40KFAin7buJ4lCa4kXDioOCAmmkdVsBcneZvcg1oI92ZcGeMEeJ9NBHwo6ocSsXN5bi7MhiMQSbbBUW2IzLIRr6aHlNER+TzTJtO28bbtjkoNfFu8holXktMWmchO3zf92XwpCQWz3rjKHzfl1LKyPMm6wXiuSRSgCQDlVI24ipJpUtuLqjdRgEnBKjyIzdtnuf54G2wbOHjsO3Av0FdS/xY/xSL3VGqnAhJiqkka5E0QwAqR0nkCBCw3cH2hMsmxcbVquxMm/8hBYksib4m8XXC6zBcm+5QsO1J0zVb7LisavY05Mho71fEGIrJQ0lt6i2EVqJVD0W0K6WkZf4iSS5RgFoxTedM8EQuyC7GQDzqepAJf0fqB/eTNH0/gXxO6z9drMJbonIhxwA8DhjaIZ7f9W/wLYS0MSBKTa7UGiuN+hi3/eA6qfWHpIhIuBbAj5PWTWmTrKfMw0G1JescVWj9+WiRhB6HbSTL9XWaNUDSvG+YC2yPE4O5pSCATQEuA/nrG+YTOAb5sJ5h/djGHlDPQkoJ+2whtn+p+q8tOJ4UGDHN3bZ+lxAct47v6IQHVYa6z8B5VxensPQbgZ9nMCgydBiR7u0lIJwbRyj53ljiMhxVZDtJIDEYYwXDKTI6GtTtJqLCtBGwKDSsJEaBG4EkFY5V8W5ZpBZstVEg4e6nWRTjhbFtM2LZiNheh0QL/m7foso11XmSoirtZs/4mYbNuhAJSTDTqBVNZUc8TvrbqMKyEWApyKfUiilTIMtEUCdtkhOsQ1KpCA31EiFJTWr0NDZUlk2utV/bSOQC+p2NzEw9viZZaQ1gfBxr/SppDCMDHRaiXQQBQxxATFUvtv4pEk5fJShGrcmubWrfhAAJqRC1nFDAdU72IZFsL5PKnz1NMDFNInVTQSYp+wsZD9KcdEkK/qQ95SIsOQaoIF+RgZrUa4UU64fEEyZpg0+EN7UxkGRrx2msrFLkkCioUAqwapRp1tpp117E+CULHcsKCZSY5ltT8A/WUxCYjc0Hnuf5RcwtxvHKNJcUUoUpgyBp9kLk/gl/RzGEe9LeIO3cnXZNVKq+wmA+ZxQS0cOJkB6N15Q5L8cKdwaDkcVAZXpOUslRbeqaYMEfW2iC50XKjYCJWDIRG0Pp527yiDQRRkYii9hEUhsNSaiAYupE+N1Q3ZO0sTARnynIwFRkIUWyJJBRqY4sW44lx/72PA+/HpYd2PDFVLmEOpdUuSds6hI3cwllb/WbTkHqwSKECkLYhgRqT7HTE1jtaiGARIEkWxqfWfJ7cD2ATSNWfQnihIhRLUkp+1EdJ/nwm4ImUimVNCaO9n5FnjgwlXHSHJYinwhFUqV5PbXaXVgSjhcQyDURoqksG0QKCwfbXCOQChz3Fax0Bz9EpphfIn2kgL4P+5U1cAHGNtMYIIlTGHgMCe/RHBpRzyaN8yks+Aay9sF1IA2EKFwb2JTjkbVCgqVMKoLdQiZK9NvxHCUNAUCy7kynZfwrRxJifwf1CJW5pIo6rXo36dSNoX2ksSUh18/E/EGNW4XMIbJQCydTzgOb5ZhSKjaXeJ7nB8WM5xRcz8Z1GfXbQN2TfSRtcCSh/+K6SB04T7IkMwTSSMJdj3VgvpVJ61lQ9hKM4VRfwd0g1YkDBgOTo8OUdG8vMUndOEjEdeMgls2oJ9uZcGcwGJmS7Ta/VKSskgKp27GyBpMUePFveT22SBXmo6+SUuabNgiDYCnjW6xk0vohF6rskcDCQVIWNOB7paUNmEgq64YviayyKHOLIolTbjZMqim42cNKqvA9ekeBCEKRYnOfmiA0bLJtJEySQs1ov5S0R6ZIKL0pNRFu2GqC6BOk33paexVcLjalpDDbPgh0TTLhyLWRdDccw/YFSoiaEERJ25eKJeJHar+iSBNoCZCoTLSoRU1EJklMUeNZAcRV5HsTyDbcfm35H6gAatqTUoWqHGOBXIKAN1lPCVuiXpN1Rso8L9ayTdGmpcGeTdraIur3PiDqKKsjY7LUAYzvtkBsGjEBJtQlaiswABmx3AFkdCKxnGRtZVNOpxEyEJYYtrqTgMClguNwbRQSiCioWpS1TIKy3doPhMW2zzT+GNbVwvJa6jFMFJYzwZpYmyLd0Tzg6QAWmjdCAh4R776uW0Ow3RQw0w9S12UaO7IUe51Cgx3GCYMYe8kAKihLgediQLKHnxsEQKhy1P0iRrqb+gpbyzBGMOmOyeWsyOzGEVBN7SOhHWXyudxFGWMZw2FwHm3JUtMqA00bRUxQUORFiueEbYEqivMslmk2ikW0QT+BgDfaIBiO5hvJD0xmWVSkqZISFrGxsJ5IsGzoYvVJEfi4rSXVjc3/3pa40UAAGh/Dcsf/1xYAwcRXEgGfRDYV6cualpBJSs6bNlkZ1ebJoN4AlPzwZZGGcCeSiRVCQuL3UYQC3mSmtQZKGvcSiZQx1q8oftkWOLaRm6nKHL7HUifGcRETJyKFtY9tirFZgJiId4uqHdcddSIhDTlP1guR4NZ0mid10sdiCfcEAtA4jsOyEf3WF7Fxg6oXE9FOjX04V0BaUi5JaCASBsKEtUjahMXWZN0J68fYWJn02wu0tEq1PjIEE43XntYuIykvUtok2glrbdPYJFT/A30PCWBFkcFJ5K9lfU0FB9OctPGpsccyXyTOKyYrGmGxmLHVoy2QZKojU9A2af4gcoZY522qP+MxHrd/UzlZ5u80tm/kGEsFhRmMkcDtjCKSfNST7IPBxbHCncFglHLAMm4I0GKvIFUHJtWVUlJvANDGgNw02Bao1CbOtAFN6e9e7AIhiSSxHvlHJAi1QBZKKXJhrFU6KVSJoSIFb4wsm+Y0R5hNmwuVVH82L0yqXVLlXcBGnNxkwHKFilwtwNXiHM/zPKDK9XAiL8/zpBDC0785KdEmtacjFOqprZggMYjrrhjCHZNMIp74kkzgK64cO04M6BTpfRqxsCLGKUG0b1P7kIZNpTQlaMN2MiBborZeSJMDwapCTAhKKhMJPFr7FVLn2Sx9cFDHRpAYyx3cK4q4IuokVh+GPlhI3gEbWZpEIhvrTIBktiY7hwTyyjoGiBQnqRLmmVgbNgWTDLYyMu34JoAyOrhGicnaoGzC8UArP/GpFkEnVTVdb6Kq3dK2TEkuUxPuxPoDKvxxk5Ko7ckCAlymE1epEr+afjt1yMbzPGo+1uNQTMELPxNZjJB2MsWKWFKS7fjkaCLJTs0BSeOU6d4ibjGemKKuzTR/2Na4FGlOzBeRe/iafqw/XnvBw35K9NdIv4XzuKX/xoKDNgvNQsresK5LOskXK29qvMf7BnRqAJPiYT/R5Yf6TGSMA2tcgZTuMUU7q9wZhZCnI4R0bx+l5Hv7SGsvWX8HE+4MHpSHcFAejclSiQ2rJGwgYvYONjUztfjXN9t7UioKIxs4aqNnuFQpS28pY0wYWYC3bmwzohfMFHlFEe6EVyNFtvtJ9Z3GtiJtfVFKKqUUrrvUyT5T+OBTClzPpurx+hGWb3AvwUZP/18hpVTwOC7YoCioHEwiBk0kdJoyt9iMGFXheBNpSuBrOI4sTYSbIOxnDESF0ULCtulMUPBb+3Na4hgRNph4j+VCgPYK4LEtB4ItYCUAYRIbH9OcDBqN/QrZWpDtFvmFp1Yk4vJMCgzj+QsSXAlWM9bAh2H+TUy8nYJ0t51IIP31TcFd7KNsyyMiovkf0hBYA0m0nrZMY2QtvhZkVRHJd4IsKyhi3beRsymvN81pCtt4KIhgHykGSLEOoYIo5FLH1N9EipNLWDCR9rdTbRCMIz4+kaTrTiklNCELfzrOvYL83MkcBdDL3TT+FEC2k+O16SRT0r1l3FIFrq+LOS1nEpOkJtzBPOFhol1KqR97hLVWeG+wmIn1VZijAI9XlsTuxkAYnBsMdVPsHscm9jGd0oMWbh4a52BZwuCFJ/o93z3QZ2xjnYlIjwgUGIxRSrqbSOrGEfzbmWxnwp3BGB6D8mixkrFsDoUpkSN6TmISHhMSBNFOPocWpAp+jsnnXRBKIGFQDAuzsr1o8t2njdtjL1Nn7ilSBNvG4M0IIq1In2REjkiDLYZMQ/wK2jM0tnkw/Z1EDiYRU6bNnUntSflLA2JJGY4oe5pw9TwvttnT5Qv8PvEGBT6O+caaiEKivxktR9KqoFMm4YLlabSmKNLbGfv+ktebpGxPmQvAZIUVI/wtx9kF6jd6sy6xlQmsV+xZb/NqFrSViX5OJRAnsbFwLPUrpJK0JbL1TRFVk3o6DVGVcq5KJE0EnegyRjLaHcri/RT97Vt8fNNYpqSab0wWQhaS1rcF3UoxDhBzfUGklM59YlHNYsVnKmW7YTxIDP4A8l3ZfLgtAUiBfp9ICsxYvPljCVWT1g6Ctv0rNDlkbE1lSe4LiUURBO+EDp4E1+DpetR1iL4QE4gS+PRbE6iafjxFtlsCz0WfwsFjGEW0F0G8m9bVievlNCc4E2xjdJBWzx2eJoeDPurp4Kzur0KIkIA39NdI2wXzdtjGqeuyWeBRJwRMgVlCaKQsc7lxT1PI2IZOmkmQhNYD5RYGMIIPUkGZKPAZEdIdJE6NEPCEn3uauY3BsPIsI4x4t5HYjcP0dzHRzoQ7gzH8SPfRSLYbFnMkh2FIzkgdqTRuBEyPIblELUwNi1JqcWpUEhHXPBCpu08Q7VYLGZHCnsGwGfFMJAhWrZgSquIESzZiICmZI7qnSMG0GwqjRVACgRILathsEyx+oCEhqDd3YIPiASWQBJu9GDkYfKeHghyRMjepc23EoE3dnBSQosg+G6FXSLss8BQFGdBJq+Q3JVJOImvoONeVDT8g2SUieZOS40qgjLWRT0Z/b6qPUBt0Ykwci/0q5uVuStSbFPDABGah8xRRP7heYDDYSg6bJloqKawt4bagcxOItP2Yqj88zyQEdgsKvBlILFuiwbR+5qYxLlYuOICA5lDPZLcAHvuBbYnAxJNtPND3SWr2JDUs/AxLQM12MsKau4Lo+6ZxXVKWMjZrFFswyvDbY0FTwlovsgbSZCI8VaOJQ3APTy5o0hUSiOFF4UBrIWtqXECmwIvtBJTlpKgyEbvgb2sgMSloKAo7oZM6T4Jh3vBAkFYT7VLPD7oeoNI9+FoVfK8mjgUKsOB1u4QMscUCj7z+NLaZhrqIzenUiSlT4Ny0boPBQap8pZSeHsODE2YeKkOlh0b94bD8CFEDDkJZA1SwHzFrwRjOHM8Qkd2Ng/Q9TLYz4c5gDP8BebST7abkqRZbmTTK5xhp4ThOEvmeRpFDElnCnkRVDoLC3ZR0y3rE37BY9sCiWZrId+xzSVnLUJtWg5ewyZdfpSHc0eYhjSLX5s1dTBI1uPmgFFUeJAJ931e6PPVmxPd933VdqLDyAUkY2ewhRZ0y+YDbgluUKjDFaQGVoLIVRMfApFTsFIYuM01WULYLaRIoiqgNQaKS36TkTGE1Q5ZtUpJE7GVKBa3Q9cfIRCqmUEw/MmzEjWTJGOxXggqAIB99P23Qgyp7PPcYnlMGMiUSCEl5IsNUDdJGtEPCF9VTJGhGBHaNCfQs94lBXiqxKOgnVoK2gMSDqayzEgJJkfLQZCscD0C70ypPL7iOkNeDn6+JXEF7QxsDQGlOjZlOWNiEB4JOQGpNGm06+QDV7UgxkGpcNwScrMlfqfoz+VRTASBMtkPyVQihdP2i3x1+PD4dBa1lqP6ZdGoNB4Ao4t0QmLCeerIECW3ra2UL6JoSRVtyJUXaWEJ/M9lXRe51Dg8wL8DHQs8ZoL5ColhcUbgr3V9xgEXQJ1MoX3JB7HlMaViMAXPHcaSUUjmOY51f0D6HSmZrC0YZ1e0gyA0V7ppo1/OtFyTR1YFGBfuOnoNhcAqPLzBAhW32mF9nMOnOJPlI5+CYcGcwBnFAHm1ke0qWWeJFJ0Vo0+tPFSM08MLTsBAlSQ2LzYyg9wYyrbVMUYS7ISkjSWIabF3CzYNJ0Q5VotqOIVg0S8qewUCIxIh2EVVvUUShlfy0BURMJAGRGDdRyWNRLcaOyVNlbShXBYMZwQ2Sg6HiFimBBFZbBeRMZJOPCS5sf2HyCTWQEUopFUnamNZyJK0XKPbqhjkDKFKK2DQbVe5oMx5LcmghF1IT77YObFP6wmsBCTwjBC94HAuemKyZLGQ7Sbg7jqMS1NUqwc5kVPYrm80MtvfB/cqkcE8T5ABkFSavYvOWRe1uTKAqCDVyinnGN6h9E9WkQeAsLeFlUpqG80/KuSZC0FJEVtqASNoE6qb53HaqDI0BoU2FJvPA3woQejFfcEOS28TkvUnKWJMdRZLfM0HMGRNYEm2DakOUl3tifzONR/C3475hIBVTjeHQXiT4HK3a1c+FZCwm3JHFiBDIm9qkcredWhPxxN6CqKtU7d8SkCXHLTBO6eeoeUSlOEkRWROmWTBb8hPBNufhsUePN0opz3VdOB9IOD8Ev8EH1kC6r4Zq9yJI95g9HLVeCQJmxtMoVD2Y5hHb/I5OKcYCiiZLMcspMw+UMSxfAQh2pfsOXhvAEyK4nwizHVP4OgyOs8qdMRAOZpQT74xhyL8x4c5gDBLpPpo92ylyHWwMhM3CIY3tiGXxCQl306LUqPQ0WG6IJFVOUuZA217CtLEWtF806V9JLY4NJEjMkgF6WmriHXoywk2ojXBHG0m40TURhUnqOxMpaPU7tikVRTqvUCORYFLi6rILFLh4IwKVQJJ63nVdD5CEAiXz8qikezDpaBqFuy2ho42QSVI8G0hWSsGMlaCkqhVYsviIdIfVE9swFkCyWZWuKBBoJNv1PWWJAQldKnAiouphiXyOyTgmJil0NyCCJoWoqa0ByNHWr3CCPCL44SMf/QiJQiUkTGEdEyGu0ONwrsLzFnXyABPFwnDyKi3hTgXHhMVSBvZpfFIFB0yQEtLH3vuYgKcSGpq+GwWmYwH8tMpeU5A9sO+JncSzBBXJBOTwhAVQekIvCgUTChIEXsxSxhZcSCBTbbZ7ScRo5DuTkkbjBLkmCxAR93InxQxpTy2k8Qi3BZVQ/Xmg7iLzcmDzpslAHcSG6l2fIDIlChTHrplYQ5nmddMpS2vgGc//lrnCuo4mxqokojfNeto0dlnnDUQIK3wqCs4JQf2F613XdfX362BKWM+aE0aEcSy4QpHuwFbGlIvFJIYQFis4XC/GPY9+jlrL2QQThpOJeB8Bx3Dpuq4OTkgpZVimQggPlWVYprpcgr2HAOsbuFzAc28ovmCVO4OJd8ZI596YcB9F8H1/QwENcCuX2OCR7mOEbI9tDgzvMSnJKT/CyAJSbwKohSd+zaYIMR2vFkB5Qm3+iI0PRT6lUR1Svu1+kleqQMp2m+LQoE6BR0Il5cmYQLhTx/wlYR9kSi5o9To2qXVNtkAmUtBESFELd5NVjikJIFTiAoJQE34KlrNSSrqu61GKIPBYQu9pvRHECfgogpZQU0kbIYNImcQcCJigEpaj4JiswyQMti6ytK+Y568pqJCUwDKBeKNsUhJJNip4QJDtHqFyJ1X8yMfUGow0WcMUq4gbjf0qIAXCfgXUxgIp3eEJA8rygSRKbIFgilDHc5WFNKH6odVPHwdpDEFdU8LLpETchXonK5MFgcHqAZ6y8pVSHk74jQK7kJSxWcpY1aMmopmylzK1Z5BcE8+XIeGO5nlor6CCE2US+xqbggo2MpoKrCaolE05UiKfbyoDmwd6QEZ6puTYuN1ZgozWpJ9UXacJmGBiEa1zoBo6YjMihFDBmAKJdqxahvZUsO6xl3shHu5UH7fllTAJVlSK8YpcW6M5JDFQmBCsT3UyJ02eIsom0XVd3/d96bouzPMhQSBWBISxgIQ7INqNpLsOrqB1Al6jpMk5EwneYutMRLAb5xBD8NYmKoo1IBxII4KosRNm+nSZDmAEH+eBcoHBC9k/LMT7DPTFB3kPjP0Fnw5hlTtjOHI9DCbbmXBnkt34/5h8t3fUgQzGY4Vot+wVpImERioPQak+Ejzc8WIUbxjSku46yZAyJVcThoRPRIKxQnxlrDYyNv9jgrASgQrLR4pCk5elhPdA1SUppTuVTM9C+AoUuEijai+FEjfJ+kSizS6p2sPEky35LNiMKGCVID3PU5oQDMjByGZFE4Se54UbQOiFCYhBD24uMEFosRuIJdVMk+/AFpAiVM4koWFREPrAuggSVbFyFoLObWAi2NC1Gj3ODQlhST9s23F2imiHKmpUhziJKk48LA3kEwwACqIPKIvNlrKprkd7v5JSSqR2D5NaUvYyAlk/oL5lI9xjdUDNP/qGyRMYHDb1wSTCnQj2xq4H1wc1xwiLwp0KhumxCQRHjBZAQdBEgjqOEPGaS8Ge2lRQgGIfk07HFZIoWpiTJ1OK7jCADQKEnrjizw3Ju4jaXZNPBpsKYSHcRQLRbiLioBKWtJixnJ4gEyCDcoABSUmcusNjgdHDXX+/5QQitNUyJlAl2j78jQKezNDjOag/GCTRVkC6/jRZSRLugHSU6ORi7ASDjTS0JEkt9BShsV0Y1syRsYkQssTW1SaBRJrE25bYVqpgHxxjgn4ISeFwHgjmhlCJrQl38L0x0j1YC8OcOFQSVWvuBYJsF1R+HcsJXoUek/Vlm0cMAXOjwh3burmuC08N6CC47muaeBeYaA8+G459Eox/vs5vAH4PdSqETCLNYAwnrofBRDsT7kyyM/lewo6bZkAewyS7sCw2Y6Q63GDZSDSLdQJFZEjqORMJFZDrKo3yDW8WUijdk/odSU5hBgQdyTYmraPsY4LnPGS5EKpBse+x9ttGhLvtiD/eNJtIUIpwjynvEsinRCKKIoWVUqq8vLwyl8uVOY6jAiVUvre3tzefz/cVoMQVQL0JlbgRclBvTgJCUMKjzRKYT+sNYLBhwXWiiQBlSrqJNouJnuYFKqBNqmeT9QpZbtirGajcpcED3UdJU0nf5jTqdltCtxSEO3nCBNngeNjzF/o3C+TXrDeUoJFBQkaa+hFFuJs255bH4d+mAOZo6VeQZAGPw3ENku42G6MEz2zbqavI3EQQJsbgMKVStMxFaZWieE6hAiGxdp5CXaqQ/Q8kaRSqQ5jkVhrsgjxqHMDjAcVJJqh7pc2eDAfZiYmcIgB1e/KAWt3T5BFQzgpEtode9NrGRhN40NNdWCxlLFZhihAkSFPOG2I+tp1iMQZlcFCVytOh8ymg8YAkJfWl2gj3NKRumvlJr3/06QpQf9AmJiRfNZEYnAyM2InA/wutMKg+iQKUFKEYO+FAEO9wLksicWWSKIUap2z/x2AxYw3e4nErl8vlysvLKx3HyQkhhJ4/+vr6eqj1L6XAhuteTQbr+UDbnej1lSaGib6p60MnOFbgcVgf0Hs8IN2xj7txnDIFBg03cg4xzCOm0wipBBOUbZge14OAtoeC2/jEABkgBMQ7DFApsM4Fy0CZSuVu6CsMBhPvjGHPvzHhPoaJdtt3MPHOZHohhDpclFIJg9AmQop4AiUr+Y7IM2VK4hSoPxx09NLq704RcpaFqk1lSG6SbCQIYq9JFZlBZZjGr11Cj3ZgueAHymqcUEoTHthaJpFwt3ivGhOimu7TKqf0fVlZWdmMGTPmTp8+fdaUqVOaJk+aPL2hsWFCQ0PD+Nra2vrKyspqU124rpu/dOlSR2dn54X2tvbWc+fPNbc0t5w+dfrUkRPHTxxpb29vRZs8ZVPiuq7bf+b8ymO92YPEILS/EHAzaEumShzPp+xWTIn0lCHxsM2fFfeP1ISGJmHgxriABL0+deojZdLAUOFuU7kSVgQk+WFKsgcV0/hkggBH0aF/O7QyEVF7IJNNhjXpHRFMNBIjBiX1qOxXmGSBNgKU3Q8+dSCu+DRH2p1BNUod9TeS7uDm2CxmLCdMYt7NwqCqtJ04MAVC0s49IGGhgErIgKTRzDu0drDdeyjZoU/YkkSuAwe5C0wUCctV4QTL1PxtGt/ASTGf8DH2AZkXUc8G5LrEXsaIcMLjOqFRkLaAKknEgcdU/7epxK0e6JaxnCLcjaRkEuFOJHoWSUcUqLw3wEovjNVB0hz1FQ8pdiVQuOvgt8RkPRrfY97UBjJRmk41RHl3KUy5CygClyLOk8YqZF8SG7OSgvS5XK5s5syZs2c2zZw3bdq02ZMmTZo2YfyEyfUN9eNramrqysrKyk3zR2dn58WOjo72c+fOnW1tbT17+tTpoydOnDh89OjRAz09Pd2Ux7gm2sFpJ6hwD8uUUmRTxLvq91nSqnkR2C75mmjXYwAi2mUS4Q7HHzgO2Yh2wxxiPFkF68OUFBkH0tDJgfBkmeu6CiShDedbvZej5h6YgwgHL/SpTSS+ovZEpJc728owsuZ5mHRnfo4JdybbB+37mHRnZEHOE5tMCUh4o/c03kCM78cEwnfScRxHSiWVoxyt6lTBc1LJSIIhvCiVUPVOJgyUQkoRJZipTV7KfhZb9AohfF/4QvjEEf/+l0xJBz3Cwx2SIX5gxwDtG/TrwvM87+zZs6e6urq69AY5DeFOJExNIj3CY+3EUdhEa5nKysrKxYsXr16yZMnqBQsWrJjZNHOeVkgVCsdxcvX19ePq6+vHTZ8+fQ5+/cKFC+cPHzq8d9++fa/v3r1725kzZ44DVWeEHDSQgkop5cHNiiYIsfKKsMGAFhge9ACnAjeQkNEkhImgNeVBqK+vr580adJkTLQrpWTQ7u2ERtB0QRsTvvC93p7e3pMnTx4HKlcf+x8DwoYMQhHH0lMp202Eu+M4aubMmbOF3UKif4Pte7rfCaJvQdKx/41e/xPnzp1rbW9vb9PkbvC5oX97EoFoszBJ6RNuOuEz2vtVSLJgIhSObSZbmSRLGZOVDEVW1dfX10+ePHmKcpRy+v/R85KTeJqn3zSDPmVwZR6i5xYoBPRFzKvX9VzXzbv5vr6+vu7u7ku9vb29VFJuyiZKO3NQCW51XfXzNSp2QgES7kEgRAZBOA8E57AtCQ4ckN7IhvEg0tanTZs2s7KyspJUtwdlShHuvggHg3Bs83zP0339zJkzpy5fvnw5IPOgFUlEMQv90kM2KlC2a6U7FbhPUMcqwgdaUjYhFRUVFTNmzJil21dQQlfIr+g4j8d3uC650h6E7588cfJ4X19fLyDqIslkifwVeA0oEsQWUimlampq6iZNnjRZinjyW6F/viBsM9CayvM8v7/y+uuvt7e398SJE8cAGRtTP2uiPSBjJTipIIP/B61iYsQ9nq9xWxYJloSIpLSeAKDsxFIEAx0b8U7NMXhNMXv27IUrVq7YuGTJkjVz585dYiLVk+aPhoaG8Q0NDeNnzpw5L8KOe5574sSJw/v37d+1a9eurXv37n2tq6urS5/eBDaJevwX2v4kYS3u6boVVyxRNPGuFe4+zhOggy1UwlRi32O1+wH9liLfw7rJ5XLhc2VlZU5TU9MckMtF53Wh2oZxHxKeNOtfv3i6f3huOB/7p0+fPhnsD2RQpsKWABfMJSr4Dk/n7QBBDB/msoCny0SRuQ8YjFKRt0y8M9Fest/JVTW6yPY0JDknV2UMcHAjlbXCkPgKb4oMiqxCNwbqF/7PL3zyYx/72K9wjZQOv/3bv/1z21/b/goi8IVJeUz4jBqtF2zEuoUMVEopWVVVVbNu3bpr1q1fd+2SJUvWFrOJKwVaWlpObd++/fmXX3r5yaNHjx7QQQzf9z19/FYHNYJ7z3Xd8Ib/pp4HhKOHEkhChbSPFKzSpHBP8geFf9966613fuYPPvM3pS63E8dPHLnvvvvebrgeL0LQA79zw8Y1Yq1AWUbggBpFuL/zne/84Efu+8gns2orra2tzR/42Q/c3dra2gz8rm2+TEn5D4yWMYhUc6jXqKDLWOlX8P8T7Y9K0BnpV6a5izpJBckQx3HUzbfc/NZPf/rTfzXcx37Xdd2urq7Ojo6O9osXL7a3t7W3njt37mxLS8upM2fOnDh16tTR7u7uLkvSVDhmhQFdXX+w7vTruE7weID9vxEBUyjhrpRS8t/+7d++uXDRwmWlLr9P/fqnPrpt27aXcPvL5/N4fPdxuVAJ0A1kK0m448AabIvY+3nOnDnzv/yVL99f6uv/uY/93NuPHj16iPL2TxG0txHuofWfUkrefMvNb/293/u9vy717z9+/PiRD37gg3eiMcRHY4mLXwft3DMJHdKUATXXCYsdScI8H0uuaVlTO2DMSiTdqflnZtPMuddcfc2t6zesv37cuHGTBnPcyufz+d27d299+aWXn9q6devTnZ2dnaZ5gqi/VOsxwzgVs0YTBZ7CofqtpW7Ix2vWrrnqT//0Tz8/GGX9H//xH397/4/v/19Ylvl83nNd19X3utzw34byxHOGsVzhsJiQgJnByIKHY+KdifYBgRXuo4BoL5QUh+9P+g62mGEktCXjYyKZW2TxiZ6T4DhxIqAdBKN0CNT/KlAfK6RwLyiRpYFwj3hJY5UUtjeZP3/+kutvuP7u9evXXzdUZCDEpEmTpt96663vvvXWW9996tSpo88+8+yDzz333MOXL1++HKhtQ4Gntr2AxAg8kgtPe6DjzhE/9+B57DsN1T8xH/JiEjvq92UzUAiZy+UUULh60JYBqtxtbS0hgaXJQid21H3p0qWrPvihD34iS/LyM7//mV9ra2trDcpUAaWnNCQONKr3EwImJgsARZHuSik1f/78JTfceMNd69evv34U9quwfyF7Ge3rqx8mJU+VpjZHqEdxfVwhrZSjRsLY7ziOU1tb21BbW9swbdq02cRa0D937tzZo0eO7jt0+NAbB/Yf2HX06NEDruvmoaUMINclULlL13W1cj3iB0zYy0SSp8IxwUC4m07GUTZmUshshEa6/olyFYAcEiJIwKmU0oppH3i4S8taCyryBZHjJnKdhD93/3OOUhm1H7120MbMAiZd1x7phrFdUsFUKneLkkpl2QfQU9CHWgbtW5d9mFcFzenh6SV8QgBca5iHJSEfTmTtjNfX2FbGkhhdYcV0LpdzMMmOg4U24j2Xy+XWr19/7Vve8pZ3zps/b+mQkRi5XG716tWbV69evfkj933k1195+ZWnHnvssR/t3bv3dSrdDLXNFeDkAqjryGmGoB5h8lQfVhL4nMREx8RahawvgngPiXZdf1dfffXNg1XWW7ZsuemhBx/6HmFnhhN0+47jyEDZ7sOy1FY9OCEtzHthULmT/u1sK8MYTHKXiXcm2plwH2Nke6kI8LTkO1vMMAqi1wgSHm8gkKdgzG4GbygI/1XJq6ySkwYhUQ4IXpHg325T5iqT37FJ3e44jlq9evWW2++4471z581dYtspDSWmTZ8++z3ve+/H7377PR9+5ulnHnj0kUe+297efl77hyaQgaRiDVnMQC9YEzkYFk1CUi5c7jGrgf5KyKpPSdHv8xT6nUuYeBQl3RNUY8OWMil8mhX1WmNj4/jf+K3f/AvlOE5Wberzn//Xv3n99ddf1bYDerOObRU04YbzQxj8941EeoL3rla7OqtXr958+x13vG8M9Kuwvbiu68H5RIDElsDaSBL9Kpaol/Jvx0kHqboYFfOUlHLCxIlTJ0ycOHXdhvXXCyFEV1fXpX379r3++o4dL+7YvuOFCxcutGsLGWAtE/EAhslug3r0QBBOIv9g05ggKcsfy2mXsC8IKTNp88pRmkiKJaslyDwB7GWktpTR7VMQp48pctUUBELtMjr/KieT9qgDTdoaCBLuOsGsJdgY6Wem/CN6HPezad9CXYnuhMRfYBsT1mUwpmMPdwly5UhgXRVenyYNMT9osMqg8huJBP/+yN84EAhvmGzHZC4m4EEQUeZyOeeqTVfddPc993x48uTJ04fTHFJWXl5x9bXX3Hb1tdfcdvjQ4TcfeOCBbz337LM/FULkRTSnggDrWqXrGPZVXZawrsF87oO1CPZu9wXKZ6Vth6h2jfqvLYktrienrKzMuWrTphsGq/yXLV++bty4cY3t7e3tlOAJq9Edx4FiHXjziP4Ck6cKtP6TKC8CgzHkZC+T70yyM+E+hsl23/cnp2i4zabPZdKdUdxYKAsl38kPiPhxRvdfsc0YO2JlQxo4jqOQmlqkPApu9G6nSHb8vOM4ctny5evvvffej81smjl/pJRZZWVl9a233fruG2+68Z7HH3vsBw89+NC3Ll261BEQgkpK6aYl3JHaXSdyC5On4mR0mshN6zedcLQ8OzWuFCKXyzmYVINqVkSwmU5S2Px9yYSg6Ai386uf/NU/HD9+fGbH3p968qlHvvud73wFKttF1BMbJ72Nke02KxlK1Y6sI2KE/IoVK9bf+857PzazqWms9quQoBf9fu5hcmJg9QPVdD6engwBkJDQpMj2XC7nZHZqZBigqqqqZvXq1VtWr1695YMf8n/94IEDu1984cWfvvzyy09evnz5ElS5w2S3SikfkO8Rlbvrup72cDeNCSaPfVOS6Ii1lJAZKdwdrHD3gZoTEnyQvMN5YPS4kGgpo/8fQbxblbLKcTK5fk3QBuQ6Tr6OSU6jwt1GuOvryWodi08o6JMHjuP4mITVgSOcwFSTsTh5KvaU16edgvcnLqyJJJOmk58K2Q0ZA4KaeMf3hM2MchzHWbx48cqfef/7PzGzKeqrPhwxd97cxZ/4lU/84Tvf9c6Pfud/v/PFp5966hHf9/NAfR1RYAf1GlNkgzr3tf+4TnhM7Gt8ET+JYE30bktui04dhPWi62nxksUrx40bN3HQ9gdKqQ0bN1735BNPPBBP43Olfwf9RT8mVe6gfP0ElTvsN2H/guMKgzGUJDAT70y0M+E+ysh2E9mdhmQ3vR+T7/o7TL+DSXdGcXSbkTiLkLYiqn7HBJvAvAoXbYkX1DKU3YQ+ikJEE0iCxXCS76qkPNsJRbucMmXKzPe8770fX758+YaRWnZlZWXlt99xx3uvufba23/wve//97PPPvuwUspVSgnidEZEsU1xKzrxoyZicPJURA5a/YxRwjMjQZgVmSGl1JYy2lrCI6xljPYRFNkOyCZlOEofU5G9693v/tjKVauuyqoNnDhx4ujf/e3ffuZKULA/IaImbsCNyoORJkkqTAytkrx2p0ydMvN97/uZjy9fsXzjGOlXmNwQ2LopuIcKXIGTQyPSJJYzwJKYMuaFnCFBONw2RnLBwoUrFixcuOI973vvL77w/As/ffSRR75z5syZU4BY16S7D08pgCSqOvGhR40JSd7maXJXZGVE58QtZfxAOQvJpjB5ICD5TORdIuGedL3kOK8yt5TRxBlMUBwmhoXWMlQfE8FJOSPh7mQTFJb9p7AUIE4jKuigHrUYARLvAivckS0VHE/w8/g9PuLZBUp2SQYWKeKWyt+B7GJiZDtUvsPHdXV19T/zs+//xObNm28ZaePStGnTmn71k7/6R3fedefP/PcXv/hPO1/f+Srql0onagaBFBN8ZB0Us5Sx7HOEITcLmQTdkiw1rK9NmzbfMNjluXnzphuffeaZh0H/iAXTtE2WHrt158FlC8c/SuWO8hSFZUqdsmVbGcZwIIWZfGeS3QQm3EdOA9w6UKLdQKBPDj4/RrwXklyVwSD3MFFCKUIuEYQTJCElZbMQVcAz317yClMyVLhrGxPKvgQTUil8p0nCvaysrOy2229791vf9rafzeVyZaOhDGtraxs++OEP/frmq7e85atf/so/nT59+nigpnXpdhxLOBtRuQd3XkC6hx6xJnIQWTApU4JHSvmWpRoXWspodaBWskJiDSYWNZDSIi3ZBK0lVq5cueEd977jI1ldX3d3d9ef/PGf/Hp3d/dlEHfywMZUomhChGyybcQNiaQdi3Kx7I633vGet9155wfGWL8yBXHDv5FtE+xTsF/heUkHeKikhGRywrC+MlIUD2dUVFRU3XjTjXdff8P1d774wguP/uD7P/jyuXPnml3XVUHn9yD5ok+7YLU7VribTh8kzD+ReUfIrBTuKlRIA3WnQKfEKIWnDDyhYz8tSclvIVvheBFNmpkRYa3nE0y4a4JdSqksxuVWO7SYD39Gq1VQf5oolFqhGzLucfLQR6cyBbKVScMHUj7tpLrdFHSxnXKgAoJQKa3JdmxZ4jiOWrly5Yb7PvbR32poaJgwksekefPmLf6zP//z//fUk08++IX//MI/nD9//ryuR0i2QxsZ3E+RElsCCyghrtjDUW1aGE7lwfk9lhME2sEFdRUq3HO5nLN+w/rrBrscl69YsaGmpqbm0qVLl6JDVTzvM+hHsOtQ5RrzcsenQvTpEegyKIafIx6DuTpWvQ+w7EYrmHAfRjAR3FmR7fjz0pLurHJnFDiICmoTkeb/EMqvKx8hebVV+roKNwPC8zyBbBZixzwxyWVIVKcIWww5efLkGR/56Ed/e/ac2YvFKFw5z1+wYMXv/cFnPvedb//vfzz91FMPGEj22IYaFivynw4VgwGJYSQHLUlTFZXoMVQnZuePK5GljKeJNSmlh5Ikwl2VDxNoJSRMNdrJTJgwYfIv/vIv/YHIMO/DZ//lX/7s+LFjhyDRHmzgQ3WnaQw0+PLGrGQI4iRGuk+ZOnXGx37uY78ze86csdqvwjJ2XReSYAL2J3ElkCX7u5QHT1aQpK5hXDPa+YwqD/diur1Sass119y+4aqrbnrgJz/5+sMPPvTtnp6eXq12B4R7RN1OnX6x5BApKNGwEJl5uKuAnIXexb4eh6A6Gvd1aMMiCFsKdJ2CIlptBHykTWbUHvWpG0i4B787YoUWjIVGhTuuS3wiLjMPdyElqL/IXBR8r4+IV6MKGhKCmDwUIBGkQa2r30OtESRKmCtS+PgnqaYdZCWjSd3c3ffc84E7777rQ6MpX9L1N9741rXr11/9uX/57F888/TTj+pEzgY7sthpWwFOIdjsZNC6LlU/tZ0+RLYyzpy5cxdOnjJlxmDXS66srHzturVbXnzhxcchsY4Co1pEodueUekO7Xq0pRbMt6LJdnxqxKCEZzCGHXnM5Hu6chrtYMJ9mGAoyXb4uUy6MwY4eBbxX+zHqRGRcmUhywr3DDbNkWOeMMGjgPYlCUnOSFIK+rWvXbfumg986IOfqqioqBrN5VleXl75sx/8wCcXLV68+n++8pV/vHz58mWCcI+Q7QFRGOlTWo0Ljujj5JvUpjxGNhFqt5iqKpNxQUjt4Q7tJKC1DLSOIO0jCAWksCVK1cGfXC6X+/gv//If1NXVNWRVzz+5/yffeurJpx4C6ksZHFtX6NqwKsukbo/lN7DYyITPr9+w/roPffgjv1FROeb7Fba7EpbkxNBWJuLlbgr0wGTDMOkwFRAZzR7uaVFWVlb+9ne8474NGzbe8MUvfOGvjx07dlDbyVDWMijXQ2RsAHNRjNQy2ZBA0jarhYNSTkjYAp9opZSCxG2Sj3HMw93g2S0MpB3p3x4Z7zM6caGAwj34/Z6I57CAidipOtSEvXIcRwARsMx6jtIKdx0ncRzHD0QHfnAaS4EAkA6U6PWSIALmlLQ9rFvoQ52wjpY233ZTgIkK1gJle0jcYuI9l8s5VVVVlb/wi//n91evWbNlNI5HdXV1DZ/+/d/7m3Xr133v85/7/F97ly9fRnYnwkCUw35KKbDDNTJes1j6qnGdRpxcCz3d169ff+1Qld+69euvfeXlV54CQhwHW8ogAl6CoFVM6Y7I9rBstd0MtRZkkp0xUknlsUzAjyWCHYMJ92GA4UC2w89n0p0xVGOxsCdZlYZ7RskmQ6WTvMEEj0JErWSkxd5DGbynNfHhvO2uOz942+23v28sleuGjRtumD5j+ux//ezn/qilpeUMVCvC8oSbNP04IN+1GldQCW1hnzEoBG3+7RHSPaOeLXO5nNJEp1a2B8e4w82ZLWmq5Xh2jGTvd6/pb4/vfu97fmHBwgUrsqrbffv27frSF7/4TwQZRvq3C1oFl0S4G0l2TZzc8/a3f/j2t97xM9yvIqpQo4WZDmoFBJow9SlYR4bgjrL4uCsm3K9gxswZcz/9md//7De+9vXPPfP00w/CZLZ6YAB/ewHRCceFYOkZOdVjnYdw4CqjnKkCcNxQIR0q3LF1hSHZL7UPgG0wiXSVRBBSRvINZOXhHiXDwxwJXr+kXYJ7Y9JU7OGO7ej046wWn5oUDOpPK3MlYArhqQSbz7f+yIgvtUh34CiWx0hcsVi0nnRISJhL+YFHiPZcLufU1dXV/eqvffLP5y9YsHy0j0e333HHOxcsWLDsj//oj3/95IkTxwm7v4hNUPBYB1IEUln7aK4xnkZBdZY+qX2AwE7m+qEqt5WrVm2urKys7Orq6oLrNs/zHP13ELDSY2A4FsJglcHLXYLx3TedDtEFrP9gH3fGSCSdxwL5PpZJdggm3EcQsibb4fdg0p3BGEaDNxdCRtD7AGIBK7HiU9BJHsMNP1LryLKysvKf/eAHfn3d+vU3jMWynT59+pz/73d/5x8//7nP/eHRI0f3i3hwSWJyEFhiaDWuJqojx/MTyMG4jy+xwcuSHAwS0jkBARPxaYaWMgGvEbGUQZtXoQkZgx9qhIBfvWbNlltvu+3dWdXpxYsX2//hb//u067r5uHJEOD5De1kJLWBNNkxISsAx0SclJeXl3/4vo/85oaNG2/kftXfr2yBLBTEgmbini05J25nhqBVxGtfN0WeWcCmI5cr+9BHPvypGTNnzP32N7/1b1JKFyZV1VWCFe4o2aZPJO4mbaYw4Z4V466UjCjcEdGkFdKewbJCIkuZ2HqHCDgmWVWQlkdZBVX1d2iiHY3foYc7XE/ga1SAiaQC9vr1rBaWQOEe1pmuP111JrI9Mt1dqS+Yq4NS5RrrWxDEO8xvZAi2SKRup8h3x2Aro2rr6mp/7Tc+9Zdz585dMlbGo/kLFiz5/P/712/+/qd/7xOv79ixjbAnC+uJ8OeP1Re1FiOEEIoIJkUCZKYgey6XU1OnTp0xfcaMOUNVZpWVlVXLli9ft2P79hd93xdIMKH0uB2Q7h7sR0FfMqrcifwHVPLU2Ckg5toZI5TPOEZwcLNG0/UwgrUvF8HQIq26fbDIdvh9kHRnlTtjsJqeXriaFlAwcxovsUo/Xeoj0uiYLN4QprKS0RvlioqKyvt+7mO/t2Tp0nVjuc7qGhrG//pv/MZff/6zn/vDA/v374Lladh0Y9IlTEQHjudLgriQJksZi92Akiojr1YptKWM57quBFYynud5kjiCHG6uKGuPBMJdKqXkpEmTpn/ovo/8Vlbtzfd977P//M9/dP78+RacPA+qVbHCnbApEUDsRvsuE5tux3GcysrKyl/4+C9+ZumyZRu4X13pV1QOEMKmQQexBFAtegaP6QhhYiKzKIJTSiV5norjpltueUddfX3jf3/hv/6mr6+vLwiEYKU7DsaR+USS5iIYvMoq90u/djwklqixCdqSYKW7QJYy1NifpGyPXLMpgaZysmmPyrmSNFYEdjJCCE9KqYL+5CGrOkxMwmtU+pQSINtl1jkRMDGoxwVcnxTRjm1HwFrWJ+b10E4G2IxROV1Cgp2aMwh1u6ISbZsSbkP/9oqKiopf+sQn/mTO3LlLxtp4VVdf3/h3//gPX/zzP/nT337i8ccfhnUA5w9cr2jtZlqvCFNQJOGkVEQkoU8kOI7jrF2/7tqhrqN169dft2vnzpeDdVuobPc8T9sx+Z7neY7jKODnLuGJH8sJkTCBKk6eCvsSk+yM0bkLHxkkPJPrhYEJ9+HZ2YaUbIffm4Z0ZzBAmylUgQ49wmObTch84M22ELzaymDsiRydjdOmpJc2tPJQONFZeUV55c/9wv/5zMJFC1dzCQtRWVVV8yuf/OSff/6zn/3M/n37dttyGBCKXA9sRGLkNCZmkD8otpSJ+RtnZykjKUsZfcTYJzzcI17NppwBpsSpZWVl5R/7P7/we9XV1bVZ1eN3vv3tL+zauWsrPH6ON4uw34DrMPWjGOFuspBxHEdVVlZWfvwTv/zHixYvXsO9Kt6vcNmj7hFaysAkj9AeQETVdMJClMRU7yjgyEeyDNiwceONUkr5xf/8wl+5/YNDxFJGB+Uoux+KcDed7IkkTc1OIA2/V5O2HmWfEPwtKJIJrolQgnKryp2yrcAErFJKKpmVpUyonvdFQLYLIRSwkhGEVR2+NmVQ6cOgcUb9KUxEir/fD+ZdFQSAYFmT3vqgTfpY6U6tuYTFHpE64UDZyBgCTqkSceZyOeeDH/nwry9esnjMrtHKy8sr/vjP/vQfc2Vlv/Pwgw/+EM4XYB7wYT8k7BbjuaYIlTtlIUcJI0yJuFevWXvNUJfXilUrN5WVlZWB05Za2R7mOgBkO3WDQUeBrGUipwmwhRgYI322lWGMkb35sQQiZdZgfyejMDDhPvwJzMlD/f1sL8MYYBuCCgU/zZHgKLEeUTYggpHXVqWdYAVc5EZ9LwiS0JKwSymlVFlZWdmH77vv/1u4aMFqrqsrqKgsr/rlX/nlP/3nf/in3zly5MgB0yYb8TkRRS5UhYsoqQs35aR6yqSsIhwNSkRl+JSljBf4eerrgOpin7IcgJtXStmu2+M73/2uX2hqmrkgqza3Y/v2F+7/0Y//hyBDJFRM24gVk/+yxUrG0Sq3srKy8o/9ws9/etHiRWu4X9H96ujRoweIthNtlleqwdNtEwazcJ+yJCKOJYjWz/V/KdeRCes3rL/hUmfnxW9945v/qsc5z/O02t0D81EsGJdEuMPgr64vKfxM6iNIOI4V7kqT7pSyM/hbYO9vHawzXCNJvKZMzKikUplcv1Shwh0Gq7TS3Rf9qm4JcpAIvL6wJL0N7zPrT9LHwRLowR/WqyHAga1H4ERKrXd9EwmPE3ai5i0M3v/Geoe2V1RSZ8dxnBtuuvGuLVdvuW2sj1NKSefjv/Tx33z8pz99IJ/P9xjWZDDxbew52KQTLJ+MAVxsVQbXA+MnjJ80e86sxUNdVzU11fULFy1c+cbeN15zXdcPfiMk3rWbjIevVfdxrXzX8y5q97qfSKRw9w3kICveGWN4787k+LCfX7gIhpSI3MDXwRgjbR0/9qnXgYINqdlFLGkaL64ymbSpDZyyecISnqA6sZO6993v+sVly5dt5JKNo7KqquaXfvUTfzpp8uQpOhGWVpvBe9PNkFRL2ZSBBFE4OOrBfoW7JoydXC6nwN8K/Q2TuOlyiD2H/g6Veus3brjhmuuuvTOremtpaTn9n//2H3+BAh3SQL6blG2K2nAbFO2xI+Xvff/7fnnFyhWbuBeZ+9XESZOmEH0Jtzll62O4T6H+JXFfNPlnc63Ycf2NN9x9w0033qX7P55TTPVkSFJLWmpcsZTJKmlqfOzVQTSTd4JAIlgbUUcFFxLer8g8HhmN8TrGQSU5pQKjlsC9sgXypZJZJ01VNgsZ5PGNrV8EOrEWs3tDXxkjDQVhKUQ41whsV4LmFqOFHL7Nmj1r3nve996P8ygkRF9fX+8f/P5nfq2vr68Pr4sNdRXWl2HOj1ngmbzcUdDWmDB99erVWzLLY1AgVq9ZczXOD0H1WT03moJVRPAKnxYxlTk3WgaDMSLAG4HhR3htBSTk5OHwm+DvYL92RiFNB93DNiWoI+IC+CD6UcT+j5ZR8a20twSv2AhBa0vsdN2NN7z9qs2bbuMyNd/q6uvHf/wTv/Qn1TXV1TbSHRFOjoFkkilJQGozFPIcWVyn6E+aCglPTKLDv5WFYFfE+8PHU6dNbXrP+973q1nVV18+3/f/Pvf5P7506VIntRlHj4XtGDlFjgR14ZhsZBzHcW56yy33brnmmju4/yT3q6rqqmoD6Z4qmEUlnETKQ2tQUhOEXCfJt3e+592/OHvOnEU4IEKQ7Y6FZE8KlighsqkPKUPCVposP0yWMDBQJ6Lez5HEjQTxLmxqZ0S8h6RXNtcfJ8jhGJdCgR+z2KCSYWf1+/2opYwighY2UlCiehK4Hgny3MT7C0zeY6Jd0Dl0FKFux2sCGIRyysrKch/52Ed/K1dWVs5jkBB/9zd/+0d79+zZYdmfC1zBVJ0SbUQQeWcUpXCn8u3A8WzlmtVXD5fyWrF61RbTXEoErxRlcWU5MRLrX0SZS9sajMFgMJhwZzAYo4dZT6E2t70HqtoRCY8hYHJFLvkSB/z65X8Sb+hsSZ4okmPBwgUr33rn2z7CJZqMadOnz/nAhz/0KahgxonNbMQgTrBFbLyVhRyMbvRkVgr3/qSpmDwH5KeDVOtGoh2/R5P4lZWVlR+6777fKa8or8yqrr7+1a/987Gjx/YnXa3eJIq4IpH01keELvbbDa9z8ZIlq+55x9s/xr0mXb/64Ic//CnLqRHyMZWw1tCnTEGsGIHItZEMx3FyH/zIh36jvLy8nFK5m5TtMAgC8lSYkkNnVhsB4RxLWGqBVSFNkX2YeE+wGiHzXMiMTlwQpLmxLEz9xERIRsbMDOcosrzM9SaxAhdysQkTRKxeCVLeOH9QSYJNSXJx0An2mRtuuvGuplmzFvLoI8S3v/mt/37koYd/gE7P+mB/kjTnizS5FRKsZWBQRGJbmdra2vp58+evGC5l1tDQMGH2nDmLCKtChdc1plMjhkTEsYCFiPrpJ/YrBoPBGE5gwn3oCMoNfD2M0VL9IqpijxmuU39CxTr4O5YklVC7+57n+ZwzNSvigN7cYZsZgihUjuOo+oaG8e/92fd/arhZKfi+7/X19fW6rpsfbmW+dt2662646cZ7ILkKlODQZsGhThcY/NlNCiNjYsHsjutLia6DItOTCHZF2MiE5XTvu9/1S1OmTpmVVR298NzzDz//7LMPEWNcEkEGN9/CltyRINvDW0Nj47gP3vfh/4/7VXqsWbf2uhtvvukeeEqEIN2dBCsZUwJKZfLJjjwneZmdFlOnTZt90y0332s6OWUINlLkOlaMhvWT2WYKCKMpKxlDos0IWQfIO5KEEnEltdG+wkTMqozGeP21VL8gvPVjNyoXB57PZFCq2cxR/ScULCQp9lWP1YGB/JOGr8P/RyYQiNTJB9vJKWOA0HEcVVNbU3PXPXd/eDj0e8/z3Hw+36uTuAw2tr7yynNf+Pf/+EdEtBtP6OL6QgESgfpqKv92fBKFIrBXrFq5qRRj2OVLl9pKVXYrV6+6Gp+iSFhrkmODzbkJ9gXiNAFPnAwGY9iDk6YOL6Jr2NnJwN+jk6dKKbcywc7QZBNMaIOS28DFUOh3rIl0mBgHebdLimAPkur4SilWuA/CcIR2/oI4Fq4oi5l73/XOj9fV1Y0bqh/e09PTdfzYsb2nTpw62NLSfKzt/PmzlzovXejt7e3WTUYppaqrq+vq6uvHT5w0ccaUqVPnNs2atXjS5ElNQ/W7337vvR/bv2/fjpMnTh6FuQrwhk93G90nPM/z0XuxtYCyJejCBFFWrSlImuoFSVJlkDArTJwK+j2pKEPkVGSjtn7jhpvXrl93Y1Z1c+L48YPf/NrXP4tsrWyb8QhJAq+B8HC1nRoJAy7ve//P/Gp9fT33qwJxzzve8bF9b76549TJU0eJJNywXnSyW9/rP0YVS4QXBEyUgTAhyXkhsxG29Pb2dh3Yt/8lodujEDjHiS8iz/ff9f88x8nlcuXlFeVVVZVVtTW1tY21dbXjcrlc2VBPPLfcdut7XnrhxUc6OzsvBn3HF0GSyeB0GxwbI2MDofiNEUAiKxN3s72LsBDt1GM/KZmmoIl30/fSZvAlv/z+cvZ931dKSd/3I7/F8zz9Y33btVEEHK7X7LZg0hSsEBZLoMh6SaB8HuCzfTimgCSPFHEriJwgkMglqxVZ8Ugqn4F+/qZbbnlHTW1t/WD27daWlmOnTp7a33K2+UhbW9uZjosX2y5fvtzpeV4+SLTpSylVeUVFTW1tbWNdfd34CRMmzJgyders6TNnLMhiXXnq5Mljf/lnf/Hbnue5eH7HuaJM/RLufURc7W6DMuVawGS7UkqtXL1qSymu+Zknnvq3m2+/9VNlZWUDPg24ctXKLT/50Y+/HCRHVY7jKNd1PRSg9sA86VkCWtQ45wedR+hky3jvSHVk3h8yGIzhBCbcGQxGQdALmbQbH7QxjhHvAdGGlezC8zy9wCLJ95dfevnZ7u7uyxIuTqWUynGklFI5Skmlj2NKqYLnZeCSrO11o+9RjlSOkqp/9yiBDa+U4HHDuHFT58ybW/KgUz6f7939+s5HA8JHeP27EN/zfd9zPc/zPU0G+Z7n+b7n+W7wp+/1/xNa7oTPAN97HacI/oWnBHwhREtz8ym8ySOsMIxk+9r1629avGzpxsFe6Xqe5+1/c9/W3Tt3PnP08JE9+Xw+TzIz4P0XL15s6+joaDt18uRBKV9/RkopGxobJi5ZtmzTyjWrb2xsbBzUoKdTliv/wEc+/Jv/+Dd/9xvCcGIEbSp0X/A0WS2Q8g5v5LCnbzyZnZJZ1V0ul1OIaPcB2X7l5IowH+GmbBSmTps2+8633/PzWf3uy5cvd37h3//zz/r6+npwnA/nnbDt+yg7AlgFFqsMddXmTbcsW7liE/erovvVb/3T3/79p/DUhIguERC7viZR4DUaLIFIxXu0fpXIot66uro6Xn35lR/q8V4TVv0Pr8wD8Dl8ekxXo7622rq6CZMmTZoxeeqU2TNmzlg0febMhblcrnww66uisrL6uhtvuOeRBx/6OqwTtB6QOKhPqLxJ2x8hRSb1EawSTKpNSMRRXuw4gGBLtmnye5e2oCSwJc9kjNcBW0C2a/caCUkyg1LVqAbGY6WUMpP68wWZ4FKYlO6YYCfsZQQgDAURwBO2OQ4S8MR6zGRdIrAVD8oVIh3HUeXl5WU33HTjPYMxn/R0d1/au3vP0/veeOOFjosd5+H4pMcmuD51XTff29vbdvHChfP+Cf8AeK83YeLEGQsXL1q3YtXKq6fPmDFvoL/t0qVLnX/8mT/8ZEdHx8XI+piYIywELgyi2BKoplG6U1Z/UimlKquqqhcsWrRmoHV2qbOztbe3t7OlueXgtBnTlw+0DMdPnDht+ozpc44fO35Ik+6IZJeYdEevyWAdKD3Pg8Xkg7IL+1Bw7+PyDyNaVwJZDAaDwYQ7g8EY+cR7oWojqDAEangffmTADki4yQY3T284Xt+xY9ue3bu3U37X8F5bUSAbC+0bbX2NsPZQjuM4M2fNWp4V4f7G7j1Puq7r6Vs+n3eDx+F9Pp/Xf+vHnuu6nud5+j2+fkyRMCmUxHDDaNsshKirq2u8467B9W33PM/buX3HEy89/8JPLl68eA4QTJhYijQ1lNwsvMi2820tLz3/wk9eefGlBxcuXrT+muuve+f4CROmD9b1zGxqWnDTLbfc+9ijj37HwmtCNa7neZ7SZDuuOHR0VxEKOEROZSX+lBIr3OFpFV1nSimo1o8F9yAZoZSSlZWV1e/92ff/ZlbKXN/3/f/50lf+trWl5TRqR7FkzgbSPfbbLScPSKuM+oaGcXff+46f5341oH41/8Zbbr738Ud/+l2qrsDv9b3+xqkQseubxkCbR7XmWzKcg0nLNRjAgvc+Cr6iedm/eOFCy8ULF1oPHTy4Q0opy8rKKmbPnbN8ybJlm+ctmL9usOyMtlx7zVuffOzx7/b29vaAeV+B6xAifvInKZFkcIInKxN3YfMjlgaiHY8NmqAmo3fEZwjC8xh/b4yUzQJK9SeGBGR7SLQTyWEFFWCwKMwjpHtG9Sds9ZdAsMe83CERi8cZ05xOELn4hBSZAwBblVEJX+Gcs2bd2mvqGxrGZ7o/8Dxv985dj7++fccjvT093XDcRSda8Xjlwb812e55nn/2zJljp0+dOvrkY49/b/KUKU2br7n6bRs2brgpV1ZWXszc/nd/9defPnbs2CHfDEGw8KbIOuyTwiJWoXIbkHl2oE3gsuXLNpRinXP+3LmjSinZ2ty8vxSEuxBCrFy9esvJEyePaDLdcRzpui5WuIdEe3C94Z6OINsjxLuIBq6o8YNJdgaDwYQ7g8EY1cS7AEe/pclmBi9YtbodqAkFIDliC15sLROQjXpB60kppeu6npRSuK4rgyPo0nVduFGKrOr0a8F7leu6vlLKk/0fLoHlhQeU+H6Wqzuo/vEAw6D/Dsh0DxDrekPiua7rg9cjn4EJd4LNlZQ/IqXIxRsIx3HkrW+944NVVVW1g9XuTp44se/RBx/+UmtLy0lMKiHrAZIMNagOpe/70vM8/829b7xyYN/+19Zt3PCWa6679l3FbOqKwW1vu+P921/b9kxrS+tZYbCVgf0IqD7h+0w2QNKkbu8n0zJLKSj0cfZA4R5pl0qpKIuN2iYkqQDxIO6+9x0fHz9h/NSs6uKxRx799u6dO18mNuEC5XU2DQmS6kfRLhX32gdJcOVdb7/7vurqau5XA+1Xb73j/Tu2vfZMa2trMySZMeEOrEsg0RIhBDFpgq2BkMI9a8I9Mk96nieQwt1DhLs12ArngL6+vp6D+w+8dvjgoe21dbXj1m3ceMfKVStvUI6T6d6hpqamfsWqlZu2b3vtWSGEJ/rzTfnoxBsVGY4p3NF8pQbBj8T4GBPtkMQV9IkLk0cx/gwysGcadzK+fqxStSnAbYS7adzMim8XCcltJaovE9luqzdhI+JF3F6GXJtZgjl63idPt+m/r9qy+ZYs+293V3fHU489/l/NZ88eMZDVkcAtPpEDSXZwH3nt1MmTh7/zzW997oEf3//VG26+6R3X33jDPWUFzCVf+e8vffblF196Gv4GknFHYy1cm0Ci15DsVhpOJtgS3ZKPl69cubkUddN27vxRKaVsbWk9UKr6XrZi+aZHHnzom0iE48GAgt57UYFqTbaDx3CMg3ZMbCvDYDCYcGcwGAyCFPDRJkMClQJOjBq5xwp3ceXIvy+l9F3X9YMNebgpcV1XCiE84ugvtYELyXlA2mt1vQceQ4W99IWfZXH5WOGjleqaTIebEU28A5V7eI83LQSfCQlaX5j9RLFSDiY6UzObmhasWbvmhsFqT88//ex3X3rhhZ+4ruthUokil4TB85fa1AdBIBUEWPpeefGlhw4dOPj63fe+4xMTJ02cmfX1lZeXV9719nvu++p/f/lvfd/3HccJfz+6Bqz6xPUXU7slHNfPLKGelKGlTEiaQfKdIgLxZgl35Q1XXXXbkmVLr8qqHva98eb2B+//yVcJQjNGvgf9yJZaIqZCNSXcBGS7mjV79qL1GzfezP2qNP3qzrffc9//fOnLfyfMDgH6GDvFuQiC0FKYZCcU7iLjyQLfe5hsR8pRU0OV4ORMWIdBMEx0dnS2PfvkU9/cteP1J265/daPTp02bX6W9bV63drrd+54/XlQL/rCBLDQwoxk6F1uSs4nMjpxIEV6oh35FMeIV5uHu4nkN3wHQV5nf/1Q6Q6sIcJqMgj40yQEFSK7AyPGQIWpbAmyPXYCIcV3Gp8jrILINmTyvsdJVKWUsqKysmrJ0qXrsirDnp6eS48++NDnLl640Azr2jBWCcPJHM9AumPy3bt44cL5H373e194/NFHv3f3299+36art9yaNOo+89TTD3/nW9/+b2RtIyjvdixmSOBwpSFZutFOhjiJoLDyvby8vHzJsqUlOVHbfr7tqJRS9nR3X+zs6GiurasbsMXbtOnT506cNGnq2TNnTmnBkiVhsofXn4YAl4/aONvKMBiMEQvFRcBgMLLj2a/8TbwB34zEFrHoxoDkswcfJ90g4N8EaQ1+T3AettQ3P6ZwD68b/Tafulb4uyERT30e2mhE7tHmQSYpc26547YPhhGRDG89vb3dP/jOd//pxeefv98FHjqgPrXNjr5FLHjA85H36Ftg4RP5TM/zvHOtrae+8dX/+fMD+w9sy/oafSHE6nXrrp89Z84iys+bsB6R4PixSdUWI5+oTZHMrg5lYMuEbZvwjbR4QjZPauaspgU33faWn82q/Nvb21u/9uWv/C0gnkPlsIl8pixWULAKcTrS5Nsakrh3vv2e+wT3qxL2q7XXz54zZxHsT6hf4TpQlPUPUreTNjOQPcjsmuLWCz5FtoM5BAdsjfMC4Q3v+74v2tvamn/4ne/9/d7de57Nsq4WLFq0pqKioiKoH0n5sSsU8YAkFcE5Zjm+xZKm4s6OSPMIWYvIdGm7Ee83En3k7wg80DO4flsiV1NiRCPJbig7KaXIrA4JNbuw1B9Vb2mJfePztteIwKYkyHlJnPYI55hFixevypWVlWdVhs8/9cxXOzs6Wm3lgUQ1MYGJgXz3ifV/+Hrb+baW//7Cf/31X//F//3kyZMnj5h+38EDB9/4p7//+z/Sc3sKCEsgHQf8TIERKiCiKL/9eF4dKRcuXrS6rLy8cqB109XdffHy5ctt+ntaW1oPlqrel69csdlkN4nXOCZrPcsYIASRTDhNn2IwGAwm3BkMxmhj2SP3BqIdSgd9lCjVtNn3MPkMSGcfkeiu4bFneR9FXhsX+EL4mUrcURABWsZQ15sYUABkvR8PHni+IWEUJg1JonbeggWr58yduzzrttXT3X35u9/81t8c3H9gh6k+A4LPhY/1ra+vz0QMRm7QKx9+fndXV9ePv/f9z+3dtfu5wehLd9x954cx2Q7Ip9hjgpCi1FLStMmTtt3+ACFlv6WMJsz1Y/C3iYCPke61tbX197zz3l9RSjlZ/FbXdd2vfvFLf9XR0dFu87+GFisG4t3UjQSx8Y5sSB3HkYuWLFk7b8H8ldyvStyv7nrbh6hAFtHHqECIMdmdtFCMWc631IkoW8AW2Y7hucGDaniTzYLruvmnHnv8f/a98eaLWV1bLpcrmzt/3nLTuGZLQkgFhkF9iGzGuPjJDkSk2khzSKonfpWBrJci7lgTJ2HFoFjKJJLoKRH7jCyZNcJCRtrqzxTwKODrTPUbO2GICX+ybISwKd6FlFLOXzA/s7XasSNHXjt75swBggCFeZpi+wAT8Y72AZ6BfI9YKO5/c9/OP/r07//8/T/44Vd93/fgj7jQfuH8X/zJn36qp7vfU95wAtRovWUSEaGgBxkAMZ2CojzcMem+fNXKq0tRP22t547AbtTa3LK/VHW/fOXKzZa5UqWdN9HzVN4ESQQWC+pgDAaDMdhgSxkGg1FSDgBsGmM+q+LKsT9BHDeNJFXS3s6BDYX+bF9K6QkhFPRjNy204KaF2KAKtIEyZu3RCX6ChHrS87Ii3CNBB6tyn1LxY4U7TETleR7c8ODNAvRHlIayJI8q33DzTe/OulH19fX1fO9b//v3p06ePEip/amNU4JfPancD/z6lVLKD8g43/d9pf9rPp/3H/7JA19QjpNbvHTJpiyveeGiRavnzp+//NCBA7sFsJShknhRERND8jlFW8morPM7SkcXJpEoFV8XSqQc6a933H3n/6mrr5+Q1Q/9yQ9/9F9Hjxx5M4EEEJ7nCVPyVNPejyKgDBtTdesdt/8M96vSY8GiRavnLZi/7OD+A3scx/GFEIoiUrSVmABJLJFPskrHGGZFtscV7qZkgyYfdzgniyuJYXWSOk/1d049H+vXQkuXZx5/4msTJ02clVUC3Dnz5i3f/+a+7cDeRnqeJ4UQPpW/1TiuQRI1qywVgJDFhJugFdGQPMe5BISNzMPEO/G6yfN80DzcRULiUPychXwenA4lyPrDhB9ZBwlFGisDy/tsfKFE3xez/zMEKSJ/z5o7Z1FWY+ubu/c+abLzSErwTCR6jtlhJdjMeCC42POtr3/j317btu2FT/zar/3J+AnjJ7l5N/9Xf/4Xv9V89uxp+F5Lkmnh40QtIHeJviaqf9lgCwoSpLvM5XLO0mXLNpaifs6fO3cE/tb28+ePeZ6XV0oNmAtqmj1rcX19/fjz58+3Wk5+RbzcqVNi2sOdsJYpyFaGt+IMBoMJdwaDMTrYdb3ySUfCxxLf6M0C9GSFC/OAJPaklEoEXu36cfC14fMpNoTUxgUu7jy46HNdN/IY+rv7vpdl0lTPoD70Lep21+LfrjcsJl9sWJ8Ske7Ywz26eZszZ2nT7FmLs25mD/zwR/8KSUHqWhFBaEx+hTe0xOYnQgo6jgM3kDKfz4uH7//Jf9bW1jTOaGrK9Npvesst7zpy6NAe/TuCvqTbv9SPQZ+JqSpNmxvyNZWtwh3WB06USuUXwNW27qqNb50zb96qrMp7x7bXnn7u6Wfux5tv08Y8wdTcdtwfb7wjiR3nzZ+/fPbcOUu5X2WDG2+5+V1HDh3eK9Apz+D3eAEJD5N0kjlATIo9RPRmOv9aLGRihJQlaaoPk1yCuUEnLBVBomPhOI6eq2U+n+979omnvnbPu9/521lc38ymmQv7kzn3z/Gep2MAUZ9lSDra4iAZ5kzVHuZGkt1Elhtet46lBnW88fVBEojbLGLCwTAhuXSiBU129Rcn2YVZuW57DY+FOoAVy3dhOw2F12i4DAh/d2HLHaAxderUpizKr7Oz81x7W9sp6trwdeKTsFBkkzCmJdktRsa+3Tt3bfudT/3GBz/1//32Xz7+05/ev3vnzteIk0AmdXtsmiNO8EbmPKpuTMmLKcs/wk5GzZ0/b0V1TU1dKeqo/fz5o7B9eZ7X13bu/LEJkybOK0Hfl8tXrdz83NPP/ARbyuCEqdDLnUqeakgK7ANSXWDRFm537OPOYDCYcGeYNk8bpJRbg8mi2ff9ycPlt0kpm+Hv5Npi4AU0TPgFF0SAhAJ7Lj+WYR7eQxVb8Lfe+PsBwRg+pn4DIvvhBsbkIyqVUi4mJTXRrpQKH3ueJ/uFj6VfzPnCF+DIvw+JMNNNeyRTnvT6M4QQ+p7cIGu1YBD4MG4q8P5ty7VX3yVEtovaF599/kcH9x/YgRX9Ju96KshAcYMGQloppXxACvpB4lIfkN2it7e37/7v//BfP/ixj/xJTW1tY1bXvmTZkg1Tp01rOnP69HHNUyOiiUqcGtkEWdRUtFNmJvXpQ8JdmIhqtLmN/JBpM6Yv3HT15rdn1d7Onjl77Hvf/t9/JZRuMRITEO/CpvY27EtJb2m40b7uphvePhj96sC+/WOyXy1eumTDlKlTms6cPnMcXIse31T/MO8JnKAzBakbT7wohMyqT5kUogUo3CNJs5HCXQEyXkDbN026Synl2TNnDp04dmzPzFlNy0p9hVOmTZ0dkOThxB4E4SNkpKlzkcNbZvURt4uxKZRLQSBTljIm8j36ntJffyA9xzefIopTEPXUNfXfZHb9ScRFGKb1j0ihao+cXEjhAZ5IvkfYXZrsJQODGrlcLtfQ2DAxi/I739p6VJ9eNSwifCLBeBpQSncPBxIJUt7zPM9ra2s7/we/++lfzOfzeSonk+Fe4KToPs2yx+rJRrZbArOSSnKvlJIrVq3cXIr66unp6bzUeakVNHbp+74439p6aMKkCfNK0QaWr1yx6YVnn3vAkDRVKaW8pDKAuQc8z8M2Sj5uY6Dd+4Zk06x4ZzAYQw72cB86AnsrXw9jtJHuiOSmOKiY/QJOngpJLEtit5h9ii1RauAhDO8jCf1gAkCLTQtQu16h3Et9wwp3k6od/va0Hu6Uap5SPVoUPCEaxzVOWrhk8fosE+edPHFy/wvPPvcDg6+0a0nYmO/r63P7+vr0vfabzgeIvdeU+JH4bt/zPK+zs7P9wR//5D+yTvR49XXX3AWSoipDQirKK1PZlO0kH5VRUkEhpNQJUcF9xJsdJVQN3+s4jqqprW24+Y7bfk5IqbL4fd09PV1f//JX/6a7u7srjfqNsFgRyFoGkyPkCRHCZ1qNGz9u8pLly64ajH5FjJljpl9tue7au5BvfmL/QgESY+AKMnfZXYMvDHZHnmXupJTvlD2DyeqBPJWyZ+eup7K4xsqqqtra2toGmxdyCu9vEVNZZzHGSWFUQpeSZC+WfL/ynkyTxpZUkW4i4jPpT1Ik2dqkup4CCHnj34UkhEQnGQQ+XQHv6+rrG7Oa4y91XmpDBCh1nbE8JyabGTC/ioQcFUYlvJ6rg+OfpFc8dW/wchdEoDIS/0Blj8l0YVC4K8tJKbV0xYrNpaifcy2th9CeyxdCiHOtpUucOidQ4xOJUSPBBEJskHZMl9QpFCLowd7tDAaDCXcGgzE2yHe0sPYxKW/zcSyEbE9zg2Q7QTAZ1eKAbL/yfFaKCV8IghyhrtO1WMuYXvNNSVP1poaKkIiojXt4v3bD+puzXNi6+Xzfow88+EUiaIDrKylhYx6Qgi4mDE2kICIfyTZ19PCR3Ttf2/Fkln1p9bp1N1RUVFTpZJooqWOMHARJOCmPTPKof0LuqRKwQUIEnLoC9woS65p4x0R8WVlZ2c23v+Vj1dXVDVmV8Q++/Z3PtzQ3n0A5D3yDci62GcfP4cAjkQZBUAlUlVJy4+bNtw5Sv3LHdr9ae31lZWUlItuVIfEwRb6nJn2zmmaBCr/YZINGFXySbz9Uf544fnxvX19fdxYXOW7C+CkmO4YUSTZjpHvGMNnVFfz/LbdCieqC/38pywHfEk4gFH3Npf7tBdrwhP8nqV4SiPdCghEy4dRAjHSvqqqqyarQ8vl8T6F7BEJJHhPgJNm4EeNdLOmz4cSajVy3qdt9qv6oPpfCPoYiosPXmmbPWljfUD++FPVzvvXcIbwnE0KIi+0XzvT19XWVhFBSylm6fNlGKjdN2uTW0I5Nn26Kn1BKZ8XFvDuDwWDCnWFahGwAk0XzcPhNbCfDKI46jnDtMeIdK0cSlHURMkGTx2nsViCh7sZBEe2uTS3ez05l5eEeKnJifu0pSPfk300oHE1W1IbFa/8GVCm1au2aG7JsQNu2vvrIudZzp6D6FQdKtFoWEnqQ8AM3SAqG7wOqXHyPScFIG4Ll+OyTT/1vd1dXZ1blUFFZUbVi9arNOKmmQeGONziK2NhRnqJCS9yzYTD6Pdw12Y5IdRUQ7Qqq2/X92o0b7pw6fXpmid5eePa5H+96fefzpmPmSTesgoOkgWHzZ0yk5jiOWrdx/U2Z9qtXtj7S2tJ6ClhXjc1+VVFRtXzVyi0B2U72IYoowMQIQQBHfLyz3PIj5bmI+TAkq0LJxIGUCtQwR/QHnFwvf/b0mYNZXGN9Q8MEivw0BDYwQYM9rrPzcC9e2U2q4AuwWcnytxVKABu919N8t+X/YVI+y2soOEBSACk/WHs26jtlWXlZeVbf6TiqrIi2ZUv+bk2qmvQYn/oxqdgNJ3cE+A3Ub7X1YWlqu6Y5A63rwteWr1q5pVT1c7713GGcAza4d8+3njtcqu9ZtnLFZiowTZzATLSVwUEldFKJyldkDT4xGAwGE+5jEKPFhoXtZMY4sx5VvsVYdkjgQvUn9gEmCAO4WKaS+UVUegbyOXKviXXCUsZIWNM+xtklTcUEOUGcu2lV/TDxoSbwMdkONiA2wjDiT9k0q2lxQ2PjxKzKoKurq/Pl5174MUjY6FH1aCMI8Q0qbjUpCElCQpUbCdigwE0YBLh8+XLnC88894Ms+9jqdWtuoDZl1CatABUumdArm0lCSKhqBzdsKxMh22fOalq2Ys2qt2RVrseOHN37yE8e/B/b6RroIZukihNRn1qKmIkRgBCz585Z0jhu3KQs+9VLz73wY3xSaKz2q1Vr11xHBLBIUsByRJ4iWLLf5/tCJCg+hYlMTxNAouzGKJsFPZm3Nrccz+Iya+tqx1mChJj0xAQNrIfhRLqQbacY8jxrEpphrbxigitDuFjPLjFIVeEn0PyEfYUwJCsl9wsGlXrElibBrz3yGH8vFUQ39EeRgmAn7WQwlq9csbkUddPd1XXxUmfneYECCPqazrW0HipVO1i4eNHaioqKKiKYECkOm60MSjoukS0f28owGIwRB06aOvwXdkOaPHW4qOwZIx8gmapOyhYm7gGLb+l5ng8TeeokacFzvk6kI/oTpspg0ah83/fAItmoAjMc99TWDl6QHNXDyX7080op6WWUhSfwcIdBBCqYYAswxJJJYacYkBxPCCGEUkpS8kURTUoEy1QsX7Xy6iyzEL360isPdnV1dRXiy3/FIcMlvYhRGUh97aCefVAWEZ9L1HYESKorpJTy9de2P7Fhy6Y7a+vqxmVRHvMWLFhVU1tT19nReVEneAySPCrf9z2llPI8z1dKRY4/24h1OYgpU0WgcIcEHdo8+yLq7+pXVlU1bLrump/1MyIpLnVeuvCdb3zzH13XzRsIR9LP2qRuB2Xum4iVJMXbqrVrrsuyX2198eUHA5967ldCiHkL5sN+pfuUFP1iFM/zPBEk7pYimmBUWKxNokq8wHM6i7kCkEFWctwULKI+V8+3xLwgKdJJz+cX2tvPZnGdlYENhrbED9YREqwpfKJ/UU0ryLqXdTpikmQ15G8t2TpdWKxZYu1mpGcQ9Af3M2P1V0i9DNVam7gsv6+vry+ruh8/ceJs3B5Fsio8xaVE5xhEilPke9J4aCLqI+UFVfaG3+6nmduhdzv2Z7cFc6dOnzZ7/MSJ00pRX63NrQdM432QOPVwqdqFk8uVLV62dN32V7c9E1ygB8h1L42tjOd5tkWqL1BCYtTmY32Qc6YyGIyhBivchycxuQFNGENCeuPvZTsZRoGLfVKZAhbN4aIWLq5N3owWT9rw77TK7wLV4RES23XdfslMRps+QIZFSHdK7Z5wDRFbGsqHGqvbTUoerN5ZvHRpZmNBb09P1/atrz5mqldgS0Epbz1KeWtQ4lI+057Bb9qj1Li6TfT19fW9+tLLD2Y2FiulFi9btgHYxUTsLih/TJPC3WB/ka3HcdTDPbSQQap2/ViVlZWVbb7+mg+WV1Rk4jnre773/W99+586Lna02fJHIHV7zH8D5j+glL+4/4iobUSsPpauWH5Vlv1qx6vbHjOdnhmr/WrRkiUbsGc7dcwf50aw2DNh+xKZ4VyLSSeRRvGZQDxBOwc8TxtJ+0udnW1ZXGN5eUUlLEvEpgsDuRyzkxmkNbPRV36Q1+5Gte0QlsNAMJjlNuT1l7bvU7mS0NgQWYN3d3dfzur31DXUT2lobJyOyxP100JJd0mQ73h/QZLxeOyCwX5qn0IFhBPsZGIKbPi8UkqYLFMIq5XYe1asXlUyO5nW5uaDJitP3/f9jgsXm3t6ekpm37Z85cot1PWh+TTJViYiiDIlwib6Lnu3MxgMJtwZsRl763Ak3dOS7Wwnw0gg3X0T+Y6Jd+LeRLYbiXZkoZKGlHaxOhz9P0x6+wHrllHBRZOmgt+Cr8dHz0UeGzzbjYnw9GORQpE0ecqUWfWNDZnZyezZuevZ7u7uy9qr31SP2JvfRAIWcYPkYIyMJAhL3/M8b+drO57q6+3ryapcFi1ZvN6yiTFtXGJKXIJYyNxSRgopiYSpEQsZbS/jOI6zfM3qt42bMGFWVmX55E8f++bRw0f2EGR7hFQ3JJkkE6eajpwL5NEsDB7uU6dPm52lTRPRr3zuV0IsWrJ4XfT0e1SFaFAnUv1NAHYXVnSm8ywmT4jn4Xxrarc+YeEQmRMs7Vv4vi96e3u7srjGXFmunCJGKXLZ9J6U5N7A2dqRsefILE9HhnPIYJHvw6IOiVMkqdbaWMSCCfnOjo4LWf7uxSuW3YIriBgPpcHXX1rqJClngW97jiDmfaq8LJ8VayMwiGBPRB9bs2nBhMnnXCqlSmYnI0RIuFP7Kz2ue+dbWkvm475o6ZL15eXl5RTJLrGXDGErE/wfYbOVge1JpLCVYYsZBoMxlGDCfQRhsEh3tpFhFLlJ8JOeR4QARQIYSXfTDfuSY3V6AvHuYwU5/gxI4od8nOd7WZUjTmqKAwvUdYHXffx6EmHoeV4SqRJR7yxYvGhNlu1ox7bXHkfXbbW/AAReTEFbAFEYU/ViQjAhGa3f09PTtWfXrmezKpd5CxescnK5HEH8KYN6PTEZ1aBJCKUQSimsblfgPnxu+swZy+cunH91Vj9l/xtvbn3p+ed/AglJz/OEKemaCVSyNUx2CpTYS8S9m0MsWrJ4bZZVsP3VbdyvCMxduGC1k8s5VBI7Q8JhLL3FpIDIOkFnArnkE6QSnntjUzSRUE+Y5gTqOdd185lsUgJvOWKYkglkGIMxKpbWadbahGI77M/6vq+vr7ezo6M9qx86Y1bTyqY5s9fA9SKa/8g1pS1HA5GTwbY+NRYVpYbHZUudzqXGFSKRpzSdKLGR6pBwhu+ZMHHi1KnTp88tRZ10Xuxo7rrcdSEpAe25lpaS+bhXVFZUzV+0cDVRFipJKJIi9xBFpidxGjyKMBiMIQV7uA8DSCm3Ugpy3/c3YAV51p7uFNnO6nZGUbuEwLNdr3KB76ofmLEKIQR8jBfAMnhv6OcuRL/HbODbqoL/r0S/n7sSQnjaN1Dv14UQnuu64cre87zIzXVdvfDzAq92TymlXNf1HMfxXNdVjuNoAkgF1HVGPqK+QMR4xLPdEFDwMQEPiXToya7rAPjiS6xyBKyLQN7UQkopZs+buzwrR8SWs2ePtja3nKRIQUQQRk4mAPLOheVksyyG6m/tM+04jk/5S1uOAytAYsrdr+98btW6tbdkUTYVlZU106ZPn3vy+PH9nufJwGM5zD+giWO8wUjwbxciqhqSWdWt4ziK2gnD+8qqqnHL16+9N6vf0H6+7eyDP7r/333P90xqXyogRdxwH9HjmE8p9rCdDFUvcxcsWMn9akj6VfW06dPmnjx+4oD2cNc+4UqpSJ/SQRSLZQdWdIqs+pRfxMsG/3X9O2O5BwxWFYa/M/KqL8CANy2xMtYdff0R/tv90VMm0E6RjNGZEncagr2+xd9c+L4vms82n6ypq2vM6oLWbdn03p6enq5Tx0/swZYyFnI6kbgWZqciHxPhYP7VuaJsZH0kBwTIRwKD5nh+p5I025J/xoK4FPmuBRTLVq7YXKr22Hz27AFDIvfIWN56tuVgKfvAspUrNu3dtfsVw2lMpfNhJdjKCOpEBKh3mNcjVqfs3c5gMIYLWOE+TJDWWiZ4b3NGv4HJdkZJN8cWxQipdAebhJjqPQUR5iGSOkJUmzzeKQU5ZcOCLVmyKkPTd1p+F1bh+8TflGpXGJJG+WhDAvu9mjV3ztKsrv2NXXteQKcXIvVIWQJhUhAnfjQpbYPnPPCaB60uqIS02Gcae+OfPnHy4IW29sxOCM2ZN3cZ2rCpAlTtMY9LgnTPaoYTwEpGBWp3B1rLlJWVVazcsO49uVyuIotfkO/r673/e9//l57u7i6KsKBslmwKd8LGg9zkGUiASP0opdTsuXOXZdVu9u7a8wK8Ju5XUcyeG+tXpGUMOOouTEErpMwcKmmdTEtIl6rPl5Vl02/dIFpOBHesBBKDMZKX0tRyGj0fsUwhPNvJuerE8eMHMyUVlMptufH6++YsmL8xHBhTBCltMI27mIgXBKkPxjho6yYsp2UigXJivWS7Fqv9GLZPQbYq4Z8r1qwq2Qm/ljNn94M1jTCtbTouXmzp6e7uKNX3Ll2xfLPjOA6l4AfzqrKdKKOIeFCHbCvDYDBGDJhwH0YYStKdyXZGyXYK5l2vb/Fx9xEJJlIQYZ4hsWGMnKYsYgxqT5/yiEffp9XjmRSf6fuhZYzFKob8zZRvO7bBAOVvImXk5KlTmioqKqqyajsH9u1/jbiWiIofkH8hkRcQhCHJh8hBD9thIDVvxDrDovB1qZMGKKjhHty3f1tW5TOjaeZCm5LKkBBV2mxkIpvX7JKmSkS245uzcPnS22vr66ZmVXZPPPzol1qbW06AgSh1MsmkIJUteR3c61EbeCGEnDJt2qyKyuz61UHQr6hcF2O9X01vmrmQ6kMFHHOHRM1QJFyMkQqInIAERKz9IWW+iZQyPieEEOUVFdVZXBjl32+wz4isKRiMkbZ0Jtp4LJgL5xycFJRIeBybx44ePvJG5sSCUs7Ga7b8zIart7w3V1ZWQZHjaQHJak3QJggMpIGIjyjtRVylHvNjR2N6ZDKnvtI2TxhU3jHLmYaGhvEzZ81aVKK9mNd6tvmQae2Cn29tLp2tTHVNTd2cefOWEdY5irKUsZwOsCWjZlsZBoMxIsCE+8ghMUnSfaDEu+kzTGQ7g5GyvfrU5hiTUwTRDo/Gxgh4KtGnyaPcov623TyCtI4pzkWGJ5AN10IFF5KunSwvatGN68xE6MxoalqQ1XVfbL/Qcr619ZQlWEIlk6WS4GJyMCQIkUe1B56HZCClxjX65uM2c2j//u3ZEYNNC5ECyLoZMZHuaGOZufJHin4Vt4FsV1OmT1s5Zcb0NVl9/+4drz/55p69LxLkBR5njF7twEbGRNALkZx0mFLhyZmzZi7Msl+da2nhfmXBjKaZC9KQOIZ+FjtBMligLBgguYD9jy2kuomMNyYkxc/V1NaOy+Iae7q7L1F5YBAp6ReSaJLBGKqlcSFrZ1N7pvItmE5+YkXzm3v2bh+si523aMHmt73zHb87e97cdSIadNYEtaCIaIPVCvk+m1e6YTy3nlBCY2MqFb5JlW24HkWR7aGdzKqVm0s1ibSdO3est7e3y7ZmgU+2nj17oJT1v3z1yi2m+sOJY1MEt4XBko/y+edcHgwGY1iBPdyHGUx+7pAEp3zdwXsmp/iOZstib0PS7+NaYhS8y4h67EX8KrUvYuCfqzclUlh8aH3fF9pfV/u7e57nSylFQIjDxbQvpfT7bYE9gT3cwU17tFOEtoqR1xmUk+cLYVL1E0r+2N/U/4UkCSg/iRfdxOYupvyZOn3a3KxojKNHjuzBG0RkE2Qk6UzWFF40yhAjq6AXOtzU6gtXSknXdUN5TuDvL4O2pHCb8X3fP3Hs+Jt51807jlPy+bWuoX5CVXV13aXOzot4Mwj9pjE5hkk3Spkb/JWN33SQNBVugDRpUFldPWHO4oW3Zedf3nzk+aee+RYxhmDfW5FC0e5TXroJGztK3R5R2U2dMSPTfoVJF+5XUdTWx/qVUErJIF8InJMw6Swpsh2SAoPgOR3xjLf4HgsTCWFQoArqJAxVDkII0TBu3NQsrvPSpUsXIuyiEKYAV6yOiCLLrD5GFevLv79k697on2TcKLZOhvdBW5dEHxCGk6DW06HtbW2tx44e2980e9bCwSiDqprqxqtvvvEjS1auuOn1V7c9eOzwkZ1SStdEXAdrU4UU/Pr58Iafo94DPi/2HWis9MGY54OpKjKmpFC5m05GKUPQIELISynlslUrS+bffvb02f16iwW6Dbm38n3fbznbfKCUfWvJiuWb7v/eD77guq5SSnnBCQWPOLng6dQtFEHveR7p3S9A8Bj57+s+EvHfD+dkjsYyGIxBBhPuwxA20j2YRDaYiO+BKN6ZbGeUeLMRyQKVQLqHC139GCQsiix8AbEulVK+JkX0Y6WUTn7oBQlV/eA1X0qZqAIniClF+TpnRaNQyiSTYgnI3mMe8zppqogSM36wAdGQmES02WJMmTZ1dlbb3RPHjr2Z4MkfU+PayEEUgyCJwWDxTRKDUkqhSUG9GQgW/woEPBRsI57n+X19fX1nTp48OGNW0+IsymnKtKmzDx84uAv8sHBDDjYh5LUKpG4V+Fi1lJnQGVL40nEc7LEplOPk5i9b/HblqLIsvrenu7vziQcf+g/PdfOIAMEnaXycBJUISEUei+hpHbixEwQhKVFdRMjRadOnzcm6XxGngbhfAUyeOmXW0UOXd+uc3ighnyS4vpifrIgGUoI+mRVF6CcqMAG5FBJIIDBnskkgbafgeCHAaQ39/ydOnpjJ3HDxwoU204k3Gx+rg/iQsLzyMlPuI/u3j/76I9bL4dyOEqNa7dDAOjYcW1996aXHm2Y3LRzM6xk/acKsG++49Rfbz7ed3rlt+yMH39z3cl9fXx8kxTFJrsl3XR6GxLHU335A2vvE50nVv2jy9NiolIp4f+t9BJEwOzZeWoh0rH5XJg93/VxNbW3d3AXzVpSqfTefOvUmCkxahUydFzvOdV2+1F5VXd1Yiu9vaGyYOHNW04Ijhw6/Saj+vQIU7ibvft+Q6NbEYfDJJwaDMSRgS5lhiiRy2/f9Dfo2wEVdqs9hsp1RZPuKKaeRyodK/ISJL5v/IGkBge1TUljJUP/HMymF/IzLzGIBQ14bZbNjssZAxGJBmDRlSlNW1336+MkDFqsgDyW9tRKEkExMSJQb+3/gb8r7P2YvBBXDGqdOnNyfVTlNnDxpZkobGUEpb6OCVUmRaFnMaAIdrVZKKTlrwdxbK6urxmfVj5597Mkvd3Z0tuExiGKfCOLdx+MR4aUb+wy8KQflLil/bSmlnDRlMver4duvTKS2oBKm6vqONP5sulTYny1J6WLH+KGlAUUapblmfFojV1ZWNnHK5DlZXGZ7W1uzIbm3IKI+ZJ4YQ59lMIZ6fUzmIACPfSJfAWULItKsd/Vrr7zw4k/7+vp6h+KaG8ePm3bdW276yHvv++D/XbNx/R2VVZW1ygKd9wXb0eHnsGrccRwJ34dAjYvGsZOyqLGNuTALqkXVDm1llFJKLV2x/CqllFOKcu7r6+s+19J6jLLtJEQ2YfCmpV8VXzIsW7ViM1LyK0Ldr6gARMIaV5gS5KJAMg80DAZjyMEK92EMTXInkeHw9TTEeCEkPRPtjFIQXzZPQq3cgWp30a8WFVC5C91R9MYkUKKEynchBFS4+/pEf6ACToSFfI/u7TPcuFN+nKbHxGuCUJ/q8veBnUwkuVbCGCCklKKqqqq2uqa6Lotr7uvr6zl/7txppMiyedV7IIks9KT2YQJGQNyFTQ37c2rFk5TSg0SpthpyXddXSnmu60rHcaDVBW015Pv+2dNnjmTVPsZPmDCNIMMifUjEj0JLyuMZPM40Z2rQLxX87nGTJqxsnDhhSVbft3Pb9gdPHT+xN6GPRRLRYRIEB/6EoPNTEMOb0cwb1YGsqq6qra6pybRfGXJRcL+K9yu4kfcpT3Z4GovIgRDzBJYis05ltUzQalERWC1oz2TTSaYUXsgCq/c1Zs5qWp6F1Y/ruvkLbe0tltwJcKwLx0C95kBEJjMvjGG1NCbGFdNpT7hmk1RuI51jBJ/OhONpYN3ldVzsuPDycy88cs2N1981VBdfXVPTsPGaLe9cu2njXft2731+52vbH2s523wiuO7UYkC05qHmeax8l0IIvSHQ6nlP9AsQPSFEv68ZoXDH+S1ManWCTDd6usP3Llu1YnOpyrf1zNmDvu+7cL9EjIkxNJ85e2DW/LkbS/U7lq1cueXhHz/wVULZHlG5JwU7DNYyULmv6yliCUTtb9hWhsFgDDaYcB8BSLKYQQuMDaX8Xi59Rkl2FoS9DF4sI99wkngP3hAh3wmVvKASSQUESmqFu06UaFKaZ2MSYDwSbCT/jb8v+itDAgJ4YkbqJylp6vhJE6dktUJtbWk9iclAfNIAk4NEosVYUkhYXnDxDQk1QMSooJw0uRgu8pG3v4c8psONre/7yvM8v/nMmSNZlVXjhPFTECkIWT4f9QvSV9qk1DXuwgY8mYgwMCallJXVVZOmzpl1Q1Zl1NZ67vjeHTsfFXHLD9sYBTei0LcgdUJGQ4LJiDc2qgMxYeLEqdn1q5aT2HaK+5WhX40fN0UgEh14+oZ9ikgyjJOLStyfsvnN4W9U2lYKexlr8iqIdfmBjUKYxwO095iaHREhpM2MvuYFSxdvyeIaW5pbTrium8cJi2Ggh1gThISKvgcexpmZwY1Yppd//7ArE2yRAez/4HLNuE40kO7hY9d1vYfvf+BrG6/ZcltZWVn5UF6rk8uVL1298salq1feeOr4iTd3btv++IE33nylr6+vT5PjlrnaOh9bqtkLLGc88PkR0h2KUvA+A46XlHLdpGgn1N3h35WVlVXzFy9aWzr/9jP7YMAGkNHE6uxK8285c2ZfKfvC+EkTp0+ZNm32qRMnDqMggwc93FEyVQ/OQwHRbrKViVjLEGR6xMedbWUYDMZQgAn3EYJCSPdSfR+XOqPEm4iY0p1IOGgl3oO/TeS78H0/THSXZD1TAOIkfoYSd+J7fSKIQB0vxtccbjBw0iR4zDSZKg0IqXHjpmR1zedbWk8RpIpvUOZ6hHe9TyWUBbxijKBB6lUPkmbBAh975SsqsS5lQ9J+vq3Z8zy3VMeDIeobGiYRiRFx/4op3EXURkZQhGF2IlCpCXfp5HLlM+bPfauU0smqPdWPa5xWXVszvq+trxnWq+2gTaSBGDbzSeowYh6N3WMD/cbx4ydn16/Ocb9K22YaGyYSSfRMfQqS1AInl07Z5gYM4EWsgILdD56HdaDlfoqIxmICHSe0I8l3/X8bxjVOmTln9sosru/0iRMHDTZpVF+VImrtJJHvNRMtjOGyFjY+D/OwUD7uMC+Gwa6dCmQqYOulHMfx2s6fP/f4Q4986/a77/zQcCmX6U0zF09vmrn4+ltv/sDuHa8/vXPb9ifOt547mzS3BnlBYmtW0zyPPkePjyHZLvoJebjfQHkgUnm4myxsyOcWLl2yPpfLlZWqLM+eOv0mbFN4X2Uqk67LXR0X2y+cqW9smFqq37J89crNZ06dOqqTowKCnVS8p7SV8YkTaZGTIrCt8NjPYDCGEuzhPoIgpdyaNRE+GN/BGNMbDT/B1x2/lVKv44RRpBdhhsjSUUYYyHS/gL8pr3bobYvJxaSrkUIIUd/QMD6ra6Z8em2e/Oh5ow80QRZ6miyk1LuUVQ9FQNr8Un3f913XdS+2X2jJoqzq6uvGow2npFS32MOdSJRq+r8ZTS39wqaps5tuKasor8/yyxzHya3ddNU70A4zZqczkOsh/paCVjtHLGRg2Qf9agL3q6HvV7V1deNx3SBfdrLfYD9+EbVcyS6KJYUwED6Un7HCfsaEv7E0eQ7b8kRsuHrLvVmNH8ePHNurm0NSm02wiGK2hTGkS98i/49vEFwk2SHi8TeSO0Pf//SBh74V2LgMK1RVV9dv2LL5ro9+4uN/954PfeB3l6xYvqmsrKxMj2O5XC7i507cNKjnY17w8B4/7zhOGlsYmeATn0i+L1+1ckupyq/r0uX2jgsXm+GeAm/BTDchhGgOyPpSYenK5Zst/u1Wmx2DvZnEJ65ENIm5iL8cX5DysMRgMAYLrHAfgYCEeClU70ywMwZ992FQu1OEGFTiwdew2hQq4oHP5YBu6GcMCuOOFIg+2HhRAYXYIlpEk21Fyg4llLM9ji1G6xrqMyPcL7S1N1PBA2ylQ5BwXpK3vb4Xca/piHpMK2+VUpBMhGoxfQzZSPzAa7jQ1tbSOH7c1FKXVUVlZXVZWVl5b29vD/Jvj6hxQf4DONYLExFo3Z2UgBxUSsnGSRNW1zbWzxuMMWbG7KaV02c1LTt26PBO4lpxG5emdo//H1ZQYSUzsFOhThhEBjIppaznfjWs+lVPT0+PAEfQwdgJvcLxSYVYH8uyO+mGCj3aTfYLYA7wpZSetkoT4KQT9p23qAsjPMfchfPXzZ4/d01WE+HBfft3GGzGMIkJ64UiJ+Ug5Dtn0NXIZZBcBtABKcxHAPqmD5XWsB8EXuNwfMWnkqTrukoppR9rRbHX09PT87UvfulvPvk7v/WPWZwaKsUwN2venBWz5s1Zcanz0oWd2157YvvWVx9rO3e+WQ+xruvC+ZYKcErD8BmrA13WQblHxhwBbBhN9lsBOa8fx0h2QN5Hni8vLy9fuHTJ+lIVGlC3+8DMHM5Pvm29c/b06TcXLFtyQ6l+z9Tp0+eOnzBhcktz8xmTst1gL0PmESESpUKFO2Wfw7YyDAZjSMGE+whHseQ7k+yMYbAJ8REhFducGOxmhCDUqpAkT1B/F6VqxwzGYPiImhR74N7H3tP4/bDssB9+AdYyorqmpj6rJWpnR0c7qjejrUSSt73pHpYNbjfY49+UZNeQTJdsbx0dnW1ZlVdVTXV9b29vCyDKwg07JqDAhgQqcWNWGKY2WLLfXFszdfz0qZsHc5uz/upN7zp59Ngb+XzehQpkWA5wrKEIUoI4jZB7IkqsRz4LqaLDj4NjXnVttv3KRrZzv0JttDrsVxFbGRNZQyngKWonm7mi36ZJe7QHY7gn4kkHPSGE6s9X66lgoPCJOSKm3CcU7uE1No4fN/2aW27+cFZ1cfrkqUMdFy+2Q6WuaU6G5a4TqaOg+RWbDjH6PcCH4rcG+WdI0YIpUW+xv30k1p/l2sm+iNeAMHkqTJwKyHYvaPcRKxmYnFoT7QHx7iql5JGDh9544Ac/+tKd73zHzw3nNltdW9Ow6fpr37Hp+mvffmjf/h2vvbz10f1733hVStmH1zQGYtZEvGvi3tNkNLDoM+4B0DgZKuGRQl7C5zXJjon3+YsWri6vrKgqmX+7RaGObYqocjl3tuVw3nXzpUyEvWz1yqufeeyJ7wOyXdksZXDgFyVNFUTyVLaVYTAYwxZMuI8iMInOGKkwGQzayHdqEwP9LUuxQTLcfDH4Hu4xcgwQXX4Khf6ArDSklKKmtiYzG5DOjs62QixzoIUApbxNzCAbLMh1mWAiMPhMgZLSCst3xOrtUmdne2abz5qa+sBaIyQEUTAFqnExIUxZz/R3vYwEubny8vqp82bfJaUcVBu7uoaGycvWrLr5tZdeeUDE7V4Axxjx4CaVcsHzODlXLFEmtrABn0Up3EV1Tbb9SkRPwHC/sveruosXYpY1MoGXg21FZu3bDr9Xe7iLKx7Euh4iz2myHao2BfIlpo7iE366QvT7tk++451v/7XyivKqrC5u1/Ydz0JLI63oTZPgm2g7kj3ch81aj+shvvSNjJ+QgAcnNqRt3CZOEEn0WAakO/TJ9qSU8vGHHvnfpjmzF61at/a6kbDVnbdo4Zp5ixau6bh48fyOV159bNvLrzzWdu58M+00IgSa+yUOtGv/9yTCnTjVBgOTlDUXtKwxergvWbl8UykbVPPp0/uEZTVn2VcJIYRwXbfvXHPLocnTpi4q1e9asmL5pueeeOqHgGyPJUpFxHuodjd4uGPAU51aYCSpfgbXdHzqicFgDAaYcGcwGMNu90Fm9qEXTLG3wc8aiMJdADsXdBu04kDfR/rZw/dCSxn0f2KEQ9qEqZpkqayqrMnqQi9funQRJ34F15lG/Ur62GM1LyrLWPIxrMLFpKDNSxU1Y7/r8uWOrMqroqKiSkTJ9thRWZOqC5O+BmKxtDvk/qPCQ5IzZuX6tXfs27P3hQtt7a1ooy0JX3tJbKgh2S4jZ/+jSVFNft+U5Uz4+ZVVVZn1q0udndyvCkB5RXm1APZMWjGH+kjsOD4O4gjIW2dl4R7YNAE1uxcQDlL0K9qFuJIEMLRIgCQSmnMj/YCwlxFSSjm9aeait9z9to9XVlXVZVUPnue5O7dtfxrmDMDtBpa9JiqVUuElQesNNKczhsdaz0j4jfU1MD7xqQlgU7vWfQMlpIaWMqESW1vKBH+7UkqZz+fdr//Xl/62obFx4ux5c5eOlLKqq68ff+0tN73nmptvfPf+vW+++vJzzz9w4I03twsh8tFpXprEBtqSRujHUkrPdV3p+75nINx9GF0HZRnxeycsZRR6T78aPpfLLV5eOsK9/fz5E709vV0D7VtnT57aW0rCvWn2rMX1DQ3j2s6fP4fIdVLlDk9XJSjdYUWntpXhkYbBYAwmmHBnMBjDctOBCDtp27Thv5PU3qbPSn/LdiNagLe8IPzbBSZS8DHSYhac5eUVlVldc29PT7dAXvWmxLjRyyYVsQIReb4tcR6hHqO+36d+E6qvyPPdXd2XsiMGK6og4UTUs8SWTTgZ5FghO3JlZRUbr736XT/98QP/LiIC3pgVCKWewgk09WY7dnLAoJ6LeMui8pf9/ao8s37V19vbTZyG4X5l7leVcHNueJuJaB/0/qSVgQIp3EXUTsqXUgpIyMHyFnQuByH6FfRhfygvL69cf/Xmu1dtWHd71gnn3ti1+6WLFy604aS9OHAE6sAXQkjP82QQ2BFQ2R5pk4NXN5StlDRYX4R/g9MzOKBHBgTB6yMyDyCl8B4La9sClmCUWldiol1K6Wu7GJAoVYLnVWCbgolMV0opuru7u7/w2c//wcd/49f/ekbTzPkjqUyllHLRsiUbFi1bsqHl7Nnjzz7+1Pe3v7L1yb6+vj5EtseSxOvXXdf14HjieZ4wKdzB+yRKXE1ayuBkrNDvffbcOUura6pLFrw8e/L0G2n6kMVmRwhR+sSpQkq5ZMXyTS89+9yD2LsdJErFXu74PYm2MiJ6CtFoK8MWMwwGY1D3olwEDAZjuCNIzqcVbNaFom1jl5bETvV5WWzG0j3tw+sxXadpE1vItcL/lysvq/CzqVu3r6+vh/rd0JMfkXSCShJrIPEoG4JwYQ5YRglIKConQMxTH56EQM+L3t6e7qyW82VlZRVInQ2TrYkkopAi2Pq1uHJUSkDnLlq4cVrTzCePHz6yB/upY0WvwQdWEoQ65ZEfY/RtCvf+flWeab+iSC3uV6n6VXg9xGOqT5FJVLObK2SYNFX0k+2hmj14jJ/3A9VmJBiCfmIsEFVeUVG1ZOWK69Zs2vjW6prqhqyuB+LZx5/8geu6XpJ/O1QzBgp328mMK20qC9JPxIjwiNUQ8Zh6jjpFE/Osgv8XJWTGnhr4O0aFh/1o8eC3rNNiKY6IwKU0qNyhqj3ymPLGBnA7LnZc/Ld/+Off+blf/eU/nT1v7rKRONdPnDKl6R3vf+8nr3vLze9+4sGHv7Hj1W1PSSldEc1fE1G1w36DysqaN8JGuCOFewTwtaWrVm4pZdtrPnV6H5qvYvl8Etb6UgghOi92tFzqvHS+uramZEndl6xcsfmV5194mFC1p/ZyNyRP1XWox82wS4PAAtvKMBiMIQMT7gwGY8QAbLTTLJAidisZ3LLcT+LvifxNHI9Po5oiEySlnixyubIsLjafz/dhWwrK+oaywxCGJLGmZG1gU+sLYLNDbWgJIhKqQmNKXPzdfb19vVk1ECfn5MQVxbRPkH4+cbJhTOOam2/82f/90lf/qK+vD26+TaS7xF7WmvwCSiq8b8OJaaVFLR/+J+5Xw65f4eS32qvfR3OQoEgMQvGeSQeU/Qp0TKpjtbsPxoMwaSr0NqfmhfKK8ooZs2Ytm7d44fq5ixauLysrqxisfrpvz95Xjx85us+7AirRL6wfaGOklanSdJIjQ407mfuhiM+gxvPiPix+8kaKDK3DUqzFEtcmpUywOgLXtz7KDWIadzXBHpLCWumuvdw12Q5tZZRS+l4YEo2Kzo6Ojn//x3/59M989MO/NUI83UlMmDRx+rs//IHf3HLj9ff8+H+/+29HDx1+EwfN4dzsum7YV0C5+Sb7NBPhjol1cJMxqxnHcRYtX3pVyeb8vr7uttZzRw15ZKzjhIifdBLNp069MWfRwqtL9ftmz5uzvLqmurbjYscFgmgnLWUoWxli3eZTj1HS7HB8ZZKdwWAMNphwZzAYI3FjYn0+46SpmW4GC7SU8Qk/d2qDq4mwGLmScC3he5VynCyu1/M8F/5mpK61BjcIQg4Tdz76XJIwA+USe7+tfRHvCQkucF0lh1JOzrRxQsq4tEGWUc/Kj5s4YcbytWtu3vbiSw+nSMBlglUhRtlERN8SVdf316XKtF8hCwPuV8n9KnIsnehXgkrIZyQxsgp49Xu4Y7IdKtyVEMLTx/NB0lQhpRROLldeVlZWWVlVVVtdW9NY39g4adzE8dMnTZ0yZ8KkSU0KHCcbLHie5z78wx//N1C3Y/922KRjJ1KEEJ7q98/wgZJfmBIOjDUMQvAVr0GMogFB5EIYS0tY23gLTggJET0xJAgfdwFzM2iyXcvboWJbe7kH5LLpNITb3dXV/bX//OJfnbjtLftuv+eu+xwnm7XfYGDGrKaFH/+NX/u7F5957icP/fDHX+q6fPkyccINe7iH5G1gxyNwQNhGuGuCHVrIEMlT5cxZTQvqGxomlOpaW8+cPSCAxzw13pnmLqxw7yfcz7xZSsK9P8CwbMNrL73yBFa4o8Sp0FYmQroT1jKwDUdsZVA/SlovMxgMRmZgwp3BYIzOHU1BnuzFEOrD9mAzqcQk1M4FfZlUQmVxzb7X751pUtOCjQNJmGClbdqCJdS5xg1wyvYWeaPnum5WByGkupKAFP/2FJsMST2+stkavRuQjddufscbu3a9cLH9wnm8WaMUVHBjp1XuwXOQSCaJe2JDHyt2KWVQl9n1K9z+uV9Z+1Ui+WciLc1q9mwORNXU1U688/3v/r8ZzqCD3j+fe+LJH54+eeqo7/ue67qaZI/4t4tobnUfnELB5LqEyXpBgxJjOXeqFDKb6ydyLljWVZiYl8Tjkbj2Sl8NCWUATtVIHPij8miY/NwD3l1ost0QaCbV7k898tPvHN5/YOf77vvQb0+cPGnGSG70m6+/5q7Fy5du/PaX/+fvDx84uEsgixlkKQMV7hIk/I7UFUosHSZLRT7uxr8XL192VSnbXcvpM/uhejtNUgeKaNd/t7W0HvI915UlFAUsWb5s045XXn2SItmBl3tRtjIwz47JVoZae7DincFgZA3FRcBgMBijB4bEqsb3JnyWP9LLIsv3J+xkhs+F2TdakQ3XaEZ5RUX11Tde/14T2W46ygweqwQfXEnZxmACHm0CuV8Nn37FE8gQoeXs2eOP3v/A11zX9cDNRX+HRDxKqBraPxB+71eOaAzifGYiMbO6Gcb0EbE+od4G3zuauDBLHfkJYyckfEPiXauvcbsn+oYXKN49Ux/L5/P65gY37+ihw2/+y1/+za8+89gT3/M9zxvJZT9uwvgpv/Drv/JXN972lneXlZXlcrmcY7s5jhPeB1DgHj823STl3a6UUotXLN1U0jH0TPM+i50ddYMJ3QVep+Tz+b62c+ePlfI3zlu0cE1FZWUVXmsBpTv1fBpbGTJJtYjbaI3cDNMMBmPEghXuDAaDUczGcWR8ph8opRJtZJI2tZ7ne5kkmzOoZ6j1sOk5m+rUdl34/w5kDY7LWCnlZEUTZEUcjQXt55LVK6/dsXXbYyePHd8XbOgEtZnDR5cDhbuAaneUtNFoU4PbFiTbPd/jfjVM+pWXYb9imJHvy/d+44tf+eue7p5umCwVqNt9wjYtVDMqpQSwkYmofWOq66zqI06AmxKj2m5Y4e2n/f+ILLPaXw2HtQtlQUVcM7k+GWn6dt0mtPDY8HURBS7MwaKtuXQeXdAPdDJISanc9U1L3V3X1ZJ3qHiHbYscq7u7urse+N4Pv/j6q689fdd73vmLs+bOWTpSxxqplLr9HXd/bOrMGfO++9Wv/1NPT08PJqZB2XjwlAwcg6AtDQzKQ1Idq9oB5KSpU5oaJ0yYVqp2d7nz0vmuS5fOoylTt6fERKmmg4+tZ5r3j5s0cW6pyt8py5UvWLxo7a7tO55HlveUd7vSdkiYdA/WZjFBg0CJYtlWhsFgDAewwp3BYDBGIAzKL7+Q/0889k3qeNd185lMQoFXMEw4iQkGg1KFslOB78UvxTbAxItQ7RP7jgKUhFI5KrOAtut6fVQ9WtqFtf7HGORNb73tw1CsDkh2hTZ7Miq8sifz0uQ9kSQVPxeSG26e+9Vw6Vde/xjnl6DfDFVyyhGJ733tG/9y4uixQwZFe0TdDlTuWNVOqdwFFrpnPbbguidUl7Yb7iPQugIn803qN3jskcNR1UklZy52TZNZpQ789EEi4ZnmuolcFzFVO1K4+57n+bC/WE6QuFrlDp7XSnfXdV33xNFj+//rnz//u9/5ytf+9nzrudMjecxZvWHdjfd94hf/pLq6uiaXy6ngptXt+O9Q4Y7U7yqXy6k0iveAeJfa233JiuUlVbe3njm7j1C025Tu+NSdpBLKnjvbvL/UZb945bJNhMIdrsEUWm+pBPs/agyl1ibSJiRgMBixOWeD6calUxhY4c5gMBgjfE4s5PmUhFFECOj7vp/v6+vNZBIqK6vA3smUKpjY/BpJQqAoi+SPsm1w0XdGHqMNSuQ7TBvnsrKy8qwqPJ/P9wnCexsmwwRKrIhiECbOHauk++Tp0+YtX7v6xu0vb33MsOHzg5sM1IPK930vKDcVeLgLpHAXhmPOkmof+jm3vy65Xw2LfuX2UUQgdiNB10wpclkylxKPPfDQN7a+8NJjgd1FxCoGkYiR8oV+vbpf6sSRBMQgOMrEyPGUxA71ptBWWNJdOPa3yWbG1B8z3KAXlRtHvz6UZJjNrgfVV6G3iEc7Vt0WorIFJ6t08lTdtiVxusPT5ar93KWU4WOdJBRce2x+IIQZ+R1btz29Z8fOF9ZcteHma26+8Z0TJk2cPhLHnnmLFq7+yC//4h9/+V///Q+7u7u7IYPreZ4EQQsvULlHFClwjtdBeW0hA9XtlMp9wbIlG0t5LefONO83nWQN1oC2sYaar6UQQnS0XzjV19vbVVZeXlWq3zp/8eJ1uVyuLJ/PeyoOjyLj4RrN5OUuwKknMEdQuSPC1yMJQVjqzmCItGQ6fJ+UciuXnB2scGcwGIyRNyEW9Lzto8DNmiSxLyPCXUopy8rKKwyknEktRqr3sDqQ2EgYk4YR3wmJQEwUYpVw7HdWVFZWZ1X/bj7flzYBZUKb8A2PRz2ufcvNP1NdU10LvdkNvqK2zZ8yWdHEHWVoEof71bDqV72YGDSd/jGcBBqz/akYvPj0sz956Ac//jKlrAXPedpmBj+GKl6Tf7t+LlaBpe9vMXKc7krSlvzP9pwp2SW2VJDou8WgqDrthHokafMw5rXSkOcDah9EG4m8B4+NyUtBOoEqVrkjxbsHPd1B33Kpe+3nDhTvXm9vb9+rL7z06L/+9d//yre/9NW/PLL/4OsjcQyas2Deivf/3H2fLus3dXdsqnZC9Z7o4w7I9pCIHzdh/JTJU6fMKeF+wDvf0nqYUK8LaowwzNHkWCOEEOebWw+WsswrKiuq5y5csMpGqpsI9uA568AKOxFcf9j6JoPBSE+2l+r/jSWwwp3BYDAKnVzE8PIRLdBGBKvXMZvko8/0hRCiu7v7clbb5IqKiuquy5cvgU1CEkEhKDIBvc9H5CClTBIJ5IbAViAGwhJ79YryivKqrMqru7v7Mm42iEwqvimNkT5cWV1Vd80tN733kR/e/19A2e4hst0P1O2+7/taoOCZ+lxCQq+YLYuUUvT09HC/Gn79yk/oR9AnVvv5y1KP66MZLzz59P3f//q3Pg9JdE0GQrLQlOw0UCRKpZQU/eKhmHc1VKVm7uEeHwKEyW7JZCODrGQiHsRYgUzZU+HPBv0mEsTKcO3iE8skn/ob+JJTaxTqs4Z87TUQWxnUhGFVhPlARMoDCNjjPShO7ecugModPvbg79HqdvjYdV34G6w2N/o0ne/7/t7Xd720b/feV6ZMnzZ747VX37V87errc7lc2UgZixYuX7rxtrffdd/DP/jxf+sC0GXieZ4EySSwwj3s8zhIj4l4qHZfuGzpxlK24fZz54+7+Xw3aldhHep1PHVag0rijk+gnWtuOTB55vQVpSzzxSuWXbV/7xuvAvuYGMDzHkXGwxw7xHolPAWFT+HBUyIMBqM0hLn+DFa702CFO4PBYIzOCRQrNSNKdshjWJSbegMnuru6L2X1W6tra+opCw4L6ZeGQCxUQSgSHgtDQkySRKyurW3Iqrx6AmIQB0Xw0X3K63UkcYJuPt99+tDRp7L6/FUb179l8rSpc9BmWQFluyKU7mhPGFO2C4psR6RN2Ha4Xw2rfnUJj4+oT0X8wPFYybNOOjz64wf+57v/843P5vsRqmYDr2gP+kZTXu6EatcL7DM8j5K5X6m0zHxlpIzZL8XaszAoTC0iTTIRagqvZtLfOPidmcg5fd930Vxjs5TxDfeCmtfQGiYzpPBij7xdEIlr046d+HtNv8W2vkOPfWKsErg7wD4D7ZuIfuZSj0HfjJxAcV3XO3Py1NEHvvP9//evf/l3H3/m0ce/2dnR0TZSxqRrbr7x3mWrVl6lletAza6Ayl3B1w0+7pTKXUIf9wVLF19Vyt9+vrnlADF3pgp+g/ZHzs9CCNHW3HKw1OW9YOmSDU4ul7OdICQSqELVuy1Rve6fWOhA2dvR2WIZjLHDFWwYzp83WsAKdwaDwRhh86Np42XbjAHTZdtECZmkiMKs6/LljqwuqLaurhEsjoWFmDDuaoHaBb7PN3lSJymRTd9hsNqIrfZramsbsyqv7stdF4kAim4bPqpLiT1ZcSBmuB7zP7p3//0Xz50/VDe+cX5tY8PMDAgW9Za73/bRr/3HF/9I9fu0ykIV7sAnFTYEY/uK1WVXVyf3q2HTrzoJUi9muaUfI5WpSBpfxzp6e3q7v/3lr/7jay+98gRhDRN6uOMEkLBMdbvQbUYA/3Z98zzPV0qF96Cv+r7neVldH8WopiC9jPZTsG0VGASD3w0J4czq1nP7FcApNuOUEECCviYTPiCbuov/mUSkF+zXj+rUpCCPlAWVVwOXJ5FPwsfe7trXHeY50Mp32FaA0p3iIH1iyRjCcRzf932/s6Oj/fnHn/zuy88896Olq1Zcs+HqzW+bPH3a3OE+Pt39M+/51ZPHjn+y4+LFds/zpOu6XjA/GU/bYB93rNLGSVNr6+vGTWuauaCUv/vc2Zb9wU+JeJQHpx7gKYjYeIXHVeq+p6u7/XJnZ2t1be3EUv3m6tqahllzZy85tO/AzjS2MhYPdxOwR7t1bmbFO2NMkgkJ5LhNrW77v77vb2ClexRMuDMYDMbomkBTv0YoACFRK+AR2kudnRey+s01dbWNNoKOUhLjhTggBWWQ7FIEdgNkQjaK9MOL+iIW++Hn1tRlRwxevnypE1yXTyjcfFTNRD6tuNjTH0Yi3TNHjj/X3tJ60Pd9/9ibBx5ZdtW6j2Zhtjlj9qwly1avvHbXtu1PB0eXw6SpjuNAsj1MmhqUn6fJDLh/tRDHFIEhLnd2XuR+NTz6lQ4qEr7IIdlEJXakkkJSCt2xjFPHTxz6n3//r/97+uTJo8g7GqttY17scO7SbcFmJxOQ7KTI3fM8N5srTKUoTXpPbIzAhHuK/iKSgmrZrDvoQIapH8D6hM8NcdJUkkzHxFwBp4AidRBcHyTU9XVrslSaCHnKkogqU0CyQ6U7TK4aId9hkArZzmDynRzzHMeJPKf/Dl7v3bVt+1N7d+x8pmnunGXrtmx66/wlizYMVyVxTW1Nw633vO0jP/rmdz7nuq4IPGVg0tSkxKnwRFwkSap+PH/J4g1ClO6USb6vr6ujrf2UbjNB+/FBmxIgL6ip3VNrlMj6pa259WApCXchhFi0fNmmIwcO7Yb2McBGBiey9whSXiTkmvGp4KW2X2KSncEwzoVb076HFe3pwIQ7g8FgFLPBHILPLGBxiI9qS+T36RuU8RHfBEh2dFy42JbV0rRh/LgpCYknbQmU4P9ReiOolPI0Wag3FZRiUP8/0/cbkmIKpGqKkZr148ZNyaK8uru6OvN9+V5gkQCrjmwrWugDN/aD2a4LxcXzbYdPHjr8rB+4RXS0Xzh99sSp7ZObZqzN4vtueOttH9y/542t3uXLnQHZrtuSJt1hmWqFu4LkBmxXoI3E/MnRRlZ0dHRyvxou/ao/GbHN5sKnxmHEZESsunwxtll3N+/mH3/goW8+ev8DX+/r7e01KNs9ZA9DkluISAlPnEgphed5UpNi+rMo4j3vum4W9aEcpYTd/kUqpQROqFwo4W4IaBlJYPh/hRBSOY7K4vrzeddFVjLQxifyt2Xqiai7KcumwfJwt5QntrtKS8KnVbaHc7YwW2CkTQjpg6Bw+BhbzGDyPfg9XtIHg98O7ZpCtbsQIpw7jx06vOfk0WNvNI4fP3nt5o13LF2z+obyivKq4TZerVy/7qZXn3/poVPHTxxwXdeXUnpB4NnDc4ApGIaSpUaI9/lLF5fUv/1cv91LqOaG87FWuNu6DB5ziKCOlFKK882tB6fPm7OplGW9cPnSjY/++IEvGWxkIh7utrEPigKgwl1fIlyngL4FiXeohJc+s/CMscBhGIjyQpXpUsqt1Gexyj0KJtwZDAZjZEyOafeLkYSoYAEOF5kCb4SxqhNurHzf9y+0t5/L6toaxjVOoryvDaScUYkbKHBlcI1QjUyqJInPVBQpSKh0lU2dm8vlcnUN9eOzKKvOix3nAQEI974+RVQFG4hIcjX8f5Mt3gcPvd3dFw69vueH7hUCx/c8zz/6xv7HJ0ybsszJ5SpK/Z21dXXjrr75xnc9/pMHv6IV7sHxeBWo9jQBpEC38DzPwxs5kcIvIrLZ7bhw4Tz3q2HXr6ixkbI2iZFPehNv4fLGDPZsf/2FH337O//RfPrMCUS0R5Ttbn9X96C63fM8XxhsEIKGEp44CYhC3R+lReHu9/X19WSymcrlyjDxqoNupjatn9f9SgdF8fwthBCGfBG2QBk1HgnHcTLZ9+X7+roRAUuuW3AQBZJeoC9J9P5Baa8EsV6wJZCFhBeaHEyxjoso4hGxK2wWZYbPlNhiBpLtuvPB363nthSWOQrXNZUTSE8V7efPn33qoUe/+tJTz3532dpVN6zauP62+sbGycNm0JJS3nDHre//9he/8heB8l8GCnepxyZTu6EId5jvpbqmumb6rKYlpfy59eMaZ669/uqfA7XtD+SkYpDiIZbpwXGckifBrWtomDhtxvS5J44e25+0NgDrCC8g4z3bCR9QLTgIYat6VrwzxgqfkJps931/MvG+Zvz/mHRPWCNyETAYDMaImihNRI5PeKNCsl1GlJdIGW0jb4UQfvu582eyuqZxEyfOSFDwRRbchmOmUHGsSUEPXFtExUJ8PiT7lCWBZiSJE4XGCeOnAgVmSXGxvb3FFCShLGXCs8VR+w9IlA6bHYbvee7+13Z+t6e7uxP4OAvf9/18Pt9x9M39T85bvvT2LL57wzVb7ty59dUnms+cPRaQYEoppctWAXW7JoYU8MMlSRuKfAn3tQEunG9r5n419P2qo/1Cq6FP+ZTqHRLrsH/FyLMxuH9/c/eerY/+8P6vHtp/YI+2irER7iCJI7STic1pKH8AtJPR5Aulao9Y/uR7syHcnVwul9ZbBASzdLAgJMmDABdW0JLEPQpUKUt+hPAzcmWlD1gKIURfX1+vKUkqlScEqU0j89OQ5BSRIrUdkM3WBwYn9Rihr8XzPE26R+YATPQRquNYfhA83sK3maZXMFZLYp0X83qHj4P/D//Wc6GH65Sq5+D/h2N3d1fX5R0vbX1496vbfzp7wfw1y9auuqlp3txVw8FuZu6ihWunTJ8+t/n06SPAC9yDJ0SjXNOV/omsZaTjOFKr3OcsXLhOKeWU8rdWVlc3VlZXN47UuWLxyhVbTh0/cVAR2eht1nOGk0IxK5kk0p1JdgYj7AupyHb9fFrSndEPJtwZDAZjeKOQ1aAxASZYbMIjwHADQXqB681y27nzmRGD4ydNnOE4Ts51XZdQs9hIwdBvGyS4hNYfSgjhgY2vNFlfIO9NUqELFbimRE9SSjlp6tQ5WZXVxbb2FhQ4oc2KwW4QJlDVm2uBEkEOh03H4T1vPnSxrf0k9nDWl3R8/6EXps5uWl9qL1EhhFCOcm65+86Pfuu/vvRnOtEiPhaP+pk+Yi4JT1eTFUFMLXihrb1lEPpVrB9xv0L9KghkYRYKk4agnsPrhqpcinAcC+ju6rq0/eWtTz73+JM/OnX8xCHKMoayk4H3tmSpkHDUATHf93XCR6XJdugD73kejhz7fb29mRDu5eXllUjNTCk2qf4VUbgDwhaOKQKfALGdSrERwuXlFSUn3H3P8/J9fX0iHsjFwSqfOEFHJf0cEr4BDF9G8h17R+N6COwtIv8leL8mqgVIXhobJyi+GVmRQWKd+q34MyS1FhSEtzv8W5Pt0Ntdq971lBnMBWk48gjZDrqzl8/nxZH9B147fujw6w3jGicsXbPq5kUrV1xfUVlRM5Tj2botV93+6A/v/0Jw7X6QMyISDATXQc57QOEulVJq7uIF63k7E8XCZUs2PPngw1+jLGVg2QVjn2c7KUf0PQnHFD1XwzwK1BzNtjIMhplsh69j0p1hBhPuDAaDUfhUlEmCyQI+k0xwSrGCxBpSIkJdEH9jlaHfdflyZ2dHR3sWSQuVo3LjJ02c1nz6zFFDIsdwse04jgoIGuU4jqctL0CCS6h+9KSU8HlM3kigRNKbJEkdB6YUu4AwjGwAJk2bMjurBKTnWltPWZLd+oTPtA82xZgYjP3foUqc2nz81PZTh49upYh2aMG8b/vOB1Zfu/nDWfyG2QvnrVq8cvnmvTt2Ph+QD9hSJmxXnudBKa1EZY2dZAT28NUv9HR3X7rU2XmhuramIct+ZVO2c78K+5UgbJlMBLDEpDsMZoZDcEZzxXBAvq+vd//eN1/b/tIrj+96bfvz3V3d3YhED5XsBs92D/q2Y7KdUv2CxL2euGInoy1lNCnmQcUuRFdX16Us6qOisrLGZPGCSXetmoX5EQLAcSWigI5I2ek+I5PyNUgpZXllRXWpr7+ru/sS0WcEPlGHDl7BTgQTGprWOsWskwpCmqTSaWx94NwhrgQm9fVJfD1QZQvtubBPOPEbhcGyTBIJcqWZNwkDpz62nQHJhiMEfKDSF8GJoyTfd/iesL+KaMJj72L7hXOvPP3cd19/+dUHFq5Yes3Statvra2vmzAUY9uilcu2PPXgI1/p6+vr1YE8SyDQGGjW8115RUXlzLlzVvqcRzuCcZMmzJg0dcrM0ydOHqUU7do+xpZ4nSDabbYymEyP+Liz4p0x6tkLQoWO1e1JZDt8HyTdKZU728r0gwl3BoPBGJmTZsLLfmxTBYkhk5rTRni2NjefzIJwF0KIaU0zFrYEdh6Er7NHKAS9YEMT/s6AGA2vOVBlxfwJTNYXFBmoiULwuoyffI2qbqY1zViYVb2fb2k9mWQpg+pfwqSpBqJ+SDcZly5cPLN/+84fu/1MnM0/2z9z/OTuGafP7ps4bcqiLH7LTW+7/cMH39i3rae7uxv8jggpJq4ovCMKdyCeCv2bSfYdbdbPt7aeyoJwB/3quO5DiLjjfhWgreXcSYulDAxQRYIrgFzECvdRKZJrOXP2xKE39+/Yv/eNbW/u2r21u6u7i1KrazU7RbIDO5mIuh0S5Jh8BAOZVErBwE9o8wE+T5pOyXRdvtyRRblUVlXWEIQRqcoE3u3asSmWG4E6NWNSf1LPB8pqnBNBVNVU15X62ru7LnfCdQdx81HfiKxNwGswMDzonQeSdQbrHhg08Yg68QPbmDDoI64EanUBkSdh9LwBgxIU2S6Q0t1AvguT8j3Bjx0uHqXJbiYg2/VjD/w2BexmIn0XENMUWQ2tP/zenp7uN7bvfOLA7jeembd44eblG9e9tba+buJgtoWKysqapnlzlh09cOh16HWfRLgj0j2c32bNm7PSyZXeB300YNHypVedPXX6mMnDnRo/Td7tlK2MnjrYVobBSMUtTC70/ax0TwYT7gwGgzGC5kLD5oh6ikyeCp8z8+50MtXmU6ePzJ4/b3k2xODMRbte3f44JtgDta3CpKBW3nqe5+Mkl8EiWi+4E4lBneiKugErDNJzGm8GcmVl5ZOnTZ2bGeF1+uwxTAJicoloFhJUMvTyH3Iv93xfX9eul179Rm9vby+8BkC8xUjQ3a9s++H1d9/xm1n4edePa5y05abr3/H0wz/9FlIqRvoYJJ0RaWJNbkeQDn7rmeZjM+fMXpphv3oi6Fc+Jta5X4VE8jGTOxMO+mCSDltzjYaJxnXd/LnmllOtZ5tPnDl56vCJI0f3nzhy7M2LFy60AcuWUJlu8mXHz2F1O06WSpy8idgVBWS77kAK+k0rpTycFBLngui6lA3hXlVTU4/9vYkTHP3Ruyv9qj9RxBViEqqHJZU01RDAUrb+A39LdU3pA3tdl7o6qXWDiJ64Mp3AwsQsTuw9aLAlojUFUUDZ+/q5oO7CE1HIYie23hJRT/XYvI3mD0kQ75EAL3Ed8HRVLI8IscaE1nOCUL0LkNhY6P4nggCYiOZWIOc9SLBrhTskS33f9z3XdQ+9se+FYwcPvzJ/2eJrV2xYd2f5IFrNzFk4f/WJw0d3gcSyvrDYkOB2Ai3U5ixeyN7GBixcvnTTc489+T2bhzsOdkErvBQI27IWn7CtDIPBGEww4c5gMBgjDKZ1oCExWey4JGWVYCLZIZl7+sSpw1ld04w5s5ZqUlDfA7Jdq25VQM6EpKAmLkT0mLqJGISvx4hB/R0GcjDyt4nwmDG7abFynEzm1o4LF891Xb7coY94Y2B1KPCXhhtuisT2h8hz2t/98rbvdF642EoFDgh7D+H7vn/hfNvpI2/se37u0sXXZvGjNl5/zTt2vbr9qfOtrWfEFSVzzFJGBHYBhOyNUlyRykLf90Xz6TNHMu5XEhF23K8AOi9ePNd1+bJO1CtwnxLIezroVyEZpf82WHNlUq99vX1dJw8e3qq/xfNgX/Z8z+v/AV7wGL/mua6bz+f78vl8vrur61LX5cudly9d7rzYfqH1Qltba8eFi22u63qQEMde65SqXTPomFgvwLfdx3ZYkKATV7ygQ3sKwrvdNI74nR0d7VnUR01d7TjL6RE/CGZJ3/dlcK/nuMhwEPhk43wBYb/CFk0WkIrQ2vq6caW+9sudne04WTcgamNJUwlLBxj0legjBm0yslkBWerVR6d5wt+dZCkDk07jBNSYEEckO55jSIsZiwqYCgiTRDzK+SJN5Du0nhFXAkda8Q6J9YgvPFa3UzfPdd2Du9945tThY9vXXL3p3TPnz1k3GO1h+qymJY7jKJhA1nb6xnQSJVdWVjZz7pyVvHOhMXn6tLkN48ZNPtfScpo4IQCtZUJ7GcraSSedxustZCsD867AMchnkp3BYDDhzmAwGMOF8BbZyBj9Ev53qMbUfjIJfu1JECePHd+X1Wq0tqFh4vhJE6e3nm0+gT2mob80+NsHthcU8ecHC20Pq8cMSc+USY2LCEEJLDAiylwppZy9YP7qrMrozMlTB00kO2EVE9lMwISplJduidpgQTi8580nm0+c2mMh3jBxGVbkrq2v/WT6vDnryisqqkv9u5xcruymu27/yPe/8o2/QQlDhQCWMqJfvehjaxnTcf+QJUE4e/LUQe5XQ9mvTh9KHPyinUVv0AWq+4iKNSSsMvjNPd3dnXte3f4TQG57ruvCm+t5npfP58O/9WvgvS5l/wIekz7rptdt94SynbKTwQMSVLhr9XCEwAxIlv4MjJ5nVbf7vu9fbL9w3s+mn03AinboPYwTEQdku/a2VkDhTiXojXi4O46jT47Ae2nKiRAQVVJKKesaGiaW+vo7Ll5sAyQz2W0MAZWwn8CgVeLaJou1lxTCkuQ26bECpxYkMWdEEqViexJUVtiyirJlkbZ5xhIwsJH0pA0NsaaM/E4q74Xuy5Co1vegHMJTVDDnAnocaUc93d2dW5969ivNp06/sfrqTe9VjsqUwxg/eVJTLpcry+fzecJSJpI0VT9AwRmplJLTZzctLasor2Im14xFK5ZufPHJ1h8bglxGay643kBke0Thjudsm60MW8wwGAwm3BkMBoOBN0IxkgcTZchH1YckUZKPuyZXzp48dbS3p6ervKKiKovrmL1w/ppzzS0nDYkdleM4ERUuSlQYbnpc15WBgsoPvHIj5QM3rJCccPqhiUAH/g2JQ0AOxo7xz144f21W9Xzq2PF9BrJdUJYMANJkFSTix9sHBefOnN1/4PXdj2iyL4lwR4SncC93de5+Zdv9a6/d8t4sft/8pUs2zluyaN3BvW9uC75XgT5F+rhrvh2TZATZHmEyzjW3nOjt6e0uryiv5H41JP1qPyZpCZsm6OEOx1cJbSEwyZhlH/ISAMl3TMZj8t3gtw548YiCPGYHo+1j9HMmRTulbCcSEka88nVf0jYdOvGo6FeEhyp3XHe4Dj3P8y+2X2jNoi7qGxsmBcS2j5TuPrRyIoJZWgGMyWkr4Y7yH+B+pADpH7Fsqh/XOLnU195x4eI5Kt8BFQSGl40UpxSxS/6dBaSQgkpuS+S4wOOmDxJL6xML4XwBrXK0/7kmoNEEjKc4H1oKIWI3/JsiGCl7Gcobm1K+i6jtjMCJv/G603C6h0q8GumHSO0O+7Apr1BI8B8/cOiVrkuX2q665cafz5XlKrJqE8pxco0Txk9taz13MggGwjWzyVc/ljx19oJ56wTDioXLl216+enn7sekuu3eYp9EJU/1of0brDsxyCdpGAwGE+4MBoPBGIacOvWY2pgSOzcovEUcfb8SCSetMx3N9zzPO374yBvzlyzOhPxasGzJVdtfePkBSFRoD2lAojjY4xuXReCvLYEyM7aBNR7/zeUoFW6MIKQIj8nTp81tGD9uSlaN4OSRo3upusGEFbaVAW3DdMqh/zZIAvfuy5cvbH/mxW/09fXlEbFHWXmQhLsQQuzftffpecuWXNswftz0LH7nTXfecd+xA4d2Bt/roeSGocI9IA0EVifiY82wfWLi9PTx42/OXjB/dYb96kGkruV+FfarY3spktZABOt+BX2XpTGRcYZ9CpHdnuu6PiLWIbnu2tTuJg92y70AhLtnUL5TSnhS3U6cZMGBKx/kbAjtKAJVY2zOosh23/fFxfb2c77neTLwTi8Vqmqq66uqq2oudV7qIFTQEpCyoRoatCUPEe6CSJoqNHmOg1MU0U4FrRzHKcuiH7Wfb2s2WZSZyHc4P8F7nLdjEEHZxkgqx4XneZBs10Q7HicgqQfV3gIl4RSCCNCh+qdId0rlbkr4KqAvti0BJZHsWyDLGTyd4XUp9MaWJrLdZF+oA2e2E5hCCHn+bMvBrU88/cVNb7nx/0ilnKwaRf24xskXzredBj71kZMYRN6WiMLdcZzczPlz1/AWxo7ps5sW19bVNba3tZ0z5XGhkqkavZOEwMlTI4+RbVlIvENbGbaYYYxFSCmbC0mcyglT00FxETAYDMYwZ9uJNR/wQ7W95iNVmU/4qsINj1HdHhz19Y/sP/h6Vtc5efq0+Q3jx00hkr/FiLpcLqdyuVyols3lcg66Kf0ecO8E/zdyg89pAIJQfz7lPR35nYtWLLs6q7Lp7entOnPi1CFD3ZiUuSJh8xpNZjcIewvP89xXn3zuy12XL1/M5/Ou7dbX1xf523VdT9+7ruv19fbmX336uW9n9VvHTZwwbcN1V9+NSCwyyWcKCETAw82eOHH46J6M+9Vk7ld0vzrbb9XkUQp3KqGnJc+AoCyQspoTINEePA77Rj6f92CfCR67CX0ur/tdX19fHt/j9wav5cHfus/mTd+hf4MpMGBS6RtIfB+djvGooAn823XdfHtbWyYbxAlTJs9CJzsiwSNkA+PgABToewr2H0N/cSwBK9IHefykidNVBuRk27lzZ5IcmVAQzzckV6X6y6ARXsgOKJLQGSZ4TpGPwkmy0Uqy2DL8DZPmUrZC2KJLmuYqlARWJRHxWDkMWHdJD0/RACWsY9OJSsMaFZ+OCHH+bMvBAzv3/DTLNlFbXz+B6k/IxkkZ1ghy8oxpCyqrqup4F5NI2smFK5ZeZUlWbFxnmdqqANb6gFSH6y/b7+FKYYzWvraVGLA3FEOi4/fhzzF931gEK9wZDAajGMJjkD7TQJ7D/+ITBLwP/x9Q32Iv7wgxgdRFJHFxYO+b22+++20fyapcl65Zdf2Ljz/1v/CYNvwNQEnmQFUYJDQD6wupk+lhhTTheUptpCMEI7EpjmywysrKyhauWn5tVuzAsUOHd+fz+TwkntDhA8qSIVSKEgR7WCTh40FgN3a99OoPzp1tPkp4Q5NJFCONmdgUnTh8dM+xg4e3N2WkIrvqxuvu3fPajqcvtl9o1Qp33/cjCncBkqfCvkgkS5W4X+siP3rg0M6rb735/Rn3q+9ASwvuV0IcB/0KdySiHUKiyUdJD03e1VnNFdB7PUJea2IbBqi0uh2+ZlC5e8B3HVvKeEhJrm1kSJU7spzxDdZRIsHbO8z5ra6o0mNJGEHiVE+f3DAlT21rPX+mccKEqaWuk0nTps45dfT4GzqRZpAgVUEFtOM4sb7vui68Tk8pFRvzsDe0LRkx6kvh/5k8fdq8LNri+ZZzp1PkhRGmRMJI4R6znoGEa5ZzFFS3O46jXNf1wWm7mPUWHkv1fOu6bmSOCvIL6LYpTdZpeN1mIAGTVO4xlbrNmsPgmZ3GugMHkaWN0KQEIoiIj+UWQux9zBJRCCEO73nzqVmLF15TXllRm0WbqKyuqlVKKT3GBL+BUriHJC8sq1kL5q9liXQ6LFy+7Kptz7/0MNXmTAp3mDDVIHTHp6QkyKUA12WxE30Mxhgn5q1Kd1a2M+HOYDAY2ZLtWa3J/LTfH1VPUhsX6m9h9vKmLGUgceF5nqc8z/NPHz9x8FJHZ3tNXW1jFkWwePXK67c+/dwPfN/vxYnmiA0u3vToxbcHrC+iGckIz02Tci0gBB2sJqQSPs5ftmRzZVVVbVZt7si+A9tNSQchUY0I0EibgZYyIp7MTmStcD9x8PCrh/e++Rz0e3Zd16OuxZCgDC/4pJRSvPLkM9+eMWfWCuU4JV/TlJWXV17/1ts++MC3vvvPAdEufN8PPdw9zxPqSqRKoI1cRGlF9HZdH37LmTNHLl+6dKG6pqYh437lcb8C/Wr/gR2UHQnqU2TMJ6h7HLwMx96sT40QiVLJm+GEiIsSrPqIdDfZy1CWMpB8J61j0iRGhoQHbnvB357oTzDq6USpAdGu26VE3+EFCSwj39t85syxuYsXril1fUyZMX0+9G8O/GMiHt8EmSoDQlaP6xKM42E5BAlj4ckUSLo7RN8JH+vfNG3WzEWlvubLly5dvNzZecGSB0YYyGXK7ixMPGwiaTNkFwRKbuvpetNroeAxTiwtkDrfE1csxaTnedJ1XQ94SHuGpKmUiXtk7sO2ZDZbGURYakuZSOAmBfmu3yrAf0k6wQWJd5mwhjWexoTPQaJdREUEwnXdvjNHj2+ftXjBtVk0i4rKympN6ML5HVutEXOflFKqmfPmrBGMVGiaN3dFZXVVbT6fv2ALGAW5MjxC6a6TaMfyEsDEqbquCFsZco3JtjKMscFr+BuwGt1EulNkO6VuZzDhzmAwGImktuHmZ/y9vkHNbqPmYx7vhFJKApJVGsj2CEEBiXfwFm/frt0vr92y6bYsrr+6tqZx4cplW97YvvMZ7TNNHUGn1sbBQltiUpAgbrHfaYQYBJ7TDlLhOsRRb6mUclZv3vjWLNvF/t17X9GWCbh+bF7TWhRq8UMVkHLP6vdfbGs//dozz38rn8+7FjLPS0u4Q6vOttZzp3dvfe2RlZs2vC0TsnrVimtef/nVnx4/dHi3iCrcpSZe7VwOnXQu0oE93z/8xv5ty9evuYn71eD1qwN73nwFjn+mdggJUNCvJEoSCLuTyLJPBWST0bM9ULRjK5fweUy4Q2saSLprIh2q0ymlu+Gxb8jRIEx5GlAX1ySeH3R2Jfr925XoV7nrgJekErGaAiktp84cy6JOps1qWqqJ9kDJrolZgX3b4diAFO7hSTM01sVyIxiCVPikSJg8dfrsWUtLfc0tp88eRUm7Q798POfggDAkwKjEw4h0zvwAFpFUWmh1OwhOKmL8c4h26wX1mlrhHre498l5g1K6F5tAFSWJJS1l0iSthOQ++i0CnfKyzYWUytg3JNENyffzZ5sPZkW4O45TFowv4e/GQXW8HtFlMWHK5FnVdbXjeTeVsv85ypm/ZPG611959ck0CVMteQekLXEqVLijthXxcSdeZzBGBaSUWymC3ES6pyHrTd/Dpc2EO4PBYBhJdrQJGJQNH7H58IUhYSr8vYhgjyUeA37Rkjr6rYkIoBaMKLuwyn3Pazuey4pwF0KINZuvunP/zj3PYYWgIBLGwk2njRjE/0fvjjAxgYhBihzEpKCas2jB6vGTJzVlVR6njh3fd7G9vZUi2fE93KEGCdoEUGfZVIiZBZPcfL73xUce/6/ent5umOTRRLzbjtpTylcppXz12Rd+tGDlsmurqqvrs7iGm+5+60e//vn/+N2+vr4+TbaKK8lTsX93xM6HIBxwX/SFEP7BPXtfyopw534Vx+ljJ3S/8qgTFjoxLJXoEajbhY08yzJACxTuLmUpQ3inRwh3bTMT2L9TyVOp/inwKRuD771HjU+YeMUq1oDwgMRlROEupVQw8SKau2KBY6x0933fP33ixKEs6qOqprp+0rSps5tPnT4c2MlI3/eVJt8x4SillNqmCeVKMSVNlSaPeIuljFJKyQmTJ82oa2yYVOprbj51+gisR9O8RI0X4oraFJLu1HsGh/CjT/5IvR4CllswUCTQOs0DARQ4Zoang4JxwwOBCd9yKpEiMSQxFwqD33pISCaQmIp4XgRq4jD5KkV6pslhAqbsJNKdYtmtbaDzQkdm1gbKUU6Swt1QB7Jpwbx1vKsqDItWLt+8c+u2p5IskRLy5+D68LH9EbaVYWKdwaS7mXRnsp0JdwaDwSgJwU4oqawE+2B5uBt+J+WFGSOG0PMRn0Ktcofe7cgGQCFFY0i8H3xj345LnZcuVtfWZEJuNkycMH3RquXXAjWugOpAwjJFUsQgJqJNGySKGMQJ6mDyOvQ+Z+ON1783y+X63u07n8VkO/Rx138TG1VNzMFNhg/IwjhRmMHvv9x5qf1iW3szVs+iJImxQALg5PAmPXZ8u7ur6/JLjz/97RvuuuPns6iDCVMmz1q1eeNtrz334oMByS6DDZsMjjGT/Rb425q6fHg8/vihI7suX758MaugAfcr1K927HwOK6GJ3AIxn3pIClEqXtS3spkr+hOAeph0B17tsfuAfIeEuxuo5F3Cy93HhHswNaQi3CmS3aLo9QkCK3LTfSwgZz3QxkgVu+HmeZ6nzpw8fbgvn+/L5XJlpa6XuUsWbmg906/61kp3dIEx4j3oV6GlDEG4x1TKWNFOKd1B8ErOXbJoYxbt8OSx4/tM5Do80aDJZUErlmFeGUHZDIVrGZFNfxJBEYPxyvM8T1GWWyDPhaDGS12n0FJGn8IA/UXigB0m8SkSEJ+WSrKVIQh0E4mpiOcFsJQxJqjU/xVa1hjeIwz+2jE23kTGE+tfv6+n51JmLo/9FkBXWglNLEUqX2P63NmrmcYtDHMWLVhdVl5ekc/nXUsgR6RMUh8L+oggoAtEEbAfsY87gwFIdBtpzhYyTLgzGAxGKqIdEV9+anI+Q9GVgVj3EdcS4XzgRh4TlNRGHxzphyRsTCUYkOwRst3zPJXP5/t2vbrtqatuuO7urMph/XXX3Hto775Xerq7uwJSUBl2oeFG0HVdGWxsFVJLR/4rleAKKAbhcX1ShQtJjSVrVl0/btKEGVmVg+d57p5t25/BKlyDpUykvsFmlzzVEJBYMQuDkrdpIYQpOSOldDcp9lHdhZv7gLyQe1/b8dSy9WveMmna1DlZXMfmm294774du57v7Oho1wSG6LdcEYh094UlgRzopxFrJ9d13X2v735+9eaNd3C/yr5f7X1txzOUpREV+IFjJ1DKhYFMQLIPirpd9ymDpQwk1CNKd2g1E8CHCnnUJ0mFO7SHwV7tmGxFKl6TbzvV9nyY6K6/u/ePV8EbIglTcaCYyk2ike/r6ztz/OTBmXNnLyl1vcxbtnTLtmde+H7wVUrP5TqwhYhZrXD3oC0OFWQkbGXCkyDodAh1YsRZuHJ5JpYbJw4feZOy8iHKXhCZcSVas5BJhzHZmg2kgL778GSCBRHiDnJ7ruv6cG4C/UlayoUi3I3JUyFhLYgTIQb7FwEI9oine1V1dU1NXW1d+7nzLZBwp4h0ZCEjbYkuk8hQPFcmBKkj82sQzPGyahX5vnxPsEgO11SoTihrH9Ewfty0+nGNUwWjMFKqrKxi/pJF63a/tuO5BB93E7EeC+rAdgXrD9Qr7GcRWxnwPmbhGaMOJpX7QEl1Vrcz4c5gMJhsT0W0U6rytOT8AHkU3/JbEV9HJpyCr8c8liHhDtVnUCmIFYGAdAkJ+G3Pv/RIloR7TX3dhA3XX/POF376xDdQmZDetoTthTJ5gSNVGPZtNSajQzdZU1fXeNXN178vy/Z6YM8bWzs7OtoJAgz7KJMJ6WB962RSFmsZP6tOB1S0kceQfKesKEyEO6xzpZTU3rjPPvjoV+792If+MIvLqKisrL7m9lt+9pHv/vD/YUUhUeY+ItolJm0FYS2zZ9v2J7Ik3HW/evGxJ8d0vzp4pV95JtKdIs5xHcMxFAcvsybdieSokXuYMFWT7ZCETyLcQRLUtIS7sBHdBvUyVT4Rsj0g2sNExVJKhezQYNJUHCjGp7V83/f9E4eP7M2CcK+tr5vQtGDe6qP7DmwHxKC2nwrbEPL3llRZJRDuEqrYMeEOTpfIWQvmrc7CTqbjwsXz7efOn8WnHfBJAzJjKn3ijiKb8f/LrD/peURbbSmlhOM4fpAk1bQeFFJKB88HSinfdV09bkLLIGkKRgmUzyBp7MBEr4if/Eokw8GJCeeXfuc3/2/T3DkL//lP/uLXzp46fdRGuCf5xWP1fIINCEnAJynL9TyaKy+rzKpN9HZ3XwK/RV6Z2uMe7uC3yhnz5qwueX9raz9z6sixHaDRRDrHlUw8kbCV8IXwheGkVVDQQvaf8bhyb7IpAm2sblzjtGlzZq0q9XUuXLn8qj3bX3+uEAV70PYE4dsuUeL6JB/3WB9jrp0xlkl3JtuZcGcwGIzUJLvBNsb4XgMRrhe0IitTGfwbscd2wuLPp9TxWMUREEQiUAgKTbYDb1GJVe2YdD9z4uThE4ePvJEFaaGxfOPaW4/s27/19LET+4BSEBMRoaeyyfYCJz2Em1SsGrR440bP6ivlXPfWt3ykvKK8Okub2deee+FBSEwT/soRchBvRqEDBqEIRfYXXiY5Hn3hC0zoEQRfWsI9Vm+BilAppeSJI0f37t+5+/mFK5ddnUV9LFu7+oadr7z609PHTuwLfhsk3GOBLdtAQfjo+61nzh47c/zEvqlNMxZxv8qwX73w0kM46agllwAsGx9s4jXJLmwa2Ez6lO+RCVMJVXvETgYR7l4+n6c83ENLmSBpqodI9Rjxji1ELGQ7dRLLj/I/MjZ+wVM6OrihleGWZKmeYR5TB/e+sX3zzdffm0XbWrFx7R3HDxzaIYRQlFWO67qgq0js7V0I4S5RotSQ2NTqd6WUWrV5451ZtMGj+w+8jhPiomTrsbZBjYfwpA8knQmFu5/V2ksKXxPuSp9IoGyBwDXEEkWDBL+6jVKEu0KBCRPh7ltOORaSODVV0tT3fPRDn1y9cd21Qgjxu3/1Z1/4wj/8y2fe3LVna0JiSpFAgmKiX8F7RLwLbDMjCN93ClU1NeOymisuX7rUDsamMOcAEjZgWx8xc/6ctaX+Tcf2HXhp345djyELLbwWxFZfsfYkUH4Z3Y6ANRA5xqC8LLK2oX7StDlNJSfc5y9ZtD6Xy5X19fW52HIowavd9Bq2YIrUI5PqDCbd+0nygRDvTLTbobgIGAwGE/JmJTsivIfq95CWMgYCA5KU+Ki2bztuT5AVMWJXkzGu63ovPvn0jzJeBKgb737rL1ZVV9dhki7wfnZyuVzsVlZWFt7jG3wdv1/f4OcDRFS4Kzauu3XWwvmZJsU6d7b5xKF9B3YgUjok3RFJ6FPe7qZ6Rs8HHrvZXQtU4RqUth5BEEaUufh5SBwCJw3v2Yd/+vV8X743m0Yp5I133fFRFZfpYZLDdjTeqPr1fd/f/uLLD3G/yrJftZw4HPQrqu+AoBaVODTmTQ76lYiRz152nQoFr9wEixkPJE6Nke/4Bp8Hj2OfYflOz1SGhoTJMVspSi1teg2Nax4mf3Ew78iBQ7tc181nUS9TZs5YNG1W0xKFI0nRfqZzGST2NdB/IvkPDH0oQr43zZ+7cvKMaQuyuM7D+/bvSMgtggPCRtX7/9/eecfJVZ13/zl3dtW16gUhBJJASIAQRcJ0TMeAK9gY99iOEztOHMeOnfY6eZP4dUnsxHbiijEYF0wzzZgOoquhLoEkJKGOulZdu3PP+8fcMzr3zHPOPXdm7uyU35fPot3Z2Zm55576O8/5Pa7+MMvDV1qnSEYkdsnmoHnPFNq9yVm+2mw/6/0n96W9L9eXqs/lOjFk1puSr4uuvOydV7/nnR8+KmD3G/AX//iV717+znd8UM+x4XgPqz2YsZ8aE2x9rGeSpspERINHDD0hq2qxb3fnVmOTo2RTwPxdv4EDhg4ePqzqyb63rN+w3NxctcyNuru7u/NdXV3q++7o+3xXV1d3V1eX/i/3fG7upc/V8t3d3WHnrt1bD+zdt6Pa19m7b5/+406ccBozvyIP//bYRo1xYkJw9057TDAJ7gFoOeEdYnv1QYQ7AKDphXRdQHf8Xn8O6x+a9fJPxpU4U3y3ebNzyVJjUfH674hIap7TKoFQGFlHhGYkayTqBEEQhNFiSa2pxdJXF75w+buu+/jgYUNHZXUP+w/qGH7Ze6//3GO/u+87RNRtLniio/nKC1c6judLPYklE9ljJnksSfaoHj92/PGnzrjs4puy3n555dnn789HgrJpJ6M/ZrO+iMpDbawXLS/syR2zqddhlOCREwe5zQQtQsus3mQc21fRWFKLoqbdO3dtnfPciw+ce/kl78/ivow8dszEU84+49Ilc159Sh1PVnXJ7BqMBF1CS2BMmr2PiggmIpKrli6fteeKS7d1DBk8Au2q+swqtKvQxDg9Is3IwKj96Elyw+geBirqWvWpxXwYGbUpKYubWHlTbDdEkpKEqYaPe+KJE608uAh3VQdMSxlKSJBqTQoZ1SczBwUX4S6j8UhwSVI18T0wRPnw8KFDh9a8vnLhxFMmn51FHZtx2UU3/+GO3/1r1O4Dve8iLelrVGdCM4Em1+cRkd6mYokujQj3IAgC0dbe3mvGpRfdnFXS3hVLls1VXTW3EcV5+ZNhmaedXBCmvYoxR9OPjGQx9xJ6hHsU2R6Q4aVunJQkIqJ8Pi+jDTAhhAj1CHcppYj6lcA4CSDM0yAUj+5ny4uO2ndp1SMxyt30by8+duKUk6d96M8//XclSRSCIHjPR27+/MTJJ0+797Zffefg/gN7k6La9foZvQQdfftAJWAVnPDOie5EJLgkqyXj8bixUzOpE2EYdu7atdko/0SOnXDCGdX+PIcOHOzc8da2DbZAGFsOEi7xt9Hfxu5bdC9C7f7IqH9ROSnUXEtKKYMt6zcsH3/K5Krnhzj59NPOW7l0+TwmITF7gkOrG4JJKEzaiTQltEtjfkbkOJIAH3fQiqK7K+IdIjsEdwAA4IR04fg96SK7IXaXHIWWNbuEkvPTpsdnyWclJqrdHCf111HWMnoSukh0MRMllvzb3dXV/dKTz9x37U03fDbLgjjm+ONOueAdV/7JC488fisjvIp8Pl/cLWCSkklzsUr2BGNchFvs+2GjRo677L3v/MsgCHJZXnPn7t3bl8x59RnuZEEa64sgCMJooRRGYpXQLWViwnuYud903iW8W66pxJdeWxhK5burkhRG91rMfe7FB0+dfuZlAwd1DMvies6/8rKbVy5ZNksJEcqzXS3yjPpWbJBq4WfpZ0hKKfPd+fz8F1958JLrr/kU2lUG7Wruq8+a1kaOOmgKn6Q2LJX4S1HS1Eg4FbIGobm6TZMtwtwU5JmkqcrvPc8kM+YsZUpOyGhiji64s6evbEq7bkmkf6//Xgn7Zg4Kc+PQiLguWqNx3u7LFy5+JSvBfciI4WOnnjv92kUvz3mYiJT/vC6YqmSpsc0sc4zXhVTSEhnrtg+akBn796wLz3tPx9AhmSRu3LBm7fL9e/ftNk4OhNymh5lkWbvPwpVQV7dvqUXCem0sEVSwAwpV8lT1GaLkt7oFUrGfizYnlU+QVHZnWm4HPZihOCYb955rP9Zpp01ctNjJxAT34aNGHvPnX/3St9ra2tptZTJ1+lkXnXDSxFPvu+3X31mxZNkch+DJivFMJDsnugeWZKycNhxj8IhhJ3QMHTI2i/qwZ+eujfnufJcx7dfvibKRE3q/dez448+o9mfZsm7D8nw+3+04jWW1l7Ft4HD3TOtbwmgTL4yibGQul5NKhFd5Dja/mY3gfuKpU2YYmy7E/OyylBFmpdEeUnM1ZQlYEidBWuJUWM4AiO8AgjsAADBiu+5dTUbCwtL1fqn/NRdlVYvzzczCkyzHrclYjMYWZ7ZoeO0xYbxmGCX0ikUM5vP5MFo4KhE+jCbdYRAEYt6LLz92wZWX3TBo6JCRWd7Tk6aecmGYz3e/9NhTt2sLS6klnotF53Oal0W4LfGbNqIGi8LgsFEjx73j5hu+0qt3r75Z1+GXnnjmriNHjhwxxMBiMkMljtkimIwj2VIT4a0iVWZihpTEROHmddHTErVfEkWtR2Tp3u0qwZ2KTDx08ODB5//4+K+u/eCNX8jikvr279dx3hWXfuCZBx+5VW1ucMk1zaZnREvrgmJxQS+ECJfOnf/MWRee9+6BgwcNR7uqHi8/8ezdWruSlih3VjA3ojljJ0f0CHcjJ0ZmQ4WH2B5rb7qtjPGYtR3qmw82S6poDNGj3VmR3RXZrtch3b9dnSZQkdBa7hEV4W76hgsV0W5J/l38d/mCRS9dd9MNnxVBkIm95unnznjX1o2bV25Zt+F1ipK9am1LCbKh6gu0PtkljJUkJTZFTCGEGHfSxDNOPeeszJIvL5u/6EXGDshqR8ckWCYiUhsppJ++Mm38TAE6E2Gh8BmKkbtU2EQLtPcuCu8WYULoont07S7BXY/qL7YdfSznNimI93I3E1YnRrn3699vwGf/7sv/MaBj4OCkshk4aNDQj3/hc19fPPfVmY/e/fuf7N+7b7clQaU1+p3xjQ8Yn3CXNzy7RzJ5+pnvyqpObN24eSU3D3H0W7JPv76Dhh0zamK1P8vmN9cv48Ysw16QO5Hk/PzGxnjs3qhNo0holyq6Xc2zgiAINr+5fjmbRbZC+g8cMHjs+OOnrFmxarHWRF22MmT8npgTGMLIswMVHQAAwR0AACoQ22OJ2BziNqe8m5YsMcGbMox2MAV1RmAvedyMeE/wP5VEJDSBT49wD7XFYizKXRfewzAU6ueuI11Hnv3DY79590c/+NdZ39uTz5j69j79+g187uE//vTI4SOHdPFCRTyrhYYefap73jsWp2bkoH7kOThu4vipl77nus+198peFNy5bfum+S/NekJfTLlEMTMiUl94RIRCCGV7oe6jKb6HWUW4S0McNIU+lbRRbfDoljLadUl9UR+JcIFmR6CLIiSllMvmL3ph2rnnXH3sCeMySex7+jnTr1oyZ95Tb23cvEZbv1p1IWWVoaqhas/RtRRPIoRhGHR1dR2Z9fTMu69437s+i3ZVxXb18qwnXAl8mchAs+6pdhUSUaCLv5oAXGxjWe1iRfchZjFlO0HCeK3bTppIm6WMQ3DnxhovGxk9YR2j1wjS7M84Sxk9wt03WapukbZ3T+euVctfn3fSqVNmZCLiBkFw8Tuv+dwTd93/7V3btm9UmzOqbSmhSn1+YqLbY4q71rbiQcFxa46Rx4458aLrrvqMa+5TCWEY5pfMfXWmLv4xeQ9i4p8+Z9HvuX5vo3tpTThTqDNZKe6imDQ1CIKQiNS/Qp2c0sYhU2dXFlx6guni/MkiuIfauCXU6RA1pKm6T3YLJrPPpSTBXSU/DYIg94kv/MU/jxk3NpUwPHX6WZecPPXUc1547Km7Zs984YF8d3eXaZpti7C3jAV6IlWbp7s+h4/V50lnnX7toOFDx2U1Xmx5c/2SpNM5+ok1IYQYM/7400UGJuAbVq9ZHAUpSHMOaMmXUWLzxHx+2zgdRsJ6WNyBOiq4K1s1GQSBPHjgwL4dW7auGX7MqAnVvubJ06aet2bFqsVmRDvXr5lWREaXmSZxatF6BlHtAIBqgaSpAICmEttdvzNsz0t8z43n2aPMo4PN1f/ixXJjE4C1bzc2C6yR+bakqcYR8NiEXbcZ4MSqBa/MfnLLxk2rsymT+Ne4SRPPvvYjN/3j4GFDj4kWBTlHojA9ASSX1CzQEp+V/L16/Wnnn3PdFe9/zxfbevXqW4trfPqhP97e1dXVZVo9MOJgibe7kaguMdGjfr9Vza/6l5SxpKmm3YUZcWsmQuWSd3E+1frz8/l8mO/u7n76wUdujXkTVPGLAhFc8s5rP0lCBEl9DrdxZ9oumO1u2asLZ27b8tabaFfV+XomaleOTSyZZDNj+7In+AxlVtfjsJThbGXM6HZre7S9JifGc32RbnPA9UGc3QiXeJZP7Fw6nmmbQdKI7ox9JiYKNFzw8uwns6xzvfr06X/5je/+8ohjRo+PbJRKchhoSS1tCSpLfo6aUKC9pgiCIDh2/PFTL7vhXV/Mtbf3zuqaVi17bd7ePZ27bJG1TNsILRYzTs93o21R8fuMrssUe/XEqZbkt7Zk04HW98WSm3J9pp5El0mKGvvXSJpbkqDU/KzG5xVBEATv+vBNf3bqWWdcUE4Ztffu3ffSd1378c997e9+Nv2i86/t1atXn6SEqR6JVGNfjGBvntijCadNuWzC1FMuy6ouHD50eP9b6ze+7jrVxZ0+PXbi+DOr/Vl2bN22bv/efXuYOVDsSyVB1b5UwtSSRKnGz+o5seSp+nO1x0uSaW9c++bSLO7BpNNPO5fZhKUED3dTXCeLQF+yyYtkqQCArECEOwCgKbV3Mmxk4jpYid2KacfisnORMkMjUR+xnYkmNBNrkbSfhRX69aoj+rrop1tJqCgtZSejflaWMkog/eNd9/3kE1/8/LdqcXOHjhwx7l1/8pF/nf/8S/cumzv/yXw+362uQT+WzyUT1SbX3OQ9FukzZMTwMedfffknRh137KRaVdy1K1YtXD5/4Uum0M4kTLX6t1PkPxldnx7dbkbi6vdbaoceqt4Ykywv9Os1zkIXq69pKRNZR6iEXiqpF6kodyKiTW+uW7lk3vxnTpt+1mVZXNuxJ4ybMnna1AuWvbrgOcvmn7TYWBUjraI2qBdXqPqvZx/64603/ukn/i/aVcXtatHyBYteckS3mxYqMRsLleBSt5SJuknl665+H2rH8cOs2hSVJiL2+jKj4bkof5tgrgmfoZaAm7PAYC1kyrAEEca4bEucKh2bIbEI9+hklvpZLJu/8OW9ezp3DhzUMTSrutenX9+BV9z03q+8OvPFu1csWPxsVG+kYaPC+XabYlBJBLFqU7lcrm3qeee887S3nX2tsGwAVos5M1942LA4s238unKMxAQuFWlq8+U/+gIZ2spo1hoU+XJH/ypf96KVFHd/okh3qSUsL7HoU0l+9Twq2gkiaTkt4opyF0Y5kivS/JxLLrzm8nde++FKy2rgoI5hV934ns9ecPUVN7/6wssPL54978nDBw/uMwLeuXwerKc7ZxGiXVjxAoNcrn3q+ee87/jJJ12QZR1ft2LVnHw+323px7h+Svbq3bvfyLFjTq72Z9mweu1imwWf2WebG2BMzpWSCH2tH1Ge7aJwSKvg4y6lzIVhqH8vNFsZuWH12iWnn3fOO6t93YOGDhl5zHFjJ65bvWZF0hih2xrpl2Y8T2jR7bE2oxKnKssZ3UmOtNMkSJwKAIDgDgBoXYU9biWTRmy3Jhw1Fvklk9cs0IUN27F9/TM7otiNSyz1/1TH9ZXViBJeI0HAtJYp2sroXu5KYFrz+srFC1+Z8+S0c2dcUZPBq72t14zLLr550hlT377ghZfvX7N8xZwwDPNcuZn324iIKTn6PHDwoOGnn3fOdZNOP/WSrPx9OfL5fPcjv7v3Ry5RWl9gabp0TJTWLlEqcUkXDdWi3/ScllKGWTVPnwhc/TSFzRJJP7avJU0NlIc79+YzH370jpOnnnZ+e+9efbK4uIuuvepjq5Yun3Po4MEDenWz9C1mfyR0r2pNbA+ISG5YvXbZsnkLnj3l7DPejnZVfrv64133/chWBzlLDFOf0MT2oqVMJGzG7Lg0//ZiotlMGhQlRriHts0Fva0ZX9IWraxFkOvjTqiJUKFxOowTqZLKQmjjN7eJrMYqV+JUNXYJi62MbvcRdHV1HZn3/EuPvP36az6SZR3M5XLtMy67+EPjp5x87oLnX7rnrQ2bVuiJiM3Ncw/BXf0bjDtp4plnXHju+7JKkKqzc+u2jSuXLp8XnRiQllME7MkqM9dDdL2BvoGi8h7YI+CzmXpp2Rgll/Q5QWzVfaJDMw+GbjWlxi3Vpox8D5LZ7JMOD/sSexBDdI/1wRMnT5p606c/8bfVLLf+AwcMvugdV37k/CsvvWnF4qUvvTZ/8XMb16xdan4OIiJOWDftkLikl+rbY04YN+3Uc6e/p3/HwOFZ1/OVi5bOdAnVZt8khKDRxx93WhZJv9evWr3EFNx9Nku1HVM2OEfvT/S5fHTyIMzlcsVcGOb3qjrmcjnasm7Dyq7DRw62Z5CDZfIZU89jBPcSP3fjmrhNKC7qXV8rOjsWWMwAACC4AwAgtlvEdmNxJwwRzIye46LIuePuGV0IkUdyOk5Rl4Z9BVkipGLCrOGfqqKhi8kSNQ93mc/nQ8bnUQgh8uqxx+594JYTT508vf/A5ERc1WLQ0CHHXPKuaz979iUXvn/loqXPr17++qw9O3ZuIcYPl0nuWFx0tLW39x474YSpE0+bcv64kyaemXWUIMfzf3zizm2bt6xPSoJoJsYyrrMoGlA8OicWza4L70ogzExvP2opk09K8sgk2pPGgqgYkRVFYRWjreho9KHUF1Cdu/fsfOnJZ+6+5LqrP5rF5Q3oGDjkbZdfcsPMhx/9pdb+SoR2Wbr7pycPLN4z5eUevYZ47pHHf3nCySed2W9A/0FoV+l54dEn79y2ecs6017FkhPBmvxCt5pQbUoT3Isbldq/WW/Olpx68RHduefrEcpGWYSmZY4+tmg+086IdnMjykNsj53Eiv4VygvbiA4P9WhitZGondIKtL4uFuWez+fFK8/MfPD8Ky69oVef3pnnERh+zKgJV3zgvV/Zvvmt1asWLX1u3arV848cOrRfeXnbtD3dGkEIQf0HDhh6wuRJM06cespFHUOHHFOztvT4U/foJ644qyFO9DOSfwouF4K2eRKLCo+3x2zaU+++fTtOv/Bt7y84BkbmfpLIkasgLoRLSVGHTUXjQfXt0e+Pjk3KmrD4P1LPs48YzK7VnT+99T/0vpfintVF8XHoiOGjP/HXn//3XFtbexbll2tra59y5rRLppw57ZID+/bvWfv6ynnrVr6xYPOb65cdOXz4YFIyVSayXQghRP+BA4cdd9KEs46fMun8gYMHjapFHd+ybsPyXdu2b2CiVmztkqSUdNxJE86q9mfp7uo6snHtuuWc4G7r2/VTJ6p/ZOwoY+O0kXxZ9Y+x00PaScISa7xNb65bfvykE6t+/VPOOP2Cx+594DZXf2jeC3PMtgnoupAOQR0AAMEdAADKEOHjP0phrllsAnuJZ6jtsG/19Xabf61NZLcuBonIGpGqxAxlKUPxpJox4Sifz8eikTSLmVAT3/NCCNrX2bnnoV/f9f2b/vxTX6v1/e4/qGP4GRed994zLjrvvfv2dG57a8PGlTvf2rauc+euLfv37t155NDhA/nu7m4hgiDX3tar34D+HQMGdQwfMmL42OHHjBo/4tgxJ+VyubYkVSgrNq/bsOqFx568S/NVzjPJDq3JHfVqZET4FAWN6HemKKhFhGZTr0MqicbNm57unD80V3fNCPdInBa5XK4odGuJU4v9wCtPz3zg9HOnXzl42LBMokDPvuj8dy2aNfep7VveWm/0L0qYtB3pjkVPSylJJetTT9m/d++eJ+978Mfv/NjNX0W7Kqtd3W36lZv1ThcotMhGPSrXFAm5iFKpJyMWQmR2HEoaljKMn7o174NFJOXyQJR4pGvjYrE6m5G4psDuWQIlke0Ut5Qxx+qiHZppK2NJoho7maXGryAIxL7OvZ2zZj7/0IVXX/GBWtXLYceMmjDsmFETzrnq0o/t2PLWmu2b31qze9uOjfv2dG47dOBAZ9eRIwfDfJjPteXa23v16tu3f7+OgUMGjxoyYvjY4WNGnzh4+LBja92m9uzctXXBy7OfSqp3XMJdboyKNk1Jby+aHZMlx0w2inuuV3ufcZMnnddo89y7brntO2RYy5inIPr07dP3U1/6wjf6dwwcXIu60ndA/0FTzj7jsilnn3GZlFLu3r5j044tW9fu3r5j497de7Ye3L9/z5GDh/bl8/kuGYb5tvb2tvZevfr27tOnf98B/QcPHDJo5OBhw44dNnrk+P6DOkbUup4venn2g2bSdksnVjxJ2Nbe1nv08eNOq/Zn3Lh23bIjhw8fVm2su7ub69vzSQmvLXOpouKuhHaluudyuTAMw0DZyNhWQcpWZt2q1YvHZSC4Dxs96rjho0eN3bJh45taFbAWsxnZro8j2mM+iVHZ58BWBgBQDhDcAQANDRfdbots1wUAbjLtEN/1aL8gzNAmwBbdrqLrtSPH5IokZOxmSkQNZSmjRBTSojVVRLt2DF8o8d2MbNeilPLLFyx6ee5zL/5h+sUXXNdTdWLAoI4RAwZ1jJh46pTzG6EOHzl8+OC9P7/9W3qiVFd0uxG9xB0T1iPcAzp6zF2Yvu1aNGh20bgWv2ktOapLcGctZaKFUKAfcY4sZSS3IJNSHn7y9w/feuOnP/4PWVxikMvlLnv3dZ+66ye3/ovLhsoUJLV7JVU7Up7BKsJdSkkrlyybvfDl2Y9NO++cq9Gu/NvVfbf+8ltHjhzp0tuTXu+Y3AFqc8SsdzH/dvUYGZYyzG5WT1nKSC6ZqWHdJE3velvCS2Zz1zw6paLdS/QpHzsZJWTofrqm4KG1Bz3KnUwvbHPMigT2QNl6MPlI8s//8Ym7zrrgvGv6DejfUcs6KoQIhh8zeuLwY0ZPrPf29MxDj9xx5MiRI8bmjerbpS3RMBeioOZnmqWdZO5jabLdzFzPGhPlN2+Wq+bNHXzoc5/5P6OPO3ZCT3y+KGfHsUNGDD+2EcpzwxtrFm5Zt+H12GkEIpswK4t2N8ePO7Wtva1XtT/PmytWLYzGK2k7IejIR+I8saXXEy1JsLI8ErlcTm+DQRiGOaNdFgX3Na+vXHDhtVd9PIt7cspZ0y7cvH7DWt8xxRTajZN3sadS7WMAAACtOFajCAAATQzr2W4IX5yIEEvOFlvwhWF2RqJUtAmIv18yVMZjZEaP2SLUHKJOnoscffTu3/9s8/oNq1D9/Hj413d9f/tbWzdoQqA1ut2MVDXEjthCSxfYjChWTowLQxlmomak8ZtOsp7p7u4uCqbMv8UvZuMi/9qCRS+vXbFqYVb3cfzkSWeeeNop59pOpzCe2DHx0+W5nc/nw2cffOTWtzZuWo0W49+utm15a2PUnlix3TMJnSlicFHhJX7W0U9ZbWKRR/8gOQFeF2UY4d0udjKP6+OIuTnMjD1cUnAyxmHVZbA5EFyDoJnk1RzbXPd8/759e2c+8thv0Gp4Nq9bv2r+S7OedNU3c9zRcgJITgR0JLnlAg5CZY6Bu1EimArD7q/42LUfuOFPTzlz2vkoKY+5dz7fPeepmb/l+lBHAnsZhmF43EkTz8riM615feUCNedhvrq7u7vzXV1dxS/1ePRzd/R9t/acbu0rz/zOfKzk/fQv9fsdb23d2Llr97YsymDKGdPOZ5JxOy1gTCsZLtqd+RtK+zcAAOADBHcAQMPC+cLajrIzCVJtIjsnKsQWhBkeKSx5H4uXu5forl0vSU9M8d3099UXHpqwqQStfD6fzx8+dOjg735867/v37tvD2qpm1eeeva+RbPnPstEfesCYT4h2j00RSVGCCwR1jRRUalUWTVUsiWCdflOu4R4bUMib9TFUBfmDYE1/9g9v/+pHopbba547zs/FeRy7YxgpCcxY72OE/y484cPHz78wG2//taBffvRrjza1eI582Y6ToxY25WjfnKbkpIR4YvtKiuBUBbGCtbGgxOGbH2AXh8tNgSJ448psFP8FJk21MaEd9Majcy/c4j17Fht2zzmTgdx93rW0zMf3PTm+pVoPSXzLPngr+78PjcWOayLrPVT7w+54AKHIB/CzsFYxDOJSJXeePYF51319uuvuRml5MeCF195YNf2HZsT/NFLxgNJFBx30oQzqv159u7es2Prps3rXGI7J4DrIrkuwpvivCmq62K7Euo18T5RgM8qmGHs+OMnDRo6ZIQhtsdycHm8jLfQbnuufnoErQUAkGqsRhEAAJpoYWhdMKrfc2K7qQiYgVVc9F+U8qrK/4XEvhezIDUjDM3IjwRP99iRUNt76VGeti8zul197dy2bctdP73137u6uo5kU1aN/9+KxUtnP3bvA7cqYd0VuZ1kMcMJ75y4Hou+LRFDZJjRtUoPMdMlfOZtZaBv+hjlaIrvYT6fD7es37hm7gsvPZLVPe0YOnjkeVdeemPSxp0ZQW3aMnDX393dnd+1fceW+2/71Te7uru60ILs7erx+x68NaoLenSgra7l0yQU1aMeuU1JU+zOpkVZI9y5yHtpO9liGVdCru56bPjaNnedYzbj7FYS8W4T2833tETq+ySWzR85cqT7/l/++rvd3d3daEVH/3vl6WfvX7967es+p5HMMSWqj0l10LaBVTpGyazmXo35H2lJUpUoqCxCNr65buXunTu3oZSS/9u6cdMbC1545SFb4INr/jLquGNPbu/dq1+1P1MU3W4V1W3CefScbkNIN8XymGAeieslQj33N8xj+e7u7vya116fn9X9OfWsMy7ggomIsS9jclb5ivIAAADBHQAA/LX3+LFDI1kqt3BPipgrLgKz87o+ainDJa/ztI0pSa5qXDN5XHvJkVmHGKjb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';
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
var IMG_BAN='data:image/webp;base64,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';
var OPLOGO={
 TELKOMSEL:'data:image/webp;base64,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',
 INDOSAT:'data:image/webp;base64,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',
 XL:'data:image/webp;base64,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',
 AXIS:'data:image/webp;base64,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',
 SMARTFREN:'data:image/webp;base64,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',
 TRI:'data:image/webp;base64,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',
 'BY.U':'data:image/webp;base64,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',
 GOPAY:'data:image/webp;base64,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',
 DANA:'data:image/webp;base64,UklGRsALAABXRUJQVlA4ILQLAACQOgCdASrSANEAPmEulEakIqIhKNNJeIAMCU3cLfoYsrf7H+ZXg2Xq6V+Rn9p/dXpYt4/lP5t/K7n+j0+onup/S/vv5mdoz9H/6r3Ff4R/Jv9p/XOth+QHsO/oX96/ar3kf9B+gHua/1XqAf2f/l9Yj+3XsAftL6a/7nfB9+5f7Nf/X3nP//1gH//60/qh/oO0//Hf02zN/dSJreJfpjelZgPUC7s8R+lNmaeST6pJBtKpDF1s5+j+/JWeQ4qjxm5r0uLtbDLmCEWPsI3oCSXxV+0YJ+fctlg8D3Tw1PIhC7KhiBdlX1QVfGiafNH1ImeUsGLKFfnaBFHqCrloTKpg9yamZW+qQbm2JjHOxFRbrfuF/nndH/0WTQJToxDEKu4pKtLhnRKBfFMSBa6Du/u3xhIMOIeJxG5vtuiqp+x29lt6RHNkM3TClcRXT5xhatVVhcGKoAv7+ed5blDQt39HqSXZYR4zJln+ZqWiPO2/NAyRIS9YGSgsixfo71aiAxqXO2nAPSVBla31J9LLbiD+JpyBwV4pFkIiahWqgpSyUNvSt2E9MGKp1dBhVqCL4+CSQZfTRnB6a9HpBuTLYZpIVa/qJgj6rf4uK1qtjwT+DpSavUCG+Kz4W4b7I8AA/v9BAZrqmkj4PF9Hs5flZ37a/dn8/BEcY/0rz0TK1Qobw4/ZJWuJyPtkF9xPMfOUb/r8CilrYmgJOGYx4K3ZDJmifiXfPWurh6mkMod4/aC+tQXvRmT0Fx+XUVXSe6Txc5OwTqqrNSlccnglFEipzIsd78PESU3bkzBhvI9X74ytFA/eyv3DS6B/i+cvc9JHO3xPwDS3DKZQTtB6/MVQ3IGoFBLZP5/Ih2wm5DqZnQd/0fQaDal5l/f3IutDqA0SDdQQXLC8TSy0lBjq39uLrnsyKEfw8fx8mV0g6sJWb/baQe5F8x/Alt5vxK180zQHw0Y9hfUtJ1fHjlkJr8ugk0Nh7Pn1WFATQTEphsFdpBEtdh43+q7kHOPRJ9eARiMs515q30r7A7QWPvs15j8JdOQxWyygdd0ElgiStZrXmUft7eyS8BnjkHBgIHBDvQxtVwEYH/ORuc9tQsfUVyrfxwgWizx6RdFx3AScZjb1NhyJfV5SqRng72sjhB0PtXpyrUyXDBw1xBEPuAAAIpKfr+tLW1K+U5w2oBplIRAaTJaMnJGp9Mtjp+h/VkIS3vAnhPpj2fgwPt1ENfAY58cpL0R2fWNT3WvTBBjz9Qtl92NLlsUYpWUe+nOZaEvp0NjmnmrcQfydBWlcUP73Pp7Aqdb3YAHP+E1VFKROHauMeFGq4E+KttGGYzWH7iPtMlxZKkvwyAAhxtPyVAmgJi4fnzg0Oxo/g7k/jrlFFMUXCG5lcTqywFJKethWE3fm9BXrp4sUGdM268bgw3oy6EZTHoTotFzNsEW0dKFRW5Di0tS84226D/VRMe32jggbk+8HwZMJJyA0G1GibLOEJiAJkXZrcSHyoBu7fmUKICraIFMrV5iMqlCPOyWvG9TUZ+RxU0SzXqLkn28Pl5z1jEVW5wogJ1Wu/QI1qrXt15oeDMMou0xCEnOGI8yifoUlH5RwZl08SfO84bVofxY198vc0/f/jgy8RbE1hKcDiiycZf/zEF+bHLpwHGJq7qAKXWxwPEkXPV4/MXMjFW+TTCBziM79y6du6+spLZXLEHTvGJgL20/6nioNolqQfdboWdVwst9Ie/9TrzHKV61VrcZD+y1m4NFtrOn0em2NdoBkHSFrt3TfH/EF+AFTZb9CEQstuy2IGLnClOdtzluqW6O0NJ9DTpqFsfyYrGw1t63/gjj+hxxUevAvfiG5nKYCWSk2CZ9taIYvOPAiws4KUrwDhXY2hGYoofkJqt/OaOQTJ70PIb7tYsPUJCm+LpYoC54Aqu1QU3YIj+fYiJEdWLZIFfrt9mBBicQtQGvnj7uqZLtCtCuPKZNqhPu2rR6/7dpa7JGlgJ4rubejmdypqN3ufKe2tmXvgBHzcEtU/G3bsPwCP4vRp24bVCw6r9tXZWNWyIqr245lAzV+Po9KIV09kovSTkUL+YhCkQt3ZScIOsFhvI5ba84CJzL5mCQz0tU+kY9isbDT1C6twOUObwcAnF6jwQNT3pcUMtEOcuKychODsX0skIyiZBIEUyg/YicelQ0fUMf/rwgWmzqiTr8dY1WzaZoh9gZcC7jLlAVqGMsSLOFRHaG2KADAfuHcFvcPCLgAH4j3JXlQHHGjrjfpYXRL7kGe5fffzsGbZ/ySH5HCpguvtRTiD73WpqA7XUsW5/UFW6UCEh2dlBoDSdcY9Vq39NDcaC8bNeHVzn0cAAABdEfZlavc8bz34JXmIfgSmIUerAGzDIKcQmOo9QopJx//MyNrQ9a5N72KzHu0y/hdPsHwqNfWlF5W38AAGJFwdxisvMGb7X9Z/UZ7HhRdjBU+QtG7ix4M4xmjlkvtZv+x5C6NqKY44hp8aV7Avz3SWZLjP5TKMSl8IZPiHpDQHomy6C1pFq2WzrbkpkMQVQRc33mOzlZ/mZhCZxHbQdZe6EBOi4o02j4pr3RjExhOmAe71r9hWjQQkpWk78NEzfgS17aQhKUuKzdCXH5jGroPUxGZfxnDcqyJ13NhWkpdY1jphR3k8i7PbIl9ZdW7yHTa/bbgUSs5Q2ejz6feDpAPJkT3NEskXsAtudUczQ+Wtf0LklXIdExNzrVycDLvdKol3Pml8dxCh8QYc0MruZP5olgjWHQoqmXnkuareZVi3yGve5bAnmq40BNqFACxqT9RXeQP2d9u7QLEYypzBW/VnaAreeDjYMejtfJOIjecUt2efll4b/H+oWgh+xH3HrgJsK+ndmFbSegnNT2FwqmdXJcHXNxf1q6pZbo/d8MA8+ZFzspOP368pbFRWz/fwK06bxnOoXV6JOmOwq+y7p/2tHfyQOXiddU78Mupw8ba9Tmcl2PFw+Gujd4wosXlWKfhVyfFfOecKdtAzXld5tPpo09Z6EVcmBePIQiZUFv3AJppBC+PkHNnlWjySRm8F5opWx/Hsjzup3daySjbrXzisPLQsN+rdLm4dm7+W8sJniFvlXwAER8m+0PiD3bHsibeWOV7YqZgxlhmOXrPQ9oUO/9coYrordIn2gDcBLvm+v2/VVzd+3t1NmMM5A29+NTroorOOB8fUCsp+VqRdPOawnEWXegZAVoSp532TpkqjqQ2sNURU+tu1lngfnL9iJDZWAws91gviS57XVmHwW5IeOQAIj+R9zMkbMNJyF2jbGfbLOdoBHUMGQGjC5muurpJT0wbTNuu6grOXPp6X7Hv5EznQ/70cxgbgpucuEAbr8Mtz6aAhxd0v8Or7Ua2ARFFD0t3pezNiU/mgYHVoKxZyNDknSgGmT1OIzoJ5JUORY+AkFHOq+yKX9BKJ/U6lTuwJ7emj01wMfAqyavJfKQubjVp9MAPFUOKNhLZvQgxRPGmRvbTPVN9WUeqB4xAaUbWz0hRQ48x/1Khdjdr+7D4koAgxgaetdCN+IqQ5AbEQlVe1YH+QR0IQApJG3BVAODENnIfZ+qZuVkQ1Tf6oy1kp4GAAP+vdKBQHlqGHf9WioZVF2BjhPg76YvdYGipqNb1Acs191lAn5QFs3m+StTao4LRYykyk6VjcnVAH0rpkD2RfuM/Ot2SxmN9RPoB5hceAovnH7rnWYTTENqK6/VQalB7IHt9fuzBYz6ubeJj7Gq43msri1FzyRVXLcV7jSWcnYEh8Lw1x8i+kyihmPfot3de1TuR4BR57MEgbkCEGJo6qFDO1dfM+06+b4887CJjzIfw3PfM6WXEVT/r0NkSW85l2IsTaX5mmVUx2vGOxUo5EZwce1Hwps8GoC6qpjTOLNBpMfI/AUvJR23pKkMUI/MwAAMa2BGFwyje4z0P+S2bKWE45GWLJRrIxTxbyHkYSBGkWpvT08O0++Oj8xMhK6tdEisWHnf0O1FAAWeFQFcxsAAAAA==',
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
 ASTRAPAY:'data:image/webp;base64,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',
 DOKU:'data:image/webp;base64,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',
 AOV:'data:image/webp;base64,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',
 ARENABREAKOUT:'data:image/webp;base64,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',
 BLOODSTRIKE:'data:image/webp;base64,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',
 COD:'data:image/webp;base64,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',
 COC:'data:image/webp;base64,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',
 CR:'data:image/webp;base64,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',
 DELTAFORCE:'data:image/webp;base64,UklGRpQIAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSL4FAAAB8MZs+yJF/v/dVY10I6MwPmvIurtrw7q7uztMGNK7+3Z3d3d/v9fpt7utj5AmE0II6fUlhHQqd165cz6oV9VY1VsebURMgLzd+0Vh3n26kHNHEeRbOPVqzl3FRL61NWwq3z4O07m2lijfgt+Z5tvxqCW05VLTjLOEBRNNeXQXSsJHuS2HFpgzjKlAZDcatjB/voKCMRNI8Fdr8LXc6UMBZxsCOQVF6c+Z4F/mAOVoaXnFGc7+FeTLmSjg7CmRIRSIODNXWt50BiirZIkpgLnZljxZjwLK+0S+gwdlNEe6UMDcfEn2QfErXfnxExygXCLh8+bAxRw/yY0DUMDZplAuQMEwAOXAnAjHzQHKgVKcdQb8mbiz8TAfLkUBxw9F3oni7NHmZ8wByqW5UGo4AKVLVqCgrJW9UQDXKOXB+1FAGRF5FIfyIRH5JgooH8yBlShg7s1WORzFTNtEZJHFUFZl35g5QDlDChPOUM6Q+D0o4KyaeUehgLN/BHItCvDuu+6+/R3d4YwzQDkq4wpTzgClT9renGtEhvfSQA5GAXPThWy7mQhQviLBz/DPu9leEZFv4wDl5kzrdA4wtQUS7tPfv3fvJ5hnolvinc4Z4Fxnln0BBZTbxB880+CJVvHfjALKFzNsDxQwN11IuBs+GkpiYdoZoPRkVvAPc4ByjPg7lZsl7dEo4OwfQVadRgQ4q0rilzlB0o+ZAyLKGdX8qjNAWZ2wFz2ylatQwNzrzdk0hALKR8RfeLRbtvpDKKAMZ9JiHGDOtSfs2Slb3+acAY4lWfR9FFDOkO06iALK9zNoHxTAZvuWLe/2di3v3urly/pmDUDZJ3PCF52LYWxnI+7chiBrLkDxm9uuhl+5IGOKc84SdlBz88VseTfKDq68O1OWE9kOH7E8S6rslNUM2f/1qfrMDl+fev2A7Ah22uz4v3cxZSDSUiomS9je3uIppiwVYqWWVKWiv9Qk0loqeltFglLRX4i1loreUpO0FlP6AI2iKHL8vSRVzEVRFDWi+eAA+EqsI4oaEeCiWT1PRAaY7UixENAoiub0PllnplEUqfHloAtDoyjS168SuQ/TKIqiOR2VDZiL/Cn8EdfIb3AkBvvBF2MLSHutSMus49OpDP9QG8nK6g4cibu1YiR+Wl7EkZhg3HHKGYPlPzh3o1RxIycNlMunDQzKgQlNA4PlM2dg+JSBweUiI8xH7Jrq1fNPLZdPHVyx2Fl0zalnlM+rq9utAzdz/pnnlD+neknJOXftqYMDA+XBPeR53F0nDZTLpw0MpCiJiFwLN0gVVkjioQnev8ISiS9Bwf4YpGCD+JdCTeI/g9064K8iIiuwS0tQl8TgOVgg6TEWx2722fNj1epTv1u4Vf+A1Z4fmv143HFiCtM/jFWf+N390gW1MPYL37/OvPDiC77WYLAI9TCNPTNWrY79pphmUSqHd9m2WBnbB3UtR6P1phR4H03zS9+jRxFvtHZsjcPbnmZB7Fofl/f09/b0h54vbF24QblGpGrckUT9kD336t9nRWw8iP3E94zcylx0xyJZDDNBGs7u6e/t7QvSLA/CMHgErovtKvEglEPg2wVvmOJ8dCKU8AgitzBpg/iXmtVLQRgU/gy7esIXHQeLLDKbLQVhEARhEOuSeBD4VHVqU228pnPudnlKG69MTE5ObpnYIPvp3PzU9PT0luk7RP6qukKk5fV5jpC9p8Z1Xr/gU30x9HUTWX1TbXzK5uhpV/1zIGuIGu3SRcPVN9VqtQ21O+QZbdQnJicnJ2s1H2kPlGdIGRxC8gdFtsAakc/B49I0i/fA2GJ4NaG5Tsq2xbAlELkJ/hA0zZD8CamT0lepVEa9leNFLn9o1Lt+dES6hu8fit8/dITIDZWHOqV53f3DS2XV+vuGhocfGDov1lqp3Bb4ZOlIZdTfI+2Vyg0iEt4/+u5uWbquMhofGT1Obq6MJvve5j9WUDggsAIAADAVAJ0BKoAAgAA+oU6gTSYkIyIkFAmQwBQJY27hd2ECcC+q8dHvkQn/tO0W9IDzAboB+u3WAegB5Uv7h/A3+y2CQPwHY7GTKghnfiv+p/YE8pn1fDFIkxutTDsqLr3c0gVIwch/YriZUts1IAwJf8t7lXsM4ApOyWtrfC3ElmyJVCNQs9d783kzVEmCaesX41Zuz4FMeN9I32512pI1JD5/Oml6HxJm7xwyE+p8HI6PMAAA/uXEAGHzxIBfBpk5M8pXof3VUWkqbVHZcMwTHyqmSN9sC1GXhQ9vbUlQ4PfixE9XYK5+fua3BdYfvmKUtP3vL/VyWAwSt91zucF792w5mT/u3JDv77fSGhGWiuNwXICtU717P8ge/jUBxxEfKKqThHdwozd4YWC3Ir32a1r/cBCLTC9UbFNshEaXq+baTt874dvRI8c1EOahMidVpePOswi8esZ2cWSM3LcOB+heWEXd7rxNI5EqaUuIHIaDtlMhJR/PHGXRQuKOGwNlMzQU2RWzR2uPyn1FRlG+3ruvPJXKge8m08UOimBVFUm2PebafOrSpuh+flY4FKRkfF2+iaOIw/UMHCDstcFSco5HDbpPqtZQr5ogFnrCEY1OFtMbb+E6oaIvS8rrHoeXgAfoTgzMa8nLL94DKafjKhLxJLWYXupkEFiAnAeGvOooYspPn5jHyqOYlh4cOcs7Zx5HXRwV3eCr63VYSQmC+9HXWWPEYf15giUEBFaUncutgg7FAUxcQUAcnUVcmn+ho4RF/Kvx3pcaAorNSJSenUX/HAh6ooW1gRNIgO2iIKFBK5xrUcsJEc/D/o0ZDJpzXUI+QJ//DRQzKj/+tbs6aZblk7fALEZPP3b+eovMoPvTuttFg7m2ZZL2Ch6Gxn29PxsFbA3ktavbNklOpgAAAAA=',
 FCMOBILE:'data:image/webp;base64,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',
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
 MAXIM:'data:image/webp;base64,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',
 INDRIVER:'data:image/webp;base64,UklGRm4DAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSBsAAAABUNS2DVT+pIvg2F6JiAnQBzo4/sN/+A9EHD8AVlA4ICwDAADQFgCdASqAAIAAPqFKnEsmJCKhrJPZCMAUCWYA0MkM9EByJnAJmX1eZB/8B7Jdtn5gP1p/XL3nP5L+gHuA9AD/AdQB6AH6zemf+0fwn/ul6QDRBWzoJ7e8pLIooooF1PR5bArsxcOulH2JE0AZd1unycnW9XtLPLtVX9LgSc9fZ8dYKrsL4oXYf6kPT/FQgKYhm9VNR929r0sK6FE9CKd/3+OPnXy/9uV3jYTZpxmJrAb2WlpwmXwxuVQQQPzJIAD+8JCj/GJpEGi6XUuBs/vobzov9DUrNjw0CB1SUyAqkLz2GOjW2xN+79qDdNWH4qQSKxCQ3Ub81y0vDKiyTI1HCxnxjh1vQP3xUSbvjyBj65DTd4hsLYSlbxRAi+1c6GWRj2etoyl6E0NQuZoHYpeR65WZ9YdmY3H3hF8R0gtIPTqo5S5RiLk8rSsdqRq5qfQiqfWSjcnJhV7/9QSO2cLd8pYB1Av7RPmcAz8mMuY62Os7zfwx/PXZuV+HJkTQ8RqMEx0fKrgQD9eiATAQVlj3QkVp7SSUv/0vTC15JM2vqEPkS8kh3DFCwSNqFgR0+Kwa/UiBkUg0VPzOt/lqcDLle2MbmhTTzZWduoCT540Dmxi66ES3NTxrw1yBqHXXV//6G/epncN+3V40QajabIYLHUYp3OUqD+Do17NA/9nbakqKxPpPiKsPtezJ63VpyabNLE8LxHdjS2Iwa4W3it2STloLOfvY3cZf9y0Dl1d25PxDnlee3LQYlfpJ3puxaST9O4EHPu1/dWlnZ7XwmL5NfJRZEAUy8EmBe4RQVvFRc+Nm2Xbdc9XMAtcAv+zF6Mw4EjiLOMsySk2nxM6QBmu5HIi5ayLb/H3Pz6a7xbxv8T0yS12h2b2/3OSKDsy9sXNap2i0Efs60Hh9rdhE5jZkb6xjI8UrtaGhuIhX2kCzDTpU9ff4fg1WbkKCYQjkNp/ob95ixXEk0uhZPM9IBtXVwOZVEbgvtypaFDd/nC5422FJKWl09N+OGlm4xnsMUT9RmtxnQtobNmUAAAIPuL/8md5EuAgGUr/gohu+iiUgNH8vv9Zxv3Q8hQAAAA==',
 NASIONAL:'data:image/webp;base64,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',
 MASAAKTIF:'data:image/webp;base64,UklGRnoFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IOgDAABQGgCdASqAAIAAPqFGnEmmJCKhMBgIAMAUCWQnAtgoQKlRHgCGqaD+q9nRzfz3LPc7a/97d2tzx6If616gPMA5wH7M+pbzk/8h6zP9j6f/nY+zN6In6zetZ/5/aK/yOC6PphY02tMLyGtN3VaKT6tB979Ii73G3J7s41ZTjppS83imB2NjxeE2EjTHlvwt0Mqu/NInmY9oA9u+wCAoG9dAzzjzAbZ9KqF+Rz0g1yJVzJwfSzf3mxv2r+znYeQu6nar+Ay0tL36Q0XM+hHtBLNYKJboMlqcX/Yv34AA/vND8y/eeer0XmflqgORtyCtiBbVa3l0r5kS2xUWQVrAYXdER6T0YQx22CjBuV74RLbG5UOor465AiNXSswa+26TMRhWIZqsUBXNNRAtjvluerltMD5PDFiWN6UbMbBiSoySf8J/YnMDJKNxNfDH0b/Ff5D31RjtJQWQ1BwDv5j/H7dZu2i0cDtNY3q8b+2gvaGDWxBCEGifwR5B98dfxcJoONQQQbG0tIv5LxLyas2io3FNEZxKxsdsuZnhBOPrs0QaDKb9FsxLwcjDGIGlBTkpLLVGTAhfEcqUx8C7IGcqRqtaFevnCnqbQFJte2PWxrpov/5m4C2sAR+FhIEvxkZju0krX2+ypFTILKLGnv1L1eX+WhoVMzZXt6ObsqnNk9G+XhSagPmUL3NYK2f08ZgOzACPuzdhb/7pdgCoGz7YRKSfZjPNUtoAaSMnnqkVEYU+cd2cfjfjrWRkRfdd7qfwOPOJxPN7++L2Tk92JGb6K21IJNKwK+uS8fTp9nziMp7SkbreIRVpqnRELy08x2+wvyRnMWwmvRuPhqLPeTlYTcCtWH9RSVxJcYOWHNZMjlmj1zaaufjcU3dcVHQonIcnLaOeDieyogn7qyk4gzAG+ALgqba790e+FHuCbfdJc+ew7yfG8C9BinQ6yYJs9AcJta4ujTm1U1UNw+LJfLo7Ed2zJnAALM2HG+VVX2NY/6EYYlsWfJe7VpmqGisgBs+waGwJyQstI738RD7q0BdhT7uM3W+JYbMla+0VWHucu7amAFoHU7B5AdUp2DJj1ejfKKPVYHRqWgtYGBKvzq7MH2h8n8AoN5yI3NUNIURzzCilcWatt58ieRI7owPfSxonDkLhcxPJUnxXO8/0hvz8RlTpHubpe2zrsuac/VWNEAOZNHbHwSF1cfszF9RLqAb78WWepHfzbXC+wFMlYjP4wzCCaEq/BPXyaYAWNelwCL21HSELpsL2OwhKoDCCUlqxq9xhYX99tdTEi0Rfo8rZgeq5Z6+AHi2WJV6pe7KOcmUPUyxw3bOEAAAA',
 OKEGAMING:'data:image/webp;base64,UklGRh4GAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IIwEAABwGQCdASqAAIAAPqFGn0qmI6Mhq5TqWMAUCUAZvz+YDYW9vo/f/mfUftmuew04f0AJs8rtzgZbGkXmneRY/a/JsRlgN6uxasGtRYTT7x/6fI0cKnQIAKtfvzG4yRdT8xVp9Wr/2RD58VqTb+SqPaM1BefHwBmtAbdWlScHn7dw+hd5DGb12FLspRrU041+CwZ0+B3I92DLRd1Uhz7abtttmOBw447UPEPxoJ1ld0uH0wdb9FXz4yQJ9EbjvZaZxFtrdXT8eRoRdHO3OTMc1vwg2U/5gAD+/KkO/W3NlJmOkfNEE/U8SglQHfhTpBhdZn40uWgwM1xKHMyiL051RSTK8h+Hmw8pEtX0/I5SXrkgcYhtKbFHMSTtfbNooH3RKbZbU+3zppTzIEMZDnFP54+LuK2varTk5YhmV2KmDHofXcCybY2Vo+gZVhCnRQA9DpWqzkISxqzlY5WZV/3U9z5katONagt+9tfnR+eAA7RWXAONzMYYOfkHiWxsdYupNjaaN0Mw3n9sADag9MYRITVqZCzfDiJfjcWPoKgmmQ4rk6USqRTcTMjuHmIWI85B1eMcjDXIiL5JklIgZPXZe0zPf799Abu1Kq+JligTObkqnvsmAhvM18FX2ijhDudffxWBy/cM51mZ8qZPMG+BS1pOIClJ6rb4ctASZhy8Wg8IOzE9rck5Lpn6XrLo7WghhXZXaF5ToGPSZaByoUGNehVf9dqH81UHiL3Ua5b6JmkgJs15jvRKxZs877IJ05E74Ob/NH/mudMrK2FEJWzJP5xPLX5ePydaeRaM7AMDPYVa/IyXVzk3yU+XQjcG3iMLMVMBvZW0UIuD8sZTGk+1xh53d14UHPfXWLSXIMbYDi2BdSF3wXs7pWzCx6lnLbBeojcrqSuxn1TTaOgiC5EqnInRaa1rw1CJmyxLAp6+DWuye8tg06oiITtMI4E/JHsYOGklh+RQ57dZCr955nLeCF4P1fnvDr4Hdu+PTIdQ4jQbGfBiX3LtHm2YRT2fbK/xXO8NcD8hVMB3segmPFNF5wWN7iPvBX9qG8YsTk9ZTWOcg+NghIR4vi7Jh/jWZTtx9AE1SjvIyDl72++0GZek/u13OMajV2R0LuIAQEZXLSQsv+0vYlrVJ0YMYflDy/CSwNRYLtRIbtjKDkGIyc8J/jAkmlx+Jt8Hf3NBh1MIBfA5ZoFTPcBYFExY5KFt9bQQfXkLkmPM2rOa1wsLEUYyRT4NfSQg8k7ju2HfhlM+qDYzDZKIiC17pua0jKFzYxQ+BrcRfmFh0G5wrruepFPcAZOOvLPr5Uo+Q+IqwOmBr2t7Q8kKhlV/beyDmPxNazfIyABBjKSbZRnTynCeftAuWLTIs0UK8zlPhKXga9fa+clGW6zkC8pkZFM6PSiqZqIXo0zRryU835cyLyWF6fss1tx41JO+FMKJcekfnSayclTs9S/ux91ZfNP0kJ+jUHvp68/rUkhttO4xN+Vrs9/3bVd+oYf1X/CwVkDxVDVX0c6udbqKxDvMscGyekW59MTvPxRvd2JIH8vagUVNAAA=',
 CEKPRODUK:'data:image/webp;base64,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',
 EDC:'data:image/webp;base64,UklGRgwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IHoDAABwGACdASqAAIAAPqFGnkmmJCMhMBaIgMAUCWQAy95l/oGwB+f3lORY97fv/xXqz/M2878wHnO/jN7cHQ3e0P+mfsAfqr62f/a9m//QYLD2QSJXYqmpqtm5kagL5s6BHD47wvOuwjBrKGG/ZxJ+RO9RYU+3JT9heiK65P7f/9DfTg7huWOUTDn7VU9KFZfddRivoTh7jLGoDfDMnSfhJctqwpa1tDX0PnhprbcQVfYMSo30T6Wbi9jYrM9PGA1+omXoH0lbAQGQ6P+/bgAA/u0SrKArQKfOp49U5GuvieQaRmBJt3hJOqWrhOVdD+2ABPjNtqp2aeElstxH4QnQoTAI+fx6hv3UqXGmcWuaiPP085PV+DVJ3HHD6GgvR8lU7NjlS3WfVvL8YJiQwgZu0AX/ZSPEdr6GSjf8p1+4vMkdvllWYG9NS9hEoRTja9PhrsmeRRU/AAYCRq23mVTUKoVt2a+0tYPkIrD7D0B0kQDd6757Ef5F9HjiboAASbrgdPeBymitkfbaj7wN4yIsddPk3LQOG+sKppTXTKtEyp1PwbVY5ATqlfkTsIXRPhFthf9tGWD0vgDyoBri0crQYJxMxy4qZO15ygZAZFVdmggGFBUx+c5tLoAhEccHkGeThfmhf9ffoWyNy0fvdNe90ICgYYoEY5uZ1cXDekr2wu/fskct1xz4zhhN11Ttj5XOAowf1Cw3RrIe8chPq8NKa6t1udHfzkRO940Beq1qIvPC4jc0XjmItHDkDo2H1H0w3UWOgPcxpTNfJzXG7kCy4chBMz8aW95DuiDcIA9IV5eP/kiNj8xV+bCKBDU8JSSiDA07kiNpoBUIvIFf1rHViIISbfzm1naQDXxQ78V+LIKfxI/RWL3v87juQoM74OC9T5msHeh+uuJmpbSLM43VrGHWN8ZxzP9LBFrgGnd7PtACHhOmG5fHiRXbgAAAmAzRU42L7w7NCh/YEBuoAFVUtWwE/1mqZkft3knYj2CYi+ryw5oa8Vr/1gj64vYHH18JVw+IrQqNLpoHh9niTpt14hXMsIP4TM6sfMPAkBDWopVf5uoMIzsjj5K6KpKOXCN5ir0ZADaTlyofajW4hneyZzhTy1Gvrzjn2P8//a4d9YUM+qpu/5TrxvQ7UMVNS89PtmjDsQ/fzXWD9VHH++ccQ91egWb+d1tWKAAAAA==',
 EWALLET:'data:image/webp;base64,UklGRhoFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IIgDAAAQGACdASqAAIAAPqFEm0kmJCKhMPh4AMAUCWInAtgoQKlgJAPwA0gD8AFfqwh+c7dsd+F8tLIg+P5p88H9m9Vu3A8xXnD/7TUhfQA87O+cvQVoMtjSvtBiAusJRjS4UfKh7hUucP9mexZrg9FS6iUiPMlh/GKOf5eakmNjYE2keA3cSaHhe7anvOcuZARPZEhQFA1B5Q+O+5d/FA/iOGVB3LITTtFyBxSEwyBwXs5HPnzw3ORsLoUf7F4FLOUCYW4BGhhQBXQjCAAA/vO5ygv9B+UsOg+ssZFufq/XeCXaJTS6P5gySvto0JKy72wSeiYFDIe3YqCu1bT0xiiKO4YaWZBaLVbzqalItBVzx5I1zuRKba6RBgnlDPjPU2+ZX2MPZlNGW/Za6OFXxicPbfR96H2xXCgjl6x4r+qd0mywlkQM8+C5EsVYif+ur4Oicd7Nfn7snQbmTYnB6abHglPLVZzfs8AHksQJv10jL+iC15TjAaI2vx05chN8l990Yuzv0IVqqMt7DrsXZMlzc1m8cf1o5PSBPxLY8T/XNORyMyAtTEqpFEt35Vg2vJCkEN9Gt0n2/AlETXhNU490XXoQjPrH9AhIShmddu2TuPvHJ8vau7J4ReuiwuJ0pw0sn1dd/TajNu/+IYC77tyROwJY6P1ahOK8cBnF9outevRdKJ9PYxdILVZLf9PxtlVJ77SkCoz8rWB7wEzrlNKKpdkSzqLs5V2tUoYk18j9N1rIvHboiFyUWPM9jyDJwfGbLpTPg90btb+HO6cfstWxIm+L8uZZF8KgsIBeZVeHPDg70qKp/J/CWZxfWWoS0XzhjCXE/Cyf3MqF9BSLtBerF9bWO35+IGuoK61xoNKabSgbGR5AzYl8P2LzIyeCA1mM/IrnU6RkQ4O50LCaSRqrCdb1lIFbpMIE0Z7A3xE3GYk5324m+qmJ8rRLgRCUnbJnybhTLYjuFjq5lKo+RAuZ6Us1/saCehSH8f8erY1VqBsb5TytNraABFAIW0vXKFR+1mBGQKYjZTj/n1ig2TMdMnxLfRI/RGryUs/NLQvaWky4K3Hszyo5dahYei33pw7hz93bWLXyh/Zs9LQ0QfXhg+96LmVigvSa8bS8iARwHOM0HABCUNu1B+WZThztmYpAHHw2CY7tdMrfnWDY79yEfBTrghUtLAis2Qo2TNfG97lc2ZmsndUy1QAA',
 VOUCHERGAME:'data:image/webp;base64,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',
 VCRGAME:'data:image/webp;base64,UklGRlwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IMoDAACwGQCdASqAAIAAPqFEmkimJCKhMfh4AMAUCWQnAtgoQLoX2q8QAvgBgAGFzDj+q2Det0f7rvz2ek3xIOnh5gPOh9AHnx9RT6Fflu+zt/osk08wPoHZRGNKsW6gmXzNUZkZ7tM5Su4rGopwvE6uGVfTUHqNV2fRrQmht2etMND85+OPwCLBq4Z1N+GOMSUV6FbtNVqZqh/wm13GNM5USG2Phpiy0QzEDILySfUdrZWSgvlYkOefC/yPhmyR5iEK3EDus3bQPK17/WtsLTyKfuOOoLZHQLuQAP711dpU8I/W2i9ak5DYyrY3VDuN+o+96zJzJDdScaxXUGkCi7uZvNbDdbAmyka87adZDWrySW0EZkLbqQBb0EkEJU9i9ezU4JU6D5ZjXNgD+xm1u8T0KgmJcwRC6/94RJ3NaN87fwcJx6CVPuUu7uuss7Hfq/n+30U0QA/aBZDK9OiJQ5AD/wt9+/yosnnCRGwb7DKrlq1YOPTQ/mvrogoRfOsnZy/HRF1XD7tQ8nxhBReAhvaZhwuAdgIMXvvyfA133n8jBlnqkP6BTNsgtiL+5HyoNe0S+SWs38l3BN9ZuxKSXy5zXmh2/wWhgcnNj0rgbPJJI7Ghnn9mdSf982G4MEVKTlbdaRESAC+weF+CxLvgGFKYg/8Uvs2ewwQgyWDoqk2xF4aFv0WoQdcuWWv76HYiRLM+aevZ17uw+LLEA6OUuV3ORACwuRxnlip3ra7cHn8nztZAlYvaqN3unVYJG5PPrF+KrzGW+k8VG5uBMFP2DuR2kzSn8QkYCdHZ+a4T6j182GKK6qYYeI75uydA4AE9elFlM3YomVRAJUATZZKX78O1kpkt0BUsC1H1w79ucMpsaGQO1FqxFFaG2aBOvYaOwLKl64AHWrtBQNne0JD2A63oqjIyQcvNo4HYhqqeZFT1dHwy2trSFXfLHR+ZKcb2uixcq4SztgzkrOO9lcWhL3f/5oIl6jB1RQw1sx/Ji9nAC6rw74PbYkgO47lgcqKl54KtwQX15KmYCjPJ3BBBUs0rfObvxvIbk9gJj6as2tkXXuG6quygYQm3WnBvrCrzjOpUaNGKMgAwJA+g1zB9yZa3RONxLf4Na6ZQSD3YoCqtb5//RIMNObN2SnQgPN291cPw/jUXL5alpOVvARkZMDQY9zgWa6HcB29XllNyrrEDKs/TqO1p0ABur94E7J2nh5Glto9OuWW7xhAhRwzwiJA2g9AFGmT4/r8khK1viv9EevQtLnWfyCzsBh5Y4IUCpliSNjf9fCAXnMQEAAAA',
 PULSA:'data:image/webp;base64,UklGRjwFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IKoDAABwFwCdASqAAIAAPqFGm0imJCKhMfXIAMAUCWYnW9yEQER8/53ZmvI4TbYzP3eYD9gPVl/0/qP3in+e/8Dgbr947W/8tIgdgQZYqf7jHu4WHnFGaS5KJib9L9sHu4U9gp3jBt6Z3ukP1EQTYEMMd+3FFgCuSHVGWI2ToeF+vOqcmgx8E0cy3MikiZ/fZrc7QVT0ZLmMmw37d+o2Hgw/OifA4ir4bJAL6w6Iehh2qAJ4KMpToGzrAVWDsL7ZeE/bIGEewmhAAP7fkC6qF6VUauKzttht2tVc+UetEx+b3GKREXnE4skMH4apl6FZTOKcqLMyjgWE+ah/yvkxhc87ztLvY/5ZhBMvIW1nGgbJELV8TrBOacVeQMGJVnVRq1IKdD0dgQJMaeH9W5iiPaHQL/eHu7gt+YaeGwTcqR4vUXUDc3IVVOsXhxOQ+6RjmrCrMkWAMir5XDNBpgRosYPW/Ji6kV8HQhwEzc3IWPpJFarECKFPKl/IDgdfP5Z122RuJ3I8f0GEBXORQiCY1Tq2FzHl7N9DLOQ3KA5eoEs7e1mKoN+BjWaXVrkeTb70D9GQFqhb0qKIUcYEeL0NmtQTX7yNT3T1Pi/08QtmNhHlAYJkq85jMbABXH3afm/wA3jsJ6AUC3kjiZiStJEyXABAIA9A93bu1r+aIFaZp40vf34KUfLrX3codrS7r4PeO94aDoeUqIsb2+TEc1ORs76prxLzApd85V3tzIvRVxVnlz1bUY0UTDaP37LQAOAfd9NATUoqNnLxicTdDiaNSgF93Q3/cY/ng9NYk7wVNJ1XL/y972YkK2vqS/Fs/BDKEQxnP6s+OkBoHoTlqexWtvKHkBVFkhaRTvKb9OtrVtdxFDfAiznJlzGUiGavp5VE9BsW7sDdQevezWGxWMU6L2Q5qMj8GkAvHQpIotXv//M6aIv68AL9vtB5E1lLeQ8UkEAaYYJ4Fb1HwJxv9dX5XNCbK8NYqWJ2r1dLwNkDPmulM6k+DQdAQObaSOvxMy0+3n0IBbzFmXEnihiGwD0iNYRyOVW6jHRd4AH7+Kmr7//4nQhEkwQawDY7uJv2pjfGBavIwfExGpwuj4aZ920QyrvbFXvAicF1T59Yc/nvKLH/soyfNbMynb3EDXraWkg2H0BUykN4fAEHFnIqc9UqM5G8uMTP09wviS4vwlD/Ipw7xPLa2uNv98c6OC45+U9y1NsacWm+iXz7n519CWDzfVjO3TkUaxO2DZj2d0GAAA==',
 WEREWOLF:'data:image/webp;base64,UklGRjIFAABXRUJQVlA4WAoAAAAQAAAAfwAAfwAAQUxQSGsBAAABgCJt/5uIKLBxtIN0OAFHweHhEltU7yuROOz2omK5Q+Y///nPb16T0CbfFrURwbBtG0fS97+ygL1A6a9iFA+nJwlGATSSk+kwjvZLc/xM4XweN/c3vr0E8CFYUbAQPMCyHe3lqfUI3huF07yHx9buD405uEBBDQ7mjR0ZgTMKrDkY7TTsAB8ouMFzsP2oyjUpAqZcV7akvMIhoWNV3u7vg8oJjodoG451TnAcb7VRipDpFvtUcaaEOaqbBi3wSOlZbBjTwiGmo7X+/hVMDQtfa29tPHJ62ut4NdPD7HUNdcU7eOp5JqpM8qM/MEWMj9zgOEieYCHO0sNr4ullmRE0CcyynOlyliVB9TNJFoTNYrqY/uXff/79B37/uQ/93I9+7kk/96Wfe9PP/ennHuVzn/q5V/ncr37uWT/3LZ9718/9y/ce5Hsf8r0X/d6PfO9Jvvcl33tT7/3J9x7le5/qvVfx3q987/mPYgkAVlA4IKADAACQFwCdASqAAIAAPqFCnUomI6KhrZ0IAMAUCWInAtgZdJ8lpytggPwA0gD8AFobzf+M7a8MHit89l4I7NCXoA4wD3AeYDzjP8z6gP+Hvu3oNfpn6cHswV55XBW0y0NJfNJ8p5s3ocf+2eO/RTBEHi5q62Z2s1fG8ZUejdxe6E76ZIwmlDQtW09OeKFvSkddbPIMAduIB1OKayAp0GWl7XUjaANmZh3AfnoZJ40I5t3Co6VfxzzqV+FJZ7P8/LoNtbAVOdEfAAD+dsTmZ9HucwQhVAdIkPbPrgJBa6JaboSHVlqWb8IOQnB29oeBIUDiyr5xSjHgtoySGI/6MMA2F/N2K9lHaqGlBPMMTKOA5g3YeTCdboH4Cd3BvNdkKcugJvW+I30feh9sW5h1od/KS5OtktolFteHi/RRrEKt+kD/gHBrIkeR8f6kmJPmvFWJfEc5hbskMkzrXdMrgoDe7I+Sgr6/2ZVL4WvOro9j4KXDxDyq4S+c3A617fxCVH4lEsLGmAKuOoKAD7/z0/4JB2s72/X9gbUsrW9RxfcaR3aLpv4f8af5qH7t/y7F/UGXvyVYfvG7ugNuRx9aV5kfy50m42mLZDkBOxX2jbdu4M4SZo9g4y1HemOc0r09pOyvxurMAXhS+RNVvkybEQTobGf/4i/n0bbKMSw6rGYQ5LDWHVdKRZ17itu+C3m3rGxdlZ0i97CHg5k42yoTi4xmAXlN9qGXcUsBpRPDnTQWH8rax9H5mYZh8/jB1wnpEk3yMkH6rFLOfe8Oai1CWaUe+3t3nO+B7kG0Dj/n3zw14i7OyJLu1W+6T+BbFhQ8l+9cb9kgNZ/Ple1M417VKDN7gniTQsruCH4id/hWBzvsrM0k3urZlig041eI4A/kDccDgeXwR5UjohKNpgCD446QiATUOgFb8LUWBGr85vlqun3acSjbLCvpw8LDivXMDtV/eJqefwSle7rZA0HDXltpQkBYSBGl+UAiCWDhjwHqJg5SiWYiwCdRmx9Kw/yd/CANWEMkZ/+0Da/yJKjuK5f2utUe7vY59QyTufqw/iDWbHwN9hOILuiRI0VoYXEQxcqVHizVy3T9tbgSehPqCnNqe4q9I/dfSwPIww1Lv7OS30lAci5tRoK3ODu6NQ7Pjh4NAOpJ1KkvsYZVsy//x1RvOBk/lzXCu2oA+XmdzOKw2rtyX7lN99SkRlv6Lhc+7+m3FNfegLnA46les+5kcYnGSAAA'
};
/* REQ-OWNER (2026-12-03): KAROSEL BANNER GAMBAR PROMO sesuai produk
   (gaya Orderkuota 12.12 Wallet Deals) — 5 slide gambar, TANPA slide teks,
   auto-bergerak tiap 4 detik, tinggi karosel seperti sebelumnya. */
var BAN_SLIDES=['data:image/webp;base64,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',
  'data:image/webp;base64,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',
  'data:image/webp;base64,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',
  'data:image/webp;base64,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',
  'data:image/webp;base64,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'];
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
    /* 🟩 rev.11 (REQ-OWNER 2026-12-11: "saat di aplikasi login untuk di web
       nyah jangan ikut login") — di WEB (browser) sesi/token DARI APLIKASI
       diabaikan total: refresh (tombol ⟳ / tarik-turun) tetap menampilkan
       GERBANG install / ✅ terpasang, tidak pernah masuk dashboard. */
    if(!isStandalone()){renderAuth();probeInstalled();done();return}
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
/* 🟩 INSTALL APP (2026-12-11) — REQ-OWNER: tombol install di tab Info
   menggantikan Download APK yang dihapus. Kartu TANPA deskripsi/panduan
   (REQ-OWNER: "jangan ditampilkan kata-kata ini") — hanya tombol hijau.
   Chrome/Android: dialog install bawaan browser saat tombol ditekan.
   rev.5 (REQ-OWNER 2026-12-11): "untuk web nya khusus buat install aplikasi,
   tapi untuk di aplikasi tetep utuh" — artinya:
   • WEB (browser, belum terpasang)  → tombol "📲 Install aplikasi tokopulsa"
     tampil (khusus berfungsi utk install aplikasi).
   • DI APLIKASI (standalone/terpasang) → kartu TETAP UTUH, hanya TOMBOLNYA
     yang hilang otomatis & diganti status hijau "✅ Aplikasi sudah terpasang".
   Perubahan display-mode dipantau live lewat matchMedia('change') sehingga
   begitu selesai install, tombol langsung berganti jadi status TANPA reload. */
var __instPrompt=null;
/* 🟩 rev.8 (REQ-OWNER: "walau pun aplikasi sudah di install halaman web tetep
   gituh") — penanda PERSISTEN "aplikasi sudah terpasang di perangkat ini".
   Di Android, PWA berbagi penyimpanan (localStorage) dgn browser Chrome —
   flag ini terbaca juga saat halaman dibuka LAGI lewat browser. */
function __markAppInstalled(){try{localStorage.setItem('wk_installed','1')}catch(e){}}
/* 🟩 rev.11 (REQ-OWNER 2026-12-11: "jika aplikasi di hapus otomatis suruh
   install aplikasi lagi") — penghapus flag "terpasang" yg sudah BASI.
   Saat aplikasi DIHAPUS dari perangkat, flag localStorage bisa tertinggal →
   web akan terus mengira aplikasi masih ada. Flag dihapus otomatis setiap
   ada bukti aplikasi TIDAK terpasang (probe getInstalledRelatedApps kosong
   di browser ATAU prompt install muncul lagi), sehingga web langsung balik
   menampilkan tombol "Install aplikasi tokopulsa". */
function __clearAppInstalled(){try{localStorage.removeItem('wk_installed')}catch(e){}}
function appInstalledFlag(){try{return localStorage.getItem('wk_installed')==='1'}catch(e){return false}}
function __inAppMode(){return isStandalone()||appInstalledFlag()}
window.addEventListener('beforeinstallprompt',function(e){
  e.preventDefault();__instPrompt=e;
  /* 🟩 rev.11: prompt install MUNCUL LAGI = aplikasi TIDAK terpasang di
     perangkat (browser hanya menawarkan prompt saat app belum ada) —
     flag basi dihapus agar kartu langsung balik ke tombol install. */
  if(appInstalledFlag()){__clearAppInstalled()}
  updInstCard();updInstAuth();
});
window.addEventListener('appinstalled',function(){__instPrompt=null;__markAppInstalled();updInstCard();updInstAuth()});
function isStandalone(){try{return (window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||window.navigator.standalone===true}catch(e){return false}}
/* rev.8: di dalam APLIKASI langsung catat flag (sekali jalan saat script load) */
if(isStandalone())__markAppInstalled();
function updInstCard(){
  var card=$('instCard'),btn=$('instBtn'),st=$('instStatus');if(!card||!btn)return;
  if(__inAppMode()){
    /* rev.8: di aplikasi ATAU saat aplikasi sudah terpasang di perangkat →
       tombol hilang, status hijau tampil (kartu tetap utuh). */
    btn.style.display='none';
    if(st)st.style.display='';
    card.style.display='';
    return;
  }
  /* di WEB (belum terpasang): tombol install tampil, status disembunyikan */
  if(st)st.style.display='none';
  btn.style.display='';
  card.style.display='';
}
/* rev.9 → rev.10 (REQ-OWNER 2026-12-11: "jika sudah di install untuk di web
   nyah otomatis berubah jadi install aplikasi tokopulsa terpasang") — kartu
   install di GERBANG tetap SELALU tampil di web (browser); web memang permanen
   pintu install aplikasi & Masuk/Daftar hanya di dalam aplikasi (rev.9 tetap
   berlaku). Yang BERUBAH: ISI kartu ikut status perangkat —
   • aplikasi BELUM terpasang → tombol hijau "📲 Install aplikasi tokopulsa"
   • aplikasi SUDAH terpasang → status hijau "✅ Aplikasi tokopulsa terpasang"
     (berganti OTOMATIS, TANPA reload).
   Deteksi: flag wk_installed (localStorage — ditulis saat event appinstalled
   & saat aplikasi dibuka standalone) + probe navigator.getInstalledRelatedApps()
   (menangkap HP yg memasang aplikasi SEBELUM pembaruan ini, flag-nya belum ada). */
/* 🟩 rev.11: probe status install DUA ARAH (throttle 4 dtk biar tidak spam):
   • terpasang → pasang flag (kartu/gerbang berubah jadi "✅ terpasang")
   • dihapus   → flag basi dihapus (kartu/gerbang balik ke tombol install).
     Deteksi "dihapus" hanya di WEB (browser): standalone berarti kita sedang
     DI DALAM aplikasi — pasti terpasang, tidak boleh menghapus flag. */
var __probeTs=0;
function probeInstalled(){
  try{
    if(!navigator.getInstalledRelatedApps)return;
    var __now=Date.now();if(__now-__probeTs<4000)return;__probeTs=__now;
    navigator.getInstalledRelatedApps().then(function(list){
      var inst=!!(list&&list.length);
      if(inst&&!appInstalledFlag()){__markAppInstalled();updInstCard();updInstAuth()}
      else if(!inst&&!isStandalone()&&appInstalledFlag()){__clearAppInstalled();updInstCard();updInstAuth()}
    }).catch(function(){})
  }catch(eGP){}
}
/* 🟩 rev.11: pantau status tiap 15 dtk selagi halaman web terbuka — kalau
   aplikasi dihapus saat web terbuka, kartu otomatis balik ke tombol
   "Install aplikasi tokopulsa" tanpa reload. */
try{setInterval(function(){if(!isStandalone())probeInstalled()},15000)}catch(ePI2){}
function updInstAuth(){
  var c=$('instAuthCard');if(!c)return;
  if(isStandalone()){c.style.display='none';return}
  var done=__inAppMode();
  var bw=$('instAuthBtnWrap'),dn=$('instAuthDone'),hp=$('instAuthHint');
  if(bw)bw.style.display=done?'none':'';
  if(dn)dn.style.display=done?'':'none';
  if(hp)hp.innerHTML=done
    ?'Aplikasi tokopulsa <b>sudah terpasang</b> di HP ini.<br>Buka aplikasinya untuk masuk &amp; belanja ya.'
    :'Masuk & belanja langsung lewat <b>aplikasi tokopulsa</b>.<br>Silakan install dulu pakai tombol hijau di atas ya.';
  c.style.display='';
  probeInstalled(); /* 🟩 rev.11: probe SELALU jalan di web — juga saat status "terpasang" supaya aplikasi yg dihapus langsung ketahuan */
}
/* rev.5: pantau perubahan display-mode (install selesai di sesi yg sama —
   tombol langsung berganti jadi status tanpa reload). */
try{if(window.matchMedia){var __dmQ=window.matchMedia('(display-mode: standalone)');var __dmFn=function(){updInstCard();updInstAuth()};if(__dmQ.addEventListener)__dmQ.addEventListener('change',__dmFn);else if(__dmQ.addListener)__dmQ.addListener(__dmFn)}}catch(eDM){}
function installApp(){
  if(!__instPrompt){
    /* 🟩 rev.10: dialog install tidak tersedia — bisa jadi aplikasi SUDAH
       terpasang (Chrome tak menawarkan prompt lagi). Cek dulu lewat
       getInstalledRelatedApps: kalau terpasang, kartu langsung berganti status
       "✅ terpasang"; kalau belum, tampilkan petunjuk manual. */
    var __manual=function(){toast('Buka menu browser → pilih Install app / Tambahkan ke layar utama')};
    try{
      if(navigator.getInstalledRelatedApps){
        navigator.getInstalledRelatedApps().then(function(list){
          if(list&&list.length){__markAppInstalled();updInstCard();updInstAuth()}
          else __manual();
        }).catch(__manual);
        return;
      }
    }catch(eIA){}
    __manual();return
  }
  try{__instPrompt.prompt()}catch(eIP){__instPrompt=null;return}
  __instPrompt.userChoice.then(function(ch){
    if(ch&&ch.outcome==='accepted'){toast('Aplikasi berhasil terpasang di layar utama!',true);updInstCard();updInstAuth()}
    __instPrompt=null;updInstCard();
  }).catch(function(){__instPrompt=null});
}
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
  /* 🟩 v10: pastikan header/footer toko kembali tampil (mis. sesi berakhir
     saat user sedang di tab Channel yang menyembunyikannya). */
  var hd=document.querySelector('header');if(hd)hd.style.display='flex';
  var ft0=$('footToko');if(ft0)ft0.style.display='';
  var sname=cfg&&cfg.store?cfg.store:'Toko Digital';
  /* 🟩 rev.12: inisial huruf gerbang diganti logo aplikasi asli (img /icon-192.png). */
  /* 🟩 REQ-OWNER (2026-12-03): GERBANG disederhanakan — teks hero cukup nama toko
     "TOKOPULSA X ORDERKUOTA" (tagline 2 baris dihapus), BANNER GAMBAR ASLI dipasang
     tepat di bawah nama, teks bantuan login dipecah jadi 2 baris. */
  /* 🟩 rev.9 (REQ-OWNER 2026-12-11: "kebalik — jangan muncul harusnya, kan
     sudah pake aplikasi" — MENGUBALIKAN rev.8) —
     • DI WEB (browser): SELALU tanpa Masuk/Daftar, APA PUN status install di
       perangkat — web permanen jadi pintu INSTALL APLIKASI tokopulsa
       (kartu hijau) + saluran WA. rev.8 (gerbang utuh kembali di web saat
       aplikasi terpasang) DIBATALKAN karena arahnya keliru.
     • DI APLIKASI (standalone): gerbang TETAP UTUH — Masuk/Daftar lengkap,
       satu-satunya tempat login & pendaftaran.
     • User ber-sesi aktif yang buka web di browser tetap masuk normal
       (boot → /api/me OK) — gerbang hanya untuk pengunjung tanpa sesi.
     • Catatan teknis rev.6 tetap berlaku: dialog install bawaan browser
       hanya bisa dibuka lewat 1x tap tombol (aturan keamanan browser).
     • Flag wk_installed & manifest related_applications TETAP dipertahankan:
       dipakai kartu install di tab Info (status "✅ Aplikasi sudah terpasang")
       & siap pakai bila nanti butuh deteksi lagi.
   🟩 rev.10 (REQ-OWNER 2026-12-11: "jika sudah di install untuk di web nyah
     otomatis berubah jadi install aplikasi tokopulsa terpasang") — kartu di
     gerbang web tetap tampil, tapi ISI-nya OTOMATIS BERUBAH: tombol install
     jadi status hijau "✅ Aplikasi tokopulsa terpasang" saat aplikasi sudah
     ada di perangkat (flag wk_installed + getInstalledRelatedApps).
     TANPA reload — updInstAuth() dipanggil ulang oleh listener appinstalled,
     matchMedia change & probeInstalled(). */
  /* 🟩 rev.11 (REQ-OWNER 2026-12-11): web TIDAK IKUT LOGIN — boot()/appRefresh()
     di browser tidak pernah memanggil /api/me walau ada sesi dari aplikasi,
     jadi pengguna yang login di aplikasi tetap melihat GERBANG (install /
     ✅ terpasang) saat membuka web di browser. Status kartu mengikuti
     perangkat secara live (rev.10 + probe dua arah rev.11). */
  var __inApp=isStandalone(); /* 🟩 rev.9: hanya DI APLIKASI (standalone) yang dapat gerbang utuh — web SELALU pintu install, walau aplikasi sudah terpasang */
  var h='<div class="authhero"><img class="alogo" src="/icon-192.png" alt="Logo toko"><div class="aname">'+esc(sname)+'</div><img class="aban" src="'+IMG_BAN+'" alt="'+esc(sname)+'"></div>';
  if(__inApp){
    /* 🟩 rev.7: DI APLIKASI — gerbang UTUH (Masuk/Daftar lengkap); kartu
       install tidak dirender karena aplikasi memang sudah terpasang. */
    h+='<div class="card authcard"><div class="tabs"><button id="tLogin" class="on" onclick="authTab(0)">Masuk</button><button id="tReg" onclick="authTab(1)">Daftar</button></div><div id="authForm"></div></div>'+
       '<p class="mut center" style="margin:12px 0 4px;line-height:1.75">Login pakai nomor HP & password.<br>Belum punya akun? Tap <b>Daftar</b>.</p>';
  }else{
    /* 🟩 rev.10: DI WEB (browser) — tetap TANPA login/daftar. Kartu install
       berisi 2 varian: tombol install (belum terpasang) & status hijau
       "✅ Aplikasi tokopulsa terpasang" (sudah terpasang) — pemilihan varian
       dijalankan updInstAuth(). */
    h+='<div class="card" id="instAuthCard" style="display:none">'+
       '<div id="instAuthBtnWrap"><button class="btn" id="instAuthBtn" style="background:linear-gradient(95deg,#25d366,#0e9d58);color:#fff;border:none;box-shadow:0 5px 14px rgba(18,140,75,.30)" onclick="installApp()">📲 Install aplikasi tokopulsa</button></div>'+
       '<div id="instAuthDone" style="display:none;background:#e9fbf2;border:1.5px solid #25d366;border-radius:14px;padding:14px 12px;text-align:center;color:#0e9d58;font-weight:700;font-size:15.5px">✅ Aplikasi tokopulsa terpasang</div>'+
       '</div>'+
       '<p class="mut center" id="instAuthHint" style="margin:12px 0 4px;line-height:1.75">Masuk & belanja langsung lewat <b>aplikasi tokopulsa</b>.<br>Silakan install dulu pakai tombol hijau di atas ya.</p>';
  }
  /* 🟩 REQ-OWNER (2026-12-10): tombol SALURAN WHATSAPP di GERBANG — tampil untuk
     SEMUA pengunjung (sebelum login), tepat di bawah bantuan login. Gaya outline
     hijau WA, sama dengan tombol di kartu "Butuh Bantuan?" tab Info. Ganti link:
     cari whatsapp.com/channel/ di src/webkuota.js. */
  h+='<a class="btn" style="background:#e9fbf2;color:#0e9d58;border:1.5px solid #25d366;box-shadow:none;margin-top:10px;text-decoration:none" href="https://whatsapp.com/channel/0029Vb9E5xuElagoMgEjRo02" target="_blank" rel="noopener">📢 Ikuti Saluran TokoPulsa di WhatsApp</a>';
  h+=(cfg&&!cfg.enabled?'<div class="warnbox">Toko web sedang dinonaktifkan admin. Silakan hubungi admin untuk informasi.</div>':'');
  $('main').innerHTML=h;
  if(__inApp)authTab(0);
  updInstAuth(); /* 🟩 rev.6/rev.7: tampilkan kartu install di gerbang web (hanya browser) */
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
  setSaldo(user.saldo);goTab(0);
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
  return {bg:'#0d8a7c',fg:'#ffffff',tx:t2};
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
  /* 🟩 REQ-OWNER (2026-12-03): karosel = BANNER GAMBAR PROMO sesuai produk
     (e-wallet 12.12 • pulsa & kuota • token PLN • top up game • QRIS).
     Slide teks DIHAPUS (banner bergerak sendiri tiap 4 detik).
     v3.8: semua slide DISUSUN ULANG ke 720x210 (sama dgn banner gerbang) —
     semua konten tetap tampil utuh, tidak ada yang terpotong. */
  var s='';
  for(var i=0;i<BAN_SLIDES.length;i++){
    s+='<div class="bs imgb'+(i===0?' on':'')+'"><img src="'+BAN_SLIDES[i]+'" alt="Promo '+(i+1)+'"></div>';
  }
  var d='';for(var j=0;j<BAN_SLIDES.length;j++){d+='<i'+(j===0?' class="on"':'')+'></i>'}
  if(banTimer)clearInterval(banTimer);
  banI=0;
  banTimer=setInterval(function(){
    var el=$('ban');if(!el){clearInterval(banTimer);banTimer=null;return}
    banI=(banI+1)%BAN_SLIDES.length;
    var ss=el.querySelectorAll('.bs');for(var x=0;x<ss.length;x++){if(x===banI)ss[x].classList.add('on');else ss[x].classList.remove('on')}
    var dd=el.querySelectorAll('.dots i');for(var y=0;y<dd.length;y++)dd[y].className=y===banI?'on':'';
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
  h+='<div class="row"><span class="k">Total Bayar</span><span class="v" style="color:#0d8a7c">'+rp(o.total||o.harga)+'</span></div>';
  h+='<div class="row"><span class="k">Status</span><span class="v">'+statusBadge(o.status)+'</span></div>';
  if(waiting&&o.qris_image){
    var left=o.expires_at?Math.max(0,o.expires_at-Date.now()):0;
    var mm=Math.floor(left/60000),ss=Math.floor((left%60000)/1000);
    /* 🟩 REQ-OWNER (2026-12-10): nama file download QRIS SESUAI REF — contoh
       "WK-000087.png" (sama dgn kolom Ref di sheet). Fallback pola WK-<id>
       bila ref kosong (data lama). */
    h+='<div class="qrbox"><img src="'+API+'qris-image/'+o.id+'.png?token='+encodeURIComponent(token)+'" alt="QRIS">'+
       '<a class="btn ghost" style="text-decoration:none;background:#e9f5f0" download="'+esc(o.ref||('WK-'+String(o.id).padStart(6,'0')))+'.png" href="'+API+'qris-image/'+o.id+'.png?token='+encodeURIComponent(token)+'">⬇ Download QRIS</a>'+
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
  var qaBg=['linear-gradient(135deg,#ef4444,#dc2626)','linear-gradient(135deg,#f97316,#ea580c)','linear-gradient(135deg,#22c55e,#16a34a)','linear-gradient(135deg,#14b8a6,#0d9488)','linear-gradient(135deg,#3b82f6,#2563eb)','linear-gradient(135deg,#6366f1,#4f46e5)','linear-gradient(135deg,#a855f7,#9333ea)','linear-gradient(135deg,#ec4899,#db2777)'];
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
  /* 🟩 REQ-OWNER (2026-12-11 rev.5): kartu INSTALL APP tanpa deskripsi/panduan
     — tombol "📲 Install aplikasi tokopulsa" HANYA tampil di WEB (browser).
     Di DALAM APLIKASI (standalone) kartu tetap UTUH: tombol hilang otomatis &
     diganti status hijau "✅ Aplikasi sudah terpasang" (#instStatus, awalnya
     display:none — dikendalikan updInstCard()). Logika di blok JS INSTALL APP. */
  h+='<div class="card" id="instCard"><button class="btn" id="instBtn" style="background:linear-gradient(95deg,#25d366,#0e9d58);color:#fff;border:none;box-shadow:0 5px 14px rgba(18,140,75,.30)" onclick="installApp()">📲 Install aplikasi tokopulsa</button><p id="instStatus" style="display:none;margin:4px 0 0;font-size:13px;font-weight:700;color:#0e9d58;text-align:center;letter-spacing:.2px">✅ Aplikasi sudah terpasang</p></div>';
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
  updInstCard();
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
  h+='<div class="profbanner"><img class="pblogo" src="'+PBB+'" alt="TOKOPULSA"><div class="avatar">'+esc(init)+'</div><h2 class="mt8">'+esc(user.name||'Pengguna Web')+'</h2><p class="mut">No user: '+esc(user.phone)+'</p><p class="mut">Tgl Daftar: '+fmtTglDaftar(user.created_at)+'</p><div class="pbclock" id="profClock">—</div></div>';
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
/* ---------- 🟩 PWA-APP MODE (2026-12-11) ---------- */
/* 1) Daftarkan service worker (biar bisa di-install & tahan offline). */
try{if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}}catch(eSW){}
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
    /* 🟩 rev.11 (REQ-OWNER 2026-12-11: "saat di aplikasi login untuk di web
       nyah jangan ikut login tetep menampilkan halaman install atau aplikasi
       terpasang") — WEB (browser) TIDAK PERNAH ikut login walau ada sesi
       aktif dari aplikasi: web selalu menampilkan gerbang install /
       ✅ aplikasi terpasang sesuai kondisi perangkat. Auto-login /api/me
       hanya dijalankan DI DALAM APLIKASI (standalone). */
    if(!isStandalone()){renderAuth();probeInstalled();return}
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
        // 🟩 TEMA-WEB v1: suntikkan CSS tema aktif (jika id dikenal) + meta theme-color
        const __temaCss = TEMAWEB.cssFor(temaId || '');
        if (__temaCss) {
            __page = __page
                .replace('<meta name="theme-color" content="#0d8a7c">', '<meta name="theme-color" content="' + TEMAWEB.metaColorOf(temaId) + '">')
                .replace('</style>\n</head>', '</style>\n<style id="temaweb">' + __temaCss + '</style>\n</head>');
        }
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

    // 🟩 TEMA-WEB v1: reset cache config webkuota — dipanggil modul temaweb
    //   setelah admin mengganti tema, supaya halaman web langsung memakai
    //   tema BARU (tanpa menunggu cache 20 detik habis).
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
