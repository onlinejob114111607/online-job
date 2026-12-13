import { describe, expect, it } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';
import { paths } from '@playdesk/shared';
import { db } from '../src/lib/admin';
import { createStaff } from '../src/handlers/tenants';
import * as Sub from '../src/handlers/subscriptions';
import { doc, setupTenant } from './helpers';

const admin = { uid: 'root', token: { role: 'super_admin' } };
const DAY = 86_400_000;

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(HttpsError);
  await p.catch((e: HttpsError) => expect(e.code).toBe(code));
}

describe('حدود الباقة', () => {
  it('maxDevices: ستارتر = 6 أجهزة', async () => {
    const t = await setupTenant(); // 4 أجهزة
    await db.doc(paths.tenant(t.tenantId)).update({ 'subscription.planId': 'starter' });
    const typeId = (await db.collection(paths.deviceTypes(t.tenantId)).limit(1).get()).docs[0]
      ?.id as string;
    await Sub.createDevice(t.owner, { label: 'PS5 - 5', typeId });
    await Sub.createDevice(t.owner, { label: 'PS5 - 6', typeId });
    await expectCode(Sub.createDevice(t.owner, { label: 'PS5 - 7', typeId }), 'resource-exhausted');
  });

  it('maxUsers: ستارتر = مستخدمان', async () => {
    const t = await setupTenant(); // مالك + كاشير
    await db.doc(paths.tenant(t.tenantId)).update({ 'subscription.planId': 'starter' });
    await expectCode(
      createStaff(t.owner, {
        displayName: 'ثالث',
        email: `x${Date.now()}@test.local`,
        password: 'secret123',
        role: 'cashier',
      }),
      'resource-exhausted',
    );
  });
});

describe('الدفع اليدوي والمراجعة', () => {
  it('المالك يرسل طلبًا، والأدمن يوافق فيُفعَّل الاشتراك', async () => {
    const t = await setupTenant();
    const { requestId } = await Sub.submitPaymentRequest(t.owner, {
      planId: 'business',
      period: 'monthly',
      method: 'instapay',
      reference: 'TX-1',
      proofPath: `tenants/${t.tenantId}/payments/proof.jpg`,
    });
    expect((await doc(`${paths.paymentRequests(t.tenantId)}/${requestId}`))?.amountPiasters).toBe(
      100_000,
    );

    await expectCode(
      Sub.submitPaymentRequest(t.owner, {
        planId: 'pro',
        period: 'monthly',
        method: 'instapay',
        reference: '',
        proofPath: null,
      }),
      'already-exists',
    );

    await Sub.adminReviewPayment(admin, { tenantId: t.tenantId, requestId, approve: true });
    const tenant = await doc(paths.tenant(t.tenantId));
    expect(tenant?.subscription).toMatchObject({
      status: 'active',
      planId: 'business',
      period: 'monthly',
    });
    expect(tenant?.subscription.currentPeriodEnd.toMillis()).toBeGreaterThan(Date.now() + 27 * DAY);

    await expectCode(
      Sub.adminReviewPayment(admin, { tenantId: t.tenantId, requestId, approve: true }),
      'failed-precondition',
    );
  });

  it('مسار صورة لمحل آخر مرفوض', async () => {
    const t = await setupTenant();
    await expectCode(
      Sub.submitPaymentRequest(t.owner, {
        planId: 'pro',
        period: 'yearly',
        method: 'vodafone_cash',
        reference: '',
        proofPath: 'tenants/other/payments/x.jpg',
      }),
      'invalid-argument',
    );
  });
});

describe('تحديث الاشتراكات اليومي', () => {
  it('trial منتهية → past_due، وبعد السماح → suspended', async () => {
    const a = await setupTenant();
    const b = await setupTenant();
    await db
      .doc(paths.tenant(a.tenantId))
      .update({ 'subscription.currentPeriodEnd': Timestamp.fromMillis(Date.now() - DAY) });
    await db
      .doc(paths.tenant(b.tenantId))
      .update({ 'subscription.currentPeriodEnd': Timestamp.fromMillis(Date.now() - 5 * DAY) });
    await Sub.updateAllSubscriptions();
    expect((await doc(paths.tenant(a.tenantId)))?.subscription.status).toBe('past_due');
    expect((await doc(paths.tenant(b.tenantId)))?.subscription.status).toBe('suspended');
  });

  it('الأدمن يوقف ويعيد التفعيل يدويًا', async () => {
    const t = await setupTenant();
    await Sub.adminSetSubscription(admin, { tenantId: t.tenantId, status: 'suspended' });
    expect((await doc(paths.tenant(t.tenantId)))?.subscription.status).toBe('suspended');
    await Sub.adminSetSubscription(admin, {
      tenantId: t.tenantId,
      status: 'active',
      currentPeriodEnd: Date.now() + 30 * DAY,
    });
    expect((await doc(paths.tenant(t.tenantId)))?.subscription.status).toBe('active');
  });
});
