package com.playyourmap.tanks;

import android.content.res.AssetManager;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Answers the page's requests. The start page comes from the website, so that the game always fits
 * the match server. Without the internet the copy inside the app takes its place, under the same
 * address, which also keeps the settings. Files under /assets carry a hash of their content in
 * their name, so a copy with the same name is the same file and saves the download.
 */
final class Page {
    static final String HOST = "go.playyourmap.com";
    static final String HOME = "https://" + HOST + "/";
    private static final String TAG = "Tanks";
    private static final int PATIENCE_MS = 5000;
    private static final Map<String, String> TYPES = Map.of(
            "js", "text/javascript", "css", "text/css", "json", "application/json", "svg", "image/svg+xml",
            "png", "image/png", "jpg", "image/jpeg", "webp", "image/webp", "mp3", "audio/mpeg", "ogg", "audio/ogg", "wasm", "application/wasm");

    private final AssetManager assets;

    Page(AssetManager assets) {
        this.assets = assets;
    }

    static boolean ours(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost());
    }

    /** The game and the map maker. Everything else opens in the browser. */
    static boolean inside(Uri url) {
        return ours(url) && ("/".equals(url.getPath()) || "/maker".equals(url.getPath()));
    }

    /** Runs on a thread of the web view, never on the main one. Null leaves the request to the web view. */
    WebResourceResponse answer(WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (!ours(url) || !"GET".equals(request.getMethod()) || path == null) return null;
        try {
            if (path.equals("/") || path.isEmpty()) return start();
        } catch (IOException e) {
            Log.e(TAG, "The app has no page inside", e);
            return null;
        }
        if (!path.startsWith("/assets/") || path.contains("..")) return null;
        String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
        if (type == null) return null;
        try {
            return respond(type, assets.open("page" + path));
        } catch (IOException e) {
            // The website is newer than the app and has another file here.
            return null;
        }
    }

    private WebResourceResponse start() throws IOException {
        String html;
        try {
            html = live();
            Log.i(TAG, "Page from the website");
        } catch (IOException e) {
            Log.i(TAG, "Page from the app, because the website does not answer: " + e);
            html = read(assets.open("page/index.html"));
        }
        String shell = "<head><script>" + read(assets.open("shell.js")) + "</script>";
        return respond("text/html", new ByteArrayInputStream(html.replaceFirst("<head>", java.util.regex.Matcher.quoteReplacement(shell)).getBytes(StandardCharsets.UTF_8)));
    }

    private static String live() throws IOException {
        HttpURLConnection line = (HttpURLConnection) new URL(HOME).openConnection();
        try {
            line.setConnectTimeout(PATIENCE_MS);
            line.setReadTimeout(PATIENCE_MS);
            line.setInstanceFollowRedirects(false);
            line.setUseCaches(false);
            if (line.getResponseCode() != 200) throw new IOException("Status " + line.getResponseCode());
            String html = read(line.getInputStream());
            if (!html.contains("<head>") || !html.contains("id=\"view\"")) throw new IOException("Not the game");
            return html;
        } finally {
            line.disconnect();
        }
    }

    private static WebResourceResponse respond(String type, InputStream data) {
        return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, 200, "OK", Map.of("Cache-Control", "no-store"), data);
    }

    private static String read(InputStream in) throws IOException {
        try (in; java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] part = new byte[8192];
            for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
            return out.toString("UTF-8");
        }
    }
}
