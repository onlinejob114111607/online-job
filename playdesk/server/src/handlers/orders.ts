import {
  currentDeviceId,
  menuItemSchema,
  orderSchema,
  orderTotal,
  stockItemSchema,
  type AddOrderInput,
  type CancelOrderInput,
} from '@playdesk/shared';
import type { Caller } from '../lib/caller';
import { getParsed, insert, isUuid, update, type Row, type Sql } from '../lib/db';
import { fail } from '../lib/errors';
import { assertCanOperate, auditLog, runOp } from '../lib/tx';
import { isUnpaid, loadDevice, loadSession } from './sessions';

/** قراءة عدة صفوف من محل بالمعرّفات (المعرّفات غير الصالحة تُتجاهل). */
export async function getMany(
  tx: Sql,
  table: string,
  tenantId: string,
  ids: string[],
): Promise<Map<string, Row>> {
  const valid = [...new Set(ids.filter(isUuid))];
  if (!valid.length) return new Map();
  const rows =
    await tx`select * from ${tx(table)} where tenant_id = ${tenantId} and id in ${tx(valid)}`;
  return new Map(rows.map((r) => [String(r.id), r as Row]));
}

/** إضافة طلب كافيه لجلسة أو كطلب مستقل. الأسعار تُقرأ من المنيو على السيرفر. */
export function addOrder(
  caller: Caller,
  input: Omit<AddOrderInput, 'tableNumber'> & { tableNumber?: string | null },
) {
  return runOp(caller, 'addOrder', input, async ({ tx, at, tenant }) => {
    assertCanOperate(tenant);

    if (input.sessionId) {
      const { session, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
      const { device } = await loadDevice(tx, caller.tenantId, currentDeviceId(timeline));
      if (!isUnpaid(session, device, input.sessionId)) {
        fail('failed-precondition', 'لا يمكن إضافة طلب لجلسة مدفوعة أو ملغاة');
      }
    }

    const rows = await getMany(
      tx,
      'menu_items',
      caller.tenantId,
      input.items.map((l) => l.itemId),
    );
    const menu = input.items.map((line) => {
      const row = rows.get(line.itemId);
      if (!row) fail('not-found', 'صنف غير موجود في المنيو');
      const item = menuItemSchema.parse(row);
      if (!item.active) fail('failed-precondition', `الصنف "${item.name}" غير متاح`);
      return { line, item };
    });

    // المخزون (المرحلة 3): تكلفة الوحدة من صنف المخزون المرتبط
    const stockRows = await getMany(
      tx,
      'stock_items',
      caller.tenantId,
      menu.map((m) => m.item.stockItemId).filter((id): id is string => !!id),
    );
    const stockCost = new Map<string, number>();
    for (const [id, r] of stockRows) stockCost.set(id, stockItemSchema.parse(r).costPiasters);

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

    const row = await insert(tx, 'orders', {
      tenantId: caller.tenantId,
      sessionId: input.sessionId,
      items,
      totalPiasters,
      status: 'open',
      createdBy: caller.uid,
      createdAt: new Date(at),
      invoiceId: null,
      businessDay: null,
      tableNumber: input.sessionId ? null : (input.tableNumber ?? null),
    });
    const orderId = String(row.id);
    await applyStock(tx, caller.tenantId, items, -1);
    if (input.sessionId) {
      await tx`update sessions set order_ids = order_ids || to_jsonb(${orderId}::text)
               where tenant_id = ${caller.tenantId} and id = ${input.sessionId}`;
    }
    return { orderId, totalPiasters };
  });
}

export function cancelOrder(caller: Caller, input: CancelOrderInput) {
  return runOp(caller, 'cancelOrder', input, async ({ tx }) => {
    const order = await getParsed(tx, 'orders', caller.tenantId, input.orderId, orderSchema);
    if (!order) fail('not-found', 'الطلب غير موجود');
    if (order.status !== 'open')
      fail('failed-precondition', 'لا يمكن إلغاء طلب تمت محاسبته أو ملغى');

    await update(tx, 'orders', caller.tenantId, input.orderId, { status: 'cancelled' });
    await applyStock(tx, caller.tenantId, order.items, +1);
    if (order.sessionId) {
      await tx`update sessions set order_ids = order_ids - ${input.orderId}::text
               where tenant_id = ${caller.tenantId} and id = ${order.sessionId}`;
    }
    await auditLog(tx, caller, {
      action: 'order.cancel',
      targetPath: `orders/${input.orderId}`,
      before: { status: 'open', totalPiasters: order.totalPiasters },
      after: { status: 'cancelled' },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}

/** خصم (-1) أو استرجاع (+1) كميات المخزون لأسطر الطلب. يُسمح بالسالب (لا نوقف البيع). */
async function applyStock(
  tx: Sql,
  tenantId: string,
  lines: ReadonlyArray<{ qty: number; stockItemId: string | null; stockQty: number }>,
  sign: 1 | -1,
): Promise<void> {
  const deltas = new Map<string, number>();
  for (const l of lines) {
    if (!l.stockItemId || l.stockQty <= 0) continue;
    deltas.set(l.stockItemId, (deltas.get(l.stockItemId) ?? 0) + sign * l.qty * l.stockQty);
  }
  for (const [id, delta] of deltas) {
    await tx`update stock_items set qty = qty + ${delta} where tenant_id = ${tenantId} and id = ${id}`;
  }
}
