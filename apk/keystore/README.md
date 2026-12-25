# Keystore signing APK TokoPulsa

`tokopulsa.keystore` (PKCS12) dipakai `apk/build.sh` untuk menandatangani
APK. Kredensial ikut repo supaya SEMUA build otomatis memakai kunci yang
SAMA — penting agar APK baru selalu bisa menggantikan APK lama di HP
pengguna (Android menolak update jika tanda tangan beda).

| Parameter | Nilai |
|---|---|
| File | `apk/keystore/tokopulsa.keystore` |
| Type | PKCS12 |
| Alias | `tokopulsa` |
| Store password | `tokopulsa2026` |
| Key password | `tokopulsa2026` |
| Validity | 10.000 hari |
| DName | CN=TokoPulsa, OU=Tokopulsa, O=Ris-Project, L=Jakarta, ST=Jakarta, C=ID |

Bisa di-override saat build manual: `KS_PASS=... KS_ALIAS=... bash apk/build.sh`.

Catatan keamanan: kunci ini hanya untuk menandatangani aplikasi toko yang
disebar luas (sideload) — bukan rahasia. Jangan pernah pakai keystore ini
untuk menandatangani aplikasi lain yang berisi kredensial sensitif.
Jika suatu saat ingin mengganti kunci, ganti juga `applicationId`/package
atau lakukan rilis baru dengan penjelasan "uninstall dulu" ke pengguna.
