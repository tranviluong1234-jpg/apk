package com.viluong.ai.business;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import com.getcapacitor.JSObject;
import java.lang.ref.WeakReference;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Manages a single hardened native Android WebView docked inside MainActivity's
 * content FrameLayout so websites open directly inside Tab Assistant's Mini Browser.
 *
 * Security guarantees:
 * - Only https:// and http:// URLs are loaded in WebView (blocks javascript:, file:, data:, content:).
 * - SSL errors are ALWAYS cancelled via handler.cancel() — never bypassed.
 * - File/content access and mixed content are strictly disabled.
 * - Official app URI schemes (shopee://, lazada://, tiktok://, sendo://, intent://, etc.)
 *   are intercepted and surfaced to React with an allowlisted package hint instead of crashing.
 */
public final class EmbeddedBrowserManager {
    private static final EmbeddedBrowserManager INSTANCE = new EmbeddedBrowserManager();

    private static final Set<String> ALLOWED_APP_PACKAGES = new HashSet<>(Arrays.asList(
        "com.shopee.vn",
        "com.lazada.android",
        "com.ss.android.ugc.trill",
        "com.zhiliaoapp.musically",
        "com.sendo",
        "vn.tiki.app.tikiandroid",
        "com.google.android.youtube",
        "com.chotot.vn",
        "com.zing.zalo"
    ));

    private static final String[] BLOCK_OR_CAPTCHA_MARKERS = new String[] {
        "/verify/captcha",
        "/captcha",
        "verify/traffic",
        "challenges.cloudflare.com",
        "x5secdata",
        "/punish",
        "sec.lazada",
        "robot-check",
        "/validate_captcha",
        "security-check"
    };

    private static final String[] LOGIN_WALL_MARKERS = new String[] {
        "shopee.vn/buyer/login",
        "member.lazada.vn/user/login",
        "tiktok.com/login"
    };

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WeakReference<Activity> activityRef = new WeakReference<>(null);
    private WebView webView;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private FrameLayout fullscreenContainer;
    private String currentUrl = "";
    private String currentTitle = "";
    private boolean isVisible = false;
    private int boundX = 0;
    private int boundY = 0;
    private int boundWidth = 0;
    private int boundHeight = 0;

    private EmbeddedBrowserManager() {
    }

    public static EmbeddedBrowserManager getInstance() {
        return INSTANCE;
    }

    private static String normalizeSafeWebUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 2048) return null;
        Uri parsed;
        try {
            parsed = Uri.parse(trimmed);
        } catch (Exception ignored) {
            return null;
        }
        String scheme = parsed.getScheme();
        if (scheme == null) return null;
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);
        if (!"https".equals(lowerScheme) && !"http".equals(lowerScheme)) {
            return null;
        }
        String host = parsed.getHost();
        if (host == null || host.trim().isEmpty()) {
            return null;
        }
        return trimmed;
    }

    private static String inferPackageHint(String url) {
        if (url == null) return "";
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.startsWith("shopee") || lower.contains("shopee.vn")) return "com.shopee.vn";
        if (lower.startsWith("lazada") || lower.contains("lazada.vn")) return "com.lazada.android";
        if (lower.startsWith("tiktok") || lower.startsWith("snssdk") || lower.contains("tiktok.com")) {
            return "com.ss.android.ugc.trill";
        }
        if (lower.startsWith("sendo") || lower.contains("sendo.vn")) return "com.sendo";
        if (lower.startsWith("tiki") || lower.contains("tiki.vn")) return "vn.tiki.app.tikiandroid";
        if (lower.startsWith("vnd.youtube") || lower.startsWith("youtube") || lower.contains("youtube.com") || lower.contains("youtu.be")) {
            return "com.google.android.youtube";
        }
        if (lower.contains("chotot.com")) return "com.chotot.vn";
        return "";
    }

    private static boolean containsAnyMarker(String url, String[] markers) {
        if (url == null || url.isEmpty()) return false;
        String lower = url.toLowerCase(Locale.ROOT);
        for (String marker : markers) {
            if (lower.contains(marker)) return true;
        }
        return false;
    }

    private void emitEvent(String eventType, String url, String title, int progress, int errorCode, String description, String packageHint) {
        JSObject payload = new JSObject();
        payload.put("event", eventType);
        payload.put("url", url != null ? url : currentUrl);
        payload.put("title", title != null ? title : currentTitle);
        payload.put("progress", progress);
        payload.put("canGoBack", webView != null && webView.canGoBack());
        payload.put("canGoForward", webView != null && webView.canGoForward());
        payload.put("visible", isVisible);
        if (errorCode != 0) {
            payload.put("errorCode", errorCode);
        }
        if (description != null && !description.isEmpty()) {
            payload.put("description", description);
        }
        String hint = (packageHint != null && !packageHint.isEmpty()) ? packageHint : inferPackageHint(url != null ? url : currentUrl);
        if (!hint.isEmpty()) {
            payload.put("packageHint", hint);
        }
        ViLuongBridgePlugin.emitEmbeddedBrowserEvent(payload);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    private WebView ensureWebView(Activity activity) {
        Activity prev = activityRef.get();
        if (webView != null && prev == activity && webView.getParent() != null) {
            return webView;
        }
        destroyInternal();
        activityRef = new WeakReference<>(activity);

        WebView wv = new WebView(activity);
        wv.setBackgroundColor(Color.WHITE);
        wv.setVerticalScrollBarEnabled(true);
        wv.setHorizontalScrollBarEnabled(false);
        wv.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setGeolocationEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
        // Standard mobile Chrome-compatible UA token without spoofing desktop/bot headers
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && defaultUa.contains("; wv)")) {
            settings.setUserAgentString(defaultUa.replace("; wv)", ")"));
        }

        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(wv, true);
            }
        } catch (Throwable ignored) {
        }

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                emitEvent("progress", view.getUrl(), view.getTitle(), newProgress, 0, null, null);
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null && !"about:blank".equalsIgnoreCase(title)) {
                    currentTitle = title;
                    emitEvent("title", view.getUrl(), title, view.getProgress(), 0, null, null);
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (view == null) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                if (customView != null) {
                    exitCustomViewInternal();
                }
                Activity act = activityRef.get();
                if (act == null || act.isFinishing() || act.isDestroyed()) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                ViewGroup contentRoot = act.findViewById(android.R.id.content);
                if (contentRoot == null) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                FrameLayout container = new FrameLayout(act);
                container.setBackgroundColor(Color.BLACK);
                container.setClickable(true);
                container.addView(
                    view,
                    new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
                fullscreenContainer = container;
                contentRoot.addView(
                    container,
                    new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
                if (webView != null) {
                    webView.setVisibility(View.GONE);
                }
                emitEvent("fullscreen_enter", currentUrl, currentTitle, 100, 0, null, null);
            }

            @Override
            public void onHideCustomView() {
                exitCustomViewInternal();
            }
        });

        wv.setWebViewClient(new WebViewClient() {
            private boolean handleUrlNavigation(String rawUrl) {
                if (rawUrl == null || rawUrl.trim().isEmpty()) return true;
                String lower = rawUrl.trim().toLowerCase(Locale.ROOT);
                if (lower.startsWith("https://") || lower.startsWith("http://")) {
                    if (containsAnyMarker(rawUrl, BLOCK_OR_CAPTCHA_MARKERS)) {
                        currentUrl = rawUrl;
                        emitEvent(
                            "blocked_or_captcha",
                            rawUrl,
                            currentTitle,
                            100,
                            0,
                            "Nền tảng yêu cầu xác minh CAPTCHA hoặc kiểm tra bảo mật.",
                            inferPackageHint(rawUrl)
                        );
                    }
                    return false;
                }
                if (lower.startsWith("javascript:") || lower.startsWith("file:") || lower.startsWith("data:") || lower.startsWith("content:")) {
                    return true;
                }
                // App deep link or intent:// — never crash with ERR_UNKNOWN_URL_SCHEME; offer user-controlled prompt
                String pkgHint = inferPackageHint(rawUrl);
                if (lower.startsWith("intent://")) {
                    try {
                        Intent parsed = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
                        String fallbackUrl = parsed.getStringExtra("browser_fallback_url");
                        String parsedPkg = parsed.getPackage();
                        if (parsedPkg != null && ALLOWED_APP_PACKAGES.contains(parsedPkg)) {
                            pkgHint = parsedPkg;
                        }
                        if (fallbackUrl != null && normalizeSafeWebUrl(fallbackUrl) != null) {
                            currentUrl = fallbackUrl;
                        }
                    } catch (Exception ignored) {
                    }
                }
                emitEvent(
                    "app_link",
                    currentUrl,
                    currentTitle,
                    100,
                    0,
                    "Trang này yêu cầu chuyển sang ứng dụng chính thức để xem tiếp.",
                    pkgHint
                );
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return true;
                return handleUrlNavigation(request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlNavigation(url);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && !"about:blank".equals(url)) {
                    currentUrl = url;
                    emitEvent("started", url, currentTitle, 10, 0, null, null);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (url == null || "about:blank".equals(url)) return;
                currentUrl = url;
                if (view.getTitle() != null && !view.getTitle().trim().isEmpty()) {
                    currentTitle = view.getTitle().trim();
                }
                if (containsAnyMarker(url, BLOCK_OR_CAPTCHA_MARKERS)) {
                    emitEvent(
                        "blocked_or_captcha",
                        url,
                        currentTitle,
                        100,
                        0,
                        "Trang đang yêu cầu xác minh bảo mật (CAPTCHA). Bạn có thể mở bằng ứng dụng chính thức hoặc trình duyệt ngoài.",
                        inferPackageHint(url)
                    );
                } else if (containsAnyMarker(url, LOGIN_WALL_MARKERS)) {
                    emitEvent(
                        "login_required",
                        url,
                        currentTitle,
                        100,
                        0,
                        "Nền tảng yêu cầu đăng nhập tài khoản để xem đầy đủ sản phẩm.",
                        inferPackageHint(url)
                    );
                }
                emitEvent("finished", url, currentTitle, 100, 0, null, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) return;
                int code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null ? error.getErrorCode() : -1;
                String desc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null && error.getDescription() != null
                    ? error.getDescription().toString()
                    : "Không thể tải trang web.";
                String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                setVisibilityInternal(false);
                emitEvent("error", failingUrl, currentTitle, 100, code, desc, inferPackageHint(failingUrl));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request == null || !request.isForMainFrame() || errorResponse == null) return;
                int status = errorResponse.getStatusCode();
                if (status == 403 || status == 429 || status == 503) {
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                    emitEvent(
                        "blocked_or_captcha",
                        failingUrl,
                        currentTitle,
                        100,
                        status,
                        "Website tạm giới hạn truy cập từ WebView (HTTP " + status + "). Hãy thử tải lại hoặc mở bằng ứng dụng chính thức.",
                        inferPackageHint(failingUrl)
                    );
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Strictly cancel unsafe SSL requests — never call handler.proceed()
                if (handler != null) {
                    handler.cancel();
                }
                String failingUrl = error != null && error.getUrl() != null ? error.getUrl() : currentUrl;
                setVisibilityInternal(false);
                emitEvent(
                    "ssl_error",
                    failingUrl,
                    currentTitle,
                    100,
                    error != null ? error.getPrimaryError() : -200,
                    "Chứng chỉ bảo mật HTTPS của trang web không hợp lệ. Đã tự động chặn để bảo vệ an toàn.",
                    inferPackageHint(failingUrl)
                );
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                if (handler != null) {
                    handler.cancel();
                }
            }
        });

        ViewGroup contentRoot = activity.findViewById(android.R.id.content);
        if (contentRoot != null) {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                Math.max(1, boundWidth),
                Math.max(1, boundHeight)
            );
            lp.leftMargin = Math.max(0, boundX);
            lp.topMargin = Math.max(0, boundY);
            wv.setLayoutParams(lp);
            wv.setVisibility(View.GONE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                wv.setElevation(12f);
            }
            contentRoot.addView(wv);
        }

        this.webView = wv;
        return wv;
    }

    private void applyBoundsInternal(int x, int y, int width, int height) {
        boundX = Math.max(0, x);
        boundY = Math.max(0, y);
        boundWidth = Math.max(0, width);
        boundHeight = Math.max(0, height);
        if (webView == null) return;
        ViewGroup.LayoutParams rawLp = webView.getLayoutParams();
        if (rawLp instanceof FrameLayout.LayoutParams) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) rawLp;
            lp.leftMargin = boundX;
            lp.topMargin = boundY;
            lp.width = Math.max(1, boundWidth);
            lp.height = Math.max(1, boundHeight);
            webView.setLayoutParams(lp);
            webView.requestLayout();
        }
        if (boundWidth < 40 || boundHeight < 40) {
            webView.setVisibility(View.GONE);
        } else if (isVisible) {
            webView.setVisibility(View.VISIBLE);
        }
    }

    private void exitCustomViewInternal() {
        try {
            if (fullscreenContainer != null) {
                ViewGroup parent = (ViewGroup) fullscreenContainer.getParent();
                if (parent != null) {
                    parent.removeView(fullscreenContainer);
                }
                fullscreenContainer.removeAllViews();
                fullscreenContainer = null;
            }
        } catch (Throwable ignored) {
            fullscreenContainer = null;
        }
        try {
            if (customViewCallback != null) {
                customViewCallback.onCustomViewHidden();
            }
        } catch (Throwable ignored) {
        }
        customViewCallback = null;
        customView = null;
        if (webView != null) {
            if (isVisible && boundWidth >= 40 && boundHeight >= 40) {
                webView.setVisibility(View.VISIBLE);
                webView.bringToFront();
            } else {
                webView.setVisibility(View.GONE);
            }
        }
        emitEvent("fullscreen_exit", currentUrl, currentTitle, 100, 0, null, null);
    }

    private void pauseMediaInWebViewInternal() {
        if (webView == null) return;
        try {
            webView.evaluateJavascript(
                "(function(){try{document.querySelectorAll('video,audio').forEach(function(m){try{m.pause();m.muted=true;}catch(e){}});}catch(e){}})();",
                null
            );
        } catch (Throwable ignored) {
        }
    }

    public boolean exitFullscreenIfActive() {
        if (customView == null && fullscreenContainer == null) {
            return false;
        }
        mainHandler.post(this::exitCustomViewInternal);
        return true;
    }

    public void pauseEmbeddedMedia() {
        mainHandler.post(this::pauseMediaInWebViewInternal);
    }

    private void setVisibilityInternal(boolean visible) {
        isVisible = visible;
        if (webView == null) return;
        if (visible && boundWidth >= 40 && boundHeight >= 40) {
            if (customView == null) {
                webView.setVisibility(View.VISIBLE);
                webView.bringToFront();
            }
        } else {
            exitCustomViewInternal();
            pauseMediaInWebViewInternal();
            webView.setVisibility(View.GONE);
        }
    }

    public boolean open(Activity activity, String rawUrl, int x, int y, int width, int height) {
        String safeUrl = normalizeSafeWebUrl(rawUrl);
        if (activity == null || activity.isFinishing() || safeUrl == null) {
            return false;
        }
        mainHandler.post(() -> {
            try {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                WebView wv = ensureWebView(activity);
                applyBoundsInternal(x, y, width, height);
                setVisibilityInternal(true);
                if (!safeUrl.equals(currentUrl)) {
                    currentUrl = safeUrl;
                    wv.loadUrl(safeUrl);
                } else {
                    emitEvent("shown", currentUrl, currentTitle, wv.getProgress(), 0, null, null);
                }
            } catch (Throwable t) {
                emitEvent("error", safeUrl, currentTitle, 100, -1, "Không thể mở trình duyệt nội bộ trên thiết bị này.", inferPackageHint(safeUrl));
            }
        });
        return true;
    }

    public void setBounds(int x, int y, int width, int height, boolean visible) {
        mainHandler.post(() -> {
            try {
                applyBoundsInternal(x, y, width, height);
                setVisibilityInternal(visible);
            } catch (Throwable ignored) {
            }
        });
    }

    public void setVisible(boolean visible) {
        mainHandler.post(() -> {
            try {
                setVisibilityInternal(visible);
            } catch (Throwable ignored) {
            }
        });
    }

    public boolean goBackSyncState() {
        if (customView != null || fullscreenContainer != null) {
            mainHandler.post(this::exitCustomViewInternal);
            return true;
        }
        WebView wv = this.webView;
        boolean can = wv != null && isVisible && wv.canGoBack();
        if (can) {
            mainHandler.post(() -> {
                try {
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                    }
                } catch (Throwable ignored) {
                }
            });
        }
        return can;
    }

    public void goForward() {
        mainHandler.post(() -> {
            try {
                if (webView != null && webView.canGoForward()) {
                    webView.goForward();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void reload() {
        mainHandler.post(() -> {
            try {
                if (webView != null) {
                    setVisibilityInternal(true);
                    if (currentUrl != null && !currentUrl.isEmpty() && "about:blank".equals(webView.getUrl())) {
                        webView.loadUrl(currentUrl);
                    } else {
                        webView.reload();
                    }
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void close() {
        mainHandler.post(() -> {
            try {
                exitCustomViewInternal();
                pauseMediaInWebViewInternal();
                setVisibilityInternal(false);
                if (webView != null) {
                    webView.stopLoading();
                    webView.loadUrl("about:blank");
                }
                currentUrl = "";
                currentTitle = "";
            } catch (Throwable ignored) {
            }
        });
    }

    public void onActivityPause() {
        mainHandler.post(() -> {
            try {
                exitCustomViewInternal();
                pauseMediaInWebViewInternal();
                if (webView != null) {
                    webView.onPause();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void onActivityResume() {
        mainHandler.post(() -> {
            try {
                if (webView != null) {
                    webView.onResume();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void destroy() {
        mainHandler.post(this::destroyInternal);
    }

    private void destroyInternal() {
        try {
            isVisible = false;
            exitCustomViewInternal();
            pauseMediaInWebViewInternal();
            currentUrl = "";
            currentTitle = "";
            if (webView != null) {
                webView.stopLoading();
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) {
                    parent.removeView(webView);
                }
                webView.destroy();
                webView = null;
            }
        } catch (Throwable ignored) {
            webView = null;
        }
    }

    public static boolean openOfficialAppOrWeb(Activity activity, String packageName, String fallbackWebUrl) {
        if (activity == null) return false;
        String safeUrl = normalizeSafeWebUrl(fallbackWebUrl);
        PackageManager pm = activity.getPackageManager();
        if (packageName != null && ALLOWED_APP_PACKAGES.contains(packageName)) {
            if (safeUrl != null) {
                try {
                    Intent targeted = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
                    targeted.setPackage(packageName);
                    targeted.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (targeted.resolveActivity(pm) != null) {
                        activity.startActivity(targeted);
                        return true;
                    }
                } catch (Exception ignored) {
                }
            }
            try {
                Intent launch = pm.getLaunchIntentForPackage(packageName);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(launch);
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        if (safeUrl != null) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(viewIntent);
                return true;
            } catch (Exception ignored) {
            }
        }
        return false;
    }
}
