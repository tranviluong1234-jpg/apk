import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Media } from '@capacitor-community/media';
import React, { useEffect, useRef, useState } from 'react';
import { AppSettings, Order, PaymentDetail } from '../types/app';
import { PrintOptionsConfig } from '../utils/bluetoothPrinter';
import { registerBackModalHandler } from '../utils/backNavigation';
import { isNativeAndroid, nativeOpenExternalUrl, nativeOpenZalo } from '../utils/capacitorBridge';
import { formatVND } from '../utils/format';
import { BluetoothPrintModal } from './BluetoothPrintModal';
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
    throw new Error(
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
  const [printOptions, setPrintOptions] = useState<PrintOptionsConfig>({
    paperSize: 'A4',
    customWidthMm: 80,
    copies: 1,
    includeImage: true,
    includeSignature: true,
    includeBankLogo: true,
  });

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
  }, [printModalOpen, showJpgPreview, showShareFallback, onClose]);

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
  const hasAnyPrice = hasTotal || hasShipping || hasDeposit || hasRemaining;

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
        if (!Capacitor.isPluginAvailable('Filesystem')) {
          throw new Error(
            'Plugin Filesystem chưa sẵn sàng trên Android. Anh vui lòng đồng bộ lại bản build APK mới nhất.'
          );
        }

        const base64Data = extractBase64Payload(dataUrl);
        if (!base64Data) {
          throw new Error('Không tạo được dữ liệu ảnh JPG.');
        }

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
              <span>In phiếu</span>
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

        {/* Exact A4 White Print Sheet (Captured by html2canvas & window.print, using standard hex colors for crisp JPG) */}
        <div
          ref={sheetRef}
          id="invoice-print-sheet"
          className="bg-[#ffffff] text-[#000000] rounded-2xl p-6 sm:p-8 shadow-2xl font-sans"
          style={{
            fontFamily:
              'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            backgroundColor: '#ffffff',
            color: '#000000',
          }}
        >
          {/* Row 1: 2 Columns Title & Rounded Gradient VL Logo */}
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-[24px] sm:text-[28px] font-extrabold leading-[1.18] tracking-tight text-[#000000] uppercase">
              PHIẾU BÁN HÀNG — VĨ
              <br />
              LƯƠNG BUSINESS
            </h1>

            {isCustomUploadedLogo ? (
              <img
                src={settings.businessLogoUrl}
                alt="Logo VĨ LƯƠNG BUSINESS"
                className="w-16 h-16 rounded-2xl object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div
                className="w-16 h-16 rounded-2xl shrink-0 flex flex-col items-center justify-center shadow-md"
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
            )}
          </div>

          {/* Info Rows (Strict Empty-Line Hiding Rules) */}
          <div className="mt-4 space-y-1.5 text-[15px] leading-snug text-[#000000]">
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

            {hasWarranty && (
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
          {hasAnyPrice && (
            <hr className="my-5 border-0 border-t border-[#e2e8f0]" />
          )}

          {/* Price Summary Lines (Hide any 0 đ / empty line) */}
          {hasAnyPrice && (
            <div className="space-y-2 text-[15px] leading-snug text-[#000000] tabular-nums">
              {hasShipping && (
                <p>
                  <span className="font-bold">Phí vận chuyển:</span>{' '}
                  {formatVND(order.shippingFee)}
                </p>
              )}

              {hasTotal && (
                <p>
                  <span className="font-bold">Tổng tiền:</span>{' '}
                  {formatVND(order.totalPrice)}
                </p>
              )}

              {hasDeposit && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold">Đã cọc/thanh toán:</span>{' '}
                  {renderPaymentDetailLine(
                    order.paymentDeposit,
                    effectiveDepositAmt,
                    depositMethodLabel
                  )}
                </div>
              )}

              {hasRemaining && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold">Còn lại:</span>{' '}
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

            {printOptions.includeSignature && (
              <div className="my-2 h-28 flex items-center justify-end">
                {settings.signatureImageUrl ? (
                  <img
                    src={settings.signatureImageUrl}
                    alt="Chữ ký Trần Vĩ Lương"
                    className="max-h-28 w-auto object-contain"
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
            )}

            <p className="text-[15px] font-bold">
              {settings.ownerName || 'Trần Vĩ Lương'}
            </p>
          </div>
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

      {/* 3-Step Liquid Glass Bluetooth Printer Modal */}
      <BluetoothPrintModal
        isOpen={printModalOpen}
        order={order}
        ownerName={settings.ownerName || 'Trần Vĩ Lương'}
        printOptions={printOptions}
        speakPrompts={speakButtonPrompts}
        onChangePrintOptions={setPrintOptions}
        onSavePdf={handleSavePdf}
        onSaveJpg={handleSaveJpg}
        onClose={() => setPrintModalOpen(false)}
        onSpeakAction={onSpeakUrgent || onSpeakAction}
      />
    </div>
  );
};
