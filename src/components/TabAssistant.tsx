import { App as CapApp } from '@capacitor/app';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { VIETNAMESE_BANKS } from '../data/banks';
import {
  AppSettings,
  BankAccountSaved,
  ChatMessage,
  Customer,
  GlobalErrorAlert,
  InventoryItem,
  LearnedHabits,
  LotteryResultPayload,
  NotificationItem,
  Order,
  TabId,
  VoiceOrderDraft,
} from '../types/app';
import {
  attachDoubleShakeListener,
  buildPlaceCardsFromQuery,
  buildShoppingItemsForProduct,
  canPlayAnyTingNow,
  createAmbientNoiseMonitor,
  detectLocalIntent,
  detectSemanticShoppingOffline,
  extractAfterWakeWord,
  fetchLiveWeatherVietnam,
  generateOfflineAssistantReply,
  getGlobalSelfAudioState,
  isExactWakeWord,
  isSelfAudio,
  isStopMusicCommand,
  openDeepLink,
  playTingSound,
  requestAecMicrophone,
  resolveYouTubeVideo,
  searchOpenStreetMapPlaces,
  setGlobalSelfAudioState,
  stripAccentsLower,
} from '../utils/assistantEngine';
import { getEffectiveGeminiKey } from '../services/serviceKeys';
import {
  createUnifiedSpeechRecCtor,
  getBrowserSpeechRecCtor,
  isNativeAndroid,
  nativeCallPhone,
  nativeGetCurrentGps,
  nativeOpenApp,
  nativeOpenZalo,
} from '../utils/capacitorBridge';
import { formatVND } from '../utils/format';
import {
  formatDateVietnameseSpeech,
  formatVNMoneySpeech,
  getVoiceRuntimeState,
  speakVietnamese,
  subscribeVoiceRuntime,
  unlockAudioForSpeech,
  VoiceRuntimeState,
} from '../utils/tts';
import {
  applyVoiceDraftEdit,
  isVoiceOrderCreationCommand,
  parseIncomingTransferNotification,
  parseVoiceOrderDraft,
} from '../utils/voiceBusinessParser';
import {
  findInquiryByCustomerName,
  getLatestActiveInquiry,
  matchCustomersByName,
  updateCustomerInquiryStatus,
} from '../utils/customerInquiryStore';
import { Globe } from 'lucide-react';
import { AssistantMiniBrowserHandle } from './AssistantMiniBrowser';
import { ActiveEmbedState } from './TabWeb';
import {
  BrowserAction,
  parseAssistantBrowserAction,
} from '../utils/browserActionEngine';
import { Icon3D } from './Icon3D';
import { LiquidToggle } from './LiquidControls';
import {
  AllApiKeysExhaustedError,
  executeUnifiedAssistantTurn,
  getApiKeySummaryStats,
  getLastLiveAiStatus,
  hasConfiguredClientSlots,
  initApiKeyManagerVault,
  isNetworkConnected,
  LiveAiStatusSnapshot,
  ONLINE_AI_TIMEOUT_MS,
  probeOnlineAiConnectivity,
  subscribeApiKeyManager,
  subscribeLiveAiStatus,
} from '../services/apiKeyManager';
import {
  audioTaskManager,
  classifySpeechError,
  decidePostTtsFollowUp,
  isGoodbyeTranscript,
  VOICE_POST_TTS_ECHO_COOLDOWN_MS,
} from '../services/audioTaskManager';
import {
  closeAndStopMedia,
  nextTrack,
  openCurrentInExternal,
  pauseMedia,
  playOrSearchMedia,
  prevTrack,
  resumeMedia,
  subscribeMediaPlayerState,
} from '../services/mediaPlayerStore';
import { showFloatingToast, triggerOpenDiagnosticsDrawer } from '../services/toastBus';
import {
  AI_MAX_TRANSIENT_RETRIES,
  AiErrorCategory,
  ClassifiedAiError,
  classifyAiError,
  delayWithBackoff,
  getApiBaseUrl,
  logAiDiagnostic,
  resolveApiUrl,
} from '../utils/aiDiagnostics';

interface TabAssistantProps {
  settings: AppSettings;
  messages: ChatMessage[];
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  savedBank: BankAccountSaved;
  notifications: NotificationItem[];
  onAddMessage: (msg: ChatMessage) => void;
  onClearChat: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSpeakText: (text: string, onEnd?: () => void) => void;
  onReadNotifications: () => void;
  onSaveVoiceOrder: (
    payload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>
  ) => Order;
  onNavigateTab: (tab: TabId) => void;
  onOpenOrderInvoice: (
    order: Order,
    opts?: { openBluetooth?: boolean; autoSaveJpg?: boolean }
  ) => void;
  onDeleteOrder: (orderId: string) => void;
  onClearTodayNotifications: () => void;
  onReadSingleNotification: (item: NotificationItem) => void;
  learnedHabits?: LearnedHabits | null;
  externalCommand?: string | null;
  onConsumeExternalCommand?: () => void;
  onReportAppError?: (kind: GlobalErrorAlert['kind'], customMsg?: string) => void;
  onOpenSettingsApiKeyGuide?: () => void;
  isTabActive?: boolean;
  bgAssistantActive?: boolean;
  micPaused?: boolean;
  pocketPaused?: boolean;
  onToggleBackgroundAssistant?: (nextVal: boolean) => Promise<void> | void;
  onTogglePauseMic?: () => void;
  onResumeMic?: () => void;
  onTurnOffAllMic?: () => Promise<void> | void;
  showMiniBrowser: boolean;
  onSetShowMiniBrowser: React.Dispatch<React.SetStateAction<boolean>>;
  miniBrowserRef: React.RefObject<AssistantMiniBrowserHandle | null>;
  activeEmbed: ActiveEmbedState | null;
  onSetActiveEmbed: React.Dispatch<React.SetStateAction<ActiveEmbedState | null>>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{
      isFinal: boolean;
      0: { transcript: string };
    }>;
  }) => void;
  onerror: (e?: { error?: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

async function getQuickGpsForMaps(timeoutMs = 3000): Promise<{
  coords?: { lat: number; lon: number };
  note: string;
}> {
  try {
    const res = await Promise.race([
      nativeGetCurrentGps(),
      new Promise<{ ok: false; message: string }>((resolve) =>
        window.setTimeout(
          () => resolve({ ok: false, message: 'Chưa khóa kịp GPS, đang dùng vị trí mặc định.' }),
          timeoutMs
        )
      ),
    ]);
    if (res && res.ok && typeof res.lat === 'number' && typeof res.lon === 'number') {
      return {
        coords: { lat: Number(res.lat.toFixed(6)), lon: Number(res.lon.toFixed(6)) },
        note: `GPS thực tế: ${res.lat.toFixed(4)}, ${res.lon.toFixed(4)}`,
      };
    }
    return {
      note: res?.message || 'Chưa lấy được GPS — mở bản đồ theo vị trí mặc định.',
    };
  } catch {
    return { note: 'Không đọc được GPS — mở bản đồ theo vị trí mặc định.' };
  }
}

function buildOsmEmbedUrl(coords?: { lat: number; lon: number }): string {
  const lat = coords?.lat ?? 10.7626;
  const lon = coords?.lon ?? 106.6022;
  const pad = 0.035;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${(lon - pad).toFixed(4)}%2C${(lat - pad).toFixed(4)}%2C${(lon + pad).toFixed(4)}%2C${(lat + pad).toFixed(4)}&layer=mapnik&marker=${lat.toFixed(4)}%2C${lon.toFixed(4)}`;
}

function extractLotteryStationSlugOrQuery(rawText: string): string {
  const norm = stripAccentsLower(rawText);
  const aliases: Array<[RegExp, string]> = [
    [/\b(mien bac|xsmb|ha noi|thu do)\b/, 'mien-bac'],
    [/\b(tp\.?\s*hcm|ho chi minh|sai gon|thanh pho)\b/, 'tp-hcm'],
    [/\b(vinh long)\b/, 'vinh-long'],
    [/\b(binh duong)\b/, 'binh-duong'],
    [/\b(tra vinh)\b/, 'tra-vinh'],
    [/\b(dong nai)\b/, 'dong-nai'],
    [/\b(can tho)\b/, 'can-tho'],
    [/\b(soc trang)\b/, 'soc-trang'],
    [/\b(tay ninh)\b/, 'tay-ninh'],
    [/\b(an giang)\b/, 'an-giang'],
    [/\b(binh thuan)\b/, 'binh-thuan'],
    [/\b(long an)\b/, 'long-an'],
    [/\b(ben tre)\b/, 'ben-tre'],
    [/\b(vung tau)\b/, 'vung-tau'],
    [/\b(bac lieu)\b/, 'bac-lieu'],
    [/\b(dong thap)\b/, 'dong-thap'],
    [/\b(ca mau)\b/, 'ca-mau'],
    [/\b(tien giang)\b/, 'tien-giang'],
    [/\b(kien giang)\b/, 'kien-giang'],
    [/\b(da lat|lam dong)\b/, 'da-lat'],
    [/\b(hau giang)\b/, 'hau-giang'],
    [/\b(binh phuoc)\b/, 'binh-phuoc'],
    [/\b(da nang)\b/, 'da-nang'],
    [/\b(khanh hoa)\b/, 'khanh-hoa'],
    [/\b(hue|thua thien hue)\b/, 'thua-thien-hue'],
    [/\b(phu yen)\b/, 'phu-yen'],
    [/\b(dak lak|dac lac)\b/, 'dak-lak'],
    [/\b(quang nam)\b/, 'quang-nam'],
    [/\b(quang ngai)\b/, 'quang-ngai'],
    [/\b(quang binh)\b/, 'quang-binh'],
    [/\b(quang tri)\b/, 'quang-tri'],
    [/\b(binh dinh)\b/, 'binh-dinh'],
    [/\b(gia lai)\b/, 'gia-lai'],
    [/\b(ninh thuan)\b/, 'ninh-thuan'],
    [/\b(dak nong)\b/, 'dak-nong'],
    [/\b(kon tum)\b/, 'kon-tum'],
  ];
  for (const [rx, slug] of aliases) {
    if (rx.test(norm)) return slug;
  }
  return '';
}

function isLotteryQuery(rawText: string): boolean {
  const norm = stripAccentsLower(rawText);
  return /\b(xo so|kqxs|xsmb|xsmn|xsmt|ket qua xo so|ve so|so xo)\b/.test(norm);
}

export const TabAssistant: React.FC<TabAssistantProps> = ({
  settings,
  messages,
  orders,
  customers,
  inventory,
  savedBank,
  notifications,
  onAddMessage,
  onClearChat,
  onUpdateSettings,
  onSpeakText,
  onReadNotifications,
  onSaveVoiceOrder,
  onNavigateTab,
  onOpenOrderInvoice,
  onDeleteOrder,
  onClearTodayNotifications,
  onReadSingleNotification,
  learnedHabits,
  externalCommand,
  onConsumeExternalCommand,
  onReportAppError,
  onOpenSettingsApiKeyGuide,
  isTabActive = true,
  bgAssistantActive,
  micPaused = false,
  pocketPaused = false,
  onToggleBackgroundAssistant,
  onTogglePauseMic,
  onResumeMic,
  onTurnOffAllMic,
  showMiniBrowser,
  onSetShowMiniBrowser: setShowMiniBrowser,
  miniBrowserRef,
  activeEmbed,
  onSetActiveEmbed: setActiveEmbed,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speakingGlow, setSpeakingGlow] = useState(false);
  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [assistantControlsOpen, setAssistantControlsOpen] = useState(false);
  const assistantControlsTimerRef = useRef<number | null>(null);

  const clearAssistantControlsTimer = useCallback(() => {
    if (assistantControlsTimerRef.current !== null) {
      window.clearTimeout(assistantControlsTimerRef.current);
      assistantControlsTimerRef.current = null;
    }
  }, []);

  const bumpAssistantControlsTimer = useCallback(() => {
    clearAssistantControlsTimer();
    assistantControlsTimerRef.current = window.setTimeout(() => {
      assistantControlsTimerRef.current = null;
      setAssistantControlsOpen(false);
    }, 5000);
  }, [clearAssistantControlsTimer]);

  const toggleAssistantControlsBubble = useCallback(() => {
    setAssistantControlsOpen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (assistantControlsOpen) {
      bumpAssistantControlsTimer();
    } else {
      clearAssistantControlsTimer();
    }
    return () => clearAssistantControlsTimer();
  }, [assistantControlsOpen, bumpAssistantControlsTimer, clearAssistantControlsTimer]);

  // Lightweight read-only mirror of global LiquidMediaPlayer for echo filtering
  const [nowPlaying, setNowPlaying] = useState<{
    title: string;
    artist: string;
    videoId?: string;
  } | null>(null);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [dismissedActions, setDismissedActions] = useState<Record<string, boolean>>({});
  const [activeOrderDraft, setActiveOrderDraft] = useState<VoiceOrderDraft | null>(null);
  const [draftEditHint, setDraftEditHint] = useState(false);
  const [pendingLotteryChoice, setPendingLotteryChoice] = useState<{
    stations: Array<{ id: string; name: string; region?: string; regionLabel?: string; drawTime?: string }>;
  } | null>(null);
  const [aiStatus, setAiStatus] = useState<LiveAiStatusSnapshot>(() => getLastLiveAiStatus());
  const [voiceRuntime, setVoiceRuntime] = useState<VoiceRuntimeState>(() =>
    getVoiceRuntimeState()
  );

  const chatEndRef = useRef<HTMLDivElement>(null);
  const inFlightSendKeyRef = useRef<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const wakeRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const isAppForegroundRef = useRef<boolean>(
    typeof document !== 'undefined' ? !document.hidden : true
  );

  // Strict single-ting, 10s silence auto-stop, 40dB filter, 2-step media verify & follow-up/audio ducking refs
  const hasPlayedStartTingRef = useRef(false);
  const isActivelyListeningRef = useRef(false);
  const receivedSpeechThisSessionRef = useRef(false);
  const silenceTimerRef = useRef<number | null>(null);
  const listenRestartTimerRef = useRef<number | null>(null);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const followUpTimerRef = useRef<number | null>(null);
  const initiatedByVoiceRef = useRef(false);
  const userManuallyStoppedMicRef = useRef(false);
  const lastTtsCompletedAtRef = useRef(0);
  const lastUserTranscriptRef = useRef('');
  const isTabActiveRef = useRef(isTabActive);
  const micPausedRef = useRef(micPaused);
  const pocketPausedRef = useRef(pocketPaused);
  const musicPlayingRef = useRef(false);
  const assistantEnabledRef = useRef(settings.assistantEnabled);
  const musicWasPlayingBeforeListenRef = useRef(false);
  const ambientDbRef = useRef(45);
  const falseTriggerCountRef = useRef(0);
  const missCountRef = useRef(0);
  const twoStepWindowRef = useRef<{ active: boolean; timer: number | null }>({
    active: false,
    timer: null,
  });
  const [wakeHintBanner, setWakeHintBanner] = useState<string | null>(null);

  isTabActiveRef.current = isTabActive;
  micPausedRef.current = micPaused;
  pocketPausedRef.current = pocketPaused;
  musicPlayingRef.current = musicPlaying;
  assistantEnabledRef.current = settings.assistantEnabled;

  const clearFollowUpTimer = useCallback(() => {
    if (followUpTimerRef.current !== null) {
      window.clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeVoiceRuntime(setVoiceRuntime);
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsubLive = subscribeLiveAiStatus(setAiStatus);
    const syncSlotStats = () => {
      void probeOnlineAiConnectivity({ forceLiveTest: false });
    };

    void initApiKeyManagerVault().then(() => {
      void probeOnlineAiConnectivity({ forceLiveTest: false });
    });
    const unsubKeys = subscribeApiKeyManager(syncSlotStats);

    return () => {
      unsubLive();
      unsubKeys();
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    return subscribeMediaPlayerState((snap) => {
      setMusicPlaying(snap.isPlaying);
      setNowPlaying(
        snap.currentTrack
          ? {
              title: snap.currentTrack.title,
              artist: snap.currentTrack.artist,
              videoId: snap.currentTrack.youtubeVideoId,
            }
          : null
      );
    });
  }, []);

  useEffect(() => {
    const forceStopMicOnly = () => {
      if (silenceTimerRef.current) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (listenRestartTimerRef.current) {
        window.clearTimeout(listenRestartTimerRef.current);
        listenRestartTimerRef.current = null;
      }
      if (wakeRestartTimerRef.current) {
        window.clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      clearFollowUpTimer();
      if (twoStepWindowRef.current.timer) {
        window.clearTimeout(twoStepWindowRef.current.timer);
        twoStepWindowRef.current = { active: false, timer: null };
      }
      isActivelyListeningRef.current = false;
      hasPlayedStartTingRef.current = false;
      setListening(false);
      setInterimTranscript('');
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
      try {
        wakeRecRef.current?.stop();
      } catch {
        // Ignore
      }
      wakeRecRef.current = null;
      audioTaskManager.endListening();
    };

    const handleVisibility = () => {
      if (document.hidden) {
        isAppForegroundRef.current = false;
        // Stop mic capture cleanly on background/screen lock WITHOUT silencing active AI/Notification TTS
        forceStopMicOnly();
      } else {
        isAppForegroundRef.current = true;
      }
    };

    const handlePageHide = () => {
      isAppForegroundRef.current = false;
      forceStopMicOnly();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    let appHandle: { remove: () => Promise<void> } | null = null;
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      isAppForegroundRef.current = isActive;
      if (!isActive) {
        forceStopMicOnly();
      }
    })
      .then((h) => {
        appHandle = h;
      })
      .catch(() => {});

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      void appHandle?.remove().catch(() => {});
      forceStopMicOnly();
    };
  }, []);

  // Double-shake backup trigger inside Assistant Tab (never auto-unpause mic if user turned/paused mic off or phone is in pocket)
  useEffect(() => {
    if (
      settings.shakeAndPowerFallbackEnabled === false ||
      !settings.assistantEnabled ||
      micPaused ||
      pocketPaused
    ) {
      return;
    }
    return attachDoubleShakeListener(() => {
      if (
        !isActivelyListeningRef.current &&
        isAppForegroundRef.current &&
        !micPausedRef.current &&
        !pocketPausedRef.current
      ) {
        startListeningWithAnimation({ fromWakeWord: true });
      }
    });
  }, [settings.shakeAndPowerFallbackEnabled, settings.assistantEnabled, micPaused, pocketPaused]);

  useEffect(() => {
    if (externalCommand && externalCommand.trim()) {
      const cmd = externalCommand;
      onConsumeExternalCommand?.();
      initiatedByVoiceRef.current = true;
      userManuallyStoppedMicRef.current = false;
      void handleSend(cmd, { source: 'voice' });
    }
  }, [externalCommand]);

  const applyAudioDucking = (duck: boolean, pauseTemporarily = false) => {
    if (duck) {
      audioTaskManager.beginListening(pauseTemporarily);
    } else {
      audioTaskManager.endListening();
    }
  };

  const stopMusicCompletely = () => {
    musicWasPlayingBeforeListenRef.current = false;
    closeAndStopMedia();
    setActiveEmbed(null);
  };

  const stopListening = (opts?: { manual?: boolean }) => {
    clearFollowUpTimer();
    if (opts?.manual) {
      userManuallyStoppedMicRef.current = true;
    }
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (listenRestartTimerRef.current) {
      window.clearTimeout(listenRestartTimerRef.current);
      listenRestartTimerRef.current = null;
    }
    isActivelyListeningRef.current = false;
    hasPlayedStartTingRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    setListening(false);
    setInterimTranscript('');
    applyAudioDucking(false);
  };

  // Stop active listening cleanly whenever user leaves TabAssistant (tab stays mounted in background DOM)
  useEffect(() => {
    if (!isTabActive) {
      clearFollowUpTimer();
      if (isActivelyListeningRef.current) {
        stopListening();
      }
    }
  }, [isTabActive, clearFollowUpTimer]);

  // Passive Wake Word Listener ("OK Trợ lý") — skipped on Native Android (AiForegroundService owns wake mic to avoid OS ting loops)
  useEffect(() => {
    const wakeActive =
      !isNativeAndroid() &&
      !micPaused &&
      !pocketPaused &&
      Boolean(bgAssistantActive ?? (settings.wakeWordEnabled || settings.backgroundAssistantEverywhere));
    if (!wakeActive || !settings.assistantEnabled || listening) {
      if (wakeRestartTimerRef.current) {
        window.clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.stop();
      } catch {
        // Ignore
      }
      wakeRecRef.current = null;
      return;
    }

    const SpeechRec = getBrowserSpeechRecCtor();

    if (!SpeechRec) return;

    let cancelled = false;
    const antiSelf = settings.antiSelfAudioEnabled !== false;
    const baseMinDb = settings.noiseFilterMinDb ?? 40;
    const sensitivityBoost = settings.micSensitivityBoostPercent ?? 0;
    const effectiveMinDb = Math.max(22, Math.min(58, baseMinDb - Math.round(sensitivityBoost * 0.25)));

    const noiseMon = createAmbientNoiseMonitor((db) => {
      ambientDbRef.current = db;
    });

    const recordFalseTrigger = () => {
      const nextCount = falseTriggerCountRef.current + 1;
      falseTriggerCountRef.current = nextCount;
      if (nextCount >= 3) {
        falseTriggerCountRef.current = 0;
        const nextBoost = Math.max(-40, (settings.micSensitivityBoostPercent ?? 0) - 20);
        onUpdateSettings({ micSensitivityBoostPercent: nextBoost });
        const notice = 'Em nghe nhầm nhiều quá, em giảm độ nhạy xuống rồi anh';
        setWakeHintBanner(notice);
        if (settings.assistantReadAloud) onSpeakText(notice);
      }
    };

    const startPassiveWake = async () => {
      if (cancelled) return;
      if (antiSelf && musicPlaying && !isNativeAndroid()) {
        await requestAecMicrophone();
      }
      if (cancelled) return;

      try {
        const wakeRec = new SpeechRec();
        wakeRec.lang = 'vi-VN';
        wakeRec.continuous = true;
        wakeRec.interimResults = true;
        wakeRec.onresult = (event) => {
          const selfAudio = getGlobalSelfAudioState();
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const phrase = event.results[i][0]?.transcript || '';
            if (antiSelf && selfAudio.isSpeakingOutput) {
              continue;
            }
            const exactWake = isExactWakeWord(phrase);

            // Reject low ambient background noise (< 40dB adjusted by sensitivity)
            if (ambientDbRef.current < effectiveMinDb && !exactWake) {
              continue;
            }

            // When own music / TV media is active, use strict 2-step confirmation (NO ting on step 1!)
            if (antiSelf && musicPlaying) {
              if (isStopMusicCommand(phrase) && event.results[i].isFinal) {
                falseTriggerCountRef.current = 0;
                if (twoStepWindowRef.current.timer) {
                  window.clearTimeout(twoStepWindowRef.current.timer);
                  twoStepWindowRef.current = { active: false, timer: null };
                }
                try {
                  wakeRec.stop();
                } catch {
                  // Ignore
                }
                stopMusicCompletely();
                onAddMessage({
                  id: `msg-${Date.now()}-stopmusic`,
                  role: 'assistant',
                  text: 'Đã dừng phát nhạc theo yêu cầu của anh Lương.',
                  timestamp: new Date().toISOString(),
                });
                break;
              }

              // If inside 2-step verification window waiting for real follow-up command #2
              if (twoStepWindowRef.current.active && event.results[i].isFinal) {
                const candidate = extractAfterWakeWord(phrase) || phrase.trim();
                if (candidate.length >= 4 && !isSelfAudio(candidate, nowPlaying)) {
                  if (twoStepWindowRef.current.timer) window.clearTimeout(twoStepWindowRef.current.timer);
                  twoStepWindowRef.current = { active: false, timer: null };
                  falseTriggerCountRef.current = 0;
                  try {
                    wakeRec.stop();
                  } catch {
                    // Ignore
                  }
                  applyAudioDucking(true, true);
                  if (!hasPlayedStartTingRef.current && canPlayAnyTingNow() && audioTaskManager.canPlayListeningTing('wake_two_step')) {
                    hasPlayedStartTingRef.current = true;
                    playTingSound(settings.tingSoundEnabled !== false, settings.assistantVolume, 'bắt đầu nghe');
                    navigator.vibrate?.(30);
                  }
                  window.setTimeout(() => {
                    hasPlayedStartTingRef.current = false;
                    applyAudioDucking(false);
                    initiatedByVoiceRef.current = true;
                    userManuallyStoppedMicRef.current = false;
                    void handleSend(candidate, { source: 'voice' });
                  }, 300);
                  break;
                }
                continue;
              }

              if (!exactWake) {
                continue;
              }

              const afterWakeDuringMusic = extractAfterWakeWord(phrase);
              if (!afterWakeDuringMusic && !twoStepWindowRef.current.active) {
                // Step 1 of 2-step media confirmation: stay 100% silent, wait 3.5s for real follow-up command #2
                twoStepWindowRef.current.active = true;
                twoStepWindowRef.current.timer = window.setTimeout(() => {
                  twoStepWindowRef.current = { active: false, timer: null };
                  recordFalseTrigger();
                }, 3500);
                continue;
              }
            }

            // Reject near-matches or quiet ambient speech when not exact wake word
            if (!exactWake) {
              if (
                event.results[i].isFinal &&
                /\b(ok|o ke|tro ly|hey|vi luong)\b/i.test(stripAccentsLower(phrase))
              ) {
                recordFalseTrigger();
              }
              continue;
            }

            // Passed exact "OK Trợ lý" / "Hey Vĩ Lương" + ambient threshold!
            if (ambientDbRef.current < Math.max(20, effectiveMinDb - 8)) {
              recordFalseTrigger();
              continue;
            }

            falseTriggerCountRef.current = 0;
            missCountRef.current = 0;
            if (twoStepWindowRef.current.timer) {
              window.clearTimeout(twoStepWindowRef.current.timer);
              twoStepWindowRef.current = { active: false, timer: null };
            }

            try {
              wakeRec.stop();
            } catch {
              // Ignore
            }
            const afterWake = extractAfterWakeWord(phrase);

            if (musicPlaying) {
              applyAudioDucking(true, true);
            }

            if (afterWake.length > 3 && event.results[i].isFinal) {
              hasPlayedStartTingRef.current = false;
              if (!hasPlayedStartTingRef.current && canPlayAnyTingNow() && audioTaskManager.canPlayListeningTing('wake_cmd')) {
                hasPlayedStartTingRef.current = true;
                playTingSound(
                  settings.tingSoundEnabled !== false,
                  settings.assistantVolume,
                  'bắt đầu nghe'
                );
                navigator.vibrate?.(30);
              }
              if (isStopMusicCommand(afterWake)) {
                hasPlayedStartTingRef.current = false;
                stopMusicCompletely();
                onAddMessage({
                  id: `msg-${Date.now()}-stopmusic`,
                  role: 'assistant',
                  text: 'Đã dừng phát nhạc theo yêu cầu của anh Lương.',
                  timestamp: new Date().toISOString(),
                });
              } else {
                window.setTimeout(() => {
                  hasPlayedStartTingRef.current = false;
                  applyAudioDucking(false);
                  initiatedByVoiceRef.current = true;
                  userManuallyStoppedMicRef.current = false;
                  void handleSend(afterWake, { source: 'voice' });
                }, musicPlaying ? 900 : 100);
              }
            } else {
              // startListeningWithAnimation plays the single guarded start ting cleanly
              hasPlayedStartTingRef.current = false;
              window.setTimeout(() => {
                startListeningWithAnimation({ fromWakeWord: true });
              }, musicPlaying ? 950 : 50);
            }
            break;
          }
        };
        wakeRec.onerror = () => {};
        wakeRec.onend = () => {
          if (
            !cancelled &&
            wakeActive &&
            !isActivelyListeningRef.current &&
            isAppForegroundRef.current &&
            !document.hidden
          ) {
            wakeRestartTimerRef.current = window.setTimeout(() => {
              try {
                if (
                  !cancelled &&
                  !isActivelyListeningRef.current &&
                  isAppForegroundRef.current &&
                  !document.hidden
                ) {
                  wakeRec.start();
                }
              } catch {
                // Ignore restart errors without ever playing ting
              }
            }, 2500);
          }
        };
        wakeRec.start();
        wakeRecRef.current = wakeRec;
      } catch {
        // Ignore if mic permission not granted yet
      }
    };

    startPassiveWake();

    return () => {
      cancelled = true;
      noiseMon.stop();
      if (twoStepWindowRef.current.timer) {
        window.clearTimeout(twoStepWindowRef.current.timer);
        twoStepWindowRef.current = { active: false, timer: null };
      }
      if (wakeRestartTimerRef.current) {
        window.clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.stop();
      } catch {
        // Ignore
      }
    };
  }, [
    bgAssistantActive,
    micPaused,
    settings.wakeWordEnabled,
    settings.backgroundAssistantEverywhere,
    settings.assistantEnabled,
    settings.antiSelfAudioEnabled,
    settings.micSensitivityBoostPercent,
    settings.noiseFilterMinDb,
    listening,
    musicPlaying,
  ]);

  const triggerPlayMusic = async (
    title: string,
    artist: string,
    kind: 'music' | 'movie' = 'music',
    searchOnlyMode = false
  ) => {
    const query = `${title} ${artist}`.trim();
    return playOrSearchMedia(query, kind, {
      searchOnlyMode,
      openSearchAutomatically: true,
      openFull: kind === 'movie',
    });
  };

  const speakAndGlow = (
    text: string,
    autoFollowUp = false,
    opts?: { isAlert?: boolean }
  ) => {
    clearFollowUpTimer();
    const isAlertCtx = Boolean(opts?.isAlert);
    const spokenUserText = lastUserTranscriptRef.current;

    const tryReopenAfterCooldown = () => {
      const now = Date.now();
      const decision = decidePostTtsFollowUp({
        ttsCompleted: true,
        isAlert: isAlertCtx,
        isAlertTtsSpeaking: audioTaskManager.isAlertSpeaking(),
        musicPlaying: musicPlayingRef.current,
        isGoodbye: isGoodbyeTranscript(spokenUserText),
        userManuallyStoppedMic: userManuallyStoppedMicRef.current,
        initiatedByVoice: initiatedByVoiceRef.current,
        autoFollowUpRequested: autoFollowUp,
        assistantEnabled: assistantEnabledRef.current,
        micPaused: micPausedRef.current,
        isAssistantTabActive: isTabActiveRef.current,
        isAppForeground: isAppForegroundRef.current,
        isDocumentHidden: typeof document !== 'undefined' ? document.hidden : false,
        msSinceLastTtsCompleted:
          lastTtsCompletedAtRef.current > 0 ? now - lastTtsCompletedAtRef.current : 0,
      });

      if (decision.shouldReopenMic && !isActivelyListeningRef.current) {
        void startListeningWithAnimation({ continuousFollowUp: decision.skipTing });
        return;
      }

      if (decision.cooldownRemainingMs > 0) {
        clearFollowUpTimer();
        followUpTimerRef.current = window.setTimeout(async () => {
          followUpTimerRef.current = null;
          if (audioTaskManager.isAlertSpeaking()) {
            await audioTaskManager.waitUntilAlertTtsCompletes(4500);
          }
          const finalDecision = decidePostTtsFollowUp({
            ttsCompleted: true,
            isAlert: isAlertCtx,
            isAlertTtsSpeaking: audioTaskManager.isAlertSpeaking(),
            musicPlaying: musicPlayingRef.current,
            isGoodbye: isGoodbyeTranscript(spokenUserText),
            userManuallyStoppedMic: userManuallyStoppedMicRef.current,
            initiatedByVoice: initiatedByVoiceRef.current,
            autoFollowUpRequested: autoFollowUp,
            assistantEnabled: assistantEnabledRef.current,
            micPaused: micPausedRef.current,
            isAssistantTabActive: isTabActiveRef.current,
            isAppForeground: isAppForegroundRef.current,
            isDocumentHidden: typeof document !== 'undefined' ? document.hidden : false,
            msSinceLastTtsCompleted:
              lastTtsCompletedAtRef.current > 0
                ? Date.now() - lastTtsCompletedAtRef.current
                : VOICE_POST_TTS_ECHO_COOLDOWN_MS,
          });
          if (finalDecision.shouldReopenMic && !isActivelyListeningRef.current) {
            void startListeningWithAnimation({ continuousFollowUp: finalDecision.skipTing });
          }
        }, decision.cooldownRemainingMs + 20);
      }
    };

    setSpeakingGlow(true);
    onSpeakText(text, () => {
      setSpeakingGlow(false);
      lastTtsCompletedAtRef.current = Date.now();
      tryReopenAfterCooldown();
    });
    window.setTimeout(() => {
      setSpeakingGlow(false);
    }, Math.min(45000, Math.max(2500, text.length * 140)));
  };

  const buildOrderPayloadFromDraft = (
    draft: VoiceOrderDraft
  ): Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'> => {
    const remainingAmount = Math.max(
      0,
      draft.totalPrice + draft.shippingFee - draft.depositAmount
    );
    const matchedBank =
      VIETNAMESE_BANKS.find(
        (b) =>
          (draft.bankName &&
            stripAccentsLower(b.shortName).includes(stripAccentsLower(draft.bankName))) ||
          b.id === savedBank.bankId
      ) || VIETNAMESE_BANKS[0];

    const usesTransfer = draft.depositMethod === 'transfer' || draft.remainingMethod === 'transfer';

    return {
      customerName: draft.customerName || 'Khách mới',
      phone: draft.phone || '0900000000',
      address: draft.address || '',
      productName: draft.productName || 'Máy',
      productImage: draft.productImage,
      totalPrice: draft.totalPrice,
      depositAmount: draft.depositAmount,
      depositMethod: draft.depositMethod,
      shippingFee: draft.shippingFee,
      remainingAmount,
      remainingMethod: draft.remainingMethod,
      deliveryDate: draft.deliveryDate,
      bankId: usesTransfer ? matchedBank.id : undefined,
      bankName: usesTransfer ? draft.bankName || matchedBank.shortName : undefined,
      bankAccountNumber: usesTransfer ? draft.bankAccountNumber || savedBank.accountNumber : undefined,
      bankAccountOwner: usesTransfer ? draft.bankAccountOwner || savedBank.accountOwner : undefined,
      paymentDeposit:
        draft.depositAmount > 0
          ? draft.depositMethod === 'transfer'
            ? {
                method: 'transfer',
                amount: draft.depositAmount,
                bankName: draft.bankName || matchedBank.shortName,
                bankCode: matchedBank.code,
                bankLogo: matchedBank.logo,
                accountNumber: draft.bankAccountNumber || savedBank.accountNumber,
                accountName: draft.bankAccountOwner || savedBank.accountOwner,
              }
            : { method: 'cash', amount: draft.depositAmount }
          : undefined,
      paymentRemaining:
        remainingAmount > 0
          ? draft.remainingMethod === 'transfer'
            ? {
                method: 'transfer',
                amount: remainingAmount,
                bankName: draft.bankName || matchedBank.shortName,
                bankCode: matchedBank.code,
                bankLogo: matchedBank.logo,
                accountNumber: draft.bankAccountNumber || savedBank.accountNumber,
                accountName: draft.bankAccountOwner || savedBank.accountOwner,
              }
            : { method: 'cash', amount: remainingAmount }
          : undefined,
      warranty: draft.warranty,
      notes: draft.notes,
    };
  };

  const commitVoiceOrderDraft = (draft: VoiceOrderDraft, msgId?: string) => {
    const payload = buildOrderPayloadFromDraft(draft);
    const saved = onSaveVoiceOrder(payload);
    if (msgId) {
      setDismissedActions((p) => ({ ...p, [msgId]: true }));
    }
    setActiveOrderDraft(null);
    setDraftEditHint(false);

    const speech = `Đã lưu đơn cho ${saved.customerName} rồi anh, còn lại ${formatVNMoneySpeech(
      saved.remainingAmount
    )}, anh có muốn in phiếu hoặc lưu JPG không?`;

    onAddMessage({
      id: `msg-${Date.now()}-saved-ord`,
      role: 'assistant',
      text: `Đã lưu đơn #${saved.orderCode} cho ${saved.customerName} (${saved.productName}) — Tổng: ${formatVND(
        saved.totalPrice
      )}, Còn lại: ${formatVND(saved.remainingAmount)}.`,
      timestamp: new Date().toISOString(),
      savedOrderSummary: {
        orderId: saved.id,
        orderCode: saved.orderCode,
        customerName: saved.customerName,
        remainingAmount: saved.remainingAmount,
      },
    });
    if (settings.assistantReadAloud) speakAndGlow(speech);
  };

  const pushVoiceDraftPrompt = (draft: VoiceOrderDraft) => {
    setActiveOrderDraft(draft);

    if (draft.missingFields.length > 0 && (draft.totalPrice <= 0 || !draft.productName)) {
      const missingParts: string[] = [];
      if (!draft.customerName) missingParts.push('tên khách');
      if (!draft.productName) missingParts.push('tên máy');
      if (draft.totalPrice <= 0) missingParts.push('giá bao nhiêu');
      if (draft.depositAmount <= 0 && !draft.depositExplicitNone) missingParts.push('cọc bao nhiêu');

      const question = `Máy ${draft.productName || '...'} cho ${draft.customerName || 'khách'} — ${
        draft.totalPrice <= 0
          ? `giá bao nhiêu anh? ${draft.depositAmount <= 0 && !draft.depositExplicitNone ? 'Cọc bao nhiêu?' : ''}`
          : `anh bổ sung giúp em: ${missingParts.join(', ')} ạ.`
      }`;

      onAddMessage({
        id: `msg-${Date.now()}-draft-ask`,
        role: 'assistant',
        text: question.trim(),
        timestamp: new Date().toISOString(),
        pendingOrderDraft: draft,
      });
      if (settings.assistantReadAloud) speakAndGlow(question);
      return;
    }

    // Part 2 Habit Prompt: When deposit was omitted in voice command and commonDeposit is learned
    if (
      draft.missingFields.includes('depositAmount') &&
      !draft.depositExplicitNone &&
      draft.depositAmount <= 0 &&
      learnedHabits?.commonDeposit
    ) {
      const habitDep = learnedHabits.commonDeposit.amount;
      const askHabit = `Đơn hàng: ${draft.customerName || 'Khách mới'}, ${draft.productName}, giá ${formatVNMoneySpeech(
        draft.totalPrice
      )}. Anh cọc ${formatVNMoneySpeech(habitDep)} như mọi lần hả anh?`;
      onAddMessage({
        id: `msg-${Date.now()}-draft-habit`,
        role: 'assistant',
        text: `${askHabit}\n(Bấm nút "Cọc ${formatVND(habitDep)} như mọi lần" hoặc nói "Đúng" / nhập số tiền cọc khác)`,
        timestamp: new Date().toISOString(),
        pendingOrderDraft: draft,
      });
      if (settings.assistantReadAloud) speakAndGlow(askHabit);
      return;
    }

    const depText =
      draft.depositAmount > 0
        ? `cọc ${formatVNMoneySpeech(draft.depositAmount)}${
            draft.depositMethod === 'transfer' ? ' chuyển khoản' : ' tiền mặt'
          }`
        : 'không cọc';
    const spoken = `Đơn hàng: ${draft.customerName || 'Khách mới'}, ${draft.productName}, giá ${formatVNMoneySpeech(
      draft.totalPrice
    )}, ${depText}, giao ${formatDateVietnameseSpeech(draft.deliveryDate)}. Đúng không anh?`;

    onAddMessage({
      id: `msg-${Date.now()}-draft`,
      role: 'assistant',
      text: `Xác nhận tạo đơn hàng:\n• Khách: ${draft.customerName}${draft.phone ? ` (${draft.phone})` : ''}\n• Máy: ${draft.productName}\n• Tổng giá: ${formatVND(draft.totalPrice)} · ${draft.depositAmount > 0 ? `Cọc: ${formatVND(draft.depositAmount)}` : 'Không cọc'} · Giao: ${draft.deliveryDate}`,
      timestamp: new Date().toISOString(),
      pendingOrderDraft: draft,
    });
    if (settings.assistantReadAloud) speakAndGlow(spoken);
  };

  const handleSend = async (
    overrideText?: string,
    sendOpts?: { source?: 'voice' | 'text' }
  ) => {
    const text = (overrideText ?? input).trim();
    if (!text || loading || !settings.assistantEnabled) return;
    const dedupeSig = stripAccentsLower(text);
    if (inFlightSendKeyRef.current === dedupeSig) return;
    inFlightSendKeyRef.current = dedupeSig;
    clearFollowUpTimer();
    lastUserTranscriptRef.current = text;
    if (sendOpts?.source === 'voice') {
      initiatedByVoiceRef.current = true;
    } else if (sendOpts?.source === 'text') {
      initiatedByVoiceRef.current = false;
    }
    setInput('');
    try {

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };
    onAddMessage(userMsg);

    const lowerClean = stripAccentsLower(extractAfterWakeWord(text) || text);

    if (isGoodbyeTranscript(text)) {
      stopListening({ manual: true });
      setPendingLotteryChoice(null);
      const byeReply = 'Dạ vâng anh Lương, em tắt Micro nghỉ đây ạ. Khi nào cần anh cứ gọi hoặc chạm Mic nhé.';
      onAddMessage({
        id: `msg-${Date.now()}-bye`,
        role: 'assistant',
        text: byeReply,
        timestamp: new Date().toISOString(),
        actionSummary: 'Đã kết thúc phiên thoại',
      });
      if (settings.assistantReadAloud) speakAndGlow(byeReply, false);
      return;
    }

    // 0A. VIETNAM LOTTERY MULTI-TURN CONVERSATION FLOW (real /api/lottery/* data)
    const matchedPendingStation = pendingLotteryChoice
      ? pendingLotteryChoice.stations.find((st) => {
          const stNorm = stripAccentsLower(st.name);
          return lowerClean.includes(stNorm) || lowerClean === st.id.replace(/-/g, ' ');
        }) ||
        (() => {
          const slug = extractLotteryStationSlugOrQuery(text);
          return slug ? { id: slug, name: text.trim(), region: '', regionLabel: '' } : undefined;
        })()
      : undefined;

    if (
      pendingLotteryChoice &&
      /^(khong|ko|thoi|du roi|ngung|khong can|khong xem nua|het roi)$/i.test(lowerClean)
    ) {
      setPendingLotteryChoice(null);
      const stopLotMsg = 'Dạ vâng anh Lương, khi nào cần tra cứu kết quả xổ số anh cứ bảo em nhé.';
      onAddMessage({
        id: `msg-${Date.now()}-lot-stop`,
        role: 'assistant',
        text: stopLotMsg,
        timestamp: new Date().toISOString(),
        actionSummary: 'Kết thúc tra xổ số',
      });
      if (settings.assistantReadAloud) speakAndGlow(stopLotMsg, false);
      return;
    }

    if (isLotteryQuery(text) || matchedPendingStation) {
      setLoading(true);
      try {
        const directSlug = matchedPendingStation?.id || extractLotteryStationSlugOrQuery(text);
        if (!directSlug) {
          const schedRes = await fetch(resolveApiUrl('/api/lottery/schedule'));
          const schedData = (await schedRes.json()) as {
            ok?: boolean;
            weekdayLabel?: string;
            displayDate?: string;
            dateStr?: string;
            stations?: Array<{ id: string; name: string; region?: string; regionLabel?: string; drawTime?: string }>;
          };
          const stations = schedData.stations || [];
          if (schedRes.ok && stations.length > 0) {
            setPendingLotteryChoice({ stations });
            const mb = stations.filter((s) => (s.region || s.regionLabel) === 'Miền Bắc').map((s) => s.name);
            const mt = stations.filter((s) => (s.region || s.regionLabel) === 'Miền Trung').map((s) => s.name);
            const mn = stations.filter((s) => (s.region || s.regionLabel) === 'Miền Nam').map((s) => s.name);
            const parts: string[] = [];
            if (mn.length) parts.push(`Miền Nam: ${mn.join(', ')}`);
            if (mt.length) parts.push(`Miền Trung: ${mt.join(', ')}`);
            if (mb.length) parts.push(`Miền Bắc: ${mb.join(', ')}`);
            const dateLabel = schedData.displayDate || schedData.dateStr || '';
            const msgText = `Hôm nay ${schedData.weekdayLabel || ''} (${dateLabel}) có các đài mở thưởng:\n• ${parts.join('\n• ')}\nAnh muốn em đọc đài nào ạ?`;
            const spokenText = `Hôm nay ${schedData.weekdayLabel || ''} có các đài ${stations.map((s) => s.name).join(', ')}. Anh muốn em đọc đài nào ạ?`;
            onAddMessage({
              id: `msg-${Date.now()}-lot-sched`,
              role: 'assistant',
              text: msgText,
              timestamp: new Date().toISOString(),
              lotteryStations: stations,
              actionSummary: 'Lịch mở thưởng xổ số hôm nay',
            });
            if (settings.assistantReadAloud) speakAndGlow(spokenText, true);
          } else {
            const failTxt = 'Chưa lấy được lịch mở thưởng xổ số lúc này, anh kiểm tra lại mạng nhé.';
            onAddMessage({
              id: `msg-${Date.now()}-lot-err`,
              role: 'assistant',
              text: failTxt,
              timestamp: new Date().toISOString(),
            });
            if (settings.assistantReadAloud) speakAndGlow(failTxt, false);
          }
          return;
        }

        const res = await fetch(
          resolveApiUrl(`/api/lottery/results?station=${encodeURIComponent(directSlug)}`)
        );
        const lotData = (await res.json()) as {
          ok?: boolean;
          status?: LotteryResultPayload['status'];
          station?: { id: string; name: string; region?: string; regionLabel?: string; drawTime?: string };
          displayDate?: string;
          drawDate?: string;
          latestAvailableDate?: string;
          prizes?: Array<{ label: string; numbers: string[] }>;
          sourceName?: string;
          sourceUrl?: string;
          message?: string;
          todayStations?: Array<{ id: string; name: string; region?: string; regionLabel?: string; drawTime?: string }>;
        };
        if (lotData.todayStations && lotData.todayStations.length > 0) {
          setPendingLotteryChoice({ stations: lotData.todayStations });
        }
        const resolvedPrizes = lotData.prizes || [];
        const resolvedDrawDate = lotData.displayDate || lotData.drawDate || lotData.latestAvailableDate || '';
        const resolvedRegion = lotData.station?.regionLabel || lotData.station?.region || matchedPendingStation?.regionLabel || matchedPendingStation?.region || '';
        const resolvedStationName = lotData.station?.name || matchedPendingStation?.name || directSlug;
        const payload: LotteryResultPayload = {
          ok: lotData.ok,
          status: lotData.status || 'source_unavailable',
          station: lotData.station,
          stationName: resolvedStationName,
          region: resolvedRegion,
          displayDate: resolvedDrawDate,
          drawDate: resolvedDrawDate,
          prizes: resolvedPrizes,
          sourceName: lotData.sourceName || 'xskt.com.vn',
          sourceUrl: lotData.sourceUrl,
          message: lotData.message || '',
        };

        if (payload.status === 'available' && resolvedPrizes.length > 0) {
          const orderedForSpeech = [...resolvedPrizes].reverse();
          const spokenPrizes = orderedForSpeech
            .map((p) => `${p.label}: ${p.numbers.join(', ')}`)
            .join('. ');
          const chatText = `Kết quả xổ số ${resolvedStationName}${resolvedDrawDate ? ` (${resolvedDrawDate})` : ''} từ ${payload.sourceName}:\nAnh có muốn xem thêm đài khác không ạ?`;
          const speechText = `Kết quả xổ số đài ${resolvedStationName} ${resolvedDrawDate}. ${spokenPrizes}. Anh có muốn xem thêm đài khác không ạ?`;
          onAddMessage({
            id: `msg-${Date.now()}-lot-res`,
            role: 'assistant',
            text: chatText,
            timestamp: new Date().toISOString(),
            lotteryResult: payload,
            lotteryStations: lotData.todayStations,
            actionSummary: `KQXS ${resolvedStationName}`,
          });
          if (settings.assistantReadAloud) speakAndGlow(speechText, true);
        } else {
          const honestMsg =
            payload.message ||
            `Hiện chưa có kết quả chính thức cho đài ${resolvedStationName}. Anh có muốn xem đài khác không ạ?`;
          onAddMessage({
            id: `msg-${Date.now()}-lot-wait`,
            role: 'assistant',
            text: honestMsg,
            timestamp: new Date().toISOString(),
            lotteryResult: payload,
            lotteryStations: lotData.todayStations,
            actionSummary: `Tra cứu ${resolvedStationName}`,
          });
          if (settings.assistantReadAloud) speakAndGlow(honestMsg, Boolean(lotData.todayStations?.length));
        }
      } catch {
        const netMsg = 'Không kết nối được nguồn xổ số lúc này. Anh kiểm tra lại Internet giúp em nhé.';
        onAddMessage({
          id: `msg-${Date.now()}-lot-neterr`,
          role: 'assistant',
          text: netMsg,
          timestamp: new Date().toISOString(),
        });
        if (settings.assistantReadAloud) speakAndGlow(netMsg, false);
      } finally {
        setLoading(false);
      }
      return;
    }

    // Pre-detect high-priority deterministic intents so commands like
    // "Mở bài hát Không Môn Đăng Hộ Đối", clock, weather, notifications, or opening apps
    // are NEVER swallowed into an open VoiceOrderDraft or misrouted as order edits.
    const localIntent = detectLocalIntent(text, customers);
    const isHighPriorityNonOrderIntent = Boolean(
      localIntent &&
        (localIntent.kind === 'play_music' ||
          localIntent.kind === 'play_movie' ||
          localIntent.kind === 'media_control' ||
          localIntent.kind === 'time_date_tet' ||
          localIntent.kind === 'weather_query' ||
          localIntent.kind === 'open_app' ||
          localIntent.kind === 'read_today_notifications' ||
          localIntent.kind === 'stop_notification_reading' ||
          localIntent.kind === 'call_contact' ||
          localIntent.kind === 'send_message')
    );

    // 0. CUSTOMER INQUIRY FOLLOW-UP COMMANDS ("Chốt đơn" / "Chưa chốt" / recall pending inquiry)
    if (!isHighPriorityNonOrderIntent) {
      const isNotClosedReply =
        lowerClean === 'chua chot' ||
        lowerClean === 'chua' ||
        lowerClean.includes('chua chot don') ||
        lowerClean.includes('khach chua chot');
      if (isNotClosedReply && !activeOrderDraft) {
        const latestInq = getLatestActiveInquiry(true);
        if (latestInq) {
          updateCustomerInquiryStatus(latestInq.id, 'pending');
          const pendingTxt = `Dạ em đã ghi nhận khách ${latestInq.sender} hỏi ${latestInq.detectedProduct} là chưa chốt, chưa tạo đơn. Em vẫn giữ lại thông tin này, khi nào chốt anh cứ nói "Chốt đơn" hoặc "Tạo đơn cho khách ${latestInq.sender}" nhé.`;
          onAddMessage({
            id: `msg-${Date.now()}-inq-pending`,
            role: 'assistant',
            text: pendingTxt,
            timestamp: new Date().toISOString(),
            actionSummary: `Giữ thông tin hỏi giá: ${latestInq.sender}`,
          });
          if (settings.assistantReadAloud) speakAndGlow(pendingTxt, false);
          return;
        }
      }

      const isRecallInquiry =
        lowerClean.includes('khach nao moi hoi') ||
        lowerClean.includes('khach nao chua chot') ||
        lowerClean.includes('khach hoi gia');
      if (isRecallInquiry) {
        const latestInq = getLatestActiveInquiry(true);
        const recallTxt = latestInq
          ? `Gần nhất có khách ${latestInq.sender} (${latestInq.appName}) hỏi "${latestInq.detectedProduct}" lúc ${new Date(latestInq.receivedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}: "${latestInq.message}". Trạng thái: ${latestInq.status === 'pending' ? 'chưa chốt' : 'đang chờ xác nhận'}. Anh có muốn tạo đơn không?`
          : 'Hiện chưa có tin nhắn khách hỏi giá nào đang chờ chốt anh Lương nhé.';
        onAddMessage({
          id: `msg-${Date.now()}-inq-recall`,
          role: 'assistant',
          text: recallTxt,
          timestamp: new Date().toISOString(),
          actionSummary: 'Nhắc lại khách hỏi giá',
        });
        if (settings.assistantReadAloud) speakAndGlow(recallTxt, false);
        return;
      }

      const isQuickCloseInquiry =
        !activeOrderDraft &&
        (lowerClean === 'chot don' ||
          lowerClean === 'chot roi' ||
          lowerClean === 'da chot' ||
          lowerClean === 'chot don luon' ||
          lowerClean === 'tao don luon' ||
          lowerClean === 'chot');
      if (isQuickCloseInquiry) {
        const latestInq = getLatestActiveInquiry(true);
        if (latestInq) {
          const matched = matchCustomersByName(latestInq.sender, customers);
          const pool = matched.exact.length > 0 ? matched.exact : matched.partial;
          if (pool.length > 1) {
            const choices = pool
              .slice(0, 4)
              .map((c, i) => `${i + 1}. ${c.name}${c.phone ? ` (${c.phone})` : ''}`)
              .join('\n');
            const askTxt = `Trong danh bạ có ${pool.length} khách trùng tên gần với "${latestInq.sender}":\n${choices}\nAnh muốn tạo đơn cho khách nào? (Em chưa tự gửi tin nhắn cho khách.)`;
            onAddMessage({
              id: `msg-${Date.now()}-inq-disambig`,
              role: 'assistant',
              text: askTxt,
              timestamp: new Date().toISOString(),
              actionSummary: 'Cần chọn đúng khách hàng',
            });
            if (settings.assistantReadAloud) {
              speakAndGlow(
                `Trong danh bạ có ${pool.length} khách gần tên ${latestInq.sender}. Anh cho em biết tạo đơn cho khách nào kèm số điện thoại nhé.`,
                false
              );
            }
            return;
          }
          const single = pool[0];
          const draft: VoiceOrderDraft = {
            id: `draft-${Date.now()}`,
            customerName: single ? single.name : latestInq.sender,
            phone: single?.phone || '',
            address: single?.address || '',
            productName: latestInq.detectedProduct !== 'sản phẩm' ? latestInq.detectedProduct : '',
            totalPrice: 0,
            depositAmount: 0,
            depositExplicitNone: false,
            depositMethod: 'cash',
            remainingMethod: 'cash',
            shippingFee: 0,
            deliveryDate: new Date().toISOString().slice(0, 10),
            bankName: savedBank.bankName,
            bankAccountNumber: savedBank.accountNumber,
            bankAccountOwner: savedBank.accountOwner,
            notes: `Từ tin nhắn ${latestInq.appName}: ${latestInq.message}`,
            missingFields: [
              ...(latestInq.detectedProduct === 'sản phẩm' ? (['productName'] as const) : []),
              'totalPrice',
              'depositAmount',
            ],
          };
          updateCustomerInquiryStatus(latestInq.id, 'converted', {
            id: single?.id,
            name: single?.name || latestInq.sender,
          });
          pushVoiceDraftPrompt(draft);
          return;
        }
      }
    }

    // 1. MULTI-TURN VOICE ORDER DRAFT HANDLING (skipped when user gives a clear music/clock/weather/app command)
    if (activeOrderDraft && !isHighPriorityNonOrderIntent) {
      if (
        lowerClean === 'huy' ||
        lowerClean === 'huy don' ||
        lowerClean.includes('huy tao don')
      ) {
        setActiveOrderDraft(null);
        setDraftEditHint(false);
        const cancelTxt = 'Đã hủy đơn nháp anh Lương nhé.';
        onAddMessage({
          id: `msg-${Date.now()}-cancel`,
          role: 'assistant',
          text: cancelTxt,
          timestamp: new Date().toISOString(),
        });
        if (settings.assistantReadAloud) speakAndGlow(cancelTxt);
        return;
      }

      if (
        activeOrderDraft.missingFields.includes('depositAmount') &&
        learnedHabits?.commonDeposit &&
        (lowerClean === 'dung' ||
          lowerClean === 'dung roi' ||
          lowerClean === 'co' ||
          lowerClean === 'ok' ||
          lowerClean.includes('nhu moi lan')) &&
        activeOrderDraft.totalPrice > 0 &&
        activeOrderDraft.productName
      ) {
        const applied: VoiceOrderDraft = {
          ...activeOrderDraft,
          depositAmount: learnedHabits.commonDeposit.amount,
          missingFields: activeOrderDraft.missingFields.filter((f) => f !== 'depositAmount'),
        };
        pushVoiceDraftPrompt(applied);
        return;
      }

      if (
        (lowerClean === 'dung' ||
          lowerClean === 'dung roi' ||
          lowerClean === 'ok' ||
          lowerClean === 'luu' ||
          lowerClean === 'luu don' ||
          lowerClean === 'dung luu don') &&
        activeOrderDraft.totalPrice > 0 &&
        activeOrderDraft.productName
      ) {
        commitVoiceOrderDraft(activeOrderDraft);
        return;
      }

      const editRes = applyVoiceDraftEdit(text, activeOrderDraft, customers, inventory);
      if (editRes) {
        setDraftEditHint(false);
        onAddMessage({
          id: `msg-${Date.now()}-draft-edit`,
          role: 'assistant',
          text: `${editRes.summary}. Anh kiểm tra lại thông tin mới bên dưới:`,
          timestamp: new Date().toISOString(),
          pendingOrderDraft: editRes.updated,
        });
        setActiveOrderDraft(editRes.updated);
        if (settings.assistantReadAloud) {
          speakAndGlow(`${editRes.summary}, đúng chưa anh?`);
        }
        return;
      }

      if (activeOrderDraft.missingFields.length > 0 || draftEditHint) {
        const merged = parseVoiceOrderDraft(text, customers, inventory, savedBank, activeOrderDraft);
        if (merged) {
          setDraftEditHint(false);
          pushVoiceDraftPrompt(merged);
          return;
        }
      }
    }

    if (!isHighPriorityNonOrderIntent && isVoiceOrderCreationCommand(text)) {
      // Check "tạo đơn cho khách xxx" against saved customers (disambiguate duplicates) & prior inquiry context
      const namedMatch = text.match(/(?:tạo đơn|lên đơn|đặt đơn|chốt đơn)\s+(?:cho\s+)?(?:khách(?:\s+hàng)?\s+)?([^\d,.;]{2,40})/i);
      const queriedName = namedMatch?.[1]
        ?.replace(/\b(máy|mua|lấy|đặt|giá|cọc|triệu|tr|ngàn|k|nhé|nha|giúp|giùm|em|anh)\b.*$/i, '')
        .trim();
      if (queriedName && queriedName.length >= 2) {
        const hits = matchCustomersByName(queriedName, customers);
        const pool = hits.exact.length > 0 ? hits.exact : hits.partial;
        if (pool.length > 1) {
          const listStr = pool
            .slice(0, 4)
            .map((c, i) => `${i + 1}. ${c.name}${c.phone ? ` (${c.phone})` : ''}`)
            .join('\n');
          const disambigMsg = `Có ${pool.length} khách phù hợp với "${queriedName}":\n${listStr}\nAnh cho em biết tên đầy đủ hoặc số điện thoại để tránh nhầm đơn nhé.`;
          onAddMessage({
            id: `msg-${Date.now()}-cust-dup`,
            role: 'assistant',
            text: disambigMsg,
            timestamp: new Date().toISOString(),
            actionSummary: 'Xác nhận khách hàng trùng tên',
          });
          if (settings.assistantReadAloud) {
            speakAndGlow(`Có ${pool.length} khách tên ${queriedName}, anh chọn đúng khách giúp em nhé.`, false);
          }
          return;
        }
      }

      const parsedDraft = parseVoiceOrderDraft(text, customers, inventory, savedBank, null);
      if (parsedDraft) {
        const priorInq = findInquiryByCustomerName(parsedDraft.customerName || queriedName || '');
        if (priorInq) {
          if (!parsedDraft.productName && priorInq.detectedProduct !== 'sản phẩm') {
            parsedDraft.productName = priorInq.detectedProduct;
            parsedDraft.missingFields = parsedDraft.missingFields.filter((f) => f !== 'productName');
          }
          if (!parsedDraft.notes) {
            parsedDraft.notes = `Từ tin nhắn ${priorInq.appName}: ${priorInq.message}`;
          }
          updateCustomerInquiryStatus(priorInq.id, 'converted', {
            name: parsedDraft.customerName || priorInq.sender,
          });
        }
        pushVoiceDraftPrompt(parsedDraft);
        return;
      }
    }

    // Helper: dispatch structured browser action directly to embedded AssistantMiniBrowser (auto-switches to Tab Web)
    const runAssistantBrowserAction = (action: BrowserAction) => {
      if (action.type !== 'close_browser') {
        setShowMiniBrowser(true);
        onNavigateTab('web');
      } else {
        setShowMiniBrowser(false);
      }
      const outcome = miniBrowserRef.current?.dispatchAction(action);
      if (!outcome && action.type !== 'close_browser') {
        window.setTimeout(() => {
          miniBrowserRef.current?.dispatchAction(action);
        }, 70);
      }
      const replyText = outcome?.ok === false && outcome.message ? outcome.message : action.speechReply;
      onAddMessage({
        id: `msg-${Date.now()}-browser`,
        role: 'assistant',
        text: replyText,
        timestamp: new Date().toISOString(),
        actionSummary: action.actionLabel,
      });
      if (settings.assistantReadAloud) {
        speakAndGlow(replyText, false);
      }
    };

    const browserCtxSnapshot = miniBrowserRef.current?.getContext() || {
      isOpen: showMiniBrowser,
      currentQuery: '',
      currentSource: 'all' as const,
      customSources: undefined,
    };

    // When the embedded mini browser is open, allow natural follow-up AI controls without hijacking deterministic non-shopping intents
    if (showMiniBrowser && (!localIntent || localIntent.kind === 'shopping')) {
      const followUpAction = parseAssistantBrowserAction(text, {
        browserOpen: true,
        currentQuery: browserCtxSnapshot.currentQuery,
        currentSource: browserCtxSnapshot.currentSource,
        customSources: browserCtxSnapshot.customSources,
      });
      if (followUpAction) {
        runAssistantBrowserAction(followUpAction);
        return;
      }
    }

    // Dispatch deterministic localIntent computed above (high-priority intents already bypassed activeOrderDraft)

    if (localIntent?.kind === 'time_date_tet') {
      onAddMessage({
        id: `msg-${Date.now()}-clock`,
        role: 'assistant',
        text: localIntent.reply,
        timestamp: new Date().toISOString(),
        actionSummary: 'Đồng hồ & lịch thực tế',
      });
      if (settings.assistantReadAloud) speakAndGlow(localIntent.reply, false);
      return;
    }

    // Part 4: Read Today's Notification History chronologically + sum bank transfers
    if (localIntent?.kind === 'read_today_notifications') {
      const todayIso = new Date().toISOString().slice(0, 10);
      const todayItems = [...notifications]
        .filter((n) => n.timestamp.slice(0, 10) === todayIso)
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

      if (todayItems.length === 0) {
        const emptyMsg = 'Hôm nay chưa có thông báo mới nào anh Lương nhé.';
        onAddMessage({
          id: `msg-${Date.now()}-todaynotif`,
          role: 'assistant',
          text: emptyMsg,
          timestamp: new Date().toISOString(),
        });
        if (settings.assistantReadAloud) speakAndGlow(emptyMsg);
        return;
      }

      const totalBankIn = todayItems.reduce((sum, n) => {
        const parsedTx = parseIncomingTransferNotification(n, customers);
        return sum + (parsedTx && parsedTx.source === 'bank' ? parsedTx.amount : 0);
      }, 0);

      const spokenList = todayItems
        .map((n, idx) => {
          const timeStr = new Date(n.timestamp).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
          });
          return `Thông báo ${idx + 1}, lúc ${timeStr}, từ ${n.appName}, ${n.sender}: ${n.message}.`;
        })
        .join(' ');
      const totalSpeech =
        totalBankIn > 0
          ? ` Tổng tiền chuyển khoản nhận được hôm nay là ${formatVNMoneySpeech(totalBankIn)}.`
          : '';
      const fullSpeech = `Hôm nay anh có ${todayItems.length} thông báo. ${spokenList}${totalSpeech}`;

      onAddMessage({
        id: `msg-${Date.now()}-todaynotif`,
        role: 'assistant',
        text: `Tổng hợp ${todayItems.length} thông báo hôm nay${totalBankIn > 0 ? ` · Tổng tiền CK nhận: ${formatVND(totalBankIn)}` : ''}:`,
        timestamp: new Date().toISOString(),
        todayNotificationsSummary: {
          items: todayItems,
          totalBankIn,
        },
      });
      if (settings.assistantReadAloud) speakAndGlow(fullSpeech);
      return;
    }

    // Part 6: Tab Navigation
    if (localIntent?.kind === 'navigate_tab') {
      const reply = `Đang mở tab ${localIntent.label} cho anh Lương.`;
      onNavigateTab(localIntent.tab);
      onAddMessage({
        id: `msg-${Date.now()}-nav`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        actionSummary: `Đã chuyển sang ${localIntent.label}`,
      });
      if (settings.assistantReadAloud) speakAndGlow(reply);
      return;
    }

    // Part 6: Search Customer Orders
    if (localIntent?.kind === 'search_orders') {
      const q = stripAccentsLower(localIntent.customerQuery).replace(/^(anh|chi|chu|bac|em|co)\s+/i, '');
      const matched = orders.filter(
        (o) =>
          stripAccentsLower(o.customerName).includes(q) ||
          stripAccentsLower(o.orderCode).includes(q) ||
          o.phone.includes(q)
      );
      const reply =
        matched.length > 0
          ? `Tìm thấy ${matched.length} đơn hàng của "${localIntent.customerQuery}":`
          : `Không tìm thấy đơn hàng nào của "${localIntent.customerQuery}".`;
      onAddMessage({
        id: `msg-${Date.now()}-findord`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        matchingOrders: matched.slice(0, 6),
      });
      if (settings.assistantReadAloud) speakAndGlow(reply);
      return;
    }

    // Part 6: Delete Order with explicit confirmation
    if (localIntent?.kind === 'delete_order_request') {
      const q = stripAccentsLower(localIntent.customerQuery).replace(/^(anh|chi|chu|bac|em|co)\s+/i, '');
      const target = orders.find(
        (o) =>
          stripAccentsLower(o.customerName).includes(q) ||
          stripAccentsLower(o.orderCode).includes(q)
      );
      if (!target) {
        const notFound = `Không tìm thấy đơn hàng nào khớp với "${localIntent.customerQuery}" để xóa.`;
        onAddMessage({
          id: `msg-${Date.now()}-delnf`,
          role: 'assistant',
          text: notFound,
          timestamp: new Date().toISOString(),
        });
        if (settings.assistantReadAloud) speakAndGlow(notFound);
        return;
      }
      const ask = `Anh có chắc chắn muốn xóa đơn #${target.orderCode} của ${target.customerName} (${target.productName}) không?`;
      onAddMessage({
        id: `msg-${Date.now()}-delconfirm`,
        role: 'assistant',
        text: ask,
        timestamp: new Date().toISOString(),
        pendingDeleteOrder: {
          orderId: target.id,
          orderCode: target.orderCode,
          customerName: target.customerName,
          productName: target.productName,
        },
      });
      if (settings.assistantReadAloud) speakAndGlow(ask);
      return;
    }

    // Part 6: Offline Instant Business Q&A (Revenue, Stock, Debt, Customer Purchase Count)
    if (localIntent?.kind === 'business_qa') {
      const answer = generateOfflineAssistantReply(text, { orders, customers, inventory });
      onAddMessage({
        id: `msg-${Date.now()}-bqa`,
        role: 'assistant',
        text: answer,
        timestamp: new Date().toISOString(),
        actionSummary: 'Dữ liệu thực tế cửa hàng VĨ LƯƠNG BUSINESS',
      });
      if (settings.assistantReadAloud) speakAndGlow(answer, true);
      return;
    }

    if (localIntent?.kind === 'stop_notification_reading') {
      audioTaskManager.cancelNotificationReading(true);
      const reply = 'Đã dừng đọc thông báo.';
      showFloatingToast({ severity: 'info', message: reply });
      onAddMessage({
        id: `msg-${Date.now()}-stopnotif`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        actionSummary: 'Đã dừng đọc thông báo',
      });
      return;
    }

    if (localIntent?.kind === 'media_control') {
      let reply = '';
      switch (localIntent.action) {
        case 'pause':
          reply = pauseMedia(true)
            ? 'Đã tạm dừng phát media.'
            : 'Hiện không có bài nhạc hoặc phim nào đang phát.';
          break;
        case 'resume':
          reply = resumeMedia(true)
            ? 'Đã tiếp tục phát.'
            : 'Hiện chưa có bài nhạc hoặc phim nào để tiếp tục.';
          break;
        case 'next': {
          const item = nextTrack();
          reply = item
            ? `Đang chuyển sang: ${item.title}.`
            : 'Danh sách hiện tại chỉ có 1 mục, chưa có bài tiếp theo.';
          break;
        }
        case 'prev': {
          const item = prevTrack();
          reply = item
            ? `Đang quay lại: ${item.title}.`
            : 'Danh sách hiện tại chỉ có 1 mục, chưa có bài trước đó.';
          break;
        }
        case 'stop':
          stopMusicCompletely();
          reply = 'Đã tắt trình phát media.';
          break;
        case 'open_youtube': {
          const opened = await openCurrentInExternal('youtube');
          reply = opened
            ? 'Đang mở nội dung hiện tại bằng YouTube.'
            : 'Chưa có nội dung nào trong trình phát để mở trên YouTube.';
          break;
        }
        case 'volume_up': {
          const nextVol = audioTaskManager.adjustUserMediaVolume(15);
          onUpdateSettings({ mediaVolume: nextVol });
          reply = `Đã tăng âm lượng nhạc lên ${nextVol}%.`;
          break;
        }
        case 'volume_down': {
          const nextVol = audioTaskManager.adjustUserMediaVolume(-15);
          onUpdateSettings({ mediaVolume: nextVol });
          reply = `Đã giảm âm lượng nhạc xuống ${nextVol}%.`;
          break;
        }
        case 'volume_set': {
          const nextVol = audioTaskManager.setUserMediaVolume(localIntent.volumeValue ?? 75);
          onUpdateSettings({ mediaVolume: nextVol });
          reply = `Đã đặt âm lượng nhạc ở mức ${nextVol}%.`;
          break;
        }
      }
      showFloatingToast({ severity: 'info', message: reply });
      onAddMessage({
        id: `msg-${Date.now()}-mediactrl`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        actionSummary: reply,
      });
      if (settings.assistantReadAloud && localIntent.action !== 'resume') {
        speakAndGlow(reply, false);
      }
      return;
    }

    if (localIntent?.kind === 'play_movie' || localIntent?.kind === 'search_media') {
      setLoading(true);
      try {
        const mediaKind = localIntent.kind === 'play_movie' ? 'movie' : localIntent.mediaKind;
        if (mediaKind === 'movie') {
          onNavigateTab('web');
        }
        const isSearchOnly =
          localIntent.kind === 'search_media' ? Boolean(localIntent.searchOnly) : false;
        const outcome = await triggerPlayMusic(localIntent.query, '', mediaKind, isSearchOnly);
        onAddMessage({
          id: `msg-${Date.now()}-media`,
          role: 'assistant',
          text: outcome.chatReply,
          timestamp: new Date().toISOString(),
          music: outcome.track
            ? {
                title: outcome.track.title,
                artist: outcome.track.artist,
                videoId: outcome.track.youtubeVideoId,
              }
            : undefined,
          actionSummary:
            outcome.status === 'playing_in_app'
              ? `${outcome.track?.sourceLabel || 'Đang mở'}: ${outcome.track?.title}`
              : `Mở kết quả tìm kiếm: ${localIntent.query}`,
        });
        if (settings.assistantReadAloud) {
          speakAndGlow(outcome.spokenReply, false);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (localIntent?.kind === 'stop_music') {
      stopMusicCompletely();
      const reply = 'Đã dừng phát nhạc theo yêu cầu của anh Lương.';
      showFloatingToast({ severity: 'info', message: reply });
      onAddMessage({
        id: `msg-${Date.now()}-stopmusic`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        actionSummary: 'Đã tắt nhạc',
      });
      if (settings.assistantReadAloud) speakAndGlow(reply, false);
      return;
    }

    if (localIntent?.kind === 'weather_query') {
      setLoading(true);
      try {
        const rawNorm = stripAccentsLower(localIntent.rawQuery || '');
        const userNamedOtherPlace =
          rawNorm.includes('ha noi') ||
          rawNorm.includes('da nang') ||
          rawNorm.includes('da lat') ||
          rawNorm.includes('can tho') ||
          rawNorm.includes('hai phong') ||
          rawNorm.includes('nha trang') ||
          rawNorm.includes('vung tau') ||
          rawNorm.includes('hue') ||
          rawNorm.includes('phu quoc') ||
          rawNorm.includes('binh duong') ||
          rawNorm.includes('dong nai') ||
          /\b(o|tai)\s+(quan|huyen|phuong|xa|thanh pho|tp|tinh)\s+/.test(rawNorm);

        let gpsCoords: { lat: number; lon: number } | undefined;
        if (!userNamedOtherPlace && typeof navigator !== 'undefined' && navigator.geolocation) {
          try {
            const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                timeout: 3200,
                maximumAge: 300000,
                enableHighAccuracy: false,
              })
            );
            gpsCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          } catch {
            // Fall back smoothly to manual location setting or detected label
          }
        }
        const preferredLabel = userNamedOtherPlace
          ? localIntent.locationLabel
          : settings.manualWeatherLocation?.trim() || localIntent.locationLabel;
        const weatherReply = await fetchLiveWeatherVietnam(
          preferredLabel,
          localIntent.rawQuery,
          gpsCoords
        );
        onAddMessage({
          id: `msg-${Date.now()}-w`,
          role: 'assistant',
          text: weatherReply,
          timestamp: new Date().toISOString(),
          actionSummary: 'Thời tiết trực tiếp',
        });
        if (settings.assistantEnabled && settings.assistantReadAloud) {
          speakAndGlow(weatherReply, false);
        }
      } catch (err: unknown) {
        const errMsg =
          err instanceof Error && err.message
            ? `Không lấy được dữ liệu thời tiết lúc này: ${err.message}. Anh kiểm tra lại mạng hoặc OpenWeather Key trong Cài đặt nhé.`
            : 'Không lấy được dữ liệu thời tiết lúc này. Anh kiểm tra lại kết nối mạng nhé.';
        onAddMessage({
          id: `msg-${Date.now()}-werr`,
          role: 'assistant',
          text: errMsg,
          timestamp: new Date().toISOString(),
          actionSummary: 'Lỗi tải thời tiết',
        });
        if (settings.assistantEnabled && settings.assistantReadAloud) {
          speakAndGlow(errMsg, false);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (localIntent?.kind === 'open_app') {
      const appRes = await nativeOpenApp(localIntent.appName);
      const reply = appRes.note;
      onAddMessage({
        id: `msg-${Date.now()}-app`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        actionSummary: reply,
      });
      if (settings.assistantReadAloud) speakAndGlow(reply);
      return;
    }

    if (localIntent?.kind === 'send_message') {
      const reply = `Em đã soạn tin nhắn cho ${localIntent.contactName}. Anh kiểm tra rồi bấm Gửi nhé:`;
      onAddMessage({
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        pendingMessage: {
          contactName: localIntent.contactName,
          phone: localIntent.phone,
          channel: localIntent.channel,
          text: localIntent.messageText,
        },
      });
      if (settings.assistantReadAloud) speakAndGlow(reply);
      return;
    }

    if (localIntent?.kind === 'call_contact') {
      const reply = localIntent.phone
        ? `Đã tìm thấy ${localIntent.contactName} (${localIntent.phone}). Bấm Gọi để kết nối ngay:`
        : `Chưa thấy số của ${localIntent.contactName} trong danh bạ. Anh nhập số bên dưới để gọi nhé:`;
      onAddMessage({
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        text: reply,
        timestamp: new Date().toISOString(),
        pendingCall: {
          contactName: localIntent.contactName,
          phone: localIntent.phone,
        },
      });
      if (settings.assistantReadAloud) speakAndGlow(reply);
      return;
    }

    if (localIntent?.kind === 'maps_directions') {
      setLoading(true);
      try {
        const gps = await getQuickGpsForMaps(3000);
        const destEnc = encodeURIComponent(localIntent.destination);
        const embedUrl = buildOsmEmbedUrl(gps.coords);
        const externalUrl = gps.coords
          ? `https://www.google.com/maps/dir/?api=1&origin=${gps.coords.lat},${gps.coords.lon}&destination=${destEnc}`
          : localIntent.mapsUrl;
        const deepLinkUrl = gps.coords
          ? `comgooglemaps://?saddr=${gps.coords.lat},${gps.coords.lon}&daddr=${destEnc}`
          : `comgooglemaps://?daddr=${destEnc}`;
        const reply = `Đã chuẩn bị chỉ đường tới ${localIntent.destination}${gps.coords ? ' từ vị trí GPS hiện tại' : ''}. Anh bấm nút bên dưới để mở Google Maps hoặc xem bản đồ nhé:`;
        setActiveEmbed({
          type: 'maps_directions',
          title: `Chỉ đường tới ${localIntent.destination}`,
          embedUrl,
          externalUrl,
          deepLinkUrl,
          expanded: true,
          gpsCoords: gps.coords,
          gpsStatusNote: gps.note,
        });
        onAddMessage({
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          text: reply,
          timestamp: new Date().toISOString(),
          embedType: 'maps_directions',
          embedUrl,
          embedDestination: localIntent.destination,
          webQuery: localIntent.destination,
        });
        if (settings.assistantReadAloud) speakAndGlow(reply);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (localIntent?.kind === 'maps_search') {
      setLoading(true);
      try {
        const [connected, gps] = await Promise.all([
          isNetworkConnected(),
          getQuickGpsForMaps(2500),
        ]);
        const osmPlaces = connected
          ? await searchOpenStreetMapPlaces(localIntent.query)
          : [];
        const cards = buildPlaceCardsFromQuery(localIntent.query, osmPlaces);
        const qEnc = encodeURIComponent(localIntent.query);
        const embedUrl = buildOsmEmbedUrl(gps.coords);
        const externalUrl = gps.coords
          ? `https://www.google.com/maps/search/?api=1&query=${qEnc}`
          : localIntent.mapsUrl;
        const deepLinkUrl = gps.coords
          ? `geo:${gps.coords.lat},${gps.coords.lon}?q=${qEnc}`
          : `geo:0,0?q=${qEnc}`;
        const reply = `Dưới đây là kết quả gợi ý cho "${localIntent.query}"${gps.coords ? ' quanh vị trí GPS của anh' : ''}:`;
        setActiveEmbed({
          type: 'maps_search',
          title: `Kết quả: ${localIntent.query}`,
          embedUrl,
          externalUrl,
          deepLinkUrl,
          placeCards: cards,
          expanded: true,
          gpsCoords: gps.coords,
          gpsStatusNote: gps.note,
        });
        onAddMessage({
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          text: reply,
          timestamp: new Date().toISOString(),
          embedType: 'maps_search',
          placeCards: cards,
          places: osmPlaces,
          webQuery: localIntent.query,
          actionSummary: 'Gợi ý địa điểm trực tiếp trong chat',
        });
        if (settings.assistantReadAloud) speakAndGlow(reply);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (localIntent?.kind === 'shopping') {
      const parsedShop = parseAssistantBrowserAction(text, {
        browserOpen: showMiniBrowser,
        currentQuery: browserCtxSnapshot.currentQuery,
        currentSource: browserCtxSnapshot.currentSource,
        customSources: browserCtxSnapshot.customSources,
      });
      if (parsedShop) {
        runAssistantBrowserAction(parsedShop);
        return;
      }
      runAssistantBrowserAction({
        type: 'search',
        query: localIntent.productQuery,
        source: 'all',
        speechReply: `Đang mở tìm kiếm thực tế cho "${localIntent.productQuery}" tại tab Web. Anh có thể chuyển tab Shopee, TikTok Shop, Lazada, Tiki, Sendo hoặc YouTube để xem trực tiếp.`,
        actionLabel: `Tìm đa sàn: ${localIntent.productQuery}`,
      });
      return;
    }

    if (localIntent?.kind === 'play_music') {
      setLoading(true);
      try {
        const outcome = await triggerPlayMusic(localIntent.songTitle, localIntent.artist, 'music', false);
        onAddMessage({
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          text: outcome.chatReply,
          timestamp: new Date().toISOString(),
          music: outcome.track
            ? {
                title: outcome.track.title,
                artist: outcome.track.artist,
                videoId: outcome.track.youtubeVideoId,
              }
            : undefined,
          actionSummary:
            outcome.status === 'playing_in_app'
              ? `${outcome.track?.sourceLabel || 'Đang mở'}: ${outcome.track?.title}`
              : `Đang mở kết quả tìm kiếm: ${localIntent.songTitle}`,
        });
        if (settings.assistantReadAloud && outcome.status !== 'playing_in_app') {
          speakAndGlow(outcome.spokenReply, false);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // Multi-platform product / website search & direct URL navigation inside embedded mini browser
    const globalBrowserAction = parseAssistantBrowserAction(text, {
      browserOpen: showMiniBrowser,
      currentQuery: browserCtxSnapshot.currentQuery,
      currentSource: browserCtxSnapshot.currentSource,
      customSources: browserCtxSnapshot.customSources,
    });
    if (globalBrowserAction) {
      runAssistantBrowserAction(globalBrowserAction);
      return;
    }

    // All open & semantic queries go directly to intelligent Gemini reasoning first (with smart offline fallback)!
    setLoading(true);
    audioTaskManager.setProcessing(true);
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const totalRevenueToday = orders
        .filter((o) => o.createdAt.slice(0, 10) === todayStr)
        .reduce((s, o) => s + o.totalPrice, 0);
      const totalDebt = orders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);
      const stockCount = inventory.reduce((s, i) => s + i.stock, 0);

      let latLng: { latitude: number; longitude: number } | undefined;
      if (
        navigator.geolocation &&
        (text.toLowerCase().includes('quán') || text.toLowerCase().includes('gần'))
      ) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 2500 })
          );
          latLng = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        } catch {
          // Use default Binh Tan
        }
      }

      let data: {
        ok: boolean;
        connected?: boolean;
        reply?: string;
        offlineFallback?: boolean;
        quotaExhausted?: boolean;
        exhaustedMessage?: string;
        classifiedError?: ClassifiedAiError;
        action?: {
          type?: string;
          productQuery?: string;
          songTitle?: string;
          artist?: string;
          contactName?: string;
          phone?: string;
          messageText?: string;
          appName?: string;
          query?: string;
          places?: Array<{ title: string; uri: string }>;
        };
      } | null = null;

      if (hasConfiguredClientSlots()) {
        try {
          const unified = await executeUnifiedAssistantTurn({
            message: text,
            history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
            totalRevenueToday,
            totalDebt,
            stockCount,
            customers: customers.map((c) => ({ name: c.name, phone: c.phone })),
          });
          const stats = getApiKeySummaryStats();
          const totalKeys = Math.max(1, stats.enabledCount);
          const est = Math.max(1, stats.activeCount) * 48;
          setAiStatus((prev) => ({
            ...prev,
            checking: false,
            connected: true,
            ok: true,
            mode: 'online',
            quotaExhausted: false,
            errorCategory: undefined,
            httpStatus: 200,
            activeKeyIndex: unified.slotIndex,
            totalKeys,
            estimatedRemaining: est,
            message: `Đã kết nối - Đang chạy Online (Key #${unified.slotIndex}/${totalKeys} - Còn ~${est} lượt)`,
          }));
          data = {
            ok: true,
            reply: unified.reply,
            action: unified.action,
          };
        } catch (err: unknown) {
          const connectedNow = await isNetworkConnected();
          const classified =
            err instanceof AllApiKeysExhaustedError && err.classified
              ? err.classified
              : classifyAiError({
                  message: err instanceof Error ? err.message : 'Lỗi gọi AI Online',
                  errorName: err instanceof Error ? err.name : '',
                  networkConnected: connectedNow,
                });
          const stats = getApiKeySummaryStats();
          setAiStatus((prev) => ({
            ...prev,
            checking: false,
            connected: connectedNow,
            ok: false,
            mode: 'offline',
            quotaExhausted: classified.category === 'quota_exceeded',
            errorCategory: classified.category,
            httpStatus: classified.httpStatus,
            activeKeyIndex: 0,
            totalKeys: stats.enabledCount,
            estimatedRemaining: 0,
            message: classified.userMessage,
          }));
          data = {
            ok: false,
            connected: connectedNow,
            offlineFallback: !connectedNow,
            quotaExhausted: classified.category === 'quota_exceeded',
            exhaustedMessage: classified.userMessage,
            classifiedError: classified,
          };
        }
      }

      if (!data) {
        const connected = await isNetworkConnected();
        if (!connected) {
          const offlineErr = classifyAiError({ networkConnected: false });
          setAiStatus((prev) => ({
            ...prev,
            checking: false,
            connected: false,
            ok: false,
            mode: 'offline',
            errorCategory: 'offline',
            httpStatus: 0,
            message: offlineErr.userMessage,
          }));
          data = {
            ok: false,
            connected: false,
            offlineFallback: true,
            quotaExhausted: false,
            exhaustedMessage: offlineErr.userMessage,
            classifiedError: offlineErr,
          };
        } else if (isNativeAndroid() && !getApiBaseUrl()) {
          const directGeminiKey = getEffectiveGeminiKey();
          if (directGeminiKey) {
            try {
              const directRes = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(directGeminiKey)}`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    contents: [
                      {
                        role: 'user',
                        parts: [
                          {
                            text: `Bạn là Trợ lý VĨ LƯƠNG BUSINESS chuyên máy may, máy gò, máy chặt da tại Việt Nam. Xưng em và gọi chủ shop là anh Lương. Trả lời ngắn gọn, thân thiện, tiếng Việt.\nCâu hỏi: ${text}`,
                          },
                        ],
                      },
                    ],
                  }),
                }
              );
              const directJson = (await directRes.json().catch(() => ({}))) as {
                candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
                error?: { message?: string };
              };
              const replyTxt =
                directJson.candidates?.[0]?.content?.parts
                  ?.map((p) => p.text || '')
                  .join('')
                  .trim() || '';
              if (directRes.ok && replyTxt) {
                setAiStatus((prev) => ({
                  ...prev,
                  checking: false,
                  connected: true,
                  ok: true,
                  mode: 'online',
                  quotaExhausted: false,
                  httpStatus: 200,
                  message: 'Đã kết nối Gemini trực tiếp trên APK',
                }));
                data = { ok: true, connected: true, reply: replyTxt };
              }
            } catch {
              // Fall through to missing key diagnostics below if direct key call failed
            }
          }
          if (!data) {
            const apkMissingKey = classifyAiError({
              rawCode: 'NO_API_KEY',
              networkConnected: true,
              endpoint: '/api/ai/assistant',
            });
            logAiDiagnostic({
              provider: 'apk:config',
              endpoint: '/api/ai/assistant',
              httpStatus: 401,
              category: apkMissingKey.category,
              latencyMs: 0,
              attempt: 1,
              ok: false,
              message: apkMissingKey.userMessage,
            });
            setAiStatus((prev) => ({
              ...prev,
              checking: false,
              connected: true,
              ok: false,
              mode: 'offline',
              errorCategory: apkMissingKey.category,
              httpStatus: 401,
              message: apkMissingKey.userMessage,
            }));
            data = {
              ok: false,
              connected: true,
              offlineFallback: false,
              quotaExhausted: false,
              exhaustedMessage: apkMissingKey.userMessage,
              classifiedError: apkMissingKey,
            };
          }
        } else {
          const assistantEndpoint = resolveApiUrl('/api/ai/assistant');
          let attempt = 0;
          let lastErr: ClassifiedAiError | null = null;
          while (attempt <= AI_MAX_TRANSIENT_RETRIES) {
            attempt += 1;
            const startedAt = Date.now();
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), ONLINE_AI_TIMEOUT_MS);
            try {
              const res = await fetch(assistantEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  message: text,
                  preferredProvider: settings.preferredAiProvider || 'gemini',
                  history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
                  context: {
                    totalRevenueToday,
                    totalDebt,
                    stockCount,
                    customers: customers.map((c) => ({ name: c.name, phone: c.phone })),
                  },
                  latLng,
                }),
                signal: controller.signal,
              });
              const serverData = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                reply?: string;
                provider?: string;
                model?: string;
                httpStatus?: number;
                errorCode?: string;
                category?: AiErrorCategory;
                retryable?: boolean;
                quotaExhausted?: boolean;
                message?: string;
                friendlyMessage?: string;
                statusInfo?: {
                  mode?: string;
                  totalKeys?: number;
                  activeKeyIndex?: number;
                  estimatedRemaining?: number;
                };
                action?: {
                  type?: string;
                  productQuery?: string;
                  songTitle?: string;
                  artist?: string;
                  contactName?: string;
                  phone?: string;
                  messageText?: string;
                  appName?: string;
                  query?: string;
                  places?: Array<{ title: string; uri: string }>;
                };
              };

              if (res.ok && serverData.ok) {
                logAiDiagnostic({
                  provider: serverData.provider || 'server:gemini',
                  model: serverData.model || 'gemini-2.5-flash',
                  endpoint: assistantEndpoint,
                  httpStatus: 200,
                  category: 'unknown',
                  latencyMs: Date.now() - startedAt,
                  attempt,
                  ok: true,
                  message: 'Phản hồi AI thành công',
                });
                const totalKeys = Math.max(1, Number(serverData.statusInfo?.totalKeys ?? 1));
                const activeKeyIndex = Math.max(1, Number(serverData.statusInfo?.activeKeyIndex ?? 1));
                const estimatedRemaining = Number(serverData.statusInfo?.estimatedRemaining ?? 48);
                setAiStatus((prev) => ({
                  ...prev,
                  checking: false,
                  connected: true,
                  ok: true,
                  mode: 'online',
                  quotaExhausted: false,
                  errorCategory: undefined,
                  httpStatus: 200,
                  activeKeyIndex,
                  totalKeys,
                  estimatedRemaining,
                  message: `Đã kết nối - Đang chạy Online (Key #${activeKeyIndex}/${totalKeys} - Còn ~${estimatedRemaining} lượt)`,
                }));
                data = {
                  ok: true,
                  connected: true,
                  reply: serverData.reply,
                  action: serverData.action,
                };
                break;
              }

              lastErr = classifyAiError({
                statusCode: serverData.httpStatus ?? res.status,
                rawCode: serverData.errorCode || serverData.category,
                message: serverData.message || serverData.friendlyMessage || `HTTP ${res.status}`,
                networkConnected: true,
                endpoint: assistantEndpoint,
              });
              logAiDiagnostic({
                provider: serverData.provider || 'server:gemini',
                model: serverData.model || 'gemini-2.5-flash',
                endpoint: assistantEndpoint,
                httpStatus: lastErr.httpStatus,
                category: lastErr.category,
                latencyMs: Date.now() - startedAt,
                attempt,
                ok: false,
                message: lastErr.userMessage,
              });
              if (!lastErr.retryable || attempt > AI_MAX_TRANSIENT_RETRIES) {
                break;
              }
              await delayWithBackoff(attempt);
            } catch (fetchErr: unknown) {
              const stillOnline = await isNetworkConnected();
              lastErr = classifyAiError({
                statusCode: 0,
                errorName: fetchErr instanceof Error ? fetchErr.name : '',
                message: fetchErr instanceof Error ? fetchErr.message : 'Fetch failed',
                networkConnected: stillOnline,
                endpoint: assistantEndpoint,
              });
              logAiDiagnostic({
                provider: 'server:gemini',
                endpoint: assistantEndpoint,
                httpStatus: lastErr.httpStatus,
                category: lastErr.category,
                latencyMs: Date.now() - startedAt,
                attempt,
                ok: false,
                message: lastErr.userMessage,
              });
              if (!stillOnline || !lastErr.retryable || attempt > AI_MAX_TRANSIENT_RETRIES) {
                break;
              }
              await delayWithBackoff(attempt);
            } finally {
              window.clearTimeout(timer);
            }
          }

          if (!data && lastErr) {
            const isOffline = lastErr.category === 'offline';
            setAiStatus((prev) => ({
              ...prev,
              checking: false,
              connected: !isOffline,
              ok: false,
              mode: 'offline',
              quotaExhausted: lastErr.category === 'quota_exceeded',
              errorCategory: lastErr.category,
              httpStatus: lastErr.httpStatus,
              message: lastErr.userMessage,
            }));
            data = {
              ok: false,
              connected: !isOffline,
              offlineFallback: isOffline,
              quotaExhausted: lastErr.category === 'quota_exceeded',
              exhaustedMessage: lastErr.userMessage,
              classifiedError: lastErr,
            };
          }
        }
      }

      if (!data || !data.ok) {
        const classified =
          data?.classifiedError ||
          classifyAiError({
            networkConnected: data?.connected !== false,
            message: data?.exhaustedMessage,
          });
        const isOffline = classified.category === 'offline';
        showFloatingToast({
          severity: isOffline || classified.category === 'quota_exceeded' ? 'warning' : 'error',
          title: classified.shortLabel,
          message: classified.userMessage,
          details: `${classified.userMessage}${classified.actionHint ? ` • Gợi ý: ${classified.actionHint}` : ''}`,
          showDiagnosticsButton: true,
          actions:
            classified.category === 'missing_key' || classified.category === 'auth_invalid'
              ? [
                  {
                    label: 'Mở Cài đặt Key',
                    primary: true,
                    onClick: () => onNavigateTab('settings'),
                  },
                ]
              : [
                  {
                    label: 'Thử lại',
                    primary: true,
                    onClick: () => {
                      void handleSend(text);
                    },
                  },
                ],
        });
        const offlineAnswer = generateOfflineAssistantReply(text, {
          orders,
          customers,
          inventory,
        });
        const offlineShopQuery = detectSemanticShoppingOffline(text);
        const shoppingItems = offlineShopQuery
          ? buildShoppingItemsForProduct(offlineShopQuery)
          : undefined;
        const friendlyText = `[${classified.shortLabel}] ${classified.userMessage}\n\nTrả lời nhanh từ dữ liệu nội bộ:\n${offlineAnswer}`;
        onAddMessage({
          id: `msg-${Date.now()}-err`,
          role: 'assistant',
          text: friendlyText,
          timestamp: new Date().toISOString(),
          shoppingItems,
          embedType: shoppingItems ? 'shopping' : undefined,
          actionSummary: classified.shortLabel,
        });
        if (settings.assistantReadAloud) {
          speakAndGlow(isOffline ? classified.userMessage : `${classified.shortLabel}. ${offlineAnswer}`, false);
        }
        return;
      }

      const action = data.action || {};
      let actionSummary = '';
      let musicObj: ChatMessage['music'];
      let shoppingItems: ChatMessage['shoppingItems'];
      let musicPlaybackStarted = false;
      let musicSpokenReply = '';

      if (action.type === 'play_music') {
        const title = action.songTitle || action.query || text;
        const artist = action.artist || '';
        const outcome = await triggerPlayMusic(title, artist, 'music', false);
        musicPlaybackStarted = outcome.status === 'playing_in_app';
        musicSpokenReply = outcome.spokenReply;
        if (outcome.track) {
          musicObj = {
            title: outcome.track.title,
            artist: outcome.track.artist,
            videoId: outcome.track.youtubeVideoId,
          };
          actionSummary = `${outcome.track.sourceLabel}: ${outcome.track.title}`;
        } else {
          actionSummary = `Đang mở kết quả tìm kiếm: ${title}`;
        }
      } else if (action.type === 'shopping') {
        const pq = String(action.productQuery || action.query || text).trim();
        shoppingItems = buildShoppingItemsForProduct(pq);
        actionSummary = `Gợi ý mua sắm "${pq}" trên Shopee, TikTok, Lazada, Tiki`;
        const shopAction: BrowserAction = {
          type: 'search',
          query: pq,
          source: 'all',
          speechReply: `Đang mở tìm mua "${pq}" trong tab Web.`,
          actionLabel: `Tìm đa sàn: ${pq}`,
        };
        setShowMiniBrowser(true);
        const dispatched = miniBrowserRef.current?.dispatchAction(shopAction);
        if (!dispatched) {
          window.setTimeout(() => {
            miniBrowserRef.current?.dispatchAction(shopAction);
          }, 70);
        }
        onNavigateTab('web');
      } else if (action.type === 'call_contact') {
        const query = action.contactName || text;
        const matched = customers.find((c) => c.name.toLowerCase().includes(query.toLowerCase()));
        const targetPhone = action.phone || matched?.phone || '';
        const called = await nativeCallPhone(targetPhone, query);
        actionSummary = called
          ? `Đang gọi cho ${matched?.name || query}`
          : `Chưa tìm thấy số của ${query} để gọi`;
      } else if (action.type === 'send_message') {
        const query = action.contactName || '';
        const matched = customers.find((c) => c.name.toLowerCase().includes(query.toLowerCase()));
        if (matched?.phone || action.phone) {
          await nativeOpenZalo(action.phone || matched?.phone || '');
          actionSummary = `Đã mở Zalo nhắn tin tới ${matched?.name || query}`;
        }
      } else if (action.type === 'open_app' && action.appName) {
        const appRes = await nativeOpenApp(action.appName);
        actionSummary = appRes.note;
      } else if (action.type === 'read_notifications') {
        onReadNotifications();
        actionSummary = 'Đang đọc các thông báo mới nhất';
      }

      const isMapSearch =
        action.type === 'web_embed' || action.type === 'search_web';

      const searchQuery = action.query || text;
      const placeCards = isMapSearch
        ? buildPlaceCardsFromQuery(searchQuery, action.places)
        : undefined;

      if (isMapSearch) {
        const gps = await getQuickGpsForMaps(2200);
        const mapUrl = buildOsmEmbedUrl(gps.coords);
        setActiveEmbed({
          type: 'maps_search',
          title: `Kết quả: ${searchQuery}`,
          embedUrl: mapUrl,
          externalUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchQuery)}`,
          deepLinkUrl: gps.coords
            ? `geo:${gps.coords.lat},${gps.coords.lon}?q=${encodeURIComponent(searchQuery)}`
            : `geo:0,0?q=${encodeURIComponent(searchQuery)}`,
          placeCards,
          expanded: true,
          gpsCoords: gps.coords,
          gpsStatusNote: gps.note,
        });
      }

      const rawReply = isMapSearch
        ? `OK, sau đây là kết quả cho "${searchQuery}":`
        : action.type === 'play_music' && musicSpokenReply && !musicPlaybackStarted
          ? musicSpokenReply
          : String(data.reply || '').trim();
      const finalReply = rawReply || 'Dạ em đã xử lý xong.';

      const botMsg: ChatMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        text: finalReply,
        timestamp: new Date().toISOString(),
        music: musicObj,
        places: action.places,
        placeCards,
        shoppingItems,
        embedType: isMapSearch ? 'maps_search' : shoppingItems ? 'shopping' : undefined,
        webQuery: isMapSearch ? searchQuery : undefined,
        actionSummary: actionSummary || undefined,
      };
      onAddMessage(botMsg);
      if (settings.assistantReadAloud && !musicPlaybackStarted) {
        speakAndGlow(botMsg.text, action.type !== 'play_music');
      }
    } catch (err: unknown) {
      const stillConnected = await isNetworkConnected();
      const classified = classifyAiError({
        networkConnected: stillConnected,
        errorName: err instanceof Error ? err.name : '',
        message: err instanceof Error ? err.message : 'Lỗi không xác định khi gửi yêu cầu AI',
      });
      setAiStatus((prev) => ({
        ...prev,
        checking: false,
        connected: stillConnected,
        ok: false,
        mode: 'offline',
        errorCategory: classified.category,
        httpStatus: classified.httpStatus,
        message: classified.userMessage,
      }));
      showFloatingToast({
        severity: stillConnected ? 'error' : 'warning',
        title: classified.shortLabel,
        message: classified.userMessage,
        details: classified.technicalReason || classified.userMessage,
        showDiagnosticsButton: true,
        actions: [
          {
            label: 'Thử lại',
            primary: true,
            onClick: () => {
              void handleSend(text);
            },
          },
        ],
      });
      const offlineAnswer = generateOfflineAssistantReply(text, {
        orders,
        customers,
        inventory,
      });
      const offlineShopQuery = detectSemanticShoppingOffline(text);
      const shoppingItems = offlineShopQuery
        ? buildShoppingItemsForProduct(offlineShopQuery)
        : undefined;
      onAddMessage({
        id: `msg-${Date.now()}-err`,
        role: 'assistant',
        text: `[${classified.shortLabel}] ${classified.userMessage}\n\nTrả lời nhanh từ dữ liệu nội bộ:\n${offlineAnswer}`,
        timestamp: new Date().toISOString(),
        shoppingItems,
        embedType: shoppingItems ? 'shopping' : undefined,
        actionSummary: classified.shortLabel,
      });
      if (settings.assistantReadAloud) {
        speakAndGlow(
          stillConnected ? `${classified.userMessage} ${offlineAnswer}` : classified.userMessage,
          false
        );
      }
    } finally {
      audioTaskManager.setProcessing(false);
      setLoading(false);
    }
    } finally {
      inFlightSendKeyRef.current = null;
    }
  };

  const resetSilenceTimer = () => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
    }
    silenceTimerRef.current = window.setTimeout(() => {
      // Auto-stop after 10 seconds of silence; track misses to suggest power button / +20% sensitivity
      const missed = !receivedSpeechThisSessionRef.current;
      stopListening();
      if (missed) {
        const nextMiss = missCountRef.current + 1;
        missCountRef.current = nextMiss;
        if (nextMiss >= 3) {
          missCountRef.current = 0;
          const boosted = Math.min(60, (settings.micSensitivityBoostPercent ?? 0) + 20);
          onUpdateSettings({ micSensitivityBoostPercent: boosted });
          const hint = 'Anh bấm giữ nút nguồn 2 giây hoặc lắc máy 2 cái để gọi em nhé.';
          setWakeHintBanner(hint);
          if (settings.assistantReadAloud) onSpeakText(hint);
        }
      }
    }, 10000);
  };

  const startListeningWithAnimation = async (opts?: {
    fromWakeWord?: boolean;
    continuousFollowUp?: boolean;
  }) => {
    clearFollowUpTimer();
    if (!opts?.continuousFollowUp) {
      userManuallyStoppedMicRef.current = false;
      initiatedByVoiceRef.current = true;
    } else if (userManuallyStoppedMicRef.current || !initiatedByVoiceRef.current) {
      return;
    }

    if (audioTaskManager.isAlertSpeaking()) {
      await audioTaskManager.waitUntilAlertTtsCompletes(4500);
      if (audioTaskManager.isAlertSpeaking()) {
        const alertErr = classifySpeechError({ alertProtected: true });
        audioTaskManager.recordSpeechError(alertErr);
        setWakeHintBanner(alertErr.message);
        return;
      }
    }

    if (micPaused) {
      onResumeMic?.();
    }
    const SpeechRec = createUnifiedSpeechRecCtor();

    if (!SpeechRec) {
      onAddMessage({
        id: `msg-${Date.now()}-mic`,
        role: 'assistant',
        text: 'Trình duyệt chưa hỗ trợ thu âm trực tiếp, anh hãy nhập chữ bên dưới hoặc cài APK để dùng Micro chạy nền.',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    try {
      wakeRecRef.current?.stop();
    } catch {
      // Ignore
    }

    // Request browser AEC mic ONLY on non-native web (avoid Android HAL conflict with SpeechRecognizer)
    if (!isNativeAndroid()) {
      await requestAecMicrophone();
    }

    // Central Audio Coordination: pause/duck media & stop active notification TTS while listening
    audioTaskManager.beginListening(Boolean(opts?.fromWakeWord) || true);
    audioTaskManager.setVoiceMicStage('MIC_STARTED');

    // Play start TING strictly ONCE per initial listening session and ONLY when AudioTaskManager allows
    const isBgPassive = document.hidden && !opts?.fromWakeWord;
    if (opts?.continuousFollowUp) {
      hasPlayedStartTingRef.current = true;
    } else if (
      !hasPlayedStartTingRef.current &&
      !isBgPassive &&
      canPlayAnyTingNow() &&
      audioTaskManager.canPlayListeningTing('tab_mic')
    ) {
      hasPlayedStartTingRef.current = true;
      navigator.vibrate?.(30);
      playTingSound(
        settings.tingSoundEnabled !== false,
        settings.assistantVolume,
        'bắt đầu nghe'
      );
    }

    isActivelyListeningRef.current = true;
    receivedSpeechThisSessionRef.current = false;
    setInterimTranscript('');
    setListening(true);
    resetSilenceTimer();

    const antiSelf = settings.antiSelfAudioEnabled !== false;

    const launchRecognizer = () => {
      if (!isActivelyListeningRef.current) return;
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.continuous = false;
      rec.interimResults = true;
      recognitionRef.current = rec;

      let finalTranscript = '';

      rec.onresult = (e) => {
        let interim = '';
        let receivedValidSpeech = false;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const chunk = e.results[i][0]?.transcript || '';

          // Protect against listening to own loudspeaker music/lyrics
          if (antiSelf && musicPlaying && isSelfAudio(chunk, nowPlaying)) {
            continue;
          }

          receivedValidSpeech = true;
          if (e.results[i].isFinal) {
            finalTranscript += chunk + ' ';
          } else {
            interim += chunk;
          }
        }

        if (receivedValidSpeech) {
          audioTaskManager.setVoiceMicStage('SPEECH_RECOGNIZED');
          receivedSpeechThisSessionRef.current = true;
          missCountRef.current = 0;
          setWakeHintBanner(null);
          resetSilenceTimer();
        }

        const combined = (finalTranscript + interim).trim();
        if (combined) {
          setInterimTranscript(combined);
        }

        if (finalTranscript.trim()) {
          const cleaned =
            extractAfterWakeWord(finalTranscript) ||
            finalTranscript.trim();
          stopListening();
          void handleSend(cleaned, { source: 'voice' });
        }
      };

      rec.onerror = (err) => {
        const classified = classifySpeechError({
          webError: err?.error,
          unavailable: err?.error === 'unavailable',
          alertProtected: err?.error === 'alert-protected',
          message: err?.message,
        });
        audioTaskManager.recordSpeechError(classified);
        if (
          classified.category === 'RECOGNITION_SERVICE_UNAVAILABLE' ||
          classified.category === 'AUDIO_ERROR' ||
          classified.category === 'ALERT_TTS_PROTECTED'
        ) {
          setWakeHintBanner(classified.message);
        } else if (classified.category === 'PERMISSION_DENIED') {
          onReportAppError?.('mic_permission');
        }
        stopListening();
      };

      rec.onend = () => {
        // On native Android, SpeechRecognizer is a single clean utterance; never auto-restart in a 500ms loop!
        if (isNativeAndroid()) {
          stopListening();
          return;
        }
        if (isActivelyListeningRef.current && isAppForegroundRef.current && !document.hidden) {
          listenRestartTimerRef.current = window.setTimeout(() => {
            if (isActivelyListeningRef.current && isAppForegroundRef.current && !document.hidden) {
              try {
                launchRecognizer();
              } catch {
                stopListening();
              }
            }
          }, 500);
        } else {
          stopListening();
        }
      };

      try {
        rec.start();
      } catch {
        stopListening();
      }
    };

    launchRecognizer();
  };

  const stopListeningNow = (opts?: { manual?: boolean }) => {
    const pendingCmd = extractAfterWakeWord(interimTranscript) || interimTranscript.trim();
    stopListening(opts);
    if (pendingCmd && !opts?.manual) {
      void handleSend(pendingCmd, { source: 'voice' });
    }
  };

  const handleConfirmSendMessage = (
    msgId: string,
    payload: NonNullable<ChatMessage['pendingMessage']>,
    chosenChannel: 'zalo' | 'messenger' | 'sms'
  ) => {
    const encoded = encodeURIComponent(payload.text);
    const cleanPhone = (payload.phone || '').replace(/[^\d+]/g, '');

    if (chosenChannel === 'messenger') {
      openDeepLink(
        `fb-messenger://share?link=${encoded}`,
        'https://www.messenger.com/'
      );
    } else if (chosenChannel === 'sms') {
      openDeepLink(`sms:${cleanPhone}?body=${encoded}`, `sms:${cleanPhone}`);
    } else {
      const zaloWeb = cleanPhone
        ? `https://zalo.me/${cleanPhone}`
        : 'https://chat.zalo.me';
      openDeepLink(
        cleanPhone ? `zalo://conversation?phone=${cleanPhone}` : 'zalo://',
        zaloWeb
      );
    }

    setDismissedActions((p) => ({ ...p, [msgId]: true }));
    onSpeakText(`Đã mở ${chosenChannel === 'messenger' ? 'Messenger' : chosenChannel === 'sms' ? 'SMS' : 'Zalo'} cho ${payload.contactName}`);
  };

  const handleConfirmCall = (msgId: string, phone: string, contactName: string) => {
    const clean = phone.replace(/[^\d+]/g, '');
    if (!clean) return;
    openDeepLink(`tel:${clean}`, `tel:${clean}`);
    setDismissedActions((p) => ({ ...p, [msgId]: true }));
    onSpeakText(`Đang gọi cho ${contactName}`);
  };

  const quickPrompts = [
    'Tạo đơn cho anh Sơn, máy chặt, giá 5 triệu, cọc 1 triệu, giao ngày mai',
    'Hôm nay bán được bao nhiêu tiền?',
    'Đọc thông báo hôm nay',
    'Hôm nay thời tiết là sao',
    'Mở bài Anh Nhớ Em của Tuấn Hưng',
    'Gợi ý cho tôi quán nhậu ngon ở Bình Tân',
    'Nhắn tin cho anh Sơn là chiều nay có về nhà không?',
    'Gọi cho anh Sơn',
  ];

  const isBgEnabled = Boolean(
    bgAssistantActive ?? (settings.backgroundAssistantEverywhere || settings.wakeWordEnabled)
  );
  const micStatusMode: 'listening' | 'paused' | 'wake_ready' | 'off' = listening
    ? 'listening'
    : micPaused
      ? 'paused'
      : isBgEnabled
        ? 'wake_ready'
        : 'off';

  return (
    <div className="space-y-2.5 relative">
      {/* Compact Top Bar: Small Avatar + Name + Mic + Quick Settings */}
      <div className="app-card px-3.5 sm:px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleAssistantControlsBubble}
            aria-expanded={assistantControlsOpen}
            aria-label="Mở hoặc thu gọn bảng điều khiển Micro và kết nối AI"
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer rounded-2xl py-0.5 pr-1 transition-transform duration-200 active:scale-[0.98]"
          >
            <div className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bubble-3d-purple flex items-center justify-center shrink-0">
              <div className="flex items-center gap-0.5 h-5">
                {[0, 1, 2, 3].map((idx) => (
                  <span
                    key={idx}
                    className={`w-1 rounded-full bg-white ${
                      listening || loading || musicPlaying || speakingGlow
                        ? 'voice-bar h-5'
                        : 'h-2'
                    }`}
                    style={{ animationDelay: `${idx * 0.14}s` }}
                  />
                ))}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm sm:text-base font-extrabold truncate">Trợ lý Vĩ Lương</h2>
              <p className="text-[11px] app-text-muted truncate">
                {micStatusMode === 'listening'
                  ? 'Đang nghe lệnh giọng nói...'
                  : micStatusMode === 'paused'
                    ? 'Micro đang tạm dừng (Đọc thông báo & giọng nói AI vẫn chạy)'
                    : micStatusMode === 'wake_ready'
                      ? `Đang chờ "${settings.customWakeWord?.trim() || 'OK trợ lý'}"`
                      : 'Micro đang tắt — chạm Mic hoặc gõ lệnh bên dưới'}
              </p>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowMiniBrowser((v) => !v)}
              className={`min-h-[36px] px-2.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer rounded-2xl border transition ${
                showMiniBrowser
                  ? 'bg-gradient-to-r from-sky-500 to-violet-600 text-white border-transparent shadow-md'
                  : 'btn-glass-secondary'
              }`}
              aria-label="Mở trình duyệt web và tìm kiếm đa sàn"
            >
              <Globe className="w-4 h-4" />
              <span className="hidden sm:inline">Trình duyệt</span>
            </button>

            <button
              type="button"
              onClick={() => startListeningWithAnimation()}
              disabled={!settings.assistantEnabled}
              className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Icon3D name="mic" size={28} className="w-5 h-5" />
              <span className="hidden sm:inline">Mic</span>
            </button>

            <button
              type="button"
              onClick={() => setShowQuickSettings((v) => !v)}
              aria-expanded={showQuickSettings}
              className="btn-glass-secondary min-h-[36px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
              aria-label="Cài đặt nhanh trợ lý"
            >
              <Icon3D name="settings" size={28} className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Collapsible Voice & Mic Hub Bubble (toggled by tap, auto-collapses after 5s with smooth animation) */}
        <div
          aria-hidden={!assistantControlsOpen}
          className={`grid transition-[grid-template-rows,opacity,transform,margin,visibility] duration-300 ease-out origin-top ${
            assistantControlsOpen
              ? 'grid-rows-[1fr] opacity-100 translate-y-0 scale-100 mt-2.5 visible'
              : 'grid-rows-[0fr] opacity-0 -translate-y-2 scale-[0.97] mt-0 pointer-events-none invisible'
          }`}
        >
          <div className="overflow-hidden">
            <div
              className="space-y-2.5 pt-0.5"
              onPointerDownCapture={bumpAssistantControlsTimer}
              onClickCapture={bumpAssistantControlsTimer}
            >
              {/* Compact Voice & Online AI Status Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/30 text-[11px]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                aiStatus.checking
                  ? 'bg-sky-500 animate-pulse'
                  : aiStatus.mode === 'online' && aiStatus.ok && !aiStatus.quotaExhausted
                    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.85)]'
                    : aiStatus.connected === false
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
              }`}
            />
            <span className="font-bold truncate">
              {aiStatus.checking
                ? 'Đang kiểm tra AI Online...'
                : aiStatus.mode === 'online' && aiStatus.ok && !aiStatus.quotaExhausted
                  ? `AI Online · Key #${Math.max(1, aiStatus.activeKeyIndex)}/${Math.max(1, aiStatus.totalKeys)}`
                  : aiStatus.connected === false
                    ? 'Không có Internet (Offline)'
                    : aiStatus.message || 'API AI đang lỗi (vẫn có mạng)'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-voice-unlock-btn="true"
              onClick={() => {
                onUpdateSettings({ assistantEnabled: true, assistantReadAloud: true });
                setSpeakingGlow(true);
                unlockAudioForSpeech({
                  speakTestPhrase: true,
                  volume: settings.assistantVolume ?? 90,
                  persona: settings.voicePersona,
                });
                window.setTimeout(() => setSpeakingGlow(false), 3200);
              }}
              className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
            >
              {voiceRuntime.audioUnlocked && settings.assistantReadAloud !== false
                ? 'Test giọng'
                : 'Bật tiếng'}
            </button>
            {!aiStatus.ok && (
              <button
                type="button"
                onClick={triggerOpenDiagnosticsDrawer}
                className="btn-glass-secondary min-h-[30px] px-2 text-[11px] font-bold cursor-pointer"
              >
                Chi tiết
              </button>
            )}
            <button
              type="button"
              disabled={aiStatus.checking}
              onClick={async () => {
                const res = await probeOnlineAiConnectivity({
                  forceLiveTest: true,
                  resetCooldown: true,
                });
                onSpeakText(
                  res.ok
                    ? 'Đã kết nối lại AI Online thành công.'
                    : res.message || 'Hiện đang tạm thời Offline.'
                );
              }}
              className="btn-glass-3d px-2.5 py-1 text-[10px] font-extrabold cursor-pointer disabled:opacity-60"
            >
              {aiStatus.checking ? 'Đang thử...' : 'Thử kết nối lại Online'}
            </button>
            {(aiStatus.mode === 'offline' || aiStatus.quotaExhausted) && (
              <button
                type="button"
                onClick={() =>
                  onOpenSettingsApiKeyGuide
                    ? onOpenSettingsApiKeyGuide()
                    : onNavigateTab('settings')
                }
                className="btn-glass-secondary px-2.5 py-1 text-[10px] font-extrabold text-violet-700 dark:text-violet-200 cursor-pointer"
              >
                Đổi API Key
              </button>
            )}
          </div>
        </div>

        {/* Centralized Microphone Hub (Single place controlling ALL Mic & Wake modes) */}
        <div className="app-card-muted px-3 py-2.5 rounded-2xl border border-white/45 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                  micStatusMode === 'listening'
                    ? 'bg-emerald-500 animate-pulse'
                    : micStatusMode === 'wake_ready'
                      ? 'bg-cyan-500'
                      : micStatusMode === 'paused'
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                }`}
              />
              <span className="font-extrabold">
                Điều khiển Micro tập trung:{' '}
                {micStatusMode === 'listening'
                  ? 'Đang nghe lệnh'
                  : micStatusMode === 'paused'
                    ? 'Tạm dừng Micro'
                    : micStatusMode === 'wake_ready'
                      ? `Chờ "${settings.customWakeWord?.trim() || 'OK trợ lý'}"`
                      : 'Đã tắt Micro'}
              </span>
            </div>
            <span className="text-[10px] app-text-muted font-semibold">
              Đọc thông báo &amp; giọng nói AI luôn độc lập với Micro
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                listening
                  ? stopListeningNow({ manual: true })
                  : void startListeningWithAnimation()
              }
              disabled={!settings.assistantEnabled}
              className={`${
                listening ? 'btn-glass-3d ring-2 ring-emerald-300/80' : 'btn-glass-3d'
              } min-h-[32px] px-2.5 text-[11px] font-extrabold cursor-pointer disabled:opacity-50`}
            >
              {listening ? 'Dừng nghe' : 'Nghe lệnh ngay'}
            </button>

            {onToggleBackgroundAssistant && (
              <button
                type="button"
                onClick={() => void onToggleBackgroundAssistant(!isBgEnabled)}
                disabled={!settings.assistantEnabled}
                className={`${
                  isBgEnabled && !micPaused
                    ? 'btn-glass-3d ring-1 ring-cyan-300/75'
                    : 'btn-glass-secondary'
                } min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer disabled:opacity-50`}
              >
                {isBgEnabled ? 'Chờ OK Trợ lý: BẬT' : 'Chờ OK Trợ lý: TẮT'}
              </button>
            )}

            {onTogglePauseMic && (isBgEnabled || micPaused || listening) && (
              <button
                type="button"
                onClick={() => {
                  clearFollowUpTimer();
                  userManuallyStoppedMicRef.current = !micPaused;
                  if (listening) stopListening({ manual: true });
                  onTogglePauseMic();
                }}
                className={`${
                  micPaused ? 'btn-glass-3d' : 'btn-glass-secondary'
                } min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer`}
              >
                {micPaused ? 'Tiếp tục Micro' : 'Tạm dừng Micro'}
              </button>
            )}

            {onTurnOffAllMic && (isBgEnabled || listening || micPaused) && (
              <button
                type="button"
                onClick={() => {
                  clearFollowUpTimer();
                  userManuallyStoppedMicRef.current = true;
                  if (listening) stopListening({ manual: true });
                  void onTurnOffAllMic();
                }}
                className="btn-glass-secondary min-h-[32px] px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
              >
                Tắt toàn bộ Micro
              </button>
            )}
          </div>
        </div>
            </div>
          </div>
        </div>

        {/* Compact Quick Settings Toggle Row at Bottom of Top Card */}
        <div className="mt-2 pt-1.5 border-t border-white/25">
          <button
            type="button"
            onClick={() => setShowQuickSettings((v) => !v)}
            aria-expanded={showQuickSettings}
            aria-controls="assistant-quick-settings-panel"
            className="w-full py-1 px-2.5 rounded-xl text-[11px] font-bold app-text-muted hover:text-inherit hover:bg-white/15 active:scale-[0.99] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>⚙️ Cài đặt nhanh {showQuickSettings ? '▴' : '▾'}</span>
          </button>
        </div>

        {/* Merged Quick Settings Controls (default hidden, smooth expand/collapse inside top card) */}
        <div
          id="assistant-quick-settings-panel"
          aria-hidden={!showQuickSettings}
          className={`grid transition-[grid-template-rows,opacity,margin,visibility] duration-300 ease-out ${
            showQuickSettings
              ? 'grid-rows-[1fr] opacity-100 mt-2 visible'
              : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none invisible'
          }`}
        >
          <div className="overflow-hidden">
            <div className="pt-2 border-t border-white/25 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold">Trợ lý</span>
                <LiquidToggle
                  checked={settings.assistantEnabled}
                  onChange={() =>
                    onUpdateSettings({ assistantEnabled: !settings.assistantEnabled })
                  }
                  ariaLabel="Bật tắt trợ lý"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold">Đọc tiếng</span>
                <LiquidToggle
                  checked={settings.assistantReadAloud}
                  onChange={() =>
                    onUpdateSettings({ assistantReadAloud: !settings.assistantReadAloud })
                  }
                  ariaLabel="Đọc thành tiếng"
                />
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('settings')}
                className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
              >
                Cài đặt đầy đủ →
              </button>
              <button
                type="button"
                onClick={onClearChat}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Icon3D name="trash" size={28} />
                <span>Xóa chat</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Wake Word Miss / Sensitivity Adjustment Hint Bubble */}
      {wakeHintBanner && (
        <div className="app-card p-3 bg-violet-500/20 border border-violet-300/80 flex flex-wrap items-center justify-between gap-2 shadow-md">
          <p className="text-xs font-extrabold">{wakeHintBanner}</p>
          <button
            type="button"
            onClick={() => setWakeHintBanner(null)}
            className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer"
          >
            Đã hiểu
          </button>
        </div>
      )}

      {/* Autoplay-blocked Speech Unlock Bubble inside Assistant Tab */}
      {voiceRuntime.speechBlocked && (
        <div className="app-card p-3.5 bg-amber-400/25 border-2 border-amber-300/90 flex flex-wrap items-center justify-between gap-2.5 shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            <Icon3D name="speaker" size={28} />
            <p className="text-xs font-extrabold">
              Anh bấm vào màn hình 1 cái để em nói được nhé
            </p>
          </div>
          <button
            type="button"
            data-voice-unlock-btn="true"
            onClick={() => {
              onUpdateSettings({ assistantEnabled: true, assistantReadAloud: true });
              setSpeakingGlow(true);
              unlockAudioForSpeech({
                speakPending: Boolean(voiceRuntime.pendingBlockedText),
                speakTestPhrase: !voiceRuntime.pendingBlockedText,
                volume: settings.assistantVolume,
                persona: settings.voicePersona,
              });
              window.setTimeout(() => setSpeakingGlow(false), 3200);
            }}
            className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer shrink-0"
          >
            Bấm để bật tiếng
          </button>
        </div>
      )}

      {/* 3D Animated Listening Center Stage (Part 3) */}
      {listening && (
        <div className="app-card p-6 text-center space-y-4 overflow-hidden relative">
          {/* Orbiting Floating Music Notes & Light Particles */}
          <div className="relative mx-auto w-44 h-44 flex items-center justify-center">
            <span
              className="absolute inset-0 rounded-full border-2 border-purple-400/50 animate-ping"
              style={{ animationDuration: '1.6s' }}
            />
            <span
              className="absolute inset-4 rounded-full border-2 border-sky-400/60 animate-ping"
              style={{ animationDuration: '1.2s' }}
            />
            <span className="absolute -top-1 left-6 text-xl animate-bounce">🎵</span>
            <span
              className="absolute top-6 -right-1 text-lg animate-bounce"
              style={{ animationDelay: '0.3s' }}
            >
              🎵
            </span>
            <span
              className="absolute bottom-2 left-4 text-base animate-pulse"
              style={{ animationDelay: '0.2s' }}
            >
              ✨
            </span>
            <span
              className="absolute -bottom-1 right-7 text-xl animate-bounce"
              style={{ animationDelay: '0.5s' }}
            >
              🎵
            </span>

            <button
              type="button"
              onClick={() => stopListeningNow()}
              className="relative z-10 w-28 h-28 rounded-full bubble-3d-purple flex flex-col items-center justify-center gap-1.5 cursor-pointer shadow-2xl"
            >
              <div className="flex items-center gap-1 h-7">
                {[0, 1, 2, 3, 4].map((bar) => (
                  <span
                    key={bar}
                    className="w-1.5 rounded-full bg-white voice-bar h-7"
                    style={{ animationDelay: `${bar * 0.1}s` }}
                  />
                ))}
              </div>
              <span className="text-[11px] font-extrabold text-white">Chạm để xong</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-extrabold uppercase tracking-wider text-purple-700 dark:text-purple-300">
              Đang nghe lệnh tiếng Việt...
            </p>
            <div className="app-card-muted px-4 py-3 min-h-[50px] flex items-center justify-center">
              <p className="text-base font-extrabold">
                {interimTranscript || 'Hãy nói: "Nhắn tin cho anh Sơn...", "Mở bài Anh Nhớ Em...", "Gợi ý quán ngon Bình Tân"...'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Compact Chat Area + Center Quick Mic */}
      <div className="app-card p-3.5 sm:p-4 space-y-3">
        {/* Quick Prompts Strip */}
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void handleSend(prompt, { source: 'text' })}
              className="btn-glass-secondary min-h-[34px] px-3 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Messages Feed */}
        <div className="space-y-3 overflow-y-auto pr-1 max-h-[420px]">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[90%] md:max-w-[78%] rounded-[20px] p-3 sm:p-3.5 text-xs sm:text-sm space-y-2.5 ${
                  msg.role === 'user' ? 'btn-glass-3d' : 'app-card-muted'
                }`}
              >
                <p className="leading-relaxed whitespace-pre-line">{msg.text}</p>

                {msg.actionSummary && (
                  <p className="text-xs font-bold opacity-90 flex items-center gap-2 pt-1.5 border-t border-white/30">
                    <Icon3D name="phone" size={28} />
                    <span>{msg.actionSummary}</span>
                  </p>
                )}

                {/* Pending Send Message Confirmation Bubble */}
                {msg.pendingMessage && !dismissedActions[msg.id] && (
                  <div className="p-3 rounded-2xl bg-white/55 border border-white/80 text-slate-900 space-y-2.5">
                    <p className="text-xs font-extrabold">
                      Nhắn cho {msg.pendingMessage.contactName}: &ldquo;{msg.pendingMessage.text}&rdquo;
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmSendMessage(msg.id, msg.pendingMessage!, 'zalo')
                        }
                        className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Gửi Zalo
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmSendMessage(msg.id, msg.pendingMessage!, 'messenger')
                        }
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Messenger
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleConfirmSendMessage(msg.id, msg.pendingMessage!, 'sms')
                        }
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        SMS
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedActions((p) => ({ ...p, [msg.id]: true }))
                        }
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}

                {/* Pending Call Confirmation Bubble */}
                {msg.pendingCall && !dismissedActions[msg.id] && (
                  <div className="p-3 rounded-2xl bg-white/55 border border-white/80 text-slate-900 space-y-2">
                    <p className="text-xs font-extrabold">
                      Gọi cho {msg.pendingCall.contactName} — {msg.pendingCall.phone || 'Chưa có số'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {msg.pendingCall.phone && (
                        <button
                          type="button"
                          onClick={() =>
                            handleConfirmCall(
                              msg.id,
                              msg.pendingCall!.phone,
                              msg.pendingCall!.contactName
                            )
                          }
                          className="btn-glass-3d min-h-[34px] px-4 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Icon3D name="phone" size={28} />
                          <span>Gọi ngay</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedActions((p) => ({ ...p, [msg.id]: true }))
                        }
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}

                {/* Shopping Cards (Shopee / Lazada / Tiki / TikTok Shop Deep Links) */}
                {msg.shoppingItems && msg.shoppingItems.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {msg.shoppingItems.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => openDeepLink(item.deepLink, item.fallbackWeb)}
                        className="p-2.5 rounded-2xl bg-white/65 border border-white text-left text-slate-900 flex items-center gap-2.5 cursor-pointer hover:scale-[1.01] transition-transform"
                      >
                        <img
                          src={item.image}
                          alt={item.title}
                          className="w-12 h-12 rounded-xl object-cover shrink-0 border border-white"
                        />
                        <div className="min-w-0 flex-1">
                          <span
                            className="inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold text-white"
                            style={{ backgroundColor: item.badgeColor }}
                          >
                            {item.store}
                          </span>
                          <p className="text-xs font-extrabold truncate mt-0.5">
                            {item.title}
                          </p>
                          <p className="text-[11px] font-bold text-rose-600">{item.price}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {/* Pending Voice Order Draft Card (Part 1) */}
                {msg.pendingOrderDraft && !dismissedActions[msg.id] && (
                  <div className="p-3 rounded-2xl bg-white/60 border border-white/85 text-slate-900 space-y-2.5">
                    <div className="text-xs space-y-1">
                      <p className="font-extrabold text-purple-800">
                        Đơn nháp bằng giọng nói:
                      </p>
                      <p>
                        • Khách: <strong>{msg.pendingOrderDraft.customerName || 'Chưa rõ'}</strong>
                        {msg.pendingOrderDraft.phone ? ` (${msg.pendingOrderDraft.phone})` : ''}
                      </p>
                      <p>
                        • Máy: <strong>{msg.pendingOrderDraft.productName || 'Chưa rõ'}</strong>
                      </p>
                      <p>
                        • Giá:{' '}
                        <strong>
                          {msg.pendingOrderDraft.totalPrice > 0
                            ? formatVND(msg.pendingOrderDraft.totalPrice)
                            : 'Chưa có giá'}
                        </strong>{' '}
                        ·{' '}
                        {msg.pendingOrderDraft.depositAmount > 0
                          ? `Cọc: ${formatVND(msg.pendingOrderDraft.depositAmount)} (${
                              msg.pendingOrderDraft.depositMethod === 'transfer'
                                ? 'Chuyển khoản'
                                : 'Tiền mặt'
                            })`
                          : 'Không cọc'}
                      </p>
                      <p>• Giao: {msg.pendingOrderDraft.deliveryDate}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {msg.pendingOrderDraft.missingFields.includes('depositAmount') &&
                        msg.pendingOrderDraft.depositAmount <= 0 &&
                        !msg.pendingOrderDraft.depositExplicitNone &&
                        learnedHabits?.commonDeposit && (
                          <button
                            type="button"
                            onClick={() => {
                              const applied: VoiceOrderDraft = {
                                ...msg.pendingOrderDraft!,
                                depositAmount: learnedHabits.commonDeposit!.amount,
                                missingFields: msg.pendingOrderDraft!.missingFields.filter(
                                  (f) => f !== 'depositAmount'
                                ),
                              };
                              setDismissedActions((p) => ({ ...p, [msg.id]: true }));
                              pushVoiceDraftPrompt(applied);
                            }}
                            className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                          >
                            Cọc {formatVND(learnedHabits.commonDeposit.amount)} như mọi lần
                          </button>
                        )}
                      {msg.pendingOrderDraft.totalPrice > 0 && msg.pendingOrderDraft.productName && (
                        <button
                          type="button"
                          onClick={() =>
                            commitVoiceOrderDraft(msg.pendingOrderDraft!, msg.id)
                          }
                          className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Đúng - Lưu đơn
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveOrderDraft(msg.pendingOrderDraft!);
                          setDraftEditHint(true);
                          onSpeakText(
                            'Anh muốn sửa phần nào? Nói ví dụ: sửa giá thành 4 triệu nhé.'
                          );
                          startListeningWithAnimation();
                        }}
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Sửa lại
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDismissedActions((p) => ({ ...p, [msg.id]: true }));
                          setActiveOrderDraft(null);
                          setDraftEditHint(false);
                        }}
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}

                {/* Saved Order Actions (Part 1 post-save quick print/JPG) */}
                {msg.savedOrderSummary && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const found = orders.find((o) => o.id === msg.savedOrderSummary!.orderId);
                        if (found) onOpenOrderInvoice(found, { openBluetooth: true });
                      }}
                      className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                    >
                      In phiếu
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const found = orders.find((o) => o.id === msg.savedOrderSummary!.orderId);
                        if (found) onOpenOrderInvoice(found, { autoSaveJpg: true });
                      }}
                      className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Lưu JPG
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const found = orders.find((o) => o.id === msg.savedOrderSummary!.orderId);
                        if (found) onOpenOrderInvoice(found);
                      }}
                      className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Xem đơn
                    </button>
                  </div>
                )}

                {/* Part 4: Today's Notifications Summary List */}
                {msg.todayNotificationsSummary && (
                  <div className="p-3 rounded-2xl bg-white/55 border border-white/80 text-slate-900 space-y-2.5">
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {msg.todayNotificationsSummary.items.map((n, idx) => (
                        <div
                          key={n.id}
                          className="p-2 rounded-xl bg-white/65 border border-white text-xs flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-extrabold">
                              {idx + 1}. {n.appName} ·{' '}
                              {new Date(n.timestamp).toLocaleTimeString('vi-VN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                            <p className="font-bold text-slate-800">{n.sender}</p>
                            <p className="text-slate-700">{n.message}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onReadSingleNotification(n)}
                            className="btn-glass-secondary min-h-[30px] px-2 text-[11px] font-bold shrink-0 cursor-pointer"
                          >
                            Đọc
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleSend('Đọc thông báo hôm nay')}
                        className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Đọc lại
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClearTodayNotifications();
                          onSpeakText('Đã xóa lịch sử thông báo hôm nay');
                        }}
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Xóa lịch sử hôm nay
                      </button>
                    </div>
                  </div>
                )}

                {/* Part 6: Matching Orders Cards */}
                {msg.matchingOrders && msg.matchingOrders.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {msg.matchingOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="p-2.5 rounded-2xl bg-white/60 border border-white text-slate-900 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 text-xs">
                          <p className="font-extrabold">
                            #{ord.orderCode} — {ord.customerName}
                          </p>
                          <p className="truncate">
                            {ord.productName} · {formatVND(ord.totalPrice)} (Còn:{' '}
                            {formatVND(ord.remainingAmount)})
                          </p>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenOrderInvoice(ord)}
                            className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Xem / In
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenOrderInvoice(ord, { autoSaveJpg: true })}
                            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Lưu JPG
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Part 6: Explicit Delete Order Confirmation */}
                {msg.pendingDeleteOrder && !dismissedActions[msg.id] && (
                  <div className="p-3 rounded-2xl bg-red-500/15 border border-red-300/70 space-y-2">
                    <p className="text-xs font-extrabold">
                      Xác nhận xóa đơn #{msg.pendingDeleteOrder.orderCode} (
                      {msg.pendingDeleteOrder.customerName} — {msg.pendingDeleteOrder.productName})?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteOrder(msg.pendingDeleteOrder!.orderId);
                          setDismissedActions((p) => ({ ...p, [msg.id]: true }));
                        }}
                        className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Xác nhận xóa
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedActions((p) => ({ ...p, [msg.id]: true }))
                        }
                        className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Lottery Quick Station Chips */}
                {msg.lotteryStations && msg.lotteryStations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {msg.lotteryStations.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => void handleSend(`Xổ số đài ${st.name}`, { source: 'text' })}
                        className="btn-glass-secondary min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer"
                      >
                        {st.name}
                      </button>
                    ))}
                  </div>
                )}

                {/* Inline Lottery Official Result Card */}
                {msg.lotteryResult && (
                  <div className="p-3 rounded-2xl bg-white/65 border border-white/85 text-slate-900 space-y-2">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
                      <div>
                        <p className="text-xs font-extrabold text-indigo-800">
                          KQXS {msg.lotteryResult.stationName}
                        </p>
                        <p className="text-[10px] font-semibold text-slate-600">
                          {msg.lotteryResult.region}
                          {msg.lotteryResult.drawDate ? ` · ${msg.lotteryResult.drawDate}` : ''}
                          {msg.lotteryResult.sourceName ? ` · Nguồn: ${msg.lotteryResult.sourceName}` : ''}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                          msg.lotteryResult.status === 'available'
                            ? 'bg-emerald-500/20 text-emerald-800'
                            : 'bg-amber-500/20 text-amber-800'
                        }`}
                      >
                        {msg.lotteryResult.status === 'available'
                          ? 'Đã mở thưởng'
                          : msg.lotteryResult.status === 'not_drawn_yet'
                            ? 'Chưa mở thưởng'
                            : 'Chưa tải được'}
                      </span>
                    </div>
                    {msg.lotteryResult.status === 'available' &&
                    msg.lotteryResult.prizes &&
                    msg.lotteryResult.prizes.length > 0 ? (
                      <div className="space-y-1 text-xs">
                        {msg.lotteryResult.prizes.map((p) => (
                          <div
                            key={p.label}
                            className="flex items-start justify-between gap-2 py-0.5 border-b border-slate-200/60 last:border-none"
                          >
                            <span className="font-bold text-slate-700 shrink-0">{p.label}</span>
                            <span
                              className={`font-extrabold text-right tabular-nums ${
                                p.label.toLowerCase().includes('đặc biệt') ? 'text-rose-600 text-sm' : 'text-slate-900'
                              }`}
                            >
                              {p.numbers.join(' - ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs font-semibold text-slate-700">
                        {msg.lotteryResult.message}
                      </p>
                    )}
                  </div>
                )}

                {/* Inline Place Cards in Chat (no forced switch to Tab Web) */}
                {msg.placeCards && msg.placeCards.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {msg.placeCards.slice(0, 4).map((place, pIdx) => (
                      <div
                        key={pIdx}
                        className="p-2.5 rounded-2xl bg-white/65 border border-white text-slate-900 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-extrabold truncate">{place.name}</p>
                          <p className="text-[11px] text-slate-600 truncate">{place.address}</p>
                          <p className="text-[10px] font-bold text-amber-700">
                            ★ {place.rating} · {place.status}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            openDeepLink(
                              `comgooglemaps://?q=${encodeURIComponent(place.directionsQuery)}`,
                              `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.directionsQuery)}`
                            )
                          }
                          className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-bold shrink-0 cursor-pointer"
                        >
                          Mở Google Maps
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Map Actions (Open Google Maps or optional Tab Web view) */}
                {msg.webQuery && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        openDeepLink(
                          msg.embedType === 'maps_directions'
                            ? `comgooglemaps://?daddr=${encodeURIComponent(msg.webQuery!)}`
                            : `geo:0,0?q=${encodeURIComponent(msg.webQuery!)}`,
                          msg.embedType === 'maps_directions'
                            ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(msg.webQuery!)}`
                            : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(msg.webQuery!)}`
                        )
                      }
                      className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Mở Google Maps
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveEmbed({
                          type: msg.embedType === 'maps_directions' ? 'maps_directions' : 'maps_search',
                          title: `Kết quả: ${msg.webQuery}`,
                          embedUrl: msg.embedUrl || buildOsmEmbedUrl(),
                          externalUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(msg.webQuery!)}`,
                          placeCards: msg.placeCards,
                          expanded: true,
                        });
                        onNavigateTab('web');
                      }}
                      className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Xem bản đồ ở Tab Web
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start">
              <div className="app-card-muted px-4 py-2.5 text-xs font-bold flex items-center gap-2">
                <Icon3D name="assistant" size={28} className="animate-pulse" />
                <span>Trợ lý Vĩ Lương đang xử lý...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Center Big 3D Mic Trigger */}
        {!listening && (
          <div className="flex justify-center py-1">
            <button
              type="button"
              onClick={() => startListeningWithAnimation()}
              disabled={!settings.assistantEnabled}
              className="w-16 h-16 rounded-full bubble-3d-purple flex flex-col items-center justify-center text-white shadow-xl hover:scale-105 active:scale-95 transition-transform cursor-pointer disabled:opacity-45"
              title='Bấm để nói hoặc gọi "OK Trợ lý"'
            >
              <Icon3D name="mic" size={36} />
            </button>
          </div>
        )}

        {/* Compact Bottom Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend(undefined, { source: 'text' });
          }}
          className="flex items-center gap-2 pt-2 border-t border-white/40"
        >
          <button
            type="button"
            onClick={() =>
              listening ? stopListeningNow() : void startListeningWithAnimation()
            }
            disabled={!settings.assistantEnabled}
            className="btn-glass-secondary min-h-[44px] min-w-[44px] px-3 flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Nói với trợ lý"
          >
            <Icon3D name="mic" size={28} />
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!settings.assistantEnabled}
            placeholder={
              settings.assistantEnabled
                ? 'Nói "OK Trợ lý..." hoặc nhập lệnh...'
                : 'Trợ lý đang tắt'
            }
            className="flex-1 min-h-[44px] px-3.5 text-sm app-input"
          />

          <button
            type="submit"
            disabled={!settings.assistantEnabled || !input.trim() || loading}
            className="btn-glass-3d min-h-[44px] px-4 text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50"
          >
            Gửi
          </button>
        </form>
      </div>
    </div>
  );
};
