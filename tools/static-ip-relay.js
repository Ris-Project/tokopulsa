#!/usr/bin/env node
// ============================================================
// 🟩 FIX-IP-GONTA-GANTI — STATIC-IP RELAY untuk H2H OKECONNECT
// ============================================================
// MASALAH
//   Bot (Cloudflare Workers) memanggil h2h.okeconnect.com dari IP
//   publik Cloudflare yang BERGANTI-GANTI (mis. 104.23.225.116 dan
//   104.23.225.117, bahkan bisa IP lain kapan saja) sehingga whitelist
//   IP di dashboard OkeConnect H2H selalu ketolak.
//
// SOLUSI
//   Jalankan file ini di SATU VPS yang IP-nya STATIS:
//       RELAY_KEY="passphrase-bersama" node static-ip-relay.js
//   lalu di seting.json bot isi:
//       "OKEC_PROXY_URL": "http://IP_VPS:8788"
//       "OKEC_PROXY_KEY": "passphrase-bersama"
//   dan whitelist IP VPS ini (SATU IP, tidak pernah berubah) di
//   dashboard OkeConnect. Semua request H2H bot otomatis keluar dari
//   IP VPS ini — TIDAK gonta-ganti lagi.
//
// KEAMANAN
//   • Semua payload bot <-> relay TERENKRIPSI AES-256-GCM (kunci =
//     SHA-256(RELAY_KEY)) — kredensial H2H (memberID/pin/password)
//     tidak pernah lewat dalam bentuk terbaca di internet.
//   • Timestamp + nonce unik per request (anti-replay).
//   • Tujuan fetch DIBATASI allowlist host (default: okeconnect.com)
//     — server ini BUKAN open proxy.
//   • Kalau relay mati, bot otomatis fallback langsung (IP Workers) —
//     bot tetap hidup, hanya whitelist yang bisa bicara.
//
// SYARAT: Node.js >= 18 (ada global fetch & crypto.subtle).
// Jalankan permanen (pilih salah satu):
//   • pm2 start static-ip-relay.js --name okec-relay
//   • nohup node static-ip-relay.js > relay.log 2>&1 &
//   • systemd (lihat PANDUAN-IP-STATIS.txt)
//
// PORT firewall: buka port TCP 8788 (atau RELAY_PORT) dari luar.
// ============================================================
'use strict';

const http = require('http');
const crypto = require('crypto');

// 🟩 VPS-GRATIS: panel Pterodactyl (hosting bot gratis) menyuntikkan env
//   SERVER_PORT — port WAJIB dipakai (tidak bisa 8788). Urutan:
//   RELAY_PORT (manual) > SERVER_PORT (panel gratis) > PORT > 8788 (VPS biasa).
const RELAY_PORT = Number(process.env.RELAY_PORT || process.env.SERVER_PORT || process.env.PORT || 8788);
const RELAY_BIND = process.env.RELAY_BIND || '0.0.0.0';
const RELAY_KEY = String(process.env.RELAY_KEY || '').trim();
const RELAY_HOSTS = String(process.env.RELAY_HOSTS || 'okeconnect.com')
    .toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const MAX_SKEW_MS = Number(process.env.RELAY_MAX_SKEW_MS || 5 * 60 * 1000);
const MAX_BODY = 1024 * 1024; // 1 MB

if (!RELAY_KEY) {
    console.error('FATAL: RELAY_KEY belum diisi. Contoh:  RELAY_KEY="rahasia-kuat-2024" node static-ip-relay.js');
    process.exit(1);
}

// ---------- kripto: SAMA dengan shims/egress-relay.js ----------
// FORMAT AMPLOP (harus identik dgn Web Crypto di sisi bot):
//   base64( iv[12] || ciphertext || tag[16] )  — tag GCM di AKHIR.
//   (Web Crypto subtle.encrypt = ciphertext+tag; Node = ct & tag terpisah.)
function deriveKey(secret) {
    return crypto.createHash('sha256').update(String(secret), 'utf8').digest(); // Buffer 32B
}
const KEY = deriveKey(RELAY_KEY);

function seal(obj, keyOverride) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', keyOverride || KEY, iv);
    const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag(); // 16B
    return Buffer.concat([iv, ct, tag]).toString('base64');
}

function unseal(b64, keyOverride) {
    const all = Buffer.from(String(b64 || ''), 'base64');
    if (all.length < 12 + 16 + 2) throw new Error('amplop rusak');
    const iv = all.subarray(0, 12);
    const body = all.subarray(12);
    const tag = body.subarray(body.length - 16);
    const ct = body.subarray(0, body.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyOverride || KEY, iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8'));
}

// ---------- anti-replay: nonce unik + timestamp ----------
const seenNonces = new Map(); // nonce -> expiry
setInterval(() => {
    const now = Date.now();
    for (const [n, exp] of seenNonces) if (exp < now) seenNonces.delete(n);
}, 60 * 1000).unref();

function checkFresh(payload) {
    const now = Date.now();
    if (!payload || typeof payload.ts !== 'number' || Math.abs(now - payload.ts) > MAX_SKEW_MS) {
        throw new Error('timestamp melewati batas (jam VPS vs server tidak sinkron?)');
    }
    if (!payload.n) throw new Error('nonce kosong');
    if (seenNonces.has(payload.n)) throw new Error('nonce dipakai ulang (replay)');
    seenNonces.set(payload.n, now + MAX_SKEW_MS * 2);
}

// ---------- allowlist host tujuan ----------
function hostAllowed(u, hosts) {
    let url;
    try { url = new URL(u); } catch (e) { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const h = url.hostname.toLowerCase();
    const ok = (hosts || RELAY_HOSTS).some(x => h === x || h.endsWith('.' + x));
    return ok ? url : null;
}

// ---------- deteksi IP publik VPS (cache 6 jam) ----------
let cachedIp = { ip: '', at: 0 };
async function getPublicIp() {
    if (cachedIp.ip && Date.now() - cachedIp.at < 6 * 3600 * 1000) return cachedIp.ip;
    const endpoints = ['https://api.ipify.org/?format=json', 'https://api64.ipify.org/?format=json'];
    for (const ep of endpoints) {
        try {
            const r = await fetch(ep, { signal: AbortSignal.timeout(10000) });
            const j = await r.json();
            if (j && j.ip) { cachedIp = { ip: String(j.ip), at: Date.now() }; return cachedIp.ip; }
        } catch (e) { /* coba endpoint berikutnya */ }
    }
    throw new Error('gagal mendeteksi IP publik (cek koneksi keluar VPS)');
}

// ---------- helper fetch target (Node >= 18) ----------
async function fetchTarget(urlObj, timeoutMs) {
    if (typeof fetch !== 'function') throw new Error('Node >= 18 diperlukan (global fetch tidak ada)');
    const res = await fetch(urlObj.toString(), {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept': 'text/plain' },
        signal: AbortSignal.timeout(Math.max(5000, Number(timeoutMs) || 60000)),
    });
    const body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body };
}

// ---------- HTTP server ----------
function createRelayServer(opts = {}) {
    const key = opts.key || KEY;
    const hosts = opts.hosts || RELAY_HOSTS;
    const getIp = opts.getPublicIp || getPublicIp; // injeksi utk tes
    const stats = { relayed: 0, errors: 0, started: Date.now() };

    const server = http.createServer(async (req, res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        const send = (code, obj) => {
            const b = JSON.stringify(obj);
            res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(b);
        };

        // GET /ping — cek konektivitas (tanpa rahasia)
        if (req.method === 'GET' && req.url.split('?')[0] === '/ping') {
            return send(200, { ok: true, t: new Date().toISOString(), hosts, uptime: Math.floor((Date.now() - stats.started) / 1000) });
        }

        if (req.method !== 'POST') return send(404, { ok: false, e: 'not found' });

        // baca body (maks 1MB, JSON)
        let raw = '';
        let overflow = false;
        req.on('data', c => { raw += c; if (raw.length > MAX_BODY) { overflow = true; req.destroy(); } });
        req.on('error', () => {});
        await new Promise(r => req.on('end', r).on('close', r));
        if (overflow || res.writableEnded) return;
        let outer;
        try { outer = JSON.parse(raw); } catch (e) { return send(400, { ok: false, e: 'body bukan JSON' }); }
        if (!outer || typeof outer.d !== 'string') return send(400, { ok: false, e: 'amplop d kosong' });

        let payload;
        try { payload = unseal(outer.d, key); }
        catch (e) {
            stats.errors++;
            return send(403, { d: seal({ ok: false, e: 'kunci salah / amplop rusak: ' + e.message, ts: Date.now(), n: 'err' }, key) });
        }

        // POST /r — relay request H2H
        if (req.url.split('?')[0] === '/r') {
            try {
                checkFresh(payload);
                const urlObj = hostAllowed(payload.u, hosts);
                if (!urlObj) throw new Error('host tujuan tidak diizinkan (allowlist: ' + hosts.join(',') + ')');
                const out = await fetchTarget(urlObj, payload.tmo);
                stats.relayed++;
                return send(200, { d: seal({ ok: true, status: out.status, b64: out.body.toString('base64'), ts: Date.now(), n: 'r' + (payload.n || '') }, key) });
            } catch (e) {
                stats.errors++;
                return send(200, { d: seal({ ok: false, e: (e && e.message) || String(e), ts: Date.now(), n: 'e' + (payload.n || '') }, key) });
            }
        }

        // POST /ip — IP publik VPS (utk tombol 🌐 Cek IP Server di bot)
        if (req.url.split('?')[0] === '/ip') {
            try {
                checkFresh(payload);
                const ip = await getIp();
                return send(200, { d: seal({ ok: true, ip, ts: Date.now(), n: 'ip' + (payload.n || '') }, key) });
            } catch (e) {
                stats.errors++;
                return send(200, { d: seal({ ok: false, e: (e && e.message) || String(e), ts: Date.now(), n: 'x' + (payload.n || '') }, key) });
            }
        }

        return send(404, { ok: false, e: 'not found' });
    });
    server.stats = stats;
    return server;
}

// ---------- start ----------
// 🟩 VPS-GRATIS: dipisah jadi fungsi startRelay() supaya bisa dipanggil
//   dari relay-start-panel.js (panel hosting bot tidak punya kolom env,
//   wrapper di-require, bukan dijalankan langsung).
function startRelay() {
    if (startRelay.__done) return startRelay.__done; // cegah dobel listen
    const server = createRelayServer();
    server.listen(RELAY_PORT, RELAY_BIND, async () => {
        console.log('============================================================');
        console.log('🟩 STATIC-IP RELAY untuk OkeConnect H2H — AKTIF');
        console.log('   Listen : ' + RELAY_BIND + ':' + RELAY_PORT);
        console.log('   Hosts  : ' + RELAY_HOSTS.join(', '));
        try {
            const ip = await getPublicIp();
            console.log('   IP publik VPS ini: ' + ip);
            console.log('   ➜ WHITELIST IP INI di dashboard OkeConnect (1 IP, tidak berubah).');
        } catch (e) {
            console.log('   IP publik: gagal dideteksi — ' + e.message);
        }
        console.log('   Cek sehat: curl http://127.0.0.1:' + RELAY_PORT + '/ping');
        console.log('============================================================');
    });
    process.on('uncaughtException', (e) => console.error('[relay] uncaught:', e && e.message));
    process.on('unhandledRejection', (e) => console.error('[relay] unhandled:', e && (e.message || e)));
    startRelay.__done = server;
    return server;
}

if (require.main === module) startRelay();

module.exports = { createRelayServer, startRelay, seal, unseal, deriveKey };
