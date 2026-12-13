import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env as readEnv } from '../lib/env';
import type { CheckoutRequest, CheckoutResult, PaymentProvider } from './provider';
import { encodeReference } from './provider';

/**
 * Paymob (Intention API + Unified Checkout).
 * الإعداد من متغيرات البيئة (functions/.env — غير مرفوع للمستودع، انظر functions/.env.example).
 * معطّلة افتراضيًا حتى تُضبط المفاتيح.
 */
export interface PaymobConfig {
  secretKey: string;
  publicKey: string;
  hmacSecret: string;
  integrationIds: number[];
  notificationUrl: string;
  redirectionUrl: string;
  apiBase: string;
}

type EnvMap = Record<string, string | undefined>;

const PAYMOB_KEYS = [
  'PAYMOB_ENABLED',
  'PAYMOB_SECRET_KEY',
  'PAYMOB_PUBLIC_KEY',
  'PAYMOB_HMAC_SECRET',
  'PAYMOB_INTEGRATION_IDS',
  'PAYMOB_NOTIFICATION_URL',
  'PAYMOB_REDIRECT_URL',
  'PAYMOB_API_BASE',
];

function currentEnv(): EnvMap {
  return Object.fromEntries(PAYMOB_KEYS.map((k) => [k, readEnv(k)]));
}

export function paymobConfigFromEnv(env: EnvMap = currentEnv()): PaymobConfig | null {
  const ids = (env.PAYMOB_INTEGRATION_IDS ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  if (
    env.PAYMOB_ENABLED !== 'true' ||
    !env.PAYMOB_SECRET_KEY ||
    !env.PAYMOB_PUBLIC_KEY ||
    !env.PAYMOB_HMAC_SECRET ||
    ids.length === 0
  ) {
    return null;
  }
  return {
    secretKey: env.PAYMOB_SECRET_KEY,
    publicKey: env.PAYMOB_PUBLIC_KEY,
    hmacSecret: env.PAYMOB_HMAC_SECRET,
    integrationIds: ids,
    notificationUrl: env.PAYMOB_NOTIFICATION_URL ?? '',
    redirectionUrl: env.PAYMOB_REDIRECT_URL ?? '',
    apiBase: env.PAYMOB_API_BASE ?? 'https://accept.paymob.com',
  };
}

/** الحقول بالترتيب المعتمد من Paymob لحساب HMAC لإشعار المعاملة (Transaction processed callback). */
export const PAYMOB_HMAC_FIELDS = [
  'amount_cents',
  'created_at',
  'currency',
  'error_occured',
  'has_parent_transaction',
  'id',
  'integration_id',
  'is_3d_secure',
  'is_auth',
  'is_capture',
  'is_refunded',
  'is_standalone_payment',
  'is_voided',
  'order.id',
  'owner',
  'pending',
  'source_data.pan',
  'source_data.sub_type',
  'source_data.type',
  'success',
] as const;

function pick(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' || typeof v === 'string') return String(v);
  return '';
}

export function paymobHmac(obj: unknown, secret: string): string {
  const concatenated = PAYMOB_HMAC_FIELDS.map((f) => str(pick(obj, f))).join('');
  return createHmac('sha512', secret).update(concatenated).digest('hex');
}

export function verifyPaymobHmac(obj: unknown, received: unknown, secret: string): boolean {
  if (typeof received !== 'string' || !/^[0-9a-f]{128}$/i.test(received)) return false;
  const expected = Buffer.from(paymobHmac(obj, secret), 'hex');
  return timingSafeEqual(expected, Buffer.from(received.toLowerCase(), 'hex'));
}

export interface PaymobTransaction {
  success: boolean;
  pending: boolean;
  voidedOrRefunded: boolean;
  amountCents: number;
  currency: string;
  transactionId: string;
  reference: unknown;
}

/** يستخرج ما نحتاجه من obj الإشعار. special_reference يصل في order.merchant_order_id. */
export function readPaymobTransaction(obj: unknown): PaymobTransaction {
  return {
    success: pick(obj, 'success') === true,
    pending: pick(obj, 'pending') === true,
    voidedOrRefunded: pick(obj, 'is_voided') === true || pick(obj, 'is_refunded') === true,
    amountCents: Number(pick(obj, 'amount_cents')),
    currency: str(pick(obj, 'currency')),
    transactionId: str(pick(obj, 'id')),
    reference: pick(obj, 'order.merchant_order_id') ?? pick(obj, 'special_reference'),
  };
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function paymobProvider(
  cfg: PaymobConfig | null,
  fetchImpl: FetchLike = fetch,
): PaymentProvider {
  return {
    id: 'paymob',
    enabled: cfg !== null,
    async createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
      if (!cfg) throw new Error('الدفع الإلكتروني غير مفعّل');
      const [first, ...rest] = req.customer.name.trim().split(/\s+/);
      const body = {
        amount: req.amountPiasters,
        currency: 'EGP',
        payment_methods: cfg.integrationIds,
        items: [{ name: req.description, amount: req.amountPiasters, quantity: 1 }],
        billing_data: {
          first_name: first || 'NA',
          last_name: rest.join(' ') || 'NA',
          email: req.customer.email || 'NA',
          phone_number: req.customer.phone || 'NA',
          country: 'EG',
        },
        special_reference: encodeReference(req.tenantId, req.requestId),
        ...(cfg.notificationUrl ? { notification_url: cfg.notificationUrl } : {}),
        ...(cfg.redirectionUrl ? { redirection_url: cfg.redirectionUrl } : {}),
      };
      const res = await fetchImpl(`${cfg.apiBase}/v1/intention/`, {
        method: 'POST',
        headers: { Authorization: `Token ${cfg.secretKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`تعذّر إنشاء عملية الدفع (${res.status})`);
      const data = (await res.json()) as { client_secret?: unknown };
      if (typeof data.client_secret !== 'string') throw new Error('رد غير متوقع من بوابة الدفع');
      const url = new URL(`${cfg.apiBase}/unifiedcheckout/`);
      url.searchParams.set('publicKey', cfg.publicKey);
      url.searchParams.set('clientSecret', data.client_secret);
      return { checkoutUrl: url.toString() };
    },
  };
}
