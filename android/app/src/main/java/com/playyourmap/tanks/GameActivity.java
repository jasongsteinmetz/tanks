package com.playyourmap.tanks;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The whole app: the game's page over the full screen. */
public final class GameActivity extends Activity {
    private static final String TAG = "Tanks";
    /** The first engine that understands everything in the built page. */
    private static final int OLDEST_ENGINE = 94;
    private static final long TWICE_MS = 2500;

    private FrameLayout frame;
    private WebView web;
    private Page page;
    private long backAt = -TWICE_MS;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        page = new Page(getAssets());
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.BLACK);
        frame.setOnApplyWindowInsetsListener((v, insets) -> {
            // The page ends where the keyboard begins, so that the name being typed can be seen.
            v.setPadding(0, 0, 0, keyboard(insets));
            return insets;
        });
        setContentView(frame);
        fill();
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        open();
        int engine = engine();
        Log.i(TAG, "Web engine " + engine);
        String address = address(getIntent());
        if (engine >= OLDEST_ENGINE) web.loadUrl(address);
        else ask(getString(R.string.old, engine), R.string.retry, () -> web.loadUrl(address));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Starting the app again from the home screen goes on with the game. Only a link leads elsewhere.
        if (web != null && intent.getData() != null) {
            // A fresh view, because a new code alone would not make the page load again.
            drop();
            open();
            web.loadUrl(address(intent));
        }
    }

    /** The address of the game, with the lobby code or the map of the link that opened the app. */
    private static String address(Intent intent) {
        Uri link = intent.getData();
        if (link == null || !Page.ours(link)) return Page.HOME;
        Uri.Builder out = Uri.parse(Page.HOME).buildUpon();
        return out.encodedQuery(link.getEncodedQuery()).encodedFragment(link.getEncodedFragment()).build().toString();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void open() {
        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setHapticFeedbackEnabled(false);
        // The system must not take the page's memory first while the game is on screen.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        // The device's large text setting would push the menus off a small screen.
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " TanksApp/" + BuildConfig.VERSION_NAME);
        web.addJavascriptInterface(new Bridge(), "TanksApp");
        web.setWebViewClient(new Client());
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.requestFocus();
    }

    private int engine() {
        Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(web.getSettings().getUserAgentString());
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }

    private void ask(String text, int yes, Runnable then) {
        new AlertDialog.Builder(this).setMessage(text).setCancelable(false)
                .setPositiveButton(yes, (d, w) -> then.run())
                .setNegativeButton(R.string.close, (d, w) -> finish())
                .show();
    }

    private void back() {
        if (web == null) {
            finish();
            return;
        }
        web.evaluateJavascript("!!window.tanksBack?.()", (done) -> {
            Log.i(TAG, "Back, used by the page: " + done);
            if ("true".equals(done) || web == null) return;
            // The map maker is a page of its own, one step away from the game.
            String at = web.getUrl();
            if (at != null && !"/".equals(Uri.parse(at).getPath()) && web.canGoBack()) {
                web.goBack();
                return;
            }
            long now = SystemClock.uptimeMillis();
            if (now - backAt < TWICE_MS) finish();
            else Toast.makeText(this, R.string.leave, Toast.LENGTH_SHORT).show();
            backAt = now;
        });
    }

    /** Only asked before Android 13. */
    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        back();
    }

    @SuppressWarnings("deprecation")
    private void fill() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars == null) return;
            bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsets.Type.systemBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @SuppressWarnings("deprecation")
    private static int keyboard(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) return insets.getInsets(WindowInsets.Type.ime()).bottom;
        // Before Android 11 the keyboard and the navigation bar share one number.
        int bottom = insets.getSystemWindowInsetBottom();
        return bottom > insets.getStableInsetBottom() ? bottom : 0;
    }

    @Override
    public void onWindowFocusChanged(boolean has) {
        super.onWindowFocusChanged(has);
        // The bars come back with dialogs and the keyboard.
        if (has) fill();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        drop();
        super.onDestroy();
    }

    private void drop() {
        if (web == null) return;
        frame.removeView(web);
        web.destroy();
        web = null;
    }

    /** What the page may ask of the device. */
    private final class Bridge {
        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText(getString(R.string.name), text)));
        }
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return page.answer(request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (Page.inside(url)) return false;
            // Everything that is not the game belongs in the browser.
            if ("https".equals(url.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) {
                    Log.w(TAG, "No browser for " + url);
                }
            }
            return true;
        }

        /** Without this the whole app would close when the page runs out of memory. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Log.e(TAG, "The page is gone, crashed: " + detail.didCrash());
            if (view != web) return true;
            drop();
            if (isFinishing()) return true;
            ask(getString(R.string.crashed), R.string.again, () -> {
                open();
                web.loadUrl(Page.HOME);
            });
            return true;
        }
    }
}
