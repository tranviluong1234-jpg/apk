package com.viluong.ai.business;

import android.Manifest;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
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
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.speech.SpeechRecognizer;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Dedicated Liquid Glass 3D Floating Assistant Overlay Service.
 *
 * Key guarantees:
 * 1. Strictly checks Settings.canDrawOverlays(context) before adding TYPE_APPLICATION_OVERLAY.
 *    If permission is missing or denied, falls back safely to a tap-to-open notification without crashing.
 * 2. Connected directly to real assistant states (IDLE, LISTENING, THINKING, SPEAKING, ERROR) and
 *    real microphone RMS amplitude from AudioCoordinator's single shared SpeechRecognizer.
 * 3. Every wake session gets a unique monotonic sessionId (AtomicLong). Per-session silence timeout
 *    (default 7,000 ms, configurable 4,000-15,000 ms), active-speech cap (18s), processing watchdog (22s),
 *    and exit animations are strictly gated by sessionId so stale callbacks NEVER hang or dismiss a new session.
 * 4. Smoothly remembers user-dragged (x, y) coordinates in SharedPreferences and clamps to screen bounds.
 * 5. Handles WebView-dead/backgrounded delivery cleanly with ACK verification, basic offline time/date
 *    fallback, Activity launch when allowed, and honest native TTS status if Android suspended the WebView.
 */
public class FloatingBubbleService extends Service {
    private static final String TAG = "FloatingBubbleService";
    private static final String PREFS_NAME = "vl_floating_bubble_prefs";
    private static final String KEY_POS_X = "bubble_pos_x";
    private static final String KEY_POS_Y = "bubble_pos_y";
    private static final String WAKE_ALERT_CHANNEL_ID = "viluong_ai_wake_alert";
    private static final int WAKE_ALERT_NOTIFICATION_ID = 1009;

    public static final long DEFAULT_SILENCE_TIMEOUT_MS = 7000L;
    private static final long MIN_SILENCE_TIMEOUT_MS = 4000L;
    private static final long MAX_SILENCE_TIMEOUT_MS = 15000L;
    private static final long ACTIVE_SPEECH_MAX_MS = 18000L;
    private static final long BRIDGE_ACK_TIMEOUT_MS = 2200L;
    private static final long BRIDGE_COLD_BOOT_WAIT_MS = 2400L;
    private static final long PROCESSING_WATCHDOG_MS = 22000L;
    private static final long SPEAKING_WATCHDOG_MS = 32000L;
    private static final long ERROR_DISPLAY_MS = 2500L;
    private static final long POST_SPEECH_LINGER_MS = 1400L;
    private static final long WAKE_RESUME_COOLDOWN_MS = 450L;

    public static final String ACTION_START_WAKE_SESSION = "com.viluong.ai.business.BUBBLE_START_WAKE";
    public static final String ACTION_UPDATE_STATE = "com.viluong.ai.business.BUBBLE_UPDATE_STATE";
    public static final String ACTION_DISMISS = "com.viluong.ai.business.BUBBLE_DISMISS";

    public static final String EXTRA_SESSION_ID = "bubble_session_id";
    public static final String EXTRA_REMAINDER = "bubble_remainder";
    public static final String EXTRA_IS_LOCKED = "bubble_is_locked";
    public static final String EXTRA_TRIGGER = "bubble_trigger";
    public static final String EXTRA_STATE = "bubble_state";
    public static final String EXTRA_TEXT = "bubble_text";
    public static final String EXTRA_START_LISTENING = "bubble_start_listening";

    public enum BubbleState {
        IDLE,
        LISTENING,
        THINKING,
        SPEAKING,
        ERROR
    }

    private static volatile FloatingBubbleService activeService;
    private static final AtomicLong sessionCounter = new AtomicLong(0L);
    private static volatile long currentSessionId = 0L;
    private static volatile BubbleState currentState = BubbleState.IDLE;
    private static volatile String currentCaption = "";
    private static volatile boolean overlayAttached = false;
    private static volatile boolean sessionAcknowledgedByJs = false;
    private static volatile boolean nativeOwnedSpeechForSession = false;

    private Handler mainHandler;
    private WindowManager windowManager;
    private WindowManager.LayoutParams layoutParams;
    private LinearLayout rootLayout;
    private LiquidGlassBubbleView orbView;
    private TextView captionView;
    private ValueAnimator hideAnimator;

    private Runnable silenceTimeoutRunnable;
    private Runnable processingWatchdogRunnable;
    private Runnable bridgeAckTimeoutRunnable;
    private Runnable autoDismissRunnable;
    private Runnable resumeWakeRunnable;

    private volatile boolean speechDetectedInSession = false;
    private volatile boolean currentSessionLocked = false;
    private volatile String currentTriggerSource = "wake_word";

    // -------------------------------------------------------------------------
    // Public Static Control API
    // -------------------------------------------------------------------------

    public static boolean isSessionActive() {
        BubbleState st = currentState;
        return currentSessionId > 0L && (
            st == BubbleState.LISTENING
                || st == BubbleState.THINKING
                || st == BubbleState.SPEAKING
        );
    }

    public static boolean isOverlayVisible() {
        return overlayAttached && activeService != null;
    }

    public static long getCurrentSessionId() {
        return currentSessionId;
    }

    public static BubbleState getCurrentState() {
        return currentState;
    }

    public static String getCurrentCaption() {
        return currentCaption != null ? currentCaption : "";
    }

    public static long clampSilenceTimeout(long ms) {
        if (ms <= 0L) return DEFAULT_SILENCE_TIMEOUT_MS;
        return Math.max(MIN_SILENCE_TIMEOUT_MS, Math.min(MAX_SILENCE_TIMEOUT_MS, ms));
    }

    public static boolean canDrawOverlaySafely(Context context) {
        if (context == null) return false;
        try {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static long startWakeSession(
        Context context,
        String remainder,
        boolean isLocked,
        String triggerSource
    ) {
        if (context == null) return 0L;
        final long sessionId = sessionCounter.incrementAndGet();
        final String cleanRem = remainder != null ? remainder.trim() : "";
        final String cleanTrigger = (triggerSource != null && !triggerSource.trim().isEmpty())
            ? triggerSource.trim()
            : "wake_word";

        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> svc.beginWakeSessionOnMain(sessionId, cleanRem, isLocked, cleanTrigger, true));
            return sessionId;
        }

        try {
            Intent intent = new Intent(context.getApplicationContext(), FloatingBubbleService.class);
            intent.setAction(ACTION_START_WAKE_SESSION);
            intent.putExtra(EXTRA_SESSION_ID, sessionId);
            intent.putExtra(EXTRA_REMAINDER, cleanRem);
            intent.putExtra(EXTRA_IS_LOCKED, isLocked);
            intent.putExtra(EXTRA_TRIGGER, cleanTrigger);
            intent.putExtra(EXTRA_START_LISTENING, true);
            context.getApplicationContext().startService(intent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to start FloatingBubbleService from background: " + e.getMessage());
            postWakeTapNotification(context, cleanRem, "Chạm để nói lệnh với Trợ lý Vĩ Lương");
            AiForegroundService.setWakeListenerPaused(false);
        }
        return sessionId;
    }

    public static void acknowledgeJsCommand(long sessionId) {
        if (sessionId <= 0L || sessionId != currentSessionId) return;
        sessionAcknowledgedByJs = true;
        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> {
                if (currentSessionId == sessionId && svc.bridgeAckTimeoutRunnable != null) {
                    svc.mainHandler.removeCallbacks(svc.bridgeAckTimeoutRunnable);
                    svc.bridgeAckTimeoutRunnable = null;
                }
            });
        }
    }

    public static void updateStateFromJs(long sessionId, String stateName, String text) {
        FloatingBubbleService svc = activeService;
        if (svc == null || svc.mainHandler == null) return;
        svc.mainHandler.post(() -> {
            long activeId = currentSessionId;
            if (activeId <= 0L) return;
            if (sessionId > 0L && sessionId != activeId) return;

            BubbleState parsed = parseState(stateName);
            String caption = text != null ? text.trim() : "";

            if (parsed == BubbleState.IDLE) {
                svc.scheduleAutoDismissOnMain(activeId, POST_SPEECH_LINGER_MS);
                return;
            }
            if (parsed == BubbleState.THINKING) {
                sessionAcknowledgedByJs = true;
                svc.cancelBridgeAckTimerOnMain();
                svc.cancelAutoDismissOnMain();
                svc.applyVisualStateOnMain(BubbleState.THINKING, caption.isEmpty() ? "Đang xử lý..." : truncateCaption(caption));
                svc.armProcessingWatchdogOnMain(activeId, PROCESSING_WATCHDOG_MS);
                return;
            }
            if (parsed == BubbleState.SPEAKING) {
                sessionAcknowledgedByJs = true;
                svc.cancelBridgeAckTimerOnMain();
                svc.cancelAutoDismissOnMain();
                svc.applyVisualStateOnMain(BubbleState.SPEAKING, caption.isEmpty() ? "Đang trả lời..." : truncateCaption(caption));
                svc.armProcessingWatchdogOnMain(activeId, SPEAKING_WATCHDOG_MS);
                return;
            }
            if (parsed == BubbleState.LISTENING) {
                svc.beginWakeSessionOnMain(activeId, "", svc.currentSessionLocked, "continue", true);
                return;
            }
            if (parsed == BubbleState.ERROR) {
                svc.cancelAllSessionTimersOnMain();
                svc.applyVisualStateOnMain(BubbleState.ERROR, caption.isEmpty() ? "Không thể xử lý lúc này" : truncateCaption(caption));
                svc.scheduleAutoDismissOnMain(activeId, ERROR_DISPLAY_MS);
            }
        });
    }

    public static void onNativeAssistantTtsStateChanged(boolean speaking, String textSnippet) {
        FloatingBubbleService svc = activeService;
        if (svc == null || svc.mainHandler == null) return;
        svc.mainHandler.post(() -> {
            long activeId = currentSessionId;
            if (activeId <= 0L || !overlayAttached) return;
            if (speaking) {
                if (currentState == BubbleState.THINKING || currentState == BubbleState.SPEAKING) {
                    svc.cancelAutoDismissOnMain();
                    String label = (textSnippet != null && !textSnippet.trim().isEmpty())
                        ? truncateCaption(textSnippet.trim())
                        : "Đang trả lời...";
                    svc.applyVisualStateOnMain(BubbleState.SPEAKING, label);
                    svc.armProcessingWatchdogOnMain(activeId, SPEAKING_WATCHDOG_MS);
                }
            } else {
                if (currentState == BubbleState.SPEAKING && !nativeOwnedSpeechForSession) {
                    svc.scheduleAutoDismissOnMain(activeId, POST_SPEECH_LINGER_MS);
                }
            }
        });
    }

    public static void dismissSession(Context context, long sessionId) {
        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> svc.finishAndHideSessionOnMain(sessionId, true));
            return;
        }
        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        overlayAttached = false;
        AiForegroundService.setProcessingCommand(context, false);
        AiForegroundService.setWakeListenerPaused(false);
        if (context != null) {
            try {
                context.getApplicationContext().stopService(new Intent(context.getApplicationContext(), FloatingBubbleService.class));
            } catch (Exception ignored) {
            }
        }
    }

    private static BubbleState parseState(String raw) {
        if (raw == null) return BubbleState.IDLE;
        String lower = raw.trim().toLowerCase(Locale.ROOT);
        if ("listening".equals(lower)) return BubbleState.LISTENING;
        if ("thinking".equals(lower) || "processing".equals(lower)) return BubbleState.THINKING;
        if ("speaking".equals(lower) || "replying".equals(lower)) return BubbleState.SPEAKING;
        if ("error".equals(lower)) return BubbleState.ERROR;
        return BubbleState.IDLE;
    }

    private static String truncateCaption(String text) {
        if (text == null) return "";
        String clean = text.replaceAll("\\s+", " ").trim();
        return clean.length() > 78 ? clean.substring(0, 75) + "..." : clean;
    }

    // -------------------------------------------------------------------------
    // Service Lifecycle
    // -------------------------------------------------------------------------

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        mainHandler = new Handler(Looper.getMainLooper());
        try {
            windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeService = this;
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_START_WAKE_SESSION.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            if (sid <= 0L) {
                sid = sessionCounter.incrementAndGet();
            }
            final long finalSid = sid;
            final String remainder = intent.getStringExtra(EXTRA_REMAINDER);
            final boolean isLocked = intent.getBooleanExtra(EXTRA_IS_LOCKED, false);
            final String trigger = intent.getStringExtra(EXTRA_TRIGGER);
            final boolean startListening = intent.getBooleanExtra(EXTRA_START_LISTENING, true);
            mainHandler.post(() -> beginWakeSessionOnMain(
                finalSid,
                remainder != null ? remainder.trim() : "",
                isLocked,
                trigger != null ? trigger : "wake_word",
                startListening
            ));
        } else if (ACTION_UPDATE_STATE.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            String st = intent.getStringExtra(EXTRA_STATE);
            String txt = intent.getStringExtra(EXTRA_TEXT);
            updateStateFromJs(sid, st, txt);
        } else if (ACTION_DISMISS.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            mainHandler.post(() -> finishAndHideSessionOnMain(sid, true));
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        cancelAllSessionTimersOnMain();
        cancelResumeWakeTimerOnMain();
        AudioCoordinator.getInstance(this).stopBackgroundCommandRecognition();
        removeOverlayImmediatelyOnMain();
        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        overlayAttached = false;
        activeService = null;
        AiForegroundService.setProcessingCommand(this, false);
        AiForegroundService.setWakeListenerPaused(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // -------------------------------------------------------------------------
    // Core Wake Session State Machine (Main Thread Only)
    // -------------------------------------------------------------------------

    private void beginWakeSessionOnMain(
        long sessionId,
        String remainder,
        boolean isLocked,
        String triggerSource,
        boolean startListening
    ) {
        // Ignore superseded wake requests
        if (sessionId < currentSessionId) {
            return;
        }

        // Cancel any previous session's timers, hide animation, and background mic cleanly
        cancelAllSessionTimersOnMain();
        cancelResumeWakeTimerOnMain();
        if (hideAnimator != null) {
            hideAnimator.cancel();
            hideAnimator = null;
        }

        currentSessionId = sessionId;
        currentSessionLocked = isLocked;
        currentTriggerSource = triggerSource;
        speechDetectedInSession = false;
        sessionAcknowledgedByJs = false;
        nativeOwnedSpeechForSession = false;

        AiForegroundService.setWakeListenerPaused(true);

        boolean hasOverlay = canDrawOverlaySafely(this);
        if (!hasOverlay) {
            Log.w(TAG, "Overlay permission not granted; posting safe tap-to-open wake notification.");
            postWakeTapNotification(
                this,
                remainder,
                "Chưa cấp quyền bong bóng nổi. Chạm để mở Trợ lý Vĩ Lương."
            );
            ViLuongBridgePlugin.emitFloatingBubbleState(sessionId, "overlay_permission_required", "Chưa cấp quyền hiển thị trên ứng dụng khác");
            if (!remainder.isEmpty()) {
                dispatchTranscriptOnMain(sessionId, remainder);
                return;
            }
            // Always release wake listener cleanly when overlay cannot be attached so it never gets stuck paused
            currentSessionId = 0L;
            currentState = BubbleState.IDLE;
            scheduleResumeWakeOnMain();
            return;
        }

        ensureOverlayAttachedOnMain();
        if (!overlayAttached) {
            postWakeTapNotification(this, remainder, "Chạm để gọi Trợ lý Vĩ Lương");
            currentSessionId = 0L;
            currentState = BubbleState.IDLE;
            scheduleResumeWakeOnMain();
            return;
        }

        // Immediate inline command captured right after the wake phrase (e.g. "OK trợ lý mấy giờ rồi")
        if (!remainder.isEmpty()) {
            if (AiForegroundService.isEndConversationCommand(remainder)) {
                applyVisualStateOnMain(BubbleState.IDLE, "Đã đóng trợ lý");
                scheduleAutoDismissOnMain(sessionId, 600L);
                return;
            }
            dispatchTranscriptOnMain(sessionId, remainder);
            return;
        }

        if (!startListening) {
            applyVisualStateOnMain(BubbleState.IDLE, "Chạm để nói lệnh...");
            scheduleAutoDismissOnMain(sessionId, clampSilenceTimeout(AiForegroundService.bubbleSilenceTimeoutMs));
            return;
        }

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            applyVisualStateOnMain(BubbleState.ERROR, "Chưa cấp quyền micro");
            scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
            return;
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            applyVisualStateOnMain(BubbleState.ERROR, "Máy chưa có dịch vụ nhận giọng nói");
            scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
            return;
        }

        Runnable openCommandRecognizer = () -> {
            if (currentSessionId != sessionId) return;
            if (!FloatingBubbleService.isSessionActive()) return;
            applyVisualStateOnMain(BubbleState.LISTENING, "Đang nghe lệnh...");
            long silenceTimeoutMs = clampSilenceTimeout(AiForegroundService.bubbleSilenceTimeoutMs);
            armSilenceTimeoutOnMain(sessionId, silenceTimeoutMs);

            AudioCoordinator.getInstance(this).startBackgroundCommandRecognition(new AudioCoordinator.CommandSpeechCallback() {
                @Override
                public void onReady() {
                    if (currentSessionId != sessionId) return;
                    applyVisualStateOnMain(BubbleState.LISTENING, "Đang nghe lệnh...");
                }

                @Override
                public void onBeginningOfSpeech() {
                    if (currentSessionId != sessionId) return;
                    speechDetectedInSession = true;
                    // User is speaking: replace initial 6-8s silence timeout with generous active-speech safety cap
                    armSilenceTimeoutOnMain(sessionId, ACTIVE_SPEECH_MAX_MS);
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                    if (currentSessionId != sessionId || orbView == null) return;
                    float normalized = Math.max(0f, Math.min(1f, (rmsdB + 2f) / 12f));
                    orbView.setAudioLevel(normalized);
                }

                @Override
                public void onPartial(String text) {
                    if (currentSessionId != sessionId) return;
                    String clean = text != null ? text.trim() : "";
                    if (!clean.isEmpty()) {
                        speechDetectedInSession = true;
                        armSilenceTimeoutOnMain(sessionId, ACTIVE_SPEECH_MAX_MS);
                        applyVisualStateOnMain(
                            BubbleState.LISTENING,
                            currentSessionLocked ? "Đang nghe..." : truncateCaption(clean)
                        );
                    }
                }

                @Override
                public void onResult(String text) {
                    if (currentSessionId != sessionId) return;
                    cancelSilenceTimeoutOnMain();
                    if (orbView != null) orbView.setAudioLevel(0f);

                    String raw = text != null ? text.trim() : "";
                    String stripped = AiForegroundService.extractAfterWakeWord(raw);
                    String command = !stripped.isEmpty() ? stripped : raw;

                    if (command.isEmpty()) {
                        finishAndHideSessionOnMain(sessionId, true);
                        return;
                    }
                    if (AiForegroundService.isEndConversationCommand(raw) || AiForegroundService.isEndConversationCommand(command)) {
                        applyVisualStateOnMain(BubbleState.IDLE, "Đã đóng trợ lý");
                        scheduleAutoDismissOnMain(sessionId, 550L);
                        return;
                    }
                    dispatchTranscriptOnMain(sessionId, command);
                }

                @Override
                public void onError(int errorCode) {
                    if (currentSessionId != sessionId) return;
                    cancelSilenceTimeoutOnMain();
                    if (orbView != null) orbView.setAudioLevel(0f);

                    // No speech / timeout -> hide cleanly without lingering
                    if (errorCode == SpeechRecognizer.ERROR_NO_MATCH
                        || errorCode == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        finishAndHideSessionOnMain(sessionId, true);
                        return;
                    }

                    String errMsg = mapSpeechErrorToVietnamese(errorCode);
                    applyVisualStateOnMain(BubbleState.ERROR, errMsg);
                    scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
                }

                @Override
                public void onEnded() {
                    // Result/error already transitioned state
                }
            });
        };

        boolean shouldPlayCue = "wake_word".equals(currentTriggerSource)
            || "system_assist".equals(currentTriggerSource)
            || "voice_command".equals(currentTriggerSource)
            || "manual_trigger".equals(currentTriggerSource)
            || "lock_test".equals(currentTriggerSource);

        if (shouldPlayCue) {
            applyVisualStateOnMain(BubbleState.LISTENING, "Nghe đây anh Lương...");
            AudioCoordinator.getInstance(this).playNativeTingChime(true, () -> {
                if (currentSessionId == sessionId) {
                    openCommandRecognizer.run();
                }
            });
        } else {
            openCommandRecognizer.run();
        }
    }

    private void dispatchTranscriptOnMain(long sessionId, String command) {
        if (currentSessionId != sessionId) return;
        cancelSilenceTimeoutOnMain();
        cancelAutoDismissOnMain();
        AiForegroundService.setProcessingCommand(this, true);

        String shownText = currentSessionLocked ? "Đang xử lý câu lệnh..." : truncateCaption(command);
        applyVisualStateOnMain(BubbleState.THINKING, shownText);
        armProcessingWatchdogOnMain(sessionId, PROCESSING_WATCHDOG_MS);

        boolean isLockedNow = isDeviceLocked();
        currentSessionLocked = isLockedNow;

        // Instant pure-native answers (time/date, open installed app) when locked or UI closed
        if (isLockedNow || !ViLuongBridgePlugin.isWebViewBridgeAlive()) {
            String offlineReply = tryInstantLocalTimeDateAnswer(command);
            if (offlineReply != null) {
                speakNativeBubbleReplyOnMain(sessionId, offlineReply);
                return;
            }
            if (!isLockedNow) {
                String appOpenReply = tryOpenCommonAppDirectly(command);
                if (appOpenReply != null) {
                    speakNativeBubbleReplyOnMain(sessionId, appOpenReply);
                    return;
                }
            }
        }

        // Route to the live WebView AI engine when available (handles Gemini, music, orders, maps, history)
        boolean bridgeAlive = ViLuongBridgePlugin.isWebViewBridgeAlive();
        boolean dispatchedToLiveBridge = ViLuongBridgePlugin.emitNativeVoiceCommand(
            sessionId,
            command,
            isLockedNow,
            currentTriggerSource
        );

        // If UI was closed completely while background service stayed ON, immediately launch MainActivity when unlocked
        if ((!dispatchedToLiveBridge || !bridgeAlive) && !isLockedNow) {
            boolean launched = tryLaunchMainActivityForPendingCommand(sessionId, command, false);
            if (launched) {
                cancelBridgeAckTimerOnMain();
                bridgeAckTimeoutRunnable = () -> {
                    if (currentSessionId != sessionId || sessionAcknowledgedByJs) return;
                    handleUnreachableWebViewFallbackOnMain(sessionId, command);
                };
                mainHandler.postDelayed(bridgeAckTimeoutRunnable, BRIDGE_COLD_BOOT_WAIT_MS);
                return;
            }
        } else if (isLockedNow && !bridgeAlive) {
            String lockPrompt = "Để thực hiện lệnh này hoặc mở nhạc, anh mở khóa màn hình giúp em nhé.";
            postWakeTapNotification(this, command, "Mở khóa để thực hiện: " + truncateCaption(command));
            speakNativeBubbleReplyOnMain(sessionId, lockPrompt);
            return;
        }

        cancelBridgeAckTimerOnMain();
        bridgeAckTimeoutRunnable = () -> {
            if (currentSessionId != sessionId || sessionAcknowledgedByJs) return;
            boolean launched = tryLaunchMainActivityForPendingCommand(sessionId, command, isLockedNow);
            if (launched) {
                bridgeAckTimeoutRunnable = () -> {
                    if (currentSessionId != sessionId || sessionAcknowledgedByJs) return;
                    handleUnreachableWebViewFallbackOnMain(sessionId, command);
                };
                mainHandler.postDelayed(bridgeAckTimeoutRunnable, BRIDGE_COLD_BOOT_WAIT_MS);
                return;
            }
            handleUnreachableWebViewFallbackOnMain(sessionId, command);
        };
        mainHandler.postDelayed(bridgeAckTimeoutRunnable, BRIDGE_ACK_TIMEOUT_MS);
    }

    private String tryOpenCommonAppDirectly(String transcript) {
        if (transcript == null) return null;
        String norm = Normalizer.normalize(transcript, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
        if (!norm.startsWith("mo ") && !norm.contains("mo ung dung") && !norm.contains("mo app")) {
            return null;
        }
        // Skip song/video/order commands ("mở bài ...", "mở nhạc ...") so they route to WebView/Music engine
        if (norm.contains("bai ") || norm.contains("nhac") || norm.contains("phim") || norm.contains("video")) {
            return null;
        }
        String targetPkg = null;
        String appLabel = null;
        if (norm.contains("zalo")) {
            targetPkg = "com.zing.zalo";
            appLabel = "Zalo";
        } else if (norm.contains("youtube")) {
            targetPkg = "com.google.android.youtube";
            appLabel = "YouTube";
        } else if (norm.contains("facebook")) {
            targetPkg = "com.facebook.katana";
            appLabel = "Facebook";
        } else if (norm.contains("messenger")) {
            targetPkg = "com.facebook.orca";
            appLabel = "Messenger";
        } else if (norm.contains("tiktok")) {
            targetPkg = "com.ss.android.ugc.trill";
            appLabel = "TikTok";
        } else if (norm.contains("ban do") || norm.contains("google maps") || norm.contains("maps")) {
            targetPkg = "com.google.android.apps.maps";
            appLabel = "Google Maps";
        } else if (norm.contains("cai dat") || norm.contains("settings")) {
            try {
                Intent settingsIntent = new Intent(android.provider.Settings.ACTION_SETTINGS);
                settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(settingsIntent);
                return "Đang mở Cài đặt điện thoại anh nhé.";
            } catch (Exception ignored) {
                return null;
            }
        }
        if (targetPkg != null) {
            try {
                Intent launchIntent = getPackageManager().getLaunchIntentForPackage(targetPkg);
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(launchIntent);
                    return "Đang mở " + appLabel + " giúp anh.";
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    private void handleUnreachableWebViewFallbackOnMain(long sessionId, String command) {
        if (currentSessionId != sessionId) return;
        String msg = "Ứng dụng đang bị hệ thống tạm dừng nền. Anh chạm vào thông báo để mở trợ lý xử lý lệnh này.";
        postWakeTapNotification(this, command, "Chạm để trả lời: " + truncateCaption(command));
        speakNativeBubbleReplyOnMain(sessionId, msg);
    }

    private void speakNativeBubbleReplyOnMain(long sessionId, String replyText) {
        if (currentSessionId != sessionId) return;
        cancelBridgeAckTimerOnMain();
        nativeOwnedSpeechForSession = true;
        applyVisualStateOnMain(BubbleState.SPEAKING, truncateCaption(replyText));
        armProcessingWatchdogOnMain(sessionId, SPEAKING_WATCHDOG_MS);
        AudioCoordinator.getInstance(this).enqueueAssistantSpeech(replyText, true, () -> {
            if (mainHandler != null) {
                mainHandler.post(() -> {
                    nativeOwnedSpeechForSession = false;
                    AiForegroundService.setProcessingCommand(FloatingBubbleService.this, false);
                    if (currentSessionId == sessionId) {
                        scheduleAutoDismissOnMain(sessionId, POST_SPEECH_LINGER_MS);
                    }
                });
            }
        });
    }

    private boolean tryLaunchMainActivityForPendingCommand(long sessionId, String command, boolean isLocked) {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            intent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, false);
            intent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, true);
            intent.putExtra(MainActivity.EXTRA_PENDING_VOICE_COMMAND, command);
            intent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
            intent.putExtra(MainActivity.EXTRA_ASSISTANT_TRIGGER, currentTriggerSource);
            intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(intent);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Background activity launch restricted by Android: " + e.getMessage());
            return false;
        }
    }

    private String tryInstantLocalTimeDateAnswer(String transcript) {
        if (transcript == null) return null;
        String norm = Normalizer.normalize(transcript, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
        if (norm.contains("may gio") || norm.equals("bay gio la may gio") || norm.contains("gio hien tai")) {
            SimpleDateFormat sdf = new SimpleDateFormat("HH 'giờ' mm 'phút'", new Locale("vi", "VN"));
            return "Bây giờ là " + sdf.format(new Date()) + " anh nhé.";
        }
        if (norm.contains("hom nay ngay may") || norm.contains("hom nay thu may") || norm.equals("ngay hom nay")) {
            SimpleDateFormat sdf = new SimpleDateFormat("EEEE, 'ngày' dd 'tháng' MM 'năm' yyyy", new Locale("vi", "VN"));
            return "Hôm nay là " + sdf.format(new Date()) + " anh nhé.";
        }
        return null;
    }

    private String mapSpeechErrorToVietnamese(int errorCode) {
        switch (errorCode) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Chưa cấp quyền micro";
            case SpeechRecognizer.ERROR_AUDIO:
                return "Không thu được âm thanh micro";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Micro đang bận, thử gọi lại";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Lỗi mạng khi nhận giọng nói";
            case SpeechRecognizer.ERROR_SERVER:
                return "Dịch vụ giọng nói tạm lỗi";
            default:
                return "Không bật được micro (mã " + errorCode + ")";
        }
    }

    // -------------------------------------------------------------------------
    // Per-Session Timers & Safe Dismissal (Zero Stale Callback Leaks)
    // -------------------------------------------------------------------------

    private void armSilenceTimeoutOnMain(long sessionId, long delayMs) {
        cancelSilenceTimeoutOnMain();
        silenceTimeoutRunnable = () -> {
            if (currentSessionId != sessionId) return;
            if (currentState != BubbleState.LISTENING) return;
            Log.d(TAG, "Silence timeout (" + delayMs + "ms) reached for session " + sessionId);
            AudioCoordinator.getInstance(FloatingBubbleService.this).stopBackgroundCommandRecognition();
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(silenceTimeoutRunnable, delayMs);
    }

    private void armProcessingWatchdogOnMain(long sessionId, long delayMs) {
        cancelProcessingWatchdogOnMain();
        processingWatchdogRunnable = () -> {
            if (currentSessionId != sessionId) return;
            Log.w(TAG, "Watchdog expired for session " + sessionId + " in state " + currentState);
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(processingWatchdogRunnable, delayMs);
    }

    private void scheduleAutoDismissOnMain(long sessionId, long delayMs) {
        cancelAutoDismissOnMain();
        autoDismissRunnable = () -> {
            if (currentSessionId != sessionId) return;
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(autoDismissRunnable, delayMs);
    }

    private void cancelSilenceTimeoutOnMain() {
        if (silenceTimeoutRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(silenceTimeoutRunnable);
            silenceTimeoutRunnable = null;
        }
    }

    private void cancelProcessingWatchdogOnMain() {
        if (processingWatchdogRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(processingWatchdogRunnable);
            processingWatchdogRunnable = null;
        }
    }

    private void cancelBridgeAckTimerOnMain() {
        if (bridgeAckTimeoutRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(bridgeAckTimeoutRunnable);
            bridgeAckTimeoutRunnable = null;
        }
    }

    private void cancelAutoDismissOnMain() {
        if (autoDismissRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(autoDismissRunnable);
            autoDismissRunnable = null;
        }
    }

    private void cancelResumeWakeTimerOnMain() {
        if (resumeWakeRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(resumeWakeRunnable);
            resumeWakeRunnable = null;
        }
    }

    private void cancelAllSessionTimersOnMain() {
        cancelSilenceTimeoutOnMain();
        cancelProcessingWatchdogOnMain();
        cancelBridgeAckTimerOnMain();
        cancelAutoDismissOnMain();
    }

    private void finishAndHideSessionOnMain(long sessionId, boolean resumeWakeListener) {
        // Ignore stale dismissal targeting an older session (sessionId <= 0 forces immediate dismiss)
        if (sessionId > 0L && currentSessionId != sessionId) {
            return;
        }
        final long closingSessionId = currentSessionId;
        cancelAllSessionTimersOnMain();
        AudioCoordinator.getInstance(this).stopBackgroundCommandRecognition();

        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        speechDetectedInSession = false;
        sessionAcknowledgedByJs = false;
        nativeOwnedSpeechForSession = false;

        AiForegroundService.setProcessingCommand(this, false);
        ViLuongBridgePlugin.emitFloatingBubbleState(closingSessionId, "idle", "");

        if (rootLayout != null && overlayAttached) {
            if (hideAnimator != null) {
                hideAnimator.cancel();
            }
            final View target = rootLayout;
            hideAnimator = ValueAnimator.ofFloat(1f, 0f);
            hideAnimator.setDuration(220L);
            hideAnimator.setInterpolator(new AccelerateInterpolator());
            hideAnimator.addUpdateListener(anim -> {
                float v = (float) anim.getAnimatedValue();
                target.setAlpha(v);
                float scale = 0.28f + 0.72f * v;
                target.setScaleX(scale);
                target.setScaleY(scale);
            });
            hideAnimator.addListener(new AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(Animator animation) {
                    hideAnimator = null;
                    // Only remove if no newer wake session started during the 220ms fade-out
                    if (currentSessionId == 0L && rootLayout == target) {
                        removeOverlayImmediatelyOnMain();
                    }
                }
            });
            hideAnimator.start();
        } else {
            removeOverlayImmediatelyOnMain();
        }

        if (resumeWakeListener) {
            scheduleResumeWakeOnMain();
        }
    }

    private void scheduleResumeWakeOnMain() {
        cancelResumeWakeTimerOnMain();
        resumeWakeRunnable = () -> {
            if (currentSessionId == 0L) {
                AiForegroundService.setWakeListenerPaused(false);
            }
        };
        mainHandler.postDelayed(resumeWakeRunnable, WAKE_RESUME_COOLDOWN_MS);
    }

    private void applyVisualStateOnMain(BubbleState state, String caption) {
        currentState = state;
        currentCaption = caption != null ? caption : "";
        if (orbView != null) {
            orbView.setBubbleState(state);
        }
        if (captionView != null) {
            if (currentCaption.isEmpty()) {
                captionView.setVisibility(View.GONE);
            } else {
                captionView.setText(currentCaption);
                captionView.setVisibility(View.VISIBLE);
                int borderColor;
                if (state == BubbleState.ERROR) {
                    borderColor = Color.argb(210, 248, 113, 113);
                } else if (state == BubbleState.THINKING) {
                    borderColor = Color.argb(210, 167, 139, 250);
                } else if (state == BubbleState.SPEAKING) {
                    borderColor = Color.argb(210, 45, 212, 191);
                } else {
                    borderColor = Color.argb(210, 56, 189, 248);
                }
                GradientDrawable bg = new GradientDrawable(
                    GradientDrawable.Orientation.LEFT_RIGHT,
                    new int[]{Color.argb(228, 15, 23, 42), Color.argb(222, 30, 41, 59)}
                );
                bg.setCornerRadius(dp(18));
                bg.setStroke(dp(1), borderColor);
                captionView.setBackground(bg);
            }
        }
        if (overlayAttached && rootLayout != null && windowManager != null && layoutParams != null) {
            try {
                windowManager.updateViewLayout(rootLayout, layoutParams);
            } catch (Exception ignored) {
            }
        }
        ViLuongBridgePlugin.emitFloatingBubbleState(currentSessionId, state.name().toLowerCase(Locale.ROOT), currentCaption);
    }

    // -------------------------------------------------------------------------
    // Overlay View Construction (Compact Liquid Glass 3D Orb + Caption Pill)
    // -------------------------------------------------------------------------

    @SuppressLint("ClickableViewAccessibility")
    private void ensureOverlayAttachedOnMain() {
        if (windowManager == null) return;
        if (!canDrawOverlaySafely(this)) return;

        if (overlayAttached && rootLayout != null) {
            rootLayout.setAlpha(1f);
            rootLayout.setScaleX(1f);
            rootLayout.setScaleY(1f);
            if (orbView != null) orbView.startAnimationLoop();
            return;
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setClipChildren(false);
        root.setClipToPadding(false);
        root.setPadding(dp(4), dp(4), dp(4), dp(4));

        int orbContainerSize = dp(82);
        FrameLayout orbWrapper = new FrameLayout(this);
        orbWrapper.setClipChildren(false);
        orbWrapper.setClipToPadding(false);

        LiquidGlassBubbleView orb = new LiquidGlassBubbleView(this);
        FrameLayout.LayoutParams orbLp = new FrameLayout.LayoutParams(orbContainerSize, orbContainerSize);
        orbLp.gravity = Gravity.CENTER;
        orbWrapper.addView(orb, orbLp);

        int closeSize = dp(22);
        GradientDrawable closeBg = new GradientDrawable();
        closeBg.setShape(GradientDrawable.OVAL);
        closeBg.setColor(Color.argb(225, 15, 23, 42));
        closeBg.setStroke(dp(1), Color.argb(200, 226, 232, 240));

        TextView closeBtn = new TextView(this);
        closeBtn.setText("×");
        closeBtn.setTextColor(Color.WHITE);
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        closeBtn.setTypeface(Typeface.DEFAULT_BOLD);
        closeBtn.setGravity(Gravity.CENTER);
        closeBtn.setBackground(closeBg);
        closeBtn.setElevation(dp(8));
        closeBtn.setOnClickListener(v -> finishAndHideSessionOnMain(0L, true));

        FrameLayout.LayoutParams closeLp = new FrameLayout.LayoutParams(closeSize, closeSize);
        closeLp.gravity = Gravity.TOP | Gravity.END;
        closeLp.topMargin = dp(2);
        closeLp.rightMargin = dp(2);
        orbWrapper.addView(closeBtn, closeLp);

        root.addView(orbWrapper, new LinearLayout.LayoutParams(orbContainerSize, orbContainerSize));

        TextView caption = new TextView(this);
        caption.setTextColor(Color.parseColor("#F8FAFC"));
        caption.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        caption.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        caption.setMaxLines(2);
        caption.setEllipsize(TextUtils.TruncateAt.END);
        caption.setMaxWidth(dp(200));
        caption.setPadding(dp(12), dp(8), dp(12), dp(8));
        caption.setElevation(dp(6));
        caption.setOnClickListener(v -> {
            // Tapping the caption pill opens the main assistant UI smoothly
            try {
                Intent open = new Intent(this, MainActivity.class);
                open.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, false);
                open.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, isSessionActive());
                open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(open);
            } catch (Exception ignored) {
            }
        });

        LinearLayout.LayoutParams capLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        capLp.leftMargin = dp(6);
        root.addView(caption, capLp);

        int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;

        @SuppressWarnings("deprecation")
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
            | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            flags,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int defaultX = dp(14);
        int defaultY = Math.max(dp(90), dm.heightPixels / 5);
        params.x = clampX(prefs.getInt(KEY_POS_X, defaultX), dm.widthPixels, orbContainerSize);
        params.y = clampY(prefs.getInt(KEY_POS_Y, defaultY), dm.heightPixels, orbContainerSize);

        orb.setOnTouchListener(new View.OnTouchListener() {
            private int initX;
            private int initY;
            private float downRawX;
            private float downRawY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        initX = params.x;
                        initY = params.y;
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        dragged = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(event.getRawX() - downRawX);
                        int dy = Math.round(event.getRawY() - downRawY);
                        if (Math.hypot(dx, dy) > 10) {
                            dragged = true;
                        }
                        if (dragged && overlayAttached && rootLayout != null && windowManager != null) {
                            DisplayMetrics curDm = getResources().getDisplayMetrics();
                            params.x = clampX(initX + dx, curDm.widthPixels, orbContainerSize);
                            params.y = clampY(initY + dy, curDm.heightPixels, orbContainerSize);
                            try {
                                windowManager.updateViewLayout(rootLayout, params);
                            } catch (Exception ignored) {
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (dragged) {
                            prefs.edit()
                                .putInt(KEY_POS_X, params.x)
                                .putInt(KEY_POS_Y, params.y)
                                .apply();
                        } else {
                            // Single tap starts a fresh active listening session
                            long nextSid = sessionCounter.incrementAndGet();
                            beginWakeSessionOnMain(nextSid, "", isDeviceLocked(), "bubble_tap", true);
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });

        try {
            root.setAlpha(0f);
            root.setScaleX(0.35f);
            root.setScaleY(0.35f);
            windowManager.addView(root, params);
            rootLayout = root;
            orbView = orb;
            captionView = caption;
            layoutParams = params;
            overlayAttached = true;
            orb.startAnimationLoop();
            root.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(260L)
                .setInterpolator(new OvershootInterpolator(1.15f))
                .start();
        } catch (Exception e) {
            Log.e(TAG, "Failed to add floating bubble overlay", e);
            orb.stopAnimationLoop();
            rootLayout = null;
            orbView = null;
            captionView = null;
            layoutParams = null;
            overlayAttached = false;
        }
    }

    private void removeOverlayImmediatelyOnMain() {
        if (orbView != null) {
            orbView.stopAnimationLoop();
        }
        if (rootLayout != null && windowManager != null) {
            try {
                rootLayout.animate().cancel();
                if (rootLayout.isAttachedToWindow()) {
                    windowManager.removeViewImmediate(rootLayout);
                }
            } catch (Exception ignored) {
            }
        }
        rootLayout = null;
        orbView = null;
        captionView = null;
        layoutParams = null;
        overlayAttached = false;
    }

    private int clampX(int x, int screenW, int viewSize) {
        return Math.max(dp(4), Math.min(Math.max(dp(4), screenW - viewSize - dp(4)), x));
    }

    private int clampY(int y, int screenH, int viewSize) {
        return Math.max(dp(36), Math.min(Math.max(dp(36), screenH - viewSize - dp(48)), y));
    }

    private boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    public static void postWakeTapNotification(Context context, String remainder, String bodyText) {
        if (context == null) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    WAKE_ALERT_CHANNEL_ID,
                    "Kích hoạt Trợ lý Vĩ Lương",
                    NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("Hiển thị lối tắt chạm mở nhanh khi Android giới hạn bong bóng nổi hoặc mở từ nền.");
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }

            Intent wakeIntent = new Intent(context, MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, remainder == null || remainder.isEmpty());
            if (remainder != null && !remainder.isEmpty()) {
                wakeIntent.putExtra(MainActivity.EXTRA_PENDING_VOICE_COMMAND, remainder);
                wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, true);
            }
            wakeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);

            PendingIntent pi = PendingIntent.getActivity(
                context,
                4019,
                wakeIntent,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                    : PendingIntent.FLAG_UPDATE_CURRENT
            );

            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, WAKE_ALERT_CHANNEL_ID)
                : new Notification.Builder(context);

            Notification n = b
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Trợ lý Vĩ Lương đang sẵn sàng")
                .setContentText(bodyText != null ? bodyText : "Chạm để mở trợ lý giọng nói")
                .setAutoCancel(true)
                .setTimeoutAfter(9000L)
                .setContentIntent(pi)
                .build();

            nm.notify(WAKE_ALERT_NOTIFICATION_ID, n);
        } catch (Exception ignored) {
        }
    }

    // -------------------------------------------------------------------------
    // Custom Liquid Glass 3D Sphere View (Blue · Cyan/Teal · Violet)
    // -------------------------------------------------------------------------

    private static final class LiquidGlassBubbleView extends View {
        private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint corePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint auroraPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint specularPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint rimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint spinnerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint barPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Matrix shaderMatrix = new Matrix();
        private final RectF arcRect = new RectF();
        private final RectF specRect = new RectF();

        private ValueAnimator loopAnimator;
        private float phase = 0f;
        private float targetLevel = 0f;
        private float smoothLevel = 0f;
        private BubbleState state = BubbleState.IDLE;

        LiquidGlassBubbleView(Context context) {
            super(context);
            rimPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setStyle(Paint.Style.STROKE);
            spinnerPaint.setStyle(Paint.Style.STROKE);
            spinnerPaint.setStrokeCap(Paint.Cap.ROUND);
            barPaint.setStyle(Paint.Style.FILL);
            barPaint.setColor(Color.argb(242, 255, 255, 255));
        }

        void setBubbleState(BubbleState next) {
            this.state = next != null ? next : BubbleState.IDLE;
            if (this.state != BubbleState.LISTENING) {
                this.targetLevel = 0f;
            }
            invalidate();
        }

        void setAudioLevel(float level01) {
            this.targetLevel = Math.max(0f, Math.min(1f, level01));
        }

        void startAnimationLoop() {
            if (loopAnimator != null && loopAnimator.isRunning()) return;
            loopAnimator = ValueAnimator.ofFloat(0f, (float) (Math.PI * 2.0));
            loopAnimator.setDuration(2600L);
            loopAnimator.setRepeatCount(ValueAnimator.INFINITE);
            loopAnimator.setInterpolator(new LinearInterpolator());
            loopAnimator.addUpdateListener(anim -> {
                phase = (float) anim.getAnimatedValue();
                smoothLevel += (targetLevel - smoothLevel) * 0.28f;
                invalidate();
            });
            loopAnimator.start();
        }

        void stopAnimationLoop() {
            if (loopAnimator != null) {
                loopAnimator.cancel();
                loopAnimator = null;
            }
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            if (w <= 0 || h <= 0) return;

            float cx = w * 0.5f;
            float floatOffset = (float) Math.sin(phase) * (state == BubbleState.IDLE ? 2.2f : 1.1f);
            float cy = h * 0.5f + floatOffset;
            float baseRadius = Math.min(w, h) * 0.365f;
            float pulse = 0f;
            if (state == BubbleState.LISTENING) {
                pulse = (0.04f + smoothLevel * 0.08f) * baseRadius * (0.7f + 0.3f * (float) Math.sin(phase * 3f));
            } else if (state == BubbleState.SPEAKING) {
                pulse = 0.055f * baseRadius * (float) Math.sin(phase * 4f);
            } else if (state == BubbleState.THINKING) {
                pulse = 0.03f * baseRadius * (float) Math.sin(phase * 2.5f);
            }
            float r = baseRadius + pulse;

            // 1. Expanding outer glass ripple rings (active on LISTENING & SPEAKING)
            if (state == BubbleState.LISTENING || state == BubbleState.SPEAKING) {
                int ringColor = state == BubbleState.SPEAKING
                    ? Color.rgb(45, 212, 191)
                    : Color.rgb(56, 189, 248);
                for (int i = 0; i < 2; i++) {
                    float t = ((phase / (float) (Math.PI * 2.0)) + i * 0.5f) % 1f;
                    float ringRadius = r + t * (baseRadius * (0.34f + smoothLevel * 0.14f));
                    int alpha = Math.round((1f - t) * (state == BubbleState.LISTENING ? 165 : 135));
                    ringPaint.setColor(Color.argb(Math.max(0, alpha), Color.red(ringColor), Color.green(ringColor), Color.blue(ringColor)));
                    ringPaint.setStrokeWidth(Math.max(2f, baseRadius * 0.08f * (1f - t * 0.5f)));
                    canvas.drawCircle(cx, cy, ringRadius, ringPaint);
                }
            }

            // 2. Soft ambient translucent halo
            int haloColor = state == BubbleState.ERROR
                ? Color.argb(95, 248, 113, 113)
                : state == BubbleState.SPEAKING
                    ? Color.argb(105, 45, 212, 191)
                    : state == BubbleState.THINKING
                        ? Color.argb(110, 139, 92, 246)
                        : Color.argb(100, 56, 189, 248);
            glowPaint.setColor(haloColor);
            canvas.drawCircle(cx, cy, r * 1.14f, glowPaint);

            // 3. Base Liquid Glass 3D sphere gradient (Blue -> Teal -> Violet)
            int[] baseColors = state == BubbleState.ERROR
                ? new int[]{Color.parseColor("#FB7185"), Color.parseColor("#E11D48"), Color.parseColor("#7C3AED")}
                : new int[]{Color.parseColor("#38BDF8"), Color.parseColor("#2563EB"), Color.parseColor("#7C3AED")};
            LinearGradient baseGrad = new LinearGradient(
                cx - r, cy - r, cx + r, cy + r,
                baseColors,
                new float[]{0f, 0.52f, 1f},
                Shader.TileMode.CLAMP
            );
            corePaint.setShader(baseGrad);
            corePaint.setAlpha(238);
            canvas.drawCircle(cx, cy, r, corePaint);

            // 4. Rotating translucent aurora sheen inside the sphere
            SweepGradient aurora = new SweepGradient(
                cx, cy,
                new int[]{
                    Color.argb(0, 45, 212, 191),
                    Color.argb(145, 45, 212, 191),
                    Color.argb(135, 167, 139, 250),
                    Color.argb(120, 56, 189, 248),
                    Color.argb(0, 45, 212, 191)
                },
                null
            );
            float rotDeg = (float) Math.toDegrees(phase * (state == BubbleState.THINKING ? 2f : 1f));
            shaderMatrix.reset();
            shaderMatrix.postRotate(rotDeg, cx, cy);
            aurora.setLocalMatrix(shaderMatrix);
            auroraPaint.setShader(aurora);
            canvas.drawCircle(cx, cy, r * 0.92f, auroraPaint);

            // 5. Curved top-left specular glass reflection highlight for 3D depth
            specRect.set(cx - r * 0.68f, cy - r * 0.76f, cx + r * 0.52f, cy - r * 0.04f);
            LinearGradient specGrad = new LinearGradient(
                cx, cy - r * 0.8f, cx, cy,
                Color.argb(175, 255, 255, 255),
                Color.argb(12, 255, 255, 255),
                Shader.TileMode.CLAMP
            );
            specularPaint.setShader(specGrad);
            canvas.drawOval(specRect, specularPaint);

            // 6. Frosted glass outer rim
            LinearGradient rimGrad = new LinearGradient(
                cx - r, cy - r, cx + r, cy + r,
                Color.argb(235, 255, 255, 255),
                Color.argb(115, 125, 211, 252),
                Shader.TileMode.CLAMP
            );
            rimPaint.setShader(rimGrad);
            rimPaint.setStrokeWidth(Math.max(2.5f, r * 0.075f));
            canvas.drawCircle(cx, cy, r - rimPaint.getStrokeWidth() * 0.5f, rimPaint);

            // 7. Orbiting luminous thinking arc
            if (state == BubbleState.THINKING) {
                arcRect.set(cx - r * 1.09f, cy - r * 1.09f, cx + r * 1.09f, cy + r * 1.09f);
                spinnerPaint.setStrokeWidth(Math.max(3f, r * 0.1f));
                spinnerPaint.setColor(Color.argb(235, 165, 243, 252));
                canvas.drawArc(arcRect, rotDeg * 1.4f, 110f, false, spinnerPaint);
                spinnerPaint.setColor(Color.argb(210, 196, 181, 253));
                canvas.drawArc(arcRect, rotDeg * 1.4f + 180f, 80f, false, spinnerPaint);
            }

            // 8. Center animated audio bars (driven by real mic RMS during LISTENING)
            int barCount = 5;
            float barWidth = r * 0.125f;
            float barGap = r * 0.095f;
            float totalW = barCount * barWidth + (barCount - 1) * barGap;
            float startX = cx - totalW * 0.5f;
            for (int i = 0; i < barCount; i++) {
                float weight = (i == 2) ? 1.0f : (i == 1 || i == 3) ? 0.78f : 0.52f;
                float wave = 0.5f + 0.5f * (float) Math.sin(phase * (state == BubbleState.SPEAKING ? 5f : 4f) + i * 0.9f);
                float barH;
                if (state == BubbleState.LISTENING) {
                    barH = r * (0.22f + (0.28f * wave + 0.52f * smoothLevel) * weight);
                } else if (state == BubbleState.SPEAKING) {
                    barH = r * (0.22f + 0.58f * wave * weight);
                } else if (state == BubbleState.THINKING) {
                    float dotWave = 0.5f + 0.5f * (float) Math.sin(phase * 3.5f - i * 0.75f);
                    barH = r * (0.16f + 0.26f * dotWave);
                } else if (state == BubbleState.ERROR) {
                    barH = (i == 2) ? r * 0.56f : r * 0.14f;
                } else {
                    barH = r * (0.18f + 0.16f * wave * weight);
                }
                float left = startX + i * (barWidth + barGap);
                float top = cy - barH * 0.5f;
                canvas.drawRoundRect(left, top, left + barWidth, top + barH, barWidth * 0.5f, barWidth * 0.5f, barPaint);
            }
        }
    }
}
