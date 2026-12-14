import React, { useId } from 'react';

export type Icon3DName =
  | 'overview'
  | 'orders'
  | 'inventory'
  | 'customers'
  | 'assistant'
  | 'web'
  | 'notifications'
  | 'history'
  | 'settings'
  | 'zalo'
  | 'print'
  | 'pdf'
  | 'add'
  | 'scan'
  | 'sync'
  | 'google'
  | 'key'
  | 'battery'
  | 'volume'
  | 'mic'
  | 'speaker'
  | 'phone'
  | 'address'
  | 'cash'
  | 'transfer'
  | 'bank'
  | 'weather'
  | 'clock'
  | 'calendar'
  | 'camera'
  | 'save'
  | 'trash'
  | 'bluetooth'
  | 'shield'
  | 'search'
  | 'music'
  | 'palette'
  | 'drive'
  | 'sparkle'
  | 'signature'
  | 'smartphone'
  | 'edit';

interface Icon3DProps {
  name: Icon3DName;
  size?: 28 | 32 | 34 | 36 | 48;
  activeTint?: 'purple';
  className?: string;
}

const PALETTE: Record<Icon3DName, { from: string; to: string; glow: string }> = {
  overview: { from: '#38bdf8', to: '#4f46e5', glow: 'rgba(79, 70, 229, 0.42)' },
  orders: { from: '#a855f7', to: '#ec4899', glow: 'rgba(236, 72, 153, 0.42)' },
  inventory: { from: '#fbbf24', to: '#ea580c', glow: 'rgba(234, 88, 12, 0.38)' },
  customers: { from: '#34d399', to: '#0284c7', glow: 'rgba(2, 132, 199, 0.4)' },
  assistant: { from: '#c084fc', to: '#7c3aed', glow: 'rgba(124, 58, 237, 0.48)' },
  web: { from: '#38bdf8', to: '#2563eb', glow: 'rgba(37, 99, 235, 0.45)' },
  notifications: { from: '#fb7185', to: '#e11d48', glow: 'rgba(225, 29, 72, 0.4)' },
  history: { from: '#2dd4bf', to: '#0d9488', glow: 'rgba(13, 148, 136, 0.42)' },
  settings: { from: '#94a3b8', to: '#475569', glow: 'rgba(71, 85, 105, 0.38)' },
  zalo: { from: '#38bdf8', to: '#0068ff', glow: 'rgba(0, 104, 255, 0.45)' },
  print: { from: '#60a5fa', to: '#4338ca', glow: 'rgba(67, 56, 202, 0.4)' },
  pdf: { from: '#f87171', to: '#dc2626', glow: 'rgba(220, 38, 38, 0.4)' },
  add: { from: '#4ade80', to: '#059669', glow: 'rgba(5, 150, 105, 0.4)' },
  scan: { from: '#22d3ee', to: '#2563eb', glow: 'rgba(37, 99, 235, 0.4)' },
  sync: { from: '#60a5fa', to: '#7c3aed', glow: 'rgba(124, 58, 237, 0.4)' },
  google: { from: '#60a5fa', to: '#3b82f6', glow: 'rgba(59, 130, 246, 0.38)' },
  key: { from: '#fcd34d', to: '#d97706', glow: 'rgba(217, 119, 6, 0.4)' },
  battery: { from: '#4ade80', to: '#16a34a', glow: 'rgba(22, 163, 74, 0.42)' },
  volume: { from: '#818cf8', to: '#6366f1', glow: 'rgba(99, 102, 241, 0.4)' },
  mic: { from: '#e879f9', to: '#9333ea', glow: 'rgba(147, 51, 234, 0.45)' },
  speaker: { from: '#38bdf8', to: '#6366f1', glow: 'rgba(99, 102, 241, 0.4)' },
  phone: { from: '#4ade80', to: '#0d9488', glow: 'rgba(13, 148, 136, 0.4)' },
  address: { from: '#fb7185', to: '#dc2626', glow: 'rgba(220, 38, 38, 0.42)' },
  cash: { from: '#34d399', to: '#15803d', glow: 'rgba(21, 128, 61, 0.4)' },
  transfer: { from: '#60a5fa', to: '#7c3aed', glow: 'rgba(124, 58, 237, 0.4)' },
  bank: { from: '#38bdf8', to: '#1d4ed8', glow: 'rgba(29, 78, 216, 0.4)' },
  weather: { from: '#7dd3fc', to: '#2563eb', glow: 'rgba(37, 99, 235, 0.42)' },
  clock: { from: '#a78bfa', to: '#4f46e5', glow: 'rgba(79, 70, 229, 0.4)' },
  calendar: { from: '#f472b6', to: '#be185d', glow: 'rgba(190, 24, 93, 0.4)' },
  camera: { from: '#2dd4bf', to: '#0284c7', glow: 'rgba(2, 132, 199, 0.4)' },
  save: { from: '#818cf8', to: '#db2777', glow: 'rgba(219, 39, 119, 0.4)' },
  trash: { from: '#fca5a5', to: '#dc2626', glow: 'rgba(220, 38, 38, 0.4)' },
  bluetooth: { from: '#60a5fa', to: '#1d4ed8', glow: 'rgba(29, 78, 216, 0.44)' },
  shield: { from: '#34d399', to: '#0f766e', glow: 'rgba(15, 118, 110, 0.4)' },
  search: { from: '#38bdf8', to: '#6366f1', glow: 'rgba(99, 102, 241, 0.4)' },
  music: { from: '#f472b6', to: '#7c3aed', glow: 'rgba(124, 58, 237, 0.45)' },
  palette: { from: '#fb7185', to: '#8b5cf6', glow: 'rgba(139, 92, 246, 0.42)' },
  drive: { from: '#38bdf8', to: '#10b981', glow: 'rgba(16, 185, 129, 0.4)' },
  sparkle: { from: '#e879f9', to: '#6366f1', glow: 'rgba(99, 102, 241, 0.45)' },
  signature: { from: '#60a5fa', to: '#4f46e5', glow: 'rgba(79, 70, 229, 0.4)' },
  smartphone: { from: '#a855f7', to: '#2563eb', glow: 'rgba(37, 99, 235, 0.42)' },
  edit: { from: '#818cf8', to: '#7c3aed', glow: 'rgba(124, 58, 237, 0.45)' },
};

function renderGlyph(name: Icon3DName) {
  switch (name) {
    case 'overview':
      return (
        <>
          <rect x="13" y="13" width="9" height="9" rx="2.5" fill="white" fillOpacity="0.95" />
          <rect x="26" y="13" width="9" height="13" rx="2.5" fill="white" fillOpacity="0.78" />
          <rect x="13" y="25" width="9" height="10" rx="2.5" fill="white" fillOpacity="0.78" />
          <rect x="26" y="29" width="9" height="6" rx="2.5" fill="white" fillOpacity="0.95" />
        </>
      );
    case 'orders':
      return (
        <>
          <path d="M16 14h16a2 2 0 0 1 2 2v18l-3.5-2-3.5 2-3-2-3 2-3.5-2L14 34V16a2 2 0 0 1 2-2Z" fill="white" fillOpacity="0.94" />
          <rect x="18" y="19" width="12" height="2.6" rx="1.3" fill="#9333ea" />
          <rect x="18" y="24" width="9" height="2.6" rx="1.3" fill="#ec4899" />
        </>
      );
    case 'inventory':
      return (
        <>
          <path d="M24 12 36 18v12l-12 6-12-6V18l12-6Z" fill="white" fillOpacity="0.92" />
          <path d="M24 12 36 18 24 24 12 18 24 12Z" fill="white" />
          <path d="M24 24v12l12-6V18l-12 6Z" fill="white" fillOpacity="0.65" />
        </>
      );
    case 'customers':
      return (
        <>
          <circle cx="21" cy="18.5" r="4.8" fill="white" />
          <path d="M12.5 33c0-4.4 3.8-7.5 8.5-7.5s8.5 3.1 8.5 7.5" fill="white" fillOpacity="0.95" />
          <circle cx="31.5" cy="19.5" r="3.4" fill="white" fillOpacity="0.78" />
          <path d="M30 26.5c3.2.5 5.8 2.8 5.8 6.5" stroke="white" strokeWidth="3" strokeLinecap="round" strokeOpacity="0.78" />
        </>
      );
    case 'assistant':
    case 'sparkle':
      return (
        <>
          <path d="M24 11c1.2 6.8 6.2 11.8 13 13-6.8 1.2-11.8 6.2-13 13-1.2-6.8-6.2-11.8-13-13 6.8-1.2 11.8-6.2 13-13Z" fill="white" />
          <circle cx="34" cy="14" r="2.3" fill="white" fillOpacity="0.85" />
        </>
      );
    case 'notifications':
      return (
        <>
          <path d="M24 12a8 8 0 0 1 8 8v5.5l2.5 3.5H13.5L16 25.5V20a8 8 0 0 1 8-8Z" fill="white" fillOpacity="0.95" />
          <circle cx="24" cy="33.5" r="3" fill="white" fillOpacity="0.85" />
        </>
      );
    case 'settings':
      return (
        <>
          <path d="M21 12h6l1.2 3.3 3.2 1.3 3-1.6 4.2 4.2-1.6 3 1.3 3.2L41 26v6l-3.3 1.2-1.3 3.2 1.6 3-4.2 4.2-3-1.6-3.2 1.3L27 45h-6l-1.2-3.3-3.2-1.3-3 1.6-4.2-4.2 1.6-3-1.3-3.2L7 32v-6l3.3-1.2 1.3-3.2-1.6-3 4.2-4.2 3 1.6 3.2-1.3L21 12Z" transform="scale(0.65) translate(13 9)" fill="white" fillOpacity="0.94" />
          <circle cx="24" cy="24" r="4.5" fill="#475569" />
        </>
      );
    case 'zalo':
      return (
        <>
          <rect x="11" y="13" width="26" height="20" rx="9" fill="white" />
          <path d="M16 31l-2.5 5 6.5-3" fill="white" />
          <text x="24" y="26.5" textAnchor="middle" fill="#0068ff" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">Zalo</text>
        </>
      );
    case 'print':
      return (
        <>
          <rect x="16" y="12" width="16" height="7" rx="1.8" fill="white" fillOpacity="0.82" />
          <rect x="11" y="18" width="26" height="12" rx="4" fill="white" />
          <rect x="16" y="25" width="16" height="10" rx="2" fill="#e0e7ff" />
        </>
      );
    case 'pdf':
      return (
        <>
          <path d="M15 12h12l7 7v16a2 2 0 0 1-2 2H15a2 2 0 0 1-2-2V14a2 2 0 0 1 2-2Z" fill="white" fillOpacity="0.95" />
          <text x="23.5" y="30" textAnchor="middle" fill="#dc2626" fontSize="8.5" fontWeight="900" fontFamily="sans-serif">PDF</text>
        </>
      );
    case 'add':
      return (
        <path d="M24 14v20M14 24h20" stroke="white" strokeWidth="4.5" strokeLinecap="round" />
      );
    case 'scan':
    case 'search':
      return (
        <>
          <circle cx="22" cy="22" r="7.5" stroke="white" strokeWidth="3.5" fill="white" fillOpacity="0.22" />
          <path d="M28 28l6.5 6.5" stroke="white" strokeWidth="4" strokeLinecap="round" />
        </>
      );
    case 'sync':
      return (
        <path d="M15 22a9 9 0 0 1 15.5-5.5M33 26a9 9 0 0 1-15.5 5.5M31 12v5h-5M17 36v-5h5" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      );
    case 'google':
      return (
        <text x="24" y="30.5" textAnchor="middle" fill="white" fontSize="20" fontWeight="900" fontFamily="sans-serif">G</text>
      );
    case 'key':
      return (
        <>
          <circle cx="18.5" cy="24" r="5.5" stroke="white" strokeWidth="3.5" fill="white" fillOpacity="0.25" />
          <path d="M24 24h12M32 24v4.5M36 24v3" stroke="white" strokeWidth="3.5" strokeLinecap="round" />
        </>
      );
    case 'battery':
      return (
        <>
          <rect x="12" y="17" width="21" height="14" rx="3.5" fill="white" fillOpacity="0.92" />
          <rect x="34" y="21" width="3" height="6" rx="1.2" fill="white" fillOpacity="0.8" />
          <path d="M23 19l-3.5 5.5h3L21.5 29l4-5.5h-3L23 19Z" fill="#16a34a" />
        </>
      );
    case 'volume':
    case 'speaker':
      return (
        <>
          <path d="M13 21h5l7-5.5v17L18 27h-5v-6Z" fill="white" />
          <path d="M29 19.5a6.5 6.5 0 0 1 0 9M32.5 16a11 11 0 0 1 0 16" stroke="white" strokeWidth="2.8" strokeLinecap="round" />
        </>
      );
    case 'mic':
      return (
        <>
          <rect x="20" y="12" width="8" height="14" rx="4" fill="white" />
          <path d="M15.5 23a8.5 8.5 0 0 0 17 0M24 31.5V36M19 36h10" stroke="white" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case 'phone':
      return (
        <path d="M16.5 13.5c1-1 2.6-.9 3.4.3l2 3c.6.9.4 2.1-.4 2.8l-1.5 1.3a13 13 0 0 0 6.1 6.1l1.3-1.5c.7-.8 1.9-1 2.8-.4l3 2c1.2.8 1.3 2.4.3 3.4l-1.4 1.4c-1.8 1.8-4.6 2.2-7.1 1-5.2-2.6-9.5-6.9-12.1-12.1-1.2-2.5-.8-5.3 1-7.1l1.6-1.2Z" fill="white" />
      );
    case 'address':
      return (
        <>
          <path d="M24 12a9 9 0 0 1 9 9c0 6.8-9 15-9 15s-9-8.2-9-15a9 9 0 0 1 9-9Z" fill="white" />
          <circle cx="24" cy="21" r="3.4" fill="#dc2626" />
        </>
      );
    case 'cash':
      return (
        <>
          <rect x="11" y="16" width="26" height="16" rx="3.5" fill="white" fillOpacity="0.95" />
          <circle cx="24" cy="24" r="4" fill="#15803d" />
        </>
      );
    case 'transfer':
      return (
        <path d="M14 19h18l-4-4M34 29H16l4 4" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      );
    case 'bank':
      return (
        <>
          <path d="M24 12 36 18H12l12-6Z" fill="white" />
          <rect x="15" y="20" width="3.5" height="11" rx="1" fill="white" fillOpacity="0.9" />
          <rect x="22.2" y="20" width="3.5" height="11" rx="1" fill="white" fillOpacity="0.9" />
          <rect x="29.5" y="20" width="3.5" height="11" rx="1" fill="white" fillOpacity="0.9" />
          <rect x="12" y="33" width="24" height="3" rx="1.5" fill="white" />
        </>
      );
    case 'weather':
      return (
        <>
          <circle cx="29" cy="18" r="5" fill="#fde047" />
          <path d="M17 29h15a5 5 0 0 0 .5-10 7 7 0 0 0-13.6-1.5A5.5 5.5 0 0 0 17 29Z" fill="white" />
          <path d="M19 33l-1.5 3M24 33l-1.5 3M29 33l-1.5 3" stroke="#bae6fd" strokeWidth="2.5" strokeLinecap="round" />
        </>
      );
    case 'clock':
      return (
        <>
          <circle cx="24" cy="24" r="11" fill="white" fillOpacity="0.95" />
          <path d="M24 18v6.5l4.5 2.5" stroke="#4f46e5" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'calendar':
      return (
        <>
          <rect x="13" y="15" width="22" height="20" rx="4" fill="white" />
          <rect x="13" y="15" width="22" height="6" rx="3" fill="#be185d" fillOpacity="0.3" />
          <circle cx="19" cy="26" r="1.8" fill="#be185d" />
          <circle cx="24" cy="26" r="1.8" fill="#be185d" />
          <circle cx="29" cy="26" r="1.8" fill="#be185d" />
        </>
      );
    case 'camera':
      return (
        <>
          <path d="M15 17h4l2-3h6l2 3h4a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V20a3 3 0 0 1 3-3Z" fill="white" />
          <circle cx="24" cy="25.5" r="4.8" fill="#0284c7" />
        </>
      );
    case 'save':
      return (
        <>
          <path d="M14 13h16l5 5v15a2 2 0 0 1-2 2H14a2 2 0 0 1-2-2V15a2 2 0 0 1 2-2Z" fill="white" />
          <rect x="18" y="13" width="10" height="6" rx="1" fill="#db2777" fillOpacity="0.35" />
          <rect x="17" y="24" width="14" height="8" rx="1.5" fill="#818cf8" fillOpacity="0.35" />
        </>
      );
    case 'trash':
      return (
        <>
          <path d="M16 17h16l-1.5 17a2 2 0 0 1-2 1.8h-9a2 2 0 0 1-2-1.8L16 17Z" fill="white" />
          <path d="M13 15h22M20 12h8" stroke="white" strokeWidth="3" strokeLinecap="round" />
        </>
      );
    case 'bluetooth':
      return (
        <path d="M23 13v22l7-5.5-11-11M23 13l7 5.5-11 11" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      );
    case 'shield':
      return (
        <>
          <path d="M24 12 34 16v7.5c0 6.2-4.2 10.6-10 12.5-5.8-1.9-10-6.3-10-12.5V16l10-4Z" fill="white" />
          <path d="M20 24l3 3 5.5-5.5" stroke="#0f766e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'music':
      return (
        <>
          <path d="M20 30V16l13-2.5V28" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="17.5" cy="31" r="3.5" fill="white" />
          <circle cx="30.5" cy="28.5" r="3.5" fill="white" />
        </>
      );
    case 'palette':
      return (
        <>
          <path d="M24 12a12 12 0 1 0 0 24c1.8 0 2.5-1.4 2-2.6-.5-1.1.3-2.4 1.6-2.4h2.4a6 6 0 0 0 6-6c0-6.8-5.4-13-12-13Z" fill="white" />
          <circle cx="18" cy="21" r="2" fill="#fb7185" />
          <circle cx="24" cy="18" r="2" fill="#8b5cf6" />
          <circle cx="30" cy="21" r="2" fill="#38bdf8" />
        </>
      );
    case 'drive':
      return (
        <>
          <path d="M20 14h8l9 15h-8l-9-15Z" fill="white" fillOpacity="0.95" />
          <path d="M20 14 11 29l4 6 9-15-4-6Z" fill="white" fillOpacity="0.8" />
          <path d="M15 35h18l4-6H19l-4 6Z" fill="white" />
        </>
      );
    case 'signature':
      return (
        <path d="M14 31c3-7 5-15 8-15 2.5 0 0 13 3.5 13 2.5 0 4.5-6 6.5-6 1.5 0 2 3 4 3" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      );
    case 'smartphone':
      return (
        <>
          <rect x="16" y="11" width="16" height="26" rx="4" fill="white" />
          <rect x="18.5" y="14.5" width="11" height="17" rx="1.5" fill="#6366f1" fillOpacity="0.3" />
          <circle cx="24" cy="34" r="1.4" fill="#6366f1" />
        </>
      );
    case 'edit':
      return (
        <>
          <path
            d="M29.5 13.5 34.5 18.5 19.5 33.5 13.5 34.5 14.5 28.5 29.5 13.5Z"
            fill="white"
            fillOpacity="0.96"
          />
          <path
            d="M26.5 16.5 31.5 21.5"
            stroke="#7c3aed"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </>
      );
    case 'web':
      return (
        <>
          <circle cx="24" cy="24" r="11" stroke="white" strokeWidth="2.6" fill="white" fillOpacity="0.14" />
          <ellipse cx="24" cy="24" rx="5.2" ry="11" stroke="white" strokeWidth="2.1" fill="none" />
          <path d="M13.5 24h21M15.5 18.5h17M15.5 29.5h17" stroke="white" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case 'history':
      return (
        <>
          <path
            d="M15 20a10.5 10.5 0 1 1-1.2 7.5"
            stroke="white"
            strokeWidth="2.8"
            strokeLinecap="round"
            fill="none"
          />
          <path d="M12.5 15v5.5H18" stroke="white" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M24 18v6.5l4.2 2.4" stroke="white" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
  }
}

export const Icon3D: React.FC<Icon3DProps> = ({
  name,
  size = 48,
  activeTint,
  className = '',
}) => {
  const basePalette = PALETTE[name];
  const palette =
    activeTint === 'purple'
      ? {
          from: '#7e22ce',
          to: '#4c1d95',
          glow: 'rgba(107, 33, 168, 0.58)',
        }
      : basePalette;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `i3d-${name}-${size}-${activeTint || 'base'}-${uid}`;
  const shineId = `i3d-shine-${name}-${size}-${activeTint || 'base'}-${uid}`;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        boxShadow: `0 ${Math.round(size * 0.16)}px ${Math.round(size * 0.36)}px ${palette.glow}, inset 0 1.5px 1px rgba(255,255,255,0.85)`,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-full h-full block"
        style={{ borderRadius: Math.round(size * 0.28) }}
      >
        <defs>
          <linearGradient id={gradId} x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={palette.from} />
            <stop offset="100%" stopColor={palette.to} />
          </linearGradient>
          <linearGradient id={shineId} x1="24" y1="0" x2="24" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="white" stopOpacity="0.58" />
            <stop offset="100%" stopColor="white" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect x="0.5" y="0.5" width="47" height="47" rx="13.5" fill={`url(#${gradId})`} stroke="rgba(255,255,255,0.65)" />
        <ellipse cx="24" cy="11" rx="19" ry="9" fill={`url(#${shineId})`} />
        <g style={{ filter: 'drop-shadow(0px 2px 3px rgba(15,23,42,0.28))' }}>
          {renderGlyph(name)}
        </g>
      </svg>
    </span>
  );
};
