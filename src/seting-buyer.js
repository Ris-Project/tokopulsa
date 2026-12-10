// ======================================================
// ⚙️ CONFIG KHUSUS "BOT BUYER" (Toko Gmail Only) — v2.7
// ------------------------------------------------------
// ⚠️ PENTING - WAJIB BACA:
// 1. BOT_TOKEN harus berbeda dengan token bot utama.
// 2. Buat bot baru di @BotFather, lalu masukkan tokennya.
// 3. Bot buyer otomatis berjalan bersama bot utama.
//    Jalankan: node app.js (atau pm2 start index.js)
// 4. Stok Gmail menggunakan database.db yang sama.
// 5. [APIQRIS] API pembayaran QRIS = APIQris (app.apiqris.com)
//    (pengganti Tokoshopp, Qiospay & Casaku). Isi APIQRIS_API_KEY di bawah,
//    atau atur/ganti/hapus langsung dari bot:
//      🔵 Set API QRIS : Panel Admin -> 🔵 Set API QRIS
//         (atau perintah /setapiqris — alias lama /settokoshopp tetap jalan)
//    Nilai yang di-set dari bot tersimpan di database (bot_settings)
//    dan MENIMPA nilai di file ini. Nilai di file ini dipakai bila
//    panel bot masih kosong (fallback). Topup saldo: menu 💎 Cek Saldo
//    -> 💎 Topup Saldo (QRIS APIQris, saldo masuk otomatis).
//    • APIQRIS_API_KEY     : kunci API live (AQ_LIVE_...)
//    • APIQRIS_PRIVATE_KEY : kunci privat utk verifikasi tanda tangan
//                            callback HMAC SHA-256 (whsec_...)
//    • APIQRIS_MERCHANT_CODE : kode merchant / identitas toko (id_merchant)
//    Dana pembayaran TIDAK ditampung APIQris — langsung masuk ke
//    QRIS merchant Anda (settlement sesuai bank/e-wallet penerbit).
// ======================================================

module.exports = {
    // 🔴 Token bot kedua dari @BotFather
    BOT_TOKEN: "9121312013:AAG3uVUHlJA1fNRAqruKb3w0Hcget3QdH4o",

    // 👑 ID admin bot buyer
    ADMIN_ID: "7545471466",

    // 👑 Username admin tanpa @
    ADMIN_USERNAME: "zenviora_id",

    // 🤖 Username bot buyer tanpa @
    BOT_USERNAME: "beligmail2bot",

    // 💰 Harga jual Gmail per akun (Rp)
    GMAIL_SELL_PRICE: 5000,

    // 🔵 [APIQRIS] API Key payment gateway APIQris (fallback —
    //    bisa juga di-set dari bot via panel 🔵 /setapiqris)
    APIQRIS_API_KEY: "AQ_LIVE_22da84972586f5822e4ee0a1abcf97904978b8f3ab73ec3a",

    // 🔐 [APIQRIS] Private key utk VERIFIKASI TANDA TANGAN callback
    //    (header X-APIQris-Signature: t=...,v1=... = HMAC-SHA256
    //    atas "t.rawBody" memakai kunci ini)
    APIQRIS_PRIVATE_KEY: "whsec_46b1e39e29eda8e170ae30fe28e8ed3493b75d32b392a314",

    // 🏪 [APIQRIS] Kode Merchant / identitas toko (id_merchant)
    APIQRIS_MERCHANT_CODE: "547693611370"
};
