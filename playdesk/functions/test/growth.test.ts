import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { paths } from '@playdesk/shared';
import { auth, db } from '../src/lib/admin';
import { endSession, startSession } from '../src/handlers/sessions';
import { pay } from '../src/handlers/billing';
import { adminSetSubscription } from '../src/handlers/subscriptions';
import * as G from '../src/handlers/growth';
import { paymobHmac, verifyPaymobHmac, type PaymobConfig } from '../src/payments/paymob';
import { doc, op, setupTenant, MIN, type TestTenant } from './helpers';

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(HttpsError);
  await p.catch((e: HttpsError) => expect(e.code).toBe(code));
}

const setPlan = (t: TestTenant, planId: string) =>
  db.doc(paths.tenant(t.tenantId)).update({ 'subscription.planId': planId });

/** جلسة PS5 فردي (40 ج/ساعة) لمدة ساعتين منتهية = 80 ج. */
async function endedSession(t: TestTenant) {
  const { sessionId } = await startSession(t.cashier, {
    ...op(),
    at: Date.now() - 120 * MIN,
    deviceId: t.devices['PS5 - 1']!,
    shiftId: t.cashierShiftId,
    playMode: 'single',
    mode: 'open',
    plannedMinutes: null,
    reservationId: null,
  });
  await endSession(t.cashier, { ...op(), sessionId });
  return sessionId;
}

const payBase = (t: TestTenant, sessionId: string) => ({
  ...op(),
  shiftId: t.cashierShiftId,
  sessionId,
  orderIds: [],
  discountPiasters: 0,
  paymentMethod: 'cash' as const,
});

describe('الولاء', () => {
  it('يسجّل العميل ويمنحه النقاط ثم يستبدلها بساعات مجانية', async () => {
    const t = await setupTenant();
    await setPlan(t, 'business');
    const s1 = await endedSession(t);
    const r1 = await pay(t.cashier, {
      ...payBase(t, s1),
      customer: { phone: '+20 100 111 2222', name: 'أحمد' },
      redeemHours: 0,
    });
    expect(r1.totalPiasters).toBe(8000);
    const c1 = await doc(`${paths.customers(t.tenantId)}/01001112222`);
    expect(c1).toMatchObject({ name: 'أحمد', points: 8, visits: 1, totalSpentPiasters: 8000 });
    expect((await doc(`${paths.sessions(t.tenantId)}/${s1}`))?.customerId).toBe('01001112222');
    expect(await doc(`${paths.invoices(t.tenantId)}/${r1.invoiceId}`)).toMatchObject({
      customerId: '01001112222',
      pointsEarned: 8,
      pointsRedeemed: 0,
    });

    await db.doc(`${paths.customers(t.tenantId)}/01001112222`).update({ points: 250 });
    const s2 = await endedSession(t);
    // نقاط غير كافية لـ 3 ساعات
    await expectCode(
      pay(t.cashier, {
        ...payBase(t, s2),
        customer: { phone: '01001112222', name: '' },
        redeemHours: 3,
      }),
      'failed-precondition',
    );
    const r2 = await pay(t.cashier, {
      ...payBase(t, s2),
      customer: { phone: '01001112222', name: '' },
      redeemHours: 2,
    });
    expect(r2.totalPiasters).toBe(0);
    const c2 = await doc(`${paths.customers(t.tenantId)}/01001112222`);
    expect(c2).toMatchObject({ name: 'أحمد', points: 50, visits: 2 });
    expect(await doc(`${paths.invoices(t.tenantId)}/${r2.invoiceId}`)).toMatchObject({
      discountPiasters: 8000,
      pointsRedeemed: 200,
    });
  });

  it('مقفول في باقة برو، والاستبدال بدون عميل مرفوض', async () => {
    const t = await setupTenant();
    const s = await endedSession(t);
    await expectCode(
      pay(t.cashier, {
        ...payBase(t, s),
        customer: { phone: '01001112222', name: '' },
        redeemHours: 0,
      }),
      'failed-precondition',
    );
    await expectCode(pay(t.cashier, { ...payBase(t, s), redeemHours: 1 }), 'invalid-argument');
  });
});

describe('الطباعة الحرارية', () => {
  it('ينشئ أمر طباعة بعد التحقق من الباقة والطابعة والأبعاد', async () => {
    const t = await setupTenant();
    const raster = Buffer.alloc(72 * 10, 0xff).toString('base64');
    const job = { ...op(), rasterBase64: raster, widthPx: 576 as const, heightPx: 10 };
    await expectCode(G.createPrintJob(t.cashier, job), 'failed-precondition'); // برو
    await setPlan(t, 'business');
    await expectCode(G.createPrintJob(t.cashier, { ...job, ...op() }), 'failed-precondition'); // بدون طابعة
    await db
      .doc(paths.tenant(t.tenantId))
      .update({ 'settings.printer': { host: '192.168.1.60', port: 9100, widthPx: 576 } });
    await expectCode(
      G.createPrintJob(t.cashier, { ...job, ...op(), heightPx: 11 }),
      'invalid-argument',
    );
    const { printJobId } = await G.createPrintJob(t.cashier, { ...job, ...op() });
    expect(await doc(`${paths.printJobs(t.tenantId)}/${printJobId}`)).toMatchObject({
      status: 'pending',
      widthPx: 576,
      heightPx: 10,
      createdBy: t.cashier.uid,
    });
  });
});

describe('الفروع المتعددة', () => {
  it('إنشاء فرع، التبديل إليه، وتوريث الاشتراك', async () => {
    const t = await setupTenant();
    await expectCode(
      G.createBranch(t.owner, { ...op(), name: 'فرع 2', address: null }),
      'failed-precondition',
    );
    await setPlan(t, 'business');
    await expectCode(
      G.createBranch(t.cashier, { ...op(), name: 'فرع 2', address: null }),
      'permission-denied',
    );
    const { tenantId: branchId } = await G.createBranch(t.owner, {
      ...op(),
      name: 'فرع 2',
      address: 'شارع النيل',
    });
    const branch = await doc(paths.tenant(branchId));
    expect(branch).toMatchObject({
      name: 'فرع 2',
      parentTenantId: t.tenantId,
      ownerUid: t.owner.uid,
    });
    expect(branch?.subscription.planId).toBe('business');
    expect((await db.collection(paths.deviceTypes(branchId)).get()).size).toBe(2);
    expect((await doc(paths.user(t.owner.uid)))?.branchIds).toEqual([t.tenantId, branchId]);

    const { branches } = await G.listBranches(t.owner);
    expect(branches.map((b) => [b.tenantId, b.isMain])).toEqual([
      [t.tenantId, true],
      [branchId, false],
    ]);

    await G.switchBranch(t.owner, { tenantId: branchId });
    expect((await auth.getUser(t.owner.uid)).customClaims).toEqual({
      role: 'owner',
      tenantId: branchId,
    });
    const other = await setupTenant();
    await expectCode(G.switchBranch(t.owner, { tenantId: other.tenantId }), 'permission-denied');

    // من داخل الفرع: الفرع الجديد يتبع المحل الرئيسي
    const fromBranch = { ...t.owner, tenantId: branchId };
    const { tenantId: third } = await G.createBranch(fromBranch, {
      ...op(),
      name: 'فرع 3',
      address: null,
    });
    expect((await doc(paths.tenant(third)))?.parentTenantId).toBe(t.tenantId);

    await adminSetSubscription(
      { uid: 'admin', token: {} },
      { tenantId: t.tenantId, status: 'suspended' },
    );
    expect((await doc(paths.tenant(branchId)))?.subscription.status).toBe('suspended');
    expect((await doc(paths.tenant(third)))?.subscription.status).toBe('suspended');
  });
});

describe('Paymob', () => {
  const cfg: PaymobConfig = {
    secretKey: 'sk_test',
    publicKey: 'egy_pk_test',
    hmacSecret: 'hmac_secret',
    integrationIds: [123],
    notificationUrl: 'https://example.test/paymobWebhook',
    redirectionUrl: 'https://example.test/app',
    apiBase: 'https://accept.paymob.test',
  };

  const txObj = (ref: string, amount: number, extra: Record<string, unknown> = {}) => ({
    id: 987654,
    amount_cents: amount,
    created_at: '2026-12-13T10:00:00.000000',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    integration_id: 123,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 555, merchant_order_id: ref },
    owner: 42,
    pending: false,
    source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' },
    success: true,
    ...extra,
  });

  it('HMAC-SHA512 بترتيب الحقول المعتمد', () => {
    const obj = txObj('a/b', 100);
    const concat =
      '100' +
      '2026-12-13T10:00:00.000000' +
      'EGP' +
      'false' +
      'false' +
      '987654' +
      '123' +
      'true' +
      'false' +
      'false' +
      'false' +
      'true' +
      'false' +
      '555' +
      '42' +
      'false' +
      '2346' +
      'MasterCard' +
      'card' +
      'true';
    const expected = createHmac('sha512', 'k').update(concat).digest('hex');
    expect(paymobHmac(obj, 'k')).toBe(expected);
    expect(verifyPaymobHmac(obj, expected, 'k')).toBe(true);
    expect(verifyPaymobHmac(obj, expected, 'other')).toBe(false);
    expect(verifyPaymobHmac(obj, 'zz', 'k')).toBe(false);
  });

  it('صفحة الدفع ثم الإشعار يفعّل الاشتراك مرة واحدة', async () => {
    const t = await setupTenant();
    let sent: { url: string; body: Record<string, unknown>; auth: string } | null = null;
    const fakeFetch = async (
      url: string,
      init: { method: string; headers: Record<string, string>; body: string },
    ) => {
      sent = {
        url,
        body: JSON.parse(init.body) as Record<string, unknown>,
        auth: init.headers.Authorization ?? '',
      };
      return { ok: true, status: 201, json: async () => ({ client_secret: 'cs_123' }) };
    };
    await expectCode(
      G.createPaymobCheckout(t.owner, { planId: 'business', period: 'monthly' }, null),
      'failed-precondition',
    );
    const { requestId, checkoutUrl } = await G.createPaymobCheckout(
      t.owner,
      { planId: 'business', period: 'monthly' },
      cfg,
      fakeFetch,
    );
    expect(checkoutUrl).toBe(
      'https://accept.paymob.test/unifiedcheckout/?publicKey=egy_pk_test&clientSecret=cs_123',
    );
    expect(sent!.url).toBe('https://accept.paymob.test/v1/intention/');
    expect(sent!.auth).toBe('Token sk_test');
    expect(sent!.body).toMatchObject({
      amount: 100_000,
      currency: 'EGP',
      payment_methods: [123],
      special_reference: `${t.tenantId}/${requestId}`,
    });

    const ref = `${t.tenantId}/${requestId}`;
    const good = txObj(ref, 100_000);
    const h = paymobHmac(good, cfg.hmacSecret);
    expect((await G.handlePaymobNotification({ obj: good }, 'f'.repeat(128), cfg)).status).toBe(
      401,
    );
    // مبلغ مختلف (موقّع صحيحًا) لا يفعّل
    const wrong = txObj(ref, 100);
    expect(
      (await G.handlePaymobNotification({ obj: wrong }, paymobHmac(wrong, cfg.hmacSecret), cfg))
        .message,
    ).toBe('ignored: amount mismatch');
    expect((await G.handlePaymobNotification({ obj: good }, h, cfg)).message).toBe('approved');
    expect((await G.handlePaymobNotification({ obj: good }, h, cfg)).message).toBe(
      'already approved',
    );

    const tenant = await doc(paths.tenant(t.tenantId));
    expect(tenant?.subscription).toMatchObject({ status: 'active', planId: 'business' });
    expect(await doc(`${paths.paymentRequests(t.tenantId)}/${requestId}`)).toMatchObject({
      status: 'approved',
      method: 'paymob',
      reviewedBy: 'paymob',
      reference: '987654',
    });
  });

  it('محاولة دفع جديدة تستبدل المعلّقة، والطلب اليدوي المعلّق يمنعها', async () => {
    const t = await setupTenant();
    const fakeFetch = async () => ({
      ok: true,
      status: 201,
      json: async () => ({ client_secret: 'x' }),
    });
    const a = await G.createPaymobCheckout(
      t.owner,
      { planId: 'pro', period: 'monthly' },
      cfg,
      fakeFetch,
    );
    const b = await G.createPaymobCheckout(
      t.owner,
      { planId: 'pro', period: 'yearly' },
      cfg,
      fakeFetch,
    );
    expect((await doc(`${paths.paymentRequests(t.tenantId)}/${a.requestId}`))?.status).toBe(
      'rejected',
    );
    expect((await doc(`${paths.paymentRequests(t.tenantId)}/${b.requestId}`))?.status).toBe(
      'pending',
    );

    await db.collection(paths.paymentRequests(t.tenantId)).add({
      planId: 'pro',
      period: 'monthly',
      amountPiasters: 60_000,
      method: 'instapay',
      reference: 'x',
      proofPath: null,
      status: 'pending',
      createdBy: t.owner.uid,
      createdAt: FieldValue.serverTimestamp(),
      reviewedBy: null,
      reviewedAt: null,
      note: null,
    });
    await expectCode(
      G.createPaymobCheckout(t.owner, { planId: 'pro', period: 'monthly' }, cfg, fakeFetch),
      'already-exists',
    );
  });
});
