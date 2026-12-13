import { describe, expect, it } from 'vitest';
import {
  calculateTimeCharge,
  fixedRemainingMs,
  formatDuration,
  type PricingSession,
  type PricingSettings,
} from '../src';

// 13 ديسمبر 2026، 5:00 م بتوقيت القاهرة (UTC+2)
const BASE = Date.UTC(2026, 11, 13, 15, 0, 0);
const at = (min: number, sec = 0, ms = 0) => BASE + min * 60_000 + sec * 1_000 + ms;

const PS5 = 4000; // 40 ج/ساعة
const PS5_MULTI = 6000; // 60 ج/ساعة
const PS4 = 3000; // 30 ج/ساعة

const exact: PricingSettings = { billingRounding: 'minute', minimumChargeMinutes: 0 };

function seg(rate: number, from: number, to: number | null, deviceId = 'd') {
  return { deviceId, ratePerHour: rate, startedAt: at(from), endedAt: to === null ? null : at(to) };
}
function pause(from: number, to: number | null) {
  return { startedAt: at(from), endedAt: to === null ? null : at(to) };
}
function session(partial: Partial<PricingSession>): PricingSession {
  return { mode: 'open', plannedMinutes: null, segments: [], pauses: [], ...partial };
}

describe('calculateTimeCharge — الأساسيات', () => {
  it('ساعة كاملة على PS5', () => {
    const r = calculateTimeCharge(session({ segments: [seg(PS5, 0, 60)] }), exact, at(90));
    expect(r.billableMinutes).toBe(60);
    expect(r.chargePiasters).toBe(4000);
    expect(r.activeMs).toBe(60 * 60_000);
  });

  it('جلسة جارية تُحسب حتى now', () => {
    const r = calculateTimeCharge(session({ segments: [seg(PS5, 0, null)] }), exact, at(30));
    expect(r.billableMinutes).toBe(30);
    expect(r.chargePiasters).toBe(2000);
  });

  it('التقريب لأقرب قرش', () => {
    // 55 دقيقة × 40/60 = 36.666 ج → 3667 قرش
    const r = calculateTimeCharge(session({ segments: [seg(PS5, 0, 55)] }), exact, at(55));
    expect(r.chargePiasters).toBe(3667);
  });

  it('جلسة بلا مقاطع = صفر', () => {
    const r = calculateTimeCharge(
      session({}),
      { billingRounding: '15min', minimumChargeMinutes: 15 },
      at(10),
    );
    expect(r).toEqual({ billableMinutes: 0, activeMs: 0, chargePiasters: 0, breakdown: [] });
  });

  it('يقبل Date ونص ISO (كما يعيدهما Postgres و supabase-js)', () => {
    const ts = (min: number) => new Date(at(min));
    const r = calculateTimeCharge(
      session({
        segments: [{ ratePerHour: PS5, startedAt: ts(0), endedAt: ts(30).toISOString() }],
      }),
      exact,
      ts(40),
    );
    expect(r.chargePiasters).toBe(2000);
  });

  it('كل المبالغ أعداد صحيحة', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(3333, 0, 7), seg(4999, 7, 19)], pauses: [pause(3, 4)] }),
      exact,
      at(19),
    );
    expect(Number.isInteger(r.chargePiasters)).toBe(true);
    for (const b of r.breakdown) expect(Number.isInteger(b.chargePiasters)).toBe(true);
  });
});

describe('الإيقاف المؤقت', () => {
  it('يطرح فترة الإيقاف', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 60)], pauses: [pause(20, 25)] }),
      exact,
      at(60),
    );
    expect(r.billableMinutes).toBe(55);
    expect(r.chargePiasters).toBe(3667);
  });

  it('الإيقاف الجاري يجمّد التكلفة', () => {
    const s = session({ segments: [seg(PS5, 0, null)], pauses: [pause(40, null)] });
    const a = calculateTimeCharge(s, exact, at(45));
    const b = calculateTimeCharge(s, exact, at(90));
    expect(a.chargePiasters).toBe(b.chargePiasters);
    expect(b.billableMinutes).toBe(40);
  });

  it('فترات إيقاف متداخلة لا تُطرح مرتين', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 60)], pauses: [pause(10, 20), pause(15, 25)] }),
      exact,
      at(60),
    );
    expect(r.billableMinutes).toBe(45);
  });

  it('إيقاف يعبر حدّ النقل بين جهازين يُطرح من كل مقطع بقدر تداخله', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 30), seg(PS4, 30, 60)], pauses: [pause(25, 35)] }),
      exact,
      at(60),
    );
    expect(r.breakdown.map((b) => b.minutes)).toEqual([25, 25]);
    expect(r.chargePiasters).toBe(1667 + 1250);
  });
});

describe('النقل وتغيير النمط', () => {
  it('نقل من PS5 إلى PS4: كل جزء بسعره ولا تضيع دقيقة', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 30, 'ps5-1'), seg(PS4, 30, 60, 'ps4-1')] }),
      exact,
      at(60),
    );
    expect(r.billableMinutes).toBe(60);
    expect(r.breakdown.map((b) => b.chargePiasters)).toEqual([2000, 1500]);
    expect(r.chargePiasters).toBe(3500);
  });

  it('تغيير single → multi', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 20), seg(PS5_MULTI, 20, 40)] }),
      exact,
      at(40),
    );
    // 20 × 40/60 = 13.33 ج، 20 × 60/60 = 20 ج
    expect(r.breakdown.map((b) => b.chargePiasters)).toEqual([1333, 2000]);
    expect(r.chargePiasters).toBe(3333);
  });

  it('سيناريو قبول الـ MVP: PS5 + إيقاف 5 دقائق + نقل إلى PS4', () => {
    const r = calculateTimeCharge(
      session({
        segments: [seg(PS5, 0, 40, 'ps5-1'), seg(PS4, 40, 70, 'ps4-1')],
        pauses: [pause(20, 25)],
      }),
      { billingRounding: 'minute', minimumChargeMinutes: 15 },
      at(70),
    );
    expect(r.billableMinutes).toBe(65);
    expect(r.breakdown.map((b) => b.minutes)).toEqual([35, 30]);
    expect(r.chargePiasters).toBe(2333 + 1500);
  });
});

describe('الحد الأدنى والتقريب', () => {
  it('الحد الأدنى للمحاسبة', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 7)] }),
      { billingRounding: 'minute', minimumChargeMinutes: 15 },
      at(7),
    );
    expect(r.billableMinutes).toBe(15);
    expect(r.chargePiasters).toBe(1000);
  });

  it('تقريب للدقيقة الأعلى', () => {
    const r = calculateTimeCharge(
      session({ segments: [{ ratePerHour: PS5, startedAt: at(0), endedAt: at(10, 1) }] }),
      exact,
      at(11),
    );
    expect(r.billableMinutes).toBe(11);
    expect(r.chargePiasters).toBe(733);
  });

  it('أجزاء الثانية لا تسبب دقيقة إضافية', () => {
    const r = calculateTimeCharge(
      session({ segments: [{ ratePerHour: PS5, startedAt: at(0), endedAt: at(10, 0, 500) }] }),
      exact,
      at(11),
    );
    expect(r.billableMinutes).toBe(10);
    expect(r.chargePiasters).toBe(667);
  });

  it('تقريب 5 دقائق', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 12)] }),
      { billingRounding: '5min', minimumChargeMinutes: 0 },
      at(12),
    );
    expect(r.billableMinutes).toBe(15);
    expect(r.chargePiasters).toBe(1000);
  });

  it('تقريب 15 دقيقة', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 16)] }),
      { billingRounding: '15min', minimumChargeMinutes: 0 },
      at(16),
    );
    expect(r.billableMinutes).toBe(30);
    expect(r.chargePiasters).toBe(2000);
  });

  it('الحد الأدنى يُطبَّق قبل التقريب', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 3)] }),
      { billingRounding: '15min', minimumChargeMinutes: 20 },
      at(3),
    );
    expect(r.billableMinutes).toBe(30);
  });

  it('الدقائق الإضافية من التقريب تُحتسب بسعر آخر مقطع', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, 10), seg(PS4, 10, 17)] }),
      { billingRounding: '15min', minimumChargeMinutes: 0 },
      at(17),
    );
    expect(r.billableMinutes).toBe(30);
    expect(r.breakdown.map((b) => b.minutes)).toEqual([10, 20]);
    expect(r.breakdown.map((b) => b.activeMs)).toEqual([10 * 60_000, 7 * 60_000]);
    expect(r.chargePiasters).toBe(667 + 1000);
  });

  it('جلسة بدأت للتو تعرض الحد الأدنى', () => {
    const r = calculateTimeCharge(
      session({ segments: [seg(PS5, 0, null)] }),
      { billingRounding: 'minute', minimumChargeMinutes: 15 },
      at(0),
    );
    expect(r.billableMinutes).toBe(15);
    expect(r.activeMs).toBe(0);
  });
});

describe('منتصف الليل', () => {
  it('جلسة تعبر منتصف الليل تُحسب كاملة', () => {
    // 11:30 م → 1:15 ص بتوقيت القاهرة
    const start = Date.UTC(2026, 11, 13, 21, 30);
    const end = Date.UTC(2026, 11, 13, 23, 15);
    const r = calculateTimeCharge(
      session({ segments: [{ ratePerHour: PS5, startedAt: start, endedAt: end }] }),
      exact,
      end,
    );
    expect(r.billableMinutes).toBe(105);
    expect(r.chargePiasters).toBe(7000);
  });
});

describe('الوقت المحدد (fixed)', () => {
  it('لا يُحتسب أكثر من الوقت المحدد حتى لو تأخر الدفع', () => {
    const r = calculateTimeCharge(
      session({ mode: 'fixed', plannedMinutes: 60, segments: [seg(PS5, 0, null)] }),
      exact,
      at(75),
    );
    expect(r.billableMinutes).toBe(60);
    expect(r.chargePiasters).toBe(4000);
  });

  it('الإنهاء المبكر يُحسب بالوقت الفعلي', () => {
    const r = calculateTimeCharge(
      session({ mode: 'fixed', plannedMinutes: 60, segments: [seg(PS5, 0, 30)] }),
      exact,
      at(30),
    );
    expect(r.chargePiasters).toBe(2000);
  });

  it('التقريب لا يتجاوز الوقت المحدد', () => {
    const r = calculateTimeCharge(
      session({ mode: 'fixed', plannedMinutes: 50, segments: [seg(PS5, 0, 50)] }),
      { billingRounding: '15min', minimumChargeMinutes: 15 },
      at(50),
    );
    expect(r.billableMinutes).toBe(50);
  });

  it('السقف يمتد عبر مقاطع النقل', () => {
    const r = calculateTimeCharge(
      session({
        mode: 'fixed',
        plannedMinutes: 60,
        segments: [seg(PS5, 0, 40), seg(PS4, 40, null)],
      }),
      exact,
      at(90),
    );
    expect(r.breakdown.map((b) => b.minutes)).toEqual([40, 20]);
    expect(r.chargePiasters).toBe(2667 + 1000);
  });

  it('fixedRemainingMs يطرح الإيقاف', () => {
    const s = session({
      mode: 'fixed',
      plannedMinutes: 60,
      segments: [seg(PS5, 0, null)],
      pauses: [pause(10, 20)],
    });
    expect(fixedRemainingMs(s, at(30))).toBe(40 * 60_000);
    expect(fixedRemainingMs(s, at(200))).toBe(0);
    expect(fixedRemainingMs(session({ segments: [seg(PS5, 0, null)] }), at(5))).toBeNull();
  });
});

describe('formatDuration', () => {
  it('ينسّق الساعات والدقائق والثواني', () => {
    expect(formatDuration(3_725_000)).toBe('01:02:05');
    expect(formatDuration(0)).toBe('00:00:00');
    expect(formatDuration(-5)).toBe('00:00:00');
  });
});
