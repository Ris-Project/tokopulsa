// ==========================================================
// ⚙️ [v9.21] MODUL EDIT SETING.JSON — "bot sewa bisa edit seting.json masing2"
//    Permintaan user: bot sewa agar bisa edit seting.json masing-masing.
//
//    Panel ⚙️ EDIT SETING.JSON (khusus admin bot — di bot sewaan, admin =
//    penyewa sendiri). Tiap bot/instance punya seting.json sendiri di folder-
//    nya (SETING_FILE relatif ke CWD), jadi panel ini OTOMATIS mengedit
//    seting.json MILIK BOT ITU — tidak pernah menyentuh bot lain.
//
//    Fitur:
//      • 📋 Daftar SEMUA kunci seting.json (paginasi) + nilai ter.sensor
//        (🔓/🔒 toggle, kunci rahasia di-sensor otomatis).
//      • ✏️ Ubah nilai kunci apa pun (via chat). Tipe dijaga pintar:
//        angka tetap angka, true/false tetap boolean, kunci object/array
//        (mis. VPS_HARGA) wajib JSON valid.
//      • ➕ Tambah kunci baru   • 🗑️ Hapus kunci (konfirmasi).
//      • ♻️ Restart Bot — kunci yang dibaca saat boot (const di app.js)
//        butuh restart untuk aktif; kunci lain AKTIF LANGSUNG (vars live
//        + seting.json permanen, pola sama dengan modules/payapi.js).
//
//    Kunci TERLINDUNGI (tidak bisa diubah/dihapus dari panel — alasan):
//      BOT_TOKEN (identitas bot), PORT (dialokasikan sistem sewa),
//      USER_ID/ADMIN_ID (admin bot), SEWA_* (kendali modul sewa),
//      APIQRIS_* (sumber live-nya database bot buyer — atur lewat
//      panel 🔵 API QRIS di bot buyer).
//
//    Restart aman dua mode:
//      • pm2  -> process.exit(0), pm2 menyalakan ulang otomatis.
//      • tanpa pm2 (spawn panel sewa / screen) -> bot menyalakan ulang
//        dirinya sendiri (proses detached, log lanjut ke bot.log).
//
//    Pintu masuk: /seting (alias /setingjson, /editseting) + tombol
//    "⚙️ Edit Seting.json" di 🛠️ ADMIN BOT UTAMA (callback seting_menu).
// ==========================================================

module.exports = function (D) {
    const {
        bot, adminIds, vars, fs, path,
        LINE_SEP, LINE_SHORT, PBTN, DBTN, SBTN, escapeHtml,
        safeReply, safeEdit,
    } = D;

    const TAG = '[SETING-EDIT]';
    const SETING_FILE = path.join(process.cwd(), 'seting.json');
    const STATE_TTL = 30 * 60 * 1000;
    const PER_PAGE = 8;

    const IS_ADM = (id) => {
        try { return Array.isArray(adminIds) && adminIds.map(String).includes(String(id)); }
        catch (e) { return false; }
    };
    const esc = (s) => { try { return escapeHtml(String(s == null ? '' : s)); } catch (e) { return String(s || ''); } };

    // ── KUNCI TERLINDUNGI ────────────────────────────────────────────
    function isProtectedKey(k) {
        return /^(BOT_TOKEN|PORT|USER_ID|ADMIN_ID)$/i.test(String(k))
            || /^SEWA_/i.test(String(k))
            || /^APIQRIS_/i.test(String(k));
    }

    // ── BACA / TULIS seting.json (milik bot ini — CWD) ───────────────
    function readCfg() {
        try { return JSON.parse(fs.readFileSync(SETING_FILE, 'utf8')) || {}; }
        catch (e) { return {}; }
    }
    function writeCfg(cfg) {
        fs.writeFileSync(SETING_FILE, JSON.stringify(cfg, null, 2));
    }
    // simpan kunci + sinkron vars (memori) -> modul yang membaca vars live
    // langsung melihat nilai baru; sisanya aktif setelah ♻️ Restart.
    function saveCfgKey(key, val) {
        const cfg = readCfg();
        if (val === '' || val === null || val === undefined) delete cfg[key];
        else cfg[key] = val;
        try { writeCfg(cfg); } catch (e) {
            console.error(`${TAG} tulis seting.json (${key}): ` + e.message);
            return false;
        }
        try { if (val === '' || val === null || val === undefined) delete vars[key]; else vars[key] = val; } catch (eV) {}
        return true;
    }

    // ── SENSOR NILAI ─────────────────────────────────────────────────
    // Kunci rahasia (pola sama dgn panel 👀 TOKEN modul VPS) di-sensor;
    // kunci config biasa (nama toko, harga, URL) tampil apa adanya.
    function isSecretKey(k) {
        if (/(_MIN|_MAX|_SLOT|_HARGA|_EXPIRED|_MULTIPLIER|_REWARD|_MARGIN|_PRICE|_WD|_ID_WAJIB|_CHANNEL_ID|_LOG_ID|_ADMIN_ID|_URL|_CITY|_COUNTRY)$/i.test(k)) return false;
        return /(TOKEN|KEY|PASSWORD|_PASS$|PIN|SECRET|QRIS|MEMBER)/i.test(k);
    }
    function maskSecret(t) {
        const s = String(t || '');
        if (!s) return '-';
        if (s.length <= 8) return '••••••';
        if (s.length <= 14) return `${s.slice(0, 3)}••••${s.slice(-2)}`;
        return `${s.slice(0, 6)}••••${s.slice(-4)}`;
    }
    function tampilVal(cfg, k, full) {
        const ada = Object.prototype.hasOwnProperty.call(cfg, k);
        const v = ada ? cfg[k] : undefined;
        if (!ada || v === '' || v === null || v === undefined) return '<i>(kosong)</i>';
        if (typeof v === 'object') return `<code>${esc(JSON.stringify(v))}</code>`;
        const s = String(v);
        if (!full && isSecretKey(k)) return `<code>${esc(maskSecret(s))}</code>`;
        return `<code>${esc(s)}</code>`;
    }

    // ── KONVERSI NILAI (jaga tipe) ───────────────────────────────────
    function coerceVal(cur, txt) {
        const t = String(txt || '').trim();
        if (!t) return { ok: false, why: 'nilai kosong' };
        if (cur !== null && typeof cur === 'object') {
            let j;
            try { j = JSON.parse(t); } catch (e) {
                return { ok: false, why: 'kunci ini bertipe ' + (Array.isArray(cur) ? 'ARRAY' : 'OBJECT') + ' — kirim JSON valid, contoh: ' + (Array.isArray(cur) ? '["a","b"]' : '{"2c2":25000}') };
            }
            if (j === null || typeof j !== 'object') return { ok: false, why: 'JSON harus berupa ' + (Array.isArray(cur) ? 'array' : 'object') };
            if (Array.isArray(j) !== Array.isArray(cur)) return { ok: false, why: 'tipe JSON harus sama dengan nilai sekarang (' + (Array.isArray(cur) ? 'array' : 'object') + ')' };
            return { ok: true, val: j };
        }
        if (/^-?\d+$/.test(t)) return { ok: true, val: Number(t) };
        if (/^-?\d+\.\d+$/.test(t)) return { ok: true, val: Number(t) };
        if (/^(true|false)$/i.test(t)) return { ok: true, val: /^true$/i.test(t) };
        return { ok: true, val: t };
    }

    // ── RESTART AMAN (terapkan kunci yang dibaca saat boot) ──────────
    function restartMode() {
        try { if (process.env.pm_id !== undefined) return 'pm2'; } catch (e) {}
        return 'spawn';
    }
    function doSelfRestart() {
        if (restartMode() === 'pm2') {
            console.log(`${TAG} restart: keluar rapi — pm2 menyalakan ulang otomatis.`);
            setTimeout(() => process.exit(0), 300);
            return;
        }
        // tanpa pm2: nyalakan ulang diri sendiri (detached), lalu keluar.
        try {
            const CP = require('child_process');
            let out = 'ignore';
            try { if (fs.existsSync(path.join(process.cwd(), 'bot.log'))) out = fs.openSync(path.join(process.cwd(), 'bot.log'), 'a'); } catch (e) {}
            const script = (process.argv[1] && fs.existsSync(process.argv[1])) ? process.argv[1] : '';
            const child = CP.spawn(process.execPath, script ? [script] : [], {
                cwd: process.cwd(),
                detached: true,
                stdio: ['ignore', out, out],
                env: process.env,
            });
            child.unref();
            console.log(`${TAG} restart: proses baru #${child.pid} dinyalakan, proses lama keluar.`);
        } catch (e) {
            console.error(`${TAG} self-restart gagal: ` + e.message);
        }
        setTimeout(() => process.exit(0), 500);
    }

    // ── SESI INPUT ───────────────────────────────────────────────────
    const stState = {};
    const setState = (id, s) => { stState[id] = Object.assign({ ts: Date.now() }, s); };
    const clearState = (id) => { delete stState[id]; };
    const __gcIv = setInterval(() => {
        const cut = Date.now() - STATE_TTL;
        for (const k of Object.keys(stState)) {
            if (!stState[k] || stState[k].ts < cut) delete stState[k];
        }
    }, 60000);
    if (__gcIv.unref) __gcIv.unref();

    // [v9.21] NAMA KUNCI langsung di callback_data (bukan indeks cache) —
    // seaman mungkin: file berubah antar render tidak pernah membuat tombol
    // salah sasaran. Nama kunci dibatasi ≤55 char (validasi tambah kunci ≤50,
    // callback_data Telegram maks 64 byte); kunci lebih panjang tak diberi
    // tombol (praktis tidak ada — hanya lewat edit file manual).
    const stPage = {};   // uid -> halaman aktif
    const stFull = {};   // uid -> boolean (tampilkan nilai penuh)

    const keyList = (cfg) => Object.keys(cfg).sort();

    // ── TAMPILAN: DAFTAR KUNCI ───────────────────────────────────────
    function buildListText(cfg, uid) {
        const keys = keyList(cfg);
        const nProt = keys.filter(isProtectedKey).length;
        const nSecret = keys.filter((k) => isSecretKey(k) && !isProtectedKey(k)).length;
        let txt = ` ${LINE_SHORT}
⚙️ <b>EDIT SETING.JSON</b>
 ${LINE_SHORT}
🤖 <b>Bot ini:</b> ${esc((vars && vars.NAMA_STORE) || '-')};
📄 File: <code>seting.json</code> (folder bot ini sendiri)
📊 <b>Total:</b> ${keys.length} kunci (${nProt} terlindungi 🚫, ${nSecret} rahasia 🔑)
 ${LINE_SHORT}
💡 <i>Ketuk kunci untuk ✏️ ubah / 🗑️ hapus. Kunci rahasia tampil ter.sensor —
🔓 untuk membuka. Perubahan tersimpan PERMANEN & aktif live untuk modul yang
membaca langsung; kunci yang dibaca saat boot butuh ♻️ Restart Bot.</i>
 ${LINE_SHORT}`;
        return txt;
    }

    function listKb(cfg, uid) {
        const tombolKeys = keyList(cfg).filter((k) => k.length <= 55);
        const total = tombolKeys.length;
        const pages = Math.max(1, Math.ceil(total / PER_PAGE));
        let page = Math.min(Math.max(1, Number(stPage[uid]) || 1), pages);
        const start = (page - 1) * PER_PAGE;
        const kb = { inline_keyboard: [] };
        for (let i = start; i < Math.min(start + PER_PAGE, total); i++) {
            const k = tombolKeys[i];
            const prot = isProtectedKey(k);
            const icon = prot ? '🚫' : (isSecretKey(k) ? '🔑' : '⚙️');
            kb.inline_keyboard.push([PBTN(`${icon} ${k}`, `st_k_${k}`)]);
        }
        if (pages > 1) {
            const nav = [];
            if (page > 1) nav.push(DBTN('⬅️', `st_pg_${page - 1}`));
            nav.push(SBTN(`📄 ${page}/${pages}`, 'st_pg_x'));
            if (page < pages) nav.push(PBTN('➡️', `st_pg_${page + 1}`));
            kb.inline_keyboard.push(nav);
        }
        kb.inline_keyboard.push([
            stFull[uid]
                ? DBTN('🔒 Sensor ulang', 'st_mask')
                : SBTN('🔓 Tampilkan penuh', 'st_full'),
            PBTN('➕ Kunci baru', 'st_add'),
        ]);
        kb.inline_keyboard.push([PBTN('♻️ Restart Bot (terapkan)', 'st_restart')]);
        return kb;
    }

    async function showList(ctx, uid, edit) {
        const cfg = readCfg();
        const txt = buildListText(cfg, uid);
        if (edit && ctx.callbackQuery && ctx.callbackQuery.message) {
            return safeEdit(ctx, txt, { parse_mode: 'HTML', reply_markup: listKb(cfg, uid), disable_web_page_preview: true });
        }
        return safeReply(ctx, txt, { parse_mode: 'HTML', reply_markup: listKb(cfg, uid), disable_web_page_preview: true });
    }

    // ── TAMPILAN: DETAIL KUNCI (nama kunci dari callback_data) ───────
    function keyOfCb(cfg, raw) {
        return (raw && Object.prototype.hasOwnProperty.call(cfg, raw)) ? raw : null;
    }

    async function showKey(ctx, uid, k, edit) {
        const cfg = readCfg();
        if (!keyOfCb(cfg, k)) return showList(ctx, uid, true);
        const cur = cfg[k];
        const tipe = typeof cur === 'object' && cur !== null ? (Array.isArray(cur) ? 'array' : 'object') : typeof cur;
        const prot = isProtectedKey(k);
        let txt = ` ${LINE_SHORT}
⚙️ <b>KUNCI: ${esc(k)}</b>
 ${LINE_SHORT}
├ Tipe: <b>${tipe}</b>${prot ? ' | 🚫 TERLINDUNGI' : ''}
└ Nilai: ${tampilVal(cfg, k, !!stFull[uid])}
 ${LINE_SHORT}`;
        let kb;
        if (prot) {
            const alasan = /^APIQRIS_/i.test(k)
                ? 'atur lewat panel 🔵 API QRIS di bot buyer (/setapiqris).'
                : 'kunci hidup bot / kendali sistem — hanya lewat file & restart oleh pemilik server.';
            txt += `🚫 <i>Kunci ini tidak bisa diubah dari panel — ${alasan}</i>\n ${LINE_SHORT}`;
            kb = { inline_keyboard: [[PBTN('🔙 Daftar Kunci', 'st_menu')]] };
        } else {
            txt += `✏️ <b>Ubah nilai</b> = ketuk tombol bawah, kirim nilai baru di chat.
🗑️ <b>Hapus kunci</b> = keluar dari seting.json (kembali ke default modul).
♻️ <i>Setelah ubah, kunci yang dibaca saat boot butuh Restart Bot.</i>
 ${LINE_SHORT}`;
            kb = { inline_keyboard: [
                [PBTN('✏️ Ubah Nilai', `st_set_${k}`), DBTN('🗑️ Hapus Kunci', `st_del_${k}`)],
                [PBTN('🔙 Daftar Kunci', 'st_menu')],
            ] };
        }
        if (edit && ctx.callbackQuery && ctx.callbackQuery.message) {
            return safeEdit(ctx, txt, { parse_mode: 'HTML', reply_markup: kb });
        }
        return safeReply(ctx, txt, { parse_mode: 'HTML', reply_markup: kb });
    }

    // ── HANDLER AKSI ─────────────────────────────────────────────────
    function admOnly(ctx) {
        if (IS_ADM(ctx.from.id)) return true;
        try { ctx.answerCbQuery('⛔ Khusus admin bot.', { show_alert: true }).catch(() => {}); } catch (e) {}
        return false;
    }

    bot.command(['seting', 'setingjson', 'editseting'], async (ctx) => {
        const uid = String(ctx.from.id);
        if (!IS_ADM(uid)) return safeReply(ctx, '⛔ Khusus admin bot.', { parse_mode: 'HTML' }).catch(() => {});
        clearState(uid);
        stPage[uid] = 1;
        return showList(ctx, uid, false);
    });

    bot.action('seting_menu', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        clearState(uid);
        stPage[uid] = 1;
        return showList(ctx, uid, true);
    });

    bot.action(/^st_pg_(\d+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        stPage[uid] = Number(ctx.match[1]) || 1;
        return showList(ctx, uid, true);
    });
    bot.action('st_pg_x', async (ctx) => { try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {} });

    bot.action('st_full', async (ctx) => {
        try { await ctx.answerCbQuery('🔓 Nilai ditampilkan penuh — jangan disebar!').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        stFull[uid] = true;
        return showList(ctx, uid, true);
    });
    bot.action('st_mask', async (ctx) => {
        try { await ctx.answerCbQuery('🔒 Nilai di-sensor ulang.').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        stFull[uid] = false;
        return showList(ctx, uid, true);
    });

    bot.action(/^st_k_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        return showKey(ctx, uid, ctx.match[1], true);
    });
    bot.action('st_menu', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        return showList(ctx, uid, true);
    });

    // ✏️ mulai sesi ubah nilai
    bot.action(/^st_set_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const k = keyOfCb(readCfg(), ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        const cfg = readCfg();
        const cur = cfg[k];
        const isObj = cur !== null && typeof cur === 'object';
        setState(uid, { step: 'st_edit', data: { key: k } });
        const hint = isObj
            ? `Kunci ini bertipe <b>${Array.isArray(cur) ? 'ARRAY' : 'OBJECT'}</b> — kirim JSON valid.\nContoh: <code>${esc(JSON.stringify(cur))}</code>`
            : (typeof cur === 'number' ? 'Kirim <b>angka</b> (contoh: <code>15000</code>).' : 'Kirim nilai baru (teks). Angka otomatis jadi angka, true/false jadi boolean.');
        return safeReply(ctx,
            `✏️ <b>UBAH KUNCI: ${esc(k)}</b>\n\nNilai sekarang: ${tampilVal(cfg, k, true)}\n\n${hint}\n\nKetik <code>/cancel</code> untuk membatalkan.`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'st_batal')]] } });
    });

    // ➕ tambah kunci baru
    bot.action('st_add', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        setState(uid, { step: 'st_addname', data: {} });
        return safeReply(ctx,
            `➕ <b>TAMBAH KUNCI BARU</b>\n\nKirim <b>nama kunci</b> dulu (HURUF_BESAR_ANGKA, contoh: <code>API_KUNCI_BARU</code>).\n\n🚫 Kunci terlindungi (BOT_TOKEN, PORT, USER_ID, ADMIN_ID, SEWA_*, APIQRIS_*) ditolak.\n\nKetik <code>/cancel</code> untuk membatalkan.`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[DBTN('❌ Batal', 'st_batal')]] } });
    });

    // 🗑️ hapus kunci (konfirmasi)
    bot.action(/^st_del_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const k = keyOfCb(readCfg(), ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        return safeReply(ctx,
            `⚠️ <b>HAPUS KUNCI "${esc(k)}" DARI seting.json?</b>\n\nKunci hilang permanen dari file (modul memakai default-nya). Nilai live di memori juga dikosongkan.\n\nLanjutkan?`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [DBTN('🗑️ YA, HAPUS KUNCI', `st_del2_${k}`)],
                [PBTN('❌ Batal', `st_k_${k}`)],
            ] } });
    });
    bot.action(/^st_del2_(.+)$/, async (ctx) => {
        try { await ctx.answerCbQuery('🗑️ Menghapus...').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const k = keyOfCb(readCfg(), ctx.match[1]);
        if (!k) return showList(ctx, uid, true);
        if (isProtectedKey(k)) return ctx.answerCbQuery('🚫 Kunci terlindungi.', { show_alert: true }).catch(() => {});
        const ok = saveCfgKey(k, '');
        if (!ok) return safeReply(ctx, `❌ Gagal menulis seting.json — cek izin file/log.`, { parse_mode: 'HTML' }).catch(() => {});
        return safeReply(ctx,
            `🗑️ <b>Kunci "${esc(k)}" DIHAPUS</b> dari seting.json bot ini.\n\n♻️ <i>Kunci yang dibaca saat boot butuh Restart Bot agar default modul dipakai.</i>`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [PBTN('♻️ Restart Bot', 'st_restart'), PBTN('🔙 Daftar Kunci', 'st_menu')],
            ] } });
    });

    // ♻️ restart (konfirmasi -> eksekusi)
    bot.action('st_restart', async (ctx) => {
        try { await ctx.answerCbQuery().catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        if (!admOnly(ctx)) return;
        const mode = restartMode();
        const cara = mode === 'pm2'
            ? 'pm2 menyalakan ulang otomatis (±3-5 detik).'
            : 'bot menyalakan ulang DIRINYA SENDIRI otomatis (proses baru), lalu proses lama keluar.';
        return safeReply(ctx,
            `♻️ <b>RESTART BOT UNTUK TERAPKAN seting.json?</b>\n\n${cara}\n\n⚠️ Bot mati sebentar — transaksi QRIS yang pending tetap tersimpan di database & dicek ulang setelah nyala.\n\nLanjutkan?`,
            { parse_mode: 'HTML', reply_markup: { inline_keyboard: [
                [DBTN('♻️ YA, RESTART SEKARANG', 'st_restart2')],
                [PBTN('❌ Batal', 'st_menu')],
            ] } });
    });
    bot.action('st_restart2', async (ctx) => {
        try { await ctx.answerCbQuery('♻️ Me-restart bot...').catch(() => {}); } catch (e) {}
        if (!admOnly(ctx)) return;
        await safeReply(ctx, `♻️ <b>Bot di-restart...</b> Tunggu ±5 detik lalu ketik /start.`, { parse_mode: 'HTML' }).catch(() => {});
        doSelfRestart();
    });

    bot.action('st_batal', async (ctx) => {
        try { await ctx.answerCbQuery('❌ Dibatalkan').catch(() => {}); } catch (e) {}
        const uid = String(ctx.from.id);
        clearState(uid);
        return showList(ctx, uid, true);
    });

    // ══ INPUT TEKS (sesi ubah/tambah kunci; selalu next() bila tidak ada sesi) ══
    bot.on('text', async (ctx, next) => {
        const uid = String(ctx.from.id);
        const st = stState[uid];
        if (!st) return next();
        const txt = String((ctx.message && ctx.message.text) || '').trim();
        if (/^\/(start|menu|cancel|seting|setingjson|editseting)$/i.test(txt)) { clearState(uid); return next(); }
        try { await ctx.deleteMessage().catch(() => {}); } catch (e) {}
        try {
            if (st.step === 'st_edit') {
                const k = st.data.key;
                if (!k || isProtectedKey(k)) { clearState(uid); return next(); }
                const cfg = readCfg();
                const c = coerceVal(Object.prototype.hasOwnProperty.call(cfg, k) ? cfg[k] : undefined, txt);
                if (!c.ok) {
                    setState(uid, { step: 'st_edit', data: st.data });
                    return safeReply(ctx, `❌ ${esc(c.why)}\n\nKirim ulang nilai untuk <b>${esc(k)}</b> (atau /cancel):`, { parse_mode: 'HTML' }).catch(() => {});
                }
                if (!saveCfgKey(k, c.val)) return safeReply(ctx, '❌ Gagal menulis seting.json — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
                clearState(uid);
                return safeReply(ctx,
                    `✅ <b>Kunci "${esc(k)}" TERSIMPAN</b> di seting.json bot ini (permanen).\n\n⚡ Nilai baru sudah aktif di memori untuk modul yang membaca langsung.\n♻️ Kunci yang dibaca saat boot butuh <b>Restart Bot</b> agar sepenuhnya aktif.`,
                    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('♻️ Restart Bot', 'st_restart'), PBTN('🔙 Daftar Kunci', 'st_menu')]] } });
            }
            if (st.step === 'st_addname') {
                const name = txt.toUpperCase().replace(/\s+/g, '_');
                if (!/^[A-Z_][A-Z0-9_]{1,49}$/.test(name)) {
                    setState(uid, { step: 'st_addname', data: st.data });
                    return safeReply(ctx, '❌ Nama kunci harus HURUF_BESAR_ANGKA_GARISBAWAH (contoh: <code>API_KUNCI_BARU</code>). Kirim ulang:', { parse_mode: 'HTML' }).catch(() => {});
                }
                if (isProtectedKey(name)) {
                    setState(uid, { step: 'st_addname', data: st.data });
                    return safeReply(ctx, `🚫 <b>${esc(name)}</b> kunci terlindungi — pilih nama lain:`, { parse_mode: 'HTML' }).catch(() => {});
                }
                setState(uid, { step: 'st_addval', data: { key: name } });
                return safeReply(ctx, `✍️ Kunci baru: <b>${esc(name)}</b>\n\nSekarang kirim <b>nilainya</b> (angka otomatis jadi angka, true/false jadi boolean):`, { parse_mode: 'HTML' }).catch(() => {});
            }
            if (st.step === 'st_addval') {
                const k = st.data.key;
                const c = coerceVal(undefined, txt);
                if (!c.ok) {
                    setState(uid, { step: 'st_addval', data: st.data });
                    return safeReply(ctx, `❌ ${esc(c.why)}\n\nKirim ulang nilai untuk <b>${esc(k)}</b>:`, { parse_mode: 'HTML' }).catch(() => {});
                }
                if (!saveCfgKey(k, c.val)) return safeReply(ctx, '❌ Gagal menulis seting.json — cek izin file/log.', { parse_mode: 'HTML' }).catch(() => {});
                clearState(uid);
                return safeReply(ctx,
                    `✅ <b>Kunci baru "${esc(k)}" DITAMBAHKAN</b> ke seting.json bot ini (permanen).\n\n♻️ Kunci baru umumnya dibaca saat boot — lakukan <b>Restart Bot</b> agar modul memakainya.`,
                    { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[PBTN('♻️ Restart Bot', 'st_restart'), PBTN('🔙 Daftar Kunci', 'st_menu')]] } });
            }
        } catch (e) {
            console.error(`${TAG} input: ` + e.message);
            clearState(uid);
        }
        return next();
    });

    // [v9.21] test hooks — dipakai scripts/uji_setingedit.js; tanpa efek runtime
    // (di app.js, module adalah objek dummy dari ROOT_REQUIRE — aman)
    module.exports.__testHooks = { isProtectedKey, coerceVal, readCfg, saveCfgKey, restartMode };

    console.log(`⚙️ [SETING-EDIT] Panel Edit seting.json aktif (/seting + tombol 🛠️ Admin Bot Utama) — tiap bot edit seting.json miliknya sendiri: ${SETING_FILE}`);
};
