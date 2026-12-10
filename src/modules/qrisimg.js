// ==========================================================
// 🎨 MODULE QRISIMG (FIX-7) — HALAMAN PAYMENT QRIS ANIME/COMIC
// ==========================================================
// Menggabungkan QR asli (PNG dari api.qrserver.com) ke dalam
// template komik (src/modules/qris-anime-bg.js) sehingga user
// menerima halaman payment bergaya komik/anime seperti foto
// referensi owner — QR di tengah panel putih, strip peringatan
// merah, header brand.
//
// 100% JavaScript murni, TANPA dependensi & TANPA canvas:
//   - PNG decode  : inflate via DecompressionStream('deflate')
//   - PNG encode  : deflate via CompressionStream('deflate')
//   - DIDUKUNG    : bit depth 8, color type 0/2/3/4/6, non-interlace
//   - workerd     : Blob/Response/DecompressionStream tersedia;
//     Node 18+ juga mendukung (unit test lokal memakai Node).
//
// AMAN GAGAL: prosesDeposit memanggil composeAnimePage() di dalam
// try/catch — bila langkah apa pun gagal (fetch QR, decode, dsb.)
// bot OTOMATIS fallback ke QR polos seperti sebelumnya, sehingga
// pembayaran user TIDAK PERNAH terganggu oleh fitur tampilan ini.
// ==========================================================

const BG = require('./qris-anime-bg');
// 🟩 2026-12-10: font bitmap utk teks dinamis (TOTAL BAYAR & BERLAKU
//   SAMPAI digambar langsung ke gambar QRIS — permintaan owner).
//   decodePng di-hoist (function declaration) -> aman dipanggil di sini.
const FONT = require('./qris-font');
let __fontPromise = null;
function fontImage() {
    if (!__fontPromise) {
        __fontPromise = decodePng(Uint8Array.from(Buffer.from(FONT.pngBase64, 'base64')));
    }
    return __fontPromise;
}

// ---------- util stream ----------
async function __inflate(u8) {
    const st = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(st).arrayBuffer());
}
async function __deflate(u8) {
    const st = new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(st).arrayBuffer());
}

// ---------- CRC32 (PNG chunk) ----------
const __CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        t[n] = c >>> 0;
    }
    return t;
})();
function __crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = __CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function __chunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, __crc32(out.subarray(4, 8 + data.length)));
    return out;
}

// ---------- PNG DECODE (bit depth 8, tipe 0/2/3/4/6) ----------
function __paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
}
async function decodePng(u8) {
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new Error('PNG signature salah');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
    let plte = null, trns = null;
    const idat = [];
    while (off + 12 <= u8.length) {
        const len = dv.getUint32(off);
        const type = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
        const data = u8.subarray(off + 8, off + 8 + len);
        if (type === 'IHDR') {
            width = dv.getUint32(off + 8); height = dv.getUint32(off + 12);
            bitDepth = u8[off + 16]; colorType = u8[off + 17];
            interlace = u8[off + 20];
        } else if (type === 'PLTE') plte = data;
        else if (type === 'tRNS') trns = data;
        else if (type === 'IDAT') idat.push(data);
        else if (type === 'IEND') break;
        off += 12 + len;
    }
    if (!width || !height) throw new Error('IHDR tidak ditemukan');
    if (interlace) throw new Error('PNG interlaced tidak didukung');
    const chByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
    const channels = chByType[colorType];
    if (!channels) throw new Error('color type ' + colorType + ' tidak didukung');
    if (colorType === 3 && !plte) throw new Error('tipe palette tanpa PLTE');

    const stride = Math.ceil(width * channels * bitDepth / 8);
    const bpp = (bitDepth === 8) ? channels : 1; // byte-per-pixel utk filter
    const raw = await __inflate(concat(idat));
    const expected = (stride + 1) * height;
    if (raw.length < expected) throw new Error('IDAT kurang (' + raw.length + '/' + expected + ')');

    // unfilter per scanline
    const rec = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)];
        const src = y * (stride + 1) + 1;
        const dst = y * stride;
        for (let x = 0; x < stride; x++) {
            const rv = raw[src + x];
            const left = x >= bpp ? rec[dst + x - bpp] : 0;
            const up = y > 0 ? rec[dst - stride + x] : 0;
            const ul = (y > 0 && x >= bpp) ? rec[dst - stride + x - bpp] : 0;
            let v;
            if (f === 0) v = rv;
            else if (f === 1) v = rv + left;
            else if (f === 2) v = rv + up;
            else if (f === 3) v = rv + ((left + up) >> 1);
            else if (f === 4) v = rv + __paeth(left, up, ul);
            else throw new Error('filter ' + f + ' tidak dikenal');
            rec[dst + x] = v & 0xff;
        }
    }

    // bongkar sampel (bit depth < 8: terkemas MSB-first)
    let samp = rec;
    if (bitDepth !== 8) {
        samp = new Uint8Array(width * height * channels);
        const maxv = (1 << bitDepth) - 1;
        for (let i = 0; i < samp.length; i++) {
            const bit = i * bitDepth;
            samp[i] = (rec[bit >> 3] >> (8 - bitDepth - (bit & 7))) & maxv;
        }
    }
    const scaleGray = (v) => bitDepth === 8 ? v : (bitDepth === 4 ? v * 17 : (bitDepth === 2 ? v * 85 : (v ? 255 : 0)));

    // ekspansi ke RGBA
    const out = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        const s = i * channels, o = i * 4;
        if (colorType === 6) { out[o] = samp[s]; out[o + 1] = samp[s + 1]; out[o + 2] = samp[s + 2]; out[o + 3] = samp[s + 3]; }
        else if (colorType === 2) { out[o] = samp[s]; out[o + 1] = samp[s + 1]; out[o + 2] = samp[s + 2]; out[o + 3] = 255; }
        else if (colorType === 4) { out[o] = out[o + 1] = out[o + 2] = scaleGray(samp[s]); out[o + 3] = scaleGray(samp[s + 1]); }
        else if (colorType === 0) { out[o] = out[o + 1] = out[o + 2] = scaleGray(samp[s]); out[o + 3] = 255; }
        else { // 3 = palette
            const idx = samp[s];
            out[o] = plte[idx * 3]; out[o + 1] = plte[idx * 3 + 1]; out[o + 2] = plte[idx * 3 + 2];
            out[o + 3] = (trns && idx < trns.length) ? trns[idx] : 255;
        }
    }
    return { width, height, data: out };
}
function concat(arr) {
    let n = 0; for (const a of arr) n += a.length;
    const out = new Uint8Array(n); let o = 0;
    for (const a of arr) { out.set(a, o); o += a.length; }
    return out;
}

// ---------- PNG ENCODE (RGB, filter 0) ----------
async function encodePngRgb(width, height, rgba) {
    const stride = width * 3;
    const raw = new Uint8Array((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (stride + 1)] = 0; // filter None
        const s = y * width * 4, d = y * (stride + 1) + 1;
        for (let x = 0; x < width; x++) {
            raw[d + x * 3] = rgba[s + x * 4];
            raw[d + x * 3 + 1] = rgba[s + x * 4 + 1];
            raw[d + x * 3 + 2] = rgba[s + x * 4 + 2];
        }
    }
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, width); dv.setUint32(4, height);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const idat = await __deflate(raw);
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    return concat([sig, __chunk('IHDR', ihdr), __chunk('IDAT', idat), __chunk('IEND', new Uint8Array(0))]);
}

// ---------- tempel QR (nearest-neighbor bila perlu scale) ----------
function pasteQr(bgData, bgW, qrImg, box) {
    const qw = qrImg.width, qh = qrImg.height;
    let dark = 0, total = 0;
    for (let dy = 0; dy < box.h; dy++) {
        const sy = Math.min(qh - 1, Math.floor(dy * qh / box.h));
        for (let dx = 0; dx < box.w; dx++) {
            const sx = Math.min(qw - 1, Math.floor(dx * qw / box.w));
            const s = (sy * qw + sx) * 4;
            const a = qrImg.data[s + 3] / 255;
            const o = ((box.y + dy) * bgW + (box.x + dx)) * 4;
            // blend di atas putih (panel QR selalu putih)
            bgData[o] = Math.round(qrImg.data[s] * a + 255 * (1 - a));
            bgData[o + 1] = Math.round(qrImg.data[s + 1] * a + 255 * (1 - a));
            bgData[o + 2] = Math.round(qrImg.data[s + 2] * a + 255 * (1 - a));
            bgData[o + 3] = 255;
            total++;
            if (bgData[o] < 128 && bgData[o + 1] < 128 && bgData[o + 2] < 128) dark++;
        }
    }
    // sanity: QR asli selalu punya cukup modul gelap; gambar error/salah
    // format biasanya hampir tanpa pixel gelap -> ditolak (fallback QR polos)
    if (!total || dark / total < 0.03) throw new Error('QR tidak valid (pixel gelap ' + (total ? Math.round(dark * 100 / total) : 0) + '%)');
}

// ---------- teks dinamis (TOTAL BAYAR & BERLAKU SAMPAI) ----------
// 🟩 2026-12-10 (permintaan owner): total bayar & waktu expired
//   otomatis "nempel" di gambar QRIS masing-masing pesanan.
//   Teks digambar via font bitmap (qris-font.js), alpha blend —
//   100% pure JS (tanpa canvas). info = { total, expiry } STRING
//   jadi (sudah diformat pemanggil). info=null -> strip asli.

// baris atas strip amber (deteksi: biru langit -> amber di kolom tengah)
function stripTopRow(data, W) {
    for (let y = 640; y < 780; y++) {
        const o = (y * W + 640) * 4;
        if (data[o + 2] < 150 && data[o] > 200) return y;
    }
    return 690;
}

// hapus teks strip lama: isi baris dgn lerp warna tepi kiri/kanan
function fillStripRows(data, W, H, y0, y1) {
    const sx0 = 25, sx1 = 1245, x0 = 40, x1 = 1240;
    for (let y = y0; y < Math.min(y1, H); y++) {
        const l = (y * W + sx0) * 4, r = (y * W + sx1) * 4;
        for (let x = x0; x < x1; x++) {
            const t = (x - x0) / (x1 - x0), o = (y * W + x) * 4;
            for (let c = 0; c < 3; c++) data[o + c] = Math.round(data[l + c] * (1 - t) + data[r + c] * t);
            data[o + 3] = 255;
        }
    }
}

// gambar satu baris teks (center di cx) dgn sprite font bitmap.
// scale <1 utk memperkecil (nearest sampling) — dipakai agar 3
// baris info muat rapi di strip 110px.
function drawTextRGBA(data, W, H, text, cx, topY, color, fimg, scale) {
    const s = scale || 1;
    const glyphs = FONT.glyphs;
    let total = 0;
    for (const ch of text) {
        const g = glyphs[ch] || glyphs[' '];
        total += g.adv * s + 1;
    }
    total -= 1;
    let x = Math.round(cx - total / 2);
    const sw = fimg.width, sd = fimg.data;
    for (const ch of text) {
        const g = glyphs[ch];
        if (g && g.w > 0) {
            const sx0 = g.x + FONT.pad + g.dx, sy0 = FONT.pad + g.dy;
            const dw = Math.max(1, Math.round(g.w * s)), dh = Math.max(1, Math.round(g.gh * s));
            for (let py = 0; py < dh; py++) {
                const dyy = Math.round(topY + g.dy * s) + py;
                if (dyy < 0 || dyy >= H) continue;
                const sy = Math.min(g.gh - 1, Math.floor(py / s));
                const srow = (sy0 + sy) * sw;
                const drow = dyy * W; /* baris dalam PIXEL */
                for (let pxi = 0; pxi < dw; pxi++) {
                    const pxX = x + Math.round(g.dx * s) + pxi;
                    if (pxX < 0 || pxX >= W) continue;
                    const sxx = Math.min(g.w - 1, Math.floor(pxi / s));
                    const so = (srow + sx0 + sxx) * 4;
                    const a = sd[so + 3] / 255;
                    if (a < 0.04) continue;
                    const doo = (drow + pxX) * 4; /* byte offset RGBA */
                    for (let c = 0; c < 3; c++) {
                        data[doo + c] = Math.round(sd[so + c] / 255 * color[c] * a + data[doo + c] * (1 - a));
                    }
                    data[doo + 3] = 255;
                }
            }
        }
        x += Math.round(g ? g.adv * s : 12) + 1;
    }
}

// ---------- komposisi utama ----------
// 🟩 2026-12-10: bgMod OPSIONAL — pemanggil bisa menyuplai template lain.
//   Default (tanpa argumen): TokoPulsa (qris-anime-bg.js) — dipakai web
//   (qris-image) & bot PPOB. Bot buyer menyuplai qris-anime-bg-buyer.js
//   (logo BeliGmailBot) sesuai permintaan owner.
// 🟩 info OPSIONAL { total, expiry } — teks dinamis di strip bawah
//   (TOTAL BAYAR & BERLAKU SAMPAI, digambar runtime per pesanan).
//   Tanpa info -> strip template apa adanya (teks default 15 menit).
async function composeAnimePage(qrPngBytes, bgMod, info) {
    const bgc = bgMod || BG;
    const t0 = Date.now();
    const bgBytes = Uint8Array.from(Buffer.from(bgc.pngBase64, 'base64'));
    const bg = await decodePng(bgBytes);
    if (bg.width !== bgc.w || bg.height !== bgc.h) throw new Error('ukuran template tidak cocok');
    const qr = await decodePng(qrPngBytes);
    if (qr.width < 40 || qr.height < 40) throw new Error('QR terlalu kecil');
    pasteQr(bg.data, bg.width, qr, bgc.qrBox);
    if (info && (info.total || info.expiry)) {
        const fi = await fontImage();
        if (bgc.draw) {
            /* 🟩 v4 (komik referensi owner): total PUTIH besar di bar
               biru (skala adaptif, maks 2.3) + BERLAKU SAMPAI 2 baris
               kecil di kiri bar. Zona sudah dibersihkan di template. */
            const dt = bgc.draw.total;
            if (info.total) {
                /* lebar teks diukur dari sprite font (adv ~26px/char) */
                const txtW = (t, sc) => {
                    let w = 0;
                    for (const ch of t) {
                        const g = FONT.glyphs[ch] || FONT.glyphs[' '];
                        w += g.adv * sc + 1;
                    }
                    return w - 1;
                };
                const s = Math.min(dt.scale, dt.maxW / txtW(info.total, 1));
                drawTextRGBA(bg.data, bg.width, bg.height, info.total,
                    dt.x, Math.round(dt.y - 12 * s), [255, 255, 255], fi, s);
            }
            if (info.expiry) {
                const de = bgc.draw.expiry;
                drawTextRGBA(bg.data, bg.width, bg.height, 'BERLAKU SAMPAI',
                    de.x, de.y, [255, 255, 255], fi, de.scale);
                drawTextRGBA(bg.data, bg.width, bg.height, info.expiry,
                    de.x, de.y + Math.round(48 * de.scale), [255, 255, 255], fi, de.scale);
            }
        } else {
            /* 🟩 v3: geometri strip dari modul (fallback: deteksi warna utk
               template lama 1280x800) */
            const top = (bgc.stripTop != null) ? bgc.stripTop : stripTopRow(bg.data, bg.width);
            const bottom = (bgc.stripBottom != null) ? bgc.stripBottom : bg.height;
            fillStripRows(bg.data, bg.width, bg.height, top + 5, bottom - 2);
            /* v3 (permintaan owner): teks PUTIH + bayangan gelap biar jelas
               di amber, skala 1.2 — strip 144px muat 3 baris besar */
            const SHADOW = [122, 74, 0];
            const line = (t, dy) => {
                drawTextRGBA(bg.data, bg.width, bg.height, t, 643, top + dy + 4, SHADOW, fi, 1.2);
                drawTextRGBA(bg.data, bg.width, bg.height, t, 640, top + dy, [255, 255, 255], fi, 1.2);
            };
            line('TOTAL BAYAR: ' + (info.total || ''), 0);
            if (info.expiry) line('BERLAKU SAMPAI ' + info.expiry, 40);
            line('BAYAR HARUS SESUAI NOMINAL TOTAL', 80);
        }
    }
    const png = await encodePngRgb(bg.width, bg.height, bg.data);
    console.log('🎨 [QRIS-ANIME] komposit ' + bg.width + 'x' + bg.height +
        ' selesai ' + (Date.now() - t0) + 'ms, PNG ' + png.length + ' bytes');
    return png;
}

module.exports = { composeAnimePage, decodePng, encodePngRgb, BG };
