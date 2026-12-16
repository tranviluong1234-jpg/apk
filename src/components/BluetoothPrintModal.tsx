import React, { useEffect, useState } from 'react';
import { Order, SavedWifiPrinter } from '../types/app';
import {
  buildOrderLinesForEscPos,
  checkBluetoothAvailability,
  clearSavedBluetoothPrinter,
  connectToBluetoothPrinter,
  DEFAULT_PRINT_FIELDS,
  getSavedBluetoothPrinter,
  getSavedWifiPrinter,
  INVOICE_TEMPLATES,
  InvoiceTemplateId,
  isWebBluetoothSupported,
  openSystemBluetoothSettings,
  printOrderViaBluetooth,
  PrintFieldsSelection,
  PrintOptionsConfig,
  PrintPaperSize,
  requestEnableSystemBluetooth,
  SavedBluetoothPrinter,
  saveInvoiceTemplateId,
  savePrintFields,
  saveWifiPrinter,
  scanNearbyPrinters,
  SUPPORTED_THERMAL_BRANDS,
} from '../utils/bluetoothPrinter';
import { Icon3D } from './Icon3D';
import { LiquidToggle } from './LiquidControls';
import { audioTaskManager } from '../services/audioTaskManager';
import {
  createUnifiedSpeechRecCtor,
  isNativeAndroid,
  nativePrintOverWifi,
  nativeScanWifiPrinters,
  nativeTestWifiPrinter,
} from '../utils/capacitorBridge';

interface BluetoothPrintModalProps {
  isOpen: boolean;
  order: Order;
  ownerName: string;
  printOptions: PrintOptionsConfig;
  defaultWifiPrinter?: SavedWifiPrinter | null;
  speakPrompts?: boolean;
  onChangePrintOptions: (next: PrintOptionsConfig) => void;
  onSavePdf: () => void;
  onSaveJpg: () => void;
  onOpenFilePrint?: () => void;
  onClose: () => void;
  onSpeakAction: (text: string) => void;
}

type PrintStep = 1 | 2 | 3;

const PAPER_CHOICES: Array<{
  id: PrintPaperSize;
  title: string;
  desc: string;
  aspectClass: string;
}> = [
  {
    id: '58mm',
    title: 'Khổ 58mm',
    desc: 'In bill nhỏ, in nhanh, không in hình ảnh to',
    aspectClass: 'w-7 h-10',
  },
  {
    id: '80mm',
    title: 'Khổ 80mm',
    desc: 'In bill vừa, in hình ảnh nhỏ',
    aspectClass: 'w-9 h-11',
  },
  {
    id: 'A4',
    title: 'Khổ A4',
    desc: 'In đầy đủ như hình mẫu, có hình ảnh JPG, có chữ ký, có logo',
    aspectClass: 'w-10 h-12',
  },
  {
    id: 'A5',
    title: 'Khổ A5',
    desc: 'In nửa tờ A4, gọn',
    aspectClass: 'w-9 h-10',
  },
  {
    id: '100x150mm',
    title: 'Khổ 100x150mm',
    desc: 'In tem dán máy',
    aspectClass: 'w-8 h-11',
  },
  {
    id: 'custom',
    title: 'Khổ tùy chọn',
    desc: 'Cho nhập chiều rộng mm',
    aspectClass: 'w-10 h-10',
  },
];

export const BluetoothPrintModal: React.FC<BluetoothPrintModalProps> = ({
  isOpen,
  order,
  ownerName,
  printOptions,
  defaultWifiPrinter,
  speakPrompts = true,
  onChangePrintOptions,
  onSavePdf,
  onSaveJpg,
  onOpenFilePrint,
  onClose,
  onSpeakAction,
}) => {
  const [transportTab, setTransportTab] = useState<'bluetooth' | 'wifi'>('bluetooth');
  const [step, setStep] = useState<PrintStep>(1);
  const [btEnabled, setBtEnabled] = useState(false);
  const [btSupported, setBtSupported] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<SavedBluetoothPrinter[]>([]);
  const [connectedPrinter, setConnectedPrinter] = useState<SavedBluetoothPrinter | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [printing, setPrinting] = useState(false);
  const [listeningBtAnswer, setListeningBtAnswer] = useState(false);
  const [templateCatFilter, setTemplateCatFilter] = useState<string>('all');

  // Wi-Fi / LAN ESC/POS RAW TCP (Port 9100) state
  const [wifiIp, setWifiIp] = useState(() => defaultWifiPrinter?.ip || getSavedWifiPrinter()?.ip || '');
  const [wifiPort, setWifiPort] = useState(() => defaultWifiPrinter?.port || getSavedWifiPrinter()?.port || 9100);
  const [wifiName, setWifiName] = useState(() => defaultWifiPrinter?.name || getSavedWifiPrinter()?.name || 'Máy in Wi-Fi / LAN');
  const [wifiScanning, setWifiScanning] = useState(false);
  const [wifiDevices, setWifiDevices] = useState<Array<{ name: string; ip: string; port: number }>>([]);
  const [wifiTesting, setWifiTesting] = useState(false);

  const btRecRef = React.useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      try {
        btRecRef.current?.stop();
      } catch {
        // Ignore
      }
      setListeningBtAnswer(false);
      return;
    }
    setErrorMsg('');
    setStatusMsg('');

    let autoListenTimer: number | null = null;
    const saved = getSavedBluetoothPrinter();
    checkBluetoothAvailability().then((info) => {
      setBtSupported(info.supported);
      setBtEnabled(info.enabled);
      if (saved && info.enabled) {
        setConnectedPrinter(saved);
        setDevices([saved]);
        setStatusMsg(`Đã kết nối với ${saved.name} ✓`);
        setStep(3);
      } else if (info.enabled) {
        setConnectedPrinter(null);
        setDevices(saved ? [saved] : []);
        setStatusMsg('Bluetooth đang bật. Bấm quét để tìm máy in.');
        setStep(2);
      } else {
        setConnectedPrinter(null);
        setDevices([]);
        setStep(1);
        setStatusMsg(
          info.requiresConnectPermission
            ? 'Ứng dụng cần quyền Thiết bị ở gần (Bluetooth) để kiểm tra và bật Bluetooth.'
            : 'Bluetooth đang tắt.'
        );
        if (speakPrompts !== false && transportTab === 'bluetooth') {
          onSpeakAction('Anh chưa bật Bluetooth. Anh có muốn bật Bluetooth không?');
          autoListenTimer = window.setTimeout(() => {
            handleListenBtYesNo();
          }, 2600);
        }
      }
    });
    return () => {
      if (autoListenTimer !== null) {
        window.clearTimeout(autoListenTimer);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleScanWifi = async () => {
    setWifiScanning(true);
    setErrorMsg('');
    setStatusMsg('Đang quét máy in Wi-Fi / LAN trên mạng nội bộ...');
    const res = await nativeScanWifiPrinters();
    setWifiScanning(false);
    if (res.printers && res.printers.length > 0) {
      setWifiDevices(res.printers);
      const first = res.printers[0];
      setWifiIp(first.ip);
      setWifiPort(first.port || 9100);
      setWifiName(first.name);
      setStatusMsg(`Tìm thấy ${res.printers.length} máy in Wi-Fi / LAN.`);
    } else {
      setStatusMsg('');
      setErrorMsg(
        res.error ||
          'Chưa tìm thấy máy in Wi-Fi tự động. Anh có thể nhập IP máy in (VD: 192.168.1.200) và cổng 9100.'
      );
    }
  };

  const handleTestWifi = async () => {
    const cleanIp = wifiIp.trim();
    if (!cleanIp) {
      setErrorMsg('Vui lòng nhập địa chỉ IP máy in Wi-Fi.');
      return;
    }
    setWifiTesting(true);
    setErrorMsg('');
    setStatusMsg(`Đang kiểm tra kết nối TCP tới ${cleanIp}:${wifiPort}...`);
    const res = await nativeTestWifiPrinter(cleanIp, wifiPort);
    setWifiTesting(false);
    if (res.reachable) {
      const saved: SavedWifiPrinter = {
        id: `wifi-${cleanIp}-${wifiPort}`,
        name: wifiName.trim() || `Máy in ${cleanIp}`,
        ip: cleanIp,
        port: wifiPort || 9100,
        lastConnectedAt: new Date().toISOString(),
      };
      saveWifiPrinter(saved);
      setStatusMsg(`Kết nối thành công tới ${saved.name} (${cleanIp}:${wifiPort}) ✓`);
    } else {
      setStatusMsg('');
      setErrorMsg(res.error || `Không kết nối được tới ${cleanIp}:${wifiPort}. Kiểm tra cùng mạng Wi-Fi và bật máy in.`);
    }
  };

  const handlePrintViaWifi = async () => {
    const cleanIp = wifiIp.trim();
    if (!cleanIp) {
      setErrorMsg('Vui lòng nhập IP máy in Wi-Fi hoặc chọn máy in từ danh sách quét.');
      return;
    }
    setPrinting(true);
    setErrorMsg('');
    const lines = buildOrderLinesForEscPos(order, ownerName, printOptions);
    const singleCopy = lines.join('\n');
    const payload =
      printOptions.copies === 2 ? `${singleCopy}\n--- LIEN 2 ---\n${singleCopy}` : singleCopy;
    const res = await nativePrintOverWifi({
      ip: cleanIp,
      port: wifiPort || 9100,
      text: payload,
      copies: printOptions.copies,
    });
    setPrinting(false);
    if (res.printed) {
      const saved: SavedWifiPrinter = {
        id: `wifi-${cleanIp}-${wifiPort}`,
        name: wifiName.trim() || `Máy in ${cleanIp}`,
        ip: cleanIp,
        port: wifiPort || 9100,
        lastConnectedAt: new Date().toISOString(),
      };
      saveWifiPrinter(saved);
      setStatusMsg(`Đã gửi lệnh in qua Wi-Fi (${cleanIp}:${wifiPort}) ✓`);
      if (speakPrompts) onSpeakAction('Đã gửi lệnh in qua Wi-Fi thành công rồi anh');
    } else {
      setStatusMsg('');
      setErrorMsg(res.error || 'Chưa gửi được lệnh in qua Wi-Fi. Kiểm tra IP và cổng 9100.');
    }
  };

  const runScan = async () => {
    setScanning(true);
    setErrorMsg('');
    setStatusMsg('Đang quét tìm máy in...');
    const res = await scanNearbyPrinters();
    setScanning(false);

    if (res.devices.length > 0) {
      setDevices((prev) => {
        const merged = [...res.devices];
        for (const p of prev) {
          if (!merged.some((m) => m.address === p.address)) merged.push(p);
        }
        return merged;
      });
      setStatusMsg(`Tìm thấy ${res.devices.length} thiết bị máy in Bluetooth.`);
      if (speakPrompts) {
        onSpeakAction(
          `Đã tìm thấy máy in ${res.devices[0].name}, vui lòng bấm vào để kết nối`
        );
      }
    } else {
      setStatusMsg('');
      const msg =
        res.error ||
        'Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?';
      setErrorMsg(msg);
      onSpeakAction('Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?');
    }
  };

  const handleToggleBluetooth = async () => {
    setErrorMsg('');
    if (!btEnabled) {
      setStatusMsg('Đang gửi yêu cầu bật Bluetooth hệ thống...');
      const res = await requestEnableSystemBluetooth();
      if (res.enabled) {
        setBtEnabled(true);
        setStep(2);
        setStatusMsg('Bluetooth đã bật. Đang quét máy in...');
        if (speakPrompts !== false) {
          onSpeakAction('Bluetooth đã bật, đang quét tìm máy in.');
        }
        await runScan();
      } else {
        setBtEnabled(false);
        const reason = res.cancelled
          ? 'Anh đã hủy yêu cầu bật Bluetooth. Bluetooth hiện vẫn đang tắt.'
          : res.error || 'Chưa thể bật Bluetooth. Vui lòng bật trong Cài đặt Android.';
        setStatusMsg('');
        setErrorMsg(reason);
        if (speakPrompts !== false) {
          onSpeakAction(reason);
        }
      }
    } else {
      // Android 13+ prohibits silently disabling Bluetooth from apps — direct user honestly to system settings
      openSystemBluetoothSettings();
      setStatusMsg('Android yêu cầu tắt Bluetooth thủ công trong bảng Cài đặt hệ thống.');
    }
  };

  const handleDeclineBluetooth = () => {
    if (speakPrompts) {
      onSpeakAction('Vậy anh lưu PDF hoặc lưu JPG nhé');
    }
    setStep(3);
  };

  const handleListenBtYesNo = () => {
    const SpeechRec = createUnifiedSpeechRecCtor();
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = 'vi-VN';
      rec.interimResults = false;
      btRecRef.current = rec;
      setListeningBtAnswer(true);
      audioTaskManager.beginListening(true);
      rec.onresult = (e) => {
        const txt = (e.results?.[0]?.[0]?.transcript || '').toLowerCase();
        setListeningBtAnswer(false);
        audioTaskManager.endListening();
        if (
          txt.includes('không') ||
          txt.includes('thôi') ||
          txt.includes('hủy') ||
          txt.includes('khỏi') ||
          txt.includes('để sau')
        ) {
          handleDeclineBluetooth();
        } else if (
          txt.includes('có') ||
          txt.includes('đồng ý') ||
          txt.includes('bật bluetooth') ||
          txt.includes('bật lên') ||
          txt.includes('bật') ||
          txt.includes('ok')
        ) {
          if (!btEnabled) void handleToggleBluetooth();
          else {
            setStep(2);
            runScan();
          }
        }
      };
      rec.onerror = () => {
        setListeningBtAnswer(false);
        audioTaskManager.endListening();
      };
      rec.onend = () => {
        setListeningBtAnswer(false);
        audioTaskManager.endListening();
      };
      rec.start();
    } catch {
      setListeningBtAnswer(false);
      audioTaskManager.endListening();
    }
  };

  const handleConnectPrinter = async (printer: SavedBluetoothPrinter) => {
    setErrorMsg('');
    const res = await connectToBluetoothPrinter(printer);
    if (!res.connected) {
      setErrorMsg(res.error || 'Không kết nối được với máy in.');
      return;
    }
    setConnectedPrinter(printer);
    setStatusMsg(`Đã kết nối với ${printer.name} ✓`);
    if (speakPrompts) {
      onSpeakAction(`Đã kết nối với máy in ${printer.name} rồi anh`);
    }
    setStep(3);
  };

  const handlePrintNow = async () => {
    if (!btEnabled) {
      setErrorMsg('Anh chưa bật Bluetooth, anh có muốn em bật giùm không?');
      onSpeakAction('Anh chưa bật Bluetooth, anh có muốn em bật giùm không?');
      setStep(1);
      return;
    }

    if (!connectedPrinter) {
      setErrorMsg('Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?');
      onSpeakAction('Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?');
      setStep(2);
      return;
    }

    setPrinting(true);
    setErrorMsg('');
    const result = await printOrderViaBluetooth({
      printer: connectedPrinter,
      order,
      ownerName,
      options: printOptions,
    });
    setPrinting(false);

    if (!result.ok) {
      setErrorMsg(result.message || 'Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?');
      onSpeakAction('Em không tìm thấy máy in, anh kiểm tra máy in đã bật chưa?');
      if (result.reason === 'NO_PRINTER') {
        setConnectedPrinter(null);
        setStep(2);
      }
      return;
    }

    setStatusMsg(`${result.message} ✓`);
    if (speakPrompts) {
      onSpeakAction('Đã in xong rồi anh');
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="app-card w-full sm:max-w-xl rounded-t-[28px] sm:rounded-[28px] p-5 sm:p-6 space-y-4 max-h-[90vh] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + 3 Step Progress */}
        <div className="space-y-3 shrink-0">
          <div className="w-12 h-1.5 rounded-full bg-white/70 mx-auto sm:hidden" />
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name={transportTab === 'wifi' ? 'print' : 'bluetooth'} size={48} />
              <div>
                <h3 className="text-base font-extrabold">
                  {transportTab === 'wifi' ? 'In phiếu qua Wi-Fi / LAN' : 'In phiếu qua Bluetooth'}
                </h3>
                <p className="text-xs app-text-muted">
                  {transportTab === 'wifi'
                    ? 'Kết nối IP / mDNS cổng RAW 9100 · Hỗ trợ 20 mẫu'
                    : step === 1
                      ? 'Bước IN 1 — Bật Bluetooth'
                      : step === 2
                        ? 'Bước IN 2 — Quét tìm máy in'
                        : 'Bước IN 3 — Chọn mẫu, khổ in & Tùy chọn'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenFilePrint && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFilePrint();
                  }}
                  className="btn-glass-secondary min-h-[36px] px-2.5 text-[11px] font-bold cursor-pointer"
                >
                  In từ File
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTransportTab('bluetooth')}
              className={`py-2 px-3 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                transportTab === 'bluetooth'
                  ? 'bg-gradient-to-r from-indigo-500/25 via-purple-500/25 to-pink-500/25 border-white shadow-sm'
                  : 'app-card-muted opacity-75'
              }`}
            >
              Bluetooth ESC/POS
            </button>
            <button
              type="button"
              onClick={() => setTransportTab('wifi')}
              className={`py-2 px-3 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                transportTab === 'wifi'
                  ? 'bg-gradient-to-r from-sky-500/25 via-indigo-500/25 to-violet-500/25 border-white shadow-sm'
                  : 'app-card-muted opacity-75'
              }`}
            >
              Wi-Fi / LAN (9100)
            </button>
          </div>

          {transportTab === 'bluetooth' && (
            <div className="grid grid-cols-3 gap-2">
              {[
                { n: 1 as PrintStep, label: '1. Bluetooth' },
                { n: 2 as PrintStep, label: '2. Máy in' },
                { n: 3 as PrintStep, label: '3. Mẫu & Khổ in' },
              ].map((item) => (
                <button
                  key={item.n}
                  type="button"
                  onClick={() => setStep(item.n)}
                  className={`py-2 px-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                    step === item.n
                      ? 'bg-gradient-to-r from-indigo-500/25 via-purple-500/25 to-pink-500/25 border-white shadow-sm'
                      : 'app-card-muted opacity-70'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-0.5">
          {errorMsg && (
            <div className="p-3 rounded-2xl bg-red-500/20 border border-red-400/65 text-xs font-extrabold text-red-700 dark:text-red-200 space-y-2">
              <p>⚠️ {errorMsg}</p>
              <div className="flex flex-wrap gap-1.5">
                {!btEnabled && (
                  <button
                    type="button"
                    onClick={handleToggleBluetooth}
                    className="btn-glass-3d px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
                  >
                    Bật Bluetooth giùm
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setStep(2);
                    runScan();
                  }}
                  className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                >
                  Quét lại máy in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSaveJpg();
                  }}
                  className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                >
                  Lưu JPG
                </button>
              </div>
            </div>
          )}

          {statusMsg && (
            <div className="p-3 rounded-2xl bg-emerald-500/18 border border-emerald-400/55 text-xs font-extrabold text-emerald-800 dark:text-emerald-200">
              {statusMsg}
            </div>
          )}

          {/* WI-FI / LAN PRINTER PANEL */}
          {transportTab === 'wifi' && (
            <div className="space-y-3">
              <div className="app-card-muted p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-extrabold">Kết nối máy in Wi-Fi / LAN (RAW TCP)</p>
                    <p className="text-[11px] app-text-muted">
                      {isNativeAndroid()
                        ? 'Hỗ trợ quét mDNS hoặc nhập IP cố định (cổng chuẩn 9100).'
                        : 'Trên Android APK in thẳng TCP 9100; trên trình duyệt có thể dùng Lưu PDF / In hệ thống.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleScanWifi()}
                    disabled={wifiScanning}
                    className="btn-glass-3d min-h-[38px] px-3 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    {wifiScanning ? 'Đang quét Wi-Fi...' : 'Quét máy in Wi-Fi'}
                  </button>
                </div>

                {wifiDevices.length > 0 && (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {wifiDevices.map((d) => (
                      <button
                        key={`${d.ip}:${d.port}`}
                        type="button"
                        onClick={() => {
                          setWifiName(d.name);
                          setWifiIp(d.ip);
                          setWifiPort(d.port || 9100);
                        }}
                        className="w-full p-2.5 rounded-xl border border-white/60 bg-white/50 dark:bg-white/10 flex items-center justify-between text-xs font-bold cursor-pointer"
                      >
                        <span className="truncate">{d.name}</span>
                        <span className="font-mono text-[11px] opacity-80 shrink-0">
                          {d.ip}:{d.port || 9100}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="font-bold">Địa chỉ IP máy in</label>
                    <input
                      type="text"
                      value={wifiIp}
                      onChange={(e) => setWifiIp(e.target.value)}
                      placeholder="192.168.1.200"
                      className="w-full min-h-[40px] px-3 font-mono app-input"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="font-bold">Cổng TCP</label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={wifiPort}
                      onChange={(e) => setWifiPort(Number(e.target.value) || 9100)}
                      className="w-full min-h-[40px] px-3 font-mono app-input"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestWifi()}
                    disabled={wifiTesting}
                    className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {wifiTesting ? 'Đang thử kết nối...' : 'Kiểm tra kết nối IP'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePrintViaWifi()}
                    disabled={printing}
                    className="btn-glass-3d flex-1 min-h-[38px] px-4 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    {printing ? 'Đang gửi qua Wi-Fi...' : 'In phiếu ngay qua Wi-Fi'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP IN 1: ENABLE BLUETOOTH */}
          {transportTab === 'bluetooth' && step === 1 && (
            <div className="app-card-muted p-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-extrabold">Cần bật Bluetooth để kết nối máy in</p>
                  <p className="text-xs font-bold app-text-muted">
                    Trạng thái:{' '}
                    <span className={btEnabled ? 'text-emerald-600' : 'text-amber-600'}>
                      {btEnabled ? 'Bluetooth đang bật' : 'Bluetooth đang tắt'}
                    </span>
                  </p>
                </div>
                <LiquidToggle
                  checked={btEnabled}
                  onChange={handleToggleBluetooth}
                  ariaLabel="Bật hoặc tắt Bluetooth"
                />
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!btEnabled) {
                      handleToggleBluetooth();
                    } else {
                      setStep(2);
                      runScan();
                    }
                  }}
                  className="btn-glass-3d flex-1 min-h-[46px] px-4 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Icon3D name="bluetooth" size={28} />
                  <span>{btEnabled ? 'Có — Quét máy in' : 'Có — Bật Bluetooth'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDeclineBluetooth}
                  className="btn-glass-secondary min-h-[46px] px-4 text-xs font-extrabold cursor-pointer"
                >
                  Không — Lưu PDF / JPG
                </button>

                <button
                  type="button"
                  onClick={handleListenBtYesNo}
                  className="btn-glass-secondary min-h-[46px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Icon3D name="mic" size={28} />
                  <span>{listeningBtAnswer ? 'Đang nghe Có/Không...' : 'Nói Có / Không'}</span>
                </button>

                {(!btSupported || !isWebBluetoothSupported()) && (
                  <button
                    type="button"
                    onClick={() => {
                      openSystemBluetoothSettings();
                      setErrorMsg('Hãy bật Bluetooth trong Cài đặt thiết bị hoặc dùng nút Lưu PDF / Lưu đơn JPG nếu chưa có máy in.');
                    }}
                    className="btn-glass-secondary min-h-[46px] px-4 text-xs font-bold cursor-pointer"
                  >
                    Mở Cài đặt Bluetooth
                  </button>
                )}
              </div>

              <div className="pt-1 border-t border-white/40 flex flex-wrap gap-2 justify-between items-center">
                <span className="text-[11px] app-text-muted">
                  Hỗ trợ: {SUPPORTED_THERMAL_BRANDS.join(', ')}...
                </span>
                <button
                  type="button"
                  onClick={handleDeclineBluetooth}
                  className="text-xs font-extrabold text-purple-700 dark:text-purple-300 underline cursor-pointer"
                >
                  Chưa có máy in? Chọn Lưu PDF / JPG →
                </button>
              </div>
            </div>
          )}

          {/* STEP IN 2: SCAN & CONNECT PRINTERS */}
          {transportTab === 'bluetooth' && step === 2 && (
            <div className="space-y-3">
              <div className="app-card-muted p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center bg-white/60 border border-white shrink-0 ${
                      scanning ? 'animate-spin' : ''
                    }`}
                  >
                    <Icon3D name="sync" size={28} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-extrabold">
                      {scanning ? 'Đang quét tìm máy in...' : 'Danh sách máy in Bluetooth'}
                    </p>
                    <p className="text-[11px] app-text-muted">
                      ESC/POS: {SUPPORTED_THERMAL_BRANDS.slice(0, 5).join(', ')}...
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={runScan}
                  disabled={scanning}
                  className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-bold cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {scanning ? 'Đang quét...' : 'Quét lại'}
                </button>
              </div>

              {devices.length === 0 && !scanning ? (
                <div className="app-card-muted p-4 text-center space-y-2.5">
                  <p className="text-xs font-bold app-text-muted">
                    Chưa tìm thấy máy in nào. Bấm &quot;Quét lại&quot; để chọn máy in Bluetooth hoặc mở Cài đặt Bluetooth ghép đôi trước.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSystemBluetoothSettings()}
                      className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Mở Cài đặt Bluetooth
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer"
                    >
                      Sang Bước 3 (Lưu PDF / JPG)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {devices.map((printer) => {
                    const isConnected = connectedPrinter?.address === printer.address;
                    return (
                      <div
                        key={printer.address}
                        className="app-card-muted p-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <Icon3D name="print" size={36} className="shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-extrabold truncate">{printer.name}</p>
                            <p className="text-[11px] font-mono app-text-muted truncate">
                              MAC: {printer.address} · Sóng {printer.signal || 90}%
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleConnectPrinter(printer)}
                          className={`${
                            isConnected ? 'btn-glass-secondary' : 'btn-glass-3d'
                          } min-h-[38px] px-3.5 text-xs font-bold cursor-pointer shrink-0`}
                        >
                          {isConnected ? 'Đã kết nối ✓' : 'Kết nối'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* STEP IN 3: PAPER SIZE & PRINT OPTIONS */}
          {(transportTab === 'wifi' || step === 3) && (
            <div className="space-y-4">
              {/* Connected Printer Status Banner (Bluetooth mode) */}
              {transportTab === 'bluetooth' && (
                <div className="app-card-muted p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold truncate">
                      {connectedPrinter
                        ? `Đã kết nối với ${connectedPrinter.name} ✓`
                        : 'Chưa kết nối máy in Bluetooth'}
                    </p>
                    {connectedPrinter && (
                      <p className="text-[11px] font-mono app-text-muted truncate">
                        {connectedPrinter.address} (tự lưu cho lần sau)
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {connectedPrinter ? (
                      <button
                        type="button"
                        onClick={() => {
                          clearSavedBluetoothPrinter();
                          setConnectedPrinter(null);
                          setStatusMsg('');
                          setStep(2);
                        }}
                        className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold cursor-pointer"
                      >
                        Đổi máy
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold cursor-pointer"
                      >
                        Quét máy in
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Selectable 20 Invoice Templates */}
              <div className="app-card-muted p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">
                    Mẫu phiếu in ({INVOICE_TEMPLATES.length} mẫu):
                  </span>
                  <span className="text-[11px] font-bold app-text-muted">
                    {INVOICE_TEMPLATES.find(
                      (t) => t.id === (printOptions.templateId || 'standard')
                    )?.shortLabel || 'Chuẩn Vĩ Lương'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {[
                    { id: 'all', label: 'Tất cả (20)' },
                    { id: 'Phổ thông', label: 'Phổ thông' },
                    { id: 'Nhiệt K58/K80', label: 'Nhiệt K58/K80' },
                    { id: 'Vận chuyển & Cọc', label: 'Vận chuyển & Cọc' },
                    { id: 'Doanh nghiệp & VIP', label: 'Doanh nghiệp & VIP' },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setTemplateCatFilter(cat.id)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold whitespace-nowrap border cursor-pointer ${
                        templateCatFilter === cat.id
                          ? 'bg-violet-600 text-white border-violet-500'
                          : 'bg-white/50 dark:bg-white/10 border-white/60'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                  {INVOICE_TEMPLATES.filter(
                    (tpl) => templateCatFilter === 'all' || tpl.category === templateCatFilter
                  ).map((tpl) => {
                    const activeTpl = (printOptions.templateId || 'standard') === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          saveInvoiceTemplateId(tpl.id as InvoiceTemplateId);
                          onChangePrintOptions({ ...printOptions, templateId: tpl.id });
                        }}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          activeTpl
                            ? 'bg-gradient-to-r from-indigo-500/20 via-purple-500/20 to-pink-500/20 border-white ring-2 ring-purple-400/60 shadow-sm'
                            : 'bg-white/45 dark:bg-white/10 border-white/60 hover:bg-white/65'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: tpl.accentHex }}
                            />
                            <p className="text-xs font-extrabold truncate">{tpl.name}</p>
                          </div>
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/15 shrink-0">
                            {tpl.paperBadge}
                          </span>
                        </div>
                        <p className="text-[11px] app-text-muted leading-snug mt-0.5 line-clamp-2">
                          {tpl.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 6 Checkboxes: Selectable Printable Lines */}
              {(() => {
                const activeFields: PrintFieldsSelection = {
                  ...DEFAULT_PRINT_FIELDS,
                  ...(printOptions.fields || {}),
                };
                const setFields = (nextFields: PrintFieldsSelection) => {
                  savePrintFields(nextFields);
                  onChangePrintOptions({ ...printOptions, fields: nextFields });
                };
                const items: Array<{ key: keyof PrintFieldsSelection; label: string }> = [
                  { key: 'showWarranty', label: 'Bảo hành' },
                  { key: 'showMachinePrice', label: 'Giá máy' },
                  { key: 'showDeposit', label: 'Tiền cọc' },
                  { key: 'showRemaining', label: 'Thanh toán' },
                  { key: 'showSalesHeader', label: 'Phiếu bán hàng' },
                  { key: 'showFragileNotice', label: 'LƯU Ý: HÀNG DỄ VỠ!!! XIN NHẸ TAY' },
                ];
                return (
                  <div className="app-card-muted p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold">Chọn nội dung in trong phiếu:</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setFields({
                              showWarranty: true,
                              showMachinePrice: true,
                              showDeposit: true,
                              showRemaining: true,
                              showSalesHeader: true,
                              showFragileNotice: true,
                            })
                          }
                          className="btn-glass-secondary px-2 py-1 text-[11px] font-bold cursor-pointer"
                        >
                          Chọn tất cả
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setFields({
                              showWarranty: false,
                              showMachinePrice: false,
                              showDeposit: false,
                              showRemaining: false,
                              showSalesHeader: false,
                              showFragileNotice: false,
                            })
                          }
                          className="btn-glass-secondary px-2 py-1 text-[11px] font-bold cursor-pointer"
                        >
                          Bỏ chọn tất cả
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {items.map((item) => (
                        <label
                          key={item.key}
                          className={`flex items-center gap-2 p-2 rounded-xl border border-white/60 bg-white/50 dark:bg-white/10 text-xs font-bold cursor-pointer ${
                            item.key === 'showFragileNotice' ? 'col-span-2 text-rose-700 dark:text-rose-200' : ''
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={activeFields[item.key]}
                            onChange={(e) =>
                              setFields({ ...activeFields, [item.key]: e.target.checked })
                            }
                            className="w-4 h-4 accent-purple-600 rounded shrink-0 cursor-pointer"
                          />
                          <span className="leading-snug">{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* 6 Paper Size 3D Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PAPER_CHOICES.map((paper) => {
                  const active = printOptions.paperSize === paper.id;
                  return (
                    <button
                      key={paper.id}
                      type="button"
                      onClick={() =>
                        onChangePrintOptions({ ...printOptions, paperSize: paper.id })
                      }
                      className={`p-3 rounded-2xl border text-left flex items-center gap-3 cursor-pointer transition-all duration-300 ${
                        active
                          ? 'bg-gradient-to-r from-indigo-500/20 via-purple-500/20 to-pink-500/20 border-white ring-2 ring-purple-400/50 shadow-md'
                          : 'app-card-muted'
                      }`}
                    >
                      {/* Small paper visual illustration */}
                      <div className="w-12 h-12 rounded-xl bg-white/55 border border-white flex items-center justify-center shrink-0 shadow-sm">
                        <div
                          className={`${paper.aspectClass} rounded border-2 ${
                            active
                              ? 'border-purple-600 bg-purple-100'
                              : 'border-slate-400 bg-white'
                          } flex flex-col justify-between p-1`}
                        >
                          <div className="h-1 w-full bg-slate-300 rounded" />
                          <div className="h-1 w-3/4 bg-slate-300 rounded" />
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold">{paper.title}</p>
                        <p className="text-[11px] app-text-muted leading-snug">{paper.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {printOptions.paperSize === 'custom' && (
                <div className="app-card-muted p-3 flex items-center justify-between gap-3">
                  <label className="text-xs font-extrabold">Chiều rộng khổ in (mm):</label>
                  <input
                    type="number"
                    min={30}
                    max={210}
                    value={printOptions.customWidthMm}
                    onChange={(e) =>
                      onChangePrintOptions({
                        ...printOptions,
                        customWidthMm: Math.max(30, Math.min(210, Number(e.target.value) || 80)),
                      })
                    }
                    className="w-28 min-h-[40px] px-3 text-sm font-mono font-bold app-input text-center"
                  />
                </div>
              )}

              {/* Additional Print Options */}
              <div className="app-card-muted p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">Số liên in:</span>
                  <div className="flex gap-2">
                    {([1, 2] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => onChangePrintOptions({ ...printOptions, copies: cnt })}
                        className={`${
                          printOptions.copies === cnt ? 'btn-glass-3d' : 'btn-glass-secondary'
                        } min-h-[34px] px-3 text-xs font-bold cursor-pointer`}
                      >
                        {cnt} liên
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">In hình ảnh JPG:</span>
                  <div className="flex gap-2">
                    {[
                      { val: true, label: 'Có' },
                      { val: false, label: 'Không' },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        onClick={() =>
                          onChangePrintOptions({ ...printOptions, includeImage: opt.val })
                        }
                        className={`${
                          printOptions.includeImage === opt.val
                            ? 'btn-glass-3d'
                            : 'btn-glass-secondary'
                        } min-h-[34px] px-3 text-xs font-bold cursor-pointer`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">In chữ ký:</span>
                  <div className="flex gap-2">
                    {[
                      { val: true, label: 'Có' },
                      { val: false, label: 'Không' },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        onClick={() =>
                          onChangePrintOptions({ ...printOptions, includeSignature: opt.val })
                        }
                        className={`${
                          printOptions.includeSignature === opt.val
                            ? 'btn-glass-3d'
                            : 'btn-glass-secondary'
                        } min-h-[34px] px-3 text-xs font-bold cursor-pointer`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold">In logo ngân hàng:</span>
                  <div className="flex gap-2">
                    {[
                      { val: true, label: 'Có' },
                      { val: false, label: 'Không' },
                    ].map((opt) => (
                      <button
                        key={String(opt.val)}
                        type="button"
                        onClick={() =>
                          onChangePrintOptions({ ...printOptions, includeBankLogo: opt.val })
                        }
                        className={`${
                          printOptions.includeBankLogo === opt.val
                            ? 'btn-glass-3d'
                            : 'btn-glass-secondary'
                        } min-h-[34px] px-3 text-xs font-bold cursor-pointer`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions in Step 3 (and quick fallback) */}
        <div className="pt-2 border-t border-white/40 flex flex-wrap items-center gap-2 shrink-0">
          {transportTab === 'bluetooth' && step === 3 && (
            <button
              type="button"
              onClick={handlePrintNow}
              disabled={printing}
              className="btn-glass-3d flex-1 min-h-[46px] px-4 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Icon3D name="print" size={28} />
              <span>{printing ? 'Đang gửi lệnh in...' : 'In Bluetooth ngay'}</span>
            </button>
          )}
          {transportTab === 'wifi' && (
            <button
              type="button"
              onClick={() => void handlePrintViaWifi()}
              disabled={printing}
              className="btn-glass-3d flex-1 min-h-[46px] px-4 text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Icon3D name="print" size={28} />
              <span>{printing ? 'Đang gửi lệnh in...' : 'In Wi-Fi ngay'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onClose();
              onSavePdf();
            }}
            className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Icon3D name="pdf" size={28} />
            <span>Lưu PDF</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onSaveJpg();
            }}
            className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Icon3D name="camera" size={28} />
            <span>Lưu đơn JPG</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-bold cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
