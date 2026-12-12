import { Preferences } from '@capacitor/preferences';
import { ServiceApiKeys } from '../types/app';
import {
  createEmptyApiKeySlot,
  loadApiKeyManagerConfig,
  upsertApiKeySlot,
} from './apiKeyManager';

const SERVICE_KEYS_STORAGE_KEY = 'vl_service_api_keys_v1';

const DEFAULT_KEYS: ServiceApiKeys = {
  gemini: '',
  openWeather: '',
  youtube: '',
  googleMaps: '',
};

const listeners = new Set<(keys: ServiceApiKeys) => void>();
let hydrated = false;

function normalizeKeys(raw?: Partial<ServiceApiKeys> | null): ServiceApiKeys {
  return {
    gemini: String(raw?.gemini || '').trim(),
    openWeather: String(raw?.openWeather || '').trim(),
    youtube: String(raw?.youtube || '').trim(),
    googleMaps: String(raw?.googleMaps || '').trim(),
  };
}

export function loadServiceApiKeys(): ServiceApiKeys {
  try {
    const raw = localStorage.getItem(SERVICE_KEYS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYS };
    return normalizeKeys(JSON.parse(raw) as Partial<ServiceApiKeys>);
  } catch {
    return { ...DEFAULT_KEYS };
  }
}

export async function initServiceApiKeys(): Promise<ServiceApiKeys> {
  const local = loadServiceApiKeys();
  if (hydrated) return local;
  hydrated = true;

  try {
    const res = await Preferences.get({ key: SERVICE_KEYS_STORAGE_KEY });
    if (res?.value) {
      const merged = normalizeKeys({ ...JSON.parse(res.value), ...local });
      localStorage.setItem(SERVICE_KEYS_STORAGE_KEY, JSON.stringify(merged));
      if (merged.gemini.trim().length > 5) {
        const mgr = loadApiKeyManagerConfig();
        if (!mgr.slots.some((s) => s.provider === 'gemini' && s.apiKey.trim().length > 5)) {
          const slot = createEmptyApiKeySlot('gemini', mgr.slots);
          upsertApiKeySlot({ ...slot, apiKey: merged.gemini.trim(), priority: 1, enabled: true });
        }
      }
      listeners.forEach((cb) => cb(merged));
      return merged;
    }
    if (local.gemini.trim().length > 5) {
      const mgr = loadApiKeyManagerConfig();
      if (!mgr.slots.some((s) => s.provider === 'gemini' && s.apiKey.trim().length > 5)) {
        const slot = createEmptyApiKeySlot('gemini', mgr.slots);
        upsertApiKeySlot({ ...slot, apiKey: local.gemini.trim(), priority: 1, enabled: true });
      }
    }
    if (local.gemini || local.openWeather || local.youtube || local.googleMaps) {
      await Preferences.set({
        key: SERVICE_KEYS_STORAGE_KEY,
        value: JSON.stringify(local),
      });
    }
  } catch {
    // Ignore preference storage fallback errors
  }
  return local;
}

export async function saveServiceApiKeys(
  patch: Partial<ServiceApiKeys>
): Promise<ServiceApiKeys> {
  const current = loadServiceApiKeys();
  const next = normalizeKeys({ ...current, ...patch });
  const serialized = JSON.stringify(next);

  try {
    localStorage.setItem(SERVICE_KEYS_STORAGE_KEY, serialized);
  } catch {
    // Ignore localStorage quota error
  }

  try {
    await Preferences.set({
      key: SERVICE_KEYS_STORAGE_KEY,
      value: serialized,
    });
  } catch {
    // Ignore native preference error on web
  }

  // Keep Gemini primary key synced into 7-slot API Key Manager automatically
  if (typeof patch.gemini === 'string' && patch.gemini.trim().length > 5) {
    const mgr = loadApiKeyManagerConfig();
    const existingGemini = mgr.slots.find((s) => s.provider === 'gemini');
    if (existingGemini) {
      upsertApiKeySlot({
        ...existingGemini,
        apiKey: patch.gemini.trim(),
        enabled: true,
        status: 'active',
      });
    } else if (mgr.slots.length < 7) {
      const slot = createEmptyApiKeySlot('gemini', mgr.slots);
      upsertApiKeySlot({
        ...slot,
        apiKey: patch.gemini.trim(),
        priority: 1,
        enabled: true,
      });
    }
  }

  listeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // Ignore listener error
    }
  });
  return next;
}

export function subscribeServiceApiKeys(
  cb: (keys: ServiceApiKeys) => void
): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getEffectiveGeminiKey(): string {
  const keys = loadServiceApiKeys();
  if (keys.gemini) return keys.gemini;
  const mgr = loadApiKeyManagerConfig();
  const activeGemini = mgr.slots.find(
    (s) => s.enabled && s.provider === 'gemini' && s.apiKey.trim().length > 5
  );
  return activeGemini?.apiKey.trim() || '';
}
