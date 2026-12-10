// ==========================================================
// 📢 SUB-MODUL NOTIP CHANNEL GMAIL — modules/notipgmail.js
// ==========================================================
// [SPLIT v4.0] Dipisahkan dari modul induknya (byte-per-byte kecuali
// rename mekanis yang tercantum di bawah — perilaku 100% identik).
// Berisi SELURUH notifikasi channel modul GMAIL:
//   - maskPaymentForChannel / maskEmailForChannel : masking data sensitif
//   - sendSoldChannelNotif        : notip akun gmail terjual
//   - sendGaransiCancelledChannelNotif : notip garansi dikabulkan (reward hangus + gmail dihapus)
//   - sendGaransiReleasedChannelNotif  : notip reward cair (garansi selesai, reward masuk saldo worker)
//   - sendJualChannelNotif        : notip admin klik JUAL (akun approve -> siap dijual)
//   - sendRejectedChannelNotif    : notip admin klik REJECT (akun ditolak + alasan)
//   - sendTakenChannelNotif       : notip akun diambil worker
//   - sendReferralChannelNotif    : notip bonus referral
//   - sendWdChannelNotif          : notip withdraw (multi-gaya)
//   - sendRegisterGmailChannelNotif : notip registrasi gmail worker
//   - WD_NOTIF_STYLES             : tabel gaya pesan withdraw (ikut dipindah)
//   - resolveGaransiMinutes       : [GARANSI DINAMIS v2] helper durasi garansi —
//     menerima S.garansiMinutes bentuk FUNCTION maupun GETTER/nilai angka
//     (bentuk yang di-inject gmail.js adalah getter angka live)
//
// [RENAME MEKANIS] `let` runtime-mutable gmail.js (NOTIF_CHANNEL_ENABLED,
// NOTIF_CHANNEL_ID, REGISTER_REWARD, REFERRAL_REWARD) di-reassign dari menu
// admin, sehingga TIDAKboleh dipass by-value. Di badan yang dipindah, akses
// diganti jadi lewat objek getter `S` (S.enabled / S.id / S.registerReward /
// S.referralReward) — evaluasi per-akses, nilai SELALU live. Jumlah
// penggantian diverifikasi oleh script; badan lainnya tetap byte-per-byte.
// Dependensi di-inject lewat objek D dari modul induk.
//
// 🛡️ [GARANSI DINAMIS v2] Durasi di teks "masa garansi pembeli 60 menit" pada
//    sendSoldChannelNotif & alasan di sendGaransiReleasedChannelNotif mengikuti
//    setting admin (settings 'garansi_hold_minutes' — bisa diubah lewat menu
//    ⚙️ Reward & Withdrawal bot utama / panel bot toko).
//    FIX v2: S.garansiMinutes kini diterima dalam BENTUK APA PUN — function
//    maupun getter/nilai angka (gmail.js mengirim getter angka live:
//    `get garansiMinutes() { return getGaransiHoldMinutesLive(); }`).
//    Bug lama: hanya cek typeof === 'function' -> getter angka selalu dianggap
//    tidak ada -> notip channel stuck 60 menit walau setting sudah diubah.
//    Fallback aman: 60 menit jika tidak tersedia / nilai tidak valid.
// ==========================================================
// ---- const ikutan dipindah (verbatim) ----
const WD_NOTIF_STYLES = {
    success: {
        icon: '💸', title: 'PENARIKAN BERHASIL! 🎉',
        status: '✅ <b>Status:</b> DIBAYARKAN OTOMATIS ⚡',
        foot1: '🤖 Mau dapat uang seperti ini?',
        foot2: '👇 Klik tombol di bawah & gaskeun! 🔥'
    },
    manual: {
        icon: '🤝', title: 'PENARIKAN DIBAYARKAN! 💰',
        status: '🛠️ <b>Status:</b> DIBAYARKAN MANUAL OLEH ADMIN ✅',
        foot1: '🤖 Mau dapat uang seperti ini?',
        foot2: '👇 Klik tombol di bawah & gaskeun! 🔥'
    },
    failed: {
        icon: '⚠️', title: 'PENARIKAN GAGAL 😥',
        status: '🔄 <b>Status:</b> GAGAL — SALDO DIKEMBALIKAN 💰',
        foot1: '💪 Tetap semangat & coba lagi ya!',
        foot2: '👇 Gas setor Gmail lagi biar saldo nambah! 🔥'
    },
    rejected: {
        icon: '🚫', title: 'PENARIKAN DITOLAK ❌',
        status: '🔄 <b>Status:</b> DITOLAK — SALDO DIKEMBALIKAN 💰',
        foot1: '💪 Tetap semangat & coba lagi ya!',
        foot2: '👇 Gas setor Gmail lagi biar saldo nambah! 🔥'
    },
    timeout: {
        icon: '⏰', title: 'PENARIKAN KEDALUWARSA ⌛',
        status: '🔄 <b>Status:</b> TIMEOUT — SALDO DIKEMBALIKAN 💰',
        foot1: '💡 Lakukan penarikan ulang kapan saja.',
        foot2: '👇 Gas setor Gmail lagi biar saldo nambah! 🔥'
    }
};

// 🛡️ [GARANSI DINAMIS v2] Helper durasi garansi — terima S.garansiMinutes bentuk
// APA PUN: function (dipanggil) ATAU getter/nilai angka langsung (bentuk getter
// angka inilah yang di-inject gmail.js ke sub-modul). Nilai disanitasi: Number,
// finite, >= 1, dibulatkan; selain itu fallback 60 menit (termasuk getter error).
function resolveGaransiMinutes(S) {
    let raw = 60;
    try {
        const g = (S && S.garansiMinutes !== undefined) ? S.garansiMinutes : null;
        if (typeof g === 'function') raw = Number(g());
        else if (g !== null) raw = Number(g);
    } catch (e) { raw = 60; }
    return (Number.isFinite(raw) && raw >= 1) ? Math.round(raw) : 60;
}

module.exports = function initNotipGmailModule(D) {
    const {
        S,
        escapeHtml,
        formatRupiah,
        SEP,
        sendToChat,
        botLinkKeyboard,
        fmtWibDate,
        getWorkerTagById,
        tagFromUserObj,
    } = D;

function maskPaymentForChannel(payment) {
    if (!payment) return '-';
    return String(payment).replace(/(\+?62|0)(8\d{6,12})/g, (match, prefix, rest) => {
        const startVisible = rest.substring(0, 3);
        const endVisible = rest.substring(rest.length - 2);
        const maskedLength = Math.max(rest.length - 5, 3);
        const masked = '*'.repeat(maskedLength);
        return `${prefix}${startVisible}${masked}${endVisible}`;
    });
}

function maskEmailForChannel(email) {
    if (!email) return '-';
    const str = String(email);
    const atIdx = str.lastIndexOf('@');
    if (atIdx <= 0) return escapeHtml(str);
    const local = str.substring(0, atIdx);
    const domain = str.substring(atIdx);
    const visibleLen = local.length <= 2 ? 1 : 3;
    const visible = local.substring(0, Math.min(visibleLen, local.length));
    const masked = '*'.repeat(Math.max(local.length - visible.length, 2));
    return escapeHtml(`${visible}${masked}${domain}`);
}

async function sendSoldChannelNotif(emailData) {
    try {
        if (!S.enabled || !S.id) return;
        const workerTag = emailData.used_by ? getWorkerTagById(emailData.used_by) : 'Worker';
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`💰 <b>GMAIL TERJUAL! 🤑</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Task-ID:</b> <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData.email)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> ${formatRupiah(S.registerReward)}/akun\n`);
        lines.push(`🛡️ <b>Status:</b> TERJUAL — REWARD DITAHAN GARANSI ⏳\n`);
        // 🛡️ [GARANSI DINAMIS v2] durasi ikut setting admin (function ATAU getter angka), fallback 60
        const garansiMnt = resolveGaransiMinutes(S);
        lines.push(`⏳ Reward cair otomatis setelah masa garansi pembeli ${garansiMnt} menit.\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Klik tombol di bawah & gaskeun! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {}
}

// 🛡️ [GARANSI v1.1] Notip channel: klaim garansi DIKABULKAN admin
// Konsekuensi: reward worker hangus + gmail DIHAPUS dari stok + dana di-refund jadi saldo pembeli
async function sendGaransiCancelledChannelNotif(emailData, hold) {
    try {
        if (!S.enabled || !S.id) return;
        const workerId = (hold && hold.worker_id) ? hold.worker_id : (emailData ? emailData.used_by : null);
        const workerTag = workerId ? getWorkerTagById(workerId) : 'Worker';
        const amount = (hold && hold.amount && hold.amount > 0) ? hold.amount : (S.registerReward || 0);
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`🛡️ <b>GARANSI DIKABULKAN! ♻️</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Purchase:</b> <code>#${(hold && hold.purchase_id) ? hold.purchase_id : '-'}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData ? emailData.email : null)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> ${formatRupiah(amount)} -> HANGUS ❌\n`);
        lines.push(`🗑️ <b>Status:</b> GMAIL DIHAPUS DARI STOK (tidak terjual)\n`);
        lines.push(`💸 Dana pembeli di-refund jadi saldo toko.\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Pastikan akun sesuai rules biar reward cair! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {}
}

// 🎉 [GARANSI v1.2] Notip channel: reward worker CAIR (garansi pembeli selesai)
// Dipanggil bot utama saat hold 'release_requested' dieksekusi (__garansiPayWorker):
//   - garansi berakhir tanpa klaim / pembeli klik Done / klaim garansi ditolak admin
async function sendGaransiReleasedChannelNotif(emailData, hold) {
    try {
        if (!S.enabled || !S.id) return;
        const workerId = (hold && hold.worker_id) ? hold.worker_id : (emailData ? emailData.used_by : null);
        const workerTag = workerId ? getWorkerTagById(workerId) : 'Worker';
        const amount = (hold && hold.amount && hold.amount > 0) ? hold.amount : (S.registerReward || 0);
        // 🛡️ [GARANSI DINAMIS v2] alasan mengikuti durasi garansi yang diset admin
        const garansiMnt = resolveGaransiMinutes(S);
        let reason = `garansi pembeli ${garansiMnt} menit berakhir tanpa klaim`;
        if (hold && hold.claim_text) reason = 'klaim garansi pembeli ditolak admin (akun sesuai)';
        else if (hold && hold.done_at) reason = 'pembeli klik Done (akun aman)';
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`🎉 <b>REWARD CAIR! (GARANSI SELESAI)</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Purchase:</b> <code>#${(hold && hold.purchase_id) ? hold.purchase_id : '-'}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData ? emailData.email : null)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> ${formatRupiah(amount)} -> MASUK SALDO ✅\n`);
        lines.push(`🛡️ <b>Status:</b> GARANSI SELESAI — ${escapeHtml(reason)}\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Klik tombol di bawah & gaskeun! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {}
}

// 📦 [ADMIN AKSI v1] Notip channel: admin klik JUAL -> akun approve masuk etalase
// Dipanggil bot utama di handler ap_jual (single) & ap_jualsemuah_exec (batch),
// sejajar pola sendSoldChannelNotif yang juga dikirim per-akun di batch.
async function sendJualChannelNotif(emailData) {
    try {
        if (!S.enabled || !S.id || !emailData) return;
        const workerTag = emailData.used_by ? getWorkerTagById(emailData.used_by) : 'Worker';
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`🛒 <b>AKUN DIAPPROVE ADMIN — SIAP DIJUAL!</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Task-ID:</b> <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData.email)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> ${formatRupiah(S.registerReward)}/akun (menunggu pembeli)\n`);
        lines.push(`🔍 <b>Status:</b> SEDANG DIJUAL — MENUNGGU PEMBELI 🛒\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Daftar & gas register Gmail-mu! 🔥\n${SEP}`);
        const sent = await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
        // 🔎 [ADMIN AKSI v1.1] smartSend menelan error kirim secara diam-diam (fallback foto->teks->null),
        // tanpa log ini kegagalan kirim (bot bukan admin channel / ID salah / bot dikeluarkan)
        // tidak akan terlihat sama sekali -> notip "ga muncul" tanpa jejak.
        if (!sent) console.error('⚠️ [NOTIP CHANNEL] Notip JUAL gagal terkirim ke channel — cek: Notif Channel ON? ID channel benar? bot masih admin di channel?');
    } catch (e) {
        console.error('⚠️ [NOTIP CHANNEL] sendJualChannelNotif error:', (e && e.message) ? e.message : e);
    }
}

// ❌ [ADMIN AKSI v1] Notip channel: admin klik REJECT -> akun ditolak (+ alasan)
// Dipanggil bot utama di handler ap_rej_gmail (setelah admin pilih alasan penolakan).
async function sendRejectedChannelNotif(emailData, reasonText) {
    try {
        if (!S.enabled || !S.id || !emailData) return;
        const workerTag = emailData.used_by ? getWorkerTagById(emailData.used_by) : 'Worker';
        let reason = (reasonText != null && String(reasonText).trim() !== '') ? String(reasonText).trim() : 'Tidak mematuhi rules.';
        if (reason.length > 200) reason = reason.slice(0, 197) + '...';
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`❌ <b>AKUN DITOLAK ADMIN! (REJECTED)</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Task-ID:</b> <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData.email)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> TIDAK DIDAPAT ❌\n`);
        lines.push(`📝 <b>Alasan:</b> ${escapeHtml(reason)}\n`);
        lines.push(`🚫 <b>Status:</b> REJECTED — TIDAK LOLOS VERIFIKASI\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Pastikan akun sesuai rules biar approve! 🔥\n${SEP}`);
        const sent = await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
        if (!sent) console.error('⚠️ [NOTIP CHANNEL] Notip REJECT gagal terkirim ke channel — cek: Notif Channel ON? ID channel benar? bot masih admin di channel?');
    } catch (e) {
        console.error('⚠️ [NOTIP CHANNEL] sendRejectedChannelNotif error:', (e && e.message) ? e.message : e);
    }
}

async function sendTakenChannelNotif(emailData, fromUser) {
    try {
        if (!S.enabled || !S.id) return;
        const workerTag = tagFromUserObj(fromUser, emailData ? emailData.used_by : null, 'Worker');
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`🚀 <b>TUGAS BARU DIAMBIL! 🔥</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Task-ID:</b> <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData.email)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💵 <b>Reward:</b> ${formatRupiah(S.registerReward)}/akun\n`);
        lines.push(`⏳ <b>Status:</b> SEDANG DIKERJAKAN (batas 60 menit) ⏰\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Daftar & gas register Gmail-mu! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {}
}

async function sendReferralChannelNotif(referrer, workerName, emailData) {
    try {
        if (!S.enabled || !S.id) return;
        const refTag = tagFromUserObj(referrer, null, '-');
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`🎁 <b>BONUS REFERRAL CAIR! 💰</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`👤 <b>Referrer:</b> ${refTag}\n`);
        lines.push(`📥 <b>Referral:</b> ${escapeHtml(workerName || 'Worker')} berhasil jual Gmail\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData ? emailData.email : null)}</code>\n`);
        lines.push(`💵 <b>Bonus:</b> ${formatRupiah(S.referralReward)}\n`);
        lines.push(`✅ <b>Status:</b> BONUS MASUK KE SALDO ✨\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Ajak teman sebanyak-banyaknya,\n`);
        lines.push(`👇 bonus mengalir tiap referral laku! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {}
}

async function sendWdChannelNotif(wd, opts = {}) {
    try {
        if (!S.enabled || !S.id || !wd) return;
        const st = WD_NOTIF_STYLES[opts.mode] || WD_NOTIF_STYLES.success;
        const isPaid = (opts.mode === 'success' || opts.mode === 'manual');
        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`${st.icon} <b>${st.title}</b>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🆔 <b>ID WD:</b> <code>#${wd.id}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${getWorkerTagById(wd.user_id)}\n`);
        lines.push(`💰 <b>Jumlah:</b> ${formatRupiah(wd.amount)}\n`);
        if (isPaid) {
            lines.push(`💵 <b>Diterima:</b> ${formatRupiah(opts.received != null ? opts.received : wd.amount)}\n`);
        } else {
            lines.push(`💵 <b>Refund:</b> ${formatRupiah(wd.amount)} (masuk ke saldo)\n`);
        }
        lines.push(`💳 <b>Tujuan:</b> <code>${escapeHtml(maskPaymentForChannel(wd.payment))}</code>\n`);
        if (opts.refId) lines.push(`🔖 <b>Ref ID:</b> <code>${escapeHtml(String(opts.refId))}</code>\n`);
        if (opts.trxId) lines.push(`🧾 <b>Trx Provider:</b> <code>${escapeHtml(String(opts.trxId))}</code>\n`);
        lines.push(`${st.status}\n`);
        if (opts.reason) {
            let r = String(opts.reason);
            if (r.length > 120) r = r.slice(0, 117) + '...';
            lines.push(`📝 <b>Alasan:</b> ${escapeHtml(r)}\n`);
        }
        lines.push(`📆 <i>${escapeHtml(fmtWibDate(opts.processedAt))}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`${st.foot1}\n`);
        lines.push(`${st.foot2}\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {
        console.error('[PremiumWD-Notif] Error:', e.message);
    }
}

async function sendRegisterGmailChannelNotif(emailData, workerUser) {
    try {
        if (!S.enabled || !S.id || !emailData) return;
        const workerTag = tagFromUserObj(workerUser, emailData.used_by, 'Worker');

        const lines = [];
        lines.push(`${SEP}\n`);
        lines.push(`📬 <b>REGISTER GMAIL MASUK!</b> ✨\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🔖 <b>Task-ID:</b> <code>${escapeHtml(emailData.task_id || '#' + emailData.id)}</code>\n`);
        lines.push(`📧 <b>Email:</b> <code>${maskEmailForChannel(emailData.email)}</code>\n`);
        lines.push(`👤 <b>Usernem:</b> ${workerTag}\n`);
        lines.push(`💰 <b>Reward:</b> ${formatRupiah(S.registerReward)}/akun\n`);
        lines.push(`⏳ <b>Status:</b> <i>Menunggu Pemeriksaan Admin</i> 🕵️\n`);
        lines.push(`📆 <i>${escapeHtml(fmtWibDate())}</i>\n`);
        lines.push(`${SEP}\n`);
        lines.push(`🤖 Mau dapat uang seperti ini?\n`);
        lines.push(`👇 Daftar & setor Gmail-mu sekarang! 🔥\n${SEP}`);
        await sendToChat(S.id, lines.join(''), botLinkKeyboard(), 'channel');
    } catch (e) {
        console.error('[PremiumReg-Notif] Error:', e.message);
    }
}

    return { maskPaymentForChannel, maskEmailForChannel, resolveGaransiMinutes, sendSoldChannelNotif, sendGaransiCancelledChannelNotif, sendGaransiReleasedChannelNotif, sendJualChannelNotif, sendRejectedChannelNotif, sendTakenChannelNotif, sendReferralChannelNotif, sendWdChannelNotif, sendRegisterGmailChannelNotif };
};
