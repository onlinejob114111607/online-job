import { describe, expect, it } from 'vitest';
import { fixedTimerState, isAgentOnline } from '../src/smartControl';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 13, 18, 0);
const fixed = (
  extra: Partial<{ status: string; pauses: { startedAt: number; endedAt: number | null }[] }> = {},
) => ({
  status: 'running',
  mode: 'fixed' as const,
  plannedMinutes: 60,
  segments: [
    { deviceId: 'd', playMode: 'single' as const, ratePerHour: 4000, startedAt: T0, endedAt: null },
  ],
  pauses: [],
  ...extra,
});

describe('fixedTimerState', () => {
  it('لا تحذير في البداية، تحذير قبل 5 دقائق، انتهاء عند 60', () => {
    expect(fixedTimerState(fixed(), 5, T0 + 10 * MIN)).toMatchObject({
      warnDue: false,
      expired: false,
    });
    expect(fixedTimerState(fixed(), 5, T0 + 55 * MIN)).toMatchObject({
      warnDue: true,
      expired: false,
    });
    expect(fixedTimerState(fixed(), 5, T0 + 60 * MIN)).toMatchObject({
      warnDue: false,
      expired: true,
    });
  });
  it('الإيقاف المؤقت يؤخر الانتهاء، والجلسة الموقوفة لا تنتهي', () => {
    const paused = fixed({ pauses: [{ startedAt: T0 + 10 * MIN, endedAt: T0 + 20 * MIN }] });
    expect(fixedTimerState(paused, 5, T0 + 60 * MIN)?.expired).toBe(false);
    expect(fixedTimerState(paused, 5, T0 + 70 * MIN)?.expired).toBe(true);
    expect(fixedTimerState(fixed({ status: 'paused' }), 5, T0 + 90 * MIN)).toBeNull();
  });
  it('الوقت المفتوح لا يُطفأ تلقائيًا', () => {
    expect(
      fixedTimerState({ ...fixed(), mode: 'open', plannedMinutes: null }, 5, T0 + 600 * MIN),
    ).toBeNull();
  });
});

describe('isAgentOnline', () => {
  it('نافذة 90 ثانية', () => {
    expect(isAgentOnline(null, T0)).toBe(false);
    expect(isAgentOnline(T0 - 60_000, T0)).toBe(true);
    expect(isAgentOnline(T0 - 120_000, T0)).toBe(false);
  });
});
