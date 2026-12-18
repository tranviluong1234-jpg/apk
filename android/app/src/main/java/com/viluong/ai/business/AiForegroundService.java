package com.viluong.ai.business;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Persistent 24/7 Foreground Service for background wake-word listening ("OK trợ lý" / "Hey Vĩ Lương")
 * and NotificationListenerService keep-alive.
 *
 * Key fixes:
 * - Preserves FOREGROUND_SERVICE_TYPE_MICROPHONE once acquired in foreground on Android 14+ (never
 *   downgraded to MEDIA_PLAYBACK-only when background ACTION_KEEP_NOTIF_ALIVE intents arrive).
 * - Persists wake sensitivity, minNoiseDb, lockScreenAssistantEnabled, and bubbleSilenceTimeoutMs
 *   in SharedPreferences so START_STICKY / boot restarts retain user configuration.
 * - Delegates all floating overlay rendering, active command listening, RMS animations, and strict
 *   per-session silence auto-hide directly to FloatingBubbleService (never freezes wake listening
 *   behind a permanently stuck static bubble view).
 */
public class AiForegroundService extends Service {
    private static final String TAG = "AiForegroundService";
    private static final String CHANNEL_ID = "viluong_ai_247";
    private static final String PREFS_NAME = "vl_wake_service_prefs";
    private static final String KEY_LOCK_ENABLED = "lock_screen_assistant_enabled";
    private static final String KEY_WAKE_WORD_ENABLED = "wake_word_master_enabled";
    private static final String KEY_SENSITIVITY_BOOST = "sensitivity_boost_percent";
    private static final String KEY_MIN_NOISE_DB = "min_noise_db";
    private static final String KEY_BUBBLE_TIMEOUT_MS = "bubble_silence_timeout_ms";
    private static final String KEY_CUSTOM_WAKE_WORD = "custom_wake_word";
    private static final String KEY_TING_SOUND_ENABLED = "ting_sound_enabled";
    private static final String KEY_POCKET_SENSOR_ENABLED = "pocket_sensor_enabled";
    public static volatile String customWakeWord = "OK trợ lý";

    public static final String EXTRA_FROM_BOOT = "vl_from_boot";
    public static final String ACTION_SHOW_BUBBLE = "com.viluong.ai.business.ACTION_SHOW_BUBBLE";
    public static final String ACTION_HIDE_BUBBLE = "com.viluong.ai.business.ACTION_HIDE_BUBBLE";
    public static final String ACTION_KEEP_NOTIF_ALIVE = "com.viluong.ai.business.ACTION_KEEP_NOTIF_ALIVE";
    public static final String ACTION_MEDIA_PLAYBACK_ACTIVE = "com.viluong.ai.business.ACTION_MEDIA_PLAYBACK_ACTIVE";
    public static final String ACTION_PROMOTE_MIC_FGS = "com.viluong.ai.business.ACTION_PROMOTE_MIC_FGS";

    public static volatile boolean lockScreenAssistantEnabled = true;
    public static volatile boolean wakeWordMasterEnabled = true;
    public static volatile boolean tingSoundEnabled = true;
    public static volatile boolean pocketSensorEnabled = false;
    public static volatile int sensitivityBoostPercent = 0;
    public static volatile int minNoiseDb = 40;
    public static volatile long bubbleSilenceTimeoutMs = FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS;

    private static volatile boolean wakeListenerPaused = false;
    private static volatile boolean wakePausedByPocket = false;
    private static volatile boolean processingCommand = false;
    private static volatile AiForegroundService activeService;

    private volatile boolean foregroundStarted = false;
    private volatile boolean micFgsActive = false;
    private boolean notifKeepAliveScheduled = false;

    private PowerManager.WakeLock wakeLock;
    private Handler mainHandler;
    private volatile boolean monitoringAudio = false;
    private volatile boolean wakeCheckInProgress = false;
    private Thread audioMonitorThread;
    private SensorManager sensorManager;
    private Sensor proximitySensor;
    private boolean proximityListenerRegistered = false;
    private final SensorEventListener pocketSensorListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            if (!pocketSensorEnabled || event == null || event.sensor == null) return;
            if (event.sensor.getType() != Sensor.TYPE_PROXIMITY) return;
            float distance = event.values != null && event.values.length > 0 ? event.values[0] : 5f;
            float maxRange = event.sensor.getMaximumRange();
            boolean inPocket = distance < maxRange && distance < 3.0f;
            if (wakePausedByPocket != inPocket) {
                wakePausedByPocket = inPocket;
                AudioCoordinator coord = AudioCoordinator.getInstance(AiForegroundService.this);
                coord.setWakeListenerPaused(wakeListenerPaused || wakePausedByPocket || !wakeWordMasterEnabled);
                if (inPocket) {
                    wakeCheckInProgress = false;
                }
                syncWakeLockState();
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {}
    };

    public static boolean isWakeWordListeningActive() {
        return wakeWordMasterEnabled && !wakeListenerPaused && !wakePausedByPocket;
    }

    public static boolean isMonitoringAudioLoop() {
        AiForegroundService svc = activeService;
        return svc != null && svc.monitoringAudio;
    }

    public static boolean isProcessingCommand() {
        return processingCommand;
    }

    public static void setProcessingCommand(Context context, boolean processing) {
        processingCommand = processing;
        if (context != null) {
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(context.getApplicationContext());
            QuickAssistantTileService.requestTileSync(context.getApplicationContext());
        }
    }

    public static void loadConfig(Context context) {
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            lockScreenAssistantEnabled = prefs.getBoolean(KEY_LOCK_ENABLED, true);
            wakeWordMasterEnabled = prefs.getBoolean(KEY_WAKE_WORD_ENABLED, lockScreenAssistantEnabled);
            tingSoundEnabled = prefs.getBoolean(KEY_TING_SOUND_ENABLED, true);
            pocketSensorEnabled = prefs.getBoolean(KEY_POCKET_SENSOR_ENABLED, false);
            sensitivityBoostPercent = prefs.getInt(KEY_SENSITIVITY_BOOST, 0);
            minNoiseDb = prefs.getInt(KEY_MIN_NOISE_DB, 40);
            bubbleSilenceTimeoutMs = FloatingBubbleService.clampSilenceTimeout(
                prefs.getLong(KEY_BUBBLE_TIMEOUT_MS, FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS)
            );
            String savedWake = prefs.getString(KEY_CUSTOM_WAKE_WORD, "OK trợ lý");
            if (savedWake != null && savedWake.trim().length() >= 2 && savedWake.trim().length() <= 40) {
                customWakeWord = savedWake.trim();
            } else {
                customWakeWord = "OK trợ lý";
            }
        } catch (Exception ignored) {
        }
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, null, enabled, tingSoundEnabled, pocketSensorEnabled);
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, wakeWord, enabled, tingSoundEnabled, pocketSensorEnabled);
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord,
        boolean wakeMasterEnabled
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, wakeWord, wakeMasterEnabled, tingSoundEnabled, pocketSensorEnabled);
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord,
        boolean wakeMasterEnabled,
        boolean tingEnabled,
        boolean pocketEnabled
    ) {
        lockScreenAssistantEnabled = enabled;
        wakeWordMasterEnabled = wakeMasterEnabled;
        tingSoundEnabled = tingEnabled;
        pocketSensorEnabled = pocketEnabled;
        if (!pocketEnabled) {
            wakePausedByPocket = false;
        }
        sensitivityBoostPercent = Math.max(-40, Math.min(80, sensitivityBoost));
        minNoiseDb = Math.max(20, Math.min(75, noiseDb));
        if (silenceTimeoutMs > 0L) {
            bubbleSilenceTimeoutMs = FloatingBubbleService.clampSilenceTimeout(silenceTimeoutMs);
        }
        if (wakeWord != null) {
            String cleaned = wakeWord.replaceAll("\\s+", " ").trim();
            customWakeWord = (cleaned.length() >= 2 && cleaned.length() <= 40) ? cleaned : "OK trợ lý";
        }
        if (context != null) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .putBoolean(KEY_LOCK_ENABLED, lockScreenAssistantEnabled)
                    .putBoolean(KEY_WAKE_WORD_ENABLED, wakeWordMasterEnabled)
                    .putBoolean(KEY_TING_SOUND_ENABLED, tingSoundEnabled)
                    .putBoolean(KEY_POCKET_SENSOR_ENABLED, pocketSensorEnabled)
                    .putInt(KEY_SENSITIVITY_BOOST, sensitivityBoostPercent)
                    .putInt(KEY_MIN_NOISE_DB, minNoiseDb)
                    .putLong(KEY_BUBBLE_TIMEOUT_MS, bubbleSilenceTimeoutMs)
                    .putString(KEY_CUSTOM_WAKE_WORD, customWakeWord)
                    .apply();
            } catch (Exception ignored) {
            }
        }
        AiForegroundService svc = activeService;
        if (svc != null) {
            svc.syncPocketSensorRegistration();
            if (!wakeMasterEnabled || wakePausedByPocket) {
                svc.wakeCheckInProgress = false;
                if (!wakeMasterEnabled) {
                    svc.stopWakeMonitoringLoopCleanly();
                }
                AudioCoordinator.getInstance(svc).setWakeListenerPaused(true);
                svc.syncWakeLockState();
                svc.refreshNotificationSafely();
            } else if (!FloatingBubbleService.isSessionActive()) {
                AudioCoordinator.getInstance(svc).setWakeListenerPaused(wakeListenerPaused);
                if (!svc.monitoringAudio && svc.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    svc.startLowPowerNoiseGateLoop();
                }
                svc.syncWakeLockState();
                svc.refreshNotificationSafely();
            }
        }
        if (context != null) {
            QuickAssistantTileService.requestTileSync(context.getApplicationContext());
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(context.getApplicationContext());
        }
    }

    /**
     * Single unified ON/OFF switch entry point shared by Tab Cài đặt, Tab Trợ lý, and QuickAssistantTileService.
     * Turning OFF stops KWS/AudioRecord/SpeechRecognizer immediately without disturbing NotificationReaderService or MediaPlaybackManager.
     */
    public static boolean setMasterWakeEnabled(Context context, boolean enabled, String source) {
        if (context == null) return false;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);

        if (enabled && appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            saveConfig(
                appCtx,
                false,
                sensitivityBoostPercent,
                minNoiseDb,
                bubbleSilenceTimeoutMs,
                customWakeWord,
                false,
                tingSoundEnabled,
                pocketSensorEnabled
            );
            AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure("Thiếu quyền Microphone (RECORD_AUDIO)");
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            QuickAssistantTileService.requestTileSync(appCtx);
            return false;
        }

        AdaptiveVoiceDiagnosticProbe.clearServiceStartFailure();
        saveConfig(
            appCtx,
            enabled,
            sensitivityBoostPercent,
            minNoiseDb,
            bubbleSilenceTimeoutMs,
            customWakeWord,
            enabled,
            tingSoundEnabled,
            pocketSensorEnabled
        );

        NativeDiagnostics.record(
            appCtx,
            "foreground_service",
            "AiForegroundService.setMasterWakeEnabled",
            enabled ? "assistant_master_on" : "assistant_master_off",
            "INFO",
            "Unified assistant background state -> " + (enabled ? "ON" : "OFF") + " (source=" + source + ")",
            ""
        );

        if (!enabled) {
            wakeListenerPaused = false;
            processingCommand = false;
            FloatingBubbleService.dismissSession(appCtx, 0L);
            AudioCoordinator coord = AudioCoordinator.getInstance(appCtx);
            coord.setWakeListenerPaused(true);
            AiForegroundService svc = activeService;
            if (svc != null) {
                svc.stopWakeMonitoringLoopCleanly();
                svc.refreshNotificationSafely();
            }
            if (!NotificationReaderService.isListenerConnected()
                && !MediaPlaybackManager.getInstance(appCtx).shouldKeepWebViewAliveInBackground()) {
                try {
                    appCtx.stopService(new Intent(appCtx, AiForegroundService.class));
                } catch (Exception ignored) {
                }
            }
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            QuickAssistantTileService.requestTileSync(appCtx);
            return true;
        }

        wakeListenerPaused = false;
        try {
            Intent svcIntent = new Intent(appCtx, AiForegroundService.class);
            if (ViLuongBridgePlugin.isAppInForeground()) {
                svcIntent.setAction(ACTION_PROMOTE_MIC_FGS);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                appCtx.startForegroundService(svcIntent);
            } else {
                appCtx.startService(svcIntent);
            }
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            QuickAssistantTileService.requestTileSync(appCtx);
            return true;
        } catch (Exception e) {
            String err = e.getMessage() != null ? e.getMessage() : "Không thể khởi động ForegroundService";
            AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(err);
            NativeDiagnostics.record(
                appCtx,
                "foreground_service",
                "AiForegroundService.setMasterWakeEnabled",
                "service_start_blocked",
                "ERROR",
                "Blocked starting AiForegroundService (" + source + "): " + err,
                "FGS_START_BLOCKED"
            );
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            QuickAssistantTileService.requestTileSync(appCtx);
            return false;
        }
    }

    public static boolean isServiceRunning() {
        return activeService != null;
    }

    public static boolean isMicForegroundTypeActive() {
        AiForegroundService svc = activeService;
        return svc != null && svc.micFgsActive;
    }

    public static void syncWakeLockForComponents(Context context) {
        AiForegroundService svc = activeService;
        if (svc != null) {
            svc.syncWakeLockState();
        }
    }

    public static void setWakeListenerPaused(boolean paused) {
        wakeListenerPaused = paused;
        AiForegroundService svc = activeService;
        if (svc != null) {
            AudioCoordinator.getInstance(svc).setWakeListenerPaused(paused || !wakeWordMasterEnabled);
            if (paused) {
                svc.wakeCheckInProgress = false;
            }
            svc.syncWakeLockState();
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(svc.getApplicationContext());
            QuickAssistantTileService.requestTileSync(svc.getApplicationContext());
        }
    }

    public static void refreshAfterPermissionGrant(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);
        if (appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            return;
        }
        if (!wakeWordMasterEnabled) {
            // Respect user's OFF toggle even when mic permission is refreshed.
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            return;
        }
        AdaptiveVoiceDiagnosticProbe.clearServiceStartFailure();
        if (!FloatingBubbleService.isSessionActive()) {
            wakeListenerPaused = false;
        }
        AudioCoordinator.getInstance(appCtx).setWakeListenerPaused(wakeListenerPaused || !wakeWordMasterEnabled);
        AiForegroundService svc = activeService;
        if (svc != null) {
            if (svc.mainHandler != null) {
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, ACTION_PROMOTE_MIC_FGS);
                    if (wakeWordMasterEnabled) {
                        svc.startLowPowerNoiseGateLoop();
                    }
                    svc.refreshNotificationSafely();
                    ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
                    QuickAssistantTileService.requestTileSync(appCtx);
                });
            }
        } else {
            try {
                Intent serviceIntent = new Intent(appCtx, AiForegroundService.class);
                serviceIntent.setAction(ACTION_PROMOTE_MIC_FGS);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(serviceIntent);
                } else {
                    appCtx.startService(serviceIntent);
                }
            } catch (Exception e) {
                AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(
                    e.getMessage() != null ? e.getMessage() : "FGS_START_BLOCKED"
                );
            }
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appCtx);
            QuickAssistantTileService.requestTileSync(appCtx);
        }
    }

    public static void showOverlayBubble(Context context) {
        if (context == null) return;
        KeyguardManager km = (KeyguardManager) context.getSystemService(KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        FloatingBubbleService.startWakeSession(context, "", locked, "manual_bubble");
    }

    public static void hideOverlayBubble(Context context) {
        FloatingBubbleService.dismissSession(context, 0L);
        wakeListenerPaused = false;
        if (context != null) {
            AudioCoordinator.getInstance(context).setWakeListenerPaused(!wakeWordMasterEnabled);
        }
    }

    public static boolean isOverlayBubbleVisible() {
        return FloatingBubbleService.isOverlayVisible();
    }

    /**
     * Normalizes lowercase + collapsed whitespace and checks strictly for "ok trợ lý"
     * ("okay trợ lý" / "okie trợ lý") or "hey vĩ lương" (with/without Vietnamese accents),
     * rejecting "ok trợ lý ơi".
     */
    public static boolean isExactWakeWord(String transcript) {
        if (transcript == null) return false;
        String norm = transcript
            .toLowerCase(Locale.ROOT)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (norm.isEmpty()) return false;

        String noAccent = stripAccentsLower(transcript)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();

        if (noAccent.equals("ok tro ly oi") || noAccent.startsWith("ok tro ly oi ")) {
            return false;
        }

        String customNoAccent = stripAccentsLower(customWakeWord != null ? customWakeWord : "")
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (customNoAccent.length() >= 2
            && (noAccent.equals(customNoAccent) || noAccent.startsWith(customNoAccent + " "))) {
            return true;
        }

        return norm.equals("ok trợ lý")
            || norm.startsWith("ok trợ lý ")
            || noAccent.equals("ok tro ly")
            || noAccent.startsWith("ok tro ly ")
            || noAccent.equals("okay tro ly")
            || noAccent.startsWith("okay tro ly ")
            || noAccent.equals("okie tro ly")
            || noAccent.startsWith("okie tro ly ")
            || norm.equals("hey vĩ lương")
            || norm.startsWith("hey vĩ lương ")
            || norm.equals("hây vĩ lương")
            || norm.startsWith("hây vĩ lương ")
            || noAccent.equals("hey vi luong")
            || noAccent.startsWith("hey vi luong ")
            || noAccent.equals("hay vi luong")
            || noAccent.startsWith("hay vi luong ")
            || noAccent.equals("ay vi luong")
            || noAccent.startsWith("ay vi luong ");
    }

    public static String extractAfterWakeWord(String transcript) {
        if (transcript == null) return "";
        String trimmed = transcript.trim();
        String customNoAccent = stripAccentsLower(customWakeWord != null ? customWakeWord : "")
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (customNoAccent.length() >= 2) {
            String[] customTokens = customNoAccent.split(" ");
            String[] rawTokens = trimmed.split("\\s+");
            if (rawTokens.length >= customTokens.length) {
                StringBuilder head = new StringBuilder();
                for (int i = 0; i < customTokens.length; i++) {
                    if (i > 0) head.append(' ');
                    head.append(rawTokens[i]);
                }
                String headNorm = stripAccentsLower(head.toString())
                    .replaceAll("[,.!?;:]+", " ")
                    .replaceAll("\\s+", " ")
                    .trim();
                if (headNorm.equals(customNoAccent)) {
                    StringBuilder rest = new StringBuilder();
                    for (int i = customTokens.length; i < rawTokens.length; i++) {
                        if (rest.length() > 0) rest.append(' ');
                        rest.append(rawTokens[i]);
                    }
                    return rest.toString().replaceFirst("^[,\\.\\s!?;:]+", "").trim();
                }
            }
        }
        return trimmed
            .replaceFirst("(?i)^\\s*(?:(?:ok|okay|okie)\\s+(?:trợ\\s+lý|tro\\s+ly)|(?:hey|hây|hay|ây)\\s+(?:vĩ\\s+lương|vi\\s+luong))(?:[,\\.\\s!?;:]+|$)", "")
            .trim();
    }

    public static boolean isEndConversationCommand(String transcript) {
        if (transcript == null) return false;
        String clean = stripAccentsLower(transcript)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (clean.isEmpty()) return false;
        return clean.equals("ket thuc")
            || clean.equals("ket thuc cuoc tro chuyen")
            || clean.equals("dong")
            || clean.equals("dong tro ly")
            || clean.equals("dong bong bong")
            || clean.equals("tat")
            || clean.equals("tat tro ly")
            || clean.equals("tam biet")
            || clean.equals("huy")
            || clean.equals("thoi")
            || clean.equals("xong roi")
            || clean.equals("ngung")
            || clean.equals("dung lai")
            || clean.startsWith("ket thuc ")
            || clean.startsWith("tat tro ly ")
            || clean.startsWith("dong tro ly ");
    }

    private static String stripAccentsLower(String input) {
        String normalized = Normalizer.normalize(input, Normalizer.Form.NFD);
        return normalized
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        loadConfig(this);
        AudioCoordinator.getInstance(this).refreshTtsConfigFromPrefs();
        mainHandler = new Handler(Looper.getMainLooper());
        try {
            createNotificationChannel();
        } catch (Exception ignored) {
        }
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::KeepAliveWakeLock");
                wakeLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {
        }
        syncPocketSensorRegistration();
        syncWakeLockState();
    }

    private synchronized void syncPocketSensorRegistration() {
        try {
            if (sensorManager == null) {
                sensorManager = (SensorManager) getSystemService(SENSOR_SERVICE);
                if (sensorManager != null) {
                    proximitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY);
                }
            }
            if (sensorManager == null || proximitySensor == null) return;
            if (pocketSensorEnabled && !proximityListenerRegistered) {
                sensorManager.registerListener(pocketSensorListener, proximitySensor, SensorManager.SENSOR_DELAY_NORMAL);
                proximityListenerRegistered = true;
            } else if (!pocketSensorEnabled && proximityListenerRegistered) {
                sensorManager.unregisterListener(pocketSensorListener);
                proximityListenerRegistered = false;
                wakePausedByPocket = false;
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void syncWakeLockState() {
        if (wakeLock == null) return;
        boolean needCpuKeepAlive =
            (isWakeWordListeningActive() && monitoringAudio)
                || MediaPlaybackManager.getInstance(this).isActivelyPlaying()
                || FloatingBubbleService.isSessionActive();
        try {
            if (needCpuKeepAlive) {
                // Acquire a bounded 15-minute lock refreshed by active loops, avoiding permanent 12h drain when idle
                wakeLock.acquire(15 * 60 * 1000L);
            } else if (wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private Notification buildPersistentNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
            this,
            100,
            openIntent,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT
        );

        Intent wakeIntent = new Intent(this, AiForegroundService.class);
        wakeIntent.setAction(ACTION_SHOW_BUBBLE);
        PendingIntent wakePi = PendingIntent.getService(
            this,
            101,
            wakeIntent,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT
        );

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        String subtitle = isWakeWordListeningActive()
            ? "Đang chờ \"" + customWakeWord + "\" (Lọc ồn " + minNoiseDb + "dB)"
            : "Đang chạy nền đọc thông báo (Mic chờ đang tắt/tạm dừng)";

        builder
            .setContentTitle("VĨ LƯƠNG AI BUSINESS")
            .setContentText(subtitle)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(openPi)
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(
                null,
                "Gọi trợ lý",
                wakePi
            ).build());

        return builder.build();
    }

    private void refreshNotificationSafely() {
        if (!foregroundStarted) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(1001, buildPersistentNotification());
            }
        } catch (Exception ignored) {
        }
    }

    private void stopWakeMonitoringLoopCleanly() {
        monitoringAudio = false;
        wakeCheckInProgress = false;
        Thread t = audioMonitorThread;
        audioMonitorThread = null;
        if (t != null) {
            t.interrupt();
        }
        AudioCoordinator.getInstance(this).setWakeListenerPaused(true);
    }

    private void ensureForegroundStartedSafely(boolean fromBoot, String action) {
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean inForeground = ViLuongBridgePlugin.isAppInForeground();

        // CRITICAL Android 14+ fix:
        // If already running as a foreground service with MICROPHONE type, do NOT downgrade to MEDIA_PLAYBACK-only
        // when background keep-alive intents (e.g. from NotificationReaderService) arrive!
        if (foregroundStarted && ACTION_KEEP_NOTIF_ALIVE.equals(action) && (micFgsActive || !inForeground)) {
            return;
        }

        boolean wantMicFgs = hasMic && wakeWordMasterEnabled && (
            micFgsActive
                || ACTION_PROMOTE_MIC_FGS.equals(action)
                || (!fromBoot
                    && !ACTION_KEEP_NOTIF_ALIVE.equals(action)
                    && (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || inForeground))
        );

        Notification notification = buildPersistentNotification();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                int fgsType = wantMicFgs
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                startForeground(1001, notification, fgsType);
                foregroundStarted = true;
                micFgsActive = wantMicFgs;
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgsType = (hasMic && wakeWordMasterEnabled)
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                startForeground(1001, notification, fgsType);
                foregroundStarted = true;
                micFgsActive = hasMic && wakeWordMasterEnabled;
            } else {
                startForeground(1001, notification);
                foregroundStarted = true;
                micFgsActive = hasMic && wakeWordMasterEnabled;
            }
            AdaptiveVoiceDiagnosticProbe.clearServiceStartFailure();
        } catch (Exception e) {
            Log.w(TAG, "Primary startForeground failed (" + e.getMessage() + "), retrying mediaPlayback type");
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(1001, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(1001, notification);
                }
                foregroundStarted = true;
                micFgsActive = false;
                if (wantMicFgs) {
                    AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(
                        "Android chặn MICROPHONE FGS khi chạy từ nền: " + (e.getMessage() != null ? e.getMessage() : "restricted")
                    );
                }
            } catch (Exception ignored2) {
                AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(
                    ignored2.getMessage() != null ? ignored2.getMessage() : "FGS_START_RESTRICTED"
                );
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            activeService = this;
            loadConfig(this);
            boolean fromBoot = intent != null && intent.getBooleanExtra(EXTRA_FROM_BOOT, false);
            String action = intent != null ? intent.getAction() : null;

            ensureForegroundStartedSafely(fromBoot, action);

            if (MediaPlaybackManager.ACTION_MEDIA_PLAY_PAUSE.equals(action)
                || MediaPlaybackManager.ACTION_MEDIA_NEXT.equals(action)
                || MediaPlaybackManager.ACTION_MEDIA_PREV.equals(action)
                || MediaPlaybackManager.ACTION_MEDIA_STOP.equals(action)) {
                MediaPlaybackManager.getInstance(this).handleNotificationAction(action);
                syncWakeLockState();
                return START_STICKY;
            } else if (ACTION_MEDIA_PLAYBACK_ACTIVE.equals(action)) {
                syncWakeLockState();
            } else if (ACTION_SHOW_BUBBLE.equals(action)) {
                FloatingBubbleService.startWakeSession(this, "", isDeviceLocked(), "notification_action");
            } else if (ACTION_HIDE_BUBBLE.equals(action)) {
                FloatingBubbleService.dismissSession(this, 0L);
            } else if (!FloatingBubbleService.isSessionActive()) {
                wakeListenerPaused = false;
                AudioCoordinator.getInstance(this).setWakeListenerPaused(!wakeWordMasterEnabled);
            }

            NotificationReaderService.ensureRebindIfPermitted(this);
            scheduleNotificationListenerKeepAlive();

            if (wakeWordMasterEnabled) {
                startLowPowerNoiseGateLoop();
            } else {
                stopWakeMonitoringLoopCleanly();
                if (!NotificationReaderService.isListenerConnected()
                    && !MediaPlaybackManager.getInstance(this).shouldKeepWebViewAliveInBackground()
                    && !ACTION_KEEP_NOTIF_ALIVE.equals(action)
                    && !ACTION_MEDIA_PLAYBACK_ACTIVE.equals(action)) {
                    stopSelf();
                    return START_NOT_STICKY;
                }
            }

            syncWakeLockState();
            refreshNotificationSafely();
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
            QuickAssistantTileService.requestTileSync(getApplicationContext());
            NativeDiagnostics.record(
                this,
                "foreground_service",
                "AiForegroundService.onStartCommand",
                "service_started",
                "INFO",
                "AiForegroundService active (action=" + (action != null ? action : "default") + ", wakeMaster=" + wakeWordMasterEnabled + ", micFgs=" + micFgsActive + ", ting=" + tingSoundEnabled + ")",
                ""
            );
        } catch (Exception e) {
            Log.e(TAG, "onStartCommand error", e);
            AdaptiveVoiceDiagnosticProbe.recordServiceStartFailure(
                e.getMessage() != null ? e.getMessage() : "FGS_START_ERR"
            );
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
            NativeDiagnostics.record(
                this,
                "foreground_service",
                "AiForegroundService.onStartCommand",
                "service_error",
                "ERROR",
                "onStartCommand exception: " + e.getMessage(),
                "FGS_START_ERR"
            );
        }
        return wakeWordMasterEnabled || NotificationReaderService.isListenerConnected() ? START_STICKY : START_NOT_STICKY;
    }

    private void scheduleNotificationListenerKeepAlive() {
        if (notifKeepAliveScheduled || mainHandler == null) return;
        notifKeepAliveScheduled = true;
        Runnable keepAliveTick = new Runnable() {
            @Override
            public void run() {
                if (activeService == null) {
                    notifKeepAliveScheduled = false;
                    return;
                }
                NotificationReaderService.ensureRebindIfPermitted(AiForegroundService.this);
                syncWakeLockState();
                if (mainHandler != null) {
                    mainHandler.postDelayed(this, 30000L);
                }
            }
        };
        mainHandler.postDelayed(keepAliveTick, 30000L);
    }

    private boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    private double computeZeroCrossingRate(short[] buf, int len) {
        if (len <= 1) return 0.0;
        int crossings = 0;
        for (int i = 1; i < len; i++) {
            if ((buf[i] >= 0 && buf[i - 1] < 0) || (buf[i] < 0 && buf[i - 1] >= 0)) {
                crossings++;
            }
        }
        return crossings / (double) (len - 1);
    }

    private void startLowPowerNoiseGateLoop() {
        if (monitoringAudio || !wakeWordMasterEnabled) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "MIC_PERMISSION_DENIED", 0.0);
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
            return;
        }
        monitoringAudio = true;
        audioMonitorThread = new Thread(() -> {
            int sampleRate = 16000;
            int minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            if (minBuf <= 0) {
                monitoringAudio = false;
                AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "AUDIORECORD_MINBUF_INVALID", 0.0);
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                return;
            }

            AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
            double ambientNoiseFloorDb = 36.0;
            while (monitoringAudio && wakeWordMasterEnabled) {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "MIC_PERMISSION_LOST", 0.0);
                    ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                    break;
                }
                boolean locked = isDeviceLocked();
                boolean shouldYieldMic = !isWakeWordListeningActive()
                    || (locked && !lockScreenAssistantEnabled)
                    || wakeCheckInProgress
                    || FloatingBubbleService.isSessionActive()
                    || coordinator.shouldSuppressWakeAudio();

                if (shouldYieldMic) {
                    try {
                        Thread.sleep(240);
                    } catch (InterruptedException ignored) {
                        break;
                    }
                    continue;
                }

                AudioRecord recorder = null;
                boolean triggeredVoiceGate = false;
                try {
                    recorder = new AudioRecord(
                        MediaRecorder.AudioSource.VOICE_RECOGNITION,
                        sampleRate,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        Math.max(minBuf, 4096)
                    );
                    if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                        AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "AUDIORECORD_STATE_UNINITIALIZED", 0.0);
                        ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                        Thread.sleep(800);
                        continue;
                    }
                    recorder.startRecording();
                    coordinator.setWakeAudioRecordActive(true);
                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(true, false, "", ambientNoiseFloorDb);
                    short[] buf = new short[Math.min(1600, minBuf)];
                    int hotFrames = 0;
                    int zeroFrames = 0;
                    long lastWakeAttemptMs = 0L;
                    while (monitoringAudio && wakeWordMasterEnabled) {
                        boolean currentLocked = isDeviceLocked();
                        if (!isWakeWordListeningActive()
                            || (currentLocked && !lockScreenAssistantEnabled)
                            || wakeCheckInProgress
                            || FloatingBubbleService.isSessionActive()
                            || coordinator.shouldSuppressWakeAudio()) {
                            break;
                        }
                        int read = recorder.read(buf, 0, buf.length);
                        if (read > 0) {
                            double sumSq = 0;
                            long absSum = 0;
                            for (int i = 0; i < read; i++) {
                                short s = buf[i];
                                sumSq += (double) s * s;
                                absSum += Math.abs(s);
                            }
                            if (absSum == 0L) {
                                zeroFrames++;
                                if (zeroFrames >= 15) {
                                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(
                                        true,
                                        true,
                                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && !micFgsActive
                                            ? "SILENT_BUFFER_MISSING_MIC_FGS"
                                            : "SILENT_ZERO_FRAMES_FROM_OS",
                                        0.0
                                    );
                                    ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                                    Thread.sleep(450);
                                    break;
                                }
                            } else {
                                if (zeroFrames > 0 || AdaptiveVoiceDiagnosticProbe.isLastAudioRecordSilentZeros()) {
                                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(true, false, "", ambientNoiseFloorDb);
                                }
                                zeroFrames = 0;
                            }

                            double rms = Math.sqrt(sumSq / read);
                            double db = rms > 1 ? 20.0 * Math.log10(rms) : 0;
                            double zcr = computeZeroCrossingRate(buf, read);
                            boolean speechSpectralBand = zcr >= 0.025 && zcr <= 0.45;
                            double effectiveThreshold = Math.max(36.0, minNoiseDb - (sensitivityBoostPercent * 0.25));
                            double speechGateDb = Math.min(82.0, Math.max(effectiveThreshold, ambientNoiseFloorDb + 12.0));

                            if (db >= speechGateDb && speechSpectralBand) {
                                hotFrames++;
                                if (hotFrames >= 6 && (System.currentTimeMillis() - lastWakeAttemptMs) >= 1600L) {
                                    lastWakeAttemptMs = System.currentTimeMillis();
                                    ViLuongBridgePlugin.emitAmbientDbLevel(db, currentLocked);
                                    triggeredVoiceGate = true;
                                    break;
                                }
                            } else {
                                hotFrames = Math.max(0, hotFrames - 1);
                                if (db > 10.0) {
                                    ambientNoiseFloorDb = Math.max(24.0, Math.min(62.0, (ambientNoiseFloorDb * 0.94) + (db * 0.06)));
                                }
                            }
                        } else if (read < 0) {
                            AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "AUDIORECORD_READ_ERR_" + read, 0.0);
                            ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                            break;
                        }
                        Thread.sleep(45);
                    }
                } catch (InterruptedException ignored) {
                    break;
                } catch (SecurityException se) {
                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(false, false, "MIC_PERMISSION_LOST", 0.0);
                    ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                    break;
                } catch (Exception e) {
                    AdaptiveVoiceDiagnosticProbe.recordAudioRecordHealth(
                        false,
                        false,
                        e.getMessage() != null ? e.getMessage() : "AUDIORECORD_EXCEPTION",
                        0.0
                    );
                    ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
                    try {
                        Thread.sleep(600);
                    } catch (InterruptedException ignored2) {
                        break;
                    }
                } finally {
                    if (recorder != null) {
                        try {
                            recorder.stop();
                        } catch (Exception ignored) {
                        }
                        try {
                            recorder.release();
                        } catch (Exception ignored) {
                        }
                    }
                    coordinator.setWakeAudioRecordActive(false);
                }

                // Strictly release AudioRecord BEFORE invoking the single shared SpeechRecognizer for wake verification
                if (triggeredVoiceGate && monitoringAudio && wakeWordMasterEnabled) {
                    runWakeWordRecognitionWindow();
                    while (monitoringAudio && wakeWordMasterEnabled && wakeCheckInProgress) {
                        try {
                            Thread.sleep(100);
                        } catch (InterruptedException ignored) {
                            break;
                        }
                    }
                }
            }
            monitoringAudio = false;
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(getApplicationContext());
        }, "ViLuongWakeNoiseGate");
        audioMonitorThread.setDaemon(true);
        audioMonitorThread.start();
    }

    private void runWakeWordRecognitionWindow() {
        AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
        boolean locked = isDeviceLocked();
        if (wakeCheckInProgress
            || !isWakeWordListeningActive()
            || (locked && !lockScreenAssistantEnabled)
            || FloatingBubbleService.isSessionActive()
            || coordinator.shouldSuppressWakeAudio()) {
            return;
        }
        wakeCheckInProgress = true;

        coordinator.startWakeRecognitionWindow(6500L, new AudioCoordinator.WakeWordCallback() {
            @Override
            public void onWakeConfirmed(String transcript, String remainder) {
                wakeCheckInProgress = false;
                NativeDiagnostics.record(
                    AiForegroundService.this,
                    "microphone_wake",
                    "AiForegroundService.wakeConfirmed",
                    "wake_confirmed",
                    "INFO",
                    "Wake phrase detected cleanly.",
                    ""
                );
                onNativeWakeWordConfirmed(remainder);
            }

            @Override
            public void onFinishedWithoutWake() {
                wakeCheckInProgress = false;
            }
        });
    }

    @SuppressLint("InvalidWakeLockTag")
    @SuppressWarnings("deprecation")
    private void onNativeWakeWordConfirmed(String remainder) {
        boolean locked = isDeviceLocked();
        if ((locked && !lockScreenAssistantEnabled) || !wakeWordMasterEnabled) {
            return;
        }
        final String cleanRem = remainder != null ? remainder.trim() : "";
        wakeListenerPaused = true;
        AudioCoordinator coord = AudioCoordinator.getInstance(this);

        // Play crisp native "ting ting" chime immediately across all 4 states (app open, lock screen, another app, UI closed),
        // then proceed into command capture / execution cleanly after the chime decays.
        coord.playNativeTingChime(true, () -> {
            if (!wakeWordMasterEnabled) {
                setWakeListenerPaused(false);
                return;
            }
            if (!locked && ViLuongBridgePlugin.isAppInForeground() && ViLuongBridgePlugin.isWebViewBridgeAlive()) {
                if (!cleanRem.isEmpty()) {
                    setWakeListenerPaused(false);
                    if (isEndConversationCommand(cleanRem)) {
                        return;
                    }
                    ViLuongBridgePlugin.emitNativeVoiceCommand(0L, cleanRem, false, "wake_word");
                    return;
                }
                ViLuongBridgePlugin.emitLockScreenWakeEvent(false, true, "", "wake_word");
                if (mainHandler != null) {
                    final Runnable[] watchdog = new Runnable[1];
                    watchdog[0] = () -> {
                        AudioCoordinator innerCoord = AudioCoordinator.getInstance(AiForegroundService.this);
                        if (!wakeListenerPaused) return;
                        if (innerCoord.isAnyTtsSpeaking() || innerCoord.isCommandMicBusy() || FloatingBubbleService.isSessionActive()) {
                            if (mainHandler != null) {
                                mainHandler.postDelayed(watchdog[0], 1800L);
                            }
                        } else {
                            setWakeListenerPaused(false);
                        }
                    };
                    mainHandler.postDelayed(watchdog[0], 6500L);
                }
                return;
            }

            if (locked) {
                try {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null && !pm.isInteractive()) {
                        PowerManager.WakeLock screenWake = pm.newWakeLock(
                            PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                            "ViLuongAI::LockScreenWake"
                        );
                        screenWake.acquire(5500L);
                    }
                } catch (Exception ignored) {
                }
            }

            boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(AiForegroundService.this);
            long sessionId = FloatingBubbleService.startWakeSession(AiForegroundService.this, cleanRem, locked, "wake_word");
            if (!hasOverlay) {
                if (locked) {
                    FloatingBubbleService.postWakeTapNotification(
                        AiForegroundService.this,
                        cleanRem,
                        "Cấp quyền bong bóng nổi để dùng Trợ lý Vĩ Lương trên màn hình khóa"
                    );
                    setWakeListenerPaused(false);
                } else {
                    launchAssistantActivityForWake(false, cleanRem, sessionId, false);
                }
            }
        });
    }

    private void launchAssistantActivityForWake(
        boolean locked,
        String remainder,
        long sessionId,
        boolean skipAutoListen
    ) {
        try {
            Intent wakeIntent = new Intent(this, MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, !skipAutoListen);
            wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, skipAutoListen);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
            if (remainder != null && !remainder.isEmpty()) {
                wakeIntent.putExtra(MainActivity.EXTRA_WAKE_REMAINDER, remainder);
            }
            wakeIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(wakeIntent);
        } catch (Exception e) {
            Log.w(TAG, "MainActivity launch blocked in background: " + e.getMessage());
            FloatingBubbleService.postWakeTapNotification(
                this,
                remainder,
                "Chạm để mở giao diện Trợ lý Vĩ Lương"
            );
        }
        ViLuongBridgePlugin.emitLockScreenWakeEvent(locked, !skipAutoListen, remainder, "wake_word");
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Trợ lý Vĩ Lương 24/7",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Duy trì nghe câu đánh thức OK Trợ lý và kết nối đọc thông báo.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public void onDestroy() {
        activeService = null;
        foregroundStarted = false;
        micFgsActive = false;
        notifKeepAliveScheduled = false;
        monitoringAudio = false;
        if (audioMonitorThread != null) {
            audioMonitorThread.interrupt();
            audioMonitorThread = null;
        }
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        if (sensorManager != null && proximityListenerRegistered) {
            try {
                sensorManager.unregisterListener(pocketSensorListener);
            } catch (Exception ignored) {
            }
            proximityListenerRegistered = false;
        }
        wakePausedByPocket = false;
        setWakeListenerPaused(false);
        FloatingBubbleService.dismissSession(this, 0L);
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
