import { audioTaskManager } from './audioTaskManager';
import {
  MediaExternalOption,
  MediaItemKind,
  MediaSearchResult,
  MediaTrackItem,
  openMediaExternalOption,
  searchLegalMedia,
} from './mediaSearchService';
import { showFloatingToast } from './toastBus';
import { setGlobalSelfAudioState } from '../utils/assistantEngine';
import {
  nativeClearMediaSession,
  nativePauseEmbeddedBrowserMedia,
  nativeUpdateMediaMetadata,
  nativeUpdateMediaPlaybackState,
} from '../utils/capacitorBridge';

export type MediaPlayerViewMode = 'closed' | 'mini' | 'hidden' | 'full';
export type ActiveMediaChannel = 'music' | 'video' | null;

export interface MediaChannelState {
  queue: MediaTrackItem[];
  currentIndex: number;
  currentTrack: MediaTrackItem | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTimeSec: number;
  durationSec: number | null;
  errorMessage: string | null;
  searchNotice: string | null;
  endedAtMs: number | null;
}

export interface MediaPlayerState {
  // Independent dual channels (Music Player vs Video Player — NEVER merged, strictly mutually exclusive)
  music: MediaChannelState;
  video: MediaChannelState;
  activeChannel: ActiveMediaChannel;
  musicViewMode: MediaPlayerViewMode;
  videoExpanded: boolean;

  // Compatibility projections reflecting activeChannel (used by TTS echo filter & legacy callers)
  queue: MediaTrackItem[];
  currentIndex: number;
  currentTrack: MediaTrackItem | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTimeSec: number;
  durationSec: number | null;
  viewMode: MediaPlayerViewMode;
  errorMessage: string | null;
  searchNotice: string | null;
}

export type MediaPlayerCommand =
  | { target: 'music' | 'video'; type: 'play'; byUser: boolean }
  | { target: 'music' | 'video'; type: 'pause'; byUser: boolean }
  | { target: 'music' | 'video'; type: 'seek'; seconds: number }
  | { target: 'music' | 'video'; type: 'stop' };

const emptyChannel = (): MediaChannelState => ({
  queue: [],
  currentIndex: -1,
  currentTrack: null,
  isPlaying: false,
  isLoading: false,
  currentTimeSec: 0,
  durationSec: null,
  errorMessage: null,
  searchNotice: null,
  endedAtMs: null,
});

function withProjection(
  music: MediaChannelState,
  video: MediaChannelState,
  activeChannel: ActiveMediaChannel,
  musicViewMode: MediaPlayerViewMode,
  videoExpanded: boolean
): MediaPlayerState {
  const effectiveChannel: ActiveMediaChannel =
    video.isPlaying
      ? 'video'
      : music.isPlaying
        ? 'music'
        : activeChannel === 'video' && video.currentTrack
          ? 'video'
          : activeChannel === 'music' && music.currentTrack
            ? 'music'
            : video.currentTrack
              ? 'video'
              : music.currentTrack
                ? 'music'
                : null;
  const ch =
    effectiveChannel === 'video'
      ? video
      : effectiveChannel === 'music'
        ? music
        : emptyChannel();
  const viewMode: MediaPlayerViewMode =
    effectiveChannel === 'music'
      ? musicViewMode
      : effectiveChannel === 'video'
        ? 'mini'
        : 'closed';
  return {
    music,
    video,
    activeChannel: effectiveChannel,
    musicViewMode,
    videoExpanded,
    queue: ch.queue,
    currentIndex: ch.currentIndex,
    currentTrack: ch.currentTrack,
    isPlaying: ch.isPlaying,
    isLoading: ch.isLoading,
    currentTimeSec: ch.currentTimeSec,
    durationSec: ch.durationSec,
    viewMode,
    errorMessage: ch.errorMessage,
    searchNotice: ch.searchNotice,
  };
}

let state: MediaPlayerState = withProjection(emptyChannel(), emptyChannel(), null, 'closed', false);
const stateListeners = new Set<(snap: MediaPlayerState) => void>();
const commandListeners = new Set<(cmd: MediaPlayerCommand) => void>();

let lastSyncedSessionActive = false;
let lastSyncedTrackSig = '';
let lastSyncedIsPlaying: boolean | null = null;
let lastSyncedPositionSec = -1;
let lastSyncedPosAtMs = 0;

function syncExternalMediaSessions(snap: MediaPlayerState): void {
  const chKind = snap.activeChannel;
  const ch = chKind === 'video' ? snap.video : chKind === 'music' ? snap.music : null;
  const track = ch?.currentTrack && ch.currentTrack.playableInApp && !ch.currentTrack.isSearchOnly
    ? ch.currentTrack
    : null;

  if (!track || !ch || !chKind) {
    if (lastSyncedSessionActive) {
      lastSyncedSessionActive = false;
      lastSyncedTrackSig = '';
      lastSyncedIsPlaying = null;
      lastSyncedPositionSec = -1;
      lastSyncedPosAtMs = 0;
      nativeClearMediaSession();
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
        try {
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // Ignore
        }
      }
    }
    return;
  }

  const dur = Number.isFinite(ch.durationSec ?? NaN) && (ch.durationSec ?? 0) > 0
    ? Number(ch.durationSec)
    : Number(track.durationSec || 0);
  const trackSig = `${chKind}|${track.id}|${Math.round(dur)}|${ch.queue.length}`;

  if (!lastSyncedSessionActive || trackSig !== lastSyncedTrackSig) {
    lastSyncedTrackSig = trackSig;
    nativeUpdateMediaMetadata({
      title: track.title,
      artist: track.artist || track.sourceLabel,
      thumbnailUrl: track.thumbnailUrl || '',
      durationSec: dur > 0 ? dur : 0,
      sourceLabel: track.sourceLabel,
      channelKind: chKind,
      canPrev: ch.queue.length > 1,
      canNext: ch.queue.length > 1,
    });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist || track.sourceLabel,
          album: track.sourceLabel,
          artwork: track.thumbnailUrl
            ? [{ src: track.thumbnailUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      } catch {
        // Ignore
      }
    }
  }

  const now = Date.now();
  const posMovedBig = Math.abs((ch.currentTimeSec || 0) - lastSyncedPositionSec) >= 3;
  const periodicDue = ch.isPlaying && now - lastSyncedPosAtMs >= 2500;
  const stateChanged = !lastSyncedSessionActive || lastSyncedIsPlaying !== ch.isPlaying;

  if (stateChanged || posMovedBig || periodicDue) {
    lastSyncedSessionActive = true;
    lastSyncedIsPlaying = ch.isPlaying;
    lastSyncedPositionSec = ch.currentTimeSec || 0;
    lastSyncedPosAtMs = now;
    nativeUpdateMediaPlaybackState({
      isPlaying: ch.isPlaying,
      currentTimeSec: ch.currentTimeSec || 0,
      durationSec: dur > 0 ? dur : 0,
      active: true,
    });
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = ch.isPlaying ? 'playing' : 'paused';
        if (dur > 0 && typeof navigator.mediaSession.setPositionState === 'function') {
          navigator.mediaSession.setPositionState({
            duration: dur,
            playbackRate: ch.isPlaying ? 1 : 0,
            position: Math.max(0, Math.min(dur, ch.currentTimeSec || 0)),
          });
        }
      } catch {
        // Ignore
      }
    }
  }
}

function emitState() {
  const snap: MediaPlayerState = {
    ...state,
    music: { ...state.music },
    video: { ...state.video },
  };
  syncExternalMediaSessions(snap);
  stateListeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // Ignore subscriber error
    }
  });
}

function emitCommand(cmd: MediaPlayerCommand) {
  commandListeners.forEach((cb) => {
    try {
      cb(cmd);
    } catch {
      // Ignore subscriber error
    }
  });
}

export function getMediaPlayerState(): MediaPlayerState {
  return {
    ...state,
    music: { ...state.music },
    video: { ...state.video },
  };
}

export function subscribeMediaPlayerState(cb: (snap: MediaPlayerState) => void): () => void {
  stateListeners.add(cb);
  cb(getMediaPlayerState());
  return () => {
    stateListeners.delete(cb);
  };
}

export function subscribeMediaPlayerCommands(cb: (cmd: MediaPlayerCommand) => void): () => void {
  commandListeners.add(cb);
  return () => {
    commandListeners.delete(cb);
  };
}

/**
 * Internal state patch helper invoked ONLY from real <audio> / YouTube IFrame callbacks.
 */
export function _updateChannelTelemetry(
  channel: 'music' | 'video',
  patch: Partial<Pick<MediaChannelState, 'isPlaying' | 'isLoading' | 'currentTimeSec' | 'durationSec' | 'errorMessage' | 'endedAtMs'>>
): void {
  const prevCh = channel === 'music' ? state.music : state.video;
  const resolvedEndedAt =
    patch.endedAtMs !== undefined
      ? patch.endedAtMs
      : patch.isPlaying === true
        ? null
        : prevCh.endedAtMs;

  const nextMusic =
    channel === 'music' ? { ...state.music, ...patch, endedAtMs: resolvedEndedAt } : state.music;
  const nextVideo =
    channel === 'video' ? { ...state.video, ...patch, endedAtMs: resolvedEndedAt } : state.video;

  // Guarantee strict mutual exclusion if either channel enters real playing state
  let resolvedMusic = nextMusic;
  let resolvedVideo = nextVideo;
  if (channel === 'music' && patch.isPlaying === true && nextVideo.isPlaying) {
    emitCommand({ target: 'video', type: 'pause', byUser: false });
    resolvedVideo = { ...nextVideo, isPlaying: false, isLoading: false };
  } else if (channel === 'video' && patch.isPlaying === true && nextMusic.isPlaying) {
    emitCommand({ target: 'music', type: 'pause', byUser: false });
    resolvedMusic = { ...nextMusic, isPlaying: false, isLoading: false };
  }

  state = withProjection(
    resolvedMusic,
    resolvedVideo,
    patch.isPlaying ? channel : state.activeChannel,
    state.musicViewMode,
    state.videoExpanded
  );
  emitState();
}

export function markChannelPlaybackEnded(channel: 'music' | 'video'): void {
  _updateChannelTelemetry(channel, {
    isPlaying: false,
    isLoading: false,
    endedAtMs: Date.now(),
  });
}

export function _updateMediaTelemetry(
  patch: Partial<Pick<MediaChannelState, 'isPlaying' | 'isLoading' | 'currentTimeSec' | 'durationSec' | 'errorMessage' | 'endedAtMs'>>
): void {
  const target: 'music' | 'video' = state.activeChannel === 'video' ? 'video' : 'music';
  _updateChannelTelemetry(target, patch);
}

function firstSourceNotice(track: MediaTrackItem): string | null {
  if (track.sourceId === 'itunes_preview') {
    return 'Đang phát bản nghe thử 30 giây hợp lệ từ Apple Music. Bấm YouTube bên dưới để mở bản đầy đủ.';
  }
  return null;
}

/**
 * Stop Music immediately (without wiping Video) — called before starting Video or WebView video (e.g. TikTok).
 * Pass clearTrack = true to completely hide the Music Player (e.g. after 10s idle post-playback).
 */
export function stopMusic(clearTrack = false): void {
  emitCommand({ target: 'music', type: 'stop' });
  const pausedMusic: MediaChannelState = clearTrack
    ? emptyChannel()
    : {
        ...state.music,
        isPlaying: false,
        isLoading: false,
        currentTimeSec: 0,
        endedAtMs: null,
      };
  setGlobalSelfAudioState({ isMusicPlaying: false });
  state = withProjection(
    pausedMusic,
    state.video,
    state.video.currentTrack ? 'video' : null,
    !clearTrack && state.music.currentTrack ? 'hidden' : 'closed',
    state.videoExpanded
  );
  emitState();
}

/**
 * Stop Video immediately (without wiping Music) — called before starting Music.
 */
export function stopVideo(clearTrack = false): void {
  emitCommand({ target: 'video', type: 'stop' });
  const nextVideo: MediaChannelState = clearTrack
    ? emptyChannel()
    : {
        ...state.video,
        isPlaying: false,
        isLoading: false,
        currentTimeSec: 0,
        endedAtMs: null,
      };
  if (clearTrack) {
    audioTaskManager.unregisterMediaController();
  }
  state = withProjection(
    state.music,
    nextVideo,
    state.music.isPlaying || state.music.currentTrack ? 'music' : null,
    state.musicViewMode,
    false
  );
  emitState();
}

/**
 * Called whenever Embedded Browser opens TikTok/YouTube/Shopee video or inline video starts,
 * guaranteeing background music or video player stops cleanly.
 */
export function pauseMusicForExternalWebMedia(): void {
  if (state.music.isPlaying || state.music.currentTrack) {
    emitCommand({ target: 'music', type: 'stop' });
  }
  if (state.video.isPlaying) {
    emitCommand({ target: 'video', type: 'pause', byUser: false });
  }
  setGlobalSelfAudioState({ isMusicPlaying: false });
  audioTaskManager.notifyMediaPlaybackState(false, false);
  state = withProjection(
    { ...state.music, isPlaying: false, isLoading: false },
    { ...state.video, isPlaying: false, isLoading: false },
    state.activeChannel,
    state.music.currentTrack ? 'hidden' : 'closed',
    state.videoExpanded
  );
  emitState();
}

export function playMusicTrackList(
  items: MediaTrackItem[],
  startIndex = 0,
  options?: { searchNotice?: string | null; viewMode?: MediaPlayerViewMode }
): MediaTrackItem | null {
  const playable = items.filter((item) => item.playableInApp && !item.isSearchOnly);
  if (playable.length === 0) return null;

  const safeIdx = Math.max(0, Math.min(playable.length - 1, startIndex));
  const track: MediaTrackItem = { ...playable[safeIdx], kind: 'music' };

  // Strict mutual exclusion: starting Music immediately stops Video Player and embedded WebView video
  if (state.video.isPlaying || state.video.currentTrack) {
    emitCommand({ target: 'video', type: 'stop' });
  }
  nativePauseEmbeddedBrowserMedia();

  const nextMusic: MediaChannelState = {
    queue: playable.map((p) => ({ ...p, kind: 'music' })),
    currentIndex: safeIdx,
    currentTrack: track,
    isPlaying: false,
    isLoading: true,
    currentTimeSec: 0,
    durationSec: typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : null,
    errorMessage: null,
    searchNotice: options?.searchNotice !== undefined ? options.searchNotice : firstSourceNotice(track),
    endedAtMs: null,
  };
  const nextVideo: MediaChannelState = state.video.currentTrack
    ? { ...state.video, isPlaying: false, isLoading: false }
    : state.video;

  setGlobalSelfAudioState({
    isMusicPlaying: false,
    songTitle: track.title,
    songArtist: track.artist,
  });

  state = withProjection(
    nextMusic,
    nextVideo,
    'music',
    options?.viewMode || 'mini',
    state.videoExpanded
  );
  emitState();
  return track;
}

export function playVideoTrackList(
  items: MediaTrackItem[],
  startIndex = 0,
  options?: { searchNotice?: string | null }
): MediaTrackItem | null {
  const playable = items.filter((item) => item.playableInApp && !item.isSearchOnly);
  if (playable.length === 0) return null;

  const safeIdx = Math.max(0, Math.min(playable.length - 1, startIndex));
  const track: MediaTrackItem = { ...playable[safeIdx], kind: 'movie' };

  // Strict mutual exclusion: starting Video immediately stops Music Player and pauses WebView media
  if (state.music.isPlaying || state.music.currentTrack) {
    emitCommand({ target: 'music', type: 'stop' });
  }
  nativePauseEmbeddedBrowserMedia();

  const nextMusic: MediaChannelState = state.music.currentTrack
    ? { ...state.music, isPlaying: false, isLoading: false }
    : state.music;
  const nextVideo: MediaChannelState = {
    queue: playable.map((p) => ({ ...p, kind: 'movie' })),
    currentIndex: safeIdx,
    currentTrack: track,
    isPlaying: false,
    isLoading: true,
    currentTimeSec: 0,
    durationSec: typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : null,
    errorMessage: null,
    searchNotice: options?.searchNotice ?? null,
    endedAtMs: null,
  };

  setGlobalSelfAudioState({
    isMusicPlaying: false,
    songTitle: track.title,
    songArtist: track.artist,
  });

  state = withProjection(
    nextMusic,
    nextVideo,
    'video',
    state.music.currentTrack ? 'hidden' : 'closed',
    state.videoExpanded
  );
  emitState();
  return track;
}

export function playMediaTrackList(
  items: MediaTrackItem[],
  startIndex = 0,
  options?: { openFull?: boolean; searchNotice?: string | null }
): MediaTrackItem | null {
  const playable = items.filter((item) => item.playableInApp && !item.isSearchOnly);
  if (playable.length === 0) return null;
  const target = playable[Math.max(0, Math.min(playable.length - 1, startIndex))];
  if (target.kind === 'movie') {
    return playVideoTrackList(playable, startIndex, { searchNotice: options?.searchNotice });
  }
  return playMusicTrackList(playable, startIndex, {
    searchNotice: options?.searchNotice,
    viewMode: options?.openFull ? 'full' : 'mini',
  });
}

export interface PlayOrSearchOutcome {
  status: 'playing_in_app' | 'opened_external_search' | 'empty';
  spokenReply: string;
  chatReply: string;
  track?: MediaTrackItem;
  searchResult: MediaSearchResult;
}

export async function playOrSearchMedia(
  query: string,
  kind: MediaItemKind = 'music',
  options?: { openSearchAutomatically?: boolean; searchOnlyMode?: boolean; openFull?: boolean }
): Promise<PlayOrSearchOutcome> {
  const trimmed = query.trim();
  const result = await searchLegalMedia(trimmed, kind, 6);

  if (!trimmed) {
    return {
      status: 'empty',
      spokenReply: result.note,
      chatReply: result.note,
      searchResult: result,
    };
  }

  if (options?.searchOnlyMode) {
    const firstOpt = result.externalOptions[0];
    if (options.openSearchAutomatically !== false && firstOpt) {
      audioTaskManager.markExternalAppOpened();
      await openMediaExternalOption(firstOpt);
    }
    const msg = `Đang mở kết quả tìm kiếm ${kind === 'movie' ? 'phim' : 'nhạc'} "${trimmed}" trên ${firstOpt?.label || 'YouTube'}.`;
    showFloatingToast({ severity: 'info', title: 'Mở kết quả tìm kiếm', message: msg });
    return {
      status: 'opened_external_search',
      spokenReply: msg,
      chatReply: msg,
      searchResult: result,
    };
  }

  if (result.playableItems.length > 0) {
    const first =
      kind === 'movie'
        ? playVideoTrackList(result.playableItems, 0)
        : playMusicTrackList(result.playableItems, 0, {
            searchNotice: firstSourceNotice(result.playableItems[0]),
            viewMode: options?.openFull ? 'full' : 'mini',
          });
    if (first) {
      const isPreview = first.sourceId === 'itunes_preview';
      const label = kind === 'movie' ? 'video' : isPreview ? 'bản nghe thử 30 giây' : 'bài';
      const spoken = `Đang mở ${label} ${first.title}${first.artist ? ` của ${first.artist}` : ''}.`;
      showFloatingToast({
        severity: 'success',
        title: first.sourceLabel,
        message: `${first.title}${first.artist ? ` · ${first.artist}` : ''}`,
      });
      return {
        status: 'playing_in_app',
        spokenReply: spoken,
        chatReply: result.note,
        track: first,
        searchResult: result,
      };
    }
  }

  // Honest fallback — NEVER fake "Đang phát" for search-only links!
  const targetOpt = result.externalOptions[0];
  if (options?.openSearchAutomatically !== false && targetOpt) {
    audioTaskManager.markExternalAppOpened();
    await openMediaExternalOption(targetOpt);
  }
  const honestMsg = `Đang mở kết quả tìm kiếm "${trimmed}" trên ${targetOpt?.label || 'YouTube'} vì chưa lấy được luồng phát trực tiếp trong ứng dụng.`;
  showFloatingToast({
    severity: 'info',
    title: 'Chỉ mở liên kết tìm kiếm',
    message: honestMsg,
  });
  return {
    status: 'opened_external_search',
    spokenReply: `Đang mở kết quả tìm kiếm ${trimmed} trên YouTube.`,
    chatReply: honestMsg,
    searchResult: result,
  };
}

// --- Music Player Controls ---

export function toggleMusicPlayPause(byUser = true): boolean {
  if (!state.music.currentTrack || !state.music.currentTrack.playableInApp) return false;
  if (state.music.isPlaying) {
    emitCommand({ target: 'music', type: 'pause', byUser });
  } else {
    if (state.music.endedAtMs !== null) {
      state = withProjection(
        { ...state.music, endedAtMs: null },
        state.video,
        state.activeChannel,
        state.musicViewMode,
        state.videoExpanded
      );
      emitState();
    }
    if (state.video.isPlaying || state.video.currentTrack) {
      emitCommand({ target: 'video', type: 'stop' });
      state = withProjection(
        { ...state.music, endedAtMs: null },
        { ...state.video, isPlaying: false, isLoading: false },
        'music',
        state.musicViewMode,
        state.videoExpanded
      );
      emitState();
    }
    nativePauseEmbeddedBrowserMedia();
    emitCommand({ target: 'music', type: 'play', byUser });
  }
  return true;
}

export function pauseMusic(byUser = true): boolean {
  if (!state.music.currentTrack) return false;
  emitCommand({ target: 'music', type: 'pause', byUser });
  return true;
}

export function resumeMusic(byUser = true): boolean {
  if (!state.music.currentTrack || !state.music.currentTrack.playableInApp) return false;
  if (state.music.endedAtMs !== null) {
    _updateChannelTelemetry('music', { endedAtMs: null });
  }
  if (state.video.isPlaying) {
    emitCommand({ target: 'video', type: 'stop' });
  }
  nativePauseEmbeddedBrowserMedia();
  emitCommand({ target: 'music', type: 'play', byUser });
  return true;
}

export function nextMusicTrack(): MediaTrackItem | null {
  if (state.music.queue.length <= 1) return null;
  const nextIdx = (state.music.currentIndex + 1) % state.music.queue.length;
  return playMusicTrackList(state.music.queue, nextIdx, {
    viewMode: state.musicViewMode === 'closed' ? 'mini' : state.musicViewMode,
  });
}

export function prevMusicTrack(): MediaTrackItem | null {
  if (state.music.queue.length <= 1) return null;
  const prevIdx = (state.music.currentIndex - 1 + state.music.queue.length) % state.music.queue.length;
  return playMusicTrackList(state.music.queue, prevIdx, {
    viewMode: state.musicViewMode === 'closed' ? 'mini' : state.musicViewMode,
  });
}

export function seekMusicTo(seconds: number): void {
  if (!state.music.currentTrack || !state.music.durationSec || !Number.isFinite(seconds)) return;
  if (state.music.endedAtMs !== null) {
    _updateChannelTelemetry('music', { endedAtMs: null });
  }
  const clamped = Math.max(0, Math.min(state.music.durationSec, seconds));
  emitCommand({ target: 'music', type: 'seek', seconds: clamped });
}

// --- Video Player Controls ---

export function toggleVideoPlayPause(byUser = true): boolean {
  if (!state.video.currentTrack || !state.video.currentTrack.playableInApp) return false;
  if (state.video.isPlaying) {
    emitCommand({ target: 'video', type: 'pause', byUser });
  } else {
    if (state.video.endedAtMs !== null) {
      state = withProjection(
        state.music,
        { ...state.video, endedAtMs: null },
        state.activeChannel,
        state.musicViewMode,
        state.videoExpanded
      );
      emitState();
    }
    if (state.music.isPlaying || state.music.currentTrack) {
      emitCommand({ target: 'music', type: 'stop' });
      state = withProjection(
        { ...state.music, isPlaying: false, isLoading: false },
        { ...state.video, endedAtMs: null },
        'video',
        state.music.currentTrack ? 'hidden' : 'closed',
        state.videoExpanded
      );
      emitState();
    }
    nativePauseEmbeddedBrowserMedia();
    emitCommand({ target: 'video', type: 'play', byUser });
  }
  return true;
}

export function pauseVideo(byUser = true): boolean {
  if (!state.video.currentTrack) return false;
  emitCommand({ target: 'video', type: 'pause', byUser });
  return true;
}

export function resumeVideo(byUser = true): boolean {
  if (!state.video.currentTrack || !state.video.currentTrack.playableInApp) return false;
  if (state.video.endedAtMs !== null) {
    _updateChannelTelemetry('video', { endedAtMs: null });
  }
  if (state.music.isPlaying) {
    emitCommand({ target: 'music', type: 'stop' });
  }
  nativePauseEmbeddedBrowserMedia();
  emitCommand({ target: 'video', type: 'play', byUser });
  return true;
}

export function nextVideoTrack(): MediaTrackItem | null {
  if (state.video.queue.length <= 1) return null;
  const nextIdx = (state.video.currentIndex + 1) % state.video.queue.length;
  return playVideoTrackList(state.video.queue, nextIdx);
}

export function prevVideoTrack(): MediaTrackItem | null {
  if (state.video.queue.length <= 1) return null;
  const prevIdx = (state.video.currentIndex - 1 + state.video.queue.length) % state.video.queue.length;
  return playVideoTrackList(state.video.queue, prevIdx);
}

export function seekVideoTo(seconds: number): void {
  if (!state.video.currentTrack || !state.video.durationSec || !Number.isFinite(seconds)) return;
  if (state.video.endedAtMs !== null) {
    _updateChannelTelemetry('video', { endedAtMs: null });
  }
  const clamped = Math.max(0, Math.min(state.video.durationSec, seconds));
  emitCommand({ target: 'video', type: 'seek', seconds: clamped });
}

// --- Backward-compatible unified helpers operating on activeChannel ---

export function togglePlayPause(byUser = true): boolean {
  return state.activeChannel === 'video' ? toggleVideoPlayPause(byUser) : toggleMusicPlayPause(byUser);
}

export function pauseMedia(byUser = true): boolean {
  const m = pauseMusic(byUser);
  const v = pauseVideo(byUser);
  return m || v;
}

export function resumeMedia(byUser = true): boolean {
  return state.activeChannel === 'video' ? resumeVideo(byUser) : resumeMusic(byUser);
}

export function nextTrack(): MediaTrackItem | null {
  return state.activeChannel === 'video' ? nextVideoTrack() : nextMusicTrack();
}

export function prevTrack(): MediaTrackItem | null {
  return state.activeChannel === 'video' ? prevVideoTrack() : prevMusicTrack();
}

export function seekTo(seconds: number): void {
  if (state.activeChannel === 'video') {
    seekVideoTo(seconds);
  } else {
    seekMusicTo(seconds);
  }
}

export function setMediaViewMode(viewMode: MediaPlayerViewMode): void {
  state = withProjection(state.music, state.video, state.activeChannel, viewMode, state.videoExpanded);
  emitState();
}

export function toggleVideoExpanded(): void {
  state = withProjection(
    state.music,
    state.video,
    state.activeChannel,
    state.musicViewMode,
    !state.videoExpanded
  );
  emitState();
}

export function closeAndStopMedia(): void {
  emitCommand({ target: 'music', type: 'stop' });
  emitCommand({ target: 'video', type: 'stop' });
  audioTaskManager.unregisterMediaController();
  setGlobalSelfAudioState({ isMusicPlaying: false });
  state = withProjection(emptyChannel(), emptyChannel(), null, 'closed', false);
  emitState();
}

export async function openChannelInExternal(
  channel: 'music' | 'video',
  optionId: MediaExternalOption['id'] = 'youtube'
): Promise<boolean> {
  const track = channel === 'video' ? state.video.currentTrack : state.music.currentTrack;
  if (!track) return false;
  const opt = track.externalOptions.find((o) => o.id === optionId) || track.externalOptions[0];
  if (!opt) return false;
  audioTaskManager.markExternalAppOpened();
  emitCommand({ target: channel, type: 'pause', byUser: true });
  return openMediaExternalOption(opt);
}

export async function openCurrentInExternal(
  optionId: MediaExternalOption['id'] = 'youtube'
): Promise<boolean> {
  const target: 'music' | 'video' = state.activeChannel === 'video' ? 'video' : 'music';
  return openChannelInExternal(target, optionId);
}
