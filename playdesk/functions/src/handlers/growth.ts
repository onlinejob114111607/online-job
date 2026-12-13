import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  deviceTypeSchema,
  paths,
  paymentRequestSchema,
  planPrice,
  tenantSchema,
  userSchema,
  type createBranchInput,
  type createPrintJobInput,
  type CreatePaymobCheckoutInput,
  type SwitchBranchInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import { auth, db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { getPlan, requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, getTenant, runOp } from '../lib/tx';
import { activateSubscription } from './subscriptions';
import {
  paymobConfigFromEnv,
  paymobProvider,
  readPaymobTransaction,
  verifyPaymobHmac,
  type FetchLike,
  type PaymobConfig,
} from '../payments/paymob';
import { decodeReference } from '../payments/provider';

// ======================= الطباعة الحرارية =======================

/** ينشئ أمر طباعة (صورة 1-bit جاهزة) يلتقطه الوكيل المحلي ويرسله للطابعة. */
export function createPrintJob(caller: Caller, input: z.output<typeof createPrintJobInput>) {
  return runOp(caller, 'createPrintJob', input, async ({ tx }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    requireFeature(await tenantPlan(tx, tenant), 'printing');
    if (!tenant.settings.printer) fail('failed-precondition', 'لم تُضبط الطابعة في الإعدادات');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.rasterBase64))
      fail('invalid-argument', 'بيانات الطباعة غير صالحة');
    const bytes = Buffer.from(input.rasterBase64, 'base64').length;
    if (bytes !== Math.ceil(input.widthPx / 8) * input.heightPx)
      fail('invalid-argument', 'أبعاد الطباعة لا تطابق البيانات');
    const ref = db.collection(paths.printJobs(caller.tenantId)).doc();
    tx.create(ref, {
      raster: input.rasterBase64,
      widthPx: input.widthPx,
      heightPx: input.heightPx,
      status: 'pending',
      createdBy: caller.uid,
      createdAt: FieldValue.serverTimestamp(),
      executedAt: null,
      error: null,
      agentId: null,
    });
    return { printJobId: ref.id };
  });
}

/** حذف أوامر الطباعة الأقدم من يوم (الصور كبيرة نسبيًا). */
export async function cleanupPrintJobs(nowMs = Date.now()): Promise<number> {
  const old = await db
    .collectionGroup('printJobs')
    .where('createdAt', '<', Timestamp.fromMillis(nowMs - 24 * 60 * 60 * 1000))
    .limit(400)
    .get();
  if (old.empty) return 0;
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  return old.size;
}

// ======================= الفروع المتعددة =======================

/** المحل الرئيسي لأي فرع. */
async function rootOf(tenantId: string): Promise<{ rootId: string }> {
  const snap = await db.doc(paths.tenant(tenantId)).get();
  if (!snap.exists) fail('not-found', 'المحل غير موجود');
  const t = tenantSchema.parse(snap.data());
  return { rootId: t.parentTenantId ?? tenantId };
}

export async function createBranch(caller: Caller, input: z.output<typeof createBranchInput>) {
  const { rootId } = await rootOf(caller.tenantId);
  const newRef = db.collection(paths.tenants()).doc();
  const result = await runOp(caller, 'createBranch', input, async ({ tx }) => {
    const root = await getTenant(tx, rootId);
    if (root.ownerUid !== caller.uid) fail('permission-denied', 'إنشاء الفروع لمالك المحل فقط');
    assertCanOperate(root);
    const plan = await tenantPlan(tx, root);
    requireFeature(plan, 'multiBranch');
    const branches = await tx.get(
      db.collection(paths.tenants()).where('parentTenantId', '==', rootId),
    );
    if (branches.size + 1 >= plan.limits.maxBranches) {
      fail(
        'resource-exhausted',
        `باقة ${plan.displayName} تسمح بـ ${plan.limits.maxBranches} فروع فقط`,
      );
    }
    const types = await tx.get(db.collection(paths.deviceTypes(rootId)));

    tx.create(newRef, {
      name: input.name,
      phone: root.phone,
      address: input.address ?? null,
      logoUrl: root.logoUrl,
      ownerUid: caller.uid,
      settings: root.settings,
      subscription: root.subscription,
      parentTenantId: rootId,
      createdAt: FieldValue.serverTimestamp(),
    });
    for (const t of types.docs) {
      const type = deviceTypeSchema.parse(t.data());
      tx.set(db.collection(paths.deviceTypes(newRef.id)).doc(), type);
    }
    tx.set(db.doc(`${paths.counters(newRef.id)}/invoiceNumber`), { value: 0 });
    tx.update(db.doc(paths.user(caller.uid)), {
      branchIds: FieldValue.arrayUnion(rootId, newRef.id),
    });
    return { tenantId: newRef.id };
  });
  return result;
}

/** فروع المالك (للقائمة في الواجهة: قواعد الأمان لا تسمح بقراءة محل آخر). */
export async function listBranches(caller: Caller) {
  const user = userSchema.parse((await db.doc(paths.user(caller.uid)).get()).data());
  const ids = user.branchIds.length ? user.branchIds : [caller.tenantId];
  const snaps = await db.getAll(...ids.map((id) => db.doc(paths.tenant(id))));
  const branches = snaps
    .filter((s) => s.exists && s.get('ownerUid') === caller.uid)
    .map((s) => ({
      tenantId: s.id,
      name: String(s.get('name')),
      isMain: (s.get('parentTenantId') ?? null) === null,
    }));
  return { branches };
}

/** تبديل الفرع الحالي: يغيّر tenantId في الـ Custom Claims (الواجهة تحدّث التوكن بعدها). */
export async function switchBranch(caller: Caller, input: SwitchBranchInput) {
  const user = userSchema.parse((await db.doc(paths.user(caller.uid)).get()).data());
  if (!user.branchIds.includes(input.tenantId)) fail('permission-denied', 'هذا الفرع لا يخصك');
  const snap = await db.doc(paths.tenant(input.tenantId)).get();
  if (!snap.exists || snap.get('ownerUid') !== caller.uid)
    fail('permission-denied', 'هذا الفرع لا يخصك');
  await auth.setCustomUserClaims(caller.uid, { role: 'owner', tenantId: input.tenantId });
  return { tenantId: input.tenantId };
}

// ======================= بوابة الدفع Paymob =======================

export async function createPaymobCheckout(
  caller: Caller,
  input: CreatePaymobCheckoutInput,
  cfg: PaymobConfig | null = paymobConfigFromEnv(),
  fetchImpl?: FetchLike,
) {
  const provider = paymobProvider(cfg, fetchImpl);
  if (!provider.enabled)
    fail('failed-precondition', 'الدفع الإلكتروني غير مفعّل حاليًا — استخدم التحويل اليدوي');
  const tenantSnap = await db.doc(paths.tenant(caller.tenantId)).get();
  const tenant = tenantSchema.parse(tenantSnap.data());
  if (tenant.parentTenantId) fail('failed-precondition', 'ادفع الاشتراك من المحل الرئيسي');
  const plan = await getPlan(null, input.planId);
  if (!plan.active) fail('failed-precondition', 'هذه الباقة غير متاحة');
  const amountPiasters = planPrice(plan, input.period);

  const col = db.collection(paths.paymentRequests(caller.tenantId));
  const reqRef = col.doc();
  await db.runTransaction(async (tx) => {
    const pending = await tx.get(col.where('status', '==', 'pending'));
    for (const d of pending.docs) {
      if (d.get('method') !== 'paymob') fail('already-exists', 'لديك طلب دفع قيد المراجعة بالفعل');
    }
    for (const d of pending.docs) {
      tx.update(d.ref, {
        status: 'rejected',
        note: 'استُبدل بمحاولة دفع جديدة',
        reviewedAt: FieldValue.serverTimestamp(),
      });
    }
    tx.create(reqRef, {
      planId: input.planId,
      period: input.period,
      amountPiasters,
      method: 'paymob',
      reference: '',
      proofPath: null,
      status: 'pending',
      createdBy: caller.uid,
      createdAt: FieldValue.serverTimestamp(),
      reviewedBy: null,
      reviewedAt: null,
      note: null,
    });
  });

  const userSnap = await db.doc(paths.user(caller.uid)).get();
  try {
    const { checkoutUrl } = await provider.createCheckout({
      tenantId: caller.tenantId,
      requestId: reqRef.id,
      amountPiasters,
      description: `اشتراك ${plan.displayName}`,
      customer: {
        name: String(userSnap.get('displayName') ?? tenant.name),
        email: String(userSnap.get('email') ?? ''),
        phone: String(userSnap.get('phone') ?? tenant.phone ?? ''),
      },
    });
    return { requestId: reqRef.id, checkoutUrl };
  } catch (e) {
    await reqRef.update({ status: 'rejected', note: 'تعذّر إنشاء عملية الدفع' });
    fail('unavailable', e instanceof Error ? e.message : 'تعذّر الاتصال ببوابة الدفع');
  }
}

/**
 * إشعار Paymob (Transaction processed callback). يُرجع كود HTTP.
 * يتحقق من HMAC، ثم من المبلغ والعملة، ثم يفعّل الاشتراك مرة واحدة فقط.
 */
export async function handlePaymobNotification(
  body: unknown,
  hmac: unknown,
  cfg: PaymobConfig | null = paymobConfigFromEnv(),
): Promise<{ status: number; message: string }> {
  if (!cfg) return { status: 503, message: 'disabled' };
  const obj = (body as { obj?: unknown } | null)?.obj;
  if (!obj || !verifyPaymobHmac(obj, hmac, cfg.hmacSecret))
    return { status: 401, message: 'bad hmac' };
  const trx = readPaymobTransaction(obj);
  const ref = decodeReference(trx.reference);
  if (!ref) return { status: 200, message: 'ignored: reference' };
  if (!trx.success || trx.pending || trx.voidedOrRefunded)
    return { status: 200, message: 'ignored: not successful' };

  const reqRef = db.doc(`${paths.paymentRequests(ref.tenantId)}/${ref.requestId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(reqRef);
    if (!snap.exists) return { status: 200, message: 'ignored: unknown request' };
    const req = paymentRequestSchema.parse(snap.data());
    if (req.method !== 'paymob') return { status: 200, message: 'ignored: method' };
    if (req.status === 'approved') return { status: 200, message: 'already approved' };
    if (trx.currency !== 'EGP' || trx.amountCents !== req.amountPiasters) {
      tx.update(reqRef, { note: `مبلغ غير مطابق: ${trx.amountCents} ${trx.currency}` });
      return { status: 200, message: 'ignored: amount mismatch' };
    }
    await activateSubscription(ref.tenantId, req.planId, req.period, tx);
    tx.update(reqRef, {
      status: 'approved',
      reference: trx.transactionId.slice(0, 100),
      reviewedBy: 'paymob',
      reviewedAt: FieldValue.serverTimestamp(),
      note: null,
    });
    return { status: 200, message: 'approved' };
  });
}
