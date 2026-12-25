// ============================================================
// TEST APK-API (src/apkapi.js) — backend JSON katalog offline aplikasi
// TokoPulsa. Jalankan: node scripts/test-apkapi.js
// Menguji (mode darurat seed — DB di-stub supaya GAGAL, seperti
// kuota DO habis): katalog + harga markup/promo, info toko,
// redirect /apk, filter kategori, route tak dikenal, dan wiring
// statis (v10.00: webkuota DIPULIHKAN sebagai mesin pembelian &
// top up DI DALAM APK — WebView; apkapi tetap melayani katalog
// offline /api/toko/*).
// ============================================================
const path = require('path');
const fs = require('fs');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); }
}

(async () => {
    console.log('== FASE 0: wiring statis (v10.00 webkuota DIPULIHKAN + apkapi tetap ada) ==');
    const entry = fs.readFileSync(path.join(REPO, 'shims/worker-entry.js'), 'utf8');
    const botPpob = fs.readFileSync(path.join(REPO, 'src/bot-ppob.js'), 'utf8');
    const ppob = fs.readFileSync(path.join(REPO, 'src/modules/ppob.js'), 'utf8');
    const menuPpob = fs.readFileSync(path.join(REPO, 'src/modules/menuppob.js'), 'utf8');
    const mainApk = fs.readFileSync(path.join(REPO, 'apk/java/com/tokopulsa/app/MainActivity.java'), 'utf8');
    check('worker-entry: webkuota dilayani di root / & /api/*', entry.includes("globalThis.__WEBKUOTA_FETCH") && entry.includes("url.pathname.startsWith('/api/')"));
    check('worker-entry: route /api/toko/ tetap ke apkapi', entry.includes("url.pathname.startsWith('/api/toko/')"));
    check('worker-entry: /apk diteruskan ke DO', entry.includes("url.pathname === '/apk'"));
    check('worker-entry: tick webkuota terpasang lagi', /__CF_TICK_WEBKUOTA/.test(entry));
    check('worker-entry: apkapi TIDAK menangani / (root kini webkuota)', !/url\.pathname === '\/' \|\| url\.pathname === '\/apk'/.test(entry));
    check('bot-ppob: memuat webkuota', /require\('\.\/webkuota'\)/.test(botPpob));
    check('bot-ppob: memuat apkapi', /require\('\.\/apkapi'\)/.test(botPpob));
    check('bot-ppob: perintah /namatoko kembali', /bot\.command\('namatoko'/.test(botPpob));
    check('bot-ppob: perintah /temaweb kembali', /bot\.command\('temaweb'/.test(botPpob));
    check('bot-ppob: start menghormati deep-link (return early)', /__stHandled === true/.test(botPpob));
    check('ppob.js: handler beli_ tetap ada (bot manual)', /startsWith\('beli_'\)/.test(ppob));
    check('ppob.js: beli_ memakai callback prod: (alur beli bawaan)', /prod:\$\{prod\.id\}/.test(ppob));
    check('ppob.js: router temaweb kembali', /__webkuotaTemaPanel/.test(ppob));
    check('menuppob.js: tombol Tema Web kembali', /'🎨 Tema Web Toko/.test(menuPpob));
    check('file webkuota.js ada lagi', fs.existsSync(path.join(REPO, 'src/webkuota.js')));
    check('file web-fallback-seed.json ada lagi', fs.existsSync(path.join(REPO, 'src/web-fallback-seed.json')));
    check('file modules/temaweb.js ada lagi', fs.existsSync(path.join(REPO, 'src/modules/temaweb.js')));
    check('webkuota.js: dukung UA TokoPulsaAPK (mode app penuh)', /TokoPulsaAPK/.test(fs.readFileSync(path.join(REPO, 'src/webkuota.js'), 'utf8')));
    check('webkuota.js: deep-link ?beli= & ?topup= & openBuyCode', /openBuyCode/.test(fs.readFileSync(path.join(REPO, 'src/webkuota.js'), 'utf8')));
    const mainNoComments = mainApk.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    check('MainActivity: WebView toko web (loadStore) & BUKAN t.me lagi', /loadStore\(/.test(mainNoComments) && !/t\.me\//.test(mainNoComments));
    check('MainActivity: tombol Beli → halaman web (?beli=)', /openBuyInStore/.test(mainApk));
    check('seed baru ada: src/apk-fallback-seed.json', fs.existsSync(path.join(REPO, 'src/apk-fallback-seed.json')));

    console.log('== FASE 1: muat apkapi.js (DB gagal → seed) ==');
    // sqlite3 stub: selalu gagal buka → modul jatuh ke seed deploy
    const fakeSqlite = function () { throw new Error('DB apkapi belum dibuka (stub test)'); };
    fakeSqlite.Database = function () { throw new Error('DB apkapi belum dibuka (stub test)'); };
    const CTX = {
        fs: require('fs'), path: require('path'), sqlite3: fakeSqlite,
        NAMA_STORE: 'TOKOPULSA',
        __dirname: path.join(REPO, 'src'),
    };
    require(path.join(REPO, 'src/apkapi.js'))(CTX);
    check('globalThis.__TOKOAPK_FETCH terpasang', typeof globalThis.__TOKOAPK_FETCH === 'function');
    globalThis.__PPOB_BOT_USERNAME = 'TokoPulsax_bot';

    const mk = (p) => new Request('https://tokopulsa.test' + p);
    const getJson = async (p) => { const r = await globalThis.__TOKOAPK_FETCH(mk(p), new URL('https://tokopulsa.test' + p)); return { status: r.status, body: await r.json() }; };

    console.log('== FASE 2: /api/toko/catalog (mode darurat seed) ==');
    const cat = await getJson('/api/toko/catalog');
    check('status 200', cat.status === 200);
    check('ok true', cat.body.ok === true);
    check('type toko_catalog_v1', cat.body.type === 'toko_catalog_v1');
    check('store.nama = TOKOPULSA', cat.body.store && cat.body.store.name === 'TOKOPULSA', cat.body.store && cat.body.store.name);
    check('store.bot_username = TokoPulsax_bot', cat.body.store && cat.body.store.bot_username === 'TokoPulsax_bot');
    check('store.channel = @TokoPulsaa', cat.body.store && cat.body.store.channel === '@TokoPulsaa');
    check('store.apk_url menunjuk Release latest', /releases\/latest\/download\/TokoPulsa\.apk$/.test((cat.body.store && cat.body.store.apk_url) || ''));
    check('total produk > 3000', (cat.body.total || 0) > 3000, cat.body.total);
    check('kategori lengkap (6)', Array.isArray(cat.body.categories) && cat.body.categories.length === 6, cat.body.categories && cat.body.categories.map(c => c.code).join(','));
    const prods = cat.body.products || [];
    const ebri = prods.find(p => p.code === 'EBRI20');
    check('produk EBRI20 ada', !!ebri);
    if (ebri) {
        // modal 21200 + 1500 + ceil(424) = 23124 → promo -1000 = 22124
        check('harga EBRI20 = 22124 (markup+promo benar)', ebri.price === 22124, JSON.stringify(ebri));
        check('price_base EBRI20 = 23124', ebri.price_base === 23124, String(ebri.price_base));
        check('promo EBRI20 = 1000', ebri.promo === 1000, String(ebri.promo));
    }
    const sortedOk = prods.every((p, i) => i === 0 || (p.category + p.operator).localeCompare(prods[i - 1].category + prods[i - 1].operator) >= 0);
    check('urutan kategori/operator ascending', sortedOk);
    check('tidak ada operator FLAZZ', !prods.some(p => /flazz/i.test(p.operator || '') || /flazz/i.test(p.name || '')));

    console.log('== FASE 3: filter kategori + info + redirect ==');
    const pln = await getJson('/api/toko/catalog?cat=pln');
    check('filter ?cat=pln → semua produk pln', (pln.body.products || []).length > 0 && pln.body.products.every(p => p.category === 'pln'), pln.body.total);
    const info = await getJson('/api/toko/info');
    check('/api/toko/info ok + bot_link', info.body.ok === true && info.body.store.bot_link === 'https://t.me/TokoPulsax_bot');
    const redir = await globalThis.__TOKOAPK_FETCH(mk('/apk'), new URL('https://tokopulsa.test/apk'));
    check('/apk → 302 Release', redir.status === 302 && /releases\/latest\/download\/TokoPulsa\.apk$/.test(redir.headers.get('location') || ''), redir.status);
    const redirRoot = await globalThis.__TOKOAPK_FETCH(mk('/'), new URL('https://tokopulsa.test/'));
    check('/ → 302 Release', redirRoot.status === 302);
    const nf = await getJson('/api/lain');
    check('route asing → 404 JSON', nf.status === 404 && nf.body.ok === false);

    console.log(`\nHASIL: ${pass} lolos, ${fail} gagal`);
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
