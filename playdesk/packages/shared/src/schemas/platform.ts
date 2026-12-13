import { z } from 'zod';
import { idSchema, piastersSchema, timestampSchema } from './common';

export const planNameSchema = z.enum(['starter', 'pro', 'business']);

export const planFeaturesSchema = z.object({
  inventory: z.boolean(),
  vip: z.boolean(),
  shifts: z.boolean(),
  fullReports: z.boolean(),
  multiBranch: z.boolean(),
  ownerApp: z.boolean(),
  loyalty: z.boolean(),
  printing: z.boolean(),
  smartControl: z.boolean(),
});

export const planSchema = z.object({
  name: planNameSchema,
  displayName: z.string().min(1),
  priceMonthlyPiasters: piastersSchema,
  priceYearlyPiasters: piastersSchema,
  limits: z.object({
    maxDevices: z.number().int().positive().nullable(),
    maxUsers: z.number().int().positive().nullable(),
    maxBranches: z.number().int().positive(),
  }),
  features: planFeaturesSchema,
  active: z.boolean(),
});

export const roleSchema = z.enum(['super_admin', 'owner', 'manager', 'cashier']);

export const userSchema = z
  .object({
    displayName: z.string().min(1),
    phone: z.string().nullable(),
    email: z.string().email().nullable(),
    tenantId: idSchema.nullable(),
    role: roleSchema,
    active: z.boolean(),
    createdAt: timestampSchema,
    /** المرحلة 5: فروع المالك (يتنقل بينها عبر switchBranch) */
    branchIds: z.array(idSchema).default([]),
  })
  .refine((u) => (u.role === 'super_admin') === (u.tenantId === null), {
    message: 'super_admin فقط بلا tenantId، وباقي الأدوار يجب أن تنتمي لمحل',
    path: ['tenantId'],
  });

/** ما يُنسخ إلى Custom Claims. */
export const authClaimsSchema = z.object({
  role: roleSchema,
  tenantId: idSchema.nullable(),
});

export type PlanName = z.infer<typeof planNameSchema>;
export type PlanFeatures = z.infer<typeof planFeaturesSchema>;
export type Plan = z.infer<typeof planSchema>;
export type Role = z.infer<typeof roleSchema>;
export type User = z.infer<typeof userSchema>;
export type AuthClaims = z.infer<typeof authClaimsSchema>;
