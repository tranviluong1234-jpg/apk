import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import React, { useEffect, useRef, useState } from 'react';
import {
  getSavedBluetoothPrinter,
  getSavedWifiPrinter,
  SavedWifiPrinter,
} from '../utils/bluetoothPrinter';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  isNativeAndroid,
  nativePrintDocumentWithAndroid,
  nativePrintWifiEscPos,
} from '../utils/capacitorBridge';
import { Icon3D } from './Icon3D';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface FilePrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultWifiPrinter?: SavedWifiPrinter | null;
  onSpeakAction?: (text: string) => void;
}

type SupportedFileKind = 'pdf' | 'image' | 'text';
type FilePaperSize = 'A4' | 'A5' | '58mm' | '80mm';

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

function stripVietnameseForThermal(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export const FilePrintModal: React.FC<FilePrintModalProps> = ({
  isOpen,
  onClose,
  defaultWifiPrinter,
  onSpeakAction,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  const [fileName, setFileName] = useState('');
  const [fileSizeLabel, setFileSizeLabel] = useState('');
  const [fileKind, setFileKind] = useState<SupportedFileKind | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [rawTextContent, setRawTextContent] = useState('');
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfNumPages, setPdfNumPages] = useState(0);
  const [, setPdfBase64] = useState('');

  const [paperSize, setPaperSize] = useState<FilePaperSize>('A4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [copies, setCopies] = useState(1);

  const [loadingFile, setLoadingFile] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const activeWifi = defaultWifiPrinter || getSavedWifiPrinter();
  const activeBt = getSavedBluetoothPrinter();

  useEffect(() => {
    if (!isOpen) return;
    return registerBackModalHandler('file-print-modal', () => {
      onClose();
      return true;
    });
  }, [isOpen, onClose]);

  const renderPdfPageToCanvas = async (pageNum: number) => {
    const doc = pdfDocRef.current;
    const canvas = pdfCanvasRef.current;
    if (!doc || !canvas) return;
    try {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.5 });
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    } catch {
      setErrorMsg('Không hiển thị được trang PDF này.');
    }
  };

  useEffect(() => {
    if (fileKind === 'pdf' && pdfDocRef.current && pdfNumPages > 0) {
      void renderPdfPageToCanvas(pdfPage);
    }
  }, [fileKind, pdfPage, pdfNumPages]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setStatusMsg('');

    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('Tệp vượt quá giới hạn 25MB. Anh vui lòng chọn tệp nhỏ hơn nhé.');
      return;
    }

    const lower = file.name.toLowerCase();
    const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
    const isImg =
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.png') ||
      file.type.startsWith('image/');
    const isTxt = lower.endsWith('.txt') || file.type === 'text/plain';

    if (!isPdf && !isImg && !isTxt) {
      setErrorMsg('Chỉ hỗ trợ tệp .pdf, .jpg, .jpeg, .png hoặc .txt.');
      return;
    }

    setLoadingFile(true);
    setFileName(file.name);
    setFileSizeLabel(`${Math.max(1, Math.round(file.size / 1024))} KB`);
    setImageDataUrl('');
    setRawTextContent('');
    setPdfBase64('');
    setPdfNumPages(0);
    setPdfPage(1);

    try {
      if (isPdf) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await loadingTask.promise;
        pdfDocRef.current = doc;
        setPdfNumPages(doc.numPages);
        setFileKind('pdf');

        const chunkSize = 0x8000;
        let binary = '';
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        setPdfBase64(btoa(binary));
        window.setTimeout(() => void renderPdfPageToCanvas(1), 60);
      } else if (isImg) {
        const reader = new FileReader();
        const resultUrl = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'));
          reader.readAsDataURL(file);
        });
        setImageDataUrl(resultUrl);
        setFileKind('image');
      } else {
        const txt = await file.text();
        setRawTextContent(txt);
        setFileKind('text');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Không đọc được nội dung tệp vừa chọn.'
      );
      setFileKind(null);
    } finally {
      setLoadingFile(false);
    }
  };

  const handlePrintWithSystem = async () => {
    if (!fileKind) return;
    setPrinting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      if (isNativeAndroid()) {
        let base64Data = '';
        let mimeType = 'text/html';
        let htmlContent = '';

        if (fileKind === 'pdf' && pdfDocRef.current) {
          const pageCount = Math.min(pdfDocRef.current.numPages, 12);
          const pageImgs: string[] = [];
          for (let p = 1; p <= pageCount; p += 1) {
            const page = await pdfDocRef.current.getPage(p);
            const vp = page.getViewport({ scale: 1.4 });
            const c = document.createElement('canvas');
            const cCtx = c.getContext('2d');
            if (cCtx) {
              c.width = vp.width;
              c.height = vp.height;
              await page.render({ canvasContext: cCtx, viewport: vp, canvas: c }).promise;
              pageImgs.push(c.toDataURL('image/jpeg', 0.92));
            }
          }
          const copyBlocks = Array.from({ length: copies })
            .map((_, cIdx) =>
              pageImgs
                .map(
                  (src, pIdx) =>
                    `<div style="${cIdx > 0 || pIdx > 0 ? 'page-break-before:always;' : ''}text-align:center;"><img src="${src}" style="max-width:100%;height:auto;"/></div>`
                )
                .join('')
            )
            .join('');
          htmlContent = `<!doctype html><html><head><style>@page{size:${paperSize} ${orientation};margin:6mm;}body{margin:0;padding:0;}</style></head><body>${copyBlocks}</body></html>`;
        } else if (fileKind === 'image' && imageDataUrl) {
          if (copies > 1) {
            const copyBlocks = Array.from({ length: copies })
              .map(
                (_, i) =>
                  `<div style="${i > 0 ? 'page-break-before:always;' : ''}text-align:center;"><img src="${imageDataUrl}" style="max-width:100%;height:auto;"/></div>`
              )
              .join('');
            htmlContent = `<!doctype html><html><head><style>@page{size:${paperSize} ${orientation};margin:6mm;}body{margin:0;padding:0;}</style></head><body>${copyBlocks}</body></html>`;
          } else {
            base64Data = imageDataUrl.split(',')[1] || '';
            mimeType = imageDataUrl.includes('image/png') ? 'image/png' : 'image/jpeg';
          }
        } else if (fileKind === 'text') {
          const copyBlocks = Array.from({ length: copies })
            .map(
              (_, i) =>
                `<pre style="${i > 0 ? 'page-break-before:always;' : ''}font-family:monospace;white-space:pre-wrap;font-size:13px;">${rawTextContent
                  .replace(/&/g, '&amp;')
                  .replace(/</g, '&lt;')}</pre>`
            )
            .join('');
          htmlContent = `<!doctype html><html><head><style>@page{size:${paperSize} ${orientation};margin:12mm;}</style></head><body style="margin:12px;">${copyBlocks}</body></html>`;
        }

        const res = await nativePrintDocumentWithAndroid({
          title: fileName || 'ViLuong_File_Print',
          mimeType,
          base64Data: base64Data || undefined,
          htmlContent: htmlContent || undefined,
        });
        if (res.started) {
          setStatusMsg(`Đã mở hộp thoại In hệ thống Android (${paperSize}, ${copies} bản).`);
          onSpeakAction?.('Đã gửi tệp sang trình in hệ thống Android');
          return;
        }
        setErrorMsg(res.error || 'Không mở được trình in Android.');
        return;
      }

      const frame = document.createElement('iframe');
      frame.style.position = 'fixed';
      frame.style.right = '0';
      frame.style.bottom = '0';
      frame.style.width = '0';
      frame.style.height = '0';
      frame.style.border = '0';
      document.body.appendChild(frame);

      const doc = frame.contentDocument || frame.contentWindow?.document;
      if (!doc) {
        document.body.removeChild(frame);
        setErrorMsg('Trình duyệt không hỗ trợ khung in lúc này.');
        return;
      }

      let bodyHtml = '';
      if (fileKind === 'image' && imageDataUrl) {
        bodyHtml = `<img src="${imageDataUrl}" style="max-width:100%;height:auto;display:block;margin:0 auto;" />`;
      } else if (fileKind === 'text') {
        bodyHtml = `<pre style="font-family:monospace;white-space:pre-wrap;font-size:13px;">${rawTextContent
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')}</pre>`;
      } else if (fileKind === 'pdf' && pdfCanvasRef.current) {
        const snap = pdfCanvasRef.current.toDataURL('image/png');
        bodyHtml = `<img src="${snap}" style="max-width:100%;height:auto;display:block;margin:0 auto;" />`;
      }

      const repeatedHtml = Array.from({ length: copies })
        .map(
          (_, i) =>
            `<div style="${i > 0 ? 'page-break-before:always;' : ''}">${bodyHtml}</div>`
        )
        .join('');

      doc.open();
      doc.write(
        `<!doctype html><html><head><style>@page{size:${paperSize === 'A5' ? 'A5' : paperSize === '80mm' ? '80mm auto' : paperSize === '58mm' ? '58mm auto' : 'A4'} ${orientation};margin:6mm;}body{margin:0;padding:0;}</style></head><body>${repeatedHtml}</body></html>`
      );
      doc.close();

      window.setTimeout(() => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
          setStatusMsg(`Đã mở lệnh in (${paperSize}, ${copies} bản).`);
          onSpeakAction?.('Đã gửi lệnh in tệp');
        } catch {
          setErrorMsg('Không thể mở hộp thoại in của trình duyệt.');
        } finally {
          window.setTimeout(() => {
            if (frame.parentNode) frame.parentNode.removeChild(frame);
          }, 1500);
        }
      }, 250);
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintOverWifi = async () => {
    const host = activeWifi?.host?.trim();
    if (!host) {
      setErrorMsg('Chưa cấu hình máy in Wi-Fi / LAN. Anh vào Cài đặt hoặc Chọn máy in Wi-Fi trước nhé.');
      return;
    }
    if (fileKind !== 'text') {
      setErrorMsg('In qua cổng RAW TCP 9100 hỗ trợ trực tiếp file .txt; file PDF/Ảnh vui lòng bấm "In hệ thống Android / PDF" để máy in mạng xử lý chuẩn màu.');
      return;
    }
    setPrinting(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const singleCopy = stripVietnameseForThermal(rawTextContent);
      const payloadText =
        copies > 1
          ? Array.from({ length: copies }, () => singleCopy).join('\n--- LIEN 2 ---\n')
          : singleCopy;
      const port = Number(activeWifi?.port) || 9100;
      const res = await nativePrintWifiEscPos({
        host,
        port,
        text: payloadText,
      });
      if (res.printed) {
        setStatusMsg(`Đã in thành công qua Wi-Fi (${host}:${port})`);
        onSpeakAction?.('Đã in tệp qua máy in Wi-Fi');
      } else {
        setErrorMsg(res.error || 'In qua máy in Wi-Fi chưa thành công.');
      }
    } finally {
      setPrinting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[72] bg-slate-950/65 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="app-card max-w-2xl w-full p-4 sm:p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/40">
          <div className="flex items-center gap-2.5">
            <Icon3D name="print" size={32} />
            <div>
              <h3 className="text-base sm:text-lg font-extrabold">Chọn file từ điện thoại để in</h3>
              <p className="text-[11px] app-text-muted">
                Hỗ trợ PDF (.pdf), Ảnh (.jpg, .png), Văn bản (.txt) · Tối đa 25MB
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer"
          >
            Đóng
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,.txt,application/pdf,image/jpeg,image/png,text/plain"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-glass-3d min-h-[44px] px-4 text-xs sm:text-sm font-extrabold cursor-pointer"
          >
            {fileName ? 'Chọn tệp khác' : 'Chọn file để in (.pdf, .jpg, .png, .txt)'}
          </button>
          {fileName && (
            <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-white/50 text-slate-900 truncate max-w-full">
              {fileName} ({fileSizeLabel})
            </span>
          )}
        </div>

        <div className="app-card-muted p-3 grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="font-extrabold block">Khổ giấy</span>
            <select
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as FilePaperSize)}
              className="w-full min-h-[38px] px-2.5 app-input font-bold"
            >
              <option value="A4">A4 (Chuẩn văn phòng)</option>
              <option value="A5">A5 (Nửa tờ)</option>
              <option value="80mm">80mm (Nhiệt K80)</option>
              <option value="58mm">58mm (Nhiệt K58)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="font-extrabold block">Hướng giấy</span>
            <select
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
              className="w-full min-h-[38px] px-2.5 app-input font-bold"
            >
              <option value="portrait">Dọc (Portrait)</option>
              <option value="landscape">Ngang (Landscape)</option>
            </select>
          </label>

          <label className="space-y-1 col-span-2 sm:col-span-1">
            <span className="font-extrabold block">Số bản in</span>
            <input
              type="number"
              min={1}
              max={10}
              value={copies}
              onChange={(e) =>
                setCopies(Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))))
              }
              className="w-full min-h-[38px] px-2.5 app-input font-bold"
            />
          </label>
        </div>

        {loadingFile && (
          <div className="p-4 text-center text-xs font-bold app-text-muted">
            Đang đọc và dựng xem trước tệp...
          </div>
        )}

        {fileKind === 'pdf' && (
          <div className="app-card-muted p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-extrabold">
                Xem trước PDF · Trang {pdfPage}/{pdfNumPages}
              </span>
              {pdfNumPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={pdfPage <= 1}
                    onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                    className="btn-glass-secondary min-h-[32px] px-2.5 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Trang trước
                  </button>
                  <button
                    type="button"
                    disabled={pdfPage >= pdfNumPages}
                    onClick={() => setPdfPage((p) => Math.min(pdfNumPages, p + 1))}
                    className="btn-glass-secondary min-h-[32px] px-2.5 font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Trang sau
                  </button>
                </div>
              )}
            </div>
            <div className="bg-white rounded-xl p-2 flex justify-center max-h-[48vh] overflow-auto">
              <canvas ref={pdfCanvasRef} className="max-w-full h-auto shadow" />
            </div>
          </div>
        )}

        {fileKind === 'image' && imageDataUrl && (
          <div className="bg-white rounded-2xl p-2.5 flex justify-center max-h-[48vh] overflow-auto">
            <img src={imageDataUrl} alt={fileName} className="max-w-full h-auto object-contain rounded-lg" />
          </div>
        )}

        {fileKind === 'text' && (
          <pre className="app-card-muted p-3 text-xs font-mono whitespace-pre-wrap max-h-[42vh] overflow-y-auto">
            {rawTextContent || '(Tệp văn bản trống)'}
          </pre>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-500/20 border border-rose-400 text-xs font-bold text-rose-900 dark:text-rose-100">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-400 text-xs font-bold text-emerald-900 dark:text-emerald-100">
            {statusMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/40">
          <div className="text-[11px] app-text-muted space-y-0.5">
            {activeWifi && (
              <p>
                Wi-Fi / LAN sẵn sàng: <strong>{activeWifi.name}</strong> ({activeWifi.host}:{activeWifi.port})
              </p>
            )}
            {activeBt && (
              <p>
                Bluetooth đã lưu: <strong>{activeBt.name}</strong>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {fileKind === 'text' && activeWifi && (
              <button
                type="button"
                disabled={!fileKind || printing}
                onClick={() => void handlePrintOverWifi()}
                className="btn-glass-secondary min-h-[42px] px-3.5 text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                In qua Wi-Fi ({activeWifi.host})
              </button>
            )}
            <button
              type="button"
              disabled={!fileKind || printing}
              onClick={() => void handlePrintWithSystem()}
              className="btn-glass-3d min-h-[42px] px-4 text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
            >
              {printing
                ? 'Đang chuẩn bị in...'
                : isNativeAndroid()
                  ? 'In bằng Android PrintManager / Wi-Fi'
                  : 'In ngay'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
