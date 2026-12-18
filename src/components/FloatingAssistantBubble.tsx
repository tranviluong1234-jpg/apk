import React, { useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { TabId } from '../types/app';
import {
  attachDoubleShakeListener,
  createAmbientNoiseMonitor,
  extractAfterWakeWord,
  getGlobalSelfAudioState,
  isEndConversationCommand,
  isExactWakeWord,
  isSelfAudio,
  isStopMusicCommand,
  playTingSound,
  requestAecMicrophone,
  stripAccentsLower,
} from '../utils/assistantEngine';
import {
  createUnifiedSpeechRecCtor,
  getBrowserSpeechRecCtor,
  getBridge,
  isNativeAndroid,
  nativeDismissFloatingBubble,
} from '../utils/capacitorBridge';
import { audioTaskManager } from '../services/audioTaskManager';
import { speakVietnamese } from '../utils/tts';

interface FloatingAssistantBubbleProps {
  appReady?: boolean;
  microphoneGranted?: boolean;
  assistantEnabled: boolean;
  backgroundEnabled: boolean;
  micPaused?: boolean;
  lockScreenEnabled: boolean;
  isScreenLocked: boolean;
  micSensitivityBoostPercent: number;
  noiseFilterMinDb: number;
  shakeAndPowerFallbackEnabled: boolean;
  tingSoundEnabled: boolean;
  antiSelfAudioEnabled: boolean;
  assistantVolume: number;
  activeTab: TabId;
  rainAlertMessage: string | null;
  onDismissRainAlert: () => void;
  onCommandDetected: (commandText: string) => void;
  onOpenAssistantTab: () => void;
  onWakeWordTriggeredToAssistant?: (remainder?: string) => void;
  onRequestUnlockFromLockScreen: () => Promise<boolean> | boolean;
  onDismissLockScreen?: () => void;
  onSensitivityChanged?: (nextPercent: number, reason: 'false_trigger' | 'miss_boost') => void;
  onSpeakLockMessage?: (text: string) => void;
  onMicDenied?: () => void;
  triggerWakeTestSignal?: number;
  triggerWakeRemainder?: string;
  triggerWakeSource?: 'passive_wake' | 'manual_test' | 'lock_test';
  lockTestMode?: boolean;
  onDismissLockTest?: () => void;
}

interface BrowserSpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

export function isSensitiveBusinessQuery(text: string): boolean {
  const n = stripAccentsLower(text);
  return (
    n.includes('don hang') ||
    n.includes('len don') ||
    n.includes('tao don') ||
    n.includes('xem don') ||
    n.includes('doanh thu') ||
    n.includes('loi nhuan') ||
    n.includes('so quy') ||
    n.includes('tien') ||
    n.includes('cong no') ||
    n.includes('con no') ||
    n.includes('khach hang') ||
    n.includes('khach ') ||
    n.includes('bao nhieu') ||
    n.includes('ban duoc') ||
    n.includes('ton kho') ||
    n.includes('kho may') ||
    n.includes('bao cao') ||
    n.includes('hoa don') ||
    n.includes('phieu ban') ||
    n.includes('xuat pdf') ||
    n.includes('in phieu') ||
    n.includes('thong bao') ||
    n.includes('tin nhan') ||
    n.includes('zalo') ||
    n.includes('messenger') ||
    n.includes('ngan hang') ||
    n.includes('chuyen khoan') ||
    n.includes('giao dich') ||
    n.includes('so dien thoai') ||
    n.includes('goi cho') ||
    n.includes('goi dien') ||
    n.includes('nhan tin') ||
    n.includes('cai dat') ||
    n.includes('sao luu') ||
    n.includes('api') ||
    n.includes('xoa ')
  );
}

export function getSafeLockScreenAnswer(text: string): string | null {
  const n = stripAccentsLower(text);
  if (n.includes('may gio') || n.includes('gio roi') || n.includes('bao nhieu gio')) {
    const nowStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return `Bây giờ là ${nowStr} anh Lương nhé.`;
  }
  if (n.includes('ngay may') || n.includes('thu may') || n.includes('hom nay ngay')) {
    const dateStr = new Date().toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Hôm nay là ${dateStr}.`;
  }
  return null;
}

export const FloatingAssistantBubble: React.FC<FloatingAssistantBubbleProps> = ({
  appReady = true,
  microphoneGranted = false,
  assistantEnabled,
  backgroundEnabled,
  micPaused = false,
  lockScreenEnabled,
  isScreenLocked,
  micSensitivityBoostPercent,
  noiseFilterMinDb,
  shakeAndPowerFallbackEnabled,
  tingSoundEnabled,
  antiSelfAudioEnabled,
  assistantVolume,
  activeTab,
  rainAlertMessage,
  onDismissRainAlert,
  onCommandDetected,
  onOpenAssistantTab,
  onWakeWordTriggeredToAssistant,
  onRequestUnlockFromLockScreen,
  onDismissLockScreen,
  onSensitivityChanged,
  onSpeakLockMessage,
  onMicDenied,
  triggerWakeTestSignal,
  triggerWakeRemainder,
  triggerWakeSource = 'manual_test',
  lockTestMode = false,
  onDismissLockTest,
}) => {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 390;
    const h = typeof window !== 'undefined' ? window.innerHeight : 844;
    return {
      x: Math.max(12, w - 76),
      y: Math.max(84, h - (w >= 1024 ? 92 : 164)),
    };
  });
  const [dragging, setDragging] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [manualText, setManualText] = useState('');
  const [speechUnavailable, setSpeechUnavailable] = useState(false);
  const [lockPrivacyNote, setLockPrivacyNote] = useState<string | null>(null);
  const [backupHint, setBackupHint] = useState<string | null>(null);
  const [holdProgress, setHoldProgress] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false });

  const wakeRecRef = useRef<BrowserSpeechRec | null>(null);
  const cmdRecRef = useRef<BrowserSpeechRec | null>(null);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const cmdRestartTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const greetingTimerRef = useRef<number | null>(null);
  const greetingSeqRef = useRef(0);

  // Strict single-ting, 40dB ambient filter, false trigger / miss counters & 2-step media verify
  const sessionActiveRef = useRef(false);
  const hasPlayedStartTingRef = useRef(false);
  const isActivelyListeningRef = useRef(false);
  const receivedSpeechRef = useRef(false);
  const ambientDbRef = useRef(45);
  const falseTriggerCountRef = useRef(0);
  const missCountRef = useRef(0);
  const twoStepRef = useRef<{ active: boolean; timer: number | null }>({
    active: false,
    timer: null,
  });
  const prevScreenLockedRef = useRef(isScreenLocked);

  const isForegroundRef = useRef(
    typeof document === 'undefined' ? true : !document.hidden
  );
  const [appIsForeground, setAppIsForeground] = useState(
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => ({
        x: Math.min(Math.max(10, prev.x), Math.max(10, window.innerWidth - 74)),
        y: Math.min(Math.max(12, prev.y), Math.max(12, window.innerHeight - 74)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const forceStopAllAudioAndTimers = () => {
    if (wakeRestartTimerRef.current) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    if (cmdRestartTimerRef.current) {
      window.clearTimeout(cmdRestartTimerRef.current);
      cmdRestartTimerRef.current = null;
    }
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (twoStepRef.current.timer) {
      window.clearTimeout(twoStepRef.current.timer);
      twoStepRef.current = { active: false, timer: null };
    }
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    greetingSeqRef.current += 1;
    if (greetingTimerRef.current) {
      window.clearTimeout(greetingTimerRef.current);
      greetingTimerRef.current = null;
    }
    isActivelyListeningRef.current = false;
    hasPlayedStartTingRef.current = false;
    setListening(false);
    try {
      wakeRecRef.current?.stop();
    } catch {
      // Ignore
    }
    wakeRecRef.current = null;
    try {
      cmdRecRef.current?.stop();
    } catch {
      // Ignore
    }
    cmdRecRef.current = null;
    getBridge()?.stopNativeSpeechRecognition?.().catch(() => {});
  };

  useEffect(() => {
    const handleVisibility = () => {
      const fg = !document.hidden;
      isForegroundRef.current = fg;
      setAppIsForeground(fg);
      if (!fg) {
        forceStopAllAudioAndTimers();
      }
    };
    const handlePageHide = () => {
      isForegroundRef.current = false;
      setAppIsForeground(false);
      forceStopAllAudioAndTimers();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      isForegroundRef.current = isActive;
      setAppIsForeground(isActive);
      if (!isActive) {
        forceStopAllAudioAndTimers();
      }
    }).then((h) => {
      appStateHandle = h;
    }).catch(() => {});

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      if (appStateHandle) {
        void appStateHandle.remove().catch(() => {});
      }
      forceStopAllAudioAndTimers();
    };
  }, []);

  // Double-shake hardware backup wake
  useEffect(() => {
    if (!assistantEnabled || !shakeAndPowerFallbackEnabled) return;
    return attachDoubleShakeListener(() => {
      if (!isActivelyListeningRef.current) {
        startQuickListen({ wakeWordDetected: true });
      }
    });
  }, [assistantEnabled, shakeAndPowerFallbackEnabled, isScreenLocked]);

  // External "Thử OK Trợ lý" / "Thử màn hình khóa ngay" or native lock-screen "ok trợ lý" wake signal
  useEffect(() => {
    if (!triggerWakeTestSignal || triggerWakeTestSignal <= 0) return;
    if (triggerWakeRemainder && triggerWakeRemainder.trim().length > 2) {
      startQuickListen({
        prefilled: triggerWakeRemainder.trim(),
        wakeWordDetected: true,
        source: triggerWakeSource,
      });
    } else {
      startQuickListen({
        wakeWordDetected: true,
        source: triggerWakeSource,
      });
    }
  }, [triggerWakeTestSignal, triggerWakeRemainder, triggerWakeSource]);

  const getSpeechRecCtor = () => createUnifiedSpeechRecCtor();

  const stopListening = (preserveInactivityTimer = false) => {
    if (!preserveInactivityTimer && silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (cmdRestartTimerRef.current) {
      window.clearTimeout(cmdRestartTimerRef.current);
      cmdRestartTimerRef.current = null;
    }
    greetingSeqRef.current += 1;
    if (greetingTimerRef.current) {
      window.clearTimeout(greetingTimerRef.current);
      greetingTimerRef.current = null;
    }
    isActivelyListeningRef.current = false;
    hasPlayedStartTingRef.current = false;
    try {
      cmdRecRef.current?.stop();
    } catch {
      // Ignore
    }
    cmdRecRef.current = null;
    setListening(false);
    audioTaskManager.endListening();
  };

  const effectiveScreenLocked = isScreenLocked || lockTestMode;

  const endAssistantSession = (options?: { dismissLock?: boolean }) => {
    stopListening(false);
    sessionActiveRef.current = false;
    setSessionActive(false);
    setQuickOpen(false);
    setTranscript('');
    setManualText('');
    setLockPrivacyNote(null);
    setBackupHint(null);
    setSpeechUnavailable(false);
    onDismissLockTest?.();

    if (isNativeAndroid()) {
      nativeDismissFloatingBubble();
    }
    if (options?.dismissLock ?? isScreenLocked) {
      getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
      onDismissLockScreen?.();
    }
  };

  // Auto-hide active session if assistant is disabled or lock screen is dismissed externally
  useEffect(() => {
    if (!assistantEnabled && sessionActiveRef.current) {
      endAssistantSession({ dismissLock: effectiveScreenLocked });
    }
  }, [assistantEnabled]);

  useEffect(() => {
    if (prevScreenLockedRef.current && !isScreenLocked) {
      if (sessionActiveRef.current && !quickOpen && !lockTestMode) {
        endAssistantSession({ dismissLock: false });
      }
      getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
    }
    prevScreenLockedRef.current = isScreenLocked;
  }, [isScreenLocked, quickOpen, lockTestMode]);

  const resetSilenceTimer = () => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
    }
    silenceTimerRef.current = window.setTimeout(() => {
      const missed = !receivedSpeechRef.current;
      endAssistantSession({ dismissLock: effectiveScreenLocked });
      if (missed) {
        const nextMiss = missCountRef.current + 1;
        missCountRef.current = nextMiss;
        if (nextMiss >= 3) {
          missCountRef.current = 0;
          const nextBoost = Math.min(60, micSensitivityBoostPercent + 20);
          onSensitivityChanged?.(nextBoost, 'miss_boost');
          const msg = 'Anh bấm giữ nút nguồn 2 giây để gọi em nhé';
          onSpeakLockMessage?.(msg);
        }
      }
    }, 7500);
  };

  const routeCommandWithLockPrivacy = async (cmd: string) => {
    if (isEndConversationCommand(cmd)) {
      endAssistantSession({ dismissLock: effectiveScreenLocked });
      return;
    }

    if (effectiveScreenLocked) {
      if (!isSensitiveBusinessQuery(cmd)) {
        const safeReply = getSafeLockScreenAnswer(cmd);
        if (safeReply) {
          setLockPrivacyNote(safeReply);
          onSpeakLockMessage?.(safeReply);
          resetSilenceTimer();
          return;
        }
      }

      const warn = isSensitiveBusinessQuery(cmd)
        ? 'Để xem đơn hàng, tin nhắn hoặc tiền bạc, anh mở khóa vân tay / khuôn mặt / mật khẩu trước giúp em nhé.'
        : 'Để mở ứng dụng và thực hiện lệnh này, anh mở khóa màn hình trước giúp em nhé.';
      setLockPrivacyNote(warn);
      onSpeakLockMessage?.(warn);
      const unlocked = await onRequestUnlockFromLockScreen();
      if (unlocked) {
        endAssistantSession({ dismissLock: false });
        onCommandDetected(cmd);
      } else {
        resetSilenceTimer();
      }
      return;
    }

    endAssistantSession({ dismissLock: false });
    onCommandDetected(cmd);
  };

  const startQuickListen = async (opts?: {
    prefilled?: string;
    wakeWordDetected?: boolean;
    skipGreeting?: boolean;
    source?: 'passive_wake' | 'manual_test' | 'lock_test' | 'bubble_tap';
  }) => {
    if (!assistantEnabled) return;
    if (!isForegroundRef.current || document.hidden) return;
    if (isActivelyListeningRef.current) return;
    // Bubble & overlay MUST only activate on an explicit wake trigger ("ok trợ lý") or within an already active session
    if (!opts?.wakeWordDetected && !sessionActiveRef.current) {
      return;
    }

    // When unlocked on Tab Web or any non-Assistant tab, passive "ok trợ lý" returns to Tab Trợ lý AI
    if (
      opts?.wakeWordDetected &&
      opts?.source === 'passive_wake' &&
      !effectiveScreenLocked &&
      activeTab !== 'assistant' &&
      onWakeWordTriggeredToAssistant
    ) {
      endAssistantSession({ dismissLock: false });
      onWakeWordTriggeredToAssistant(opts.prefilled);
      return;
    }

    sessionActiveRef.current = true;
    setSessionActive(true);
    setQuickOpen(true);
    setSpeechUnavailable(false);
    setLockPrivacyNote(null);

    if (opts?.prefilled && isEndConversationCommand(opts.prefilled)) {
      endAssistantSession({ dismissLock: effectiveScreenLocked });
      return;
    }

    if (opts?.prefilled && opts.prefilled.trim().length > 2) {
      const canPlayStartTing = isForegroundRef.current && !document.hidden;
      if (
        !hasPlayedStartTingRef.current &&
        canPlayStartTing &&
        audioTaskManager.canPlayListeningTing('bubble_mic')
      ) {
        hasPlayedStartTingRef.current = true;
        navigator.vibrate?.(30);
        playTingSound(tingSoundEnabled, assistantVolume, 'bắt đầu nghe');
      }
      const cmd = opts.prefilled.trim();
      setTranscript(cmd);
      window.setTimeout(() => {
        stopListening();
        routeCommandWithLockPrivacy(cmd);
      }, 380);
      return;
    }

    const SpeechRec = getSpeechRecCtor();
    if (!SpeechRec) {
      setSpeechUnavailable(true);
      stopListening(true);
      resetSilenceTimer();
      return;
    }

    try {
      wakeRecRef.current?.stop();
    } catch {
      // Ignore
    }

    const openMicAndRecognize = async () => {
      if (!sessionActiveRef.current || !isForegroundRef.current || document.hidden) return;

      const canPlayStartTing = isForegroundRef.current && !document.hidden;
      if (
        !hasPlayedStartTingRef.current &&
        canPlayStartTing &&
        audioTaskManager.canPlayListeningTing('bubble_mic')
      ) {
        hasPlayedStartTingRef.current = true;
        navigator.vibrate?.(30);
        playTingSound(tingSoundEnabled, assistantVolume, 'bắt đầu nghe');
      }

      if (!isNativeAndroid()) {
        await requestAecMicrophone();
      }
      if (!sessionActiveRef.current || !isForegroundRef.current || document.hidden) return;
      audioTaskManager.beginListening(true);

      isActivelyListeningRef.current = true;
      receivedSpeechRef.current = false;
      setListening(true);
      setTranscript(effectiveScreenLocked ? 'Nghe đây anh Lương' : 'Đang lắng nghe lệnh tiếng Việt...');
      resetSilenceTimer();

      const launchQuickRecognizer = () => {
        if (!isActivelyListeningRef.current || !isForegroundRef.current || document.hidden) {
          return;
        }
        try {
          const rec = new SpeechRec();
          rec.lang = 'vi-VN';
          rec.continuous = false;
          rec.interimResults = true;
          cmdRecRef.current = rec;

          let finalCaptured = '';
          rec.onresult = (event) => {
            const selfState = getGlobalSelfAudioState();
            let interim = '';
            let validSpeech = false;

            for (let i = event.resultIndex; i < event.results.length; i++) {
              const piece = event.results[i][0]?.transcript || '';

              if (
                antiSelfAudioEnabled &&
                (selfState.isMusicPlaying || selfState.isSpeakingOutput) &&
                isSelfAudio(piece, { title: selfState.songTitle, artist: selfState.songArtist })
              ) {
                continue;
              }

              validSpeech = true;
              if (event.results[i].isFinal) {
                finalCaptured += ` ${piece}`;
              } else {
                interim += piece;
              }
            }

            if (validSpeech) {
              receivedSpeechRef.current = true;
              missCountRef.current = 0;
              setBackupHint(null);
              resetSilenceTimer();
            }

            const live = (finalCaptured || interim).trim();
            if (live && !effectiveScreenLocked) {
              setTranscript(live);
            }

            if (finalCaptured.trim()) {
              const rawFinal = finalCaptured.trim();
              const cmd = extractAfterWakeWord(rawFinal) || rawFinal;
              if (isEndConversationCommand(rawFinal) || isEndConversationCommand(cmd)) {
                endAssistantSession({ dismissLock: effectiveScreenLocked });
                return;
              }
              stopListening();
              routeCommandWithLockPrivacy(cmd);
            }
          };

          rec.onerror = (ev?: { error?: string; message?: string }) => {
            stopListening(true);
            if (ev?.error === 'unavailable') {
              setSpeechUnavailable(true);
              setTranscript(ev.message || 'Thiết bị chưa bật dịch vụ nhận diện giọng nói Google.');
              resetSilenceTimer();
              return;
            }
            if (ev?.error !== 'no-speech' && ev?.error !== 'aborted') {
              setSpeechUnavailable(true);
            }
            resetSilenceTimer();
            if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
              onMicDenied?.();
            }
          };

          rec.onend = () => {
            if (isNativeAndroid()) {
              stopListening(true);
              resetSilenceTimer();
              return;
            }
            if (isActivelyListeningRef.current && isForegroundRef.current && !document.hidden) {
              cmdRestartTimerRef.current = window.setTimeout(() => {
                if (isActivelyListeningRef.current && isForegroundRef.current && !document.hidden) {
                  launchQuickRecognizer();
                }
              }, 500);
            } else {
              isActivelyListeningRef.current = false;
              setListening(false);
            }
          };

          rec.start();
        } catch {
          stopListening(true);
          setSpeechUnavailable(true);
          resetSilenceTimer();
        }
      };

      launchQuickRecognizer();
    };

    if (opts?.wakeWordDetected && !opts?.skipGreeting) {
      const seq = ++greetingSeqRef.current;
      if (greetingTimerRef.current) {
        window.clearTimeout(greetingTimerRef.current);
        greetingTimerRef.current = null;
      }
      const greetingText = 'Có tôi đây, bạn cần tôi giúp gì?';
      setTranscript(greetingText);

      let settled = false;
      let safetyTimer: number | null = null;
      const finishGreeting = () => {
        if (settled || greetingSeqRef.current !== seq) return;
        settled = true;
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        if (greetingTimerRef.current) {
          window.clearTimeout(greetingTimerRef.current);
        }
        greetingTimerRef.current = window.setTimeout(() => {
          greetingTimerRef.current = null;
          if (
            greetingSeqRef.current !== seq ||
            !sessionActiveRef.current ||
            !isForegroundRef.current ||
            document.hidden
          ) {
            return;
          }
          void openMicAndRecognize();
        }, 250);
      };

      safetyTimer = window.setTimeout(finishGreeting, 4500);
      speakVietnamese(greetingText, {
        volume: assistantVolume,
        enabled: true,
        interrupt: true,
        channel: 'assistant',
        onEnd: finishGreeting,
      });
      return;
    }

    await openMicAndRecognize();
  };

  // Global foreground Wake Word listener ("ok trợ lý") ONLY on Web browsers (Native Android uses AiForegroundService)
  useEffect(() => {
    const shouldListenGlobally =
      !isNativeAndroid() &&
      !micPaused &&
      appReady &&
      microphoneGranted &&
      appIsForeground &&
      assistantEnabled &&
      (backgroundEnabled || (isScreenLocked && lockScreenEnabled)) &&
      (activeTab !== 'assistant' || isScreenLocked) &&
      !sessionActive &&
      !quickOpen &&
      !listening;

    if (!shouldListenGlobally) {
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
    const effectiveMinDb = Math.max(
      22,
      Math.min(58, noiseFilterMinDb - Math.round(micSensitivityBoostPercent * 0.25))
    );

    const noiseMonitor = createAmbientNoiseMonitor((db) => {
      ambientDbRef.current = db;
    });

    const recordFalseTrigger = () => {
      const nextCount = falseTriggerCountRef.current + 1;
      falseTriggerCountRef.current = nextCount;
      if (nextCount >= 3) {
        falseTriggerCountRef.current = 0;
        const reduced = Math.max(-40, micSensitivityBoostPercent - 20);
        onSensitivityChanged?.(reduced, 'false_trigger');
        const warn = 'Em nghe nhầm nhiều quá, em giảm độ nhạy xuống rồi anh';
        setBackupHint(warn);
        onSpeakLockMessage?.(warn);
      }
    };

    const startSilentBackgroundWake = async () => {
      if (cancelled) return;
      const selfState = getGlobalSelfAudioState();
      if (antiSelfAudioEnabled && selfState.isMusicPlaying && !isNativeAndroid()) {
        await requestAecMicrophone();
      }
      if (cancelled) return;

      try {
        const wake = new SpeechRec();
        wake.lang = 'vi-VN';
        wake.continuous = true;
        wake.interimResults = true;
        wake.onresult = (event) => {
          const currentAudio = getGlobalSelfAudioState();

          for (let i = event.resultIndex; i < event.results.length; i++) {
            const phrase = event.results[i][0]?.transcript || '';
            if (antiSelfAudioEnabled && currentAudio.isSpeakingOutput) {
              continue;
            }
            const exactWake = isExactWakeWord(phrase);

            // 40dB ambient filter rejects soft TV / background chatter
            if (ambientDbRef.current < effectiveMinDb && !exactWake) {
              continue;
            }

            // 2-step confirmation when music/TV audio is playing
            if (antiSelfAudioEnabled && currentAudio.isMusicPlaying) {
              if (isStopMusicCommand(phrase) && event.results[i].isFinal) {
                falseTriggerCountRef.current = 0;
                if (twoStepRef.current.timer) {
                  window.clearTimeout(twoStepRef.current.timer);
                  twoStepRef.current = { active: false, timer: null };
                }
                try {
                  wake.stop();
                } catch {
                  // Ignore
                }
                onCommandDetected('dừng nhạc');
                break;
              }

              if (twoStepRef.current.active && event.results[i].isFinal) {
                const candidate = extractAfterWakeWord(phrase) || phrase.trim();
                if (
                  candidate.length >= 4 &&
                  !isSelfAudio(candidate, {
                    title: currentAudio.songTitle,
                    artist: currentAudio.songArtist,
                  })
                ) {
                  if (twoStepRef.current.timer) window.clearTimeout(twoStepRef.current.timer);
                  twoStepRef.current = { active: false, timer: null };
                  falseTriggerCountRef.current = 0;
                  try {
                    wake.stop();
                  } catch {
                    // Ignore
                  }
                  startQuickListen({ prefilled: candidate, wakeWordDetected: true, source: 'passive_wake' });
                  break;
                }
                continue;
              }

              if (!exactWake) {
                continue;
              }

              const rem = extractAfterWakeWord(phrase);
              if (!rem && !twoStepRef.current.active) {
                twoStepRef.current.active = true;
                twoStepRef.current.timer = window.setTimeout(() => {
                  twoStepRef.current = { active: false, timer: null };
                  recordFalseTrigger();
                }, 3500);
                continue;
              }
            }

            if (!exactWake) {
              if (event.results[i].isFinal && /\b(ok|o ke|tro ly)\b/i.test(stripAccentsLower(phrase))) {
                recordFalseTrigger();
              }
              continue;
            }

            if (ambientDbRef.current < Math.max(20, effectiveMinDb - 8)) {
              recordFalseTrigger();
              continue;
            }

            falseTriggerCountRef.current = 0;
            missCountRef.current = 0;
            if (twoStepRef.current.timer) {
              window.clearTimeout(twoStepRef.current.timer);
              twoStepRef.current = { active: false, timer: null };
            }

            try {
              wake.stop();
            } catch {
              // Ignore
            }
            const remainder = extractAfterWakeWord(phrase);
            if (remainder && isEndConversationCommand(remainder)) {
              endAssistantSession({ dismissLock: effectiveScreenLocked });
              break;
            }
            if (remainder.length > 3 && event.results[i].isFinal) {
              startQuickListen({ prefilled: remainder, wakeWordDetected: true, source: 'passive_wake' });
            } else {
              startQuickListen({ wakeWordDetected: true, source: 'passive_wake' });
            }
            break;
          }
        };
        wake.onerror = () => {};
        wake.onend = () => {
          if (
            !cancelled &&
            shouldListenGlobally &&
            isForegroundRef.current &&
            !document.hidden
          ) {
            wakeRestartTimerRef.current = window.setTimeout(() => {
              try {
                if (
                  !cancelled &&
                  shouldListenGlobally &&
                  isForegroundRef.current &&
                  !document.hidden
                ) {
                  wake.start();
                }
              } catch {
                // Silent restart error
              }
            }, 2500);
          }
        };
        if (isForegroundRef.current && !document.hidden) {
          wake.start();
          wakeRecRef.current = wake;
        }
      } catch {
        // Ignore permission rejection silently
      }
    };

    startSilentBackgroundWake();

    return () => {
      cancelled = true;
      noiseMonitor.stop();
      if (twoStepRef.current.timer) {
        window.clearTimeout(twoStepRef.current.timer);
        twoStepRef.current = { active: false, timer: null };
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
    appIsForeground,
    assistantEnabled,
    backgroundEnabled,
    micPaused,
    lockScreenEnabled,
    isScreenLocked,
    micSensitivityBoostPercent,
    noiseFilterMinDb,
    antiSelfAudioEnabled,
    activeTab,
    sessionActive,
    quickOpen,
    listening,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    setDragging(true);
    // 2s hold fallback gesture
    if (shakeAndPowerFallbackEnabled) {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      setHoldProgress(true);
      holdTimerRef.current = window.setTimeout(() => {
        setHoldProgress(false);
        if (!dragRef.current.moved) {
          dragRef.current.moved = true;
          startQuickListen({ wakeWordDetected: true });
        }
      }, 2000);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 6) {
      dragRef.current.moved = true;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
        setHoldProgress(false);
      }
    }
    const maxX = Math.max(12, window.innerWidth - 74);
    const maxY = Math.max(12, window.innerHeight - 74);
    setPos({
      x: Math.min(Math.max(10, dragRef.current.origX + dx), maxX),
      y: Math.min(Math.max(12, dragRef.current.origY + dy), maxY),
    });
  };

  const handlePointerUp = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      setHoldProgress(false);
    }
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setDragging(false);
    if (!wasMoved) {
      if (listening) {
        stopListening(true);
        resetSilenceTimer();
      } else {
        startQuickListen({ wakeWordDetected: true, skipGreeting: true, source: 'bubble_tap' });
      }
    }
  };

  // Single unified 3D Liquid Glass Floating Bubble (never fullscreen dark overlay)
  const showBubble = assistantEnabled && sessionActive;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 390;
  const placePillOnLeft = pos.x > viewportWidth * 0.45;
  const pillCaption =
    lockPrivacyNote ||
    backupHint ||
    transcript ||
    (effectiveScreenLocked
      ? 'Nghe đây anh Lương'
      : listening
        ? 'Đang nghe lệnh...'
        : 'Chạm bong bóng để nói lệnh');

  return (
    <>
      {showBubble && (
        <div
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
          }}
          className="fixed z-[75] flex items-center select-none pointer-events-none"
        >
          {/* Floating Liquid Glass Orb + Close badge */}
          <div className="relative w-16 h-16 shrink-0 pointer-events-auto">
            {(backgroundEnabled || listening) && (
              <span
                className={`absolute -inset-1.5 rounded-full border pointer-events-none ${
                  listening
                    ? 'border-cyan-300/80 animate-ping'
                    : 'border-violet-300/55 animate-pulse'
                }`}
              />
            )}
            <button
              type="button"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
                setHoldProgress(false);
                dragRef.current.active = false;
                setDragging(false);
              }}
              style={{ touchAction: 'none' }}
              title='Kéo thả tự do • Chạm để nghe/dừng • Bấm × để đóng'
              className={`w-16 h-16 rounded-full bubble-3d-purple text-white flex flex-col items-center justify-center shadow-2xl ${
                dragging ? 'scale-110 cursor-grabbing' : 'hover:scale-105 cursor-grab'
              } ${listening ? 'ring-2 ring-cyan-200/95' : ''} ${
                holdProgress ? 'ring-4 ring-amber-300 scale-110' : ''
              }`}
            >
              <div className="flex items-end justify-center gap-[3px] h-5">
                <span
                  className={`w-1 rounded-full bg-white/95 ${
                    listening || backgroundEnabled ? 'h-3.5 animate-pulse' : 'h-2'
                  }`}
                />
                <span
                  className={`w-1 rounded-full bg-cyan-200 ${
                    listening || backgroundEnabled ? 'h-5 animate-bounce' : 'h-3.5'
                  }`}
                />
                <span
                  className={`w-1 rounded-full bg-pink-200 ${
                    listening || backgroundEnabled ? 'h-4 animate-pulse' : 'h-2.5'
                  }`}
                />
                <span
                  className={`w-1 rounded-full bg-white/95 ${
                    listening || backgroundEnabled ? 'h-2.5 animate-bounce' : 'h-1.5'
                  }`}
                />
              </div>
              <span className="text-[9px] font-extrabold tracking-tight mt-0.5 leading-none">
                {listening ? 'Đang nghe' : effectiveScreenLocked ? 'Khóa' : 'OK AI'}
              </span>
            </button>

            <button
              type="button"
              aria-label="Đóng bong bóng trợ lý"
              onClick={(e) => {
                e.stopPropagation();
                endAssistantSession({ dismissLock: effectiveScreenLocked });
              }}
              className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-slate-900/90 border border-white/80 text-white text-xs font-extrabold flex items-center justify-center shadow-lg cursor-pointer hover:bg-rose-600 transition-colors"
            >
              ×
            </button>
          </div>

          {/* Attached Compact Floating Glass Caption Pill (never blocks screen) */}
          <div
            style={{
              position: 'absolute',
              top: '50%',
              transform: 'translateY(-50%)',
              ...(placePillOnLeft ? { right: '72px' } : { left: '72px' }),
            }}
            className={`pointer-events-auto w-max max-w-[230px] sm:max-w-[260px] rounded-2xl px-3 py-2 bg-slate-900/90 backdrop-blur-xl text-white shadow-2xl border space-y-1.5 ${
              lockPrivacyNote
                ? 'border-amber-300/75'
                : listening
                  ? 'border-cyan-300/75'
                  : 'border-violet-300/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-cyan-200">
              <span className="truncate">
                {effectiveScreenLocked
                  ? '🔒 Riêng tư · Ẩn đơn & tiền'
                  : listening
                    ? '🎙️ Đang nghe lệnh'
                    : '✨ Trợ lý Vĩ Lương'}
              </span>
              {!effectiveScreenLocked && (
                <button
                  type="button"
                  onClick={() => {
                    endAssistantSession({ dismissLock: false });
                    onOpenAssistantTab();
                  }}
                  className="text-[10px] font-bold text-white/80 hover:text-white underline shrink-0 cursor-pointer"
                >
                  Mở tab
                </button>
              )}
            </div>

            <p className="text-xs font-bold leading-snug text-white break-words">
              {pillCaption}
            </p>

            {effectiveScreenLocked && (
              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (listening) {
                      stopListening(true);
                      resetSilenceTimer();
                    } else {
                      startQuickListen({ wakeWordDetected: true, skipGreeting: true, source: 'bubble_tap' });
                    }
                  }}
                  className="px-2.5 py-1 rounded-xl bg-violet-500/80 hover:bg-violet-500 text-[11px] font-extrabold text-white cursor-pointer"
                >
                  {listening ? 'Dừng' : 'Nói'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    stopListening(true);
                    const unlocked = await onRequestUnlockFromLockScreen();
                    if (unlocked) {
                      endAssistantSession({ dismissLock: true });
                    } else {
                      resetSilenceTimer();
                    }
                  }}
                  className="px-2.5 py-1 rounded-xl bg-white/15 hover:bg-white/25 border border-white/30 text-[11px] font-bold text-white cursor-pointer"
                >
                  Mở khóa
                </button>
              </div>
            )}

            {!effectiveScreenLocked && (speechUnavailable || !listening) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualText.trim()) return;
                  const cmd = manualText.trim();
                  if (isEndConversationCommand(cmd)) {
                    endAssistantSession({ dismissLock: false });
                    return;
                  }
                  endAssistantSession({ dismissLock: false });
                  onCommandDetected(cmd);
                }}
                className="flex items-center gap-1.5 pt-0.5"
              >
                <input
                  type="text"
                  value={manualText}
                  onChange={(e) => {
                    setManualText(e.target.value);
                    resetSilenceTimer();
                  }}
                  placeholder="Gõ lệnh nhanh..."
                  className="min-w-0 flex-1 px-2.5 py-1 rounded-xl bg-white/15 border border-white/25 text-[11px] text-white placeholder:text-white/60 outline-none focus:border-cyan-300"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-xl bg-violet-500 hover:bg-violet-400 text-[11px] font-extrabold text-white shrink-0 cursor-pointer"
                >
                  Gửi
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
};

