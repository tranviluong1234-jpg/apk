import { AppSettings, Order } from '../types/app';
import { formatVND } from './format';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function exportOrderInvoiceJpg(order: Order, settings: AppSettings): Promise<void> {
  const width = 1240;
  const height = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Outer border frame
  ctx.strokeStyle = '#1E3A8A';
  ctx.lineWidth = 4;
  ctx.strokeRect(48, 48, width - 96, height - 96);

  // Header band
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(48, 48, width - 96, 185);

  const logoImg = await loadImage(settings.businessLogoUrl);
  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(82, 78, 125, 125, 18);
    ctx.clip();
    ctx.drawImage(logoImg, 82, 78, 125, 125);
    ctx.restore();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 42px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(settings.businessName || 'VĨ LƯƠNG BUSINESS', 235, 124);

  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 24px "Manrope", sans-serif';
  ctx.fillText('PHIẾU BÁN HÀNG & BẢO HÀNH CHÍNH THỨC (TRANG 1/1)', 235, 166);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '20px "Manrope", sans-serif';
  ctx.fillText(`Chủ cửa hàng: ${settings.ownerName || 'Trần Vĩ Lương'}   ·   Mã đơn: ${order.orderCode}`, 235, 204);

  // Order metadata
  let y = 290;
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('THÔNG TIN KHÁCH HÀNG & GIAO NHẬN', 84, y);
  y += 22;
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(84, y);
  ctx.lineTo(width - 84, y);
  ctx.stroke();

  y += 46;
  const rows: Array<[string, string]> = [
    ['Khách hàng:', order.customerName],
    ['Số điện thoại / Zalo:', order.phone],
    ['Địa chỉ giao máy:', order.address || 'Nhận tại cửa hàng'],
    ['Ngày giao máy:', order.deliveryDate || new Date(order.createdAt).toLocaleDateString('vi-VN')],
    ['Ngày lập phiếu:', new Date(order.createdAt).toLocaleString('vi-VN')],
  ];

  rows.forEach(([label, value]) => {
    ctx.fillStyle = '#475569';
    ctx.font = '600 24px "Manrope", sans-serif';
    ctx.fillText(label, 84, y);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 24px "Manrope", sans-serif';
    ctx.fillText(value, 390, y);
    y += 46;
  });

  // Machine section
  y += 25;
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('CHI TIẾT MÁY & THANH TOÁN', 84, y);
  y += 22;
  ctx.beginPath();
  ctx.moveTo(84, y);
  ctx.lineTo(width - 84, y);
  ctx.stroke();

  y += 38;
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(84, y, width - 168, 220, 16);
  ctx.fill();
  ctx.stroke();

  const productImg = order.productImage ? await loadImage(order.productImage) : null;
  if (productImg) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(108, y + 22, 176, 176, 12);
    ctx.clip();
    ctx.drawImage(productImg, 108, y + 22, 176, 176);
    ctx.restore();
  }

  const textStartX = productImg ? 314 : 114;
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 30px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(order.productName, textStartX, y + 66);

  ctx.fillStyle = '#334155';
  ctx.font = '23px "Manrope", sans-serif';
  ctx.fillText(`Giá máy: ${formatVND(order.totalPrice)}`, textStartX, y + 114);
  ctx.fillText(
    `Đã cọc (${order.depositMethod === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt'}): ${formatVND(order.depositAmount)}   ·   Phí ship: ${formatVND(order.shippingFee)}`,
    textStartX,
    y + 154
  );

  ctx.fillStyle = '#1D4ED8';
  ctx.font = 'bold 28px "JetBrains Mono", monospace';
  ctx.fillText(
    `Còn lại (${order.remainingMethod === 'transfer' ? 'Chuyển khoản' : order.remainingMethod === 'cod' ? 'COD' : 'Tiền mặt'}): ${formatVND(order.remainingAmount)}`,
    textStartX,
    y + 196
  );

  y += 265;

  if (order.bankName || order.bankAccountNumber) {
    ctx.fillStyle = '#EFF6FF';
    ctx.strokeStyle = '#93C5FD';
    ctx.beginPath();
    ctx.roundRect(84, y, width - 168, 126, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1E3A8A';
    ctx.font = 'bold 24px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`THÔNG TIN CHUYỂN KHOẢN: ${order.bankName || ''}`, 112, y + 46);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 24px "JetBrains Mono", monospace';
    ctx.fillText(`STK: ${order.bankAccountNumber || '---'}   ·   Chủ TK: ${order.bankAccountOwner || 'TRẦN VĨ LƯƠNG'}`, 112, y + 92);
    y += 160;
  }

  if (order.notes) {
    ctx.fillStyle = '#475569';
    ctx.font = 'italic 22px "Manrope", sans-serif';
    ctx.fillText(`Ghi chú: ${order.notes}`, 84, y + 20);
    y += 64;
  }

  // Signature section at bottom
  const sigY = 1360;
  ctx.strokeStyle = '#CBD5E1';
  ctx.beginPath();
  ctx.moveTo(84, sigY - 24);
  ctx.lineTo(width - 84, sigY - 24);
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('KHÁCH HÀNG KÝ NHẬN', 150, sigY + 20);
  ctx.fillText('ĐẠI DIỆN VĨ LƯƠNG BUSINESS', 760, sigY + 20);

  const sigImg = await loadImage(settings.signatureImageUrl);
  if (sigImg) {
    ctx.drawImage(sigImg, 780, sigY + 42, 300, 140);
  } else {
    ctx.fillStyle = '#1D4ED8';
    ctx.font = 'italic bold 42px Georgia, serif';
    ctx.fillText('Trần Vĩ Lương', 790, sigY + 125);
  }

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px "Manrope", sans-serif';
  ctx.fillText(order.customerName, 175, sigY + 220);
  ctx.fillText(settings.ownerName || 'Trần Vĩ Lương', 845, sigY + 220);

  ctx.fillStyle = '#64748B';
  ctx.font = '19px "Manrope", sans-serif';
  ctx.fillText('Cảm ơn quý khách đã tin tưởng VĨ LƯƠNG BUSINESS — Phiếu có giá trị bảo hành điện tử.', 84, height - 80);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `hoa-don-${order.orderCode}.jpg`;
  a.click();
}
