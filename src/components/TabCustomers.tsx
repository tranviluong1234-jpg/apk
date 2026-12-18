import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarReminderRecord, Customer, GoogleUserProfile, Order } from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  formatVND,
  normalizeVietnameseAddressTitle,
  normalizeVietnamesePersonNameUpper,
  normalizeVNPhone,
} from '../utils/format';
import { buildGoogleCalendarPrefillUrl } from '../services/googleCalendar';
import { showFloatingToast } from '../services/toastBus';
import { nativeCallPhone, nativeOpenZalo, sanitizePhoneForDial } from '../utils/capacitorBridge';
import { Icon3D } from './Icon3D';
import { OsmMapModal } from './OsmMapModal';

export interface CustomerCalendarSyncActionResult {
  ok: boolean;
  authRequired?: boolean;
  syncedCount: number;
  needsConfirmCount: number;
  message: string;
}

interface TabCustomersProps {
  customers: Customer[];
  isActive?: boolean;
  orders: Order[];
  calendarReminders: CalendarReminderRecord[];
  googleProfile: GoogleUserProfile | null;
  hasGoogleAccessToken: boolean;
  shopAddress?: string;
  shopLat?: number;
  shopLon?: number;
  shopAddressConfigured?: boolean;
  onOpenShopSettings?: () => void;
  onOrderForCustomer: (customer: Customer) => void;
  onEditOrder?: (order: Order) => void;
  onSpeakAction: (text: string) => void;
  onSyncCustomerCalendar: (
    customer: Customer,
    options?: { allowPatchExisting?: boolean }
  ) => Promise<CustomerCalendarSyncActionResult>;
  onSignInAndSyncCustomer: (customer: Customer) => Promise<CustomerCalendarSyncActionResult>;
  onSyncSingleReminder: (
    reminder: CalendarReminderRecord,
    allowPatchExisting?: boolean
  ) => Promise<{ ok: boolean; authRequired?: boolean; message: string }>;
}

function doesRecordBelongToCustomer(
  rec: { phone?: string; customerName: string },
  customer: Customer
): boolean {
  const cPhone = normalizeVNPhone(customer.phone || '');
  const rPhone = normalizeVNPhone(rec.phone || '');
  if (cPhone && rPhone && cPhone === rPhone) return true;
  return stripAccentsLower(rec.customerName) === stripAccentsLower(customer.name);
}

const GoogleLogoSvg: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const TabCustomers: React.FC<TabCustomersProps> = ({
  customers,
  isActive = true,
  orders,
  calendarReminders,
  googleProfile,
  hasGoogleAccessToken,
  shopAddress,
  shopLat,
  shopLon,
  shopAddressConfigured = false,
  onOpenShopSettings,
  onOrderForCustomer,
  onEditOrder,
  onSpeakAction,
  onSyncCustomerCalendar,
  onSignInAndSyncCustomer,
  onSyncSingleReminder,
}) => {
  const [search, setSearch] = useState('');
  const [mapTarget, setMapTarget] = useState<Customer | null>(null);
  const [calendarTarget, setCalendarTarget] = useState<Customer | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string>('');
  const [confirmPatchPending, setConfirmPatchPending] = useState(false);

  useEffect(() => {
    if (!calendarTarget) return;
    return registerBackModalHandler('customers-calendar-modal', () => {
      setCalendarTarget(null);
      return true;
    });
  }, [calendarTarget]);

  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.phone.includes(search) ||
      c.lastProduct.toLowerCase().includes(search.toLowerCase())
  );

  const customerReminders = useMemo(() => {
    if (!calendarTarget) return [];
    const matchingOrderIds = new Set(
      orders
        .filter((o) => doesRecordBelongToCustomer(o, calendarTarget))
        .map((o) => o.id)
    );
    return calendarReminders
      .filter(
        (r) =>
          matchingOrderIds.has(r.orderId) ||
          doesRecordBelongToCustomer(r, calendarTarget)
      )
      .sort((a, b) => {
        if (a.targetDateIso !== b.targetDateIso) {
          return a.targetDateIso.localeCompare(b.targetDateIso);
        }
        return a.type === 'delivery' ? -1 : 1;
      });
  }, [calendarTarget, calendarReminders, orders]);

  const customerOrdersWithoutWarranty = useMemo(() => {
    if (!calendarTarget) return [];
    return orders.filter(
      (o) =>
        doesRecordBelongToCustomer(o, calendarTarget) &&
        !o.warranty?.trim() &&
        !o.notes?.toLowerCase().includes('bảo hành')
    );
  }, [calendarTarget, orders]);

  const openCalendarModalForCustomer = (customer: Customer) => {
    setCalendarTarget(customer);
    setSyncFeedback('');
    setConfirmPatchPending(false);
    onSpeakAction(`Đang mở lịch giao máy và bảo hành của ${customer.name}`);
  };

  const handleSyncAllClick = async (allowPatchExisting = false) => {
    if (!calendarTarget || syncBusy) return;
    setSyncBusy(true);
    setSyncFeedback('');
    try {
      const res = await onSyncCustomerCalendar(calendarTarget, { allowPatchExisting });
      setSyncFeedback(res.message);
      if (res.needsConfirmCount > 0 && !allowPatchExisting) {
        setConfirmPatchPending(true);
      } else {
        setConfirmPatchPending(false);
      }
      if (res.ok && res.syncedCount > 0) {
        onSpeakAction(res.message);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSignInAndSyncClick = async () => {
    if (!calendarTarget || syncBusy) return;
    setSyncBusy(true);
    setSyncFeedback('');
    try {
      const res = await onSignInAndSyncCustomer(calendarTarget);
      setSyncFeedback(res.message);
      if (res.needsConfirmCount > 0) {
        setConfirmPatchPending(true);
      }
      if (res.ok) {
        onSpeakAction(res.message);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const pendingEditUpdatesCount = customerReminders.filter(
    (r) => Boolean(r.googleEventId) && r.syncStatus !== 'synced'
  ).length;
  const newUnsyncedCount = customerReminders.filter(
    (r) => !r.googleEventId && r.syncStatus !== 'synced'
  ).length;

  return (
    <div className="space-y-5">
      <div className="app-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Icon3D name="customers" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">Khách hàng tự động lưu ({customers.length})</h2>
            <p className="text-xs app-text-muted mt-0.5">
              Bấm Zalo để mở thẳng cuộc trò chuyện, bấm Lịch để xem &amp; đồng bộ ngày giao máy, bảo hành lên Google Lịch.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-72">
          <Icon3D name="search" size={36} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, SĐT, máy..."
            className="w-full min-h-[44px] px-4 text-sm app-input"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="app-card p-12 text-center space-y-2">
          <Icon3D name="customers" size={48} />
          <p className="text-sm app-text-muted">Chưa có khách hàng khớp tìm kiếm.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((customer) => {
            const matchingForCard = calendarReminders.filter((r) =>
              doesRecordBelongToCustomer(r, customer)
            );
            const allSynced =
              matchingForCard.length > 0 &&
              matchingForCard.every((r) => r.syncStatus === 'synced');
            const hasWarrantyEvent = matchingForCard.some((r) => r.type === 'warranty');
            const customerOrders = orders.filter((o) => doesRecordBelongToCustomer(o, customer));
            const latestOrderWithPhoto = customerOrders.find((o) => Boolean(o.productImage));
            const customerPhoto = latestOrderWithPhoto?.productImage;

            const hasDebt = customer.totalDebt > 0;
            const displayName = normalizeVietnamesePersonNameUpper(customer.name) || customer.name;
            const displayAddress = customer.address
              ? normalizeVietnameseAddressTitle(customer.address)
              : '';

            return (
              <div
                key={customer.id}
                className={`app-card app-card-interactive p-4 sm:p-5 space-y-3.5 ${
                  hasDebt
                    ? 'border-2 border-rose-500 ring-2 ring-rose-500/25 bg-rose-500/[0.06]'
                    : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-16 h-24 rounded-xl overflow-hidden shrink-0 bg-white/45 dark:bg-slate-800/60 border border-white/75 flex items-center justify-center shadow-sm">
                    {customerPhoto ? (
                      <img
                        src={customerPhoto}
                        alt={customer.lastProduct || displayName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Icon3D name="customers" size={34} />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] app-text-muted font-semibold">
                          <span className="truncate">
                            {customer.orderCount} đơn · #{customer.lastOrderCode}
                          </span>
                          {hasDebt && (
                            <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black shrink-0">
                              CÒN NỢ
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm sm:text-base font-extrabold mt-0.5 truncate">
                          {displayName}
                        </h3>
                        <p className="text-xs sm:text-sm font-mono tabular-nums app-text-muted">
                          {customer.phone}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[11px] app-text-muted">Tổng mua</p>
                        <p className="text-sm font-extrabold font-mono tabular-nums whitespace-nowrap">
                          {formatVND(customer.totalSpent)}
                        </p>
                        {hasDebt && (
                          <p className="text-xs font-mono tabular-nums text-rose-600 dark:text-rose-400 font-extrabold whitespace-nowrap">
                            Nợ: {formatVND(customer.totalDebt)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="app-card-muted px-3 py-2 text-xs space-y-0.5">
                      <p className="font-bold truncate">Máy: {customer.lastProduct}</p>
                      <p className="app-text-muted text-[11px] line-clamp-1">
                        {new Date(customer.lastOrderDate).toLocaleDateString('vi-VN')}
                        {displayAddress ? ` · ${displayAddress}` : ''}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSpeakAction(`Đang mở Zalo của ${customer.name}`);
                      nativeOpenZalo(customer.phone);
                    }}
                    className="btn-glass-3d min-h-[42px] px-3.5 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Icon3D name="zalo" size={28} />
                    <span>Zalo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const dial = sanitizePhoneForDial(customer.phone);
                      if (!dial) {
                        showFloatingToast({
                          severity: 'warning',
                          title: 'Chưa có số điện thoại hợp lệ',
                          message: `Khách "${customer.name}" chưa có số điện thoại hợp lệ để gọi.`,
                        });
                        onSpeakAction(`Khách ${customer.name} chưa có số điện thoại hợp lệ`);
                        return;
                      }
                      onSpeakAction(`Đang gọi ${customer.name}`);
                      void nativeCallPhone(dial, customer.name);
                    }}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Icon3D name="phone" size={28} />
                    <span>Gọi</span>
                  </button>

                  {customer.address && (
                    <button
                      type="button"
                      onClick={() => {
                        onSpeakAction(`Đang mở bản đồ chỉ đường tới ${customer.name}`);
                        setMapTarget(customer);
                      }}
                      className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Icon3D name="address" size={28} />
                      <span>GMap</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openCalendarModalForCustomer(customer)}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    title={
                      hasWarrantyEvent
                        ? 'Xem lịch giao máy & bảo hành'
                        : 'Xem lịch giao máy & đồng bộ Google Lịch'
                    }
                  >
                    <Icon3D name="calendar" size={28} />
                    <span>
                      Lịch{matchingForCard.length > 0 ? ` (${matchingForCard.length})` : ''}
                    </span>
                    {matchingForCard.length > 0 && (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          allSynced ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOrderForCustomer(customer)}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ml-auto"
                  >
                    <Icon3D name="orders" size={28} />
                    <span>Bán thêm</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <OsmMapModal
        isOpen={Boolean(mapTarget)}
        isActive={isActive}
        destinationAddress={mapTarget?.address || ''}
        destinationLabel={mapTarget?.name || 'Khách hàng'}
        customerPhone={mapTarget?.phone}
        shopAddress={shopAddress}
        shopLat={shopLat}
        shopLon={shopLon}
        shopAddressConfigured={shopAddressConfigured}
        onOpenShopSettings={() => {
          setMapTarget(null);
          onOpenShopSettings?.();
        }}
        onClose={() => setMapTarget(null)}
        onSpeakAction={onSpeakAction}
      />

      {calendarTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] bg-slate-900/55 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5"
            onClick={() => setCalendarTarget(null)}
          >
            <div
              className="app-card max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="p-4 sm:p-5 border-b border-white/30 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Icon3D name="calendar" size={36} />
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold truncate">
                      Lịch Giao Máy &amp; Bảo Hành
                    </h3>
                    <p className="text-xs app-text-muted truncate">
                      {calendarTarget.name} · {calendarTarget.phone}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCalendarTarget(null)}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer shrink-0"
                >
                  Đóng
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                {/* Google Connection & Sync Controls */}
                <div className="app-card-muted p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold">
                      {hasGoogleAccessToken
                        ? `Google Lịch: ${googleProfile?.email || 'Đã kết nối'}`
                        : googleProfile
                          ? `Phiên Google (${googleProfile.email}) cần cấp lại quyền đồng bộ`
                          : 'Chưa đăng nhập Google Lịch'}
                    </span>
                    <span
                      className={`font-extrabold ${
                        customerReminders.length > 0 &&
                        customerReminders.every((r) => r.syncStatus === 'synced')
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {customerReminders.filter((r) => r.syncStatus === 'synced').length}/
                      {customerReminders.length} đã đồng bộ
                    </span>
                  </div>

                  {!hasGoogleAccessToken ? (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={handleSignInAndSyncClick}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-white text-[#1f1f1f] border border-[#747775] hover:bg-slate-50 active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 text-sm font-bold shadow-sm cursor-pointer disabled:opacity-60"
                    >
                      <GoogleLogoSvg />
                      <span>
                        {syncBusy
                          ? 'Đang đăng nhập & đồng bộ...'
                          : 'Đăng nhập Google & Đồng bộ lịch ngay'}
                      </span>
                    </button>
                  ) : (
                    customerReminders.some((r) => r.syncStatus !== 'synced') && (
                      <button
                        type="button"
                        disabled={syncBusy}
                        onClick={() => handleSyncAllClick(false)}
                        className="btn-glass-3d w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <Icon3D name="calendar" size={28} />
                        <span>
                          {syncBusy
                            ? 'Đang đồng bộ lên Google Lịch...'
                            : newUnsyncedCount > 0
                              ? `Đồng bộ ${newUnsyncedCount} sự kiện lên Google Lịch`
                              : 'Kiểm tra & đồng bộ Google Lịch'}
                        </span>
                      </button>
                    )
                  )}

                  {(confirmPatchPending || pendingEditUpdatesCount > 0) && hasGoogleAccessToken && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/50 space-y-2 text-xs">
                      <p className="font-bold text-amber-950 dark:text-amber-100">
                        Có {pendingEditUpdatesCount} sự kiện đã đồng bộ trước đó vừa thay đổi ngày hoặc thông tin khi sửa đơn. Anh có muốn cập nhật lại trên Google Lịch không?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={syncBusy}
                          onClick={() => handleSyncAllClick(true)}
                          className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
                        >
                          Xác nhận cập nhật Google Lịch
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPatchPending(false)}
                          className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Để sau
                        </button>
                      </div>
                    </div>
                  )}

                  {syncFeedback && (
                    <p className="text-xs font-bold text-purple-800 dark:text-purple-200 leading-relaxed">
                      {syncFeedback}
                    </p>
                  )}
                </div>

                {/* Reminders List */}
                {customerReminders.length === 0 ? (
                  <div className="app-card-muted p-6 text-center space-y-2">
                    <p className="text-sm font-bold">Chưa có lịch hẹn nào cho khách này</p>
                    <p className="text-xs app-text-muted">
                      Khi anh tạo hoặc cập nhật đơn hàng, lịch ngày giao máy và ngày bảo hành sẽ tự động được lưu tại đây.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {customerReminders.map((rem) => {
                      const isWarranty = rem.type === 'warranty';
                      const prefillUrl = rem.googleEventUrl || buildGoogleCalendarPrefillUrl(rem);
                      return (
                        <div key={rem.id} className="app-card-muted p-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 text-xs font-extrabold">
                                <span
                                  className={
                                    isWarranty
                                      ? 'text-purple-700 dark:text-purple-300'
                                      : 'text-sky-700 dark:text-sky-300'
                                  }
                                >
                                  {isWarranty ? '🛡️ Ngày bảo hành' : '🚚 Ngày giao máy'}
                                </span>
                                <span className="app-text-muted font-mono">#{rem.orderCode}</span>
                              </div>
                              <p className="text-sm font-extrabold truncate">{rem.productName}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-sm font-mono font-extrabold text-purple-700 dark:text-purple-300">
                                {rem.targetDateDisplay}
                              </p>
                              <p
                                className={`text-[11px] font-bold ${
                                  rem.syncStatus === 'synced'
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : rem.syncStatus === 'error'
                                      ? 'text-rose-600 dark:text-rose-300'
                                      : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {rem.syncStatus === 'synced'
                                  ? 'Đã đồng bộ Google Lịch ✓'
                                  : rem.syncStatus === 'error'
                                    ? 'Lỗi đồng bộ'
                                    : 'Đã lưu · Chờ đồng bộ'}
                              </p>
                            </div>
                          </div>

                          {rem.lastError && rem.syncStatus !== 'synced' && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                              {rem.lastError}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {rem.syncStatus !== 'synced' && hasGoogleAccessToken && (
                              <button
                                type="button"
                                disabled={syncBusy}
                                onClick={async () => {
                                  setSyncBusy(true);
                                  try {
                                    const res = await onSyncSingleReminder(
                                      rem,
                                      Boolean(rem.googleEventId)
                                    );
                                    setSyncFeedback(res.message);
                                    if (res.ok) onSpeakAction(res.message);
                                  } finally {
                                    setSyncBusy(false);
                                  }
                                }}
                                className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                              >
                                {rem.googleEventId ? 'Cập nhật Google Lịch' : 'Đồng bộ ngay'}
                              </button>
                            )}

                            <a
                              href={prefillUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <Icon3D name="calendar" size={28} />
                              <span>
                                {rem.syncStatus === 'synced'
                                  ? 'Xem trên Google Lịch'
                                  : 'Mở nhanh Google Lịch'}
                              </span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Helpful prompt if customer has an order missing warranty */}
                {customerOrdersWithoutWarranty.length > 0 && onEditOrder && (
                  <div className="app-card-muted p-3.5 space-y-2 border border-dashed border-purple-400/50">
                    <p className="text-xs font-bold">
                      Đơn chưa điền ngày/thời hạn bảo hành:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {customerOrdersWithoutWarranty.map((ord) => (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => {
                            setCalendarTarget(null);
                            onEditOrder(ord);
                          }}
                          className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Sửa #{ord.orderCode} để thêm bảo hành
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
