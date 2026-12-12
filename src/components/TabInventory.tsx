import React, { useMemo, useState } from 'react';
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
  const [condition, setCondition] = useState(DEFAULT_MACHINE_CONDITION);
  const [imageUrl, setImageUrl] = useState('');
  const [search, setSearch] = useState('');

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

  const handleSelectLearnedTemplate = (templateId: string) => {
    const found = learnedTemplates.find((m) => m.id === templateId);
    if (!found) return;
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
    const numericPrice = parseMoneyInput(priceDisplay);
    if (!name.trim() || numericPrice <= 0) return;
    onAddItem({
      name: name.trim(),
      price: numericPrice,
      stock: Math.max(1, parseInt(stock, 10) || 1),
      imageUrl: imageUrl || undefined,
      condition: condition.trim() || undefined,
    });
    setName('');
    setPriceDisplay('');
    setStock('1');
    setCondition(DEFAULT_MACHINE_CONDITION);
    setImageUrl('');
  };

  const filtered = inventory.filter(
    (item) =>
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      (item.condition || '').toLowerCase().includes(search.toLowerCase())
  );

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

        <div className="space-y-1.5">
          <label className="text-xs font-bold">
            Gợi ý từ máy đã tạo ({learnedTemplates.length})
          </label>
          <select
            aria-label="Chọn nhanh từ máy đã tạo trong Kho và Đơn hàng"
            value=""
            onChange={(e) => handleSelectLearnedTemplate(e.target.value)}
            className="w-full min-h-[42px] px-3 text-xs app-input cursor-pointer"
          >
            <option value="">
              {learnedTemplates.length > 0
                ? `-- Chọn từ Kho & Đơn đã tạo (${learnedTemplates.length}) --`
                : '-- Chưa có gợi ý (tự học từ Kho & Đơn đã tạo) --'}
            </option>
            {learnedTemplates.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.source}] {m.name}
                {m.price > 0 ? ` (${formatVND(m.price)})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Tên máy / Model</label>
          <input
            type="text"
            required
            list="inventory-machine-suggestions"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nhập tên máy anh bán..."
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />
          <datalist id="inventory-machine-suggestions">
            {learnedTemplates.map((m) => (
              <option key={m.id} value={m.name} />
            ))}
          </datalist>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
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
            <label className="text-xs font-bold">Số lượng</label>
            <input
              type="number"
              min={1}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className="w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input"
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
            <h2 className="text-base font-extrabold">Danh sách máy trong kho ({inventory.length})</h2>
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
            {filtered.map((item) => (
              <div key={item.id} className="app-card app-card-interactive overflow-hidden flex flex-col">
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
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-xs app-text-muted font-semibold">
                      Còn {item.stock} máy{item.condition ? ` · ${item.condition}` : ''}
                    </div>
                    <h3 className="font-extrabold text-base mt-1 leading-snug">{item.name}</h3>
                    <p className="text-lg font-extrabold font-mono tabular-nums mt-1.5 text-purple-700 dark:text-purple-300">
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
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
