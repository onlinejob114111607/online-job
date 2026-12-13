import { describe, expect, it } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { paths } from '@playdesk/shared';
import { db } from '../src/lib/admin';
import { endSession, startSession, transferSession, cancelSession } from '../src/handlers/sessions';
import * as Smart from '../src/handlers/smart';
import { doc, op, setupTenant, MIN } from './helpers';

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(HttpsError);
  await p.catch((e: HttpsError) => expect(e.code).toBe(code));
}

const tasmota = { kind: 'tasmota' as const, host: '192.168.1.50', port: null, deviceKey: null };

async function smartTenant() {
  const t = await setupTenant();
  await db.doc(paths.tenant(t.tenantId)).update({ 'subscription.planId': 'business' });
  for (const label of ['PS5 - 1', 'PS4 - 1']) {
    await Smart.setDeviceController(t.owner, {
      deviceId: t.devices[label] as string,
      controller: tasmota,
    });
  }
  return t;
}

async function commands(tenantId: string) {
  const s = await db.collection(paths.deviceCommands(tenantId)).orderBy('createdAt').get();
  return s.docs.map((d) => `${d.get('action')}:${d.get('deviceId')}`);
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
    expect((await doc(`${paths.sessions(t.tenantId)}/${sessionId}`))?.powerOffSentAt).toBeTruthy();
  });
});

describe('اقتران الوكيل', () => {
  it('كود صالح مرة واحدة ← سر + توكن، والتجديد يتحقق من السر', async () => {
    const t = await smartTenant();
    const { code } = await Smart.createPairingCode(t.owner, { name: 'لابتوب الكاشير' });
    expect(code).toMatch(/^\d{6}$/);
    const paired = await Smart.pairAgent({ code, version: '1.0.0' });
    expect(paired.tenantId).toBe(t.tenantId);
    expect(paired.token.length).toBeGreaterThan(20);
    expect((await doc(`${paths.agents(t.tenantId)}/${paired.agentId}`))?.name).toBe(
      'لابتوب الكاشير',
    );

    await expectCode(Smart.pairAgent({ code, version: '1.0.0' }), 'not-found');
    const { token } = await Smart.agentToken({
      tenantId: t.tenantId,
      agentId: paired.agentId,
      secret: paired.secret,
    });
    expect(token.length).toBeGreaterThan(20);
    await expectCode(
      Smart.agentToken({ tenantId: t.tenantId, agentId: paired.agentId, secret: 'x'.repeat(64) }),
      'permission-denied',
    );

    await Smart.removeAgent(t.owner, { agentId: paired.agentId });
    await expectCode(
      Smart.agentToken({ tenantId: t.tenantId, agentId: paired.agentId, secret: paired.secret }),
      'permission-denied',
    );
  });

  it('الكود المنتهي يُرفض', async () => {
    const t = await smartTenant();
    const { code } = await Smart.createPairingCode(t.owner, { name: 'Pi' });
    await db
      .doc(`${paths.pairingCodes()}/${code}`)
      .update({ expiresAt: new Date(Date.now() - 1000) });
    await expectCode(Smart.pairAgent({ code, version: '1' }), 'deadline-exceeded');
  });
});
