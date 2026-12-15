package com.viluong.ai.business;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

/**
 * Helper for posting real Android OS system notifications with NotificationChannels
 * and PendingIntents navigating directly to the relevant tab inside MainActivity.
 */
public final class NotificationHelper {
    private static final String TAG = "ViLuongNotifHelper";

    public static final String CHANNEL_ALERTS_URGENT = "viluong_alerts_urgent_v1";
    public static final String CHANNEL_BUSINESS_ORDERS = "viluong_business_orders_v1";
    public static final String CHANNEL_REMINDERS_GENERAL = "viluong_reminders_general_v1";

    private NotificationHelper() {}

    public static void ensureChannels(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null) return;

            NotificationChannel urgent = new NotificationChannel(
                CHANNEL_ALERTS_URGENT,
                "Cảnh báo quan trọng & Thời tiết",
                NotificationManager.IMPORTANCE_HIGH
            );
            urgent.setDescription("Thông báo cảnh báo mưa bão, chuyển khoản mới và lỗi quan trọng.");
            urgent.enableVibration(true);
            urgent.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(urgent);

            NotificationChannel orders = new NotificationChannel(
                CHANNEL_BUSINESS_ORDERS,
                "Đơn hàng & Thanh toán",
                NotificationManager.IMPORTANCE_HIGH
            );
            orders.setDescription("Nhắc xác nhận thanh toán, giao dịch ngân hàng và đơn hàng mới.");
            orders.enableVibration(true);
            orders.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(orders);

            NotificationChannel general = new NotificationChannel(
                CHANNEL_REMINDERS_GENERAL,
                "Nhắc việc & Báo giờ",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            general.setDescription("Thông báo nhắc giờ, lịch bảo hành và trạng thái trợ lý.");
            general.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(general);
        } catch (Exception e) {
            Log.w(TAG, "ensureChannels error: " + e.getMessage());
        }
    }

    public static boolean showNotification(
        Context context,
        String title,
        String body,
        String category,
        String targetTab,
        String stableKey
    ) {
        if (context == null) return false;
        String safeTitle = title != null ? title.trim() : "";
        String safeBody = body != null ? body.trim() : "";
        if (safeTitle.isEmpty() && safeBody.isEmpty()) return false;
        if (safeTitle.isEmpty()) safeTitle = "Vĩ Lương Business";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }

        ensureChannels(context);
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null) return false;

            String cat = category != null ? category.trim().toLowerCase() : "general";
            String channelId;
            int smallIcon;
            if ("weather".equals(cat) || "alert".equals(cat) || "urgent".equals(cat)) {
                channelId = CHANNEL_ALERTS_URGENT;
                smallIcon = android.R.drawable.stat_sys_warning;
            } else if ("orders".equals(cat) || "transfer".equals(cat) || "payment".equals(cat)) {
                channelId = CHANNEL_BUSINESS_ORDERS;
                smallIcon = android.R.drawable.stat_notify_chat;
            } else {
                channelId = CHANNEL_REMINDERS_GENERAL;
                smallIcon = android.R.drawable.ic_popup_reminder;
            }

            String safeTab = (targetTab != null && !targetTab.trim().isEmpty())
                ? targetTab.trim()
                : "overview";

            int notifId = (stableKey != null && !stableKey.trim().isEmpty())
                ? Math.abs(stableKey.hashCode()) + 3000
                : (int) (System.currentTimeMillis() % 100000L) + 3000;

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.putExtra(MainActivity.EXTRA_OPEN_TAB, safeTab);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

            PendingIntent contentPi = PendingIntent.getActivity(
                context,
                notifId,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, channelId)
                : new Notification.Builder(context);

            builder
                .setSmallIcon(smallIcon)
                .setContentTitle(safeTitle)
                .setContentText(safeBody)
                .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                .setContentIntent(contentPi)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC);

            nm.notify(notifId, builder.build());
            return true;
        } catch (Exception e) {
            Log.w(TAG, "showNotification failed: " + e.getMessage());
            return false;
        }
    }
}
