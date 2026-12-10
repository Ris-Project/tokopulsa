// ==========================================================
// 🌈 MODULE RAINBOW (v1.0) — SEMUA TOMBOL BOT BERWARNA PELANGI
// ==========================================================
// REQ-OWNER (2026-12-07): "semua tombol bot berwarna pelangi tapi
// bukan emoji".
//
// FAKTA API (Bot API 9.4, 9 Feb 2026 — tergolong hingga 10.5):
// - Warna tombol lewat field RESMI `style` pada InlineKeyboardButton
//   & KeyboardButton. Nilai yang ADA hanya 3:
//       "primary" (biru tua) | "success" (hijau) | "danger" (merah)
// - TIDAK ada warna custom/hex, dan ikon custom emoji (pelangi
//   buatan) DITOLAK karena permintaan owner: BUKAN emoji.
// - Maka "pelangi" = 3 warna resmi itu di-CYCLE per posisi tombol
//   (baris+kolom) membentuk diagonal warna-warni: setiap keyboard
//   menampilkan campuran biru/hijau/merah, pola STABIL tiap edit
//   (tidak berubah-ubah tiap klik).
//
// Cara kerja (AMAN & MENJANGKAU SEMUA TOMBOL):
// - Patch di PROTOTYPE class Telegram Telegraf — pola sama dengan
//   modules/blockquote.js & modules/styleppob.js — sehingga MENJANGKAU
//   SEMUA jalur kirim dari SEMUA modul (app.js, bot-buyer.js, bot-ppob.js,
//   tombol.js B/PBTN/DBTN/SBTN, keyboard literal di app.js, dll):
//     · bot.telegram.sendMessage / sendPhoto / editMessageText / dll
//     · ctx.reply / ctx.editMessageText / ctx.replyWithPhoto / dsb.
//       (Telegraf v4.16 membuat objek Telegram BARU per update — karena
//        patch ada di prototype, semua instance baru ikut terbungkus)
// - Inline keyboard  : reply_markup.inline_keyboard — SEMUA tombol.
// - Reply keyboard   : reply_markup.keyboard (tombol PPOB rkMarkup/RK)
//   — juga di-cycle, jadi tombol keyboard bawah layar ikut pelangi.
// - style lama APAPUN (primary/success/danger dari pabrik tombol)
//   DITIMPA pola pelangi — permintaan "semua tombol" berarti semua.
// - IDEMPOTENT: style dihitung murni dari posisi (baris+kolom), jadi
//   patch berlapis (rainbow -> styleppob -> edit ulang) hasilnya SAMA.
// - Tidak mengubah teks/label/callback_data — 100% aman utk semua fitur
//   (data callback tidak disentuh, tombol url/pay ikut diberi style).
// - Fallback try/catch di tiap langkah: bentuk markup aneh apa pun
//   tidak pernah menggagalkan pengiriman pesan.
//
// Cara pasang (SEKALI di setiap entry point, SETELAH patch blockquote/
// styleppob/tema supaya patch ini paling LUAR = jalan PERTAMA dan
// warna akhir selalu pola pelangi):
//    require('./modules/rainbow')(bot.telegram);
// ==========================================================

// ---- Nilai style resmi Bot API 9.4 (satu-satunya warna tombol yang ada) ----
const __RAINBOW_SEQ = ['primary', 'success', 'danger']; // biru → hijau → merah

function __rainbowStyle(r, c) {
    return __RAINBOW_SEQ[(r + c) % __RAINBOW_SEQ.length];
}

// ---- Rainbow-kan satu reply_markup (inline + reply keyboard) ----
// Mutasi IN-PLACE (idempotent, tanpa alokasi) — style dihitung dari posisi.
function __rainbowKeyboard(replyMarkup) {
    if (!replyMarkup || typeof replyMarkup !== 'object') return replyMarkup;
    // 1) inline keyboard (menu semua modul)
    const kb = replyMarkup.inline_keyboard;
    if (Array.isArray(kb)) {
        for (let r = 0; r < kb.length; r++) {
            const row = kb[r];
            if (!Array.isArray(row)) continue;
            for (let c = 0; c < row.length; c++) {
                const btn = row[c];
                if (btn && typeof btn === 'object') btn.style = __rainbowStyle(r, c);
            }
        }
    }
    // 2) reply keyboard (tombol PPOB di bawah layar — rkMarkup/RK)
    const rk = replyMarkup.keyboard;
    if (Array.isArray(rk)) {
        for (let r = 0; r < rk.length; r++) {
            const row = rk[r];
            if (!Array.isArray(row)) continue;
            for (let c = 0; c < row.length; c++) {
                const btn = row[c];
                if (btn && typeof btn === 'object') btn.style = __rainbowStyle(r, c);
            }
        }
    }
    return replyMarkup;
}

// ---- Rainbow-kan satu argumen "extra" (reply_markup di dalamnya) ----
// Sekaligus menangani bentuk jarang: argumen LANGSUNG berupa markup
// (editMessageReplyMarkup / stopMessageLiveLocation) atau extra yang
// isinya inline_keyboard tanpa pembungkus reply_markup.
function __rainbowExtra(extra) {
    if (!extra || typeof extra !== 'object') return extra;
    if (extra.reply_markup) {
        __rainbowKeyboard(extra.reply_markup);
        return extra;
    }
    if (Array.isArray(extra.inline_keyboard) || Array.isArray(extra.keyboard)) {
        __rainbowKeyboard(extra);
    }
    return extra;
}

// ==========================================================
// INSTALLER
// ==========================================================
module.exports = function installRainbow(telegramLike) {
    if (!telegramLike) return telegramLike;
    // Terima instance (bot.telegram) ATAU class Telegram langsung.
    // Patch di PROTOTYPE agar semua instance (termasuk yang dibuat per-update
    // oleh Telegraf untuk ctx.reply) ikut terbungkus.
    const TelegramClass = (typeof telegramLike === 'function')
        ? telegramLike
        : telegramLike.constructor;
    const proto = TelegramClass && TelegramClass.prototype;
    if (!proto || typeof proto.sendMessage !== 'function') return telegramLike;
    if (proto.__rainbowPatched) return telegramLike; // patch prototype cukup sekali
    proto.__rainbowPatched = true;

    // Metode dengan reply_markup di dalam extra (signature Telegraf v4.16):
    //   sendMessage(chatId, text, extra)                    → extra di 2
    //   editMessageText(chatId, msgId, inlineId, text, ex)  → extra di 4
    //   editMessageCaption(chatId, msgId, inlineId, cap, ex)→ extra di 4
    //   sendPhoto/sendDocument/sendVideo/sendAnimation/
    //     sendAudio/sendVoice(chatId, media, extra)         → extra di 2
    //   copyMessage(chatId, fromChatId, msgId, extra)       → extra di 3
    //   sendMediaGroup(chatId, media[], extra)              → extra di 2
    //   sendPoll(chatId, q, options, extra)                 → extra di 3
    //   sendInvoice(chatId, invoice, extra)                 → extra di 2
    //   stopMessageLiveLocation(chatId, msgId, inlineId, ex)→ extra di 3
    //   editMessageReplyMarkup(chatId, msgId, inlineId, kb) → markup di 3
    const patchMarkup = (name, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            try { __rainbowExtra(args[extraIdx]); } catch (eRb) {}
            return await orig.apply(this, args);
        };
    };

    patchMarkup('sendMessage', 2);
    patchMarkup('editMessageText', 4);
    patchMarkup('editMessageCaption', 4);
    patchMarkup('sendPhoto', 2);
    patchMarkup('sendDocument', 2);
    patchMarkup('sendVideo', 2);
    patchMarkup('sendAnimation', 2);
    patchMarkup('sendAudio', 2);
    patchMarkup('sendVoice', 2);
    patchMarkup('copyMessage', 3);
    patchMarkup('sendMediaGroup', 2);
    patchMarkup('sendPoll', 3);
    patchMarkup('sendInvoice', 2);
    patchMarkup('stopMessageLiveLocation', 3);
    patchMarkup('editMessageReplyMarkup', 3);

    // editMessageMedia(chatId, msgId, inlineId, media, extra): reply_markup
    // ada di extra TERAKHIR (bukan di media). Scan mundur cari objek ekstra.
    const origEmm = proto.editMessageMedia;
    if (typeof origEmm === 'function') {
        proto.editMessageMedia = async function (...args) {
            try {
                for (let i = args.length - 1; i >= 1; i--) {
                    const a = args[i];
                    if (a && typeof a === 'object' && !Array.isArray(a) &&
                        (a.reply_markup || Array.isArray(a.inline_keyboard))) {
                        __rainbowExtra(a);
                        break;
                    }
                }
            } catch (eRb) {}
            return await origEmm.apply(this, args);
        };
    }

    return telegramLike;
};

// util ekspor (unit test + jalur kirim RAW di luar Telegraf, mis. webkuota.js)
module.exports.__rainbowKeyboard = __rainbowKeyboard;
module.exports.__rainbowExtra = __rainbowExtra;
module.exports.__rainbowStyle = __rainbowStyle;
module.exports.__RAINBOW_SEQ = __RAINBOW_SEQ;
