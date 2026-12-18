package com.viluong.ai.business;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.SearchManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_LOCK_SCREEN_WAKE = "vl_lock_screen_wake";
    public static final String EXTRA_WAKE_WORD_DETECTED = "vl_wake_word_detected";
    public static final String EXTRA_WAKE_REMAINDER = "vl_wake_remainder";
    public static final String EXTRA_ASSISTANT_TRIGGER = "vl_assistant_trigger";
    public static final String EXTRA_SKIP_AUTO_LISTEN = "vl_skip_auto_listen";
    public static final String EXTRA_PENDING_VOICE_COMMAND = "vl_pending_voice_command";
    public static final String EXTRA_WAKE_SESSION_ID = "vl_wake_session_id";
    public static final String EXTRA_OPEN_TAB = "vl_open_tab";
    public static final String EXTRA_REQUEST_MIC_PERMISSION = "vl_request_mic_permission";

    public void setLockScreenOverlayActive(boolean active) {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    setShowWhenLocked(active);
                    setTurnScreenOn(active);
                } else {
                    if (active) {
                        getWindow().addFlags(
                            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        );
                    } else {
                        getWindow().clearFlags(
                            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        );
                    }
                }
            } catch (Exception ignored) {
            }
        });
    }

    private static final String PREFS_SYSTEM_BARS = "viluong_system_bars";
    private static final String KEY_STATUS_BAR_COLOR = "status_bar_color";
    private static final String KEY_NAV_BAR_COLOR = "nav_bar_color";
    private static final String KEY_DARK_ICONS = "dark_icons";
    private static final String DEFAULT_STATUS_BAR_HEX = "#EDE9FE";
    private static final String DEFAULT_NAV_BAR_HEX = "#F0F9FF";

    private int parseSafeColor(String hex, String fallbackHex) {
        try {
            if (hex != null && !hex.trim().isEmpty()) {
                return Color.parseColor(hex.trim());
            }
        } catch (Exception ignored) {
        }
        return Color.parseColor(fallbackHex);
    }

    public void applySystemBarAppearance(
        String statusBarHex,
        String navBarHex,
        boolean darkIcons,
        boolean persist
    ) {
        if (persist) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_SYSTEM_BARS, MODE_PRIVATE);
                prefs.edit()
                    .putString(KEY_STATUS_BAR_COLOR, statusBarHex != null ? statusBarHex : DEFAULT_STATUS_BAR_HEX)
                    .putString(KEY_NAV_BAR_COLOR, navBarHex != null ? navBarHex : DEFAULT_NAV_BAR_HEX)
                    .putBoolean(KEY_DARK_ICONS, darkIcons)
                    .apply();
            } catch (Exception ignored) {
            }
        }

        final int statusColor = parseSafeColor(statusBarHex, DEFAULT_STATUS_BAR_HEX);
        final int navColor = parseSafeColor(navBarHex, DEFAULT_NAV_BAR_HEX);

        runOnUiThread(() -> {
            try {
                Window window = getWindow();
                if (window == null) return;
                WindowCompat.setDecorFitsSystemWindows(window, false);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
                    window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
                    window.setStatusBarColor(statusColor);
                    window.setNavigationBarColor(navColor);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.setStatusBarContrastEnforced(false);
                    window.setNavigationBarContrastEnforced(false);
                }

                View decorView = window.getDecorView();
                GradientDrawable bgDrawable = new GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    new int[] { statusColor, navColor }
                );
                decorView.setBackground(bgDrawable);

                WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(darkIcons);
                    controller.setAppearanceLightNavigationBars(darkIcons);
                }

                View contentView = findViewById(android.R.id.content);
                if (contentView != null) {
                    // Keep contentView transparent so decorView gradient paints cleanly behind system bar insets
                    contentView.setBackgroundColor(Color.TRANSPARENT);
                }
            } catch (Exception ignored) {
            }
        });
    }

    private void reapplySavedSystemBarAppearance() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_SYSTEM_BARS, MODE_PRIVATE);
            String statusHex = prefs.getString(KEY_STATUS_BAR_COLOR, DEFAULT_STATUS_BAR_HEX);
            String navHex = prefs.getString(KEY_NAV_BAR_COLOR, DEFAULT_NAV_BAR_HEX);
            boolean darkIcons = prefs.getBoolean(KEY_DARK_ICONS, true);
            applySystemBarAppearance(statusHex, navHex, darkIcons, false);
        } catch (Exception ignored) {
        }
    }

    private int lastImeBottomPx = -1;
    private static volatile int lastStatusBarTopPx = 0;
    private static volatile int lastCutoutTopPx = 0;
    private static volatile float lastDisplayDensity = 3.0f;

    public static int getLastStatusBarTopPx() {
        return lastStatusBarTopPx;
    }

    public static int getLastCutoutTopPx() {
        return lastCutoutTopPx;
    }

    public static float getLastDisplayDensity() {
        return lastDisplayDensity > 0f ? lastDisplayDensity : 3.0f;
    }

    private void syncCssSafeTopVar(int topPx, float density) {
        try {
            if (getBridge() != null && getBridge().getWebView() != null && density > 0f) {
                int cssPx = Math.round(topPx / density);
                String js = "try{document.documentElement.style.setProperty('--vl-safe-top','" + cssPx + "px');}catch(e){}";
                getBridge().getWebView().post(() -> {
                    try {
                        getBridge().getWebView().evaluateJavascript(js, null);
                    } catch (Exception ignored) {
                    }
                });
            }
        } catch (Exception ignored) {
        }
    }

    private void configureRealSystemBars() {
        try {
            Window window = getWindow();
            if (window == null) return;
            WindowCompat.setDecorFitsSystemWindows(window, false);
            reapplySavedSystemBarAppearance();
            View contentView = findViewById(android.R.id.content);
            if (contentView != null) {
                contentView.setBackgroundColor(Color.TRANSPARENT);
                ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                    Insets sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.statusBars());
                    Insets cutout = windowInsets.getInsets(WindowInsetsCompat.Type.displayCutout());
                    Insets sysInsets = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    Insets imeInsets = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                    float density = getResources().getDisplayMetrics().density;
                    if (density > 0f) {
                        lastDisplayDensity = density;
                    }
                    lastStatusBarTopPx = Math.max(sysBars.top, sysInsets.top);
                    lastCutoutTopPx = Math.max(cutout.top, sysBars.top);
                    syncCssSafeTopVar(Math.max(lastStatusBarTopPx, lastCutoutTopPx), getLastDisplayDensity());

                    int bottom = Math.max(sysInsets.bottom, imeInsets.bottom);
                    view.setPadding(sysInsets.left, sysInsets.top, sysInsets.right, bottom);
                    boolean imeVisible = imeInsets.bottom > Math.max(sysInsets.bottom + 48, 100);
                    if (imeInsets.bottom != lastImeBottomPx) {
                        lastImeBottomPx = imeInsets.bottom;
                        int heightDp = density > 0f ? Math.round(imeInsets.bottom / density) : imeInsets.bottom;
                        ViLuongBridgePlugin.emitNativeKeyboardChange(imeVisible, heightDp);
                    }
                    return WindowInsetsCompat.CONSUMED;
                });
                ViewCompat.requestApplyInsets(contentView);
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isKeyguardCurrentlyLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void handleWakeIntent(Intent intent) {
        try {
            String action = intent != null ? intent.getAction() : null;
            boolean isSystemAssistAction = Intent.ACTION_ASSIST.equals(action)
                || Intent.ACTION_VOICE_COMMAND.equals(action);
            boolean hasLockWakeExtra = intent != null && intent.getBooleanExtra(EXTRA_LOCK_SCREEN_WAKE, false);
            boolean isLocked = isKeyguardCurrentlyLocked();

            if (hasLockWakeExtra || isSystemAssistAction) {
                String triggerSource = intent.getStringExtra(EXTRA_ASSISTANT_TRIGGER);
                if (triggerSource == null || triggerSource.trim().isEmpty()) {
                    if (Intent.ACTION_ASSIST.equals(action)) {
                        triggerSource = "system_assist";
                    } else if (Intent.ACTION_VOICE_COMMAND.equals(action)) {
                        triggerSource = "voice_command";
                    } else {
                        triggerSource = "wake_word";
                    }
                }

                if (isLocked && !AiForegroundService.lockScreenAssistantEnabled) {
                    setLockScreenOverlayActive(false);
                    ViLuongBridgePlugin.emitLockScreenWakeEvent(true, false, "", triggerSource);
                    return;
                }

                String pendingVoiceCmd = intent.getStringExtra(EXTRA_PENDING_VOICE_COMMAND);
                long wakeSessionId = intent.getLongExtra(EXTRA_WAKE_SESSION_ID, 0L);
                boolean skipAutoListen = intent.getBooleanExtra(EXTRA_SKIP_AUTO_LISTEN, false)
                    || AudioCoordinator.getInstance(this).isBackgroundBubbleMicOwned();

                // Keep MainActivity safely behind OS keyguard; only FloatingBubbleService 3D orb renders over lock screen.
                setLockScreenOverlayActive(false);

                if (pendingVoiceCmd != null && !pendingVoiceCmd.trim().isEmpty()) {
                    ViLuongBridgePlugin.emitDeviceLockStateChanged(isLocked);
                    ViLuongBridgePlugin.emitNativeVoiceCommand(
                        wakeSessionId,
                        pendingVoiceCmd.trim(),
                        isLocked,
                        triggerSource
                    );
                    return;
                }

                boolean wakeDetected = !skipAutoListen && (
                    isSystemAssistAction
                        || intent.getBooleanExtra(EXTRA_WAKE_WORD_DETECTED, false)
                );
                String wakeRemainder = intent.getStringExtra(EXTRA_WAKE_REMAINDER);
                if (wakeRemainder == null || wakeRemainder.trim().isEmpty()) {
                    wakeRemainder = intent.getStringExtra(SearchManager.QUERY);
                }
                if (wakeRemainder == null || wakeRemainder.trim().isEmpty()) {
                    wakeRemainder = intent.getStringExtra(Intent.EXTRA_TEXT);
                }

                ViLuongBridgePlugin.emitLockScreenWakeEvent(isLocked, wakeDetected, wakeRemainder, triggerSource);
            } else {
                setLockScreenOverlayActive(false);
                ViLuongBridgePlugin.emitDeviceLockStateChanged(isLocked);
            }
            if (intent != null && intent.getBooleanExtra(EXTRA_REQUEST_MIC_PERMISSION, false)) {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    androidx.core.app.ActivityCompat.requestPermissions(
                        this,
                        new String[] { Manifest.permission.RECORD_AUDIO },
                        4109
                    );
                }
            }
            String triggerExtra = intent != null ? intent.getStringExtra(EXTRA_ASSISTANT_TRIGGER) : null;
            if ("quick_tile_enable".equals(triggerExtra)) {
                AiForegroundService.refreshAfterPermissionGrant(this);
            }
            String openTab = intent != null ? intent.getStringExtra(EXTRA_OPEN_TAB) : null;
            if (openTab != null && !openTab.trim().isEmpty()) {
                ViLuongBridgePlugin.emitNativeOpenTab(openTab.trim());
            }
        } catch (Exception ignored) {
        }
    }

    private void startForegroundServiceOnlyIfMicGranted() {
        try {
            AiForegroundService.loadConfig(this);
            if (!AiForegroundService.wakeWordMasterEnabled) {
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(this);
                QuickAssistantTileService.requestTileSync(this);
                return;
            }
            boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (!hasMic) {
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(this);
                QuickAssistantTileService.requestTileSync(this);
                return;
            }
            Intent serviceIntent = new Intent(this, AiForegroundService.class);
            serviceIntent.setAction(AiForegroundService.ACTION_PROMOTE_MIC_FGS);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(serviceIntent);
            } else {
                startService(serviceIntent);
            }
        } catch (Exception e) {
            AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(
                e.getMessage() != null ? e.getMessage() : "FGS_START_BLOCKED"
            );
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(this);
        }
    }

    private void registerOptionalPluginByName(String className) {
        try {
            Class<?> cls = Class.forName(className);
            registerPlugin(cls.asSubclass(Plugin.class));
        } catch (Throwable ignored) {
        }
    }

    private boolean ensureFirebaseInitializedSafely() {
        try {
            Class<?> firebaseAppCls = Class.forName("com.google.firebase.FirebaseApp");
            Object apps = firebaseAppCls.getMethod("getApps", android.content.Context.class).invoke(null, this);
            if (apps instanceof java.util.List && !((java.util.List<?>) apps).isEmpty()) {
                return true;
            }
            Object initialized = firebaseAppCls
                .getMethod("initializeApp", android.content.Context.class)
                .invoke(null, this);
            return initialized != null;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        try {
            registerPlugin(ViLuongBridgePlugin.class);
            registerOptionalPluginByName("io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin");
            boolean firebaseReady = ensureFirebaseInitializedSafely();
            android.util.Log.i(
                "ViLuongMainActivity",
                "FirebaseApp initialized: " + firebaseReady + " (package=" + getPackageName() + ")"
            );
        } catch (Exception e) {
            android.util.Log.w("ViLuongMainActivity", "Plugin init warning: " + e.getMessage());
        }
        try {
            AiForegroundService.loadConfig(this);
        } catch (Exception ignored) {
        }
        super.onCreate(savedInstanceState);
        try {
            configureRealSystemBars();
        } catch (Exception ignored) {
        }
        try {
            setLockScreenOverlayActive(false);
            handleWakeIntent(getIntent());
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        reapplySavedSystemBarAppearance();
        ViLuongBridgePlugin.setAppInForeground(true);
        boolean lockedNow = isKeyguardCurrentlyLocked();
        if (!lockedNow) {
            setLockScreenOverlayActive(false);
        }
        ViLuongBridgePlugin.emitDeviceLockStateChanged(lockedNow);
        ViLuongBridgePlugin.emitPermissionsMayHaveChanged();
        try {
            AudioCoordinator.getInstance(this).setAppInForeground(true);
        } catch (Exception ignored) {
        }
        try {
            NotificationReaderService.ensureRebindIfPermitted(this);
        } catch (Exception ignored) {
        }
        try {
            View root = getWindow() != null ? getWindow().getDecorView() : null;
            if (root != null) {
                root.postDelayed(this::startForegroundServiceOnlyIfMicGranted, 350L);
            } else {
                startForegroundServiceOnlyIfMicGranted();
            }
        } catch (Exception ignored) {
        }
        try {
            EmbeddedBrowserManager.getInstance().onActivityResume();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onPause() {
        boolean keepMediaAlive = false;
        try {
            keepMediaAlive = MediaPlaybackManager.getInstance(this).shouldKeepWebViewAliveInBackground();
            if (keepMediaAlive && !AiForegroundService.isServiceRunning()) {
                Intent svc = new Intent(this, AiForegroundService.class);
                svc.setAction(AiForegroundService.ACTION_MEDIA_PLAYBACK_ACTIVE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            }
        } catch (Exception ignored) {
        }
        try {
            EmbeddedBrowserManager.getInstance().onActivityPause();
        } catch (Exception ignored) {
        }
        ViLuongBridgePlugin.setAppInForeground(false);
        try {
            AudioCoordinator.getInstance(this).setAppInForeground(false);
        } catch (Exception ignored) {
        }
        super.onPause();
        if (keepMediaAlive) {
            keepWebViewMediaTimersAlive();
        }
    }

    private void keepWebViewMediaTimersAlive() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                android.webkit.WebView wv = getBridge().getWebView();
                wv.onResume();
                wv.resumeTimers();
                wv.postDelayed(() -> {
                    try {
                        if (MediaPlaybackManager.getInstance(this).shouldKeepWebViewAliveInBackground()) {
                            wv.onResume();
                            wv.resumeTimers();
                        }
                    } catch (Exception ignored) {
                    }
                }, 150L);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        try {
            if (MediaPlaybackManager.getInstance(this).shouldKeepWebViewAliveInBackground()) {
                keepWebViewMediaTimersAlive();
                NativeDiagnostics.record(
                    this,
                    "media_background",
                    "MainActivity.onStop",
                    "media_keepalive",
                    "INFO",
                    "App backgrounded while media playing — kept WebView timers & ForegroundService active.",
                    ""
                );
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onDestroy() {
        try {
            AudioCoordinator.getInstance(this).onMainActivityDestroy();
        } catch (Exception ignored) {
        }
        try {
            EmbeddedBrowserManager.getInstance().destroy();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            reapplySavedSystemBarAppearance();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWakeIntent(intent);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        ViLuongBridgePlugin.emitPermissionsMayHaveChanged();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            AiForegroundService.refreshAfterPermissionGrant(this);
        }
        ViLuongBridgePlugin.emitWakeAssistantStateChanged(this);
        QuickAssistantTileService.requestTileSync(this);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        try {
            if (EmbeddedBrowserManager.getInstance().exitFullscreenIfActive()) {
                return;
            }
        } catch (Exception ignored) {
        }
        super.onBackPressed();
    }
}
