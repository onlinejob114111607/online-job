import {
  deviceSchema,
  reservationSchema,
  toMillis,
  type SetReservationStatusInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import type { saveReservationInput } from '@playdesk/shared';
import type { Caller } from '../lib/caller';
import { getParsed, insert, parseRow, update, type Sql } from '../lib/db';
import { fail } from '../lib/errors';
import { requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, runOp } from '../lib/tx';

/** الحالات التي تحجز الجهاز وتمنع التداخل */
const BLOCKING = new Set(['pending', 'confirmed', 'checked_in']);

/** إنشاء/تعديل حجز VIP مع منع التداخل على نفس الجهاز. */
export function saveReservation(caller: Caller, input: z.output<typeof saveReservationInput>) {
  return runOp(caller, 'saveReservation', input, async ({ tx, tenant }) => {
    assertCanOperate(tenant);
    requireFeature(await tenantPlan(tx, tenant), 'vip');

    const device = await getParsed(tx, 'devices', caller.tenantId, input.deviceId, deviceSchema);
    if (!device) fail('not-found', 'الجهاز غير موجود');

    let before: z.output<typeof reservationSchema> | null = null;
    if (input.id) {
      before = await getParsed(tx, 'reservations', caller.tenantId, input.id, reservationSchema);
      if (!before) fail('not-found', 'الحجز غير موجود');
      if (!['pending', 'confirmed'].includes(before.status)) {
        fail('failed-precondition', 'لا يمكن تعديل حجز بدأ أو انتهى');
      }
    }

    const others = await tx`select * from reservations
      where tenant_id = ${caller.tenantId} and device_id = ${input.deviceId}`;
    for (const row of others) {
      const r = parseRow(reservationSchema, row);
      if (r.id === input.id) continue;
      if (!BLOCKING.has(r.status)) continue;
      if (input.startAt < toMillis(r.endAt) && toMillis(r.startAt) < input.endAt) {
        fail('already-exists', `يتداخل مع حجز «${r.customerName}» على نفس الجهاز`);
      }
    }

    const data = {
      deviceId: input.deviceId,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      startAt: new Date(input.startAt),
      endAt: new Date(input.endAt),
      depositPiasters: input.depositPiasters,
      note: input.note,
    };
    if (before && input.id) {
      await update(tx, 'reservations', caller.tenantId, input.id, data);
      if (before.depositPiasters !== input.depositPiasters) {
        await auditLog(tx, caller, {
          action: 'reservation.deposit',
          targetPath: `reservations/${input.id}`,
          before: { depositPiasters: before.depositPiasters },
          after: { depositPiasters: input.depositPiasters },
        });
      }
      return { reservationId: input.id };
    }
    const row = await insert(tx, 'reservations', {
      tenantId: caller.tenantId,
      ...data,
      status: 'confirmed',
      sessionId: null,
    });
    return { reservationId: String(row.id) };
  });
}

export function setReservationStatus(caller: Caller, input: SetReservationStatusInput) {
  return runOp(caller, 'setReservationStatus', input, async ({ tx }) => {
    const r = await getParsed(
      tx,
      'reservations',
      caller.tenantId,
      input.reservationId,
      reservationSchema,
    );
    if (!r) fail('not-found', 'الحجز غير موجود');
    if (!['pending', 'confirmed'].includes(r.status)) {
      fail('failed-precondition', 'لا يمكن تغيير حالة حجز بدأ أو انتهى');
    }
    if (input.status === 'cancelled' && !(input.reason ?? '').trim()) {
      fail('invalid-argument', 'إلغاء الحجز يتطلب سببًا');
    }
    await update(tx, 'reservations', caller.tenantId, input.reservationId, {
      status: input.status,
    });
    if (input.status !== 'confirmed') {
      await auditLog(tx, caller, {
        action: `reservation.${input.status}`,
        targetPath: `reservations/${input.reservationId}`,
        before: { status: r.status, depositPiasters: r.depositPiasters },
        after: { status: input.status },
        reason: input.reason ?? null,
      });
    }
    return { ok: true as const };
  });
}

/** تحقق Check-in: الحجز لنفس الجهاز وفي حالة pending/confirmed. يُرجع معرّفه لتحديثه. */
export async function loadReservationForCheckIn(
  tx: Sql,
  tenantId: string,
  reservationId: string,
  deviceId: string,
): Promise<string> {
  const r = await getParsed(tx, 'reservations', tenantId, reservationId, reservationSchema);
  if (!r) fail('not-found', 'الحجز غير موجود');
  if (r.deviceId !== deviceId) fail('failed-precondition', 'الحجز على جهاز آخر');
  if (!['pending', 'confirmed'].includes(r.status)) {
    fail('failed-precondition', 'الحجز ليس بانتظار الحضور');
  }
  return reservationId;
}
