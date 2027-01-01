#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Langkah 2: HAPUS SISTEM TEMA (temaweb 30 tema) + banner karosel CSS murni.
import io, re

F = 'src/webkuota.js'
src = io.open(F, encoding='utf-8').read()
orig_len = len(src)

def rep(old, new, must=True):
    global src
    n = src.count(old)
    if n == 0:
        if must: print('!! MISS:', old[:100].replace('\n', '\\n'))
        return 0
    src = src.replace(old, new)
    print('ok  x%-3d %s' % (n, old[:80].replace('\n', '\\n')))
    return n

# ============ A. HAPUS INTEGRASI TEMAWEB di webkuota.js ============

# A1. require temaweb + blok komentar
rep("""    // 🟩 TEMA-WEB v1: 30 TEMA TAMPILAN HALAMAN WEB (10 polosan + 10 anime
    //   transparan + 10 cewek cantik transparan) — diatur 100% lewat BOT
    //   (perintah /temaweb + tombol "🎨 Tema Web Toko" di Panel Admin PPOB).
    //   Tema aktif disimpan di bot_settings (key 'webkuota_tema'); CSS tema
    //   disuntikkan buildPageHtml(). Panel Telegram didaftarkan modul ini
    //   otomatis (globalThis.__webkuotaTemaPanel).
    const TEMAWEB = require('./modules/temaweb')({ bot, adminIds, dbGet, dbRun, escapeHtml: escapeHtmlLocal });

""", "")

# A2. field tema di getWebConfig
rep("""            store: (String(kv.nama_store || '').trim()) || NAMA_STORE || 'WebKuota',
            // 🟩 TEMA-WEB v1: id tema tampilan web aktif (key 'webkuota_tema')
            tema: (String(kv.webkuota_tema || '').trim()) || 'polos-teal',
""", "            store: (String(kv.nama_store || '').trim()) || NAMA_STORE || 'WebKuota',\n")

# A3. panggilan buildPageHtml dgn tema + komentar
rep("""                // 🟩 TEMA-WEB v1: CSS tema aktif (key 'webkuota_tema' via /temaweb)
                //   ikut disuntikkan ke halaman.
                return html(buildPageHtml(cfgPage && cfgPage.store, cfgPage && cfgPage.versi, cfgPage && cfgPage.tema));""",
    "                return html(buildPageHtml(cfgPage && cfgPage.store, cfgPage && cfgPage.versi));")

# A4. manifest: tema color override via temaweb
rep("""                let __nm = 'TOKOPULSA', __tcol = '#1668E8';
                try {
                    const __cMn = await getWebConfig();
                    if (__cMn && __cMn.store) __nm = (String(__cMn.store).split(/\\s+[Xx\\u00d7]\\s+/)[0].trim() || __nm);
                    if (__cMn && __cMn.tema) __tcol = TEMAWEB.metaColorOf(String(__cMn.tema)) || __tcol;
                } catch (eMn) {}""",
    """                let __nm = 'TOKOPULSA', __tcol = '#1668E8';
                try {
                    const __cMn = await getWebConfig();
                    if (__cMn && __cMn.store) __nm = (String(__cMn.store).split(/\\s+[Xx\\u00d7]\\s+/)[0].trim() || __nm);
                } catch (eMn) {}""")

# A5. API /api/config: field tema
rep("""                    enabled: cfg.on,
                    tema: cfg.tema, // 🟩 TEMA-WEB v1: id tema aktif (info utk frontend)
""", "                    enabled: cfg.on,\n")

# A6. signature buildPageHtml (hapus param temaId)
rep("    function buildPageHtml(storeOverride, versiOverride, temaId) {", "    function buildPageHtml(storeOverride, versiOverride) {")
rep("""    function buildPageHtml(storeOverride, versiOverride) {
        // 🟩 REVISI 1.2: storeOverride = nama toko dari getWebConfig() (override DB
        //   'nama_store' via /namatoko) — fallback NAMA_STORE dari seting.json.
        // 🟩 TEMA-WEB v1: temaId = id tema aktif dari getWebConfig() (key
        //   'webkuota_tema', diganti via /temaweb) — CSS tema disuntikkan di akhir.""",
    """    function buildPageHtml(storeOverride, versiOverride) {
        // 🟩 REVISI 1.2: storeOverride = nama toko dari getWebConfig() (override DB
        //   'nama_store' via /namatoko) — fallback NAMA_STORE dari seting.json.""")

# A7. blok suntikan CSS tema di akhir buildPageHtml
rep("""        // 🟩 TEMA-WEB v1: suntikkan CSS tema aktif (jika id dikenal) + meta theme-color
        const __temaCss = TEMAWEB.cssFor(temaId || '');
        if (__temaCss) {
            __page = __page
                .replace('<meta name="theme-color" content="#1668E8">', '<meta name="theme-color" content="' + TEMAWEB.metaColorOf(temaId) + '">')
                .replace('</style>\\n</head>', '</style>\\n<style id="temaweb">' + __temaCss + '</style>\\n</head>');
        }
        return __page;
    }""", "        return __page;\n    }")

# A8. komentar reset cache (dipanggil temaweb) -> netralkan komentar saja
rep("""    // 🟩 TEMA-WEB v1: reset cache config webkuota — dipanggil modul temaweb
    //   setelah admin mengganti tema, supaya halaman web langsung memakai
    //   tema BARU (tanpa menunggu cache 20 detik habis).""",
    "    // Reset cache config webkuota (dipanggil modul eksternal bila perlu).")

# A9. komentar header webkuota (menu tema di bot) — bersihkan
rep("""// 🟩 TEMA-WEB v1: TEMA TAMPILAN HALAMAN WEB TOKO diatur lewat BOT TELEGRAM
""", "")

# A10. background_color manifest -> biru tua (splash PWA senada)
rep("background_color: '#EAF3FE', theme_color: __tcol,", "background_color: '#0A3BBF', theme_color: __tcol,")

# ============ B. BANNER KAROSEL -> CSS MURNI (gaya 12.12 Wallet Deals) ============

# B1. hapus array BAN_SLIDES (5 slide webp base64, baris 2953-2957 asli)
m = re.search(r"var BAN_SLIDES=\[.*?\];\n", src, re.S)
if m:
    src = src[:m.start()] + m.group(0)[-0:] + src[m.end():]
    print('ok  BAN_SLIDES array dihapus (%d bytes)' % len(m.group(0)))
else:
    print('!! MISS BAN_SLIDES')

# B2. rewrite renderBanner -> slide CSS
old_fn = src[src.find('function renderBanner(){'):src.find('function renderHome(){')]
new_fn = """function renderBanner(){
  /* Banner promo CSS murni (gaya "12.12 Wallet Deals" pada desain owner):
     gradien biru tua + judul putih/kuning + pil periode kuning. */
  var SL=[
    {tag:'PROMO SPESIAL',t1:'TOP UP',yl:'MUDAH & CEPAT',sub:'Pulsa, kuota, e-wallet, token PLN & game — proses instan 24 jam.',per:'Berlaku setiap hari — 24 jam nonstop'},
    {tag:'GASPOLL',t1:'TRANSAKSI',yl:'TERBAIK HARI INI',sub:'Lakukan transaksi & raih benefit menarik setiap hari.',per:'Periode 1 - 31 setiap bulan'},
    {tag:'QRIS PAYMENT',t1:'BAYAR',yl:'LEBIH HEMAT',sub:'Semua pembayaran via QRIS — aman, cepat & terpercaya.',per:'Berlaku untuk semua produk'}
  ];
  var s='';
  for(var i=0;i<SL.length;i++){
    var b=SL[i];
    s+='<div class="bs'+(i===0?' on':'')+'">'
      +'<div class="b1">'+b.t1+' <span class="byl">'+b.yl+'</span></div>'
      +'<div class="b2">'+b.sub+'</div>'
      +'<div class="bper">'+b.per+'</div>'
      +'<div class="btag">'+b.tag+'</div>'
      +'</div>';
  }
  var d='';for(var j=0;j<SL.length;j++){d+='<i'+(j===0?' class="on"':'')+'></i>'}
  if(banTimer)clearInterval(banTimer);
  banI=0;
  banTimer=setInterval(function(){
    var el=$('ban');if(!el){clearInterval(banTimer);banTimer=null;return}
    banI=(banI+1)%SL.length;
    var ss=el.querySelectorAll('.bs');for(var x=0;x<ss.length;x++){if(x===banI)ss[x].classList.add('on');else ss[x].classList.remove('on')}
    var dd=el.querySelectorAll('.dots i');for(var y=0;y<dd.length;y++){dd[y].className=y===banI?'on':''}
  },4000);
  return s+'<div class="dots">'+d+'</div>';
}
"""
src = src.replace(old_fn, new_fn)
print('ok  renderBanner ditulis ulang (CSS slides, %d bytes)' % len(old_fn))

# B3. hapus CSS slide gambar lama (imgb) — sudah tak terpakai
rep("""/* 🟩 REQ-OWNER (2026-12-03): slide 1 = BANNER GAMBAR ASLI TOKOPULSA X ORDERKUOTA
   (teal cerah + teks putih jelas — menggantikan slide kaca transparan yg teksnya
   kurang terbaca). Slide gambar full-bleed, tanpa padding. */
.bs.imgb{padding:0}
.bs.imgb img{width:100%;height:100%;object-fit:cover;display:block}
""", "")

# B4. banner login (IMG_BAN data-URI teal) — hapus dari gerbang, sisi hero biru baru
rep("""  var h='<div class="authhero"><img class="alogo" src="/icon-192.png?v=17" alt="Logo toko"><div class="aname">'+esc(sname)+'</div><img class="aban" src="'+IMG_BAN+'" alt="'+esc(sname)+'"></div>';""",
    """  var h='<div class="authhero"><img class="alogo" src="/icon-192.png?v=17" alt="Logo toko"><div class="aname">'+esc(sname)+'</div><div class="atag">Beli pulsa, kuota, e-wallet, PLN & top up game — cepat, aman & terpercaya.</div></div>';""")

io.open(F, 'w', encoding='utf-8').write(src)
print('\n[2/2] HAPUS TEMA + BANNER CSS SELESAI (%d -> %d bytes)' % (orig_len, len(src)))
