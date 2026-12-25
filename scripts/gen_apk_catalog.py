#!/usr/bin/env python3
# ============================================================
# gen_apk_catalog.py — generator 2 file dari databaseglobal.json:
#   1. src/apk-fallback-seed.json      → cadangan darurat worker
#      (src/apkapi.js saat DB DO tak terjangkau; subset tabel PPOB,
#      TANPA data sensitif — hanya 5 key bot_settings yang aman)
#   2. apk/assets/toko_default.json    → katalog OFFLINE bawaan APK
#      TokoPulsa (harga jual final sudah dihitung: modal + markup
#      − promo, rumus identik dengan hitungHarga() bot)
# Jalankan: python3 scripts/gen_apk_catalog.py  (sebelum build APK
# dan sekali saat commit agar seed worker ikut segar)
# ============================================================
import json
import math
import os
import re
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DB = os.path.join(ROOT, "databaseglobal.json")

KATEGORI_LABEL = {
    "kuota": "Paket Kuota", "pulsa": "Pulsa", "masaaktif": "Masa Aktif",
    "pln": "Token PLN", "game": "Top Up Game", "ewallet": "E-Wallet",
}
SEED_BOT_SETTINGS_KEYS = {
    "global_promo", "nama_store", "webkuota_store_name",
    "notip_channel", "must_join_channel",
}


def read_bot_username():
    """Ambil BOT_USERNAME bot PPOB dari src/seting-ppob.js (tanpa token)."""
    try:
        with open(os.path.join(ROOT, "src", "seting-ppob.js"), "r", encoding="utf-8") as f:
            m = re.search(r'BOT_USERNAME\s*:\s*"([^"]+)"', f.read())
            if m and m.group(1):
                return m.group(1).lstrip("@")
    except Exception:
        pass
    return "TokoPulsax_bot"


def main():
    with open(SRC_DB, "r", encoding="utf-8") as f:
        db = json.load(f)
    tables = db.get("tables", {})
    prods = tables.get("ppob_products", [])
    ops = tables.get("ppob_operators", [])
    markup_rows = tables.get("ppob_markup_settings", [])
    bot_settings = tables.get("ppob_bot_settings", [])

    opmap = {o.get("id"): o for o in ops}
    global_set = next((r for r in markup_rows if r.get("target") == "global"), {})
    markup_nominal = int(global_set.get("nominal") or 0)
    markup_persen = float(global_set.get("persen") or 0)

    promo = {"enabled": False, "type": "nominal", "value": 0}
    kv = {r.get("key"): r.get("value") for r in bot_settings if r.get("key")}
    try:
        raw = kv.get("global_promo")
        if raw:
            p = json.loads(raw) if isinstance(raw, str) else raw
            promo = {"enabled": bool(p.get("enabled")),
                     "type": "persen" if p.get("type") == "persen" else "nominal",
                     "value": float(p.get("value") or 0)}
    except Exception:
        promo = {"enabled": False, "type": "nominal", "value": 0}

    # Nama toko + username bot + channel (dari DB, fallback file seting)
    store_name = (kv.get("webkuota_store_name") or kv.get("nama_store") or "").strip() or "TOKOPULSA"
    channel = (kv.get("notip_channel") or kv.get("must_join_channel") or "@TokoPulsaa").strip()
    bot_username = read_bot_username()

    # ---------- 1) SEED worker (tabel mentah, hanya key aman) ----------
    seed = {
        "format": db.get("format", "databaseglobal-v1"),
        "exported_at": db.get("exported_at", ""),
        "tables": {
            "ppob_products": prods,
            "ppob_operators": ops,
            "ppob_markup_settings": markup_rows,
            "ppob_bot_settings": [
                r for r in bot_settings if r.get("key") in SEED_BOT_SETTINGS_KEYS
            ],
        },
    }
    seed_path = os.path.join(ROOT, "src", "apk-fallback-seed.json")
    with open(seed_path, "w", encoding="utf-8") as f:
        json.dump(seed, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

    # ---------- 2) Katalog offline APK (harga final) ----------
    products = []
    cat_count = {}
    for p in prods:
        if p.get("is_hidden"):
            continue
        o = opmap.get(p.get("operator_id"))
        if not o:
            continue
        op_name = str(o.get("name") or "")
        if "flazz" in op_name.lower() or "flazz" in str(p.get("name") or "").lower():
            continue
        cost = int(p.get("cost") or 0)
        dasar = max(0, round(cost + markup_nominal + math.ceil(cost * markup_persen / 100)))
        pot = 0
        if promo["enabled"] and promo["value"] > 0:
            pot = math.floor(dasar * promo["value"] / 100) if promo["type"] == "persen" else int(promo["value"])
            pot = min(max(0, pot), dasar)
        final = max(0, dasar - pot)
        cat = o.get("category") or "lainnya"
        cat_count[cat] = cat_count.get(cat, 0) + 1
        products.append({
            "code": p.get("code") or "",
            "name": p.get("name") or "",
            "desc": p.get("description") or "",
            "operator": op_name,
            "category": cat,
            "price": final,
            "price_base": dasar,
            "promo": pot if pot > 0 else 0,
        })
    products.sort(key=lambda x: (x["category"], x["operator"], x["price"], x["code"]))
    categories = [{"code": k, "label": KATEGORI_LABEL.get(k, k), "count": v}
                  for k, v in sorted(cat_count.items())]

    catalog = {
        "updated": db.get("exported_at", ""),
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M"),
        "store": {
            "name": store_name,
            "bot_username": bot_username,
            "bot_link": "https://t.me/" + bot_username,
            "channel": channel,
            "apk_url": "https://github.com/Ris-Project/tokopulsa/releases/latest/download/TokoPulsa.apk",
        },
        "promo": promo,
        "categories": categories,
        "products": products,
        "total": len(products),
    }
    asset_dir = os.path.join(ROOT, "apk", "assets")
    os.makedirs(asset_dir, exist_ok=True)
    asset_path = os.path.join(asset_dir, "toko_default.json")
    with open(asset_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

    print("markup: nominal=%d persen=%s | promo=%s" % (markup_nominal, markup_persen, promo))
    print("store:", store_name, "| bot:", bot_username, "| channel:", channel)
    print("produk: %d | seed worker: %d B | katalog APK: %d B" % (
        len(products), os.path.getsize(seed_path), os.path.getsize(asset_path)))
    for c in categories:
        print("  -", c["code"], c["label"], "=", c["count"])
    if products:
        s = products[0]
        print("contoh:", s["code"], "|", s["name"][:40], "| modal->final:", s["price_base"], "->", s["price"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
