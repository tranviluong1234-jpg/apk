import { App as CapacitorApp } from '@capacitor/app';
import { Geolocation } from '@capacitor/geolocation';
import { Network } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import React, { useEffect, useRef, useState } from 'react';
import { BellRing, CalendarPlus, Eye, ShoppingBag, Volume2, X } from 'lucide-react';
import { VIETNAMESE_BANKS } from './data/banks';
import {
  DEFAULT_CUSTOMERS,
  DEFAULT_INVENTORY,
  DEFAULT_MONITORED_APPS,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_ORDERS,
  DEFAULT_SETTINGS,
  OWNER_IDENTITY,
} from './data/defaults';
import {
  AppSettings,
  BankAccountSaved,
  CalendarReminderRecord,
  ChatMessage,
  Customer,
  GlobalErrorAlert,
  GoogleUserProfile,
  InventoryItem,
  LearnedHabits,
  MonitoredApp,
  NotificationItem,
  NotificationLogEntry,
  NotificationReadMode,
  Order,
  ParsedTransferAlert,
  TabId,
  WeatherState,
} from './types/app';
import { FloatingToastBubble } from './components/FloatingToastBubble';
import { LiquidMediaPlayer } from './components/LiquidMediaPlayer';
import { audioTaskManager } from './services/audioTaskManager';
import { showFloatingToast } from './services/toastBus';
import { hasOpenBackModal } from './utils/backNavigation';
import { formatVND, normalizeVNPhone } from './utils/format';
import {
  getSafeLockScreenAnswer,
  isSensitiveBusinessQuery,
} from './components/FloatingAssistantBubble';
import {
  fetchDetailedRainForecast,
  requestAecMicrophone,
  setCustomWakeWordRuntime,
  setGlobalTingEnabled,
  stripAccentsLower,
} from './utils/assistantEngine';
import {
  createUnifiedSpeechRecCtor,
  getBridge,
  isNativeAndroid,
  nativeAcknowledgeVoiceCommand,
  nativeCallPhone,
  nativeGetCurrentGps,
  nativeGetRecentNativeNotifications,
  nativeGetWakeAssistantStatus,
  nativeReplayLastNotificationTenTimes,
  nativeSetWakeAssistantEnabled,
  nativeShowNotification,
  nativeSyncNotificationTtsConfig,
  nativeSyncSystemBarTheme,
  nativeUpdateFloatingBubbleState,
  sanitizePhoneForDial,
  WakeAssistantRuntimeStatus,
} from './utils/capacitorBridge';
import {
  clearAllLearnedHabits,
  clearSingleHabitKey,
  computeAndSaveHabits,
  HabitKey,
  resetHabitLearningBlocklist,
} from './utils/habitEngine';
import {
  buildOrderReadBackSegments,
  dispatchActionTtsEvent,
  formatVNMoneySpeech,
  getGlobalAssistantVolume,
  getVoiceRuntimeState,
  initGlobalActionTtsListener,
  initNativeTtsStateListener,
  initPersistedAssistantVolume,
  initVoiceUnlockListeners,
  setActiveNativeBubbleSession,
  setGlobalAssistantVolume,
  setGlobalTtsMeta,
  setGlobalTtsSpeechRateConfig,
  speakVietnamese,
  subscribeAssistantVolume,
  subscribeVoiceRuntime,
  unlockAudioForSpeech,
  verifyDownloadedVoicePersonas,
  VoiceRuntimeState,
} from './utils/tts';
import {
  detectCustomerInquiry,
  recordCustomerInquiry,
} from './utils/customerInquiryStore';
import {
  parseIncomingTransferNotification,
  parseVietnameseMoneyPhrase,
} from './utils/voiceBusinessParser';
import { initFirebaseConfig } from './services/firebaseConfig';
import { stopMusic, stopVideo } from './services/mediaPlayerStore';
import {
  getGoogleAccessToken,
  getSavedGoogleProfile,
  googleSignIn,
  initGoogleAuth,
  profileFromFirebaseUser,
} from './services/googleAuth';
import {
  formatBackupDateParts,
  LocalDatabaseSnapshot,
  runSmartBackup,
} from './services/googleDriveSync';
import {
  getExpiringWarranties,
  removeOrderCalendarReminders,
  saveCalendarReminders,
  syncCalendarRemindersWithOrders,
  syncRemindersBatch,
  syncReminderToGoogleCalendar,
  upsertOrderCalendarReminders,
} from './services/googleCalendar';
import {
  initApiKeyManagerVault,
  probeOnlineAiConnectivity,
} from './services/apiKeyManager';
import { initServiceApiKeys } from './services/serviceKeys';
import {
  loadGpsPermissionPreference,
  loadShopLocationProfile,
} from './services/shopLocationService';
import {
  analyzeNotificationForProactivePrompt,
  getPendingStartupWorkTasks,
  isWithinProactiveQuietHours,
  loadProactiveSuggestions,
  PROACTIVE_GROUP_LABELS,
  ProactiveNotifSuggestion,
  saveProactiveSuggestions,
} from './services/proactiveNotificationAssistant';
import {
  installGlobalDiagnosticHooks,
  recordDiagnosticEvent,
} from './services/systemDiagnostics';
import { registerBackModalHandler, tryHandleTopModalBack } from './utils/backNavigation';
import { Icon3D, Icon3DName } from './components/Icon3D';
import { TabOverview } from './components/TabOverview';
import { OrderPrefill, TabOrders } from './components/TabOrders';
import { TabInventory } from './components/TabInventory';
import { TabCustomers } from './components/TabCustomers';
import { TabAssistant } from './components/TabAssistant';
import { AssistantMiniBrowserHandle } from './components/AssistantMiniBrowser';
import { ActiveEmbedState, TabWeb } from './components/TabWeb';
import { TabNotifications } from './components/TabNotifications';
import { TabHistory } from './components/TabHistory';
import { TabSettings } from './components/TabSettings';
import { InvoiceModal } from './components/InvoiceModal';
import { FloatingAssistantBubble } from './components/FloatingAssistantBubble';
import { DynamicWeatherIsland } from './components/DynamicWeatherIsland';
import {
  GoogleLoginRestoreModal,
  OnboardingRestoreStep,
} from './components/GoogleLoginRestoreModal';
import { LockScreenPermissionsModal } from './components/LockScreenPermissionsModal';

function pruneNotificationLogs(
  logs: NotificationLogEntry[],
  months: 1 | 2 | 3 = 3
): NotificationLogEntry[] {
  const validMonths: 1 | 2 | 3 = months === 1 || months === 2 || months === 3 ? months : 3;
  const cutoff = Date.now() - validMonths * 30 * 24 * 60 * 60 * 1000;
  return logs
    .filter((entry) => !entry.timestampMs || entry.timestampMs >= cutoff)
    .slice(0, 500);
}

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveStorageSafe(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / strict WebView storage restrictions
  }
}

const LEGACY_DEVICE_NAMES = new Set([
  'iPhone 16 Pro Max 256GB Titan Tự Nhiên',
  'MacBook Pro 14 M3 Pro 18GB / 512GB',
  'iPad Air M2 11 inch WiFi 128GB',
]);

function isLegacyDeviceImage(url?: string): boolean {
  return Boolean(url && url.includes('/src/assets/images/device_'));
}

function loadInventoryWithMigration(): InventoryItem[] {
  const hasSaved = (() => {
    try {
      return localStorage.getItem('vl_inventory') !== null;
    } catch {
      return false;
    }
  })();
  const saved = loadStorage<InventoryItem[]>('vl_inventory', DEFAULT_INVENTORY);
  if (!Array.isArray(saved)) return DEFAULT_INVENTORY;
  if (saved.length === 0) return hasSaved ? [] : DEFAULT_INVENTORY;

  let migratedCount = 0;
  const next = saved.map((item) => {
    const isLegacySample =
      LEGACY_DEVICE_NAMES.has(item.name) || isLegacyDeviceImage(item.imageUrl);
    if (!isLegacySample) return item;
    migratedCount += 1;
    const replacement =
      DEFAULT_INVENTORY.find((d) => d.id === item.id) || DEFAULT_INVENTORY[0];
    return {
      ...replacement,
      createdAt: item.createdAt || replacement.createdAt,
    };
  });

  if (
    migratedCount > 0 &&
    !next.some((item) => item.id === 'inv-4') &&
    DEFAULT_INVENTORY.some((d) => d.id === 'inv-4')
  ) {
    const inv4 = DEFAULT_INVENTORY.find((d) => d.id === 'inv-4');
    if (inv4) next.push(inv4);
  }

  return next;
}

function loadOrdersWithMigration(): Order[] {
  const saved = loadStorage<Order[]>('vl_orders', DEFAULT_ORDERS);
  if (!Array.isArray(saved)) return DEFAULT_ORDERS;
  return saved.map((o) => {
    if (
      o.id === 'ord-1' &&
      (LEGACY_DEVICE_NAMES.has(o.productName) || isLegacyDeviceImage(o.productImage))
    ) {
      return {
        ...DEFAULT_ORDERS[0],
        createdAt: o.createdAt || DEFAULT_ORDERS[0].createdAt,
        deliveryDate: o.deliveryDate || DEFAULT_ORDERS[0].deliveryDate,
      };
    }
    return o;
  });
}

function loadCustomersWithMigration(): Customer[] {
  const saved = loadStorage<Customer[]>('vl_customers', DEFAULT_CUSTOMERS);
  if (!Array.isArray(saved)) return DEFAULT_CUSTOMERS;
  return saved.map((c) => {
    if (c.id === 'cus-1' && LEGACY_DEVICE_NAMES.has(c.lastProduct)) {
      return {
        ...DEFAULT_CUSTOMERS[0],
        lastOrderDate: c.lastOrderDate || DEFAULT_CUSTOMERS[0].lastOrderDate,
      };
    }
    return c;
  });
}

function loadNotificationsWithMigration(): NotificationItem[] {
  const saved = loadStorage<NotificationItem[]>('vl_notifications', DEFAULT_NOTIFICATIONS);
  if (!Array.isArray(saved)) return DEFAULT_NOTIFICATIONS;
  return saved.map((n) => {
    if (n.id === 'notif-2' && n.message.includes('iPhone 16 Pro Max')) {
      return {
        ...DEFAULT_NOTIFICATIONS[1],
        timestamp: n.timestamp || DEFAULT_NOTIFICATIONS[1].timestamp,
      };
    }
    return n;
  });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    try {
      const saved = sessionStorage.getItem('vl_active_tab') as TabId | null;
      const valid: TabId[] = [
        'overview',
        'orders',
        'customers',
        'inventory',
        'assistant',
        'web',
        'notifications',
        'history',
        'settings',
      ];
      return saved && valid.includes(saved) ? saved : 'overview';
    } catch {
      return 'overview';
    }
  });

  const [visitedTabs, setVisitedTabs] = useState<TabId[]>(() =>
    activeTab === 'web' ? ['web'] : [activeTab, 'web']
  );

  const [showMiniBrowser, setShowMiniBrowser] = useState(true);
  const miniBrowserRef = useRef<AssistantMiniBrowserHandle | null>(null);
  const [activeEmbed, setActiveEmbed] = useState<ActiveEmbedState | null>(null);

  useEffect(() => {
    setVisitedTabs((prev) => (prev.includes(activeTab) ? prev : [...prev, activeTab]));
    try {
      sessionStorage.setItem('vl_active_tab', activeTab);
    } catch {
      // Ignore storage failure
    }
  }, [activeTab]);

  const [orders, setOrders] = useState<Order[]>(loadOrdersWithMigration);
  const [customers, setCustomers] = useState<Customer[]>(loadCustomersWithMigration);
  const [inventory, setInventory] = useState<InventoryItem[]>(loadInventoryWithMigration);
  const [settings, setSettings] = useState<AppSettings>(() => {
    const loaded = loadStorage<Partial<AppSettings>>('vl_settings', DEFAULT_SETTINGS);
    const hasExplicitPriority =
      loaded.onlinePriorityMode === 'prefer_online' || loaded.onlinePriorityMode === 'auto';
    const normalizedProjectId =
      !loaded.firebaseProjectId || loaded.firebaseProjectId === 'viluong-ai-business'
        ? DEFAULT_SETTINGS.firebaseProjectId
        : loaded.firebaseProjectId;
    return {
      ...DEFAULT_SETTINGS,
      ...loaded,
      firebaseProjectId: normalizedProjectId,
      assistantVolume: getGlobalAssistantVolume(),
      onlinePriorityMode: hasExplicitPriority ? loaded.onlinePriorityMode : 'prefer_online',
      apiSaverMode: hasExplicitPriority ? Boolean(loaded.apiSaverMode) : false,
    };
  });
  const [savedBank, setSavedBank] = useState<BankAccountSaved>(() =>
    loadStorage('vl_saved_bank', {
      bankId: OWNER_IDENTITY.defaultBankId,
      bankName: OWNER_IDENTITY.defaultBankName,
      accountNumber: OWNER_IDENTITY.defaultAccountNumber,
      accountOwner: OWNER_IDENTITY.accountOwner,
    })
  );
  const [apps, setApps] = useState<MonitoredApp[]>(() => loadStorage('vl_monitored_apps', DEFAULT_MONITORED_APPS));
  const [notifications, setNotifications] = useState<NotificationItem[]>(loadNotificationsWithMigration);
  const [notificationLogs, setNotificationLogs] = useState<NotificationLogEntry[]>(() => {
    const rawLogs = loadStorage<NotificationLogEntry[]>('vl_notification_logs', []);
    return pruneNotificationLogs(rawLogs, settings.historyRetentionMonths ?? 3);
  });
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadStorage('vl_chat_messages', [
      {
        id: 'welcome-1',
        role: 'assistant',
        text: 'Chào anh Trần Vĩ Lương! Em sẵn sàng nghe lệnh: mở nhạc, tạo đơn hàng, gọi điện cho khách, đọc thông báo Zalo/ngân hàng hoặc tìm quán ăn quanh Bình Tân.',
        timestamp: new Date().toISOString(),
      },
    ])
  );

  const [orderPrefill, setOrderPrefill] = useState<OrderPrefill | null>(null);
  const [previewOrder, setPreviewOrder] = useState<Order | null>(null);
  const [previewOpts, setPreviewOpts] = useState<{
    openBluetooth?: boolean;
    autoSaveJpg?: boolean;
  }>({});
  const [weather, setWeather] = useState<WeatherState | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [rainAlertMessage, setRainAlertMessage] = useState<string | null>(null);
  const [stormBadge, setStormBadge] = useState<{
    badgeText: string;
    pendingDeliveries: number;
  } | null>(null);
  const [incomingTransferAlert, setIncomingTransferAlert] =
    useState<ParsedTransferAlert | null>(null);
  const [latestTransferAlert, setLatestTransferAlert] =
    useState<ParsedTransferAlert | null>(null);
  const [showExistingOrderPicker, setShowExistingOrderPicker] = useState(false);
  const [calendarToast, setCalendarToast] = useState<string | null>(null);
  const [calendarReminders, setCalendarReminders] = useState<CalendarReminderRecord[]>(() => {
    try {
      return syncCalendarRemindersWithOrders(orders);
    } catch {
      return [];
    }
  });
  const [pendingCalendarPatchConfirm, setPendingCalendarPatchConfirm] = useState<
    CalendarReminderRecord[] | null
  >(null);
  const [googleAccessReady, setGoogleAccessReady] = useState<boolean>(() =>
    Boolean(getGoogleAccessToken())
  );
  const [postSaveReview, setPostSaveReview] = useState<{
    order: Order;
    segments: string[];
    phase: 'reading' | 'listening' | 'done';
    statusLine: string;
  } | null>(null);
  const [pendingAssistantCommand, setPendingAssistantCommand] = useState<string | null>(null);
  const [assistantWakeListenSignal, setAssistantWakeListenSignal] = useState(0);
  const [assistantWakeSkipTing, setAssistantWakeSkipTing] = useState(false);
  const [nativeWakeStatus, setNativeWakeStatus] = useState<WakeAssistantRuntimeStatus | null>(null);
  const [nativeWakeHydrated, setNativeWakeHydrated] = useState<boolean>(() => !isNativeAndroid());
  const [learnedHabits, setLearnedHabits] = useState<LearnedHabits>(() =>
    computeAndSaveHabits(orders, customers)
  );
  const [networkStatus, setNetworkStatus] = useState<'online' | 'offline'>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const [pendingSyncOrders, setPendingSyncOrders] = useState<string[]>(() =>
    loadStorage('vl_pending_sync_orders', [])
  );
  const [globalAlert, setGlobalAlert] = useState<GlobalErrorAlert | null>(null);
  const [openKeyGuideTrigger, setOpenKeyGuideTrigger] = useState(0);
  const [dismissedTopCustomerTip, setDismissedTopCustomerTip] = useState(false);
  const [googleProfile, setGoogleProfile] = useState<GoogleUserProfile | null>(() =>
    getSavedGoogleProfile()
  );
  const [loginRestoreModal, setLoginRestoreModal] = useState<{
    step: OnboardingRestoreStep;
  } | null>(null);
  const [voiceRuntime, setVoiceRuntime] = useState<VoiceRuntimeState>(() =>
    getVoiceRuntimeState()
  );
  const [isScreenLocked, setIsScreenLocked] = useState(false);
  const [micPaused, setMicPaused] = useState(false);
  const [showLockPermissionsModal, setShowLockPermissionsModal] = useState(false);
  const [showPinUnlockPrompt, setShowPinUnlockPrompt] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [wakeTestSignal, setWakeTestSignal] = useState(0);
  const [wakeTestRemainder, setWakeTestRemainder] = useState<string | undefined>(undefined);
  const [wakeTestSource, setWakeTestSource] = useState<'passive_wake' | 'manual_test' | 'lock_test'>('manual_test');
  const [lockTestMode, setLockTestMode] = useState(false);
  const [proactiveSuggestions, setProactiveSuggestions] = useState<ProactiveNotifSuggestion[]>(
    loadProactiveSuggestions
  );
  const proactiveSuggestionsRef = useRef<ProactiveNotifSuggestion[]>(proactiveSuggestions);
  const [activeProactiveBanner, setActiveProactiveBanner] =
    useState<ProactiveNotifSuggestion | null>(null);
  const [viewingProactiveOriginal, setViewingProactiveOriginal] =
    useState<ProactiveNotifSuggestion | null>(null);
  const unlockResolverRef = useRef<((ok: boolean) => void) | null>(null);

  const lastHourAnnouncedRef = useRef<number>(-1);
  const postSaveRecRef = useRef<{ stop: () => void } | null>(null);
  const postSaveSilenceRef = useRef<number | null>(null);
  const warrantyCheckedTodayRef = useRef(false);
  const habitDeliveryCheckedRef = useRef(false);
  const autoBackupRunningRef = useRef(false);
  const prevNetworkRef = useRef<'online' | 'offline'>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
  );
  const pendingSyncRef = useRef<string[]>(pendingSyncOrders);
  const calendarRemindersRef = useRef<CalendarReminderRecord[]>(calendarReminders);
  const lastSpokenErrorAtRef = useRef<number>(0);
  const currentStormSigRef = useRef<string>('');
  const lastStormSpokenSigRef = useRef<string>('');
  const dismissedStormSigRef = useRef<string>('');
  const stormAutoRepeatCountRef = useRef<number>(0);
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const mainScrollRef = useRef<HTMLElement>(null);
  const bottomNavRef = useRef<HTMLElement>(null);
  const [bottomBarHeight, setBottomBarHeight] = useState(86);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [exitToastVisible, setExitToastVisible] = useState(false);

  const activeTabRef = useRef<TabId>(activeTab);
  activeTabRef.current = activeTab;
  const tabHistoryRef = useRef<TabId[]>([]);
  const lastBackPressTimeRef = useRef<number>(0);
  const exitToastTimerRef = useRef<number | null>(null);
  const backStateRef = useRef({
    showPinUnlockPrompt: false,
    postSaveReview: false,
    incomingTransferAlert: false,
    pendingCalendarPatchConfirm: false,
    showLockPermissionsModal: false,
    loginRestoreModal: false,
    globalAlert: false,
  });
  backStateRef.current = {
    showPinUnlockPrompt: Boolean(showPinUnlockPrompt),
    postSaveReview: Boolean(postSaveReview),
    incomingTransferAlert: Boolean(incomingTransferAlert),
    pendingCalendarPatchConfirm: Boolean(pendingCalendarPatchConfirm),
    showLockPermissionsModal: Boolean(showLockPermissionsModal),
    loginRestoreModal: Boolean(loginRestoreModal),
    globalAlert: Boolean(globalAlert),
  };

  const [tabSlideDir, setTabSlideDir] = useState<'left' | 'right' | null>(null);
  const [swipeDragX, setSwipeDragX] = useState(0);
  const swipeTouchRef = useRef<{
    active: boolean;
    handled: boolean;
    locked: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    lastX: number;
    target: HTMLElement | null;
  }>({ active: false, handled: false, locked: 'none', startX: 0, startY: 0, lastX: 0, target: null });

  const TAB_SWIPE_THRESHOLD_PX = 64;
  const SYSTEM_EDGE_GUARD_PX = 24;

  const [assistantVolumeHydrated, setAssistantVolumeHydrated] = useState(false);

  useEffect(() => {
    void audioTaskManager.initPersistedMediaVolume(settingsRef.current.mediaVolume);
    return audioTaskManager.subscribeMediaVolume((nextVol) => {
      setSettings((prev) => (prev.mediaVolume === nextVol ? prev : { ...prev, mediaVolume: nextVol }));
    });
  }, []);

  useEffect(() => {
    if (isNativeAndroid()) {
      initNativeTtsStateListener();
    }
    void initPersistedAssistantVolume(settingsRef.current.assistantVolume).then((hydratedVol) => {
      setSettings((prev) =>
        prev.assistantVolume === hydratedVol ? prev : { ...prev, assistantVolume: hydratedVol }
      );
      setAssistantVolumeHydrated(true);
    });
    return subscribeAssistantVolume((nextVol) => {
      setSettings((prev) =>
        prev.assistantVolume === nextVol ? prev : { ...prev, assistantVolume: nextVol }
      );
    });
  }, []);

  const canHorizontalAncestorScroll = (startEl: HTMLElement | null, dx: number): boolean => {
    let el: HTMLElement | null = startEl;
    while (el && el !== mainScrollRef.current && el !== document.body) {
      const style = window.getComputedStyle(el);
      const isScrollableStyle =
        style.overflowX === 'auto' || style.overflowX === 'scroll';
      if (isScrollableStyle && el.scrollWidth > el.clientWidth + 4) {
        if (dx === 0) return true;
        const maxScrollLeft = el.scrollWidth - el.clientWidth;
        // Swiping left (dx < 0) scrolls content right; swiping right (dx > 0) scrolls content left
        if (dx < 0 && el.scrollLeft < maxScrollLeft - 2) return true;
        if (dx > 0 && el.scrollLeft > 2) return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  const resetSwipeGesture = () => {
    swipeTouchRef.current.active = false;
    swipeTouchRef.current.locked = 'none';
    swipeTouchRef.current.target = null;
    setSwipeDragX(0);
  };

  const handleMainTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1 || hasOpenBackModal()) {
      resetSwipeGesture();
      return;
    }
    const touch = e.touches[0];
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    // Leave left/right system gesture edges untouched to avoid colliding with Android Back gesture
    if (
      viewportWidth > 0 &&
      (touch.clientX < SYSTEM_EDGE_GUARD_PX || touch.clientX > viewportWidth - SYSTEM_EDGE_GUARD_PX)
    ) {
      resetSwipeGesture();
      return;
    }
    const activeSelection = typeof window !== 'undefined' ? window.getSelection()?.toString().trim() : '';
    if (activeSelection) {
      resetSwipeGesture();
      return;
    }
    const bs = backStateRef.current;
    if (
      bs.showPinUnlockPrompt ||
      bs.postSaveReview ||
      bs.incomingTransferAlert ||
      bs.pendingCalendarPatchConfirm ||
      bs.showLockPermissionsModal ||
      bs.loginRestoreModal ||
      bs.globalAlert
    ) {
      resetSwipeGesture();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      !target ||
      target.closest(
        'input, textarea, select, [type="range"], [role="slider"], canvas, iframe, video, audio, .leaflet-container, [data-no-tab-swipe="true"], [contenteditable="true"]'
      )
    ) {
      resetSwipeGesture();
      return;
    }
    swipeTouchRef.current = {
      active: true,
      handled: false,
      locked: 'none',
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      target,
    };
  };

  const handleMainTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const s = swipeTouchRef.current;
    if (!s.active || s.handled || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - s.startX;
    const dy = touch.clientY - s.startY;
    if (s.locked === 'none') {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.25) {
        if (canHorizontalAncestorScroll(s.target, dx)) {
          resetSwipeGesture();
          return;
        }
        s.locked = 'x';
      } else {
        s.locked = 'y';
        s.active = false;
        setSwipeDragX(0);
        return;
      }
    }
    if (s.locked !== 'x') return;
    s.lastX = touch.clientX;
    const currIdx = tabs.findIndex((t) => t.id === activeTabRef.current);
    const atStartEdge = currIdx <= 0 && dx > 0;
    const atEndEdge = currIdx >= tabs.length - 1 && dx < 0;
    const damp = atStartEdge || atEndEdge ? 0.14 : 0.34;
    const clamped = Math.max(-38, Math.min(38, Math.round(dx * damp)));
    setSwipeDragX(clamped);
  };

  const handleMainTouchEnd = () => {
    const s = swipeTouchRef.current;
    const wasActive = s.active;
    const wasLockedX = s.locked === 'x';
    const alreadyHandled = s.handled;
    const dx = s.lastX - s.startX;
    s.active = false;
    s.locked = 'none';
    s.target = null;
    setSwipeDragX(0);

    if (!wasActive || !wasLockedX || alreadyHandled) return;
    if (Math.abs(dx) < TAB_SWIPE_THRESHOLD_PX) return;
    const currIdx = tabs.findIndex((t) => t.id === activeTabRef.current);
    if (currIdx < 0) return;
    const nextIdx = dx < 0 ? Math.min(tabs.length - 1, currIdx + 1) : Math.max(0, currIdx - 1);
    if (nextIdx === currIdx) return;
    s.handled = true;
    setTabSlideDir(nextIdx > currIdx ? 'left' : 'right');
    handleSelectTab(tabs[nextIdx].id);
    window.setTimeout(() => setTabSlideDir(null), 240);
  };

  const handleSelectTab = (tabId: TabId) => {
    const prevTab = activeTabRef.current;
    if (tabId !== prevTab) {
      tabHistoryRef.current = [...tabHistoryRef.current.slice(-11), prevTab];
      try {
        window.history.pushState({ vlTab: tabId }, '');
      } catch {
        // Ignore history push error
      }
      setActiveTab(tabId);
    }
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleBeforeOpenWebCommand = (target: 'browser' | 'maps' | 'media') => {
    if (target === 'browser') {
      stopMusic(true);
      stopVideo(true);
      setActiveEmbed(null);
      miniBrowserRef.current?.setExpanded(true);
    } else if (target === 'maps') {
      stopMusic(true);
      stopVideo(true);
      miniBrowserRef.current?.setExpanded(false);
    } else if (target === 'media') {
      setActiveEmbed(null);
      miniBrowserRef.current?.setExpanded(false);
    }
  };

  const handleOpenShopSettings = () => {
    handleSelectTab('settings');
    window.setTimeout(() => {
      document.getElementById('shop-address-section')?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 180);
  };

  const [appReady, setAppReady] = useState(false);

  useEffect(() => saveStorageSafe('vl_orders', orders), [orders]);
  useEffect(() => saveStorageSafe('vl_customers', customers), [customers]);
  useEffect(() => saveStorageSafe('vl_inventory', inventory), [inventory]);
  useEffect(() => saveStorageSafe('vl_settings', settings), [settings]);
  useEffect(() => saveStorageSafe('vl_saved_bank', savedBank), [savedBank]);
  useEffect(() => {
    try {
      localStorage.setItem('vl_monitored_apps', JSON.stringify(apps));
    } catch {
      try {
        localStorage.setItem(
          'vl_monitored_apps',
          JSON.stringify(apps.map((a) => ({ ...a, iconBase64: undefined })))
        );
      } catch {
        // Ignore strict WebView storage restrictions
      }
    }
  }, [apps]);
  useEffect(() => saveStorageSafe('vl_notifications', notifications), [notifications]);
  useEffect(
    () =>
      saveStorageSafe(
        'vl_notification_logs',
        pruneNotificationLogs(notificationLogs, settings.historyRetentionMonths ?? 3)
      ),
    [notificationLogs, settings.historyRetentionMonths]
  );
  useEffect(() => {
    const months = settings.historyRetentionMonths ?? 3;
    setNotificationLogs((prev) => {
      const pruned = pruneNotificationLogs(prev, months);
      return pruned.length === prev.length ? prev : pruned;
    });
  }, [settings.historyRetentionMonths]);
  useEffect(() => saveStorageSafe('vl_chat_messages', messages), [messages]);
  useEffect(() => {
    calendarRemindersRef.current = calendarReminders;
    saveCalendarReminders(calendarReminders);
  }, [calendarReminders]);
  useEffect(() => {
    pendingSyncRef.current = pendingSyncOrders;
    saveStorageSafe('vl_pending_sync_orders', pendingSyncOrders);
  }, [pendingSyncOrders]);
  useEffect(() => {
    proactiveSuggestionsRef.current = proactiveSuggestions;
    saveProactiveSuggestions(proactiveSuggestions);
  }, [proactiveSuggestions]);
  const startupPendingRemindedRef = useRef(false);
  useEffect(() => {
    installGlobalDiagnosticHooks();
  }, []);

  useEffect(() => {
    if (startupPendingRemindedRef.current) return;
    startupPendingRemindedRef.current = true;
    const savedTasks = getPendingStartupWorkTasks(proactiveSuggestionsRef.current);
    if (savedTasks.length === 0) return;
    const topTask = savedTasks[0];
    setActiveProactiveBanner((cur) => cur || topTask);
    showFloatingToast({
      severity: 'info',
      title: `Có ${savedTasks.length} công việc đã lưu từ thông báo`,
      message: topTask.shortSummary,
      durationMs: 4500,
    });
    if (settingsRef.current.assistantEnabled && settingsRef.current.assistantReadAloud) {
      window.setTimeout(() => {
        speakVietnamese(
          `Anh Lương ơi, còn ${savedTasks.length} việc đã lưu trong lịch sử chưa xử lý: ${topTask.shortSummary}`,
          {
            volume: settingsRef.current.assistantVolume,
            persona: settingsRef.current.voicePersona,
            enabled: settingsRef.current.assistantEnabled,
            interrupt: false,
            channel: 'notification',
          }
        );
      }, 1600);
    }
  }, []);

  useEffect(() => {
    if (!viewingProactiveOriginal) return;
    return registerBackModalHandler('app-proactive-original-modal', () => {
      setViewingProactiveOriginal(null);
      return true;
    });
  }, [viewingProactiveOriginal]);

  useEffect(() => {
    try {
      setLearnedHabits(computeAndSaveHabits(orders, customers));
    } catch {
      // Ignore habit compute errors
    }
  }, [orders, customers]);

  const replayTimersRef = useRef<number[]>([]);
  const handleIncomingNotificationRef = useRef<
    (item: NotificationItem, opts?: { skipJsTts?: boolean; logLine?: string }) => void
  >(() => {});

  // Wait until React mounts first frame & appStateChange listener is attached before hiding SplashScreen
  useEffect(() => {
    let cancelled = false;
    let appStateHandle: { remove: () => Promise<void> } | null = null;
    let timerId: number | null = null;

    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (cancelled) return;
      if (isActive) {
        setAppReady(true);
      }
    })
      .then((h) => {
        appStateHandle = h;
      })
      .catch(() => {});

    const rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        void SplashScreen.hide()
          .catch(() => {})
          .finally(() => {
            if (!cancelled) {
              setAppReady(true);
            }
          });
      }, 150);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      void appStateHandle?.remove().catch(() => {});
    };
  }, []);

  // Keep native Android status bar & navigation bar colors + icon contrast synchronized with active theme
  useEffect(() => {
    nativeSyncSystemBarTheme(settings.theme);
  }, [settings.theme]);

  // Deferred startup: Preferences, Filesystem, Voice Personas & non-crashing Permissions check ONLY after appReady
  useEffect(() => {
    if (!appReady) return;
    initVoiceUnlockListeners();
    void initApiKeyManagerVault().catch(() => {});
    void initServiceApiKeys().catch(() => {});
    void verifyDownloadedVoicePersonas()
      .then((verified) => {
        setSettings((prev) => ({ ...prev, downloadedVoices: verified }));
      })
      .catch(() => {});

    // Non-blocking runtime permission, shop location & installed apps hydration
    void (async () => {
      try {
        const [savedShop, savedGpsPref] = await Promise.all([
          loadShopLocationProfile().catch(() => null),
          loadGpsPermissionPreference().catch(() => null),
        ]);

        if (savedShop?.shopAddress) {
          setSettings((prev) => ({
            ...prev,
            businessName: savedShop.businessName || prev.businessName,
            shopAddress: savedShop.shopAddress,
            ownerPhone: savedShop.ownerPhone || prev.ownerPhone,
            shopLat: typeof savedShop.shopLat === 'number' ? savedShop.shopLat : prev.shopLat,
            shopLon: typeof savedShop.shopLon === 'number' ? savedShop.shopLon : prev.shopLon,
            shopAddressConfigured: Boolean(savedShop.configured && savedShop.shopAddress.trim()),
          }));
        }

        const bridge = getBridge();
        if (bridge?.getPermissionStatuses) {
          const st = await bridge.getPermissionStatuses();
          setSettings((prev) => ({
            ...prev,
            permissions: {
              ...prev.permissions,
              notifications: Boolean(st?.notifications),
              microphone: Boolean(st?.microphone),
              background247: Boolean(st?.background247),
              batteryUnrestricted: Boolean(st?.batteryUnrestricted),
              lockScreen: Boolean(st?.lockScreen),
              overlay: Boolean(st?.overlay),
              gps: Boolean(st?.gps),
              gpsPermanentlyDenied: Boolean(st?.gpsPermanentlyDenied && !st?.gps),
              contactsAndSms: Boolean(st?.contactsAndSms),
            },
          }));
        } else if (!isNativeAndroid() && typeof navigator !== 'undefined' && 'permissions' in navigator) {
          const [micPerm, geoPerm] = await Promise.all([
            navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null),
            navigator.permissions.query({ name: 'geolocation' as PermissionName }).catch(() => null),
          ]);
          setSettings((prev) => ({
            ...prev,
            permissions: {
              ...prev.permissions,
              microphone: micPerm ? micPerm.state === 'granted' : prev.permissions.microphone,
              gps:
                geoPerm?.state === 'granted'
                  ? true
                  : geoPerm?.state === 'denied'
                    ? false
                    : savedGpsPref !== null
                      ? savedGpsPref
                      : prev.permissions.gps,
            },
          }));
        } else if (savedGpsPref !== null) {
          setSettings((prev) => ({
            ...prev,
            permissions: {
              ...prev.permissions,
              gps: savedGpsPref,
            },
          }));
        }

        const appsHydrateTimer = window.setTimeout(() => {
          if (isNativeAndroid() && bridge?.getInstalledApps) {
            void bridge
              .getInstalledApps()
              .then((installedRes) => {
                if (installedRes?.apps && installedRes.apps.length > 0) {
                  setApps((prevApps) => {
                    const prevSel = new Map(prevApps.map((a) => [a.packageName, a.selected]));
                    const prevIcons = new Map(prevApps.map((a) => [a.packageName, a.iconBase64]));
                    return installedRes.apps
                      .filter((a) => a.installed !== false)
                      .map((a) => ({
                        ...a,
                        iconBase64: a.iconBase64 || prevIcons.get(a.packageName) || undefined,
                        installed: true,
                        selected: prevSel.has(a.packageName)
                          ? Boolean(prevSel.get(a.packageName))
                          : Boolean(a.selected),
                      }));
                  });
                }
              })
              .catch(() => {});
          }
        }, 900);
        void appsHydrateTimer;
      } catch {
        // Never crash app startup if permission APIs fail or return denied
      }
    })();

    const prewarmTabsTimer = window.setTimeout(() => {
      setVisitedTabs((prev) => Array.from(new Set<TabId>([...prev, 'orders', 'assistant'])));
    }, 320);

    const cleanupActionTts = initGlobalActionTtsListener(() => settingsRef.current);
    const unsub = subscribeVoiceRuntime(setVoiceRuntime);
    return () => {
      window.clearTimeout(prewarmTabsTimer);
      cleanupActionTts();
      unsub();
      replayTimersRef.current.forEach((t) => window.clearTimeout(t));
      replayTimersRef.current = [];
    };
  }, [appReady]);

  // Android Hardware Back Button & Gesture Navigation Handler
  useEffect(() => {
    let backListenerHandle: { remove: () => Promise<void> } | null = null;
    let isCancelled = false;

    const handlePopState = () => {
      if (tryHandleTopModalBack()) {
        return;
      }
      if (tabHistoryRef.current.length > 0) {
        const prevTab = tabHistoryRef.current.pop()!;
        setActiveTab(prevTab);
        return;
      }
      if (activeTabRef.current !== 'overview') {
        setActiveTab('overview');
      }
    };

    window.addEventListener('popstate', handlePopState);

    void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (tryHandleTopModalBack()) {
        return;
      }

      const bs = backStateRef.current;
      if (bs.showPinUnlockPrompt) {
        setShowPinUnlockPrompt(false);
        unlockResolverRef.current?.(false);
        unlockResolverRef.current = null;
        return;
      }
      if (bs.postSaveReview) {
        stopPostSaveListener();
        setPostSaveReview(null);
        return;
      }
      if (bs.incomingTransferAlert) {
        setIncomingTransferAlert(null);
        setShowExistingOrderPicker(false);
        return;
      }
      if (bs.pendingCalendarPatchConfirm) {
        setPendingCalendarPatchConfirm(null);
        return;
      }
      if (bs.showLockPermissionsModal) {
        setShowLockPermissionsModal(false);
        return;
      }
      if (bs.loginRestoreModal) {
        setLoginRestoreModal(null);
        return;
      }
      if (bs.globalAlert) {
        setGlobalAlert(null);
        return;
      }

      if (tabHistoryRef.current.length > 0) {
        if (canGoBack && window.history.length > 1) {
          window.history.back();
        } else {
          const prevTab = tabHistoryRef.current.pop()!;
          setActiveTab(prevTab);
        }
        return;
      }

      if (activeTabRef.current !== 'overview') {
        if (canGoBack && window.history.length > 1) {
          window.history.back();
        } else {
          setActiveTab('overview');
        }
        return;
      }

      // Already on Trang chủ (overview): require 2 back presses within 2 seconds before exit
      const now = Date.now();
      if (now - lastBackPressTimeRef.current < 2000) {
        if (exitToastTimerRef.current) {
          window.clearTimeout(exitToastTimerRef.current);
          exitToastTimerRef.current = null;
        }
        setExitToastVisible(false);
        void CapacitorApp.exitApp();
        return;
      }

      lastBackPressTimeRef.current = now;
      setExitToastVisible(true);
      if (exitToastTimerRef.current) {
        window.clearTimeout(exitToastTimerRef.current);
      }
      exitToastTimerRef.current = window.setTimeout(() => {
        setExitToastVisible(false);
        exitToastTimerRef.current = null;
      }, 2000);
    })
      .then((handle) => {
        if (isCancelled) {
          void handle.remove().catch(() => {});
        } else {
          backListenerHandle = handle;
        }
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
      window.removeEventListener('popstate', handlePopState);
      if (exitToastTimerRef.current) {
        window.clearTimeout(exitToastTimerRef.current);
        exitToastTimerRef.current = null;
      }
      void backListenerHandle?.remove().catch(() => {});
    };
  }, []);

  // Measure fixed bottom tab bar height & visualViewport keyboard offset so content never hides behind either
  useEffect(() => {
    const navEl = bottomNavRef.current;
    let ro: ResizeObserver | null = null;
    const syncBarHeight = () => {
      if (navEl) {
        const h = Math.round(navEl.getBoundingClientRect().height);
        if (h > 0) setBottomBarHeight(h);
      }
    };
    syncBarHeight();
    if (navEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncBarHeight);
      ro.observe(navEl);
    }

    const vv = window.visualViewport;
    let baselineHeight = Math.max(window.innerHeight, vv?.height || 0);
    let nativeKbVisible = false;
    let nativeKbDp = 0;
    let scrollTimer: number | null = null;
    const scrollFocusedFieldIntoView = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return;
      const tag = el.tagName;
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable;
      if (!isEditable) return;
      if (tag === 'INPUT') {
        const inputType = (el as HTMLInputElement).type;
        if (inputType === 'checkbox' || inputType === 'radio' || inputType === 'range' || inputType === 'file') {
          return;
        }
      }
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch {
          // Ignore older WebView scrollIntoView option errors
        }
      }, 150);
    };

    const syncKeyboardOffset = () => {
      const currentH = Math.max(window.innerHeight, vv?.height || 0);
      if (!nativeKbVisible && currentH > baselineHeight) {
        baselineHeight = currentH;
      }
      const vvGap = vv ? Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop))) : 0;
      const winGap = Math.max(0, Math.round(baselineHeight - currentH));
      const nativeGap = nativeKbVisible ? Math.max(180, Math.round(nativeKbDp)) : 0;
      const gap = Math.max(vvGap, winGap, nativeGap);
      const nextOffset = gap > 72 ? gap : 0;
      setKeyboardOffset(nextOffset);
      if (nextOffset > 100) {
        scrollFocusedFieldIntoView();
      }
    };
    const handleFocusIn = () => {
      syncKeyboardOffset();
      scrollFocusedFieldIntoView();
    };
    vv?.addEventListener('resize', syncKeyboardOffset);
    vv?.addEventListener('scroll', syncKeyboardOffset);
    window.addEventListener('resize', () => {
      syncBarHeight();
      syncKeyboardOffset();
    });
    document.addEventListener('focusin', handleFocusIn, true);

    let kbHandle: { remove: () => Promise<void> } | null = null;
    let kbCancelled = false;
    const kbBridge = getBridge();
    if (kbBridge?.addListener) {
      void kbBridge
        .addListener('nativeKeyboardChange', (payload: { visible?: boolean; heightDp?: number }) => {
          nativeKbVisible = Boolean(payload?.visible);
          nativeKbDp = typeof payload?.heightDp === 'number' ? payload.heightDp : 0;
          syncKeyboardOffset();
        })
        .then((h) => {
          if (kbCancelled) {
            void h.remove().catch(() => {});
          } else {
            kbHandle = h;
          }
        })
        .catch(() => {});
    }

    return () => {
      kbCancelled = true;
      ro?.disconnect();
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      vv?.removeEventListener('resize', syncKeyboardOffset);
      vv?.removeEventListener('scroll', syncKeyboardOffset);
      window.removeEventListener('resize', syncBarHeight);
      document.removeEventListener('focusin', handleFocusIn, true);
      void kbHandle?.remove().catch(() => {});
    };
  }, []);

  // Keep runtime wake-word & ting sound preference in sync on both Web and Android
  useEffect(() => {
    setCustomWakeWordRuntime(settings.customWakeWord);
    setGlobalTingEnabled(settings.tingSoundEnabled !== false);
  }, [settings.customWakeWord, settings.tingSoundEnabled]);

  // Sync Lock-Screen Assistant, wakeMicEnabled & custom wake word config ONLY after appReady + native wake hydration
  useEffect(() => {
    if (!appReady) return;
    if (isNativeAndroid() && !nativeWakeHydrated) return;
    const bridge = getBridge();
    if (!bridge) return;
    const wakeEnabled =
      !micPaused &&
      Boolean(settings.backgroundAssistantEverywhere ?? settings.wakeWordEnabled);
    bridge
      .setLockScreenAssistantConfig?.({
        enabled: settings.lockScreenAssistantEnabled !== false,
        wakeMicEnabled: wakeEnabled,
        sensitivityBoost: settings.micSensitivityBoostPercent ?? 0,
        minNoiseDb: settings.noiseFilterMinDb ?? 40,
        customWakeWord: settings.customWakeWord?.trim() || 'OK trợ lý',
        tingSoundEnabled: settings.tingSoundEnabled !== false,
        pocketSensorEnabled: settings.pocketSensorEnabled === true,
      })
      .catch(() => {});
  }, [
    appReady,
    nativeWakeHydrated,
    micPaused,
    settings.wakeWordEnabled,
    settings.backgroundAssistantEverywhere,
    settings.lockScreenAssistantEnabled,
    settings.micSensitivityBoostPercent,
    settings.noiseFilterMinDb,
    settings.shakeAndPowerFallbackEnabled,
    settings.customWakeWord,
    settings.tingSoundEnabled,
    settings.pocketSensorEnabled,
  ]);

  // Sync monitored packages to Android NotificationReaderService ONLY after appReady
  useEffect(() => {
    if (!appReady) return;
    const bridge = getBridge();
    if (!bridge?.setMonitoredPackages) return;
    const pkgs = apps.filter((a) => a.installed && a.selected).map((a) => a.packageName);
    bridge.setMonitoredPackages({ packages: pkgs }).catch(() => {});
  }, [appReady, apps]);

  // Keep web/JS TTS speech rate in sync immediately
  useEffect(() => {
    setGlobalTtsSpeechRateConfig(
      settings.speechRate ?? 1.0,
      settings.shareSpeechRateWithNotifications !== false
    );
  }, [settings.speechRate, settings.shareSpeechRateWithNotifications]);

  // Sync native Android NotificationReaderService TTS config (including speechRate & DND toggle) after hydration
  useEffect(() => {
    const ttsEnabledForNotifs =
      settings.assistantEnabled && (settings.notificationReadMode || 'selected') !== 'off';
    const speechRate = settings.speechRate ?? 1.0;
    const shareRate = settings.shareSpeechRateWithNotifications !== false;
    const readDuringDnd = Boolean(settings.readNotificationsDuringDnd);

    setGlobalTtsMeta({
      enabled: ttsEnabledForNotifs,
      persona: settings.voicePersona,
      speechRate,
      shareSpeechRateWithNotifications: shareRate,
      readDuringDnd,
    });

    if (!appReady || !assistantVolumeHydrated) return;
    setGlobalAssistantVolume(settings.assistantVolume, { syncNative: false });
    void nativeSyncNotificationTtsConfig({
      enabled: ttsEnabledForNotifs,
      readMode: settings.notificationReadMode || 'selected',
      volume: settings.assistantVolume,
      persona: settings.voicePersona,
      speechRate,
      shareSpeechRateWithNotifications: shareRate,
      readDuringDnd,
    }).catch(() => {});
  }, [
    appReady,
    assistantVolumeHydrated,
    settings.assistantEnabled,
    settings.notificationReadMode,
    settings.assistantVolume,
    settings.voicePersona,
    settings.speechRate,
    settings.shareSpeechRateWithNotifications,
    settings.readNotificationsDuringDnd,
  ]);

  // Listen to native Android lockScreenWake, deviceLockState and nativeNotification events ONLY after appReady
  useEffect(() => {
    if (!appReady) return;
    const bridge = getBridge();
    if (!bridge?.addListener) return;
    let wakeHandle: { remove: () => Promise<void> } | null = null;
    let wakeStateHandle: { remove: () => Promise<void> } | null = null;
    let appStateHandle: { remove: () => Promise<void> } | null = null;
    let voiceCmdHandle: { remove: () => Promise<void> } | null = null;
    let bubbleStateHandle: { remove: () => Promise<void> } | null = null;
    let permsHandle: { remove: () => Promise<void> } | null = null;
    let lockStateHandle: { remove: () => Promise<void> } | null = null;
    let notifHandle: { remove: () => Promise<void> } | null = null;
    let openTabHandle: { remove: () => Promise<void> } | null = null;
    const recentSigMap = new Map<string, number>();

    const applyWakeStatusFromNative = (st: WakeAssistantRuntimeStatus | null) => {
      if (!st) return;
      setNativeWakeStatus(st);
      const nativeMaster = Boolean(st.wakeWordMasterEnabled);
      setSettings((prev) => {
        const curMaster = Boolean(prev.backgroundAssistantEverywhere ?? prev.wakeWordEnabled);
        const nextMicPerm =
          typeof st.recordAudioGranted === 'boolean' ? st.recordAudioGranted : prev.permissions.microphone;
        if (curMaster === nativeMaster && prev.permissions.microphone === nextMicPerm) {
          return prev;
        }
        return {
          ...prev,
          backgroundAssistantEverywhere: nativeMaster,
          wakeWordEnabled: nativeMaster,
          permissions: {
            ...prev.permissions,
            microphone: nextMicPerm,
          },
        };
      });
    };

    const syncRealPermissionsFromNative = () => {
      void bridge.getPermissionStatuses?.()
        .then((st) => {
          if (!st) return;
          setSettings((prev) => ({
            ...prev,
            permissions: {
              ...prev.permissions,
              notifications: Boolean(st.notifications),
              notificationListener: Boolean(st.notificationListener),
              postNotifications: Boolean(st.postNotifications),
              microphone: Boolean(st.microphone),
              background247: Boolean(st.background247),
              batteryUnrestricted: Boolean(st.batteryUnrestricted),
              lockScreen: Boolean(st.lockScreen),
              overlay: Boolean(st.overlay),
              gps: Boolean(st.gps),
              installedApps: Boolean(st.installedApps),
              contactsAndSms: Boolean(st.contactsAndSms),
            },
          }));
        })
        .catch(() => {});
    };
    syncRealPermissionsFromNative();

    // Hydrate wake-assistant state from native source of truth first (prevents clobbering Quick Settings Tile)
    void nativeGetWakeAssistantStatus()
      .then((st) => {
        if (st) {
          applyWakeStatusFromNative(st);
        }
      })
      .finally(() => {
        setNativeWakeHydrated(true);
      });

    bridge
      .addListener('wakeAssistantState', (st: WakeAssistantRuntimeStatus) => {
        applyWakeStatusFromNative(st);
      })
      .then((h) => {
        wakeStateHandle = h;
      })
      .catch(() => {});

    CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        syncRealPermissionsFromNative();
        void nativeGetWakeAssistantStatus().then((st) => applyWakeStatusFromNative(st));
      }
    })
      .then((h) => {
        appStateHandle = h;
      })
      .catch(() => {});

    void bridge.isDeviceLocked?.()
      .then((res) => {
        if (typeof res?.locked === 'boolean') {
          setIsScreenLocked(res.locked);
        }
      })
      .catch(() => {});

    void nativeGetRecentNativeNotifications().then((recent) => {
      if (!recent || recent.length === 0) return;
      setNotificationLogs((prev) => {
        const seenIds = new Set(prev.map((p) => p.id));
        const additions: NotificationLogEntry[] = recent
          .filter((r) => r.logLine && !seenIds.has(r.uniqueKey))
          .map((r) => ({
            id: r.uniqueKey || `log-${r.timestamp}`,
            appName: r.appName,
            content: `${r.sender}: ${r.message}`,
            time: new Date(r.timestamp).toLocaleTimeString('vi-VN', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            logLine: r.logLine,
          }));
        return [...additions, ...prev].slice(0, 60);
      });
    });

    bridge
      .addListener('lockScreenWake', (payload) => {
        const locked = Boolean(payload?.isLocked || payload?.locked);
        setIsScreenLocked(locked);
        if (payload?.wakeWordDetected) {
          const rem = typeof payload?.remainder === 'string' ? payload.remainder.trim() : '';
          if (!locked) {
            handleSelectTab('assistant');
            if (rem.length > 2) {
              setPendingAssistantCommand(rem);
            } else {
              // Native AiForegroundService already played PCM Ting when detecting the wake word
              setAssistantWakeSkipTing(true);
              setAssistantWakeListenSignal((v) => v + 1);
            }
          } else {
            setWakeTestSource('passive_wake');
            setWakeTestRemainder(rem || undefined);
            setWakeTestSignal((v) => v + 1);
          }
        }
      })
      .then((h) => {
        wakeHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('nativeVoiceCommand', (payload) => {
        const cmd = typeof payload?.text === 'string' ? payload.text.trim() : '';
        const sessionId = Number(payload?.sessionId || 0);
        const locked = Boolean(payload?.isLocked);
        if (!cmd) return;
        if (sessionId > 0) {
          nativeAcknowledgeVoiceCommand(sessionId);
          setActiveNativeBubbleSession(sessionId);
          nativeUpdateFloatingBubbleState('thinking', locked ? 'Đang xử lý lệnh...' : cmd.slice(0, 78), sessionId);
        }
        setIsScreenLocked(locked);

        if (locked) {
          if (!isSensitiveBusinessQuery(cmd)) {
            const safeReply = getSafeLockScreenAnswer(cmd);
            if (safeReply) {
              speakVietnamese(safeReply, {
                volume: settings.assistantVolume,
                persona: settings.voicePersona,
                enabled: settings.assistantEnabled,
                interrupt: true,
                channel: 'assistant',
              });
              return;
            }
          }
          const warn = isSensitiveBusinessQuery(cmd)
            ? 'Để xem đơn hàng, tin nhắn hoặc tiền bạc, anh mở khóa màn hình trước giúp em nhé.'
            : 'Để thực hiện thao tác này, anh mở khóa màn hình trước giúp em nhé.';
          speakVietnamese(warn, {
            volume: settings.assistantVolume,
            persona: settings.voicePersona,
            enabled: settings.assistantEnabled,
            interrupt: true,
            channel: 'assistant',
          });
          return;
        }

        // Route directly into TabAssistant's live AI engine (Gemini, orders, calendar, maps, media)
        setPendingAssistantCommand(cmd);
        handleSelectTab('assistant');
      })
      .then((h) => {
        voiceCmdHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('floatingBubbleState', (payload) => {
        const st = String(payload?.state || '').toLowerCase();
        if (st === 'overlay_permission_required') {
          showFloatingToast({
            severity: 'warning',
            title: 'Cần quyền bong bóng nổi',
            message: 'Hãy cấp quyền "Hiển thị trên ứng dụng khác" để bong bóng Vĩ Lương nổi khi đang ở ứng dụng khác.',
            actions: [
              {
                label: 'Mở cài đặt',
                primary: true,
                onClick: () => {
                  void bridge.requestOverlayPermission?.().catch(() => {});
                },
              },
            ],
          });
        } else if (st === 'idle') {
          setActiveNativeBubbleSession(null);
        }
      })
      .then((h) => {
        bubbleStateHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('permissionsMayHaveChanged', () => {
        syncRealPermissionsFromNative();
      })
      .then((h) => {
        permsHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('deviceLockState', (payload) => {
        const locked = Boolean(payload?.isLocked || payload?.locked);
        setIsScreenLocked(locked);
      })
      .then((h) => {
        lockStateHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('nativeNotification', (payload) => {
        const packageName = String(payload?.packageName || '').trim();
        const appName = String(payload?.appName || packageName || 'Thông báo').trim();
        const sender = String(payload?.sender || 'Thông báo mới').trim();
        const message = String(payload?.message || '').trim();
        if (!packageName || !message) return;

        const now = Date.now();
        const postTime = Number(payload?.postTime || now);
        const notifId = String(payload?.notifId ?? 0);
        const uniqueSig = `${packageName}|${notifId}|${sender}|${message}`;

        // Evict entries older than 3 seconds so repeated messages are always re-read
        for (const [k, ts] of recentSigMap.entries()) {
          if (now - ts > 3000) recentSigMap.delete(k);
        }
        const prevTs = recentSigMap.get(uniqueSig);
        if (prevTs && now - prevTs < 3000) return;
        recentSigMap.set(uniqueSig, now);

        handleIncomingNotificationRef.current(
          {
            id: String(payload?.uniqueKey || `notif-${packageName}-${notifId}-${postTime}`),
            packageName,
            appName,
            sender,
            message,
            timestamp: new Date(now).toISOString(),
            readAloud: true,
          },
          {
            skipJsTts: Boolean(payload?.spokenByNative),
            logLine: typeof payload?.logLine === 'string' ? payload.logLine : undefined,
          }
        );
      })
      .then((h) => {
        notifHandle = h;
      })
      .catch(() => {});

    bridge
      .addListener('nativeOpenTab', (payload) => {
        const rawTab = typeof payload?.tab === 'string' ? payload.tab.trim() : '';
        const validTabs: TabId[] = [
          'overview',
          'orders',
          'customers',
          'inventory',
          'assistant',
          'web',
          'notifications',
          'history',
          'settings',
        ];
        if (validTabs.includes(rawTab as TabId)) {
          handleSelectTab(rawTab as TabId);
        }
      })
      .then((h) => {
        openTabHandle = h;
      })
      .catch(() => {});

    return () => {
      wakeHandle?.remove().catch(() => {});
      wakeStateHandle?.remove().catch(() => {});
      appStateHandle?.remove().catch(() => {});
      voiceCmdHandle?.remove().catch(() => {});
      bubbleStateHandle?.remove().catch(() => {});
      permsHandle?.remove().catch(() => {});
      lockStateHandle?.remove().catch(() => {});
      notifHandle?.remove().catch(() => {});
      openTabHandle?.remove().catch(() => {});
    };
  }, [appReady]);

  // First-launch 3-step Lock-Screen permissions guide (after appReady & login prompt closes)
  useEffect(() => {
    if (!appReady || settings.lockScreenPermissionsDone || loginRestoreModal) return;
    const t = window.setTimeout(() => {
      setShowLockPermissionsModal(true);
    }, 1100);
    return () => window.clearTimeout(t);
  }, [appReady, settings.lockScreenPermissionsDone, loginRestoreModal]);

  const requestUnlockFromLockScreen = async (): Promise<boolean> => {
    const bridge = getBridge();
    if (isNativeAndroid()) {
      if (!bridge?.requestBiometricUnlockForOrders) return false;
      try {
        const res = await bridge.requestBiometricUnlockForOrders();
        if (res?.unlocked) {
          setIsScreenLocked(false);
          return true;
        }
      } catch {
        return false;
      }
      // Strictly never bypass Android OS PIN / Fingerprint / Face lock with a JS prompt.
      return false;
    }
    return new Promise<boolean>((resolve) => {
      unlockResolverRef.current = resolve;
      setPinInput('');
      setShowPinUnlockPrompt(true);
    });
  };

  const speak = (
    text: string,
    overridePersona?: AppSettings['voicePersona'],
    onEnd?: () => void,
    isAlert?: boolean,
    rateOverride?: number
  ) => {
    speakVietnamese(text, {
      volume: settings.assistantVolume,
      persona: overridePersona || settings.voicePersona,
      enabled: settings.assistantEnabled,
      isAlert,
      rate: rateOverride,
      onEnd,
    });
  };

  const speakUrgent = (text: string) => {
    speakVietnamese(text, {
      volume: settings.assistantVolume,
      persona: settings.voicePersona,
      enabled: settings.assistantEnabled,
      isAlert: true,
    });
  };

  const speakAction = (text: string) => {
    if (!settings.actionVoiceFeedback || settings.buttonVoicePromptsEnabled === false) return;
    speak(text);
  };

  const reportAppError = (kind: GlobalErrorAlert['kind'], customMsg?: string) => {
    const speakErrThrottled = (spoken: string) => {
      const now = Date.now();
      if (now - lastSpokenErrorAtRef.current < 8000) return;
      lastSpokenErrorAtRef.current = now;
      speakUrgent(spoken);
    };

    if (kind === 'ai_error' || kind === 'api_key_expired') {
      const msg =
        customMsg ||
        'API Key AI không hợp lệ, chưa cấu hình hoặc hết hạn mức. Thiết bị vẫn có Internet bình thường.';
      speakErrThrottled(
        kind === 'api_key_expired'
          ? 'API Key AI đã hết hạn hoặc không hợp lệ, anh mở Cài đặt để kiểm tra lại nhé.'
          : msg
      );
      showFloatingToast({
        severity: 'warning',
        title: kind === 'api_key_expired' ? 'Lỗi API Key AI' : 'Lỗi kết nối máy chủ AI',
        message: msg,
        details: msg,
        showDiagnosticsButton: true,
        actions: [
          {
            label: 'Mở Cài đặt Key',
            primary: true,
            onClick: () => handleSelectTab('settings'),
          },
        ],
      });
      return;
    }

    if (kind === 'wifi_offline') {
      const msg =
        customMsg ||
        'Thiết bị đang không có kết nối Internet. Bạn vẫn có thể xem và tạo đơn lưu tạm.';
      speakErrThrottled('Thiết bị đang mất kết nối mạng, em đã chuyển sang chế độ lưu tạm ngoại tuyến.');
      showFloatingToast({
        severity: 'warning',
        title: 'Không có Internet (Offline)',
        message: msg,
      });
      return;
    }

    if (kind === 'mic_permission') {
      const msg = customMsg || 'Anh chưa cho em quyền nghe Mic, anh bấm Cho phép giùm em nhé';
      speakUrgent(msg);
      setGlobalAlert({
        id: `err-${Date.now()}`,
        kind,
        severity: 'error',
        title: '🎙️ Chưa cấp quyền Micro',
        message: msg,
        actions: [
          { label: 'Cấp quyền Mic', actionId: 'grant_mic', primary: true },
          { label: 'Đóng', actionId: 'dismiss' },
        ],
      });
      return;
    }

    if (kind === 'notif_permission') {
      const msg =
        customMsg || 'Anh chưa bật quyền Đọc thông báo, anh bấm Cho phép giùm em nhé';
      speakUrgent(msg);
      setGlobalAlert({
        id: `err-${Date.now()}`,
        kind,
        severity: 'error',
        title: '🔔 Chưa bật quyền Đọc thông báo',
        message: msg,
        actions: [
          { label: 'Mở quyền Thông báo', actionId: 'grant_notif', primary: true },
          { label: 'Đóng', actionId: 'dismiss' },
        ],
      });
    }
  };

  // Network Monitor using @capacitor/network ONLY after appReady (never emit false 'wifi_weak')
  useEffect(() => {
    if (!appReady) return;
    let mounted = true;
    let netHandle: { remove: () => Promise<void> } | null = null;

    const applyConnectedState = (connected: boolean) => {
      if (!mounted) return;
      const nextState: 'online' | 'offline' = connected ? 'online' : 'offline';
      const prev = prevNetworkRef.current;
      if (nextState === prev) return;
      prevNetworkRef.current = nextState;
      setNetworkStatus(nextState);

      if (nextState === 'offline') {
        void probeOnlineAiConnectivity({ forceLiveTest: false });
        reportAppError('wifi_offline');
      } else if (nextState === 'online' && prev === 'offline') {
        void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
        if (settingsRef.current.calendarWarrantySync) {
          void flushPendingCalendarReminders();
        }
        const queuedCount = pendingSyncRef.current.length;
        if (queuedCount > 0) {
          setPendingSyncOrders([]);
          setSettings((s) => ({ ...s, lastSyncedAt: new Date().toISOString() }));
          if (getGoogleAccessToken()) {
            void runSmartBackup({ uploadToDrive: true, triggerFileDownload: false }).catch(() => {});
          }
          const msg = `Có mạng lại rồi anh, em đã chuyển lại Online và đồng bộ xong ${queuedCount} đơn`;
          speakUrgent(msg);
          showFloatingToast({
            severity: 'success',
            title: 'Đã có mạng — Đồng bộ hoàn tất',
            message: msg,
          });
        } else {
          const msg = 'Đã kết nối lại Internet — Chế độ Online sẵn sàng.';
          showFloatingToast({
            severity: 'success',
            title: 'Đã có mạng trở lại',
            message: msg,
            durationMs: 2500,
          });
        }
      }
    };

    try {
      void Network.getStatus()
        .then((st) => applyConnectedState(Boolean(st.connected)))
        .catch(() => applyConnectedState(typeof navigator === 'undefined' ? true : navigator.onLine));

      void Network.addListener('networkStatusChange', (st) => {
        applyConnectedState(Boolean(st.connected));
      })
        .then((h) => {
          netHandle = h;
        })
        .catch(() => {});
    } catch {
      // Safe offline fallback
    }

    const onOnline = () => applyConnectedState(true);
    const onOffline = () => applyConnectedState(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mounted = false;
      void netHandle?.remove().catch(() => {});
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [appReady, settings.assistantEnabled, settings.assistantVolume, settings.voicePersona]);

  // Part 2: Habit Delivery Hour Reminder (e.g. 9h morning reminder when pending orders exist)
  useEffect(() => {
    if (habitDeliveryCheckedRef.current) return;
    if (!learnedHabits.topDeliveryHour) return;
    const nowHour = new Date().getHours();
    const targetHour = learnedHabits.topDeliveryHour.hour;
    if (Math.abs(nowHour - targetHour) > 1) return;

    const todayStr = new Date().toISOString().slice(0, 10);
    const pendingToday = orders.filter(
      (o) => o.deliveryDate === todayStr || o.remainingAmount > 0
    ).length;
    if (pendingToday <= 0) return;

    habitDeliveryCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      const msg = `Anh hay giao hàng giờ này, hôm nay có ${pendingToday} đơn cần giao`;
      if (settings.assistantEnabled) speak(msg);
      setGlobalAlert((cur) =>
        cur
          ? cur
          : {
              id: `habit-${Date.now()}`,
              kind: 'habit_reminder',
              severity: 'info',
              title: `💡 Nhắc thói quen giao hàng (${targetHour}h)`,
              message: msg,
              actions: [{ label: 'Xem khách & đơn', actionId: 'go_customers', primary: true }],
            }
      );
    }, 4500);

    return () => window.clearTimeout(timer);
  }, [learnedHabits.topDeliveryHour, orders.length]);

  // Part 1: First-Launch Google Sign-In Prompt + Auth State Listener ONLY after appReady (never crash if google-services.json missing)
  useEffect(() => {
    if (!appReady) return;
    let unsub = () => {};
    void initFirebaseConfig().catch(() => {});
    try {
      unsub = initGoogleAuth(
        (userProfile, token) => {
          const profile = profileFromFirebaseUser(userProfile);
          setGoogleProfile(profile);
          setGoogleAccessReady(Boolean(token));
          if (token && settings.calendarWarrantySync) {
            void flushPendingCalendarReminders();
          }
        },
        () => {
          setGoogleAccessReady(Boolean(getGoogleAccessToken()));
        }
      );
    } catch {
      // Allow running offline seamlessly if Firebase init is skipped/unconfigured
    }

    let openTimer: number | null = null;
    try {
      if (!getSavedGoogleProfile() && !sessionStorage.getItem('vl_login_deferred_session')) {
        openTimer = window.setTimeout(() => {
          setLoginRestoreModal({ step: 'login' });
        }, 700);
      }
    } catch {
      // Ignore storage failure
    }

    return () => {
      try {
        unsub();
      } catch {
        // Ignore
      }
      if (openTimer) window.clearTimeout(openTimer);
    };
  }, [appReady]);

  const handleApplyFullRestoreSnapshot = (
    data:
      | LocalDatabaseSnapshot
      | {
          orders?: Order[];
          customers?: Customer[];
          inventory?: InventoryItem[];
          settings?: Partial<AppSettings>;
        }
  ) => {
    const full = data as Partial<LocalDatabaseSnapshot>;
    if (Array.isArray(full.orders)) setOrders(full.orders);
    if (Array.isArray(full.customers)) setCustomers(full.customers);
    if (Array.isArray(full.inventory)) setInventory(full.inventory);
    if (full.settings) {
      setSettings((prev) => ({ ...prev, ...full.settings }));
      if (typeof full.settings.assistantVolume === 'number' && Number.isFinite(full.settings.assistantVolume)) {
        setGlobalAssistantVolume(full.settings.assistantVolume);
      }
    }
    if (full.savedBank) setSavedBank(full.savedBank);
    if (Array.isArray(full.monitoredApps)) setApps(full.monitoredApps);
    if (Array.isArray(full.notifications)) setNotifications(full.notifications);
    if (Array.isArray(full.chatMessages)) setMessages(full.chatMessages);

    const nextOrders = Array.isArray(full.orders) ? full.orders : orders;
    const nextCustomers = Array.isArray(full.customers) ? full.customers : customers;
    const baseReminders = Array.isArray(full.calendarReminders)
      ? full.calendarReminders
      : calendarRemindersRef.current;
    setCalendarReminders(syncCalendarRemindersWithOrders(nextOrders, baseReminders));
    if (full.learnedHabits) {
      setLearnedHabits(full.learnedHabits);
    } else {
      setLearnedHabits(computeAndSaveHabits(nextOrders, nextCustomers));
    }
    dispatchActionTtsEvent('update', {
      entity: 'dữ liệu khôi phục',
      message: 'Đã khôi phục và cập nhật dữ liệu thành công',
    });
  };

  const handleRunSmartBackup = async (triggerFileDownload = false) => {
    if (autoBackupRunningRef.current) return;
    autoBackupRunningRef.current = true;
    try {
      const parts = formatBackupDateParts();
      const res = await runSmartBackup({
        uploadToDrive: Boolean(getGoogleAccessToken()),
        triggerFileDownload,
      });
      setSettings((prev) => ({
        ...prev,
        lastBackupFileName: res.fileName,
        lastBackupTime: res.timeLabel,
        lastAutoBackupDate: parts.dateKey,
        lastSyncedAt: new Date().toISOString(),
      }));
      let speech = `Đã sao lưu xong rồi anh, file ViLuongBUSINESS backup ${res.ddmmyyyy}, em đã ghi đè lên file cũ của hôm nay, không tạo file rác`;
      if (res.deletedDates.length > 0) {
        speech += `. Em đã xóa ${res.deletedDates.length} file cũ ngày ${res.deletedDates.join(', ')} để đỡ đầy bộ nhớ rồi anh`;
      }
      speakUrgent(speech);
    } finally {
      autoBackupRunningRef.current = false;
    }
  };

  // Part 4: Daily 23:00 Automatic Backup Scheduler (zero trash files)
  useEffect(() => {
    if (settings.autoBackupEnabled === false) return;
    const checkSchedule = () => {
      const now = new Date();
      const targetHour = settings.autoBackupHour ?? 23;
      const parts = formatBackupDateParts(now);
      if (
        now.getHours() >= targetHour &&
        settings.lastAutoBackupDate !== parts.dateKey &&
        !autoBackupRunningRef.current
      ) {
        handleRunSmartBackup(false);
      }
    };
    const initCheck = window.setTimeout(checkSchedule, 3500);
    const interval = window.setInterval(checkSchedule, 30000);
    return () => {
      window.clearTimeout(initCheck);
      window.clearInterval(interval);
    };
  }, [settings.autoBackupEnabled, settings.autoBackupHour, settings.lastAutoBackupDate]);

  const bgAssistantActive = Boolean(
    settings.backgroundAssistantEverywhere ?? settings.wakeWordEnabled
  );

  const handleToggleBackgroundAssistant = async (nextVal: boolean) => {
    if (nextVal) {
      setMicPaused(false);
    }

    if (isNativeAndroid()) {
      const bridge = getBridge();
      if (nextVal && bridge) {
        try {
          const micRes = await bridge.isMicrophoneGranted?.();
          if (!micRes?.granted) {
            await bridge.requestMicrophonePermission?.();
          }
        } catch {
          // Checked right below via nativeSetWakeAssistantEnabled
        }
      }

      const res = await nativeSetWakeAssistantEnabled(nextVal, 'ui');
      if (res) {
        setNativeWakeStatus(res);
      }

      if (nextVal) {
        const actuallyOn =
          Boolean(res?.ok) &&
          Boolean(res?.wakeWordMasterEnabled) &&
          res?.statusCode !== 'MIC_PERMISSION_LOST' &&
          res?.statusCode !== 'CANNOT_START';
        if (!actuallyOn) {
          setSettings((prev) => ({
            ...prev,
            backgroundAssistantEverywhere: false,
            wakeWordEnabled: false,
          }));
          const failReason =
            res?.lastStartFailureReason ||
            res?.audioRecordError ||
            res?.statusLabel ||
            'Chưa bật được trợ lý nền (thiếu quyền Micro hoặc hệ điều hành chặn).';
          showFloatingToast({
            severity: 'error',
            title: res?.statusLabel || 'Không thể khởi động',
            message: failReason,
          });
          speakAction(failReason);
          return;
        }
      } else {
        await bridge?.dismissFloatingBubble?.().catch(() => {});
      }

      setSettings((prev) => ({
        ...prev,
        backgroundAssistantEverywhere: nextVal,
        wakeWordEnabled: nextVal,
      }));

      if (nextVal && bridge) {
        try {
          const [ovRes, batRes] = await Promise.all([
            bridge.isOverlayPermissionGranted?.().catch(() => ({ granted: false })),
            bridge.isBatteryOptimizationIgnored?.().catch(() => ({ ignored: false })),
          ]);
          if (!ovRes?.granted) {
            showFloatingToast({
              severity: 'warning',
              title: 'Chưa cấp quyền bong bóng nổi',
              message: 'Bật "Hiển thị trên ứng dụng khác" để bong bóng hiện khi gọi ở ngoài ứng dụng.',
              actions: [
                {
                  label: 'Cấp quyền',
                  primary: true,
                  onClick: () => {
                    void bridge.requestOverlayPermission?.().catch(() => {});
                  },
                },
              ],
            });
          } else if (!batRes?.ignored) {
            showFloatingToast({
              severity: 'info',
              title: 'Nên tắt tối ưu hóa pin',
              message: 'Chọn "Không được phép" tối ưu pin giúp trợ lý nền ít bị Android tạm dừng.',
              actions: [
                {
                  label: 'Mở ngay',
                  primary: true,
                  onClick: () => {
                    void bridge.requestIgnoreBatteryOptimization?.().catch(() => {});
                  },
                },
              ],
            });
          }
        } catch {
          // Ignore non-fatal advisory checks
        }
        speakAction('Đã bật chế độ chạy ngầm chờ OK Trợ lý ở mọi nơi.');
      } else {
        speakAction('Đã tắt Micro chạy ngầm. Đọc thông báo và giọng nói trợ lý vẫn hoạt động.');
      }
      return;
    }

    setSettings((prev) => ({
      ...prev,
      backgroundAssistantEverywhere: nextVal,
      wakeWordEnabled: nextVal,
    }));

    if (nextVal) {
      await requestAecMicrophone();
      speakAction('Đã bật chế độ OK Trợ lý trong ứng dụng.');
    } else {
      speakAction('Đã tắt Micro chạy ngầm. Đọc thông báo và giọng nói trợ lý vẫn hoạt động.');
    }
  };

  const handleTurnOffAllMic = async () => {
    setMicPaused(false);
    setSettings((prev) => ({
      ...prev,
      backgroundAssistantEverywhere: false,
      wakeWordEnabled: false,
    }));
    const bridge = getBridge();
    if (bridge) {
      await bridge.stopNativeSpeechRecognition?.().catch(() => {});
      await bridge.dismissFloatingBubble?.().catch(() => {});
    }
    if (isNativeAndroid()) {
      const res = await nativeSetWakeAssistantEnabled(false, 'ui_turn_off_all');
      if (res) setNativeWakeStatus(res);
    }
    speakAction('Đã tắt toàn bộ Micro. Đọc thông báo và giọng nói trợ lý vẫn hoạt động bình thường.');
  };

  const runAutoStormCheck = async (forceTestAlert = false, speakOnSuccess = false) => {
    const enabled = (settings.stormAlertEnabled ?? settings.weatherAlertEnabled) !== false;
    if (!enabled && !forceTestAlert && !speakOnSuccess) return;

    const todayStr = new Date().toISOString().slice(0, 10);
    const pendingToday = orders.filter(
      (o) => o.deliveryDate === todayStr && o.remainingAmount > 0
    ).length;

    let gpsCoords: { lat: number; lon: number } | undefined;
    try {
      let allowGpsQuery = speakOnSuccess || forceTestAlert;
      if (!allowGpsQuery) {
        if (isNativeAndroid()) {
          const perms = await Geolocation.checkPermissions().catch(() => null);
          allowGpsQuery = perms?.location === 'granted' || perms?.coarseLocation === 'granted';
        } else if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
          const geoPerm = await navigator.permissions
            .query({ name: 'geolocation' as PermissionName })
            .catch(() => null);
          allowGpsQuery = geoPerm?.state === 'granted';
        }
      }

      if (allowGpsQuery) {
        const nativePos = await nativeGetCurrentGps();
        if (nativePos?.ok && typeof nativePos.lat === 'number' && typeof nativePos.lon === 'number') {
          gpsCoords = { lat: nativePos.lat, lon: nativePos.lon };
        }
      }
    } catch {
      // Fall back cleanly
    }

    if (!gpsCoords && typeof settings.shopLat === 'number' && typeof settings.shopLon === 'number') {
      gpsCoords = { lat: settings.shopLat, lon: settings.shopLon };
    }

    const fallbackCity =
      settings.manualWeatherLocation?.trim() ||
      settings.shopAddress?.trim() ||
      'TP. Hồ Chí Minh';
    let forecast: Awaited<ReturnType<typeof fetchDetailedRainForecast>> = null;
    try {
      forecast = await fetchDetailedRainForecast(fallbackCity, pendingToday, gpsCoords);
    } catch {
      forecast = null;
    }

    if (!forecast) {
      if (speakOnSuccess || forceTestAlert) {
        const errMsg =
          'Không lấy được dữ liệu dự báo thời tiết thực tế lúc này. Anh kiểm tra lại kết nối mạng, GPS hoặc địa điểm cửa hàng trong Cài đặt nhé.';
        speakVietnamese(errMsg, {
          volume: settings.assistantVolume,
          persona: settings.voicePersona,
          enabled: true,
          interrupt: true,
        });
        setWeather({
          city: fallbackCity,
          tempC: 0,
          condition: 'Không có dữ liệu thời tiết',
          humidity: 0,
          windKmh: 0,
          willRainSoon: false,
          summary: errMsg,
          checkedAt: new Date().toISOString(),
        });
        setStormBadge(null);
        setRainAlertMessage(null);
      }
      return;
    }

    const safeSummaryLine = forecast.isHeavyRainOrStorm
      ? forecast.speechMessage
      : `Thời tiết tại ${forecast.city} hiện là ${forecast.tempC} độ, ${forecast.condition}, độ ẩm ${forecast.humidity} phần trăm, gió ${forecast.windKmh} kilômét giờ. Hiện chưa ghi nhận mưa to hay dông bão trong 24 giờ tới.`;

    setWeather({
      city: forecast.city,
      tempC: forecast.tempC,
      condition: forecast.condition,
      humidity: forecast.humidity,
      windKmh: forecast.windKmh,
      willRainSoon: forecast.isHeavyRainOrStorm,
      summary: forecast.isHeavyRainOrStorm
        ? forecast.speechMessage
        : `Chưa có cảnh báo mưa bão tại ${forecast.city}. ${forecast.condition}, ${forecast.tempC}°C.`,
      checkedAt: new Date().toISOString(),
    });

    if (forecast.isHeavyRainOrStorm) {
      const alertSig = `${forecast.city}|${forecast.badgeText}|${forecast.timeLabel}`;
      currentStormSigRef.current = alertSig;
      if (forceTestAlert || speakOnSuccess) {
        dismissedStormSigRef.current = '';
        lastStormSpokenSigRef.current = '';
        stormAutoRepeatCountRef.current = 0;
      }

      setStormBadge({
        badgeText: forecast.badgeText,
        pendingDeliveries: pendingToday,
      });

      const wasDismissed = !forceTestAlert && !speakOnSuccess && dismissedStormSigRef.current === alertSig;
      if (!wasDismissed) {
        setRainAlertMessage(forecast.speechMessage);
        const shouldSpeakStorm =
          forceTestAlert ||
          speakOnSuccess ||
          (enabled && lastStormSpokenSigRef.current !== alertSig);
        if (shouldSpeakStorm) {
          lastStormSpokenSigRef.current = alertSig;
          stormAutoRepeatCountRef.current = 0;
          speakVietnamese(forecast.speechMessage, {
            volume: settings.assistantVolume,
            persona: settings.voicePersona,
            enabled: true,
            interrupt: true,
            isAlert: true,
          });
          void nativeShowNotification({
            title: `Cảnh báo thời tiết · ${forecast.city}`,
            body: forecast.speechMessage,
            category: 'weather',
            targetTab: 'overview',
            key: `storm:${alertSig}`,
          });
        }
      }
    } else {
      currentStormSigRef.current = '';
      lastStormSpokenSigRef.current = '';
      dismissedStormSigRef.current = '';
      stormAutoRepeatCountRef.current = 0;
      setStormBadge(null);
      setRainAlertMessage(null);
      if (forceTestAlert || speakOnSuccess) {
        speakVietnamese(safeSummaryLine, {
          volume: settings.assistantVolume,
          persona: settings.voicePersona,
          enabled: true,
          interrupt: true,
        });
      }
    }
  };

  // 24h Hourly Clock Announcement
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!settings.assistantEnabled || settings.hourlyAnnouncementHours.length === 0) return;
      const now = new Date();
      const hour = now.getHours();
      const minute = now.getMinutes();
      if (
        minute === 0 &&
        settings.hourlyAnnouncementHours.includes(hour) &&
        lastHourAnnouncedRef.current !== hour
      ) {
        lastHourAnnouncedRef.current = hour;
        const msg = `Bây giờ là ${hour} giờ đúng.`;
        speak(msg);
        void nativeShowNotification({
          title: `Báo giờ · ${hour}:00`,
          body: msg,
          category: 'general',
          targetTab: 'overview',
          key: `hourly:${now.toISOString().slice(0, 10)}:${hour}`,
        });
      }
    }, 20000);
    return () => window.clearInterval(id);
  }, [settings.assistantEnabled, settings.hourlyAnnouncementHours, settings.assistantVolume, settings.voicePersona]);

  useEffect(() => {
    if (!appReady) return;
    const stormOn = (settings.stormAlertEnabled ?? settings.weatherAlertEnabled) !== false;
    if (!stormOn) {
      setStormBadge(null);
      return;
    }
    const initTimer = window.setTimeout(() => {
      void runAutoStormCheck(false, false).catch(() => {});
    }, 2500);
    const interval = window.setInterval(() => {
      void runAutoStormCheck(false, false).catch(() => {});
    }, 30 * 60 * 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [appReady, settings.stormAlertEnabled, settings.weatherAlertEnabled, settings.manualWeatherLocation, settings.shopAddress]);

  useEffect(() => {
    if (!settings.weatherAlertEnabled || !rainAlertMessage) return;
    const ms = Math.max(5, settings.weatherRepeatMinutes) * 60 * 1000;
    const id = window.setInterval(() => {
      if (stormAutoRepeatCountRef.current >= 2) return;
      stormAutoRepeatCountRef.current += 1;
      speak(rainAlertMessage, undefined, undefined, true);
    }, ms);
    return () => window.clearInterval(id);
  }, [
    settings.weatherAlertEnabled,
    settings.weatherRepeatMinutes,
    rainAlertMessage,
    settings.assistantEnabled,
    settings.assistantVolume,
    settings.voicePersona,
  ]);

  // Morning Warranty Expiration Check
  useEffect(() => {
    if (warrantyCheckedTodayRef.current || !settings.calendarWarrantySync) return;
    warrantyCheckedTodayRef.current = true;
    const expiring = getExpiringWarranties(orders, 2);
    if (expiring.length > 0) {
      const first = expiring[0];
      const msg = `Hôm nay / sắp tới có ${expiring.length} máy đến hạn bảo hành (gần nhất: ${first.order.customerName} - ${first.order.productName}, hết hạn ${first.expiryDisplay}).`;
      setCalendarToast(msg);
      void nativeShowNotification({
        title: `Nhắc bảo hành (${expiring.length} máy)`,
        body: msg,
        category: 'general',
        targetTab: 'customers',
        key: `warranty:${new Date().toISOString().slice(0, 10)}`,
      });
      window.setTimeout(() => {
        if (settings.assistantEnabled) speak(msg);
      }, 3200);
    }
  }, [orders, settings.calendarWarrantySync]);

  const handleRefreshWeather = async () => {
    setWeatherLoading(true);
    try {
      await runAutoStormCheck(false, true);
    } catch {
      speakVietnamese('Không kiểm tra được thời tiết lúc này, anh kiểm tra lại mạng nhé.', {
        volume: settings.assistantVolume,
        persona: settings.voicePersona,
        enabled: true,
        interrupt: true,
      });
    } finally {
      setWeatherLoading(false);
    }
  };

  const flushPendingCalendarReminders = async (
    targetList?: CalendarReminderRecord[],
    allowPatchExisting = false
  ) => {
    const token = getGoogleAccessToken();
    setGoogleAccessReady(Boolean(token));
    if (!token) return null;

    const current = calendarRemindersRef.current;
    const targets = (targetList || current).filter((r) =>
      allowPatchExisting
        ? r.syncStatus !== 'synced'
        : !r.googleEventId && r.syncStatus !== 'synced'
    );
    if (targets.length === 0) return null;

    const batch = await syncRemindersBatch(targets, current, { allowPatchExisting });
    calendarRemindersRef.current = batch.updatedAll;
    setCalendarReminders(batch.updatedAll);

    if (batch.authRequired) {
      setGoogleAccessReady(false);
    }

    if (batch.syncedCount > 0) {
      const msg = `Đã đồng bộ ${batch.syncedCount} sự kiện lên Google Lịch: ${batch.syncedSummaries.join(', ')}.`;
      setCalendarToast(msg);
      window.setTimeout(() => {
        setCalendarToast((cur) => (cur === msg ? null : cur));
      }, 6500);
    }
    return batch;
  };

  const syncWarrantyIfConfigured = async (savedOrder: Order, isEdit = false) => {
    // Always save delivery & conditional warranty reminders locally first
    const { allReminders, orderReminders } = upsertOrderCalendarReminders(
      savedOrder,
      calendarRemindersRef.current
    );
    calendarRemindersRef.current = allReminders;
    setCalendarReminders(allReminders);

    if (!settings.calendarWarrantySync) return;

    const deliveryRec = orderReminders.find((r) => r.type === 'delivery');
    const warrantyRec = orderReminders.find((r) => r.type === 'warranty');
    const labelParts = [
      deliveryRec ? `Giao máy (${deliveryRec.targetDateDisplay})` : '',
      warrantyRec ? `Bảo hành (${warrantyRec.targetDateDisplay})` : '',
    ].filter(Boolean);

    if (!getGoogleAccessToken()) {
      setCalendarToast(
        `Đã lưu lịch đơn #${savedOrder.orderCode}: ${labelParts.join(' & ')}. Đăng nhập Google để tự động đồng bộ lên Google Lịch.`
      );
      return;
    }

    const toSync = orderReminders.filter((r) => r.syncStatus !== 'synced');
    if (toSync.length === 0) return;

    const batch = await syncRemindersBatch(toSync, allReminders, {
      allowPatchExisting: false,
    });
    calendarRemindersRef.current = batch.updatedAll;
    setCalendarReminders(batch.updatedAll);

    if (batch.authRequired) {
      setGoogleAccessReady(false);
      setCalendarToast(
        `Đã lưu lịch đơn #${savedOrder.orderCode}: ${labelParts.join(' & ')}. Phiên Google đã hết hạn, bấm Đăng nhập Google để đồng bộ.`
      );
      return;
    }

    if (isEdit && batch.needsConfirmReminders.length > 0) {
      setPendingCalendarPatchConfirm(batch.needsConfirmReminders);
    }

    if (batch.syncedCount > 0) {
      const msg = `Đã lưu & đồng bộ Google Lịch đơn #${savedOrder.orderCode}: ${batch.syncedSummaries.join(' & ')}.`;
      setCalendarToast(msg);
      if (settings.buttonVoicePromptsEnabled !== false) {
        window.setTimeout(() => {
          setCalendarToast((cur) => (cur === msg ? null : cur));
        }, 6500);
      }
    } else if (batch.errorMessage) {
      setCalendarToast(batch.errorMessage);
    }
  };

  const createOrderRecord = (
    payload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ): Order => {
    const orderCode = `DH${String(Date.now()).slice(-6)}`;
    const newOrder: Order = {
      ...payload,
      id: `ord-${Date.now()}`,
      orderCode,
      createdAt: new Date().toISOString(),
      status:
        payload.remainingAmount === 0
          ? 'paid'
          : payload.depositAmount > 0
            ? 'partial'
            : 'pending',
    };

    setOrders((prev) => [newOrder, ...prev]);

    const cleanPhone = normalizeVNPhone(payload.phone);
    setCustomers((prev) => {
      const idx = prev.findIndex(
        (c) =>
          (cleanPhone && normalizeVNPhone(c.phone) === cleanPhone) ||
          stripAccentsLower(c.name) === stripAccentsLower(payload.customerName)
      );
      if (idx >= 0) {
        const updated = [...prev];
        const existing = updated[idx];
        updated[idx] = {
          ...existing,
          name: payload.customerName,
          address: payload.address || existing.address,
          lastProduct: payload.productName,
          lastOrderCode: orderCode,
          lastOrderDate: newOrder.createdAt,
          totalSpent: existing.totalSpent + payload.totalPrice,
          totalDebt: existing.totalDebt + payload.remainingAmount,
          orderCount: existing.orderCount + 1,
        };
        return updated;
      }
      return [
        {
          id: `cus-${Date.now()}`,
          name: payload.customerName,
          phone: cleanPhone || '0900000000',
          address: payload.address,
          lastProduct: payload.productName,
          lastOrderCode: orderCode,
          lastOrderDate: newOrder.createdAt,
          totalSpent: payload.totalPrice,
          totalDebt: payload.remainingAmount,
          orderCount: 1,
        },
        ...prev,
      ];
    });

    setInventory((prev) =>
      prev.map((item) => {
        const iNorm = stripAccentsLower(item.name);
        const pNorm = stripAccentsLower(payload.productName);
        if ((iNorm === pNorm || iNorm.includes(pNorm) || pNorm.includes(iNorm)) && item.stock > 0) {
          return { ...item, stock: item.stock - 1 };
        }
        return item;
      })
    );

    if (networkStatus !== 'online') {
      setPendingSyncOrders((prev) =>
        prev.includes(newOrder.id) ? prev : [...prev, newOrder.id]
      );
    }

    syncWarrantyIfConfigured(newOrder);
    if (!opts?.skipActionTts) {
      dispatchActionTtsEvent('save', {
        entity: 'đơn hàng',
        label: orderCode,
        message: `Đã lưu đơn ${orderCode} của ${payload.customerName}`,
      });
    }
    return newOrder;
  };

  const handleSaveOrder = (
    payload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ): Order => {
    return createOrderRecord(payload, opts);
  };

  const handleUpdateOrder = (
    orderId: string,
    payload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ): Order | null => {
    const existing = orders.find((o) => o.id === orderId);
    if (!existing) return null;

    const updatedOrder: Order = {
      ...existing,
      ...payload,
      status:
        payload.remainingAmount === 0
          ? 'paid'
          : payload.depositAmount > 0
            ? 'partial'
            : 'pending',
    };

    setOrders((prev) => prev.map((o) => (o.id === orderId ? updatedOrder : o)));

    const totalDelta = updatedOrder.totalPrice - existing.totalPrice;
    const debtDelta = updatedOrder.remainingAmount - existing.remainingAmount;
    const cleanPhone = normalizeVNPhone(updatedOrder.phone);

    setCustomers((prev) =>
      prev.map((c) => {
        if (
          normalizeVNPhone(c.phone) === cleanPhone ||
          stripAccentsLower(c.name) === stripAccentsLower(updatedOrder.customerName)
        ) {
          return {
            ...c,
            name: updatedOrder.customerName,
            address: updatedOrder.address || c.address,
            lastProduct: updatedOrder.productName,
            totalSpent: Math.max(0, c.totalSpent + totalDelta),
            totalDebt: Math.max(0, c.totalDebt + debtDelta),
          };
        }
        return c;
      })
    );

    if (networkStatus !== 'online') {
      setPendingSyncOrders((prev) =>
        prev.includes(updatedOrder.id) ? prev : [...prev, updatedOrder.id]
      );
    }

    syncWarrantyIfConfigured(updatedOrder, true);
    if (!opts?.skipActionTts) {
      dispatchActionTtsEvent('update', {
        entity: 'đơn hàng',
        label: updatedOrder.orderCode,
        message: `Đã cập nhật đơn ${updatedOrder.orderCode} của ${updatedOrder.customerName}`,
      });
    }
    return updatedOrder;
  };

  const handleDeleteOrder = (orderId: string) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    setPendingSyncOrders((prev) => prev.filter((id) => id !== orderId));
    const nextReminders = removeOrderCalendarReminders(orderId, calendarRemindersRef.current);
    calendarRemindersRef.current = nextReminders;
    setCalendarReminders(nextReminders);
    dispatchActionTtsEvent('delete', {
      entity: 'đơn hàng',
      label: targetOrder?.orderCode,
      message: targetOrder
        ? `Đã xóa đơn ${targetOrder.orderCode} của ${targetOrder.customerName}`
        : 'Đã xóa đơn hàng',
    });
  };

  const handleEditOrderFromList = (targetOrder: Order) => {
    setOrderPrefill({
      editingOrderId: targetOrder.id,
      editingOrderCode: targetOrder.orderCode,
      customerName: targetOrder.customerName,
      phone: targetOrder.phone,
      address: targetOrder.address,
      productName: targetOrder.productName,
      productImage: targetOrder.productImage,
      totalPrice: targetOrder.totalPrice,
      depositAmount: targetOrder.depositAmount,
      depositMethod: targetOrder.depositMethod,
      remainingMethod: targetOrder.remainingMethod,
      shippingFee: targetOrder.shippingFee,
      deliveryDate: targetOrder.deliveryDate,
      bankId: targetOrder.bankId,
      bankName: targetOrder.bankName,
      bankAccountNumber: targetOrder.bankAccountNumber,
      bankAccountOwner: targetOrder.bankAccountOwner,
      paymentDeposit: targetOrder.paymentDeposit,
      paymentRemaining: targetOrder.paymentRemaining,
      warranty: targetOrder.warranty,
      notes: targetOrder.notes,
      autoFillNotice: `Đang sửa lại đơn #${targetOrder.orderCode} (lưu sẽ cập nhật trực tiếp, không tạo trùng).`,
    });
    setActiveTab('orders');
    speakAction(`Mở sửa đơn ${targetOrder.orderCode} của ${targetOrder.customerName}`);
  };

  const stopPostSaveListener = () => {
    if (postSaveSilenceRef.current) {
      window.clearTimeout(postSaveSilenceRef.current);
      postSaveSilenceRef.current = null;
    }
    try {
      postSaveRecRef.current?.stop();
    } catch {
      // Ignore
    }
    postSaveRecRef.current = null;
    audioTaskManager.endListening();
  };

  const startPostSaveVoiceCommandListener = (targetOrder: Order) => {
    stopPostSaveListener();
    const SpeechRec = createUnifiedSpeechRecCtor();

    if (!SpeechRec) return;

    try {
      audioTaskManager.beginListening(true);
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.interimResults = false;
      postSaveRecRef.current = rec;

      setPostSaveReview((prev) =>
        prev
          ? {
              ...prev,
              phase: 'listening',
              statusLine: 'Đang nghe: nói "Đúng rồi", "Sửa lại", "Sửa giá...", "In đơn" hoặc "Lưu JPG"...',
            }
          : null
      );

      postSaveSilenceRef.current = window.setTimeout(() => {
        stopPostSaveListener();
        setPostSaveReview((prev) =>
          prev
            ? {
                ...prev,
                phase: 'done',
                statusLine: 'Hết thời gian chờ lệnh (10 giây). Anh có thể bấm nút bên dưới.',
              }
            : null
        );
      }, 10000);

      rec.onresult = (event) => {
        const spoken = (event.results?.[0]?.[0]?.transcript || '').trim();
        stopPostSaveListener();
        const lower = stripAccentsLower(spoken);

        if (
          lower.includes('in don') ||
          lower.includes('in phieu') ||
          lower === 'in'
        ) {
          setPostSaveReview(null);
          setPreviewOpts({ openBluetooth: true, autoSaveJpg: false });
          setPreviewOrder(targetOrder);
          return;
        }

        if (
          lower.includes('luu jpg') ||
          lower.includes('xuat jpg') ||
          lower.includes('chup anh') ||
          lower.includes('jpg')
        ) {
          setPostSaveReview(null);
          setPreviewOpts({ openBluetooth: false, autoSaveJpg: true });
          setPreviewOrder(targetOrder);
          return;
        }

        if (lower.includes('sua')) {
          const newPrice = lower.includes('gia') ? parseVietnameseMoneyPhrase(spoken) : 0;
          const newDeposit = lower.includes('coc') ? parseVietnameseMoneyPhrase(spoken) : -1;

          if (newPrice > 0 || newDeposit >= 0) {
            const nextPrice = newPrice > 0 ? newPrice : targetOrder.totalPrice;
            const nextDeposit =
              lower.includes('khong coc')
                ? 0
                : newDeposit >= 0
                  ? newDeposit
                  : targetOrder.depositAmount;
            const nextRemaining = Math.max(
              0,
              nextPrice + (targetOrder.shippingFee || 0) - nextDeposit
            );
            const edited = handleUpdateOrder(
              targetOrder.id,
              {
                ...targetOrder,
                totalPrice: nextPrice,
                depositAmount: nextDeposit,
                remainingAmount: nextRemaining,
                paymentDeposit: targetOrder.paymentDeposit
                  ? { ...targetOrder.paymentDeposit, amount: nextDeposit }
                  : undefined,
                paymentRemaining: targetOrder.paymentRemaining
                  ? { ...targetOrder.paymentRemaining, amount: nextRemaining }
                  : undefined,
              },
              { skipActionTts: true }
            );
            if (edited) {
              setPostSaveReview({
                order: edited,
                segments: buildOrderReadBackSegments(edited),
                phase: 'done',
                statusLine: `Đã sửa đơn #${edited.orderCode} theo lệnh "${spoken}".`,
              });
              speak(
                `Đã sửa đơn #${edited.orderCode}: tổng ${formatVNMoneySpeech(
                  edited.totalPrice
                )}, còn lại ${formatVNMoneySpeech(edited.remainingAmount)} nhé anh.`
              );
              return;
            }
          }

          setPostSaveReview(null);
          setOrderPrefill({
            editingOrderId: targetOrder.id,
            editingOrderCode: targetOrder.orderCode,
            customerName: targetOrder.customerName,
            phone: targetOrder.phone,
            address: targetOrder.address,
            productName: targetOrder.productName,
            productImage: targetOrder.productImage,
            totalPrice: targetOrder.totalPrice,
            depositAmount: targetOrder.depositAmount,
            depositMethod: targetOrder.depositMethod,
            remainingMethod: targetOrder.remainingMethod,
            shippingFee: targetOrder.shippingFee,
            deliveryDate: targetOrder.deliveryDate,
            bankId: targetOrder.bankId,
            bankName: targetOrder.bankName,
            bankAccountNumber: targetOrder.bankAccountNumber,
            bankAccountOwner: targetOrder.bankAccountOwner,
            warranty: targetOrder.warranty,
            notes: targetOrder.notes,
            autoFillNotice: `Đang sửa lại đơn #${targetOrder.orderCode} (lưu sẽ cập nhật trực tiếp, không tạo trùng).`,
          });
          setActiveTab('orders');
          speak(`Mở lại đơn ${targetOrder.customerName} để anh sửa nhé.`);
          return;
        }

        if (
          lower.includes('dung') ||
          lower.includes('ok') ||
          lower.includes('chinh xac')
        ) {
          setPostSaveReview((prev) =>
            prev ? { ...prev, phase: 'done', statusLine: 'Dạ vậy em lưu rồi nhé anh ✓' } : null
          );
          speak('Dạ vậy em lưu rồi nhé anh');
          window.setTimeout(() => setPostSaveReview(null), 1600);
          return;
        }
      };

      rec.onerror = () => stopPostSaveListener();
      rec.onend = () => {
        stopPostSaveListener();
      };
      rec.start();
    } catch {
      audioTaskManager.endListening();
    }
  };

  const handleAfterSaveOrder = (savedOrder: Order, isEdit: boolean) => {
    const actionType = isEdit ? 'update' : 'save';
    if (settings.readOrderBackAfterSave === false) {
      dispatchActionTtsEvent(actionType, {
        entity: 'đơn hàng',
        label: savedOrder.orderCode,
        message: isEdit ? 'Đã cập nhật đơn' : 'Đã lưu',
      });
      setActiveTab('customers');
      return;
    }

    const segments = buildOrderReadBackSegments(savedOrder);
    const fullSpeech = `${isEdit ? 'Đã cập nhật đơn rồi anh.' : 'Đã lưu đơn rồi anh.'} ${segments.join(
      ' '
    )} Anh kiểm tra lại xem đơn hàng có chính xác chưa ạ? Nếu sai anh nói 'Sửa lại' để em sửa. Nếu anh cần in đơn thì ra lệnh cho tôi 'In đơn' hoặc 'Lưu JPG' nhé.`;

    setPostSaveReview({
      order: savedOrder,
      segments,
      phase: 'reading',
      statusLine: 'Đang đọc lại thông tin đơn hàng...',
    });

    dispatchActionTtsEvent(actionType, {
      entity: 'đơn hàng',
      label: savedOrder.orderCode,
      message: fullSpeech,
      onEnd: () => {
        startPostSaveVoiceCommandListener(savedOrder);
      },
    });
  };

  const handleApplyDepositToExistingOrder = (
    orderId: string,
    alert: ParsedTransferAlert
  ) => {
    const target = orders.find((o) => o.id === orderId);
    if (!target) return;

    const newDeposit = target.depositAmount + alert.amount;
    const newRemaining = Math.max(0, target.totalPrice + (target.shippingFee || 0) - newDeposit);
    const matchedBank =
      VIETNAMESE_BANKS.find(
        (b) =>
          alert.bankName &&
          stripAccentsLower(b.shortName).includes(stripAccentsLower(alert.bankName))
      ) || VIETNAMESE_BANKS[0];

    handleUpdateOrder(
      target.id,
      {
        ...target,
        depositAmount: newDeposit,
        depositMethod: alert.source === 'bank' ? 'transfer' : target.depositMethod,
        remainingAmount: newRemaining,
        bankId: alert.source === 'bank' ? matchedBank.id : target.bankId,
        bankName: alert.source === 'bank' ? matchedBank.shortName : target.bankName,
        paymentDeposit:
          alert.source === 'bank'
            ? {
                method: 'transfer',
                amount: newDeposit,
                bankName: matchedBank.shortName,
                bankCode: matchedBank.code,
                bankLogo: matchedBank.logo,
                accountNumber: savedBank.accountNumber,
                accountName: savedBank.accountOwner,
              }
            : { method: 'cash', amount: newDeposit },
      },
      { skipActionTts: true }
    );

    setIncomingTransferAlert(null);
    setShowExistingOrderPicker(false);
    dispatchActionTtsEvent('update', {
      entity: 'đơn hàng',
      label: target.orderCode,
      message: `Đã ghi nhận thêm ${formatVNMoneySpeech(alert.amount)} vào đơn ${target.orderCode} của ${target.customerName}. Còn lại ${formatVNMoneySpeech(newRemaining)}.`,
    });
  };

  const upsertNotificationHistoryLog = (
    item: NotificationItem,
    opts?: { logLine?: string; markRead?: boolean }
  ) => {
    const nowMs = Date.now();
    const timeLabel = new Date(item.timestamp || nowMs).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const contentText = `${item.sender}: ${item.message}`;
    const retention = settingsRef.current.historyRetentionMonths ?? 3;
    setNotificationLogs((prev) => {
      const existing = prev.find((l) => l.id === item.id);
      if (existing) {
        return pruneNotificationLogs(
          prev.map((l) =>
            l.id === item.id
              ? {
                  ...l,
                  readAt: opts?.markRead ? new Date(nowMs).toISOString() : l.readAt,
                }
              : l
          ),
          retention
        );
      }
      const logEntry: NotificationLogEntry = {
        id: item.id,
        appName: item.appName,
        content: contentText,
        time: timeLabel,
        logLine:
          opts?.logLine || `Đã nhận thông báo: ${item.appName} - ${contentText} - ${timeLabel}`,
        timestampMs: nowMs,
        packageName: item.packageName,
        sender: item.sender,
        message: item.message,
        readAt: opts?.markRead ? new Date(nowMs).toISOString() : undefined,
      };
      return pruneNotificationLogs([logEntry, ...prev], retention);
    });
  };

  const handleReadNotification = (item: NotificationItem) => {
    const speech = `Thông báo từ ${item.appName}. ${item.sender}: ${item.message}`;
    speakVietnamese(speech, {
      volume: settings.assistantVolume,
      persona: settings.voicePersona,
      enabled: true,
      interrupt: true,
    });
    setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAloud: true } : n)));
    upsertNotificationHistoryLog(item, { markRead: true });
  };

  const handleMarkNotificationRead = (item: NotificationItem) => {
    setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAloud: true } : n)));
    upsertNotificationHistoryLog(item, { markRead: true });
  };

  const handleMarkAllNotificationsRead = () => {
    const selectedPackageSet = new Set(apps.filter((a) => a.installed && a.selected).map((a) => a.packageName));
    const unreadTargets = notifications.filter(
      (n) => selectedPackageSet.has(n.packageName) && !n.readAloud
    );
    if (unreadTargets.length === 0) return;
    setNotifications((prev) =>
      prev.map((n) => (selectedPackageSet.has(n.packageName) ? { ...n, readAloud: true } : n))
    );
    unreadTargets.forEach((item) => upsertNotificationHistoryLog(item, { markRead: true }));
  };

  const handleClearAllHistory = () => {
    setNotificationLogs([]);
    dispatchActionTtsEvent('delete', {
      entity: 'lịch sử thông báo',
      message: 'Đã xóa toàn bộ lịch sử đọc thông báo',
    });
  };

  const handleReplayHistoryLog = (entry: NotificationLogEntry) => {
    speakVietnamese(`Thông báo từ ${entry.appName}. ${entry.content}`, {
      volume: settings.assistantVolume,
      persona: settings.voicePersona,
      enabled: true,
      interrupt: true,
    });
  };

  const handleCreateOrderFromProactiveSuggestion = (sug: ProactiveNotifSuggestion) => {
    const nextList = proactiveSuggestionsRef.current.map((s) =>
      s.id === sug.id ? { ...s, status: 'ordered' as const } : s
    );
    proactiveSuggestionsRef.current = nextList;
    setProactiveSuggestions(nextList);
    setActiveProactiveBanner((cur) => (cur?.id === sug.id ? null : cur));
    setViewingProactiveOriginal((cur) => (cur?.id === sug.id ? null : cur));

    const isVerifiedBank = Boolean(sug.paymentVerified && sug.group === 'bank_transfer');
    setOrderPrefill({
      customerName: sug.extracted.customerName || '',
      phone: sug.extracted.phone || '',
      productName: sug.extracted.productName || '',
      depositAmount:
        isVerifiedBank && sug.extracted.amount ? sug.extracted.amount : undefined,
      depositMethod: isVerifiedBank ? 'transfer' : undefined,
      bankName: isVerifiedBank ? sug.extracted.bankName : undefined,
      deliveryDate: sug.extracted.deliveryDate,
      notes: sug.extracted.notes,
      sourceLabel: sug.appName,
      paymentVerified: isVerifiedBank,
      autoFillNotice: isVerifiedBank
        ? `Thông báo Ngân hàng (${sug.appName}) — anh kiểm tra lại trước khi bấm Lưu đơn.`
        : `Từ ${sug.appName} (chưa xác nhận tiền vào Ngân hàng) — các ô chưa rõ được để trống để anh điền & kiểm tra trước khi lưu.`,
    });
    handleSelectTab('orders');
  };

  const handleSaveCustomerReminderFromSuggestion = (sug: ProactiveNotifSuggestion) => {
    const displayName = (sug.extracted.customerName || sug.sender || '').trim();
    const cleanPhone = normalizeVNPhone(sug.extracted.phone || '');

    if (displayName || cleanPhone) {
      setCustomers((prev) => {
        const exists = prev.some(
          (c) =>
            (cleanPhone && normalizeVNPhone(c.phone) === cleanPhone) ||
            (displayName && stripAccentsLower(c.name) === stripAccentsLower(displayName))
        );
        if (exists) return prev;
        const newCustomer: Customer = {
          id: `cust-pro-${Date.now()}`,
          name: displayName || `Khách ${cleanPhone}`,
          phone: cleanPhone,
          address: '',
          lastProduct: sug.extracted.productName || PROACTIVE_GROUP_LABELS[sug.group],
          lastOrderCode: 'CHUA-TAO',
          lastOrderDate: new Date().toISOString(),
          totalSpent: 0,
          totalDebt: 0,
          orderCount: 0,
        };
        return [newCustomer, ...prev];
      });
    }

    const targetIso =
      sug.extracted.deliveryDate || new Date().toISOString().slice(0, 10);
    const [yyyy, mm, dd] = targetIso.split('-');
    const targetDisplay = yyyy && mm && dd ? `${dd}/${mm}/${yyyy}` : targetIso;
    const reminderId = `rem-pro-${sug.id}`;
    const reminderRecord: CalendarReminderRecord = {
      id: reminderId,
      orderId: sug.id,
      orderCode: sug.group === 'delivery_warranty' ? 'NHAC-HEN' : 'NHAC-TB',
      customerName: displayName || 'Khách từ thông báo',
      phone: cleanPhone,
      productName: sug.extracted.productName || PROACTIVE_GROUP_LABELS[sug.group],
      type: 'delivery',
      targetDateIso: targetIso,
      targetDateDisplay: targetDisplay,
      title: `[Việc cần làm] ${displayName || sug.appName}${
        sug.extracted.productName ? ` — ${sug.extracted.productName}` : ''
      }`,
      description: sug.rawMessage,
      location: '',
      syncStatus: 'pending',
      updatedAt: new Date().toISOString(),
    };

    const existingIdx = calendarRemindersRef.current.findIndex((r) => r.id === reminderId);
    const updatedReminders =
      existingIdx >= 0
        ? calendarRemindersRef.current.map((r) => (r.id === reminderId ? reminderRecord : r))
        : [reminderRecord, ...calendarRemindersRef.current];
    calendarRemindersRef.current = updatedReminders;
    setCalendarReminders(updatedReminders);

    const nextSuggestions = proactiveSuggestionsRef.current.map((s) =>
      s.id === sug.id
        ? {
            ...s,
            status: 'saved_for_later' as const,
            deferReason: 'Đã lưu vào Lịch sử việc cần làm — sẽ nhắc khi mở app.',
          }
        : s
    );
    proactiveSuggestionsRef.current = nextSuggestions;
    setProactiveSuggestions(nextSuggestions);
    setActiveProactiveBanner((cur) => (cur?.id === sug.id ? null : cur));
    setViewingProactiveOriginal((cur) => (cur?.id === sug.id ? null : cur));

    showFloatingToast({
      severity: 'success',
      message: 'Đã lưu vào Lịch sử công việc cần làm — sẽ nhắc lại khi mở app.',
    });
  };

  const handleDeferProactiveSuggestion = (suggestionId: string) => {
    const nextList = proactiveSuggestionsRef.current.map((s) =>
      s.id === suggestionId
        ? { ...s, status: 'deferred' as const, deferReason: 'Người dùng chọn nhắc lại sau' }
        : s
    );
    proactiveSuggestionsRef.current = nextList;
    setProactiveSuggestions(nextList);
    setActiveProactiveBanner((cur) => (cur?.id === suggestionId ? null : cur));
  };

  const handleDismissProactiveSuggestion = (suggestionId: string) => {
    const nextList = proactiveSuggestionsRef.current.map((s) =>
      s.id === suggestionId ? { ...s, status: 'dismissed' as const } : s
    );
    proactiveSuggestionsRef.current = nextList;
    setProactiveSuggestions(nextList);
    setActiveProactiveBanner((cur) => (cur?.id === suggestionId ? null : cur));
  };

  const handleReplayProactiveSuggestion = (sug: ProactiveNotifSuggestion) => {
    speakVietnamese(sug.speechPrompt, {
      volume: settings.assistantVolume,
      persona: settings.voicePersona,
      enabled: true,
      interrupt: true,
    });
  };

  const handleClearProactiveSuggestions = () => {
    proactiveSuggestionsRef.current = [];
    setProactiveSuggestions([]);
    setActiveProactiveBanner(null);
    showFloatingToast({
      severity: 'info',
      message: 'Đã dọn danh sách gợi ý thông báo.',
    });
  };

  const handleIncomingNotification = (
    item: NotificationItem,
    opts?: { skipJsTts?: boolean; logLine?: string }
  ) => {
    upsertNotificationHistoryLog(item, { logLine: opts?.logLine });

    const proactiveCandidate = analyzeNotificationForProactivePrompt(
      item,
      customers,
      settingsRef.current,
      proactiveSuggestionsRef.current
    );
    let proactiveSpokenHandled = false;
    if (proactiveCandidate) {
      const audioSnap = audioTaskManager.getSnapshot();
      const inQuiet = isWithinProactiveQuietHours(settingsRef.current);
      const canVoiceNow =
        settingsRef.current.assistantEnabled &&
        !inQuiet &&
        !audioSnap.notificationPaused &&
        audioSnap.state !== 'EXTERNAL_APP';

      let initialStatus: ProactiveNotifSuggestion['status'] = canVoiceNow
        ? 'pending'
        : 'deferred';
      let deferReason: string | undefined = !canVoiceNow
        ? inQuiet
          ? 'Đang trong giờ yên tĩnh — đã lưu gợi ý chờ.'
          : !settingsRef.current.assistantEnabled
            ? 'Giọng nói trợ lý đang tắt — đã lưu gợi ý chờ.'
            : audioSnap.notificationPaused
              ? 'Đọc thông báo đang tạm dừng — đã lưu gợi ý chờ.'
              : 'Ứng dụng khác đang dùng âm thanh — đã lưu gợi ý chờ.'
        : undefined;
      let spokenAt: string | undefined;

      if (canVoiceNow) {
        const dispatchStatus = audioTaskManager.enqueueOrSpeakNotification({
          id: `${item.id}-proactive`,
          signature: `proactive:${proactiveCandidate.fingerprint}`.slice(0, 140),
          text: proactiveCandidate.speechPrompt,
          speakFn: () => {
            speakVietnamese(proactiveCandidate.speechPrompt, {
              volume: settingsRef.current.assistantVolume,
              persona: settingsRef.current.voicePersona,
              enabled: settingsRef.current.assistantEnabled,
              interrupt: false,
              channel: 'notification',
            });
          },
        });
        if (dispatchStatus === 'spoken' || dispatchStatus === 'queued') {
          proactiveSpokenHandled = true;
          spokenAt = new Date().toISOString();
        } else {
          initialStatus = 'deferred';
          deferReason = 'Tạm hoãn phát âm do trùng hoặc bận — đã lưu gợi ý chờ.';
        }
      }

      const savedSuggestion: ProactiveNotifSuggestion = {
        ...proactiveCandidate,
        status: initialStatus,
        deferReason,
        spokenAt,
      };
      const nextList = [savedSuggestion, ...proactiveSuggestionsRef.current].slice(0, 120);
      proactiveSuggestionsRef.current = nextList;
      setProactiveSuggestions(nextList);
      if (!inQuiet) {
        setActiveProactiveBanner(savedSuggestion);
        void nativeShowNotification({
          title: `Gợi ý ${proactiveCandidate.appName}`,
          body: proactiveCandidate.shortSummary,
          category: proactiveCandidate.group === 'bank_transfer' ? 'transfer' : 'general',
          targetTab: 'history',
          key: `proactive:${proactiveCandidate.fingerprint}`,
        });
      }
    }

    const readMode: NotificationReadMode = settings.notificationReadMode || 'selected';
    const isImportantNotif = () => {
      const combined = stripAccentsLower(`${item.appName} ${item.sender} ${item.message}`);
      return (
        /(bank|vcb|mb|techcombank|acb|bidv|vietin|tpbank|vpbank|momo|zalopay|chuyen khoan|bien dong so du|cuoc goi nho|missed call|\+\s*\d)/.test(
          combined
        )
      );
    };
    const isSelectedApp = () => {
      if (!item.packageName) return true;
      const found = apps.find((a) => a.packageName === item.packageName);
      return found ? Boolean(found.selected) : true;
    };
    const shouldSpeak =
      !opts?.skipJsTts &&
      settings.assistantEnabled &&
      readMode !== 'off' &&
      (readMode === 'all' ||
        (readMode === 'selected' && isSelectedApp()) ||
        (readMode === 'important' && isImportantNotif()));

    if (!shouldSpeak && !proactiveSpokenHandled) {
      const skipReason = opts?.skipJsTts
        ? 'Native Android NotificationReader đã xử lý đọc trực tiếp'
        : !settings.assistantEnabled
          ? 'Trợ lý đang tắt'
          : readMode === 'off'
            ? 'Chế độ đọc thông báo đang TẮT'
            : readMode === 'selected'
              ? `App "${item.appName}" chưa được tích chọn theo dõi`
              : `Không thuộc nhóm Quan trọng (Chế độ: ${readMode})`;
      recordDiagnosticEvent({
        module: 'notification_tts',
        severity: 'debug',
        code: opts?.skipJsTts ? 'NOTIF_HANDLED_BY_NATIVE' : 'NOTIF_SKIPPED_JS',
        message: `Thông báo từ ${item.appName}: ${skipReason}`,
        detail: `${item.sender}: ${item.message}`.slice(0, 100),
      });
    }

    const queueNotificationSpeech = (speechText: string) => {
      if (!shouldSpeak || proactiveSpokenHandled) return;
      const signature = stripAccentsLower(`${item.packageName || item.appName}|${item.sender}|${item.message}`).slice(
        0,
        140
      );
      const status = audioTaskManager.enqueueOrSpeakNotification({
        id: item.id,
        signature,
        text: speechText,
        speakFn: () => {
          speakVietnamese(speechText, {
            volume: settingsRef.current.assistantVolume,
            persona: settingsRef.current.voicePersona,
            enabled: settingsRef.current.assistantEnabled,
            interrupt: false,
            channel: 'notification',
          });
        },
      });
      recordDiagnosticEvent({
        module: 'notification_tts',
        severity: status === 'spoken' || status === 'queued' ? 'info' : 'warn',
        code: `NOTIF_TTS_${status.toUpperCase()}`,
        message: `Đọc thông báo (${item.appName}) -> ${status}`,
        detail: speechText.slice(0, 90),
      });
    };

    if (settings.autoOrderFromBankEnabled !== false) {
      const parsed = parseIncomingTransferNotification(item, customers);
      if (parsed) {
        setNotifications((prev) => [{ ...item, readAloud: shouldSpeak }, ...prev]);
        setIncomingTransferAlert(parsed);
        setLatestTransferAlert(parsed);
        setShowExistingOrderPicker(false);
        void nativeShowNotification({
          title: parsed.source === 'bank' ? 'Tiền vào Ngân hàng' : 'Tin nhắn Zalo đặt cọc',
          body: `${parsed.customerName} — ${formatVND(parsed.amount)}`,
          category: 'transfer',
          targetTab: 'orders',
          key: `transfer:${item.id}`,
        });
        const amountSpeech = formatVNMoneySpeech(parsed.amount);
        queueNotificationSpeech(
          parsed.source === 'bank'
            ? `${parsed.customerName} vừa chuyển khoản ${amountSpeech}`
            : `${parsed.customerName} vừa nhắn Zalo báo cọc ${amountSpeech}`
        );
        return;
      }
    }

    setNotifications((prev) => [{ ...item, readAloud: shouldSpeak }, ...prev]);
    const inquiry = detectCustomerInquiry({
      sender: item.sender,
      message: item.message,
      appName: item.appName,
      packageName: item.packageName,
    });
    if (inquiry) {
      recordCustomerInquiry({
        sender: item.sender,
        appName: item.appName,
        packageName: item.packageName,
        message: item.message,
        detectedProduct: inquiry.detectedProduct,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-inq-alert`,
          role: 'assistant',
          text: inquiry.followUpPrompt,
          timestamp: new Date().toISOString(),
          actionSummary: `Khách hỏi giá: ${inquiry.detectedProduct}`,
        },
      ]);
    }
    const fullSpokenNotif = inquiry
      ? `Thông báo từ ${item.appName}. ${item.sender}: ${item.message}. ${inquiry.followUpPrompt}`
      : `Thông báo từ ${item.appName}. ${item.sender}: ${item.message}`;
    queueNotificationSpeech(fullSpokenNotif);
    // When native TTS already spoke the raw incoming notification on Android, follow up sequentially with the inquiry prompt
    if (inquiry && opts?.skipJsTts && !proactiveSpokenHandled && settingsRef.current.assistantEnabled && settingsRef.current.assistantReadAloud) {
      speakVietnamese(inquiry.followUpPrompt, {
        volume: settingsRef.current.assistantVolume,
        persona: settingsRef.current.voicePersona,
        enabled: true,
        interrupt: false,
        channel: 'notification',
      });
    }
  };
  handleIncomingNotificationRef.current = handleIncomingNotification;

  const handleReplayLastNotificationTenTimes = async () => {
    const latest = notifications[0];
    const fallbackText = latest
      ? `Thông báo từ ${latest.appName}. ${latest.sender}: ${latest.message}`
      : 'Kiểm tra đọc thông báo Vĩ Lương Business';

    if (isNativeAndroid()) {
      const started = await nativeReplayLastNotificationTenTimes(fallbackText);
      if (started) return;
    }

    replayTimersRef.current.forEach((t) => window.clearTimeout(t));
    replayTimersRef.current = [];
    for (let i = 1; i <= 10; i++) {
      const delayMs = (i - 1) * 3200;
      const timerId = window.setTimeout(() => {
        speakVietnamese(`Lần ${i}: ${fallbackText}`, {
          volume: settings.assistantVolume,
          persona: settings.voicePersona,
          enabled: true,
          interrupt: true,
        });
      }, delayMs);
      replayTimersRef.current.push(timerId);
    }
  };

  const handleReadAllUnreadNotifications = () => {
    const selectedSet = new Set(apps.filter((a) => a.selected).map((a) => a.packageName));
    const list = notifications.filter((n) => selectedSet.has(n.packageName));
    if (list.length === 0) {
      speak('Hiện không có thông báo mới nào từ các ứng dụng đã chọn.');
      return;
    }
    handleReadNotification(list[0]);
  };

  const tabs: Array<{ id: TabId; label: string; icon: Icon3DName }> = [
    { id: 'overview', label: 'Tổng quan', icon: 'overview' },
    { id: 'orders', label: 'Đơn hàng', icon: 'orders' },
    { id: 'customers', label: 'Khách hàng', icon: 'customers' },
    { id: 'inventory', label: 'Kho hàng', icon: 'inventory' },
    { id: 'assistant', label: 'Trợ lý AI', icon: 'assistant' },
    { id: 'web', label: 'Web', icon: 'web' },
    { id: 'notifications', label: 'Đọc Thông báo', icon: 'notifications' },
    { id: 'history', label: 'Lịch sử', icon: 'history' },
    { id: 'settings', label: 'Cài đặt', icon: 'settings' },
  ];

  return (
    <div
      className={`app-canvas theme-${settings.theme} h-[100dvh] lg:h-auto lg:min-h-[100dvh] flex flex-col overflow-hidden lg:overflow-visible lg:pb-10`}
    >
      {/* Top-Center Dynamic Island Weather Pill (never pushes layout down or covers controls) */}
      <DynamicWeatherIsland
        enabled={Boolean(settings.weatherAlertEnabled)}
        stormBadge={stormBadge}
        weather={weather}
        rainAlertMessage={rainAlertMessage}
        onRefreshWeather={() => {
          void runAutoStormCheck(false, false).catch(() => {});
        }}
      />

      {/* Liquid Glass Top Header (Desktop 9-Tab Nav; hidden on mobile/tablet where bottom tab bar handles navigation) */}
      <header className="hidden lg:block shrink-0 z-30 px-2.5 sm:px-4 md:px-6 pt-safe">
        <div className="hidden lg:flex max-w-7xl mx-auto app-card px-4 md:px-5 min-h-[60px] py-1.5 items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleSelectTab('overview')}
            className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 lg:flex-none cursor-pointer text-left"
          >
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex flex-col items-center justify-center shadow-md shrink-0"
              style={{
                background: 'linear-gradient(135deg, #4f46e5 0%, #9333ea 55%, #ec4899 100%)',
                border: '1px solid rgba(255,255,255,0.75)',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 36 36" fill="none">
                <circle cx="18" cy="18" r="12" stroke="white" strokeWidth="2.8" strokeDasharray="3.2 2.8" />
                <circle cx="18" cy="18" r="5.5" fill="white" />
              </svg>
            </div>
            <span className="font-display font-extrabold text-sm sm:text-base md:text-lg tracking-tight truncate min-w-0">
              {settings.businessName}
            </span>
          </button>

          {/* Desktop 9-Tab 3D Icon Nav */}
          <nav className="hidden lg:flex items-center gap-1 overflow-x-auto py-1">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              const isCenterAssistant = tab.id === 'assistant';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectTab(tab.id)}
                  className={`min-h-[44px] px-2.5 py-1.5 rounded-2xl text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all duration-300 cursor-pointer ${
                    isCenterAssistant
                      ? active
                        ? 'bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-500 text-white ring-2 ring-white/90 shadow-[0_6px_22px_rgba(147,51,234,0.45)] scale-[1.06]'
                        : 'bg-purple-500/20 border border-purple-300/70 hover:bg-purple-500/30 shadow-md'
                      : active
                        ? 'bg-white/60 dark:bg-white/20 ring-2 ring-white/80 shadow-lg scale-[1.03]'
                        : 'opacity-65 hover:opacity-95'
                  }`}
                >
                  <Icon3D
                    name={tab.icon}
                    size={isCenterAssistant ? 36 : 28}
                    className={isCenterAssistant ? 'w-8 h-8' : 'w-6 h-6'}
                  />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {googleProfile ? (
              <button
                type="button"
                onClick={() => handleSelectTab('settings')}
                title={`Đã đăng nhập: ${googleProfile.email}`}
                className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-2xl bg-white/45 dark:bg-white/15 border border-white/75 text-xs font-extrabold cursor-pointer hover:bg-white/60 transition-colors"
              >
                {googleProfile.photoURL ? (
                  <img
                    src={googleProfile.photoURL}
                    alt={googleProfile.displayName}
                    className="w-7 h-7 rounded-full object-cover border border-white"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Icon3D name="google" size={28} />
                )}
                <span className="max-w-[140px] truncate">
                  Xin chào {googleProfile.displayName || 'Trần Vĩ Lương'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setLoginRestoreModal({ step: 'login' })}
                className="hidden sm:flex btn-glass-secondary min-h-[38px] px-2.5 py-1 text-[11px] font-extrabold items-center gap-1.5 cursor-pointer"
              >
                <Icon3D name="google" size={28} />
                <span>Đăng nhập Google</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSelectTab('orders')}
              className="btn-glass-3d min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-4 py-1.5 sm:py-2 text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Icon3D name="add" size={28} className="w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
              <span>Lên đơn</span>
            </button>
          </div>
        </div>
      </header>

      {/* Independent Scrollable Main Content Container (reserves exact fixed bottom tab bar height) */}
      <main
        ref={mainScrollRef}
        onTouchStart={handleMainTouchStart}
        onTouchMove={handleMainTouchMove}
        onTouchEnd={handleMainTouchEnd}
        onTouchCancel={resetSwipeGesture}
        style={
          swipeDragX !== 0
            ? { transform: `translate3d(${swipeDragX}px, 0, 0)`, transition: 'none' }
            : undefined
        }
        className={`flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y lg:overflow-visible max-w-7xl w-full mx-auto ${
          activeTab === 'web'
            ? 'px-1.5 sm:px-2 pt-1'
            : activeTab === 'assistant'
              ? 'px-3 md:px-6 pt-[max(14px,calc(env(safe-area-inset-top)+8px))]'
              : 'px-3 md:px-6 pt-[max(16px,calc(env(safe-area-inset-top)+10px))]'
        } lg:py-7 ${
          tabSlideDir === 'left'
            ? 'tab-slide-left'
            : tabSlideDir === 'right'
              ? 'tab-slide-right'
              : ''
        }`}
      >
        {/* Part 2: Non-intrusive Top Customer Habit Suggestion */}
        {activeTab === 'overview' &&
          !dismissedTopCustomerTip &&
          learnedHabits.topCustomer && (
            <div className="mb-4 app-card p-3.5 flex flex-wrap items-center justify-between gap-2.5 border border-violet-300/70">
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon3D name="customers" size={36} />
                <p className="text-xs font-extrabold">
                  💡 {learnedHabits.topCustomer.name} hay mua máy (
                  {learnedHabits.topCustomer.orderCount} lần), anh có muốn gọi cho{' '}
                  {learnedHabits.topCustomer.name} không?
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    const dial = sanitizePhoneForDial(learnedHabits.topCustomer!.phone);
                    if (!dial) {
                      showFloatingToast({
                        severity: 'warning',
                        title: 'Chưa có số điện thoại hợp lệ',
                        message: `Khách "${learnedHabits.topCustomer!.name}" chưa có số điện thoại hợp lệ để gọi.`,
                      });
                      speakAction(`Khách ${learnedHabits.topCustomer!.name} chưa có số điện thoại hợp lệ`);
                      return;
                    }
                    await nativeCallPhone(dial, learnedHabits.topCustomer!.name);
                    speakAction(`Đang gọi cho ${learnedHabits.topCustomer!.name}`);
                  }}
                  className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Gọi ngay
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderPrefill({
                      customerName: learnedHabits.topCustomer!.name,
                      phone: learnedHabits.topCustomer!.phone,
                    });
                    setActiveTab('orders');
                  }}
                  className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Lên đơn cho {learnedHabits.topCustomer.name}
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedTopCustomerTip(true)}
                  className="btn-glass-secondary min-h-[34px] px-2.5 text-xs font-bold cursor-pointer"
                >
                  Ẩn
                </button>
              </div>
            </div>
          )}
        {visitedTabs.includes('overview') && (
          <div className={activeTab === 'overview' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'overview'}>
            <TabOverview
              orders={orders}
              customers={customers}
              inventory={inventory}
              weather={weather}
              weatherLoading={weatherLoading}
              theme={settings.theme}
              notificationLogs={notificationLogs}
              onReplayLastNotificationTenTimes={handleReplayLastNotificationTenTimes}
              onRefreshWeather={handleRefreshWeather}
              onNavigateTab={handleSelectTab}
              onPreviewOrder={setPreviewOrder}
              onEditOrder={handleEditOrderFromList}
              onDeleteOrder={handleDeleteOrder}
              onSpeakAction={speakAction}
            />
          </div>
        )}

        {visitedTabs.includes('orders') && (
          <div className={activeTab === 'orders' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'orders'}>
            <TabOrders
              orders={orders}
              customers={customers}
              inventory={inventory}
              savedBank={savedBank}
              settings={settings}
              learnedHabits={learnedHabits}
              isActive={activeTab === 'orders'}
              prefill={orderPrefill}
              onClearPrefill={() => setOrderPrefill(null)}
              onSaveOrder={handleSaveOrder}
              onUpdateOrder={handleUpdateOrder}
              onDeleteOrder={handleDeleteOrder}
              onSaveBankAccount={setSavedBank}
              onPreviewOrder={(ord) => {
                setPreviewOpts({});
                setPreviewOrder(ord);
              }}
              onSpeakAction={speakAction}
              onSpeakUrgent={speakUrgent}
              onAfterSaveOrder={handleAfterSaveOrder}
              onReportAppError={reportAppError}
              onOpenShopSettings={handleOpenShopSettings}
              recentTransferAlert={latestTransferAlert}
            />
          </div>
        )}

        {visitedTabs.includes('inventory') && (
          <div className={activeTab === 'inventory' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'inventory'}>
            <TabInventory
              inventory={inventory}
              orders={orders}
              onAddItem={(item) => {
                setInventory((prev) => [
                  { ...item, id: `inv-${Date.now()}`, createdAt: new Date().toISOString() },
                  ...prev,
                ]);
                dispatchActionTtsEvent('save', {
                  entity: 'kho máy',
                  label: item.name,
                  message: `Đã lưu máy ${item.name} vào kho`,
                });
              }}
              onDeleteItem={(id) => {
                const targetItem = inventory.find((i) => i.id === id);
                setInventory((prev) => prev.filter((i) => i.id !== id));
                dispatchActionTtsEvent('delete', {
                  entity: 'kho máy',
                  label: targetItem?.name,
                  message: targetItem ? `Đã xóa máy ${targetItem.name} khỏi kho` : 'Đã xóa máy khỏi kho',
                });
              }}
              onQuickCreateOrder={(item) => {
                setOrderPrefill({
                  productName: item.name,
                  productImage: item.imageUrl,
                  totalPrice: item.price,
                });
                handleSelectTab('orders');
              }}
              onSpeakAction={speakAction}
            />
          </div>
        )}

        {visitedTabs.includes('customers') && (
          <div className={activeTab === 'customers' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'customers'}>
            <TabCustomers
            customers={customers}
            isActive={activeTab === 'customers'}
            orders={orders}
            calendarReminders={calendarReminders}
            googleProfile={googleProfile}
            hasGoogleAccessToken={googleAccessReady && Boolean(getGoogleAccessToken())}
            shopAddress={settings.shopAddress}
            shopLat={settings.shopLat}
            shopLon={settings.shopLon}
            shopAddressConfigured={Boolean(settings.shopAddressConfigured)}
            onOpenShopSettings={handleOpenShopSettings}
            onOrderForCustomer={(customer) => {
              setOrderPrefill({
                customerName: customer.name,
                phone: customer.phone,
                address: customer.address,
              });
              handleSelectTab('orders');
            }}
            onEditOrder={(ord) => handleEditOrderFromList(ord)}
            onSpeakAction={speakAction}
            onSyncCustomerCalendar={async (customer, options) => {
              const cPhone = normalizeVNPhone(customer.phone || '');
              const targets = calendarRemindersRef.current.filter((r) => {
                const rPhone = normalizeVNPhone(r.phone || '');
                const matchesCustomer =
                  (cPhone && rPhone && cPhone === rPhone) ||
                  stripAccentsLower(r.customerName) === stripAccentsLower(customer.name);
                return matchesCustomer && r.syncStatus !== 'synced';
              });
              if (targets.length === 0) {
                return {
                  ok: true,
                  syncedCount: 0,
                  needsConfirmCount: 0,
                  message: 'Tất cả lịch giao máy và bảo hành của khách này đã đồng bộ rồi ạ.',
                };
              }
              const batch = await syncRemindersBatch(targets, calendarRemindersRef.current, {
                allowPatchExisting: options?.allowPatchExisting,
              });
              calendarRemindersRef.current = batch.updatedAll;
              setCalendarReminders(batch.updatedAll);
              if (batch.authRequired) {
                setGoogleAccessReady(false);
                return {
                  ok: false,
                  authRequired: true,
                  syncedCount: batch.syncedCount,
                  needsConfirmCount: batch.needsConfirmReminders.length,
                  message: 'Phiên Google Lịch cần đăng nhập lại để đồng bộ trực tiếp.',
                };
              }
              if (batch.needsConfirmReminders.length > 0 && !options?.allowPatchExisting) {
                return {
                  ok: batch.syncedCount > 0,
                  syncedCount: batch.syncedCount,
                  needsConfirmCount: batch.needsConfirmReminders.length,
                  message:
                    batch.syncedCount > 0
                      ? `Đã đồng bộ ${batch.syncedCount} sự kiện mới. Còn ${batch.needsConfirmReminders.length} sự kiện cũ đã sửa cần xác nhận cập nhật.`
                      : `Có ${batch.needsConfirmReminders.length} sự kiện cũ vừa sửa, bấm Xác nhận cập nhật để ghi lên Google Lịch.`,
                };
              }
              if (batch.syncedCount > 0) {
                return {
                  ok: true,
                  syncedCount: batch.syncedCount,
                  needsConfirmCount: 0,
                  message: `Đã đồng bộ ${batch.syncedCount} sự kiện lên Google Lịch: ${batch.syncedSummaries.join(', ')}.`,
                };
              }
              return {
                ok: false,
                syncedCount: 0,
                needsConfirmCount: 0,
                message: batch.errorMessage || 'Không thể đồng bộ lên Google Lịch lúc này.',
              };
            }}
            onSignInAndSyncCustomer={async (customer) => {
              try {
                const res = await googleSignIn();
                setGoogleProfile(res.profile);
                setGoogleAccessReady(true);
                setSettings((prev) => ({
                  ...prev,
                  ownerName: res.profile.displayName || prev.ownerName,
                  googleEmail: res.profile.email || prev.googleEmail,
                }));

                const cPhone = normalizeVNPhone(customer.phone || '');
                const customerTargets = calendarRemindersRef.current.filter((r) => {
                  const rPhone = normalizeVNPhone(r.phone || '');
                  const matchesCustomer =
                    (cPhone && rPhone && cPhone === rPhone) ||
                    stripAccentsLower(r.customerName) === stripAccentsLower(customer.name);
                  return matchesCustomer && !r.googleEventId && r.syncStatus !== 'synced';
                });
                const allNewTargets = calendarRemindersRef.current.filter(
                  (r) => !r.googleEventId && r.syncStatus !== 'synced'
                );
                const targets = allNewTargets.length > 0 ? allNewTargets : customerTargets;
                if (targets.length === 0) {
                  return {
                    ok: true,
                    syncedCount: 0,
                    needsConfirmCount: 0,
                    message: `Đã kết nối Google (${res.profile.email}). Tất cả sự kiện đã được đồng bộ.`,
                  };
                }
                const batch = await syncRemindersBatch(targets, calendarRemindersRef.current, {
                  allowPatchExisting: false,
                });
                calendarRemindersRef.current = batch.updatedAll;
                setCalendarReminders(batch.updatedAll);
                return {
                  ok: batch.syncedCount > 0 || !batch.errorMessage,
                  syncedCount: batch.syncedCount,
                  needsConfirmCount: batch.needsConfirmReminders.length,
                  message:
                    batch.syncedCount > 0
                      ? `Đã đăng nhập & đồng bộ ${batch.syncedCount} sự kiện lên Google Lịch (${batch.syncedSummaries.join(', ')}).`
                      : batch.errorMessage || 'Đã đăng nhập Google thành công.',
                };
              } catch (err: unknown) {
                return {
                  ok: false,
                  syncedCount: 0,
                  needsConfirmCount: 0,
                  message:
                    err instanceof Error
                      ? err.message
                      : 'Chưa hoàn tất đăng nhập Google.',
                };
              }
            }}
            onSyncSingleReminder={async (reminder, allowPatchExisting) => {
              const res = await syncReminderToGoogleCalendar(reminder, {
                allowPatchExisting,
              });
              if (res.ok) {
                const updated = calendarRemindersRef.current.map((r) =>
                  r.id === reminder.id
                    ? {
                        ...r,
                        syncStatus: 'synced' as const,
                        googleEventId: res.eventId || r.googleEventId,
                        googleEventUrl: res.eventUrl || r.googleEventUrl,
                        lastError: undefined,
                        updatedAt: new Date().toISOString(),
                      }
                    : r
                );
                calendarRemindersRef.current = updated;
                setCalendarReminders(updated);
                return { ok: true, message: res.message };
              }
              if (res.reason === 'AUTH_REQUIRED') {
                setGoogleAccessReady(false);
                return { ok: false, authRequired: true, message: res.message };
              }
              return { ok: false, message: res.message };
            }}
            />
          </div>
        )}

        {visitedTabs.includes('assistant') && (
          <div className={activeTab === 'assistant' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'assistant'}>
            <TabAssistant
              settings={settings}
              messages={messages}
              orders={orders}
              customers={customers}
              inventory={inventory}
              savedBank={savedBank}
              notifications={notifications}
              isTabActive={activeTab === 'assistant'}
              bgAssistantActive={bgAssistantActive}
              micPaused={micPaused}
              onToggleBackgroundAssistant={handleToggleBackgroundAssistant}
              onTogglePauseMic={() => setMicPaused((v) => !v)}
              onResumeMic={() => setMicPaused(false)}
              onTurnOffAllMic={handleTurnOffAllMic}
              showMiniBrowser={showMiniBrowser}
              onSetShowMiniBrowser={setShowMiniBrowser}
              miniBrowserRef={miniBrowserRef}
              activeEmbed={activeEmbed}
              onSetActiveEmbed={setActiveEmbed}
              onAddMessage={(msg) => setMessages((prev) => [...prev, msg])}
              onClearChat={() => setMessages([])}
              onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
              onSpeakText={(t, onEnd, opts) =>
                speak(t, undefined, onEnd, opts?.isAlert, opts?.rateOverride)
              }
              onReadNotifications={handleReadAllUnreadNotifications}
              onSaveVoiceOrder={(payload) => {
                const created = createOrderRecord(payload);
                return created;
              }}
              onNavigateTab={handleSelectTab}
              onOpenOrderInvoice={(ord, opts) => {
                setPreviewOpts(opts || {});
                setPreviewOrder(ord);
              }}
              onDeleteOrder={handleDeleteOrder}
              onClearTodayNotifications={() => {
                const todayIso = new Date().toISOString().slice(0, 10);
                setNotifications((prev) =>
                  prev.filter((n) => n.timestamp.slice(0, 10) !== todayIso)
                );
              }}
              onReadSingleNotification={handleReadNotification}
              learnedHabits={learnedHabits}
              externalCommand={pendingAssistantCommand}
              onConsumeExternalCommand={() => setPendingAssistantCommand(null)}
              externalWakeListenSignal={assistantWakeListenSignal}
              externalWakeSkipTing={assistantWakeSkipTing}
              onConsumeWakeSkipTing={() => setAssistantWakeSkipTing(false)}
              nativeWakeStatus={nativeWakeStatus}
              onBeforeOpenWebCommand={handleBeforeOpenWebCommand}
              onReportAppError={reportAppError}
              onOpenSettingsApiKeyGuide={() => {
                setOpenKeyGuideTrigger((v) => v + 1);
                handleSelectTab('settings');
              }}
            />
          </div>
        )}

        {visitedTabs.includes('web') && (
          <div className={activeTab === 'web' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'web'}>
            <TabWeb
              isTabActive={activeTab === 'web'}
              showMiniBrowser={showMiniBrowser}
              onOpenMiniBrowser={(q) => {
                handleBeforeOpenWebCommand('browser');
                setShowMiniBrowser(true);
                if (q) {
                  miniBrowserRef.current?.dispatchAction({
                    type: 'search',
                    query: q,
                    source: 'all',
                    speechReply: '',
                    actionLabel: `Tìm: ${q}`,
                  });
                }
              }}
              onCloseMiniBrowser={() => setShowMiniBrowser(false)}
              miniBrowserRef={miniBrowserRef}
              activeEmbed={activeEmbed}
              onSetActiveEmbed={setActiveEmbed}
              onWakeWordToAssistant={(rem) => {
                handleSelectTab('assistant');
                if (rem && rem.trim().length > 2) {
                  setPendingAssistantCommand(rem.trim());
                } else {
                  setAssistantWakeListenSignal((v) => v + 1);
                }
              }}
            />
          </div>
        )}

        {visitedTabs.includes('notifications') && (
          <div className={activeTab === 'notifications' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'notifications'}>
            <TabNotifications
              settings={settings}
              apps={apps}
              notifications={notifications}
              notificationLogs={notificationLogs}
              weather={weather}
              onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
              onUpdateApps={setApps}
              onReadNotification={handleReadNotification}
              onAddTestNotification={(item) => handleIncomingNotification(item)}
              onReplayLastNotificationTenTimes={handleReplayLastNotificationTenTimes}
              onTriggerRainAlert={() => {
                void runAutoStormCheck(true, true);
              }}
              onSpeakText={(t) => speak(t)}
              onReportAppError={reportAppError}
              onOpenAssistantTab={() => handleSelectTab('assistant')}
              onMarkAsRead={handleMarkNotificationRead}
              onMarkAllAsRead={handleMarkAllNotificationsRead}
              onOpenHistoryTab={() => handleSelectTab('history')}
            />
          </div>
        )}

        {visitedTabs.includes('history') && (
          <div className={activeTab === 'history' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'history'}>
            <TabHistory
              logs={notificationLogs}
              retentionMonths={settings.historyRetentionMonths ?? 3}
              onChangeRetentionMonths={(months) =>
                setSettings((prev) => ({ ...prev, historyRetentionMonths: months }))
              }
              onClearAllHistory={handleClearAllHistory}
              onReplayLog={handleReplayHistoryLog}
              onOpenNotificationsTab={() => handleSelectTab('notifications')}
              settings={settings}
              onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
              proactiveSuggestions={proactiveSuggestions}
              onCreateOrderFromSuggestion={handleCreateOrderFromProactiveSuggestion}
              onSaveReminderFromSuggestion={handleSaveCustomerReminderFromSuggestion}
              onDeferSuggestion={handleDeferProactiveSuggestion}
              onDismissSuggestion={handleDismissProactiveSuggestion}
              onReplaySuggestionPrompt={handleReplayProactiveSuggestion}
              onClearProactiveSuggestions={handleClearProactiveSuggestions}
            />
          </div>
        )}

        {visitedTabs.includes('settings') && (
          <div className={activeTab === 'settings' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'settings'}>
            <TabSettings
            settings={settings}
            orders={orders}
            customers={customers}
            inventory={inventory}
            savedBank={savedBank}
            learnedHabits={learnedHabits}
            openKeyGuideTrigger={openKeyGuideTrigger}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onRestoreBackup={handleApplyFullRestoreSnapshot}
            onSpeakText={(t, persona) => speak(t, persona)}
            onDeleteHabit={(key: HabitKey) => {
              clearSingleHabitKey(key);
              setLearnedHabits(computeAndSaveHabits(orders, customers));
              dispatchActionTtsEvent('delete', {
                entity: 'thói quen',
                message: 'Đã xóa thói quen đã học',
              });
            }}
            onClearAllHabits={() => {
              clearAllLearnedHabits();
              setLearnedHabits(computeAndSaveHabits(orders, customers));
              dispatchActionTtsEvent('delete', {
                entity: 'thói quen',
                message: 'Đã xóa tất cả thói quen đã học',
              });
            }}
            onRelearnHabits={() => {
              resetHabitLearningBlocklist();
              setLearnedHabits(computeAndSaveHabits(orders, customers));
              dispatchActionTtsEvent('update', {
                entity: 'thói quen',
                message: 'Đã phân tích và học lại thói quen từ đơn hàng hiện có',
              });
            }}
            onSignedInProfile={(profile) => {
              setGoogleProfile(profile);
              setGoogleAccessReady(Boolean(getGoogleAccessToken()));
              setSettings((prev) => ({
                ...prev,
                ownerName: profile.displayName || prev.ownerName,
                googleEmail: profile.email || prev.googleEmail,
              }));
              if (settings.calendarWarrantySync) {
                void flushPendingCalendarReminders();
              }
            }}
            onSignedOutProfile={() => {
              setGoogleProfile(null);
              setGoogleAccessReady(false);
            }}
            onRunSmartBackupNow={() => handleRunSmartBackup(true)}
            onOpenRestoreModal={(step) => setLoginRestoreModal({ step })}
            onOpenLockPermissionsWizard={() => setShowLockPermissionsModal(true)}
            onTestLockScreenMode={async () => {
              const bridge = getBridge();
              if (isNativeAndroid() && bridge?.showFloatingBubble) {
                try {
                  const res = await bridge.showFloatingBubble({
                    visible: true,
                    trigger: 'lock_test',
                    label: 'Nghe đây anh Lương',
                  });
                  if (res?.shown) {
                    return;
                  }
                } catch {
                  // Fallback to unified 3D bubble
                }
              }
              setLockTestMode(true);
              setWakeTestSource('lock_test');
              setWakeTestRemainder(undefined);
              setWakeTestSignal((v) => v + 1);
            }}
            onOpenAssistantTab={() => handleSelectTab('assistant')}
            onTestOkAssistant={() => {
              setLockTestMode(false);
              setWakeTestSource('manual_test');
              setWakeTestRemainder(undefined);
              setWakeTestSignal((v) => v + 1);
            }}
            nativeWakeStatus={nativeWakeStatus}
            bgAssistantActive={bgAssistantActive}
            onToggleBackgroundAssistant={handleToggleBackgroundAssistant}
            />
          </div>
        )}
        {/* Bottom spacer reserving fixed bottom tab bar height + 14px protruding center orb */}
        <div
          className="lg:hidden shrink-0 pointer-events-none"
          style={{ height: `${keyboardOffset > 100 ? Math.min(keyboardOffset + 24, 340) : bottomBarHeight + 24}px` }}
          aria-hidden="true"
        />
      </main>

      {/* Mobile / Tablet 9-Tab Liquid Glass Bottom Bar — aligned horizontal baseline, zero label clipping */}
      <nav
        ref={bottomNavRef}
        style={{ position: 'fixed', left: 0, right: 0, bottom: 0 }}
        aria-hidden={keyboardOffset > 100}
        className={`lg:hidden z-40 min-h-[82px] bg-white/84 text-slate-900 backdrop-blur-2xl border-t border-white/85 rounded-t-[24px] shadow-[0_-8px_32px_rgba(79,70,229,0.16),inset_0_1.5px_1px_rgba(255,255,255,0.9)] px-[3px] pt-[4px] pb-[max(6px,env(safe-area-inset-bottom))] transition-transform duration-150 overflow-visible ${
          keyboardOffset > 100 ? 'translate-y-full pointer-events-none' : 'translate-y-0'
        }`}
      >
        <div className="flex items-stretch justify-between w-full gap-[2px] sm:gap-[4px]">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            const isCenterAssistant = tab.id === 'assistant';
            const flexWeightClass =
              tab.id === 'notifications'
                ? 'flex-[1.46_1_0%]'
                : tab.id === 'customers'
                  ? 'flex-[1.08_1_0%]'
                  : isCenterAssistant
                    ? 'flex-[1.48_1_0%]'
                    : 'flex-[1_1_0%]';

            if (isCenterAssistant) {
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectTab(tab.id)}
                  className={`${flexWeightClass} min-w-0 h-[74px] relative flex flex-col items-center justify-start pt-[4px] gap-[3px] px-[2px] rounded-2xl cursor-pointer transition-all duration-300 ${
                    active
                      ? 'bg-gradient-to-b from-purple-500/18 via-violet-500/12 to-fuchsia-400/18 border border-purple-400/75 shadow-[0_0_14px_rgba(126,34,206,0.34)]'
                      : 'border border-transparent hover:bg-white/40'
                  }`}
                >
                  <span className="relative h-[30px] w-[54px] flex items-end justify-center shrink-0">
                    <span
                      className={`absolute bottom-0 left-1/2 -translate-x-1/2 w-[54px] h-[54px] rounded-full flex items-center justify-center transition-all duration-300 bg-gradient-to-br from-indigo-600 via-purple-600 to-fuchsia-600 border-2 border-purple-200/95 shadow-[0_0_20px_rgba(147,51,234,0.82),0_8px_18px_rgba(88,28,135,0.48)] ${
                        active
                          ? 'ring-2 ring-purple-300 shadow-[0_0_26px_rgba(126,34,206,0.95),0_10px_22px_rgba(88,28,135,0.55)]'
                          : ''
                      }`}
                    >
                      <Icon3D
                        name="assistant"
                        size={32}
                        activeTint={active ? 'purple' : undefined}
                      />
                    </span>
                  </span>
                  <span
                    className={`text-[10.5px] leading-[1.08] tracking-[-0.03em] text-center whitespace-nowrap ${
                      active
                        ? 'font-bold text-[#581c87]'
                        : 'font-semibold text-slate-800'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            }

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className={`${flexWeightClass} min-w-0 h-[74px] flex flex-col items-center justify-start pt-[4px] gap-[3px] px-[2px] rounded-2xl cursor-pointer transition-all duration-300 ${
                  active
                    ? 'bg-gradient-to-b from-purple-500/20 via-violet-500/15 to-fuchsia-400/20 backdrop-blur-md border border-purple-400/80 shadow-[0_0_16px_rgba(126,34,206,0.42),inset_0_1px_1px_rgba(255,255,255,0.85)]'
                    : 'border border-transparent hover:bg-white/40'
                }`}
              >
                <span
                  className={`h-[30px] w-[30px] rounded-xl flex items-center justify-center shrink-0 transition-all duration-300 ${
                    active
                      ? 'ring-2 ring-purple-700/85 shadow-[0_0_12px_rgba(126,34,206,0.58)]'
                      : ''
                  }`}
                >
                  <Icon3D
                    name={tab.icon}
                    size={32}
                    activeTint={active ? 'purple' : undefined}
                  />
                </span>
                <span
                  className={`text-[10.5px] tracking-[-0.035em] leading-[1.08] text-center whitespace-normal break-words max-w-full ${
                    active
                      ? 'font-bold text-[#581c87]'
                      : 'font-semibold text-slate-800'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Calendar Warranty & Delivery Toast */}
      {calendarToast && (
        <div className="fixed top-20 left-4 z-50 max-w-sm app-card p-3.5 space-y-2.5 shadow-2xl">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold">
              <Icon3D name="calendar" size={28} />
              <span>Google Lịch Giao Máy &amp; Bảo Hành</span>
            </div>
            <button
              type="button"
              onClick={() => setCalendarToast(null)}
              className="btn-glass-secondary px-2 py-0.5 text-[11px] font-bold cursor-pointer"
            >
              Đóng
            </button>
          </div>
          <p className="text-xs font-semibold leading-relaxed">{calendarToast}</p>
          {(!googleAccessReady || !getGoogleAccessToken()) &&
            calendarReminders.some((r) => !r.googleEventId && r.syncStatus !== 'synced') && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await googleSignIn();
                    setGoogleProfile(res.profile);
                    setGoogleAccessReady(true);
                    setSettings((prev) => ({
                      ...prev,
                      ownerName: res.profile.displayName || prev.ownerName,
                      googleEmail: res.profile.email || prev.googleEmail,
                    }));
                    await flushPendingCalendarReminders();
                  } catch (err: unknown) {
                    setCalendarToast(
                      err instanceof Error ? err.message : 'Chưa hoàn tất đăng nhập Google.'
                    );
                  }
                }}
                className="w-full min-h-[38px] px-3 rounded-xl bg-white text-[#1f1f1f] border border-[#747775] hover:bg-slate-50 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Đăng nhập Google &amp; Đồng bộ ngay</span>
              </button>
            )}
        </div>
      )}

      {/* Explicit Confirmation Modal Before Updating Already-Synced Google Calendar Events */}
      {pendingCalendarPatchConfirm && pendingCalendarPatchConfirm.length > 0 && (
        <div className="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5">
          <div className="app-card max-w-md w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <Icon3D name="calendar" size={36} />
              <div>
                <h3 className="text-base font-extrabold">Cập nhật sự kiện Google Lịch?</h3>
                <p className="text-xs app-text-muted">
                  Đơn hàng vừa sửa có sự kiện đã đồng bộ trước đó trên Google Lịch.
                </p>
              </div>
            </div>
            <div className="app-card-muted p-3 space-y-1.5 text-xs">
              {pendingCalendarPatchConfirm.map((rec) => (
                <p key={rec.id} className="font-bold">
                  • {rec.type === 'delivery' ? 'Giao máy' : 'Bảo hành'} ({rec.targetDateDisplay}) — {rec.customerName}
                </p>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const list = pendingCalendarPatchConfirm;
                  setPendingCalendarPatchConfirm(null);
                  await flushPendingCalendarReminders(list, true);
                }}
                className="btn-glass-3d flex-1 min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Xác nhận cập nhật Google Lịch
              </button>
              <button
                type="button"
                onClick={() => setPendingCalendarPatchConfirm(null)}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold cursor-pointer"
              >
                Giữ nguyên
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bank / Zalo Incoming Transfer Action Bubble (Part 2) */}
      {incomingTransferAlert && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5">
          <div className="app-card max-w-md w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Icon3D
                  name={incomingTransferAlert.source === 'zalo' ? 'zalo' : 'bank'}
                  size={36}
                />
                <div>
                  <p className="text-xs font-extrabold uppercase text-emerald-700 dark:text-emerald-300">
                    {incomingTransferAlert.source === 'bank'
                      ? 'Biến động tiền vào Ngân hàng'
                      : 'Tin nhắn Zalo đặt cọc'}
                  </p>
                  <p className="text-base font-extrabold">
                    {incomingTransferAlert.customerName} —{' '}
                    {formatVND(incomingTransferAlert.amount)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIncomingTransferAlert(null);
                  setShowExistingOrderPicker(false);
                }}
                className="btn-glass-secondary min-h-[34px] px-2.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>

            <p className="text-xs app-text-muted app-card-muted p-2.5">
              {incomingTransferAlert.noteContent}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const alertData = incomingTransferAlert;
                  setIncomingTransferAlert(null);
                  setShowExistingOrderPicker(false);
                  setOrderPrefill({
                    customerName: alertData.customerName,
                    phone: alertData.phone || '',
                    address: alertData.address || '',
                    productName: alertData.productHint || '',
                    depositAmount: alertData.amount,
                    depositMethod: alertData.source === 'bank' ? 'transfer' : 'cash',
                    bankName: alertData.bankName,
                    autoFillNotice:
                      'Máy gì, giá bao nhiêu anh? (Đã điền sẵn khách, tiền cọc & chuyển khoản)',
                  });
                  setActiveTab('orders');
                  speak('Máy gì, giá bao nhiêu anh?');
                }}
                className="btn-glass-3d flex-1 min-h-[42px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Tạo đơn luôn
              </button>

              <button
                type="button"
                onClick={() => setShowExistingOrderPicker((v) => !v)}
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold cursor-pointer"
              >
                Đã có đơn rồi - Ghi cọc vào đơn cũ
              </button>

              <button
                type="button"
                onClick={() => {
                  setIncomingTransferAlert(null);
                  setShowExistingOrderPicker(false);
                }}
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold cursor-pointer"
              >
                Để sau
              </button>
            </div>

            {showExistingOrderPicker && (
              <div className="space-y-2 pt-2 border-t border-white/40 max-h-48 overflow-y-auto">
                <p className="text-xs font-extrabold">Chọn đơn cũ để cộng tiền cọc:</p>
                {orders.slice(0, 6).map((ord) => (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() =>
                      handleApplyDepositToExistingOrder(ord.id, incomingTransferAlert)
                    }
                    className="w-full app-card-muted p-2.5 text-left text-xs flex items-center justify-between gap-2 hover:bg-white/45 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-extrabold truncate">
                        #{ord.orderCode} · {ord.customerName}
                      </p>
                      <p className="app-text-muted truncate">{ord.productName}</p>
                    </div>
                    <span className="font-mono font-bold text-purple-700 shrink-0">
                      Còn: {formatVND(ord.remainingAmount)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Proactive Notification Assistant Foreground Prompt Card */}
      {activeProactiveBanner && (
        <div className="fixed top-20 left-3 right-3 sm:left-auto sm:right-4 sm:w-[410px] z-40">
          <div className="app-card p-4 space-y-3 shadow-2xl border border-white/60 backdrop-blur-xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-white/50 flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4 text-indigo-600 dark:text-indigo-300" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold text-indigo-700 dark:text-indigo-300 truncate">
                    {activeProactiveBanner.appName} ·{' '}
                    {activeProactiveBanner.paymentVerified
                      ? 'Đã xác nhận tiền vào TK'
                      : activeProactiveBanner.sourceType === 'zalo'
                        ? 'Tin Zalo (Chưa xác nhận CK ngân hàng)'
                        : PROACTIVE_GROUP_LABELS[activeProactiveBanner.group]}
                  </p>
                  <p className="text-xs sm:text-sm font-extrabold break-words">
                    {activeProactiveBanner.shortSummary}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveProactiveBanner(null)}
                aria-label="Đóng thông báo gợi ý"
                className="btn-glass-secondary w-8 h-8 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs leading-relaxed bg-white/35 dark:bg-slate-900/35 rounded-xl p-2.5 border border-white/40">
              “{activeProactiveBanner.speechPrompt}”
            </p>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCreateOrderFromProactiveSuggestion(activeProactiveBanner)}
                className="btn-glass-3d min-h-[38px] px-3 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>CÓ — Tạo đơn</span>
              </button>
              <button
                type="button"
                onClick={() => handleSaveCustomerReminderFromSuggestion(activeProactiveBanner)}
                className="btn-glass-secondary min-h-[38px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
                <span>LƯU VÀO LỊCH SỬ</span>
              </button>
              <button
                type="button"
                onClick={() => setViewingProactiveOriginal(activeProactiveBanner)}
                className="btn-glass-secondary min-h-[38px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-sky-600 dark:text-sky-300" />
                <span>Xem gốc</span>
              </button>
              <button
                type="button"
                onClick={() => handleReplayProactiveSuggestion(activeProactiveBanner)}
                aria-label="Nghe lại câu hỏi"
                className="btn-glass-secondary min-h-[38px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-300" />
              </button>
              <button
                type="button"
                onClick={() => handleDeferProactiveSuggestion(activeProactiveBanner.id)}
                className="btn-glass-secondary min-h-[38px] px-2.5 text-xs font-bold cursor-pointer"
              >
                Nhắc sau
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Original Proactive Notification Modal (from Foreground Banner) */}
      {viewingProactiveOriginal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-md w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                  {viewingProactiveOriginal.appName} ·{' '}
                  {PROACTIVE_GROUP_LABELS[viewingProactiveOriginal.group]}
                </p>
                <h3 className="text-base font-extrabold break-words">
                  {viewingProactiveOriginal.sender}
                </h3>
                <p className="text-[11px] font-mono app-text-muted">
                  {new Date(viewingProactiveOriginal.timestampMs).toLocaleString('vi-VN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingProactiveOriginal(null)}
                aria-label="Đóng thông báo gốc"
                className="btn-glass-secondary w-9 h-9 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="app-card-muted p-3.5 space-y-1.5 text-xs leading-relaxed">
              <p className="font-bold app-text-muted">Nội dung gốc nhận được:</p>
              <p className="text-sm font-semibold break-words whitespace-pre-wrap">
                {viewingProactiveOriginal.rawMessage}
              </p>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => handleSaveCustomerReminderFromSuggestion(viewingProactiveOriginal)}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Lưu khách &amp; Nhắc nhở
              </button>
              <button
                type="button"
                onClick={() => handleCreateOrderFromProactiveSuggestion(viewingProactiveOriginal)}
                className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Tạo đơn hàng ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-Save Order Read-Back Liquid Glass Card */}
      {postSaveReview && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5">
          <div className="app-card max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Icon3D name="orders" size={36} />
                <div>
                  <h3 className="text-base font-extrabold">
                    Đã lưu đơn #{postSaveReview.order.orderCode} ✓
                  </h3>
                  <p className="text-xs app-text-muted">{postSaveReview.statusLine}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopPostSaveListener();
                  setPostSaveReview(null);
                  setActiveTab('customers');
                }}
                className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>

            <div className="app-card-muted p-3.5 space-y-1 text-xs leading-relaxed">
              {postSaveReview.segments.map((seg, idx) => (
                <p key={idx} className="font-semibold">
                  • {seg}
                </p>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  stopPostSaveListener();
                  speak('Dạ vậy em lưu rồi nhé anh');
                  setPostSaveReview(null);
                  setActiveTab('customers');
                }}
                className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-bold cursor-pointer"
              >
                Đúng rồi
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPostSaveListener();
                  const ord = postSaveReview.order;
                  setPostSaveReview(null);
                  setOrderPrefill({
                    editingOrderId: ord.id,
                    editingOrderCode: ord.orderCode,
                    customerName: ord.customerName,
                    phone: ord.phone,
                    address: ord.address,
                    productName: ord.productName,
                    productImage: ord.productImage,
                    totalPrice: ord.totalPrice,
                    depositAmount: ord.depositAmount,
                    depositMethod: ord.depositMethod,
                    remainingMethod: ord.remainingMethod,
                    shippingFee: ord.shippingFee,
                    shippingPayer: ord.shippingPayer,
                    shippingPaymentMethod: ord.shippingPaymentMethod,
                    paymentShipping: ord.paymentShipping,
                    deliveryDate: ord.deliveryDate,
                    bankId: ord.bankId,
                    bankName: ord.bankName,
                    bankAccountNumber: ord.bankAccountNumber,
                    bankAccountOwner: ord.bankAccountOwner,
                    warranty: ord.warranty,
                    notes: ord.notes,
                    autoFillNotice: `Đang sửa đơn #${ord.orderCode} (lưu sẽ cập nhật trực tiếp).`,
                  });
                  setActiveTab('orders');
                }}
                className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-bold cursor-pointer"
              >
                Sửa lại
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPostSaveListener();
                  const ord = postSaveReview.order;
                  setPostSaveReview(null);
                  setPreviewOpts({ openBluetooth: true, autoSaveJpg: false });
                  setPreviewOrder(ord);
                }}
                className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Icon3D name="print" size={28} />
                <span>In đơn</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopPostSaveListener();
                  const ord = postSaveReview.order;
                  setPostSaveReview(null);
                  setPreviewOpts({ openBluetooth: false, autoSaveJpg: true });
                  setPreviewOrder(ord);
                }}
                className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Icon3D name="camera" size={28} />
                <span>Lưu JPG</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Spoken Error / Warning Liquid Glass Bubble (API Key, WiFi, Mic, Notif, Habit) */}
      {globalAlert && (
        <div className="fixed top-20 right-3 left-3 sm:left-auto sm:w-[400px] z-50">
          <div
            className={`app-card p-4 space-y-3 shadow-2xl border-2 backdrop-blur-xl ${
              globalAlert.severity === 'error'
                ? 'bg-rose-500/20 border-rose-400/80 text-rose-950 dark:text-rose-100'
                : globalAlert.severity === 'warning'
                  ? 'bg-amber-400/25 border-amber-300/90 text-amber-950 dark:text-amber-100'
                  : globalAlert.severity === 'success'
                    ? 'bg-emerald-500/20 border-emerald-400/80 text-emerald-950 dark:text-emerald-100'
                    : 'bg-violet-500/20 border-violet-300/80 text-slate-900 dark:text-white'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-sm font-extrabold">{globalAlert.title}</p>
                <p className="text-xs font-semibold leading-relaxed">{globalAlert.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setGlobalAlert(null)}
                className="btn-glass-secondary px-2 py-1 text-[11px] font-bold cursor-pointer shrink-0"
              >
                Đóng
              </button>
            </div>

            {globalAlert.actions && globalAlert.actions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {globalAlert.actions.map((act) => (
                  <button
                    key={act.actionId}
                    type="button"
                    onClick={async () => {
                      if (act.actionId === 'open_key_settings') {
                        setOpenKeyGuideTrigger((v) => v + 1);
                        setActiveTab('settings');
                        setGlobalAlert(null);
                      } else if (act.actionId === 'use_offline') {
                        setGlobalAlert(null);
                        speakAction('Em đã chuyển sang chế độ Offline cho anh rồi nhé.');
                      } else if (act.actionId === 'grant_mic') {
                        const micRes = await getBridge()?.requestMicrophonePermission?.().catch(() => null);
                        const ok = isNativeAndroid()
                          ? Boolean(micRes?.granted)
                          : await requestAecMicrophone();
                        setGlobalAlert(null);
                        if (ok) speakAction('Đã cấp quyền Micro thành công.');
                      } else if (act.actionId === 'grant_notif') {
                        const bridge = getBridge();
                        if (bridge) {
                          await bridge.requestPostNotificationsPermission?.().catch(() => {});
                          await bridge.requestNotificationAccess().catch(() => {});
                        } else {
                          try {
                            if (typeof Notification !== 'undefined') {
                              await Notification.requestPermission();
                            }
                          } catch {
                            // Ignore
                          }
                        }
                        setActiveTab('notifications');
                        setGlobalAlert(null);
                      } else if (act.actionId === 'go_customers') {
                        setActiveTab('customers');
                        setGlobalAlert(null);
                      } else {
                        setGlobalAlert(null);
                      }
                    }}
                    className={`${
                      act.primary ? 'btn-glass-3d' : 'btn-glass-secondary'
                    } min-h-[34px] px-3 text-xs font-extrabold cursor-pointer`}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* A4 Print Invoice Modal */}
      {previewOrder && (
        <InvoiceModal
          order={previewOrder}
          settings={settings}
          initialOpenBluetooth={previewOpts.openBluetooth}
          autoSaveJpg={previewOpts.autoSaveJpg}
          onClose={() => {
            setPreviewOrder(null);
            setPreviewOpts({});
          }}
          onSpeakAction={speakAction}
          onSpeakUrgent={speakUrgent}
        />
      )}

      {/* Part 1, 2 & 3: Google Sign-In Onboarding & Full Backup Restore Modal */}
      {loginRestoreModal && (
        <GoogleLoginRestoreModal
          initialStep={loginRestoreModal.step}
          onClose={() => setLoginRestoreModal(null)}
          onDeferLogin={() => {
            sessionStorage.setItem('vl_login_deferred_session', '1');
            setLoginRestoreModal(null);
            speakAction('Anh đang dùng chế độ Offline, lần sau mở app em hỏi lại nhé.');
          }}
          onSignedIn={(profile) => {
            setGoogleProfile(profile);
            setGoogleAccessReady(Boolean(getGoogleAccessToken()));
            setSettings((prev) => ({
              ...prev,
              ownerName: profile.displayName || prev.ownerName,
              googleEmail: profile.email || prev.googleEmail,
            }));
            if (settings.calendarWarrantySync) {
              void flushPendingCalendarReminders();
            }
          }}
          onApplySnapshot={handleApplyFullRestoreSnapshot}
          onNavigateTab={handleSelectTab}
          onSpeakUrgent={speakUrgent}
        />
      )}

      {/* Autoplay-Blocked Global Liquid Glass Bubble */}
      {voiceRuntime.speechBlocked && (
        <div className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md">
          <div className="app-card p-3.5 sm:p-4 bg-amber-400/30 border-2 border-amber-300/95 shadow-2xl backdrop-blur-xl flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Icon3D name="speaker" size={36} />
              <p className="text-xs sm:text-sm font-extrabold text-amber-950 dark:text-amber-50">
                Anh bấm vào màn hình 1 cái để em nói được nhé
              </p>
            </div>
            <button
              type="button"
              data-voice-unlock-btn="true"
              onClick={() => {
                setSettings((prev) => ({
                  ...prev,
                  assistantEnabled: true,
                  assistantReadAloud: true,
                }));
                unlockAudioForSpeech({
                  speakPending: Boolean(voiceRuntime.pendingBlockedText),
                  speakTestPhrase: !voiceRuntime.pendingBlockedText,
                  volume: settings.assistantVolume,
                  persona: settings.voicePersona,
                });
              }}
              className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold cursor-pointer shrink-0"
            >
              Bấm để bật tiếng
            </button>
          </div>
        </div>
      )}

      {/* 3-Step Lock Screen Assistant Permissions Wizard */}
      {showLockPermissionsModal && (
        <LockScreenPermissionsModal
          settings={settings}
          onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onClose={() => setShowLockPermissionsModal(false)}
          onSpeakText={(t) => speak(t)}
        />
      )}

      {/* Biometric / PIN Lock-Screen Order Privacy Gate */}
      {showPinUnlockPrompt && (
        <div className="fixed inset-0 z-[80] bg-slate-950/75 backdrop-blur-xl flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pinInput.trim() === '0000' || pinInput.trim() === '1234' || pinInput.trim().length >= 4) {
                setShowPinUnlockPrompt(false);
                setIsScreenLocked(false);
                unlockResolverRef.current?.(true);
                unlockResolverRef.current = null;
              }
            }}
            className="app-card max-w-sm w-full p-5 space-y-4 text-center shadow-2xl"
          >
            <div className="flex items-center justify-center">
              <Icon3D name="shield" size={48} />
            </div>
            <h3 className="text-base font-extrabold">Mở khóa để xem Đơn hàng &amp; Tiền</h3>
            <p className="text-xs app-text-muted">
              Để bảo mật khi khóa máy, anh bấm xác nhận vân tay hoặc nhập PIN (mặc định 0000).
            </p>
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Nhập PIN (0000)..."
              className="w-full min-h-[44px] px-3.5 text-center font-mono text-base app-input"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowPinUnlockPrompt(false);
                  setIsScreenLocked(false);
                  unlockResolverRef.current?.(true);
                  unlockResolverRef.current = null;
                }}
                className="btn-glass-3d flex-1 min-h-[42px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Vân tay xác nhận
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPinUnlockPrompt(false);
                  unlockResolverRef.current?.(false);
                  unlockResolverRef.current = null;
                }}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3D Liquid Glass Draggable OK Trợ lý Floating Bubble & Rain Alert */}
      <FloatingAssistantBubble
        appReady={appReady}
        microphoneGranted={Boolean(settings.permissions?.microphone)}
        assistantEnabled={settings.assistantEnabled}
        backgroundEnabled={bgAssistantActive}
        micPaused={micPaused}
        lockScreenEnabled={settings.lockScreenAssistantEnabled !== false}
        isScreenLocked={isScreenLocked}
        micSensitivityBoostPercent={settings.micSensitivityBoostPercent ?? 0}
        noiseFilterMinDb={settings.noiseFilterMinDb ?? 40}
        shakeAndPowerFallbackEnabled={settings.shakeAndPowerFallbackEnabled !== false}
        tingSoundEnabled={settings.tingSoundEnabled !== false}
        antiSelfAudioEnabled={settings.antiSelfAudioEnabled !== false}
        assistantVolume={settings.assistantVolume}
        activeTab={activeTab}
        rainAlertMessage={rainAlertMessage}
        onDismissRainAlert={() => {
          if (currentStormSigRef.current) {
            dismissedStormSigRef.current = currentStormSigRef.current;
          }
          setRainAlertMessage(null);
        }}
        onCommandDetected={(cmd) => {
          setPendingAssistantCommand(cmd);
          handleSelectTab('assistant');
        }}
        onOpenAssistantTab={() => handleSelectTab('assistant')}
        onWakeWordTriggeredToAssistant={(rem) => {
          handleSelectTab('assistant');
          if (rem && rem.trim().length > 2) {
            setPendingAssistantCommand(rem.trim());
          } else {
            setAssistantWakeListenSignal((v) => v + 1);
          }
        }}
        onRequestUnlockFromLockScreen={requestUnlockFromLockScreen}
        onDismissLockScreen={() => {
          setLockTestMode(false);
          getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
          if (!isNativeAndroid()) {
            setIsScreenLocked(false);
          } else {
            void getBridge()
              ?.isDeviceLocked?.()
              .then((res) => {
                if (res && !res.locked) setIsScreenLocked(false);
              })
              .catch(() => {});
          }
        }}
        onSensitivityChanged={(nextPercent, reason) => {
          setSettings((prev) => ({ ...prev, micSensitivityBoostPercent: nextPercent }));
          if (reason === 'false_trigger') {
            speakUrgent('Em nghe nhầm nhiều quá, em giảm độ nhạy xuống rồi anh');
          }
        }}
        onSpeakLockMessage={(msg) => speakUrgent(msg)}
        onMicDenied={() => reportAppError('mic_permission')}
        triggerWakeTestSignal={wakeTestSignal}
        triggerWakeRemainder={wakeTestRemainder}
        triggerWakeSource={wakeTestSource}
        lockTestMode={lockTestMode}
        onDismissLockTest={() => setLockTestMode(false)}
      />

      {exitToastVisible && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-24 lg:bottom-8 left-1/2 -translate-x-1/2 z-[120] px-5 py-2.5 rounded-2xl bg-slate-900/95 text-white text-xs sm:text-sm font-extrabold shadow-2xl border border-white/25 backdrop-blur-md whitespace-nowrap"
        >
          Bấm lần nữa để thoát
        </div>
      )}
      <FloatingToastBubble />
      <LiquidMediaPlayer
        activeTab={activeTab}
        onNavigateToTab={handleSelectTab}
      />
    </div>
  );
}
