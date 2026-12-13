import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  businessDayOf,
  expenseSchema,
  paths,
  stockItemSchema,
  type AdjustStockInput,
  type DeleteExpenseInput,
  type addExpenseInput,
  type saveStockItemInput,
} from '@playdesk/shared';
import type { z } from 'zod';
import { db } from '../lib/admin';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { requireFeature, tenantPlan } from '../lib/plan';
import { assertCanOperate, auditLog, getTenant, runOp } from '../lib/tx';

/** إنشاء/تعديل صنف مخزون (الكمية لا تُعدّل هنا إلا كقيمة افتتاحية — التعديل عبر adjustStock). */
export function saveStockItem(caller: Caller, input: z.output<typeof saveStockItemInput>) {
  return runOp(caller, 'saveStockItem', input, async ({ tx }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);
    requireFeature(await tenantPlan(tx, tenant), 'inventory');

    const col = db.collection(paths.stockItems(caller.tenantId));
    const meta = {
      name: input.name,
      unit: input.unit,
      lowStockThreshold: input.lowStockThreshold,
      costPiasters: input.costPiasters,
    };
    if (input.id) {
      const ref = col.doc(input.id);
      const snap = await tx.get(ref);
      if (!snap.exists) fail('not-found', 'صنف المخزون غير موجود');
      const before = stockItemSchema.parse(snap.data());
      tx.update(ref, meta);
      if (before.costPiasters !== input.costPiasters) {
        auditLog(tx, caller, {
          action: 'stock.cost',
          targetPath: ref.path,
          before: { costPiasters: before.costPiasters },
          after: { costPiasters: input.costPiasters },
        });
      }
      return { stockItemId: ref.id };
    }
    const ref = col.doc();
    tx.create(ref, { ...meta, qty: input.initialQty });
    return { stockItemId: ref.id };
  });
}

/** توريد أو تسوية كمية مع سبب يُسجَّل في سجل التدقيق. */
export function adjustStock(caller: Caller, input: AdjustStockInput) {
  return runOp(caller, 'adjustStock', input, async ({ tx }) => {
    const ref = db.doc(`${paths.stockItems(caller.tenantId)}/${input.stockItemId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'صنف المخزون غير موجود');
    const item = stockItemSchema.parse(snap.data());
    const qty = Math.round((item.qty + input.delta) * 1000) / 1000;
    tx.update(ref, { qty: FieldValue.increment(input.delta) });
    auditLog(tx, caller, {
      action: input.delta > 0 ? 'stock.restock' : 'stock.adjust',
      targetPath: ref.path,
      before: { qty: item.qty },
      after: { qty },
      reason: input.reason,
    });
    return { qty };
  });
}

export function addExpense(caller: Caller, input: z.output<typeof addExpenseInput>) {
  return runOp(caller, 'addExpense', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    const ref = db.collection(paths.expenses(caller.tenantId)).doc();
    tx.create(ref, {
      category: input.category,
      amountPiasters: input.amountPiasters,
      note: input.note,
      businessDay: businessDayOf(
        at,
        tenant.settings.businessDayStartHour,
        tenant.settings.timezone,
      ),
      createdBy: caller.uid,
      createdAt: Timestamp.fromMillis(at),
    });
    return { expenseId: ref.id };
  });
}

/** حذف مصروف (للمالك فقط) مع حفظ نسخته في سجل التدقيق. */
export function deleteExpense(caller: Caller, input: DeleteExpenseInput) {
  return runOp(caller, 'deleteExpense', input, async ({ tx }) => {
    const ref = db.doc(`${paths.expenses(caller.tenantId)}/${input.expenseId}`);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('not-found', 'المصروف غير موجود');
    const e = expenseSchema.parse(snap.data());
    tx.delete(ref);
    auditLog(tx, caller, {
      action: 'expense.delete',
      targetPath: ref.path,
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
