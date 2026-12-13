import { Timestamp, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import {
  deviceSchema,
  paths,
  reservationSchema,
  toMillis,
  type SetReservationStatusInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import type { saveReservationInput } from '@playdesk/shared';
import { db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, getTenant, runOp } from '../lib/tx';

/** الحالات التي تحجز الجهاز وتمنع التداخل */
const BLOCKING = new Set(['pending', 'confirmed', 'checked_in']);

/** إنشاء/تعديل حجز VIP مع منع التداخل على نفس الجهاز. */
export function saveReservation(caller: Caller, input: z.output<typeof saveReservationInput>) {
  return runOp(caller, 'saveReservation', input, async ({ tx }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);
    requireFeature(await tenantPlan(tx, tenant), 'vip');

    const deviceSnap = await tx.get(db.doc(`${paths.devices(caller.tenantId)}/${input.deviceId}`));
    if (!deviceSnap.exists) fail('not-found', 'الجهاز غير موجود');
    deviceSchema.parse(deviceSnap.data());

    const col = db.collection(paths.reservations(caller.tenantId));
    const ref = input.id ? col.doc(input.id) : col.doc();
    let before: z.output<typeof reservationSchema> | null = null;
    if (input.id) {
      const snap = await tx.get(ref);
      if (!snap.exists) fail('not-found', 'الحجز غير موجود');
      before = reservationSchema.parse(snap.data());
      if (!['pending', 'confirmed'].includes(before.status)) {
        fail('failed-precondition', 'لا يمكن تعديل حجز بدأ أو انتهى');
      }
    }

    const others = await tx.get(col.where('deviceId', '==', input.deviceId));
    for (const d of others.docs) {
      if (d.id === ref.id) continue;
      const r = reservationSchema.parse(d.data());
      if (!BLOCKING.has(r.status)) continue;
      if (input.startAt < toMillis(r.endAt) && toMillis(r.startAt) < input.endAt) {
        fail('already-exists', `يتداخل مع حجز «${r.customerName}» على نفس الجهاز`);
      }
    }

    const data = {
      deviceId: input.deviceId,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      startAt: Timestamp.fromMillis(input.startAt),
      endAt: Timestamp.fromMillis(input.endAt),
      depositPiasters: input.depositPiasters,
      note: input.note,
    };
    if (before) {
      tx.update(ref, data);
      if (before.depositPiasters !== input.depositPiasters) {
        auditLog(tx, caller, {
          action: 'reservation.deposit',
          targetPath: ref.path,
          before: { depositPiasters: before.depositPiasters },
          after: { depositPiasters: input.depositPiasters },
        });
      }
    } else {
      tx.create(ref, { ...data, status: 'confirmed', sessionId: null });
    }
    return { reservationId: ref.id };
  });
}

export function setReservationStatus(caller: Caller, input: SetReservationStatusInput) {
  return runOp(caller, 'setReservationStatus', input, async ({ tx }) => {
    const ref = db.doc(`${paths.reservations(caller.tenantId)}/${input.reservationId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'الحجز غير موجود');
    const r = reservationSchema.parse(snap.data());
    if (!['pending', 'confirmed'].includes(r.status)) {
      fail('failed-precondition', 'لا يمكن تغيير حالة حجز بدأ أو انتهى');
    }
    if (input.status === 'cancelled' && !(input.reason ?? '').trim()) {
      fail('invalid-argument', 'إلغاء الحجز يتطلب سببًا');
    }
    tx.update(ref, { status: input.status });
    if (input.status !== 'confirmed') {
      auditLog(tx, caller, {
        action: `reservation.${input.status}`,
        targetPath: ref.path,
        before: { status: r.status, depositPiasters: r.depositPiasters },
        after: { status: input.status },
        reason: input.reason ?? null,
      });
    }
    return { ok: true as const };
  });
}

/** تحقق Check-in: الحجز لنفس الجهاز وفي حالة pending/confirmed. يُرجع مرجعه لتحديثه. */
export async function loadReservationForCheckIn(
  tx: Transaction,
  tenantId: string,
  reservationId: string,
  deviceId: string,
): Promise<DocumentReference> {
  const ref = db.doc(`${paths.reservations(tenantId)}/${reservationId}`);
  const snap = await tx.get(ref);
  if (!snap.exists) fail('not-found', 'الحجز غير موجود');
  const r = reservationSchema.parse(snap.data());
  if (r.deviceId !== deviceId) fail('failed-precondition', 'الحجز على جهاز آخر');
  if (!['pending', 'confirmed'].includes(r.status)) {
    fail('failed-precondition', 'الحجز ليس بانتظار الحضور');
  }
  return ref;
}
