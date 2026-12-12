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

export type MediaPlayerViewMode = 'closed' | 'mini' | 'hidden' | 'full';

export interface MediaPlayerState {
  queue: MediaTrackItem[];
  currentIndex: number;
  currentTrack: MediaTrackItem | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTimeSec: number;
  durationSec: number | null;
  viewMode: MediaPlayerViewMode;
  videoExpanded: boolean;
  errorMessage: string | null;
  searchNotice: string | null;
}

export type MediaPlayerCommand =
  | { type: 'play'; byUser: boolean }
  | { type: 'pause'; byUser: boolean }
  | { type: 'seek'; seconds: number }
  | { type: 'stop' };

const initialState: MediaPlayerState = {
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
};

let state: MediaPlayerState = { ...initialState };
const stateListeners = new Set<(snap: MediaPlayerState) => void>();
const commandListeners = new Set<(cmd: MediaPlayerCommand) => void>();

function emitState() {
  const snap = { ...state };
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
      // Ignore
    }
  });
}

export function getMediaPlayerState(): MediaPlayerState {
  return { ...state };
}

export function subscribeMediaPlayerState(cb: (snap: MediaPlayerState) => void): () => void {
  stateListeners.add(cb);
  cb({ ...state });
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
 * Internal state patch helper invoked by LiquidMediaPlayer from real <audio> / YouTube IFrame callbacks only.
 */
export function _updateMediaTelemetry(
  patch: Partial<
    Pick<MediaPlayerState, 'isPlaying' | 'isLoading' | 'currentTimeSec' | 'durationSec' | 'errorMessage'>
  >
): void {
  state = { ...state, ...patch };
  emitState();
}

export function playMediaTrackList(
  items: MediaTrackItem[],
  startIndex = 0,
  options?: { openFull?: boolean; searchNotice?: string | null }
): MediaTrackItem | null {
  const playable = items.filter((item) => item.playableInApp && !item.isSearchOnly);
  if (playable.length === 0) return null;

  const safeIdx = Math.max(0, Math.min(playable.length - 1, startIndex));
  const track = playable[safeIdx];

  // Stop previous track cleanly if switching Music <-> Movie (mutual exclusion)
  if (state.currentTrack && state.currentTrack.kind !== track.kind) {
    emitCommand({ type: 'stop' });
  }

  state = {
    queue: playable,
    currentIndex: safeIdx,
    currentTrack: track,
    isPlaying: false, // Wait for real player play event
    isLoading: true,
    currentTimeSec: 0,
    durationSec: typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : null,
    viewMode: options?.openFull || track.kind === 'movie' ? 'full' : 'mini',
    videoExpanded: false,
    errorMessage: null,
    searchNotice: options?.searchNotice ?? null,
  };
  setGlobalSelfAudioState({
    isMusicPlaying: false,
    songTitle: track.title,
    songArtist: track.artist,
  });
  emitState();
  return track;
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
    const first = playMediaTrackList(result.playableItems, 0, {
      openFull: options?.openFull ?? kind === 'movie',
      searchNotice: firstSourceNotice(result.playableItems[0]),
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

function firstSourceNotice(track: MediaTrackItem): string | null {
  if (track.sourceId === 'itunes_preview') {
    return 'Đang phát bản nghe thử 30 giây hợp lệ từ Apple Music. Bấm YouTube bên dưới để mở bản đầy đủ.';
  }
  return null;
}

export function togglePlayPause(byUser = true): boolean {
  if (!state.currentTrack || !state.currentTrack.playableInApp) return false;
  if (state.isPlaying) {
    emitCommand({ type: 'pause', byUser });
  } else {
    emitCommand({ type: 'play', byUser });
  }
  return true;
}

export function pauseMedia(byUser = true): boolean {
  if (!state.currentTrack) return false;
  emitCommand({ type: 'pause', byUser });
  return true;
}

export function resumeMedia(byUser = true): boolean {
  if (!state.currentTrack || !state.currentTrack.playableInApp) return false;
  emitCommand({ type: 'play', byUser });
  return true;
}

export function nextTrack(): MediaTrackItem | null {
  if (state.queue.length <= 1) return null;
  const nextIdx = (state.currentIndex + 1) % state.queue.length;
  return playMediaTrackList(state.queue, nextIdx, {
    openFull: state.viewMode === 'full',
  });
}

export function prevTrack(): MediaTrackItem | null {
  if (state.queue.length <= 1) return null;
  const prevIdx = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
  return playMediaTrackList(state.queue, prevIdx, {
    openFull: state.viewMode === 'full',
  });
}

export function seekTo(seconds: number): void {
  if (!state.currentTrack || !state.durationSec || !Number.isFinite(seconds)) return;
  const clamped = Math.max(0, Math.min(state.durationSec, seconds));
  emitCommand({ type: 'seek', seconds: clamped });
}

export function setMediaViewMode(viewMode: MediaPlayerViewMode): void {
  if (!state.currentTrack && viewMode !== 'closed') return;
  state = { ...state, viewMode };
  emitState();
}

export function toggleVideoExpanded(): void {
  state = { ...state, videoExpanded: !state.videoExpanded };
  emitState();
}

export function closeAndStopMedia(): void {
  emitCommand({ type: 'stop' });
  audioTaskManager.unregisterMediaController();
  state = { ...initialState };
  emitState();
}

export async function openCurrentInExternal(
  optionId: MediaExternalOption['id'] = 'youtube'
): Promise<boolean> {
  const track = state.currentTrack;
  if (!track) return false;
  const opt =
    track.externalOptions.find((o) => o.id === optionId) || track.externalOptions[0];
  if (!opt) return false;
  audioTaskManager.markExternalAppOpened();
  emitCommand({ type: 'pause', byUser: true });
  return openMediaExternalOption(opt);
}
