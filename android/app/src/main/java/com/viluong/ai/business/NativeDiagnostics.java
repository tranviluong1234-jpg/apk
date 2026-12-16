package com.viluong.ai.business;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedList;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Thread-safe persistent ring buffer (max 150 entries) for Android native diagnostics.
 * Automatically redacts any secret/token patterns before storing or returning to WebView.
 */
public final class NativeDiagnostics {
    private static final String TAG = "ViLuongNativeDiag";
    private static final String PREFS_NAME = "vl_native_diagnostics_prefs";
    private static final String KEY_EVENTS_JSON = "native_events_ring_json";
    private static final int MAX_EVENTS = 150;

    private static final Pattern SECRET_PATTERN = Pattern.compile(
        "(?i)(AIza[0-9A-Za-z_\\-]{20,}|sk-[0-9A-Za-z_\\-]{16,}|gsk_[0-9A-Za-z_\\-]{16,}|ghp_[0-9A-Za-z_\\-]{16,}|hf_[0-9A-Za-z_\\-]{16,}|Bearer\\s+[A-Za-z0-9\\-._~+/]+=*)"
    );

    private static final LinkedList<JSONObject> MEMORY_RING = new LinkedList<>();
    private static boolean loadedFromPrefs = false;
    private static long seqCounter = 0L;

    private NativeDiagnostics() {}

    public static String maskSecrets(String input) {
        if (input == null || input.isEmpty()) return "";
        return SECRET_PATTERN.matcher(input).replaceAll("[REDACTED_SECRET]");
    }

    private static void ensureLoadedLocked(Context ctx) {
        if (loadedFromPrefs || ctx == null) return;
        loadedFromPrefs = true;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_EVENTS_JSON, "[]");
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length() && MEMORY_RING.size() < MAX_EVENTS; i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj != null) {
                    MEMORY_RING.add(obj);
                }
            }
        } catch (Exception ignored) {
        }
    }

    public static void record(
        Context ctx,
        String module,
        String fn,
        String eventType,
        String level,
        String message,
        String code
    ) {
        try {
            long now = System.currentTimeMillis();
            String safeMsg = maskSecrets(message != null ? message.trim() : "");
            if (safeMsg.length() > 600) {
                safeMsg = safeMsg.substring(0, 600) + "...";
            }
            String safeLevel = ("ERROR".equals(level) || "CRITICAL".equals(level) || "WARN".equals(level) || "INFO".equals(level))
                ? level
                : "INFO";
            String timeIso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date(now));

            JSONObject entry = new JSONObject();
            synchronized (MEMORY_RING) {
                ensureLoadedLocked(ctx);
                long idSeq = ++seqCounter;
                entry.put("id", "native_" + now + "_" + idSeq);
                entry.put("timestamp", now);
                entry.put("timestampIso", timeIso);
                entry.put("level", safeLevel);
                entry.put("module", module != null ? module : "native_android");
                entry.put("functionName", fn != null ? fn : "native");
                entry.put("eventType", eventType != null ? eventType : "native_event");
                entry.put("message", safeMsg);
                if (code != null && !code.isEmpty()) {
                    entry.put("code", code);
                }
                MEMORY_RING.addFirst(entry);
                while (MEMORY_RING.size() > MAX_EVENTS) {
                    MEMORY_RING.removeLast();
                }
                if (ctx != null) {
                    persistLocked(ctx);
                }
            }
            if ("ERROR".equals(safeLevel) || "CRITICAL".equals(safeLevel)) {
                Log.w(TAG, "[" + module + "#" + fn + "] " + safeMsg);
            } else {
                Log.d(TAG, "[" + module + "#" + fn + "] " + safeMsg);
            }
        } catch (Throwable ignored) {
        }
    }

    private static void persistLocked(Context ctx) {
        try {
            JSONArray arr = new JSONArray();
            for (JSONObject item : MEMORY_RING) {
                arr.put(item);
            }
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_EVENTS_JSON, arr.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    public static JSONArray getEventsSnapshot(Context ctx, int limit) {
        JSONArray out = new JSONArray();
        synchronized (MEMORY_RING) {
            ensureLoadedLocked(ctx);
            int max = limit > 0 ? Math.min(limit, MEMORY_RING.size()) : MEMORY_RING.size();
            int idx = 0;
            for (JSONObject obj : MEMORY_RING) {
                if (idx >= max) break;
                out.put(obj);
                idx++;
            }
        }
        return out;
    }

    public static void clear(Context ctx) {
        synchronized (MEMORY_RING) {
            MEMORY_RING.clear();
            loadedFromPrefs = true;
            if (ctx != null) {
                try {
                    SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                    prefs.edit().remove(KEY_EVENTS_JSON).apply();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
