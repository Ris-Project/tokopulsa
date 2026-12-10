// ======================================================
// ⚙️ CONFIG KHUSUS "BOT PPOB" (Token ke-3) — v1.0
// ------------------------------------------------------
// 🟩 MERGE-3BOT: Hasil gabungan BOT-DIGITAL BUYER (modul PPOB OkeConnect H2H)
//   + bot-gmail-buyer (bot utama Gmail + bot buyer Toko Gmail).
//   Bot PPOB ini adalah BOT KE-3 dengan TOKEN SENDIRI — berjalan otomatis
//   bersama bot utama & bot buyer dalam 1 proses / 1 deploy Workers.
//
// ⚠️ PENTING - WAJIB BACA:
// 1. BOT_TOKEN di bawah harus bot KE-TIGA (baru) dari @BotFather —
//    WAJIB BEDA dengan token di seting.json & seting-buyer.js
//    (anti error 409 Conflict).
// 2. Bot utama Gmail   -> token di src/seting.json
//    Bot buyer         -> token di src/seting-buyer.js
//    Bot PPOB (ini)    -> token di src/seting-ppob.js
// 3. Kalau BOT_TOKEN masih PLACEHOLDER, bot PPOB TIDAK dinyalakan
//    (bot utama & buyer tetap jalan normal) — isi token lalu redeploy.
// 4. Transaksi PPOB (pulsa/kuota/PLN/game) memakai akun OkeConnect H2H
//    yang diambil dari seting.json (OKEC_MEMBER_ID / OKEC_PIN /
//    OKEC_PASSWORD / OKEC_H2H_URL) — nilai di bawah HANYA fallback bila
//    seting.json kosong.
// 5. [TOPUP SALDO PPOB] Gateway QRIS otomatis:
//    • CASAKU_LICENSE_KEY + CASAKU_QRIS_ID diisi  -> pakai Casaku QRIS
//      (perilaku sama seperti BOT-DIGITAL BUYER asli).
//    • Kosong / placeholder -> OTOMATIS fallback ke API QRIS (APIQris,
//      app.apiqris.com) memakai APIQRIS_API_KEY di bawah. Nilai bawaan
//      sudah terisi sama dengan kredensial bot buyer, jadi topup PPOB
//      langsung jalan tanpa mengisi apa-apa.
// 6. 🟩 v9.58 (REQ-OWNER): URL tombol "🛒 Belanja di Web" di notip channel
//    kini DIPINDAH ke file ini (URL_WEB_TOKO) — tidak lagi diset dari
//    seting.json. Alasan: seting.json di Workers dipulihkan dari snapshot
//    bundle (shims/bundled-files.js) tiap boot, jadi edit seting.json
//    sering "tidak naik" kalau bundle belum regen. Urutan prioritas baru
//    (lihat webkuota.js WEB_TOKO_URL):
//      seting-ppob.js URL_WEB_TOKO → seting.json URL_WEB_TOKO (fallback
//      lama) → env WEBHOOK_URL → link channel @TokoPulsaa.
//    Kosong / placeholder "MASUKAN_" → diabaikan, lanjut prioritas berikut.
// ======================================================

module.exports = {
    // 🔴 Token bot KETIGA dari @BotFather (buat bot baru!)
    BOT_TOKEN: "9051446083:AAGcyrBTDnliQ4z6KX4AbY6rr82BS4kAF-k",

    // 👑 ID admin bot PPOB (kosong = ikut USER_ID di seting.json)
    ADMIN_ID: "7545471466",

    // 🤖 Username bot PPOB tanpa @ (untuk link referral & tampilan menu)
    BOT_USERNAME: "OrderDattabot",

    // 🛒 [URL WEB TOKO] — URL tombol "🛒 Belanja di Web" pada notip channel
    //    (v9.58: pindahan dari seting.json). Ganti link di SINI saja.
    URL_WEB_TOKO: "https://tokopulsa.riswanxproject.workers.dev/",

    // ⚡ [OKECONNECT H2H] fallback bila seting.json kosong
    OKEC_MEMBER_ID: "OK831307",
    OKEC_PIN: "8080",
    OKEC_PASSWORD: "Erisriswandi123",
    OKEC_H2H_URL: "https://h2h.okeconnect.com/trx",

    // 💳 [CASAKU QRIS] OPSIONAL — isi bila mau pakai Casaku seperti versi
    //    BOT-DIGITAL BUYER asli. Kalau kosong -> otomatis pakai APIQris.
    CASAKU_LICENSE_KEY: "",
    CASAKU_QRIS_ID: "",

    // 🔵 [APIQRIS] Kredensial fallback topup PPOB (sudah terisi dari ZIP bot
    //    gmail-buyer; bisa diganti/diisi kredensial merchant Anda sendiri)
    APIQRIS_API_KEY: "AQ_LIVE_22da84972586f5822e4ee0a1abcf97904978b8f3ab73ec3a",
    APIQRIS_PRIVATE_KEY: "whsec_46b1e39e29eda8e170ae30fe28e8ed3493b75d32b392a314",
    APIQRIS_MERCHANT_CODE: "547693611370"
};
