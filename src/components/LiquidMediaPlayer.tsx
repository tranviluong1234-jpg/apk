import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  EyeOff,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { audioTaskManager, MediaPlaybackController } from '../services/audioTaskManager';
import {
  _updateMediaTelemetry,
  closeAndStopMedia,
  MediaPlayerState,
  nextTrack,
  openCurrentInExternal,
  prevTrack,
  seekTo,
  setMediaViewMode,
  subscribeMediaPlayerCommands,
  subscribeMediaPlayerState,
  togglePlayPause,
  toggleVideoExpanded,
} from '../services/mediaPlayerStore';
import { openMediaExternalOption } from '../services/mediaSearchService';
import { showFloatingToast } from '../services/toastBus';
import { registerBackModalHandler } from '../utils/backNavigation';

interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement,
    config: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
        onError?: (e: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTGlobal | null> | null = null;

function loadYouTubeIframeApi(): Promise<YTGlobal | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(window.YT?.Player ? window.YT : null), 9000);
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      try {
        prevReady?.();
      } catch {
        // Ignore
      }
      resolve(window.YT?.Player ? window.YT : null);
    };
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        resolve(null);
      };
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const LiquidMediaPlayer: React.FC = () => {
  const [playerState, setPlayerState] = useState<MediaPlayerState>(() => ({
    queue: [],
    currentIndex: -1,
    currentTrack: null,
    isPlaying: false,
    isLoading: false,
    currentTimeSec: 0,
    durationSec: null,
    viewMode: 'closed',
    videoExpanded: false,
    errorMessage: null,
    searchNotice: null,
  }));
  const [savedVolume, setSavedVolume] = useState<number>(() => audioTaskManager.getSavedMediaVolume());
  const [isDucked, setIsDucked] = useState<boolean>(() => audioTaskManager.isDucked());

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytStageWrapperRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const activeTrackRef = useRef(playerState.currentTrack);
  const isPlayingRef = useRef(false);
  const miniBubbleRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    x: number;
    y: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    x: 0,
    y: 0,
  });

  activeTrackRef.current = playerState.currentTrack;
  isPlayingRef.current = playerState.isPlaying;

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

  useEffect(() => {
    if (playerState.viewMode !== 'full') return;
    return registerBackModalHandler('liquid-media-player-full', () => {
      setMediaViewMode('mini');
      return true;
    });
  }, [playerState.viewMode]);

  const stopEngines = () => {
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore
      }
    }
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.stopVideo();
      } catch {
        // Ignore
      }
      try {
        ytPlayerRef.current.destroy();
      } catch {
        // Ignore
      }
      ytPlayerRef.current = null;
      ytReadyRef.current = false;
    }
    if (ytHostRef.current) {
      ytHostRef.current.innerHTML = '';
    }
  };

  const applyVolumeToActiveEngine = (effectiveVol0To100: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(effectiveVol0To100)));
    if (audioRef.current) {
      audioRef.current.volume = clamped / 100;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.setVolume(clamped);
      } catch {
        // Ignore
      }
    }
  };

  // Mount / load whenever currentTrack.id changes
  useEffect(() => {
    const track = playerState.currentTrack;
    if (!track || !track.playableInApp || track.isSearchOnly) {
      stopEngines();
      return;
    }

    let cancelled = false;
    stopEngines();

    const controller: MediaPlaybackController = {
      kind: track.kind,
      isPlaying: () => isPlayingRef.current,
      pauseForInterrupt: () => {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.pause();
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      },
      resumeFromInterrupt: () => {
        if (track.audioPreviewUrl && audioRef.current) {
          void audioRef.current.play().catch(() => {});
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      },
      applyEffectiveVolume: applyVolumeToActiveEngine,
      stopAndRelease: stopEngines,
    };

    audioTaskManager.registerMediaController(controller);

    let ytStartupTimer: number | null = null;
    if (track.audioPreviewUrl && audioRef.current) {
      const audio = audioRef.current;
      audio.src = track.audioPreviewUrl;
      audio.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
      audio.play().catch(() => {
        if (!cancelled) {
          _updateMediaTelemetry({
            isPlaying: false,
            isLoading: false,
            errorMessage: 'Trình duyệt chặn tự phát. Vui lòng chạm nút Phát.',
          });
        }
      });
    } else if (track.youtubeVideoId) {
      const videoId = track.youtubeVideoId;
      let startedPlayback = false;
      ytStartupTimer = window.setTimeout(() => {
        if (cancelled || startedPlayback || isPlayingRef.current) return;
        _updateMediaTelemetry({
          isPlaying: false,
          isLoading: false,
          errorMessage: 'Không tự phát được video nhúng trong app. Chạm "Mở bằng YouTube" để nghe ngay.',
        });
        audioTaskManager.notifyMediaPlaybackState(false, false);
        showFloatingToast({
          severity: 'warning',
          title: 'Video chưa thể phát nhúng',
          message: `Bấm "Mở YouTube" để phát "${track.title}" ngay trong ứng dụng YouTube.`,
          actions: [
            {
              label: 'Mở YouTube',
              primary: true,
              onClick: () => {
                void openCurrentInExternal('youtube');
              },
            },
          ],
        });
      }, 7500);

      void loadYouTubeIframeApi().then((YT) => {
        if (cancelled || !YT?.Player || !ytHostRef.current) {
          if (ytStartupTimer !== null) {
            window.clearTimeout(ytStartupTimer);
            ytStartupTimer = null;
          }
          if (!cancelled && !YT?.Player) {
            _updateMediaTelemetry({
              isPlaying: false,
              isLoading: false,
              errorMessage: 'Không tải được trình phát YouTube nhúng. Hãy bấm "Mở bằng YouTube".',
            });
          }
          return;
        }
        ytHostRef.current.innerHTML = '';
        const mountNode = document.createElement('div');
        mountNode.className = 'h-full w-full';
        ytHostRef.current.appendChild(mountNode);

        ytPlayerRef.current = new YT.Player(mountNode, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              const eff = audioTaskManager.getEffectiveMediaVolume();
              try {
                e.target.setVolume(eff);
                const realDur = e.target.getDuration();
                if (Number.isFinite(realDur) && realDur > 0) {
                  _updateMediaTelemetry({ durationSec: realDur });
                }
                e.target.playVideo();
              } catch {
                // Ignore
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              // YT states: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
              if (e.data === 1) {
                startedPlayback = true;
                if (ytStartupTimer !== null) {
                  window.clearTimeout(ytStartupTimer);
                  ytStartupTimer = null;
                }
                const realDur = e.target.getDuration();
                _updateMediaTelemetry({
                  isPlaying: true,
                  isLoading: false,
                  errorMessage: null,
                  durationSec: Number.isFinite(realDur) && realDur > 0 ? realDur : null,
                });
                audioTaskManager.notifyMediaPlaybackState(true, false);
              } else if (e.data === 2) {
                _updateMediaTelemetry({ isPlaying: false, isLoading: false });
                audioTaskManager.notifyMediaPlaybackState(false, false);
              } else if (e.data === 3) {
                _updateMediaTelemetry({ isLoading: true });
              } else if (e.data === 0) {
                _updateMediaTelemetry({ isPlaying: false, isLoading: false });
                audioTaskManager.notifyMediaPlaybackState(false, false);
                nextTrack();
              }
            },
            onError: (e) => {
              if (cancelled) return;
              if (ytStartupTimer !== null) {
                window.clearTimeout(ytStartupTimer);
                ytStartupTimer = null;
              }
              const code = e.data;
              const reason =
                code === 101 || code === 150 || code === 152
                  ? 'Chủ sở hữu video không cho phát nhúng trong app. Vui lòng mở trực tiếp trên YouTube.'
                  : `YouTube không phát được video này (mã ${code}). Hãy mở bằng YouTube.`;
              _updateMediaTelemetry({
                isPlaying: false,
                isLoading: false,
                errorMessage: reason,
              });
              audioTaskManager.notifyMediaPlaybackState(false, false);
              showFloatingToast({
                severity: 'warning',
                title: 'Không thể phát nhúng',
                message: reason,
                actions: [
                  {
                    label: 'Mở YouTube',
                    primary: true,
                    onClick: () => {
                      void openCurrentInExternal('youtube');
                    },
                  },
                ],
              });
            },
          },
        });
      });
    }

    return () => {
      cancelled = true;
      if (ytStartupTimer !== null) {
        window.clearTimeout(ytStartupTimer);
      }
    };
  }, [playerState.currentTrack?.id]);

  // Poll real currentTime & duration ONLY from the active YouTube IFrame Player API instance
  useEffect(() => {
    const track = playerState.currentTrack;
    if (!track?.youtubeVideoId || !playerState.isPlaying) return;
    const timer = window.setInterval(() => {
      const yt = ytPlayerRef.current;
      if (!yt || !ytReadyRef.current) return;
      try {
        const ytState = yt.getPlayerState();
        if (ytState !== 1) return;
        const t = yt.getCurrentTime();
        const d = yt.getDuration();
        _updateMediaTelemetry({
          currentTimeSec: Number.isFinite(t) && t >= 0 ? t : 0,
          durationSec: Number.isFinite(d) && d > 0 ? d : null,
        });
      } catch {
        // Ignore polling errors if destroyed mid-tick
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [playerState.currentTrack?.id, playerState.currentTrack?.youtubeVideoId, playerState.isPlaying]);

  // Handle imperative commands from store/voice controls
  useEffect(() => {
    return subscribeMediaPlayerCommands((cmd) => {
      const track = activeTrackRef.current;
      if (cmd.type === 'stop') {
        stopEngines();
        return;
      }
      if (!track) return;
      if (cmd.type === 'play') {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
          audioTaskManager.notifyMediaPlaybackState(true, cmd.byUser);
          void audioRef.current.play().catch(() => {
            _updateMediaTelemetry({
              isPlaying: false,
              errorMessage: 'Không thể tự phát. Vui lòng chạm nút Phát.',
            });
          });
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          audioTaskManager.notifyMediaPlaybackState(true, cmd.byUser);
          try {
            ytPlayerRef.current.setVolume(audioTaskManager.getEffectiveMediaVolume());
            ytPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      } else if (cmd.type === 'pause') {
        audioTaskManager.notifyMediaPlaybackState(false, cmd.byUser);
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.pause();
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      } else if (cmd.type === 'seek') {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.currentTime = cmd.seconds;
          _updateMediaTelemetry({ currentTimeSec: cmd.seconds });
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.seekTo(cmd.seconds, true);
            _updateMediaTelemetry({ currentTimeSec: cmd.seconds });
          } catch {
            // Ignore
          }
        }
      }
    });
  }, []);

  // Re-apply drag position when returning to mini mode
  useEffect(() => {
    if (playerState.viewMode === 'mini' && miniBubbleRef.current) {
      const { x, y } = dragStateRef.current;
      miniBubbleRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, [playerState.viewMode]);

  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current.dragging = true;
    dragStateRef.current.moved = false;
    dragStateRef.current.startX = e.clientX;
    dragStateRef.current.startY = e.clientY;
    dragStateRef.current.originX = dragStateRef.current.x;
    dragStateRef.current.originY = dragStateRef.current.y;
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag.dragging || !miniBubbleRef.current) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
    const maxOffsetX = Math.max(0, window.innerWidth - miniBubbleRef.current.offsetWidth - 16);
    const maxOffsetY = Math.max(0, window.innerHeight - miniBubbleRef.current.offsetHeight - 110);
    drag.x = Math.max(-maxOffsetX / 2, Math.min(maxOffsetX / 2, drag.originX + dx));
    drag.y = Math.max(-maxOffsetY, Math.min(16, drag.originY + dy));
    miniBubbleRef.current.style.transform = `translate3d(${drag.x}px, ${drag.y}px, 0)`;
  };

  const handleDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.dragging) return;
    dragStateRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleFullscreenVideo = () => {
    const el = ytStageWrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    }
  };

  const track = playerState.currentTrack;
  const hasMultiplePlayable = playerState.queue.length > 1;
  const isYouTube = Boolean(track?.youtubeVideoId);
  const showYouTubeVisibly = Boolean(track && isYouTube && playerState.viewMode === 'full');

  return (
    <>
      {/* Headless real <audio> element for legal AAC previews */}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          _updateMediaTelemetry({
            durationSec: Number.isFinite(d) && d > 0 ? d : null,
          });
        }}
        onTimeUpdate={(e) => {
          _updateMediaTelemetry({ currentTimeSec: e.currentTarget.currentTime || 0 });
        }}
        onPlay={() => {
          _updateMediaTelemetry({ isPlaying: true, isLoading: false, errorMessage: null });
          audioTaskManager.notifyMediaPlaybackState(true, false);
        }}
        onPause={() => {
          _updateMediaTelemetry({ isPlaying: false, isLoading: false });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
        onWaiting={() => _updateMediaTelemetry({ isLoading: true })}
        onEnded={() => {
          _updateMediaTelemetry({ isPlaying: false, isLoading: false });
          audioTaskManager.notifyMediaPlaybackState(false, false);
          nextTrack();
        }}
        onError={() => {
          _updateMediaTelemetry({
            isPlaying: false,
            isLoading: false,
            errorMessage: 'Không thể tải luồng âm thanh. Vui lòng thử mở trên YouTube.',
          });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
      />

      {/* Persistent YouTube IFrame container: kept mounted off-screen during mini/hidden so audio continues uninterrupted */}
      <div
        ref={ytStageWrapperRef}
        data-no-tab-swipe="true"
        className={
          showYouTubeVisibly
            ? playerState.videoExpanded
              ? 'fixed inset-x-2 top-14 z-[83] mx-auto aspect-video max-h-[58vh] w-full max-w-4xl overflow-hidden rounded-2xl border border-white/25 bg-black shadow-2xl'
              : 'fixed inset-x-6 top-[110px] z-[83] mx-auto aspect-video max-h-[240px] w-auto max-w-[440px] overflow-hidden rounded-2xl border border-white/25 bg-black shadow-2xl'
            : 'pointer-events-none fixed -left-[9999px] -top-[9999px] h-[2px] w-[2px] overflow-hidden opacity-0'
        }
      >
        <div ref={ytHostRef} className="h-full w-full" />
      </div>

      {/* Hidden-but-active restore chip */}
      {track && playerState.viewMode === 'hidden' && (
        <button
          type="button"
          data-no-tab-swipe="true"
          onClick={() => setMediaViewMode('mini')}
          className="fixed bottom-[86px] left-3 z-[68] flex max-w-[200px] items-center gap-2 rounded-full border border-white/40 bg-slate-900/85 px-3 py-1.5 text-left text-white shadow-xl backdrop-blur-xl transition hover:bg-slate-800/90"
        >
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
              playerState.isPlaying ? 'bg-sky-500 text-white animate-pulse' : 'bg-white/15 text-slate-200'
            }`}
          >
            {track.kind === 'movie' ? <Film className="h-3.5 w-3.5" /> : <Music2 className="h-3.5 w-3.5" />}
          </span>
          <span className="truncate text-[11px] font-semibold">{track.title}</span>
        </button>
      )}

      {/* Draggable Floating Mini Bubble */}
      {track && playerState.viewMode === 'mini' && (
        <div
          ref={miniBubbleRef}
          data-no-tab-swipe="true"
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerUp}
          className="fixed bottom-[86px] left-1/2 z-[69] w-[min(94vw,420px)] -ml-[min(47vw,210px)] cursor-grab touch-none rounded-2xl border border-white/35 bg-slate-900/86 p-2.5 text-white shadow-2xl backdrop-blur-2xl active:cursor-grabbing"
        >
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMediaViewMode('full')}
              className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/25 bg-gradient-to-br from-sky-500/40 to-indigo-600/50"
              aria-label="Mở rộng trình phát"
            >
              {track.thumbnailUrl ? (
                <img src={track.thumbnailUrl} alt={track.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  {track.kind === 'movie' ? <Film className="h-5 w-5" /> : <Music2 className="h-5 w-5" />}
                </div>
              )}
            </button>

            <button
              type="button"
              onClick={() => setMediaViewMode('full')}
              className="min-w-0 flex-1 text-left"
            >
              <p className="truncate text-xs font-bold text-white">{track.title}</p>
              <p className="truncate text-[10px] text-sky-200/90">
                {track.artist} · {track.sourceLabel}
              </p>
              <p className="text-[10px] tabular-nums text-slate-400">
                {formatClock(playerState.currentTimeSec)} / {formatClock(playerState.durationSec)}
                {isDucked ? ' · Đang giảm nhẹ' : ''}
              </p>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              {hasMultiplePlayable && (
                <button
                  type="button"
                  onClick={() => prevTrack()}
                  aria-label="Bài trước"
                  className="rounded-lg p-1.5 text-slate-200 hover:bg-white/15"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
              )}

              {track.playableInApp && (
                <button
                  type="button"
                  onClick={() => togglePlayPause(true)}
                  aria-label={playerState.isPlaying ? 'Tạm dừng' : 'Phát'}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500 text-white shadow hover:bg-sky-400"
                >
                  {playerState.isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : playerState.isPlaying ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 ml-0.5" />
                  )}
                </button>
              )}

              {hasMultiplePlayable && (
                <button
                  type="button"
                  onClick={() => nextTrack()}
                  aria-label="Bài tiếp"
                  className="rounded-lg p-1.5 text-slate-200 hover:bg-white/15"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setMediaViewMode('hidden')}
                aria-label="Ẩn trình phát (vẫn phát)"
                title="Ẩn nhưng vẫn phát"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={closeAndStopMedia}
                aria-label="Tắt trình phát"
                title="Dừng và đóng"
                className="rounded-lg p-1.5 text-slate-300 hover:bg-rose-500/30 hover:text-rose-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Liquid Glass 3D Media Player Modal */}
      {track && playerState.viewMode === 'full' && (
        <div
          data-no-tab-swipe="true"
          className="fixed inset-0 z-[80] flex flex-col justify-end bg-slate-950/75 p-3 backdrop-blur-xl sm:items-center sm:justify-center"
          onClick={() => setMediaViewMode('mini')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-y-auto rounded-3xl border border-white/25 bg-gradient-to-b from-slate-900/95 via-slate-900/92 to-slate-950/98 p-4 text-white shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3">
              <button
                type="button"
                onClick={() => setMediaViewMode('mini')}
                className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/20"
              >
                <ChevronDown className="h-4 w-4" />
                Thu nhỏ
              </button>
              <span className="truncate text-[11px] font-bold uppercase tracking-wider text-sky-300">
                {track.kind === 'movie' ? 'Trình phát Phim' : 'Trình phát Nhạc'} · {track.sourceLabel}
              </span>
              <button
                type="button"
                onClick={closeAndStopMedia}
                aria-label="Đóng và dừng phát"
                className="rounded-xl bg-white/10 p-1.5 text-slate-200 hover:bg-rose-500/35"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Visual stage: reserves space for the persistent YouTube frame above or displays album artwork */}
            {isYouTube ? (
              <div className={playerState.videoExpanded ? 'h-[50vh] w-full' : 'h-[236px] w-full'} />
            ) : (
              <div className="mx-auto my-2 aspect-square w-48 overflow-hidden rounded-3xl border border-white/25 bg-gradient-to-br from-sky-500/35 to-indigo-700/45 shadow-2xl">
                {track.thumbnailUrl ? (
                  <img src={track.thumbnailUrl} alt={track.title} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Music2 className="h-16 w-16 text-sky-200/80" />
                  </div>
                )}
              </div>
            )}

            {/* Video size & fullscreen toggles */}
            {isYouTube && (
              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={toggleVideoExpanded}
                  className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/20"
                >
                  {playerState.videoExpanded ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Thu gọn khung
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      Mở rộng khung
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleFullscreenVideo}
                  className="flex items-center gap-1 rounded-xl bg-sky-500/25 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/40"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Toàn màn hình
                </button>
              </div>
            )}

            {/* Track Info */}
            <div className="mt-3 text-center">
              <h3 className="line-clamp-2 text-base font-bold text-white">{track.title}</h3>
              <p className="mt-0.5 truncate text-xs text-slate-300">{track.artist}</p>
            </div>

            {playerState.searchNotice && (
              <p className="mt-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-1.5 text-center text-[11px] text-sky-100">
                {playerState.searchNotice}
              </p>
            )}

            {playerState.errorMessage && (
              <p className="mt-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-center text-[11px] text-amber-100">
                {playerState.errorMessage}
              </p>
            )}

            {/* Real progress bar */}
            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={playerState.durationSec ?? 0}
                step={0.5}
                value={playerState.durationSec ? Math.min(playerState.currentTimeSec, playerState.durationSec) : 0}
                disabled={!playerState.durationSec}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="Tiến độ phát"
                className="h-1.5 w-full cursor-pointer accent-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                <span>{formatClock(playerState.currentTimeSec)}</span>
                <span>{formatClock(playerState.durationSec)}</span>
              </div>
            </div>

            {/* Playback controls */}
            <div className="mt-3 flex items-center justify-center gap-5">
              {hasMultiplePlayable && (
                <button
                  type="button"
                  onClick={() => prevTrack()}
                  aria-label="Bài trước"
                  className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20"
                >
                  <SkipBack className="h-5 w-5" />
                </button>
              )}

              {track.playableInApp && (
                <button
                  type="button"
                  onClick={() => togglePlayPause(true)}
                  aria-label={playerState.isPlaying ? 'Tạm dừng' : 'Phát'}
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-xl shadow-sky-500/35 transition active:scale-95"
                >
                  {playerState.isLoading ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : playerState.isPlaying ? (
                    <Pause className="h-6 w-6" />
                  ) : (
                    <Play className="h-6 w-6 ml-0.5" />
                  )}
                </button>
              )}

              {hasMultiplePlayable && (
                <button
                  type="button"
                  onClick={() => nextTrack()}
                  aria-label="Bài tiếp theo"
                  className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20"
                >
                  <SkipForward className="h-5 w-5" />
                </button>
              )}
            </div>

            {/* Synced Media Volume Slider (Single source of truth with Settings) */}
            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
              <button
                type="button"
                onClick={() => audioTaskManager.setUserMediaVolume(savedVolume > 0 ? 0 : 75)}
                aria-label="Bật hoặc tắt tiếng nhạc"
                className="text-sky-300 hover:text-white"
              >
                {savedVolume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={savedVolume}
                onChange={(e) => audioTaskManager.setUserMediaVolume(Number(e.target.value))}
                aria-label="Âm lượng nhạc và phim"
                className="h-1.5 flex-1 cursor-pointer accent-sky-400"
              />
              <span className="w-10 text-right text-xs font-bold tabular-nums text-white">
                {savedVolume}%
              </span>
            </div>
            {isDucked && (
              <p className="mt-1 text-center text-[10px] text-sky-300">
                Đang tự giảm nhẹ âm lượng tạm thời để ưu tiên trợ lý / thông báo (mức cài đặt {savedVolume}% được giữ nguyên).
              </p>
            )}

            {/* Official external app buttons */}
            {track.externalOptions.length > 0 && (
              <div className="mt-4">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Mở bằng ứng dụng chính thức
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {track.externalOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        audioTaskManager.markExternalAppOpened();
                        void openMediaExternalOption(opt);
                      }}
                      className="flex items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-white/20"
                    >
                      <ExternalLink className="h-3 w-3 text-sky-300" />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Queue list (only when multiple real playable tracks exist) */}
            {hasMultiplePlayable && (
              <div className="mt-4 border-t border-white/10 pt-3">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Danh sách kết quả ({playerState.currentIndex + 1}/{playerState.queue.length})
                </p>
                <div className="max-h-32 space-y-1 overflow-y-auto">
                  {playerState.queue.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        void import('../services/mediaPlayerStore').then((m) =>
                          m.playMediaTrackList(playerState.queue, idx, { openFull: true })
                        );
                      }}
                      className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                        idx === playerState.currentIndex
                          ? 'bg-sky-500/25 font-bold text-white'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <span className="w-4 text-[10px] tabular-nums text-slate-400">{idx + 1}.</span>
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
