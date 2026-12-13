import { FieldValue, Timestamp, type DocumentReference } from 'firebase-admin/firestore';
import {
  currentDeviceId,
  menuItemSchema,
  orderSchema,
  orderTotal,
  paths,
  type AddOrderInput,
  type CancelOrderInput,
} from '@playdesk/shared';
import { db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { assertCanOperate, auditLog, getTenant, runOp } from '../lib/tx';
import { isUnpaid, loadDevice, loadSession } from './sessions';

/** إضافة طلب كافيه لجلسة أو كطلب مستقل. الأسعار تُقرأ من المنيو على السيرفر. */
export function addOrder(caller: Caller, input: AddOrderInput) {
  return runOp(caller, 'addOrder', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);

    let sessionRef: DocumentReference | null = null;
    if (input.sessionId) {
      const { ref, session, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
      const { device } = await loadDevice(tx, caller.tenantId, currentDeviceId(timeline));
      if (!isUnpaid(session, device, input.sessionId)) {
        fail('failed-precondition', 'لا يمكن إضافة طلب لجلسة مدفوعة أو ملغاة');
      }
      sessionRef = ref;
    }

    const itemRefs = input.items.map((l) =>
      db.doc(`${paths.menuItems(caller.tenantId)}/${l.itemId}`),
    );
    const snaps = await tx.getAll(...itemRefs);
    const items = input.items.map((line, i) => {
      const snap = snaps[i];
      if (!snap?.exists) fail('not-found', 'صنف غير موجود في المنيو');
      const item = menuItemSchema.parse(snap.data());
      if (!item.active) fail('failed-precondition', `الصنف "${item.name}" غير متاح`);
      return {
        itemId: line.itemId,
        name: item.name,
        qty: line.qty,
        unitPricePiasters: item.pricePiasters,
      };
    });
    const totalPiasters = orderTotal(items);

    const orderRef = db.collection(paths.orders(caller.tenantId)).doc();
    tx.create(orderRef, {
      sessionId: input.sessionId,
      items,
      totalPiasters,
      status: 'open',
      createdBy: caller.uid,
      createdAt: Timestamp.fromMillis(at),
    });
    if (sessionRef) tx.update(sessionRef, { orderIds: FieldValue.arrayUnion(orderRef.id) });
    return { orderId: orderRef.id, totalPiasters };
  });
}

export function cancelOrder(caller: Caller, input: CancelOrderInput) {
  return runOp(caller, 'cancelOrder', input, async ({ tx }) => {
    const ref = db.doc(`${paths.orders(caller.tenantId)}/${input.orderId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'الطلب غير موجود');
    const order = orderSchema.parse(snap.data());
    if (order.status !== 'open')
      fail('failed-precondition', 'لا يمكن إلغاء طلب تمت محاسبته أو ملغى');

    tx.update(ref, { status: 'cancelled' });
    if (order.sessionId) {
      tx.update(db.doc(`${paths.sessions(caller.tenantId)}/${order.sessionId}`), {
        orderIds: FieldValue.arrayRemove(input.orderId),
      });
    }
    auditLog(tx, caller, {
      action: 'order.cancel',
      targetPath: ref.path,
      before: { status: 'open', totalPiasters: order.totalPiasters },
      after: { status: 'cancelled' },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}
