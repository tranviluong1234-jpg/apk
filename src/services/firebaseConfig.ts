import { Preferences } from '@capacitor/preferences';
import { deleteApp, FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Firestore, getFirestore } from 'firebase/firestore';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export type FirebaseConfigSource =
  | 'build_env'
  | 'settings_storage'
  | 'mixed'
  | 'project_default'
  | 'none';

export interface FirebaseConfigDiagnostics {
  config: FirebaseWebConfig;
  source: FirebaseConfigSource;
  hasBuildEnv: boolean;
  hasSavedRuntimeConfig: boolean;
  isCompleteForWebAuth: boolean;
  isCompleteAllSix: boolean;
  missingRequiredKeys: string[];
  missingOptionalKeys: string[];
}

const RUNTIME_CONFIG_STORAGE_KEY = 'vl_firebase_web_config_v1';

export const DEFAULT_PROJECT_FIREBASE_CONFIG: FirebaseWebConfig = {
  apiKey: 'AIzaSyAM7B07_Rvbl6Zu-r7P99T5um7_eM9JaRI',
  authDomain: 'viluongbusiness-40c7f.firebaseapp.com',
  projectId: 'viluongbusiness-40c7f',
  storageBucket: 'viluongbusiness-40c7f.firebasestorage.app',
  messagingSenderId: '540206566071',
  appId: '1:540206566071:web:b9b261373f8b358f0bdb32',
};

const EMPTY_CONFIG: FirebaseWebConfig = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

let cachedRuntimeConfig: Partial<FirebaseWebConfig> | null = null;
const listeners = new Set<(diag: FirebaseConfigDiagnostics) => void>();

function cleanValue(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim().replace(/^["']|["']$/g, '');
  if (
    !trimmed ||
    trimmed.startsWith('MY_FIREBASE') ||
    trimmed.startsWith('YOUR_FIREBASE') ||
    trimmed === 'undefined' ||
    trimmed === 'null'
  ) {
    return '';
  }
  return trimmed;
}

/**
 * Vite replaces `import.meta.env.VITE_FIREBASE_*` statically at build time.
 * Always reference each literal property directly so Vite bundles them into dist/ and Android APK assets.
 */
export function getBuildTimeFirebaseConfig(): FirebaseWebConfig {
  return {
    apiKey: cleanValue(import.meta.env.VITE_FIREBASE_API_KEY),
    authDomain: cleanValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
    projectId: cleanValue(import.meta.env.VITE_FIREBASE_PROJECT_ID),
    storageBucket: cleanValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
    messagingSenderId: cleanValue(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
    appId: cleanValue(import.meta.env.VITE_FIREBASE_APP_ID),
  };
}

function readLocalRuntimeConfigSync(): Partial<FirebaseWebConfig> {
  if (cachedRuntimeConfig) return cachedRuntimeConfig;
  try {
    const raw = localStorage.getItem(RUNTIME_CONFIG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    cachedRuntimeConfig = {
      apiKey: cleanValue(parsed.apiKey),
      authDomain: cleanValue(parsed.authDomain),
      projectId: cleanValue(parsed.projectId),
      storageBucket: cleanValue(parsed.storageBucket),
      messagingSenderId: cleanValue(parsed.messagingSenderId),
      appId: cleanValue(parsed.appId),
    };
    return cachedRuntimeConfig;
  } catch {
    return {};
  }
}

function notifyListeners() {
  const diag = getFirebaseConfigDiagnostics();
  listeners.forEach((cb) => {
    try {
      cb(diag);
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeFirebaseConfig(
  cb: (diag: FirebaseConfigDiagnostics) => void
): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export async function initFirebaseConfig(): Promise<FirebaseConfigDiagnostics> {
  try {
    const pref = await Preferences.get({ key: RUNTIME_CONFIG_STORAGE_KEY });
    if (pref?.value) {
      const parsed = JSON.parse(pref.value) as Partial<FirebaseWebConfig>;
      const normalized: Partial<FirebaseWebConfig> = {
        apiKey: cleanValue(parsed.apiKey),
        authDomain: cleanValue(parsed.authDomain),
        projectId: cleanValue(parsed.projectId),
        storageBucket: cleanValue(parsed.storageBucket),
        messagingSenderId: cleanValue(parsed.messagingSenderId),
        appId: cleanValue(parsed.appId),
      };
      cachedRuntimeConfig = normalized;
      try {
        localStorage.setItem(RUNTIME_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // Ignore storage error
      }
    }
  } catch {
    // Ignore Preferences unavailability
  }
  const diag = getFirebaseConfigDiagnostics();
  notifyListeners();
  return diag;
}

export function getFirebaseWebConfig(): FirebaseWebConfig {
  const envCfg = getBuildTimeFirebaseConfig();
  const runtimeCfg = readLocalRuntimeConfigSync();
  return {
    apiKey: envCfg.apiKey || cleanValue(runtimeCfg.apiKey) || DEFAULT_PROJECT_FIREBASE_CONFIG.apiKey,
    authDomain:
      envCfg.authDomain ||
      cleanValue(runtimeCfg.authDomain) ||
      DEFAULT_PROJECT_FIREBASE_CONFIG.authDomain,
    projectId:
      envCfg.projectId ||
      cleanValue(runtimeCfg.projectId) ||
      DEFAULT_PROJECT_FIREBASE_CONFIG.projectId,
    storageBucket:
      envCfg.storageBucket ||
      cleanValue(runtimeCfg.storageBucket) ||
      DEFAULT_PROJECT_FIREBASE_CONFIG.storageBucket,
    messagingSenderId:
      envCfg.messagingSenderId ||
      cleanValue(runtimeCfg.messagingSenderId) ||
      DEFAULT_PROJECT_FIREBASE_CONFIG.messagingSenderId,
    appId: envCfg.appId || cleanValue(runtimeCfg.appId) || DEFAULT_PROJECT_FIREBASE_CONFIG.appId,
  };
}

export function getFirebaseConfigDiagnostics(): FirebaseConfigDiagnostics {
  const envCfg = getBuildTimeFirebaseConfig();
  const runtimeCfg = readLocalRuntimeConfigSync();
  const merged = getFirebaseWebConfig();

  const hasBuildEnv = Boolean(
    envCfg.apiKey ||
      envCfg.authDomain ||
      envCfg.projectId ||
      envCfg.storageBucket ||
      envCfg.messagingSenderId ||
      envCfg.appId
  );
  const hasSavedRuntimeConfig = Boolean(
    runtimeCfg.apiKey ||
      runtimeCfg.authDomain ||
      runtimeCfg.projectId ||
      runtimeCfg.storageBucket ||
      runtimeCfg.messagingSenderId ||
      runtimeCfg.appId
  );

  let source: FirebaseConfigSource = 'none';
  if (hasBuildEnv && hasSavedRuntimeConfig) {
    source = 'mixed';
  } else if (hasBuildEnv) {
    source = 'build_env';
  } else if (hasSavedRuntimeConfig) {
    source = 'settings_storage';
  } else if (merged.apiKey && merged.projectId && merged.appId) {
    source = 'project_default';
  }

  const missingRequiredKeys: string[] = [];
  if (!merged.apiKey) missingRequiredKeys.push('VITE_FIREBASE_API_KEY');
  if (!merged.authDomain) missingRequiredKeys.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!merged.projectId) missingRequiredKeys.push('VITE_FIREBASE_PROJECT_ID');
  if (!merged.appId) missingRequiredKeys.push('VITE_FIREBASE_APP_ID');

  const missingOptionalKeys: string[] = [];
  if (!merged.storageBucket) missingOptionalKeys.push('VITE_FIREBASE_STORAGE_BUCKET');
  if (!merged.messagingSenderId) missingOptionalKeys.push('VITE_FIREBASE_MESSAGING_SENDER_ID');

  return {
    config: merged,
    source,
    hasBuildEnv,
    hasSavedRuntimeConfig,
    isCompleteForWebAuth: missingRequiredKeys.length === 0,
    isCompleteAllSix: missingRequiredKeys.length === 0 && missingOptionalKeys.length === 0,
    missingRequiredKeys,
    missingOptionalKeys,
  };
}

export function isFirebaseWebConfigured(): boolean {
  return getFirebaseConfigDiagnostics().isCompleteForWebAuth;
}

export async function saveRuntimeFirebaseConfig(
  input: Partial<FirebaseWebConfig>
): Promise<FirebaseConfigDiagnostics> {
  const normalized: FirebaseWebConfig = {
    apiKey: cleanValue(input.apiKey),
    authDomain: cleanValue(input.authDomain),
    projectId: cleanValue(input.projectId),
    storageBucket: cleanValue(input.storageBucket),
    messagingSenderId: cleanValue(input.messagingSenderId),
    appId: cleanValue(input.appId),
  };

  cachedRuntimeConfig = normalized;
  const serialized = JSON.stringify(normalized);
  try {
    localStorage.setItem(RUNTIME_CONFIG_STORAGE_KEY, serialized);
  } catch {
    // Ignore storage error
  }
  try {
    await Preferences.set({ key: RUNTIME_CONFIG_STORAGE_KEY, value: serialized });
  } catch {
    // Ignore Preferences error
  }

  // Re-initialize default Firebase App cleanly if config changed
  try {
    const existing = getApps();
    if (existing.length > 0) {
      await Promise.all(existing.map((app) => deleteApp(app).catch(() => {})));
    }
  } catch {
    // Ignore cleanup errors
  }

  getFirebaseAppSafe();
  const diag = getFirebaseConfigDiagnostics();
  notifyListeners();
  return diag;
}

export async function clearRuntimeFirebaseConfig(): Promise<FirebaseConfigDiagnostics> {
  cachedRuntimeConfig = { ...EMPTY_CONFIG };
  try {
    localStorage.removeItem(RUNTIME_CONFIG_STORAGE_KEY);
  } catch {
    // Ignore
  }
  try {
    await Preferences.remove({ key: RUNTIME_CONFIG_STORAGE_KEY });
  } catch {
    // Ignore
  }
  try {
    const existing = getApps();
    if (existing.length > 0) {
      await Promise.all(existing.map((app) => deleteApp(app).catch(() => {})));
    }
  } catch {
    // Ignore
  }
  const diag = getFirebaseConfigDiagnostics();
  notifyListeners();
  return diag;
}

/**
 * Parses a pasted Firebase Console snippet, JSON object, or .env lines into FirebaseWebConfig fields.
 */
export function parseFirebaseConfigSnippet(rawText: string): Partial<FirebaseWebConfig> | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  // 1. Try JSON parse directly
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const candidate: Partial<FirebaseWebConfig> = {
        apiKey: cleanValue(parsed.apiKey ?? parsed.VITE_FIREBASE_API_KEY),
        authDomain: cleanValue(parsed.authDomain ?? parsed.VITE_FIREBASE_AUTH_DOMAIN),
        projectId: cleanValue(parsed.projectId ?? parsed.VITE_FIREBASE_PROJECT_ID),
        storageBucket: cleanValue(parsed.storageBucket ?? parsed.VITE_FIREBASE_STORAGE_BUCKET),
        messagingSenderId: cleanValue(
          parsed.messagingSenderId ?? parsed.VITE_FIREBASE_MESSAGING_SENDER_ID
        ),
        appId: cleanValue(parsed.appId ?? parsed.VITE_FIREBASE_APP_ID),
      };
      if (candidate.apiKey || candidate.projectId || candidate.appId) {
        return candidate;
      }
    }
  } catch {
    // Continue with regex extraction for JS object / .env format
  }

  const pickKey = (patterns: RegExp[]): string => {
    for (const re of patterns) {
      const m = text.match(re);
      if (m && m[1]) {
        const cleaned = cleanValue(m[1]);
        if (cleaned) return cleaned;
      }
    }
    return '';
  };

  const extracted: Partial<FirebaseWebConfig> = {
    apiKey: pickKey([
      /apiKey\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_API_KEY\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
    authDomain: pickKey([
      /authDomain\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_AUTH_DOMAIN\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
    projectId: pickKey([
      /projectId\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_PROJECT_ID\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
    storageBucket: pickKey([
      /storageBucket\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_STORAGE_BUCKET\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
    messagingSenderId: pickKey([
      /messagingSenderId\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_MESSAGING_SENDER_ID\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
    appId: pickKey([
      /appId\s*:\s*["'`]([^"'`\n]+)["'`]/,
      /VITE_FIREBASE_APP_ID\s*=\s*["']?([^"'\s\n]+)["']?/,
    ]),
  };

  const hasAny = Object.values(extracted).some((v) => Boolean(v));
  return hasAny ? extracted : null;
}

export function getFirebaseAppSafe(): FirebaseApp | null {
  try {
    const existing = getApps();
    if (existing.length > 0) {
      return existing[0];
    }
    const diag = getFirebaseConfigDiagnostics();
    if (!diag.isCompleteForWebAuth) {
      return null;
    }
    const cfg = diag.config;
    return initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      ...(cfg.storageBucket ? { storageBucket: cfg.storageBucket } : {}),
      ...(cfg.messagingSenderId ? { messagingSenderId: cfg.messagingSenderId } : {}),
      appId: cfg.appId,
    });
  } catch {
    return null;
  }
}

export function getFirestoreSafe(): Firestore | null {
  try {
    const app = getFirebaseAppSafe();
    if (!app) return null;
    return getFirestore(app);
  } catch {
    return null;
  }
}
