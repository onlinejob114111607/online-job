import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Transaction,
} from 'firebase-admin/firestore';
import {
  currentDeviceId,
  menuItemSchema,
  orderSchema,
  orderTotal,
  paths,
  stockItemSchema,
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
    const menu = input.items.map((line, i) => {
      const snap = snaps[i];
      if (!snap?.exists) fail('not-found', 'صنف غير موجود في المنيو');
      const item = menuItemSchema.parse(snap.data());
      if (!item.active) fail('failed-precondition', `الصنف "${item.name}" غير متاح`);
      return { line, item };
    });

    // المخزون (المرحلة 3): تكلفة الوحدة من صنف المخزون المرتبط، والخصم بعد القراءة
    const stockIds = [
      ...new Set(menu.map((m) => m.item.stockItemId).filter((id): id is string => !!id)),
    ];
    const stockSnaps = stockIds.length
      ? await tx.getAll(
          ...stockIds.map((id) => db.doc(`${paths.stockItems(caller.tenantId)}/${id}`)),
        )
      : [];
    const stockCost = new Map<string, number>();
    stockSnaps.forEach((s) => {
      if (s.exists) stockCost.set(s.id, stockItemSchema.parse(s.data()).costPiasters);
    });

    const items = menu.map(({ line, item }) => {
      const linked = item.stockItemId && stockCost.has(item.stockItemId) ? item.stockItemId : null;
      const stockQty = linked ? item.stockQtyPerUnit : 0;
      return {
        itemId: line.itemId,
        name: item.name,
        qty: line.qty,
        unitPricePiasters: item.pricePiasters,
        stockItemId: linked,
        stockQty,
        unitCostPiasters: linked ? Math.round((stockCost.get(linked) ?? 0) * stockQty) : 0,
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
      invoiceId: null,
      businessDay: null,
    });
    applyStock(caller.tenantId, tx, items, -1);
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
    applyStock(caller.tenantId, tx, order.items, +1);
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

/** خصم (-1) أو استرجاع (+1) كميات المخزون لأسطر الطلب. يُسمح بالسالب (لا نوقف البيع). */
function applyStock(
  tenantId: string,
  tx: Transaction,
  lines: ReadonlyArray<{ qty: number; stockItemId: string | null; stockQty: number }>,
  sign: 1 | -1,
): void {
  const deltas = new Map<string, number>();
  for (const l of lines) {
    if (!l.stockItemId || l.stockQty <= 0) continue;
    deltas.set(l.stockItemId, (deltas.get(l.stockItemId) ?? 0) + sign * l.qty * l.stockQty);
  }
  for (const [id, delta] of deltas) {
    tx.update(db.doc(`${paths.stockItems(tenantId)}/${id}`), { qty: FieldValue.increment(delta) });
  }
}
