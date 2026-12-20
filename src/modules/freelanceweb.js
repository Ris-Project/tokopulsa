// ==========================================================
// 🌐 MODUL FREELANCE WEB — PANEL WEB GMAIL FREELANCE VIA BOT
// ----------------------------------------------------------
// 🟩 REQ-OWNER: semua aksi admin WEB FREELANCE (setoran, withdraw,
//    user, lupa password) bisa diproses LANGSUNG di bot ini —
//    TIDAK PERLU buka panel web lagi. Bersatu dengan bot Gmail.
//
// Cara kerja:
//   • Notifikasi dari web (prefix 🌐 [GMAIL FREELANCE — WEB]) kini
//     membawa TOMBOL (callback_data diawali "fgw:") — ✅ Jual /
//     🔍 Dijual / ❌ Tolak / ✅ Bayar / ❌ Tolak WD / 🔑 Reset Pass.
//   • Ketuk tombol → modul ini memanggil bridge web worker:
//       POST {WEB_URL}/botbridge?secret=...  {action, id, ...}
//     → hasil dijawab via answerCbQuery + pesan di-edit jadi
//       konfirmasi (sama rasa dengan aksi panel admin bot Gmail).
//   • Perintah /webpanel → menu lengkap: Setoran, Withdraw, User,
//     Lupa Password, Statistik web.
//   • Konfigurasi (seting.json — vars):
//       FREELANCE_WEB_URL     (default: https://freelancegmail.riswanxproject.workers.dev)
//       FREELANCE_WEB_SECRET  (default: sama dgn SETUP_SECRET web)
//   • Aman gagal: semua error ditangkap (answerCbQuery alert) —
//     bot utama TIDAK terganggu walau web sedang down.
// ==========================================================

module.exports = function initFreelanceWebModule(CTX) {
    const {
        bot, vars, Markup, ADMIN, axios,
    } = CTX;

    const TAG = '[FWEB]';
    const SEP = '✨━━━━━━━━━━━━━━━━━━━━━━━━━━━━✨';
    const ADMIN_ID = String(ADMIN || vars.GMAIL_ADMIN_ID || '');
    const WEB_URL = String(vars.FREELANCE_WEB_URL || 'https://freelancegmail.riswanxproject.workers.dev').replace(/\/+$/, '');
    const WEB_SECRET = String(vars.FREELANCE_WEB_SECRET || 'fg3fda78591748454252e217b4131cc5b2e26837ae');

    console.log(`${TAG} modul siap — panel web via bot (${WEB_URL})`);

    // ---------- guard admin ----------
    function isAdm(ctx) {
        try { return String((ctx && ctx.from && ctx.from.id) || '') === ADMIN_ID; } catch (e) { return false; }
    }

    // ---------- panggil bridge web worker ----------
    async function bridge(action, params = {}) {
        const r = await axios.post(
            `${WEB_URL}/botbridge?secret=${encodeURIComponent(WEB_SECRET)}`,
            Object.assign({ action }, params),
            { timeout: 25000, headers: { 'Content-Type': 'application/json' } }
        );
        const d = r && r.data;
        if (!d || typeof d !== 'object' || d.ok === false) {
            throw new Error((d && d.error) || 'Bridge web tidak merespons dengan benar');
        }
        return d;
    }

    // ---------- builder tombol ----------
    function kb(rows) {
        return Markup.inlineKeyboard(rows).reply_markup;
    }
    const BTN_HOME = [[{ text: '🌐 Panel Web', callback_data: 'fgw:menu' }]];

    // ---------- tampilan ----------
    function menuText() {
        return `${SEP}\n🌐 <b>PANEL WEB FREELANCE (VIA BOT)</b>\n${SEP}\n\n` +
            `Kelola <b>semua</b> hal WEB GMAIL FREELANCE langsung di sini —\ntanpa buka panel web. 🤖\n\n` +
            `📥 <b>Setoran Web</b> — Jual / Sedang Dijual / Tolak\n` +
            `💸 <b>Withdraw Web</b> — Bayar / Tolak (refund otomatis)\n` +
            `👥 <b>User Web</b> — daftar member + blokir\n` +
            `🆘 <b>Lupa Password</b> — reset password user\n` +
            `📊 <b>Statistik Web</b> — ringkasan live\n${SEP}`;
    }
    function menuKb() {
        return kb([
            [{ text: '📥 Setoran Web', callback_data: 'fgw:setorlist' }, { text: '💸 Withdraw Web', callback_data: 'fgw:wdlist' }],
            [{ text: '👥 User Web', callback_data: 'fgw:userlist' }, { text: '🆘 Lupa Password', callback_data: 'fgw:lplist' }],
            [{ text: '📊 Statistik Web', callback_data: 'fgw:stats' }],
            [{ text: '🔄 Refresh', callback_data: 'fgw:menu' }],
        ]);
    }

    function statusLabel(s) {
        return ({ Active: '🟢 Active', Pending: '⏳ Menunggu Pemeriksaan', Checking: '🔍 Sedang Dijual',
                 Approved: '✅ Sudah Terjual', SoldBuyer: '✅ Sudah Terjual', GaransiHold: '🛡️ Terjual (Garansi)',
                 Rejected: '❌ Rejected' })[s] || s;
    }
    function rupiah(n) { return 'Rp ' + Number(n || 0).toLocaleString('id-ID'); }

    // ---------- daftar-daftar ----------
    async function setorListText() {
        const d = await bridge('setoran.list');
        const items = d.items || [];
        if (!items.length) return { text: `${SEP}\n📥 <b>SETORAN WEB</b>\n${SEP}\n\n✅ Tidak ada setoran yang menunggu diproses.\nSemua sudah bersih. 🎉\n${SEP}`, kb: menuKb() };
        let rows = [];
        let t = `${SEP}\n📥 <b>SETORAN WEB — PERLU DIPROSES</b>\n${SEP}\n\n`;
        for (const it of items) {
            t += `🆔 <b>#${it.id}</b> | Task: <code>${it.task_id || '-'}</code>\n` +
                 `📧 <code>${it.email}</code>\n` +
                 `👤 ${it.worker_name} | ${statusLabel(it.task_status)}\n\n`;
            rows.push([
                { text: `✅ Jual #${it.id}`, callback_data: `fgw:st:${it.id}:Approved` },
                { text: '🔍', callback_data: `fgw:st:${it.id}:Checking` },
                { text: '❌', callback_data: `fgw:st:${it.id}:Rejected` },
            ]);
        }
        rows.push([{ text: '🌐 Panel Web', callback_data: 'fgw:menu' }]);
        return { text: t + SEP, kb: kb(rows) };
    }

    async function wdListText() {
        const d = await bridge('wd.list');
        const items = (d.items || []).filter((w) => w.status === 'pending');
        const done = (d.items || []).filter((w) => w.status !== 'pending').slice(0, 5);
        const rows = [];
        let t = `${SEP}\n💸 <b>WITHDRAW WEB</b>\n${SEP}\n`;
        if (!items.length) t += `\n✅ Tidak ada WD pending.\n`;
        for (const w of items) {
            t += `\n🧾 <b>WD #${w.id}</b> — ${rupiah(w.amount)}\n👤 ${w.user_name}\n💳 ${w.payment}\n`;
            rows.push([
                { text: `✅ Bayar #${w.id}`, callback_data: `fgw:wd:${w.id}:paid` },
                { text: `❌ Tolak #${w.id}`, callback_data: `fgw:wd:${w.id}:rejected` },
            ]);
        }
        if (done.length) {
            t += `\n⏪ Terakhir diproses:\n`;
            for (const w of done) t += `${w.status === 'paid' ? '✅' : '❌'} #${w.id} ${rupiah(w.amount)} (${w.status})\n`;
        }
        t += SEP;
        rows.push([{ text: '🌐 Panel Web', callback_data: 'fgw:menu' }]);
        return { text: t, kb: kb(rows) };
    }

    async function userListText() {
        const d = await bridge('user.list');
        const items = d.items || [];
        const rows = [];
        let t = `${SEP}\n👥 <b>USER WEB (terbaru)</b>\n${SEP}\n\n`;
        if (!items.length) t += `Belum ada user web.\n`;
        for (const u of items) {
            t += `#${u.id} <b>${u.name}</b> (${u.phone})\n` +
                 `💰 ${rupiah(u.balance)} | ${u.is_blocked ? '🚫 diblokir' : '✅ aktif'}${u.tg_verified ? ' | 🔔 TG terhubung' : ''}\n\n`;
            rows.push([{ text: u.is_blocked ? `✅ Buka #${u.id}` : `🚫 Blokir #${u.id}`, callback_data: `fgw:ub:${u.id}:${u.is_blocked ? 0 : 1}` }]);
        }
        rows.push([{ text: '🌐 Panel Web', callback_data: 'fgw:menu' }]);
        return { text: t + SEP, kb: kb(rows) };
    }

    async function lupaListText() {
        const d = await bridge('lupa.list');
        const items = d.items || [];
        const rows = [];
        let t = `${SEP}\n🆘 <b>LUPA PASSWORD (WEB)</b>\n${SEP}\n\n`;
        if (!items.length) t += `Tidak ada permintaan reset password.\n`;
        for (const l of items) {
            t += `#${l.id} 👤 ${l.user_name}\n📱 ${l.phone}\n🕒 ${String(l.created_at || '').replace('T', ' ').slice(0, 16)} UTC\n\n`;
            rows.push([{ text: `🔑 Reset Pass #${l.id}`, callback_data: `fgw:lp:${l.id}:reset` }]);
        }
        rows.push([{ text: '🌐 Panel Web', callback_data: 'fgw:menu' }]);
        return { text: t + SEP, kb: kb(rows) };
    }

    async function statsText() {
        const d = await bridge('stats');
        const w = d.web || {};
        const b = (d.botStats && d.botStats.ok) ? d.botStats : null;
        let t = `${SEP}\n📊 <b>STATISTIK WEB FREELANCE</b>\n${SEP}\n\n` +
            `👥 User web: <b>${w.users || 0}</b>\n` +
            `💰 Total saldo user: <b>${rupiah(w.saldo_total)}</b>\n` +
            `📦 Stok available: <b>${w.stock_available || 0}</b>\n` +
            `🟢 Tugas aktif: <b>${w.task_active || 0}</b>\n` +
            `⏳ Setoran pending: <b>${w.setoran_pending || 0}</b>\n` +
            `✅ Setoran terjual: <b>${w.setoran_sold || 0}</b>\n` +
            `❌ Rejected: <b>${w.setoran_rejected || 0}</b>\n` +
            `🛡️ Escrow garansi aktif: <b>${w.hold_now || 0}</b>\n` +
            `💸 WD pending: <b>${w.wd_pending || 0}</b>\n` +
            `🆘 Lupa password open: <b>${w.lupapass_open || 0}</b>\n`;
        if (b) {
            t += `\n🤖 <b>Data Bot (live):</b>\n📦 Stok bot: ${b.bot_gmail_available} | 📧 Total: ${b.bot_gmail_total} | ✅ Terjual: ${b.bot_gmail_sold}\n`;
        }
        t += SEP;
        return { text: t, kb: menuKb() };
    }

    // ---------- editor pesan aman (callback) ----------
    async function editOrSend(ctx, text, replyMarkup) {
        try {
            await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: replyMarkup, disable_web_page_preview: true });
        } catch (e) {
            try { await ctx.reply(text, { parse_mode: 'HTML', reply_markup: replyMarkup, disable_web_page_preview: true }); } catch (e2) {}
        }
    }

    // ==========================================================
    // 📋 /webpanel — buka panel web dari bot
    // ==========================================================
    bot.command('webpanel', async (ctx) => {
        try {
            if (!isAdm(ctx)) return;
            await ctx.reply(menuText(), { parse_mode: 'HTML', reply_markup: menuKb(), disable_web_page_preview: true });
        } catch (e) { console.error(TAG, 'webpanel error:', (e && e.message) || e); }
    });

    // ==========================================================
    // 🎯 Semua tombol fgw:* — dari notifikasi web & panel /webpanel
    // ==========================================================
    bot.action(/^fgw:/, async (ctx) => {
        if (!isAdm(ctx)) { try { return await ctx.answerCbQuery('🚫 Khusus admin.', { show_alert: true }); } catch (e) {} return; }
        const data = String(ctx.callbackQuery && ctx.callbackQuery.data || '');
        const p = data.split(':');            // fgw:<kind>:<id>:<arg>
        const kind = p[1] || '';
        const id = parseInt(p[2], 10) || 0;
        const arg = p.slice(3).join(':');

        try {
            // ---------- navigasi ----------
            if (kind === 'menu') {
                await ctx.answerCbQuery();
                return await editOrSend(ctx, menuText(), menuKb());
            }
            if (kind === 'setorlist' || kind === 'wdlist' || kind === 'userlist' || kind === 'lplist' || kind === 'stats') {
                await ctx.answerCbQuery('⏳ Memuat…');
                const map = { setorlist: setorListText, wdlist: wdListText, userlist: userListText, lplist: lupaListText, stats: statsText };
                const v = await map[kind]();
                return await editOrSend(ctx, v.text, v.kb);
            }

            // ---------- aksi status setoran ----------
            if (kind === 'st') {
                const STATUS_TXT = { Approved: '✅ Jual', Checking: '🔍 Sedang Dijual', Rejected: '❌ Tolak', Pending: '⏳ Pending' };
                try { await ctx.answerCbQuery('⏳ Memproses…'); } catch (e) {}
                if (!STATUS_TXT[arg]) throw new Error('Aksi tidak dikenal');
                const r = await bridge('setoran.status', { id, status: arg });
                const soldTxt = (arg === 'Approved' || arg === 'SoldBuyer' || arg === 'GaransiHold')
                    ? `\n💵 Reward escrow ${60} menit (auto cair)` : '';
                const txt = `${SEP}\n${r.emoji} <b>SETORAN WEB DIPROSES (VIA BOT)</b>\n${SEP}\n\n` +
                    `🆔 Task: <code>${r.task_id}</code>\n📧 <code>${r.email}</code>\n👤 Worker: ${r.worker}\n` +
                    `📆 Status baru: <b>${statusLabel(r.status)}</b>${soldTxt}\n\n✅ User otomatis dinotifikasi.`;
                return await editOrSend(ctx, txt, kb(BTN_HOME));
            }

            // ---------- aksi withdraw ----------
            if (kind === 'wd') {
                try { await ctx.answerCbQuery('⏳ Memproses…'); } catch (e) {}
                if (arg !== 'paid' && arg !== 'rejected') throw new Error('Aksi WD tidak dikenal');
                const r = await bridge('wd.status', { id, action2: arg });
                const txt = arg === 'paid'
                    ? `${SEP}\n✅ <b>WD #${r.id} DIBAYAR (VIA BOT)</b>\n${SEP}\n\n💵 ${rupiah(r.amount)}\n💳 ${r.payment}\n\n🎉 User otomatis dinotifikasi.`
                    : `${SEP}\n❌ <b>WD #${r.id} DITOLAK (VIA BOT)</b>\n${SEP}\n\n💵 ${rupiah(r.amount)} refund ke saldo user\n💰 Saldo user: ${rupiah(r.refunded)}\n\n✅ User otomatis dinotifikasi.`;
                return await editOrSend(ctx, txt, kb(BTN_HOME));
            }

            // ---------- blokir / buka user ----------
            if (kind === 'ub') {
                try { await ctx.answerCbQuery('⏳ Memproses…'); } catch (e) {}
                const r = await bridge('user.block', { id, blocked: Number(arg) ? 1 : 0 });
                await ctx.answerCbQuery(r.blocked ? `🚫 ${r.name} diblokir` : `✅ ${r.name} dibuka`);
                const v = await userListText();
                return await editOrSend(ctx, v.text, v.kb);
            }

            // ---------- reset password ----------
            if (kind === 'lp') {
                if (arg !== 'reset') throw new Error('Aksi tidak dikenal');
                const r = await bridge('lupa.reset', { id });
                try { await ctx.answerCbQuery(`🔑 Password baru ${r.name}: ${r.new_pass}`, { show_alert: true }); } catch (e) {}
                const v = await lupaListText();
                return await editOrSend(ctx, v.text, v.kb);
            }

            try { await ctx.answerCbQuery('❓ Perintah tidak dikenal', { show_alert: true }); } catch (e) {}
        } catch (e) {
            const msg = String((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || e);
            console.error(TAG, `aksi ${data} gagal:`, msg);
            try { await ctx.answerCbQuery(`❌ ${msg.slice(0, 180)}`, { show_alert: true }); } catch (e2) {}
        }
    });
};
