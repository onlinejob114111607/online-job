import { describe, expect, it } from 'vitest';
import {
  calculateTimeCharge,
  cancelTimeline,
  currentDeviceId,
  endTimeline,
  extendTimeline,
  pauseTimeline,
  resolveOpTime,
  resumeTimeline,
  SessionTransitionError,
  startTimeline,
  transferTimeline,
  MAX_QUEUED_OP_AGE_MS,
} from '../src';

const M = 60_000;
const T0 = Date.UTC(2026, 11, 13, 15, 0);
const at = (min: number) => T0 + min * M;

const start = (mode: 'open' | 'fixed' = 'open', plannedMinutes: number | null = null) =>
  startTimeline({
    at: at(0),
    deviceId: 'ps5-1',
    playMode: 'single',
    ratePerHour: 4000,
    mode,
    plannedMinutes,
  });

function expectError(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(SessionTransitionError);
    expect((e as SessionTransitionError).code).toBe(code);
    return;
  }
  throw new Error('expected error');
}

describe('sessionMachine', () => {
  it('سيناريو القبول الكامل: بدء، إيقاف 5 د، نقل إلى PS4، إنهاء', () => {
    let t = start();
    t = pauseTimeline(t, at(20));
    expect(t.status).toBe('paused');
    t = resumeTimeline(t, at(25));
    t = transferTimeline(t, at(40), { deviceId: 'ps4-1', playMode: 'single', ratePerHour: 3000 });
    expect(currentDeviceId(t)).toBe('ps4-1');
    t = endTimeline(t, at(70));
    expect(t.status).toBe('ended');
    expect(t.segments.every((s) => s.endedAt !== null)).toBe(true);

    const charge = calculateTimeCharge(
      t,
      { billingRounding: 'minute', minimumChargeMinutes: 15 },
      at(999),
    );
    expect(charge.billableMinutes).toBe(65);
    expect(charge.chargePiasters).toBe(2333 + 1500);
  });

  it('تغيير النمط على نفس الجهاز يفتح مقطعًا جديدًا', () => {
    const t = transferTimeline(start(), at(10), {
      deviceId: 'ps5-1',
      playMode: 'multi',
      ratePerHour: 6000,
    });
    expect(t.segments).toHaveLength(2);
    expect(t.segments[1]).toMatchObject({
      playMode: 'multi',
      ratePerHour: 6000,
      startedAt: at(10),
    });
  });

  it('النقل لنفس الجهاز ونفس النمط مرفوض', () => {
    expectError(
      () =>
        transferTimeline(start(), at(10), {
          deviceId: 'ps5-1',
          playMode: 'single',
          ratePerHour: 4000,
        }),
      'same_target',
    );
  });

  it('الإنهاء أثناء الإيقاف يغلق الإيقاف', () => {
    const t = endTimeline(pauseTimeline(start(), at(10)), at(30));
    expect(t.pauses[0]?.endedAt).toBe(at(30));
    const charge = calculateTimeCharge(
      t,
      { billingRounding: 'minute', minimumChargeMinutes: 0 },
      at(30),
    );
    expect(charge.billableMinutes).toBe(10);
  });

  it('النقل أثناء الإيقاف مسموح والإيقاف يستمر', () => {
    let t = pauseTimeline(start(), at(10));
    t = transferTimeline(t, at(12), { deviceId: 'ps4-1', playMode: 'single', ratePerHour: 3000 });
    expect(t.status).toBe('paused');
    t = endTimeline(resumeTimeline(t, at(15)), at(25));
    const charge = calculateTimeCharge(
      t,
      { billingRounding: 'minute', minimumChargeMinutes: 0 },
      at(25),
    );
    expect(charge.breakdown.map((b) => b.minutes)).toEqual([10, 10]);
  });

  it('رفض الانتقالات غير الصالحة', () => {
    expectError(() => resumeTimeline(start(), at(1)), 'not_paused');
    expectError(() => pauseTimeline(pauseTimeline(start(), at(1)), at(2)), 'not_running');
    const ended = endTimeline(start(), at(5));
    expectError(() => endTimeline(ended, at(6)), 'not_active');
    expectError(() => pauseTimeline(ended, at(6)), 'not_running');
    expectError(() => extendTimeline(start(), 10), 'not_fixed');
  });

  it('رفض عملية أقدم من آخر عملية (ترتيب الطابور)', () => {
    const t = pauseTimeline(start(), at(10));
    expectError(() => resumeTimeline(t, at(5)), 'time_order');
  });

  it('التمديد يضيف للوقت المحدد', () => {
    const t = extendTimeline(start('fixed', 60), 30);
    expect(t.plannedMinutes).toBe(90);
    expectError(() => extendTimeline(t, 0), 'invalid');
  });

  it('الوقت المحدد بلا مدة مرفوض', () => {
    expectError(() => start('fixed', null), 'invalid');
    expect(start('open', 60).plannedMinutes).toBeNull();
  });

  it('الإلغاء يغلق المقاطع', () => {
    const t = cancelTimeline(start(), at(3));
    expect(t.status).toBe('cancelled');
    expect(t.segments[0]?.endedAt).toBe(at(3));
  });
});

describe('resolveOpTime', () => {
  const now = at(100);
  it('بدون طابع محلي = وقت السيرفر', () => expect(resolveOpTime(undefined, now)).toBe(now));
  it('يقبل الطابع المحلي القديم ضمن النافذة', () =>
    expect(resolveOpTime(at(40), now)).toBe(at(40)));
  it('يرفض المستقبل البعيد', () => expect(resolveOpTime(now + 10 * M, now)).toBe(now));
  it('يقص انحراف الساعة البسيط للمستقبل', () => expect(resolveOpTime(now + M, now)).toBe(now));
  it('يرفض القديم جدًا', () => expect(resolveOpTime(now - MAX_QUEUED_OP_AGE_MS - 1, now)).toBe(now));
});
