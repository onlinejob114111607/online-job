import {
  businessDayOf,
  expenseSchema,
  stockItemSchema,
  type AdjustStockInput,
  type DeleteExpenseInput,
  type DeleteStockItemInput,
  type addExpenseInput,
  type saveStockItemInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import type { Caller } from '../lib/caller';
import { getParsed, insert, update } from '../lib/db';
import { fail } from '../lib/errors';
import { requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, runOp } from '../lib/tx';

/** إنشاء/تعديل صنف مخزون (الكمية لا تُعدّل هنا إلا كقيمة افتتاحية — التعديل عبر adjustStock). */
export function saveStockItem(caller: Caller, input: z.output<typeof saveStockItemInput>) {
  return runOp(caller, 'saveStockItem', input, async ({ tx, tenant }) => {
    assertCanOperate(tenant);
    requireFeature(await tenantPlan(tx, tenant), 'inventory');

    const meta = {
      name: input.name,
      unit: input.unit,
      lowStockThreshold: input.lowStockThreshold,
      costPiasters: input.costPiasters,
    };
    if (input.id) {
      const before = await getParsed(tx, 'stock_items', caller.tenantId, input.id, stockItemSchema);
      if (!before) fail('not-found', 'صنف المخزون غير موجود');
      await update(tx, 'stock_items', caller.tenantId, input.id, meta);
      if (before.costPiasters !== input.costPiasters) {
        await auditLog(tx, caller, {
          action: 'stock.cost',
          targetPath: `stock_items/${input.id}`,
          before: { costPiasters: before.costPiasters },
          after: { costPiasters: input.costPiasters },
        });
      }
      return { stockItemId: input.id };
    }
    const row = await insert(tx, 'stock_items', {
      tenantId: caller.tenantId,
      ...meta,
      qty: input.initialQty,
    });
    return { stockItemId: String(row.id) };
  });
}

/** توريد أو تسوية كمية مع سبب يُسجَّل في سجل التدقيق. */
export function adjustStock(caller: Caller, input: AdjustStockInput) {
  return runOp(caller, 'adjustStock', input, async ({ tx }) => {
    const item = await getParsed(
      tx,
      'stock_items',
      caller.tenantId,
      input.stockItemId,
      stockItemSchema,
    );
    if (!item) fail('not-found', 'صنف المخزون غير موجود');
    const qty = Math.round((item.qty + input.delta) * 1000) / 1000;
    await tx`update stock_items set qty = qty + ${input.delta}
             where tenant_id = ${caller.tenantId} and id = ${input.stockItemId}`;
    await auditLog(tx, caller, {
      action: input.delta > 0 ? 'stock.restock' : 'stock.adjust',
      targetPath: `stock_items/${input.stockItemId}`,
      before: { qty: item.qty },
      after: { qty },
      reason: input.reason,
    });
    return { qty };
  });
}

/** حذف صنف مخزون: المنيو المرتبط به يُفصل تلقائيًا (on delete set null)، والطلبات القديمة تحتفظ بلقطتها. */
export function deleteStockItem(caller: Caller, input: DeleteStockItemInput) {
  return runOp(caller, 'deleteStockItem', input, async ({ tx }) => {
    const item = await getParsed(
      tx,
      'stock_items',
      caller.tenantId,
      input.stockItemId,
      stockItemSchema,
    );
    if (!item) fail('not-found', 'صنف المخزون غير موجود');
    await tx`update menu_items set stock_qty_per_unit = 0
             where tenant_id = ${caller.tenantId} and stock_item_id = ${input.stockItemId}`;
    await tx`delete from stock_items where tenant_id = ${caller.tenantId} and id = ${input.stockItemId}`;
    await auditLog(tx, caller, {
      action: 'stock.delete',
      targetPath: `stock_items/${input.stockItemId}`,
      before: { name: item.name, qty: item.qty },
      after: null,
    });
    return { ok: true as const };
  });
}

export function addExpense(caller: Caller, input: z.output<typeof addExpenseInput>) {
  return runOp(caller, 'addExpense', input, async ({ tx, at, tenant }) => {
    const row = await insert(tx, 'expenses', {
      tenantId: caller.tenantId,
      category: input.category,
      amountPiasters: input.amountPiasters,
      note: input.note,
      businessDay: businessDayOf(
        at,
        tenant.settings.businessDayStartHour,
        tenant.settings.timezone,
      ),
      createdBy: caller.uid,
      createdAt: new Date(at),
    });
    return { expenseId: String(row.id) };
  });
}

/** حذف مصروف (للمالك فقط) مع حفظ نسخته في سجل التدقيق. */
export function deleteExpense(caller: Caller, input: DeleteExpenseInput) {
  return runOp(caller, 'deleteExpense', input, async ({ tx }) => {
    const e = await getParsed(tx, 'expenses', caller.tenantId, input.expenseId, expenseSchema);
    if (!e) fail('not-found', 'المصروف غير موجود');
    await tx`delete from expenses where tenant_id = ${caller.tenantId} and id = ${input.expenseId}`;
    await auditLog(tx, caller, {
      action: 'expense.delete',
      targetPath: `expenses/${input.expenseId}`,
      before: {
        category: e.category,
        amountPiasters: e.amountPiasters,
        businessDay: e.businessDay,
      },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}
