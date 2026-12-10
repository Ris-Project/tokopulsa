// ==========================================================
// 📦 MODULE TOMBOL (v3.1 - REFACTOR ANTI-LEBOT)
// ==========================================================
// Infrastruktur tombol TERPISAH dari app.js, dipakai BERSAMA
// oleh semua modul (VPN, PPOB, Gmail, OTP, Hub).
//
// Isi module:
//   - Pabrik tombol        : B, PBTN, DBTN, SBTN
//   - Keyboard builder     : makeKb
//   - Util teks            : escapeHtml, wrapBQ
//   - Fast response system : safeEdit, safeReply, safeDelete
//                            (dengan ANTI-NUMPUK MAP userActiveMsg)
//   - Varian PPOB          : safeEditPpob, ppobCtxReplyWithBanner,
//                            ppobTelegramSendMessageWithBanner
//   - Anti-spam lock       : userCallbackLock + sweep otomatis
//   - Answer instan        : answerFast (anti "jam pasir" klik)
//   - Statistik tombol     : featureStats, isUserAccessibleButton,
//                            getUserAccessibleActions
//
// Module ini TIDAK butuh dependensi eksternal (tanpa axios/telegraf)
// sehingga bisa di-require paling awal tanpa risiko circular deps.
// ==========================================================

// ==========================================================
// HELPER TOMBOL KEREN — AUTO style: 'primary'
// ==========================================================
function B(text, data, isUrl = false) {
    const btn = { text, style: 'danger' };
    if (isUrl) btn.url = data;
    else btn.callback_data = data;
    return btn;
}

const PBTN = (text, callback_data) => ({ text, callback_data, style: 'primary' });
const DBTN = (text, callback_data) => ({ text, callback_data, style: 'danger' });
const SBTN = (text, callback_data) => ({ text, callback_data, style: 'success' });

function makeKb() {
    const kb = { inline_keyboard: [] };
    kb.row = function(...buttons) {
        kb.inline_keyboard.push(buttons);
        return kb;
    };
    kb.back = function(data = 'send_main_menu', text = '🔙 Menu Utama') {
        kb.inline_keyboard.push([B(text, data)]);
        return kb;
    };
    return kb;
}

// ==========================================================
// UTIL TEKS (dipakai lintas modul)
// ==========================================================
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// 🔧 TIDAK MEMBUNGKUS DENGAN <blockquote> — hanya membersihkan
function wrapBQ(text) {
    if (text === null || text === undefined) return '';
    let str = String(text);
    str = str.replace(/<blockquote>\s*/gi, '');
    str = str.replace(/\s*<\/blockquote>/gi, '');
    return str;
}

// ==========================================================
// SAFE HELPERS & FAST RESPONSE SYSTEM (ANTI-NUMPUK MAP)
// ==========================================================
const userActiveMsg = new Map();

function clearUserActiveMsg(userId) {
    try { userActiveMsg.delete(userId); } catch (e) {}
}

async function safeEdit(ctx, text, extra = {}) {
    const userId = ctx.from.id;
    try {
        if (ctx.callbackQuery) {
            // ⚡ [TURBO ANTI LEMOT] Pesan yang diklik FOTO → editMessageText PASTI
            //    gagal ("there is no text in the message to edit") → dulu SETIAP
            //    klik menu foto buang 1 roundtrip Telegram sebelum fallback.
            //    Sekarang langsung jalur kirim baru → klik terasa instan.
            const __cbPhoto = !!(ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
            if (!__cbPhoto) {
                try {
                    return await ctx.editMessageText(text, extra);
                } catch (e) {
                    const desc = e.description || '';
                    if (desc.includes('not modified') || desc.includes('message is not modified')) {
                        return null;
                    }
                    // error lain → jatuh ke jalur kirim baru di bawah (perilaku sama)
                }
            }
        }
        // ⚡ [TUNING] 2 penghapusan dijalankan BERSAMAAN & paralel dengan
        //    pengiriman menu baru (dulu: 3x bolak-balik berurutan ke
        //    Telegram = klik terasa lemot). Perilaku sama persis.
        const __delPrev = userActiveMsg.has(userId)
            ? ctx.telegram.deleteMessage(userId, userActiveMsg.get(userId)).catch(() => {}) : null;
        userActiveMsg.delete(userId);
        const __delCur = ctx.deleteMessage().catch(() => {});
        const sentMsg = await ctx.reply(text, extra);
        await Promise.all([__delPrev, __delCur].filter(Boolean));
        userActiveMsg.set(userId, sentMsg.message_id);
        return sentMsg;
    } catch (err) {
        try {
            const sentMsg = await ctx.reply(text, extra);
            if (sentMsg) userActiveMsg.set(userId, sentMsg.message_id);
            return sentMsg;
        } catch(_) { return null; }
    }
}

async function safeReply(ctx, text, extra = {}) {
    const userId = ctx.from.id;
    try {
        if (ctx.callbackQuery && ctx.callbackQuery.inline_message_id === undefined) {
            // ⚡ [TURBO ANTI LEMOT] pesan foto → editMessageText pasti gagal →
            //    langsung jalur kirim baru (hemat 1 roundtrip per klik).
            const __cbPhoto = !!(ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
            if (!__cbPhoto) {
                try {
                    return await ctx.editMessageText(text, extra);
                } catch (e) {
                    const desc = e.description || '';
                    if (desc.includes('not modified') || desc.includes('message is not modified')) {
                        return null;
                    }
                    // error lain → jatuh ke jalur kirim baru di bawah (perilaku sama)
                }
            }
        }
        // ⚡ [TUNING] hapus 2 pesan lama BERSAMAAN + paralel dgn kirim baru
        const __delPrev = userActiveMsg.has(userId)
            ? ctx.telegram.deleteMessage(userId, userActiveMsg.get(userId)).catch(() => {}) : null;
        userActiveMsg.delete(userId);
        const __delCur = ctx.deleteMessage().catch(() => {});
        const sentMsg = await ctx.reply(text, extra);
        await Promise.all([__delPrev, __delCur].filter(Boolean));
        userActiveMsg.set(userId, sentMsg.message_id);
        return sentMsg;
    } catch (e) {
        console.error('Reply error:', e.message);
        return null;
    }
}

async function safeDelete(ctx, msgId) {
    try {
        if (msgId) {
            await ctx.deleteMessage(msgId);
            if (ctx.from && userActiveMsg.get(ctx.from.id) === msgId) {
                userActiveMsg.delete(ctx.from.id);
            }
        }
    } catch(_) { return null; }
}

// ==========================================================
// ⚡ ANSWER INSTAN (ANTI "JAM PASIR")
// ==========================================================
// Mem-answer callback SEKARANG tanpa pernah melempar error.
// Dipakai di awal handler supaya loading indicator Telegram
// hilang <1ms sebelum proses berat dijalankan.
// Catatan: PEMANGGILAN PERTAMA yang menang. Jika handler butuh
// show_alert (popup), JANGAN panggil answerFast sebelum alert.
// ==========================================================
function answerFast(ctx, text = undefined, extra = {}) {
    try {
        if (!ctx || typeof ctx.answerCbQuery !== 'function') return Promise.resolve({ ok: false });
        const r = ctx.answerCbQuery(text, extra);
        if (r && typeof r.catch === 'function') r.catch(() => {});
        return r;
    } catch (e) {
        return Promise.resolve({ ok: false });
    }
}

// ==========================================================
// 🔒 ANTI-SPAM USER CALLBACK LOCK (dipindah utuh dari app.js)
// ==========================================================
if (!global.userCallbackLock) global.userCallbackLock = new Set();
if (!global.lockTimestamps) global.lockTimestamps = new Map();
const __origLockAdd = global.userCallbackLock.add.bind(global.userCallbackLock);
global.userCallbackLock.add = function(userId) { global.lockTimestamps.set(userId, Date.now()); return __origLockAdd(userId); };
// Sweep otomatis: lock > 15 detik pasti macet -> buang (anti user terkunci selamanya)
setInterval(() => {
    try {
        const now = Date.now();
        for (const [uid, ts] of global.lockTimestamps.entries()) {
            if (now - ts > 15000) { global.userCallbackLock.delete(uid); global.lockTimestamps.delete(uid); }
        }
    } catch (e) {}
}, 5000).unref();

function isUserLocked(userId) { return global.userCallbackLock.has(userId); }
function acquireUserLock(userId) { global.userCallbackLock.add(userId); }
function releaseUserLock(userId) { try { global.userCallbackLock.delete(userId); } catch (e) {} }

// ==========================================================
// 📊 AUTO-COUNTER SYSTEM (HITUNG OTOMATIS FITUR & TOMBOL)
// ==========================================================
if (!global.featureStats) {
    global.featureStats = {
        actions: new Set(),
        regexActions: new Set(),
        commands: new Set(),
        onHandlers: new Set(),
        bannerButtons: 0,
        featureCategories: 0,
        totalFeatures: 0,
    };
}

function isUserAccessibleButton(action) {
    const adminPrefixes = [
        'admin_', 'set_', 'toggle_', 'global_', 'do_global_backup', 'list_global_backups',
        'botutama_', // [v7.1] panel ADMIN BOT UTAMA (menu utama HUB)
        'gdl_backup_', 'gconfirm_restore_', 'gexecute_restore_', 'clear_',
        'cleanup_', 'delete_', 'edit_', 'add_', 'nama_server_',
        'broadcast_', 'restore_', 'cancel_global_restore', 'add_reseller_',
        'delete_reseller_', 'edit_prc_', 'edit_nm_', 'edit_dom_',
        'edit_auth_', 'del_srv_', 'set_banner_', 'delete_banner_',
        'set_autobackup_', 'adzan_test_', 'adzan_admin_',
        'test_notif_', 'toggle_wajib_', 'toggle_notif_',
        'clear_wajib_', 'clear_notif_', 'set_wajib_', 'set_notif_',
        'list_acc_srv_', 'admin_list_', 'admin_features_page_',
        'admin_list_buttons_', 'admin_stats_detail', 'admin_debug_info',
        'admin_total_features', 'admin_check_user', 'check_user_id',
        'admin_reply_to_', 'admin_broadcast', 'admin_add_reseller',
        'admin_delete_reseller', 'admin_referral', 'admin_server',
        'admin_saldo', 'admin_reseller', 'admin_user', 'admin_settings',
        'admin_channel', 'admin_banner', 'admin_clear', 'admin_list',
        'awaiting_', 'back_to_bug_select_', 'cancel_purchase_now',
        'confirm_purchase_now', 'batal_topup_', 'verify_join_retry'
    ];
    for (const prefix of adminPrefixes) {
        if (action.startsWith(prefix) || action === prefix) return false;
    }
    return true;
}

function getUserAccessibleActions() {
    const allActions = Array.from(global.featureStats.actions).sort();
    const userActions = allActions.filter(a => isUserAccessibleButton(a));
    const userCommands = Array.from(global.featureStats.commands)
        .filter(c => !['admin', 'cek_topup', 'debug_referral'].includes(c))
        .sort();
    return { userActions, userCommands, allActions };
}

// ==========================================================
// 🧩 VARIAN PPOB — safeEdit + reply dengan banner foto (file_id)
// ==========================================================
// Perilaku 100% sama dengan versi lama di app.js modul PPOB:
//   edit text -> edit caption -> reply dengan banner -> reply teks.
// Banner PPOB dibaca dari global.bannerCache (dikelola banner.js).
// Instance bot didapat dari global.__ppobBotInstance (di-set app.js
// lewat setBotInstance(bot) tepat setelah bot dibuat).
// ==========================================================
function __ppobTelegram() {
    const b = global.__ppobBotInstance;
    return (b && b.telegram) ? b.telegram : null;
}

// 🟩 REQ-OWNER (2026-12-04 v9.49): FIX "BANNER HILANG SENDIRI"
//   Dulu: SATU sendPhoto gagal (gangguan sesaat Telegram / rate limit /
//   caption kepanjangan) → global.bannerCache langsung di-null → banner
//   hilang dari SEMUA menu sampai bot restart — padahal DB masih menyimpan
//   file_id-nya. Sekarang: hanya error file_id yang BENAR-BENAR MATI
//   (wrong/invalid file identifier — mis. ganti token bot) yang
//   mematikan cache + memicu muat-ulang dari DB; gangguan sementara →
//   fallback teks untuk pesan itu SAJA, banner tetap hidup.
function __bannerFileIdMati(e) {
    const m = String((e && (e.message || e.description)) || e || '').toUpperCase();
    return m.includes('FILE ID') || m.includes('FILE_ID') || m.includes('FILE IDENTIFIER') || m.includes('INVALID FILE') || m.includes('WRONG FILE') || m.includes('PHOTO INVALID');
}
function __bannerReloadBg() { try { if (typeof global.__ppobReloadBanner === 'function') global.__ppobReloadBanner(); } catch (eR) {} }

async function ppobCtxReplyWithBanner(ctx, text, extra = {}) {
    const wrapped = wrapBQ(text);
    const userId = ctx.from.id;
    const lastMsgId = global.lastBotMessageMap ? global.lastBotMessageMap.get(userId) : null;
    if (lastMsgId) await ctx.deleteMessage(lastMsgId).catch(() => {});
    let sentMsg;
    if (global.bannerCache) {
        // [MERGER FIX v2.6] banner gagal kirim TIDAK BOLEH mematikan menu
        // 🟩 v9.49: banner juga TIDAK BOLEH mati permanen karena 1 gagal kirim
        try { sentMsg = await ctx.replyWithPhoto(global.bannerCache, { caption: wrapped, parse_mode: 'HTML', ...extra }); }
        catch (e) {
            if (__bannerFileIdMati(e)) { global.bannerCache = null; __bannerReloadBg(); }
            sentMsg = await ctx.reply(wrapped, { parse_mode: 'HTML', ...extra });
        }
    } else {
        sentMsg = await ctx.reply(wrapped, { parse_mode: 'HTML', ...extra });
    }
    if (global.lastBotMessageMap) global.lastBotMessageMap.set(userId, sentMsg.message_id);
    return sentMsg;
}

async function ppobTelegramSendMessageWithBanner(userId, text, extra = {}) {
    const tg = __ppobTelegram();
    const wrapped = wrapBQ(text);
    const lastMsgId = global.lastBotMessageMap ? global.lastBotMessageMap.get(userId) : null;
    if (lastMsgId && tg) await tg.deleteMessage(userId, lastMsgId).catch(() => {});
    let sentMsg;
    if (global.bannerCache && tg) {
        // [MERGER FIX v2.6] banner gagal kirim TIDAK BOLEH mematikan notifikasi
        // 🟩 v9.49: sama — gagal sesaat tidak mematikan banner permanen
        try { sentMsg = await tg.sendPhoto(userId, global.bannerCache, { caption: wrapped, parse_mode: 'HTML', ...extra }); }
        catch (e) {
            if (__bannerFileIdMati(e)) { global.bannerCache = null; __bannerReloadBg(); }
            sentMsg = await tg.sendMessage(userId, wrapped, { parse_mode: 'HTML', ...extra });
        }
    } else if (tg) {
        sentMsg = await tg.sendMessage(userId, wrapped, { parse_mode: 'HTML', ...extra });
    } else {
        // Fallback tanpa bot instance (tidak seharusnya terjadi di produksi)
        throw new Error('[tombol.js] Bot instance belum di-set (panggil setBotInstance(bot) di app.js)');
    }
    if (global.lastBotMessageMap) global.lastBotMessageMap.set(userId, sentMsg.message_id);
    return sentMsg;
}

async function safeEditPpob(ctx, text, extra = {}, useBanner = true) {
    const wrapped = wrapBQ(text);
    const finalExtra = { parse_mode: 'HTML', ...extra };
    const userId = ctx.from.id;
    // ⚡ [TURBO ANTI LEMOT] pesan foto → editMessageText pasti gagal → langsung
    //    editMessageCaption (foto tidak buang roundtrip pertama).
    const __cbPhoto = !!(ctx.callbackQuery && ctx.callbackQuery.message && ctx.callbackQuery.message.photo);
    if (!__cbPhoto) {
        try {
            const msg = await ctx.editMessageText(wrapped, finalExtra);
            if (ctx.callbackQuery?.message?.message_id && global.lastBotMessageMap) global.lastBotMessageMap.set(userId, ctx.callbackQuery.message.message_id);
            return msg;
        } catch (e) {
            const desc = String(e?.description || '').toLowerCase();
            if (desc.includes('message is not modified')) return null;
            // error lain → coba edit caption di bawah (perilaku sama dgn rantai lama)
        }
    }
    try {
        const msg = await ctx.editMessageCaption(wrapped, finalExtra);
        if (ctx.callbackQuery?.message?.message_id && global.lastBotMessageMap) global.lastBotMessageMap.set(userId, ctx.callbackQuery.message.message_id);
        return msg;
    }
    catch (e2) {
        const desc2 = String(e2?.description || '').toLowerCase();
        if (desc2.includes('message is not modified')) return null;
        if (!useBanner) return await ctx.reply(wrapBQ(text), { parse_mode: 'HTML', ...extra });
        return await ppobCtxReplyWithBanner(ctx, text, extra);
    }
}

// ==========================================================
// EXPORTS
// ==========================================================
module.exports = {
    // pabrik tombol & keyboard
    B, PBTN, DBTN, SBTN, makeKb,
    // util teks
    escapeHtml, wrapBQ,
    // fast response (VPN/umum)
    safeEdit, safeReply, safeDelete,
    userActiveMsg, clearUserActiveMsg,
    // answer instan
    answerFast,
    // anti-spam lock
    isUserLocked, acquireUserLock, releaseUserLock,
    // statistik tombol
    featureStats: global.featureStats,
    isUserAccessibleButton, getUserAccessibleActions,
    // varian PPOB
    safeEditPpob, ppobCtxReplyWithBanner, ppobTelegramSendMessageWithBanner,
    // setter instance bot (dipanggil app.js setelah bot dibuat)
    setBotInstance(bot) { global.__ppobBotInstance = bot; },
};
