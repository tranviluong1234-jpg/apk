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
import android.content.ContentValues;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.ContactsContract;
import android.provider.MediaStore;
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
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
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
    private final AtomicLong speechSessionSeq = new AtomicLong(0L);
    private volatile boolean isSpeechActive = false;

    private static boolean hasCallOption(PluginCall call, String key) {
        if (call == null || key == null) return false;
        try {
            JSObject data = call.getData();
            return data != null && data.has(key);
        } catch (Throwable ignored) {
            return false;
        }
    }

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

    public static void emitPocketStateChanged(boolean enabled, boolean inPocket) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("enabled", enabled);
                data.put("inPocket", inPocket);
                data.put("timestamp", System.currentTimeMillis());
                inst.notifyListeners("pocketStateChanged", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitMediaSessionAction(String action) {
        emitMediaSessionAction(action, "music", -1L);
    }

    public static void emitMediaSessionAction(String action, long positionMs) {
        emitMediaSessionAction(action, "music", positionMs);
    }

    public static void emitMediaSessionAction(String action, String channelKind, long positionMs) {
        if (action == null || action.trim().isEmpty()) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("action", action.trim());
                data.put("channelKind", (channelKind != null && !channelKind.trim().isEmpty()) ? channelKind.trim() : "music");
                if (positionMs >= 0L) {
                    data.put("positionMs", positionMs);
                }
                data.put("timestamp", System.currentTimeMillis());
                inst.notifyListeners("mediaSessionAction", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeMediaAction(String action, String channelKind, long positionMs) {
        emitMediaSessionAction(action, channelKind, positionMs);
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
        AiForegroundService.loadConfig(getContext());
        boolean assistantEnabled = hasCallOption(call, "assistantEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("assistantEnabled", true))
            : AiForegroundService.assistantMasterEnabled;
        boolean lockEnabled = hasCallOption(call, "lockScreenEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("lockScreenEnabled", true))
            : call.getBoolean("enabled", AiForegroundService.lockScreenAssistantEnabled);
        boolean wakeMicEnabled = hasCallOption(call, "wakeMicEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("wakeMicEnabled", true))
            : AiForegroundService.wakeWordMasterEnabled;
        boolean micPaused = hasCallOption(call, "micPaused")
            ? Boolean.TRUE.equals(call.getBoolean("micPaused", false))
            : AiForegroundService.micManuallyPaused;
        boolean tingSoundEnabled = hasCallOption(call, "tingSoundEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("tingSoundEnabled", true))
            : AiForegroundService.tingSoundEnabled;
        boolean pocketDetectionEnabled = hasCallOption(call, "pocketDetectionEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("pocketDetectionEnabled", false))
            : AiForegroundService.pocketDetectionEnabled;

        int sensitivity = call.getInt("sensitivityBoost", AiForegroundService.sensitivityBoostPercent);
        int noiseDb = call.getInt("minNoiseDb", AiForegroundService.minNoiseDb);
        int timeoutMs = call.getInt("silenceTimeoutMs", (int) AiForegroundService.bubbleSilenceTimeoutMs);
        String customWakeWord = call.getString("customWakeWord", null);

        AiForegroundService.saveFullConfig(
            getContext(),
            assistantEnabled,
            lockEnabled,
            wakeMicEnabled,
            micPaused,
            tingSoundEnabled,
            pocketDetectionEnabled,
            sensitivity,
            noiseDb,
            timeoutMs,
            customWakeWord
        );

        if (AiForegroundService.isWakeWordListeningActive()
            && !FloatingBubbleService.isSessionActive()
            && !isSpeechActive
            && getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
        } else {
            AiForegroundService.syncWakePauseFromSavedState();
        }

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("assistantEnabled", AiForegroundService.assistantMasterEnabled);
        ret.put("lockScreenEnabled", AiForegroundService.lockScreenAssistantEnabled);
        ret.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
        ret.put("micPaused", AiForegroundService.micManuallyPaused);
        ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
        ret.put("pocketDetectionEnabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocketPaused", AiForegroundService.inPocketPaused);
        ret.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
        ret.put("customWakeWord", AiForegroundService.customWakeWord);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAssistantRuntimeConfig(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        JSObject ret = new JSObject();
        ret.put("assistantEnabled", AiForegroundService.assistantMasterEnabled);
        ret.put("lockScreenEnabled", AiForegroundService.lockScreenAssistantEnabled);
        ret.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
        ret.put("micPaused", AiForegroundService.micManuallyPaused);
        ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
        ret.put("pocketDetectionEnabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocketPaused", AiForegroundService.inPocketPaused);
        ret.put("proximitySupported", AiForegroundService.isProximitySensorAvailable(getContext()));
        ret.put("sensitivityBoost", AiForegroundService.sensitivityBoostPercent);
        ret.put("minNoiseDb", AiForegroundService.minNoiseDb);
        ret.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
        ret.put("customWakeWord", AiForegroundService.customWakeWord);
        ret.put("serviceRunning", AiForegroundService.isServiceRunning());
        call.resolve(ret);
    }

    @PluginMethod
    public void isProximitySensorSupported(PluginCall call) {
        boolean supported = AiForegroundService.isProximitySensorAvailable(getContext());
        JSObject ret = new JSObject();
        ret.put("supported", supported);
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void setPocketDetectionConfig(PluginCall call) {
        boolean supported = AiForegroundService.isProximitySensorAvailable(getContext());
        boolean enabled = call.getBoolean("enabled", false);
        if (!supported) {
            AiForegroundService.setPocketDetectionEnabled(getContext(), false);
            JSObject ret = new JSObject();
            ret.put("supported", false);
            ret.put("enabled", false);
            ret.put("inPocket", false);
            ret.put("message", "Thiết bị không có cảm biến tiệm cận (Proximity Sensor).");
            call.resolve(ret);
            return;
        }
        AiForegroundService.setPocketDetectionEnabled(getContext(), enabled);
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPocketDetectionState(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        JSObject ret = new JSObject();
        ret.put("supported", AiForegroundService.isProximitySensorAvailable(getContext()));
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateMediaSession(PluginCall call) {
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        long positionMs = call.getLong("positionMs", 0L);
        long durationMs = call.getLong("durationMs", 0L);
        boolean active = hasCallOption(call, "active")
            ? Boolean.TRUE.equals(call.getBoolean("active", true))
            : (playing || (title != null && !title.trim().isEmpty()));
        AiForegroundService.updateMediaSessionState(getContext(), active, playing, title, artist, positionMs, durationMs);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearMediaSession(PluginCall call) {
        AiForegroundService.clearMediaSessionState(getContext());
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void showLockScreenOverlay(PluginCall call) {
        boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();

        if (!visible) {
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            AiForegroundService.hideOverlayBubble(getContext());
            emitLockScreenWakeEvent(false, false, null);
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setLockScreenOverlayActive(false);
            }
            if (activity != null) {
                KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null && km.isKeyguardLocked()) {
                    activity.runOnUiThread(() -> activity.moveTaskToBack(true));
                }
            }
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        if (AiForegroundService.lockScreenAssistantEnabled) {
            AiForegroundService.setWakeListenerPaused(true);
            AiForegroundService.showOverlayBubble(getContext());
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setLockScreenOverlayActive(true);
            }
            Intent wakeIntent = new Intent(getContext(), MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, true);
            wakeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(wakeIntent);
        }
        JSObject ret = new JSObject();
        ret.put("shown", AiForegroundService.lockScreenAssistantEnabled);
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
            Drawable drawable = pm.getApplicationIcon(appInfo);
            if (drawable == null) return "";
            final int size = 48;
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
            bitmap.compress(Bitmap.CompressFormat.PNG, 80, baos);
            byte[] bytes = baos.toByteArray();
            if (!bitmap.isRecycled()) {
                bitmap.recycle();
            }
            return "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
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

                int encodedIconsCount = 0;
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
                        if (isPriorityComm || selected || encodedIconsCount < 65) {
                            String iconBase64 = extractAppIconBase64(pm, appInfo);
                            if (!iconBase64.isEmpty()) {
                                obj.put("iconBase64", iconBase64);
                                encodedIconsCount++;
                            }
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

    @PluginMethod
    public void findAndCallContact(PluginCall call) {
        String query = call.getString("query", "");
        String fallbackPhone = call.getString("fallbackPhone", "");
        String matchedPhone = fallbackPhone;
        String matchedName = query;

        if (getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) {
            Cursor cursor = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER},
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " LIKE ?",
                new String[]{"%" + query + "%"},
                null
            );
            if (cursor != null) {
                if (cursor.moveToFirst()) {
                    matchedName = cursor.getString(0);
                    matchedPhone = cursor.getString(1);
                }
                cursor.close();
            }
        }

        boolean called = false;
        if (matchedPhone != null && !matchedPhone.isEmpty()) {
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
    public void startWakeWordService(PluginCall call) {
        AiForegroundService.saveConfig(
            getContext(),
            AiForegroundService.lockScreenAssistantEnabled,
            AiForegroundService.sensitivityBoostPercent,
            AiForegroundService.minNoiseDb,
            AiForegroundService.bubbleSilenceTimeoutMs,
            AiForegroundService.customWakeWord,
            true
        );
        try {
            Intent serviceIntent = new Intent(getContext(), AiForegroundService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(serviceIntent);
            } else {
                getContext().startService(serviceIntent);
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("active", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopWakeWordService(PluginCall call) {
        AiForegroundService.saveConfig(
            getContext(),
            AiForegroundService.lockScreenAssistantEnabled,
            AiForegroundService.sensitivityBoostPercent,
            AiForegroundService.minNoiseDb,
            AiForegroundService.bubbleSilenceTimeoutMs,
            AiForegroundService.customWakeWord,
            false
        );
        AiForegroundService.hideOverlayBubble(getContext());
        if (!NotificationReaderService.isListenerConnected()) {
            try {
                getContext().stopService(new Intent(getContext(), AiForegroundService.class));
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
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
    public void scanWifiPrinters(PluginCall call) {
        BG_IO_EXECUTOR.execute(() -> {
            NsdManager nsdManager = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
            if (nsdManager == null) {
                JSObject ret = new JSObject();
                ret.put("supported", false);
                ret.put("printers", new JSArray());
                ret.put("error", "Thiết bị không hỗ trợ dịch vụ quét máy in Wi-Fi (NsdManager).");
                call.resolve(ret);
                return;
            }

            final CopyOnWriteArrayList<JSObject> found = new CopyOnWriteArrayList<>();
            final Set<String> dedupe = Collections.synchronizedSet(new HashSet<>());
            final String[] serviceTypes = new String[]{"_pdl-datastream._tcp.", "_printer._tcp.", "_ipp._tcp."};
            final List<NsdManager.DiscoveryListener> listeners = new ArrayList<>();

            for (final String svcType : serviceTypes) {
                try {
                    NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
                        @Override
                        public void onDiscoveryStarted(String regType) {}

                        @Override
                        public void onServiceFound(NsdServiceInfo serviceInfo) {
                            try {
                                nsdManager.resolveService(serviceInfo, new NsdManager.ResolveListener() {
                                    @Override
                                    public void onResolveFailed(NsdServiceInfo info, int errorCode) {}

                                    @Override
                                    public void onServiceResolved(NsdServiceInfo info) {
                                        InetAddress host = info.getHost();
                                        if (host == null) return;
                                        String ip = host.getHostAddress();
                                        int port = info.getPort() > 0 ? info.getPort() : 9100;
                                        String key = ip + ":" + port;
                                        if (dedupe.add(key)) {
                                            JSObject obj = new JSObject();
                                            obj.put("name", info.getServiceName() != null ? info.getServiceName() : "Wi-Fi Printer");
                                            obj.put("ip", ip);
                                            obj.put("port", port);
                                            obj.put("serviceType", svcType);
                                            found.add(obj);
                                        }
                                    }
                                });
                            } catch (Exception ignored) {
                            }
                        }

                        @Override
                        public void onServiceLost(NsdServiceInfo serviceInfo) {}

                        @Override
                        public void onDiscoveryStopped(String serviceType) {}

                        @Override
                        public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                            try {
                                nsdManager.stopServiceDiscovery(this);
                            } catch (Exception ignored) {
                            }
                        }

                        @Override
                        public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
                    };
                    nsdManager.discoverServices(svcType, NsdManager.PROTOCOL_DNS_SD, listener);
                    listeners.add(listener);
                } catch (Exception ignored) {
                }
            }

            try {
                Thread.sleep(3200L);
            } catch (InterruptedException ignored) {
            }

            for (NsdManager.DiscoveryListener listener : listeners) {
                try {
                    nsdManager.stopServiceDiscovery(listener);
                } catch (Exception ignored) {
                }
            }

            JSArray arr = new JSArray();
            for (JSObject item : found) {
                arr.put(item);
            }
            JSObject ret = new JSObject();
            ret.put("supported", true);
            ret.put("printers", arr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void testWifiPrinter(PluginCall call) {
        String ip = call.getString("ip", "").trim();
        int port = call.getInt("port", 9100);
        if (ip.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("reachable", false);
            ret.put("error", "Thiếu địa chỉ IP máy in Wi-Fi.");
            call.resolve(ret);
            return;
        }
        BG_IO_EXECUTOR.execute(() -> {
            long start = System.currentTimeMillis();
            boolean reachable = false;
            String err = "";
            Socket socket = null;
            try {
                socket = new Socket();
                socket.connect(new InetSocketAddress(ip, port), 3000);
                reachable = socket.isConnected();
            } catch (Exception e) {
                err = e.getMessage() != null ? e.getMessage() : "Không kết nối được tới máy in.";
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("reachable", reachable);
            ret.put("latencyMs", System.currentTimeMillis() - start);
            if (!err.isEmpty()) ret.put("error", err);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void printOverWifi(PluginCall call) {
        String ip = call.getString("ip", "").trim();
        int port = call.getInt("port", 9100);
        String escPosBase64 = call.getString("escPosBase64", "");
        String text = call.getString("text", "");
        int copies = Math.max(1, Math.min(10, call.getInt("copies", 1)));

        if (ip.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            ret.put("error", "Chưa nhập địa chỉ IP máy in Wi-Fi.");
            call.resolve(ret);
            return;
        }

        BT_PRINT_EXECUTOR.execute(() -> {
            boolean printed = false;
            String err = "";
            Socket socket = null;
            try {
                byte[] payload;
                if (escPosBase64 != null && !escPosBase64.isEmpty()) {
                    payload = Base64.decode(escPosBase64, Base64.DEFAULT);
                } else {
                    payload = (text + "\n\n\n").getBytes(StandardCharsets.UTF_8);
                }
                socket = new Socket();
                socket.connect(new InetSocketAddress(ip, port), 4500);
                OutputStream os = socket.getOutputStream();
                for (int i = 0; i < copies; i++) {
                    os.write(payload);
                }
                os.flush();
                printed = true;
            } catch (Exception e) {
                err = e.getMessage() != null ? e.getMessage() : "Lỗi gửi dữ liệu tới máy in Wi-Fi.";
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
            if (!err.isEmpty()) ret.put("error", err);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void printWithAndroidPrintManager(PluginCall call) {
        final String title = call.getString("title", "In_Vi_Luong_AI");
        final String html = call.getString("html", "");
        final String imageBase64 = call.getString("imageBase64", "");
        final String paperSize = call.getString("paperSize", "A4");
        final String orientation = call.getString("orientation", "portrait");

        final Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("error", "Không tìm thấy Activity hiện tại để mở trình in Android.");
            call.resolve(ret);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                final WebView printWebView = new WebView(activity);
                printWebView.getSettings().setAllowFileAccess(false);
                printWebView.getSettings().setJavaScriptEnabled(false);

                String targetHtml;
                if (html != null && !html.trim().isEmpty()) {
                    targetHtml = html;
                } else if (imageBase64 != null && !imageBase64.trim().isEmpty()) {
                    String src = imageBase64.startsWith("data:")
                        ? imageBase64
                        : ("data:image/png;base64," + imageBase64);
                    targetHtml = "<!DOCTYPE html><html><head><meta charset='utf-8'/>"
                        + "<style>@page{margin:8mm;}body{margin:0;text-align:center;}img{max-width:100%;height:auto;}</style>"
                        + "</head><body><img src='" + src + "'/></body></html>";
                } else {
                    JSObject ret = new JSObject();
                    ret.put("started", false);
                    ret.put("error", "Không có nội dung HTML hoặc ảnh để in.");
                    call.resolve(ret);
                    return;
                }

                printWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                        if (pm == null) {
                            JSObject ret = new JSObject();
                            ret.put("started", false);
                            ret.put("error", "Thiết bị không hỗ trợ Android PrintManager.");
                            call.resolve(ret);
                            return;
                        }
                        PrintAttributes.MediaSize mediaSize = PrintAttributes.MediaSize.ISO_A4;
                        if ("A5".equalsIgnoreCase(paperSize)) {
                            mediaSize = PrintAttributes.MediaSize.ISO_A5;
                        } else if ("58mm".equalsIgnoreCase(paperSize) || "80mm".equalsIgnoreCase(paperSize)) {
                            mediaSize = PrintAttributes.MediaSize.ISO_A6;
                        }
                        if ("landscape".equalsIgnoreCase(orientation)) {
                            mediaSize = mediaSize.asLandscape();
                        } else {
                            mediaSize = mediaSize.asPortrait();
                        }
                        PrintAttributes attrs = new PrintAttributes.Builder()
                            .setMediaSize(mediaSize)
                            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                            .build();
                        pm.print(title, view.createPrintDocumentAdapter(title), attrs);
                        JSObject ret = new JSObject();
                        ret.put("started", true);
                        call.resolve(ret);
                    }
                });
                printWebView.loadDataWithBaseURL(null, targetHtml, "text/html", "UTF-8", null);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("error", e.getMessage() != null ? e.getMessage() : "Lỗi khởi chạy Android PrintManager.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void saveBinaryFileToDevice(PluginCall call) {
        final String fileName = call.getString("fileName", "viluong_export_" + System.currentTimeMillis() + ".png");
        final String base64 = call.getString("base64", "");
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        if (base64 == null || base64.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("error", "Dữ liệu tệp trống.");
            call.resolve(ret);
            return;
        }
        BG_IO_EXECUTOR.execute(() -> {
            try {
                String cleanBase64 = base64.contains(",") ? base64.substring(base64.indexOf(",") + 1) : base64;
                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                Context ctx = getContext();
                String savedPath = "";

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ViLuongAI");
                    Uri uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try (OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                            if (os != null) {
                                os.write(bytes);
                                os.flush();
                            }
                        }
                        savedPath = "Download/ViLuongAI/" + fileName;
                    }
                }
                if (savedPath.isEmpty()) {
                    File dir = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "ViLuongAI");
                    if (!dir.exists()) dir.mkdirs();
                    File outFile = new File(dir, fileName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    savedPath = outFile.getAbsolutePath();
                }

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("path", savedPath);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("saved", false);
                ret.put("error", e.getMessage() != null ? e.getMessage() : "Không thể lưu tệp vào bộ nhớ máy.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void openAppNotificationDetails(PluginCall call) {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            call.resolve(ret);
        }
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
                    AiForegroundService.syncWakePauseFromSavedState();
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
                    AiForegroundService.syncWakePauseFromSavedState();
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
            AiForegroundService.syncWakePauseFromSavedState();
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
    @SuppressLint("MissingPermission")
    public void getNativeDiagnosticsSnapshot(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            Context ctx = getContext();
            ret.put("ok", true);
            ret.put("timestamp", System.currentTimeMillis());
            ret.put("applicationId", ctx.getPackageName());
            ret.put("webViewBridgeAlive", isWebViewBridgeAlive());
            ret.put("appInForeground", isAppInForeground());

            boolean notifListener = isNotifListenerEnabledInternal();
            boolean postNotif = isPostNotificationsGrantedInternal();
            boolean mic = ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            boolean battery = isBatteryIgnoredInternal();
            boolean overlay = isOverlayGrantedInternal();
            boolean gps = isLocationGrantedInternal();
            boolean contactsSms = isContactsAndSmsGrantedInternal();

            JSObject perms = new JSObject();
            perms.put("notifications", notifListener && postNotif);
            perms.put("notificationListener", notifListener);
            perms.put("postNotifications", postNotif);
            perms.put("microphone", mic);
            perms.put("background247", battery);
            perms.put("batteryUnrestricted", battery);
            perms.put("lockScreen", overlay);
            perms.put("overlay", overlay);
            perms.put("gps", gps);
            perms.put("gpsPermanentlyDenied", !gps && isLocationPermanentlyDeniedInternal());
            perms.put("installedApps", true);
            perms.put("contactsAndSms", contactsSms);
            ret.put("permissions", perms);

            ret.put("microphone", mic);
            ret.put("overlay", overlay);
            ret.put("gps", gps);
            ret.put("batteryUnrestricted", battery);
            ret.put("notificationListener", notifListener);
            ret.put("postNotifications", postNotif);
            ret.put("contactsAndSms", contactsSms);

            KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
            boolean locked = km != null && km.isKeyguardLocked();
            JSObject device = new JSObject();
            device.put("locked", locked);
            device.put("isLocked", locked);
            device.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
            device.put("brand", Build.BRAND != null ? Build.BRAND : "");
            device.put("model", Build.MODEL != null ? Build.MODEL : "");
            device.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
            device.put("sdkInt", Build.VERSION.SDK_INT);
            device.put("isHonorOrHuawei", isHonorOrHuaweiDevice());
            ret.put("device", device);
            ret.put("isLocked", locked);

            JSObject assistant = new JSObject();
            assistant.put("isDefault", isDefaultAssistantHeldInternal());
            assistant.put("assistantSetting", readSecureSettingSafe("assistant"));
            assistant.put("voiceInteractionSetting", readSecureSettingSafe("voice_interaction_service"));
            ret.put("assistant", assistant);
            ret.put("isDefaultAssistant", isDefaultAssistantHeldInternal());

            AiForegroundService.loadConfig(ctx);
            JSObject runtime = new JSObject();
            runtime.put("serviceRunning", AiForegroundService.isServiceRunning());
            runtime.put("micFgsActive", AiForegroundService.isMicForegroundTypeActive());
            runtime.put("assistantEnabled", AiForegroundService.assistantMasterEnabled);
            runtime.put("lockScreenEnabled", AiForegroundService.lockScreenAssistantEnabled);
            runtime.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
            runtime.put("micPaused", AiForegroundService.micManuallyPaused);
            runtime.put("inPocketPaused", AiForegroundService.inPocketPaused);
            runtime.put("pocketDetectionEnabled", AiForegroundService.pocketDetectionEnabled);
            runtime.put("proximitySupported", AiForegroundService.isProximitySensorAvailable(ctx));
            runtime.put("sensitivityBoost", AiForegroundService.sensitivityBoostPercent);
            runtime.put("minNoiseDb", AiForegroundService.minNoiseDb);
            runtime.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
            runtime.put("customWakeWord", AiForegroundService.customWakeWord != null ? AiForegroundService.customWakeWord : "");
            runtime.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());
            runtime.put("floatingBubbleVisible", FloatingBubbleService.isOverlayVisible());
            runtime.put("floatingBubbleActive", FloatingBubbleService.isSessionActive());
            runtime.put("floatingBubbleSessionId", FloatingBubbleService.getCurrentSessionId());
            runtime.put("floatingBubbleState", FloatingBubbleService.getCurrentState().name().toLowerCase(Locale.ROOT));
            runtime.put("speechActive", isSpeechActive);
            ret.put("runtime", runtime);
            ret.put("serviceRunning", AiForegroundService.isServiceRunning());
            ret.put("micFgsActive", AiForegroundService.isMicForegroundTypeActive());
            ret.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());

            AudioCoordinator coordinator = AudioCoordinator.getInstance(ctx);
            JSObject audio = new JSObject();
            audio.put("audioState", coordinator.getAudioState().name());
            audio.put("micMode", coordinator.getMicMode().name());
            audio.put("commandMicBusy", coordinator.isCommandMicBusy());
            audio.put("nativeTtsSpeaking", coordinator.isNativeTtsSpeaking());
            audio.put("jsTtsSpeaking", coordinator.isJsTtsSpeaking());
            audio.put("ttsReady", coordinator.isTtsReady());
            audio.put("lastTtsError", coordinator.getLastTtsError() != null ? coordinator.getLastTtsError() : "");
            audio.put("notificationQueueSize", coordinator.getNotificationQueueSize());
            audio.put("assistantQueueSize", coordinator.getAssistantQueueSize());
            ret.put("audio", audio);

            JSObject bt = new JSObject();
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                boolean permGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
                bt.put("supported", adapter != null);
                bt.put("permissionGranted", permGranted);
                bt.put("enabled", adapter != null && permGranted && adapter.isEnabled());
            } catch (Exception e) {
                bt.put("supported", false);
                bt.put("enabled", false);
                bt.put("permissionGranted", false);
                bt.put("error", e.getMessage() != null ? e.getMessage() : "");
            }
            ret.put("bluetooth", bt);

            JSObject firebase = new JSObject();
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
            int googleAppIdRes = ctx.getResources().getIdentifier("google_app_id", "string", ctx.getPackageName());
            int webClientIdRes = ctx.getResources().getIdentifier("default_web_client_id", "string", ctx.getPackageName());
            int projectIdRes = ctx.getResources().getIdentifier("project_id", "string", ctx.getPackageName());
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
            firebase.put("pluginClassPresent", pluginClassPresent);
            firebase.put("pluginRegisteredInBridge", pluginRegisteredInBridge);
            firebase.put("googleServicesConfigured", googleAppIdRes != 0);
            firebase.put("defaultWebClientIdPresent", webClientIdRes != 0);
            firebase.put("firebaseAppInitialized", firebaseInitialized);
            firebase.put("androidProjectId", androidProjectId != null ? androidProjectId : "");
            ret.put("firebase", firebase);

        } catch (Throwable t) {
            ret.put("ok", false);
            ret.put("error", t.getMessage() != null ? t.getMessage() : "diagnostics_failed");
        }
        call.resolve(ret);
    }
                    }
                        
