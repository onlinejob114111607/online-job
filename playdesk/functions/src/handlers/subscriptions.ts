import { FieldValue, Timestamp, type Transaction } from 'firebase-admin/firestore';
import {
  extendPeriodEnd,
  nextSubscriptionStatus,
  paths,
  paymentRequestSchema,
  planPrice,
  tenantSchema,
  withinLimit,
  type AdminReviewPaymentInput,
  type AdminSetSubscriptionInput,
  type CreateDeviceInput,
  type SubmitPaymentRequestInput,
} from '@playdesk/shared';
import { db } from '../lib/admin';
import type { AuthInfo, Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { getPlan, tenantPlan } from '../lib/plan';
import { assertCanOperate, getTenant } from '../lib/tx';

/** إضافة جهاز مع فرض حد الباقة (maxDevices). */
export async function createDevice(caller: Caller, input: CreateDeviceInput) {
  return db.runTransaction(async (tx) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);
    const plan = await tenantPlan(tx, tenant);
    const devices = await tx.get(db.collection(paths.devices(caller.tenantId)));
    if (!withinLimit(plan.limits.maxDevices, devices.size)) {
      fail(
        'resource-exhausted',
        `باقة ${plan.displayName} تسمح بـ ${plan.limits.maxDevices} أجهزة فقط — رقّي باقتك`,
      );
    }
    const typeSnap = await tx.get(db.doc(`${paths.deviceTypes(caller.tenantId)}/${input.typeId}`));
    if (!typeSnap.exists) fail('not-found', 'نوع الجهاز غير موجود');
    const ref = db.collection(paths.devices(caller.tenantId)).doc();
    tx.create(ref, {
      label: input.label,
      typeId: input.typeId,
      status: 'available',
      currentSessionId: null,
      controller: null,
      sortOrder: devices.size,
    });
    return { deviceId: ref.id };
  });
}

/** فحص حد المستخدمين قبل إضافة موظف. */
export async function assertUserLimit(tenantId: string): Promise<void> {
  const tenant = tenantSchema.parse((await db.doc(paths.tenant(tenantId)).get()).data());
  const plan = await getPlan(null, tenant.subscription.planId);
  const users = await db
    .collection(paths.users())
    .where('tenantId', '==', tenantId)
    .where('active', '==', true)
    .get();
  if (!withinLimit(plan.limits.maxUsers, users.size)) {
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
  const plan = await getPlan(null, input.planId);
  if (!plan.active) fail('failed-precondition', 'هذه الباقة غير متاحة');
  const tenantSnap = await db.doc(paths.tenant(caller.tenantId)).get();
  if (tenantSnap.get('parentTenantId'))
    fail('failed-precondition', 'ادفع الاشتراك من المحل الرئيسي');
  if (input.proofPath && !input.proofPath.startsWith(`tenants/${caller.tenantId}/payments/`)) {
    fail('invalid-argument', 'مسار صورة التحويل غير صالح');
  }
  const pending = await db
    .collection(paths.paymentRequests(caller.tenantId))
    .where('status', '==', 'pending')
    .limit(1)
    .get();
  if (!pending.empty) fail('already-exists', 'لديك طلب دفع قيد المراجعة بالفعل');

  const ref = await db.collection(paths.paymentRequests(caller.tenantId)).add({
    planId: input.planId,
    period: input.period,
    amountPiasters: planPrice(plan, input.period),
    method: input.method,
    reference: input.reference,
    proofPath: input.proofPath,
    status: 'pending',
    createdBy: caller.uid,
    createdAt: FieldValue.serverTimestamp(),
    reviewedBy: null,
    reviewedAt: null,
    note: null,
  });
  return { requestId: ref.id };
}

/** تفعيل الاشتراك بعد دفع مؤكد (يدوي من الأدمن أو من بوابة دفع). */
export async function activateSubscription(
  tenantId: string,
  planId: string,
  period: 'monthly' | 'yearly',
  tx: Transaction,
): Promise<void> {
  const tenant = await getTenant(tx, tenantId);
  const branches = await tx.get(
    db.collection(paths.tenants()).where('parentTenantId', '==', tenantId),
  );
  const end = extendPeriodEnd(
    tenant.subscription.status === 'trial'
      ? Date.now()
      : toMs(tenant.subscription.currentPeriodEnd),
    Date.now(),
    period,
  );
  const update = {
    'subscription.status': 'active',
    'subscription.planId': planId,
    'subscription.period': period,
    'subscription.currentPeriodEnd': Timestamp.fromMillis(end),
  };
  tx.update(db.doc(paths.tenant(tenantId)), update);
  // الفروع تتبع اشتراك المحل الرئيسي
  branches.docs.forEach((b) => tx.update(b.ref, update));
}

function toMs(t: { toMillis(): number } | Date): number {
  return t instanceof Date ? t.getTime() : t.toMillis();
}

export async function adminReviewPayment(admin: AuthInfo, input: AdminReviewPaymentInput) {
  const ref = db.doc(`${paths.paymentRequests(input.tenantId)}/${input.requestId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'طلب الدفع غير موجود');
    const req = paymentRequestSchema.parse(snap.data());
    if (req.status !== 'pending') fail('failed-precondition', 'تمت مراجعة هذا الطلب بالفعل');
    if (input.approve) await activateSubscription(input.tenantId, req.planId, req.period, tx);
    tx.update(ref, {
      status: input.approve ? 'approved' : 'rejected',
      reviewedBy: admin.uid,
      reviewedAt: FieldValue.serverTimestamp(),
      note: input.note ?? null,
    });
  });
  return { ok: true as const };
}

export async function adminSetSubscription(_admin: AuthInfo, input: AdminSetSubscriptionInput) {
  const ref = db.doc(paths.tenant(input.tenantId));
  const snap = await ref.get();
  if (!snap.exists) fail('not-found', 'المحل غير موجود');
  if (input.planId) await getPlan(null, input.planId);
  const update: Record<string, string | Timestamp> = {};
  if (input.status) update['subscription.status'] = input.status;
  if (input.planId) update['subscription.planId'] = input.planId;
  if (input.period) update['subscription.period'] = input.period;
  if (input.currentPeriodEnd)
    update['subscription.currentPeriodEnd'] = Timestamp.fromMillis(input.currentPeriodEnd);
  if (Object.keys(update).length === 0) fail('invalid-argument', 'لا يوجد تغيير');
  const batch = db.batch();
  batch.update(ref, update);
  const branches = await db
    .collection(paths.tenants())
    .where('parentTenantId', '==', input.tenantId)
    .get();
  branches.docs.forEach((b) => batch.update(b.ref, update));
  await batch.commit();
  return { ok: true as const };
}

/** تُشغَّل يوميًا: تحديث حالات الاشتراك لكل المحلات. تُرجع عدد المحلات التي تغيرت. */
export async function updateAllSubscriptions(nowMs = Date.now()): Promise<number> {
  const tenants = await db
    .collection(paths.tenants())
    .where('subscription.status', 'in', ['trial', 'active', 'past_due'])
    .get();
  let changed = 0;
  let batch = db.batch();
  for (const doc of tenants.docs) {
    const parsed = tenantSchema.safeParse(doc.data());
    if (!parsed.success) continue;
    const next = nextSubscriptionStatus(parsed.data.subscription, nowMs);
    if (next !== parsed.data.subscription.status) {
      batch.update(doc.ref, { 'subscription.status': next });
      changed++;
      if (changed % 400 === 0) {
        await batch.commit();
        batch = db.batch();
      }
    }
  }
  await batch.commit();
  return changed;
}
