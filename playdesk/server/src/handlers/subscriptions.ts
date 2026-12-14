import {
  extendPeriodEnd,
  nextSubscriptionStatus,
  paymentRequestSchema,
  planPrice,
  tenantSchema,
  withinLimit,
  type AdminDeleteTenantInput,
  type AdminReviewPaymentInput,
  type AdminSetSubscriptionInput,
  type CreateDeviceInput,
  type SubmitPaymentRequestInput,
} from '@playdesk/shared';
import type { AuthUser, Caller } from '../lib/caller';
import { db, getParsed, insert, isUuid, transaction, update, type Sql } from '../lib/db';
import { authAdmin } from '../lib/auth';
import { fail } from '../lib/errors';
import { getPlan, tenantPlan } from '../lib/plan';
import { assertCanOperate, getTenant, tenantTx } from '../lib/tx';

/** إضافة جهاز مع فرض حد الباقة (maxDevices). */
export async function createDevice(caller: Caller, input: CreateDeviceInput) {
  return tenantTx(caller.tenantId, async (tx, tenant) => {
    assertCanOperate(tenant);
    const plan = await tenantPlan(tx, tenant);
    const [{ n }] = (await tx`select count(*)::int as n from devices
      where tenant_id = ${caller.tenantId}`) as unknown as [{ n: number }];
    if (!withinLimit(plan.limits.maxDevices, n)) {
      fail(
        'resource-exhausted',
        `باقة ${plan.displayName} تسمح بـ ${plan.limits.maxDevices} أجهزة فقط — رقّي باقتك`,
      );
    }
    const type = await tx`select 1 from device_types
      where tenant_id = ${caller.tenantId} and id = ${isUuid(input.typeId) ? input.typeId : null}`;
    if (!type.length) fail('not-found', 'نوع الجهاز غير موجود');
    const row = await insert(tx, 'devices', {
      tenantId: caller.tenantId,
      label: input.label,
      typeId: input.typeId,
      status: 'available',
      currentSessionId: null,
      controller: null,
      sortOrder: n,
    });
    return { deviceId: String(row.id) };
  });
}

/** فحص حد المستخدمين قبل إضافة موظف. */
export async function assertUserLimit(tx: Sql, tenantId: string): Promise<void> {
  const tenant = await getTenant(tx, tenantId);
  const plan = await getPlan(tx, tenant.subscription.planId);
  const [{ n }] = (await tx`select count(*)::int as n from profiles
    where tenant_id = ${tenantId} and active`) as unknown as [{ n: number }];
  if (!withinLimit(plan.limits.maxUsers, n)) {
    fail(
      'resource-exhausted',
      `باقة ${plan.displayName} تسمح بـ ${plan.limits.maxUsers} مستخدمين فقط — رقّي باقتك`,
    );
  }
}

/** المالك يرسل إثبات تحويل للتجديد/الترقية؛ الأدمن يراجعه. */
export async function submitPaymentRequest(
  caller: Caller,
  input: Required<SubmitPaymentRequestInput>,
) {
  return tenantTx(caller.tenantId, async (tx, tenant) => {
    const plan = await getPlan(tx, input.planId);
    if (!plan.active) fail('failed-precondition', 'هذه الباقة غير متاحة');
    if (tenant.parentTenantId) fail('failed-precondition', 'ادفع الاشتراك من المحل الرئيسي');
    // الصورة في bucket "payments" بالمسار {tenantId}/{file}
    if (input.proofPath && !input.proofPath.startsWith(`${caller.tenantId}/`)) {
      fail('invalid-argument', 'مسار صورة التحويل غير صالح');
    }
    const pending = await tx`select 1 from payment_requests
      where tenant_id = ${caller.tenantId} and status = 'pending' limit 1`;
    if (pending.length) fail('already-exists', 'لديك طلب دفع قيد المراجعة بالفعل');

    const row = await insert(tx, 'payment_requests', {
      tenantId: caller.tenantId,
      planId: input.planId,
      period: input.period,
      amountPiasters: planPrice(plan, input.period),
      method: input.method,
      reference: input.reference,
      proofPath: input.proofPath,
      status: 'pending',
      createdBy: caller.uid,
      reviewedBy: null,
      reviewedAt: null,
      note: null,
    });
    return { requestId: String(row.id) };
  });
}

/** دمج تعديل على اشتراك المحل وكل فروعه (الفروع تتبع اشتراك المحل الرئيسي). */
async function patchSubscription(tx: Sql, tenantId: string, patch: Record<string, unknown>) {
  await tx`update tenants set subscription = subscription || ${tx.json(JSON.parse(JSON.stringify(patch)))}
           where id = ${tenantId} or parent_tenant_id = ${tenantId}`;
}

/** تفعيل الاشتراك بعد دفع مؤكد (يدوي من الأدمن أو من بوابة دفع). */
export async function activateSubscription(
  tenantId: string,
  planId: string,
  period: 'monthly' | 'yearly',
  tx: Sql,
): Promise<void> {
  const tenant = await getTenant(tx, tenantId);
  const end = extendPeriodEnd(
    tenant.subscription.status === 'trial'
      ? Date.now()
      : tenant.subscription.currentPeriodEnd.getTime(),
    Date.now(),
    period,
  );
  await patchSubscription(tx, tenantId, {
    status: 'active',
    planId,
    period,
    currentPeriodEnd: new Date(end),
  });
}

export async function adminReviewPayment(admin: AuthUser, input: AdminReviewPaymentInput) {
  await transaction(async (tx) => {
    const req = await getParsed(
      tx,
      'payment_requests',
      input.tenantId,
      input.requestId,
      paymentRequestSchema,
      {
        lock: true,
      },
    );
    if (!req) fail('not-found', 'طلب الدفع غير موجود');
    if (req.status !== 'pending') fail('failed-precondition', 'تمت مراجعة هذا الطلب بالفعل');
    if (input.approve) await activateSubscription(input.tenantId, req.planId, req.period, tx);
    await update(tx, 'payment_requests', input.tenantId, input.requestId, {
      status: input.approve ? 'approved' : 'rejected',
      reviewedBy: admin.uid,
      reviewedAt: new Date(),
      note: input.note ?? null,
    });
  });
  return { ok: true as const };
}

export async function adminSetSubscription(_admin: AuthUser, input: AdminSetSubscriptionInput) {
  if (input.planId) await getPlan(null, input.planId);
  const patch: Record<string, unknown> = {};
  if (input.status) patch.status = input.status;
  if (input.planId) patch.planId = input.planId;
  if (input.period) patch.period = input.period;
  if (input.currentPeriodEnd) patch.currentPeriodEnd = new Date(input.currentPeriodEnd);
  if (Object.keys(patch).length === 0) fail('invalid-argument', 'لا يوجد تغيير');
  await transaction(async (tx) => {
    await getTenant(tx, input.tenantId);
    await patchSubscription(tx, input.tenantId, patch);
  });
  return { ok: true as const };
}

/**
 * حذف محل نهائيًا مع فروعه وكل بياناته وحسابات موظفيه ووكلائه — للأدمن فقط.
 * يتطلب كتابة اسم المحل حرفيًا للتأكيد.
 */
export async function adminDeleteTenant(admin: AuthUser, input: AdminDeleteTenantInput) {
  const { ids, uids } = await transaction(async (tx) => {
    const [t] =
      await tx`select id, name, parent_tenant_id from tenants where id = ${input.tenantId} for update`;
    if (!t) fail('not-found', 'المحل غير موجود');
    if (String(t.name).trim() !== input.confirmName.trim()) {
      fail('invalid-argument', 'اسم المحل غير مطابق — لم يُحذف شيء');
    }
    const children = await tx`select id from tenants where parent_tenant_id = ${input.tenantId}`;
    const ids = [...children.map((r) => String(r.id)), input.tenantId];
    const users =
      await tx`select id from profiles where tenant_id in ${tx(ids)} and role <> 'super_admin'`;
    const agents = await tx`select id from agents where tenant_id in ${tx(ids)}`;
    await tx`delete from profiles where tenant_id in ${tx(ids)}`;
    // الفروع أولًا ثم الرئيسي (باقي الجداول تُحذف تلقائيًا on delete cascade)
    for (const id of ids) await tx`delete from tenants where id = ${id}`;
    console.warn('admin.deleteTenant', {
      by: admin.uid,
      tenantId: input.tenantId,
      branches: ids.length - 1,
    });
    return { ids, uids: [...users, ...agents].map((r) => String(r.id)) };
  });
  for (const uid of uids) await authAdmin().deleteUser(uid);
  return { tenants: ids.length, users: uids.length };
}

/** تُشغَّل يوميًا: تحديث حالات الاشتراك لكل المحلات. تُرجع عدد المحلات التي تغيرت. */
export async function updateAllSubscriptions(nowMs = Date.now()): Promise<number> {
  const sql = db();
  const rows = await sql`select * from tenants
    where subscription ->> 'status' in ('trial', 'active', 'past_due')`;
  let changed = 0;
  for (const row of rows) {
    const parsed = tenantSchema.safeParse(row);
    if (!parsed.success) continue;
    const next = nextSubscriptionStatus(parsed.data.subscription, nowMs);
    if (next !== parsed.data.subscription.status) {
      await sql`update tenants set subscription = jsonb_set(subscription, '{status}', to_jsonb(${next}::text))
                where id = ${String(row.id)}`;
      changed++;
    }
  }
  return changed;
}
