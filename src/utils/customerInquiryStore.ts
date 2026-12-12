import { Customer } from '../types/app';

export interface CustomerInquiryRecord {
  id: string;
  sender: string;
  appName: string;
  packageName?: string;
  message: string;
  detectedProduct: string;
  receivedAt: string;
  status: 'open' | 'pending' | 'converted';
  matchedCustomerId?: string;
  matchedCustomerName?: string;
}

const STORAGE_KEY = 'vl_customer_inquiries_v1';
const MAX_INQUIRIES = 40;

function norm(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MESSAGING_PACKAGE_HINTS = [
  'com.zing.zalo',
  'com.facebook.orca',
  'com.facebook.mlite',
  'com.facebook.katana',
  'org.telegram.messenger',
  'com.whatsapp',
  'com.viber.voip',
  'com.ss.android.ugc.trill',
  'com.zhiliaoapp.musically',
  'com.shopee.vn',
  'com.google.android.apps.messaging',
  'com.android.mms',
  'com.samsung.android.messaging',
];

const MESSAGING_APP_NAME_HINTS = [
  'zalo',
  'messenger',
  'facebook',
  'telegram',
  'whatsapp',
  'viber',
  'tiktok',
  'shopee',
  'tin nhan',
  'sms',
];

const INQUIRY_INTENT_PATTERNS = [
  /\bgia\s*(the\s*nao|sao|bao\s*nhieu|bn|nhieu|bnhiu|ni[eê]m\s*yet|ca|ban)\b/,
  /\bbao\s*nhieu\s*(tien|1\s*cai|mot\s*cai|1\s*bo|mot\s*bo|vay|a|anh|shop|em)?\b/,
  /\bbn\s*(tien|vay|shop|a)?\b/,
  /\bcon\s*hang\b/,
  /\bcon\s*may\b/,
  /\bmuon\s*(mua|dat|lay|chot|xem\s*may)\b/,
  /\bdat\s*(hang|may|mua|don)\b/,
  /\bcho\s*(hoi|em\s*hoi|minh\s*hoi|anh\s*hoi|bao\s*gia|xin\s*gia)\b/,
  /\bxin\s*gia\b/,
  /\bbao\s*gia\b/,
  /\btu\s*van\b/,
  /\bship\s*(khong|ko|k|bao\s*nhieu|ve)\b/,
  /\bchot\s*(cai|con|may|bo|don)\b/,
];

const PRODUCT_EXTRACTION_KEYWORDS = [
  'máy may công nghiệp',
  'máy may da',
  'máy may giày',
  'máy may',
  'máy vắt sổ',
  'máy kansai',
  'máy trụ',
  'máy lạng da',
  'máy chặt thủy lực',
  'máy chặt da',
  'máy chặt',
  'máy dập nút',
  'máy dập quai',
  'máy dập',
  'máy ép nhiệt',
  'máy ép đế',
  'máy ép',
  'máy bôi keo',
  'máy dán keo',
  'máy đánh cạnh',
  'máy sơn cạnh',
  'máy đục lỗ',
  'máy tán đinh',
  'máy in nhiệt',
  'máy in hóa đơn',
  'máy in tem',
  'máy in',
  'mô tơ',
  'motor',
  'chân vịt',
  'kim may',
  'dây nịt',
  'thắt lưng',
  'ba lô',
  'túi xách',
  'giày da',
  'máy',
];

export function isMessagingNotification(appName?: string, packageName?: string): boolean {
  const pkg = String(packageName || '').toLowerCase().trim();
  if (pkg && MESSAGING_PACKAGE_HINTS.some((p) => pkg === p || pkg.startsWith(`${p}.`))) {
    return true;
  }
  const appNorm = norm(appName || '');
  return Boolean(appNorm && MESSAGING_APP_NAME_HINTS.some((h) => appNorm.includes(h)));
}

export function extractInquiryProduct(message: string): string {
  const raw = String(message || '').trim();
  const normalized = norm(raw);
  if (!normalized) return 'sản phẩm';

  for (const kw of PRODUCT_EXTRACTION_KEYWORDS) {
    const kwNorm = norm(kw);
    const idx = normalized.indexOf(kwNorm);
    if (idx >= 0) {
      // Capture keyword plus up to 2 short alphanumeric model tokens (e.g. "máy may juki 8700")
      const after = normalized.slice(idx + kwNorm.length).trim().split(' ');
      const stopWords = new Set([
        'gia', 'bao', 'nhieu', 'the', 'nao', 'sao', 'bn', 'con', 'hang', 'khong',
        'ko', 'k', 'vay', 'a', 'anh', 'shop', 'em', 'oi', 'cho', 'xin', 'tu', 'van',
      ]);
      const modelTokens: string[] = [];
      for (const tok of after) {
        if (!tok || stopWords.has(tok)) break;
        if (/^[a-z0-9]{1,12}$/.test(tok)) {
          modelTokens.push(tok);
          if (modelTokens.length >= 2) break;
        } else {
          break;
        }
      }
      return modelTokens.length > 0 ? `${kw} ${modelTokens.join(' ')}`.trim() : kw;
    }
  }
  return 'sản phẩm';
}

export function detectCustomerInquiry(params: {
  sender: string;
  message: string;
  appName: string;
  packageName?: string;
}): { detectedProduct: string; followUpPrompt: string } | null {
  if (!isMessagingNotification(params.appName, params.packageName)) return null;
  const sender = String(params.sender || '').trim();
  const message = String(params.message || '').trim();
  if (!message || message.length < 4) return null;

  const lower = norm(message);
  // Ignore automated OTP / bank balance alerts
  if (/\b(otp|ma xac thuc|so du|bien dong|gd:|tk |tai khoan)\b/.test(lower)) {
    return null;
  }
  const matchesIntent = INQUIRY_INTENT_PATTERNS.some((re) => re.test(lower));
  if (!matchesIntent) return null;

  const detectedProduct = extractInquiryProduct(message);
  const senderPart =
    sender && norm(sender) !== 'thong bao' && norm(sender) !== norm(params.appName)
      ? ` ${sender}`
      : '';
  const followUpPrompt = `Anh Lương ơi, có khách${senderPart} hỏi giá ${detectedProduct}. Anh đã chốt với khách chưa? Nếu chốt rồi, em có thể giúp anh tạo đơn ngay.`;
  return { detectedProduct, followUpPrompt };
}

export function loadCustomerInquiries(): CustomerInquiryRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomerInquiryRecord[]) : [];
  } catch {
    return [];
  }
}

function saveCustomerInquiries(items: CustomerInquiryRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_INQUIRIES)));
  } catch {
    // Ignore storage quota error
  }
}

export function recordCustomerInquiry(params: {
  sender: string;
  appName: string;
  packageName?: string;
  message: string;
  detectedProduct: string;
}): CustomerInquiryRecord {
  const existing = loadCustomerInquiries();
  const nowIso = new Date().toISOString();
  const senderNorm = norm(params.sender);
  const msgNorm = norm(params.message);

  // Dedupe exact same sender + message recorded within the last 60 seconds
  const dup = existing.find(
    (item) =>
      norm(item.sender) === senderNorm &&
      norm(item.message) === msgNorm &&
      Date.now() - new Date(item.receivedAt).getTime() < 60_000
  );
  if (dup) return dup;

  const created: CustomerInquiryRecord = {
    id: `inq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sender: params.sender.trim() || 'Khách nhắn tin',
    appName: params.appName.trim() || 'Tin nhắn',
    packageName: params.packageName,
    message: params.message.trim(),
    detectedProduct: params.detectedProduct.trim() || 'sản phẩm',
    receivedAt: nowIso,
    status: 'open',
  };
  saveCustomerInquiries([created, ...existing]);
  return created;
}

export function getLatestActiveInquiry(includePending = true): CustomerInquiryRecord | null {
  const list = loadCustomerInquiries();
  return (
    list.find((item) => item.status === 'open') ||
    (includePending ? list.find((item) => item.status === 'pending') || null : null)
  );
}

export function findInquiryByCustomerName(nameQuery: string): CustomerInquiryRecord | null {
  const q = norm(nameQuery);
  if (!q) return null;
  const list = loadCustomerInquiries();
  return (
    list.find((item) => {
      const s = norm(item.sender);
      const m = norm(item.matchedCustomerName || '');
      return (s && (s === q || s.includes(q) || q.includes(s))) || (m && (m === q || m.includes(q)));
    }) || null
  );
}

export function updateCustomerInquiryStatus(
  id: string,
  status: CustomerInquiryRecord['status'],
  matched?: { id?: string; name?: string }
): void {
  const list = loadCustomerInquiries();
  const next = list.map((item) =>
    item.id === id
      ? {
          ...item,
          status,
          matchedCustomerId: matched?.id ?? item.matchedCustomerId,
          matchedCustomerName: matched?.name ?? item.matchedCustomerName,
        }
      : item
  );
  saveCustomerInquiries(next);
}

export function matchCustomersByName(
  nameQuery: string,
  customers: Customer[]
): { exact: Customer[]; partial: Customer[] } {
  const q = norm(nameQuery).replace(/^(anh|chi|chu|co|em|khach|khach hang)\s+/i, '').trim();
  if (!q || q.length < 2) return { exact: [], partial: [] };
  const exact: Customer[] = [];
  const partial: Customer[] = [];
  for (const c of customers) {
    const cn = norm(c.name).replace(/^(anh|chi|chu|co|em)\s+/i, '').trim();
    if (!cn) continue;
    if (cn === q) {
      exact.push(c);
    } else if (cn.includes(q) || q.includes(cn)) {
      partial.push(c);
    }
  }
  return { exact, partial };
}
