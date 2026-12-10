/**
 * ============================================================
 * OKECONNECT H2H CLIENT (root) — [FIX SESUAI DOKUMENTASI RESMI]
 * Sumber: https://documenter.getpostman.com/view/5338218/2s93ecv9cE
 * ------------------------------------------------------------
 * Endpoint resmi:
 *  1) Cek Saldo        : GET /trx/balance?memberID=&pin=&password=
 *                        Respons contoh : "Saldo 284.939"
 *  2) Transaksi Global : GET /trx?product=&dest=&refID=&memberID=&pin=&password=
 *                        Respons contoh : "T#210286229 R#113 Three 1.000 T1.089660522887
 *                        akan diproses. Saldo 279.655 - 1.321 = 278.334 @19:08"
 *  3) Open Denom       : GET /trx?product=BBSDN&dest=&qty=&refID=&memberID=&pin=&password=
 *                        (qty minimal 10000, maksimal 10000000 — utk DANA bebas nominal)
 *  4) Cek Status       : GET /trx?product=&dest=&refID=&memberID=&pin=&password=&check=1
 *                        (open denom tambah qty). Respons:
 *                          - "R#999 ... status Sukses. SN: ... Saldo ..."
 *                          - "R#999 ... status Gagal. ... Saldo ..."
 *                          - "Mhn tunggu trx sblmnya selesai: ... status Menunggu Jawaban. ..."
 *                          - "TIDAK ADA transaksi Tujuan xxx pada tgl ... Tidak ada data. Saldo ..."
 *  5) Callback         : GET {url_callback}?refid=&message=  (setting di dashboard)
 * Catatan penting: kata status resmi server = "SUKSES" (bukan "SUCCESS"),
 * jangan bergantung pada pencocokan bahasa Inggris saja.
 * ============================================================
 */
const https = require('https');
const { URL } = require('url');
const seting = require('./seting');

const OKEC_MEMBER_ID = seting.OKEC_MEMBER_ID;
const OKEC_PIN = seting.OKEC_PIN;
const OKEC_PASSWORD = seting.OKEC_PASSWORD;
const OKEC_H2H_URL = seting.OKEC_H2H_URL || 'https://h2h.okeconnect.com/trx';
// [FIX OKECONNECT] Produk open-denom DANA menurut dokumentasi resmi = BBSDN
// (contoh docs: product=BBSDN&dest=...&qty=12345, qty min 10000 / max 10000000).
// Untuk nominal < 10000 dipakai kode denom kecil (D1, D2, dst) — bisa dioverride via seting.
const OKEC_DANA_OPEN_DENOM_PRODUCT = seting.OKEC_DANA_OPEN_DENOM_PRODUCT || 'BBSDN';
const OKEC_DANA_OPEN_DENOM_MIN = Number(seting.OKEC_DANA_OPEN_DENOM_MIN || 10000);

/**
 * Konversi jumlah uang menjadi kode produk denom kecil OKEConnect
 * Contoh: 1000 -> D1, 2000 -> D2, 50000 -> D50, 100000 -> D100
 */
function getDanaProductCode(amount) {
    const val = amount / 1000;
    return `D${val}`;
}

// [FIX OKECONNECT] refID resmi = "Nomor Urut Transaksi User" (contoh docs: 98710, 114, 7777).
// Pastikan hanya berisi digit agar tidak ditolak server.
function normalizeRefId(refId) {
    const digits = String(refId || '').replace(/\D/g, '');
    return digits || String(Date.now());
}

function sendOkeConnectRequest(pathOrUrl, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        try {
            let fullUrl;
            if (/^https?:\/\//i.test(pathOrUrl)) {
                fullUrl = new URL(pathOrUrl);
            } else {
                const base = OKEC_H2H_URL.replace(/\/+$/, '');
                const root = base.replace(/\/trx.*$/i, ''); // https://h2h.okeconnect.com
                fullUrl = new URL(root + pathOrUrl);
            }
            fullUrl.searchParams.append('memberID', OKEC_MEMBER_ID);
            fullUrl.searchParams.append('pin', OKEC_PIN);
            fullUrl.searchParams.append('password', OKEC_PASSWORD);

            for (const [key, value] of Object.entries(params || {})) {
                if (value === undefined || value === null || String(value) === '') continue;
                fullUrl.searchParams.append(key, String(value));
            }

            // 🔒 [SECURITY+TUNING] URL TIDAK dicetak mentah lagi — URL berisi
            //    memberID/pin/password OKEConnect (bisa bocor ke log panel).
            //    Cukup path+query tanpa kredensial, dan hanya saat DEBUG.
            try {
                const __safeUrl = fullUrl.pathname + (fullUrl.search || '').replace(/(memberID|pin|password)=[^&]*/gi, '$1=***');
                if (process.env.DEBUG_OKEC) console.log(`[OKEConnect] Request: ${__safeUrl}`);
            } catch (e) {}

            const options = {
                hostname: fullUrl.hostname,
                path: fullUrl.pathname + fullUrl.search,
                method: 'GET',
                timeout: timeoutMs,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                    'Accept': 'text/plain'
                }
            };

            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', chunk => { data += chunk; });
                res.on('end', () => {
                    // ⚡ [TUNING] response dipotong 300 char (dulu full response
                    //    dicetak tiap transaksi = log panel membengkak & lambat)
                    console.log(`[OKEConnect] Response: ${String(data).slice(0, 300)}`);
                    resolve(parseOkeConnectResponse(data));
                });
            });

            req.on('error', (err) => {
                console.error('[OKEConnect] Request error:', err.message);
                reject(err);
            });

            req.on('timeout', () => {
                req.destroy();
                reject(new Error('OKEConnect request timeout'));
            });

            req.end();
        } catch (e) {
            reject(e);
        }
    });
}

/**
 * [FIX OKECONNECT] Parser respons sesuai contoh resmi dokumentasi.
 * Contoh respons resmi:
 *  - Submit sukses (masuk antrian): "T#762261897 R#7777 H2H DANA Topup (Bebas Nominal)
 *    BBSDN.085736044280 , QTY : 12345 akan diproses. Saldo 43.928.256 - 12.516 = 43.915.740 @19:14"
 *  - Final sukses (callback/cek status): "T#210288912 R#114 Three 1.000 T1.089660522887
 *    SUKSES. SN: R230512.1911.2100F1. Saldo 278.334 - 1.321 = 277.013 @12/05 19:11"
 *  - Final gagal: "T#41169572 R#1235 Telkomsel 5.000 S5.082280004280 GAGAL.
 *    Nomor tujuan salah. Saldo 10.795.667 @22:15"
 *  - Cek status sukses: "R#999 ... sudah pernah jam 18:46, status Sukses. SN: ... Saldo ..."
 *  - Cek status gagal : "R#999 ... status Gagal. ... Saldo ..."
 *  - Cek status pending: "Mhn tunggu trx sblmnya selesai: ... status Menunggu Jawaban. ..."
 *  - Cek status kosong : "TIDAK ADA transaksi Tujuan xxx pada tgl ... Tidak ada data. Saldo ..."
 */
function parseOkeConnectResponse(raw) {
    const trimmed = (raw || '').trim();

    const result = {
        success: false,
        raw: trimmed,
        status: 'UNKNOWN',
        trxId: '',        // dari T#xxxx
        refId: '',        // dari R#xxxx
        sn: '',           // dari SN: xxxx
        product: '',
        destination: '',
        amount: 0,
        message: trimmed,
        parsed: false
    };

    if (!trimmed) return result;

    // Ambil Trx ID (T#...) dan Ref ID (R#...)
    const tMatch = trimmed.match(/T#(\w+)/i);
    if (tMatch) result.trxId = tMatch[1];
    const rMatch = trimmed.match(/R#(\w+)/i);
    if (rMatch) result.refId = rMatch[1];
    const snMatch = trimmed.match(/SN(?:\/Ref)?[\s:=\/]*([A-Z0-9\-\.]*[A-Z0-9\-])/i);
    if (snMatch) result.sn = snMatch[1];

    const upper = trimmed.toUpperCase();

    // --- STATUS FINAL GAGAL (cek dulu, agar "GAGAL" tidak tertukar dgn kata lain) ---
    // Contoh: "GAGAL. Nomor tujuan salah." / "status Gagal. Mohon diperiksa kembali..."
    if (/\bGAGAL\b/.test(upper) || /\bFAILED\b/.test(upper) || /\bSALDO TIDAK CUKUP\b/.test(upper)) {
        result.status = 'FAILED';
        result.success = false;
        const m = trimmed.match(/GAGAL\.?\s*(.*)/i);
        result.message = (m && m[1]) ? m[1].replace(/Saldo\s+[\d.,]+.*$/i, '').trim() || 'Transaksi gagal' : trimmed;
        result.parsed = true;
        return result;
    }

    // --- STATUS FINAL SUKSES (penulisan resmi server: "SUKSES") ---
    // Contoh: "... SUKSES. SN: R230512.1911.2100F1. ..." / "... status Sukses. SN: ..."
    if (/\bSUKSES\b/.test(upper) || /\bSUCCESS\b/.test(upper) || /\bBERHASIL\b/.test(upper)) {
        result.status = 'SUCCESS';
        result.success = true;
        result.message = trimmed;
        result.parsed = true;
        return result;
    }

    // --- STATUS PENDING / MASUK ANTRIAN ---
    // Contoh: "... akan diproses. Saldo ..." / "status Menunggu Jawaban" /
    //         "Mhn tunggu trx sblmnya selesai" / "sedang diproses" / "dalam antrian"
    if (/AKAN\s+DIPROSES/.test(upper) ||
        /MENUNGGU\s+JAWABAN/.test(upper) ||
        /MHN\s+TUNGGU/.test(upper) ||
        /SEDANG\s+DIPROSES/.test(upper) ||
        /\bPENDING\b/.test(upper) ||
        /\bDALAM\s+ANTRIAN\b/.test(upper)) {
        result.status = 'PENDING';
        result.success = true; // trx diterima server & sedang diproses (kompatibel dgn perilaku lama)
        result.message = trimmed;
        result.parsed = true;
        return result;
    }

    // --- RESPONS SALDO (dari /trx/balance): "Saldo 284.939" ---
    const saldoMatch = trimmed.match(/saldo\s*[:=]?\s*(?:rp\.?\s*)?([\d.,]+)/i);
    if (saldoMatch && /^\s*saldo/i.test(trimmed)) {
        result.status = 'SUCCESS';
        result.success = true;
        result.balance = parseInt(saldoMatch[1].replace(/\D/g, ''), 10) || 0;
        result.message = trimmed;
        result.parsed = true;
        return result;
    }

    // --- RESPONS "TIDAK ADA DATA" (cek status utk refID yg tidak pernah ada) ---
    if (/TIDAK\s+ADA\s+(TRANSAKSI|DATA)/.test(upper)) {
        result.status = 'NO_DATA';
        result.success = false;
        result.message = trimmed;
        result.parsed = true;
        return result;
    }

    // --- ERROR KREDENSIAL / LAINNYA ---
    // 🟩 FIX-IP: OkeConnect menolak request dari IP yang tidak di-whitelist
    //   dgn pesan "IP tidak sesuai @47.57.232.232" (bukan "tidak terdaftar")
    if (/PIN\s+SALAH|PASSWORD\s+SALAH|MEMBER.*TIDAK\s*DITEMUKAN|UNAUTHORIZED|IP\s*TIDAK\s*(SESUAI|DAFTAR|TERDAFTAR)/i.test(trimmed)) {
        result.status = 'FAILED';
        result.success = false;
        result.message = trimmed;
        result.parsed = true;
        return result;
    }

    return result;
}

/**
 * [FIX OKECONNECT] Cek saldo via endpoint RESMI /trx/balance
 * (sebelumnya salah: mengirim transaksi produk 'SALDO' ke /trx).
 * Respons resmi: "Saldo 284.939"
 * [FIX CEKSALDO v2]:
 *  - Saldo 0 (nol) sekarang dianggap VALID (dulu >0 -> "Saldo 0" dianggap gagal)
 *  - Menyertakan field `reason` (alasan gagal, siap ditampilkan ke admin)
 *  - Alasan membedakan: belum dikonfigurasi / PIN-PASSWORD salah / member tidak
 *    ditemukan / IP tidak terdaftar / timeout / format tidak dikenali.
 */
async function checkBalance() {
    try {
        if (!OKEC_MEMBER_ID || !OKEC_PIN || !OKEC_PASSWORD) {
            return { success: false, balance: 0, message: 'OkeConnect belum dikonfigurasi (OKEC_MEMBER_ID/OKEC_PIN/OKEC_PASSWORD kosong di seting.json)', raw: null,
                reason: 'Kredensial OkeConnect belum lengkap. Isi OKEC_MEMBER_ID, OKEC_PIN, dan OKEC_PASSWORD di seting.json (atau Secrets OKEC_PIN / OKEC_PASSWORD di Cloudflare), lalu deploy ulang.' };
        }
        const result = await sendOkeConnectRequest('/trx/balance', {}, 15000);
        const raw = (result.raw || '').trim();
        if (result.parsed && result.status === 'SUCCESS' && typeof result.balance === 'number' && result.balance >= 0) {
            return { success: true, balance: result.balance, message: 'OK', raw };
        }
        // Fallback parsing utk kemungkinan format lain ("Rp284.939", "284939", dst)
        // 🟩 FIX-IP: JANGAN menerka saldo dari respons "IP tidak sesuai @x.x.x.x"
        //   (angka IP bisa terbaca sbg saldo!)
        const m = raw.match(/(?:saldo|rp)?\s*[:=]?\s*([\d]{1,3}(?:[.,]\d{3})+|[\d]{4,})/i);
        if (m && !/gagal|pin salah|password salah|tidak ditemukan|tidak sesuai|ip\s+tidak/i.test(raw)) {
            return { success: true, balance: parseInt(m[1].replace(/\D/g, ''), 10) || 0, message: 'OK', raw };
        }
        return { success: false, balance: 0, message: raw || 'Format respons tidak dikenali', raw, reason: explainOkecFailure(raw, null) };
    } catch (error) {
        return { success: false, balance: 0, message: error.message, raw: null, reason: explainOkecFailure('', error) };
    }
}

/**
 * [FIX CEKSALDO v2] Terjemahkan kegagalan respons OkeConnect menjadi ALASAN
 * yang mudah dipahami admin (Bahasa Indonesia). Dipakai cek saldo & panel.
 */
function explainOkecFailure(raw, error) {
    const text = String(raw || (error && error.message) || '').trim();
    const lower = text.toLowerCase();
    if (error && /timeout|timed? out|etimedout/i.test(error.message || '')) {
        return 'Koneksi ke server OkeConnect TIMEOUT (>15 detik). Server H2H sedang lambat/down atau internetnya ngadat — klik 🔄 Refresh untuk coba lagi.';
    }
    if (error && error.message) {
        return 'Gagal menghubungi server OkeConnect: ' + error.message + '. Cek koneksi internet server, lalu klik 🔄 Refresh.';
    }
    if (!text) {
        return 'Respons server OkeConnect kosong. Server H2H mungkin sedang bermasalah — klik 🔄 Refresh untuk coba lagi.';
    }
    if (/pin\s+salah/.test(lower)) return 'PIN OkeConnect SALAH. Perbaiki OKEC_PIN di seting.json (atau Secrets OKEC_PIN di Cloudflare), lalu deploy ulang.';
    if (/password\s+salah/.test(lower)) return 'PASSWORD OkeConnect SALAH. Perbaiki OKEC_PASSWORD di seting.json (atau Secrets OKEC_PASSWORD di Cloudflare), lalu deploy ulang.';
    if (/member.*tidak\s*ditemukan|user.*tidak\s*ditemukan/.test(lower)) return 'MemberID tidak dikenali server OkeConnect. Periksa OKEC_MEMBER_ID di seting.json.';
    // 🟩 FIX-IP: pesan resmi penolakan IP dari server OkeConnect:
    //   "IP tidak sesuai @47.57.232.232" — tampilkan IP yang DILIHAT server.
    const ipSeen = text.match(/ip\s+tidak\s+sesuai\s*@\s*([\d.]+)/i);
    if (ipSeen) return 'IP TIDAK TERDAFTAR di OkeConnect — server melihat request dari IP: ' + ipSeen[1] + '. Egress Cloudflare Workers sifatnya GONTA-GANTI (whitelist sebentar lalu ketolak lagi). Solusi permanen: jalankan tools/static-ip-relay.js di VPS ber-IP statis, isi OKEC_PROXY_URL + OKEC_PROXY_KEY di seting.json, lalu whitelist SATU IP VPS relay itu di dashboard OkeConnect. Cek IP aktif: Panel Admin PPOB > 🌐 Cek IP Server.';
    if (/ip.*tidak.*(daftar|terdaftar|sesuai)|unauthorized|forbidden|403/.test(lower)) return 'IP server TIDAK terdaftar/whitelist di OkeConnect. Egress Cloudflare Workers sifatnya GONTA-GANTI (104.23.225.116/117 bisa berubah kapan saja) — solusi permanen: jalankan tools/static-ip-relay.js di satu VPS ber-IP statis, isi OKEC_PROXY_URL + OKEC_PROXY_KEY di seting.json, lalu whitelist SATU IP VPS relay itu di dashboard OkeConnect. Cek IP aktif: Panel Admin PPOB > 🌐 Cek IP Server.';
    if (/saldo\s+tidak\s+cukup/.test(lower)) return 'Saldo akun OkeConnect TIDAK CUKUP untuk transaksi (info dari server).';
    if (/maintenance|sedang\s+perbaikan/.test(lower)) return 'Server OkeConnect sedang MAINTENANCE (info dari server). Coba lagi nanti.';
    return 'Respons server OkeConnect tidak dikenali. Respons mentah: "' + text.slice(0, 180) + '" — pastikan endpoint & kredensial sesuai dokumentasi OkeConnect.';
}

/**
 * [FIX OKECONNECT] Cek status transaksi via /trx?...&check=1 (sesuai dokumentasi resmi).
 * Untuk open denom sertakan qty. Hasil: { status: SUCCESS|FAILED|PENDING|NO_DATA, sn, ... }
 */
async function checkStatus(produk, dest, refId, qty = '') {
    try {
        const params = {
            product: produk,
            dest: dest,
            refID: normalizeRefId(refId),
            check: 1
        };
        if (qty !== undefined && qty !== null && String(qty) !== '') params.qty = qty;
        const result = await sendOkeConnectRequest('/trx', params, 15000);
        if (result.status === 'NO_DATA') {
            return { ...result, status: 'NO_DATA', success: false };
        }
        return result;
    } catch (error) {
        return { success: false, status: 'PENDING', raw: error.message, message: error.message, trxId: '', sn: '', parsed: false };
    }
}

/**
 * [FIX OKECONNECT] Transfer DANA ke nomor tujuan:
 *  - Nominal >= 10000 : open denom resmi BBSDN + qty (docs: qty min 10000, max 10000000)
 *  - Nominal <  10000 : kode denom kecil D1/D2/... (getDanaProductCode)
 *  - refID dinormalisasi jadi digit saja (docs: "Nomor Urut Transaksi User")
 *  - Tidak lagi mengirim parameter ganda "produk"+"product" (docs hanya mengenal "product")
 */
async function transferDana(destination, amount, refId) {
    let nomor = String(destination).replace(/\D/g, '');

    if (nomor.startsWith('62')) {
        nomor = '0' + nomor.substring(2);
    } else if (nomor.startsWith('8')) {
        nomor = '0' + nomor;
    }

    if (!nomor.startsWith('08')) {
        return {
            success: false,
            status: 'FAILED',
            raw: 'Format nomor tujuan tidak valid',
            message: 'Nomor tujuan tidak valid. Harus diawali 08 atau 628.',
            trxId: '', sn: '', parsed: true
        };
    }

    const amountNum = Math.floor(Number(amount) || 0);
    const ref = normalizeRefId(refId);

    let params;
    let produk;
    if (amountNum >= OKEC_DANA_OPEN_DENOM_MIN) {
        // Open denom resmi (docs): product=BBSDN&dest=..&qty=<nominal>
        produk = OKEC_DANA_OPEN_DENOM_PRODUCT;
        params = { product: produk, dest: nomor, qty: amountNum, refID: ref };
    } else {
        produk = getDanaProductCode(amountNum);
        params = { product: produk, dest: nomor, refID: ref };
    }

    console.log(`[OKEConnect] Transfer DANA: ${nomor} | Produk: ${produk}${amountNum >= OKEC_DANA_OPEN_DENOM_MIN ? ` | Qty: ${amountNum}` : ''} | Ref: ${ref}`);

    try {
        const result = await sendOkeConnectRequest('/trx', params, 60000);
        return result;
    } catch (error) {
        // Timeout/network: trx mungkin tetap diproses server -> tandai PENDING, JANGAN gagalkan
        return {
            success: true, // kompatibel dgn perilaku lama: "akan diproses" dianggap diterima
            status: 'PENDING',
            raw: `P1 Transaksi sedang diproses (${error.message})`,
            message: 'Transaksi sedang diproses. ' + error.message,
            trxId: '', sn: '', refId: ref, product: produk, destination: nomor,
            parsed: false
        };
    }
}

/**
 * 🟩 FIX-IP-GONTA-GANTI: IP egress yang SAAT INI dilihat OkeConnect.
 *  - Relay aktif (OKEC_PROXY_URL + OKEC_PROXY_KEY) -> tanya IP publik VPS
 *    relay (terenkripsi AES-GCM) = IP statis yang di-whitelist.
 *  - Tanpa relay -> IP egress langsung (Workers: BISA berganti tiap request).
 * Dipakai panel admin (💼 Cek Saldo H2H / 🌐 Cek IP Server) via
 * global.__OKEC_IPCHECK — dibuat global agar modules/ppob.js (VFS, beda
 * folder) tetap bisa memanggil tanpa perubahan pola require.
 */
async function checkEgressIp(timeoutMs = 12000) {
    // 1) relay IP statis (jika dikonfigurasi)
    try {
        const httpsMod = require('https');
        const relay = httpsMod && httpsMod.__EGRESS_RELAY;
        if (relay && typeof relay.relayEnabled === 'function' && relay.relayEnabled()) {
            const out = await relay.relayAskIp(timeoutMs);
            if (out && out.via === 'relay') return out;
            if (out) return out; // { via: 'relay-error', ... }
        }
    } catch (e) { /* panel/VPS: https Node asli tanpa __EGRESS_RELAY -> lanjut */ }
    // 2) egress langsung (tanpa relay)
    try {
        const res = await fetch('https://api.ipify.org/?format=json',
            (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? { signal: AbortSignal.timeout(timeoutMs) } : {});
        const j = await res.json();
        return { via: 'langsung', ip: String(j.ip || '') };
    } catch (e) {
        return { via: 'error', error: (e && e.message) || String(e) };
    }
}

// ekspos global untuk modules/ppob.js (panel admin)
try { global.__OKEC_IPCHECK = checkEgressIp; } catch (e) { try { globalThis.__OKEC_IPCHECK = checkEgressIp; } catch (e2) {} }

module.exports = {
    sendOkeConnectRequest,
    parseOkeConnectResponse,
    transferDana,
    checkBalance,
    checkStatus,
    normalizeRefId,
    getDanaProductCode,
    explainOkecFailure,
    checkEgressIp,
    OKEC_H2H_URL,
    // [FIX OKECONNECT] ekspor kredensial (dipakai modules/gmail.js fetchAndCacheH2HBalance)
    OKEC_MEMBER_ID,
    OKEC_PIN,
    OKEC_PASSWORD,
    OKEC_DANA_OPEN_DENOM_PRODUCT,
    OKEC_DANA_OPEN_DENOM_MIN
};
