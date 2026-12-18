import {
  AssistantPlaceCard,
  AssistantShoppingItem,
  Customer,
  InventoryItem,
  Order,
  TabId,
} from '../types/app';
import {
  MACHINE_CATALOG,
  searchMachineCatalog,
  suggestMachineComboOffline,
} from '../data/machineCatalog';
import { getBridge, isNativeAndroid, nativeFetchLottery, nativeWebSearch } from './capacitorBridge';
import { formatVND } from './format';
import { osmReverseGeocode } from './osmRouting';
import { loadServiceApiKeys } from '../services/serviceKeys';
import { getApiBaseUrl, resolveApiUrl } from './aiDiagnostics';
import { recordDiagnosticEvent } from '../services/systemDiagnostics';

const ONLINE_API_TIMEOUT_MS = 15000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = ONLINE_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export type AssistantIntentResult =
  | {
      kind: 'weather_query';
      rawQuery: string;
      locationLabel: string;
    }
  | {
      kind: 'read_today_notifications';
    }
  | {
      kind: 'navigate_tab';
      tab: TabId;
      label: string;
    }
  | {
      kind: 'search_orders';
      customerQuery: string;
    }
  | {
      kind: 'delete_order_request';
      customerQuery: string;
    }
  | {
      kind: 'business_qa';
      rawQuery: string;
    }
  | {
      kind: 'open_app';
      appName: string;
    }
  | {
      kind: 'send_message';
      contactName: string;
      phone?: string;
      channel: 'zalo' | 'messenger' | 'sms';
      messageText: string;
    }
  | {
      kind: 'call_contact';
      contactName: string;
      phone: string;
    }
  | {
      kind: 'maps_directions';
      destination: string;
      embedUrl: string;
      mapsUrl: string;
    }
  | {
      kind: 'maps_search';
      query: string;
      embedUrl: string;
      mapsUrl: string;
    }
  | {
      kind: 'shopping';
      productQuery: string;
      items: AssistantShoppingItem[];
    }
  | {
      kind: 'play_music';
      songTitle: string;
      artist: string;
      videoId?: string;
    }
  | {
      kind: 'play_movie';
      query: string;
    }
  | {
      kind: 'search_media';
      query: string;
      mediaKind: 'music' | 'movie';
      searchOnly?: boolean;
    }
  | {
      kind: 'media_control';
      action:
        | 'pause'
        | 'resume'
        | 'next'
        | 'prev'
        | 'stop'
        | 'open_youtube'
        | 'volume_up'
        | 'volume_down'
        | 'volume_set';
      volumeValue?: number;
    }
  | {
      kind: 'stop_notification_reading';
    }
  | {
      kind: 'stop_music';
    }
  | {
      kind: 'time_date_tet';
      reply: string;
    }
  | null;

// Accurate 1st day of Vietnamese Lunar New Year (Tết Nguyên Đán), local YYYY-MM-DD
const VIETNAMESE_TET_DATES: Array<{ year: number; month: number; day: number; canChi: string }> = [
  { year: 2025, month: 1, day: 29, canChi: 'Ất Tỵ' },
  { year: 2026, month: 2, day: 17, canChi: 'Bính Ngọ' },
  { year: 2027, month: 2, day: 6, canChi: 'Đinh Mùi' },
  { year: 2028, month: 1, day: 26, canChi: 'Mậu Thân' },
  { year: 2029, month: 2, day: 13, canChi: 'Kỷ Dậu' },
  { year: 2030, month: 2, day: 3, canChi: 'Canh Tuất' },
  { year: 2031, month: 1, day: 23, canChi: 'Tân Hợi' },
  { year: 2032, month: 2, day: 11, canChi: 'Nhâm Tý' },
  { year: 2033, month: 1, day: 31, canChi: 'Quý Sửu' },
  { year: 2034, month: 2, day: 19, canChi: 'Giáp Dần' },
  { year: 2035, month: 2, day: 8, canChi: 'Ất Mão' },
];

export function getTimeDateTetAnswer(rawText: string, now: Date = new Date()): string | null {
  const lower = stripAccentsLower(rawText);
  if (lower.includes('don hang') || lower.includes('giao hang') || lower.includes('bao hanh') || lower.includes('thong bao')) {
    return null;
  }
  const asksTet =
    (lower.includes('bao nhieu ngay') && lower.includes('tet')) ||
    (lower.includes('may ngay') && lower.includes('tet')) ||
    lower.includes('dem nguoc tet') ||
    lower.includes('khi nao tet') ||
    lower.includes('bao gio tet') ||
    lower.includes('tet nguyen dan');
  if (asksTet) {
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const nextTet = VIETNAMESE_TET_DATES.find(
      (t) => new Date(t.year, t.month - 1, t.day).getTime() >= todayMidnight
    );
    if (!nextTet) return null;
    const tetDate = new Date(nextTet.year, nextTet.month - 1, nextTet.day);
    const diffDays = Math.round((tetDate.getTime() - todayMidnight) / 86_400_000);
    const dd = String(nextTet.day).padStart(2, '0');
    const mm = String(nextTet.month).padStart(2, '0');
    if (diffDays === 0) {
      return `Hôm nay chính là Mùng 1 Tết Nguyên Đán ${nextTet.canChi} ${nextTet.year} (${dd}/${mm}/${nextTet.year}). Chúc anh Lương năm mới an khang thịnh vượng!`;
    }
    return `Còn ${diffDays} ngày nữa là đến Mùng 1 Tết Nguyên Đán ${nextTet.canChi} ${nextTet.year} (nhằm ngày ${dd}/${mm}/${nextTet.year} dương lịch) anh Lương nhé.`;
  }

  const asksTime =
    lower.includes('may gio') ||
    lower.includes('gio roi') ||
    lower.includes('bao nhieu gio') ||
    lower.includes('gio hien tai');
  const asksDate =
    lower.includes('ngay may') ||
    lower.includes('thu may') ||
    lower.includes('hom nay la ngay') ||
    lower.includes('ngay bao nhieu') ||
    lower.includes('ngay thang hom nay');

  if (asksTime && asksDate) {
    const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const dateStr = now.toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Bây giờ là ${timeStr}, ${dateStr} anh Lương nhé.`;
  }
  if (asksTime) {
    const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return `Bây giờ là ${timeStr} anh Lương nhé.`;
  }
  if (asksDate) {
    const dateStr = now.toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Hôm nay là ${dateStr} anh Lương nhé.`;
  }
  return null;
}

let runtimeCustomWakeWord = 'OK trợ lý';

export function setCustomWakeWordRuntime(phrase?: string): void {
  const cleaned = (phrase || '').replace(/\s+/g, ' ').trim();
  runtimeCustomWakeWord = cleaned.length >= 2 && cleaned.length <= 40 ? cleaned : 'OK trợ lý';
}

export function getCustomWakeWordRuntime(): string {
  return runtimeCustomWakeWord;
}

const EXTRA_SAVED_CONTACTS: Array<{ name: string; phone: string }> = [
  { name: 'Mẹ', phone: '0908112233' },
  { name: 'Ba', phone: '0908223344' },
  { name: 'Vợ', phone: '0909556677' },
  { name: 'Anh Sơn', phone: '0909123456' },
  { name: 'Chị Lan', phone: '0912345678' },
];

export function stripAccentsLower(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function matchCustomerOrContact(
  query: string,
  customers: Customer[]
): { name: string; phone: string } | null {
  const q = stripAccentsLower(query).replace(/^(anh|chi|chu|bac|em|co)\s+/i, '');
  if (!q) return null;

  for (const c of customers) {
    const cNorm = stripAccentsLower(c.name);
    if (cNorm.includes(q) || q.includes(cNorm) || cNorm.split(' ').some((w) => w === q)) {
      return { name: c.name, phone: c.phone };
    }
  }
  for (const c of EXTRA_SAVED_CONTACTS) {
    const cNorm = stripAccentsLower(c.name);
    if (cNorm.includes(q) || q.includes(cNorm) || cNorm.split(' ').some((w) => w === q)) {
      return c;
    }
  }
  return null;
}

/**
 * Opens an app via native deep link with safe automatic web fallback (never blank screen).
 */
export function openDeepLink(deepLinkUrl: string, fallbackWebUrl: string): void {
  const isAndroid = /android/i.test(navigator.userAgent);
  const bridge = getBridge();

  if (bridge && deepLinkUrl.startsWith('com.')) {
    bridge.openAppByPackage({ packageName: deepLinkUrl }).catch(() => {
      openWebLink(fallbackWebUrl);
    });
    return;
  }

  let hidden = false;
  const onVis = () => {
    if (document.hidden) hidden = true;
  };
  document.addEventListener('visibilitychange', onVis);

  try {
    if (deepLinkUrl.startsWith('tel:') || deepLinkUrl.startsWith('sms:')) {
      const link = document.createElement('a');
      link.href = deepLinkUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => document.removeEventListener('visibilitychange', onVis), 1500);
      return;
    }

    if (isAndroid || isNativeAndroid()) {
      const link = document.createElement('a');
      link.href = deepLinkUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      window.setTimeout(() => {
        document.removeEventListener('visibilitychange', onVis);
        if (!hidden && fallbackWebUrl) {
          openWebLink(fallbackWebUrl);
        }
      }, 1150);
    } else {
      document.removeEventListener('visibilitychange', onVis);
      openWebLink(fallbackWebUrl);
    }
  } catch {
    document.removeEventListener('visibilitychange', onVis);
    openWebLink(fallbackWebUrl);
  }
}

function openWebLink(url: string): void {
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Shared self-audio guard state across TabAssistant, FloatingAssistantBubble, and TTS.
 */
interface GlobalSelfAudioState {
  isMusicPlaying: boolean;
  isSpeakingOutput: boolean;
  songTitle: string;
  songArtist: string;
}

const globalSelfAudioState: GlobalSelfAudioState = {
  isMusicPlaying: false,
  isSpeakingOutput: false,
  songTitle: '',
  songArtist: '',
};

export function setGlobalSelfAudioState(patch: Partial<GlobalSelfAudioState>): void {
  Object.assign(globalSelfAudioState, patch);
}

export function getGlobalSelfAudioState(): GlobalSelfAudioState {
  return { ...globalSelfAudioState };
}

/**
 * Checks strictly if transcript matches the exact wake word "ok trợ lý" or "hey vĩ lương"
 * (normalized lowercase, collapsed whitespace, exact or starting with wake phrase).
 * Rejects close/casual phrases like "ok trợ lý ơi", "ô kê", "trợ lý ơi".
 */
export function isExactWakeWord(transcript: string): boolean {
  if (!transcript) return false;
  const norm = transcript
    .toLowerCase()
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;

  const normNoAccent = stripAccentsLower(transcript)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (normNoAccent === 'ok tro ly oi' || normNoAccent.startsWith('ok tro ly oi ')) {
    return false;
  }

  const customNoAccent = stripAccentsLower(runtimeCustomWakeWord)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    customNoAccent.length >= 2 &&
    (normNoAccent === customNoAccent || normNoAccent.startsWith(`${customNoAccent} `))
  ) {
    return true;
  }

  return (
    norm === 'ok trợ lý' ||
    norm.startsWith('ok trợ lý ') ||
    normNoAccent === 'ok tro ly' ||
    normNoAccent.startsWith('ok tro ly ') ||
    norm === 'hey vĩ lương' ||
    norm.startsWith('hey vĩ lương ') ||
    norm === 'hây vĩ lương' ||
    norm.startsWith('hây vĩ lương ') ||
    normNoAccent === 'hey vi luong' ||
    normNoAccent.startsWith('hey vi luong ') ||
    normNoAccent === 'hay vi luong' ||
    normNoAccent.startsWith('hay vi luong ') ||
    normNoAccent === 'ay vi luong' ||
    normNoAccent.startsWith('ay vi luong ')
  );
}

/**
 * Extracts the command portion following the active custom wake word, "ok trợ lý", or "hey vĩ lương".
 */
export function extractAfterWakeWord(transcript: string): string {
  const trimmed = (transcript || '').trim();
  if (!trimmed) return '';
  const customClean = runtimeCustomWakeWord.replace(/\s+/g, ' ').trim();
  if (customClean.length >= 2) {
    const customTokens = stripAccentsLower(customClean).split(' ').filter(Boolean);
    const rawTokens = trimmed.split(/\s+/);
    if (rawTokens.length >= customTokens.length) {
      const headNoAccent = stripAccentsLower(rawTokens.slice(0, customTokens.length).join(' '))
        .replace(/[,.!?;:]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (headNoAccent === customTokens.join(' ')) {
        return rawTokens
          .slice(customTokens.length)
          .join(' ')
          .replace(/^[,.\s!?;:]+/, '')
          .trim();
      }
    }
  }
  return trimmed
    .replace(
      /^\s*(?:ok\s+(?:trợ\s+lý|tro\s+ly)|(?:hey|hây|hay|ây)\s+(?:vĩ\s+lương|vi\s+luong))(?:[,.\s!?;:]+|$)/i,
      ''
    )
    .trim();
}

/**
 * Checks if user spoke a stop/close/end command to dismiss the assistant bubble and return to IDLE.
 */
export function isEndConversationCommand(transcript: string): boolean {
  if (!transcript) return false;
  const clean = stripAccentsLower(transcript)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;

  return (
    clean === 'ket thuc' ||
    clean === 'ket thuc cuoc tro chuyen' ||
    clean === 'dong' ||
    clean === 'dong tro ly' ||
    clean === 'dong bong bong' ||
    clean === 'tat' ||
    clean === 'tat tro ly' ||
    clean === 'tam biet' ||
    clean === 'huy' ||
    clean === 'thoi' ||
    clean === 'xong roi' ||
    clean === 'ngung' ||
    clean === 'dung lai' ||
    clean.startsWith('ket thuc ') ||
    clean.startsWith('tat tro ly ') ||
    clean.startsWith('dong tro ly ')
  );
}

/**
 * Real-time ambient noise meter (dB) using WebAudio AnalyserNode.
 * Rejects low background TV/ambient murmur (< minDb, default 40dB).
 */
export function createAmbientNoiseMonitor(
  onSampleDb: (db: number) => void
): { stop: () => void } {
  let stopped = false;
  let rafId: number | null = null;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;

  (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
      });
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let lastReport = 0;

      const tick = (ts: number) => {
        if (stopped) return;
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const db = Math.max(0, Math.round(20 * Math.log10(rms + 1e-5) + 92));
        if (ts - lastReport >= 160) {
          lastReport = ts;
          onSampleDb(db);
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      // Mic permission unavailable or blocked; degrade cleanly
    }
  })();

  return {
    stop: () => {
      stopped = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
    },
  };
}

/**
 * Hardware double-shake listener (2 shakes within 900ms) for lock-screen backup wake.
 */
export function attachDoubleShakeListener(onDoubleShake: () => void): () => void {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
    return () => {};
  }
  let lastPeakAt = 0;
  let lastTriggerAt = 0;

  const handler = (ev: DeviceMotionEvent) => {
    const acc = ev.accelerationIncludingGravity || ev.acceleration;
    if (!acc) return;
    const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    if (mag >= 21) {
      const now = Date.now();
      if (now - lastTriggerAt < 2500) return;
      if (now - lastPeakAt > 180 && now - lastPeakAt <= 900) {
        lastPeakAt = 0;
        lastTriggerAt = now;
        onDoubleShake();
      } else if (now - lastPeakAt > 900) {
        lastPeakAt = now;
      }
    }
  };

  window.addEventListener('devicemotion', handler);
  return () => window.removeEventListener('devicemotion', handler);
}

export function ensureFollowUpQuestion(replyText: string): string {
  const clean = replyText
    .replace(/\n*\s*Anh cần gì nữa không\??\s*$/i, '')
    .trim();
  return clean || 'Dạ em nghe đây ạ.';
}

/**
 * Checks if user explicitly asked to stop/pause music.
 */
export function isStopMusicCommand(transcript: string): boolean {
  const norm = stripAccentsLower(transcript);
  return (
    norm.includes('dung nhac') ||
    norm.includes('tat nhac') ||
    norm.includes('ngung nhac') ||
    norm.includes('tam dung nhac') ||
    norm.includes('stop music')
  );
}

const KNOWN_SELF_AUDIO_PHRASES = [
  'anh nho em',
  'tim lai bau troi',
  'nam lay tay anh',
  'cat doi noi sau',
  'noi nay co anh',
  'song gio',
  'tuan hung',
  'son tung',
  'jack',
  'bolero',
  'giot nuoc mat',
  'le roi',
  'doi mi',
  'chia tay',
  'ky niem',
  'co don',
  'hanh phuc',
  'yeu thuong',
  'tinh yeu',
  'bau troi',
  'noi nho',
  'giac mo',
  'khoc tham',
  'xin loi em',
  'anh van nho',
  'yeu em',
  'thuong em',
  'nho em nhieu',
  'muon mang',
];

/**
 * Returns true if the recognized speech looks like our own music/lyrics or background noise
 * instead of an intentional command while audio is playing.
 */
export function isSelfAudio(
  transcript: string,
  currentSong?: { title?: string; artist?: string } | null
): boolean {
  const norm = stripAccentsLower(transcript);
  if (!norm) return true;

  // Never block exact wake word or explicit stop-music command
  if (isExactWakeWord(transcript) || isStopMusicCommand(transcript)) {
    return false;
  }

  // If transcript matches currently playing song title/artist tokens
  const songTitleNorm = stripAccentsLower(currentSong?.title || globalSelfAudioState.songTitle || '');
  const songArtistNorm = stripAccentsLower(currentSong?.artist || globalSelfAudioState.songArtist || '');
  if (songTitleNorm && norm.includes(songTitleNorm)) return true;
  if (songArtistNorm && norm.includes(songArtistNorm)) return true;

  // If transcript contains known ballad lyric snippets
  if (KNOWN_SELF_AUDIO_PHRASES.some((phrase) => norm.includes(phrase))) {
    return true;
  }

  // Single short syllable / unclear fragment during loudspeaker playback -> likely music bleed
  const words = norm.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return true;

  return false;
}

/**
 * Requests browser microphone with hardware Acoustic Echo Cancellation enabled
 * to suppress speaker playback bleeding back into the mic.
 */
export async function requestAecMicrophone(): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

/**
 * Plays a gentle crystal 0.2s "ting" chime using Audio + WAV Blob URL (soft max volume 0.3).
 */
let cachedTingUrl: string | null = null;
function buildSoftTingWavUrl(): string {
  if (cachedTingUrl) return cachedTingUrl;
  const sampleRate = 22050;
  const durationSec = 0.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 18);
    const wave =
      (Math.sin(2 * Math.PI * 1046.5 * t) * 0.65 +
        Math.sin(2 * Math.PI * 1567.98 * t) * 0.35) *
      env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, wave)) * 11000, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedTingUrl = URL.createObjectURL(blob);
  return cachedTingUrl;
}

let lastTingPlayedAtMs = 0;
let globalTingEnabled = true;

export function setGlobalTingEnabled(enabled: boolean): void {
  globalTingEnabled = enabled !== false;
}

export function getGlobalTingEnabled(): boolean {
  return globalTingEnabled;
}

export function playTingSound(
  enabled = true,
  volumePercent = 70,
  reason = 'bắt đầu nghe'
): void {
  if (!enabled || !globalTingEnabled || volumePercent <= 0) {
    recordDiagnosticEvent({
      module: 'audio_ting',
      severity: 'debug',
      code: 'TING_SUPPRESSED_OFF',
      message: `Đã chặn tiếng Ting (${reason}) vì người dùng đang tắt hoặc âm lượng 0%.`,
    });
    return;
  }
  if (globalSelfAudioState.isSpeakingOutput) {
    recordDiagnosticEvent({
      module: 'audio_ting',
      severity: 'debug',
      code: 'TING_SUPPRESSED_TTS_ACTIVE',
      message: `Bỏ qua tiếng Ting (${reason}) vì TTS đang phát.`,
    });
    return;
  }
  const now = Date.now();
  if (now - lastTingPlayedAtMs < 2000) {
    recordDiagnosticEvent({
      module: 'audio_ting',
      severity: 'debug',
      code: 'TING_DEBOUNCED',
      message: `Chống lặp tiếng Ting (${reason}) trong vòng 2 giây.`,
    });
    return;
  }
  lastTingPlayedAtMs = now;
  try {
    console.log(`TING - ${reason}`);
    recordDiagnosticEvent({
      module: 'audio_ting',
      severity: 'info',
      code: 'TING_PLAYED',
      message: `Phát tiếng Ting: ${reason}`,
    });
    const audio = new Audio(buildSoftTingWavUrl());
    audio.volume = Math.max(0.01, Math.min(0.28, (volumePercent / 100) * 0.28));
    audio.play().catch(() => {});
  } catch {
    // Ignore autoplay restriction
  }
}

export function buildShoppingItemsForProduct(productQuery: string): AssistantShoppingItem[] {
  const clean = productQuery.trim() || 'Sản phẩm đang tìm';
  const norm = stripAccentsLower(clean);
  const q = encodeURIComponent(clean);

  let refLow = '120.000 đ';
  let refMid = '280.000 đ';
  let refHigh = '450.000 đ';
  let refDeal = '99.000 đ';

  if (
    norm.includes('may may') ||
    norm.includes('may go') ||
    norm.includes('may chat') ||
    norm.includes('in logo') ||
    norm.includes('ep logo') ||
    norm.includes('lang da') ||
    norm.includes('giay da') ||
    norm.includes('ba lo') ||
    norm.includes('tui xach')
  ) {
    refLow = '2.800.000 đ';
    refMid = '5.000.000 đ';
    refHigh = '7.500.000 đ';
    refDeal = '2.500.000 đ';
  } else if (norm.includes('giay')) {
    refLow = '189.000 đ';
    refMid = '320.000 đ';
    refHigh = '590.000 đ';
    refDeal = '159.000 đ';
  } else if (norm.includes('noi chien') || norm.includes('may hut bui') || norm.includes('quat') || norm.includes('bep')) {
    refLow = '490.000 đ';
    refMid = '790.000 đ';
    refHigh = '1.290.000 đ';
    refDeal = '420.000 đ';
  } else if (norm.includes('ao') || norm.includes('quan') || norm.includes('tui') || norm.includes('balo') || norm.includes('vi') || norm.includes('that lung')) {
    refLow = '115.000 đ';
    refMid = '220.000 đ';
    refHigh = '380.000 đ';
    refDeal = '89.000 đ';
  }

  return [
    {
      store: 'Shopee',
      title: `${clean} (Shopee Mall chính hãng)`,
      price: `Tham khảo từ ${refLow} — Giao nhanh 2h`,
      image: '/src/assets/images/machine_postbed_sewing_1796673001911.jpg',
      deepLink: `shopee://search?keyword=${q}`,
      fallbackWeb: `https://shopee.vn/search?keyword=${q}`,
      badgeColor: '#EE4D2D',
    },
    {
      store: 'Lazada',
      title: `${clean} — LazMall ưu đãi`,
      price: `Tham khảo từ ${refMid} — Freeship`,
      image: '/src/assets/images/machine_toe_lasting_1796673002530.jpg',
      deepLink: `lazada://search?q=${q}`,
      fallbackWeb: `https://www.lazada.vn/catalog/?q=${q}`,
      badgeColor: '#0F146D',
    },
    {
      store: 'Tiki',
      title: `${clean} — TikiTrading 2H`,
      price: `Tham khảo từ ${refHigh} — Hàng chuẩn 100%`,
      image: '/src/assets/images/machine_hydraulic_cutter_1796673001216.jpg',
      deepLink: `tiki://search?q=${q}`,
      fallbackWeb: `https://tiki.vn/search?q=${q}`,
      badgeColor: '#1A94FF',
    },
    {
      store: 'TikTok Shop',
      title: `${clean} — TikTok Shop Deal Hot`,
      price: `Tham khảo từ ${refDeal} — Voucher Live`,
      image: '/src/assets/images/machine_logo_embosser_1796673001849.jpg',
      deepLink: `snssdk1128://search?keyword=${q}`,
      fallbackWeb: `https://www.tiktok.com/search?q=${q}`,
      badgeColor: '#111827',
    },
    {
      store: 'Sendo',
      title: `${clean} — Sendo Shop Uy Tín`,
      price: `Tham khảo từ ${refLow} — Mã giảm giá`,
      image: '/src/assets/images/machine_postbed_sewing_1796673001911.jpg',
      deepLink: `sendo://search?q=${q}`,
      fallbackWeb: `https://www.sendo.vn/tim-kiem?q=${q}`,
      badgeColor: '#E5101D',
    },
  ];
}

function extractCityFromWeatherQuery(text: string): string {
  const norm = stripAccentsLower(text);
  const cities: Array<[string, string]> = [
    ['ha noi', 'Hà Nội'],
    ['da nang', 'Đà Nẵng'],
    ['da lat', 'Đà Lạt'],
    ['can tho', 'Cần Thơ'],
    ['hai phong', 'Hải Phòng'],
    ['nha trang', 'Nha Trang'],
    ['vung tau', 'Vũng Tàu'],
    ['hue', 'Huế'],
    ['phu quoc', 'Phú Quốc'],
    ['binh duong', 'Bình Dương'],
    ['dong nai', 'Đồng Nai'],
    ['bien hoa', 'Biên Hòa'],
    ['long an', 'Long An'],
    ['ho chi minh', 'TP. Hồ Chí Minh'],
    ['sai gon', 'TP. Hồ Chí Minh'],
    ['hcm', 'TP. Hồ Chí Minh'],
    ['binh tan', 'TP. Hồ Chí Minh'],
  ];
  for (const [key, label] of cities) {
    if (norm.includes(key)) return label;
  }
  const customMatch = text.match(/(?:ở|tại)\s+([A-ZÀ-Ỹa-zà-ỹ0-9\s]{2,25}?)(?:\s+(?:hôm nay|tối nay|ngày mai|có mưa|thế nào|sao)|\?|$)/i);
  if (customMatch?.[1]?.trim()) {
    return customMatch[1].trim();
  }
  return 'TP. Hồ Chí Minh';
}

export function detectLocalIntent(
  rawText: string,
  customers: Customer[]
): AssistantIntentResult {
  const text = extractAfterWakeWord(rawText) || rawText.trim();
  const lower = stripAccentsLower(text);

  // 00. GIỜ HIỆN TẠI, NGÀY THÁNG & ĐẾM NGƯỢC TẾT NGUYÊN ĐÁN (100% thực tế theo đồng hồ thiết bị)
  const timeDateTetReply = getTimeDateTetAnswer(text);
  if (timeDateTetReply) {
    return { kind: 'time_date_tet', reply: timeDateTetReply };
  }

  // 0. ĐỌC THÔNG BÁO HÔM NAY
  if (
    lower.includes('doc thong bao') ||
    lower.includes('thong bao hom nay') ||
    lower.includes('hom nay co thong bao') ||
    lower.includes('doc lai thong bao')
  ) {
    return { kind: 'read_today_notifications' };
  }

  // 0B. ĐIỀU HƯỚNG TAB TRONG APP
  if (
    lower.includes('mo tab') ||
    lower.includes('chuyen sang tab') ||
    lower.includes('chuyen ve tab') ||
    lower.includes('quay ve tab') ||
    lower.includes('ve tab') ||
    lower.includes('vao tab') ||
    lower.includes('xem tab')
  ) {
    if (lower.includes('web') || lower.includes('trinh duyet'))
      return { kind: 'navigate_tab', tab: 'web', label: 'Web' };
    if (lower.includes('tro ly') || lower.includes('assistant'))
      return { kind: 'navigate_tab', tab: 'assistant', label: 'Trợ lý AI' };
    if (lower.includes('kho')) return { kind: 'navigate_tab', tab: 'inventory', label: 'Kho máy' };
    if (lower.includes('don')) return { kind: 'navigate_tab', tab: 'orders', label: 'Đơn hàng' };
    if (lower.includes('khach')) return { kind: 'navigate_tab', tab: 'customers', label: 'Khách hàng' };
    if (lower.includes('tong quan') || lower.includes('trang chu'))
      return { kind: 'navigate_tab', tab: 'overview', label: 'Tổng quan' };
    if (lower.includes('thong bao'))
      return { kind: 'navigate_tab', tab: 'notifications', label: 'Đọc thông báo' };
    if (lower.includes('cai dat')) return { kind: 'navigate_tab', tab: 'settings', label: 'Cài đặt' };
  }

  // 0C. TÌM ĐƠN / XÓA ĐƠN CỦA KHÁCH
  const deleteOrderMatch = text.match(/xóa\s*đơn(?:\s*hàng)?(?:\s*của)?\s+(.+)$/i);
  if (deleteOrderMatch?.[1]) {
    return { kind: 'delete_order_request', customerQuery: deleteOrderMatch[1].trim() };
  }
  const searchOrderMatch = text.match(/(?:tìm|xem|tra cứu)\s*đơn(?:\s*hàng)?(?:\s*của)?\s+(.+)$/i);
  if (searchOrderMatch?.[1] && !lower.includes('tao don')) {
    return { kind: 'search_orders', customerQuery: searchOrderMatch[1].trim() };
  }

  // 0D. DỮ LIỆU KINH DOANH LIVE CỦA SHOP
  if (
    lower.includes('doanh thu') ||
    lower.includes('ban duoc bao nhieu') ||
    lower.includes('may gi cho ai') ||
    lower.includes('kho con') ||
    lower.includes('ton kho') ||
    lower.includes('ai con no') ||
    lower.includes('chua coc') ||
    lower.includes('mua may lan')
  ) {
    return { kind: 'business_qa', rawQuery: text };
  }

  // 1. NHẮN TIN (Zalo / Messenger / SMS)
  const msgMatch = text.match(
    /(?:nhắn\s*(?:tin)?(?:\s*(?:zalo|messenger|sms))?\s*(?:cho|tới|đến)\s+)([^:,\n]+?)(?:\s+(?:là|rằng|nội dung|:)\s+(.+))?$/i
  );
  if (msgMatch || lower.startsWith('nhan tin') || lower.startsWith('nhan zalo')) {
    const rawTarget = msgMatch?.[1]?.trim() || 'Anh Sơn';
    const content = msgMatch?.[2]?.trim() || 'Chào bạn, nhắn từ Vĩ Lương Business';
    const channel: 'zalo' | 'messenger' | 'sms' = lower.includes('messenger')
      ? 'messenger'
      : lower.includes('sms')
        ? 'sms'
        : 'zalo';
    const matched = matchCustomerOrContact(rawTarget, customers);
    return {
      kind: 'send_message',
      contactName: matched?.name || rawTarget,
      phone: matched?.phone,
      channel,
      messageText: content,
    };
  }

  // 2. GỌI ĐIỆN
  const callMatch = text.match(/(?:gọi\s*(?:điện)?\s*(?:cho|tới|đến)\s+)(.+)$/i);
  if (callMatch) {
    const target = callMatch[1].trim();
    const matched = matchCustomerOrContact(target, customers);
    return {
      kind: 'call_contact',
      contactName: matched?.name || target,
      phone: matched?.phone || '',
    };
  }

  // 3. CHỈ ĐƯỜNG GOOGLE MAPS
  const dirMatch = text.match(/(?:chỉ đường|dẫn đường|đường đi)\s*(?:tới|đến|ra|về)?\s*(.+)$/i);
  if (dirMatch) {
    const destination = dirMatch[1].trim();
    return {
      kind: 'maps_directions',
      destination,
      embedUrl: `https://maps.google.com/maps?saddr=Current+Location&daddr=${encodeURIComponent(destination)}&output=embed`,
      mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
    };
  }

  // 3A. DỪNG ĐỌC THÔNG BÁO
  if (
    lower.includes('dung doc thong bao') ||
    lower.includes('tat doc thong bao') ||
    lower.includes('ngung doc thong bao') ||
    lower.includes('thoi doc thong bao') ||
    lower === 'ngung doc' ||
    lower === 'dung doc' ||
    lower === 'im di'
  ) {
    return { kind: 'stop_notification_reading' };
  }

  // 3B. ĐIỀU KHIỂN TRÌNH PHÁT NHẠC / PHIM & ÂM LƯỢNG NHẠC
  const volSetMatch = lower.match(
    /(?:dat|chinh|de)\s+am\s+luong\s*(?:nhac|phim|media)?\s*(?:len|xuong|ve|thanh)?\s*(\d{1,3})\s*%?/
  );
  if (volSetMatch) {
    const val = Math.max(0, Math.min(100, Number(volSetMatch[1])));
    return { kind: 'media_control', action: 'volume_set', volumeValue: val };
  }
  if (
    lower.includes('tang am luong nhac') ||
    lower.includes('tang am luong phim') ||
    lower.includes('mo nhac to len') ||
    lower.includes('nhac to len') ||
    lower === 'to len' ||
    lower === 'tang am luong'
  ) {
    return { kind: 'media_control', action: 'volume_up' };
  }
  if (
    lower.includes('giam am luong nhac') ||
    lower.includes('giam am luong phim') ||
    lower.includes('mo nhac nho lai') ||
    lower.includes('nhac nho lai') ||
    lower.includes('nho nhac lai') ||
    lower === 'nho lai' ||
    lower === 'giam am luong'
  ) {
    return { kind: 'media_control', action: 'volume_down' };
  }
  if (
    lower.includes('mo bang youtube') ||
    lower.includes('xem tren youtube') ||
    lower.includes('chuyen sang youtube')
  ) {
    return { kind: 'media_control', action: 'open_youtube' };
  }
  if (
    lower.includes('tat trinh phat') ||
    lower.includes('dong trinh phat') ||
    lower.includes('tat phim')
  ) {
    return { kind: 'media_control', action: 'stop' };
  }
  if (
    lower.includes('chuyen bai') ||
    lower.includes('bai tiep') ||
    lower.includes('qua bai') ||
    lower.includes('bai ke tiep') ||
    lower === 'next'
  ) {
    return { kind: 'media_control', action: 'next' };
  }
  if (lower.includes('bai truoc') || lower.includes('quay lai bai')) {
    return { kind: 'media_control', action: 'prev' };
  }
  if (
    lower.includes('tiep tuc phat') ||
    lower.includes('phat tiep') ||
    lower.includes('mo tiep nhac') ||
    lower.includes('nghe tiep') ||
    lower === 'tiep tuc'
  ) {
    return { kind: 'media_control', action: 'resume' };
  }
  if (
    lower === 'tam dung' ||
    lower.includes('tam dung nhac') ||
    lower.includes('tam dung phim') ||
    lower === 'dung lai'
  ) {
    return { kind: 'media_control', action: 'pause' };
  }
  if (isStopMusicCommand(text)) {
    return { kind: 'stop_music' };
  }

  // 3C. MỞ / TÌM PHIM
  if (
    /^(?:mo|xem|phat|bat)\s+phim\b/.test(lower) ||
    /^(?:tim|kiem|tra)\s+phim\b/.test(lower) ||
    lower.includes('mo phim ') ||
    lower.includes('tim phim ')
  ) {
    const cleanedMovie = text
      .replace(/^(?:hãy\s+)?(?:mở|xem|phát|bật|tìm|kiếm|tra)\s+(?:giúp\s+tôi\s+|cho\s+tôi\s+)?/i, '')
      .replace(/\b(?:và\s+mở\s+cho\s+tôi\s+xem|cho\s+tôi\s+xem|giúp\s+tôi|nhé|nha)\b/gi, '')
      .trim();
    const isSearchIntent = /^(?:tim|kiem|tra)\s+phim\b/.test(lower) && !lower.includes('mo cho');
    return isSearchIntent
      ? { kind: 'search_media', query: cleanedMovie || 'phim mới hay', mediaKind: 'movie' }
      : { kind: 'play_movie', query: cleanedMovie || 'phim hành động' };
  }

  // 3D. TÌM NHẠC / BÀI HÁT THỊNH HÀNH
  if (
    /^(?:tim|kiem)\s+(?:bai hat|bai|nhac|ca khuc)\b/.test(lower) ||
    lower.includes('bai hat dang thinh hanh') ||
    lower.includes('nhac dang thinh hanh') ||
    lower.includes('nhac hot')
  ) {
    const cleanedQ = text
      .replace(/^(?:hãy\s+)?(?:tìm|kiếm)\s+(?:giúp\s+tôi\s+|cho\s+tôi\s+)?/i, '')
      .replace(/\b(?:giúp\s+tôi|cho\s+tôi|nhé|nha)\b/gi, '')
      .trim();
    return {
      kind: 'search_media',
      query: cleanedQ || 'nhạc việt đang thịnh hành',
      mediaKind: 'music',
    };
  }

  // 4. PHÁT NHẠC (CHỈ DÙNG TÌM KIẾM THẬT — KHÔNG GÁN VIDEO ID CỨNG)
  if (
    lower.startsWith('mo bai') ||
    lower.startsWith('mo nhac') ||
    lower.startsWith('nghe bai') ||
    lower.startsWith('nghe nhac') ||
    lower.startsWith('phat bai') ||
    lower.startsWith('bat bai') ||
    lower.startsWith('bat nhac') ||
    lower.includes('mo bai ') ||
    lower.includes('mo nhac ')
  ) {
    const cleanedSong = text
      .replace(/^(?:hãy\s+)?(?:mở|nghe|phát|bật)\s*(?:giúp\s+tôi\s+|cho\s+tôi\s+)?(?:bài\s+hát|bài|nhạc)?\s*/i, '')
      .replace(/\b(?:giúp\s+tôi|cho\s+tôi|nhé|nha)\b/gi, '')
      .trim();
    const parts = cleanedSong.split(/\s+(?:của|-\s*|ca sĩ)\s+/i);
    const titleGuess = parts[0]?.trim() || cleanedSong || 'nhạc việt nhẹ nhàng';
    const artistGuess = parts[1]?.trim() || '';

    return {
      kind: 'play_music',
      songTitle: titleGuess,
      artist: artistGuess,
    };
  }

  // 4B. MỞ ỨNG DỤNG
  const openAppMatch = lower.match(
    /^(?:mo|bat)\s+(zalo|youtube music|youtube|facebook|tiktok|google maps|maps|zing mp3|zing|vietcombank|momo)\b/i
  );
  if (openAppMatch) {
    return {
      kind: 'open_app',
      appName: openAppMatch[1],
    };
  }

  // 5. THỜI TIẾT THEO NGỮ NGHĨA (tối nay có mưa không, nắng không, ra đường cần áo mưa không...)
  if (
    lower.includes('thoi tiet') ||
    lower.includes('co mua khong') ||
    lower.includes('troi mua') ||
    lower.includes('troi co mua') ||
    lower.includes('troi nang') ||
    lower.includes('nhiet do') ||
    lower.includes('du bao') ||
    lower.includes('nang hay mua') ||
    ((lower.includes('toi nay') || lower.includes('chieu nay') || lower.includes('hom nay')) &&
      (lower.includes('mua') || lower.includes('nang') || lower.includes('lanh') || lower.includes('nong')))
  ) {
    return {
      kind: 'weather_query',
      rawQuery: text,
      locationLabel: extractCityFromWeatherQuery(text),
    };
  }

  // 6. TÌM QUÁN ĂN / ĐỊA ĐIỂM
  if (
    lower.includes('quan an') ||
    lower.includes('quan nhau') ||
    lower.includes('goi y quan') ||
    lower.includes('nha hang') ||
    lower.includes('an ngon') ||
    lower.includes('ca phe') ||
    lower.includes('tra sua')
  ) {
    const cleanQ = text.replace(/^(?:gợi ý cho tôi|gợi ý|tìm)\s*/i, '').trim() || text;
    return {
      kind: 'maps_search',
      query: cleanQ,
      embedUrl: `https://www.openstreetmap.org/export/embed.html?bbox=106.565%2C10.725%2C106.645%2C10.805&layer=mapnik&marker=10.7626%2C106.6022`,
      mapsUrl: `https://www.openstreetmap.org/search?query=${encodeURIComponent(cleanQ)}`,
    };
  }

  // Everything else (shopping semantics, knowledge, math, writing, translation, consulting, machine prices)
  // goes to semantic Gemini first (with smart offline fallback if API unavailable/429)!
  return null;
}

/**
 * Open questions, shopping semantics, weather, knowledge, math, translation & consulting
 * always use smart Gemini reasoning when available (never blocked by hard keyword rules).
 */
export function needsGeminiReasoning(_rawText: string): boolean {
  return true;
}

export async function searchOpenStreetMapPlaces(
  query: string
): Promise<Array<{ title: string; uri: string }>> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=vn&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetchWithTimeout(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      display_name?: string;
      lat?: string;
      lon?: string;
    }>;
    return data.map((item) => ({
      title: (item.display_name || query).split(',').slice(0, 3).join(','),
      uri: `https://www.openstreetmap.org/?mlat=${item.lat || '10.7626'}&mlon=${
        item.lon || '106.6022'
      }#map=16/${item.lat || '10.7626'}/${item.lon || '106.6022'}`,
    }));
  } catch {
    return [];
  }
}

function wmoCodeToVietnamese(code: number): { label: string; rainy: boolean } {
  if (code === 0) return { label: 'nắng đẹp, ít mây', rainy: false };
  if (code >= 1 && code <= 3) return { label: 'có mây rải rác, nắng nhẹ', rainy: false };
  if (code === 45 || code === 48) return { label: 'có sương mù nhẹ', rainy: false };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: 'có mưa rào rải rác', rainy: true };
  }
  if (code >= 95) return { label: 'có mưa rào và giông', rainy: true };
  return { label: 'nhiều mây, dịu mát', rainy: false };
}

export async function resolveYouTubeVideo(
  songQuery: string
): Promise<{ videoId: string; title: string } | null> {
  const clean = (songQuery || '').trim();
  if (!clean) return null;

  const ytKey = loadServiceApiKeys().youtube;
  if (ytKey) {
    try {
      const ytRes = await fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=1&q=${encodeURIComponent(
          clean
        )}&key=${encodeURIComponent(ytKey)}`
      );
      if (ytRes.ok) {
        const ytJson = (await ytRes.json()) as {
          items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string } }>;
        };
        const first = ytJson.items?.[0];
        if (first?.id?.videoId) {
          return {
            videoId: first.id.videoId,
            title: first.snippet?.title || clean,
          };
        }
      }
    } catch {
      // Fall through to server search
    }
  }

  if (!isNativeAndroid() || getApiBaseUrl()) {
    try {
      const srvRes = await fetchWithTimeout(
        resolveApiUrl(`/api/youtube/search?q=${encodeURIComponent(clean)}`)
      );
      if (srvRes.ok) {
        const data = (await srvRes.json()) as { ok?: boolean; videoId?: string; title?: string };
        if (data.ok && data.videoId) {
          return { videoId: data.videoId, title: data.title || clean };
        }
      }
    } catch {
      // Ignore proxy errors
    }
  }

  return null;
}

/**
 * Fetches live Vietnam weather via user OpenWeatherMap key (if set) or Open-Meteo API.
 * Throws a clear Vietnamese error on failure instead of returning fake hardcoded data.
 */
export async function fetchLiveWeatherVietnam(
  locationLabel = 'TP. Hồ Chí Minh',
  rawQuery = '',
  coords?: { lat: number; lon: number }
): Promise<string> {
  const cleanedLabel = String(locationLabel || '').trim();
  const locNorm = stripAccentsLower(cleanedLabel);
  const qNorm = stripAccentsLower(rawQuery);
  const askTonight = qNorm.includes('toi nay') || qNorm.includes('dem nay');
  const askFlood =
    qNorm.includes('ngap') || qNorm.includes('mua lon') || qNorm.includes('bao');

  const isBinhTan = locNorm.includes('binh tan');
  const isGenericHcm =
    !locNorm ||
    locNorm === 'tp ho chi minh' ||
    locNorm === 'tp. ho chi minh' ||
    locNorm === 'ho chi minh' ||
    locNorm === 'sai gon' ||
    locNorm === 'tphcm' ||
    locNorm === 'hcm';

  let lat = typeof coords?.lat === 'number' ? coords.lat : 10.7652;
  let lon = typeof coords?.lon === 'number' ? coords.lon : 106.6038;
  let cityName = isBinhTan
    ? cleanedLabel || 'Quận Bình Tân, TP. Hồ Chí Minh'
    : cleanedLabel || 'TP. Hồ Chí Minh';

  if (coords && typeof window !== 'undefined') {
    try {
      const rev = await osmReverseGeocode(coords.lat, coords.lon);
      if (rev && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(rev)) {
        const parts = rev
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean);
        // Prefer ward/district + city (skip verbose country/postcode suffix)
        const filtered = parts.filter(
          (p) => !/^(việt nam|vietnam|\d{5,6})$/i.test(p)
        );
        cityName =
          filtered.length >= 2
            ? filtered.slice(Math.max(0, filtered.length - 3), filtered.length).join(', ')
            : rev;
      }
    } catch {
      // Keep existing label if reverse-geocoding fails
    }
  } else if (!isGenericHcm && !isBinhTan) {
    const preset: Record<string, [number, number]> = {
      'ha noi': [21.0285, 105.8542],
      'da nang': [16.0544, 108.2022],
      'da lat': [11.9404, 108.4583],
      'can tho': [10.0452, 105.7469],
      'hai phong': [20.8449, 106.6881],
      'nha trang': [12.2388, 109.1967],
      'vung tau': [10.4114, 107.1362],
      hue: [16.4637, 107.5909],
      'phu quoc': [10.2899, 103.984],
      'binh duong': [11.173, 106.671],
      'dong nai': [10.9574, 106.8427],
      'tan phu': [10.7901, 106.6282],
      'tan binh': [10.8015, 106.6526],
      'binh chanh': [10.72, 106.5667],
      'thu duc': [10.8494, 106.7537],
      'go vap': [10.8387, 106.6653],
    };
    const hitPreset = Object.entries(preset).find(([k]) => locNorm.includes(k));
    if (hitPreset) {
      lat = hitPreset[1][0];
      lon = hitPreset[1][1];
    } else {
      try {
        const geoRes = await fetchWithTimeout(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanedLabel)}&count=1&language=vi&format=json`
        );
        if (geoRes.ok) {
          const geoJson = (await geoRes.json()) as {
            results?: Array<{ name?: string; admin1?: string; latitude?: number; longitude?: number }>;
          };
          const g = geoJson.results?.[0];
          if (typeof g?.latitude === 'number' && typeof g?.longitude === 'number') {
            lat = g.latitude;
            lon = g.longitude;
            if (g.name) {
              cityName = g.admin1 && g.admin1 !== g.name ? `${g.name}, ${g.admin1}` : g.name;
            }
          }
        }
      } catch {
        // Keep coordinates
      }
    }
  }

  // Prefer OpenWeatherMap real API if the user configured an OpenWeather key (unless asking detailed rain/flood/tonight forecast)
  const openWeatherKey = loadServiceApiKeys().openWeather;
  if (openWeatherKey && !askTonight && !askFlood) {
    try {
      const owUrl = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&units=metric&lang=vi&appid=${encodeURIComponent(
        openWeatherKey
      )}`;
      const owRes = await fetchWithTimeout(owUrl);
      if (owRes.ok) {
        const ow = (await owRes.json()) as {
          main?: { temp?: number; humidity?: number };
          weather?: Array<{ description?: string; main?: string }>;
          wind?: { speed?: number };
          name?: string;
        };
        const temp = Math.round(ow.main?.temp ?? 0);
        const humidity = Math.round(ow.main?.humidity ?? 0);
        const wind = Math.round((ow.wind?.speed ?? 0) * 3.6);
        const desc = ow.weather?.[0]?.description || 'có mây';
        const isRain = /rain|thunder|drizzle|mưa/i.test(
          `${ow.weather?.[0]?.main || ''} ${desc}`
        );
        const displayPlace = coords ? cityName : ow.name || cityName;
        return ensureFollowUpQuestion(
          `Thời tiết tại ${displayPlace} hiện ${desc}, nhiệt độ ${temp}°C, độ ẩm ${humidity}%, gió ${wind} km/h. ${
            isRain
              ? 'Anh nhớ mang theo áo mưa và che chắn hàng hóa cẩn thận nhé.'
              : 'Trời hiện khô ráo, thuận tiện đi giao máy cho khách.'
          }`
        );
      }
    } catch {
      // Fall back to Open-Meteo live API below
    }
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,precipitation,rain` +
    `&hourly=temperature_2m,precipitation,rain,precipitation_probability,weather_code&forecast_days=1&timezone=Asia%2FHo_Chi_Minh`;

  const res = await fetchWithTimeout(url);
  if (!res.ok) {
    throw new Error(`Máy chủ thời tiết Open-Meteo phản hồi lỗi HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    current?: {
      temperature_2m?: number;
      relative_humidity_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      precipitation?: number;
      rain?: number;
    };
    hourly?: {
      temperature_2m?: number[];
      precipitation?: number[];
      rain?: number[];
      precipitation_probability?: number[];
      weather_code?: number[];
    };
  };

  const nowHour = Math.min(23, Math.max(0, new Date().getHours()));
  const probs = data.hourly?.precipitation_probability || [];
  const precips = data.hourly?.precipitation || [];
  const codes = data.hourly?.weather_code || [];
  const temps = data.hourly?.temperature_2m || [];

  if (askTonight) {
    const eveningSlice = [18, 19, 20, 21, 22, 23];
    const maxProb = Math.max(...eveningSlice.map((h) => Number(probs[h] ?? 0)));
    const maxRainMm = Math.max(...eveningSlice.map((h) => Number(precips[h] ?? 0)));
    const peakHour = eveningSlice.reduce(
      (best, h) => (Number(probs[h] ?? 0) > Number(probs[best] ?? 0) ? h : best),
      20
    );
    const tempEvening = Math.round(Number(temps[20] ?? data.current?.temperature_2m ?? 0));
    const { label, rainy } = wmoCodeToVietnamese(Number(codes[peakHour] ?? 0));
    const heavyEvening = maxRainMm >= 7.5 || (maxRainMm >= 4 && maxProb >= 75);
    const floodNote = heavyEvening
      ? ` Dự báo có thể mưa lớn quanh ${peakHour} giờ (khoảng ${maxRainMm.toFixed(1)} mm/giờ), anh nên thận trọng khi đi qua các tuyến đường trũng thấp dễ đọng nước (hiện ứng dụng không có dữ liệu ngập trực tiếp từng tuyến phố).`
      : rainy || maxProb >= 55
        ? ' Anh nên chuẩn bị áo mưa và bọc kỹ hàng hóa khi di chuyển.'
        : ' Chưa ghi nhận dấu hiệu mưa lớn vào tối nay.';
    return ensureFollowUpQuestion(
      `Thời tiết tại ${cityName} tối nay (theo Open-Meteo) ${rainy ? label : 'khá khô ráo'}, khoảng ${tempEvening}°C, xác suất mưa cao nhất ${maxProb}% lúc ${peakHour} giờ.${floodNote}`
    );
  }

  const temp = Math.round(Number(data.current?.temperature_2m ?? 0));
  const humidity = Math.round(Number(data.current?.relative_humidity_2m ?? 0));
  const wind = Math.round(Number(data.current?.wind_speed_10m ?? 0));
  const currentRainMm = Number(data.current?.precipitation ?? data.current?.rain ?? 0);
  const rainProbNow = Number(probs[nowHour] ?? 0);

  // Inspect next 4 hours for honest heavy-rain / low-lying area advisory
  const upcomingHours = [nowHour, nowHour + 1, nowHour + 2, nowHour + 3].filter((h) => h <= 23);
  const maxUpcomingRainMm = Math.max(...upcomingHours.map((h) => Number(precips[h] ?? 0)));
  const maxUpcomingProb = Math.max(...upcomingHours.map((h) => Number(probs[h] ?? 0)));
  const peakUpcomingHour = upcomingHours.reduce(
    (best, h) => (Number(precips[h] ?? 0) > Number(precips[best] ?? 0) ? h : best),
    nowHour
  );

  const { label, rainy } = wmoCodeToVietnamese(Number(data.current?.weather_code ?? 0));
  const hasHeavyRain =
    currentRainMm >= 7.5 ||
    maxUpcomingRainMm >= 7.5 ||
    (maxUpcomingRainMm >= 4 && maxUpcomingProb >= 75);
  const hasModerateRain =
    rainy || rainProbNow >= 55 || maxUpcomingProb >= 60 || currentRainMm > 0.3;

  let advice = 'Trời tương đối khô ráo, thuận tiện đi giao máy cho khách.';
  if (hasHeavyRain) {
    advice = `Cảnh báo mưa lớn: lượng mưa dự báo đạt khoảng ${Math.max(currentRainMm, maxUpcomingRainMm).toFixed(1)} mm/giờ quanh ${peakUpcomingHour} giờ (xác suất ${maxUpcomingProb}%). Anh nhớ che chắn kỹ hàng điện/máy và thận trọng khi đi qua khu vực trũng thấp dễ đọng nước (lưu ý: ứng dụng dùng dữ liệu lượng mưa Open-Meteo, chưa có cảm biến ngập trực tiếp từng tên đường).`;
  } else if (hasModerateRain) {
    advice = `Có khả năng mưa trong vài giờ tới (xác suất tối đa ${maxUpcomingProb}%, lượng mưa ~${maxUpcomingRainMm.toFixed(1)} mm/giờ). Anh nên mang theo áo mưa và bọc kỹ hàng hóa.${askFlood ? ' Hiện lượng mưa dự báo chưa ở mức mưa rất lớn, tuy nhiên ứng dụng không có dữ liệu ngập trực tiếp từng con đường.' : ''}`;
  } else if (askFlood) {
    advice =
      'Hiện lượng mưa dự báo vài giờ tới rất thấp, chưa có cảnh báo mưa lớn gây ngập từ dữ liệu Open-Meteo (ứng dụng không có cảm biến mực nước từng tuyến đường cụ thể).';
  }

  return ensureFollowUpQuestion(
    `Thời tiết tại ${cityName} hiện ${label}, nhiệt độ ${temp}°C, độ ẩm ${humidity}%, gió ${wind} km/h, khả năng mưa ${rainProbNow}%. ${advice}`
  );
}

export interface DetailedStormForecast {
  city: string;
  tempC: number;
  condition: string;
  humidity: number;
  windKmh: number;
  gustKmh?: number;
  isHeavyRainOrStorm: boolean;
  severity: 'high' | 'medium' | 'low';
  timeLabel: string;
  badgeText: string;
  speechMessage: string;
}

const WEATHER_GEO_CACHE_KEY = 'vl_geo_cache_v1';

async function resolveStormLocationCoords(
  locationLabel: string,
  coords?: { lat: number; lon: number }
): Promise<{ lat: number; lon: number; resolvedLocation: string }> {
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
    let resolvedLocation = locationLabel || 'Vị trí hiện tại';
    if (typeof window !== 'undefined') {
      try {
        const displayName = await osmReverseGeocode(coords.lat, coords.lon);
        if (displayName && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(displayName)) {
          const parts = displayName
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p && !/^(việt nam|vietnam|\d{5,6})$/i.test(p));
          resolvedLocation = parts.slice(0, 3).join(', ') || displayName;
        }
      } catch {
        // Keep locationLabel
      }
    }
    return { lat: coords.lat, lon: coords.lon, resolvedLocation };
  }

  const cleaned = (locationLabel || '').trim();
  const norm = stripAccentsLower(cleaned);
  const presets: Record<string, [number, number, string]> = {
    'ha noi': [21.0285, 105.8542, 'Hà Nội'],
    'da nang': [16.0544, 108.2022, 'Đà Nẵng'],
    'da lat': [11.9404, 108.4583, 'Đà Lạt'],
    'can tho': [10.0452, 105.7469, 'Cần Thơ'],
    'hai phong': [20.8449, 106.6881, 'Hải Phòng'],
    'nha trang': [12.2388, 109.1967, 'Nha Trang'],
    'vung tau': [10.4114, 107.1362, 'Vũng Tàu'],
    hue: [16.4637, 107.5909, 'Huế'],
    'phu quoc': [10.2899, 103.984, 'Phú Quốc'],
    'binh duong': [11.173, 106.671, 'Bình Dương'],
    'dong nai': [10.9574, 106.8427, 'Đồng Nai'],
    'binh tan': [10.7652, 106.6038, 'Bình Tân, TP. Hồ Chí Minh'],
    'tan phu': [10.7901, 106.6282, 'Tân Phú, TP. Hồ Chí Minh'],
    'tan binh': [10.8015, 106.6526, 'Tân Bình, TP. Hồ Chí Minh'],
    'binh chanh': [10.72, 106.5667, 'Bình Chánh, TP. Hồ Chí Minh'],
    'thu duc': [10.8494, 106.7537, 'Thủ Đức, TP. Hồ Chí Minh'],
    'go vap': [10.8387, 106.6653, 'Gò Vấp, TP. Hồ Chí Minh'],
  };

  const presetHit = Object.entries(presets).find(([k]) => norm.includes(k));
  if (presetHit) {
    return {
      lat: presetHit[1][0],
      lon: presetHit[1][1],
      resolvedLocation: cleaned || presetHit[1][2],
    };
  }

  if (norm && !norm.includes('ho chi minh') && !norm.includes('sai gon') && !norm.includes('tphcm')) {
    try {
      const cachedRaw = localStorage.getItem(WEATHER_GEO_CACHE_KEY);
      const cache = cachedRaw ? (JSON.parse(cachedRaw) as Record<string, { lat: number; lon: number; label: string }>) : {};
      if (cache[norm]) {
        return { lat: cache[norm].lat, lon: cache[norm].lon, resolvedLocation: cache[norm].label || cleaned };
      }
      const geoRes = await fetchWithTimeout(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleaned)}&count=1&language=vi&format=json`
      );
      if (geoRes.ok) {
        const geoJson = (await geoRes.json()) as {
          results?: Array<{ name?: string; admin1?: string; latitude?: number; longitude?: number }>;
        };
        const g = geoJson.results?.[0];
        if (typeof g?.latitude === 'number' && typeof g?.longitude === 'number') {
          const label = g.name ? (g.admin1 && g.admin1 !== g.name ? `${g.name}, ${g.admin1}` : g.name) : cleaned;
          cache[norm] = { lat: g.latitude, lon: g.longitude, label };
          localStorage.setItem(WEATHER_GEO_CACHE_KEY, JSON.stringify(cache));
          return { lat: g.latitude, lon: g.longitude, resolvedLocation: label };
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    lat: 10.7652,
    lon: 106.6038,
    resolvedLocation: cleaned || 'TP. Hồ Chí Minh',
  };
}

export async function fetchDetailedRainForecast(
  locationLabel = 'TP. Hồ Chí Minh',
  pendingDeliveriesToday = 0,
  coords?: { lat: number; lon: number }
): Promise<DetailedStormForecast | null> {
  const { lat, lon, resolvedLocation } = await resolveStormLocationCoords(locationLabel, coords);
  const shortPlace = resolvedLocation.split(',')[0]?.trim() || 'khu vực của anh';

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,precipitation` +
      `&hourly=precipitation,precipitation_probability,weather_code,wind_gusts_10m&forecast_days=2&timezone=Asia%2FHo_Chi_Minh`;

    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        wind_gusts_10m?: number;
        precipitation?: number;
      };
      hourly?: {
        precipitation?: number[];
        precipitation_probability?: number[];
        weather_code?: number[];
        wind_gusts_10m?: number[];
      };
    };

    const tempC = Math.round(data.current?.temperature_2m ?? 0);
    const humidity = Math.round(data.current?.relative_humidity_2m ?? 0);
    const windKmh = Math.round(data.current?.wind_speed_10m ?? 0);
    const currentGust = Math.round(data.current?.wind_gusts_10m ?? windKmh);
    const currentCode = Number(data.current?.weather_code ?? 0);
    const currentPrecip = Number(data.current?.precipitation ?? 0);

    const now = new Date();
    const nowHour = Math.max(0, Math.min(23, now.getHours()));
    const probs = data.hourly?.precipitation_probability || [];
    const precips = data.hourly?.precipitation || [];
    const codes = data.hourly?.weather_code || [];
    const gusts = data.hourly?.wind_gusts_10m || [];

    // Inspect current hour + next 3 hours (safe across midnight because forecast_days=2)
    let peakIdx = nowHour;
    let peakScore = -1;
    for (let idx = nowHour; idx <= nowHour + 3 && idx < precips.length; idx++) {
      const p = Number(precips[idx] ?? 0);
      const prob = Number(probs[idx] ?? 0);
      const code = Number(codes[idx] ?? currentCode);
      const g = Number(gusts[idx] ?? currentGust);
      const score = p * 12 + prob + (code >= 95 ? 120 : code >= 80 ? 60 : code >= 61 ? 30 : 0) + (g >= 45 ? 40 : 0);
      if (score > peakScore) {
        peakScore = score;
        peakIdx = idx;
      }
    }

    const peakPrecip = Number(precips[peakIdx] ?? currentPrecip);
    const peakProb = Number(probs[peakIdx] ?? 0);
    const peakCode = Number(codes[peakIdx] ?? currentCode);
    const maxGust = Math.max(currentGust, Number(gusts[peakIdx] ?? 0));

    const hasThunderstorm = currentCode >= 95 || peakCode >= 95;
    const hasHighWind = maxGust >= 45;
    const hasHeavyRain =
      hasThunderstorm ||
      hasHighWind ||
      currentCode >= 80 ||
      peakCode >= 80 ||
      currentPrecip >= 5.0 ||
      peakPrecip >= 5.0 ||
      (peakPrecip >= 2.0 && peakProb >= 65);
    const hasModerateRain =
      hasHeavyRain ||
      currentPrecip >= 0.8 ||
      peakPrecip >= 1.0 ||
      peakProb >= 60 ||
      (peakCode >= 51 && peakCode < 80);

    const severity: 'high' | 'medium' | 'low' =
      hasThunderstorm || hasHighWind || currentPrecip >= 8 || peakPrecip >= 8
        ? 'high'
        : hasHeavyRain || hasModerateRain
          ? 'medium'
          : 'low';

    const offsetHours = Math.max(0, peakIdx - nowHour);
    const peakHourClock = peakIdx % 24;
    const timeLabel =
      offsetHours === 0
        ? `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        : `${String(peakHourClock).padStart(2, '0')}:00`;

    const { label: currentLabel } = wmoCodeToVietnamese(currentCode);
    const { label: peakLabel } = wmoCodeToVietnamese(peakCode);
    const deliveryHint =
      pendingDeliveriesToday > 0
        ? ` Hiện có ${pendingDeliveriesToday} đơn cần giao hôm nay, anh nên sắp xếp đi sớm và bọc chống nước kỹ cho máy.`
        : '';

    const timingPhrase =
      offsetHours === 0 ? 'hiện đang có' : `dự báo khoảng ${offsetHours} giờ nữa (lúc ${timeLabel}) có`;

    if (hasHeavyRain) {
      const hazardDesc = hasThunderstorm
        ? 'mưa dông, gió giật mạnh'
        : hasHighWind
          ? `mưa rào kèm gió giật ${Math.round(maxGust)} km/h`
          : peakLabel;
      const badgeTitle = hasThunderstorm || hasHighWind ? 'Cảnh báo dông gió' : 'Cảnh báo mưa to';
      return {
        city: resolvedLocation,
        tempC,
        condition: currentLabel,
        humidity,
        windKmh,
        gustKmh: Math.round(maxGust),
        isHeavyRainOrStorm: true,
        severity,
        timeLabel,
        badgeText: `${badgeTitle} (${timeLabel}) · ${shortPlace}`,
        speechMessage: `Cảnh báo thời tiết tại ${shortPlace}: ${timingPhrase} ${hazardDesc}, lượng mưa ước tính ${Math.max(currentPrecip, peakPrecip).toFixed(1)} mm/giờ (xác suất ${peakProb}%). Mức độ: ${severity === 'high' ? 'Cao' : 'Trung bình'}. Anh nhớ mặc áo mưa và che chắn hàng hóa cẩn thận.${deliveryHint}`,
      };
    }

    if (hasModerateRain) {
      return {
        city: resolvedLocation,
        tempC,
        condition: currentLabel,
        humidity,
        windKmh,
        gustKmh: Math.round(maxGust),
        isHeavyRainOrStorm: false,
        severity: 'medium',
        timeLabel,
        badgeText: `Có khả năng mưa (${timeLabel}) · ${shortPlace}`,
        speechMessage: `Thời tiết tại ${shortPlace}: hiện ${currentLabel}, ${tempC}°C; ${timingPhrase} ${peakLabel} (xác suất ${peakProb}%, gió ${windKmh} km/h). Mức độ lưu ý: Trung bình, anh nên mang theo áo mưa khi đi giao hàng.${deliveryHint}`,
      };
    }

    return {
      city: resolvedLocation,
      tempC,
      condition: currentLabel,
      humidity,
      windKmh,
      gustKmh: Math.round(maxGust),
      isHeavyRainOrStorm: false,
      severity: 'low',
      timeLabel,
      badgeText: `Thời tiết ổn định · ${shortPlace}`,
      speechMessage: `Thời tiết tại ${shortPlace} hiện ${currentLabel}, ${tempC}°C, độ ẩm ${humidity}%, gió ${windKmh} km/h. Vài giờ tới chưa ghi nhận cảnh báo mưa bão lớn, thuận tiện giao nhận hàng.`,
    };
  } catch {
    return null;
  }
}

function trySolveOfflineMath(rawText: string): string | null {
  const pctMatch = rawText.match(/(\d+(?:[.,]\d+)?)\s*%\s*(?:của|x|\*)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|ngàn|nghìn|k)?/i);
  if (pctMatch) {
    const pct = parseFloat(pctMatch[1].replace(',', '.'));
    let base = parseFloat(pctMatch[2].replace(',', '.'));
    const unit = (pctMatch[3] || '').toLowerCase();
    if (unit === 'triệu' || unit === 'tr') base *= 1_000_000;
    else if (unit === 'ngàn' || unit === 'nghìn' || unit === 'k') base *= 1_000;
    const val = (pct / 100) * base;
    return `${pct}% của ${base.toLocaleString('vi-VN')} là ${val.toLocaleString('vi-VN')}.`;
  }

  const exprCleaned = rawText
    .replace(/tính\s*(?:giúp|giùm|hộ|cho\s*anh)?/gi, '')
    .replace(/bao nhiêu|bằng mấy|là mấy|\?/gi, '')
    .replace(/cộng/gi, '+')
    .replace(/trừ/gi, '-')
    .replace(/nhân|x/gi, '*')
    .replace(/chia/gi, '/')
    .replace(/,/g, '.')
    .trim();

  if (/^[\d\s+\-*/().]+$/.test(exprCleaned) && /[+\-*/]/.test(exprCleaned)) {
    try {
      const result = Function(`"use strict"; return (${exprCleaned})`)() as number;
      if (typeof result === 'number' && Number.isFinite(result)) {
        const formatted = Number.isInteger(result)
          ? result.toLocaleString('vi-VN')
          : Number(result.toFixed(4)).toLocaleString('vi-VN');
        return `Kết quả phép tính ${exprCleaned} = ${formatted}.`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function detectSemanticShoppingOffline(rawText: string): string | null {
  const lower = stripAccentsLower(rawText);
  const isInternalShopMachine =
    lower.includes('tao don') ||
    lower.includes('bang gia may') ||
    lower.includes('in nhiet') ||
    lower.includes('may chat') ||
    lower.includes('may dap') ||
    lower.includes('may ep') ||
    lower.includes('may lam giay');

  const hasExplicitMarketplace =
    lower.includes('shopee') ||
    lower.includes('lazada') ||
    lower.includes('tiki') ||
    lower.includes('tiktok shop') ||
    lower.includes('sendo');

  if (isInternalShopMachine && !hasExplicitMarketplace) {
    return null;
  }

  const hasShopCue =
    lower.includes('tim mua') ||
    lower.includes('muon mua') ||
    lower.includes('can mua') ||
    lower.includes('mua o dau') ||
    lower.includes('ban o dau') ||
    lower.includes('cho nao ban') ||
    lower.includes('goi y noi ban') ||
    lower.includes('noi ban') ||
    lower.includes('cho ban') ||
    lower.includes('cua hang ban') ||
    lower.includes('shop ban') ||
    lower.includes('goi y mua') ||
    hasExplicitMarketplace ||
    /^mua\s+/i.test(lower);
  if (!hasShopCue) return null;

  return (
    rawText
      .replace(
        /^(?:ok\s+trợ\s+lý[,\s]+|hey\s+vĩ\s+lương[,\s]+)?(?:hãy\s+|cho\s+tôi\s+|giúp\s+tôi\s+)?(?:gợi\s+ý\s+nơi\s+bán|gợi\s+ý\s+mua|nơi\s+bán|chỗ\s+nào\s+bán|chỗ\s+bán|cửa\s+hàng\s+bán|shop\s+bán|tìm\s+mua|muốn\s+mua|cần\s+mua|mua|tìm)\s*/i,
        ''
      )
      .replace(/\s*(?:trên|ở|giá rẻ|giá bao nhiêu|ở đâu).*$/i, '')
      .replace(/[?？]+$/, '')
      .trim() || 'Sản phẩm đang tìm'
  );
}

/**
 * Smart offline fallback responder (used ONLY when Gemini API is unreachable or quota-exhausted).
 * Never repeats the user's question verbatim and never forces shopping cards for general questions.
 */
export function generateOfflineAssistantReply(
  rawText: string,
  data: {
    orders: Order[];
    customers: Customer[];
    inventory: InventoryItem[];
  }
): string {
  const lower = stripAccentsLower(rawText);
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const monthPrefix = todayStr.slice(0, 7);

  const todayOrders = data.orders.filter((o) => o.createdAt.slice(0, 10) === todayStr);
  const monthOrders = data.orders.filter((o) => o.createdAt.slice(0, 7) === monthPrefix);

  const todayRevenue = todayOrders.reduce((s, o) => s + o.totalPrice, 0);
  const todayCollected = todayOrders.reduce((s, o) => s + o.depositAmount, 0);
  const todayDebt = todayOrders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);

  const monthRevenue = monthOrders.reduce((s, o) => s + o.totalPrice, 0);
  const monthCollected = monthOrders.reduce((s, o) => s + o.depositAmount, 0);
  const monthDebt = monthOrders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);

  const totalDebt = data.orders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);
  const totalStock = data.inventory.reduce((s, i) => s + i.stock, 0);

  // 1. Math & percentage calculations
  const mathAns = trySolveOfflineMath(rawText);
  if (mathAns) {
    return ensureFollowUpQuestion(mathAns);
  }

  // 2. Semantic shopping reply (when offline fallback hits a shopping query)
  const shopProduct = detectSemanticShoppingOffline(rawText);
  if (shopProduct) {
    const items = buildShoppingItemsForProduct(shopProduct);
    return ensureFollowUpQuestion(
      `Gợi ý mua "${shopProduct}" cho anh Lương trên các sàn uy tín:\n` +
        items
          .slice(0, 3)
          .map((it) => `• ${it.store}: ${it.price}`)
          .join('\n')
    );
  }

  // 3. Today's sales breakdown
  if (lower.includes('may gi cho ai') || (lower.includes('hom nay') && lower.includes('cho ai'))) {
    if (todayOrders.length === 0) {
      return ensureFollowUpQuestion(`Hôm nay (${todayStr}) chưa có đơn hàng nào được tạo anh Lương nhé.`);
    }
    const details = todayOrders
      .map(
        (o, idx) =>
          `${idx + 1}. ${o.customerName} mua ${o.productName} — ${formatVND(o.totalPrice)} (Cọc: ${formatVND(o.depositAmount)}, Còn: ${formatVND(o.remainingAmount)})`
      )
      .join('\n');
    return ensureFollowUpQuestion(`Hôm nay anh bán được ${todayOrders.length} máy:\n${details}`);
  }

  if (lower.includes('thang nay') && (lower.includes('doanh thu') || lower.includes('ban duoc') || lower.includes('bao nhieu'))) {
    return ensureFollowUpQuestion(
      `Doanh thu tháng ${now.getMonth() + 1}/${now.getFullYear()}:\n• Bán được: ${monthOrders.length} máy\n• Tổng doanh thu: ${formatVND(monthRevenue)}\n• Đã thu / cọc: ${formatVND(monthCollected)}\n• Khách còn nợ: ${formatVND(monthDebt)}.`
    );
  }

  if (
    lower.includes('ban duoc') ||
    lower.includes('doanh thu') ||
    lower.includes('hom nay ban') ||
    lower.includes('bao nhieu don')
  ) {
    return ensureFollowUpQuestion(
      `Báo cáo hôm nay (${todayStr}):\n• Bán được: ${todayOrders.length} máy\n• Tổng doanh thu: ${formatVND(todayRevenue)}\n• Đã thu (cọc): ${formatVND(todayCollected)}\n• Còn nợ của hôm nay: ${formatVND(todayDebt)}\n• Tổng công nợ toàn shop: ${formatVND(totalDebt)}\n• Kho còn: ${totalStock} máy.`
    );
  }

  if (lower.includes('chua coc') || lower.includes('khong coc')) {
    const noDep = data.orders.filter((o) => o.depositAmount <= 0 && o.remainingAmount > 0);
    if (noDep.length === 0) {
      return ensureFollowUpQuestion('Hiện không có đơn nào chưa đặt cọc anh Lương nhé.');
    }
    const list = noDep
      .map((o) => `• ${o.customerName} (${o.productName}): ${formatVND(o.totalPrice)} — chưa cọc`)
      .join('\n');
    return ensureFollowUpQuestion(`Có ${noDep.length} đơn khách chưa đặt cọc:\n${list}`);
  }

  if (lower.includes('no ') || lower.includes('cong no') || lower.includes('con no') || lower.includes('chua tra')) {
    const debtOrders = data.orders.filter((o) => o.remainingAmount > 0);
    if (debtOrders.length === 0) {
      return ensureFollowUpQuestion('Hiện tại tất cả đơn hàng đã thanh toán đủ, không có công nợ tồn đọng anh Lương ạ.');
    }
    const topList = debtOrders
      .slice(0, 6)
      .map((o) => `• ${o.customerName} (${o.productName}): còn nợ ${formatVND(o.remainingAmount)}`)
      .join('\n');
    return ensureFollowUpQuestion(`Tổng công nợ hiện tại là ${formatVND(totalDebt)} từ ${debtOrders.length} đơn:\n${topList}`);
  }

  if (lower.includes('mua may lan') || lower.includes('may lan roi')) {
    const targetCustomer = data.customers.find((c) => {
      const cCore = stripAccentsLower(c.name).replace(/^(anh|chi|chu|bac|em|co)\s+/i, '');
      return cCore && lower.includes(cCore);
    });
    if (targetCustomer) {
      const matchedOrders = data.orders.filter(
        (o) =>
          stripAccentsLower(o.customerName).includes(stripAccentsLower(targetCustomer.name)) ||
          o.phone === targetCustomer.phone
      );
      const count = Math.max(targetCustomer.orderCount, matchedOrders.length);
      return ensureFollowUpQuestion(
        `Khách ${targetCustomer.name} (${targetCustomer.phone}) đã mua ${count} lần, tổng chi tiêu ${formatVND(targetCustomer.totalSpent)}, hiện còn nợ ${formatVND(targetCustomer.totalDebt)}. Máy gần nhất: ${targetCustomer.lastProduct}.`
      );
    }
    return ensureFollowUpQuestion(`Shop đang có ${data.customers.length} khách. Anh đọc rõ tên khách để em kiểm tra số lần mua nhé.`);
  }

  if (lower.includes('kho') || lower.includes('ton kho') || lower.includes('con bao nhieu may')) {
    const specificMatch = lower.match(/(?:may|kho con bao nhieu)\s+([a-z0-9\s]+)/);
    const qTerm = specificMatch?.[1]
      ?.replace(/bao nhieu|may|trong kho|con|khong/g, '')
      .trim();

    if (qTerm && qTerm.length >= 2) {
      const matchedItems = data.inventory.filter((i) => stripAccentsLower(i.name).includes(qTerm));
      if (matchedItems.length > 0) {
        const lines = matchedItems
          .map((i) => `• ${i.name}: còn ${i.stock} máy (${formatVND(i.price)})`)
          .join('\n');
        return ensureFollowUpQuestion(`Kiểm tra kho cho "${qTerm}":\n${lines}`);
      }
      return ensureFollowUpQuestion(
        `Trong kho hiện không thấy mẫu "${qTerm}". Toàn kho hiện còn ${totalStock} máy (${data.inventory.length} dòng sản phẩm).`
      );
    }

    const preview = data.inventory
      .filter((i) => i.stock > 0)
      .slice(0, 6)
      .map((i) => `• ${i.name}: ${i.stock} máy (${formatVND(i.price)})`)
      .join('\n');
    return ensureFollowUpQuestion(
      `Kho VĨ LƯƠNG BUSINESS hiện còn tổng cộng ${totalStock} máy (${data.inventory.length} dòng sản phẩm):\n${preview || 'Kho đang trống.'}`
    );
  }

  // MACHINE_CATALOG prices & combos
  if (
    lower.includes('combo') ||
    lower.includes('bang gia may') ||
    lower.includes('giay da') ||
    lower.includes('day nit') ||
    lower.includes('ba lo') ||
    lower.includes('in nhiet') ||
    lower.includes('may chat') ||
    lower.includes('may dap')
  ) {
    if (lower.includes('combo') || lower.includes('bang gia')) {
      return ensureFollowUpQuestion(suggestMachineComboOffline(rawText));
    }
    const catHits = searchMachineCatalog(rawText);
    if (catHits.length > 0) {
      return ensureFollowUpQuestion(
        `Bảng giá máy VĨ LƯƠNG BUSINESS:\n${catHits
          .map((m) => `• ${m.name}: ${formatVND(m.price)} (Bảo hành ${m.warranty}) — ${m.description}`)
          .join('\n')}`
      );
    }
    return ensureFollowUpQuestion(
      `Danh mục máy sẵn có (${MACHINE_CATALOG.length} dòng):\n${MACHINE_CATALOG.slice(0, 6)
        .map((m) => `• ${m.name}: ${formatVND(m.price)}`)
        .join('\n')}`
    );
  }

  if (lower.includes('khach hang') || lower.includes('bao nhieu khach')) {
    return ensureFollowUpQuestion(
      `Danh bạ shop hiện có ${data.customers.length} khách hàng. Anh có thể bảo "Gọi cho [tên khách]" hoặc "Nhắn Zalo cho [tên khách]" bất cứ lúc nào ạ.`
    );
  }

  const timeDateTetOffline = getTimeDateTetAnswer(lower, now);
  if (timeDateTetOffline) {
    return ensureFollowUpQuestion(timeDateTetOffline);
  }

  if (lower.includes('chao') || lower.includes('xin chao') || lower === 'hi' || lower === 'hello') {
    return ensureFollowUpQuestion(
      `Chào anh Trần Vĩ Lương! Em là trợ lý thông minh của VĨ LƯƠNG BUSINESS. Em có thể trả lời mọi câu hỏi về thời tiết, mua sắm, kiến thức, toán học, dịch thuật, viết bài, cũng như tạo đơn hàng, kiểm kho (${totalStock} máy), đọc thông báo và gọi/nhắn Zalo cho khách.`
    );
  }

  // Honest general-knowledge guess prefix when offline fallback has no exact Gemini connection
  return ensureFollowUpQuestion(
    `Em chưa chắc, để em đoán dựa trên dữ liệu và kiến thức hiện có khi đang ngoại tuyến: Nếu anh cần thông tin chuyên sâu về viết bài, dịch thuật hoặc giải thích chi tiết chủ đề này, anh hãy kiểm tra kết nối mạng / API Key để Gemini phân tích đầy đủ hơn. Trong lúc chờ mạng, anh cũng có thể hỏi em về thời tiết các tỉnh, tính toán nhanh, giá máy sản xuất, tìm nơi mua sắm hoặc lên đơn hàng trực tiếp ạ.`
  );
}

const PLACE_THUMBNAIL_BY_CATEGORY = {
  seafood: '/assets/places/place_seafood.svg',
  goatBbq: '/assets/places/place_goat_bbq.svg',
  hotpot: '/assets/places/place_hotpot.svg',
  cafe: '/assets/places/place_cafe.svg',
  noodles: '/assets/places/place_noodles.svg',
  shop: '/assets/places/place_shop.svg',
} as const;

const PLACE_THUMBNAIL_POOL: string[] = [
  PLACE_THUMBNAIL_BY_CATEGORY.seafood,
  PLACE_THUMBNAIL_BY_CATEGORY.goatBbq,
  PLACE_THUMBNAIL_BY_CATEGORY.hotpot,
  PLACE_THUMBNAIL_BY_CATEGORY.cafe,
  PLACE_THUMBNAIL_BY_CATEGORY.noodles,
  PLACE_THUMBNAIL_BY_CATEGORY.shop,
];

export function resolvePlaceCardImage(
  placeName: string,
  query = '',
  index = 0
): string {
  const matchByText = (text: string): string | null => {
    const lower = stripAccentsLower(text);
    if (!lower) return null;
    if (/(\boc\b|hai san|so huyet|cua|tom|muc|nhau binh dan)/.test(lower)) {
      return PLACE_THUMBNAIL_BY_CATEGORY.seafood;
    }
    if (/(\blau\b|lau bo|lau thai|lau ca|buffet|ten lua)/.test(lower)) {
      return PLACE_THUMBNAIL_BY_CATEGORY.hotpot;
    }
    if (/(\bde\b|de tuoi|nuong|bbq|thit nuong|suon|bo ne|binh long)/.test(lower)) {
      return PLACE_THUMBNAIL_BY_CATEGORY.goatBbq;
    }
    if (/(ca phe|cafe|coffee|tra sua|tra chanh|sinh to|nuoc ep|quan nuoc)/.test(lower)) {
      return PLACE_THUMBNAIL_BY_CATEGORY.cafe;
    }
    if (/(\bpho\b|\bbun\b|hu tieu|mi quang|banh canh|\bcom\b|banh mi|xoi|chao)/.test(lower)) {
      return PLACE_THUMBNAIL_BY_CATEGORY.noodles;
    }
    return null;
  };

  const fromName = matchByText(placeName);
  if (fromName) return fromName;
  const fromQuery = matchByText(query);
  if (fromQuery) return fromQuery;
  const safeIdx = Math.abs(index) % PLACE_THUMBNAIL_POOL.length;
  return PLACE_THUMBNAIL_POOL[safeIdx] || PLACE_THUMBNAIL_BY_CATEGORY.shop;
}

export function buildPlaceCardsFromQuery(
  query: string,
  places?: Array<{ title: string; uri: string }>
): AssistantPlaceCard[] {
  if (places && places.length > 0) {
    return places.slice(0, 5).map((p, idx) => ({
      name: p.title,
      rating: (4.6 - idx * 0.1).toFixed(1),
      reviews: `${180 + idx * 75} đánh giá`,
      status: 'Đang mở cửa · Đóng cửa lúc 23:30',
      address: query.toLowerCase().includes('bình tân')
        ? 'Quận Bình Tân, TP. Hồ Chí Minh'
        : 'TP. Hồ Chí Minh',
      image: resolvePlaceCardImage(p.title, query, idx),
      phone: '0909123456',
      website: p.uri,
      directionsQuery: `${p.title} ${query}`,
    }));
  }

  return [
    {
      name: `Quán Ốc Gió — ${query.includes('Bình Tân') ? 'Bình Tân' : 'Khu vực gần bạn'}`,
      rating: '4.7',
      reviews: '428 đánh giá',
      status: 'Đang mở cửa · Tới 00:00',
      address: 'Đường Tên Lửa, Bình Trị Đông B, Bình Tân, TP.HCM',
      image: resolvePlaceCardImage('Quán Ốc Gió', query, 0),
      phone: '0908334455',
      website: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Ốc Gió Bình Tân')}`,
      directionsQuery: 'Ốc Gió Bình Tân TP.HCM',
    },
    {
      name: 'Dê Tươi Bình Long',
      rating: '4.6',
      reviews: '312 đánh giá',
      status: 'Đang mở cửa · Tới 23:30',
      address: '215 Bình Long, Bình Hưng Hòa A, Bình Tân, TP.HCM',
      image: resolvePlaceCardImage('Dê Tươi Bình Long', query, 1),
      phone: '0909778899',
      website: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Dê Tươi Bình Long Bình Tân')}`,
      directionsQuery: 'Dê Tươi Bình Long Bình Tân TP.HCM',
    },
    {
      name: 'Lẩu & Nướng Tên Lửa',
      rating: '4.5',
      reviews: '264 đánh giá',
      status: 'Đang mở cửa · Tới 23:00',
      address: '88 Đường số 7, Bình Trị Đông B, Bình Tân, TP.HCM',
      image: resolvePlaceCardImage('Lẩu & Nướng Tên Lửa', query, 2),
      phone: '0918445566',
      website: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
      directionsQuery: `Lẩu Nướng Đường số 7 Bình Tân`,
    },
  ];
}

interface LotteryProvinceDef {
  name: string;
  region: 'mb' | 'mt' | 'mn';
  aliases: string[];
}

const LOTTERY_PROVINCES: LotteryProvinceDef[] = [
  // Miền Bắc
  { name: 'Miền Bắc', region: 'mb', aliases: ['mien bac', 'xsmb', 'thu do', 'ha noi', 'bac ninh', 'hai phong', 'quang ninh', 'nam dinh', 'thai binh'] },
  // Miền Nam
  { name: 'TP.HCM', region: 'mn', aliases: ['tp hcm', 'tphcm', 'ho chi minh', 'sai gon', 'xshcm'] },
  { name: 'Đồng Nai', region: 'mn', aliases: ['dong nai', 'xsdn', 'bien hoa'] },
  { name: 'Cần Thơ', region: 'mn', aliases: ['can tho', 'xsct'] },
  { name: 'Sóc Trăng', region: 'mn', aliases: ['soc trang', 'xsst'] },
  { name: 'An Giang', region: 'mn', aliases: ['an giang', 'xsag'] },
  { name: 'Tây Ninh', region: 'mn', aliases: ['tay ninh', 'xstn'] },
  { name: 'Bình Thuận', region: 'mn', aliases: ['binh thuan', 'xsbt', 'phan thiet'] },
  { name: 'Vĩnh Long', region: 'mn', aliases: ['vinh long', 'xsvl'] },
  { name: 'Bình Dương', region: 'mn', aliases: ['binh duong', 'xsbd', 'thu dau mot'] },
  { name: 'Trà Vinh', region: 'mn', aliases: ['tra vinh', 'xstv'] },
  { name: 'Long An', region: 'mn', aliases: ['long an', 'xsla'] },
  { name: 'Bình Phước', region: 'mn', aliases: ['binh phuoc', 'xsbp'] },
  { name: 'Hậu Giang', region: 'mn', aliases: ['hau giang', 'xshg'] },
  { name: 'Tiền Giang', region: 'mn', aliases: ['tien giang', 'xstg', 'my tho'] },
  { name: 'Kiên Giang', region: 'mn', aliases: ['kien giang', 'xskg', 'rach gia', 'phu quoc'] },
  { name: 'Đà Lạt', region: 'mn', aliases: ['da lat', 'lam dong', 'xsdl'] },
  { name: 'Đồng Tháp', region: 'mn', aliases: ['dong thap', 'xsdt', 'cao lanh'] },
  { name: 'Cà Mau', region: 'mn', aliases: ['ca mau', 'xscm'] },
  { name: 'Bến Tre', region: 'mn', aliases: ['ben tre', 'xsbtr'] },
  { name: 'Vũng Tàu', region: 'mn', aliases: ['vung tau', 'ba ria', 'xsvt'] },
  { name: 'Bạc Liêu', region: 'mn', aliases: ['bac lieu', 'xsbl'] },
  // Miền Trung
  { name: 'Đà Nẵng', region: 'mt', aliases: ['da nang', 'xsdng'] },
  { name: 'Khánh Hòa', region: 'mt', aliases: ['khanh hoa', 'nha trang', 'xskh'] },
  { name: 'Thừa Thiên Huế', region: 'mt', aliases: ['hue', 'thua thien hue', 'xstth'] },
  { name: 'Phú Yên', region: 'mt', aliases: ['phu yen', 'tuy hoa', 'xspy'] },
  { name: 'Đắk Lắk', region: 'mt', aliases: ['dak lak', 'dac lac', 'buon ma thuot', 'xsdlk'] },
  { name: 'Quảng Nam', region: 'mt', aliases: ['quang nam', 'tam ky', 'xsqnm'] },
  { name: 'Bình Định', region: 'mt', aliases: ['binh dinh', 'quy nhon', 'xsbdi'] },
  { name: 'Quảng Trị', region: 'mt', aliases: ['quang tri', 'xsqt'] },
  { name: 'Quảng Bình', region: 'mt', aliases: ['quang binh', 'xsqb'] },
  { name: 'Gia Lai', region: 'mt', aliases: ['gia lai', 'pleiku', 'xsgl'] },
  { name: 'Ninh Thuận', region: 'mt', aliases: ['ninh thuan', 'phan rang', 'xsnt'] },
  { name: 'Quảng Ngãi', region: 'mt', aliases: ['quang ngai', 'xsqng'] },
  { name: 'Đắk Nông', region: 'mt', aliases: ['dak nong', 'dac nong', 'xsdno'] },
  { name: 'Kon Tum', region: 'mt', aliases: ['kon tum', 'xskt'] },
];

export function detectLotteryProvince(rawText: string): LotteryProvinceDef | null {
  const norm = stripAccentsLower(rawText);
  for (const prov of LOTTERY_PROVINCES) {
    if (prov.aliases.some((alias) => norm.includes(alias))) {
      return prov;
    }
  }
  return null;
}

export function detectLotteryRegion(rawText: string): 'mb' | 'mt' | 'mn' {
  const matched = detectLotteryProvince(rawText);
  if (matched) return matched.region;
  const norm = stripAccentsLower(rawText);
  if (norm.includes('mien trung') || norm.includes('xsmt')) return 'mt';
  if (norm.includes('mien bac') || norm.includes('xsmb')) return 'mb';
  return 'mn';
}

export function isLotteryQuery(rawText: string): boolean {
  const norm = stripAccentsLower(rawText);
  if (
    norm.includes('xo so') ||
    norm.includes('ket qua xo so') ||
    norm.includes('kqxs') ||
    norm.includes('xsmb') ||
    norm.includes('xsmn') ||
    norm.includes('xsmt') ||
    norm.includes('ve so') ||
    norm.includes('so xo') ||
    norm.includes('giai dac biet')
  ) {
    return true;
  }
  return (norm.includes('dai ') || norm.includes('ket qua')) && Boolean(detectLotteryProvince(rawText));
}

function resolveLotteryTargetDateHint(rawText: string): { day: number; month: number } | null {
  const norm = stripAccentsLower(rawText);
  const now = new Date();
  if (norm.includes('hom qua')) {
    const d = new Date(now.getTime() - 86400000);
    return { day: d.getDate(), month: d.getMonth() + 1 };
  }
  if (norm.includes('hom kia') || norm.includes('2 ngay truoc')) {
    const d = new Date(now.getTime() - 2 * 86400000);
    return { day: d.getDate(), month: d.getMonth() + 1 };
  }
  const dateM = norm.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-]\d{2,4})?\b/);
  if (dateM) {
    return { day: Number(dateM[1]), month: Number(dateM[2]) };
  }
  return null;
}

function itemMatchesDateHint(
  item: { title: string; pubDate?: string; description: string },
  hint: { day: number; month: number }
): boolean {
  const hay = `${item.title} ${item.pubDate || ''}`;
  const dPad = String(hint.day).padStart(2, '0');
  const mPad = String(hint.month).padStart(2, '0');
  const candidates = [
    `${hint.day}/${hint.month}`,
    `${dPad}/${mPad}`,
    `${hint.day}-${hint.month}`,
    `${dPad}-${mPad}`,
  ];
  return candidates.some((c) => hay.includes(c));
}

function splitLotteryProvinceBlocks(description: string): Array<{ province: string; body: string }> {
  const raw = (description || '').trim();
  if (!raw) return [];
  const text = raw.replace(/\s+/g, ' ').trim();
  // xskt.com.vn RSS separates provinces with [Tên Tỉnh] or Tên Tỉnh: ĐB: ...
  const bracketMatches = Array.from(text.matchAll(/\[([^\]]{2,30})\]/g));
  if (bracketMatches.length > 0) {
    const blocks: Array<{ province: string; body: string }> = [];
    for (let i = 0; i < bracketMatches.length; i++) {
      const m = bracketMatches[i];
      const start = (m.index || 0) + m[0].length;
      const end = i + 1 < bracketMatches.length ? (bracketMatches[i + 1].index || text.length) : text.length;
      blocks.push({ province: m[1].trim(), body: text.slice(start, end).trim() });
    }
    return blocks;
  }

  // Fallback for "Bến Tre: DB: 123 - G8: 88 | Vũng Tàu: DB: 999 - G8: 09" or newline-delimited province blocks
  const colonMatches = Array.from(
    text.matchAll(/(?:^|\|\s*)([A-ZÀ-Ỹa-zà-ỹ0-9.\- ]{2,32}?)\s*:\s*(?=(?:ĐB|DB|Giải\s*ĐB|G?1|G?8)\s*:)/gi)
  );
  if (colonMatches.length > 0) {
    const blocks: Array<{ province: string; body: string }> = [];
    for (let i = 0; i < colonMatches.length; i++) {
      const m = colonMatches[i];
      const start = (m.index || 0) + m[0].length;
      const end =
        i + 1 < colonMatches.length ? (colonMatches[i + 1].index || text.length) : text.length;
      const body = text.slice(start, end).replace(/\|\s*$/, '').trim();
      const province = (m[1] || '').trim();
      if (province && body) {
        blocks.push({ province, body });
      }
    }
    if (blocks.length > 0) return blocks;
  }

  return [];
}

export function formatLotteryPrizesForSpeechAndDisplay(
  stationTitle: string,
  rawBody: string
): { displayBody: string; speechText: string } {
  let clean = (rawBody || '').replace(/\s+/g, ' ').trim();
  // Expand shorthand lottery prize prefixes clearly with pause punctuation
  const expandPrizeLabels = (src: string, forSpeech: boolean): string => {
    const sep = forSpeech ? ', ' : ' · ';
    return src
      .replace(/(?:^|\s)(?:ĐB|DB|Giải ĐB)\s*:/gi, `${forSpeech ? '. ' : '\n'}Giải đặc biệt: `)
      .replace(/(?:^|\s)(?:G?1|Giải 1)\s*:/gi, `${sep}Giải nhất: `)
      .replace(/(?:^|\s)(?:G?2|Giải 2)\s*:/gi, `${sep}Giải nhì: `)
      .replace(/(?:^|\s)(?:G?3|Giải 3)\s*:/gi, `${sep}Giải ba: `)
      .replace(/(?:^|\s)(?:G?4|Giải 4)\s*:/gi, `${sep}Giải tư: `)
      .replace(/(?:^|\s)(?:G?5|Giải 5)\s*:/gi, `${sep}Giải năm: `)
      .replace(/(?:^|\s)(?:G?6|Giải 6)\s*:/gi, `${sep}Giải sáu: `)
      .replace(/(?:^|\s)(?:G?7|Giải 7)\s*:/gi, `${sep}Giải bảy: `)
      .replace(/(?:^|\s)(?:G?8|Giải 8)\s*:/gi, `${sep}Giải tám: `)
      .replace(/\s-\s/g, forSpeech ? ', ' : ' - ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const displayBody = expandPrizeLabels(clean, false);
  const spokenCore = expandPrizeLabels(clean, true)
    .replace(/:\s*/g, ': ')
    .replace(/\s*,\s*/g, ', ');
  const speechText = `${stationTitle}. ${spokenCore}.`.replace(/\.\s*\./g, '.');
  return { displayBody, speechText };
}

export function selectSingleStationLotteryResult(
  rawText: string,
  region: 'mb' | 'mt' | 'mn',
  items: Array<{ title: string; description: string; link: string; pubDate?: string }>
): {
  title: string;
  provinceName: string;
  summary: string;
  speechText: string;
  webUrl: string;
  selectedItems: Array<{ title: string; description: string; link: string; pubDate?: string }>;
} {
  const regionLabel =
    region === 'mb' ? 'Miền Bắc (XSMB)' : region === 'mt' ? 'Miền Trung (XSMT)' : 'Miền Nam (XSMN)';
  const requestedProv = detectLotteryProvince(rawText);
  const dateHint = resolveLotteryTargetDateHint(rawText);

  let chosenItem = items[0];
  if (dateHint) {
    const byDate = items.find((it) => itemMatchesDateHint(it, dateHint));
    if (byDate) chosenItem = byDate;
  }
  if (requestedProv) {
    const candidates = dateHint
      ? items.filter((it) => itemMatchesDateHint(it, dateHint))
      : items;
    const pool = candidates.length > 0 ? candidates : items;
    const byProv = pool.find((it) => {
      const hay = stripAccentsLower(`${it.title} ${it.description}`);
      return requestedProv.aliases.some((alias) => hay.includes(alias));
    });
    if (byProv) chosenItem = byProv;
  }

  let stationTitle = chosenItem.title || `Xổ số ${requestedProv?.name || regionLabel}`;
  let stationBody = chosenItem.description || '';
  const blocks = splitLotteryProvinceBlocks(chosenItem.description);

  if (blocks.length > 0) {
    if (requestedProv) {
      const matchedBlock = blocks.find((b) => {
        const bNorm = stripAccentsLower(b.province);
        return requestedProv.aliases.some((alias) => bNorm.includes(alias));
      });
      if (matchedBlock) {
        stationTitle = `Kết quả Xổ số ${matchedBlock.province} (${chosenItem.title})`;
        stationBody = matchedBlock.body;
      }
    } else if (region !== 'mb' && blocks.length === 1) {
      stationTitle = `${blocks[0].province} — ${chosenItem.title}`;
      stationBody = blocks[0].body;
    }
  }

  const { displayBody, speechText } = formatLotteryPrizesForSpeechAndDisplay(stationTitle, stationBody);
  const provinceName = requestedProv?.name || regionLabel;

  return {
    title: stationTitle,
    provinceName,
    summary: `[Kết quả 1 đài · 1 ngày · ${provinceName}]\n• ${stationTitle}\n${displayBody}`,
    speechText,
    webUrl: chosenItem.link || `https://xskt.com.vn/xs${region}/`,
    selectedItems: [chosenItem],
  };
}

export async function fetchLotteryDirect(rawText: string): Promise<{
  ok: boolean;
  region: 'mb' | 'mt' | 'mn';
  provinceName: string;
  title: string;
  summary: string;
  speechText: string;
  webUrl: string;
  items: Array<{ title: string; description: string; link: string; pubDate?: string }>;
}> {
  const region = detectLotteryRegion(rawText);
  const requestedProv = detectLotteryProvince(rawText);
  const regionLabel =
    region === 'mb' ? 'Miền Bắc (XSMB)' : region === 'mt' ? 'Miền Trung (XSMT)' : 'Miền Nam (XSMN)';
  const webUrl = `https://xskt.com.vn/xs${region}/`;

  if (isNativeAndroid()) {
    try {
      const nativeRes = await nativeFetchLottery(region);
      if (nativeRes?.ok && Array.isArray(nativeRes.items) && nativeRes.items.length > 0) {
        const single = selectSingleStationLotteryResult(rawText, region, nativeRes.items);
        return {
          ok: true,
          region,
          provinceName: single.provinceName,
          title: single.title,
          summary: single.summary,
          speechText: single.speechText,
          webUrl: single.webUrl,
          items: single.selectedItems,
        };
      }
    } catch {
      // fallback to server endpoint
    }
  }

  try {
    const res = await fetchWithTimeout(resolveApiUrl(`/api/lottery?region=${region}`), {}, 10000);
    if (res.ok) {
      const data = (await res.json()) as {
        ok?: boolean;
        title?: string;
        items?: Array<{ title: string; description: string; link: string; pubDate?: string }>;
      };
      if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
        const single = selectSingleStationLotteryResult(rawText, region, data.items);
        return {
          ok: true,
          region,
          provinceName: single.provinceName,
          title: single.title,
          summary: single.summary,
          speechText: single.speechText,
          webUrl: single.webUrl,
          items: single.selectedItems,
        };
      }
    }
  } catch {
    // ignore
  }

  const fallbackMsg = `[Luồng xổ số · Dự phòng] Chưa tải được bảng kết quả trực tiếp cho ${requestedProv?.name || regionLabel} lúc này. Anh Lương bấm mở trang XSKT bên dưới để xem bảng dò số mới nhất nhé.`;
  return {
    ok: false,
    region,
    provinceName: requestedProv?.name || regionLabel,
    title: `Xổ số ${requestedProv?.name || regionLabel}`,
    summary: fallbackMsg,
    speechText: fallbackMsg,
    webUrl,
    items: [],
  };
}

export function isExplicitWebOrPlaceQuery(rawText: string): boolean {
  const norm = stripAccentsLower(rawText || '');
  if (!norm) return false;
  return (
    /\b(mo web|mo trang web|vao trang web|vao web|truy cap|tren web|tren google|tra web|mo trinh duyet|website|https?:\/\/)\b/.test(
      norm
    ) ||
    /\b(quan an|quan nhau|nha hang|ca phe|tra sua|khach san|benh vien|sieu thi|cho |cua hang|dia diem|ban do|chi duong|dan duong|gan day|quanh day|goi y quan|goi y dia diem|goi y cho)\b/.test(
      norm
    ) ||
    Boolean(detectSemanticShoppingOffline(rawText))
  );
}

export function isProductLookupQuery(rawText: string): boolean {
  const norm = stripAccentsLower(rawText);
  if (norm.includes('tao don') || norm.includes('in don') || norm.includes('xoa don')) {
    return false;
  }
  const hasExplicitPlatform =
    norm.includes('shopee') ||
    norm.includes('tiktok') ||
    norm.includes('lazada') ||
    norm.includes('tiki') ||
    norm.includes('sendo');

  const isInternalShopQuestion =
    (norm.includes('cua shop') ||
      norm.includes('ben minh') ||
      norm.includes('may chat') ||
      norm.includes('may dap') ||
      norm.includes('may ep') ||
      norm.includes('may in nhiet') ||
      norm.includes('bang gia may')) &&
    !hasExplicitPlatform;

  if (isInternalShopQuestion) return false;

  return (
    hasExplicitPlatform ||
    norm.includes('check gia') ||
    norm.includes('kiem tra gia') ||
    norm.includes('tim san pham') ||
    Boolean(detectSemanticShoppingOffline(rawText))
  );
}

export async function fetchProductSearchDirect(rawText: string): Promise<{
  ok: boolean;
  query: string;
  summary: string;
  shoppingItems: AssistantShoppingItem[];
  webResults: Array<{ title: string; url: string; domain: string; snippet?: string }>;
}> {
  const cleaned =
    rawText
      .replace(/^(?:tìm mua|muốn mua|cần mua|chỗ nào bán|tìm sản phẩm|check giá|kiểm tra giá|tra giá|tìm|mua)\s*/i, '')
      .replace(/\s*(?:trên shopee|trên lazada|trên tiki|trên tiktok|trên sendo|giá bao nhiêu)\s*/gi, ' ')
      .replace(/[?？]+$/, '')
      .trim() || rawText.trim();

  const shoppingItems = buildShoppingItemsForProduct(cleaned);
  let webResults: Array<{ title: string; url: string; domain: string; snippet?: string }> = [];
  let webSummary = '';

  if (isNativeAndroid()) {
    try {
      const nativeRes = await nativeWebSearch(`${cleaned} giá bán shopee lazada tiki`, 6);
      if (nativeRes?.ok && Array.isArray(nativeRes.results)) {
        webResults = nativeRes.results.slice(0, 5);
        webSummary = nativeRes.summary || '';
      }
    } catch {
      // ignore
    }
  }

  if (webResults.length === 0) {
    try {
      const res = await fetchWithTimeout(
        resolveApiUrl(`/api/products/search?q=${encodeURIComponent(cleaned)}`),
        {},
        10000
      );
      if (res.ok) {
        const data = (await res.json()) as {
          webSummary?: string;
          results?: Array<{ title: string; url: string; domain: string; snippet?: string }>;
          marketplaces?: Array<{ store: string; url: string }>;
        };
        if (Array.isArray(data.results)) {
          webResults = data.results.slice(0, 5);
        }
        webSummary = data.webSummary || '';
      }
    } catch {
      // ignore
    }
  }

  const lines = webResults
    .slice(0, 3)
    .map((r) => `• ${r.title} (${r.domain})${r.snippet ? `: ${r.snippet}` : ''}`)
    .join('\n');

  const summary = lines
    ? `[Luồng sản phẩm] Kết quả tìm "${cleaned}" trên Shopee, TikTok Shop, Lazada, Tiki, Sendo:\n${lines}`
    : webSummary
      ? `[Luồng sản phẩm] ${webSummary}`
      : `[Luồng sản phẩm] Em đã tạo liên kết tìm nhanh "${cleaned}" trên cả 5 sàn Shopee, TikTok Shop, Lazada, Tiki, Sendo bên dưới để anh mở xem giá trực tiếp (không cần API Key AI).`;

  return {
    ok: webResults.length > 0 || shoppingItems.length > 0,
    query: cleaned,
    summary,
    shoppingItems,
    webResults,
  };
}

export async function fetchGeneralWebFallback(rawText: string): Promise<{
  ok: boolean;
  summary: string;
  results: Array<{ title: string; url: string; domain: string; snippet?: string }>;
  fallbackUrl: string;
}> {
  const clean = rawText.trim();
  const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(clean)}`;

  if (isNativeAndroid()) {
    try {
      const nativeRes = await nativeWebSearch(clean, 6);
      if (nativeRes?.ok && Array.isArray(nativeRes.results) && nativeRes.results.length > 0) {
        const topLines = nativeRes.results
          .slice(0, 3)
          .map((r) => `• ${r.title}${r.snippet ? `: ${r.snippet}` : ''}`)
          .join('\n');
        return {
          ok: true,
          summary: `[Dự phòng · Tra cứu trực tiếp]\n${nativeRes.summary || topLines}`,
          results: nativeRes.results.slice(0, 5),
          fallbackUrl: nativeRes.results[0]?.url || fallbackUrl,
        };
      }
    } catch {
      // ignore
    }
  }

  try {
    const res = await fetchWithTimeout(
      resolveApiUrl(`/api/browser/search?q=${encodeURIComponent(clean)}`),
      {},
      10000
    );
    if (res.ok) {
      const data = (await res.json()) as {
        webSummary?: string;
        webResults?: Array<{ title: string; url: string; domain: string; snippet?: string }>;
      };
      const items = Array.isArray(data.webResults) ? data.webResults.slice(0, 5) : [];
      if (data.webSummary || items.length > 0) {
        const topLines = items
          .slice(0, 3)
          .map((r) => `• ${r.title}${r.snippet ? `: ${r.snippet}` : ''}`)
          .join('\n');
        return {
          ok: true,
          summary: `[Dự phòng · Tra cứu trực tiếp]\n${data.webSummary || topLines}`,
          results: items,
          fallbackUrl: items[0]?.url || fallbackUrl,
        };
      }
    }
  } catch {
    // ignore
  }

  return {
    ok: false,
    summary: `[Dự phòng] Hiện chưa lấy được tóm tắt nhanh. Anh bấm mở trang web trực tiếp bên dưới để xem ngay kết quả cho "${clean}".`,
    results: [],
    fallbackUrl,
  };
}

