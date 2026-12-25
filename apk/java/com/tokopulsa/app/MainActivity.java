package com.tokopulsa.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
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
import android.webkit.JavascriptInterface;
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
 * PEMBELIAN & TOP UP langsung DI DALAM APLIKASI — lewat halaman toko web
 *   (login/daftar No. HP, bayar SALDO / QRIS, riwayat) — TANPA bot Telegram.
 *   Halaman web mengenali aplikasi lewat User-Agent "TokoPulsaAPK" +
 *   deep-link ?beli=<kode> / ?topup=1 / ?tab=N.
 *
 * 🟩 APK-SHELL (2026-12-25, permintaan pemilik "ala aplikasi BUKAN ala web"):
 *   layar kini PENUH rasa aplikasi native:
 *   • BILAH ATAS aplikasi (navy): logo + TokoPulsa + tombol muat ulang.
 *   • BILAH BAWAH aplikasi 5 tab ikon: Beranda · Toko · Transaksi ·
 *     Top Up · Akun (ikon digambar native, bukan HTML).
 *   • Tab BERANDA = dashboard NATIVE (bukan HTML): kartu Top Up Saldo QRIS,
 *     menu layanan 6 tile (Pulsa/Kuota/PLN/Game/e-Wallet/Masa Aktif),
 *     pencarian + katalog produk native (bisa offline).
 *   • Tab lain = halaman toko web di WebView, tapi dalam MODE APLIKASI:
 *     header/tab-bawah/footer WEB disembunyikan (html[data-apk]) sehingga
 *     yang tampil hanya konten — navigasi tetap di bilah bawah native.
 *   • Halaman web mengirim event goTab → TokoPulsa.tab(n) supaya bilah
 *     bawah ikut berpindah saat pengguna berpindah tab di dalam web.
 *   Tombol "Beli" di katalog native membuka halaman beli web (?beli=<kode>).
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

    // Tema navy-biru (senada aplikasi APTunnel milik pemilik) — dipakai
    // bilah atas/splash; KONTEN aplikasi kini TERANG (senada halaman toko web)
    private static final int C_BG = 0xFF0A0F1E;
    private static final int C_PANEL = 0xE6121D32;
    private static final int C_PANEL_STROKE = 0x4D3E7BFF;
    private static final int C_TEXT = 0xFFF2F4F8;
    private static final int C_DIM = 0xFF93A6C9;
    private static final int C_ACCENT = 0xFF2E6BFF;
    private static final int C_CYAN = 0xFF35CFF5;
    private static final int C_ORANGE = 0xFFFFB74D;
    private static final int C_PILL_BG = 0xE60C1730;

    // 🟩 palet TERANG konten aplikasi (senada halaman toko web yang putih)
    private static final int C_HOME_BG = 0xFFF3F6FB;
    private static final int C_HOME_CARD = 0xFFFFFFFF;
    private static final int C_HOME_TEXT = 0xFF16233B;
    private static final int C_HOME_DIM = 0xFF5F7089;
    private static final int C_HOME_LINE = 0xFFE2E8F2;
    private static final int C_NAV_INACTIVE = 0xFF93A0B4;

    private final Handler main = new Handler(Looper.getMainLooper());

    private TextView statusView;
    private TextView updatedView;
    private ProgressBar progress;
    private ImageView reloadBtn;          // tombol muat ulang di bilah atas
    private EditText searchBox;
    private LinearLayout chipsRow;
    private LinearLayout listContainer;
    private TextView footerInfo;

    // ==== 🟩 APK-SHELL: bilah bawah 5 tab + beranda native ====
    private static final int TAB_BERANDA = 0;
    private static final int TAB_TOKO = 1;
    private static final int TAB_TRANSAKSI = 2;
    private static final int TAB_TOPUP = 3;
    private static final int TAB_AKUN = 4;
    private static final String[] TAB_LABELS = {
        "Beranda", "Toko", "Transaksi", "Top Up", "Akun"};
    private int activeTab = TAB_BERANDA;
    private LinearLayout homeLayer;
    private ScrollView scrollHome;          // guliran beranda native
    private LinearLayout bottomNav;
    private final View[] navItems = new View[5];
    private final ImageView[] navIcons = new ImageView[5];
    private final TextView[] navLabels = new TextView[5];
    private static final int[] NAV_ICON_KIND = {0, 1, 2, 3, 4};       // ikon tab
    private static final int[] TILE_ICON_KIND = {5, 6, 7, 8, 9, 10};  // ikon tile
    private static final String[][] TILE_DEFS = {
        {"pulsa", "Pulsa"}, {"kuota", "Kuota"}, {"pln", "PLN"},
        {"game", "Game"}, {"ewallet", "e-Wallet"}, {"masaaktif", "Masa Aktif"}};

    // ---- data ----
    private final List<Product> allProducts = new ArrayList<Product>();
    private final List<String[]> categories = new ArrayList<String[]>(); // {code, label, count}
    private String storeName = "TOKOPULSA";
    private String botUsername = "TokoPulsax_bot";
    private String channel = "@TokoPulsaa";
    private String apkUrl = "https://github.com/Ris-Project/tokopulsa/releases/latest/download/TokoPulsa.apk";
    private String catalogUpdated = "";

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
        try { // 🟩 seperti aplikasi sungguhan: bar status navy, bar navigasi putih
            getWindow().setStatusBarColor(C_BG);
            getWindow().setNavigationBarColor(Color.WHITE);
        } catch (Throwable ignore) { }

        FrameLayout rootF = new FrameLayout(this);
        rootF.setBackgroundColor(C_HOME_BG);

        LinearLayout appRoot = new LinearLayout(this);
        appRoot.setOrientation(LinearLayout.VERTICAL);
        appRoot.setBackgroundColor(C_BG);

        // ==== 🟩 BILAH ATAS aplikasi (navy): logo + TokoPulsa + muat ulang ====
        appRoot.addView(buildTopBar(), new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ==== 🟩 KONTEN: beranda NATIVE | toko web (WebView, mode aplikasi) ====
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(C_HOME_BG);
        buildHomeLayer();
        content.addView(homeLayer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        buildWebLayer();
        content.addView(webLayer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webLayer.setVisibility(View.GONE); // baru tampil saat tab Toko dkk. dibuka
        appRoot.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // ==== 🟩 BILAH BAWAH aplikasi: 5 tab ikon (Beranda..Akun) ====
        buildBottomNav(appRoot);

        rootF.addView(appRoot, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(rootF);

        // LANGSUNG TAMPIL tanpa internet: katalog bawaan/cache (fallback)
        showLocalCatalog();

        // OTOMATIS: cek katalog baru saat dibuka (dibatasi 15 detik antar coba)
        autoRefreshMaybe();

        // 🟩 rasa aplikasi sungguhan: dibuka LANGSUNG di BERANDA NATIVE (tanpa
        //    menunggu jaringan). Toko web dimuat saat tab Toko/Transaksi/
        //    Top Up/Akun pertama kali dibuka.
        updateNavTint();
    }

    // ==== 🟩 APK-SHELL: bilah atas aplikasi (navy) — logo + nama + muat ulang
    private LinearLayout buildTopBar() {
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(14), dp(9), dp(10), dp(9));
        bar.setBackgroundColor(C_BG);

        int lrid = rid("store_logo");
        if (lrid != 0) {
            ImageView logo = new ImageView(this);
            logo.setImageResource(lrid);
            bar.addView(logo, new LinearLayout.LayoutParams(dp(30), dp(30)));
        }

        TextView title = new TextView(this);
        SpannableString tt = new SpannableString("TokoPulsa");
        tt.setSpan(new ForegroundColorSpan(Color.WHITE), 0, 4, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        tt.setSpan(new ForegroundColorSpan(C_CYAN), 4, 9, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        title.setText(tt);
        title.setTextSize(19f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        tlp.leftMargin = dp(9);
        title.setLayoutParams(tlp);
        title.setShadowLayer(10f, 0f, 0f, C_ACCENT);
        bar.addView(title);

        reloadBtn = new ImageView(this);
        reloadBtn.setImageDrawable(drawIcon(11, C_TEXT));
        reloadBtn.setPadding(dp(5), dp(5), dp(5), dp(5));
        reloadBtn.setContentDescription("Muat ulang");
        reloadBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                // Beranda → segarkan katalog native; tab web → muat ulang halaman
                if (activeTab == TAB_BERANDA) {
                    fetchCatalog(true);
                } else {
                    try { webView.reload(); } catch (Throwable t) { fetchCatalog(true); }
                }
            }
        });
        bar.addView(reloadBtn, new LinearLayout.LayoutParams(dp(34), dp(34)));
        return bar;
    }

    // ==== 🟩 APK-SHELL: BERANDA NATIVE — dashboard ala aplikasi belanja
    //      (kartu saldo, menu layanan 6 tile, pencarian, katalog produk)
    private void buildHomeLayer() {
        homeLayer = new LinearLayout(this);
        homeLayer.setOrientation(LinearLayout.VERTICAL);
        homeLayer.setBackgroundColor(C_HOME_BG);

        // ==== pencarian (tetap terlihat di atas, seperti aplikasi belanja) ====
        searchBox = new EditText(this);
        searchBox.setHint("Cari produk / operator (mis. Telkomsel, Kuota, PLN)");
        searchBox.setHintTextColor(C_HOME_DIM);
        searchBox.setTextColor(C_HOME_TEXT);
        searchBox.setTextSize(13f);
        searchBox.setMaxLines(1);
        searchBox.setSingleLine(true);
        searchBox.setPadding(dp(12), dp(9), dp(12), dp(9));
        GradientDrawable sbBg = new GradientDrawable();
        sbBg.setColor(C_HOME_CARD);
        sbBg.setCornerRadius(dp(13));
        sbBg.setStroke(dp(1), C_HOME_LINE);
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
        sblp.leftMargin = dp(12);
        sblp.rightMargin = dp(12);
        sblp.topMargin = dp(10);
        homeLayer.addView(searchBox, sblp);

        // ==== chip kategori (horizontal) ====
        HorizontalScrollView chipsScroll = new HorizontalScrollView(this);
        chipsScroll.setHorizontalScrollBarEnabled(false);
        chipsScroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        chipsRow = new LinearLayout(this);
        chipsRow.setOrientation(LinearLayout.HORIZONTAL);
        chipsScroll.addView(chipsRow, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams cslp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cslp.leftMargin = dp(12);
        cslp.rightMargin = dp(12);
        cslp.topMargin = dp(8);
        homeLayer.addView(chipsScroll, cslp);

        // ==== spinner (hanya tampil saat benar-benar mengambil data) ====
        progress = new ProgressBar(this);
        progress.setVisibility(View.GONE);
        homeLayer.addView(progress, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(24)));

        // ==== isi beranda (dapat digulir) ====
        scrollHome = new ScrollView(this);
        scrollHome.setVerticalScrollBarEnabled(false);
        scrollHome.setOverScrollMode(View.OVER_SCROLL_NEVER);
        LinearLayout inner = new LinearLayout(this);
        inner.setOrientation(LinearLayout.VERTICAL);
        inner.setPadding(dp(12), 0, dp(12), dp(10));

        // bar status DI ATAS daftar (total + notif offline) — permintaan pemilik
        statusView = new TextView(this);
        statusView.setTextColor(C_HOME_DIM);
        statusView.setTextSize(11.5f);
        statusView.setGravity(Gravity.CENTER);
        LinearLayout statusPill = new LinearLayout(this);
        statusPill.setOrientation(LinearLayout.HORIZONTAL);
        statusPill.setGravity(Gravity.CENTER);
        GradientDrawable stBg = new GradientDrawable();
        stBg.setColor(C_HOME_CARD);
        stBg.setCornerRadius(dp(14));
        stBg.setStroke(dp(1), C_HOME_LINE);
        statusPill.setBackground(stBg);
        statusPill.setPadding(dp(12), dp(8), dp(12), dp(8));
        statusPill.addView(statusView, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams stlp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stlp.topMargin = dp(10);
        inner.addView(statusPill, stlp);

        // ==== kartu hero: Saldo & Top Up QRIS → tab Top Up ====
        LinearLayout hero = new LinearLayout(this);
        hero.setOrientation(LinearLayout.HORIZONTAL);
        hero.setGravity(Gravity.CENTER_VERTICAL);
        hero.setPadding(dp(16), dp(14), dp(14), dp(14));
        GradientDrawable heroBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0xFF1E4FE0, 0xFF2E6BFF});
        heroBg.setCornerRadius(dp(18));
        hero.setBackground(heroBg);
        hero.setClickable(true);
        LinearLayout heroCol = new LinearLayout(this);
        heroCol.setOrientation(LinearLayout.VERTICAL);
        TextView ht = new TextView(this);
        ht.setText("Saldo & Top Up QRIS");
        ht.setTextColor(Color.WHITE);
        ht.setTextSize(15.5f);
        ht.setTypeface(Typeface.DEFAULT_BOLD);
        heroCol.addView(ht);
        TextView hs = new TextView(this);
        hs.setText("Beli pulsa, kuota & PPOB pakai saldo \u2014 bayar cepat pakai QRIS");
        hs.setTextColor(0xB8FFFFFF);
        hs.setTextSize(11f);
        hs.setPadding(0, dp(3), dp(6), 0);
        heroCol.addView(hs);
        hero.addView(heroCol, new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView heroBtn = new TextView(this);
        heroBtn.setText("Isi Saldo");
        heroBtn.setTextColor(C_ACCENT);
        heroBtn.setTextSize(12.5f);
        heroBtn.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable hb = new GradientDrawable();
        hb.setColor(Color.WHITE);
        hb.setCornerRadius(dp(14));
        heroBtn.setBackground(hb);
        heroBtn.setPadding(dp(14), dp(8), dp(14), dp(9));
        hero.addView(heroBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        hero.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                selectTab(TAB_TOPUP);
            }
        });
        LinearLayout.LayoutParams hel = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hel.topMargin = dp(10);
        inner.addView(hero, hel);

        // ==== menu layanan: 6 tile kategori (ikon digambar native) ====
        TextView mlabel = new TextView(this);
        mlabel.setText("Menu Layanan");
        mlabel.setTextColor(C_HOME_TEXT);
        mlabel.setTextSize(13f);
        mlabel.setTypeface(Typeface.DEFAULT_BOLD);
        mlabel.setPadding(dp(2), dp(14), 0, 0);
        inner.addView(mlabel);

        LinearLayout row1 = new LinearLayout(this);
        row1.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout row2 = new LinearLayout(this);
        row2.setOrientation(LinearLayout.HORIZONTAL);
        for (int i = 0; i < TILE_DEFS.length; i++) {
            LinearLayout tile = new LinearLayout(this);
            tile.setOrientation(LinearLayout.VERTICAL);
            tile.setGravity(Gravity.CENTER);
            tile.setPadding(dp(4), dp(11), dp(4), dp(10));
            GradientDrawable tbg = new GradientDrawable();
            tbg.setColor(C_HOME_CARD);
            tbg.setCornerRadius(dp(16));
            tbg.setStroke(dp(1), C_HOME_LINE);
            tile.setBackground(tbg);
            tile.setClickable(true);

            ImageView tic = new ImageView(this);
            tic.setImageDrawable(drawIcon(TILE_ICON_KIND[i], C_ACCENT));
            tile.addView(tic, new LinearLayout.LayoutParams(dp(24), dp(24)));

            TextView tlab = new TextView(this);
            tlab.setText(TILE_DEFS[i][1]);
            tlab.setTextColor(C_HOME_TEXT);
            tlab.setTextSize(10.5f);
            tlab.setPadding(0, dp(5), 0, 0);
            tile.addView(tlab, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            final String code = TILE_DEFS[i][0];
            tile.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    // tile menu → saring katalog native per kategori
                    selectedCategory = code;
                    renderChips();
                    renderLimit = PAGE;
                    renderList();
                    try { scrollHome.smoothScrollBy(0, dp(150)); } catch (Throwable ignore) { }
                }
            });

            LinearLayout.LayoutParams tlp2 = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            if (i % 3 != 0) tlp2.leftMargin = dp(8);
            if (i < 3) row1.addView(tile, tlp2); else row2.addView(tile, tlp2);
        }
        LinearLayout.LayoutParams r1lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        r1lp.topMargin = dp(8);
        inner.addView(row1, r1lp);
        LinearLayout.LayoutParams r2lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        r2lp.topMargin = dp(8);
        inner.addView(row2, r2lp);

        // ==== bar info sumber/tanggal katalog ====
        updatedView = new TextView(this);
        updatedView.setTextColor(C_HOME_DIM);
        updatedView.setTextSize(10.5f);
        updatedView.setGravity(Gravity.CENTER_VERTICAL);
        updatedView.setPadding(dp(2), dp(12), 0, 0);
        inner.addView(updatedView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ==== daftar produk ====
        listContainer = new LinearLayout(this);
        listContainer.setOrientation(LinearLayout.VERTICAL);
        listContainer.setPadding(0, dp(6), 0, dp(6));
        inner.addView(listContainer, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ==== footer: cara beli + tautan ====
        footerInfo = new TextView(this);
        footerInfo.setTextSize(10.5f);
        footerInfo.setTextColor(C_HOME_DIM);
        footerInfo.setGravity(Gravity.CENTER);
        footerInfo.setPadding(dp(6), dp(6), dp(6), dp(2));
        footerInfo.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                selectTab(TAB_TOKO);
            }
        });
        inner.addView(footerInfo, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        scrollHome.addView(inner, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        homeLayer.addView(scrollHome, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
    }

    // ==== 🟩 APK-SHELL: bilah bawah aplikasi — 5 tab ikon + label
    private void buildBottomNav(LinearLayout appRoot) {
        View line = new View(this);
        line.setBackgroundColor(C_HOME_LINE);
        appRoot.addView(line, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        bottomNav = new LinearLayout(this);
        bottomNav.setOrientation(LinearLayout.HORIZONTAL);
        bottomNav.setBackgroundColor(Color.WHITE);
        bottomNav.setPadding(dp(2), dp(7), dp(2), dp(7));

        for (int i = 0; i < TAB_LABELS.length; i++) {
            LinearLayout it = new LinearLayout(this);
            it.setOrientation(LinearLayout.VERTICAL);
            it.setGravity(Gravity.CENTER);

            ImageView ic = new ImageView(this);
            navIcons[i] = ic;
            it.addView(ic, new LinearLayout.LayoutParams(dp(23), dp(23)));

            TextView lb = new TextView(this);
            lb.setText(TAB_LABELS[i]);
            lb.setTextSize(10f);
            lb.setPadding(0, dp(3), 0, 0);
            navLabels[i] = lb;
            it.addView(lb, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            final int idx = i;
            it.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    selectTab(idx);
                }
            });
            navItems[i] = it;
            bottomNav.addView(it, new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));
        }
        appRoot.addView(bottomNav, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    }

    // pewarnaan tab aktif/nonaktif (ikon + label digambar ulang)
    private void updateNavTint() {
        for (int i = 0; i < TAB_LABELS.length; i++) {
            boolean on = (i == activeTab);
            int col = on ? C_ACCENT : C_NAV_INACTIVE;
            navIcons[i].setImageDrawable(drawIcon(NAV_ICON_KIND[i], col));
            navLabels[i].setTextColor(col);
            navLabels[i].setTypeface(on ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        }
        if (reloadBtn != null) reloadBtn.setImageDrawable(drawIcon(11, C_TEXT));
    }

    // ==== 🟩 APK-SHELL: pindah tab bilah bawah ====
    private void selectTab(int tab) {
        selectTab(tab, storeUrlForTab(tab));
    }

    private void selectTab(int tab, String targetUrl) {
        activeTab = tab;
        updateNavTint();
        if (tab == TAB_BERANDA) {
            homeLayer.setVisibility(View.VISIBLE);
            webLayer.setVisibility(View.GONE);
            webLayerOn = false;
            if (webView != null) { try { webView.onPause(); } catch (Throwable ignore) { } }
            return;
        }
        homeLayer.setVisibility(View.GONE);
        webLayer.setVisibility(View.VISIBLE);
        webLayerOn = true;
        if (webView != null) { try { webView.onResume(); } catch (Throwable ignore) { } }
        // toko web: muat sekali per target — tab yang sama tidak dimuat ulang
        if (targetUrl != null && !targetUrl.equals(currentStoreUrl)) {
            loadStore(targetUrl);
        }
    }

    // URL halaman toko per tab (deep-link web yang sudah ada)
    private String storeUrlForTab(int tab) {
        if (tab == TAB_TRANSAKSI) return STORE_HOME + "?tab=1";
        if (tab == TAB_TOPUP) return STORE_HOME + "?topup=1";
        if (tab == TAB_AKUN) return STORE_HOME + "?tab=3";
        return STORE_HOME;
    }

    // URL halaman web → index tab bilah bawah (sinkron highlight)
    private int tabFromUrl(String url) {
        try {
            Uri u = Uri.parse(url);
            String host = u.getHost();
            if (host == null) return -1;
            boolean ours = host.equals("toko.pulsax.my.id")
                    || host.equals("tokopulsa.riswanxproject.workers.dev")
                    || host.equals("tokopulsa.sanx.cloud");
            if (!ours) return -1;
            String q = u.getQuery();
            if (q != null && q.length() > 0) {
                if (q.contains("beli=")) return TAB_TOKO;
                if (q.contains("topup=1")) return TAB_TOPUP;
                if (q.contains("tab=1")) return TAB_TRANSAKSI;
                if (q.contains("tab=3")) return TAB_AKUN;
                if (q.contains("tab=")) return TAB_TOKO;
            }
            return TAB_TOKO;
        } catch (Throwable t) {
            return -1;
        }
    }

    /** Ikon garis (outline) digambar NATIVE via Canvas — bilah bawah,
     *  menu layanan & tombol muat ulang. Tanpa file gambar tambahan. */
    private BitmapDrawable drawIcon(int kind, int color) {
        int s = dp(26);
        Bitmap bmp = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(color);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(dp(2));
        p.setStrokeCap(Paint.Cap.ROUND);
        p.setStrokeJoin(Paint.Join.ROUND);
        float u = s / 24f;
        Path pa = new Path();

        switch (kind) {
            case 0: // Beranda — rumah
                pa.moveTo(3.5f * u, 10.2f * u);
                pa.lineTo(12f * u, 3.6f * u);
                pa.lineTo(20.5f * u, 10.2f * u);
                pa.moveTo(5.6f * u, 9.4f * u);
                pa.lineTo(5.6f * u, 20.4f * u);
                pa.lineTo(18.4f * u, 20.4f * u);
                pa.lineTo(18.4f * u, 9.4f * u);
                pa.moveTo(9.6f * u, 20.4f * u);
                pa.lineTo(9.6f * u, 14.2f * u);
                pa.lineTo(14.4f * u, 14.2f * u);
                pa.lineTo(14.4f * u, 20.4f * u);
                c.drawPath(pa, p);
                break;
            case 1: // Toko — tas belanja
                pa.moveTo(5f * u, 8f * u);
                pa.lineTo(19f * u, 8f * u);
                pa.lineTo(20f * u, 20.2f * u);
                pa.lineTo(4f * u, 20.2f * u);
                pa.close();
                c.drawPath(pa, p);
                Path hd = new Path();
                hd.moveTo(8.8f * u, 10.8f * u);
                hd.lineTo(8.8f * u, 6.8f * u);
                hd.quadTo(8.8f * u, 3.8f * u, 12f * u, 3.8f * u);
                hd.quadTo(15.2f * u, 3.8f * u, 15.2f * u, 6.8f * u);
                hd.lineTo(15.2f * u, 10.8f * u);
                c.drawPath(hd, p);
                break;
            case 2: // Transaksi — nota
                pa.moveTo(6.6f * u, 3.6f * u);
                pa.lineTo(17.4f * u, 3.6f * u);
                pa.lineTo(17.4f * u, 20.4f * u);
                pa.lineTo(15.2f * u, 18.7f * u);
                pa.lineTo(12f * u, 20.4f * u);
                pa.lineTo(8.8f * u, 18.7f * u);
                pa.lineTo(6.6f * u, 20.4f * u);
                pa.close();
                c.drawPath(pa, p);
                Path tl = new Path();
                tl.moveTo(9.4f * u, 8.2f * u);
                tl.lineTo(14.6f * u, 8.2f * u);
                tl.moveTo(9.4f * u, 11.8f * u);
                tl.lineTo(14.6f * u, 11.8f * u);
                c.drawPath(tl, p);
                break;
            case 3: // Top Up — dompet
                pa.addRoundRect(new RectF(3.6f * u, 6f * u, 20.4f * u, 18.2f * u),
                        2.6f * u, 2.6f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path wf = new Path();
                wf.moveTo(3.6f * u, 9.6f * u);
                wf.lineTo(20.4f * u, 9.6f * u);
                c.drawPath(wf, p);
                Path wc = new Path();
                wc.addCircle(15.4f * u, 13.9f * u, 1.5f * u, Path.Direction.CW);
                c.drawPath(wc, p);
                break;
            case 4: // Akun — orang
                pa.addCircle(12f * u, 8f * u, 3.5f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path sh = new Path();
                sh.moveTo(4.8f * u, 20.4f * u);
                sh.quadTo(4.8f * u, 15f * u, 12f * u, 15f * u);
                sh.quadTo(19.2f * u, 15f * u, 19.2f * u, 20.4f * u);
                c.drawPath(sh, p);
                break;
            case 5: // Pulsa — HP
                pa.addRoundRect(new RectF(7f * u, 2.8f * u, 17f * u, 21.2f * u),
                        2.2f * u, 2.2f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path pd = new Path();
                pd.addCircle(12f * u, 18f * u, 1f * u, Path.Direction.CW);
                c.drawPath(pd, p);
                break;
            case 6: // Kuota — bola dunia
                pa.addCircle(12f * u, 12f * u, 8.4f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path gl = new Path();
                gl.moveTo(3.6f * u, 12f * u);
                gl.lineTo(20.4f * u, 12f * u);
                gl.addOval(new RectF(7.4f * u, 3.6f * u, 16.6f * u, 20.4f * u),
                        Path.Direction.CW);
                c.drawPath(gl, p);
                break;
            case 7: // PLN — petir
                pa.moveTo(13.2f * u, 2.6f * u);
                pa.lineTo(5.8f * u, 13.4f * u);
                pa.lineTo(11f * u, 13.4f * u);
                pa.lineTo(9.6f * u, 21.4f * u);
                pa.lineTo(18.2f * u, 10.6f * u);
                pa.lineTo(12.2f * u, 10.6f * u);
                pa.close();
                c.drawPath(pa, p);
                break;
            case 8: // Game — gamepad
                pa.addRoundRect(new RectF(3f * u, 8.2f * u, 21f * u, 17f * u),
                        4.4f * u, 4.4f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path g1 = new Path();
                g1.moveTo(7.6f * u, 10.8f * u);
                g1.lineTo(7.6f * u, 14.4f * u);
                g1.moveTo(5.8f * u, 12.6f * u);
                g1.lineTo(9.4f * u, 12.6f * u);
                c.drawPath(g1, p);
                Paint pf = new Paint(p);
                pf.setStyle(Paint.Style.FILL);
                c.drawCircle(14.6f * u, 12.6f * u, 1.1f * u, pf);
                c.drawCircle(17.2f * u, 14.4f * u, 1.1f * u, pf);
                break;
            case 9: // e-Wallet — kartu
                pa.addRoundRect(new RectF(3.6f * u, 5.6f * u, 20.4f * u, 18.4f * u),
                        2.4f * u, 2.4f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path el = new Path();
                el.moveTo(3.6f * u, 10f * u);
                el.lineTo(20.4f * u, 10f * u);
                el.moveTo(6.6f * u, 14.6f * u);
                el.lineTo(11f * u, 14.6f * u);
                c.drawPath(el, p);
                break;
            case 10: // Masa Aktif — jam
                pa.addCircle(12f * u, 12f * u, 8.4f * u, Path.Direction.CW);
                c.drawPath(pa, p);
                Path ch = new Path();
                ch.moveTo(12f * u, 7.4f * u);
                ch.lineTo(12f * u, 12f * u);
                ch.lineTo(15.8f * u, 14.2f * u);
                c.drawPath(ch, p);
                break;
            case 11: // muat ulang — panah putar
                RectF arc = new RectF(4.4f * u, 4.4f * u, 19.6f * u, 19.6f * u);
                c.drawArc(arc, 322f, 296f, false, p);
                float tipX = 12f * u;
                float tipY = 4.4f * u;
                Path a1 = new Path();
                a1.moveTo(tipX, tipY);
                a1.lineTo(tipX - 2.7f * u, tipY + 1.3f * u);
                a1.moveTo(tipX, tipY);
                a1.lineTo(tipX - 2.7f * u, tipY - 1.3f * u);
                c.drawPath(a1, p);
                break;
            default:
                pa.addCircle(12f * u, 12f * u, 8f * u, Path.Direction.CW);
                c.drawPath(pa, p);
        }
        return new BitmapDrawable(getResources(), bmp);
    }

    @Override
    protected void onResume() {
        super.onResume();
        autoRefreshMaybe();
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
    public void onBackPressed() {
        // 🟩 aplikasi sungguhan: di tab toko web → mundur satu halaman web dulu;
        //    sudah di halaman awal → balik ke BERANDA native;
        //    di Beranda → tekan 2x untuk keluar
        if (activeTab != TAB_BERANDA && webView != null) {
            try {
                if (webView.canGoBack()) { webView.goBack(); return; }
            } catch (Throwable ignore) { }
            selectTab(TAB_BERANDA);
            return;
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
                statusView.setTextColor(C_HOME_DIM);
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
        if (reloadBtn != null) {
            reloadBtn.setEnabled(!busy);
            reloadBtn.setAlpha(busy ? 0.45f : 1f);
        }
    }

    private void fetchCatalog(final boolean manual) {
        try {
            getSharedPreferences("tokopulsa", MODE_PRIVATE)
                    .edit().putLong("last_attempt", System.currentTimeMillis()).apply();
        } catch (Throwable ignore) { }
        setBusy(true);
        statusView.setTextColor(C_HOME_DIM);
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
                            statusView.setTextColor(C_HOME_DIM);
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
        chip.setTextColor(active ? Color.WHITE : C_HOME_DIM);
        chip.setPadding(dp(14), dp(7), dp(14), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(16));
        bg.setColor(active ? C_ACCENT : C_HOME_CARD);
        bg.setStroke(dp(1), active ? C_ACCENT : C_HOME_LINE);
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
                empty.setTextColor(C_HOME_DIM);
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
            more.setTextColor(C_ACCENT);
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
            statusView.setTextColor(C_HOME_DIM);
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
        panel.setColor(C_HOME_CARD);
        panel.setCornerRadius(dp(14));
        panel.setStroke(dp(1), C_HOME_LINE);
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
        op.setTextColor(C_ACCENT);
        op.setTextSize(11f);
        op.setTypeface(Typeface.DEFAULT_BOLD);
        op.setPadding(dp(9), dp(3), dp(9), dp(4));
        GradientDrawable opBg = new GradientDrawable();
        opBg.setCornerRadius(dp(10));
        opBg.setColor(0x142E6BFF);
        opBg.setStroke(dp(1), 0x332E6BFF);
        op.setBackground(opBg);
        head.addView(op, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView name = new TextView(this);
        name.setText(p.name);
        name.setTextColor(C_HOME_TEXT);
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
            desc.setTextColor(C_HOME_DIM);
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
        price.setTextColor(C_ACCENT);
        price.setTextSize(16f);
        price.setTypeface(Typeface.DEFAULT_BOLD);
        priceRow.addView(price, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        if (p.promo > 0 && p.priceBase > p.price) {
            TextView base = new TextView(this);
            SpannableString ss = new SpannableString(rp(p.priceBase));
            ss.setSpan(new StrikethroughSpan(), 0, ss.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            base.setText(ss);
            base.setTextColor(C_HOME_DIM);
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
            tBg.setColor(0x1AFFB74D);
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
        beli.setText("Beli Sekarang \u2014 saldo / QRIS");
        beli.setTextColor(Color.WHITE);
        beli.setTextSize(13f);
        beli.setTypeface(Typeface.DEFAULT_BOLD);
        beli.setGravity(Gravity.CENTER);
        beli.setPadding(dp(10), dp(10), dp(10), dp(10));
        GradientDrawable bBg = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{C_ACCENT, 0xFF4C9AFF});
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
                // 🟩 sinkron highlight bilah bawah dengan halaman yang dimuat
                //    (?beli=/?topup=1/?tab=N pada server toko kita)
                int t = tabFromUrl(url);
                if (t >= 0 && t != activeTab && activeTab != TAB_BERANDA) {
                    activeTab = t;
                    updateNavTint();
                }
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
        // 🟩 APK-SHELL: jembatan JS — halaman web melapor goTab(n) → bilah bawah
        //    native ikut berpindah (tab web: 0=beranda,1=transaksi,3=akun).
        try {
            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void tab(final int n) {
                    final int t = (n == 1) ? TAB_TRANSAKSI : (n == 3) ? TAB_AKUN : TAB_TOKO;
                    main.post(new Runnable() {
                        @Override
                        public void run() {
                            if (activeTab != TAB_BERANDA && activeTab != t) {
                                activeTab = t;
                                updateNavTint();
                            }
                        }
                    });
                }
            }, "TokoPulsa");
        } catch (Throwable ignore) { }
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
                new int[]{C_ACCENT, 0xFF4C9AFF});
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
                // 🟩 katalog offline = BERANDA native (dashboard aplikasi)
                selectTab(TAB_BERANDA);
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
        // 🟩 kini = kembali ke BERANDA native (dashboard aplikasi)
        selectTab(TAB_BERANDA);
        Toast.makeText(this, "Katalog native \u2014 toko penuh tersedia di tab Toko saat online", Toast.LENGTH_SHORT).show();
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

    // 🟩 tombol BELI di katalog native → halaman web toko DI DALAM aplikasi
    //    (tampilan pembelian persis seperti di web: bayar saldo / QRIS) —
    //    otomatis pindah ke tab TOKO.
    private void openBuyInStore(String productCode) {
        selectTab(TAB_TOKO, STORE_HOME + "?beli=" + Uri.encode(productCode == null ? "" : productCode));
    }
}
