import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Media } from '@capacitor-community/media';
import React, { useEffect, useRef, useState } from 'react';
import { AppSettings, Order, PaymentDetail } from '../types/app';
import {
  DEFAULT_PRINT_FIELDS,
  getSavedInvoiceTemplateId,
  getSavedPrintFields,
  INVOICE_TEMPLATES,
  InvoiceTemplateId,
  PrintFieldsSelection,
  PrintOptionsConfig,
  saveInvoiceTemplateId,
  savePrintFields,
} from '../utils/bluetoothPrinter';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  isNativeAndroid,
  nativeOpenExternalUrl,
  nativeOpenZalo,
  nativeSaveBinaryFileToDevice,
} from '../utils/capacitorBridge';
import { formatVND } from '../utils/format';
import { BluetoothPrintModal } from './BluetoothPrintModal';
import { FilePrintModal } from './FilePrintModal';
import { Icon3D } from './Icon3D';

interface InvoiceModalProps {
  order: Order;
  settings: AppSettings;
  initialOpenBluetooth?: boolean;
  autoSaveJpg?: boolean;
  onClose: () => void;
  onSpeakAction: (text: string) => void;
  onSpeakUrgent?: (text: string) => void;
}

function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function buildInvoiceJpgFilename(order: Order): string {
  const cleanCode = (order.orderCode || 'DONHANG')
    .replace(/^#/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanName = stripVietnameseAccents(order.customerName || 'KHACH')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'KHACH';
  return `Phieu_${cleanCode}_${cleanName}.jpg`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function extractBase64Payload(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx >= 0) {
    return dataUrl.slice(commaIdx + 1).trim();
  }
  return dataUrl.replace(/^data:[^;]+;base64,/i, '').trim();
}

function makeTimestampedFileName(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const stamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
  if (dotIdx <= 0) return `${fileName}_${stamp}`;
  return `${fileName.slice(0, dotIdx)}_${stamp}${fileName.slice(dotIdx)}`;
}

async function writeInvoiceFileAndroidScoped(
  fileName: string,
  base64Data: string
): Promise<{ displayPath: string }> {
  if (!Capacitor.isPluginAvailable('Filesystem')) {
    const nativeRes = await nativeSaveBinaryFileToDevice({
      fileName,
      base64: base64Data,
      mimeType: fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
    });
    if (nativeRes.saved) {
      return { displayPath: nativeRes.path || `Download/ViLuongAI/${fileName}` };
    }
    throw new Error(
      nativeRes.error ||
        'Plugin Filesystem chưa sẵn sàng trên Android. Anh vui lòng đồng bộ lại bản build APK mới nhất.'
    );
  }

  const writeAndVerify = async (directory: Directory, relPath: string) => {
    await Filesystem.writeFile({
      path: relPath,
      data: base64Data,
      directory,
      recursive: true,
    });
    const stat = await Filesystem.stat({
      path: relPath,
      directory,
    });
    if (!stat || Number(stat.size || 0) <= 0) {
      throw new Error('Không xác minh được dung lượng tệp vừa lưu.');
    }
  };

  try {
    const perm = await Filesystem.checkPermissions();
    if (perm?.publicStorage === 'prompt' || perm?.publicStorage === 'prompt-with-rationale') {
      await Filesystem.requestPermissions().catch(() => undefined);
    }
  } catch {
    // Android 10+ Scoped Storage does not require legacy storage prompt for Documents/External
  }

  const primaryRelPath = `ViLuongBusiness/${fileName}`;
  try {
    await writeAndVerify(Directory.Documents, primaryRelPath);
    return { displayPath: `Documents/${primaryRelPath}` };
  } catch {
    // On Android 11+ Scoped Storage, overwriting a file owned by an earlier app install can fail with EACCES
    const uniqueRelPath = `ViLuongBusiness/${makeTimestampedFileName(fileName)}`;
    try {
      await writeAndVerify(Directory.Documents, uniqueRelPath);
      return { displayPath: `Documents/${uniqueRelPath}` };
    } catch {
      // Fall back cleanly to app-scoped external storage (no runtime storage permission needed on Android 7-15)
      await writeAndVerify(Directory.External, primaryRelPath);
      return { displayPath: `Android/data/com.viluong.ai.business/files/${primaryRelPath}` };
    }
  }
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  order,
  settings,
  initialOpenBluetooth = false,
  autoSaveJpg = false,
  onClose,
  onSpeakAction,
  onSpeakUrgent,
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);

  const [printModalOpen, setPrintModalOpen] = useState(initialOpenBluetooth);
  const [filePrintOpen, setFilePrintOpen] = useState(false);
  const [printOptions, setPrintOptions] = useState<PrintOptionsConfig>(() => ({
    paperSize: 'A4',
    customWidthMm: 80,
    copies: 1,
    includeImage: true,
    includeSignature: true,
    includeBankLogo: true,
    templateId: getSavedInvoiceTemplateId(settings.defaultInvoiceTemplate),
    fields: getSavedPrintFields(),
  }));

  const activeTemplateId: InvoiceTemplateId = printOptions.templateId || 'standard';
  const activeFields: PrintFieldsSelection = {
    ...DEFAULT_PRINT_FIELDS,
    ...(printOptions.fields || {}),
  };

  const handleSelectTemplate = (templateId: InvoiceTemplateId) => {
    saveInvoiceTemplateId(templateId);
    setPrintOptions((prev) => ({ ...prev, templateId }));
  };

  const handleUpdateFields = (nextFields: PrintFieldsSelection) => {
    savePrintFields(nextFields);
    setPrintOptions((prev) => ({ ...prev, fields: nextFields }));
  };

  const handleChangePrintOptions = (next: PrintOptionsConfig) => {
    if (next.templateId) {
      saveInvoiceTemplateId(next.templateId);
    }
    if (next.fields) {
      savePrintFields(next.fields);
    }
    setPrintOptions(next);
  };

  const [savingPdf, setSavingPdf] = useState(false);
  const [savedPdfName, setSavedPdfName] = useState<string | null>(null);
  const [savingJpg, setSavingJpg] = useState(false);
  const [savedJpg, setSavedJpg] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const [jpgError, setJpgError] = useState<string>('');
  const [showJpgPreview, setShowJpgPreview] = useState(false);
  const [showShareFallback, setShowShareFallback] = useState(false);
  const autoJpgTriggeredRef = useRef(false);

  useEffect(() => {
    return registerBackModalHandler('invoice-modal', () => {
      if (filePrintOpen) {
        setFilePrintOpen(false);
        return true;
      }
      if (printModalOpen) {
        setPrintModalOpen(false);
        return true;
      }
      if (showJpgPreview) {
        setShowJpgPreview(false);
        return true;
      }
      if (showShareFallback) {
        setShowShareFallback(false);
        return true;
      }
      onClose();
      return true;
    });
  }, [filePrintOpen, printModalOpen, showJpgPreview, showShareFallback, onClose]);

  const speakButtonPrompts = settings.buttonVoicePromptsEnabled !== false && settings.actionVoiceFeedback;

  const depositMethodLabel =
    order.depositMethod === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt';
  const remainingMethodLabel =
    order.remainingMethod === 'transfer'
      ? 'Chuyển khoản'
      : order.remainingMethod === 'cod'
        ? 'COD'
        : 'Tiền mặt';

  const hasOrderCode = Boolean(order.orderCode?.trim());
  const displayOrderCode = order.orderCode?.trim().startsWith('#')
    ? order.orderCode.trim()
    : `#${order.orderCode?.trim()}`;
  const displayDeliveryDate = order.deliveryDate?.trim() || '';
  const hasCustomerName = Boolean(order.customerName?.trim());
  const hasPhone = Boolean(order.phone?.trim());
  const hasAddress = Boolean(order.address?.trim());
  const hasProductName = Boolean(order.productName?.trim());
  const hasWarranty = Boolean(order.warranty?.trim());

  const effectiveDepositAmt = order.paymentDeposit
    ? order.paymentDeposit.amount
    : order.depositAmount;
  const effectiveRemainingAmt = order.paymentRemaining
    ? order.paymentRemaining.amount
    : order.remainingAmount;

  const hasTotal = (order.totalPrice || 0) > 0;
  const hasShipping = (order.shippingFee || 0) > 0;
  const hasDeposit = (effectiveDepositAmt || 0) > 0;
  const hasRemaining = (effectiveRemainingAmt || 0) > 0;
  const showSalesHeader = activeFields.showSalesHeader;
  const showWarrantyLine = activeFields.showWarranty && hasWarranty;
  const showPriceTotal = activeFields.showMachinePrice && hasTotal;
  const showPriceShipping = activeFields.showMachinePrice && hasShipping;
  const showDepositLine = activeFields.showDeposit && hasDeposit;
  const showRemainingLine = activeFields.showRemaining && hasRemaining;
  const hasAnyVisiblePrice =
    showPriceTotal || showPriceShipping || showDepositLine || showRemainingLine;
  const showFragileNotice = activeFields.showFragileNotice;

  const isCustomUploadedLogo =
    Boolean(settings.businessLogoUrl) &&
    settings.businessLogoUrl.startsWith('data:image/');

  const captureSheetCanvas = async (): Promise<HTMLCanvasElement> => {
    const el = sheetRef.current;
    if (!el) throw new Error('Không tìm thấy khung phiếu.');
    const renderScale = Math.max(window.devicePixelRatio || 2, 2);
    try {
      const c = await html2canvas(el, {
        scale: renderScale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        logging: false,
      });
      // Probe canvas export for CORS taint safety
      c.toDataURL('image/jpeg', 0.92);
      return c;
    } catch {
      return html2canvas(el, {
        scale: renderScale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        logging: false,
        ignoreElements: (node) => node.hasAttribute('data-external-logo'),
      });
    }
  };

  const handleSavePdf = async () => {
    if (savingPdf) return;
    setSavingPdf(true);
    setJpgError('');
    try {
      const canvas = await captureSheetCanvas();
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 10;
      const maxW = pageW - margin * 2;
      const ratio = canvas.height / canvas.width;
      let drawW = maxW;
      let drawH = drawW * ratio;
      if (drawH > pageH - margin * 2) {
        drawH = pageH - margin * 2;
        drawW = drawH / ratio;
      }
      const xOffset = (pageW - drawW) / 2;
      pdf.addImage(imgData, 'JPEG', xOffset, margin, drawW, drawH);

      const fileName = buildInvoiceJpgFilename(order).replace(/\.jpg$/i, '.pdf');
      let savedDisplayName = fileName;

      if (isNativeAndroid()) {
        let base64 = '';
        try {
          const buf = pdf.output('arraybuffer');
          base64 = arrayBufferToBase64(buf);
        } catch {
          base64 = extractBase64Payload(pdf.output('datauristring'));
        }
        if (!base64) throw new Error('Không tạo được dữ liệu PDF.');

        const saved = await writeInvoiceFileAndroidScoped(fileName, base64);
        savedDisplayName = saved.displayPath;
      } else {
        pdf.save(fileName);
      }

      setSavedPdfName(savedDisplayName);
      onSpeakAction('Đã lưu phiếu bán hàng dạng PDF');
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Lưu PDF chưa thành công, anh thử kiểm tra lại bộ nhớ máy giúp em nhé.';
      setJpgError(msg);
      (onSpeakUrgent || onSpeakAction)(msg);
    } finally {
      setSavingPdf(false);
    }
  };

  const handleSaveJpg = async () => {
    if (!sheetRef.current || savingJpg) return;
    setSavingJpg(true);
    setJpgError('');
    setShowShareFallback(false);
    try {
      const canvas = await captureSheetCanvas();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.96);
      const fileName = buildInvoiceJpgFilename(order);

      if (isNativeAndroid()) {
        const base64Data = extractBase64Payload(dataUrl);
        if (!base64Data) {
          throw new Error('Không tạo được dữ liệu ảnh JPG.');
        }

        if (!Capacitor.isPluginAvailable('Filesystem')) {
          await writeInvoiceFileAndroidScoped(fileName, base64Data);
        } else {
          await Filesystem.writeFile({
            path: fileName,
            data: base64Data,
            directory: Directory.Cache,
            recursive: true,
          });
          const cacheStat = await Filesystem.stat({
            path: fileName,
            directory: Directory.Cache,
          });
          if (!cacheStat || Number(cacheStat.size || 0) <= 0) {
            throw new Error('Không ghi được tệp ảnh JPG tạm trên thiết bị.');
          }

          const cacheUri = await Filesystem.getUri({
            path: fileName,
            directory: Directory.Cache,
          });

          let savedToGallery = false;
          if (Capacitor.isPluginAvailable('Media')) {
            try {
              const albumsRes = await Media.getAlbums();
              let targetAlbum = albumsRes.albums.find(
                (a) => a.name === 'ViLuongBusiness'
              );
              if (!targetAlbum) {
                await Media.createAlbum({ name: 'ViLuongBusiness' });
                const refreshed = await Media.getAlbums();
                targetAlbum = refreshed.albums.find(
                  (a) => a.name === 'ViLuongBusiness'
                );
              }
              if (targetAlbum?.identifier) {
                await Media.savePhoto({
                  path: cacheUri.uri,
                  albumIdentifier: targetAlbum.identifier,
                  fileName: fileName.replace(/\.jpg$/i, ''),
                });
                savedToGallery = true;
              }
            } catch {
              savedToGallery = false;
            }
          }

          if (!savedToGallery) {
            await writeInvoiceFileAndroidScoped(fileName, base64Data);
          }
        }
      } else {
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }

      setSavedJpg({ dataUrl, fileName });
      onSpeakAction('Đã lưu đơn dạng JPG');
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Lưu JPG chưa được, anh kiểm tra quyền Bộ nhớ / Ảnh giúp em nhé.';
      setJpgError(msg);
      (onSpeakUrgent || onSpeakAction)(msg);
    } finally {
      setSavingJpg(false);
    }
  };

  useEffect(() => {
    if (autoSaveJpg && !autoJpgTriggeredRef.current) {
      autoJpgTriggeredRef.current = true;
      const t = window.setTimeout(() => {
        handleSaveJpg();
      }, 360);
      return () => window.clearTimeout(t);
    }
  }, [autoSaveJpg]);

  const handleShareJpg = async () => {
    if (!savedJpg) return;
    try {
      const res = await fetch(savedJpg.dataUrl);
      const blob = await res.blob();
      const file = new File([blob], savedJpg.fileName, { type: 'image/jpeg' });
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          files: [file],
          title: savedJpg.fileName,
          text: `Phiếu bán hàng ${displayOrderCode} - ${settings.businessName}`,
        });
        return;
      }
    } catch {
      // User dismissed or Web Share with files unavailable -> show Zalo / Messenger launcher
    }
    setShowShareFallback(true);
  };

  const renderPaymentDetailLine = (
    detail: PaymentDetail | undefined,
    fallbackAmt: number,
    fallbackMethodLabel: string
  ) => {
    if (detail) {
      if (detail.method === 'transfer') {
        const bankTextParts = [
          detail.bankName?.trim(),
          detail.accountNumber?.trim(),
          detail.accountName?.trim(),
        ].filter(Boolean);
        return (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{formatVND(detail.amount)} (Chuyển khoản)</span>
            {printOptions.includeBankLogo &&
              detail.bankLogo &&
              bankTextParts.length > 0 && (
                <img
                  src={detail.bankLogo}
                  alt={detail.bankName || 'Ngân hàng'}
                  data-external-logo="true"
                  crossOrigin="anonymous"
                  className="w-5 h-5 rounded-full object-contain border border-[#e2e8f0] inline-block"
                  referrerPolicy="no-referrer"
                />
              )}
            {bankTextParts.length > 0 && (
              <span className="text-[13px] text-[#334155]">
                — {bankTextParts.join(' - ')}
              </span>
            )}
          </span>
        );
      }
      return <span>{formatVND(detail.amount)} (Tiền mặt)</span>;
    }

    return (
      <span>
        {formatVND(fallbackAmt)} ({fallbackMethodLabel})
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md overflow-y-auto p-3 sm:p-6">
      <div className="max-w-2xl mx-auto space-y-3">
        {/* Top Controls Outside Print / JPG Capture Area */}
        <div className="no-print space-y-2.5">
          <div>
            <button
              type="button"
              onClick={onClose}
              className="btn-glass-3d min-h-[44px] px-5 py-2.5 text-sm font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <span>← Quay lại ứng dụng</span>
            </button>
          </div>

          {/* Selectable Invoice Line Checkboxes (Persisted across orders) */}
          <div className="app-card p-3.5 sm:p-4 space-y-3 border border-white/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-extrabold">
                Chọn nội dung in trong phiếu:
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateFields({
                      showWarranty: true,
                      showMachinePrice: true,
                      showDeposit: true,
                      showRemaining: true,
                      showSalesHeader: true,
                      showFragileNotice: true,
                    })
                  }
                  className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-extrabold cursor-pointer bg-white/85 text-slate-900"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateFields({
                      showWarranty: false,
                      showMachinePrice: false,
                      showDeposit: false,
                      showRemaining: false,
                      showSalesHeader: false,
                      showFragileNotice: false,
                    })
                  }
                  className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-extrabold cursor-pointer bg-white/85 text-slate-900"
                >
                  Bỏ chọn tất cả
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { key: 'showWarranty', label: 'Bảo hành' },
                  { key: 'showMachinePrice', label: 'Giá máy' },
                  { key: 'showDeposit', label: 'Tiền cọc' },
                  { key: 'showRemaining', label: 'Thanh toán' },
                  { key: 'showSalesHeader', label: 'Phiếu bán hàng' },
                  { key: 'showFragileNotice', label: 'LƯU Ý: HÀNG DỄ VỠ!!! XIN NHẸ TAY' },
                ] as Array<{ key: keyof PrintFieldsSelection; label: string }>
              ).map((item) => (
                <label
                  key={item.key}
                  className={`flex items-center gap-2 px-3 py-2 rounded-2xl border border-white/75 bg-white/65 text-slate-900 text-xs font-extrabold cursor-pointer transition hover:bg-white/85 ${
                    item.key === 'showFragileNotice'
                      ? 'col-span-2 sm:col-span-3 border-rose-300/80 bg-rose-50/90 text-rose-700'
                      : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={activeFields[item.key]}
                    onChange={(e) =>
                      handleUpdateFields({
                        ...activeFields,
                        [item.key]: e.target.checked,
                      })
                    }
                    className="w-4 h-4 accent-purple-600 rounded shrink-0 cursor-pointer"
                  />
                  <span className="leading-snug">{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSavePdf}
              disabled={savingPdf}
              className="btn-glass-secondary min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer bg-white/85 text-slate-900 disabled:opacity-60"
            >
              <Icon3D name="pdf" size={28} />
              <span>{savingPdf ? 'Đang tạo PDF...' : 'Lưu PDF (.pdf)'}</span>
            </button>

            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              className="btn-glass-secondary min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer bg-white/85 text-slate-900"
            >
              <Icon3D name="print" size={28} />
              <span>In phiếu (BT / Wi-Fi)</span>
            </button>

            <button
              type="button"
              onClick={() => setFilePrintOpen(true)}
              className="btn-glass-secondary min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer bg-white/85 text-slate-900"
            >
              <Icon3D name="pdf" size={28} />
              <span>Chọn file để in</span>
            </button>

            <button
              type="button"
              onClick={handleSaveJpg}
              disabled={savingJpg}
              className="btn-glass-3d min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Icon3D name="camera" size={28} />
              <span>{savingJpg ? 'Đang chụp JPG...' : 'Lưu đơn JPG'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="btn-glass-secondary min-h-[42px] px-4 py-2 text-xs sm:text-sm font-bold cursor-pointer bg-white/85 text-slate-900"
            >
              Đóng
            </button>
          </div>

          {/* Selectable 20 Invoice Templates Strip */}
          <div className="app-card p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">
                Chọn mẫu đơn in ({Math.max(1, INVOICE_TEMPLATES.findIndex((t) => t.id === activeTemplateId) + 1)}/20):
              </span>
              <span className="text-[11px] font-bold app-text-muted truncate">
                {INVOICE_TEMPLATES.find((t) => t.id === activeTemplateId)?.description}
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {INVOICE_TEMPLATES.map((tpl) => {
                const isSelected = activeTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all ${
                      isSelected
                        ? 'btn-glass-3d shadow-md ring-2 ring-white/90'
                        : 'btn-glass-secondary bg-white/85 text-slate-900'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/80"
                      style={{ backgroundColor: tpl.accentHex }}
                    />
                    <span>{tpl.shortLabel}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-900/10 text-[9px] font-black">
                      {tpl.paperBadge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {savedPdfName && (
            <div className="app-card p-3 flex items-center justify-between gap-2 border border-emerald-300/70">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-extrabold text-emerald-800 dark:text-emerald-200">
                  Đã lưu phiếu PDF thật ✓
                </p>
                <p className="text-[11px] font-mono app-text-muted truncate">
                  {savedPdfName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSavedPdfName(null)}
                className="btn-glass-secondary min-h-[32px] px-3 text-xs font-bold cursor-pointer shrink-0"
              >
                Đóng
              </button>
            </div>
          )}

          {jpgError && (
            <div className="app-card p-3.5 border border-red-400/75 bg-red-500/20 text-red-950 dark:text-red-100 space-y-2">
              <p className="text-xs sm:text-sm font-extrabold">⚠️ {jpgError}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSaveJpg}
                  className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Thử lưu JPG lại
                </button>
                <button
                  type="button"
                  onClick={handleSavePdf}
                  className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Lưu PDF thay thế
                </button>
              </div>
            </div>
          )}

          {/* Saved JPG Notification Bubble */}
          {savedJpg && (
            <div className="app-card p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Icon3D name="camera" size={28} />
                  <div>
                    <p className="text-xs sm:text-sm font-extrabold text-emerald-800 dark:text-emerald-200">
                      Đã lưu đơn dạng JPG ✓
                    </p>
                    <p className="text-[11px] font-mono app-text-muted truncate max-w-[260px]">
                      {savedJpg.fileName}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowJpgPreview(true)}
                    className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                  >
                    Xem ảnh
                  </button>
                  <button
                    type="button"
                    onClick={handleShareJpg}
                    className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                  >
                    Chia sẻ Zalo+Facebook Messenger
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSavedJpg(null);
                      setShowShareFallback(false);
                    }}
                    className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </div>

              {showShareFallback && (
                <div className="pt-2 border-t border-white/40 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold app-text-muted">
                    Mở ứng dụng nhắn tin để gửi ảnh {savedJpg.fileName}:
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (order.phone) {
                        void nativeOpenZalo(order.phone);
                      } else {
                        void nativeOpenExternalUrl('https://chat.zalo.me');
                      }
                    }}
                    className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Icon3D name="zalo" size={28} />
                    <span>Mở Zalo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void nativeOpenExternalUrl('https://www.messenger.com/')}
                    className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Mở Facebook Messenger</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Exact A4 / A5 / Thermal Print Sheet (Captured by html2canvas & window.print, crisp white background) */}
        <div
          ref={sheetRef}
          id="invoice-print-sheet"
          className={`bg-[#ffffff] text-[#000000] rounded-2xl shadow-2xl font-sans ${
            activeTemplateId === 'thermal_k58'
              ? 'p-4 max-w-[300px] mx-auto'
              : activeTemplateId === 'thermal_k80'
                ? 'p-5 sm:p-6 max-w-[410px] mx-auto'
                : activeTemplateId === 'shipping_cod_label' ||
                    activeTemplateId === 'a5_compact' ||
                    activeTemplateId === 'deposit_receipt' ||
                    activeTemplateId === 'tech_service_ticket' ||
                    activeTemplateId === 'qr_banking_focus'
                  ? 'p-5 max-w-[540px] mx-auto'
                  : 'p-6 sm:p-8'
          }`}
          style={{
            fontFamily:
              activeTemplateId === 'thermal_k80' || activeTemplateId === 'thermal_k58'
                ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
                : 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            backgroundColor: '#ffffff',
            color: '#000000',
          }}
        >
          {(() => {
            const renderShopLogo = (sizeClass = 'w-16 h-16') =>
              isCustomUploadedLogo ? (
                <img
                  src={settings.businessLogoUrl}
                  alt="Logo VĨ LƯƠNG BUSINESS"
                  className={`${sizeClass} rounded-2xl object-cover shrink-0`}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div
                  className={`${sizeClass} rounded-2xl shrink-0 flex flex-col items-center justify-center shadow-md`}
                  style={{
                    background:
                      'linear-gradient(135deg, #4f46e5 0%, #9333ea 52%, #ec4899 100%)',
                  }}
                >
                  <svg
                    width="32"
                    height="32"
                    viewBox="0 0 36 36"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <circle
                      cx="18"
                      cy="18"
                      r="12.5"
                      stroke="white"
                      strokeWidth="2.6"
                      strokeDasharray="3.2 2.8"
                    />
                    <circle cx="18" cy="18" r="6" fill="white" />
                  </svg>
                  <span className="text-[10px] font-bold text-[#ffffff] leading-none -mt-0.5 tracking-wider">
                    VL
                  </span>
                </div>
              );

            const renderSignatureGraphic = () => {
              if (!printOptions.includeSignature) return null;
              return (
                <div className="my-2 h-24 sm:h-28 flex items-center justify-end">
                  {settings.signatureImageUrl ? (
                    <img
                      src={settings.signatureImageUrl}
                      alt="Chữ ký Trần Vĩ Lương"
                      className="max-h-24 sm:max-h-28 w-auto object-contain"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <svg
                      width="170"
                      height="95"
                      viewBox="0 0 220 120"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                      aria-label="Chữ ký Trần Vĩ Lương"
                    >
                      <path
                        d="M84 18C62 28 46 56 64 74C82 92 128 60 118 32C112 16 92 22 92 48C92 78 62 112 52 106C44 100 84 64 110 56C124 52 128 64 140 58C152 52 166 26 162 22C156 16 144 48 152 58C158 66 174 58 182 54"
                        stroke="#1e3a8a"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M66 96L158 46"
                        stroke="#1e3a8a"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  )}
                </div>
              );
            };

            const renderFragileNoticeBlock = (compact = false) => {
              if (!showFragileNotice) return null;
              return (
                <div
                  className={`${
                    compact
                      ? 'mt-3 px-2 py-2 text-[clamp(9.5px,2.55vw,15px)]'
                      : 'mt-6 px-2.5 py-2.5 text-[clamp(11px,2.95vw,19px)]'
                  } w-full rounded-xl border-2 border-[#dc2626] bg-[#fef2f2] text-[#dc2626] font-black uppercase text-center leading-none tracking-tight whitespace-nowrap flex items-center justify-center gap-1.5 overflow-hidden`}
                >
                  <span>LƯU Ý: HÀNG DỄ VỠ!!! XIN NHẸ TAY</span>
                  <svg
                    width="1.05em"
                    height="1.05em"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="shrink-0 inline-block"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 2.5L22.2 20.5C22.55 21.12 22.1 21.9 21.38 21.9H2.62C1.9 21.9 1.45 21.12 1.8 20.5L12 2.5Z"
                      fill="#f59e0b"
                      stroke="#b45309"
                      strokeWidth="1.2"
                      strokeLinejoin="round"
                    />
                    <rect x="11" y="9" width="2" height="6.2" rx="1" fill="#111827" />
                    <circle cx="12" cy="18.2" r="1.25" fill="#111827" />
                  </svg>
                </div>
              );
            };

            const shopNameDisplay = settings.businessName || 'VĨ LƯƠNG BUSINESS';
            const ownerNameDisplay = settings.ownerName || 'Trần Vĩ Lương';
            const shopPhoneDisplay = settings.ownerPhone?.trim();
            const shopAddressDisplay = settings.shopAddress?.trim();
            const hasCustomerInfoGrid =
              hasCustomerName || hasPhone || hasAddress || hasProductName || showWarrantyLine;

            /* TEMPLATE 2: CLASSIC BORDERED TABLE */
            if (activeTemplateId === 'classic_table') {
              return (
                <div className="border-2 border-[#1e293b] p-4 sm:p-5 space-y-4">
                  {showSalesHeader && (
                    <div className="flex items-center justify-between gap-3 pb-3 border-b-2 border-[#1e293b]">
                      <div className="flex items-center gap-3 min-w-0">
                        {renderShopLogo('w-14 h-14')}
                        <div className="min-w-0">
                          <p className="text-[12px] font-bold uppercase tracking-wider text-[#1d4ed8]">
                            {shopNameDisplay}
                          </p>
                          <h1 className="text-[20px] sm:text-[23px] font-extrabold uppercase tracking-tight text-[#0f172a]">
                            HÓA ĐƠN BÁN HÀNG
                          </h1>
                          {(shopPhoneDisplay || shopAddressDisplay) && (
                            <p className="text-[11px] text-[#475569]">
                              {[shopPhoneDisplay ? `ĐT: ${shopPhoneDisplay}` : '', shopAddressDisplay]
                                .filter(Boolean)
                                .join(' • ')}
                            </p>
                          )}
                        </div>
                      </div>
                      {(hasOrderCode || displayDeliveryDate) && (
                        <div className="text-right text-[12px] shrink-0 bg-[#f8fafc] border border-[#cbd5e1] px-2.5 py-1.5 rounded">
                          {hasOrderCode && (
                            <p className="font-extrabold text-[#0f172a]">{displayOrderCode}</p>
                          )}
                          {displayDeliveryDate && (
                            <p className="text-[#475569]">Giao: {displayDeliveryDate}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Customer + Machine Info Grid */}
                  {hasCustomerInfoGrid && (
                    <div className="border border-[#cbd5e1] rounded overflow-hidden text-[14px]">
                      {(hasCustomerName || hasPhone) && (
                        <div className="grid grid-cols-[120px_1fr] border-b border-[#e2e8f0] last:border-b-0">
                          <div className="bg-[#f1f5f9] px-3 py-2 font-bold text-[#334155] border-r border-[#e2e8f0]">
                            Khách hàng
                          </div>
                          <div className="px-3 py-2 font-semibold text-[#0f172a]">
                            {order.customerName?.trim()}
                            {hasPhone ? ` — ${order.phone.trim()}` : ''}
                          </div>
                        </div>
                      )}
                      {hasAddress && (
                        <div className="grid grid-cols-[120px_1fr] border-b border-[#e2e8f0] last:border-b-0">
                          <div className="bg-[#f1f5f9] px-3 py-2 font-bold text-[#334155] border-r border-[#e2e8f0]">
                            Địa chỉ
                          </div>
                          <div className="px-3 py-2 text-[#0f172a]">{order.address.trim()}</div>
                        </div>
                      )}
                      {hasProductName && (
                        <div className="grid grid-cols-[120px_1fr] border-b border-[#e2e8f0] last:border-b-0">
                          <div className="bg-[#f1f5f9] px-3 py-2 font-bold text-[#334155] border-r border-[#e2e8f0]">
                            Sản phẩm / Máy
                          </div>
                          <div className="px-3 py-2 font-bold text-[#0f172a]">
                            {order.productName.trim()}
                          </div>
                        </div>
                      )}
                      {showWarrantyLine && (
                        <div className="grid grid-cols-[120px_1fr]">
                          <div className="bg-[#f1f5f9] px-3 py-2 font-bold text-[#334155] border-r border-[#e2e8f0]">
                            Bảo hành
                          </div>
                          <div className="px-3 py-2 text-[#0f172a]">{order.warranty?.trim()}</div>
                        </div>
                      )}
                    </div>
                  )}

                  {order.productImage && printOptions.includeImage && (
                    <div className="flex items-center gap-3 bg-[#f8fafc] border border-[#e2e8f0] p-2.5 rounded">
                      <img
                        src={order.productImage}
                        alt={order.productName}
                        className="w-[72px] h-[96px] rounded-lg object-cover border border-[#cbd5e1] shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="text-[13px] text-[#334155]">
                        <p className="font-bold text-[#0f172a]">Hình ảnh đối chiếu bàn giao</p>
                        {hasProductName && <p>{order.productName.trim()}</p>}
                      </div>
                    </div>
                  )}

                  {hasAnyVisiblePrice && (
                    <table className="w-full border-collapse border border-[#cbd5e1] text-[14px] tabular-nums">
                      <thead>
                        <tr className="bg-[#1e293b] text-[#ffffff]">
                          <th className="text-left px-3 py-2 font-bold">Hạng mục thanh toán</th>
                          <th className="text-right px-3 py-2 font-bold">Chi tiết / Số tiền</th>
                        </tr>
                      </thead>
                      <tbody>
                        {showPriceShipping && (
                          <tr className="border-t border-[#e2e8f0]">
                            <td className="px-3 py-2 font-semibold text-[#334155]">Phí vận chuyển</td>
                            <td className="px-3 py-2 text-right font-bold">{formatVND(order.shippingFee)}</td>
                          </tr>
                        )}
                        {showPriceTotal && (
                          <tr className="border-t border-[#e2e8f0] bg-[#f8fafc]">
                            <td className="px-3 py-2 font-bold text-[#0f172a]">Giá máy / Tổng đơn</td>
                            <td className="px-3 py-2 text-right font-extrabold text-[#1d4ed8]">
                              {formatVND(order.totalPrice)}
                            </td>
                          </tr>
                        )}
                        {showDepositLine && (
                          <tr className="border-t border-[#e2e8f0]">
                            <td className="px-3 py-2 font-semibold text-[#334155]">Tiền cọc / Đã trả</td>
                            <td className="px-3 py-2 text-right">
                              {renderPaymentDetailLine(
                                order.paymentDeposit,
                                effectiveDepositAmt,
                                depositMethodLabel
                              )}
                            </td>
                          </tr>
                        )}
                        {showRemainingLine && (
                          <tr className="border-t border-[#cbd5e1] bg-[#eff6ff]">
                            <td className="px-3 py-2 font-extrabold text-[#0f172a]">Thanh toán còn lại</td>
                            <td className="px-3 py-2 text-right font-extrabold text-[#0f172a]">
                              {renderPaymentDetailLine(
                                order.paymentRemaining,
                                effectiveRemainingAmt,
                                remainingMethodLabel
                              )}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}

                  <div className="pt-3 grid grid-cols-2 gap-4 text-center text-[#0f172a]">
                    <div className="flex flex-col items-center justify-between min-h-[110px]">
                      <p className="text-[13px] font-bold">Khách hàng xác nhận</p>
                      <p className="text-[12px] text-[#64748b] italic">(Ký &amp; ghi rõ họ tên)</p>
                    </div>
                    <div className="flex flex-col items-center">
                      <p className="text-[13px] font-bold">Người lập phiếu / Xác nhận</p>
                      {renderSignatureGraphic()}
                      <p className="text-[14px] font-bold">{ownerNameDisplay}</p>
                    </div>
                  </div>
                  {renderFragileNoticeBlock(false)}
                </div>
              );
            }

            /* TEMPLATE 3: THERMAL K80 COMPACT RECEIPT */
            if (activeTemplateId === 'thermal_k80') {
              return (
                <div className="space-y-3 text-[13px] text-[#000000]">
                  {showSalesHeader && (
                    <div className="text-center space-y-1 pb-2.5 border-b border-dashed border-[#64748b]">
                      <div className="flex justify-center mb-1.5">{renderShopLogo('w-12 h-12')}</div>
                      <p className="text-[15px] font-extrabold uppercase tracking-wide">
                        {shopNameDisplay}
                      </p>
                      <p className="text-[13px] font-bold uppercase">BIÊN NHẬN BÁN HÀNG</p>
                      {shopPhoneDisplay && (
                        <p className="text-[11px] text-[#334155]">Hotline: {shopPhoneDisplay}</p>
                      )}
                      {shopAddressDisplay && (
                        <p className="text-[11px] text-[#334155]">{shopAddressDisplay}</p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1 pb-2.5 border-b border-dashed border-[#64748b]">
                    {hasOrderCode && (
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Mã đơn:</span>
                        <span className="font-extrabold">{displayOrderCode}</span>
                      </div>
                    )}
                    {displayDeliveryDate && (
                      <div className="flex justify-between gap-2">
                        <span className="font-bold">Ngày giao:</span>
                        <span>{displayDeliveryDate}</span>
                      </div>
                    )}
                    {(hasCustomerName || hasPhone) && (
                      <p>
                        <span className="font-bold">Khách:</span> {order.customerName?.trim()}
                        {hasPhone ? ` (${order.phone.trim()})` : ''}
                      </p>
                    )}
                    {hasAddress && (
                      <p>
                        <span className="font-bold">Đ/c:</span> {order.address.trim()}
                      </p>
                    )}
                    {hasProductName && (
                      <p>
                        <span className="font-bold">Máy:</span> {order.productName.trim()}
                      </p>
                    )}
                    {showWarrantyLine && (
                      <p>
                        <span className="font-bold">BH:</span> {order.warranty?.trim()}
                      </p>
                    )}
                  </div>

                  {order.productImage && printOptions.includeImage && (
                    <div className="flex justify-center py-1">
                      <img
                        src={order.productImage}
                        alt={order.productName}
                        className="w-[74px] h-[98px] rounded-lg object-cover border border-[#cbd5e1]"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  )}

                  {hasAnyVisiblePrice && (
                    <div className="space-y-1.5 pb-2.5 border-b border-dashed border-[#64748b] tabular-nums">
                      {showPriceShipping && (
                        <div className="flex justify-between gap-2">
                          <span>Phí ship:</span>
                          <span className="font-bold">{formatVND(order.shippingFee)}</span>
                        </div>
                      )}
                      {showPriceTotal && (
                        <div className="flex justify-between gap-2 text-[14px] font-extrabold">
                          <span>GIÁ MÁY:</span>
                          <span>{formatVND(order.totalPrice)}</span>
                        </div>
                      )}
                      {showDepositLine && (
                        <div className="space-y-0.5">
                          <span className="font-bold">Tiền cọc:</span>{' '}
                          {renderPaymentDetailLine(
                            order.paymentDeposit,
                            effectiveDepositAmt,
                            depositMethodLabel
                          )}
                        </div>
                      )}
                      {showRemainingLine && (
                        <div className="space-y-0.5 font-extrabold">
                          <span>THANH TOÁN CÒN LẠI:</span>{' '}
                          {renderPaymentDetailLine(
                            order.paymentRemaining,
                            effectiveRemainingAmt,
                            remainingMethodLabel
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-1 flex flex-col items-center text-center">
                    <p className="text-[12px] font-bold">Xác nhận lập phiếu</p>
                    {renderSignatureGraphic()}
                    <p className="text-[13px] font-extrabold">{ownerNameDisplay}</p>
                    <p className="text-[11px] text-[#475569] mt-1">
                      Cảm ơn quý khách đã tin tưởng ủng hộ!
                    </p>
                  </div>
                  {renderFragileNoticeBlock(true)}
                </div>
              );
            }

            /* TEMPLATE 4: WARRANTY & HANDOVER SLIP */
            if (activeTemplateId === 'warranty_handover') {
              return (
                <div className="space-y-4 text-[#0f172a]">
                  {showSalesHeader && (
                    <div className="rounded-xl bg-[#0f766e] text-[#ffffff] p-4 flex items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-[11px] font-bold uppercase tracking-widest text-[#ccfbf1]">
                          {shopNameDisplay}
                        </p>
                        <h1 className="text-[19px] sm:text-[22px] font-extrabold uppercase leading-tight">
                          PHIẾU BÀN GIAO &amp; BẢO HÀNH MÁY
                        </h1>
                        {(hasOrderCode || displayDeliveryDate) && (
                          <p className="text-[12px] font-semibold text-[#f0fdfa]">
                            {hasOrderCode ? `Mã phiếu: ${displayOrderCode}` : ''}
                            {hasOrderCode && displayDeliveryDate ? ' • ' : ''}
                            {displayDeliveryDate ? `Ngày bàn giao: ${displayDeliveryDate}` : ''}
                          </p>
                        )}
                      </div>
                      {renderShopLogo('w-14 h-14')}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-start bg-[#f0fdfa] border border-[#99f6e4] rounded-xl p-4">
                    <div className="space-y-1.5 text-[14px]">
                      {(hasCustomerName || hasPhone) && (
                        <p>
                          <span className="font-bold text-[#115e59]">Khách hàng:</span>{' '}
                          <span className="font-bold">{order.customerName?.trim()}</span>
                          {hasPhone ? ` (${order.phone.trim()})` : ''}
                        </p>
                      )}
                      {hasAddress && (
                        <p>
                          <span className="font-bold text-[#115e59]">Địa chỉ nhận:</span>{' '}
                          {order.address.trim()}
                        </p>
                      )}
                      {hasProductName && (
                        <p>
                          <span className="font-bold text-[#115e59]">Thiết bị bàn giao:</span>{' '}
                          <span className="font-extrabold">{order.productName.trim()}</span>
                        </p>
                      )}
                      {showWarrantyLine && (
                        <p className="inline-block mt-1 px-2.5 py-1 rounded-lg bg-[#0d9488] text-[#ffffff] text-[13px] font-extrabold">
                          Bảo hành: {order.warranty?.trim()}
                        </p>
                      )}
                    </div>

                    {order.productImage && printOptions.includeImage && (
                      <img
                        src={order.productImage}
                        alt={order.productName}
                        className="w-[82px] h-[112px] rounded-xl object-cover border-2 border-[#5eead4] shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    )}
                  </div>

                  {activeFields.showWarranty && (
                    <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-3 text-[12.5px] text-[#334155]">
                      <p className="font-extrabold text-[#0f172a] mb-0.5">
                        Quy định kiểm tra &amp; bảo hành:
                      </p>
                      <p>
                        Quý khách vui lòng kiểm tra kỹ ngoại quan, phụ kiện đi kèm và vận hành thử máy khi nhận hàng. Vui lòng giữ lại phiếu hoặc mã đơn {hasOrderCode ? displayOrderCode : ''} để được hỗ trợ bảo hành nhanh chóng.
                      </p>
                    </div>
                  )}

                  {hasAnyVisiblePrice && (
                    <div className="border border-[#cbd5e1] rounded-xl p-4 space-y-2 text-[14px] tabular-nums">
                      {showPriceShipping && (
                        <div className="flex justify-between">
                          <span className="font-semibold text-[#475569]">Phí vận chuyển:</span>
                          <span className="font-bold">{formatVND(order.shippingFee)}</span>
                        </div>
                      )}
                      {showPriceTotal && (
                        <div className="flex justify-between text-[15px] font-extrabold">
                          <span>Giá máy / Tổng tiền:</span>
                          <span className="text-[#0f766e]">{formatVND(order.totalPrice)}</span>
                        </div>
                      )}
                      {showDepositLine && (
                        <div className="flex flex-wrap justify-between gap-1.5 pt-1 border-t border-[#e2e8f0]">
                          <span className="font-semibold text-[#475569]">Tiền cọc / Đã trả:</span>
                          {renderPaymentDetailLine(
                            order.paymentDeposit,
                            effectiveDepositAmt,
                            depositMethodLabel
                          )}
                        </div>
                      )}
                      {showRemainingLine && (
                        <div className="flex flex-wrap justify-between gap-1.5 pt-1 border-t border-[#e2e8f0] font-extrabold text-[15px]">
                          <span>Thanh toán còn lại:</span>
                          {renderPaymentDetailLine(
                            order.paymentRemaining,
                            effectiveRemainingAmt,
                            remainingMethodLabel
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-2 flex flex-col items-end text-right">
                    <p className="text-[14px] font-bold">Đại diện bàn giao &amp; Bảo hành</p>
                    {renderSignatureGraphic()}
                    <p className="text-[15px] font-extrabold text-[#0f766e]">{ownerNameDisplay}</p>
                  </div>
                  {renderFragileNoticeBlock(false)}
                </div>
              );
            }

            /* TEMPLATE 5: MINIMAL VIP STUDIO */
            if (activeTemplateId === 'minimal_vip') {
              return (
                <div className="space-y-5 text-[#0f172a]">
                  {showSalesHeader && (
                    <>
                      <div
                        className="h-2 rounded-full w-full"
                        style={{
                          background:
                            'linear-gradient(90deg, #4f46e5 0%, #9333ea 50%, #be185d 100%)',
                        }}
                      />
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#be185d]">
                            {shopNameDisplay}
                          </p>
                          <h1 className="text-[22px] sm:text-[26px] font-extrabold tracking-tight text-[#0f172a]">
                            PHIẾU XÁC NHẬN ĐƠN HÀNG
                          </h1>
                        </div>
                        {renderShopLogo('w-14 h-14')}
                      </div>
                    </>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[14px]">
                    <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-3.5 space-y-1">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748b]">
                        Thông tin khách hàng
                      </p>
                      {(hasCustomerName || hasPhone) && (
                        <p className="font-bold text-[#0f172a]">
                          {order.customerName?.trim()}
                          {hasPhone ? ` · ${order.phone.trim()}` : ''}
                        </p>
                      )}
                      {hasAddress && <p className="text-[#334155]">{order.address.trim()}</p>}
                    </div>

                    <div className="rounded-xl bg-[#fdf2f8] border border-[#fbcfe8] p-3.5 space-y-1">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#9d174d]">
                        Thông tin đơn &amp; thiết bị
                      </p>
                      {(hasOrderCode || displayDeliveryDate) && (
                        <p className="font-bold text-[#0f172a]">
                          {hasOrderCode ? displayOrderCode : ''}
                          {hasOrderCode && displayDeliveryDate ? ' • ' : ''}
                          {displayDeliveryDate ? `Giao ${displayDeliveryDate}` : ''}
                        </p>
                      )}
                      {hasProductName && (
                        <p className="font-semibold text-[#0f172a]">{order.productName.trim()}</p>
                      )}
                      {showWarrantyLine && (
                        <p className="text-[13px] text-[#831843]">BH: {order.warranty?.trim()}</p>
                      )}
                    </div>
                  </div>

                  {order.productImage && printOptions.includeImage && (
                    <div className="flex items-center gap-3">
                      <img
                        src={order.productImage}
                        alt={order.productName}
                        className="w-[82px] h-[116px] rounded-xl object-cover border border-[#e2e8f0]"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  )}

                  {hasAnyVisiblePrice && (
                    <div className="border-t-2 border-b-2 border-[#e2e8f0] py-4 space-y-2 text-[14.5px] tabular-nums">
                      {showPriceShipping && (
                        <div className="flex justify-between">
                          <span className="text-[#475569] font-semibold">Phí vận chuyển</span>
                          <span className="font-bold">{formatVND(order.shippingFee)}</span>
                        </div>
                      )}
                      {showPriceTotal && (
                        <div className="flex justify-between">
                          <span className="text-[#475569] font-semibold">Giá máy / Tổng đơn</span>
                          <span className="font-extrabold text-[16px] text-[#0f172a]">
                            {formatVND(order.totalPrice)}
                          </span>
                        </div>
                      )}
                      {showDepositLine && (
                        <div className="flex flex-wrap justify-between gap-2">
                          <span className="text-[#475569] font-semibold">Tiền cọc / Đã thanh toán</span>
                          {renderPaymentDetailLine(
                            order.paymentDeposit,
                            effectiveDepositAmt,
                            depositMethodLabel
                          )}
                        </div>
                      )}
                      {showRemainingLine && (
                        <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-[#f1f5f9] text-[15.5px] font-extrabold text-[#be185d]">
                          <span>Thanh toán còn lại</span>
                          {renderPaymentDetailLine(
                            order.paymentRemaining,
                            effectiveRemainingAmt,
                            remainingMethodLabel
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="pt-2 flex flex-col items-end text-right">
                    <p className="text-[13.5px] font-bold text-[#475569]">
                      Người lập phiếu / Xác nhận
                    </p>
                    {renderSignatureGraphic()}
                    <p className="text-[15px] font-extrabold text-[#0f172a]">
                      {ownerNameDisplay}
                    </p>
                  </div>
                  {renderFragileNoticeBlock(false)}
                </div>
              );
            }

            /* TEMPLATES 6–20: DISTINCT CUSTOM LAYOUTS */
            if (activeTemplateId === 'thermal_k58') {
              return (
                <div className="space-y-2.5 text-[12px] text-[#000000]">
                  {showSalesHeader && (
                    <div className="text-center pb-2 border-b border-dashed border-[#0f172a]">
                      <p className="font-black text-[13px] uppercase">{shopNameDisplay}</p>
                      <p className="font-bold text-[11px] uppercase">BIÊN NHẬN K58</p>
                      {shopPhoneDisplay && <p className="text-[10.5px]">ĐT: {shopPhoneDisplay}</p>}
                    </div>
                  )}
                  <div className="space-y-0.5 pb-2 border-b border-dashed border-[#64748b]">
                    {hasOrderCode && <p className="font-extrabold">Mã: {displayOrderCode}</p>}
                    {hasCustomerName && <p>Khách: {order.customerName}</p>}
                    {hasPhone && <p>SĐT: {order.phone}</p>}
                    {hasProductName && <p className="font-bold">Máy: {order.productName}</p>}
                    {showWarrantyLine && <p>BH: {order.warranty}</p>}
                  </div>
                  {hasAnyVisiblePrice && (
                    <div className="space-y-1 pb-2 border-b border-dashed border-[#64748b] tabular-nums">
                      {showPriceTotal && <p className="font-extrabold">Tổng: {formatVND(order.totalPrice)}</p>}
                      {showDepositLine && <p>Cọc: {formatVND(effectiveDepositAmt)}</p>}
                      {showRemainingLine && <p className="font-black">Còn lại: {formatVND(effectiveRemainingAmt)}</p>}
                    </div>
                  )}
                  <div className="text-center pt-1">
                    <p className="font-bold text-[11px]">{ownerNameDisplay}</p>
                    <p className="text-[10px]">Cảm ơn quý khách!</p>
                  </div>
                  {renderFragileNoticeBlock(true)}
                </div>
              );
            }

            if (activeTemplateId === 'shipping_cod_label') {
              return (
                <div className="border-4 border-dashed border-[#111827] p-4 space-y-3 text-[#000000]">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#111827]">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-[#b45309]">
                        {shopNameDisplay} {shopPhoneDisplay ? `· ${shopPhoneDisplay}` : ''}
                      </p>
                      <h1 className="text-[18px] font-black uppercase">TEM GIAO HÀNG / THU HỘ</h1>
                    </div>
                    {hasOrderCode && (
                      <span className="px-2.5 py-1 rounded bg-[#111827] text-[#ffffff] font-mono text-xs font-black">
                        {displayOrderCode}
                      </span>
                    )}
                  </div>
                  <div className="bg-[#fffbeb] border-2 border-[#f59e0b] rounded-xl p-3 space-y-1">
                    <p className="text-[11px] font-black uppercase text-[#92400e]">NGƯỜI NHẬN HÀNG</p>
                    <p className="text-[17px] font-black">{order.customerName} {hasPhone ? `· ${order.phone}` : ''}</p>
                    {hasAddress && <p className="text-[13px] font-bold">{order.address}</p>}
                  </div>
                  {hasProductName && (
                    <div className="border border-[#cbd5e1] rounded-xl p-3 flex items-center gap-3">
                      {order.productImage && printOptions.includeImage && (
                        <img
                          src={order.productImage}
                          alt={order.productName}
                          className="w-16 h-20 rounded-lg object-cover border border-[#cbd5e1] shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      )}
                      <div>
                        <p className="text-[11px] font-bold text-[#64748b] uppercase">NỘI DUNG HÀNG</p>
                        <p className="text-[14px] font-black">{order.productName}</p>
                        {showWarrantyLine && <p className="text-[12px]">BH: {order.warranty}</p>}
                      </div>
                    </div>
                  )}
                  {showRemainingLine && (
                    <div className="rounded-xl bg-[#fef2f2] border-2 border-[#dc2626] p-3 text-center">
                      <p className="text-[11px] font-black uppercase text-[#991b1b]">
                        TIỀN THU HỘ ({remainingMethodLabel})
                      </p>
                      <p className="text-[24px] font-black text-[#dc2626] tabular-nums">
                        {formatVND(effectiveRemainingAmt)}
                      </p>
                    </div>
                  )}
                  {renderFragileNoticeBlock(true)}
                </div>
              );
            }

            if (activeTemplateId === 'two_copy_carbon') {
              const renderCopyBlock = (copyTitle: string, tintHex: string) => (
                <div className="border-2 rounded-xl p-3.5 space-y-2" style={{ borderColor: tintHex }}>
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#cbd5e1]">
                    <div>
                      <p className="text-[11px] font-black uppercase" style={{ color: tintHex }}>
                        {copyTitle}
                      </p>
                      <p className="text-[15px] font-extrabold">{shopNameDisplay}</p>
                    </div>
                    <div className="text-right text-[12px]">
                      {hasOrderCode && <p className="font-extrabold">{displayOrderCode}</p>}
                      {displayDeliveryDate && <p>{displayDeliveryDate}</p>}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12.5px]">
                    <p><span className="font-bold">Khách:</span> {order.customerName} {hasPhone ? `(${order.phone})` : ''}</p>
                    <p><span className="font-bold">Máy:</span> {order.productName}</p>
                    {hasAddress && <p className="sm:col-span-2"><span className="font-bold">Địa chỉ:</span> {order.address}</p>}
                  </div>
                  {hasAnyVisiblePrice && (
                    <div className="flex flex-wrap gap-4 pt-1 border-t border-[#e2e8f0] text-[12.5px] font-bold tabular-nums">
                      {showPriceTotal && <span>Tổng: {formatVND(order.totalPrice)}</span>}
                      {showDepositLine && <span>Đã cọc: {formatVND(effectiveDepositAmt)}</span>}
                      {showRemainingLine && <span style={{ color: tintHex }}>Còn lại: {formatVND(effectiveRemainingAmt)}</span>}
                    </div>
                  )}
                </div>
              );
              return (
                <div className="space-y-3 text-[#0f172a]">
                  {renderCopyBlock('LIÊN 1 · GIAO KHÁCH HÀNG (CUSTOMER COPY)', '#7c2d12')}
                  <div className="border-t-2 border-dashed border-[#94a3b8] text-center text-[10px] font-bold text-[#64748b] py-0.5">
                    ✂ Cắt theo đường nét đứt ✂
                  </div>
                  {renderCopyBlock('LIÊN 2 · CỬA HÀNG LƯU (MERCHANT ARCHIVE)', '#1e3a8a')}
                  {renderFragileNoticeBlock(true)}
                </div>
              );
            }

            if (activeTemplateId === 'bilingual_en_vi') {
              return (
                <div className="border border-[#0f766e] rounded-xl p-5 space-y-4 text-[#0f172a]">
                  {showSalesHeader && (
                    <div className="flex items-center justify-between gap-3 pb-3 border-b-2 border-[#0f766e]">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#0f766e]">
                          {shopNameDisplay}
                        </p>
                        <h1 className="text-[20px] font-extrabold uppercase">
                          HÓA ĐƠN BÁN HÀNG / SALES INVOICE
                        </h1>
                        {(hasOrderCode || displayDeliveryDate) && (
                          <p className="text-[12px] text-[#475569]">
                            Invoice No: {displayOrderCode} • Delivery Date: {displayDeliveryDate || 'Today'}
                          </p>
                        )}
                      </div>
                      {renderShopLogo('w-14 h-14')}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#f0fdfa] rounded-xl p-3 text-[13px]">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-[#0f766e]">Customer / Khách hàng</p>
                      <p className="font-bold">{order.customerName} {hasPhone ? `· ${order.phone}` : ''}</p>
                      {hasAddress && <p className="text-[#334155]">{order.address}</p>}
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase text-[#0f766e]">Product & Warranty / Thiết bị</p>
                      <p className="font-bold">{order.productName}</p>
                      {showWarrantyLine && <p>Warranty / Bảo hành: {order.warranty}</p>}
                    </div>
                  </div>
                  {hasAnyVisiblePrice && (
                    <div className="border border-[#cbd5e1] rounded-xl overflow-hidden text-[13.5px] tabular-nums">
                      {showPriceShipping && (
                        <div className="flex justify-between px-3 py-2 border-b border-[#e2e8f0]">
                          <span>Shipping Fee / Phí vận chuyển</span>
                          <span className="font-bold">{formatVND(order.shippingFee)}</span>
                        </div>
                      )}
                      {showPriceTotal && (
                        <div className="flex justify-between px-3 py-2 border-b border-[#e2e8f0] bg-[#f8fafc] font-extrabold">
                          <span>Total Amount / Tổng tiền</span>
                          <span className="text-[#0f766e]">{formatVND(order.totalPrice)}</span>
                        </div>
                      )}
                      {showDepositLine && (
                        <div className="flex justify-between px-3 py-2 border-b border-[#e2e8f0]">
                          <span>Deposit Paid / Tiền cọc ({depositMethodLabel})</span>
                          <span className="font-bold">{formatVND(effectiveDepositAmt)}</span>
                        </div>
                      )}
                      {showRemainingLine && (
                        <div className="flex justify-between px-3 py-2 bg-[#ecfeff] font-extrabold">
                          <span>Balance Due / Thanh toán còn lại ({remainingMethodLabel})</span>
                          <span>{formatVND(effectiveRemainingAmt)}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex justify-between items-end pt-2">
                    <div className="text-[12px] text-[#475569]">
                      <p className="font-bold text-[#0f172a]">Thank you for your business!</p>
                      <p>Cảm ơn quý khách đã tin tưởng!</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[12px] font-bold">Authorized Signature / Người lập phiếu</p>
                      {renderSignatureGraphic()}
                      <p className="text-[14px] font-extrabold">{ownerNameDisplay}</p>
                    </div>
                  </div>
                  {renderFragileNoticeBlock(false)}
                </div>
              );
            }

            if (activeTemplateId === 'qr_banking_focus') {
              const transferBank = order.paymentRemaining?.bankName || order.paymentDeposit?.bankName || order.bankName || 'Ngân hàng';
              const transferStk = order.paymentRemaining?.accountNumber || order.paymentDeposit?.accountNumber || order.bankAccountNumber || 'Liên hệ shop';
              const transferOwner = order.paymentRemaining?.accountName || order.paymentDeposit?.accountName || order.bankAccountOwner || ownerNameDisplay.toUpperCase();
              return (
                <div className="border-2 border-[#0284c7] rounded-2xl p-4 space-y-3.5 text-[#0f172a]">
                  {showSalesHeader && (
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#bae6fd]">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase text-[#0284c7]">{shopNameDisplay}</p>
                        <h1 className="text-[19px] font-black uppercase">PHIẾU THANH TOÁN CHUYỂN KHOẢN</h1>
                      </div>
                      {renderShopLogo('w-12 h-12')}
                    </div>
                  )}
                  <div className="text-[13.5px] space-y-1">
                    {hasOrderCode && <p><strong>Mã đơn:</strong> {displayOrderCode} {displayDeliveryDate ? `· Giao ${displayDeliveryDate}` : ''}</p>}
                    <p><strong>Khách hàng:</strong> {order.customerName} {hasPhone ? `(${order.phone})` : ''}</p>
                    <p><strong>Sản phẩm:</strong> {order.productName}</p>
                  </div>
                  <div className="rounded-xl bg-[#e0f2fe] border-2 border-[#0284c7] p-3.5 space-y-1">
                    <p className="text-[11px] font-black uppercase tracking-wider text-[#0369a1]">
                      THÔNG TIN TÀI KHOẢN NHẬN CHUYỂN KHOẢN
                    </p>
                    <p className="text-[15px] font-extrabold text-[#0c4a6e]">{transferBank}</p>
                    <p className="text-[20px] font-mono font-black tracking-wide text-[#0f172a]">{transferStk}</p>
                    <p className="text-[13px] font-extrabold uppercase">Chủ TK: {transferOwner}</p>
                    {showRemainingLine && (
                      <p className="text-[16px] font-black text-[#dc2626] pt-1">
                        Số tiền cần thanh toán: {formatVND(effectiveRemainingAmt)}
                      </p>
                    )}
                  </div>
                  {hasAnyVisiblePrice && (
                    <div className="text-[13px] space-y-1 tabular-nums">
                      {showPriceTotal && <p>Tổng đơn: <strong>{formatVND(order.totalPrice)}</strong></p>}
                      {showDepositLine && <p>Đã cọc: <strong>{formatVND(effectiveDepositAmt)}</strong></p>}
                    </div>
                  )}
                  <div className="flex flex-col items-end">
                    {renderSignatureGraphic()}
                    <p className="text-[14px] font-extrabold">{ownerNameDisplay}</p>
                  </div>
                  {renderFragileNoticeBlock(true)}
                </div>
              );
            }

            if (
              activeTemplateId === 'corporate_vat' ||
              activeTemplateId === 'a5_compact' ||
              activeTemplateId === 'deposit_receipt' ||
              activeTemplateId === 'installment_ledger' ||
              activeTemplateId === 'tech_service_ticket' ||
              activeTemplateId === 'showroom_luxury' ||
              activeTemplateId === 'modern_gradient' ||
              activeTemplateId === 'factory_wholesale' ||
              activeTemplateId === 'dark_monochrome' ||
              activeTemplateId === 'gift_vip_care'
            ) {
              const tplMeta = INVOICE_TEMPLATES.find((t) => t.id === activeTemplateId) || INVOICE_TEMPLATES[0];
              const isMono = activeTemplateId === 'dark_monochrome';
              const isLuxury = activeTemplateId === 'showroom_luxury';
              const accent = isMono ? '#111827' : tplMeta.accentHex;
              return (
                <div
                  className={`rounded-xl p-4 sm:p-5 space-y-4 ${isMono ? 'border-4 border-[#111827]' : isLuxury ? 'border-4 border-double border-[#b45309]' : 'border-2'}`}
                  style={{ borderColor: isMono ? '#111827' : isLuxury ? '#b45309' : accent }}
                >
                  {showSalesHeader && (
                    <div
                      className="rounded-xl p-3.5 text-[#ffffff] flex items-center justify-between gap-3"
                      style={{
                        background:
                          activeTemplateId === 'modern_gradient'
                            ? 'linear-gradient(135deg,#2563eb,#7c3aed)'
                            : activeTemplateId === 'showroom_luxury'
                              ? 'linear-gradient(135deg,#1e293b,#78350f)'
                              : accent,
                      }}
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-extrabold uppercase tracking-wider opacity-90">
                          {shopNameDisplay} {shopPhoneDisplay ? `· ĐT ${shopPhoneDisplay}` : ''}
                        </p>
                        <h1 className="text-[18px] sm:text-[21px] font-black uppercase leading-tight">
                          {tplMeta.headingText}
                        </h1>
                        {(hasOrderCode || displayDeliveryDate) && (
                          <p className="text-[11.5px] opacity-90 mt-0.5">
                            {hasOrderCode ? `Mã: ${displayOrderCode}` : ''}
                            {hasOrderCode && displayDeliveryDate ? ' • ' : ''}
                            {displayDeliveryDate ? `Giao: ${displayDeliveryDate}` : ''}
                          </p>
                        )}
                      </div>
                      {renderShopLogo('w-13 h-13')}
                    </div>
                  )}

                  {activeTemplateId === 'gift_vip_care' && (
                    <div className="rounded-xl bg-[#fff1f2] border border-[#fecdd3] px-3 py-2 text-[12.5px] font-bold text-[#9f1239]">
                      Trân trọng cảm ơn Quý khách hàng thân thiết đã đồng hành cùng {shopNameDisplay}. Hỗ trợ kỹ thuật ưu tiên 24/7!
                    </div>
                  )}

                  {hasCustomerInfoGrid && (
                    <div className="rounded-xl bg-[#f8fafc] border border-[#cbd5e1] p-3.5 flex items-start justify-between gap-3 text-[13.5px]">
                      <div className="space-y-1">
                        {(hasCustomerName || hasPhone) && (
                          <p>
                            <span className="font-bold">Khách hàng:</span> {order.customerName?.trim()}
                            {hasPhone ? ` (${order.phone.trim()})` : ''}
                          </p>
                        )}
                        {hasAddress && (
                          <p>
                            <span className="font-bold">Địa chỉ:</span> {order.address.trim()}
                          </p>
                        )}
                        {hasProductName && (
                          <p className="font-extrabold">
                            <span className="font-bold">Sản phẩm / Máy:</span> {order.productName.trim()}
                          </p>
                        )}
                        {showWarrantyLine && (
                          <p>
                            <span className="font-bold">Bảo hành:</span> {order.warranty?.trim()}
                          </p>
                        )}
                      </div>
                      {order.productImage && printOptions.includeImage && (
                        <img
                          src={order.productImage}
                          alt={order.productName}
                          className="w-[74px] h-[98px] rounded-lg object-cover border border-[#cbd5e1] shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      )}
                    </div>
                  )}

                  {hasAnyVisiblePrice && (
                    <div className="rounded-xl border border-[#cbd5e1] overflow-hidden text-[14px] tabular-nums">
                      {showPriceShipping && (
                        <div className="flex justify-between px-3 py-2 border-b border-[#e2e8f0]">
                          <span className="font-semibold text-[#475569]">Phí vận chuyển</span>
                          <span className="font-bold">{formatVND(order.shippingFee)}</span>
                        </div>
                      )}
                      {showPriceTotal && (
                        <div className="flex justify-between px-3 py-2 border-b border-[#e2e8f0] bg-[#f8fafc] font-extrabold">
                          <span>Giá máy / Tổng giá trị</span>
                          <span style={{ color: accent }}>{formatVND(order.totalPrice)}</span>
                        </div>
                      )}
                      {showDepositLine && (
                        <div className="flex flex-wrap justify-between gap-2 px-3 py-2 border-b border-[#e2e8f0]">
                          <span className="font-semibold text-[#475569]">Đã đặt cọc / Thanh toán</span>
                          {renderPaymentDetailLine(
                            order.paymentDeposit,
                            effectiveDepositAmt,
                            depositMethodLabel
                          )}
                        </div>
                      )}
                      {showRemainingLine && (
                        <div className="flex flex-wrap justify-between gap-2 px-3 py-2.5 bg-[#f1f5f9] font-black text-[15px]">
                          <span>
                            {activeTemplateId === 'installment_ledger'
                              ? 'Dư nợ còn lại cần thu'
                              : 'Thanh toán còn lại'}
                          </span>
                          <span style={{ color: accent }}>
                            {renderPaymentDetailLine(
                              order.paymentRemaining,
                              effectiveRemainingAmt,
                              remainingMethodLabel
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTemplateId === 'tech_service_ticket' && (
                    <div className="rounded-xl bg-[#eef2ff] border border-[#c7d2fe] p-3 text-[12px] text-[#312e81]">
                      <p className="font-extrabold">Biên bản kiểm tra kỹ thuật:</p>
                      <p>Máy đã được kỹ thuật viên căn chỉnh mô tơ, test thử tải và bàn giao đầy đủ phụ kiện đi kèm.</p>
                    </div>
                  )}

                  <div className="pt-2 flex justify-between items-end">
                    <div className="text-[12px] text-[#475569]">
                      {shopAddressDisplay && <p>{shopAddressDisplay}</p>}
                      <p className="italic">{tplMeta.name}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[13px] font-bold">Người lập phiếu / Xác nhận</p>
                      {renderSignatureGraphic()}
                      <p className="text-[14.5px] font-extrabold" style={{ color: accent }}>
                        {ownerNameDisplay}
                      </p>
                    </div>
                  </div>
                  {renderFragileNoticeBlock(activeTemplateId === 'a5_compact' || activeTemplateId === 'deposit_receipt')}
                </div>
              );
            }

            /* TEMPLATE 1 (DEFAULT): STANDARD VĨ LƯƠNG */
            return (
              <>
                {/* Row 1: 2 Columns Title & Rounded Gradient VL Logo */}
                {showSalesHeader && (
                  <div className="flex items-start justify-between gap-4">
                    <h1 className="text-[24px] sm:text-[28px] font-extrabold leading-[1.18] tracking-tight text-[#000000] uppercase">
                      PHIẾU BÁN HÀNG — VĨ
                      <br />
                      LƯƠNG BUSINESS
                    </h1>

                    {renderShopLogo('w-16 h-16')}
                  </div>
                )}

                {/* Info Rows (Strict Empty-Line Hiding Rules) */}
                <div
                  className={`${
                    showSalesHeader ? 'mt-4 ' : ''
                  }space-y-1.5 text-[15px] leading-snug text-[#000000]`}
                >
                  {(hasOrderCode || displayDeliveryDate) && (
                    <p>
                      {hasOrderCode && (
                        <>
                          <span className="font-bold">Mã đơn:</span> {displayOrderCode}
                        </>
                      )}
                      {hasOrderCode && displayDeliveryDate && ' • '}
                      {displayDeliveryDate && (
                        <>
                          <span className="font-bold">Ngày giao:</span> {displayDeliveryDate}
                        </>
                      )}
                    </p>
                  )}

                  {(hasCustomerName || hasPhone) && (
                    <p>
                      <span className="font-bold">Khách hàng:</span>{' '}
                      {order.customerName?.trim()}
                      {hasPhone ? ` (${order.phone.trim()})` : ''}
                    </p>
                  )}

                  {hasAddress && (
                    <p>
                      <span className="font-bold">Địa chỉ:</span> {order.address.trim()}
                    </p>
                  )}

                  {hasProductName && (
                    <p>
                      <span className="font-bold">Máy:</span> {order.productName.trim()}
                    </p>
                  )}

                  {showWarrantyLine && (
                    <p>
                      <span className="font-bold">Bảo hành:</span> {order.warranty?.trim()}
                    </p>
                  )}
                </div>

                {/* Machine Portrait Thumbnail (Hidden if empty or disabled in print options) */}
                {order.productImage && printOptions.includeImage && (
                  <div className="mt-3.5">
                    <img
                      src={order.productImage}
                      alt={order.productName}
                      className="w-[82px] h-[120px] rounded-xl object-cover border border-[#e2e8f0]"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}

                {/* Thin Light Gray Divider (Only if at least 1 price line is visible) */}
                {hasAnyVisiblePrice && (
                  <hr className="my-5 border-0 border-t border-[#e2e8f0]" />
                )}

                {/* Price Summary Lines (Hide any 0 đ / empty / unchecked line) */}
                {hasAnyVisiblePrice && (
                  <div className="space-y-2 text-[15px] leading-snug text-[#000000] tabular-nums">
                    {showPriceShipping && (
                      <p>
                        <span className="font-bold">Phí vận chuyển:</span>{' '}
                        {formatVND(order.shippingFee)}
                      </p>
                    )}

                    {showPriceTotal && (
                      <p>
                        <span className="font-bold">Giá máy / Tổng tiền:</span>{' '}
                        {formatVND(order.totalPrice)}
                      </p>
                    )}

                    {showDepositLine && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold">Tiền cọc / Đã thanh toán:</span>{' '}
                        {renderPaymentDetailLine(
                          order.paymentDeposit,
                          effectiveDepositAmt,
                          depositMethodLabel
                        )}
                      </div>
                    )}

                    {showRemainingLine && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold">Thanh toán còn lại:</span>{' '}
                        {renderPaymentDetailLine(
                          order.paymentRemaining,
                          effectiveRemainingAmt,
                          remainingMethodLabel
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Bottom Right Signature Block */}
                <div className="mt-8 flex flex-col items-end text-right text-[#000000]">
                  <p className="text-[14px] font-bold">Người lập phiếu / Xác nhận</p>
                  {renderSignatureGraphic()}
                  <p className="text-[15px] font-bold">{ownerNameDisplay}</p>
                </div>

                {/* Largest Notice at Bottom When Checked */}
                {renderFragileNoticeBlock(false)}
              </>
            );
          })()}
        </div>
      </div>

      {/* Lightbox to View Captured JPG */}
      {showJpgPreview && savedJpg && (
        <div
          className="no-print fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowJpgPreview(false)}
        >
          <div
            className="app-card max-w-xl w-full p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold truncate">{savedJpg.fileName}</span>
              <button
                type="button"
                onClick={() => setShowJpgPreview(false)}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
            <img
              src={savedJpg.dataUrl}
              alt={savedJpg.fileName}
              className="w-full max-h-[72vh] object-contain rounded-2xl bg-white border border-white/80"
            />
          </div>
        </div>
      )}

      {/* 3-Step Liquid Glass Bluetooth & Wi-Fi Printer Modal */}
      <BluetoothPrintModal
        isOpen={printModalOpen}
        order={order}
        ownerName={settings.ownerName || 'Trần Vĩ Lương'}
        defaultWifiPrinter={settings.defaultWifiPrinter || null}
        printOptions={printOptions}
        speakPrompts={speakButtonPrompts}
        onChangePrintOptions={handleChangePrintOptions}
        onSavePdf={handleSavePdf}
        onSaveJpg={handleSaveJpg}
        onOpenFilePrint={() => {
          setPrintModalOpen(false);
          setFilePrintOpen(true);
        }}
        onClose={() => setPrintModalOpen(false)}
        onSpeakAction={onSpeakUrgent || onSpeakAction}
      />

      {/* File Print Modal (.pdf, .jpg, .png, .txt) */}
      <FilePrintModal
        isOpen={filePrintOpen}
        onClose={() => setFilePrintOpen(false)}
        defaultWifiPrinter={settings.defaultWifiPrinter || null}
        onSpeakAction={onSpeakAction}
      />
    </div>
  );
};
