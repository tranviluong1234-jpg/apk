import { Preferences } from '@capacitor/preferences';
import { setGlobalSelfAudioState } from '../utils/assistantEngine';
import { isNativeAndroid, nativeSetJsTtsSpeaking } from '../utils/capacitorBridge';

export type AudioTaskState =
  | 'IDLE'
  | 'MUSIC_PLAYING'
  | 'MUSIC_PAUSED'
  | 'LISTENING'
  | 'ASSISTANT_SPEAKING'
  | 'NOTIFICATION_SPEAKING'
  | 'MOVIE_PLAYING'
  | 'EXTERNAL_APP';

export type UnifiedAudioState =
  | 'IDLE'
  | 'LISTENING'
  | 'PROCESSING'
  | 'SPEAKING'
  | 'READING_NOTIFICATION'
  | 'PLAYING_MEDIA'
  | 'ERROR';

export type MediaKind = 'music' | 'movie';

export interface MediaPlaybackController {
  kind: MediaKind;
  isPlaying: () => boolean;
  pauseForInterrupt: () => void;
  resumeFromInterrupt: () => void;
  applyEffectiveVolume: (effectiveVolume0To100: number) => void;
  stopAndRelease: () => void;
}

export interface QueuedNotificationSpeech {
  id: string;
  signature: string;
  text: string;
  enqueuedAt: number;
  speakFn: () => void;
}

export interface AudioTaskSnapshot {
  state: AudioTaskState;
  unifiedState: UnifiedAudioState;
  lastError: string | null;
  savedMediaVolume: number; // 0..100 single source of truth (never mutated by ducking!)
  effectiveMediaVolume: number; // 0..100 actual player gain (may be ducked)
  isDucked: boolean;
  isListening: boolean;
  isAssistantSpeaking: boolean;
  isNotificationSpeaking: boolean;
  activeMediaKind: MediaKind | null;
  mediaPlaying: boolean;
  queuedNotificationCount: number;
  notificationPaused: boolean;
}

const MEDIA_VOLUME_STORAGE_KEY = 'vl_media_volume_sot_v1';
const DUCK_MULTIPLIER = 0.2;
const NOTIF_DEDUPE_WINDOW_MS = 12_000;

function clampVolume(v: number): number {
  if (!Number.isFinite(v)) return 75;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function readInitialMediaVolume(): number {
  try {
    const dedicated = localStorage.getItem(MEDIA_VOLUME_STORAGE_KEY);
    if (dedicated !== null) {
      return clampVolume(Number(dedicated));
    }
    const rawSettings = localStorage.getItem('vl_settings');
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings) as { mediaVolume?: number };
      if (typeof parsed.mediaVolume === 'number') {
        return clampVolume(parsed.mediaVolume);
      }
    }
  } catch {
    // Ignore storage error
  }
  return 75;
}

class AudioTaskManager {
  private savedMediaVolume: number = readInitialMediaVolume();
  private volumeHydrated = false;
  private isListening = false;
  private isAssistantSpeaking = false;
  private isNotificationSpeaking = false;
  private processingActive = false;
  private lastError: string | null = null;
  private lastListeningTingAtMs = 0;
  private notificationPaused = false;
  private inExternalApp = false;

  private activeMediaKind: MediaKind | null = null;
  private mediaPlaying = false;
  private userManuallyPaused = false;
  private pausedByInterrupt = false;
  private interruptPauseMode: 'none' | 'duck' | 'pause' = 'none';

  private controller: MediaPlaybackController | null = null;
  private stopNotificationTtsHook: (() => void) | null = null;

  private notificationQueue: QueuedNotificationSpeech[] = [];
  private recentNotifSignatures = new Map<string, number>();

  private listeners = new Set<(snap: AudioTaskSnapshot) => void>();
  private volumeListeners = new Set<(volume: number) => void>();

  async initPersistedMediaVolume(fallbackFromSettings?: number): Promise<number> {
    if (this.volumeHydrated) return this.savedMediaVolume;
    this.volumeHydrated = true;
    try {
      const pref = await Preferences.get({ key: MEDIA_VOLUME_STORAGE_KEY });
      if (pref?.value !== null && pref?.value !== undefined && pref.value !== '') {
        const parsed = clampVolume(Number(pref.value));
        this.savedMediaVolume = parsed;
        try {
          localStorage.setItem(MEDIA_VOLUME_STORAGE_KEY, String(parsed));
        } catch {
          // Ignore
        }
        this.syncEffectiveVolumeToController();
        this.notifyVolumeListeners();
        this.emit();
        return parsed;
      }
      if (typeof fallbackFromSettings === 'number') {
        this.savedMediaVolume = clampVolume(fallbackFromSettings);
        void this.persistMediaVolume(this.savedMediaVolume);
      }
    } catch {
      // Ignore native preference error on web
    }
    return this.savedMediaVolume;
  }

  private async persistMediaVolume(vol: number): Promise<void> {
    try {
      localStorage.setItem(MEDIA_VOLUME_STORAGE_KEY, String(vol));
    } catch {
      // Ignore
    }
    try {
      await Preferences.set({ key: MEDIA_VOLUME_STORAGE_KEY, value: String(vol) });
    } catch {
      // Ignore
    }
  }

  getSavedMediaVolume(): number {
    return this.savedMediaVolume;
  }

  /**
   * Single source of truth setter for USER media volume (0-100).
   * Never call this for temporary ducking!
   */
  setUserMediaVolume(volume: number): number {
    const clamped = clampVolume(volume);
    if (clamped === this.savedMediaVolume) {
      this.syncEffectiveVolumeToController();
      return clamped;
    }
    this.savedMediaVolume = clamped;
    void this.persistMediaVolume(clamped);
    this.syncEffectiveVolumeToController();
    this.notifyVolumeListeners();
    this.emit();
    return clamped;
  }

  adjustUserMediaVolume(delta: number): number {
    return this.setUserMediaVolume(this.savedMediaVolume + delta);
  }

  isDucked(): boolean {
    return this.isListening || this.isAssistantSpeaking || this.isNotificationSpeaking;
  }

  getEffectiveMediaVolume(): number {
    if (!this.isDucked()) return this.savedMediaVolume;
    if (this.savedMediaVolume <= 0) return 0;
    return Math.max(6, Math.round(this.savedMediaVolume * DUCK_MULTIPLIER));
  }

  private computeState(): AudioTaskState {
    // Priority: 1. Listening > 2. Assistant Speaking > 3. Notification Speaking > 4. Music/Movie > 5. Idle
    if (this.isListening) return 'LISTENING';
    if (this.isAssistantSpeaking) return 'ASSISTANT_SPEAKING';
    if (this.isNotificationSpeaking) return 'NOTIFICATION_SPEAKING';
    if (this.activeMediaKind === 'movie' && this.mediaPlaying) return 'MOVIE_PLAYING';
    if (this.activeMediaKind === 'music' && this.mediaPlaying) return 'MUSIC_PLAYING';
    if (this.activeMediaKind === 'music' && !this.mediaPlaying) return 'MUSIC_PAUSED';
    if (this.inExternalApp) return 'EXTERNAL_APP';
    return 'IDLE';
  }

  private computeUnifiedState(): UnifiedAudioState {
    if (this.lastError) return 'ERROR';
    if (this.isListening) return 'LISTENING';
    if (this.isAssistantSpeaking) return 'SPEAKING';
    if (this.isNotificationSpeaking) return 'READING_NOTIFICATION';
    if (this.processingActive) return 'PROCESSING';
    if (this.mediaPlaying) return 'PLAYING_MEDIA';
    return 'IDLE';
  }

  setProcessing(active: boolean): void {
    if (this.processingActive === active) return;
    this.processingActive = active;
    if (active) {
      this.lastError = null;
    }
    this.emit();
  }

  reportError(message: string): void {
    this.processingActive = false;
    this.isListening = false;
    this.lastError = (message || '').trim() || 'Lỗi hệ thống âm thanh';
    this.emit();
  }

  clearError(): void {
    if (!this.lastError) return;
    this.lastError = null;
    this.emit();
  }

  canPlayListeningTing(reason = 'mic_activated'): boolean {
    if (!reason || this.isAssistantSpeaking || this.isNotificationSpeaking || this.processingActive) {
      return false;
    }
    const now = Date.now();
    if (now - this.lastListeningTingAtMs < 2000) {
      return false;
    }
    this.lastListeningTingAtMs = now;
    return true;
  }

  getSnapshot(): AudioTaskSnapshot {
    return {
      state: this.computeState(),
      unifiedState: this.computeUnifiedState(),
      lastError: this.lastError,
      savedMediaVolume: this.savedMediaVolume,
      effectiveMediaVolume: this.getEffectiveMediaVolume(),
      isDucked: this.isDucked(),
      isListening: this.isListening,
      isAssistantSpeaking: this.isAssistantSpeaking,
      isNotificationSpeaking: this.isNotificationSpeaking,
      activeMediaKind: this.activeMediaKind,
      mediaPlaying: this.mediaPlaying,
      queuedNotificationCount: this.notificationQueue.length,
      notificationPaused: this.notificationPaused,
    };
  }

  subscribe(cb: (snap: AudioTaskSnapshot) => void): () => void {
    this.listeners.add(cb);
    cb(this.getSnapshot());
    return () => {
      this.listeners.delete(cb);
    };
  }

  subscribeMediaVolume(cb: (volume: number) => void): () => void {
    this.volumeListeners.add(cb);
    return () => {
      this.volumeListeners.delete(cb);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {
        // Ignore
      }
    });
  }

  private notifyVolumeListeners(): void {
    const vol = this.savedMediaVolume;
    this.volumeListeners.forEach((cb) => {
      try {
        cb(vol);
      } catch {
        // Ignore
      }
    });
  }

  private syncEffectiveVolumeToController(): void {
    try {
      this.controller?.applyEffectiveVolume(this.getEffectiveMediaVolume());
    } catch {
      // Ignore controller errors
    }
  }

  registerStopNotificationTtsHook(hook: () => void): void {
    this.stopNotificationTtsHook = hook;
  }

  /**
   * Registers the single active internal media controller (music OR movie).
   * Enforces mutual exclusion: switching Music <-> Movie stops & releases the previous player first.
   */
  registerMediaController(next: MediaPlaybackController): void {
    if (this.controller && this.controller !== next) {
      try {
        this.controller.stopAndRelease();
      } catch {
        // Ignore
      }
      this.pausedByInterrupt = false;
      this.interruptPauseMode = 'none';
    }
    this.controller = next;
    this.activeMediaKind = next.kind;
    this.inExternalApp = false;
    this.userManuallyPaused = false;
    this.syncEffectiveVolumeToController();
    this.emit();
  }

  unregisterMediaController(target?: MediaPlaybackController): void {
    if (target && this.controller && this.controller !== target) return;
    this.controller = null;
    this.activeMediaKind = null;
    this.mediaPlaying = false;
    this.pausedByInterrupt = false;
    this.interruptPauseMode = 'none';
    this.userManuallyPaused = false;
    setGlobalSelfAudioState({ isMusicPlaying: false, songTitle: '', songArtist: '' });
    this.emit();
  }

  notifyMediaPlaybackState(playing: boolean, byUser = false): void {
    this.mediaPlaying = playing;
    if (byUser) {
      if (!playing) {
        this.userManuallyPaused = true;
        this.pausedByInterrupt = false;
      } else {
        this.userManuallyPaused = false;
      }
    }
    setGlobalSelfAudioState({ isMusicPlaying: playing });
    if (playing && this.isDucked()) {
      this.applyInterruptToMedia(this.isListening ? 'pause' : 'duck');
    } else if (playing) {
      this.syncEffectiveVolumeToController();
    }
    this.emit();
  }

  markExternalAppOpened(): void {
    if (this.controller) {
      try {
        if (this.controller.isPlaying()) {
          this.controller.pauseForInterrupt();
        }
      } catch {
        // Ignore
      }
    }
    this.mediaPlaying = false;
    this.inExternalApp = true;
    this.emit();
  }

  private applyInterruptToMedia(mode: 'duck' | 'pause'): void {
    if (!this.controller) return;
    this.syncEffectiveVolumeToController();
    if (mode === 'pause' && this.controller.isPlaying() && !this.userManuallyPaused) {
      this.pausedByInterrupt = true;
      this.interruptPauseMode = 'pause';
      try {
        this.controller.pauseForInterrupt();
      } catch {
        // Ignore
      }
    } else if (mode === 'duck' && this.interruptPauseMode === 'none') {
      this.interruptPauseMode = 'duck';
    }
  }

  private maybeRestoreMediaAfterInterrupt(): void {
    if (this.isDucked()) {
      this.syncEffectiveVolumeToController();
      return;
    }
    this.interruptPauseMode = 'none';
    this.syncEffectiveVolumeToController();
    if (this.pausedByInterrupt && !this.userManuallyPaused && this.controller) {
      this.pausedByInterrupt = false;
      try {
        this.controller.resumeFromInterrupt();
      } catch {
        // Ignore
      }
    } else {
      this.pausedByInterrupt = false;
    }
  }

  /**
   * Priority 1: Assistant mic listening / wake word captured.
   * Immediately ducks/pauses active media and stops any ongoing notification reading (preserving queue).
   */
  beginListening(pauseMedia = true): void {
    this.isListening = true;
    if (this.isNotificationSpeaking) {
      this.isNotificationSpeaking = false;
      try {
        this.stopNotificationTtsHook?.();
      } catch {
        // Ignore
      }
    }
    this.applyInterruptToMedia(pauseMedia ? 'pause' : 'duck');
    this.emit();
  }

  endListening(): void {
    if (!this.isListening) return;
    this.isListening = false;
    this.maybeRestoreMediaAfterInterrupt();
    this.emit();
    this.scheduleDrainNotificationQueue();
  }

  /**
   * Priority 2: Assistant TTS speaking.
   */
  beginAssistantSpeech(fromNativeTts = false): void {
    if (this.isNotificationSpeaking) {
      this.isNotificationSpeaking = false;
      try {
        this.stopNotificationTtsHook?.();
      } catch {
        // Ignore
      }
    }
    this.isAssistantSpeaking = true;
    setGlobalSelfAudioState({ isSpeakingOutput: true });
    if (isNativeAndroid() && !fromNativeTts) nativeSetJsTtsSpeaking(true);
    this.applyInterruptToMedia('duck');
    this.emit();
  }

  endAssistantSpeech(fromNativeTts = false): void {
    if (!this.isAssistantSpeaking) return;
    this.isAssistantSpeaking = false;
    const stillSpeaking = this.isNotificationSpeaking;
    setGlobalSelfAudioState({ isSpeakingOutput: stillSpeaking });
    if (isNativeAndroid() && !fromNativeTts) nativeSetJsTtsSpeaking(stillSpeaking);
    this.maybeRestoreMediaAfterInterrupt();
    this.emit();
    this.scheduleDrainNotificationQueue();
  }

  /**
   * Priority 3: Notification TTS speaking.
   */
  beginNotificationSpeech(fromNativeTts = false): void {
    this.isNotificationSpeaking = true;
    setGlobalSelfAudioState({ isSpeakingOutput: true });
    if (isNativeAndroid() && !fromNativeTts) nativeSetJsTtsSpeaking(true);
    this.applyInterruptToMedia('duck');
    this.emit();
  }

  endNotificationSpeech(fromNativeTts = false): void {
    if (!this.isNotificationSpeaking) return;
    this.isNotificationSpeaking = false;
    const stillSpeaking = this.isAssistantSpeaking;
    setGlobalSelfAudioState({ isSpeakingOutput: stillSpeaking });
    if (isNativeAndroid() && !fromNativeTts) nativeSetJsTtsSpeaking(stillSpeaking);
    this.maybeRestoreMediaAfterInterrupt();
    this.emit();
    this.scheduleDrainNotificationQueue();
  }

  pauseNotificationReading(): void {
    this.notificationPaused = true;
    if (this.isNotificationSpeaking) {
      this.isNotificationSpeaking = false;
      try {
        this.stopNotificationTtsHook?.();
      } catch {
        // Ignore
      }
      const stillSpeaking = this.isAssistantSpeaking;
      setGlobalSelfAudioState({ isSpeakingOutput: stillSpeaking });
      if (isNativeAndroid()) nativeSetJsTtsSpeaking(stillSpeaking);
      this.maybeRestoreMediaAfterInterrupt();
    }
    this.emit();
  }

  resumeNotificationReading(): void {
    this.notificationPaused = false;
    this.emit();
    this.scheduleDrainNotificationQueue();
  }

  cancelNotificationReading(clearQueue = true): void {
    this.notificationPaused = false;
    if (clearQueue) {
      this.notificationQueue = [];
    }
    if (this.isNotificationSpeaking) {
      this.isNotificationSpeaking = false;
      try {
        this.stopNotificationTtsHook?.();
      } catch {
        // Ignore
      }
      const stillSpeaking = this.isAssistantSpeaking;
      setGlobalSelfAudioState({ isSpeakingOutput: stillSpeaking });
      if (isNativeAndroid()) nativeSetJsTtsSpeaking(stillSpeaking);
      this.maybeRestoreMediaAfterInterrupt();
    }
    this.emit();
  }

  /**
   * Requests to speak an incoming notification.
   * - If mic is LISTENING, paused, or assistant/notification TTS is already speaking, queues safely without interrupting mic!
   * - Deduplicates repeated notifications within a 12-second window.
   */
  enqueueOrSpeakNotification(item: Omit<QueuedNotificationSpeech, 'enqueuedAt'>): 'spoken' | 'queued' | 'duplicate' {
    const now = Date.now();
    for (const [sig, ts] of this.recentNotifSignatures.entries()) {
      if (now - ts > NOTIF_DEDUPE_WINDOW_MS) {
        this.recentNotifSignatures.delete(sig);
      }
    }
    const prevTs = this.recentNotifSignatures.get(item.signature);
    if (prevTs && now - prevTs < NOTIF_DEDUPE_WINDOW_MS) {
      return 'duplicate';
    }
    this.recentNotifSignatures.set(item.signature, now);

    if (
      this.notificationPaused ||
      this.isListening ||
      this.isAssistantSpeaking ||
      this.isNotificationSpeaking
    ) {
      if (!this.notificationQueue.some((q) => q.signature === item.signature)) {
        this.notificationQueue.push({ ...item, enqueuedAt: now });
        if (this.notificationQueue.length > 15) {
          this.notificationQueue.shift();
        }
        this.emit();
      }
      return 'queued';
    }

    item.speakFn();
    return 'spoken';
  }

  private scheduleDrainNotificationQueue(): void {
    if (typeof window === 'undefined') return;
    window.setTimeout(() => {
      if (
        this.notificationPaused ||
        this.isListening ||
        this.isAssistantSpeaking ||
        this.isNotificationSpeaking
      ) {
        return;
      }
      const next = this.notificationQueue.shift();
      if (!next) return;
      this.emit();
      next.speakFn();
    }, 320);
  }
}

export const audioTaskManager = new AudioTaskManager();
