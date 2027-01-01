#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# TEMA MINIMALIS (sesuai screenshot owner): putih kebiruan + card putih polos +
# biru royal + bayangan tipis + teks navy + nav putih ikon biru.
import io
F = 'src/webkuota.js'
s = io.open(F, encoding='utf-8').read()
n0 = len(s)
miss = []

def rep(a, b):
    global s
    if a not in s:
        miss.append(a[:70]); return
    s = s.replace(a, b)

# 1. PALET
rep(':root{--t1:#2E86F5;--t2:#0B52E8;--t3:#1668E8;--tdk:#0946B8;--bg:#EAF3FE;--card:#ffffff;--line:#E3EEFB;--txt:#151530;--mut:#5A6B85;--err:#d64545}',
    ':root{--t1:#2E7BFF;--t2:#0F5BE0;--t3:#1D6FF2;--tdk:#0B47B8;--bg:#EEF2FB;--card:#ffffff;--line:#DCE4F2;--txt:#1B2B4B;--mut:#7C8AA5;--err:#d64545}')
rep("background:#D6E3F2;color:var(--txt);min-height:100vh", "background:#E3E9F4;color:var(--txt);min-height:100vh")

# 2. HEADER transparan + navy
rep('header{position:sticky;top:0;z-index:20;background:linear-gradient(180deg,#2E86F5,#1668E8);color:#fff;',
    'header{position:sticky;top:0;z-index:20;background:var(--bg);color:var(--txt);')
rep('.hstore{font-size:10.5px;opacity:.88;', '.hstore{font-size:10.5px;opacity:1;color:var(--mut);')
rep('.hbtn{width:36px;height:36px;border-radius:50%;border:none;background:rgba(255,255,255,.16);color:#fff;',
    '.hbtn{width:36px;height:36px;border-radius:50%;border:none;background:#DDE8FB;color:#1D6FF2;')
rep('.hbtn svg{color:#fff}', '.hbtn svg{color:currentColor}')
rep('.hgreet{font-size:15px;font-weight:800;', '.hgreet{font-size:15.5px;font-weight:800;color:var(--txt);')

# 3. HERO transparan
rep('.hero{background:linear-gradient(180deg,rgba(22,104,232,.92) 0%,rgba(22,104,232,.85) 52%,rgba(22,104,232,0) 100%);margin:0 -14px 2px;padding:4px 14px 24px}',
    '.hero{background:transparent;margin:0 -14px 2px;padding:4px 14px 24px}')

# 4. KARTU & TOMBOL
rep('.saldo-card{background:#fff;border-radius:28px;box-shadow:0 10px 26px rgba(8,20,60,.22);',
    '.saldo-card{background:#fff;border-radius:28px;box-shadow:0 2px 10px rgba(27,43,75,.08);')
rep('.s-amt{font-size:25px;font-weight:900;color:#151530}', '.s-amt{font-size:25px;font-weight:900;color:#1B2B4B}')
rep('background:linear-gradient(95deg,var(--t1),var(--t2));color:#fff;font-family:inherit;box-shadow:0 5px 14px rgba(22,104,232,.30)}',
    'background:var(--t3);color:#fff;font-family:inherit;box-shadow:0 4px 12px rgba(29,111,242,.25)}')
rep('.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;width:100%;border:none;border-radius:13px;padding:13px;',
    '.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;width:100%;border:none;border-radius:14px;padding:13px;')
rep('.qa-row{display:flex;background:#fff;border-radius:26px;padding:15px 8px;margin-top:10px;box-shadow:0 8px 20px rgba(8,20,60,.15)}',
    '.qa-row{display:flex;background:#fff;border-radius:26px;padding:15px 8px;margin-top:10px;box-shadow:0 2px 10px rgba(27,43,75,.07)}')
rep('.qa-ic{width:56px;height:56px;border-radius:18px;background:#DBE9FC;color:#1668E8;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 4px 10px rgba(11,82,184,.25);transition:transform .12s ease}',
    '.qa-ic{width:56px;height:56px;border-radius:18px;background:#DCE7FA;color:#1D6FF2;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(27,43,75,.08);transition:transform .12s ease}')
rep('.card{background:var(--card);border-radius:22px;padding:16px;margin-top:12px;box-shadow:0 6px 18px rgba(8,20,60,.14)}',
    '.card{background:var(--card);border-radius:22px;padding:16px;margin-top:12px;box-shadow:0 2px 10px rgba(27,43,75,.07)}')
rep('.tb{width:60px;height:60px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;color:#1668E8;box-shadow:0 4px 12px rgba(8,20,60,.16)}',
    '.tb{width:60px;height:60px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;color:#1D6FF2;box-shadow:0 2px 8px rgba(27,43,75,.08)}')

# 5. BANNER royal + tipis
rep('.ban{position:relative;border-radius:20px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 8px 22px rgba(8,20,60,.24)}',
    '.ban{position:relative;border-radius:20px;overflow:hidden;margin-top:12px;aspect-ratio:720/210;height:auto;box-shadow:0 3px 12px rgba(27,43,75,.12)}')
rep('background:linear-gradient(135deg,#0A3BBF 0%,#1668E8 68%,#2E86F5 100%)}',
    'background:linear-gradient(135deg,#2E7BFF 0%,#0F5BE0 100%)}')

# 6. BADGE & TERLARIS biru
rep('.sdn{background:#F5820B;color:#fff;', '.sdn{background:var(--t3);color:#fff;')
rep('.pill{border:1.5px solid #F5820B;color:#F5820B;background:#fff;', '.pill{border:1.5px solid var(--t3);color:var(--t3);background:#fff;')

# 7. Judul seksi
rep('.sdiv .sdl{font-size:13.5px;font-weight:800;', '.sdiv .sdl{font-size:16px;font-weight:800;')
rep('.sect h2{font-size:15.5px;font-weight:800;margin-bottom:0}', '.sect h2{font-size:17px;font-weight:800;margin-bottom:0}')

# 8. Gerbang & profil putih
rep('.hero .mut,.authhero .mut,.atag{color:rgba(255,255,255,.92)}', '.hero .mut,.authhero .mut,.atag{color:var(--mut)}')
rep('.authhero{background:linear-gradient(180deg,#2E86F5,#1668E8 62%,rgba(22,104,232,0) 100%);margin:0 -14px;padding:26px 20px 30px;text-align:center}',
    '.authhero{background:transparent;margin:0 -14px;padding:26px 20px 30px;text-align:center}')
rep('.aname{color:#fff;font-size:19px;font-weight:900;margin-top:10px;letter-spacing:.3px}',
    '.aname{color:var(--txt);font-size:19px;font-weight:900;margin-top:10px;letter-spacing:.3px}')
rep('.atag{color:rgba(255,255,255,.94);font-size:12.5px;line-height:1.55;margin-top:6px}',
    '.atag{color:var(--mut);font-size:12.5px;line-height:1.55;margin-top:6px}')
rep('.profbanner{position:relative;overflow:hidden;margin:12px -14px 0;background:linear-gradient(180deg,#2E86F5,#1668E8);border-radius:0;box-shadow:0 4px 14px rgba(22,104,232,.22);padding:22px 15px 18px;text-align:center;color:#fff}',
    '.profbanner{position:relative;overflow:hidden;margin:12px -14px 0;background:#fff;border-radius:24px;box-shadow:0 2px 10px rgba(27,43,75,.08);padding:22px 15px 18px;text-align:center;color:var(--txt)}')
rep('.profbanner::before{width:130px;height:130px;top:-48px;left:-38px}', '.profbanner::before{width:130px;height:130px;top:-48px;left:-38px;background:rgba(29,111,242,.06)}')
rep('.profbanner::after{width:180px;height:180px;bottom:-84px;right:-56px;background:rgba(255,255,255,.08)}',
    '.profbanner::after{width:180px;height:180px;bottom:-84px;right:-56px;background:rgba(29,111,242,.05)}')
rep('.profbanner h2{margin-bottom:2px;color:#fff}', '.profbanner h2{margin-bottom:2px;color:var(--txt)}')
rep('.profbanner .mut{color:rgba(255,255,255,.88)}', '.profbanner .mut{color:var(--mut)}')

# 9. NAV putih + ikon biru seragam
rep('.nav button{flex:1;background:none;border:none;color:#5A6B85;', '.nav button{flex:1;background:none;border:none;color:var(--mut);')
rep(""".nav button .nic{width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:#fff;margin:0 auto;opacity:.85;transition:transform .18s,box-shadow .18s,opacity .2s}
.nav button .nic svg{display:block}
.nb-home .nic{background:linear-gradient(135deg,#1668E8,#2E86F5)}
.nb-trx .nic{background:#DBE9FC;color:#1668E8}
.nb-info .nic{background:linear-gradient(135deg,#4CD08A,#2FA96A)}
.nb-akun .nic{background:linear-gradient(135deg,#B98BE8,#9B5FE0)}
.nb-channel .nic{background:#DBE9FC;color:#1668E8}
.nav button.on .nic{opacity:1;transform:translateY(-3px);box-shadow:0 5px 12px rgba(8,20,60,.30)}""",
"""/* 🟩 TEMA MINIMALIS (2027-01-01): nav putih — ikon BIRU SERAGAM; tab AKTIF =
   tile biru royal + ikon putih; label aktif biru, lainnya abu. */
.nav button .nic{width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;color:var(--t3);margin:0 auto;opacity:.85;transition:transform .18s,box-shadow .18s,opacity .2s}
.nav button .nic svg{display:block}
.nb-home .nic,.nb-trx .nic,.nb-info .nic,.nb-akun .nic,.nb-channel .nic{background:transparent}
.nav button.on .nic{background:var(--t3);color:#fff;opacity:1;transform:translateY(-2px);box-shadow:0 4px 10px rgba(29,111,242,.30)}""")
rep('border:1px solid #E3EEFB;border-radius:28px;display:flex;z-index:20;padding:8px 4px;box-shadow:0 10px 30px rgba(8,20,60,.30)}',
    'border:1px solid #E6EDF7;border-radius:28px;display:flex;z-index:20;padding:8px 4px;box-shadow:0 6px 20px rgba(27,43,75,.12)}')
rep('.nav button.on.nb-home{color:#1668E8}\n.nav button.on.nb-trx{color:#1668E8}\n.nav button.on.nb-info{color:#16a34a}\n.nav button.on.nb-akun{color:#9333ea}\n.nav button.on.nb-channel{color:#1668E8}',
    '.nav button.on{color:var(--t3)}')

# 10. Nominal top up: rainbow -> putih + pilihan biru
rep("var qaBg=['linear-gradient(135deg,#ef4444,#dc2626)','linear-gradient(135deg,#f97316,#ea580c)','linear-gradient(135deg,#22c55e,#16a34a)','linear-gradient(135deg,#14b8a6,#0d9488)','linear-gradient(135deg,#3b82f6,#2563eb)','linear-gradient(135deg,#6366f1,#4f46e5)','linear-gradient(135deg,#a855f7,#9333ea)','linear-gradient(135deg,#ec4899,#db2777)'];",
    "var qaBg=['','','','','','','','']; /* 🟩 TEMA MINIMALIS: nominal putih polos, pilihan = biru royal */")

io.open(F, 'w', encoding='utf-8').write(s)
print('DITULIS: %d -> %d bytes' % (n0, len(s)))
if miss:
    print('MISS (%d):' % len(miss))
    for m in miss: print('  -', m)
else:
    print('SEMUA REPLACEMENT BERHASIL')
