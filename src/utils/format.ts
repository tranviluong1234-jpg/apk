/**
 * Formats an integer amount into Vietnamese currency, e.g.:
 * 500000 -> "500.000 ₫"
 * 5000000 -> "5.000.000 ₫"
 */
export function formatVND(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('vi-VN')} ₫`;
}

/**
 * Formats raw numeric string for live input display without trailing currency symbol, e.g.
 * "5000000" -> "5.000.000"
 */
export function formatMoneyInput(raw: string | number): string {
  const digits = String(raw).replace(/[^\d]/g, '');
  if (!digits) return '';
  const num = parseInt(digits, 10);
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('vi-VN');
}

/**
 * Parses formatted money string back to integer VND:
 * "5.000.000 đ" -> 5000000
 */
export function parseMoneyInput(formatted: string): number {
  const digits = formatted.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeVNPhoneInput(raw: string): string {
  const noSpaces = raw.replace(/\s+/g, '');
  if (!noSpaces) return '';
  if (noSpaces === '+' || noSpaces === '+8') {
    return noSpaces;
  }
  if (noSpaces.startsWith('+84')) {
    const rest = noSpaces.slice(3).replace(/\D/g, '');
    return `+84${rest}`;
  }
  if (noSpaces.startsWith('0')) {
    const rest = noSpaces.slice(1).replace(/\D/g, '');
    return `+84${rest}`;
  }
  if (noSpaces.startsWith('84') && noSpaces.length >= 10) {
    const rest = noSpaces.slice(2).replace(/\D/g, '');
    return `+84${rest}`;
  }
  return noSpaces.replace(/[^\d+]/g, '');
}

export function normalizeVNPhone(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+84')) {
    return '0' + digits.slice(3);
  }
  if (digits.startsWith('84') && digits.length >= 10) {
    return '0' + digits.slice(2);
  }
  return digits;
}

export function isValidVNPhone(phone: string): boolean {
  const clean = phone.replace(/\s+/g, '');
  if (!clean) return false;
  return /^(0\d{9}|\+84\d{9}|84\d{9})$/.test(clean);
}

export function getZaloUrl(phone: string): string {
  const clean = normalizeVNPhone(phone).replace(/[^\d]/g, '');
  return `https://zalo.me/${clean}`;
}

export function getGoogleMapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

export function getGoogleCalendarWarrantyUrl(params: {
  customerName: string;
  phone: string;
  productName: string;
  deliveryDate: string;
  orderCode: string;
  warranty?: string;
}): string {
  const baseDate = params.deliveryDate
    ? new Date(
        /^\d{4}-\d{2}-\d{2}$/.test(params.deliveryDate)
          ? `${params.deliveryDate}T08:30:00`
          : params.deliveryDate
      )
    : new Date();
  const safeBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const reminderDate = new Date(safeBase);

  const w = (params.warranty || '').trim().toLowerCase();
  const ddmmyyyy = w.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  const yyyymmdd = w.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  const yearMatch = w.match(/(\d+)\s*năm/);
  const monthMatch = w.match(/(\d+)\s*tháng/);
  const dayMatch = w.match(/(\d+)\s*ngày/);

  if (yyyymmdd) {
    reminderDate.setFullYear(Number(yyyymmdd[1]), Number(yyyymmdd[2]) - 1, Number(yyyymmdd[3]));
  } else if (ddmmyyyy) {
    reminderDate.setFullYear(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1]));
  } else if (yearMatch) {
    reminderDate.setFullYear(reminderDate.getFullYear() + Number(yearMatch[1]));
  } else if (monthMatch) {
    reminderDate.setMonth(reminderDate.getMonth() + Number(monthMatch[1]));
  } else if (dayMatch) {
    reminderDate.setDate(reminderDate.getDate() + Number(dayMatch[1]));
  } else if (w) {
    reminderDate.setMonth(reminderDate.getMonth() + 12);
  }

  const y = reminderDate.getFullYear();
  const m = String(reminderDate.getMonth() + 1).padStart(2, '0');
  const d = String(reminderDate.getDate()).padStart(2, '0');
  const dateStr = `${y}${m}${d}`;
  const title = w
    ? `Bảo hành - ${params.customerName} (${params.productName})`
    : `Giao máy - ${params.customerName} (${params.productName})`;
  const details = `Đơn: #${params.orderCode}\nKhách hàng: ${params.customerName}\nSĐT/Zalo: ${params.phone}\nSản phẩm: ${params.productName}${params.warranty ? `\nBảo hành: ${params.warranty}` : ''}\nNhắc tự động từ VĨ LƯƠNG BUSINESS.`;
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${dateStr}/${dateStr}&details=${encodeURIComponent(details)}`;
}

export function downloadIcsWarranty(params: {
  customerName: string;
  phone: string;
  productName: string;
  deliveryDate: string;
  orderCode: string;
}) {
  const start = params.deliveryDate ? new Date(params.deliveryDate) : new Date();
  const reminderDate = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
  const y = reminderDate.getFullYear();
  const m = String(reminderDate.getMonth() + 1).padStart(2, '0');
  const d = String(reminderDate.getDate()).padStart(2, '0');
  const dt = `${y}${m}${d}T090000`;
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ViLuongBusiness//Warranty//VI',
    'BEGIN:VEVENT',
    `UID:${params.orderCode}@viluong.business`,
    `DTSTAMP:${dt}Z`,
    `DTSTART:${dt}`,
    `DTEND:${y}${m}${d}T093000`,
    `SUMMARY:Bảo hành ${params.productName} - ${params.customerName}`,
    `DESCRIPTION:SĐT/Zalo: ${params.phone} - Mã đơn: ${params.orderCode}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Nhắc chăm sóc bảo hành khách hàng',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bao-hanh-${params.orderCode}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

export function compressImageFileToDataUrl(
  file: File,
  maxDimension = 960,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Tệp ảnh rỗng'));
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) {
            resolve(rawDataUrl);
            return;
          }
          const scale = Math.min(1, maxDimension / Math.max(w, h));
          const targetW = Math.max(1, Math.round(w * scale));
          const targetH = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

