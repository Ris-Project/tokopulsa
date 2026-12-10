// ==========================================================
// 💳 SUB-MODUL DEPOSIT/TOPUP PPOB (DOR — CASAKU QRIS) — modules/depositppob.js
// ==========================================================
// [SPLIT v5.0] Dipisahkan VERBATIM dari modul induk (byte-per-byte).
// Berisi SELURUH mesin topup/deposit saldo modul PPOB:
//   - casakuRequest / detectPaymentStatusCasaku / generateCasakuQris /
//     checkCasakuPaymentStatus / cancelCasakuPayment : klien API Casaku
//   - formatCountdown / buildQrCaptionWithCountdown /
//     updatePaymentCountdownMessage  : caption QRIS dengan countdown
//   - successDeposit           : masukkan saldo + struk + referral/reseller
//   - processDeposit           : buat tagihan QRIS (prefix DOR, ref pendek)
//   - checkAndPromoteReseller  : promo otomatis reseller saat topup
//   - setSaldoRefunded         : penanda refund transaksi
//   - buildStrukTopup          : render struk topup
//   - loadPendingDeposits      : muat deposit pending dari DB saat boot
//   - setInterval countdown + checker pembayaran + webhook Casaku (push)
// Cabang router dor_topup_direct_ / dor_batal_topup_ tetap di ppob.js dan
// memanggil delegator (pola sama dengan depositotp.js).
// Dependensi di-inject lewat objek D dari modul induk.
// ==========================================================
module.exports = function initDepositPpobModule(D) {
    const {
        bot,
        casakuWebhookHandlers,
        CASAKU_LICENSE_KEY,
        CASAKU_QRIS_ID,
        // 🟩 MERGE-3BOT: kredensial APIQris (fallback gateway topup PPOB)
        APIQRIS_API_KEY,
        APIQRIS_PRIVATE_KEY,
        APIQRIS_MERCHANT_CODE,
        https,
        DBTN,
        PBTN,
        SBTN,
        dbGet,
        dbRun,
        dbAll,
        escapeHtml,
        formatRupiah,
        maskSensitiveData,
        notifyAdmins,
        notifyChannelTopup,
        getExpiredWarning,
        makeShortRef,
        smartAwaitQueue,
        smartAwaitLock,
        ctxReplyWithBanner,
        safeAsync,
        telegramSendMessageWithBanner,
    } = D;

function casakuRequest(endpoint, payload) {
    return new Promise((resolve, reject) => {
        const data = JSON.stringify(payload);
        const options = { hostname: 'api.casaku.id', path: endpoint, method: 'POST', headers: { 'Content-Type': 'application/json', 'x-license-key': CASAKU_LICENSE_KEY, 'Content-Length': Buffer.byteLength(data) } };
        const req = https.request(options, (res) => { let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(new Error("Invalid JSON from Casaku")); } }); });
        req.on('error', reject);
        req.setTimeout(15000, () => { req.destroy(); reject(new Error('Casaku Timeout')); });
        req.write(data); req.end();
    });
}

function detectPaymentStatusCasaku(res) {
    const status = String(res?.data?.status || res?.data?.data?.status || res?.data?.message || res?.message || '').toLowerCase();
    if (status.includes('paid') || status.includes('success') || status.includes('lunas') || status.includes('settlement') || status.includes('capture')) return 'paid';
    if (status.includes('expired') || status.includes('cancel') || status.includes('failed')) return 'expired';
    return 'pending';
}

async function generateCasakuQris(amount) { return await casakuRequest('/api/generate/qris', { id: CASAKU_QRIS_ID, amount: amount, useUniqueCode: true, packageIds: ["id.qiospay.android"], expiredInMinutes: global.topupExpiredMinutes, prefix: "DOR" }); }

async function checkCasakuPaymentStatus(trxId) { try { if (!trxId) return 'pending'; const res = await casakuRequest('/api/generate/check-status', { transactionId: trxId }); return detectPaymentStatusCasaku(res); } catch (err) { return 'pending'; } }

async function cancelCasakuPayment(trxId) { try { return await casakuRequest('/api/generate/cancel-status', { transactionId: trxId }); } catch (e) { return null; } }

// ==========================================================
// 🟩 MERGE-3BOT: GATEWAY TOPUP PPOB — CASAKU dulu, fallback APIQRIS
// ----------------------------------------------------------
// Casaku dipakai BILA CASAKU_LICENSE_KEY & CASAKU_QRIS_ID sudah diisi
// (dan bukan placeholder). Kalau tidak, otomatis pakai API QRIS (APIQris,
// app.apiqris.com — kredensial sama dengan bot buyer) sehingga topup PPOB
// langsung JALAN tanpa perlu mengisi kredensial Casaku baru.
// ==========================================================
const __PLACEHOLDER_RE = /^(MASUKAN_|PLACEHOLDER|ISI_)/i;
function payGateway() {
    try {
        const ck = String(CASAKU_LICENSE_KEY || '').trim();
        const cq = String(CASAKU_QRIS_ID || '').trim();
        if (ck && cq && !__PLACEHOLDER_RE.test(ck) && !__PLACEHOLDER_RE.test(cq)) return 'casaku';
    } catch (e) {}
    try {
        if (String(APIQRIS_API_KEY || '').trim()) return 'apiqris';
    } catch (e) {}
    return null;
}
const APIQRIS_HOST = 'app.apiqris.com';
const APIQRIS_BASE_PATH = '/v1';
function apiqrisRequest(apiPath, payload = null, method = 'POST') {
    return new Promise((resolve, reject) => {
        const apiKey = String(APIQRIS_API_KEY || '').trim();
        if (!apiKey) return reject(new Error('API Key APIQris belum diatur'));
        const data = (payload && method === 'POST') ? JSON.stringify(payload) : null;
        const options = {
            hostname: APIQRIS_HOST,
            path: APIQRIS_BASE_PATH + apiPath,
            method: method,
            headers: {
                'Accept': 'application/json',
                'Authorization': 'Bearer ' + apiKey,
                'x-api-key': apiKey,
                'User-Agent': 'BotPpob-Merge3/1.0 (apiqris)',
            }
        };
        if (data) {
            options.headers['Content-Type'] = 'application/json';
            options.headers['Content-Length'] = Buffer.byteLength(data);
        }
        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    if (res.statusCode >= 400) {
                        const msg = (parsed && (parsed.message || (parsed.error && (parsed.error.message || parsed.error)))) || ('HTTP ' + res.statusCode);
                        const err = new Error(msg); err.data = parsed; err.statusCode = res.statusCode;
                        return reject(err);
                    }
                    resolve(parsed);
                } catch (e) { reject(new Error(`Respons bukan JSON dari APIQris (HTTP ${res.statusCode})`)); }
            });
        });
        req.on('error', reject);
        req.setTimeout(25000, () => { req.destroy(); reject(new Error('APIQris Timeout')); });
        if (data) req.write(data);
        req.end();
    });
}
function detectPaymentStatusApiqris(res) {
    let s = '';
    if (res && typeof res.status === 'string') s = res.status.toLowerCase();
    else if (res && res.data && typeof res.data.status === 'string') s = res.data.status.toLowerCase();
    if (s === 'paid' || s === 'succeeded' || s === 'success' || s === 'settlement' || s === 'settled' || s === 'completed' || s === 'lunas' || s === 'true') return 'paid';
    if (s === 'expired' || s.includes('cancel') || s.includes('expire') || s === 'failed' || s === 'void' || s === 'refunded') return 'expired';
    return 'pending';
}
async function generateApiqrisQris(amount, orderId) {
    const res = await apiqrisRequest('/invoices', { amount: Math.round(Number(amount) || 0), order_id: String(orderId) });
    const d = (res && res.data && typeof res.data === 'object') ? res.data : (res || {});
    if (!d || !d.id || d.status === 'failed') throw new Error((res && (res.message || res.error)) || 'Respons APIQris tidak lengkap');
    return { trxId: String(d.id), qrString: String(d.qris_content || ''), qrImage: String(d.qr_image_url || ''), total: Number(d.total_amount ?? amount), expiresAtApi: d.expires_at || null };
}
async function checkApiqrisPaymentStatus(trxId) {
    try {
        if (!trxId) return 'pending';
        const res = await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)), null, 'GET');
        return detectPaymentStatusApiqris(res);
    } catch (err) { return 'pending'; }
}
async function cancelApiqrisPayment(trxId) {
    try { if (!trxId) return null; return await apiqrisRequest('/invoices/' + encodeURIComponent(String(trxId)) + '/cancel', null, 'POST'); } catch (e) { return null; }
}
// Pemilih fungsi per gateway utk 1 tagihan pending (data.gateway dari DB)
function gwCheckStatus(trxId, gateway) { return (gateway === 'apiqris') ? checkApiqrisPaymentStatus(trxId) : checkCasakuPaymentStatus(trxId); }
function gwCancel(trxId, gateway) { return (gateway === 'apiqris') ? cancelApiqrisPayment(trxId) : cancelCasakuPayment(trxId); }

function formatCountdown(ms) { if (ms <= 0) return '00:00'; const totalSec = Math.floor(ms / 1000); const min = Math.floor(totalSec / 60); const sec = totalSec % 60; return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`; }

// 🟩 FIX-QRIS-1: parser nominal yang TERTANAM di payload QRIS (standar EMVCo,
//   tag "54" = Transaction Amount). Gateway dengan fitur "unique code"
//   (Casaku useUniqueCode:true) MENAMBAH angka unik ke nominal di dalam QR,
//   sehingga aplikasi pembayaran (DANA/GoPay/dll) meminta nominal BERBEDA
//   dari "Total Bayar" yang ditampilkan bot/web (contoh: bot tulis Rp10.440,
//   DANA menagih Rp10.627 → user bingung "kok jadi segitu?"). Dengan membaca
//   tag 54, total yang ditampilkan = nominal yang BENAR-BENAR ditagihkan saat
//   scan. Fungsi ini hanya MEMBACA payload QR — perilaku pembayaran gateway
//   (matching via transactionId) tidak diubah sama sekali.
function qrisEmbeddedAmount(qrString) {
    try {
        const s = String(qrString || '').trim();
        // Payload EMVCo mengandung CRC hex (tag 63, bisa ada huruf A-F)
        // → jangan filter "numerik semua"; validasi cukup lewat TLV walk.
        if (!s || s.length < 20) return null;
        let i = 0;
        while (i + 4 <= s.length) {
            const tag = s.slice(i, i + 2);
            const len = parseInt(s.slice(i + 2, i + 4), 10);
            if (!/^[0-9]{2}$/.test(tag) || isNaN(len) || len < 0 || i + 4 + len > s.length) return null;
            const val = s.slice(i + 4, i + 4 + len);
            if (tag === '54') {
                const n = parseFloat(val);
                return (isNaN(n) || n <= 0) ? null : Math.round(n);
            }
            i += 4 + len;
        }
        return null;
    } catch (e) { return null; }
}

function buildQrCaptionWithCountdown(requestedAmount, randomAdminFee, totalAmount, expiresAt, username) {
    const now = Date.now(); const remainingMs = Math.max(0, expiresAt - now); const countdown = formatCountdown(remainingMs); const warning = getExpiredWarning(remainingMs); const remainingMin = Math.ceil(remainingMs / 60000);
    const totalTime = global.topupExpiredMinutes * 60 * 1000; const progressPercent = Math.round((remainingMs / totalTime) * 100); const filledBars = Math.round(progressPercent / 10); const progressBar = '█'.repeat(filledBars) + '░'.repeat(10 - filledBars);
    return `💳 <b>METODE PEMBAYARAN QRIS</b> 💳\n ━━━━━━━━━━━━━━━━━━━━━━━\n💰 <b>Nominal Top Up:</b> Rp${requestedAmount.toLocaleString('id-ID')}\n🤖 <b>Biaya Admin:</b> Rp${randomAdminFee.toLocaleString('id-ID')}\n💵 <b>Total Bayar:</b> Rp${totalAmount.toLocaleString('id-ID')}\n ━━━━━━━━━━━━━━━━━━━━━━━\n⏳ <b>COUNTDOWN TIMER</b> ⏰\n ${warning.emoji} <b>SISA WAKTU: ${countdown}</b> ${warning.color}\n📊 <code>${progressBar}</code> ${progressPercent}%\n📅 <b>Sisa:</b> ~${remainingMin} menit lagi\n ━━━━━━━━━━━━━━━━━━━━━━━\n🚨 <b>${warning.text}</b>\n ━━━━━━━━━━━━━━━━━━━━━━━\n✅ <b>Saldo yang masuk = Nominal Top Up</b>\n✅ <b>Bayar sesuai Total Bayar (Rp${totalAmount.toLocaleString('id-ID')})</b>\n⚡ <b>Pembayaran Cepat & Otomatis</b>\n🔒 <b>Transaksi Aman & Terpercaya</b>\n ━━━━━━━━━━━━━━━━━━━━━━━\n📲 <b>Silakan Scan QRIS di Atas</b>\n🚫 <b>Jangan Membayar Dengan Nominal Berbeda</b>\n ━━━━━━━━━━━━━━━━━━━━━━━\n🎉 <b>Setelah Pembayaran Berhasil</b>\n💼 <b>Saldo Akan Diproses Otomatis (Cepat)</b>\n ━━━━━━━━━━━━━━━━━━━━━━━`;
}

async function updatePaymentCountdownMessage(depositData) {
    try {
        if (!depositData || !depositData.qrMessageId || !depositData.userId || !depositData.expiresAt) return false;
        const now = Date.now(); const remainingMs = depositData.expiresAt - now; if (remainingMs <= 0) return false;
        const lastUpdate = global.lastCountdownUpdate.get(depositData.trxId) || 0; if (now - lastUpdate < 25000) return false;
        if (!global.dorPendingDeposits[depositData.trxId]) return false;
        const newCaption = buildQrCaptionWithCountdown(depositData.originalAmount, depositData.fee, depositData.amount, depositData.expiresAt, depositData.username);
        let qrKb = [[DBTN('❌ Batal Topup', `dor_batal_topup_${depositData.trxId}`)]];
        await bot.telegram.editMessageCaption(depositData.userId, depositData.qrMessageId, undefined, newCaption, { parse_mode: 'HTML', reply_markup: { inline_keyboard: qrKb } });
        global.lastCountdownUpdate.set(depositData.trxId, now); return true;
    } catch (e) { return false; }
}

async function successDeposit(userId, amount, refId, method, msgId) {
    return smartAwaitQueue(`success_deposit_${userId}`, async () => {
        await dbRun(`UPDATE users SET saldo = saldo + ? WHERE user_id = ?`, [amount, userId]);
        await checkAndPromoteReseller(userId, amount);
        if (msgId) await bot.telegram.deleteMessage(userId, msgId).catch(() => {});
        const user = await dbGet(`SELECT username, first_name, saldo FROM users WHERE user_id = ?`, [userId]);
        const uName = user?.username ? `@${user.username}` : escapeHtml(user?.first_name || 'User');
        const msg = `🎉 <b>TOPUP SUKSES</b> 🎉\n\n💸 <b>Jumlah:</b> Rp${amount.toLocaleString('id-ID')}\n💼 <b>Saldo Sekarang:</b> Rp${(user?.saldo || 0).toLocaleString('id-ID')}\n\n🚀 Saldo siap digunakan!`;
        let kb = [[PBTN('🔙 Menu Utama', 'back_menu')]];
        await telegramSendMessageWithBanner(userId, msg, { reply_markup: { inline_keyboard: kb } }).catch(() => {});
        await notifyAdmins(`✅ <b>TOPUP USER SUKSES</b>\n\n👤 User: ${uName} (<code>${userId}</code>)\n💰 Nominal: ${formatRupiah(amount)}\n💼 Saldo User: ${formatRupiah(user?.saldo || 0)}\n🧾 Ref: <code>${refId}</code>`, {}, `struk:t_${refId}`).catch(() => {});
        
        // ✅ NOTIP KE CHANNEL - TOPUP BERHASIL
        await notifyChannelTopup({
            userId,
            uName,
            amount,
            type: method === 'QRIS Casaku' ? 'otomatis' : 'manual',
            refId,
            status: 'success',
            saldoAkhir: user?.saldo || 0
        });
    });
}

async function processDeposit(ctx, amount) {
    // 🟩 MERGE-3BOT: gateway dinamis (Casaku bila diisi, fallback APIQris)
    const __gw = payGateway();
    if (!__gw) return ctxReplyWithBanner(ctx, `❌ Sistem TopUp belum dikonfigurasi (isi APIQris/Casaku).`);
    const loadingMsg = await ctxReplyWithBanner(ctx, `⏳ Membuat Pembayaran...`);
    try {
        // 🟩 FITUR-OWNER (FIX-7): biaya admin (kode unik QRIS) Rp250-Rp500
        //   (permintaan owner: sebelumnya Rp50-Rp200, awalnya Rp1-Rp50).
        //   Rentang lebih lebar mengurangi bentrokan total antar topup
        //   nominal sama yang berlangsung bersamaan.
        const randomAdminFee = Math.floor(Math.random() * 251) + 250;
        const finalAmount = amount + randomAdminFee;
        const expiresAt = Date.now() + (global.topupExpiredMinutes * 60 * 1000);
        let trxId, qrisString, gatewayLabel;
        if (__gw === 'apiqris') {
            const shortRefPre = makeShortRef();
            const resAq = await generateApiqrisQris(finalAmount, shortRefPre);
            trxId = resAq.trxId; qrisString = resAq.qrString; gatewayLabel = 'QRIS APIQris';
            if (!trxId || !qrisString) throw new Error('QRIS/TrxId APIQris tidak ditemukan.');
        } else {
            const casakuResponse = await generateCasakuQris(finalAmount);
            if (!casakuResponse || casakuResponse.status !== 200 || !casakuResponse.data?.qr_string) throw new Error('Response Casaku invalid');
            const resData = casakuResponse.data;
            trxId = resData.transactionId || resData.trx_id || resData.id;
            qrisString = resData.qr_string || resData.qris || resData.qr;
            gatewayLabel = 'QRIS Casaku';
            if (!trxId || !qrisString) throw new Error('QRIS/TrxId tidak ditemukan.');
        }
        // 🟩 FIX-QRIS-1: total yang DITAMPILKAN = nominal yang tertanam di QR
        //   (termasuk kode unik gateway). Biaya admin di caption/DB dihitung ulang
        //   = selisih ke nominal, jadi "Nominal + Biaya Admin = Total Bayar" =
        //   persis yang diminta aplikasi saat scan. Saldo yang dikredit tetap
        //   sebesar NOMINAL (original_amount) — tidak berubah.
        const __qrAmt = qrisEmbeddedAmount(qrisString);
        const finalTotal = (__qrAmt && __qrAmt > 0) ? Math.round(__qrAmt) : finalAmount;
        const realFee = Math.max(0, finalTotal - amount);
        const shortRef = makeShortRef();
        await ctx.deleteMessage(loadingMsg.message_id).catch(() => {});
        const caption = buildQrCaptionWithCountdown(amount, realFee, finalTotal, expiresAt, ctx.from.username || ctx.from.first_name || '');
        let qrKb = [[DBTN('❌ Batal', `dor_batal_topup_${trxId}`)]];
        const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=20&data=${encodeURIComponent(qrisString)}`;
        // 🟩 FIX-7: HALAMAN PAYMENT ANIME/COMIC — QR asli (560px, ECC-H,
        //   margin kecil) digabung ke template komik oleh modules/qrisimg.js
        //   (PNG decode/composite/encode murni JS, tanpa canvas).
        //   Kirim sebagai FOTO BINARY via { source } — pola yang sama &
        //   TERBUKTI di bot buyer (sendApiqrisQrisImage, shim node-fetch
        //   mem-buffer multipart). Bila langkah apa pun gagal (fetch QR,
        //   decode, upload), jatuh otomatis ke QR polos di bawah —
        //   pembayaran user TIDAK PERNAH terganggu fitur tampilan ini.
        const qrAnimeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=560x560&margin=2&ecc=H&format=png&data=${encodeURIComponent(qrisString)}`;
        let qrMsg = null;
        try {
            const __r = await fetch(qrAnimeUrl);
            if (!__r.ok) throw new Error('qrserver HTTP ' + __r.status);
            const __ct = String(__r.headers.get('content-type') || '');
            if (__ct.indexOf('image') === -1) throw new Error('bukan gambar: ' + __ct);
            // 🟩 2026-12-10: TOTAL BAYAR & BERLAKU SAMPAI otomatis "nempel"
            //   di gambar QRIS (strip bawah) — sesuai permintaan owner.
            const __qrisRp = (n) => { n = Math.round(Number(n) || 0); let s = String(n), o = ''; while (s.length > 3) { o = '.' + s.slice(-3) + o; s = s.slice(0, -3); } return 'Rp ' + (s + o); };
            const __qrisWib = (ms) => { const t = Number(ms); if (!t) return ''; const d = new Date(t + 7 * 3600 * 1000); const p = (x) => String(x).padStart(2, '0'); return p(d.getUTCDate()) + '-' + p(d.getUTCMonth() + 1) + '-' + d.getUTCFullYear() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' WIB'; };
            const __page = await require('./qrisimg').composeAnimePage(new Uint8Array(await __r.arrayBuffer()), null, { total: __qrisRp(finalTotal), expiry: __qrisWib(expiresAt) });
            qrMsg = await ctx.replyWithPhoto({ source: Buffer.from(__page), filename: 'qris-payment.png' }, { caption: caption, parse_mode: 'HTML', reply_markup: { inline_keyboard: qrKb } });
        } catch (eAnime) {
            console.log('⚠️ [QRIS-ANIME] fallback ke QR polos:', (eAnime && eAnime.message) || eAnime);
        }
        // 🟩 MERGE-3BOT FIX (Workers-safe): dulu `ctx.replyWithPhoto({ url: qrImageUrl })`
        //   -> Telegraf MENGUNDUH gambar tsb sendiri (form-data stream) — di Cloudflare
        //   Workers response.body = ReadableStream yang tidak bisa dikonsumsi
        //   form-data ("The chunk argument must be of type string or Buffer...").
        //   Kini kirim by plain URL (Telegram server yang mengambil gambar) —
        //   pola yang sama & terbukti di bot buyer (sendApiqrisQrisImage).
        if (!qrMsg) {
            try { qrMsg = await ctx.replyWithPhoto(qrImageUrl, { caption: caption, parse_mode: 'HTML', reply_markup: { inline_keyboard: qrKb } }); }
            catch (eQrUrl) {
                // fallback terakhir: kirim teks + link QRIS supaya user tetap bisa bayar
                qrMsg = await ctxReplyWithBanner(ctx, `${caption}\n\n🔗 <b>Buka QRIS di browser:</b>\n${qrImageUrl}`, { reply_markup: { inline_keyboard: qrKb } });
            }
        }
        global.lastBotMessageMap.set(ctx.from.id, qrMsg.message_id);
        await dbRun(`INSERT INTO pending_deposits (unique_code, user_id, username, amount, original_amount, fee, timestamp, expires_at, status, qr_message_id, short_ref, gateway) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [trxId, ctx.from.id, ctx.from.username || '', finalTotal, amount, realFee, Date.now(), expiresAt, 'pending', qrMsg.message_id, shortRef, __gw]);
        global.dorPendingDeposits[trxId] = { amount: finalTotal, originalAmount: amount, fee: realFee, userId: ctx.from.id, username: ctx.from.username || ctx.from.first_name || '', qrMessageId: qrMsg.message_id, timestamp: Date.now(), expiresAt: expiresAt, trxId: trxId, shortRef: shortRef, gateway: __gw };
        const uName = ctx.from.username ? `@${ctx.from.username}` : escapeHtml(ctx.from.first_name || 'User');
        await notifyAdmins(`📥 <b>PROSES TOPUP USER</b>\n\n👤 User: ${uName} (<code>${ctx.from.id}</code>)\n💰 Nominal: ${formatRupiah(amount)}\n💸 Biaya Admin: ${formatRupiah(realFee)}\n💵 Total Bayar: ${formatRupiah(finalTotal)}\n💳 Gateway: ${gatewayLabel}\n⏳ Status: Menunggu Pembayaran QRIS`, {}, `struk:t_${shortRef}`).catch(()=>{});
        
        // ✅ NOTIP KE CHANNEL - TOPUP PENDING (QRIS Otomatis)
        await notifyChannelTopup({
            userId: ctx.from.id,
            uName,
            amount,
            type: 'otomatis',
            refId: shortRef,
            status: 'pending',
            fee: realFee,
            totalBayar: finalTotal,
            saldoAkhir: null
        });
    } catch (e) {
        await ctx.deleteMessage(loadingMsg.message_id).catch(() => {});
        await ctxReplyWithBanner(ctx, `❌ Gagal membuat pembayaran: ${e.message}`).catch(() => {});
    }
}

async function checkAndPromoteReseller(userId, topupAmount) {
    try {
        if (topupAmount < global.resellerMinTopup) return false;
        const user = await dbGet(`SELECT role, reseller_until FROM users WHERE user_id = ?`, [userId]);
        if (!user) return false;
        if (user.role === 'admin') return false;
        const now = Date.now();
        const durationMs = global.resellerDurationDays * 24 * 60 * 60 * 1000;
        let newUntil;
        let isExtend = false;
        if (user.role === 'reseller' && user.reseller_until && user.reseller_until > now) {
            newUntil = user.reseller_until + durationMs;
            isExtend = true;
        } else {
            newUntil = now + durationMs;
        }
        await dbRun(`UPDATE users SET role = 'reseller', reseller_until = ?, reseller_started_at = ? WHERE user_id = ?`, [newUntil, now, userId]);
        const msg = isExtend
            ? `🎉 <b>RESELLER DIPERPANJANG!</b>\n\n💎 Status: <b>RESELLER</b>\n💰 Diskon: <b>${global.resellerDiscount}%</b>\n⏳ Berlaku sampai: <b>${new Date(newUntil).toLocaleString('id-ID')}</b>`
            : `🎉 <b>SELAMAT! ANDA MENJADI RESELLER!</b>\n\n💎 Status: <b>RESELLER</b>\n💰 Diskon: <b>${global.resellerDiscount}%</b>\n⏳ Berlaku sampai: <b>${new Date(newUntil).toLocaleString('id-ID')}</b>`;
        await telegramSendMessageWithBanner(userId, msg).catch(() => {});
        await notifyAdmins(`💎 <b>USER JADI RESELLER</b>\n\n👤 User: <code>${userId}</code>\n💰 Topup: ${formatRupiah(topupAmount)}\n📅 Berlaku sampai: ${new Date(newUntil).toLocaleString('id-ID')}${isExtend ? '\n🔄 (Perpanjangan)' : ''}`).catch(() => {});
        return true;
    } catch (e) { return false; }
}

async function setSaldoRefunded(refId, value = 1) {
    await dbRun(`UPDATE transactions SET saldo_refunded = ? WHERE ref_id = ?`, [value, refId]);
}

function buildStrukTopup(dep, showFull = false) {
    const sep = '══════════════════════════════';
    const thin = '──────────────────────────────';
    const status = dep.status || 'pending';
    const statusEmoji = { paid: '✅', success: '✅', pending: '⏳', expired: '❌', cancelled: '🚫' }[status] || 'ℹ️';
    const statusText = { paid: 'BERHASIL', success: 'BERHASIL', pending: 'MENUNGGU BAYAR', expired: 'KEDALUWARSA', cancelled: 'DIBATALKAN' }[status] || String(status).toUpperCase();
    const date = new Date(Number(dep.timestamp)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const uName = dep.username ? `@${dep.username}` : 'User';
    const refTampil = dep.short_ref || dep.unique_code;
    let s = `${sep}\n`;
    s += `       💳 STRUK TOPUP\n`;
    s += `${sep}\n`;
    s += ` Ref     : ${refTampil}\n`;
    s += ` Tanggal : ${date} WIB\n`;
    s += ` Metode  : QRIS Otomatis\n`;
    s += `${thin}\n`;
    s += ` Nominal : ${formatRupiah(dep.original_amount)}\n`;
    s += ` Biaya   : ${formatRupiah(dep.fee)}\n`;
    s += ` Total   : ${formatRupiah(dep.amount)}\n`;
    s += ` Status  : ${statusEmoji} ${statusText}\n`;
    s += `${thin}\n`;
    s += ` User    : ${uName} (${maskSensitiveData(String(dep.user_id))})\n`;
    s += `${sep}\n`;
    s += `     Terima kasih 🙏\n`;
    s += `${sep}`;
    return `<pre>${escapeHtml(s)}</pre>`;
}

async function loadPendingDeposits() {
    try {
        const rows = await dbAll(`SELECT * FROM pending_deposits WHERE status = 'pending'`);
        for (const row of rows) {
            if (row.expires_at && Date.now() > row.expires_at) { await dbRun(`UPDATE pending_deposits SET status = ? WHERE unique_code = ?`, ['expired', row.unique_code]); continue; }
            global.dorPendingDeposits[row.unique_code] = { amount: row.amount, originalAmount: row.original_amount, fee: row.fee, userId: row.user_id, username: row.username || '', qrMessageId: row.qr_message_id || null, timestamp: row.timestamp, expiresAt: row.expires_at, trxId: row.unique_code, shortRef: row.short_ref || row.unique_code, gateway: row.gateway || '' };
        }
        if (Object.keys(global.dorPendingDeposits).length > 0) console.log(`✅ Loaded ${Object.keys(global.dorPendingDeposits).length} pending deposits`);
    } catch (e) { console.error('Load pending deposits error:', e.message); }
}

// ==========================================================
// STATEMENT TOP-LEVEL IKUTAN (verbatim): registrasi tombol /
// interval / webhook di bawah dieksekusi saat sub-modul init.
// ==========================================================

casakuWebhookHandlers.push(async (trxId, isPaid, meta) => {
    if (!isPaid) return false;
    const pendingData = global.dorPendingDeposits[trxId];
    if (!pendingData) return false;
    const trxKey = `${pendingData.trxId}_${pendingData.originalAmount}`;
    if (!global.dorProcessedTransactions.has(trxKey)) {
        // 🟩 FIX v9.61 DEPOSIT DOBEL: klaim ATOMIK di DB (status 'pending'
        //   → 'paid') SEBELUM kredit. Dulu dedup cuma di memori
        //   (dorProcessedTransactions) — beda isolat Workers/proses = dedup
        //   bocor → saldo topup terkredit 2x (terus bertambah).
        const __claimDep = await dbRun(`UPDATE pending_deposits SET status = 'paid' WHERE unique_code = ? AND status = 'pending'`, [trxId]).catch(() => null);
        if (__claimDep && __claimDep.changes > 0) {
            global.dorProcessedTransactions.add(trxKey);
            smartAwaitQueue(`deposit_success_${trxKey}`, () => successDeposit(pendingData.userId, pendingData.originalAmount, pendingData.shortRef || pendingData.trxId, pendingData.gateway === 'apiqris' ? 'QRIS APIQris' : 'QRIS Casaku', pendingData.qrMessageId));
        }
        delete global.dorPendingDeposits[trxId];
    }
    return true;
});

// 🟩 MERGE-3BOT: push webhook APIQris (POST /webhook/casaku di worker-entry
//   meneruskan ke sini via global.__PPOB_CASAKU_PUSH). Tanpa push pun tagihan
//   tetap diproses oleh polling checker di bawah + cron per menit Workers.
async function __ppobApiqrisPushHandler(payload) {
    try {
        if (!payload || typeof payload !== 'object') return false;
        const event = String(payload.event || '');
        const id = String(payload.id || (payload.data && payload.data.id) || '');
        if (!id) return false;
        const status = detectPaymentStatusApiqris({ status: payload.status || (payload.data && payload.data.status) || (event.includes('paid') ? 'paid' : '') });
        const pendingData = global.dorPendingDeposits[id];
        if (!pendingData) return false;
        if (status === 'paid') {
            const trxKey = `${id}_${pendingData.originalAmount}`;
            if (!global.dorProcessedTransactions.has(trxKey)) {
                // 🟩 FIX v9.61 DEPOSIT DOBEL: klaim atomik DB dulu (lihat
                //   catatan di webhook Casaku) — hanya pemenang klaim yg kredit.
                const __claimDep = await dbRun(`UPDATE pending_deposits SET status = 'paid' WHERE unique_code = ? AND status = 'pending'`, [id]).catch(() => null);
                if (__claimDep && __claimDep.changes > 0) {
                    global.dorProcessedTransactions.add(trxKey);
                    await smartAwaitQueue(`deposit_success_${trxKey}`, () => successDeposit(pendingData.userId, pendingData.originalAmount, pendingData.shortRef || id, 'QRIS APIQris', pendingData.qrMessageId));
                }
                delete global.dorPendingDeposits[id]; global.lastCountdownUpdate.delete(id);
            }
            return true;
        }
        if (status === 'expired') {
            if (pendingData.qrMessageId) await bot.telegram.deleteMessage(pendingData.userId, pendingData.qrMessageId).catch(() => {});
            delete global.dorPendingDeposits[id]; global.lastCountdownUpdate.delete(id);
            await dbRun('UPDATE pending_deposits SET status = ? WHERE unique_code = ?', ['expired', id]).catch(() => {});
            return true;
        }
        return false;
    } catch (e) { console.error('[APIQRIS-PUSH] error:', (e && e.message) || e); return false; }
}
global.__PPOB_CASAKU_PUSH = async (kind, payload) => {
    // kind: 'casaku' -> handler casakuWebhookHandlers; 'apiqris' -> handler APIQris
    try {
        if (kind === 'apiqris') return await __ppobApiqrisPushHandler(payload);
        for (const handler of casakuWebhookHandlers) {
            const paid = await handler(String(payload && (payload.transactionId || payload.trx_id || payload.id) || ''), true, payload);
            if (paid) return true;
        }
    } catch (e) { console.error('[PPOB-PUSH] error:', (e && e.message) || e); }
    return false;
};

setInterval(() => {
    if (global.isRestoring) return;
    safeAsync(async () => {
        const pendingTrxIds = Object.keys(global.dorPendingDeposits || {});
        if (!pendingTrxIds.length) return;
        await smartAwaitLock('countdown_update', async () => {
            await Promise.allSettled(pendingTrxIds.map(async (trxId) => {
                const data = global.dorPendingDeposits[trxId];
                if (!data || !data.expiresAt) return;
                if (data.expiresAt - Date.now() <= 0) return;
                await updatePaymentCountdownMessage(data);
            }));
        });
    });
}, 30000);

// 🟩 MERGE-3BOT: checker pembayaran diberi nama + di-expose (cron Workers)
async function __ppobDepositCheckTick() {
    if (global.isRestoring) return;
    await safeAsync(async () => {
        const pending = Object.keys(global.dorPendingDeposits);
        if (!pending.length) return;
        await smartAwaitLock('deposit_check', async () => {
            await Promise.all(pending.map(async (trxId) => {
                const data = global.dorPendingDeposits[trxId];
                if (!data) return;
                if (data.expiresAt && Date.now() > data.expiresAt) {
                    if (data.qrMessageId) await bot.telegram.deleteMessage(data.userId, data.qrMessageId).catch(() => {});
                    let kb = [[SBTN('💳 TopUp Ulang', 'topup_menu')]];
                    await telegramSendMessageWithBanner(data.userId, `❌ <b>PAYMENT EXPIRED</b> ⏰\nWaktu pembayaran QRIS habis.\nSilakan topup ulang.`, { reply_markup: { inline_keyboard: kb } }).catch(() => {});
                    
                    // ✅ NOTIP KE CHANNEL - TOPUP EXPIRED
                    try {
                        const expiredUser = await dbGet(`SELECT username, first_name FROM users WHERE user_id = ?`, [data.userId]);
                        const expiredUName = expiredUser?.username ? `@${expiredUser.username}` : escapeHtml(expiredUser?.first_name || 'User');
                        await notifyChannelTopup({
                            userId: data.userId,
                            uName: expiredUName,
                            amount: data.originalAmount,
                            type: 'otomatis',
                            refId: data.shortRef || trxId,
                            status: 'expired',
                            fee: data.fee,
                            totalBayar: data.amount,
                            saldoAkhir: null
                        });
                    } catch (e) {}
                    
                    delete global.dorPendingDeposits[trxId]; global.lastCountdownUpdate.delete(trxId);
                    await dbRun('UPDATE pending_deposits SET status = ? WHERE unique_code = ?', ['expired', trxId]).catch(() => {});
                    return;
                }
                try {
                    const status = await gwCheckStatus(trxId, data.gateway);
                    if (status === 'paid') {
                        const trxKey = `${trxId}_${data.originalAmount}`;
                        if (!global.dorProcessedTransactions.has(trxKey)) {
                            // 🟩 FIX v9.61 DEPOSIT DOBEL: klaim atomik DB dulu
                            //   (pending → paid) — cegah kredit 2x lintas isolat.
                            const __claimDep = await dbRun(`UPDATE pending_deposits SET status = 'paid' WHERE unique_code = ? AND status = 'pending'`, [trxId]).catch(() => null);
                            if (__claimDep && __claimDep.changes > 0) {
                                global.dorProcessedTransactions.add(trxKey);
                                await smartAwaitQueue(`deposit_success_${trxKey}`, () => successDeposit(data.userId, data.originalAmount, data.shortRef || trxId, data.gateway === 'apiqris' ? 'QRIS APIQris' : 'QRIS Casaku', data.qrMessageId));
                            }
                            delete global.dorPendingDeposits[trxId]; global.lastCountdownUpdate.delete(trxId);
                        }
                    } else if (status === 'expired') {
                        if (data.qrMessageId) await bot.telegram.deleteMessage(data.userId, data.qrMessageId).catch(() => {});
                        await telegramSendMessageWithBanner(data.userId, `❌ <b>Pembayaran Dibatalkan/Expired</b>`, {}).catch(() => {});
                        delete global.dorPendingDeposits[trxId]; global.lastCountdownUpdate.delete(trxId);
                        await dbRun('UPDATE pending_deposits SET status = ? WHERE unique_code = ?', ['expired', trxId]).catch(() => {});
                    }
                } catch (err) {}
            }));
        });
    });
}
global.__ppobTickDepositCheck = () => Promise.resolve(__ppobDepositCheckTick()).catch(() => {});
setInterval(() => { try { __ppobDepositCheckTick(); } catch (e) {} }, 3000);

    return { casakuRequest, detectPaymentStatusCasaku, generateCasakuQris, checkCasakuPaymentStatus, cancelCasakuPayment, formatCountdown, buildQrCaptionWithCountdown, updatePaymentCountdownMessage, successDeposit, processDeposit, checkAndPromoteReseller, setSaldoRefunded, buildStrukTopup, loadPendingDeposits, payGateway, generateApiqrisQris, checkApiqrisPaymentStatus, cancelApiqrisPayment, qrisEmbeddedAmount };
};
