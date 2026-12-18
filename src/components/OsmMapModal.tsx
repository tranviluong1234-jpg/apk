import { Geolocation } from '@capacitor/geolocation';
import { GoogleMap, Polyline } from '@capacitor/google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Navigation,
  Plus,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { loadServiceApiKeys } from '../services/serviceKeys';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  isNativeAndroid,
  nativeGetCurrentGps,
  nativeOpenLocationSettings,
  openGoogleMaps,
} from '../utils/capacitorBridge';
import {
  osmCalculateRoute,
  osmGeocodeAddress,
  osmReverseGeocode,
} from '../utils/osmRouting';
import { speakVietnamese, stopAllSpeech } from '../utils/tts';

export interface OsmMapModalProps {
  isOpen: boolean;
  isActive?: boolean;
  destinationAddress: string;
  destinationLabel?: string;
  customerPhone?: string;
  shopAddress?: string;
  shopLat?: number;
  shopLon?: number;
  shopAddressConfigured?: boolean;
  onOpenShopSettings?: () => void;
  onClose: () => void;
  onSelectAddress?: (newAddress: string) => void;
  onSpeakAction?: (text: string) => void;
}

interface LatLngPoint {
  lat: number;
  lon: number;
  label: string;
  approximate?: boolean;
}

interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

interface RouteResult {
  source: 'osrm' | 'fallback';
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Array<[number, number]>;
  steps: RouteStep[];
}

type TravelProfile = 'driving' | 'bike' | 'foot';

const DEFAULT_SHOP_COORDS: LatLngPoint = {
  lat: 10.7445,
  lon: 106.6122,
  label: 'Cửa hàng VĨ LƯƠNG BUSINESS (Bình Tân, TP.HCM)',
};

const MAP_VOICE_STORAGE_KEY = 'vl_map_voice_enabled';

function loadMapVoiceEnabled(): boolean {
  try {
    const raw = localStorage.getItem(MAP_VOICE_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '1 phút';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} phút`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} giờ ${rem} phút` : `${hrs} giờ`;
}

function createPinIcon(variant: 'gps' | 'shop' | 'destination'): L.DivIcon {
  if (variant === 'gps') {
    return L.divIcon({
      className: 'vl-osm-marker',
      html: `<div style="width:24px;height:24px;border-radius:9999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(37,99,235,0.28),0 4px 12px rgba(15,23,42,0.35);"></div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      popupAnchor: [0, -14],
    });
  }

  const isOrigin = variant === 'shop';
  const gradient = isOrigin
    ? 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)'
    : 'linear-gradient(135deg, #9333ea 0%, #db2777 100%)';
  const text = isOrigin ? 'A' : 'B';

  return L.divIcon({
    className: 'vl-osm-marker',
    html: `<div style="width:34px;height:34px;border-radius:9999px;background:${gradient};color:#fff;font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center;border:3px solid #ffffff;box-shadow:0 6px 16px rgba(15,23,42,0.42);">${text}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 32],
    popupAnchor: [0, -30],
  });
}

function bindSafePopup(marker: L.Marker, title: string, subtitle?: string) {
  const box = document.createElement('div');
  box.style.fontFamily = 'system-ui, -apple-system, sans-serif';
  box.style.fontSize = '12px';
  box.style.lineHeight = '1.4';
  const strong = document.createElement('strong');
  strong.textContent = title;
  box.appendChild(strong);
  if (subtitle) {
    const p = document.createElement('div');
    p.style.marginTop = '2px';
    p.style.color = '#475569';
    p.textContent = subtitle;
    box.appendChild(p);
  }
  marker.bindPopup(box);
}

function getBrowserPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('NO_GEOLOCATION'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export const OsmMapModal: React.FC<OsmMapModalProps> = ({
  isOpen,
  isActive = true,
  destinationAddress,
  destinationLabel = 'Điểm giao máy',
  customerPhone,
  shopAddress = 'Quận Bình Tân, TP.HCM',
  shopLat,
  shopLon,
  shopAddressConfigured = false,
  onOpenShopSettings,
  onClose,
  onSelectAddress,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const googleMapHostRef = useRef<HTMLDivElement>(null);
  const googleMapInstanceRef = useRef<GoogleMap | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const lastSpokenRouteSigRef = useRef<string>('');
  const gpsWatchIdRef = useRef<string | number | null>(null);

  const [queryAddress, setQueryAddress] = useState(destinationAddress);
  const [originMode, setOriginMode] = useState<'shop' | 'gps'>('gps');
  const [profile, setProfile] = useState<TravelProfile>('driving');
  const [tileMode, setTileMode] = useState<'osm' | 'satellite' | 'google'>('osm');
  const [hasGoogleMapsKey, setHasGoogleMapsKey] = useState<boolean>(() =>
    Boolean(loadServiceApiKeys().googleMaps.trim())
  );

  const [originPoint, setOriginPoint] = useState<LatLngPoint>(DEFAULT_SHOP_COORDS);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [destPoint, setDestPoint] = useState<LatLngPoint | null>(null);
  const [route, setRoute] = useState<RouteResult | null>(null);

  const [loadingGeo, setLoadingGeo] = useState(false);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsDisabled, setGpsDisabled] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [showSteps, setShowSteps] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(loadMapVoiceEnabled);

  useEffect(() => {
    if (!isOpen) {
      setMapExpanded(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && !isActive) {
      stopAllSpeech();
      onClose();
    }
  }, [isOpen, isActive, onClose]);

  const speakMapPrompt = useCallback(
    (text: string, forceSpeak = false) => {
      if (!forceSpeak && !voiceEnabled) return;
      speakVietnamese(text, { enabled: true });
    },
    [voiceEnabled]
  );

  const toggleVoiceGuidance = () => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MAP_VOICE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage failure
      }
      if (!next) {
        stopAllSpeech();
      } else {
        const msg = route
          ? `Đã bật giọng đọc chỉ đường. Lộ trình tới ${destinationLabel} dài ${formatDistanceLabel(
              route.distanceMeters
            )}, khoảng ${formatDurationLabel(route.durationSeconds)}.`
          : 'Đã bật giọng đọc thông báo chỉ đường.';
        speakVietnamese(msg, { enabled: true });
      }
      return next;
    });
  };

  useEffect(() => {
    if (!isOpen) {
      lastSpokenRouteSigRef.current = '';
      if (gpsWatchIdRef.current !== null) {
        if (typeof gpsWatchIdRef.current === 'string') {
          void Geolocation.clearWatch({ id: gpsWatchIdRef.current }).catch(() => {});
        } else if (navigator.geolocation) {
          navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        }
        gpsWatchIdRef.current = null;
      }
      return;
    }

    setHasGoogleMapsKey(Boolean(loadServiceApiKeys().googleMaps.trim()));
    setGpsDisabled(false);

    // Dismiss soft keyboard / clear any adjustPan offset from prior form inputs
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && typeof activeEl.blur === 'function') {
      activeEl.blur();
    }

    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    setQueryAddress(destinationAddress || shopAddress || 'Quận Bình Tân, TP.HCM');
    setStatusNote('');
    setShowSteps(false);

    const handleViewportResize = () => {
      mapRef.current?.invalidateSize();
    };
    window.addEventListener('resize', handleViewportResize);
    window.visualViewport?.addEventListener('resize', handleViewportResize);

    return () => {
      window.removeEventListener('resize', handleViewportResize);
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [isOpen, destinationAddress, shopAddress]);

  useEffect(() => {
    if (!isOpen) return;
    return registerBackModalHandler('osm-map-modal', () => {
      stopAllSpeech();
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  const geocodeAddress = useCallback(async (addr: string): Promise<LatLngPoint | null> => {
    const clean = addr.trim();
    if (!clean) return null;
    try {
      const point = await osmGeocodeAddress(clean);
      if (point) {
        return {
          lat: point.lat,
          lon: point.lon,
          label: point.label || clean,
          approximate: Boolean(point.approximate),
        };
      }
    } catch {
      // Ignore network error
    }
    return null;
  }, []);

  const reverseLabelForCoords = async (lat: number, lon: number, fallbackLabel: string) => {
    try {
      const displayName = await osmReverseGeocode(lat, lon);
      if (displayName && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(displayName)) {
        return `Vị trí của anh (${displayName})`;
      }
      return fallbackLabel;
    } catch {
      return fallbackLabel;
    }
  };

  const detectCurrentGps = useCallback(
    async (opts?: { silentFallback?: boolean }) => {
      setGpsLoading(true);
      setStatusNote('Đang bắt tín hiệu GPS định vị của anh...');

      const applyGpsCoords = async (lat: number, lon: number, accuracy?: number) => {
        setGpsDisabled(false);
        setOriginMode('gps');
        if (typeof accuracy === 'number' && Number.isFinite(accuracy)) {
          setGpsAccuracy(Math.round(accuracy));
        }
        const quickLabel = `Vị trí GPS (${lat.toFixed(5)}, ${lon.toFixed(5)})`;
        setOriginPoint({ lat, lon, label: quickLabel });
        setGpsLoading(false);
        setStatusNote(
          accuracy
            ? `Đã bắt được vị trí của anh (độ chính xác ~${Math.round(accuracy)} m).`
            : 'Đã bắt được vị trí GPS hiện tại của anh.'
        );
        const fullLabel = await reverseLabelForCoords(lat, lon, quickLabel);
        setOriginPoint((prev) =>
          Math.abs(prev.lat - lat) < 0.0005 && Math.abs(prev.lon - lon) < 0.0005
            ? { ...prev, label: fullLabel }
            : prev
        );
      };

      // 1. Try native Android Capacitor GPS bridge first (checks GPS switch & bypasses WebView stalls)
      try {
        const nativeRes = await nativeGetCurrentGps();
        if (nativeRes?.ok && typeof nativeRes.lat === 'number' && typeof nativeRes.lon === 'number') {
          await applyGpsCoords(nativeRes.lat, nativeRes.lon, nativeRes.accuracy);
          return true;
        }
        if (nativeRes?.gpsDisabled) {
          setGpsLoading(false);
          setGpsDisabled(true);
          setOriginMode('shop');
          const pt = await geocodeAddress(shopAddress);
          setOriginPoint(pt ? { ...pt, label: `Cửa hàng (${shopAddress})` } : DEFAULT_SHOP_COORDS);
          setStatusNote(
            nativeRes.message ||
              'GPS / Vị trí trên điện thoại đang tắt. Bấm "Bật GPS / Vị trí" để mở ngay.'
          );
          return false;
        }
        if (nativeRes?.permissionDenied) {
          setGpsLoading(false);
          setOriginMode('shop');
          const pt = await geocodeAddress(shopAddress);
          setOriginPoint(pt ? { ...pt, label: `Cửa hàng (${shopAddress})` } : DEFAULT_SHOP_COORDS);
          setStatusNote(
            nativeRes.message ||
              'Chưa cấp quyền Vị trí (GPS). Đang tạm chỉ đường từ cửa hàng Bình Tân.'
          );
          return false;
        }
      } catch {
        // Continue to browser geolocation
      }

      // 2. Try Web Geolocation high accuracy -> automatic Wi-Fi/Cell low-accuracy fallback
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          const pos = await getBrowserPosition({
            enableHighAccuracy: true,
            timeout: 6500,
            maximumAge: 20000,
          });
          await applyGpsCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          return true;
        } catch (errHigh: unknown) {
          const code = (errHigh as GeolocationPositionError | undefined)?.code;
          if (code !== 1) {
            try {
              const posLow = await getBrowserPosition({
                enableHighAccuracy: false,
                timeout: 8000,
                maximumAge: 180000,
              });
              await applyGpsCoords(
                posLow.coords.latitude,
                posLow.coords.longitude,
                posLow.coords.accuracy
              );
              return true;
            } catch {
              // Fall through to shop fallback below
            }
          }

          setGpsLoading(false);
          setOriginMode('shop');
          const pt = await geocodeAddress(shopAddress);
          setOriginPoint(pt ? { ...pt, label: `Cửa hàng (${shopAddress})` } : DEFAULT_SHOP_COORDS);
          if (code === 1) {
            setStatusNote(
              'Trình duyệt / WebView đang chặn quyền Vị trí. Anh bật quyền Vị trí cho ứng dụng hoặc dùng tạm từ Cửa hàng.'
            );
          } else if (!opts?.silentFallback) {
            setStatusNote(
              'GPS ngoài trời chưa có tín hiệu trong nhà — tạm xuất phát từ Cửa hàng Bình Tân (bấm GPS để thử lại).'
            );
          } else {
            setStatusNote(
              'Chưa bắt được GPS trên thiết bị — đang chỉ đường từ Cửa hàng Bình Tân.'
            );
          }
          return false;
        }
      }

      setGpsLoading(false);
      setOriginMode('shop');
      const pt = await geocodeAddress(shopAddress);
      setOriginPoint(pt ? { ...pt, label: `Cửa hàng (${shopAddress})` } : DEFAULT_SHOP_COORDS);
      setStatusNote('Thiết bị chưa hỗ trợ GPS trình duyệt — đang chỉ đường từ Cửa hàng Bình Tân.');
      return false;
    },
    [geocodeAddress, shopAddress]
  );

  // Initialize Leaflet map once modal opens
  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [DEFAULT_SHOP_COORDS.lat, DEFAULT_SHOP_COORDS.lon],
      zoom: 14,
      zoomControl: false,
    });

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    routeLayerRef.current = layerGroup;

    map.on('click', async (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      setLoadingGeo(true);
      setStatusNote('Đang cập nhật điểm giao mới...');
      try {
        const displayName = await osmReverseGeocode(lat, lng);
        const label = displayName || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        setDestPoint({ lat, lon: lng, label, approximate: false });
        setQueryAddress(label);
        setStatusNote('Đã ghim lại điểm giao máy mới trên bản đồ.');
      } catch {
        const label = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        setDestPoint({ lat, lon: lng, label, approximate: false });
        setQueryAddress(label);
      } finally {
        setLoadingGeo(false);
      }
    });

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 120);
    const resizeTimer2 = window.setTimeout(() => map.invalidateSize(), 380);

    return () => {
      window.clearTimeout(resizeTimer);
      window.clearTimeout(resizeTimer2);
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      tileLayerRef.current = null;
    };
  }, [isOpen]);

  // Recalculate Leaflet size when drawer/search bar/fullscreen changes viewport height
  useEffect(() => {
    if (!isOpen || !mapRef.current) return;
    const t = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 120);
    return () => window.clearTimeout(t);
  }, [isOpen, showSteps, showSearchBar, mapExpanded, Boolean(route)]);

  // Switch OSM tile layer (Standard OSM vs Esri Satellite)
  useEffect(() => {
    const map = mapRef.current;
    if (!isOpen || !map || tileMode === 'google') return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const tileUrl =
      tileMode === 'osm'
        ? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

    const attribution = tileMode === 'osm' ? '© OpenStreetMap' : '© Esri & OpenStreetMap';

    const layer = L.tileLayer(tileUrl, {
      maxZoom: 19,
      attribution,
    }).addTo(map);
    tileLayerRef.current = layer;
  }, [isOpen, tileMode]);

  // Optional native/web @capacitor/google-maps SDK view when user saved a Google Maps API Key
  useEffect(() => {
    const apiKey = loadServiceApiKeys().googleMaps.trim();
    if (!isOpen || tileMode !== 'google' || !apiKey || !googleMapHostRef.current) {
      if (googleMapInstanceRef.current) {
        void googleMapInstanceRef.current.destroy().catch(() => {});
        googleMapInstanceRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const centerLat = destPoint?.lat ?? originPoint.lat;
    const centerLon = destPoint?.lon ?? originPoint.lon;

    const mountGoogleMap = async () => {
      try {
        if (!googleMapHostRef.current) return;
        const gmap = await GoogleMap.create({
          id: 'vl-order-google-map',
          element: googleMapHostRef.current,
          apiKey,
          config: {
            center: { lat: centerLat, lng: centerLon },
            zoom: 15,
          },
        });
        if (cancelled) {
          await gmap.destroy().catch(() => {});
          return;
        }
        googleMapInstanceRef.current = gmap;
        const markers: Array<{ coordinate: { lat: number; lng: number }; title: string }> = [
          {
            coordinate: { lat: originPoint.lat, lng: originPoint.lon },
            title: originMode === 'gps' ? 'Vị trí GPS của anh' : 'Cửa hàng (A)',
          },
        ];
        if (destPoint) {
          markers.push({
            coordinate: { lat: destPoint.lat, lng: destPoint.lon },
            title: `${destinationLabel} (B)`,
          });
        }
        await gmap.addMarkers(markers);
        if (route && route.coordinates.length >= 2) {
          await gmap.addPolylines([
            {
              path: route.coordinates.map(([lat, lng]) => ({ lat, lng })),
              strokeColor: '#2563eb',
              strokeWeight: 5,
            } as unknown as Polyline,
          ]);
        }
      } catch {
        if (!cancelled) {
          setTileMode('osm');
          setStatusNote('Không tải được Google Maps SDK (kiểm tra lại Google Maps Key) — đã chuyển về OpenStreetMap.');
        }
      }
    };

    void mountGoogleMap();
    return () => {
      cancelled = true;
      if (googleMapInstanceRef.current) {
        void googleMapInstanceRef.current.destroy().catch(() => {});
        googleMapInstanceRef.current = null;
      }
    };
  }, [isOpen, tileMode, originPoint, destPoint, originMode, destinationLabel, route]);

  // Auto-resolve destination & automatically lock user's GPS on modal open
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const initLocations = async () => {
      setLoadingGeo(true);
      try {
        const targetText = (destinationAddress || shopAddress || 'Quận Bình Tân, TP.HCM').trim();
        const [targetPt] = await Promise.all([
          geocodeAddress(targetText),
          detectCurrentGps({ silentFallback: true }),
        ]);
        if (cancelled) return;
        if (targetPt) {
          setDestPoint(targetPt);
        }
      } finally {
        if (!cancelled) setLoadingGeo(false);
      }
    };

    void initLocations();
    return () => {
      cancelled = true;
    };
  }, [isOpen, destinationAddress, shopAddress, geocodeAddress, detectCurrentGps]);

  // Watch live GPS coordinates when in GPS mode
  useEffect(() => {
    if (!isOpen || originMode !== 'gps') {
      if (gpsWatchIdRef.current !== null) {
        if (typeof gpsWatchIdRef.current === 'string') {
          void Geolocation.clearWatch({ id: gpsWatchIdRef.current }).catch(() => {});
        } else if (navigator.geolocation) {
          navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        }
        gpsWatchIdRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const applyLiveUpdate = (latitude: number, longitude: number, accuracy: number) => {
      if (cancelled) return;
      setGpsAccuracy(Math.round(accuracy));
      setOriginPoint((prev) => {
        const moved =
          Math.abs(prev.lat - latitude) > 0.0002 || Math.abs(prev.lon - longitude) > 0.0002;
        if (!moved) return prev;
        return {
          lat: latitude,
          lon: longitude,
          label: prev.label.startsWith('Vị trí')
            ? prev.label
            : `Vị trí GPS (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`,
        };
      });
    };

    if (isNativeAndroid()) {
      void Geolocation.watchPosition(
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 15000 },
        (pos) => {
          if (pos?.coords) {
            applyLiveUpdate(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          }
        }
      )
        .then((id) => {
          if (cancelled) {
            void Geolocation.clearWatch({ id }).catch(() => {});
          } else {
            gpsWatchIdRef.current = id;
          }
        })
        .catch(() => {});
    } else if (navigator.geolocation) {
      gpsWatchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => applyLiveUpdate(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
        () => {},
        { enableHighAccuracy: false, maximumAge: 15000, timeout: 10000 }
      );
    }

    return () => {
      cancelled = true;
      if (gpsWatchIdRef.current !== null) {
        if (typeof gpsWatchIdRef.current === 'string') {
          void Geolocation.clearWatch({ id: gpsWatchIdRef.current }).catch(() => {});
        } else if (navigator.geolocation) {
          navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        }
        gpsWatchIdRef.current = null;
      }
    };
  }, [isOpen, originMode]);

  const handleSearchDestination = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!queryAddress.trim()) return;
    setLoadingGeo(true);
    setStatusNote('Đang tìm địa chỉ trên bản đồ...');
    try {
      const pt = await geocodeAddress(queryAddress);
      if (pt) {
        setDestPoint(pt);
        setShowSearchBar(false);
        setStatusNote(
          pt.approximate
            ? 'Đã ghim khu vực gần đúng. Anh có thể chạm trực tiếp lên bản đồ để chỉnh vị trí.'
            : ''
        );
      } else {
        setStatusNote('Không tìm thấy địa chỉ này. Anh thử nhập ngắn gọn tên đường/quận.');
      }
    } finally {
      setLoadingGeo(false);
    }
  };

  const handleUseShopOrigin = async () => {
    const cleanShop = (shopAddress || '').trim();
    if (!shopAddressConfigured || !cleanShop) {
      stopAllSpeech();
      onClose();
      if (onOpenShopSettings) {
        onOpenShopSettings();
      }
      return;
    }

    setOriginMode('shop');
    setGpsAccuracy(null);
    if (
      typeof shopLat === 'number' &&
      typeof shopLon === 'number' &&
      Number.isFinite(shopLat) &&
      Number.isFinite(shopLon)
    ) {
      setOriginPoint({
        lat: shopLat,
        lon: shopLon,
        label: `Cửa hàng (${cleanShop})`,
      });
    } else {
      const pt = await geocodeAddress(cleanShop);
      setOriginPoint(
        pt ? { ...pt, label: `Cửa hàng (${cleanShop})` } : DEFAULT_SHOP_COORDS
      );
    }
    setStatusNote(`Đang chỉ đường từ cửa hàng: ${cleanShop}`);
  };

  // Compute OSRM route whenever originPoint, destPoint, or travel profile changes
  useEffect(() => {
    if (!isOpen || !originPoint || !destPoint) return;
    let cancelled = false;

    const loadRoute = async () => {
      setLoadingRoute(true);
      try {
        const data = await osmCalculateRoute(
          originPoint.lat,
          originPoint.lon,
          destPoint.lat,
          destPoint.lon,
          profile
        );
        if (!cancelled && Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
          const nextRoute: RouteResult = {
            source: data.source || 'osrm',
            distanceMeters: data.distanceMeters || 0,
            durationSeconds: data.durationSeconds || 0,
            coordinates: data.coordinates,
            steps: data.steps || [],
          };
          setRoute(nextRoute);

          const sig = `${originPoint.lat.toFixed(3)},${originPoint.lon.toFixed(3)}->${destPoint.lat.toFixed(
            3
          )},${destPoint.lon.toFixed(3)}:${profile}`;
          if (voiceEnabled && lastSpokenRouteSigRef.current !== sig) {
            lastSpokenRouteSigRef.current = sig;
            const firstStep = nextRoute.steps[0]?.instruction
              ? ` ${nextRoute.steps[0].instruction}.`
              : '';
            const secondStep = nextRoute.steps[1]?.instruction
              ? ` Tiếp theo ${nextRoute.steps[1].instruction}.`
              : '';
            speakMapPrompt(
              `Đã tính lộ trình tới ${destinationLabel}, khoảng cách ${formatDistanceLabel(
                nextRoute.distanceMeters
              )}, dự kiến ${formatDurationLabel(nextRoute.durationSeconds)}.${firstStep}${secondStep}`
            );
          }
        }
      } catch {
        // Ignore route fetch error
      } finally {
        if (!cancelled) setLoadingRoute(false);
      }
    };

    void loadRoute();
    return () => {
      cancelled = true;
    };
  }, [isOpen, originPoint, destPoint, profile, destinationLabel, voiceEnabled, speakMapPrompt]);

  // Draw markers + polyline on Leaflet map
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!isOpen || !map || !group) return;

    group.clearLayers();

    const originMarker = L.marker([originPoint.lat, originPoint.lon], {
      icon: createPinIcon(originMode === 'gps' ? 'gps' : 'shop'),
    }).addTo(group);
    bindSafePopup(
      originMarker,
      originMode === 'gps' ? 'Vị trí GPS của anh' : 'Cửa hàng (A)',
      originPoint.label
    );

    if (destPoint) {
      const destMarker = L.marker([destPoint.lat, destPoint.lon], {
        icon: createPinIcon('destination'),
      }).addTo(group);
      bindSafePopup(
        destMarker,
        `${destinationLabel} (B)`,
        `${destPoint.label}${customerPhone ? ` · SĐT: ${customerPhone}` : ''}`
      );
    }

    if (route && route.coordinates.length > 0) {
      L.polyline(route.coordinates, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.85,
      }).addTo(group);

      const polyline = L.polyline(route.coordinates, {
        color: '#2563eb',
        weight: 5,
        opacity: 0.95,
        dashArray: route.source === 'fallback' ? '8, 8' : undefined,
      }).addTo(group);

      const bounds = polyline.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16 });
      }
    } else if (destPoint) {
      const bounds = L.latLngBounds([
        [originPoint.lat, originPoint.lon],
        [destPoint.lat, destPoint.lon],
      ]);
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
    } else {
      map.setView([originPoint.lat, originPoint.lon], 15);
    }
  }, [isOpen, originMode, originPoint, destPoint, route, destinationLabel, customerPhone]);

  if (!isOpen || typeof document === 'undefined') return null;

  const fitFullRoute = () => {
    const map = mapRef.current;
    if (!map) return;
    if (route && route.coordinates.length > 0) {
      const bounds = L.latLngBounds(route.coordinates);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [46, 46], maxZoom: 16 });
      }
    } else if (destPoint) {
      const bounds = L.latLngBounds([
        [originPoint.lat, originPoint.lon],
        [destPoint.lat, destPoint.lon],
      ]);
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
    } else {
      map.setView([originPoint.lat, originPoint.lon], 15);
    }
  };

  const launchExternalGoogleMaps = async (nextProfile?: TravelProfile) => {
    const modeToUse = nextProfile || profile;
    const rawDest = (destinationAddress || queryAddress || destPoint?.label || '').trim();
    const res = await openGoogleMaps({
      origin: originMode === 'shop' && shopAddress?.trim() ? shopAddress.trim() : undefined,
      originLat:
        originMode === 'gps'
          ? originPoint.lat
          : typeof shopLat === 'number'
            ? shopLat
            : originPoint.lat,
      originLon:
        originMode === 'gps'
          ? originPoint.lon
          : typeof shopLon === 'number'
            ? shopLon
            : originPoint.lon,
      destination: rawDest || undefined,
      destLat: destPoint && !destPoint.approximate ? destPoint.lat : undefined,
      destLon: destPoint && !destPoint.approximate ? destPoint.lon : undefined,
      destQuery: rawDest || shopAddress,
      travelMode: modeToUse,
    });
    if (res.message) {
      setStatusNote(res.message);
    }
  };

  const handleSpeakFullRoute = () => {
    if (!route) return;
    const stepSpeech = route.steps
      .slice(0, 4)
      .map((s, idx) => `Bước ${idx + 1}: ${s.instruction} (${formatDistanceLabel(s.distanceMeters)})`)
      .join('. ');
    speakVietnamese(
      `Lộ trình tới ${destinationLabel} dài ${formatDistanceLabel(
        route.distanceMeters
      )}, dự kiến ${formatDurationLabel(route.durationSeconds)}. ${stepSpeech}`,
      { enabled: true }
    );
  };

  return createPortal(
    <div
      className="fixed inset-x-0 top-0 bottom-[calc(82px+env(safe-area-inset-bottom,0px))] lg:bottom-0 z-[36] w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={destinationLabel}
    >
      {/* Compact High-Contrast Top Header anchored safely below Android status bar */}
      <header
        className={`shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 ${
          mapExpanded ? 'pb-1.5 space-y-1.5' : 'pb-2 space-y-2'
        } shadow-sm`}
        style={{ paddingTop: 'max(0.55rem, env(safe-area-inset-top, 0px))' }}
      >
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => {
              stopAllSpeech();
              onClose();
            }}
            className="min-h-[38px] px-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap shadow-sm"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>

          <div className="min-w-0 flex-1 text-center px-1">
            <h2 className="text-xs sm:text-sm font-extrabold truncate">
              {destinationLabel}
            </h2>
            {!mapExpanded && (
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {destPoint?.label || queryAddress || 'Đang tìm điểm đến...'}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMapExpanded((v) => !v)}
              aria-label={mapExpanded ? 'Thu gọn bản đồ' : 'Mở rộng bản đồ toàn màn hình'}
              className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                mapExpanded
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
              }`}
            >
              {mapExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{mapExpanded ? 'Thu gọn' : 'Toàn màn hình'}</span>
            </button>

            {!mapExpanded && (
              <button
                type="button"
                onClick={() => setShowSearchBar((v) => !v)}
                aria-label="Tìm địa chỉ khác"
                className={`min-h-[38px] min-w-[38px] px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  showSearchBar
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                <Search className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={toggleVoiceGuidance}
              aria-label={voiceEnabled ? 'Tắt giọng đọc chỉ đường' : 'Bật giọng đọc chỉ đường'}
              className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                voiceEnabled
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{voiceEnabled ? 'Âm: BẬT' : 'Âm: TẮT'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Address Search Bar */}
        {showSearchBar && !mapExpanded && (
          <form onSubmit={handleSearchDestination} className="flex items-center gap-2 pt-0.5">
            <input
              type="text"
              value={queryAddress}
              onChange={(e) => setQueryAddress(e.target.value)}
              placeholder="Nhập địa chỉ giao máy để tìm đường..."
              className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              disabled={loadingGeo || !queryAddress.trim()}
              className="min-h-[40px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {loadingGeo ? 'Đang tìm...' : 'Tìm'}
            </button>
          </form>
        )}

        {/* Single Horizontal Row of Clean Controls (collapsed when fullscreen map is toggled) */}
        {!mapExpanded && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => void detectCurrentGps()}
              disabled={gpsLoading}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                originMode === 'gps'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{gpsLoading ? 'Đang định vị...' : 'GPS của tôi'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleUseShopOrigin()}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                originMode === 'shop'
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
              }`}
            >
              Từ cửa hàng
            </button>

            <span className="text-slate-300 dark:text-slate-700 px-0.5" aria-hidden="true">
              |
            </span>

            <button
              type="button"
              onClick={() => {
                setProfile('driving');
                void launchExternalGoogleMaps('driving');
              }}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                profile === 'driving'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              Xe máy
            </button>

            <button
              type="button"
              onClick={() => {
                setProfile('driving');
                void launchExternalGoogleMaps('driving');
              }}
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                profile === 'driving'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              Ô tô
            </button>

            {(
              [
                { id: 'bike', label: 'Xe đạp' },
                { id: 'foot', label: 'Đi bộ' },
              ] as Array<{ id: TravelProfile; label: string }>
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setProfile(m.id)}
                className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                  profile === m.id
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {m.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() =>
                setTileMode((prev) =>
                  prev === 'osm' ? 'satellite' : prev === 'satellite' && hasGoogleMapsKey ? 'google' : 'osm'
                )
              }
              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                tileMode !== 'osm'
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              {tileMode === 'osm'
                ? 'Vệ tinh'
                : tileMode === 'satellite'
                  ? hasGoogleMapsKey
                    ? 'Google Maps'
                    : 'Bản đồ OSM'
                  : 'Bản đồ OSM'}
            </button>
          </div>
        )}
      </header>

      {/* Full-Bleed Map Canvas */}
      <div className="relative flex-1 min-h-0 w-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
        <div
          ref={mapContainerRef}
          className={`w-full h-full z-0 ${tileMode === 'google' ? 'hidden' : ''}`}
        />
        {tileMode === 'google' && (
          <div ref={googleMapHostRef} className="w-full h-full z-0" />
        )}

        {/* Compact Map Status Banner (non-blocking top-left) */}
        {statusNote && !mapExpanded && (
          <div className="absolute top-2.5 left-2.5 right-14 z-[400] flex flex-wrap items-center gap-1.5 pointer-events-none">
            <div className="inline-flex flex-wrap items-center gap-2 max-w-full bg-white/92 dark:bg-slate-900/92 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold shadow-sm backdrop-blur-sm pointer-events-auto">
              <span>{statusNote}</span>
              {gpsDisabled && (
                <button
                  type="button"
                  onClick={() => {
                    void nativeOpenLocationSettings();
                  }}
                  className="px-2 py-0.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Bật GPS
                </button>
              )}
            </div>
          </div>
        )}

        {/* Single Slim Floating Corner Control Stack (zoom + locate + fit route; no directional arrows) */}
        <div className="absolute bottom-3 right-2.5 z-[400] flex flex-col rounded-xl overflow-hidden bg-white/95 dark:bg-slate-900/95 border border-slate-300/80 dark:border-slate-700 shadow-lg divide-y divide-slate-200 dark:divide-slate-800">
          {tileMode !== 'google' && (
            <>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="Phóng to bản đồ"
                title="Phóng to"
                className="w-9 h-9 flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="Thu nhỏ bản đồ"
                title="Thu nhỏ"
                className="w-9 h-9 flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void detectCurrentGps()}
            aria-label="Định vị GPS của tôi"
            title="Vị trí của tôi"
            className="w-9 h-9 flex items-center justify-center text-blue-600 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition cursor-pointer"
          >
            <Crosshair className={`w-4 h-4 ${gpsLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => fitFullRoute()}
            aria-label="Canh vừa lộ trình"
            title="Canh lộ trình"
            className="w-9 h-9 flex items-center justify-center text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition cursor-pointer"
          >
            <Navigation className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* High-Contrast Bottom Sheet Controls & Turn-by-Turn Drawer (ultra-compact in fullscreen mode) */}
      {mapExpanded ? (
        <section className="shrink-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 shadow-sm">
          <div className="min-w-0 flex items-center gap-2">
            {route ? (
              <span className="text-sm font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400 truncate">
                {formatDistanceLabel(route.distanceMeters)} · {formatDurationLabel(route.durationSeconds)}
              </span>
            ) : (
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 truncate">
                {destinationLabel}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void launchExternalGoogleMaps(profile)}
              className="min-h-[36px] px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Mở Google Maps</span>
            </button>
            <button
              type="button"
              onClick={() => setMapExpanded(false)}
              className="min-h-[36px] px-3 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Thu gọn
            </button>
          </div>
        </section>
      ) : (
        <section className="shrink-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-3.5 py-2.5 rounded-t-2xl shadow-[0_-8px_24px_rgba(15,23,42,0.12)] space-y-2.5">
          {/* Route Metric Summary Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              {route ? (
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <span className="text-lg font-extrabold font-mono tabular-nums text-blue-700 dark:text-blue-400">
                    {formatDistanceLabel(route.distanceMeters)}
                  </span>
                  <span className="text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    · {formatDurationLabel(route.durationSeconds)}
                  </span>
                  {originMode === 'gps' && gpsAccuracy && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      GPS ±{gpsAccuracy}m
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-300">
                  {loadingGeo
                    ? 'Đang tự động ghim điểm giao hàng...'
                    : loadingRoute
                      ? 'Đang vẽ tuyến đường ngắn nhất...'
                      : 'Đang chuẩn bị lộ trình chỉ đường...'}
                </p>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {originMode === 'gps' ? originPoint.label : `Từ ${shopAddress}`}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {route && (
                <button
                  type="button"
                  onClick={handleSpeakFullRoute}
                  className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Đọc đường</span>
                </button>
              )}

              {route && route.steps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSteps((v) => !v)}
                  className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>{showSteps ? 'Ẩn chặng' : `Chi tiết (${route.steps.length})`}</span>
                  {showSteps ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                </button>
              )}
            </div>
          </div>

          {/* Expandable High-Contrast Turn-by-Turn List */}
          {showSteps && route && route.steps.length > 0 && (
            <ol className="max-h-40 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 pt-1">
              {route.steps.map((st, idx) => (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() =>
                      speakMapPrompt(
                        `${st.instruction}, khoảng ${formatDistanceLabel(st.distanceMeters)}`,
                        true
                      )
                    }
                    className="w-full py-2 px-1 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-lg cursor-pointer"
                  >
                    <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {idx + 1}. {st.instruction}
                    </span>
                    <span className="font-mono tabular-nums text-xs font-bold text-slate-500 dark:text-slate-400 shrink-0">
                      {formatDistanceLabel(st.distanceMeters)}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}

          {/* Primary Thumb-Zone CTA Row */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => void launchExternalGoogleMaps(profile)}
              className="flex-1 min-h-[42px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-md cursor-pointer whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Mở Google Maps ngoài</span>
            </button>

            {onSelectAddress && queryAddress.trim() && (
              <button
                type="button"
                onClick={() => {
                  onSelectAddress(queryAddress.trim());
                  speakMapPrompt('Đã cập nhật địa chỉ giao máy vào đơn hàng');
                  onClose();
                }}
                className="min-h-[42px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold cursor-pointer whitespace-nowrap"
              >
                Dùng địa chỉ này
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                stopAllSpeech();
                onClose();
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap"
            >
              Xong
            </button>
          </div>
        </section>
      )}
    </div>,
    document.body
  );
};
