import type { z } from 'zod';
import {
  addExpenseInput,
  addOrderInput,
  adjustStockInput,
  adminReviewPaymentInput,
  adminDeleteTenantInput,
  adminSetSubscriptionInput,
  cancelOrderInput,
  cancelSessionInput,
  closeShiftInput,
  createBranchInput,
  createDeviceInput,
  createPairingCodeInput,
  createPaymobCheckoutInput,
  createPrintJobInput,
  createStaffInput,
  deleteExpenseInput,
  deleteStockItemInput,
  extendSessionInput,
  listBranchesInput,
  openShiftInput,
  pairAgentInput,
  payInput,
  registerTenantInput,
  removeAgentInput,
  saveReservationInput,
  saveStockItemInput,
  sessionRefInput,
  setDeviceControllerInput,
  setReservationStatusInput,
  startSessionInput,
  submitPaymentRequestInput,
  switchBranchInput,
  testDeviceInput,
  transferSessionInput,
  updateStaffInput,
  type StaffScreen,
  type CallableName,
} from '@playdesk/shared';
import { verifyAccessToken, type AuthUser } from './lib/auth';
import {
  assertStaffAccess,
  requireSignedIn,
  requireSuperAdmin,
  requireTenantCaller,
  type Caller,
} from './lib/caller';
import { env } from './lib/env';
import { AppError, fail, toAppError } from './lib/errors';
import { createStaff, registerTenant, updateStaff } from './handlers/tenants';
import { closeShift, openShift } from './handlers/shifts';
import * as S from './handlers/sessions';
import { addOrder, cancelOrder } from './handlers/orders';
import { pay } from './handlers/billing';
import * as Sub from './handlers/subscriptions';
import * as Inv from './handlers/inventory';
import * as Res from './handlers/reservations';
import * as Smart from './handlers/smart';
import * as G from './handlers/growth';

type Roles = ReadonlyArray<Caller['role']>;
const ALL: Roles = ['owner', 'manager', 'cashier'];
const MANAGERIAL: Roles = ['owner', 'manager'];
const OWNER: Roles = ['owner'];

type Handler = (user: AuthUser | null, data: unknown) => Promise<unknown>;

/** عملية لموظفي المحل: تحقق الدور + Zod. */
function tenantOp<S extends z.ZodTypeAny>(
  schema: S,
  roles: Roles,
  fn: (caller: Caller, input: z.output<S>) => Promise<unknown>,
  screen?: StaffScreen,
): Handler {
  return async (user, data) => {
    const caller = requireTenantCaller(user, roles);
    const input = schema.parse(data);
    await assertStaffAccess(caller, screen);
    return fn(caller, input);
  };
}

/** عملية لصاحب النظام فقط. */
function adminOp<S extends z.ZodTypeAny>(
  schema: S,
  fn: (admin: AuthUser, input: z.output<S>) => Promise<unknown>,
): Handler {
  return async (user, data) => fn(requireSuperAdmin(user), schema.parse(data));
}

/** جدول العمليات (نفس أسماء الـ Callables القديمة). */
export const operations: Record<CallableName, Handler> = {
  registerTenant: async (user, data) =>
    registerTenant(requireSignedIn(user), registerTenantInput.parse(data)),
  createStaff: tenantOp(createStaffInput, OWNER, createStaff),
  updateStaff: tenantOp(updateStaffInput, OWNER, updateStaff),
  openShift: tenantOp(openShiftInput, ALL, openShift),
  closeShift: tenantOp(closeShiftInput, ALL, closeShift),
  startSession: tenantOp(startSessionInput, ALL, S.startSession),
  pauseSession: tenantOp(sessionRefInput, ALL, S.pauseSession),
  resumeSession: tenantOp(sessionRefInput, ALL, S.resumeSession),
  transferSession: tenantOp(transferSessionInput, ALL, S.transferSession),
  extendSession: tenantOp(extendSessionInput, ALL, S.extendSession),
  endSession: tenantOp(sessionRefInput, ALL, S.endSession),
  cancelSession: tenantOp(cancelSessionInput, ALL, S.cancelSession),
  addOrder: tenantOp(addOrderInput, ALL, addOrder),
  cancelOrder: tenantOp(cancelOrderInput, ALL, cancelOrder),
  pay: tenantOp(payInput, ALL, pay),
  // المرحلة 2
  createDevice: tenantOp(createDeviceInput, MANAGERIAL, Sub.createDevice, 'settings'),
  submitPaymentRequest: tenantOp(submitPaymentRequestInput, OWNER, Sub.submitPaymentRequest),
  adminReviewPayment: adminOp(adminReviewPaymentInput, Sub.adminReviewPayment),
  adminSetSubscription: adminOp(adminSetSubscriptionInput, Sub.adminSetSubscription),
  adminDeleteTenant: adminOp(adminDeleteTenantInput, Sub.adminDeleteTenant),
  // المرحلة 3
  saveStockItem: tenantOp(saveStockItemInput, MANAGERIAL, Inv.saveStockItem, 'inventory'),
  adjustStock: tenantOp(adjustStockInput, MANAGERIAL, Inv.adjustStock, 'inventory'),
  deleteStockItem: tenantOp(deleteStockItemInput, MANAGERIAL, Inv.deleteStockItem, 'inventory'),
  addExpense: tenantOp(addExpenseInput, MANAGERIAL, Inv.addExpense, 'expenses'),
  deleteExpense: tenantOp(deleteExpenseInput, OWNER, Inv.deleteExpense),
  saveReservation: tenantOp(saveReservationInput, ALL, Res.saveReservation, 'reservations'),
  setReservationStatus: tenantOp(
    setReservationStatusInput,
    ALL,
    Res.setReservationStatus,
    'reservations',
  ),
  // المرحلة 4
  setDeviceController: tenantOp(
    setDeviceControllerInput,
    MANAGERIAL,
    Smart.setDeviceController,
    'settings',
  ),
  testDevice: tenantOp(testDeviceInput, MANAGERIAL, Smart.testDevice, 'settings'),
  createPairingCode: tenantOp(createPairingCodeInput, OWNER, Smart.createPairingCode),
  removeAgent: tenantOp(removeAgentInput, OWNER, Smart.removeAgent),
  /** بدون تسجيل دخول: الوكيل يقدّم كود الاقتران */
  pairAgent: async (_user, data) => Smart.pairAgent(pairAgentInput.parse(data)),
  // المرحلة 5
  createPrintJob: tenantOp(createPrintJobInput, ALL, G.createPrintJob),
  createBranch: tenantOp(createBranchInput, OWNER, G.createBranch),
  listBranches: tenantOp(listBranchesInput, OWNER, (c) => G.listBranches(c)),
  switchBranch: tenantOp(switchBranchInput, OWNER, G.switchBranch),
  createPaymobCheckout: tenantOp(createPaymobCheckoutInput, OWNER, (c, i) =>
    G.createPaymobCheckout(c, i),
  ),
};

/** العمليات التي لا تحتاج تسجيل دخول. */
const PUBLIC_OPS = new Set<string>(['pairAgent']);

/** المهام المجدولة (يستدعيها pg_cron عبر pg_net بهيدر x-cron-secret). */
export const cronJobs: Record<string, () => Promise<unknown>> = {
  /** كل دقيقة: تحذير/إطفاء شاشات الوقت المحدد + تنظيف أكواد الاقتران وأوامر الطباعة القديمة */
  'fixed-sessions': async () => {
    const r = await Smart.checkFixedSessions();
    const cleaned = (await Smart.cleanupPairingCodes()) + (await G.cleanupPrintJobs());
    return { ...r, cleaned };
  },
  /** يوميًا 00:10 بتوقيت القاهرة: trial/active → past_due → suspended */
  subscriptions: async () => ({ changed: await Sub.updateAllSubscriptions() }),
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function errorResponse(e: unknown): Response {
  const err = e instanceof AppError ? e : toAppError(e);
  return json(err.status, { error: { code: err.code, message: err.message } });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function authenticate(req: Request): Promise<AuthUser | null> {
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (isPublicKey(token)) return null;
  return verifyAccessToken(token);
}

/**
 * مفتاح المشروع العام بدل توكن مستخدم = زائر: المفتاح الجديد (sb_publishable_…)
 * أو مفتاح anon القديم (JWT دوره anon). أي توكن آخر يُتحقق منه عند Supabase Auth.
 */
export function isPublicKey(token: string): boolean {
  if (!token || token.startsWith('sb_publishable_') || token === env('SUPABASE_ANON_KEY'))
    return true;
  const payload = token.split('.')[1];
  if (!payload) return false;
  try {
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='))) as {
      role?: unknown;
      sub?: unknown;
    };
    return claims.role === 'anon' && !claims.sub;
  } catch {
    return false;
  }
}

/**
 * نقطة الدخول الوحيدة (Supabase Edge Function "api"):
 *   POST /api                      { name, input } → { data } أو { error: { code, message } }
 *   POST /api/paymob-webhook?hmac= إشعار Paymob
 *   POST /api/cron/{job}           مهام مجدولة (هيدر x-cron-secret)
 */
export async function handle(
  req: Request,
  opts: { authenticate?: (req: Request) => Promise<AuthUser | null> } = {},
): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST')
    return json(405, { error: { code: 'invalid-argument', message: 'POST فقط' } });
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '');

  try {
    if (path.endsWith('/paymob-webhook')) {
      const body: unknown = await req.json().catch(() => null);
      const r = await G.handlePaymobNotification(body, url.searchParams.get('hmac'));
      return new Response(r.message, { status: r.status });
    }

    const cron = /\/cron\/([a-z-]+)$/.exec(path);
    if (cron) {
      const secret = env('CRON_SECRET');
      const given = req.headers.get('x-cron-secret') ?? '';
      if (!secret || !timingSafeEqualStr(given, secret)) fail('permission-denied', 'غير مصرح');
      const job = cronJobs[cron[1] ?? ''];
      if (!job) fail('not-found', 'مهمة غير معروفة');
      return json(200, { data: await job() });
    }

    const body = (await req.json().catch(() => null)) as { name?: unknown; input?: unknown } | null;
    const name = typeof body?.name === 'string' ? body.name : '';
    const op = Object.hasOwn(operations, name) ? operations[name as CallableName] : undefined;
    if (!op) fail('not-found', 'عملية غير معروفة');
    const user = PUBLIC_OPS.has(name) ? null : await (opts.authenticate ?? authenticate)(req);
    const data = await op(user, body?.input ?? {});
    return json(200, { data });
  } catch (e) {
    return errorResponse(e);
  }
}
