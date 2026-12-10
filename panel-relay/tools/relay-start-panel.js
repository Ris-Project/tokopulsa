#!/usr/bin/env node
// ============================================================
// 🟩 RELAY STARTER UNTUK PANEL HOSTING BOT GRATIS (Pterodactyl)
// ------------------------------------------------------------
// Panel bot gratis (daki.cc, nexcloud.in, hyehost.org, dll.)
// tidak menyediakan kolom environment variable, jadi file INI
// yang dijalankan sebagai STARTUP (bukan static-ip-relay.js).
// Kunci relay sudah diisi = sama dgn OKEC_PROXY_KEY di bot.
//
// Pemakaian:
//   1. Upload relay-start-panel.js + static-ip-relay.js ke folder
//      yang SAMA di tab Files panel.
//   2. Tab Startup → set file/starup command ke file ini
//      (relay-start-panel.js) → Start.
//   3. Console menampilkan "IP publik VPS ini: x.x.x.x" →
//      whitelist IP itu di dashboard OkeConnect (3 slot sama).
//   4. Panel Admin PPOB → 🔧 Relay IP Statis → 📥 Pasang URL:
//      http://<Address>:<Port>  (lihat detail server panel)
// ============================================================
'use strict';

process.env.RELAY_KEY = process.env.RELAY_KEY || 'okec-c9a76ee895e458cda5c297038a07e26b';
process.env.RELAY_HOSTS = process.env.RELAY_HOSTS || 'okeconnect.com';
// PORT/SERVER_PORT tidak di-set di sini — relay otomatis ikut
// port yang dialokasikan panel (SERVER_PORT) bila ada.
require('./static-ip-relay.js').startRelay();
