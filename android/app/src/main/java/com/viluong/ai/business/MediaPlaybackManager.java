package com.viluong.ai.business;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Manages real Android MediaSession + MediaMetadata + PlaybackState + Notification.MediaStyle
 * for background music/video controls across lock screen, quick settings, Bluetooth, and HONOR Magic Capsule.
 */
public final class MediaPlaybackManager {
    private static final String TAG = "MediaPlaybackMgr";
    public static final String MEDIA_CHANNEL_ID = "viluong_media_playback_v1";
    public static final int MEDIA_NOTIFICATION_ID = 1002;

    public static final String ACTION_MEDIA_PLAY_PAUSE = "com.viluong.ai.business.MEDIA_PLAY_PAUSE";
    public static final String ACTION_MEDIA_NEXT = "com.viluong.ai.business.MEDIA_NEXT";
    public static final String ACTION_MEDIA_PREV = "com.viluong.ai.business.MEDIA_PREV";
    public static final String ACTION_MEDIA_STOP = "com.viluong.ai.business.MEDIA_STOP";

    private static final long FOCUS_LOSS_GRACE_MS = 1200L;

    private static volatile MediaPlaybackManager instance;

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();

    private MediaSession mediaSession;
    private volatile boolean sessionActive = false;
    private volatile boolean playing = false;
    private volatile String currentTitle = "";
    private volatile String currentArtist = "";
    private volatile String currentSourceLabel = "Vĩ Lương Media";
    private volatile String currentChannelKind = "music";
    private volatile String currentArtworkUrl = "";
    private volatile Bitmap currentArtworkBitmap = null;
    private volatile long currentDurationMs = 0L;
    private volatile long currentPositionMs = 0L;
    private volatile boolean canSkipPrev = false;
    private volatile boolean canSkipNext = false;
    private volatile long lastPlaybackStartAtMs = 0L;
    private AudioFocusRequest mediaAudioFocusRequest;
    private PowerManager.WakeLock mediaWakeLock;
    private WifiManager.WifiLock mediaWifiLock;
    private volatile boolean hasMediaAudioFocus = false;
    private AudioManager.OnAudioFocusChangeListener mediaFocusListener;

    private MediaPlaybackManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.mediaFocusListener = focusChange -> {
            if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                hasMediaAudioFocus = false;
                long sinceStart = SystemClock.elapsedRealtime() - lastPlaybackStartAtMs;
                if (sessionActive && playing && sinceStart > FOCUS_LOSS_GRACE_MS) {
                    NativeDiagnostics.record(
                        appContext,
                        "media_background",
                        "MediaPlaybackManager.audioFocus",
                        "audio_focus_loss",
                        "WARN",
                        "Received permanent AUDIOFOCUS_LOSS — pausing media playback.",
                        "AUDIOFOCUS_LOSS"
                    );
                    dispatchActionToJs("pause", -1L);
                } else if (sessionActive && playing) {
                    mainHandler.postDelayed(this::requestMediaAudioFocusOnMain, 250L);
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                hasMediaAudioFocus = true;
            }
        };
        mainHandler.post(this::ensureSessionAndChannelOnMain);
    }

    public static MediaPlaybackManager getInstance(Context context) {
        if (instance == null) {
            synchronized (MediaPlaybackManager.class) {
                if (instance == null) {
                    instance = new MediaPlaybackManager(context);
                }
            }
        }
        return instance;
    }

    public boolean isActivelyPlaying() {
        return sessionActive && playing;
    }

    public boolean shouldKeepWebViewAliveInBackground() {
        return sessionActive && playing;
    }

    private void ensureSessionAndChannelOnMain() {
        createMediaChannel();
        if (mediaSession == null) {
            try {
                mediaSession = new MediaSession(appContext, "ViLuongMediaSession");
                mediaSession.setCallback(new MediaSession.Callback() {
                    @Override
                    public void onPlay() {
                        dispatchActionToJs("play", -1L);
                    }

                    @Override
                    public void onPause() {
                        dispatchActionToJs("pause", -1L);
                    }

                    @Override
                    public void onSkipToNext() {
                        dispatchActionToJs("next", -1L);
                    }

                    @Override
                    public void onSkipToPrevious() {
                        dispatchActionToJs("previous", -1L);
                    }

                    @Override
                    public void onSeekTo(long pos) {
                        dispatchActionToJs("seek", Math.max(0L, pos));
                    }

                    @Override
                    public void onStop() {
                        dispatchActionToJs("stop", -1L);
                        clearSession();
                    }
                }, mainHandler);
                Intent openWeb = buildOpenWebTabIntent();
                PendingIntent sessionPi = PendingIntent.getActivity(
                    appContext,
                    201,
                    openWeb,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                mediaSession.setSessionActivity(sessionPi);
            } catch (Exception e) {
                Log.w(TAG, "MediaSession init error: " + e.getMessage());
            }
        }
    }

    private void createMediaChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                NotificationManager nm = appContext.getSystemService(NotificationManager.class);
                if (nm == null) return;
                NotificationChannel ch = new NotificationChannel(
                    MEDIA_CHANNEL_ID,
                    "Trình phát nhạc & video",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("Điều khiển phát nhạc, video trên màn hình khóa và thanh thông báo.");
                ch.setShowBadge(false);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            } catch (Exception ignored) {
            }
        }
    }

    private Intent buildOpenWebTabIntent() {
        Intent intent = new Intent(appContext, MainActivity.class);
        intent.putExtra(MainActivity.EXTRA_OPEN_TAB, "web");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return intent;
    }

    public void dispatchActionToJs(String action, long seekMs) {
        if (action == null || action.isEmpty()) return;
        ViLuongBridgePlugin.emitMediaSessionAction(action, currentChannelKind, seekMs);
    }

    public void handleNotificationAction(String action) {
        if (action == null) return;
        if (ACTION_MEDIA_PLAY_PAUSE.equals(action)) {
            dispatchActionToJs(playing ? "pause" : "play", -1L);
        } else if (ACTION_MEDIA_NEXT.equals(action)) {
            dispatchActionToJs("next", -1L);
        } else if (ACTION_MEDIA_PREV.equals(action)) {
            dispatchActionToJs("previous", -1L);
        } else if (ACTION_MEDIA_STOP.equals(action)) {
            dispatchActionToJs("stop", -1L);
            clearSession();
        }
    }

    public void updateMetadata(
        String title,
        String artist,
        String artworkUrl,
        long durationMs,
        String sourceLabel,
        String channelKind,
        boolean canPrev,
        boolean canNext
    ) {
        final String safeTitle = title != null ? title.trim() : "";
        final String safeArtist = artist != null ? artist.trim() : "";
        final String safeSource = (sourceLabel != null && !sourceLabel.trim().isEmpty())
            ? sourceLabel.trim()
            : "Vĩ Lương Media";
        final String safeKind = "video".equals(channelKind) ? "video" : "music";
        final String safeArtUrl = artworkUrl != null ? artworkUrl.trim() : "";

        mainHandler.post(() -> {
            ensureSessionAndChannelOnMain();
            if (safeTitle.isEmpty()) {
                return;
            }
            boolean artworkChanged = !safeArtUrl.equals(currentArtworkUrl);
            currentTitle = safeTitle;
            currentArtist = safeArtist.isEmpty() ? safeSource : safeArtist;
            currentSourceLabel = safeSource;
            currentChannelKind = safeKind;
            currentDurationMs = Math.max(0L, durationMs);
            canSkipPrev = canPrev;
            canSkipNext = canNext;
            sessionActive = true;

            if (artworkChanged) {
                currentArtworkUrl = safeArtUrl;
                currentArtworkBitmap = null;
                if (safeArtUrl.startsWith("https://") || safeArtUrl.startsWith("http://")) {
                    fetchArtworkAsync(safeArtUrl);
                }
            }
            applyMetadataAndNotificationOnMain();
        });
    }

    public void updatePlaybackState(boolean isPlaying, long positionMs, long durationMs, boolean active) {
        mainHandler.post(() -> {
            ensureSessionAndChannelOnMain();
            boolean prevPlaying = playing;
            playing = isPlaying && active;
            sessionActive = active && !currentTitle.isEmpty();
            currentPositionMs = Math.max(0L, positionMs);
            if (durationMs > 0L) {
                currentDurationMs = durationMs;
            }
            AudioCoordinator.getInstance(appContext).setMediaPlayingState(playing);
            AiForegroundService.syncWakeLockForComponents(appContext);

            if (!sessionActive) {
                clearSessionOnMain();
                return;
            }

            if (playing) {
                if (!prevPlaying) {
                    lastPlaybackStartAtMs = SystemClock.elapsedRealtime();
                }
                requestMediaAudioFocusOnMain();
                acquireMediaLocksOnMain();
                if (!prevPlaying) {
                    NativeDiagnostics.record(
                        appContext,
                        "media_background",
                        "MediaPlaybackManager.updatePlaybackState",
                        "media_started",
                        "INFO",
                        "Media playback active: " + currentTitle + " (" + currentSourceLabel + ")",
                        ""
                    );
                }
            } else {
                releaseMediaLocksOnMain();
            }

            if (playing && (!AiForegroundService.isServiceRunning() || !ViLuongBridgePlugin.isAppInForeground())) {
                try {
                    Intent svc = new Intent(appContext, AiForegroundService.class);
                    svc.setAction(AiForegroundService.ACTION_MEDIA_PLAYBACK_ACTIVE);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        appContext.startForegroundService(svc);
                    } else {
                        appContext.startService(svc);
                    }
                } catch (Exception e) {
                    NativeDiagnostics.record(
                        appContext,
                        "media_background",
                        "MediaPlaybackManager.startService",
                        "fgs_warning",
                        "WARN",
                        "Could not refresh AiForegroundService for media playback: " + e.getMessage(),
                        ""
                    );
                }
            }

            applyMetadataAndNotificationOnMain();
        });
    }

    public void clearSession() {
        mainHandler.post(this::clearSessionOnMain);
    }

    private void requestMediaAudioFocusOnMain() {
        try {
            if (hasMediaAudioFocus) return;
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            int res;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (mediaAudioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                    mediaAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setOnAudioFocusChangeListener(mediaFocusListener, mainHandler)
                        .setWillPauseWhenDucked(false)
                        .build();
                }
                res = am.requestAudioFocus(mediaAudioFocusRequest);
            } else {
                res = am.requestAudioFocus(mediaFocusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            hasMediaAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        } catch (Exception ignored) {
        }
    }

    private void abandonMediaAudioFocusOnMain() {
        try {
            hasMediaAudioFocus = false;
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mediaAudioFocusRequest != null) {
                am.abandonAudioFocusRequest(mediaAudioFocusRequest);
            } else {
                am.abandonAudioFocus(mediaFocusListener);
            }
        } catch (Exception ignored) {
        }
    }

    private void acquireMediaLocksOnMain() {
        try {
            if (mediaWakeLock == null) {
                PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    mediaWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::MediaPlaybackWakeLock");
                    mediaWakeLock.setReferenceCounted(false);
                }
            }
            if (mediaWakeLock != null) {
                mediaWakeLock.acquire(20 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
        try {
            if (mediaWifiLock == null) {
                WifiManager wm = (WifiManager) appContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                    mediaWifiLock = wm.createWifiLock(mode, "ViLuongAI::MediaWifiLock");
                    mediaWifiLock.setReferenceCounted(false);
                }
            }
            if (mediaWifiLock != null && !mediaWifiLock.isHeld()) {
                mediaWifiLock.acquire();
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseMediaLocksOnMain() {
        try {
            if (mediaWakeLock != null && mediaWakeLock.isHeld()) {
                mediaWakeLock.release();
            }
        } catch (Exception ignored) {
        }
        try {
            if (mediaWifiLock != null && mediaWifiLock.isHeld()) {
                mediaWifiLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private void clearSessionOnMain() {
        boolean wasActive = sessionActive;
        sessionActive = false;
        playing = false;
        lastPlaybackStartAtMs = 0L;
        currentTitle = "";
        currentArtist = "";
        currentPositionMs = 0L;
        currentDurationMs = 0L;
        AudioCoordinator.getInstance(appContext).setMediaPlayingState(false);
        AiForegroundService.syncWakeLockForComponents(appContext);
        releaseMediaLocksOnMain();
        abandonMediaAudioFocusOnMain();
        if (wasActive) {
            NativeDiagnostics.record(
                appContext,
                "media_background",
                "MediaPlaybackManager.clearSession",
                "media_stopped",
                "INFO",
                "MediaSession stopped & cleared cleanly.",
                ""
            );
        }

        if (mediaSession != null) {
            try {
                PlaybackState stopped = new PlaybackState.Builder()
                    .setState(PlaybackState.STATE_STOPPED, 0L, 0f, SystemClock.elapsedRealtime())
                    .build();
                mediaSession.setPlaybackState(stopped);
                mediaSession.setActive(false);
            } catch (Exception ignored) {
            }
        }
        try {
            NotificationManager nm = appContext.getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.cancel(MEDIA_NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
        }
    }

    private void applyMetadataAndNotificationOnMain() {
        if (mediaSession == null || !sessionActive || currentTitle.isEmpty()) return;

        try {
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, currentSourceLabel);
            if (currentDurationMs > 0L) {
                meta.putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
            }
            if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
                meta.putBitmap(MediaMetadata.METADATA_KEY_ART, currentArtworkBitmap);
                meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentArtworkBitmap);
            }
            mediaSession.setMetadata(meta.build());

            long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_SEEK_TO;
            if (canSkipPrev) actions |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
            if (canSkipNext) actions |= PlaybackState.ACTION_SKIP_TO_NEXT;

            int pbState = playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
            float speed = playing ? 1.0f : 0.0f;
            PlaybackState state = new PlaybackState.Builder()
                .setActions(actions)
                .setState(pbState, currentPositionMs, speed, SystemClock.elapsedRealtime())
                .build();
            mediaSession.setPlaybackState(state);
            mediaSession.setActive(true);
        } catch (Exception e) {
            Log.w(TAG, "applyMetadataAndNotification error: " + e.getMessage());
        }

        postMediaNotificationOnMain();
    }

    private PendingIntent serviceActionPi(int requestCode, String action) {
        Intent intent = new Intent(appContext, AiForegroundService.class);
        intent.setAction(action);
        return PendingIntent.getService(
            appContext,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void postMediaNotificationOnMain() {
        if (mediaSession == null || !sessionActive) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && appContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            NotificationManager nm = appContext.getSystemService(NotificationManager.class);
            if (nm == null) return;

            PendingIntent contentPi = PendingIntent.getActivity(
                appContext,
                202,
                buildOpenWebTabIntent(),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Notification.Action prevAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_previous,
                "Lùi bài",
                serviceActionPi(203, ACTION_MEDIA_PREV)
            ).build();

            Notification.Action playPauseAction = new Notification.Action.Builder(
                playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playing ? "Tạm dừng" : "Phát",
                serviceActionPi(204, ACTION_MEDIA_PLAY_PAUSE)
            ).build();

            Notification.Action nextAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_next,
                "Qua bài",
                serviceActionPi(205, ACTION_MEDIA_NEXT)
            ).build();

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(appContext, MEDIA_CHANNEL_ID)
                : new Notification.Builder(appContext);

            builder
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(currentTitle)
                .setContentText(currentArtist)
                .setSubText(currentSourceLabel)
                .setContentIntent(contentPi)
                .setOngoing(playing)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(prevAction)
                .addAction(playPauseAction)
                .addAction(nextAction)
                .setStyle(new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));

            if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
                builder.setLargeIcon(currentArtworkBitmap);
            }

            nm.notify(MEDIA_NOTIFICATION_ID, builder.build());
        } catch (Exception e) {
            Log.w(TAG, "postMediaNotification error: " + e.getMessage());
        }
    }

    private void fetchArtworkAsync(final String urlStr) {
        artworkExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(6000);
                conn.setInstanceFollowRedirects(true);
                if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                    try (InputStream is = conn.getInputStream()) {
                        Bitmap decoded = BitmapFactory.decodeStream(is);
                        if (decoded != null) {
                            Bitmap scaled = decoded;
                            int maxDim = 512;
                            if (decoded.getWidth() > maxDim || decoded.getHeight() > maxDim) {
                                float ratio = Math.min(
                                    (float) maxDim / decoded.getWidth(),
                                    (float) maxDim / decoded.getHeight()
                                );
                                int w = Math.max(1, Math.round(decoded.getWidth() * ratio));
                                int h = Math.max(1, Math.round(decoded.getHeight() * ratio));
                                scaled = Bitmap.createScaledBitmap(decoded, w, h, true);
                                if (scaled != decoded) {
                                    decoded.recycle();
                                }
                            }
                            final Bitmap finalBmp = scaled;
                            mainHandler.post(() -> {
                                if (urlStr.equals(currentArtworkUrl) && sessionActive) {
                                    currentArtworkBitmap = finalBmp;
                                    applyMetadataAndNotificationOnMain();
                                }
                            });
                        }
                    }
                }
            } catch (Exception ignored) {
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
}
