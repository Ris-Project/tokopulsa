// ==========================================================
// 🌐 SUB-MODUL SALDO WEB (TOKO WEBKUOTA) — modules/websaldo.js
// ==========================================================
// 🟩 WEB-SALDO: modul baru (REQ-OWNER "di bot ppob add saldo web").
// Admin bot PPOB kini bisa MENAMBAH & MENGURANGI saldo WEB (saldo akun
// toko web / webkuota — tabel web_users yang login pakai No. HP + password)
// LANGSUNG dari bot Telegram, tanpa buka database manual.
//
// Berisi:
//   - ensureInit            : siapkan tabel web_users (parity webkuota.js,
//                             idempotent) + tabel audit web_saldo_logs
//   - showWebsaldoMenu      : menu kelola saldo web (statistik + navigasi)
//   - showWebsaldoUserList  : daftar user web (paginasi 8/halaman)
//   - promptWebsaldoSearch  : mode ketik pencarian (No. HP / nama)
//   - handleWebsaldoSearchInput : proses teks pencarian admin
//   - showWebsaldoUserDetail: detail 1 user web + tombol aksi
//   - promptWebsaldoAmount  : mode ketik nominal add/sub
//   - handleWebsaldoAmountInput : proses teks nominal admin
//   - applyWebsaldo         : eksekusi add/sub (atomik) + audit log + notip
//   - showWebsaldoLogs      : riwayat mutasi (global / per user, paginasi)
//   - quickWebsaldo         : perintah cepat /websaldo <nohp> <nominal>
//                             (nominal negatif = kurangi saldo)
//
// Akses HANYA admin (dic di router adm: di modules/ppob.js & /websaldo di
// bot-ppob.js). Semua mutasi tercatat ke web_saldo_logs (WS-XXXXXX) dan
// diberitahukan ke seluruh admin via notip.
//
// Catatan DB: tabel web_users/web_saldo_logs hidup di koneksi PPOB yang
// sama (data-db/database.db) — di Workers otomatis ber-prefix "ppob_"
// oleh shim (ppob_web_users) SEJAJAR dengan yang dipakai webkuota.js.
// ==========================================================

module.exports = function initWebsaldoModule(D) {
    const {
        bot,
        adminIds,
        PBTN, DBTN, SBTN,
        dbGet, dbRun, dbAll,
        escapeHtml,
        formatRupiah,
        ctxReplyWithBanner,
        safeEdit,
        setAdminSession,
        clearAdminSession,
        showAdminPanel,
        notifyAdmins,
    } = D;

    const __WS_TAG = '[WEB-SALDO]';
    const WS_ITEMS_PER_PAGE = 8;      // daftar user web per halaman
    const WS_LOGS_PER_PAGE = 6;       // baris riwayat mutasi per halaman

    // ======================================================
    // INIT (lazily — panggilan pertama tiap handler; memoized)
    // ======================================================
    let __initPromise = null;
    async function ensureInit() {
        if (__initPromise) return __initPromise;
        __initPromise = (async () => {
            // web_users dibuat IDENTIK dengan webkuota.js (CREATE IF NOT
            // EXISTS → no-op kalau webkuota sudah membuatnya lebih dulu).
            // Tujuannya: fitur ini tetap jalan walau modul webkuota gagal load.
            // 🟩 v9.69: + kolom password_plain (password ASLI user web — tampil
            // di detail user bot & notip daftar web; login tetap pakai hash).
            await dbRun(`CREATE TABLE IF NOT EXISTS web_users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                password_plain TEXT DEFAULT '',
                name TEXT DEFAULT '',
                saldo INTEGER DEFAULT 0,
                is_blocked INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                last_login TEXT
            )`);
            // 🟩 REQ-OWNER (2026-12-06 v9.69): migrasi kolom password_plain utk DB
            //   lama (dibuat sebelum v9.69) — PRAGMA + ALTER idempotent (parity
            //   modules/ppob.js). Kolom kosong = user lama (password tidak
            //   tercatat) → tampil "(tidak tercatat)" di detail.
            try {
                const __wuCols = await dbAll(`PRAGMA table_info(web_users)`);
                if (Array.isArray(__wuCols) && __wuCols.length && !__wuCols.some((c) => c && c.name === 'password_plain')) {
                    await dbRun(`ALTER TABLE web_users ADD COLUMN password_plain TEXT DEFAULT ''`);
                    console.log(__WS_TAG, 'Kolom web_users.password_plain ditambahkan (v9.69).');
                }
            } catch (ePw) { console.warn(__WS_TAG, 'skip ALTER password_plain:', (ePw && ePw.message) || ePw); }
            // Tabel audit mutasi saldo web (khusus fitur ini)
            await dbRun(`CREATE TABLE IF NOT EXISTS web_saldo_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                web_user_id INTEGER NOT NULL,
                phone TEXT DEFAULT '',
                name TEXT DEFAULT '',
                action TEXT DEFAULT 'add',
                amount INTEGER DEFAULT 0,
                saldo_before INTEGER DEFAULT 0,
                saldo_after INTEGER DEFAULT 0,
                admin_id INTEGER DEFAULT 0,
                note TEXT DEFAULT '',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            try { await dbRun(`CREATE INDEX IF NOT EXISTS idx_web_saldo_logs_user ON web_saldo_logs (web_user_id, id)`); }
            catch (eIdx) { console.warn(__WS_TAG, 'skip idx_web_saldo_logs_user:', (eIdx && eIdx.message) || eIdx); }
        })().catch(e => { __initPromise = null; throw e; });
        return __initPromise;
    }

    // ======================================================
    // UTIL
    // ======================================================
    function maskPhone(phone) {
        const p = String(phone || '');
        if (p.length < 6) return '***';
        return p.slice(0, 4) + '***' + p.slice(-3);
    }
    function fmtDate(s) {
        const d = String(s || '');
        return d.replace('T', ' ').slice(0, 16);
    }
    // Normalisasi nomor HP: 08123→628123, +62…→62…, 8…→62…
    function normPhone(raw) {
        let d = String(raw || '').replace(/\D/g, '');
        if (!d) return '';
        if (d.startsWith('0')) d = '62' + d.slice(1);
        else if (d.startsWith('8')) d = '62' + d;
        return d;
    }
    async function getWebUser(id) {
        return await dbGet(`SELECT * FROM web_users WHERE id = ?`, [id]);
    }
    async function logMutation(u, mode, amount, before, after, adminId, via) {
        try {
            const r = await dbRun(`INSERT INTO web_saldo_logs (web_user_id, phone, name, action, amount, saldo_before, saldo_after, admin_id, note)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [u.id, String(u.phone || ''), String(u.name || ''), mode === 'add' ? 'add' : 'sub', amount, before, after, adminId || 0, via || 'panel admin']);
            return r && r.lastID ? r.lastID : 0;
        } catch (eLog) { console.warn(__WS_TAG, 'log mutasi gagal:', (eLog && eLog.message) || eLog); return 0; }
    }

    // ======================================================
    // MENU UTAMA
    // ======================================================
    async function showWebsaldoMenu(ctx) {
        try {
            await ensureInit();
            const cnt = await dbGet(`SELECT COUNT(*) AS total, COALESCE(SUM(saldo), 0) AS total_saldo FROM web_users`);
            const logCnt = await dbGet(`SELECT COUNT(*) AS total FROM web_saldo_logs`);
            const blocked = await dbGet(`SELECT COUNT(*) AS total FROM web_users WHERE is_blocked = 1`);
            const text = `🌐 <b>SALDO WEB (TOKO WEBKUOTA)</b>

👥 <b>User Web:</b> ${(cnt && cnt.total) || 0} ${blocked && blocked.total ? `(🚫 ${blocked.total} diblokir)` : ''}
💰 <b>Total Saldo Web:</b> <b>${formatRupiah(cnt ? cnt.total_saldo : 0)}</b>
📜 <b>Mutasi Tercatat:</b> ${(logCnt && logCnt.total) || 0}

<i>Kelola saldo akun toko web (login No. HP + password) langsung dari bot — tanpa buka database.</i>`;

            const kb = [
                [PBTN('👥 Daftar User Web', 'adm:websaldo_list'), PBTN('🔍 Cari User', 'adm:websaldo_search')],
                [PBTN('📜 Riwayat Mutasi', 'adm:websaldo_logs')],
                [PBTN('🔙 Panel Admin', 'adm:menu')],
            ];
            return await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'menu error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal membuka menu saldo web: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Panel Admin', 'adm:menu')]] } });
        }
    }

    // ======================================================
    // DAFTAR USER WEB (paginasi)
    // ======================================================
    async function showWebsaldoUserList(ctx, page = 1) {
        try {
            await ensureInit();
            const rows = await dbAll(`SELECT id, phone, name, saldo, is_blocked FROM web_users ORDER BY id ASC`);
            const totalSaldo = rows.reduce((a, r) => a + (r.saldo || 0), 0);
            if (!rows.length) {
                const kb = [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]];
                return await safeEdit(ctx, `🌐 <b>DAFTAR USER WEB</b>\n\n📭 Belum ada user web terdaftar.\n\nUser mendaftar otomatis saat pertama login di toko web (No. HP + password).`, { reply_markup: { inline_keyboard: kb } });
            }
            const totalPages = Math.max(1, Math.ceil(rows.length / WS_ITEMS_PER_PAGE));
            const currentPage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
            const start = (currentPage - 1) * WS_ITEMS_PER_PAGE;
            const slice = rows.slice(start, start + WS_ITEMS_PER_PAGE);

            let text = `🌐 <b>DAFTAR USER WEB</b>\n\n👥 Total: <b>${rows.length}</b> user • 💰 Total saldo: <b>${formatRupiah(totalSaldo)}</b>\n\n`;
            const btnRows = [];
            for (const u of slice) {
                text += `<code>${u.id}</code>. ${escapeHtml(u.phone)}${u.name ? ` — ${escapeHtml(u.name)}` : ''}\n   💰 ${formatRupiah(u.saldo || 0)}${u.is_blocked ? ' • 🚫 diblokir' : ''}\n\n`;
                btnRows.push([PBTN(`💠 ${escapeHtml(u.phone)} • ${formatRupiah(u.saldo || 0)}`, `adm:websaldo_user_${u.id}`)]);
            }
            const nav = [];
            if (currentPage > 1) nav.push(PBTN('⬅️ Prev', `adm:websaldo_list_${currentPage - 1}`));
            nav.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
            if (currentPage < totalPages) nav.push(PBTN('Next ➡️', `adm:websaldo_list_${currentPage + 1}`));
            if (nav.length) btnRows.push(nav);
            btnRows.push([PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]);
            return await safeEdit(ctx, text, { reply_markup: { inline_keyboard: btnRows } });
        } catch (e) {
            console.error(__WS_TAG, 'list error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal memuat daftar user web: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // PENCARIAN USER WEB
    // ======================================================
    async function promptWebsaldoSearch(ctx) {
        await ensureInit().catch(() => {});
        setAdminSession(ctx.from.id, { step: 'await_wsw_search' });
        const kb = [[DBTN('❌ Batal', 'adm:websaldo_menu')]];
        return await ctxReplyWithBanner(ctx, `🔍 <b>CARI USER WEB</b>\n\nKetik <b>No. HP</b> (contoh <code>6281234567890</code>) atau <b>nama</b> user web.\n\nKetik <code>cancel</code> untuk batal.`, { reply_markup: { inline_keyboard: kb } });
    }

    async function handleWebsaldoSearchInput(ctx, txt) {
        clearAdminSession(ctx.from.id);
        try {
            await ensureInit();
            const q = String(txt || '').trim();
            if (!q) return ctxReplyWithBanner(ctx, `⚠️ Pencarian kosong. Ketik No. HP atau nama user.`, { reply_markup: { inline_keyboard: [[PBTN('🔍 Cari Lagi', 'adm:websaldo_search')], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            const digits = normPhone(q);
            const like = '%' + q.replace(/[%_]/g, '') + '%';
            let rows = [];
            if (digits.length >= 5) {
                rows = await dbAll(`SELECT id, phone, name, saldo, is_blocked FROM web_users WHERE phone LIKE ? OR phone LIKE ? OR name LIKE ? ORDER BY id ASC LIMIT 10`, [like, '%' + digits + '%', like]);
            } else {
                rows = await dbAll(`SELECT id, phone, name, saldo, is_blocked FROM web_users WHERE phone LIKE ? OR name LIKE ? ORDER BY id ASC LIMIT 10`, [like, like]);
            }
            if (!rows.length) {
                return ctxReplyWithBanner(ctx, `📭 User web tidak ditemukan untuk <code>${escapeHtml(q)}</code>.\n\n💡 Pastikan nomor/nama benar — user web terdaftar otomatis saat pertama login di toko web.`, { reply_markup: { inline_keyboard: [[PBTN('🔍 Cari Lagi', 'adm:websaldo_search')], [PBTN('👥 Lihat Semua', 'adm:websaldo_list')], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            }
            let text = `🔍 <b>HASIL PENCARIAN: ${escapeHtml(q)}</b>\n\n👥 Ditemukan: <b>${rows.length}</b> user\n\n`;
            const btnRows = [];
            for (const u of rows) {
                text += `<code>${u.id}</code>. ${escapeHtml(u.phone)}${u.name ? ` — ${escapeHtml(u.name)}` : ''}\n   💰 ${formatRupiah(u.saldo || 0)}${u.is_blocked ? ' • 🚫 diblokir' : ''}\n\n`;
                btnRows.push([PBTN(`💠 ${escapeHtml(u.phone)} • ${formatRupiah(u.saldo || 0)}`, `adm:websaldo_user_${u.id}`)]);
            }
            btnRows.push([PBTN('🔍 Cari Lagi', 'adm:websaldo_search'), PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]);
            return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: btnRows } });
        } catch (e) {
            console.error(__WS_TAG, 'search error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Pencarian gagal: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // DETAIL USER WEB
    // ======================================================
    async function showWebsaldoUserDetail(ctx, webUserId) {
        try {
            await ensureInit();
            const u = await getWebUser(webUserId);
            if (!u) return ctxReplyWithBanner(ctx, `❌ User web tidak ditemukan (ID <code>${webUserId}</code>).`, { reply_markup: { inline_keyboard: [[PBTN('👥 Daftar User Web', 'adm:websaldo_list')], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            // 🟩 statistik opsional dari web_orders (tabel dibuat webkuota) — bila
            //   tabel belum ada / webkuota gagal load, fitur tetap jalan (0).
            let trxCount = { total: 0 };
            let topupCount = { total: 0 };
            try {
                trxCount = (await dbGet(`SELECT COUNT(*) AS total FROM web_orders WHERE user_id = ? AND type = 'purchase'`, [u.id])) || { total: 0 };
                topupCount = (await dbGet(`SELECT COUNT(*) AS total FROM web_orders WHERE user_id = ? AND type = 'topup' AND status = 'SUCCESS'`, [u.id])) || { total: 0 };
            } catch (eWO) { console.warn(__WS_TAG, 'statistik web_orders dilewati:', (eWO && eWO.message) || eWO); }
            const text = `💠 <b>DETAIL USER WEB</b>

🆔 <b>ID Web:</b> <code>${u.id}</code>
📱 <b>No. HP:</b> <code>${escapeHtml(u.phone)}</code>
🔑 <b>Password:</b> ${u.password_plain ? `<code>${escapeHtml(u.password_plain)}</code>` : '<i>(tidak tercatat — user lama)</i>'}
👤 <b>Nama:</b> ${u.name ? escapeHtml(u.name) : '<i>-</i>'}
💰 <b>Saldo Web:</b> <b>${formatRupiah(u.saldo || 0)}</b>
${u.is_blocked ? '🚫 <b>Status:</b> DIBLOKIR\n' : '✅ <b>Status:</b> Aktif\n'}🛒 <b>Total Beli:</b> ${(trxCount && trxCount.total) || 0} transaksi
📥 <b>Topup QRIS Berhasil:</b> ${(topupCount && topupCount.total) || 0}x
📅 <b>Terdaftar:</b> ${fmtDate(u.created_at)}
🕓 <b>Login Terakhir:</b> ${u.last_login ? fmtDate(u.last_login) : '-'}`;

            const kb = [
                [PBTN('➕ Tambah Saldo Web', `adm:websaldo_add_${u.id}`), PBTN('➖ Kurangi Saldo Web', `adm:websaldo_sub_${u.id}`)],
                [PBTN('📜 Mutasi User Ini', `adm:websaldo_ulog_${u.id}`)],
                [PBTN('🔄 Refresh', `adm:websaldo_user_${u.id}`)],
                [PBTN('👥 Daftar User Web', 'adm:websaldo_list'), PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')],
            ];
            return await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'detail error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal memuat detail user web: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // INPUT NOMINAL ADD / SUB
    // ======================================================
    async function promptWebsaldoAmount(ctx, webUserId, mode) {
        try {
            await ensureInit();
            const u = await getWebUser(webUserId);
            if (!u) return ctxReplyWithBanner(ctx, `❌ User web tidak ditemukan (ID <code>${webUserId}</code>).`, { reply_markup: { inline_keyboard: [[PBTN('👥 Daftar User Web', 'adm:websaldo_list')]] } });
            const isAdd = mode === 'add';
            setAdminSession(ctx.from.id, { step: isAdd ? 'await_wsw_amount_add' : 'await_wsw_amount_sub', wswUserId: u.id });
            const kb = [[DBTN('❌ Batal', `adm:websaldo_user_${u.id}`)]];
            const text = isAdd
                ? `➕ <b>TAMBAH SALDO WEB</b>\n\n📱 User: <code>${escapeHtml(u.phone)}</code>${u.name ? ` (${escapeHtml(u.name)})` : ''}\n💰 Saldo sekarang: <b>${formatRupiah(u.saldo || 0)}</b>\n\nKetik <b>nominal</b> yang ditambahkan.\nContoh: <code>50000</code>\n\nKetik <code>cancel</code> untuk batal.`
                : `➖ <b>KURANGI SALDO WEB</b>\n\n📱 User: <code>${escapeHtml(u.phone)}</code>${u.name ? ` (${escapeHtml(u.name)})` : ''}\n💰 Saldo sekarang: <b>${formatRupiah(u.saldo || 0)}</b>\n\nKetik <b>nominal</b> yang dikurangi (saldo tidak akan minus).\nContoh: <code>25000</code>\n\nKetik <code>cancel</code> untuk batal.`;
            return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'prompt amount error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    async function handleWebsaldoAmountInput(ctx, sess, txt) {
        const userId = ctx.from.id;
        clearAdminSession(userId);
        const mode = sess.step === 'await_wsw_amount_add' ? 'add' : 'sub';
        const webUserId = parseInt(sess.wswUserId, 10);
        try {
            await ensureInit();
            const amount = parseInt(String(txt || '').replace(/\D/g, ''), 10);
            if (isNaN(amount) || amount <= 0) {
                setAdminSession(userId, { step: sess.step, wswUserId: webUserId });
                return ctxReplyWithBanner(ctx, `❌ Nominal tidak valid. Ketik angka nominal, contoh: <code>50000</code>`, { reply_markup: { inline_keyboard: [[DBTN('❌ Batal', `adm:websaldo_user_${webUserId}`)]] } });
            }
            return await applyWebsaldo(ctx, webUserId, mode, amount, 'panel admin');
        } catch (e) {
            console.error(__WS_TAG, 'amount input error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal memproses nominal: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // EKSEKUSI ADD / SUB SALDO WEB (atomik + audit + notip)
    // ======================================================
    async function applyWebsaldo(ctx, webUserId, mode, amount, via) {
        const adminId = (ctx && ctx.from && ctx.from.id) || 0;
        try {
            await ensureInit();
            amount = Math.floor(Number(amount) || 0);
            if (amount <= 0) return ctxReplyWithBanner(ctx, `❌ Nominal tidak valid.`);
            const u = await getWebUser(webUserId);
            if (!u) return ctxReplyWithBanner(ctx, `❌ User web tidak ditemukan (ID <code>${webUserId}</code>).`, { reply_markup: { inline_keyboard: [[PBTN('👥 Daftar User Web', 'adm:websaldo_list')]] } });

            const before = parseInt(u.saldo, 10) || 0;
            let after;
            if (mode === 'add') {
                const res = await dbRun(`UPDATE web_users SET saldo = saldo + ? WHERE id = ?`, [amount, u.id]);
                if (!res || !res.changes) return ctxReplyWithBanner(ctx, `❌ Gagal menambah saldo (user hilang saat proses).`, { reply_markup: { inline_keyboard: [[PBTN('🔄 Coba Lagi', `adm:websaldo_user_${u.id}`)]] } });
                after = before + amount;
            } else {
                // 🟩 atomik: potong HANYA bila saldo cukup; bila saldo kurang dari
                //   nominal, sisa saldo dijadikan 0 (tidak pernah minus).
                const cutRes = await dbRun(`UPDATE web_users SET saldo = saldo - ? WHERE id = ? AND saldo >= ?`, [amount, u.id, amount]);
                if (cutRes && cutRes.changes) {
                    after = before - amount;
                } else {
                    const cut = Math.min(before, amount);
                    await dbRun(`UPDATE web_users SET saldo = 0 WHERE id = ?`, [u.id]);
                    after = before - cut;
                    if (cut < amount) {
                        await ctxReplyWithBanner(ctx, `⚠️ Saldo hanya ${formatRupiah(before)} — dipotong sebesar <b>${formatRupiah(cut)}</b> (tidak sampai minus).`);
                    }
                }
            }

            const logId = await logMutation(u, mode, mode === 'add' ? amount : Math.min(before, amount), before, after, adminId, via);
            const uNow = await getWebUser(u.id);

            const verb = mode === 'add' ? 'DITAMBAHKAN' : 'DIKURANGI';
            const emoji = mode === 'add' ? '➕' : '➖';
            const text = `${emoji} <b>SALDO WEB ${mode === 'add' ? 'BERTAMBAH' : 'DIKURANGI'}</b>

📱 <b>User:</b> <code>${escapeHtml(u.phone)}</code>${u.name ? ` (${escapeHtml(u.name)})` : ''}
💰 <b>Nominal:</b> ${formatRupiah(amount)}
📊 <b>Saldo:</b> ${formatRupiah(before)} → <b>${formatRupiah(uNow ? uNow.saldo : after)}</b>
🧾 <b>Ref Log:</b> <code>WS-${String(logId).padStart(6, '0')}</code>
✍️ <b>Oleh:</b> Admin <code>${adminId}</code> (${via})`;

            // Notip ke semua admin (pola sama dengan notip top up saldo web dari webkuota)
            notifyAdmins(`${emoji} <b>SALDO WEB ${verb} (MANUAL)</b>\n\n👤 User: <code>${escapeHtml(u.phone)}</code>${u.name ? ` (${escapeHtml(u.name)})` : ''}\n💰 Nominal: ${formatRupiah(amount)}\n💼 Saldo sekarang: ${formatRupiah(uNow ? uNow.saldo : after)}\n🧾 Ref: <code>WS-${String(logId).padStart(6, '0')}</code>\n✍️ Admin: <code>${adminId}</code> (${via})`).catch(() => {});

            const kb = [
                [PBTN('➕ Tambah Lagi', `adm:websaldo_add_${u.id}`), PBTN('➖ Kurangi Lagi', `adm:websaldo_sub_${u.id}`)],
                [PBTN('📜 Mutasi User Ini', `adm:websaldo_ulog_${u.id}`)],
                [PBTN('💠 Detail User', `adm:websaldo_user_${u.id}`), PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')],
            ];
            return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'apply error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal menyimpan perubahan saldo web: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // RIWAYAT MUTASI (global / per user, paginasi)
    // ======================================================
    async function showWebsaldoLogs(ctx, page = 1, onlyUserId = null) {
        try {
            await ensureInit();
            const allRows = (onlyUserId
                ? await dbAll(`SELECT * FROM web_saldo_logs WHERE web_user_id = ? ORDER BY id DESC`, [onlyUserId])
                : await dbAll(`SELECT * FROM web_saldo_logs ORDER BY id DESC`));
            if (!allRows.length) {
                const kb = onlyUserId
                    ? [[PBTN('💠 Detail User', `adm:websaldo_user_${onlyUserId}`)], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]]
                    : [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]];
                return await safeEdit(ctx, `📜 <b>RIWAYAT MUTASI SALDO WEB</b>\n\n📭 Belum ada mutasi manual yang tercatat.\n\n<i>Tiap add/kurangi saldo web lewat bot (panel & /websaldo) otomatis tercatat di sini.</i>`, { reply_markup: { inline_keyboard: kb } });
            }
            const totalPages = Math.max(1, Math.ceil(allRows.length / WS_LOGS_PER_PAGE));
            const currentPage = Math.min(Math.max(1, parseInt(page, 10) || 1), totalPages);
            const start = (currentPage - 1) * WS_LOGS_PER_PAGE;
            const slice = allRows.slice(start, start + WS_LOGS_PER_PAGE);

            let text = `📜 <b>RIWAYAT MUTASI SALDO WEB</b>${onlyUserId ? `\n🎯 <b>User Web ID:</b> <code>${onlyUserId}</code>` : ''}\n\n📊 Total: <b>${allRows.length}</b> mutasi\n\n`;
            for (const l of slice) {
                const icon = l.action === 'add' ? '➕' : '➖';
                text += `${icon} <b>${formatRupiah(l.amount)}</b> — <code>${escapeHtml(l.phone)}</code>${l.name ? ` (${escapeHtml(l.name)})` : ''}\n   💰 ${formatRupiah(l.saldo_before)} → <b>${formatRupiah(l.saldo_after)}</b> • Ref <code>WS-${String(l.id).padStart(6, '0')}</code>\n   ✍️ admin <code>${l.admin_id}</code> • ${escapeHtml(l.note || '-')}\n   🕓 ${fmtDate(l.created_at)}\n\n`;
            }
            const nav = [];
            if (currentPage > 1) nav.push(PBTN('⬅️ Prev', onlyUserId ? `adm:websaldo_ulog_${onlyUserId}_${currentPage - 1}` : `adm:websaldo_logs_${currentPage - 1}`));
            nav.push(PBTN(`📄 ${currentPage}/${totalPages}`, 'noop'));
            if (currentPage < totalPages) nav.push(PBTN('Next ➡️', onlyUserId ? `adm:websaldo_ulog_${onlyUserId}_${currentPage + 1}` : `adm:websaldo_logs_${currentPage + 1}`));

            const kb = [];
            if (nav.length) kb.push(nav);
            if (onlyUserId) kb.push([PBTN('💠 Detail User', `adm:websaldo_user_${onlyUserId}`)]);
            kb.push([PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]);
            return await safeEdit(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'logs error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal memuat riwayat mutasi: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // ======================================================
    // PERINTAH CEPAT: /websaldo <nohp> <nominal>
    //   /websaldo 6281234567890 50000    → tambah Rp 50.000
    //   /websaldo 6281234567890 -50000   → kurangi Rp 50.000
    //   /websaldo                        → buka menu saldo web
    // ======================================================
    async function quickWebsaldo(ctx) {
        try {
            const raw = (ctx.message && ctx.message.text) || '';
            const parts = raw.trim().split(/\s+/).slice(1);
            if (!parts.length) return await showWebsaldoMenuFromCommand(ctx);
            if (parts.length === 1 && ['list', 'daftar'].includes(parts[0].toLowerCase())) {
                return await ctxReplyWithBanner(ctx, `🌐 Gunakan tombol di bawah untuk melihat daftar user web:`, { reply_markup: { inline_keyboard: [[PBTN('👥 Daftar User Web', 'adm:websaldo_list')], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            }
            if (parts.length < 2) {
                return ctxReplyWithBanner(ctx, `⚠️ Format salah.\n\n✅ <b>Cara pakai:</b>\n• <code>/websaldo 6281234567890 50000</code> → tambah saldo\n• <code>/websaldo 6281234567890 -50000</code> → kurangi saldo\n• <code>/websaldo</code> → buka menu saldo web`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            }
            await ensureInit();
            const phoneRaw = parts[0];
            const digits = normPhone(phoneRaw);
            if (digits.length < 8) return ctxReplyWithBanner(ctx, `⚠️ No. HP tidak valid: <code>${escapeHtml(phoneRaw)}</code>.\n\nContoh: <code>6281234567890</code> atau <code>081234567890</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });

            let amountRaw = String(parts[1]).replace(/[.,]/g, '');
            const isSub = /^\s*-/.test(amountRaw);
            const amount = parseInt(amountRaw.replace(/\D/g, ''), 10);
            if (isNaN(amount) || amount <= 0) return ctxReplyWithBanner(ctx, `⚠️ Nominal tidak valid: <code>${escapeHtml(parts[1])}</code>.\n\nContoh: <code>50000</code> (tambah) atau <code>-50000</code> (kurangi)`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });

            let u = await dbGet(`SELECT * FROM web_users WHERE phone = ? OR phone = ?`, [digits, normPhone(phoneRaw)]);
            if (!u) {
                // 🟩 WEB-SALDO-SAFE: fallback pencarian nomor MIRIP (admin kadang
                //   salah ketik 1 digit). TIDAK auto-apply — kandidat selalu
                //   dikonfirmasi lewat tombol agar saldo tidak salah pindah.
                let cands = [];
                try { cands = await dbAll(`SELECT id, phone, name, saldo FROM web_users WHERE phone LIKE ? ORDER BY id ASC LIMIT 6`, ['%' + digits + '%']); } catch (eC) {}
                if (cands.length) {
                    let text = `🤔 No. HP <code>${escapeHtml(digits)}</code> tidak terdaftar PERSIS, tapi ada <b>${cands.length}</b> user web dengan nomor mirip.\n\n👉 Pastikan dulu lalu kelola lewat tombol (tidak ada saldo yang dipindahkan otomatis):`;
                    const kb = cands.map(c => [PBTN(`💠 ${String(c.phone)} • ${formatRupiah(c.saldo || 0)}`, `adm:websaldo_user_${c.id}`)]);
                    kb.push([PBTN('🔍 Cari User', 'adm:websaldo_search'), PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]);
                    return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } });
                }
                return ctxReplyWithBanner(ctx, `❌ User web dengan No. HP <code>${escapeHtml(digits)}</code> tidak terdaftar di toko web.\n\n💡 User terdaftar otomatis saat pertama login di toko web. Cek daftar user:`, { reply_markup: { inline_keyboard: [[PBTN('👥 Daftar User Web', 'adm:websaldo_list')], [PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
            }
            return await applyWebsaldo(ctx, u.id, isSub ? 'sub' : 'add', amount, 'via /websaldo');
        } catch (e) {
            console.error(__WS_TAG, 'quick error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal memproses /websaldo: <code>${escapeHtml((e && e.message) || String(e))}</code>`, { reply_markup: { inline_keyboard: [[PBTN('🔙 Menu Saldo Web', 'adm:websaldo_menu')]] } });
        }
    }

    // Menu saldo web lewat perintah (pesan baru, bukan edit)
    async function showWebsaldoMenuFromCommand(ctx) {
        try {
            await ensureInit();
            const cnt = await dbGet(`SELECT COUNT(*) AS total, COALESCE(SUM(saldo), 0) AS total_saldo FROM web_users`);
            const logCnt = await dbGet(`SELECT COUNT(*) AS total FROM web_saldo_logs`);
            const text = `🌐 <b>SALDO WEB (TOKO WEBKUOTA)</b>

👥 <b>User Web:</b> ${(cnt && cnt.total) || 0}
💰 <b>Total Saldo Web:</b> <b>${formatRupiah(cnt ? cnt.total_saldo : 0)}</b>
📜 <b>Mutasi Tercatat:</b> ${(logCnt && logCnt.total) || 0}

✅ <b>Cara cepat:</b>
• <code>/websaldo 6281234567890 50000</code> → tambah saldo
• <code>/websaldo 6281234567890 -50000</code> → kurangi saldo

<i>Atau kelola lewat tombol di bawah.</i>`;
            const kb = [
                [PBTN('👥 Daftar User Web', 'adm:websaldo_list'), PBTN('🔍 Cari User', 'adm:websaldo_search')],
                [PBTN('📜 Riwayat Mutasi', 'adm:websaldo_logs')],
                [PBTN('🔙 Panel Admin', 'adm:menu')],
            ];
            return await ctxReplyWithBanner(ctx, text, { reply_markup: { inline_keyboard: kb } });
        } catch (e) {
            console.error(__WS_TAG, 'menu (cmd) error:', (e && e.message) || e);
            return ctxReplyWithBanner(ctx, `❌ Gagal membuka menu saldo web: <code>${escapeHtml((e && e.message) || String(e))}</code>`);
        }
    }

    // Expose global utk bot-ppob.js (pola __webkuotaSetStoreName)
    global.__WEB_SALDO_MENU = async (ctx) => { clearAdminSession(ctx.from.id); return await showWebsaldoMenuFromCommand(ctx); };
    global.__WEB_SALDO_QUICK = quickWebsaldo;
    global.__WEB_SALDO_APPLY = applyWebsaldo;

    return {
        ensureInit,
        showWebsaldoMenu,
        showWebsaldoUserList,
        promptWebsaldoSearch,
        handleWebsaldoSearchInput,
        showWebsaldoUserDetail,
        promptWebsaldoAmount,
        handleWebsaldoAmountInput,
        applyWebsaldo,
        showWebsaldoLogs,
        quickWebsaldo,
    };
};
