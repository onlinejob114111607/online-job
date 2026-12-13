import { describe, expect, it } from 'vitest';
import { businessDayOf } from '../src';

describe('businessDayOf — يوم العمل', () => {
  it('جلسة 1:00 فجرًا تُحسب على يوم العمل السابق', () => {
    // 14 ديسمبر 1:00 ص القاهرة = 13 ديسمبر 23:00 UTC
    expect(businessDayOf(Date.UTC(2026, 11, 13, 23, 0))).toBe('2026-12-13');
  });

  it('بعد ساعة البداية تُحسب على نفس اليوم', () => {
    // 14 ديسمبر 7:00 ص القاهرة
    expect(businessDayOf(Date.UTC(2026, 11, 14, 5, 0))).toBe('2026-12-14');
  });

  it('الساعة 6:00 بالضبط تبدأ يومًا جديدًا', () => {
    expect(businessDayOf(Date.UTC(2026, 11, 14, 4, 0))).toBe('2026-12-14');
    expect(businessDayOf(Date.UTC(2026, 11, 14, 3, 59))).toBe('2026-12-13');
  });

  it('يعبر حد السنة', () => {
    // 1 يناير 2027 2:00 ص القاهرة
    expect(businessDayOf(Date.UTC(2027, 0, 1, 0, 0))).toBe('2026-12-31');
  });

  it('يحترم التوقيت الصيفي في مصر (UTC+3)', () => {
    // 1 يوليو 2026 5:30 ص القاهرة = 02:30 UTC
    expect(businessDayOf(Date.UTC(2026, 6, 1, 2, 30))).toBe('2026-06-30');
    // 1 يوليو 2026 6:30 ص القاهرة = 03:30 UTC
    expect(businessDayOf(Date.UTC(2026, 6, 1, 3, 30))).toBe('2026-07-01');
  });

  it('ساعة بداية قابلة للضبط', () => {
    expect(businessDayOf(Date.UTC(2026, 11, 14, 5, 0), 8)).toBe('2026-12-13');
    expect(() => businessDayOf(0, 24)).toThrow();
  });
});

describe('zonedTimeToMs', () => {
  it('القاهرة شتاءً UTC+2 وصيفًا UTC+3', async () => {
    const { zonedTimeToMs } = await import('../src/time');
    expect(new Date(zonedTimeToMs('2026-12-13', '21:30')).toISOString()).toBe(
      '2026-12-13T19:30:00.000Z',
    );
    expect(new Date(zonedTimeToMs('2026-07-01', '01:00')).toISOString()).toBe(
      '2026-06-30T22:00:00.000Z',
    );
  });
});
