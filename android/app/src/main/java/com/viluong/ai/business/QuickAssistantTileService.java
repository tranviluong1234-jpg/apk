package com.viluong.ai.business;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * Android System Quick Settings Tile ("OK Trợ lý AI").
 * Lives strictly in Android's pull-down Quick Settings panel — never rendered inside the app screen.
 */
@TargetApi(Build.VERSION_CODES.N)
public class QuickAssistantTileService extends TileService {

    private void syncTileState() {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean enabled = AiForegroundService.lockScreenAssistantEnabled;
        tile.setLabel(getString(R.string.quick_tile_label));
        tile.setIcon(Icon.createWithResource(this, android.R.drawable.ic_btn_speak_now));
        tile.setState(enabled ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.setSubtitle(enabled ? "Sẵn sàng" : "Đang tắt");
        }
        tile.updateTile();
    }

    @Override
    public void onTileAdded() {
        super.onTileAdded();
        syncTileState();
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        syncTileState();
    }

    @Override
    public void onClick() {
        super.onClick();
        AiForegroundService.loadConfig(this);
        AiForegroundService.saveConfig(
            this,
            true,
            AiForegroundService.sensitivityBoostPercent,
            AiForegroundService.minNoiseDb,
            AiForegroundService.bubbleSilenceTimeoutMs
        );
        syncTileState();

        boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(this);
        long sessionId = FloatingBubbleService.startWakeSession(this, "", isLocked(), "quick_tile");

        Intent wakeIntent = new Intent(this, MainActivity.class);
        wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
        wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, !hasOverlay);
        wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, hasOverlay);
        wakeIntent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
        wakeIntent.putExtra(MainActivity.EXTRA_ASSISTANT_TRIGGER, "quick_tile");
        wakeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                3021,
                wakeIntent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
            );
            startActivityAndCollapse(pendingIntent);
        } else {
            startActivityAndCollapse(wakeIntent);
        }
    }
}
