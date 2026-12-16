import React, { useEffect, useMemo, useRef, useState } from 'react';
import { InventoryItem, Order } from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import { compressImageFileToDataUrl, formatMoneyInput, formatVND, parseMoneyInput } from '../utils/format';
import { Icon3D } from './Icon3D';

interface TabInventoryProps {
  inventory: InventoryItem[];
  orders: Order[];
  onAddItem: (item: Omit<InventoryItem, 'id' | 'createdAt'>) => void;
  onDeleteItem: (id: string) => void;
  onQuickCreateOrder: (item: InventoryItem) => void;
  onSpeakAction: (text: string) => void;
}

interface LearnedMachineTemplate {
  id: string;
  source: 'Kho' | 'Đơn hàng';
  name: string;
  price: number;
  condition?: string;
  imageUrl?: string;
}

const DEFAULT_MACHINE_CONDITION = 'Máy mới 100%, bảo hành 12 tháng';
const DEFAULT_LOW_STOCK_THRESHOLD = 2;

export const TabInventory: React.FC<TabInventoryProps> = ({
  inventory,
  orders,
  onAddItem,
  onDeleteItem,
  onQuickCreateOrder,
  onSpeakAction,
}) => {
  const [name, setName] = useState('');
  const [priceDisplay, setPriceDisplay] = useState('');
  const [stock, setStock] = useState('1');
  const [lowStockThresholdStr, setLowStockThresholdStr] = useState(String(DEFAULT_LOW_STOCK_THRESHOLD));
  const [condition, setCondition] = useState(DEFAULT_MACHINE_CONDITION);
  const [imageUrl, setImageUrl] = useState('');
  const [search, setSearch] = useState('');
  const [showMachineSug, setShowMachineSug] = useState(false);

  const machineFieldRef = useRef<HTMLDivElement | null>(null);

  const learnedTemplates = useMemo<LearnedMachineTemplate[]>(() => {
    const map = new Map<string, LearnedMachineTemplate>();

    for (const item of inventory) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const key = stripAccentsLower(cleanName);
      if (!map.has(key)) {
        map.set(key, {
          id: `inv:${item.id}`,
          source: 'Kho',
          name: cleanName,
          price: item.price,
          condition: item.condition,
          imageUrl: item.imageUrl,
        });
      }
    }

    for (const ord of orders) {
      const cleanName = ord.productName.trim();
      if (!cleanName) continue;
      const key = stripAccentsLower(cleanName);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          id: `ord:${ord.id}`,
          source: 'Đơn hàng',
          name: cleanName,
          price: ord.totalPrice,
          condition: ord.warranty?.trim()
            ? `Bảo hành ${ord.warranty.trim()}`
            : DEFAULT_MACHINE_CONDITION,
          imageUrl: ord.productImage,
        });
      } else {
        if (!existing.imageUrl && ord.productImage) {
          existing.imageUrl = ord.productImage;
        }
        if (existing.price <= 0 && ord.totalPrice > 0) {
          existing.price = ord.totalPrice;
        }
      }
    }

    return Array.from(map.values());
  }, [inventory, orders]);

  const filteredSuggestions = useMemo(() => {
    const q = stripAccentsLower(name);
    if (!q) return learnedTemplates.slice(0, 6);
    return learnedTemplates
      .filter((m) => stripAccentsLower(m.name).includes(q))
      .slice(0, 6);
  }, [learnedTemplates, name]);

  useEffect(() => {
    if (!showMachineSug) return;
    const handlePointerDown = (ev: PointerEvent) => {
      if (
        machineFieldRef.current &&
        !machineFieldRef.current.contains(ev.target as Node)
      ) {
        setShowMachineSug(false);
      }
    };
    const handleFocusIn = (ev: FocusEvent) => {
      if (
        machineFieldRef.current &&
        !machineFieldRef.current.contains(ev.target as Node)
      ) {
        setShowMachineSug(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setShowMachineSug(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showMachineSug]);

  const handleSelectLearnedTemplate = (found: LearnedMachineTemplate) => {
    setName(found.name);
    if (found.price > 0) {
      setPriceDisplay(formatMoneyInput(found.price));
    }
    if (found.condition) {
      setCondition(found.condition);
    }
    if (found.imageUrl) {
      setImageUrl(found.imageUrl);
    }
    setShowMachineSug(false);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setImageUrl(compressed);
    } catch {
      // Ignore invalid file
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setShowMachineSug(false);
    const numericPrice = parseMoneyInput(priceDisplay);
    if (!name.trim() || numericPrice <= 0) return;
    const parsedThreshold = Math.max(
      0,
      Number.isFinite(parseInt(lowStockThresholdStr, 10))
        ? parseInt(lowStockThresholdStr, 10)
        : DEFAULT_LOW_STOCK_THRESHOLD
    );
    onAddItem({
      name: name.trim(),
      price: numericPrice,
      stock: Math.max(0, parseInt(stock, 10) || 1),
      lowStockThreshold: parsedThreshold,
      imageUrl: imageUrl || undefined,
      condition: condition.trim() || undefined,
    });
    setName('');
    setPriceDisplay('');
    setStock('1');
    setLowStockThresholdStr(String(DEFAULT_LOW_STOCK_THRESHOLD));
    setCondition(DEFAULT_MACHINE_CONDITION);
    setImageUrl('');
  };

  const filtered = inventory.filter(
    (item) =>
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      (item.condition || '').toLowerCase().includes(search.toLowerCase())
  );

  const lowStockCount = inventory.filter(
    (item) => item.stock <= (item.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD)
  ).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      {/* Add Machine Liquid Glass Form */}
      <form onSubmit={handleSubmit} className="app-card p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Icon3D name="inventory" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">Thêm máy vào kho</h2>
            <p className="text-xs app-text-muted">Lưu máy ngành giày da, ba lô, túi xách để tạo đơn nhanh.</p>
          </div>
        </div>

        <div ref={machineFieldRef} className="space-y-1.5 relative">
          <label className="text-xs font-bold">Tên máy / Model</label>
          <input
            type="text"
            required
            autoComplete="off"
            value={name}
            onFocus={() => {
              if (learnedTemplates.length > 0) setShowMachineSug(true);
            }}
            onBlur={() => {
              window.setTimeout(() => setShowMachineSug(false), 160);
            }}
            onChange={(e) => {
              setName(e.target.value);
              setShowMachineSug(learnedTemplates.length > 0);
            }}
            placeholder="Nhập tên máy anh bán..."
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />

          {showMachineSug && filteredSuggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-xl overflow-hidden divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {filteredSuggestions.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectLearnedTemplate(m);
                  }}
                  className="w-full px-3 py-2.5 text-left hover:bg-violet-50 flex items-center justify-between gap-2.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {m.imageUrl ? (
                      <img
                        src={m.imageUrl}
                        alt={m.name}
                        className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : null}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">{m.name}</p>
                      <p className="text-[10.5px] text-slate-500 font-semibold">{m.source}</p>
                    </div>
                  </div>
                  {m.price > 0 && (
                    <span className="text-xs font-mono font-extrabold text-purple-700 whitespace-nowrap shrink-0">
                      {formatVND(m.price)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5 col-span-2 sm:col-span-1">
            <label className="text-xs font-bold">Giá bán (VNĐ)</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                required
                value={priceDisplay}
                onChange={(e) => setPriceDisplay(formatMoneyInput(e.target.value))}
                placeholder="5.000.000"
                className="w-full min-h-[44px] pl-3.5 pr-8 text-sm font-mono font-bold tabular-nums app-input"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold app-text-muted">
                ₫
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold">Số lượng tồn</label>
            <input
              type="number"
              min={0}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className="w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input"
            />
          </div>
          <div className="space-y-1.5 col-span-2">
            <label className="text-xs font-bold">Ngưỡng cảnh báo hết hàng (cảnh báo đỏ khi ≤)</label>
            <input
              type="number"
              min={0}
              value={lowStockThresholdStr}
              onChange={(e) => setLowStockThresholdStr(e.target.value)}
              placeholder="2"
              className="w-full min-h-[42px] px-3.5 text-sm font-mono font-bold tabular-nums app-input"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Tình trạng / Ghi chú</label>
          <input
            type="text"
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
            placeholder="VD: Mới 100%, mô tơ liền trục, bảo hành 12 tháng"
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold block">Hình ảnh máy</label>
          <label className="btn-glass-secondary min-h-[48px] px-4 py-2.5 flex items-center justify-center gap-2.5 text-sm font-bold cursor-pointer">
            <Icon3D name="camera" size={28} />
            <span>{imageUrl ? 'Đổi hình ảnh máy' : 'Thêm hình ảnh máy'}</span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>
          {imageUrl && (
            <div className="rounded-2xl overflow-hidden aspect-[4/3] border border-white/60">
              <img src={imageUrl} alt="Xem trước máy" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
          )}
        </div>

        <button
          type="submit"
          className="btn-glass-3d w-full min-h-[48px] px-4 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Icon3D name="save" size={28} />
          <span>Lưu máy vào kho</span>
        </button>
      </form>

      {/* Inventory Grid */}
      <div className="lg:col-span-2 space-y-4">
        <div className="app-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold">Danh sách máy trong kho ({inventory.length})</h2>
              {lowStockCount > 0 && (
                <span className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-black">
                  ⚠️ {lowStockCount} máy sắp hết
                </span>
              )}
            </div>
            <p className="text-xs app-text-muted">
              Tổng số lượng: {inventory.reduce((s, i) => s + i.stock, 0)} máy
            </p>
          </div>
          <div className="relative w-full sm:w-64 flex items-center gap-2">
            <Icon3D name="search" size={36} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên máy..."
              className="w-full min-h-[42px] px-3.5 text-sm app-input"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="app-card p-10 text-center space-y-3">
            <Icon3D name="inventory" size={48} />
            <p className="text-sm app-text-muted">Không tìm thấy máy nào phù hợp trong kho.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {filtered.map((item) => {
              const threshold = item.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
              const isLowStock = item.stock <= threshold;
              return (
                <div
                  key={item.id}
                  className={`app-card app-card-interactive overflow-hidden flex flex-col ${
                    isLowStock
                      ? 'border-2 border-rose-500 ring-2 ring-rose-500/25 bg-rose-500/[0.06]'
                      : ''
                  }`}
                >
                  <div className="aspect-[4/3] w-full bg-white/30 relative overflow-hidden">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center app-text-muted gap-2">
                        <Icon3D name="inventory" size={48} />
                        <span className="text-xs font-semibold">Chưa có ảnh</span>
                      </div>
                    )}
                    {isLowStock && (
                      <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10.5px] font-black shadow-md">
                        ⚠️ HÀNG SẮP HẾT (Còn {item.stock})
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-semibold">
                        <span className={isLowStock ? 'text-rose-600 dark:text-rose-300 font-extrabold' : 'app-text-muted'}>
                          Còn {item.stock} máy (ngưỡng ≤ {threshold})
                        </span>
                        {isLowStock && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-600/15 text-rose-700 dark:text-rose-200 border border-rose-500/40 text-[10px] font-black">
                            HÀNG SẮP HẾT
                          </span>
                        )}
                      </div>
                      {item.condition && (
                        <p className="text-[11px] app-text-muted mt-0.5 truncate">{item.condition}</p>
                      )}
                      <h3 className="font-extrabold text-base mt-1 leading-snug">{item.name}</h3>
                      <p className="text-lg font-extrabold font-mono tabular-nums mt-1.5 text-purple-700 dark:text-purple-300 whitespace-nowrap">
                        {formatVND(item.price)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-white/40">
                      <button
                        type="button"
                        onClick={() => {
                          onSpeakAction(`Chọn ${item.name} để tạo đơn`);
                          onQuickCreateOrder(item);
                        }}
                        className="btn-glass-3d flex-1 min-h-[42px] px-3 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Icon3D name="orders" size={28} />
                        <span>Tạo đơn ngay</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteItem(item.id);
                        }}
                        aria-label={`Xóa ${item.name}`}
                        className="btn-glass-secondary min-h-[42px] min-w-[42px] flex items-center justify-center cursor-pointer"
                      >
                        <Icon3D name="trash" size={28} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

