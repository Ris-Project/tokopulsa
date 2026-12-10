#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Generator banner GERBANG (IMG_BAN) webkuota — pengganti banner polos.

Latar: permintaan owner 2026-12-03 —
  1. JANGAN tampilkan tagline "langsung dari web — tanpa Telegram"
     (tercetak di banner gerbang lama yang polos).
  2. Banner jangan POLOS: harus ada logo produk (gaya banner karosel lain).

Output: PNG 720x380 (dikonversi ke WebP base64 oleh langkah patch).
Jalankan: python3 scripts/gen-banner-gerbang.py [output.png]
"""
import io
import os
import re
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_BOLD = '/usr/share/fonts/truetype/chinese/NotoSansSC-Bold.ttf'

W, H = 720, 380
# Warna brand (dari :root webkuota): --t1 #12a590, --t2 #0b7f70, --tdk #086558
C_TOP, C_MID, C_BOT = (18, 165, 144), (13, 138, 124), (8, 101, 88)
WHITE = (255, 255, 255)


def font(size):
    return ImageFont.truetype(FONT_BOLD, size)


def text_w(draw, s, f):
    b = draw.textbbox((0, 0), s, font=f)
    return b[2] - b[0], b[3] - b[1]


def fit_font(draw, s, max_w, start):
    size = start
    while size > 10:
        f = font(size)
        if text_w(draw, s, f)[0] <= max_w:
            return f
        size -= 1
    return font(10)


def gradient():
    im = Image.new('RGB', (W, H))
    px = im.load()
    for y in range(H):
        t = y / (H - 1)
        if t < 0.5:
            k = t / 0.5
            c = tuple(int(C_TOP[i] + (C_MID[i] - C_TOP[i]) * k) for i in range(3))
        else:
            k = (t - 0.5) / 0.5
            c = tuple(int(C_MID[i] + (C_BOT[i] - C_MID[i]) * k) for i in range(3))
        for x in range(W):
            px[x, y] = c
    return im.convert('RGBA')


def circles(im):
    """Lingkaran putih transparan (dekorasi khas banner karosel)."""
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for (cx, cy, r, a) in [(706, 26, 150, 30), (16, 368, 170, 24), (52, 44, 58, 20), (668, 356, 66, 18)]:
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255, a))
    layer = layer.filter(ImageFilter.GaussianBlur(2))
    return Image.alpha_composite(im, layer)


def squircle_t(im):
    """Logo 'T' squircle semi-transparan (sama gaya dgn banner lama)."""
    s = 72
    x0, y0 = (W - s) // 2, 30
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([x0, y0, x0 + s, y0 + s], radius=22, fill=(255, 255, 255, 62), outline=(255, 255, 255, 130), width=2)
    f = font(46)
    tw, th = text_w(d, 'T', f)
    d.text((x0 + (s - tw) / 2 - d.textbbox((0, 0), 'T', font=f)[0], y0 + (s - th) / 2 - 2), 'T', font=f, fill=WHITE)
    return Image.alpha_composite(im, layer)


def title(im):
    d = ImageDraw.Draw(im)
    s = 'TOKOPULSA X ORDERKUOTA'
    f = fit_font(d, s, 640, 44)
    tw, _ = text_w(d, s, f)
    x = (W - tw) / 2
    y = 128
    d.text((x + 2, y + 3), s, font=f, fill=(6, 66, 58, 140))  # bayangan halus
    d.text((x, y), s, font=f, fill=WHITE)


def pill(im):
    d = ImageDraw.Draw(im)
    s = 'PROSES INSTAN 24 JAM'
    f = font(19)
    tw, th = text_w(d, s, f)
    pw, ph = tw + 44, th + 22
    x0, y0 = (W - pw) // 2, 186
    d.rounded_rectangle([x0, y0, x0 + pw, y0 + ph], radius=ph // 2, fill=(255, 213, 74))
    bb = d.textbbox((0, 0), s, font=f)
    d.text((x0 + (pw - tw) / 2 - bb[0], y0 + (ph - th) / 2 - bb[1] - 1), s, font=f, fill=(8, 90, 79))


def logo_row(im):
    """6 kartu putih + logo produk asli dari OPLOGO (embedded webkuota.js)."""
    import base64
    src = open(os.path.join(REPO, 'src', 'webkuota.js'), encoding='utf8').read()
    seg = src[src.index('var OPLOGO='):src.index('var OPLOGO=') + 200000]
    keys = ['TELKOMSEL', 'DANA', 'OVO', 'SHOPEEPAY', 'PUBG', 'FREEFIRE']
    logos = {}
    for k in keys:
        m = re.search(r"%s\s*:\s*'data:image/webp;base64,([A-Za-z0-9+/=]+)'" % k, seg)
        if not m:
            raise SystemExit('logo %s tidak ditemukan di OPLOGO' % k)
        logos[k] = Image.open(io.BytesIO(base64.b64decode(m.group(1)))).convert('RGBA')

    n = len(keys)
    tw_, th_, gap = 96, 92, 14
    x0 = (W - (n * tw_ + (n - 1) * gap)) // 2
    y0 = 244
    d = ImageDraw.Draw(im)
    for i, k in enumerate(keys):
        x = x0 + i * (tw_ + gap)
        d.rounded_rectangle([x, y0, x + tw_, y0 + th_], radius=20, fill=WHITE)
        lg = logos[k]
        max_w, max_h = tw_ - 22, th_ - 24
        sc = min(max_w / lg.width, max_h / lg.height)
        lg = lg.resize((max(1, int(lg.width * sc)), max(1, int(lg.height * sc))), Image.LANCZOS)
        im.paste(lg, (int(x + (tw_ - lg.width) / 2), int(y0 + (th_ - lg.height) / 2)), lg)


def main():
    im = circles(gradient())
    im = squircle_t(im)
    title(im)
    pill(im)
    logo_row(im)
    out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/render/gerbang-baru.png'
    im.convert('RGB').save(out, 'PNG')
    webp = out.rsplit('.', 1)[0] + '.webp'
    im.convert('RGB').save(webp, 'WEBP', quality=82, method=6)
    print('PNG:', out, os.path.getsize(out), 'bytes')
    print('WebP:', webp, os.path.getsize(webp), 'bytes')


if __name__ == '__main__':
    main()
