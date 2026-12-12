import React, { useEffect, useState } from 'react';
import { Clipboard } from '@capacitor/clipboard';
import { nativeOpenExternalUrl } from '../utils/capacitorBridge';

export interface ApiKeyCardProps {
  title: string;
  badge: string;
  description: string;
  value: string;
  placeholder: string;
  portalUrl: string;
  portalLabel?: string;
  onSave: (value: string) => Promise<void> | void;
}

export const ApiKeyCard: React.FC<ApiKeyCardProps> = ({
  title,
  badge,
  description,
  value,
  placeholder,
  portalUrl,
  portalLabel = 'Lấy Key miễn phí',
  onSave,
}) => {
  const [draft, setDraft] = useState(value);
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const showTempFeedback = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2600);
  };

  const handlePaste = async () => {
    try {
      const capClip = await Clipboard.read();
      if (capClip?.value) {
        setDraft(capClip.value.trim());
        showTempFeedback('Đã dán key từ bộ nhớ tạm');
        return;
      }
    } catch {
      // Fallback to browser Clipboard API
    }
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          setDraft(text.trim());
          showTempFeedback('Đã dán key từ bộ nhớ tạm');
          return;
        }
      }
    } catch {
      // Clipboard blocked
    }
    showTempFeedback('Chạm giữ vào ô nhập để dán thủ công nhé');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft.trim());
      showTempFeedback(draft.trim() ? 'Đã lưu key vào máy ✓' : 'Đã xóa key khỏi máy');
    } finally {
      setSaving(false);
    }
  };

  const isConfigured = value.trim().length > 5;

  return (
    <div className="app-card-muted p-3.5 space-y-2.5 border border-white/60">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-xs sm:text-sm font-extrabold">{title}</h4>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border border-indigo-300/60">
              {badge}
            </span>
          </div>
          <p className="text-[11px] app-text-muted mt-0.5 leading-snug">{description}</p>
        </div>
        <span
          className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
            isConfigured
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300/70'
              : 'bg-slate-500/10 app-text-muted border-white/50'
          }`}
        >
          {isConfigured ? 'Đã lưu' : 'Chưa nhập'}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <input
            type={revealed ? 'text' : 'password'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            className="app-input w-full pr-14 px-3 py-2 text-xs font-mono"
          />
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 text-[10px] font-bold rounded-lg bg-white/70 hover:bg-white text-slate-700 cursor-pointer"
          >
            {revealed ? 'Ẩn' : 'Hiện'}
          </button>
        </div>

        <button
          type="button"
          onClick={handlePaste}
          className="btn-glass-secondary min-h-[36px] px-2.5 text-xs font-bold cursor-pointer shrink-0"
          title="Dán từ Clipboard"
        >
          Dán
        </button>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer shrink-0 disabled:opacity-60"
        >
          {saving ? 'Đang lưu...' : 'Lưu'}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
        <button
          type="button"
          onClick={() => nativeOpenExternalUrl(portalUrl)}
          className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300 underline cursor-pointer"
        >
          ↗ {portalLabel}
        </button>
        {feedback && (
          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            {feedback}
          </span>
        )}
      </div>
    </div>
  );
};
