import { Buffer } from 'node:buffer';
import {
  deviceTypeSchema,
  paymentRequestSchema,
  planPrice,
  userSchema,
  type createBranchInput,
  type createPrintJobInput,
  type CreatePaymobCheckoutInput,
  type SwitchBranchInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import { authAdmin } from '../lib/auth';
import type { Caller } from '../lib/caller';
import { db, getParsed, insert, isUuid, transaction, update } from '../lib/db';
import { fail } from '../lib/errors';
import { getPlan, requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, getTenant, runOp, tenantTx } from '../lib/tx';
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
  return runOp(caller, 'createPrintJob', input, async ({ tx, tenant }) => {
    requireFeature(await tenantPlan(tx, tenant), 'printing');
    if (!tenant.settings.printer) fail('failed-precondition', 'لم تُضبط الطابعة في الإعدادات');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.rasterBase64))
      fail('invalid-argument', 'بيانات الطباعة غير صالحة');
    const bytes = Buffer.from(input.rasterBase64, 'base64').length;
    if (bytes !== Math.ceil(input.widthPx / 8) * input.heightPx)
      fail('invalid-argument', 'أبعاد الطباعة لا تطابق البيانات');
    const row = await insert(tx, 'print_jobs', {
      tenantId: caller.tenantId,
      raster: input.rasterBase64,
      widthPx: input.widthPx,
      heightPx: input.heightPx,
      status: 'pending',
      createdBy: caller.uid,
    });
    return { printJobId: String(row.id) };
  });
}

/** حذف أوامر الطباعة الأقدم من يوم (الصور كبيرة نسبيًا). */
export async function cleanupPrintJobs(nowMs = Date.now()): Promise<number> {
  const rows = await db()`delete from print_jobs
    where created_at < ${new Date(nowMs - 24 * 60 * 60 * 1000)} returning id`;
  return rows.length;
}

// ======================= الفروع المتعددة =======================

async function loadProfile(uid: string) {
  const [row] = await db()`select * from profiles where id = ${uid}`;
  if (!row) fail('not-found', 'الحساب غير موجود');
  return userSchema.parse(row);
}

export async function createBranch(caller: Caller, input: z.output<typeof createBranchInput>) {
  const current = await getTenant(db(), caller.tenantId);
  const rootId = current.parentTenantId ?? caller.tenantId;
  // القفل على المحل الرئيسي يسلسل إنشاء الفروع (حد maxBranches)
  return tenantTx(rootId, async (tx, root) => {
    const [done] =
      await tx`select result from ops where tenant_id = ${rootId} and id = ${input.opId}`;
    if (done) return done.result as { tenantId: string };
    if (root.ownerUid !== caller.uid) fail('permission-denied', 'إنشاء الفروع لمالك المحل فقط');
    assertCanOperate(root);
    const plan = await tenantPlan(tx, root);
    requireFeature(plan, 'multiBranch');
    const [{ n }] = (await tx`select count(*)::int as n from tenants
      where parent_tenant_id = ${rootId}`) as unknown as [{ n: number }];
    if (n + 1 >= plan.limits.maxBranches) {
      fail(
        'resource-exhausted',
        `باقة ${plan.displayName} تسمح بـ ${plan.limits.maxBranches} فروع فقط`,
      );
    }
    const types =
      await tx`select * from device_types where tenant_id = ${rootId} order by sort_order`;

    const branch = await insert(tx, 'tenants', {
      name: input.name,
      phone: root.phone,
      address: input.address ?? null,
      logoUrl: root.logoUrl,
      ownerUid: caller.uid,
      settings: root.settings,
      subscription: root.subscription,
      parentTenantId: rootId,
    });
    const newId = String(branch.id);
    for (const t of types) {
      const type = deviceTypeSchema.parse(t);
      await insert(tx, 'device_types', { tenantId: newId, ...type });
    }
    await insert(tx, 'counters', { tenantId: newId, name: 'invoiceNumber', value: 0 });
    // إضافة الرئيسي والفرع الجديد لقائمة فروع المالك (بدون تكرار، مع الحفاظ على الترتيب)
    for (const id of [rootId, newId]) {
      await tx`update profiles set branch_ids = branch_ids || to_jsonb(${id}::text)
        where id = ${caller.uid} and not branch_ids ? ${id}`;
    }
    const result = { tenantId: newId };
    await insert(tx, 'ops', {
      tenantId: rootId,
      id: input.opId,
      name: 'createBranch',
      result,
      actorUid: caller.uid,
      clientAt: null,
      at: new Date(),
    });
    return result;
  });
}

/** فروع المالك (للقائمة في الواجهة: الـ RLS لا يسمح بقراءة محل آخر). */
export async function listBranches(caller: Caller) {
  const user = await loadProfile(caller.uid);
  const ids = (user.branchIds.length ? user.branchIds : [caller.tenantId]).filter(isUuid);
  const rows = ids.length
    ? await db()`select id, name, parent_tenant_id, owner_uid from tenants
                 where id in ${db()(ids)} order by created_at`
    : [];
  const branches = rows
    .filter((r) => r.ownerUid === caller.uid)
    .map((r) => ({
      tenantId: String(r.id),
      name: String(r.name),
      isMain: (r.parentTenantId ?? null) === null,
    }));
  return { branches };
}

/** تبديل الفرع الحالي: يغيّر tenant_id في app_metadata (الواجهة تحدّث التوكن بعدها). */
export async function switchBranch(caller: Caller, input: SwitchBranchInput) {
  const user = await loadProfile(caller.uid);
  if (!user.branchIds.includes(input.tenantId) || !isUuid(input.tenantId))
    fail('permission-denied', 'هذا الفرع لا يخصك');
  const [t] = await db()`select owner_uid from tenants where id = ${input.tenantId}`;
  if (!t || t.ownerUid !== caller.uid) fail('permission-denied', 'هذا الفرع لا يخصك');
  await authAdmin().setClaims(caller.uid, {
    role: 'owner',
    tenantId: input.tenantId,
    agentId: null,
  });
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

  const { requestId, amountPiasters, planName, tenant } = await tenantTx(
    caller.tenantId,
    async (tx, tenant) => {
      if (tenant.parentTenantId) fail('failed-precondition', 'ادفع الاشتراك من المحل الرئيسي');
      const plan = await getPlan(tx, input.planId);
      if (!plan.active) fail('failed-precondition', 'هذه الباقة غير متاحة');
      const amountPiasters = planPrice(plan, input.period);
      const pending = await tx`select id, method from payment_requests
        where tenant_id = ${caller.tenantId} and status = 'pending'`;
      if (pending.some((d) => d.method !== 'paymob'))
        fail('already-exists', 'لديك طلب دفع قيد المراجعة بالفعل');
      await tx`update payment_requests
        set status = 'rejected', note = 'استُبدل بمحاولة دفع جديدة', reviewed_at = now()
        where tenant_id = ${caller.tenantId} and status = 'pending'`;
      const row = await insert(tx, 'payment_requests', {
        tenantId: caller.tenantId,
        planId: input.planId,
        period: input.period,
        amountPiasters,
        method: 'paymob',
        reference: '',
        proofPath: null,
        status: 'pending',
        createdBy: caller.uid,
      });
      return { requestId: String(row.id), amountPiasters, planName: plan.displayName, tenant };
    },
  );

  const [profile] =
    await db()`select display_name, email, phone from profiles where id = ${caller.uid}`;
  try {
    const { checkoutUrl } = await provider.createCheckout({
      tenantId: caller.tenantId,
      requestId,
      amountPiasters,
      description: `اشتراك ${planName}`,
      customer: {
        name: String(profile?.displayName ?? tenant.name),
        email: String(profile?.email ?? ''),
        phone: String(profile?.phone ?? tenant.phone ?? ''),
      },
    });
    return { requestId, checkoutUrl };
  } catch (e) {
    await update(db(), 'payment_requests', caller.tenantId, requestId, {
      status: 'rejected',
      note: 'تعذّر إنشاء عملية الدفع',
    });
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

  return transaction(async (tx) => {
    const req = await getParsed(
      tx,
      'payment_requests',
      ref.tenantId,
      ref.requestId,
      paymentRequestSchema,
      {
        lock: true,
      },
    );
    if (!req) return { status: 200, message: 'ignored: unknown request' };
    if (req.method !== 'paymob') return { status: 200, message: 'ignored: method' };
    if (req.status === 'approved') return { status: 200, message: 'already approved' };
    if (trx.currency !== 'EGP' || trx.amountCents !== req.amountPiasters) {
      await update(tx, 'payment_requests', ref.tenantId, ref.requestId, {
        note: `مبلغ غير مطابق: ${trx.amountCents} ${trx.currency}`,
      });
      return { status: 200, message: 'ignored: amount mismatch' };
    }
    await activateSubscription(ref.tenantId, req.planId, req.period, tx);
    await update(tx, 'payment_requests', ref.tenantId, ref.requestId, {
      status: 'approved',
      reference: trx.transactionId.slice(0, 100),
      reviewedBy: 'paymob',
      reviewedAt: new Date(),
      note: null,
    });
    return { status: 200, message: 'approved' };
  });
}
