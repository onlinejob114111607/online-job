/**
 * واجهة بوابات الدفع (القسم 8): الدفع اليدوي حاليًا، و Paymob كبوابة إلكترونية اختيارية.
 * لإضافة Fawry لاحقًا: نفّذ نفس الواجهة وسجّلها في getProvider.
 */
export interface CheckoutRequest {
  tenantId: string;
  requestId: string;
  amountPiasters: number;
  description: string;
  customer: { name: string; email: string; phone: string };
}

export interface CheckoutResult {
  checkoutUrl: string;
}

export interface PaymentProvider {
  readonly id: 'manual' | 'paymob';
  readonly enabled: boolean;
  createCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
}

/** الدفع اليدوي: إنستا باي / فودافون كاش + صورة التحويل يراجعها الأدمن (submitPaymentRequest). */
export const manualProvider: PaymentProvider = {
  id: 'manual',
  enabled: true,
  async createCheckout() {
    throw new Error('الدفع اليدوي لا يحتاج صفحة دفع — ارفع صورة التحويل');
  },
};

/** special_reference = tenantId/requestId — يربط إشعار البوابة بطلب الدفع. */
export function encodeReference(tenantId: string, requestId: string): string {
  return `${tenantId}/${requestId}`;
}

export function decodeReference(ref: unknown): { tenantId: string; requestId: string } | null {
  if (typeof ref !== 'string') return null;
  const m = /^([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})$/.exec(ref);
  return m ? { tenantId: m[1]!, requestId: m[2]! } : null;
}
