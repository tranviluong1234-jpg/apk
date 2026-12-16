package com.viluong.ai.business;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.Person;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.provider.ContactsContract;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public class NotificationReaderService extends NotificationListenerService {
    private static final String TAG = "NotificationReader";
    public static final String PREFS_NAME = "vl_bridge_prefs";
    public static final String KEY_MONITORED_PACKAGES = "monitored_packages";
    public static final String KEY_DISABLED_PACKAGES = "disabled_packages";
    public static final String KEY_LAST_NOTIFICATION_SPOKEN = "last_notification_spoken";
    public static final String KEY_RECENT_NOTIF_JSON = "recent_notifications_json";
    public static final String KEY_TTS_ENABLED = "notif_tts_enabled";
    public static final String KEY_TTS_VOLUME = "notif_tts_volume";
    public static final String KEY_TTS_PERSONA = "notif_tts_persona";
    public static final String KEY_TTS_SPEECH_RATE = "tts_speech_rate";
    public static final String KEY_TTS_SHARE_RATE_NOTIF = "tts_share_rate_notif";
    public static final String KEY_READ_DURING_DND = "read_during_dnd";
    public static final String KEY_READ_MODE = "notif_read_mode";

    private static final long DEDUPE_WINDOW_MS = 3000L;
    private static final int MAX_STORED_RECENT = 20;

    private static final Set<String> DEFAULT_IMPORTANT_PACKAGES = new HashSet<>(Arrays.asList(
        "com.zing.zalo",
        "com.facebook.orca",
        "com.facebook.mlite",
        "com.facebook.katana",
        "com.VCB",
        "com.mbmobile",
        "vn.com.techcombank.bb.app",
        "com.mservice.momotransfer",
        "com.vnpay.bidv",
        "com.tpb.mb.gprsandroid",
        "com.vietinbank.ipay",
        "mobile.acb.com.vn",
        "com.android.mms"
    ));

    private static volatile NotificationReaderService activeInstance;
    private static volatile boolean listenerConnected = false;

    // Deduplication cache: key = notifId + "|" + text -> timestamp. Expired after 3 seconds.
    private final ConcurrentHashMap<String, Long> recentMessageCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> activeIncomingCalls = new ConcurrentHashMap<>();
    private final Set<String> activeCallNotifKeys = ConcurrentHashMap.newKeySet();
    private Handler mainHandler;

    public static boolean isListenerConnected() {
        return listenerConnected && activeInstance != null;
    }

    public static void ensureRebindIfPermitted(Context context) {
        if (context == null) return;
        try {
            String flat = android.provider.Settings.Secure.getString(
                context.getContentResolver(),
                "enabled_notification_listeners"
            );
            ComponentName cn = new ComponentName(context, NotificationReaderService.class);
            if (flat != null && flat.contains(cn.flattenToString()) && !isListenerConnected()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    requestRebind(cn);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static void ensureForegroundServiceAlive(Context context) {
        if (context == null) return;
        if (AiForegroundService.isServiceRunning()) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !ViLuongBridgePlugin.isAppInForeground()) {
            // NotificationListenerService is already system-bound; forcing startForegroundService from background on Android 12+ throws ForegroundServiceStartNotAllowedException.
            return;
        }
        try {
            Intent svc = new Intent(context, AiForegroundService.class);
            svc.setAction(AiForegroundService.ACTION_KEEP_NOTIF_ALIVE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc);
            } else {
                context.startService(svc);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        mainHandler = new Handler(Looper.getMainLooper());
        AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
        coordinator.refreshTtsConfigFromPrefs();
        coordinator.scheduleDrainSpeechQueue();
        ensureForegroundServiceAlive(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeInstance = this;
        AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
        coordinator.refreshTtsConfigFromPrefs();
        coordinator.scheduleDrainSpeechQueue();
        ensureForegroundServiceAlive(this);
        return START_STICKY;
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        activeInstance = this;
        listenerConnected = true;
        Log.i(TAG, "NotificationListenerService connected");
        NativeDiagnostics.record(
            this,
            "notification_reader",
            "NotificationReaderService.onListenerConnected",
            "listener_connected",
            "INFO",
            "NotificationListenerService connected and ready.",
            ""
        );
        ensureForegroundServiceAlive(this);
        AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
        coordinator.refreshTtsConfigFromPrefs();
        coordinator.scheduleDrainSpeechQueue();
    }

    @Override
    public void onListenerDisconnected() {
        listenerConnected = false;
        Log.w(TAG, "NotificationListenerService disconnected - requesting rebind");
        NativeDiagnostics.record(
            this,
            "notification_reader",
            "NotificationReaderService.onListenerDisconnected",
            "listener_disconnected",
            "WARN",
            "NotificationListenerService disconnected — requesting rebind.",
            "NLS_DISCONNECTED"
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                requestRebind(new ComponentName(this, NotificationReaderService.class));
            } catch (Exception ignored) {
            }
        }
        if (mainHandler != null) {
            mainHandler.postDelayed(() -> ensureRebindIfPermitted(getApplicationContext()), 2000L);
        }
        super.onListenerDisconnected();
    }

    public static void enqueueNotificationSpeech(Context context, String text, boolean interruptReplayBatch) {
        if (context == null || text == null || text.trim().isEmpty()) return;
        AudioCoordinator.getInstance(context).enqueueNotificationSpeech(text.trim(), interruptReplayBatch);
    }

    public static void replayLastNotificationTenTimes(Context context, String fallbackText) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String target = prefs.getString(KEY_LAST_NOTIFICATION_SPOKEN, "");
        if (target == null || target.trim().isEmpty()) {
            target = (fallbackText != null && !fallbackText.trim().isEmpty())
                ? fallbackText.trim()
                : "Thông báo từ Zalo. Khách hàng: Tin nhắn kiểm tra đọc thông báo.";
        }
        AudioCoordinator.getInstance(appCtx).replayNotificationBatchTenTimes(target.trim());
    }

    public static void saveTtsConfig(Context context, boolean enabled, int volume, String persona) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        float existingRate = prefs.getFloat(KEY_TTS_SPEECH_RATE, 1.0f);
        boolean existingShare = prefs.getBoolean(KEY_TTS_SHARE_RATE_NOTIF, true);
        boolean existingDnd = prefs.getBoolean(KEY_READ_DURING_DND, false);
        saveTtsConfig(context, enabled, volume, persona, existingRate, existingShare, existingDnd);
    }

    public static void saveTtsConfig(
        Context context,
        boolean enabled,
        int volume,
        String persona,
        float speechRate,
        boolean shareRateWithNotifications,
        boolean readDuringDnd
    ) {
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String existingMode = prefs.getString(KEY_READ_MODE, "selected");
        saveTtsConfig(context, enabled, volume, persona, speechRate, shareRateWithNotifications, readDuringDnd, existingMode);
    }

    public static void saveTtsConfig(
        Context context,
        boolean enabled,
        int volume,
        String persona,
        float speechRate,
        boolean shareRateWithNotifications,
        boolean readDuringDnd,
        String readMode
    ) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        int clampedVol = Math.max(0, Math.min(100, volume));
        float clampedRate = Math.max(0.6f, Math.min(1.6f, speechRate));
        String safePersona = (persona != null && !persona.trim().isEmpty()) ? persona.trim() : "gentle_girl";
        String safeMode = ("all".equals(readMode) || "important".equals(readMode) || "off".equals(readMode) || "selected".equals(readMode))
            ? readMode
            : "selected";
        AudioCoordinator.getInstance(appCtx).updateLiveTtsConfig(
            enabled,
            clampedVol,
            safePersona,
            clampedRate,
            shareRateWithNotifications
        );
        SharedPreferences prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(KEY_TTS_ENABLED, enabled)
            .putInt(KEY_TTS_VOLUME, clampedVol)
            .putString(KEY_TTS_PERSONA, safePersona)
            .putFloat(KEY_TTS_SPEECH_RATE, clampedRate)
            .putBoolean(KEY_TTS_SHARE_RATE_NOTIF, shareRateWithNotifications)
            .putBoolean(KEY_READ_DURING_DND, readDuringDnd)
            .putString(KEY_READ_MODE, safeMode)
            .commit();
    }

    public static boolean isDeviceInDoNotDisturb(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return false;
        }
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            int filter = nm.getCurrentInterruptionFilter();
            return filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY
                || filter == NotificationManager.INTERRUPTION_FILTER_NONE
                || filter == NotificationManager.INTERRUPTION_FILTER_ALARMS;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean shouldSuppressSpeechForDnd(Context context) {
        if (context == null) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean allowDuringDnd = prefs.getBoolean(KEY_READ_DURING_DND, false);
        if (allowDuringDnd) return false;
        return isDeviceInDoNotDisturb(context);
    }

    public static void saveMonitoredPackages(Context context, Set<String> packages, Set<String> disabledPackages) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit()
            .putStringSet(KEY_MONITORED_PACKAGES, new HashSet<>(packages));
        if (disabledPackages != null) {
            editor.putStringSet(KEY_DISABLED_PACKAGES, new HashSet<>(disabledPackages));
        }
        editor.apply();
    }

    public static void saveMonitoredPackages(Context context, Set<String> packages) {
        saveMonitoredPackages(context, packages, null);
    }

    private Set<String> loadMonitoredPackages() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.contains(KEY_MONITORED_PACKAGES)) {
            Set<String> saved = prefs.getStringSet(KEY_MONITORED_PACKAGES, new HashSet<>());
            return saved != null ? saved : new HashSet<>();
        }
        return DEFAULT_IMPORTANT_PACKAGES;
    }

    private Set<String> loadDisabledPackages() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        Set<String> disabled = prefs.getStringSet(KEY_DISABLED_PACKAGES, null);
        return disabled != null ? disabled : new HashSet<>();
    }

    private boolean isImportantPackageOrMessage(String pkg, String appName, String sender, String message) {
        if (DEFAULT_IMPORTANT_PACKAGES.contains(pkg)) {
            return true;
        }
        String combined = stripAccentsLower((pkg + " " + appName + " " + sender + " " + message));
        return combined.contains("zalo")
            || combined.contains("messenger")
            || combined.contains("facebook.orca")
            || combined.contains("bank")
            || combined.contains("vcb")
            || combined.contains("vietcombank")
            || combined.contains("mbmobile")
            || combined.contains("techcombank")
            || combined.contains("momo")
            || combined.contains("zalopay")
            || combined.contains("bidv")
            || combined.contains("acb")
            || combined.contains("tpbank")
            || combined.contains("vpbank")
            || combined.contains("vietin")
            || combined.contains("chuyen khoan")
            || combined.contains("bien dong so du")
            || combined.contains("cuoc goi nho")
            || combined.contains("missed call")
            || combined.contains("com.android.mms")
            || combined.contains("messaging")
            || combined.contains("dialer")
            || combined.contains("incallui");
    }

    private static String stripAccentsLower(String input) {
        if (input == null) return "";
        String normalized = java.text.Normalizer.normalize(input, java.text.Normalizer.Form.NFD);
        return normalized
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
    }

    private boolean isPackageMonitored(String pkg, Set<String> monitored, Set<String> disabled) {
        if (disabled.contains(pkg)) return false;
        if (monitored.contains(pkg)) return true;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.contains(KEY_MONITORED_PACKAGES)) {
            return false;
        }
        String lower = pkg.toLowerCase(Locale.ROOT);
        return lower.contains("zalo")
            || lower.contains("facebook.orca")
            || lower.contains("facebook.mlite")
            || lower.contains("messenger")
            || lower.contains("vcb")
            || lower.contains("vietcombank")
            || lower.contains("mbmobile")
            || lower.contains("techcombank")
            || lower.contains("momo")
            || lower.contains("bidv")
            || lower.contains("acb")
            || lower.contains("tpb")
            || lower.contains("vietinbank")
            || lower.equals("com.android.mms")
            || lower.equals("com.google.android.apps.messaging");
    }

    private void purgeExpiredDedupeEntries(long now) {
        Iterator<Map.Entry<String, Long>> it = recentMessageCache.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Long> entry = it.next();
            if (entry.getValue() == null || (now - entry.getValue()) >= DEDUPE_WINDOW_MS) {
                it.remove();
            }
        }
    }

    private static class ExtractedContent {
        String sender;
        String message;
        boolean hasConcreteMessage;
    }

    private ExtractedContent extractNotificationContent(Notification notification) {
        ExtractedContent out = new ExtractedContent();
        out.sender = "Thông báo";
        out.message = "";
        out.hasConcreteMessage = false;

        Bundle extras = notification.extras;
        if (extras == null) {
            if (notification.tickerText != null && !notification.tickerText.toString().trim().isEmpty()) {
                out.message = notification.tickerText.toString().trim();
                out.hasConcreteMessage = true;
            }
            return out;
        }

        CharSequence titleSeq = extras.getCharSequence(Notification.EXTRA_TITLE);
        if (titleSeq == null) {
            titleSeq = extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE);
        }
        if (titleSeq != null && !titleSeq.toString().trim().isEmpty()) {
            out.sender = titleSeq.toString().trim();
        }

        // 1. Check MessagingStyle messages (Messenger & Zalo use this for multi-message threads)
        try {
            Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
            if (messages != null && messages.length > 0) {
                for (int i = messages.length - 1; i >= 0; i--) {
                    if (messages[i] instanceof Bundle) {
                        Bundle msgBundle = (Bundle) messages[i];
                        CharSequence msgText = msgBundle.getCharSequence("text");
                        if (msgText != null && !msgText.toString().trim().isEmpty()) {
                            out.message = msgText.toString().trim();
                            out.hasConcreteMessage = true;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                                Person person = msgBundle.getParcelable("sender_person");
                                if (person != null && person.getName() != null && !person.getName().toString().trim().isEmpty()) {
                                    out.sender = person.getName().toString().trim();
                                }
                            }
                            if ("Thông báo".equals(out.sender)) {
                                CharSequence senderSeq = msgBundle.getCharSequence("sender");
                                if (senderSeq != null && !senderSeq.toString().trim().isEmpty()) {
                                    out.sender = senderSeq.toString().trim();
                                }
                            }
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }

        // 2. Fallback to EXTRA_BIG_TEXT / EXTRA_TEXT / EXTRA_TEXT_LINES / EXTRA_SUB_TEXT / tickerText
        if (out.message.isEmpty()) {
            CharSequence bigTextSeq = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            CharSequence textSeq = extras.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence[] textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            CharSequence subSeq = extras.getCharSequence(Notification.EXTRA_SUB_TEXT);

            if (textLines != null && textLines.length > 0) {
                for (int i = textLines.length - 1; i >= 0; i--) {
                    if (textLines[i] != null && !textLines[i].toString().trim().isEmpty()) {
                        out.message = textLines[i].toString().trim();
                        out.hasConcreteMessage = true;
                        break;
                    }
                }
            }
            if (out.message.isEmpty() && bigTextSeq != null && !bigTextSeq.toString().trim().isEmpty()) {
                out.message = bigTextSeq.toString().trim();
                out.hasConcreteMessage = true;
            } else if (out.message.isEmpty() && textSeq != null && !textSeq.toString().trim().isEmpty()) {
                out.message = textSeq.toString().trim();
                out.hasConcreteMessage = true;
            } else if (out.message.isEmpty() && subSeq != null && !subSeq.toString().trim().isEmpty()) {
                out.message = subSeq.toString().trim();
            } else if (out.message.isEmpty() && notification.tickerText != null && !notification.tickerText.toString().trim().isEmpty()) {
                out.message = notification.tickerText.toString().trim();
                out.hasConcreteMessage = true;
            }
        }

        return out;
    }

    private void recordRecentNotification(
        String uniqueKey,
        int notifId,
        long postTime,
        String pkg,
        String appName,
        String sender,
        String message,
        String logLine,
        String spokenText
    ) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String existing = prefs.getString(KEY_RECENT_NOTIF_JSON, "[]");
            JSONArray arr = new JSONArray(existing);
            JSONArray next = new JSONArray();

            JSONObject item = new JSONObject();
            item.put("uniqueKey", uniqueKey);
            item.put("notifId", notifId);
            item.put("postTime", postTime);
            item.put("packageName", pkg);
            item.put("appName", appName);
            item.put("sender", sender);
            item.put("message", message);
            item.put("logLine", logLine);
            item.put("timestamp", postTime > 0 ? postTime : System.currentTimeMillis());
            next.put(item);

            for (int i = 0; i < arr.length() && next.length() < MAX_STORED_RECENT; i++) {
                JSONObject prev = arr.optJSONObject(i);
                if (prev != null && !uniqueKey.equals(prev.optString("uniqueKey"))) {
                    next.put(prev);
                }
            }

            prefs.edit()
                .putString(KEY_LAST_NOTIFICATION_SPOKEN, spokenText)
                .putString(KEY_RECENT_NOTIF_JSON, next.toString())
                .apply();
        } catch (Exception ignored) {
        }
    }

    public static List<JSONObject> getStoredRecentNotifications(Context context) {
        List<JSONObject> list = new ArrayList<>();
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_RECENT_NOTIF_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj != null) list.add(obj);
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private boolean isCallNotification(String pkg, Notification notification) {
        if (notification == null) return false;
        if (Notification.CATEGORY_CALL.equals(notification.category)) {
            return true;
        }
        String lower = pkg != null ? pkg.toLowerCase(Locale.ROOT) : "";
        return lower.contains("incallui")
            || lower.contains("dialer")
            || "com.android.phone".equals(lower)
            || "com.android.server.telecom".equals(lower);
    }

    private String resolveContactDisplayName(String phoneOrRaw) {
        if (phoneOrRaw == null) return "";
        String digits = phoneOrRaw.replaceAll("[^0-9+]", "");
        if (digits.length() < 7) return "";
        if (checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            return "";
        }
        Uri uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(digits));
        try (Cursor cursor = getContentResolver().query(
            uri,
            new String[]{ContactsContract.PhoneLookup.DISPLAY_NAME},
            null,
            null,
            null
        )) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.trim().isEmpty()) {
                    return name.trim();
                }
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    private boolean isPhoneNumberLike(String val) {
        if (val == null) return false;
        String stripped = val.replaceAll("[\\s\\-().+]", "");
        return stripped.length() >= 7 && stripped.matches("\\d+");
    }

    private String formatPhoneDigitsForSpeech(String raw) {
        String digits = raw != null ? raw.replaceAll("[^0-9]", "") : "";
        if (digits.isEmpty()) return raw != null ? raw : "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < digits.length(); i++) {
            if (i > 0) sb.append(' ');
            sb.append(digits.charAt(i));
        }
        return sb.toString();
    }

    private void handleIncomingCallNotification(StatusBarNotification sbn, String pkg, Notification notification) {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        int audioMode = am != null ? am.getMode() : AudioManager.MODE_NORMAL;
        if (audioMode == AudioManager.MODE_IN_CALL || audioMode == AudioManager.MODE_IN_COMMUNICATION) {
            AudioCoordinator.getInstance(this).stopIncomingCallAnnouncement();
            return;
        }

        Bundle extras = notification.extras;
        if (extras != null && extras.getBoolean(Notification.EXTRA_USES_CHRONOMETER, false)) {
            AudioCoordinator.getInstance(this).stopIncomingCallAnnouncement();
            return;
        }
        if (Build.VERSION.SDK_INT >= 31 && extras != null && extras.containsKey("android.callType")) {
            int callType = extras.getInt("android.callType", -1);
            // CallStyle.CALL_TYPE_INCOMING == 1, CALL_TYPE_ONGOING == 2, CALL_TYPE_SCREENING == 3
            if (callType != -1 && callType != 1) {
                if (callType == 2) {
                    AudioCoordinator.getInstance(this).stopIncomingCallAnnouncement();
                }
                return;
            }
        }

        ExtractedContent content = extractNotificationContent(notification);
        String callerRaw = "";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && extras != null) {
            try {
                Person callPerson = extras.getParcelable("android.callPerson");
                if (callPerson != null && callPerson.getName() != null) {
                    callerRaw = callPerson.getName().toString().trim();
                }
            } catch (Exception ignored) {
            }
        }
        if (callerRaw.isEmpty()) {
            callerRaw = content.sender != null ? content.sender.trim() : "";
        }
        String body = content.message != null ? content.message.trim() : "";
        String combinedNoAccent = stripAccentsLower(callerRaw + " " + body);

        // Skip connected / outgoing / tap-to-return-to-call indicators
        if (combinedNoAccent.contains("dang trong cuoc goi")
            || combinedNoAccent.contains("ongoing call")
            || combinedNoAccent.contains("quay lai cuoc goi")
            || combinedNoAccent.contains("return to call")
            || combinedNoAccent.contains("ket thuc cuoc goi")
            || combinedNoAccent.contains("cuoc goi di")
            || combinedNoAccent.contains("outgoing call")
            || combinedNoAccent.contains("dang ket noi")
            || combinedNoAccent.matches(".*\\b\\d{1,2}:\\d{2}\\b.*")) {
            return;
        }

        boolean hasAnswerOrDeclineAction = false;
        if (notification.actions != null && notification.actions.length >= 2) {
            StringBuilder actBuf = new StringBuilder();
            for (Notification.Action act : notification.actions) {
                if (act != null && act.title != null) {
                    actBuf.append(' ').append(act.title.toString());
                }
            }
            String acts = stripAccentsLower(actBuf.toString());
            if ((acts.contains("tra loi") || acts.contains("nghe") || acts.contains("nhan") || acts.contains("chap nhan")
                || acts.contains("answer") || acts.contains("accept"))
                && (acts.contains("tu choi") || acts.contains("huy") || acts.contains("decline") || acts.contains("reject"))) {
                hasAnswerOrDeclineAction = true;
            }
        }

        boolean hasIncomingKeyword = combinedNoAccent.contains("cuoc goi den")
            || combinedNoAccent.contains("incoming call")
            || combinedNoAccent.contains("dang goi cho ban")
            || combinedNoAccent.contains("is calling")
            || combinedNoAccent.contains("calling you");

        boolean isRinging = (audioMode == AudioManager.MODE_RINGTONE) || hasAnswerOrDeclineAction || hasIncomingKeyword;
        if (!isRinging) {
            return;
        }

        Set<String> disabled = loadDisabledPackages();
        if (disabled.contains(pkg)) return;

        // Clean generic call status strings so we isolate the caller name/number
        String candidateCaller = callerRaw;
        if (candidateCaller.isEmpty() || "Thông báo".equals(candidateCaller)
            || stripAccentsLower(candidateCaller).equals("cuoc goi den")
            || stripAccentsLower(candidateCaller).equals("incoming call")) {
            candidateCaller = body;
        }
        String resolvedName = "";
        if (isPhoneNumberLike(candidateCaller)) {
            resolvedName = resolveContactDisplayName(candidateCaller);
        } else if (isPhoneNumberLike(body)) {
            resolvedName = resolveContactDisplayName(body);
        }

        String callerDisplay;
        String spokenCaller;
        if (!resolvedName.isEmpty()) {
            callerDisplay = resolvedName + " (" + candidateCaller + ")";
            spokenCaller = resolvedName;
        } else if (isPhoneNumberLike(candidateCaller)) {
            callerDisplay = candidateCaller;
            spokenCaller = "số " + formatPhoneDigitsForSpeech(candidateCaller);
        } else if (!candidateCaller.isEmpty()
            && !"Thông báo".equals(candidateCaller)
            && !stripAccentsLower(candidateCaller).equals("cuoc goi den")
            && !stripAccentsLower(candidateCaller).equals("incoming call")) {
            callerDisplay = candidateCaller;
            spokenCaller = candidateCaller;
        } else {
            callerDisplay = "Cuộc gọi đến";
            spokenCaller = "";
        }

        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, Long>> it = activeIncomingCalls.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Long> e = it.next();
            if (e.getValue() == null || (now - e.getValue()) > 25000L) {
                it.remove();
            }
        }
        String callSig = pkg + "|" + stripAccentsLower(callerDisplay);
        Long prevCallTs = activeIncomingCalls.get(callSig);
        if (prevCallTs != null && (now - prevCallTs) < 25000L) {
            if (sbn.getKey() != null) activeCallNotifKeys.add(sbn.getKey());
            return;
        }
        activeIncomingCalls.put(callSig, now);
        if (sbn.getKey() != null) activeCallNotifKeys.add(sbn.getKey());

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String readMode = prefs.getString(KEY_READ_MODE, "selected");
        boolean ttsEnabled = prefs.getBoolean(KEY_TTS_ENABLED, true) && !"off".equals(readMode);
        boolean willSpeakNative = ttsEnabled && !shouldSuppressSpeechForDnd(this);

        String spoken = spokenCaller.isEmpty()
            ? "Có cuộc gọi đến"
            : ("Có cuộc gọi đến từ " + spokenCaller);

        String appName = "Cuộc gọi đến";
        int notifId = sbn.getId();
        long postTime = sbn.getPostTime() > 0 ? sbn.getPostTime() : now;
        String uniqueKey = pkg + "|call|" + notifId + "|" + postTime + "|" + callerDisplay;
        String timeStr = new SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(new Date(postTime));
        String logLine = "Đã nhận thông báo: " + appName + " - " + callerDisplay + " - " + timeStr;
        Log.i(TAG, logLine);

        recordRecentNotification(uniqueKey, notifId, postTime, pkg, appName, callerDisplay, "Cuộc gọi đến", logLine, spoken);
        ViLuongBridgePlugin.emitNotificationEvent(
            uniqueKey,
            notifId,
            postTime,
            pkg,
            appName,
            callerDisplay,
            "Cuộc gọi đến",
            logLine,
            willSpeakNative
        );

        if (willSpeakNative) {
            AudioCoordinator.getInstance(this).enqueueIncomingCallSpeech(spoken);
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || sbn.getNotification() == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;

        Notification notification = sbn.getNotification();
        if (Notification.CATEGORY_TRANSPORT.equals(notification.category)
            || Notification.CATEGORY_SERVICE.equals(notification.category)) {
            return;
        }

        if (isCallNotification(pkg, notification)) {
            handleIncomingCallNotification(sbn, pkg, notification);
            return;
        }

        // Skip persistent ongoing foreground service / non-call active bars
        if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;
        if ((notification.flags & Notification.FLAG_FOREGROUND_SERVICE) != 0) return;

        ExtractedContent content = extractNotificationContent(notification);
        String message = content.message;
        String sender = content.sender;
        if (message.isEmpty()) return;

        // Skip bare group summary headers (e.g. "2 tin nhắn mới") unless it carries concrete message content
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0 && !content.hasConcreteMessage) {
            return;
        }

        Set<String> monitored = loadMonitoredPackages();
        Set<String> disabled = loadDisabledPackages();
        if (disabled.contains(pkg)) return;

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String readMode = prefs.getString(KEY_READ_MODE, "selected");

        String appName = pkg;
        try {
            PackageManager pm = getPackageManager();
            appName = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception ignored) {
        }

        boolean matchesMode;
        if ("all".equals(readMode)) {
            matchesMode = true;
        } else if ("important".equals(readMode)) {
            matchesMode = isImportantPackageOrMessage(pkg, appName, sender, message);
        } else if ("off".equals(readMode)) {
            matchesMode = isPackageMonitored(pkg, monitored, disabled) || isImportantPackageOrMessage(pkg, appName, sender, message);
        } else {
            matchesMode = isPackageMonitored(pkg, monitored, disabled);
        }
        if (!matchesMode) {
            NativeDiagnostics.record(
                this,
                "notification_reader",
                "NotificationReaderService.onNotificationPosted",
                "notification_skipped",
                "INFO",
                "Skipped notification from " + appName + " (" + pkg + "): readMode=" + readMode + " does not match.",
                "SKIP_MODE_FILTER"
            );
            return;
        }

        long now = System.currentTimeMillis();
        int notifId = sbn.getId();
        long postTime = sbn.getPostTime() > 0 ? sbn.getPostTime() : now;

        // Purge expired entries >= 3 seconds before checking dedupe
        purgeExpiredDedupeEntries(now);

        // Deduplicate ONLY within 3 seconds for the SAME package + notification id + text
        String dedupeKey = pkg + "|" + notifId + "|" + message;
        Long prevTs = recentMessageCache.get(dedupeKey);
        if (prevTs != null && (now - prevTs) < DEDUPE_WINDOW_MS) {
            return;
        }
        recentMessageCache.put(dedupeKey, now);
        if (mainHandler != null) {
            mainHandler.postDelayed(() -> recentMessageCache.remove(dedupeKey, now), DEDUPE_WINDOW_MS);
        }

        // Keep foreground service alive so NotificationListenerService is never killed
        ensureForegroundServiceAlive(this);

        // Every notification MUST have its own unique key = packageName + id + postTime + text
        String uniqueKey = pkg + "|" + notifId + "|" + postTime + "|" + message;

        String displayContent = (!sender.isEmpty() && !"Thông báo".equals(sender) && !sender.equals(appName))
            ? (sender + ": " + message)
            : message;
        String timeStr = new SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(new Date(postTime));
        String logLine = "Đã nhận thông báo: " + appName + " - " + displayContent + " - " + timeStr;
        Log.i(TAG, logLine);

        String spoken = (!sender.isEmpty() && !"Thông báo".equals(sender) && !sender.equals(appName))
            ? ("Thông báo từ " + appName + ". " + sender + ": " + message)
            : ("Thông báo từ " + appName + ". " + message);
        recordRecentNotification(uniqueKey, notifId, postTime, pkg, appName, sender, message, logLine, spoken);

        boolean ttsEnabled = prefs.getBoolean(KEY_TTS_ENABLED, true) && !"off".equals(readMode);
        boolean suppressedByDnd = shouldSuppressSpeechForDnd(this);
        boolean willSpeakNative = ttsEnabled && !suppressedByDnd;

        // Emit to WebView/JS immediately in parallel whether app is foreground, background, or locked
        ViLuongBridgePlugin.emitNotificationEvent(
            uniqueKey,
            notifId,
            postTime,
            pkg,
            appName,
            sender,
            message,
            logLine,
            willSpeakNative
        );

        // Route full notification text through AudioCoordinator FIFO chunked queue.
        // Respects Android Do Not Disturb unless user explicitly enabled KEY_READ_DURING_DND.
        if (willSpeakNative) {
            AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
            coordinator.enqueueNotificationSpeech(spoken, coordinator.isReplayBatchActive());
            NativeDiagnostics.record(
                this,
                "notification_reader",
                "NotificationReaderService.enqueueNotificationSpeech",
                "notification_tts_enqueued",
                "INFO",
                "Enqueued native TTS for " + appName + " (pkg=" + pkg + ", len=" + spoken.length() + ")",
                ""
            );
        } else if (ttsEnabled && suppressedByDnd) {
            Log.i(TAG, "Skipped notification TTS because Android Do Not Disturb is active and override toggle is OFF.");
            NativeDiagnostics.record(
                this,
                "notification_reader",
                "NotificationReaderService.onNotificationPosted",
                "notification_skipped_dnd",
                "WARN",
                "Skipped TTS for " + appName + ": Device DND is active & readDuringDnd=false.",
                "SKIP_DND"
            );
        } else {
            NativeDiagnostics.record(
                this,
                "notification_reader",
                "NotificationReaderService.onNotificationPosted",
                "notification_skipped_tts_off",
                "INFO",
                "Notification logged without TTS for " + appName + " (ttsEnabled=" + ttsEnabled + ", readMode=" + readMode + ").",
                "SKIP_TTS_OFF"
            );
        }
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        super.onNotificationRemoved(sbn);
        if (sbn != null && sbn.getKey() != null && activeCallNotifKeys.remove(sbn.getKey())) {
            AudioCoordinator.getInstance(this).stopIncomingCallAnnouncement();
        }
    }

    @Override
    public void onDestroy() {
        listenerConnected = false;
        activeInstance = null;
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        super.onDestroy();
    }
}
