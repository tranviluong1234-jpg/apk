import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  CalendarPlus,
  Clock,
  Eye,
  Moon,
  Search,
  ShoppingBag,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { AppSettings, NotificationLogEntry } from '../types/app';
import {
  PROACTIVE_GROUP_LABELS,
  ProactiveNotifGroup,
  ProactiveNotifStatus,
  ProactiveNotifSuggestion,
} from '../services/proactiveNotificationAssistant';
import { registerBackModalHandler } from '../utils/backNavigation';
import { formatVND } from '../utils/format';
import { Icon3D } from './Icon3D';
import { LiquidCheckbox, LiquidToggle } from './LiquidControls';

interface TabHistoryProps {
  logs: NotificationLogEntry[];
  retentionMonths: 1 | 2 | 3;
  onChangeRetentionMonths: (months: 1 | 2 | 3) => void;
  onClearAllHistory: () => void;
  onReplayLog: (entry: NotificationLogEntry) => void;
  onOpenNotificationsTab?: () => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  proactiveSuggestions: ProactiveNotifSuggestion[];
  onCreateOrderFromSuggestion: (suggestion: ProactiveNotifSuggestion) => void;
  onSaveReminderFromSuggestion: (suggestion: ProactiveNotifSuggestion) => void;
  onDeferSuggestion: (suggestionId: string) => void;
  onDismissSuggestion: (suggestionId: string) => void;
  onReplaySuggestionPrompt: (suggestion: ProactiveNotifSuggestion) => void;
  onClearProactiveSuggestions: () => void;
}

const PROACTIVE_GROUP_ORDER: ProactiveNotifGroup[] = [
  'bank_transfer',
  'deposit_debt',
  'customer_inquiry',
  'delivery_warranty',
];

const STATUS_LABELS: Record<ProactiveNotifStatus, string> = {
  pending: 'Chờ xác nhận',
  saved_for_later: 'Đã lưu cần làm sau',
  deferred: 'Hẹn nhắc lại sau',
  ordered: 'Đã mở tạo đơn',
  reminded: 'Đã lưu khách & nhắc lịch',
  dismissed: 'Đã bỏ qua',
};

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => h);

export const TabHistory: React.FC<TabHistoryProps> = ({
  logs,
  retentionMonths,
  onChangeRetentionMonths,
  onClearAllHistory,
  onReplayLog,
  onOpenNotificationsTab,
  settings,
  onUpdateSettings,
  proactiveSuggestions,
  onCreateOrderFromSuggestion,
  onSaveReminderFromSuggestion,
  onDeferSuggestion,
  onDismissSuggestion,
  onReplaySuggestionPrompt,
  onClearProactiveSuggestions,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [viewingSuggestion, setViewingSuggestion] =
    useState<ProactiveNotifSuggestion | null>(null);
  const [suggestionFilter, setSuggestionFilter] = useState<'active' | 'all'>('active');

  useEffect(() => {
    if (!confirmClearOpen) return;
    return registerBackModalHandler('history-clear-confirm', () => {
      setConfirmClearOpen(false);
      return true;
    });
  }, [confirmClearOpen]);

  useEffect(() => {
    if (!viewingSuggestion) return;
    return registerBackModalHandler('history-proactive-original-modal', () => {
      setViewingSuggestion(null);
      return true;
    });
  }, [viewingSuggestion]);

  const proactiveEnabled = settings.proactiveNotifAssistantEnabled !== false;
  const groupToggles = settings.proactiveNotifGroups || {
    bank_transfer: true,
    deposit_debt: true,
    customer_inquiry: true,
    delivery_warranty: true,
  };
  const quietEnabled = Boolean(settings.proactiveQuietHoursEnabled);
  const quietStart =
    typeof settings.proactiveQuietStartHour === 'number'
      ? settings.proactiveQuietStartHour
      : 22;
  const quietEnd =
    typeof settings.proactiveQuietEndHour === 'number'
      ? settings.proactiveQuietEndHour
      : 7;

  const toggleProactiveGroup = (group: ProactiveNotifGroup) => {
    onUpdateSettings({
      proactiveNotifGroups: {
        ...groupToggles,
        [group]: !groupToggles[group],
      },
    });
  };

  const visibleSuggestions = useMemo(() => {
    const sorted = [...proactiveSuggestions].sort(
      (a, b) => b.timestampMs - a.timestampMs
    );
    if (suggestionFilter === 'active') {
      return sorted.filter(
        (s) => s.status === 'pending' || s.status === 'saved_for_later' || s.status === 'deferred'
      );
    }
    return sorted;
  }, [proactiveSuggestions, suggestionFilter]);

  const pendingCount = useMemo(
    () =>
      proactiveSuggestions.filter(
        (s) => s.status === 'pending' || s.status === 'saved_for_later' || s.status === 'deferred'
      ).length,
    [proactiveSuggestions]
  );

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (entry) =>
        entry.appName.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        entry.logLine.toLowerCase().includes(q) ||
        (entry.sender && entry.sender.toLowerCase().includes(q)) ||
        (entry.message && entry.message.toLowerCase().includes(q))
    );
  }, [logs, searchQuery]);

  const retentionOptions: Array<1 | 2 | 3> = [1, 2, 3];

  return (
    <div className="space-y-6 pb-4">
      {/* Section XII: Proactive Notification Detection & Voice Prompting */}
      <div className="app-card p-4 sm:p-5 space-y-4">
        <div className="flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-white/50 flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5 text-indigo-600 dark:text-indigo-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold leading-snug">
                Trợ lý chủ động phát hiện thông báo ({pendingCount} chờ xử lý)
              </h2>
              <p className="text-xs app-text-muted leading-relaxed">
                Phân tích thông báo mới từ Zalo, Messenger, SMS, ACB để hỏi bằng giọng nói và gợi ý lên đơn hoặc lưu nhắc nhở — luôn chờ anh xác nhận.
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1 shrink-0">
            <LiquidToggle
              checked={proactiveEnabled}
              onChange={() =>
                onUpdateSettings({
                  proactiveNotifAssistantEnabled: !proactiveEnabled,
                })
              }
              ariaLabel="Bật tắt trợ lý chủ động phát hiện thông báo"
            />
            <span className="text-[11px] font-bold app-text-muted">
              {proactiveEnabled ? 'Đang bật' : 'Đang tắt'}
            </span>
          </div>
        </div>

        {/* 4 Group Toggles + Quiet Hours */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-7 app-card-muted p-3.5 space-y-2.5">
            <p className="text-xs font-extrabold">
              Nhóm thông báo công việc cần chủ động hỏi:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PROACTIVE_GROUP_ORDER.map((group) => (
                <LiquidCheckbox
                  key={group}
                  checked={groupToggles[group] !== false}
                  onChange={() => toggleProactiveGroup(group)}
                  label={PROACTIVE_GROUP_LABELS[group]}
                />
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 app-card-muted p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Moon className="w-4 h-4 text-purple-600 dark:text-purple-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold">Giờ yên tĩnh</p>
                  <p className="text-[11px] app-text-muted">
                    Tạm không phát giọng hỏi, vẫn lưu gợi ý chờ
                  </p>
                </div>
              </div>
              <LiquidToggle
                checked={quietEnabled}
                onChange={() =>
                  onUpdateSettings({ proactiveQuietHoursEnabled: !quietEnabled })
                }
                ariaLabel="Bật tắt giờ yên tĩnh"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 font-bold">
                <span>Từ</span>
                <select
                  value={quietStart}
                  onChange={(e) =>
                    onUpdateSettings({
                      proactiveQuietStartHour: Number(e.target.value),
                    })
                  }
                  disabled={!quietEnabled}
                  className="app-input min-h-[38px] px-2.5 text-xs font-mono disabled:opacity-50"
                >
                  {HOUR_OPTIONS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 font-bold">
                <span>Đến</span>
                <select
                  value={quietEnd}
                  onChange={(e) =>
                    onUpdateSettings({
                      proactiveQuietEndHour: Number(e.target.value),
                    })
                  }
                  disabled={!quietEnabled}
                  className="app-input min-h-[38px] px-2.5 text-xs font-mono disabled:opacity-50"
                >
                  {HOUR_OPTIONS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>

        {/* Proactive Suggestions Feed */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSuggestionFilter('active')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold cursor-pointer ${
                  suggestionFilter === 'active'
                    ? 'btn-glass-3d'
                    : 'btn-glass-secondary opacity-75'
                }`}
              >
                Chờ xử lý ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setSuggestionFilter('all')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold cursor-pointer ${
                  suggestionFilter === 'all'
                    ? 'btn-glass-3d'
                    : 'btn-glass-secondary opacity-75'
                }`}
              >
                Tất cả gợi ý ({proactiveSuggestions.length})
              </button>
            </div>

            {proactiveSuggestions.length > 0 && (
              <button
                type="button"
                onClick={onClearProactiveSuggestions}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-600 dark:text-rose-300 cursor-pointer"
              >
                Dọn danh sách gợi ý
              </button>
            )}
          </div>

          {visibleSuggestions.length === 0 ? (
            <div className="app-card-muted p-4 text-center space-y-1">
              <p className="text-xs sm:text-sm font-bold">
                {proactiveSuggestions.length === 0
                  ? 'Chưa có gợi ý công việc nào từ thông báo mới.'
                  : 'Không còn gợi ý nào đang chờ xử lý.'}
              </p>
              <p className="text-[11px] app-text-muted">
                Khi có thông báo ngân hàng, đặt cọc, khách hỏi giá hoặc giao/sửa máy, gợi ý sẽ lưu tại đây để anh thao tác một chạm.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSuggestions.map((sug) => {
                const timeLabel = new Date(sug.timestampMs).toLocaleString(
                  'vi-VN',
                  {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  }
                );
                return (
                  <div
                    key={sug.id}
                    className="app-card-muted p-3.5 sm:p-4 space-y-3 border border-white/45"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] app-text-muted font-semibold">
                          <span className="font-extrabold text-indigo-700 dark:text-indigo-300">
                            {sug.appName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-extrabold ${
                              sug.paymentVerified
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : sug.sourceType === 'zalo'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {sug.paymentVerified
                              ? 'Ngân hàng đã xác nhận tiền vào'
                              : sug.sourceType === 'zalo'
                                ? 'Tin Zalo — Chưa xác nhận CK ngân hàng'
                                : PROACTIVE_GROUP_LABELS[sug.group]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{timeLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-extrabold ${
                              sug.status === 'ordered' || sug.status === 'reminded'
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : sug.status === 'dismissed'
                                  ? 'text-slate-500'
                                  : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {STATUS_LABELS[sug.status]}
                          </span>
                        </div>
                        <p className="text-sm font-extrabold break-words">
                          {sug.shortSummary}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => onReplaySuggestionPrompt(sug)}
                        className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <Volume2 className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                        <span>Nghe câu hỏi</span>
                      </button>
                    </div>

                    <p className="text-xs leading-relaxed bg-white/35 dark:bg-slate-900/35 rounded-xl p-2.5 border border-white/40">
                      “{sug.speechPrompt}”
                    </p>

                    {(sug.extracted.customerName ||
                      sug.extracted.amount ||
                      sug.extracted.productName ||
                      sug.deferReason) && (
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] app-text-muted">
                        {sug.extracted.customerName && (
                          <span>
                            Khách:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {sug.extracted.customerName}
                            </strong>
                          </span>
                        )}
                        {sug.extracted.phone && (
                          <span className="font-mono">{sug.extracted.phone}</span>
                        )}
                        {typeof sug.extracted.amount === 'number' &&
                          sug.extracted.amount > 0 && (
                            <span>
                              Số tiền:{' '}
                              <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                                {formatVND(sug.extracted.amount)}
                              </strong>
                            </span>
                          )}
                        {sug.extracted.productName && (
                          <span>
                            Sản phẩm:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {sug.extracted.productName}
                            </strong>
                          </span>
                        )}
                        {sug.deferReason && (
                          <span>Ghi chú phát âm: {sug.deferReason}</span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onCreateOrderFromSuggestion(sug)}
                        className="btn-glass-3d min-h-[42px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShoppingBag className="w-4 h-4" />
                        <span>CÓ — Tạo đơn</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onSaveReminderFromSuggestion(sug)}
                        className="btn-glass-secondary min-h-[42px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                      >
                        <CalendarPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-300" />
                        <span>LƯU VÀO LỊCH SỬ</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setViewingSuggestion(sug)}
                        className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                        <span>Xem thông báo gốc</span>
                      </button>

                      {sug.status !== 'deferred' && (
                        <button
                          type="button"
                          onClick={() => onDeferSuggestion(sug.id)}
                          className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Để em nhắc lại sau
                        </button>
                      )}

                      {sug.status !== 'dismissed' && (
                        <button
                          type="button"
                          onClick={() => onDismissSuggestion(sug.id)}
                          className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          Bỏ qua
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Header + Retention Control */}
      <div className="app-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Icon3D name="history" size={48} className="w-11 h-11 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold truncate">
                Lịch sử Đọc Thông Báo ({logs.length})
              </h2>
              <p className="text-xs app-text-muted">
                Lưu toàn bộ nhật ký thông báo đã nhận &amp; đã đọc theo thời hạn tự dọn.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenNotificationsTab && (
              <button
                type="button"
                onClick={onOpenNotificationsTab}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold cursor-pointer"
              >
                ← Thông báo mới
              </button>
            )}
            <button
              type="button"
              disabled={logs.length === 0}
              onClick={() => setConfirmClearOpen(true)}
              className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-extrabold text-rose-600 dark:text-rose-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Trash2 className="w-4 h-4" />
              <span>Xóa tất cả lịch sử</span>
            </button>
          </div>
        </div>

        {/* Retention 1 / 2 / 3 months selector + search bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="app-card-muted p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold">
              <Clock className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
              <span>Tự lưu lịch sử trong:</span>
            </div>
            <div className="flex items-center gap-1.5">
              {retentionOptions.map((m) => {
                const active = retentionMonths === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeRetentionMonths(m)}
                    className={`min-h-[34px] px-3 rounded-xl text-xs font-extrabold cursor-pointer transition-all ${
                      active
                        ? 'btn-glass-3d ring-2 ring-white/80'
                        : 'btn-glass-secondary opacity-75 hover:opacity-100'
                    }`}
                  >
                    {m} tháng
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative flex items-center">
            <Search className="w-4 h-4 absolute left-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên ứng dụng, người gửi hoặc nội dung..."
              className="app-input w-full min-h-[44px] pl-10 pr-3 text-xs sm:text-sm"
            />
          </div>
        </div>
      </div>

      {/* History List */}
      <div className="app-card p-4 sm:p-5 space-y-3">
        {filteredLogs.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Icon3D name="history" size={48} className="mx-auto opacity-80" />
            <p className="text-sm font-extrabold">
              {logs.length === 0
                ? 'Chưa có lịch sử đọc thông báo nào.'
                : 'Không tìm thấy lịch sử khớp từ khóa.'}
            </p>
            <p className="text-xs app-text-muted">
              Các thông báo mới khi đến hoặc khi bấm Đọc thành tiếng / Đánh dấu đã đọc sẽ được lưu tại đây tối đa {retentionMonths} tháng.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredLogs.map((entry, idx) => {
              const dateLabel = entry.timestampMs
                ? new Date(entry.timestampMs).toLocaleString('vi-VN', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : entry.time;
              return (
                <div
                  key={`${entry.id}-${idx}`}
                  className="app-card-muted p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs app-text-muted">
                      <span className="font-extrabold text-sky-700 dark:text-sky-300">
                        {entry.appName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{dateLabel}</span>
                      {entry.readAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                            Đã đọc
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-bold break-words">
                      {entry.content}
                    </p>
                    <p className="text-[11px] font-mono app-text-muted break-words">
                      {entry.logLine}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onReplayLog(entry)}
                    className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer self-start sm:self-center"
                  >
                    <Volume2 className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                    <span>Đọc lại</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Original Notification Content Modal */}
      {viewingSuggestion && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-md w-full p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
                  {viewingSuggestion.appName} · {PROACTIVE_GROUP_LABELS[viewingSuggestion.group]}
                </p>
                <h3 className="text-base font-extrabold break-words">
                  {viewingSuggestion.sender}
                </h3>
                <p className="text-[11px] font-mono app-text-muted">
                  {new Date(viewingSuggestion.timestampMs).toLocaleString('vi-VN')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingSuggestion(null)}
                aria-label="Đóng xem thông báo gốc"
                className="btn-glass-secondary w-9 h-9 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="app-card-muted p-3.5 space-y-1.5 text-xs leading-relaxed">
              <p className="font-bold app-text-muted">Nội dung gốc nhận được:</p>
              <p className="text-sm font-semibold break-words whitespace-pre-wrap">
                {viewingSuggestion.rawMessage}
              </p>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const s = viewingSuggestion;
                  setViewingSuggestion(null);
                  onSaveReminderFromSuggestion(s);
                }}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Lưu khách &amp; Nhắc nhở
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = viewingSuggestion;
                  setViewingSuggestion(null);
                  onCreateOrderFromSuggestion(s);
                }}
                className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Tạo đơn hàng ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Clear All History */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <Icon3D name="history" size={36} />
              <h3 className="text-base font-extrabold">Xác nhận xóa lịch sử?</h3>
            </div>
            <p className="text-xs app-text-muted leading-relaxed">
              Thao tác này sẽ xóa toàn bộ {logs.length} mục lịch sử đọc thông báo đã lưu trên thiết bị và không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="btn-glass-secondary min-h-[40px] px-4 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearAllHistory();
                  setConfirmClearOpen(false);
                }}
                className="min-h-[40px] px-4 rounded-2xl bg-rose-600 text-white text-xs font-extrabold shadow-md hover:bg-rose-700 cursor-pointer"
              >
                Xóa tất cả
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
