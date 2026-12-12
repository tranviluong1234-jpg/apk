import {
  AppSettings,
  BankAccountSaved,
  CalendarReminderRecord,
  ChatMessage,
  Customer,
  InventoryItem,
  LearnedHabits,
  LocalBackupFileEntry,
  MonitoredApp,
  NotificationItem,
  Order,
} from '../types/app';
import { getGoogleAccessToken } from './googleAuth';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

export const DEFAULT_DRIVE_FOLDER_NAME = 'ViLuongBUSINESS/Backup';
export const PHONE_BACKUP_DIR = '/Download/ViLuongBUSINESS/Backup/';
const LOCAL_BACKUP_ARCHIVE_KEY = 'vl_local_backup_files';

export interface LocalDatabaseSnapshot {
  app: string;
  version: string;
  exportedAt: string;
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  settings?: AppSettings;
  savedBank?: BankAccountSaved;
  monitoredApps?: MonitoredApp[];
  notifications?: NotificationItem[];
  chatMessages?: ChatMessage[];
  learnedHabits?: LearnedHabits | null;
  clearedHabitKeys?: string[];
  calendarReminders?: CalendarReminderRecord[];
}

export interface DriveBackupFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface DriveUploadResult {
  file: DriveBackupFile;
  folderId: string;
  folderName: string;
  overwritten: boolean;
}

export interface SmartBackupResult {
  fileName: string;
  ddmmyyyy: string;
  timeLabel: string;
  sizeBytes: number;
  overwrittenToday: boolean;
  driveUploaded: boolean;
  deletedDates: string[];
  totalRevenue: number;
}

function requireAccessToken(): string {
  const token = getGoogleAccessToken();
  if (!token) {
    throw new Error('AUTH_REQUIRED');
  }
  return token;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function formatBackupDateParts(date: Date = new Date()): {
  dd: string;
  mm: string;
  yyyy: string;
  ddmmyyyy: string;
  dateKey: string;
  displayDate: string;
  timeLabel: string;
  fileName: string;
  isFirstOfMonth: boolean;
} {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = String(date.getFullYear());
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ddmmyyyy = `${dd}${mm}${yyyy}`;
  return {
    dd,
    mm,
    yyyy,
    ddmmyyyy,
    dateKey: `${yyyy}-${mm}-${dd}`,
    displayDate: `${dd}/${mm}`,
    timeLabel: `${hh}:${min}`,
    fileName: `ViLuongBUSINESS backup ${ddmmyyyy}.json`,
    isFirstOfMonth: dd === '01',
  };
}

export function parseBackupDateFromFileName(fileName: string): {
  dateKey: string;
  ddmmyyyy: string;
  displayDate: string;
  isFirstOfMonth: boolean;
} | null {
  const m = fileName.match(/ViLuongBUSINESS\s+backup\s+(\d{2})(\d{2})(\d{4})\.json$/i);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  return {
    dateKey: `${yyyy}-${mm}-${dd}`,
    ddmmyyyy: `${dd}${mm}${yyyy}`,
    displayDate: `${dd}/${mm}`,
    isFirstOfMonth: dd === '01',
  };
}

export function collectLocalDatabase(): LocalDatabaseSnapshot {
  return {
    app: 'VĨ LƯƠNG BUSINESS',
    version: '1.0.0',
    exportedAt: new Date().toISOString(),
    orders: safeJsonParse<Order[]>(localStorage.getItem('vl_orders'), []),
    customers: safeJsonParse<Customer[]>(localStorage.getItem('vl_customers'), []),
    inventory: safeJsonParse<InventoryItem[]>(localStorage.getItem('vl_inventory'), []),
    settings: safeJsonParse<AppSettings | undefined>(localStorage.getItem('vl_settings'), undefined),
    savedBank: safeJsonParse<BankAccountSaved | undefined>(localStorage.getItem('vl_saved_bank'), undefined),
    monitoredApps: safeJsonParse<MonitoredApp[] | undefined>(localStorage.getItem('vl_monitored_apps'), undefined),
    notifications: safeJsonParse<NotificationItem[] | undefined>(localStorage.getItem('vl_notifications'), undefined),
    chatMessages: safeJsonParse<ChatMessage[] | undefined>(localStorage.getItem('vl_chat_messages'), undefined),
    learnedHabits: safeJsonParse<LearnedHabits | null | undefined>(localStorage.getItem('vl_learned_habits'), null),
    clearedHabitKeys: safeJsonParse<string[] | undefined>(localStorage.getItem('vl_cleared_habit_keys'), []),
    calendarReminders: safeJsonParse<CalendarReminderRecord[] | undefined>(
      localStorage.getItem('vl_calendar_reminders'),
      undefined
    ),
  };
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function serializeDatabaseToJson(snapshot: LocalDatabaseSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

export function serializeDatabaseToCsv(snapshot: LocalDatabaseSnapshot): string {
  const lines: string[] = [
    'LoaiDuLieu,MaHoacID,Ten,SDT,DiaChiHoacTinhTrang,SanPham,GiaTriVND,DaCocHoacTonKho,ConLai,HinhThucHoacNgay',
  ];

  snapshot.orders.forEach((o) => {
    lines.push(
      [
        'DON_HANG',
        o.orderCode,
        o.customerName,
        o.phone,
        o.address,
        o.productName,
        o.totalPrice,
        o.depositAmount,
        o.remainingAmount,
        `${o.depositMethod === 'transfer' ? o.bankName || 'Chuyển khoản' : 'Tiền mặt'} | ${o.deliveryDate}`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  snapshot.customers.forEach((c) => {
    lines.push(
      [
        'KHACH_HANG',
        c.id,
        c.name,
        c.phone,
        c.address,
        c.lastProduct,
        c.totalSpent,
        c.orderCount,
        c.totalDebt,
        c.lastOrderDate,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  snapshot.inventory.forEach((i) => {
    lines.push(
      [
        'KHO_MAY',
        i.id,
        i.name,
        '',
        i.condition || '',
        i.name,
        i.price,
        i.stock,
        0,
        i.createdAt,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  return '\uFEFF' + lines.join('\r\n');
}

export function downloadLocalExport(format: 'json' | 'csv'): { fileName: string; snapshot: LocalDatabaseSnapshot } {
  const snapshot = collectLocalDatabase();
  const parts = formatBackupDateParts();
  const fileName =
    format === 'json'
      ? parts.fileName
      : `ViLuongBUSINESS backup ${parts.ddmmyyyy}.csv`;
  const content = format === 'json' ? serializeDatabaseToJson(snapshot) : serializeDatabaseToCsv(snapshot);
  const mimeType = format === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8';

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);

  return { fileName, snapshot };
}

export function downloadBackupEntryToDisk(entry: LocalBackupFileEntry): void {
  const blob = new Blob([entry.snapshotJson], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = entry.fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Local phone /Download/ViLuongBUSINESS/Backup/ vault management (zero trash files, overwrites same-day file).
 */
export function getLocalBackupFiles(): LocalBackupFileEntry[] {
  const list = safeJsonParse<LocalBackupFileEntry[]>(localStorage.getItem(LOCAL_BACKUP_ARCHIVE_KEY), []);
  return [...list].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

function saveLocalBackupFiles(entries: LocalBackupFileEntry[]): void {
  const list = [...entries];
  while (list.length > 0) {
    try {
      localStorage.setItem(LOCAL_BACKUP_ARCHIVE_KEY, JSON.stringify(list));
      return;
    } catch {
      // If localStorage is near quota (e.g. many machine photos), keep most recent entries
      if (list.length === 1) {
        return;
      }
      list.pop();
    }
  }
}

export function upsertAndPruneLocalBackup(
  snapshot: LocalDatabaseSnapshot,
  date: Date = new Date()
): {
  entry: LocalBackupFileEntry;
  overwrittenToday: boolean;
  deletedDates: string[];
} {
  const parts = formatBackupDateParts(date);
  const jsonText = serializeDatabaseToJson(snapshot);
  const sizeBytes = new Blob([jsonText]).size;

  const existing = getLocalBackupFiles();
  const overwrittenToday = existing.some((f) => f.fileName === parts.fileName);

  const newEntry: LocalBackupFileEntry = {
    fileName: parts.fileName,
    path: `${PHONE_BACKUP_DIR}${parts.fileName}`,
    dateKey: parts.dateKey,
    ddmmyyyy: parts.ddmmyyyy,
    isFirstOfMonth: parts.isFirstOfMonth,
    updatedAt: date.toISOString(),
    sizeBytes,
    snapshotJson: jsonText,
  };

  // Deduplicate exact same-day / same-filename entry cleanly (NO (1).json or copy.json)
  const merged = [
    newEntry,
    ...existing.filter((f) => f.fileName !== parts.fileName && f.dateKey !== parts.dateKey),
  ].sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  // Retention rule: keep max 7 most recent + 1st of month (DD === '01')
  const keptTop7 = new Set(merged.slice(0, 7).map((f) => f.fileName));
  const firstOfMonthOutsideTop7 = merged.find(
    (f) => f.isFirstOfMonth && !keptTop7.has(f.fileName)
  );
  if (firstOfMonthOutsideTop7) {
    keptTop7.add(firstOfMonthOutsideTop7.fileName);
  }

  const kept: LocalBackupFileEntry[] = [];
  const deletedDates: string[] = [];
  for (const item of merged) {
    if (keptTop7.has(item.fileName)) {
      kept.push(item);
    } else {
      const dd = item.ddmmyyyy.slice(0, 2);
      const mm = item.ddmmyyyy.slice(2, 4);
      deletedDates.push(`${dd}/${mm}`);
    }
  }

  saveLocalBackupFiles(kept);
  return { entry: newEntry, overwrittenToday, deletedDates };
}

async function driveFetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (response.status === 401) {
    throw new Error('AUTH_REQUIRED');
  }
  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`Google Drive API lỗi (${response.status}): ${errBody || response.statusText}`);
  }
  if (response.status === 204) {
    return {} as T;
  }
  return (await response.json()) as T;
}

async function ensureSingleDriveFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<{ id: string; name: string }> {
  const cleanName = name.trim();
  const parentClause = parentId ? ` and '${escapeDriveQueryValue(parentId)}' in parents` : '';
  const query = `name = '${escapeDriveQueryValue(cleanName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`;

  const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&fields=files(id,name)&spaces=drive`;
  const existing = await driveFetchJson<{ files?: Array<{ id: string; name: string }> }>(searchUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (existing.files && existing.files.length > 0) {
    return existing.files[0];
  }

  const metadata: Record<string, unknown> = {
    name: cleanName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  return await driveFetchJson<{ id: string; name: string }>(DRIVE_FILES_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });
}

/**
 * Resolves folder paths like "ViLuongBUSINESS/Backup" into nested Google Drive folder IDs.
 */
export async function ensureBackupFolder(
  folderPath: string = DEFAULT_DRIVE_FOLDER_NAME
): Promise<{ id: string; name: string }> {
  const token = requireAccessToken();
  const segments = folderPath
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    segments.push('ViLuongBUSINESS', 'Backup');
  }

  let parentId: string | undefined;
  let currentFolder = { id: '', name: segments[0] };
  for (const seg of segments) {
    currentFolder = await ensureSingleDriveFolder(token, seg, parentId);
    parentId = currentFolder.id;
  }

  return {
    id: currentFolder.id,
    name: segments.join('/'),
  };
}

export async function listDriveBackups(
  folderName: string = DEFAULT_DRIVE_FOLDER_NAME
): Promise<{ folderId: string; folderName: string; files: DriveBackupFile[] }> {
  const token = requireAccessToken();
  const folder = await ensureBackupFolder(folderName);
  const query = `'${escapeDriveQueryValue(folder.id)}' in parents and trashed = false`;
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(query)}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`;

  const res = await driveFetchJson<{ files?: DriveBackupFile[] }>(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  let files = res.files ?? [];

  // Fallback: also inspect legacy folder "VĨ LƯƠNG BUSINESS Backups" if main folder is empty on first restore
  if (files.length === 0 && folderName === DEFAULT_DRIVE_FOLDER_NAME) {
    try {
      const legacyFolder = await ensureSingleDriveFolder(token, 'VĨ LƯƠNG BUSINESS Backups');
      const legacyQ = `'${escapeDriveQueryValue(legacyFolder.id)}' in parents and trashed = false`;
      const legacyUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(legacyQ)}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`;
      const legacyRes = await driveFetchJson<{ files?: DriveBackupFile[] }>(legacyUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (legacyRes.files && legacyRes.files.length > 0) {
        files = legacyRes.files;
      }
    } catch {
      // Ignore legacy lookup errors
    }
  }

  return {
    folderId: folder.id,
    folderName: folder.name,
    files,
  };
}

export async function uploadBackupToDrive(options: {
  folderName?: string;
  format: 'json' | 'csv';
  customFileName?: string;
  overwriteFileId?: string;
}): Promise<DriveUploadResult> {
  const token = requireAccessToken();
  const folder = await ensureBackupFolder(options.folderName || DEFAULT_DRIVE_FOLDER_NAME);
  const snapshot = collectLocalDatabase();

  const content =
    options.format === 'json'
      ? serializeDatabaseToJson(snapshot)
      : serializeDatabaseToCsv(snapshot);
  const contentType = options.format === 'json' ? 'application/json' : 'text/csv';

  const parts = formatBackupDateParts();
  const targetFileName =
    options.customFileName?.trim() ||
    (options.format === 'json'
      ? parts.fileName
      : `ViLuongBUSINESS backup ${parts.ddmmyyyy}.csv`);

  // Check if canonical same-day file already exists when no explicit overwriteFileId was passed
  let overwriteId = options.overwriteFileId;
  if (!overwriteId && options.format === 'json') {
    const existingList = await listDriveBackups(options.folderName || DEFAULT_DRIVE_FOLDER_NAME);
    const sameDay = existingList.files.find(
      (f) => f.name.toLowerCase() === targetFileName.toLowerCase()
    );
    if (sameDay) {
      overwriteId = sameDay.id;
    }
  }

  if (overwriteId) {
    const updateUrl = `${DRIVE_UPLOAD_API}/${encodeURIComponent(overwriteId)}?uploadType=media&fields=id,name,mimeType,size,modifiedTime,webViewLink`;
    const updated = await driveFetchJson<DriveBackupFile>(updateUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType,
      },
      body: content,
    });
    return {
      file: updated,
      folderId: folder.id,
      folderName: folder.name,
      overwritten: true,
    };
  }

  const metadata = {
    name: targetFileName,
    parents: [folder.id],
    mimeType: contentType,
  };

  const boundary = `viluong_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${contentType}; charset=UTF-8`,
    '',
    content,
    `--${boundary}--`,
  ].join('\r\n');

  const uploadUrl = `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink`;
  const created = await driveFetchJson<DriveBackupFile>(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  return {
    file: created,
    folderId: folder.id,
    folderName: folder.name,
    overwritten: false,
  };
}

/**
 * Prunes Drive files inside ViLuongBUSINESS/Backup to max 7 recent + 1 first-of-month file.
 */
async function pruneOldDriveBackups(folderName: string = DEFAULT_DRIVE_FOLDER_NAME): Promise<string[]> {
  const token = getGoogleAccessToken();
  if (!token) return [];
  const { files } = await listDriveBackups(folderName);
  const dated = files
    .map((f) => ({
      file: f,
      parsed: parseBackupDateFromFileName(f.name),
    }))
    .filter((x) => x.parsed !== null) as Array<{
      file: DriveBackupFile;
      parsed: NonNullable<ReturnType<typeof parseBackupDateFromFileName>>;
    }>;

  dated.sort((a, b) => b.parsed.dateKey.localeCompare(a.parsed.dateKey));

  const keptIds = new Set(dated.slice(0, 7).map((d) => d.file.id));
  const extraFirstOfMonth = dated.find(
    (d) => d.parsed.isFirstOfMonth && !keptIds.has(d.file.id)
  );
  if (extraFirstOfMonth) keptIds.add(extraFirstOfMonth.file.id);

  const deletedDates: string[] = [];
  for (const item of dated) {
    if (!keptIds.has(item.file.id)) {
      try {
        await deleteDriveBackup(item.file.id);
        deletedDates.push(item.parsed.displayDate);
      } catch {
        // Ignore single delete failures
      }
    }
  }
  return deletedDates;
}

/**
 * Unified Smart Backup:
 * - Names file: ViLuongBUSINESS backup DDMMYYYY.json
 * - Same-day backup ALWAYS overwrites existing file (zero trash (1).json / copy.json)
 * - Keeps max 7 recent + 1 first-of-month file; auto-deletes older files
 * - Saves to local phone archive (/Download/ViLuongBUSINESS/Backup/) + uploads to Google Drive if signed in
 */
export async function runSmartBackup(options?: {
  uploadToDrive?: boolean;
  triggerFileDownload?: boolean;
}): Promise<SmartBackupResult> {
  const now = new Date();
  const parts = formatBackupDateParts(now);
  const snapshot = collectLocalDatabase();
  const totalRevenue = snapshot.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);

  const localRes = upsertAndPruneLocalBackup(snapshot, now);
  const deletedSet = new Set<string>(localRes.deletedDates);

  let driveUploaded = false;
  let overwrittenToday = localRes.overwrittenToday;

  if (options?.uploadToDrive !== false && getGoogleAccessToken()) {
    try {
      const uploadRes = await uploadBackupToDrive({
        folderName: DEFAULT_DRIVE_FOLDER_NAME,
        format: 'json',
        customFileName: parts.fileName,
      });
      driveUploaded = true;
      if (uploadRes.overwritten) overwrittenToday = true;

      const driveDeleted = await pruneOldDriveBackups(DEFAULT_DRIVE_FOLDER_NAME);
      driveDeleted.forEach((d) => deletedSet.add(d));
    } catch {
      // Keep local backup intact even if Drive upload failed/offline
    }
  }

  if (options?.triggerFileDownload) {
    downloadBackupEntryToDisk(localRes.entry);
  }

  return {
    fileName: parts.fileName,
    ddmmyyyy: parts.ddmmyyyy,
    timeLabel: parts.timeLabel,
    sizeBytes: localRes.entry.sizeBytes,
    overwrittenToday,
    driveUploaded,
    deletedDates: Array.from(deletedSet),
    totalRevenue,
  };
}

export function parseBackupSnapshotText(rawText: string): LocalDatabaseSnapshot {
  let parsed: Partial<LocalDatabaseSnapshot>;
  try {
    parsed = JSON.parse(rawText) as Partial<LocalDatabaseSnapshot>;
  } catch {
    throw new Error('Chỉ có thể khôi phục trực tiếp từ file sao lưu định dạng JSON hợp lệ.');
  }

  if (
    !Array.isArray(parsed.orders) &&
    !Array.isArray(parsed.customers) &&
    !Array.isArray(parsed.inventory)
  ) {
    throw new Error('File JSON không đúng cấu trúc dữ liệu VĨ LƯƠNG BUSINESS.');
  }

  return {
    app: parsed.app || 'VĨ LƯƠNG BUSINESS',
    version: parsed.version || '1.0.0',
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    customers: Array.isArray(parsed.customers) ? parsed.customers : [],
    inventory: Array.isArray(parsed.inventory) ? parsed.inventory : [],
    settings: parsed.settings,
    savedBank: parsed.savedBank,
    monitoredApps: Array.isArray(parsed.monitoredApps) ? parsed.monitoredApps : undefined,
    notifications: Array.isArray(parsed.notifications) ? parsed.notifications : undefined,
    chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages : undefined,
    learnedHabits: parsed.learnedHabits !== undefined ? parsed.learnedHabits : undefined,
    clearedHabitKeys: Array.isArray(parsed.clearedHabitKeys) ? parsed.clearedHabitKeys : undefined,
    calendarReminders: Array.isArray(parsed.calendarReminders) ? parsed.calendarReminders : undefined,
  };
}

export async function fetchDriveBackupPayload(fileId: string): Promise<LocalDatabaseSnapshot> {
  const token = requireAccessToken();
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 401) {
    throw new Error('AUTH_REQUIRED');
  }
  if (!response.ok) {
    throw new Error(`Không thể tải file sao lưu (${response.status}).`);
  }

  const rawText = await response.text();
  return parseBackupSnapshotText(rawText);
}

export function overwriteLocalDatabase(snapshot: LocalDatabaseSnapshot): LocalDatabaseSnapshot {
  localStorage.setItem('vl_orders', JSON.stringify(snapshot.orders));
  localStorage.setItem('vl_customers', JSON.stringify(snapshot.customers));
  localStorage.setItem('vl_inventory', JSON.stringify(snapshot.inventory));
  if (snapshot.settings) {
    localStorage.setItem('vl_settings', JSON.stringify(snapshot.settings));
  }
  if (snapshot.savedBank) {
    localStorage.setItem('vl_saved_bank', JSON.stringify(snapshot.savedBank));
  }
  if (snapshot.monitoredApps) {
    localStorage.setItem('vl_monitored_apps', JSON.stringify(snapshot.monitoredApps));
  }
  if (snapshot.notifications) {
    localStorage.setItem('vl_notifications', JSON.stringify(snapshot.notifications));
  }
  if (snapshot.chatMessages) {
    localStorage.setItem('vl_chat_messages', JSON.stringify(snapshot.chatMessages));
  }
  if (snapshot.learnedHabits) {
    localStorage.setItem('vl_learned_habits', JSON.stringify(snapshot.learnedHabits));
  }
  if (snapshot.clearedHabitKeys) {
    localStorage.setItem('vl_cleared_habit_keys', JSON.stringify(snapshot.clearedHabitKeys));
  }
  if (snapshot.calendarReminders) {
    localStorage.setItem('vl_calendar_reminders', JSON.stringify(snapshot.calendarReminders));
  }
  return snapshot;
}

export async function restoreFromGoogleDrive(fileId: string): Promise<LocalDatabaseSnapshot> {
  const payload = await fetchDriveBackupPayload(fileId);
  return overwriteLocalDatabase(payload);
}

export async function deleteDriveBackup(fileId: string): Promise<void> {
  const token = requireAccessToken();
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`;
  await driveFetchJson<unknown>(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}
