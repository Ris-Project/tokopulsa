// ==========================================================
// 🎨 [TEMA WEB v1] 30 TEMA TAMPILAN HALAMAN WEB TOKO (webkuota)
//    — modules/temaweb.js — diatur 100% LEWAT BOT TELEGRAM
// ----------------------------------------------------------
// Menambahkan 30 tema untuk HALAMAN WEB (webkuota.js — toko pulsa/
// kuota/PPOB tanpa Telegram), terbagi 3 kategori (10 + 10 + 10):
//   🟩 POLOSAN (10)      — latar WARNA POLOS (light & dark), tanpa gambar
//   🌸 ANIME TRANSPARAN (10) — latar wallpaper ANIME + kartu kaca transparan
//   👩 CEWEK CANTIK TRANSPARAN (10) — latar wallpaper CEWEK CANTIK + kartu kaca
//
// CARA KERJA:
//   - Tema aktif disimpan PERMANEN di bot_settings (key 'webkuota_tema').
//   - buildPageHtml() menyuntikkan CSS tema <style id="temaweb"> SETELAH
//     style utama — override warna header/hero/tombol & menjadikan kartu
//     kartu GLASS (blur transparan) untuk tema gambar. Tanpa tema ->
//     tampilan bawaan (persis sebelum patch).
//   - Ganti tema: perintah /temaweb (admin) ATAU tombol "🎨 Tema Web
//     Toko" di Panel Admin PPOB (halaman 2) — PREVIEW foto dulu, baru
//     "✅ PAKAI". Berlaku saat user refresh halaman web (tanpa deploy).
//
// CARA PASANG (sudah dipasang otomatis lewat webkuota.js):
//   const TEMAWEB = require('./modules/temaweb')({ bot, adminIds,
//       dbGet, dbRun, escapeHtml });
//   globalThis.__webkuotaTemaPanel  -> dibuka /temaweb & tombol admin
//   TEMAWEB.cssFor(id)              -> CSS utk buildPageHtml
// ==========================================================

module.exports = function initTemaWeb(CTX) {
    const bot = CTX && CTX.bot;
    const adminIds = (CTX && CTX.adminIds) || [];
    const dbGet = CTX && CTX.dbGet;
    const dbRun = CTX && CTX.dbRun;
    const escapeHtml = (CTX && CTX.escapeHtml) || ((s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;'));

    const TAG = '[TEMA-WEB]';
    const TEMA_KEY = 'webkuota_tema';
    const TEMA_DEFAULT = 'polos-teal';
    let __panelReady = false;

    // ------------------------------------------------------
    // 🧰 HELPER WARNA
    // ------------------------------------------------------
    function hexToRgb(hex) {
        let h = String(hex || '').replace('#', '').trim();
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        const n = parseInt(h, 16);
        if (isNaN(n) || h.length !== 6) return [13, 138, 124];
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function rgba(hex, a) { const c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

    // ------------------------------------------------------
    // 🎨 DEFINISI 30 TEMA
    // polos : tema warna polos (bg solid, kartu normal)
    // glass : 'dark' | 'light' — gaya kartu kaca utk tema GAMBAR
    // bg    : URL wallpaper (tema gambar) — dicari via image-search,
    //         di-host OSS stabil (z-cdn.chatglm.cn).
    // ------------------------------------------------------
    const TEMAS_WEB = {
        // ============ 🟩 POLOSAN (10) — warna solid, tanpa gambar ============
        'polos-teal': {
            id: 'polos-teal', kat: 'polos', nama: 'Teal Klasik', emoji: '🟢',
            desk: 'Tema bawaan toko — teal segar, tampilan asli sebelum ganti tema.',
            meta: '#0d8a7c',
            vars: { t1: '#12a590', t2: '#0b7f70', t3: '#0d8a7c', tdk: '#086558', bg: '#f1f4f5', card: '#ffffff', line: '#e2ebe8', txt: '#1d3430', mut: '#7d918d', softA: '#e9f5ee', softB: '#f0f7f4', shadow: 'rgba(13,138,124,.30)', outer: '#dde6e4' },
        },
        'polos-merah': {
            id: 'polos-merah', kat: 'polos', nama: 'Merah Ruby', emoji: '🟥',
            desk: 'Merah berani penuh semangat — tegas & berani.',
            meta: '#dc2626',
            vars: { t1: '#ef4444', t2: '#b91c1c', t3: '#dc2626', tdk: '#991b1b', bg: '#fdf2f2', card: '#ffffff', line: '#f3d9d9', txt: '#3b1414', mut: '#a4716f', softA: '#fdeaea', softB: '#fbe5e5', shadow: 'rgba(185,28,28,.30)', outer: '#eccfcc' },
        },
        'polos-oranye': {
            id: 'polos-oranye', kat: 'polos', nama: 'Oranye Senja', emoji: '🟧',
            desk: 'Oranye hangat nuansa senja — ceria & ramah.',
            meta: '#ea580c',
            vars: { t1: '#f97316', t2: '#c2410c', t3: '#ea580c', tdk: '#9a3412', bg: '#fdf4ec', card: '#ffffff', line: '#f3ddc8', txt: '#3a1f0d', mut: '#a8846a', softA: '#fdeedd', softB: '#fbe9d2', shadow: 'rgba(194,65,12,.30)', outer: '#eed9c3' },
        },
        'polos-hijau': {
            id: 'polos-hijau', kat: 'polos', nama: 'Hijau Rimba', emoji: '🟩',
            desk: 'Hijau alam segar — adem & natural.',
            meta: '#16a34a',
            vars: { t1: '#22c55e', t2: '#15803d', t3: '#16a34a', tdk: '#166534', bg: '#f0f9f1', card: '#ffffff', line: '#d2ecd9', txt: '#0f2b18', mut: '#6d9480', softA: '#e3f5e8', softB: '#e0f2e6', shadow: 'rgba(21,128,61,.30)', outer: '#d8ecdc' },
        },
        'polos-biru': {
            id: 'polos-biru', kat: 'polos', nama: 'Biru Samudra', emoji: '🟦',
            desk: 'Biru laut yang tenang — formal & terpercaya.',
            meta: '#2563eb',
            vars: { t1: '#3b82f6', t2: '#1d4ed8', t3: '#2563eb', tdk: '#1e40af', bg: '#eff5fd', card: '#ffffff', line: '#d2e1f4', txt: '#12233d', mut: '#7089ab', softA: '#e3edfb', softB: '#e0ebf9', shadow: 'rgba(29,78,216,.30)', outer: '#d6e3f2' },
        },
        'polos-indigo': {
            id: 'polos-indigo', kat: 'polos', nama: 'Indigo Malam', emoji: '🔵',
            desk: 'Indigo lembut kebiruan — modern & elegan.',
            meta: '#4f46e5',
            vars: { t1: '#6366f1', t2: '#4338ca', t3: '#4f46e5', tdk: '#3730a3', bg: '#f1f2fc', card: '#ffffff', line: '#d8daf3', txt: '#191a3c', mut: '#7c7fae', softA: '#e7e8fa', softB: '#e4e6f8', shadow: 'rgba(67,56,202,.30)', outer: '#dadcf0' },
        },
        'polos-ungu': {
            id: 'polos-ungu', kat: 'polos', nama: 'Ungu Amethyst', emoji: '🟪',
            desk: 'Ungu permata mewah — eksklusif & artistik.',
            meta: '#9333ea',
            vars: { t1: '#a855f7', t2: '#7e22ce', t3: '#9333ea', tdk: '#6b21a8', bg: '#f7f1fb', card: '#ffffff', line: '#e5d5f2', txt: '#2a1140', mut: '#9678ab', softA: '#f0e4f9', softB: '#eddef6', shadow: 'rgba(126,34,206,.30)', outer: '#e5d3ee' },
        },
        'polos-pink': {
            id: 'polos-pink', kat: 'polos', nama: 'Pink Sakura', emoji: '🌸',
            desk: 'Pink bunga sakura — manis & feminin.',
            meta: '#db2777',
            vars: { t1: '#ec4899', t2: '#be185d', t3: '#db2777', tdk: '#9d174d', bg: '#fcf0f6', card: '#ffffff', line: '#f3d5e5', txt: '#3c1128', mut: '#ab7491', softA: '#fae4ef', softB: '#f8ddeb', shadow: 'rgba(190,24,93,.30)', outer: '#edcede' },
        },
        'polos-emas': {
            id: 'polos-emas', kat: 'polos', nama: 'Emas Royal', emoji: '👑',
            desk: 'GELAP emas royal — hitam pekat + aksen emas premium.',
            meta: '#d97706',
            dark: true,
            vars: { t1: '#f59e0b', t2: '#b45309', t3: '#d97706', tdk: '#fbbf24', bg: '#1c1917', card: '#292524', line: '#443c33', txt: '#f7f1e6', mut: '#b8a98f', softA: '#322c26', softB: '#2e2823', shadow: 'rgba(245,158,11,.28)', outer: '#121110' },
        },
        'polos-midnight': {
            id: 'polos-midnight', kat: 'polos', nama: 'Midnight Biru', emoji: '⬛',
            desk: 'GELAP midnight — navy pekat + aksen biru langit neon.',
            meta: '#0ea5e9',
            dark: true,
            vars: { t1: '#38bdf8', t2: '#0369a1', t3: '#0ea5e9', tdk: '#7dd3fc', bg: '#0f172a', card: '#1e293b', line: '#334155', txt: '#e6edf7', mut: '#94a8c4', softA: '#26334a', softB: '#232f45', shadow: 'rgba(56,189,248,.25)', outer: '#090f1e' },
        },

        // ============ 🌸 ANIME TRANSPARAN (10) — wallpaper anime + kartu kaca ============
        'anime-senja': {
            id: 'anime-senja', kat: 'anime', nama: 'Anime Senja', emoji: '🌆', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/c898426857a3.jpg',
            desk: 'Latar anime gadis di rel senja merah — kartu kaca gelap transparan.',
            meta: '#be123c',
            vars: { t1: '#fb7185', t2: '#be123c', t3: '#fda4af', tdk: '#fecdd3' },
        },
        'anime-langit': {
            id: 'anime-langit', kat: 'anime', nama: 'Anime Langit', emoji: '☁️', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/6c5426f1715e.jpg',
            desk: 'Latar anime persimpangan kereta langit biru — kartu kaca terang.',
            meta: '#0369a1',
            vars: { t1: '#38bdf8', t2: '#0369a1', t3: '#0284c7', tdk: '#075985' },
        },
        'anime-sakura': {
            id: 'anime-sakura', kat: 'anime', nama: 'Anime Sakura Pin', emoji: '🌷', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/749ba2bcb31f.jpg',
            desk: 'Latar anime girl rambut pink — kartu kaca terang manis.',
            meta: '#db2777',
            vars: { t1: '#f9a8d4', t2: '#db2777', t3: '#ec4899', tdk: '#9d174d' },
        },
        'anime-perwira': {
            id: 'anime-perwira', kat: 'anime', nama: 'Anime Perwira', emoji: '⚔️', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/bef011e90e93.jpg',
            desk: 'Latar anime sang kapten merah — kartu kaca gelap bergaya.',
            meta: '#991b1b',
            vars: { t1: '#f87171', t2: '#991b1b', t3: '#ef4444', tdk: '#fca5a5' },
        },
        'anime-komet': {
            id: 'anime-komet', kat: 'anime', nama: 'Anime Komet', emoji: '💫', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/8d101cce13dc.jpeg',
            desk: 'Latar anime komet malam di atas kota — kartu kaca gelap indigo.',
            meta: '#3730a3',
            vars: { t1: '#818cf8', t2: '#3730a3', t3: '#a5b4fc', tdk: '#c7d2fe' },
        },
        'anime-lavender': {
            id: 'anime-lavender', kat: 'anime', nama: 'Anime Lavender', emoji: '🌃', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/2b743d72debb.jpg',
            desk: 'Latar anime gang kota lavender kelam — kartu kaca gelap ungu.',
            meta: '#7e22ce',
            vars: { t1: '#c084fc', t2: '#7e22ce', t3: '#d8b4fe', tdk: '#e9d5ff' },
        },
        'anime-senjaemas': {
            id: 'anime-senjaemas', kat: 'anime', nama: 'Anime Senja Emas', emoji: '🌅', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/f236e067d2de.jpg',
            desk: 'Latar anime langit senja emas — kartu kaca gelap hangat.',
            meta: '#b45309',
            vars: { t1: '#fbbf24', t2: '#b45309', t3: '#f59e0b', tdk: '#fcd34d' },
        },
        'anime-kawaii': {
            id: 'anime-kawaii', kat: 'anime', nama: 'Anime Kawaii', emoji: '🎀', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/ef2765409db4.jpg',
            desk: 'Latar anime kawaii pink Sanrio — kartu kaca terang imut.',
            meta: '#be185d',
            vars: { t1: '#f472b6', t2: '#be185d', t3: '#ec4899', tdk: '#9d174d' },
        },
        'anime-bulan': {
            id: 'anime-bulan', kat: 'anime', nama: 'Anime Bulan', emoji: '🌙', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/423299f8431d.png',
            desk: 'Latar anime bulan purnama danau malam — kartu kaca gelap ungu.',
            meta: '#6d28d9',
            vars: { t1: '#a78bfa', t2: '#6d28d9', t3: '#c4b5fd', tdk: '#ddd6fe' },
        },
        'anime-sakurajalan': {
            id: 'anime-sakurajalan', kat: 'anime', nama: 'Anime Sakura Jalanan', emoji: '🌈', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/eb528b47643d.jpg',
            desk: 'Latar anime jalan sakura pastel — kartu kaca terang ceria.',
            meta: '#7c3aed',
            vars: { t1: '#f9a8d4', t2: '#7c3aed', t3: '#ec4899', tdk: '#9d174d' },
        },

        // ============ 👩 CEWEK CANTIK TRANSPARAN (10) — wallpaper cewek cantik + kartu kaca ============
        'cewek-bunga': {
            id: 'cewek-bunga', kat: 'cewek', nama: 'Cantik Bunga', emoji: '💐', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/dd0e57cf4c6a.jpeg',
            desk: 'Latar cewek cantik berbunga sakura — kartu kaca terang pink.',
            meta: '#be185d',
            vars: { t1: '#f472b6', t2: '#be185d', t3: '#ec4899', tdk: '#9d174d' },
        },
        'cewek-hitam': {
            id: 'cewek-hitam', kat: 'cewek', nama: 'Cantik Elegan', emoji: '🖤', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/3dea67347ba1.jpeg',
            desk: 'Latar potret hitam-putih elegan — kartu kaca gelap silver.',
            meta: '#0f172a',
            vars: { t1: '#cbd5e1', t2: '#334155', t3: '#e2e8f0', tdk: '#94a3b8' },
        },
        'cewek-glitter': {
            id: 'cewek-glitter', kat: 'cewek', nama: 'Cantik Glitter', emoji: '✨', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/cc06c8924492.jpg',
            desk: 'Latar wajah glitter biru menyala — kartu kaca gelap sian.',
            meta: '#0e7490',
            vars: { t1: '#22d3ee', t2: '#0e7490', t3: '#67e8f9', tdk: '#a5f3fc' },
        },
        'cewek-sari': {
            id: 'cewek-sari', kat: 'cewek', nama: 'Cantik Magenta', emoji: '👗', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/1a5ce1895f09.jpg',
            desk: 'Latar cewek cantik sari magenta — kartu kaca gelap ungu tua.',
            meta: '#a21caf',
            vars: { t1: '#e879f9', t2: '#a21caf', t3: '#f0abfc', tdk: '#f5d0fe' },
        },
        'cewek-kulit': {
            id: 'cewek-kulit', kat: 'cewek', nama: 'Cantik Night Chic', emoji: '🧥', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/ce4ac835964a.jpg',
            desk: 'Latar cewek jaket kulit malam kota — kartu kaca gelap amber.',
            meta: '#78350f',
            vars: { t1: '#fbbf24', t2: '#78350f', t3: '#f59e0b', tdk: '#fcd34d' },
        },
        'cewek-kupu': {
            id: 'cewek-kupu', kat: 'cewek', nama: 'Cantik Seni Kupu', emoji: '🦋', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/89324954a25a.jpg',
            desk: 'Latar seni wajah cewek + kupu-kupu pink — kartu kaca terang rose.',
            meta: '#9f1239',
            vars: { t1: '#fb7185', t2: '#9f1239', t3: '#fda4af', tdk: '#fecdd3' },
        },
        'cewek-selfie': {
            id: 'cewek-selfie', kat: 'cewek', nama: 'Cantik Cermin', emoji: '📸', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/705502ae9196.jpg',
            desk: 'Latar cewek cantik selfie cermin — kartu kaca terang warm rose.',
            meta: '#be123c',
            vars: { t1: '#fda4af', t2: '#be123c', t3: '#fb7185', tdk: '#fecdd3' },
        },
        'cewek-neko': {
            id: 'cewek-neko', kat: 'cewek', nama: 'Cantik Neko', emoji: '🐱', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/ffbc769037c6.jpg',
            desk: 'Latar cewek imut telinga kucing — kartu kaca gelap violet.',
            meta: '#5b21b6',
            vars: { t1: '#c4b5fd', t2: '#5b21b6', t3: '#ddd6fe', tdk: '#ede9fe' },
        },
        'cewek-klasik': {
            id: 'cewek-klasik', kat: 'cewek', nama: 'Cantik Klasik', emoji: '👑', glass: 'dark',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/5df1759bd690.jpeg',
            desk: 'Latar potret kecantikan klasik — kartu kaca gelap champagne.',
            meta: '#854d0e',
            vars: { t1: '#d6b98c', t2: '#854d0e', t3: '#ecd3ab', tdk: '#f3e0c2' },
        },
        'cewek-pinkwall': {
            id: 'cewek-pinkwall', kat: 'cewek', nama: 'Cantik Pink Wall', emoji: '🩰', glass: 'light',
            bg: 'https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/7f87dbf1a91c.jpg',
            desk: 'Latar cewek cantik di dinding pink lembut — kartu kaca terang.',
            meta: '#be185d',
            vars: { t1: '#f9a8d4', t2: '#be185d', t3: '#ec4899', tdk: '#9d174d' },
        },
    };

    const KATEGORI = {
        polos: { id: 'polos', nama: 'Polosan', emoji: '🟩', desk: '10 tema latar WARNA POLOS (terang & gelap) — ringan & bersih.' },
        anime: { id: 'anime', nama: 'Anime Transparan', emoji: '🌸', desk: '10 tema latar WALLPAPER ANIME — kartu kaca transparan (blur).' },
        cewek: { id: 'cewek', nama: 'Cewek Cantik Transparan', emoji: '👩', desk: '10 tema latar WALLPAPER CEWEK CANTIK — kartu kaca transparan (blur).' },
    };
    const URUTAN = {
        polos: ['polos-teal', 'polos-merah', 'polos-oranye', 'polos-hijau', 'polos-biru', 'polos-indigo', 'polos-ungu', 'polos-pink', 'polos-emas', 'polos-midnight'],
        anime: ['anime-senja', 'anime-langit', 'anime-sakura', 'anime-perwira', 'anime-komet', 'anime-lavender', 'anime-senjaemas', 'anime-kawaii', 'anime-bulan', 'anime-sakurajalan'],
        cewek: ['cewek-bunga', 'cewek-hitam', 'cewek-glitter', 'cewek-sari', 'cewek-kulit', 'cewek-kupu', 'cewek-selfie', 'cewek-neko', 'cewek-klasik', 'cewek-pinkwall'],
    };

    // ------------------------------------------------------
    // 💾 LOAD / SAVE tema aktif (bot_settings, key webkuota_tema)
    // ------------------------------------------------------
    let __cache = { at: 0, id: null };
    async function getAktif(force) {
        const now = Date.now();
        if (!force && __cache.id && (now - __cache.at) < 5000) return __cache.id;
        let id = TEMA_DEFAULT;
        try {
            const row = dbGet ? await dbGet(`SELECT value FROM bot_settings WHERE key = ?`, [TEMA_KEY]) : null;
            if (row && row.value && TEMAS_WEB[row.value]) id = row.value;
        } catch (e) { /* tabel belum siap -> default */ }
        __cache = { at: now, id };
        return id;
    }
    async function setAktif(id) {
        if (!TEMAS_WEB[id]) return false;
        try {
            if (dbRun) await dbRun(`INSERT OR REPLACE INTO bot_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`, [TEMA_KEY, id]);
        } catch (e) {
            console.warn(TAG, 'gagal simpan tema:', (e && e.message) || e);
            return false;
        }
        __cache = { at: Date.now(), id };
        try { if (typeof globalThis.__webkuotaResetCfg === 'function') globalThis.__webkuotaResetCfg(); } catch (e) {}
        return true;
    }

    // ------------------------------------------------------
    // 🧩 GENERATOR CSS TEMA — disuntikkan buildPageHtml (webkuota.js)
    //    Output = isi <style id="temaweb"> DITARUH SETELAH style utama,
    //    jadi menang atas warna bawaan (spesifisitas sama, urutan belakang).
    // ------------------------------------------------------
    function cssFor(id) {
        const t = TEMAS_WEB[id];
        if (!t) return ''; // tema tidak dikenal -> tampilan bawaan
        const v = t.vars || {};
        const g = t.glass;
        const T1 = v.t1, T2 = v.t2, T3 = v.t3;

        /* 🟩 FIX-CHIP (2026-12-25, REQ-OWNER: "text nya kok ga terlihat —
           perjelas warna text sesuai tema") — warna TEKS chip/tab AKTIF
           dihitung dari KECERAHAN aksen tema (t3): aksen terang → teks gelap,
           aksen gelap → teks putih. Dulu teks chip aktif selalu PUTIH sementara
           isi chip-nya ditimpa warna kartu oleh .chip{...!important} di bawah →
           chip aktif jadi putih-di-atas-putih (teks tak terlihat). */
        const CHIP_FG = (function (hx) {
            try {
                const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hx || ''));
                if (!m) return '#ffffff';
                const n = parseInt(m[1], 16);
                const L = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
                return L > 0.62 ? '#16202e' : '#ffffff';
            } catch (eFg) { return '#ffffff'; }
        })(T3);

        // Warna permukaan utk tema POLOS (glass=null): pakai softA/softB/outer
        const SOFTA = v.softA || '#eef6f3';
        const SOFTB = v.softB || '#f0f7f4';
        const OUTER = v.outer || '#dde6e4';

        // 🟩 REQ-OWNER (2026-12-11): "untuk semua tema poinnya sesuaikan agar
        //   terlihat dengan jelas" — warna tile menu (permukaan, ikon, label)
        //   kini DIHITUNG PER TEMA lewat variabel --tile-a/--tile-b/--tile-fg/
        //   --tile-lab (dan --qa-lab utk label quick-action). Dulu tile selalu
        //   terang sementara ikon memakai var(--t3) & label var(--txt) — di
        //   tema kaca gelap/terang ikon & label jadi pudar/susah dibaca.
        let TILE_A, TILE_B, TILE_FG, TILE_LAB, QA_LAB = '', TILE_BLUR = '';
        if (g === 'dark') {
            // wallpaper gelap: tile = chip kaca PUTIH (netral & kontras di latar
            // gelap, persis gaya screenshot owner), ikon = aksen TUA (t2).
            // LABEL tile ada DI BAWAH chip — langsung di atas wallpaper gelap,
            // jadi label harus TERANG (bukan gelap!) supaya terbaca.
            TILE_A = 'rgba(255,255,255,.92)'; TILE_B = 'rgba(255,255,255,.78)';
            TILE_FG = T2; TILE_LAB = '#eef2f8'; QA_LAB = '#f1f5f9';
            TILE_BLUR = 'backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)';
        } else if (g === 'light') {
            // wallpaper terang: chip putih semi-transparan + ikon aksen tua
            TILE_A = 'rgba(255,255,255,.94)'; TILE_B = 'rgba(255,255,255,.80)';
            TILE_FG = T2; TILE_LAB = '#1f2d3d'; QA_LAB = T2;
            TILE_BLUR = 'backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)';
        } else if (t.dark) {
            // polos gelap (Emas Royal / Midnight): tile gelap senada kartu,
            // ikon aksen TERANG (t1) & label terang — kontras penuh.
            TILE_A = SOFTA; TILE_B = SOFTB;
            TILE_FG = T1; TILE_LAB = (v.txt || '#e6edf7');
        } else {
            // polos terang: tile softA/softB tema, ikon aksen TUA (t2 — lebih
            // kontras dulu pakai t3), label warna teks tema.
            TILE_A = SOFTA; TILE_B = SOFTB;
            TILE_FG = T2; TILE_LAB = (v.txt || '#1d3430');
        }
        // 🟩 Tema kaca GELAP: kartu kacanya gelap tapi teks utama masih fallback
        //   gelap (#1d3430) → gelap-di-gelap susah dibaca. Perbaiki global:
        //   teks terang + garis pemisah transparan terang.
        const TXT_FIX = (g === 'dark')
            ? ';--txt:#eef2f8;--mut:rgba(214,224,238,.72);--line:rgba(255,255,255,.16)'
            : '';

        let css = `
/* ===== 🎨 TEMA WEB: ${t.emoji} ${t.nama} (${t.id}) ===== */
:root{--t1:${T1};--t2:${T2};--t3:${T3};--tdk:${v.tdk || T3};--bg:${v.bg || '#f1f4f5'};--card:${v.card || '#ffffff'};--line:${v.line || '#e2ebe8'};--txt:${v.txt || '#1d3430'};--mut:${v.mut || '#7d918d'}${TXT_FIX};--tile-a:${TILE_A};--tile-b:${TILE_B};--tile-fg:${TILE_FG};--tile-lab:${TILE_LAB}${QA_LAB ? (';--qa-lab:' + QA_LAB) : ''}}
body{background:${OUTER}!important;color:var(--txt)}
#app{background:${g ? 'transparent' : 'var(--bg)'}!important}
header{background:linear-gradient(180deg,${T1},${T3})!important}
.hero{background:linear-gradient(180deg,${rgba(T3, '.92')} 0%,${rgba(T3, '.85')} 52%,${rgba(T3, '0')} 100%)!important}
.authhero{background:linear-gradient(180deg,${T1},${T3} 62%,${rgba(T3, '0')} 100%)!important}
.profbanner{background:linear-gradient(180deg,${T1},${T3})!important}
.tb{background:linear-gradient(140deg,var(--tile-a),var(--tile-b))!important;color:var(--tile-fg)!important;${TILE_BLUR}}
.tb.optb{background:#fff!important}
.tl{color:var(--tile-lab)!important}
.qa2 .lbl{color:var(--qa-lab,var(--txt))!important}
.s-eye{background:${SOFTA}!important;color:var(--t3)}
.s-eye:active{background:${SOFTB}!important}
.tabs{background:${SOFTA}!important}
input,select{background:var(--card)!important;border-color:var(--line)!important;color:var(--txt)!important}
input:focus{border-color:var(--t3)!important}
.spin{border-color:var(--line)!important;border-top-color:var(--t3)!important}
.btn{box-shadow:0 5px 14px ${v.shadow || 'rgba(13,138,124,.30)'}!important}
.btn.ghost{background:var(--card)!important;color:var(--t3)!important;border-color:var(--t3)!important}
.saldo-card,.qa-row,.card,.prod,.hist,.sheet,.nav,.chip,.pm,.backbtn{background:var(--card)!important}
/* 🟩 FIX-CHIP: chip & tab AKTIF kembali berisi aksen tema + teks otomatis
   (gelap/putih menurut kecerahan aksen) — selalu terbaca di semua tema. */
.chip.on{background:var(--t3)!important;border-color:var(--t3)!important;color:${CHIP_FG}!important}
.tabs button.on{color:${CHIP_FG}!important}
.backbtn{color:var(--t3)!important;border-color:var(--line)!important}
.buybox,.saldo-row,.sn-box{background:${SOFTB}!important}
.chat .bub{background:var(--card)!important}
.chat.new .bub{background:${SOFTB}!important}
.sn-box{border-color:var(--t3)!important}
.sn-box code{color:var(--tdk)!important}
.sheet .grab{background:var(--line)!important}
.qa-ic{box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 3px 9px ${v.shadow || 'rgba(13,138,124,.28)'}!important;${TILE_BLUR}}
`;

        if (g) {
            // ---------- 🪟 GAYA KACA TRANSPARAN (tema wallpaper) ----------
            const isDark = g === 'dark';
            const GL_CARD = isDark ? 'rgba(13,18,32,.60)' : 'rgba(255,255,255,.70)';
            const GL_CARD2 = isDark ? 'rgba(13,18,32,.50)' : 'rgba(255,255,255,.60)';
            const GL_INPUT = isDark ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.85)';
            const GL_NAV = isDark ? 'rgba(9,13,24,.72)' : 'rgba(255,255,255,.78)';
            const GL_SHEET = isDark ? 'rgba(13,18,32,.92)' : 'rgba(255,255,255,.94)';
            const GL_HDR = isDark ? 'rgba(9,13,24,.55)' : ('linear-gradient(180deg,' + T1 + ',' + T3 + ')');
            // scrim tipis di atas gambar: menjaga teks terbaca TANPA menutupi gambar
            const SCRIM_A = isDark ? 'rgba(5,8,18,.45)' : 'rgba(255,255,255,.38)';
            const SCRIM_B = isDark ? 'rgba(5,8,18,.25)' : 'rgba(255,255,255,.18)';
            const SCRIM_C = isDark ? 'rgba(5,8,18,.55)' : 'rgba(255,255,255,.48)';
            css += `
/* --- latar wallpaper + scrim --- */
body{background:${isDark ? '#0b0f1a' : '#e8eef2'}!important}
body::before{content:''!important;position:fixed!important;inset:0!important;z-index:-2!important;background:url("${t.bg}") center/cover no-repeat!important}
body::after{content:''!important;position:fixed!important;inset:0!important;z-index:-1!important;background:linear-gradient(180deg,${SCRIM_A} 0%,${SCRIM_B} 45%,${SCRIM_C} 100%)!important;pointer-events:none!important}
#app{box-shadow:none!important}
/* --- kartu kaca (glassmorphism) --- */
header{background:${GL_HDR}!important;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.hero{background:linear-gradient(180deg,${rgba(T3, isDark ? '.34' : '.45')} 0%,${rgba(T3, isDark ? '.22' : '.30')} 52%,${rgba(T3, '0')} 100%)!important}
.saldo-card,.qa-row,.card,.prod,.hist,.chip,.pm,.backbtn,.btn.ghost{background:${GL_CARD}!important;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
input,select{background:${GL_INPUT}!important;backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.nav{background:${GL_NAV}!important;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.sheet{background:${GL_SHEET}!important;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px)}
.buybox,.saldo-row,.sn-box,.chat .bub{background:${GL_CARD2}!important;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.chat.new .bub{background:${GL_CARD2}!important;border-color:var(--t3)!important}
.s-eye{background:${GL_CARD2}!important}
${isDark ? `/* --- 🟩 perbaikan kontras teks utk komponen berlatar TETAP (req-owner 2026-12-11) --- */
.tmsg.c{color:#16202e!important}
.tmsg.c .tmt{color:#5b708a!important}
.csinpbar input{color:#16202e!important}
.tabs{background:rgba(255,255,255,.86)!important}
.tabs button{color:#5b708a!important}
.warnbox,.okbox,.st-WAITING_PAYMENT,.st-PAID_UNPROCESSED,.st-PROCESSING,.st-SUCCESS,.st-FAILED,.st-EXPIRED,.st-CANCELLED,.countdown,.toast{color-scheme:light}
` : `/* --- 🟩 FIX-CHIP (2026-12-25): chip/tab aktif kini diatur CSS tema dasar —
   isi aksen tema + teks otomatis gelap/putih menurut kecerahan aksen --- */
`}
`;
        }

        css += `/* ===== 🎨 AKHIR TEMA WEB ===== */\n`;
        return css;
    }

    // API utk webkuota.js: cssFor + meta theme-color
    function metaColorOf(id) { const t = TEMAS_WEB[id]; return (t && t.meta) || '#0d8a7c'; }

    // ------------------------------------------------------
    // 🖥️ PANEL ADMIN TELEGRAM — /temaweb & tombol "🎨 Tema Web Toko"
    //   temaweb            -> panel utama (pilih kategori)
    //   temaweb_cat_<kat>  -> daftar 10 tema kategori (2 kolom)
    //   temaweb_prv_<id>   -> PREVIEW tema (foto utk tema gambar)
    //   temaweb_use_<id>   -> TERAPKAN tema (simpan permanen)
    // ------------------------------------------------------
    const isAdm = (ctx) => Array.isArray(adminIds) && adminIds.map(String).includes(String(ctx.from && ctx.from.id));
    const SEP = '🎨━━━━━━━━━━━━━━━━━━━━━━━━🎨';

    function rootText(aktifId) {
        const t = TEMAS_WEB[aktifId] || TEMAS_WEB[TEMA_DEFAULT];
        return SEP + `
🎨 <b>PANEL TEMA WEB TOKO</b> 🖌️
${SEP}
🖼️ Ganti tampilan <b>halaman web toko</b>
    (toko pulsa/kuota/PPOB) dari bot.
🗂️ Tersedia <b>30 tema</b> dalam 3 kategori:
    🟩 Polosan (10) — warna solid
    🌸 Anime Transparan (10) — kartu kaca
    👩 Cewek Cantik Transparan (10) — kartu kaca
💾 Tersimpan <b>permanen</b> — berlaku saat
    halaman web dibuka/refresh.
${SEP}
✅ Tema aktif: <b>${t.emoji} ${escapeHtml(t.nama)}</b>
${SEP}
👆 <i>Pilih kategori tema di bawah — klik
nama tema untuk PREVIEW dulu.</i>
${SEP}`;
    }
    const rootKb = () => ({
        inline_keyboard: [
            [{ text: '🟩 Polosan (10)', callback_data: 'temaweb_cat_polos' }, { text: '🌸 Anime (10)', callback_data: 'temaweb_cat_anime' }],
            [{ text: '👩 Cewek Cantik (10)', callback_data: 'temaweb_cat_cewek' }],
            [{ text: '⬅️ Panel Admin', callback_data: 'adm:menu' }],
        ],
    });

    async function openPanel(ctx) {
        const aktifId = await getAktif();
        const body = rootText(aktifId);
        try {
            if (ctx.callbackQuery) return await ctx.editMessageText(body, { parse_mode: 'HTML', reply_markup: rootKb() });
        } catch (e) { /* pesan tidak bisa diedit -> kirim baru */ }
        return ctx.reply(body, { parse_mode: 'HTML', reply_markup: rootKb() });
    }

    async function showCat(ctx, kat) {
        const K = KATEGORI[kat];
        const ids = URUTAN[kat] || [];
        if (!K || !ids.length) return ctx.answerCbQuery('⚠️ Kategori tidak dikenal.', { show_alert: true });
        const aktifId = await getAktif();
        let rows = '';
        ids.forEach((id, i) => {
            const t = TEMAS_WEB[id];
            const mark = (id === aktifId) ? '✅' : String(i + 1) + '.';
            rows += `${mark} ${t.emoji} <b>${escapeHtml(t.nama)}</b> — ${escapeHtml(t.desk.split(' — ')[0])}\n`;
        });
        const body = SEP + `
${K.emoji} <b>TEMA ${escapeHtml(K.nama.toUpperCase())}</b> (10)
${SEP}
${K.desk}
${SEP}
${rows}
${SEP}
👆 <i>Klik nama tema untuk PREVIEW — ada
tombol "✅ PAKAI" di preview.</i>
${SEP}`;
        const kb = { inline_keyboard: [] };
        for (let i = 0; i < ids.length; i += 2) {
            const row = [];
            for (let j = i; j < i + 2 && j < ids.length; j++) {
                const t = TEMAS_WEB[ids[j]];
                const mark = (ids[j] === aktifId) ? '✅ ' : '';
                row.push({ text: `${mark}${t.emoji} ${t.nama}`, callback_data: 'temaweb_prv_' + ids[j] });
            }
            kb.inline_keyboard.push(row);
        }
        kb.inline_keyboard.push([{ text: '🎨 Semua Kategori', callback_data: 'temaweb' }]);
        try {
            if (ctx.callbackQuery) return await ctx.editMessageText(body, { parse_mode: 'HTML', reply_markup: kb });
        } catch (e) { /* fallback kirim baru */ }
        return ctx.reply(body, { parse_mode: 'HTML', reply_markup: kb });
    }

    async function showPreview(ctx, id) {
        const t = TEMAS_WEB[id];
        if (!t) return ctx.answerCbQuery('⚠️ Tema tidak dikenal.', { show_alert: true });
        const aktifId = await getAktif();
        const aktif = (id === aktifId);
        const kb = { inline_keyboard: [] };
        if (!aktif) kb.inline_keyboard.push([{ text: '✅ PAKAI TEMA INI', callback_data: 'temaweb_use_' + id }]);
        kb.inline_keyboard.push([{ text: '⬅️ Daftar Tema', callback_data: 'temaweb_cat_' + t.kat }, { text: '🎨 Menu Tema', callback_data: 'temaweb' }]);

        const caption = `${SEP}
👀 <b>PREVIEW TEMA WEB</b>: ${t.emoji} <b>${escapeHtml(t.nama)}</b>
${SEP}
🖼️ ${escapeHtml(t.desk)}
🗂️ Kategori: <b>${KATEGORI[t.kat].emoji} ${escapeHtml(KATEGORI[t.kat].nama)}</b>
${aktif ? '✅ <i>Tema ini SUDAH aktif saat ini.</i>' : '🖐️ <i>Belum dipakai — klik tombol di bawah untuk menggunakannya.</i>'}
${SEP}`;

        if (t.bg) {
            // tema GAMBAR: hapus panel teks lalu kirim FOTO wallpaper sebagai preview
            try { if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {}); } catch (e) {}
            try {
                return await ctx.replyWithPhoto(t.bg, { parse_mode: 'HTML', caption, reply_markup: kb });
            } catch (e) {
                console.warn(TAG, 'preview foto gagal, fallback teks:', (e && e.message) || e);
                return ctx.reply(caption + '\n🖼️ <i>Gambar preview gagal dimuat — wallpaper tetap terpasang di web.</i>', { parse_mode: 'HTML', reply_markup: kb });
            }
        }
        // tema POLOS: tampilan teks + blok swatch warna
        const v = t.vars || {};
        const body = `${SEP}
👀 <b>PREVIEW TEMA WEB</b>: ${t.emoji} <b>${escapeHtml(t.nama)}</b>
${SEP}
🖼️ ${escapeHtml(t.desk)}
${t.dark ? '🌗 Mode: <b>GELAP (dark)</b>' : '🌗 Mode: <b>TERANG (light)</b>'}
🎨 <b>Warna utama</b>:
    ${t.emoji} Header/Tombol: <code>${v.t1} → ${v.t3}</code>
    🧱 Latar halaman: <code>${v.bg}</code>
    🔤 Teks: <code>${v.txt}</code>
${aktif ? '✅ <i>Tema ini SUDAH aktif saat ini.</i>' : '🖐️ <i>Belum dipakai — klik tombol di bawah untuk menggunakannya.</i>'}
${SEP}`;
        try {
            if (ctx.callbackQuery) return await ctx.editMessageText(body, { parse_mode: 'HTML', reply_markup: kb });
        } catch (e) { /* fallback */ }
        return ctx.reply(body, { parse_mode: 'HTML', reply_markup: kb });
    }

    async function useTheme(ctx, id) {
        const t = TEMAS_WEB[id];
        if (!t) return ctx.answerCbQuery('⚠️ Tema tidak dikenal.', { show_alert: true });
        const ok = await setAktif(id);
        if (!ok) return ctx.answerCbQuery('❌ Gagal menyimpan tema — coba lagi.', { show_alert: true });
        await ctx.answerCbQuery('✅ Tema diterapkan: ' + t.nama, { show_alert: true });
        const t2 = TEMAS_WEB[id];
        try {
            await ctx.reply(`✅ <b>TEMA WEB DITERAPKAN!</b> ${t2.emoji}\n\n🖼️ Tema halaman web sekarang: <b>${escapeHtml(t2.nama)}</b>\n🗂️ Kategori: ${KATEGORI[t2.kat].emoji} ${escapeHtml(KATEGORI[t2.kat].nama)}\n💾 Tersimpan permanen (bot_settings).\n🌐 Buka halaman web lalu <b>refresh</b> untuk melihat tema barunya.`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: '🎨 Ganti Tema Lagi', callback_data: 'temaweb' }], [{ text: '⬅️ Panel Admin', callback_data: 'adm:menu' }]] } });
        } catch (e) { /* abaikan */ }
        try { await ctx.deleteMessage().catch(() => {}); } catch (e2) {}
    }

    function registerPanel() {
        if (!bot || typeof bot.action !== 'function' || __panelReady) return;
        __panelReady = true;
        bot.action('temaweb', async (ctx) => {
            try {
                if (!isAdm(ctx)) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true });
                await ctx.answerCbQuery().catch(() => {});
                return await openPanel(ctx);
            } catch (e) { console.error(TAG, 'temaweb:', (e && e.message) || e); }
        });
        bot.action(/^temaweb_cat_(polos|anime|cewek)$/, async (ctx) => {
            try {
                if (!isAdm(ctx)) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true });
                await ctx.answerCbQuery().catch(() => {});
                return await showCat(ctx, ctx.match[1]);
            } catch (e) { console.error(TAG, 'temaweb_cat:', (e && e.message) || e); }
        });
        bot.action(/^temaweb_prv_(.+)$/, async (ctx) => {
            try {
                if (!isAdm(ctx)) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true });
                await ctx.answerCbQuery().catch(() => {});
                return await showPreview(ctx, ctx.match[1]);
            } catch (e) { console.error(TAG, 'temaweb_prv:', (e && e.message) || e); }
        });
        bot.action(/^temaweb_use_(.+)$/, async (ctx) => {
            try {
                if (!isAdm(ctx)) return ctx.answerCbQuery('⛔ Khusus admin.', { show_alert: true });
                return await useTheme(ctx, ctx.match[1]);
            } catch (e) { console.error(TAG, 'temaweb_use:', (e && e.message) || e); }
        });
        console.log(TAG, 'Panel admin tema web siap — /temaweb + tombol "🎨 Tema Web Toko" (Panel Admin PPOB).');
    }

    // Expose panel utk perintah /temaweb (bot-ppob.js) & tombol admin (ppob.js)
    try { globalThis.__webkuotaTemaPanel = (ctx) => openPanel(ctx); } catch (e) {}

    registerPanel();

    return {
        TEMAS_WEB, KATEGORI, URUTAN, TEMA_DEFAULT,
        getAktif, setAktif, cssFor, metaColorOf,
        registerPanel, openPanel,
        daftar: () => Object.keys(URUTAN).map((k) => ({ kat: k, ...KATEGORI[k], jumlah: URUTAN[k].length })),
    };
};
