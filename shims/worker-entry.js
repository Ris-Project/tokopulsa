// ============================================================
// bot-gmail-buyer — Cloudflare Workers entry (ES Module)
// 🟩 MERGE-3BOT: kini 3 BOT / 3 TOKEN dalam 1 Worker:
//   main (Gmail) | buyer (Toko Gmail) | ppob (PPOB OkeConnect)
// ------------------------------------------------------------
// Arsitektur:
//   Worker (fetch/scheduled)
//     ├─ POST /webhook/main|buyer|ppob → validasi secret → DO
//     ├─ POST /webhook/casaku          → push pembayaran (Casaku/APIQris) → DO
//     ├─ GET  /setup?secret=...        → pasang webhook Telegram (3 bot)
//     ├─ GET  /health                  → status
//     └─ scheduled (cron per menit)    → DO /tick (job terjadwal + self-heal webhook)
//   BotDO (Durable Object, SQLite storage)
//     ├─ state.storage.sql  = database.db + data-db/database.db (prefix ppob_)
//     ├─ state.storage      = persistensi file VFS (seting.json, tema, backup)
//     └─ seluruh kode bot (app.js + bot-buyer.js + bot-ppob.js + modules) berjalan di sini
// ============================================================
import runtime from './runtime.js';
import FS from './fs.js';
import bundledMap from './bundled-files.js';
// 🗄️ RESTORE-DB: shim sqlite dipakai langsung oleh endpoint /wk-dbrestore
//   (memulihkan databaseglobal.json lama ke DB DO — kebalikan /wk-dbsync).
import __DBSHIM from './better-sqlite3.js';
// 🟩 RELAY-V4: klien relay IP statis diimpor langsung agar endpoint
//   diagnosa /okec-relay-check (dalam DO) bisa menguji rantai
//   Worker → relay → OkeConnect tanpa lewat kode bot.
import __EGRESS_RELAY from './egress-relay.js';

const JSON_HEADERS = { 'content-type': 'application/json' };
function json(obj, status = 200) { return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS }); }

function getStub(env) {
  const id = env.BOTDO.idFromName('bot-singleton');
  return env.BOTDO.get(id);
}

// 🟩 DIAG-1101: pembungkus panggilan Durable Object yang menangkap error
// transport (DO reset / storage rusak / isolate mati). Tanpa ini, error
// tersebut tidak tertangkap di route /health & /setup -> Cloudflare
// menampilkan "error code: 1101" TANPA penyebab. Kini penyebab ASLI
// dikembalikan sebagai JSON sehingga bisa dilihat langsung dari browser.
// 🟩 FIX-WEB-POST (2026-12-25): dulu blok webkuota & /api/toko meneruskan
//   request ke DO dengan body: undefined → SEMUA POST web (auth/register,
//   auth/login, lupa sandi, top up saldo, beli pakai saldo, dll.) tiba di
//   DO TANPA isi → readJsonBody() → {} → "Nomor HP tidak valid. Gunakan
//   format 08xxxxxxxxxx." padahal nomor benar. Sekarang body POST/PUT/
//   DELETE diteruskan utuh (pola sama dengan blok /webhook).
async function readForwardBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  try { return await request.text(); } catch (e) { return undefined; }
}

async function doFetchSafe(stub, url, init) {
  try {
    return await stub.fetch(url, init);
  } catch (e) {
    const msg = String((e && e.message) || e);
    const stack = String((e && e.stack) || '').slice(0, 500);
    try { globalThis.__LAST_DO_ERROR = { at: new Date().toISOString(), url: url, error: msg }; } catch (e2) {}
    console.error('[DO] transport error (' + url + '):', msg);
    let hint = 'Durable Object gagal diakses. Buka Cloudflare Dashboard -> Workers & Pages -> bot-gmail-buyer -> Logs (live) lalu akses /health untuk melihat stack penuh.';
    if (/memory/i.test(msg)) hint = 'DO kehabisan MEMORI saat boot (limit 128MB). Coba set KEEP_WARM_SECS="0" di wrangler.toml, deploy ulang, atau kurangi file/banner tersimpan.';
    else if (/exceeded|cpu/i.test(msg)) hint = 'DO melewati batas CPU saat boot. Deploy ulang; kalau persisten, cek log boot dan kurangi pekerjaan saat startup.';
    else if (/code was updated|reset/i.test(msg)) hint = 'DO di-reset karena deploy baru — biasanya pulih sendiri saat request berikutnya. Kalau TERUS muncul, ada crash berulang: cek Logs.';
    else if (/corrupt|sqlite/i.test(msg)) hint = 'Storage SQLite Durable Object beradaa. Solusi: aktifkan migration DO baru (ganti tag migrasi + rename class) atau hapus DO instance — data bot akan kembali ke seed awal.';
    else if (/does not exist|no such|namespace|class/i.test(msg)) hint = 'Namespace/class Durable Object tidak terdaftar: jalankan ulang deploy (npx wrangler deploy) supaya migration tag v1 (new_sqlite_classes) dieksekusi.';
    return json({ ok: false, stage: 'do-transport', error: msg, stack: stack, hint: hint }, 502);
  }
}

// ------------------------------------------------------------
// Durable Object: tempat seluruh bot hidup
// ------------------------------------------------------------
// ============================================================
// 🟡 [v9.87] WORKER-SIDE DEGRADED FALLBACK — "SEPETI WEB"
// ------------------------------------------------------------
// Latar: DO free tier bisa DIBLOKIR PLATFORM penuh hari itu
//   ("Exceeded allowed rows/duration in Durable Objects free tier")
//   → stub.fetch() MELEMPAR error SEBELUM kode bot di DO sempat jalan
//   → webhook di-retry lalu DIAM (bot tidak membalas apa pun) & web 502.
// Karena itu fallback dipasang DI SINI, level Worker (LUAR DO):
//   • GET / (+ /api/*) gagal DO (≥500) → Worker sajikan halaman status
//     "MODE TERBATAS" (HTTP 200) / JSON degraded — web SELALU TAMPIL.
//   • POST /webhook gagal DO → bot DIAM (TANPA pesan apa pun).
//     🟩 [REQ-OWNER 2026-12-06] kirim "PEMBERITAHUAN SISTEM" ke pengguna
//     bot DIHAPUS total (dulu: fbSendNotice/fbNoticeText) karena muncul
//     terus saat /start ketika DO diblokir kuota.
// Semua otomatis NONAKTIF saat DO pulih (fallback hanya menggantikan
//   respons gagal DO, tidak pernah mencegat jalur normal).
// ============================================================
const FB_VER = 'v9.87';
const FB_WEB = 'https://toko.pulsax.my.id';
const FB_BOTS_HTML = 'https://t.me/buatgmail2bot · https://t.me/beligmail2bot · https://t.me/OrderDattabot';

function fbEsc(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function fbJamWib() { try { return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }); } catch (e) { return '-'; } }
function fbTahunWib() { try { return new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', year: 'numeric' }); } catch (e) { return String(new Date().getFullYear()); } }

// 🟡 Halaman web status "MODE TERBATAS" (HTTP 200 — web SELALU terbuka)
function fbStatusPage() {
  return '<!DOCTYPE html>\n<html lang="id"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>TOKOPULSA — Pemberitahuan Sistem</title><style>'
    + ':root{color-scheme:dark}*{box-sizing:border-box}'
    + 'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b1020;color:#e8ecf7;font-family:system-ui,-apple-system,\'Segoe UI\',Roboto,sans-serif;padding:24px}'
    + '.card{max-width:580px;width:100%;background:#131a30;border:1px solid #2a3558;border-radius:16px;padding:28px 24px;box-shadow:0 10px 40px rgba(0,0,0,.45)}'
    + '.badge{display:inline-block;background:#3a2f0b;color:#ffd75e;border:1px solid #7a6420;border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600;letter-spacing:.4px}'
    + 'h1{font-size:20px;margin:14px 0 6px}'
    + 'p{line-height:1.65;font-size:14.5px;margin:10px 0;color:#c9d2ea}'
    + '.hr{height:1px;background:#2a3558;margin:16px 0}'
    + '.row{display:flex;gap:8px;flex-wrap:wrap;font-size:13px}'
    + '.pill{background:#0f1730;border:1px solid #2a3558;border-radius:8px;padding:6px 10px}'
    + '.green{color:#4ade80}.amber{color:#ffd75e}'
    + 'a{color:#7cb7ff;text-decoration:none}'
    + 'footer{margin-top:18px;text-align:center;font-size:12.5px;color:#8ea0c9}'
    + '</style></head><body><div class="card">'
    + '<span class="badge">🟡 PEMBERITAHUAN SISTEM</span>'
    + '<h1>Toko web sedang MODE TERBATAS</h1>'
    + '<p>Database toko sedang mencapai <b>batas harian platform Cloudflare</b> (free tier), sehingga sementara data produk &amp; transaksi belum bisa ditampilkan.</p>'
    + '<p><b>⏳ Pemulihan otomatis</b> — tanpa deploy, tanpa restart: sistem menunggu kuota DB menyala kembali (reset pukul <b>07.00 WIB</b>), lalu semua menu &amp; layanan menyala sendiri.</p>'
    + '<p>🤖 <b>Bot Telegram tetap membalas</b> di mode terbatas:<br>' + FB_BOTS_HTML + '</p>'
    + '<div class="hr"></div>'
    + '<div class="row"><span class="pill"><span class="green">🟢 SISTEM: ONLINE</span></span><span class="pill"><span class="amber">🗄️ DB: TERBATAS</span></span><span class="pill">🕒 ' + fbEsc(fbJamWib()) + ' WIB</span></div>'
    + '<footer>© COPYRIGHT ' + fbEsc(fbTahunWib()) + ' — TOKOPULSA VERSI ' + FB_VER + '</footer>'
    + '</div></body></html>';
}

function fbResponseHtml() {
  return new Response(fbStatusPage(), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
function fbResponseJson() {
  return json({ ok: false, degraded: true, mode: 'terbatas', error: 'database mencapai batas harian platform Cloudflare (pulih otomatis pukul 07.00 WIB)', version: FB_VER }, 200);
}

class BotDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.__lastTickAt = 0;
  }

  // ⚡ [TURBO KEEP-WARM] interval alarm pendek menjaga DO tetap hangat di RAM,
  // supaya klik user TIDAK lagi membayar "cold boot" (require ulang app.js
  // ± ratusan ms) setelah DO di-evict karena diam. Default kini 0 (hemat durasi
  // — wajib di Workers FREE, lihat catatan wrangler.toml). Bila diaktifkan
  // (mis. "10" di Workers Paid), DO tak akan hibernate dan di-billing durasi
  // wall-clock terus-menerus.
  __keepWarmMs() {
    let n = 0;
    try { n = Number((this.env && this.env.KEEP_WARM_SECS) !== undefined ? this.env.KEEP_WARM_SECS : 0); } catch (e) {}
    if (!Number.isFinite(n) || n < 0) n = 0;
    if (n === 0) return 0;
    return Math.max(5, Math.min(60, n)) * 1000;
  }

  __armAlarm() {
    if (this.__alarmInit) return;
    this.__alarmInit = true;
    const kw = this.__keepWarmMs();
    try { this.state.storage.setAlarm(Date.now() + (kw || 60 * 1000)); } catch (e) {}
  }

  async boot() { return runtime.boot(this.state, this.env); }

  async fetch(request) {
    let booted;
    try { booted = await this.boot(); }
    catch (e) {
      console.error('[DO] boot gagal:', (e && e.stack) || e);
      return json({ ok: false, stage: 'boot', error: String((e && e.message) || e) }, 500);
    }
    // pasang alarm pertama (keep-warm pendek + cadangan cron per menit)
    this.__armAlarm();
    const url = new URL(request.url);
    try {
      if (url.pathname === '/update') {
        const kindParam = url.searchParams.get('kind') || 'main';
        const kind = ['main', 'buyer', 'ppob'].includes(kindParam) ? kindParam : 'main';
        const update = await request.json();
        const handle = kind === 'buyer' ? globalThis.__BUYER_HANDLE : (kind === 'ppob' ? globalThis.__PPOB_HANDLE : globalThis.__MAIN_HANDLE);
        if (typeof handle !== 'function') return json({ ok: false, stage: 'handle', error: 'bot ' + kind + ' belum siap' }, 503);
        await handle(update);
        return json({ ok: true });
      }
      // 🟩 APK-API: backend JSON utk APLIKASI TOKOPULSA (Android APK).
      //   Modul src/apkapi.js memasang globalThis.__TOKOAPK_FETCH saat boot:
      //     GET /api/toko/catalog  → katalog produk (harga jual server-side)
      //     GET /api/toko/info     → info toko (nama, bot, channel)
      //     GET /apk | /download-apk → redirect APK terbaru di Release
      // 🟩 APK-SHELL (2026-12-25): toko web (webkuota) DIPULIHKAN sebagai
      //   mesin pembelian & top up DI DALAM APK — MainActivity menampilkan
      //   halaman web ini di WebView (UA TokoPulsaAPK), bukan lagi deep-link
      //   bot. Root "/" & "/api/*" = halaman web + API webkuota;
      //   /api/toko/* & /apk tetap milik apkapi (katalog offline APK).
      if (url.pathname === '/apk' || url.pathname === '/download-apk' || url.pathname.startsWith('/api/toko/')) {
        if (typeof globalThis.__TOKOAPK_FETCH !== 'function') return json({ ok: false, error: 'apkapi belum siap (boot belum selesai)' }, 503);
        return await globalThis.__TOKOAPK_FETCH(request, url);
      }
      // 🟩 WEBKUOTA (DIPULIHKAN 2026-12-25): halaman toko web + API JSON
      //   (login tanpa Telegram — dipakai DI DALAM APK TokoPulsa & browser).
      //   Modul src/webkuota.js memasang globalThis.__WEBKUOTA_FETCH saat boot.
      //   v-root: toko web dilayani di ROOT "/" dan "/api/*" -- bukan /webkuota.
      //   Jalur /webkuota tetap hidup sebagai alias lama.
      //   PWA assets (manifest/sw.js/ikon) dilayani webkuota juga — TANPA ini
      //   aset PWA jatuh ke fallback 404.
      if (url.pathname === '/' || url.pathname.startsWith('/api/') || url.pathname === '/webkuota' || url.pathname.startsWith('/webkuota/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/manifest.json' || url.pathname === '/sw.js' || url.pathname === '/icon-192.png' || url.pathname === '/icon-512.png' || url.pathname === '/icon-512-maskable.png' || url.pathname === '/apple-touch-icon.png') {
        if (typeof globalThis.__WEBKUOTA_FETCH !== 'function') return json({ ok: false, error: 'webkuota belum siap (boot belum selesai)' }, 503);
        return await globalThis.__WEBKUOTA_FETCH(request, url);
      }
      // 🟩 MERGE-3BOT: push pembayaran (Casaku QRIS / APIQris) → modul PPOB
      if (url.pathname === '/casakupush') {
        const kind = url.searchParams.get('kind') === 'apiqris' ? 'apiqris' : 'casaku';
        const payload = await request.json();
        if (typeof globalThis.__PPOB_CASAKU_PUSH !== 'function') return json({ ok: false, error: 'bot ppob belum siap' }, 503);
        const handled = await globalThis.__PPOB_CASAKU_PUSH(kind, payload);
        return json({ ok: true, handled: !!handled });
      }
      if (url.pathname === '/tick') {
        // 🟩 FIX-DO-STALE v2: selaraskan penanda versi VFS dgn deploy TANPA
        //   melewatkan tick. Dulu: versi VFS ≠ deploy -> tick DILEWATI + alarm
        //   dihapus utk memaksa reboot. Ternyata BERBAHAYA: pembandingnya DATA
        //   (versi-bot.json di VFS/storage), BUKAN kode isolate — ditambah
        //   app.js otomatis menaikkan versi saat boot bila mtime VFS ≠ mtime
        //   bundle (v9.25 -> v9.26) -> selisih bisa ABADI -> SEMUA job cron
        //   (QRIS pending, transaksi H2H stuck, adzan, githubsync, webkuota)
        //   tidak pernah jalan lagi. Kasus aktual 2026-12-03: setelah deploy
        //   v9.25, githubsync.lastTickAt tetap 0 lama sekali.
        //   DO dengan kode basi setelah deploy kini ditangani wrangler 4 +
        //   [durable_objects.code_update_strategy] mode="immediate"; bila suatu
        //   saat perlu memaksa manual: /wk-dbsync?secret=...&hibernate=1.
        try {
          const curRaw = FS.__vfs && typeof FS.__vfs.get === 'function' ? FS.__vfs.get('versi-bot.json') : null;
          const freshRaw = bundledMap['versi-bot.json'];
          const vCur = curRaw ? ((JSON.parse(curRaw.toString('utf8')) || {}).version || '') : '';
          const vNew = freshRaw ? ((JSON.parse(Buffer.from(freshRaw, 'base64').toString('utf8')) || {}).version || '') : '';
          const vMem = (typeof globalThis.getBotVersion === 'function' && globalThis.getBotVersion()) || '';
          if (vNew && (vCur !== vNew || vMem !== vNew)) {
            // 🟩 FIX-VERSI-STUCK: selaraskan DATA + MEMORI penanda versi ke
            //   deploy — tick TETAP jalan. FS.__vfs.set saja TERBUKTI tidak
            //   cukup (getBotVersion membaca botVersionMap global app.js &
            //   file lewat instance fs shim bundle) — karena itu setBotVersion
            //   (global app.js) juga dipanggil: menulis file lewat fs yang
            //   SAMA dgn yang dibaca boot + memperbarui map versi di memori.
            try { FS.__vfs.set('versi-bot.json', Buffer.from(freshRaw, 'base64')); } catch (e2) {}
            try { if (typeof globalThis.setBotVersion === 'function') globalThis.setBotVersion(vNew); } catch (e3) {}
            try { console.warn('[DO] FIX-VERSI-STUCK: versi VFS (' + vCur + ') & memori (' + vMem + ') -> deploy (' + vNew + ') — tick tetap jalan'); } catch (e4) {}
          }
        } catch (eV) {}
        const base = url.searchParams.get('base') || '';
        this.__lastTickAt = Date.now();
        await runTick(this.env, base);
        return json({ ok: true });
      }
      if (url.pathname === '/setup') {
        const base = url.searchParams.get('base') || '';
        const result = await setupWebhooks(base, this.env);
        return json(result);
      }
      if (url.pathname === '/health') {
        return json({
          ok: true,
          mode: 'cloudflare-workers',
          main: !!globalThis.__MAIN_HANDLE,
          buyer: !!globalThis.__BUYER_HANDLE,
          ppob: !!globalThis.__PPOB_HANDLE,
          bots: 3,
          version: (typeof globalThis.getBotVersion === 'function' && globalThis.getBotVersion()) || '',
          // 🟩 [v9.85 DIAG-BOOT] stage boot buyer & ppob — jawaban untuk
          //   "kenapa buyer/ppob false": /health kini menunjukkan DI TAHAP APA
          //   boot berhenti (module-loaded → banner → repair → getme → ready)
          //   plus pesan error terakhir, tanpa perlu akses log dashboard.
          buyer_stage: globalThis.__BUYER_STAGE || null,
          buyer_boot_error: globalThis.__BUYER_BOOT_ERROR || null,
          ppob_stage: globalThis.__PPOB_STAGE || null,
          ppob_boot_error: globalThis.__PPOB_BOOT_ERROR || null,
          // ⏱️ [v9.82] UPTIME BOT — total tahan restart (uptime.json di GitHub)
          uptime: (typeof globalThis.__UPTIME_STATUS === 'function')
            ? (function () { try { const u = globalThis.__UPTIME_STATUS(); return { total_seconds: u.total_seconds, total_human: u.total_human, session_human: u.session_human, since: u.since_iso, persisted: u.persisted }; } catch (e) { return null; } })()
            : undefined,
        });
      }
      // 🗄️ DIAG-DBSYNC: status modul githubsync + paksa push (?push=1).
      //   Auth: ?secret=<WEBHOOK_SECRET>. Nilai rahasia tidak pernah dikembalikan.
      if (url.pathname === '/wk-dbsync') {
        const secret = this.env.WEBHOOK_SECRET || '';
        if (secret && url.searchParams.get('secret') !== secret) {
          return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
        }
        const out = { ok: true, route: '/wk-dbsync (dalam DO)' };
        // 🟩 DIAG: ?reloadcfg=1 → pulihkan seting.json dari bundle deploy TANPA reboot
        if (url.searchParams.get('reloadcfg') === '1') {
          out.reloadcfg = (typeof globalThis.__RUNTIME_RELOAD_CONFIG === 'function')
            ? globalThis.__RUNTIME_RELOAD_CONFIG()
            : 'tidak tersedia (runtime lama — deploy ulang / hibernate dulu)';
        }
        out.githubsync = (typeof globalThis.__GITHUBSYNC_STATUS === 'function')
          ? globalThis.__GITHUBSYNC_STATUS()
          : { loaded: false, note: 'modul githubsync TIDAK TERMUAT — globalThis.__GITHUBSYNC_STATUS tidak ada (cek log boot: "githubsync.js gagal dimuat")' };
        // 🟩 FIX-DO-STALE: DO yang TIDAK PERNAH idle (alarm/cron per menit) TIDAK
        //   otomatis menjalankan kode baru setelah deploy — ia tetap jalan versi
        //   lama di RAM sampai di-evict. ?hibernate=1 membatalkan alarm pendek
        //   supaya DO benar-benar tidur → tick cron berikutnya (≤60 dtk) me-reboot
        //   DO dengan KODE BARU. Aman: alarm dipasang ulang otomatis saat boot.
        if (url.searchParams.get('hibernate') === '1') {
          try {
            await this.state.storage.deleteAlarm();
            out.hibernate = { ok: true, note: 'alarm dibatalkan — DO akan tidur; tick cron berikutnya (≤60 dtk) boot KODE BARU (cek /health → versi naik)' };
          } catch (eH) { out.hibernate = { ok: false, error: String((eH && eH.message) || eH) }; }
        }
        if (url.searchParams.get('push') === '1') {
          if (typeof globalThis.__GITHUBSYNC_PUSH !== 'function') out.push = { ok: false, error: 'modul githubsync belum termuat' };
          else {
            try { out.push = await Promise.resolve(globalThis.__GITHUBSYNC_PUSH('diagnosa /wk-dbsync')); }
            catch (e) { out.push = { ok: false, error: String((e && e.message) || e).slice(0, 400) }; }
          }
        }
        return json(out);
      }
      // 🛒 FWEB-DIAG: status sinkron "stok dijual web" (modules/freelanceweb.js)
      //   GET  /fweb-diag?secret=<WEBHOOK_SECRET>          → state in-memory puller
      //   GET  /fweb-diag?secret=...&run=1                 → paksa 1x pull SEKARANG
      if (url.pathname === '/fweb-diag') {
        const secret = this.env.WEBHOOK_SECRET || '';
        if (secret && url.searchParams.get('secret') !== secret) {
          return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
        }
        const out = { ok: true, route: '/fweb-diag (dalam DO)' };
        out.tick_registered = typeof globalThis.__CF_TICK_FWEB === 'function';
        out.state = globalThis.__FWEB_STATE || { loaded: false, note: 'modul freelanceweb belum termuat / belum di-boot' };
        if (url.searchParams.get('run') === '1') {
          if (typeof globalThis.__CF_TICK_FWEB !== 'function') {
            out.run = { ok: false, error: 'globalThis.__CF_TICK_FWEB tidak ada — modul freelanceweb tidak termuat' };
          } else {
            try {
              // race dgn batas 30 dtk — diag TIDAK boleh menggantung
              out.run = await Promise.race([
                Promise.resolve(globalThis.__CF_TICK_FWEB()),
                new Promise((res) => setTimeout(() => res({ ok: false, timeout: 30 }), 30 * 1000)),
              ]);
              out.state = globalThis.__FWEB_STATE || out.state;
            } catch (e) { out.run = { ok: false, error: String((e && e.message) || e) }; }
          }
        }
        return json(out);
      }
      // 🗄️ RESTORE-DB: POST /wk-dbrestore?secret=<WEBHOOK_SECRET>
      //   Body: JSON dump (format bot-gmail-buyer-databaseglobal: {tables:{nama:[rows]}}).
      //   Memulihkan isi dump ke DB DO: tabel yang sudah ada → INSERT OR REPLACE
      //   (dump menang utk PK sama, baris yang HANYA ada di live tetap aman);
      //   tabel yang belum ada → dibuat otomatis (kolom generik dari baris dump).
      //   Jalanan di dalam blockConcurrencyWhile agar tidak bertabrakan dgn tulisan bot.
      if (url.pathname === '/wk-dbrestore') {
        const secret = this.env.WEBHOOK_SECRET || '';
        if (secret && url.searchParams.get('secret') !== secret) {
          return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
        }
        if (request.method !== 'POST') {
          return json({ ok: false, error: 'POST dengan body JSON dump' }, 405);
        }
        let dump;
        try { dump = await request.json(); } catch (e) {
          return json({ ok: false, error: 'body bukan JSON valid: ' + e.message }, 400);
        }
        const tables = (dump && dump.tables) || dump || {};
        if (!tables || typeof tables !== 'object' || !Object.keys(tables).length) {
          return json({ ok: false, error: 'tidak ada tables di body' }, 400);
        }
        const conv = (v) => {
          if (v === undefined) return null;
          if (v === null) return null;
          const t = typeof v;
          if (t === 'boolean') return v ? 1 : 0;
          if (t === 'number' || t === 'string') return v;
          if (v && v.__isBuffer && Array.isArray(v.data)) return new Uint8Array(v.data).buffer;
          if (v && v.type === 'Buffer' && Array.isArray(v.data)) return new Uint8Array(v.data).buffer;
          if (v instanceof Date) return v.toISOString();
          return String(v);
        };
        const result = await this.state.blockConcurrencyWhile(async () => {
          const db = new __DBSHIM('database.db');
          try {
            const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name || r.NAME));
            const restored = {}, created = [], kolongDibuang = {};
            for (const [tname, rows] of Object.entries(tables)) {
              if (!Array.isArray(rows) || !rows.length) { restored[tname] = 0; continue; }
              let liveCols = null;
              if (names.has(tname)) {
                try {
                  liveCols = db.prepare(`PRAGMA table_info("${tname.replace(/"/g, '')}")`).all().map((c) => c.name || c.NAME);
                } catch (e) { liveCols = null; }
              }
              if (!liveCols || !liveCols.length) {
                const cols = new Set();
                for (const r of rows) Object.keys(r).forEach((k) => cols.add(k));
                liveCols = Array.from(cols);
                const ddl = `CREATE TABLE IF NOT EXISTS "${tname.replace(/"/g, '')}" (${liveCols.map((c) => `"${c.replace(/"/g, '')}"`).join(', ')})`;
                db.exec(ddl);
                created.push(tname);
              }
              let n = 0;
              for (const row of rows) {
                if (!row || typeof row !== 'object') continue;
                const cols = Object.keys(row).filter((c) => liveCols.includes(c));
                const buang = Object.keys(row).filter((c) => !liveCols.includes(c));
                if (buang.length) kolongDibuang[tname] = Array.from(new Set([...(kolongDibuang[tname] || []), ...buang]));
                if (!cols.length) continue;
                const stmt = db.prepare(`INSERT OR REPLACE INTO "${tname.replace(/"/g, '')}" (${cols.map((c) => `"${c.replace(/"/g, '')}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
                stmt.run(...cols.map((c) => conv(row[c])));
                n++;
              }
              restored[tname] = n;
            }
            return { restored, created, kolongDibuang, tabelLive: names.size };
          } finally { try { db.close(); } catch (e) {} }
        });
        return json({ ok: true, route: '/wk-dbrestore', dumpExportedAt: (dump && dump.exported_at) || '-', ...result });
      }
      // 🟩 RELAY-V4 DIAG: status relay IP statis + uji rantai penuh
      //   Worker → relay → OkeConnect (?saldo=1 = cek saldo sebenarnya).
      //   Auth: ?secret=<WEBHOOK_SECRET>. Kunci relay & kredensial H2H
      //   TIDAK dikembalikan dalam respons.
      if (url.pathname === '/okec-relay-check') {
        const secret = this.env.WEBHOOK_SECRET || '';
        if (secret && url.searchParams.get('secret') !== secret) {
          return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
        }
        const out = { ok: true, route: '/okec-relay-check (dalam DO)' };
        try {
          const sum = __EGRESS_RELAY.relayConfigSummary();
          const key = sum.key; delete sum.key; // jangan bocorkan kunci
          out.relayCfg = sum;
          try { out.ip = await __EGRESS_RELAY.relayAskIp(15000); }
          catch (e) { out.ip = { via: 'error', error: String((e && e.message) || e).slice(0, 300) }; }
          if (url.searchParams.get('saldo') === '1') {
            try {
              const raw = FS.__vfs && FS.__vfs.get ? FS.__vfs.get('seting.json') : null;
              if (!raw) out.saldo = { error: 'seting.json tidak ada di VFS' };
              else {
                const s = JSON.parse(Buffer.from(raw).toString('utf8'));
                if (!s.OKEC_MEMBER_ID || !s.OKEC_PASSWORD) out.saldo = { error: 'kredensial OKEC belum diisi' };
                else {
                  // Uji rantai PENUH persis seperti 💼 Cek Saldo H2H:
                  // Worker --socket--> relay IP statis --HTTPS--> OkeConnect
                  const target = 'https://h2h.okeconnect.com/trx/balance?memberID=' + encodeURIComponent(s.OKEC_MEMBER_ID)
                    + '&pin=' + encodeURIComponent(s.OKEC_PIN || '')
                    + '&password=' + encodeURIComponent(s.OKEC_PASSWORD);
                  const r = await __EGRESS_RELAY.relayFetch(target, 30000);
                  // 🟩 FIX-DIAG: relayFetch return null bila cfg relay kosong/mati
                  //   (dulu crash "Cannot read properties of null (reading 'status')")
                  out.saldo = r
                    ? { status: r.status, body: String(r.body || '').slice(0, 160) }
                    : { error: 'relayFetch gagal — konfigurasi relay kosong/mati atau relay tidak terjangkau' };
                }
              }
            } catch (e) { out.saldo = { error: String((e && e.message) || e).slice(0, 400) }; }
          }
        } catch (e) {
          out.relayError = String((e && e.message) || e).slice(0, 300);
        }
        return json(out);
      }
      return json({ ok: false, stage: 'handler', error: 'unknown do route: ' + url.pathname }, 404);
    } catch (e) {
      console.error('[DO] handler error (' + url.pathname + '):', (e && e.stack) || e);
      if (e && e.__cfExit) return json({ ok: false, stage: 'handler', error: e.message });
      return json({ ok: false, stage: 'handler', error: String((e && e.message) || e) }, 500);
    }
  }

  async alarm() {
    // ⚡ [TURBO KEEP-WARM] alarm pendek (default 10 dtk): DO tetap hangat ->
    // respon instan tanpa cold boot. Tick cadangan hanya jalan bila cron
    // trigger per menit TIDAK lewat (>65 dtk sejak tick terakhir) — dulu
    // alarm + cron DUPLIKAT (runTick 2x per menit = pengecekan & API call dobel).
    const kw = this.__keepWarmMs();
    const now = Date.now();
    if (!this.__lastTickAt || (now - this.__lastTickAt) > 65 * 1000) {
      this.__lastTickAt = now;
      try { await this.fetch(new Request('https://do/tick', { method: 'POST' })); }
      catch (e) { console.error('[DO] alarm tick error:', (e && e.message) || e); }
    }
    try { await this.state.storage.setAlarm(Date.now() + (kw || 60 * 1000)); } catch (e) {}
  }
}

// ------------------------------------------------------------
// Tick: job terjadwal (adzan, auto-backup, QRIS pending, broadcast, saldo H2H)
// ------------------------------------------------------------
async function runTick(env, base) {
  const ticks = {
    main: globalThis.__CF_TICK_MAIN,
    gmail: globalThis.__CF_TICK_GMAIL,
    buyer: globalThis.__CF_TICK_BUYER,
    ppob: globalThis.__CF_TICK_PPOB,
    // 🟩 WEBKUOTA (DIPULIHKAN 2026-12-25): pemulih pesanan web — pembayaran
    //   diterima tapi H2H belum selesai dilanjutkan otomatis per menit.
    //   Web kini hidup DI DALAM APK TokoPulsa (WebView) + browser.
    webkuota: globalThis.__CF_TICK_WEBKUOTA,
    // 🗄️ GITHUB-SYNC: dump databaseglobal.json → repo GitHub (bila aktif;
    //   internal cek interval sendiri — push hanya saat isi DB berubah)
    githubsync: globalThis.__CF_TICK_GITHUBSYNC,
    // ⏱️ UPTIME (v9.82): checkpoint uptime per menit → DB + uptime.json ke
    //   GitHub tiap interval (req-owner: "tahan restart simpan di github")
    uptime: globalThis.__CF_TICK_UPTIME,
    // 🛒 STOK-DIJUAL-WEB (freelanceweb): tarik akun "🔍 Sedang Dijual" dari
    //   web worker freelancegmail → DB bot (dijual otomatis di bot-buyer)
    //   + revoke akun yang dibatalkan di web (internal throttle 1x/menit)
    fweb: globalThis.__CF_TICK_FWEB,
  };
  await Promise.all(Object.entries(ticks).map(([name, fn]) => (async () => {
    if (typeof fn !== 'function') return;
    try { await Promise.resolve(fn()); }
    catch (e) { console.error('[tick:' + name + '] error:', (e && e.message) || e); }
  })()));
  try { await FS.__flush(); } catch (e) {}
  try { if (base) await setupWebhooks(base, env); } catch (e) {}
}

// ------------------------------------------------------------
// Pasang / perbaiki webhook KETIGA bot (main + buyer + ppob)
// ------------------------------------------------------------
async function setupWebhooks(base, env) {
  if (!base) return { ok: false, error: 'base URL tidak diketahui — kirim ?base=<URL-worker> atau set var WEBHOOK_URL' };
  const clean = String(base).replace(/\/+$/, '');
  const secret = env.WEBHOOK_SECRET || '';
  const result = {};
  const bots = [
    ['main', globalThis.__CF_TOKENS_MAIN],
    ['buyer', globalThis.__CF_TOKENS_BUYER],
    ['ppob', globalThis.__CF_TOKENS_PPOB],
  ];
  for (const [name, token] of bots) {
    if (!token) { result[name] = 'token belum ada (bot belum boot)'; continue; }
    const url = clean + '/webhook/' + name;
    try {
      const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
      const info = await infoRes.json();
      const okNow = info && info.ok && info.result && info.result.url === url;
      if (!okNow) {
        const params = new URLSearchParams();
        params.set('url', url);
        if (secret) params.set('secret_token', secret);
        params.set('drop_pending_updates', 'true');
        params.set('allowed_updates', JSON.stringify(['message', 'callback_query']));
        params.set('max_connections', '100');
        const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, { method: 'POST', body: params });
        const j = await res.json();
        result[name] = j && j.ok ? 'webhook terpasang: ' + url : 'gagal: ' + JSON.stringify(j).slice(0, 200);
      } else {
        result[name] = 'sudah aktif: ' + url;
      }
    } catch (e) {
      result[name] = 'error: ' + ((e && e.message) || e);
    }
  }
  return { ok: true, base: clean, result };
}

// ------------------------------------------------------------
// Worker fetch handler
// ------------------------------------------------------------
async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);

  // health ringan tanpa DO
  // 🟩 FIX-DO-STALE-3: sertakan penanda build — untuk membedakan versi worker
  //   (level fetch) vs versi DO (/health). Kalau /ping sudah versi baru tapi
  //   /health masih versi lama, berarti DO ter-pin di RAM (lihat wrangler.toml
  //   [durable_objects.code_update_strategy] mode = "immediate").
  if (url.pathname === '/ping') return json({ ok: true, pong: true, build: 'v9.87-worker-fallback2+', version: FB_VER });

  const stub = getStub(env);

  if (request.method === 'POST' && (url.pathname === '/webhook/main' || url.pathname === '/webhook/buyer' || url.pathname === '/webhook/ppob')) {
    const kind = url.pathname.endsWith('/buyer') ? 'buyer' : (url.pathname.endsWith('/ppob') ? 'ppob' : 'main');
    const secret = env.WEBHOOK_SECRET || '';
    if (secret) {
      const header = request.headers.get('x-telegram-bot-api-secret-token');
      if (header !== secret && url.searchParams.get('secret') !== secret) {
        return json({ ok: false, error: 'forbidden (secret tidak cocok)' }, 403);
      }
    }
    let body;
    try { body = await request.text(); }
    catch (e) { return json({ ok: false, error: 'body tidak valid' }, 400); }

    // ⚡⚡⚡ [TURBO FAST-ACK v9.23] ANTI DELAY / ANTI DOBEL / ANTI MATI ⚡⚡⚡
    // Dulu: Worker MENUNGGU seluruh handler bot selesai (cek DB + API external
    // APIQris/OkeConnect + kirim pesan/banner) baru balas 200 ke Telegram.
    //   • Telegram menunggu → tombol/pesan terasa lambat;
    //   • handler lama (broadcast/banner) > timeout → Telegram anggap gagal →
    //     KIRIM ULANG update → handler jalan 2x → pesan dobel & makin lemot;
    //   • antrean menumpuk → bot terasa "mati" sesaat.
    // Kini: Telegram dapat 200 DALAM MILidetik; update diproses di BACKGROUND
    // (ctx.waitUntil). Retry manual HANYA untuk kegagalan SEBELUM handler jalan
    // (boot gagal / bot belum siap / transport error) — aman dari proses dobel.
    const doFetch = () => stub.fetch('https://do/update?kind=' + kind, { method: 'POST', body });
    const processUpdate = (async () => {
      let resp;
      try { resp = await doFetch(); }
      catch (e) {
        console.error('[webhook:' + kind + '] transport error — retry 1x:', (e && e.message) || e);
        try { await new Promise((r) => setTimeout(r, 1200)); resp = await doFetch(); }
        catch (e2) {
          console.error('[webhook:' + kind + '] retry gagal:', (e2 && e2.message) || e2);
          // 🟩 [REQ-OWNER 2026-12-06] pemberitahuan sistem DIHAPUS —
          //   DO gagal → bot diam, TANPA pesan apa pun ke pengguna.
          return;
        }
      }
      if (resp && !resp.ok) {
        let d = {};
        try { d = await resp.json(); } catch (e) {}
        const stage = d && d.stage;
        if (stage === 'boot' || stage === 'handle') {
          // handler BELUM jalan sama sekali → aman di-retry sekali
          try { await new Promise((r) => setTimeout(r, 1500)); }
          catch (e) {}
          try {
            const r2 = await doFetch();
            if (!r2.ok) {
              console.error('[webhook:' + kind + '] retry tetap gagal (stage ' + stage + '):', r2.status);
            }
          } catch (e3) {
            console.error('[webhook:' + kind + '] retry error:', (e3 && e3.message) || e3);
          }
        } else if (stage === 'do-transport') {
          // 🟩 [REQ-OWNER 2026-12-06] DO diblokir platform → diam (tanpa notif)
        } else {
          console.error('[webhook:' + kind + '] error handler (tidak di-retry agar tidak dobel):', String((d && d.error) || ('status ' + resp.status)).slice(0, 200));
        }
      }
    })();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(processUpdate);
      return json({ ok: true });
    }
    // fallback (tanpa ctx.waitUntil): perilaku lama
    try {
      const resp = await doFetch();
      const data = await resp.json();
      return json(data, resp.status);
    } catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 500); }
  }

  // 🟩 MERGE-3BOT: push pembayaran (Casaku QRIS / APIQris) dari dashboard
  //   payment -> modul PPOB di dalam DO. Tanpa ini pun pembayaran tetap
  //   diproses oleh polling checker (setInterval + cron per menit).
  if (request.method === 'POST' && url.pathname === '/webhook/casaku') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret) {
      const header = request.headers.get('x-telegram-bot-api-secret-token');
      if (header !== secret && url.searchParams.get('secret') !== secret) {
        return json({ ok: false, error: 'forbidden (secret tidak cocok)' }, 403);
      }
    }
    let body;
    try { body = await request.text(); }
    catch (e) { return json({ ok: false, error: 'body tidak valid' }, 400); }
    const kind = url.searchParams.get('kind') === 'apiqris' ? 'apiqris' : 'casaku';
    try {
      const resp = await doFetchSafe(stub, 'https://do/casakupush?kind=' + kind, { method: 'POST', body });
      return json(await resp.json());
    } catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 500); }
  }

  // 🟩 APK-API: teruskan API katalog & /apk ke Durable Object (public, tanpa secret).
  //   /api/toko/* & /apk = backend JSON aplikasi TokoPulsa (apkapi.js).
  // 🟩 APK-SHELL (2026-12-25): root "/" & "/api/*" = toko web webkuota
  //   (DIPULIHKAN) — halaman web tampil DI DALAM APK TokoPulsa (WebView)
  //   untuk pembelian & top up, plus tetap bisa dibuka di browser.
  if (url.pathname === '/apk' || url.pathname === '/apk/' || url.pathname === '/download-apk' || url.pathname.startsWith('/api/toko/')) {
    try {
      const resp = await doFetchSafe(stub, url.origin + url.pathname + url.search, { method: request.method, headers: request.headers, body: await readForwardBody(request) });
      if (resp.status >= 500) {
        console.warn('[apk] DO gagal (status ' + resp.status + ') → fallback JSON degraded ' + url.pathname);
        return fbResponseJson();
      }
      return new Response(resp.body, { status: resp.status, headers: resp.headers });
    } catch (e) {
      console.warn('[apk] DO transport error → fallback JSON degraded ' + url.pathname + ':', (e && e.message) || e);
      return fbResponseJson();
    }
  }

  // 🟩 WEBKUOTA (DIPULIHKAN 2026-12-25): halaman web & API → Durable Object
  //   (public, tanpa secret). v-root: ROOT "/" dan "/api/*" = toko web;
  //   /webkuota tetap alias lama; PWA assets ikut dilayani webkuota.
  if (url.pathname === '/' || url.pathname.startsWith('/api/') || url.pathname === '/webkuota' || url.pathname.startsWith('/webkuota/') || url.pathname === '/manifest.webmanifest' || url.pathname === '/manifest.json' || url.pathname === '/sw.js' || url.pathname === '/icon-192.png' || url.pathname === '/icon-512.png' || url.pathname === '/icon-512-maskable.png' || url.pathname === '/apple-touch-icon.png') {
    try {
      const resp = await doFetchSafe(stub, url.origin + url.pathname + url.search, { method: request.method, headers: request.headers, body: await readForwardBody(request) });
      if (resp.status >= 500) {
        console.warn('[webkuota] DO gagal (status ' + resp.status + ') → fallback JSON degraded ' + url.pathname);
        return fbResponseJson();
      }
      return new Response(resp.body, { status: resp.status, headers: resp.headers });
    } catch (e) {
      console.warn('[webkuota] DO transport error → fallback JSON degraded ' + url.pathname + ':', (e && e.message) || e);
      return fbResponseJson();
    }
  }

  if (url.pathname === '/setup') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret && url.searchParams.get('secret') !== secret) {
      return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
    }
    const base = url.searchParams.get('base') || url.origin;
    const resp = await doFetchSafe(stub, 'https://do/setup?base=' + encodeURIComponent(base));
    return json(await resp.json());
  }

  // 🗄️ DIAG-DBSYNC: status modul githubsync (dump databaseglobal.json ke GitHub).
  if (url.pathname === '/wk-dbsync') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret && url.searchParams.get('secret') !== secret) {
      return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
    }
    const resp = await doFetchSafe(stub, 'https://do/wk-dbsync?' + url.searchParams.toString());
    return json(await resp.json());
  }

  // 🛒 FWEB-DIAG: status sinkron "stok dijual web" (freelanceweb.js) + ?run=1 paksa pull
  if (url.pathname === '/fweb-diag') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret && url.searchParams.get('secret') !== secret) {
      return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
    }
    const resp = await doFetchSafe(stub, 'https://do/fweb-diag?' + url.searchParams.toString());
    return json(await resp.json());
  }

  // 🗄️ RESTORE-DB: teruskan POST body JSON dump ke DO (/wk-dbrestore di DO).
  if (url.pathname === '/wk-dbrestore') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret && url.searchParams.get('secret') !== secret) {
      return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
    }
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'POST dengan body JSON dump' }, 405);
    }
    const resp = await doFetchSafe(stub, 'https://do/wk-dbrestore?' + url.searchParams.toString(), {
      method: 'POST',
      headers: { 'content-type': request.headers.get('content-type') || 'application/json' },
      body: request.body,
    });
    return new Response(resp.body, { status: resp.status, headers: { 'content-type': 'application/json' } });
  }

  // 🟩 RELAY-V4 DIAG: teruskan ke DO — status relay IP statis + uji rantai
  //   Worker → relay → OkeConnect (?saldo=1 = cek saldo sebenarnya).
  if (url.pathname === '/okec-relay-check') {
    const secret = env.WEBHOOK_SECRET || '';
    if (secret && url.searchParams.get('secret') !== secret) {
      return json({ ok: false, error: 'forbidden — tambahkan ?secret=<WEBHOOK_SECRET>' }, 403);
    }
    const resp = await doFetchSafe(stub, 'https://do/okec-relay-check?' + url.searchParams.toString());
    return json(await resp.json());
  }

  if (url.pathname === '/health') {
    // 🟩 DIAG-1101: ?light=1 -> status ringan TANPA menyentuh DO (selalu 200)
    if (url.searchParams.get('light') === '1') {
      return json({
        ok: true,
        mode: 'cloudflare-workers',
        do: 'tidak dites (?light=1)',
        bots: 3,
        last_do_error: globalThis.__LAST_DO_ERROR || null,
      });
    }
    const resp = await doFetchSafe(stub, 'https://do/health');
    return json(await resp.json());
  }

  return json({
    ok: true,
    service: 'bot-gmail-buyer + ppob + apk-api (Cloudflare Workers, 3 bot + API aplikasi TokoPulsa)',
    hint: 'GET /api/toko/catalog | GET /api/toko/info | GET /apk (unduh APK) | GET /health | GET /setup?secret=... | POST /webhook/main | POST /webhook/buyer | POST /webhook/ppob | POST /webhook/casaku',
  });
}

// ------------------------------------------------------------
// Cron trigger (tiap menit): job terjadwal + self-heal webhook
// ------------------------------------------------------------
async function handleScheduled(event, env) {
  const base = env.WEBHOOK_URL || '';
  try {
    const resp = await getStub(env).fetch('https://do/tick?base=' + encodeURIComponent(base), { method: 'POST' });
    return resp;
  } catch (e) {
    // 🟡 [v9.87] DO terblokir kuota harian → cron TIDAK boleh error tiap 2
    //   menit (dulu: scheduled error beruntun di dashboard). Web & webhook
    //   tetap dilayani fallback worker-side sampai kuota menyala kembali.
    console.warn('[scheduled] DO tick gagal (mode terbatas):', (e && e.message) || e);
    return json({ ok: false, degraded: true, error: String((e && e.message) || e).slice(0, 200) });
  }
}

export default {
  fetch: handleRequest,
  scheduled: handleScheduled,
};
export { BotDO };
