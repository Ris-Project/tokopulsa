#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Redesain TokoPulsa: tema teal -> biru (sesuai screenshot owner), hapus sistem tema web.
import io, sys, re

F = 'src/webkuota.js'
src = io.open(F, encoding='utf-8').read()
orig_len = len(src)

def rep(old, new, must=True, count=None):
    global src
    n = src.count(old)
    if n == 0:
        if must:
            print('!! MISS:', old[:90]); return 0
        return 0
    if count is not None and n != count:
        print('   warn count %d != %d for: %s' % (n, count, old[:70]))
    src = src.replace(old, new)
    print('ok  x%-3d %s' % (n, old[:76].replace('\n', '\\n')))
    return n

# ============ 1. WARNA GLOBAL (teal -> biru, sesuai gambar) ============
COL = [
    # kunci utama
    ('#12a590', '#2E86F5'),      # t1 terang
    ('#0d8a7c', '#1668E8'),      # t3 primer
    ('#0b7f70', '#0B52E8'),      # t2 tua
    ('#086558', '#0946B8'),      # tdk
    # netral & garis
    ('#f1f4f5', '#EAF3FE'),
    ('#e2ebe8', '#E3EEFB'),
    ('#1d3430', '#151530'),
    ('#7d918d', '#5A6B85'),
    ('#dde6e4', '#CFE0FA'),
    ('#e4f0ec', '#DBE9FC'),
    ('#e9f5f0', '#DBE9FC'),
    ('#eef6f3', '#DDEBFC'),
    ('#dcefe9', '#C6DCF8'),
    ('#f0f7f4', '#EAF3FE'),
    ('#f2faf7', '#F0F6FE'),
    ('#dbe8e4', '#D7E6FA'),
    ('#143a34', '#101A46'),
    ('#8aa19c', '#5A6B85'),
    # rgba teal -> rgba biru
    ('rgba(13,138,124,', 'rgba(22,104,232,'),
    ('rgba(13,110,100,', 'rgba(11,82,184,'),
    ('rgba(9,80,70,', 'rgba(12,42,110,'),
    ('rgba(10,80,70,', 'rgba(12,42,110,'),
    ('rgba(4,44,38,', 'rgba(8,20,60,'),
    ('rgba(8,58,50,', 'rgba(8,20,60,'),
    ('rgba(6,58,50,', 'rgba(8,20,60,'),
    ('rgba(6,48,40,', 'rgba(8,20,60,'),
    ('rgba(10,60,50,', 'rgba(8,20,60,'),
    ('rgba(10,70,60,', 'rgba(10,30,100,'),
    ('rgba(10,30,26,', 'rgba(10,25,60,'),
    # chat CS wallpaper teal -> biru
    ('#cfe6df', '#CFE0FA'),
    ('#9fd4c7', '#9CC4F8'),
    ('#e4f3ee', '#E4F0FE'),
    ('#bfe2d7', '#BFD8F8'),
    ('#2fd1b0', '#4D9BF5'),
    ('#0e8f7c', '#1668E8'),
    ('#e3fbc8', '#DDEBFC'),
    ('#d0f5a6', '#C6DDF8'),
    ('#234d16', '#0F3E8C'),
    ('#4c7d3a', '#2E6FD6'),
    ('#4fae4e', '#2E86F5'),
    ('rgba(60,110,30,.18)', 'rgba(20,70,160,.18)'),
    ('rgba(15,40,35,.24)', 'rgba(8,20,60,.30)'),
]
for a, b in COL:
    rep(a, b, must=False)

# ============ 2. CSS STRUKTURAL ============
# latar app: gradien biru penuh + swirl cyan (persis gambar)
rep('#app{width:100%;max-width:480px;min-height:100vh;min-height:100dvh;background:var(--bg);display:flex;flex-direction:column;box-shadow:0 0 34px rgba(0,0,0,.10)}',
    '#app{width:100%;max-width:480px;min-height:100vh;min-height:100dvh;background:#1257E0;background-image:radial-gradient(130% 90% at 100% -5%,rgba(124,192,255,.60) 0%,rgba(124,192,255,0) 52%),radial-gradient(120% 80% at -15% 42%,rgba(77,155,245,.55) 0%,rgba(77,155,245,0) 50%),radial-gradient(130% 85% at 110% 88%,rgba(53,183,240,.45) 0%,rgba(53,183,240,0) 55%),linear-gradient(178deg,#0A3BBF 0%,#1257E0 22%,#1668E8 48%,#2E86F5 74%,#4D9BF5 100%);display:flex;flex-direction:column;box-shadow:0 0 34px rgba(0,0,0,.10)}')

# header: biru transparan blur di atas gradien
rep('header{position:sticky;top:0;z-index:20;background:linear-gradient(180deg,#2E86F5,#1668E8);color:#fff;',
    'header{position:sticky;top:0;z-index:20;background:linear-gradient(180deg,rgba(10,59,191,.94),rgba(18,87,224,.80));backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#fff;')

# hero: transparan (saldo card langsung di atas gradien biru)
rep('.hero{background:linear-gradient(180deg,#1668E8 0%,#1668E8 52%,rgba(22,104,232,0) 100%);margin:0 -14px 2px;padding:4px 14px 22px}',
    '.hero{background:transparent;margin:0 -14px 2px;padding:4px 14px 24px}')

# kartu saldo: putih membulat besar (radius ~28px persis gambar)
rep('.saldo-card{background:#fff;border-radius:16px;box-shadow:0 6px 18px rgba(12,42,110,.13);padding:13px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.saldo-card{background:#fff;border-radius:28px;box-shadow:0 10px 26px rgba(8,20,60,.22);padding:16px 18px;display:flex;align-items:center;justify-content:space-between;gap:10px}')
rep('.s-lab{font-size:10.5px;', '.s-lab{font-size:12px;')
rep('.s-amt{font-size:20px;font-weight:900;color:var(--txt)}', '.s-amt{font-size:25px;font-weight:900;color:#151530}')

# quick action tiles: kotak biru muda solid + ikon biru (persis #DBE9FC/#1668E8)
rep('.qa-ic{width:50px;height:50px;border-radius:17px;background:linear-gradient(150deg,var(--tile-a,#e9f5ee),var(--tile-b,#d0ebdc));color:var(--tile-fg,var(--t3));display:flex;align-items:center;justify-content:center;box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 3px 9px rgba(22,104,232,.20);transition:transform .12s ease}',
    '.qa-ic{width:56px;height:56px;border-radius:18px;background:#DBE9FC;color:#1668E8;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 4px 10px rgba(11,82,184,.25);transition:transform .12s ease}')

# tile umum: putih + ikon biru (tile logo brand di gambar putih)
rep('.tb{width:58px;height:58px;border-radius:18px;background:linear-gradient(140deg,var(--tile-a,#e9f5ee),var(--tile-b,#d0ebdc));display:flex;align-items:center;justify-content:center;color:var(--tile-fg,var(--t3));box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 3px 8px rgba(11,82,184,.12)}',
    '.tb{width:60px;height:60px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;color:#1668E8;box-shadow:0 4px 12px rgba(8,20,60,.16)}')

# nav bawah: bar putih melayang membulat (persis gambar)
rep('.nav{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:100%;max-width:480px;background:#fff;border-top:1px solid var(--line);display:flex;z-index:20;padding:6px 0 max(6px,env(safe-area-inset-bottom))}',
    '.nav{position:fixed;bottom:calc(12px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:calc(100% - 24px);max-width:456px;background:#fff;border:1px solid #E3EEFB;border-radius:28px;display:flex;z-index:20;padding:8px 4px;box-shadow:0 10px 30px rgba(8,20,60,.30)}')
# jarak kontah bawah utk nav melayang
rep('footer{padding:18px 0 92px;', 'footer{padding:18px 0 128px;')
rep('padding:8px 0 calc(92px + env(safe-area-inset-bottom));', 'padding:8px 0 calc(128px + env(safe-area-inset-bottom));')
# teks footer terang di atas biru
rep('footer{padding:18px 0 128px;text-align:center;color:var(--mut);font-size:11px}',
    'footer{padding:18px 0 128px;text-align:center;color:rgba(255,255,255,.85);font-size:11px}')

# chip TERLARIS: putih + oranye (persis gambar)
rep('.pill{border:1.5px solid var(--t3);color:var(--t3);font-size:10px;font-weight:800;padding:4px 10px;border-radius:99px;letter-spacing:.4px}',
    '.pill{border:1.5px solid #F5820B;color:#F5820B;background:#fff;font-size:10px;font-weight:800;padding:4px 10px;border-radius:99px;letter-spacing:.4px}')

# badge jumlah seksi: oranye (persis gambar)
rep('.sdn{background:var(--t3);color:#fff;', '.sdn{background:#F5820B;color:#fff;')

# banner promo: radius lebih besar + bayangan kuat
rep('.ban{position:relative;border-radius:16px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 3px 12px rgba(12,42,110,.10)}',
    '.ban{position:relative;border-radius:20px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 8px 22px rgba(8,20,60,.24)}')

# slide banner: gradien biru tua + aksen kuning (gaya "12.12 WALLET DEALS")
rep('.ban .bs{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:16px 18px;opacity:0;transition:opacity .55s}',
    '.ban .bs{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:16px 18px;opacity:0;transition:opacity .55s;background:linear-gradient(135deg,#0A3BBF 0%,#1668E8 68%,#2E86F5 100%)}\n'
    '.ban .bs::before{content:\'\';position:absolute;right:-34px;top:-44px;width:150px;height:150px;border-radius:50%;background:rgba(255,255,255,.12)}\n'
    '.ban .bs::after{content:\'\';position:absolute;right:26px;bottom:-64px;width:130px;height:130px;border-radius:50%;background:rgba(255,212,0,.20)}')
rep('.bs .b1{font-size:21px;font-weight:900;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.20);letter-spacing:.4px}',
    '.bs .b1{font-size:22px;font-weight:900;color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.20);letter-spacing:.4px;position:relative;z-index:1}\n'
    '.bs .byl{color:#FFD400;font-style:italic}\n'
    '.bs .b2{position:relative;z-index:1;max-width:78%}\n'
    '.bs .bper{display:inline-flex;align-items:center;gap:5px;margin-top:9px;background:#FFD400;color:#0A3BBF;font-size:10px;font-weight:900;padding:4px 10px;border-radius:99px;width:max-content;position:relative;z-index:1}')

io.open(F, 'w', encoding='utf-8').write(src)
print('\n[1/2] PALET + CSS STRUKTURAL SELESAI (%d -> %d bytes)' % (orig_len, len(src)))
