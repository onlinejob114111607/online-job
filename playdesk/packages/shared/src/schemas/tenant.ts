import { z } from 'zod';
import { clockTimeSchema, idSchema, timestampSchema } from './common';
import { billingPeriodSchema } from './payments';

export const billingRoundingSchema = z.enum(['minute', '5min', '15min']);

export const tenantSettingsSchema = z.object({
  currency: z.literal('EGP'),
  timezone: z.string().min(1),
  businessDayStartHour: z.number().int().min(0).max(23),
  openingHours: z.object({ open: clockTimeSchema, close: clockTimeSchema }),
  billingRounding: billingRoundingSchema,
  minimumChargeMinutes: z.number().int().nonnegative(),
  warningBeforeEndMinutes: z.number().int().nonnegative(),
  receiptFooter: z.string(),
  /** المرحلة 5: الولاء — نقطة لكل piastersPerPoint مدفوعة، و pointsPerFreeHour نقطة = ساعة مجانية */
  loyalty: z
    .object({
      piastersPerPoint: z.number().int().positive(),
      pointsPerFreeHour: z.number().int().positive(),
    })
    .default({ piastersPerPoint: 1000, pointsPerFreeHour: 100 }),
  /** المرحلة 5: الطابعة الحرارية على الشبكة (ESC/POS عبر الوكيل المحلي) */
  printer: z
    .object({
      host: z.string().min(1),
      port: z.number().int().min(1).max(65535),
      widthPx: z.union([z.literal(576), z.literal(384)]),
    })
    .nullable()
    .default(null),
});

export const subscriptionStatusSchema = z.enum([
  'trial',
  'active',
  'past_due',
  'suspended',
  'cancelled',
]);

export const subscriptionSchema = z.object({
  planId: idSchema,
  status: subscriptionStatusSchema,
  trialEndsAt: timestampSchema.nullable(),
  currentPeriodEnd: timestampSchema,
  graceDays: z.number().int().nonnegative(),
  /** فترة الفوترة الحالية (لحساب MRR) */
  period: billingPeriodSchema.default('monthly'),
});

export const tenantSchema = z.object({
  name: z.string().min(1),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  logoUrl: z.string().url().nullable(),
  ownerUid: idSchema,
  settings: tenantSettingsSchema,
  subscription: subscriptionSchema,
  createdAt: timestampSchema,
  /** المرحلة 5: الفرع التابع لمحل رئيسي (null = المحل الرئيسي) */
  parentTenantId: idSchema.nullable().default(null),
});

export const DEFAULT_TENANT_SETTINGS: TenantSettings = {
  currency: 'EGP',
  timezone: 'Africa/Cairo',
  businessDayStartHour: 6,
  openingHours: { open: '09:00', close: '03:00' },
  billingRounding: 'minute',
  minimumChargeMinutes: 15,
  warningBeforeEndMinutes: 5,
  receiptFooter: '',
  loyalty: { piastersPerPoint: 1000, pointsPerFreeHour: 100 },
  printer: null,
};

export type BillingRounding = z.infer<typeof billingRoundingSchema>;
export type TenantSettings = z.infer<typeof tenantSettingsSchema>;
export type SubscriptionStatus = z.infer<typeof subscriptionStatusSchema>;
export type Subscription = z.infer<typeof subscriptionSchema>;
export type Tenant = z.infer<typeof tenantSchema>;
