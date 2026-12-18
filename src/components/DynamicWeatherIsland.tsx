import React, { useEffect, useRef, useState } from 'react';
import { WeatherState } from '../types/app';

interface DynamicWeatherIslandProps {
  enabled: boolean;
  stormBadge: {
    badgeText: string;
    pendingDeliveries: number;
  } | null;
  weather: WeatherState | null;
  rainAlertMessage: string | null;
  hidden?: boolean;
  onRefreshWeather?: () => void;
}

export const DynamicWeatherIsland: React.FC<DynamicWeatherIslandProps> = ({
  enabled,
  stormBadge,
  weather,
  rainAlertMessage,
  hidden = false,
  onRefreshWeather,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [bouncing, setBouncing] = useState(false);
  const [pillVisible, setPillVisible] = useState(false);
  const lastAlertKeyRef = useRef<string>('');
  const lastPillKeyRef = useRef<string>('');
  const bounceTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const hasStormAlert = Boolean(stormBadge || rainAlertMessage);
  const alertKey = stormBadge
    ? `${stormBadge.badgeText}|${stormBadge.pendingDeliveries}`
    : rainAlertMessage || '';
  const pillDisplayKey = hasStormAlert
    ? `alert:${alertKey}`
    : weather
      ? `weather:${weather.city}|${weather.tempC}|${weather.checkedAt}`
      : '';

  useEffect(() => {
    if (!enabled || hidden || !pillDisplayKey) {
      setPillVisible(false);
      return;
    }

    if (lastPillKeyRef.current !== pillDisplayKey) {
      lastPillKeyRef.current = pillDisplayKey;
      setPillVisible(true);
    }

    if (expanded) {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }

    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setPillVisible(false);
      setBouncing(false);
      hideTimerRef.current = null;
    }, 5000);

    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [enabled, hidden, pillDisplayKey, expanded]);

  useEffect(() => {
    if (!enabled || !hasStormAlert || !alertKey) {
      return;
    }
    if (lastAlertKeyRef.current === alertKey) {
      return;
    }
    lastAlertKeyRef.current = alertKey;
    setBouncing(true);
    setPillVisible(true);

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([35, 35, 35]);
      }
    } catch {
      // Ignore vibration errors on unsupported browsers
    }

    if (bounceTimerRef.current !== null) {
      window.clearTimeout(bounceTimerRef.current);
    }
    bounceTimerRef.current = window.setTimeout(() => {
      setBouncing(false);
      bounceTimerRef.current = null;
    }, 5000);

    return () => {
      if (bounceTimerRef.current !== null) {
        window.clearTimeout(bounceTimerRef.current);
        bounceTimerRef.current = null;
      }
    };
  }, [enabled, hasStormAlert, alertKey]);

  useEffect(() => {
    if (!enabled || hidden) {
      setExpanded(false);
      setBouncing(false);
      setPillVisible(false);
    }
  }, [enabled, hidden]);

  if (!enabled || hidden) return null;
  if (!hasStormAlert && !weather) return null;
  if (!pillVisible && !expanded) return null;

  const badgeTextNormalized = (stormBadge?.badgeText || '').toLowerCase();
  const shortAlertLabel = badgeTextNormalized.includes('mưa to')
    ? 'Mưa to'
    : badgeTextNormalized.includes('mưa') && !badgeTextNormalized.includes('dông')
      ? 'Có mưa'
      : 'Dông gió';

  const shortPlace = (() => {
    if (stormBadge?.badgeText?.includes('·')) {
      return stormBadge.badgeText.split('·').slice(1).join('·').trim();
    }
    if (stormBadge?.badgeText?.includes(' - ')) {
      return stormBadge.badgeText.split(' - ').slice(1).join(' - ').trim();
    }
    return weather?.city || 'Bình Tân';
  })();

  const formattedTitle = (() => {
    if (stormBadge?.badgeText) {
      return stormBadge.badgeText.replace(/\s*·\s*/g, ' - ');
    }
    if (weather) {
      return `Thời tiết ${weather.city} · ${weather.tempC}°C`;
    }
    return 'Cảnh báo thời tiết';
  })();

  const compactLabel = hasStormAlert
    ? shortAlertLabel
    : weather
      ? `${weather.tempC}°C`
      : 'Thời tiết';

  return (
    <>
      {/* Backdrop to close expanded Dynamic Island panel when tapping outside */}
      {expanded && (
        <div
          className="fixed inset-0 z-[54] bg-transparent"
          onClick={() => setExpanded(false)}
          aria-hidden="true"
        />
      )}

      {/* Centered Top Dynamic Island Pill (aligned at front camera / top center on all phones) */}
      <div
        style={{ top: 'max(4px, var(--vl-safe-top, env(safe-area-inset-top)))' }}
        className="fixed left-1/2 -translate-x-1/2 z-[55] flex flex-col items-center pointer-events-auto"
      >
        {!expanded ? (
          <button
            type="button"
            onClick={() => {
              setBouncing(false);
              setExpanded(true);
            }}
            aria-label={formattedTitle}
            className={`group flex items-center justify-center gap-1.5 rounded-full bg-[#09090b]/95 text-white border border-white/18 shadow-[0_4px_18px_rgba(0,0,0,0.48)] backdrop-blur-xl cursor-pointer transition-all duration-300 ease-out select-none ${
              bouncing
                ? 'island-nudge h-[32px] px-3.5 ring-2 ring-amber-400/75 shadow-[0_6px_24px_rgba(245,158,11,0.35)]'
                : 'h-[26px] px-2.5 hover:scale-105 active:scale-95'
            }`}
          >
            {/* Compact Rain/Storm Cloud SVG */}
            <svg
              width={bouncing ? 15 : 13}
              height={bouncing ? 15 : 13}
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="shrink-0"
              aria-hidden="true"
            >
              <path
                d="M6.5 16h11a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.4 6.7 4.2 4.2 0 0 0 6.5 16Z"
                fill={hasStormAlert ? '#fbbf24' : '#7dd3fc'}
              />
              {hasStormAlert && (
                <>
                  <path
                    d="M9 19l-1 2.2M13 19l-1 2.2M17 19l-1 2.2"
                    stroke="#38bdf8"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </>
              )}
            </svg>

            <span className="text-[11px] font-bold tracking-tight whitespace-nowrap leading-none">
              {bouncing && hasStormAlert
                ? `${shortAlertLabel} · ${shortPlace}`
                : compactLabel}
            </span>
          </button>
        ) : (
          <div
            role="dialog"
            aria-label="Chi tiết cảnh báo thời tiết"
            className="w-[min(92vw,365px)] rounded-[24px] bg-[#09090b]/96 text-white border border-white/20 shadow-[0_14px_42px_rgba(0,0,0,0.68)] backdrop-blur-2xl p-3.5 space-y-2.5 transition-all duration-200"
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                    hasStormAlert ? 'bg-amber-400/20 text-amber-300' : 'bg-sky-400/20 text-sky-300'
                  }`}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                  >
                    <path
                      d="M6.5 16h11a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.4 6.7 4.2 4.2 0 0 0 6.5 16Z"
                      fill="currentColor"
                    />
                    <path
                      d="M9 19l-1 2.2M13 19l-1 2.2M17 19l-1 2.2"
                      stroke="#38bdf8"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                <p className="text-xs sm:text-[13px] font-extrabold leading-snug text-white">
                  {formattedTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Thu gọn cảnh báo thời tiết"
                className="w-7 h-7 rounded-full bg-white/12 hover:bg-white/22 text-white flex items-center justify-center text-xs font-extrabold shrink-0 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-[11.5px] text-white/85 leading-relaxed font-medium">
              {rainAlertMessage || weather?.summary || 'Đang theo dõi thời tiết khu vực của anh.'}
            </p>

            {stormBadge && stormBadge.pendingDeliveries > 0 && (
              <p className="text-[11px] font-bold text-amber-300">
                Có {stormBadge.pendingDeliveries} đơn cần giao hôm nay — anh nhớ bọc chống nước kỹ cho máy.
              </p>
            )}

            {onRefreshWeather && (
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/12">
                <button
                  type="button"
                  onClick={() => onRefreshWeather()}
                  className="px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer"
                >
                  Cập nhật lại
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};
