import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Film,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Music2,
  Navigation,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AssistantPlaceCard } from '../types/app';
import { audioTaskManager, MediaPlaybackController } from '../services/audioTaskManager';
import {
  _updateChannelTelemetry,
  getMediaPlayerState,
  markChannelPlaybackEnded,
  MediaPlayerState,
  nextVideoTrack,
  openChannelInExternal,
  playMusicTrackList,
  playVideoTrackList,
  prevMusicTrack,
  prevVideoTrack,
  nextMusicTrack,
  seekMusicTo,
  seekVideoTo,
  stopMusic,
  stopVideo,
  subscribeMediaPlayerCommands,
  subscribeMediaPlayerState,
  toggleMusicPlayPause,
  toggleVideoPlayPause,
} from '../services/mediaPlayerStore';
import { openMediaExternalOption } from '../services/mediaSearchService';
import { showFloatingToast } from '../services/toastBus';
import { openDeepLink, resolvePlaceCardImage } from '../utils/assistantEngine';
import { sanitizePhoneForDial } from '../utils/capacitorBridge';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  AssistantMiniBrowser,
  AssistantMiniBrowserHandle,
} from './AssistantMiniBrowser';
import { Icon3D } from './Icon3D';
import {
  formatMediaClock,
  loadYouTubeIframeApi,
  YTPlayerInstance,
} from './LiquidMediaPlayer';

export interface ActiveEmbedState {
  type: 'maps_search' | 'maps_directions' | 'youtube';
  title: string;
  embedUrl: string;
  externalUrl: string;
  deepLinkUrl?: string;
  videoId?: string;
  placeCards?: AssistantPlaceCard[];
  expanded: boolean;
  gpsCoords?: { lat: number; lon: number };
  gpsStatusNote?: string;
}

interface TabWebProps {
  isTabActive: boolean;
  showMiniBrowser: boolean;
  onOpenMiniBrowser: (query?: string) => void;
  onCloseMiniBrowser: () => void;
  miniBrowserRef: React.RefObject<AssistantMiniBrowserHandle | null>;
  activeEmbed: ActiveEmbedState | null;
  onSetActiveEmbed: React.Dispatch<React.SetStateAction<ActiveEmbedState | null>>;
  onWakeWordToAssistant?: (remainder?: string) => void;
}

const AUTO_HIDE_AFTER_END_MS = 10_000;

export const TabWeb: React.FC<TabWebProps> = ({
  isTabActive,
  showMiniBrowser,
  onOpenMiniBrowser,
  onCloseMiniBrowser,
  miniBrowserRef,
  activeEmbed,
  onSetActiveEmbed,
  onWakeWordToAssistant,
}) => {
  const [playerState, setPlayerState] = useState<MediaPlayerState>(() =>
    getMediaPlayerState()
  );
  const [savedVolume, setSavedVolume] = useState<number>(() =>
    audioTaskManager.getSavedMediaVolume()
  );
  const [isDucked, setIsDucked] = useState<boolean>(() =>
    audioTaskManager.isDucked()
  );
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const [musicHideCountdownSec, setMusicHideCountdownSec] = useState<number | null>(null);
  const [videoHideCountdownSec, setVideoHideCountdownSec] = useState<number | null>(null);

  const videoYtHostRef = useRef<HTMLDivElement | null>(null);
  const videoYtPlayerRef = useRef<YTPlayerInstance | null>(null);
  const videoYtReadyRef = useRef(false);
  const activeVideoTrackRef = useRef(playerState.video.currentTrack);
  const isVideoPlayingRef = useRef(false);

  activeVideoTrackRef.current = playerState.video.currentTrack;
  isVideoPlayingRef.current = playerState.video.isPlaying;

  useEffect(() => {
    const unsubState = subscribeMediaPlayerState(setPlayerState);
    const unsubAudio = audioTaskManager.subscribe((snap) => {
      setSavedVolume(snap.savedMediaVolume);
      setIsDucked(snap.isDucked);
    });
    return () => {
      unsubState();
      unsubAudio();
    };
  }, []);

  // Ensure default full-screen browser is open whenever Tab Web is shown
  useEffect(() => {
    if (isTabActive && !showMiniBrowser) {
      onOpenMiniBrowser();
    }
  }, [isTabActive, showMiniBrowser, onOpenMiniBrowser]);

  // 10-second auto-hide timer when Music finishes and receives no new command
  useEffect(() => {
    const endedAt = playerState.music.endedAtMs;
    if (!endedAt || !playerState.music.currentTrack || playerState.music.isPlaying || playerState.music.isLoading) {
      setMusicHideCountdownSec(null);
      return;
    }

    const updateCountdown = () => {
      const elapsed = Date.now() - endedAt;
      const remainMs = AUTO_HIDE_AFTER_END_MS - elapsed;
      if (remainMs <= 0) {
        setMusicHideCountdownSec(null);
        stopMusic(true);
        return true;
      }
      setMusicHideCountdownSec(Math.ceil(remainMs / 1000));
      return false;
    };

    if (updateCountdown()) return;
    const interval = window.setInterval(() => {
      if (updateCountdown()) {
        window.clearInterval(interval);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [playerState.music.endedAtMs, playerState.music.currentTrack, playerState.music.isPlaying, playerState.music.isLoading]);

  // 10-second auto-hide timer when Video finishes and receives no new command
  useEffect(() => {
    const endedAt = playerState.video.endedAtMs;
    if (!endedAt || !playerState.video.currentTrack || playerState.video.isPlaying || playerState.video.isLoading) {
      setVideoHideCountdownSec(null);
      return;
    }

    const updateCountdown = () => {
      const elapsed = Date.now() - endedAt;
      const remainMs = AUTO_HIDE_AFTER_END_MS - elapsed;
      if (remainMs <= 0) {
        setVideoHideCountdownSec(null);
        stopVideo(true);
        return true;
      }
      setVideoHideCountdownSec(Math.ceil(remainMs / 1000));
      return false;
    };

    if (updateCountdown()) return;
    const interval = window.setInterval(() => {
      if (updateCountdown()) {
        window.clearInterval(interval);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [playerState.video.endedAtMs, playerState.video.currentTrack, playerState.video.isPlaying, playerState.video.isLoading]);

  // Back hardware support for video fullscreen in Tab Web (clean exit without black screen)
  useEffect(() => {
    if (!videoFullscreen || !isTabActive) return;
    return registerBackModalHandler('tab-web-video-fullscreen', () => {
      setVideoFullscreen(false);
      return true;
    });
  }, [videoFullscreen, isTabActive]);

  // Reset fullscreen safely when leaving Web tab or when video stops
  useEffect(() => {
    if (!isTabActive || !playerState.video.currentTrack) {
      setVideoFullscreen(false);
    }
  }, [isTabActive, playerState.video.currentTrack]);

  const stopVideoYtEngine = () => {
    if (videoYtPlayerRef.current) {
      try {
        videoYtPlayerRef.current.stopVideo();
      } catch {
        // Ignore
      }
      try {
        videoYtPlayerRef.current.destroy();
      } catch {
        // Ignore
      }
      videoYtPlayerRef.current = null;
      videoYtReadyRef.current = false;
    }
    if (videoYtHostRef.current) {
      videoYtHostRef.current.innerHTML = '';
    }
  };

  const applyVolumeToVideoEngine = (vol0To100: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(vol0To100)));
    if (videoYtPlayerRef.current && videoYtReadyRef.current) {
      try {
        videoYtPlayerRef.current.setVolume(clamped);
      } catch {
        // Ignore
      }
    }
  };

  // Mount dedicated Video Player YouTube IFrame engine (completely separate from Music Player)
  useEffect(() => {
    const track = playerState.video.currentTrack;
    if (!track || !track.playableInApp || track.isSearchOnly || !track.youtubeVideoId) {
      stopVideoYtEngine();
      return;
    }

    let cancelled = false;
    stopVideoYtEngine();

    const controller: MediaPlaybackController = {
      kind: 'movie',
      isPlaying: () => isVideoPlayingRef.current,
      pauseForInterrupt: () => {
        if (videoYtPlayerRef.current && videoYtReadyRef.current) {
          try {
            videoYtPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      },
      resumeFromInterrupt: () => {
        if (videoYtPlayerRef.current && videoYtReadyRef.current) {
          try {
            videoYtPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      },
      applyEffectiveVolume: (effectiveVol0To100) => {
        applyVolumeToVideoEngine(effectiveVol0To100);
      },
      stopAndRelease: stopVideoYtEngine,
    };
    audioTaskManager.registerMediaController(controller);

    const mountYt = async () => {
      const YT = await loadYouTubeIframeApi();
      if (cancelled || !videoYtHostRef.current) return;
      if (!YT?.Player) {
        _updateChannelTelemetry('video', {
          isLoading: false,
          isPlaying: false,
          errorMessage: 'Không tải được trình phát YouTube trong ứng dụng. Bấm "Mở trên YouTube" để xem ngay.',
        });
        return;
      }

      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      videoYtHostRef.current.innerHTML = '';
      videoYtHostRef.current.appendChild(mountEl);

      try {
        videoYtPlayerRef.current = new YT.Player(mountEl, {
          videoId: track.youtubeVideoId!,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            enablejsapi: 1,
            rel: 0,
            modestbranding: 1,
            controls: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              videoYtReadyRef.current = true;
              applyVolumeToVideoEngine(audioTaskManager.getEffectiveMediaVolume());
              try {
                const dur = e.target.getDuration();
                if (Number.isFinite(dur) && dur > 0) {
                  _updateChannelTelemetry('video', { durationSec: dur });
                }
                e.target.playVideo();
              } catch {
                // Autoplay blocked
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
              if (e.data === 1) {
                const dur = e.target.getDuration();
                _updateChannelTelemetry('video', {
                  isPlaying: true,
                  isLoading: false,
                  durationSec: Number.isFinite(dur) && dur > 0 ? dur : undefined,
                  errorMessage: null,
                  endedAtMs: null,
                });
              } else if (e.data === 3) {
                _updateChannelTelemetry('video', { isLoading: true });
              } else if (e.data === 2) {
                _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
              } else if (e.data === 0) {
                const curV = getMediaPlayerState().video;
                if (curV.queue.length > 1 && curV.currentIndex < curV.queue.length - 1) {
                  _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
                  nextVideoTrack();
                } else {
                  markChannelPlaybackEnded('video');
                }
              }
            },
            onError: () => {
              if (cancelled) return;
              _updateChannelTelemetry('video', {
                isPlaying: false,
                isLoading: false,
                errorMessage: 'Video này hạn chế nhúng trực tiếp hoặc cần mạng ổn định. Dùng nút "Mở trên YouTube" để xem ngay.',
              });
            },
          },
        });
      } catch {
        _updateChannelTelemetry('video', {
          isLoading: false,
          isPlaying: false,
          errorMessage: 'Không khởi tạo được trình phát video YouTube.',
        });
      }
    };

    void mountYt();

    return () => {
      cancelled = true;
      audioTaskManager.unregisterMediaController(controller);
      stopVideoYtEngine();
    };
  }, [playerState.video.currentTrack?.id]);

  // Poll playback position & duration for Video seek bar ONLY while actively playing
  useEffect(() => {
    if (!playerState.video.isPlaying || !playerState.video.currentTrack) return;
    const timer = window.setInterval(() => {
      const track = activeVideoTrackRef.current;
      if (!track || !videoYtPlayerRef.current || !videoYtReadyRef.current) return;
      try {
        const cur = videoYtPlayerRef.current.getCurrentTime();
        const dur = videoYtPlayerRef.current.getDuration();
        if (Number.isFinite(cur) && cur >= 0) {
          _updateChannelTelemetry('video', {
            currentTimeSec: cur,
            durationSec: Number.isFinite(dur) && dur > 0 ? dur : undefined,
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 450);
    return () => window.clearInterval(timer);
  }, [playerState.video.isPlaying, playerState.video.currentTrack?.id]);

  // Subscribe to Video channel commands ONLY
  useEffect(() => {
    return subscribeMediaPlayerCommands((cmd) => {
      if (cmd.target !== 'video') return;
      const track = activeVideoTrackRef.current;

      if (cmd.type === 'stop') {
        stopVideoYtEngine();
        return;
      }

      if (!track || !videoYtPlayerRef.current || !videoYtReadyRef.current) return;
      if (cmd.type === 'play') {
        try {
          applyVolumeToVideoEngine(audioTaskManager.getEffectiveMediaVolume());
          videoYtPlayerRef.current.playVideo();
        } catch {
          // Ignore
        }
      } else if (cmd.type === 'pause') {
        try {
          videoYtPlayerRef.current.pauseVideo();
          _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
        } catch {
          // Ignore
        }
      } else if (cmd.type === 'seek') {
        try {
          videoYtPlayerRef.current.seekTo(cmd.seconds, true);
          _updateChannelTelemetry('video', { currentTimeSec: cmd.seconds });
        } catch {
          // Ignore
        }
      }
    });
  }, []);

  const music = playerState.music;
  const video = playerState.video;
  const musicTrack = music.currentTrack;
  const videoTrack = video.currentTrack;
  const hasMultipleMusic = music.queue.length > 1;
  const hasMultipleVideo = video.queue.length > 1;

  return (
    <div className="space-y-4 pb-3">
      {/* ======================== 1. TRÌNH PHÁT NHẠC (CHỈ HIỆN KHI ĐANG PHÁT / ĐƯỢC MỞ) ======================== */}
      {musicTrack && (
        <section
          aria-label="Trình phát nhạc"
          className="app-card p-4 space-y-3.5 border border-sky-300/60"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-md shrink-0">
                <Music2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold truncate">
                  Trình phát nhạc
                </h3>
                <p className="text-[11px] app-text-muted truncate">
                  {musicTrack.sourceLabel}
                  {isDucked ? ' · Đang giảm âm nhường giọng Trợ lý' : ''}
                  {musicHideCountdownSec !== null ? ` · Tự ẩn sau ${musicHideCountdownSec}s` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => stopMusic(true)}
              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-600 dark:text-rose-300 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng nhạc</span>
            </button>
          </div>

          <div className="app-card-muted p-3.5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-gradient-to-br from-sky-500/30 to-indigo-600/40 border border-white/60 flex items-center justify-center shrink-0 shadow">
                {musicTrack.thumbnailUrl ? (
                  <img
                    src={musicTrack.thumbnailUrl}
                    alt={musicTrack.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className="w-6 h-6 text-sky-600 dark:text-sky-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 block truncate">
                  {music.isLoading
                    ? 'Đang tải âm thanh...'
                    : music.isPlaying
                      ? 'Đang phát nhạc'
                      : musicHideCountdownSec !== null
                        ? `Đã phát xong · Tự ẩn sau ${musicHideCountdownSec} giây`
                        : 'Đang tạm dừng'}
                </span>
                <p className="text-sm sm:text-base font-extrabold truncate mt-0.5">
                  {musicTrack.title}
                </p>
                <p className="text-xs app-text-muted truncate">
                  {musicTrack.artist || 'Nhạc trực tuyến'}
                </p>
              </div>
            </div>

            {(music.searchNotice || music.errorMessage) && (
              <p className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                {music.errorMessage || music.searchNotice}
              </p>
            )}

            {/* Seekable Music Progress Bar */}
            <div>
              <input
                type="range"
                min={0}
                max={music.durationSec ?? 0}
                step={0.5}
                value={
                  music.durationSec
                    ? Math.min(music.currentTimeSec, music.durationSec)
                    : 0
                }
                disabled={!music.durationSec}
                onChange={(e) => seekMusicTo(Number(e.target.value))}
                aria-label="Tua tiến trình bài hát"
                className="h-2 w-full cursor-pointer accent-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] font-bold tabular-nums app-text-muted">
                <span>{formatMediaClock(music.currentTimeSec)}</span>
                <span>{formatMediaClock(music.durationSec)}</span>
              </div>
            </div>

            {/* Music Transport Buttons: Lùi bài / Tạm dừng - Phát / Qua bài */}
            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => prevMusicTrack()}
                aria-label="Lùi bài"
                className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <SkipBack className="w-4 h-4" />
                <span>Lùi bài</span>
              </button>

              <button
                type="button"
                onClick={() => toggleMusicPlayPause(true)}
                aria-label={music.isPlaying ? 'Tạm dừng' : 'Phát'}
                className="min-h-[48px] px-5 rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white font-extrabold text-xs flex items-center gap-2 shadow-lg hover:scale-[1.03] active:scale-95 transition-transform cursor-pointer"
              >
                {music.isLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : music.isPlaying ? (
                  <Pause className="w-5 h-5" />
                ) : (
                  <Play className="w-5 h-5" />
                )}
                <span>{music.isPlaying ? 'Tạm dừng' : 'Phát'}</span>
              </button>

              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => nextMusicTrack()}
                aria-label="Qua bài"
                className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <span>Qua bài</span>
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Volume control */}
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  audioTaskManager.setUserMediaVolume(savedVolume > 0 ? 0 : 75)
                }
                aria-label="Bật hoặc tắt tiếng nhạc"
                className="text-sky-600 dark:text-sky-300 cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
              >
                {savedVolume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={savedVolume}
                onChange={(e) =>
                  audioTaskManager.setUserMediaVolume(Number(e.target.value))
                }
                aria-label="Âm lượng trình phát nhạc"
                className="h-1.5 flex-1 cursor-pointer accent-sky-500"
              />
              <span className="text-xs font-bold tabular-nums w-9 text-right">
                {savedVolume}%
              </span>
            </div>

            {/* External options + Queue */}
            {musicTrack.externalOptions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/30">
                {musicTrack.externalOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      audioTaskManager.markExternalAppOpened();
                      void openMediaExternalOption(opt);
                    }}
                    className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}

            {music.queue.length > 1 && (
              <div className="pt-1 border-t border-white/30 space-y-1.5 max-h-36 overflow-y-auto pr-1">
                <p className="text-[11px] font-extrabold app-text-muted uppercase tracking-wider">
                  Danh sách bài hát ({music.queue.length})
                </p>
                {music.queue.map((item, idx) => {
                  const active = idx === music.currentIndex;
                  return (
                    <button
                      key={`${item.id}-${idx}`}
                      type="button"
                      onClick={() => playMusicTrackList(music.queue, idx)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 border border-sky-400/60 font-extrabold'
                          : 'hover:bg-white/30 font-semibold'
                      }`}
                    >
                      <span className="truncate">
                        {idx + 1}. {item.title}
                      </span>
                      <span className="text-[10px] app-text-muted shrink-0">
                        {item.artist}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ======================== 2. TRÌNH XEM VIDEO (RIÊNG BIỆT, CHỈ HIỆN KHI ĐANG XEM) ======================== */}
      {videoTrack && (
        <section
          aria-label="Trình xem video"
          className="app-card p-4 space-y-3.5 border border-purple-300/60"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-purple-500 to-rose-600 text-white flex items-center justify-center shadow-md shrink-0">
                <Film className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold truncate">
                  Trình xem video
                </h3>
                <p className="text-[11px] app-text-muted truncate">
                  {videoTrack.sourceLabel} · Tách riêng hoàn toàn với Trình phát nhạc
                  {videoHideCountdownSec !== null ? ` · Tự ẩn sau ${videoHideCountdownSec}s` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => stopVideo(true)}
              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-600 dark:text-rose-300 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng video</span>
            </button>
          </div>

          <div className="app-card-muted p-3.5 space-y-3">
            <div
              className={
                videoFullscreen
                  ? 'fixed inset-0 z-[95] bg-black flex flex-col justify-center p-2 sm:p-6'
                  : 'relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-white/30 shadow-lg'
              }
            >
              {videoFullscreen && (
                <div className="flex items-center justify-between gap-2 pb-2 text-white shrink-0">
                  <span className="text-xs sm:text-sm font-extrabold truncate">
                    {videoTrack.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVideoFullscreen(false)}
                    className="rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                  >
                    Thu nhỏ
                  </button>
                </div>
              )}
              <div
                className={
                  videoFullscreen
                    ? 'relative w-full flex-1 max-h-[82vh] rounded-2xl overflow-hidden bg-black'
                    : 'w-full h-full'
                }
              >
                <div ref={videoYtHostRef} className="w-full h-full" />
              </div>
            </div>

            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm sm:text-base font-extrabold truncate">
                  {videoTrack.title}
                </p>
                <p className="text-xs app-text-muted truncate">
                  {videoTrack.artist || 'YouTube Video'}
                  {videoHideCountdownSec !== null ? ` · Tự ẩn sau ${videoHideCountdownSec} giây` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVideoFullscreen((v) => !v)}
                aria-label={videoFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                className="btn-glass-secondary min-h-[36px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                {videoFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{videoFullscreen ? 'Thu gọn' : 'Toàn màn hình'}</span>
              </button>
            </div>

            {video.errorMessage && (
              <p className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                {video.errorMessage}
              </p>
            )}

            {/* Seekable Video Progress Bar */}
            <div>
              <input
                type="range"
                min={0}
                max={video.durationSec ?? 0}
                step={0.5}
                value={
                  video.durationSec
                    ? Math.min(video.currentTimeSec, video.durationSec)
                    : 0
                }
                disabled={!video.durationSec}
                onChange={(e) => seekVideoTo(Number(e.target.value))}
                aria-label="Tua tiến trình video"
                className="h-2 w-full cursor-pointer accent-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] font-bold tabular-nums app-text-muted">
                <span>{formatMediaClock(video.currentTimeSec)}</span>
                <span>{formatMediaClock(video.durationSec)}</span>
              </div>
            </div>

            {/* Video Transport Buttons: Video trước / Tạm dừng - Phát / Qua video */}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                disabled={!hasMultipleVideo}
                onClick={() => prevVideoTrack()}
                aria-label="Video trước"
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <SkipBack className="w-4 h-4" />
                <span>Video trước</span>
              </button>

              <button
                type="button"
                onClick={() => toggleVideoPlayPause(true)}
                aria-label={video.isPlaying ? 'Tạm dừng video' : 'Phát video'}
                className="min-h-[48px] px-5 rounded-full bg-gradient-to-br from-purple-500 to-rose-600 text-white font-extrabold text-xs flex items-center gap-2 shadow-lg hover:scale-[1.03] active:scale-95 transition-transform cursor-pointer"
              >
                {video.isLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : video.isPlaying ? (
                  <Pause className="w-5 h-5" />
                ) : (
                  <Play className="w-5 h-5" />
                )}
                <span>{video.isPlaying ? 'Tạm dừng' : 'Phát video'}</span>
              </button>

              <button
                type="button"
                disabled={!hasMultipleVideo}
                onClick={() => nextVideoTrack()}
                aria-label="Qua video"
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <span>Qua video</span>
                <SkipForward className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void openChannelInExternal('video', 'youtube')}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở trên YouTube</span>
              </button>
            </div>

            {video.queue.length > 1 && (
              <div className="pt-1 border-t border-white/30 space-y-1.5 max-h-36 overflow-y-auto pr-1">
                <p className="text-[11px] font-extrabold app-text-muted uppercase tracking-wider">
                  Danh sách video ({video.queue.length})
                </p>
                {video.queue.map((item, idx) => {
                  const active = idx === video.currentIndex;
                  return (
                    <button
                      key={`${item.id}-${idx}`}
                      type="button"
                      onClick={() => playVideoTrackList(video.queue, idx)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? 'bg-purple-500/20 border border-purple-400/60 font-extrabold'
                          : 'hover:bg-white/30 font-semibold'
                      }`}
                    >
                      <span className="truncate">
                        {idx + 1}. {item.title}
                      </span>
                      <span className="text-[10px] app-text-muted shrink-0">
                        {item.artist}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ======================== 3. BẢN ĐỒ TÌM ĐƯỜNG GOOGLE MAPS VỚI GPS THỰC ======================== */}
      {activeEmbed && (
        <div
          className={`app-card overflow-hidden flex flex-col ${
            activeEmbed.expanded && isTabActive
              ? 'fixed inset-x-0 top-0 bottom-[calc(82px+env(safe-area-inset-bottom,0px))] lg:bottom-0 z-[37] rounded-none border-x-0'
              : activeEmbed.expanded
                ? 'min-h-[calc(100dvh-180px)]'
                : 'min-h-[320px]'
          }`}
          style={
            activeEmbed.expanded && isTabActive
              ? { paddingTop: 'max(0.45rem, env(safe-area-inset-top, 0px))' }
              : undefined
          }
        >
          <div className="px-3.5 py-2 border-b border-white/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Icon3D
                name={activeEmbed.type === 'youtube' ? 'music' : 'address'}
                size={28}
              />
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-extrabold truncate block">
                  {activeEmbed.title}
                </span>
                {activeEmbed.gpsStatusNote && (
                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1 truncate">
                    <Navigation className="w-3 h-3 shrink-0" />
                    <span>{activeEmbed.gpsStatusNote}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openDeepLink(
                    activeEmbed.deepLinkUrl || activeEmbed.externalUrl,
                    activeEmbed.externalUrl
                  )
                }
                className="btn-glass-3d min-h-[34px] px-2.5 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>
                  {activeEmbed.type === 'youtube'
                    ? 'Mở app YouTube'
                    : 'Mở Google Maps'}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetActiveEmbed((prev) =>
                    prev ? { ...prev, expanded: !prev.expanded } : null
                  )
                }
                aria-label={activeEmbed.expanded ? 'Thu gọn bản đồ' : 'Mở rộng bản đồ toàn màn hình'}
                className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                {activeEmbed.expanded ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{activeEmbed.expanded ? 'Thu gọn' : 'Toàn màn hình'}</span>
              </button>
              <button
                type="button"
                onClick={() => onSetActiveEmbed(null)}
                className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
            {activeEmbed.type !== 'youtube' && (
              <iframe
                title={activeEmbed.title}
                src={activeEmbed.embedUrl}
                allow="autoplay; encrypted-media; geolocation; picture-in-picture"
                allowFullScreen
                className={`w-full border-0 bg-white ${
                  activeEmbed.placeCards
                    ? 'h-56 sm:h-64 shrink-0'
                    : activeEmbed.expanded
                      ? 'flex-1 min-h-[60vh]'
                      : 'h-64'
                }`}
              />
            )}

            {activeEmbed.placeCards && activeEmbed.placeCards.length > 0 && (
              <div className="p-3 space-y-2.5 overflow-y-auto">
                {activeEmbed.placeCards.map((place, idx) => {
                  const fallbackPlaceImg = resolvePlaceCardImage(
                    place.name,
                    activeEmbed.title,
                    idx
                  );
                  const placeThumbSrc =
                    place.image && !place.image.includes('vl_business_logo')
                      ? place.image
                      : fallbackPlaceImg;

                  return (
                  <div
                    key={idx}
                    className="app-card-muted p-3 flex flex-col sm:flex-row gap-3"
                  >
                    <img
                      src={placeThumbSrc}
                      alt={place.name}
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallbackApplied === '1') return;
                        img.dataset.fallbackApplied = '1';
                        img.src = fallbackPlaceImg;
                      }}
                      className="w-full sm:w-24 h-28 sm:h-24 rounded-2xl object-cover shrink-0 border border-white/70 bg-slate-100 dark:bg-slate-800"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-sm font-extrabold truncate">{place.name}</p>
                      <p className="text-xs font-bold text-amber-600 dark:text-amber-300">
                        ★ {place.rating} · {place.reviews}
                      </p>
                      <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        {place.status}
                      </p>
                      <p className="text-xs app-text-muted truncate">{place.address}</p>

                      <div className="flex flex-wrap gap-1.5 pt-1.5">
                        <a
                          href={`https://www.google.com/search?q=${encodeURIComponent(`menu ${place.name}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold"
                        >
                          Menu
                        </a>
                        {place.phone && (
                          <button
                            type="button"
                            onClick={() => {
                              const dial = sanitizePhoneForDial(place.phone || '');
                              if (!dial) {
                                showFloatingToast({
                                  severity: 'warning',
                                  title: 'Thiếu số điện thoại hợp lệ',
                                  message: `Địa điểm "${place.name}" chưa có số điện thoại hợp lệ để gọi.`,
                                });
                                return;
                              }
                              openDeepLink(`tel:${dial}`, `tel:${dial}`);
                            }}
                            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Gọi
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const originStr = activeEmbed.gpsCoords
                              ? `${activeEmbed.gpsCoords.lat},${activeEmbed.gpsCoords.lon}`
                              : 'Current+Location';
                            const dirUrl = `https://maps.google.com/maps?saddr=${originStr}&daddr=${encodeURIComponent(place.directionsQuery)}&output=embed`;
                            onSetActiveEmbed({
                              type: 'maps_directions',
                              title: `Chỉ đường tới ${place.name}`,
                              embedUrl: dirUrl,
                              externalUrl: `https://www.google.com/maps/dir/?api=1&${
                                activeEmbed.gpsCoords
                                  ? `origin=${activeEmbed.gpsCoords.lat},${activeEmbed.gpsCoords.lon}&`
                                  : ''
                              }destination=${encodeURIComponent(place.directionsQuery)}`,
                              deepLinkUrl: `comgooglemaps://?daddr=${encodeURIComponent(place.directionsQuery)}`,
                              expanded: true,
                              gpsCoords: activeEmbed.gpsCoords,
                              gpsStatusNote: activeEmbed.gpsStatusNote,
                            });
                          }}
                          className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                        >
                          Đường đi
                        </button>
                        {place.website && (
                          <a
                            href={place.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold"
                          >
                            Trang web
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.share) {
                              navigator
                                .share({
                                  title: place.name,
                                  text: `${place.name} - ${place.address}`,
                                  url: place.website || activeEmbed.externalUrl,
                                })
                                .catch(() => {});
                            } else {
                              openDeepLink('zalo://', 'https://zalo.me/');
                            }
                          }}
                          className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                        >
                          Chia sẻ
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================== 4. TRÌNH DUYỆT WEB TOÀN MÀN HÌNH (MẶC ĐỊNH) ======================== */}
      <AssistantMiniBrowser
        ref={miniBrowserRef}
        open={showMiniBrowser}
        isTabActive={isTabActive}
        fullScreenMode
        hasBlockingOverlay={Boolean(activeEmbed)}
        onBeforeManualSearch={() => {
          stopMusic(true);
          stopVideo(true);
          onSetActiveEmbed(null);
        }}
        onWakeWordToAssistant={onWakeWordToAssistant}
        onClose={onCloseMiniBrowser}
        onStatusToast={(msg) =>
          showFloatingToast({
            severity: 'info',
            title: 'Trình duyệt Web',
            message: msg,
          })
        }
      />
    </div>
  );
};
