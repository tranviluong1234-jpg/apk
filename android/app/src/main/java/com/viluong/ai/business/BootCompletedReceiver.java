package com.viluong.ai.business;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

public class BootCompletedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || "android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            try {
                AiForegroundService.loadConfig(context);
                if (!AiForegroundService.wakeWordMasterEnabled) {
                    // Respect user's OFF toggle on reboot; NotificationReaderService stays bound independently by OS.
                    return;
                }
                if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    return;
                }
                Intent serviceIntent = new Intent(context, AiForegroundService.class);
                serviceIntent.putExtra(AiForegroundService.EXTRA_FROM_BOOT, true);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(serviceIntent);
                } else {
                    context.startService(serviceIntent);
                }
            } catch (Exception ignored) {
                // Safe no-op if OEM blocks background start on boot
            }
        }
    }
}
