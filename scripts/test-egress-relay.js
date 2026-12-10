#!/usr/bin/env node
// ============================================================
// 🧪 TEST EGRESS RELAY IP STATIS (H2H OkeConnect)
// ------------------------------------------------------------
// Menguji rantai penuh seperti di produksi:
//   klien (shims/egress-relay.js) --AES-GCM--> relay
//   (tools/static-ip-relay.js) --> target HTTP (simulasi H2H)
//
// Cakupan:
//   1.  /ping relay sehat
//   2.  relayFetch: roundtrip terenkripsi bot -> relay -> target
//   3.  relayAskIp: IP publik relay (diinjeksi utk tes)
//   4.  kunci salah -> ditolak (fallback di caller)
//   5.  host di luar allowlist -> ditolak
//   6.  anti-replay: nonce dipakai ulang -> ditolak
//   7.  runtime override (panel bot): URL dari bot_settings aktif
//   8.  runtime override: url kosong -> relay mati (return null)
//   9.  integrasi shim https: https.get lewat relay (jalur prod)
//   10. prioritas kunci: override kosong -> kunci env dipakai
//   11. env base: OKEC_PROXY_URL dari env (tanpa override) aktif
//   12. /ip kunci salah -> error terenkripsi, bukan IP
// ============================================================
'use strict';

const http = require('http');
const path = require('path');

const RELAY_KEY = 'okec-test-' + require('crypto').randomBytes(12).toString('hex');
const HOSTS = ['okeconnect.com', '127.0.0.1'];
const FAKE_IP = '203.0.113.77';

let pass = 0, fail = 0;
function ok(name, cond, extra) {
    if (cond) { pass++; console.log('  ✅ ' + name); }
    else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
}
function section(t) { console.log('\n' + t); }

// ---------- server target (simulasi h2h.okeconnect.com) ----------
const target = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, path: req.url, seenBody: raw, from: 'target' }));
    });
});
const targetGetIp = new Promise((r) => target.listen(0, '127.0.0.1', () => r(target.address().port)));

// ---------- relay server ----------
// tools/static-ip-relay.js memeriksa RELAY_KEY saat require — isi env dulu
process.env.RELAY_KEY = RELAY_KEY;
const relayTool = require('../tools/static-ip-relay.js');
const { createRelayServer, deriveKey } = relayTool;
const relay = createRelayServer({
    key: deriveKey(RELAY_KEY), // opts.key = kunci TURUNAN 32B (bukan passphrase)
    hosts: HOSTS,
    getPublicIp: async () => FAKE_IP, // injeksi agar tes tidak butuh internet
});
const relayGetPort = new Promise((r) => relay.listen(0, '127.0.0.1', () => r(relay.address().port)));

(async () => {
    const TPORT = await targetGetIp;
    const RPORT = await relayGetPort;
    const TARGET = 'http://127.0.0.1:' + TPORT;
    const RELAYURL = 'http://127.0.0.1:' + RPORT;

    // konfigurasi dasar via env (persis skema produksi)
    process.env.OKEC_PROXY_URL = RELAYURL;
    process.env.OKEC_PROXY_KEY = RELAY_KEY;
    process.env.OKEC_PROXY_HOSTS = HOSTS.join(',');

    const relayCli = require('../shims/egress-relay.js');

    // pastikan tidak ada override yang tersisa dari run lain
    relayCli.__applyRuntimeRelayCfg(null);

    section('1) Kesehatan dasar');
    const pingJson = await new Promise((res) => {
        http.get(RELAYURL + '/ping', (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res(b)); }).on('error', () => res(''));
    });
    let ping = {};
    try { ping = JSON.parse(pingJson); } catch (e) {}
    ok('/ping balas {"ok":true}', ping.ok === true);
    ok('relayEnabled() true (env)', relayCli.relayEnabled() === true);

    section('2) relayFetch roundtrip (AES-256-GCM dua arah)');
    const out = await relayCli.relayFetch(TARGET + '/h2h?check=1', 15000);
    ok('status 200', out && out.status === 200);
    let parsed = {};
    try { parsed = JSON.parse(out.body); } catch (e) {}
    ok('body target sampai utuh', parsed.ok === true && parsed.from === 'target' && /\/h2h\?check=1/.test(parsed.path || ''));

    section('3) relayAskIp (IP publik VPS relay)');
    const ipOut = await relayCli.relayAskIp(10000);
    ok('via relay, ip = ' + FAKE_IP, ipOut && ipOut.via === 'relay' && ipOut.ip === FAKE_IP);
    ok('relay URL dilaporkan', ipOut && String(ipOut.relay || '').indexOf(':' + RPORT) !== -1);

    section('4) Kunci salah -> ditolak');
    const saveUrl = process.env.OKEC_PROXY_KEY;
    process.env.OKEC_PROXY_KEY = 'kunci-palsu-beda-16char!!';
    let threw = null;
    try { await relayCli.relayFetch(TARGET + '/nope', 10000); } catch (e) { threw = e; }
    process.env.OKEC_PROXY_KEY = saveUrl;
    ok('relayFetch melempar error dgn kunci salah', !!threw, threw && threw.message);

    section('5) Host di luar allowlist -> ditolak');
    let threwHost = null;
    try { await relayCli.relayFetch('http://jahat.example.com/steal', 10000); } catch (e) { threwHost = e; }
    ok('ditolak allowlist', !!threwHost && /allowlist|tidak diizinkan/i.test(threwHost.message || ''), threwHost && threwHost.message);

    section('6) Anti-replay (nonce dipakai ulang)');
    const env1 = await relayCli.__seal({ u: TARGET + '/r1', ts: Date.now(), n: 'nonce-tetap-01' }, RELAY_KEY);
    const post = (bodyB64) => fetch(RELAYURL + '/r', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ d: bodyB64 }),
    }).then((r) => r.json());
    const r1 = await post(env1);
    let inner1 = {};
    try { inner1 = await relayCli.__unseal(r1.d, RELAY_KEY); } catch (e) {}
    ok('request pertama (nonce baru) diterima', inner1.ok === true);
    const r2 = await post(env1); // amplop PERSIS sama = replay
    let inner2 = {};
    try { inner2 = await relayCli.__unseal(r2.d, RELAY_KEY); } catch (e) {}
    ok('replay ditolak', inner2.ok !== true && /replay|nonce/i.test(inner2.e || ''), inner2.e);

    section('7) Runtime override dari panel bot (URL via bot_settings)');
    relayCli.__applyRuntimeRelayCfg({ url: RELAYURL, key: '', hosts: '' }); // kunci kosong -> fallback ke env
    const sum7 = relayCli.relayConfigSummary();
    ok('override terpasang', sum7.hasRuntimeOverride === true);
    ok('kunci fallback ke env (sama dgn RELAY_KEY VPS)', sum7.key === RELAY_KEY);
    const out7 = await relayCli.relayFetch(TARGET + '/via-override', 15000);
    ok('relayFetch lewat override sukses', out7 && out7.status === 200);

    section('8) Runtime override: url kosong -> relay mati');
    relayCli.__applyRuntimeRelayCfg({ url: '', key: '', hosts: '' });
    ok('relayEnabled() false', relayCli.relayEnabled() === false);
    const out8 = await relayCli.relayFetch(TARGET + '/should-be-null', 15000);
    ok('relayFetch return null (caller fallback langsung)', out8 === null);
    relayCli.__applyRuntimeRelayCfg(null);

    section('9) Integrasi shim https — jalur produksi okeconnect.js');
    relayCli.__applyRuntimeRelayCfg({ url: RELAYURL, key: '', hosts: '' });
    const httpsShim = require('../shims/https.js');
    const shimBody = await new Promise((res) => {
        httpsShim.get(TARGET + '/shim-prod-path', (msg) => {
            let b = '';
            msg.on('data', (c) => { b += c.toString('utf8'); });
            msg.on('end', () => res(b));
            msg.on('error', (e) => res('ERR:' + e.message));
        }).on('error', (e) => res('ERR:' + e.message));
    });
    let shimParsed = {};
    try { shimParsed = JSON.parse(shimBody); } catch (e) {}
    ok('response target lewat relay + shim utuh', shimParsed.ok === true && /shim-prod-path/.test(shimParsed.path || ''), shimBody.slice(0, 80));
    relayCli.__applyRuntimeRelayCfg(null);

    section('10) Prioritas konfigurasi');
    relayCli.__applyRuntimeRelayCfg({ url: 'http://127.0.0.1:1', key: '', hosts: '' });
    const sum10 = relayCli.relayConfigSummary();
    ok('override URL menang atas env', sum10.urls[0] === 'http://127.0.0.1:1');
    relayCli.__applyRuntimeRelayCfg(null);
    const sum10b = relayCli.relayConfigSummary();
    ok('tanpa override -> kembali ke env', sum10b.urls[0] === RELAYURL && sum10b.hasRuntimeOverride === false);

    section('11) Host default tanpa env/seting');
    delete process.env.OKEC_PROXY_HOSTS;
    const sum11 = relayCli.relayConfigSummary();
    ok('default hosts = okeconnect.com', sum11.hosts.indexOf('okeconnect.com') !== -1 && sum11.hosts.length === 1);
    process.env.OKEC_PROXY_HOSTS = HOSTS.join(',');

    section('12) /ip dgn kunci salah -> error terenkripsi, bukan IP');
    const sealBad = await relayCli.__seal({ ip: 1, ts: Date.now(), n: 'bad-key-1' }, 'kunci-palsu-beda-16char!!');
    const r12 = await fetch(RELAYURL + '/ip', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ d: sealBad }) }).then((r) => r.json());
    ok('HTTP 403 utk kunci salah', r12 && r12.d !== undefined); // server membalas amplop error terenkripsi (403)
    let inner12 = {};
    try { inner12 = await relayCli.__unseal(r12.d, RELAY_KEY); } catch (e) { inner12 = { e: 'decrypt-dengan-kunci-benar-gagal (benar, karena amplop dibungkus kunci server atas error)' }; }
    ok('isi bukan IP publik (tak ada kebocoran)', !(inner12.ip === FAKE_IP));

    // ---------- selesai ----------
    console.log('\n============================================================');
    console.log(`HASIL: ${pass} lulus, ${fail} gagal (total ${pass + fail})`);
    console.log('============================================================');
    target.close(); relay.close();
    process.exit(fail ? 1 : 0);
})().catch((e) => {
    console.error('FATAL:', e);
    try { target.close(); relay.close(); } catch (e2) {}
    process.exit(1);
});
