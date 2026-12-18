package com.viluong.ai.business;

import android.app.KeyguardManager;
import android.app.SearchManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.service.voice.VoiceInteractionSession;

/**
 * Routes system Digital Assistant session launches directly into MainActivity's
 * existing Liquid 3D Assistant UI (including Privacy Lock-Screen mode without bypassing PIN/biometrics).
 */
public class ViLuongVoiceInteractionSession extends VoiceInteractionSession {

    public ViLuongVoiceInteractionSession(Context context) {
        super(context);
    }

    @Override
    public void onShow(Bundle args, int showFlags) {
        super.onShow(args, showFlags);

        Context ctx = getContext();
        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();

        if (locked && !AiForegroundService.lockScreenAssistantEnabled) {
            finish();
            return;
        }

        String prefilledQuery = "";
        if (args != null) {
            String q = args.getString(SearchManager.QUERY);
            if (q == null || q.trim().isEmpty()) {
                q = args.getString(Intent.EXTRA_TEXT);
            }
            if (q == null || q.trim().isEmpty()) {
                q = args.getString("query");
            }
            if (q != null) {
                prefilledQuery = q.trim();
            }
        }

        AiForegroundService.loadConfig(ctx);
        AiForegroundService.setWakeListenerPaused(true);
        boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(ctx);
        long sessionId = hasOverlay
            ? FloatingBubbleService.startWakeSession(ctx, prefilledQuery, locked, "system_assist")
            : 0L;

        // Overlay 3D bubble handles both unlocked-over-app and lock-screen sessions cleanly without pushing MainActivity over keyguard.
        if (!hasOverlay) {
            if (locked) {
                FloatingBubbleService.postWakeTapNotification(
                    ctx,
                    prefilledQuery,
                    "Cấp quyền bong bóng nổi để dùng Trợ lý Vĩ Lương trên màn hình khóa"
                );
                AiForegroundService.setWakeListenerPaused(false);
            } else {
                Intent wakeIntent = new Intent(ctx, MainActivity.class);
                wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, false);
                wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, true);
                wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, false);
                wakeIntent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
                wakeIntent.putExtra(MainActivity.EXTRA_ASSISTANT_TRIGGER, "system_assist");
                if (!prefilledQuery.isEmpty()) {
                    wakeIntent.putExtra(MainActivity.EXTRA_WAKE_REMAINDER, prefilledQuery);
                }
                wakeIntent.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                );

                boolean launched = false;
                try {
                    startAssistantActivity(wakeIntent);
                    launched = true;
                } catch (Throwable ignored) {
                    launched = false;
                }

                if (!launched) {
                    try {
                        ctx.startActivity(wakeIntent);
                    } catch (Exception ignored) {
                        AiForegroundService.setWakeListenerPaused(false);
                    }
                }

                ViLuongBridgePlugin.emitLockScreenWakeEvent(
                    false,
                    true,
                    prefilledQuery,
                    "system_assist"
                );
            }
        }

        // Close the empty VoiceInteractionSession scrim so the bubble or MainActivity receives all touches.
        finish();
    }

    @Override
    public void onHandleAssist(AssistState state) {
        // Privacy-first: do NOT read or store third-party app screen contents or private messages.
    }
}
