import React from 'react';

interface LiquidCheckboxProps {
  checked: boolean;
  onChange: () => void;
  label?: string;
  sublabel?: string;
  className?: string;
}

export const LiquidCheckbox: React.FC<LiquidCheckboxProps> = ({
  checked,
  onChange,
  label,
  sublabel,
  className = '',
}) => {
  return (
    <button
      type="button"
      onClick={onChange}
      role="checkbox"
      aria-checked={checked}
      className={`group flex items-center gap-3 text-left cursor-pointer select-none transition-transform duration-300 active:scale-[0.97] ${className}`}
    >
      <span
        className={`w-7 h-7 rounded-[12px] flex items-center justify-center shrink-0 transition-all duration-300 ${
          checked
            ? 'scale-105'
            : 'bg-white/30 dark:bg-white/10 border border-white/75 shadow-[0_4px_12px_rgba(0,0,0,0.08),inset_0_1px_1px_rgba(255,255,255,0.8)]'
        }`}
        style={
          checked
            ? {
                background: 'linear-gradient(135deg, #3b82f6 0%, #7c3aed 100%)',
                border: '1.5px solid rgba(255,255,255,0.9)',
                boxShadow:
                  '0 6px 16px rgba(124, 58, 237, 0.45), inset 0 2px 3px rgba(255,255,255,0.72)',
              }
            : undefined
        }
      >
        {checked && (
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.3))' }}
          >
            <path
              d="M4.5 10.5L8.3 14.3L15.8 6.2"
              stroke="white"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      {(label || sublabel) && (
        <span className="min-w-0">
          {label && <span className="block text-sm font-bold leading-tight truncate">{label}</span>}
          {sublabel && <span className="block text-[11px] app-text-muted truncate">{sublabel}</span>}
        </span>
      )}
    </button>
  );
};

interface LiquidToggleProps {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}

export const LiquidToggle: React.FC<LiquidToggleProps> = ({
  checked,
  onChange,
  ariaLabel,
}) => {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onChange}
      className="relative inline-flex items-center w-[58px] h-[32px] rounded-full p-1 shrink-0 cursor-pointer transition-all duration-300 active:scale-95"
      style={
        checked
          ? {
              background: 'linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%)',
              border: '1.5px solid rgba(255, 255, 255, 0.85)',
              boxShadow:
                '0 6px 18px rgba(124, 58, 237, 0.42), inset 0 2px 4px rgba(255, 255, 255, 0.45)',
            }
          : {
              background: 'rgba(255, 255, 255, 0.28)',
              border: '1.5px solid rgba(255, 255, 255, 0.65)',
              backdropFilter: 'blur(12px)',
              boxShadow: 'inset 0 2px 6px rgba(15, 23, 42, 0.14)',
            }
      }
    >
      <span
        className={`w-6 h-6 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
          checked ? 'translate-x-[25px]' : 'translate-x-0'
        }`}
        style={{
          background:
            'radial-gradient(circle at 32% 28%, #ffffff 0%, #f1f5f9 55%, #cbd5e1 100%)',
          border: '1px solid rgba(255, 255, 255, 0.95)',
          boxShadow:
            '0 4px 10px rgba(15, 23, 42, 0.28), inset 0 2px 3px rgba(255, 255, 255, 0.95)',
        }}
      />
    </button>
  );
};
