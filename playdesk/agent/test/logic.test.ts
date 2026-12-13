import { describe, expect, it } from 'vitest';
import { execute } from '../src/executor';
import { OfflineGuard, ONLINE_GRACE_MS } from '../src/offline';
import type { Driver } from '../src/drivers';

const noWait = async () => undefined;

function flaky(failures: number): Driver & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async setPower(on) {
      calls.push(on ? 'on' : 'off');
      if (calls.length <= failures) throw new Error('timeout');
    },
    async warn() {
      calls.push('warn');
    },
    async status() {
      return { on: null };
    },
  };
}

describe('execute: إعادة المحاولة 3 مرات', () => {
  it('ينجح في المحاولة الثالثة', async () => {
    const d = flaky(2);
    expect(await execute(d, 'power_off', { wait: noWait })).toEqual({
      ok: true,
      attempts: 3,
      error: null,
    });
  });
  it('يفشل بعد 3 محاولات مع رسالة الخطأ', async () => {
    const d = flaky(5);
    expect(await execute(d, 'power_on', { wait: noWait })).toEqual({
      ok: false,
      attempts: 3,
      error: 'timeout',
    });
    expect(d.calls).toEqual(['on', 'on', 'on']);
  });
});

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 13, 20, 0);
const session = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  status: 'running',
  deviceId: 'ps5',
  mode: 'fixed' as const,
  plannedMinutes: 30,
  segments: [
    {
      deviceId: 'ps5',
      playMode: 'single' as const,
      ratePerHour: 4000,
      startedAt: T0,
      endedAt: null,
    },
  ],
  pauses: [],
  warnSentAt: null,
  powerOffSentAt: null,
  ...extra,
});

describe('OfflineGuard: وضع عدم الاتصال', () => {
  it('بدون نت: تحذير ثم إطفاء فورًا ومرة واحدة', () => {
    const g = new OfflineGuard();
    g.setSessions([session('s1')]);
    expect(g.tick(T0 + 10 * MIN, false)).toEqual([]);
    expect(g.tick(T0 + 26 * MIN, false)).toEqual([
      { sessionId: 's1', deviceId: 'ps5', action: 'warn' },
    ]);
    expect(g.tick(T0 + 27 * MIN, false)).toEqual([]);
    expect(g.tick(T0 + 30 * MIN, false)).toEqual([
      { sessionId: 's1', deviceId: 'ps5', action: 'power_off' },
    ]);
    expect(g.tick(T0 + 31 * MIN, false)).toEqual([]);
  });
  it('مع النت: ينتظر أمر السحابة، ويتدخل فقط لو تأخر', () => {
    const g = new OfflineGuard();
    g.setSessions([session('s1')]);
    const end = T0 + 30 * MIN;
    expect(g.tick(end, true)).toEqual([]);
    expect(g.tick(end + ONLINE_GRACE_MS - 1, true)).toEqual([]);
    expect(g.tick(end + ONLINE_GRACE_MS, true)).toEqual([
      { sessionId: 's1', deviceId: 'ps5', action: 'power_off' },
    ]);
  });
  it('لا يكرر ما نفّذته السحابة', () => {
    const g = new OfflineGuard();
    g.setSessions([session('s1', { warnSentAt: new Date() })]);
    g.markHandled('s1', 'power_off');
    expect(g.tick(T0 + 26 * MIN, false)).toEqual([]);
    expect(g.tick(T0 + 40 * MIN, false)).toEqual([]);
  });
});
