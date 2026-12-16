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

    public static volatile boolean lockScreenAssistantEnabled = true;
    public static volatile boolean wakeWordMasterEnabled = true;
    public static volatile boolean tingSoundEnabled = true;
    public static volatile boolean pocketSensorEnabled = false;
    public static volatile int sensitivityBoostPercent = 0;
    public static volatile int minNoiseDb = 40;
    public static volatile long bubbleSilenceTimeoutMs = FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS;

    private static volatile boolean wakeListenerPaused = false;
    private static volatile boolean wakePausedByPocket = false;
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
                AudioCoordinator.getInstance(svc).setWakeListenerPaused(true);
                svc.syncWakeLockState();
            } else if (!FloatingBubbleService.isSessionActive()) {
                AudioCoordinator.getInstance(svc).setWakeListenerPaused(wakeListenerPaused);
                svc.syncWakeLockState();
            }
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
        }
    }

    public static void refreshAfterPermissionGrant(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        if (appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        if (!FloatingBubbleService.isSessionActive()) {
            wakeListenerPaused = false;
        }
        AudioCoordinator.getInstance(appCtx).setWakeListenerPaused(wakeListenerPaused || !wakeWordMasterEnabled);
        AiForegroundService svc = activeService;
        if (svc != null) {
            if (svc.mainHandler != null) {
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, null);
                    svc.startLowPowerNoiseGateLoop();
                });
            }
        } else {
            try {
                Intent serviceIntent = new Intent(appCtx, AiForegroundService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(serviceIntent);
                } else {
                    appCtx.startService(serviceIntent);
                }
            } catch (Exception ignored) {
            }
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

    private void ensureForegroundStartedSafely(boolean fromBoot, String action) {
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean inForeground = ViLuongBridgePlugin.isAppInForeground();

        // CRITICAL Android 14+ fix:
        // If already running as a foreground service with MICROPHONE type, do NOT downgrade to MEDIA_PLAYBACK-only
        // when background keep-alive intents (e.g. from NotificationReaderService) arrive!
        if (foregroundStarted && ACTION_KEEP_NOTIF_ALIVE.equals(action) && (micFgsActive || !inForeground)) {
            return;
        }

        boolean wantMicFgs = hasMic && (
            micFgsActive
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
                int fgsType = hasMic
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                startForeground(1001, notification, fgsType);
                foregroundStarted = true;
                micFgsActive = hasMic;
            } else {
                startForeground(1001, notification);
                foregroundStarted = true;
                micFgsActive = hasMic;
            }
        } catch (Exception e) {
            Log.w(TAG, "Primary startForeground failed (" + e.getMessage() + "), retrying mediaPlayback type");
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(1001, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(1001, notification);
                }
                foregroundStarted = true;
                if (!hasMic) {
                    micFgsActive = false;
                }
            } catch (Exception ignored2) {
                // Avoid crash on strict OEM ROM background start restrictions
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            activeService = this;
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
            startLowPowerNoiseGateLoop();
            syncWakeLockState();
            NativeDiagnostics.record(
                this,
                "foreground_service",
                "AiForegroundService.onStartCommand",
                "service_started",
                "INFO",
                "AiForegroundService active (action=" + (action != null ? action : "default") + ", wakeMaster=" + wakeWordMasterEnabled + ", ting=" + tingSoundEnabled + ")",
                ""
            );
        } catch (Exception e) {
            Log.e(TAG, "onStartCommand error", e);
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
        return START_STICKY;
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

    private void startLowPowerNoiseGateLoop() {
        if (monitoringAudio) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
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
                return;
            }

            AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
            double ambientNoiseFloorDb = 36.0;
            while (monitoringAudio) {
                boolean locked = isDeviceLocked();
                boolean shouldYieldMic = !isWakeWordListeningActive()
                    || (locked && !lockScreenAssistantEnabled)
                    || wakeCheckInProgress
                    || FloatingBubbleService.isSessionActive()
                    || coordinator.shouldSuppressWakeAudio();

                if (shouldYieldMic) {
                    try {
                        Thread.sleep(280);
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
                        Thread.sleep(600);
                        continue;
                    }
                    recorder.startRecording();
                    coordinator.setWakeAudioRecordActive(true);
                    short[] buf = new short[Math.min(1600, minBuf)];
                    int hotFrames = 0;
                    long lastWakeAttemptMs = 0L;
                    while (monitoringAudio) {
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
                            for (int i = 0; i < read; i++) {
                                sumSq += buf[i] * buf[i];
                            }
                            double rms = Math.sqrt(sumSq / read);
                            double db = rms > 1 ? 20.0 * Math.log10(rms) : 0;
                            double effectiveThreshold = Math.max(38.0, minNoiseDb - (sensitivityBoostPercent * 0.25));
                            double speechGateDb = Math.min(84.0, Math.max(effectiveThreshold, ambientNoiseFloorDb + 14.0));
                            if (db >= speechGateDb) {
                                hotFrames++;
                                if (hotFrames >= 10 && (System.currentTimeMillis() - lastWakeAttemptMs) >= 2600L) {
                                    lastWakeAttemptMs = System.currentTimeMillis();
                                    ViLuongBridgePlugin.emitAmbientDbLevel(db, currentLocked);
                                    triggeredVoiceGate = true;
                                    break;
                                }
                            } else {
                                hotFrames = 0;
                                if (db > 10.0) {
                                    ambientNoiseFloorDb = Math.max(24.0, Math.min(64.0, (ambientNoiseFloorDb * 0.94) + (db * 0.06)));
                                }
                            }
                        } else if (read < 0) {
                            break;
                        }
                        Thread.sleep(50);
                    }
                } catch (InterruptedException ignored) {
                    break;
                } catch (Exception ignored) {
                    try {
                        Thread.sleep(500);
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

                // Release AudioRecord BEFORE invoking single shared SpeechRecognizer for wake phrase verification
                if (triggeredVoiceGate && monitoringAudio) {
                    runWakeWordRecognitionWindow();
                    while (monitoringAudio && wakeCheckInProgress) {
                        try {
                            Thread.sleep(120);
                        } catch (InterruptedException ignored) {
                            break;
                        }
                    }
                }
            }
            monitoringAudio = false;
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
        if (locked && !lockScreenAssistantEnabled) {
            return;
        }
        String cleanRem = remainder != null ? remainder.trim() : "";

        // When unlocked and WebView app is already active in foreground, route directly inside app UI
        // instead of overlapping MainActivity with a system overlay or redundant Activity launch.
        if (!locked && ViLuongBridgePlugin.isAppInForeground() && ViLuongBridgePlugin.isWebViewBridgeAlive()) {
            if (!cleanRem.isEmpty()) {
                setWakeListenerPaused(false);
                if (isEndConversationCommand(cleanRem)) {
                    return;
                }
                ViLuongBridgePlugin.emitNativeVoiceCommand(0L, cleanRem, false, "wake_word");
                return;
            }
            setWakeListenerPaused(true);
            ViLuongBridgePlugin.emitLockScreenWakeEvent(false, true, "", "wake_word");
            if (mainHandler != null) {
                final Runnable[] watchdog = new Runnable[1];
                watchdog[0] = () -> {
                    AudioCoordinator coord = AudioCoordinator.getInstance(AiForegroundService.this);
                    if (!wakeListenerPaused) return;
                    if (coord.isAnyTtsSpeaking() || coord.isCommandMicBusy() || FloatingBubbleService.isSessionActive()) {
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

        wakeListenerPaused = true;

        // Gently wake screen briefly when triggered on lock screen while display is off
        if (locked) {
            try {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null && !pm.isInteractive()) {
                    PowerManager.WakeLock screenWake = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                        "ViLuongAI::LockScreenWake"
                    );
                    screenWake.acquire(4500L);
                }
            } catch (Exception ignored) {
            }
        }

        // Start dedicated Liquid Glass 3D floating overlay & real native command capture immediately
        boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(this);
        long sessionId = FloatingBubbleService.startWakeSession(this, cleanRem, locked, "wake_word");

        // On lock screen (or when overlay permission is missing), also bring MainActivity lock-screen view forward.
        // Skip duplicate JS auto-listening whenever FloatingBubbleService already owns the active native mic session.
        if (locked || !hasOverlay) {
            launchAssistantActivityForWake(locked, cleanRem, sessionId, hasOverlay);
        }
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
