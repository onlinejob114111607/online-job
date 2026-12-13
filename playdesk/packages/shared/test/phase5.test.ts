import { describe, expect, it } from 'vitest';
import { escposRaster, packRaster, trimBottom } from '../src/escpos';
import { maxRedeemHours, normalizePhone, pointsFor, redeemValue } from '../src/loyalty';

describe('الولاء', () => {
  it('تطبيع أرقام الموبايل المصرية', () => {
    expect(normalizePhone('+20 100 123 4567')).toBe('01001234567');
    expect(normalizePhone('00201001234567')).toBe('01001234567');
    expect(normalizePhone('010-0123-4567')).toBe('01001234567');
    expect(normalizePhone('1001234567')).toBe('01001234567');
    expect(normalizePhone('٠١٠٠١٢٣٤٥٦٧')).toBe('01001234567');
  });
  it('النقاط والساعات المجانية', () => {
    expect(pointsFor(8833, 1000)).toBe(8);
    expect(pointsFor(0, 1000)).toBe(0);
    expect(maxRedeemHours(250, 100)).toBe(2);
    expect(redeemValue(1, 4000, 10_000)).toBe(4000);
    expect(redeemValue(2, 6000, 9000)).toBe(9000); // بحد أقصى تكلفة الوقت
  });
});

describe('ESC/POS', () => {
  it('packRaster: 1 = أسود، MSB أولًا', () => {
    // صف 10 بكسل: أسود عند 0 و 7 و 8
    const g = Array.from({ length: 10 }, (_, i) => ([0, 7, 8].includes(i) ? 0 : 255));
    expect(Array.from(packRaster(g, 10, 1))).toEqual([0b10000001, 0b10000000]);
  });
  it('trimBottom يحذف الصفوف البيضاء', () => {
    const p = new Uint8Array([0xff, 0, 0, 0]);
    expect(trimBottom(p, 8, 4)).toBe(1);
  });
  it('escposRaster: تهيئة + GS v 0 + قص', () => {
    const packed = new Uint8Array(72 * 300).fill(0xaa);
    const out = escposRaster(packed, 576, 300);
    expect(Array.from(out.subarray(0, 2))).toEqual([0x1b, 0x40]);
    expect(Array.from(out.subarray(2, 10))).toEqual([0x1d, 0x76, 0x30, 0, 72, 0, 0, 1]); // 256 سطر
    expect(Array.from(out.subarray(out.length - 4))).toEqual([0x1d, 0x56, 0x42, 0]);
    expect(out.length).toBe(2 + 8 * 2 + 72 * 300 + 3 + 4);
  });
});
