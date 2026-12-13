import { Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import {
  businessDayOf,
  counterSchema,
  currentDeviceId,
  orderSchema,
  paths,
  toTimeline,
  type PaymentMethod,
} from '@playdesk/shared';
import { db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { auditLog, getOpenShift, getTenant, runOp } from '../lib/tx';
import { isUnpaid, loadDevice, loadSession } from './sessions';

export interface PayParams {
  opId: string;
  at?: number;
  shiftId: string;
  sessionId: string | null;
  orderIds: string[];
  discountPiasters: number;
  paymentMethod: PaymentMethod;
}

/**
 * الدفع وإصدار الفاتورة برقم تسلسلي (Transaction على counters/invoiceNumber).
 * للجلسة: يجب أن تكون منتهية. الطلبات المفتوحة للجلسة تُضاف تلقائيًا، ويمكن إضافة طلبات مستقلة.
 */
export function pay(caller: Caller, input: PayParams) {
  return runOp(caller, 'pay', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    await getOpenShift(tx, caller, input.shiftId);

    let timeChargePiasters = 0;
    let businessDay = businessDayOf(
      at,
      tenant.settings.businessDayStartHour,
      tenant.settings.timezone,
    );
    const orderIds = new Set(input.orderIds);
    let sessionUpdate: { ref: DocumentReference; deviceRef: DocumentReference } | null = null;
    let reservationRef: DocumentReference | null = null;

    if (input.sessionId) {
      const { ref, session } = await loadSession(tx, caller.tenantId, input.sessionId);
      const { ref: deviceRef, device } = await loadDevice(
        tx,
        caller.tenantId,
        currentDeviceId(toTimeline(session)),
      );
      if (!isUnpaid(session, device, input.sessionId))
        fail('failed-precondition', 'الجلسة مدفوعة أو ملغاة');
      if (session.status !== 'ended') fail('failed-precondition', 'أنهِ الجلسة قبل الدفع');
      timeChargePiasters = session.timeChargePiasters;
      businessDay = session.businessDay;
      session.orderIds.forEach((id) => orderIds.add(id));
      sessionUpdate = { ref, deviceRef };
      if (session.reservationId) {
        reservationRef = db.doc(`${paths.reservations(caller.tenantId)}/${session.reservationId}`);
      }
    }

    const orderRefs = [...orderIds].map((id) => db.doc(`${paths.orders(caller.tenantId)}/${id}`));
    const orderSnaps = orderRefs.length ? await tx.getAll(...orderRefs) : [];
    let ordersPiasters = 0;
    const billedRefs = [];
    for (const snap of orderSnaps) {
      if (!snap.exists) fail('not-found', 'طلب غير موجود');
      const order = orderSchema.parse(snap.data());
      if (order.status === 'cancelled') continue;
      if (order.status !== 'open') fail('failed-precondition', 'أحد الطلبات تمت محاسبته بالفعل');
      if (order.sessionId !== null && order.sessionId !== input.sessionId) {
        fail('failed-precondition', 'أحد الطلبات يخص جلسة أخرى');
      }
      ordersPiasters += order.totalPiasters;
      billedRefs.push(snap.ref);
    }

    const subtotal = timeChargePiasters + ordersPiasters;
    if (input.discountPiasters > subtotal) fail('invalid-argument', 'الخصم أكبر من قيمة الفاتورة');

    const counterRef = db.doc(`${paths.counters(caller.tenantId)}/invoiceNumber`);
    const counterSnap = await tx.get(counterRef);
    const number = (counterSnap.exists ? counterSchema.parse(counterSnap.data()).value : 0) + 1;

    // ---- الكتابة ----
    const invoiceRef = db.collection(paths.invoices(caller.tenantId)).doc();
    const totalPiasters = subtotal - input.discountPiasters;
    tx.create(invoiceRef, {
      number,
      sessionId: input.sessionId,
      orderIds: billedRefs.map((r) => r.id),
      timeChargePiasters,
      ordersPiasters,
      discountPiasters: input.discountPiasters,
      totalPiasters,
      paymentMethod: input.paymentMethod,
      shiftId: input.shiftId,
      businessDay,
      paidAt: Timestamp.fromMillis(at),
      cashierUid: caller.uid,
    });
    tx.set(counterRef, { value: number });
    for (const ref of billedRefs) {
      tx.update(ref, { status: 'billed', invoiceId: invoiceRef.id, businessDay });
    }
    if (reservationRef) tx.update(reservationRef, { status: 'completed' });
    if (sessionUpdate) {
      tx.update(sessionUpdate.deviceRef, { status: 'available', currentSessionId: null });
    }
    if (input.discountPiasters > 0) {
      auditLog(tx, caller, {
        action: 'invoice.discount',
        targetPath: invoiceRef.path,
        after: { discountPiasters: input.discountPiasters, subtotal },
      });
    }
    return { invoiceId: invoiceRef.id, number, totalPiasters };
  });
}
