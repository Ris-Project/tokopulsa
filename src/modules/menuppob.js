// ==========================================================
// 🧭 SUB-MODUL MENU PPOB — modules/menuppob.js
// ==========================================================
// [SPLIT v4.0] Dipisahkan dari modul induknya (byte-per-byte kecuali
// rename mekanis yang tercantum di bawah — perilaku 100% identik).
// Berisi TAMPILAN MENU modul PPOB:
//   - sendMainMenu   : menu utama user (saldo, tombol kategori, dll)
//   - showAdminPanel : panel admin PPOB (statistik, tombol administrasi)
// Dependensi di-inject lewat objek D dari modul induk.
//
// 🟩 [v9.80] TOMBOL KEYBOARD PPOB — SEMUA tombol menu kini REPLY KEYBOARD
//   berwarna (keyboard nempel di bawah layar HP, persis seperti bot Gmail:
//   hijau/success • biru/primary • merah/danger), BUKAN lagi inline keyboard.
//   Menu utama & panel admin dibagi PER HALAMAN — kalau kebanyakan tombol
//   dipindah ke halaman berikut dgn tombol "➡️ Next" (req-owner 2026-12-06).
//   Klik tombol reply keyboard = kirim teks → dirouting oleh router v9.80
//   di modules/ppob.js (bot.on('text')) ke aksi yang sama dgn callback lama.
// ==========================================================
module.exports = function initMenuPpobModule(D) {
    const {
        PBTN,
        // 🟩 [v9.74] TOMBOL BERWARNA — SBTN (hijau/success) & DBTN (merah/danger)
        // diterima dari modul induk; fallback aman kalau tidak dikirim.
        SBTN = (text, callback_data) => ({ text, callback_data, style: 'success' }),
        DBTN = (text, callback_data) => ({ text, callback_data, style: 'danger' }),
        // 🧩 [FIX] URLBTN belum diterima dari modul induk → ReferenceError:
        //    URLBTN is not defined — tombol "🧩 Sewa Script Tunneling" &
        //    "💼 Freelance Akun Gmail" bikin menu error. Kini diterima dari D,
        //    dengan fallback aman (tombol URL standar Telegram) kalau induk
        //    tidak mengirimnya.
        URLBTN = (text, url) => ({ text, url }),
        // 🟩 [v9.80] HELPER REPLY KEYBOARD dari induk (ppob.js):
        //   RK(text, style)  -> tombol reply keyboard berwarna
        //   rkSend(...)      -> kirim pesan dgn reply keyboard (+bersih-bersih)
        //   rkSet/rkClear    -> simpan posisi layar RK per-user (untuk routing)
        RK = (text, style) => ({ text, style: style || 'primary' }),
        rkSend = null,
        rkSet = () => {},
        safeEdit,
        ctxReplyWithBanner,
        dbGet,
        escapeHtml,
        formatRupiah,
        getBotVersion,
        adminIds,
        getVpsCountdown,
        getGlobalPromoLabel,
        // 🟩 [v9.82] UPTIME BOT — info uptime (total tahan restart via
        //   checkpoint DB + uptime.json GitHub) dari modules/uptimebot.js
        getUptimeInfo = () => null,
    } = D;

// ==========================================================
// 🟩 [v9.80] PABRIK BARIS KEYBOARD MENU UTAMA PPOB
// Dipakai sendMainMenu (kirim menu) & router di ppob.js
// ('💰 Cek Saldo' menempelkan keyboard menu ke pesan saldo).
// Warna: hijau = aksi cuan/topup • biru = layanan • merah = admin.
// ==========================================================
function rkMainKeyboardRows(isAdmin, page = 1) {
    const R = RK;
    if (String(page) === '2') {
        const rows = [
            [R('🎮 TopUp Game'), R('⚡ Token PLN')],
            [R('👛 TopUp E-Wallet'), R('🧩 Sewa Script Tunneling', 'success')],
            [R('💼 Freelance Akun Gmail', 'success'), R('🧑‍💻 Chat Admin')],
        ];
        if (isAdmin) rows.push([R('🛡️ Panel Admin', 'danger')]);
        rows.push([R('⬅️ Back')]);
        return rows;
    }
    // Halaman 1 — layanan inti (paling sering dipakai di atas)
    return [
        [R('💰 Cek Saldo'), R('🧾 Riwayat')],
        [R('💳 TopUp Saldo', 'success'), R('🎁 Ajak Teman', 'success')],
        [R('🛒 Reseller'), R('📡 Beli Kuota')],
        /* 🟩 REQ-OWNER (2026-12-11 rev.6): tombol "⏳ Masa Aktif" DIPULIHKAN —
           yang dihapus hanya operator GENERIK "+MASA AKTIF"; operator
           per-operator (+MASA AKTIF XL/TRI/AXIS/INDOSAT) tetap tersedia. */
        [R('📱 Beli Pulsa'), R('⏳ Masa Aktif')],
        [R('➡️ Next')],
    ];
}

async function sendMainMenu(ctx, page = 1) {
    const isAdmin = adminIds.map(String).includes(String(ctx.from.id));
    const userName = ctx.from.username ? `@${ctx.from.username}` : escapeHtml(ctx.from.first_name || 'User');
    const userId = ctx.from.id;
    const user = await dbGet(`SELECT saldo, role, reseller_until, reseller_trx_count FROM users WHERE user_id = ?`, [userId]);
    const saldo = user?.saldo || 0;
    const userRole = user?.role || 'member';

    const showH2H = isAdmin && global.lastH2HBalance !== null && global.lastH2HBalance !== undefined;
    const h2hText = showH2H ? `\n💼 <b>Saldo H2H:</b> <code>${formatRupiah(global.lastH2HBalance)}</code>` : '';

    let roleLine = '';
    if (isAdmin) {
        roleLine = `\n👑 <b>Role:</b> Admin`;
    } else {
        if (userRole === 'reseller' && user?.reseller_until && user.reseller_until > Date.now()) {
            const remainingDays = Math.ceil((user.reseller_until - Date.now()) / (24*60*60*1000));
            roleLine = `\n💎 <b>Role:</b> Reseller • Diskon ${global.resellerDiscount}%\n📊 Trx: <b>${user.reseller_trx_count || 0}/${global.resellerMinTrx}</b> • ⏳ ${remainingDays} hari lagi`;
        } else if (userRole === 'member') {
            roleLine = `\n👤 <b>Role:</b> Member`;
        }
    }

    const botVersion = getBotVersion();
    const pageNow = String(page) === '2' ? 2 : 1;

    // 🟩 [v9.82] UPTIME BOT — total uptime lanjut walau bot restart (checkpoint
    //   DB per menit + uptime.json di-commit ke repo GitHub tiap 5 menit).
    const __up = (typeof getUptimeInfo === 'function') ? getUptimeInfo() : null;
    const uptimeLine = (__up && __up.total_human)
        ? `\n⏱️ <b>Uptime Bot:</b> <code>${escapeHtml(String(__up.total_human))}</code> `
        : '';

    let menuText = `👤 <b>Wellcome: ${userName}!</b>
🆔 <b>ID User:</b> <code>${userId}</code>${h2hText}${roleLine}

🚀 Proses cepat, otomatis & praktis
💸 Harga bersahabat • Order 24 Jam

🤖 <b>Versi Bot saat ini:</b> <code>${escapeHtml(botVersion)}</code>${uptimeLine}
👇 <b>Silakan pilih layanan yang kamu butuhkan:</b>`;
    if (pageNow === 2) menuText += `\n📄 <i>Halaman menu 2/2</i>`;

    // 🟩 [v9.80] TOMBOL KEYBOARD (reply keyboard berwarna, bukan inline lagi).
    //   Klik tombol = kirim teks → dirouting router v9.80 di ppob.js.
    rkSet(userId, { screen: 'main', page: pageNow });
    const replyMarkup = { keyboard: rkMainKeyboardRows(isAdmin, pageNow), resize_keyboard: true, is_persistent: true };
    return await ctxReplyWithBanner(ctx, menuText, { reply_markup: replyMarkup });
}

async function showAdminPanel(ctx, page = 1) {
    const bannerStatus = global.bannerCache ? '✅ Aktif' : '❌ Tidak Aktif';
    // [v7.1 HAPUS] Status 'Auto Backup' PPOB dihapus — sistem backup/restore PPOB
    // dihapus dari panel ini (diganti Global Backup di ADMIN BOT UTAMA)
    const topupExpiredStatus = `✅ ${global.topupExpiredMinutes} Menit`;
    const referralBonusStatus = `✅ ${formatRupiah(global.referralBonusAmount)}`;
    const mustJoinStatus = global.mustJoinChannel ? `✅ ${escapeHtml(global.mustJoinChannel)}` : '❌ Tidak diatur';
    const notipChannelStatus = global.notipChannel ? `✅ ${escapeHtml(global.notipChannel)}` : '❌ Tidak diatur';
    const resellerStatus = `✅ ${global.resellerDiscount}% • Topup ${formatRupiah(global.resellerMinTopup)} • Trx ${global.resellerMinTrx} • ${global.resellerDurationDays} hari`;
    const qrisOtoStatus = global.qrisOtomatisEnabled ? '🟢 ON' : '🔴 OFF';

    const userCount = await dbGet(`SELECT COUNT(*) as total FROM users`);
    const totalUsers = userCount?.total || 0;
    const trxCount = await dbGet(`SELECT COUNT(*) as total FROM transactions`);
    const totalTrx = trxCount?.total || 0;

    const pageNow = String(page) === '2' ? 2 : 1;

    let text = `🔐 <b>PANEL ADMIN</b>\n\n👥 <b>Total User:</b> ${totalUsers}\n📊 <b>Total Transaksi:</b> ${totalTrx}\n🏷️ <b>Promo Global:</b> ${getGlobalPromoLabel()}\n`;
    let btnList = [];

    if (pageNow === 1) {
        text += `\n<i>Halaman 1/2 - Menu Utama</i>`;
        btnList = [
            [PBTN('🛒 List Transaksi', 'adm:trxs'), PBTN('💳 List Topup', 'adm:list_topup')],
            [PBTN('👥 Statistik User', 'adm:stats'), PBTN('💰 Lihat Keuntungan', 'adm:profit')],
            [PBTN('💼 Cek Saldo H2H', 'adm:cekh2h'), PBTN('📈 Set Markup Harga', 'adm:markup')],
            // 🟩 FIX-IP-GONTA-GANTI: diagnosa IP egress H2H (statis via relay / gonta-ganti)
            [PBTN('🌐 Cek IP Server', 'adm:cekipegress'), PBTN('🏷️ Set Promo Harga', 'adm:promo')],
            // 🟩 FIX-IP-GONTA-GANTI v2: kelola relay IP statis langsung dari bot (tanpa deploy ulang)
            [PBTN('🔧 Relay IP Statis (H2H)', 'adm:relaymenu')],
            [PBTN('➕ Tambah Produk', 'adm:add'), PBTN('🗑️ Hapus Produk', 'adm:del')],
            [PBTN('✏️ Edit Deskripsi', 'adm:desc')],
            // 🟩 MERGE-3BOT FITUR-BARU: bersihkan operator sisa salah input produk
            //   (operator tanpa produk aktif -> user melihat "⚠️ Produk tidak tersedia.")
            [PBTN('🧹 Hapus Operator Kosong', 'adm:dellop')],
            // 🟩 REQ-OWNER (2026-12-05 v9.59): tombol "⚠️ Produk Gangguan" DIHAPUS —
            //   fitur tanda gangguan produk sudah tidak ada (semua produk normal).
            // 🟩 REQ-OWNER (2026-12-04 v3): SYNC OTOMATIS semua produk dr daftar
            //   harga OkeConnect (tambah/update harga; tanpa tanda gangguan).
            [PBTN('🔄 Sync Produk Provider', 'adm:synharga')],
            // 🟩 REQ-OWNER (2026-12-04 v9.47): sapu produk DUPLIKAT (nama+harga
            //   sama di operator sama, kode beda) — otomatis tiap boot & sync.
            [PBTN('🧹 Hapus Produk Duplikat', 'adm:dedup')],
            [PBTN('💸 Kelola Saldo User', 'adm:balance_menu'), PBTN('🚫 Blokir User', 'adm:block_menu')],
            // 🟩 WEB-SALDO: kelola saldo toko web (webkuota) langsung dari bot
            [PBTN('🌐 Saldo Web Toko', 'adm:websaldo_menu'), PBTN('📜 Mutasi Saldo Web', 'adm:websaldo_logs')],
            // 🟩 v9.72: notip "WEB DIBUKA" dimatikan (req-owner) — riwayat
            //   kunjungan tetap bisa dibuka dari Panel Admin di sini.
            [PBTN('📜 Riwayat Kunjungan Web', 'adm:kunjunganweb')],
            [PBTN('➡️ Next', 'adm:menu_2')],
            [PBTN('🔙 Menu Utama', 'back_menu')]
        ];
    } else {
        text += `📢 <b>Banner:</b> ${bannerStatus}\n⏰ <b>Expired Topup:</b> ${topupExpiredStatus}\n🎁 <b>Bonus Referral:</b> ${referralBonusStatus}\n💎 <b>Reseller:</b> ${resellerStatus}\n🔒 <b>Channel Wajib Join:</b> ${mustJoinStatus}\n📣 <b>Channel Notip:</b> ${notipChannelStatus}\n🎛️ <b>QRIS Otomatis:</b> ${qrisOtoStatus}\n`;
        const vpsCountdown = getVpsCountdown();
        // 🟩 [v9.82] UPTIME BOT di panel admin — total + sesi ini + sumber persist
        const __upAdm = (typeof getUptimeInfo === 'function') ? getUptimeInfo() : null;
        if (__upAdm && __upAdm.total_human) {
            text += `⏱️ <b>Uptime Bot:</b> ${escapeHtml(String(__upAdm.total_human))}\n`;
            text += `   ├ Sesi ini: ${escapeHtml(String(__upAdm.session_human || '-'))}\n`;
            text += `   └ 💾 ${escapeHtml(String(__upAdm.persisted || '-'))} → uptime.json (GitHub)\n`;
        }
        if (vpsCountdown.active) {
            if (vpsCountdown.expired) {
                text += `🖥️ <b>VPS Expired:</b> 🔴 EXPIRED!\n`;
            } else {
                text += `🖥️ <b>VPS Expired:</b> ${vpsCountdown.status} ${vpsCountdown.text}\n`;
            }
        } else {
            text += `🖥️ <b>VPS Expired:</b> ❌ Belum diset\n`;
        }
        text += `\n<i>Halaman 2/2 - Pengaturan & Sistem</i>`;
        btnList = [
            [PBTN('💎 Setting Reseller', 'adm:reseller_menu')],
            [PBTN('🎁 Set Bonus Referral', 'adm:referral'), PBTN('📋 List Referral', 'adm:referral_list')],
            [PBTN('📢 Set Banner', 'adm:banner'), PBTN('🏷️ Set Versi', 'adm:setversion')],
            [PBTN('⏰ Set Expired Topup', 'adm:topup'), PBTN('⏰ Set Jam Live Chat', 'adm:chat_schedule')],
            [PBTN('📢 Set Channel Wajib Join', 'adm:joinchannel'), PBTN('📣 Set Channel Notip', 'adm:notipchannel')],
            [PBTN('🎛️ ON/OFF Metode Topup', 'adm:qris_toggle')],
            [PBTN('🖥️ Set Expired VPS', 'adm:vps_menu')],
            [PBTN('📣 Broadcast Pesan', 'adm:broadcast'), PBTN('📰 Kirim Info Web', 'adm:webinfo')],
            // 🟩 TEMA-WEB v1 (DIPULIHKAN 2026-12-25): ganti TEMA HALAMAN WEB
            //   toko (10 polosan + 10 anime + 10 cewek cantik) langsung dari
            //   bot — halaman web kini hidup DI DALAM APK TokoPulsa (WebView)
            //   dan tetap bisa dibuka di browser.
            [PBTN('🎨 Tema Web Toko (30 Tema)', 'adm:temaweb')],
            // [v7.1 HAPUS] Tombol '📦 Backup DB', '📂 Restore DB' & '🔄 Auto Backup'
            // DIHAPUS dari Panel Admin PPOB — backup/restore kini TERPUSAT di
            // ADMIN BOT UTAMA (menu utama HUB): Global Backup + Restore Global.
            [PBTN('⬅️ Prev', 'adm:menu')],
            [PBTN('🔙 Menu Utama', 'back_menu')]
        ];
    }

    // 🟩 [v9.80] PANEL ADMIN jadi REPLY KEYBOARD berwarna (bukan inline lagi).
    //   Teks tombol PERSIS sama dgn sebelumnya — aksi lama tetap jalan lewat
    //   peta RK_CBDATA → dispatcher callback (rkSynthCb) di ppob.js.
    if (typeof rkSet === 'function') rkSet(ctx.from.id, { screen: 'rk_admin', page: pageNow });
    const rows = btnList.map(row => row.map(b => RK(String(b.text), b.style || 'primary')));
    if (typeof rkSend === 'function') return await rkSend(ctx, text, rows);
    // fallback super aman (tidak akan terpakai — rkSend selalu dikirim induk)
    return await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnList } });
}

    return { sendMainMenu, showAdminPanel, rkMainKeyboardRows };
};
