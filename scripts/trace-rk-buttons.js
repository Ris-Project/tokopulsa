// ============================================================
// 🔍 TRACE-RK-BUTTONS — simulasikan tekan tombol reply keyboard
//   PPOB ("📱 Download APK", tombol admin, dll) melalui SELURUH
//   middleware asli bot-ppob.js + modules/ppob.js, dengan Telegram
//   API DI-MOCK (tidak ada kirim nyata ke Telegram) dan SQLite
//   DO backend di-backends oleh node:sqlite (memory).
// Jalankan: node scripts/trace-rk-buttons.js
// ============================================================
process.on('unhandledRejection', (e) => {
    console.error('💥 UNHANDLED REJECTION:', (e && e.stack) || e);
});

const path = require('path');
const REPO = '/home/z/my-project/bot-gmail-buyer';

// ---------- 1) BACKEND SQLite DO shim (node:sqlite) ----------
const Shim = require(path.join(REPO, 'shims', 'better-sqlite3.js'));
const { DatabaseSync } = require('node:sqlite');
const rdb = new DatabaseSync(':memory:');
const __sqlApi = {
    exec(text, ...args) {
        let rows = [], rowsWritten = 0, rowsRead = 0;
        const stmts = (args && args.length) ? [String(text)] : String(text).split(';').map((s) => s.trim()).filter(Boolean);
        for (const st of stmts) {
            const stmt = rdb.prepare(st);
            const isRead = (typeof stmt.reader === 'boolean') ? stmt.reader : /select|pragma\s+\w+\(|values/i.test(st);
            if (isRead) { const rs = stmt.all(...(args || [])); rows = rs; rowsRead = rs.length; }
            else { const info = stmt.run(...(args || [])); rowsWritten = Number(info.changes) || 0; }
        }
        return { toArray: () => rows, rows, rowsWritten, rowsRead };
    },
};
Shim.__setBackend({ storage: { sql: __sqlApi } }, {});
console.log('✅ shim sqlite backend (node:sqlite) terpasang');

// ---------- 2) Muat seluruh bot PPOB (TANPA launch) ----------
require(path.join(REPO, 'src', 'bot-ppob.js'));

const ADMIN_ID = 7545471466;

function mkUpdate(updateId, text, userId, msgId) {
    return {
        update_id: updateId,
        message: {
            message_id: msgId,
            from: { id: userId, is_bot: false, first_name: 'Owner', username: 'ownertest' },
            chat: { id: userId, type: 'private', first_name: 'Owner', username: 'ownertest' },
            date: Math.floor(Date.now() / 1000),
            text,
        },
    };
}

async function main() {
    await new Promise((r) => setTimeout(r, 500));
    const bot = global.__ppobBotInstance;
    if (!bot) { console.error('❌ __ppobBotInstance tidak ada'); process.exit(1); }
    console.log('✅ bot instance didapat');

    // ---- tangkap error handler bawaan: tampilkan STACK penuh ----
    bot.catch((err, ctx) => {
        console.error('🧨 [TRACE] bot.catch STACK:', (err && err.stack) || err);
        console.error('   updateType:', ctx && ctx.updateType, '| text:', ctx && ctx.message && ctx.message.text);
    });

    // ---- ppobInit: buka DB + tabel + config ----
    try {
        if (typeof global.ppobInit === 'function') await global.ppobInit();
    } catch (e) {
        console.error('⚠️ ppobInit gagal (lanjut):', (e && e.message) || e);
    }

    // ---- seed data minimal: user admin ada di tabel users ----
    try {
        rdb.exec(`CREATE TABLE IF NOT EXISTS ppob_users (user_id INTEGER PRIMARY KEY, username TEXT, first_name TEXT, saldo INTEGER DEFAULT 0, role TEXT DEFAULT 'member', is_blocked INTEGER DEFAULT 0, blocked_reason TEXT, reseller_until INTEGER, reseller_trx_count INTEGER DEFAULT 0, referred_by INTEGER)`);
        rdb.exec(`INSERT OR REPLACE INTO ppob_users (user_id, username, first_name, saldo) VALUES (${ADMIN_ID}, 'ownertest', 'Owner', 50000)`);
        rdb.exec(`CREATE TABLE IF NOT EXISTS ppob_transactions (ref_id TEXT, user_id INTEGER, produk TEXT, nomor TEXT, harga_jual INTEGER, harga_modal INTEGER, status TEXT, created_at TEXT)`);
        rdb.exec(`CREATE TABLE IF NOT EXISTS ppob_bot_settings (key TEXT PRIMARY KEY, value TEXT, type TEXT, file_id TEXT, updated_at TEXT)`);
        console.log('✅ seed data admin siap');
    } catch (e) { console.warn('⚠️ seed:', (e && e.message) || e); }

    // ---- MOCK Telegram API ----
    // PENTING: Telegraf membuat instance Telegram BARU per update
    // (handleUpdate → new Telegram(token)), jadi mengganti bot.telegram TIDAK
    // cukup — patch di Telegram.prototype.callApi (choke point semua API call,
    // termasuk jalur ctx.reply / ctx.replyWithPhoto yang di-patch blockquote &
    // styleppob di prototype).
    const calls = [];
    const telegrafMod = require('telegraf');
    const TelegramClass = telegrafMod.Telegram || (telegrafMod.default && telegrafMod.default.Telegram);
    const __origCallApi = TelegramClass.prototype.callApi;
    TelegramClass.prototype.callApi = async function (method, payload, ...rest) {
        let entry = { api: String(method), args: '' };
        try { entry.args = JSON.stringify(payload, (k, v) => (typeof v === 'string' && v.length > 160 ? v.slice(0, 160) + '…' : v)).slice(0, 450); }
        catch (e) { entry.args = '(unserializable)'; }
        calls.push(entry);
        console.log(`  📡 TG ${String(method)}  ${entry.args}`);
        const mid = 9000 + calls.length;
        if (method === 'getMe') return { id: 9051446083, is_bot: true, first_name: 'MockBot', username: 'mockbot' };
        if (method === 'sendMessage') return { message_id: mid, chat: { id: (payload && payload.chat_id) || ADMIN_ID }, date: Math.floor(Date.now() / 1000), text: (payload && payload.text) || '' };
        if (method === 'sendPhoto') return { message_id: mid, chat: { id: (payload && payload.chat_id) || ADMIN_ID }, date: Math.floor(Date.now() / 1000), photo: [{ file_id: 'MOCKPHOTO', width: 1, height: 1 }] };
        if (method === 'sendDocument') return { message_id: mid, chat: { id: (payload && payload.chat_id) || ADMIN_ID }, date: Math.floor(Date.now() / 1000), document: { file_id: 'MOCKDOC', file_name: 'mock.apk', file_size: 709673 } };
        if (method === 'editMessageText' || method === 'editMessageCaption' || method === 'editMessageReplyMarkup') return { message_id: (payload && payload.message_id) || 9001, chat: { id: (payload && payload.chat_id) || ADMIN_ID }, date: Math.floor(Date.now() / 1000), text: 'edited' };
        return { ok: true, result: true, file_id: 'MOCKFILE' };
    };
    // tetap ganti bot.telegram (utk panggilan langsung bot.telegram.X)
    bot.telegram = new Proxy({}, {
        get(_t, prop) {
            if (prop === 'then' || typeof prop === 'symbol') return undefined;
            return async (...args) => {
                const method = String(prop);
                const payload = (method === 'getMe' || method === 'deleteMessage' || method === 'answerCbQuery') ? (args[0] && typeof args[0] === 'object' ? args[0] : (typeof args[0] === 'number' ? { chat_id: args[0] } : {})) : args[1] || args[0];
                return TelegramClass.prototype.callApi({ __mockDirect: true }, method, payload && typeof payload === 'object' ? payload : { a: payload });
            };
        },
    });
    console.log('✅ Telegram API di-mock (prototype.callApi + bot.telegram)');

    const runOne = async (label, upd) => {
        console.log(`\n════════ ${label} ════════`);
        calls.length = 0;
        try {
            await bot.handleUpdate(upd);
            console.log(`✔️ selesai tanpa throw — ${calls.length} panggilan API`);
        } catch (e) {
            console.error(`💥 THROW: ${(e && e.stack) || e}`);
        }
        await new Promise((r) => setTimeout(r, 800));
    };

    const U = ADMIN_ID;
    await runOne('TEKAN: 📱 Download APK (admin)', mkUpdate(1, '📱 Download APK', U, 551));
    await runOne('TEKAN: 🛡️ Panel Admin (admin)', mkUpdate(2, '🛡️ Panel Admin', U, 552));
    await runOne('TEKAN: 🛒 List Transaksi (admin)', mkUpdate(3, '🛒 List Transaksi', U, 553));
    await runOne('TEKAN: 💸 Kelola Saldo User (admin)', mkUpdate(4, '💸 Kelola Saldo User', U, 554));
    await runOne('TEKAN: 🛒 List Transaksi LAGI (state rk_admin)', mkUpdate(5, '🛒 List Transaksi', U, 555));
    await runOne('TEKAN: 🧑‍💻 Chat Admin (admin)', mkUpdate(6, '🧑‍💻 Chat Admin', U, 556));
    await runOne('TEKAN: 🛒 List Transaksi (BUKAN admin — harus ditolak)', mkUpdate(7, '🛒 List Transaksi', 999000111, 557));
    await runOne('TEKAN: 🎛️ ON/OFF Metode Topup (admin, state hilang)', mkUpdate(8, '🎛️ ON/OFF Metode Topup', U, 558));
    console.log('\n🏁 SELESAI');
    process.exit(0);
}

main().catch((e) => { console.error('💥 FATAL:', (e && e.stack) || e); process.exit(1); });
