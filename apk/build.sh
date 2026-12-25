#!/usr/bin/env bash
# ============================================================
# build.sh — BUILD APK TOKOPULSA dari sumber (TANPA Gradle).
# Dipakai workflow .github/workflows/build-apk.yml (build otomatis
# tiap push ke main) dan bisa dijalankan manual di Linux:
#   ANDROID_HOME=/path/to/sdk VERSION_CODE=101 bash apk/build.sh
# Butuh: ANDROID_HOME (build-tools + platform android.jar),
#        JDK 17, python3, zip.
# Hasil: apk/dist/TokoPulsa.apk (zipalign + apksigner v1+v2+v3)
# ============================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VERSION_CODE="${VERSION_CODE:-101}"
VERSION_NAME="${VERSION_NAME:-1.0.${VERSION_CODE}}"
KS=apk/keystore/tokopulsa.keystore
KSPASS="${KS_PASS:-tokopulsa2026}"
KEYALIAS="${KS_ALIAS:-tokopulsa}"
OUT="$ROOT/apk/dist"

echo "== Build TokoPulsa v$VERSION_NAME (versionCode $VERSION_CODE) =="

# 0) alat build
if [ -z "${ANDROID_HOME:-}" ]; then
  echo "::error::ANDROID_HOME belum diset (perlu build-tools + platform android.jar)" >&2
  exit 1
fi
BT="$(ls -d "$ANDROID_HOME/build-tools/"* | sort -V | tail -1)"
AJ="$(ls "$ANDROID_HOME"/platforms/*/android.jar | sort -V | tail -1)"
echo "build-tools: $BT"
echo "android.jar: $AJ"
mkdir -p "$OUT"

# 1) katalog offline segar (assets/toko_default.json) dari snapshot DB repo.
#    Harga = modal + markup - promo (rumus sama dengan bot) — dihitung di sini
#    supaya APK yang baru di-build SELALU membawa harga terbaru.
python3 scripts/gen_apk_catalog.py

# 2) resource (ikon/strings) + manifest → base APK (termasuk assets/)
"$BT/aapt2" compile --dir apk/res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$AJ" --manifest apk/AndroidManifest.xml \
  --min-sdk-version 21 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  -A apk/assets --java "$OUT/gen" "$OUT/res.zip" --auto-add-overlay

# 3) compile Java (MainActivity + R.java)
find "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
find apk/java -name '*.java' >> "$OUT/sources.txt"
rm -rf "$OUT/classes"; mkdir -p "$OUT/classes"
javac -source 8 -target 8 -encoding UTF-8 -Xlint:-options -classpath "$AJ" \
  -d "$OUT/classes" @"$OUT/sources.txt"

# 4) dex (d8)
rm -rf "$OUT/dex"; mkdir -p "$OUT/dex"
"$BT/d8" --release --min-api 21 --lib "$AJ" --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

# 5) pack classes.dex ke APK
cp "$OUT/base.apk" "$OUT/TokoPulsa-unsigned.apk"
(cd "$OUT/dex" && zip -j -q "$OUT/TokoPulsa-unsigned.apk" classes.dex)

# 6) zipalign + sign (keystore commit di repo agar semua build saling
#    menggantikan — update APK tidak pernah ditolak Android)
"$BT/zipalign" -f 4 "$OUT/TokoPulsa-unsigned.apk" "$OUT/TokoPulsa-aligned.apk"
"$BT/apksigner" sign --ks "$KS" --ks-pass "pass:$KSPASS" \
  --key-pass "pass:$KSPASS" --ks-key-alias "$KEYALIAS" \
  --out "$OUT/TokoPulsa.apk" "$OUT/TokoPulsa-aligned.apk"
"$BT/apksigner" verify "$OUT/TokoPulsa.apk"

# 7) sanity — pastikan bagian penting benar-benar ada di APK final
unzip -l "$OUT/TokoPulsa.apk" | grep -q "assets/toko_default.json" \
  || { echo "::error::katalog offline tidak ada di APK"; exit 1; }
unzip -l "$OUT/TokoPulsa.apk" | grep -q "res/mipmap-xxxhdpi-v4/ic_launcher.png" \
  || { echo "::error::ikon launcher tidak ada di APK"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "com.tokopulsa.app.MainActivity" \
  || { echo "::error::MainActivity tidak ada di dex"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "toko.pulsax.my.id" \
  || { echo "::error::URL server toko utama (toko.pulsax.my.id) tidak ada di dex"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "riswanxproject.workers.dev" \
  || { echo "::error::URL server cadangan (riswanxproject.workers.dev) tidak ada di dex"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "beli=" \
  || { echo "::error::deep-link beli (halaman web) tidak ada di dex"; exit 1; }
# 🟩 APK-SHELL (rasa aplikasi native): bilah bawah + beranda native wajib ada
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "Menu Layanan" \
  || { echo "::error::beranda native (Menu Layanan) tidak ada di dex"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "Isi Saldo" \
  || { echo "::error::kartu Top Up QRIS (Isi Saldo) tidak ada di dex"; exit 1; }
unzip -p "$OUT/TokoPulsa.apk" classes.dex | grep -aq "tab=1" \
  || { echo "::error::tab Transaksi (?tab=1) tidak ada di dex"; exit 1; }

echo "== SELESAI =="
ls -la "$OUT/TokoPulsa.apk"
