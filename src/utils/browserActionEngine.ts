import { stripAccentsLower } from './assistantEngine';

export type BuiltInSearchSourceId =
  | 'all'
  | 'web'
  | 'shopee'
  | 'lazada'
  | 'tiktok'
  | 'tiki'
  | 'sendo'
  | 'youtube'
  | 'more';

export type BrowserSourceId = BuiltInSearchSourceId | `custom:${string}`;

export type BrowserSortMode = 'relevance' | 'price_asc' | 'price_desc' | 'sales';

export interface BrowserSearchFilters {
  sort: BrowserSortMode;
  minPrice?: number;
  maxPrice?: number;
  mallOnly: boolean;
}

export interface CustomBrowserSource {
  id: `custom:${string}`;
  name: string;
  domain: string;
  searchUrlTemplate: string; // Uses {query}
  packageName?: string;
  enabled: boolean;
  builtin?: boolean;
}

export interface BrowserHistoryEntry {
  id: string;
  query: string;
  source: BrowserSourceId;
  url?: string;
  title?: string;
  timestamp: string;
}

export interface RealWebSearchResult {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  sourcePlatform?: 'web' | 'shopee' | 'lazada' | 'tiktok' | 'tiki' | 'sendo' | 'youtube' | 'other';
}

export interface RealYouTubeVideoResult {
  videoId: string;
  title: string;
  channel: string;
  thumbnailUrl: string;
  watchUrl: string;
}

export interface BrowserSearchApiResponse {
  ok: boolean;
  query: string;
  webStatus: 'live' | 'no_api_key' | 'unavailable';
  webSummary?: string;
  webResults: RealWebSearchResult[];
  youtubeResults: RealYouTubeVideoResult[];
  notice?: string;
}

export type BrowserAction =
  | {
      type: 'search';
      query: string;
      source?: BrowserSourceId;
      filters?: Partial<BrowserSearchFilters>;
      autoSpeak?: boolean;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'switch_source';
      source: BrowserSourceId;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'filter_price';
      minPrice?: number;
      maxPrice?: number;
      sort?: BrowserSortMode;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'toggle_mall';
      mallOnly: boolean;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'compare_platforms';
      query?: string;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'open_result';
      index: number; // 0-based
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'open_url';
      url: string;
      label: string;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'refine_query';
      appendTerms: string;
      speechReply: string;
      actionLabel: string;
    }
  | {
      type: 'go_back' | 'go_forward' | 'reload' | 'go_home' | 'close_browser';
      speechReply: string;
      actionLabel: string;
    };

export interface BuiltInSourceMeta {
  id: BuiltInSearchSourceId;
  label: string;
  shortLabel: string;
  domain?: string;
  packageName?: string;
  homeUrl?: string;
  isEcommerce: boolean;
  blocksWebIframe: boolean;
  accentClass: string;
}

export const DEFAULT_BROWSER_FILTERS: BrowserSearchFilters = {
  sort: 'relevance',
  mallOnly: false,
};

export const BUILTIN_SOURCES: BuiltInSourceMeta[] = [
  {
    id: 'all',
    label: 'Tất cả',
    shortLabel: 'Tất cả',
    isEcommerce: false,
    blocksWebIframe: false,
    accentClass: 'from-sky-500 to-violet-600',
  },
  {
    id: 'shopee',
    label: 'Shopee',
    shortLabel: 'Shopee',
    domain: 'shopee.vn',
    packageName: 'com.shopee.vn',
    homeUrl: 'https://shopee.vn',
    isEcommerce: true,
    blocksWebIframe: true,
    accentClass: 'from-orange-500 to-red-500',
  },
  {
    id: 'tiktok',
    label: 'TikTok Shop',
    shortLabel: 'TikTok',
    domain: 'www.tiktok.com',
    packageName: 'com.ss.android.ugc.trill',
    homeUrl: 'https://www.tiktok.com/shop',
    isEcommerce: true,
    blocksWebIframe: true,
    accentClass: 'from-slate-900 to-rose-600',
  },
  {
    id: 'lazada',
    label: 'Lazada',
    shortLabel: 'Lazada',
    domain: 'www.lazada.vn',
    packageName: 'com.lazada.android',
    homeUrl: 'https://www.lazada.vn',
    isEcommerce: true,
    blocksWebIframe: true,
    accentClass: 'from-indigo-600 to-pink-500',
  },
  {
    id: 'tiki',
    label: 'Tiki',
    shortLabel: 'Tiki',
    domain: 'tiki.vn',
    packageName: 'vn.tiki.app.tikiandroid',
    homeUrl: 'https://tiki.vn',
    isEcommerce: true,
    blocksWebIframe: true,
    accentClass: 'from-sky-500 to-blue-600',
  },
  {
    id: 'sendo',
    label: 'Sendo',
    shortLabel: 'Sendo',
    domain: 'www.sendo.vn',
    packageName: 'com.sendo',
    homeUrl: 'https://www.sendo.vn',
    isEcommerce: true,
    blocksWebIframe: true,
    accentClass: 'from-red-600 to-rose-500',
  },
  {
    id: 'web',
    label: 'Web',
    shortLabel: 'Web',
    domain: 'www.google.com',
    homeUrl: 'https://www.google.com',
    isEcommerce: false,
    blocksWebIframe: true,
    accentClass: 'from-blue-500 to-cyan-500',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    shortLabel: 'YouTube',
    domain: 'www.youtube.com',
    packageName: 'com.google.android.youtube',
    homeUrl: 'https://m.youtube.com',
    isEcommerce: false,
    blocksWebIframe: true,
    accentClass: 'from-red-600 to-red-500',
  },
  {
    id: 'more',
    label: 'Mở rộng',
    shortLabel: 'Mở rộng',
    isEcommerce: false,
    blocksWebIframe: false,
    accentClass: 'from-teal-500 to-emerald-600',
  },
];

export const DEFAULT_CUSTOM_SOURCES: CustomBrowserSource[] = [
  {
    id: 'custom:chotot',
    name: 'Chợ Tốt',
    domain: 'www.chotot.com',
    searchUrlTemplate: 'https://www.chotot.com/mua-ban?q={query}',
    packageName: 'com.chotot.vn',
    enabled: false,
    builtin: true,
  },
  {
    id: 'custom:tgdd',
    name: 'Thế Giới Di Động',
    domain: 'www.thegioididong.com',
    searchUrlTemplate: 'https://www.thegioididong.com/tim-kiem?key={query}',
    enabled: false,
    builtin: true,
  },
  {
    id: 'custom:dmx',
    name: 'Điện Máy Xanh',
    domain: 'www.dienmayxanh.com',
    searchUrlTemplate: 'https://www.dienmayxanh.com/tim-kiem?key={query}',
    enabled: false,
    builtin: true,
  },
];

export const SUGGESTED_SEARCH_QUERIES: string[] = [
  'quần áo nam đẹp giá tốt',
  'máy may công nghiệp cũ',
  'máy ép nhiệt ngành giày',
  'máy làm túi xách',
  'phụ kiện ba lô túi xách',
  'giày da nam',
];

const HISTORY_STORAGE_KEY = 'vl_mini_browser_history_v1';
const CUSTOM_SOURCES_STORAGE_KEY = 'vl_mini_browser_custom_sources_v1';
const MAX_HISTORY_ITEMS = 30;

export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function looksLikeDirectUrl(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return sanitizeHttpUrl(trimmed);
  }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(trimmed)) {
    return sanitizeHttpUrl(`https://${trimmed}`);
  }
  return null;
}

export function extractDomainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export function inferPackageForUrl(url: string): string | undefined {
  const lower = (url || '').toLowerCase();
  if (lower.includes('shopee.vn')) return 'com.shopee.vn';
  if (lower.includes('lazada.vn')) return 'com.lazada.android';
  if (lower.includes('tiktok.com')) return 'com.ss.android.ugc.trill';
  if (lower.includes('sendo.vn')) return 'com.sendo';
  if (lower.includes('tiki.vn')) return 'vn.tiki.app.tikiandroid';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'com.google.android.youtube';
  if (lower.includes('chotot.com')) return 'com.chotot.vn';
  return undefined;
}

export function isKnownIframeBlockedUrl(url: string): boolean {
  const lower = (url || '').toLowerCase();
  return (
    lower.includes('google.com/search') ||
    lower.includes('google.com/?') ||
    lower === 'https://www.google.com' ||
    lower === 'https://www.google.com/' ||
    lower.includes('shopee.vn') ||
    lower.includes('lazada.vn') ||
    lower.includes('tiktok.com') ||
    lower.includes('sendo.vn') ||
    lower.includes('tiki.vn') ||
    lower.includes('chotot.com') ||
    lower.includes('facebook.com') ||
    lower.includes('instagram.com') ||
    lower.includes('zalo.me') ||
    (lower.includes('youtube.com') && !lower.includes('/embed/'))
  );
}

export function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('youtu.be')) {
      const id = parsed.pathname.replace('/', '').slice(0, 11);
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const m = parsed.pathname.match(/\/(embed|shorts)\/([a-zA-Z0-9_-]{11})/);
      if (m?.[2]) return m[2];
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

export function buildPlatformSearchUrl(
  source: BrowserSourceId,
  rawQuery: string,
  filters: BrowserSearchFilters = DEFAULT_BROWSER_FILTERS,
  customSources: CustomBrowserSource[] = DEFAULT_CUSTOM_SOURCES
): string {
  const query = (rawQuery || '').trim();
  const enc = encodeURIComponent(query);

  if (source.startsWith('custom:')) {
    const found = customSources.find((c) => c.id === source);
    if (!found) return `https://www.google.com/search?q=${enc}`;
    if (!query) {
      return sanitizeHttpUrl(`https://${found.domain}`) || `https://www.google.com`;
    }
    const built = found.searchUrlTemplate.includes('{query}')
      ? found.searchUrlTemplate.replace(/\{query\}/g, enc)
      : `${found.searchUrlTemplate}${found.searchUrlTemplate.includes('?') ? '&' : '?'}q=${enc}`;
    return sanitizeHttpUrl(built) || `https://www.google.com/search?q=${enc}`;
  }

  switch (source) {
    case 'shopee': {
      if (!query) return 'https://shopee.vn';
      const params = new URLSearchParams();
      params.set('keyword', query);
      if (filters.sort === 'price_asc') {
        params.set('order', 'asc');
        params.set('sortBy', 'price');
      } else if (filters.sort === 'price_desc') {
        params.set('order', 'desc');
        params.set('sortBy', 'price');
      } else if (filters.sort === 'sales') {
        params.set('sortBy', 'sales');
      }
      if (filters.mallOnly) {
        params.set('shopee_mall', 'true');
      }
      if (filters.minPrice && filters.minPrice > 0) {
        params.set('minPrice', String(Math.round(filters.minPrice)));
      }
      if (filters.maxPrice && filters.maxPrice > 0) {
        params.set('maxPrice', String(Math.round(filters.maxPrice)));
      }
      return `https://shopee.vn/search?${params.toString()}`;
    }

    case 'lazada': {
      if (!query) return 'https://www.lazada.vn';
      const params = new URLSearchParams();
      params.set('q', query);
      if (filters.sort === 'price_asc') {
        params.set('sort', 'priceasc');
      } else if (filters.sort === 'price_desc') {
        params.set('sort', 'pricedesc');
      } else if (filters.sort === 'sales') {
        params.set('sort', 'popularity');
      }
      if (filters.mallOnly) {
        params.set('service', 'official');
      }
      if ((filters.minPrice && filters.minPrice > 0) || (filters.maxPrice && filters.maxPrice > 0)) {
        const minStr = filters.minPrice && filters.minPrice > 0 ? String(Math.round(filters.minPrice)) : '';
        const maxStr = filters.maxPrice && filters.maxPrice > 0 ? String(Math.round(filters.maxPrice)) : '';
        params.set('price', `${minStr}-${maxStr}`);
      }
      return `https://www.lazada.vn/catalog/?${params.toString()}`;
    }

    case 'tiktok': {
      if (!query) return 'https://www.tiktok.com/shop';
      const enriched = [
        query,
        filters.mallOnly ? 'mall chính hãng' : '',
        filters.maxPrice ? `dưới ${formatCompactVnd(filters.maxPrice)}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `https://www.tiktok.com/search/shop?q=${encodeURIComponent(enriched)}`;
    }

    case 'sendo': {
      if (!query) return 'https://www.sendo.vn';
      const params = new URLSearchParams();
      params.set('q', query);
      if (filters.sort === 'price_asc') {
        params.set('sortType', 'price_asc');
      } else if (filters.sort === 'price_desc') {
        params.set('sortType', 'price_desc');
      } else if (filters.sort === 'sales') {
        params.set('sortType', 'vasup_desc');
      }
      if (filters.mallOnly) {
        params.set('is_certified', '1');
      }
      if (filters.minPrice && filters.minPrice > 0) {
        params.set('gtprice', String(Math.round(filters.minPrice)));
      }
      if (filters.maxPrice && filters.maxPrice > 0) {
        params.set('ltprice', String(Math.round(filters.maxPrice)));
      }
      return `https://www.sendo.vn/tim-kiem?${params.toString()}`;
    }

    case 'tiki': {
      if (!query) return 'https://tiki.vn';
      const params = new URLSearchParams();
      params.set('q', query);
      if (filters.sort === 'price_asc') {
        params.set('sort', 'price,asc');
      } else if (filters.sort === 'price_desc') {
        params.set('sort', 'price,desc');
      } else if (filters.sort === 'sales') {
        params.set('sort', 'top_seller');
      }
      if (filters.mallOnly) {
        params.set('tiki_now', '1');
      }
      if ((filters.minPrice && filters.minPrice > 0) || (filters.maxPrice && filters.maxPrice > 0)) {
        const minStr = filters.minPrice && filters.minPrice > 0 ? String(Math.round(filters.minPrice)) : '0';
        const maxStr = filters.maxPrice && filters.maxPrice > 0 ? String(Math.round(filters.maxPrice)) : '';
        params.set('price', `${minStr},${maxStr}`);
      }
      return `https://tiki.vn/search?${params.toString()}`;
    }

    case 'youtube': {
      if (!query) return 'https://m.youtube.com';
      return `https://m.youtube.com/results?search_query=${enc}`;
    }

    case 'web':
    case 'all':
    default: {
      if (!query) return 'https://www.google.com';
      const parts = [query];
      if (filters.mallOnly) parts.push('chính hãng');
      if (filters.minPrice && filters.maxPrice) {
        parts.push(`từ ${formatCompactVnd(filters.minPrice)} đến ${formatCompactVnd(filters.maxPrice)}`);
      } else if (filters.maxPrice) {
        parts.push(`dưới ${formatCompactVnd(filters.maxPrice)}`);
      } else if (filters.minPrice) {
        parts.push(`trên ${formatCompactVnd(filters.minPrice)}`);
      }
      if (filters.sort === 'price_asc') parts.push('giá rẻ');
      return `https://www.google.com/search?q=${encodeURIComponent(parts.join(' '))}`;
    }
  }
}

export function getSourceLabel(
  source: BrowserSourceId,
  customSources: CustomBrowserSource[] = DEFAULT_CUSTOM_SOURCES
): string {
  if (source.startsWith('custom:')) {
    return customSources.find((c) => c.id === source)?.name || 'Nguồn mở rộng';
  }
  return BUILTIN_SOURCES.find((s) => s.id === source)?.label || 'Web';
}

export function formatCompactVnd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  if (amount >= 1_000_000) {
    const tr = amount / 1_000_000;
    return `${Number.isInteger(tr) ? tr : tr.toFixed(1).replace(/\.0$/, '')} triệu`;
  }
  if (amount >= 1_000) {
    return `${Math.round(amount / 1_000)}k`;
  }
  return `${Math.round(amount)}đ`;
}

export function describeActiveFilters(filters: BrowserSearchFilters): string[] {
  const labels: string[] = [];
  if (filters.sort === 'price_asc') labels.push('Giá thấp nhất');
  if (filters.sort === 'price_desc') labels.push('Giá cao nhất');
  if (filters.sort === 'sales') labels.push('Bán chạy');
  if (filters.mallOnly) labels.push('Chính hãng / Mall');
  if (filters.minPrice && filters.maxPrice) {
    labels.push(`${formatCompactVnd(filters.minPrice)} – ${formatCompactVnd(filters.maxPrice)}`);
  } else if (filters.maxPrice) {
    labels.push(`Dưới ${formatCompactVnd(filters.maxPrice)}`);
  } else if (filters.minPrice) {
    labels.push(`Trên ${formatCompactVnd(filters.minPrice)}`);
  }
  return labels;
}

export function loadBrowserHistory(): BrowserHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.query === 'string' && x.query.trim().length > 0)
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveBrowserHistory(items: BrowserHistoryEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore quota errors
  }
}

export function appendBrowserHistory(
  current: BrowserHistoryEntry[],
  entry: Omit<BrowserHistoryEntry, 'id' | 'timestamp'>
): BrowserHistoryEntry[] {
  const q = (entry.query || '').trim();
  if (!q) return current;
  const deduped = current.filter(
    (item) => !(item.query.toLowerCase() === q.toLowerCase() && item.source === entry.source)
  );
  const next: BrowserHistoryEntry[] = [
    {
      ...entry,
      query: q,
      id: `bh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    },
    ...deduped,
  ].slice(0, MAX_HISTORY_ITEMS);
  saveBrowserHistory(next);
  return next;
}

export function clearBrowserHistoryStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadCustomBrowserSources(): CustomBrowserSource[] {
  if (typeof window === 'undefined') return DEFAULT_CUSTOM_SOURCES;
  try {
    const raw = window.localStorage.getItem(CUSTOM_SOURCES_STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOM_SOURCES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_CUSTOM_SOURCES;
    const valid = parsed.filter(
      (s): s is CustomBrowserSource =>
        s &&
        typeof s.id === 'string' &&
        s.id.startsWith('custom:') &&
        typeof s.name === 'string' &&
        typeof s.searchUrlTemplate === 'string' &&
        s.searchUrlTemplate.startsWith('https://')
    );
    return valid.length > 0 ? valid : DEFAULT_CUSTOM_SOURCES;
  } catch {
    return DEFAULT_CUSTOM_SOURCES;
  }
}

export function saveCustomBrowserSources(sources: CustomBrowserSource[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_SOURCES_STORAGE_KEY, JSON.stringify(sources));
  } catch {
    // Ignore quota errors
  }
}

function parseMoneyToken(numRaw: string, unitRaw?: string): number | undefined {
  const cleaned = numRaw.replace(/\./g, '').replace(/,/g, '.').trim();
  const val = Number.parseFloat(cleaned);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const u = stripAccentsLower(unitRaw || '');
  if (u.startsWith('tr') || u.startsWith('cu')) return Math.round(val * 1_000_000);
  if (u === 'k' || u.startsWith('nghin') || u.startsWith('ngan')) return Math.round(val * 1_000);
  if (val < 1000 && !numRaw.includes('.')) return Math.round(val * 1_000);
  return Math.round(val);
}

function extractPriceRangeAndSort(rawText: string): {
  filters: Partial<BrowserSearchFilters>;
  cleanedText: string;
} {
  let working = rawText;
  const norm = stripAccentsLower(rawText);
  const filters: Partial<BrowserSearchFilters> = {};

  // Range: "từ 200k đến 500k"
  const rangeRe =
    /(?:tu|khoang)\s+(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|nghin|ngan|k|dong|vnd|d)?\s*(?:den|toi|-)\s*(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|nghin|ngan|k|dong|vnd|d)?/i;
  const rangeMatch = norm.match(rangeRe);
  if (rangeMatch) {
    const unitRight = rangeMatch[4];
    const unitLeft = rangeMatch[2] || unitRight;
    const minP = parseMoneyToken(rangeMatch[1], unitLeft);
    const maxP = parseMoneyToken(rangeMatch[3], unitRight);
    if (minP && maxP) {
      filters.minPrice = Math.min(minP, maxP);
      filters.maxPrice = Math.max(minP, maxP);
      working = working.replace(
        /(?:từ|tu|khoảng|khoang)\s+\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnd|đ|d)?\s*(?:đến|den|tới|toi|-)\s*\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnd|đ|d)?/gi,
        ' '
      );
    }
  } else {
    const maxMatch = norm.match(
      /(?:duoi|khong qua|toi da|it hon|nho hon|<=?)\s+(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|nghin|ngan|k|dong|vnd|d)?/i
    );
    if (maxMatch) {
      const maxP = parseMoneyToken(maxMatch[1], maxMatch[2]);
      if (maxP) {
        filters.maxPrice = maxP;
        working = working.replace(
          /(?:dưới|duoi|không quá|khong qua|tối đa|toi da|ít hơn|it hon|nhỏ hơn|nho hon|<=?)\s+\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnd|đ|d)?/gi,
          ' '
        );
      }
    }
    const minMatch = norm.match(
      /(?:tren|tu|toi thieu|lon hon|>=?)\s+(\d+(?:[.,]\d+)?)\s*(trieu|tr|cu|nghin|ngan|k|dong|vnd|d)?/i
    );
    if (minMatch) {
      const minP = parseMoneyToken(minMatch[1], minMatch[2]);
      if (minP) {
        filters.minPrice = minP;
        working = working.replace(
          /(?:trên|tren|từ|tu|tối thiểu|toi thieu|lớn hơn|lon hon|>=?)\s+\d+(?:[.,]\d+)?\s*(?:triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnd|đ|d)?/gi,
          ' '
        );
      }
    }
  }

  if (
    norm.includes('gia thap nhat') ||
    norm.includes('gia re nhat') ||
    norm.includes('gia tang dan') ||
    norm.includes('re nhat')
  ) {
    filters.sort = 'price_asc';
  } else if (norm.includes('gia cao nhat') || norm.includes('gia giam dan') || norm.includes('dat nhat')) {
    filters.sort = 'price_desc';
  } else if (norm.includes('ban chay')) {
    filters.sort = 'sales';
  }

  if (
    norm.includes('chinh hang') ||
    norm.includes('shopee mall') ||
    norm.includes('lazmall') ||
    norm.includes('senmall') ||
    /\bmall\b/.test(norm)
  ) {
    if (norm.includes('tat mall') || norm.includes('bo mall') || norm.includes('bo loc chinh hang')) {
      filters.mallOnly = false;
    } else {
      filters.mallOnly = true;
    }
  }

  return { filters, cleanedText: working.replace(/\s+/g, ' ').trim() };
}

function detectMentionedSource(
  norm: string,
  customSources: CustomBrowserSource[]
): BrowserSourceId | undefined {
  if (norm.includes('shopee')) return 'shopee';
  if (norm.includes('lazada') || norm.includes('lazmall')) return 'lazada';
  if (norm.includes('tiktok shop') || norm.includes('tiktok')) return 'tiktok';
  if (norm.includes('sendo') || norm.includes('senmall')) return 'sendo';
  if (norm.includes('youtube')) return 'youtube';
  if (norm.includes('tiki')) return 'tiki';
  if (norm.includes('cho tot')) {
    const ct = customSources.find((c) => c.id === 'custom:chotot');
    if (ct) return ct.id;
  }
  if (norm.includes('the gioi di dong')) {
    const tgdd = customSources.find((c) => c.id === 'custom:tgdd');
    if (tgdd) return tgdd.id;
  }
  if (norm.includes('dien may xanh')) {
    const dmx = customSources.find((c) => c.id === 'custom:dmx');
    if (dmx) return dmx.id;
  }
  for (const cs of customSources) {
    const csNorm = stripAccentsLower(cs.name);
    if (csNorm.length >= 3 && norm.includes(csNorm)) {
      return cs.id;
    }
  }
  if (/\btat ca\b/.test(norm) || norm.includes('da san') || norm.includes('nhieu san')) {
    return 'all';
  }
  if (/\bgoogle\b/.test(norm) || /\bwebsite\b/.test(norm) || /\btrang web\b/.test(norm) || /\bweb\b/.test(norm)) {
    return 'web';
  }
  return undefined;
}

const BUSINESS_EXCLUSION_KEYWORDS = [
  'don hang',
  'tao don',
  'len don',
  'xoa don',
  'sua don',
  'doanh thu',
  'loi nhuan',
  'so quy',
  'cong no',
  'ai con no',
  'ton kho',
  'kho con',
  'khach hang',
  'thong bao',
  'chuyen khoan',
  'so du',
  'chi duong',
  'dan duong',
  'duong di',
  'gan day',
  'quan an',
  'quan nhau',
  'nha hang',
  'ca phe',
  'tra sua',
  'thoi tiet',
  'nhac nho',
  'lich hen',
  'goi dien',
  'goi cho',
  'nhan tin',
  'bat nhac',
  'mo nhac',
  'phat nhac',
  'mo bai',
  'hat bai',
  'tat nhac',
  'dung nhac',
  'mo phim',
  'xem phim',
];

const NON_WEB_QA_EXCLUSION_KEYWORDS = [
  'giai thich',
  'cach tinh',
  'tinh toan',
  'tinh giup',
  'tinh dum',
  'cong thuc',
  'viet bai',
  'viet doan',
  'viet quang cao',
  'dich sang',
  'tu van',
  'y nghia',
  'khai niem',
  'dinh nghia',
  'tai sao',
  'vi sao',
  'nhu the nao',
  'may gio',
  'ngay may',
  'thu may',
  'cai dat',
  'giong doc',
  'toc do doc',
  'am luong',
  'ngung doc',
  'dung doc',
  'chao ',
  'xin chao',
];

function isInternalShopMachineQuestion(norm: string): boolean {
  const hasShopMachine =
    norm.includes('may chat') ||
    norm.includes('may dap') ||
    norm.includes('may ep') ||
    norm.includes('may in nhiet') ||
    norm.includes('may lam giay') ||
    norm.includes('may lam tui') ||
    norm.includes('may cat da') ||
    norm.includes('bang gia may');
  if (!hasShopMachine) return false;
  const hasExplicitExternalWebOrMarketplace =
    norm.includes('shopee') ||
    norm.includes('lazada') ||
    norm.includes('tiktok') ||
    norm.includes('tiki') ||
    norm.includes('sendo') ||
    norm.includes('noi ban') ||
    norm.includes('cho ban') ||
    norm.includes('mua o dau') ||
    norm.includes('tim mua') ||
    norm.includes('tren web') ||
    norm.includes('google');
  return !hasExplicitExternalWebOrMarketplace;
}

function isStandaloneProductShoppingPhrase(norm: string): boolean {
  if (norm.length < 5 || norm.length > 90) return false;
  if (
    /\b(la gi|tai sao|vi sao|nhu the nao|cach |huong dan|sua loi|bao tri|ben khong|tot khong|co nen|gia bao nhieu)\b/.test(
      norm
    )
  ) {
    return false;
  }
  const hasProductNoun =
    /\b(giay|dep|ao|quan|tui xach|ba lo|balo|vi da|that lung|day nit|may may|may khoan|may cat|may mai|noi chien|quat|tai nghe|dien thoai|laptop|ban phim|chuot|dong ho|kinh|non|mu)\b/.test(
      norm
    );
  const hasShoppingModifier =
    /\b(cu|thanh ly|moi|nam|nu|chinh hang|gia re|cong nghiep|the thao|chay bo|da bo|sneaker)\b/.test(
      norm
    );
  return hasProductNoun && hasShoppingModifier;
}

function extractResultIndex(norm: string): number | null {
  if (norm.includes('dau tien') || norm.includes('thu nhat') || norm.includes('thu 1') || norm.includes('so 1')) {
    return 0;
  }
  if (norm.includes('thu hai') || norm.includes('thu 2') || norm.includes('so 2')) return 1;
  if (norm.includes('thu ba') || norm.includes('thu 3') || norm.includes('so 3')) return 2;
  if (norm.includes('thu tu') || norm.includes('thu 4') || norm.includes('so 4')) return 3;
  if (norm.includes('thu nam') || norm.includes('thu 5') || norm.includes('so 5')) return 4;
  const m = norm.match(/(?:ket qua|san pham|link|trang|video)\s*(?:so|thu)?\s*(\d+)/);
  if (m?.[1]) {
    const idx = Number.parseInt(m[1], 10) - 1;
    if (idx >= 0 && idx < 20) return idx;
  }
  return null;
}

export function cleanSearchQuery(raw: string): string {
  let q = raw.trim();
  q = q.replace(
    /^(?:ok\s+trợ\s+lý|ok\s+tro\s+ly|hey\s+vĩ\s+lương|hey\s+vi\s+luong|trợ\s+lý\s+ơi|tro\s+ly\s+oi|em\s+ơi|vĩ\s+lương)[,\s]*/i,
    ''
  );
  q = q.replace(
    /^(?:hãy|hay|vui lòng|vui long|làm ơn|lam on|cho anh|cho em|cho tôi|giúp anh|giúp tôi)?\s*(?:gợi ý giúp anh|goi y giup anh|gợi ý giúp em|goi y giup em|gợi ý giúp tôi|goi y giup toi|gợi ý giùm|goi y gium|gợi ý tìm|goi y tim|gợi ý|goi y|tìm kiếm|tim kiem|tìm giúp anh|tim giup anh|tìm giùm anh|tim gium anh|tìm giúp em|tim giup em|tìm giúp tôi|tim giup toi|tìm giúp|tim giup|tìm giùm|tim gium|tra cứu|tra cuu|so sánh giá|so sanh gia|tìm xem|tim xem|tìm|tim|search|kiếm|kiem)\s+/i,
    ''
  );
  q = q.replace(
    /^(?:những nơi bán|nhung noi ban|nơi bán|noi ban|chỗ nào bán|cho nao ban|chỗ bán|cho ban|cửa hàng bán|cua hang ban|shop bán|shop ban|website bán|website ban|trang web bán|trang web ban|web bán|web ban|nơi mua|noi mua|chỗ mua|cho mua|tìm mua|tim mua|cần mua|can mua|muốn mua|muon mua|mua|xem)\s+/i,
    ''
  );
  q = q.replace(
    /\s+(?:trên|tren|ở|o|tại|tai)\s+(?:shopee|lazada|tiktok\s*shop|tiktok|sendo|youtube|google|tiki|chợ\s*tốt|cho\s*tot|web|website|mạng|mang|các\s*sàn|cac\s*san)$/i,
    ''
  );
  q = q.replace(/\s+(?:ở đâu|o dau|chỗ nào|cho nao|nơi nào|noi nao)$/i, '');
  q = q.replace(
    /\s+(?:cho anh lương|cho anh|cho em|cho tôi|cho mình|giúp anh|giúp em|giúp tôi|nhé|nha|đi|với)$/i,
    ''
  );
  q = q.replace(/[?.!,]+$/g, '').trim();
  return q;
}

export function parseAssistantBrowserAction(
  rawText: string,
  ctx: {
    browserOpen: boolean;
    currentQuery: string;
    currentSource: BrowserSourceId;
    customSources?: CustomBrowserSource[];
    isWebTabActive?: boolean;
  }
): BrowserAction | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;
  const norm = stripAccentsLower(trimmed);
  const customSources = ctx.customSources || DEFAULT_CUSTOM_SOURCES;
  const webFocused = Boolean(ctx.isWebTabActive);

  // 1. Direct URL typed or asked ("mở trang vnexpress.net", "https://...")
  const direct = looksLikeDirectUrl(trimmed);
  if (direct) {
    const domain = extractDomainFromUrl(direct);
    return {
      type: 'open_url',
      url: direct,
      label: domain,
      speechReply: `Đang mở trang ${domain} ngay trong trình duyệt trợ lý.`,
      actionLabel: `Mở ${domain}`,
    };
  }
  const openDomainMatch = trimmed.match(
    /^(?:mở|mo|vào|vao|truy cập|truy cap)\s+(?:trang\s+web\s+|website\s+|trang\s+|web\s+)?([a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?)$/i
  );
  if (openDomainMatch?.[1]) {
    const safe = looksLikeDirectUrl(openDomainMatch[1]);
    if (safe) {
      const domain = extractDomainFromUrl(safe);
      return {
        type: 'open_url',
        url: safe,
        label: domain,
        speechReply: `Đang mở ${domain} trong trình duyệt nội bộ.`,
        actionLabel: `Mở ${domain}`,
      };
    }
  }

  // 2. Context-aware follow-up controls while Mini Browser is open & focused (or explicit browser directives)
  if (ctx.browserOpen) {
    if (
      norm === 'dong trinh duyet' ||
      norm === 'tat trinh duyet' ||
      norm === 'an trinh duyet' ||
      norm.includes('dong cua so tim kiem')
    ) {
      return {
        type: 'close_browser',
        speechReply: 'Đã đóng trình duyệt thu nhỏ.',
        actionLabel: 'Đóng trình duyệt',
      };
    }
    if (
      (webFocused || norm.includes('trinh duyet') || norm.includes('trang')) &&
      (norm === 'quay lai' ||
        norm.includes('quay lai ket qua') ||
        norm.includes('trang truoc') ||
        norm === 'lui lai')
    ) {
      return {
        type: 'go_back',
        speechReply: 'Đang quay lại trang trước.',
        actionLabel: 'Quay lại',
      };
    }
    if (
      (webFocused || norm.includes('trinh duyet') || norm.includes('trang')) &&
      (norm === 'tien toi' || norm === 'trang sau' || norm === 'di tiep')
    ) {
      return {
        type: 'go_forward',
        speechReply: 'Đang tiến tới trang sau.',
        actionLabel: 'Tiến tới',
      };
    }
    if (
      (webFocused || norm.includes('trinh duyet') || norm.includes('trang')) &&
      (norm === 'tai lai' || norm.includes('tai lai trang') || norm === 'lam moi')
    ) {
      return {
        type: 'reload',
        speechReply: 'Đang tải lại trang hiện tại.',
        actionLabel: 'Tải lại',
      };
    }
    if (
      (webFocused || norm.includes('trinh duyet')) &&
      (norm === 've trang chu' || norm === 'trang chu trinh duyet')
    ) {
      return {
        type: 'go_home',
        speechReply: 'Đã đưa trình duyệt về trang chủ.',
        actionLabel: 'Trang chủ',
      };
    }

    // Open indexed result: "mở sản phẩm đầu tiên", "mở kết quả số 2"
    if (
      (webFocused || norm.includes('ket qua') || norm.includes('trinh duyet')) &&
      (norm.startsWith('mo ') || norm.startsWith('xem ') || norm.startsWith('chon ')) &&
      (norm.includes('ket qua') ||
        norm.includes('san pham') ||
        norm.includes('link') ||
        norm.includes('video') ||
        norm.includes('dau tien') ||
        norm.includes('thu '))
    ) {
      const idx = extractResultIndex(norm);
      if (idx !== null) {
        return {
          type: 'open_result',
          index: idx,
          speechReply: `Đang mở kết quả số ${idx + 1} cho anh.`,
          actionLabel: `Mở kết quả #${idx + 1}`,
        };
      }
    }

    // Compare platforms while browsing
    if (
      norm.includes('so sanh gia') ||
      norm.includes('so sanh giua cac san') ||
      norm.includes('so sanh cac san')
    ) {
      const cleaned = cleanSearchQuery(trimmed);
      const isGenericCompare =
        !cleaned ||
        ['san pham', 'giua cac san', 'cac san', 'gia', 'gia san pham', 'san pham giua cac san'].includes(
          stripAccentsLower(cleaned)
        );
      return {
        type: 'compare_platforms',
        query: isGenericCompare ? ctx.currentQuery : cleaned,
        speechReply:
          'Đang mở bảng đối chiếu nhanh đa sàn cho anh. Vì chưa kết nối API giá trực tiếp nên em hiển thị đường dẫn tìm kiếm thật theo đúng bộ lọc để anh đối chiếu trên từng sàn.',
        actionLabel: 'So sánh đa sàn',
      };
    }

    // Switch tab source directly: "chuyển sang lazada", "xem bên shopee", "tìm thêm website khác"
    if (norm.includes('tim them website khac') || norm.includes('xem them website') || norm.includes('trang web khac')) {
      return {
        type: 'switch_source',
        source: 'web',
        speechReply: 'Đang chuyển sang tab Web để xem thêm website khác.',
        actionLabel: 'Chuyển tab Web',
      };
    }
    if (
      norm.startsWith('chuyen sang ') ||
      norm.startsWith('sang tab ') ||
      norm.startsWith('mo tab ') ||
      norm.startsWith('xem ben ') ||
      norm.startsWith('xem tren ') ||
      norm.startsWith('doi sang ')
    ) {
      const target = detectMentionedSource(norm, customSources);
      if (target) {
        const label = getSourceLabel(target, customSources);
        return {
          type: 'switch_source',
          source: target,
          speechReply: `Đang chuyển sang tab ${label} với từ khóa hiện tại.`,
          actionLabel: `Tab ${label}`,
        };
      }
    }

    // Mall toggle alone (only when focused on Web tab or explicit Mall keyword)
    if (
      (webFocused || /\bmall\b/.test(norm)) &&
      (norm.includes('chinh hang') || /\bmall\b/.test(norm)) &&
      trimmed.split(/\s+/).length <= 8 &&
      !norm.startsWith('tim ')
    ) {
      const disable = norm.includes('tat ') || norm.includes('bo ');
      return {
        type: 'toggle_mall',
        mallOnly: !disable,
        speechReply: disable
          ? 'Đã tắt bộ lọc hàng chính hãng Mall và cập nhật lại link tìm kiếm.'
          : 'Đã bật lọc chỉ xem hàng chính hãng Mall trên các sàn hỗ trợ.',
        actionLabel: disable ? 'Tắt lọc Mall' : 'Chỉ xem Mall',
      };
    }

    // Price / sort refinement without a brand new topic (only when Web tab focused or explicit filter verb)
    const { filters } = extractPriceRangeAndSort(trimmed);
    const hasFilter =
      filters.sort !== undefined || filters.minPrice !== undefined || filters.maxPrice !== undefined;
    if (
      hasFilter &&
      (webFocused ||
        norm.startsWith('loc ') ||
        norm.startsWith('sap xep')) &&
      (norm.startsWith('loc ') ||
        norm.startsWith('sap xep') ||
        norm.startsWith('gia ') ||
        norm.startsWith('duoi ') ||
        norm.startsWith('tren ') ||
        norm.startsWith('tu ') ||
        norm.startsWith('re nhat') ||
        norm.startsWith('ban chay') ||
        trimmed.split(/\s+/).length <= 6)
    ) {
      const summary = describeActiveFilters({
        sort: filters.sort || 'relevance',
        minPrice: filters.minPrice,
        maxPrice: filters.maxPrice,
        mallOnly: false,
      }).join(', ');
      return {
        type: 'filter_price',
        minPrice: filters.minPrice,
        maxPrice: filters.maxPrice,
        sort: filters.sort,
        speechReply: `Đã áp dụng bộ lọc ${summary} và tải lại nguồn tìm kiếm cho anh.`,
        actionLabel: `Lọc: ${summary}`,
      };
    }

    // Refinement phrases: only when focused on Web tab
    if (webFocused && (norm.includes('dep hon') || norm.includes('chat luong hon') || norm.includes('cao cap hon'))) {
      const term = norm.includes('cao cap') ? 'cao cấp' : norm.includes('chat luong') ? 'chất lượng tốt' : 'đẹp cao cấp';
      return {
        type: 'refine_query',
        appendTerms: term,
        speechReply: `Đang mở rộng tìm kiếm thêm tiêu chí "${term}" cho anh.`,
        actionLabel: `Thêm "${term}"`,
      };
    }
    const addKwMatch = webFocused ? trimmed.match(/^(?:thêm từ khóa|them tu khoa|bổ sung|bo sung)\s+(.+)$/i) : null;
    if (addKwMatch?.[1]) {
      const term = addKwMatch[1].trim();
      return {
        type: 'refine_query',
        appendTerms: term,
        speechReply: `Đang tìm lại kèm từ khóa "${term}".`,
        actionLabel: `Thêm "${term}"`,
      };
    }
  }

  // 3. Respect existing business, call, map, weather, music & general Q&A intents (never jump to Tab Web)
  if (
    BUSINESS_EXCLUSION_KEYWORDS.some((kw) => norm.includes(kw)) ||
    isInternalShopMachineQuestion(norm)
  ) {
    return null;
  }

  const hasExplicitWebDirective =
    /\b(mo web|mo trang web|vao trang web|vao web|truy cap|tren google|tren web|tra web|mo trinh duyet|trinh duyet web)\b/.test(
      norm
    );
  const mentionedSource = detectMentionedSource(norm, customSources);

  if (
    !hasExplicitWebDirective &&
    !mentionedSource &&
    NON_WEB_QA_EXCLUSION_KEYWORDS.some((kw) => norm.includes(kw))
  ) {
    return null;
  }

  // 4. Open mini browser command without query
  if (
    norm === 'mo trinh duyet' ||
    norm === 'trinh duyet web' ||
    norm === 'mo trinh duyet web' ||
    norm === 'trung tam tim kiem' ||
    norm === 'mo web' ||
    norm === 'mo trang web'
  ) {
    return {
      type: 'switch_source',
      source: 'all',
      speechReply: 'Đang mở trình duyệt web tại tab Web.',
      actionLabel: 'Mở trình duyệt',
    };
  }

  // 5. Compare prices globally
  if (norm.includes('so sanh gia')) {
    const { filters, cleanedText } = extractPriceRangeAndSort(trimmed);
    const query = cleanSearchQuery(cleanedText);
    if (query) {
      return {
        type: 'search',
        query,
        source: 'all',
        filters,
        speechReply: `Đang mở tìm kiếm đa sàn cho "${query}" trên tab Web để anh đối chiếu giữa Shopee, TikTok Shop, Lazada, Tiki và Sendo.`,
        actionLabel: `Tìm đa sàn: ${query}`,
      };
    }
    return {
      type: 'compare_platforms',
      query: ctx.currentQuery,
      speechReply: 'Đang mở trung tâm đối chiếu giá đa sàn tại tab Web.',
      actionLabel: 'So sánh đa sàn',
    };
  }

  // 6. Explicit web lookup, shopping / product suggestions, or marketplace search
  const wantsReadResult =
    /^(?:ok\s+tro\s+ly[,\s]+|hey\s+vi\s+luong[,\s]+)?(?:hay\s+|vui long\s+)?doc\s+/.test(norm) &&
    hasExplicitWebDirective &&
    isInformationalWebQuery(norm);

  const explicitWebSearch =
    hasExplicitWebDirective ||
    /^(?:ok\s+tro\s+ly[,\s]+|hey\s+vi\s+luong[,\s]+)?(?:hay\s+|vui long\s+)?(?:tim|tra cuu|mo|xem)\s+(?:tren\s+)?(?:web|google|youtube|trang web|website|mang)\b/.test(
      norm
    ) ||
    /\b(?:tren web|tren google|tren youtube|trang web|website)\b/.test(norm);

  const startsWithShoppingVerb =
    /^(?:ok\s+tro\s+ly[,\s]+|hey\s+vi\s+luong[,\s]+)?(?:hay\s+|vui long\s+)?(?:tim mua|goi y noi ban|goi y mua|goi y cho ban|goi y san pham|can mua|muon mua|kiem mua|mua\s+)/.test(
      norm
    );

  const mentionsShoppingOrWeb =
    startsWithShoppingVerb ||
    norm.includes('noi ban') ||
    norm.includes('cho ban') ||
    norm.includes('cho nao ban') ||
    norm.includes('cua hang ban') ||
    norm.includes('shop ban') ||
    norm.includes('website ban') ||
    norm.includes('trang web ban') ||
    norm.includes('web ban') ||
    norm.includes('mua o dau') ||
    norm.includes('ban o dau') ||
    Boolean(
      mentionedSource &&
        mentionedSource !== 'all' &&
        (norm.includes('tim') ||
          norm.includes('mua') ||
          norm.includes('xem') ||
          norm.includes('goi y') ||
          norm.includes('tra'))
    ) ||
    isStandaloneProductShoppingPhrase(norm);

  if (explicitWebSearch || mentionsShoppingOrWeb || wantsReadResult) {
    const { filters, cleanedText } = extractPriceRangeAndSort(trimmed);
    const query = cleanSearchQuery(cleanedText).replace(/^đọc\s+/i, '').trim();
    if (!query || query.length < 2) return null;

    const informational =
      !mentionedSource && !mentionsShoppingOrWeb && isInformationalWebQuery(query);
    const targetSource: BrowserSourceId =
      mentionedSource || (informational || explicitWebSearch ? (mentionsShoppingOrWeb ? 'all' : 'web') : 'all');
    const sourceLabel = getSourceLabel(targetSource, customSources);
    const filterNotes = describeActiveFilters({
      sort: filters.sort || 'relevance',
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      mallOnly: Boolean(filters.mallOnly),
    });
    const filterPhrase = filterNotes.length > 0 ? ` (${filterNotes.join(', ')})` : '';
    const isEcommerceTab =
      targetSource === 'shopee' ||
      targetSource === 'lazada' ||
      targetSource === 'tiktok' ||
      targetSource === 'tiki' ||
      targetSource === 'sendo' ||
      targetSource.startsWith('custom:');

    const speechReply =
      informational || (explicitWebSearch && !mentionsShoppingOrWeb)
        ? wantsReadResult
          ? `Đang tra cứu Google cho "${query}" tại tab Web để đọc kết quả thực tế cho anh.`
          : `Đang mở tìm kiếm "${query}" tại tab Web.`
        : isEcommerceTab
          ? `Đang mở trang tìm kiếm ${sourceLabel} cho "${query}"${filterPhrase} tại tab Web.`
          : `Đang mở tìm kiếm "${query}"${filterPhrase} tại tab Web theo từng sàn Shopee, TikTok Shop, Lazada, Tiki, Sendo.`;

    return {
      type: 'search',
      query,
      source: targetSource,
      filters,
      autoSpeak: wantsReadResult,
      speechReply,
      actionLabel:
        informational || (explicitWebSearch && !mentionsShoppingOrWeb)
          ? `Tra Web: "${query}"`
          : `Tìm "${query}" · ${sourceLabel}`,
    };
  }

  return null;
}

const INFORMATIONAL_WEB_KEYWORDS = [
  'xo so',
  'ket qua xo so',
  'kqxs',
  'xsmb',
  'xsmn',
  'xsmt',
  'vietlott',
  'mega 6/45',
  'power 6/55',
  'gia vang',
  'vang sjc',
  'ty gia',
  'ngoai te',
  'gia do la',
  'gia usd',
  'gia xang',
  'gia dau',
  'tin tuc',
  'thoi su',
  'bao moi',
  'bong da',
  'lich thi dau',
  'ket qua bong da',
  'ty so',
  'bang xep hang',
  'chung khoan',
  'vnindex',
  'phat nguoi',
  'muc phat',
  'luat giao thong',
  'ma so thue',
  'ma vung',
  'ma buu chinh',
  'lich am',
  'la gi',
  'nghia la gi',
  'cach lam',
  'cong thuc',
  'huong dan',
  'lich su',
  'dia ly',
  'dan so',
  'thu do',
  'diem chuan',
  'tra cuu',
];

const EXPLICIT_SHOPPING_KEYWORDS = [
  'mua ',
  'shop',
  'shopee',
  'lazada',
  'tiktok',
  'sendo',
  'tiki',
  'chinh hang',
  'giam gia',
  'voucher',
  'freeship',
  'gia re',
  'ban o dau',
  'mua o dau',
  'noi ban',
  'cho ban',
];

export function isInformationalWebQuery(rawQuery: string): boolean {
  const q = stripAccentsLower(rawQuery || '');
  if (!q) return false;
  if (EXPLICIT_SHOPPING_KEYWORDS.some((kw) => q.includes(kw))) {
    return false;
  }
  return INFORMATIONAL_WEB_KEYWORDS.some((kw) => q.includes(kw));
}

export function shouldAutoSpeakBrowserResult(rawText: string): boolean {
  const q = stripAccentsLower(rawText || '');
  return (
    /^(?:ok\s+tro\s+ly[,\s]+|hey\s+vi\s+luong[,\s]+)?(?:hay\s+|vui long\s+)?doc\b/.test(q) &&
    isInformationalWebQuery(q)
  );
}
