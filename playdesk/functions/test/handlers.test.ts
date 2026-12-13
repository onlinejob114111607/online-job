import { describe, expect, it } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { localDateHour, paths } from '@playdesk/shared';
import { db } from '../src/lib/admin';
import { requireTenantCaller } from '../src/lib/caller';
import * as S from '../src/handlers/sessions';
import { addOrder, cancelOrder } from '../src/handlers/orders';
import { pay } from '../src/handlers/billing';
import { closeShift, openShift } from '../src/handlers/shifts';
import { doc, MIN, op, setupTenant } from './helpers';

async function expectHttpsError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(HttpsError);
  await p.catch((e: HttpsError) => expect(e.code).toBe(code));
}

describe('دورة الجلسة الكاملة', () => {
  it('معيار القبول 1: PS5 → إيقاف 5 د → نقل لـ PS4 → قهوتين → إنهاء → فاتورة صحيحة', async () => {
    const t = await setupTenant();
    const { cashier, devices } = t;
    const base = Date.now() - 2 * 60 * MIN;
    const ps5 = devices['PS5 - 1'] as string;
    const ps4 = devices['PS4 - 1'] as string;

    const { sessionId } = await S.startSession(cashier, {
      ...op(),
      at: base,
      deviceId: ps5,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
    });
    expect(await doc(`${paths.devices(t.tenantId)}/${ps5}`)).toMatchObject({
      status: 'busy',
      currentSessionId: sessionId,
    });

    await S.pauseSession(cashier, { ...op(), at: base + 20 * MIN, sessionId });
    await S.resumeSession(cashier, { ...op(), at: base + 25 * MIN, sessionId });
    await S.transferSession(cashier, {
      ...op(),
      at: base + 40 * MIN,
      sessionId,
      toDeviceId: ps4,
      playMode: 'single',
    });
    expect((await doc(`${paths.devices(t.tenantId)}/${ps5}`))?.status).toBe('available');
    expect((await doc(`${paths.devices(t.tenantId)}/${ps4}`))?.currentSessionId).toBe(sessionId);

    const order = await addOrder(cashier, {
      ...op(),
      sessionId,
      items: [{ itemId: t.menu.coffee, qty: 2 }],
    });
    expect(order.totalPiasters).toBe(5000);

    const ended = await S.endSession(cashier, { ...op(), at: base + 70 * MIN, sessionId });
    // PS5: 35 د × 40 ج = 23.33 ج، PS4: 30 د × 30 ج = 15 ج
    expect(ended.timeChargePiasters).toBe(2333 + 1500);
    // الجهاز يبقى مشغولًا حتى الدفع
    expect((await doc(`${paths.devices(t.tenantId)}/${ps4}`))?.status).toBe('busy');

    const inv = await pay(cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId,
      orderIds: [],
      discountPiasters: 0,
      paymentMethod: 'cash',
    });
    expect(inv.number).toBe(1);
    expect(inv.totalPiasters).toBe(3833 + 5000);

    const invoice = await doc(`${paths.invoices(t.tenantId)}/${inv.invoiceId}`);
    expect(invoice).toMatchObject({
      timeChargePiasters: 3833,
      ordersPiasters: 5000,
      totalPiasters: 8833,
      orderIds: [order.orderId],
    });
    expect((await doc(`${paths.orders(t.tenantId)}/${order.orderId}`))?.status).toBe('billed');
    expect(await doc(`${paths.devices(t.tenantId)}/${ps4}`)).toMatchObject({
      status: 'available',
      currentSessionId: null,
    });

    // لا يمكن الدفع مرتين
    await expectHttpsError(
      pay(cashier, {
        ...op(),
        shiftId: t.cashierShiftId,
        sessionId,
        orderIds: [],
        discountPiasters: 0,
        paymentMethod: 'cash',
      }),
      'failed-precondition',
    );
  });

  it('إعادة إرسال نفس العملية (طابور عدم الاتصال) لا تنشئ جلسة مكررة', async () => {
    const t = await setupTenant();
    const input = {
      ...op(),
      deviceId: t.devices['PS5 - 2'] as string,
      shiftId: t.cashierShiftId,
      playMode: 'multi' as const,
      mode: 'fixed' as const,
      plannedMinutes: 60,
    };
    const a = await S.startSession(t.cashier, input);
    const b = await S.startSession(t.cashier, input);
    expect(b.sessionId).toBe(a.sessionId);
    const sessions = await db.collection(paths.sessions(t.tenantId)).get();
    expect(sessions.size).toBe(1);
    expect(sessions.docs[0]?.get('segments')[0].ratePerHour).toBe(6000);
  });

  it('لا يمكن بدء جلسة على جهاز مشغول', async () => {
    const t = await setupTenant();
    const start = () =>
      S.startSession(t.cashier, {
        ...op(),
        deviceId: t.devices['PS5 - 1'] as string,
        shiftId: t.cashierShiftId,
        playMode: 'single',
        mode: 'open',
        plannedMinutes: null,
      });
    await start();
    await expectHttpsError(start(), 'failed-precondition');
  });

  it('النقل لجهاز مشغول مرفوض، وتغيير النمط على نفس الجهاز مسموح', async () => {
    const t = await setupTenant();
    const mk = (label: string) =>
      S.startSession(t.cashier, {
        ...op(),
        deviceId: t.devices[label] as string,
        shiftId: t.cashierShiftId,
        playMode: 'single',
        mode: 'open',
        plannedMinutes: null,
      });
    const { sessionId } = await mk('PS5 - 1');
    await mk('PS4 - 1');
    await expectHttpsError(
      S.transferSession(t.cashier, {
        ...op(),
        sessionId,
        toDeviceId: t.devices['PS4 - 1'] as string,
        playMode: 'single',
      }),
      'failed-precondition',
    );
    await S.transferSession(t.cashier, {
      ...op(),
      sessionId,
      toDeviceId: t.devices['PS5 - 1'] as string,
      playMode: 'multi',
    });
    const s = await doc(`${paths.sessions(t.tenantId)}/${sessionId}`);
    expect(s?.segments).toHaveLength(2);
  });

  it('الاشتراك الموقوف يمنع بدء الجلسات والطلبات', async () => {
    const t = await setupTenant();
    await db.doc(paths.tenant(t.tenantId)).update({ 'subscription.status': 'suspended' });
    await expectHttpsError(
      S.startSession(t.cashier, {
        ...op(),
        deviceId: t.devices['PS5 - 1'] as string,
        shiftId: t.cashierShiftId,
        playMode: 'single',
        mode: 'open',
        plannedMinutes: null,
      }),
      'failed-precondition',
    );
    await expectHttpsError(
      addOrder(t.cashier, { ...op(), sessionId: null, items: [{ itemId: t.menu.coffee, qty: 1 }] }),
      'failed-precondition',
    );
  });

  it('معيار القبول 6: جلسة بدأت 1:00 فجرًا تُحسب على يوم العمل السابق', async () => {
    // آخر الساعة 1:00 فجرًا بتوقيت القاهرة (دائمًا خلال آخر 24 ساعة)
    let at = Math.floor(Date.now() / (60 * MIN)) * 60 * MIN;
    while (localDateHour(at).hour !== 1) at -= 60 * MIN;
    const t = await setupTenant();
    const { sessionId } = await S.startSession(t.cashier, {
      ...op(),
      at,
      deviceId: t.devices['PS5 - 1'] as string,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
    });
    const s = await doc(`${paths.sessions(t.tenantId)}/${sessionId}`);
    const d = localDateHour(at);
    const calendarDay = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    expect(typeof s?.businessDay).toBe('string');
    expect((s?.businessDay as string) < calendarDay).toBe(true);
    expect(s?.startedAt.toMillis()).toBe(at);
  });
});

describe('الطلبات والفواتير', () => {
  it('طلب مستقل بدون جهاز + أرقام فواتير تسلسلية + الخصم', async () => {
    const t = await setupTenant();
    const o1 = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [
        { itemId: t.menu.coffee, qty: 1 },
        { itemId: t.menu.pepsi, qty: 2 },
      ],
    });
    expect(o1.totalPiasters).toBe(2500 + 3000);
    const inv1 = await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId: null,
      orderIds: [o1.orderId],
      discountPiasters: 500,
      paymentMethod: 'instapay',
    });
    expect(inv1).toMatchObject({ number: 1, totalPiasters: 5000 });

    const o2 = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.pepsi, qty: 1 }],
    });
    await expectHttpsError(
      pay(t.cashier, {
        ...op(),
        shiftId: t.cashierShiftId,
        sessionId: null,
        orderIds: [o2.orderId],
        discountPiasters: 99_999,
        paymentMethod: 'cash',
      }),
      'invalid-argument',
    );
    const inv2 = await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId: null,
      orderIds: [o2.orderId],
      discountPiasters: 0,
      paymentMethod: 'cash',
    });
    expect(inv2.number).toBe(2);

    const logs = await db
      .collection(paths.auditLogs(t.tenantId))
      .where('action', '==', 'invoice.discount')
      .get();
    expect(logs.size).toBe(1);
  });

  it('الصنف غير المتاح مرفوض، والسعر من السيرفر', async () => {
    const t = await setupTenant();
    await db.doc(`${paths.menuItems(t.tenantId)}/${t.menu.pepsi}`).update({ active: false });
    await expectHttpsError(
      addOrder(t.cashier, { ...op(), sessionId: null, items: [{ itemId: t.menu.pepsi, qty: 1 }] }),
      'failed-precondition',
    );
  });

  it('إلغاء الطلب يتطلب سببًا ويُسجَّل', async () => {
    const t = await setupTenant();
    const o = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.coffee, qty: 1 }],
    });
    await cancelOrder(t.cashier, { ...op(), orderId: o.orderId, reason: 'طلب خاطئ' });
    expect((await doc(`${paths.orders(t.tenantId)}/${o.orderId}`))?.status).toBe('cancelled');
    const logs = await db
      .collection(paths.auditLogs(t.tenantId))
      .where('action', '==', 'order.cancel')
      .get();
    expect(logs.docs[0]?.get('reason')).toBe('طلب خاطئ');
  });

  it('إلغاء جلسة: يحرر الجهاز ويُبقي طلباتها لتُدفع، مع سجل تدقيق', async () => {
    const t = await setupTenant();
    const deviceId = t.devices['PS5 - 1'] as string;
    const { sessionId } = await S.startSession(t.cashier, {
      ...op(),
      deviceId,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
    });
    const o = await addOrder(t.cashier, {
      ...op(),
      sessionId,
      items: [{ itemId: t.menu.coffee, qty: 1 }],
    });
    await S.cancelSession(t.cashier, { ...op(), sessionId, reason: 'بدأت بالخطأ' });

    expect(await doc(`${paths.sessions(t.tenantId)}/${sessionId}`)).toMatchObject({
      status: 'cancelled',
      cancelReason: 'بدأت بالخطأ',
    });
    expect((await doc(`${paths.devices(t.tenantId)}/${deviceId}`))?.status).toBe('available');
    expect((await doc(`${paths.orders(t.tenantId)}/${o.orderId}`))?.sessionId).toBeNull();
    const logs = await db
      .collection(paths.auditLogs(t.tenantId))
      .where('action', '==', 'session.cancel')
      .get();
    expect(logs.size).toBe(1);
  });
});

describe('الورديات', () => {
  it('إغلاق الوردية: المتوقع = الافتتاحي + الكاش فقط', async () => {
    const t = await setupTenant();
    const o = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.coffee, qty: 2 }],
    });
    await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId: null,
      orderIds: [o.orderId],
      discountPiasters: 0,
      paymentMethod: 'cash',
    });
    const o2 = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.pepsi, qty: 1 }],
    });
    await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId: null,
      orderIds: [o2.orderId],
      discountPiasters: 0,
      paymentMethod: 'vodafone_cash',
    });

    const r = await closeShift(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      countedCashPiasters: 14_000,
      notes: '',
    });
    expect(r).toEqual({ expectedCashPiasters: 10_000 + 5000, differencePiasters: -1000 });
    await expectHttpsError(
      closeShift(t.cashier, {
        ...op(),
        shiftId: t.cashierShiftId,
        countedCashPiasters: 0,
        notes: '',
      }),
      'failed-precondition',
    );
  });

  it('لا يمكن فتح ورديتين لنفس الموظف', async () => {
    const t = await setupTenant();
    await expectHttpsError(
      openShift(t.cashier, { ...op(), openingCashPiasters: 0 }),
      'already-exists',
    );
  });

  it('الكاشير لا يعمل على وردية موظف آخر', async () => {
    const t = await setupTenant();
    await expectHttpsError(
      S.startSession(t.cashier, {
        ...op(),
        deviceId: t.devices['PS5 - 1'] as string,
        shiftId: t.shiftId,
        playMode: 'single',
        mode: 'open',
        plannedMinutes: null,
      }),
      'permission-denied',
    );
  });
});

describe('الصلاحيات في الـ Callables', () => {
  it('الكاشير لا يضيف موظفين', () => {
    expect(() =>
      requireTenantCaller({ uid: 'u', token: { role: 'cashier', tenantId: 't' } }, ['owner']),
    ).toThrow(HttpsError);
  });
  it('مستخدم بلا محل مرفوض', () => {
    expect(() => requireTenantCaller({ uid: 'u', token: {} })).toThrow(HttpsError);
    expect(() => requireTenantCaller(undefined)).toThrow(HttpsError);
  });
});
