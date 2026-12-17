package com.viluong.ai.business;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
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
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyManager;

import androidx.core.app.NotificationCompat;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class AiForegroundService extends Service implements SensorEventListener {

    public static final String CHANNEL_ID = "viluong_ai_247_channel";
    public static final int NOTIFICATION_ID = 7086;

    public static final String ACTION_BUBBLE_WAKE_TRIGGER = "com.viluong.ai.business.action.BUBBLE_WAKE_TRIGGER";
    public static final String ACTION_TOGGLE_MIC_PAUSE = "com.viluong.ai.business.action.TOGGLE_MIC_PAUSE";
    public static final String ACTION_TEST_WAKE_BUBBLE = "com.viluong.ai.business.action.TEST_WAKE_BUBBLE";
    public static final String ACTION_KEEP_NOTIF_ALIVE = "com.viluong.ai.business.action.KEEP_NOTIF_ALIVE";
    public static final String ACTION_MEDIA_PLAYBACK_ACTIVE = "com.viluong.ai.business.action.MEDIA_PLAYBACK_ACTIVE";
    public static final String EXTRA_FROM_BOOT = "extra_from_boot";

    public static final String PREFS_NAME = "vl_ai_runtime_prefs";
    public static final String KEY_ASSISTANT_ENABLED = "assistant_master_enabled";
    public static final String KEY_LOCK_SCREEN_ENABLED = "lock_screen_assistant_enabled";
    public static final String KEY_WAKE_WORD_ENABLED = "wake_word_master_enabled";
    public static final String KEY_MIC_MANUALLY_PAUSED = "mic_manually_paused";
    public static final String KEY_TING_SOUND_ENABLED = "ting_sound_enabled";
    public static final String KEY_POCKET_DETECTION_ENABLED = "pocket_detection_enabled";
    public static final String KEY_SENSITIVITY_BOOST = "sensitivity_boost_percent";
    public static final String KEY_MIN_NOISE_DB = "min_noise_db";
    public static final String KEY_SILENCE_TIMEOUT_MS = "bubble_silence_timeout_ms";
    public static final String KEY_CUSTOM_WAKE_WORD = "custom_wake_word";

    public static final String KEY_MEDIA_ACTIVE = "media_session_active";
    public static final String KEY_MEDIA_PLAYING = "media_session_playing";
    public static final String KEY_MEDIA_TITLE = "media_session_title";
    public static final String KEY_MEDIA_ARTIST = "media_session_artist";
    public static final String KEY_MEDIA_POSITION_MS = "media_session_position_ms";
    public static final String KEY_MEDIA_DURATION_MS = "media_session_duration_ms";

    public static volatile boolean assistantMasterEnabled = true;
    public static volatile boolean lockScreenAssistantEnabled = true;
    public static volatile boolean wakeWordMasterEnabled = true;
    public static volatile boolean micManuallyPaused = false;
    public static volatile boolean tingSoundEnabled = false;
    public static volatile boolean pocketDetectionEnabled = false;
    public static volatile boolean inPocketPaused = false;
    public static volatile int sensitivityBoostPercent = 65;
    public static volatile int minNoiseDb = 24;
    public static volatile long bubbleSilenceTimeoutMs = 4500L;
    public static volatile String customWakeWord = "ok trợ lý";
    public static volatile boolean serviceRunning = false;
    public static volatile boolean micForegroundTypeActive = false;

    private static volatile AiForegroundService activeService;
    private static volatile boolean wakeListenerPaused = false;
    private static volatile boolean isListeningWakeWord = false;
    private static volatile long lastWakeTriggerMs = 0L;
    private static volatile long lastAmbientEmitMs = 0L;
    private static volatile boolean configLoaded = false;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService meterExecutor = Executors.newSingleThreadExecutor();

    private SpeechRecognizer wakeRecognizer;
    private PowerManager.WakeLock cpuWakeLock;
    private SensorManager sensorManager;
    private Sensor proximitySensor;
    private TelephonyManager telephonyManager;
    private PhoneStateListener legacyPhoneListener;
    private Object modernTelephonyCallback;
    private BroadcastReceiver screenStateReceiver;

    private volatile boolean ambientMeterRunning = false;

    private final Runnable restartWakeRunnable = new Runnable() {
        @Override
        public void run() {
            if (!serviceRunning) return;
            if (!canRunWakeWordLoop()) {
                stopWakeRecognizerSafe();
                return;
            }
            startWakeRecognizerSafe();
        }
    };

    private final Runnable ambientMeterRunnable = new Runnable() {
        @Override
        public void run() {
            if (!serviceRunning) return;
            if (shouldSampleAmbientNoise()) {
                sampleAmbientDbOnce();
            }
            mainHandler.postDelayed(this, 2500L);
        }
    };

    public static boolean isServiceRunning() {
        return serviceRunning && activeService != null;
    }

    public static boolean isMicForegroundTypeActive() {
        return micForegroundTypeActive;
    }

    public static boolean isWakeWordListeningActive() {
        return isListeningWakeWord && !wakeListenerPaused;
    }

    public static boolean shouldRunForegroundServiceOnBoot(Context ctx) {
        if (ctx == null) return false;
        loadConfig(ctx);
        return assistantMasterEnabled || wakeWordMasterEnabled;
    }

    public static boolean isProximitySensorAvailable(Context ctx) {
        if (ctx == null) return false;
        try {
            SensorManager sm = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
            return sm != null && sm.getDefaultSensor(Sensor.TYPE_PROXIMITY) != null;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static void loadConfig(Context ctx) {
        if (ctx == null) return;
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        assistantMasterEnabled = prefs.getBoolean(KEY_ASSISTANT_ENABLED, true);
        lockScreenAssistantEnabled = prefs.getBoolean(KEY_LOCK_SCREEN_ENABLED, true);
        wakeWordMasterEnabled = prefs.getBoolean(KEY_WAKE_WORD_ENABLED, true);
        micManuallyPaused = prefs.getBoolean(KEY_MIC_MANUALLY_PAUSED, false);
        tingSoundEnabled = false;
        pocketDetectionEnabled = prefs.getBoolean(KEY_POCKET_DETECTION_ENABLED, false);
        sensitivityBoostPercent = Math.max(0, Math.min(100, prefs.getInt(KEY_SENSITIVITY_BOOST, 65)));
        minNoiseDb = Math.max(10, Math.min(75, prefs.getInt(KEY_MIN_NOISE_DB, 24)));
        bubbleSilenceTimeoutMs = Math.max(2500L, Math.min(15000L, prefs.getLong(KEY_SILENCE_TIMEOUT_MS, 4500L)));
        String savedWake = prefs.getString(KEY_CUSTOM_WAKE_WORD, "ok trợ lý");
        customWakeWord = (savedWake != null && !savedWake.trim().isEmpty()) ? savedWake.trim() : "ok trợ lý";
        configLoaded = true;
    }

    public static void saveFullConfig(
        Context ctx,
        boolean assistantEnabled,
        boolean lockEnabled,
        boolean wakeMicEnabled,
        boolean micPaused,
        boolean tingEnabled,
        boolean pocketEnabled,
        int sensitivity,
        int noiseDb,
        int timeoutMs,
        String wakeWord
    ) {
        if (ctx == null) return;
        String cleanWake = (wakeWord != null && !wakeWord.trim().isEmpty())
            ? wakeWord.trim()
            : (customWakeWord != null && !customWakeWord.trim().isEmpty() ? customWakeWord.trim() : "ok trợ lý");
        int clampedSens = Math.max(0, Math.min(100, sensitivity));
        int clampedNoise = Math.max(10, Math.min(75, noiseDb));
        long clampedTimeout = Math.max(2500L, Math.min(15000L, timeoutMs));

        assistantMasterEnabled = assistantEnabled;
        lockScreenAssistantEnabled = lockEnabled;
        wakeWordMasterEnabled = wakeMicEnabled;
        micManuallyPaused = micPaused;
        tingSoundEnabled = false;
        pocketDetectionEnabled = pocketEnabled;
        sensitivityBoostPercent = clampedSens;
        minNoiseDb = clampedNoise;
        bubbleSilenceTimeoutMs = clampedTimeout;
        customWakeWord = cleanWake;
        configLoaded = true;

        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(KEY_ASSISTANT_ENABLED, assistantMasterEnabled)
            .putBoolean(KEY_LOCK_SCREEN_ENABLED, lockScreenAssistantEnabled)
            .putBoolean(KEY_WAKE_WORD_ENABLED, wakeWordMasterEnabled)
            .putBoolean(KEY_MIC_MANUALLY_PAUSED, micManuallyPaused)
            .putBoolean(KEY_TING_SOUND_ENABLED, false)
            .putBoolean(KEY_POCKET_DETECTION_ENABLED, pocketDetectionEnabled)
            .putInt(KEY_SENSITIVITY_BOOST, sensitivityBoostPercent)
            .putInt(KEY_MIN_NOISE_DB, minNoiseDb)
            .putLong(KEY_SILENCE_TIMEOUT_MS, bubbleSilenceTimeoutMs)
            .putString(KEY_CUSTOM_WAKE_WORD, customWakeWord)
            .apply();

        AiForegroundService svc = activeService;
        if (svc != null) {
            svc.updateProximityRegistration();
            svc.updateForegroundNotification();
        }
    }

    public static void saveConfig(
        Context ctx,
        boolean lockEnabled,
        int sensitivity,
        int noiseDb,
        long timeoutMs,
        String wakeWord,
        boolean wakeEnabled
    ) {
        loadConfig(ctx);
        saveFullConfig(
            ctx,
            assistantMasterEnabled,
            lockEnabled,
            wakeEnabled,
            micManuallyPaused,
            false,
            pocketDetectionEnabled,
            sensitivity,
            noiseDb,
            (int) timeoutMs,
            wakeWord
        );
    }

    public static void saveConfig(
        Context ctx,
        boolean lockEnabled,
        int sensitivity,
        int noiseDb,
        long timeoutMs
    ) {
        loadConfig(ctx);
        saveConfig(
            ctx,
            lockEnabled,
            sensitivity,
            noiseDb,
            timeoutMs,
            customWakeWord,
            wakeWordMasterEnabled
        );
    }

    public static void setPocketDetectionEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return;
        loadConfig(ctx);
        boolean supported = isProximitySensorAvailable(ctx);
        boolean finalEnabled = supported && enabled;
        pocketDetectionEnabled = finalEnabled;
        if (!finalEnabled) {
            inPocketPaused = false;
        }
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_POCKET_DETECTION_ENABLED, finalEnabled)
            .apply();

        ViLuongBridgePlugin.emitPocketStateChanged(finalEnabled, inPocketPaused);
        AudioCoordinator.getInstance(ctx).setPocketState(inPocketPaused);

        AiForegroundService svc = activeService;
        if (svc != null) {
            svc.updateProximityRegistration();
        }
        syncWakePauseFromSavedState();
    }

    public static void setWakeListenerPaused(boolean paused) {
        wakeListenerPaused = paused;
        AiForegroundService svc = activeService;
        if (svc == null) return;
        svc.mainHandler.post(() -> {
            if (paused || !svc.canRunWakeWordLoop()) {
                svc.stopWakeRecognizerSafe();
            } else {
                svc.scheduleWakeRestart(180L);
            }
        });
    }

    public static void syncWakePauseFromSavedState() {
        AiForegroundService svc = activeService;
        if (svc == null) return;
        loadConfig(svc);
        svc.mainHandler.post(() -> {
            if (!svc.canRunWakeWordLoop()) {
                wakeListenerPaused = true;
                svc.stopWakeRecognizerSafe();
            } else {
                wakeListenerPaused = false;
                svc.scheduleWakeRestart(220L);
            }
            svc.updateForegroundNotification();
        });
    }

    public static void refreshAfterPermissionGrant(Context ctx) {
        if (ctx == null) return;
        loadConfig(ctx);
        AiForegroundService svc = activeService;
        if (svc != null) {
            svc.mainHandler.post(() -> {
                svc.promoteForegroundWithMicIfPermitted();
                svc.updateProximityRegistration();
                svc.updateForegroundNotification();
                if (svc.canRunWakeWordLoop()) {
                    wakeListenerPaused = false;
                    svc.scheduleWakeRestart(150L);
                }
            });
        } else {
            try {
                Intent i = new Intent(ctx, AiForegroundService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(i);
                } else {
                    ctx.startService(i);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    public static void showOverlayBubble(Context ctx) {
        if (ctx == null) return;
        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        FloatingBubbleService.startWakeSession(ctx, "", locked, "overlay_button");
    }

    public static void hideOverlayBubble(Context ctx) {
        if (ctx == null) return;
        FloatingBubbleService.dismissSession(ctx, 0L);
        syncWakePauseFromSavedState();
    }

    public static void updateMediaSessionState(
        Context ctx,
        boolean active,
        boolean playing,
        String title,
        String artist,
        long positionMs,
        long durationMs
    ) {
        if (ctx == null) return;
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_MEDIA_ACTIVE, active)
            .putBoolean(KEY_MEDIA_PLAYING, playing)
            .putString(KEY_MEDIA_TITLE, title != null ? title : "")
            .putString(KEY_MEDIA_ARTIST, artist != null ? artist : "")
            .putLong(KEY_MEDIA_POSITION_MS, Math.max(0L, positionMs))
            .putLong(KEY_MEDIA_DURATION_MS, Math.max(0L, durationMs))
            .apply();
    }

    public static void clearMediaSessionState(Context ctx) {
        if (ctx == null) return;
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_MEDIA_ACTIVE, false)
            .putBoolean(KEY_MEDIA_PLAYING, false)
            .putString(KEY_MEDIA_TITLE, "")
            .putString(KEY_MEDIA_ARTIST, "")
            .putLong(KEY_MEDIA_POSITION_MS, 0L)
            .putLong(KEY_MEDIA_DURATION_MS, 0L)
            .apply();
    }

    public static boolean isExactWakeWord(String text) {
        if (text == null || text.trim().isEmpty()) return false;
        String normHeard = normalizeVietnamese(text);
        if (normHeard.isEmpty()) return false;

        List<String> triggers = new ArrayList<>();
        String normCustom = normalizeVietnamese(customWakeWord);
        if (!normCustom.isEmpty()) {
            triggers.add(normCustom);
        }
        triggers.add("ok tro ly");
        triggers.add("o ke tro ly");
        triggers.add("vi luong oi");
        triggers.add("tro ly oi");

        for (String trig : triggers) {
            if (!trig.isEmpty() && normHeard.contains(trig)) {
                return true;
            }
        }
        return false;
    }

    public static String extractAfterWakeWord(String text) {
        if (text == null || text.trim().isEmpty()) return "";
        String normHeard = normalizeVietnamese(text);
        if (normHeard.isEmpty()) return "";

        List<String> triggers = new ArrayList<>();
        String normCustom = normalizeVietnamese(customWakeWord);
        if (!normCustom.isEmpty()) {
            triggers.add(normCustom);
        }
        triggers.add("ok tro ly");
        triggers.add("o ke tro ly");
        triggers.add("vi luong oi");
        triggers.add("tro ly oi");

        for (String trig : triggers) {
            if (!trig.isEmpty()) {
                int idx = normHeard.indexOf(trig);
                if (idx >= 0) {
                    return normHeard.substring(idx + trig.length()).trim();
                }
            }
        }
        return "";
    }

    public static boolean isEndConversationCommand(String text) {
        if (text == null || text.trim().isEmpty()) return false;
        String norm = normalizeVietnamese(text);
        return norm.equals("thoi")
            || norm.equals("dung")
            || norm.equals("tat di")
            || norm.equals("nghi")
            || norm.equals("ket thuc")
            || norm.contains("dung tro ly")
            || norm.contains("tat tro ly");
    }

    public static void syncWakeLockForComponents(Context ctx) {
        AiForegroundService svc = activeService;
        if (svc == null) return;
        svc.mainHandler.post(() -> {
            AudioCoordinator coord = AudioCoordinator.getInstance(svc);
            if (svc.canRunWakeWordLoop() || coord.isAnyTtsSpeaking() || coord.isCommandMicBusy()) {
                svc.acquireCpuWakeLock();
            } else {
                svc.releaseCpuWakeLock();
            }
        });
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        serviceRunning = true;
        loadConfig(this);
        createNotificationChannel();
        startForegroundCompat(buildForegroundNotification());
        acquireCpuWakeLock();
        registerScreenStateReceiver();
        registerCallStateListener();
        updateProximityRegistration();
        AudioCoordinator.getInstance(this).scheduleDrainSpeechQueue();

        mainHandler.removeCallbacks(ambientMeterRunnable);
        mainHandler.postDelayed(ambientMeterRunnable, 1200L);

        if (canRunWakeWordLoop()) {
            wakeListenerPaused = false;
            scheduleWakeRestart(350L);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        serviceRunning = true;
        if (!configLoaded) {
            loadConfig(this);
        }
        promoteForegroundWithMicIfPermitted();
        updateForegroundNotification();

        if (intent != null && intent.getAction() != null) {
            String action = intent.getAction();
            if (ACTION_TOGGLE_MIC_PAUSE.equals(action)) {
                boolean nextPaused = !micManuallyPaused;
                saveFullConfig(
                    this,
                    assistantMasterEnabled,
                    lockScreenAssistantEnabled,
                    wakeWordMasterEnabled,
                    nextPaused,
                    false,
                    pocketDetectionEnabled,
                    sensitivityBoostPercent,
                    minNoiseDb,
                    (int) bubbleSilenceTimeoutMs,
                    customWakeWord
                );
                syncWakePauseFromSavedState();
            } else if (ACTION_TEST_WAKE_BUBBLE.equals(action) || ACTION_BUBBLE_WAKE_TRIGGER.equals(action)) {
                String rem = intent.getStringExtra("remainder");
                boolean locked = isDeviceLocked();
                FloatingBubbleService.startWakeSession(this, rem, locked, "quick_tile_or_service");
            } else if (ACTION_KEEP_NOTIF_ALIVE.equals(action)) {
                updateForegroundNotification();
            }
        }

        if (canRunWakeWordLoop() && !wakeListenerPaused && !isListeningWakeWord) {
            scheduleWakeRestart(200L);
        }
        return START_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "VĨ LƯƠNG AI BUSINESS 24/7",
                    NotificationManager.IMPORTANCE_LOW
                );
                channel.setDescription("Duy trì trợ lý giọng nói, đọc thông báo và tác vụ nền ổn định");
                channel.setSound(null, null);
                channel.enableVibration(false);
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildForegroundNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent contentPi = PendingIntent.getActivity(this, 701, openIntent, piFlags);

        Intent wakeIntent = new Intent(this, AiForegroundService.class);
        wakeIntent.setAction(ACTION_TEST_WAKE_BUBBLE);
        PendingIntent wakePi = PendingIntent.getService(this, 702, wakeIntent, piFlags);

        Intent toggleMicIntent = new Intent(this, AiForegroundService.class);
        toggleMicIntent.setAction(ACTION_TOGGLE_MIC_PAUSE);
        PendingIntent toggleMicPi = PendingIntent.getService(this, 703, toggleMicIntent, piFlags);

        String statusLine;
        if (!assistantMasterEnabled) {
            statusLine = "Trợ lý đang tắt";
        } else if (inPocketPaused) {
            statusLine = "Đang ở trong túi — tạm nghỉ nghe";
        } else if (micManuallyPaused || !wakeWordMasterEnabled) {
            statusLine = "Đang tạm dừng nghe wake word";
        } else {
            statusLine = "Đang trực \"" + customWakeWord + "\" • Sẵn sàng";
        }

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("VĨ LƯƠNG AI BUSINESS")
            .setContentText(statusLine)
            .setContentIntent(contentPi)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, "Gọi Trợ Lý", wakePi)
            .addAction(0, micManuallyPaused ? "Bật Mic" : "Tạm Dừng", toggleMicPi)
            .build();
    }

    private void startForegroundCompat(Notification notif) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                if (hasRecordAudioPermission()) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                    micForegroundTypeActive = true;
                } else {
                    micForegroundTypeActive = false;
                }
                startForeground(NOTIFICATION_ID, notif, fgsType);
            } else {
                micForegroundTypeActive = hasRecordAudioPermission();
                startForeground(NOTIFICATION_ID, notif);
            }
        } catch (Throwable t) {
            try {
                micForegroundTypeActive = false;
                startForeground(NOTIFICATION_ID, notif);
            } catch (Throwable ignored) {
            }
        }
    }

    private void promoteForegroundWithMicIfPermitted() {
        try {
            startForegroundCompat(buildForegroundNotification());
        } catch (Throwable ignored) {
        }
    }

    private void updateForegroundNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, buildForegroundNotification());
            }
        } catch (Throwable ignored) {
        }
    }

    private void acquireCpuWakeLock() {
        try {
            if (cpuWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    cpuWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI:WakeWordCpuLock");
                    cpuWakeLock.setReferenceCounted(false);
                }
            }
            if (cpuWakeLock != null && !cpuWakeLock.isHeld()) {
                cpuWakeLock.acquire();
            }
        } catch (Throwable ignored) {
        }
    }

    private void releaseCpuWakeLock() {
        try {
            if (cpuWakeLock != null && cpuWakeLock.isHeld()) {
                cpuWakeLock.release();
            }
        } catch (Throwable ignored) {
        }
    }

    private boolean hasRecordAudioPermission() {
        return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean canRunWakeWordLoop() {
        if (!assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused) {
            return false;
        }
        if (wakeListenerPaused) {
            return false;
        }
        if (FloatingBubbleService.isSessionActive()) {
            return false;
        }
        AudioCoordinator coord = AudioCoordinator.getInstance(this);
        if (coord.isCommandMicBusy() || coord.isNativeTtsSpeaking() || coord.isJsTtsSpeaking()) {
            return false;
        }
        if (isDeviceLocked() && !lockScreenAssistantEnabled) {
            return false;
        }
        return hasRecordAudioPermission();
    }

    private void scheduleWakeRestart(long delayMs) {
        mainHandler.removeCallbacks(restartWakeRunnable);
        mainHandler.postDelayed(restartWakeRunnable, Math.max(80L, delayMs));
    }

    private void stopWakeRecognizerSafe() {
        mainHandler.removeCallbacks(restartWakeRunnable);
        isListeningWakeWord = false;
        if (wakeRecognizer != null) {
            try {
                wakeRecognizer.stopListening();
            } catch (Throwable ignored) {
            }
            try {
                wakeRecognizer.cancel();
            } catch (Throwable ignored) {
            }
            try {
                wakeRecognizer.destroy();
            } catch (Throwable ignored) {
            }
            wakeRecognizer = null;
        }
    }

    private void startWakeRecognizerSafe() {
        if (!canRunWakeWordLoop()) {
            stopWakeRecognizerSafe();
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            scheduleWakeRestart(4000L);
            return;
        }
        stopWakeRecognizerSafe();

        try {
            wakeRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            wakeRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    isListeningWakeWord = true;
                }

                @Override
                public void onBeginningOfSpeech() {}

                @Override
                public void onRmsChanged(float rmsdB) {}

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {
                    isListeningWakeWord = false;
                }

                @Override
                public void onError(int error) {
                    isListeningWakeWord = false;
                    destroyWakeRecognizerInstanceOnly();
                    if (!canRunWakeWordLoop()) return;
                    long delay = 600L;
                    if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        delay = 350L;
                    } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                        delay = 1100L;
                    } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        return;
                    }
                    scheduleWakeRestart(delay);
                }

                @Override
                public void onResults(Bundle results) {
                    isListeningWakeWord = false;
                    String text = extractBestText(results);
                    destroyWakeRecognizerInstanceOnly();
                    if (!text.isEmpty() && evaluateWakePhrase(text)) {
                        return;
                    }
                    if (canRunWakeWordLoop()) {
                        scheduleWakeRestart(280L);
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    String partial = extractBestText(partialResults);
                    if (!partial.isEmpty()) {
                        evaluateWakePhrase(partial);
                    }
                }

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "vi-VN");
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
            wakeRecognizer.startListening(intent);
            isListeningWakeWord = true;
        } catch (Throwable t) {
            isListeningWakeWord = false;
            destroyWakeRecognizerInstanceOnly();
            if (canRunWakeWordLoop()) {
                scheduleWakeRestart(1500L);
            }
        }
    }

    private void destroyWakeRecognizerInstanceOnly() {
        if (wakeRecognizer != null) {
            try {
                wakeRecognizer.cancel();
            } catch (Throwable ignored) {
            }
            try {
                wakeRecognizer.destroy();
            } catch (Throwable ignored) {
            }
            wakeRecognizer = null;
        }
    }

    private static String extractBestText(Bundle bundle) {
        if (bundle == null) return "";
        ArrayList<String> list = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null) {
            for (String s : list) {
                if (s != null && !s.trim().isEmpty()) {
                    return s.trim();
                }
            }
        }
        return "";
    }

    private static String normalizeVietnamese(String raw) {
        if (raw == null) return "";
        String lower = raw.toLowerCase(Locale.ROOT).trim();
        String decomposed = Normalizer.normalize(lower, Normalizer.Form.NFD);
        String withoutMarks = Pattern.compile("\\p{InCombiningDiacriticalMarks}+").matcher(decomposed).replaceAll("");
        withoutMarks = withoutMarks.replace('đ', 'd').replace('Đ', 'd');
        return withoutMarks.replaceAll("[^a-z0-9\\s]", " ").replaceAll("\\s+", " ").trim();
    }

    private boolean evaluateWakePhrase(String heardText) {
        long now = System.currentTimeMillis();
        if (now - lastWakeTriggerMs < 1600L) {
            return false;
        }
        if (FloatingBubbleService.isSessionActive()) {
            return false;
        }
        String normHeard = normalizeVietnamese(heardText);
        if (normHeard.isEmpty()) return false;

        List<String> triggers = new ArrayList<>();
        String normCustom = normalizeVietnamese(customWakeWord);
        if (!normCustom.isEmpty()) {
            triggers.add(normCustom);
        }
        triggers.add("ok tro ly");
        triggers.add("o ke tro ly");
        triggers.add("vi luong oi");
        triggers.add("tro ly oi");

        String matchedPhrase = null;
        for (String trig : triggers) {
            if (!trig.isEmpty() && normHeard.contains(trig)) {
                matchedPhrase = trig;
                break;
            }
        }
        if (matchedPhrase == null) {
            return false;
        }

        lastWakeTriggerMs = now;
        wakeListenerPaused = true;
        stopWakeRecognizerSafe();

        String remainder = "";
        int idx = normHeard.indexOf(matchedPhrase);
        if (idx >= 0) {
            String after = normHeard.substring(idx + matchedPhrase.length()).trim();
            if (!after.isEmpty()) {
                remainder = after;
            }
        }

        boolean locked = isDeviceLocked();
        ViLuongBridgePlugin.emitLockScreenWakeEvent(locked, true, remainder, "wake_word");

        if (FloatingBubbleService.canDrawOverlaySafely(this)) {
            FloatingBubbleService.startWakeSession(this, remainder, locked, "wake_word");
        } else if (!ViLuongBridgePlugin.isAppInForeground()) {
            try {
                Intent launch = new Intent(this, MainActivity.class);
                launch.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, locked);
                launch.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, true);
                launch.putExtra("extra_voice_remainder", remainder);
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(launch);
            } catch (Throwable ignored) {
            }
        }
        return true;
    }

    private boolean shouldSampleAmbientNoise() {
        if (!assistantMasterEnabled || micManuallyPaused || inPocketPaused || !hasRecordAudioPermission()) {
            return false;
        }
        if (isListeningWakeWord || AudioCoordinator.getInstance(this).isCommandMicBusy()) {
            return false;
        }
        return ViLuongBridgePlugin.isAppInForeground();
    }

    private void sampleAmbientDbOnce() {
        if (ambientMeterRunning) return;
        ambientMeterRunning = true;
        meterExecutor.execute(() -> {
            AudioRecord recorder = null;
            try {
                int sampleRate = 16000;
                int minBuf = AudioRecord.getMinBufferSize(
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                if (minBuf <= 0) return;

                recorder = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(minBuf, 2048)
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    return;
                }
                recorder.startRecording();
                short[] buf = new short[1024];
                int read = recorder.read(buf, 0, buf.length);
                if (read > 0) {
                    double sumSq = 0.0;
                    for (int i = 0; i < read; i++) {
                        double v = buf[i] / 32768.0;
                        sumSq += v * v;
                    }
                    double rms = Math.sqrt(sumSq / read);
                    double db = rms > 1e-7 ? Math.max(0.0, Math.min(100.0, 20.0 * Math.log10(rms) + 90.0)) : 0.0;
                    long now = System.currentTimeMillis();
                    if (now - lastAmbientEmitMs >= 2400L) {
                        lastAmbientEmitMs = now;
                        ViLuongBridgePlugin.emitAmbientDbLevel(Math.round(db * 10.0) / 10.0, isDeviceLocked());
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                if (recorder != null) {
                    try {
                        recorder.stop();
                    } catch (Throwable ignored) {
                    }
                    try {
                        recorder.release();
                    } catch (Throwable ignored) {
                    }
                }
                ambientMeterRunning = false;
            }
        });
    }

    private void updateProximityRegistration() {
        if (!pocketDetectionEnabled || !isProximitySensorAvailable(this)) {
            if (sensorManager != null) {
                try {
                    sensorManager.unregisterListener(this);
                } catch (Throwable ignored) {
                }
            }
            if (inPocketPaused) {
                inPocketPaused = false;
                ViLuongBridgePlugin.emitPocketStateChanged(pocketDetectionEnabled, false);
                AudioCoordinator.getInstance(this).setPocketState(false);
            }
            return;
        }
        if (sensorManager == null) {
            sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        }
        if (sensorManager != null) {
            proximitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY);
            if (proximitySensor != null) {
                try {
                    sensorManager.unregisterListener(this);
                    sensorManager.registerListener(this, proximitySensor, SensorManager.SENSOR_DELAY_NORMAL);
                } catch (Throwable ignored) {
                }
            }
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null || event.sensor.getType() != Sensor.TYPE_PROXIMITY) {
            return;
        }
        if (!pocketDetectionEnabled) return;
        float dist = event.values != null && event.values.length > 0 ? event.values[0] : 99f;
        float maxRange = event.sensor.getMaximumRange();
        boolean near = dist < Math.min(5.0f, maxRange);
        if (near != inPocketPaused) {
            inPocketPaused = near;
            ViLuongBridgePlugin.emitPocketStateChanged(true, inPocketPaused);
            AudioCoordinator.getInstance(this).setPocketState(inPocketPaused);
            syncWakePauseFromSavedState();
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    private void registerScreenStateReceiver() {
        if (screenStateReceiver != null) return;
        screenStateReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String act = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(act)) {
                    ViLuongBridgePlugin.emitDeviceLockStateChanged(true);
                    syncWakePauseFromSavedState();
                } else if (Intent.ACTION_USER_PRESENT.equals(act) || Intent.ACTION_SCREEN_ON.equals(act)) {
                    ViLuongBridgePlugin.emitDeviceLockStateChanged(isDeviceLocked());
                    syncWakePauseFromSavedState();
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenStateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenStateReceiver, filter);
            }
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void registerCallStateListener() {
        try {
            telephonyManager = (TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
            if (telephonyManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                final class CallStateCb extends TelephonyCallback implements TelephonyCallback.CallStateListener {
                    @Override
                    public void onCallStateChanged(int state) {
                        boolean inCall = state != TelephonyManager.CALL_STATE_IDLE;
                        AudioCoordinator.getInstance(AiForegroundService.this).setCallState(inCall);
                    }
                }
                CallStateCb cb = new CallStateCb();
                modernTelephonyCallback = cb;
                telephonyManager.registerTelephonyCallback(mainHandler::post, cb);
            } else {
                legacyPhoneListener = new PhoneStateListener() {
                    @Override
                    public void onCallStateChanged(int state, String phoneNumber) {
                        boolean inCall = state != TelephonyManager.CALL_STATE_IDLE;
                        AudioCoordinator.getInstance(AiForegroundService.this).setCallState(inCall);
                    }
                };
                telephonyManager.listen(legacyPhoneListener, PhoneStateListener.LISTEN_CALL_STATE);
            }
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void unregisterCallStateListener() {
        try {
            if (telephonyManager == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && modernTelephonyCallback instanceof TelephonyCallback) {
                telephonyManager.unregisterTelephonyCallback((TelephonyCallback) modernTelephonyCallback);
            } else if (legacyPhoneListener != null) {
                telephonyManager.listen(legacyPhoneListener, PhoneStateListener.LISTEN_NONE);
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onDestroy() {
        serviceRunning = false;
        micForegroundTypeActive = false;
        mainHandler.removeCallbacks(restartWakeRunnable);
        mainHandler.removeCallbacks(ambientMeterRunnable);
        stopWakeRecognizerSafe();
        unregisterCallStateListener();
        if (sensorManager != null) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Throwable ignored) {
            }
        }
        if (screenStateReceiver != null) {
            try {
                unregisterReceiver(screenStateReceiver);
            } catch (Throwable ignored) {
            }
            screenStateReceiver = null;
        }
        releaseCpuWakeLock();
        if (activeService == this) {
            activeService = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
    }
