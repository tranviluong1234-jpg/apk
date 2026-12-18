package com.viluong.ai.business;

import android.Manifest;
import android.app.KeyguardManager;
import android.app.role.RoleManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;
import java.util.Locale;

/**
 * Honest runtime capability probe & state machine descriptor for the wake-word voice pipeline.
 * Uses strictly official Android public SDK APIs (zero @SystemApi or @hide reflection).
 */
public final class AdaptiveVoiceDiagnosticProbe {

    public enum RuntimeWakeStatus {
        WAITING_WAKE_WORD("WAITING_WAKE_WORD", "Đang chờ từ khóa"),
        PROCESSING_COMMAND("PROCESSING_COMMAND", "Đang xử lý câu lệnh"),
        SPEAKING_TTS("SPEAKING_TTS", "Đang đọc TTS"),
        RUNNING("RUNNING", "Đang chạy"),
        MIC_PERMISSION_LOST("MIC_PERMISSION_LOST", "Mất quyền microphone"),
        AUDIORECORD_ERROR("AUDIORECORD_ERROR", "AudioRecord lỗi"),
        SERVICE_STOPPED("SERVICE_STOPPED", "Service bị dừng"),
        CANNOT_START("CANNOT_START", "Không thể khởi động");

        public final String code;
        public final String labelVi;

        RuntimeWakeStatus(String code, String labelVi) {
            this.code = code;
            this.labelVi = labelVi;
        }
    }

    private static volatile boolean lastAudioRecordInitialized = false;
    private static volatile boolean lastAudioRecordSilentZeros = false;
    private static volatile String lastAudioRecordError = "";
    private static volatile double lastAudioSampleDb = 0.0;
    private static volatile long lastAudioHealthUpdateMs = 0L;
    private static volatile String lastStartFailureReason = "";

    private AdaptiveVoiceDiagnosticProbe() {}

    public static void recordAudioRecordHealth(
        boolean initialized,
        boolean silentZeros,
        String errorCode,
        double sampleDb
    ) {
        lastAudioRecordInitialized = initialized;
        lastAudioRecordSilentZeros = silentZeros;
        lastAudioRecordError = errorCode != null ? errorCode : "";
        lastAudioSampleDb = sampleDb;
        lastAudioHealthUpdateMs = System.currentTimeMillis();
    }

    public static void recordServiceStartFailure(String reason) {
        lastStartFailureReason = reason != null ? reason : "";
    }

    public static void clearServiceStartFailure() {
        lastStartFailureReason = "";
    }

    public static boolean isLastAudioRecordSilentZeros() {
        return lastAudioRecordSilentZeros;
    }

    public static String getLastAudioRecordError() {
        return lastAudioRecordError;
    }

    public static RuntimeWakeStatus resolveRuntimeStatus(Context context) {
        if (context == null) return RuntimeWakeStatus.CANNOT_START;
        Context appCtx = context.getApplicationContext();

        boolean hasMic = appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean masterEnabled = AiForegroundService.wakeWordMasterEnabled;
        boolean serviceRunning = AiForegroundService.isServiceRunning();
        AudioCoordinator coord = AudioCoordinator.getInstance(appCtx);

        if (!masterEnabled) {
            return RuntimeWakeStatus.SERVICE_STOPPED;
        }
        if (!hasMic) {
            return RuntimeWakeStatus.MIC_PERMISSION_LOST;
        }
        if (coord.isNativeTtsSpeaking() || coord.isJsTtsSpeaking()) {
            return RuntimeWakeStatus.SPEAKING_TTS;
        }
        if (coord.isCommandMicBusy()
            || coord.getMicMode() == AudioCoordinator.MicMode.COMMAND_LISTENING
            || FloatingBubbleService.isSessionActive()
            || AiForegroundService.isProcessingCommand()) {
            return RuntimeWakeStatus.PROCESSING_COMMAND;
        }
        if (lastStartFailureReason != null && !lastStartFailureReason.isEmpty() && !serviceRunning) {
            return RuntimeWakeStatus.CANNOT_START;
        }
        if (!serviceRunning) {
            return RuntimeWakeStatus.SERVICE_STOPPED;
        }
        if ((lastAudioRecordError != null && !lastAudioRecordError.isEmpty()) || lastAudioRecordSilentZeros) {
            return RuntimeWakeStatus.AUDIORECORD_ERROR;
        }
        if (AiForegroundService.isWakeWordListeningActive() && AiForegroundService.isMonitoringAudioLoop()) {
            return RuntimeWakeStatus.WAITING_WAKE_WORD;
        }
        return RuntimeWakeStatus.RUNNING;
    }

    public static JSONObject buildProbeReport(Context context) {
        JSONObject out = new JSONObject();
        if (context == null) return out;
        Context appCtx = context.getApplicationContext();
        PackageManager pm = appCtx.getPackageManager();
        String pkg = appCtx.getPackageName();

        boolean hasMicFeature = pm.hasSystemFeature(PackageManager.FEATURE_MICROPHONE);
        boolean hasMicPerm = appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean hasHotwordPriv = pm.checkPermission("android.permission.CAPTURE_AUDIO_HOTWORD", pkg) == PackageManager.PERMISSION_GRANTED
            && pm.checkPermission("android.permission.MANAGE_VOICE_KEYPHRASES", pkg) == PackageManager.PERMISSION_GRANTED;
        boolean platformRecAvail = SpeechRecognizer.isRecognitionAvailable(appCtx);
        boolean onDeviceRecAvail = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && SpeechRecognizer.isOnDeviceRecognitionAvailable(appCtx);

        boolean defaultAssistant = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = appCtx.getSystemService(RoleManager.class);
                defaultAssistant = rm != null && rm.isRoleHeld(RoleManager.ROLE_ASSISTANT);
            } catch (Exception ignored) {
            }
        }
        if (!defaultAssistant) {
            try {
                String a = Settings.Secure.getString(appCtx.getContentResolver(), "assistant");
                String v = Settings.Secure.getString(appCtx.getContentResolver(), "voice_interaction_service");
                defaultAssistant = (a != null && a.contains(pkg)) || (v != null && v.contains(pkg));
            } catch (Exception ignored) {
            }
        }

        boolean overlayGranted = FloatingBubbleService.canDrawOverlaySafely(appCtx);
        boolean batteryIgnored = false;
        try {
            PowerManager powerMgr = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
            batteryIgnored = powerMgr != null && powerMgr.isIgnoringBatteryOptimizations(pkg);
        } catch (Exception ignored) {
        }
        boolean locked = false;
        try {
            KeyguardManager km = (KeyguardManager) appCtx.getSystemService(Context.KEYGUARD_SERVICE);
            locked = km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
        }

        JSONArray engines = new JSONArray();
        try {
            List<ResolveInfo> services = pm.queryIntentServices(
                new Intent(RecognitionService.SERVICE_INTERFACE),
                0
            );
            if (services != null) {
                for (ResolveInfo info : services) {
                    if (info != null && info.serviceInfo != null) {
                        engines.put(info.serviceInfo.packageName + "/" + info.serviceInfo.name);
                    }
                }
            }
        } catch (Exception ignored) {
        }

        RuntimeWakeStatus status = resolveRuntimeStatus(appCtx);
        AudioCoordinator coord = AudioCoordinator.getInstance(appCtx);

        try {
            out.put("statusCode", status.code);
            out.put("statusLabel", status.labelVi);
            out.put("wakeWordMasterEnabled", AiForegroundService.wakeWordMasterEnabled);
            out.put("lockScreenAssistantEnabled", AiForegroundService.lockScreenAssistantEnabled);
            out.put("serviceRunning", AiForegroundService.isServiceRunning());
            out.put("micForegroundTypeActive", AiForegroundService.isMicForegroundTypeActive());
            out.put("monitoringAudioLoop", AiForegroundService.isMonitoringAudioLoop());
            out.put("hasMicrophoneFeature", hasMicFeature);
            out.put("recordAudioGranted", hasMicPerm);
            out.put("hardwareDspHotwordAvailable", hasHotwordPriv);
            out.put(
                "hardwareDspReason",
                hasHotwordPriv
                    ? "Thiết bị cấp quyền CAPTURE_AUDIO_HOTWORD."
                    : "Ứng dụng phổ thông không có quyền hệ thống CAPTURE_AUDIO_HOTWORD / MANAGE_VOICE_KEYPHRASES nên không đăng ký trực tiếp DSP AlwaysOnHotwordDetector; đang dùng pipeline AudioRecord Pre-VAD + KWS."
            );
            out.put("platformRecognitionAvailable", platformRecAvail);
            out.put("onDeviceRecognitionAvailable", onDeviceRecAvail);
            out.put("activeKwsMode", onDeviceRecAvail
                ? "AudioRecord Pre-VAD + Local ZCR/Cadence + OnDevice/Platform Recognizer"
                : "AudioRecord Pre-VAD + Local ZCR/Cadence + Platform SpeechRecognizer");
            out.put("recognizedEngines", engines);
            out.put("singleMicEngineOwner", "AudioCoordinator (" + coord.getMicMode().name() + ")");
            out.put("isDefaultAssistant", defaultAssistant);
            out.put("overlayGranted", overlayGranted);
            out.put("batteryOptimizationIgnored", batteryIgnored);
            out.put("deviceLocked", locked);
            out.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());
            out.put("audioRecordInitialized", lastAudioRecordInitialized);
            out.put("audioRecordSilentZeros", lastAudioRecordSilentZeros);
            out.put("audioRecordError", lastAudioRecordError);
            out.put("lastSampleDb", Math.round(lastAudioSampleDb * 10.0) / 10.0);
            out.put("lastAudioHealthUpdateMs", lastAudioHealthUpdateMs);
            out.put("lastStartFailureReason", lastStartFailureReason);
            out.put("deviceModel", Build.MANUFACTURER + " " + Build.MODEL);
            out.put("sdkInt", Build.VERSION.SDK_INT);
        } catch (Exception ignored) {
        }
        return out;
    }

    public static com.getcapacitor.JSObject toJSObject(Context context) {
        JSONObject json = buildProbeReport(context);
        try {
            return com.getcapacitor.JSObject.fromJSONObject(json);
        } catch (Exception e) {
            com.getcapacitor.JSObject fallback = new com.getcapacitor.JSObject();
            RuntimeWakeStatus st = resolveRuntimeStatus(context);
            fallback.put("statusCode", st.code);
            fallback.put("statusLabel", st.labelVi);
            fallback.put("wakeWordMasterEnabled", AiForegroundService.wakeWordMasterEnabled);
            fallback.put("serviceRunning", AiForegroundService.isServiceRunning());
            return fallback;
        }
    }
}
