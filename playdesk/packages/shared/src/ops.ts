import { z } from 'zod';
import { playModeSchema } from './schemas/devices';
import { sessionModeSchema } from './schemas/sessions';
import { paymentMethodSchema } from './schemas/billing';
import { stockUnitSchema } from './schemas/cafe';
import { deviceControllerSchema } from './schemas/devices';
import { deviceCommandActionSchema } from './schemas/smart';
import { roleSchema, staffScreenSchema } from './schemas/platform';
import { billingRoundingSchema, subscriptionStatusSchema } from './schemas/tenant';
import { billingPeriodSchema, transferMethodSchema } from './schemas/payments';
import { idSchema, piastersSchema } from './schemas/common';

/**
 * مدخلات الـ Callable Functions، مشتركة بين الواجهة والـ Functions.
 *
 * كل عملية تقبل:
 * - opId: معرّف فريد للعملية (UUID) يجعل إعادة الإرسال آمنة (Idempotency).
 * - at: الطابع الزمني المحلي (ms) للعمليات التي حُفظت في طابور عدم الاتصال (القسم 12).
 *   يقبله السيرفر فقط ضمن نافذة زمنية محددة، وإلا يستخدم وقت السيرفر.
 */
const opMeta = {
  opId: z.string().min(8).max(64),
  at: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((v) => v ?? undefined),
};

/** أقصى عمر للعملية المؤجلة التي يُقبل طابعها المحلي. */
export const MAX_QUEUED_OP_AGE_MS = 24 * 60 * 60 * 1000;
/** هامش انحراف ساعة جهاز الكاشير المسموح به للمستقبل. */
export const MAX_CLOCK_SKEW_MS = 2 * 60 * 1000;

export const registerTenantInput = z.object({
  tenantName: z.string().trim().min(2).max(80),
  ownerName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(6).max(20),
  address: z.string().trim().max(200).nullish(),
  deviceTypes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        rates: z.object({ single: piastersSchema, multi: piastersSchema }),
        count: z.number().int().min(0).max(50),
      }),
    )
    .min(1)
    .max(10),
});

export const createStaffInput = z.object({
  displayName: z.string().trim().min(2).max(80),
  email: z.string().trim().email(),
  password: z.string().min(6).max(100),
  role: roleSchema.exclude(['super_admin', 'owner']),
  /** الشاشات المسموحة؛ إن وُجدت يُشتق الدور منها */
  permissions: z.array(staffScreenSchema).min(1).max(20).optional(),
});

export const updateStaffInput = z.object({
  uid: idSchema,
  permissions: z.array(staffScreenSchema).min(1).max(20),
  active: z.boolean(),
});

export const openShiftInput = z.object({
  ...opMeta,
  openingCashPiasters: piastersSchema,
});

export const closeShiftInput = z.object({
  ...opMeta,
  shiftId: idSchema,
  countedCashPiasters: piastersSchema,
  notes: z.string().max(500).default(''),
});

export const startSessionInput = z
  .object({
    ...opMeta,
    deviceId: idSchema,
    shiftId: idSchema,
    playMode: playModeSchema,
    mode: sessionModeSchema,
    plannedMinutes: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .nullable(),
    /** بدء الجلسة من حجز VIP (Check-in) */
    reservationId: idSchema.nullish().transform((v) => v ?? null),
  })
  .refine((v) => (v.mode === 'fixed') === (v.plannedMinutes !== null), {
    message: 'plannedMinutes مطلوب في الوقت المحدد فقط',
    path: ['plannedMinutes'],
  });

export const sessionRefInput = z.object({ ...opMeta, sessionId: idSchema });

export const transferSessionInput = z.object({
  ...opMeta,
  sessionId: idSchema,
  toDeviceId: idSchema,
  playMode: playModeSchema,
});

export const extendSessionInput = z.object({
  ...opMeta,
  sessionId: idSchema,
  addMinutes: z
    .number()
    .int()
    .min(1)
    .max(12 * 60),
});

export const cancelSessionInput = z.object({
  ...opMeta,
  sessionId: idSchema,
  reason: z.string().trim().min(3).max(300),
});

export const addOrderInput = z.object({
  ...opMeta,
  sessionId: idSchema.nullable(),
  /** رقم الطاولة للطلب المستقل فقط (يُتجاهل مع الجلسة) */
  tableNumber: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((v) => (v ? v : null)),
  items: z
    .array(z.object({ itemId: idSchema, qty: z.number().int().min(1).max(100) }))
    .min(1)
    .max(50),
});

export const cancelOrderInput = z.object({
  ...opMeta,
  orderId: idSchema,
  reason: z.string().trim().min(3).max(300),
});

export const payInput = z
  .object({
    ...opMeta,
    shiftId: idSchema,
    sessionId: idSchema.nullable(),
    /** للطلبات المستقلة (بدون جهاز) */
    orderIds: z.array(idSchema).max(50).default([]),
    discountPiasters: piastersSchema.default(0),
    paymentMethod: paymentMethodSchema,
    /** المرحلة 5 (الولاء): العميل بالهاتف، وعدد الساعات المجانية المستبدلة */
    customer: z
      .object({
        phone: z.string().trim().min(8).max(20),
        name: z.string().trim().max(60).default(''),
      })
      .nullish()
      .transform((v) => v ?? null),
    redeemHours: z.number().int().min(0).max(24).default(0),
  })
  .refine((v) => v.sessionId !== null || v.orderIds.length > 0, {
    message: 'لا يوجد ما يُدفع',
  });

export const updateSettingsInput = z.object({
  billingRounding: billingRoundingSchema,
  minimumChargeMinutes: z.number().int().min(0).max(180),
  businessDayStartHour: z.number().int().min(0).max(23),
  warningBeforeEndMinutes: z.number().int().min(0).max(60),
  receiptFooter: z.string().max(300),
  loyalty: z
    .object({
      piastersPerPoint: z.number().int().min(100).max(1_000_000),
      pointsPerFreeHour: z.number().int().min(1).max(100_000),
    })
    .optional(),
  printer: z
    .object({
      host: z
        .string()
        .trim()
        .regex(/^[a-zA-Z0-9.-]+$/),
      port: z.number().int().min(1).max(65535),
      widthPx: z.union([z.literal(576), z.literal(384)]),
    })
    .nullable()
    .optional(),
});

// ---------- المرحلة 2: الباقات والاشتراكات ----------

export const createDeviceInput = z.object({
  label: z.string().trim().min(1).max(40),
  typeId: idSchema,
});

export const submitPaymentRequestInput = z.object({
  planId: idSchema,
  period: billingPeriodSchema,
  method: transferMethodSchema.exclude(['paymob']),
  reference: z.string().trim().max(100).default(''),
  proofPath: z.string().max(300).nullable(),
});

export const adminReviewPaymentInput = z.object({
  tenantId: idSchema,
  requestId: idSchema,
  approve: z.boolean(),
  note: z.string().trim().max(300).nullish(),
});

export const adminSetSubscriptionInput = z.object({
  tenantId: idSchema,
  status: subscriptionStatusSchema.optional(),
  planId: idSchema.optional(),
  period: billingPeriodSchema.optional(),
  /** نهاية الفترة الجديدة (ms) */
  currentPeriodEnd: z.number().int().positive().optional(),
});

// ---------- المرحلة 3: التشغيل المتقدم ----------

export const saveStockItemInput = z.object({
  ...opMeta,
  /** فارغ = صنف جديد */
  id: idSchema.nullish().transform((v) => v ?? null),
  name: z.string().trim().min(1).max(60),
  unit: stockUnitSchema,
  lowStockThreshold: z.number().nonnegative().max(1_000_000),
  costPiasters: piastersSchema,
  /** الكمية الافتتاحية (للصنف الجديد فقط) */
  initialQty: z.number().nonnegative().max(1_000_000).default(0),
});

export const adjustStockInput = z.object({
  ...opMeta,
  stockItemId: idSchema,
  /** موجب = توريد، سالب = هالك/تسوية */
  delta: z
    .number()
    .finite()
    .refine((v) => v !== 0, 'الكمية لا يمكن أن تكون صفرًا'),
  reason: z.string().trim().min(3).max(300),
});

export const saveReservationInput = z
  .object({
    ...opMeta,
    id: idSchema.nullish().transform((v) => v ?? null),
    deviceId: idSchema,
    customerName: z.string().trim().min(2).max(80),
    customerPhone: z.string().trim().min(6).max(20),
    startAt: z.number().int().positive(),
    endAt: z.number().int().positive(),
    depositPiasters: piastersSchema.default(0),
    note: z.string().trim().max(300).default(''),
  })
  .refine((v) => v.endAt > v.startAt, { message: 'نهاية الحجز قبل بدايته', path: ['endAt'] })
  .refine((v) => v.endAt - v.startAt <= 24 * 60 * 60 * 1000, {
    message: 'مدة الحجز أطول من 24 ساعة',
    path: ['endAt'],
  });

export const setReservationStatusInput = z.object({
  ...opMeta,
  reservationId: idSchema,
  status: z.enum(['confirmed', 'cancelled', 'no_show']),
  reason: z.string().trim().max(300).nullish(),
});

export const addExpenseInput = z.object({
  ...opMeta,
  category: z.string().trim().min(1).max(40),
  amountPiasters: piastersSchema.refine((v) => v > 0, 'المبلغ يجب أن يكون أكبر من صفر'),
  note: z.string().trim().max(300).default(''),
});

export const deleteStockItemInput = z.object({
  ...opMeta,
  stockItemId: idSchema,
});

export const adminDeleteTenantInput = z.object({
  tenantId: idSchema,
  confirmName: z.string().trim().min(1).max(200),
});

export const deleteExpenseInput = z.object({
  ...opMeta,
  expenseId: idSchema,
  reason: z.string().trim().min(3).max(300),
});

// ---------- المرحلة 4: التحكم الذكي ----------

export const setDeviceControllerInput = z.object({
  deviceId: idSchema,
  controller: deviceControllerSchema
    .extend({
      host: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[a-zA-Z0-9.-]+$/, 'عنوان غير صالح'),
    })
    .nullable(),
});

export const testDeviceInput = z.object({
  deviceId: idSchema,
  action: deviceCommandActionSchema,
});

export const createPairingCodeInput = z.object({ name: z.string().trim().min(2).max(60) });

export const pairAgentInput = z.object({
  code: z.string().regex(/^\d{6}$/, 'الكود 6 أرقام'),
  version: z.string().max(20).default('0.0.0'),
});

export const removeAgentInput = z.object({ agentId: idSchema });

// ===== المرحلة 5 — النمو =====

export const createPrintJobInput = z.object({
  ...opMeta,
  rasterBase64: z.string().min(4).max(700_000),
  widthPx: z.union([z.literal(576), z.literal(384)]),
  heightPx: z.number().int().min(1).max(4000),
});

export const createBranchInput = z.object({
  ...opMeta,
  name: z.string().trim().min(2).max(60),
  address: z
    .string()
    .trim()
    .max(200)
    .nullish()
    .transform((v) => v ?? null),
});

export const switchBranchInput = z.object({ tenantId: idSchema });
export const listBranchesInput = z.object({}).passthrough();

export const createPaymobCheckoutInput = z.object({
  planId: idSchema,
  period: billingPeriodSchema,
});

export type CreatePrintJobInput = z.input<typeof createPrintJobInput>;
export type CreateBranchInput = z.input<typeof createBranchInput>;
export type SwitchBranchInput = z.infer<typeof switchBranchInput>;
export type CreatePaymobCheckoutInput = z.infer<typeof createPaymobCheckoutInput>;
export type RemoveAgentInput = z.infer<typeof removeAgentInput>;

export type SetDeviceControllerInput = z.infer<typeof setDeviceControllerInput>;
export type TestDeviceInput = z.infer<typeof testDeviceInput>;
export type CreatePairingCodeInput = z.infer<typeof createPairingCodeInput>;
export type PairAgentInput = z.input<typeof pairAgentInput>;

export type SaveStockItemInput = z.input<typeof saveStockItemInput>;
export type AdjustStockInput = z.infer<typeof adjustStockInput>;
export type SaveReservationInput = z.input<typeof saveReservationInput>;
export type SetReservationStatusInput = z.infer<typeof setReservationStatusInput>;
export type AddExpenseInput = z.input<typeof addExpenseInput>;
export type DeleteExpenseInput = z.infer<typeof deleteExpenseInput>;
export type UpdateStaffInput = z.infer<typeof updateStaffInput>;
export type DeleteStockItemInput = z.infer<typeof deleteStockItemInput>;
export type AdminDeleteTenantInput = z.infer<typeof adminDeleteTenantInput>;

export type CreateDeviceInput = z.infer<typeof createDeviceInput>;
export type SubmitPaymentRequestInput = z.input<typeof submitPaymentRequestInput>;
export type AdminReviewPaymentInput = z.infer<typeof adminReviewPaymentInput>;
export type AdminSetSubscriptionInput = z.infer<typeof adminSetSubscriptionInput>;

export type RegisterTenantInput = z.infer<typeof registerTenantInput>;
export type CreateStaffInput = z.infer<typeof createStaffInput>;
export type OpenShiftInput = z.infer<typeof openShiftInput>;
export type CloseShiftInput = z.input<typeof closeShiftInput>;
export type StartSessionInput = z.input<typeof startSessionInput>;
export type StartSessionParams = z.output<typeof startSessionInput>;
export type SessionRefInput = z.infer<typeof sessionRefInput>;
export type TransferSessionInput = z.infer<typeof transferSessionInput>;
export type ExtendSessionInput = z.infer<typeof extendSessionInput>;
export type CancelSessionInput = z.infer<typeof cancelSessionInput>;
export type AddOrderInput = z.infer<typeof addOrderInput>;
export type CancelOrderInput = z.infer<typeof cancelOrderInput>;
export type PayInput = z.input<typeof payInput>;

/** أسماء الـ Callables وأنواع مدخلاتها. */
export interface CallableInputs {
  registerTenant: RegisterTenantInput;
  createStaff: CreateStaffInput;
  updateStaff: UpdateStaffInput;
  deleteStockItem: DeleteStockItemInput;
  adminDeleteTenant: AdminDeleteTenantInput;
  openShift: OpenShiftInput;
  closeShift: CloseShiftInput;
  startSession: StartSessionInput;
  pauseSession: SessionRefInput;
  resumeSession: SessionRefInput;
  transferSession: TransferSessionInput;
  extendSession: ExtendSessionInput;
  endSession: SessionRefInput;
  cancelSession: CancelSessionInput;
  addOrder: AddOrderInput;
  cancelOrder: CancelOrderInput;
  pay: PayInput;
  createDevice: CreateDeviceInput;
  submitPaymentRequest: SubmitPaymentRequestInput;
  adminReviewPayment: AdminReviewPaymentInput;
  adminSetSubscription: AdminSetSubscriptionInput;
  saveStockItem: SaveStockItemInput;
  adjustStock: AdjustStockInput;
  saveReservation: SaveReservationInput;
  setReservationStatus: SetReservationStatusInput;
  addExpense: AddExpenseInput;
  deleteExpense: DeleteExpenseInput;
  setDeviceController: SetDeviceControllerInput;
  testDevice: TestDeviceInput;
  createPairingCode: CreatePairingCodeInput;
  pairAgent: PairAgentInput;
  removeAgent: RemoveAgentInput;
  createPrintJob: CreatePrintJobInput;
  createBranch: CreateBranchInput;
  switchBranch: SwitchBranchInput;
  listBranches: Record<string, never>;
  createPaymobCheckout: CreatePaymobCheckoutInput;
}

export interface CallableOutputs {
  registerTenant: { tenantId: string };
  createStaff: { uid: string };
  updateStaff: { ok: true };
  deleteStockItem: { ok: true };
  adminDeleteTenant: { tenants: number; users: number };
  openShift: { shiftId: string };
  closeShift: { expectedCashPiasters: number; differencePiasters: number };
  startSession: { sessionId: string };
  pauseSession: { ok: true };
  resumeSession: { ok: true };
  transferSession: { ok: true };
  extendSession: { ok: true };
  endSession: { timeChargePiasters: number };
  cancelSession: { ok: true };
  addOrder: { orderId: string; totalPiasters: number };
  cancelOrder: { ok: true };
  pay: { invoiceId: string; number: number; totalPiasters: number };
  createDevice: { deviceId: string };
  submitPaymentRequest: { requestId: string };
  adminReviewPayment: { ok: true };
  adminSetSubscription: { ok: true };
  saveStockItem: { stockItemId: string };
  adjustStock: { qty: number };
  saveReservation: { reservationId: string };
  setReservationStatus: { ok: true };
  addExpense: { expenseId: string };
  deleteExpense: { ok: true };
  setDeviceController: { ok: true };
  testDevice: { commandId: string };
  createPairingCode: { code: string; expiresAt: number };
  /** الوكيل يحصل على حساب دخول خاص به (دور agent) يسجّل به في Supabase Auth */
  pairAgent: { tenantId: string; agentId: string; email: string; password: string };
  removeAgent: { ok: true };
  createPrintJob: { printJobId: string };
  createBranch: { tenantId: string };
  switchBranch: { tenantId: string };
  listBranches: { branches: Array<{ tenantId: string; name: string; isMain: boolean }> };
  createPaymobCheckout: { requestId: string; checkoutUrl: string };
}

export type CallableName = keyof CallableInputs;

/** العمليات التي يمكن تأجيلها في طابور عدم الاتصال. */
export const QUEUEABLE_OPS = [
  'startSession',
  'pauseSession',
  'resumeSession',
  'transferSession',
  'extendSession',
  'endSession',
  'addOrder',
] as const satisfies ReadonlyArray<CallableName>;

export type QueueableOp = (typeof QUEUEABLE_OPS)[number];

export function isQueueable(name: CallableName): name is QueueableOp {
  return (QUEUEABLE_OPS as ReadonlyArray<string>).includes(name);
}

/**
 * يحدد الطابع الزمني المعتمد للعملية: الطابع المحلي إن كان ضمن النافذة المسموحة، وإلا وقت السيرفر.
 */
export function resolveOpTime(clientAt: number | undefined, serverNow: number): number {
  if (clientAt === undefined) return serverNow;
  if (clientAt > serverNow + MAX_CLOCK_SKEW_MS) return serverNow;
  if (clientAt < serverNow - MAX_QUEUED_OP_AGE_MS) return serverNow;
  return Math.min(clientAt, serverNow);
}
