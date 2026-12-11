// ============================================================
// shims/egress-relay.js — KLIEN RELAY EGRESS IP STATIS (H2H OKECONNECT)
// ------------------------------------------------------------
// MASALAH: Cloudflare Workers TIDAK punya egress IP tetap. Request
// keluar (fetch) ke h2h.okeconnect.com berasal dari IP publik
// Cloudflare yang BERGANTI-GANTI (mis. 104.23.225.116 <-> 104.23.225.117,
// bahkan bisa IP lain) -> whitelist IP di dashboard OkeConnect H2H
// selalu ketolak ("IP tidak terdaftar").
//
// 🟩 RELAY-V4 — PENYEBAB "error code: 1003" (kasus aktual 2026-12-03):
//   fetch() dari Workers ke URL ber-IP LITERAL (mis.
//   http://163.52.135.145:3025/ping) DITOLAK oleh edge Cloudflare:
//   HTTP 403, body "error code: 1003" (Direct IP access not allowed).
//   Dari Node/VPS biasa URL yang sama sehat (200 OK) — jadi relay,
//   port, kunci, dan whitelist semuanya BENAR; satu-satunya yang
//   rusak adalah transport fetch() di Workers. Dokumentasi Cloudflare
//   & komunitas: "Direct IP access is not allowed in Workers".
//
//   SOLUSI v4: untuk base URL relay ber-IP literal, request dikirim
//   lewat TRANSPORT SOCKET — koneksi TCP mentah via `cloudflare:sockets`
//   `connect()` (dipbolehkan untuk IP non-Cloudflare & port non-25),
//   lalu protokol HTTP/1.1 dibangun manual (header + body, dukung
//   Content-Length & Transfer-Encoding: chunked). Fetch() biasa tetap
//   dipakai sebagai fallback (base URL ber-HOSTNAME selalu via fetch).
//
// SOLUSI DASAR: relay kecil (tools/static-ip-relay.js) dijalankan di
//   satu VPS milik user yang IP-nya STATIS. Seluruh request ke host
//   allowlist (default: okeconnect.com) dikirim ke relay dalam bentuk
//   amplop TERENKRIPSI AES-256-GCM (kunci bersama OKEC_PROXY_KEY),
//   relay yang melakukan fetch dari IP statisnya, lalu mengembalikan
//   hasil terenkripsi. Kredensial H2H (memberID/pin/password) TIDAK
//   pernah lewat dalam bentuk terbaca.
//
// Konfigurasi (seting.json atau Secrets/vars Workers — dipetakan
// oleh shims/runtime.js):
//   OKEC_PROXY_URL   http://IP_VPS:8788  (boleh dipisah koma utk
//                    beberapa relay fallback, mis. kalau OkeConnect
//                    minta minimal 3 IP -> jalankan relay di 3 VPS)
//   OKEC_PROXY_KEY   passphrase bersama (min 16 char), sama dgn
//                    RELAY_KEY di server VPS
//   OKEC_PROXY_HOSTS daftar host yang di-relay (default
//                    "okeconnect.com") — dipisah koma. Host lain
//                    (Telegram, QRIS, dll) TETAP langsung.
//
// Dipakai oleh shims/https.js (titik tunggu request https/axios).
// Jangan dipakai langsung dari file src/ (panel/VPS memakai Node
// https asli, di sana egress sudah statis).
// ============================================================

// ---------- baca konfigurasi (runtime override + seting.json VFS + env) ----------
// 🟩 v2 RUNTIME OVERRIDE: globalThis.__OKEC_RELAY_RUNTIME boleh diisi langsung
//   oleh Panel Admin PPOB (🔧 Relay IP Statis) dan disimpan di tabel
//   bot_settings ('okec_relay_url' / 'okec_relay_key' / 'okec_relay_hosts').
//   Hasilnya: URL relay bisa dipasang/diganti dari Telegram TANPA deploy ulang.
//   Prioritas per-field: runtime override > env > seting.json > default.
//   rt.url === '' (string kosong) = admin sengaja MEMATIKAN relay.
function __readRelayCfg() {
    let seting = {};
    try {
        const fsShim = require('./fs.js');
        const raw = fsShim.__vfs && fsShim.__vfs.get('seting.json');
        if (raw) seting = JSON.parse(Buffer.from(raw).toString('utf8'));
    } catch (e) { /* panel/VPS: VFS tidak ada — pakai env saja */ }
    const env = (typeof process !== 'undefined' && process.env) || {};
    const pick = (k, d) => String((env[k] !== undefined && env[k] !== '' ? env[k] : (seting[k] !== undefined ? seting[k] : d)) || '').trim();
    const rt = (typeof globalThis !== 'undefined' && globalThis.__OKEC_RELAY_RUNTIME) || null;
    const rtStr = (v) => (v === undefined || v === null ? null : String(v).trim());
    const urlRaw = rt ? ((rtStr(rt.url) !== null) ? rtStr(rt.url) : pick('OKEC_PROXY_URL', '')) : pick('OKEC_PROXY_URL', '');
    const keyRaw = rt ? ((rtStr(rt.key) !== null && rtStr(rt.key) !== '') ? rtStr(rt.key) : pick('OKEC_PROXY_KEY', '')) : pick('OKEC_PROXY_KEY', '');
    const hostsRaw = rt ? ((rtStr(rt.hosts) !== null && rtStr(rt.hosts) !== '') ? rtStr(rt.hosts) : pick('OKEC_PROXY_HOSTS', 'okeconnect.com')) : pick('OKEC_PROXY_HOSTS', 'okeconnect.com');
    const urls = urlRaw
        .split(',').map(s => s.trim()).filter(Boolean)
        .map(s => (/^https?:\/\//i.test(s) ? s : 'http://' + s).replace(/\/+$/, ''));
    const key = keyRaw.trim();
    const hosts = hostsRaw
        .toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    return { urls, key, hosts };
}

// 🟩 v2: pasang/hapus konfigurasi runtime dari Panel Admin (dipanggil ppob.js)
//   cfg null  -> hapus override (kembali ke seting.json/env)
//   cfg objek -> { url, key, hosts } (string; '' = matikan / pakai default)
function __applyRuntimeRelayCfg(cfg) {
    if (typeof globalThis === 'undefined') return;
    if (cfg === null || cfg === undefined) {
        globalThis.__OKEC_RELAY_RUNTIME = null;
        return;
    }
    globalThis.__OKEC_RELAY_RUNTIME = {
        url: String(cfg.url !== undefined && cfg.url !== null ? cfg.url : ''),
        key: String(cfg.key !== undefined && cfg.key !== null ? cfg.key : ''),
        hosts: String(cfg.hosts !== undefined && cfg.hosts !== null ? cfg.hosts : ''),
    };
}

function __hostMatches(hostname, hosts) {
    const h = String(hostname || '').toLowerCase();
    return hosts.some(x => h === x || h.endsWith('.' + x));
}

// ---------- kripto: AES-256-GCM, kunci = SHA-256(passphrase) ----------
function __enc(s) { return new TextEncoder().encode(String(s)); }
function __dec(b) { return new TextDecoder().decode(b); }

async function __deriveKey(secret) {
    const raw = await crypto.subtle.digest('SHA-256', __enc(String(secret)));
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function __seal(obj, secret) {
    const key = await __deriveKey(secret);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, __enc(JSON.stringify(obj)));
    const all = new Uint8Array(iv.length + ct.byteLength);
    all.set(iv, 0);
    all.set(new Uint8Array(ct), iv.length);
    return Buffer.from(all).toString('base64');
}

async function __unseal(b64, secret) {
    const all = Buffer.from(String(b64 || ''), 'base64');
    if (all.length < 13) throw new Error('amplop relay rusak');
    const iv = all.subarray(0, 12);
    const ct = all.subarray(12);
    const key = await __deriveKey(secret);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(__dec(pt));
}

function __nonce() {
    const b = crypto.getRandomValues(new Uint8Array(8));
    return Buffer.from(b).toString('hex');
}

function __timeoutSignal(ms) {
    try { return AbortSignal.timeout(Math.max(1000, Number(ms) || 30000)); }
    catch (e) { return undefined; }
}

function __sleep(ms) { return new Promise(r => setTimeout(r, Math.max(0, Number(ms) || 0))); }

// ============================================================
// 🟩 RELAY-V4: TRANSPORT HTTP MENTAH DI ATAS TCP (cloudflare:sockets)
// ============================================================

// Deteksi host IP-literal (IPv4 "a.b.c.d" atau IPv6 "[..]/a:b:c").
function __isIpLiteralHost(hostname) {
    const h = String(hostname || '').replace(/^\[/, '').replace(/\]$/, '');
    if (!h) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // IPv4
    if (/^[0-9a-fA-F:]+$/.test(h) && h.includes(':')) return true; // IPv6
    return false;
}

// Koneksi TCP mentah. Hook globalThis.__RELAY_SOCKET_CONNECT boleh dipasang
// oleh skrip tes (Node) — di Workers memakai modul `cloudflare:sockets`.
async function __socketConnect(hostname, port) {
    const hook = (typeof globalThis !== 'undefined') ? globalThis.__RELAY_SOCKET_CONNECT : null;
    if (typeof hook === 'function') return hook(hostname, port);
    let mod = null;
    try { mod = await import('cloudflare:sockets'); }
    catch (e) { throw new Error('modul cloudflare:sockets tidak tersedia di runtime ini (' + ((e && e.message) || e) + ')'); }
    if (!mod || typeof mod.connect !== 'function') throw new Error('cloudflare:sockets.connect tidak tersedia');
    return mod.connect({ hostname: String(hostname), port: Number(port) }, { allowHalfOpen: false });
}

// Parser respons HTTP/1.1 dari buffer mentah (mendukung Content-Length
// dan Transfer-Encoding: chunked). Return bentuk mirip Response:
// { status, headers:{get}, text() }
function __dechunk(b) {
    const out = [];
    let pos = 0;
    const td = new TextDecoder('utf-8', { fatal: false });
    for (;;) {
        // cari akhir baris ukuran (CRLF)
        let eol = pos;
        while (eol + 1 < b.length && !(b[eol] === 13 && b[eol + 1] === 10)) eol++;
        if (eol + 1 >= b.length) throw new Error('format chunked rusak (baris ukuran tidak ketemu)');
        const line = td.decode(b.subarray(pos, eol));
        const semi = line.indexOf(';');
        const size = parseInt((semi >= 0 ? line.slice(0, semi) : line).trim(), 16);
        if (!Number.isFinite(size) || size < 0) throw new Error('format chunked rusak: ' + line.slice(0, 40));
        pos = eol + 2;
        if (size === 0) break; // akhir chunk — trailer diabaikan
        if (pos + size > b.length) throw new Error('chunked tidak lengkap (respons terpotong)');
        out.push(b.subarray(pos, pos + size));
        pos += size;
        if (b[pos] === 13 && b[pos + 1] === 10) pos += 2;
    }
    let total = 0;
    for (const c of out) total += c.length;
    const res = new Uint8Array(total);
    let o = 0;
    for (const c of out) { res.set(c, o); o += c.length; }
    return res;
}

function __parseHttp11(buf) {
    // cari pemisah header/body CRLFCRLF
    let sep = -1;
    for (let i = 0; i + 3 < buf.length; i++) {
        if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) { sep = i; break; }
    }
    if (sep < 0) throw new Error('respons HTTP tidak lengkap (akhir header tidak ketemu)');
    const td = new TextDecoder('utf-8', { fatal: false });
    const head = td.decode(buf.subarray(0, sep));
    let body = buf.subarray(sep + 4);
    const lines = head.split('\r\n');
    const status = parseInt(String(lines[0] || '').split(/\s+/)[1] || '0', 10) || 0;
    const hmap = {};
    for (const line of lines.slice(1)) {
        const i = line.indexOf(':');
        if (i > 0) hmap[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    const te = String(hmap['transfer-encoding'] || '').toLowerCase();
    if (te.indexOf('chunked') >= 0) body = __dechunk(body);
    else if (hmap['content-length'] !== undefined) {
        const len = parseInt(hmap['content-length'], 10);
        if (Number.isFinite(len) && len >= 0 && len <= body.length) body = body.subarray(0, len);
    }
    return {
        status,
        headers: { get: (k) => (hmap[String(k).toLowerCase()] !== undefined ? hmap[String(k).toLowerCase()] : null) },
        text: async () => td.decode(body),
    };
}

// Satu request HTTP/1.1 lengkap via socket TCP (selalu http: plaintext).
async function __socketHttp(method, urlStr, headersObj, bodyStr, timeoutMs) {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:') throw new Error('transport socket hanya untuk http (bukan ' + u.protocol + ')');
    const port = Number(u.port) || 80;
    const tmo = Math.max(1000, Number(timeoutMs) || 30000);
    let sock;
    try { sock = await __socketConnect(u.hostname, port); }
    catch (e) { throw new Error('koneksi TCP gagal: ' + ((e && e.message) || e)); }
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        try { sock.close(); } catch (e) {}
    }, tmo);
    try {
        const enc = new TextEncoder();
        const path = (u.pathname || '/') + (u.search || '');
        const headLines = [String(method).toUpperCase() + ' ' + path + ' HTTP/1.1', 'Host: ' + u.host];
        for (const k of Object.keys(headersObj || {})) headLines.push(k + ': ' + String(headersObj[k]));
        headLines.push('Connection: close');
        headLines.push('Content-Length: ' + (bodyStr ? enc.encode(bodyStr).byteLength : 0));
        const writer = sock.writable.getWriter();
        await writer.write(enc.encode(headLines.join('\r\n') + '\r\n\r\n'));
        if (bodyStr) await writer.write(enc.encode(bodyStr));
        // 🟩 RELAY-V4b: JANGAN kirim FIN (writer.close) sebelum membaca balasan!
        //   Server relay (Node http) otomatis menutup koneksi begitu menerima
        //   FIN (allowHalfOpen=false) — balasan yang tertunda selama relay
        //   memanggil OkeConnect (ratusan ms) ikut TERBUANG (terbukti di tes:
        //   FIN tiba tanpa satu byte balasan). Request dianggap lengkap via
        //   Content-Length; penutupan dilakukan oleh SERVER (Connection: close)
        //   setelah membalas, dan kita membaca sampai EOF.
        try { writer.releaseLock(); } catch (e) {}
        const chunks = [];
        let total = 0;
        const reader = sock.readable.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength) {
                chunks.push(value);
                total += value.byteLength;
                if (total > 8 * 1024 * 1024) throw new Error('respons relay terlalu besar (>8MB)');
            }
        }
        if (timedOut) throw new Error('timeout ' + tmo + 'ms (socket)');
        const all = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { all.set(c, off); off += c.byteLength; }
        return __parseHttp11(all);
    } catch (e) {
        if (timedOut) throw new Error('timeout ' + tmo + 'ms (socket)');
        throw e;
    } finally {
        clearTimeout(timer);
        try { sock.close(); } catch (e) {}
    }
}

// Satu exchange HTTP dgn pemilihan transport otomatis:
//   • host IP-literal -> socket dulu (fetch() di Workers menolak IP-literal,
//     error code 1003), lalu fetch sebagai cadangan.
//   • host hostname   -> fetch biasa (paling murah).
// Return bentuk ternormalisasi: { status, headers:{get}, text() }
// 🟩 RELAY-V4c: catat error transport socket TERAKHIR — dipakai pesan diagnosa
//    agar owner melihat ALASAN SEBENARNYA (mis. "koneksi TCP gagal: ... refused")
//    LANGSUNG di Telegram, tanpa harus membaca log panel.
let __lastSockErr = null;

async function __exchange(method, urlStr, headersObj, bodyStr, timeoutMs) {
    let u = null;
    try { u = new URL(urlStr); } catch (e) { throw new Error('URL relay tidak valid: ' + urlStr); }
    const transports = __isIpLiteralHost(u.hostname) ? ['socket', 'fetch'] : ['fetch'];
    let lastErr = null;
    for (const t of transports) {
        try {
            if (t === 'socket') return await __socketHttp(method, urlStr, headersObj, bodyStr, timeoutMs);
            const res = await fetch(urlStr, {
                method: String(method).toUpperCase(),
                headers: headersObj || {},
                body: (String(method).toUpperCase() === 'GET' || String(method).toUpperCase() === 'HEAD') ? undefined : (bodyStr || undefined),
                signal: __timeoutSignal(timeoutMs),
            });
            let text = '';
            try { text = await res.text(); } catch (e) {}
            return {
                status: res.status,
                headers: { get: (k) => { try { return res.headers.get(k); } catch (e) { return null; } } },
                text: async () => text,
            };
        } catch (e) {
            lastErr = e;
            if (t === 'socket') { try { __lastSockErr = String((e && e.message) || e).slice(0, 160); } catch (eRec) {} }
            try { console.warn('[egress-relay] transport ' + t + ' gagal utk ' + urlStr + ': ' + ((e && e.message) || e)); } catch (e2) {}
        }
    }
    throw lastErr || new Error('semua transport gagal');
}

// ---------- v3 DIAGNOSTIK RELAY ----------
//   1) status non-200 -> body dibaca & dibuka (kalau tersegel) utk ambil
//      pesan asli relay; kalau HTML -> panel hosting yang menjawab (relay
//      mati/stop); kalau "error code: 1xxx" -> edge Cloudflare menolak
//      (harusnya tidak terjadi lagi dgn transport socket v4).
async function __describeBadStatus(res, base, key) {
    let body = '';
    try { body = await res.text(); } catch (e) {}
    let ct = '';
    try { ct = String((res.headers && res.headers.get && res.headers.get('content-type')) || ''); } catch (e) {}
    let detail = '';
    let parsed = null;
    try { parsed = JSON.parse(body); } catch (e) {}
    if (parsed && typeof parsed.d === 'string') {
        // relay menjawab error TERSEGEL (server unseal gagal / kunci salah)
        try {
            const env = await __unseal(parsed.d, key);
            detail = 'pesan relay: ' + ((env && env.e) || '(kosong)');
        } catch (e2) {
            detail = 'error tersegel TAK BISA dibuka dgn OKEC_PROXY_KEY aktif → hampir pasti OKEC_PROXY_KEY ≠ RELAY_KEY di server relay (samakan keduanya)';
        }
    } else if (/<html[\s>]|<!doctype/i.test(body) || /text\/html/i.test(ct)) {
        detail = 'yang menjawab BUKAN aplikasi relay (halaman HTML panel/proxy hosting) → server relay MATI/stop/exited — Start lagi di panel, lalu cek http://host:port/ping';
    } else if (body && /error code: 1\d{3}/i.test(body)) {
        // 🟩 RELAY-V4c: edge Cloudflare menolak fetch() ke IP-literal — itu NORMAL
        //    (bukan masalah). Masalah sebenarnya: transport socket TCP gagal dulu
        //    SEBELUM fetch dipakai — tampilkan alasannya agar owner langsung tahu
        //    (mis. "koneksi TCP gagal: ... refused" = relay mati di VPS).
        detail = 'respons: ' + String(body).replace(/\s+/g, ' ').trim().slice(0, 140) + ' → ditolak edge Cloudflare utk fetch() ke IP-literal (NORMAL, bukan ini masalahnya). MASALAH SEBENARNYA: jalur socket TCP ke relay juga gagal: ' + (__lastSockErr || 'tidak tercatat') + ' → kalau isinya "koneksi TCP gagal: ... refused/timeout" = aplikasi relay di VPS MATI/berhenti — Start lagi server relay di panel hosting, lalu cek ulang';
    } else if (body) {
        detail = 'respons: ' + String(body).replace(/\s+/g, ' ').trim().slice(0, 140);
    } else {
        detail = 'tanpa isi respons';
    }
    return 'relay HTTP ' + res.status + ' (' + base + '): ' + detail;
}

// Probe GET /ping (tanpa kredensial) — membedakan "aplikasi relay hidup tapi
// kunci salah" vs "server relay mati/offline".
async function __pingProbe(base) {
    try {
        const res = await __exchange('GET', base + '/ping', { 'user-agent': 'bot-gmail-buyer-relay/1.0' }, undefined, 8000);
        const rawTxt = await res.text().catch(() => '');
        let j = null;
        try { j = JSON.parse(rawTxt); } catch (e) {}
        if (res.status >= 200 && res.status < 300 && j && j.ok === true) {
            const upMin = Math.floor(Number(j.uptime || 0) / 60);
            return base + ' → /ping OK (uptime ' + upMin + ' mnt): aplikasi relay HIDUP, jadi kemungkinan OKEC_PROXY_KEY ≠ RELAY_KEY di VPS';
        }
        // 🟩 RELAY-V4c: 403 "error code: 1xxx" dari fetch fallback = edge menolak
        //    IP-literal (normal). Pesan diagnosa harus mengarah ke MASALAH NYATA:
        //    socket TCP gagal → relay mati/offline.
        if (/error code: 1\d{3}/i.test(rawTxt)) {
            return base + ' → /ping: fetch ditolak edge Cloudflare (normal utk IP-literal); jalur socket TCP gagal: ' + (__lastSockErr || '-') + ' → artinya aplikasi relay MATI/offline — Start lagi server relay di panel hosting, lalu cek ulang';
        }
        return base + ' → /ping HTTP ' + res.status + ' (respons bukan aplikasi relay)';
    } catch (e) {
        return base + ' → /ping gagal (' + ((e && e.message) || e) + '): aplikasi relay MATI/offline — Start server relay di panel & pastikan port bisa diakses publik';
    }
}

async function __pingDiag(urls) {
    const parts = [];
    for (const base of (urls || [])) {
        try { parts.push(await __pingProbe(base)); } catch (e) { /* jangan pernah ganggu alur utama */ }
    }
    return parts.length ? ' [diag: ' + parts.join(' | ') + ']' : '';
}

// Satu percobaan request ke relay (dipakai relayFetch & relayAskIp).
// return { ok:true, env } atau { ok:false, error, retryable }
async function __attemptRelay(base, path, payloadObj, cfg, timeoutMs) {
    let d;
    try { d = await __seal(payloadObj, cfg.key); }
    catch (e) { return { ok: false, error: 'gagal menyegel amplop: ' + ((e && e.message) || e), retryable: false }; }
    let res;
    try {
        res = await __exchange('POST', base + path, {
            'content-type': 'application/json',
            'user-agent': 'bot-gmail-buyer-relay/1.0',
        }, JSON.stringify({ d }), timeoutMs || 30000);
    } catch (e) {
        return { ok: false, error: 'relay tak terjangkau (' + base + '): ' + ((e && e.message) || e), retryable: true };
    }
    if (!(res.status >= 200 && res.status < 300)) {
        const msg = await __describeBadStatus(res, base, cfg.key);
        // 5xx/429 = sementara (panel restart, overload) -> boleh retry 1x.
        // 400/403/404 = pasti (kunci/URL salah) -> jangan buang waktu.
        return { ok: false, error: msg, retryable: (res.status >= 500 || res.status === 429) };
    }
    let j;
    try { j = JSON.parse(await res.text()); }
    catch (e) {
        let t = '';
        try { t = String(await res.text()).slice(0, 120); } catch (e2) {}
        return { ok: false, error: 'relay (' + base + ') balas bukan JSON: ' + (t || ((e && e.message) || e)), retryable: false };
    }
    let env;
    try { env = await __unseal(j.d, cfg.key); }
    catch (e) {
        return { ok: false, error: 'amplop balasan relay (' + base + ') tak bisa dibuka dgn kunci aktif: ' + ((e && e.message) || e), retryable: false };
    }
    if (!env || env.ok !== true) return { ok: false, error: (env && env.e) || 'relay error', retryable: false };
    return { ok: true, env };
}

// ---------- relay: fetch target via VPS IP statis ----------
// return null bila relay tidak dikonfigurasi.
// return { status, body } bila sukses.
// throw bila semua relay gagal (caller fallback ke langsung).
async function relayFetch(targetUrlStr, timeoutMs) {
    const cfg = __readRelayCfg();
    if (!cfg.urls.length || !cfg.key) return null;
    let lastErr = null;
    for (const base of cfg.urls) {
        // 🟩 v3: retry 1x utk kegagalan sementara (network / 5xx / 429)
        let out = await __attemptRelay(base, '/r', { u: String(targetUrlStr), ts: Date.now(), n: __nonce(), tmo: Math.max(5000, Number(timeoutMs) || 30000) }, cfg, timeoutMs || 30000);
        if (!out.ok && out.retryable) {
            try { console.warn('[egress-relay] ' + base + ' gagal sementara (' + out.error + ') -> retry 1x dlm 1.5 dtk'); } catch (e2) {}
            await __sleep(1500);
            out = await __attemptRelay(base, '/r', { u: String(targetUrlStr), ts: Date.now(), n: __nonce(), tmo: Math.max(5000, Number(timeoutMs) || 30000) }, cfg, timeoutMs || 30000);
        }
        if (out.ok) {
            const env = out.env;
            const body = env.b64 !== undefined
                ? Buffer.from(String(env.b64 || ''), 'base64').toString('utf8')
                : String(env.b || '');
            return { status: env.status || 200, body };
        }
        lastErr = out.error;
        try { console.warn('[egress-relay] ' + base + ' gagal: ' + out.error); } catch (e2) {}
    }
    const diag = await __pingDiag(cfg.urls);
    throw new Error((lastErr || 'relay tidak dapat dihubungi') + diag);
}

// ---------- relay: tanya IP publik VPS relay ----------
async function relayAskIp(timeoutMs) {
    const cfg = __readRelayCfg();
    if (!cfg.urls.length || !cfg.key) return null;
    let lastErr = null;
    for (const base of cfg.urls) {
        // 🟩 v3: retry 1x utk kegagalan sementara (network / 5xx / 429)
        let out = await __attemptRelay(base, '/ip', { ip: 1, ts: Date.now(), n: __nonce() }, cfg, timeoutMs || 15000);
        if (!out.ok && out.retryable) {
            try { console.warn('[egress-relay] /ip ' + base + ' gagal sementara (' + out.error + ') -> retry 1x dlm 1.5 dtk'); } catch (e2) {}
            await __sleep(1500);
            out = await __attemptRelay(base, '/ip', { ip: 1, ts: Date.now(), n: __nonce() }, cfg, timeoutMs || 15000);
        }
        if (out.ok) {
            return { via: 'relay', ip: String(out.env.ip || ''), relay: base, total: cfg.urls.length };
        }
        lastErr = out.error;
        try { console.warn('[egress-relay] /ip ' + base + ' gagal: ' + out.error); } catch (e2) {}
    }
    const diag = await __pingDiag(cfg.urls);
    return { via: 'relay-error', error: (lastErr || 'relay tidak dapat dihubungi') + diag, relay: cfg.urls.join(', ') };
}

function relayEnabled() {
    const cfg = __readRelayCfg();
    return !!(cfg.urls.length && cfg.key);
}

function relayConfigSummary() {
    const cfg = __readRelayCfg();
    return {
        enabled: !!(cfg.urls.length && cfg.key),
        urls: cfg.urls,
        hosts: cfg.hosts,
        // 🟩 v2: kunci aktif ikut ditampilkan (khusus panel admin — admin
        //   butuh nilai yang SAMA utk RELAY_KEY di VPS)
        key: cfg.key,
        hasRuntimeOverride: !!(typeof globalThis !== 'undefined' && globalThis.__OKEC_RELAY_RUNTIME),
    };
}

module.exports = {
    __readRelayCfg,
    __hostMatches,
    __seal,
    __unseal,
    __applyRuntimeRelayCfg,
    relayFetch,
    relayAskIp,
    relayEnabled,
    relayConfigSummary,
    // 🟩 RELAY-V4: helper transport (diekspos utk tes & diagnosa)
    __isIpLiteralHost,
    __socketConnect,
    __socketHttp,
    __parseHttp11,
    __dechunk,
    __exchange,
};
module.exports.default = module.exports;
