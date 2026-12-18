import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Clock,
  ExternalLink,
  Globe,
  Home,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Play,
  Plus,
  RotateCw,
  Scale,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { resolveApiUrl } from '../utils/aiDiagnostics';
import { speakVietnamese, stopAllSpeech } from '../utils/tts';
import {
  appendBrowserHistory,
  BrowserAction,
  BrowserHistoryEntry,
  BrowserSearchApiResponse,
  BrowserSearchFilters,
  BrowserSortMode,
  BrowserSourceId,
  buildPlatformSearchUrl,
  BUILTIN_SOURCES,
  clearBrowserHistoryStorage,
  CustomBrowserSource,
  DEFAULT_BROWSER_FILTERS,
  describeActiveFilters,
  extractDomainFromUrl,
  extractYouTubeVideoId,
  isInformationalWebQuery,
  formatCompactVnd,
  getSourceLabel,
  inferPackageForUrl,
  isKnownIframeBlockedUrl,
  loadBrowserHistory,
  loadCustomBrowserSources,
  looksLikeDirectUrl,
  RealWebSearchResult,
  RealYouTubeVideoResult,
  sanitizeHttpUrl,
  saveBrowserHistory,
  saveCustomBrowserSources,
  SUGGESTED_SEARCH_QUERIES,
} from '../utils/browserActionEngine';
import {
  BrowserSpeechRecLike,
  createUnifiedSpeechRecCtor,
  EmbeddedBrowserEventPayload,
  getBridge,
  isNativeAndroid,
  nativeCloseEmbeddedBrowser,
  nativeGoBackEmbeddedBrowser,
  nativeGoForwardEmbeddedBrowser,
  nativeOpenEmbeddedBrowser,
  nativeOpenExternalUrl,
  nativeOpenOfficialAppOrWeb,
  nativePauseEmbeddedBrowserMedia,
  nativeReloadEmbeddedBrowser,
  nativeSetEmbeddedBrowserBounds,
  nativeWebSearch,
  supportsNativeEmbeddedBrowser,
} from '../utils/capacitorBridge';
import { pauseMusicForExternalWebMedia } from '../services/mediaPlayerStore';
import { searchLegalMedia } from '../services/mediaSearchService';
import { registerBackModalHandler } from '../utils/backNavigation';
import { showFloatingToast } from '../services/toastBus';
import { extractAfterWakeWord, isExactWakeWord } from '../utils/assistantEngine';

export interface MiniBrowserContextSnapshot {
  isOpen: boolean;
  currentQuery: string;
  currentSource: BrowserSourceId;
  customSources: CustomBrowserSource[];
  activeUrl: string | null;
}

export interface AssistantMiniBrowserHandle {
  dispatchAction: (action: BrowserAction) => {
    ok: boolean;
    message?: string;
  };
  getContext: () => MiniBrowserContextSnapshot;
  setExpanded: (val: boolean) => void;
}

interface AssistantMiniBrowserProps {
  open: boolean;
  isTabActive?: boolean;
  fullScreenMode?: boolean;
  hasBlockingOverlay?: boolean;
  onBeforeManualSearch?: () => void;
  onWakeWordToAssistant?: (remainder?: string) => void;
  onClose: () => void;
  onStatusToast?: (msg: string) => void;
}

interface NavSnapshot {
  source: BrowserSourceId;
  query: string;
  pageUrl: string | null;
  pageTitle: string;
  videoId: string | null;
  compareMode: boolean;
}

interface BrowserTabState {
  id: string;
  label: string;
  inputValue: string;
  query: string;
  source: BrowserSourceId;
  filters: BrowserSearchFilters;
  pageUrl: string | null;
  pageTitle: string;
  videoId: string | null;
  compareMode: boolean;
  loadingSearch: boolean;
  searchError: string | null;
  webStatus: 'idle' | 'live' | 'no_api_key' | 'unavailable';
  webSummary?: string;
  webNotice?: string;
  webResults: RealWebSearchResult[];
  youtubeResults: RealYouTubeVideoResult[];
  navStack: NavSnapshot[];
  navIndex: number;
  reloadNonce: number;
}

interface WebViewAlertBanner {
  kind: 'error' | 'ssl_error' | 'blocked_or_captcha' | 'login_required' | 'app_link';
  message: string;
  url: string;
  packageHint?: string;
  fatal: boolean;
}

const MAX_OPEN_TABS = 6;

function createEmptyTab(initialSource: BrowserSourceId = 'all'): BrowserTabState {
  const initialSnap: NavSnapshot = {
    source: initialSource,
    query: '',
    pageUrl: null,
    pageTitle: 'Trang chủ',
    videoId: null,
    compareMode: false,
  };
  return {
    id: `bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: 'Tab mới',
    inputValue: '',
    query: '',
    source: initialSource,
    filters: { ...DEFAULT_BROWSER_FILTERS },
    pageUrl: null,
    pageTitle: 'Trang chủ',
    videoId: null,
    compareMode: false,
    loadingSearch: false,
    searchError: null,
    webStatus: 'idle',
    webResults: [],
    youtubeResults: [],
    navStack: [initialSnap],
    navIndex: 0,
    reloadNonce: 0,
  };
}

function isDirectWebViewSource(source: BrowserSourceId): boolean {
  return (
    source === 'shopee' ||
    source === 'lazada' ||
    source === 'tiktok' ||
    source === 'tiki' ||
    source === 'sendo' ||
    source.startsWith('custom:')
  );
}

export const AssistantMiniBrowser = forwardRef<
  AssistantMiniBrowserHandle,
  AssistantMiniBrowserProps
>(
  (
    {
      open,
      isTabActive = true,
      fullScreenMode = false,
      hasBlockingOverlay = false,
      onBeforeManualSearch,
      onWakeWordToAssistant,
      onClose,
      onStatusToast,
    },
    ref
  ) => {
  const [tabs, setTabs] = useState<BrowserTabState[]>(() => [createEmptyTab('all')]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [expanded, setExpanded] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<BrowserHistoryEntry[]>(() => loadBrowserHistory());
  const [customSources, setCustomSources] = useState<CustomBrowserSource[]>(() =>
    loadCustomBrowserSources()
  );
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceTemplate, setNewSourceTemplate] = useState('');
  const [newSourceError, setNewSourceError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [voiceListening, setVoiceListening] = useState(false);
  const [nativeProgress, setNativeProgress] = useState(0);
  const [nativeCanGoBack, setNativeCanGoBack] = useState(false);
  const [nativeCanGoForward, setNativeCanGoForward] = useState(false);
  const [nativeAlert, setNativeAlert] = useState<WebViewAlertBanner | null>(null);
  const [iframeLoading, setIframeLoading] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const voiceRecRef = useRef<BrowserSpeechRecLike | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const useNativeWv = supportsNativeEmbeddedBrowser();

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const customSourcesRef = useRef(customSources);
  customSourcesRef.current = customSources;
  const openRef = useRef(open);
  openRef.current = open;

  const updateTab = useCallback(
    (tabId: string, updater: (prev: BrowserTabState) => BrowserTabState) => {
      setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
    },
    []
  );

  // Track device network connectivity cleanly
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
      setIsOnline(false);
      if (useNativeWv) {
        nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [useNativeWv]);

  // Listen to native Android EmbeddedBrowserManager events
  useEffect(() => {
    if (!useNativeWv) return;
    const bridge = getBridge();
    if (!bridge?.addListener) return;
    let handle: { remove: () => Promise<void> } | null = null;
    bridge
      .addListener('embeddedBrowserEvent', (payload: EmbeddedBrowserEventPayload) => {
        if (!payload?.event) return;
        setNativeCanGoBack(Boolean(payload.canGoBack));
        setNativeCanGoForward(Boolean(payload.canGoForward));
        if (typeof payload.progress === 'number') {
          setNativeProgress(payload.progress);
        }
        const curTab = activeTabRef.current;
        if (payload.event === 'started') {
          setNativeAlert(null);
          if (payload.url && curTab) {
            updateTab(curTab.id, (prev) => ({
              ...prev,
              pageUrl: payload.url || prev.pageUrl,
              inputValue: payload.url || prev.inputValue,
            }));
          }
        } else if (payload.event === 'finished' || payload.event === 'title') {
          if (curTab && (payload.url || payload.title)) {
            updateTab(curTab.id, (prev) => ({
              ...prev,
              pageUrl: payload.url || prev.pageUrl,
              pageTitle: payload.title || prev.pageTitle,
              label:
                (payload.title || prev.query || extractDomainFromUrl(payload.url || '')).slice(
                  0,
                  22
                ) || prev.label,
            }));
          }
        } else if (payload.event === 'ssl_error' || payload.event === 'error') {
          setNativeAlert({
            kind: payload.event,
            message:
              payload.description ||
              (payload.event === 'ssl_error'
                ? 'Chứng chỉ bảo mật HTTPS không hợp lệ. Đã chặn tải để bảo vệ an toàn.'
                : 'Không thể tải trang web trong trình duyệt nội bộ.'),
            url: payload.url || curTab?.pageUrl || '',
            packageHint: payload.packageHint,
            fatal: true,
          });
        } else if (
          payload.event === 'blocked_or_captcha' ||
          payload.event === 'login_required' ||
          payload.event === 'app_link'
        ) {
          setNativeAlert({
            kind: payload.event,
            message:
              payload.description ||
              'Nền tảng yêu cầu xác minh hoặc mở bằng ứng dụng chính thức.',
            url: payload.url || curTab?.pageUrl || '',
            packageHint: payload.packageHint,
            fatal: false,
          });
        }
      })
      .then((h) => {
        handle = h;
      })
      .catch(() => {});
    return () => {
      void handle?.remove().catch(() => {});
    };
  }, [useNativeWv, updateTab]);

  // Fetch real grounded web links and YouTube videos via backend proxy
  const fetchLiveAggregatedResults = useCallback(
    async (
      tabId: string,
      query: string,
      source: BrowserSourceId,
      filters: BrowserSearchFilters
    ) => {
      const cleanQ = query.trim();
      if (!cleanQ) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        updateTab(tabId, (prev) => ({
          ...prev,
          loadingSearch: false,
          searchError: 'Thiết bị đang ngoại tuyến. Hãy kết nối Internet rồi bấm Tải lại.',
        }));
        return;
      }

      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;

      updateTab(tabId, (prev) => ({
        ...prev,
        loadingSearch: true,
        searchError: null,
      }));

      const apiSource = source === 'youtube' ? 'youtube' : source === 'web' ? 'web' : 'all';
      const filterSuffix = describeActiveFilters(filters).join(' ');
      const effectiveQ =
        apiSource === 'youtube' ? cleanQ : [cleanQ, filterSuffix].filter(Boolean).join(' ').trim();

      try {
        const endpoint = resolveApiUrl(
          `/api/browser/search?q=${encodeURIComponent(effectiveQ)}&source=${encodeURIComponent(
            apiSource
          )}`
        );
        const resp = await fetch(endpoint, { signal: ctrl.signal });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const data = (await resp.json()) as BrowserSearchApiResponse;
        if (ctrl.signal.aborted) return;
        updateTab(tabId, (prev) => ({
          ...prev,
          loadingSearch: false,
          searchError: null,
          webStatus:
            apiSource === 'youtube'
              ? prev.webStatus
              : data.webStatus || 'unavailable',
          webSummary: apiSource === 'youtube' ? prev.webSummary : data.webSummary,
          webNotice: apiSource === 'youtube' ? prev.webNotice : data.notice,
          webResults: apiSource === 'youtube' ? prev.webResults : data.webResults || [],
          youtubeResults:
            apiSource === 'web' ? prev.youtubeResults : data.youtubeResults || [],
        }));
        if (pendingAutoSpeakQueryRef.current && apiSource !== 'youtube') {
          const targetQ = pendingAutoSpeakQueryRef.current;
          pendingAutoSpeakQueryRef.current = null;
          if (data.webSummary?.trim()) {
            const firstDomain = data.webResults?.[0]?.domain;
            const attribution = firstDomain ? ` Theo nguồn ${firstDomain}.` : '';
            speakVietnamese(`Kết quả tra cứu cho ${targetQ}: ${data.webSummary.trim()}${attribution}`, {
              enabled: true,
              interrupt: true,
            });
          } else {
            speakVietnamese(
              `Em chưa lấy được bản tóm tắt trực tuyến cho ${targetQ}. Anh bấm nút Mở trang Google bên dưới để xem trực tiếp nhé.`,
              { enabled: true, interrupt: true }
            );
          }
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const aborted = err instanceof Error && err.name === 'AbortError';
        if (!aborted) {
          try {
            const [nativeRes, mediaFallback] = await Promise.all([
              apiSource === 'youtube' || !isNativeAndroid()
                ? Promise.resolve(null)
                : nativeWebSearch(effectiveQ, 8),
              apiSource === 'web'
                ? Promise.resolve(null)
                : searchLegalMedia(cleanQ, 'music', 6),
            ]);
            if (ctrl.signal.aborted) return;
            const mappedWeb: RealWebSearchResult[] =
              nativeRes?.ok && Array.isArray(nativeRes.results)
                ? nativeRes.results.map((r) => ({
                    title: r.title,
                    url: r.url,
                    domain: r.domain,
                    snippet: r.snippet,
                    sourcePlatform: r.sourcePlatform || 'web',
                  }))
                : [];
            const mappedYt: RealYouTubeVideoResult[] = (mediaFallback?.playableItems || [])
              .filter((m) => Boolean(m.youtubeVideoId))
              .map((m) => ({
                videoId: m.youtubeVideoId!,
                title: m.title,
                channel: m.artist,
                channelTitle: m.artist,
                thumbnailUrl: m.thumbnailUrl || '',
                watchUrl: m.externalUrl,
              }));

            if (mappedWeb.length > 0 || mappedYt.length > 0 || nativeRes?.summary) {
              updateTab(tabId, (prev) => ({
                ...prev,
                loadingSearch: false,
                searchError: null,
                webStatus:
                  apiSource === 'youtube'
                    ? prev.webStatus
                    : mappedWeb.length > 0 || nativeRes?.summary
                      ? 'live'
                      : 'unavailable',
                webSummary: apiSource === 'youtube' ? prev.webSummary : nativeRes?.summary,
                webNotice: undefined,
                webResults: apiSource === 'youtube' ? prev.webResults : mappedWeb,
                youtubeResults: apiSource === 'web' ? prev.youtubeResults : mappedYt,
              }));
              return;
            }
          } catch {
            // Fall through to honest error state below
          }
        }
        updateTab(tabId, (prev) => ({
          ...prev,
          loadingSearch: false,
          searchError: aborted
            ? null
            : 'Chưa kết nối được máy chủ tìm kiếm trực tuyến. Bạn vẫn có thể mở trực tiếp trang tìm kiếm công khai của từng nền tảng bên dưới.',
        }));
      }
    },
    [updateTab]
  );

  const pushSnapshot = useCallback(
    (tab: BrowserTabState, snap: NavSnapshot): { navStack: NavSnapshot[]; navIndex: number } => {
      const sliced = tab.navStack.slice(0, tab.navIndex + 1);
      const last = sliced[sliced.length - 1];
      if (
        last &&
        last.source === snap.source &&
        last.query === snap.query &&
        last.pageUrl === snap.pageUrl &&
        last.videoId === snap.videoId &&
        last.compareMode === snap.compareMode
      ) {
        return { navStack: sliced, navIndex: sliced.length - 1 };
      }
      const nextStack = [...sliced, snap].slice(-25);
      return { navStack: nextStack, navIndex: nextStack.length - 1 };
    },
    []
  );

  const pendingAutoSpeakQueryRef = useRef<string | null>(null);

  const runSearch = useCallback(
    (
      rawInput: string,
      opts?: {
        source?: BrowserSourceId;
        filters?: Partial<BrowserSearchFilters>;
        tabId?: string;
        compareMode?: boolean;
        autoSpeak?: boolean;
        fromUserInput?: boolean;
      }
    ) => {
      const tab =
        (opts?.tabId ? tabsRef.current.find((t) => t.id === opts.tabId) : activeTabRef.current) ||
        tabsRef.current[0];
      if (!tab) return;
      const trimmed = rawInput.trim();
      if (opts?.fromUserInput && trimmed) {
        onBeforeManualSearch?.();
        setExpanded(true);
      }
      setShowHistory(false);
      setNativeAlert(null);

      // Direct URL navigation
      const directUrl = looksLikeDirectUrl(trimmed);
      if (directUrl) {
        const ytId = extractYouTubeVideoId(directUrl);
        const domain = extractDomainFromUrl(directUrl);
        const snap: NavSnapshot = {
          source: ytId ? 'youtube' : tab.source === 'more' ? 'web' : tab.source,
          query: tab.query,
          pageUrl: ytId ? null : directUrl,
          pageTitle: domain,
          videoId: ytId,
          compareMode: false,
        };
        const nav = pushSnapshot(tab, snap);
        updateTab(tab.id, (prev) => ({
          ...prev,
          ...snap,
          inputValue: directUrl,
          label: domain.slice(0, 22),
          reloadNonce: prev.reloadNonce + 1,
          ...nav,
        }));
        setIframeLoading(!ytId && !useNativeWv && !isKnownIframeBlockedUrl(directUrl));
        setHistory((prev) =>
          appendBrowserHistory(prev, {
            query: domain,
            source: snap.source,
            url: directUrl,
            title: domain,
          })
        );
        return;
      }

      const defaultRoutedSource: BrowserSourceId =
        tab.source === 'more' || tab.source === 'all'
          ? isInformationalWebQuery(trimmed)
            ? 'web'
            : 'all'
          : tab.source;
      const nextSource =
        opts?.source !== undefined ? opts.source : defaultRoutedSource;
      pendingAutoSpeakQueryRef.current = opts?.autoSpeak && trimmed ? trimmed : null;
      const nextFilters: BrowserSearchFilters = {
        ...tab.filters,
        ...(opts?.filters || {}),
      };
      const effectiveQuery = trimmed;

      // Auto-enable custom source tab if AI/user targets it
      if (nextSource.startsWith('custom:')) {
        setCustomSources((prev) => {
          const target = prev.find((c) => c.id === nextSource);
          if (!target || target.enabled) return prev;
          const updated = prev.map((c) => (c.id === nextSource ? { ...c, enabled: true } : c));
          saveCustomBrowserSources(updated);
          return updated;
        });
      }

      const openAsDirectPage = isDirectWebViewSource(nextSource) && effectiveQuery.length > 0;
      const targetUrl = openAsDirectPage
        ? buildPlatformSearchUrl(nextSource, effectiveQuery, nextFilters, customSourcesRef.current)
        : null;
      if (nextSource === 'tiktok' || (targetUrl && /tiktok\.com|youtube\.com|youtu\.be/i.test(targetUrl))) {
        pauseMusicForExternalWebMedia();
      }
      const sourceLabel = getSourceLabel(nextSource, customSourcesRef.current);

      const snap: NavSnapshot = {
        source: nextSource,
        query: effectiveQuery,
        pageUrl: targetUrl,
        pageTitle: effectiveQuery ? `${effectiveQuery} · ${sourceLabel}` : sourceLabel,
        videoId: null,
        compareMode: Boolean(opts?.compareMode && nextSource === 'all'),
      };
      const nav = pushSnapshot(tab, snap);

      updateTab(tab.id, (prev) => ({
        ...prev,
        ...snap,
        inputValue: effectiveQuery,
        filters: nextFilters,
        label: (effectiveQuery || sourceLabel).slice(0, 22),
        reloadNonce: prev.reloadNonce + 1,
        ...nav,
      }));

      if (effectiveQuery) {
        setHistory((prev) =>
          appendBrowserHistory(prev, {
            query: effectiveQuery,
            source: nextSource,
            url: targetUrl || undefined,
            title: `${effectiveQuery} (${sourceLabel})`,
          })
        );
        if (nextSource === 'all' || nextSource === 'web' || nextSource === 'youtube') {
          void fetchLiveAggregatedResults(tab.id, effectiveQuery, nextSource, nextFilters);
        }
      }
    },
    [fetchLiveAggregatedResults, onBeforeManualSearch, pushSnapshot, updateTab, useNativeWv]
  );

  const openPageInternally = useCallback(
    (rawUrl: string, title?: string, sourceHint?: BrowserSourceId) => {
      const safe = sanitizeHttpUrl(rawUrl);
      if (!safe) {
        showFloatingToast({
          severity: 'warning',
          title: 'Liên kết không hợp lệ',
          message: 'Trình duyệt nội bộ chỉ cho phép mở địa chỉ HTTPS hoặc HTTP an toàn.',
        });
        return;
      }
      const tab = activeTabRef.current;
      if (!tab) return;
      setShowHistory(false);
      setNativeAlert(null);

      const ytId = extractYouTubeVideoId(safe);
      if (ytId || /tiktok\.com|youtube\.com|youtu\.be|facebook\.com\/(watch|reel)/i.test(safe)) {
        pauseMusicForExternalWebMedia();
      }
      const domain = extractDomainFromUrl(safe);
      const label = (title || domain).trim();
      const snap: NavSnapshot = {
        source: sourceHint || (ytId ? 'youtube' : tab.source === 'more' ? 'web' : tab.source),
        query: tab.query,
        pageUrl: ytId ? null : safe,
        pageTitle: label,
        videoId: ytId,
        compareMode: false,
      };
      const nav = pushSnapshot(tab, snap);
      updateTab(tab.id, (prev) => ({
        ...prev,
        ...snap,
        inputValue: safe,
        label: label.slice(0, 22),
        reloadNonce: prev.reloadNonce + 1,
        ...nav,
      }));
      setIframeLoading(!ytId && !useNativeWv && !isKnownIframeBlockedUrl(safe));
    },
    [pushSnapshot, updateTab, useNativeWv]
  );

  const handleSelectSource = useCallback(
    (source: BrowserSourceId) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      setShowHistory(false);
      setNativeAlert(null);

      if (source === 'more') {
        const snap: NavSnapshot = {
          source: 'more',
          query: tab.query,
          pageUrl: null,
          pageTitle: 'Mở rộng nguồn tìm kiếm',
          videoId: null,
          compareMode: false,
        };
        const nav = pushSnapshot(tab, snap);
        updateTab(tab.id, (prev) => ({ ...prev, ...snap, ...nav }));
        return;
      }

      const q = tab.query.trim();
      if (!q) {
        if (isDirectWebViewSource(source)) {
          const homeUrl = buildPlatformSearchUrl(
            source,
            '',
            tab.filters,
            customSourcesRef.current
          );
          const sourceLabel = getSourceLabel(source, customSourcesRef.current);
          const snap: NavSnapshot = {
            source,
            query: '',
            pageUrl: homeUrl,
            pageTitle: sourceLabel,
            videoId: null,
            compareMode: false,
          };
          const nav = pushSnapshot(tab, snap);
          setIframeLoading(!useNativeWv && !isKnownIframeBlockedUrl(homeUrl));
          updateTab(tab.id, (prev) => ({
            ...prev,
            ...snap,
            label: sourceLabel.slice(0, 22),
            reloadNonce: prev.reloadNonce + 1,
            ...nav,
          }));
          return;
        }
        const snap: NavSnapshot = {
          source,
          query: '',
          pageUrl: null,
          pageTitle: getSourceLabel(source, customSourcesRef.current),
          videoId: null,
          compareMode: false,
        };
        const nav = pushSnapshot(tab, snap);
        updateTab(tab.id, (prev) => ({
          ...prev,
          ...snap,
          label: getSourceLabel(source, customSourcesRef.current),
          ...nav,
        }));
        return;
      }

      if (isDirectWebViewSource(source)) {
        const url = buildPlatformSearchUrl(source, q, tab.filters, customSourcesRef.current);
        const label = `${q} · ${getSourceLabel(source, customSourcesRef.current)}`;
        const snap: NavSnapshot = {
          source,
          query: q,
          pageUrl: url,
          pageTitle: label,
          videoId: null,
          compareMode: false,
        };
        const nav = pushSnapshot(tab, snap);
        updateTab(tab.id, (prev) => ({
          ...prev,
          ...snap,
          inputValue: q,
          label: label.slice(0, 22),
          reloadNonce: prev.reloadNonce + 1,
          ...nav,
        }));
        return;
      }

      const snap: NavSnapshot = {
        source,
        query: q,
        pageUrl: null,
        pageTitle: `${q} · ${getSourceLabel(source, customSourcesRef.current)}`,
        videoId: null,
        compareMode: false,
      };
      const nav = pushSnapshot(tab, snap);
      updateTab(tab.id, (prev) => ({
        ...prev,
        ...snap,
        inputValue: q,
        label: q.slice(0, 22),
        ...nav,
      }));
      if (
        (source === 'web' && tab.webResults.length === 0 && tab.webStatus === 'idle') ||
        (source === 'youtube' && tab.youtubeResults.length === 0) ||
        (source === 'all' && tab.webStatus === 'idle' && tab.youtubeResults.length === 0)
      ) {
        void fetchLiveAggregatedResults(tab.id, q, source, tab.filters);
      }
    },
    [fetchLiveAggregatedResults, pushSnapshot, updateTab]
  );

  const applyFilters = useCallback(
    (patch: Partial<BrowserSearchFilters>, resetAll = false) => {
      const tab = activeTabRef.current;
      if (!tab) return;
      const nextFilters: BrowserSearchFilters = resetAll
        ? { ...DEFAULT_BROWSER_FILTERS }
        : { ...tab.filters, ...patch };
      setNativeAlert(null);
      const q = tab.query.trim();
      const nextUrl =
        q && isDirectWebViewSource(tab.source)
          ? buildPlatformSearchUrl(tab.source, q, nextFilters, customSourcesRef.current)
          : tab.pageUrl;
      updateTab(tab.id, (prev) => ({
        ...prev,
        filters: nextFilters,
        pageUrl: nextUrl,
        reloadNonce: prev.reloadNonce + 1,
      }));
      if (q && (tab.source === 'all' || tab.source === 'web')) {
        void fetchLiveAggregatedResults(tab.id, q, tab.source, nextFilters);
      }
    },
    [fetchLiveAggregatedResults, updateTab]
  );

  const handleGoBack = useCallback(async () => {
    setShowHistory(false);
    setNativeAlert(null);
    if (useNativeWv && activeTabRef.current?.pageUrl && nativeCanGoBack) {
      const moved = await nativeGoBackEmbeddedBrowser();
      if (moved) return;
    }
    const tab = activeTabRef.current;
    if (!tab || tab.navIndex <= 0) return;
    const nextIdx = tab.navIndex - 1;
    const snap = tab.navStack[nextIdx];
    updateTab(tab.id, (prev) => ({
      ...prev,
      ...snap,
      inputValue: snap.pageUrl || snap.query,
      navIndex: nextIdx,
      reloadNonce: prev.reloadNonce + 1,
    }));
  }, [nativeCanGoBack, updateTab, useNativeWv]);

  const handleGoForward = useCallback(() => {
    setShowHistory(false);
    setNativeAlert(null);
    if (useNativeWv && activeTabRef.current?.pageUrl && nativeCanGoForward) {
      nativeGoForwardEmbeddedBrowser();
      return;
    }
    const tab = activeTabRef.current;
    if (!tab || tab.navIndex >= tab.navStack.length - 1) return;
    const nextIdx = tab.navIndex + 1;
    const snap = tab.navStack[nextIdx];
    updateTab(tab.id, (prev) => ({
      ...prev,
      ...snap,
      inputValue: snap.pageUrl || snap.query,
      navIndex: nextIdx,
      reloadNonce: prev.reloadNonce + 1,
    }));
  }, [nativeCanGoForward, updateTab, useNativeWv]);

  const handleReload = useCallback(() => {
    const tab = activeTabRef.current;
    if (!tab) return;
    setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    setNativeAlert(null);
    if (tab.pageUrl) {
      if (useNativeWv) {
        nativeReloadEmbeddedBrowser();
      } else {
        setIframeLoading(!isKnownIframeBlockedUrl(tab.pageUrl));
        updateTab(tab.id, (prev) => ({ ...prev, reloadNonce: prev.reloadNonce + 1 }));
      }
      return;
    }
    if (tab.query.trim()) {
      void fetchLiveAggregatedResults(tab.id, tab.query, tab.source, tab.filters);
    }
  }, [fetchLiveAggregatedResults, updateTab, useNativeWv]);

  const handleGoHome = useCallback(() => {
    const tab = activeTabRef.current;
    if (!tab) return;
    setShowHistory(false);
    setNativeAlert(null);
    const snap: NavSnapshot = {
      source: 'all',
      query: '',
      pageUrl: null,
      pageTitle: 'Trang chủ',
      videoId: null,
      compareMode: false,
    };
    const nav = pushSnapshot(tab, snap);
    updateTab(tab.id, (prev) => ({
      ...prev,
      ...snap,
      inputValue: '',
      label: 'Tab mới',
      ...nav,
    }));
  }, [pushSnapshot, updateTab]);

  const handleAddTab = useCallback(() => {
    if (tabsRef.current.length >= MAX_OPEN_TABS) {
      showFloatingToast({
        severity: 'info',
        title: 'Đã đạt giới hạn tab',
        message: `Chỉ mở tối đa ${MAX_OPEN_TABS} tab để tiết kiệm bộ nhớ điện thoại.`,
      });
      return;
    }
    const created = createEmptyTab('all');
    setTabs((prev) => [...prev, created]);
    setActiveTabId(created.id);
    setShowHistory(false);
    setNativeAlert(null);
  }, []);

  const handleCloseTab = useCallback((idToClose: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) {
        const fresh = createEmptyTab('all');
        setActiveTabId(fresh.id);
        return [fresh];
      }
      const idx = prev.findIndex((t) => t.id === idToClose);
      const next = prev.filter((t) => t.id !== idToClose);
      if (activeTabRef.current?.id === idToClose) {
        const fallback = next[Math.max(0, idx - 1)] || next[0];
        setActiveTabId(fallback.id);
      }
      return next;
    });
    setNativeAlert(null);
  }, []);

  const handleToggleVoiceSearch = useCallback(() => {
    if (voiceListening) {
      try {
        voiceRecRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      voiceRecRef.current = null;
      setVoiceListening(false);
      return;
    }
    const Ctor = createUnifiedSpeechRecCtor();
    if (!Ctor) {
      showFloatingToast({
        severity: 'warning',
        title: 'Chưa hỗ trợ micro trình duyệt',
        message: 'Hãy dùng nút Mic chính của Trợ lý hoặc nhập từ khóa bằng bàn phím.',
      });
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'vi-VN';
      rec.continuous = false;
      rec.interimResults = true;
      let latest = '';
      rec.onresult = (ev) => {
        let txt = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          txt += ev.results[i]?.[0]?.transcript || '';
          if (ev.results[i]?.isFinal) {
            latest = txt.trim();
          }
        }
        if (txt.trim()) {
          latest = txt.trim();
          const cur = activeTabRef.current;
          if (cur) {
            updateTab(cur.id, (prev) => ({ ...prev, inputValue: latest }));
          }
        }
      };
      rec.onerror = () => {
        setVoiceListening(false);
        voiceRecRef.current = null;
      };
      rec.onend = () => {
        setVoiceListening(false);
        voiceRecRef.current = null;
        const spoken = latest.trim();
        if (spoken) {
          if (isExactWakeWord(spoken) && onWakeWordToAssistant) {
            const cur = activeTabRef.current;
            if (cur) {
              updateTab(cur.id, (prev) => ({ ...prev, inputValue: prev.query }));
            }
            const rem = extractAfterWakeWord(spoken).trim();
            onWakeWordToAssistant(rem || undefined);
            return;
          }
          runSearch(spoken, { fromUserInput: true });
        }
      };
      voiceRecRef.current = rec;
      setVoiceListening(true);
      rec.start();
    } catch {
      setVoiceListening(false);
    }
  }, [onWakeWordToAssistant, runSearch, updateTab, voiceListening]);

  // Stop voice mic when closed or unmounted
  useEffect(() => {
    if (!open && voiceRecRef.current) {
      try {
        voiceRecRef.current.stop();
      } catch {
        // Ignore
      }
      voiceRecRef.current = null;
      setVoiceListening(false);
    }
  }, [open]);

  // Determine whether the native Android docked WebView should currently show
  const shouldDisplayNativeWebView =
    open &&
    isTabActive &&
    !hasBlockingOverlay &&
    useNativeWv &&
    isOnline &&
    Boolean(activeTab?.pageUrl) &&
    !activeTab?.videoId &&
    !showHistory &&
    !(nativeAlert && nativeAlert.fatal);

  useEffect(() => {
    if (!useNativeWv) return;
    if (!shouldDisplayNativeWebView || !activeTab?.pageUrl) {
      nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
      return;
    }
    const syncRect = (shouldOpen: boolean) => {
      const el = viewportRef.current;
      if (!el || !activeTab.pageUrl) return;
      const rect = el.getBoundingClientRect();
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const x = Math.round(rect.left * dpr);
      const y = Math.round(rect.top * dpr);
      const width = Math.round(rect.width * dpr);
      const height = Math.round(rect.height * dpr);
      if (width < 40 || height < 40) {
        nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
        return;
      }
      if (shouldOpen) {
        void nativeOpenEmbeddedBrowser({ url: activeTab.pageUrl, x, y, width, height });
      } else {
        nativeSetEmbeddedBrowserBounds({ x, y, width, height, visible: true });
      }
    };

    const rafId = window.requestAnimationFrame(() => syncRect(true));
    const snapTimer = window.setTimeout(() => syncRect(false), 60);
    const el = viewportRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncRect(false)) : null;
    if (el && ro) ro.observe(el);
    const onScrollOrResize = () => syncRect(false);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(snapTimer);
      ro?.disconnect();
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [shouldDisplayNativeWebView, activeTab?.pageUrl, activeTab?.reloadNonce, expanded, isTabActive, useNativeWv]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      if (useNativeWv) {
        nativeCloseEmbeddedBrowser();
      }
    };
  }, [useNativeWv]);

  useEffect(() => {
    if ((!open || !isTabActive) && useNativeWv) {
      nativePauseEmbeddedBrowserMedia();
      nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    }
  }, [open, isTabActive, useNativeWv]);

  // Ensure Android hardware Back / swipe-back exits fullscreen video cleanly or steps back without black screen
  useEffect(() => {
    if (!open || !isTabActive) return;
    const hasInnerNav =
      Boolean(activeTab?.videoId) ||
      nativeCanGoBack ||
      (activeTab?.navIndex ?? 0) > 0 ||
      Boolean(showHistory);
    if (!hasInnerNav) return;

    return registerBackModalHandler('assistant-mini-browser-inner', () => {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
        return true;
      }
      if (showHistory) {
        setShowHistory(false);
        return true;
      }
      void handleGoBack();
      return true;
    });
  }, [open, isTabActive, activeTab?.videoId, activeTab?.navIndex, nativeCanGoBack, showHistory, handleGoBack]);

  // Imperative AI Action Dispatcher API for TabAssistant
  useImperativeHandle(
    ref,
    () => ({
      getContext: () => ({
        isOpen: openRef.current,
        currentQuery: activeTabRef.current?.query || '',
        currentSource: activeTabRef.current?.source || 'all',
        customSources: customSourcesRef.current,
        activeUrl: activeTabRef.current?.pageUrl || null,
      }),
      setExpanded: (val: boolean) => {
        setExpanded(Boolean(val));
      },
      dispatchAction: (action: BrowserAction) => {
        const cur = activeTabRef.current;
        if (!cur) return { ok: false };

        switch (action.type) {
          case 'search':
            setShowHistory(false);
            setNativeAlert(null);
            setExpanded(true);
            runSearch(action.query, {
              source: action.source || (isInformationalWebQuery(action.query) ? 'web' : 'all'),
              filters: action.filters,
              autoSpeak: action.autoSpeak,
            });
            return { ok: true };
          case 'switch_source':
            setShowHistory(false);
            setNativeAlert(null);
            setExpanded(true);
            if (action.source.startsWith('custom:')) {
              setCustomSources((prev) => {
                const updated = prev.map((c) =>
                  c.id === action.source ? { ...c, enabled: true } : c
                );
                saveCustomBrowserSources(updated);
                return updated;
              });
            }
            handleSelectSource(action.source);
            return { ok: true };
          case 'filter_price':
            applyFilters({
              ...(action.minPrice !== undefined ? { minPrice: action.minPrice } : {}),
              ...(action.maxPrice !== undefined ? { maxPrice: action.maxPrice } : {}),
              ...(action.sort !== undefined ? { sort: action.sort } : {}),
            });
            return { ok: true };
          case 'toggle_mall':
            applyFilters({ mallOnly: action.mallOnly });
            return { ok: true };
          case 'compare_platforms': {
            setShowHistory(false);
            setNativeAlert(null);
            setExpanded(true);
            const q = (action.query || cur.query || '').trim();
            if (!q) {
              handleSelectSource('all');
              return { ok: true };
            }
            runSearch(q, { source: 'all', compareMode: true });
            return { ok: true };
          }
          case 'open_result': {
            if (cur.source === 'youtube') {
              const vid = cur.youtubeResults[action.index];
              if (vid) {
                openPageInternally(vid.watchUrl, vid.title, 'youtube');
                return { ok: true };
              }
            }
            const webItem = cur.webResults[action.index];
            if (webItem) {
              openPageInternally(webItem.url, webItem.title, cur.source);
              return { ok: true };
            }
            const fallbackYt = cur.youtubeResults[action.index];
            if (fallbackYt) {
              openPageInternally(fallbackYt.watchUrl, fallbackYt.title, 'youtube');
              return { ok: true };
            }
            const msg = isDirectWebViewSource(cur.source)
              ? `Đang hiển thị trang web trực tiếp của ${getSourceLabel(cur.source, customSourcesRef.current)}. Anh chạm trực tiếp vào sản phẩm mong muốn trên màn hình giúp em nhé.`
              : `Không tìm thấy kết quả số ${action.index + 1} trong danh sách hiện tại.`;
            onStatusToast?.(msg);
            return { ok: false, message: msg };
          }
          case 'open_url':
            setShowHistory(false);
            setNativeAlert(null);
            setExpanded(true);
            openPageInternally(action.url, action.label);
            return { ok: true };
          case 'refine_query': {
            const base = cur.query.trim();
            const nextQ = base ? `${base} ${action.appendTerms}` : action.appendTerms;
            runSearch(nextQ, { source: cur.source });
            return { ok: true };
          }
          case 'go_back':
            void handleGoBack();
            return { ok: true };
          case 'go_forward':
            handleGoForward();
            return { ok: true };
          case 'reload':
            handleReload();
            return { ok: true };
          case 'go_home':
            handleGoHome();
            return { ok: true };
          case 'close_browser':
            if (useNativeWv) nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
            onClose();
            return { ok: true };
          default:
            return { ok: false };
        }
      },
    }),
    [
      applyFilters,
      handleGoBack,
      handleGoForward,
      handleGoHome,
      handleReload,
      handleSelectSource,
      onClose,
      onStatusToast,
      openPageInternally,
      runSearch,
      useNativeWv,
    ]
  );

  const enabledCustomSources = useMemo(
    () => customSources.filter((c) => c.enabled),
    [customSources]
  );

  const visiblePlatformShortcuts = useMemo(() => {
    const core = BUILTIN_SOURCES.filter((s) => s.isEcommerce).map((s) => ({
      id: s.id as BrowserSourceId,
      name: s.label,
      domain: s.domain || '',
      packageName: s.packageName,
      accentClass: s.accentClass,
    }));
    const extras = enabledCustomSources.map((c) => ({
      id: c.id as BrowserSourceId,
      name: c.name,
      domain: c.domain,
      packageName: c.packageName,
      accentClass: 'from-teal-500 to-cyan-600',
    }));
    return [...core, ...extras];
  }, [enabledCustomSources]);

  const handleAddCustomSource = (e: React.FormEvent) => {
    e.preventDefault();
    setNewSourceError(null);
    const name = newSourceName.trim();
    const rawTpl = newSourceTemplate.trim();
    if (name.length < 2) {
      setNewSourceError('Nhập tên sàn hoặc website (tối thiểu 2 ký tự).');
      return;
    }
    const sampleUrl = rawTpl.includes('{query}') ? rawTpl.replace(/\{query\}/g, 'test') : rawTpl;
    const normalized = sanitizeHttpUrl(sampleUrl.startsWith('http') ? sampleUrl : `https://${sampleUrl}`);
    if (!normalized || !normalized.startsWith('https://')) {
      setNewSourceError('Chỉ hỗ trợ địa chỉ HTTPS hợp lệ (ví dụ: https://tiki.vn/search?q={query}).');
      return;
    }
    const finalTemplate = rawTpl.startsWith('https://') ? rawTpl : `https://${rawTpl.replace(/^http:\/\//i, '')}`;
    const domain = extractDomainFromUrl(normalized);
    const created: CustomBrowserSource = {
      id: `custom:${Date.now().toString(36)}`,
      name,
      domain,
      searchUrlTemplate: finalTemplate,
      enabled: true,
      builtin: false,
    };
    const updated = [...customSources, created];
    setCustomSources(updated);
    saveCustomBrowserSources(updated);
    setNewSourceName('');
    setNewSourceTemplate('');
    showFloatingToast({
      severity: 'success',
      title: 'Đã thêm nguồn tìm kiếm',
      message: `${name} (${domain}) đã được gắn vào thanh tab.`,
    });
  };

  if (!open || !activeTab) return null;

  const currentExternalUrl =
    activeTab.pageUrl ||
    (activeTab.videoId
      ? `https://www.youtube.com/watch?v=${activeTab.videoId}`
      : buildPlatformSearchUrl(activeTab.source, activeTab.query, activeTab.filters, customSources));
  const currentPackageHint =
    nativeAlert?.packageHint ||
    inferPackageForUrl(currentExternalUrl) ||
    BUILTIN_SOURCES.find((s) => s.id === activeTab.source)?.packageName ||
    customSources.find((c) => c.id === activeTab.source)?.packageName;
  const activeDomainLabel = activeTab.pageUrl
    ? extractDomainFromUrl(activeTab.pageUrl)
    : activeTab.videoId
      ? 'youtube.com'
      : getSourceLabel(activeTab.source, customSources);
  const canGoBack = activeTab.navIndex > 0 || (useNativeWv && Boolean(activeTab.pageUrl) && nativeCanGoBack);
  const canGoForward =
    activeTab.navIndex < activeTab.navStack.length - 1 ||
    (useNativeWv && Boolean(activeTab.pageUrl) && nativeCanGoForward);
  const activeFilterChips = describeActiveFilters(activeTab.filters);

  const sortOptions: Array<{ id: BrowserSortMode; label: string }> = [
    { id: 'relevance', label: 'Liên quan' },
    { id: 'price_asc', label: 'Giá thấp nhất' },
    { id: 'price_desc', label: 'Giá cao nhất' },
    { id: 'sales', label: 'Bán chạy' },
  ];

  const groupedWebByPlatform = (['shopee', 'tiktok', 'lazada', 'tiki', 'sendo', 'web'] as const)
    .map((key) => ({
      key,
      label:
        key === 'web'
          ? 'Website & cửa hàng'
          : BUILTIN_SOURCES.find((s) => s.id === key)?.label || key,
      items: activeTab.webResults.filter((r) =>
        key === 'web' ? !r.sourcePlatform || r.sourcePlatform === 'web' || r.sourcePlatform === 'other' : r.sourcePlatform === key
      ),
    }))
    .filter((g) => g.items.length > 0);

  const activeEcommerceMeta = BUILTIN_SOURCES.find(
    (s) => s.id === activeTab.source && s.isEcommerce
  );

  const isTrueFullscreen = Boolean(fullScreenMode && expanded && isTabActive);
  const compactFullscreenPageChrome = Boolean(isTrueFullscreen && activeTab.pageUrl && !showHistory);

  return (
    <section
      aria-label="Trình duyệt web và tìm kiếm đa sàn"
      data-no-tab-swipe="true"
      className={`app-card overflow-hidden flex flex-col border border-white/60 shadow-[0_18px_48px_rgba(37,99,235,0.18)] ${
        fullScreenMode
          ? isTrueFullscreen
            ? 'fixed inset-x-0 top-0 bottom-[calc(82px+env(safe-area-inset-bottom,0px))] lg:bottom-0 z-[36] rounded-none border-x-0 border-t-0'
            : 'h-[calc(100dvh-108px)] min-h-[480px]'
          : expanded
            ? 'min-h-[66vh] max-h-[80vh]'
            : 'min-h-[380px] max-h-[54vh]'
      }`}
      style={
        isTrueFullscreen
          ? { paddingTop: 'max(0.35rem, env(safe-area-inset-top, 0px))' }
          : undefined
      }
    >
      {/* 1. Multi-tab strip + Window actions */}
      <div className="px-2.5 pt-1.5 pb-1.5 bg-gradient-to-r from-sky-500/20 via-indigo-500/15 to-violet-500/20 border-b border-white/35 flex items-center gap-1.5 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar flex-1 min-w-0">
          {tabs.map((t) => {
            const isActive = t.id === activeTab.id;
            return (
              <div
                key={t.id}
                className={`group flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-bold shrink-0 max-w-[148px] border transition ${
                  isActive
                    ? 'bg-white/85 dark:bg-slate-800/90 border-sky-400/70 shadow-sm text-slate-900 dark:text-white'
                    : 'bg-white/30 dark:bg-slate-900/30 border-white/30 opacity-80 hover:opacity-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveTabId(t.id);
                    setShowHistory(false);
                    setNativeAlert(null);
                  }}
                  className="flex items-center gap-1 min-w-0 truncate cursor-pointer"
                >
                  <Globe className="w-3 h-3 text-sky-600 dark:text-sky-300 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleCloseTab(t.id)}
                    aria-label={`Đóng tab ${t.label}`}
                    className="p-0.5 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-600 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          {tabs.length < MAX_OPEN_TABS && (
            <button
              type="button"
              onClick={handleAddTab}
              aria-label="Mở tab trình duyệt mới"
              className="p-1.5 rounded-xl bg-white/40 hover:bg-white/70 dark:bg-slate-800/50 border border-white/40 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Thu gọn trình duyệt' : 'Mở rộng trình duyệt toàn màn hình'}
            className={`px-2 py-1.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              expanded
                ? 'bg-sky-600 text-white border-sky-400 shadow-sm'
                : 'bg-white/60 hover:bg-white/85 dark:bg-slate-800/70 border-white/50'
            }`}
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{expanded ? 'Thu gọn' : 'Toàn màn hình'}</span>
          </button>
          {!fullScreenMode && (
            <button
              type="button"
              onClick={() => {
                if (useNativeWv) {
                  nativeSetEmbeddedBrowserBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
                }
                onClose();
              }}
              aria-label="Đóng trình duyệt thu nhỏ"
              className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-700 dark:text-rose-300 border border-rose-300/50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Search input bar with Voice Mic (hidden in compact fullscreen webpage view) */}
      {!compactFullscreenPageChrome && (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(activeTab.inputValue, { fromUserInput: true });
        }}
        className="px-2.5 pt-2 pb-1.5 flex items-center gap-1.5 shrink-0"
      >
        <div className="flex items-center gap-1.5 flex-1 min-w-0 rounded-2xl bg-white/75 dark:bg-slate-900/70 border border-white/70 dark:border-slate-700/80 px-2.5 py-1.5 shadow-inner focus-within:ring-2 focus-within:ring-sky-400/70">
          <Search className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
          <input
            type="text"
            value={activeTab.inputValue}
            onChange={(e) =>
              updateTab(activeTab.id, (prev) => ({ ...prev, inputValue: e.target.value }))
            }
            placeholder="Tìm sản phẩm, nơi bán hoặc nhập URL..."
            className="w-full bg-transparent text-xs sm:text-sm font-medium outline-none min-w-0 placeholder:opacity-60"
          />
          {activeTab.inputValue && (
            <button
              type="button"
              onClick={() => updateTab(activeTab.id, (prev) => ({ ...prev, inputValue: '' }))}
              aria-label="Xóa ô tìm kiếm"
              className="p-0.5 rounded-full hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5 opacity-70" />
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleVoiceSearch}
            aria-label={voiceListening ? 'Dừng nghe giọng nói' : 'Tìm kiếm bằng giọng nói'}
            className={`p-1.5 rounded-xl transition cursor-pointer shrink-0 ${
              voiceListening
                ? 'bg-rose-500 text-white animate-pulse shadow-md'
                : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            {voiceListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
        </div>
        <button
          type="submit"
          className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer shrink-0"
        >
          Tìm
        </button>
      </form>
      )}

      {/* 3. Navigation bar + Address indicator + External app/browser actions */}
      <div className="px-2.5 pb-1.5 flex items-center justify-between gap-1.5 border-b border-white/30 shrink-0">
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleGoBack()}
            disabled={!canGoBack}
            aria-label="Quay lại"
            className="p-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-slate-800/60 disabled:opacity-35 cursor-pointer disabled:cursor-default"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleGoForward}
            disabled={!canGoForward}
            aria-label="Tiến tới"
            className="p-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-slate-800/60 disabled:opacity-35 cursor-pointer disabled:cursor-default"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleReload}
            aria-label="Tải lại trang"
            className="p-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-slate-800/60 cursor-pointer"
          >
            <RotateCw
              className={`w-3.5 h-3.5 ${
                activeTab.loadingSearch || iframeLoading || (nativeProgress > 0 && nativeProgress < 100)
                  ? 'animate-spin text-sky-600'
                  : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={handleGoHome}
            aria-label="Trang chủ trình duyệt"
            className="p-1.5 rounded-xl hover:bg-white/50 dark:hover:bg-slate-800/60 cursor-pointer"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 min-w-0 flex-1 px-2 py-1 rounded-xl bg-white/45 dark:bg-slate-900/45 border border-white/40 text-[11px]">
          <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-semibold truncate">{activeDomainLabel}</span>
          {activeTab.pageUrl && (
            <button
              type="button"
              onClick={() => {
                const snap: NavSnapshot = {
                  source: isDirectWebViewSource(activeTab.source) ? 'all' : activeTab.source,
                  query: activeTab.query,
                  pageUrl: null,
                  pageTitle: activeTab.query || 'Kết quả',
                  videoId: null,
                  compareMode: false,
                };
                const nav = pushSnapshot(activeTab, snap);
                setNativeAlert(null);
                updateTab(activeTab.id, (prev) => ({ ...prev, ...snap, inputValue: prev.query, ...nav }));
              }}
              className="ml-auto text-[10px] font-bold text-sky-700 dark:text-sky-300 underline shrink-0 cursor-pointer"
            >
              Kết quả
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            aria-label="Lịch sử tìm kiếm"
            className={`p-1.5 rounded-xl border cursor-pointer ${
              showHistory
                ? 'bg-sky-500 text-white border-sky-400'
                : 'bg-white/45 dark:bg-slate-800/55 border-white/40 hover:bg-white/75'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
          {currentPackageHint && (
            <button
              type="button"
              onClick={() => void nativeOpenOfficialAppOrWeb(currentExternalUrl, currentPackageHint)}
              title="Mở bằng ứng dụng chính thức"
              className="px-2 py-1 rounded-xl bg-white/55 dark:bg-slate-800/65 hover:bg-white/85 border border-white/50 text-[10px] font-extrabold flex items-center gap-1 cursor-pointer"
            >
              <Smartphone className="w-3 h-3 text-indigo-600 dark:text-indigo-300" />
              <span className="hidden sm:inline">App</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void nativeOpenExternalUrl(currentExternalUrl)}
            title="Mở bằng trình duyệt ngoài"
            className="px-2 py-1 rounded-xl bg-white/55 dark:bg-slate-800/65 hover:bg-white/85 border border-white/50 text-[10px] font-extrabold flex items-center gap-1 cursor-pointer"
          >
            <ExternalLink className="w-3 h-3 text-sky-600 dark:text-sky-300" />
            <span className="hidden sm:inline">Ngoài</span>
          </button>
        </div>
      </div>

      {/* 4. Platform source category tabs */}
      <div className="px-2.5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/25 bg-white/20 dark:bg-slate-900/20 shrink-0">
        {BUILTIN_SOURCES.filter((s) => s.id !== 'more').map((src) => {
          const active = activeTab.source === src.id;
          return (
            <button
              key={src.id}
              type="button"
              onClick={() => handleSelectSource(src.id)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold shrink-0 transition cursor-pointer border ${
                active
                  ? `bg-gradient-to-r ${src.accentClass} text-white border-transparent shadow-md`
                  : 'bg-white/55 dark:bg-slate-800/55 border-white/50 hover:bg-white/80'
              }`}
            >
              {src.label}
            </button>
          );
        })}
        {enabledCustomSources.map((cs) => {
          const active = activeTab.source === cs.id;
          return (
            <button
              key={cs.id}
              type="button"
              onClick={() => handleSelectSource(cs.id)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold shrink-0 transition cursor-pointer border ${
                active
                  ? 'bg-gradient-to-r from-teal-500 to-cyan-600 text-white border-transparent shadow-md'
                  : 'bg-white/55 dark:bg-slate-800/55 border-white/50 hover:bg-white/80'
              }`}
            >
              {cs.name}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => handleSelectSource('more')}
          className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold shrink-0 transition cursor-pointer border flex items-center gap-1 ${
            activeTab.source === 'more'
              ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white border-transparent shadow-md'
              : 'bg-white/45 dark:bg-slate-800/45 border-dashed border-slate-400/60 hover:bg-white/75'
          }`}
        >
          <Plus className="w-3 h-3" />
          Mở rộng
        </button>
      </div>

      {/* Dedicated Open App button for active E-Commerce platform (hidden when already expanded in webpage view) */}
      {activeEcommerceMeta && !compactFullscreenPageChrome && (
        <div className="px-2.5 py-1 bg-white/35 dark:bg-slate-900/40 border-b border-white/25 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-bold truncate">
            Sàn {activeEcommerceMeta.label}
            {activeTab.query ? `: "${activeTab.query}"` : ''}
          </span>
          <button
            type="button"
            onClick={() =>
              void nativeOpenOfficialAppOrWeb(
                buildPlatformSearchUrl(
                  activeEcommerceMeta.id,
                  activeTab.query,
                  activeTab.filters,
                  customSources
                ),
                activeEcommerceMeta.packageName
              )
            }
            className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold text-white bg-gradient-to-r ${activeEcommerceMeta.accentClass} shadow-sm flex items-center gap-1 shrink-0 cursor-pointer`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Mở app {activeEcommerceMeta.label}</span>
          </button>
        </div>
      )}

      {/* 5. Quick filter bar when a search query is active */}
      {activeTab.query && !compactFullscreenPageChrome && activeTab.source !== 'more' && activeTab.source !== 'youtube' && !showHistory && (
        <div className="px-2.5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/25 text-[10px] shrink-0">
          {sortOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => applyFilters({ sort: opt.id })}
              className={`px-2 py-1 rounded-lg font-bold shrink-0 cursor-pointer border ${
                activeTab.filters.sort === opt.id
                  ? 'bg-sky-600 text-white border-sky-500'
                  : 'bg-white/50 dark:bg-slate-800/50 border-white/40'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => applyFilters({ mallOnly: !activeTab.filters.mallOnly })}
            className={`px-2 py-1 rounded-lg font-bold shrink-0 cursor-pointer border ${
              activeTab.filters.mallOnly
                ? 'bg-rose-600 text-white border-rose-500'
                : 'bg-white/50 dark:bg-slate-800/50 border-white/40'
            }`}
          >
            Chính hãng / Mall
          </button>
          {[200_000, 500_000, 1_000_000].map((cap) => (
            <button
              key={cap}
              type="button"
              onClick={() =>
                applyFilters({
                  maxPrice: activeTab.filters.maxPrice === cap ? undefined : cap,
                  minPrice: undefined,
                })
              }
              className={`px-2 py-1 rounded-lg font-bold shrink-0 cursor-pointer border ${
                activeTab.filters.maxPrice === cap
                  ? 'bg-violet-600 text-white border-violet-500'
                  : 'bg-white/50 dark:bg-slate-800/50 border-white/40'
              }`}
            >
              ≤ {formatCompactVnd(cap)}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              runSearch(activeTab.query, {
                source: 'all',
                compareMode: !activeTab.compareMode,
              })
            }
            className={`px-2 py-1 rounded-lg font-bold shrink-0 cursor-pointer border flex items-center gap-1 ${
              activeTab.compareMode && activeTab.source === 'all'
                ? 'bg-amber-500 text-white border-amber-400'
                : 'bg-white/50 dark:bg-slate-800/50 border-white/40'
            }`}
          >
            <Scale className="w-3 h-3" />
            So sánh sàn
          </button>
          {activeFilterChips.length > 0 && (
            <button
              type="button"
              onClick={() => applyFilters({}, true)}
              className="px-2 py-1 rounded-lg font-bold text-rose-600 dark:text-rose-300 underline shrink-0 cursor-pointer"
            >
              Xóa lọc
            </button>
          )}
        </div>
      )}

      {/* Progress hairline for native WebView */}
      {useNativeWv && nativeProgress > 0 && nativeProgress < 100 && (
        <div className="h-0.5 w-full bg-sky-100 overflow-hidden shrink-0">
          <div
            className="h-full bg-gradient-to-r from-sky-500 via-cyan-400 to-violet-500 transition-all duration-150"
            style={{ width: `${nativeProgress}%` }}
          />
        </div>
      )}

      {/* Non-fatal WebView notice (CAPTCHA, login wall, or official app link) */}
      {nativeAlert && !nativeAlert.fatal && !showHistory && (
        <div className="px-3 py-2 bg-amber-500/20 border-b border-amber-400/50 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
            <span className="font-bold leading-snug">{nativeAlert.message}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {currentPackageHint && (
              <button
                type="button"
                onClick={() => void nativeOpenOfficialAppOrWeb(nativeAlert.url || currentExternalUrl, currentPackageHint)}
                className="btn-glass-3d px-2.5 py-1 text-[10px] font-extrabold cursor-pointer"
              >
                Mở bằng app chính thức
              </button>
            )}
            <button
              type="button"
              onClick={() => void nativeOpenExternalUrl(nativeAlert.url || currentExternalUrl)}
              className="btn-glass-secondary px-2 py-1 text-[10px] font-bold cursor-pointer"
            >
              Trình duyệt ngoài
            </button>
            <button
              type="button"
              onClick={() => setNativeAlert(null)}
              aria-label="Đóng thông báo"
              className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* 6. Main content viewport */}
      <div className="flex-1 min-h-0 overflow-y-auto relative bg-white/35 dark:bg-slate-950/35">
        {/* Offline recovery state */}
        {!isOnline ? (
          <div className="p-6 flex flex-col items-center justify-center text-center gap-3 min-h-[260px]">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-300">
              <WifiOff className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-xs">
              <p className="text-sm font-extrabold">Không có kết nối Internet</p>
              <p className="text-xs app-text-muted">
                Vui lòng bật Wi-Fi hoặc dữ liệu di động rồi bấm tải lại trang.
              </p>
            </div>
            <button
              type="button"
              onClick={handleReload}
              className="btn-glass-3d px-4 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Tải lại
            </button>
          </div>
        ) : showHistory ? (
          /* Search History Panel */
          <div className="p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-600" />
                Lịch sử tìm kiếm ({history.length})
              </h3>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearBrowserHistoryStorage();
                    setHistory([]);
                  }}
                  className="text-[11px] font-bold text-rose-600 dark:text-rose-300 flex items-center gap-1 hover:underline cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Xóa lịch sử
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <p className="text-xs app-text-muted py-8 text-center">
                Chưa có lịch sử tìm kiếm nào.
              </p>
            ) : (
              <div className="space-y-1.5">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="app-card-muted px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowHistory(false);
                        if (item.url && looksLikeDirectUrl(item.query)) {
                          openPageInternally(item.url, item.title || item.query, item.source);
                        } else {
                          runSearch(item.query, { source: item.source });
                        }
                      }}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <p className="text-xs font-bold truncate">{item.query}</p>
                      <p className="text-[10px] app-text-muted truncate">
                        {getSourceLabel(item.source, customSources)} ·{' '}
                        {new Date(item.timestamp).toLocaleString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          day: '2-digit',
                          month: '2-digit',
                        })}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = history.filter((h) => h.id !== item.id);
                        setHistory(next);
                        saveBrowserHistory(next);
                      }}
                      aria-label="Xóa mục lịch sử"
                      className="p-1 rounded-lg hover:bg-rose-500/15 text-slate-500 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : nativeAlert && nativeAlert.fatal ? (
          /* Fatal Native WebView Error / SSL Certificate Rejection */
          <div className="p-6 flex flex-col items-center justify-center text-center gap-3 min-h-[260px]">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                nativeAlert.kind === 'ssl_error'
                  ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                  : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
              }`}
            >
              {nativeAlert.kind === 'ssl_error' ? (
                <ShieldAlert className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1 max-w-sm">
              <p className="text-sm font-extrabold">
                {nativeAlert.kind === 'ssl_error'
                  ? 'Kết nối không an toàn (HTTPS)'
                  : 'Không thể tải trang trong WebView'}
              </p>
              <p className="text-xs app-text-muted">{nativeAlert.message}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {nativeAlert.kind !== 'ssl_error' && (
                <button
                  type="button"
                  onClick={handleReload}
                  className="btn-glass-3d px-3.5 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  Tải lại
                </button>
              )}
              {nativeAlert.kind !== 'ssl_error' && currentPackageHint && (
                <button
                  type="button"
                  onClick={() =>
                    void nativeOpenOfficialAppOrWeb(nativeAlert.url || currentExternalUrl, currentPackageHint)
                  }
                  className="btn-glass-secondary px-3 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Mở bằng ứng dụng chính thức
                </button>
              )}
              {nativeAlert.kind !== 'ssl_error' && (
                <button
                  type="button"
                  onClick={() => void nativeOpenExternalUrl(nativeAlert.url || currentExternalUrl)}
                  className="btn-glass-secondary px-3 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Mở trình duyệt ngoài
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleGoBack()}
                className="btn-glass-secondary px-3 py-2 text-xs font-bold cursor-pointer"
              >
                Quay lại
              </button>
            </div>
          </div>
        ) : activeTab.source === 'more' ? (
          /* Tab 8: Extensible Custom Sources Manager */
          <div className="p-3 space-y-3">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wide flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-teal-600" />
                Mở rộng sàn & website tìm kiếm
              </h3>
              <p className="text-[11px] app-text-muted mt-0.5">
                Bật các nguồn gợi ý hoặc thêm bất kỳ website HTTPS nào để hiện thành tab riêng.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {customSources.map((cs) => (
                <div
                  key={cs.id}
                  className="app-card-muted px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold truncate">{cs.name}</p>
                    <p className="text-[10px] app-text-muted truncate">{cs.domain}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const updated = customSources.map((x) =>
                          x.id === cs.id ? { ...x, enabled: !x.enabled } : x
                        );
                        setCustomSources(updated);
                        saveCustomBrowserSources(updated);
                      }}
                      className={`px-2.5 py-1 rounded-xl text-[10px] font-extrabold cursor-pointer ${
                        cs.enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white/70 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-white/50'
                      }`}
                    >
                      {cs.enabled ? 'Đang bật' : 'Thêm tab'}
                    </button>
                    {!cs.builtin && (
                      <button
                        type="button"
                        onClick={() => {
                          const updated = customSources.filter((x) => x.id !== cs.id);
                          setCustomSources(updated);
                          saveCustomBrowserSources(updated);
                        }}
                        aria-label={`Xóa nguồn ${cs.name}`}
                        className="p-1 rounded-lg text-rose-600 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddCustomSource} className="app-card-muted p-3 space-y-2">
              <p className="text-xs font-extrabold">Thêm website / sàn tùy chỉnh (HTTPS)</p>
              <input
                type="text"
                value={newSourceName}
                onChange={(e) => setNewSourceName(e.target.value)}
                placeholder="Tên hiển thị (vd: Alibaba, 1688, Vật Giá)"
                className="w-full rounded-xl bg-white/80 dark:bg-slate-900/70 border border-white/60 px-3 py-1.5 text-xs outline-none"
              />
              <input
                type="text"
                value={newSourceTemplate}
                onChange={(e) => setNewSourceTemplate(e.target.value)}
                placeholder="Mẫu URL tìm kiếm (vd: https://example.com/search?q={query})"
                className="w-full rounded-xl bg-white/80 dark:bg-slate-900/70 border border-white/60 px-3 py-1.5 text-xs outline-none"
              />
              {newSourceError && (
                <p className="text-[11px] font-bold text-rose-600 dark:text-rose-300">
                  {newSourceError}
                </p>
              )}
              <button
                type="submit"
                className="btn-glass-3d px-3.5 py-1.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Lưu nguồn tìm kiếm
              </button>
            </form>
          </div>
        ) : activeTab.videoId ? (
          /* Inline YouTube Video Player */
          <div className="p-3 space-y-2.5">
            <div className="aspect-video w-full rounded-2xl overflow-hidden bg-black shadow-lg">
              <iframe
                key={`${activeTab.videoId}-${activeTab.reloadNonce}`}
                src={`https://www.youtube-nocookie.com/embed/${activeTab.videoId}?rel=0&playsinline=1`}
                title={activeTab.pageTitle}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold min-w-0 flex-1 line-clamp-2">
                {activeTab.pageTitle}
              </p>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleGoBack()}
                  className="btn-glass-secondary px-2.5 py-1.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Đóng video
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void nativeOpenOfficialAppOrWeb(
                      `https://www.youtube.com/watch?v=${activeTab.videoId}`,
                      'com.google.android.youtube'
                    )
                  }
                  className="btn-glass-secondary px-2.5 py-1.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Mở trên YouTube
                </button>
              </div>
            </div>
          </div>
        ) : activeTab.pageUrl ? (
          /* Embedded Webpage View (Native Android WebView slot OR Web preview iframe / honest fallback) */
          <div className="flex flex-col h-full min-h-[340px]">
            {useNativeWv ? (
              <div
                ref={viewportRef}
                className="flex-1 min-h-0 w-full bg-white flex items-center justify-center"
              >
                <p className="text-xs text-slate-500 font-semibold">
                  Đang tải {extractDomainFromUrl(activeTab.pageUrl)}...
                </p>
              </div>
            ) : isKnownIframeBlockedUrl(activeTab.pageUrl) ? (
              <div className="flex-1 p-5 flex flex-col items-center justify-center text-center gap-3 min-h-[280px]">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-500/25 to-violet-500/25 border border-white/60 flex items-center justify-center">
                  <Store className="w-6 h-6 text-sky-700 dark:text-sky-300" />
                </div>
                <div className="space-y-1 max-w-md">
                  <p className="text-sm font-extrabold">
                    {extractDomainFromUrl(activeTab.pageUrl)} chặn nhúng khung Web (iframe)
                  </p>
                  <p className="text-xs app-text-muted leading-relaxed">
                    Trên bản xem trước trình duyệt web, nền tảng này gửi chính sách bảo mật chặn
                    nhúng trong iframe. Khi chạy bằng <strong>APK Android</strong>, trang sẽ mở trực
                    tiếp trong <strong>Android WebView nội bộ</strong> có hỗ trợ cookie & đăng nhập.
                  </p>
                  {activeFilterChips.length > 0 && (
                    <p className="text-[11px] font-bold text-sky-700 dark:text-sky-300 pt-1">
                      Bộ lọc đã gắn sẵn vào URL: {activeFilterChips.join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {currentPackageHint && (
                    <button
                      type="button"
                      onClick={() =>
                        void nativeOpenOfficialAppOrWeb(activeTab.pageUrl!, currentPackageHint)
                      }
                      className="btn-glass-3d px-3.5 py-2 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {`Mở app ${getSourceLabel(activeTab.source, customSources)}`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void nativeOpenExternalUrl(activeTab.pageUrl!)}
                    className="btn-glass-secondary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Mở bằng trình duyệt ngoài
                  </button>
                  <button
                    type="button"
                    onClick={handleReload}
                    className="btn-glass-secondary px-3 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Tải lại
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-[320px] relative bg-white">
                <iframe
                  key={`${activeTab.pageUrl}-${activeTab.reloadNonce}`}
                  src={activeTab.pageUrl}
                  title={activeTab.pageTitle}
                  onLoad={() => setIframeLoading(false)}
                  onError={() => setIframeLoading(false)}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="w-full h-full min-h-[340px] border-0"
                />
                <div className="px-3 py-1.5 bg-slate-900/75 text-white text-[10px] flex items-center justify-between gap-2">
                  <span className="truncate">
                    Nếu trang hiển thị trắng do chặn nhúng, bấm mở ngoài.
                  </span>
                  <button
                    type="button"
                    onClick={() => void nativeOpenExternalUrl(activeTab.pageUrl!)}
                    className="font-bold underline shrink-0 cursor-pointer"
                  >
                    Mở ngoài
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : !activeTab.query ? (
          /* Home Screen of Mini Browser */
          <div className="p-3.5 space-y-3.5">
            <div className="app-card-muted p-3 space-y-1">
              <p className="text-xs font-extrabold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-300" />
                Trung tâm tìm kiếm đa sàn nội bộ
              </p>
              <p className="text-[11px] app-text-muted leading-relaxed">
                Gõ từ khóa, nhập URL, bấm micro hoặc ra lệnh trực tiếp cho Trợ lý. Mọi kết quả đều
                dùng tìm kiếm thật và liên kết công khai chính thức — không tạo sản phẩm hay giá giả.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-75">
                Gợi ý tìm nhanh
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_SEARCH_QUERIES.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() =>
                      runSearch(q, {
                        source: activeTab.source === 'more' ? 'all' : activeTab.source,
                      })
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white/65 dark:bg-slate-800/65 hover:bg-white border border-white/60 text-[11px] font-bold cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-75">
                Mở nhanh sàn chính thức
              </p>
              <div className="grid grid-cols-6 sm:grid-cols-5 gap-2">
                {visiblePlatformShortcuts.map((p, idx) => {
                  const homeUrl = buildPlatformSearchUrl(p.id, '', DEFAULT_BROWSER_FILTERS, customSources);
                  const spanCls =
                    visiblePlatformShortcuts.length === 5
                      ? idx < 2
                        ? 'col-span-3 sm:col-span-1'
                        : 'col-span-2 sm:col-span-1'
                      : 'col-span-3 sm:col-span-1';
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openPageInternally(homeUrl, p.name, p.id)}
                      className={`${spanCls} rounded-2xl p-2.5 text-left text-white bg-gradient-to-br ${p.accentClass} shadow-md hover:brightness-105 transition cursor-pointer`}
                    >
                      <p className="text-xs font-extrabold truncate">{p.name}</p>
                      <p className="text-[10px] opacity-85 truncate">{p.domain}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {history.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-75">
                    Tìm gần đây
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowHistory(true)}
                    className="text-[10px] font-bold text-sky-700 dark:text-sky-300 underline cursor-pointer"
                  >
                    Xem tất cả
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {history.slice(0, 6).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => runSearch(h.query, { source: h.source })}
                      className="px-2.5 py-1 rounded-xl bg-white/50 dark:bg-slate-900/45 border border-white/40 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Clock className="w-3 h-3 opacity-60" />
                      <span className="truncate max-w-[160px]">{h.query}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Query Results for Tabs: Tất cả / Web / YouTube */
          <div className="p-3 space-y-3">
            {/* Loading indicator */}
            {activeTab.loadingSearch && (
              <div className="app-card-muted p-3 flex items-center gap-2 text-xs font-bold">
                <RotateCw className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                <span>
                  Đang tìm kết quả thực tế cho &ldquo;{activeTab.query}&rdquo;...
                </span>
              </div>
            )}

            {/* Honest API fallback notice */}
            {activeTab.searchError && (
              <div className="app-card-muted p-3 border border-amber-400/50 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold flex-1 min-w-0">{activeTab.searchError}</span>
                <button
                  type="button"
                  onClick={handleReload}
                  className="btn-glass-secondary px-2.5 py-1 text-[10px] font-bold cursor-pointer"
                >
                  Thử lại
                </button>
              </div>
            )}

            {/* Transparent Multi-Platform Comparison Panel (when Compare mode is ON in tab Tất cả) */}
            {activeTab.source === 'all' && activeTab.compareMode && (
              <div className="app-card-muted p-3 border border-amber-400/60 bg-amber-500/10 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold flex items-center gap-1.5">
                      <Scale className="w-3.5 h-3.5 text-amber-600" />
                      Đối chiếu nhanh đa sàn: &ldquo;{activeTab.query}&rdquo;
                    </p>
                    <p className="text-[10px] app-text-muted mt-0.5 leading-relaxed">
                      Ứng dụng hiện mở trang tìm kiếm công khai chính thức (chưa tích hợp API báo
                      giá trực tiếp của sàn), vì vậy không tạo bảng giá giả. Chạm từng sàn để đối
                      chiếu giá thật theo cùng bộ lọc.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateTab(activeTab.id, (prev) => ({ ...prev, compareMode: false }))}
                    className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                    aria-label="Đóng khung đối chiếu"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {activeFilterChips.length > 0 && (
                  <p className="text-[10px] font-bold text-sky-700 dark:text-sky-300">
                    Đang áp dụng: {activeFilterChips.join(' · ')}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {visiblePlatformShortcuts.map((p) => {
                    const url = buildPlatformSearchUrl(p.id, activeTab.query, activeTab.filters, customSources);
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl bg-white/75 dark:bg-slate-900/65 border border-white/60 px-2.5 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold truncate">{p.name}</p>
                          <p className="text-[10px] app-text-muted truncate">Trang tìm kiếm thật</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSelectSource(p.id)}
                            className="btn-glass-3d px-2.5 py-1 text-[10px] font-extrabold cursor-pointer"
                          >
                            Xem tab
                          </button>
                          <button
                            type="button"
                            onClick={() => void nativeOpenOfficialAppOrWeb(url, p.packageName)}
                            className="p-1.5 rounded-lg bg-white/70 dark:bg-slate-800 border border-white/50 cursor-pointer"
                            title={`Mở ${p.name}`}
                          >
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Clean grouped Marketplace frames in Tab Tất cả */}
            {activeTab.source === 'all' && !activeTab.compareMode && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-80 flex items-center gap-1">
                    <Store className="w-3.5 h-3.5 text-sky-600" />
                    <span>Khung sàn mua sắm cho &ldquo;{activeTab.query}&rdquo;</span>
                  </p>
                  <span className="text-[10px] app-text-muted">Chạm sàn để xem ngay</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {visiblePlatformShortcuts.map((p) => {
                    const platformUrl = buildPlatformSearchUrl(
                      p.id,
                      activeTab.query,
                      activeTab.filters,
                      customSources
                    );
                    const platformItems = activeTab.webResults.filter(
                      (r) => r.sourcePlatform === p.id
                    );
                    return (
                      <div
                        key={p.id}
                        className="rounded-2xl overflow-hidden border border-white/60 bg-white/55 dark:bg-slate-900/55 shadow-sm flex flex-col"
                      >
                        <div
                          className={`px-3 py-2 text-white bg-gradient-to-r ${p.accentClass} flex items-center justify-between gap-2`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectSource(p.id)}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <p className="text-xs font-extrabold truncate">{p.name}</p>
                            <p className="text-[10px] opacity-90 truncate">
                              Tìm &ldquo;{activeTab.query}&rdquo;
                              {platformItems.length > 0 ? ` · ${platformItems.length} kết quả` : ''}
                            </p>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSelectSource(p.id)}
                              className="px-2 py-1 rounded-lg bg-white/25 hover:bg-white/35 text-[10px] font-extrabold cursor-pointer"
                            >
                              Mở sàn
                            </button>
                            {p.packageName && (
                              <button
                                type="button"
                                onClick={() =>
                                  void nativeOpenOfficialAppOrWeb(platformUrl, p.packageName)
                                }
                                aria-label={`Mở app ${p.name}`}
                                className="p-1.5 rounded-lg bg-white/20 hover:bg-white/30 cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {platformItems.length > 0 ? (
                          <div className="p-2 space-y-1.5">
                            {platformItems.slice(0, 3).map((item, idx) => (
                              <button
                                key={`${item.url}-${idx}`}
                                type="button"
                                onClick={() => openPageInternally(item.url, item.title, p.id)}
                                className="w-full text-left px-2.5 py-1.5 rounded-xl bg-white/75 dark:bg-slate-800/75 hover:bg-white dark:hover:bg-slate-800 border border-white/60 transition cursor-pointer"
                              >
                                <p className="text-[11px] font-bold text-sky-800 dark:text-sky-200 line-clamp-1">
                                  {item.title}
                                </p>
                                {item.snippet && (
                                  <p className="text-[10px] app-text-muted line-clamp-1">
                                    {item.snippet}
                                  </p>
                                )}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSelectSource(p.id)}
                            className="px-3 py-2 text-left text-[11px] app-text-muted hover:text-sky-700 dark:hover:text-sky-300 transition cursor-pointer"
                          >
                            Mở trang tìm kiếm trực tiếp trên {p.name} cho &ldquo;{activeTab.query}&rdquo;
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Web results (non-marketplace websites in Tab Tất cả, full list in Tab Web) */}
            {(activeTab.source === 'all' || activeTab.source === 'web') && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-80 flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5 text-sky-600" />
                    {activeTab.source === 'all'
                      ? 'Website & cửa hàng gợi ý'
                      : 'Kết quả Web thực tế'}
                    {activeTab.webResults.length > 0 && activeTab.source === 'web'
                      ? ` (${activeTab.webResults.length})`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      openPageInternally(
                        buildPlatformSearchUrl('web', activeTab.query, activeTab.filters, customSources),
                        `Google: ${activeTab.query}`,
                        'web'
                      )
                    }
                    className="text-[10px] font-extrabold text-sky-700 dark:text-sky-300 underline cursor-pointer"
                  >
                    Mở trang Google
                  </button>
                </div>

                {activeTab.webSummary && (
                  <div className="app-card-muted p-2.5 text-xs leading-relaxed border border-sky-300/40 space-y-2">
                    <p>{activeTab.webSummary}</p>
                    <div className="flex items-center gap-2 pt-1 border-t border-white/30">
                      <button
                        type="button"
                        onClick={() => {
                          const src = activeTab.webResults?.[0]?.domain;
                          const suffix = src ? ` Nguồn tham khảo: ${src}.` : '';
                          speakVietnamese(`${activeTab.webSummary || ''}${suffix}`, {
                            enabled: true,
                            interrupt: true,
                          });
                        }}
                        className="btn-glass-3d min-h-[28px] px-2.5 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Đọc kết quả</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => stopAllSpeech()}
                        className="btn-glass-3d min-h-[28px] px-2.5 text-[11px] font-bold cursor-pointer"
                      >
                        Dừng đọc
                      </button>
                    </div>
                  </div>
                )}

                {activeTab.webNotice && !activeTab.loadingSearch && (
                  <p className="text-[11px] app-text-muted app-card-muted p-2.5">
                    {activeTab.webNotice}
                  </p>
                )}

                {activeTab.source === 'all'
                  ? groupedWebByPlatform
                      .filter((group) => group.key === 'web')
                      .map((group) => (
                        <div key={group.key} className="space-y-1.5">
                          {group.items.map((item, idx) => (
                            <div
                              key={`${item.url}-${idx}`}
                              className="app-card-muted px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/75 dark:hover:bg-slate-800/70 transition"
                            >
                              <button
                                type="button"
                                onClick={() => openPageInternally(item.url, item.title, activeTab.source)}
                                className="text-left min-w-0 flex-1 cursor-pointer"
                              >
                                <p className="text-xs font-extrabold text-sky-800 dark:text-sky-200 line-clamp-1">
                                  {item.title}
                                </p>
                                <p className="text-[10px] app-text-muted truncate">{item.domain}</p>
                              </button>
                              <button
                                type="button"
                                onClick={() => void nativeOpenExternalUrl(item.url)}
                                aria-label={`Mở ngoài ${item.title}`}
                                className="p-1.5 rounded-lg hover:bg-white/60 shrink-0 cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ))
                  : activeTab.webResults.map((item, idx) => (
                      <div
                        key={`${item.url}-${idx}`}
                        className="app-card-muted px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/75 dark:hover:bg-slate-800/70 transition"
                      >
                        <button
                          type="button"
                          onClick={() => openPageInternally(item.url, item.title, 'web')}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <p className="text-xs font-extrabold text-sky-800 dark:text-sky-200 line-clamp-2">
                            {idx + 1}. {item.title}
                          </p>
                          <p className="text-[10px] app-text-muted truncate mt-0.5">{item.domain}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void nativeOpenExternalUrl(item.url)}
                          aria-label={`Mở ngoài ${item.title}`}
                          className="p-1.5 rounded-lg hover:bg-white/60 shrink-0 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                        </button>
                      </div>
                    ))}
              </div>
            )}

            {/* YouTube video results (for Tab Tất cả and Tab YouTube) */}
            {(activeTab.source === 'all' || activeTab.source === 'youtube') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide opacity-80 flex items-center gap-1">
                    <Play className="w-3.5 h-3.5 text-red-600" />
                    Video YouTube
                    {activeTab.youtubeResults.length > 0
                      ? ` (${activeTab.youtubeResults.length})`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      openPageInternally(
                        buildPlatformSearchUrl('youtube', activeTab.query, activeTab.filters, customSources),
                        `YouTube: ${activeTab.query}`,
                        'youtube'
                      )
                    }
                    className="text-[10px] font-extrabold text-red-600 dark:text-red-300 underline cursor-pointer"
                  >
                    Mở trang YouTube
                  </button>
                </div>

                {activeTab.youtubeResults.length === 0 && !activeTab.loadingSearch ? (
                  <p className="text-[11px] app-text-muted app-card-muted p-2.5">
                    Chưa lấy được danh sách video YouTube cho từ khóa này. Bạn có thể bấm &ldquo;Mở
                    trang YouTube&rdquo; ở trên.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(activeTab.source === 'all'
                      ? activeTab.youtubeResults.slice(0, 4)
                      : activeTab.youtubeResults
                    ).map((vid) => (
                      <button
                        key={vid.videoId}
                        type="button"
                        onClick={() => openPageInternally(vid.watchUrl, vid.title, 'youtube')}
                        className="app-card-muted overflow-hidden text-left flex gap-2.5 p-2 hover:bg-white/80 dark:hover:bg-slate-800/75 transition cursor-pointer"
                      >
                        <div className="relative w-28 h-16 rounded-xl overflow-hidden bg-slate-900 shrink-0">
                          <img
                            src={vid.thumbnailUrl}
                            alt={vid.title}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                            <Play className="w-5 h-5 text-white fill-white drop-shadow" />
                          </span>
                        </div>
                        <div className="min-w-0 flex-1 py-0.5">
                          <p className="text-[11px] font-extrabold line-clamp-2 leading-snug">
                            {vid.title}
                          </p>
                          <p className="text-[10px] app-text-muted truncate mt-1">{vid.channel}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
});

AssistantMiniBrowser.displayName = 'AssistantMiniBrowser';
