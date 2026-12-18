import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Clipboard } from '@capacitor/clipboard';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { normalizeVNPhone } from './format';
import {
  audioTaskManager,
  classifySpeechError,
  VoiceMicStage,
} from '../services/audioTaskManager';

export type WakeAssistantStatusCode =
  | 'OFF'
  | 'MIC_PERMISSION_LOST'
  | 'SERVICE_STOPPED'
  | 'AUDIO_RECORD_ERROR'
  | 'CANNOT_START'
  | 'SPEAKING_TTS'
  | 'PROCESSING_COMMAND'
  | 'WAITING_WAKE_WORD'
  | 'RUNNING';

export interface WakeAssistantRuntimeStatus {
  statusCode: WakeAssistantStatusCode;
  statusLabel: string;
  wakeWordMasterEnabled: boolean;
  lockScreenAssistantEnabled?: boolean;
  serviceRunning: boolean;
  micForegroundTypeActive?: boolean;
  monitoringAudioLoop?: boolean;
  hasMicrophoneFeature?: boolean;
  recordAudioGranted?: boolean;
  hardwareDspHotwordAvailable?: boolean;
  hardwareDspReason?: string;
  platformRecognitionAvailable?: boolean;
  onDeviceRecognitionAvailable?: boolean;
  activeKwsMode?: string;
  recognizedEngines?: string[];
  singleMicEngineOwner?: string;
  isDefaultAssistant?: boolean;
  overlayGranted?: boolean;
  batteryOptimizationIgnored?: boolean;
  deviceLocked?: boolean;
  notificationListenerConnected?: boolean;
  audioRecordInitialized?: boolean;
  audioRecordSilentZeros?: boolean;
  audioRecordError?: string;
  lastSampleDb?: number;
  lastAudioHealthUpdateMs?: number;
  lastStartFailureReason?: string;
  deviceModel?: string;
  sdkInt?: number;
  ok?: boolean;
  active?: boolean;
}

export interface InstalledAppInfo {
  packageName: string;
  name: string;
  isSystem: boolean;
  installed: boolean;
  selected: boolean;
  category: 'social' | 'bank' | 'system' | 'business';
  iconBase64?: string;
}

export interface NativeNotificationEvent {
  uniqueKey?: string;
  notifId?: number;
  postTime?: number;
  packageName: string;
  appName: string;
  sender: string;
  message: string;
  logLine?: string;
  spokenByNative?: boolean;
}

export interface PermissionStatusesResult {
  notifications: boolean;
  notificationListener: boolean;
  postNotifications: boolean;
  microphone: boolean;
  background247: boolean;
  batteryUnrestricted: boolean;
  lockScreen: boolean;
  overlay: boolean;
  gps: boolean;
  gpsPermanentlyDenied?: boolean;
  installedApps: boolean;
  contactsAndSms: boolean;
}

export interface DefaultAssistantStatus {
  isDefault: boolean;
  roleAvailable: boolean;
  roleHeld: boolean;
  assistantSetting: string;
  voiceInteractionSetting: string;
  manufacturer: string;
  brand: string;
  model: string;
  androidVersion: string;
  sdkInt: number;
  isHonorOrHuawei: boolean;
  micGranted: boolean;
  batteryIgnored: boolean;
  overlayGranted: boolean;
  notificationListenerEnabled: boolean;
}

export interface ViLuongBridgePlugin {
  requestNotificationAccess: () => Promise<{ granted: boolean; opened?: boolean }>;
  isNotificationAccessEnabled: () => Promise<{ enabled: boolean }>;
  requestPostNotificationsPermission: () => Promise<{ granted: boolean }>;
  requestLocationPermission: () => Promise<{ granted: boolean; permanentlyDenied?: boolean }>;
  openAppSettings: () => Promise<{ opened: boolean }>;
  requestContactsAndSmsPermissions: () => Promise<{ granted: boolean }>;
  getPermissionStatuses: () => Promise<PermissionStatusesResult>;
  requestOverlayPermission: () => Promise<{ granted: boolean; opened?: boolean; usedFallback?: boolean }>;
  isOverlayPermissionGranted: () => Promise<{ granted: boolean }>;
  isBatteryOptimizationIgnored: () => Promise<{ ignored: boolean }>;
  isMicrophoneGranted: () => Promise<{ granted: boolean }>;
  requestMicrophonePermission: () => Promise<{ granted: boolean }>;
  setMonitoredPackages: (options: { packages: string[] }) => Promise<{ ok: boolean; count: number }>;
  getInstalledApps: () => Promise<{ apps: InstalledAppInfo[] }>;
  requestIgnoreBatteryOptimization: () => Promise<{
    requested: boolean;
    opened?: boolean;
    ignored?: boolean;
    usedFallback?: boolean;
  }>;
  openBatteryOptimizationSettings: () => Promise<{
    opened: boolean;
    target?: string;
    ignored?: boolean;
  }>;
  isDeviceLocked: () => Promise<{ locked: boolean }>;
  requestBiometricUnlockForOrders: () => Promise<{ unlocked: boolean }>;
  setLockScreenAssistantConfig: (options: {
    enabled: boolean;
    wakeMicEnabled?: boolean;
    tingSoundEnabled?: boolean;
    pocketSensorEnabled?: boolean;
    sensitivityBoost?: number;
    minNoiseDb?: number;
    silenceTimeoutMs?: number;
    customWakeWord?: string;
  }) => Promise<{
    ok: boolean;
    silenceTimeoutMs?: number;
    customWakeWord?: string;
    wakeMicEnabled?: boolean;
    tingSoundEnabled?: boolean;
    pocketSensorEnabled?: boolean;
  }>;
  showLockScreenOverlay: (options: { visible: boolean }) => Promise<{ shown: boolean }>;
  showFloatingBubble: (options: {
    visible?: boolean;
    label?: string;
    trigger?: string;
    remainder?: string;
  }) => Promise<{
    shown: boolean;
    sessionId?: number;
    overlayGranted?: boolean;
    permissionRequired?: boolean;
  }>;
  acknowledgeNativeVoiceCommand: (options: { sessionId: number }) => Promise<{ ok: boolean }>;
  updateFloatingBubbleState: (options: {
    sessionId?: number;
    state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
    text?: string;
  }) => Promise<{ ok: boolean }>;
  dismissFloatingBubble: (options?: { sessionId?: number }) => Promise<{ dismissed: boolean }>;
  getFloatingBubbleState: () => Promise<{
    visible: boolean;
    active: boolean;
    sessionId: number;
    state: string;
    text: string;
    overlayGranted: boolean;
    serviceRunning: boolean;
    micFgsActive: boolean;
  }>;
  openAppByPackage: (options: { packageName: string }) => Promise<{ opened: boolean }>;
  openZaloChat: (options: { phone: string }) => Promise<{ opened: boolean }>;
  findAndCallContact: (options: {
    query: string;
    fallbackPhone?: string;
  }) => Promise<{ called: boolean; name?: string; phone?: string }>;
  sendSms: (options: { phone: string; message: string }) => Promise<{ sent: boolean }>;
  startWakeWordService: () => Promise<{ active: boolean }>;
  stopWakeWordService: () => Promise<{ active: boolean }>;
  getBluetoothStatus: () => Promise<{
    supported: boolean;
    enabled: boolean;
    permissionGranted: boolean;
    requiresConnectPermission?: boolean;
    error?: string;
  }>;
  requestEnableBluetooth: () => Promise<{
    supported: boolean;
    enabled: boolean;
    requested: boolean;
    cancelled?: boolean;
    permissionRequired?: boolean;
    error?: string;
  }>;
  getFirebaseAuthDiagnostics: () => Promise<{
    applicationId: string;
    pluginClassPresent: boolean;
    pluginRegisteredInBridge?: boolean;
    googleServicesConfigured: boolean;
    defaultWebClientIdPresent: boolean;
    firebaseAppInitialized: boolean;
    androidProjectId?: string;
  }>;
  scanBluetoothPrinters: () => Promise<{ devices: Array<{ name: string; address: string }> }>;
  printEscPos: (options: { address: string; text: string }) => Promise<{ printed: boolean }>;
  isGpsEnabled: () => Promise<{ enabled: boolean }>;
  openLocationSettings: () => Promise<{ opened: boolean }>;
  getCurrentGpsLocation: () => Promise<{
    ok: boolean;
    lat?: number;
    lon?: number;
    accuracy?: number;
    permissionDenied?: boolean;
    message?: string;
  }>;
  openGoogleMapsDirections: (options: {
    originLat?: number;
    originLon?: number;
    originQuery?: string;
    destLat?: number;
    destLon?: number;
    destQuery?: string;
    travelMode?: 'driving' | 'bike' | 'foot' | 'bicycling' | 'walking';
    url?: string;
  }) => Promise<{ opened: boolean; url?: string }>;
  openExternalUrl: (options: { url: string }) => Promise<{ opened: boolean }>;
  startNativeSpeechRecognition: () => Promise<{
    started: boolean;
    unavailable?: boolean;
    permissionDenied?: boolean;
    sessionId?: number;
    errorMessage?: string;
  }>;
  stopNativeSpeechRecognition: () => Promise<{ stopped: boolean }>;
  saveSecureApiKeys: (options: { payload: string }) => Promise<{ saved: boolean; encrypted: boolean }>;
  loadSecureApiKeys: () => Promise<{ payload: string; encrypted: boolean }>;
  clearSecureApiKeys: () => Promise<{ cleared: boolean }>;
  requestAddQuickSettingsTile: () => Promise<{ requested: boolean; message?: string }>;
  replayLastNotificationTenTimes: (options?: {
    fallbackText?: string;
  }) => Promise<{ started: boolean }>;
  syncNotificationTtsConfig: (options: {
    enabled: boolean;
    volume: number;
    persona: string;
    speechRate?: number;
    shareSpeechRateWithNotifications?: boolean;
    readDuringDnd?: boolean;
    readMode?: string;
  }) => Promise<{ ok: boolean; volume?: number; dndActive?: boolean }>;
  getNotificationTtsConfig: () => Promise<{
    hasSavedConfig: boolean;
    volume: number;
    enabled: boolean;
    persona: string;
    speechRate: number;
    shareSpeechRateWithNotifications: boolean;
    readDuringDnd: boolean;
    readMode?: string;
  }>;
  getRecentNativeNotifications: () => Promise<{
    items: Array<{
      uniqueKey: string;
      notifId: number;
      postTime: number;
      packageName: string;
      appName: string;
      sender: string;
      message: string;
      logLine: string;
      timestamp: number;
    }>;
  }>;
  speakNativeTts: (options: {
    text: string;
    interrupt?: boolean;
    volume?: number;
    persona?: string;
    speechRate?: number;
    token?: string;
  }) => Promise<{ spoken: boolean }>;
  stopNativeSpeech: () => Promise<{ stopped: boolean }>;
  stopNotificationSpeechOnly: () => Promise<{ stopped: boolean }>;
  stopAssistantSpeechOnly: () => Promise<{ stopped: boolean }>;
  setNotificationPlaybackPaused: (options: { paused: boolean }) => Promise<{ paused: boolean }>;
  setJsTtsSpeaking: (options: { speaking: boolean }) => Promise<{ ok: boolean }>;
  getAudioCoordinatorState: () => Promise<{
    audioState?: string;
    micMode: string;
    commandMicBusy: boolean;
    nativeTtsSpeaking: boolean;
    jsTtsSpeaking: boolean;
    ttsReady?: boolean;
    lastTtsError?: string;
    notificationQueueSize: number;
    assistantQueueSize: number;
    notificationListenerConnected: boolean;
  }>;
  resolveYouTubeTrack: (options: { query: string; limit?: number }) => Promise<{
    ok: boolean;
    items: Array<{
      videoId: string;
      title: string;
      artist: string;
      thumbnailUrl?: string;
      externalUrl?: string;
    }>;
    error?: string;
  }>;
  openYouTubeMedia: (options: {
    videoId?: string;
    query?: string;
    url?: string;
  }) => Promise<{ opened: boolean; method?: string }>;
  isDefaultAssistant: () => Promise<DefaultAssistantStatus>;
  requestDefaultAssistantRole: () => Promise<{
    isDefault: boolean;
    opened: boolean;
    alreadyDefault?: boolean;
    cancelled?: boolean;
    usedSettingsScreen?: boolean;
  }>;
  openDefaultAssistantSettings: () => Promise<{ opened: boolean; isDefault: boolean }>;
  openHonorBackgroundSettings: () => Promise<{ opened: boolean; target?: string }>;
  openEmbeddedBrowser?: (options: {
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<{ opened: boolean }>;
  setEmbeddedBrowserBounds?: (options: {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
  }) => Promise<{ ok: boolean }>;
  goBackEmbeddedBrowser?: () => Promise<{ navigated: boolean }>;
  goForwardEmbeddedBrowser?: () => Promise<{ ok: boolean }>;
  reloadEmbeddedBrowser?: () => Promise<{ ok: boolean }>;
  closeEmbeddedBrowser?: () => Promise<{ closed: boolean }>;
  pauseEmbeddedBrowserMedia?: () => Promise<{ paused: boolean }>;
  openOfficialAppOrWeb?: (options: {
    packageName?: string;
    url: string;
  }) => Promise<{ opened: boolean }>;
  setSystemBarAppearance?: (options: {
    statusBarColor: string;
    navigationBarColor: string;
    darkIcons: boolean;
  }) => Promise<{ ok: boolean }>;
  updateMediaPlaybackMetadata?: (options: {
    title: string;
    artist: string;
    thumbnailUrl?: string;
    durationSec?: number;
    sourceLabel?: string;
    channelKind?: 'music' | 'video';
    canPrev?: boolean;
    canNext?: boolean;
  }) => Promise<{ ok: boolean }>;
  updateMediaPlaybackState?: (options: {
    isPlaying: boolean;
    currentTimeSec: number;
    durationSec?: number;
    active: boolean;
  }) => Promise<{ ok: boolean }>;
  clearMediaPlaybackSession?: () => Promise<{ ok: boolean }>;
  showNativeNotification?: (options: {
    title: string;
    body: string;
    category?: 'weather' | 'alert' | 'urgent' | 'orders' | 'transfer' | 'payment' | 'general';
    targetTab?: string;
    key?: string;
  }) => Promise<{ posted: boolean }>;
  nativeFetchLottery?: (options: {
    region?: 'mb' | 'mt' | 'mn';
  }) => Promise<{
    ok: boolean;
    region?: 'mb' | 'mt' | 'mn';
    regionLabel?: string;
    title?: string;
    summaryText?: string;
    sourceUrl?: string;
    items?: Array<{ title: string; description: string; link: string; pubDate?: string }>;
    error?: string;
  }>;
  nativeWebSearch?: (options: {
    query: string;
    limit?: number;
  }) => Promise<{
    ok: boolean;
    summary?: string;
    results: Array<{
      title: string;
      url: string;
      domain: string;
      snippet?: string;
      sourcePlatform: 'web' | 'shopee' | 'lazada' | 'tiktok' | 'sendo' | 'youtube' | 'other';
    }>;
    error?: string;
  }>;
  printWifiEscPos?: (options: {
    host: string;
    port?: number;
    text: string;
  }) => Promise<{ printed: boolean; error?: string }>;
  printDocumentWithAndroid?: (options: {
    title: string;
    mimeType: string;
    base64Data?: string;
    htmlContent?: string;
  }) => Promise<{ started: boolean; error?: string }>;
  getSafeAreaInsets?: () => Promise<{
    statusBarPx: number;
    cutoutTopPx: number;
    topInsetCssPx: number;
    density: number;
  }>;
  getNativeDiagnosticsSnapshot?: () => Promise<{
    ok: boolean;
    foregroundServiceRunning?: boolean;
    micForegroundTypeActive?: boolean;
    wakeWordMasterEnabled?: boolean;
    tingSoundEnabled?: boolean;
    notificationListenerConnected?: boolean;
    notificationAccessEnabled?: boolean;
    ttsReady?: boolean;
    lastTtsError?: string;
    audioState?: string;
    micMode?: string;
    mediaSessionActive?: boolean;
    readContactsGranted?: boolean;
    microphoneGranted?: boolean;
    overlayGranted?: boolean;
    batteryIgnored?: boolean;
    deviceManufacturer?: string;
    deviceModel?: string;
    androidVersion?: string;
    sdkInt?: number;
    events?: Array<{
      id: string;
      timestamp: number;
      timestampIso: string;
      level: 'INFO' | 'WARN' | 'ERROR' | 'CRITICAL';
      module: string;
      functionName: string;
      eventType: string;
      message: string;
      code?: string;
    }>;
    error?: string;
  }>;
  clearNativeDiagnostics?: () => Promise<{ cleared: boolean }>;
  pickDeviceContact?: () => Promise<{
    picked: boolean;
    name?: string;
    phone?: string;
    errorCode?: 'PERMISSION_DENIED' | 'CANCELLED' | 'NO_PHONE_NUMBER' | 'OS_ERROR';
    message?: string;
  }>;
  getDeviceContacts?: () => Promise<{
    ok: boolean;
    contacts: Array<{ name: string; phone: string }>;
    errorCode?: 'PERMISSION_DENIED' | 'EMPTY_CONTACTS' | 'OS_ERROR';
    message?: string;
  }>;
  getWakeAssistantStatus?: () => Promise<WakeAssistantRuntimeStatus>;
  getVoiceDiagnosticProbe?: () => Promise<WakeAssistantRuntimeStatus>;
  setWakeAssistantEnabled?: (options: {
    enabled: boolean;
    source?: string;
  }) => Promise<WakeAssistantRuntimeStatus>;
  playNativeTing?: (options?: { respectSetting?: boolean }) => Promise<{ played: boolean }>;
  addListener: (
    eventName:
      | 'nativeNotification'
      | 'nativeVoiceCommand'
      | 'floatingBubbleState'
      | 'nativeTtsState'
      | 'permissionsMayHaveChanged'
      | 'embeddedBrowserEvent'
      | 'lockScreenWake'
      | 'wakeAssistantState'
      | 'deviceLockState'
      | 'ambientNoiseDb'
      | 'nativeSpeechResult'
      | 'nativeSpeechError'
      | 'nativeSpeechEnd'
      | 'nativeSpeechState'
      | 'nativeMediaAction'
      | 'nativeKeyboardChange'
      | 'nativeOpenTab',
    listenerFunc: (data: any) => void
  ) => Promise<PluginListenerHandle>;
}

const ViLuongBridge = Capacitor.isNativePlatform()
  ? registerPlugin<ViLuongBridgePlugin>('ViLuongBridge')
  : null;

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getBridge(): ViLuongBridgePlugin | null {
  return ViLuongBridge;
}

export interface BrowserSpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
  onerror: (ev?: { error?: string; message?: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

export type SpeechRecConstructor = new () => BrowserSpeechRecLike;

export function getBrowserSpeechRecCtor(): SpeechRecConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecConstructor;
    webkitSpeechRecognition?: SpeechRecConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function mapAndroidSpeechErrorCode(code: number): string {
  switch (code) {
    case 9: // ERROR_INSUFFICIENT_PERMISSIONS
      return 'not-allowed';
    case 6: // ERROR_SPEECH_TIMEOUT
    case 7: // ERROR_NO_MATCH
      return 'no-speech';
    case 3: // ERROR_AUDIO
      return 'audio-capture';
    case 5: // ERROR_CLIENT
    case 8: // ERROR_RECOGNIZER_BUSY
      return 'aborted';
    case 12: // ERROR_LANGUAGE_NOT_SUPPORTED
    case 13: // ERROR_LANGUAGE_UNAVAILABLE
      return 'language-not-supported';
    case 1: // ERROR_NETWORK_TIMEOUT
    case 2: // ERROR_NETWORK
    case 4: // ERROR_SERVER
    case 10: // ERROR_TOO_MANY_REQUESTS
    case 11: // ERROR_SERVER_DISCONNECTED
    default:
      return 'network';
  }
}

export function createUnifiedSpeechRecCtor(): SpeechRecConstructor | null {
  if (isNativeAndroid() && ViLuongBridge?.startNativeSpeechRecognition) {
    return class NativeSpeechRecognizerWrapper implements BrowserSpeechRecLike {
      lang = 'vi-VN';
      continuous = false;
      interimResults = true;
      onresult: BrowserSpeechRecLike['onresult'] = () => {};
      onerror: BrowserSpeechRecLike['onerror'] = () => {};
      onend: BrowserSpeechRecLike['onend'] = () => {};

      private handles: PluginListenerHandle[] = [];
      private stopped = false;
      private startInFlight = false;
      private activeSessionId: number | null = null;

      async start() {
        this.stopped = false;
        this.startInFlight = true;
        this.activeSessionId = null;
        this.cleanupHandles();
        audioTaskManager.setVoiceMicStage('MIC_STARTED');
        if (!ViLuongBridge) {
          this.startInFlight = false;
          const classified = classifySpeechError({ webError: 'service-not-allowed' });
          audioTaskManager.recordSpeechError(classified);
          this.onerror({ error: classified.webError, message: classified.message });
          this.onend();
          return;
        }
        try {
          const h1 = await ViLuongBridge.addListener(
            'nativeSpeechResult',
            (data: { sessionId?: number; text?: string; isFinal?: boolean }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              const transcript = data?.text || '';
              if (!transcript) return;
              audioTaskManager.setVoiceMicStage('SPEECH_RECOGNIZED');
              this.onresult({
                resultIndex: 0,
                results: {
                  length: 1,
                  0: {
                    isFinal: Boolean(data?.isFinal),
                    0: { transcript },
                  },
                },
              });
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          const h2 = await ViLuongBridge.addListener(
            'nativeSpeechError',
            (data: { sessionId?: number; code?: number; message?: string; unavailable?: boolean }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              this.cleanupHandles();
              const code = Number(data?.code ?? 0);
              const classified = classifySpeechError({
                androidCode: code,
                unavailable: Boolean(data?.unavailable),
                message: data?.message,
              });
              audioTaskManager.recordSpeechError(classified);
              this.onerror({
                error: classified.webError,
                message: data?.message || classified.message,
              });
              this.onend();
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            void h2.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          const h3 = await ViLuongBridge.addListener('nativeSpeechEnd', () => {
            if (this.stopped) return;
            this.cleanupHandles();
            if (audioTaskManager.getVoiceMicStage() !== 'ERROR') {
              audioTaskManager.setVoiceMicStage('IDLE');
            }
            this.onend();
          });
          const h4 = await ViLuongBridge.addListener(
            'nativeSpeechState',
            (data: {
              stage?: string;
              sessionId?: number;
              code?: number;
              text?: string;
              message?: string;
              unavailable?: boolean;
            }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              const st = String(data?.stage || '').toLowerCase();
              const stageMap: Record<string, VoiceMicStage> = {
                mic_started: 'MIC_STARTED',
                started: 'MIC_LISTENING',
                audio_received: 'MIC_AUDIO_RECEIVED',
                partial: 'SPEECH_RECOGNIZED',
                final: 'SPEECH_RECOGNIZED',
                stopped: 'IDLE',
              };
              if (st === 'error') {
                const classified = classifySpeechError({
                  androidCode: Number(data?.code ?? 0) || undefined,
                  unavailable: Boolean(data?.unavailable),
                  message: data?.message,
                });
                audioTaskManager.recordSpeechError(classified);
                return;
              }
              if (stageMap[st]) {
                audioTaskManager.setVoiceMicStage(stageMap[st]);
              }
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            void h2.remove().catch(() => {});
            void h3.remove().catch(() => {});
            void h4.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          this.handles = [h1, h2, h3, h4];

          const res = await ViLuongBridge.startNativeSpeechRecognition();
          this.startInFlight = false;
          if (res?.sessionId != null) {
            this.activeSessionId = res.sessionId;
          }
          if (this.stopped) {
            this.cleanupHandles();
            audioTaskManager.setVoiceMicStage('IDLE');
            if (res?.started) {
              void ViLuongBridge.stopNativeSpeechRecognition?.().catch(() => {});
            }
            return;
          }
          if (!res?.started) {
            this.cleanupHandles();
            const classified = classifySpeechError({
              unavailable: Boolean(res?.unavailable),
              webError: res?.permissionDenied
                ? 'not-allowed'
                : res?.unavailable
                  ? 'unavailable'
                  : 'service-not-allowed',
              message: res?.errorMessage,
            });
            audioTaskManager.recordSpeechError(classified);
            this.onerror({
              error: classified.webError,
              message: res?.errorMessage || classified.message,
            });
            this.onend();
          }
        } catch {
          this.startInFlight = false;
          this.cleanupHandles();
          if (!this.stopped) {
            const classified = classifySpeechError({ webError: 'service-not-allowed' });
            audioTaskManager.recordSpeechError(classified);
            this.onerror({ error: classified.webError, message: classified.message });
            this.onend();
          }
        }
      }

      stop() {
        this.stopped = true;
        this.activeSessionId = null;
        this.cleanupHandles();
        audioTaskManager.setVoiceMicStage('IDLE');
        if (this.startInFlight || ViLuongBridge?.stopNativeSpeechRecognition) {
          ViLuongBridge?.stopNativeSpeechRecognition?.().catch(() => {});
        }
      }

      private cleanupHandles() {
        this.handles.forEach((h) => {
          void h.remove().catch(() => {});
        });
        this.handles = [];
      }
    };
  }

  return getBrowserSpeechRecCtor();
}

export function sanitizePhoneForDial(rawPhone: string): string {
  const normalized = normalizeVNPhone(rawPhone || '').replace(/[^\d+]/g, '');
  const cleaned = normalized.startsWith('+')
    ? `+${normalized.slice(1).replace(/\+/g, '')}`
    : normalized.replace(/\+/g, '');
  const digitCount = cleaned.replace(/\D/g, '').length;
  return digitCount >= 8 ? cleaned : '';
}

export async function nativeCallPhone(phone: string, contactName = ''): Promise<boolean> {
  const dialTarget = sanitizePhoneForDial(phone);
  const cleanName = (contactName || '').trim();
  const lookupOnlyByName = !dialTarget && !(phone || '').trim() && Boolean(cleanName);
  if (!dialTarget && !lookupOnlyByName) return false;

  if (isNativeAndroid() && ViLuongBridge?.findAndCallContact) {
    try {
      const res = await ViLuongBridge.findAndCallContact({
        query: lookupOnlyByName ? cleanName : '',
        fallbackPhone: dialTarget,
      });
      if (res?.called) return true;
    } catch {
      // Fallback below
    }
  }
  if (!dialTarget) return false;
  const a = document.createElement('a');
  a.href = `tel:${dialTarget}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

export async function nativeOpenZalo(phone: string): Promise<boolean> {
  const clean = normalizeVNPhone(phone).replace(/[^\d]/g, '');
  if (!clean) return false;
  if (isNativeAndroid() && ViLuongBridge?.openZaloChat) {
    try {
      const res = await ViLuongBridge.openZaloChat({ phone: clean });
      if (res?.opened) return true;
    } catch {
      // Fallback below
    }
  }
  const url = `https://zalo.me/${clean}`;
  await nativeOpenExternalUrl(url);
  return true;
}

export async function nativeOpenApp(
  appName: string
): Promise<{ opened: boolean; note: string }> {
  const clean = (appName || '').trim();
  const lower = clean.toLowerCase();
  const pkgMap: Array<{ keywords: string[]; pkg: string; label: string; web: string }> = [
    { keywords: ['zalo'], pkg: 'com.zing.zalo', label: 'Zalo', web: 'https://chat.zalo.me' },
    { keywords: ['messenger'], pkg: 'com.facebook.orca', label: 'Messenger', web: 'https://www.messenger.com' },
    { keywords: ['facebook', 'fb'], pkg: 'com.facebook.katana', label: 'Facebook', web: 'https://www.facebook.com' },
    { keywords: ['youtube'], pkg: 'com.google.android.youtube', label: 'YouTube', web: 'https://www.youtube.com' },
    { keywords: ['tiktok'], pkg: 'com.ss.android.ugc.trill', label: 'TikTok', web: 'https://www.tiktok.com' },
    { keywords: ['google maps', 'maps', 'bản đồ', 'ban do'], pkg: 'com.google.android.apps.maps', label: 'Google Maps', web: 'https://maps.google.com' },
    { keywords: ['vietcombank', 'vcb'], pkg: 'com.VCB', label: 'VCB Digibank', web: 'https://vcbdigibank.vietcombank.com.vn' },
    { keywords: ['mbbank', 'mb bank'], pkg: 'com.mbmobile', label: 'MB Bank', web: 'https://mbbank.com.vn' },
    { keywords: ['techcombank', 'tcb'], pkg: 'vn.com.techcombank.bb.app', label: 'Techcombank', web: 'https://techcombank.com' },
    { keywords: ['momo'], pkg: 'com.mservice.momotransfer', label: 'MoMo', web: 'https://momo.vn' },
  ];

  const matched = pkgMap.find((m) => m.keywords.some((k) => lower.includes(k)));
  if (isNativeAndroid() && ViLuongBridge?.openAppByPackage && matched) {
    try {
      const res = await ViLuongBridge.openAppByPackage({ packageName: matched.pkg });
      if (res?.opened) {
        return { opened: true, note: `Đã mở ứng dụng ${matched.label}` };
      }
    } catch {
      // Fallback below
    }
  }

  if (matched) {
    await nativeOpenExternalUrl(matched.web);
    return { opened: true, note: `Đang mở ${matched.label}` };
  }
  return { opened: false, note: `Chưa tìm thấy ứng dụng "${clean}" trên thiết bị.` };
}

export async function nativeGetCurrentGpsLocation(): Promise<{
  ok: boolean;
  lat?: number;
  lon?: number;
  accuracy?: number;
  permissionDenied?: boolean;
  message?: string;
} | null> {
  if (!ViLuongBridge?.getCurrentGpsLocation) return null;
  try {
    return await ViLuongBridge.getCurrentGpsLocation();
  } catch {
    return null;
  }
}

export async function nativeGetCurrentGps(): Promise<{
  ok: boolean;
  lat?: number;
  lon?: number;
  accuracy?: number;
  permissionDenied?: boolean;
  gpsDisabled?: boolean;
  message?: string;
}> {
  if (isNativeAndroid()) {
    const enabled = await nativeIsGpsEnabled();
    if (enabled === false) {
      return {
        ok: false,
        gpsDisabled: true,
        message: 'GPS / Vị trí trên điện thoại đang tắt. Anh vui lòng bật Vị trí để định vị.',
      };
    }

    try {
      const perms = await Geolocation.checkPermissions();
      if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
        const req = await Geolocation.requestPermissions();
        if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
          return {
            ok: false,
            permissionDenied: true,
            message: 'Chưa cấp quyền Vị trí (GPS) cho ứng dụng.',
          };
        }
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 15000,
      });
      if (pos?.coords) {
        return {
          ok: true,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
      }
    } catch {
      // Fallback to native Android LocationManager plugin
    }

    const nativeLoc = await nativeGetCurrentGpsLocation();
    if (nativeLoc) return nativeLoc;
  }

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            ok: true,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          });
        },
        (err) => {
          resolve({
            ok: false,
            permissionDenied: err.code === 1,
            message:
              err.code === 1
                ? 'Trình duyệt hoặc máy chưa cấp quyền Vị trí (GPS).'
                : 'Không bắt được tín hiệu GPS lúc này.',
          });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });
  }

  return { ok: false, message: 'Thiết bị không hỗ trợ định vị GPS.' };
}

export async function nativeIsGpsEnabled(): Promise<boolean | null> {
  if (!ViLuongBridge?.isGpsEnabled) return null;
  try {
    const res = await ViLuongBridge.isGpsEnabled();
    return Boolean(res?.enabled);
  } catch {
    return null;
  }
}

export async function nativeOpenLocationSettings(): Promise<boolean> {
  if (!ViLuongBridge?.openLocationSettings) return false;
  try {
    const res = await ViLuongBridge.openLocationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function nativeOpenAppSettings(): Promise<boolean> {
  if (!ViLuongBridge?.openAppSettings) return false;
  try {
    const res = await ViLuongBridge.openAppSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export interface OpenGoogleMapsOptions {
  origin?: string;
  originLat?: number;
  originLon?: number;
  destination?: string;
  destLat?: number;
  destLon?: number;
  destQuery?: string;
  travelMode?: 'driving' | 'bike' | 'foot' | 'bicycling' | 'walking';
}

export function buildGoogleMapsDirectionsUrl(options: OpenGoogleMapsOptions): string {
  const rawDestText = (options.destination || options.destQuery || '').trim();
  const dest =
    options.destLat != null && options.destLon != null
      ? `${options.destLat},${options.destLon}`
      : encodeURIComponent(rawDestText);
  const rawOriginText = (options.origin || '').trim();
  const origin =
    options.originLat != null && options.originLon != null
      ? `&origin=${options.originLat},${options.originLon}`
      : rawOriginText
        ? `&origin=${encodeURIComponent(rawOriginText)}`
        : '';
  const mode =
    options.travelMode === 'bike' || options.travelMode === 'bicycling'
      ? 'bicycling'
      : options.travelMode === 'foot' || options.travelMode === 'walking'
        ? 'walking'
        : 'driving';
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${dest}&travelmode=${mode}`;
}

export interface OpenGoogleMapsResult {
  opened: boolean;
  copied: boolean;
  url: string;
  method?: 'app' | 'browser' | 'location' | 'clipboard';
  message: string;
}

export async function openGoogleMaps(
  options: OpenGoogleMapsOptions
): Promise<OpenGoogleMapsResult> {
  const url = buildGoogleMapsDirectionsUrl(options);
  const destMissing =
    options.destLat == null &&
    options.destLon == null &&
    !(options.destination || options.destQuery || '').trim();

  if (destMissing) {
    return {
      opened: false,
      copied: false,
      url,
      message: 'Chưa có địa chỉ khách hàng để chỉ đường.',
    };
  }

  // 1. Try @capacitor/app openUrl if available at runtime, plus native Google Maps Android Intent
  try {
    const capAppAny = CapacitorApp as unknown as {
      openUrl?: (opts: { url: string }) => Promise<{ completed?: boolean } | void>;
    };
    if (typeof capAppAny?.openUrl === 'function') {
      await capAppAny.openUrl({ url });
      return {
        opened: true,
        copied: false,
        url,
        method: 'app',
        message: 'Đang mở chỉ đường trong Google Maps...',
      };
    }
  } catch {
    // Continue to native Intent / Browser
  }

  if (isNativeAndroid() && ViLuongBridge?.openGoogleMapsDirections) {
    try {
      const res = await ViLuongBridge.openGoogleMapsDirections({
        originLat: options.originLat,
        originLon: options.originLon,
        originQuery: options.origin,
        destLat: options.destLat,
        destLon: options.destLon,
        destQuery: options.destination || options.destQuery,
        travelMode: options.travelMode || 'driving',
        url,
      });
      if (res?.opened) {
        return {
          opened: true,
          copied: false,
          url,
          method: 'app',
          message: 'Đang mở chỉ đường trong Google Maps...',
        };
      }
    } catch {
      // Continue to Browser.open
    }
  }

  // 2. Try @capacitor/browser
  try {
    await Browser.open({ url });
    return {
      opened: true,
      copied: false,
      url,
      method: 'browser',
      message: 'Đang mở chỉ đường Google Maps trong trình duyệt...',
    };
  } catch {
    // Continue to location.href
  }

  // 3. Fallback location.href (no window.open)
  try {
    if (typeof window !== 'undefined' && window.location) {
      window.location.href = url;
      return {
        opened: true,
        copied: false,
        url,
        method: 'location',
        message: 'Đang chuyển tới Google Maps...',
      };
    }
  } catch {
    // Continue to Clipboard fallback
  }

  // 4. All open attempts failed -> copy URL to clipboard + notify
  let copied = false;
  try {
    await Clipboard.write({ string: url });
    copied = true;
  } catch {
    try {
      await navigator.clipboard?.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }

  return {
    opened: false,
    copied,
    url,
    method: 'clipboard',
    message: copied
      ? 'Không mở được Google Maps trực tiếp — đã sao chép link chỉ đường vào bộ nhớ tạm để anh dán mở.'
      : 'Không thể mở Google Maps lúc này. Anh kiểm tra trình duyệt hoặc cài đặt ứng dụng Google Maps.',
  };
}

export async function nativeOpenGoogleMapsDirections(options: {
  originLat?: number;
  originLon?: number;
  originQuery?: string;
  destLat?: number;
  destLon?: number;
  destQuery?: string;
  travelMode?: 'driving' | 'bike' | 'foot';
}): Promise<boolean> {
  const res = await openGoogleMaps(options);
  return res.opened;
}

export async function nativeOpenExternalUrl(url: string): Promise<boolean> {
  const safe = (url || '').trim();
  if (!safe.startsWith('https://') && !safe.startsWith('http://')) return false;
  if (isNativeAndroid() && ViLuongBridge?.openExternalUrl) {
    try {
      const res = await ViLuongBridge.openExternalUrl({ url: safe });
      if (res?.opened) return true;
    } catch {
      // Fallback below
    }
  }
  try {
    await Browser.open({ url: safe });
    return true;
  } catch {
    if (typeof window !== 'undefined') {
      window.location.href = safe;
      return true;
    }
    return false;
  }
}

export async function nativeSetMonitoredPackages(packages: string[]): Promise<void> {
  if (!ViLuongBridge?.setMonitoredPackages) return;
  try {
    await ViLuongBridge.setMonitoredPackages({ packages });
  } catch {
    // Ignore on preview/older native shells
  }
}

export async function nativeReplayLastNotificationTenTimes(
  fallbackText?: string
): Promise<boolean> {
  if (!ViLuongBridge?.replayLastNotificationTenTimes) return false;
  try {
    const res = await ViLuongBridge.replayLastNotificationTenTimes({ fallbackText });
    return Boolean(res?.started);
  } catch {
    return false;
  }
}

export async function nativeSyncNotificationTtsConfig(options: {
  enabled: boolean;
  volume: number;
  persona: string;
  speechRate?: number;
  shareSpeechRateWithNotifications?: boolean;
  readDuringDnd?: boolean;
  readMode?: string;
}): Promise<{ ok: boolean; volume?: number; dndActive?: boolean } | null> {
  if (!ViLuongBridge?.syncNotificationTtsConfig) return null;
  try {
    return await ViLuongBridge.syncNotificationTtsConfig(options);
  } catch {
    return null;
  }
}

export async function nativeGetNotificationTtsConfig(): Promise<{
  hasSavedConfig: boolean;
  volume: number;
  enabled: boolean;
  persona: string;
  speechRate: number;
  shareSpeechRateWithNotifications: boolean;
  readDuringDnd: boolean;
  readMode?: string;
} | null> {
  if (!ViLuongBridge?.getNotificationTtsConfig) return null;
  try {
    return await ViLuongBridge.getNotificationTtsConfig();
  } catch {
    return null;
  }
}

export async function nativeGetBluetoothStatus(): Promise<{
  supported: boolean;
  enabled: boolean;
  permissionGranted: boolean;
  requiresConnectPermission?: boolean;
  error?: string;
} | null> {
  if (!ViLuongBridge?.getBluetoothStatus) return null;
  try {
    return await ViLuongBridge.getBluetoothStatus();
  } catch {
    return null;
  }
}

export async function nativeRequestEnableBluetooth(): Promise<{
  supported: boolean;
  enabled: boolean;
  requested: boolean;
  cancelled?: boolean;
  permissionRequired?: boolean;
  error?: string;
} | null> {
  if (!ViLuongBridge?.requestEnableBluetooth) return null;
  try {
    return await ViLuongBridge.requestEnableBluetooth();
  } catch (err) {
    return {
      supported: true,
      enabled: false,
      requested: false,
      error: err instanceof Error ? err.message : 'Không yêu cầu được bật Bluetooth',
    };
  }
}

export async function nativeGetFirebaseAuthDiagnostics() {
  if (!ViLuongBridge?.getFirebaseAuthDiagnostics) return null;
  try {
    return await ViLuongBridge.getFirebaseAuthDiagnostics();
  } catch {
    return null;
  }
}

export async function nativeGetRecentNativeNotifications() {
  if (!ViLuongBridge?.getRecentNativeNotifications) return [];
  try {
    const res = await ViLuongBridge.getRecentNativeNotifications();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function nativeSpeakNativeTts(
  text: string,
  interrupt = true,
  options?: {
    volume?: number;
    persona?: string;
    speechRate?: number;
    token?: string;
  }
): Promise<boolean> {
  if (!ViLuongBridge?.speakNativeTts) return false;
  try {
    const res = await ViLuongBridge.speakNativeTts({
      text,
      interrupt,
      volume: options?.volume,
      persona: options?.persona,
      speechRate: options?.speechRate,
      token: options?.token,
    });
    return Boolean(res?.spoken);
  } catch {
    return false;
  }
}

export async function nativeStopNativeSpeech(): Promise<void> {
  if (!ViLuongBridge?.stopNativeSpeech) return;
  try {
    await ViLuongBridge.stopNativeSpeech();
  } catch {
    // Ignore on web preview
  }
}

export function nativeSetJsTtsSpeaking(speaking: boolean): void {
  if (!ViLuongBridge?.setJsTtsSpeaking) return;
  void ViLuongBridge.setJsTtsSpeaking({ speaking }).catch(() => {});
}

export async function nativeGetAudioCoordinatorState() {
  if (!ViLuongBridge?.getAudioCoordinatorState) return null;
  try {
    return await ViLuongBridge.getAudioCoordinatorState();
  } catch {
    return null;
  }
}

export async function nativeGetDefaultAssistantStatus(): Promise<DefaultAssistantStatus | null> {
  if (!ViLuongBridge?.isDefaultAssistant) return null;
  try {
    return await ViLuongBridge.isDefaultAssistant();
  } catch {
    return null;
  }
}

export async function nativeRequestDefaultAssistantRole(): Promise<{
  isDefault: boolean;
  opened: boolean;
  alreadyDefault?: boolean;
  cancelled?: boolean;
  usedSettingsScreen?: boolean;
} | null> {
  if (!ViLuongBridge?.requestDefaultAssistantRole) return null;
  try {
    return await ViLuongBridge.requestDefaultAssistantRole();
  } catch {
    return null;
  }
}

export async function nativeOpenDefaultAssistantSettings(): Promise<{
  opened: boolean;
  isDefault: boolean;
} | null> {
  if (!ViLuongBridge?.openDefaultAssistantSettings) return null;
  try {
    return await ViLuongBridge.openDefaultAssistantSettings();
  } catch {
    return null;
  }
}

export async function nativeOpenHonorBackgroundSettings(): Promise<{
  opened: boolean;
  target?: string;
} | null> {
  if (!ViLuongBridge?.openHonorBackgroundSettings) return null;
  try {
    return await ViLuongBridge.openHonorBackgroundSettings();
  } catch {
    return null;
  }
}

export async function nativeOpenBatteryOptimizationSettings(): Promise<{
  opened: boolean;
  target?: string;
  ignored?: boolean;
} | null> {
  if (!ViLuongBridge?.openBatteryOptimizationSettings) return null;
  try {
    return await ViLuongBridge.openBatteryOptimizationSettings();
  } catch {
    return null;
  }
}

export function nativeUpdateFloatingBubbleState(
  state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'error',
  text = '',
  sessionId?: number
): void {
  if (!isNativeAndroid() || !ViLuongBridge?.updateFloatingBubbleState) return;
  void ViLuongBridge.updateFloatingBubbleState({ state, text, sessionId }).catch(() => {});
}

export function nativeAcknowledgeVoiceCommand(sessionId: number): void {
  if (!isNativeAndroid() || !ViLuongBridge?.acknowledgeNativeVoiceCommand) return;
  void ViLuongBridge.acknowledgeNativeVoiceCommand({ sessionId }).catch(() => {});
}

export function nativeDismissFloatingBubble(sessionId?: number): void {
  if (!isNativeAndroid() || !ViLuongBridge?.dismissFloatingBubble) return;
  void ViLuongBridge.dismissFloatingBubble(sessionId != null ? { sessionId } : {}).catch(() => {});
}

export async function nativeStopNotificationSpeechOnly(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.stopNotificationSpeechOnly) return;
  try {
    await ViLuongBridge.stopNotificationSpeechOnly();
  } catch {
    // Ignore
  }
}

export async function nativeStopAssistantSpeechOnly(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.stopAssistantSpeechOnly) return;
  try {
    await ViLuongBridge.stopAssistantSpeechOnly();
  } catch {
    // Ignore
  }
}

export async function nativeSetNotificationPlaybackPaused(paused: boolean): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setNotificationPlaybackPaused) return;
  try {
    await ViLuongBridge.setNotificationPlaybackPaused({ paused });
  } catch {
    // Ignore
  }
}

export interface EmbeddedBrowserEventPayload {
  event:
    | 'started'
    | 'finished'
    | 'progress'
    | 'title'
    | 'shown'
    | 'error'
    | 'ssl_error'
    | 'blocked_or_captcha'
    | 'login_required'
    | 'app_link'
    | 'fullscreen_enter'
    | 'fullscreen_exit';
  url?: string;
  title?: string;
  progress?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  visible?: boolean;
  errorCode?: number;
  description?: string;
  packageHint?: string;
}

export function supportsNativeEmbeddedBrowser(): boolean {
  return isNativeAndroid() && Boolean(ViLuongBridge?.openEmbeddedBrowser);
}

export async function nativeOpenEmbeddedBrowser(options: {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}): Promise<boolean> {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.openEmbeddedBrowser) return false;
  try {
    const res = await ViLuongBridge.openEmbeddedBrowser(options);
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function nativeSetEmbeddedBrowserBounds(options: {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.setEmbeddedBrowserBounds) return;
  void ViLuongBridge.setEmbeddedBrowserBounds(options).catch(() => {});
}

export async function nativeGoBackEmbeddedBrowser(): Promise<boolean> {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.goBackEmbeddedBrowser) return false;
  try {
    const res = await ViLuongBridge.goBackEmbeddedBrowser();
    return Boolean(res?.navigated);
  } catch {
    return false;
  }
}

export function nativeGoForwardEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.goForwardEmbeddedBrowser) return;
  void ViLuongBridge.goForwardEmbeddedBrowser().catch(() => {});
}

export function nativeReloadEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.reloadEmbeddedBrowser) return;
  void ViLuongBridge.reloadEmbeddedBrowser().catch(() => {});
}

export function nativeCloseEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.closeEmbeddedBrowser) return;
  void ViLuongBridge.closeEmbeddedBrowser().catch(() => {});
}

export function nativePauseEmbeddedBrowserMedia(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.pauseEmbeddedBrowserMedia) return;
  void ViLuongBridge.pauseEmbeddedBrowserMedia().catch(() => {});
}

export async function nativeOpenOfficialAppOrWeb(
  url: string,
  packageName?: string
): Promise<boolean> {
  const safe = (url || '').trim();
  if (!safe.startsWith('https://') && !safe.startsWith('http://')) return false;
  if (isNativeAndroid() && ViLuongBridge?.openOfficialAppOrWeb) {
    try {
      const res = await ViLuongBridge.openOfficialAppOrWeb({ packageName, url: safe });
      if (res?.opened) return true;
    } catch {
      // Fallback below
    }
  }
  return nativeOpenExternalUrl(safe);
}

export async function nativeResolveYouTubeTrack(
  query: string,
  limit = 5
): Promise<{
  ok: boolean;
  items: Array<{
    videoId: string;
    title: string;
    artist: string;
    thumbnailUrl?: string;
    externalUrl?: string;
  }>;
  error?: string;
}> {
  const clean = (query || '').trim();
  if (!clean || !isNativeAndroid() || !ViLuongBridge?.resolveYouTubeTrack) {
    return { ok: false, items: [] };
  }
  try {
    const res = await ViLuongBridge.resolveYouTubeTrack({ query: clean, limit });
    return {
      ok: Boolean(res?.ok),
      items: Array.isArray(res?.items) ? res.items : [],
      error: res?.error,
    };
  } catch {
    return { ok: false, items: [] };
  }
}

export async function nativeOpenYouTubeMedia(options: {
  videoId?: string;
  query?: string;
  url?: string;
}): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.openYouTubeMedia) {
    return false;
  }
  try {
    const res = await ViLuongBridge.openYouTubeMedia(options);
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function getSystemBarPaletteForTheme(theme?: string): {
  statusBarColor: string;
  navigationBarColor: string;
  darkIcons: boolean;
} {
  switch (theme) {
    case 'cobalt':
    case 'frosted':
      return {
        statusBarColor: '#1E1B4B',
        navigationBarColor: '#0F172A',
        darkIcons: false,
      };
    case 'white':
      return {
        statusBarColor: '#F3E8FF',
        navigationBarColor: '#FFFFFF',
        darkIcons: true,
      };
    case 'sky':
      return {
        statusBarColor: '#DDD6FE',
        navigationBarColor: '#F8FAFC',
        darkIcons: true,
      };
    case 'liquid':
    default:
      return {
        statusBarColor: '#EDE9FE',
        navigationBarColor: '#F0F9FF',
        darkIcons: true,
      };
  }
}

export function nativeSyncSystemBarTheme(theme?: string): void {
  const palette = getSystemBarPaletteForTheme(theme);
  if (typeof document !== 'undefined') {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', palette.statusBarColor);
  }
  if (!isNativeAndroid() || !ViLuongBridge?.setSystemBarAppearance) {
    return;
  }
  void ViLuongBridge.setSystemBarAppearance(palette).catch(() => {});
}

export function nativeUpdateMediaMetadata(options: {
  title: string;
  artist: string;
  thumbnailUrl?: string;
  durationSec?: number;
  sourceLabel?: string;
  channelKind?: 'music' | 'video';
  canPrev?: boolean;
  canNext?: boolean;
}): void {
  if (!isNativeAndroid() || !ViLuongBridge?.updateMediaPlaybackMetadata) return;
  void ViLuongBridge.updateMediaPlaybackMetadata(options).catch(() => {});
}

export function nativeUpdateMediaPlaybackState(options: {
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec?: number;
  active: boolean;
}): void {
  if (!isNativeAndroid() || !ViLuongBridge?.updateMediaPlaybackState) return;
  void ViLuongBridge.updateMediaPlaybackState(options).catch(() => {});
}

export function nativeClearMediaSession(): void {
  if (!isNativeAndroid() || !ViLuongBridge?.clearMediaPlaybackSession) return;
  void ViLuongBridge.clearMediaPlaybackSession().catch(() => {});
}

export async function nativeShowNotification(options: {
  title: string;
  body: string;
  category?: 'weather' | 'alert' | 'urgent' | 'orders' | 'transfer' | 'payment' | 'general';
  targetTab?: string;
  key?: string;
}): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.showNativeNotification) return false;
  try {
    const res = await ViLuongBridge.showNativeNotification(options);
    return Boolean(res?.posted);
  } catch {
    return false;
  }
}

export async function nativeFetchLottery(region: 'mb' | 'mt' | 'mn' = 'mb'): Promise<{
  ok: boolean;
  region?: 'mb' | 'mt' | 'mn';
  regionLabel?: string;
  title?: string;
  summaryText?: string;
  sourceUrl?: string;
  error?: string;
  items?: Array<{ title: string; link: string; description: string; pubDate?: string }>;
} | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.nativeFetchLottery) return null;
  try {
    return await ViLuongBridge.nativeFetchLottery({ region });
  } catch {
    return null;
  }
}

export async function nativeWebSearch(
  query: string,
  limit = 8
): Promise<{
  ok: boolean;
  summary?: string;
  results: Array<{
    title: string;
    url: string;
    domain: string;
    snippet?: string;
    sourcePlatform: 'web' | 'shopee' | 'lazada' | 'tiktok' | 'sendo' | 'youtube' | 'other';
  }>;
  error?: string;
} | null> {
  const clean = (query || '').trim();
  if (!clean || !isNativeAndroid() || !ViLuongBridge?.nativeWebSearch) return null;
  try {
    return await ViLuongBridge.nativeWebSearch({ query: clean, limit });
  } catch {
    return null;
  }
}

export async function nativePrintWifiEscPos(options: {
  host: string;
  port?: number;
  text: string;
}): Promise<{ printed: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.printWifiEscPos) {
    return { printed: false, error: 'Cần chạy trên Android APK để in trực tiếp qua Wi-Fi TCP 9100.' };
  }
  try {
    return await ViLuongBridge.printWifiEscPos(options);
  } catch (err) {
    return {
      printed: false,
      error: err instanceof Error ? err.message : 'Lỗi gửi lệnh in Wi-Fi.',
    };
  }
}

export async function nativePrintDocumentWithAndroid(options: {
  title: string;
  mimeType: string;
  base64Data?: string;
  htmlContent?: string;
}): Promise<{ started: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.printDocumentWithAndroid) {
    return { started: false, error: 'Android PrintManager chỉ hoạt động trên ứng dụng Android.' };
  }
  try {
    return await ViLuongBridge.printDocumentWithAndroid(options);
  } catch (err) {
    return {
      started: false,
      error: err instanceof Error ? err.message : 'Không mở được trình in Android.',
    };
  }
}

export async function nativeGetSafeAreaInsets(): Promise<{
  statusBarPx: number;
  cutoutTopPx: number;
  topInsetCssPx: number;
  density: number;
} | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getSafeAreaInsets) return null;
  try {
    return await ViLuongBridge.getSafeAreaInsets();
  } catch {
    return null;
  }
}

export async function getNativeDiagnosticsSnapshot() {
  if (!isNativeAndroid() || !ViLuongBridge?.getNativeDiagnosticsSnapshot) return null;
  try {
    return await ViLuongBridge.getNativeDiagnosticsSnapshot();
  } catch {
    return null;
  }
}

export async function clearNativeDiagnostics(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.clearNativeDiagnostics) return;
  try {
    await ViLuongBridge.clearNativeDiagnostics();
  } catch {
    // Ignore
  }
}

export async function nativePickDeviceContact(): Promise<{
  picked: boolean;
  name?: string;
  phone?: string;
  errorCode?: 'PERMISSION_DENIED' | 'CANCELLED' | 'NO_PHONE_NUMBER' | 'OS_ERROR' | 'UNAVAILABLE';
  message?: string;
}> {
  if (!isNativeAndroid() || !ViLuongBridge?.pickDeviceContact) {
    return {
      picked: false,
      errorCode: 'UNAVAILABLE',
      message: 'Trình chọn danh bạ gốc Android chỉ khả dụng trên ứng dụng APK.',
    };
  }
  try {
    return await ViLuongBridge.pickDeviceContact();
  } catch (err) {
    return {
      picked: false,
      errorCode: 'OS_ERROR',
      message: err instanceof Error ? err.message : 'Không mở được danh bạ thiết bị.',
    };
  }
}

export async function nativeGetDeviceContacts(): Promise<{
  ok: boolean;
  contacts: Array<{ name: string; phone: string }>;
  errorCode?: 'PERMISSION_DENIED' | 'EMPTY_CONTACTS' | 'OS_ERROR' | 'UNAVAILABLE';
  message?: string;
}> {
  if (!isNativeAndroid() || !ViLuongBridge?.getDeviceContacts) {
    return {
      ok: false,
      contacts: [],
      errorCode: 'UNAVAILABLE',
      message: 'Đọc danh bạ trực tiếp từ Android chỉ khả dụng trên APK.',
    };
  }
  try {
    const res = await ViLuongBridge.getDeviceContacts();
    return {
      ok: Boolean(res?.ok),
      contacts: Array.isArray(res?.contacts) ? res.contacts : [],
      errorCode: res?.errorCode,
      message: res?.message,
    };
  } catch (err) {
    return {
      ok: false,
      contacts: [],
      errorCode: 'OS_ERROR',
      message: err instanceof Error ? err.message : 'Lỗi đọc danh bạ từ Android.',
    };
  }
}

export async function nativeGetWakeAssistantStatus(): Promise<WakeAssistantRuntimeStatus | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getWakeAssistantStatus) return null;
  try {
    return await ViLuongBridge.getWakeAssistantStatus();
  } catch {
    return null;
  }
}

export async function nativeGetVoiceDiagnosticProbe(): Promise<WakeAssistantRuntimeStatus | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getVoiceDiagnosticProbe) return null;
  try {
    return await ViLuongBridge.getVoiceDiagnosticProbe();
  } catch {
    return null;
  }
}

export async function nativeSetWakeAssistantEnabled(
  enabled: boolean,
  source = 'ui'
): Promise<WakeAssistantRuntimeStatus | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.setWakeAssistantEnabled) return null;
  try {
    return await ViLuongBridge.setWakeAssistantEnabled({ enabled, source });
  } catch (err) {
    return {
      statusCode: 'CANNOT_START',
      statusLabel: 'Không thể khởi động',
      wakeWordMasterEnabled: false,
      serviceRunning: false,
      ok: false,
      active: false,
      lastStartFailureReason: err instanceof Error ? err.message : 'Lỗi gọi bridge Android',
    };
  }
}

export async function nativePlayTing(respectSetting = true): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.playNativeTing) return false;
  try {
    const res = await ViLuongBridge.playNativeTing({ respectSetting });
    return Boolean(res?.played);
  } catch {
    return false;
  }
}


