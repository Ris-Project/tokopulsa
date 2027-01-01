package com.tokopulsa.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.Editable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextWatcher;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.text.style.StrikethroughSpan;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * APLIKASI TOKOPULSA (build otomatis via GitHub Actions — workflow build-apk.yml).
 *
 * Katalog toko pulsa/kuota/PLN/game/e-wallet dari bot PPOB (OkeConnect):
 *   1) Saat aplikasi dibuka, katalog BAWAAN yang tertanam di APK
 *      (assets/toko_default.json — dibuat scripts/gen_apk_catalog.py saat
 *      build dari databaseglobal.json repo, harga jual final) langsung
 *      dirender — TIDAK butuh internet.
 *   2) Hasil pengambilan terakhir yang berhasil dicache (toko_cache_v1.json)
 *      dan tampil saat offline.
 *   3) OTOMATIS: saat online, katalog terbaru diambil dari server admin
 *      (Worker Cloudflare /api/toko/catalog) tiap aplikasi dibuka + tiap
 *      45 detik selama layar terbuka — TANPA perlu tap tombol Perbarui.
 *      Harga dihitung server (markup admin + promo) — sama dengan bot.
 *
 * PEMBELIAN & TOP UP langsung DI DALAM APLIKASI — tampilan WEB (2026-12-25):
 *   layar utama adalah HALAMAN TOKO WEB (webkuota) di dalam WebView:
 *   login/daftar pakai No. HP, beli produk (bayar SALDO / QRIS), top up
 *   saldo QRIS, riwayat transaksi — SEMUA seperti di web, TANPA bot
 *   Telegram (permintaan pemilik). Halaman mengenali aplikasi lewat
 *   User-Agent "TokoPulsaAPK" + deep-link ?beli=<kode> / ?topup=1 / ?tab=N.
 *   Tombol "Beli" di katalog bawah membuka halaman beli web (?beli=<kode>).
 *
 * Catatan tata letak (permintaan pemilik): bar STATUS (total + notifikasi
 * offline) ada DI ATAS daftar, bukan di bawah — supaya selalu terlihat.
 */
public class MainActivity extends Activity {

    // Sumber katalog (dicoba berurutan). Param t= hanya cache-buster.
    // 🟩 FIX-DOMAIN-2 (2026-12-25): permintaan pemilik — UTAMA kini
    //    https://toko.pulsax.my.id/ (custom domain admin; terverifikasi
    //    200 OK, toko & katalog identik dengan worker). Cadangan: worker
    //    aktif (riswanxproject.workers.dev) lalu sanx.cloud.
    private static final String[][] SOURCES = {
        {"https://toko.pulsax.my.id/api/toko/catalog?t=", "TokoPulsa (toko.pulsax.my.id)"},
        {"https://tokopulsa.riswanxproject.workers.dev/api/toko/catalog?t=", "Tokopulsa (cadangan 1)"},
        {"https://tokopulsa.sanx.cloud/api/toko/catalog?t=", "TokoPulsa (cadangan 2)"},
    };

    private static final String ASSET_FILE = "toko_default.json";
    private static final String CACHE_FILE = "toko_cache_v1.json";

    // 🟦 TEMA-TERANG-NATIVE (2027-01-01 — REQ-OWNER "seperti aplikasi beneran,
    //    jangan kaya web"): palet native DISELARASKAN KE WEB TOKO (tema
    //    minimalis) — latar biru muda #EEF2FB, kartu putih, teks navy,
    //    aksen biru royal. Dulu navy gelap 0A0F1E (tema APTunnel) —
    //    bar status gelap di atas halaman terang = kelihatan WebView.
    private static final int C_BG = 0xFFEEF2FB;
    private static final int C_PANEL = 0xFFFFFFFF;
    private static final int C_PANEL_STROKE = 0x1F1B2B4B;
    private static final int C_TEXT = 0xFF1B2B4B;
    private static final int C_DIM = 0xFF7C8AA5;
    private static final int C_ACCENT = 0xFF1668E8;
    private static final int C_CYAN = 0xFF1D6FF2;
    private static final int C_ORANGE = 0xFFF5820B;
    private static final int C_PILL_BG = 0xFFDDE8FB;

    private final Handler main = new Handler(Looper.getMainLooper());

    private TextView statusView;
    private TextView updatedView;
    private ProgressBar progress;
    private Button refreshButton;
    private EditText searchBox;
    private LinearLayout chipsRow;
    private LinearLayout listContainer;
    private TextView footerInfo;

    // ---- data ----
    private final List<Product> allProducts = new ArrayList<Product>();
    private final List<String[]> categories = new ArrayList<String[]>(); // {code, label, count}
    private String storeName = "TOKOPULSA";
    private String botUsername = "TokoPulsax_bot";
    private String channel = "@TokoPulsaa";
    private String apkUrl = "https://github.com/Ris-Project/tokopulsa/releases/latest/download/TokoPulsa.apk";
    private String catalogUpdated = "";

    // ==== 🟩 AUTO-UPDATE (2027-01-01 — permintaan pemilik) ====
    // Setiap ada versi baru, aplikasi MENGECEK & MENGUNDUH OTOMATIS.
    // Sumber versi: version.json di Release "latest" (di-upload CI),
    // fallback endpoint worker /api/toko/app-version. Bila version_code
    // > versi terpasang dan versi itu belum pernah diunduh → APK baru
    // diunduh OTOMATIS via DownloadManager (notifikasi muncul), lalu
    // layar install dibuka sendiri begitu unduhan selesai.
    private static final String APK_VERSION_URL =
            "https://github.com/Ris-Project/tokopulsa/releases/latest/download/version.json";
    private static final long UPDATE_CHECK_INTERVAL_MS = 2L * 60L * 1000L; // 🟩 cek TIAP BUKA aplikasi (batas 2 menit anti spam)
    private BroadcastReceiver updateReceiver;

    private String selectedCategory = "";
    private String query = "";
    private int renderLimit = PAGE; // render bertahap biar ringan di katalog ribuan produk
    private boolean hasLocal = false;

    // ==== 🟩 WEB-SHELL: toko web DI DALAM aplikasi (layar utama) ====
    // 🟩 FIX-DOMAIN-2 (2026-12-25): permintaan pemilik — server UTAMA =
    //    https://toko.pulsax.my.id/ (custom domain admin; terverifikasi
    //    200 OK: judul "TOKOPULSA — Beli Pulsa, Kuota & PPOB", katalog API
    //    identik dgn worker). Rantai cadangan OTOMATIS bila utama gagal:
    //    1) https://tokopulsa.riswanxproject.workers.dev/  (worker aktif)
    //    2) https://tokopulsa.sanx.cloud/                   (domain lama)
    //    lalu kotak error + katalog offline. Halaman challenge Cloudflare
    //    ("Just a moment...") dibungkus splash "Mengamankan koneksi...".
    private static final String STORE_HOME = "https://toko.pulsax.my.id/";
    private static final String[] STORE_FALLBACKS = {
        "https://tokopulsa.riswanxproject.workers.dev/",
        "https://tokopulsa.sanx.cloud/",
    };
    private WebView webView;
    private FrameLayout webLayer;
    private LinearLayout webOverlay;
    private TextView webSplash;
    private LinearLayout webErrBox;
    private TextView webErrDesc;
    private boolean webLayerOn = false;
    private boolean webLoadFailed = false;
    private int fallbackIdx = 0;              // 🟩 index STORE_FALLBACKS berikutnya
    private String mainNavUrl = null;
    private String currentStoreUrl = null;
    private Runnable challengeTimer = null;   // 🟩 penjaga halaman challenge Cloudflare
    private long lastBackAt = 0L;             // 🟩 tekan back 2x untuk keluar

    private static final int PAGE = 60;

    private static final class Product {
        String code;
        String name;
        String desc;
        String operator;
        String category;
        long price;
        long priceBase;
        long promo;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        try {
            // 🟦 rasa aplikasi sungguhan (REQ-OWNER 2027-01-01): bar status &
            //    navigasi SENADA HALAMAN TERANG — status #EEF2FB persis sama
            //    dengan latar web, navigasi putih senada nav bawah web, ikon
            //    sistem gelap. Android < 6 tidak punya flag ikon-gelap →
            //    pertahankan bar gelap agar ikon tetap terbaca.
            if (Build.VERSION.SDK_INT >= 23) {
                getWindow().setStatusBarColor(0xFFEEF2FB);
                getWindow().setNavigationBarColor(0xFFFFFFFF);
                int f = getWindow().getDecorView().getSystemUiVisibility();
                f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= 26) f |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                getWindow().getDecorView().setSystemUiVisibility(f);
            } else {
                getWindow().setStatusBarColor(0xFF0A0F1E);
                getWindow().setNavigationBarColor(0xFF0A0F1E);
            }
        } catch (Throwable ignore) { }

        FrameLayout rootF = new FrameLayout(this);
        rootF.setBackgroundColor(C_BG);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(14), dp(12), dp(14), dp(10));

        // ==== header: logo toko | judul 2 warna | subjudul ====
        LinearLayout headerRow = new LinearLayout(this);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        int lrid = rid("store_logo");
        if (lrid != 0) {
            ImageView logo = new ImageView(this);
            logo.setImageResource(lrid);
            headerRow.addView(logo, new LinearLayout.LayoutParams(dp(42), dp(42)));
        }

        LinearLayout headCol = new LinearLayout(this);
        headCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams hclp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        hclp.leftMargin = dp(10);
        headCol.setLayoutParams(hclp);

        TextView title = new TextView(this);
        SpannableString tt = new SpannableString("TokoPulsa");
        tt.setSpan(new ForegroundColorSpan(C_TEXT), 0, 4, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        tt.setSpan(new ForegroundColorSpan(C_CYAN), 4, 9, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        title.setText(tt);
        title.setTextSize(22f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setShadowLayer(16f, 0f, 0f, C_ACCENT);
        headCol.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("Pulsa \u2022 Kuota \u2022 PLN \u2022 Game \u2022 E-Wallet\nBeli & top up saldo langsung di aplikasi \u2014 tanpa bot.");
        subtitle.setTextColor(C_DIM);
        subtitle.setTextSize(12f);
        headCol.addView(subtitle);

        headerRow.addView(headCol);
        root.addView(headerRow);

        // ==== bar STATUS DI ATAS (total + notif) — jangan di bawah! ====
        statusView = new TextView(this);
        statusView.setTextColor(C_DIM);
        statusView.setTextSize(12f);
        statusView.setGravity(Gravity.CENTER);

        LinearLayout statusPill = new LinearLayout(this);
        statusPill.setOrientation(LinearLayout.HORIZONTAL);
        statusPill.setGravity(Gravity.CENTER);
        GradientDrawable stBg = new GradientDrawable();
        stBg.setColor(C_PILL_BG);
        stBg.setCornerRadius(dp(14));
        stBg.setStroke(dp(1), 0x3D1D6FF2);
        statusPill.setBackground(stBg);
        statusPill.setPadding(dp(12), dp(7), dp(12), dp(7));
        statusPill.addView(statusView, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams stlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stlp.topMargin = dp(10);
        root.addView(statusPill, stlp);

        // ==== tombol Perbarui (manual; auto-refresh tetap jalan sendiri) ====
        refreshButton = new Button(this);
        refreshButton.setText("Perbarui harga & produk");
        refreshButton.setTextColor(Color.WHITE);
        refreshButton.setTextSize(14f);
        refreshButton.setAllCaps(false);
        GradientDrawable rbBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{C_ACCENT, 0xFF2E86F5});
        rbBg.setCornerRadius(dp(14));
        rbBg.setStroke(dp(1), 0x669FC6FF);
        refreshButton.setBackground(rbBg);
        refreshButton.setMinimumHeight(dp(46));
        refreshButton.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                fetchCatalog(true);
            }
        });
        LinearLayout.LayoutParams rblp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rblp.topMargin = dp(10);
        root.addView(refreshButton, rblp);

        // ==== 🟩 tombol TOP UP SALDO → halaman web (QRIS) di dalam aplikasi ====
        Button topupBtn = new Button(this);
        topupBtn.setText("Top Up Saldo (QRIS)");
        topupBtn.setTextColor(C_CYAN);
        topupBtn.setTextSize(14f);
        topupBtn.setAllCaps(false);
        GradientDrawable tbBg = new GradientDrawable();
        tbBg.setColor(C_PANEL);
        tbBg.setCornerRadius(dp(14));
        tbBg.setStroke(dp(1), 0x6635CFF5);
        topupBtn.setBackground(tbBg);
        topupBtn.setMinimumHeight(dp(46));
        topupBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                loadStore(STORE_HOME + "?topup=1");
            }
        });
        LinearLayout.LayoutParams tblp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tblp.topMargin = dp(8);
        root.addView(topupBtn, tblp);

        // ==== bar info sumber/tanggal ====
        updatedView = new TextView(this);
        updatedView.setTextColor(C_DIM);
        updatedView.setTextSize(11f);
        updatedView.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout infoPill = new LinearLayout(this);
        infoPill.setOrientation(LinearLayout.HORIZONTAL);
        infoPill.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable ipBg = new GradientDrawable();
        ipBg.setColor(C_PILL_BG);
        ipBg.setCornerRadius(dp(16));
        ipBg.setStroke(dp(1), C_PANEL_STROKE);
        infoPill.setBackground(ipBg);
        infoPill.setPadding(dp(12), dp(6), dp(12), dp(6));
        infoPill.addView(updatedView, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams iplp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        iplp.topMargin = dp(8);
        root.addView(infoPill, iplp);

        // ==== pencarian ====
        searchBox = new EditText(this);
        searchBox.setHint("Cari produk / operator (mis. Telkomsel, Kuota, PLN)");
        searchBox.setHintTextColor(C_DIM);
        searchBox.setTextColor(C_TEXT);
        searchBox.setTextSize(13f);
        searchBox.setMaxLines(1);
        searchBox.setSingleLine(true);
        searchBox.setPadding(dp(12), dp(9), dp(12), dp(9));
        GradientDrawable sbBg = new GradientDrawable();
        sbBg.setColor(0xFFFFFFFF);
        sbBg.setCornerRadius(dp(12));
        sbBg.setStroke(dp(1), C_PANEL_STROKE);
        searchBox.setBackground(sbBg);
        searchBox.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) {
                query = s.toString().trim().toLowerCase();
                renderLimit = PAGE;
                renderList();
            }
        });
        LinearLayout.LayoutParams sblp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        sblp.topMargin = dp(8);
        root.addView(searchBox, sblp);

        // ==== chip kategori (horizontal) ====
        HorizontalScrollView chipsScroll = new HorizontalScrollView(this);
        chipsScroll.setHorizontalScrollBarEnabled(false);
        chipsRow = new LinearLayout(this);
        chipsRow.setOrientation(LinearLayout.HORIZONTAL);
        chipsScroll.addView(chipsRow, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams cslp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cslp.topMargin = dp(8);
        root.addView(chipsScroll, cslp);

        // ==== spinner (hanya tampil saat benar-benar mengambil data) ====
        progress = new ProgressBar(this);
        progress.setVisibility(View.GONE);
        root.addView(progress, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(24)));

        // ==== daftar produk ====
        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        listContainer = new LinearLayout(this);
        listContainer.setOrientation(LinearLayout.VERTICAL);
        listContainer.setPadding(0, dp(6), 0, dp(6));
        scroll.addView(listContainer, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams sclp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        sclp.topMargin = dp(2);
        root.addView(scroll, sclp);

        // ==== footer: cara beli + tautan ====
        footerInfo = new TextView(this);
        footerInfo.setTextSize(11f);
        footerInfo.setTextColor(C_DIM);
        footerInfo.setGravity(Gravity.CENTER);
        footerInfo.setPadding(dp(6), dp(4), dp(6), dp(2));
        footerInfo.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                loadStore(STORE_HOME);
            }
        });
        root.addView(footerInfo, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        rootF.addView(root, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // ==== 🟩 WEB-SHELL: layer toko web (WebView) DI ATAS katalog —
        //      layar utama = halaman web; katalog native = darurat offline ====
        buildWebLayer();
        rootF.addView(webLayer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(rootF);

        // LANGSUNG TAMPIL tanpa internet: katalog bawaan/cache (fallback)
        showLocalCatalog();

        // OTOMATIS: cek katalog baru saat dibuka (dibatasi 15 detik antar coba)
        autoRefreshMaybe();

        // 🟩 BUKA TOKO WEB (layar utama): login, beli, top up — seperti di web
        loadStore(STORE_HOME);

        // 🟩 AUTO-UPDATE: pasang penerima "unduhan selesai" — begitu APK
        //    pembaruan selesai diunduh, layar install dibuka otomatis.
        registerUpdateReceiver();
    }

    @Override
    protected void onResume() {
        super.onResume();
        autoRefreshMaybe();
        // 🟩 AUTO-UPDATE: cek versi baru tiap aplikasi aktif (dibatasi 30 menit)
        checkAppUpdate();
        main.postDelayed(autoTick, 45000L);
        if (webView != null) { try { webView.onResume(); } catch (Throwable ignore) { } }
    }

    @Override
    protected void onPause() {
        super.onPause();
        main.removeCallbacks(autoTick);
        if (webView != null) { try { webView.onPause(); } catch (Throwable ignore) { } }
        try { CookieManager.getInstance().flush(); } catch (Throwable ignore) { }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        try { if (updateReceiver != null) { unregisterReceiver(updateReceiver); updateReceiver = null; } } catch (Throwable ignore) { }
    }

    @Override
    public void onBackPressed() {
        // tombol back: di dalam toko web → mundur satu halaman web dulu;
        // di halaman paling awal → tekan 2x untuk keluar (seperti app sungguhan)
        if (webLayerOn && webView != null) {
            try {
                if (webView.canGoBack()) { webView.goBack(); return; }
            } catch (Throwable ignore) { }
        }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000L) {
            super.onBackPressed();
            return;
        }
        lastBackAt = now;
        Toast.makeText(this, "Tekan sekali lagi untuk keluar", Toast.LENGTH_SHORT).show();
    }

    private final Runnable autoTick = new Runnable() {
        @Override
        public void run() {
            autoRefreshMaybe();
            // 🟩 AUTO-UPDATE: selama layar terbuka, cek versi baru juga
            //    (dibatasi 2 menit — dialog pembaruan muncul sendiri)
            checkAppUpdate();
            main.postDelayed(this, 45000L);
        }
    };

    private void autoRefreshMaybe() {
        try {
            SharedPreferences p = getSharedPreferences("tokopulsa", MODE_PRIVATE);
            long last = p.getLong("last_attempt", 0L);
            if (System.currentTimeMillis() - last > 15000L) {
                fetchCatalog(false);
            }
        } catch (Throwable ignore) { }
    }

    private int dp(int v) {
        float s = getResources().getDisplayMetrics().density;
        return Math.round(v * s);
    }

    private int rid(String name) {
        try {
            return getResources().getIdentifier(name, "drawable", getPackageName());
        } catch (Throwable t) {
            return 0;
        }
    }

    private static String rp(long v) {
        String s = String.valueOf(v);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            b.append(s.charAt(i));
            int rem = s.length() - 1 - i;
            if (rem > 0 && rem % 3 == 0) b.append('.');
        }
        return "Rp " + b.toString();
    }

    // ---------- parsing katalog ----------

    private boolean parseCatalog(String json) throws Exception {
        JSONObject o = new JSONObject(json);
        if (o.optJSONArray("products") == null) throw new Exception("katalog tidak valid");
        JSONObject store = o.optJSONObject("store");
        if (store != null) {
            storeName = orDefault(store.optString("name", storeName), storeName);
            botUsername = orDefault(store.optString("bot_username", botUsername), botUsername).replace("@", "");
            channel = orDefault(store.optString("channel", channel), channel);
            apkUrl = orDefault(store.optString("apk_url", apkUrl), apkUrl);
        }
        catalogUpdated = o.optString("updated", "").trim();

        categories.clear();
        JSONArray cats = o.optJSONArray("categories");
        if (cats != null) {
            for (int i = 0; i < cats.length(); i++) {
                JSONObject c = cats.optJSONObject(i);
                if (c == null) continue;
                categories.add(new String[]{
                        c.optString("code", ""), c.optString("label", ""),
                        String.valueOf(c.optInt("count", 0))});
            }
        }

        allProducts.clear();
        JSONArray arr = o.optJSONArray("products");
        for (int i = 0; i < arr.length(); i++) {
            JSONObject e = arr.optJSONObject(i);
            if (e == null) continue;
            Product p = new Product();
            p.code = e.optString("code", "").trim();
            p.name = e.optString("name", "").trim();
            p.desc = e.optString("desc", "").trim();
            p.operator = e.optString("operator", "").trim();
            p.category = e.optString("category", "").trim();
            p.price = e.optLong("price", 0);
            p.priceBase = e.optLong("price_base", 0);
            p.promo = e.optLong("promo", 0);
            if (TextUtils.isEmpty(p.name)) continue;
            allProducts.add(p);
        }
        return true;
    }

    private static String orDefault(String v, String def) {
        return (v == null || v.trim().length() == 0) ? def : v.trim();
    }

    // ---------- daftar lokal (tanpa internet) ----------

    private void showLocalCatalog() {
        String cacheJson = readCache();
        String assetJson = readAsset();
        String json = null;
        String source = null;
        if (cacheJson != null && assetJson != null) {
            long cacheAt = timestampOf(cacheJson);
            long assetAt = timestampOf(assetJson);
            json = (cacheAt >= assetAt) ? cacheJson : assetJson;
            source = (cacheAt >= assetAt) ? "Tersimpan (offline)" : "Bawaan aplikasi (offline)";
        } else if (cacheJson != null) {
            json = cacheJson;
            source = "Tersimpan (offline)";
        } else if (assetJson != null) {
            json = assetJson;
            source = "Bawaan aplikasi (offline)";
        }
        try {
            if (json != null) {
                parseCatalog(json);
                hasLocal = true;
                statusView.setTextColor(C_DIM);
                updatedView.setText("Sumber: " + source
                        + (catalogUpdated.length() > 0 ? "  |  Data: " + catalogUpdated : ""));
                renderChips();
                renderList();
            } else {
                hasLocal = false;
                statusView.setTextColor(C_ORANGE);
                statusView.setText("Katalog bawaan tidak ditemukan. Tap Perbarui dengan koneksi internet.");
            }
        } catch (Throwable t) {
            hasLocal = false;
            statusView.setTextColor(C_ORANGE);
            statusView.setText("Katalog tersimpan tidak valid — tap Perbarui saat online.");
        }
    }

    /** Penanda kebaruan file katalog: pakai field updated/generated_at. */
    private static long timestampOf(String json) {
        try {
            JSONObject o = new JSONObject(json);
            String u = o.optString("updated", "");
            if (u.length() < 10) u = o.optString("generated_at", "");
            // "2026-12-25T07:50:21.792Z" / "2026-12-25 07:50" → ambil digit saja
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < u.length() && b.length() < 14; i++) {
                char c = u.charAt(i);
                if (c >= '0' && c <= '9') b.append(c);
            }
            return b.length() > 0 ? Long.parseLong(b.toString()) : 0L;
        } catch (Throwable t) {
            return 0L;
        }
    }

    private String readAsset() {
        try {
            InputStream in = getAssets().open(ASSET_FILE);
            try {
                String s = readAll(in);
                new JSONObject(s);
                return s;
            } finally {
                try { in.close(); } catch (Throwable ignore) { }
            }
        } catch (Throwable t) {
            return null;
        }
    }

    private String readCache() {
        try {
            File f = getFileStreamPath(CACHE_FILE);
            if (!f.exists() || f.length() == 0) return null;
            FileInputStream in = new FileInputStream(f);
            try {
                String s = readAll(in);
                JSONObject o = new JSONObject(s);
                if (o.optJSONArray("products") == null) return null;
                return s;
            } finally {
                try { in.close(); } catch (Throwable ignore) { }
            }
        } catch (Throwable t) {
            return null;
        }
    }

    private void saveCache(String json) {
        try {
            OutputStream os = openFileOutput(CACHE_FILE, MODE_PRIVATE);
            try {
                os.write(json.getBytes(StandardCharsets.UTF_8));
            } finally {
                try { os.close(); } catch (Throwable ignore) { }
            }
        } catch (Throwable ignore) { }
    }

    private static String readAll(InputStream in) throws Exception {
        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder b = new StringBuilder();
        try {
            String line;
            while ((line = r.readLine()) != null) b.append(line).append('\n');
        } finally {
            try { r.close(); } catch (Throwable ignore) { }
        }
        return b.toString();
    }

    // ---------- jaringan ----------

    private void setBusy(boolean busy) {
        progress.setVisibility(busy ? View.VISIBLE : View.GONE);
        refreshButton.setEnabled(!busy);
        refreshButton.setText(busy ? "Memuat..." : "Perbarui harga & produk");
    }

    private void fetchCatalog(final boolean manual) {
        try {
            getSharedPreferences("tokopulsa", MODE_PRIVATE)
                    .edit().putLong("last_attempt", System.currentTimeMillis()).apply();
        } catch (Throwable ignore) { }
        setBusy(true);
        statusView.setTextColor(C_DIM);
        statusView.setText(manual ? "Mengambil katalog terbaru dari server..." : "Cek katalog terbaru...");
        new Thread(new Runnable() {
            @Override
            public void run() {
                String err = null;
                String body = null;
                String sourceLabel = "";
                for (int i = 0; i < SOURCES.length; i++) {
                    try {
                        String raw = httpGet(SOURCES[i][0] + System.currentTimeMillis());
                        JSONObject test = new JSONObject(raw);
                        if (test.optJSONArray("products") == null) throw new Exception("katalog tidak valid");
                        body = raw;
                        sourceLabel = SOURCES[i][1];
                        break;
                    } catch (Throwable t) {
                        err = (t.getMessage() == null) ? t.getClass().getSimpleName() : t.getMessage();
                    }
                }
                final String fBody = body;
                final String fErr = err;
                final String fSource = sourceLabel;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        setBusy(false);
                        if (fErr != null && fBody == null) {
                            statusView.setTextColor(C_ORANGE);
                            if (hasLocal) {
                                statusView.setText("Tidak ada koneksi internet \u2014 tetap menampilkan katalog tersimpan di bawah. Saat online, harga & produk baru muncul otomatis.");
                            } else {
                                statusView.setText("Gagal mengambil katalog (" + fErr + "). Cek koneksi internet lalu tap Perbarui.");
                            }
                            return;
                        }
                        try {
                            parseCatalog(fBody);
                            saveCache(fBody);
                            hasLocal = true;
                            statusView.setTextColor(C_DIM);
                            updatedView.setText("Sumber: " + fSource
                                    + (catalogUpdated.length() > 0 ? "  |  Data: " + catalogUpdated : ""));
                            renderChips();
                            renderLimit = PAGE;
                            renderList();
                            statusView.setText("Katalog diperbarui \u2014 total " + allProducts.size() + " produk aktif. Harga sudah termasuk markup & promo admin.");
                        } catch (Throwable t) {
                            String det = (t.getMessage() == null) ? t.getClass().getSimpleName() : t.getMessage();
                            statusView.setTextColor(C_ORANGE);
                            statusView.setText("Format katalog dari server tidak valid. Detail: " + det);
                        }
                    }
                });
            }
        }, "tokopulsa-catalog").start();
    }

    private static String httpGet(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(12000);
        c.setRequestProperty("Cache-Control", "no-cache");
        c.setRequestProperty("Accept", "*/*");
        // 🟩 UA ramban (Chrome Android) — dulu "TokoPulsa-App" bisa di-403
        //    oleh Cloudflare bot-fight di toko.pulsax.my.id.
        c.setRequestProperty("User-Agent",
                "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) "
                        + "Chrome/120.0.0.0 Mobile Safari/537.36 TokoPulsaAPK/1.0");
        int code = c.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code);
        BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
        StringBuilder b = new StringBuilder();
        try {
            String line;
            while ((line = r.readLine()) != null) b.append(line).append('\n');
        } finally {
            try { r.close(); } catch (Throwable ignore) { }
        }
        return b.toString();
    }

    // ============================================================
    // 🟩 AUTO-UPDATE (2027-01-01 — permintaan pemilik):
    //    "setiap ada updatean otomatis download di aplikasi".
    //    1) Saat aplikasi aktif, cek version.json di Release "latest"
    //       (fallback endpoint worker). Cek maksimal tiap 30 menit.
    //    2) version_code baru > versi terpasang & belum pernah diunduh
    //       → APK baru diunduh OTOMATIS (DownloadManager + notifikasi).
    //    3) Unduhan selesai → layar install dibuka sendiri (Android 8+
    //       butuh izin "Install aplikasi tidak dikenal" — sekali saja).
    // ============================================================
    private int ownVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionCode;
        } catch (Throwable t) {
            return 0;
        }
    }

    private void registerUpdateReceiver() {
        try {
            if (updateReceiver != null) return;
            updateReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context ctx, Intent intent) {
                    try {
                        if (intent == null) return;
                        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                        SharedPreferences p = getSharedPreferences("tokopulsa", MODE_PRIVATE);
                        long saved = p.getLong("upd_dl_id", -1);
                        if (id > 0 && saved == id) openDownloadedApk(id);
                    } catch (Throwable ignore) { }
                }
            };
            registerReceiver(updateReceiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE));
        } catch (Throwable ignore) { }
    }

    private void checkAppUpdate() {
        // pembatas: maksimal sekali per 30 menit (hemat kuota & baterai)
        try {
            SharedPreferences p = getSharedPreferences("tokopulsa", MODE_PRIVATE);
            long last = p.getLong("upd_last_check", 0L);
            if (System.currentTimeMillis() - last < UPDATE_CHECK_INTERVAL_MS) return;
            p.edit().putLong("upd_last_check", System.currentTimeMillis()).apply();
        } catch (Throwable ignore) { }
        new Thread(new Runnable() {
            @Override
            public void run() {
                int own = ownVersionCode();
                if (own <= 0) return;
                // Sumber versi (dicoba berurutan): GitHub Release → worker utama → cadangan
                String[][] srcs = new String[][]{
                    {APK_VERSION_URL, "github-release"},
                    {STORE_HOME + "api/toko/app-version?t=", "worker"},
                    {STORE_FALLBACKS[0] + "api/toko/app-version?t=", "worker-cadangan-1"},
                    {STORE_FALLBACKS[1] + "api/toko/app-version?t=", "worker-cadangan-2"},
                };
                JSONObject found = null;
                for (int i = 0; i < srcs.length && found == null; i++) {
                    try {
                        String raw = httpGet(srcs[i][0] + System.currentTimeMillis());
                        JSONObject o = new JSONObject(raw);
                        JSONObject c = o.optJSONObject("latest");
                        if (c == null) c = o;
                        int code = c.optInt("version_code", c.optInt("versionCode", 0));
                        if (code <= 0) throw new Exception("version_code tidak ada");
                        if (!c.has("apk_url") || c.optString("apk_url", "").length() == 0) c.put("apk_url", apkUrl);
                        if (!c.has("version_name")) c.put("version_name", "1.0." + code);
                        found = c;
                    } catch (Throwable ignore) { /* coba sumber berikutnya */ }
                }
                if (found == null) return;
                final int latest = found.optInt("version_code", 0);
                final String vName = found.optString("version_name", "1.0." + latest);
                final String dlUrl = found.optString("apk_url", apkUrl);
                if (latest <= own) return; // aplikasi sudah versi terbaru
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        // 🟩 tampilkan DIALOG pembaruan (bukan unduh senyap)
                        showUpdateDialog(latest, vName, dlUrl);
                    }
                });
            }
        }, "tokopulsa-update").start();
    }

    // 🟩 DIALOG PEMBARUAN — muncul SETIAP aplikasi dibuka saat ada versi baru
    //   (REQ-OWNER: "pas dibuka aplikasi ada pemberitahuan update").
    private void showUpdateDialog(final int latest, final String vName, final String dlUrl) {
        try {
            String ownName;
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                ownName = String.valueOf(pi.versionName);
            } catch (Throwable t) {
                ownName = "1.0." + ownVersionCode();
            }
            SharedPreferences p = getSharedPreferences("tokopulsa", MODE_PRIVATE);
            final boolean sudahDiunduh = p.getInt("upd_last_dl", 0) >= latest;
            String pesan = "Versi baru " + vName + " tersedia."
                    + "\n\nVersi terpasang: " + ownName
                    + "\nVersi baru   : " + vName
                    + (sudahDiunduh
                        ? "\n\n\u2705 File pembaruan sudah terunduh di folder Download \u2014 tinggal dipasang."
                        : "\n\n\u2B07\uFE0F APK baru otomatis diunduh di latar belakang (ada notifikasi progres), lalu layar pemasangan terbuka sendiri.");
            AlertDialog.Builder b = new AlertDialog.Builder(this);
            b.setTitle("\uD83C\uDD95 Pembaruan TokoPulsa");
            b.setMessage(pesan);
            b.setCancelable(true);
            b.setPositiveButton(sudahDiunduh ? "\uD83D\uDCE5 Pasang Sekarang" : "\uD83D\uDD04 Update Sekarang",
                    new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dlg, int which) {
                            if (sudahDiunduh) {
                                long id = getSharedPreferences("tokopulsa", MODE_PRIVATE).getLong("upd_dl_id", -1);
                                if (id > 0) openDownloadedApk(id);
                                else startUpdateDownload(latest, vName, dlUrl);
                            } else {
                                startUpdateDownload(latest, vName, dlUrl);
                            }
                        }
                    });
            b.setNegativeButton("Nanti", null);
            b.show();
        } catch (Throwable t) {
            // dialog gagal tampil → fallback: toast + unduh langsung
            startUpdateDownload(latest, vName, dlUrl);
        }
    }

    private void startUpdateDownload(int code, String vName, String url) {
        try {
            SharedPreferences p = getSharedPreferences("tokopulsa", MODE_PRIVATE);
            // 🟩 versi ini sudah pernah diunduh? → buka filenya langsung
            //   (anti unduh dobel); kalau filenya hilang → unduh ulang di bawah.
            if (p.getInt("upd_last_dl", 0) >= code) {
                long id0 = p.getLong("upd_dl_id", -1);
                if (id0 > 0) {
                    try {
                        DownloadManager dm0 = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                        if (dm0 != null && dm0.getUriForDownloadedFile(id0) != null) {
                            openDownloadedApk(id0);
                            return;
                        }
                    } catch (Throwable ignore) { }
                }
            }
            p.edit().putInt("upd_last_dl", code).apply();
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle("TokoPulsa " + vName);
            req.setDescription("Pembaruan aplikasi — diunduh otomatis");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setMimeType("application/vnd.android.package-archive");
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "TokoPulsa-update-" + code + ".apk");
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm == null) return;
            long id = dm.enqueue(req);
            p.edit().putLong("upd_dl_id", id).apply();
            Toast.makeText(this, "Mengunduh pembaruan TokoPulsa " + vName + "\u2026", Toast.LENGTH_LONG).show();
        } catch (Throwable t) {
            Toast.makeText(this, "Gagal memulai unduh pembaruan: " + t.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private void openDownloadedApk(long id) {
        try {
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm == null) return;
            Uri uri = dm.getUriForDownloadedFile(id);
            if (uri == null) return;
            // Android 8+: izin "Install aplikasi tidak dikenal" wajib sekali diaktifkan
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                Toast.makeText(this, "Izinkan \u201cInstall aplikasi tidak dikenal\u201d untuk TokoPulsa, lalu buka file dari folder Download.", Toast.LENGTH_LONG).show();
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName())));
                } catch (Throwable ignore) { }
                return;
            }
            Intent it = new Intent(Intent.ACTION_VIEW);
            it.setDataAndType(uri, "application/vnd.android.package-archive");
            it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try {
                startActivity(it);
                Toast.makeText(this, "Pembaruan siap dipasang \u2014 ikuti langkah install.", Toast.LENGTH_LONG).show();
            } catch (Throwable t2) {
                Toast.makeText(this, "Pembaruan sudah terunduh di folder Download.", Toast.LENGTH_LONG).show();
            }
        } catch (Throwable ignore) { }
    }

    // ---------- rendering ----------

    private void renderChips() {
        chipsRow.removeAllViews();
        addChip("Semua" + (allProducts.size() > 0 ? " (" + allProducts.size() + ")" : ""), "");
        for (String[] c : categories) {
            String code = c[0];
            if (countOf(code) == 0) continue;
            addChip(c[1] + " (" + countOf(code) + ")", code);
        }
    }

    private int countOf(String code) {
        int n = 0;
        for (Product p : allProducts) if (p.category.equals(code)) n++;
        return n;
    }

    private void addChip(String label, final String code) {
        boolean active = selectedCategory.equals(code);
        TextView chip = new TextView(this);
        chip.setText(label);
        chip.setTextSize(12f);
        chip.setTypeface(active ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        chip.setTextColor(active ? Color.WHITE : C_DIM);
        chip.setPadding(dp(14), dp(7), dp(14), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(active ? C_ACCENT : C_PILL_BG);
        bg.setStroke(dp(1), active ? 0x669FC6FF : C_PANEL_STROKE);
        chip.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.rightMargin = dp(8);
        chip.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                selectedCategory = code;
                renderLimit = PAGE;
                renderChips();
                renderList();
            }
        });
        chipsRow.addView(chip, lp);
    }

    private List<Product> filtered() {
        List<Product> out = new ArrayList<Product>();
        for (Product p : allProducts) {
            if (selectedCategory.length() > 0 && !p.category.equals(selectedCategory)) continue;
            if (query.length() > 0) {
                String hay = (p.name + " " + p.operator + " " + p.code + " " + p.desc).toLowerCase();
                if (!hay.contains(query)) continue;
            }
            out.add(p);
        }
        return out;
    }

    private void renderList() {
        renderList(false);
    }

    private void renderList(boolean appendMore) {
        List<Product> list = filtered();
        if (!appendMore) {
            listContainer.removeAllViews();
            renderLimit = PAGE;
            if (list.isEmpty()) {
                TextView empty = new TextView(this);
                empty.setText(query.length() > 0
                        ? ("Tidak ada produk cocok untuk \u201C" + query + "\u201D.")
                        : "Belum ada produk di kategori ini.");
                empty.setTextColor(C_DIM);
                empty.setTextSize(14f);
                empty.setGravity(Gravity.CENTER);
                empty.setPadding(0, dp(24), 0, 0);
                listContainer.addView(empty, new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            }
        }
        int start = appendMore ? Math.max(0, renderLimit - PAGE) : 0;
        int end = Math.min(start + PAGE, list.size());
        if (!appendMore) end = Math.min(renderLimit, list.size());
        for (int i = start; i < end; i++) {
            try {
                listContainer.addView(buildRow(list.get(i)), new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            } catch (Throwable ignore) { /* kartu satu gagal → lanjut berikutnya */ }
        }
        if (end < list.size()) {
            TextView more = new TextView(this);
            more.setText("Tampilkan " + Math.min(PAGE, list.size() - end) + " lagi (" + (list.size() - end) + " tersisa)");
            more.setTextColor(C_CYAN);
            more.setTextSize(13f);
            more.setTypeface(Typeface.DEFAULT_BOLD);
            more.setGravity(Gravity.CENTER);
            more.setPadding(0, dp(10), 0, dp(10));
            more.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    renderLimit += PAGE;
                    renderList(true);
                }
            });
            listContainer.addView(more, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }
        int totalShown = end;
        if (query.length() > 0 || selectedCategory.length() > 0) {
            statusView.setTextColor(C_DIM);
            statusView.setText("Total: " + totalShown + " dari " + allProducts.size()
                    + " produk ditampilkan. Tombol Beli membuka halaman beli toko.");
        }
        footerInfo.setText("Beli: tap \u201CBeli\u201D \u2192 halaman beli toko terbuka di aplikasi \u2192 masukkan nomor tujuan \u2192 bayar pakai saldo / QRIS."
                + "\nInfo & promo: " + channel + "  |  Tap teks ini untuk buka toko.");
    }

    private View buildRow(final Product p) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(13), dp(11), dp(13), dp(11));
        GradientDrawable panel = new GradientDrawable();
        panel.setColor(C_PANEL);
        panel.setCornerRadius(dp(14));
        panel.setStroke(dp(1), C_PANEL_STROKE);
        row.setBackground(panel);
        row.setClickable(true);
        row.setFocusable(true);

        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);

        // pill operator
        TextView op = new TextView(this);
        String opTxt = p.operator.length() > 0 ? p.operator : p.category;
        op.setText(opTxt.length() > 18 ? opTxt.substring(0, 18) : opTxt);
        op.setTextColor(C_TEXT);
        op.setTextSize(11f);
        op.setTypeface(Typeface.DEFAULT_BOLD);
        op.setPadding(dp(9), dp(3), dp(9), dp(4));
        GradientDrawable opBg = new GradientDrawable();
        opBg.setCornerRadius(dp(10));
        opBg.setColor(0x331668E8);
        opBg.setStroke(dp(1), 0x553E7BFF);
        op.setBackground(opBg);
        head.addView(op, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView name = new TextView(this);
        name.setText(p.name);
        name.setTextColor(C_TEXT);
        name.setTextSize(14f);
        name.setTypeface(Typeface.DEFAULT_BOLD);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        nlp.leftMargin = dp(8);
        name.setLayoutParams(nlp);
        head.addView(name);
        row.addView(head, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        if (p.desc.length() > 0 && !p.desc.equals(p.name)) {
            TextView desc = new TextView(this);
            desc.setText(p.desc);
            desc.setTextColor(C_DIM);
            desc.setTextSize(11f);
            desc.setMaxLines(2);
            desc.setEllipsize(TextUtils.TruncateAt.END);
            desc.setPadding(0, dp(3), 0, 0);
            row.addView(desc, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        // baris harga: final cyan bold + dasar coret bila promo
        LinearLayout priceRow = new LinearLayout(this);
        priceRow.setOrientation(LinearLayout.HORIZONTAL);
        priceRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView price = new TextView(this);
        price.setText(rp(p.price));
        price.setTextColor(C_CYAN);
        price.setTextSize(16f);
        price.setTypeface(Typeface.DEFAULT_BOLD);
        priceRow.addView(price, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        if (p.promo > 0 && p.priceBase > p.price) {
            TextView base = new TextView(this);
            SpannableString ss = new SpannableString(rp(p.priceBase));
            ss.setSpan(new StrikethroughSpan(), 0, ss.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            base.setText(ss);
            base.setTextColor(C_DIM);
            base.setTextSize(12f);
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            blp.leftMargin = dp(8);
            base.setLayoutParams(blp);
            priceRow.addView(base);

            TextView tag = new TextView(this);
            tag.setText("Promo -" + rp(p.promo));
            tag.setTextColor(C_ORANGE);
            tag.setTextSize(11f);
            tag.setTypeface(Typeface.DEFAULT_BOLD);
            tag.setPadding(dp(8), dp(2), dp(8), dp(3));
            GradientDrawable tBg = new GradientDrawable();
            tBg.setCornerRadius(dp(9));
            tBg.setColor(0x33F5820B);
            tag.setBackground(tBg);
            LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tlp.leftMargin = dp(8);
            tag.setLayoutParams(tlp);
            priceRow.addView(tag);
        }
        priceRow.setPadding(0, dp(5), 0, 0);
        row.addView(priceRow, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // tombol BELI → buka halaman web toko DI DALAM aplikasi (bukan bot)
        TextView beli = new TextView(this);
        beli.setText("BELI \u2014 langsung di aplikasi (saldo / QRIS)");
        beli.setTextColor(Color.WHITE);
        beli.setTextSize(13f);
        beli.setTypeface(Typeface.DEFAULT_BOLD);
        beli.setGravity(Gravity.CENTER);
        beli.setPadding(dp(10), dp(10), dp(10), dp(10));
        GradientDrawable bBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{C_ACCENT, 0xFF2E86F5});
        bBg.setCornerRadius(dp(12));
        bBg.setStroke(dp(1), 0x669FC6FF);
        beli.setBackground(bBg);
        LinearLayout.LayoutParams blp2 = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        blp2.topMargin = dp(8);
        beli.setLayoutParams(blp2);
        beli.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openBuyInStore(p.code);
            }
        });
        row.addView(beli);

        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams wlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        wlp.bottomMargin = dp(8);
        wrap.setLayoutParams(wlp);
        wrap.addView(row);
        return wrap;
    }

    // ---------- 🟩 WEB-SHELL: toko web di dalam aplikasi ----------

    // Membangun layer WebView full-screen: layar utama = halaman TOKO WEB
    // (login, beli saldo/QRIS, top up, riwayat — persis seperti di web).
    private void buildWebLayer() {
        webLayer = new FrameLayout(this);
        webLayer.setBackgroundColor(C_BG);

        webView = new WebView(this);
        WebSettings ws = webView.getSettings();
        try {
            // Penanda APK: halaman web mengenali aplikasi lewat UA ini —
            // isStandalone() webkuota.js → true (mode app penuh, gerbang
            // Masuk/Daftar, bukan gerbang install PWA).
            ws.setUserAgentString(WebSettings.getDefaultUserAgent(this) + " TokoPulsaAPK/1.0");
        } catch (Throwable ignore) { }
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setMediaPlaybackRequiresUserGesture(false);
        // 🟦 rasa native: matikan bar "Simpan kata sandi?" khas WebView
        try { ws.setSavePassword(false); } catch (Throwable ignore) { }
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(webView, true);
        } catch (Throwable ignore) { }
        webView.setBackgroundColor(C_BG);
        // 🟩 rasa aplikasi sungguhan: tanpa efek glow di tepi & tanpa scrollbar
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        // 🟦 rasa native (REQ-OWNER 2027-01-01): tekan-lama di LINK tidak
        //    memunculkan menu browser ("Buka di browser / Salin link") —
        //    penanda paling khas WebView. Seleksi teks & tombol Salin tetap.
        webView.setOnLongClickListener(new View.OnLongClickListener() {
            @Override
            public boolean onLongClick(View v) {
                try {
                    WebView.HitTestResult r = webView.getHitTestResult();
                    int t = (r == null) ? WebView.HitTestResult.UNKNOWN_TYPE : r.getType();
                    return t == WebView.HitTestResult.SRC_ANCHOR_TYPE
                            || t == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE;
                } catch (Throwable ignore) {
                    return false;
                }
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) return false;
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    String host = Uri.parse(url).getHost();
                    if (host != null && (host.equals("toko.pulsax.my.id")
                            || host.equals("tokopulsa.riswanxproject.workers.dev")
                            || host.equals("tokopulsa.sanx.cloud"))) {
                        return false; // halaman toko → tetap di dalam aplikasi
                    }
                    openExternal(url); // t.me / wa.me / github.com → aplikasi luar
                    return true;
                }
                if (url.startsWith("mailto:") || url.startsWith("tel:") || url.startsWith("intent://")) {
                    openExternal(url);
                    return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                mainNavUrl = url;      // URL utama terakhir (utk bedakan error sub-resource)
                webLoadFailed = false;
                cancelChallengeWait();
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // 🟩 FIX-URL-2026-12-25: Cloudflare bisa menyajikan (a) halaman
                //    kosong "There is nothing here yet" ATAU (b) challenge
                //    "Just a moment..." — keduanya HTTP 200 sehingga TIDAK
                //    memicu onReceivedError/onReceivedHttpError. Deteksi via
                //    isi halaman → (a) pindah server cadangan / kotak error,
                //    (b) splash "Mengamankan koneksi..." + batas 12 detik.
                final String finishedUrl = url;
                if (finishedUrl != null && finishedUrl.startsWith("http")) {
                    try {
                        view.evaluateJavascript(
                            "(function(){try{var t=((document.title||'')+' '"
                                + "+(document.body?document.body.innerText:''));"
                                + "if(t.indexOf('Just a moment')>=0)return 'c';"
                                + "if(t.indexOf('There is nothing here yet')>=0"
                                + "||t.indexOf('error code: 1042')>=0)return 'e';"
                                + "return 'o';}catch(e){return 'o';}})()",
                            new android.webkit.ValueCallback<String>() {
                                @Override
                                public void onReceiveValue(String v) {
                                    if (v == null || mainNavUrl == null
                                            || !mainNavUrl.equals(finishedUrl)) return;
                                    if (v.contains("\"e\"") && !webLoadFailed) {
                                        webLoadFailed = true;
                                        handleWebFail("Server toko tidak tersedia (halaman kosong Cloudflare).");
                                    } else if (v.contains("\"c\"") && !webLoadFailed) {
                                        startChallengeWait(finishedUrl);
                                    } else if (v.contains("\"o\"") && !webLoadFailed) {
                                        cancelChallengeWait();
                                        if (webOverlay != null) webOverlay.setVisibility(View.GONE);
                                    }
                                }
                            });
                    } catch (Throwable ignore) { }
                }
                super.onPageFinished(view, url);
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                // hanya kegagalan HALAMAN UTAMA — gambar/API gagal tidak menutup toko
                if (failingUrl != null && mainNavUrl != null && failingUrl.length() > 0
                        && !failingUrl.equals(mainNavUrl) && !failingUrl.startsWith(mainNavUrl)) {
                    super.onReceivedError(view, errorCode, description, failingUrl);
                    return;
                }
                webLoadFailed = true;
                handleWebFail(description);
                super.onReceivedError(view, errorCode, description, failingUrl);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                try {
                    if (request != null && request.isForMainFrame()) {
                        // 🟩 hanya halaman navigasi yang BENAR-BENAR gagal —
                        //    hindari ganda-olah saat rantai cadangan berjalan
                        String u = String.valueOf(request.getUrl());
                        if (mainNavUrl != null && u != null
                                && (u.equals(mainNavUrl) || u.startsWith(mainNavUrl))) {
                            webLoadFailed = true;
                            handleWebFail("HTTP " + response.getStatusCode());
                        }
                    }
                } catch (Throwable ignore) { }
                super.onReceivedHttpError(view, request, response);
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String ua, String cd, String mime, long len) {
                // unduhan QRIS dari halaman web → DownloadManager (folder Download)
                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    String name = URLUtil.guessFileName(url, cd, mime);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                    if (mime != null && mime.length() > 0) req.setMimeType(mime);
                    DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, "Mengunduh " + name + " ...", Toast.LENGTH_SHORT).show();
                        return;
                    }
                } catch (Throwable ignore) { }
                openExternal(url);
            }
        });

        // ==== overlay: splash membuka toko / pesan gagal koneksi ====
        webOverlay = new LinearLayout(this);
        webOverlay.setOrientation(LinearLayout.VERTICAL);
        webOverlay.setGravity(Gravity.CENTER);
        webOverlay.setBackgroundColor(C_BG);
        webOverlay.setPadding(dp(24), dp(24), dp(24), dp(24));

        // 🟩 SPLASH BERLOGO (2026-12-25): seperti aplikasi sungguhan —
        //    logo + nama + subjudul + indikator + status, bukan teks polos.
        LinearLayout splashBox = new LinearLayout(this);
        splashBox.setOrientation(LinearLayout.VERTICAL);
        splashBox.setGravity(Gravity.CENTER);
        int splashLogoId = rid("store_logo");
        if (splashLogoId != 0) {
            ImageView slogo = new ImageView(this);
            slogo.setImageResource(splashLogoId);
            LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(dp(112), dp(112));
            slp.bottomMargin = dp(14);
            splashBox.addView(slogo, slp);
        }
        TextView sname = new TextView(this);
        SpannableString sn = new SpannableString("TokoPulsa");
        sn.setSpan(new ForegroundColorSpan(C_TEXT), 0, 4, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        sn.setSpan(new ForegroundColorSpan(C_CYAN), 4, 9, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        sname.setText(sn);
        sname.setTextSize(26f);
        sname.setTypeface(Typeface.DEFAULT_BOLD);
        sname.setGravity(Gravity.CENTER);
        splashBox.addView(sname);
        TextView stag = new TextView(this);
        stag.setText("Beli Pulsa · Kuota · PPOB · Game");
        stag.setTextColor(C_DIM);
        stag.setTextSize(12f);
        stag.setGravity(Gravity.CENTER);
        stag.setPadding(0, dp(4), 0, 0);
        splashBox.addView(stag);
        ProgressBar sbar = new ProgressBar(this);
        LinearLayout.LayoutParams sbp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(28));
        sbp.topMargin = dp(18);
        splashBox.addView(sbar, sbp);
        webOverlay.addView(splashBox);

        webSplash = new TextView(this);
        webSplash.setText("Membuka toko...");
        webSplash.setTextColor(C_DIM);
        webSplash.setTextSize(12f);
        webSplash.setGravity(Gravity.CENTER);
        webSplash.setPadding(0, dp(14), 0, 0);
        webOverlay.addView(webSplash);

        webErrBox = new LinearLayout(this);
        webErrBox.setOrientation(LinearLayout.VERTICAL);
        webErrBox.setGravity(Gravity.CENTER);
        TextView errTitle = new TextView(this);
        errTitle.setText("Tidak bisa menyambung ke server toko");
        errTitle.setTextColor(C_TEXT);
        errTitle.setTextSize(16f);
        errTitle.setTypeface(Typeface.DEFAULT_BOLD);
        errTitle.setGravity(Gravity.CENTER);
        webErrBox.addView(errTitle);
        webErrDesc = new TextView(this);
        webErrDesc.setText("Cek koneksi internet Anda lalu coba lagi.\nKatalog produk tetap bisa dilihat offline.");
        webErrDesc.setTextColor(C_DIM);
        webErrDesc.setTextSize(13f);
        webErrDesc.setGravity(Gravity.CENTER);
        webErrDesc.setPadding(0, dp(8), 0, dp(4));
        webErrBox.addView(webErrDesc);

        Button retry = new Button(this);
        retry.setText("Coba Lagi");
        retry.setTextColor(Color.WHITE);
        retry.setTextSize(14f);
        retry.setAllCaps(false);
        GradientDrawable rbg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{C_ACCENT, 0xFF2E86F5});
        rbg.setCornerRadius(dp(14));
        retry.setBackground(rbg);
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlp.topMargin = dp(16);
        retry.setLayoutParams(rlp);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                // 🟩 "Coba Lagi" selalu mulai dari server UTAMA (rantai
                //    cadangan dimulai ulang). Path + query terakhir tetap
                //    dipertahankan.
                String cur = currentStoreUrl;
                String rest = "";
                if (cur != null) {
                    String[] bases = new String[STORE_FALLBACKS.length + 1];
                    for (int i = 0; i < STORE_FALLBACKS.length; i++) bases[i] = STORE_FALLBACKS[i];
                    bases[STORE_FALLBACKS.length] = STORE_HOME;
                    for (String base : bases) {
                        if (cur.startsWith(base)) { rest = cur.substring(base.length()); break; }
                    }
                }
                loadStore(STORE_HOME + rest);
            }
        });
        webErrBox.addView(retry);

        Button katalog = new Button(this);
        katalog.setText("Lihat Katalog Offline");
        katalog.setTextColor(C_CYAN);
        katalog.setTextSize(14f);
        katalog.setAllCaps(false);
        GradientDrawable kbg = new GradientDrawable();
        kbg.setColor(C_PANEL);
        kbg.setCornerRadius(dp(14));
        kbg.setStroke(dp(1), 0x6635CFF5);
        katalog.setBackground(kbg);
        LinearLayout.LayoutParams klp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        klp.topMargin = dp(10);
        katalog.setLayoutParams(klp);
        katalog.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showCatalogLayer();
            }
        });
        webErrBox.addView(katalog);
        webErrBox.setVisibility(View.GONE);
        webOverlay.addView(webErrBox);

        webLayer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webLayer.addView(webOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // Muat URL toko web di WebView (dengan splash + rantai server cadangan)
    private void loadStore(String url) {
        try {
            currentStoreUrl = url;
            mainNavUrl = url;
            if (url.startsWith(STORE_HOME)) fallbackIdx = 0; // mulai rantai dari awal
            webLoadFailed = false;
            cancelChallengeWait();
            if (webSplash != null) {
                webSplash.setText("Membuka toko...");
                webSplash.setVisibility(View.VISIBLE);
            }
            if (webErrBox != null) webErrBox.setVisibility(View.GONE);
            if (webOverlay != null) webOverlay.setVisibility(View.VISIBLE);
            showWebLayer();
            webView.loadUrl(url);
        } catch (Throwable t) {
            webLoadFailed = true;
            handleWebFail(null);
        }
    }

    // 🟩 Halaman "Just a moment..." (challenge Cloudflare): sembunyikan di
    //    balik splash "Mengamankan koneksi..." — JS challenge berjalan di
    //    baliknya lalu otomatis lanjut ke toko. Bila lebih dari 12 detik
    //    belum lolos, anggap gagal → pindah ke server cadangan.
    private void startChallengeWait(final String expectedUrl) {
        cancelChallengeWait();
        if (webSplash != null) {
            webSplash.setText("Mengamankan koneksi aman...");
            webSplash.setVisibility(View.VISIBLE);
        }
        if (webErrBox != null) webErrBox.setVisibility(View.GONE);
        if (webOverlay != null) webOverlay.setVisibility(View.VISIBLE);
        challengeTimer = new Runnable() {
            @Override
            public void run() {
                if (mainNavUrl != null && mainNavUrl.equals(expectedUrl) && !webLoadFailed) {
                    webLoadFailed = true;
                    handleWebFail("Server utama lambat merespons (pemeriksaan keamanan).");
                }
            }
        };
        main.postDelayed(challengeTimer, 12000L);
    }

    private void cancelChallengeWait() {
        if (challengeTimer != null) {
            main.removeCallbacks(challengeTimer);
            challengeTimer = null;
        }
    }

    private void handleWebFail(String why) {
        // 🟩 rantai cadangan otomatis: utama → cadangan 1 → cadangan 2 →
        //    kotak error + katalog offline. Path/query terakhir dipertahankan.
        cancelChallengeWait();
        String baseNow = null;
        if (currentStoreUrl != null) {
            if (currentStoreUrl.startsWith(STORE_HOME)) baseNow = STORE_HOME;
            else {
                for (String fb : STORE_FALLBACKS) {
                    if (currentStoreUrl.startsWith(fb)) { baseNow = fb; break; }
                }
            }
        }
        String next = null;
        if (baseNow != null) {
            if (baseNow.equals(STORE_HOME)) {
                if (fallbackIdx < STORE_FALLBACKS.length) next = STORE_FALLBACKS[fallbackIdx];
            } else {
                for (int i = 0; i < STORE_FALLBACKS.length; i++) {
                    if (STORE_FALLBACKS[i].equals(baseNow)
                            && i + 1 < STORE_FALLBACKS.length) {
                        next = STORE_FALLBACKS[i + 1];
                        break;
                    }
                }
            }
        }
        if (next != null) {
            String rest = (currentStoreUrl != null && currentStoreUrl.length() > baseNow.length())
                    ? currentStoreUrl.substring(baseNow.length()) : "";
            if (baseNow.equals(STORE_HOME)) fallbackIdx++;
            loadStore(next + rest);
            return;
        }
        if (webSplash != null) webSplash.setVisibility(View.GONE);
        if (webErrDesc != null) {
            webErrDesc.setText((why != null && why.length() > 0 ? why + "\n" : "")
                    + "Cek koneksi internet Anda lalu coba lagi.\nKatalog produk tetap bisa dilihat offline.");
        }
        if (webErrBox != null) webErrBox.setVisibility(View.VISIBLE);
        if (webOverlay != null) webOverlay.setVisibility(View.VISIBLE);
    }

    private void showWebLayer() {
        if (webLayer == null) return;
        webLayer.setVisibility(View.VISIBLE);
        webLayerOn = true;
    }

    private void showCatalogLayer() {
        if (webLayer == null) return;
        webLayer.setVisibility(View.GONE);
        webLayerOn = false;
        try { webView.onPause(); } catch (Throwable ignore) { }
        Toast.makeText(this, "Mode katalog offline \u2014 toko penuh kembali saat online", Toast.LENGTH_SHORT).show();
    }

    // Buka URL di aplikasi luar (WhatsApp / Telegram / browser / unduhan)
    private void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Throwable t) {
            Toast.makeText(this, "Tidak ada aplikasi yang bisa membuka link ini.", Toast.LENGTH_SHORT).show();
        }
    }

    // 🟩 tombol BELI di katalog offline → halaman web toko DI DALAM aplikasi
    //    (tampilan pembelian persis seperti di web: bayar saldo / QRIS).
    private void openBuyInStore(String productCode) {
        loadStore(STORE_HOME + "?beli=" + Uri.encode(productCode == null ? "" : productCode));
    }
}
