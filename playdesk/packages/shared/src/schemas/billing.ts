import { z } from 'zod';
import {
  businessDaySchema,
  idSchema,
  piastersSchema,
  signedPiastersSchema,
  timestampSchema,
} from './common';

export const paymentMethodSchema = z.enum(['cash', 'instapay', 'vodafone_cash', 'card']);

export const invoiceSchema = z
  .object({
    number: z.number().int().positive(),
    sessionId: idSchema.nullable(),
    orderIds: z.array(idSchema),
    timeChargePiasters: piastersSchema,
    ordersPiasters: piastersSchema,
    discountPiasters: piastersSchema,
    totalPiasters: piastersSchema,
    paymentMethod: paymentMethodSchema,
    shiftId: idSchema,
    businessDay: businessDaySchema,
    paidAt: timestampSchema,
    cashierUid: idSchema,
    /** المرحلة 5: الولاء */
    customerId: idSchema.nullable().default(null),
    pointsEarned: z.number().int().nonnegative().default(0),
    pointsRedeemed: z.number().int().nonnegative().default(0),
    /** رقم الطاولة (من الطلبات المستقلة) */
    tableNumber: z.string().nullable().default(null),
  })
  .refine((i) => i.totalPiasters === i.timeChargePiasters + i.ordersPiasters - i.discountPiasters, {
    message: 'إجمالي الفاتورة = الوقت + الطلبات − الخصم',
    path: ['totalPiasters'],
  });

export const shiftSchema = z.object({
  cashierUid: idSchema,
  openedAt: timestampSchema,
  closedAt: timestampSchema.nullable(),
  openingCashPiasters: piastersSchema,
  expectedCashPiasters: piastersSchema.nullable(),
  countedCashPiasters: piastersSchema.nullable(),
  differencePiasters: signedPiastersSchema.nullable(),
  notes: z.string(),
});

export const expenseSchema = z.object({
  category: z.string().min(1),
  amountPiasters: piastersSchema.positive(),
  note: z.string(),
  businessDay: businessDaySchema,
  createdBy: idSchema,
  createdAt: timestampSchema,
});

export const reservationStatusSchema = z.enum([
  'pending',
  'confirmed',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
]);

export const reservationSchema = z
  .object({
    deviceId: idSchema,
    customerName: z.string().min(1),
    customerPhone: z.string().min(1),
    startAt: timestampSchema,
    endAt: timestampSchema,
    status: reservationStatusSchema,
    depositPiasters: piastersSchema,
    /** المرحلة 3 */
    note: z.string().default(''),
    sessionId: idSchema.nullable().default(null),
  })
  .refine((r) => toMs(r.endAt) > toMs(r.startAt), {
    message: 'نهاية الحجز يجب أن تكون بعد بدايته',
    path: ['endAt'],
  });

export const customerSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  points: z.number().int().nonnegative(),
  totalSpentPiasters: piastersSchema,
  visits: z.number().int().nonnegative(),
  lastVisitAt: timestampSchema.nullable().default(null),
});

/** المرحلة 5: أمر طباعة حرارية — صورة 1-bit مضغوطة (صف بصف، MSB أولًا) بصيغة base64 */
export const printJobSchema = z.object({
  raster: z.string().min(1),
  widthPx: z.union([z.literal(576), z.literal(384)]),
  heightPx: z.number().int().positive().max(4000),
  status: z.enum(['pending', 'done', 'failed']),
  createdBy: idSchema,
  createdAt: timestampSchema,
  executedAt: timestampSchema.nullable(),
  error: z.string().nullable(),
  agentId: idSchema.nullable(),
});

export const counterSchema = z.object({ value: z.number().int().nonnegative() });

export const auditLogSchema = z.object({
  action: z.string().min(1),
  actorUid: idSchema,
  targetPath: z.string().min(1),
  before: z.record(z.unknown()).nullable(),
  after: z.record(z.unknown()).nullable(),
  reason: z.string().nullable(),
  at: timestampSchema,
});

function toMs(t: Date): number {
  return t.getTime();
}

export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;
export type Shift = z.infer<typeof shiftSchema>;
export type Expense = z.infer<typeof expenseSchema>;
export type ReservationStatus = z.infer<typeof reservationStatusSchema>;
export type Reservation = z.infer<typeof reservationSchema>;
export type Customer = z.infer<typeof customerSchema>;
export type PrintJob = z.infer<typeof printJobSchema>;
export type Counter = z.infer<typeof counterSchema>;
export type AuditLog = z.infer<typeof auditLogSchema>;
