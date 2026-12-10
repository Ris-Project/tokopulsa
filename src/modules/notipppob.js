// ==========================================================
// 📢 SUB-MODUL NOTIP PPOB — modules/notipppob.js
// ==========================================================
// [SPLIT v4.0] Dipisahkan dari modul induknya (byte-per-byte kecuali
// rename mekanis yang tercantum di bawah — perilaku 100% identik).
// Berisi SELURUH sistem notifikasi modul PPOB:
//   - notifyAdmins          : notip ke semua admin (+tombol struk & list trx)
//   - notifyChannel         : notip ke channel (banner otomatis + tombol buka bot)
//   - getRoleLabel          : label role (Admin/Reseller/Member) utk notip
//   - notifyChannelPurchase : notip pembelian PPOB (semua status) ke channel
//   - notifyChannelTopup    : notip topup/deposit ke channel
// Dependensi di-inject lewat objek D dari modul induk.
// ==========================================================
module.exports = function initNotipPpobModule(D) {
    const {
        bot,
        adminIds,
        PBTN,
        wrapBQ,
        escapeHtml,
        formatRupiah,
        maskSensitiveData,
        maskTokenPLN,
        formatDateTimeWIB,
        dbGet,
    } = D;

async function notifyAdmins(text, extra = {}, strukCb = '') {
    const wrapped = wrapBQ(text);
    const finalExtra = { parse_mode: 'HTML', ...extra };
    if (!finalExtra.reply_markup) finalExtra.reply_markup = { inline_keyboard: [] };
    if (!finalExtra.reply_markup.inline_keyboard) finalExtra.reply_markup.inline_keyboard = [];
    if (strukCb) finalExtra.reply_markup.inline_keyboard.push([PBTN('🧾 Cetak Struk', strukCb)]);
    finalExtra.reply_markup.inline_keyboard.push([PBTN('📋 List Transaksi', 'adm:trxs')]);
    for (const id of adminIds) {
        try { await bot.telegram.sendMessage(id, wrapped, finalExtra); }
        catch (e) { console.error(`Gagal kirim notif ke admin ${id}:`, e.message); }
    }
}

async function notifyChannel(text, extra = {}) {
    if (!global.notipChannel) return;
    try {
        const wrapped = wrapBQ(text);
        const finalExtra = { parse_mode: 'HTML', ...extra };
        if (!finalExtra.reply_markup) finalExtra.reply_markup = { inline_keyboard: [] };
        if (!finalExtra.reply_markup.inline_keyboard) finalExtra.reply_markup.inline_keyboard = [];
        // 🟩 FIX-BUKABOT (v9.55): notip channel dikirim BOT PPOB — tombol harus
        //   membuka bot PPOB (global.ppobBotUrl), bukan bot utama (global.botUrl).
        const __bukaBotUrl = global.ppobBotUrl || global.botUrl;
        if (__bukaBotUrl) finalExtra.reply_markup.inline_keyboard.push([{ text: '🤖 Buka Bot', url: __bukaBotUrl }]);
        if (global.bannerCache) await bot.telegram.sendPhoto(global.notipChannel, global.bannerCache, { caption: wrapped, ...finalExtra }); 
        else await bot.telegram.sendMessage(global.notipChannel, wrapped, finalExtra); 
    } catch (e) { console.error(`Gagal kirim notip ke channel:`, e.message); }
}

async function getRoleLabel(userId) {
    if (adminIds.includes(userId)) return '👑 Admin';
    try {
        const user = await dbGet(`SELECT role, reseller_until FROM users WHERE user_id = ?`, [userId]);
        if (!user) return '👤 Member';
        if (user.role === 'reseller' && user.reseller_until && user.reseller_until > Date.now()) {
            return '💎 Reseller';
        }
        return '👤 Member';
    } catch (e) { return '👤 Member'; }
}

async function notifyChannelPurchase(data) {
    if (!global.notipChannel) return;
    try {
        const { userId, uName, keterangan, nomor, refId, harga_jual, finalStatus, finalSn, kategori, finalMsg } = data;
        const roleLabel = await getRoleLabel(userId);
        const maskedUserId = maskSensitiveData(String(userId));
        const rawRef = refId ? String(refId) : '-';
        const maskedPhone = maskSensitiveData(String(nomor || ''));
        const date = formatDateTimeWIB();
        
        const statusEmoji = { SUCCESS: '✅', PENDING: '⏳', FAILED: '❌' }[finalStatus] || 'ℹ️';
        const statusText = finalStatus === 'PENDING' ? 'DALAM PROSES' : finalStatus;
        const kategoriLabel = {
            pln: '⚡ Token PLN',
            game: '🎮 TopUp Game',
            kuota: '📶 Paket Kuota',
            pulsa: '📱 Pulsa',
            masaaktif: '⌛ Masa Aktif'
        }[kategori] || '🛒 Pembelian';
        
        let text = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `${statusEmoji} <b>NOTIP PEMBELIAN ${statusText}</b>\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `📦 <b>Kategori :</b> ${kategoriLabel}\n`;
        text += `👤 <b>User :</b> ${uName}\n`;
        text += `🆔 <b>ID :</b> <code>${maskedUserId}</code>\n`;
        text += `👑 <b>Role :</b> ${roleLabel}\n`;
        text += `📦 <b>Produk :</b> ${escapeHtml(keterangan)}\n`;
        text += `🎯 <b>Tujuan :</b> <code>${maskedPhone}</code>\n`;
        text += `💵 <b>Harga :</b> ${formatRupiah(harga_jual)}\n`;
        text += `🧾 <b>Ref :</b> <code>${escapeHtml(rawRef)}</code>\n`;
        text += `📊 <b>Status :</b> <b>${statusEmoji} ${statusText}</b>\n`;
        text += `📅 <b>Waktu :</b> ${date}\n`;
        
        if (finalStatus === 'SUCCESS' && finalSn) {
            if (kategori === 'pln') {
                text += `🔑 <b>Token pln :</b> <code>${maskTokenPLN(finalSn)}</code>\n`;
            } else if (kategori === 'game') {
                text += `🔢 <b>SN :</b> <code>${maskSensitiveData(finalSn, 4, 3)}</code>\n`;
            }
        }
        
        if (finalStatus === 'FAILED' && finalMsg) {
            const shortMsg = finalMsg.length > 80 ? finalMsg.substring(0, 80) + '...' : finalMsg;
            text += `📝 <b>Catatan :</b> <i>${escapeHtml(shortMsg)}</i>\n`;
        }
        
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `<i>🤖 Diproses otomatis oleh sistem</i>\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
        
        // 🧾 TOMBOL CETAK STRUK DI NOTIP CHANNEL
        let strukKb = [];
        if (refId) strukKb.push([PBTN('🧾 Cetak Struk', `struk:p_${refId}`)]);
        await notifyChannel(text, strukKb.length ? { reply_markup: { inline_keyboard: strukKb } } : {});
    } catch (e) {
        console.error('[NOTIP CHANNEL PURCHASE] Error:', e.message);
    }
}

async function notifyChannelTopup(data) {
    if (!global.notipChannel) return;
    try {
        const { userId, uName, amount, type, refId, status, saldoAkhir, fee, totalBayar } = data;
        const roleLabel = await getRoleLabel(userId);
        const maskedUserId = maskSensitiveData(String(userId));
        const rawRef = refId ? String(refId) : '-';
        const date = formatDateTimeWIB();
        
        const statusEmoji = {
            'pending': '⏳',
            'paid': '✅',
            'success': '✅',
            'expired': '❌',
            'cancelled': '🚫',
            'rejected': '❌',
            'process': '⏳'
        }[status?.toLowerCase()] || 'ℹ️';
        
        const statusText = {
            'pending': 'MENUNGGU PEMBAYARAN',
            'paid': 'PEMBAYARAN BERHASIL',
            'success': 'TOPUP BERHASIL',
            'expired': 'PEMBAYARAN KEDALUWARSA',
            'cancelled': 'PEMBAYARAN DIBATALKAN',
            'rejected': 'TOPUP DITOLAK',
            'process': 'PROSES TOPUP'
        }[status?.toLowerCase()] || status?.toUpperCase() || 'UNKNOWN';
        
        const typeLabel = '🤖 QRIS Otomatis';
        
        let text = `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `${statusEmoji} <b>NOTIP TOPUP SALDO</b>\n`;
        text += `${statusEmoji} <b>${statusText}</b>\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `💳 <b>Metode :</b> ${typeLabel}\n`;
        text += `👤 <b>User :</b> ${uName}\n`;
        text += `🆔 <b>ID :</b> <code>${maskedUserId}</code>\n`;
        text += `👑 <b>Role :</b> ${roleLabel}\n`;
        text += `💰 <b>Nominal :</b> ${formatRupiah(amount)}\n`;
        
        if (fee !== undefined && fee !== null) {
            text += `💸 <b>Biaya :</b> ${formatRupiah(fee)}\n`;
        }
        if (totalBayar !== undefined && totalBayar !== null) {
            text += `💵 <b>Total :</b> ${formatRupiah(totalBayar)}\n`;
        }
        if (saldoAkhir !== undefined && saldoAkhir !== null) {
            text += `💼 <b>Saldo :</b> ${formatRupiah(saldoAkhir)}\n`;
        }
        
        text += `🧾 <b>Ref :</b> <code>${escapeHtml(rawRef)}</code>\n`;
        text += `📊 <b>Status :</b> <b>${statusEmoji} ${statusText}</b>\n`;
        text += `📅 <b>Waktu :</b> ${date}\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
        text += `<i>🤖 Diproses otomatis oleh sistem</i>\n`;
        text += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;
        
        // 🧾 TOMBOL CETAK STRUK DI NOTIP CHANNEL
        let strukKbTopup = [];
        if (rawRef && rawRef !== '-') strukKbTopup.push([PBTN('🧾 Cetak Struk', `struk:t_${rawRef}`)]);
        await notifyChannel(text, strukKbTopup.length ? { reply_markup: { inline_keyboard: strukKbTopup } } : {});
    } catch (e) {
        console.error('[NOTIP CHANNEL TOPUP] Error:', e.message);
    }
}

    return { notifyAdmins, notifyChannel, getRoleLabel, notifyChannelPurchase, notifyChannelTopup };
};
