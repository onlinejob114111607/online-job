import { z } from 'zod';
import { idSchema, piastersSchema, timestampSchema } from './common';

export const menuCategorySchema = z.object({
  name: z.string().min(1),
  sortOrder: z.number().int(),
});

export const menuItemSchema = z.object({
  name: z.string().min(1),
  categoryId: idSchema,
  pricePiasters: piastersSchema,
  active: z.boolean(),
  stockItemId: idSchema.nullable(),
  stockQtyPerUnit: z.number().nonnegative(),
});

export const stockUnitSchema = z.enum(['piece', 'kg', 'liter']);

export const stockItemSchema = z.object({
  name: z.string().min(1),
  unit: stockUnitSchema,
  qty: z.number(),
  lowStockThreshold: z.number().nonnegative(),
  costPiasters: piastersSchema,
});

export const orderLineSchema = z.object({
  itemId: idSchema,
  name: z.string().min(1),
  qty: z.number().int().positive(),
  unitPricePiasters: piastersSchema,
});

export const orderStatusSchema = z.enum(['open', 'billed', 'cancelled']);

export const orderSchema = z
  .object({
    sessionId: idSchema.nullable(),
    items: z.array(orderLineSchema).min(1),
    totalPiasters: piastersSchema,
    status: orderStatusSchema,
    createdBy: idSchema,
    createdAt: timestampSchema,
  })
  .refine((o) => o.totalPiasters === orderTotal(o.items), {
    message: 'إجمالي الطلب لا يطابق مجموع الأصناف',
    path: ['totalPiasters'],
  });

export function orderTotal(
  items: ReadonlyArray<{ qty: number; unitPricePiasters: number }>,
): number {
  return items.reduce((sum, l) => sum + l.qty * l.unitPricePiasters, 0);
}

export type MenuCategory = z.infer<typeof menuCategorySchema>;
export type MenuItem = z.infer<typeof menuItemSchema>;
export type StockUnit = z.infer<typeof stockUnitSchema>;
export type StockItem = z.infer<typeof stockItemSchema>;
export type OrderLine = z.infer<typeof orderLineSchema>;
export type OrderStatus = z.infer<typeof orderStatusSchema>;
export type Order = z.infer<typeof orderSchema>;
