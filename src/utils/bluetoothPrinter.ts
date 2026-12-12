import { Order } from '../types/app';
import {
  getBridge,
  isNativeAndroid,
  nativeGetBluetoothStatus,
  nativeRequestEnableBluetooth,
} from './capacitorBridge';
import { formatVND } from './format';

export const SAVED_BT_PRINTER_KEY = 'vl_saved_bt_printer';

export type PrintPaperSize = '58mm' | '80mm' | 'A4' | 'A5' | '100x150mm' | 'custom';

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

function buildOrderLinesForEscPos(
  order: Order,
  ownerName: string,
  options: PrintOptionsConfig
): string[] {
  const lineWidth =
    options.paperSize === '58mm'
      ? 32
      : options.paperSize === '80mm'
        ? 48
        : options.paperSize === 'custom' && options.customWidthMm < 68
          ? 32
          : 48;
  const divider = '-'.repeat(lineWidth);
  const lines: string[] = [];

  lines.push('PHIEU BAN HANG');
  lines.push('VI LUONG BUSINESS');
  lines.push(divider);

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
  if (order.warranty?.trim()) {
    lines.push(`Bao hanh: ${order.warranty.trim()}`);
  }

  const depositAmt = order.paymentDeposit ? order.paymentDeposit.amount : order.depositAmount;
  const remainingAmt = order.paymentRemaining ? order.paymentRemaining.amount : order.remainingAmount;
  const hasAnyPrice =
    order.totalPrice > 0 ||
    (order.shippingFee || 0) > 0 ||
    depositAmt > 0 ||
    remainingAmt > 0;

  if (hasAnyPrice) {
    lines.push(divider);
  }

  if (order.shippingFee > 0) {
    lines.push(`Phi van chuyen: ${formatVND(order.shippingFee).replace('₫', 'd')}`);
  }
  if (order.totalPrice > 0) {
    lines.push(`Tong tien: ${formatVND(order.totalPrice).replace('₫', 'd')}`);
  }

  if (depositAmt > 0) {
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

  if (remainingAmt > 0) {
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
  if (options.includeSignature) {
    lines.push('Nguoi lap phieu / Xac nhan');
    lines.push('');
  }
  lines.push(ownerName || 'Tran Vi Luong');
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
