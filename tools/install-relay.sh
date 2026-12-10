#!/usr/bin/env bash
# ============================================================
# 🟩 INSTALL-RELAY — pasang STATIC-IP RELAY H2H OkeConnect di VPS
# ------------------------------------------------------------
# Pakai (di VPS ber-IP STATIS, Debian/Ubuntu):
#   1. Upload  static-ip-relay.js  &  install-relay.sh  ke VPS, mis.:
#        scp tools/static-ip-relay.js tools/install-relay.sh root@IP_VPS:/root/
#   2. Di VPS:
#        bash install-relay.sh
#      atau dgn kunci langsung (kunci HARUS sama dgn yang tampil di
#      Panel Admin PPOB > 🔧 Relay IP Statis > "Kunci (RELAY_KEY di VPS)"):
#        bash install-relay.sh "kunci-dari-panel"
#
# Yang dilakukan script ini:
#   • cek & pasang Node.js >= 18 (kalau belum ada)
#   • salin relay ke /opt/okec-relay/
#   • buat service systemd "okec-relay" (auto-start + auto-restart)
#   • buka port 8788/tcp di UFW bila ada
#   • tampilkan IP PUBLIK VPS + baris URL utk dipasang di bot
#
# Setelah selesai: Panel Admin PPOB > 🔧 Relay IP Statis > 📥 Pasang URL
#   ketik:  http://IP_VPS:8788
#   lalu whitelist IP VPS ini di dashboard OkeConnect.
# ============================================================
set -u

PORT="${RELAY_PORT:-8788}"
RELAY_DIR="/opt/okec-relay"
SERVICE="okec-relay"
SCRIPT_SRC="$(cd "$(dirname "$0")" && pwd)/static-ip-relay.js"

echo "============================================================"
echo "🟩 INSTALL STATIC-IP RELAY utk H2H OkeConnect"
echo "============================================================"

# ---------- 0. cek file relay ----------
if [ ! -f "$SCRIPT_SRC" ]; then
    # mungkin sudah disalin terpisah
    if [ -f "./static-ip-relay.js" ]; then SCRIPT_SRC="$(pwd)/static-ip-relay.js";
    else echo "❌ static-ip-relay.js tidak ditemukan di sebelah install-relay.sh"; exit 1; fi
fi

# ---------- 1. kunci ----------
RELAY_KEY="${1:-}"
if [ -z "$RELAY_KEY" ]; then
    echo "🔑 Kunci (RELAY_KEY) harus SAMA dengan yang tampil di:"
    echo "    Panel Admin PPOB > 🔧 Relay IP Statis > \"Kunci (RELAY_KEY di VPS)\""
    printf "Tempel kunci itu di sini: "
    read -r RELAY_KEY_IN || RELAY_KEY_IN=""
    RELAY_KEY="${RELAY_KEY_IN:-}"
    if [ -z "$RELAY_KEY" ]; then
        RELAY_KEY="okec-$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
        echo "⚠️  Tidak ada kunci dimasukkan — di-GENERATE ACAK: $RELAY_KEY"
        echo "    Kunci ini WAJIB sama dengan kunci di panel bot; kalau beda,"
        echo "    request bot akan DITOLAK. Ulangi dgn:"
        echo "        bash install-relay.sh \"kunci-dari-panel-bot\""
    fi
fi
if [ "${#RELAY_KEY}" -lt 16 ]; then
    echo "❌ Kunci terlalu pendek (min. 16 karakter)."; exit 1
fi

# ---------- 2. Node.js >= 18 ----------
NODE_BIN="$(command -v node || true)"
NODE_OK=0
if [ -n "$NODE_BIN" ]; then
    NODE_MAJOR="$("$NODE_BIN" -e 'console.log(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
    [ "${NODE_MAJOR:-0}" -ge 18 ] && NODE_OK=1
fi
if [ "$NODE_OK" -ne 1 ]; then
    echo "📦 Node.js >= 18 tidak ada / versi lama — memasang Node 20..."
    if command -v apt-get >/dev/null 2>&1; then
        (curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1 \
            && apt-get install -y nodejs >/dev/null 2>&1) || {
            echo "❌ Gagal memasang Node.js otomatis. Pasang manual lalu ulangi."; exit 1; }
    else
        echo "❌ apt-get tidak ditemukan — pasang Node.js >= 18 manual, lalu ulangi."; exit 1
    fi
fi
NODE_BIN="$(command -v node)"
echo "✅ Node: $($NODE_BIN -v)"

# ---------- 3. salin file ----------
mkdir -p "$RELAY_DIR"
cp -f "$SCRIPT_SRC" "$RELAY_DIR/static-ip-relay.js"
chmod 644 "$RELAY_DIR/static-ip-relay.js"
echo "✅ Relay disalin ke $RELAY_DIR/static-ip-relay.js"

# ---------- 4. systemd ----------
if command -v systemctl >/dev/null 2>&1; then
    cat > "/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=OkeConnect Static IP Relay (H2H)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${NODE_BIN} ${RELAY_DIR}/static-ip-relay.js
Environment=RELAY_KEY=${RELAY_KEY}
Environment=RELAY_PORT=${PORT}
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable "${SERVICE}" >/dev/null 2>&1
    systemctl restart "${SERVICE}"
    sleep 1
    systemctl --no-pager --lines=3 status "${SERVICE}" || true
    echo "✅ Service systemd '${SERVICE}' aktif (auto-restart, jalan saat boot)."
else
    # tanpa systemd: pm2 / nohup
    if command -v pm2 >/dev/null 2>&1; then
        pm2 delete "${SERVICE}" >/dev/null 2>&1 || true
        RELAY_KEY="$RELAY_KEY" RELAY_PORT="$PORT" pm2 start "$RELAY_DIR/static-ip-relay.js" --name "${SERVICE}"
        pm2 save
        echo "✅ Relay dijalankan via pm2 (name: ${SERVICE})."
    else
        RELAY_KEY="$RELAY_KEY" RELAY_PORT="$PORT" nohup "$NODE_BIN" "$RELAY_DIR/static-ip-relay.js" > "$RELAY_DIR/relay.log" 2>&1 &
        echo "⚠️  systemd & pm2 tidak ada — relay dijalankan via nohup (log: $RELAY_DIR/relay.log)."
        echo "    Pertimbangkan pasang pm2 agar relay hidup permanen."
    fi
fi

# ---------- 5. firewall ----------
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "active"; then
    ufw allow "${PORT}/tcp" >/dev/null 2>&1 && echo "✅ UFW: port ${PORT}/tcp dibuka."
fi
# cloud-provider SG/firewall TIDAK bisa diatur dari sini — pastikan port ${PORT}/tcp dibuka di panel penyedia VPS.

# ---------- 6. tes sehat + IP publik ----------
sleep 1
if command -v curl >/dev/null 2>&1; then
    PING="$(curl -s -m 8 "http://127.0.0.1:${PORT}/ping" || true)"
    case "$PING" in
        *'"ok":true'*) echo "✅ Ping relay OK: $PING" ;;
        *) echo "❌ Ping relay GAGAL: ${PING:-kosong} — cek: journalctl -u ${SERVICE} -n 20" ;;
    esac
    PUB_IP="$(curl -s -m 10 https://api.ipify.org || true)"
fi
[ -z "${PUB_IP:-}" ] && PUB_IP="(gagal deteksi — cek manual)"

echo "============================================================"
echo "🎉 RELAY TERPASANG"
echo "   IP PUBLIK VPS ini : $PUB_IP"
echo "   Port              : $PORT"
echo "------------------------------------------------------------"
echo "➜ LANGKAH SELANJUTNYA:"
echo "   1. Panel Admin PPOB > 🔧 Relay IP Statis > 📥 Pasang / Ubah URL"
echo "      ketik:  http://${PUB_IP}:${PORT}"
echo "   2. WHITELIST IP ${PUB_IP} di dashboard OkeConnect"
echo "      (kalau minta min. 3 IP: isi IP yang SAMA di semua slot,"
echo "       atau pasang relay di 3 VPS dan pasang 3 URL di bot)"
echo "   3. Panel Admin > 🌐 Cek IP Server → harus tampil ${PUB_IP}"
echo "============================================================"
