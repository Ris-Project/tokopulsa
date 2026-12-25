#!/usr/bin/env node
// ============================================================
// generate-bundled.js — REGENERASI shims/bundled-files.js
// ------------------------------------------------------------
// Dipakai sebelum deploy Cloudflare Workers (atau setelah mengedit
// file apa pun di src/). Script ini:
//   1. Mem-baca SEMUA file di folder src/ (rekursif: kode, config,
//      banner gambar — termasuk file biner).
//   2. Mengubahnya menjadi map { "path/relatif/src": "<base64>" }.
//   3. Menuliskannya ke shims/bundled-files.js dengan header sama
//      seperti rilis asli (JANGAN EDIT — file auto-generated).
// Saat boot di Workers, shims/runtime.js memanggil FS.__seedBundled()
// sehingga isi map ini menggantikan disk (Virtual FS).
// Jalankan:  npm run regen   (atau: node scripts/generate-bundled.js)
// ============================================================
const fs = require('fs');
const path = require('path');

const SRC_DIR = path.join(__dirname, '..', 'src');
const OUT_FILE = path.join(__dirname, '..', 'shims', 'bundled-files.js');
const HEADER = [
    '// ============================================================',
    '// AUTO-GENERATED oleh scripts/generate-bundled.js — JANGAN EDIT',
    '// Isi folder src/ (kode + config + banner) sebagai map {path: base64}.',
    '// Di-seed ke Virtual FS (shims/fs.js) saat boot — menggantikan disk.',
    '// ============================================================',
].join('\n') + '\n';

function walk(dir, baseRel, out) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { return out; }
    for (const ent of entries) {
        const abs = path.join(dir, ent.name);
        const rel = baseRel ? baseRel + '/' + ent.name : ent.name;
        if (ent.isDirectory()) { walk(abs, rel, out); continue; }
        if (!ent.isFile()) continue;
        // Lewati file sementara/backup editor
        if (ent.name.endsWith('.bak') || ent.name.endsWith('~') || ent.name.startsWith('.')) continue;
        try { out.set(rel.split(path.sep).join('/'), fs.readFileSync(abs).toString('base64')); }
        catch (e) { console.warn('⚠️  skip (gagal baca):', rel, e.message); }
    }
    return out;
}

// 🟩 MODE DARURAT APK-API: buat src/apk-fallback-seed.json dari
// databaseglobal.json di root repo (hanya tabel produk/operator/markup/
// settings yang dibutuhkan jalur baca katalog — TIDAK ada data user/sesi/order).
// Seed ini dipakai src/apkapi.js (backend aplikasi TokoPulsa) saat kuota
// tulis Durable Objects habis (Cloudflare memblokir semua query, baca pun)
// — katalog APK tetap bisa diambil. (dulu: web-fallback-seed.json webkuota)
function buatSeedFallback() {
    const dumpFile = path.join(__dirname, '..', 'databaseglobal.json');
    const outFile = path.join(SRC_DIR, 'apk-fallback-seed.json');
    if (!fs.existsSync(dumpFile)) {
        try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch (e) {}
        console.log('ℹ️  databaseglobal.json tidak ada — seed fallback dilewati.');
        return;
    }
    try {
        const j = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
        const t = (j && j.tables) || {};
        const ambil = (nama) => Array.isArray(t[nama]) ? t[nama] : [];
        const ringkas = {
            format: 'apk-fallback-seed',
            exported_at: j.exported_at || new Date().toISOString(),
            tables: {
                ppob_products: ambil('ppob_products').map(p => ({ id: p.id, operator_id: p.operator_id, code: p.code, name: p.name, cost: p.cost, description: p.description, category: p.category, is_hidden: p.is_hidden })),
                ppob_operators: ambil('ppob_operators').map(o => ({ id: o.id, name: o.name, category: o.category })),
                ppob_markup_settings: ambil('ppob_markup_settings').map(r => ({ target: r.target, nominal: r.nominal, persen: r.persen })),
                ppob_bot_settings: ambil('ppob_bot_settings').map(r => ({ key: r.key, value: r.value })),
            },
        };
        fs.writeFileSync(outFile, JSON.stringify(ringkas));
        console.log('✅ src/apk-fallback-seed.json dibuat dari databaseglobal.json (' + ringkas.tables.ppob_products.length + ' produk, exported ' + j.exported_at + ')');
    } catch (e) {
        console.warn('⚠️  seed fallback gagal dibuat (dilewati):', e.message);
    }
}
buatSeedFallback();

const map = walk(SRC_DIR, '', new Map());
const keys = Array.from(map.keys()).sort();
const body = {};
for (const k of keys) body[k] = map.get(k);

const json = JSON.stringify(body);
fs.writeFileSync(OUT_FILE, HEADER + 'module.exports = ' + json + ';\n');

console.log('✅ shims/bundled-files.js diregenerasi: ' + keys.length + ' file dari src/');
for (const k of keys) {
    const bytes = Buffer.from(body[k], 'base64').length;
    console.log('   • ' + k + '  (' + (bytes / 1024).toFixed(1) + ' KB)');
}
