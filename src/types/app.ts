export type TabId =
  | 'overview'
  | 'orders'
  | 'customers'
  | 'inventory'
  | 'assistant'
  | 'web'
  | 'notifications'
  | 'history'
  | 'settings';

export type ThemeId = 'white' | 'cobalt' | 'sky' | 'liquid' | 'frosted';

export type PaymentMethod = 'cash' | 'transfer';
export type RemainingMethod = 'cash' | 'transfer' | 'cod';

export interface PaymentDetail {
  method: PaymentMethod;
  amount: number;
  bankName?: string;
  bankCode?: string;
  bankLogo?: string;
  accountNumber?: string;
  accountName?: string;
}

export type VoicePersonaId =
  | 'gentle_girl'
  | 'northern_standard'
  | 'deep_male'
  | 'stephen_chow'
  | 'kid_cheerful';

export interface InventoryItem {
  id: string;
  name: string;
  price: number;
  stock: number;
  imageUrl?: string;
  condition?: string;
  createdAt: string;
}

export interface Order {
  id: string;
  orderCode: string;
  customerName: string;
  phone: string;
  address: string;
  productName: string;
  productImage?: string;
  totalPrice: number;
  depositAmount: number;
  depositMethod: PaymentMethod;
  shippingFee: number;
  remainingAmount: number;
  remainingMethod: RemainingMethod;
  deliveryDate: string;
  bankId?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountOwner?: string;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
  warranty?: string;
  notes?: string;
  createdAt: string;
  status: 'paid' | 'partial' | 'pending';
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  lastProduct: string;
  lastOrderCode: string;
  lastOrderDate: string;
  totalSpent: number;
  totalDebt: number;
  orderCount: number;
}

export interface CalendarReminderRecord {
  id: string;
  orderId: string;
  orderCode: string;
  customerName: string;
  phone: string;
  productName: string;
  type: 'delivery' | 'warranty';
  targetDateIso: string;
  targetDateDisplay: string;
  title: string;
  description: string;
  location: string;
  syncStatus: 'pending' | 'synced' | 'error';
  googleEventId?: string;
  googleEventUrl?: string;
  lastError?: string;
  updatedAt: string;
}

export interface BankAccountSaved {
  bankId: string;
  bankName: string;
  accountNumber: string;
  accountOwner: string;
}

export interface MonitoredApp {
  packageName: string;
  name: string;
  category: 'social' | 'bank' | 'system' | 'business';
  isSystem: boolean;
  installed: boolean;
  selected: boolean;
  iconBase64?: string;
}

export interface NotificationItem {
  id: string;
  packageName: string;
  appName: string;
  sender: string;
  message: string;
  timestamp: string;
  readAloud: boolean;
}

export interface NotificationLogEntry {
  id: string;
  appName: string;
  content: string;
  time: string;
  logLine: string;
  timestampMs?: number;
  packageName?: string;
  sender?: string;
  message?: string;
  readAt?: string;
}

export interface AssistantPlaceCard {
  name: string;
  rating: string;
  reviews: string;
  status: string;
  address: string;
  image: string;
  phone?: string;
  website?: string;
  directionsQuery: string;
}

export interface AssistantShoppingItem {
  store: string;
  title: string;
  price: string;
  image: string;
  deepLink: string;
  fallbackWeb: string;
  badgeColor: string;
}

export interface VoiceOrderDraft {
  id: string;
  customerName: string;
  phone: string;
  address: string;
  productName: string;
  productImage?: string;
  totalPrice: number;
  depositAmount: number;
  depositExplicitNone?: boolean;
  depositMethod: PaymentMethod;
  remainingMethod: RemainingMethod;
  shippingFee: number;
  deliveryDate: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountOwner?: string;
  warranty?: string;
  notes?: string;
  missingFields: Array<'customerName' | 'productName' | 'totalPrice' | 'depositAmount'>;
}

export interface ParsedTransferAlert {
  id: string;
  source: 'bank' | 'zalo';
  senderRaw: string;
  customerName: string;
  phone?: string;
  address?: string;
  amount: number;
  bankName?: string;
  productHint?: string;
  noteContent: string;
  notificationId: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  music?: {
    title: string;
    artist: string;
    videoId?: string;
  };
  places?: Array<{
    title: string;
    uri: string;
  }>;
  placeCards?: AssistantPlaceCard[];
  shoppingItems?: AssistantShoppingItem[];
  embedType?: 'maps_search' | 'maps_directions' | 'shopping' | 'youtube';
  embedUrl?: string;
  embedDestination?: string;
  pendingMessage?: {
    contactName: string;
    phone?: string;
    channel: 'zalo' | 'messenger' | 'sms';
    text: string;
  };
  pendingCall?: {
    contactName: string;
    phone: string;
  };
  pendingOrderDraft?: VoiceOrderDraft;
  savedOrderSummary?: {
    orderId: string;
    orderCode: string;
    customerName: string;
    remainingAmount: number;
  };
  todayNotificationsSummary?: {
    items: NotificationItem[];
    totalBankIn: number;
  };
  matchingOrders?: Order[];
  pendingDeleteOrder?: {
    orderId: string;
    orderCode: string;
    customerName: string;
    productName: string;
  };
  webQuery?: string;
  actionSummary?: string;
  lotteryStations?: Array<{
    id: string;
    name: string;
    region?: string;
    regionLabel?: string;
    drawTime?: string;
  }>;
  lotteryResult?: LotteryResultPayload;
}

export type InvoiceTemplateId =
  | 'standard'
  | 'classic_table'
  | 'thermal_k80'
  | 'warranty_handover'
  | 'minimal_vip'
  | 'thermal_k58'
  | 'corporate_vat'
  | 'a5_compact'
  | 'shipping_cod_label'
  | 'deposit_receipt'
  | 'installment_ledger'
  | 'tech_service_ticket'
  | 'showroom_luxury'
  | 'modern_gradient'
  | 'factory_wholesale'
  | 'qr_banking_focus'
  | 'two_copy_carbon'
  | 'dark_monochrome'
  | 'gift_vip_care'
  | 'bilingual_en_vi';

export interface WifiPrinterDevice {
  name: string;
  ip: string;
  port: number;
  serviceType?: string;
}

export interface SavedWifiPrinter {
  id: string;
  name: string;
  ip: string;
  port: number;
  paperSize?: 'A4' | 'A5' | '58mm' | '80mm';
  mode?: 'escpos_tcp' | 'android_print_manager';
  isDefault?: boolean;
  lastTestedAt?: string;
  lastConnectedAt?: string;
}

export interface PocketDetectionState {
  supported: boolean;
  enabled: boolean;
  inPocket: boolean;
}

export interface LotteryPrizeEntry {
  label: string;
  numbers: string[];
}

export interface LotteryResultPayload {
  ok?: boolean;
  status: 'available' | 'not_drawn_yet' | 'source_unavailable' | 'station_not_found';
  isTodayResult?: boolean;
  station?: {
    id: string;
    name: string;
    region?: string;
    regionLabel?: string;
    drawTime?: string;
  };
  stationName?: string;
  region?: string;
  drawDate?: string;
  displayDate?: string;
  weekdayLabel?: string;
  latestAvailableDate?: string;
  prizes?: LotteryPrizeEntry[];
  sourceName?: string;
  sourceUrl?: string;
  message: string;
}

export interface WeatherState {
  city: string;
  tempC: number;
  condition: string;
  humidity: number;
  windKmh: number;
  willRainSoon: boolean;
  summary: string;
  checkedAt: string;
}

export interface GlobalErrorAlert {
  id: string;
  kind:
    | 'api_key_expired'
    | 'wifi_offline'
    | 'wifi_weak'
    | 'wifi_restored'
    | 'bluetooth_off'
    | 'printer_not_found'
    | 'mic_permission'
    | 'notif_permission'
    | 'jpg_failed'
    | 'habit_reminder'
    | 'ai_error';
  severity: 'warning' | 'error' | 'info' | 'success';
  errorCategory?: string;
  title: string;
  message: string;
  actions?: Array<{
    label: string;
    actionId: string;
    primary?: boolean;
  }>;
}

export interface LearnedHabits {
  topProduct: {
    name: string;
    count: number;
    typicalPrice: number;
  } | null;
  topDeliveryHour: {
    hour: number;
    count: number;
  } | null;
  commonDeposit: {
    amount: number;
    count: number;
  } | null;
  topCustomer: {
    name: string;
    phone: string;
    orderCount: number;
    totalSpent: number;
  } | null;
  updatedAt: string;
}

export interface GoogleUserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  signedInAt: string;
}

export interface LocalBackupFileEntry {
  fileName: string;
  path: string;
  dateKey: string; // YYYY-MM-DD
  ddmmyyyy: string; // DDMMYYYY
  isFirstOfMonth: boolean;
  updatedAt: string;
  sizeBytes: number;
  snapshotJson: string;
}

export interface AppSettings {
  ownerName: string;
  ownerPhone?: string;
  shopAddress?: string;
  shopLat?: number;
  shopLon?: number;
  shopAddressConfigured?: boolean;
  businessName: string;
  googleEmail: string;
  googlePasswordMasked: string;
  firebaseProjectId: string;
  firebaseSyncEnabled: boolean;
  driveBackupEnabled: boolean;
  autoBackupEnabled?: boolean;
  autoBackupHour?: number;
  lastBackupFileName?: string;
  lastBackupTime?: string;
  lastAutoBackupDate?: string;
  calendarWarrantySync: boolean;
  lastSyncedAt?: string;
  theme: ThemeId;
  assistantEnabled: boolean;
  assistantReadAloud: boolean;
  notificationReadMode?: NotificationReadMode;
  actionVoiceFeedback: boolean;
  buttonVoicePromptsEnabled?: boolean;
  readOrderBackAfterSave?: boolean;
  autoOrderFromBankEnabled?: boolean;
  proactiveNotifAssistantEnabled?: boolean;
  proactiveNotifGroups?: {
    bank_transfer: boolean;
    deposit_debt: boolean;
    customer_inquiry: boolean;
    delivery_warranty: boolean;
  };
  proactiveQuietHoursEnabled?: boolean;
  proactiveQuietStartHour?: number;
  proactiveQuietEndHour?: number;
  stormAlertEnabled?: boolean;
  historyRetentionMonths?: 1 | 2 | 3;
  apiSaverMode?: boolean;
  onlinePriorityMode?: 'prefer_online' | 'auto';
  preferredAiProvider?: string;
  wakeWordEnabled: boolean;
  customWakeWord?: string;
  backgroundAssistantEverywhere?: boolean;
  lockScreenAssistantEnabled?: boolean;
  micSensitivityBoostPercent?: number;
  noiseFilterMinDb?: number;
  shakeAndPowerFallbackEnabled?: boolean;
  lockScreenPermissionsDone?: boolean;
  tingSoundEnabled?: boolean;
  pocketDetectionEnabled?: boolean;
  antiSelfAudioEnabled?: boolean;
  assistantVolume: number;
  mediaVolume: number;
  voicePersona: VoicePersonaId;
  speechRate?: number;
  shareSpeechRateWithNotifications?: boolean;
  readNotificationsDuringDnd?: boolean;
  manualWeatherLocation?: string;
  downloadedVoices: VoicePersonaId[];
  hourlyAnnouncementHours: number[];
  weatherAlertEnabled: boolean;
  weatherRepeatMinutes: 15 | 30;
  businessLogoUrl: string;
  signatureImageUrl: string;
  defaultInvoiceTemplate?: InvoiceTemplateId;
  defaultWifiPrinter?: SavedWifiPrinter | null;
  wifiPrinters?: SavedWifiPrinter[];
  permissions: {
    notifications: boolean;
    microphone: boolean;
    background247: boolean;
    lockScreen: boolean;
    overlay?: boolean;
    batteryUnrestricted?: boolean;
    gps: boolean;
    gpsPermanentlyDenied?: boolean;
    installedApps: boolean;
    contactsAndSms: boolean;
  };
}

export type AiProviderType =
  | 'gemini'
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'anthropic'
  | 'custom';

export type ApiKeySlotStatus = 'active' | 'cooldown' | 'disabled' | 'error';

export type ApiRoutingMode = 'priority' | 'round_robin';

export interface ApiKeySlot {
  id: string;
  slotIndex: number;
  provider: AiProviderType;
  label: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  priority: number;
  enabled: boolean;
  status: ApiKeySlotStatus;
  cooldownUntil?: number;
  lastError?: string;
  lastErrorCode?: number;
  lastErrorAt?: number;
  lastUsedAt?: number;
  successCount?: number;
  failCount?: number;
}

export interface ApiKeyManagerConfig {
  routingMode: ApiRoutingMode;
  cooldownMinutes: number;
  roundRobinCursor: number;
  slots: ApiKeySlot[];
}

export type NotificationReadMode = 'all' | 'selected' | 'important' | 'off';

export interface ServiceApiKeys {
  gemini: string;
  openWeather: string;
  youtube: string;
  googleMaps: string;
}

