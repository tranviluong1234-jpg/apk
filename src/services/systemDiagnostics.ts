import { getAiDiagnostics } from '../utils/aiDiagnostics';
import { getApiKeySummaryStats, hasConfiguredClientSlots } from './apiKeyManager';
import { getSavedGoogleProfile, getGoogleAccessToken } from './googleAuth';
import { getBridge, isNativeAndroid } from '../utils/capacitorBridge';
import { audioTaskManager } from './audioTaskManager';
import { getMediaPlayerState } from './mediaPlayerStore';
import { getSavedVoiceProfile } from './voiceProfileService';

export type DiagnosticSeverity = 'info' | 'warn' | 'error' | 'critical';

export type DiagnosticModule =
  | 'Microphone'
  | 'SpeechRecognizer'
  | 'Native TTS'
  | 'AI Assistant'
  | 'Audio Focus'
  | 'Media Player'
  | 'Media Session'
  | 'Notification Listener'
  | 'AiForegroundService'
  | 'FloatingBubbleService'
  | 'API/Network'
  | 'Firebase Auth'
  | 'Google Drive Sync'
  | 'GitHub Sync'
  | 'SQLite/LocalStorage'
  | 'Orders/Customers/Inventory'
  | 'Weather/Maps'
  | 'Contacts/Print';

export const ALL_DIAGNOSTIC_MODULES: DiagnosticModule[] = [
  'Microphone',
  'SpeechRecognizer',
  'Native TTS',
  'AI Assistant',
  'Audio Focus',
  'Media Player',
  'Media Session',
  'Notification Listener',
  'AiForegroundService',
  'FloatingBubbleService',
  'API/Network',
  'Firebase Auth',
  'Google Drive Sync',
  'GitHub Sync',
  'SQLite/LocalStorage',
  'Orders/Customers/Inventory',
  'Weather/Maps',
  'Contacts/Print',
];

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  timestampMs: number;
  module: DiagnosticModule;
  fn: string;
  eventType: string;
  level: DiagnosticSeverity;
  beforeState?: string;
  afterState?: string;
  errorCode?: string;
  message: string;
  stack?: string;
  caller?: string;
  sessionId: string;
  repeatCount: number;
  source?: 'js' | 'native';
}

export interface ServiceLifecycleEvent {
  id: string;
  service: 'AiForegroundService' | 'NotificationListenerService' | 'FloatingBubbleService' | 'MediaPlaybackManager' | 'AudioCoordinator';
  status: 'started' | 'stopped' | 'restarted' | 'error';
  timestampMs: number;
  timestamp: string;
  reason?: string;
}

export interface ModuleHealthSnapshot {
  module: DiagnosticModule;
  status: 'ok' | 'warn' | 'error' | 'inactive';
  summary: string;
  detail: string;
  lastErrorAt?: string;
  recentErrorCount: number;
}

export interface DiagnosticsSnapshot {
  sessionId: string;
  generatedAt: string;
  platform: 'android-apk' | 'web';
  modules: ModuleHealthSnapshot[];
  logs: DiagnosticLogEntry[];
  serviceHistory: ServiceLifecycleEvent[];
  nativeDeviceSummary?: Record<string, unknown>;
}

const LOGS_STORAGE_KEY = 'vl_system_diagnostics_logs_v1';
const SERVICE_HISTORY_KEY = 'vl_system_service_lifecycle_v1';
const MAX_RING_ENTRIES = 600;
const MAX_SERVICE_EVENTS = 160;
const SESSION_ID = `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const listeners = new Set<() => void>();

/**
 * Redacts API keys, OAuth tokens, GitHub tokens, Bearer headers, and password/PIN fields
 * BEFORE any event is saved, displayed, or exported.
 */
export function redactSensitiveText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const text = typeof raw === 'string' ? raw : String(raw);
  return text
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/\b(sk-[0-9A-Za-z_-]{16,}|gsk_[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{16,}|github_pat_[0-9A-Za-z_]{16,})\b/g, '[REDACTED_SECRET_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/((?:api[_-]?key|token|secret|password|pin|access_token|refresh_token)["'\s:=]+)([^\s"',;}{]+)/gi, '$1[REDACTED]');
}

function readStoredLogs(): DiagnosticLogEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RING_ENTRIES) : [];
  } catch {
    return [];
  }
}

function saveStoredLogs(entries: DiagnosticLogEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_RING_ENTRIES)));
  } catch {
    try {
      localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(entries.slice(0, 200)));
    } catch {
      // Ignore storage quota overflow
    }
  }
}

function readServiceHistory(): ServiceLifecycleEvent[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SERVICE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SERVICE_EVENTS) : [];
  } catch {
    return [];
  }
}

function saveServiceHistory(items: ServiceLifecycleEvent[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SERVICE_HISTORY_KEY, JSON.stringify(items.slice(0, MAX_SERVICE_EVENTS)));
  } catch {
    // Ignore
  }
}

function emitDiagnosticChange(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore listener failure
    }
  });
}

export function subscribeDiagnostics(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getDiagnosticsSessionId(): string {
  return SESSION_ID;
}

export type DiagnosticModuleAlias =
  | DiagnosticModule
  | 'notification_tts'
  | 'tts_playback'
  | 'audio_ting'
  | 'media_background'
  | 'voice_profile'
  | 'contacts_picker';

function normalizeModuleAlias(raw: DiagnosticModuleAlias | string): DiagnosticModule {
  switch (raw) {
    case 'notification_tts':
    case 'tts_playback':
      return 'Native TTS';
    case 'audio_ting':
      return 'Audio Focus';
    case 'media_background':
      return 'Media Player';
    case 'voice_profile':
      return 'Microphone';
    case 'contacts_picker':
      return 'Contacts/Print';
    default:
      return ALL_DIAGNOSTIC_MODULES.includes(raw as DiagnosticModule)
        ? (raw as DiagnosticModule)
        : 'API/Network';
  }
}

function normalizeSeverityInput(raw?: string): DiagnosticSeverity {
  const s = (raw || 'info').toLowerCase();
  if (s === 'critical') return 'critical';
  if (s === 'error') return 'error';
  if (s === 'warn' || s === 'warning') return 'warn';
  return 'info';
}

export function recordDiagnosticEvent(input: {
  module: DiagnosticModuleAlias;
  fn?: string;
  functionName?: string;
  eventType?: string;
  level?: DiagnosticSeverity | 'INFO' | 'WARN' | 'ERROR' | 'CRITICAL' | 'debug' | 'DEBUG';
  severity?: DiagnosticSeverity | 'INFO' | 'WARN' | 'ERROR' | 'CRITICAL' | 'debug' | 'DEBUG';
  beforeState?: string;
  afterState?: string;
  errorCode?: string;
  code?: string;
  detail?: string;
  message: string;
  stack?: string;
  caller?: string;
  source?: 'js' | 'native';
  timestampMs?: number;
}): DiagnosticLogEntry {
  const nowMs = input.timestampMs || Date.now();
  const resolvedModule = normalizeModuleAlias(input.module);
  const resolvedFn = input.fn || input.functionName || 'runtime';
  const resolvedEventType = input.eventType || input.code || 'EVENT';
  const level = normalizeSeverityInput(input.level || input.severity);
  const rawMsg = input.detail ? `${input.message} — ${input.detail}` : input.message || '';
  const cleanMessage = redactSensitiveText(rawMsg).slice(0, 600);
  const cleanStack = input.stack ? redactSensitiveText(input.stack).slice(0, 1200) : undefined;
  const cleanBefore = input.beforeState ? redactSensitiveText(input.beforeState).slice(0, 240) : undefined;
  const cleanAfter = input.afterState ? redactSensitiveText(input.afterState).slice(0, 240) : undefined;
  const cleanCode = (input.errorCode || input.code)
    ? redactSensitiveText(input.errorCode || input.code).slice(0, 80)
    : undefined;
  const cleanCaller = input.caller ? redactSensitiveText(input.caller).slice(0, 120) : undefined;

  const current = readStoredLogs();
  const latest = current[0];
  // Deduplicate rapid consecutive identical warnings/errors by incrementing repeatCount
  if (
    latest &&
    latest.module === resolvedModule &&
    latest.fn === resolvedFn &&
    latest.eventType === resolvedEventType &&
    latest.level === level &&
    latest.message === cleanMessage &&
    (latest.errorCode || '') === (cleanCode || '') &&
    nowMs - latest.timestampMs < 30_000
  ) {
    const updated: DiagnosticLogEntry = {
      ...latest,
      timestamp: new Date(nowMs).toISOString(),
      timestampMs: nowMs,
      repeatCount: (latest.repeatCount || 1) + 1,
      afterState: cleanAfter || latest.afterState,
    };
    const next = [updated, ...current.slice(1)];
    saveStoredLogs(next);
    emitDiagnosticChange();
    return updated;
  }

  const entry: DiagnosticLogEntry = {
    id: `diag-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date(nowMs).toISOString(),
    timestampMs: nowMs,
    module: resolvedModule,
    fn: redactSensitiveText(resolvedFn).slice(0, 80),
    eventType: redactSensitiveText(resolvedEventType).slice(0, 80),
    level,
    beforeState: cleanBefore,
    afterState: cleanAfter,
    errorCode: cleanCode,
    message: cleanMessage,
    stack: cleanStack,
    caller: cleanCaller,
    sessionId: SESSION_ID,
    repeatCount: 1,
    source: input.source || 'js',
  };

  saveStoredLogs([entry, ...current].slice(0, MAX_RING_ENTRIES));
  emitDiagnosticChange();
  return entry;
}

export function recordServiceLifecycle(
  service: ServiceLifecycleEvent['service'],
  status: ServiceLifecycleEvent['status'],
  reason?: string
): void {
  const nowMs = Date.now();
  const item: ServiceLifecycleEvent = {
    id: `svc-${nowMs}-${Math.random().toString(36).slice(2, 5)}`,
    service,
    status,
    timestampMs: nowMs,
    timestamp: new Date(nowMs).toISOString(),
    reason: reason ? redactSensitiveText(reason).slice(0, 240) : undefined,
  };
  const current = readServiceHistory();
  saveServiceHistory([item, ...current].slice(0, MAX_SERVICE_EVENTS));
  emitDiagnosticChange();
}

export function getDiagnosticLogs(): DiagnosticLogEntry[] {
  return readStoredLogs();
}

export function getServiceLifecycleHistory(): ServiceLifecycleEvent[] {
  return readServiceHistory();
}

export function clearDiagnosticsLogs(): void {
  saveStoredLogs([]);
  saveServiceHistory([]);
  emitDiagnosticChange();
}

export function getContextEventsAround(
  targetId: string,
  allLogs: DiagnosticLogEntry[],
  windowRadius = 6
): { before: DiagnosticLogEntry[]; after: DiagnosticLogEntry[] } {
  const idx = allLogs.findIndex((item) => item.id === targetId);
  if (idx < 0) return { before: [], after: [] };
  // Logs are sorted newest-first, so indices > idx happened chronologically BEFORE targetId
  const before = allLogs.slice(idx + 1, idx + 1 + windowRadius).reverse();
  const after = allLogs.slice(Math.max(0, idx - windowRadius), idx).reverse();
  return { before, after };
}

let globalHooksInstalled = false;

export function installGlobalDiagnosticHooks(): void {
  if (globalHooksInstalled || typeof window === 'undefined') return;
  globalHooksInstalled = true;

  window.addEventListener('error', (ev) => {
    recordDiagnosticEvent({
      module: 'API/Network',
      fn: 'window.onerror',
      eventType: 'UNCAUGHT_JS_ERROR',
      level: 'critical',
      message: ev.message || 'Unhandled window error',
      caller: ev.filename ? `${ev.filename}:${ev.lineno || 0}` : undefined,
      stack: ev.error instanceof Error ? ev.error.stack : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    recordDiagnosticEvent({
      module: 'API/Network',
      fn: 'unhandledrejection',
      eventType: 'UNHANDLED_PROMISE_REJECTION',
      level: 'error',
      message: reason instanceof Error ? reason.message : String(reason || 'Unhandled promise rejection'),
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  recordDiagnosticEvent({
    module: 'AiForegroundService',
    fn: 'installGlobalDiagnosticHooks',
    eventType: 'APP_SESSION_START',
    level: 'info',
    message: `Khởi tạo phiên chẩn đoán (${isNativeAndroid() ? 'Android APK' : 'Web Browser'})`,
  });
}

function mapNativeModuleName(raw: string): DiagnosticModule {
  const m = (raw || '').toLowerCase();
  if (m.includes('speech')) return 'SpeechRecognizer';
  if (m.includes('mic')) return 'Microphone';
  if (m.includes('tts')) return 'Native TTS';
  if (m.includes('focus')) return 'Audio Focus';
  if (m.includes('mediasession') || m.includes('media_session')) return 'Media Session';
  if (m.includes('media')) return 'Media Player';
  if (m.includes('notif')) return 'Notification Listener';
  if (m.includes('bubble')) return 'FloatingBubbleService';
  if (m.includes('foreground')) return 'AiForegroundService';
  if (m.includes('contact') || m.includes('print')) return 'Contacts/Print';
  return 'AiForegroundService';
}

export async function collectFullDiagnosticsSnapshot(): Promise<DiagnosticsSnapshot> {
  const bridge = getBridge() as any;
  let nativeSnap: Record<string, unknown> | undefined;

  if (isNativeAndroid() && bridge) {
    try {
      const [perms, overlay, battery, bubbleState, audioCoord, nativeDiag] = await Promise.all([
        Promise.resolve(bridge.getPermissionStatuses?.()).catch(() => null),
        Promise.resolve(bridge.isOverlayPermissionGranted?.()).catch(() => null),
        Promise.resolve(bridge.isBatteryOptimizationIgnored?.()).catch(() => null),
        Promise.resolve(bridge.getFloatingBubbleState?.()).catch(() => null),
        Promise.resolve(bridge.getAudioCoordinatorState?.()).catch(() => null),
        Promise.resolve(bridge.getNativeDiagnosticsSnapshot?.()).catch(() => null),
      ]);

      const derivedServiceStatus = {
        foregroundServiceRunning: Boolean(
          nativeDiag?.foregroundServiceRunning ?? bubbleState?.serviceRunning
        ),
        micForegroundTypeActive: Boolean(
          nativeDiag?.micForegroundTypeActive ?? bubbleState?.micFgsActive
        ),
        wakeWordEnabled: Boolean(nativeDiag?.wakeWordMasterEnabled ?? true),
        nativeTtsReady: nativeDiag?.ttsReady ?? audioCoord?.ttsReady ?? true,
        nativeTtsError: nativeDiag?.lastTtsError || audioCoord?.lastTtsError || '',
        notificationListenerConnected: Boolean(
          nativeDiag?.notificationListenerConnected ?? audioCoord?.notificationListenerConnected
        ),
        notificationListenerGranted: Boolean(
          nativeDiag?.notificationAccessEnabled ?? perms?.notificationListener
        ),
        overlayBubbleVisible: Boolean(bubbleState?.visible),
      };

      nativeSnap = {
        serviceStatus: derivedServiceStatus,
        permissions: perms || undefined,
        overlayGranted: overlay?.granted ?? nativeDiag?.overlayGranted ?? perms?.overlay,
        batteryExempt: battery?.ignored ?? nativeDiag?.batteryIgnored ?? perms?.batteryUnrestricted,
        nativeDiag: nativeDiag || undefined,
      };

      // Merge recent native events into the unified rotating ring buffer if not already ingested
      const nativeEvents = Array.isArray(nativeDiag?.events) ? nativeDiag.events : [];
      if (nativeEvents.length > 0) {
        const existing = readStoredLogs();
        const existingSignatures = new Set(
          existing.slice(0, 120).map((e) => `${e.source || 'js'}|${e.timestampMs}|${e.eventType}|${e.message}`)
        );
        const newEntries: DiagnosticLogEntry[] = [];
        for (const ev of nativeEvents) {
          if (!ev || typeof ev !== 'object') continue;
          const tsMs = Number(ev.timestamp || Date.now());
          const mod = mapNativeModuleName(String(ev.module || ''));
          const evType = String(ev.eventType || 'NATIVE_EVENT');
          const msg = redactSensitiveText(String(ev.message || ''));
          const sig = `native|${tsMs}|${evType}|${msg}`;
          if (existingSignatures.has(sig)) continue;
          existingSignatures.add(sig);
          const rawLvl = String(ev.level || 'info').toLowerCase();
          const level: DiagnosticSeverity =
            rawLvl === 'critical'
              ? 'critical'
              : rawLvl === 'error'
                ? 'error'
                : rawLvl === 'warn'
                  ? 'warn'
                  : 'info';
          newEntries.push({
            id: `nat-${tsMs}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date(tsMs).toISOString(),
            timestampMs: tsMs,
            module: mod,
            fn: redactSensitiveText(String(ev.functionName || 'native')).slice(0, 80),
            eventType: evType.slice(0, 80),
            level,
            errorCode: ev.code ? redactSensitiveText(String(ev.code)) : undefined,
            message: msg,
            sessionId: SESSION_ID,
            repeatCount: 1,
            source: 'native',
          });
        }
        if (newEntries.length > 0) {
          const merged = [...newEntries, ...existing]
            .sort((a, b) => b.timestampMs - a.timestampMs)
            .slice(0, MAX_RING_ENTRIES);
          saveStoredLogs(merged);
        }
      }
    } catch {
      // Non-fatal probe issue
    }
  }

  const logs = readStoredLogs();
  const serviceHistory = readServiceHistory();
  const audioSnap = audioTaskManager.getSnapshot();
  const mediaSnap = getMediaPlayerState();
  const aiStats = getApiKeySummaryStats();
  const aiLogs = getAiDiagnostics();
  const googleProfile = getSavedGoogleProfile();
  const cloudCfg = (() => {
    try {
      const raw = localStorage.getItem('vl_cloud_sync_config') || localStorage.getItem('vl_github_sync');
      if (!raw) return { githubRepo: '', githubToken: '' };
      const parsed = JSON.parse(raw) as { githubRepo?: string; githubToken?: string };
      return { githubRepo: parsed.githubRepo || '', githubToken: parsed.githubToken || '' };
    } catch {
      return { githubRepo: '', githubToken: '' };
    }
  })();
  const voiceProfile = getSavedVoiceProfile();
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  const safeJsonCount = (key: string): number => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.length : 1;
    } catch {
      return -1;
    }
  };

  const svcStatus = (nativeSnap?.serviceStatus as Record<string, unknown> | undefined) || {};
  const perms = (nativeSnap?.permissions as Record<string, unknown> | undefined) || {};
  const natDiag = (nativeSnap?.nativeDiag as Record<string, unknown> | undefined) || {};

  const errorStatsFor = (mod: DiagnosticModule) => {
    const matching = logs.filter((l) => l.module === mod && (l.level === 'error' || l.level === 'critical'));
    return {
      recentErrorCount: matching.reduce((s, l) => s + (l.repeatCount || 1), 0),
      lastErrorAt: matching[0]?.timestamp,
      lastMessage: matching[0]?.message,
    };
  };

  const micGranted = isNativeAndroid()
    ? Boolean(perms.microphone ?? true)
    : typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices);

  const webSpeechAvail =
    isNativeAndroid() ||
    (typeof window !== 'undefined' &&
      Boolean(
        (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition ||
          (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
      ));

  const storageOk = (() => {
    try {
      const probeKey = '__vl_diag_probe__';
      localStorage.setItem(probeKey, '1');
      localStorage.removeItem(probeKey);
      return true;
    } catch {
      return false;
    }
  })();

  const ordersCount = safeJsonCount('vl_orders');
  const customersCount = safeJsonCount('vl_customers');
  const inventoryCount = safeJsonCount('vl_inventory');
  const latestAiErr = aiLogs.find((d) => !d.ok);

  const modules: ModuleHealthSnapshot[] = [
    {
      module: 'Microphone',
      status: micGranted ? (voiceProfile.enabled ? 'ok' : 'ok') : 'error',
      summary: micGranted ? 'Quyền Micro sẵn sàng' : 'Thiếu quyền Micro',
      detail: `${audioSnap.voiceMicStage} · Wake=${Boolean(svcStatus.wakeWordEnabled ?? true)} · VoiceProfile=${voiceProfile.enabled && voiceProfile.enrolledAt ? 'Đã học' : voiceProfile.enabled ? 'Bật (chưa mẫu)' : 'Tắt'}`,
      ...errorStatsFor('Microphone'),
    },
    {
      module: 'SpeechRecognizer',
      status: audioSnap.lastSpeechError?.category === 'RECOGNITION_SERVICE_UNAVAILABLE'
        ? 'error'
        : webSpeechAvail
          ? 'ok'
          : 'warn',
      summary: audioSnap.lastSpeechError
        ? audioSnap.lastSpeechError.category
        : webSpeechAvail
          ? 'Bộ nhận diện giọng nói sẵn sàng'
          : 'Chỉ hỗ trợ trên APK / Chrome',
      detail: String(natDiag.micMode || audioSnap.voiceMicStage || 'IDLE'),
      ...errorStatsFor('SpeechRecognizer'),
    },
    {
      module: 'Native TTS',
      status:
        isNativeAndroid() && svcStatus.nativeTtsReady === false
          ? 'warn'
          : audioSnap.isNotificationSpeaking || audioSnap.isAssistantSpeaking
            ? 'ok'
            : 'ok',
      summary: isNativeAndroid()
        ? svcStatus.nativeTtsReady === false
          ? 'TTS Native đang khởi tạo / lỗi'
          : 'Native Android TTS sẵn sàng'
        : typeof speechSynthesis !== 'undefined'
          ? 'Web SpeechSynthesis sẵn sàng'
          : 'Không có TTS trình duyệt',
      detail: String(svcStatus.nativeTtsError || `Trạng thái: ${audioSnap.unifiedState}`),
      ...errorStatsFor('Native TTS'),
    },
    {
      module: 'AI Assistant',
      status: !online ? 'warn' : hasConfiguredClientSlots() || isNativeAndroid() ? 'ok' : 'warn',
      summary: hasConfiguredClientSlots()
        ? `${aiStats.activeCount}/${aiStats.enabledCount} API Key hoạt động`
        : 'Đang dùng AI Server / Chế độ Offline thông minh',
      detail: latestAiErr ? `Lỗi gần nhất: ${redactSensitiveText(latestAiErr.message)}` : 'Không có lỗi AI gần đây',
      ...errorStatsFor('AI Assistant'),
    },
    {
      module: 'Audio Focus',
      status: 'ok',
      summary: audioSnap.isDucked ? 'Đang giảm âm (Duck) cho giọng nói' : 'Audio Focus ổn định',
      detail: `SavedMediaVol=${audioSnap.savedMediaVolume}% · Eff=${audioSnap.effectiveMediaVolume}% · NotifQueue=${natDiag.notificationQueueSize ?? audioSnap.queuedNotificationCount}`,
      ...errorStatsFor('Audio Focus'),
    },
    {
      module: 'Media Player',
      status: mediaSnap.errorMessage ? 'error' : mediaSnap.isPlaying ? 'ok' : 'inactive',
      summary: mediaSnap.errorMessage
        ? mediaSnap.errorMessage
        : mediaSnap.currentTrack
          ? `${mediaSnap.isPlaying ? 'Đang phát' : 'Tạm dừng'}: ${mediaSnap.currentTrack.title}`
          : 'Chưa phát nhạc / video',
      detail: `Channel=${mediaSnap.activeChannel || 'none'} · View=${mediaSnap.musicViewMode}`,
      ...errorStatsFor('Media Player'),
    },
    {
      module: 'Media Session',
      status:
        Boolean(natDiag.mediaSessionActive) || mediaSnap.isPlaying
          ? 'ok'
          : mediaSnap.currentTrack
            ? 'warn'
            : 'inactive',
      summary:
        Boolean(natDiag.mediaSessionActive) || mediaSnap.isPlaying
          ? 'MediaSession khóa màn hình & Magic Capsule đang hoạt động'
          : 'Đang chờ bài phát để kích hoạt MediaSession',
      detail:
        typeof navigator !== 'undefined' && 'mediaSession' in navigator
          ? `playbackState=${navigator.mediaSession.playbackState}`
          : 'Web MediaSession N/A',
      ...errorStatsFor('Media Session'),
    },
    {
      module: 'Notification Listener',
      status: isNativeAndroid()
        ? svcStatus.notificationListenerConnected
          ? 'ok'
          : svcStatus.notificationListenerGranted
            ? 'warn'
            : 'error'
        : 'inactive',
      summary: isNativeAndroid()
        ? svcStatus.notificationListenerConnected
          ? 'Đang lắng nghe thông báo thực tế'
          : svcStatus.notificationListenerGranted
            ? 'Đã cấp quyền nhưng cần rebind dịch vụ'
            : 'Chưa cấp quyền Truy cập thông báo'
        : 'Chế độ giả lập/lịch sử trên trình duyệt',
      detail: `DND override · Mode=${natDiag.notifReadMode || 'selected'}`,
      ...errorStatsFor('Notification Listener'),
    },
    {
      module: 'AiForegroundService',
      status: isNativeAndroid()
        ? svcStatus.foregroundServiceRunning
          ? 'ok'
          : 'warn'
        : 'inactive',
      summary: isNativeAndroid()
        ? svcStatus.foregroundServiceRunning
          ? 'Dịch vụ nền 24/7 đang chạy'
          : 'Dịch vụ nền chưa chạy'
        : 'Chỉ chạy trên APK Android',
      detail: `MicFGS=${Boolean(svcStatus.micForegroundTypeActive)} · Pin miễn tối ưu=${Boolean(nativeSnap?.batteryExempt)}`,
      ...errorStatsFor('AiForegroundService'),
    },
    {
      module: 'FloatingBubbleService',
      status: isNativeAndroid()
        ? nativeSnap?.overlayGranted
          ? svcStatus.overlayBubbleVisible
            ? 'ok'
            : 'ok'
          : 'warn'
        : 'inactive',
      summary: isNativeAndroid()
        ? nativeSnap?.overlayGranted
          ? 'Quyền bong bóng nổi đã bật'
          : 'Chưa cấp quyền hiển thị trên ứng dụng khác'
        : 'Bong bóng nội bộ Web UI hoạt động',
      detail: `Active=${Boolean(svcStatus.overlayBubbleVisible)}`,
      ...errorStatsFor('FloatingBubbleService'),
    },
    {
      module: 'API/Network',
      status: online ? 'ok' : 'error',
      summary: online ? 'Kết nối Internet khả dụng' : 'Mất kết nối mạng (Offline)',
      detail: isNativeAndroid() ? 'APK WebView Network' : 'Browser Online API',
      ...errorStatsFor('API/Network'),
    },
    {
      module: 'Firebase Auth',
      status: googleProfile ? 'ok' : 'inactive',
      summary: googleProfile ? `Đã đăng nhập: ${googleProfile.email}` : 'Chưa đăng nhập tài khoản Google',
      detail: getGoogleAccessToken() ? 'OAuth Token sẵn sàng' : 'Chưa có token phiên',
      ...errorStatsFor('Firebase Auth'),
    },
    {
      module: 'Google Drive Sync',
      status: googleProfile && getGoogleAccessToken() ? 'ok' : 'inactive',
      summary: googleProfile ? 'Sẵn sàng sao lưu Google Drive' : 'Cần đăng nhập Google để đồng bộ Drive',
      detail: 'Kho sao lưu đơn hàng & khách hàng',
      ...errorStatsFor('Google Drive Sync'),
    },
    {
      module: 'GitHub Sync',
      status: cloudCfg.githubRepo ? 'ok' : 'inactive',
      summary: cloudCfg.githubRepo ? `Repo: ${cloudCfg.githubRepo}` : 'Chưa cấu hình GitHub Sync',
      detail: cloudCfg.githubToken ? 'Token đã cấu hình (đã che)' : 'Chưa có token',
      ...errorStatsFor('GitHub Sync'),
    },
    {
      module: 'SQLite/LocalStorage',
      status: storageOk ? 'ok' : 'error',
      summary: storageOk ? 'Bộ nhớ cục bộ đọc/ghi bình thường' : 'Lỗi truy cập LocalStorage',
      detail: 'Tự động lưu đơn hàng, kho, nhật ký & voice profile',
      ...errorStatsFor('SQLite/LocalStorage'),
    },
    {
      module: 'Orders/Customers/Inventory',
      status: ordersCount >= 0 && customersCount >= 0 && inventoryCount >= 0 ? 'ok' : 'error',
      summary: `${Math.max(0, ordersCount)} đơn · ${Math.max(0, customersCount)} khách · ${Math.max(0, inventoryCount)} máy kho`,
      detail: 'Kiểm tra toàn vẹn mảng JSON nội bộ',
      ...errorStatsFor('Orders/Customers/Inventory'),
    },
    {
      module: 'Weather/Maps',
      status: online ? 'ok' : 'warn',
      summary: online ? 'Sẵn sàng tra thời tiết & bản đồ' : 'Offline — dùng khu vực lưu sẵn',
      detail: typeof navigator !== 'undefined' && 'geolocation' in navigator ? 'Hỗ trợ GPS' : 'Không có GPS',
      ...errorStatsFor('Weather/Maps'),
    },
    {
      module: 'Contacts/Print',
      status: 'ok',
      summary: isNativeAndroid()
        ? perms.contactsAndSms
          ? 'Danh bạ & In ấn sẵn sàng'
          : 'Cần cấp quyền Danh bạ khi mở chọn số'
        : 'In PDF / JPG trình duyệt sẵn sàng',
      detail: isNativeAndroid() ? 'Hỗ trợ ContactsContract + Bluetooth/Wi-Fi/Android Print' : 'Web Print + JPG Canvas',
      ...errorStatsFor('Contacts/Print'),
    },
  ];

  return {
    sessionId: SESSION_ID,
    generatedAt: new Date().toISOString(),
    platform: isNativeAndroid() ? 'android-apk' : 'web',
    modules,
    logs,
    serviceHistory,
    nativeDeviceSummary: nativeSnap,
  };
}

export function formatErrorDetailCopyText(
  entry: DiagnosticLogEntry,
  allLogs: DiagnosticLogEntry[]
): string {
  const ctx = getContextEventsAround(entry.id, allLogs, 6);
  const lines: string[] = [
    '=== CHI TIẾT LỖI HỆ THỐNG VĨ LƯƠNG BUSINESS ===',
    `Thời gian: ${entry.timestamp}`,
    `Module: ${entry.module}`,
    `Hàm / Nguồn: ${entry.fn} (${entry.source || 'js'})`,
    `Sự kiện: ${entry.eventType}`,
    `Mức độ: ${entry.level.toUpperCase()}`,
    `Mã lỗi: ${entry.errorCode || 'N/A'}`,
    `Số lần lặp: ${entry.repeatCount || 1}`,
    `Session ID: ${entry.sessionId}`,
    `Before State: ${entry.beforeState || 'N/A'}`,
    `After State: ${entry.afterState || 'N/A'}`,
    `Thông điệp: ${entry.message}`,
  ];
  if (entry.caller) lines.push(`Caller: ${entry.caller}`);
  if (entry.stack) lines.push(`Stack Trace:\n${entry.stack}`);
  if (ctx.before.length > 0) {
    lines.push('\n--- Ngữ cảnh 5-10 sự kiện ngay trước lỗi ---');
    ctx.before.forEach((b) => {
      lines.push(`[${b.timestamp}] [${b.level}] [${b.module}:${b.fn}] ${b.eventType} — ${b.message}`);
    });
  }
  return redactSensitiveText(lines.join('\n'));
}

export function exportDiagnosticsTxt(snapshot: DiagnosticsSnapshot): string {
  const lines: string[] = [
    '============================================================',
    'TRỢ LÝ VĨ LƯƠNG BUSINESS - BÁO CÁO CHẨN ĐOÁN & NHẬT KÝ LỖI',
    `Generated At: ${snapshot.generatedAt}`,
    `Platform: ${snapshot.platform}`,
    `Session ID: ${snapshot.sessionId}`,
    '============================================================',
    '',
    '1. TRẠNG THÁI 18 MODULE HỆ THỐNG:',
    ...snapshot.modules.map(
      (m) =>
        `- [${m.status.toUpperCase()}] ${m.module}: ${m.summary} (${m.detail}) | Lỗi gần đây: ${m.recentErrorCount}`
    ),
    '',
    '2. LỊCH SỬ BẬT/TẮT DỊCH VỤ NỀN:',
    ...snapshot.serviceHistory.slice(0, 60).map(
      (s) => `- [${s.timestamp}] ${s.service} -> ${s.status}${s.reason ? ` (${s.reason})` : ''}`
    ),
    '',
    '3. NHẬT KÝ SỰ KIỆN & LỖI (ĐÃ CHE BÍ MẬT):',
    ...snapshot.logs.map((l) =>
      [
        `[${l.timestamp}] [${l.level.toUpperCase()}] [${l.module}] [${l.fn}] [${l.eventType}]`,
        l.errorCode ? `code=${l.errorCode}` : '',
        l.repeatCount > 1 ? `repeat=x${l.repeatCount}` : '',
        `msg="${l.message}"`,
        l.beforeState ? `before="${l.beforeState}"` : '',
        l.afterState ? `after="${l.afterState}"` : '',
        l.stack ? `\n  stack: ${l.stack}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    ),
  ];
  return redactSensitiveText(lines.join('\n'));
}

export function exportDiagnosticsJson(snapshot: DiagnosticsSnapshot): string {
  return redactSensitiveText(JSON.stringify(snapshot, null, 2));
}
