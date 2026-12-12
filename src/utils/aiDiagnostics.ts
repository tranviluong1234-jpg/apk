import { isNativeAndroid } from './capacitorBridge';

export type AiErrorCategory =
  | 'offline'
  | 'missing_key'
  | 'auth_invalid'
  | 'quota_exceeded'
  | 'not_found'
  | 'server_error'
  | 'timeout'
  | 'cors_ssl_dns'
  | 'unreachable'
  | 'invalid_request'
  | 'unknown';

export interface ClassifiedAiError {
  category: AiErrorCategory;
  httpStatus: number;
  retryable: boolean;
  shortLabel: string;
  userMessage: string;
  actionHint: string;
  technicalReason?: string;
}

export interface AiDiagnosticEntry {
  id: string;
  timestamp: string;
  provider: string;
  model?: string;
  endpoint: string;
  httpStatus: number;
  category: AiErrorCategory;
  latencyMs: number;
  attempt: number;
  ok: boolean;
  message: string;
}

const MAX_DIAGNOSTIC_ENTRIES = 35;
const diagnosticLog: AiDiagnosticEntry[] = [];
const diagnosticListeners = new Set<(entries: AiDiagnosticEntry[]) => void>();

/**
 * Strips any potential API key, bearer token, or secret parameter before storing/displaying logs.
 */
export function sanitizeEndpointOrMessage(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/([?&](?:key|api_key|apikey|token|access_token)=)[^&\s]+/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1***')
    .replace(/\bAIza[0-9A-Za-z\-_]{12,}\b/g, 'AIza***')
    .replace(
      /\b(sk-[a-zA-Z0-9\-_]{10,}|gsk_[a-zA-Z0-9\-_]{10,}|hf_[a-zA-Z0-9\-_]{10,})\b/g,
      (_, match: string) => `${match.slice(0, 3)}***`
    )
    .slice(0, 360);
}

export function getApiBaseUrl(): string {
  const envBase = (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || ''
  ).trim();
  return envBase.replace(/\/+$/, '');
}

export function resolveApiUrl(apiPath: string): string {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const base = getApiBaseUrl();
  if (base) {
    return `${base}${normalizedPath}`;
  }
  return normalizedPath;
}

export function logAiDiagnostic(
  entry: Omit<AiDiagnosticEntry, 'id' | 'timestamp' | 'endpoint' | 'message'> & {
    endpoint: string;
    message: string;
  }
): AiDiagnosticEntry {
  const clean: AiDiagnosticEntry = {
    ...entry,
    id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    endpoint: sanitizeEndpointOrMessage(entry.endpoint),
    message: sanitizeEndpointOrMessage(entry.message),
  };
  diagnosticLog.unshift(clean);
  if (diagnosticLog.length > MAX_DIAGNOSTIC_ENTRIES) {
    diagnosticLog.length = MAX_DIAGNOSTIC_ENTRIES;
  }
  const snapshot = [...diagnosticLog];
  diagnosticListeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {
      // Ignore subscriber error
    }
  });
  return clean;
}

export function getAiDiagnostics(): AiDiagnosticEntry[] {
  return [...diagnosticLog];
}

export function clearAiDiagnostics(): void {
  diagnosticLog.length = 0;
  diagnosticListeners.forEach((cb) => {
    try {
      cb([]);
    } catch {
      // Ignore
    }
  });
}

export function subscribeAiDiagnostics(cb: (entries: AiDiagnosticEntry[]) => void): () => void {
  diagnosticListeners.add(cb);
  cb([...diagnosticLog]);
  return () => {
    diagnosticListeners.delete(cb);
  };
}

export function classifyAiError(params: {
  statusCode?: number;
  rawCode?: string;
  message?: string;
  errorName?: string;
  networkConnected?: boolean;
  endpoint?: string;
}): ClassifiedAiError {
  const status = Number(params.statusCode || 0);
  const rawCode = String(params.rawCode || '').toUpperCase();
  const safeMsg = sanitizeEndpointOrMessage(String(params.message || ''));
  const lower = `${rawCode.toLowerCase()} ${safeMsg.toLowerCase()}`;
  const errName = String(params.errorName || '');
  const endpoint = params.endpoint || '';

  if (params.networkConnected === false || rawCode === 'OFFLINE') {
    return {
      category: 'offline',
      httpStatus: 0,
      retryable: false,
      shortLabel: 'Không có Internet',
      userMessage: 'Thiết bị đang không có kết nối Internet. Vui lòng bật Wi-Fi hoặc 4G/5G.',
      actionHint: 'Kiểm tra kết nối mạng trên điện thoại.',
      technicalReason: safeMsg || 'network.connected = false',
    };
  }

  if (rawCode === 'NO_API_KEY' || rawCode === 'MISSING_KEY' || lower.includes('chưa cấu hình') || lower.includes('chưa có api key')) {
    return {
      category: 'missing_key',
      httpStatus: status || 401,
      retryable: false,
      shortLabel: 'Chưa cấu hình API Key',
      userMessage: isNativeAndroid()
        ? 'Điện thoại vẫn có mạng nhưng ứng dụng chưa có API Key AI. Vui lòng vào Cài đặt để nhập Gemini API Key hoặc key dự phòng.'
        : 'Máy chủ vẫn có mạng nhưng chưa cấu hình API Key AI (GEMINI_API_KEY). Vui lòng nhập API Key trong Cài đặt hoặc Secrets.',
      actionHint: 'Mở Cài đặt > Quản lý API Key để nhập key.',
      technicalReason: safeMsg || 'NO_API_KEY',
    };
  }

  if (
    status === 408 ||
    status === 504 ||
    errName === 'AbortError' ||
    errName === 'TimeoutError' ||
    rawCode === 'TIMEOUT' ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted')
  ) {
    return {
      category: 'timeout',
      httpStatus: status || 408,
      retryable: true,
      shortLabel: 'Hết thời gian phản hồi (Timeout)',
      userMessage: 'Yêu cầu gửi tới máy chủ AI bị quá thời gian phản hồi (Timeout). Mạng chậm hoặc máy chủ AI đang xử lý lâu.',
      actionHint: 'Bấm "Thử lại" sau vài giây.',
      technicalReason: safeMsg || 'Request timed out',
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    rawCode === 'API_KEY_INVALID' ||
    rawCode === 'AUTH_INVALID' ||
    rawCode === 'PERMISSION_DENIED' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('api key expired') ||
    lower.includes('incorrect api key') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('permission_denied') ||
    lower.includes('authentication failed')
  ) {
    return {
      category: 'auth_invalid',
      httpStatus: status || 401,
      retryable: false,
      shortLabel: `API Key không hợp lệ (${status || 401})`,
      userMessage: `API Key AI không hợp lệ, đã hết hạn hoặc bị từ chối quyền truy cập (HTTP ${status || 401}). Thiết bị vẫn có Internet bình thường.`,
      actionHint: 'Vào Cài đặt để kiểm tra hoặc thay bằng API Key mới.',
      technicalReason: safeMsg || `HTTP ${status || 401}`,
    };
  }

  if (
    status === 429 ||
    status === 402 ||
    rawCode === 'QUOTA_EXHAUSTED' ||
    rawCode === 'RESOURCE_EXHAUSTED' ||
    rawCode === 'RATE_LIMITED' ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit') ||
    lower.includes('balance')
  ) {
    return {
      category: 'quota_exceeded',
      httpStatus: status || 429,
      retryable: false,
      shortLabel: `Hết hạn mức / Quota (${status || 429})`,
      userMessage: `API Key đã hết quota hoặc vượt giới hạn tốc độ gọi (HTTP ${status || 429}). Thiết bị vẫn có Internet bình thường.`,
      actionHint: 'Chờ vài phút, kiểm tra hạn mức hoặc thêm API Key dự phòng trong Cài đặt.',
      technicalReason: safeMsg || `HTTP ${status || 429}`,
    };
  }

  if (
    status === 404 ||
    rawCode === 'MODEL_NOT_FOUND' ||
    rawCode === 'NOT_FOUND' ||
    lower.includes('model not found') ||
    lower.includes('is not found for api version') ||
    lower.includes('does not exist')
  ) {
    const apkLocalRelative = isNativeAndroid() && endpoint.startsWith('/api/') && !getApiBaseUrl();
    return {
      category: 'not_found',
      httpStatus: 404,
      retryable: false,
      shortLabel: apkLocalRelative ? 'APK chưa cấu hình API Key / Máy chủ' : 'Sai endpoint hoặc model (404)',
      userMessage: apkLocalRelative
        ? 'Bản APK Android không có máy chủ /api nội bộ. Vui lòng nhập trực tiếp API Key AI trong Cài đặt (hoặc cấu hình VITE_API_BASE_URL khi build).'
        : 'Sai địa chỉ endpoint API hoặc model AI không tồn tại (HTTP 404). Thiết bị vẫn có Internet bình thường.',
      actionHint: apkLocalRelative
        ? 'Mở Cài đặt > Quản lý API Key để dán Gemini API Key.'
        : 'Kiểm tra lại tên model và đường dẫn endpoint trong Cài đặt.',
      technicalReason: safeMsg || 'HTTP 404',
    };
  }

  if (status >= 500 && status <= 599) {
    return {
      category: 'server_error',
      httpStatus: status,
      retryable: true,
      shortLabel: `Lỗi máy chủ AI (HTTP ${status})`,
      userMessage: `Máy chủ AI đang gặp lỗi nội bộ hoặc quá tải tạm thời (HTTP ${status}). Thiết bị vẫn có Internet bình thường.`,
      actionHint: 'Bấm "Thử lại" sau ít phút hoặc chuyển sang nhà cung cấp dự phòng.',
      technicalReason: safeMsg || `HTTP ${status}`,
    };
  }

  if (status === 400 || rawCode === 'INVALID_REQUEST') {
    return {
      category: 'invalid_request',
      httpStatus: 400,
      retryable: false,
      shortLabel: 'Yêu cầu / tham số không hợp lệ (400)',
      userMessage: `Máy chủ AI từ chối cấu trúc yêu cầu hoặc tham số model (HTTP 400).${safeMsg ? ` Chi tiết: ${safeMsg}` : ''}`,
      actionHint: 'Kiểm tra lại tên model đang chọn trong Cài đặt.',
      technicalReason: safeMsg || 'HTTP 400',
    };
  }

  if (
    lower.includes('cors') ||
    lower.includes('ssl') ||
    lower.includes('tls') ||
    lower.includes('cert') ||
    lower.includes('dns') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('err_name_not_resolved') ||
    lower.includes('err_cert')
  ) {
    return {
      category: 'cors_ssl_dns',
      httpStatus: status,
      retryable: false,
      shortLabel: 'Lỗi DNS / SSL / CORS',
      userMessage: 'Không thể thiết lập kết nối an toàn tới máy chủ AI (lỗi DNS, chứng chỉ SSL hoặc chặn CORS).',
      actionHint: 'Kiểm tra ngày giờ thiết bị, DNS/VPN hoặc địa chỉ endpoint HTTPS.',
      technicalReason: safeMsg || 'DNS/SSL/CORS failure',
    };
  }

  if (
    status === 0 ||
    rawCode === 'UNREACHABLE' ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset')
  ) {
    const apkLocalRelative = isNativeAndroid() && endpoint.startsWith('/api/') && !getApiBaseUrl();
    if (apkLocalRelative) {
      return {
        category: 'missing_key',
        httpStatus: 0,
        retryable: false,
        shortLabel: 'APK cần API Key trực tiếp',
        userMessage:
          'Điện thoại vẫn có mạng nhưng bản APK chưa có API Key AI để gọi trực tiếp Google/OpenRouter/Groq (endpoint /api chỉ chạy trên web server).',
        actionHint: 'Vào Cài đặt > Quản lý API Key để thêm key của bạn.',
        technicalReason: 'Native Android relative /api without VITE_API_BASE_URL',
      };
    }
    return {
      category: 'unreachable',
      httpStatus: 0,
      retryable: true,
      shortLabel: 'Không kết nối được máy chủ AI',
      userMessage:
        'Thiết bị vẫn báo có mạng nhưng không kết nối được tới máy chủ AI (có thể do máy chủ đang bảo trì, mạng bị chặn, DNS hoặc VPN).',
      actionHint: 'Thử lại sau vài giây hoặc kiểm tra VPN/DNS/nhà cung cấp AI khác.',
      technicalReason: safeMsg || 'Fetch network failure while navigator/network connected',
    };
  }

  return {
    category: 'unknown',
    httpStatus: status,
    retryable: false,
    shortLabel: status ? `Lỗi AI (HTTP ${status})` : 'Lỗi kết nối AI',
    userMessage: safeMsg || 'Đã xảy ra lỗi khi gọi máy chủ AI. Vui lòng xem chi tiết chẩn đoán.',
    actionHint: 'Mở Chi tiết lỗi để kiểm tra mã HTTP và endpoint.',
    technicalReason: safeMsg || 'Unknown error',
  };
}

export function delayWithBackoff(attempt: number, baseMs = 650): Promise<void> {
  const waitMs = Math.min(4000, Math.round(baseMs * Math.pow(2, Math.max(0, attempt - 1))));
  return new Promise((resolve) => window.setTimeout(resolve, waitMs));
}

export const AI_MAX_TRANSIENT_RETRIES = 2; // 1 initial try + max 2 automatic retries
