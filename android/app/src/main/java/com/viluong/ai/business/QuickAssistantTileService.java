package com.viluong.ai.business;

import android.Manifest;
import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * Android System Quick Settings Tile ("OK Trợ lý AI").
 * Real bidirectional ON/OFF switch tied directly to AiForegroundService.wakeWordMasterEnabled
 * without affecting NotificationReaderService or MediaPlaybackManager.
 */
@TargetApi(Build.VERSION_CODES.N)
public class QuickAssistantTileService extends TileService {

    public static void requestTileSync(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        try {
            TileService.requestListeningState(
                context.getApplicationContext(),
                new ComponentName(context.getApplicationContext(), QuickAssistantTileService.class)
            );
        } catch (Exception ignored) {
        }
    }

    private void syncTileState() {
        Tile tile = getQsTile();
        if (tile == null) return;
        AiForegroundService.loadConfig(this);
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean masterEnabled = AiForegroundService.wakeWordMasterEnabled;
        AdaptiveVoiceDiagnosticProbe.RuntimeWakeStatus runtimeStatus =
            AdaptiveVoiceDiagnosticProbe.resolveRuntimeStatus(this);

        boolean showActive = masterEnabled && hasMic && (
            runtimeStatus == AdaptiveVoiceDiagnosticProbe.RuntimeWakeStatus.WAITING_WAKE_WORD
                || runtimeStatus == AdaptiveVoiceDiagnosticProbe.RuntimeWakeStatus.RUNNING
                || runtimeStatus == AdaptiveVoiceDiagnosticProbe.RuntimeWakeStatus.PROCESSING_COMMAND
                || runtimeStatus == AdaptiveVoiceDiagnosticProbe.RuntimeWakeStatus.SPEAKING_TTS
                || AiForegroundService.isServiceRunning()
        );

        tile.setLabel(getString(R.string.quick_tile_label));
        tile.setIcon(Icon.createWithResource(this, android.R.drawable.ic_btn_speak_now));
        tile.setState(showActive ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (!masterEnabled) {
                tile.setSubtitle("Đang tắt");
            } else if (!hasMic) {
                tile.setSubtitle("Mất quyền Micro");
            } else {
                tile.setSubtitle(runtimeStatus.labelVi);
            }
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
        boolean currentlyEnabled = AiForegroundService.wakeWordMasterEnabled;

        // 1. Bidirectional toggle OFF -> genuinely shuts down wake KWS/AudioRecord/bubble, keeps NotificationListener intact
        if (currentlyEnabled) {
            AiForegroundService.setMasterWakeEnabled(this, false, "quick_tile");
            syncTileState();
            return;
        }

        // 2. Turning ON -> verify microphone permission honestly BEFORE turning active
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (!hasMic) {
            AiForegroundService.setMasterWakeEnabled(this, false, "quick_tile_no_mic");
            syncTileState();
            launchActivityFromTile(true);
            return;
        }

        boolean started = AiForegroundService.setMasterWakeEnabled(this, true, "quick_tile");
        // On Android 14+, starting a MICROPHONE FGS while app is not in foreground can require a foreground Activity hop.
        boolean needsForegroundFgsPromotion = !started
            || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                && !AiForegroundService.isMicForegroundTypeActive()
                && !ViLuongBridgePlugin.isAppInForeground());

        if (needsForegroundFgsPromotion && !isLocked()) {
            launchActivityFromTile(false);
        }
        syncTileState();
    }

    private void launchActivityFromTile(boolean requestMicPerm) {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.putExtra(
                MainActivity.EXTRA_ASSISTANT_TRIGGER,
                requestMicPerm ? "quick_tile_need_mic" : "quick_tile_enable"
            );
            intent.putExtra(MainActivity.EXTRA_REQUEST_MIC_PERMISSION, requestMicPerm);
            if (requestMicPerm) {
                intent.putExtra(MainActivity.EXTRA_OPEN_TAB, "settings");
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                PendingIntent pi = PendingIntent.getActivity(
                    this,
                    3021,
                    intent,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                );
                startActivityAndCollapse(pi);
            } else {
                startActivityAndCollapse(intent);
            }
        } catch (Exception ignored) {
        }
    }
}
