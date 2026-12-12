import React from 'react';
import {
  Customer,
  InventoryItem,
  NotificationLogEntry,
  Order,
  TabId,
  ThemeId,
  WeatherState,
} from '../types/app';
import { formatVND } from '../utils/format';
import { nativeOpenZalo } from '../utils/capacitorBridge';
import { Icon3D } from './Icon3D';
import { OrderActionBubble, useLongPressOrder } from './OrderActionBubble';

interface TabOverviewProps {
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  weather: WeatherState | null;
  weatherLoading: boolean;
  theme?: ThemeId;
  notificationLogs?: NotificationLogEntry[];
  onReplayLastNotificationTenTimes?: () => void;
  onRefreshWeather: () => void;
  onNavigateTab: (tab: TabId) => void;
  onPreviewOrder: (order: Order) => void;
  onEditOrder?: (order: Order) => void;
  onDeleteOrder?: (orderId: string) => void;
  onSpeakAction: (text: string) => void;
}

export const TabOverview: React.FC<TabOverviewProps> = ({
  orders,
  customers,
  inventory,
  weather,
  weatherLoading,
  theme = 'liquid',
  notificationLogs = [],
  onReplayLastNotificationTenTimes,
  onRefreshWeather,
  onNavigateTab,
  onPreviewOrder,
  onEditOrder,
  onDeleteOrder,
  onSpeakAction,
}) => {
  const { pressingOrderId, bubbleAnchor, closeBubble, getCardHandlers } = useLongPressOrder();
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayOrders = orders.filter((o) => o.createdAt.slice(0, 10) === todayStr);
  const revenueToday = todayOrders.reduce((sum, o) => sum + o.totalPrice, 0);
  const totalDebt = orders.reduce((sum, o) => sum + Math.max(0, o.remainingAmount), 0);
  const totalMachines = inventory.reduce((sum, item) => sum + Math.max(0, item.stock), 0);

  return (
    <div className="space-y-6">
      {/* Hero Liquid Glass Card */}
      <div className="app-card p-5 md:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-4">
          <Icon3D name="overview" size={48} />
          <div>
            <p className="text-xs font-semibold app-text-muted">
              Trần Vĩ Lương ·{' '}
              {new Date().toLocaleDateString('vi-VN', {
                weekday: 'long',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })}
            </p>
            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight mt-0.5">
              Tổng quan kinh doanh hôm nay
            </h1>
            <p className="text-sm app-text-muted mt-0.5">
              Bán hàng - Khách - Kho - Trợ lý AI trong 1 app
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onSpeakAction('Mở tạo đơn hàng mới');
              onNavigateTab('orders');
            }}
            className="btn-glass-3d min-h-[46px] px-5 py-2.5 text-sm font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Icon3D name="orders" size={28} />
            <span>Tạo đơn mới</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSpeakAction('Mở trợ lý AI');
              onNavigateTab('assistant');
            }}
            className="btn-glass-secondary min-h-[46px] px-4 py-2.5 text-sm font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Icon3D name="assistant" size={28} />
            <span>Gọi Trợ lý AI</span>
          </button>
        </div>
      </div>

      {/* 4-column Liquid Glass KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="app-card app-card-interactive p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold app-text-muted">Bán được hôm nay</span>
            <Icon3D name="cash" size={48} />
          </div>
          <p className="text-2xl font-extrabold tabular-nums font-mono mt-3">
            {formatVND(revenueToday)}
          </p>
          <p className="text-xs app-text-muted mt-1">{todayOrders.length} đơn phát sinh trong ngày</p>
        </div>

        <div className="app-card app-card-interactive p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold app-text-muted">Còn nợ / Chờ thu</span>
            <Icon3D name="bank" size={48} />
          </div>
          <p className="text-2xl font-extrabold tabular-nums font-mono mt-3 text-amber-600 dark:text-amber-300">
            {formatVND(totalDebt)}
          </p>
          <p className="text-xs app-text-muted mt-1">
            {orders.filter((o) => o.remainingAmount > 0).length} đơn chưa thanh toán hết
          </p>
        </div>

        <div
          onClick={() => onNavigateTab('inventory')}
          className="app-card app-card-interactive p-5 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold app-text-muted">Kho còn bao nhiêu máy</span>
            <Icon3D name="inventory" size={48} />
          </div>
          <p className="text-2xl font-extrabold tabular-nums font-mono mt-3">
            {totalMachines} máy
          </p>
          <p className="text-xs app-text-muted mt-1">{inventory.length} dòng sản phẩm đang có</p>
        </div>

        <div
          onClick={() => onNavigateTab('customers')}
          className="app-card app-card-interactive p-5 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold app-text-muted">Khách đã lưu chăm sóc</span>
            <Icon3D name="customers" size={48} />
          </div>
          <p className="text-2xl font-extrabold tabular-nums font-mono mt-3">
            {customers.length} khách
          </p>
          <p className="text-xs app-text-muted mt-1">Mở Zalo nhắn tin nhanh 1 chạm</p>
        </div>
      </div>

      {/* Weather + Recent Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <Icon3D name="weather" size={48} />
              <h2 className="text-base font-extrabold">Dự báo thời tiết AI</h2>
            </div>
            <button
              type="button"
              onClick={onRefreshWeather}
              disabled={weatherLoading}
              className="btn-glass-secondary min-h-[40px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Icon3D name="sync" size={28} className={weatherLoading ? 'animate-spin' : ''} />
              <span>Cập nhật</span>
            </button>
          </div>

          {weather ? (
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <p className="text-3xl font-extrabold tabular-nums font-mono">{weather.tempC}°C</p>
                  <p className="text-sm font-bold mt-0.5">{weather.condition}</p>
                </div>
                <div className="text-right text-xs app-text-muted tabular-nums">
                  <p>{weather.city}</p>
                  <p>Độ ẩm {weather.humidity}% · Gió {weather.windKmh} km/h</p>
                </div>
              </div>
              <p className="text-xs leading-relaxed app-text-muted">
                {weather.willRainSoon
                  ? 'Cảnh báo: 1 tiếng nữa trời sẽ mưa to, anh hạn chế ra đường, nếu có ra đường thì mang theo áo mưa.'
                  : weather.summary || 'Thời tiết thuận lợi cho việc giao máy và gặp khách.'}
              </p>
            </div>
          ) : (
            <p className="text-sm app-text-muted">
              Bấm Cập nhật để AI kiểm tra thời tiết và cảnh báo mưa theo vị trí GPS của anh.
            </p>
          )}
        </div>

        <div className="lg:col-span-2 app-card p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <Icon3D name="orders" size={36} />
              <h2 className="text-base font-extrabold">Đơn hàng gần đây</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('orders')}
              className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              Xem & tạo đơn
            </button>
          </div>

          {orders.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm app-text-muted">Chưa có đơn hàng nào được lưu.</p>
              <button
                type="button"
                onClick={() => onNavigateTab('orders')}
                className="btn-glass-3d min-h-[44px] px-5 py-2 text-sm font-bold cursor-pointer"
              >
                Lên đơn đầu tiên
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.slice(0, 6).map((order) => {
                const isPressing = pressingOrderId === order.id;
                const isBubbleOpen = bubbleAnchor?.order.id === order.id;
                return (
                  <div
                    key={order.id}
                    {...getCardHandlers(order)}
                    className={`app-card-muted p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 touch-callout-none transition-all duration-200 cursor-pointer ${
                      isPressing
                        ? 'scale-[0.985] ring-2 ring-purple-400/70'
                        : isBubbleOpen
                          ? 'ring-2 ring-purple-500/85 shadow-lg'
                          : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs app-text-muted">
                        <span className="font-mono font-bold">#{order.orderCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(order.createdAt).toLocaleDateString('vi-VN')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{order.depositMethod === 'transfer' ? order.bankName || 'Chuyển khoản' : 'Tiền mặt'}</span>
                      </div>
                      <p className="font-bold text-sm truncate mt-0.5">
                        {order.customerName} — {order.productName}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-extrabold tabular-nums font-mono">{formatVND(order.totalPrice)}</p>
                        <p className="text-xs app-text-muted tabular-nums">
                          {order.remainingAmount > 0 ? `Còn: ${formatVND(order.remainingAmount)}` : 'Đã thanh toán đủ'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => nativeOpenZalo(order.phone)}
                        className="btn-glass-secondary min-h-[40px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Icon3D name="zalo" size={28} />
                        <span>Zalo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onPreviewOrder(order)}
                        className="btn-glass-3d min-h-[40px] px-3.5 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Icon3D name="print" size={28} />
                        <span>In phiếu</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Notification Reader Live Log + Quick 10x Test */}
      <div className="app-card p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Icon3D name="notifications" size={36} />
            <div>
              <h2 className="text-base font-extrabold">Nhật ký Đọc Thông Báo Nền</h2>
              <p className="text-xs app-text-muted">
                Theo dõi trực tiếp tin Zalo / Ngân hàng vừa bắt được và kiểm tra đọc liên tục
              </p>
            </div>
          </div>
          {onReplayLastNotificationTenTimes && (
            <button
              type="button"
              onClick={onReplayLastNotificationTenTimes}
              className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer whitespace-nowrap"
            >
              🔊 Test đọc lại (10x)
            </button>
          )}
        </div>

        {notificationLogs.length === 0 ? (
          <p className="text-xs app-text-muted">
            Chưa có log thông báo nào trong phiên này. Bấm "Test đọc lại (10x)" hoặc mở tab Đọc TB để thử.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
            {notificationLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="app-card-muted px-3 py-2 text-xs font-mono leading-snug"
              >
                {log.logLine}
              </div>
            ))}
          </div>
        )}
      </div>

      <OrderActionBubble
        anchor={bubbleAnchor}
        theme={theme}
        onClose={closeBubble}
        onEdit={(ord) => onEditOrder?.(ord)}
        onDelete={(ord) => {
          onDeleteOrder?.(ord.id);
        }}
      />
    </div>
  );
};
