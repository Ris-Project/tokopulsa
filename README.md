Bot Gmail + Bot Buyer + Bot PPOB 
Cloudflare Workers (3 Token Bot)

Hasil **PENGGABUNGAN** dua paket bot:

| Sumber | Yang diambil |
|---|---|
| **BOT-DIGITAL BUYER V02** | Seluruh modul **PPOB OkeConnect H2H** (`ppob.js`, `menuppob.js`, `notipppob.js`, `depositppob.js`) — pulsa / kuota / masa aktif / token PLN / topup game / ewallet, panel admin, reseller, referral, notip channel, struk, blokir user |
| **bot-gmail-buyer-apiqris** | Bot utama **Gmail** + bot **buyer** (Toko Gmail, QRIS APIQris) versi Cloudflare Workers |

Hasil akhir: **1 repo Workers, 1 deploy, 3 BOT dengan 3 TOKEN dari @BotFather**:

| # | Bot | Token disimpan di | Menu |
|---|---|---|---|
| 1 | 📩 Bot utama Gmail | `src/seting.json` (`BOT_TOKEN`) | Tugas Gmail, reward, withdraw DANA |
| 2 | 🛒 Bot buyer (Toko Gmail) | `src/seting-buyer.js` (`BOT_TOKEN`) | Beli Gmail, QRIS APIQris otomatis |
| 3 | ⚡ Bot PPOB ← **BARU** | `src/seting-ppob.js` (`BOT_TOKEN`) | Pulsa/kuota/PLN/game + topup QRIS |

Semua patch/diff hasil penggabungan diberi penanda **🟩 MERGE-3BOT** di dalam kode (pola sama dengan penanda 🟦 WORKERS bawaan repo).

---

## 1. Ringkasan cara kerja

| Di panel/VPS (BOT-DIGITAL BUYER) | Di Workers (repo ini) |
|---|---|
| Long-polling Telegraf | **Webhook** — `/webhook/main`, `/webhook/buyer`, `/webhook/ppob` |
| File `data-db/database.db` (PPOB) + `database.db` (Gmail) | **Durable Object SQLite** — tabel PPOB otomatis di-PREFIX `ppob_` oleh shim (lihat di bawah), tidak bentrok dengan tabel Gmail |
| Casaku QRIS untuk topup PPOB | **Casaku bila diisi, fallback otomatis API QRIS (APIQris)** — kredensial sama dengan bot buyer |
| Cron internal proses | **Cron Trigger per menit + Alarm DO** (adzan, auto-backup, QRIS pending PPOB & buyer, transaksi H2H stuck, webhook self-heal) |
| Push webhook Casaku (`POST /webhook/casaku`) | Route worker `/webhook/casaku` (opsional — polling checker tetap memproses tanpa push) |

**Isolasi database PPOB (penting):** di Workers semua tabel hidup dalam SATU SQLite Durable Object. Tabel PPOB dan Gmail sama-sama punya `users` & `bot_settings` — shim `shims/better-sqlite3.js` sekarang otomatis meng-rewrite SQL yang dijalankan melalui koneksi `data-db/database.db` menjadi `ppob_users`, `ppob_bot_settings`, dst. Logika `ppob.js` tidak diubah sedikit pun.

Arsitektur: `shims/worker-entry.js` menerima webhook 3 bot → **Durable Object `BotDO`** → di dalam DO seluruh kode berjalan utuh (`src/app.js` + `src/bot-buyer.js` + `src/bot-ppob.js` + `src/modules/*`). Modul Node yang tidak ada di Workers digantikan shim di `shims/` lewat alias wrangler (`winston` pun kini termasuk).

---

## 2. Langkah deploy (± 15 menit)

### A. Siapkan repo GitHub
1. Ekstrak ZIP ini, upload **semua isi folder** (termasuk `.github/` yang tersembunyi) ke repo GitHub **private**, atau:
   ```bash
   git init
   git add -A
   git commit -m "bot gabungan: gmail + buyer + ppob (3 token)"
   git remote add origin https://github.com/<username>/<nama-repo>.git
   git branch -M main
   git push -u origin main
   ```
2. Pastikan ikut ter-upload: `wrangler.toml`, `.github/workflows/deploy.yml`, folder `src/` & `shims/`, dan `shims/bundled-files.js` (auto-generated — jangan edit).

### B. Kredensial Cloudflare
1. Buat/akun [dash.cloudflare.com](https://dash.cloudflare.com) → salin **Account ID**.
2. My Profile → *API Tokens* → *Create Token* → template **"Edit Cloudflare Workers"** + permission **Account › Durable Objects › Edit** → salin token.

### C. Secrets GitHub
Repo → *Settings* → *Secrets and variables* → *Actions*:

| Name | Isi |
|---|---|
| `CLOUDFLARE_API_TOKEN` | token langkah B.2 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID langkah B.1 |

Variables (opsional tapi disarankan): `WEBHOOK_URL` = URL workers.dev kamu; `WEBHOOK_SECRET` = sama dengan `wrangler.toml`.

### D. Deploy pertama
- Push ke `main` → tab **Actions** deploy otomatis.
- **Pasang webhook 3 bot** (cukup salah satu):
  1. Buka `https://<url-worker>/setup?secret=<WEBHOOK_SECRET>` → hasil pemasangan untuk 3 bot.
  2. Set `WEBHOOK_URL` di GitHub Variables → cron per menit memasang & memperbaiki webhook otomatis.
- Cek sehat: `https://<url-worker>/health` →
  ```json
  {"ok":true,"main":true,"buyer":true,"ppob":true,"bots":3}
  ```

### E. Isi token & kredensial (WAJIB)
- **Buat 1 bot BARU di @BotFather untuk PPOB** (token harus beda dari 2 bot lama).
- Edit di repo (commit → auto-deploy):
  - `src/seting-ppob.js` → `BOT_TOKEN` (bot ke-3), `ADMIN_ID`, `BOT_USERNAME` (opsional).
  - Kredensial OkeConnect H2H diambil dari `src/seting.json` (`OKEC_MEMBER_ID/PIN/PASSWORD`) — fallback `seting-ppob.js`.
- **Cara lebih aman** (token tidak di repo): set sebagai *repository secrets* — `PPOB_BOT_TOKEN`, `PPOB_ADMIN_ID`, `PPOB_BOT_USERNAME`, `PPOB_APIQRIS_API_KEY`, `PPOB_CASAKU_LICENSE_KEY`, `PPOB_CASAKU_QRIS_ID` — otomatis menimpa file config saat runtime (lihat `shims/runtime.js`).

### F. Gateway topup saldo PPOB
| Kondisi | Gateway yang dipakai |
|---|---|
| `CASAKU_LICENSE_KEY` + `CASAKU_QRIS_ID` di `seting-ppob.js` terisi | Casaku QRIS (perilaku asli digital buyer) |
| Kosong/placeholder | **Fallback APIQris** otomatis (kredensial bawaan = milik bot buyer, bisa diganti) |

Dana pembayaran APIQris TIDAK ditampung — langsung masuk QRIS merchant kamu.

---

## 3. Fitur

✅ **Bot utama Gmail** — tugas registrasi, reward, referral, withdraw DANA via OkeConnect, tema menu, panel admin.
✅ **Bot buyer** — toko Gmail, QRIS APIQris otomatis, topup saldo, garansi, live chat.
✅ **Bot PPOB (baru)** — beli pulsa/kuota/masaaktif/token PLN/topup game/ewallet via **OkeConnect H2H**, topup saldo QRIS (Casaku/APIQris), panel admin (produk, markup, promo, reseller, banner, versi bot, blokir user, broadcast), referral & bonus, notip channel, cetak struk, live chat admin, ON/OFF QRIS otomatis, anti double-refund, non-blocking transaksi.
✅ **📱 APLIKASI TOKOPULSA v2 — TOKO WEB DI DALAM APLIKASI (v10.00, 2026-12-25)** — layar utama APK kini **HALAMAN TOKO WEB (webkuota DIPULIHKAN) yang ditampilkan di dalam aplikasi** (WebView): **pembelian & top up saldo tampilannya persis seperti di web, TIDAK lagi lewat bot Telegram** (permintaan pemilik). Login/daftar pakai No. HP + password, beli produk bayar **SALDO / QRIS**, top up saldo QRIS, riwayat transaksi, live chat CS — semuanya jalan di dalam APK.
✅ **🟩 APK-SHELL — RASA APLIKASI SUNGGUHAN, BUKAN ALA WEB (v10.20, 2026-12-25)** — permintaan pemilik *"ala aplikasi BUKAN ala web"*:
  - **Bilah atas aplikasi native** (navy): logo + TokoPulsa + tombol muat ulang (Beranda = segarkan katalog; tab web = muat ulang halaman).
  - **Bilah bawah aplikasi NATIVE 5 tab ikon** (digambar Canvas, bukan HTML): **Beranda · Toko · Transaksi · Top Up · Akun** — menggantikan tab bawah web di dalam APK.
  - **Tab BERANDA = dashboard NATIVE** (bukan HTML): kartu **Saldo & Top Up QRIS** ("Isi Saldo"), **Menu Layanan 6 tile** (Pulsa/Kuota/PLN/Game/e-Wallet/Masa Aktif — ikon native, tap = saring katalog), pencarian, chip kategori & katalog produk native — langsung tampil tanpa internet, katalog bawaan/cache, auto-refresh 45 dtk.
  - **Tab Toko/Transaksi/Top Up/Akun** = halaman toko web dalam **MODE APLIKASI**: di dalam APK header web ("Hai, Selamat Datang"), tab bawah web & footer **disembunyikan** (`html[data-apk]`) sehingga hanya konten yang tampil — navigasi tetap di bilah bawah native. Halaman web mengirim `goTab → TokoPulsa.tab(n)` (jembatan JS) supaya tab bilah bawah ikut berpindah.
  - Tombol **Beli Sekarang** di katalog native → halaman beli web (`?beli=<kode>`) otomatis di tab Toko; tombol Back: mundur satu halaman web → balik ke Beranda → tekan 2x keluar.
  - build.sh kini men-sanity dex: wajib ada `Menu Layanan`, `Isi Saldo`, `tab=1`, `beli=` (shell aplikasi betul-betul terpasang).
  - APK tetap **build otomatis** (workflow `build-apk.yml`, tanpa Gradle: aapt2 + javac + d8 + zipalign + apksigner) dan dipasang di **GitHub Release "latest"** tiap push ke `main` (keystore ikut repo supaya update saling menggantikan).
  - Halaman web mengenali aplikasi lewat **User-Agent `TokoPulsaAPK`** → mode app penuh (gerbang Masuk/Daftar, bukan gerbang install PWA) + **deep-link dari tombol APK**: `?beli=<kode>` (langsung buka lembar pembelian produk), `?topup=1` (lembar top up QRIS), `?tab=N` (tab mana pun).
  - **Katalog native kini menjadi BERANDA aplikasi** (sekaligus TAMPILAN DARURAT OFFLINE): server tak terjangkau → katalog bawaan tertanam (`assets/toko_default.json` dari `databaseglobal.json`) + cache terakhir tetap bisa dilihat (cari, chip kategori, harga server-side rumus bot via `GET /api/toko/catalog`, modul `src/apkapi.js`); tombol Beli/Top Up di katalog membuka halaman web begitu online. Saat online katalog memperbarui otomatis tiap 45 detik.
  - Unduh APK: halaman **Release → latest** repo ini, atau `GET /apk` di URL worker (redirect ke Release). Toko web juga tetap bisa dibuka di browser (root `/`).
  - Fitur admin web kembali aktif di bot PPOB: **/namatoko**, **/temaweb**, tombol **🎨 Tema Web Toko (30 Tema)** di Panel Admin.
✅ **🌐 SALDO WEB via BOT (baru)** — admin bot PPOB bisa **tambah & kurangi saldo web** user toko web langsung dari Telegram: tombol `🌐 Saldo Web Toko` di Panel Admin (daftar user, pencarian No. HP/nama, paginasi, detail user, riwayat mutasi) + perintah cepat **`/websaldo <nohp> <nominal>`** (nominal negatif = kurangi). Semua mutasi tercatat di tabel audit `web_saldo_logs` (Ref WS-XXXXXX) + notip ke semua admin.
✅ **🚫 TANPA TANDA GANGGUAN (v9.59, 2026-12-05)** — fitur TANDA GANGGUAN PRODUK (OTOMATIS) v9.44 **dihapus total**: semua produk kini SELALU tampil bersih & normal tanpa ⚠️/badge `⚠ GANGGUAN` di bot maupun toko web. Tabel `product_gangguan` di-drop otomatis saat boot sehingga semua tanda lama hilang sendiri setelah deploy. Transaksi gagal karena apa pun tetap auto-refund — hanya saja produk tidak pernah ditandai lagi.
✅ **💰 FIX SALDO TERUS BERTAMBAH / REFUND DOBEL (v9.61, 2026-12-05)** — akar masalah saldo user yang nambah terus saat refund: semua refund dulu pakai pola *baca-flag-dulu-baru-tambah* sehingga 2 proses (tick safety-net 60 dtk + handler timeout 60 dtk + cron Workers + poll web) bisa refund trx yang sama BERSAMAAN. Sekarang semua pemindahan saldo memakai **klaim atomik di database** (`UPDATE ... WHERE saldo_refunded = 0/1`, hanya pemenang klaim yang boleh memindahkan uang) di: refund bot (FAILED/timeout/error), undo-refund saat sukses, refund toko web, top up saldo web QRIS, kredit deposit QRIS (klaim DB `pending → paid`, bukan lagi dedup memori), dan bonus referral (`transaction_ref` dibuat UNIK + `INSERT OR IGNORE`). Duplikat bonus lama dibersihkan otomatis saat boot. Teruji: 5 refund bersamaan → saldo pasti nambah sekali (tes `scripts/test-refund-race-v9.61.js`, 8/8 lolos). Detail: `PATCH-NOTES-v9.61-FIX-REFUND-DOBEL.txt`.
✅ **🔄 SYNC PRODUK PROVIDER OTOMATIS (v9.45, 2026-12-04)** — semua produk ditarik **otomatis dari daftar harga OkeConnect** (`okeconnect.com/harga/json?id=...`): produk baru langsung dibuat, harga modal ikut harga terbaru (harga jual tetap dihitung markup/promo); sejak v9.59 status `0`/`1` provider **tidak lagi dipakai menandai apa pun** (semua produk normal). Kategori aktif: **Pulsa, Kuota (Telkomsel/XL/Axis/Indosat/Tri/Smartfren/ByU/Nasional), Token PLN + e-money, E-Wallet, Voucher Game** — kategori tagihan/bulk di-skip otomatis. **Sejak v9.60 auto-sync MATI (default)** — sync hanya jalan saat admin menekan tombol **`🔄 Sync Produk Provider`** di Panel Admin (tidak ada lagi notip "AUTO-SYNC PRODUK GAGAL" otomatis). Untuk mengaktifkan kembali auto-sync: set `sync_harga_minutes` > 0 di `bot_settings`. Setting: `sync_harga_url`, `sync_harga_minutes` (0=mati, default), `sync_harga_skip`. Produk yang disembunyikan manual tidak ditimpa; produk yang tidak ada di daftar tidak dihapus.
✅ Banner otomatis per modul, adzan otomatis, auto broadcast, auto-refund WD, backup global, cron per menit pemulih QRIS pending untuk **ketiga** bot.

⚠️ **Bedanya di Workers**: restore dari file `.db`/`.zip` dinonaktifkan; backup berupa dump JSON; log via `wrangler tail`; plan gratis pun bisa.

---

## 4. Struktur repo

```
├── .github/workflows/deploy.yml   # auto deploy Worker saat push ke main
├── .github/workflows/build-apk.yml # 🟩 auto build APK TokoPulsa → Release "latest"
├── apk/                            # 🟩 sumber APK TokoPulsa (build otomatis)
│   ├── AndroidManifest.xml         #    package com.tokopulsa.app, minSdk 21
│   ├── java/com/tokopulsa/app/MainActivity.java  # UI katalog (tanpa Gradle)
│   ├── res/ (ikon launcher + logo) │ assets/toko_default.json (katalog offline)
│   ├── keystore/tokopulsa.keystore #    kunci signing (pass: lihat build.sh)
│   └── build.sh                    #    aapt2 + javac + d8 + zipalign + apksigner
├── wrangler.toml                  # Worker + DO + cron + alias shim (+ alias winston)
├── src/
│   ├── app.js                     # bot utama Gmail + auto-start buyer & ppob
│   ├── bot-buyer.js               # bot buyer (Toko Gmail, QRIS APIQris)
│   ├── bot-ppob.js                # 🟩 BOT KE-3 (PPOB OkeConnect H2H) + load apkapi & webkuota
│   ├── apkapi.js                  # 🟩 backend JSON aplikasi TokoPulsa (/api/toko/*)
│   ├── apk-fallback-seed.json     # 🟩 katalog darurat worker (dari databaseglobal.json)
│   ├── seting.json                # token bot utama + OKEC_* (dipakai PPOB)
│   ├── seting-buyer.js            # token bot buyer + APIQris
│   ├── seting-ppob.js             # 🟩 token bot PPOB + gateway topup
│   ├── modules/
│   │   ├── ppob.js                # 🟩 modul PPOB verbatim dari digital buyer
│   │   ├── menuppob.js            # 🟩 menu PPOB (tombol HUB disembunyikan di bot ke-3)
│   │   ├── temaweb.js             # 🟩 30 tema tampilan halaman web toko (dipulihkan)
│   │   ├── notipppob.js           # 🟩 notip channel PPOB
│   │   ├── depositppob.js         # 🟩 topup PPOB (Casaku + fallback APIQris)
│   │   ├── websaldo.js            # 🟩 kelola SALDO WEB user web dari bot (add/kurangi/riwayat)
│   │   ├── githubsync.js          # 🟩 sinkron databaseglobal.json ke repo GitHub
│   │   ├── gmail.js / menugmail.js / notipgmail.js / setingedit*.js
│   │   └── banner.js / tombol.js / blockquote.js / menutema.js
│   ├── webkuota.js                # 🟩 TOKO WEB (dipulihkan v10.00) — pembelian & top up
│   │                              #    di dalam APK TokoPulsa (WebView) + browser
│   ├── apkapi.js                  # 🟩 backend JSON katalog offline APK (/api/toko/*)
│   ├── okeconnect.js              # H2H withdraw DANA (bot utama)
│   └── banners-buyer/
├── shims/
│   ├── worker-entry.js            # webhook 3 bot + web "/" & "/api/*" + /api/toko/* + /apk + health + cron
│   ├── runtime.js                 # bootstrap DO + override env (termasuk PPOB_*)
│   ├── better-sqlite3.js          # + 🟩 NAMESPACING ppob_ utk data-db/database.db
│   ├── winston.js                 # 🟩 shim logger winston (dipakai ppob.js)
│   ├── fs.js / sqlite3.js / node-fetch.js / https.js / http.js / express.js / os.js / net.js / child_process.js
│   ├── bundled-files.js           # (auto) seluruh file src sebagai VFS awal
│   └── db-dump.js                 # (auto) dump database.db awal
└── scripts/generate-bundled.js    # regen dump & VFS (npm run regen)
```

---

## 5. Perintah berguna

```bash
npm run dev      # uji lokal (wrangler dev --test-scheduled)
npm run deploy   # deploy manual (butuh token)
npm run tail     # log live: npx wrangler tail
npm run regen    # regen bundled-files setelah mengubah file di src/
```

Simulasi webhook lokal:
```bash
curl -X POST "http://localhost:8787/webhook/ppob?secret=<WEBHOOK_SECRET>" \
  -H "content-type: application/json" \
  -d '{"update_id":1,"message":{"message_id":1,"from":{"id":111,"is_bot":false,"first_name":"U"},"chat":{"id":111,"type":"private"},"date":1700000000,"text":"/start","entities":[{"offset":0,"length":6,"type":"bot_command"}]}}'
```

---

## 6. Troubleshooting

| Gejala | Solusi |
|---|---|
| `/health` → `"ppob":false` | `BOT_TOKEN` di `src/seting-ppob.js` masih placeholder — buat bot ke-3 di @BotFather & isi token, lalu commit. |
| Boot gagal / 500 | `npx wrangler tail` → umumnya config `src/seting.json` / `seting-buyer.js` / `seting-ppob.js`. |
| Token salah (401) | Perbaiki token di file config atau pakai secrets `PPOB_BOT_TOKEN` dll. |
| Bot tidak respon | Buka `/setup?secret=...`; pastikan tidak ada bot lama di panel lain yang masih polling token sama (409). |
| Topup PPOB "belum dikonfigurasi" | Isi `APIQRIS_API_KEY` di `seting-ppob.js` (atau `PPOB_APIQRIS_API_KEY` di secrets) — atau isi kredensial Casaku. |
| Webhook tidak terpasang | Set `WEBHOOK_URL` di GitHub Variables / `wrangler.toml`. |
| Transaksi PPOB hilang setelah deploy | Data PPOB tersimpan di DO storage (tabel `ppob_*`) — deploy tidak menghapus; cek `wrangler tail`. |

---

## 7. Catatan keamanan

- Repo **harus PRIVATE** — ada token bot & kredensial payment di `src/`.
- Kalau token pernah keluar, regenerate via @BotFather lalu update config/secrets.
- Ganti `WEBHOOK_SECRET` di `wrangler.toml` dengan string acak sendiri (min 16 char).

## 8. Catatan penggabungan (🟩 MERGE-3BOT)

Perubahan penting terhadap kode asli — semua diberi penanda di tempatnya:
1. **Namespace DB PPOB** (`shims/better-sqlite3.js`) — anti bentrok tabel `users`/`bot_settings` antara Gmail & PPOB.
2. **Fallback gateway topup** (`modules/depositppob.js`) — Casaku bila diisi, otomatis APIQris; kolom `gateway` baru di `pending_deposits`.
3. **BUG FIX tombol topup QRIS** (`modules/ppob.js`) — `parseInt(data.split('_')[2])` asli selalu NaN untuk `dor_topup_direct_5000` (jawaban "❌ Nominal tidak valid!"); kini memakai segmen terakhir. Bug bawaan BOT-DIGITAL BUYER V02.
4. **Kirim QRIS by URL** (`modules/depositppob.js`) — bukan `{ url }` download (tidak jalan di Workers); pola sama dengan bot buyer.
5. **/start & /menu bot ke-3** (`bot-ppob.js`) — didaftar SEBELUM modul PPOB dimuat (anti ditelan handler text PPOB), langsung membuka MENU PPOB.
6. **`global.__PPOB_BOT_USERNAME`** — link referral PPOB memakai username bot ke-3, bukan bot utama.
7. **Tombol HUB VPN/Hub** di menu PPOB disembunyikan (bot ke-3 berdiri sendiri) via `global.__PPOB_HAS_HUB`.
8. **Cron per menit** kini juga menjalankan tick PPOB (`__CF_TICK_PPOB`): checker QRIS pending + transaksi H2H stuck.
9. **🟩 QRIS-WEB-PPOB** (`src/webkuota.js`) — gambar QRIS di toko web kini dilayani route `GET /api/qris-image/<id>.png` (auth token via `?token=` atau header Bearer) dan dirender dengan halaman payment **berlogo** yang SAMA dengan topup QRIS bot PPOB (`modules/qrisimg.js` → composeAnimePage: brand header, instruksi scan, peringatan 15 menit). Gagal render → fallback otomatis ke QR polos.
10. **🟩 REQ-OWNER min topup web Rp 1.000** (`src/webkuota.js`) — default `webkuota_topup_min` kini 1.000 (sebelumnya 10.000) + migrasi otomatis nilai lama yang masih 10.000 (nilai custom admin ≠ 10.000 tidak disentuh). Tombol nominal cepat top up: 1rb / 5rb / 10rb / 25rb / 50rb / 100rb.
11. **🟩 REQ-OWNER semua teks web tebal** (`src/webkuota.js`) — CSS halaman web diberi aturan global `*{font-weight:700}` di akhir blok `<style>` + bobot ringan (600/400) dinaikkan ke 700. Judul & angka penting tetap 800–900. Terverifikasi via headless browser: semua teks (termasuk placeholder input, deskripsi produk, footer, navbar) kini bold.
12. **🟩 DATABASE GLOBAL KE GITHUB** (`src/modules/githubsync.js` — modul baru) — seluruh isi database DO SQLite (tabel Gmail/buyer tanpa prefix + tabel PPOB/web ber-prefix `ppob_*`) di-dump menjadi **satu file `databaseglobal.json`** lalu di-commit otomatis ke repo GitHub (default `Ris-Project/bot-gmail-buyer`). Jadwal tiap 5 menit (config `GITHUB_DB_INTERVAL_MINUTES`) via cron per menit; push HANYA saat isi tabel berubah (SHA-256 atas `tables`, meta timestamp tidak memicu push). File belum ada → dibuat; ada → update via Contents API (GET sha → PUT). Tabel sensitif `web_sessions` (token login web) tidak ikut di-dump (`GITHUB_DB_SKIP_TABLES`). Commit message memakai `[skip ci]` + `deploy.yml` diberi `paths-ignore: databaseglobal.json` → sinkron TIDAK memicu redeploy. Uji fungsional: 19/19 lolos (mock GitHub API).

    **Cara aktifkan:**
    1. Buat **GitHub PAT** (Settings → Developer settings → Fine-grained token) dengan akses **Contents: Read and Write** HANYA ke repo `Ris-Project/bot-gmail-buyer`.
    2. ⚠️ **PASTIKAN REPO PRIVATE** — `databaseglobal.json` berisi data user (nomor HP, transaksi, QRIS pending). Repo publik = data bocor.
    3. Pasang token lewat **Cloudflare Secret** (disarankan): Dashboard Cloudflare → Workers → `bot-gmail-buyer` → Settings → Variables & Secrets → tambah `GITHUB_DB_TOKEN`, atau tulis langsung di `src/seting.json` (`GITHUB_DB_TOKEN`).
    4. Deploy → file `databaseglobal.json` muncul otomatis di repo dalam ± 5 menit setiap ada perubahan data.

13. **🟩 Tombol HUBUNGI CS di web** (`src/webkuota.js`) — tombol melayang hijau berlogo WhatsApp **"Hubungi CS"** di kanan-bawah (di atas navbar, semua tab) + kartu "Butuh Bantuan?" di tab Info, keduanya menuju `https://wa.me/6287745148443` (tab baru, `rel="noopener"`). Ganti nomor: cari `wa.me/6287745148443` di `src/webkuota.js`.
14. **🟩 QRIS diperbesar + tombol Download QRIS** (`src/webkuota.js`) — gambar QRIS di sheet pembayaran kini **lebar penuh mengikuti sheet** (sebelumnya terkunci 225×225): `width:100%` max 448px + `height:auto` sesuai rasio asli → di HP QR jadi ± 343px (± 52% lebih besar), di desktop 448px — jauh lebih mudah discan. Di bawah QR ditambah tombol **"⬇ Download QRIS"** (ghost, full-width) yang mengunduh gambar QRIS dengan nama file rapi `QRIS-WK-000005.png` (mengikuti Ref pesanan, atribut `download` same-origin). Terverifikasi di headless browser: lebar gambar = lebar sheet.
15. **🟩 Diagnosa sinkronisasi: perintah `/dbpush` + log penyebab skip** (`src/bot-ppob.js`, `src/modules/githubsync.js`) — admin bot PPOB kini bisa mengirim **`/dbpush`** untuk memaksa sinkron SEKARANG dan melihat hasil nyata lewat balasan Telegram: ✅ ter-push (ukuran/baris/commit) | ℹ️ unchanged | ⏸️ alasan skip (+ petunjuk perbaikan) | ❌ pesan error GitHub (401=token salah, 403=izin kurang, 404=repo salah, 422=branch salah). Modul juga mencatat status config saat boot (enabled/token ADA-KOSONG/repo/branch) + log alasan skip tiap 10 menit di log Worker.
16. **🟩 WEB-SALDO: add/kurangi saldo web dari bot PPOB** (`src/modules/websaldo.js` — modul baru + integrasi di `ppob.js`, `menuppob.js`, `bot-ppob.js`) — sebelumnya saldo web (tabel `web_users`, dipakai toko webkuota) hanya bisa di-top up lewat halaman web; kini admin bot PPOB bisa menambah/menguranginya langsung dari Telegram:

    **Cara pakai (dua jalur):**
    1. **Panel Admin** → tombol **`🌐 Saldo Web Toko`** (Halaman 1, atau lewat `💸 Kelola Saldo User` → `🌐 Saldo Web (Toko)`) → daftar user web (paginasi 8/hal) / **🔍 Cari User** (ketik No. HP atau nama) → detail user → **➕ Tambah Saldo Web** / **➖ Kurangi Saldo Web** → ketik nominal → saldo berubah + tercatat. Tombol **`📜 Mutasi Saldo Web`** membuka riwayat mutasi (per user & global).
    2. **Perintah cepat**: `/websaldo 6281234567890 50000` (tambah), `/websaldo 6281234567890 -50000` (kurangi), `/websaldo` (menu + statistik). Nomor diterima dalam bentuk `62…` maupun `08…`. Kalau nomor tidak terdaftar PERSIS tapi ada nomor mirip, bot menampilkan daftar kandidat untuk dipilih (TIDAK ada saldo yang pindah otomatis — anti salah target).

    **Detail teknis:** tabel audit baru **`web_saldo_logs`** (web_user_id, phone, name, action add/sub, amount, saldo_before/after, admin_id, note, Ref `WS-XXXXXX`) — ikut ter-dump ke `databaseglobal.json` oleh githubsync. Pengurangan saldo **atomik & tidak pernah minus** (sisa saldo dijadikan 0 bila nominal melebihi saldo). Setiap mutasi dinotipkan ke semua admin (pola sama dengan notip top up saldo web dari webkuota). Akses **admin-only** (guard di router `adm:` dan perintah `/websaldo`). Tabel `web_users` dibuat idempotent dengan skema yang sama dengan webkuota.js, jadi fitur tetap jalan walau modul webkuota gagal dimuat. Uji fungsional: 56/56 lolos (mock DB SQLite) + smoke load bot-ppob 12/12 lolos.

### 🩺 TROUBLESHOOT: `databaseglobal.json` tidak muncul di repo GitHub?

Cek **berurutan** — penyebab #1 paling sering:
1. **Deploy GitHub Actions gagal** (kasus aktual 2026-12-02: `CLOUDFLARE_API_TOKEN` tidak ter-set → wrangler error *"it's necessary to set a CLOUDFLARE_API_TOKEN"* → Worker terus jalan kode lama). Perbaikan: repo GitHub → **Settings → Secrets and variables → Actions** → pastikan ada `CLOUDFLARE_API_TOKEN` (Cloudflare API Token dengan izin **Edit Workers Scripts**) dan `CLOUDFLARE_ACCOUNT_ID` → tab **Actions** → run terakhir → **Re-run all jobs** (atau "Run workflow"). Deploy sukses = kode baru (termasuk githubsync) baru benar-benar jalan.
2. **Durable Object menjalankan KODE LAMA** (kasus aktual 2026-12-02 #2: deploy hijau tapi file tetap tidak muncul — DO yang terus menerima request tidak otomatis menjalankan kode baru; ia bisa ter-pin di RAM berjam-jam). Sudah diberi 4 lapis perbaikan: **(a)** auto-heal di `/tick` — membandingkan versi VFS vs deploy, beda = DO auto-hibernate & reboot; **(b)** `compatibility_date` dinaikkan ke 2025-01-01 (memaksa restart DO); **(c)** `seting.json` + `versi-bot.json` dipulihkan dari deploy tiap boot; **(d)** endpoint diagnosa `/wk-dbsync`.
3. **Token sinkron**: `GITHUB_DB_TOKEN` (PAT, izin **Contents: Read and Write** untuk repo tujuan) — isi di seting.json repo ATAU Cloudflare Secret **Worker** `GITHUB_DB_TOKEN` (⚠️ GitHub Actions Secret ≠ variabel Worker — dua tempat berbeda!). Token via menu Edit Setelan bot TIDAK bertahan (seting.json dipulihkan dari repo saat boot).
4. **Kirim `/dbpush`** ke bot PPOB (admin) → balasan Telegram menunjukkan hasil nyata (ter-push / unchanged / alasan skip / error GitHub).
5. **Endpoint diagnosa web** (buka di browser): `https://<worker-url>/wk-dbsync?secret=<WEBHOOK_SECRET>` → status modul + config tersanitasi. Tambah `&push=1` = paksa sinkron sekarang; `&hibernate=1` = batalkan alarm agar DO tidur & reboot dengan kode baru; `&reloadcfg=1` = pulihkan seting.json dari deploy tanpa reboot.
6. **Log Worker**: Dashboard Cloudflare → Workers → bot-gmail-buyer → Logs — cari tag `[DB-GLOBAL]` (status boot, penyebab skip, error push) dan `[DO] FIX-DO-STALE` (auto-heal).
7. File tidak muncul tapi push sukses? File ada di **root repo** — refresh halaman GitHub.

### 🌐 CATATAN DOMAIN: `tokopulsa.sanx.cloud` vs `*.workers.dev`

Terverifikasi 2026-12-02: domain custom `tokopulsa.sanx.cloud` **bukan** Worker hasil deploy Actions (route baru seperti `/wk-dbsync` tidak ada di sana; `/health` menunjukkan versi berbeda). Semua fitur terbaru (QR besar + Download QRIS, auto-heal, dst.) **aktif di `https://bot-gmail-buyer.<subdomain-akun>.workers.dev`**. Agar domain custom memakai Worker yang benar: Dashboard Cloudflare (akun yang dipakai Actions) → **Workers & Pages → bot-gmail-buyer → Settings → Domains & Routes → Add Custom Domain** → `tokopulsa.sanx.cloud` (zona domain harus berada di akun yang sama), lalu hapus domain dari worker lama.

🟩 **UPDATE 2026-12-25 v2 (FIX APK "There is nothing here yet" + permintaan pemilik)**: `tokopulsa.sanx.cloud` **mati** (DNS kosong / worker lama tidak terpasang → Cloudflare menyajikan halaman kosong *"There is nothing here yet"* — inilah yang dulu tampil saat APK dibuka). Sesuai permintaan pemilik, server UTAMA kini **`https://toko.pulsax.my.id/`** — terverifikasi 200 OK (judul "TOKOPULSA — Beli Pulsa, Kuota & PPOB", `/api/toko/catalog` identik dengan worker; catatan: tanpa User-Agent browser, Cloudflare bot-fight mengembalikan 403 "Just a moment" — APK kini mengirim UA browser, dan halaman challenge dibungkus splash "Mengamankan koneksi..." dengan batas 12 detik). Rantai cadangan otomatis di APK:
1. `https://toko.pulsax.my.id/` (utama, permintaan pemilik)
2. `https://tokopulsa.riswanxproject.workers.dev/` (worker hasil deploy Actions — `/health` OK v10.00)
3. `https://tokopulsa.sanx.cloud/` (domain lama, bila diaktifkan kembali)
4. Kotak error + katalog offline bawaan APK.
- **APK ("seperti APK sungguhan")**: splash berlogo (logo + nama + subjudul + spinner), bar status/navigasi senada navy, tanpa glow overscroll/scrollbar, tombol Back mundur di web & tekan 2x untuk keluar, halaman kosong/challenge Cloudflare dideteksi dan ditangani otomatis.
- **Bot & web**: semua tombol/link "🌐 Web Toko" (`bot-buyer.js`, `bot-ppob.js`, `app.js`, `db-guard.js`, `worker-entry.js`) diarahkan ke `https://toko.pulsax.my.id`. `WEBHOOK_URL` di `wrangler.toml` TETAP `tokopulsa.riswanxproject.workers.dev` (endpoint webhook aktif — jangan diubah).

## 17. 🟩 FIX-IP-GONTA-GANTI — Relay IP Statis untuk H2H OkeConnect

Egress Cloudflare Workers bersifat **gonta-ganti** (104.23.225.116, 104.23.225.117,
bisa berganti kapan saja) sehingga whitelist IP di dashboard OkeConnect H2H selalu
ketolak (`IP tidak sesuai @<ip>`). Solusi permanen yang kini terpasang:

- **Relay IP statis** (`tools/static-ip-relay.js`): jalankan di satu VPS ber-IP statis;
  semua request H2H bot dikirim **terenkripsi AES-256-GCM** ke relay, relay yang
  menghubungi OkeConnect dari **1 IP tetap**. Anti-replay (timestamp+nonce),
  allowlist host (`okeconnect.com`), fallback otomatis ke langsung bila relay mati.
- **Pasang di VPS sekali jalan**: `bash install-relay.sh "kunci-dari-panel"` 
  (`tools/install-relay.sh`) — otomatis pasang Node, service systemd, buka port,
  tampilkan IP publik VPS + URL relay.
- **Atur dari bot, TANPA deploy ulang**: Panel Admin PPOB → **🔧 Relay IP Statis (H2H)**
  → 📥 Pasang / Ubah URL → ketik `http://IP_VPS:8788`. URL tersimpan di database
  bot (`bot_settings`) dan langsung aktif. Kunci relay (`OKEC_PROXY_KEY`) sudah
  terisi otomatis di `seting.json` — tampil di panel yang sama sebagai
  "Kunci (RELAY_KEY di VPS)".
- **Diagnostik panel admin**: tombol **🌐 Cek IP Server** (lihat IP yang saat ini
  dilihat OkeConnect + status relay/gonta-ganti) dan info IP pada **💼 Cek Saldo H2H**.
- **Deteksi respons penolakan IP** (`IP tidak sesuai @ip`) kini dikenali sebagai
  FAILED + pesan solusi (sebelumnya tak terparse dan bisa terbaca sebagai saldo!).

Panduan lengkap: **PANDUAN-IP-STATIS.txt**. Tanpa relay, bot tetap berjalan seperti
semula (request langsung, IP bisa berganti).

- **🟩 v4 (2026-12-03) — penyebab "error code: 1003" ditemukan & diperbaiki**:
  `fetch()` dari dalam Workers DITOLAK edge Cloudflare bila URL relay memakai
  **IP langsung** (`http://163.52.135.145:3025/...` → HTTP 403 `error code: 1003`,
  "Direct IP access not allowed") — padahal relay, port, kunci, dan whitelist
  semuanya benar (dibuktikan: URL yang sama sehat dari Node/VPS). Kini request
  ke relay ber-IP dikirim lewat **transport TCP `cloudflare:sockets`** (HTTP/1.1
  dibangun manual; tanpa FIN dini agar balasan relay yang menunggu OkeConnect
  tidak hilang), `fetch()` tetap jadi fallback. Endpoint diagnosa baru (buka di
  browser): `GET /okec-relay-check?secret=<WEBHOOK_SECRET>` — `ip.via` harus
  `relay`; tambah `&saldo=1` untuk menguji saldo H2H sebenarnya langsung.
