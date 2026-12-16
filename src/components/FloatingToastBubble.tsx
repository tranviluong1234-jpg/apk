import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiDiagnosticEntry,
  clearAiDiagnostics,
  subscribeAiDiagnostics,
} from '../utils/aiDiagnostics';
import {
  dismissFloatingToast,
  FloatingToastPayload,
  registerDiagnosticsDrawerOpener,
  subscribeFloatingToast,
} from '../services/toastBus';
import { registerBackModalHandler } from '../utils/backNavigation';

const SEVERITY_STYLES: Record<
  FloatingToastPayload['severity'],
  { shell: string; bar: string; iconWrap: string }
> = {
  info: {
    shell: 'border-sky-300/60 bg-slate-900/86 text-white shadow-sky-900/30',
    bar: 'bg-sky-400',
    iconWrap: 'bg-sky-500/20 text-sky-300',
  },
  success: {
    shell: 'border-emerald-300/60 bg-slate-900/86 text-white shadow-emerald-900/30',
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/20 text-emerald-300',
  },
  warning: {
    shell: 'border-amber-300/65 bg-slate-900/88 text-white shadow-amber-900/30',
    bar: 'bg-amber-400',
    iconWrap: 'bg-amber-500/20 text-amber-300',
  },
  error: {
    shell: 'border-rose-400/70 bg-slate-950/90 text-white shadow-rose-950/40',
    bar: 'bg-rose-400',
    iconWrap: 'bg-rose-500/25 text-rose-300',
  },
};

function SeverityIcon({ severity }: { severity: FloatingToastPayload['severity'] }) {
  if (severity === 'success') return <CheckCircle2 className="h-4 w-4" />;
  if (severity === 'warning') return <AlertTriangle className="h-4 w-4" />;
  if (severity === 'error') return <AlertCircle className="h-4 w-4" />;
  return <Info className="h-4 w-4" />;
}

export const FloatingToastBubble: React.FC = () => {
  const [toast, setToast] = useState<FloatingToastPayload | null>(null);
  const [paused, setPaused] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [detailText, setDetailText] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<AiDiagnosticEntry[]>([]);

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const remainingRef = useRef<number>(2800);
  const startedAtRef = useRef<number>(0);

  useEffect(() => {
    const unsub = subscribeFloatingToast((next) => {
      setExiting(false);
      setToast(next);
      if (next) {
        remainingRef.current = Math.max(1200, next.durationMs || 2800);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    return registerDiagnosticsDrawerOpener(() => {
      setDetailText(null);
      setDiagOpen(true);
    });
  }, []);

  useEffect(() => {
    return subscribeAiDiagnostics(setDiagnostics);
  }, []);

  useEffect(() => {
    if (!diagOpen) return;
    return registerBackModalHandler('ai-diagnostics-modal', () => {
      setDiagOpen(false);
      setDetailText(null);
      return true;
    });
  }, [diagOpen]);

  useEffect(() => {
    if (!toast) return;
    if (paused || diagOpen) {
      if (startedAtRef.current > 0) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(400, remainingRef.current - elapsed);
        startedAtRef.current = 0;
      }
      if (progressBarRef.current) {
        const pct = Math.max(0, Math.min(100, (remainingRef.current / toast.durationMs) * 100));
        progressBarRef.current.style.transition = 'none';
        progressBarRef.current.style.width = `${pct}%`;
      }
      return;
    }

    const totalMs = Math.max(1200, toast.durationMs || 5000);
    const waitMs = Math.max(400, remainingRef.current);
    startedAtRef.current = Date.now();

    const rafId = window.requestAnimationFrame(() => {
      const bar = progressBarRef.current;
      if (!bar) return;
      const startPct = Math.max(0, Math.min(100, (waitMs / totalMs) * 100));
      bar.style.transition = 'none';
      bar.style.width = `${startPct}%`;
      void bar.offsetWidth;
      bar.style.transition = `width ${waitMs}ms linear`;
      bar.style.width = '0%';
    });

    const fadeTimer = window.setTimeout(() => {
      setExiting(true);
    }, Math.max(100, waitMs - 220));

    const dismissTimer = window.setTimeout(() => {
      dismissFloatingToast(toast.id);
    }, waitMs);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [toast, paused, diagOpen]);

  const handleCloseToast = () => {
    if (!toast) return;
    setExiting(true);
    const currentId = toast.id;
    window.setTimeout(() => dismissFloatingToast(currentId), 180);
  };

  const styles = toast ? SEVERITY_STYLES[toast.severity] : SEVERITY_STYLES.info;

  return (
    <>
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          data-no-tab-swipe="true"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          className={`fixed top-[calc(max(6px,env(safe-area-inset-top))+4px)] left-1/2 z-[52] w-[min(90vw,390px)] -translate-x-1/2 overflow-hidden rounded-2xl border backdrop-blur-xl shadow-xl transition-all duration-200 ${
            styles.shell
          } ${exiting ? 'opacity-0 -translate-y-2 scale-[0.98]' : 'toast-slide-in opacity-100'}`}
        >
          <div className="flex items-start gap-2.5 px-3.5 py-2.5">
            <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${styles.iconWrap}`}>
              <SeverityIcon severity={toast.severity} />
            </div>
            <div className="min-w-0 flex-1">
              {toast.title && (
                <p className="truncate text-xs font-bold tracking-tight text-white">
                  {toast.title}
                </p>
              )}
              <p className="line-clamp-3 text-xs leading-relaxed text-slate-100/95">
                {toast.message}
              </p>
              {(toast.showDiagnosticsButton || toast.details || (toast.actions && toast.actions.length > 0)) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {toast.actions?.map((act, idx) => (
                    <button
                      key={`${act.label}-${idx}`}
                      type="button"
                      onClick={() => {
                        act.onClick();
                        handleCloseToast();
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        act.primary
                          ? 'bg-white text-slate-900 hover:bg-slate-100'
                          : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {act.label}
                    </button>
                  ))}
                  {(toast.showDiagnosticsButton || toast.details) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailText(toast.details || null);
                        setDiagOpen(true);
                      }}
                      className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/25"
                    >
                      Xem chi tiết
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleCloseToast}
              aria-label="Đóng thông báo"
              className="shrink-0 rounded-lg p-1 text-slate-300 transition hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="h-0.5 w-full bg-white/10">
            <div ref={progressBarRef} className={`h-full w-full ${styles.bar}`} />
          </div>
        </div>
      )}

      {diagOpen && (
        <div
          data-no-tab-swipe="true"
          className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-md sm:items-center"
          onClick={() => {
            setDiagOpen(false);
            setDetailText(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/25 bg-slate-900/95 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold">Nhật ký chẩn đoán AI & kết nối</h3>
                  <p className="text-[11px] text-slate-400">
                    Tự động ẩn toàn bộ API key và token bảo mật
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {diagnostics.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAiDiagnostics}
                    className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-rose-500/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Xóa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDiagOpen(false);
                    setDetailText(null);
                  }}
                  aria-label="Đóng chẩn đoán"
                  className="rounded-xl p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {detailText && (
                <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-300">
                    Chi tiết thông báo gần nhất
                  </p>
                  <p className="break-words">{detailText}</p>
                </div>
              )}

              {diagnostics.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center text-xs text-slate-400">
                  Chưa ghi nhận yêu cầu AI nào trong phiên này.
                </div>
              ) : (
                diagnostics.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-2xl border p-3 text-xs ${
                      entry.ok
                        ? 'border-emerald-400/25 bg-emerald-500/10'
                        : 'border-rose-400/30 bg-rose-500/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-white">
                        {entry.provider}
                        {entry.model ? ` · ${entry.model}` : ''}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                          entry.ok
                            ? 'bg-emerald-400/20 text-emerald-200'
                            : 'bg-rose-400/25 text-rose-200'
                        }`}
                      >
                        {entry.ok ? 'OK' : entry.category.toUpperCase()} · HTTP {entry.httpStatus || 0}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-[11px] text-slate-200">{entry.message}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                      <span>{new Date(entry.timestamp).toLocaleTimeString('vi-VN')}</span>
                      <span>{entry.latencyMs} ms</span>
                      <span>Lần thử #{entry.attempt}</span>
                      <span className="truncate max-w-full">{entry.endpoint}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
