import { Preferences } from '@capacitor/preferences';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { getFirestoreSafe } from './firebaseConfig';
import { getCurrentGoogleUser, getSavedGoogleProfile } from './googleAuth';
import { AppSettings } from '../types/app';

export interface ShopLocationProfile {
  businessName: string;
  shopAddress: string;
  ownerPhone: string;
  shopLat?: number;
  shopLon?: number;
  configured: boolean;
  updatedAt: string;
}

const SHOP_PREF_KEY = 'vl_shop_location_v1';
const GPS_PERM_PREF_KEY = 'vl_gps_permission_granted_v1';

export function isShopAddressConfigured(settings: Pick<AppSettings, 'shopAddress' | 'shopAddressConfigured' | 'shopLat' | 'shopLon'>): boolean {
  if (settings.shopAddressConfigured) {
    return Boolean(settings.shopAddress && settings.shopAddress.trim());
  }
  if (typeof settings.shopLat === 'number' && typeof settings.shopLon === 'number') {
    return Boolean(settings.shopAddress && settings.shopAddress.trim());
  }
  return false;
}

export async function saveShopLocationProfile(profile: ShopLocationProfile): Promise<{
  savedLocal: boolean;
  savedFirebase: boolean;
}> {
  const normalized: ShopLocationProfile = {
    businessName: profile.businessName.trim(),
    shopAddress: profile.shopAddress.trim(),
    ownerPhone: profile.ownerPhone.trim(),
    shopLat: typeof profile.shopLat === 'number' && Number.isFinite(profile.shopLat) ? profile.shopLat : undefined,
    shopLon: typeof profile.shopLon === 'number' && Number.isFinite(profile.shopLon) ? profile.shopLon : undefined,
    configured: Boolean(profile.shopAddress.trim()),
    updatedAt: profile.updatedAt || new Date().toISOString(),
  };

  let savedLocal = false;
  const serialized = JSON.stringify(normalized);
  try {
    localStorage.setItem(SHOP_PREF_KEY, serialized);
    savedLocal = true;
  } catch {
    // Ignore WebView localStorage failure
  }
  try {
    await Preferences.set({ key: SHOP_PREF_KEY, value: serialized });
    savedLocal = true;
  } catch {
    // Ignore Preferences error
  }

  let savedFirebase = false;
  try {
    const db = getFirestoreSafe();
    const user = getCurrentGoogleUser();
    const savedProfile = getSavedGoogleProfile();
    const docId = user?.uid || savedProfile?.uid;
    if (db && docId) {
      await setDoc(
        doc(db, 'user_settings', docId),
        {
          shopLocation: normalized,
          updatedAt: normalized.updatedAt,
        },
        { merge: true }
      );
      savedFirebase = true;
    }
  } catch {
    // Gracefully skip if offline, unauthenticated, or Firestore rules reject
    savedFirebase = false;
  }

  return { savedLocal, savedFirebase };
}

export async function loadShopLocationProfile(): Promise<ShopLocationProfile | null> {
  let localProfile: ShopLocationProfile | null = null;
  try {
    const pref = await Preferences.get({ key: SHOP_PREF_KEY });
    if (pref?.value) {
      localProfile = JSON.parse(pref.value) as ShopLocationProfile;
    }
  } catch {
    // Fallback to localStorage
  }

  if (!localProfile) {
    try {
      const raw = localStorage.getItem(SHOP_PREF_KEY);
      if (raw) localProfile = JSON.parse(raw) as ShopLocationProfile;
    } catch {
      // Ignore parse error
    }
  }

  try {
    const db = getFirestoreSafe();
    const user = getCurrentGoogleUser();
    const savedProfile = getSavedGoogleProfile();
    const docId = user?.uid || savedProfile?.uid;
    if (db && docId) {
      const snap = await getDoc(doc(db, 'user_settings', docId));
      const cloudShop = snap.exists()
        ? (snap.data()?.shopLocation as ShopLocationProfile | undefined)
        : undefined;
      if (cloudShop?.shopAddress) {
        const localTs = localProfile?.updatedAt ? Date.parse(localProfile.updatedAt) : 0;
        const cloudTs = cloudShop.updatedAt ? Date.parse(cloudShop.updatedAt) : 0;
        if (!localProfile || cloudTs > localTs) {
          const serialized = JSON.stringify(cloudShop);
          try {
            localStorage.setItem(SHOP_PREF_KEY, serialized);
          } catch {
            // Ignore
          }
          void Preferences.set({ key: SHOP_PREF_KEY, value: serialized }).catch(() => {});
          return cloudShop;
        }
      }
    }
  } catch {
    // Ignore Firestore offline/permission error
  }

  return localProfile;
}

export async function saveGpsPermissionPreference(granted: boolean): Promise<void> {
  const val = granted ? '1' : '0';
  try {
    localStorage.setItem(GPS_PERM_PREF_KEY, val);
  } catch {
    // Ignore
  }
  try {
    await Preferences.set({ key: GPS_PERM_PREF_KEY, value: val });
  } catch {
    // Ignore
  }
}

export async function loadGpsPermissionPreference(): Promise<boolean | null> {
  try {
    const res = await Preferences.get({ key: GPS_PERM_PREF_KEY });
    if (res?.value === '1') return true;
    if (res?.value === '0') return false;
  } catch {
    // Ignore
  }
  try {
    const raw = localStorage.getItem(GPS_PERM_PREF_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // Ignore
  }
  return null;
}
