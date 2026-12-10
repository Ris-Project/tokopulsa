// ==========================================================
// 🎨 [TEMA MENU v1] SISTEM 5 TEMA TAMPILAN MENU — modules/menutema.js
// ==========================================================
// Menambahkan 5 TEMA TAMPILAN untuk SEMUA menu bot (HUB, VPN, PPOB,
// Gmail, OTP, VPS, panel admin, notif) TANPA mengedit teks satu per
// satu di tiap modul — pola sama dengan modules/blockquote.js:
// patch di PROTOTYPE class Telegram milik Telegraf, sehingga
// MENJANGKAU SEMUA jalur kirim pesan:
//   · bot.telegram.sendMessage / editMessageText / sendPhoto / dll
//   · ctx.reply / ctx.editMessageText / ctx.replyWithPhoto
//   · bot lain di proses yang sama (bot-buyer.js, botUser/botAdmin)
//
// 5 TEMA:
//   1. klasik     -> Klasik (bawaan)  : ━━━ + bullet ├ └ (tampilan lama)
//   2. elegan     -> Elegan ✦         : sudut halus ╭━╮ + bullet ◆ ◇
//   3. minimalis  -> Minimalis        : garis tipis ─── + bullet •
//   4. rainbow    -> Rainbow Box      : kotak autoscript ╔═╗ + bullet ➤
//   5. vip        -> VIP Mewah ⚜️     : garis ⚜️ + bullet 🔸 🔹
//
// CARA KERJA:
//   - Setiap pesan HTML yang keluar DIPERIKSA: baris yang isinya hanya
//     karakter garis (separator) DIGANTI dgn separator gaya tema aktif
//     (baris pertama = ATAS, terakhir = BAWAH, sisanya = TENGAH), dan
//     bullet ├ / └ / │ diganti bullet gaya tema. Isi teks tidak disentuh.
//   - Tema aktif TERSIMPAN PERMANEN di ./tema-menu.json (pola sama
//     dengan fitur-status.json) — tetap berlaku walau bot/VPS restart.
//   - Berlaku REALTIME tanpa restart (cache RAM).
//
// PANEL ADMIN:
//   - Tombol "🎨 Tema Menu" di 🛠️ ADMIN BOT UTAMA (menu utama HUB)
//   - Perintah /tema (khusus admin) di chat
//   - Panel menampilkan daftar 5 tema + PREVIEW tampilan tiap tema
//     sebelum diterapkan (klik nama tema -> preview -> tombol "✅ Pakai").
//
// CARA PASANG (app.js, tepat SETELAH require('./modules/blockquote')):
//    const __TEMA_MOD = require('./modules/menutema');
//    __TEMA_MOD.install(bot.telegram, __dirname);   // 🎨 patch + muat tema
// lalu (sebelum modul vpn/ppob/gmail/otp di-require):
//    __TEMA_MOD.registerAdminPanel({ bot, adminIds });
//
// BYPASS PER-PESAN: kirim extra dgn properti __no_tema = true
//   (otomatis dibersihkan sebelum payload dikirim ke Telegram).
// ==========================================================

const fs = require('fs');
const path = require('path');

// ==========================================================
// STATE MODULE
// ==========================================================
const __STATE = {
    installed: false,
    panelReady: false,
    rootDir: process.cwd(),
    aktif: 'klasik', // id tema aktif (cache RAM)
};

// Nama file penyimpanan tema (di folder bot, pola fitur-status.json)
function __temaFile() { return path.join(__STATE.rootDir, 'tema-menu.json'); }

// ==========================================================
// 🎨 DEFINISI 5 TEMA
// sep  : { top, mid, bot } — pengganti baris separator (atas/tengah/bawah)
// bullet : pengganti "├ "   end : pengganti "└ "   bar : pengganti "│ "
// ==========================================================
const SEP31 = '✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨'; // disamakan dgn SEP bot utama (✨ + 28 ━ + ✨) — seragam kedua bot
const TEMAS = {
    klasik: {
        id: 'klasik', nama: 'Klasik (Bawaan)', emoji: '⬜',
        deskripsi: 'Tampilan asli bot — garis ━ + bullet ├ └',
        sep: { top: SEP31, mid: SEP31, bot: SEP31 },
        bullet: '├', end: '└', bar: '│',
    },
    elegan: {
        id: 'elegan', nama: 'Elegan ✦', emoji: '🟦',
        deskripsi: 'Sudut halus ╭━╮ + bullet ◆ ◇ — rapi & berkelas',
        sep: { top: '╭━━━━━━━━━━━━━━━━━━━━━━━━━╮', mid: '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄', bot: '╰━━━━━━━━━━━━━━━━━━━━━━━━━╯' },
        bullet: '◆', end: '◇', bar: '┆',
    },
    minimalis: {
        id: 'minimalis', nama: 'Minimalis', emoji: '⬛',
        deskripsi: 'Garis tipis ─── + bullet • — bersih tanpa dekorasi',
        sep: { top: '─────────────────────────', mid: '─────────────────────────', bot: '─────────────────────────' },
        bullet: '•', end: '•', bar: '┆',
    },
    rainbow: {
        id: 'rainbow', nama: 'Rainbow Box', emoji: '🟩',
        deskripsi: 'Kotak gaya autoscript ╔═╗ + bullet ➤ — sama dgn menu VPS',
        sep: { top: '╔═════════════════════════╗', mid: '╠═════════════════════════╣', bot: '╚═════════════════════════╝' },
        bullet: '➤', end: '➤', bar: '║',
    },
    vip: {
        id: 'vip', nama: 'VIP Mewah ⚜️', emoji: '🟨',
        deskripsi: 'Garis ⚜️ + bullet 🔸 🔹 — kesan premium eksklusif',
        sep: { top: '⚜️━━━━━━━━━━━━━━━━━━━━━━⚜️', mid: '┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅┅', bot: '⚜️━━━━━━━━━━━━━━━━━━━━━━⚜️' },
        bullet: '🔸', end: '🔹', bar: '┊',
    },
};
const TEMA_URUTAN = ['klasik', 'elegan', 'minimalis', 'rainbow', 'vip'];

// ==========================================================
// 💾 LOAD / SAVE TEMA TERSIMPAN (tema-menu.json)
// ==========================================================
function __loadTema() {
    try {
        const f = __temaFile();
        if (fs.existsSync(f)) {
            const j = JSON.parse(fs.readFileSync(f, 'utf8'));
            const id = j && (j.tema || j.id);
            if (id && TEMAS[id]) __STATE.aktif = id;
        }
    } catch (e) {
        console.warn('⚠️ [TEMA] Gagal membaca tema-menu.json: ' + ((e && e.message) || e));
    }
    return __STATE.aktif;
}

function __saveTema(id) {
    try {
        fs.writeFileSync(__temaFile(), JSON.stringify({ tema: id, updated: new Date().toISOString() }, null, 2));
    } catch (e) {
        console.warn('⚠️ [TEMA] Gagal menyimpan tema-menu.json: ' + ((e && e.message) || e));
    }
}

// ==========================================================
// 🎨 MESIN TEMA — transformasi teks menu (HTML) sesuai tema aktif
//   - Baris separator (isi hanya karakter garis, >=3) diganti sesuai
//     posisinya: pertama=TOP, terakhir=BOT, sisanya=MID.
//   - Juga menangkap varian: "✨━━━✨" dan "<b>✨━━━✨</b>" (bot-buyer).
//   - Bullet "├ " -> bullet tema, "└ " -> end tema, "│ " -> bar tema.
//   - Isi teks lain 100% TIDAK disentuh. Error apapun -> teks asli.
// ==========================================================
const __RE_SEP_MURNI = /^[\s\u2500\u2501\u2504\u2505\u2550\u2014\uFF3F]{3,}$/;
function __isSepLine(line) {
    const tr = String(line).trim();
    if (!tr) return false;
    if (__RE_SEP_MURNI.test(tr)) return true;
    // varian ber-tag/ber-emoji: <b>✨━━━✨</b> / ✨━━━✨
    const bare = tr.replace(/<\/?b>/gi, '').replace(/<\/?i>/gi, '').replace(/✨/g, '').trim();
    if (bare && /^[\u2500\u2501\u2504\u2505\u2550\u2014\uFF3F]{3,}$/.test(bare)) return true;
    return false;
}

function terapkan(text, themeId) {
    try {
        const tema = TEMAS[themeId || __STATE.aktif] || TEMAS.klasik;
        if (tema.id === 'klasik') return text; // bawaan = tanpa perubahan
        if (typeof text !== 'string' || !text) return text;
        if (text.indexOf('━') < 0 && text.indexOf('─') < 0 && text.indexOf('═') < 0 &&
            text.indexOf('—') < 0 && text.indexOf('├') < 0 && text.indexOf('└') < 0 &&
            text.indexOf('✨') < 0) return text; // bukan menu/ber-separator -> lewati

        const lines = text.split('\n');
        let first = -1, last = -1;
        for (let i = 0; i < lines.length; i++) {
            if (__isSepLine(lines[i])) { if (first < 0) first = i; last = i; }
        }
        if (first < 0 && text.indexOf('├') < 0 && text.indexOf('└') < 0) return text;

        const out = lines.map((line, i) => {
            if (__isSepLine(line)) {
                const indent = (String(line).match(/^\s*/) || [''])[0];
                const which = (i === first) ? 'top' : (i === last ? 'bot' : 'mid');
                return indent + tema.sep[which];
            }
            return String(line)
                .replace(/^(\s*)├ ?/, '$1' + tema.bullet + ' ')
                .replace(/^(\s*)└ ?/, '$1' + tema.end + ' ')
                .replace(/^(\s*)│ ?/, '$1' + tema.bar + ' ');
        });
        return out.join('\n');
    } catch (e) {
        return text; // aman: gagal transform = kirim teks asli
    }
}

// ==========================================================
// 🧩 PATCH PROTOTYPE TELEGRAM (pola blockquote.js, dgn flag __no_tema)
// ==========================================================
function install(telegramLike, rootDir) {
    if (rootDir) __STATE.rootDir = rootDir;
    __loadTema();

    if (!telegramLike) return false;
    const TelegramClass = (typeof telegramLike === 'function') ? telegramLike : telegramLike.constructor;
    const proto = TelegramClass && TelegramClass.prototype;
    if (!proto || typeof proto.sendMessage !== 'function') return false;
    if (proto.__temaPatched) return true;
    proto.__temaPatched = true;

    const isHtml = (extra) => !!extra && typeof extra === 'object' &&
        String(extra.parse_mode || '').toLowerCase() === 'html';

    // Hanya ulangi dgn teks ASLI bila Telegram menolak hasil parse
    // (pola sama dgn blockquote.js — error lain tetap dilempar)
    const isParseErr = (e) => /parse|entit|unsupported|unclosed|tag/i.test(String((e && e.message) || (e && e.description) || e || ''));

    // extra dgn __no_tema=true -> bersihkan flag & LEWATI transformasi
    const checkSkip = (extra) => {
        if (extra && typeof extra === 'object' && extra.__no_tema === true) {
            const c = Object.assign({}, extra); delete c.__no_tema;
            return { extra: c, skip: true };
        }
        return { extra, skip: false };
    };

    // Metode dgn teks langsung: (…, text, extra)
    const patchText = (name, textIdx, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let out = args.slice();
            let applied = false;
            try {
                const extra = args[extraIdx];
                if (typeof args[textIdx] === 'string' && isHtml(extra)) {
                    const sk = checkSkip(extra);
                    if (sk.skip) {
                        out[extraIdx] = sk.extra; // buang flag, tanpa transform
                    } else {
                        const nt = terapkan(args[textIdx]);
                        if (nt !== args[textIdx]) { out[textIdx] = nt; applied = true; }
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args); // fallback teks asli
                throw e;
            }
        };
    };

    // Metode media: caption di extra
    const patchCaption = (name, extraIdx) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let out = args.slice();
            let applied = false;
            try {
                const extra = args[extraIdx];
                if (extra && typeof extra === 'object' && typeof extra.caption === 'string' && isHtml(extra)) {
                    const sk = checkSkip(extra);
                    if (sk.skip) {
                        out[extraIdx] = sk.extra;
                    } else {
                        const nc = terapkan(extra.caption);
                        if (nc !== extra.caption) { out[extraIdx] = Object.assign({}, extra, { caption: nc }); applied = true; }
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args);
                throw e;
            }
        };
    };

    // Media group: caption per item di array media
    const patchMediaGroup = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let out = args.slice();
            let applied = false;
            try {
                const media = args[1];
                const extra = args[2];
                if (Array.isArray(media) && isHtml(extra)) {
                    const sk = checkSkip(extra);
                    if (sk.skip) {
                        out[2] = sk.extra;
                    } else {
                        let changed = false;
                        const nm = media.map((it) => {
                            if (it && typeof it === 'object' && typeof it.caption === 'string') {
                                const nc = terapkan(it.caption);
                                if (nc !== it.caption) { changed = true; return Object.assign({}, it, { caption: nc }); }
                            }
                            return it;
                        });
                        if (changed) { out[1] = nm; applied = true; }
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args);
                throw e;
            }
        };
    };

    // editMessageMedia: caption DI DALAM objek inputMedia
    const patchMediaObj = (name) => {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = async function (...args) {
            let out = args.slice();
            let applied = false;
            try {
                for (let i = 0; i < out.length; i++) {
                    const m = out[i];
                    if (m && typeof m === 'object' && !Array.isArray(m) && typeof m.caption === 'string' && isHtml(m)) {
                        const sk = checkSkip(m);
                        if (sk.skip) { out[i] = sk.extra; }
                        else {
                            const nc = terapkan(m.caption);
                            if (nc !== m.caption) { out[i] = Object.assign({}, m, { caption: nc }); applied = true; }
                        }
                        break;
                    }
                }
            } catch (e) {}
            try { return await orig.apply(this, out); } catch (e) {
                if (applied && isParseErr(e)) return orig.apply(this, args);
                throw e;
            }
        };
    };

    // ---- Terapkan patch (signature Telegraf v4.16, sama dgn blockquote.js) ----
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

    __STATE.installed = true;
    try { console.log('🎨 [TEMA MENU] Sistem 5 tema tampilan menu aktif — tema tersimpan: ' + TEMAS[__STATE.aktif].nama); } catch (e) {}
    return true;
}

// ==========================================================
// 🖥️ PANEL ADMIN "🎨 TEMA MENU" (khusus admin)
//   menutema          -> buka panel daftar tema
//   menutema_prv_<id> -> PREVIEW tampilan tema (belum disimpan)
//   menutema_use_<id> -> terapkan & simpan permanen
//   /tema             -> perintah chat utk buka panel
// ==========================================================
const CONTOH_MENU = `✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨
⚡<b>BOT OTOMATIS 24 JAM</b> ⚡
✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨
🛒 Contoh tampilan <b>TEMA MENU</b>
🚀 Semua menu bot ikut gaya tema ✨
✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨
🕐 <b>WAKTU REAL-TIME (WIB)</b>
📅 Kamis, 12 November 2026
⏰ Pukul : 09.00 WIB
🌍 Timezone : Asia/Jakarta 🌐
✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨
├ 🚀 Layanan VPN
├ ⚡ Menu PPOB
├ 📩 Menu Gmail
├ 📱 Menu OTP
└ 🏠 Menu Utama
✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨
💡 <i>Menu asli bot akan tampil
dengan gaya tema yang dipilih.</i>
✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨`;

function registerAdminPanel(opts) {
    if (__STATE.panelReady) return;
    const bot = opts && opts.bot;
    const adminIds = (opts && opts.adminIds) || [];
    const LINE_SHORT = (opts && opts.LINE_SHORT) || SEP31;
    if (!bot || typeof bot.action !== 'function') return;
    const isAdm = (ctx) => Array.isArray(adminIds) && adminIds.map(String).includes(String(ctx.from && ctx.from.id));

    // ---- Teks & keyboard PANEL daftar tema ----
    const panelText = () => {
        const t = TEMAS[__STATE.aktif] || TEMAS.klasik;
        // [v9.19 VERSI-DI-SEMUA-MENU] versi bot tampil juga di panel tema
        let __ver = 'v9.19';
        try { if (typeof global.getBotVersion === 'function') __ver = String(global.getBotVersion()).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); } catch (eV) {}
        return ` ${LINE_SHORT}
🎨 <b>PANEL TEMA MENU</b> 🖌️
 ${LINE_SHORT}
🤖 Versi Bot saat ini: <code>${__ver}</code>
🖌️ Pilih gaya tampilan menu bot.
📌 Tema berlaku untuk <b>SEMUA menu</b>
    (HUB, VPN, PPOB, Gmail, OTP, VPS
    & panel admin).
💾 Tersimpan <b>permanen</b> — tetap
    aktif walau bot di-restart.
 ${LINE_SHORT}
✅ Tema aktif: <b>${t.emoji} ${t.nama}</b>
 ${LINE_SHORT}
👆 <i>Klik nama tema untuk melihat
PREVIEW-nya dulu sebelum dipakai.</i>
 ${LINE_SHORT}`;
    };
    const panelKb = () => {
        const kb = { inline_keyboard: [] };
        for (const id of TEMA_URUTAN) {
            const t = TEMAS[id];
            const mark = (id === __STATE.aktif) ? '✅' : '▫️';
            kb.inline_keyboard.push([{ text: `${mark} ${t.emoji} ${t.nama}`, callback_data: 'menutema_prv_' + id, style: 'primary' }]);
        }
        kb.inline_keyboard.push([{ text: '⬅️ Admin Bot Utama', callback_data: 'botutama_menu', style: 'danger' }]);
        return kb;
    };

    const showPanel = async (ctx) => {
        const { safeReply } = require('./tombol');
        // Panel dibiarkan kena tema aktif (tampilan ikut gaya tema)
        return safeReply(ctx, panelText(), { parse_mode: 'HTML', reply_markup: panelKb() });
    };

    // ---- buka panel ----
    bot.action('menutema', async (ctx) => {
        try {
            if (!isAdm(ctx)) { try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {} return; }
            try { if (ctx.callbackQuery) await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
            try { await ctx.deleteMessage().catch(() => {}); } catch (e) {}
            await showPanel(ctx);
        } catch (e) { console.error('🎨 [TEMA] menutema: ' + e.message); }
    });

    // ---- PREVIEW tema (belum disimpan) ----
    bot.action(/^menutema_prv_(.+)$/, async (ctx) => {
        try {
            if (!isAdm(ctx)) { try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {} return; }
            const id = ctx.match[1];
            const t = TEMAS[id];
            if (!t) { try { await ctx.answerCbQuery('⚠️ Tema tidak dikenal.').catch(() => {}); } catch (e) {} return; }
            try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
            const aktifT = TEMAS[__STATE.aktif] || TEMAS.klasik;
            const txt = `${t.sep.top}
👀 <b>PREVIEW TEMA</b>: ${t.emoji} <b>${t.nama}</b>
${t.sep.mid}
${t.deskripsi}
${t.sep.mid}
${terapkan(CONTOH_MENU, id)}
${t.sep.mid}
${id === __STATE.aktif ? '✅ <i>Tema ini SUDAH aktif saat ini.</i>' : '🖐️ <i>Belum diterapkan — klik tombol di bawah untuk memakainya.</i>'}
${t.sep.bot}`;
            const kb = { inline_keyboard: [] };
            if (id !== __STATE.aktif) kb.inline_keyboard.push([{ text: '✅ PAKAI TEMA INI', callback_data: 'menutema_use_' + id, style: 'success' }]);
            kb.inline_keyboard.push([{ text: '⬅️ Kembali ke Daftar Tema', callback_data: 'menutema', style: 'danger' }]);
            const { safeEdit } = require('./tombol');
            // __no_tema=true: preview TIDAK boleh di-transform lagi oleh tema aktif
            await safeEdit(ctx, txt, { parse_mode: 'HTML', reply_markup: kb, __no_tema: true });
        } catch (e) { console.error('🎨 [TEMA] menutema_prv: ' + e.message); }
    });

    // ---- TERAPKAN tema (simpan permanen) ----
    bot.action(/^menutema_use_(.+)$/, async (ctx) => {
        try {
            if (!isAdm(ctx)) { try { await ctx.answerCbQuery('⛔ Tombol ini khusus admin.', { show_alert: true }).catch(() => {}); } catch (e) {} return; }
            const id = ctx.match[1];
            const t = TEMAS[id];
            if (!t) { try { await ctx.answerCbQuery('⚠️ Tema tidak dikenal.').catch(() => {}); } catch (e) {} return; }
            __STATE.aktif = id;
            __saveTema(id);
            try { await ctx.answerCbQuery('✅ Tema diterapkan: ' + t.nama).catch(() => {}); } catch (e) {}
            // Panel tampil ulang — otomatis ikut gaya tema BARU (bukti langsung)
            try { await ctx.deleteMessage().catch(() => {}); } catch (e) {}
            const { safeReply } = require('./tombol');
            await safeReply(ctx, `✅ <b>TEMA DITERAPKAN!</b> ${t.emoji}\n\n🖼️ Tema aktif sekarang: <b>${t.nama}</b>\n💾 Tersimpan permanen di tema-menu.json.\n🔁 Buka menu utama untuk melihat tampilan barunya.`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [{ text: '🎨 Lihat Daftar Tema', callback_data: 'menutema', style: 'primary' }],
                [{ text: '🏠 Menu Utama', callback_data: 'gmail_menu', style: 'danger' }],
            ] } });
        } catch (e) { console.error('🎨 [TEMA] menutema_use: ' + e.message); }
    });

    // ---- perintah /tema (khusus admin) ----
    bot.command('tema', async (ctx) => {
        try {
            if (!isAdm(ctx)) { try { await ctx.reply('⛔ Perintah ini khusus admin.'); } catch (e) {} return; }
            await showPanel(ctx);
        } catch (e) { console.error('🎨 [TEMA] /tema: ' + e.message); }
    });

    __STATE.panelReady = true;
    try { console.log('🎨 [TEMA MENU] Panel admin siap — tombol "🎨 Tema Menu" (Admin Bot Utama) + perintah /tema.'); } catch (e) {}
}

// ==========================================================
// EXPORTS + API GLOBAL
// ==========================================================
module.exports = {
    install, registerAdminPanel, terapkan,
    TEMAS, TEMA_URUTAN,
    aktif: () => __STATE.aktif,
    info: () => TEMAS[__STATE.aktif] || TEMAS.klasik,
    setAktif(id) { if (TEMAS[id]) { __STATE.aktif = id; __saveTema(id); return true; } return false; },
    daftar: () => TEMA_URUTAN.map((id) => ({ id, nama: TEMAS[id].nama, emoji: TEMAS[id].emoji, deskripsi: TEMAS[id].deskripsi })),
};

// API global utk modul lain & debugging (aman bila modul gagal dimuat)
try {
    global.__menuTema = {
        terapkan: (t) => terapkan(t),
        aktif: () => __STATE.aktif,
        setAktif: (id) => module.exports.setAktif(id),
        daftar: () => module.exports.daftar(),
        info: () => module.exports.info(),
    };
} catch (e) {}
