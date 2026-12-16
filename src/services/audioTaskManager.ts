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

export type VoiceMicStage =
  | 'IDLE'
  | 'MIC_STARTED'
  | 'MIC_LISTENING'
  | 'MIC_AUDIO_RECEIVED'
  | 'SPEECH_RECOGNIZED'
  | 'ERROR';

export type SpeechErrorCategory =
  | 'RECOGNITION_SERVICE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'AUDIO_ERROR'
  | 'NO_MATCH'
  | 'SPEECH_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'RECOGNIZER_BUSY'
  | 'CLIENT_ERROR'
  | 'ALERT_TTS_PROTECTED';

export interface ClassifiedSpeechError {
  category: SpeechErrorCategory;
  webError: string;
  message: string;
  androidCode?: number;
}

export interface FollowUpDecisionContext {
  ttsCompleted: boolean;
  isAlert: boolean;
  isAlertTtsSpeaking: boolean;
  musicPlaying: boolean;
  isGoodbye: boolean;
  userManuallyStoppedMic: boolean;
  initiatedByVoice: boolean;
  autoFollowUpRequested: boolean;
  assistantEnabled: boolean;
  micPaused: boolean;
  isAssistantTabActive: boolean;
  isAppForeground: boolean;
  isDocumentHidden: boolean;
  msSinceLastTtsCompleted: number;
}

export interface FollowUpDecisionResult {
  shouldReopenMic: boolean;
  skipTing: boolean;
  cooldownRemainingMs: number;
  reasonEvent: string;
}

export const VOICE_POST_TTS_ECHO_COOLDOWN_MS = 450;

function normalizeSpeechCheckText(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isGoodbyeTranscript(text: string): boolean {
  const norm = normalizeSpeechCheckText(text);
  if (!norm) return false;
  return /\b(tam biet|bye|goodbye|nghi di|nghi nha|nghi nhe|thoi nhe|thoi nha|thoi khong can|khong can nua|cam on xong roi|xong roi nhe|xong roi nha|tat mic|tat micro|ngung nghe|dung nghe|khong noi nua|het roi cam on|chao nhe|chao nha|ngu ngon)\b/.test(
    norm
  );
}

export function classifySpeechError(input: {
  androidCode?: number;
  webError?: string;
  unavailable?: boolean;
  alertProtected?: boolean;
  message?: string;
}): ClassifiedSpeechError {
  if (input.alertProtected) {
    return {
      category: 'ALERT_TTS_PROTECTED',
      webError: 'alert-protected',
      message: input.message || 'Đang ưu tiên phát cảnh báo khẩn cấp, không ngắt giọng đọc.',
      androidCode: input.androidCode,
    };
  }
  if (input.unavailable || input.webError === 'unavailable') {
    return {
      category: 'RECOGNITION_SERVICE_UNAVAILABLE',
      webError: 'unavailable',
      message:
        input.message ||
        'Thiết bị chưa cài hoặc chưa bật dịch vụ nhận diện giọng nói Google/Hệ thống.',
      androidCode: input.androidCode,
    };
  }
  if (
    input.androidCode === 9 ||
    input.webError === 'not-allowed' ||
    input.webError === 'service-not-allowed'
  ) {
    return {
      category: 'PERMISSION_DENIED',
      webError: 'not-allowed',
      message: input.message || 'Ứng dụng chưa được cấp quyền sử dụng Micro.',
      androidCode: input.androidCode,
    };
  }
  if (input.androidCode === 3 || input.webError === 'audio-capture') {
    return {
      category: 'AUDIO_ERROR',
      webError: 'audio-capture',
      message: input.message || 'Lỗi phần cứng thu âm Micro hoặc kênh audio đang bị chiếm.',
      androidCode: input.androidCode,
    };
  }
  if (input.androidCode === 7 || input.webError === 'no-speech') {
    return {
      category: 'NO_MATCH',
      webError: 'no-speech',
      message: input.message || 'Không nghe rõ câu nói nào, anh hãy thử nói lại nhé.',
      androidCode: input.androidCode,
    };
  }
  if (input.androidCode === 6 || input.webError === 'speech-timeout') {
    return {
      category: 'SPEECH_TIMEOUT',
      webError: 'no-speech',
      message: input.message || 'Quá thời gian chờ giọng nói.',
      androidCode: input.androidCode,
    };
  }
  if (
    input.androidCode === 1 ||
    input.androidCode === 2 ||
    input.androidCode === 4 ||
    input.androidCode === 10 ||
    input.androidCode === 11 ||
    input.webError === 'network'
  ) {
    return {
      category: 'NETWORK_ERROR',
      webError: 'network',
      message: input.message || 'Lỗi mạng hoặc máy chủ nhận diện giọng nói.',
      androidCode: input.androidCode,
    };
  }
  if (input.androidCode === 8 || input.webError === 'recognizer-busy') {
    return {
      category: 'RECOGNIZER_BUSY',
      webError: 'aborted',
      message: input.message || 'Bộ nhận diện giọng nói đang bận xử lý phiên trước.',
      androidCode: input.androidCode,
    };
  }
  return {
    category: 'CLIENT_ERROR',
    webError: input.webError || 'aborted',
    message: input.message || 'Không thể khởi tạo phiên nghe giọng nói lúc này.',
    androidCode: input.androidCode,
  };
}

export function decidePostTtsFollowUp(ctx: FollowUpDecisionContext): FollowUpDecisionResult {
  if (!ctx.ttsCompleted) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'TTS_NOT_COMPLETED',
    };
  }
  if (ctx.isAlert) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'ALERT_CONTEXT_NO_FOLLOWUP',
    };
  }
  if (ctx.isAlertTtsSpeaking) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'ALERT_TTS_PROTECTED',
    };
  }
  if (ctx.musicPlaying) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'MEDIA_PLAYING',
    };
  }
  if (ctx.isGoodbye) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'GOODBYE_INTENT',
    };
  }
  if (ctx.userManuallyStoppedMic) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'USER_MANUALLY_STOPPED_MIC',
    };
  }
  if (!ctx.initiatedByVoice) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'NOT_INITIATED_BY_VOICE',
    };
  }
  if (!ctx.autoFollowUpRequested) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'FOLLOWUP_NOT_REQUESTED',
    };
  }
  if (!ctx.assistantEnabled) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'ASSISTANT_DISABLED',
    };
  }
  if (ctx.micPaused) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'MIC_PAUSED',
    };
  }
  if (!ctx.isAssistantTabActive) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'TAB_INACTIVE',
    };
  }
  if (!ctx.isAppForeground || ctx.isDocumentHidden) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: 0,
      reasonEvent: 'APP_BACKGROUND',
    };
  }
  const elapsed = Number.isFinite(ctx.msSinceLastTtsCompleted) ? ctx.msSinceLastTtsCompleted : 0;
  if (elapsed < VOICE_POST_TTS_ECHO_COOLDOWN_MS) {
    return {
      shouldReopenMic: false,
      skipTing: true,
      cooldownRemainingMs: Math.max(1, Math.ceil(VOICE_POST_TTS_ECHO_COOLDOWN_MS - elapsed)),
      reasonEvent: 'ECHO_COOLDOWN_ACTIVE',
    };
  }
  return {
    shouldReopenMic: true,
    skipTing: true,
    cooldownRemainingMs: 0,
    reasonEvent: 'FOLLOWUP_REOPEN_OK',
  };
}

export interface AudioTaskSnapshot {
  state: AudioTaskState;
  unifiedState: UnifiedAudioState;
  lastError: string | null;
  lastSpeechError: ClassifiedSpeechError | null;
  voiceMicStage: VoiceMicStage;
  isAlertTtsSpeaking: boolean;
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
  private isAlertTtsSpeaking = false;
  private voiceMicStage: VoiceMicStage = 'IDLE';
  private processingActive = false;
  private lastError: string | null = null;
  private lastSpeechError: ClassifiedSpeechError | null = null;
  private lastListeningTingAtMs = 0;
  private notificationPaused = false;
  private inExternalApp = false;
  private tingEnabledPolicy = true;
  private assistantEnabledPolicy = true;
  private micPausedPolicy = false;
  private pocketPausedPolicy = false;

  private activeMediaKind: MediaKind | null = null;
  private mediaPlaying = false;
  private userManuallyPaused = false;
  private pausedByInterrupt = false;
  private interruptPauseMode: 'none' | 'duck' | 'pause' = 'none';

  private controller: MediaPlaybackController | null = null;
  private stopNotificationTtsHook: (() => void) | null = null;

  private notificationQueue: QueuedNotificationSpeech[] = [];
  private recentNotifSignatures = new Map<string, number>();

  private alertWaiters = new Set<() => void>();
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

  setVoiceMicStage(stage: VoiceMicStage): void {
    if (this.voiceMicStage === stage) return;
    this.voiceMicStage = stage;
    if (stage !== 'ERROR') {
      this.lastSpeechError = null;
    }
    this.emit();
  }

  getVoiceMicStage(): VoiceMicStage {
    return this.voiceMicStage;
  }

  recordSpeechError(err: ClassifiedSpeechError): void {
    this.processingActive = false;
    this.isListening = false;
    this.voiceMicStage = 'ERROR';
    this.lastSpeechError = err;
    this.lastError = err.message;
    this.emit();
  }

  reportError(message: string): void {
    this.processingActive = false;
    this.isListening = false;
    this.lastError = (message || '').trim() || 'Lỗi hệ thống âm thanh';
    this.emit();
  }

  clearError(): void {
    if (!this.lastError && !this.lastSpeechError) return;
    this.lastError = null;
    this.lastSpeechError = null;
    if (this.voiceMicStage === 'ERROR') {
      this.voiceMicStage = 'IDLE';
    }
    this.emit();
  }

  isAlertSpeaking(): boolean {
    return this.isAlertTtsSpeaking;
  }

  beginAlertTts(): void {
    this.isAlertTtsSpeaking = true;
    this.emit();
  }

  endAlertTts(): void {
    if (!this.isAlertTtsSpeaking && this.alertWaiters.size === 0) return;
    this.isAlertTtsSpeaking = false;
    const waiters = Array.from(this.alertWaiters);
    this.alertWaiters.clear();
    waiters.forEach((resolveWaiter) => {
      try {
        resolveWaiter();
      } catch {
        // Ignore waiter errors
      }
    });
    this.emit();
  }

  waitUntilAlertTtsCompletes(maxWaitMs = 4500): Promise<'completed' | 'timeout'> {
    if (!this.isAlertTtsSpeaking) {
      return Promise.resolve('completed');
    }
    const clampedWait = Math.max(0, Math.min(4500, Math.round(maxWaitMs)));
    return new Promise<'completed' | 'timeout'>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = (outcome: 'completed' | 'timeout') => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        this.alertWaiters.delete(onAlertDone);
        resolve(outcome);
      };
      const onAlertDone = () => done('completed');
      this.alertWaiters.add(onAlertDone);
      timer = setTimeout(() => done('timeout'), clampedWait);
    });
  }

  setTingPolicy(patch: {
    tingEnabled?: boolean;
    assistantEnabled?: boolean;
    micPaused?: boolean;
    pocketPaused?: boolean;
  }): void {
    if (typeof patch.tingEnabled === 'boolean') this.tingEnabledPolicy = patch.tingEnabled;
    if (typeof patch.assistantEnabled === 'boolean') this.assistantEnabledPolicy = patch.assistantEnabled;
    if (typeof patch.micPaused === 'boolean') this.micPausedPolicy = patch.micPaused;
    if (typeof patch.pocketPaused === 'boolean') this.pocketPausedPolicy = patch.pocketPaused;
  }

  canPlayListeningTing(reason = 'mic_activated'): boolean {
    if (
      !reason ||
      !this.tingEnabledPolicy ||
      !this.assistantEnabledPolicy ||
      this.micPausedPolicy ||
      this.pocketPausedPolicy ||
      this.isAlertTtsSpeaking ||
      this.isAssistantSpeaking ||
      this.isNotificationSpeaking ||
      this.processingActive
    ) {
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
      lastSpeechError: this.lastSpeechError,
      voiceMicStage: this.voiceMicStage,
      isAlertTtsSpeaking: this.isAlertTtsSpeaking,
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
