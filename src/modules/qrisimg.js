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

// ---------- komposisi utama ----------
// 🟩 2026-12-10: bgMod OPSIONAL — pemanggil bisa menyuplai template lain.
//   Default (tanpa argumen): TokoPulsa (qris-anime-bg.js) — dipakai web
//   (qris-image) & bot PPOB. Bot buyer menyuplai qris-anime-bg-buyer.js
//   (logo BeliGmailBot) sesuai permintaan owner.
async function composeAnimePage(qrPngBytes, bgMod) {
    const bgc = bgMod || BG;
    const t0 = Date.now();
    const bgBytes = Uint8Array.from(Buffer.from(bgc.pngBase64, 'base64'));
    const bg = await decodePng(bgBytes);
    if (bg.width !== bgc.w || bg.height !== bgc.h) throw new Error('ukuran template tidak cocok');
    const qr = await decodePng(qrPngBytes);
    if (qr.width < 40 || qr.height < 40) throw new Error('QR terlalu kecil');
    pasteQr(bg.data, bg.width, qr, bgc.qrBox);
    const png = await encodePngRgb(bg.width, bg.height, bg.data);
    console.log('🎨 [QRIS-ANIME] komposit ' + bg.width + 'x' + bg.height +
        ' selesai ' + (Date.now() - t0) + 'ms, PNG ' + png.length + ' bytes');
    return png;
}

module.exports = { composeAnimePage, decodePng, encodePngRgb, BG };
