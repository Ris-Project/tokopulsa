// ============================================================
// TEST websaldo.js — uji fungsional modul saldo web (mock DB
// memakai node:sqlite bawaan Node 24, pola sama dgn shim).
// Jalankan: node /home/z/my-project/scripts/test-websaldo.js
// ============================================================
const { DatabaseSync } = require('node:sqlite');

const MOD_PATH = require('path').join(__dirname, '..', 'src', 'modules', 'websaldo.js');

// ---------- mock DB helpers (parity dbGet/dbRun/dbAll ppob.js) ----------
const sq = new DatabaseSync(':memory:');
function dbRun(sql, params = []) {
    const st = sq.prepare(sql);
    const info = st.run(...params);
    return { lastID: Number(info.lastInsertRowid) || 0, changes: Number(info.changes) || 0 };
}
function dbGet(sql, params = []) {
    return sq.prepare(sql).get(...params);
}
function dbAll(sql, params = []) {
    return sq.prepare(sql).all(...params);
}

// ---------- mock tombol / helpers ----------
const captured = [];
function PBTN(text, data) { return { text, callback_data: data, style: 'p' }; }
function DBTN(text, data) { return { text, callback_data: data, style: 'd' }; }
function SBTN(text, data) { return { text, callback_data: data, style: 's' }; }
function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function formatRupiah(n) { return 'Rp ' + (parseInt(n, 10) || 0).toLocaleString('id-ID'); }
function ctxReplyWithBanner(ctx, text, extra) { captured.push({ kind: 'reply', text, extra }); return Promise.resolve({ message_id: 1 }); }
function safeEdit(ctx, text, extra) { captured.push({ kind: 'edit', text, extra }); return Promise.resolve({ message_id: 2 }); }
const sessStore = new Map();
function setAdminSession(id, data) { if (!sessStore.has(id)) sessStore.set(id, {}); Object.assign(sessStore.get(id), data, { ts: Date.now() }); }
function clearAdminSession(id) { sessStore.delete(id); }
function getAdminSession(id) { return sessStore.get(id) || {}; }
function showAdminPanel(ctx, page) { captured.push({ kind: 'adminpanel', page }); return Promise.resolve(); }
function notifyAdmins(text) { captured.push({ kind: 'notif', text }); return Promise.resolve(); }

// ---------- init modul ----------
const MOD = require(MOD_PATH)({
    bot: {}, adminIds: [111],
    PBTN, DBTN, SBTN,
    dbGet, dbRun, dbAll,
    escapeHtml, formatRupiah,
    ctxReplyWithBanner, safeEdit,
    setAdminSession, clearAdminSession,
    showAdminPanel, notifyAdmins,
});

// ---------- fake ctx ----------
function mkCtx(overrides = {}) {
    return Object.assign({
        from: { id: 111, first_name: 'Owner' },
        chat: { id: 111, type: 'private' },
        message: null,
    }, overrides);
}

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
function lastCap(kind) {
    for (let i = captured.length - 1; i >= 0; i--) if (!kind || captured[i].kind === kind) return captured[i];
    return null;
}

(async () => {
    console.log('== 1) ensureInit — tabel dibuat ==');
    await MOD.ensureInit();
    await MOD.ensureInit(); // idempotent
    const tbl = dbAll(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('web_users','web_saldo_logs')`).map(r => r.name);
    check('tabel web_users ada', tbl.includes('web_users'));
    check('tabel web_saldo_logs ada', tbl.includes('web_saldo_logs'));

    console.log('== 2) menu (kosong) ==');
    captured.length = 0;
    await MOD.showWebsaldoMenu(mkCtx());
    let cap = lastCap('edit');
    check('menu tampil (edit)', !!cap && /SALDO WEB/.test(cap.text));
    check('tombol daftar/cari/log ada', !!cap && JSON.stringify(cap.extra).includes('websaldo_list') && JSON.stringify(cap.extra).includes('websaldo_search') && JSON.stringify(cap.extra).includes('websaldo_logs'));

    console.log('== 3) daftar user web (belum ada user) ==');
    captured.length = 0;
    await MOD.showWebsaldoUserList(mkCtx(), 1);
    cap = lastCap('edit');
    check('pesan kosong tampil', !!cap && /Belum ada user web/.test(cap.text));

    console.log('== 4) seed 10 user web ==');
    const phones = ['628111000001', '628111000002', '628111000003', '628111000004', '628111000005', '628111000006', '628111000007', '628111000008', '628111000009', '081110000010'];
    for (let i = 0; i < phones.length; i++) {
        dbRun(`INSERT INTO web_users (phone, password_hash, salt, name, saldo) VALUES (?, ?, ?, ?, ?)`, [phones[i], 'h' + i, 's' + i, 'User' + (i + 1), i === 0 ? 25000 : 0]);
    }
    const seeded = dbGet(`SELECT COUNT(*) AS c FROM web_users`).c;
    check('10 user seeded', seeded === 10);

    console.log('== 5) daftar user web hal 1 & 2 (paginasi 8/hal) ==');
    captured.length = 0;
    await MOD.showWebsaldoUserList(mkCtx(), 1);
    cap = lastCap('edit');
    check('hal 1: total 10 user', !!cap && /Total: <b>10<\/b> user/.test(cap.text));
    check('hal 1: total saldo 25000', !!cap && cap.text.includes(formatRupiah(25000)));
    check('hal 1: tombol Next ada', !!cap && JSON.stringify(cap.extra).includes('websaldo_list_2'));
    captured.length = 0;
    await MOD.showWebsaldoUserList(mkCtx(), 2);
    cap = lastCap('edit');
    check('hal 2: tombol Prev ada', !!cap && JSON.stringify(cap.extra).includes('websaldo_list_1'));
    check('hal 2: label halaman 2/2 (di tombol)', !!cap && JSON.stringify(cap.extra).includes('2/2'));

    console.log('== 6) pencarian (prompt + input) ==');
    captured.length = 0;
    await MOD.promptWebsaldoSearch(mkCtx());
    cap = lastCap('reply');
    check('prompt tampil', !!cap && /CARI USER WEB/.test(cap.text));
    check('session await_wsw_search ter-set', getAdminSession(111).step === 'await_wsw_search');
    clearAdminSession(111);

    captured.length = 0;
    await MOD.handleWebsaldoSearchInput(mkCtx(), '628111000003');
    cap = lastCap('reply');
    check('cari no. HP → 1 hasil', !!cap && /Ditemukan: <b>1<\/b> user/.test(cap.text) && cap.text.includes('628111000003'));
    const cbSearch = cap && cap.extra && cap.extra.reply_markup.inline_keyboard.flat().find(b => (b.callback_data || '').startsWith('adm:websaldo_user_'));
    check('tombol detail user muncul', !!cbSearch && cbSearch.callback_data === 'adm:websaldo_user_3');

    captured.length = 0;
    await MOD.handleWebsaldoSearchInput(mkCtx(), 'User9');
    cap = lastCap('reply');
    check('cari nama → 1 hasil', !!cap && cap.text.includes('User9'));

    captured.length = 0;
    await MOD.handleWebsaldoSearchInput(mkCtx(), '081110000010');
    cap = lastCap('reply');
    check('cari 08xx → tetap ketemu (LIKE phone)', !!cap && cap.text.includes('081110000010'));

    captured.length = 0;
    await MOD.handleWebsaldoSearchInput(mkCtx(), 'tidakadahh');
    cap = lastCap('reply');
    check('cari gak ada → pesan tidak ditemukan', !!cap && /tidak ditemukan/.test(cap.text));

    console.log('== 7) detail user web ==');
    captured.length = 0;
    await MOD.showWebsaldoUserDetail(mkCtx(), 1);
    cap = lastCap('edit');
    check('detail tampil', !!cap && /DETAIL USER WEB/.test(cap.text) && cap.text.includes('628111000001'));
    check('detail: tombol add/sub/mutasi ada', !!cap && JSON.stringify(cap.extra).includes('websaldo_add_1') && JSON.stringify(cap.extra).includes('websaldo_sub_1') && JSON.stringify(cap.extra).includes('websaldo_ulog_1'));
    captured.length = 0;
    await MOD.showWebsaldoUserDetail(mkCtx(), 999);
    cap = lastCap('reply');
    check('detail id aneh → pesan tidak ditemukan', !!cap && /tidak ditemukan/.test(cap.text));

    console.log('== 8) prompt nominal add/sub + session ==');
    captured.length = 0;
    await MOD.promptWebsaldoAmount(mkCtx(), 1, 'add');
    cap = lastCap('reply');
    check('prompt add tampil', !!cap && /TAMBAH SALDO WEB/.test(cap.text));
    check('session add ter-set', getAdminSession(111).step === 'await_wsw_amount_add' && getAdminSession(111).wswUserId === 1);

    captured.length = 0;
    await MOD.promptWebsaldoAmount(mkCtx(), 1, 'sub');
    cap = lastCap('reply');
    check('prompt sub tampil', !!cap && /KURANGI SALDO WEB/.test(cap.text));
    check('session sub ter-set', getAdminSession(111).step === 'await_wsw_amount_sub');

    console.log('== 9) input nominal (valid & invalid) ==');
    captured.length = 0;
    await MOD.handleWebsaldoAmountInput(mkCtx(), { step: 'await_wsw_amount_add', wswUserId: 1 }, 'abc');
    cap = lastCap('reply');
    check('nominal invalid → pesan error', !!cap && /Nominal tidak valid/.test(cap.text));
    check('session tetap ada (retry)', getAdminSession(111).step === 'await_wsw_amount_add');

    captured.length = 0;
    await MOD.handleWebsaldoAmountInput(mkCtx(), { step: 'await_wsw_amount_add', wswUserId: 1 }, 'rp 50.000');
    cap = lastCap('reply');
    check('add 50000 → sukses', !!cap && /BERTAMBAH/.test(cap.text));
    check('saldo user 1 = 75000', dbGet(`SELECT saldo FROM web_users WHERE id = 1`).saldo === 75000);
    const logs = dbAll(`SELECT * FROM web_saldo_logs`);
    check('log mutasi tercatat 1', logs.length === 1 && logs[0].action === 'add' && logs[0].amount === 50000 && logs[0].saldo_before === 25000 && logs[0].saldo_after === 75000);
    check('log: admin_id & via benar', logs[0].admin_id === 111 && logs[0].note === 'panel admin');
    cap = lastCap('notif');
    check('notip admin terkirim', !!cap && /SALDO WEB DITAMBAHKAN \(MANUAL\)/.test(cap.text) && cap.text.includes('WS-000001'));

    console.log('== 10) kurangi saldo (cukup & lebih dari saldo) ==');
    captured.length = 0;
    await MOD.handleWebsaldoAmountInput(mkCtx(), { step: 'await_wsw_amount_sub', wswUserId: 1 }, '20000');
    cap = lastCap('reply');
    check('sub 20000 → saldo 55000', !!cap && dbGet(`SELECT saldo FROM web_users WHERE id = 1`).saldo === 55000 && /DIKURANGI/.test(cap.text));

    captured.length = 0;
    await MOD.handleWebsaldoAmountInput(mkCtx(), { step: 'await_wsw_amount_sub', wswUserId: 1 }, '999999');
    cap = lastCap('reply');
    const warnCap = captured.find(c => c.kind === 'reply' && /dipotong sebesar/.test(c.text));
    check('sub > saldo → ada peringatan dipotong (tidak minus)', !!warnCap && !!cap && /DIKURANGI/.test(cap.text));
    check('saldo = 0', dbGet(`SELECT saldo FROM web_users WHERE id = 1`).saldo === 0);
    const logs2 = dbAll(`SELECT * FROM web_saldo_logs ORDER BY id DESC LIMIT 1`);
    check('log sub terakhir: amount = saldo saat itu (55000)', logs2[0].amount === 55000 && logs2[0].saldo_after === 0);
    check('session ter-clear setelah sukses', !sessStore.has(111));

    console.log('== 11) riwayat mutasi (global & per user) ==');
    captured.length = 0;
    await MOD.showWebsaldoLogs(mkCtx(), 1);
    cap = lastCap('edit');
    check('riwayat global tampil 3 mutasi', !!cap && /Total: <b>3<\/b> mutasi/.test(cap.text));
    captured.length = 0;
    await MOD.showWebsaldoLogs(mkCtx(), 1, 1);
    cap = lastCap('edit');
    check('riwayat per user tampil', !!cap && /User Web ID:<\/b> <code>1<\/code>/.test(cap.text));
    captured.length = 0;
    await MOD.showWebsaldoLogs(mkCtx(), 1, 777);
    cap = lastCap('edit');
    check('riwayat user tanpa mutasi → kosong', !!cap && /Belum ada mutasi/.test(cap.text));

    console.log('== 12) perintah cepat /websaldo ==');
    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo' } }));
    cap = lastCap('reply');
    check('/websaldo tanpa argumen → menu + petunjuk', !!cap && /SALDO WEB \(TOKO WEBKUOTA\)/.test(cap.text) && /websaldo 6281234567890 50000/.test(cap.text));

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 628111000002' } }));
    cap = lastCap('reply');
    check('/websaldo 1 argumen → bantuan format', !!cap && /Format salah/.test(cap.text));

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 628111000002 100000' } }));
    cap = lastCap('reply');
    check('/websaldo add → sukses, saldo user 2 = 100000', !!cap && /BERTAMBAH/.test(cap.text) && dbGet(`SELECT saldo FROM web_users WHERE id = 2`).saldo === 100000);

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 08111000002 -30000' } }));
    cap = lastCap('reply');
    check('/websaldo 08xx -30000 → saldo user 2 = 70000', !!cap && /DIKURANGI/.test(cap.text) && dbGet(`SELECT saldo FROM web_users WHERE id = 2`).saldo === 70000);

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 62811100000 50000' } }));
    cap = lastCap('reply');
    check('/websaldo no. kurang 1 digit → daftar kandidat mirip (tidak auto-apply)', !!cap && /nomor mirip/.test(cap.text) && JSON.stringify(cap.extra).includes('websaldo_user_2'));
    check('saldo user 2 TIDAK berubah oleh fallback', dbGet(`SELECT saldo FROM web_users WHERE id = 2`).saldo === 70000);

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 628777000999 50000' } }));
    cap = lastCap('reply');
    check('/websaldo no. tidak terdaftar → pesan jelas', !!cap && /tidak terdaftar/.test(cap.text));

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo 628111000002 abc' } }));
    cap = lastCap('reply');
    check('/websaldo nominal aneh → pesan invalid', !!cap && /Nominal tidak valid/.test(cap.text));

    captured.length = 0;
    await MOD.quickWebsaldo(mkCtx({ message: { text: '/websaldo list' } }));
    cap = lastCap('reply');
    check('/websaldo list → tombol daftar user', !!cap && JSON.stringify(cap.extra).includes('websaldo_list'));

    console.log('== 13) user web id aneh ==');
    captured.length = 0;
    await MOD.promptWebsaldoAmount(mkCtx(), 999, 'add');
    cap = lastCap('reply');
    check('prompt nominal user tidak ada → error jelas', !!cap && /tidak ditemukan/.test(cap.text));

    console.log('== 14) callback router ppob.js (parsir statis) ==');
    const parse = (data) => data.split(':')[1];
    let a = parse('adm:websaldo_list_3');
    check('websaldo_list_3 → hal 3', (parseInt(a.split('_').pop(), 10) || 1) === 3);
    a = parse('adm:websaldo_ulog_5_2');
    const wp = a.split('_');
    check('websaldo_ulog_5_2 → uid 5 hal 2', parseInt(wp[2], 10) === 5 && (parseInt(wp[3], 10) || 1) === 2);
    a = parse('adm:websaldo_user_12');
    check('websaldo_user_12 → id 12', parseInt(a.replace('websaldo_user_', ''), 10) === 12);
    check("'websaldo_ulog_5_2' TIDAK cocok prefix websaldo_user_", !'websaldo_ulog_5_2'.startsWith('websaldo_user_'));
    check("'websaldo_user_5' TIDAK cocok prefix websaldo_ulog_", !'websaldo_user_5'.startsWith('websaldo_ulog_'));
    check("'websaldo_logs_2' TIDAK cocok prefix websaldo_list_", !'websaldo_logs_2'.startsWith('websaldo_list_'));

    console.log(`\n===================== HASIL: ${pass} lolos, ${fail} gagal =====================`);
    process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
