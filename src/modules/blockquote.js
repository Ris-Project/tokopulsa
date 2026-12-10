// ==========================================================
// 🧱 [BLOCKQUOTE v1.2] AUTO-WRAP <blockquote> UNTUK SEMUA PESAN BOT
// ==========================================================
// v1.2: + patch editMessageMedia (caption ada DI DALAM objek inputMedia).
//        Jalur ini dipakai smartSend saat menu/pesan di-EDIT menjadi FOTO
//        (banner aktif) -> selama ini luput auto-wrap, penyebab pesan seperti
//        "Tugas Dikonfirmasi!" tampil TANPA blockquote ketika banner aktif,
//        padahal versi tanpa banner (editMessageText) otomatis kebungkus.
// Semua modules otomatis ikut format <blockquote> Telegram — tanpa perlu
// mengedit teks satu per satu di tiap modul.
//
// Cara pasang (SEKALI di setiap entry point, tepat setelah `new Telegraf`):
//    const bot = new Telegraf(BOT_TOKEN);
//    require('./modules/blockquote')(bot.telegram);   // 🧱 pasang di sini
//
// Cara kerja:
// - Patch dilakukan di PROTOTYPE class Telegram milik Telegraf, sehingga
//   MENJANGKAU SEMUA jalur kirim pesan:
//     · bot.telegram.sendMessage / sendPhoto / editMessageText / dll
//     · ctx.reply / ctx.sendMessage / ctx.replyWithPhoto / ctx.editMessageText
//       (Telegraf v4.16 membuat objek Telegram BARU per update — karena patch
//        ada di prototype, semua instance baru otomatis ikut terbungkus)
//     · bot-bot lain di proses yang sama (mis. botUser/botAdmin di otp.js)
// - Hanya pesan dengan parse_mode 'HTML' yang dibungkus <blockquote>
//   (teks polos tanpa parse_mode tidak disentuh, Markdown juga tidak)
// - Pesan yang sudah diawali <blockquote> tidak dibungkus ganda
// - Caption media ikut dibungkus: sendPhoto / sendDocument / sendVideo /
//   sendAnimation / sendAudio / sendVoice / copyMessage / sendMediaGroup
// - AMAN: jika Telegram menolak hasil parse (mis. caption lama), otomatis
//   dicoba ulang TANPA blockquote sehingga pesan tetap terkirim.
// ==========================================================
module.exports = function patchBlockquote(telegramLike) {
    if (!telegramLike) return telegramLike;
    // Terima instance (bot.telegram) ATAU class Telegram langsung.
    // Patch di PROTOTYPE agar semua instance (termasuk yang dibuat per-update
    // oleh Telegraf untuk ctx.reply) ikut terbungkus.
    const TelegramClass = (typeof telegramLike === 'function')
        ? telegramLike
        : telegramLike.constructor;
    const proto = TelegramClass && TelegramClass.prototype;
    if (!proto || typeof proto.sendMessage !== 'function') return telegramLike;
    if (proto.__bqPatched) return telegramLike;
    proto.__bqPatched = true;

    // Hanya bungkus bila parse_mode = HTML
    const isHtml = (extra) => !!extra && typeof extra === 'object' &&
        String(extra.parse_mode || '').toLowerCase() === 'html';

    const bqWrap = (str) => {
        if (typeof str !== 'string') return str;
        const t = str.trim();
        if (!t || t.startsWith('<blockquote')) return str; // jangan bungkus ganda
        return '<blockquote>' + str + '</blockquote>';
    };

    // Deteksi error parse Telegram -> trigger fallback tanpa blockquote
    const isParseErr = (e) => /parse|entit|unsupported|unclosed|tag/i.test(String((e && e.message) || (e && e.description) || e || ''));

    // Metode dengan teks langsung pada argumen ke-(textIdx) & extra di (extraIdx)
    const patchText = (name, textIdx, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            const out = args.slice();
            try {
                if (typeof args[textIdx] === 'string' && isHtml(args[extraIdx])) {
                    const nt = bqWrap(args[textIdx]);
                    if (nt !== args[textIdx]) { out[textIdx] = nt; applied = true; }
                }
            } catch (e) {}
            try {
                return await orig.apply(this, out);
            } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args); // fallback
                throw e;
            }
        };
    };

    // Metode media: caption berada di extra.caption (args[extraIdx])
    const patchCaption = (name, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            const out = args.slice();
            try {
                const extra = args[extraIdx];
                if (extra && typeof extra === 'object' && typeof extra.caption === 'string' && isHtml(extra)) {
                    const nc = bqWrap(extra.caption);
                    if (nc !== extra.caption) {
                        out[extraIdx] = Object.assign({}, extra, { caption: nc });
                        applied = true;
                    }
                }
            } catch (e) {}
            try {
                return await orig.apply(this, out);
            } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args); // fallback
                throw e;
            }
        };
    };

    // Media group: setiap item di array media punya .caption sendiri
    const patchMediaGroup = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            const out = args.slice();
            try {
                const media = args[1];
                const extra = args[2];
                if (Array.isArray(media) && isHtml(extra)) {
                    let changed = false;
                    const nm = media.map((it) => {
                        if (it && typeof it === 'object' && typeof it.caption === 'string') {
                            const nc = bqWrap(it.caption);
                            if (nc !== it.caption) { changed = true; return Object.assign({}, it, { caption: nc }); }
                        }
                        return it;
                    });
                    if (changed) { out[1] = nm; applied = true; }
                }
            } catch (e) {}
            try {
                return await orig.apply(this, out);
            } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args); // fallback
                throw e;
            }
        };
    };

    // ---- Terapkan patch (signature Telegraf v4.16) ----
    // sendMessage(chatId, text, extra)
    patchText('sendMessage', 1, 2);
    // editMessageText(chatId, messageId, inlineMessageId, text, extra)
    patchText('editMessageText', 3, 4);
    // editMessageCaption(chatId, messageId, inlineMessageId, caption, extra)
    patchText('editMessageCaption', 3, 4);
    // media + caption di extra
    patchCaption('sendPhoto', 2);
    patchCaption('sendDocument', 2);
    patchCaption('sendVideo', 2);
    patchCaption('sendAnimation', 2);
    patchCaption('sendAudio', 2);
    patchCaption('sendVoice', 2);
    // copyMessage(chatId, fromChatId, messageId, extra)
    patchCaption('copyMessage', 3);
    // sendMediaGroup(chatId, media[], extra)
    patchMediaGroup('sendMediaGroup');

    // editMessageMedia(chatId, messageId, inlineMessageId, media, extra)
    // Beda dengan metode lain: caption + parse_mode ada DI DALAM objek media
    // (inputMediaPhoto dsb), bukan di extra. Jadi cari argumen objek yang
    // punya .caption string, lalu bungkus bila parse_mode-nya HTML.
    const patchMediaObj = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            const out = args.slice();
            try {
                for (let i = 0; i < out.length; i++) {
                    const m = out[i];
                    if (m && typeof m === 'object' && !Array.isArray(m) &&
                        typeof m.caption === 'string' && isHtml(m)) {
                        const nc = bqWrap(m.caption);
                        if (nc !== m.caption) {
                            out[i] = Object.assign({}, m, { caption: nc });
                            applied = true;
                        }
                        break;
                    }
                }
            } catch (e) {}
            try {
                return await orig.apply(this, out);
            } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args); // fallback
                throw e;
            }
        };
    };
    patchMediaObj('editMessageMedia');

    return telegramLike;
};
