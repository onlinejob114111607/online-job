import { randomBytes, randomInt } from 'node:crypto';
import {
  deviceSchema,
  fixedTimerState,
  hasFeature,
  sessionSchema,
  tenantSchema,
  toTimeline,
  type CreatePairingCodeInput,
  type SetDeviceControllerInput,
  type TestDeviceInput,
  type RemoveAgentInput,
  type pairAgentInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import { authAdmin } from '../lib/auth';
import type { Caller } from '../lib/caller';
import { db, getParsed, insert, isUuid, parseRow, transaction, update } from '../lib/db';
import { fail } from '../lib/errors';
import { getPlan, requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, tenantTx } from '../lib/tx';
import { queueCommand } from '../lib/smart';

const PAIRING_TTL_MS = 10 * 60_000;
/** نطاق بريد حسابات الوكلاء (حسابات خدمة، لا تستقبل بريدًا) */
export const AGENT_EMAIL_DOMAIN = 'agents.playdesk.app';

/** ضبط/إزالة controller لجهاز (يتطلب ميزة smartControl). */
export async function setDeviceController(caller: Caller, input: SetDeviceControllerInput) {
  return tenantTx(caller.tenantId, async (tx, tenant) => {
    assertCanOperate(tenant);
    if (input.controller) requireFeature(await tenantPlan(tx, tenant), 'smartControl');
    const device = await getParsed(tx, 'devices', caller.tenantId, input.deviceId, deviceSchema);
    if (!device) fail('not-found', 'الجهاز غير موجود');
    const before = device.controller;
    await update(tx, 'devices', caller.tenantId, input.deviceId, { controller: input.controller });
    await auditLog(tx, caller, {
      action: 'device.controller',
      targetPath: `devices/${input.deviceId}`,
      before: before ? { kind: before.kind, host: before.host } : null,
      after: input.controller ? { kind: input.controller.kind, host: input.controller.host } : null,
    });
    return { ok: true as const };
  });
}

/** زر "اختبار" في الإعدادات: أمر مباشر للجهاز. */
export async function testDevice(caller: Caller, input: TestDeviceInput) {
  return tenantTx(caller.tenantId, async (tx, tenant) => {
    requireFeature(await tenantPlan(tx, tenant), 'smartControl');
    const device = await getParsed(tx, 'devices', caller.tenantId, input.deviceId, deviceSchema);
    if (!device) fail('not-found', 'الجهاز غير موجود');
    if (!device.controller) fail('failed-precondition', 'لم يُضبط جهاز تحكم لهذا الجهاز');
    const id = await queueCommand(
      tx,
      true,
      caller.tenantId,
      input.deviceId,
      device,
      input.action,
      null,
      Date.now(),
    );
    return { commandId: id as string };
  });
}

/** المالك يولّد كود اقتران من 6 أرقام صالح لـ 10 دقائق. */
export async function createPairingCode(caller: Caller, input: CreatePairingCodeInput) {
  const sql = db();
  const [row] = await sql`select * from tenants where id = ${caller.tenantId}`;
  const tenant = tenantSchema.parse(row);
  requireFeature(await getPlan(null, tenant.subscription.planId), 'smartControl');
  const expiresAt = Date.now() + PAIRING_TTL_MS;
  for (let i = 0; i < 5; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const inserted =
      await sql`insert into pairing_codes (code, tenant_id, name, created_by, expires_at)
      values (${code}, ${caller.tenantId}, ${input.name}, ${caller.uid}, ${new Date(expiresAt)})
      on conflict (code) do nothing returning code`;
    if (inserted.length) return { code, expiresAt };
    // كود مستخدم حاليًا — جرّب غيره
  }
  fail('unavailable', 'تعذر توليد كود، حاول مرة أخرى');
}

/**
 * الوكيل يستبدل كود الاقتران بحساب دخول خاص به (دور agent) في Supabase Auth.
 * الحساب لا يملك إلا صلاحيات الوكيل في الـ RLS (قراءة الأجهزة والأوامر وتحديث نتيجتها ونبضه).
 */
export async function pairAgent(input: z.output<typeof pairAgentInput>) {
  const code = await transaction(async (tx) => {
    const [row] = await tx`delete from pairing_codes where code = ${input.code} returning *`;
    if (!row) fail('not-found', 'كود الاقتران غير صحيح');
    return {
      tenantId: String(row.tenantId),
      name: String(row.name),
      expired: (row.expiresAt as Date).getTime() < Date.now(),
    };
  });
  if (code.expired) fail('deadline-exceeded', 'انتهت صلاحية كود الاقتران، ولّد كودًا جديدًا');

  const email = `agent-${randomBytes(8).toString('hex')}@${AGENT_EMAIL_DOMAIN}`;
  const password = randomBytes(32).toString('hex');
  const admin = authAdmin();
  const { uid } = await admin.createUser({
    email,
    password,
    displayName: code.name,
    claims: { role: 'agent', tenantId: code.tenantId, agentId: null },
  });
  try {
    await admin.setClaims(uid, { role: 'agent', tenantId: code.tenantId, agentId: uid });
    await insert(db(), 'agents', {
      id: uid,
      tenantId: code.tenantId,
      name: code.name,
      lastHeartbeatAt: null,
      version: input.version,
      online: false,
    });
  } catch (e) {
    await admin.deleteUser(uid);
    throw e;
  }
  return { tenantId: code.tenantId, agentId: uid, email, password };
}

/** إلغاء ربط وكيل (المالك): يحذف سجله وحساب دخوله. */
export async function removeAgent(caller: Caller, { agentId }: RemoveAgentInput) {
  if (!isUuid(agentId)) fail('not-found', 'الوكيل غير موجود');
  const rows = await db()`delete from agents
    where tenant_id = ${caller.tenantId} and id = ${agentId} returning id`;
  if (rows.length) await authAdmin().deleteUser(agentId);
  return { ok: true as const };
}

/**
 * المهمة المجدولة كل دقيقة (القسم 7): لجلسات الوقت المحدد الجارية،
 * ترسل `warn` قبل النهاية بـ warningBeforeEndMinutes و `power_off` عند الانتهاء، مرة واحدة لكل منهما.
 */
export async function checkFixedSessions(
  nowMs: number = Date.now(),
): Promise<{ warn: number; off: number }> {
  const sessions = await db()`select id, tenant_id from sessions
    where mode = 'fixed' and status = 'running'`;
  let warn = 0;
  let off = 0;
  const tenants = new Map<string, { warning: number; smart: boolean } | null>();

  for (const s of sessions) {
    const tenantId = String(s.tenantId);
    const sessionId = String(s.id);
    if (!tenants.has(tenantId)) {
      const [tRow] = await db()`select * from tenants where id = ${tenantId}`;
      const parsed = tenantSchema.safeParse(tRow);
      if (!parsed.success) tenants.set(tenantId, null);
      else {
        const plan = await getPlan(null, parsed.data.subscription.planId);
        tenants.set(tenantId, {
          warning: parsed.data.settings.warningBeforeEndMinutes,
          smart: hasFeature(plan, 'smartControl'),
        });
      }
    }
    const t = tenants.get(tenantId);
    if (!t?.smart) continue;

    await tenantTx(tenantId, async (tx) => {
      const [fresh] = await tx`select * from sessions where id = ${sessionId}`;
      if (!fresh) return;
      const session = parseRow(sessionSchema, fresh);
      const state = fixedTimerState(toTimeline(session), t.warning, nowMs);
      if (!state) return;
      const needOff = state.expired && !session.powerOffSentAt;
      const needWarn = state.warnDue && !session.warnSentAt;
      if (!needOff && !needWarn) return;
      const deviceId = session.segments[session.segments.length - 1]?.deviceId ?? session.deviceId;
      const device = await getParsed(tx, 'devices', tenantId, deviceId, deviceSchema);
      if (!device) return;
      if (needOff) {
        await queueCommand(tx, true, tenantId, deviceId, device, 'power_off', sessionId, nowMs);
        await update(tx, 'sessions', tenantId, sessionId, {
          powerOffSentAt: new Date(nowMs),
          ...(session.warnSentAt ? {} : { warnSentAt: new Date(nowMs) }),
        });
        off++;
      } else {
        await queueCommand(tx, true, tenantId, deviceId, device, 'warn', sessionId, nowMs);
        await update(tx, 'sessions', tenantId, sessionId, { warnSentAt: new Date(nowMs) });
        warn++;
      }
    });
  }
  return { warn, off };
}

/** تنظيف أكواد الاقتران المنتهية (ضمن المهمة المجدولة). */
export async function cleanupPairingCodes(nowMs: number = Date.now()): Promise<number> {
  const rows =
    await db()`delete from pairing_codes where expires_at < ${new Date(nowMs)} returning code`;
  return rows.length;
}
