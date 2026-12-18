import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  EyeOff,
  Film,
  Loader2,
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
  _updateChannelTelemetry,
  closeAndStopMedia,
  getMediaPlayerState,
  markChannelPlaybackEnded,
  MediaPlayerState,
  nextMusicTrack,
  nextTrack,
  nextVideoTrack,
  openChannelInExternal,
  pauseMedia,
  pauseVideo,
  prevMusicTrack,
  prevTrack,
  prevVideoTrack,
  resumeMedia,
  resumeMusic,
  resumeVideo,
  seekMusicTo,
  seekTo,
  setMediaViewMode,
  stopMusic,
  stopVideo,
  subscribeMediaPlayerCommands,
  subscribeMediaPlayerState,
  toggleMusicPlayPause,
  toggleVideoPlayPause,
} from '../services/mediaPlayerStore';
import { openMediaExternalOption } from '../services/mediaSearchService';
import { showFloatingToast } from '../services/toastBus';
import { registerBackModalHandler } from '../utils/backNavigation';
import { getBridge, nativeGetSafeAreaInsets } from '../utils/capacitorBridge';
import { recordDiagnosticEvent } from '../services/systemDiagnostics';
import { TabId } from '../types/app';

export interface YTPlayerInstance {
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

export interface YTGlobal {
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

export function loadYouTubeIframeApi(): Promise<YTGlobal | null> {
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

export function formatMediaClock(seconds: number | null | undefined): string {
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

interface LiquidMediaPlayerProps {
  activeTab?: TabId;
  onNavigateToTab?: (tab: TabId) => void;
}

export const LiquidMediaPlayer: React.FC<LiquidMediaPlayerProps> = ({
  activeTab,
  onNavigateToTab,
}) => {
  const [playerState, setPlayerState] = useState<MediaPlayerState>(() => getMediaPlayerState());
  const [savedVolume, setSavedVolume] = useState<number>(() => audioTaskManager.getSavedMediaVolume());
  const [isDucked, setIsDucked] = useState<boolean>(() => audioTaskManager.isDucked());
  const [capsuleExpanded, setCapsuleExpanded] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const activeMusicTrackRef = useRef(playerState.music.currentTrack);
  const isMusicPlayingRef = useRef(false);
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

  activeMusicTrackRef.current = playerState.music.currentTrack;
  isMusicPlayingRef.current = playerState.music.isPlaying;
  const capsuleSwipeStartYRef = useRef<number | null>(null);

  const handleCapsuleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    capsuleSwipeStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleCapsuleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const startY = capsuleSwipeStartYRef.current;
    capsuleSwipeStartYRef.current = null;
    if (startY === null) return;
    const endY = e.changedTouches[0]?.clientY ?? startY;
    if (Math.abs(endY - startY) > 26) {
      setCapsuleExpanded(false);
    }
  };

  useEffect(() => {
    void nativeGetSafeAreaInsets()
      .then((insets) => {
        if (insets && typeof insets.topInsetCssPx === 'number' && insets.topInsetCssPx > 0 && typeof document !== 'undefined') {
          document.documentElement.style.setProperty('--vl-safe-top', `${Math.max(4, Math.round(insets.topInsetCssPx))}px`);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unsubState = subscribeMediaPlayerState(setPlayerState);
    const unsubAudio = audioTaskManager.subscribe((snap) => {
      setSavedVolume(snap.savedMediaVolume);
      setIsDucked(snap.isDucked);
    });

    const handleNativeAction = (action: string, channelKind?: string, seekMs?: number) => {
      if (action === 'play') {
        if (channelKind === 'video' && getMediaPlayerState().video.currentTrack) {
          resumeVideo(true);
        } else if (channelKind === 'music' && getMediaPlayerState().music.currentTrack) {
          resumeMusic(true);
        } else {
          resumeMedia(true);
        }
      } else if (action === 'pause') {
        pauseMedia(true);
      } else if (action === 'next') {
        if (channelKind === 'video' && getMediaPlayerState().video.currentTrack) {
          nextVideoTrack();
        } else if (channelKind === 'music' && getMediaPlayerState().music.currentTrack) {
          nextMusicTrack();
        } else {
          nextTrack();
        }
      } else if (action === 'previous') {
        if (channelKind === 'video' && getMediaPlayerState().video.currentTrack) {
          prevVideoTrack();
        } else if (channelKind === 'music' && getMediaPlayerState().music.currentTrack) {
          prevMusicTrack();
        } else {
          prevTrack();
        }
      } else if (action === 'seek' && typeof seekMs === 'number' && Number.isFinite(seekMs)) {
        seekTo(Math.max(0, seekMs / 1000));
      } else if (action === 'stop') {
        closeAndStopMedia();
      }
    };

    let mediaActionHandle: { remove: () => Promise<void> } | null = null;
    const bridge = getBridge();
    if (bridge?.addListener) {
      void bridge
        .addListener('nativeMediaAction', (payload) => {
          const action = String(payload?.action || '').trim();
          const channelKind = typeof payload?.channelKind === 'string' ? payload.channelKind : undefined;
          const seekMs = typeof payload?.seekMs === 'number' ? payload.seekMs : undefined;
          if (action) {
            handleNativeAction(action, channelKind, seekMs);
          }
        })
        .then((h) => {
          mediaActionHandle = h;
        })
        .catch(() => {});
    }

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => resumeMedia(true));
        navigator.mediaSession.setActionHandler('pause', () => pauseMedia(true));
        navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
        navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
        navigator.mediaSession.setActionHandler('stop', () => closeAndStopMedia());
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            seekTo(details.seekTime);
          }
        });
      } catch {
        // Ignore unsupported browser MediaSession action handlers
      }
    }

    return () => {
      unsubState();
      unsubAudio();
      mediaActionHandle?.remove().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (playerState.musicViewMode !== 'full') return;
    return registerBackModalHandler('liquid-media-player-full', () => {
      setMediaViewMode('mini');
      return true;
    });
  }, [playerState.musicViewMode]);

  const stopMusicEngines = () => {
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

  const applyVolumeToMusicEngine = (effectiveVol0To100: number) => {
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

  // Mount / load Music Player engine whenever music.currentTrack.id changes
  useEffect(() => {
    const track = playerState.music.currentTrack;
    if (!track || !track.playableInApp || track.isSearchOnly) {
      stopMusicEngines();
      return;
    }

    let cancelled = false;
    stopMusicEngines();

    const controller: MediaPlaybackController = {
      kind: 'music',
      isPlaying: () => isMusicPlayingRef.current,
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
      applyEffectiveVolume: applyVolumeToMusicEngine,
      stopAndRelease: stopMusicEngines,
    };

    audioTaskManager.registerMediaController(controller);

    let ytStartupTimer: number | null = null;
    if (track.audioPreviewUrl && audioRef.current) {
      const audio = audioRef.current;
      audio.src = track.audioPreviewUrl;
      audio.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
      audio.play().catch(() => {
        if (!cancelled) {
          _updateChannelTelemetry('music', {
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
        if (cancelled || startedPlayback || isMusicPlayingRef.current) return;
        _updateChannelTelemetry('music', {
          isPlaying: false,
          isLoading: false,
          errorMessage: 'Không tự phát được nhạc nhúng trong app. Chạm "Mở YouTube" để nghe ngay.',
        });
        audioTaskManager.notifyMediaPlaybackState(false, false);
        showFloatingToast({
          severity: 'warning',
          title: 'Nhạc chưa thể tự phát nhúng',
          message: `Bấm "Mở YouTube" để phát "${track.title}" ngay trong ứng dụng YouTube.`,
          actions: [
            {
              label: 'Mở YouTube',
              primary: true,
              onClick: () => {
                void openChannelInExternal('music', 'youtube');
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
            _updateChannelTelemetry('music', {
              isPlaying: false,
              isLoading: false,
              errorMessage: 'Không tải được trình phát YouTube nhúng. Hãy bấm "Mở YouTube".',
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
                  _updateChannelTelemetry('music', { durationSec: realDur });
                }
                e.target.playVideo();
              } catch {
                // Ignore
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              if (e.data === 1) {
                startedPlayback = true;
                if (ytStartupTimer !== null) {
                  window.clearTimeout(ytStartupTimer);
                  ytStartupTimer = null;
                }
                const realDur = e.target.getDuration();
                _updateChannelTelemetry('music', {
                  isPlaying: true,
                  isLoading: false,
                  errorMessage: null,
                  durationSec: Number.isFinite(realDur) && realDur > 0 ? realDur : null,
                });
                audioTaskManager.notifyMediaPlaybackState(true, false);
              } else if (e.data === 2) {
                _updateChannelTelemetry('music', { isPlaying: false, isLoading: false });
                audioTaskManager.notifyMediaPlaybackState(false, false);
              } else if (e.data === 3) {
                _updateChannelTelemetry('music', { isLoading: true });
              } else if (e.data === 0) {
                audioTaskManager.notifyMediaPlaybackState(false, false);
                const curM = getMediaPlayerState().music;
                if (curM.queue.length > 1 && curM.currentIndex < curM.queue.length - 1) {
                  nextMusicTrack();
                } else {
                  markChannelPlaybackEnded('music');
                }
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
                  : `YouTube không phát được bài này (mã ${code}). Hãy mở bằng YouTube.`;
              _updateChannelTelemetry('music', {
                isPlaying: false,
                isLoading: false,
                errorMessage: reason,
              });
              recordDiagnosticEvent({
                module: 'media_background',
                severity: 'error',
                code: `YT_ERR_${code}`,
                message: reason,
                detail: track.title,
              });
              audioTaskManager.notifyMediaPlaybackState(false, false);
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
  }, [playerState.music.currentTrack?.id]);

  // Poll real currentTime & duration for Music YT engine
  useEffect(() => {
    const track = playerState.music.currentTrack;
    if (!track?.youtubeVideoId || !playerState.music.isPlaying) return;
    const timer = window.setInterval(() => {
      const yt = ytPlayerRef.current;
      if (!yt || !ytReadyRef.current) return;
      try {
        if (yt.getPlayerState() !== 1) return;
        const t = yt.getCurrentTime();
        const d = yt.getDuration();
        _updateChannelTelemetry('music', {
          currentTimeSec: Number.isFinite(t) && t >= 0 ? t : 0,
          durationSec: Number.isFinite(d) && d > 0 ? d : null,
        });
      } catch {
        // Ignore polling errors
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [playerState.music.currentTrack?.id, playerState.music.currentTrack?.youtubeVideoId, playerState.music.isPlaying]);

  // Handle imperative Music commands from store/TabWeb/voice controls
  useEffect(() => {
    return subscribeMediaPlayerCommands((cmd) => {
      if (cmd.target !== 'music') return;
      const track = activeMusicTrackRef.current;
      if (cmd.type === 'stop') {
        stopMusicEngines();
        return;
      }
      if (!track) return;
      if (cmd.type === 'play') {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
          audioTaskManager.notifyMediaPlaybackState(true, cmd.byUser);
          void audioRef.current.play().catch(() => {
            _updateChannelTelemetry('music', {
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
          _updateChannelTelemetry('music', { currentTimeSec: cmd.seconds });
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.seekTo(cmd.seconds, true);
            _updateChannelTelemetry('music', { currentTimeSec: cmd.seconds });
          } catch {
            // Ignore
          }
        }
      }
    });
  }, []);

  useEffect(() => {
    if (playerState.musicViewMode === 'mini' && miniBubbleRef.current) {
      const { x, y } = dragStateRef.current;
      miniBubbleRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, [playerState.musicViewMode]);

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

  const music = playerState.music;
  const video = playerState.video;
  const musicTrack = music.currentTrack;
  const hasMultipleMusic = music.queue.length > 1;
  const hideFloatingInWebTab = activeTab === 'web';

  return (
    <>
      {/* Headless real <audio> element for Music AAC previews */}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          _updateChannelTelemetry('music', {
            durationSec: Number.isFinite(d) && d > 0 ? d : null,
          });
        }}
        onTimeUpdate={(e) => {
          _updateChannelTelemetry('music', { currentTimeSec: e.currentTarget.currentTime || 0 });
        }}
        onPlay={() => {
          pauseVideo(false);
          _updateChannelTelemetry('music', { isPlaying: true, isLoading: false, errorMessage: null });
          audioTaskManager.notifyMediaPlaybackState(true, false);
        }}
        onPause={() => {
          _updateChannelTelemetry('music', { isPlaying: false, isLoading: false });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
        onWaiting={() => _updateChannelTelemetry('music', { isLoading: true })}
        onEnded={() => {
          audioTaskManager.notifyMediaPlaybackState(false, false);
          const curM = getMediaPlayerState().music;
          if (curM.queue.length > 1 && curM.currentIndex < curM.queue.length - 1) {
            nextMusicTrack();
          } else {
            markChannelPlaybackEnded('music');
          }
        }}
        onError={() => {
          const msg = 'Không thể tải luồng âm thanh. Vui lòng thử mở trên YouTube.';
          _updateChannelTelemetry('music', {
            isPlaying: false,
            isLoading: false,
            errorMessage: msg,
          });
          recordDiagnosticEvent({
            module: 'media_background',
            severity: 'error',
            code: 'AUDIO_ELEMENT_ERROR',
            message: msg,
            detail: playerState.music.currentTrack?.title,
          });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
      />

      {/* Off-screen Music YouTube engine host so music continues across all 9 tabs */}
      <div className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-[2px] w-[2px] overflow-hidden opacity-0">
        <div ref={ytHostRef} className="h-full w-full" />
      </div>

      {/* Top Camera-Notch Media Capsule: collapsed compact pill by default, tap expands full playback controls */}
      {!hideFloatingInWebTab &&
        (video.currentTrack && (video.isPlaying || !music.isPlaying) ? (
          <>
            {capsuleExpanded && (
              <div
                className="fixed inset-0 z-[57] bg-slate-950/25 backdrop-blur-[1px]"
                onClick={() => setCapsuleExpanded(false)}
                aria-hidden="true"
              />
            )}
            <div
              data-no-tab-swipe="true"
              style={{ top: 'max(4px, var(--vl-safe-top, env(safe-area-inset-top)))' }}
              className="fixed left-1/2 -translate-x-1/2 z-[58] flex flex-col items-center pointer-events-auto"
            >
              {!capsuleExpanded ? (
                <button
                  type="button"
                  onClick={() => setCapsuleExpanded(true)}
                  aria-label={`Đang phát video: ${video.currentTrack.title}`}
                  className="flex h-[30px] max-w-[min(78vw,250px)] items-center gap-1.5 rounded-full border border-rose-300/45 bg-[#09090b]/94 px-2.5 text-white shadow-[0_6px_20px_rgba(0,0,0,0.45)] backdrop-blur-xl cursor-pointer transition-all hover:scale-[1.03]"
                >
                  <span
                    className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full ${
                      video.isPlaying ? 'bg-rose-500 text-white animate-pulse' : 'bg-white/15 text-slate-200'
                    }`}
                  >
                    <Film className="h-3 w-3" />
                  </span>
                  <span className="truncate text-[11px] font-bold tracking-tight">
                    {video.currentTrack.title}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      video.isPlaying ? 'bg-rose-400 animate-ping' : 'bg-slate-400'
                    }`}
                  />
                </button>
              ) : (
                <div
                  onTouchStart={handleCapsuleTouchStart}
                  onTouchEnd={handleCapsuleTouchEnd}
                  className="w-[min(92vw,370px)] rounded-[22px] border border-rose-300/45 bg-[#09090b]/96 p-3 text-white shadow-[0_14px_38px_rgba(0,0,0,0.65)] backdrop-blur-2xl space-y-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        onNavigateToTab?.('web');
                      }}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-violet-600 text-white cursor-pointer"
                      aria-label="Mở Tab Web xem video"
                    >
                      <Film className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        onNavigateToTab?.('web');
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="truncate text-xs font-extrabold text-white">
                        {video.currentTrack.title}
                      </p>
                      <p className="text-[10.5px] text-rose-200 tabular-nums">
                        Video · {formatMediaClock(video.currentTimeSec)} /{' '}
                        {formatMediaClock(video.durationSec)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCapsuleExpanded(false)}
                      aria-label="Thu gọn thanh phát"
                      className="rounded-lg p-1.5 text-slate-300 hover:bg-white/15 cursor-pointer"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        onNavigateToTab?.('web');
                      }}
                      className="rounded-xl bg-white/12 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Xem ở Tab Web
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => prevVideoTrack()}
                        aria-label="Video trước"
                        className="rounded-xl p-1.5 text-slate-200 hover:bg-white/15 cursor-pointer"
                      >
                        <SkipBack className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleVideoPlayPause(true)}
                        aria-label={video.isPlaying ? 'Tạm dừng video' : 'Phát video'}
                        className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500 text-white shadow cursor-pointer"
                      >
                        {video.isPlaying ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="h-4 w-4 ml-0.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => nextVideoTrack()}
                        aria-label="Video tiếp"
                        className="rounded-xl p-1.5 text-slate-200 hover:bg-white/15 cursor-pointer"
                      >
                        <SkipForward className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCapsuleExpanded(false);
                          stopVideo(true);
                        }}
                        aria-label="Tắt trình xem video"
                        className="rounded-xl p-1.5 text-slate-300 hover:bg-rose-500/30 hover:text-rose-200 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : musicTrack && playerState.musicViewMode !== 'closed' ? (
          <>
            {capsuleExpanded && (
              <div
                className="fixed inset-0 z-[57] bg-slate-950/25 backdrop-blur-[1px]"
                onClick={() => setCapsuleExpanded(false)}
                aria-hidden="true"
              />
            )}
            <div
              data-no-tab-swipe="true"
              style={{ top: 'max(4px, var(--vl-safe-top, env(safe-area-inset-top)))' }}
              className="fixed left-1/2 -translate-x-1/2 z-[58] flex flex-col items-center pointer-events-auto"
            >
              {!capsuleExpanded ? (
                <button
                  type="button"
                  onClick={() => setCapsuleExpanded(true)}
                  aria-label={`Đang phát nhạc: ${musicTrack.title}`}
                  className="flex h-[30px] max-w-[min(78vw,250px)] items-center gap-1.5 rounded-full border border-white/25 bg-[#09090b]/94 px-2.5 text-white shadow-[0_6px_20px_rgba(0,0,0,0.45)] backdrop-blur-xl cursor-pointer transition-all hover:scale-[1.03]"
                >
                  <span
                    className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full ${
                      music.isPlaying ? 'bg-sky-500 text-white animate-pulse' : 'bg-white/15 text-slate-200'
                    }`}
                  >
                    <Music2 className="h-3 w-3" />
                  </span>
                  <span className="truncate text-[11px] font-bold tracking-tight">
                    {musicTrack.title}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      music.isPlaying ? 'bg-emerald-400' : 'bg-slate-400'
                    }`}
                  />
                </button>
              ) : (
                <div
                  onTouchStart={handleCapsuleTouchStart}
                  onTouchEnd={handleCapsuleTouchEnd}
                  className="w-[min(92vw,375px)] rounded-[22px] border border-white/25 bg-[#09090b]/96 p-3 text-white shadow-[0_14px_38px_rgba(0,0,0,0.65)] backdrop-blur-2xl space-y-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        if (onNavigateToTab) {
                          onNavigateToTab('web');
                        } else {
                          setMediaViewMode('full');
                        }
                      }}
                      className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/25 bg-gradient-to-br from-sky-500/40 to-indigo-600/50 cursor-pointer"
                      aria-label="Mở trình phát nhạc"
                    >
                      {musicTrack.thumbnailUrl ? (
                        <img
                          src={musicTrack.thumbnailUrl}
                          alt={musicTrack.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Music2 className="h-5 w-5" />
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        if (onNavigateToTab) {
                          onNavigateToTab('web');
                        } else {
                          setMediaViewMode('full');
                        }
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="truncate text-xs font-extrabold text-white">
                        {musicTrack.title}
                      </p>
                      <p className="truncate text-[10.5px] text-sky-200/90">
                        {musicTrack.artist} · {musicTrack.sourceLabel}
                      </p>
                      <p className="text-[10px] tabular-nums text-slate-400">
                        {formatMediaClock(music.currentTimeSec)} /{' '}
                        {formatMediaClock(music.durationSec)}
                        {isDucked ? ' · Đang giảm nhẹ' : ''}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCapsuleExpanded(false)}
                      aria-label="Thu gọn thanh nhạc"
                      className="rounded-lg p-1.5 text-slate-300 hover:bg-white/15 cursor-pointer"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCapsuleExpanded(false);
                        if (onNavigateToTab) {
                          onNavigateToTab('web');
                        } else {
                          setMediaViewMode('full');
                        }
                      }}
                      className="rounded-xl bg-white/12 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Mở trình phát
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {hasMultipleMusic && (
                        <button
                          type="button"
                          onClick={() => prevMusicTrack()}
                          aria-label="Lùi bài"
                          className="rounded-xl p-1.5 text-slate-200 hover:bg-white/15 cursor-pointer"
                        >
                          <SkipBack className="h-4 w-4" />
                        </button>
                      )}

                      {musicTrack.playableInApp && (
                        <button
                          type="button"
                          onClick={() => toggleMusicPlayPause(true)}
                          aria-label={music.isPlaying ? 'Tạm dừng' : 'Phát'}
                          className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500 text-white shadow hover:bg-sky-400 cursor-pointer"
                        >
                          {music.isLoading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : music.isPlaying ? (
                            <Pause className="h-4 w-4" />
                          ) : (
                            <Play className="h-4 w-4 ml-0.5" />
                          )}
                        </button>
                      )}

                      {hasMultipleMusic && (
                        <button
                          type="button"
                          onClick={() => nextMusicTrack()}
                          aria-label="Qua bài"
                          className="rounded-xl p-1.5 text-slate-200 hover:bg-white/15 cursor-pointer"
                        >
                          <SkipForward className="h-4 w-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setCapsuleExpanded(false);
                          closeAndStopMedia();
                        }}
                        aria-label="Tắt nhạc"
                        title="Dừng và đóng"
                        className="rounded-xl p-1.5 text-slate-300 hover:bg-rose-500/30 hover:text-rose-200 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        ) : null)}

      {/* Optional Full Music Modal if triggered when navigating isn't wired */}
      {musicTrack && playerState.musicViewMode === 'full' && (
        <div
          data-no-tab-swipe="true"
          className="fixed inset-0 z-[80] flex flex-col justify-end bg-slate-950/75 p-3 backdrop-blur-xl sm:items-center sm:justify-center"
          onClick={() => setMediaViewMode('mini')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-y-auto rounded-3xl border border-white/25 bg-gradient-to-b from-slate-900/95 via-slate-900/92 to-slate-950/98 p-4 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 pb-3">
              <button
                type="button"
                onClick={() => setMediaViewMode('mini')}
                className="rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/20"
              >
                Thu nhỏ
              </button>
              <span className="truncate text-[11px] font-bold uppercase tracking-wider text-sky-300">
                Trình phát Nhạc · {musicTrack.sourceLabel}
              </span>
              <button
                type="button"
                onClick={() => closeAndStopMedia()}
                aria-label="Dừng nhạc"
                className="rounded-xl bg-white/10 p-1.5 text-slate-200 hover:bg-rose-500/35"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mx-auto my-2 aspect-square w-44 overflow-hidden rounded-3xl border border-white/25 bg-gradient-to-br from-sky-500/35 to-indigo-700/45 shadow-2xl">
              {musicTrack.thumbnailUrl ? (
                <img src={musicTrack.thumbnailUrl} alt={musicTrack.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Music2 className="h-14 w-14 text-sky-200/80" />
                </div>
              )}
            </div>

            <div className="mt-3 text-center">
              <h3 className="line-clamp-2 text-base font-bold text-white">{musicTrack.title}</h3>
              <p className="mt-0.5 truncate text-xs text-slate-300">{musicTrack.artist}</p>
            </div>

            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={music.durationSec ?? 0}
                step={0.5}
                value={music.durationSec ? Math.min(music.currentTimeSec, music.durationSec) : 0}
                disabled={!music.durationSec}
                onChange={(e) => seekMusicTo(Number(e.target.value))}
                aria-label="Tiến độ nhạc"
                className="h-1.5 w-full cursor-pointer accent-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                <span>{formatMediaClock(music.currentTimeSec)}</span>
                <span>{formatMediaClock(music.durationSec)}</span>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-center gap-5">
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => prevMusicTrack()}
                aria-label="Lùi bài"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-40"
              >
                <SkipBack className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => toggleMusicPlayPause(true)}
                aria-label={music.isPlaying ? 'Tạm dừng' : 'Phát'}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-xl"
              >
                {music.isLoading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : music.isPlaying ? (
                  <Pause className="h-6 w-6" />
                ) : (
                  <Play className="h-6 w-6 ml-0.5" />
                )}
              </button>
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => nextMusicTrack()}
                aria-label="Qua bài"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-40"
              >
                <SkipForward className="h-5 w-5" />
              </button>
            </div>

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
                aria-label="Âm lượng nhạc"
                className="h-1.5 flex-1 cursor-pointer accent-sky-400"
              />
              <span className="w-10 text-right text-xs font-bold tabular-nums text-white">
                {savedVolume}%
              </span>
            </div>

            {musicTrack.externalOptions.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {musicTrack.externalOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      audioTaskManager.markExternalAppOpened();
                      void openMediaExternalOption(opt);
                    }}
                    className="flex items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                  >
                    <ExternalLink className="h-3 w-3 text-sky-300" />
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
