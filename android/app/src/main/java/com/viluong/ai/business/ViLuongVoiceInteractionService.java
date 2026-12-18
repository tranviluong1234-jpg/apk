package com.viluong.ai.business;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.service.voice.VoiceInteractionService;
import android.util.Log;

/**
 * Android Default Digital Assistant Service for VĨ LƯƠNG Ai BUSINESS.
 *
 * Runs in the main application process so it cleanly shares AudioCoordinator,
 * AiForegroundService, and NotificationReaderService without duplicating
 * SpeechRecognizer, TextToSpeech, or AudioRecord instances.
 */
public class ViLuongVoiceInteractionService extends VoiceInteractionService {
    private static final String TAG = "ViLuongVoiceInteract";

    @Override
    public void onReady() {
        super.onReady();
        Log.i(TAG, "VoiceInteractionService ready as Android Digital Assistant");

        // Keep existing NotificationListenerService bound cleanly without touching mic or TTS queues.
        try {
            NotificationReaderService.ensureRebindIfPermitted(this);
        } catch (Exception ignored) {
        }

        // Reuse the existing single AiForegroundService when RECORD_AUDIO is granted;
        // NEVER start a duplicate SpeechRecognizer or AudioRecord loop here.
        try {
            boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            if (hasMic && AiForegroundService.lockScreenAssistantEnabled) {
                Intent svc = new Intent(this, AiForegroundService.class);
                svc.setAction(AiForegroundService.ACTION_KEEP_NOTIF_ALIVE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onLaunchVoiceAssistFromKeyguard() {
        super.onLaunchVoiceAssistFromKeyguard();
        launchAssistantUi(this, "keyguard_assist", "");
    }

    @SuppressLint("InvalidWakeLockTag")
    @SuppressWarnings("deprecation")
    public static void launchAssistantUi(Context context, String triggerSource, String remainder) {
        if (context == null) return;
        KeyguardManager km = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();

        if (locked && !AiForegroundService.lockScreenAssistantEnabled) {
            return;
        }

        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isInteractive()) {
                PowerManager.WakeLock screenWake = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "ViLuongAI::AssistKeyguardWake"
                );
                screenWake.acquire(4500L);
            }
        } catch (Exception ignored) {
        }

        AiForegroundService.loadConfig(context);
        AiForegroundService.setWakeListenerPaused(true);
        boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(context);
        String cleanRem = remainder != null ? remainder.trim() : "";
        String cleanTrig = (triggerSource != null && !triggerSource.isEmpty()) ? triggerSource : "system_assist";
        long sessionId = hasOverlay
            ? FloatingBubbleService.startWakeSession(context, cleanRem, locked, cleanTrig)
            : 0L;

        if (!hasOverlay) {
            if (locked) {
                FloatingBubbleService.postWakeTapNotification(
                    context,
                    cleanRem,
                    "Cấp quyền bong bóng nổi để dùng Trợ lý Vĩ Lương trên màn hình khóa"
                );
                AiForegroundService.setWakeListenerPaused(false);
                return;
            }
            Intent wakeIntent = new Intent(context, MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, false);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, true);
            wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, false);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
            wakeIntent.putExtra(MainActivity.EXTRA_ASSISTANT_TRIGGER, cleanTrig);
            if (!cleanRem.isEmpty()) {
                wakeIntent.putExtra(MainActivity.EXTRA_WAKE_REMAINDER, cleanRem);
            }
            wakeIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );

            try {
                context.startActivity(wakeIntent);
            } catch (Exception ignored) {
                AiForegroundService.setWakeListenerPaused(false);
            }
            ViLuongBridgePlugin.emitLockScreenWakeEvent(
                false,
                true,
                cleanRem,
                cleanTrig
            );
        }
    }
}
