// ==========================================================
// 🎨 MODULE STYLE PPOB (v2.0) — TAMPILAN BOT KE-3
// ==========================================================
// Permintaan owner (REVISI):
//   1) SEMUA teks pesan bot PPOB TAMPIL TEBAL.
//   2) Semua tombol inline_keyboard BERWARNA seperti tombol berwarna
//      di bot referensi (foto ConfigBot): ungu / hijau / merah —
//      BUKAN dengan emoji (versi v1.0 pakai 🔹 = KELIRU, dibuang).
//
// Cara kerja (AMAN & SCOPE KETAT):
// - Patch dilakukan di PROTOTYPE class Telegram Telegraf sehingga menjangkau
//   SEMUA jalur kirim (ctx.reply, ctx.editMessageText, safeEditPpob, banner,
//   notif channel, struk, dsb.) — pola sama dengan modules/blockquote.js.
// - TAPI transformasi HANYA aktif bila token instance yang mengirim terdaftar
//   di global.__PPOB_STYLE_TOKENS (diisi installer dengan token bot PPOB).
//   Bot utama & bot buyer 100% tidak tersentuh.
//
// Detail transformasi:
// A. TEKS → tebal:
//    - parse_mode HTML  : tag <b>...</b> di dalam teks dibuang dulu (anti
//      nested), lalu SELURUH teks dibungkus satu <b>...</b>.
//    - teks polos (tanpa parse_mode): otomatis di-escape '&' lalu dibungkus
//      <b> + parse_mode 'HTML' — HANYA bila tidak ada karakter '<' mentah
//      (anti error "can't parse entities").
//    - Markdown/MarkdownV2: tidak disentuh.
// B. TOMBOL → BERWARNA ASLI + teks tebal:
//    - Warna TOMBOL kini dari FIELD RESMI Telegram `style`
//      (Bot API 9.4, 9 Feb 2026): "primary" (ungu/biru), "success" (hijau),
//      "danger" (merah) — persis tampilan tombol berwarna di foto owner.
//    - PBTN/DBTN/SBTN di modules/tombol.js SUDAH mengirim style itu;
//      modul ini TIDAK LAGI menghapusnya (v1.0 salah hapus) dan menormalisasi
//      tombol tanpa style -> "primary" supaya SEMUA tombol berwarna.
//    - Emoji asli label TETAP dipertahankan (foto juga memakai emoji kecil
//      di label); huruf/angka label diubah ke Unicode Mathematical Sans-Serif
//      Bold agar teks tombol terlihat TEBAL.
// C. Fallback: bila Telegram menolak hasil parse (can't parse entities),
//    pesan asli TANPA transformasi dikirim ulang — pesan tidak pernah gagal
//    hanya karena styling.
//
// Cara pasang (SEKALI di bot-ppob.js, setelah new Telegraf):
//    require('./modules/styleppob')(bot);
// ==========================================================

// ---- Daftar token bot yang kena styling (diisi installer) ----
if (!global.__PPOB_STYLE_TOKENS) global.__PPOB_STYLE_TOKENS = new Set();

// ---- Unicode bold: A-Z a-z 0-9 → Mathematical Sans-Serif Bold ----
const __BOLD_UPPER = 0x1d5d4; // 𝗔
const __BOLD_LOWER = 0x1d5ee; // 𝗮
const __BOLD_DIGIT = 0x1d7ec; // 𝟬
function __toUniBold(s) {
    let out = '';
    for (const ch of String(s)) {
        const c = ch.codePointAt(0);
        if (c >= 65 && c <= 90) out += String.fromCodePoint(__BOLD_UPPER + (c - 65));
        else if (c >= 97 && c <= 122) out += String.fromCodePoint(__BOLD_LOWER + (c - 97));
        else if (c >= 48 && c <= 57) out += String.fromCodePoint(__BOLD_DIGIT + (c - 48));
        else out += ch;
    }
    return out;
}

// 🟩 v2.0: __stripDecor DIHAPUS — emoji label TIDAK dibuang lagi dan TIDAK
//    ada emoji diambah. Warna tombol datang dari field resmi `style`.

// ---- Label tombol: emoji asli tetap + huruf/angka jadi Unicode Bold ----
function __ppobBtnLabel(raw) {
    return __toUniBold(String(raw === undefined || raw === null ? '' : raw));
}

// ---- Nilai style resmi Bot API 9.4 (warna tombol) ----
const __BTN_STYLES = ['primary', 'success', 'danger'];

// 🟩 v2.1 RAINBOW: urutan warna utk tombol "bebas" (primary/absen) —
//    di-cycle per POSISI (baris+kolom) supaya pola stabil tiap edit:
//    ungu → hijau → merah → ulang, membentuk diagonal warna-warni.
const __RAINBOW_SEQ = ['primary', 'success', 'danger'];

// ---- Restyle satu reply_markup (inline_keyboard) ----
// 🟩 v2.0: field `style` DIPERTAHANKAN (warna asli tombol Telegram).
// 🟩 v2.1 RAINBOW: tombol ber-style "primary" (atau tanpa style) TIDAK
//    lagi diseragamkan ungu — di-cycle mengikuti __RAINBOW_SEQ berdasar
//    posisi (baris+kolom) sehingga SEMUA layar bot PPOB terlihat
//    BERWARNA PELANGI (ungu/hijau/merah bercampur), bukan satu warna.
//    Style EKSPLISIT "success"/"danger" tetap dipertahankan (semantik:
//    tombol hapus/konfirmasi tetap merah/hijau). Style tidak valid
//    dianggap "primary" lalu ikut di-cycle (anti 400 BAD REQUEST).
function __styleKeyboard(replyMarkup) {
    if (!replyMarkup || typeof replyMarkup !== 'object') return replyMarkup;
    const kb = replyMarkup.inline_keyboard;
    if (!Array.isArray(kb)) return replyMarkup;
    let changed = false;
    const nk = kb.map((row, r) => {
        if (!Array.isArray(row)) return row;
        return row.map((btn, c) => {
            if (btn && typeof btn === 'object' && typeof btn.text === 'string') {
                const nt = __ppobBtnLabel(btn.text);
                let st = __BTN_STYLES.includes(btn.style) ? btn.style : 'primary';
                if (st === 'primary') {
                    st = __RAINBOW_SEQ[(r + c) % __RAINBOW_SEQ.length];
                }
                if (nt !== btn.text || st !== btn.style) {
                    changed = true;
                    return Object.assign({}, btn, { text: nt, style: st });
                }
            }
            return btn;
        });
    });
    if (!changed) return replyMarkup;
    return Object.assign({}, replyMarkup, { inline_keyboard: nk });
}

// ---- Restyle extra (reply_markup di dalamnya) ----
function __styleExtra(extra) {
    if (!extra || typeof extra !== 'object') return { extra, changed: false };
    if (extra.reply_markup) {
        const nk = __styleKeyboard(extra.reply_markup);
        if (nk !== extra.reply_markup) return { extra: Object.assign({}, extra, { reply_markup: nk }), changed: true };
        return { extra, changed: false };
    }
    if (Array.isArray(extra.inline_keyboard)) { // bentuk Markup langsung (jarang)
        const nk = __styleKeyboard(extra);
        if (nk !== extra) return { extra: nk, changed: true };
    }
    return { extra, changed: false };
}

// ---- Bungkus teks jadi tebal (seluruh pesan) ----
function __boldWrapText(text, extra) {
    if (typeof text !== 'string' || !text.trim()) return { text, extra, changed: false };
    const pm = extra && typeof extra === 'object' ? String(extra.parse_mode || '').toLowerCase() : '';
    if (pm === 'html') {
        // buang tag <b> lama (anti nested) lalu bungkus SELURUH teks sekali
        const inner = text.replace(/<\/?b\b[^>]*>/gi, '');
        const nt = '<b>' + inner + '</b>';
        return nt === text ? { text, extra, changed: false } : { text: nt, extra, changed: true };
    }
    if (!pm) {
        // teks polos → tebal via HTML; aman hanya bila tak ada '<' mentah
        if (text.indexOf('<') === -1) {
            const escaped = text.replace(/&/g, '&amp;');
            const ne = Object.assign({}, extra || {}, { parse_mode: 'HTML' });
            return { text: '<b>' + escaped + '</b>', extra: ne, changed: true };
        }
        return { text, extra, changed: false };
    }
    return { text, extra, changed: false }; // Markdown dll — biarkan
}

// ==========================================================
// INSTALLER
// ==========================================================
module.exports = function installPpobStyle(bot) {
    const token = String((bot && bot.token) || '').trim();
    if (!token) return bot;
    global.__PPOB_STYLE_TOKENS.add(token);

    const TelegramClass = (bot.telegram && bot.telegram.constructor) || null;
    const proto = TelegramClass && TelegramClass.prototype;
    if (!proto || typeof proto.sendMessage !== 'function') return bot;
    if (proto.__ppobStylePatched) return bot; // patch prototype cukup sekali
    proto.__ppobStylePatched = true;

    const isPpob = (self) => {
        try { return global.__PPOB_STYLE_TOKENS.has(String(self && self.token || '').trim()); }
        catch (e) { return false; }
    };
    // error parse Telegram → fallback kirim teks asli
    const isParseErr = (e) => /parse|entit|unsupported|unclosed|tag|bold/i.test(String((e && e.message) || (e && e.description) || e || ''));

    // Metode dgn TEKS langsung: sendMessage(chatId, text, extra)
    const patchText = (name, textIdx, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            let out = args.slice();
            try {
                if (isPpob(this) && typeof out[textIdx] === 'string') {
                    const bx = __boldWrapText(out[textIdx], out[extraIdx]);
                    const kx = __styleExtra(bx.extra);
                    if (bx.changed || kx.changed) { out[textIdx] = bx.text; out[extraIdx] = kx.extra; applied = true; }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); }
            catch (e) { if (applied && isParseErr(e)) return orig.apply(this, args); throw e; }
        };
    };

    // Metode dgn CAPTION di extra: sendPhoto(chatId, photo, extra{caption})
    const patchCaption = (name, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            let out = args.slice();
            try {
                if (isPpob(this)) {
                    const ex0 = out[extraIdx];
                    if (ex0 && typeof ex0.caption === 'string') {
                        const bx = __boldWrapText(ex0.caption, ex0);
                        const kx = __styleExtra(bx.extra);
                        if (bx.changed || kx.changed) { out[extraIdx] = Object.assign({}, kx.extra, { caption: bx.text }); applied = true; }
                    } else {
                        const kx = __styleExtra(ex0);
                        if (kx.changed) { out[extraIdx] = kx.extra; applied = true; }
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); }
            catch (e) { if (applied && isParseErr(e)) return orig.apply(this, args); throw e; }
        };
    };

    // editMessageMedia: caption ada DI DALAM objek media (inputMediaPhoto)
    const patchMediaObj = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            let out = args.slice();
            try {
                if (isPpob(this)) {
                    for (let i = 0; i < out.length; i++) {
                        const m = out[i];
                        if (m && typeof m === 'object' && !Array.isArray(m) && typeof m.caption === 'string') {
                            const bx = __boldWrapText(m.caption, m);
                            if (bx.changed) { out[i] = Object.assign({}, m, { caption: bx.text }); applied = true; }
                            break;
                        }
                    }
                    // reply_markup di extra terakhir (kalau ada)
                    for (let i = out.length - 1; i >= 1; i--) {
                        const ex = out[i];
                        if (ex && typeof ex === 'object' && !Array.isArray(ex) && ex.reply_markup) {
                            const kx = __styleExtra(ex);
                            if (kx.changed) { out[i] = kx.extra; applied = true; }
                            break;
                        }
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); }
            catch (e) { if (applied && isParseErr(e)) return orig.apply(this, args); throw e; }
        };
    };

    // sendMediaGroup: array media, tiap item bisa punya caption
    const patchMediaGroup = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            let out = args.slice();
            try {
                if (isPpob(this) && Array.isArray(out[1])) {
                    const extraIdx = 2;
                    let changed = false;
                    const nm = out[1].map((it) => {
                        if (it && typeof it.caption === 'string') {
                            const bx = __boldWrapText(it.caption, it);
                            if (bx.changed) { changed = true; return Object.assign({}, it, { caption: bx.text }); }
                        }
                        return it;
                    });
                    const kx = __styleExtra(out[extraIdx]);
                    if (changed) { out[1] = nm; applied = true; }
                    if (kx.changed) { out[extraIdx] = kx.extra; applied = true; }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); }
            catch (e) { if (applied && isParseErr(e)) return orig.apply(this, args); throw e; }
        };
    };

    // editMessageReplyMarkup: hanya tombol
    const patchKbOnly = (name, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let applied = false;
            let out = args.slice();
            try {
                if (isPpob(this)) {
                    const kx = __styleExtra(out[extraIdx]);
                    if (kx.changed) { out[extraIdx] = kx.extra; applied = true; }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); }
            catch (e) { if (applied && isParseErr(e)) return orig.apply(this, args); throw e; }
        };
    };

    // ---- Terapkan (signature Telegraf v4.16) ----
    patchText('sendMessage', 1, 2);
    patchText('editMessageText', 3, 4);
    patchText('editMessageCaption', 3, 4);
    patchCaption('sendPhoto', 2);
    patchCaption('sendDocument', 2);
    patchCaption('sendVideo', 2);
    patchCaption('sendAnimation', 2);
    patchCaption('sendAudio', 2);
    patchCaption('sendVoice', 2);
    patchCaption('copyMessage', 3);
    patchMediaGroup('sendMediaGroup');
    patchMediaObj('editMessageMedia');
    patchKbOnly('editMessageReplyMarkup', 3);
    patchKbOnly('stopMessageLiveLocation', 3);

    return bot;
};

// util ekspor (untuk unit test & pemakaian manual)
module.exports.__toUniBold = __toUniBold;
module.exports.__ppobBtnLabel = __ppobBtnLabel;
module.exports.__boldWrapText = __boldWrapText;
module.exports.__styleKeyboard = __styleKeyboard;
