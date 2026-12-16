package com.viluong.ai.business;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class BootCompletedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || "android.intent.action.QUICKBOOT_POWERON".equals(action)) {
            try {
                AiForegroundService.loadConfig(context);
                if (!AiForegroundService.shouldRunForegroundServiceOnBoot(context)) {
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
