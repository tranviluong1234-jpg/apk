package com.viluong.ai.business;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.role.RoleManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.provider.Telephony;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.speech.SpeechRecognizer;
import android.telephony.SmsManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ViLuongBridge",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "microphone",
            strings = {
                Manifest.permission.RECORD_AUDIO
            }
        ),
        @Permission(
            alias = "postNotifications",
            strings = {
                "android.permission.POST_NOTIFICATIONS"
            }
        ),
        @Permission(
            alias = "contactsSms",
            strings = {
                Manifest.permission.READ_CONTACTS,
                Manifest.permission.CALL_PHONE,
                Manifest.permission.SEND_SMS
            }
        ),
        @Permission(
            alias = "readContactsOnly",
            strings = {
                Manifest.permission.READ_CONTACTS
            }
        )
    }
)
public class ViLuongBridgePlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final ExecutorService BT_PRINT_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final ExecutorService BG_IO_EXECUTOR = Executors.newFixedThreadPool(2);
    private static volatile ViLuongBridgePlugin activeInstance;
    private static volatile boolean appInForeground = false;
    private static volatile Boolean pendingLockScreenWake = null;
    private static volatile boolean pendingLockScreenWakeDetected = false;
    private static volatile String pendingLockScreenRemainder = null;
    private static volatile String pendingLockScreenTrigger = null;
    private static volatile long pendingVoiceSessionId = 0L;
    private static volatile String pendingVoiceCommand = null;
    private static volatile boolean pendingVoiceLocked = false;
    private static volatile String pendingVoiceTrigger = null;
    private static volatile String pendingOpenTab = null;
    private final AtomicLong speechSessionSeq = new AtomicLong(0L);
    private volatile boolean isSpeechActive = false;

    public static void setAppInForeground(boolean foreground) {
        appInForeground = foreground;
    }

    private static ViLuongBridgePlugin getLiveBridgeInstance() {
        ViLuongBridgePlugin inst = activeInstance;
        if (inst == null) return null;
        try {
            if (inst.getBridge() == null || inst.getBridge().getWebView() == null) {
                return null;
            }
            Activity act = inst.getActivity();
            if (act != null && act.isDestroyed()) {
                return null;
            }
            return inst;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static boolean isWebViewBridgeAlive() {
        return getLiveBridgeInstance() != null;
    }

    public static boolean isAppInForeground() {
        return appInForeground && getLiveBridgeInstance() != null;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        AiForegroundService.loadConfig(getContext());
        if (pendingVoiceCommand != null && !pendingVoiceCommand.trim().isEmpty()) {
            long sid = pendingVoiceSessionId;
            String cmd = pendingVoiceCommand;
            boolean locked = pendingVoiceLocked;
            String trig = pendingVoiceTrigger;
            pendingVoiceSessionId = 0L;
            pendingVoiceCommand = null;
            pendingVoiceLocked = false;
            pendingVoiceTrigger = null;
            emitNativeVoiceCommand(sid, cmd, locked, trig);
        }
        if (pendingLockScreenWake != null) {
            boolean locked = pendingLockScreenWake;
            boolean wakeDetected = pendingLockScreenWakeDetected;
            String rem = pendingLockScreenRemainder;
            String trig = pendingLockScreenTrigger;
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            pendingLockScreenTrigger = null;
            emitLockScreenWakeEvent(locked, wakeDetected, rem, trig);
        }
        if (pendingOpenTab != null && !pendingOpenTab.trim().isEmpty()) {
            String tab = pendingOpenTab.trim();
            pendingOpenTab = null;
            emitNativeOpenTab(tab);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
            appInForeground = false;
        }
        super.handleOnDestroy();
    }

    public static void emitNotificationEvent(String pkg, String appName, String sender, String message) {
        emitNotificationEvent("", 0, System.currentTimeMillis(), pkg, appName, sender, message, "", false);
    }

    public static void emitNotificationEvent(
        String uniqueKey,
        int notifId,
        long postTime,
        String pkg,
        String appName,
        String sender,
        String message,
        String logLine,
        boolean spokenByNative
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("uniqueKey", uniqueKey);
                data.put("notifId", notifId);
                data.put("postTime", postTime);
                data.put("packageName", pkg);
                data.put("appName", appName);
                data.put("sender", sender);
                data.put("message", message);
                data.put("logLine", logLine);
                data.put("spokenByNative", spokenByNative);
                inst.notifyListeners("nativeNotification", data, true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static boolean emitNativeVoiceCommand(
        long sessionId,
        String text,
        boolean isLocked,
        String triggerSource
    ) {
        if (text == null || text.trim().isEmpty()) return false;
        String clean = text.trim();
        String trig = (triggerSource != null && !triggerSource.trim().isEmpty()) ? triggerSource.trim() : "floating_bubble";
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("sessionId", sessionId);
                data.put("text", clean);
                data.put("isLocked", isLocked);
                data.put("trigger", trig);
                inst.notifyListeners("nativeVoiceCommand", data, true);
                return true;
            } catch (Throwable ignored) {
            }
        }
        pendingVoiceSessionId = sessionId;
        pendingVoiceCommand = clean;
        pendingVoiceLocked = isLocked;
        pendingVoiceTrigger = trig;
        return false;
    }

    public static void emitFloatingBubbleState(long sessionId, String state, String text) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("sessionId", sessionId);
                data.put("state", state != null ? state : "idle");
                data.put("text", text != null ? text : "");
                inst.notifyListeners("floatingBubbleState", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitWakeAssistantStateChanged(Context context) {
        if (context == null) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject payload = AdaptiveVoiceDiagnosticProbe.toJSObject(context);
                inst.notifyListeners("wakeAssistantState", payload, true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeKeyboardChange(boolean visible, int heightDp) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("visible", visible);
                data.put("heightDp", heightDp);
                inst.notifyListeners("nativeKeyboardChange", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeTtsState(boolean speaking, String channel, String token, String text) {
        emitNativeTtsState(speaking, channel, token, text, false, "");
    }

    public static void emitNativeTtsState(
        boolean speaking,
        String channel,
        String token,
        String text,
        boolean failed,
        String error
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("speaking", speaking);
                data.put("channel", channel != null ? channel : "assistant");
                data.put("token", token != null ? token : "");
                data.put("text", text != null ? text : "");
                if (failed) {
                    data.put("failed", true);
                }
                if (error != null && !error.trim().isEmpty()) {
                    data.put("error", error.trim());
                }
                inst.notifyListeners("nativeTtsState", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitPermissionsMayHaveChanged() {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                inst.notifyListeners("permissionsMayHaveChanged", new JSObject());
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitLockScreenWakeEvent(boolean isLocked) {
        emitLockScreenWakeEvent(isLocked, false, null, null);
    }

    public static void emitLockScreenWakeEvent(boolean isLocked, boolean wakeWordDetected, String remainder) {
        emitLockScreenWakeEvent(isLocked, wakeWordDetected, remainder, null);
    }

    public static void emitLockScreenWakeEvent(
        boolean isLocked,
        boolean wakeWordDetected,
        String remainder,
        String triggerSource
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            pendingLockScreenTrigger = null;
            try {
                JSObject data = new JSObject();
                data.put("isLocked", isLocked);
                data.put("locked", isLocked);
                data.put("wakeWordDetected", wakeWordDetected);
                data.put("remainder", remainder != null ? remainder : "");
                data.put("trigger", triggerSource != null ? triggerSource : "wake_word");
                inst.notifyListeners("lockScreenWake", data, isLocked || wakeWordDetected);
            } catch (Throwable ignored) {
            }
        } else {
            pendingLockScreenWake = (isLocked || wakeWordDetected) ? isLocked : null;
            pendingLockScreenWakeDetected = wakeWordDetected;
            pendingLockScreenRemainder = remainder;
            pendingLockScreenTrigger = triggerSource;
        }
    }

    public static void emitDeviceLockStateChanged(boolean isLocked) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("isLocked", isLocked);
                data.put("locked", isLocked);
                inst.notifyListeners("deviceLockState", data, isLocked);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitAmbientDbLevel(double db, boolean isLocked) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("db", db);
                data.put("isLocked", isLocked);
                inst.notifyListeners("ambientNoiseDb", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeOpenTab(String tabId) {
        if (tabId == null || tabId.trim().isEmpty()) return;
        String cleanTab = tabId.trim();
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            pendingOpenTab = null;
            try {
                JSObject data = new JSObject();
                data.put("tab", cleanTab);
                inst.notifyListeners("nativeOpenTab", data, true);
                return;
            } catch (Throwable ignored) {
            }
        }
        pendingOpenTab = cleanTab;
    }

    public static void emitNativeMediaAction(String action, String channelKind, long seekMs) {
        if (action == null || action.trim().isEmpty()) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("action", action.trim());
                data.put("channelKind", channelKind != null ? channelKind : "music");
                if (seekMs >= 0L) {
                    data.put("seekMs", seekMs);
                }
                inst.notifyListeners("nativeMediaAction", data);
            } catch (Throwable ignored) {
            }
        }
    }

    @PluginMethod
    public void setMonitoredPackages(PluginCall call) {
        JSArray arr = call.getArray("packages");
        Set<String> pkgs = new HashSet<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String p = arr.optString(i, "");
                if (!p.trim().isEmpty()) {
                    pkgs.add(p.trim());
                }
            }
        }
        NotificationReaderService.saveMonitoredPackages(getContext(), pkgs);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("count", pkgs.size());
        call.resolve(ret);
    }

    private boolean isNotifListenerEnabledInternal() {
        String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        ComponentName cn = new ComponentName(getContext(), NotificationReaderService.class);
        return flat != null && flat.contains(cn.flattenToString());
    }

    private boolean isBatteryIgnoredInternal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private boolean isOverlayGrantedInternal() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
    }

    private boolean isLocationGrantedInternal() {
        return getContext().checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || getContext().checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isContactsAndSmsGrantedInternal() {
        return getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
            && getContext().checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
            && getContext().checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isPostNotificationsGrantedInternal() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return getContext().checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isLocationPermanentlyDeniedInternal() {
        if (isLocationGrantedInternal()) return false;
        Activity activity = getActivity();
        if (activity == null) return false;
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean("gps_permission_requested", false);
        if (!askedBefore) return false;
        return !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_FINE_LOCATION)
            && !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    @PluginMethod
    public void getPermissionStatuses(PluginCall call) {
        boolean notifListener = false;
        boolean postNotif = true;
        boolean mic = false;
        boolean battery = false;
        boolean overlay = false;
        boolean gps = false;
        boolean gpsPermanentlyDenied = false;
        boolean contactsSms = false;
        try {
            notifListener = isNotifListenerEnabledInternal();
            postNotif = isPostNotificationsGrantedInternal();
            mic = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            battery = isBatteryIgnoredInternal();
            overlay = isOverlayGrantedInternal();
            gps = isLocationGrantedInternal();
            gpsPermanentlyDenied = !gps && isLocationPermanentlyDeniedInternal();
            contactsSms = isContactsAndSmsGrantedInternal();
        } catch (Exception ignored) {
        }

        JSObject ret = new JSObject();
        ret.put("notifications", notifListener && postNotif);
        ret.put("notificationListener", notifListener);
        ret.put("postNotifications", postNotif);
        ret.put("microphone", mic);
        ret.put("background247", battery);
        ret.put("batteryUnrestricted", battery);
        ret.put("lockScreen", overlay);
        ret.put("overlay", overlay);
        ret.put("gps", gps);
        ret.put("gpsPermanentlyDenied", gpsPermanentlyDenied);
        ret.put("installedApps", true);
        ret.put("contactsAndSms", contactsSms);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPostNotificationsPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && !isPostNotificationsGrantedInternal()) {
            requestPermissionForAlias("postNotifications", call, "postNotificationsPermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", isPostNotificationsGrantedInternal());
        call.resolve(ret);
    }

    @PermissionCallback
    private void postNotificationsPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isPostNotificationsGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (isLocationGrantedInternal()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("permanentlyDenied", false);
            call.resolve(ret);
            return;
        }
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean("gps_permission_requested", true).apply();
        if (isLocationPermanentlyDeniedInternal()) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("permanentlyDenied", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "onlyLocationPermissionCallback");
    }

    @PermissionCallback
    private void onlyLocationPermissionCallback(PluginCall call) {
        boolean granted = isLocationGrantedInternal();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("permanentlyDenied", !granted && isLocationPermanentlyDeniedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestContactsAndSmsPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !isContactsAndSmsGrantedInternal()) {
            requestPermissionForAlias("contactsSms", call, "contactsSmsPermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", isContactsAndSmsGrantedInternal());
        call.resolve(ret);
    }

    @PermissionCallback
    private void contactsSmsPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isContactsAndSmsGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationAccess(PluginCall call) {
        boolean opened = false;
        Activity activity = getActivity();
        if (activity != null && Build.VERSION.SDK_INT >= 33 && !isPostNotificationsGrantedInternal()) {
            try {
                activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1092);
            } catch (Exception ignored) {
            }
        }
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("granted", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isNotificationAccessEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        boolean usedFallback = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                try {
                    Intent fallback = new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                    opened = true;
                    usedFallback = true;
                } catch (Exception ignored2) {
                    opened = false;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("usedFallback", usedFallback);
        ret.put("granted", isOverlayGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isOverlayPermissionGranted(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isOverlayGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ignored", isBatteryIgnoredInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isMicrophoneGranted(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (granted) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
        }
        emitPermissionsMayHaveChanged();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void isDeviceLocked(PluginCall call) {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        JSObject ret = new JSObject();
        ret.put("locked", locked);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestBiometricUnlockForOrders(PluginCall call) {
        Activity activity = getActivity();
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        if (activity != null && km != null && km.isKeyguardLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            km.requestDismissKeyguard(activity, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", true);
                    call.resolve(ret);
                }

                @Override
                public void onDismissCancelled() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", false);
                    call.resolve(ret);
                }

                @Override
                public void onDismissError() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", false);
                    call.resolve(ret);
                }
            });
            return;
        }
        JSObject ret = new JSObject();
        ret.put("unlocked", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setLockScreenAssistantConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        boolean wakeMicEnabled = call.getBoolean("wakeMicEnabled", enabled);
        boolean tingEnabled = call.getBoolean("tingSoundEnabled", true);
        boolean pocketEnabled = call.getBoolean("pocketSensorEnabled", false);
        int sensitivity = call.getInt("sensitivityBoost", 0);
        int noiseDb = call.getInt("minNoiseDb", 40);
        int timeoutMs = call.getInt("silenceTimeoutMs", (int) FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS);
        String customWakeWord = call.getString("customWakeWord", null);
        AiForegroundService.saveConfig(
            getContext(),
            enabled,
            sensitivity,
            noiseDb,
            timeoutMs,
            customWakeWord,
            wakeMicEnabled,
            tingEnabled,
            pocketEnabled
        );
        if (wakeMicEnabled
            && !FloatingBubbleService.isSessionActive()
            && !isSpeechActive
            && getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
        }
        QuickAssistantTileService.requestTileSync(getContext());
        emitWakeAssistantStateChanged(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
        ret.put("customWakeWord", AiForegroundService.customWakeWord);
        ret.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
        ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
        ret.put("pocketSensorEnabled", AiForegroundService.pocketSensorEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void showLockScreenOverlay(PluginCall call) {
        boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();
        Context ctx = getContext();

        if (activity instanceof MainActivity) {
            ((MainActivity) activity).setLockScreenOverlayActive(false);
        }

        if (!visible) {
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            pendingLockScreenTrigger = null;
            AiForegroundService.hideOverlayBubble(ctx);
            if (!isSpeechActive && !FloatingBubbleService.isSessionActive()) {
                AiForegroundService.setWakeListenerPaused(false);
            }
            emitLockScreenWakeEvent(false, false, null);
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        if (!AiForegroundService.lockScreenAssistantEnabled) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        if (!FloatingBubbleService.canDrawOverlaySafely(ctx)) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("overlayGranted", false);
            ret.put("permissionRequired", true);
            call.resolve(ret);
            return;
        }

        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        long sessionId = FloatingBubbleService.startWakeSession(ctx, "", locked, "lock_overlay");
        JSObject ret = new JSObject();
        ret.put("shown", sessionId > 0L);
        ret.put("sessionId", sessionId);
        ret.put("overlayGranted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void showFloatingBubble(PluginCall call) {
        boolean visible = call.getBoolean("visible", false);
        Context ctx = getContext();
        if (!visible) {
            FloatingBubbleService.dismissSession(ctx, 0L);
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("overlayGranted", isOverlayGrantedInternal());
            call.resolve(ret);
            return;
        }
        if (!FloatingBubbleService.canDrawOverlaySafely(ctx)) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("overlayGranted", false);
            ret.put("permissionRequired", true);
            call.resolve(ret);
            return;
        }
        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        String trigger = call.getString("trigger", "manual_trigger");
        String remainder = call.getString("remainder", "");
        long sessionId = FloatingBubbleService.startWakeSession(ctx, remainder, locked, trigger);
        JSObject ret = new JSObject();
        ret.put("shown", sessionId > 0L);
        ret.put("sessionId", sessionId);
        ret.put("overlayGranted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void acknowledgeNativeVoiceCommand(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        FloatingBubbleService.acknowledgeJsCommand(sid);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateFloatingBubbleState(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        String state = call.getString("state", "idle");
        String text = call.getString("text", "");
        FloatingBubbleService.updateStateFromJs(sid, state, text);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void dismissFloatingBubble(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        FloatingBubbleService.dismissSession(getContext(), sid);
        if (!isSpeechActive && !FloatingBubbleService.isSessionActive()) {
            AiForegroundService.setWakeListenerPaused(false);
        }
        JSObject ret = new JSObject();
        ret.put("dismissed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFloatingBubbleState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("visible", FloatingBubbleService.isOverlayVisible());
        ret.put("active", FloatingBubbleService.isSessionActive());
        ret.put("sessionId", FloatingBubbleService.getCurrentSessionId());
        ret.put("state", FloatingBubbleService.getCurrentState().name().toLowerCase(Locale.ROOT));
        ret.put("text", FloatingBubbleService.getCurrentCaption());
        ret.put("overlayGranted", isOverlayGrantedInternal());
        ret.put("serviceRunning", AiForegroundService.isServiceRunning());
        ret.put("micFgsActive", AiForegroundService.isMicForegroundTypeActive());
        call.resolve(ret);
    }

    private String extractAppIconBase64(PackageManager pm, ApplicationInfo appInfo) {
        try {
            Drawable drawable = null;
            try {
                drawable = pm.getApplicationIcon(appInfo);
            } catch (Throwable ignored) {
            }
            if (drawable == null && appInfo.packageName != null) {
                try {
                    Intent launchIntent = pm.getLaunchIntentForPackage(appInfo.packageName);
                    if (launchIntent != null && launchIntent.getComponent() != null) {
                        drawable = pm.getActivityIcon(launchIntent);
                    }
                } catch (Throwable ignored) {
                }
            }
            if (drawable == null) {
                try {
                    drawable = appInfo.loadIcon(pm);
                } catch (Throwable ignored) {
                }
            }
            if (drawable == null) return "";

            final int size = 44;
            Bitmap bitmap;
            if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
                Bitmap src = ((BitmapDrawable) drawable).getBitmap();
                bitmap = Bitmap.createScaledBitmap(src, size, size, true);
            } else {
                bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bitmap);
                drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                drawable.draw(canvas);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Bitmap.CompressFormat format = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? Bitmap.CompressFormat.WEBP_LOSSY
                : Bitmap.CompressFormat.WEBP;
            String mime = "image/webp";
            if (!bitmap.compress(format, 80, baos) || baos.size() == 0) {
                baos.reset();
                bitmap.compress(Bitmap.CompressFormat.PNG, 80, baos);
                mime = "image/png";
            }
            byte[] bytes = baos.toByteArray();
            if (!bitmap.isRecycled()) {
                bitmap.recycle();
            }
            if (bytes.length == 0) return "";
            return "data:" + mime + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        }
    }

    private boolean isRelevantCommunicationOrFinancePackage(String pkgLower) {
        return pkgLower.contains("zalo")
            || pkgLower.contains("facebook.orca")
            || pkgLower.contains("facebook.mlite")
            || pkgLower.contains("messenger")
            || pkgLower.contains("telegram")
            || pkgLower.contains("viber")
            || pkgLower.contains("whatsapp")
            || pkgLower.contains("vcb")
            || pkgLower.contains("vietcombank")
            || pkgLower.contains("mbmobile")
            || pkgLower.contains("techcombank")
            || pkgLower.contains("momo")
            || pkgLower.contains("bidv")
            || pkgLower.contains("acb")
            || pkgLower.contains("tpb")
            || pkgLower.contains("vietinbank")
            || pkgLower.contains("sacombank")
            || pkgLower.contains("agribank")
            || pkgLower.contains("vib")
            || pkgLower.contains("vpbank")
            || pkgLower.contains("mms")
            || pkgLower.contains("messaging")
            || pkgLower.contains("dialer")
            || pkgLower.contains("incallui")
            || pkgLower.contains("telecom");
    }

    private String detectAppCategory(String pkgLower, boolean isSystem) {
        if (pkgLower.contains("vcb")
            || pkgLower.contains("vietcombank")
            || pkgLower.contains("mbmobile")
            || pkgLower.contains("techcombank")
            || pkgLower.contains("momo")
            || pkgLower.contains("bidv")
            || pkgLower.contains("acb")
            || pkgLower.contains("tpb")
            || pkgLower.contains("vietinbank")
            || pkgLower.contains("sacombank")
            || pkgLower.contains("agribank")
            || pkgLower.contains("vpbank")
            || pkgLower.contains("bank")
            || pkgLower.contains("zalopay")) {
            return "bank";
        }
        if (pkgLower.contains("zalo")
            || pkgLower.contains("facebook")
            || pkgLower.contains("orca")
            || pkgLower.contains("messenger")
            || pkgLower.contains("telegram")
            || pkgLower.contains("whatsapp")
            || pkgLower.contains("viber")) {
            return "social";
        }
        return isSystem ? "system" : "business";
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        BG_IO_EXECUTOR.execute(() -> {
            JSArray appsArray = new JSArray();
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    JSObject emptyRet = new JSObject();
                    emptyRet.put("apps", appsArray);
                    call.resolve(emptyRet);
                    return;
                }
                PackageManager pm = ctx.getPackageManager();
                String selfPkg = ctx.getPackageName();

                SharedPreferences prefs = ctx.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
                boolean hasSavedSelection = prefs.contains(NotificationReaderService.KEY_MONITORED_PACKAGES);
                Set<String> savedMonitored = hasSavedSelection
                    ? prefs.getStringSet(NotificationReaderService.KEY_MONITORED_PACKAGES, new HashSet<>())
                    : new HashSet<>();

                String defaultSmsPkg = "";
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                        String defSms = Telephony.Sms.getDefaultSmsPackage(ctx);
                        if (defSms != null) defaultSmsPkg = defSms;
                    }
                } catch (Exception ignored) {
                }

                Set<String> launchablePkgs = new HashSet<>();
                try {
                    Intent launcherIntent = new Intent(Intent.ACTION_MAIN);
                    launcherIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                    List<ResolveInfo> resolvedLaunchers = pm.queryIntentActivities(launcherIntent, 0);
                    if (resolvedLaunchers != null) {
                        for (ResolveInfo ri : resolvedLaunchers) {
                            if (ri != null && ri.activityInfo != null && ri.activityInfo.packageName != null) {
                                launchablePkgs.add(ri.activityInfo.packageName);
                            }
                        }
                    }
                } catch (Exception ignored) {
                }

                List<ApplicationInfo> allPackages = pm.getInstalledApplications(PackageManager.GET_META_DATA);
                Map<String, ApplicationInfo> uniqueMap = new HashMap<>();
                for (ApplicationInfo appInfo : allPackages) {
                    if (appInfo == null || appInfo.packageName == null) continue;
                    String pkg = appInfo.packageName;
                    if (pkg.equals(selfPkg)) continue;
                    boolean isSystem = (appInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    boolean isUpdatedSystem = (appInfo.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
                    boolean isUserApp = !isSystem || isUpdatedSystem;
                    boolean isLaunchable = launchablePkgs.contains(pkg);
                    String lower = pkg.toLowerCase(Locale.ROOT);
                    boolean isKeySystemComm = pkg.equals(defaultSmsPkg)
                        || lower.equals("com.android.mms")
                        || lower.equals("com.google.android.apps.messaging")
                        || lower.equals("com.samsung.android.messaging")
                        || lower.equals("com.android.incallui")
                        || lower.equals("com.google.android.dialer")
                        || lower.equals("com.android.dialer");

                    if (isUserApp || isLaunchable || isKeySystemComm) {
                        uniqueMap.put(pkg, appInfo);
                    }
                }

                List<ApplicationInfo> sorted = new ArrayList<>(uniqueMap.values());
                Collections.sort(sorted, (a, b) -> {
                    String la = pm.getApplicationLabel(a).toString();
                    String lb = pm.getApplicationLabel(b).toString();
                    return la.compareToIgnoreCase(lb);
                });

                for (ApplicationInfo appInfo : sorted) {
                    try {
                        String pkg = appInfo.packageName;
                        String lower = pkg.toLowerCase(Locale.ROOT);
                        boolean isSystem = (appInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                        CharSequence rawLabel = pm.getApplicationLabel(appInfo);
                        String label = rawLabel != null ? rawLabel.toString().trim() : pkg;
                        if (label.isEmpty()) label = pkg;

                        boolean isPriorityComm = isRelevantCommunicationOrFinancePackage(lower);
                        boolean selected = hasSavedSelection
                            ? (savedMonitored != null && savedMonitored.contains(pkg))
                            : isPriorityComm;

                        JSObject obj = new JSObject();
                        obj.put("packageName", pkg);
                        obj.put("name", label);
                        obj.put("isSystem", isSystem);
                        obj.put("installed", true);
                        obj.put("selected", selected);
                        obj.put("category", detectAppCategory(lower, isSystem));
                        String iconBase64 = extractAppIconBase64(pm, appInfo);
                        if (!iconBase64.isEmpty()) {
                            obj.put("iconBase64", iconBase64);
                        }
                        appsArray.put(obj);
                    } catch (Throwable ignored) {
                    }
                }
            } catch (Throwable ignored) {
            }

            JSObject ret = new JSObject();
            ret.put("apps", appsArray);
            call.resolve(ret);
        });
    }

    @PluginMethod
    @SuppressLint("BatteryLife")
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        Context ctx = getContext();
        boolean alreadyIgnored = isBatteryIgnoredInternal();
        boolean opened = false;
        boolean usedFallback = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !alreadyIgnored) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                try {
                    Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(listIntent);
                    opened = true;
                    usedFallback = true;
                } catch (Exception ignored2) {
                    try {
                        Intent details = new Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + ctx.getPackageName())
                        );
                        details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(details);
                        opened = true;
                        usedFallback = true;
                    } catch (Exception ignored3) {
                        opened = false;
                    }
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("requested", opened || alreadyIgnored);
        ret.put("opened", opened);
        ret.put("ignored", isBatteryIgnoredInternal());
        ret.put("usedFallback", usedFallback);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        String target = "battery_optimization_settings";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(listIntent);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        if (!opened) {
            target = "app_details";
            try {
                Intent details = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(details);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("target", target);
        ret.put("ignored", isBatteryIgnoredInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppByPackage(PluginCall call) {
        String pkg = call.getString("packageName", "");
        PackageManager pm = getContext().getPackageManager();
        Intent launchIntent = pm.getLaunchIntentForPackage(pkg);
        boolean opened = false;
        if (launchIntent != null) {
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(launchIntent);
            opened = true;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void openZaloChat(PluginCall call) {
        String phone = call.getString("phone", "");
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://zalo.me/" + phone));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        JSObject ret = new JSObject();
        ret.put("opened", true);
        call.resolve(ret);
    }

    private String sanitizePhoneDigits(String raw) {
        if (raw == null) return "";
        String stripped = raw.replaceAll("[^0-9+]", "");
        if (stripped.isEmpty()) return "";
        if (stripped.startsWith("+")) {
            stripped = "+" + stripped.substring(1).replace("+", "");
        } else {
            stripped = stripped.replace("+", "");
        }
        String digitsOnly = stripped.replaceAll("[^0-9]", "");
        return digitsOnly.length() >= 8 ? stripped : "";
    }

    @PluginMethod
    public void findAndCallContact(PluginCall call) {
        String query = call.getString("query", "").trim();
        String fallbackPhone = call.getString("fallbackPhone", "");
        String matchedPhone = sanitizePhoneDigits(fallbackPhone);
        String matchedName = query;

        if (matchedPhone.isEmpty() && !query.isEmpty()
            && getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) {
            Cursor cursor = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER},
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ?",
                new String[]{"%" + query + "%"},
                null
            );
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String candPhone = sanitizePhoneDigits(cursor.getString(1));
                    if (!candPhone.isEmpty()) {
                        matchedName = cursor.getString(0);
                        matchedPhone = candPhone;
                        break;
                    }
                }
                cursor.close();
            }
        }

        boolean called = false;
        if (!matchedPhone.isEmpty()) {
            String action = getContext().checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
                ? Intent.ACTION_CALL
                : Intent.ACTION_DIAL;
            Intent intent = new Intent(action, Uri.parse("tel:" + matchedPhone));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            called = true;
        }

        JSObject ret = new JSObject();
        ret.put("called", called);
        ret.put("name", matchedName);
        ret.put("phone", matchedPhone);
        call.resolve(ret);
    }

    @PluginMethod
    public void sendSms(PluginCall call) {
        String phone = call.getString("phone", "");
        String message = call.getString("message", "");
        boolean sent = false;
        if (!phone.isEmpty() && getContext().checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED) {
            try {
                SmsManager smsManager = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? getContext().getSystemService(SmsManager.class)
                    : SmsManager.getDefault();
                if (smsManager != null) {
                    smsManager.sendTextMessage(phone, null, message, null, null);
                    sent = true;
                }
            } catch (Exception ignored) {
                sent = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("sent", sent);
        call.resolve(ret);
    }

    @PluginMethod
    public void getWakeAssistantStatus(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        call.resolve(AdaptiveVoiceDiagnosticProbe.toJSObject(getContext()));
    }

    @PluginMethod
    public void getVoiceDiagnosticProbe(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        call.resolve(AdaptiveVoiceDiagnosticProbe.toJSObject(getContext()));
    }

    @PluginMethod
    public void setWakeAssistantEnabled(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        String source = call.getString("source", "ui");
        boolean ok = AiForegroundService.setMasterWakeEnabled(getContext(), enabled, source);
        JSObject ret = AdaptiveVoiceDiagnosticProbe.toJSObject(getContext());
        ret.put("ok", ok);
        ret.put("active", AiForegroundService.wakeWordMasterEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void playNativeTing(PluginCall call) {
        boolean respectSetting = call.getBoolean("respectSetting", true);
        AudioCoordinator.getInstance(getContext()).playNativeTingChime(respectSetting, null);
        JSObject ret = new JSObject();
        ret.put("played", !respectSetting || AiForegroundService.tingSoundEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void startWakeWordService(PluginCall call) {
        boolean ok = AiForegroundService.setMasterWakeEnabled(getContext(), true, "startWakeWordService");
        JSObject ret = AdaptiveVoiceDiagnosticProbe.toJSObject(getContext());
        ret.put("active", ok && AiForegroundService.wakeWordMasterEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopWakeWordService(PluginCall call) {
        AiForegroundService.setMasterWakeEnabled(getContext(), false, "stopWakeWordService");
        JSObject ret = AdaptiveVoiceDiagnosticProbe.toJSObject(getContext());
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void getBluetoothStatus(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) {
                ret.put("supported", false);
                ret.put("enabled", false);
                ret.put("permissionGranted", false);
                call.resolve(ret);
                return;
            }
            boolean permGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
            boolean enabled = false;
            try {
                enabled = adapter.isEnabled();
            } catch (SecurityException se) {
                permGranted = false;
            }
            ret.put("supported", true);
            ret.put("enabled", enabled);
            ret.put("permissionGranted", permGranted);
            ret.put("requiresConnectPermission", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !permGranted);
        } catch (Exception e) {
            ret.put("supported", false);
            ret.put("enabled", false);
            ret.put("permissionGranted", false);
            ret.put("error", e.getMessage());
        }
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void requestEnableBluetooth(PluginCall call) {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) {
                JSObject ret = new JSObject();
                ret.put("supported", false);
                ret.put("enabled", false);
                ret.put("requested", false);
                ret.put("error", "Thiết bị không hỗ trợ Bluetooth.");
                call.resolve(ret);
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                Activity activity = getActivity();
                if (activity != null) {
                    ActivityCompat.requestPermissions(
                        activity,
                        new String[] { Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN },
                        4102
                    );
                }
                JSObject ret = new JSObject();
                ret.put("supported", true);
                ret.put("enabled", false);
                ret.put("requested", false);
                ret.put("permissionRequired", true);
                ret.put("error", "Vui lòng cấp quyền Thiết bị ở gần (Bluetooth) rồi thử lại.");
                call.resolve(ret);
                return;
            }
            if (adapter.isEnabled()) {
                JSObject ret = new JSObject();
                ret.put("supported", true);
                ret.put("enabled", true);
                ret.put("requested", false);
                call.resolve(ret);
                return;
            }
            // Official supported Android system dialog (never deprecated silent adapter.enable()).
            Intent enableIntent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
            startActivityForResult(call, enableIntent, "bluetoothEnableResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("supported", true);
            ret.put("enabled", false);
            ret.put("requested", false);
            ret.put("error", "Không mở được hộp thoại bật Bluetooth: " + e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void bluetoothEnableResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean enabled = false;
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            enabled = adapter != null && adapter.isEnabled();
        } catch (Exception ignored) {
            enabled = result != null && result.getResultCode() == Activity.RESULT_OK;
        }
        boolean cancelled = result != null && result.getResultCode() == Activity.RESULT_CANCELED && !enabled;
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("enabled", enabled);
        ret.put("requested", true);
        ret.put("cancelled", cancelled);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFirebaseAuthDiagnostics(PluginCall call) {
        JSObject ret = new JSObject();
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        ret.put("applicationId", pkg);
        boolean pluginClassPresent = false;
        try {
            Class.forName("io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin");
            pluginClassPresent = true;
        } catch (Throwable ignored) {
        }
        boolean pluginRegisteredInBridge = false;
        try {
            pluginRegisteredInBridge = getBridge() != null && getBridge().getPlugin("FirebaseAuthentication") != null;
        } catch (Throwable ignored) {
        }
        int googleAppIdRes = ctx.getResources().getIdentifier("google_app_id", "string", pkg);
        int webClientIdRes = ctx.getResources().getIdentifier("default_web_client_id", "string", pkg);
        int projectIdRes = ctx.getResources().getIdentifier("project_id", "string", pkg);
        String androidProjectId = projectIdRes != 0 ? ctx.getString(projectIdRes) : "";
        boolean firebaseInitialized = false;
        try {
            Class<?> firebaseAppCls = Class.forName("com.google.firebase.FirebaseApp");
            Object apps = firebaseAppCls.getMethod("getApps", Context.class).invoke(null, ctx);
            if (apps instanceof List && !((List<?>) apps).isEmpty()) {
                firebaseInitialized = true;
                if (androidProjectId == null || androidProjectId.trim().isEmpty()) {
                    Object defaultApp = ((List<?>) apps).get(0);
                    Object opts = defaultApp.getClass().getMethod("getOptions").invoke(defaultApp);
                    Object pid = opts.getClass().getMethod("getProjectId").invoke(opts);
                    if (pid != null) {
                        androidProjectId = String.valueOf(pid);
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        ret.put("pluginClassPresent", pluginClassPresent);
        ret.put("pluginRegisteredInBridge", pluginRegisteredInBridge);
        ret.put("googleServicesConfigured", googleAppIdRes != 0);
        ret.put("defaultWebClientIdPresent", webClientIdRes != 0);
        ret.put("firebaseAppInitialized", firebaseInitialized);
        ret.put("androidProjectId", androidProjectId != null ? androidProjectId : "");
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void scanBluetoothPrinters(PluginCall call) {
        JSArray devices = new JSArray();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                JSObject ret = new JSObject();
                ret.put("devices", devices);
                ret.put("permissionDenied", true);
                call.resolve(ret);
                return;
            }
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter != null && adapter.isEnabled()) {
                Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                if (bonded != null) {
                    for (BluetoothDevice device : bonded) {
                        JSObject obj = new JSObject();
                        obj.put("name", device.getName() != null ? device.getName() : "Bluetooth Printer");
                        obj.put("address", device.getAddress());
                        devices.put(obj);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("devices", devices);
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void printEscPos(PluginCall call) {
        String address = call.getString("address", "");
        String text = call.getString("text", "");
        if (address.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            ret.put("permissionDenied", true);
            call.resolve(ret);
            return;
        }
        BT_PRINT_EXECUTOR.execute(() -> {
            boolean printed = false;
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null) {
                    BluetoothDevice device = adapter.getRemoteDevice(address.trim());
                    socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    socket.connect();
                    OutputStream os = socket.getOutputStream();
                    os.write((text + "\n\n\n").getBytes(StandardCharsets.UTF_8));
                    os.flush();
                    printed = true;
                }
            } catch (Exception ignored) {
                printed = false;
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("printed", printed);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getCurrentGpsLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermissionCallback");
            return;
        }
        resolveNativeLocation(call);
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            resolveNativeLocation(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("permissionDenied", true);
            ret.put("message", "Chưa cấp quyền Vị trí (GPS) trong cài đặt ứng dụng.");
            call.resolve(ret);
        }
    }

    @SuppressLint("MissingPermission")
    private void resolveNativeLocation(PluginCall call) {
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("message", "Không tìm thấy dịch vụ định vị trên máy.");
                call.resolve(ret);
                return;
            }

            Location best = null;
            for (String provider : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    if (lm.isProviderEnabled(provider)) {
                        Location loc = lm.getLastKnownLocation(provider);
                        if (loc != null && (best == null || loc.getTime() > best.getTime())) {
                            best = loc;
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            if (best != null && (System.currentTimeMillis() - best.getTime()) < 180000L) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("lat", best.getLatitude());
                ret.put("lon", best.getLongitude());
                ret.put("accuracy", best.getAccuracy());
                call.resolve(ret);
                return;
            }

            final boolean[] settled = new boolean[]{false};
            final Handler handler = new Handler(Looper.getMainLooper());
            final Location fallbackLoc = best;
            final LocationListener listener = new LocationListener() {
                @Override
                public void onLocationChanged(Location location) {
                    if (settled[0]) return;
                    settled[0] = true;
                    try {
                        lm.removeUpdates(this);
                    } catch (Exception ignored) {
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("lat", location.getLatitude());
                    ret.put("lon", location.getLongitude());
                    ret.put("accuracy", location.getAccuracy());
                    call.resolve(ret);
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String provider) {}

                @Override
                public void onProviderDisabled(String provider) {}
            };

            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }

            handler.postDelayed(() -> {
                if (settled[0]) return;
                settled[0] = true;
                try {
                    lm.removeUpdates(listener);
                } catch (Exception ignored) {
                }
                JSObject ret = new JSObject();
                if (fallbackLoc != null) {
                    ret.put("ok", true);
                    ret.put("lat", fallbackLoc.getLatitude());
                    ret.put("lon", fallbackLoc.getLongitude());
                    ret.put("accuracy", fallbackLoc.getAccuracy());
                } else {
                    ret.put("ok", false);
                    ret.put("message", "GPS chưa bắt được tín hiệu, anh kiểm tra Vị trí/Location đang bật nhé.");
                }
                call.resolve(ret);
            }, 6000);
        } catch (Exception ex) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("message", "Không thể đọc tọa độ GPS trên thiết bị.");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void isGpsEnabled(PluginCall call) {
        boolean enabled = false;
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm != null) {
                enabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                    || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void openGoogleMapsDirections(PluginCall call) {
        Double originLat = call.getDouble("originLat");
        Double originLon = call.getDouble("originLon");
        String originQuery = call.getString("originQuery", "");
        Double destLat = call.getDouble("destLat");
        Double destLon = call.getDouble("destLon");
        String destQuery = call.getString("destQuery", "");
        String travelMode = call.getString("travelMode", "driving");
        String explicitUrl = call.getString("url", "");

        String urlMode = "driving";
        if ("bike".equals(travelMode) || "bicycling".equals(travelMode)) {
            urlMode = "bicycling";
        } else if ("foot".equals(travelMode) || "walking".equals(travelMode)) {
            urlMode = "walking";
        }

        String dirUrlStr = (explicitUrl != null && explicitUrl.startsWith("https://"))
            ? explicitUrl
            : null;
        if (dirUrlStr == null) {
            String target = (destLat != null && destLon != null)
                ? (destLat + "," + destLon)
                : Uri.encode(destQuery != null ? destQuery : "");
            String originPart = "";
            if (originLat != null && originLon != null) {
                originPart = "&origin=" + originLat + "," + originLon;
            } else if (originQuery != null && !originQuery.trim().isEmpty()) {
                originPart = "&origin=" + Uri.encode(originQuery.trim());
            }
            dirUrlStr = "https://www.google.com/maps/dir/?api=1"
                + originPart
                + "&destination=" + target
                + "&travelmode=" + urlMode;
        }

        boolean opened = false;
        Uri dirUri = Uri.parse(dirUrlStr);
        PackageManager pm = getContext().getPackageManager();
        try {
            Intent mapIntent = new Intent(Intent.ACTION_VIEW, dirUri);
            mapIntent.setPackage("com.google.android.apps.maps");
            mapIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (mapIntent.resolveActivity(pm) != null) {
                getContext().startActivity(mapIntent);
                opened = true;
            }
        } catch (Exception ignored) {
            opened = false;
        }

        if (!opened) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, dirUri);
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (viewIntent.resolveActivity(pm) != null) {
                    getContext().startActivity(viewIntent);
                    opened = true;
                }
            } catch (Exception ignored) {
                opened = false;
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("url", dirUrlStr);
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        boolean opened = false;
        if (rawUrl.startsWith("https://")) {
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(browserIntent);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    private void emitSpeechStateEvent(
        String stage,
        long sessionId,
        int code,
        String text,
        String message
    ) {
        emitSpeechStateEvent(stage, sessionId, code, text, message, false);
    }

    private void emitSpeechStateEvent(
        String stage,
        long sessionId,
        int code,
        String text,
        String message,
        boolean unavailable
    ) {
        try {
            JSObject data = new JSObject();
            data.put("stage", stage);
            data.put("sessionId", sessionId);
            data.put("timestamp", System.currentTimeMillis());
            data.put("code", code);
            if (unavailable) {
                data.put("unavailable", true);
            }
            if (text != null) {
                data.put("text", text);
            }
            if (message != null && !message.isEmpty()) {
                data.put("message", message);
            }
            notifyListeners("nativeSpeechState", data);
        } catch (Throwable ignored) {
        }
    }

    @PluginMethod
    public void startNativeSpeechRecognition(PluginCall call) {
        if (getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            emitSpeechStateEvent("permission", speechSessionSeq.get(), 0, "", "Đang xin quyền micro");
            requestPermissionForAlias("microphone", call, "speechMicPermissionCallback");
            return;
        }
        startNativeSpeechInternal(call);
    }

    @PermissionCallback
    private void speechMicPermissionCallback(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        emitPermissionsMayHaveChanged();
        emitSpeechStateEvent(
            "permission",
            speechSessionSeq.get(),
            granted ? 0 : SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS,
            "",
            granted ? "Đã cấp quyền micro" : "Người dùng từ chối quyền micro"
        );
        if (granted) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
            startNativeSpeechInternal(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("permissionDenied", true);
            ret.put("errorMessage", "Ứng dụng chưa được cấp quyền sử dụng Micro.");
            call.resolve(ret);
        }
    }

    private void startNativeSpeechInternal(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            String unavailableMsg = "Thiết bị chưa cài hoặc chưa bật dịch vụ nhận diện giọng nói Google/Hệ thống.";
            long failedSid = speechSessionSeq.incrementAndGet();
            emitSpeechStateEvent("error", failedSid, SpeechRecognizer.ERROR_CLIENT, "", unavailableMsg, true);
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("unavailable", true);
            ret.put("sessionId", failedSid);
            ret.put("errorMessage", unavailableMsg);
            call.resolve(ret);
            return;
        }

        final long bridgeSid = speechSessionSeq.incrementAndGet();
        emitSpeechStateEvent("mic_started", bridgeSid, 0, "", "Đang mở Micro nhận diện giọng nói");
        AiForegroundService.setWakeListenerPaused(true);
        AudioCoordinator.getInstance(getContext()).startCommandRecognition(new AudioCoordinator.CommandSpeechCallback() {
            private boolean isStaleSession() {
                return speechSessionSeq.get() != bridgeSid;
            }

            @Override
            public void onReady() {
                if (isStaleSession()) return;
                isSpeechActive = true;
                emitSpeechStateEvent("started", bridgeSid, 0, "", "Micro sẵn sàng lắng nghe");
            }

            @Override
            public void onAudioReceived() {
                if (isStaleSession()) return;
                emitSpeechStateEvent("audio_received", bridgeSid, 0, "", "Đã nhận tín hiệu âm thanh micro");
            }

            @Override
            public void onPartial(String text) {
                if (isStaleSession()) return;
                String safeText = text != null ? text : "";
                JSObject data = new JSObject();
                data.put("sessionId", bridgeSid);
                data.put("text", safeText);
                data.put("isFinal", false);
                data.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechResult", data);
                emitSpeechStateEvent("partial", bridgeSid, 0, safeText, "");
            }

            @Override
            public void onResult(String text) {
                if (isStaleSession()) return;
                isSpeechActive = false;
                if (!FloatingBubbleService.isSessionActive()) {
                    AiForegroundService.setWakeListenerPaused(false);
                }
                String safeText = text != null ? text : "";
                JSObject data = new JSObject();
                data.put("sessionId", bridgeSid);
                data.put("text", safeText);
                data.put("isFinal", true);
                data.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechResult", data);
                emitSpeechStateEvent("final", bridgeSid, 0, safeText, "");
                notifyListeners("nativeSpeechEnd", new JSObject());
            }

            @Override
            public void onError(int errorCode) {
                if (isStaleSession()) return;
                isSpeechActive = false;
                if (!FloatingBubbleService.isSessionActive()) {
                    AiForegroundService.setWakeListenerPaused(false);
                }
                JSObject err = new JSObject();
                err.put("sessionId", bridgeSid);
                err.put("code", errorCode);
                err.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechError", err);
                emitSpeechStateEvent("error", bridgeSid, errorCode, "", "SpeechRecognizer error code " + errorCode);
            }

            @Override
            public void onEnded() {
                // Emitted already in onResult
            }
        });

        isSpeechActive = true;
        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("sessionId", bridgeSid);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeSpeechRecognition(PluginCall call) {
        long sid = speechSessionSeq.get();
        speechSessionSeq.incrementAndGet();
        boolean wasActive = isSpeechActive;
        isSpeechActive = false;
        AudioCoordinator.getInstance(getContext()).stopCommandRecognition();
        if (!FloatingBubbleService.isSessionActive()) {
            AiForegroundService.setWakeListenerPaused(false);
        }
        if (wasActive) {
            emitSpeechStateEvent("stopped", sid, 0, "", "Đã dừng phiên nghe");
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    private static final String API_VAULT_PREFS = "vl_secure_api_vault";
    private static final String API_VAULT_KEY = "api_slots_enc";
    private static final String ANDROID_KEY_ALIAS = "ViLuongApiVaultAesKey";

    private SecretKey getOrCreateVaultSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ANDROID_KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(ANDROID_KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            ANDROID_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    @PluginMethod
    public void saveSecureApiKeys(PluginCall call) {
        String payload = call.getString("payload", "");
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        boolean encrypted = false;
        try {
            SecretKey key = getOrCreateVaultSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] cipherBytes = cipher.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[1 + iv.length + cipherBytes.length];
            combined[0] = (byte) iv.length;
            System.arraycopy(iv, 0, combined, 1, iv.length);
            System.arraycopy(cipherBytes, 0, combined, 1 + iv.length, cipherBytes.length);
            String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
            prefs.edit().putString(API_VAULT_KEY, encoded).putBoolean("is_enc", true).apply();
            encrypted = true;
        } catch (Exception ignored) {
            prefs.edit().putString(API_VAULT_KEY, payload).putBoolean("is_enc", false).apply();
        }
        JSObject ret = new JSObject();
        ret.put("saved", true);
        ret.put("encrypted", encrypted);
        call.resolve(ret);
    }

    @PluginMethod
    public void loadSecureApiKeys(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(API_VAULT_KEY, "");
        boolean isEnc = prefs.getBoolean("is_enc", false);
        String resultPayload = "";
        if (raw != null && !raw.isEmpty()) {
            if (!isEnc) {
                resultPayload = raw;
            } else {
                try {
                    byte[] combined = Base64.decode(raw, Base64.NO_WRAP);
                    int ivLen = combined[0] & 0xFF;
                    byte[] iv = new byte[ivLen];
                    byte[] cipherBytes = new byte[combined.length - 1 - ivLen];
                    System.arraycopy(combined, 1, iv, 0, ivLen);
                    System.arraycopy(combined, 1 + ivLen, cipherBytes, 0, cipherBytes.length);
                    SecretKey key = getOrCreateVaultSecretKey();
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                    byte[] plain = cipher.doFinal(cipherBytes);
                    resultPayload = new String(plain, StandardCharsets.UTF_8);
                } catch (Exception ignored) {
                    resultPayload = "";
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("payload", resultPayload);
        ret.put("encrypted", isEnc);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearSecureApiKeys(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAddQuickSettingsTile(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                android.app.StatusBarManager sbm = getContext().getSystemService(android.app.StatusBarManager.class);
                if (sbm != null) {
                    ComponentName tileComponent = new ComponentName(getContext(), QuickAssistantTileService.class);
                    android.graphics.drawable.Icon tileIcon = android.graphics.drawable.Icon.createWithResource(
                        getContext(),
                        android.R.drawable.ic_btn_speak_now
                    );
                    sbm.requestAddTileService(
                        tileComponent,
                        getContext().getString(R.string.quick_tile_label),
                        tileIcon,
                        getContext().getMainExecutor(),
                        resultCode -> {
                            JSObject ret = new JSObject();
                            ret.put("requested", true);
                            ret.put("message", "Đã gửi yêu cầu ghim ô OK Trợ lý AI vào thanh Quick Settings Android.");
                            call.resolve(ret);
                        }
                    );
                    return;
                }
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("requested", false);
        ret.put("message", "Anh kéo thanh thông báo Android từ trên xuống, bấm Sửa (cây bút) và kéo ô OK Trợ lý AI lên nhé.");
        call.resolve(ret);
    }

    @PluginMethod
    public void replayLastNotificationTenTimes(PluginCall call) {
        String fallbackText = call.getString("fallbackText", "");
        NotificationReaderService.replayLastNotificationTenTimes(getContext(), fallbackText);
        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncNotificationTtsConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        int rawVolume = call.getInt("volume", 90);
        int clampedVolume = Math.max(0, Math.min(100, rawVolume));
        String persona = call.getString("persona", "gentle_girl");
        Float speechRateObj = call.getFloat("speechRate");
        float speechRate = speechRateObj != null ? speechRateObj : 1.0f;
        boolean shareRateWithNotifications = call.getBoolean("shareSpeechRateWithNotifications", true);
        boolean readDuringDnd = call.getBoolean("readDuringDnd", false);
        String readMode = call.getString("readMode", "selected");
        NotificationReaderService.saveTtsConfig(
            getContext(),
            enabled,
            clampedVolume,
            persona,
            speechRate,
            shareRateWithNotifications,
            readDuringDnd,
            readMode
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("volume", clampedVolume);
        ret.put("dndActive", NotificationReaderService.isDeviceInDoNotDisturb(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getNotificationTtsConfig(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean hasSavedConfig = prefs.contains(NotificationReaderService.KEY_TTS_VOLUME);
        int volume = Math.max(0, Math.min(100, prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90)));
        boolean enabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
        String persona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
        float speechRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
        boolean shareRate = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
        boolean readDuringDnd = prefs.getBoolean(NotificationReaderService.KEY_READ_DURING_DND, false);
        String readMode = prefs.getString(NotificationReaderService.KEY_READ_MODE, "selected");

        JSObject ret = new JSObject();
        ret.put("hasSavedConfig", hasSavedConfig);
        ret.put("volume", volume);
        ret.put("enabled", enabled);
        ret.put("persona", persona != null ? persona : "gentle_girl");
        ret.put("speechRate", speechRate);
        ret.put("shareSpeechRateWithNotifications", shareRate);
        ret.put("readDuringDnd", readDuringDnd);
        ret.put("readMode", readMode != null ? readMode : "selected");
        call.resolve(ret);
    }

    @PluginMethod
    public void getRecentNativeNotifications(PluginCall call) {
        List<org.json.JSONObject> stored = NotificationReaderService.getStoredRecentNotifications(getContext());
        JSArray arr = new JSArray();
        for (org.json.JSONObject item : stored) {
            try {
                JSObject jsItem = new JSObject();
                jsItem.put("uniqueKey", item.optString("uniqueKey", ""));
                jsItem.put("notifId", item.optInt("notifId", 0));
                jsItem.put("postTime", item.optLong("postTime", 0L));
                jsItem.put("packageName", item.optString("packageName", ""));
                jsItem.put("appName", item.optString("appName", ""));
                jsItem.put("sender", item.optString("sender", ""));
                jsItem.put("message", item.optString("message", ""));
                jsItem.put("logLine", item.optString("logLine", ""));
                jsItem.put("timestamp", item.optLong("timestamp", 0L));
                arr.put(jsItem);
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("items", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void speakNativeTts(PluginCall call) {
        String text = call.getString("text", "");
        boolean interruptCurrent = call.getBoolean("interrupt", true);
        String token = call.getString("token", "");
        Integer volumeObj = call.getInt("volume");
        String persona = call.getString("persona", null);
        Float speechRateObj = call.getFloat("speechRate");

        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        if (volumeObj != null || persona != null || speechRateObj != null) {
            SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean enabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
            int targetVol = volumeObj != null
                ? Math.max(0, Math.min(100, volumeObj))
                : coordinator.getConfiguredVolumePercent();
            String targetPersona = persona != null
                ? persona
                : prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
            float targetRate = speechRateObj != null
                ? speechRateObj
                : prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
            boolean shareRate = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
            boolean readDuringDnd = prefs.getBoolean(NotificationReaderService.KEY_READ_DURING_DND, false);
            NotificationReaderService.saveTtsConfig(
                getContext(),
                enabled,
                targetVol,
                targetPersona,
                targetRate,
                shareRate,
                readDuringDnd
            );
        }

        String trimmed = text != null ? text.trim() : "";
        if (!trimmed.isEmpty()) {
            coordinator.enqueueAssistantSpeech(trimmed, interruptCurrent, token, null);
        }
        JSObject ret = new JSObject();
        ret.put("spoken", !trimmed.isEmpty());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeSpeech(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopAllTts();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNotificationSpeechOnly(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopNotificationTtsOnly();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopAssistantSpeechOnly(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopAssistantTtsOnly();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setNotificationPlaybackPaused(PluginCall call) {
        boolean paused = call.getBoolean("paused", false);
        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        if (paused) {
            coordinator.pauseNotificationTts();
        } else {
            coordinator.resumeNotificationTts();
        }
        JSObject ret = new JSObject();
        ret.put("paused", paused);
        call.resolve(ret);
    }

    @PluginMethod
    public void setJsTtsSpeaking(PluginCall call) {
        boolean speaking = call.getBoolean("speaking", false);
        AudioCoordinator.getInstance(getContext()).setJsTtsSpeaking(speaking);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAudioCoordinatorState(PluginCall call) {
        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        JSObject ret = new JSObject();
        ret.put("audioState", coordinator.getAudioState().name());
        ret.put("micMode", coordinator.getMicMode().name());
        ret.put("commandMicBusy", coordinator.isCommandMicBusy());
        ret.put("nativeTtsSpeaking", coordinator.isNativeTtsSpeaking());
        ret.put("jsTtsSpeaking", coordinator.isJsTtsSpeaking());
        ret.put("ttsReady", coordinator.isTtsReady());
        ret.put("lastTtsError", coordinator.getLastTtsError());
        ret.put("notificationQueueSize", coordinator.getNotificationQueueSize());
        ret.put("assistantQueueSize", coordinator.getAssistantQueueSize());
        ret.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());
        call.resolve(ret);
    }

    @PluginMethod
    public void resolveYouTubeTrack(PluginCall call) {
        final String query = call.getString("query", "").trim();
        final int limit = Math.max(1, Math.min(8, call.getInt("limit", 5)));
        if (query.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("items", new JSArray());
            ret.put("error", "Thiếu tên bài hát hoặc video để tìm trên YouTube.");
            call.resolve(ret);
            return;
        }

        BG_IO_EXECUTOR.execute(() -> {
            JSArray items = new JSArray();
            String errorMsg = "";
            HttpURLConnection conn = null;
            try {
                String encoded = URLEncoder.encode(query, "UTF-8");
                URL url = new URL("https://www.youtube.com/results?search_query=" + encoded + "&sp=EgIQAQ%253D%253D");
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(7000);
                conn.setReadTimeout(8000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
                );
                conn.setRequestProperty("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7");

                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                    )) {
                        String line;
                        int maxChars = 900_000;
                        while ((line = br.readLine()) != null && sb.length() < maxChars) {
                            sb.append(line).append('\n');
                        }
                    }
                    String html = sb.toString();
                    items = parseYouTubeSearchHtml(html, limit);
                    if (items.length() == 0) {
                        errorMsg = "Không trích xuất được videoId từ kết quả tìm kiếm YouTube.";
                    }
                } else {
                    errorMsg = "YouTube trả về mã HTTP " + code;
                }
            } catch (Exception e) {
                errorMsg = "Không kết nối được YouTube từ thiết bị: " + (e.getMessage() != null ? e.getMessage() : "timeout");
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("ok", items.length() > 0);
            ret.put("items", items);
            if (!errorMsg.isEmpty()) {
                ret.put("error", errorMsg);
            }
            call.resolve(ret);
        });
    }

    private JSArray parseYouTubeSearchHtml(String html, int limit) {
        JSArray out = new JSArray();
        if (html == null || html.isEmpty()) return out;
        Set<String> seenIds = new HashSet<>();

        // Primary extraction: walk balanced ytInitialData JSON block
        try {
            String[] markers = new String[]{"var ytInitialData = ", "window[\"ytInitialData\"] = "};
            String jsonStr = null;
            for (String marker : markers) {
                int idx = html.indexOf(marker);
                if (idx >= 0) {
                    int start = html.indexOf('{', idx + marker.length());
                    if (start >= 0) {
                        int end = findBalancedJsonEnd(html, start);
                        if (end > start) {
                            jsonStr = html.substring(start, end + 1);
                            break;
                        }
                    }
                }
            }
            if (jsonStr != null) {
                JSONObject root = new JSONObject(jsonStr);
                collectVideoRenderersFromJson(root, out, seenIds, limit);
            }
        } catch (Exception ignored) {
        }

        // Secondary fallback regex if ytInitialData structure varied
        if (out.length() == 0) {
            try {
                Pattern p = Pattern.compile("\"videoRenderer\":\\{\"videoId\":\"([a-zA-Z0-9_-]{11})\".*?\"title\":\\{\"runs\":\\[\\{\"text\":\"((?:\\\\.|[^\"\\\\])*)\"");
                Matcher m = p.matcher(html);
                while (m.find() && out.length() < limit) {
                    String vid = m.group(1);
                    String rawTitle = m.group(2);
                    if (vid == null || seenIds.contains(vid)) continue;
                    seenIds.add(vid);
                    String cleanTitle = rawTitle != null
                        ? rawTitle.replace("\\\"", "\"").replace("\\u0026", "&").replace("\\\\", "\\")
                        : vid;
                    JSObject item = new JSObject();
                    item.put("videoId", vid);
                    item.put("title", cleanTitle);
                    item.put("artist", "YouTube");
                    item.put("thumbnailUrl", "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg");
                    item.put("externalUrl", "https://www.youtube.com/watch?v=" + vid);
                    out.put(item);
                }
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private int findBalancedJsonEnd(String src, int openIdx) {
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        int len = src.length();
        for (int i = openIdx; i < len; i++) {
            char c = src.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (inString) {
                if (c == '\\') escaped = true;
                else if (c == '"') inString = false;
                continue;
            }
            if (c == '"') {
                inString = true;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) return i;
            }
        }
        return -1;
    }

    private void collectVideoRenderersFromJson(Object node, JSArray out, Set<String> seenIds, int limit) {
        if (node == null || out.length() >= limit) return;
        if (node instanceof JSONObject) {
            JSONObject obj = (JSONObject) node;
            JSONObject vr = obj.optJSONObject("videoRenderer");
            if (vr != null) {
                String videoId = vr.optString("videoId", "").trim();
                if (videoId.length() == 11 && !seenIds.contains(videoId)) {
                    String title = "";
                    JSONObject titleObj = vr.optJSONObject("title");
                    if (titleObj != null) {
                        JSONArray runs = titleObj.optJSONArray("runs");
                        if (runs != null && runs.length() > 0) {
                            title = runs.optJSONObject(0) != null ? runs.optJSONObject(0).optString("text", "") : "";
                        }
                        if (title.isEmpty()) {
                            title = titleObj.optString("simpleText", "");
                        }
                    }
                    String channel = "YouTube";
                    JSONObject ownerObj = vr.optJSONObject("ownerText");
                    if (ownerObj != null) {
                        JSONArray runs = ownerObj.optJSONArray("runs");
                        if (runs != null && runs.length() > 0 && runs.optJSONObject(0) != null) {
                            channel = runs.optJSONObject(0).optString("text", "YouTube");
                        }
                    }
                    String thumbUrl = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
                    JSONObject thumbObj = vr.optJSONObject("thumbnail");
                    if (thumbObj != null) {
                        JSONArray thumbs = thumbObj.optJSONArray("thumbnails");
                        if (thumbs != null && thumbs.length() > 0) {
                            JSONObject lastThumb = thumbs.optJSONObject(thumbs.length() - 1);
                            if (lastThumb != null && !lastThumb.optString("url", "").isEmpty()) {
                                thumbUrl = lastThumb.optString("url");
                            }
                        }
                    }
                    seenIds.add(videoId);
                    JSObject item = new JSObject();
                    item.put("videoId", videoId);
                    item.put("title", title.isEmpty() ? videoId : title);
                    item.put("artist", channel);
                    item.put("thumbnailUrl", thumbUrl);
                    item.put("externalUrl", "https://www.youtube.com/watch?v=" + videoId);
                    out.put(item);
                }
            }
            JSONArray names = obj.names();
            if (names != null) {
                for (int i = 0; i < names.length() && out.length() < limit; i++) {
                    String key = names.optString(i);
                    collectVideoRenderersFromJson(obj.opt(key), out, seenIds, limit);
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length() && out.length() < limit; i++) {
                collectVideoRenderersFromJson(arr.opt(i), out, seenIds, limit);
            }
        }
    }

    @PluginMethod
    public void openYouTubeMedia(PluginCall call) {
        String videoId = call.getString("videoId", "").trim();
        String query = call.getString("query", "").trim();
        String fallbackUrl = call.getString("url", "").trim();
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        boolean opened = false;
        String method = "none";

        if (!videoId.isEmpty()) {
            try {
                Intent appIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:" + videoId));
                appIntent.setPackage("com.google.android.youtube");
                appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (appIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(appIntent);
                    opened = true;
                    method = "youtube_app_video";
                }
            } catch (Exception ignored) {
            }
            if (!opened) {
                try {
                    Intent webIntent = new Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://www.youtube.com/watch?v=" + videoId)
                    );
                    webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(webIntent);
                    opened = true;
                    method = "youtube_web_video";
                } catch (Exception ignored) {
                }
            }
        }

        if (!opened && !query.isEmpty()) {
            try {
                Intent ytSearchIntent = new Intent(Intent.ACTION_SEARCH);
                ytSearchIntent.setPackage("com.google.android.youtube");
                ytSearchIntent.putExtra("query", query);
                ytSearchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (ytSearchIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(ytSearchIntent);
                    opened = true;
                    method = "youtube_app_search";
                }
            } catch (Exception ignored) {
            }
        }

        if (!opened) {
            String targetUrl = !fallbackUrl.isEmpty()
                ? fallbackUrl
                : ("https://www.youtube.com/results?search_query=" + Uri.encode(query));
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(browserIntent);
                opened = true;
                method = "browser_search";
            } catch (Exception ignored) {
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("method", method);
        call.resolve(ret);
    }

    private boolean isRoleAssistantHeldInternal() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private String readSecureSettingSafe(String key) {
        try {
            String val = Settings.Secure.getString(getContext().getContentResolver(), key);
            return val != null ? val : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private boolean isDefaultAssistantHeldInternal() {
        if (isRoleAssistantHeldInternal()) {
            return true;
        }
        String pkg = getContext().getPackageName();
        String assistant = readSecureSettingSafe("assistant");
        String voiceInteraction = readSecureSettingSafe("voice_interaction_service");
        return assistant.contains(pkg) || voiceInteraction.contains(pkg);
    }

    private boolean isHonorOrHuaweiDevice() {
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.ROOT) : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(Locale.ROOT) : "";
        return manufacturer.contains("honor")
            || manufacturer.contains("huawei")
            || brand.contains("honor")
            || brand.contains("huawei");
    }

    @PluginMethod
    public void isDefaultAssistant(PluginCall call) {
        boolean roleAvailable = false;
        boolean roleHeld = isRoleAssistantHeldInternal();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                roleAvailable = rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT);
            } catch (Exception ignored) {
            }
        }
        String assistantSetting = readSecureSettingSafe("assistant");
        String voiceInteractionSetting = readSecureSettingSafe("voice_interaction_service");
        boolean micGranted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

        JSObject ret = new JSObject();
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        ret.put("roleAvailable", roleAvailable);
        ret.put("roleHeld", roleHeld);
        ret.put("assistantSetting", assistantSetting);
        ret.put("voiceInteractionSetting", voiceInteractionSetting);
        ret.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        ret.put("brand", Build.BRAND != null ? Build.BRAND : "");
        ret.put("model", Build.MODEL != null ? Build.MODEL : "");
        ret.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("isHonorOrHuawei", isHonorOrHuaweiDevice());
        ret.put("micGranted", micGranted);
        ret.put("batteryIgnored", isBatteryIgnoredInternal());
        ret.put("overlayGranted", isOverlayGrantedInternal());
        ret.put("notificationListenerEnabled", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    private boolean tryOpenVoiceInputOrDefaultAppsSettings() {
        Context ctx = getContext();
        String[] actions = new String[]{
            Settings.ACTION_VOICE_INPUT_SETTINGS,
            Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS
        };
        for (String action : actions) {
            try {
                Intent intent = new Intent(action);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        try {
            Intent details = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + ctx.getPackageName())
            );
            details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(details);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void requestDefaultAssistantRole(PluginCall call) {
        if (isDefaultAssistantHeldInternal()) {
            JSObject ret = new JSObject();
            ret.put("isDefault", true);
            ret.put("opened", false);
            ret.put("alreadyDefault", true);
            call.resolve(ret);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) {
                    Intent roleIntent = rm.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT);
                    startActivityForResult(call, roleIntent, "defaultAssistantRoleCallback");
                    return;
                }
            } catch (Exception ignored) {
            }
        }

        boolean opened = tryOpenVoiceInputOrDefaultAppsSettings();
        JSObject ret = new JSObject();
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        ret.put("opened", opened);
        ret.put("usedSettingsScreen", true);
        call.resolve(ret);
    }

    @ActivityCallback
    private void defaultAssistantRoleCallback(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean nowDefault = isDefaultAssistantHeldInternal();
        JSObject ret = new JSObject();
        ret.put("isDefault", nowDefault);
        ret.put("opened", true);
        ret.put("cancelled", !nowDefault);
        call.resolve(ret);
    }

    @PluginMethod
    public void openDefaultAssistantSettings(PluginCall call) {
        boolean opened = tryOpenVoiceInputOrDefaultAppsSettings();
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openHonorBackgroundSettings(PluginCall call) {
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        String[][] oemTargets = new String[][]{
            {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.hihonor.systemmanager", "com.hihonor.systemmanager.appcontrol.activity.StartupAppControlActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"}
        };
        for (String[] pair : oemTargets) {
            try {
                Intent intent = new Intent();
                intent.setComponent(new ComponentName(pair[0], pair[1]));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(pm) != null) {
                    ctx.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("opened", true);
                    ret.put("target", pair[1]);
                    call.resolve(ret);
                    return;
                }
            } catch (Exception ignored) {
            }
        }

        boolean opened = false;
        String fallbackTarget = "battery_optimization_settings";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent batIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                batIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (batIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(batIntent);
                    opened = true;
                }
            } catch (Exception ignored) {
            }
        }
        if (!opened) {
            fallbackTarget = "app_details";
            try {
                Intent appDetails = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                appDetails.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(appDetails);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("target", fallbackTarget);
        call.resolve(ret);
    }

    public static void emitEmbeddedBrowserEvent(JSObject payload) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null && payload != null) {
            try {
                inst.notifyListeners("embeddedBrowserEvent", payload);
            } catch (Throwable ignored) {
            }
        }
    }

    @PluginMethod
    public void openEmbeddedBrowser(PluginCall call) {
        String url = call.getString("url", "");
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = call.getInt("width", 0);
        int height = call.getInt("height", 0);
        boolean opened = EmbeddedBrowserManager.getInstance().open(getActivity(), url, x, y, width, height);
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void setEmbeddedBrowserBounds(PluginCall call) {
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = call.getInt("width", 0);
        int height = call.getInt("height", 0);
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        EmbeddedBrowserManager.getInstance().setBounds(x, y, width, height, visible);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void goBackEmbeddedBrowser(PluginCall call) {
        boolean navigated = EmbeddedBrowserManager.getInstance().goBackSyncState();
        JSObject ret = new JSObject();
        ret.put("navigated", navigated);
        call.resolve(ret);
    }

    @PluginMethod
    public void goForwardEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().goForward();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void reloadEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().reload();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void closeEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().close();
        JSObject ret = new JSObject();
        ret.put("closed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void pauseEmbeddedBrowserMedia(PluginCall call) {
        EmbeddedBrowserManager.getInstance().pauseEmbeddedMedia();
        JSObject ret = new JSObject();
        ret.put("paused", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openOfficialAppOrWeb(PluginCall call) {
        String packageName = call.getString("packageName", "");
        String url = call.getString("url", "");
        boolean opened = EmbeddedBrowserManager.openOfficialAppOrWeb(getActivity(), packageName, url);
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void setSystemBarAppearance(PluginCall call) {
        String statusBarColor = call.getString("statusBarColor", "#EDE9FE");
        String navigationBarColor = call.getString("navigationBarColor", "#F0F9FF");
        boolean darkIcons = Boolean.TRUE.equals(call.getBoolean("darkIcons", true));
        Activity act = getActivity();
        if (act instanceof MainActivity) {
            ((MainActivity) act).applySystemBarAppearance(
                statusBarColor,
                navigationBarColor,
                darkIcons,
                true
            );
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateMediaPlaybackMetadata(PluginCall call) {
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String thumbnailUrl = call.getString("thumbnailUrl", "");
        double durationSec = call.getDouble("durationSec", 0.0);
        String sourceLabel = call.getString("sourceLabel", "Vĩ Lương Media");
        String channelKind = call.getString("channelKind", "music");
        boolean canPrev = Boolean.TRUE.equals(call.getBoolean("canPrev", false));
        boolean canNext = Boolean.TRUE.equals(call.getBoolean("canNext", false));

        long durationMs = durationSec > 0 ? Math.round(durationSec * 1000.0) : 0L;
        MediaPlaybackManager.getInstance(getContext()).updateMetadata(
            title,
            artist,
            thumbnailUrl,
            durationMs,
            sourceLabel,
            channelKind,
            canPrev,
            canNext
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateMediaPlaybackState(PluginCall call) {
        boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        double currentTimeSec = call.getDouble("currentTimeSec", 0.0);
        double durationSec = call.getDouble("durationSec", 0.0);
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));

        long posMs = currentTimeSec > 0 ? Math.round(currentTimeSec * 1000.0) : 0L;
        long durMs = durationSec > 0 ? Math.round(durationSec * 1000.0) : 0L;
        MediaPlaybackManager.getInstance(getContext()).updatePlaybackState(isPlaying, posMs, durMs, active);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearMediaPlaybackSession(PluginCall call) {
        MediaPlaybackManager.getInstance(getContext()).clearSession();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void showNativeNotification(PluginCall call) {
        String title = call.getString("title", "Vĩ Lương Business");
        String body = call.getString("body", "");
        String category = call.getString("category", "general");
        String targetTab = call.getString("targetTab", "overview");
        String key = call.getString("key", "");
        boolean posted = NotificationHelper.showNotification(
            getContext(),
            title,
            body,
            category,
            targetTab,
            key
        );
        JSObject ret = new JSObject();
        ret.put("posted", posted);
        call.resolve(ret);
    }

    @PluginMethod
    public void nativeFetchLottery(PluginCall call) {
        String rawRegion = call.getString("region", "mb").trim().toLowerCase(Locale.ROOT);
        final String region = rawRegion.contains("trung") || "mt".equals(rawRegion)
            ? "mt"
            : (rawRegion.contains("nam") || "mn".equals(rawRegion) ? "mn" : "mb");
        final String regionLabel = "mt".equals(region)
            ? "Miền Trung (XSMT)"
            : ("mn".equals(region) ? "Miền Nam (XSMN)" : "Miền Bắc (XSMB)");
        final String rssUrl = "mt".equals(region)
            ? "https://xskt.com.vn/rss-feed/mien-trung-xsmt.rss"
            : ("mn".equals(region)
                ? "https://xskt.com.vn/rss-feed/mien-nam-xsmn.rss"
                : "https://xskt.com.vn/rss-feed/mien-bac-xsmb.rss");
        final String pageUrl = "https://xskt.com.vn/xs" + region;

        BG_IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(rssUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(7000);
                conn.setReadTimeout(8000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", "ViLuongBusinessLottery/1.0");
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    JSObject err = new JSObject();
                    err.put("ok", false);
                    err.put("region", region);
                    err.put("regionLabel", regionLabel);
                    err.put("sourceUrl", pageUrl);
                    err.put("error", "Nguồn xổ số trả về HTTP " + code);
                    call.resolve(err);
                    return;
                }
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = br.readLine()) != null && sb.length() < 300_000) {
                        sb.append(line).append('\n');
                    }
                }
                String xml = sb.toString();
                Matcher itemM = Pattern.compile("<item>([\\s\\S]*?)</item>", Pattern.CASE_INSENSITIVE).matcher(xml);
                JSArray items = new JSArray();
                String firstTitle = "";
                String firstDesc = "";
                String firstLink = pageUrl;
                while (itemM.find() && items.length() < 14) {
                    String block = itemM.group(1);
                    String title = cleanXmlText(extractTag(block, "title"));
                    String link = cleanXmlText(extractTag(block, "link"));
                    String desc = cleanXmlText(extractTag(block, "description"));
                    String pub = cleanXmlText(extractTag(block, "pubDate"));
                    if (link.isEmpty()) link = pageUrl;
                    if (!title.isEmpty() || !desc.isEmpty()) {
                        if (items.length() == 0) {
                            firstTitle = title;
                            firstDesc = desc;
                            firstLink = link;
                        }
                        JSObject entry = new JSObject();
                        entry.put("title", title);
                        entry.put("link", link);
                        entry.put("description", desc);
                        entry.put("pubDate", pub);
                        items.put(entry);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", items.length() > 0);
                ret.put("region", region);
                ret.put("regionLabel", regionLabel);
                ret.put("title", firstTitle);
                ret.put("summaryText", firstDesc);
                ret.put("sourceUrl", firstLink);
                ret.put("items", items);
                if (items.length() == 0) {
                    ret.put("error", "Chưa thấy kết quả xổ số hôm nay từ nguồn công khai.");
                }
                call.resolve(ret);
            } catch (Exception e) {
                JSObject err = new JSObject();
                err.put("ok", false);
                err.put("region", region);
                err.put("regionLabel", regionLabel);
                err.put("sourceUrl", pageUrl);
                err.put("error", "Lỗi kết nối trang xổ số: " + (e.getMessage() != null ? e.getMessage() : "timeout"));
                call.resolve(err);
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    private String extractTag(String block, String tag) {
        if (block == null) return "";
        Matcher m = Pattern.compile("<" + tag + ">([\\s\\S]*?)</" + tag + ">", Pattern.CASE_INSENSITIVE).matcher(block);
        return m.find() ? m.group(1) : "";
    }

    private String cleanXmlText(String raw) {
        if (raw == null) return "";
        return raw
            .replaceAll("<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>", "$1")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replaceAll("<[^>]+>", " ")
            .replaceAll("\\s+", " ")
            .trim();
    }

    @PluginMethod
    public void nativeWebSearch(PluginCall call) {
        final String query = call.getString("query", "").trim();
        final int limit = Math.max(1, Math.min(12, call.getInt("limit", 8)));
        if (query.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("results", new JSArray());
            ret.put("error", "Thiếu từ khóa tìm kiếm.");
            call.resolve(ret);
            return;
        }

        BG_IO_EXECUTOR.execute(() -> {
            JSArray results = new JSArray();
            Set<String> seen = new HashSet<>();
            String summary = "";
            String errorMsg = "";

            // 1. Try Wikipedia VI opensearch + summary for concise overview
            try {
                String wikiUrl = "https://vi.wikipedia.org/w/api.php?action=opensearch&search="
                    + URLEncoder.encode(query, "UTF-8") + "&limit=1&namespace=0&format=json";
                String wikiJson = httpGetString(wikiUrl, 5000);
                if (wikiJson != null && !wikiJson.isEmpty()) {
                    JSONArray arr = new JSONArray(wikiJson);
                    JSONArray titles = arr.optJSONArray(1);
                    JSONArray urls = arr.optJSONArray(3);
                    if (titles != null && urls != null && titles.length() > 0 && urls.length() > 0) {
                        String wTitle = titles.optString(0, "");
                        String wLink = urls.optString(0, "");
                        if (!wTitle.isEmpty() && !wLink.isEmpty() && seen.add(wLink)) {
                            String sumJson = httpGetString(
                                "https://vi.wikipedia.org/api/rest_v1/page/summary/" + URLEncoder.encode(wTitle, "UTF-8"),
                                5000
                            );
                            if (sumJson != null && !sumJson.isEmpty()) {
                                JSONObject sj = new JSONObject(sumJson);
                                summary = sj.optString("extract", "").trim();
                                if (summary.length() > 360) summary = summary.substring(0, 360);
                            }
                            JSObject wItem = new JSObject();
                            wItem.put("title", wTitle + " — Wikipedia");
                            wItem.put("url", wLink);
                            wItem.put("domain", "vi.wikipedia.org");
                            wItem.put("snippet", summary);
                            wItem.put("sourcePlatform", "web");
                            results.put(wItem);
                        }
                    }
                }
            } catch (Exception ignored) {
            }

            // 2. Query DuckDuckGo HTML/Lite directly from device internet
            String[] ddgEndpoints;
            try {
                ddgEndpoints = new String[]{
                    "https://html.duckduckgo.com/html/?q=" + URLEncoder.encode(query, "UTF-8") + "&kl=vn-vi",
                    "https://lite.duckduckgo.com/lite/?q=" + URLEncoder.encode(query, "UTF-8")
                };
            } catch (Exception e) {
                ddgEndpoints = new String[0];
            }

            for (String endpoint : ddgEndpoints) {
                if (results.length() >= limit) break;
                try {
                    String html = httpGetString(endpoint, 7500);
                    if (html == null || html.isEmpty()) continue;
                    Matcher m = Pattern.compile(
                        "<a[^>]+class=\"[^\"]*(?:result__a|result-link)[^\"]*\"[^>]+href=\"([^\"]+)\"[^>]*>([\\s\\S]*?)</a>",
                        Pattern.CASE_INSENSITIVE
                    ).matcher(html);
                    while (m.find() && results.length() < limit) {
                        String href = m.group(1).replace("&amp;", "&").trim();
                        if (href.contains("uddg=")) {
                            try {
                                Uri u = Uri.parse(href.startsWith("//") ? "https:" + href : href);
                                String uddg = u.getQueryParameter("uddg");
                                if (uddg != null && !uddg.isEmpty()) href = uddg;
                            } catch (Exception ignored) {
                            }
                        }
                        if (href.startsWith("//")) href = "https:" + href;
                        if (!href.startsWith("http://") && !href.startsWith("https://")) continue;
                        try {
                            URL parsed = new URL(href);
                            String host = parsed.getHost() != null ? parsed.getHost().replaceFirst("^www\\.", "") : "";
                            if (host.isEmpty() || host.contains("duckduckgo.com") || !seen.add(parsed.toString())) continue;
                            String title = cleanXmlText(m.group(2));
                            if (title.isEmpty()) title = host;
                            if (title.length() > 140) title = title.substring(0, 140);
                            JSObject item = new JSObject();
                            item.put("title", title);
                            item.put("url", parsed.toString());
                            item.put("domain", host);
                            String lowerHost = host.toLowerCase(Locale.ROOT);
                            String plat = lowerHost.contains("shopee.vn") ? "shopee"
                                : lowerHost.contains("lazada.vn") ? "lazada"
                                : lowerHost.contains("tiktok.com") ? "tiktok"
                                : lowerHost.contains("sendo.vn") ? "sendo"
                                : (lowerHost.contains("youtube.com") || lowerHost.contains("youtu.be")) ? "youtube"
                                : "web";
                            item.put("sourcePlatform", plat);
                            results.put(item);
                            if (summary.isEmpty()) {
                                summary = title;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                } catch (Exception e) {
                    if (errorMsg.isEmpty() && e.getMessage() != null) {
                        errorMsg = e.getMessage();
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("ok", results.length() > 0);
            ret.put("summary", summary);
            ret.put("results", results);
            if (results.length() == 0 && !errorMsg.isEmpty()) {
                ret.put("error", errorMsg);
            }
            call.resolve(ret);
        });
    }

    private String httpGetString(String rawUrl, int timeoutMs) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(rawUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            );
            conn.setRequestProperty("Accept-Language", "vi-VN,vi;q=0.9,en;q=0.8");
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return "";
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
            )) {
                String line;
                while ((line = br.readLine()) != null && sb.length() < 450_000) {
                    sb.append(line).append('\n');
                }
            }
            return sb.toString();
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
        }
    }

    @PluginMethod
    public void printWifiEscPos(PluginCall call) {
        final String host = call.getString("host", "").trim();
        final int port = Math.max(1, Math.min(65535, call.getInt("port", 9100)));
        final String text = call.getString("text", "");
        if (host.isEmpty() || text.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            ret.put("error", "Thiếu địa chỉ IP máy in Wi-Fi hoặc nội dung in.");
            call.resolve(ret);
            return;
        }

        BT_PRINT_EXECUTOR.execute(() -> {
            Socket socket = null;
            try {
                socket = new Socket();
                socket.connect(new InetSocketAddress(host, port), 4500);
                socket.setSoTimeout(4500);
                OutputStream os = socket.getOutputStream();
                byte[] initCmd = new byte[]{0x1B, 0x40};
                byte[] bodyBytes = (text + "\n\n\n").getBytes(StandardCharsets.UTF_8);
                byte[] cutCmd = new byte[]{0x1D, 0x56, 0x41, 0x10};
                os.write(initCmd);
                os.write(bodyBytes);
                os.write(cutCmd);
                os.flush();

                JSObject ret = new JSObject();
                ret.put("printed", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("printed", false);
                ret.put("error", "Không kết nối được máy in Wi-Fi " + host + ":" + port + " (" + (e.getMessage() != null ? e.getMessage() : "timeout") + ")");
                call.resolve(ret);
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    @PluginMethod
    public void printDocumentWithAndroid(PluginCall call) {
        final String jobName = call.getString("title", "ViLuong_Document");
        final String mimeType = call.getString("mimeType", "text/html").toLowerCase(Locale.ROOT);
        final String base64Data = call.getString("base64Data", "");
        final String htmlContent = call.getString("htmlContent", "");

        Activity act = getActivity();
        if (act == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("error", "Không tìm thấy Activity để mở hộp thoại in Android.");
            call.resolve(ret);
            return;
        }

        act.runOnUiThread(() -> {
            try {
                PrintManager printManager = (PrintManager) act.getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    JSObject ret = new JSObject();
                    ret.put("started", false);
                    ret.put("error", "Thiết bị không hỗ trợ PrintManager.");
                    call.resolve(ret);
                    return;
                }

                if ("application/pdf".equals(mimeType) && !base64Data.isEmpty()) {
                    final byte[] pdfBytes = Base64.decode(base64Data, Base64.DEFAULT);
                    PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
                        @Override
                        public void onLayout(
                            PrintAttributes oldAttributes,
                            PrintAttributes newAttributes,
                            CancellationSignal cancellationSignal,
                            LayoutResultCallback callback,
                            Bundle extras
                        ) {
                            if (cancellationSignal.isCanceled()) {
                                callback.onLayoutCancelled();
                                return;
                            }
                            PrintDocumentInfo info = new PrintDocumentInfo.Builder(jobName)
                                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                                .build();
                            callback.onLayoutFinished(info, true);
                        }

                        @Override
                        public void onWrite(
                            PageRange[] pages,
                            ParcelFileDescriptor destination,
                            CancellationSignal cancellationSignal,
                            WriteResultCallback callback
                        ) {
                            try (FileOutputStream out = new FileOutputStream(destination.getFileDescriptor())) {
                                out.write(pdfBytes);
                                out.flush();
                                callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                            } catch (Exception e) {
                                callback.onWriteFailed(e.getMessage());
                            }
                        }
                    };
                    printManager.print(jobName, adapter, new PrintAttributes.Builder().build());
                    JSObject ret = new JSObject();
                    ret.put("started", true);
                    call.resolve(ret);
                    return;
                }

                final String finalHtml = !htmlContent.isEmpty()
                    ? htmlContent
                    : "<html><body><p>Khong co noi dung in.</p></body></html>";
                WebView printWebView = new WebView(act);
                printWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        try {
                            PrintDocumentAdapter printAdapter = view.createPrintDocumentAdapter(jobName);
                            printManager.print(jobName, printAdapter, new PrintAttributes.Builder().build());
                        } catch (Exception ignored) {
                        }
                    }
                });
                printWebView.loadDataWithBaseURL(null, finalHtml, "text/html", "UTF-8", null);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("error", e.getMessage() != null ? e.getMessage() : "Lỗi gửi lệnh in hệ thống.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void getSafeAreaInsets(PluginCall call) {
        int statusPx = MainActivity.getLastStatusBarTopPx();
        int cutoutPx = MainActivity.getLastCutoutTopPx();
        int maxTopPx = Math.max(statusPx, cutoutPx);
        float density = MainActivity.getLastDisplayDensity();
        if (maxTopPx <= 0) {
            try {
                int resId = getContext().getResources().getIdentifier("status_bar_height", "dimen", "android");
                if (resId > 0) {
                    maxTopPx = getContext().getResources().getDimensionPixelSize(resId);
                }
                density = getContext().getResources().getDisplayMetrics().density;
            } catch (Exception ignored) {
            }
        }
        int cssTop = density > 0f ? Math.round(maxTopPx / density) : 0;
        JSObject ret = new JSObject();
        ret.put("statusBarPx", statusPx);
        ret.put("cutoutTopPx", cutoutPx);
        ret.put("topInsetCssPx", cssTop);
        ret.put("density", density);
        call.resolve(ret);
    }

    @PluginMethod
    public void getNativeDiagnosticsSnapshot(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        try {
            AudioCoordinator coord = AudioCoordinator.getInstance(ctx);
            MediaPlaybackManager mediaMgr = MediaPlaybackManager.getInstance(ctx);
            ret.put("ok", true);
            ret.put("foregroundServiceRunning", AiForegroundService.isServiceRunning());
            ret.put("micForegroundTypeActive", AiForegroundService.isMicForegroundTypeActive());
            ret.put("wakeWordMasterEnabled", AiForegroundService.wakeWordMasterEnabled);
            ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
            ret.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());
            ret.put("notificationAccessEnabled", isNotifListenerEnabledInternal());
            ret.put("ttsReady", coord.isTtsReady());
            ret.put("lastTtsError", coord.getLastTtsError());
            ret.put("audioState", coord.getAudioState().name());
            ret.put("micMode", coord.getMicMode().name());
            ret.put("mediaSessionActive", mediaMgr.shouldKeepWebViewAliveInBackground());
            ret.put("readContactsGranted", ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED);
            ret.put("microphoneGranted", ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED);
            ret.put("overlayGranted", isOverlayGrantedInternal());
            ret.put("batteryIgnored", isBatteryIgnoredInternal());
            ret.put("deviceManufacturer", Build.MANUFACTURER);
            ret.put("deviceModel", Build.MODEL);
            ret.put("androidVersion", Build.VERSION.RELEASE);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            JSONArray nativeEvents = NativeDiagnostics.getEventsSnapshot(ctx, 120);
            ret.put("events", JSArray.from(nativeEvents));
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "native diagnostics failed");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void clearNativeDiagnostics(PluginCall call) {
        NativeDiagnostics.clear(getContext());
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickDeviceContact(PluginCall call) {
        Context ctx = getContext();
        if (ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("readContactsOnly", call, "readContactsForPickCallback");
            return;
        }
        launchNativeContactPicker(call);
    }

    @PermissionCallback
    private void readContactsForPickCallback(PluginCall call) {
        if (call == null) return;
        if (getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            NativeDiagnostics.record(
                getContext(),
                "contacts_picker",
                "ViLuongBridgePlugin.pickDeviceContact",
                "permission_denied",
                "WARN",
                "User denied READ_CONTACTS permission when opening device contact picker.",
                "PERMISSION_DENIED"
            );
            JSObject ret = new JSObject();
            ret.put("picked", false);
            ret.put("errorCode", "PERMISSION_DENIED");
            ret.put("message", "Chưa được cấp quyền đọc Danh bạ (READ_CONTACTS).");
            call.resolve(ret);
            return;
        }
        launchNativeContactPicker(call);
    }

    private void launchNativeContactPicker(PluginCall call) {
        try {
            Intent pickIntent = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
            pickIntent.setType(ContactsContract.CommonDataKinds.Phone.CONTENT_TYPE);
            startActivityForResult(call, pickIntent, "contactPickedResult");
        } catch (Exception e) {
            try {
                Intent fallbackPick = new Intent(Intent.ACTION_PICK, ContactsContract.Contacts.CONTENT_URI);
                startActivityForResult(call, fallbackPick, "contactPickedResult");
            } catch (Exception e2) {
                NativeDiagnostics.record(
                    getContext(),
                    "contacts_picker",
                    "ViLuongBridgePlugin.launchNativeContactPicker",
                    "picker_error",
                    "ERROR",
                    "Failed to open native contact picker: " + e2.getMessage(),
                    "OS_ERROR"
                );
                JSObject ret = new JSObject();
                ret.put("picked", false);
                ret.put("errorCode", "OS_ERROR");
                ret.put("message", "Không mở được giao diện chọn danh bạ trên thiết bị.");
                call.resolve(ret);
            }
        }
    }

    @ActivityCallback
    private void contactPickedResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject ret = new JSObject();
            ret.put("picked", false);
            ret.put("errorCode", "CANCELLED");
            ret.put("message", "Đã đóng trình chọn danh bạ.");
            call.resolve(ret);
            return;
        }
        Uri contactUri = result.getData().getData();
        BG_IO_EXECUTOR.execute(() -> {
            String name = "";
            String phone = "";
            Cursor c = null;
            try {
                c = getContext().getContentResolver().query(
                    contactUri,
                    null,
                    null,
                    null,
                    null
                );
                if (c != null && c.moveToFirst()) {
                    int nameIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                    if (nameIdx < 0) nameIdx = c.getColumnIndex(ContactsContract.Contacts.DISPLAY_NAME);
                    if (nameIdx >= 0) {
                        String rawName = c.getString(nameIdx);
                        if (rawName != null) name = rawName.trim();
                    }
                    int phoneIdx = c.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    if (phoneIdx >= 0) {
                        String rawPhone = c.getString(phoneIdx);
                        if (rawPhone != null) phone = rawPhone.trim();
                    }
                    if (phone.isEmpty()) {
                        int idIdx = c.getColumnIndex(ContactsContract.Contacts._ID);
                        String cid = idIdx >= 0 ? c.getString(idIdx) : null;
                        if (cid != null && !cid.isEmpty()) {
                            try (Cursor pCur = getContext().getContentResolver().query(
                                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                                new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER},
                                ContactsContract.CommonDataKinds.Phone.CONTACT_ID + " = ?",
                                new String[]{cid},
                                null
                            )) {
                                if (pCur != null && pCur.moveToFirst()) {
                                    if (name.isEmpty()) {
                                        String pn = pCur.getString(0);
                                        if (pn != null) name = pn.trim();
                                    }
                                    String num = pCur.getString(1);
                                    if (num != null) phone = num.trim();
                                }
                            }
                        }
                    }
                }
            } catch (SecurityException se) {
                NativeDiagnostics.record(
                    getContext(),
                    "contacts_picker",
                    "ViLuongBridgePlugin.contactPickedResult",
                    "security_exception",
                    "ERROR",
                    "SecurityException reading picked contact: " + se.getMessage(),
                    "PERMISSION_DENIED"
                );
                JSObject err = new JSObject();
                err.put("picked", false);
                err.put("errorCode", "PERMISSION_DENIED");
                err.put("message", "Không có quyền đọc chi tiết danh bạ.");
                call.resolve(err);
                return;
            } catch (Exception e) {
                NativeDiagnostics.record(
                    getContext(),
                    "contacts_picker",
                    "ViLuongBridgePlugin.contactPickedResult",
                    "query_error",
                    "ERROR",
                    "Exception querying picked contact: " + e.getMessage(),
                    "OS_ERROR"
                );
                JSObject err = new JSObject();
                err.put("picked", false);
                err.put("errorCode", "OS_ERROR");
                err.put("message", "Lỗi đọc dữ liệu liên hệ: " + (e.getMessage() != null ? e.getMessage() : "unknown"));
                call.resolve(err);
                return;
            } finally {
                if (c != null) {
                    try {
                        c.close();
                    } catch (Exception ignored) {
                    }
                }
            }

            if (phone.isEmpty()) {
                JSObject noPhone = new JSObject();
                noPhone.put("picked", false);
                noPhone.put("name", name);
                noPhone.put("errorCode", "NO_PHONE_NUMBER");
                noPhone.put("message", name.isEmpty()
                    ? "Liên hệ được chọn không có số điện thoại."
                    : "Liên hệ \"" + name + "\" chưa có số điện thoại.");
                call.resolve(noPhone);
                return;
            }

            JSObject ok = new JSObject();
            ok.put("picked", true);
            ok.put("name", name);
            ok.put("phone", phone);
            call.resolve(ok);
        });
    }

    @PluginMethod
    public void getDeviceContacts(PluginCall call) {
        if (getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("readContactsOnly", call, "readContactsForListCallback");
            return;
        }
        loadAllDeviceContactsAsync(call);
    }

    @PermissionCallback
    private void readContactsForListCallback(PluginCall call) {
        if (call == null) return;
        if (getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("contacts", new JSArray());
            ret.put("errorCode", "PERMISSION_DENIED");
            ret.put("message", "Chưa được cấp quyền đọc Danh bạ (READ_CONTACTS).");
            call.resolve(ret);
            return;
        }
        loadAllDeviceContactsAsync(call);
    }

    private void loadAllDeviceContactsAsync(PluginCall call) {
        BG_IO_EXECUTOR.execute(() -> {
            JSArray list = new JSArray();
            Set<String> seenPhones = new HashSet<>();
            Cursor cursor = null;
            try {
                cursor = getContext().getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    new String[]{
                        ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                        ContactsContract.CommonDataKinds.Phone.NUMBER
                    },
                    null,
                    null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
                );
                if (cursor != null) {
                    while (cursor.moveToNext() && list.length() < 800) {
                        String rawName = cursor.getString(0);
                        String rawPhone = cursor.getString(1);
                        if (rawPhone == null || rawPhone.trim().isEmpty()) continue;
                        String digits = rawPhone.replaceAll("\\D", "");
                        if (digits.length() < 7) continue;
                        if (!seenPhones.add(digits)) continue;
                        JSObject item = new JSObject();
                        item.put("name", rawName != null && !rawName.trim().isEmpty() ? rawName.trim() : rawPhone.trim());
                        item.put("phone", rawPhone.trim());
                        list.put(item);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("contacts", list);
                if (list.length() == 0) {
                    ret.put("errorCode", "EMPTY_CONTACTS");
                    ret.put("message", "Danh bạ trên máy hiện chưa có số điện thoại hợp lệ.");
                }
                call.resolve(ret);
            } catch (Exception e) {
                NativeDiagnostics.record(
                    getContext(),
                    "contacts_picker",
                    "ViLuongBridgePlugin.loadAllDeviceContactsAsync",
                    "list_error",
                    "ERROR",
                    "Failed loading device contacts: " + e.getMessage(),
                    "OS_ERROR"
                );
                JSObject err = new JSObject();
                err.put("ok", false);
                err.put("contacts", new JSArray());
                err.put("errorCode", "OS_ERROR");
                err.put("message", "Lỗi đọc danh bạ từ Android: " + (e.getMessage() != null ? e.getMessage() : "unknown"));
                call.resolve(err);
            } finally {
                if (cursor != null) {
                    try {
                        cursor.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }
}
