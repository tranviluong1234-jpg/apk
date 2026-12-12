import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Order, ThemeId } from '../types/app';
import { Icon3D } from './Icon3D';

export interface OrderBubbleAnchor {
  order: Order;
  rect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}

export function useLongPressOrder() {
  const [pressingOrderId, setPressingOrderId] = useState<string | null>(null);
  const [bubbleAnchor, setBubbleAnchor] = useState<OrderBubbleAnchor | null>(null);

  const timerRef = useRef<number | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPointRef.current = null;
    setPressingOrderId(null);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const openBubbleForElement = useCallback((order: Order, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setBubbleAnchor({
      order,
      rect: {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
      },
    });
  }, []);

  const getCardHandlers = useCallback(
    (order: Order) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea')) return;

        clearTimer();
        const cardEl = e.currentTarget;
        startPointRef.current = { x: e.clientX, y: e.clientY };
        setPressingOrderId(order.id);

        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          startPointRef.current = null;
          setPressingOrderId(null);
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(18);
          }
          openBubbleForElement(order, cardEl);
        }, 450);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (!startPointRef.current || timerRef.current === null) return;
        const dx = e.clientX - startPointRef.current.x;
        const dy = e.clientY - startPointRef.current.y;
        if (Math.hypot(dx, dy) > 10) {
          clearTimer();
        }
      },
      onPointerUp: () => clearTimer(),
      onPointerCancel: () => clearTimer(),
      onPointerLeave: () => clearTimer(),
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea')) return;
        e.preventDefault();
        clearTimer();
        openBubbleForElement(order, e.currentTarget);
      },
    }),
    [clearTimer, openBubbleForElement]
  );

  const closeBubble = useCallback(() => {
    setBubbleAnchor(null);
  }, []);

  return {
    pressingOrderId,
    bubbleAnchor,
    closeBubble,
    getCardHandlers,
  };
}

interface OrderActionBubbleProps {
  anchor: OrderBubbleAnchor | null;
  theme?: ThemeId;
  onClose: () => void;
  onEdit: (order: Order) => void;
  onDelete: (order: Order) => void;
}

export const OrderActionBubble: React.FC<OrderActionBubbleProps> = ({
  anchor,
  theme = 'liquid',
  onClose,
  onEdit,
  onDelete,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
  }, [anchor?.order.id]);

  useEffect(() => {
    if (!anchor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anchor, onClose]);

  if (!anchor || typeof document === 'undefined') return null;

  const { order, rect } = anchor;
  const isDark = theme === 'cobalt' || theme === 'frosted';

  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const bubbleWidth = Math.min(296, vw - 24);
  const cardCenterX = rect.left + rect.width / 2;
  const bubbleLeft = Math.max(12, Math.min(vw - bubbleWidth - 12, cardCenterX - bubbleWidth / 2));

  const placeBelow = rect.top < 155;
  const bubbleTop = placeBelow ? rect.bottom + 12 : rect.top - 12;
  const arrowLeft = Math.max(22, Math.min(bubbleWidth - 22, cardCenterX - bubbleLeft));

  const content = (
    <div
      className={`theme-${theme} fixed inset-0 z-50 bg-slate-950/20 backdrop-blur-[2px]`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Tùy chọn đơn hàng ${order.orderCode}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          left: `${bubbleLeft}px`,
          top: `${bubbleTop}px`,
          width: `${bubbleWidth}px`,
          transform: placeBelow ? 'translateY(0)' : 'translateY(-100%)',
        }}
      >
        <div
          className={`order-bubble-pop relative rounded-3xl p-3.5 shadow-2xl border backdrop-blur-2xl ${
            isDark
              ? 'bg-slate-900/92 text-slate-50 border-white/35'
              : 'bg-white/92 text-slate-900 border-white/90'
          }`}
          style={{
            boxShadow: isDark
              ? '0 20px 44px rgba(0, 0, 0, 0.55), inset 0 1.5px 1px rgba(255, 255, 255, 0.25)'
              : '0 20px 44px rgba(109, 40, 217, 0.24), 0 8px 20px rgba(15, 23, 42, 0.14), inset 0 1.5px 1px rgba(255, 255, 255, 0.95)',
          }}
        >
          {/* Bubble Caret Arrow */}
          <span
            aria-hidden="true"
            style={{ left: `${arrowLeft - 7}px` }}
            className={`absolute w-3.5 h-3.5 rotate-45 ${
              placeBelow ? '-top-1.5 border-l border-t' : '-bottom-1.5 border-r border-b'
            } ${
              isDark
                ? 'bg-slate-900/92 border-white/35'
                : 'bg-white/92 border-white/90'
            }`}
          />

          <div className="flex items-center justify-between gap-2 px-1 pb-2.5">
            <span className="text-[11px] font-extrabold opacity-75 truncate">
              #{order.orderCode} · {order.customerName}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="text-xs font-extrabold opacity-60 hover:opacity-100 px-1.5 py-0.5 cursor-pointer"
            >
              ✕
            </button>
          </div>

          {!confirmDelete ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(order);
                }}
                className="btn-glass-3d flex-1 min-h-[44px] px-3 py-2 text-xs font-extrabold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Icon3D name="edit" size={28} />
                <span>Sửa đơn</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="btn-glass-danger flex-1 min-h-[44px] px-3 py-2 text-xs font-extrabold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Icon3D name="trash" size={28} />
                <span>Xóa đơn</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-xs font-bold px-1 leading-snug">
                Xác nhận xóa đơn #{order.orderCode} ({order.customerName})?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="btn-glass-secondary flex-1 min-h-[42px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDelete(order);
                  }}
                  className="btn-glass-danger flex-1 min-h-[42px] px-3 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Xác nhận xóa
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
