import { AppSettings, Customer, NotificationItem } from '../types/app';

export type ProactiveNotifGroup =
  | 'bank_transfer'
  | 'deposit_debt'
  | 'customer_inquiry'
  | 'delivery_warranty';

export type ProactiveNotifSourceType =
  | 'bank'
  | 'zalo'
  | 'messenger'
  | 'sms'
  | 'call'
  | 'other';

export type ProactiveNotifStatus =
  | 'pending'
  | 'saved_for_later'
  | 'deferred'
  | 'ordered'
  | 'reminded'
  | 'dismissed';

export interface ProactiveNotifExtracted {
  customerName?: string;
  phone?: string;
  amount?: number;
  bankName?: string;
  productName?: string;
  deliveryDate?: string;
  notes: string;
}

export interface ProactiveNotifSuggestion {
  id: string;
  notificationId: string;
  fingerprint: string;
  group: ProactiveNotifGroup;
  sourceType: ProactiveNotifSourceType;
  paymentVerified: boolean;
  appName: string;
  packageName: string;
  sender: string;
  rawMessage: string;
  receivedAt: string;
  timestampMs: number;
  speechPrompt: string;
  shortSummary: string;
  status: ProactiveNotifStatus;
  deferReason?: string;
  spokenAt?: string;
  extracted: ProactiveNotifExtracted;
}

export const PROACTIVE_NOTIF_STORAGE_KEY = 'vl_proactive_notifs_v1';
const MAX_PROACTIVE_ITEMS = 120;

export const PROACTIVE_GROUP_LABELS: Record<ProactiveNotifGroup, string> = {
  bank_transfer: 'Ngân hàng & Chuyển khoản',
  deposit_debt: 'Đặt cọc & Công nợ',
  customer_inquiry: 'Khách hỏi mua & Báo giá',
  delivery_warranty: 'Giao máy & Sửa chữa / Bảo hành',
};

function normalizeAsciiLower(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildNotificationFingerprint(item: {
  packageName?: string;
  appName?: string;
  sender?: string;
  message?: string;
}): string {
  const pkg = normalizeAsciiLower(item.packageName || item.appName || '');
  const sender = normalizeAsciiLower(item.sender || '');
  const msg = normalizeAsciiLower(item.message || '');
  return `${pkg}|${sender}|${msg}`.slice(0, 260);
}

export function formatProactiveMoneySpeech(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  if (amount >= 1_000_000) {
    const tr = Math.floor(amount / 1_000_000);
    const rem = Math.round((amount % 1_000_000) / 100_000);
    if (rem > 0) {
      return `${tr} triệu ${rem} trăm nghìn đồng`;
    }
    return `${tr} triệu đồng`;
  }
  if (amount >= 1_000) {
    return `${Math.round(amount / 1_000)} nghìn đồng`;
  }
  return `${Math.round(amount)} đồng`;
}

export function isWithinProactiveQuietHours(
  settings: Pick<
    AppSettings,
    'proactiveQuietHoursEnabled' | 'proactiveQuietStartHour' | 'proactiveQuietEndHour'
  >,
  nowDate: Date = new Date()
): boolean {
  if (!settings.proactiveQuietHoursEnabled) return false;
  const start =
    typeof settings.proactiveQuietStartHour === 'number'
      ? ((settings.proactiveQuietStartHour % 24) + 24) % 24
      : 22;
  const end =
    typeof settings.proactiveQuietEndHour === 'number'
      ? ((settings.proactiveQuietEndHour % 24) + 24) % 24
      : 7;
  if (start === end) return false;
  const hour = nowDate.getHours();
  if (start < end) {
    return hour >= start && hour < end;
  }
  return hour >= start || hour < end;
}

const KNOWN_PRODUCT_HINTS: Array<{ regex: RegExp; label: string }> = [
  { regex: /may may tru|may tru|cao boi/i, label: 'máy may trụ' },
  { regex: /may may/i, label: 'máy may' },
  { regex: /may vat so/i, label: 'máy vắt sổ' },
  { regex: /may chat da|may chat/i, label: 'máy chặt' },
  { regex: /may go mui|may go giay|may go/i, label: 'máy gò' },
  { regex: /may ep logo|may ep nhiet|may ep/i, label: 'máy ép' },
  { regex: /may lang da|may lang/i, label: 'máy lạng da' },
  { regex: /tui xach/i, label: 'máy làm túi xách' },
  { regex: /ba lo|balo/i, label: 'máy may ba lô' },
];

function extractProductHint(normText: string): string | undefined {
  for (const hint of KNOWN_PRODUCT_HINTS) {
    if (hint.regex.test(normText)) {
      return hint.label;
    }
  }
  return undefined;
}

function extractMoneyAmount(rawMessage: string): number | undefined {
  const cleaned = rawMessage || '';
  const mFull = cleaned.match(
    /(?:\+\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:vnd|vnđ|đ|đồng|dong|trieu|triệu|tr|củ|cu|k|nghin|nghìn|ngan|ngàn)\b/i
  );
  if (!mFull) return undefined;
  const numToken = mFull[1];
  const fullLower = normalizeAsciiLower(mFull[0]);

  if (/(trieu|tr\b|cu\b)/.test(fullLower)) {
    const val = Number.parseFloat(numToken.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 1_000_000) : undefined;
  }
  if (/(nghin|ngan|\bk\b)/.test(fullLower)) {
    const val = Number.parseFloat(numToken.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? Math.round(val * 1_000) : undefined;
  }
  const digits = numToken.replace(/[.,]/g, '');
  const parsed = Number.parseInt(digits, 10);
  if (Number.isFinite(parsed) && parsed >= 10_000) {
    return parsed;
  }
  return undefined;
}

export function classifyNotificationSource(
  appName: string,
  packageName: string,
  sender = ''
): ProactiveNotifSourceType {
  const pkg = normalizeAsciiLower(packageName);
  const app = normalizeAsciiLower(appName);
  const combined = `${pkg} ${app}`;

  // ZaloPay is an e-wallet/payment app, whereas Zalo chat (com.zing.zalo) is strictly messaging
  if (pkg === 'com.zing.zalo' || (combined.includes('zalo') && !combined.includes('zalopay'))) {
    return 'zalo';
  }
  if (pkg.includes('facebook.orca') || combined.includes('messenger')) {
    return 'messenger';
  }
  if (
    pkg.includes('dialer') ||
    pkg.includes('telecom') ||
    combined.includes('cuoc goi') ||
    combined.includes('missed call')
  ) {
    return 'call';
  }
  if (
    pkg.includes('acb') ||
    pkg.includes('vietcombank') ||
    pkg.includes('vcbf') ||
    pkg.includes('mbmobile') ||
    pkg.includes('mbbank') ||
    pkg.includes('techcombank') ||
    pkg.includes('bidv') ||
    pkg.includes('vietinbank') ||
    pkg.includes('tpbank') ||
    pkg.includes('vpbank') ||
    pkg.includes('sacombank') ||
    pkg.includes('agribank') ||
    pkg.includes('momo') ||
    pkg.includes('zalopay') ||
    /\b(acb|vietcombank|vcb|mbbank|mb bank|techcombank|bidv|vietinbank|tpbank|vpbank|sacombank|agribank|momo|zalopay)\b/.test(
      app
    )
  ) {
    return 'bank';
  }
  if (pkg.includes('messaging') || pkg.includes('mms') || /\bsms\b|tin nhan/.test(combined)) {
    const senderNorm = normalizeAsciiLower(sender);
    if (
      /\b(acb|vcb|vietcombank|mbbank|mb|techcombank|bidv|vietinbank|tpbank|vpbank|sacombank|agribank)\b/.test(
        senderNorm
      )
    ) {
      return 'bank';
    }
    return 'sms';
  }
  return 'other';
}

function detectBankLabel(appName: string, packageName: string, normAll: string): string | undefined {
  const combined = `${normalizeAsciiLower(appName)} ${normalizeAsciiLower(packageName)} ${normAll}`;
  if (/\bacb\b|mobile\.acb/.test(combined)) return 'ACB';
  if (/\bvcb\b|vietcombank/.test(combined)) return 'Vietcombank';
  if (/\bmb\b|mbbank|mbmobile/.test(combined)) return 'MB Bank';
  if (/techcombank|\btcb\b/.test(combined)) return 'Techcombank';
  if (/\bbidv\b/.test(combined)) return 'BIDV';
  if (/vietinbank|\bctg\b/.test(combined)) return 'VietinBank';
  if (/\btpbank\b/.test(combined)) return 'TPBank';
  if (/\bvpbank\b/.test(combined)) return 'VPBank';
  if (/sacombank/.test(combined)) return 'Sacombank';
  if (/agribank/.test(combined)) return 'Agribank';
  if (/\bmomo\b/.test(combined)) return 'MoMo';
  if (/zalopay/.test(combined)) return 'ZaloPay';
  return undefined;
}

function isGenericSystemSender(sender: string): boolean {
  const s = normalizeAsciiLower(sender);
  if (!s) return true;
  return (
    /^(bien dong so du|thong bao giao dich|thong bao|ngan hang|acb|vcb|vietcombank|mb bank|mbbank|techcombank|bidv|vietinbank|tpbank|vpbank|momo|tin nhan|sms|he thong|system)$/.test(
      s
    ) || s.length < 2
  );
}

function extractCustomerNameCandidate(
  item: NotificationItem,
  customers: Customer[],
  normAll: string
): { name?: string; phone?: string } {
  // 1. Match saved shop customers first
  const phoneMatch = item.message.match(/(?:\+?84|0)(?:3|5|7|8|9)\d{8}\b/);
  const matchedCustomer = customers.find((c) => {
    const cNorm = normalizeAsciiLower(c.name);
    if (cNorm.length >= 3 && normAll.includes(cNorm)) return true;
    if (phoneMatch && c.phone && c.phone.replace(/\D/g, '').endsWith(phoneMatch[0].slice(-8))) {
      return true;
    }
    return false;
  });
  if (matchedCustomer) {
    return {
      name: matchedCustomer.name,
      phone: matchedCustomer.phone || phoneMatch?.[0],
    };
  }

  // 2. Parse honorific pattern inside message (e.g. "Anh A chuyển khoản", "Chị Lan hẹn...")
  const inlineHonorific = item.message.match(
    /\b((?:Anh|Chị|Chi|Cô|Co|Chú|Chu|Bác|Bac|Em)\s+[A-ZÀ-ỸĐ][a-zà-ỹđA-ZÀ-ỸĐ]{0,18}(?:\s+[A-ZÀ-ỸĐ][a-zà-ỹđ]{0,18})?)\b/
  );
  if (inlineHonorific?.[1]) {
    const candidate = inlineHonorific[1].trim();
    const candNorm = normalizeAsciiLower(candidate);
    if (
      candNorm !== 'anh luong' &&
      candNorm !== 'tran vi luong' &&
      !/(chuyen khoan|chuyen tien|dat coc|gui coc|lay may|nhan tin)/.test(candNorm)
    ) {
      return { name: candidate, phone: phoneMatch?.[0] };
    }
  }

  // 3. Fallback to non-generic notification sender
  const cleanSender = (item.sender || '').trim();
  if (!isGenericSystemSender(cleanSender)) {
    return { name: cleanSender, phone: phoneMatch?.[0] };
  }

  return { name: undefined, phone: phoneMatch?.[0] };
}

function isIgnoredNonBusinessNotification(
  item: NotificationItem,
  normAll: string,
  normMsg: string
): boolean {
  // Ignore empty or very short noise
  if (normMsg.length < 4) return true;

  // Ignore OTP / security verification / ads / vouchers / system telemetry / battery alerts
  const noiseRegex =
    /\b(ma otp|otp\b|ma xac thuc|xac minh tai khoan|quang cao|khuyen mai|sieu sale|flash sale|san sale|voucher|ma giam gia|uu dai mo the|tin qc|quang cao|pin yeu|cap nhat phan mem|cap nhat he thong|bo nho day|sao luu hoan tat|thoi tiet hom nay)\b/;
  if (noiseRegex.test(normAll)) {
    return true;
  }

  // Ignore promotional tags in sender or message like [QC], (QC), Shopee Xu, Lazada Mall voucher
  if (/\[(qc|ad|promo)\]|\((qc|ad)\)/i.test(`${item.sender} ${item.message}`)) {
    return true;
  }

  // Ignore outgoing utility bills or card promo offers
  if (/(nap tien dien thoai|thanh toan hoa don dien|cuoc vien thong|gia han goi cuoc)/.test(normMsg)) {
    return true;
  }

  // Ignore trivial personal chat messages unless business signal exists
  if (/(ve an com|ngu ngon|chuc mung sinh nhat|happy birthday)/.test(normMsg)) {
    return true;
  }

  return false;
}

export function analyzeNotificationForProactivePrompt(
  item: NotificationItem,
  customers: Customer[],
  settings: Pick<
    AppSettings,
    | 'proactiveNotifAssistantEnabled'
    | 'proactiveNotifGroups'
  >,
  existingSuggestions: ProactiveNotifSuggestion[] = []
): ProactiveNotifSuggestion | null {
  if (settings.proactiveNotifAssistantEnabled === false) {
    return null;
  }

  const fingerprint = buildNotificationFingerprint(item);
  if (
    existingSuggestions.some(
      (s) => s.notificationId === item.id || (fingerprint.length > 8 && s.fingerprint === fingerprint)
    )
  ) {
    return null;
  }

  const normMsg = normalizeAsciiLower(item.message || '');
  const normSender = normalizeAsciiLower(item.sender || '');
  const normApp = normalizeAsciiLower(item.appName || '');
  const normPkg = normalizeAsciiLower(item.packageName || '');
  const normAll = `${normApp} ${normPkg} ${normSender} ${normMsg}`;

  if (isIgnoredNonBusinessNotification(item, normAll, normMsg)) {
    return null;
  }

  const sourceType = classifyNotificationSource(item.appName, item.packageName, item.sender);
  const bankLabel = detectBankLabel(item.appName, item.packageName, normAll);
  const amount = extractMoneyAmount(item.message);
  const productHint = extractProductHint(normAll);
  const customerMatch = extractCustomerNameCandidate(item, customers, normAll);
  const appDisplay = (item.appName || '').trim() || bankLabel || 'ứng dụng';
  const cleanNotes = `[${appDisplay}${item.sender ? ` - ${item.sender}` : ''} lúc ${new Date(
    item.timestamp || Date.now()
  ).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}] ${item.message}`.trim();

  // 1. Verified Bank transfer detection — Zalo/Messenger chat NEVER qualifies as verified bank payment!
  const looksLikeVerifiedBankTransfer =
    sourceType === 'bank' &&
    typeof amount === 'number' &&
    amount >= 50_000 &&
    /(chuyen khoan|bien dong so du|ghi co|nhan duoc|tk\s*\d+|\+\s*\d|so du)/.test(normAll) &&
    !/(-\s*\d|tru tien|rut tien atm|phi thuong nien|phi dich vu)/.test(normMsg);

  if (looksLikeVerifiedBankTransfer && typeof amount === 'number') {
    const group: ProactiveNotifGroup = 'bank_transfer';
    if (settings.proactiveNotifGroups && settings.proactiveNotifGroups[group] === false) {
      return null;
    }

    const bankDisplay = bankLabel || appDisplay;
    const amountSpeech = formatProactiveMoneySpeech(amount);
    const hasDepositKeyword = /(dat coc|tien coc|\bcoc\b)/.test(normMsg);
    const hasPaymentKeyword = /(thanh toan|tra not|tra no|chuyen tien mua)/.test(normMsg);

    const whoPart = customerMatch.name
      ? `${customerMatch.name} vừa chuyển`
      : 'Có giao dịch chuyển khoản';
    const contentHint = hasDepositKeyword
      ? `, nội dung có vẻ là tiền cọc${productHint ? ` ${productHint}` : ''}`
      : hasPaymentKeyword
        ? `, nội dung liên quan thanh toán${productHint ? ` ${productHint}` : ''}`
        : productHint
          ? `, có nhắc tới ${productHint}`
          : '';

    const speechPrompt = `Anh Lương ơi, ngân hàng ${bankDisplay} vừa báo nhận tiền. ${whoPart} ${amountSpeech}${contentHint}. Anh có muốn tạo đơn hàng hoặc lưu vào lịch sử làm sau không ạ?`;

    return {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      notificationId: item.id,
      fingerprint,
      group,
      sourceType: 'bank',
      paymentVerified: true,
      appName: appDisplay,
      packageName: item.packageName || '',
      sender: item.sender || bankDisplay,
      rawMessage: item.message,
      receivedAt: item.timestamp || new Date().toISOString(),
      timestampMs: Date.now(),
      speechPrompt,
      shortSummary: `${bankDisplay} (Đã xác nhận tiền vào): ${customerMatch.name || 'Khách'} +${amount.toLocaleString('vi-VN')}đ${productHint ? ` (${productHint})` : ''}`,
      status: 'pending',
      extracted: {
        customerName: customerMatch.name,
        phone: customerMatch.phone,
        amount,
        bankName: bankDisplay,
        productName: productHint ? productHint.charAt(0).toUpperCase() + productHint.slice(1) : undefined,
        notes: cleanNotes,
      },
    };
  }

  // 2. Deposit promise / confirmed order / Zalo deposit chat (NEVER verified as bank payment) / debt payment
  const isDepositOrOrderConfirm =
    /(lay may|chot lay|chot don|dat may|dat hang|chuyen coc|dat coc|gui coc|da chuyen khoan|chuyen khoan|mai anh chuyen|mai em chuyen|chieu chuyen|tra not|thanh toan not|cong no|con no)/.test(
      normMsg
    );
  if (isDepositOrOrderConfirm) {
    const group: ProactiveNotifGroup = 'deposit_debt';
    if (settings.proactiveNotifGroups && settings.proactiveNotifGroups[group] === false) {
      return null;
    }

    const isTomorrow = /(ngay mai|\bmai\b)/.test(normMsg);
    const isDebt = /(tra not|thanh toan not|cong no|con no)/.test(normMsg);
    const isZaloChat = sourceType === 'zalo';
    const customerLabel = customerMatch.name ? ` ${customerMatch.name}` : '';
    const productPhrase = productHint || 'máy';
    const amountSpeech = typeof amount === 'number' && amount >= 50_000 ? ` ${formatProactiveMoneySpeech(amount)}` : '';

    const speechPrompt = isDebt
      ? `Anh Lương ơi, có tin nhắn từ${customerLabel || ` khách trên ${appDisplay}`} về việc thanh toán công nợ còn lại. Anh có muốn mở tạo đơn hoặc lưu vào lịch sử để nhắc làm sau không ạ?`
      : isZaloChat
        ? `Anh Lương ơi, khách${customerLabel} nhắn Zalo báo đặt cọc${amountSpeech}${productHint ? ` ${productHint}` : ''}, chưa có thông báo tiền vào ngân hàng. Anh có muốn tạo đơn luôn hay lưu vào lịch sử làm sau không ạ?`
        : `Anh Lương ơi, có khách${customerLabel} nhắn trên ${appDisplay} xác nhận lấy ${productPhrase} và hẹn chuyển tiền cọc${isTomorrow ? ' vào ngày mai' : ''}. Anh có muốn tạo đơn luôn hay lưu vào lịch sử làm sau không ạ?`;

    const tomorrowIso = isTomorrow
      ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
      : undefined;

    return {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      notificationId: item.id,
      fingerprint,
      group,
      sourceType,
      paymentVerified: false,
      appName: appDisplay,
      packageName: item.packageName || '',
      sender: item.sender || 'Khách hàng',
      rawMessage: item.message,
      receivedAt: item.timestamp || new Date().toISOString(),
      timestampMs: Date.now(),
      speechPrompt,
      shortSummary: `${appDisplay}${isZaloChat ? ' (Tin nhắn · Chưa xác nhận CK ngân hàng)' : ''}: ${customerMatch.name || item.sender || 'Khách'} ${isDebt ? 'hẹn trả công nợ' : `báo cọc${amount ? ` ${amount.toLocaleString('vi-VN')}đ` : ''} ${productPhrase}`}`,
      status: 'pending',
      extracted: {
        customerName: customerMatch.name,
        phone: customerMatch.phone,
        amount,
        productName: productHint ? productHint.charAt(0).toUpperCase() + productHint.slice(1) : undefined,
        deliveryDate: tomorrowIso,
        notes: cleanNotes,
      },
    };
  }

  // 3. Delivery schedule / Repair & Warranty
  const isWarrantyOrRepair =
    /(bao hanh|sua chua|sua may|hu may|may hu|khong chay|keu to|bi loi|loi ky thuat|thay kim|canh may)/.test(
      normMsg
    );
  const isDeliverySchedule =
    /(giao may|lich giao|khi nao giao|bao gio giao|hen giao|nhan may|ship may|gui hang)/.test(
      normMsg
    );

  if (isWarrantyOrRepair || isDeliverySchedule) {
    const group: ProactiveNotifGroup = 'delivery_warranty';
    if (settings.proactiveNotifGroups && settings.proactiveNotifGroups[group] === false) {
      return null;
    }

    const whoLabel = customerMatch.name ? `${customerMatch.name} trên ${appDisplay}` : appDisplay;
    const topicLabel = isWarrantyOrRepair ? 'yêu cầu sửa chữa, bảo hành' : 'lịch giao máy';
    const speechPrompt = `Anh Lương ơi, có tin nhắn từ ${whoLabel} liên quan ${topicLabel}${productHint ? ` (${productHint})` : ''}. Anh có muốn lưu nhắc nhở theo dõi không ạ?`;

    return {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      notificationId: item.id,
      fingerprint,
      group,
      sourceType,
      paymentVerified: false,
      appName: appDisplay,
      packageName: item.packageName || '',
      sender: item.sender || 'Khách hàng',
      rawMessage: item.message,
      receivedAt: item.timestamp || new Date().toISOString(),
      timestampMs: Date.now(),
      speechPrompt,
      shortSummary: `${appDisplay}: ${customerMatch.name || item.sender || 'Khách'} — ${isWarrantyOrRepair ? 'Sửa chữa / Bảo hành' : 'Lịch giao máy'}`,
      status: 'pending',
      extracted: {
        customerName: customerMatch.name,
        phone: customerMatch.phone,
        productName: productHint ? productHint.charAt(0).toUpperCase() + productHint.slice(1) : undefined,
        notes: cleanNotes,
      },
    };
  }

  // 4. Customer product / price inquiry
  const isInquiry =
    /(gia bao nhieu|bao nhieu tien|bao gia|hoi gia|hoi mua|muon mua|tu van|con hang|co ban|loai nao|ban may|may bao nhieu)/.test(
      normMsg
    ) && (Boolean(productHint) || /(may|hang|san pham|gia|mua|ban)/.test(normMsg));

  if (isInquiry) {
    const group: ProactiveNotifGroup = 'customer_inquiry';
    if (settings.proactiveNotifGroups && settings.proactiveNotifGroups[group] === false) {
      return null;
    }

    const customerPart = customerMatch.name ? ` (${customerMatch.name})` : '';
    const productPart = productHint || 'sản phẩm';
    const speechPrompt = `Anh Lương ơi, có khách${customerPart} nhắn trên ${appDisplay} hỏi giá ${productPart}. Anh có muốn mở thông báo gốc để báo giá hoặc lưu vào lịch sử làm sau không ạ?`;

    return {
      id: `pro-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      notificationId: item.id,
      fingerprint,
      group,
      sourceType,
      paymentVerified: false,
      appName: appDisplay,
      packageName: item.packageName || '',
      sender: item.sender || 'Khách hỏi mua',
      rawMessage: item.message,
      receivedAt: item.timestamp || new Date().toISOString(),
      timestampMs: Date.now(),
      speechPrompt,
      shortSummary: `${appDisplay}: ${customerMatch.name || item.sender || 'Khách'} hỏi mua ${productPart}`,
      status: 'pending',
      extracted: {
        customerName: customerMatch.name,
        phone: customerMatch.phone,
        productName: productHint ? productHint.charAt(0).toUpperCase() + productHint.slice(1) : undefined,
        notes: cleanNotes,
      },
    };
  }

  return null;
}

export function getPendingStartupWorkTasks(
  items: ProactiveNotifSuggestion[]
): ProactiveNotifSuggestion[] {
  return [...items]
    .filter((s) => s.status === 'saved_for_later' || s.status === 'deferred')
    .sort((a, b) => b.timestampMs - a.timestampMs);
}

export function loadProactiveSuggestions(): ProactiveNotifSuggestion[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PROACTIVE_NOTIF_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_PROACTIVE_ITEMS).map((s: ProactiveNotifSuggestion) => ({
      ...s,
      sourceType:
        s.sourceType || classifyNotificationSource(s.appName || '', s.packageName || '', s.sender || ''),
      paymentVerified:
        typeof s.paymentVerified === 'boolean'
          ? s.paymentVerified
          : s.group === 'bank_transfer' && s.sourceType !== 'zalo',
    }));
  } catch {
    return [];
  }
}

export function saveProactiveSuggestions(items: ProactiveNotifSuggestion[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      PROACTIVE_NOTIF_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_PROACTIVE_ITEMS))
    );
  } catch {
    // Ignore storage quota failure
  }
}
