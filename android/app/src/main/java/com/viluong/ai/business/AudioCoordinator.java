package com.viluong.ai.business;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.UUID;

public final class AudioCoordinator {

    public enum AudioState {
        IDLE,
        LISTENING_WAKE,
        LISTENING_COMMAND,
        SPEAKING_NOTIFICATION,
        SPEAKING_ASSISTANT,
        PAUSED_BY_CALL
    }

    public enum MicMode {
        IDLE,
        WAKE_WORD,
        COMMAND
    }

    public interface CommandSpeechCallback {
        void onReady();
        void onAudioReceived();
        void onPartial(String text);
        void onResult(String text);
        void onError(int errorCode);
        void onEnded();
    }

    public interface SpeechDoneCallback {
        void onDone();
    }

    private static final class SpeechJob {
        final String channel; // "notification" | "assistant"
        final String text;
        final String token;
        final SpeechDoneCallback onDone;

        SpeechJob(String channel, String text, String token, SpeechDoneCallback onDone) {
            this.channel = channel;
            this.text = text;
            this.token = token;
            this.onDone = onDone;
        }
    }

    private static volatile AudioCoordinator instance;

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AudioManager audioManager;
    private final Queue<SpeechJob> notificationQueue = new LinkedList<>();
    private final Queue<SpeechJob> assistantQueue = new LinkedList<>();

    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean ttsInitializing = false;
    private volatile String lastTtsError = "";
    private volatile boolean nativeTtsSpeaking = false;
    private volatile boolean jsTtsSpeaking = false;
    private volatile boolean notificationPaused = false;
    private volatile boolean pausedByCall = false;
    private volatile boolean inPocketPaused = false;

    private SpeechJob currentActiveJob = null;
    private volatile String activeUtteranceId = null;

    private SpeechRecognizer commandRecognizer;
    private volatile boolean commandMicBusy = false;
    private CommandSpeechCallback currentCommandCallback = null;

    private AudioFocusRequest ttsFocusRequest;
    private boolean hasTtsAudioFocus = false;

    public static AudioCoordinator getInstance(Context context) {
        if (instance == null) {
            synchronized (AudioCoordinator.class) {
                if (instance == null) {
                    instance = new AudioCoordinator(context.getApplicationContext());
                }
            }
        }
        return instance;
    }

    private AudioCoordinator(Context appContext) {
        this.appContext = appContext;
        this.audioManager = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
        ensureTtsInitialized();
    }

    public AudioState getAudioState() {
        if (pausedByCall) {
            return AudioState.PAUSED_BY_CALL;
        }
        if (commandMicBusy) {
            return AudioState.LISTENING_COMMAND;
        }
        if (nativeTtsSpeaking || jsTtsSpeaking) {
            if (currentActiveJob != null && "notification".equals(currentActiveJob.channel)) {
                return AudioState.SPEAKING_NOTIFICATION;
            }
            return AudioState.SPEAKING_ASSISTANT;
        }
        if (AiForegroundService.isWakeWordListeningActive()) {
            return AudioState.LISTENING_WAKE;
        }
        return AudioState.IDLE;
    }

    public MicMode getMicMode() {
        if (commandMicBusy) {
            return MicMode.COMMAND;
        }
        if (AiForegroundService.isWakeWordListeningActive()) {
            return MicMode.WAKE_WORD;
        }
        return MicMode.IDLE;
    }

    public boolean isCommandMicBusy() {
        return commandMicBusy;
    }

    public boolean isNativeTtsSpeaking() {
        return nativeTtsSpeaking;
    }

    public boolean isJsTtsSpeaking() {
        return jsTtsSpeaking;
    }

    public boolean isTtsReady() {
        return ttsReady;
    }

    public String getLastTtsError() {
        return lastTtsError;
    }

    public int getNotificationQueueSize() {
        return notificationQueue.size();
    }

    public int getAssistantQueueSize() {
        return assistantQueue.size();
    }

    public int getConfiguredVolumePercent() {
        SharedPreferences prefs = appContext.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        return Math.max(0, Math.min(100, prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90)));
    }

    private void applyTtsVolumeToStream() {
        if (audioManager == null) return;
        try {
            int volPercent = getConfiguredVolumePercent();
            int maxStream = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            if (maxStream > 0) {
                int target = Math.max(0, Math.min(maxStream, Math.round((volPercent / 100f) * maxStream)));
                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0);
            }
        } catch (Throwable ignored) {
        }
    }

    private void applyTtsVoiceAndRate(String channel) {
        if (tts == null || !ttsReady) return;
        SharedPreferences prefs = appContext.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        String persona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
        float baseRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
        boolean shareRateWithNotif = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);

        float finalRate = baseRate;
        if ("notification".equals(channel) && !shareRateWithNotif) {
            finalRate = Math.max(0.75f, Math.min(1.6f, baseRate * 0.96f));
        } else {
            finalRate = Math.max(0.75f, Math.min(1.8f, baseRate));
        }

        float pitch = 1.0f;
        if ("warm_boy".equals(persona)) {
            pitch = 0.88f;
        } else if ("energetic_girl".equals(persona)) {
            pitch = 1.14f;
        } else {
            pitch = 1.03f;
        }

        try {
            Locale viLocale = new Locale("vi", "VN");
            int res = tts.isLanguageAvailable(viLocale);
            if (res == TextToSpeech.LANG_AVAILABLE || res == TextToSpeech.LANG_COUNTRY_AVAILABLE || res == TextToSpeech.LANG_COUNTRY_VAR_AVAILABLE) {
                tts.setLanguage(viLocale);
            } else {
                tts.setLanguage(new Locale("vi"));
            }
        } catch (Throwable ignored) {
        }

        try {
            tts.setSpeechRate(finalRate);
            tts.setPitch(pitch);
        } catch (Throwable ignored) {
        }
    }

    public void ensureTtsInitialized() {
        if (tts != null && (ttsReady || ttsInitializing)) return;
        mainHandler.post(() -> {
            if (tts != null && (ttsReady || ttsInitializing)) return;
            ttsInitializing = true;
            lastTtsError = "";
            try {
                if (tts != null) {
                    try {
                        tts.stop();
                        tts.shutdown();
                    } catch (Throwable ignored) {
                    }
                    tts = null;
                }
                tts = new TextToSpeech(appContext, status -> {
                    ttsInitializing = false;
                    if (status == TextToSpeech.SUCCESS) {
                        ttsReady = true;
                        lastTtsError = "";
                        configureTtsListener();
                        applyTtsVoiceAndRate("assistant");
                        pumpNextSpeechIfIdle();
                    } else {
                        ttsReady = false;
                        lastTtsError = "TextToSpeech init failed with status " + status;
                        failPendingSpeechJobs(lastTtsError);
                    }
                });
            } catch (Throwable t) {
                ttsInitializing = false;
                ttsReady = false;
                lastTtsError = t.getMessage() != null ? t.getMessage() : "tts_init_exception";
                failPendingSpeechJobs(lastTtsError);
            }
        });
    }

    private void configureTtsListener() {
        if (tts == null) return;
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                mainHandler.post(() -> {
                    if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                        nativeTtsSpeaking = true;
                        String ch = currentActiveJob != null ? currentActiveJob.channel : "assistant";
                        String txt = currentActiveJob != null ? currentActiveJob.text : "";
                        String tok = currentActiveJob != null ? currentActiveJob.token : "";
                        ViLuongBridgePlugin.emitNativeTtsState(true, ch, tok, txt);
                    }
                });
            }

            @Override
            public void onDone(String utteranceId) {
                mainHandler.post(() -> handleUtteranceFinished(utteranceId, false, ""));
            }

            @Override
            @Deprecated
            public void onError(String utteranceId) {
                mainHandler.post(() -> handleUtteranceFinished(utteranceId, true, "tts_error"));
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                mainHandler.post(() -> handleUtteranceFinished(utteranceId, true, "tts_error_" + errorCode));
            }
        });
    }

    private void handleUtteranceFinished(String utteranceId, boolean failed, String errMsg) {
        if (utteranceId == null || !utteranceId.equals(activeUtteranceId)) {
            return;
        }
        SpeechJob finished = currentActiveJob;
        currentActiveJob = null;
        activeUtteranceId = null;
        nativeTtsSpeaking = false;

        String ch = finished != null ? finished.channel : "assistant";
        String tok = finished != null ? finished.token : "";
        String txt = finished != null ? finished.text : "";
        if (failed) {
            lastTtsError = errMsg;
        }
        ViLuongBridgePlugin.emitNativeTtsState(false, ch, tok, txt, failed, failed ? errMsg : "");

        if (finished != null && finished.onDone != null) {
            try {
                finished.onDone.onDone();
            } catch (Throwable ignored) {
            }
        }

        if (!hasAnyPendingSpeech()) {
            abandonTtsAudioFocus();
        }
        pumpNextSpeechIfIdle();
    }

    private boolean hasAnyPendingSpeech() {
        return currentActiveJob != null || !assistantQueue.isEmpty() || (!notificationPaused && !notificationQueue.isEmpty());
    }

    private void failPendingSpeechJobs(String reason) {
        List<SpeechJob> drained = new ArrayList<>();
        if (currentActiveJob != null) {
            drained.add(currentActiveJob);
            currentActiveJob = null;
        }
        activeUtteranceId = null;
        nativeTtsSpeaking = false;
        while (!assistantQueue.isEmpty()) {
            drained.add(assistantQueue.poll());
        }
        while (!notificationQueue.isEmpty()) {
            drained.add(notificationQueue.poll());
        }
        abandonTtsAudioFocus();
        for (SpeechJob job : drained) {
            ViLuongBridgePlugin.emitNativeTtsState(false, job.channel, job.token, job.text, true, reason);
            if (job.onDone != null) {
                try {
                    job.onDone.onDone();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void requestTtsAudioFocus() {
        if (audioManager == null || hasTtsAudioFocus) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                ttsFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setAcceptsDelayedFocusGain(true)
                    .build();
                int res = audioManager.requestAudioFocus(ttsFocusRequest);
                hasTtsAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            } else {
                int res = audioManager.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                hasTtsAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            }
        } catch (Throwable ignored) {
        }
    }

    private void abandonTtsAudioFocus() {
        if (audioManager == null || !hasTtsAudioFocus) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && ttsFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(ttsFocusRequest);
            } else {
                audioManager.abandonAudioFocus(null);
            }
        } catch (Throwable ignored) {
        } finally {
            ttsFocusRequest = null;
            hasTtsAudioFocus = false;
        }
    }

    public void setCallState(boolean inCall) {
        mainHandler.post(() -> {
            pausedByCall = inCall;
            if (inCall) {
                stopAllTtsInternal(false);
                stopCommandRecognitionInternal(false);
                AiForegroundService.setWakeListenerPaused(true);
            } else {
                AiForegroundService.syncWakePauseFromSavedState();
                pumpNextSpeechIfIdle();
            }
        });
    }

    public void setPocketState(boolean inPocket) {
        mainHandler.post(() -> {
            inPocketPaused = inPocket;
            if (inPocket) {
                stopCommandRecognitionInternal(false);
            } else {
                pumpNextSpeechIfIdle();
            }
        });
    }

    public void setJsTtsSpeaking(boolean speaking) {
        mainHandler.post(() -> {
            jsTtsSpeaking = speaking;
            if (speaking) {
                AiForegroundService.setWakeListenerPaused(true);
            } else if (!nativeTtsSpeaking && !commandMicBusy && !pausedByCall) {
                AiForegroundService.syncWakePauseFromSavedState();
                pumpNextSpeechIfIdle();
            }
        });
    }

    public void enqueueNotificationSpeech(String text, String token, SpeechDoneCallback onDone) {
        if (text == null || text.trim().isEmpty()) {
            if (onDone != null) onDone.onDone();
            return;
        }
        mainHandler.post(() -> {
            notificationQueue.offer(new SpeechJob("notification", text.trim(), token, onDone));
            ensureTtsInitialized();
            pumpNextSpeechIfIdle();
        });
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent, String token, SpeechDoneCallback onDone) {
        if (text == null || text.trim().isEmpty()) {
            if (onDone != null) onDone.onDone();
            return;
        }
        mainHandler.post(() -> {
            if (interruptCurrent) {
                stopCurrentTtsUtteranceOnly();
                assistantQueue.clear();
            }
            assistantQueue.offer(new SpeechJob("assistant", text.trim(), token, onDone));
            ensureTtsInitialized();
            pumpNextSpeechIfIdle();
        });
    }

    public void pauseNotificationTts() {
        mainHandler.post(() -> {
            notificationPaused = true;
            if (currentActiveJob != null && "notification".equals(currentActiveJob.channel)) {
                stopCurrentTtsUtteranceOnly();
                pumpNextSpeechIfIdle();
            }
        });
    }

    public void resumeNotificationTts() {
        mainHandler.post(() -> {
            notificationPaused = false;
            pumpNextSpeechIfIdle();
        });
    }

    public void stopNotificationTtsOnly() {
        mainHandler.post(() -> {
            notificationQueue.clear();
            if (currentActiveJob != null && "notification".equals(currentActiveJob.channel)) {
                stopCurrentTtsUtteranceOnly();
            }
            if (!hasAnyPendingSpeech()) {
                abandonTtsAudioFocus();
            }
            pumpNextSpeechIfIdle();
        });
    }

    public void stopAssistantTtsOnly() {
        mainHandler.post(() -> {
            assistantQueue.clear();
            if (currentActiveJob != null && "assistant".equals(currentActiveJob.channel)) {
                stopCurrentTtsUtteranceOnly();
            }
            if (!hasAnyPendingSpeech()) {
                abandonTtsAudioFocus();
            }
            pumpNextSpeechIfIdle();
        });
    }

    public void stopAllTts() {
        mainHandler.post(() -> stopAllTtsInternal(true));
    }

    private void stopCurrentTtsUtteranceOnly() {
        if (tts != null) {
            try {
                tts.stop();
            } catch (Throwable ignored) {
            }
        }
        if (currentActiveJob != null) {
            SpeechJob prev = currentActiveJob;
            currentActiveJob = null;
            activeUtteranceId = null;
            nativeTtsSpeaking = false;
            ViLuongBridgePlugin.emitNativeTtsState(false, prev.channel, prev.token, prev.text);
        }
    }

    private void stopAllTtsInternal(boolean restoreWakeListener) {
        List<SpeechJob> pendingCallbacks = new ArrayList<>();
        if (currentActiveJob != null) {
            pendingCallbacks.add(currentActiveJob);
            currentActiveJob = null;
        }
        while (!assistantQueue.isEmpty()) {
            pendingCallbacks.add(assistantQueue.poll());
        }
        while (!notificationQueue.isEmpty()) {
            pendingCallbacks.add(notificationQueue.poll());
        }
        activeUtteranceId = null;
        nativeTtsSpeaking = false;
        if (tts != null) {
            try {
                tts.stop();
            } catch (Throwable ignored) {
            }
        }
        abandonTtsAudioFocus();
        for (SpeechJob job : pendingCallbacks) {
            ViLuongBridgePlugin.emitNativeTtsState(false, job.channel, job.token, job.text);
            if (job.onDone != null) {
                try {
                    job.onDone.onDone();
                } catch (Throwable ignored) {
                }
            }
        }
        if (restoreWakeListener && !commandMicBusy && !jsTtsSpeaking && !pausedByCall) {
            AiForegroundService.syncWakePauseFromSavedState();
        }
    }

    private void pumpNextSpeechIfIdle() {
        if (pausedByCall || inPocketPaused || commandMicBusy || jsTtsSpeaking) {
            return;
        }
        if (currentActiveJob != null || nativeTtsSpeaking) {
            return;
        }
        if (!ttsReady || tts == null) {
            ensureTtsInitialized();
            return;
        }

        SpeechJob nextJob = null;
        if (!assistantQueue.isEmpty()) {
            nextJob = assistantQueue.poll();
        } else if (!notificationPaused && !notificationQueue.isEmpty()) {
            nextJob = notificationQueue.poll();
        }

        if (nextJob == null) {
            if (!hasAnyPendingSpeech()) {
                abandonTtsAudioFocus();
            }
            return;
        }

        AiForegroundService.setWakeListenerPaused(true);
        requestTtsAudioFocus();
        applyTtsVolumeToStream();
        applyTtsVoiceAndRate(nextJob.channel);

        String utteranceId = "vl_tts_" + UUID.randomUUID().toString();
        currentActiveJob = nextJob;
        activeUtteranceId = utteranceId;
        nativeTtsSpeaking = true;

        int speakRes = TextToSpeech.ERROR;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                Bundle params = new Bundle();
                params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                speakRes = tts.speak(nextJob.text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
            } else {
                HashMap<String, String> map = new HashMap<>();
                map.put(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId);
                map.put(TextToSpeech.Engine.KEY_PARAM_VOLUME, "1.0");
                speakRes = tts.speak(nextJob.text, TextToSpeech.QUEUE_FLUSH, map);
            }
        } catch (Throwable t) {
            lastTtsError = t.getMessage() != null ? t.getMessage() : "tts_speak_exception";
            speakRes = TextToSpeech.ERROR;
        }

        if (speakRes != TextToSpeech.SUCCESS) {
            handleUtteranceFinished(utteranceId, true, "tts_speak_failed_" + speakRes);
        } else {
            ViLuongBridgePlugin.emitNativeTtsState(true, nextJob.channel, nextJob.token, nextJob.text);
        }
    }

    public void startCommandRecognition(CommandSpeechCallback callback) {
        mainHandler.post(() -> {
            if (pausedByCall) {
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_CLIENT);
                    callback.onEnded();
                }
                return;
            }
            stopAllTtsInternal(false);
            AiForegroundService.setWakeListenerPaused(true);
            stopCommandRecognitionInternal(false);

            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_CLIENT);
                    callback.onEnded();
                }
                return;
            }

            currentCommandCallback = callback;
            commandMicBusy = true;

            try {
                commandRecognizer = SpeechRecognizer.createSpeechRecognizer(appContext);
                commandRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean finalized = false;

                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        CommandSpeechCallback cb = currentCommandCallback;
                        if (cb != null) cb.onReady();
                    }

                    @Override
                    public void onBeginningOfSpeech() {
                        CommandSpeechCallback cb = currentCommandCallback;
                        if (cb != null) cb.onAudioReceived();
                    }

                    @Override
                    public void onRmsChanged(float rmsdB) {}

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (finalized) return;
                        finalized = true;
                        CommandSpeechCallback cb = currentCommandCallback;
                        releaseCommandRecognizerOnly();
                        commandMicBusy = false;
                        if (cb != null) {
                            cb.onError(error);
                            cb.onEnded();
                        }
                        if (!FloatingBubbleService.isSessionActive()) {
                            AiForegroundService.syncWakePauseFromSavedState();
                        }
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (finalized) return;
                        finalized = true;
                        String best = extractBestRecognitionText(results);
                        CommandSpeechCallback cb = currentCommandCallback;
                        releaseCommandRecognizerOnly();
                        commandMicBusy = false;
                        if (cb != null) {
                            cb.onResult(best);
                            cb.onEnded();
                        }
                        if (!FloatingBubbleService.isSessionActive()) {
                            AiForegroundService.syncWakePauseFromSavedState();
                        }
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (finalized) return;
                        String partial = extractBestRecognitionText(partialResults);
                        CommandSpeechCallback cb = currentCommandCallback;
                        if (cb != null && !partial.isEmpty()) {
                            cb.onPartial(partial);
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
                commandRecognizer.startListening(intent);
            } catch (Throwable t) {
                releaseCommandRecognizerOnly();
                commandMicBusy = false;
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_CLIENT);
                    callback.onEnded();
                }
                if (!FloatingBubbleService.isSessionActive()) {
                    AiForegroundService.syncWakePauseFromSavedState();
                }
            }
        });
    }

    public void stopCommandRecognition() {
        mainHandler.post(() -> stopCommandRecognitionInternal(true));
    }

    private void stopCommandRecognitionInternal(boolean restoreWake) {
        CommandSpeechCallback cb = currentCommandCallback;
        boolean wasBusy = commandMicBusy || commandRecognizer != null;
        releaseCommandRecognizerOnly();
        commandMicBusy = false;
        if (wasBusy && cb != null) {
            try {
                cb.onEnded();
            } catch (Throwable ignored) {
            }
        }
        if (restoreWake && !FloatingBubbleService.isSessionActive()) {
            AiForegroundService.syncWakePauseFromSavedState();
        }
    }

    private void releaseCommandRecognizerOnly() {
        currentCommandCallback = null;
        if (commandRecognizer != null) {
            try {
                commandRecognizer.stopListening();
            } catch (Throwable ignored) {
            }
            try {
                commandRecognizer.cancel();
            } catch (Throwable ignored) {
            }
            try {
                commandRecognizer.destroy();
            } catch (Throwable ignored) {
            }
            commandRecognizer = null;
        }
    }

    private static String extractBestRecognitionText(Bundle bundle) {
        if (bundle == null) return "";
        ArrayList<String> list = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null && !list.isEmpty()) {
            for (String s : list) {
                if (s != null && !s.trim().isEmpty()) {
                    return s.trim();
                }
            }
        }
        return "";
    }

    public void shutdown() {
        mainHandler.post(() -> {
            stopCommandRecognitionInternal(false);
            stopAllTtsInternal(false);
            if (tts != null) {
                try {
                    tts.stop();
                    tts.shutdown();
                } catch (Throwable ignored) {
                }
                tts = null;
                ttsReady = false;
            }
        });
    }
}
