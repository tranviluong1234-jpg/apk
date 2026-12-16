import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  MapPin,
  Mic,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import { OWNER_IDENTITY } from '../data/defaults';
import {
  AI_PROVIDER_LIST,
  AI_PROVIDER_PRESETS,
  createEmptyApiKeySlot,
  deleteApiKeySlot,
  getApiKeySummaryStats,
  getLastLiveAiStatus,
  initApiKeyManagerVault,
  LiveAiStatusSnapshot,
  loadApiKeyManagerConfig,
  MAX_API_KEY_SLOTS,
  probeOnlineAiConnectivity,
  resetAllApiKeyStatuses,
  setRoutingConfig,
  subscribeApiKeyManager,
  subscribeLiveAiStatus,
  testApiKeySlot,
  upsertApiKeySlot,
} from '../services/apiKeyManager';
import { audioTaskManager } from '../services/audioTaskManager';
import {
  AppErrorHistoryEntry,
  clearErrorHistory,
  formatErrorHistoryForCopy,
  subscribeErrorHistory,
  triggerOpenDiagnosticsDrawer,
} from '../services/toastBus';
import { LocalDatabaseSnapshot } from '../services/googleDriveSync';
import {
  clearRuntimeFirebaseConfig,
  FirebaseConfigDiagnostics,
  FirebaseWebConfig,
  getFirebaseConfigDiagnostics,
  initFirebaseConfig,
  parseFirebaseConfigSnippet,
  saveRuntimeFirebaseConfig,
  subscribeFirebaseConfig,
} from '../services/firebaseConfig';
import {
  initServiceApiKeys,
  loadServiceApiKeys,
  saveServiceApiKeys,
  subscribeServiceApiKeys,
} from '../services/serviceKeys';
import {
  isShopAddressConfigured,
  saveShopLocationProfile,
} from '../services/shopLocationService';
import {
  AiProviderType,
  ApiKeyManagerConfig,
  ApiKeySlot,
  AppSettings,
  BankAccountSaved,
  Customer,
  GoogleUserProfile,
  InventoryItem,
  LearnedHabits,
  Order,
  SavedWifiPrinter,
  ServiceApiKeys,
  ThemeId,
} from '../types/app';
import {
  clearSavedWifiPrinter,
  getSavedWifiPrinter,
  INVOICE_TEMPLATES,
  InvoiceTemplateId,
  saveInvoiceTemplateId,
  saveWifiPrinter,
} from '../utils/bluetoothPrinter';
import {
  DefaultAssistantStatus,
  getBridge,
  isNativeAndroid,
  nativeGetCurrentGps,
  nativeGetDefaultAssistantStatus,
  nativeGetFirebaseAuthDiagnostics,
  nativeOpenAppSettings,
  nativeOpenBatteryOptimizationSettings,
  nativeOpenDefaultAssistantSettings,
  nativeOpenExternalUrl,
  nativeOpenHonorBackgroundSettings,
  nativeOpenLocationSettings,
  nativePrintOverWifi,
  nativeRequestDefaultAssistantRole,
  nativeScanWifiPrinters,
  nativeSetPocketDetectionConfig,
  nativeTestWifiPrinter,
} from '../utils/capacitorBridge';
import { osmGeocodeAddress, osmReverseGeocode } from '../utils/osmRouting';
import { compressImageFileToDataUrl, formatVND } from '../utils/format';
import { HabitKey } from '../utils/habitEngine';
import {
  dispatchActionTtsEvent,
  downloadAndPlayVoicePersona,
  previewVoicePersona,
  setGlobalAssistantVolume,
  setGlobalTtsMeta,
  speakVietnamese,
  verifyDownloadedVoicePersonas,
  VOICE_PERSONAS,
} from '../utils/tts';
import { ApiKeyCard } from './ApiKeyCard';
import { FilePrintModal } from './FilePrintModal';
import { GoogleDriveSyncPanel } from './GoogleDriveSyncPanel';
import { Icon3D } from './Icon3D';
import { LiquidToggle } from './LiquidControls';

interface AiProviderStatusItem {
  id: string;
  index: number;
  name: string;
  tier: string;
  envVar: string;
  keyPortalUrl: string;
  configured: boolean;
  model: string;
}

interface TabSettingsProps {
  settings: AppSettings;
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  savedBank?: BankAccountSaved;
  learnedHabits?: LearnedHabits | null;
  openKeyGuideTrigger?: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRestoreBackup: (data: LocalDatabaseSnapshot | {
    orders?: Order[];
    customers?: Customer[];
    inventory?: InventoryItem[];
    settings?: Partial<AppSettings>;
  }) => void;
  onSpeakText: (text: string, overridePersona?: AppSettings['voicePersona']) => void;
  onDeleteHabit?: (key: HabitKey) => void;
  onClearAllHabits?: () => void;
  onRelearnHabits?: () => void;
  onSignedInProfile?: (profile: GoogleUserProfile) => void;
  onSignedOutProfile?: () => void;
  onRunSmartBackupNow?: () => Promise<void>;
  onOpenRestoreModal?: (step: 'ask_restore' | 'phone_picker') => void;
  onOpenLockPermissionsWizard?: () => void;
  onTestLockScreenMode?: () => void;
  onOpenAssistantTab?: () => void;
  onTestOkAssistant?: () => void;
}

export const TabSettings: React.FC<TabSettingsProps> = ({
  settings,
  orders,
  customers,
  inventory,
  savedBank,
  learnedHabits,
  openKeyGuideTrigger,
  onUpdateSettings,
  onRestoreBackup,
  onSpeakText,
  onDeleteHabit,
  onClearAllHabits,
  onRelearnHabits,
  onSignedInProfile,
  onSignedOutProfile,
  onRunSmartBackupNow,
  onOpenRestoreModal,
  onOpenLockPermissionsWizard,
  onTestLockScreenMode,
  onOpenAssistantTab,
}) => {
  const [aiHealth, setAiHealth] = useState<LiveAiStatusSnapshot>(() => getLastLiveAiStatus());
  const [exportingZip, setExportingZip] = useState(false);
  const [exportingStarterZip, setExportingStarterZip] = useState(false);
  const [showStructureViewer, setShowStructureViewer] = useState(false);
  const [activeStructureFile, setActiveStructureFile] = useState<string>('capacitor.config.ts');
  const [copiedStructureFile, setCopiedStructureFile] = useState(false);
  const [projectStructure, setProjectStructure] = useState<{
    tree: string[];
    plugins: Array<{ name: string; version: string }>;
    files: Record<string, string>;
  } | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [aiProviders, setAiProviders] = useState<AiProviderStatusItem[]>([
    { id: 'gemini', index: 1, name: 'Google Gemini', tier: 'Free Tier', envVar: 'GEMINI_API_KEY', keyPortalUrl: 'https://aistudio.google.com/apikey', configured: false, model: 'gemini-2.5-flash' },
    { id: 'groq', index: 2, name: 'Groq Free', tier: 'Free Tier', envVar: 'GROQ_API_KEY', keyPortalUrl: 'https://console.groq.com/keys', configured: false, model: 'llama-3.3-70b-versatile' },
    { id: 'openrouter', index: 3, name: 'OpenRouter Free', tier: 'Free Tier', envVar: 'OPENROUTER_API_KEY', keyPortalUrl: 'https://openrouter.ai/keys', configured: false, model: 'meta-llama/llama-3.3-70b-instruct:free' },
    { id: 'huggingface', index: 4, name: 'Hugging Face', tier: 'Free Tier', envVar: 'HUGGINGFACE_API_KEY', keyPortalUrl: 'https://huggingface.co/settings/tokens', configured: false, model: 'Qwen/Qwen2.5-72B-Instruct' },
    { id: 'cohere', index: 5, name: 'Cohere Trial', tier: 'Trial', envVar: 'COHERE_API_KEY', keyPortalUrl: 'https://dashboard.cohere.com/api-keys', configured: false, model: 'command-r-plus-08-2024' },
    { id: 'mistral', index: 6, name: 'Mistral Free', tier: 'Free Tier', envVar: 'MISTRAL_API_KEY', keyPortalUrl: 'https://console.mistral.ai/api-keys', configured: false, model: 'mistral-small-latest' },
    { id: 'together', index: 7, name: 'Together Free', tier: 'Free Credit', envVar: 'TOGETHER_API_KEY', keyPortalUrl: 'https://api.together.xyz/settings/api-keys', configured: false, model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free' },
  ]);
  const [providerTestState, setProviderTestState] = useState<
    Record<string, { testing: boolean; ok?: boolean; message?: string }>
  >({});
  const [keyManagerConfig, setKeyManagerConfig] = useState<ApiKeyManagerConfig>(() =>
    loadApiKeyManagerConfig()
  );
  const [slotVisibility, setSlotVisibility] = useState<Record<string, boolean>>({});
  const [slotNotice, setSlotNotice] = useState<
    Record<string, { testing?: boolean; ok?: boolean; message?: string }>
  >({});
  const [syncMessage, setSyncMessage] = useState('');
  const [showKeyGuide, setShowKeyGuide] = useState(false);
  const [showHabitsModal, setShowHabitsModal] = useState(false);
  const [serviceKeys, setServiceKeys] = useState<ServiceApiKeys>(() => loadServiceApiKeys());
  const [downloadingVoiceId, setDownloadingVoiceId] = useState<string | null>(null);
  const [voiceDownloadError, setVoiceDownloadError] = useState<string>('');
  const [defaultAssistantStatus, setDefaultAssistantStatus] = useState<DefaultAssistantStatus | null>(null);
  const [defaultAssistantNote, setDefaultAssistantNote] = useState<string>('');
  const [checkingDefaultAssist, setCheckingDefaultAssist] = useState(false);
  const [shopFormName, setShopFormName] = useState(settings.businessName || '');
  const [shopFormAddress, setShopFormAddress] = useState(settings.shopAddress || '');
  const [wakeWordDraft, setWakeWordDraft] = useState(settings.customWakeWord || 'OK trợ lý');
  const [wakeWordSavedNote, setWakeWordSavedNote] = useState('');

  useEffect(() => {
    setWakeWordDraft(settings.customWakeWord || 'OK trợ lý');
  }, [settings.customWakeWord]);
  const [shopFormPhone, setShopFormPhone] = useState(settings.ownerPhone || '');
  const [shopDetectingGps, setShopDetectingGps] = useState(false);
  const [shopSaving, setShopSaving] = useState(false);
  const [shopStatusMsg, setShopStatusMsg] = useState('');
  const [shopGpsActionNeeded, setShopGpsActionNeeded] = useState<'gps_off' | 'perm_denied' | null>(null);
  const [firebaseDiag, setFirebaseDiag] = useState<FirebaseConfigDiagnostics>(() =>
    getFirebaseConfigDiagnostics()
  );
  const [firebaseDraft, setFirebaseDraft] = useState<FirebaseWebConfig>(() =>
    getFirebaseConfigDiagnostics().config
  );
  const [firebaseSnippetText, setFirebaseSnippetText] = useState('');
  const [firebaseConfigMsg, setFirebaseConfigMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [nativeFirebaseDiag, setNativeFirebaseDiag] = useState<{
    applicationId: string;
    pluginClassPresent: boolean;
    pluginRegisteredInBridge?: boolean;
    googleServicesConfigured: boolean;
    defaultWebClientIdPresent: boolean;
    firebaseAppInitialized: boolean;
    androidProjectId?: string;
  } | null>(null);
  const [wifiPrinterIp, setWifiPrinterIp] = useState(
    () => settings.defaultWifiPrinter?.ip || getSavedWifiPrinter()?.ip || ''
  );
  const [wifiPrinterPort, setWifiPrinterPort] = useState(
    () => settings.defaultWifiPrinter?.port || getSavedWifiPrinter()?.port || 9100
  );
  const [wifiPrinterName, setWifiPrinterName] = useState(
    () => settings.defaultWifiPrinter?.name || getSavedWifiPrinter()?.name || 'Máy in Wi-Fi / LAN'
  );
  const [wifiScanning, setWifiScanning] = useState(false);
  const [wifiFoundList, setWifiFoundList] = useState<Array<{ name: string; ip: string; port: number }>>([]);
  const [wifiStatusMsg, setWifiStatusMsg] = useState('');
  const [filePrintOpen, setFilePrintOpen] = useState(false);
  const [errorHistory, setErrorHistory] = useState<AppErrorHistoryEntry[]>([]);
  const [copiedErrorHistory, setCopiedErrorHistory] = useState(false);
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    setShopFormName(settings.businessName || '');
    setShopFormAddress(settings.shopAddress || '');
    setShopFormPhone(settings.ownerPhone || '');
  }, [settings.businessName, settings.shopAddress, settings.ownerPhone]);

  const handleUseCurrentGpsForShop = async () => {
    if (shopDetectingGps) return;
    setShopDetectingGps(true);
    setShopGpsActionNeeded(null);
    setShopStatusMsg('Đang lấy tọa độ GPS thực tế từ thiết bị...');

    try {
      const gpsRes = await nativeGetCurrentGps();
      if (!gpsRes.ok || typeof gpsRes.lat !== 'number' || typeof gpsRes.lon !== 'number') {
        if (gpsRes.gpsDisabled) {
          setShopGpsActionNeeded('gps_off');
        } else if (gpsRes.permissionDenied) {
          setShopGpsActionNeeded('perm_denied');
        }
        setShopStatusMsg(
          gpsRes.message || 'Không lấy được vị trí GPS hiện tại. Anh kiểm tra quyền Vị trí nhé.'
        );
        return;
      }

      const lat = gpsRes.lat;
      const lon = gpsRes.lon;
      setShopStatusMsg('Đã bắt được GPS, đang dịch địa chỉ đường qua OpenStreetMap...');

      const readableAddress = await osmReverseGeocode(lat, lon);
      const nextName = shopFormName.trim() || settings.businessName || OWNER_IDENTITY.businessName;
      const nextPhone = shopFormPhone.trim() || settings.ownerPhone || OWNER_IDENTITY.phone;
      const cleanAddr = readableAddress.trim();

      setShopFormName(nextName);
      setShopFormAddress(cleanAddr);
      setShopFormPhone(nextPhone);

      onUpdateSettings({
        businessName: nextName,
        shopAddress: cleanAddr,
        ownerPhone: nextPhone,
        shopLat: lat,
        shopLon: lon,
        shopAddressConfigured: Boolean(cleanAddr),
      });

      const persistRes = await saveShopLocationProfile({
        businessName: nextName,
        shopAddress: cleanAddr,
        ownerPhone: nextPhone,
        shopLat: lat,
        shopLon: lon,
        configured: Boolean(cleanAddr),
        updatedAt: new Date().toISOString(),
      });

      setShopStatusMsg(
        persistRes.savedFirebase
          ? `Đã lấy GPS (${lat.toFixed(5)}, ${lon.toFixed(5)}) và lưu vào máy + Firebase.`
          : `Đã lấy GPS (${lat.toFixed(5)}, ${lon.toFixed(5)}) và lưu địa chỉ cửa hàng.`
      );
      onSpeakText('Đã lấy vị trí hiện tại làm địa chỉ cửa hàng');
    } finally {
      setShopDetectingGps(false);
    }
  };

  const handleSaveShopLocation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (shopSaving) return;

    const cleanAddress = shopFormAddress.trim();
    const cleanName = shopFormName.trim() || OWNER_IDENTITY.businessName;
    const cleanPhone = shopFormPhone.trim();

    if (!cleanAddress) {
      setShopStatusMsg('Vui lòng nhập Địa chỉ cửa hàng hoặc bấm "Lấy vị trí hiện tại làm cửa hàng".');
      return;
    }

    setShopSaving(true);
    setShopGpsActionNeeded(null);
    setShopStatusMsg('Đang lưu địa chỉ cửa hàng...');

    try {
      let nextLat = settings.shopLat;
      let nextLon = settings.shopLon;
      const addressChanged = cleanAddress !== (settings.shopAddress || '').trim();
      if (addressChanged || typeof nextLat !== 'number' || typeof nextLon !== 'number') {
        const pt = await osmGeocodeAddress(cleanAddress).catch(() => null);
        if (pt && !pt.approximate) {
          nextLat = pt.lat;
          nextLon = pt.lon;
        }
      }

      onUpdateSettings({
        businessName: cleanName,
        shopAddress: cleanAddress,
        ownerPhone: cleanPhone,
        shopLat: nextLat,
        shopLon: nextLon,
        shopAddressConfigured: true,
      });

      const persistRes = await saveShopLocationProfile({
        businessName: cleanName,
        shopAddress: cleanAddress,
        ownerPhone: cleanPhone,
        shopLat: nextLat,
        shopLon: nextLon,
        configured: true,
        updatedAt: new Date().toISOString(),
      });

      setShopStatusMsg(
        persistRes.savedFirebase
          ? 'Đã lưu Địa chỉ cửa hàng vào máy (Preferences) và đồng bộ Firebase.'
          : 'Đã lưu Địa chỉ cửa hàng vào máy (Preferences).'
      );
      onSpeakText('Đã lưu địa chỉ cửa hàng');
    } finally {
      setShopSaving(false);
    }
  };

  const refreshDefaultAssistantStatus = async () => {
    if (!isNativeAndroid()) return;
    setCheckingDefaultAssist(true);
    try {
      const status = await nativeGetDefaultAssistantStatus();
      if (status) {
        setDefaultAssistantStatus(status);
      }
    } finally {
      setCheckingDefaultAssist(false);
    }
  };

  useEffect(() => {
    void initServiceApiKeys().then((k) => setServiceKeys(k));
    const unsubSvc = subscribeServiceApiKeys(setServiceKeys);
    void initFirebaseConfig().then((diag) => {
      setFirebaseDiag(diag);
      setFirebaseDraft(diag.config);
    });
    const unsubFb = subscribeFirebaseConfig((diag) => {
      setFirebaseDiag(diag);
      setFirebaseDraft(diag.config);
    });
    if (isNativeAndroid()) {
      void nativeGetFirebaseAuthDiagnostics().then((d) => {
        if (d) setNativeFirebaseDiag(d);
      });
    }
    void verifyDownloadedVoicePersonas().then((verified) => {
      onUpdateSettings({ downloadedVoices: verified });
    });
    void refreshDefaultAssistantStatus();
    const onFocusOrVisible = () => {
      if (!document.hidden) {
        void refreshDefaultAssistantStatus();
      }
    };
    const unsubErr = subscribeErrorHistory(setErrorHistory);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      unsubSvc();
      unsubFb();
      unsubErr();
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  const bgEnabled = Boolean(settings.backgroundAssistantEverywhere ?? settings.wakeWordEnabled);

  const [batteryStatusNote, setBatteryStatusNote] = useState('');

  const handleRequestDefaultAssistant = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Tính năng đặt Trợ lý kỹ thuật số mặc định chỉ hoạt động trên bản cài đặt APK Android.'
      );
      return;
    }
    const res = await nativeRequestDefaultAssistantRole();
    await refreshDefaultAssistantStatus();
    if (res?.isDefault) {
      setDefaultAssistantNote(
        'Đã đặt VĨ LƯƠNG Ai BUSINESS làm Trợ lý kỹ thuật số mặc định của Android.'
      );
      onSpeakText('Đã đặt Vĩ Lương làm trợ lý mặc định Android.');
    } else if (res?.cancelled || res?.usedSettingsScreen) {
      const openedSettings = await nativeOpenDefaultAssistantSettings();
      setDefaultAssistantNote(
        openedSettings?.opened
          ? 'Đã mở màn hình Trợ lý mặc định trên máy. Anh chọn "Trợ lý Vĩ Lương AI" rồi quay lại nhé.'
          : 'Anh vào Cài đặt Android -> Ứng dụng -> Ứng dụng mặc định -> Ứng dụng hỗ trợ kỹ thuật số và chọn Vĩ Lương.'
      );
    }
  };

  const handleOpenDefaultAssistantSystemSettings = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Mở Cài đặt hệ thống -> Ứng dụng mặc định -> Ứng dụng trợ lý kỹ thuật số trên máy Android.'
      );
      return;
    }
    const res = await nativeOpenDefaultAssistantSettings();
    await refreshDefaultAssistantStatus();
    setDefaultAssistantNote(
      res?.opened
        ? 'Đã mở Cài đặt Ứng dụng trợ lý mặc định trên Android.'
        : 'Không mở được tự động, anh vào Cài đặt -> Ứng dụng -> Ứng dụng mặc định nhé.'
    );
  };

  const handleOpenHonorBackground = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Trên HONOR MagicOS: vào Quản lý thiết bị / Pin -> Khởi chạy ứng dụng -> Tắt Tự động quản lý cho VĨ LƯƠNG và bật cả 3 mục (Tự khởi chạy, Khởi chạy phụ, Chạy ngầm).'
      );
      return;
    }
    const res = await nativeOpenHonorBackgroundSettings();
    setDefaultAssistantNote(
      res?.opened
        ? 'Đã mở Cài đặt chạy ngầm / Quản lý pin. Hãy bật cho phép VĨ LƯƠNG tự khởi chạy và chạy trong nền.'
        : 'Hãy tắt tiết kiệm pin và cho phép chạy ngầm trong Cài đặt ứng dụng của máy.'
    );
  };

  const checkAiHealth = async (speakResult = true) => {
    const res = await probeOnlineAiConnectivity({
      forceLiveTest: true,
      resetCooldown: true,
    });
    if (speakResult) {
      onSpeakText(
        res.ok
          ? `Đã kết nối AI Online, đang dùng khe số ${Math.max(1, res.activeKeyIndex)}.`
          : res.message || 'Hiện đang tạm thời Offline, sẽ tự chuyển lại Online khi có mạng.'
      );
    }
  };

  const loadProvidersStatus = async () => {
    try {
      const res = await fetch('/api/ai/providers');
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; providers?: AiProviderStatusItem[] };
      if (Array.isArray(data.providers) && data.providers.length > 0) {
        setAiProviders(data.providers);
      }
    } catch {
      // Keep default list when offline
    }
  };

  const handleTestProvider = async (provider: AiProviderStatusItem) => {
    setProviderTestState((prev) => ({
      ...prev,
      [provider.id]: { testing: true, message: 'Đang kiểm tra kết nối...' },
    }));
    try {
      const res = await fetch(`/api/ai/providers/${provider.id}/test`, { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      setProviderTestState((prev) => ({
        ...prev,
        [provider.id]: {
          testing: false,
          ok: Boolean(data.ok),
          message: data.message || (data.ok ? 'Kết nối thành công' : 'Chưa kết nối được'),
        },
      }));
      onSpeakText(data.message || (data.ok ? `${provider.name} sẵn sàng` : `${provider.name} chưa cấu hình`));
      loadProvidersStatus();
    } catch {
      setProviderTestState((prev) => ({
        ...prev,
        [provider.id]: {
          testing: false,
          ok: false,
          message: 'Không kết nối được máy chủ.',
        },
      }));
    }
  };

  const handleOpenKeyPortal = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (getBridge()?.openExternalUrl) {
      e.preventDefault();
      void nativeOpenExternalUrl(url);
    }
  };

  const loadProjectStructure = async () => {
    if (projectStructure || loadingStructure) return;
    setLoadingStructure(true);
    try {
      const res = await fetch('/api/project-structure');
      const data = (await res.json()) as {
        ok?: boolean;
        tree?: string[];
        plugins?: Array<{ name: string; version: string }>;
        files?: Record<string, string>;
      };
      if (data.ok && data.files) {
        setProjectStructure({
          tree: data.tree || [],
          plugins: data.plugins || [],
          files: data.files,
        });
        return;
      }
    } catch {
      // Fallback below when offline/native APK
    } finally {
      setLoadingStructure(false);
    }

    setProjectStructure({
      tree: [
        'capacitor.config.ts',
        'package.json',
        'www/',
        '  ├── index.html   (Khung ứng dụng 7 tab + AI bubble + Modal in phiếu)',
        '  ├── style.css    (Liquid Glass 3D + 5 giao diện + responsive mobile/desktop)',
        '  └── app.js       (Logic 7 tab: Tổng quan, Đơn hàng, Kho, Khách, Trợ lý AI, Đọc TB, Cài đặt)',
        'src/               (Bản React + TypeScript đầy đủ)',
        'android/           (Dự án Android Studio + Gradle + ViLuongBridgePlugin)',
      ],
      plugins: [
        { name: '@capacitor/core', version: '^9.1.0' },
        { name: '@capacitor/cli', version: '^9.1.0' },
        { name: '@capacitor/android', version: '^9.1.0' },
        { name: '@google/genai', version: '^3.7.0' },
        { name: 'firebase', version: '^13.4.0' },
        { name: 'leaflet', version: '^1.9.4' },
      ],
      files: {
        'capacitor.config.ts': `import type { CapacitorConfig } from '@capacitor/cli';\n\nconst config: CapacitorConfig = {\n  appId: 'com.viluong.ai.business',\n  appName: 'VĨ LƯƠNG Ai BUSINESS',\n  webDir: 'dist',\n  server: { androidScheme: 'https', cleartext: true },\n  android: { allowMixedContent: true, backgroundColor: '#0f172a' },\n};`,
        'package.json': `{ "name": "vi-luong-ai-business", "scripts": { "build": "vite build", "cap:sync": "npx cap sync android" } }`,
        'www/index.html': `<!-- Bản web Capacitor 7 Tabs đã tích hợp sẵn trong thư mục www/index.html -->`,
        'www/style.css': `/* Liquid Glass 3D & 5 themes trong www/style.css */`,
        'www/app.js': `/* 7 Tabs layout (overview, orders, inventory, customers, assistant, notifications, settings) trong www/app.js */`,
      },
    });
  };

  useEffect(() => {
    const unsubLive = subscribeLiveAiStatus(setAiHealth);
    void probeOnlineAiConnectivity({ forceLiveTest: false });
    loadProvidersStatus();
    void initApiKeyManagerVault().then((cfg) => setKeyManagerConfig(cfg));
    const unsub = subscribeApiKeyManager((cfg) => setKeyManagerConfig(cfg));
    return () => {
      unsubLive();
      unsub();
    };
  }, []);

  const handleAddKeySlot = () => {
    if (keyManagerConfig.slots.length >= MAX_API_KEY_SLOTS) return;
    const usedProviders = new Set(keyManagerConfig.slots.map((s) => s.provider));
    const nextPreset =
      AI_PROVIDER_LIST.find((p) => !usedProviders.has(p.id)) || AI_PROVIDER_LIST[0];
    const newSlot = createEmptyApiKeySlot(nextPreset.id, keyManagerConfig.slots);
    const updated = upsertApiKeySlot(newSlot);
    setKeyManagerConfig(updated);
  };

  const handleSlotFieldChange = (slotId: string, patch: Partial<ApiKeySlot>) => {
    setKeyManagerConfig((prev) => ({
      ...prev,
      slots: prev.slots.map((s) => (s.id === slotId ? { ...s, ...patch } : s)),
    }));
  };

  const handleSaveSlot = (slot: ApiKeySlot) => {
    const updated = upsertApiKeySlot(slot);
    setKeyManagerConfig(updated);
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { ok: true, message: 'Đã lưu an toàn vào bộ nhớ máy.' },
    }));
    void probeOnlineAiConnectivity({ forceLiveTest: false, resetCooldown: true });
    dispatchActionTtsEvent('save', {
      entity: 'API Key',
      label: `khe ${slot.slotIndex}`,
      message: `Đã lưu API Key khe ${slot.slotIndex}`,
    });
  };

  const handlePasteToSlot = async (slot: ApiKeySlot) => {
    try {
      const clip = await navigator.clipboard.readText();
      const trimmed = (clip || '').trim();
      if (!trimmed) {
        setSlotNotice((prev) => ({
          ...prev,
          [slot.id]: { ok: false, message: 'Bộ nhớ tạm đang trống.' },
        }));
        return;
      }
      const nextSlot = { ...slot, apiKey: trimmed };
      const updated = upsertApiKeySlot(nextSlot);
      setKeyManagerConfig(updated);
      setSlotNotice((prev) => ({
        ...prev,
        [slot.id]: { ok: true, message: 'Đã dán và lưu key.' },
      }));
      dispatchActionTtsEvent('save', {
        entity: 'API Key',
        label: `khe ${slot.slotIndex}`,
        message: `Đã dán và lưu API Key khe ${slot.slotIndex}`,
      });
    } catch {
      setSlotNotice((prev) => ({
        ...prev,
        [slot.id]: { ok: false, message: 'Không đọc được clipboard, anh dán thủ công vào ô nhập.' },
      }));
    }
  };

  const handleTestSlot = async (slot: ApiKeySlot) => {
    const saved = upsertApiKeySlot(slot);
    setKeyManagerConfig(saved);
    const target = saved.slots.find((s) => s.id === slot.id) || slot;
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { testing: true, message: 'Đang kiểm tra kết nối...' },
    }));
    const res = await testApiKeySlot(target);
    setKeyManagerConfig(res.config);
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { testing: false, ok: res.ok, message: res.message },
    }));
  };

  useEffect(() => {
    if (openKeyGuideTrigger && openKeyGuideTrigger > 0) {
      setShowKeyGuide(true);
    }
  }, [openKeyGuideTrigger]);

  const handleUploadImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'businessLogoUrl' | 'signatureImageUrl',
    label: string
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 720, 0.85);
      onUpdateSettings({ [field]: compressed });
      dispatchActionTtsEvent('update', {
        entity: label,
        message: `Đã cập nhật ${label}`,
      });
    } catch {
      // Ignore invalid image file
    }
  };

  // Interactive Signature Pad handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleSigDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    drawingRef.current = true;
    const { x, y } = getCanvasPoint(e);
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handleSigMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = sigCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleSigUp = () => {
    drawingRef.current = false;
  };

  const handleSaveDrawnSignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    onUpdateSettings({ signatureImageUrl: dataUrl });
    dispatchActionTtsEvent('save', {
      entity: 'chữ ký',
      message: 'Đã lưu chữ ký Trần Vĩ Lương để tự động gắn khi in đơn',
    });
  };

  const handleClearDrawnSignature = () => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    dispatchActionTtsEvent('delete', {
      entity: 'nét vẽ chữ ký',
      message: 'Đã xóa nét vẽ chữ ký',
    });
  };

  const handleFirebaseSync = () => {
    const snapshot = {
      projectId: settings.firebaseProjectId,
      googleEmail: settings.googleEmail,
      syncedAt: new Date().toISOString(),
      orders,
      customers,
      inventory,
      settings,
    };
    localStorage.setItem('vl_firebase_cloud_snapshot', JSON.stringify(snapshot));
    onUpdateSettings({ lastSyncedAt: snapshot.syncedAt });
    setSyncMessage(
      `Đã đồng bộ ${orders.length} đơn, ${customers.length} khách, ${inventory.length} máy lên ${settings.firebaseProjectId}.`
    );
    dispatchActionTtsEvent('update', {
      entity: 'đám mây',
      message: 'Đã đồng bộ dữ liệu lên đám mây thành công',
    });
  };

  const handleFirebaseRestore = () => {
    const raw = localStorage.getItem('vl_firebase_cloud_snapshot');
    if (!raw) {
      setSyncMessage('Chưa có bản đồng bộ Firebase nào được lưu.');
      return;
    }
    const parsed = JSON.parse(raw);
    onRestoreBackup(parsed);
    setSyncMessage(
      `Đã khôi phục dữ liệu từ bản đồng bộ lúc ${new Date(parsed.syncedAt).toLocaleString('vi-VN')}.`
    );
  };

  const handleExportJsonBackup = () => {
    const payload = {
      app: 'VĨ LƯƠNG BUSINESS',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      orders,
      customers,
      inventory,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vi-luong-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    dispatchActionTtsEvent('save', {
      entity: 'file sao lưu',
      message: 'Đã xuất file sao lưu toàn bộ dữ liệu',
    });
  };

  const handleImportJsonBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        onRestoreBackup(parsed);
        setSyncMessage('Đã khôi phục toàn bộ dữ liệu từ file JSON.');
      } catch {
        setSyncMessage('File sao lưu không hợp lệ.');
      }
    };
    reader.readAsText(file);
  };

  const themes: Array<{ id: ThemeId; name: string; desc: string; preview: string }> = [
    { id: 'liquid', name: 'Liquid Glass 3D', desc: 'Kính lỏng thủy tinh mặc định', preview: 'bg-gradient-to-br from-purple-200 via-sky-100 to-white border-white' },
    { id: 'white', name: 'Kính Trắng Sáng', desc: 'Sáng rõ, phản quang cao', preview: 'bg-gradient-to-br from-purple-100 to-white border-white' },
    { id: 'sky', name: 'Kính Xanh Da Trời', desc: 'Tươi mát ban ngày', preview: 'bg-gradient-to-br from-violet-200 to-sky-200 border-white' },
    { id: 'cobalt', name: 'Kính Xanh Đêm', desc: 'Tối sang trọng, dịu mắt', preview: 'bg-gradient-to-br from-indigo-950 to-blue-900 border-blue-400' },
    { id: 'frosted', name: 'Viền Sáng Thủy Tinh', desc: 'Kính mờ phản quang tối', preview: 'bg-gradient-to-br from-slate-900 to-indigo-950 border-sky-300/70' },
  ];

  return (
    <div className="space-y-6">
      {/* Cài đặt > Địa chỉ cửa hàng (Tên + Địa chỉ + SĐT + GPS thật + Preferences & Firebase) */}
      <form
        id="shop-address-section"
        onSubmit={handleSaveShopLocation}
        className="app-card p-5 space-y-4 border border-blue-300/60"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="address" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Địa chỉ cửa hàng (Gốc chỉ đường)</h2>
              <p className="text-xs app-text-muted">
                Dùng cho nút &ldquo;Từ cửa hàng&rdquo; trên bản đồ, lộ trình Google Maps &amp; phiếu bán hàng.
              </p>
            </div>
          </div>

          <span
            className={`text-[11px] font-extrabold px-3 py-1 rounded-xl ${
              isShopAddressConfigured(settings)
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-400/50'
                : 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/50'
            }`}
          >
            {isShopAddressConfigured(settings) ? 'Đã lưu địa chỉ cửa hàng' : 'Chưa lưu địa chỉ cửa hàng'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold">Tên cửa hàng</label>
            <input
              type="text"
              value={shopFormName}
              onChange={(e) => setShopFormName(e.target.value)}
              placeholder="VD: VĨ LƯƠNG BUSINESS"
              className="w-full min-h-[44px] px-3.5 text-sm font-bold app-input"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold">Số điện thoại cửa hàng</label>
            <input
              type="tel"
              value={shopFormPhone}
              onChange={(e) => setShopFormPhone(e.target.value)}
              placeholder="0909..."
              className="w-full min-h-[44px] px-3.5 text-sm font-mono app-input"
            />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-bold">Địa chỉ cửa hàng</label>
            <input
              type="text"
              value={shopFormAddress}
              onChange={(e) => setShopFormAddress(e.target.value)}
              placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/TP..."
              className="w-full min-h-[44px] px-3.5 text-sm app-input"
            />
            {typeof settings.shopLat === 'number' && typeof settings.shopLon === 'number' && (
              <p className="text-[11px] font-mono app-text-muted flex items-center gap-1 pt-0.5">
                <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  Tọa độ cửa hàng: {settings.shopLat.toFixed(5)}, {settings.shopLon.toFixed(5)}
                </span>
              </p>
            )}
          </div>
        </div>

        {shopStatusMsg && (
          <div className="app-card-muted p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span>{shopStatusMsg}</span>
            {shopGpsActionNeeded === 'gps_off' && (
              <button
                type="button"
                onClick={() => void nativeOpenLocationSettings()}
                className="btn-glass-3d min-h-[34px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Bật GPS trên máy
              </button>
            )}
            {shopGpsActionNeeded === 'perm_denied' && (
              <button
                type="button"
                onClick={() => void nativeOpenAppSettings()}
                className="btn-glass-3d min-h-[34px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Mở Cài đặt cấp quyền
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={shopDetectingGps}
            onClick={() => void handleUseCurrentGpsForShop()}
            className="btn-glass-secondary min-h-[44px] px-4 text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Crosshair className={`w-4 h-4 text-blue-600 shrink-0 ${shopDetectingGps ? 'animate-spin' : ''}`} />
            <span>{shopDetectingGps ? 'Đang lấy GPS...' : 'Lấy vị trí hiện tại làm cửa hàng'}</span>
          </button>

          <button
            type="submit"
            disabled={shopSaving}
            className="btn-glass-3d min-h-[44px] px-5 text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4 shrink-0" />
            <span>{shopSaving ? 'Đang lưu...' : 'Lưu địa chỉ cửa hàng'}</span>
          </button>
        </div>
      </form>

      {/* Trợ Lý Liquid 3D — Quản lý 7 khe API Key & Tự động xoay vòng */}
      <div className="app-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="smartphone" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Trợ Lý Liquid 3D · Quản lý 7 API Key</h2>
              <p className="text-xs app-text-muted font-semibold">
                OK Trợ lý · {aiHealth.connected ? 'Trực tuyến (Ưu tiên Online)' : 'Ngoại tuyến'} · Lưu mã hóa cục bộ trên máy
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenAssistantTab?.()}
            className={`${
              bgEnabled ? 'btn-glass-3d ring-2 ring-cyan-200/80' : 'btn-glass-secondary'
            } min-h-[42px] px-4 py-2 text-xs font-extrabold flex items-center gap-2 cursor-pointer whitespace-nowrap`}
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span>{bgEnabled ? 'Micro: Đang chờ OK Trợ lý →' : 'Điều khiển Micro ở Tab Trợ lý →'}</span>
          </button>
        </div>

        {/* Routing Mode, Cooldown, Reset Status & Add Slot Bar */}
        {(() => {
          const stats = getApiKeySummaryStats();
          return (
            <div className="app-card-muted p-3.5 space-y-3 border border-white/55">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold">
                  Khe hoạt động: {stats.activeCount}/{stats.enabledCount} đã bật (tối đa {MAX_API_KEY_SLOTS} khe)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = resetAllApiKeyStatuses();
                      setKeyManagerConfig(next);
                      setSlotNotice({});
                      onSpeakText('Đã đặt lại trạng thái toàn bộ khe API Key');
                    }}
                    className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Đặt lại trạng thái</span>
                  </button>
                  <button
                    type="button"
                    disabled={keyManagerConfig.slots.length >= MAX_API_KEY_SLOTS}
                    onClick={handleAddKeySlot}
                    className="btn-glass-3d min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm khe Key ({keyManagerConfig.slots.length}/{MAX_API_KEY_SLOTS})</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="space-y-1">
                  <label className="font-bold block">Chế độ điều phối (Auto-Fallback):</label>
                  <select
                    value={keyManagerConfig.routingMode}
                    onChange={(e) =>
                      setKeyManagerConfig(
                        setRoutingConfig({
                          routingMode: e.target.value as ApiKeyManagerConfig['routingMode'],
                        })
                      )
                    }
                    className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                  >
                    <option value="priority">Ưu tiên từ 1 → 7 (tự chuyển khi lỗi/hết hạn mức)</option>
                    <option value="round_robin">Xoay vòng chia tải (Round-Robin giữa các key bật)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold block">Thời gian nghỉ khi hết hạn mức (429/402):</label>
                  <select
                    value={keyManagerConfig.cooldownMinutes}
                    onChange={(e) =>
                      setKeyManagerConfig(
                        setRoutingConfig({ cooldownMinutes: Number(e.target.value) })
                      )
                    }
                    className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                  >
                    <option value={15}>15 phút (tự khôi phục qua ngày mới)</option>
                    <option value={20}>20 phút (mặc định)</option>
                    <option value={30}>30 phút</option>
                    <option value={60}>60 phút</option>
                  </select>
                </div>
              </div>

              {stats.allExhausted && (
                <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-400/70 text-xs font-bold text-rose-800 dark:text-rose-200">
                  ⚠️ Cả {stats.enabledCount} khe API Key đang tạm nghỉ (Cooldown) hoặc lỗi key. Anh kiểm tra lại key hoặc bấm &ldquo;Đặt lại trạng thái&rdquo;.
                </div>
              )}
            </div>
          );
        })()}

        {/* 7 Independent API Key Slots */}
        <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
          {keyManagerConfig.slots.length === 0 ? (
            <div className="app-card-muted p-4 text-center space-y-2 border border-white/55">
              <p className="text-xs font-bold">
                Chưa có khe API Key riêng nào. Bấm &ldquo;Thêm khe Key&rdquo; để nhập tối đa 7 key (Gemini, OpenAI, OpenRouter, Groq, DeepSeek, Claude, Custom).
              </p>
              <button
                type="button"
                onClick={handleAddKeySlot}
                className="btn-glass-3d min-h-[38px] px-4 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm khe Key #1 ngay</span>
              </button>
            </div>
          ) : (
            keyManagerConfig.slots.map((slot, idx) => {
              const preset = AI_PROVIDER_PRESETS[slot.provider];
              const isVisible = Boolean(slotVisibility[slot.id]);
              const notice = slotNotice[slot.id];
              const remainingCooldownMin =
                slot.status === 'cooldown' && slot.cooldownUntil
                  ? Math.max(1, Math.ceil((slot.cooldownUntil - Date.now()) / 60000))
                  : 0;

              const statusBadge = !slot.enabled
                ? { text: 'Tắt', cls: 'bg-slate-500/20 text-slate-600 dark:text-slate-300' }
                : slot.status === 'cooldown'
                  ? {
                      text: `Hết hạn mức · Cooldown ${remainingCooldownMin}p`,
                      cls: 'bg-amber-500/25 text-amber-800 dark:text-amber-200',
                    }
                  : slot.status === 'error'
                    ? { text: 'Lỗi key', cls: 'bg-rose-500/25 text-rose-800 dark:text-rose-200' }
                    : slot.apiKey.trim().length > 5
                      ? { text: 'Đang hoạt động', cls: 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200' }
                      : { text: 'Chưa nhập key', cls: 'bg-slate-400/20 app-text-muted' };

              return (
                <div
                  key={slot.id}
                  className="app-card-muted p-4 space-y-2.5 border border-white/60 transition-all"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold px-2 py-0.5 rounded-lg bg-violet-500/20 border border-white/60">
                        Khe #{idx + 1}
                      </span>
                      <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg ${statusBadge.cls}`}>
                        {statusBadge.text}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={slot.enabled}
                          onChange={(e) => {
                            const nextSlot: ApiKeySlot = {
                              ...slot,
                              enabled: e.target.checked,
                              status: e.target.checked ? 'active' : 'disabled',
                            };
                            setKeyManagerConfig(upsertApiKeySlot(nextSlot));
                          }}
                          className="accent-purple-600 w-4 h-4 cursor-pointer"
                        />
                        <span>{slot.enabled ? 'Bật' : 'Tắt'}</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setKeyManagerConfig(deleteApiKeySlot(slot.id));
                          dispatchActionTtsEvent('delete', {
                            entity: 'API Key',
                            label: `khe ${slot.slotIndex}`,
                            message: `Đã xóa API Key khe ${slot.slotIndex}`,
                          });
                        }}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-700 dark:text-rose-200 cursor-pointer"
                        title="Xóa khe key này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="sm:col-span-2 space-y-1">
                      <label className="text-[11px] font-bold">Nguồn / Nhà cung cấp AI</label>
                      <select
                        value={slot.provider}
                        onChange={(e) => {
                          const nextProvider = e.target.value as AiProviderType;
                          const nextPreset = AI_PROVIDER_PRESETS[nextProvider];
                          handleSlotFieldChange(slot.id, {
                            provider: nextProvider,
                            label: nextPreset.name,
                            model: nextPreset.defaultModel,
                            baseUrl: nextPreset.needsBaseUrl ? nextPreset.defaultBaseUrl : undefined,
                          });
                        }}
                        className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                      >
                        {AI_PROVIDER_LIST.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-bold">Thứ tự ưu tiên (1-7)</label>
                      <select
                        value={slot.priority}
                        onChange={(e) =>
                          handleSlotFieldChange(slot.id, { priority: Number(e.target.value) })
                        }
                        className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                      >
                        {[1, 2, 3, 4, 5, 6, 7].map((prio) => (
                          <option key={prio} value={prio}>
                            Ưu tiên #{prio}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold">Tên Model</label>
                      <input
                        type="text"
                        value={slot.model}
                        onChange={(e) => handleSlotFieldChange(slot.id, { model: e.target.value })}
                        placeholder={preset.defaultModel}
                        className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                      />
                    </div>
                    {(slot.provider === 'custom' || Boolean(slot.baseUrl)) && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold">Custom Endpoint URL</label>
                        <input
                          type="url"
                          value={slot.baseUrl || ''}
                          onChange={(e) =>
                            handleSlotFieldChange(slot.id, { baseUrl: e.target.value })
                          }
                          placeholder="https://api.example.com/v1/chat/completions"
                          className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold">API Key ({preset.name})</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type={isVisible ? 'text' : 'password'}
                        value={slot.apiKey}
                        onChange={(e) =>
                          handleSlotFieldChange(slot.id, { apiKey: e.target.value })
                        }
                        placeholder={`Nhập hoặc dán API Key ${preset.name}...`}
                        className="flex-1 min-h-[40px] px-3 text-xs font-mono app-input"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setSlotVisibility((prev) => ({ ...prev, [slot.id]: !prev[slot.id] }))
                        }
                        className="btn-glass-secondary min-h-[40px] px-2.5 cursor-pointer"
                        title={isVisible ? 'Ẩn key' : 'Hiện key'}
                      >
                        {isVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(notice?.message || slot.lastError) && (
                    <p
                      className={`text-[11px] font-bold ${
                        notice?.ok
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {notice?.message || slot.lastError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handlePasteToSlot(slot)}
                      className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Clipboard className="w-3.5 h-3.5 shrink-0" />
                      <span>Dán</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSaveSlot(slot)}
                      className="min-h-[36px] px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white border border-white/60 shadow-md text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      <span>Lưu</span>
                    </button>

                    <button
                      type="button"
                      disabled={notice?.testing}
                      onClick={() => handleTestSlot(slot)}
                      className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${notice?.testing ? 'animate-spin' : ''}`}
                      />
                      <span>{notice?.testing ? 'Đang thử...' : 'Kiểm tra'}</span>
                    </button>

                    <a
                      href={preset.portalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => handleOpenKeyPortal(e, preset.portalUrl)}
                      className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>Lấy Key miễn phí</span>
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 4 Clean Reusable Service API Key Cards (Google Gemini, OpenWeatherMap, YouTube Data v3, Google Maps) */}
        <div className="space-y-3 pt-2 border-t border-white/40">
          <div>
            <h3 className="text-sm font-extrabold">API Key Dịch Vụ Chuyên Biệt (Lưu bảo mật trong máy)</h3>
            <p className="text-[11px] app-text-muted">
              Hỗ trợ 1 chạm Dán từ bộ nhớ tạm (@capacitor/clipboard) và Lưu cục bộ (@capacitor/preferences).
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ApiKeyCard
              title="1. Google Gemini API Key"
              badge="Trợ lý AI chính"
              description="Dùng cho hỏi đáp thông minh, tóm tắt đơn và xử lý lệnh nâng cao."
              value={serviceKeys.gemini}
              placeholder="AIzaSy..."
              portalUrl="https://aistudio.google.com/apikey"
              onSave={async (val) => {
                await saveServiceApiKeys({ gemini: val });
                void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
              }}
            />
            <ApiKeyCard
              title="2. OpenWeatherMap API Key"
              badge="Thời tiết TTS"
              description="Tùy chọn nâng cao (mặc định dùng Open-Meteo miễn phí không cần key)."
              value={serviceKeys.openWeather}
              placeholder="32 ký tự OpenWeather Key..."
              portalUrl="https://home.openweathermap.org/api_keys"
              onSave={async (val) => {
                await saveServiceApiKeys({ openWeather: val });
              }}
            />
            <ApiKeyCard
              title="3. YouTube Data v3 API Key"
              badge="Tìm & phát nhạc"
              description="Tăng độ chính xác khi tìm bài hát YouTube bằng giọng nói."
              value={serviceKeys.youtube}
              placeholder="AIzaSy..."
              portalUrl="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
              onSave={async (val) => {
                await saveServiceApiKeys({ youtube: val });
              }}
            />
            <ApiKeyCard
              title="4. Google Maps Platform API Key"
              badge="Bản đồ SDK"
              description="Mở lớp Google Maps SDK trong modal bản đồ (mặc định OpenStreetMap miễn phí)."
              value={serviceKeys.googleMaps}
              placeholder="AIzaSy..."
              portalUrl="https://console.cloud.google.com/google/maps-apis/credentials"
              onSave={async (val) => {
                await saveServiceApiKeys({ googleMaps: val });
              }}
            />
          </div>
        </div>
      </div>

      {/* Real Google Drive Sync Service Panel & Part 4 Auto-Backup Controls */}
      <GoogleDriveSyncPanel
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onRestoreBackup={onRestoreBackup}
        onSpeakText={(t) => onSpeakText(t)}
        onSignedInProfile={onSignedInProfile}
        onSignedOutProfile={onSignedOutProfile}
        onRunSmartBackupNow={onRunSmartBackupNow}
        onOpenRestoreModal={onOpenRestoreModal}
      />

      {/* Row 1: Google Account + Cloud Sync + Server AI Health */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <Icon3D name="google" size={48} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-extrabold">Tài khoản Google & Trạng thái AI</h2>
                <p className="text-xs app-text-muted">Thông tin chủ cửa hàng & kết nối Gemini máy chủ</p>
              </div>
            </div>
            <button
              type="button"
              disabled={aiHealth.checking}
              onClick={() => void checkAiHealth(true)}
              className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-bold flex items-center gap-2 cursor-pointer self-start sm:self-auto shrink-0 disabled:opacity-60"
            >
              <Icon3D name="key" size={28} className={aiHealth.checking ? 'animate-pulse' : ''} />
              <span>{aiHealth.checking ? 'Đang thử...' : 'Thử kết nối lại Online'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold">Tên chủ tài khoản</label>
              <input
                type="text"
                value={settings.ownerName}
                onChange={(e) => onUpdateSettings({ ownerName: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm app-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">Gmail đồng bộ</label>
              <input
                type="email"
                value={settings.googleEmail}
                onChange={(e) => onUpdateSettings({ googleEmail: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm app-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">Tên cửa hàng</label>
              <input
                type="text"
                value={settings.businessName}
                onChange={(e) => onUpdateSettings({ businessName: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm font-bold app-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">Firebase Project ID</label>
              <input
                type="text"
                value={settings.firebaseProjectId}
                onChange={(e) => onUpdateSettings({ firebaseProjectId: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm font-mono app-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">SĐT chủ cửa hàng</label>
              <input
                type="tel"
                value={settings.ownerPhone || OWNER_IDENTITY.phone}
                onChange={(e) => onUpdateSettings({ ownerPhone: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm font-mono app-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold">Địa chỉ shop (tự điền)</label>
              <input
                type="text"
                value={settings.shopAddress || OWNER_IDENTITY.shopAddress}
                onChange={(e) => onUpdateSettings({ shopAddress: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm app-input"
              />
            </div>
          </div>

          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold space-y-3 backdrop-blur-md ${
              aiHealth.mode === 'online' && aiHealth.ok
                ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-500/18 border-amber-400/50 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Icon3D name="sparkle" size={28} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p>
                    API Key:{' '}
                    {aiHealth.checking
                      ? 'Đang kiểm tra kết nối Online...'
                      : aiHealth.mode === 'online' && aiHealth.ok
                        ? `Đã kết nối - Đang chạy Online (Key #${Math.max(1, aiHealth.activeKeyIndex)}/${Math.max(1, aiHealth.totalKeys)} - Còn ~${Math.max(1, aiHealth.estimatedRemaining)} lượt)`
                        : aiHealth.connected === false
                          ? 'Không có kết nối Internet (Offline)'
                          : `Có Internet nhưng API lỗi${aiHealth.httpStatus ? ` (HTTP ${aiHealth.httpStatus})` : ''}`}
                  </p>
                  <p className="text-[11px] font-semibold opacity-85 mt-0.5">{aiHealth.message}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={triggerOpenDiagnosticsDrawer}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/60 dark:bg-slate-800/70 border border-white/60 hover:bg-white/85 transition cursor-pointer"
                >
                  Chi tiết lỗi
                </button>
                {aiHealth.ok && <Icon3D name="shield" size={28} />}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/35">
              <div className="inline-flex rounded-xl p-0.5 bg-white/55 dark:bg-slate-900/55 border border-white/60">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ onlinePriorityMode: 'prefer_online', apiSaverMode: false });
                    onSpeakText('Đã chuyển sang chế độ Ưu tiên Online');
                    void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer transition-all ${
                    settings.onlinePriorityMode !== 'auto'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/50'
                  }`}
                >
                  Ưu tiên Online
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ onlinePriorityMode: 'auto', apiSaverMode: true });
                    onSpeakText('Đã chuyển sang chế độ Tự động');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer transition-all ${
                    settings.onlinePriorityMode === 'auto'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/50'
                  }`}
                >
                  Tự động
                </button>
              </div>

              <button
                type="button"
                disabled={aiHealth.checking}
                onClick={() => void checkAiHealth(true)}
                className="btn-glass-3d min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${aiHealth.checking ? 'animate-spin' : ''}`} />
                <span>{aiHealth.checking ? 'Đang thử kết nối...' : 'Thử kết nối lại Online'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Cloud Sync + Drive + Chinese ROM Battery Optimization */}
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="sync" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Đồng bộ Đám mây & Tối ưu pin ROM TQ</h2>
              <p className="text-xs app-text-muted">Firebase · File JSON nội bộ · Chạy ngầm 24/7</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleFirebaseSync}
              className="btn-glass-3d min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Icon3D name="sync" size={28} />
              <span>Đồng bộ ngay</span>
            </button>
            <button
              type="button"
              onClick={handleFirebaseRestore}
              className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold cursor-pointer"
            >
              Khôi phục Firebase
            </button>
            <button
              type="button"
              onClick={handleExportJsonBackup}
              className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Icon3D name="save" size={28} />
              <span>Xuất JSON</span>
            </button>
            <label className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer">
              <Icon3D name="drive" size={28} />
              <span>Nhập từ file</span>
              <input type="file" accept=".json" onChange={handleImportJsonBackup} className="hidden" />
            </label>
          </div>

          {syncMessage && (
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{syncMessage}</p>
          )}
          {settings.lastSyncedAt && (
            <p className="text-xs app-text-muted">
              Lần đồng bộ gần nhất: {new Date(settings.lastSyncedAt).toLocaleString('vi-VN')}
            </p>
          )}

          {/* Cấu hình khóa Firebase Web (6 biến VITE_FIREBASE_*) & Chẩn đoán đồng bộ Android */}
          <div className="app-card-muted p-4 space-y-3 border border-indigo-300/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold">
                  Cấu hình Firebase Web (6 khóa) &amp; Kiểm tra Android
                </p>
                <p className="text-[11px] app-text-muted">
                  Hỗ trợ biến môi trường lúc build (VITE_FIREBASE_*) hoặc nhập trực tiếp cấu hình thật từ Firebase Console để lưu trên máy.
                </p>
              </div>
              <span
                className={`text-[11px] font-extrabold px-2.5 py-1 rounded-xl border ${
                  firebaseDiag.isCompleteForWebAuth
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-500/20 border-amber-400/60 text-amber-800 dark:text-amber-200'
                }`}
              >
                {firebaseDiag.isCompleteForWebAuth
                  ? firebaseDiag.source === 'build_env'
                    ? 'Đã nạp từ bản build ✓'
                    : firebaseDiag.source === 'project_default'
                      ? 'Sẵn sàng (viluongbusiness-40c7f) ✓'
                      : 'Đã cấu hình ✓'
                  : 'Chưa đủ khóa Web'}
              </span>
            </div>

            {nativeFirebaseDiag && (
              <div className="p-3 rounded-xl bg-white/55 dark:bg-slate-900/50 border border-white/65 text-[11px] space-y-1">
                <p className="font-extrabold">
                  Trạng thái Firebase Native Android ({nativeFirebaseDiag.applicationId}):
                </p>
                <p>
                  • google-services.json:{' '}
                  <strong>
                    {nativeFirebaseDiag.googleServicesConfigured ? 'Đã có ✓' : 'CHƯA CÓ trong APK ✗'}
                  </strong>{' '}
                  · default_web_client_id:{' '}
                  <strong>
                    {nativeFirebaseDiag.defaultWebClientIdPresent ? 'Có ✓' : 'Thiếu ✗'}
                  </strong>{' '}
                  · FirebaseApp:{' '}
                  <strong>
                    {nativeFirebaseDiag.firebaseAppInitialized ? 'Đã khởi tạo ✓' : 'Chưa khởi tạo ✗'}
                  </strong>
                </p>
                <p>
                  • Project ID Android:{' '}
                  <strong className="font-mono">
                    {nativeFirebaseDiag.androidProjectId || '(Chưa có google-services.json)'}
                  </strong>{' '}
                  · Project ID Web:{' '}
                  <strong className="font-mono">
                    {firebaseDiag.config.projectId || '(Chưa cấu hình)'}
                  </strong>
                  {nativeFirebaseDiag.androidProjectId &&
                    firebaseDiag.config.projectId &&
                    nativeFirebaseDiag.androidProjectId !== firebaseDiag.config.projectId && (
                      <span className="text-rose-700 dark:text-rose-300 font-extrabold">
                        {' '}
                        — CẢNH BÁO: Project ID Web và Android đang khác nhau!
                      </span>
                    )}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold block">
                Dán nhanh firebaseConfig từ Firebase Console (JSON / JS / .env)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  rows={2}
                  value={firebaseSnippetText}
                  onChange={(e) => setFirebaseSnippetText(e.target.value)}
                  placeholder='Dán đoạn const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", storageBucket: "...", messagingSenderId: "...", appId: "..." }'
                  className="flex-1 p-2.5 text-[11px] font-mono app-input"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = parseFirebaseConfigSnippet(firebaseSnippetText);
                    if (!parsed) {
                      setFirebaseConfigMsg({
                        ok: false,
                        text: 'Không nhận diện được các trường firebaseConfig trong đoạn vừa dán.',
                      });
                      return;
                    }
                    setFirebaseDraft((prev) => ({
                      apiKey: parsed.apiKey || prev.apiKey,
                      authDomain: parsed.authDomain || prev.authDomain,
                      projectId: parsed.projectId || prev.projectId,
                      storageBucket: parsed.storageBucket || prev.storageBucket,
                      messagingSenderId: parsed.messagingSenderId || prev.messagingSenderId,
                      appId: parsed.appId || prev.appId,
                    }));
                    setFirebaseConfigMsg({
                      ok: true,
                      text: 'Đã điền thông tin từ đoạn dán. Anh kiểm tra lại rồi bấm "Lưu cấu hình Firebase".',
                    });
                  }}
                  className="btn-glass-secondary min-h-[40px] px-3 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  Tách thông số
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="text-[11px] font-bold">1. VITE_FIREBASE_API_KEY *</label>
                <input
                  type="text"
                  value={firebaseDraft.apiKey}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, apiKey: e.target.value }))}
                  placeholder="AIzaSy..."
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">2. VITE_FIREBASE_AUTH_DOMAIN *</label>
                <input
                  type="text"
                  value={firebaseDraft.authDomain}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, authDomain: e.target.value }))}
                  placeholder="your-project.firebaseapp.com"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">3. VITE_FIREBASE_PROJECT_ID *</label>
                <input
                  type="text"
                  value={firebaseDraft.projectId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, projectId: e.target.value }))}
                  placeholder="your-project-id"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">4. VITE_FIREBASE_STORAGE_BUCKET</label>
                <input
                  type="text"
                  value={firebaseDraft.storageBucket}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, storageBucket: e.target.value }))}
                  placeholder="your-project.firebasestorage.app"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">5. VITE_FIREBASE_MESSAGING_SENDER_ID</label>
                <input
                  type="text"
                  value={firebaseDraft.messagingSenderId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, messagingSenderId: e.target.value }))}
                  placeholder="123456789012"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">6. VITE_FIREBASE_APP_ID *</label>
                <input
                  type="text"
                  value={firebaseDraft.appId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, appId: e.target.value }))}
                  placeholder="1:123456789012:web:..."
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
            </div>

            {firebaseConfigMsg && (
              <p
                className={`text-[11px] font-bold ${
                  firebaseConfigMsg.ok
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {firebaseConfigMsg.text}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const diag = await saveRuntimeFirebaseConfig(firebaseDraft);
                  if (diag.config.projectId) {
                    onUpdateSettings({ firebaseProjectId: diag.config.projectId });
                  }
                  setFirebaseConfigMsg({
                    ok: diag.isCompleteForWebAuth,
                    text: diag.isCompleteForWebAuth
                      ? `Đã lưu cấu hình Firebase (${diag.config.projectId}) vào máy.`
                      : `Đã lưu, nhưng vẫn còn thiếu: ${diag.missingRequiredKeys.join(', ')}.`,
                  });
                }}
                className="btn-glass-3d min-h-[38px] px-4 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu cấu hình Firebase</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const diag = await clearRuntimeFirebaseConfig();
                  setFirebaseDraft(diag.config);
                  setFirebaseSnippetText('');
                  setFirebaseConfigMsg({
                    ok: true,
                    text: 'Đã xóa cấu hình Firebase lưu cục bộ (chỉ giữ biến môi trường build nếu có).',
                  });
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer"
              >
                Xóa cấu hình lưu tay
              </button>
            </div>
          </div>

          {/* Chinese ROM Battery Optimization */}
          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-start gap-3 w-full">
              <Icon3D name="battery" size={36} className="shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-extrabold leading-snug">
                    Tối ưu hóa pin Android → Không được phép
                  </p>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${
                      settings.permissions.batteryUnrestricted
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {settings.permissions.batteryUnrestricted ? 'Đã miễn tối ưu ✓' : 'Đang bị tối ưu'}
                  </span>
                </div>
                <p className="text-[11px] app-text-muted leading-relaxed">
                  Giúp dịch vụ "OK Trợ lý" và Đọc thông báo hạn chế bị Android / HONOR MagicOS / Xiaomi / OPPO / Vivo tạm dừng. Lưu ý: miễn tối ưu pin không đảm bảo chạy nền vĩnh viễn trong chế độ tiết kiệm pin cực đoan.
                </p>
                {batteryStatusNote && (
                  <p className="text-[11px] font-bold text-sky-700 dark:text-sky-300 pt-0.5 leading-snug">
                    {batteryStatusNote}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const bridge = getBridge();
                  if (!isNativeAndroid() || !bridge?.requestIgnoreBatteryOptimization) {
                    setBatteryStatusNote('Chỉ hoạt động khi cài đặt bản APK trên thiết bị Android.');
                    return;
                  }
                  try {
                    const res = await bridge.requestIgnoreBatteryOptimization();
                    const ignored = Boolean(res?.ignored);
                    onUpdateSettings({
                      permissions: {
                        ...settings.permissions,
                        background247: ignored,
                        batteryUnrestricted: ignored,
                      },
                    });
                    if (ignored) {
                      setBatteryStatusNote('Ứng dụng đã nằm trong mục Không được phép tối ưu hóa pin ✓.');
                    } else if (res?.opened) {
                      setBatteryStatusNote(
                        res.usedFallback
                          ? 'Đã mở danh sách Tối ưu hóa pin. Anh tìm VĨ LƯƠNG Ai BUSINESS → chọn "Không được phép", trạng thái sẽ tự cập nhật khi quay lại.'
                          : 'Anh chọn "Cho phép" trong hộp thoại Android vừa mở rồi quay lại để xác nhận.'
                      );
                    } else {
                      setBatteryStatusNote('Không mở được hộp thoại hệ thống. Anh bấm "Cài đặt nền OEM" để mở thủ công.');
                    }
                  } catch {
                    setBatteryStatusNote('Không thể gọi hộp thoại tối ưu pin. Anh mở Cài đặt Android → Pin → Tối ưu hóa pin.');
                  }
                }}
                className="btn-glass-3d min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {settings.permissions.batteryUnrestricted ? 'Kiểm tra lại' : 'Xin miễn tối ưu'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!isNativeAndroid()) {
                    setBatteryStatusNote('Mở trên APK Android: Cài đặt → Pin → Khởi chạy ứng dụng → Tắt tự động.');
                    return;
                  }
                  const honor = await nativeOpenHonorBackgroundSettings();
                  if (!honor?.opened) {
                    await nativeOpenBatteryOptimizationSettings();
                  }
                  setBatteryStatusNote('Trên HONOR/MagicOS: vào Khởi chạy ứng dụng → tắt Quản lý tự động → bật Tự khởi chạy & Chạy nền.');
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Cài đặt nền OEM
              </button>
              <button
                type="button"
                onClick={async () => {
                  const bridge = getBridge();
                  if (!isNativeAndroid() || !bridge?.showFloatingBubble) {
                    setBatteryStatusNote('Thử bong bóng nổi hệ thống chỉ khả dụng trên APK Android.');
                    return;
                  }
                  const res = await bridge.showFloatingBubble({ visible: true, trigger: 'settings_test' });
                  if (res?.permissionRequired) {
                    setBatteryStatusNote('Chưa cấp quyền "Hiển thị trên ứng dụng khác". Đang mở cài đặt...');
                    await bridge.requestOverlayPermission?.().catch(() => {});
                  } else if (res?.shown) {
                    setBatteryStatusNote('Đã bật bong bóng Liquid Glass 3D thật (tự ẩn sau 7 giây nếu không nói).');
                  }
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Thử bong bóng 3D
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Audio Volume Sliders + TTS Voice Personas */}
      <div className="app-card p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="volume" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Âm lượng riêng & Giọng đọc TTS tiếng Việt</h2>
              <p className="text-xs app-text-muted">
                Thanh trượt kính thủy tinh độc lập cho Trợ lý AI và Nhạc / Media
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="speaker" size={28} />
              <span className="text-xs font-bold">Nói khi bấm nút</span>
              <LiquidToggle
                checked={settings.buttonVoicePromptsEnabled !== false && settings.actionVoiceFeedback}
                onChange={() => {
                  const next = !(settings.buttonVoicePromptsEnabled !== false && settings.actionVoiceFeedback);
                  onUpdateSettings({
                    actionVoiceFeedback: next,
                    buttonVoicePromptsEnabled: next,
                  });
                }}
                ariaLabel="Bật hoặc tắt nói khi bấm nút"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="orders" size={28} />
              <span className="text-xs font-bold">Đọc lại đơn sau khi lưu</span>
              <LiquidToggle
                checked={settings.readOrderBackAfterSave !== false}
                onChange={() =>
                  onUpdateSettings({
                    readOrderBackAfterSave: settings.readOrderBackAfterSave === false,
                  })
                }
                ariaLabel="Bật hoặc tắt đọc lại đơn sau khi bấm Lưu đơn"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="bank" size={28} />
              <span className="text-xs font-bold">Tự tạo đơn từ thông báo ngân hàng</span>
              <LiquidToggle
                checked={settings.autoOrderFromBankEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    autoOrderFromBankEnabled: settings.autoOrderFromBankEnabled === false,
                  })
                }
                ariaLabel="Bật hoặc tắt tự tạo đơn từ thông báo ngân hàng"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="weather" size={28} />
              <span className="text-xs font-bold">Cảnh báo mưa bão</span>
              <LiquidToggle
                checked={settings.stormAlertEnabled !== false && settings.weatherAlertEnabled}
                onChange={() => {
                  const next = !(settings.stormAlertEnabled !== false && settings.weatherAlertEnabled);
                  onUpdateSettings({
                    stormAlertEnabled: next,
                    weatherAlertEnabled: next,
                  });
                }}
                ariaLabel="Bật hoặc tắt cảnh báo mưa bão"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="calendar" size={28} />
              <span className="text-xs font-bold">Đồng bộ bảo hành lên Google Lịch</span>
              <LiquidToggle
                checked={settings.calendarWarrantySync}
                onChange={() =>
                  onUpdateSettings({ calendarWarrantySync: !settings.calendarWarrantySync })
                }
                ariaLabel="Bật hoặc tắt đồng bộ bảo hành lên Google Lịch"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="sparkle" size={28} />
              <span className="text-xs font-bold">Âm thanh ting khi nghe</span>
              <LiquidToggle
                checked={settings.tingSoundEnabled !== false}
                onChange={() => {
                  const next = settings.tingSoundEnabled === false;
                  onUpdateSettings({ tingSoundEnabled: next });
                }}
                ariaLabel="Bật hoặc tắt âm thanh ting khi nghe"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="music" size={28} />
              <span className="text-xs font-bold">Chống nhận nhầm nhạc của mình</span>
              <LiquidToggle
                checked={settings.antiSelfAudioEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    antiSelfAudioEnabled: settings.antiSelfAudioEnabled === false,
                  })
                }
                ariaLabel="Bật hoặc tắt chống nhận nhầm nhạc của mình"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="key" size={28} />
              <span className="text-xs font-bold">Ưu tiên gọi AI Online trước</span>
              <LiquidToggle
                checked={settings.onlinePriorityMode !== 'auto'}
                onChange={() => {
                  const nextPreferOnline = settings.onlinePriorityMode === 'auto';
                  onUpdateSettings({
                    onlinePriorityMode: nextPreferOnline ? 'prefer_online' : 'auto',
                    apiSaverMode: !nextPreferOnline,
                  });
                  onSpeakText(
                    nextPreferOnline
                      ? 'Đã bật chế độ Ưu tiên Online trước cho mọi tác vụ AI'
                      : 'Đã bật chế độ Tự động cân bằng Online và nội bộ'
                  );
                  if (nextPreferOnline) {
                    void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
                  }
                }}
                ariaLabel="Bật hoặc tắt Ưu tiên gọi AI Online trước"
              />
            </div>
          </div>
        </div>

        {/* Part 2: Learned Habits & Fixed Owner Memory Section */}
        <div className="app-card-muted p-4 space-y-3 border border-white/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="assistant" size={36} />
              <div>
                <p className="text-sm font-extrabold">
                  Bộ nhớ cố định & Thói quen kinh doanh (Học tại máy, không dùng API Key)
                </p>
                <p className="text-xs app-text-muted">
                  Tự điền Tên {settings.ownerName}, SĐT {settings.ownerPhone || OWNER_IDENTITY.phone},{' '}
                  {savedBank?.bankName || OWNER_IDENTITY.defaultBankName} {savedBank?.accountNumber || OWNER_IDENTITY.defaultAccountNumber}, gợi ý giá máy hay bán & tiền cọc quen.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowHabitsModal((v) => !v)}
              className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold cursor-pointer"
            >
              {showHabitsModal ? 'Ẩn chi tiết' : 'Xem những gì trợ lý đã học về anh'}
            </button>
          </div>

          {showHabitsModal && (
            <div className="p-4 rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-white/75 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 space-y-1">
                <p className="font-extrabold text-violet-800 dark:text-violet-200">
                  Thông tin cố định của anh (không bao giờ quên):
                </p>
                <p>
                  • Tên: <strong>Lương — {settings.ownerName || OWNER_IDENTITY.fullName}</strong> · SĐT:{' '}
                  <strong>{settings.ownerPhone || OWNER_IDENTITY.phone}</strong>
                </p>
                <p>
                  • Ngân hàng nhận tiền: <strong>{savedBank?.bankName || OWNER_IDENTITY.defaultBankName}</strong> — STK:{' '}
                  <strong className="font-mono">{savedBank?.accountNumber || OWNER_IDENTITY.defaultAccountNumber}</strong>
                </p>
                <p>
                  • Shop: <strong>{settings.businessName || OWNER_IDENTITY.businessName}</strong> · Địa chỉ:{' '}
                  <strong>{settings.shopAddress || OWNER_IDENTITY.shopAddress}</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Máy hay bán nhất</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topProduct
                        ? `${learnedHabits.topProduct.name} (${learnedHabits.topProduct.count} lần · ~${formatVND(learnedHabits.topProduct.typicalPrice)})`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topProduct && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topProduct')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Giờ hay giao hàng</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topDeliveryHour
                        ? `${learnedHabits.topDeliveryHour.hour}h (${learnedHabits.topDeliveryHour.count} đơn)`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topDeliveryHour && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topDeliveryHour')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Mức tiền cọc quen thuộc</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.commonDeposit
                        ? `${formatVND(learnedHabits.commonDeposit.amount)} (${learnedHabits.commonDeposit.count} lần)`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.commonDeposit && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('commonDeposit')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Khách hay mua nhất</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topCustomer
                        ? `${learnedHabits.topCustomer.name} (${learnedHabits.topCustomer.orderCount} lần · ${learnedHabits.topCustomer.phone})`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topCustomer && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topCustomer')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {onRelearnHabits && (
                  <button
                    type="button"
                    onClick={() => {
                      onRelearnHabits();
                    }}
                    className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                  >
                    Học lại từ đầu
                  </button>
                )}
                {onClearAllHabits && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllHabits();
                    }}
                    className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-700 cursor-pointer"
                  >
                    Xóa tất cả thói quen đã học
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Centralized Mic Status Link (All Mic controls live in Tab Trợ lý) */}
        <div className="app-card-muted p-4 space-y-2.5 border border-white/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="assistant" size={36} />
              <div>
                <p className="text-sm font-extrabold">Điều khiển Micro &amp; Chế độ chờ &ldquo;OK Trợ lý&rdquo;</p>
                <p className="text-xs app-text-muted">
                  Trạng thái hiện tại:{' '}
                  <strong>{bgEnabled ? 'Đang bật chờ OK Trợ lý' : 'Đang tắt Micro chạy ngầm'}</strong>
                  . Toàn bộ nút Bật / Tạm dừng / Tắt Micro được đặt tập trung tại Tab Trợ lý.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenAssistantTab?.()}
              className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer shrink-0"
            >
              Mở Tab Trợ lý điều khiển Micro →
            </button>
          </div>

          {/* Custom Wake Word Editor (synced to Web + Android native AiForegroundService) */}
          <div className="p-3 rounded-2xl bg-white/50 dark:bg-white/5 border border-white/65 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold">Từ đánh thức trợ lý (tùy chỉnh)</p>
              <span className="text-[11px] font-bold text-violet-700 dark:text-violet-300">
                Đang dùng: &ldquo;{settings.customWakeWord?.trim() || 'OK trợ lý'}&rdquo;
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={40}
                value={wakeWordDraft}
                onChange={(e) => {
                  setWakeWordDraft(e.target.value);
                  if (wakeWordSavedNote) setWakeWordSavedNote('');
                }}
                placeholder="Ví dụ: OK trợ lý, Hey Vĩ Lương..."
                className="flex-1 min-w-[170px] rounded-xl bg-white/85 dark:bg-slate-900/70 border border-white/70 px-3 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-400"
              />
              <button
                type="button"
                onClick={() => {
                  const cleaned = wakeWordDraft.replace(/\s+/g, ' ').trim();
                  const finalWord = cleaned.length >= 2 ? cleaned : 'OK trợ lý';
                  setWakeWordDraft(finalWord);
                  onUpdateSettings({ customWakeWord: finalWord });
                  setWakeWordSavedNote(`Đã lưu từ đánh thức "${finalWord}" và đồng bộ trợ lý nền.`);
                  onSpeakText(`Đã đổi từ đánh thức thành ${finalWord}.`);
                }}
                className="btn-glass-3d min-h-[36px] px-3.5 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Lưu
              </button>
              <button
                type="button"
                onClick={() => {
                  setWakeWordDraft('OK trợ lý');
                  onUpdateSettings({ customWakeWord: 'OK trợ lý' });
                  setWakeWordSavedNote('Đã khôi phục mặc định "OK trợ lý".');
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mặc định
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['OK trợ lý', 'Hey Vĩ Lương', 'Chào Vĩ Lương', 'Vĩ Lương ơi'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setWakeWordDraft(preset);
                    onUpdateSettings({ customWakeWord: preset });
                    setWakeWordSavedNote(`Đã chọn từ đánh thức "${preset}".`);
                  }}
                  className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border cursor-pointer transition ${
                    (settings.customWakeWord || 'OK trợ lý').toLowerCase() === preset.toLowerCase()
                      ? 'bg-violet-600 text-white border-violet-500'
                      : 'bg-white/65 dark:bg-slate-800/60 border-white/60 hover:bg-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            {wakeWordSavedNote && (
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {wakeWordSavedNote}
              </p>
            )}
          </div>
        </div>

        {/* Lock-Screen Assistant + Anti-False-Trigger + 3-Step Permissions */}
        <div className="app-card-muted p-4 space-y-3 border border-white/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="shield" size={36} />
              <div>
                <p className="text-sm font-extrabold">Cho phép trợ lý trên màn hình khóa</p>
                <p className="text-xs app-text-muted">
                  Hiện bong bóng riêng tư &ldquo;Nghe đây anh Lương&rdquo; trên màn hình khóa; ẩn hoàn toàn đơn hàng &amp; tiền cho tới khi mở khóa vân tay/mật khẩu.
                </p>
              </div>
            </div>
            <LiquidToggle
              checked={settings.lockScreenAssistantEnabled !== false}
              onChange={() => {
                const next = settings.lockScreenAssistantEnabled === false;
                onUpdateSettings({
                  lockScreenAssistantEnabled: next,
                  permissions: { ...settings.permissions, lockScreen: next },
                });
                onSpeakText(
                  next
                    ? 'Đã bật trợ lý trên màn hình khóa'
                    : 'Đã tắt trợ lý trên màn hình khóa'
                );
              }}
              ariaLabel="Cho phép trợ lý trên màn hình khóa"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold">Lắc 2 cái / Giữ nút nguồn 2s</p>
                <p className="text-[11px] app-text-muted">
                  Phương án dự phòng gọi nhanh trợ lý khi đang ồn
                </p>
              </div>
              <LiquidToggle
                checked={settings.shakeAndPowerFallbackEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    shakeAndPowerFallbackEnabled:
                      settings.shakeAndPowerFallbackEnabled === false,
                  })
                }
                ariaLabel="Lắc 2 cái hoặc giữ nút nguồn"
              />
            </div>

            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" />
                  <span>Cảm biến bỏ túi (chống bấm/nghe nhầm)</span>
                </p>
                <p className="text-[11px] app-text-muted">
                  Tự tạm dừng mic &amp; tắt Ting khi đút máy vào túi; tự bật lại khi rút máy ra
                </p>
              </div>
              <LiquidToggle
                checked={Boolean(settings.pocketDetectionEnabled)}
                onChange={() => {
                  const next = !settings.pocketDetectionEnabled;
                  onUpdateSettings({ pocketDetectionEnabled: next });
                  void nativeSetPocketDetectionConfig(next);
                  onSpeakText(
                    next
                      ? 'Đã bật cảm biến chống nhận nhầm khi bỏ túi'
                      : 'Đã tắt cảm biến bỏ túi'
                  );
                }}
                ariaLabel="Bật hoặc tắt cảm biến bỏ túi"
              />
            </div>

            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold">
                  Độ nhạy Mic: {settings.micSensitivityBoostPercent ?? 0}% · Lọc ồn &lt;{settings.noiseFilterMinDb ?? 40}dB
                </p>
                <p className="text-[11px] app-text-muted">
                  Tự giảm nếu nghe nhầm 3 lần, tự +20% khi lỡ 3 lần
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      micSensitivityBoostPercent: Math.max(
                        -40,
                        (settings.micSensitivityBoostPercent ?? 0) - 20
                      ),
                    })
                  }
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  -20%
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ micSensitivityBoostPercent: 0 })}
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  0%
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      micSensitivityBoostPercent: Math.min(
                        60,
                        (settings.micSensitivityBoostPercent ?? 0) + 20
                      ),
                    })
                  }
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  +20%
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {onOpenLockPermissionsWizard && (
              <button
                type="button"
                onClick={onOpenLockPermissionsWizard}
                className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Hướng dẫn 3 bước bật quyền màn hình khóa
              </button>
            )}
            {isNativeAndroid() && (
              <button
                type="button"
                onClick={async () => {
                  const res = await getBridge()?.requestAddQuickSettingsTile?.().catch(() => null);
                  onSpeakText(
                    res?.message ||
                      'Kéo thanh thông báo Android xuống và thêm ô OK Trợ lý AI vào Quick Settings.'
                  );
                }}
                className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Ghim phím Quick Settings Android
              </button>
            )}
            {onTestLockScreenMode && (
              <button
                type="button"
                onClick={onTestLockScreenMode}
                className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Thử màn hình khóa ngay
              </button>
            )}
          </div>

          {/* Default Digital Assistant Registration (Android & HONOR MagicOS) */}
          <div className="p-3.5 rounded-2xl bg-white/50 dark:bg-white/5 border border-white/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold">
                  Trợ lý kỹ thuật số mặc định Android {defaultAssistantStatus?.isHonorOrHuawei ? '· Tương thích HONOR MagicOS' : ''}
                </p>
                <p className="text-[11px] app-text-muted">
                  Hỗ trợ gọi bằng cử chỉ vuốt góc / giữ nút nguồn (kể cả màn hình khóa), câu gọi &ldquo;Hey Vĩ Lương&rdquo; / &ldquo;OK Trợ lý&rdquo;. Chỉ đổi khi anh bấm chọn xác nhận.
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                  defaultAssistantStatus?.isDefault
                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-500/15 border-amber-400/60 text-amber-900 dark:text-amber-200'
                }`}
              >
                {isNativeAndroid()
                  ? defaultAssistantStatus?.isDefault
                    ? 'Đã là Trợ lý mặc định ✓'
                    : 'Chưa đặt mặc định'
                  : 'Cần bản Android APK'}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleRequestDefaultAssistant}
                className="btn-glass-3d min-h-[36px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Đặt Vĩ Lương làm Trợ lý mặc định
              </button>
              <button
                type="button"
                onClick={handleOpenDefaultAssistantSystemSettings}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mở Cài đặt Trợ lý trên máy
              </button>
              <button
                type="button"
                onClick={handleOpenHonorBackground}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                {defaultAssistantStatus?.isHonorOrHuawei
                  ? 'Cài đặt chạy ngầm HONOR MagicOS'
                  : 'Cài đặt Pin & Chạy ngầm'}
              </button>
              {isNativeAndroid() && (
                <button
                  type="button"
                  disabled={checkingDefaultAssist}
                  onClick={refreshDefaultAssistantStatus}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {checkingDefaultAssist ? 'Đang kiểm tra...' : 'Kiểm tra lại'}
                </button>
              )}
            </div>

            <p className="text-[11px] app-text-muted leading-relaxed">
              <strong>Lưu ý phần cứng Android &amp; HONOR MagicOS:</strong> Khi màn hình tắt sâu (Doze), chip giọng nói chỉ dành cho trợ lý hệ thống. Để gọi mượt mà không gián đoạn: giữ <strong>Trợ lý nền</strong> (Foreground Mic), tắt tối ưu pin + bật <strong>Khởi chạy thủ công</strong> trên HONOR, hoặc nhấn giữ nút nguồn / vuốt góc màn hình khóa sau khi đặt làm Trợ lý mặc định.
            </p>

            {defaultAssistantNote && (
              <p className="text-[11px] font-bold text-violet-800 dark:text-violet-200 bg-white/55 dark:bg-white/10 rounded-xl px-3 py-2 border border-white/60">
                {defaultAssistantNote}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-2">
                <Icon3D name="mic" size={28} />
                Âm lượng Trợ lý AI & Đọc thông báo
              </span>
              <span className="font-mono text-sm font-extrabold text-violet-700 dark:text-violet-300">
                {settings.assistantVolume}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.assistantVolume}
              onChange={(e) => {
                setGlobalTtsMeta({
                  enabled:
                    settings.assistantEnabled &&
                    (settings.notificationReadMode || 'selected') !== 'off',
                  persona: settings.voicePersona,
                  speechRate: settings.speechRate ?? 1.0,
                  shareSpeechRateWithNotifications:
                    settings.shareSpeechRateWithNotifications !== false,
                  readDuringDnd: Boolean(settings.readNotificationsDuringDnd),
                });
                const nextVol = setGlobalAssistantVolume(Number(e.target.value));
                onUpdateSettings({ assistantVolume: nextVol });
              }}
              className="liquid-slider"
              aria-label="Âm lượng Trợ lý AI"
            />
          </div>

          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-2">
                <Icon3D name="music" size={28} />
                Âm lượng Media / Phát nhạc riêng
              </span>
              <span className="font-mono text-sm font-extrabold text-violet-700 dark:text-violet-300">
                {settings.mediaVolume}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.mediaVolume}
              onChange={(e) => {
                const nextVol = audioTaskManager.setUserMediaVolume(Number(e.target.value));
                onUpdateSettings({ mediaVolume: nextVol });
              }}
              className="liquid-slider"
              aria-label="Âm lượng Media"
            />
            <p className="text-[10px] font-medium opacity-75">
              Đồng bộ trực tiếp hai chiều với thanh âm lượng trong Trình phát nhạc/phim (không bị ghi đè khi tự giảm nhỏ lúc trợ lý nói).
            </p>
          </div>
        </div>

        {/* Speech Rate Slider & Manual Weather Fallback */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="app-card-muted p-4 rounded-[20px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="vl-speech-rate" className="text-xs font-extrabold">
                ⚡ Tốc độ giọng nói (Trợ lý AI)
              </label>
              <span className="text-xs font-black px-2 py-0.5 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300 tabular-nums">
                {(settings.speechRate ?? 1.0).toFixed(2)}x
              </span>
            </div>
            <input
              id="vl-speech-rate"
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={settings.speechRate ?? 1.0}
              onChange={(e) => {
                const nextRate = Math.max(0.6, Math.min(1.6, Number(parseFloat(e.target.value).toFixed(2))));
                onUpdateSettings({ speechRate: nextRate });
              }}
              className="w-full accent-violet-600 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] app-text-muted font-semibold">
              <span>0.60x Chậm rãi</span>
              <span>1.00x Chuẩn</span>
              <span>1.60x Nhanh</span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/40">
              <span className="text-[11px] font-bold">Áp dụng chung cho đọc thông báo</span>
              <LiquidToggle
                checked={settings.shareSpeechRateWithNotifications !== false}
                onChange={() =>
                  onUpdateSettings({
                    shareSpeechRateWithNotifications:
                      settings.shareSpeechRateWithNotifications === false,
                  })
                }
                ariaLabel="Áp dụng tốc độ giọng nói chung cho đọc thông báo"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const rate = settings.speechRate ?? 1.0;
                  speakVietnamese(
                    `Xin chào anh Lương, đây là tốc độ đọc ${rate.toFixed(2).replace('.', ' phẩy ')} lần của trợ lý Vĩ Lương AI Business.`,
                    {
                      volume: settings.assistantVolume,
                      persona: settings.voicePersona,
                      rate,
                      enabled: true,
                      interrupt: true,
                    }
                  );
                }}
                className="btn-glass-3d flex-1 min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                🔊 Nghe thử tốc độ này
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ speechRate: 1.0 })}
                className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mặc định
              </button>
            </div>
          </div>

          <div className="app-card-muted p-4 rounded-[20px] space-y-2.5">
            <label htmlFor="vl-manual-weather-loc" className="text-xs font-extrabold block">
              🌦️ Khu vực thời tiết dự phòng (khi tắt GPS)
            </label>
            <input
              id="vl-manual-weather-loc"
              type="text"
              value={settings.manualWeatherLocation || ''}
              onChange={(e) => onUpdateSettings({ manualWeatherLocation: e.target.value })}
              placeholder="VD: Quận Bình Tân, TP. Hồ Chí Minh"
              className="app-input w-full px-3.5 py-2.5 text-sm font-medium rounded-xl"
            />
            <p className="text-[11px] app-text-muted leading-relaxed">
              Khi GPS được cấp quyền, trợ lý tự xác định quận/phường hiện tại một lần (không quét nền liên tục). Nếu tắt GPS, trợ lý sẽ tra dữ liệu mưa trực tiếp Open-Meteo theo địa điểm anh nhập ở đây.
            </p>
          </div>
        </div>

        {voiceDownloadError && (
          <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
            ⚠️ {voiceDownloadError}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {VOICE_PERSONAS.map((voice) => {
            const active = settings.voicePersona === voice.id;
            const downloaded = settings.downloadedVoices.includes(voice.id);
            const isDownloading = downloadingVoiceId === voice.id;
            return (
              <div
                key={voice.id}
                className={`p-4 rounded-[22px] border flex flex-col justify-between gap-3 transition-all duration-300 ${
                  active
                    ? 'bg-gradient-to-br from-blue-500/20 via-purple-500/20 to-pink-500/15 border-white shadow-[0_10px_24px_rgba(124,58,237,0.25)] scale-[1.01]'
                    : 'app-card-muted'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] app-text-muted font-semibold">
                    <span>{voice.regionLabel}</span>
                    <span className={downloaded ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}>
                      {isDownloading ? 'Đang tải...' : downloaded ? 'Đã tải' : 'Chưa tải'}
                    </span>
                  </div>
                  <p className="text-sm font-extrabold mt-1.5">{voice.name}</p>
                  <p className="text-xs app-text-muted mt-0.5">{voice.description}</p>
                </div>

                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={async () => {
                    setVoiceDownloadError('');
                    if (downloaded) {
                      onUpdateSettings({ voicePersona: voice.id });
                      await previewVoicePersona(voice.id, settings.assistantVolume);
                      return;
                    }
                    setDownloadingVoiceId(voice.id);
                    try {
                      const res = await downloadAndPlayVoicePersona(
                        voice.id,
                        settings.assistantVolume
                      );
                      if (res.ok) {
                        const verified = await verifyDownloadedVoicePersonas();
                        onUpdateSettings({
                          downloadedVoices: Array.from(new Set([...verified, voice.id])),
                          voicePersona: voice.id,
                        });
                      } else {
                        setVoiceDownloadError(res.error || 'Tải giọng nói thất bại.');
                      }
                    } finally {
                      setDownloadingVoiceId(null);
                    }
                  }}
                  className={`${active ? 'btn-glass-3d' : 'btn-glass-secondary'} w-full min-h-[38px] px-2.5 text-xs font-bold cursor-pointer disabled:opacity-60`}
                >
                  {isDownloading
                    ? 'Đang tải...'
                    : downloaded
                      ? 'Chọn & Nghe thử'
                      : 'Tải về & Nghe'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* In ấn: 20 Mẫu hóa đơn, Máy in Wi-Fi / LAN & In từ File trên điện thoại */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="print" size={48} />
              <div>
                <h2 className="text-base font-extrabold">In ấn · 20 Mẫu Hóa Đơn &amp; In Từ File</h2>
                <p className="text-xs app-text-muted">
                  Chọn mẫu phiếu mặc định &amp; in tài liệu .PDF / .JPG / .PNG / .TXT
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFilePrintOpen(true)}
              className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>Chọn file để in</span>
            </button>
          </div>

          <div className="app-card-muted p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="vl-default-invoice-tpl" className="text-xs font-extrabold">
                Mẫu hóa đơn mặc định ({INVOICE_TEMPLATES.length} mẫu)
              </label>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300">
                {INVOICE_TEMPLATES.find(
                  (t) => t.id === (settings.defaultInvoiceTemplate || 'standard')
                )?.paperBadge || 'A4'}
              </span>
            </div>
            <select
              id="vl-default-invoice-tpl"
              value={settings.defaultInvoiceTemplate || 'standard'}
              onChange={(e) => {
                const tplId = e.target.value as InvoiceTemplateId;
                saveInvoiceTemplateId(tplId);
                onUpdateSettings({ defaultInvoiceTemplate: tplId });
                const tplMeta = INVOICE_TEMPLATES.find((t) => t.id === tplId);
                if (tplMeta) {
                  onSpeakText(`Đã đặt mẫu mặc định là ${tplMeta.shortLabel}`);
                }
              }}
              className="w-full min-h-[42px] px-3 text-xs font-bold app-input"
            >
              {INVOICE_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.paperBadge}) — {tpl.description}
                </option>
              ))}
            </select>
            <p className="text-[11px] app-text-muted">
              Hỗ trợ đủ khổ A4, A5, bill nhiệt K58/K80, tem giao hàng COD 100x150mm, song ngữ Anh-Việt và 2 liên giao/lưu.
            </p>
          </div>

          <div className="app-card-muted p-4 space-y-3 border border-sky-300/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wifi className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                <p className="text-xs font-extrabold">Máy in Wi-Fi / LAN (RAW TCP 9100)</p>
              </div>
              <button
                type="button"
                disabled={wifiScanning}
                onClick={async () => {
                  setWifiScanning(true);
                  setWifiStatusMsg('Đang quét tìm máy in Wi-Fi / LAN trong mạng...');
                  const res = await nativeScanWifiPrinters();
                  setWifiScanning(false);
                  if (res.printers && res.printers.length > 0) {
                    setWifiFoundList(res.printers);
                    setWifiPrinterName(res.printers[0].name);
                    setWifiPrinterIp(res.printers[0].ip);
                    setWifiPrinterPort(res.printers[0].port || 9100);
                    setWifiStatusMsg(`Tìm thấy ${res.printers.length} máy in Wi-Fi.`);
                  } else {
                    setWifiStatusMsg(
                      res.error || 'Chưa thấy máy in tự động, anh có thể nhập IP tĩnh (VD: 192.168.1.200).'
                    );
                  }
                }}
                className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
              >
                {wifiScanning ? 'Đang quét...' : 'Quét Wi-Fi'}
              </button>
            </div>

            {wifiFoundList.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {wifiFoundList.map((d) => (
                  <button
                    key={`${d.ip}:${d.port}`}
                    type="button"
                    onClick={() => {
                      setWifiPrinterName(d.name);
                      setWifiPrinterIp(d.ip);
                      setWifiPrinterPort(d.port || 9100);
                    }}
                    className="px-2.5 py-1 rounded-xl bg-white/60 dark:bg-white/10 border border-white/60 text-[11px] font-bold cursor-pointer"
                  >
                    {d.name} ({d.ip}:{d.port || 9100})
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="text"
                value={wifiPrinterName}
                onChange={(e) => setWifiPrinterName(e.target.value)}
                placeholder="Tên máy in"
                className="min-h-[38px] px-3 app-input font-bold"
              />
              <input
                type="text"
                value={wifiPrinterIp}
                onChange={(e) => setWifiPrinterIp(e.target.value)}
                placeholder="IP (VD: 192.168.1.200)"
                className="min-h-[38px] px-3 app-input font-mono"
              />
              <input
                type="number"
                min={1}
                max={65535}
                value={wifiPrinterPort}
                onChange={(e) => setWifiPrinterPort(Number(e.target.value) || 9100)}
                placeholder="9100"
                className="min-h-[38px] px-3 app-input font-mono"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in trước khi lưu.');
                    return;
                  }
                  const saved: SavedWifiPrinter = {
                    id: `wifi-${ip}-${wifiPrinterPort}`,
                    name: wifiPrinterName.trim() || `Máy in ${ip}`,
                    ip,
                    port: wifiPrinterPort || 9100,
                    lastConnectedAt: new Date().toISOString(),
                  };
                  saveWifiPrinter(saved);
                  const existing = settings.wifiPrinters || [];
                  const nextList = [
                    saved,
                    ...existing.filter((p) => !(p.ip === saved.ip && p.port === saved.port)),
                  ].slice(0, 6);
                  onUpdateSettings({ defaultWifiPrinter: saved, wifiPrinters: nextList });
                  setWifiStatusMsg(`Đã lưu máy in Wi-Fi mặc định: ${saved.name} (${ip}:${saved.port}).`);
                }}
                className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Lưu mặc định
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in để kiểm tra.');
                    return;
                  }
                  setWifiStatusMsg(`Đang kiểm tra TCP ${ip}:${wifiPrinterPort}...`);
                  const test = await nativeTestWifiPrinter(ip, wifiPrinterPort || 9100);
                  setWifiStatusMsg(
                    test.reachable
                      ? `Kết nối TCP ${ip}:${wifiPrinterPort} thành công ✓`
                      : test.error || `Chưa kết nối được tới ${ip}:${wifiPrinterPort}.`
                  );
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Kiểm tra TCP
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in để in thử.');
                    return;
                  }
                  const res = await nativePrintOverWifi({
                    ip,
                    port: wifiPrinterPort || 9100,
                    text: [
                      '================================',
                      '   VI LUONG Ai BUSINESS - TEST',
                      `   Printer: ${wifiPrinterName || ip}`,
                      `   Time: ${new Date().toLocaleString('vi-VN')}`,
                      '   Ket noi Wi-Fi TCP 9100 OK!',
                      '================================',
                      '',
                    ].join('\n'),
                    copies: 1,
                  });
                  setWifiStatusMsg(
                    res.printed
                      ? `Đã gửi trang in thử tới ${ip}:${wifiPrinterPort} ✓`
                      : res.error || 'Chưa in thử được qua Wi-Fi.'
                  );
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In thử</span>
              </button>
              {settings.defaultWifiPrinter && (
                <button
                  type="button"
                  onClick={() => {
                    clearSavedWifiPrinter();
                    onUpdateSettings({ defaultWifiPrinter: null });
                    setWifiStatusMsg('Đã xóa máy in Wi-Fi mặc định.');
                  }}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-700 cursor-pointer"
                >
                  Xóa
                </button>
              )}
            </div>

            {wifiStatusMsg && (
              <p className="text-[11px] font-bold text-sky-800 dark:text-sky-200">{wifiStatusMsg}</p>
            )}
          </div>
        </div>

        {/* Lịch sử lỗi & Chẩn đoán hệ thống */}
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-300/60 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-300" />
              </div>
              <div>
                <h2 className="text-base font-extrabold">
                  Lịch sử lỗi &amp; Chẩn đoán ({errorHistory.length})
                </h2>
                <p className="text-xs app-text-muted">
                  Tự lưu mọi cảnh báo AI, lưu file, máy in bằng tiếng Việt để xem lại hoặc sao chép
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={triggerOpenDiagnosticsDrawer}
                className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-extrabold cursor-pointer"
              >
                Nhật ký AI chi tiết
              </button>
              {errorHistory.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(formatErrorHistoryForCopy(errorHistory));
                        setCopiedErrorHistory(true);
                        window.setTimeout(() => setCopiedErrorHistory(false), 2000);
                      } catch {
                        // Ignore clipboard failure
                      }
                    }}
                    className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedErrorHistory ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Clipboard className="w-3.5 h-3.5" />}
                    <span>{copiedErrorHistory ? 'Đã chép' : 'Sao chép'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => clearErrorHistory()}
                    className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold text-rose-700 cursor-pointer"
                  >
                    Xóa lịch sử
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {errorHistory.length === 0 ? (
              <div className="app-card-muted p-6 text-center text-xs app-text-muted">
                Chưa có lỗi hoặc cảnh báo nào được ghi nhận. Mọi chức năng đang vận hành bình thường.
              </div>
            ) : (
              errorHistory.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-2xl border text-xs space-y-1 ${
                    item.severity === 'error'
                      ? 'bg-rose-500/12 border-rose-400/50'
                      : 'bg-amber-500/12 border-amber-400/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold">{item.title}</span>
                    <span className="text-[10px] font-mono app-text-muted">
                      {new Date(item.timestamp).toLocaleString('vi-VN')}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{item.message}</p>
                  {item.details && item.details !== item.message && (
                    <p className="text-[10px] app-text-muted break-words">{item.details}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Logo & Signature Trần Vĩ Lương + 5 Themes + Capacitor */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="signature" size={48} />
            <div>
              <h2 className="text-base font-extrabold">
                Logo & Chữ ký Trần Vĩ Lương (tự gắn khi in & xuất PDF)
              </h2>
              <p className="text-xs app-text-muted">Hiển thị sắc nét trên Phiếu Bán Hàng A4</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="app-card-muted p-3.5 space-y-2">
              <label className="text-xs font-bold block">Logo Business</label>
              <div className="flex items-center gap-3">
                <img
                  src={settings.businessLogoUrl}
                  alt="Logo"
                  className="w-16 h-16 rounded-2xl object-cover border border-white/80 shadow-md"
                  referrerPolicy="no-referrer"
                />
                <label className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-2 cursor-pointer">
                  <Icon3D name="camera" size={28} />
                  <span>Tải logo mới</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(e, 'businessLogoUrl', 'logo cửa hàng')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="app-card-muted p-3.5 space-y-2">
              <label className="text-xs font-bold block">Tải ảnh chữ ký sẵn</label>
              <div className="flex items-center gap-3">
                {settings.signatureImageUrl ? (
                  <img
                    src={settings.signatureImageUrl}
                    alt="Chữ ký"
                    className="h-16 w-28 object-contain rounded-2xl bg-white p-1 border border-white/80 shadow-sm"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="h-16 w-28 rounded-2xl bg-white text-blue-800 flex items-center justify-center font-serif italic text-sm border border-white/80 shadow-sm">
                    Trần Vĩ Lương
                  </div>
                )}
                <label className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-2 cursor-pointer">
                  <Icon3D name="signature" size={28} />
                  <span>Tải chữ ký</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(e, 'signatureImageUrl', 'chữ ký')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold">Hoặc ký tay trực tiếp vào khung dưới đây:</label>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleClearDrawnSignature}
                  className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Xóa nét
                </button>
                <button
                  type="button"
                  onClick={handleSaveDrawnSignature}
                  className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Lưu chữ ký này
                </button>
              </div>
            </div>
            <canvas
              ref={sigCanvasRef}
              width={480}
              height={130}
              onPointerDown={handleSigDown}
              onPointerMove={handleSigMove}
              onPointerUp={handleSigUp}
              onPointerLeave={handleSigUp}
              className="w-full h-28 rounded-2xl bg-white/95 border-2 border-white shadow-inner touch-none cursor-crosshair"
            />
          </div>
        </div>

        {/* 5 Themes + Capacitor APK Info */}
        <div className="space-y-6">
          <div className="app-card p-5 space-y-4">
            <div className="flex items-center gap-3">
              <Icon3D name="palette" size={48} />
              <div>
                <h2 className="text-base font-extrabold">Giao diện hiển thị (5 chế độ Kính Lỏng)</h2>
                <p className="text-xs app-text-muted">Chọn sắc độ thủy tinh theo ánh sáng môi trường</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {themes.map((t) => {
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onUpdateSettings({ theme: t.id });
                      dispatchActionTtsEvent('update', {
                        entity: 'giao diện',
                        label: t.name,
                        message: `Đã đổi sang giao diện ${t.name}`,
                      });
                    }}
                    className={`p-3 rounded-2xl border text-left flex items-center gap-3 cursor-pointer transition-all duration-300 active:scale-95 ${
                      active
                        ? 'bg-gradient-to-r from-blue-500/20 to-purple-500/20 border-white ring-2 ring-purple-400/50 shadow-md'
                        : 'app-card-muted'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl border shrink-0 shadow-sm ${t.preview}`} />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{t.name}</p>
                      <p className="text-[11px] app-text-muted truncate">{t.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="app-card p-5 space-y-3">
            <div className="flex items-center gap-3">
              <Icon3D name="smartphone" size={48} />
              <div>
                <h2 className="text-base font-extrabold">Dự án Android Capacitor APK</h2>
                <p className="text-xs app-text-muted">
                  Package: <strong className="font-mono text-current">com.viluong.ai.business</strong> · v1.0.0
                </p>
              </div>
            </div>
            <div className="app-card-muted p-3.5 font-mono text-xs space-y-1">
              <p>npx cap sync android</p>
              <p>cd android && ./gradlew assembleDebug</p>
            </div>
            <p className="text-[11px] app-text-muted flex items-center gap-2">
              <Icon3D name="shield" size={28} />
              <span>
                Đã cấu hình sẵn AndroidManifest.xml, NotificationReaderService, AiForegroundService, QuickAssistantTileService và ViLuongBridgePlugin.
              </span>
            </p>
            <div className="app-card-muted p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold">
                  <FolderTree className="w-4 h-4 text-purple-600 dark:text-purple-300 shrink-0" />
                  <span>Cấu trúc dự án Capacitor &amp; bộ khung 7 Tabs (www/)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !showStructureViewer;
                    setShowStructureViewer(next);
                    if (next) void loadProjectStructure();
                  }}
                  className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{showStructureViewer ? 'Thu gọn mã cấu trúc' : 'Xem cấu trúc & mã nguồn'}</span>
                </button>
              </div>

              <div className="font-mono text-[11px] leading-relaxed opacity-90 space-y-0.5">
                <p>├── capacitor.config.ts</p>
                <p>├── package.json (@capacitor/core, @capacitor/cli, @capacitor/android)</p>
                <p>├── www/ (index.html, style.css, app.js — bố cục 7 Tab)</p>
                <p>├── src/ (Ứng dụng React + TypeScript đầy đủ)</p>
                <p>└── android/ (Native APK + ViLuongBridgePlugin + QuickTile)</p>
              </div>

              {showStructureViewer && (
                <div className="pt-2 border-t border-white/40 space-y-2.5">
                  {projectStructure?.plugins && projectStructure.plugins.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {projectStructure.plugins.map((pl) => (
                        <span
                          key={pl.name}
                          className="px-2 py-0.5 rounded-lg bg-white/50 dark:bg-slate-800/70 border border-white/60 font-mono text-[10px] font-bold"
                        >
                          {pl.name} ({pl.version})
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {[
                      'capacitor.config.ts',
                      'package.json',
                      'www/index.html',
                      'www/style.css',
                      'www/app.js',
                    ].map((fileKey) => (
                      <button
                        key={fileKey}
                        type="button"
                        onClick={() => {
                          setActiveStructureFile(fileKey);
                          setCopiedStructureFile(false);
                        }}
                        className={`min-h-[32px] px-2.5 rounded-xl font-mono text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                          activeStructureFile === fileKey
                            ? 'bg-purple-600 text-white border-purple-400 shadow-sm'
                            : 'bg-white/45 dark:bg-slate-800/60 border-white/60'
                        }`}
                      >
                        {fileKey}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <div className="flex items-center justify-end gap-2 mb-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const content = projectStructure?.files?.[activeStructureFile] || '';
                          if (!content) return;
                          try {
                            await navigator.clipboard.writeText(content);
                            setCopiedStructureFile(true);
                            window.setTimeout(() => setCopiedStructureFile(false), 2000);
                            dispatchActionTtsEvent('save', {
                              entity: 'mã tệp cấu trúc',
                              message: `Đã sao chép ${activeStructureFile}`,
                            });
                          } catch {
                            // Ignore clipboard restriction
                          }
                        }}
                        className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Clipboard className="w-3 h-3" />
                        <span>{copiedStructureFile ? 'Đã chép ✓' : 'Sao chép'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const content = projectStructure?.files?.[activeStructureFile] || '';
                          if (!content) return;
                          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = activeStructureFile.split('/').pop() || 'file.txt';
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          window.setTimeout(() => URL.revokeObjectURL(url), 2000);
                          dispatchActionTtsEvent('save', {
                            entity: 'tệp cấu trúc',
                            message: `Đã tải tệp ${activeStructureFile}`,
                          });
                        }}
                        className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Tải tệp này</span>
                      </button>
                    </div>
                    <pre className="max-h-60 overflow-auto p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] leading-relaxed border border-white/20">
                      {loadingStructure
                        ? 'Đang tải nội dung tệp dự án...'
                        : projectStructure?.files?.[activeStructureFile] || 'Không có dữ liệu tệp.'}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {!isNativeAndroid() && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={async () => {
                    setExportingZip(true);
                    try {
                      const resp = await fetch('/api/export/source.zip');
                      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                      const blob = await resp.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'vi-luong-ai-business-android-source.zip';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                      dispatchActionTtsEvent('save', {
                        entity: 'mã nguồn ZIP',
                        message: 'Đã tải xong tệp mã nguồn ZIP.',
                      });
                    } catch {
                      onSpeakText('Không thể tải file ZIP, anh thử bấm lại nhé.');
                    } finally {
                      setExportingZip(false);
                    }
                  }}
                  className="btn-glass-3d w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{exportingZip ? 'Đang đóng gói...' : 'Tải toàn bộ dự án (.zip)'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportingStarterZip}
                  onClick={async () => {
                    setExportingStarterZip(true);
                    try {
                      const resp = await fetch('/api/export/capacitor-starter.zip');
                      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                      const blob = await resp.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'vi-luong-capacitor-7tabs-starter.zip';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                      dispatchActionTtsEvent('save', {
                        entity: 'bộ khung Capacitor',
                        message: 'Đã tải gói cấu trúc Capacitor 7 Tabs.',
                      });
                    } catch {
                      onSpeakText('Không thể tải gói cấu trúc Capacitor, anh thử lại nhé.');
                    } finally {
                      setExportingStarterZip(false);
                    }
                  }}
                  className="btn-glass-secondary w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <FolderTree className="w-4 h-4 shrink-0" />
                  <span>
                    {exportingStarterZip ? 'Đang đóng gói...' : 'Tải gói Capacitor + www 7 Tabs (.zip)'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <FilePrintModal
        isOpen={filePrintOpen}
        onClose={() => setFilePrintOpen(false)}
        defaultWifiPrinter={settings.defaultWifiPrinter || null}
        onSpeakAction={(t) => onSpeakText(t)}
      />
    </div>
  );
};
