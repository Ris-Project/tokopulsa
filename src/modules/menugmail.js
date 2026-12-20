// ==========================================================
// 🧭 SUB-MODUL MENU GMAIL — modules/menugmail.js
// ==========================================================
// [SPLIT v4.0] Dipisahkan dari modul induknya (byte-per-byte kecuali
// rename mekanis yang tercantum di bawah — perilaku 100% identik).
// Berisi TAMPILAN MENU modul GMAIL:
//   - mainMenu         : TOMBOL KEYBOARD menu utama user (ala bot buyer)
//   - adminPanelText   : teks panel admin (uptime, VPS, reward, saldo sistem)
//   - adminPanelMainKb : keyboard panel admin
//
// [RENAME MEKANIS] sama seperti notipgmail.js: REGISTER_REWARD /
// REFERRAL_REWARD / MIN_WITHDRAWAL diakses via getter S.* (live).
// Dependensi di-inject lewat objek D dari modul induk.
// ==========================================================
module.exports = function initMenuGmailModule(D) {
    const {
        S,
        Markup,
        ADMIN_ID,
        SEP,
        db,
        formatRupiah,
        getBotUptimeInfo,
        getCurrentDateTimeInfo,
        getVpsCountdownText,
    } = D;

// ==========================================================
// [v9.20 TOMBOL KEYBOARD] mainMenu — menu utama Gmail kini TOMBOL KEYBOARD
// ==========================================================
// Permintaan user: "tombol gmail samakan seperti bot buyer jadi tombol
// keyboard". Jadi menu utama Gmail TIDAK lagi pakai tombol inline (tempel
// di bawah pesan), tapi REPLY KEYBOARD persis gaya bot buyer:
//   Markup.keyboard([...]).resize(true)  -> tombol nempel di keyboard HP.
// Aturan penting supaya semua fitur tetap jalan:
//   • TEKS tombol WAJIB PERSIS sama dengan registrasi regMenuHandler()
//     di modules/gmail.js (bot.hears) — klik tombol = kirim teks = handler
//     jalan. Jangan ganti teks di sini tanpa ganti di gmail.js (dan
//     sebaliknya).
//   • Layout 2 kolom rapi seperti keyboard bot buyer, tombol terakhir
//     full-row: admin = 🛠️ Admin Panel, user biasa = 💬 Live Chat Admin.
//   • Menu admin panel & submenu lain TETAP inline (persis bot buyer:
//     keyboard-nya menu utama saja, panel admin tetap tombol di pesan).
// ==========================================================
function mainMenu(userId = null) {
    // 🟩 [v9.74] TOMBOL BERWARNA (ala INCA STORE): primary = biru,
    // success = hijau, danger = merah. TEKS tombol TIDAK diubah — wajib
    // persis sama dengan regMenuHandler()/bot.hears() di modules/gmail.js
    // (klik tombol = kirim teks).
    const kb = [
        // [LAYOUT v9.20.2] '📧 Setor Akun Gmail' = 1 tombol full-row sendirian
        // (menu utama/fitur utama), permintaan user. Emoji 📧 (GMAIL) premium.
        [{ text: '📧 Setor Akun Gmail', style: 'success' }],
        [{ text: '💸 Withdraw', style: 'success' }, { text: '👤 My Account', style: 'primary' }],
        [{ text: '📜 Riwayat WD', style: 'primary' }, { text: '📜 Riwayat Setor', style: 'primary' }],
        // [LAYOUT v9.20.2] '👥 Ajak teman' dipindah ke baris '📜 Rules'
        // (1 baris = 2 tombol), permintaan user.
        [{ text: '📜 Rules', style: 'primary' }, { text: '👥 Ajak teman', style: 'success' }],
        // [REFACTOR MULTI-2-BOT] Tombol '🏠 Menu Utama (Hub)' DIHAPUS —
        // menu ini SEKARANG adalah menu utamanya (bot utama = bot Gmail murni).
        // [REFACTOR MENU] Tombol '📢 Info Channel' DIHAPUS (permintaan user —
        //     sama seperti bot buyer yang tidak punya tombol info channel).
    ];
    // ── DANGER: live chat & admin (full-row terakhir, gaya bot buyer) ──
    if (userId !== ADMIN_ID) kb.push([{ text: '💬 Live Chat Admin', style: 'primary' }]);
    if (userId === ADMIN_ID) kb.push([{ text: '🛠️ Admin Panel', style: 'danger' }]);
    return Markup.keyboard(kb).resize(true);
}

function adminPanelText() {
    const dt = getCurrentDateTimeInfo();
    const uptime = getBotUptimeInfo();
    // ⚡ [TUNING] COUNT user di-cache 60 dtk (anti full-scan tabel users
    //    tiap panel admin dibuka — sama dengan getTotalUsersCached modul induk)
    let totalUsers;
    try {
        const __now = Date.now();
        if (!global.__totalUsersCacheMenu || (__now - global.__totalUsersCacheMenu.ts) > 60000) {
            const row = db.prepare(`SELECT COUNT(*) as total FROM users`).get();
            global.__totalUsersCacheMenu = { val: (row && row.total) || 0, ts: __now };
        }
        totalUsers = { total: global.__totalUsersCacheMenu.val };
    } catch (e) { totalUsers = { total: 0 }; }
    const vpsCountdownText = getVpsCountdownText();
    
    let text = `${SEP}\n🛠️ <b>ADMIN PANEL</b>\n\n`;
    text += `👋 <b>Halo, Admin!</b>\n`;
    text += `🤖 <b>Selamat datang di Bot Gmail</b>\n\n`;
    text += `🤖 <b>Versi Bot saat ini: ${global.getBotVersionHtml ? global.getBotVersionHtml() : 'v9.19'}</b>\n\n`;
    text += `🕒 <b>Waktu Hari Ini: ${dt.timeStr} Wib</b>\n`;
    text += `📅 <b>Hari: ${dt.dateStr}</b>\n`;
    text += `⏱️ <b>Bot Uptime: ${uptime.text}</b>\n\n`;
    if (vpsCountdownText) text += `${vpsCountdownText.trim()}\n\n`;
    text += `📊 <b>Statistik Komunitas</b>\n`;
    text += `👥 <b>Pengguna Bot: ${totalUsers.total} orang</b>\n`;
    // 📊 [STAT GMAIL] total akun Gmail yang telah dibuat/disetorkan user
    let totalGmailDibuat = 0;
    try { totalGmailDibuat = db.prepare(`SELECT COUNT(*) AS c FROM emails`).get().c || 0; } catch (e) {}
    text += `📧 <b>Total Gmail Dibuat: ${totalGmailDibuat} akun</b>\n\n`;
    text += `💵 <b>Rate Saat Ini</b>\n`;
    text += `📝 <b>Reward Gmail: ${formatRupiah(S.registerReward)} / akun</b>\n`;
    text += `👥 <b>Reward Referral: ${formatRupiah(S.referralReward)} / teman</b>\n`;
    text += `📉 <b>Min. Penarikan: ${formatRupiah(S.minWd)}</b>\n\n`;
    text += `📋 <b>Pilih kategori menu:</b>\n`;
    text += `${SEP}`;
    return text;
}

function adminPanelMainKb() {
    // [v3.5] Panel Admin Gmail: pakai style primary/success/danger
    // + grid 2 kolom rapi (SATU BARIS = SATU STYLE), konsisten
    // dengan menu utama Gmail & pola panel admin VPN:
    //   primary = manajemen konten & sistem
    //   success = manajemen uang/saldo
    //   danger  = kontrol bot & navigasi kembali
    return Markup.inlineKeyboard([
        // ── PRIMARY: manajemen konten & sistem ──
        [{ text: '📦 Manajemen Gmail', callback_data: 'ap:gmail', style: 'primary' }, { text: '📋 Manajemen Task', callback_data: 'ap:task', style: 'primary' }],
        [{ text: '🖼️ Manajemen Banner', callback_data: 'ap:banner', style: 'primary' }, { text: '👥 Manajemen Referral', callback_data: 'ap:referral', style: 'primary' }],
        [{ text: '🖥️ Set Exp VPS', callback_data: 'ap:vps', style: 'primary' }, { text: '📡 OKEConnect API', callback_data: 'ap:okec', style: 'primary' }],
        [{ text: '🕌 Adzan Otomatis', callback_data: 'ap:adzan', style: 'primary' }, { text: '📊 Statistik', callback_data: 'ap:stat', style: 'primary' }], // [v7.1] '📊 Statistik & Backup' -> '📊 Statistik' (backup dihapus, pindah ke ADMIN BOT UTAMA)
        // 🟩 [REQ-OWNER] Panel Web Freelance kini lewat TOMBOL (bukan command
        //    /webpanel) — callback 'fgw:menu' ditangani modules/freelanceweb.js
        [{ text: '🌐 Panel Web Freelance', callback_data: 'fgw:menu', style: 'primary' }],
        // ── SUCCESS: manajemen uang & saldo ──
        [{ text: '💰 Manajemen Saldo User', callback_data: 'ap:saldo', style: 'success' }, { text: '🌐 Setoran Web & Bot', callback_data: 'ap:setoran', style: 'success' }],
        [{ text: '⚙️ Reward & Withdrawal', callback_data: 'ap:reward', style: 'success' }, { text: '💸 Manajemen Withdrawal', callback_data: 'ap:wd', style: 'success' }],
        // ── DANGER: kontrol bot & navigasi ──
        [{ text: '🔒 Kontrol Bot', callback_data: 'ap:bot', style: 'danger' }],
        // [MULTI-2-BOT] Pusat kendali bot utama: Global Backup/Restore,
        // Set Auto Backup, ON/OFF MENU, Tema Menu, Edit Seting.json & Buyer.
        [{ text: '🛠️ Admin Bot Utama', callback_data: 'botutama_menu', style: 'danger' }],
        [{ text: '🏠 Menu Utama', callback_data: 'back_to_main', style: 'danger' }]
    ]);
}

    return { mainMenu, adminPanelText, adminPanelMainKb };
};
