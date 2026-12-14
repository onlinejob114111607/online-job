import { describe, expect, it } from 'vitest';
import { endSession, startSession, transferSession, cancelSession } from '../src/handlers/sessions';
import * as Smart from '../src/handlers/smart';
import { doc, expectAppError, op, setSubscription, setupTenant, sql, MIN } from './helpers';

const expectCode = expectAppError;

const tasmota = { kind: 'tasmota' as const, host: '192.168.1.50', port: null, deviceKey: null };

async function smartTenant() {
  const t = await setupTenant();
  await setSubscription(t.tenantId, { planId: 'business' });
  for (const label of ['PS5 - 1', 'PS4 - 1']) {
    await Smart.setDeviceController(t.owner, {
      deviceId: t.devices[label] as string,
      controller: tasmota,
    });
  }
  return t;
}

async function commands(tenantId: string) {
  const s = await sql`select action, device_id from device_commands
    where tenant_id = ${tenantId} order by created_at`;
  return s.map((d) => `${String(d.action)}:${String(d.deviceId)}`);
}

describe('أوامر الشاشات', () => {
  it('بدء ← power_on، نقل ← off/on، إنهاء ← power_off؛ جهاز بلا controller لا أوامر', async () => {
    const t = await smartTenant();
    const ps5 = t.devices['PS5 - 1'] as string;
    const ps4 = t.devices['PS4 - 1'] as string;
    const { sessionId } = await startSession(t.cashier, {
      ...op(),
      deviceId: ps5,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
    });
    await transferSession(t.cashier, { ...op(), sessionId, toDeviceId: ps4, playMode: 'single' });
    await endSession(t.cashier, { ...op(), sessionId });
    const cmds = await commands(t.tenantId);
    expect(cmds[0]).toBe(`power_on:${ps5}`);
    // أمرا النقل لهما نفس الطابع الزمني
    expect([cmds[1], cmds[2]].sort()).toEqual([`power_off:${ps5}`, `power_on:${ps4}`].sort());
    expect(cmds[3]).toBe(`power_off:${ps4}`);

    // PS5 - 2 بدون controller
    const { sessionId: s2 } = await startSession(t.cashier, {
      ...op(),
      deviceId: t.devices['PS5 - 2'] as string,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
    });
    await cancelSession(t.cashier, { ...op(), sessionId: s2, reason: 'تجربة' });
    expect((await commands(t.tenantId)).length).toBe(4);
  });

  it('باقة بدون smartControl: لا ضبط controller ولا أوامر', async () => {
    const t = await setupTenant(); // pro
    await expectCode(
      Smart.setDeviceController(t.owner, {
        deviceId: t.devices['PS5 - 1'] as string,
        controller: tasmota,
      }),
      'failed-precondition',
    );
  });

  it('المجدول: تحذير قبل 5 دقائق ثم إطفاء مرة واحدة', async () => {
    const t = await smartTenant();
    const ps5 = t.devices['PS5 - 1'] as string;
    const start = Date.now() - 56 * MIN;
    const { sessionId } = await startSession(t.cashier, {
      ...op(),
      at: start,
      deviceId: ps5,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'fixed',
      plannedMinutes: 60,
    });
    const before = (await commands(t.tenantId)).length;
    await Smart.checkFixedSessions(Date.now());
    await Smart.checkFixedSessions(Date.now()); // لا تكرار
    expect((await commands(t.tenantId)).slice(before)).toEqual([`warn:${ps5}`]);

    await Smart.checkFixedSessions(start + 61 * MIN);
    await Smart.checkFixedSessions(start + 62 * MIN);
    expect((await commands(t.tenantId)).slice(before)).toEqual([`warn:${ps5}`, `power_off:${ps5}`]);
    expect((await doc('sessions', sessionId))?.powerOffSentAt).toBeTruthy();
  });
});

describe('اقتران الوكيل', () => {
  it('كود صالح مرة واحدة ← حساب دخول بدور agent، والإلغاء يحذف الحساب', async () => {
    const t = await smartTenant();
    const { code } = await Smart.createPairingCode(t.owner, { name: 'لابتوب الكاشير' });
    expect(code).toMatch(/^\d{6}$/);
    const paired = await Smart.pairAgent({ code, version: '1.0.0' });
    expect(paired.tenantId).toBe(t.tenantId);
    expect(paired.email).toMatch(/@agents\.playdesk\.app$/);
    expect(paired.password.length).toBeGreaterThanOrEqual(32);
    expect((await doc('agents', paired.agentId))?.name).toBe('لابتوب الكاشير');
    const [u] = await sql`select raw_app_meta_data from auth.users where id = ${paired.agentId}`;
    expect(u?.rawAppMetaData).toEqual({
      role: 'agent',
      tenant_id: t.tenantId,
      agent_id: paired.agentId,
    });

    // الكود يُستخدم مرة واحدة فقط
    await expectCode(Smart.pairAgent({ code, version: '1.0.0' }), 'not-found');

    await Smart.removeAgent(t.owner, { agentId: paired.agentId });
    expect(await doc('agents', paired.agentId)).toBeUndefined();
    expect(await sql`select 1 from auth.users where id = ${paired.agentId}`).toHaveLength(0);
  });

  it('الكود المنتهي يُرفض', async () => {
    const t = await smartTenant();
    const { code } = await Smart.createPairingCode(t.owner, { name: 'Pi' });
    await sql`update pairing_codes set expires_at = ${new Date(Date.now() - 1000)} where code = ${code}`;
    await expectCode(Smart.pairAgent({ code, version: '1' }), 'deadline-exceeded');
  });
});

describe('الشاشات السمارت', () => {
  it('تُحفظ إعدادات الشاشة (المدخل ووضع القفل) وتُقرأ القديمة بالقيم الافتراضية', async () => {
    const t = await smartTenant();
    const ps5 = t.devices['PS5 - 1'] as string;
    const { handle } = await import('../src/index');
    const { user } = await import('./helpers');
    const owner = user(t.owner.uid, { role: 'owner', tenantId: t.tenantId, agentId: null });
    const res = await handle(
      new Request('http://localhost/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'setDeviceController',
          input: {
            deviceId: ps5,
            controller: {
              kind: 'android_tv',
              host: '192.168.1.60',
              port: null,
              deviceKey: null,
              hdmiInput: 2,
              lockMode: 'logo',
            },
          },
        }),
      }),
      { authenticate: async () => owner },
    );
    expect(res.status).toBe(200);
    expect((await doc('devices', ps5))?.controller).toMatchObject({
      kind: 'android_tv',
      hdmiInput: 2,
      lockMode: 'logo',
    });
    // فيشة قديمة بلا الحقول الجديدة ما زالت صالحة
    const { deviceSchema } = await import('@playdesk/shared');
    const old = await doc('devices', t.devices['PS4 - 1'] as string);
    expect(deviceSchema.parse(old).controller).toMatchObject({
      kind: 'tasmota',
      lockMode: 'home',
      hdmiInput: null,
    });
  });
});
