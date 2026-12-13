import { describe, expect, it } from 'vitest';
import { formatPiasters, poundsToPiasters } from '../src';

describe('money', () => {
  it('يحوّل الجنيه إلى قروش بدون أخطاء كسور', () => {
    expect(poundsToPiasters(0.1 + 0.2)).toBe(30);
    expect(poundsToPiasters(12.5)).toBe(1250);
  });

  it('ينسّق بالأرقام الغربية', () => {
    expect(formatPiasters(1250)).toBe('12.50 ج.م');
    expect(formatPiasters(1200)).toBe('12 ج.م');
    expect(formatPiasters(123456705)).toBe('1,234,567.05 ج.م');
    expect(formatPiasters(-50)).toBe('-0.50 ج.م');
  });

  it('يرفض المبالغ غير الصحيحة', () => {
    expect(() => formatPiasters(1.5)).toThrow();
  });
});
