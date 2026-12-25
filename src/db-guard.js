// ============================================================
// 🛡️ [v9.86] DB-GUARD — DETEKSI GAGAL DB + PEMBERITAHUAN "ALA WEB"
// ------------------------------------------------------------
// Latar: kuota tulis Durable Objects free tier Cloudflare (100.000
//   baris/hari) habis → Cloudflare MENOLAK query DB → dulu ketiga bot
//   DIEM total saat /start (error ditelan handler, user tidak dapat
//   balasan apa pun) dan modul Buyer gagal dimuat permanen (latch).
// Modul ini dipakai 3 bot lewat require('./db-guard') (cache sama):
//   • noteError/noteOk : status DB realtime (degraded / online)
//   • isDbError        : kenali error kuota/latch SQLite
//   • degradedNotice() : teks PEMBERITAHUAN SISTEM gaya halaman web
//     toko (web selalu tampil + footer "© TOKOPULSA — VERSI ...")
//   • footerHtml()     : baris footer status utk pesan menu
// ============================================================
'use strict';

const QUOTA_PAT = /exceeded allowed rows|rows written|rows read|durable objects? free tier|free tier|quota|io limit|SQLITE_(FULL|BUSY|READONLY|CANTOPEN)/i;

const ST = {
    degraded: false,        // true = DB sedang gagal (mode terbatas)
    since: null,            // ms — sejak kapan degraded
    lastError: '',
    lastErrorAt: 0,
    recovers: 0,            // berapa kali DB pulih otomatis
    okCount: 0,             // operasi DB sukses terhitung
};

function isDbError(e) {
    const s = String((e && e.message) || (e && e.description) || e || '');
    return QUOTA_PAT.test(s) || /no such table|no such column/i.test(s);
}

function noteError(e) {
    const s = String((e && e.message) || e || '').slice(0, 220);
    if (!ST.degraded) { ST.degraded = true; ST.since = Date.now(); }
    ST.lastError = s;
    ST.lastErrorAt = Date.now();
}

function noteOk() {
    ST.okCount++;
    if (ST.degraded) { ST.degraded = false; ST.since = null; ST.lastError = ''; ST.recovers++; }
}

// Jalankan fn() sambil mencatat status — balik { ok, value|error }
function guardDb(fn) {
    try { const v = fn(); noteOk(); return { ok: true, value: v }; }
    catch (e) { noteError(e); return { ok: false, error: e }; }
}

const SEP_W = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

function escHtml(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function jamWib() {
    try { return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return '-'; }
}
function tahunWib() {
    try { return new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', year: 'numeric' }); }
    catch (e) { return String(new Date().getFullYear()); }
}

// 🟩 [REQ-OWNER 2026-12-06] Banner "PEMBERITAHUAN SISTEM" DIHAPUS —
//    diganti SATU BARIS netral tanpa heading/footer/status.
//    botLabel & versi tetap diterima agar pemanggil lama tidak rusak.
function degradedNotice(botLabel, versi, urlWeb) {
    return '⚠️ Menu belum siap — database toko sedang sibuk. Coba lagi beberapa menit (pulih otomatis).';
}

// Footer singkat ala footer web — bisa ditambahkan di bawah menu NORMAL
function footerHtml(botLabel, versi, urlWeb) {
    const v = escHtml(versi || 'v9.87');
    const web = String(urlWeb || 'tokopulsa.riswanxproject.workers.dev').replace(/^https?:\/\//, '');
    if (ST.degraded) {
        return `\n${SEP_W}\n🟡 Sistem: MODE TERBATAS (DB gangguan — pulih otomatis) | 📦 ${escHtml(botLabel || 'TOKOPULSA')} ${v}\n🌐 ${escHtml(web)} | © TOKOPULSA VERSI ${v}`;
    }
    return `\n${SEP_W}\n🟢 Sistem: ONLINE | 📦 ${escHtml(botLabel || 'TOKOPULSA')} ${v}\n🌐 ${escHtml(web)} | © TOKOPULSA VERSI ${v}`;
}

const api = {
    isDbError, noteError, noteOk, guardDb, degradedNotice, footerHtml,
    state: () => ({ ...ST }),
};
try { globalThis.__DB_GUARD = api; } catch (e) {}
module.exports = api;
