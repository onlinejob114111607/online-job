import { packRaster, trimBottom } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import type { ReceiptData } from '../components/Receipt';
import { dateTime, money } from './format';

/**
 * يرسم الفاتورة على Canvas بعرض الطابعة (576 نقطة لورق 80مم، 384 لـ 58مم)
 * ثم يحوّلها لصورة 1-bit. الرسم في المتصفح يحل مشكلة الخط العربي في الطابعات الحرارية.
 */
export function renderReceiptRaster(
  widthPx: 576 | 384,
  tenantName: string,
  footer: string,
  r: ReceiptData,
): { base64: string; heightPx: number } {
  const scale = widthPx / 576;
  const pad = Math.round(16 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = 4000;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(ar.errors.generic);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  ctx.direction = 'rtl';
  ctx.textBaseline = 'top';
  let y = pad;
  const font = (px: number, bold = false) =>
    (ctx.font = `${bold ? 800 : 500} ${Math.round(px * scale)}px Cairo, sans-serif`);
  const center = (text: string, px: number, bold = false) => {
    font(px, bold);
    ctx.textAlign = 'center';
    ctx.fillText(text, widthPx / 2, y, widthPx - pad * 2);
    y += Math.round(px * scale * 1.5);
  };
  const row = (right: string, left: string, px = 26, bold = false) => {
    font(px, bold);
    ctx.textAlign = 'right';
    ctx.fillText(right, widthPx - pad, y, widthPx * 0.65);
    ctx.textAlign = 'left';
    ctx.fillText(left, pad, y);
    y += Math.round(px * scale * 1.5);
  };
  const line = () => {
    ctx.fillRect(pad, y + 4, widthPx - pad * 2, Math.max(2, Math.round(2 * scale)));
    y += Math.round(16 * scale);
  };

  center(tenantName, 40, true);
  center(`${ar.receipt.title} ${ar.receipt.number} ${r.number}`, 26);
  center(dateTime(r.paidAt), 24);
  if (r.tableNumber) center(`${ar.cafe.table} ${r.tableNumber}`, 34, true);
  line();
  if (r.deviceLabel) row(r.deviceLabel, money(r.timePiasters));
  for (const o of r.orders) row(`${o.name} × ${o.qty}`, money(o.qty * o.unitPricePiasters));
  if (r.discountPiasters > 0) row(ar.checkout.discount, `-${money(r.discountPiasters)}`);
  line();
  row(ar.common.total, money(r.totalPiasters), 34, true);
  center(ar.checkout.methods[r.method], 24);
  center(footer || ar.receipt.thanks, 24);
  y += pad;

  const height = Math.min(y, canvas.height);
  const img = ctx.getImageData(0, 0, widthPx, height).data;
  const gray = new Uint8Array(widthPx * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (img[i * 4]! * 299 + img[i * 4 + 1]! * 587 + img[i * 4 + 2]! * 114) / 1000;
  }
  const packed = packRaster(gray, widthPx, height);
  const h = trimBottom(packed, widthPx, height);
  const bytes = packed.subarray(0, Math.ceil(widthPx / 8) * h);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { base64: btoa(bin), heightPx: h };
}
