import {
  isNativeAndroid,
  nativeOpenApp,
  nativeOpenExternalUrl,
  nativeOpenYouTubeMedia,
  nativeResolveYouTubeTrack,
} from '../utils/capacitorBridge';
import { getApiBaseUrl, resolveApiUrl } from '../utils/aiDiagnostics';
import { loadServiceApiKeys } from './serviceKeys';

export type MediaItemKind = 'music' | 'movie';
export type MediaSourceId = 'youtube' | 'youtube_music' | 'itunes_preview' | 'external_search';

export interface MediaExternalOption {
  id: 'youtube' | 'youtube_music' | 'zing_mp3' | 'browser';
  label: string;
  url: string;
  androidAppQuery?: string;
}

export interface MediaTrackItem {
  id: string;
  kind: MediaItemKind;
  title: string;
  artist: string;
  sourceId: MediaSourceId;
  sourceLabel: string;
  thumbnailUrl?: string;
  /** True ONLY when an actual audio stream URL or verified YouTube videoId exists. */
  playableInApp: boolean;
  /** True when only a search results link is available (never fake "Now Playing"). */
  isSearchOnly: boolean;
  /** Verified YouTube 11-char videoId returned from YouTube Data API v3 or server search. */
  youtubeVideoId?: string;
  /** Verified direct legal audio stream (e.g. Apple iTunes 30-second AAC preview). */
  audioPreviewUrl?: string;
  /** Real reported duration in seconds (undefined if unknown — never hardcode fake 4:00). */
  durationSec?: number;
  externalUrl: string;
  externalOptions: MediaExternalOption[];
}

export interface MediaSearchResult {
  ok: boolean;
  query: string;
  kind: MediaItemKind;
  items: MediaTrackItem[];
  playableItems: MediaTrackItem[];
  fallbackSearchUrl: string;
  externalOptions: MediaExternalOption[];
  note: string;
}

const VALID_YT_ID = /^[a-zA-Z0-9_-]{11}$/;

export function buildOfficialExternalOptions(
  query: string,
  kind: MediaItemKind,
  youtubeVideoId?: string
): MediaExternalOption[] {
  const cleanQ = encodeURIComponent(query.trim());
  const ytUrl =
    youtubeVideoId && VALID_YT_ID.test(youtubeVideoId)
      ? `https://www.youtube.com/watch?v=${youtubeVideoId}`
      : `https://www.youtube.com/results?search_query=${cleanQ}`;
  const ytMusicUrl =
    youtubeVideoId && VALID_YT_ID.test(youtubeVideoId)
      ? `https://music.youtube.com/watch?v=${youtubeVideoId}`
      : `https://music.youtube.com/search?q=${cleanQ}`;

  const options: MediaExternalOption[] = [
    {
      id: 'youtube',
      label: 'YouTube',
      url: ytUrl,
      androidAppQuery: 'youtube',
    },
  ];

  if (kind === 'music') {
    options.push({
      id: 'youtube_music',
      label: 'YouTube Music',
      url: ytMusicUrl,
    });
    options.push({
      id: 'zing_mp3',
      label: 'Zing MP3 (Web)',
      url: `https://zingmp3.vn/tim-kiem/tat-ca?q=${cleanQ}`,
    });
  }

  options.push({
    id: 'browser',
    label: 'Trình duyệt',
    url:
      kind === 'movie' && !youtubeVideoId
        ? `https://www.google.com/search?q=${encodeURIComponent(`xem phim ${query.trim()} chính thức`)}`
        : ytUrl,
  });

  return options;
}

export async function openMediaExternalOption(option: MediaExternalOption): Promise<boolean> {
  if (!option?.url) return false;
  if (isNativeAndroid() && (option.id === 'youtube' || option.id === 'youtube_music')) {
    const vidMatch = option.url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    const qMatch = option.url.match(/[?&](?:search_query|q)=([^&]+)/);
    const videoId = vidMatch?.[1] || '';
    let query = '';
    if (qMatch?.[1]) {
      try {
        query = decodeURIComponent(qMatch[1]);
      } catch {
        query = qMatch[1];
      }
    }
    const openedYt = await nativeOpenYouTubeMedia({
      videoId: videoId || undefined,
      query: query || undefined,
      url: option.url,
    });
    if (openedYt) return true;
  }
  if (option.url.startsWith('https://') || option.url.startsWith('http://')) {
    const opened = await nativeOpenExternalUrl(option.url);
    if (opened) return true;
  }
  if (option.androidAppQuery) {
    const res = await nativeOpenApp(option.androidAppQuery);
    return res.opened;
  }
  return false;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function searchYouTubeDataApi(
  query: string,
  kind: MediaItemKind,
  limit = 6
): Promise<MediaTrackItem[]> {
  const ytKey = loadServiceApiKeys().youtube.trim();
  if (!ytKey) return [];

  const q = kind === 'movie' && !/phim|movie|trailer|full/i.test(query) ? `${query} phim` : query;
  const videoCategoryParam = kind === 'music' ? '&videoCategoryId=10' : '';
  const url =
    `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=${limit}` +
    `${videoCategoryParam}&q=${encodeURIComponent(q)}&key=${encodeURIComponent(ytKey)}`;

  const data = await fetchJsonWithTimeout<{
    items?: Array<{
      id?: { videoId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
      };
    }>;
  }>(url, 10000);

  if (!data?.items?.length) return [];

  const results: MediaTrackItem[] = [];
  for (const item of data.items) {
    const vid = item.id?.videoId?.trim() || '';
    if (!VALID_YT_ID.test(vid)) continue;
    const title = decodeHtmlEntities(item.snippet?.title || query);
    const artist = decodeHtmlEntities(item.snippet?.channelTitle || 'YouTube');
    const thumb =
      item.snippet?.thumbnails?.high?.url ||
      item.snippet?.thumbnails?.medium?.url ||
      item.snippet?.thumbnails?.default?.url;
    results.push({
      id: `yt-${vid}`,
      kind,
      title,
      artist,
      sourceId: 'youtube',
      sourceLabel: 'YouTube (Chính thức)',
      thumbnailUrl: thumb,
      playableInApp: true,
      isSearchOnly: false,
      youtubeVideoId: vid,
      externalUrl: `https://www.youtube.com/watch?v=${vid}`,
      externalOptions: buildOfficialExternalOptions(title, kind, vid),
    });
  }
  return results;
}

async function searchBackendMediaEndpoint(
  query: string,
  kind: MediaItemKind,
  limit = 6
): Promise<MediaTrackItem[]> {
  if (isNativeAndroid() && !getApiBaseUrl()) return [];
  const url = resolveApiUrl(
    `/api/media/search?q=${encodeURIComponent(query)}&kind=${encodeURIComponent(kind)}&limit=${limit}`
  );
  const data = await fetchJsonWithTimeout<{
    ok?: boolean;
    items?: Array<{
      id: string;
      kind: MediaItemKind;
      title: string;
      artist: string;
      sourceId: MediaSourceId;
      sourceLabel: string;
      thumbnailUrl?: string;
      youtubeVideoId?: string;
      audioPreviewUrl?: string;
      durationSec?: number;
      externalUrl: string;
    }>;
  }>(url, 11000);

  if (!data?.ok || !Array.isArray(data.items)) return [];

  return data.items
    .filter((item) => {
      const hasYt = Boolean(item.youtubeVideoId && VALID_YT_ID.test(item.youtubeVideoId));
      const hasAudio = Boolean(item.audioPreviewUrl && item.audioPreviewUrl.startsWith('https://'));
      return hasYt || hasAudio;
    })
    .map((item) => ({
      ...item,
      title: decodeHtmlEntities(item.title),
      artist: decodeHtmlEntities(item.artist),
      playableInApp: true,
      isSearchOnly: false,
      externalOptions: buildOfficialExternalOptions(item.title, item.kind, item.youtubeVideoId),
    }));
}

/**
 * Legal public Apple iTunes Search API (returns real 30-second AAC audio preview URLs & artwork).
 * Always transparently labeled as a 30s legal preview so users are never misled.
 */
async function searchItunesMusicPreviews(query: string, limit = 6): Promise<MediaTrackItem[]> {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    query
  )}&media=music&entity=song&country=vn&limit=${limit}`;

  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      trackId?: number;
      trackName?: string;
      artistName?: string;
      previewUrl?: string;
      artworkUrl100?: string;
      trackViewUrl?: string;
    }>;
  }>(url, 9000);

  if (!data?.results?.length) return [];

  return data.results
    .filter((r) => Boolean(r.previewUrl && r.previewUrl.startsWith('https://') && r.trackName))
    .map((r) => {
      const title = String(r.trackName).trim();
      const artist = String(r.artistName || 'Nghệ sĩ').trim();
      const artwork = r.artworkUrl100
        ? r.artworkUrl100.replace('100x100bb', '300x300bb')
        : undefined;
      return {
        id: `itunes-${r.trackId || Math.random().toString(36).slice(2)}`,
        kind: 'music' as const,
        title,
        artist,
        sourceId: 'itunes_preview' as const,
        sourceLabel: 'Apple Music · Nghe thử 30s',
        thumbnailUrl: artwork,
        playableInApp: true,
        isSearchOnly: false,
        audioPreviewUrl: r.previewUrl,
        externalUrl: r.trackViewUrl || `https://music.youtube.com/search?q=${encodeURIComponent(`${title} ${artist}`)}`,
        externalOptions: buildOfficialExternalOptions(`${title} ${artist}`, 'music'),
      };
    });
}

/**
 * Searches real, legal media sources only. Never fabricates URLs or guesses video IDs.
 * Priority:
 * 1. User's official YouTube Data API v3 key (works on both Android APK & Web)
 * 2. Server-side /api/media/search (when on Web Preview or VITE_API_BASE_URL is configured)
 * 3. For music: Apple iTunes Search API legal 30s audio preview (CORS-safe, works directly on Android APK too)
 * 4. Honest search-only result linking directly to official YouTube / YouTube Music / Browser
 */
export async function searchLegalMedia(
  rawQuery: string,
  kind: MediaItemKind = 'music',
  limit = 6
): Promise<MediaSearchResult> {
  const query = rawQuery.trim();
  const externalOptions = buildOfficialExternalOptions(query || (kind === 'movie' ? 'phim mới' : 'nhạc việt'), kind);
  const fallbackSearchUrl = externalOptions[0].url;

  if (!query) {
    return {
      ok: false,
      query: '',
      kind,
      items: [],
      playableItems: [],
      fallbackSearchUrl,
      externalOptions,
      note: 'Vui lòng nói hoặc nhập tên bài hát hoặc bộ phim cần tìm.',
    };
  }

  let items: MediaTrackItem[] = [];

  // 1. Direct YouTube Data API v3 (if user saved YouTube API key)
  items = await searchYouTubeDataApi(query, kind, limit);

  // 2. Server-side /api/media/search (uses server YOUTUBE_API_KEY / YouTube results metadata)
  if (items.length === 0) {
    items = await searchBackendMediaEndpoint(query, kind, limit);
  }

  // 2B. Native Android YouTube search resolver (fetches real ytInitialData directly on APK without backend/API key)
  if (items.length === 0 && isNativeAndroid()) {
    const nativeYt = await nativeResolveYouTubeTrack(query, limit);
    if (nativeYt.ok && nativeYt.items.length > 0) {
      items = nativeYt.items
        .filter((it) => Boolean(it.videoId && VALID_YT_ID.test(it.videoId)))
        .map((it) => {
          const vid = String(it.videoId).trim();
          const title = decodeHtmlEntities(it.title || query);
          const artist = decodeHtmlEntities(it.artist || 'YouTube');
          return {
            id: `yt-native-${vid}`,
            kind,
            title,
            artist,
            sourceId: 'youtube' as const,
            sourceLabel: 'YouTube (Trực tiếp)',
            thumbnailUrl: it.thumbnailUrl || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
            playableInApp: true,
            isSearchOnly: false,
            youtubeVideoId: vid,
            externalUrl: it.externalUrl || `https://www.youtube.com/watch?v=${vid}`,
            externalOptions: buildOfficialExternalOptions(title, kind, vid),
          };
        });
    }
  }

  // 3. Music legal preview fallback via iTunes Search API (clearly labeled 30s preview)
  if (items.length === 0 && kind === 'music') {
    items = await searchItunesMusicPreviews(query, limit);
  }

  const playableItems = items.filter((i) => i.playableInApp);
  if (playableItems.length > 0) {
    const first = playableItems[0];
    const sourceNote =
      first.sourceId === 'itunes_preview'
        ? `Tìm thấy ${playableItems.length} bản nghe thử hợp lệ (30 giây) từ Apple Music cho "${query}". Để phát bản đầy đủ trong app, thêm YouTube API Key trong Cài đặt hoặc bấm "Mở bằng YouTube".`
        : `Tìm thấy ${playableItems.length} kết quả ${kind === 'movie' ? 'video/phim' : 'nhạc'} từ ${first.sourceLabel} cho "${query}".`;
    return {
      ok: true,
      query,
      kind,
      items: playableItems,
      playableItems,
      fallbackSearchUrl: first.externalUrl,
      externalOptions: first.externalOptions,
      note: sourceNote,
    };
  }

  // Honest search-only fallback — NEVER mark playableInApp = true!
  const searchOnlyItem: MediaTrackItem = {
    id: `search-${Date.now()}`,
    kind,
    title: query,
    artist: kind === 'movie' ? 'Kết quả tìm kiếm phim' : 'Kết quả tìm kiếm nhạc',
    sourceId: 'external_search',
    sourceLabel: 'Chỉ liên kết tìm kiếm (YouTube)',
    playableInApp: false,
    isSearchOnly: true,
    externalUrl: fallbackSearchUrl,
    externalOptions,
  };

  return {
    ok: false,
    query,
    kind,
    items: [searchOnlyItem],
    playableItems: [],
    fallbackSearchUrl,
    externalOptions,
    note: `Chưa lấy được nguồn phát trực tiếp trong app cho "${query}". Đang mở kết quả tìm kiếm trên YouTube / trình duyệt chính thức.`,
  };
}
