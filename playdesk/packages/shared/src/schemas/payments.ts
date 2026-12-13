import { z } from 'zod';
import { idSchema, piastersSchema, timestampSchema } from './common';

export const billingPeriodSchema = z.enum(['monthly', 'yearly']);
export const paymentRequestStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export const transferMethodSchema = z.enum(['instapay', 'vodafone_cash', 'paymob']);

/** طلب تجديد/ترقية اشتراك: tenants/{t}/paymentRequests/{id} */
export const paymentRequestSchema = z.object({
  planId: idSchema,
  period: billingPeriodSchema,
  amountPiasters: piastersSchema,
  method: transferMethodSchema,
  reference: z.string().max(100),
  /** مسار صورة التحويل في Storage */
  proofPath: z.string().nullable(),
  status: paymentRequestStatusSchema,
  createdBy: idSchema,
  createdAt: timestampSchema,
  reviewedBy: idSchema.nullable(),
  reviewedAt: timestampSchema.nullable(),
  note: z.string().nullable(),
});

export type BillingPeriodValue = z.infer<typeof billingPeriodSchema>;
export type PaymentRequestStatus = z.infer<typeof paymentRequestStatusSchema>;
export type TransferMethod = z.infer<typeof transferMethodSchema>;
export type PaymentRequest = z.infer<typeof paymentRequestSchema>;
