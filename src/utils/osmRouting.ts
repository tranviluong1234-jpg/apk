import { isNativeAndroid } from './capacitorBridge';

export interface GeocodedPoint {
  lat: number;
  lon: number;
  label: string;
  approximate?: boolean;
}

export interface OsmRouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface OsmRouteResult {
  source: 'osrm' | 'fallback';
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>;
  steps: OsmRouteStep[];
}

const KNOWN_VN_HUBS: Array<{ keywords: string[]; lat: number; lon: number; label: string }> = [
  { keywords: ['binh tan', 'ten lua', 'huong lo 2', 'le van quoi', 'ma lo', 'tan tao', 'binh tri dong'], lat: 10.7652, lon: 106.6036, label: 'Quận Bình Tân, TP.HCM' },
  { keywords: ['tan phu', 'luy ban bich', 'au co', 'hoa binh', 'tan ky tan quy'], lat: 10.7905, lon: 106.628, label: 'Quận Tân Phú, TP.HCM' },
  { keywords: ['tan binh', 'cong hoa', 'truong chinh', 'hoang van thu'], lat: 10.8015, lon: 106.6528, label: 'Quận Tân Bình, TP.HCM' },
  { keywords: ['binh chanh', 'vinh loc', 'quoc lo 1a', 'nguyen van linh'], lat: 10.6874, lon: 106.5941, label: 'Huyện Bình Chánh, TP.HCM' },
  { keywords: ['go vap', 'quang trung', 'phan van tri', 'nguyen oanh'], lat: 10.8387, lon: 106.6653, label: 'Quận Gò Vấp, TP.HCM' },
  { keywords: ['thu duc', 'linh trung', 'pham van dong', 'vo van ngan'], lat: 10.8494, lon: 106.7537, label: 'TP. Thủ Đức, TP.HCM' },
  { keywords: ['quan 12', 'le van khuong', 'ha huy giap', 'to ky'], lat: 10.8672, lon: 106.6413, label: 'Quận 12, TP.HCM' },
  { keywords: ['quan 11', '3 thang 2', 'lac long quan', 'le dai hanh'], lat: 10.7639, lon: 106.6474, label: 'Quận 11, TP.HCM' },
  { keywords: ['quan 10', 'su van hanh', 'to hien thanh', 'ly thai to'], lat: 10.7746, lon: 106.6674, label: 'Quận 10, TP.HCM' },
  { keywords: ['quan 8', 'pham the hien', 'ta quang buu', 'duong ba trac'], lat: 10.7241, lon: 106.6286, label: 'Quận 8, TP.HCM' },
  { keywords: ['quan 7', 'nguyen thi thap', 'huynh tan phat', 'phu my hung'], lat: 10.734, lon: 106.7218, label: 'Quận 7, TP.HCM' },
  { keywords: ['quan 6', 'hau giang', 'kinh duong vuong', 'minh phung'], lat: 10.7481, lon: 106.6352, label: 'Quận 6, TP.HCM' },
  { keywords: ['quan 5', 'tran hung dao', 'an duong vuong', 'nguyen trai'], lat: 10.754, lon: 106.6634, label: 'Quận 5, TP.HCM' },
  { keywords: ['quan 3', 'cach mang thang 8', 'vo van tan', 'nam ky khoi nghia'], lat: 10.7844, lon: 106.6844, label: 'Quận 3, TP.HCM' },
  { keywords: ['quan 1', 'ben thanh', 'le loi', 'nguyen hue', 'dong khoi'], lat: 10.7757, lon: 106.7004, label: 'Quận 1, TP.HCM' },
  { keywords: ['binh thanh', 'xom chieu', 'dien bien phu', 'dinh bo linh', 'bach dang'], lat: 10.8106, lon: 106.7091, label: 'Quận Bình Thạnh, TP.HCM' },
  { keywords: ['hoc mon', 'phan van hon'], lat: 10.8863, lon: 106.5923, label: 'Huyện Hóc Môn, TP.HCM' },
  { keywords: ['cu chi'], lat: 10.9733, lon: 106.4932, label: 'Huyện Củ Chi, TP.HCM' },
  { keywords: ['bien hoa', 'dong nai'], lat: 10.9574, lon: 106.8427, label: 'TP. Biên Hòa, Đồng Nai' },
  { keywords: ['binh duong', 'thu dau mot', 'thuan an', 'di an'], lat: 10.9804, lon: 106.6519, label: 'Bình Dương' },
  { keywords: ['long an', 'tan an', 'ben luc', 'duc hoa'], lat: 10.6956, lon: 106.2431, label: 'Long An' },
  { keywords: ['ha noi', 'hoan kiem', 'cau giay', 'dong da'], lat: 21.0285, lon: 105.8542, label: 'Hà Nội' },
  { keywords: ['da nang', 'hai chau', 'son tra'], lat: 16.0544, lon: 108.2022, label: 'Đà Nẵng' },
  { keywords: ['can tho', 'ninh kieu'], lat: 10.0452, lon: 105.7469, label: 'Cần Thơ' },
];

function stripAccentsLower(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function buildCandidates(raw: string): string[] {
  const clean = raw.replace(/\s+/g, ' ').trim();
  const candidates: string[] = [];
  const pushUnique = (s: string) => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (t && !candidates.includes(t)) candidates.push(t);
  };

  pushUnique(clean);
  if (!/vi[eệ]t nam/i.test(clean)) {
    pushUnique(`${clean}, Việt Nam`);
  }

  // Strip house numbers like "128/4 Đường Tên Lửa, ..." -> "Đường Tên Lửa, ..."
  const noHouseNum = clean.replace(/^\d+[A-Za-z0-9/-]*\s+(?:đường|duong|hẻm|hem|ngõ|ngo)?\s*/i, '');
  if (noHouseNum && noHouseNum !== clean) {
    pushUnique(noHouseNum);
    if (!/vi[eệ]t nam/i.test(noHouseNum)) pushUnique(`${noHouseNum}, Việt Nam`);
  }

  const parts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    pushUnique(parts.slice(1).join(', '));
    pushUnique(parts.slice(-2).join(', '));
    pushUnique(`${parts.slice(-2).join(', ')}, Việt Nam`);
  }

  return candidates.slice(0, 6);
}

function matchLocalVnHub(query: string): GeocodedPoint | null {
  const norm = stripAccentsLower(query);
  for (const hub of KNOWN_VN_HUBS) {
    if (hub.keywords.some((kw) => norm.includes(kw))) {
      return {
        lat: hub.lat,
        lon: hub.lon,
        label: query.trim() || hub.label,
        approximate: true,
      };
    }
  }
  return null;
}

function formatOsrmStepVietnamese(step: {
  name?: string;
  maneuver?: { type?: string; modifier?: string };
}): string {
  const road = step.name?.trim() ? ` vào ${step.name.trim()}` : '';
  const type = step.maneuver?.type || '';
  const mod = step.maneuver?.modifier || '';

  if (type === 'depart') {
    return step.name?.trim() ? `Xuất phát theo ${step.name.trim()}` : 'Xuất phát từ điểm đi';
  }
  if (type === 'arrive') {
    return 'Đến nơi giao máy';
  }
  if (type === 'roundabout' || type === 'rotary') {
    return `Đi vào vòng xuyến${road}`;
  }

  const dirMap: Record<string, string> = {
    left: 'Rẽ trái',
    'sharp left': 'Quẹo gắt trái',
    'slight left': 'Chếch sang trái',
    right: 'Rẽ phải',
    'sharp right': 'Quẹo gắt phải',
    'slight right': 'Chếch sang phải',
    straight: 'Đi thẳng',
    uturn: 'Quay đầu',
  };

  return `${dirMap[mod] || 'Tiếp tục đi'}${road}`;
}

export async function osmReverseGeocode(lat: number, lon: number): Promise<string> {
  const coordFallback = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  if (!isNativeAndroid() && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch(`/api/osm/geocode?lat=${lat}&lon=${lon}`, {
        signal: AbortSignal.timeout(3500),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { displayName?: string };
        if (data.displayName && !/^\d+\.\d+,\s*\d+\.\d+$/.test(data.displayName.trim())) {
          return data.displayName.trim();
        }
      }
    } catch {
      // Fall through to direct Nominatim
    }
  }

  try {
    const revUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=vi`;
    const resp = await fetch(revUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(7500),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { display_name?: string };
      if (data.display_name?.trim()) {
        return data.display_name.trim();
      }
    }
  } catch {
    // Fallback below
  }

  return coordFallback;
}

export async function osmGeocodeAddress(address: string): Promise<GeocodedPoint | null> {
  const clean = (address || '').trim();
  if (!clean) return null;

  // Check if input is already raw "lat, lon"
  const coordMatch = clean.match(/^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lon = Number(coordMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon, label: clean, approximate: false };
    }
  }

  // On web server, try /api/osm/geocode first if not native Capacitor APK
  if (!isNativeAndroid() && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch(`/api/osm/geocode?q=${encodeURIComponent(clean)}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          ok?: boolean;
          lat?: number;
          lon?: number;
          displayName?: string;
          approximate?: boolean;
          fallback?: boolean;
        };
        if (data.ok && typeof data.lat === 'number' && typeof data.lon === 'number' && !data.fallback) {
          return {
            lat: data.lat,
            lon: data.lon,
            label: data.displayName || clean,
            approximate: Boolean(data.approximate),
          };
        }
      }
    } catch {
      // Continue directly to Nominatim
    }
  }

  // Direct Nominatim search (works in Capacitor Android APK WebView & Web)
  const candidates = buildCandidates(clean);
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=3&countrycodes=vn&accept-language=vi&q=${encodeURIComponent(
        candidate
      )}`;
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) continue;
      const rows = (await resp.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const hit = rows?.[0];
      if (hit?.lat && hit?.lon) {
        const lat = Number(hit.lat);
        const lon = Number(hit.lon);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          return {
            lat,
            lon,
            label: i === 0 ? clean : hit.display_name || clean,
            approximate: i > 0,
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }

  // Known Vietnamese district / city hub fallback so destination pin STILL anchors on map
  const localHub = matchLocalVnHub(clean);
  if (localHub) return localHub;

  return {
    lat: 10.7652,
    lon: 106.6036,
    label: `${clean} (Khu vực TP.HCM)`,
    approximate: true,
  };
}

export async function osmCalculateRoute(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  profile: 'driving' | 'bike' | 'foot' = 'driving'
): Promise<OsmRouteResult> {
  const osrmProfile =
    profile === 'bike' ? 'cycling' : profile === 'foot' ? 'walking' : 'driving';

  if (!isNativeAndroid() && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    try {
      const url = `/api/osm/route?fromLat=${fromLat}&fromLon=${fromLon}&toLat=${toLat}&toLon=${toLon}&profile=${profile}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          ok?: boolean;
          source?: 'osrm' | 'fallback';
          distanceMeters?: number;
          durationSeconds?: number;
          coordinates?: Array<[number, number]>;
          steps?: OsmRouteStep[];
        };
        if (data.ok && Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
          return {
            source: data.source || 'osrm',
            distanceMeters: data.distanceMeters || 0,
            durationSeconds: data.durationSeconds || 0,
            coordinates: data.coordinates,
            steps: data.steps || [],
          };
        }
      }
    } catch {
      // Continue directly to OSRM
    }
  }

  // Direct public OSRM API call (works inside Capacitor Android APK without local Node server)
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson&steps=true`;
    const resp = await fetch(osrmUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: Array<[number, number]> };
          legs?: Array<{
            steps?: Array<{
              name?: string;
              distance?: number;
              duration?: number;
              maneuver?: { type?: string; modifier?: string };
            }>;
          }>;
        }>;
      };
      const route = data.routes?.[0];
      if (route?.geometry?.coordinates?.length) {
        return {
          source: 'osrm',
          distanceMeters: Math.round(route.distance || 0),
          durationSeconds: Math.round(route.duration || 0),
          coordinates: route.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
          steps: (route.legs?.[0]?.steps || []).map((s) => ({
            instruction: formatOsrmStepVietnamese(s),
            distanceMeters: Math.round(s.distance || 0),
            durationSeconds: Math.round(s.duration || 0),
          })),
        };
      }
    }
  } catch {
    // Fallback to Haversine direct line
  }

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(toLat - fromLat);
  const dLon = toRad(toLon - fromLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.sin(dLon / 2) ** 2;
  const dist = Math.max(10, Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))));
  const speedMps = osrmProfile === 'walking' ? 1.3 : osrmProfile === 'cycling' ? 4.2 : 8.5;
  const dur = Math.max(60, Math.round(dist / speedMps));

  return {
    source: 'fallback',
    distanceMeters: dist,
    durationSeconds: dur,
    coordinates: [
      [fromLat, fromLon],
      [toLat, toLon],
    ],
    steps: [
      {
        instruction: 'Đi theo hướng tuyến đường ước tính tới điểm giao máy',
        distanceMeters: dist,
        durationSeconds: dur,
      },
    ],
  };
}
