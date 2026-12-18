package com.viluong.ai.business;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Unified thread-safe Audio & Voice Coordinator for VĨ LƯƠNG Ai BUSINESS.
 *
 * Responsibilities:
 * 1. Own a single SpeechRecognizer instance across the entire app (no parallel SpeechRecognizer collisions).
 * 2. Coordinate Microphone (Wake Word & Active Command) and NotificationListenerService in parallel:
 *    - Incoming notifications NEVER stop an active microphone or restart SpeechRecognizer.
 *    - Notification speech waits safely in FIFO queue while assistant mic or assistant TTS is busy.
 * 3. Reuse a single shared TextToSpeech engine with AudioFocus + UtteranceProgressListener + watchdog.
 * 4. Prevent self-echo (pauses wake noise-gate / wake recognition while native or JS TTS is speaking),
 *    then cleanly restores wake listening state once TTS finishes.
 */
public final class AudioCoordinator implements TextToSpeech.OnInitListener {
    private static final String TAG = "AudioCoordinator";
    private static final String DIAG_TAG = "ViLuongMicDiag";
    private static final long POST_TTS_ECHO_COOLDOWN_MS = 450L;
    private static final long POST_TING_ECHO_COOLDOWN_MS = 520L;
    private static final long TING_DEBOUNCE_WINDOW_MS = 1400L;
    private static final long JS_TTS_WATCHDOG_MS = 28000L;

    public enum MicMode {
        IDLE,
        WAKE_LISTENING,
        COMMAND_LISTENING
    }

    public enum TtsChannel {
        ASSISTANT,
        NOTIFICATION,
        CALL_ALERT
    }

    public enum AssistantAudioState {
        IDLE,
        LISTENING,
        PROCESSING,
        SPEAKING,
        READING_NOTIFICATION,
        PLAYING_MEDIA,
        ERROR
    }

    public interface CommandSpeechCallback {
        void onReady();
        default void onBeginningOfSpeech() {}
        default void onAudioReceived() {}
        default void onRmsChanged(float rmsdB) {}
        void onPartial(String text);
        void onResult(String text);
        void onError(int errorCode);
        void onEnded();
    }

    public interface WakeWordCallback {
        void onWakeConfirmed(String transcript, String remainder);
        void onFinishedWithoutWake();
    }

    private static final class SpeechItem {
        final TtsChannel channel;
        final String text;
        final String groupToken;
        final boolean isGroupStart;
        final boolean isGroupEnd;
        final Runnable onFinished;
        int retryCount = 0;

        SpeechItem(TtsChannel channel, String text) {
            this(channel, text, null, true, true, null);
        }

        SpeechItem(TtsChannel channel, String text, String groupToken, boolean isGroupStart, boolean isGroupEnd, Runnable onFinished) {
            this.channel = channel;
            this.text = text;
            this.groupToken = groupToken;
            this.isGroupStart = isGroupStart;
            this.isGroupEnd = isGroupEnd;
            this.onFinished = onFinished;
        }
    }

    private static volatile AudioCoordinator instance;

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Queue<SpeechItem> assistantQueue = new ConcurrentLinkedQueue<>();
    private final Queue<SpeechItem> notificationQueue = new ConcurrentLinkedQueue<>();
    private final Queue<SpeechItem> callAlertQueue = new ConcurrentLinkedQueue<>();
    private final AtomicLong utteranceCounter = new AtomicLong(0L);
    private final AtomicLong commandSessionCounter = new AtomicLong(0L);
    private final AtomicLong wakeSessionCounter = new AtomicLong(0L);

    private volatile MicMode micMode = MicMode.IDLE;
    private volatile boolean commandMicBusy = false;
    private volatile boolean commandOwnedByBackgroundBubble = false;
    private volatile boolean wakeListenerPaused = false;
    private volatile boolean appInForeground = false;
    private volatile boolean wakeAudioRecordActive = false;
    private volatile boolean wakeReleasePendingForSpeech = false;
    private volatile long wakeReleaseRequestedAtMs = 0L;

    private volatile boolean ttsPrefsLoaded = false;
    private volatile boolean cachedTtsEnabled = true;
    private volatile int cachedTtsVolumePercent = 90;
    private volatile String cachedTtsPersona = "gentle_girl";
    private volatile float cachedSpeechRate = 1.0f;
    private volatile boolean cachedShareRateWithNotifications = true;

    private SpeechRecognizer activeRecognizer;
    private Runnable activeWakeTimeoutRunnable;

    private TextToSpeech sharedTts;
    private volatile boolean ttsReady = false;
    private volatile boolean ttsInitializing = false;
    private volatile boolean ttsListenerRegistered = false;
    private volatile boolean ttsPausedByUser = false;
    private volatile boolean nativeTtsSpeaking = false;
    private volatile boolean jsTtsSpeaking = false;
    private volatile TtsChannel activeTtsChannel = null;
    private volatile String activeUtteranceId = null;
    private volatile String activeUtteranceGroupToken = null;
    private volatile boolean activeUtteranceIsGroupEnd = true;
    private volatile Runnable activeUtteranceOnFinished = null;
    private volatile boolean isReplayBatchActive = false;
    private volatile long lastTtsEndedAtMs = 0L;
    private volatile long lastNativeTingPlayedAtMs = 0L;
    private volatile long lastWakeNoMatchAtMs = 0L;
    private volatile int consecutiveWakeNoMatchCount = 0;

    private Runnable activeTtsWatchdogRunnable;
    private Runnable jsTtsWatchdogRunnable;
    private Runnable ttsInitWatchdogRunnable;
    private AudioFocusRequest activeAudioFocusRequest;
    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener = focusChange -> {};
    private PowerManager.WakeLock speechWakeLock;
    private volatile boolean processingBusy = false;
    private volatile boolean mediaPlayingBusy = false;
    private volatile String lastTtsError = "";
    private volatile int ttsInitRetryCount = 0;
    private final List<String> triedTtsEngines = new ArrayList<>();
    private volatile String currentTtsEnginePackage = "";
    private volatile boolean preferDefaultRecognizerFallback = false;

    private AudioCoordinator(Context context) {
        this.appContext = context.getApplicationContext();
        refreshTtsConfigFromPrefs();
        mainHandler.post(this::ensureTtsInitializedOnMain);
    }

    public static AudioCoordinator getInstance(Context context) {
        if (instance == null) {
            synchronized (AudioCoordinator.class) {
                if (instance == null) {
                    instance = new AudioCoordinator(context);
                }
            }
        }
        return instance;
    }

    // -------------------------------------------------------------------------
    // State Accessors & Lifecycle Hooks
    // -------------------------------------------------------------------------

    public MicMode getMicMode() {
        return micMode;
    }

    public AssistantAudioState getAudioState() {
        if (!lastTtsError.isEmpty() && !ttsReady && !ttsInitializing) {
            return AssistantAudioState.ERROR;
        }
        if (commandMicBusy || micMode == MicMode.COMMAND_LISTENING) {
            return AssistantAudioState.LISTENING;
        }
        if (nativeTtsSpeaking) {
            return activeTtsChannel == TtsChannel.NOTIFICATION
                ? AssistantAudioState.READING_NOTIFICATION
                : AssistantAudioState.SPEAKING;
        }
        if (jsTtsSpeaking) {
            return AssistantAudioState.SPEAKING;
        }
        if (processingBusy) {
            return AssistantAudioState.PROCESSING;
        }
        if (mediaPlayingBusy) {
            return AssistantAudioState.PLAYING_MEDIA;
        }
        return AssistantAudioState.IDLE;
    }

    public void setProcessingState(boolean processing) {
        this.processingBusy = processing;
    }

    public void setMediaPlayingState(boolean playing) {
        this.mediaPlayingBusy = playing;
    }

    public boolean isTtsReady() {
        return ttsReady;
    }

    public String getLastTtsError() {
        return lastTtsError != null ? lastTtsError : "";
    }

    public boolean isCommandMicBusy() {
        return commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
    }

    public boolean isNativeTtsSpeaking() {
        return nativeTtsSpeaking;
    }

    public boolean isJsTtsSpeaking() {
        return jsTtsSpeaking;
    }

    public boolean isAnyTtsSpeaking() {
        return nativeTtsSpeaking || jsTtsSpeaking;
    }

    public boolean isWakeListenerPaused() {
        return wakeListenerPaused;
    }

    public void setWakeListenerPaused(boolean paused) {
        this.wakeListenerPaused = paused;
        if (paused) {
            mainHandler.post(() -> {
                if (micMode == MicMode.WAKE_LISTENING) {
                    cancelWakeTimeoutOnMain();
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    scheduleDrainSpeechQueue();
                }
            });
        }
    }

    public boolean isAppInForeground() {
        return appInForeground;
    }

    public void setAppInForeground(boolean foreground) {
        this.appInForeground = foreground;
        if (foreground) {
            lastWakeNoMatchAtMs = 0L;
            consecutiveWakeNoMatchCount = 0;
            if (!FloatingBubbleService.isSessionActive() && !commandMicBusy) {
                wakeListenerPaused = !AiForegroundService.wakeWordMasterEnabled;
                AiForegroundService.setWakeListenerPaused(false);
            }
            mainHandler.post(this::ensureTtsInitializedOnMain);
        } else {
            // Stop foreground WebView command mic cleanly when backgrounded,
            // but NEVER interrupt an active FloatingBubbleService background command session or NotificationReaderService.
            if (!commandOwnedByBackgroundBubble) {
                stopCommandRecognition();
            }
            setJsTtsSpeaking(false);
        }
    }

    public boolean isBackgroundBubbleMicOwned() {
        return commandOwnedByBackgroundBubble && commandMicBusy;
    }

    public int getNotificationQueueSize() {
        return notificationQueue.size();
    }

    public int getAssistantQueueSize() {
        return assistantQueue.size();
    }

    public boolean isReplayBatchActive() {
        return isReplayBatchActive;
    }

    /**
     * Called by AiForegroundService noise-gate thread when AudioRecord starts/stops capture.
     * Ensures background AudioRecord is cleanly released before native TTS starts speaking on OEM HALs.
     */
    public void setWakeAudioRecordActive(boolean active) {
        this.wakeAudioRecordActive = active;
        if (!active && wakeReleasePendingForSpeech) {
            wakeReleasePendingForSpeech = false;
            if (!assistantQueue.isEmpty() || !notificationQueue.isEmpty()) {
                scheduleDrainSpeechQueue();
            }
        }
    }

    /**
     * Used by AiForegroundService's ambient noise-gate AudioRecord loop.
     * Suppresses wake mic while active command mic or ANY TTS (native/JS) is speaking
     * plus a short echo-cooldown window to prevent self-echo loops.
     */
    public boolean shouldSuppressWakeAudio() {
        if (wakeListenerPaused
            || !AiForegroundService.isWakeWordListeningActive()
            || commandMicBusy
            || micMode != MicMode.IDLE
            || wakeReleasePendingForSpeech) {
            return true;
        }
        if (isAnyTtsSpeaking()) {
            return true;
        }
        long now = System.currentTimeMillis();
        long elapsedSinceTts = now - lastTtsEndedAtMs;
        if (lastTtsEndedAtMs > 0L && elapsedSinceTts < POST_TTS_ECHO_COOLDOWN_MS) {
            return true;
        }
        long elapsedSinceTing = now - lastNativeTingPlayedAtMs;
        if (lastNativeTingPlayedAtMs > 0L && elapsedSinceTing < POST_TING_ECHO_COOLDOWN_MS) {
            return true;
        }
        return getWakeCooldownRemainingMs(now) > 0L;
    }

    public long getWakeCooldownRemainingMs() {
        return getWakeCooldownRemainingMs(System.currentTimeMillis());
    }

    private long getWakeCooldownRemainingMs(long nowMs) {
        if (lastWakeNoMatchAtMs <= 0L || consecutiveWakeNoMatchCount <= 0) {
            return 0L;
        }
        long elapsed = nowMs - lastWakeNoMatchAtMs;
        if (elapsed > 20000L) {
            return 0L;
        }
        long cooldownMs;
        if (consecutiveWakeNoMatchCount >= 5) {
            cooldownMs = 2400L;
        } else if (consecutiveWakeNoMatchCount >= 2) {
            cooldownMs = 1200L;
        } else {
            cooldownMs = 600L;
        }
        return Math.max(0L, cooldownMs - elapsed);
    }

    /**
     * Plays a crisp, soothing two-note native "ting ting" AudioTrack chime (880Hz -> 1318.5Hz)
     * across all states (app open, lock screen, backgrounded app, or closed UI),
     * guarded by tingSoundEnabled, debounce, and echo cooldown so mic never self-triggers.
     */
    public void playNativeTingChime(boolean respectSetting, Runnable afterChime) {
        if (respectSetting && !AiForegroundService.tingSoundEnabled) {
            if (afterChime != null) mainHandler.post(afterChime);
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastNativeTingPlayedAtMs < TING_DEBOUNCE_WINDOW_MS) {
            if (afterChime != null) mainHandler.post(afterChime);
            return;
        }
        lastNativeTingPlayedAtMs = now;
        Thread tingThread = new Thread(() -> {
            AudioTrack track = null;
            try {
                int sampleRate = 24000;
                int note1Samples = (int) (sampleRate * 0.085);
                int gapSamples = (int) (sampleRate * 0.035);
                int note2Samples = (int) (sampleRate * 0.130);
                int totalSamples = note1Samples + gapSamples + note2Samples;
                short[] pcm = new short[totalSamples];

                double gain = Math.max(0.25, Math.min(0.95, readConfiguredVolume01() * 0.85));
                for (int i = 0; i < note1Samples; i++) {
                    double t = i / (double) sampleRate;
                    double env = Math.min(1.0, i / (sampleRate * 0.01)) * Math.exp(-t * 24.0);
                    pcm[i] = (short) (Math.sin(2.0 * Math.PI * 880.0 * t) * 26000.0 * gain * env);
                }
                int base2 = note1Samples + gapSamples;
                for (int i = 0; i < note2Samples; i++) {
                    double t = i / (double) sampleRate;
                    double env = Math.min(1.0, i / (sampleRate * 0.008)) * Math.exp(-t * 18.0);
                    pcm[base2 + i] = (short) (Math.sin(2.0 * Math.PI * 1318.51 * t) * 27000.0 * gain * env);
                }

                int bufBytes = pcm.length * 2;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                    AudioFormat fmt = new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build();
                    track = new AudioTrack(attrs, fmt, bufBytes, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE);
                } else {
                    track = new AudioTrack(
                        AudioManager.STREAM_NOTIFICATION,
                        sampleRate,
                        AudioFormat.CHANNEL_OUT_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufBytes,
                        AudioTrack.MODE_STATIC
                    );
                }
                if (track.getState() == AudioTrack.STATE_INITIALIZED) {
                    track.write(pcm, 0, pcm.length);
                    track.play();
                    Thread.sleep(270);
                }
            } catch (Exception ignored) {
            } finally {
                lastNativeTingPlayedAtMs = System.currentTimeMillis();
                if (track != null) {
                    try {
                        track.stop();
                    } catch (Exception ignored) {
                    }
                    try {
                        track.release();
                    } catch (Exception ignored) {
                    }
                }
                if (afterChime != null) {
                    mainHandler.post(afterChime);
                }
            }
        }, "ViLuongNativeTing");
        tingThread.setDaemon(true);
        tingThread.start();
    }

    public boolean isNotificationTtsPaused() {
        return ttsPausedByUser;
    }

    public void pauseNotificationTts() {
        mainHandler.post(() -> {
            ttsPausedByUser = true;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
                if (assistantQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void resumeNotificationTts() {
        mainHandler.post(() -> {
            ttsPausedByUser = false;
            scheduleDrainSpeechQueue();
        });
    }

    /**
     * Synchronizes WebView SpeechSynthesis / HTMLAudio speaking state with native AudioCoordinator
     * so notification TTS waits politely until assistant WebView TTS finishes and wake mic won't echo.
     */
    public void setJsTtsSpeaking(boolean speaking) {
        mainHandler.post(() -> {
            if (jsTtsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(jsTtsWatchdogRunnable);
                jsTtsWatchdogRunnable = null;
            }
            boolean changed = jsTtsSpeaking != speaking;
            jsTtsSpeaking = speaking;
            if (speaking) {
                if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                    // Let active assistant voice take priority cleanly; keep remaining queued notifications intact
                    stopCurrentUtteranceOnlyOnMain();
                }
                jsTtsWatchdogRunnable = () -> {
                    if (jsTtsSpeaking) {
                        jsTtsSpeaking = false;
                        lastTtsEndedAtMs = System.currentTimeMillis();
                        scheduleDrainSpeechQueue();
                    }
                };
                mainHandler.postDelayed(jsTtsWatchdogRunnable, JS_TTS_WATCHDOG_MS);
            } else {
                lastTtsEndedAtMs = System.currentTimeMillis();
                if (changed) {
                    scheduleDrainSpeechQueue();
                }
            }
            if (changed) {
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
            }
        });
    }

    // -------------------------------------------------------------------------
    // Unified TextToSpeech Engine & Priority/Notification Queue
    // -------------------------------------------------------------------------

    private void clearTtsInitWatchdogOnMain() {
        if (ttsInitWatchdogRunnable != null) {
            mainHandler.removeCallbacks(ttsInitWatchdogRunnable);
            ttsInitWatchdogRunnable = null;
        }
    }

    private void ensureTtsInitializedOnMain() {
        if (sharedTts != null && ttsReady) {
            return;
        }
        if (ttsInitializing) {
            return;
        }
        initTtsInternalOnMain(null);
    }

    private void initTtsInternalOnMain(String preferredEnginePackage) {
        clearTtsInitWatchdogOnMain();
        ttsInitializing = true;
        ttsReady = false;
        ttsListenerRegistered = false;
        String chosenEngine = preferredEnginePackage != null ? preferredEnginePackage.trim() : "";
        currentTtsEnginePackage = chosenEngine;
        if (!chosenEngine.isEmpty() && !triedTtsEngines.contains(chosenEngine)) {
            triedTtsEngines.add(chosenEngine);
        }
        try {
            if (sharedTts != null) {
                try {
                    sharedTts.stop();
                    sharedTts.shutdown();
                } catch (Exception ignored) {
                }
                sharedTts = null;
            }
            if (!chosenEngine.isEmpty()) {
                sharedTts = new TextToSpeech(appContext, this, chosenEngine);
            } else {
                sharedTts = new TextToSpeech(appContext, this);
            }
            ttsInitWatchdogRunnable = () -> {
                if (!ttsInitializing || ttsReady) return;
                ttsInitializing = false;
                String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                if (nextEngine != null && ttsInitRetryCount < 3) {
                    ttsInitRetryCount++;
                    Log.w(TAG, "TTS init timeout, retrying with engine: " + nextEngine);
                    initTtsInternalOnMain(nextEngine);
                } else {
                    lastTtsError = "Bộ đọc giọng nói Android không phản hồi đúng hạn.";
                    Log.e(TAG, "TTS init watchdog expired permanently");
                    flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
                    flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
                    flushCallbacksWithFailure(callAlertQueue, TtsChannel.CALL_ALERT, lastTtsError);
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                }
            };
            mainHandler.postDelayed(ttsInitWatchdogRunnable, 4500L);
        } catch (Exception e) {
            clearTtsInitWatchdogOnMain();
            ttsInitializing = false;
            ttsReady = false;
            lastTtsError = "Không khởi tạo được TextToSpeech trên thiết bị.";
            Log.e(TAG, "Failed to create TextToSpeech", e);
            flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
            flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
            flushCallbacksWithFailure(callAlertQueue, TtsChannel.CALL_ALERT, lastTtsError);
        }
    }

    private String pickNextCandidateTtsEngineOnMain(TextToSpeech engineRef) {
        if (!triedTtsEngines.contains("com.google.android.tts")) {
            return "com.google.android.tts";
        }
        if (engineRef != null) {
            try {
                List<TextToSpeech.EngineInfo> engines = engineRef.getEngines();
                if (engines != null) {
                    for (TextToSpeech.EngineInfo info : engines) {
                        if (info == null || info.name == null || info.name.trim().isEmpty()) continue;
                        String pkg = info.name.trim();
                        if (!triedTtsEngines.contains(pkg)) {
                            return pkg;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    @Override
    public void onInit(int status) {
        mainHandler.post(() -> {
            clearTtsInitWatchdogOnMain();
            ttsInitializing = false;
            if (status == TextToSpeech.SUCCESS && sharedTts != null) {
                try {
                    String def = currentTtsEnginePackage.isEmpty() ? sharedTts.getDefaultEngine() : currentTtsEnginePackage;
                    if (def != null && !def.trim().isEmpty() && !triedTtsEngines.contains(def.trim())) {
                        triedTtsEngines.add(def.trim());
                    }
                } catch (Exception ignored) {
                }

                int res = sharedTts.setLanguage(new Locale("vi", "VN"));
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    res = sharedTts.setLanguage(new Locale("vi"));
                }
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                    if (nextEngine != null && ttsInitRetryCount < 3) {
                        ttsInitRetryCount++;
                        initTtsInternalOnMain(nextEngine);
                        return;
                    }
                    sharedTts.setLanguage(Locale.getDefault());
                }
                ttsReady = true;
                ttsInitRetryCount = 0;
                triedTtsEngines.clear();
                lastTtsError = "";
                NativeDiagnostics.record(
                    appContext,
                    "native_tts",
                    "AudioCoordinator.onInit",
                    "tts_ready",
                    "INFO",
                    "Native TTS initialized successfully (engine=" + currentTtsEnginePackage + ")",
                    ""
                );
                registerTtsListenerOnceOnMain(sharedTts);
                configureTtsEngineOnMain(sharedTts, TtsChannel.ASSISTANT);
                scheduleDrainSpeechQueue();
            } else {
                String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                if (nextEngine != null && ttsInitRetryCount < 3) {
                    ttsInitRetryCount++;
                    initTtsInternalOnMain(nextEngine);
                    return;
                }
                ttsReady = false;
                lastTtsError = "Thiết bị chưa bật hoặc thiếu gói giọng nói Text-to-Speech (mã " + status + ").";
                NativeDiagnostics.record(
                    appContext,
                    "native_tts",
                    "AudioCoordinator.onInit",
                    "tts_init_failed",
                    "ERROR",
                    lastTtsError,
                    "TTS_INIT_" + status
                );
                flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
                flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
                flushCallbacksWithFailure(callAlertQueue, TtsChannel.CALL_ALERT, lastTtsError);
                abandonAudioFocus();
                releaseSpeechWakeLock();
            }
        });
    }

    public synchronized void refreshTtsConfigFromPrefs() {
        try {
            SharedPreferences prefs = appContext.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
            cachedTtsEnabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
            int rawVol = prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90);
            cachedTtsVolumePercent = Math.max(0, Math.min(100, rawVol));
            String savedPersona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
            cachedTtsPersona = (savedPersona != null && !savedPersona.trim().isEmpty()) ? savedPersona.trim() : "gentle_girl";
            float rawRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
            cachedSpeechRate = Math.max(0.6f, Math.min(1.6f, rawRate));
            cachedShareRateWithNotifications = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
            ttsPrefsLoaded = true;
        } catch (Exception ignored) {
        }
    }

    private void ensureTtsConfigLoaded() {
        if (!ttsPrefsLoaded) {
            refreshTtsConfigFromPrefs();
        }
    }

    public int getConfiguredVolumePercent() {
        ensureTtsConfigLoaded();
        return cachedTtsVolumePercent;
    }

    public void updateLiveTtsConfig(
        boolean enabled,
        int volumePercent,
        String persona,
        float speechRate,
        boolean shareRateWithNotifications
    ) {
        int clampedVol = Math.max(0, Math.min(100, volumePercent));
        float clampedRate = Math.max(0.6f, Math.min(1.6f, speechRate));
        String safePersona = (persona != null && !persona.trim().isEmpty()) ? persona.trim() : "gentle_girl";

        cachedTtsEnabled = enabled;
        cachedTtsVolumePercent = clampedVol;
        cachedTtsPersona = safePersona;
        cachedSpeechRate = clampedRate;
        cachedShareRateWithNotifications = shareRateWithNotifications;
        ttsPrefsLoaded = true;

        mainHandler.post(() -> {
            if (clampedVol <= 0) {
                if (nativeTtsSpeaking) {
                    stopCurrentUtteranceOnlyOnMain();
                }
                if (assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            } else if (sharedTts != null && ttsReady && activeTtsChannel != null) {
                configureTtsEngineOnMain(sharedTts, activeTtsChannel);
            }
        });
    }

    private float readEffectiveSpeechRate(TtsChannel channel) {
        ensureTtsConfigLoaded();
        String persona = cachedTtsPersona;
        float personaMultiplier = 1.0f;
        if ("northern_standard".equals(persona)) {
            personaMultiplier = 1.02f;
        } else if ("deep_male".equals(persona)) {
            personaMultiplier = 0.96f;
        } else if ("stephen_chow".equals(persona)) {
            personaMultiplier = 1.12f;
        } else if ("kid_cheerful".equals(persona)) {
            personaMultiplier = 1.06f;
        }
        float userRate = Math.max(0.6f, Math.min(1.6f, cachedSpeechRate));
        boolean useNotifShare = (channel == TtsChannel.NOTIFICATION || channel == TtsChannel.CALL_ALERT)
            && !cachedShareRateWithNotifications;
        float baseRate = useNotifShare ? 1.0f : userRate;
        return Math.max(0.6f, Math.min(1.8f, baseRate * personaMultiplier));
    }

    private static List<String> splitSpeechChunks(String rawText) {
        List<String> chunks = new ArrayList<>();
        if (rawText == null) return chunks;
        String normalized = rawText.replace("\r\n", "\n").replaceAll("[ \\t]+", " ").trim();
        if (normalized.isEmpty()) return chunks;

        int engineMax = 3900;
        try {
            int sysMax = TextToSpeech.getMaxSpeechInputLength();
            if (sysMax > 400) {
                engineMax = sysMax - 80;
            }
        } catch (Exception ignored) {
        }
        // Keep chunks compact (~320 chars) so TTS starts fast, breathes naturally, and never stalls on long messages.
        final int maxLen = Math.min(320, engineMax);
        if (normalized.length() <= maxLen) {
            chunks.add(normalized);
            return chunks;
        }

        int cursor = 0;
        final int total = normalized.length();
        while (cursor < total) {
            while (cursor < total && Character.isWhitespace(normalized.charAt(cursor))) {
                cursor++;
            }
            if (cursor >= total) break;

            int remaining = total - cursor;
            if (remaining <= maxLen) {
                String tail = normalized.substring(cursor).trim();
                if (!tail.isEmpty()) chunks.add(tail);
                break;
            }

            int end = cursor + maxLen;
            int splitAt = -1;
            int minPreferred = cursor + (maxLen / 3);

            // 1. Prefer newline or sentence boundary (. ! ? … ;)
            for (int i = end; i >= minPreferred; i--) {
                char c = normalized.charAt(i - 1);
                if (c == '\n' || c == '.' || c == '!' || c == '?' || c == '…' || c == ';') {
                    splitAt = i;
                    break;
                }
            }
            // 2. Fallback to clause boundary (, :)
            if (splitAt == -1) {
                for (int i = end; i >= minPreferred; i--) {
                    char c = normalized.charAt(i - 1);
                    if (c == ',' || c == ':') {
                        splitAt = i;
                        break;
                    }
                }
            }
            // 3. Fallback to word whitespace so no word is chopped in half
            if (splitAt == -1) {
                for (int i = end; i > cursor; i--) {
                    if (Character.isWhitespace(normalized.charAt(i - 1))) {
                        splitAt = i;
                        break;
                    }
                }
            }
            // 4. Hard cap only for a single unbroken token > maxLen (e.g. URL/hash)
            if (splitAt == -1 || splitAt <= cursor) {
                splitAt = end;
            }

            String piece = normalized.substring(cursor, splitAt).trim();
            if (!piece.isEmpty()) {
                chunks.add(piece);
            }
            cursor = splitAt;
        }
        return chunks;
    }

    private boolean isPhoneCallConnected() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isPhoneCallInProgress() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_RINGTONE
                || mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void registerTtsListenerOnceOnMain(TextToSpeech engine) {
        if (engine == null || ttsListenerRegistered) return;
        ttsListenerRegistered = true;
        engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                    nativeTtsSpeaking = true;
                }
            }

            @Override
            public void onDone(String utteranceId) {
                mainHandler.post(() -> {
                    if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                        finishActiveUtteranceOnMain();
                    }
                });
            }

            @Override
            @Deprecated
            public void onError(String utteranceId) {
                onError(utteranceId, TextToSpeech.ERROR);
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                mainHandler.post(() -> {
                    if (utteranceId == null || utteranceId.equals(activeUtteranceId)) {
                        Log.w(TAG, "TTS onError code=" + errorCode + " utt=" + utteranceId);
                        finishActiveUtteranceOnMain();
                    }
                });
            }

            @Override
            public void onStop(String utteranceId, boolean interrupted) {
                mainHandler.post(() -> {
                    if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                        Log.w(TAG, "TTS onStop interrupted=" + interrupted + " utt=" + utteranceId);
                        finishActiveUtteranceOnMain();
                    }
                });
            }
        });
    }

    private void configureTtsEngineOnMain(TextToSpeech engine, TtsChannel channel) {
        if (engine == null) return;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            engine.setAudioAttributes(attrs);
        } catch (Exception ignored) {
        }

        ensureTtsConfigLoaded();
        String persona = cachedTtsPersona;
        float pitch = 1.12f;
        if ("northern_standard".equals(persona)) {
            pitch = 1.02f;
        } else if ("deep_male".equals(persona)) {
            pitch = 0.78f;
        } else if ("stephen_chow".equals(persona)) {
            pitch = 1.24f;
        } else if ("kid_cheerful".equals(persona)) {
            pitch = 1.48f;
        }
        float effectiveRate = readEffectiveSpeechRate(channel);
        try {
            engine.setPitch(pitch);
            engine.setSpeechRate(effectiveRate);
        } catch (Exception ignored) {
        }
        registerTtsListenerOnceOnMain(engine);
    }

    private Queue<SpeechItem> queueForChannel(TtsChannel channel) {
        if (channel == TtsChannel.ASSISTANT) return assistantQueue;
        if (channel == TtsChannel.CALL_ALERT) return callAlertQueue;
        return notificationQueue;
    }

    private boolean hasMoreQueuedChunksWithToken(TtsChannel channel, String token) {
        if (channel == null || token == null || token.isEmpty()) return false;
        Queue<SpeechItem> q = queueForChannel(channel);
        for (SpeechItem item : q) {
            if (item != null && token.equals(item.groupToken)) {
                return true;
            }
        }
        return false;
    }

    private void finishActiveUtteranceOnMain() {
        clearTtsWatchdogOnMain();
        TtsChannel endedChannel = activeTtsChannel;
        String endedToken = activeUtteranceGroupToken;
        boolean endedIsGroupEnd = activeUtteranceIsGroupEnd;
        Runnable doneCb = activeUtteranceOnFinished;
        activeUtteranceId = null;
        activeUtteranceGroupToken = null;
        activeUtteranceIsGroupEnd = true;
        activeUtteranceOnFinished = null;
        nativeTtsSpeaking = false;
        activeTtsChannel = null;
        lastTtsEndedAtMs = System.currentTimeMillis();

        if (doneCb != null) {
            try {
                doneCb.run();
            } catch (Exception ignored) {
            }
        }
        if (endedChannel != null && (endedIsGroupEnd || !hasMoreQueuedChunksWithToken(endedChannel, endedToken))) {
            ViLuongBridgePlugin.emitNativeTtsState(
                false,
                endedChannel.name().toLowerCase(Locale.ROOT),
                endedToken,
                ""
            );
        }
        if (endedChannel == TtsChannel.ASSISTANT) {
            FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
        }
        ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);

        if (assistantQueue.isEmpty() && notificationQueue.isEmpty() && callAlertQueue.isEmpty()) {
            isReplayBatchActive = false;
            abandonAudioFocus();
            releaseSpeechWakeLock();
        } else {
            scheduleDrainSpeechQueue();
        }
    }

    private void stopCurrentUtteranceOnlyOnMain() {
        clearTtsWatchdogOnMain();
        TtsChannel stoppedChannel = activeTtsChannel;
        String stoppedToken = activeUtteranceGroupToken;
        Runnable doneCb = activeUtteranceOnFinished;
        activeUtteranceId = null;
        activeUtteranceGroupToken = null;
        activeUtteranceIsGroupEnd = true;
        activeUtteranceOnFinished = null;
        nativeTtsSpeaking = false;
        activeTtsChannel = null;
        if (sharedTts != null) {
            try {
                sharedTts.stop();
            } catch (Exception ignored) {
            }
        }
        if (doneCb != null) {
            try {
                doneCb.run();
            } catch (Exception ignored) {
            }
        }
        if (stoppedChannel != null) {
            ViLuongBridgePlugin.emitNativeTtsState(
                false,
                stoppedChannel.name().toLowerCase(Locale.ROOT),
                stoppedToken,
                ""
            );
            if (stoppedChannel == TtsChannel.ASSISTANT) {
                FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
            }
        }
        lastTtsEndedAtMs = System.currentTimeMillis();
        ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
    }

    private void flushCallbacksWithFailure(Queue<SpeechItem> queue, TtsChannel channel, String errorMsg) {
        SpeechItem item;
        while ((item = queue.poll()) != null) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null && channel != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    "",
                    true,
                    errorMsg
                );
            }
        }
    }

    private void flushCallbacksForClearedQueue(Queue<SpeechItem> queue, TtsChannel channel) {
        SpeechItem item;
        while ((item = queue.poll()) != null) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null && channel != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    ""
                );
            }
        }
    }

    public void stopAllTts() {
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
            flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
            flushCallbacksForClearedQueue(callAlertQueue, TtsChannel.CALL_ALERT);
            isReplayBatchActive = false;
            wakeReleasePendingForSpeech = false;
            stopCurrentUtteranceOnlyOnMain();
            abandonAudioFocus();
            releaseSpeechWakeLock();
        });
    }

    public void stopNotificationTtsOnly() {
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
            isReplayBatchActive = false;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
                if (assistantQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void stopAssistantTtsOnly() {
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.ASSISTANT) {
                stopCurrentUtteranceOnlyOnMain();
                if (notificationQueue.isEmpty() || ttsPausedByUser) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent) {
        enqueueAssistantSpeech(text, interruptCurrent, null, null);
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent, Runnable onFinished) {
        enqueueAssistantSpeech(text, interruptCurrent, null, onFinished);
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent, String groupToken, Runnable onFinished) {
        if (text == null || text.trim().isEmpty()) {
            if (groupToken != null && !groupToken.isEmpty()) {
                ViLuongBridgePlugin.emitNativeTtsState(false, "assistant", groupToken, "");
            }
            if (onFinished != null) mainHandler.post(onFinished);
            return;
        }
        final String cleanText = text.trim();
        final String effectiveToken = (groupToken != null && !groupToken.trim().isEmpty())
            ? groupToken.trim()
            : ("ntts_ai_" + utteranceCounter.incrementAndGet());
        mainHandler.post(() -> {
            if (interruptCurrent) {
                flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
                if (nativeTtsSpeaking) {
                    stopCurrentUtteranceOnlyOnMain();
                }
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            if (chunks.isEmpty()) {
                ViLuongBridgePlugin.emitNativeTtsState(false, "assistant", effectiveToken, "");
                if (onFinished != null) onFinished.run();
                return;
            }
            for (int i = 0; i < chunks.size(); i++) {
                boolean isStart = (i == 0);
                boolean isEnd = (i == chunks.size() - 1);
                Runnable cb = isEnd ? onFinished : null;
                assistantQueue.offer(new SpeechItem(TtsChannel.ASSISTANT, chunks.get(i), effectiveToken, isStart, isEnd, cb));
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void enqueueNotificationSpeech(String text, boolean interruptReplayBatch) {
        if (text == null || text.trim().isEmpty()) return;
        final String cleanText = text.trim();
        final String effectiveToken = "ntts_notif_" + utteranceCounter.incrementAndGet();
        mainHandler.post(() -> {
            if (interruptReplayBatch && isReplayBatchActive) {
                flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
                isReplayBatchActive = false;
                if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                    stopCurrentUtteranceOnlyOnMain();
                }
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            for (int i = 0; i < chunks.size(); i++) {
                boolean isStart = (i == 0);
                boolean isEnd = (i == chunks.size() - 1);
                notificationQueue.offer(new SpeechItem(TtsChannel.NOTIFICATION, chunks.get(i), effectiveToken, isStart, isEnd, null));
            }
            // Do NOT stop command MicMode or SpeechRecognizer when notification arrives!
            // If mic is currently busy, chunks wait sequentially in notificationQueue and speak completely when mic ends.
            scheduleDrainSpeechQueue();
        });
    }

    public void replayNotificationBatchTenTimes(String text) {
        if (text == null || text.trim().isEmpty()) return;
        final String cleanText = text.trim();
        final String effectiveToken = "ntts_replay_" + utteranceCounter.incrementAndGet();
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
            isReplayBatchActive = true;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            int totalItems = 10 * chunks.size();
            int idx = 0;
            for (int i = 0; i < 10; i++) {
                for (String chunk : chunks) {
                    boolean isStart = (idx == 0);
                    boolean isEnd = (idx == totalItems - 1);
                    notificationQueue.offer(new SpeechItem(TtsChannel.NOTIFICATION, chunk, effectiveToken, isStart, isEnd, null));
                    idx++;
                }
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void enqueueIncomingCallSpeech(String text) {
        if (text == null || text.trim().isEmpty()) return;
        final String cleanText = text.trim();
        final String effectiveToken = "ntts_call_" + utteranceCounter.incrementAndGet();
        mainHandler.post(() -> {
            if (isPhoneCallConnected()) {
                callAlertQueue.clear();
                return;
            }
            callAlertQueue.clear();
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.CALL_ALERT) {
                stopCurrentUtteranceOnlyOnMain();
            } else if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            for (int i = 0; i < chunks.size(); i++) {
                boolean isStart = (i == 0);
                boolean isEnd = (i == chunks.size() - 1);
                callAlertQueue.offer(new SpeechItem(TtsChannel.CALL_ALERT, chunks.get(i), effectiveToken, isStart, isEnd, null));
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void stopIncomingCallAnnouncement() {
        mainHandler.post(() -> {
            callAlertQueue.clear();
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.CALL_ALERT) {
                stopCurrentUtteranceOnlyOnMain();
                if (assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void scheduleDrainSpeechQueue() {
        mainHandler.post(this::drainSpeechQueueOnMain);
    }

    private void drainSpeechQueueOnMain() {
        if (isPhoneCallConnected()) {
            callAlertQueue.clear();
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.CALL_ALERT) {
                stopCurrentUtteranceOnlyOnMain();
                abandonAudioFocus();
                releaseSpeechWakeLock();
            }
            if (!assistantQueue.isEmpty() || !notificationQueue.isEmpty()) {
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 1500L);
            }
            return;
        }
        if (nativeTtsSpeaking || jsTtsSpeaking) {
            return;
        }
        // Do not start TTS output while user command mic is actively recording/listening
        if (commandMicBusy || micMode == MicMode.COMMAND_LISTENING) {
            return;
        }

        SpeechItem next = null;
        if (!callAlertQueue.isEmpty()) {
            next = callAlertQueue.poll();
        } else if (isPhoneCallInProgress()) {
            // Do not talk normal notifications/assistant responses over an active ringtone; retry until call ends.
            if (!assistantQueue.isEmpty() || !notificationQueue.isEmpty()) {
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 1500L);
            }
            return;
        } else {
            next = assistantQueue.poll();
            if (next == null) {
                // Wait if wake recognizer window (brief ~5s window) is actively listening or notification TTS is paused by user
                if (ttsPausedByUser) {
                    return;
                }
                if (micMode == MicMode.WAKE_LISTENING) {
                    if (!notificationQueue.isEmpty()) {
                        mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 650L);
                    }
                    return;
                }
                next = notificationQueue.poll();
            }
        }

        if (next == null) {
            wakeReleasePendingForSpeech = false;
            isReplayBatchActive = false;
            abandonAudioFocus();
            releaseSpeechWakeLock();
            return;
        }

        // Release active background AudioRecord cleanly (poll up to 480ms) before playback starts so OEM HAL does not attenuate TTS.
        if (wakeAudioRecordActive) {
            long now = System.currentTimeMillis();
            if (!wakeReleasePendingForSpeech) {
                wakeReleasePendingForSpeech = true;
                wakeReleaseRequestedAtMs = now;
                requeueFront(next);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 80L);
                return;
            } else if ((now - wakeReleaseRequestedAtMs) < 480L) {
                requeueFront(next);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 80L);
                return;
            }
            wakeReleasePendingForSpeech = false;
        } else {
            wakeReleasePendingForSpeech = false;
        }

        if (sharedTts == null || !ttsReady) {
            requeueFront(next);
            ensureTtsInitializedOnMain();
            mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 650L);
            return;
        }

        speakItemOnMain(next);
    }

    private void requeueFront(SpeechItem item) {
        Queue<SpeechItem> target = queueForChannel(item.channel);
        Queue<SpeechItem> temp = new ConcurrentLinkedQueue<>();
        temp.offer(item);
        temp.addAll(target);
        target.clear();
        target.addAll(temp);
    }

    private void speakItemOnMain(SpeechItem item) {
        clearTtsWatchdogOnMain();

        // Always read LIVE volume at playback time (never stale enqueue-time snapshot!)
        float liveVol01 = readConfiguredVolume01();
        if (liveVol01 <= 0.0f) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    item.channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    ""
                );
            }
            scheduleDrainSpeechQueue();
            return;
        }

        requestSpeechAudioFocus();
        configureTtsEngineOnMain(sharedTts, item.channel);
        acquireSpeechWakeLock();

        String prefix = item.channel == TtsChannel.ASSISTANT
            ? "vl_ai_"
            : (item.channel == TtsChannel.CALL_ALERT ? "vl_call_" : "vl_notif_");
        String uttId = prefix
            + utteranceCounter.incrementAndGet()
            + "_"
            + System.currentTimeMillis();
        activeUtteranceId = uttId;
        activeUtteranceGroupToken = item.groupToken;
        activeUtteranceIsGroupEnd = item.isGroupEnd;
        activeUtteranceOnFinished = item.onFinished;
        activeTtsChannel = item.channel;
        nativeTtsSpeaking = true;

        if (item.isGroupStart && item.groupToken != null) {
            ViLuongBridgePlugin.emitNativeTtsState(
                true,
                item.channel.name().toLowerCase(Locale.ROOT),
                item.groupToken,
                item.text
            );
        }
        if (item.channel == TtsChannel.ASSISTANT) {
            FloatingBubbleService.onNativeAssistantTtsStateChanged(true, item.text);
        }
        ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);

        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, liveVol01);
        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
        params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, uttId);

        int result = TextToSpeech.ERROR;
        try {
            result = sharedTts.speak(item.text, TextToSpeech.QUEUE_FLUSH, params, uttId);
        } catch (Exception e) {
            Log.e(TAG, "sharedTts.speak exception", e);
        }

        if (result != TextToSpeech.SUCCESS) {
            activeUtteranceId = null;
            activeUtteranceGroupToken = null;
            activeUtteranceIsGroupEnd = true;
            activeUtteranceOnFinished = null;
            nativeTtsSpeaking = false;
            activeTtsChannel = null;
            ttsReady = false;
            ttsInitializing = false;
            ttsListenerRegistered = false;
            if (item.retryCount < 2) {
                item.retryCount++;
                ensureTtsInitializedOnMain();
                requeueFront(item);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 450L);
            } else {
                if (item.onFinished != null) {
                    try {
                        item.onFinished.run();
                    } catch (Exception ignored) {
                    }
                }
                if (item.isGroupEnd && item.groupToken != null) {
                    String errMsg = !lastTtsError.isEmpty()
                        ? lastTtsError
                        : "Không phát được giọng nói qua Text-to-Speech Android.";
                    ViLuongBridgePlugin.emitNativeTtsState(
                        false,
                        item.channel.name().toLowerCase(Locale.ROOT),
                        item.groupToken,
                        "",
                        true,
                        errMsg
                    );
                }
                if (item.channel == TtsChannel.ASSISTANT) {
                    FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
                }
                scheduleDrainSpeechQueue();
            }
            return;
        }

        float effectiveRate = readEffectiveSpeechRate(item.channel);
        long estimatedMs = (long) ((item.text.length() * 165.0) / Math.max(0.6f, effectiveRate)) + 7000L;
        long timeoutMs = Math.max(15000L, Math.min(90000L, estimatedMs));
        activeTtsWatchdogRunnable = () -> {
            if (uttId.equals(activeUtteranceId) && nativeTtsSpeaking) {
                Log.w(TAG, "TTS utterance watchdog triggered for " + uttId);
                try {
                    if (sharedTts != null) sharedTts.stop();
                } catch (Exception ignored) {
                }
                finishActiveUtteranceOnMain();
            }
        };
        mainHandler.postDelayed(activeTtsWatchdogRunnable, timeoutMs);
    }

    private float readConfiguredVolume01() {
        ensureTtsConfigLoaded();
        if (cachedTtsVolumePercent <= 0) {
            return 0.0f;
        }
        return Math.max(0.0f, Math.min(1.0f, cachedTtsVolumePercent / 100f));
    }

    private void clearTtsWatchdogOnMain() {
        if (activeTtsWatchdogRunnable != null) {
            mainHandler.removeCallbacks(activeTtsWatchdogRunnable);
            activeTtsWatchdogRunnable = null;
        }
    }

    private void requestSpeechAudioFocus() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (activeAudioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    activeAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs)
                        .setOnAudioFocusChangeListener(audioFocusChangeListener, mainHandler)
                        .setAcceptsDelayedFocusGain(false)
                        .setWillPauseWhenDucked(false)
                        .build();
                }
                am.requestAudioFocus(activeAudioFocusRequest);
            } else {
                am.requestAudioFocus(audioFocusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception ignored) {
        }
    }

    private void abandonAudioFocus() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activeAudioFocusRequest != null) {
                am.abandonAudioFocusRequest(activeAudioFocusRequest);
            } else {
                am.abandonAudioFocus(audioFocusChangeListener);
            }
        } catch (Exception ignored) {
        }
    }

    private void acquireSpeechWakeLock() {
        try {
            if (speechWakeLock == null) {
                PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    speechWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::CoordinatorTtsLock");
                }
            }
            if (speechWakeLock != null) {
                speechWakeLock.acquire(20000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseSpeechWakeLock() {
        if (speechWakeLock != null) {
            try {
                if (speechWakeLock.isHeld()) {
                    speechWakeLock.release();
                }
            } catch (Exception ignored) {
            }
        }
    }

    // -------------------------------------------------------------------------
    // Unified Single-Instance SpeechRecognizer (Wake Word & Active Command)
    // -------------------------------------------------------------------------

    public void startCommandRecognition(CommandSpeechCallback callback) {
        startCommandRecognitionInternal(callback, false);
    }

    public void startBackgroundCommandRecognition(CommandSpeechCallback callback) {
        startCommandRecognitionInternal(callback, true);
    }

    private void logMicStep(long sessionId, int step, String stage, String detail) {
        Log.i(
            DIAG_TAG,
            "[VL_MIC_DIAG] ts=" + System.currentTimeMillis()
                + " sid=" + sessionId
                + " step=" + step + "/12"
                + " stage=" + stage
                + (detail != null && !detail.isEmpty() ? " " + detail : "")
        );
    }

    public void onMainActivityDestroy() {
        mainHandler.post(() -> {
            if (!commandOwnedByBackgroundBubble) {
                long prevSid = commandSessionCounter.get();
                commandSessionCounter.incrementAndGet();
                boolean hadCommand = commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
                commandMicBusy = false;
                if (hadCommand) {
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    abandonAudioFocus();
                    logMicStep(prevSid, 12, "activity_destroy_cleanup", "recognizer destroyed on UI thread");
                }
            }
        });
    }

    private void startCommandRecognitionInternal(CommandSpeechCallback callback, boolean ownedByBackgroundBubble) {
        mainHandler.post(() -> {
            logMicStep(0L, 1, "start_requested", "ownedByBgBubble=" + ownedByBackgroundBubble);

            boolean hasPerm = appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            logMicStep(0L, 2, "permission_check", "RECORD_AUDIO=" + hasPerm);
            if (!hasPerm) {
                if (callback != null) callback.onError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
                return;
            }

            // Stop active native & JS TTS and abandon AudioFocus cleanly BEFORE checking/opening SpeechRecognizer
            cancelWakeTimeoutOnMain();
            wakeSessionCounter.incrementAndGet();
            lastWakeNoMatchAtMs = 0L;
            consecutiveWakeNoMatchCount = 0;
            if (jsTtsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(jsTtsWatchdogRunnable);
                jsTtsWatchdogRunnable = null;
            }
            jsTtsSpeaking = false;
            if (nativeTtsSpeaking) {
                stopCurrentUtteranceOnlyOnMain();
            }
            abandonAudioFocus();
            logMicStep(0L, 3, "tts_stopped_and_focus_abandoned", "nativeSpeaking=" + nativeTtsSpeaking);

            boolean recAvailable = SpeechRecognizer.isRecognitionAvailable(appContext);
            logMicStep(0L, 4, "recognition_available_check", "available=" + recAvailable);
            if (!recAvailable) {
                if (callback != null) callback.onError(SpeechRecognizer.ERROR_CLIENT);
                scheduleDrainSpeechQueue();
                return;
            }

            commandMicBusy = true;
            commandOwnedByBackgroundBubble = ownedByBackgroundBubble;
            micMode = MicMode.COMMAND_LISTENING;
            ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
            final long sessionId = commandSessionCounter.incrementAndGet();

            destroyActiveRecognizerOnMain();

            try {
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                logMicStep(sessionId, 5, "recognizer_created", "fallback=" + preferDefaultRecognizerFallback);
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean terminated = false;
                    private boolean audioReceivedEmitted = false;

                    private boolean isStale() {
                        return terminated || commandSessionCounter.get() != sessionId;
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        if (isStale()) return;
                        logMicStep(sessionId, 7, "onReadyForSpeech", "");
                        if (callback != null) {
                            callback.onReady();
                        }
                    }

                    @Override
                    public void onBeginningOfSpeech() {
                        if (isStale()) return;
                        logMicStep(sessionId, 8, "onBeginningOfSpeech", "");
                        if (!audioReceivedEmitted) {
                            audioReceivedEmitted = true;
                            logMicStep(sessionId, 9, "audio_received", "source=beginning_of_speech");
                            if (callback != null) {
                                callback.onAudioReceived();
                            }
                        }
                        if (callback != null) {
                            callback.onBeginningOfSpeech();
                        }
                    }

                    @Override
                    public void onRmsChanged(float rmsdB) {
                        if (isStale()) return;
                        if (!audioReceivedEmitted) {
                            audioReceivedEmitted = true;
                            logMicStep(sessionId, 9, "audio_received", "source=rms rms=" + rmsdB);
                            if (callback != null) {
                                callback.onAudioReceived();
                            }
                        }
                        if (callback != null) {
                            callback.onRmsChanged(rmsdB);
                        }
                    }

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (isStale()) return;
                        terminated = true;
                        logMicStep(sessionId, 12, "onError", "code=" + error);
                        if (error == SpeechRecognizer.ERROR_CLIENT
                            || error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED
                            || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                            preferDefaultRecognizerFallback = !preferDefaultRecognizerFallback;
                        }
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        commandOwnedByBackgroundBubble = false;
                        micMode = MicMode.IDLE;
                        if (callback != null) {
                            callback.onError(error);
                        }
                        if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty() && callAlertQueue.isEmpty()) {
                            abandonAudioFocus();
                        }
                        if (!FloatingBubbleService.isSessionActive()) {
                            AiForegroundService.setWakeListenerPaused(false);
                        }
                        ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (isStale()) return;
                        terminated = true;
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        commandOwnedByBackgroundBubble = false;
                        micMode = MicMode.IDLE;
                        ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                        logMicStep(sessionId, 11, "onResults", "len=" + text.length());
                        if (callback != null) {
                            callback.onResult(text);
                            callback.onEnded();
                        }
                        if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty() && callAlertQueue.isEmpty()) {
                            abandonAudioFocus();
                        }
                        if (!FloatingBubbleService.isSessionActive()) {
                            AiForegroundService.setWakeListenerPaused(false);
                        }
                        ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (isStale() || callback == null) return;
                        ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (matches != null && !matches.isEmpty()) {
                            String partial = matches.get(0);
                            if (partial != null && !partial.trim().isEmpty()) {
                                logMicStep(sessionId, 10, "onPartialResults", "len=" + partial.trim().length());
                                callback.onPartial(partial);
                            }
                        }
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {}
                });

                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.getPackageName());
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3200L);
                recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2600L);
                activeRecognizer.startListening(recIntent);
                logMicStep(sessionId, 6, "start_listening_called", "lang=vi-VN partial=true");
            } catch (Exception e) {
                logMicStep(sessionId, 12, "start_listening_exception", e.getMessage() != null ? e.getMessage() : "exception");
                preferDefaultRecognizerFallback = !preferDefaultRecognizerFallback;
                destroyActiveRecognizerOnMain();
                commandMicBusy = false;
                commandOwnedByBackgroundBubble = false;
                micMode = MicMode.IDLE;
                abandonAudioFocus();
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_CLIENT);
                }
                if (!FloatingBubbleService.isSessionActive()) {
                    AiForegroundService.setWakeListenerPaused(false);
                }
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void stopCommandRecognition() {
        stopCommandRecognitionInternal(false);
    }

    public void stopBackgroundCommandRecognition() {
        stopCommandRecognitionInternal(true);
    }

    private void stopCommandRecognitionInternal(boolean onlyIfBackgroundBubble) {
        mainHandler.post(() -> {
            if (onlyIfBackgroundBubble && !commandOwnedByBackgroundBubble) {
                return;
            }
            long prevSid = commandSessionCounter.get();
            commandSessionCounter.incrementAndGet();
            boolean wasCommand = commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
            commandMicBusy = false;
            commandOwnedByBackgroundBubble = false;
            if (micMode == MicMode.COMMAND_LISTENING) {
                destroyActiveRecognizerOnMain();
                micMode = MicMode.IDLE;
            }
            if (wasCommand) {
                logMicStep(prevSid, 12, "stopped_cleanup", "onlyBg=" + onlyIfBackgroundBubble);
                if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty() && callAlertQueue.isEmpty()) {
                    abandonAudioFocus();
                }
                if (!FloatingBubbleService.isSessionActive()) {
                    AiForegroundService.setWakeListenerPaused(false);
                }
                ViLuongBridgePlugin.emitWakeAssistantStateChanged(appContext);
                scheduleDrainSpeechQueue();
            }
        });
    }

    private void muteRecognizerChimeBrieflyIfDisabled() {
        if (AiForegroundService.tingSoundEnabled) return;
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            final boolean wasSysMuted = am.isStreamMute(AudioManager.STREAM_SYSTEM);
            final boolean wasNotifMuted = am.isStreamMute(AudioManager.STREAM_NOTIFICATION);
            try {
                if (!wasSysMuted) am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_MUTE, 0);
            } catch (SecurityException ignored) {
            }
            try {
                if (!wasNotifMuted) am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_MUTE, 0);
            } catch (SecurityException ignored) {
            }
            mainHandler.postDelayed(() -> {
                try {
                    if (!wasSysMuted) am.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_UNMUTE, 0);
                } catch (Exception ignored) {
                }
                try {
                    if (!wasNotifMuted) am.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_UNMUTE, 0);
                } catch (Exception ignored) {
                }
            }, 420L);
        } catch (Exception ignored) {
        }
    }

    public void startWakeRecognitionWindow(long timeoutMs, WakeWordCallback callback) {
        mainHandler.post(() -> {
            if (shouldSuppressWakeAudio()
                || micMode != MicMode.IDLE
                || commandMicBusy
                || !AiForegroundService.isWakeWordListeningActive()
                || appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                || !SpeechRecognizer.isRecognitionAvailable(appContext)) {
                if (callback != null) callback.onFinishedWithoutWake();
                return;
            }

            micMode = MicMode.WAKE_LISTENING;
            final long wakeId = wakeSessionCounter.incrementAndGet();
            final boolean[] finished = new boolean[]{false};

            cancelWakeTimeoutOnMain();
            activeWakeTimeoutRunnable = () -> {
                if (!finished[0] && wakeSessionCounter.get() == wakeId) {
                    finished[0] = true;
                    lastWakeNoMatchAtMs = System.currentTimeMillis();
                    consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    NativeDiagnostics.record(
                        appContext,
                        "microphone_wake",
                        "AudioCoordinator.wakeTimeout",
                        "wake_window_timeout",
                        "INFO",
                        "Wake window timed out without phrase; cooldown count=" + consecutiveWakeNoMatchCount,
                        "WAKE_TIMEOUT"
                    );
                    if (callback != null) callback.onFinishedWithoutWake();
                    scheduleDrainSpeechQueue();
                }
            };

            destroyActiveRecognizerOnMain();

            try {
                muteRecognizerChimeBrieflyIfDisabled();
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private void checkCandidate(String text, boolean isFinal) {
                        if (finished[0] || wakeSessionCounter.get() != wakeId || text == null || text.trim().isEmpty()) {
                            return;
                        }
                        if (AiForegroundService.isExactWakeWord(text)) {
                            String remainder = AiForegroundService.extractAfterWakeWord(text);
                            if (AiForegroundService.isEndConversationCommand(remainder)) {
                                return;
                            }
                            finished[0] = true;
                            lastWakeNoMatchAtMs = 0L;
                            consecutiveWakeNoMatchCount = 0;
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onWakeConfirmed(text, remainder);
                        } else if (isFinal) {
                            finished[0] = true;
                            lastWakeNoMatchAtMs = System.currentTimeMillis();
                            consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onFinishedWithoutWake();
                            scheduleDrainSpeechQueue();
                        }
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {}

                    @Override
                    public void onBeginningOfSpeech() {}

                    @Override
                    public void onRmsChanged(float rmsdB) {}

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (!finished[0] && wakeSessionCounter.get() == wakeId) {
                            finished[0] = true;
                            lastWakeNoMatchAtMs = System.currentTimeMillis();
                            consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onFinishedWithoutWake();
                            scheduleDrainSpeechQueue();
                        }
                    }

                    @Override
                    public void onResults(Bundle results) {
                        ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                        checkCandidate(text, true);
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (matches != null && !matches.isEmpty()) {
                            checkCandidate(matches.get(0), false);
                        }
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {}
                });

                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.getPackageName());
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                activeRecognizer.startListening(recIntent);
                mainHandler.postDelayed(activeWakeTimeoutRunnable, timeoutMs);
            } catch (Exception e) {
                finished[0] = true;
                lastWakeNoMatchAtMs = System.currentTimeMillis();
                consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                cancelWakeTimeoutOnMain();
                destroyActiveRecognizerOnMain();
                micMode = MicMode.IDLE;
                if (callback != null) callback.onFinishedWithoutWake();
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void startSystemRecognitionBridge(Intent recognizerIntent, RecognitionListener delegateListener) {
        mainHandler.post(() -> {
            if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_CLIENT);
                return;
            }

            cancelWakeTimeoutOnMain();
            if (nativeTtsSpeaking) {
                stopCurrentUtteranceOnlyOnMain();
            }

            commandMicBusy = true;
            micMode = MicMode.COMMAND_LISTENING;
            final long sessionId = commandSessionCounter.incrementAndGet();
            destroyActiveRecognizerOnMain();

            try {
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean terminated = false;

                    private boolean isStale() {
                        return terminated || commandSessionCounter.get() != sessionId;
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        if (!isStale() && delegateListener != null) delegateListener.onReadyForSpeech(params);
                    }

                    @Override
                    public void onBeginningOfSpeech() {
                        if (!isStale() && delegateListener != null) delegateListener.onBeginningOfSpeech();
                    }

                    @Override
                    public void onRmsChanged(float rmsdB) {
                        if (!isStale() && delegateListener != null) delegateListener.onRmsChanged(rmsdB);
                    }

                    @Override
                    public void onBufferReceived(byte[] buffer) {
                        if (!isStale() && delegateListener != null) delegateListener.onBufferReceived(buffer);
                    }

                    @Override
                    public void onEndOfSpeech() {
                        if (!isStale() && delegateListener != null) delegateListener.onEndOfSpeech();
                    }

                    @Override
                    public void onError(int error) {
                        if (isStale()) return;
                        terminated = true;
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        micMode = MicMode.IDLE;
                        if (delegateListener != null) delegateListener.onError(error);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (isStale()) return;
                        terminated = true;
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        micMode = MicMode.IDLE;
                        if (delegateListener != null) delegateListener.onResults(results);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (!isStale() && delegateListener != null) delegateListener.onPartialResults(partialResults);
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {
                        if (!isStale() && delegateListener != null) delegateListener.onEvent(eventType, params);
                    }
                });

                Intent recIntent = recognizerIntent != null
                    ? new Intent(recognizerIntent)
                    : new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                if (!recIntent.hasExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL)) {
                    recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                }
                if (!recIntent.hasExtra(RecognizerIntent.EXTRA_LANGUAGE)) {
                    recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                }
                activeRecognizer.startListening(recIntent);
            } catch (Exception e) {
                destroyActiveRecognizerOnMain();
                commandMicBusy = false;
                micMode = MicMode.IDLE;
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_CLIENT);
                scheduleDrainSpeechQueue();
            }
        });
    }

    /**
     * Resolves an external system RecognitionService component so this app NEVER binds
     * to its own ViLuongRecognitionService when selected as the Android Default Assistant,
     * while supporting OEM ROM fallback rotation if a preferred package fails to bind.
     */
    private SpeechRecognizer createPlatformSpeechRecognizerOnMain() {
        try {
            PackageManager pm = appContext.getPackageManager();
            List<ResolveInfo> services = pm.queryIntentServices(
                new Intent(RecognitionService.SERVICE_INTERFACE),
                0
            );
            String myPkg = appContext.getPackageName();
            ComponentName gsa = null;
            ComponentName aiai = null;
            ComponentName googleTts = null;
            ComponentName firstExternal = null;

            if (services != null) {
                for (ResolveInfo info : services) {
                    if (info == null || info.serviceInfo == null) continue;
                    String pkg = info.serviceInfo.packageName;
                    String name = info.serviceInfo.name;
                    if (pkg == null || name == null || pkg.equals(myPkg)) {
                        continue;
                    }
                    ComponentName candidate = new ComponentName(pkg, name);
                    if (firstExternal == null) {
                        firstExternal = candidate;
                    }
                    if ("com.google.android.googlequicksearchbox".equals(pkg) && gsa == null) {
                        gsa = candidate;
                    } else if ("com.google.android.as".equals(pkg) && aiai == null) {
                        aiai = candidate;
                    } else if ("com.google.android.tts".equals(pkg) && googleTts == null) {
                        googleTts = candidate;
                    }
                }
            }

            if (preferDefaultRecognizerFallback) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)) {
                    try {
                        return SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext);
                    } catch (Exception ignored) {
                    }
                }
                if (googleTts != null && !googleTts.equals(gsa)) {
                    return SpeechRecognizer.createSpeechRecognizer(appContext, googleTts);
                }
                if (aiai != null) {
                    return SpeechRecognizer.createSpeechRecognizer(appContext, aiai);
                }
                if (firstExternal != null) {
                    return SpeechRecognizer.createSpeechRecognizer(appContext, firstExternal);
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && !isNetworkConnectedQuick()
                && SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)) {
                try {
                    return SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext);
                } catch (Exception ignored) {
                }
            }

            ComponentName chosen = gsa != null
                ? gsa
                : (aiai != null ? aiai : (googleTts != null ? googleTts : firstExternal));
            if (chosen != null) {
                return SpeechRecognizer.createSpeechRecognizer(appContext, chosen);
            }
        } catch (Exception ignored) {
        }
        return SpeechRecognizer.createSpeechRecognizer(appContext);
    }

    private boolean isNetworkConnectedQuick() {
        try {
            android.net.ConnectivityManager cm =
                (android.net.ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                android.net.Network net = cm.getActiveNetwork();
                if (net == null) return false;
                android.net.NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                return caps != null && (
                    caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                        || caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)
                        || caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET)
                );
            }
            android.net.NetworkInfo info = cm.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Exception ignored) {
            return true;
        }
    }

    private void cancelWakeTimeoutOnMain() {
        if (activeWakeTimeoutRunnable != null) {
            mainHandler.removeCallbacks(activeWakeTimeoutRunnable);
            activeWakeTimeoutRunnable = null;
        }
    }

    private void destroyActiveRecognizerOnMain() {
        if (activeRecognizer != null) {
            try {
                activeRecognizer.cancel();
            } catch (Exception ignored) {
            }
            try {
                activeRecognizer.destroy();
            } catch (Exception ignored) {
            }
            activeRecognizer = null;
        }
    }
}
