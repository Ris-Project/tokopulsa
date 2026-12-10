// ============================================================
// TEST APK — fitur download APK Tokopulsa (web + bot Telegram).
// Menguji: modules/apkfile.js (parse versi, pilih terbaru, fetch
// bytes, kirim via file_id/upload), route web GET /apk (+alias,
// header, rate limit, kartu di halaman, /api/config), wiring
// bot (menu, __PPOB_EXACT, handler) + muat penuh src/bot-ppob.js
// (stub telegraf/axios/winston) & simulasikan klik tombol
// "📱 Download APK".
// Jalankan: node scripts/test-apk.js
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const REPO = path.join(__dirname, '..');
process.chdir(REPO);

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- mock global fetch (GitHub API) ----------
const APKBITS = Buffer.concat([Buffer.from('PK\u0003\u0004FAKE-APK-TOKOPULSA-'), crypto.randomBytes(758825 - 26)]);
let mockMode = 'ok';   // 'ok' | 'raw500'
const ghCalls = [];
const __realFetch = globalThis.fetch;
globalThis.fetch = async function (url, init) {
    const u = String(url);
    ghCalls.push({ url: u, headers: (init && init.headers) || null });
    // ambil bytes APK (raw)
    if (u.indexOf('api.github.com/repos/Ris-Project/bot-gmail-buyer/contents/apk/tokopulsa-v1.0.0-5.apk') >= 0) {
        if (mockMode === 'raw500') return new Response('server err', { status: 500 });
        return new Response(APKBITS, { status: 200, headers: { 'content-type': 'application/vnd.github.raw' } });
    }
    // daftar isi folder apk/ (metadata)
    if (u === 'https://api.github.com/repos/Ris-Project/bot-gmail-buyer/contents/apk?ref=main') {
        return new Response(JSON.stringify([
            { type: 'file', name: 'tokopulsa-v0.9.0-1.apk', size: 600000 },
            { type: 'file', name: 'tokopulsa-v1.0.0-5.apk', size: APKBITS.length },
            { type: 'file', name: 'readme.md', size: 12 },
            { type: 'dir', name: 'subfolder' },
        ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{"message":"mock 404"}', { status: 404, headers: { 'content-type': 'application/json' } });
};

(async () => {
    // ================= FASE 0: wiring statis =================
    console.log('== FASE 0: wiring file (statis) ==');
    const srcPpob = fs.readFileSync(path.join(REPO, 'src/modules/ppob.js'), 'utf8');
    const srcMenuppob = fs.readFileSync(path.join(REPO, 'src/modules/menuppob.js'), 'utf8');
    const srcBotPpob = fs.readFileSync(path.join(REPO, 'src/bot-ppob.js'), 'utf8');
    const srcWebkuota = fs.readFileSync(path.join(REPO, 'src/webkuota.js'), 'utf8');
    const srcWorkerEntry = fs.readFileSync(path.join(REPO, 'shims/worker-entry.js'), 'utf8');
    check('ppob.js: apk_download terdaftar di __PPOB_EXACT', /__PPOB_EXACT = new Set\(\['apk_download'/.test(srcPpob));
    check('ppob.js: handler apk_download ada', /if \(data === 'apk_download'\)/.test(srcPpob));
    check('menuppob.js: tombol 📱 Download APK di menu utama', srcMenuppob.indexOf("PBTN('📱 Download APK', 'apk_download')") >= 0);
    check('bot-ppob.js: modules/apkfile di static map (bundle Workers)', srcBotPpob.indexOf("'modules/apkfile': require('./modules/apkfile')") >= 0 && srcBotPpob.indexOf("'apkfile': require('./modules/apkfile')") >= 0);
    check('webkuota.js: route GET /apk ada', srcWebkuota.indexOf("pathname === '/apk'") >= 0);
    check('webkuota.js: kartu Download APK di tab Info', srcWebkuota.indexOf('Download APK') >= 0);
    // 🟩 v3.1.1: router worker (gerbang DO + stateless) WAJIB meneruskan /apk ke
    //   webkuota — tanpa ini /apk dijawab JSON "unknown do route" dan browser
    //   menyimpannya sebagai "apk.json" (bukan file APK).
    const apkGateCount = (srcWorkerEntry.match(/url\.pathname === '\/apk'/g) || []).length;
    check('worker-entry.js: /apk diteruskan ke webkuota (gerbang DO + stateless)', apkGateCount >= 2, 'ditemukan ' + apkGateCount + ' gerbang');
    check('worker-entry.js: /download-apk ikut diteruskan', srcWorkerEntry.indexOf("url.pathname === '/download-apk'") >= 0);
    check('webkuota.js: respons gagal /apk = halaman HTML (bukan JSON)', srcWebkuota.indexOf('APK belum bisa diunduh') >= 0);
    // 🟩 APK terbaru = tokopulsa-v1.0.0-7.apk (intent owner: -5 dihapus dari
    //   repo, modul apkfile otomatis memakai -7 — commit c2f25ac).
    check('file APK ada di repo (apk/tokopulsa-v1.0.0-7.apk)', (() => { try { return fs.statSync(path.join(REPO, 'apk/tokopulsa-v1.0.0-7.apk')).size === 758825; } catch (e) { return false; } })());

    // ================= FASE 1: unit modules/apkfile.js =================
    console.log('== FASE 1: modules/apkfile.js (unit) ==');
    const initApkFile = require(path.join(REPO, 'src', 'modules', 'apkfile.js'));
    const M = initApkFile();
    check('singleton globalThis.__APKFILE_MOD', globalThis.__APKFILE_MOD === M);
    check('versionLabel: tokopulsa-v1.0.0-5.apk -> v1.0.0 (build 5)', M.versionLabel('tokopulsa-v1.0.0-5.apk') === 'v1.0.0 (build 5)');
    check('versionLabel: tanpa build -> v1.2.3', M.versionLabel('app-v1.2.3.apk') === 'v1.2.3');
    check('pickNewest: pilih versi terbaru', M.pickNewest(['tokopulsa-v0.9.0-1.apk', 'tokopulsa-v1.0.0-5.apk', 'tokopulsa-v1.0.0-10.apk', 'tokopulsa-v1.0.1-2.apk', 'bukan.txt']) === 'tokopulsa-v1.0.1-2.apk');
    check('pickNewest: build 10 > build 5', M.pickNewest(['tokopulsa-v1.0.0-5.apk', 'tokopulsa-v1.0.0-10.apk']) === 'tokopulsa-v1.0.0-10.apk');
    M._resetForTest();
    const info1 = await M.resolve(true);
    check('resolve: pilih APK terbaru dari folder apk/ repo', info1 && info1.name === 'tokopulsa-v1.0.0-5.apk' && info1.path === 'apk/tokopulsa-v1.0.0-5.apk', JSON.stringify(info1));
    check('resolve: ukuran ikut dari GitHub', info1.size === APKBITS.length);
    check('quickInfo: metadata tanpa network', M.quickInfo().name === 'tokopulsa-v1.0.0-5.apk' && M.quickInfo().version === 'v1.0.0 (build 5)' && M.quickInfo().available === true);
    const fb = await M.fetchBytes();
    check('fetchBytes: ok + isi sesuai mock', fb.ok && Buffer.isBuffer(fb.buf) && fb.buf.length === APKBITS.length && fb.buf.equals(APKBITS));
    check('fetchBytes: pakai Authorization Bearer', (() => { const c = ghCalls.find((x) => x.url.indexOf('contents/apk/tokopulsa') >= 0); return !!(c && c.headers && String(c.headers.Authorization || '').indexOf('Bearer ') === 0); })());
    mockMode = 'raw500'; M._resetForTest();
    const fbErr = await M.fetchBytes();
    check('fetchBytes: gagal rapi saat GitHub error 500', !fbErr.ok && /HTTP 500/.test(fbErr.error || ''));
    mockMode = 'ok'; M._resetForTest();

    // ---- sendToChat (fake bot + fake DB bot_settings) ----
    function fakeDb(seed) {
        const m = new Map(seed || []);
        return {
            m,
            dbGet: async (sql, params) => { return m.has(params[0]) ? { value: m.get(params[0]) } : undefined; },
            dbRun: async (sql, params) => { m.set(params[0], params[1]); },
        };
    }
    let sendDocCalls = [];
    function fakeBot(fidReturn) {
        return {
            telegram: {
                sendDocument: async (chatId, doc, opts) => {
                    sendDocCalls.push({ chatId, doc, opts });
                    if (typeof doc === 'string' && doc === 'FID_RUSAK') throw new Error('file_id invalid');
                    return { message_id: 2, document: { file_id: fidReturn } };
                },
            },
        };
    }
    sendDocCalls = [];
    const db1 = fakeDb();
    const r1 = await M.sendToChat({ bot: fakeBot('FID_A'), chatId: 111, dbGet: db1.dbGet, dbRun: db1.dbRun });
    check('sendToChat: kirim pertama = UPLOAD (source buffer + filename)', r1.ok && r1.via === 'upload' && Buffer.isBuffer(sendDocCalls[0].doc.source) && sendDocCalls[0].doc.filename === 'tokopulsa-v1.0.0-5.apk', JSON.stringify(r1));
    check('sendToChat: caption berisi versi + parse_mode HTML', /v1\.0\.0 \(build 5\)/.test((sendDocCalls[0].opts || {}).caption || '') && (sendDocCalls[0].opts || {}).parse_mode === 'HTML');
    check('sendToChat: file_id tersimpan ke bot_settings', db1.m.get('apk_file_id::tokopulsa-v1.0.0-5.apk') === 'FID_A');
    sendDocCalls = [];
    const r2 = await M.sendToChat({ bot: fakeBot('FID_A'), chatId: 112, dbGet: db1.dbGet, dbRun: db1.dbRun });
    check('sendToChat: kirim kedua = RESEND file_id (instan)', r2.ok && r2.via === 'file_id' && sendDocCalls[0].doc === 'FID_A');
    sendDocCalls = [];
    const db3 = fakeDb([['apk_file_id::tokopulsa-v1.0.0-5.apk', 'FID_RUSAK']]);
    const r3 = await M.sendToChat({ bot: fakeBot('FID_B'), chatId: 113, dbGet: db3.dbGet, dbRun: db3.dbRun });
    const upl3 = sendDocCalls.find((c) => c.doc && c.doc.filename === 'tokopulsa-v1.0.0-5.apk');
    check('sendToChat: file_id rusak -> fallback UPLOAD ulang', r3.ok && r3.via === 'upload' && !!upl3, JSON.stringify(r3));
    mockMode = 'raw500'; M._resetForTest();
    const r4 = await M.sendToChat({ bot: fakeBot('FID_C'), chatId: 114, dbGet: fakeDb().dbGet, dbRun: fakeDb().dbRun });
    check('sendToChat: gagal rapi saat APK tak bisa dimuat', !r4.ok && !!(r4.error || '').match(/HTTP 500/));
    mockMode = 'ok'; M._resetForTest();

    // ================= FASE 2: route web (webkuota.js) =================
    console.log('== FASE 2: route web GET /apk (webkuota.js) ==');
    const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-apk-'));
    fs.mkdirSync(path.join(TMP, 'data-db'), { recursive: true });
    process.env.WEBKUOTA_PORT = '50133';
    const sqlite3Real = require(path.join(REPO, 'scripts', 'lib', 'sqlite3-real'));
    const initWebKuota = require(path.join(REPO, 'src', 'webkuota.js'));
    initWebKuota({
        bot: { telegram: { sendMessage: async () => ({}) } },
        adminIds: [9001],
        axios: { get: async () => { throw new Error('axios stub (test)'); }, post: async () => { throw new Error('axios stub (test)'); }, defaults: { headers: { common: {} } } },
        fs, path, crypto, https,
        sqlite3: sqlite3Real,
        __dirname: TMP,
        NAMA_STORE: 'TOKOPULSA X ORDERKUOTA',
        OKEC_MEMBER_ID: 'OKTEST', OKEC_PIN: '1234', OKEC_PASSWORD: 'pwtest',
        OKEC_H2H_URL: 'https://h2h.okeconnect.com/trx',
        APIQRIS_API_KEY: '', APIQRIS_PRIVATE_KEY: '', APIQRIS_MERCHANT_CODE: '',
        CASAKU_LICENSE_KEY: '', CASAKU_QRIS_ID: '',
    });
    const T = globalThis.__WEBKUOTA_TEST;
    check('hook __WEBKUOTA_TEST terpasang', !!(T && T._internals && T._internals.handleWebKuotaRequest));
    if (!T) process.exit(1);
    check('webkuota & apkfile pakai instance singleton yang sama', T._internals.apkMod === M);
    const H = T._internals.handleWebKuotaRequest;

    const resPage = await H(new Request('http://localhost/', { method: 'GET' }));
    const pageHtml = await resPage.text();
    check('halaman web memuat tombol "Download APK"', /Download APK/.test(pageHtml) && /href="\/apk"/.test(pageHtml));
    // versi & ukuran dirender client-side oleh renderInfo() dari cfg.apk
    // (boot /api/config) — cukup pastikan kode kartunya ikut ter-embed.
    check('halaman web memuat kartu APK dinamis (versi/ukuran dari /api/config)', /var ap=\(cfg&&cfg\.apk\)\|\|\{\};/.test(pageHtml) && /ap\.version/.test(pageHtml) && /ap\.size/.test(pageHtml));

    const resApk = await H(new Request('http://localhost/apk', { method: 'GET' }));
    const bodyApk = Buffer.from(await resApk.arrayBuffer());
    check('GET /apk: 200 + tipe file Android (APK)', resApk.status === 200 && resApk.headers.get('content-type') === 'application/vnd.android.package-archive');
    check('GET /apk: header Content-Disposition attachment + nama file', /attachment; filename="tokopulsa-v1\.0\.0-5\.apk"/.test(resApk.headers.get('content-disposition') || ''));
    check('GET /apk: isi bytes = file APK (bukan HTML/JSON)', bodyApk.length === APKBITS.length && bodyApk.equals(APKBITS));

    const resApk2 = await H(new Request('http://localhost/webkuota/apk', { method: 'GET' }));
    check('alias /webkuota/apk juga jalan', resApk2.status === 200 && resApk2.headers.get('content-type') === 'application/vnd.android.package-archive');

    const resCfg = await H(new Request('http://localhost/api/config', { method: 'GET' }));
    const cfgJson = await resCfg.json();
    check('/api/config menyertakan info apk', cfgJson.ok && cfgJson.apk && cfgJson.apk.available === true && cfgJson.apk.name === 'tokopulsa-v1.0.0-5.apk' && cfgJson.apk.version === 'v1.0.0 (build 5)' && cfgJson.apk.size === APKBITS.length, JSON.stringify(cfgJson.apk));

    // 🟩 v3.1.1: saat APK gagal dimuat, respons harus HALAMAN HTML (bukan JSON)
    //   — JSON membuat browser menyimpan "apk.json" dan user mengira rusak.
    mockMode = 'raw500'; M._resetForTest();
    const resErr = await H(new Request('http://localhost/apk', { method: 'GET' }));
    const errBody = await resErr.text();
    check('APK gagal dimuat -> 502 halaman HTML ramah (bukan apk.json)', resErr.status === 502 && /text\/html/.test(resErr.headers.get('content-type') || '') && /APK belum bisa diunduh/.test(errBody) && !errBody.trim().startsWith('{'));
    check('halaman error menyebut penyebab (HTTP 500) + tombol kembali', /HTTP 500/.test(errBody) && /Kembali ke Toko/.test(errBody));
    mockMode = 'ok'; M._resetForTest();

    let got429 = false;
    for (let i = 0; i < 40 && !got429; i++) {
        const rr = await H(new Request('http://localhost/apk', { method: 'GET' }));
        if (rr.status === 429) got429 = true;
    }
    check('rate limit download APK per IP aktif (429 setelah 30x/menit, halaman HTML)', got429);

    // ================= FASE 3: muat penuh bot-ppob.js + klik tombol =================
    console.log('== FASE 3: muat src/bot-ppob.js + simulasikan tombol apk_download ==');
    // ---- stub paket eksternal (pola smoke-ppob-load.js) ----
    const Module = require('module');
    const __origLoad = Module._load;
    const captured = { on: {}, command: {}, use: 0 };
    class TelegrafStub {
        constructor(token) {
            this.token = token;
            this.telegram = {
                sendMessage: async () => ({}),
                sendPhoto: async () => ({}),
                sendDocument: async (chatId, doc, opts) => {
                    sendDocCalls.push({ chatId, doc, opts });
                    return { message_id: 3, document: { file_id: 'FID_LIVE_A' } };
                },
                sendChatAction: async () => true,
                editMessageText: async () => true,
                editMessageCaption: async () => true,
                editMessageReplyMarkup: async () => true,
                deleteMessage: async () => true,
                answerCbQuery: async () => true,
                getMe: async () => ({ username: 'testbot' }),
                getFile: async () => ({ file_path: 'x' }),
            };
        }
        use() { captured.use++; return this; }
        on(type, fn) { (captured.on[type] = captured.on[type] || []).push(fn); return this; }
        command(cmds, fn) { for (const c of (Array.isArray(cmds) ? cmds : [cmds])) (captured.command[c] = captured.command[c] || []).push(fn); return this; }
        action() { return this; }
        hears() { return this; }
        catch() { return this; }
        start() { return this; }
        help() { return this; }
        async launch() { return this; }
        async stop() { return this; }
    }
    const STUBS = {
        telegraf: {
            Telegraf: TelegrafStub,
            session: () => async (ctx, next) => { if (next) await next(); },
            Markup: {
                button: {
                    callback: (text, data) => ({ text, callback_data: data }),
                    url: (text, url) => ({ text, url }),
                    switchToChat: (t, q) => ({ switch_inline_query: q || '' }),
                    switchToCurrentChat: (t, q) => ({ switch_inline_query_current_chat: q || '' }),
                },
                inlineKeyboard: (kb) => ({ inline_keyboard: kb }),
                keyboard: (kb) => ({ keyboard: kb }),
                removeKeyboard: () => ({ remove_keyboard: true }),
                forceReply: () => ({ force_reply: true }),
            },
        },
        axios: { get: async () => { throw new Error('axios stub'); }, post: async () => { throw new Error('axios stub'); }, put: async () => { throw new Error('axios stub'); }, create: () => ({ get: async () => { throw new Error('axios stub'); }, post: async () => { throw new Error('axios stub'); } }), defaults: { headers: { common: {} } } },
        winston: {
            createLogger: () => ({ info() {}, error() {}, warn() {}, debug() {}, add() {}, log() {} }),
            format: { combine: (...a) => a, timestamp: () => ({}), printf: () => ({}), simple: () => ({}) },
            transports: { File: function () {}, Console: function () {} },
            addColors: () => {},
        },
        sqlite3: sqlite3Real,
        'better-sqlite3': function () { return {}; },
    };
    Module._load = function (request) {
        if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
        return __origLoad.apply(this, arguments);
    };

    let botPpobOk = false;
    try { require(path.join(REPO, 'src', 'bot-ppob.js')); botPpobOk = true; }
    catch (e) { check('src/bot-ppob.js termuat tanpa error', false, (e && e.stack) || String(e)); }
    check('src/bot-ppob.js termuat tanpa error', botPpobOk);

    const cbHandlers = captured.on['callback_query'] || [];
    check('handler callback_query terdaftar oleh bot PPOB', cbHandlers.length >= 1);
    const cbAnswers = [];
    const fakeCtx = {
        from: { id: 777, first_name: 'Penguji' },
        callbackQuery: { data: 'apk_download', message: { chat: { id: 777 } } },
        chat: { type: 'private', id: 777 },
        answerCbQuery: async (t) => { cbAnswers.push(t || ''); return true; },
        reply: async (text) => ({ message_id: 9, text: String(text).slice(0, 80) }),
        deleteMessage: async () => true,
        editMessageText: async () => true,
    };
    sendDocCalls = [];
    for (const h of cbHandlers) {
        try { await Promise.resolve(h(fakeCtx, async () => {})); } catch (e) { /* handler fallback boleh error sendiri */ }
    }
    const apkSent = sendDocCalls.find((c) => c.chatId === 777 && c.doc && c.doc.filename === 'tokopulsa-v1.0.0-5.apk');
    check('klik tombol apk_download -> bot mengirim file APK ke user', !!apkSent);
    check('APK dikirim dengan caption versi (HTML)', !!(apkSent && /v1\.0\.0 \(build 5\)/.test((apkSent.opts || {}).caption || '') && (apkSent.opts || {}).parse_mode === 'HTML'));
    check('feedback tombol terjawab (answerCbQuery)', cbAnswers.length >= 1);

    Module._load = __origLoad;
    globalThis.fetch = __realFetch;

    console.log(`\n===== TEST APK: ${pass} lolos, ${fail} gagal =====`);
    process.exit(fail ? 1 : 0);
})().catch((e) => {
    console.error('FATAL test-apk:', (e && e.stack) || e);
    process.exit(1);
});
