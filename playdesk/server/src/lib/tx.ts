import {
  resolveOpTime,
  shiftSchema,
  tenantSchema,
  type Shift,
  type Tenant,
  type Timeline,
} from '@playdesk/shared';
import type { Caller } from './caller';
import { getParsed, getRow, insert, isUuid, parseRow, transaction, type Sql } from './db';
import { fail } from './errors';

export interface OpContext {
  tx: Sql;
  /** الطابع الزمني المعتمد للعملية (ms) */
  at: number;
  serverNow: number;
}

/**
 * Transaction على محل واحد: يقفل صف المحل أولًا (FOR UPDATE) فتُنفَّذ عمليات المحل الواحد بالتتابع،
 * وهذا يمنع السباقات (جهاز يبدأ مرتين، رقم فاتورة مكرر...) ويمنع الـ deadlocks.
 */
export function tenantTx<R>(tenantId: string, fn: (tx: Sql, tenant: Tenant) => Promise<R>): Promise<R> {
  return transaction(async (tx) => {
    if (!isUuid(tenantId)) fail('not-found', 'المحل غير موجود');
    const [row] = await tx`select * from tenants where id = ${tenantId} for update`;
    if (!row) fail('not-found', 'المحل غير موجود');
    return fn(tx, tenantSchema.parse(row));
  });
}

/**
 * ينفّذ عملية داخل Transaction مع ضمان عدم التكرار (Idempotency) عبر جدول ops:
 * إعادة إرسال نفس opId (مثلًا من طابور عدم الاتصال) تُرجع النتيجة الأولى ولا تُنفَّذ مرتين.
 */
export async function runOp<R>(
  caller: Caller,
  name: string,
  meta: { opId: string; at?: number | undefined },
  fn: (ctx: OpContext & { tenant: Tenant }) => Promise<R>,
): Promise<R> {
  return tenantTx(caller.tenantId, async (tx, tenant) => {
    const [existing] = await tx`select name, result from ops
      where tenant_id = ${caller.tenantId} and id = ${meta.opId}`;
    if (existing) {
      if (existing.name !== name) fail('already-exists', 'معرّف العملية مستخدم لعملية أخرى');
      return existing.result as R;
    }
    const serverNow = Date.now();
    const at = resolveOpTime(meta.at, serverNow);
    const result = await fn({ tx, at, serverNow, tenant });
    await insert(tx, 'ops', {
      tenantId: caller.tenantId,
      id: meta.opId,
      name,
      result: (result ?? null) as object,
      actorUid: caller.uid,
      clientAt: meta.at ?? null,
      at: new Date(at),
    });
    return result;
  });
}

export async function getTenant(tx: Sql, tenantId: string): Promise<Tenant> {
  if (!isUuid(tenantId)) fail('not-found', 'المحل غير موجود');
  const [row] = await tx`select * from tenants where id = ${tenantId}`;
  if (!row) fail('not-found', 'المحل غير موجود');
  return tenantSchema.parse(row);
}

/** الاشتراك الموقوف أو الملغي = قراءة فقط (القسم 8). */
export function assertCanOperate(tenant: Tenant): void {
  const s = tenant.subscription.status;
  if (s === 'suspended' || s === 'cancelled') {
    fail('failed-precondition', 'الاشتراك موقوف — لا يمكن بدء جلسات أو طلبات جديدة. جدّد اشتراكك.');
  }
}

/** الوردية يجب أن تكون مفتوحة، وتخص المستخدم (المالك والمدير يمكنهم العمل على أي وردية مفتوحة). */
export async function getOpenShift(tx: Sql, caller: Caller, shiftId: string): Promise<Shift & { id: string }> {
  const shift = await getParsed(tx, 'shifts', caller.tenantId, shiftId, shiftSchema);
  if (!shift) fail('not-found', 'الوردية غير موجودة');
  if (shift.closedAt !== null) fail('failed-precondition', 'الوردية مغلقة، افتح وردية جديدة');
  if (shift.cashierUid !== caller.uid && caller.role === 'cashier') {
    fail('permission-denied', 'هذه الوردية تخص موظفًا آخر');
  }
  return shift;
}

const ts = (ms: number | null) => (ms === null ? null : new Date(ms));

/** تحويل Timeline (ms) إلى أعمدة الجلسة (segments/pauses كـ jsonb بطوابع ISO). */
export function timelineFields(t: Timeline) {
  return {
    status: t.status,
    mode: t.mode,
    plannedMinutes: t.plannedMinutes,
    segments: t.segments.map((s) => ({ ...s, startedAt: ts(s.startedAt), endedAt: ts(s.endedAt) })),
    pauses: t.pauses.map((p) => ({ startedAt: ts(p.startedAt), endedAt: ts(p.endedAt) })),
  };
}

export async function auditLog(
  tx: Sql,
  caller: { uid: string; tenantId: string },
  entry: {
    action: string;
    targetPath: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    reason?: string | null;
  },
): Promise<void> {
  await insert(tx, 'audit_logs', {
    tenantId: caller.tenantId,
    action: entry.action,
    actorUid: caller.uid,
    targetPath: entry.targetPath,
    before: entry.before ?? null,
    after: entry.after ?? null,
    reason: entry.reason ?? null,
  });
}

export { getParsed, getRow, parseRow };
