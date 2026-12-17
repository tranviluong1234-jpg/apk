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
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaMetadata;
import android.media.MediaRecorder;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Persistent 24/7 Foreground Service for background wake-word listening ("OK trợ lý"),
 * NotificationListenerService keep-alive, hardware Proximity pocket detection, and MediaSession controls.
 */
public class AiForegroundService extends Service implements SensorEventListener {
    private static final String TAG = "AiForegroundService";
    private static final String CHANNEL_ID = "viluong_ai_247";
    private static final String MEDIA_CHANNEL_ID = "viluong_media_playback";
    private static final int MEDIA_NOTIF_ID = 1002;
    private static final long WAKE_WINDOW_COOLDOWN_MS = 8000L;
    private static final String PREFS_NAME = "vl_wake_service_prefs";
    private static final String KEY_ASSISTANT_ENABLED = "assistant_master_enabled";
    private static final String KEY_LOCK_ENABLED = "lock_screen_assistant_enabled";
    private static final String KEY_WAKE_WORD_ENABLED = "wake_word_master_enabled";
    private static final String KEY_MIC_PAUSED = "assistant_mic_manually_paused";
    private static final String KEY_TING_SOUND_ENABLED = "ting_sound_enabled";
    private static final String KEY_POCKET_DETECTION_ENABLED = "pocket_detection_enabled";
    private static final String KEY_SENSITIVITY_BOOST = "sensitivity_boost_percent";
    private static final String KEY_MIN_NOISE_DB = "min_noise_db";
    private static final String KEY_BUBBLE_TIMEOUT_MS = "bubble_silence_timeout_ms";
    private static final String KEY_CUSTOM_WAKE_WORD = "custom_wake_word";
    public static volatile String customWakeWord = "OK trợ lý";

    public static final String EXTRA_FROM_BOOT = "vl_from_boot";
    public static final String ACTION_SHOW_BUBBLE = "com.viluong.ai.business.ACTION_SHOW_BUBBLE";
    public static final String ACTION_HIDE_BUBBLE = "com.viluong.ai.business.ACTION_HIDE_BUBBLE";
    public static final String ACTION_KEEP_NOTIF_ALIVE = "com.viluong.ai.business.ACTION_KEEP_NOTIF_ALIVE";
    public static final String ACTION_MEDIA_PLAYBACK_ACTIVE = "com.viluong.ai.business.ACTION_MEDIA_PLAYBACK_ACTIVE";
    public static final String ACTION_MEDIA_PREV = "com.viluong.ai.business.ACTION_MEDIA_PREV";
    public static final String ACTION_MEDIA_PLAY_PAUSE = "com.viluong.ai.business.ACTION_MEDIA_PLAY_PAUSE";
    public static final String ACTION_MEDIA_NEXT = "com.viluong.ai.business.ACTION_MEDIA_NEXT";
    public static final String ACTION_MEDIA_CLOSE = "com.viluong.ai.business.ACTION_MEDIA_CLOSE";

    public static volatile boolean assistantMasterEnabled = true;
    public static volatile boolean lockScreenAssistantEnabled = true;
    public static volatile boolean wakeWordMasterEnabled = true;
    public static volatile boolean micManuallyPaused = false;
    public static volatile boolean tingSoundEnabled = true;
    public static volatile boolean pocketDetectionEnabled = false;
    public static volatile boolean inPocketPaused = false;
    public static volatile int sensitivityBoostPercent = 0;
    public static volatile int minNoiseDb = 40;
    public static volatile long bubbleSilenceTimeoutMs = FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS;

    private static volatile boolean wakeListenerPaused = false;
    private static volatile boolean micWasEnabledBeforePocket = false;
    private static volatile AiForegroundService activeService;

    private static volatile boolean mediaActive = false;
    private static volatile boolean mediaPlaying = false;
    private static volatile String mediaTitle = "";
    private static volatile String mediaArtist = "";
    private static volatile long mediaPositionMs = 0L;
    private static volatile long mediaDurationMs = 0L;

    private volatile boolean foregroundStarted = false;
    private volatile boolean micFgsActive = false;
    private boolean notifKeepAliveScheduled = false;

    private PowerManager.WakeLock wakeLock;
    private Handler mainHandler;
    private volatile boolean monitoringAudio = false;
    private volatile boolean wakeCheckInProgress = false;
    private volatile long lastWakeWindowFinishedAtMs = 0L;
    private Thread audioMonitorThread;

    private SensorManager sensorManager;
    private Sensor proximitySensor;
    private boolean proximityListenerRegistered = false;
    private MediaSession mediaSession;

    public static boolean isWakeWordListeningActive() {
        return assistantMasterEnabled
            && wakeWordMasterEnabled
            && !micManuallyPaused
            && !wakeListenerPaused
            && !inPocketPaused;
    }

    public static boolean shouldRunForegroundServiceOnBoot(Context context) {
        loadConfig(context);
        return isWakeWordListeningActive()
            || (assistantMasterEnabled && lockScreenAssistantEnabled)
            || NotificationReaderService.isNotificationAccessGranted(context);
    }

    public static boolean isProximitySensorAvailable(Context context) {
        if (context == null) return false;
        try {
            SensorManager sm = (SensorManager) context.getApplicationContext().getSystemService(Context.SENSOR_SERVICE);
            return sm != null && sm.getDefaultSensor(Sensor.TYPE_PROXIMITY) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void syncWakeLockForComponents(Context context) {
        if (context == null) return;
        AiForegroundService svc = activeService;
        if (svc == null) return;
        try {
            boolean keepAwake = isWakeWordListeningActive()
                || FloatingBubbleService.isSessionActive()
                || MediaPlaybackManager.getInstance(context).isActivelyPlaying();
            if (keepAwake) {
                if (svc.wakeLock == null) {
                    PowerManager pm = (PowerManager) svc.getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        svc.wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::KeepAliveWakeLock");
                    }
                }
                if (svc.wakeLock != null && !svc.wakeLock.isHeld()) {
                    svc.wakeLock.acquire(12 * 60 * 60 * 1000L);
                }
            }
        } catch (Exception ignored) {
        }
    }

    public static void loadConfig(Context context) {
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            assistantMasterEnabled = prefs.getBoolean(KEY_ASSISTANT_ENABLED, true);
            lockScreenAssistantEnabled = prefs.getBoolean(KEY_LOCK_ENABLED, true);
            wakeWordMasterEnabled = prefs.getBoolean(KEY_WAKE_WORD_ENABLED, lockScreenAssistantEnabled);
            micManuallyPaused = prefs.getBoolean(KEY_MIC_PAUSED, false);
            tingSoundEnabled = prefs.getBoolean(KEY_TING_SOUND_ENABLED, true);
            pocketDetectionEnabled = prefs.getBoolean(KEY_POCKET_DETECTION_ENABLED, false);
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
            if (!pocketDetectionEnabled) {
                inPocketPaused = false;
                micWasEnabledBeforePocket = false;
            }
            wakeListenerPaused = !assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused;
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
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, null, enabled);
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, wakeWord, enabled);
    }

    public static void saveConfig(
        Context context,
        boolean lockEnabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord,
        boolean wakeMasterEnabled
    ) {
        saveFullConfig(
            context,
            assistantMasterEnabled,
            lockEnabled,
            wakeMasterEnabled,
            micManuallyPaused,
            tingSoundEnabled,
            pocketDetectionEnabled,
            sensitivityBoost,
            noiseDb,
            silenceTimeoutMs,
            wakeWord
        );
    }

    public static void saveFullConfig(
        Context context,
        boolean masterEnabled,
        boolean lockEnabled,
        boolean wakeMasterEnabled,
        boolean micPaused,
        boolean tingEnabled,
        boolean pocketEnabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord
    ) {
        assistantMasterEnabled = masterEnabled;
        lockScreenAssistantEnabled = lockEnabled;
        wakeWordMasterEnabled = wakeMasterEnabled;
        micManuallyPaused = micPaused;
        tingSoundEnabled = tingEnabled;
        pocketDetectionEnabled = pocketEnabled;
        if (!pocketEnabled) {
            inPocketPaused = false;
            micWasEnabledBeforePocket = false;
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
                    .putBoolean(KEY_ASSISTANT_ENABLED, assistantMasterEnabled)
                    .putBoolean(KEY_LOCK_ENABLED, lockScreenAssistantEnabled)
                    .putBoolean(KEY_WAKE_WORD_ENABLED, wakeWordMasterEnabled)
                    .putBoolean(KEY_MIC_PAUSED, micManuallyPaused)
                    .putBoolean(KEY_TING_SOUND_ENABLED, tingSoundEnabled)
                    .putBoolean(KEY_POCKET_DETECTION_ENABLED, pocketDetectionEnabled)
                    .putInt(KEY_SENSITIVITY_BOOST, sensitivityBoostPercent)
                    .putInt(KEY_MIN_NOISE_DB, minNoiseDb)
                    .putLong(KEY_BUBBLE_TIMEOUT_MS, bubbleSilenceTimeoutMs)
                    .putString(KEY_CUSTOM_WAKE_WORD, customWakeWord)
                    .commit();
            } catch (Exception ignored) {
            }
        }
        syncWakePauseFromSavedState();
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> {
                svc.syncProximitySensorRegistrationOnMain();
                if (isWakeWordListeningActive()) {
                    svc.startLowPowerNoiseGateLoop();
                }
                svc.refreshPersistentNotificationOnMain();
            });
        }
    }

    public static void setPocketDetectionEnabled(Context context, boolean enabled) {
        pocketDetectionEnabled = enabled;
        if (!enabled) {
            inPocketPaused = false;
            micWasEnabledBeforePocket = false;
        }
        if (context != null) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit().putBoolean(KEY_POCKET_DETECTION_ENABLED, enabled).commit();
            } catch (Exception ignored) {
            }
        }
        syncWakePauseFromSavedState();
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::syncProximitySensorRegistrationOnMain);
        }
    }

    public static void syncWakePauseFromSavedState() {
        boolean shouldPause = !assistantMasterEnabled
            || !wakeWordMasterEnabled
            || micManuallyPaused
            || inPocketPaused
            || FloatingBubbleService.isSessionActive();
        wakeListenerPaused = shouldPause;
        AiForegroundService svc = activeService;
        if (svc != null) {
            AudioCoordinator coord = AudioCoordinator.getInstance(svc);
            coord.setWakeListenerPaused(shouldPause);
            if (shouldPause) {
                svc.wakeCheckInProgress = false;
                if (micManuallyPaused || !assistantMasterEnabled || !wakeWordMasterEnabled) {
                    coord.stopCommandRecognition();
                }
            } else {
                svc.startLowPowerNoiseGateLoop();
            }
            if (svc.mainHandler != null) {
                svc.mainHandler.post(svc::refreshPersistentNotificationOnMain);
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

    public static void setWakeListenerPaused(boolean paused) {
        boolean effectivePaused = paused || !assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused;
        wakeListenerPaused = effectivePaused;
        AiForegroundService svc = activeService;
        if (svc != null) {
            AudioCoordinator.getInstance(svc).setWakeListenerPaused(effectivePaused);
            if (effectivePaused) {
                svc.wakeCheckInProgress = false;
            }
        }
    }

    public static void refreshAfterPermissionGrant(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);
        boolean shouldRunService = shouldRunForegroundServiceOnBoot(appCtx);
        if (!shouldRunService) {
            syncWakePauseFromSavedState();
            return;
        }
        if (appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
            && !NotificationReaderService.isNotificationAccessGranted(appCtx)) {
            return;
        }
        boolean canWake = assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused && !inPocketPaused;
        if (!FloatingBubbleService.isSessionActive()) {
            wakeListenerPaused = !canWake;
        }
        AudioCoordinator.getInstance(appCtx).setWakeListenerPaused(wakeListenerPaused || !canWake);
        AiForegroundService svc = activeService;
        if (svc != null) {
            if (svc.mainHandler != null) {
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, null);
                    svc.syncProximitySensorRegistrationOnMain();
                    if (isWakeWordListeningActive()) {
                        svc.startLowPowerNoiseGateLoop();
                    }
                    svc.refreshPersistentNotificationOnMain();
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
        loadConfig(context);
        KeyguardManager km = (KeyguardManager) context.getSystemService(KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        if (locked && (!assistantMasterEnabled || !lockScreenAssistantEnabled)) {
            return;
        }
        FloatingBubbleService.startWakeSession(context, "", locked, "manual_bubble");
    }

    public static void hideOverlayBubble(Context context) {
        FloatingBubbleService.dismissSession(context, 0L);
        syncWakePauseFromSavedState();
    }

    public static boolean isOverlayBubbleVisible() {
        return FloatingBubbleService.isOverlayVisible();
    }

    public static void updateMediaSessionState(
        Context context,
        boolean active,
        boolean playing,
        String title,
        String artist,
        long positionMs,
        long durationMs
    ) {
        mediaActive = active;
        mediaPlaying = playing;
        mediaTitle = title != null ? title : "";
        mediaArtist = artist != null ? artist : "";
        mediaPositionMs = Math.max(0L, positionMs);
        mediaDurationMs = Math.max(0L, durationMs);
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::syncMediaSessionOnMain);
            return;
        }
        if (active && context != null && (ViLuongBridgePlugin.isAppInForeground() || Build.VERSION.SDK_INT < Build.VERSION_CODES.S)) {
            try {
                Intent intent = new Intent(context.getApplicationContext(), AiForegroundService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.getApplicationContext().startForegroundService(intent);
                } else {
                    context.getApplicationContext().startService(intent);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public static void clearMediaSessionState(Context context) {
        mediaActive = false;
        mediaPlaying = false;
        mediaTitle = "";
        mediaArtist = "";
        mediaPositionMs = 0L;
        mediaDurationMs = 0L;
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::clearMediaSessionOnMain);
        } else if (context != null) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(MEDIA_NOTIF_ID);
            } catch (Exception ignored) {
            }
        }
    }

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
            && (noAccent.equals(customNoAccent)
                || noAccent.startsWith(customNoAccent + " ")
                || noAccent.contains(" " + customNoAccent))) {
            return true;
        }

        return noAccent.contains("ok tro ly")
            || noAccent.contains("okay tro ly")
            || noAccent.contains("okie tro ly")
            || noAccent.contains("o ke tro ly")
            || noAccent.contains("ok cho ly")
            || noAccent.contains("ok to ly")
            || noAccent.contains("hey vi luong")
            || noAccent.contains("hay vi luong")
            || noAccent.contains("ay vi luong");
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
                wakeLock.acquire(12 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
        syncProximitySensorRegistrationOnMain();
        if (mediaActive) {
            syncMediaSessionOnMain();
        }
    }

    private void syncProximitySensorRegistrationOnMain() {
        try {
            if (sensorManager == null) {
                sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
                if (sensorManager != null) {
                    proximitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY);
                }
            }
            if (sensorManager == null || proximitySensor == null) {
                inPocketPaused = false;
                proximityListenerRegistered = false;
                return;
            }
            boolean shouldListen = pocketDetectionEnabled && assistantMasterEnabled;
            if (shouldListen && !proximityListenerRegistered) {
                sensorManager.registerListener(this, proximitySensor, SensorManager.SENSOR_DELAY_NORMAL);
                proximityListenerRegistered = true;
            } else if (!shouldListen && proximityListenerRegistered) {
                sensorManager.unregisterListener(this);
                proximityListenerRegistered = false;
                inPocketPaused = false;
                micWasEnabledBeforePocket = false;
                ViLuongBridgePlugin.emitPocketStateChanged(false, false);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null || event.sensor.getType() != Sensor.TYPE_PROXIMITY) {
            return;
        }
        if (!pocketDetectionEnabled || !assistantMasterEnabled) {
            return;
        }
        float distance = (event.values != null && event.values.length > 0) ? event.values[0] : 5.0f;
        float threshold = Math.min(event.sensor.getMaximumRange(), 3.0f);
        if (threshold <= 0f) threshold = 1.0f;
        boolean nearPocket = distance < threshold;
        if (nearPocket && !inPocketPaused) {
            micWasEnabledBeforePocket = assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused;
            inPocketPaused = true;
            wakeCheckInProgress = false;
            syncWakePauseFromSavedState();
            ViLuongBridgePlugin.emitPocketStateChanged(true, true);
        } else if (!nearPocket && inPocketPaused) {
            inPocketPaused = false;
            boolean shouldRestore = micWasEnabledBeforePocket && assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused;
            micWasEnabledBeforePocket = false;
            syncWakePauseFromSavedState();
            if (shouldRestore) {
                startLowPowerNoiseGateLoop();
            }
            ViLuongBridgePlugin.emitPocketStateChanged(true, false);
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // Not used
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

        String subtitle;
        if (inPocketPaused) {
            subtitle = "Đang tạm nghỉ mic trong túi (Vẫn đọc thông báo quan trọng)";
        } else if (isWakeWordListeningActive()) {
            subtitle = "Đang chờ \"" + customWakeWord + "\" (Lọc ồn " + minNoiseDb + "dB)";
        } else {
            subtitle = "Đang chạy nền đọc thông báo (Mic trợ lý đang tắt)";
        }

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

    private void refreshPersistentNotificationOnMain() {
        if (!foregroundStarted) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(1001, buildPersistentNotification());
            }
        } catch (Exception ignored) {
        }
    }

    private void syncMediaSessionOnMain() {
        if (!mediaActive || mediaTitle.isEmpty()) {
            clearMediaSessionOnMain();
            return;
        }
        try {
            if (mediaSession == null) {
                mediaSession = new MediaSession(this, "ViLuongMediaSession");
                mediaSession.setCallback(new MediaSession.Callback() {
                    @Override
                    public void onPlay() {
                        ViLuongBridgePlugin.emitMediaSessionAction("play");
                    }

                    @Override
                    public void onPause() {
                        ViLuongBridgePlugin.emitMediaSessionAction("pause");
                    }

                    @Override
                    public void onSkipToNext() {
                        ViLuongBridgePlugin.emitMediaSessionAction("next");
                    }

                    @Override
                    public void onSkipToPrevious() {
                        ViLuongBridgePlugin.emitMediaSessionAction("prev");
                    }

                    @Override
                    public void onStop() {
                        ViLuongBridgePlugin.emitMediaSessionAction("close");
                        clearMediaSessionOnMain();
                    }

                    @Override
                    public void onSeekTo(long pos) {
                        ViLuongBridgePlugin.emitMediaSessionAction("seek", pos);
                    }
                });
            }

            MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, mediaTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, mediaArtist.isEmpty() ? "VĨ LƯƠNG MUSIC" : mediaArtist);
            if (mediaDurationMs > 0L) {
                metaBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, mediaDurationMs);
            }
            mediaSession.setMetadata(metaBuilder.build());

            long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO
                | PlaybackState.ACTION_STOP;
            PlaybackState pbState = new PlaybackState.Builder()
                .setActions(actions)
                .setState(
                    mediaPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    mediaPositionMs,
                    mediaPlaying ? 1.0f : 0.0f
                )
                .build();
            mediaSession.setPlaybackState(pbState);
            mediaSession.setActive(true);

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    MEDIA_CHANNEL_ID,
                    "Trình phát nhạc Vĩ Lương",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("Điều khiển phát nhạc nền và khóa màn hình.");
                nm.createNotificationChannel(ch);
            }

            int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT;

            PendingIntent openPi = PendingIntent.getActivity(
                this, 200, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), piFlags
            );
            PendingIntent prevPi = PendingIntent.getService(
                this, 201, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_PREV), piFlags
            );
            PendingIntent playPausePi = PendingIntent.getService(
                this, 202, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_PLAY_PAUSE), piFlags
            );
            PendingIntent nextPi = PendingIntent.getService(
                this, 203, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_NEXT), piFlags
            );
            PendingIntent closePi = PendingIntent.getService(
                this, 204, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_CLOSE), piFlags
            );

            Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, MEDIA_CHANNEL_ID)
                : new Notification.Builder(this);

            nb.setContentTitle(mediaTitle)
                .setContentText(mediaArtist.isEmpty() ? (mediaPlaying ? "Đang phát nhạc" : "Đã tạm dừng") : mediaArtist)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentIntent(openPi)
                .setOngoing(mediaPlaying)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Trước", prevPi).build())
                .addAction(new Notification.Action.Builder(
                    mediaPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                    mediaPlaying ? "Tạm dừng" : "Phát",
                    playPausePi
                ).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "Tiếp", nextPi).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Đóng", closePi).build());

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                nb.setStyle(new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));
            }
            nm.notify(MEDIA_NOTIF_ID, nb.build());
        } catch (Exception e) {
            Log.w(TAG, "syncMediaSession error: " + e.getMessage());
        }
    }

    private void clearMediaSessionOnMain() {
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
                mediaSession = null;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(MEDIA_NOTIF_ID);
            }
        } catch (Exception ignored) {
        }
    }

    private void ensureForegroundStartedSafely(boolean fromBoot, String action) {
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean inForeground = ViLuongBridgePlugin.isAppInForeground();

        if (foregroundStarted && ACTION_KEEP_NOTIF_ALIVE.equals(action) && (micFgsActive || !inForeground)) {
            return;
        }

        boolean wantMicFgs = hasMic && (isWakeWordListeningActive() || (assistantMasterEnabled && lockScreenAssistantEnabled)) && (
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
                int fgsType = wantMicFgs
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                startForeground(1001, notification, fgsType);
                foregroundStarted = true;
                micFgsActive = wantMicFgs;
            } else {
                startForeground(1001, notification);
                foregroundStarted = true;
                micFgsActive = wantMicFgs;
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
            syncProximitySensorRegistrationOnMain();

            if (ACTION_SHOW_BUBBLE.equals(action)) {
                boolean locked = isDeviceLocked();
                if (!locked || (assistantMasterEnabled && lockScreenAssistantEnabled)) {
                    FloatingBubbleService.startWakeSession(this, "", locked, "notification_action");
                }
            } else if (ACTION_HIDE_BUBBLE.equals(action)) {
                FloatingBubbleService.dismissSession(this, 0L);
            } else if (ACTION_MEDIA_PREV.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction("prev");
            } else if (ACTION_MEDIA_PLAY_PAUSE.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction(mediaPlaying ? "pause" : "play");
            } else if (ACTION_MEDIA_NEXT.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction("next");
            } else if (ACTION_MEDIA_CLOSE.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction("close");
                clearMediaSessionOnMain();
            } else if (ACTION_MEDIA_PLAYBACK_ACTIVE.equals(action)) {
                if (mediaActive && !mediaTitle.isEmpty()) {
                    syncMediaSessionOnMain();
                }
            } else {
                syncWakePauseFromSavedState();
            }

            NotificationReaderService.ensureRebindIfPermitted(this);
            scheduleNotificationListenerKeepAlive();
            if (isWakeWordListeningActive()) {
                startLowPowerNoiseGateLoop();
            }
            refreshPersistentNotificationOnMain();
        } catch (Exception e) {
            Log.e(TAG, "onStartCommand error", e);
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

    private boolean isMediaPlayingNow() {
        if (mediaPlaying) return true;
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            return am != null && am.isMusicActive();
        } catch (Exception ignored) {
            return false;
        }
    }

    private void startLowPowerNoiseGateLoop() {
        if (monitoringAudio || !isWakeWordListeningActive()) return;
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
                long sinceLastWindow = System.currentTimeMillis() - lastWakeWindowFinishedAtMs;
                boolean inCooldown = lastWakeWindowFinishedAtMs > 0L && sinceLastWindow < WAKE_WINDOW_COOLDOWN_MS;
                boolean shouldYieldMic = !isWakeWordListeningActive()
                    || (locked && !lockScreenAssistantEnabled)
                    || wakeCheckInProgress
                    || inCooldown
                    || isMediaPlayingNow()
                    || FloatingBubbleService.isSessionActive()
                    || coordinator.shouldSuppressWakeAudio();

                if (shouldYieldMic) {
                    try {
                        Thread.sleep(400);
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
                        Thread.sleep(700);
                        continue;
                    }
                    recorder.startRecording();
                    coordinator.setWakeAudioRecordActive(true);
                    short[] buf = new short[Math.min(1600, minBuf)];
                    int hotFrames = 0;
                    while (monitoringAudio) {
                        boolean currentLocked = isDeviceLocked();
                        long elapsedSinceWindow = System.currentTimeMillis() - lastWakeWindowFinishedAtMs;
                        if (!isWakeWordListeningActive()
                            || (currentLocked && !lockScreenAssistantEnabled)
                            || wakeCheckInProgress
                            || (lastWakeWindowFinishedAtMs > 0L && elapsedSinceWindow < WAKE_WINDOW_COOLDOWN_MS)
                            || isMediaPlayingNow()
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
                            double threshold = Math.max(28.0, minNoiseDb - (sensitivityBoostPercent * 0.25));
                            double gateDb = Math.max(threshold, ambientNoiseFloorDb + 10.0);
                            if (db >= gateDb) {
                                hotFrames++;
                                if (hotFrames >= 8) {
                                    ViLuongBridgePlugin.emitAmbientDbLevel(db, currentLocked);
                                    triggeredVoiceGate = true;
                                    break;
                                }
                            } else {
                                hotFrames = 0;
                                if (db > 10.0) {
                                    ambientNoiseFloorDb = (ambientNoiseFloorDb * 0.92) + (db * 0.08);
                                }
                            }
                        } else if (read < 0) {
                            break;
                        }
                        Thread.sleep(60);
                    }
                } catch (InterruptedException ignored) {
                    break;
                } catch (Exception ignored) {
                    try {
                        Thread.sleep(700);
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

                if (triggeredVoiceGate && monitoringAudio && isWakeWordListeningActive()) {
                    runWakeWordRecognitionWindow();
                    while (monitoringAudio && wakeCheckInProgress) {
                        try {
                            Thread.sleep(150);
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
            || isMediaPlayingNow()
            || FloatingBubbleService.isSessionActive()
            || coordinator.shouldSuppressWakeAudio()) {
            return;
        }
        wakeCheckInProgress = true;

        coordinator.startWakeRecognitionWindow(6000L, new AudioCoordinator.WakeWordCallback() {
            @Override
            public void onWakeConfirmed(String transcript, String remainder) {
                lastWakeWindowFinishedAtMs = System.currentTimeMillis();
                wakeCheckInProgress = false;
                onNativeWakeWordConfirmed(remainder);
            }

            @Override
            public void onFinishedWithoutWake() {
                lastWakeWindowFinishedAtMs = System.currentTimeMillis();
                wakeCheckInProgress = false;
            }
        });
    }

    @SuppressLint("InvalidWakeLockTag")
    @SuppressWarnings("deprecation")
    private void onNativeWakeWordConfirmed(String remainder) {
        if (!assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused) {
            return;
        }
        boolean locked = isDeviceLocked();
        if (locked && !lockScreenAssistantEnabled) {
            return;
        }
        String cleanRem = remainder != null ? remainder.trim() : "";

        if (!locked && ViLuongBridgePlugin.isAppInForeground() && ViLuongBridgePlugin.isWebViewBridgeAlive()) {
            if (!cleanRem.isEmpty()) {
                syncWakePauseFromSavedState();
                if (isEndConversationCommand(cleanRem)) {
                    return;
                }
                ViLuongBridgePlugin.emitNativeVoiceCommand(0L, cleanRem, false, "wake_word");
                return;
            }
            setWakeListenerPaused(true);
            ViLuongBridgePlugin.emitLockScreenWakeEvent(false, true, "", "wake_word");
            if (mainHandler != null) {
                mainHandler.postDelayed(() -> {
                    AudioCoordinator coord = AudioCoordinator.getInstance(AiForegroundService.this);
                    if (wakeListenerPaused && !coord.isCommandMicBusy() && !FloatingBubbleService.isSessionActive()) {
                        syncWakePauseFromSavedState();
                    }
                }, 4000L);
            }
            return;
        }

        wakeListenerPaused = true;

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

        boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(this);
        long sessionId = FloatingBubbleService.startWakeSession(this, cleanRem, locked, "wake_word");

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
        inPocketPaused = false;
        micWasEnabledBeforePocket = false;
        if (sensorManager != null && proximityListenerRegistered) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Exception ignored) {
            }
            proximityListenerRegistered = false;
        }
        clearMediaSessionOnMain();
        if (audioMonitorThread != null) {
            audioMonitorThread.interrupt();
            audioMonitorThread = null;
        }
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        setWakeListenerPaused(true);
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
