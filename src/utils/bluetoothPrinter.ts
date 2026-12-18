import { Order } from '../types/app';
import {
  getBridge,
  isNativeAndroid,
  nativeGetBluetoothStatus,
  nativePrintWifiEscPos,
  nativeRequestEnableBluetooth,
} from './capacitorBridge';
import { formatVND } from './format';

export const SAVED_BT_PRINTER_KEY = 'vl_saved_bt_printer';
export const SAVED_WIFI_PRINTER_KEY = 'vl_saved_wifi_printer';
export const INVOICE_TEMPLATE_STORAGE_KEY = 'vl_invoice_template_v1';
export const INVOICE_FIELDS_STORAGE_KEY = 'vl_invoice_fields_v1';

export type PrintPaperSize = '58mm' | '80mm' | 'A4' | 'A5' | '100x150mm' | 'custom';

export interface PrintFieldsSelection {
  showWarranty: boolean;
  showMachinePrice: boolean;
  showDeposit: boolean;
  showRemaining: boolean;
  showSalesHeader: boolean;
  showFragileNotice: boolean;
}

export const DEFAULT_PRINT_FIELDS: PrintFieldsSelection = {
  showWarranty: true,
  showMachinePrice: true,
  showDeposit: true,
  showRemaining: true,
  showSalesHeader: true,
  showFragileNotice: true,
};

export function getSavedPrintFields(): PrintFieldsSelection {
  try {
    const raw = localStorage.getItem(INVOICE_FIELDS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRINT_FIELDS };
    const parsed = JSON.parse(raw) as Partial<PrintFieldsSelection>;
    return {
      showWarranty: parsed.showWarranty !== false,
      showMachinePrice: parsed.showMachinePrice !== false,
      showDeposit: parsed.showDeposit !== false,
      showRemaining: parsed.showRemaining !== false,
      showSalesHeader: parsed.showSalesHeader !== false,
      showFragileNotice: parsed.showFragileNotice !== false,
    };
  } catch {
    return { ...DEFAULT_PRINT_FIELDS };
  }
}

export function savePrintFields(fields: PrintFieldsSelection): void {
  try {
    localStorage.setItem(INVOICE_FIELDS_STORAGE_KEY, JSON.stringify(fields));
  } catch {
    // Ignore storage unavailability
  }
}

export type InvoiceTemplateId =
  | 'standard'
  | 'classic_table'
  | 'thermal_k80'
  | 'warranty_handover'
  | 'minimal_vip'
  | 'red_vat'
  | 'warranty_gold'
  | 'cod_shipping'
  | 'compact_k58'
  | 'modern_qr';

export interface InvoiceTemplateMeta {
  id: InvoiceTemplateId;
  name: string;
  shortLabel: string;
  description: string;
  accentHex: string;
}

export const INVOICE_TEMPLATES: InvoiceTemplateMeta[] = [
  {
    id: 'standard',
    name: 'Mẫu 1 · Chuẩn Vĩ Lương',
    shortLabel: 'Chuẩn Vĩ Lương',
    description: 'Bố cục hiện đại quen thuộc, rõ nét, chữ ký góc phải',
    accentHex: '#7c3aed',
  },
  {
    id: 'classic_table',
    name: 'Mẫu 2 · Bảng Đóng Khung',
    shortLabel: 'Bảng Đóng Khung',
    description: 'Bảng kẻ ô trang trọng, 2 cột chữ ký Khách & Người bán',
    accentHex: '#1d4ed8',
  },
  {
    id: 'thermal_k80',
    name: 'Mẫu 3 · Bill Khổ Nhiệt K80',
    shortLabel: 'Bill Nhiệt K80',
    description: 'Biên nhận thu gọn nét đứt, tối ưu in nhanh & gửi gọn',
    accentHex: '#0f172a',
  },
  {
    id: 'warranty_handover',
    name: 'Mẫu 4 · Bàn Giao & Bảo Hành',
    shortLabel: 'Phiếu Bảo Hành',
    description: 'Nhấn mạnh thông số máy, bảo hành & điều khoản kiểm tra',
    accentHex: '#0d9488',
  },
  {
    id: 'minimal_vip',
    name: 'Mẫu 5 · Tối Giản VIP',
    shortLabel: 'Tối Giản VIP',
    description: 'Phong cách studio sang trọng, chia 2 cột thanh lịch',
    accentHex: '#be185d',
  },
  {
    id: 'red_vat',
    name: 'Mẫu 6 · Hóa Đơn Đỏ / Công Ty',
    shortLabel: 'Hóa Đơn Đỏ',
    description: 'Khung đỏ trang trọng, phù hợp xuất giao công ty & xưởng',
    accentHex: '#dc2626',
  },
  {
    id: 'warranty_gold',
    name: 'Mẫu 7 · Bảo Hành Vàng VIP',
    shortLabel: 'Bảo Hành Vàng',
    description: 'Viền vàng đồng cao cấp, nổi bật cam kết bảo hành máy',
    accentHex: '#b45309',
  },
  {
    id: 'cod_shipping',
    name: 'Mẫu 8 · Phiếu Giao Hàng & COD',
    shortLabel: 'Phiếu Giao COD',
    description: 'Nổi bật địa chỉ nhận, số thu hộ COD & phí ship rõ ràng',
    accentHex: '#ea580c',
  },
  {
    id: 'compact_k58',
    name: 'Mẫu 9 · Bill Siêu Gọn K58',
    shortLabel: 'Siêu Gọn K58',
    description: 'Khổ chữ hẹp tiết kiệm giấy, tối ưu máy in mini 58mm',
    accentHex: '#334155',
  },
  {
    id: 'modern_qr',
    name: 'Mẫu 10 · Hiện Đại Kèm QR',
    shortLabel: 'Hiện Đại QR',
    description: 'Kèm khung quét mã thanh toán chuyển khoản & mã đơn',
    accentHex: '#0284c7',
  },
];

export function getSavedInvoiceTemplateId(): InvoiceTemplateId {
  try {
    const raw = localStorage.getItem(INVOICE_TEMPLATE_STORAGE_KEY) as InvoiceTemplateId | null;
    if (raw && INVOICE_TEMPLATES.some((t) => t.id === raw)) {
      return raw;
    }
  } catch {
    // Ignore storage unavailability
  }
  return 'standard';
}

export function saveInvoiceTemplateId(templateId: InvoiceTemplateId): void {
  try {
    localStorage.setItem(INVOICE_TEMPLATE_STORAGE_KEY, templateId);
  } catch {
    // Ignore storage unavailability
  }
}

export interface SavedBluetoothPrinter {
  id: string;
  name: string;
  address: string;
  source: 'capacitor' | 'web_bluetooth';
  signal?: number;
  connectedAt: string;
}

export interface PrintOptionsConfig {
  paperSize: PrintPaperSize;
  customWidthMm: number;
  copies: 1 | 2;
  includeImage: boolean;
  includeSignature: boolean;
  includeBankLogo: boolean;
  templateId?: InvoiceTemplateId;
  fields?: PrintFieldsSelection;
}

export const THERMAL_PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
];

export const SUPPORTED_THERMAL_BRANDS = [
  'Xprinter',
  'Gprinter',
  'KPOS',
  'Epson',
  'Sunmi',
  'Bixolon',
  'Rongta',
  'Zywell',
];

interface WebBluetoothGattCharacteristic {
  properties?: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
}

interface WebBluetoothGattService {
  getCharacteristics(): Promise<WebBluetoothGattCharacteristic[]>;
}

interface WebBluetoothGattServer {
  connected: boolean;
  connect(): Promise<WebBluetoothGattServer>;
  getPrimaryServices(): Promise<WebBluetoothGattService[]>;
}

interface WebBluetoothDevice {
  id: string;
  name?: string;
  gatt?: WebBluetoothGattServer;
}

interface NavigatorWithBluetooth {
  bluetooth?: {
    getAvailability?: () => Promise<boolean>;
    requestDevice: (options: {
      filters?: Array<{ namePrefix?: string; services?: string[] }>;
      acceptAllDevices?: boolean;
      optionalServices?: string[];
    }) => Promise<WebBluetoothDevice>;
  };
}

let activeWebBluetoothDevice: WebBluetoothDevice | null = null;

export function getSavedBluetoothPrinter(): SavedBluetoothPrinter | null {
  try {
    const raw = localStorage.getItem(SAVED_BT_PRINTER_KEY);
    return raw ? (JSON.parse(raw) as SavedBluetoothPrinter) : null;
  } catch {
    return null;
  }
}

export function saveBluetoothPrinter(printer: SavedBluetoothPrinter): void {
  localStorage.setItem(SAVED_BT_PRINTER_KEY, JSON.stringify(printer));
}

export function clearSavedBluetoothPrinter(): void {
  localStorage.removeItem(SAVED_BT_PRINTER_KEY);
  activeWebBluetoothDevice = null;
}

export interface SavedWifiPrinter {
  name: string;
  host: string;
  port: number;
  connectedAt: string;
}

export function getSavedWifiPrinter(): SavedWifiPrinter | null {
  try {
    const raw = localStorage.getItem(SAVED_WIFI_PRINTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedWifiPrinter;
    if (!parsed?.host) return null;
    return {
      name: parsed.name || `Máy in Wi-Fi (${parsed.host})`,
      host: parsed.host,
      port: Number(parsed.port) || 9100,
      connectedAt: parsed.connectedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveWifiPrinter(printer: SavedWifiPrinter): void {
  localStorage.setItem(SAVED_WIFI_PRINTER_KEY, JSON.stringify(printer));
}

export function clearSavedWifiPrinter(): void {
  localStorage.removeItem(SAVED_WIFI_PRINTER_KEY);
}

export function isWebBluetoothSupported(): boolean {
  const nav = navigator as unknown as NavigatorWithBluetooth;
  return Boolean(nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function');
}

export async function checkBluetoothAvailability(): Promise<{
  supported: boolean;
  enabled: boolean;
  nativeAndroid: boolean;
  permissionGranted?: boolean;
  requiresConnectPermission?: boolean;
}> {
  const native = isNativeAndroid();
  const nav = navigator as unknown as NavigatorWithBluetooth;
  if (native) {
    const status = await nativeGetBluetoothStatus();
    if (status) {
      return {
        supported: Boolean(status.supported),
        enabled: Boolean(status.enabled),
        nativeAndroid: true,
        permissionGranted: status.permissionGranted,
        requiresConnectPermission: status.requiresConnectPermission,
      };
    }
    return { supported: true, enabled: false, nativeAndroid: true };
  }
  if (nav.bluetooth) {
    try {
      const available = nav.bluetooth.getAvailability
        ? await nav.bluetooth.getAvailability()
        : true;
      return { supported: true, enabled: available, nativeAndroid: false };
    } catch {
      return { supported: true, enabled: false, nativeAndroid: false };
    }
  }
  return { supported: false, enabled: false, nativeAndroid: false };
}

export async function requestEnableSystemBluetooth(): Promise<{
  supported: boolean;
  enabled: boolean;
  requested: boolean;
  cancelled?: boolean;
  permissionRequired?: boolean;
  error?: string;
}> {
  if (isNativeAndroid()) {
    const res = await nativeRequestEnableBluetooth();
    if (res) return res;
    return {
      supported: true,
      enabled: false,
      requested: false,
      error: 'Không kết nối được cầu Android Bluetooth.',
    };
  }
  return {
    supported: isWebBluetoothSupported(),
    enabled: false,
    requested: false,
    error: 'Trình duyệt web không thể tự bật công tắc Bluetooth hệ thống. Vui lòng bật Bluetooth trong Cài đặt thiết bị.',
  };
}

export async function scanNearbyPrinters(): Promise<{
  devices: SavedBluetoothPrinter[];
  usedWebBluetoothPicker: boolean;
  error?: string;
}> {
  const bridge = getBridge();
  if (bridge) {
    try {
      const res = await bridge.scanBluetoothPrinters();
      const mapped: SavedBluetoothPrinter[] = (res.devices || []).map((d, idx) => ({
        id: d.address || `cap-${idx}`,
        name: d.name || 'Máy in Bluetooth ESC/POS',
        address: d.address || '',
        source: 'capacitor',
        signal: 92 - idx * 4,
        connectedAt: new Date().toISOString(),
      }));
      return { devices: mapped, usedWebBluetoothPicker: false };
    } catch (err) {
      return {
        devices: [],
        usedWebBluetoothPicker: false,
        error: err instanceof Error ? err.message : 'Không quét được Bluetooth Android',
      };
    }
  }

  const nav = navigator as unknown as NavigatorWithBluetooth;
  if (nav.bluetooth) {
    try {
      const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: THERMAL_PRINTER_SERVICE_UUIDS,
      });
      activeWebBluetoothDevice = device;
      const item: SavedBluetoothPrinter = {
        id: device.id,
        name: device.name || 'Máy in nhiệt Bluetooth',
        address: device.id,
        source: 'web_bluetooth',
        signal: 95,
        connectedAt: new Date().toISOString(),
      };
      return { devices: [item], usedWebBluetoothPicker: true };
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'NotFoundError'
          ? 'Bạn đã đóng hộp thoại chọn thiết bị Bluetooth.'
          : err instanceof Error
            ? err.message
            : 'Không thể mở trình quét Web Bluetooth.';
      return { devices: [], usedWebBluetoothPicker: true, error: message };
    }
  }

  return {
    devices: [],
    usedWebBluetoothPicker: false,
    error: 'Trình duyệt hiện tại chưa hỗ trợ Web Bluetooth API. Hãy mở Cài đặt Bluetooth hoặc dùng app Android.',
  };
}

export async function connectToBluetoothPrinter(
  printer: SavedBluetoothPrinter
): Promise<{ connected: boolean; error?: string }> {
  if (printer.source === 'capacitor') {
    saveBluetoothPrinter({ ...printer, connectedAt: new Date().toISOString() });
    return { connected: true };
  }

  if (activeWebBluetoothDevice && activeWebBluetoothDevice.id === printer.id && activeWebBluetoothDevice.gatt) {
    try {
      if (!activeWebBluetoothDevice.gatt.connected) {
        await activeWebBluetoothDevice.gatt.connect();
      }
      saveBluetoothPrinter({ ...printer, connectedAt: new Date().toISOString() });
      return { connected: true };
    } catch (err) {
      return {
        connected: false,
        error: err instanceof Error ? err.message : 'Không kết nối được GATT tới máy in',
      };
    }
  }

  saveBluetoothPrinter({ ...printer, connectedAt: new Date().toISOString() });
  return { connected: true };
}

export function openSystemBluetoothSettings(): void {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('android')) {
    const a = document.createElement('a');
    a.href = 'intent:#Intent;action=android.settings.BLUETOOTH_SETTINGS;end';
    a.click();
  }
}

function stripVietnameseForThermal(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function buildOrderLinesForEscPos(
  order: Order,
  ownerName: string,
  options: PrintOptionsConfig
): string[] {
  const lineWidth =
    options.paperSize === '58mm' || options.templateId === 'compact_k58'
      ? 32
      : options.paperSize === '80mm' || options.templateId === 'thermal_k80'
        ? 48
        : options.paperSize === 'custom' && options.customWidthMm < 68
          ? 32
          : 48;
  const divider =
    options.templateId === 'classic_table' || options.templateId === 'red_vat'
      ? '='.repeat(lineWidth)
      : '-'.repeat(lineWidth);
  const fields: PrintFieldsSelection = { ...DEFAULT_PRINT_FIELDS, ...(options.fields || {}) };
  const lines: string[] = [];

  if (fields.showSalesHeader) {
    if (options.templateId === 'warranty_handover' || options.templateId === 'warranty_gold') {
      lines.push('PHIEU BAN GIAO & BAO HANH MAY');
      lines.push('VI LUONG BUSINESS');
    } else if (options.templateId === 'classic_table' || options.templateId === 'red_vat') {
      lines.push('HOA DON BAN HANG');
      lines.push('VI LUONG BUSINESS');
    } else if (options.templateId === 'thermal_k80' || options.templateId === 'compact_k58') {
      lines.push('BIEN NHAN BAN HANG');
      lines.push('VI LUONG BUSINESS');
    } else if (options.templateId === 'cod_shipping') {
      lines.push('PHIEU GIAO HANG & THU HO COD');
      lines.push('VI LUONG BUSINESS');
    } else if (options.templateId === 'minimal_vip') {
      lines.push('PHIEU XAC NHAN DON HANG VIP');
      lines.push('VI LUONG BUSINESS');
    } else if (options.templateId === 'modern_qr') {
      lines.push('PHIEU THANH TOAN & QR DON HANG');
      lines.push('VI LUONG BUSINESS');
    } else {
      lines.push('PHIEU BAN HANG');
      lines.push('VI LUONG BUSINESS');
    }
    lines.push(divider);
  }

  const codePart = order.orderCode?.trim()
    ? `Ma don: ${order.orderCode.startsWith('#') ? order.orderCode : '#' + order.orderCode}`
    : '';
  const datePart = order.deliveryDate?.trim() ? `Ngay giao: ${order.deliveryDate}` : '';
  if (codePart && datePart) lines.push(`${codePart} - ${datePart}`);
  else if (codePart) lines.push(codePart);
  else if (datePart) lines.push(datePart);

  if (order.customerName?.trim()) {
    const phonePart = order.phone?.trim() ? ` (${order.phone.trim()})` : '';
    lines.push(`Khach hang: ${order.customerName.trim()}${phonePart}`);
  }
  if (order.address?.trim()) {
    lines.push(`Dia chi: ${order.address.trim()}`);
  }
  if (order.productName?.trim()) {
    lines.push(`May: ${order.productName.trim()}`);
  }
  if (fields.showWarranty && order.warranty?.trim()) {
    lines.push(`Bao hanh: ${order.warranty.trim()}`);
  }

  const depositAmt = order.paymentDeposit ? order.paymentDeposit.amount : order.depositAmount;
  const remainingAmt = order.paymentRemaining ? order.paymentRemaining.amount : order.remainingAmount;
  const showShippingLine = fields.showMachinePrice && (order.shippingFee || 0) > 0;
  const showPriceLine = fields.showMachinePrice && order.totalPrice > 0;
  const showDepositLine = fields.showDeposit && depositAmt > 0;
  const showRemainingLine = fields.showRemaining && remainingAmt > 0;
  const hasAnyPrice = showShippingLine || showPriceLine || showDepositLine || showRemainingLine;

  if (hasAnyPrice) {
    lines.push(divider);
  }

  if (showShippingLine) {
    const payerText = order.shippingPayer === 'owner' ? 'Chu tra' : 'Khach tra';
    const shipMethod = order.shippingPaymentMethod === 'transfer' ? 'Chuyen khoan' : 'Tien mat';
    lines.push(
      `Phi van chuyen: ${formatVND(order.shippingFee).replace('₫', 'd')} (${payerText} - ${shipMethod})`
    );
  }
  if (showPriceLine) {
    lines.push(`Tong tien: ${formatVND(order.totalPrice).replace('₫', 'd')}`);
  }

  if (showDepositLine) {
    if (order.paymentDeposit?.method === 'transfer') {
      const bankParts = [
        order.paymentDeposit.bankName?.trim(),
        order.paymentDeposit.accountNumber?.trim(),
        order.paymentDeposit.accountName?.trim(),
      ].filter(Boolean);
      const bankSuffix = bankParts.length > 0 ? ` - ${bankParts.join(' - ')}` : '';
      lines.push(
        `Da coc: ${formatVND(depositAmt).replace('₫', 'd')} (Chuyen khoan${bankSuffix})`
      );
    } else {
      const methodText = order.depositMethod === 'transfer' ? 'Chuyen khoan' : 'Tien mat';
      lines.push(`Da coc: ${formatVND(depositAmt).replace('₫', 'd')} (${methodText})`);
    }
  }

  if (showRemainingLine) {
    if (order.paymentRemaining?.method === 'transfer') {
      const bankParts = [
        order.paymentRemaining.bankName?.trim(),
        order.paymentRemaining.accountNumber?.trim(),
        order.paymentRemaining.accountName?.trim(),
      ].filter(Boolean);
      const bankSuffix = bankParts.length > 0 ? ` - ${bankParts.join(' - ')}` : '';
      lines.push(
        `Con lai: ${formatVND(remainingAmt).replace('₫', 'd')} (Chuyen khoan${bankSuffix})`
      );
    } else {
      const methodText =
        order.remainingMethod === 'transfer'
          ? 'Chuyen khoan'
          : order.remainingMethod === 'cod'
            ? 'COD'
            : 'Tien mat';
      lines.push(`Con lai: ${formatVND(remainingAmt).replace('₫', 'd')} (${methodText})`);
    }
  }

  lines.push(divider);
  if (options.templateId === 'warranty_handover' && fields.showWarranty) {
    lines.push('Luu y: Kiem tra may day du truoc khi nhan.');
    lines.push(divider);
  }
  if (options.includeSignature) {
    lines.push(
      options.templateId === 'classic_table'
        ? 'Khach hang ky          Nguoi lap phieu'
        : 'Nguoi lap phieu / Xac nhan'
    );
    lines.push('');
  }
  lines.push(ownerName || 'Tran Vi Luong');
  if (fields.showFragileNotice) {
    lines.push('='.repeat(lineWidth));
    lines.push('LUU Y: HANG DE VO!!! XIN NHE TAY');
    lines.push('='.repeat(lineWidth));
  }
  lines.push('');
  lines.push('');

  return lines.map((l) => stripVietnameseForThermal(l));
}

export async function printOrderViaBluetooth(params: {
  printer: SavedBluetoothPrinter | null;
  order: Order;
  ownerName: string;
  options: PrintOptionsConfig;
}): Promise<{ ok: boolean; reason?: 'NO_PRINTER' | 'ERROR'; message: string }> {
  const { printer, order, ownerName, options } = params;
  if (!printer) {
    return { ok: false, reason: 'NO_PRINTER', message: 'Chưa kết nối máy in' };
  }

  const lines = buildOrderLinesForEscPos(order, ownerName, options);
  const singleCopyText = lines.join('\n');
  const fullPayloadText =
    options.copies === 2
      ? `${singleCopyText}\n--- LIEN 2 ---\n${singleCopyText}`
      : singleCopyText;

  // 1. Native Capacitor Android ESC/POS Socket Print
  const bridge = getBridge();
  if (bridge && printer.source === 'capacitor') {
    try {
      const res = await bridge.printEscPos({
        address: printer.address,
        text: fullPayloadText,
      });
      if (!res.printed) {
        return {
          ok: false,
          reason: 'NO_PRINTER',
          message: 'Chưa kết nối máy in Bluetooth. Vui lòng kiểm tra lại kết nối.',
        };
      }
      return { ok: true, message: `Đã gửi lệnh in tới ${printer.name}` };
    } catch {
      return {
        ok: false,
        reason: 'NO_PRINTER',
        message: 'Chưa kết nối máy in',
      };
    }
  }

  // 2. Web Bluetooth GATT Print
  if (activeWebBluetoothDevice && activeWebBluetoothDevice.gatt) {
    try {
      const server = activeWebBluetoothDevice.gatt.connected
        ? activeWebBluetoothDevice.gatt
        : await activeWebBluetoothDevice.gatt.connect();
      const services = await server.getPrimaryServices();
      let writableChar: WebBluetoothGattCharacteristic | null = null;
      for (const service of services) {
        const chars = await service.getCharacteristics();
        const found = chars.find(
          (c) => c.properties?.write || c.properties?.writeWithoutResponse
        );
        if (found) {
          writableChar = found;
          break;
        }
      }
      if (!writableChar) {
        return {
          ok: false,
          reason: 'NO_PRINTER',
          message: 'Chưa kết nối máy in (không tìm thấy kênh ghi ESC/POS)',
        };
      }

      // ESC @ init + text + GS V cut
      const initCmd = new Uint8Array([0x1b, 0x40]);
      const textBytes = new TextEncoder().encode(fullPayloadText + '\n\n\n');
      const cutCmd = new Uint8Array([0x1d, 0x56, 0x41, 0x10]);
      const combined = new Uint8Array(initCmd.length + textBytes.length + cutCmd.length);
      combined.set(initCmd, 0);
      combined.set(textBytes, initCmd.length);
      combined.set(cutCmd, initCmd.length + textBytes.length);

      // Chunk in 20-byte BLE packets
      const chunkSize = 20;
      for (let i = 0; i < combined.length; i += chunkSize) {
        const chunk = combined.slice(i, i + chunkSize);
        if (writableChar.writeValueWithoutResponse) {
          await writableChar.writeValueWithoutResponse(chunk);
        } else if (writableChar.writeValueWithResponse) {
          await writableChar.writeValueWithResponse(chunk);
        } else if (writableChar.writeValue) {
          await writableChar.writeValue(chunk);
        }
      }

      return { ok: true, message: `Đã gửi lệnh in ESC/POS tới ${printer.name}` };
    } catch {
      return {
        ok: false,
        reason: 'NO_PRINTER',
        message: 'Chưa kết nối máy in',
      };
    }
  }

  return {
    ok: false,
    reason: 'NO_PRINTER',
    message: 'Chưa kết nối máy in',
  };
}

export async function printOrderViaWifi(params: {
  printer: SavedWifiPrinter;
  order: Order;
  ownerName: string;
  options: PrintOptionsConfig;
}): Promise<{ ok: boolean; message: string }> {
  const { printer, order, ownerName, options } = params;
  const host = printer.host?.trim();
  const port = Number(printer.port) || 9100;
  if (!host) {
    return { ok: false, message: 'Anh chưa nhập địa chỉ IP máy in Wi-Fi.' };
  }

  const lines = buildOrderLinesForEscPos(order, ownerName, options);
  const singleCopyText = lines.join('\n');
  const fullPayloadText =
    options.copies === 2
      ? `${singleCopyText}\n--- LIEN 2 ---\n${singleCopyText}`
      : singleCopyText;

  if (isNativeAndroid()) {
    const res = await nativePrintWifiEscPos({ host, port, text: fullPayloadText });
    if (res?.printed) {
      saveWifiPrinter({ ...printer, host, port, connectedAt: new Date().toISOString() });
      return { ok: true, message: `Đã gửi lệnh in qua Wi-Fi (${host}:${port})` };
    }
    return {
      ok: false,
      message:
        res?.error ||
        `Không kết nối được máy in Wi-Fi tại ${host}:${port}. Anh kiểm tra lại IP hoặc dùng In hệ thống Android.`,
    };
  }

  return {
    ok: false,
    message:
      'Trên trình duyệt web không mở socket TCP 9100 trực tiếp được. Anh dùng nút In hệ thống / Trình duyệt bên dưới hoặc chạy trên APK Android.',
  };
}

