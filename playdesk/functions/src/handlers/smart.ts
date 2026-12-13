import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  deviceSchema,
  fixedTimerState,
  hasFeature,
  pairingCodeSchema,
  paths,
  sessionSchema,
  tenantSchema,
  toMillis,
  toTimeline,
  type AgentTokenInput,
  type CreatePairingCodeInput,
  type SetDeviceControllerInput,
  type TestDeviceInput,
  type RemoveAgentInput,
  type pairAgentInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import { auth, db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { getPlan, requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, getTenant } from '../lib/tx';
import { queueCommand } from '../lib/smart';

const PAIRING_TTL_MS = 10 * 60_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** ضبط/إزالة controller لجهاز (يتطلب ميزة smartControl). */
export async function setDeviceController(caller: Caller, input: SetDeviceControllerInput) {
  return db.runTransaction(async (tx) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);
    if (input.controller) requireFeature(await tenantPlan(tx, tenant), 'smartControl');
    const ref = db.doc(`${paths.devices(caller.tenantId)}/${input.deviceId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'الجهاز غير موجود');
    const before = deviceSchema.parse(snap.data()).controller;
    tx.update(ref, { controller: input.controller });
    auditLog(tx, caller, {
      action: 'device.controller',
      targetPath: ref.path,
      before: before ? { kind: before.kind, host: before.host } : null,
      after: input.controller ? { kind: input.controller.kind, host: input.controller.host } : null,
    });
    return { ok: true as const };
  });
}

/** زر "اختبار" في الإعدادات: أمر مباشر للجهاز. */
export async function testDevice(caller: Caller, input: TestDeviceInput) {
  return db.runTransaction(async (tx) => {
    const tenant = await getTenant(tx, caller.tenantId);
    requireFeature(await tenantPlan(tx, tenant), 'smartControl');
    const snap = await tx.get(db.doc(`${paths.devices(caller.tenantId)}/${input.deviceId}`));
    if (!snap.exists) fail('not-found', 'الجهاز غير موجود');
    const device = deviceSchema.parse(snap.data());
    if (!device.controller) fail('failed-precondition', 'لم يُضبط جهاز تحكم لهذا الجهاز');
    const id = queueCommand(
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
  const tenantSnap = await db.doc(paths.tenant(caller.tenantId)).get();
  const tenant = tenantSchema.parse(tenantSnap.data());
  requireFeature(await getPlan(null, tenant.subscription.planId), 'smartControl');
  const expiresAt = Date.now() + PAIRING_TTL_MS;
  for (let i = 0; i < 5; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const ref = db.doc(`${paths.pairingCodes()}/${code}`);
    try {
      await ref.create({
        tenantId: caller.tenantId,
        name: input.name,
        createdBy: caller.uid,
        expiresAt: Timestamp.fromMillis(expiresAt),
      });
      return { code, expiresAt };
    } catch {
      // كود مستخدم حاليًا — جرّب غيره
    }
  }
  fail('unavailable', 'تعذر توليد كود، حاول مرة أخرى');
}

function agentClaims(tenantId: string, agentId: string) {
  return { role: 'agent', tenantId, agentId };
}

/** الوكيل يستبدل كود الاقتران بسر دائم + Custom Token (بدون تسجيل دخول). */
export async function pairAgent(input: z.output<typeof pairAgentInput>) {
  const codeRef = db.doc(`${paths.pairingCodes()}/${input.code}`);
  const secret = randomBytes(32).toString('hex');
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) fail('not-found', 'كود الاقتران غير صحيح');
    const code = pairingCodeSchema.parse(snap.data());
    if (toMillis(code.expiresAt) < Date.now()) {
      tx.delete(codeRef);
      return null;
    }
    const agentRef = db.collection(paths.agents(code.tenantId)).doc();
    tx.create(agentRef, {
      name: code.name,
      lastHeartbeatAt: null,
      version: input.version,
      online: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.create(db.doc(`${paths.agentSecrets()}/${agentRef.id}`), {
      tenantId: code.tenantId,
      secretHash: sha256(secret),
      createdBy: code.createdBy,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.delete(codeRef);
    return { tenantId: code.tenantId, agentId: agentRef.id };
  });
  if (!result) fail('deadline-exceeded', 'انتهت صلاحية كود الاقتران، ولّد كودًا جديدًا');
  const uid = `agent:${result.agentId}`;
  const token = await auth.createCustomToken(uid, agentClaims(result.tenantId, result.agentId));
  return { ...result, secret, token };
}

/** تجديد الدخول عند إعادة تشغيل الوكيل. حذف الوكيل من الإعدادات يلغي سره. */
export async function agentToken(input: AgentTokenInput) {
  const snap = await db.doc(`${paths.agentSecrets()}/${input.agentId}`).get();
  const data = snap.data() as { tenantId?: string; secretHash?: string } | undefined;
  const expected = Buffer.from(data?.secretHash ?? '', 'hex');
  const given = Buffer.from(sha256(input.secret), 'hex');
  if (
    !data ||
    data.tenantId !== input.tenantId ||
    expected.length !== given.length ||
    !timingSafeEqual(expected, given)
  ) {
    fail('permission-denied', 'بيانات الوكيل غير صحيحة');
  }
  const agentSnap = await db.doc(`${paths.agents(input.tenantId)}/${input.agentId}`).get();
  if (!agentSnap.exists) fail('permission-denied', 'تم إلغاء ربط هذا الوكيل');
  const token = await auth.createCustomToken(
    `agent:${input.agentId}`,
    agentClaims(input.tenantId, input.agentId),
  );
  return { token };
}

/** إلغاء ربط وكيل (المالك). */
export async function removeAgent(caller: Caller, { agentId }: RemoveAgentInput) {
  const batch = db.batch();
  batch.delete(db.doc(`${paths.agents(caller.tenantId)}/${agentId}`));
  batch.delete(db.doc(`${paths.agentSecrets()}/${agentId}`));
  await batch.commit();
  await auth.revokeRefreshTokens(`agent:${agentId}`).catch(() => undefined);
  return { ok: true as const };
}

/**
 * Function المجدولة كل دقيقة (القسم 7): لجلسات الوقت المحدد الجارية،
 * ترسل `warn` قبل النهاية بـ warningBeforeEndMinutes و `power_off` عند الانتهاء، مرة واحدة لكل منهما.
 */
export async function checkFixedSessions(
  nowMs: number = Date.now(),
): Promise<{ warn: number; off: number }> {
  const snap = await db
    .collectionGroup('sessions')
    .where('mode', '==', 'fixed')
    .where('status', '==', 'running')
    .get();
  let warn = 0;
  let off = 0;
  const tenants = new Map<string, { warning: number; smart: boolean } | null>();

  for (const s of snap.docs) {
    const tenantId = s.ref.parent.parent?.id;
    if (!tenantId) continue;
    if (!tenants.has(tenantId)) {
      const tSnap = await db.doc(paths.tenant(tenantId)).get();
      const parsed = tenantSchema.safeParse(tSnap.data());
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

    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(s.ref);
      const session = sessionSchema.parse(fresh.data());
      const state = fixedTimerState(toTimeline(session), t.warning, nowMs);
      if (!state) return;
      const needOff = state.expired && !session.powerOffSentAt;
      const needWarn = state.warnDue && !session.warnSentAt;
      if (!needOff && !needWarn) return;
      const deviceId = session.segments[session.segments.length - 1]?.deviceId ?? session.deviceId;
      const dSnap = await tx.get(db.doc(`${paths.devices(tenantId)}/${deviceId}`));
      const device = deviceSchema.parse(dSnap.data());
      if (needOff) {
        queueCommand(tx, true, tenantId, deviceId, device, 'power_off', s.id, nowMs);
        tx.update(s.ref, {
          powerOffSentAt: Timestamp.fromMillis(nowMs),
          ...(session.warnSentAt ? {} : { warnSentAt: Timestamp.fromMillis(nowMs) }),
        });
        off++;
      } else {
        queueCommand(tx, true, tenantId, deviceId, device, 'warn', s.id, nowMs);
        tx.update(s.ref, { warnSentAt: Timestamp.fromMillis(nowMs) });
        warn++;
      }
    });
  }
  return { warn, off };
}

/** تنظيف أكواد الاقتران المنتهية (ضمن المهمة المجدولة). */
export async function cleanupPairingCodes(nowMs: number = Date.now()): Promise<number> {
  const snap = await db
    .collection(paths.pairingCodes())
    .where('expiresAt', '<', Timestamp.fromMillis(nowMs))
    .get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
  return snap.size;
}
