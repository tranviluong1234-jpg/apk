import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  FirebaseAuthentication,
  type SignInWithGoogleOptions,
  type User as NativeFirebaseUser,
} from '@capacitor-firebase/authentication';
import { GoogleUserProfile } from '../types/app';
import { nativeGetFirebaseAuthDiagnostics } from '../utils/capacitorBridge';
import {
  getFirebaseAppSafe,
  getFirebaseConfigDiagnostics,
  initFirebaseConfig,
  isFirebaseWebConfigured,
} from './firebaseConfig';

const PROFILE_STORAGE_KEY = 'vl_google_profile_v1';
const TOKEN_STORAGE_KEY = 'vl_google_access_token_v1';
const TOKEN_EXPIRY_KEY = 'vl_google_token_expiry_v1';

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
];

let cachedCurrentProfile: GoogleUserProfile | null = null;

export function isFirebaseAuthConfigured(): boolean {
  return isFirebaseWebConfigured();
}

export function saveGoogleProfile(profile: GoogleUserProfile | null) {
  cachedCurrentProfile = profile;
  try {
    if (!profile) {
      localStorage.removeItem(PROFILE_STORAGE_KEY);
      return;
    }
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage restriction on fresh WebView
  }
}

export function getStoredGoogleProfile(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as GoogleUserProfile) : null;
  } catch {
    return null;
  }
}

export function getSavedGoogleProfile(): GoogleUserProfile | null {
  return cachedCurrentProfile || getStoredGoogleProfile();
}

export function getCurrentGoogleUser(): GoogleUserProfile | null {
  return cachedCurrentProfile || getStoredGoogleProfile();
}

function toProfile(user: NativeFirebaseUser): GoogleUserProfile {
  return {
    uid: user.uid || user.email || `google-${Date.now()}`,
    displayName: user.displayName || 'Trần Vĩ Lương',
    email: user.email || '',
    photoURL: user.photoUrl || undefined,
    signedInAt: new Date().toISOString(),
  };
}

export function profileFromFirebaseUser(user: NativeFirebaseUser | GoogleUserProfile): GoogleUserProfile {
  if ('signedInAt' in user && typeof user.signedInAt === 'string') {
    return user;
  }
  return toProfile(user as NativeFirebaseUser);
}

/**
 * Single unified Google Auth state initializer using @capacitor-firebase/authentication:
 * - On Android APK: uses native Android FirebaseAuth via Capacitor plugin ONLY (never runs a competing Web SDK auth instance).
 * - On Web: initializes Firebase Web App from build-time VITE_FIREBASE_* or saved Settings config first, then delegates to Capacitor's FirebaseAuthentication web bridge.
 */
export function initGoogleAuth(
  onUser: (profile: GoogleUserProfile, token: string | null) => void,
  onTokenCheck?: () => void
): () => void {
  let cancelled = false;
  let listenerHandle: PluginListenerHandle | null = null;

  const bootstrap = async () => {
    try {
      if (!Capacitor.isNativePlatform()) {
        await initFirebaseConfig();
        const app = getFirebaseAppSafe();
        if (!app) {
          onTokenCheck?.();
          return;
        }
      } else if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
        onTokenCheck?.();
        return;
      }

      const current = await FirebaseAuthentication.getCurrentUser().catch(() => null);
      if (cancelled) return;
      if (current?.user) {
        const profile = toProfile(current.user);
        saveGoogleProfile(profile);
        onUser(profile, getGoogleAccessToken());
      }
      onTokenCheck?.();

      listenerHandle = await FirebaseAuthentication.addListener('authStateChange', (change) => {
        if (cancelled) return;
        if (change?.user) {
          const profile = toProfile(change.user);
          saveGoogleProfile(profile);
          onUser(profile, getGoogleAccessToken());
        } else {
          cachedCurrentProfile = null;
        }
        onTokenCheck?.();
      });
    } catch {
      if (!cancelled) {
        onTokenCheck?.();
      }
    }
  };

  void bootstrap();

  return () => {
    cancelled = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
      listenerHandle = null;
    }
  };
}

export function getGoogleAccessToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    const expiry = Number(localStorage.getItem(TOKEN_EXPIRY_KEY) || '0');
    if (!token) return null;
    if (expiry && Date.now() > expiry) {
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function saveGoogleAccessToken(token: string | null, expiresInSeconds = 3500) {
  try {
    if (!token) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(TOKEN_EXPIRY_KEY);
      return;
    }
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(TOKEN_EXPIRY_KEY, String(Date.now() + expiresInSeconds * 1000));
  } catch {
    // Ignore storage failure
  }
}

function formatGoogleSignInError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string })?.code || '';
  const lower = `${code} ${raw}`.toLowerCase();

  if (lower.includes('not implemented')) {
    return new Error(
      'Plugin FirebaseAuthentication chưa được nạp trong bản APK Android này. Anh cần đặt google-services.json vào android/app/ và chạy npx cap sync android trước khi build APK.'
    );
  }
  if (
    lower.includes('default firebaseapp is not initialized') ||
    lower.includes('default_web_client_id') ||
    lower.includes('resources$notfoundexception')
  ) {
    return new Error(
      'Thiếu tệp android/app/google-services.json hoặc thiếu Web Client ID (default_web_client_id) cho package com.viluong.ai.business.'
    );
  }
  if (lower.includes('cancel') || lower.includes('12501') || lower.includes('16:') || lower.includes('popup-closed-by-user')) {
    return new Error('Anh đã hủy chọn tài khoản Google. Bấm lại nút Google để đăng nhập.');
  }
  if (lower.includes('10:') || lower.includes('code: 10') || lower.includes('developer_error')) {
    return new Error(
      'Lỗi cấu hình SHA-1 / SHA-256 trên Firebase Console (Mã 10). Anh vui lòng kiểm tra lại SHA-1, SHA-256, package com.viluong.ai.business và file google-services.json.'
    );
  }
  if (lower.includes('access_denied') || lower.includes('403') || lower.includes('test user')) {
    return new Error(
      'Tài khoản Google này chưa được cấp quyền trên OAuth Consent Screen (403 access_denied). Nếu OAuth Consent Screen đang ở chế độ Testing, hãy thêm email này vào danh sách Test Users hoặc Publish Consent Screen.'
    );
  }
  if (lower.includes('12500')) {
    return new Error(
      'Lỗi cấu hình Google Sign-In (Mã 12500). Hãy kiểm tra Support email, OAuth consent screen (thêm Test Users nếu đang ở chế độ Testing) và SHA-1/SHA-256 trên Firebase Console.'
    );
  }
  if (lower.includes('network')) {
    return new Error('Không có kết nối mạng khi đăng nhập Google. Vui lòng kiểm tra Wi-Fi / 4G.');
  }
  if (lower.includes('requested action is invalid') || lower.includes('unauthorized-domain') || lower.includes('operation-not-allowed')) {
    return new Error(
      'Domain chưa được cấp phép hoặc chưa bật Google Sign-In trong Firebase Console > Authentication > Sign-in method.'
    );
  }
  return new Error(raw || 'Đăng nhập Google chưa thành công. Anh vui lòng thử lại.');
}

async function buildNativeFirebaseDiagHint(): Promise<string> {
  try {
    const d = await nativeGetFirebaseAuthDiagnostics();
    if (!d) return '';
    const issues: string[] = [];
    if (!d.pluginClassPresent) issues.push('thiếu class FirebaseAuthenticationPlugin');
    if (d.pluginRegisteredInBridge === false) issues.push('plugin chưa nạp vào Capacitor Bridge');
    if (!d.googleServicesConfigured) issues.push('thiếu android/app/google-services.json (google_app_id)');
    if (!d.defaultWebClientIdPresent) issues.push('thiếu default_web_client_id trong google-services.json');
    if (!d.firebaseAppInitialized) issues.push('FirebaseApp chưa khởi tạo');
    const webDiag = getFirebaseConfigDiagnostics();
    if (d.androidProjectId && webDiag.config.projectId && d.androidProjectId !== webDiag.config.projectId) {
      issues.push(
        `lệch Project ID (Android=${d.androidProjectId}, Web=${webDiag.config.projectId})`
      );
    }
    if (issues.length === 0) {
      return d.androidProjectId
        ? ` (Gói ${d.applicationId} · Project ${d.androidProjectId})`
        : ` (Gói ${d.applicationId})`;
    }
    return ` [Chẩn đoán APK ${d.applicationId}: ${issues.join('; ')}]`;
  } catch {
    return '';
  }
}

async function signInNativeAndroid(): Promise<{
  user: GoogleUserProfile;
  profile: GoogleUserProfile;
  accessToken: string | null;
}> {
  if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
    const diagHint = await buildNativeFirebaseDiagHint();
    throw new Error(
      `FirebaseAuthentication plugin is not implemented on android.${diagHint}`
    );
  }

  const nativeDiag = await nativeGetFirebaseAuthDiagnostics().catch(() => null);
  if (nativeDiag && (!nativeDiag.googleServicesConfigured || !nativeDiag.defaultWebClientIdPresent)) {
    const diagHint = await buildNativeFirebaseDiagHint();
    throw new Error(
      `APK Android chưa có file google-services.json hợp lệ cho com.viluong.ai.business.${diagHint}`
    );
  }

  // Use classic GoogleSignInClient flow (useCredentialManager: false) so @capacitor-firebase/authentication
  // invokes GoogleAuthUtil.getToken() and returns a real OAuth accessToken for Google Drive & Calendar.
  const primaryOptions: SignInWithGoogleOptions = {
    scopes: SCOPES,
    useCredentialManager: false,
  };

  let nativeResult;
  try {
    nativeResult = await FirebaseAuthentication.signInWithGoogle(primaryOptions);
  } catch (primaryErr: unknown) {
    const rawMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr || '');
    const lower = rawMsg.toLowerCase();
    const isCancelOrConfig =
      lower.includes('cancel') ||
      lower.includes('12501') ||
      lower.includes('10:') ||
      lower.includes('code: 10') ||
      lower.includes('developer_error') ||
      lower.includes('not implemented') ||
      lower.includes('default_web_client_id');
    if (isCancelOrConfig) {
      if (!lower.includes('cancel') && !lower.includes('12501')) {
        const diagHint = await buildNativeFirebaseDiagHint();
        if (diagHint) {
          throw new Error(`${rawMsg}${diagHint}`);
        }
      }
      throw primaryErr;
    }

    // Fallback without Drive/Calendar scopes if OAuth consent screen restricts unverified scopes
    const fallbackOptions: SignInWithGoogleOptions = {
      useCredentialManager: false,
    };
    nativeResult = await FirebaseAuthentication.signInWithGoogle(fallbackOptions);
  }

  const accessToken = nativeResult.credential?.accessToken || null;
  if (accessToken) {
    saveGoogleAccessToken(accessToken, 3500);
  }

  const nativeUser = nativeResult.user;
  if (!nativeUser?.uid && !nativeUser?.email) {
    throw new Error(
      'Không nhận được thông tin tài khoản Google từ máy Android. Vui lòng kiểm tra Google Play Services và google-services.json.'
    );
  }

  const profile = toProfile(nativeUser);
  saveGoogleProfile(profile);
  return { user: profile, profile, accessToken };
}

export async function googleSignIn(): Promise<{
  user: GoogleUserProfile;
  profile: GoogleUserProfile;
  accessToken: string | null;
}> {
  // Unified auth layer:
  // 1) On Android APK -> native FirebaseAuthentication plugin ONLY (no Web SDK popup / no duplicate FirebaseAuth).
  if (Capacitor.isNativePlatform()) {
    try {
      return await signInNativeAndroid();
    } catch (err: unknown) {
      throw formatGoogleSignInError(err);
    }
  }

  // 2) On Web -> ensure Firebase Web App is initialized from VITE_FIREBASE_* or saved Settings config,
  //    then call the same unified FirebaseAuthentication plugin.
  await initFirebaseConfig();
  const app = getFirebaseAppSafe();
  if (!app) {
    const diag = getFirebaseConfigDiagnostics();
    const missing = diag.missingRequiredKeys.join(', ');
    throw new Error(
      `Chưa cấu hình khóa Firebase Web (${missing || 'VITE_FIREBASE_*'}). Anh vào Cài đặt -> Cấu hình Firebase Web để dán cấu hình thật hoặc thiết lập biến môi trường VITE_FIREBASE_* khi build.`
    );
  }

  try {
    const result = await FirebaseAuthentication.signInWithGoogle({
      scopes: SCOPES,
      customParameters: [{ key: 'prompt', value: 'select_account' }],
    });
    const accessToken = result.credential?.accessToken || null;
    if (accessToken) {
      saveGoogleAccessToken(accessToken, 3500);
    }
    if (!result.user) {
      throw new Error('Không nhận được thông tin người dùng sau khi đăng nhập Google.');
    }
    const profile = toProfile(result.user);
    saveGoogleProfile(profile);
    return { user: profile, profile, accessToken };
  } catch (err: unknown) {
    throw formatGoogleSignInError(err);
  }
}

export async function googleSignOut(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform() || getFirebaseAppSafe()) {
      await FirebaseAuthentication.signOut();
    }
  } catch {
    // Ignore FirebaseAuthentication sign out error
  }
  saveGoogleAccessToken(null);
  saveGoogleProfile(null);
}
