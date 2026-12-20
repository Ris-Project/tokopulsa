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
//   • 🛒 SINKRON STOK DIJUAL (baru): akun web yang di-mark "🔍 Sedang Dijual"
//     ditarik otomatis tiap ~1 menit → masuk DB bot dgn task_status 'Checking'
//     → LANGSUNG bisa dibeli pembeli di BOT BUYER. Kalau terjual di bot-buyer,
//     worker freelancegmail men-sinkron balik status + escrow reward otomatis
//     (baca dump databaseglobal.json).
//   • Konfigurasi (seting.json — vars):
//       FREELANCE_WEB_URL     (default: https://buatgmail.hasilkancuan.my.id)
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
    const WEB_URL = String(vars.FREELANCE_WEB_URL || 'https://buatgmail.hasilkancuan.my.id').replace(/\/+$/, '');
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

    // ==========================================================
    // 🛒 SINKRON STOK DIJUAL WEB → BOT-BUYER (jembatan dua arah)
    // ----------------------------------------------------------
    // Alur:
    //   1. Worker web → admin (web/bot) menandai setoran "🔍 Sedang Dijual"
    //      (task_status 'Checking') di web worker freelancegmail.
    //   2. PULLER ini (cron per menit + interval) memanggil bridge
    //      {action:'stok.dijual'} → ambil daftar akun Checking.
    //   3. Akun di-upsert ke DB bot (tabel emails, task_status 'Checking')
    //      → stok jualan BOT BUYER otomatis nambah (bot-buyer menjual
    //      persis email dgn task_status 'Checking').
    //   4. Pembeli bayar di bot-buyer → task_status 'SoldBuyer' → dump
    //      GitHub → worker web sinkron balik → reward worker escrow cair.
    //   5. Akun dibatalkan di web (Rejected / dijual manual) → bridge
    //      mengirim daftar 'revoked' → baris dihapus dari DB bot
    //      (kecuali sudah dibeli/terjual di bot).
    // Aman: baris bot yang sudah Approved/SoldBuyer/GaransiHold/BuyerPending
    // TIDAK pernah diubah/dihapus — penjualan berjalan tidak terganggu.
    // ==========================================================
    const SOLD_BOT = ['Approved', 'SoldBuyer', 'GaransiHold'];
    const KEEP_BOT = new Set([...SOLD_BOT, 'BuyerPending', 'Rejected', 'Active', 'Pending']);
    let __pullBusyUntil = 0, __pullLast = 0, __pullDb = null;
    let __lastErr = { msg: '', at: 0 };

    // 🔍 state diagnosa in-memory — dibaca via endpoint /fweb-diag (tanpa DB)
    try {
        globalThis.__FWEB_STATE = {
            loaded_at: new Date().toISOString(),
            attempts: 0, last_attempt: '', last_result: '', last_error: '',
            bridge_ok: 0, applied_total: 0,
        };
    } catch (e) {}
    function fwebMark(patch) {
        try { Object.assign(globalThis.__FWEB_STATE || (globalThis.__FWEB_STATE = {}), patch); } catch (e) {}
    }

    function pullDb() {
        if (!__pullDb) {
            // 🟩 pakai require biasa (alias esbuild → shim) — PERSIS gmail.js.
            let Database = null, via = '';
            try { Database = require('better-sqlite3'); via = 'require'; } catch (eR) {
                try { Database = CTX.require('better-sqlite3'); via = 'CTX.require'; } catch (eC) {
                    throw new Error('better-sqlite3 tidak bisa di-require (require: ' + String(eR && eR.message || eR).slice(0, 120) + ' | CTX.require: ' + String(eC && eC.message || eC).slice(0, 120) + ')');
                }
            }
            fwebMark({ db_via: via });
            __pullDb = new Database('database.db');
        }
        return __pullDb;
    }

    async function pullStokDijual() {
        const now = Date.now();
        if (now < __pullBusyUntil) { fwebMark({ last_skip: 'busy s/d ' + new Date(__pullBusyUntil).toISOString() }); return { skipped: 'busy' }; }
        if (now - __pullLast < 55 * 1000) { fwebMark({ last_skip: 'throttle 55s' }); return { skipped: 'throttle' }; }
        __pullLast = now;
        __pullBusyUntil = now + 40 * 1000;   // 🛡️ busy window MANDIRI (auto clear)
        fwebMark({ attempts: ((globalThis.__FWEB_STATE || {}).attempts || 0) + 1, last_attempt: new Date().toISOString() });
        try {
            const d = await bridge('stok.dijual');
            fwebMark({ bridge_ok: ((globalThis.__FWEB_STATE || {}).bridge_ok || 0) + 1, last_items: (d.items || []).length, last_revoked: (d.revoked || []).length });
            const items = d.items || [];
            const revoked = d.revoked || [];
            if (!items.length && !revoked.length) { fwebMark({ last_result: 'kosong — tidak ada akun dijual' }); return { ok: true, empty: true }; }
            const db = pullDb();
            let added = 0, updated = 0, removed = 0, skipped = 0;
            const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
            for (const it of items) {
                const email = String(it.email || '').toLowerCase().trim();
                if (!email || !it.password) continue;
                try {
                    const row = db.prepare(`SELECT id, task_status, status, password, first_name, last_name, birth_year FROM emails WHERE email = ?`).get(email);
                    if (row) {
                        // 🛡️ jangan ganggu baris bot yang sedang/sudah berjalan
                        if (KEEP_BOT.has(String(row.task_status || ''))) { skipped++; continue; }
                        // 🛡️ ANTI-SPAM: baris sudah 'Checking' + 'used' & data
                        //     identik (password/nama/tahun sama persis) = BENAR2
                        //     tidak ada perubahan → JANGAN di-UPDATE & jangan
                        //     dihitung 'Diperbarui'. Tanpa ini pull tiap 60 detik
                        //     selalu menghitung update yang sama → notif
                        //     "STOK WEB MASUK BOT-BUYER" spam tiap menit.
                        const same = String(row.task_status || '') === 'Checking' &&
                                     String(row.status || '') === 'used' &&
                                     String(row.password || '') === String(it.password) &&
                                     String(row.first_name || '') === String(it.first_name || '') &&
                                     String(row.last_name || '') === String(it.last_name || '') &&
                                     String(row.birth_year || '') === String(it.birth_year || '');
                        if (same) { skipped++; continue; }
                        db.prepare(`UPDATE emails SET task_status = 'Checking', status = 'used', password = ?, first_name = ?, last_name = ?, birth_year = ? WHERE id = ?`)
                          .run(String(it.password), String(it.first_name || ''), String(it.last_name || ''), String(it.birth_year || ''), row.id);
                        updated++;
                    } else {
                        db.prepare(`INSERT INTO emails (task_id, email, password, first_name, last_name, birth_year, status, task_status, created_at)
                                    VALUES (?, ?, ?, ?, ?, ?, 'used', 'Checking', ?)`)
                          .run(String(it.task_id || ('WEB#' + it.id)), email, String(it.password),
                               String(it.first_name || ''), String(it.last_name || ''), String(it.birth_year || ''), nowStr);
                        added++;
                    }
                } catch (e1) { console.error(TAG, 'stok.dijual apply gagal:', (e1 && e1.message) || e1); }
            }
            for (const it of revoked) {
                const email = String(it.email || '').toLowerCase().trim();
                if (!email) continue;
                try {
                    const row = db.prepare(`SELECT id, task_status FROM emails WHERE email = ?`).get(email);
                    const ts = String(row && row.task_status || '');
                    if (row && !SOLD_BOT.includes(ts) && ts !== 'BuyerPending') {
                        db.prepare(`DELETE FROM emails WHERE id = ?`).run(row.id);
                        removed++;
                    }
                } catch (e2) { console.error(TAG, 'stok.dijual revoke gagal:', (e2 && e2.message) || e2); }
            }
            if (added || updated || removed) {
                fwebMark({ applied_total: ((globalThis.__FWEB_STATE || {}).applied_total || 0) + added + updated + removed, last_result: `+${added} ~${updated} -${removed} skip${skipped}` });
                console.log(TAG, `stok dijual web → bot-buyer: +${added} baru, ${updated} update, -${removed} hapus, ${skipped} skip`);
                // 📋 catat status di DB (terlihat di dump databaseglobal.json →
                //     mudah dipantau/diagnosa dari mana saja)
                try {
                    db.prepare(`INSERT INTO settings (key, value) VALUES ('fweb_last_pull', ?)
                                ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
                      .run(new Date().toISOString() + ` | +${added} ~${updated} -${removed} skip${skipped}`);
                } catch (e3b) {}
                try {
                    await bot.telegram.sendMessage(ADMIN_ID,
                        `${SEP}\n🛒 <b>STOK WEB MASUK BOT-BUYER</b>\n${SEP}\n\n` +
                        `➕ Akun baru dijual: <b>${added}</b>\n♻️ Diperbarui: ${updated}\n🗑️ Dihapus dari stok jualan: ${removed}\n\n` +
                        (items.length ? `📧 Terbaru: <code>${items[0].email}</code>\n\n` : '') +
                        `🤖 Pembeli bisa langsung beli di Bot Buyer.\n💵 Terjual → reward worker web otomatis escrow.`,
                        { parse_mode: 'HTML', disable_web_page_preview: true });
                } catch (e3) {}
                // dorong dump GitHub cepat supaya worker web langsung tahu
                try { if (typeof globalThis.__GITHUBSYNC_PUSH === 'function') await Promise.resolve(globalThis.__GITHUBSYNC_PUSH('stok-dijual-web')); } catch (e4) {}
            }
        } catch (e) {
            const msg = String((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || e);
            console.error(TAG, 'pullStokDijual gagal (dibiarkan, coba lagi):', msg);
            fwebMark({ last_error: new Date().toISOString() + ' | ' + msg.slice(0, 300) });
            // 📋 catat juga error terakhir di DB (diagnosa via dump) — dedupe
            if (msg !== __lastErr.msg || (Date.now() - __lastErr.at) > 10 * 60 * 1000) {
                __lastErr = { msg, at: Date.now() };
                try {
                    const db = pullDb();
                    db.prepare(`INSERT INTO settings (key, value) VALUES ('fweb_last_error', ?)
                                ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
                      .run(new Date().toISOString() + ' | ' + msg.slice(0, 200));
                } catch (e5) { fwebMark({ db_error: String(e5 && e5.message || e5).slice(0, 200) }); }
            }
            return { ok: false, error: msg.slice(0, 200) };
        } finally {
            __pullBusyUntil = 0;
        }
    }

    // ==========================================================
    // 💸 WITHDRAW WEB OTOMATIS (OkeConnect) — sama seperti bot Gmail
    // ----------------------------------------------------------
    // Alur: web user ajukan WD → worker tandai 'auto_queued' → bot menarik
    // via bridge {action:'wd.auto'} → transfer DANA via OkeConnect H2H
    // (transport relay-aware, persis helper gmail.js) → hasil dilaporkan
    // ke worker via {action:'wd.auto.result'} → web update status + refund
    // otomatis bila gagal. Tombol admin ✅/❌ di notifikasi tetap jadi cadangan.
    // ==========================================================
    let __okecMod = null;
    function okeConnect() {
        if (__okecMod) return __okecMod;
        try { __okecMod = require('../okeconnect'); } catch (e) { __okecMod = null; }
        if (!__okecMod || typeof __okecMod.transferDana !== 'function') {
            // fallback — replika persis helper gmail.js (relay-aware via shim https)
            const HTTPS = CTX.https;
            const H2H = String(CTX.OKEC_H2H_URL || '');
            const MID = CTX.OKEC_MEMBER_ID, PIN = CTX.OKEC_PIN, PASS = CTX.OKEC_PASSWORD;
            __okecMod = {
                async transferDana(number, amount, refId) {
                    try {
                        if (!MID || !PIN || !PASS) return { success: false, message: 'OkeConnect belum dikonfigurasi', raw: '', trxId: '' };
                        const base = String(H2H || 'https://h2h.okeconnect.com/trx').replace(/\/+$/, '');
                        const ref = String(refId || '').replace(/\D/g, '') || String(Date.now());
                        const amountNum = Math.floor(Number(amount) || 0);
                        let url;
                        if (amountNum >= 10000) {
                            // Open denom resmi (docs): product=BBSDN&dest=..&qty=<nominal>
                            url = `${base}?product=BBSDN&dest=${encodeURIComponent(number)}&qty=${amountNum}&refID=${encodeURIComponent(ref)}&memberID=${encodeURIComponent(MID)}&pin=${encodeURIComponent(PIN)}&password=${encodeURIComponent(PASS)}`;
                        } else {
                            const produk = 'D' + (amountNum / 1000);
                            url = `${base}?product=${encodeURIComponent(produk)}&dest=${encodeURIComponent(number)}&refID=${encodeURIComponent(ref)}&memberID=${encodeURIComponent(MID)}&pin=${encodeURIComponent(PIN)}&password=${encodeURIComponent(PASS)}`;
                        }
                        const raw = await new Promise((resolve, reject) => {
                            try {
                                const u = new URL(url);
                                const req = HTTPS.request({
                                    hostname: u.hostname, port: u.port || 443,
                                    path: u.pathname + u.search, method: 'GET', timeout: 60000,
                                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'text/plain' },
                                }, (r2) => {
                                    let d2 = '';
                                    r2.on('data', (c) => { d2 += c; });
                                    r2.on('end', () => resolve(d2));
                                });
                                req.on('error', reject);
                                req.on('timeout', () => { try { req.destroy(); } catch (e2) {} reject(new Error('timeout 60000ms (H2H)')); });
                                req.end();
                            } catch (e) { reject(e); }
                        });
                        const upper = String(raw).toUpperCase();
                        const fail = /\bGAGAL\b|\bFAILED\b/.test(upper);
                        const ok = !fail && (/\bSUKSES\b/.test(upper) || /\bSUCCESS\b/.test(upper) || /\bBERHASIL\b/.test(upper) || /AKAN\s+DIPROSES/.test(upper));
                        const trxId = (String(raw).match(/T#(\w+)/i) || [])[1] || (String(raw).match(/SN(?:\/Ref)?[\s:=\/]*([A-Z0-9\-\.]{4,})/i) || [])[1] || ref;
                        return { success: ok, message: raw, raw, trxId, status: ok ? ((/AKAN\s+DIPROSES/.test(upper) && !/\bSUKSES\b/.test(upper)) ? 'PENDING' : 'SUCCESS') : 'FAILED' };
                    } catch (e) { return { success: false, message: e.message, raw: '', trxId: '' }; }
                },
            };
        }
        return __okecMod;
    }

    async function processWdAuto(item) {
        const wdId = item.id, amount = Number(item.amount) || 0, paymentRaw = String(item.payment || '');
        try {
            const nomorMatch = paymentRaw.match(/(\+?62|0)8\d{6,13}/);
            if (!nomorMatch) {
                await bridge('wd.auto.result', { id: wdId, ok: false, reason: 'Nomor DANA tujuan tidak valid' });
                try { await bot.telegram.sendMessage(ADMIN_ID,
                    `${SEP}\n❌ <b>WD WEB #${wdId} DITOLAK OTOMATIS</b>\n\n👤 ${item.user_name}\n💵 ${amount}\n💳 ${paymentRaw}\n📝 Nomor DANA tidak valid — saldo user dikembalikan otomatis.`,
                    { parse_mode: 'HTML', disable_web_page_preview: true }); } catch (e) {}
                return;
            }
            const refId = `WDW${wdId}_${Date.now()}`;
            try { await bot.telegram.sendMessage(ADMIN_ID,
                `${SEP}\n⏳ <b>MEMPROSES WD WEB #${wdId} (OTOMATIS)</b>\n\n👤 ${item.user_name}\n💰 Total: ${amount}\n💳 Tujuan: ${paymentRaw}\n\n📡 Memanggil OKEConnect API…`,
                { parse_mode: 'HTML', disable_web_page_preview: true }); } catch (e) {}
            const response = await okeConnect().transferDana(nomorMatch[0], amount, refId);
            let reported = false;
            try {
                await bridge('wd.auto.result', { id: wdId, ok: !!response.success, raw: String(response.raw || '').slice(0, 200), trxId: response.trxId || '', refId, reason: response.success ? '' : String(response.message || 'Transfer otomatis gagal').slice(0, 140) });
                reported = true;
            } catch (eR) {
                console.error(TAG, `laporan hasil WD #${wdId} gagal dikirim ke web:`, (eR && eR.message) || eR);
            }
            if (response.success) {
                try { await bot.telegram.sendMessage(ADMIN_ID,
                    `${SEP}\n✅ <b>WD WEB #${wdId} DIBAYAR OTOMATIS</b>\n\n👤 ${item.user_name}\n💰 ${amount} → ${paymentRaw}\n📝 TrxID: ${response.trxId || '-'}${reported ? '' : '\n⚠️ Web gagal diupdate — proses manual lewat tombol ✅/❌ bila perlu'}`,
                    { parse_mode: 'HTML', disable_web_page_preview: true }); } catch (e) {}
            } else {
                try { await bot.telegram.sendMessage(ADMIN_ID,
                    `${SEP}\n❌ <b>WD WEB #${wdId} GAGAL OTOMATIS</b>\n\n👤 ${item.user_name}\n💰 ${amount} → ${paymentRaw}\n📝 Saldo user direfund otomatis.\n📝 Raw: ${String(response.message || '').slice(0, 120)}`,
                    { parse_mode: 'HTML', disable_web_page_preview: true }); } catch (e) {}
            }
        } catch (e) {
            try { await bridge('wd.auto.result', { id: wdId, ok: false, reason: 'Error: ' + String(e && e.message || e).slice(0, 120) }); } catch (e2) {}
        }
    }

    async function pullWdAuto() {
        try {
            const d = await bridge('wd.auto');
            const items = d.items || [];
            if (!items.length) return;
            fwebMark({ last_wd: items.length, wd_total: ((globalThis.__FWEB_STATE || {}).wd_total || 0) + items.length });
            for (const it of items) {
                await processWdAuto(it);
            }
        } catch (e) {
            const msg = String((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || e);
            fwebMark({ wd_error: new Date().toISOString() + ' | ' + msg.slice(0, 200) });
        }
    }

    // Daftarkan ke cron tick per menit (shims/worker-entry.js runTick) —
    // dibungkus Promise.race 20 dtk: puller TIDAK PERNAH boleh menggantung
    // rantai tick cron (pelajaran: tick beku total saat bridge menggantung).
    try {
        globalThis.__CF_TICK_FWEB = function () {
            return Promise.race([
                Promise.all([
                    Promise.resolve(pullStokDijual()).catch(() => {}),
                    Promise.resolve(pullWdAuto()).catch(() => {}),
                ]),
                new Promise((res) => setTimeout(() => res({ timeout: 20 }), 20 * 1000)),
            ]);
        };
    } catch (e) {}
    // Cadangan utk mode panel/Node: interval sendiri
    try { setInterval(() => {
        Promise.resolve(pullStokDijual()).catch(() => {});
        Promise.resolve(pullWdAuto()).catch(() => {});
    }, 60 * 1000); } catch (e) {}
};
