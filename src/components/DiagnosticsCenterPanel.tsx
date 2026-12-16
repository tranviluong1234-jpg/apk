import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_DIAGNOSTIC_MODULES,
  clearDiagnosticsLogs,
  collectFullDiagnosticsSnapshot,
  DiagnosticLogEntry,
  DiagnosticModule,
  DiagnosticSeverity,
  DiagnosticsSnapshot,
  exportDiagnosticsJson,
  exportDiagnosticsTxt,
  formatErrorDetailCopyText,
  getContextEventsAround,
  recordDiagnosticEvent,
  subscribeDiagnostics,
} from '../services/systemDiagnostics';
import { showFloatingToast } from '../services/toastBus';

interface DiagnosticsCenterPanelProps {
  onSpeakText?: (text: string) => void;
}

export const DiagnosticsCenterPanel: React.FC<DiagnosticsCenterPanelProps> = ({ onSpeakText }) => {
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');
  const [selectedEntry, setSelectedEntry] = useState<DiagnosticLogEntry | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showServiceHistory, setShowServiceHistory] = useState(false);

  const refreshAll = async (manual = false) => {
    setLoading(true);
    try {
      const next = await collectFullDiagnosticsSnapshot();
      setSnapshot(next);
      if (manual) {
        showFloatingToast({
          severity: 'success',
          message: 'Đã cập nhật dữ liệu chẩn đoán 18 module hệ thống.',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshAll(false);
    const unsub = subscribeDiagnostics(() => {
      void collectFullDiagnosticsSnapshot().then(setSnapshot);
    });
    return unsub;
  }, []);

  const filteredLogs = useMemo(() => {
    const logs = snapshot?.logs || [];
    const kw = keyword.trim().toLowerCase();
    return logs.filter((item) => {
      if (moduleFilter !== 'ALL' && item.module !== moduleFilter) return false;
      if (levelFilter !== 'ALL' && item.level !== levelFilter) return false;
      if (dateFilter && !item.timestamp.startsWith(dateFilter)) return false;
      if (kw) {
        const hay = `${item.module} ${item.fn} ${item.eventType} ${item.errorCode || ''} ${item.message} ${item.beforeState || ''} ${item.afterState || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [snapshot?.logs, moduleFilter, levelFilter, dateFilter, keyword]);

  const counts = useMemo(() => {
    const mods = snapshot?.modules || [];
    const ok = mods.filter((m) => m.status === 'ok').length;
    const warn = mods.filter((m) => m.status === 'warn').length;
    const err = mods.filter((m) => m.status === 'error').length;
    const critLogs = (snapshot?.logs || []).filter(
      (l) => l.level === 'error' || l.level === 'critical'
    ).length;
    return { ok, warn, err, critLogs };
  }, [snapshot]);

  const triggerDownload = (content: string, fileName: string, mime: string) => {
    try {
      const blob = new Blob([content], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      showFloatingToast({ severity: 'success', message: `Đã xuất ${fileName}` });
    } catch {
      showFloatingToast({ severity: 'error', message: 'Không thể xuất file trên trình duyệt này.' });
    }
  };

  const handleCopyText = async (text: string, id: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
      showFloatingToast({ severity: 'success', message: label });
    } catch {
      showFloatingToast({ severity: 'warning', message: 'Không truy cập được clipboard.' });
    }
  };

  const badgeClassForLevel = (level: DiagnosticSeverity) => {
    switch (level) {
      case 'critical':
        return 'bg-rose-600 text-white border-rose-400';
      case 'error':
        return 'bg-rose-500/20 text-rose-700 dark:text-rose-200 border-rose-400/60';
      case 'warn':
        return 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-400/60';
      default:
        return 'bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-400/45';
    }
  };

  const statusPillClass = (status: 'ok' | 'warn' | 'error' | 'inactive') => {
    if (status === 'ok') return 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 border-emerald-400/60';
    if (status === 'warn') return 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-400/60';
    if (status === 'error') return 'bg-rose-500/25 text-rose-800 dark:text-rose-200 border-rose-400/75';
    return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-400/40';
  };

  return (
    <div id="vl-diagnostics-center" className="app-card p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500/25 via-violet-500/25 to-rose-500/25 border border-white/70 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-violet-700 dark:text-violet-200" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold">CHẨN ĐOÁN HỆ THỐNG &amp; NHẬT KÝ LỖI</h2>
            <p className="text-xs app-text-muted">
              Giám sát trực tiếp 18 phân hệ trên APK Android &amp; Web · Tự động che API Key/Token ·{' '}
              <span className="font-bold text-emerald-700 dark:text-emerald-300">{counts.ok} ổn định</span>
              {counts.warn > 0 && (
                <span className="font-bold text-amber-700 dark:text-amber-300"> · {counts.warn} cảnh báo</span>
              )}
              {counts.err > 0 && (
                <span className="font-bold text-rose-700 dark:text-rose-300"> · {counts.err} lỗi</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll(true)}
            className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>LÀM MỚI DỮ LIỆU</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!snapshot) return;
              triggerDownload(
                exportDiagnosticsTxt(snapshot),
                `vi-luong-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`,
                'text/plain'
              );
              onSpeakText?.('Đã xuất nhật ký chẩn đoán dạng TXT.');
            }}
            className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>XUẤT TXT</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!snapshot) return;
              triggerDownload(
                exportDiagnosticsJson(snapshot),
                `vi-luong-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
                'application/json'
              );
            }}
            className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>XUẤT JSON</span>
          </button>
          <button
            type="button"
            onClick={() => {
              clearDiagnosticsLogs();
              recordDiagnosticEvent({
                module: 'AiForegroundService',
                fn: 'clearDiagnosticsLogs',
                eventType: 'LOGS_CLEARED',
                level: 'info',
                message: 'Người dùng đã làm sạch nhật ký lỗi cũ.',
              });
              showFloatingToast({ severity: 'info', message: 'Đã xóa nhật ký cũ.' });
            }}
            className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>XÓA NHẬT KÝ</span>
          </button>
        </div>
      </div>

      {/* 18-Subsystem Live Status Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {(snapshot?.modules || []).map((mod) => (
          <button
            key={mod.module}
            type="button"
            onClick={() => setModuleFilter((prev) => (prev === mod.module ? 'ALL' : mod.module))}
            className={`app-card-muted p-3 text-left rounded-2xl border transition cursor-pointer ${
              moduleFilter === mod.module
                ? 'ring-2 ring-violet-500 border-violet-300'
                : 'border-white/50 hover:border-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold truncate">{mod.module}</span>
              <span
                className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border whitespace-nowrap ${statusPillClass(
                  mod.status
                )}`}
              >
                {mod.status === 'ok'
                  ? 'Ổn định'
                  : mod.status === 'warn'
                    ? 'Lưu ý'
                    : mod.status === 'error'
                      ? 'Có lỗi'
                      : 'Chờ'}
              </span>
            </div>
            <p className="text-[11px] font-bold mt-1 truncate">{mod.summary}</p>
            <p className="text-[10px] app-text-muted mt-0.5 truncate">{mod.detail}</p>
            {mod.recentErrorCount > 0 && (
              <p className="text-[10px] font-extrabold text-rose-600 dark:text-rose-300 mt-1">
                {mod.recentErrorCount} lỗi ghi nhận
              </p>
            )}
          </button>
        ))}
      </div>

      {/* Service Start/Stop Lifecycle Collapsible */}
      <div className="app-card-muted p-3.5 rounded-2xl space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold">
            Lịch sử bật / tắt &amp; phục hồi Service nền ({snapshot?.serviceHistory.length || 0})
          </span>
          <button
            type="button"
            onClick={() => setShowServiceHistory((v) => !v)}
            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
          >
            {showServiceHistory ? 'Thu gọn' : 'Xem lịch sử Service'}
          </button>
        </div>
        {showServiceHistory && (
          <div className="max-h-40 overflow-y-auto space-y-1 pt-1 border-t border-white/30">
            {(snapshot?.serviceHistory || []).length === 0 ? (
              <p className="text-[11px] app-text-muted">Chưa có sự kiện bật/tắt Service nào trong bộ đệm.</p>
            ) : (
              snapshot!.serviceHistory.slice(0, 30).map((ev) => (
                <div key={ev.id} className="text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] app-text-muted">
                    {new Date(ev.timestampMs).toLocaleString('vi-VN')}
                  </span>
                  <span className="font-extrabold">{ev.service}</span>
                  <span className="font-bold text-violet-700 dark:text-violet-300">{ev.status}</span>
                  {ev.reason && <span className="text-[10px] app-text-muted truncate">{ev.reason}</span>}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Filters Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Tìm từ khóa lỗi, mã lỗi..."
            className="w-full min-h-[38px] pl-8 pr-3 text-xs app-input"
          />
        </div>
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="w-full min-h-[38px] px-3 text-xs app-input"
          aria-label="Lọc theo module"
        >
          <option value="ALL">Tất cả 18 module</option>
          {ALL_DIAGNOSTIC_MODULES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value)}
          className="w-full min-h-[38px] px-3 text-xs app-input"
          aria-label="Lọc theo mức độ"
        >
          <option value="ALL">Mọi mức độ (Info/Warn/Error)</option>
          <option value="info">Info</option>
          <option value="warn">Warning</option>
          <option value="error">Error</option>
          <option value="critical">Critical</option>
        </select>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="w-full min-h-[38px] px-3 text-xs app-input"
          aria-label="Lọc theo ngày"
        />
      </div>

      {/* Event & Error List */}
      <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
        {filteredLogs.length === 0 ? (
          <div className="app-card-muted p-4 text-center text-xs app-text-muted flex items-center justify-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            <span>Không có lỗi hoặc sự kiện khớp bộ lọc hiện tại.</span>
          </div>
        ) : (
          filteredLogs.slice(0, 120).map((entry) => (
            <div
              key={entry.id}
              onClick={() => setSelectedEntry(entry)}
              className="app-card-muted p-3 rounded-2xl border border-white/50 hover:border-violet-400/70 transition cursor-pointer space-y-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${badgeClassForLevel(
                      entry.level
                    )}`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-xs font-extrabold">{entry.module}</span>
                  <span className="text-[11px] font-mono app-text-muted">· {entry.fn}</span>
                  {entry.errorCode && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900/10 dark:bg-white/15 font-bold">
                      {entry.errorCode}
                    </span>
                  )}
                  {entry.repeatCount > 1 && (
                    <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200">
                      x{entry.repeatCount}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-mono app-text-muted shrink-0">
                  {new Date(entry.timestampMs).toLocaleString('vi-VN')}
                </span>
              </div>
              <p className="text-xs font-semibold break-words">{entry.message}</p>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[10px] app-text-muted">
                  Bấm để xem ngữ cảnh 5–10 sự kiện trước/sau &amp; stack trace
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleCopyText(
                      formatErrorDetailCopyText(entry, snapshot?.logs || []),
                      entry.id,
                      'Đã sao chép chi tiết lỗi!'
                    );
                  }}
                  className="btn-glass-secondary min-h-[28px] px-2.5 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Clipboard className="w-3 h-3" />
                  <span>{copiedId === entry.id ? 'Đã chép ✓' : 'SAO CHÉP CHI TIẾT LỖI'}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Error Detail & Context Events Modal */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-[90] bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-5"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="app-card max-w-2xl w-full max-h-[88dvh] flex flex-col overflow-hidden p-4 sm:p-5 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {selectedEntry.level === 'critical' || selectedEntry.level === 'error' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <h3 className="text-sm sm:text-base font-extrabold truncate">
                    {selectedEntry.module} · {selectedEntry.eventType}
                  </h3>
                </div>
                <p className="text-[11px] font-mono app-text-muted mt-0.5">
                  {new Date(selectedEntry.timestampMs).toLocaleString('vi-VN')} · fn={selectedEntry.fn} ·
                  session={selectedEntry.sessionId} · lặp x{selectedEntry.repeatCount || 1}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="btn-glass-secondary w-9 h-9 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Đóng chi tiết lỗi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
              <div className="app-card-muted p-3 space-y-1.5 text-xs">
                <p className="font-extrabold">Thông điệp chi tiết:</p>
                <p className="font-semibold break-words whitespace-pre-wrap">{selectedEntry.message}</p>
                {(selectedEntry.beforeState || selectedEntry.afterState) && (
                  <p className="text-[11px] font-mono app-text-muted pt-1 border-t border-white/30">
                    Before: {selectedEntry.beforeState || 'N/A'} → After: {selectedEntry.afterState || 'N/A'}
                  </p>
                )}
                {selectedEntry.stack && (
                  <pre className="mt-2 p-2.5 rounded-xl bg-slate-950 text-slate-100 text-[10px] font-mono overflow-x-auto max-h-40">
                    {selectedEntry.stack}
                  </pre>
                )}
              </div>

              {(() => {
                const ctx = getContextEventsAround(selectedEntry.id, snapshot?.logs || [], 6);
                return (
                  <div className="app-card-muted p-3 space-y-2 text-xs">
                    <p className="font-extrabold">Ngữ cảnh 5–10 sự kiện xung quanh lỗi:</p>
                    {ctx.before.length === 0 && ctx.after.length === 0 ? (
                      <p className="text-[11px] app-text-muted">Chưa có thêm sự kiện liền kề.</p>
                    ) : (
                      <div className="space-y-1">
                        {ctx.before.map((b) => (
                          <div key={b.id} className="text-[11px] p-1.5 rounded-lg bg-white/35 dark:bg-white/5">
                            <span className="font-mono text-[10px] app-text-muted">
                              [{new Date(b.timestampMs).toLocaleTimeString('vi-VN')}]
                            </span>{' '}
                            <strong>{b.module}</strong> ({b.eventType}): {b.message}
                          </div>
                        ))}
                        <div className="text-[11px] p-1.5 rounded-lg bg-rose-500/20 border border-rose-400/60 font-bold">
                          ▶ [SỰ KIỆN ĐANG XEM] {selectedEntry.module}: {selectedEntry.message}
                        </div>
                        {ctx.after.map((a) => (
                          <div key={a.id} className="text-[11px] p-1.5 rounded-lg bg-white/35 dark:bg-white/5">
                            <span className="font-mono text-[10px] app-text-muted">
                              [{new Date(a.timestampMs).toLocaleTimeString('vi-VN')}]
                            </span>{' '}
                            <strong>{a.module}</strong> ({a.eventType}): {a.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-white/30">
              <button
                type="button"
                onClick={() =>
                  void handleCopyText(
                    formatErrorDetailCopyText(selectedEntry, snapshot?.logs || []),
                    selectedEntry.id,
                    'Đã sao chép toàn bộ ngữ cảnh lỗi!'
                  )
                }
                className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Clipboard className="w-3.5 h-3.5" />
                <span>SAO CHÉP CHI TIẾT LỖI</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedEntry(null)}
                className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
