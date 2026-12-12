import { CalendarReminderRecord, Order } from '../types/app';
import { formatVND } from '../utils/format';
import { getGoogleAccessToken } from './googleAuth';

export const CALENDAR_REMINDERS_STORAGE_KEY = 'vl_calendar_reminders';

export interface CalendarSyncResult {
  ok: boolean;
  reason?: 'AUTH_REQUIRED' | 'NEEDS_CONFIRM' | 'ERROR';
  eventId?: string;
  eventUrl?: string;
  expiryDisplay?: string;
  message: string;
}

export interface BatchCalendarSyncResult {
  updatedAll: CalendarReminderRecord[];
  syncedCount: number;
  needsConfirmReminders: CalendarReminderRecord[];
  authRequired: boolean;
  errorMessage?: string;
  syncedSummaries: string[];
}

export function formatDateDDMMYYYY(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}/${m}/${y}`;
}

export function toIsoDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseOrderDeliveryDate(deliveryDate?: string): Date {
  const raw = (deliveryDate || '').trim();
  if (!raw) return new Date();

  const isoDateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    return new Date(Number(isoDateOnly[1]), Number(isoDateOnly[2]) - 1, Number(isoDateOnly[3]), 8, 30, 0);
  }

  const ddmmyyyy = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (ddmmyyyy) {
    return new Date(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1]), 8, 30, 0);
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 8, 30, 0);
  }

  return new Date();
}

/**
 * Parses explicit warranty dates ("08/12/2027", "2027-12-08", "15/12") OR
 * Vietnamese duration strings ("12 tháng", "6 tháng", "1 năm", "2 tuần", "15 ngày")
 * and computes the warranty reminder date from deliveryDate (defaults to +12 months).
 */
export function computeWarrantyExpiryDate(deliveryDate?: string, warrantyText?: string): Date {
  const safeBase = parseOrderDeliveryDate(deliveryDate);
  const expiry = new Date(safeBase);
  const raw = (warrantyText || '').trim();
  const lower = raw.toLowerCase();

  // 1. Explicit YYYY-MM-DD or YYYY/MM/DD
  const yyyymmdd = lower.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (yyyymmdd) {
    const y = Number(yyyymmdd[1]);
    const m = Number(yyyymmdd[2]);
    const d = Number(yyyymmdd[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(y, m - 1, d, 9, 0, 0);
    }
  }

  // 2. Explicit DD/MM/YYYY or DD-MM-YYYY
  const ddmmyyyy = lower.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (ddmmyyyy) {
    const d = Number(ddmmyyyy[1]);
    const m = Number(ddmmyyyy[2]);
    const y = Number(ddmmyyyy[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(y, m - 1, d, 9, 0, 0);
    }
  }

  // 3. Explicit DD/MM or DD-MM (without year) -> pick base year, or next year if already passed
  const ddmm = lower.match(/(?:^|\s)(\d{1,2})[\/\-](\d{1,2})(?:\s|$)/);
  if (ddmm) {
    const d = Number(ddmm[1]);
    const m = Number(ddmm[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const candidate = new Date(safeBase.getFullYear(), m - 1, d, 9, 0, 0);
      if (candidate.getTime() < safeBase.getTime()) {
        candidate.setFullYear(candidate.getFullYear() + 1);
      }
      return candidate;
    }
  }

  // 4. Relative duration ("1 năm", "12 tháng", "2 tuần", "15 ngày")
  const yearMatch = lower.match(/(\d+)\s*năm/);
  const monthMatch = lower.match(/(\d+)\s*tháng/);
  const weekMatch = lower.match(/(\d+)\s*tuần/);
  const dayMatch = lower.match(/(\d+)\s*ngày/);

  if (yearMatch) {
    expiry.setFullYear(expiry.getFullYear() + Number(yearMatch[1]));
  } else if (monthMatch) {
    expiry.setMonth(expiry.getMonth() + Number(monthMatch[1]));
  } else if (weekMatch) {
    expiry.setDate(expiry.getDate() + Number(weekMatch[1]) * 7);
  } else if (dayMatch) {
    expiry.setDate(expiry.getDate() + Number(dayMatch[1]));
  } else {
    expiry.setMonth(expiry.getMonth() + 12);
  }

  expiry.setHours(9, 0, 0, 0);
  return expiry;
}

export function hasOrderWarrantyReminder(order: Order): boolean {
  return Boolean(
    order.warranty?.trim() || order.notes?.toLowerCase().includes('bảo hành')
  );
}

export function loadCalendarReminders(): CalendarReminderRecord[] {
  try {
    const raw = localStorage.getItem(CALENDAR_REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CalendarReminderRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveCalendarReminders(records: CalendarReminderRecord[]): void {
  try {
    localStorage.setItem(CALENDAR_REMINDERS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota failure
  }
}

export function buildRemindersForOrder(
  order: Order,
  existingList: CalendarReminderRecord[] = []
): CalendarReminderRecord[] {
  const nowIso = new Date().toISOString();
  const baseDelivery = parseOrderDeliveryDate(order.deliveryDate || order.createdAt);
  const deliveryIso = toIsoDateString(baseDelivery);
  const deliveryDisplay = formatDateDDMMYYYY(baseDelivery);
  const location = order.address?.trim() || 'Bình Tân, TP. Hồ Chí Minh';

  const deliveryId = `${order.id}__delivery`;
  const existingDelivery = existingList.find((r) => r.id === deliveryId);

  const deliveryTitle = `Giao máy - ${order.customerName} - ${order.productName} (#${order.orderCode})`;
  const deliveryDescription = [
    `Mã đơn: #${order.orderCode}`,
    `Khách hàng: ${order.customerName} (${order.phone})`,
    order.address ? `Địa chỉ giao: ${order.address}` : '',
    `Máy: ${order.productName}`,
    `Giá máy: ${formatVND(order.totalPrice)}`,
    order.remainingAmount > 0
      ? `Khách còn phải trả: ${formatVND(order.remainingAmount)}`
      : 'Đã thanh toán đủ',
    order.warranty ? `Bảo hành: ${order.warranty}` : '',
    order.notes ? `Ghi chú: ${order.notes}` : '',
    'Tạo tự động bởi VĨ LƯƠNG BUSINESS.',
  ]
    .filter(Boolean)
    .join('\n');

  const deliveryUnchanged =
    existingDelivery &&
    existingDelivery.syncStatus === 'synced' &&
    existingDelivery.targetDateIso === deliveryIso &&
    existingDelivery.title === deliveryTitle &&
    existingDelivery.location === location;

  const deliveryRecord: CalendarReminderRecord = {
    id: deliveryId,
    orderId: order.id,
    orderCode: order.orderCode,
    customerName: order.customerName,
    phone: order.phone,
    productName: order.productName,
    type: 'delivery',
    targetDateIso: deliveryIso,
    targetDateDisplay: deliveryDisplay,
    title: deliveryTitle,
    description: deliveryDescription,
    location,
    syncStatus: deliveryUnchanged ? 'synced' : 'pending',
    googleEventId: existingDelivery?.googleEventId,
    googleEventUrl: existingDelivery?.googleEventUrl,
    lastError: deliveryUnchanged ? undefined : existingDelivery?.lastError,
    updatedAt: deliveryUnchanged ? existingDelivery.updatedAt : nowIso,
  };

  const result: CalendarReminderRecord[] = [deliveryRecord];

  if (hasOrderWarrantyReminder(order)) {
    const warrantyDate = computeWarrantyExpiryDate(
      order.deliveryDate || order.createdAt,
      order.warranty || order.notes
    );
    const warrantyIso = toIsoDateString(warrantyDate);
    const warrantyDisplay = formatDateDDMMYYYY(warrantyDate);
    const warrantyId = `${order.id}__warranty`;
    const existingWarranty = existingList.find((r) => r.id === warrantyId);

    const warrantyTitle = `Bảo hành - ${order.customerName} - ${order.productName} - ${warrantyDisplay}`;
    const warrantyDescription = [
      `Mã đơn: #${order.orderCode}`,
      `Khách hàng: ${order.customerName} (${order.phone})`,
      order.address ? `Địa chỉ: ${order.address}` : '',
      `Máy: ${order.productName}`,
      order.warranty ? `Thông tin bảo hành: ${order.warranty}` : 'Theo ghi chú đơn hàng',
      `Ngày giao máy: ${deliveryDisplay}`,
      order.notes ? `Ghi chú: ${order.notes}` : '',
      'Tạo tự động bởi VĨ LƯƠNG BUSINESS.',
    ]
      .filter(Boolean)
      .join('\n');

    const warrantyUnchanged =
      existingWarranty &&
      existingWarranty.syncStatus === 'synced' &&
      existingWarranty.targetDateIso === warrantyIso &&
      existingWarranty.title === warrantyTitle &&
      existingWarranty.location === location;

    const warrantyRecord: CalendarReminderRecord = {
      id: warrantyId,
      orderId: order.id,
      orderCode: order.orderCode,
      customerName: order.customerName,
      phone: order.phone,
      productName: order.productName,
      type: 'warranty',
      targetDateIso: warrantyIso,
      targetDateDisplay: warrantyDisplay,
      title: warrantyTitle,
      description: warrantyDescription,
      location,
      syncStatus: warrantyUnchanged ? 'synced' : 'pending',
      googleEventId: existingWarranty?.googleEventId,
      googleEventUrl: existingWarranty?.googleEventUrl,
      lastError: warrantyUnchanged ? undefined : existingWarranty?.lastError,
      updatedAt: warrantyUnchanged ? existingWarranty.updatedAt : nowIso,
    };

    result.push(warrantyRecord);
  }

  return result;
}

export function upsertOrderCalendarReminders(
  order: Order,
  currentList?: CalendarReminderRecord[]
): {
  allReminders: CalendarReminderRecord[];
  orderReminders: CalendarReminderRecord[];
} {
  const base = currentList ?? loadCalendarReminders();
  const nextForOrder = buildRemindersForOrder(order, base);
  const withoutOrder = base.filter((r) => r.orderId !== order.id);
  const allReminders = [...nextForOrder, ...withoutOrder];
  saveCalendarReminders(allReminders);
  return { allReminders, orderReminders: nextForOrder };
}

export function syncCalendarRemindersWithOrders(
  orders: Order[],
  currentList?: CalendarReminderRecord[]
): CalendarReminderRecord[] {
  const existing = currentList ?? loadCalendarReminders();
  const validOrderIds = new Set(orders.map((o) => o.id));
  const nextMap = new Map<string, CalendarReminderRecord>();

  // Preserve valid records first
  for (const rec of existing) {
    if (validOrderIds.has(rec.orderId)) {
      nextMap.set(rec.id, rec);
    }
  }

  // Ensure every order has up-to-date delivery + conditional warranty reminders
  for (const order of orders) {
    const built = buildRemindersForOrder(order, existing);
    const hasWarranty = hasOrderWarrantyReminder(order);
    if (!hasWarranty) {
      nextMap.delete(`${order.id}__warranty`);
    }
    for (const rec of built) {
      nextMap.set(rec.id, rec);
    }
  }

  const next = Array.from(nextMap.values()).sort((a, b) =>
    a.targetDateIso.localeCompare(b.targetDateIso)
  );
  saveCalendarReminders(next);
  return next;
}

export function removeOrderCalendarReminders(
  orderId: string,
  currentList?: CalendarReminderRecord[]
): CalendarReminderRecord[] {
  const base = currentList ?? loadCalendarReminders();
  const next = base.filter((r) => r.orderId !== orderId);
  saveCalendarReminders(next);
  return next;
}

export function buildGoogleCalendarPrefillUrl(reminder: CalendarReminderRecord): string {
  const compact = reminder.targetDateIso.replace(/-/g, '');
  const start = reminder.type === 'delivery' ? `${compact}T083000` : `${compact}T090000`;
  const end = reminder.type === 'delivery' ? `${compact}T090000` : `${compact}T093000`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
    reminder.title
  )}&dates=${start}/${end}&details=${encodeURIComponent(
    reminder.description
  )}&location=${encodeURIComponent(reminder.location)}`;
}

export async function syncReminderToGoogleCalendar(
  reminder: CalendarReminderRecord,
  options?: { allowPatchExisting?: boolean }
): Promise<CalendarSyncResult> {
  const token = getGoogleAccessToken();
  if (!token) {
    return {
      ok: false,
      reason: 'AUTH_REQUIRED',
      expiryDisplay: reminder.targetDateDisplay,
      message: 'Chưa đăng nhập Google để đồng bộ trực tiếp lên Google Lịch.',
    };
  }

  if (reminder.googleEventId && !options?.allowPatchExisting) {
    if (reminder.syncStatus === 'synced') {
      return {
        ok: true,
        eventId: reminder.googleEventId,
        eventUrl: reminder.googleEventUrl,
        expiryDisplay: reminder.targetDateDisplay,
        message: `Sự kiện "${reminder.title}" đã được đồng bộ trước đó.`,
      };
    }
    return {
      ok: false,
      reason: 'NEEDS_CONFIRM',
      eventId: reminder.googleEventId,
      eventUrl: reminder.googleEventUrl,
      expiryDisplay: reminder.targetDateDisplay,
      message: `Sự kiện "${reminder.title}" đã có trên Google Lịch, cần xác nhận trước khi cập nhật.`,
    };
  }

  const [yStr, mStr, dStr] = reminder.targetDateIso.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = Number(dStr);

  const startHour = reminder.type === 'delivery' ? 8 : 9;
  const startMin = reminder.type === 'delivery' ? 30 : 0;
  const endHour = reminder.type === 'delivery' ? 9 : 9;
  const endMin = reminder.type === 'delivery' ? 0 : 30;

  const startDate = new Date(y, m, d, startHour, startMin, 0, 0);
  const endDate = new Date(y, m, d, endHour, endMin, 0, 0);

  const payload = {
    summary: reminder.title,
    description: reminder.description,
    location: reminder.location || 'Bình Tân, TP. Hồ Chí Minh',
    start: {
      dateTime: startDate.toISOString(),
      timeZone: 'Asia/Ho_Chi_Minh',
    },
    end: {
      dateTime: endDate.toISOString(),
      timeZone: 'Asia/Ho_Chi_Minh',
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 0 },
        { method: 'popup', minutes: 60 },
        { method: 'popup', minutes: 1440 },
      ],
    },
  };

  const isPatch = Boolean(reminder.googleEventId && options?.allowPatchExisting);
  const endpoint = isPatch
    ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
        reminder.googleEventId!
      )}`
    : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  try {
    const res = await fetch(endpoint, {
      method: isPatch ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        reason: 'AUTH_REQUIRED',
        expiryDisplay: reminder.targetDateDisplay,
        message: 'Phiên Google Calendar đã hết hạn, vui lòng đăng nhập lại Google.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        reason: 'ERROR',
        expiryDisplay: reminder.targetDateDisplay,
        message: 'Không thể lưu sự kiện lên Google Lịch lúc này.',
      };
    }

    const data = (await res.json()) as { id?: string; htmlLink?: string };
    return {
      ok: true,
      eventId: data.id || reminder.googleEventId,
      eventUrl: data.htmlLink || reminder.googleEventUrl,
      expiryDisplay: reminder.targetDateDisplay,
      message:
        reminder.type === 'delivery'
          ? `Đã thêm lịch giao máy (${reminder.targetDateDisplay}) lên Google Lịch.`
          : `Đã thêm lịch bảo hành (${reminder.targetDateDisplay}) lên Google Lịch.`,
    };
  } catch {
    return {
      ok: false,
      reason: 'ERROR',
      expiryDisplay: reminder.targetDateDisplay,
      message: 'Lỗi kết nối khi đồng bộ lên Google Lịch.',
    };
  }
}

export async function syncRemindersBatch(
  targets: CalendarReminderRecord[],
  allReminders: CalendarReminderRecord[],
  options?: { allowPatchExisting?: boolean }
): Promise<BatchCalendarSyncResult> {
  const updatedMap = new Map<string, CalendarReminderRecord>(
    allReminders.map((r) => [r.id, r])
  );
  let syncedCount = 0;
  let authRequired = false;
  let errorMessage: string | undefined;
  const needsConfirmReminders: CalendarReminderRecord[] = [];
  const syncedSummaries: string[] = [];

  for (const target of targets) {
    const current = updatedMap.get(target.id) || target;
    if (current.syncStatus === 'synced' && !options?.allowPatchExisting) {
      continue;
    }

    const res = await syncReminderToGoogleCalendar(current, options);
    if (res.ok) {
      syncedCount += 1;
      syncedSummaries.push(
        `${current.type === 'delivery' ? 'Giao máy' : 'Bảo hành'} (${current.targetDateDisplay})`
      );
      updatedMap.set(current.id, {
        ...current,
        syncStatus: 'synced',
        googleEventId: res.eventId || current.googleEventId,
        googleEventUrl: res.eventUrl || current.googleEventUrl,
        lastError: undefined,
        updatedAt: new Date().toISOString(),
      });
    } else if (res.reason === 'NEEDS_CONFIRM') {
      needsConfirmReminders.push(current);
    } else if (res.reason === 'AUTH_REQUIRED') {
      authRequired = true;
      updatedMap.set(current.id, {
        ...current,
        syncStatus: 'pending',
        lastError: res.message,
      });
      break;
    } else {
      errorMessage = res.message;
      updatedMap.set(current.id, {
        ...current,
        syncStatus: 'error',
        lastError: res.message,
      });
    }
  }

  const updatedAll = Array.from(updatedMap.values()).sort((a, b) =>
    a.targetDateIso.localeCompare(b.targetDateIso)
  );
  saveCalendarReminders(updatedAll);

  return {
    updatedAll,
    syncedCount,
    needsConfirmReminders,
    authRequired,
    errorMessage,
    syncedSummaries,
  };
}

/**
 * Legacy helper kept compatible: creates/syncs the warranty event for an order.
 */
export async function createWarrantyCalendarEvent(order: Order): Promise<CalendarSyncResult> {
  const { orderReminders } = upsertOrderCalendarReminders(order);
  const warrantyRec =
    orderReminders.find((r) => r.type === 'warranty') || orderReminders[0];
  return syncReminderToGoogleCalendar(warrantyRec, { allowPatchExisting: true });
}

/**
 * Returns orders whose warranty expires today or within `withinDays` days.
 */
export function getExpiringWarranties(orders: Order[], withinDays = 3): Array<{
  order: Order;
  expiryDate: Date;
  expiryDisplay: string;
  daysLeft: number;
}> {
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const list: Array<{
    order: Order;
    expiryDate: Date;
    expiryDisplay: string;
    daysLeft: number;
  }> = [];

  for (const order of orders) {
    if (!hasOrderWarrantyReminder(order)) continue;
    const expiryDate = computeWarrantyExpiryDate(
      order.deliveryDate || order.createdAt,
      order.warranty || order.notes
    );
    const expMidnight = new Date(
      expiryDate.getFullYear(),
      expiryDate.getMonth(),
      expiryDate.getDate()
    ).getTime();
    const diffDays = Math.round((expMidnight - todayMidnight) / (24 * 60 * 60 * 1000));
    if (diffDays >= 0 && diffDays <= withinDays) {
      list.push({
        order,
        expiryDate,
        expiryDisplay: formatDateDDMMYYYY(expiryDate),
        daysLeft: diffDays,
      });
    }
  }

  return list;
}
