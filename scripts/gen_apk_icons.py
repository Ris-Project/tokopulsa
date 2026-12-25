#!/usr/bin/env python3
# ============================================================
# gen_apk_icons.py — ikon launcher + logo toko untuk APK TokoPulsa
#   mipmap-mdpi..xxxhdpi/ic_launcher.png (48/72/96/144/192 px)
#   drawable-nodpi/store_logo.png (512 px, dipakai header aplikasi)
# Gaya: gradasi biru (senada tema navy APTunnel) + tas belanja putih.
# Jalankan: python3 scripts/gen_apk_icons.py
# ============================================================
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APK = os.path.join(ROOT, "apk")

TOP = (46, 108, 255)    # biru neon atas
BOT = (18, 32, 78)      # navy bawah
CYAN = (53, 207, 245)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def rounded_gradient(size, radius_ratio=0.22):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad = Image.new("RGBA", (size, size))
    gd = ImageDraw.Draw(grad)
    for y in range(size):
        gd.line([(0, y), (size, y)], fill=lerp(TOP, BOT, y / max(1, size - 1)) + (255,))
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    r = int(size * radius_ratio)
    md.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=255)
    img.paste(grad, (0, 0), mask)
    return img


def draw_bag(img, s):
    """Tas belanja putih sederhana + titik cyan (ikon toko)."""
    d = ImageDraw.Draw(img)
    cx = s / 2
    # badan tas
    bw, bh = s * 0.52, s * 0.44
    bx0, by0 = cx - bw / 2, s * 0.36
    bx1, by1 = cx + bw / 2, by0 + bh
    d.rounded_rectangle([bx0, by0, bx1, by1], radius=s * 0.05, fill=(255, 255, 255, 255))
    # pegangan (arc)
    lw = max(2, int(s * 0.045))
    hr = s * 0.16
    d.arc([cx - hr, by0 - hr * 1.35, cx + hr, by0 + hr * 0.65], start=180, end=360,
          fill=(255, 255, 255, 255), width=lw)
    # titik cyan (produk di dalam tas)
    dot = max(2, int(s * 0.05))
    for dx, dy in ((-0.12, 0.16), (0.0, 0.16), (0.12, 0.16)):
        x = cx + dx * s
        y = by0 + dy * s
        d.ellipse([x - dot, y - dot, x + dot, y + dot], fill=CYAN + (255,))
    # kilau tipis di pojok atas
    return img


def main():
    sizes = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, s in sizes.items():
        folder = os.path.join(APK, "res", "mipmap-" + name)
        os.makedirs(folder, exist_ok=True)
        icon = rounded_gradient(s)
        draw_bag(icon, s)
        icon.save(os.path.join(folder, "ic_launcher.png"))
        print("icon", name, s, "px")

    logo_dir = os.path.join(APK, "res", "drawable-nodpi")
    os.makedirs(logo_dir, exist_ok=True)
    logo = rounded_gradient(512, radius_ratio=0.2)
    draw_bag(logo, 512)
    logo.save(os.path.join(logo_dir, "store_logo.png"))
    print("logo store_logo.png 512 px")


if __name__ == "__main__":
    main()
