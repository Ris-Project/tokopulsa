// ============================================================
// 🟩 APK-API — Backend JSON untuk APLIKASI TOKOPULSA (Android APK)
// ------------------------------------------------------------
// Pengganti TOKO WEB (webkuota.js dihapus — permintaan pemilik
// 2026-12-25): toko kini berbentuk APK Android yang di-build
// otomatis oleh GitHub Actions (workflow build-apk.yml) dan
// diunduh dari GitHub Release "latest" repo ini.
//
// Fungsi modul ini (semuanya HANYA BACA, tanpa login/saldo/order):
//   1. GET /api/toko/catalog  → daftar produk PPOB lengkap JSON
//      utk katalog APK. Harga dihitung SERVER-SIDE rumus SAMA
//      dengan bot (hitungHarga modules/ppob.js): modal + markup
//      (global → per kategori) − promo global.
//   2. GET /api/toko/info     → info toko ringkas (nama toko,
//      username bot PPOB utk tombol Beli, channel, jumlah produk).
//   3. GET /apk + /download-apk → redirect APK terbaru di Release.
//      GET /                    → redirect sama (web toko dihapus).
//
// Pembelian TETAP lewat Bot Telegram: tombol "Beli" di APK membuka
// deep-link https://t.me/<botPPOB>?start=beli_<kode> (handler di
// modules/ppob.js). Fitur admin tetap 100% di Panel Admin bot.
//
// Sumber data: DB PPOB yang sama dengan bot (koneksi sqlite3 shim
// ke data-db/database.db — tabel otomatis ber-prefix ppob_ di
// Workers). DB tak terjangkau (kuota DO habis dsb.) → fallback
// SEED apk-fallback-seed.json dari bundle deploy (snapshot repo).
// ============================================================

module.exports = function initApkApi(CTX) {
    const {
        fs, path, sqlite3,
        NAMA_STORE,
    } = CTX;

    const __dirname = CTX.__dirname || (typeof globalThis.__dirname !== 'undefined' ? globalThis.__dirname : '/');
    const TAG = '[TOKOAPK]';
    const CACHE_MS = 20 * 1000; // cache katalog/kv/markup (parity webkuota)

    // URL APK terbaru (Release "latest" repo ini, di-upload build otomatis)
    const APK_RELEASE_URL = 'https://github.com/Ris-Project/tokopulsa/releases/latest/download/TokoPulsa.apk';
    const BOT_USERNAME_FALLBACK = 'TokoPulsax_bot';
    const CHANNEL_FALLBACK = '@TokoPulsaa';

    const KATEGORI_LABEL = {
        kuota: 'Paket Kuota', pulsa: 'Pulsa', masaaktif: 'Masa Aktif',
        pln: 'Token PLN', game: 'Top Up Game', ewallet: 'E-Wallet',
    };

    function nowIso() { return new Date().toISOString(); }

    function json(data, status = 200) {
        return new Response(JSON.stringify(data), {
            status,
            headers: {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
                'access-control-allow-origin': '*',
            },
        });
    }
    function redirect(target) {
        return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store' } });
    }

    // ------------------------------------------------------
    // DATABASE (pola persis webkuota: koneksi sendiri ke DB PPOB)
    // Workers : sqlite3 shim → Durable Object SQLite (prefix ppob_)
    // Panel   : file asli data-db/database.db
    // Anti-latch v9.68: init dicoba ulang otomatis tiap 60 dtk bila
    //   pembukaan DB gagal (kuota DO habis) — pulih tanpa deploy.
    // ------------------------------------------------------
    const DB_FILE = path.join(__dirname, 'data-db', 'database.db');
    let akdb = null;
    let __initPromise = null;
    let __lastOpenFail = 0;
    const DB_RETRY_MS = 60 * 1000;

    function dbRun(sql, params = []) {
        return new Promise((resolve, reject) => {
            if (!akdb) return reject(new Error('DB apkapi belum dibuka'));
            akdb.run(sql, params, function (err) {
                if (err) return reject(err);
                resolve({ lastID: this.lastID, changes: this.changes });
            });
        });
    }
    function dbAll(sql, params = []) {
        return new Promise((resolve, reject) => {
            if (!akdb) return reject(new Error('DB apkapi belum dibuka'));
            akdb.all(sql, params, (err, rows) => { if (err) return reject(err); resolve(rows || []); });
        });
    }

    async function ensureInit() {
        if (__initPromise) {
            if (!akdb && Date.now() - __lastOpenFail > DB_RETRY_MS) {
                console.log(TAG, 'DB gagal dibuka sebelumnya — coba buka ULANG (kuota mungkin sudah reset)...');
                __initPromise = null;
            } else {
                return __initPromise;
            }
        }
        __initPromise = (async () => {
            if (!akdb) {
                try { akdb = new sqlite3.Database(DB_FILE); }
                catch (eOpen) {
                    __lastOpenFail = Date.now();
                    try { globalThis.__TOKOAPK_DB_DOWN = true; } catch (eG) {}
                    console.warn(TAG, 'DB tidak bisa dibuka (kuota DO?) — MODE DARURAT: baca pakai seed.', (eOpen && eOpen.message) || eOpen);
                    return;
                }
                __lastOpenFail = 0;
                try { globalThis.__TOKOAPK_DB_DOWN = false; } catch (eG) {}
                console.log(TAG, 'DB aktif:', DB_FILE);
            }
            // HANYA BACA — tidak ada CREATE/migrasi: tabel PPOB dibuat bot.
        })();
        return __initPromise;
    }

    function __dbDown(e) {
        const m = String((e && e.message) || e || '');
        return /exceeded allowed rows written|rows written|belum dibuka|belum di-init|no such table/i.test(m);
    }

    // ------------------------------------------------------
    // MODE DARURAT: seed dari bundle deploy (apk-fallback-seed.json)
    // ------------------------------------------------------
    let __seed = null;
    function __bacaSeed() {
        if (__seed) return __seed;
        try {
            const raw = fs.readFileSync(path.join(__dirname, 'apk-fallback-seed.json'), 'utf8');
            __seed = JSON.parse(raw);
        } catch (e) { __seed = null; }
        return __seed;
    }

    // ------------------------------------------------------
    // KV bot_settings (promo global, nama toko, channel)
    // ------------------------------------------------------
    const KEYS_NEEDED = ['global_promo', 'nama_store', 'webkuota_store_name', 'notip_channel', 'must_join_channel'];
    async function getKv() {
        let kv = {};
        try {
            await ensureInit();
            const rows = await dbAll(`SELECT key, value FROM bot_settings WHERE key IN (${KEYS_NEEDED.map(() => '?').join(',')})`, KEYS_NEEDED);
            (rows || []).forEach(r => { kv[r.key] = r.value; });
        } catch (eKv) {
            if (!__dbDown(eKv)) console.warn(TAG, 'getKv fallback seed:', (eKv && eKv.message) || eKv);
            const seed = __bacaSeed();
            if (seed && seed.tables && seed.tables['ppob_bot_settings']) {
                seed.tables['ppob_bot_settings'].forEach(r => { kv[r.key] = r.value; });
            }
        }
        return kv;
    }

    // ------------------------------------------------------
    // MARKUP (global → kategori) — parity markup_settings bot
    // ------------------------------------------------------
    let __markupCache = { at: 0, rows: null };
    async function getMarkupRows(force) {
        const now = Date.now();
        if (!force && __markupCache.rows && (now - __markupCache.at) < CACHE_MS) return __markupCache.rows;
        let rows;
        try {
            await ensureInit();
            rows = await dbAll(`SELECT * FROM markup_settings`);
        } catch (eMk) {
            if (!__dbDown(eMk)) console.warn(TAG, 'markup fallback seed:', (eMk && eMk.message) || eMk);
            const seed = __bacaSeed();
            rows = (seed && seed.tables && seed.tables['ppob_markup_settings']) || [];
            if (!rows.length) rows = [{ target: 'global', nominal: 0, persen: 0 }];
        }
        __markupCache = { at: now, rows };
        return rows;
    }

    // Rumus SAMA dengan hitungHarga() bot / hitungHargaWeb() webkuota:
    // modal + markup nominal + ceil(modal × persen%) → potongan promo global.
    function promoPotongan(harga, promo) {
        if (!promo || !promo.enabled || !promo.value || promo.value <= 0) return 0;
        let pot = promo.type === 'persen' ? Math.floor(harga * (promo.value / 100)) : promo.value;
        if (pot > harga) pot = harga;
        return Math.max(0, pot);
    }
    function hitungHarga(hargaModal, kategori, markupRows, promo) {
        const globalSet = (markupRows || []).find(r => r.target === 'global');
        const katSet = (markupRows || []).find(r => r.target === kategori);
        let markupNominal = (globalSet && globalSet.nominal) || 0;
        let markupPersen = (globalSet && globalSet.persen) || 0;
        if (katSet) { markupNominal = katSet.nominal; markupPersen = katSet.persen; }
        const dasar = Math.max(0, Math.round(hargaModal + markupNominal + Math.ceil(hargaModal * (markupPersen / 100))));
        const potongan = promoPotongan(dasar, promo);
        const final = Math.max(0, dasar - potongan);
        return { dasar, final, potongan, pakaiPromo: potongan > 0 };
    }

    // ------------------------------------------------------
    // KATALOG — query & urutan sama dengan getCatalog() webkuota
    // ------------------------------------------------------
    let __catalogCache = { at: 0, data: null };
    async function getCatalog(force) {
        const now = Date.now();
        if (!force && __catalogCache.data && (now - __catalogCache.at) < CACHE_MS) return __catalogCache.data;
        let data = null;
        try {
            await ensureInit();
            const rows = await dbAll(`SELECT p.code, p.name, p.cost, p.description, o.name AS operator_name, o.category
                FROM products p JOIN operators o ON p.operator_id = o.id
                WHERE p.is_hidden = 0
                ORDER BY o.category ASC, o.name ASC, p.cost ASC, p.id ASC`);
            if (!rows || !rows.length) throw new Error('katalog kosong');
            data = __katalogDariBaris(rows);
        } catch (eCat) {
            if (!__dbDown(eCat)) console.warn(TAG, 'katalog fallback seed:', (eCat && eCat.message) || eCat);
            const seed = __bacaSeed();
            const ops = (seed && seed.tables && seed.tables['ppob_operators']) || [];
            const prods = (seed && seed.tables && seed.tables['ppob_products']) || [];
            const opMap = {};
            ops.forEach(o => { opMap[o.id] = o; });
            const rows2 = prods
                .filter(p => !p.is_hidden && opMap[p.operator_id])
                .map(p => ({
                    code: p.code, name: p.name, cost: p.cost,
                    description: p.description || '',
                    operator_name: opMap[p.operator_id].name,
                    category: opMap[p.operator_id].category,
                }));
            data = __katalogDariBaris(rows2);
            console.warn(TAG, 'MODE DARURAT: katalog dari seed deploy (' + rows2.length + ' produk).');
        }
        __catalogCache = { at: now, data };
        return data;
    }

    // Baris mentah → struktur katalog final (markup + promo dihitung server).
    // Filter sama dengan webkuota: operator FLAZZ dibuang.
    async function __katalogDariBaris(rawRows) {
        const kv = await getKv();
        const markupRows = await getMarkupRows(false);
        const promo = __parsePromo(kv);
        const byOpSort = (a, b) => (String(a.category) < String(b.category) ? -1 : String(a.category) > String(b.category) ? 1 : 0) ||
            (String(a.operator_name) < String(b.operator_name) ? -1 : String(a.operator_name) > String(b.operator_name) ? 1 : 0) ||
            ((Number(a.cost) || 0) - (Number(b.cost) || 0));
        const rows = (rawRows || []).slice().sort(byOpSort);
        const __reFlazz = /flazz/i;
        const products = [];
        const catCount = {};
        for (let i = 0; i < rows.length; i++) {
            const p = rows[i];
            if (__reFlazz.test(String(p.operator_name || '')) || __reFlazz.test(String(p.name || ''))) continue;
            const cat = p.category || 'lainnya';
            const h = hitungHarga(p.cost, cat, markupRows, promo);
            catCount[cat] = (catCount[cat] || 0) + 1;
            products.push({
                code: p.code,
                name: p.name,
                desc: p.description || '',
                operator: p.operator_name,
                category: cat,
                price: h.final,
                price_base: h.dasar,
                promo: h.pakaiPromo ? h.potongan : 0,
            });
        }
        const categories = Object.keys(catCount)
            .sort()
            .map(k => ({ code: k, label: KATEGORI_LABEL[k] || k, count: catCount[k] }));
        return { categories, products };
    }

    function __parsePromo(kv) {
        let promo = { enabled: false, type: 'nominal', value: 0 };
        try {
            const raw = kv && kv.global_promo;
            if (raw) {
                const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
                promo = { enabled: !!p.enabled, type: p.type === 'persen' ? 'persen' : 'nominal', value: parseFloat(p.value) || 0 };
            }
        } catch (e) { /* promo rusak → dianggap tidak aktif */ }
        return promo;
    }

    // ------------------------------------------------------
    // INFO TOKO
    // ------------------------------------------------------
    function storeInfo(kv, totalProducts) {
        const botUsername = String(globalThis.__PPOB_BOT_USERNAME || BOT_USERNAME_FALLBACK).replace(/^@/, '');
        const name = String((kv && (kv.webkuota_store_name || kv.nama_store)) || NAMA_STORE || 'TOKOPULSA');
        const channel = String((kv && (kv.notip_channel || kv.must_join_channel)) || CHANNEL_FALLBACK);
        return {
            name,
            bot_username: botUsername,
            bot_link: 'https://t.me/' + botUsername,
            channel,
            apk_url: APK_RELEASE_URL,
            total_products: totalProducts,
        };
    }

    // ------------------------------------------------------
    // 🟩 AUTO-UPDATE (2027-01-01): VERSI APK TERBARU utk pembaruan otomatis
    //   Sumber: version.json yang di-upload workflow build ke Release
    //   "latest" (berisi version_code/version_name/apk_url). Di-cache
    //   10 menit supaya GitHub tidak dipanggil tiap request.
    //   Dipakai APK sbg fallback bila GitHub langsung tidak terjangkau.
    // ------------------------------------------------------
    const APK_VERSION_URL = 'https://github.com/Ris-Project/tokopulsa/releases/latest/download/version.json';
    let __apkVerCache = { at: 0, data: null };

    async function getLatestApkVersion(force) {
        const now = Date.now();
        if (!force && __apkVerCache.data && (now - __apkVerCache.at) < 10 * 60 * 1000) return __apkVerCache.data;
        const res = await fetch(APK_VERSION_URL + '?t=' + now, { redirect: 'follow' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = JSON.parse(await res.text());
        const code = Number((j && (j.version_code || j.versionCode)) || 0);
        if (!code) throw new Error('version.json tidak valid');
        const data = {
            version_code: code,
            version_name: String((j && j.version_name) || ('1.0.' + code)),
            apk_url: String((j && j.apk_url) || APK_RELEASE_URL),
            updated_at: String((j && j.updated_at) || ''),
        };
        __apkVerCache = { at: now, data };
        return data;
    }

    // ------------------------------------------------------
    // ROUTER (dipasang sebagai globalThis.__TOKOAPK_FETCH)
    // ------------------------------------------------------
    async function handle(request, url) {
        const pathName = url.pathname.replace(/\/+$/, '') || '/';

        // Web toko dihapus → root & /apk = unduh APK terbaru
        if (pathName === '/') return redirect(APK_RELEASE_URL);
        if (pathName === '/apk' || pathName === '/download-apk') return redirect(APK_RELEASE_URL);

        if (pathName === '/api/toko/info') {
            const cat = await getCatalog(false);
            const kv = await getKv();
            return json({
                ok: true, type: 'toko_info_v1',
                updated: nowIso(),
                store: storeInfo(kv, (cat.products || []).length),
                promo: __parsePromo(kv),
                categories: cat.categories || [],
            });
        }

        if (pathName === '/api/toko/catalog') {
            const cat = await getCatalog(false);
            const kv = await getKv();
            const qCat = String(url.searchParams.get('cat') || '').trim().toLowerCase();
            let products = cat.products || [];
            if (qCat) products = products.filter(p => p.category === qCat);
            return json({
                ok: true, type: 'toko_catalog_v1',
                updated: nowIso(),
                store: storeInfo(kv, (cat.products || []).length),
                promo: __parsePromo(kv),
                categories: cat.categories || [],
                products,
                total: products.length,
            });
        }

        // 🟩 AUTO-UPDATE: versi APK terbaru (fallback aplikasi bila GitHub
        //   langsung tidak bisa diakses dari jaringan tertentu)
        if (pathName === '/api/toko/app-version') {
            try {
                const v = await getLatestApkVersion(url.searchParams.get('force') === '1');
                return json({
                    ok: true, type: 'tokopulsa_app_version_v1',
                    updated: nowIso(),
                    version_code: v.version_code,
                    version_name: v.version_name,
                    apk_url: v.apk_url,
                    latest: v,
                });
            } catch (e) {
                return json({ ok: false, error: 'versi terbaru tidak diketahui: ' + String((e && e.message) || e) }, 502);
            }
        }

        return json({ ok: false, error: 'route tidak dikenal (APK-API)' }, 404);
    }

    globalThis.__TOKOAPK_FETCH = handle;
    console.log(TAG, 'APK-API siap: /api/toko/catalog | /api/toko/info | /apk →', APK_RELEASE_URL);
};
