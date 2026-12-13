import { describe, expect, it } from 'vitest';
import { createStaff } from '../src/handlers/tenants';
import * as Sub from '../src/handlers/subscriptions';
import {
  doc,
  expectAppError,
  setSubscription,
  setupTenant,
  sql,
  superAdmin,
  tenantRow,
} from './helpers';

const admin = superAdmin;
const DAY = 86_400_000;

const expectCode = expectAppError;

describe('حدود الباقة', () => {
  it('maxDevices: ستارتر = 6 أجهزة', async () => {
    const t = await setupTenant(); // 4 أجهزة
    await setSubscription(t.tenantId, { planId: 'starter' });
    const [type] = await sql`select id from device_types where tenant_id = ${t.tenantId} limit 1`;
    const typeId = String(type?.id);
    await Sub.createDevice(t.owner, { label: 'PS5 - 5', typeId });
    await Sub.createDevice(t.owner, { label: 'PS5 - 6', typeId });
    await expectCode(Sub.createDevice(t.owner, { label: 'PS5 - 7', typeId }), 'resource-exhausted');
  });

  it('maxUsers: ستارتر = مستخدمان', async () => {
    const t = await setupTenant(); // مالك + كاشير
    await setSubscription(t.tenantId, { planId: 'starter' });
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
      proofPath: `${t.tenantId}/proof.jpg`,
    });
    expect((await doc('payment_requests', requestId))?.amountPiasters).toBe(100_000);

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
    const tenant = await tenantRow(t.tenantId);
    expect(tenant.subscription).toMatchObject({
      status: 'active',
      planId: 'business',
      period: 'monthly',
    });
    expect(tenant.subscription.currentPeriodEnd.getTime()).toBeGreaterThan(Date.now() + 27 * DAY);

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
        proofPath: 'other-tenant/x.jpg',
      }),
      'invalid-argument',
    );
  });
});

describe('تحديث الاشتراكات اليومي', () => {
  it('trial منتهية → past_due، وبعد السماح → suspended', async () => {
    const a = await setupTenant();
    const b = await setupTenant();
    await setSubscription(a.tenantId, { currentPeriodEnd: new Date(Date.now() - DAY) });
    await setSubscription(b.tenantId, { currentPeriodEnd: new Date(Date.now() - 5 * DAY) });
    await Sub.updateAllSubscriptions();
    expect((await tenantRow(a.tenantId)).subscription.status).toBe('past_due');
    expect((await tenantRow(b.tenantId)).subscription.status).toBe('suspended');
  });

  it('الأدمن يوقف ويعيد التفعيل يدويًا', async () => {
    const t = await setupTenant();
    await Sub.adminSetSubscription(admin, { tenantId: t.tenantId, status: 'suspended' });
    expect((await tenantRow(t.tenantId)).subscription.status).toBe('suspended');
    await Sub.adminSetSubscription(admin, {
      tenantId: t.tenantId,
      status: 'active',
      currentPeriodEnd: Date.now() + 30 * DAY,
    });
    expect((await tenantRow(t.tenantId)).subscription.status).toBe('active');
  });
});
