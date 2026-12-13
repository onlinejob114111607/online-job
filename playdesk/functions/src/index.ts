import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall, onRequest, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentUpdatedWithAuthContext } from 'firebase-functions/v2/firestore';
import type { z } from 'zod';
import {
  createBranchInput,
  createPaymobCheckoutInput,
  createPrintJobInput,
  listBranchesInput,
  switchBranchInput,
  addOrderInput,
  agentTokenInput,
  createPairingCodeInput,
  pairAgentInput,
  removeAgentInput,
  setDeviceControllerInput,
  testDeviceInput,
  addExpenseInput,
  adjustStockInput,
  deleteExpenseInput,
  saveReservationInput,
  saveStockItemInput,
  setReservationStatusInput,
  adminReviewPaymentInput,
  adminSetSubscriptionInput,
  createDeviceInput,
  submitPaymentRequestInput,
  cancelOrderInput,
  cancelSessionInput,
  closeShiftInput,
  createStaffInput,
  extendSessionInput,
  openShiftInput,
  payInput,
  registerTenantInput,
  sessionRefInput,
  startSessionInput,
  transferSessionInput,
} from '@playdesk/shared';
import './lib/admin';
import {
  requireSignedIn,
  requireSuperAdmin,
  requireTenantCaller,
  type AuthInfo,
  type Caller,
} from './lib/caller';
import { toHttpsError } from './lib/errors';
import { createStaff as createStaffH, registerTenant as registerTenantH } from './handlers/tenants';
import { closeShift as closeShiftH, openShift as openShiftH } from './handlers/shifts';
import * as S from './handlers/sessions';
import { addOrder as addOrderH, cancelOrder as cancelOrderH } from './handlers/orders';
import { pay as payH } from './handlers/billing';
import * as Sub from './handlers/subscriptions';
import * as Inv from './handlers/inventory';
import * as Res from './handlers/reservations';
import * as Smart from './handlers/smart';
import { auditPriceChange } from './handlers/audit';
import * as G from './handlers/growth';

setGlobalOptions({ region: 'europe-west1', maxInstances: 20 });

type Roles = ReadonlyArray<Caller['role']>;
const ALL: Roles = ['owner', 'manager', 'cashier'];

/** يغلّف Handler: تحقق الهوية والدور، تحقق Zod للمدخلات، وتحويل الأخطاء لرسائل عربية. */
function tenantCallable<S extends z.ZodTypeAny, R>(
  schema: S,
  roles: Roles,
  handler: (caller: Caller, input: z.output<S>) => Promise<R>,
) {
  return onCall(async (req: CallableRequest<unknown>) => {
    try {
      const caller = requireTenantCaller(req.auth, roles);
      return await handler(caller, schema.parse(req.data));
    } catch (e) {
      throw toHttpsError(e);
    }
  });
}

/** Callable لصاحب النظام فقط. */
function adminCallable<S extends z.ZodTypeAny, R>(
  schema: S,
  handler: (admin: AuthInfo, input: z.output<S>) => Promise<R>,
) {
  return onCall(async (req: CallableRequest<unknown>) => {
    try {
      return await handler(requireSuperAdmin(req.auth), schema.parse(req.data));
    } catch (e) {
      throw toHttpsError(e);
    }
  });
}

export const registerTenant = onCall(async (req) => {
  try {
    const user = requireSignedIn(req.auth);
    const email = typeof user.token.email === 'string' ? user.token.email : undefined;
    return await registerTenantH({ ...user, email }, registerTenantInput.parse(req.data));
  } catch (e) {
    throw toHttpsError(e);
  }
});

export const createStaff = tenantCallable(createStaffInput, ['owner'], createStaffH);
export const openShift = tenantCallable(openShiftInput, ALL, openShiftH);
export const closeShift = tenantCallable(closeShiftInput, ALL, closeShiftH);
export const startSession = tenantCallable(startSessionInput, ALL, S.startSession);
export const pauseSession = tenantCallable(sessionRefInput, ALL, S.pauseSession);
export const resumeSession = tenantCallable(sessionRefInput, ALL, S.resumeSession);
export const transferSession = tenantCallable(transferSessionInput, ALL, S.transferSession);
export const extendSession = tenantCallable(extendSessionInput, ALL, S.extendSession);
export const endSession = tenantCallable(sessionRefInput, ALL, S.endSession);
export const cancelSession = tenantCallable(cancelSessionInput, ALL, S.cancelSession);
export const addOrder = tenantCallable(addOrderInput, ALL, addOrderH);
export const cancelOrder = tenantCallable(cancelOrderInput, ALL, cancelOrderH);
export const pay = tenantCallable(payInput, ALL, payH);

// ---------- المرحلة 2 ----------
export const createDevice = tenantCallable(
  createDeviceInput,
  ['owner', 'manager'],
  Sub.createDevice,
);
export const submitPaymentRequest = tenantCallable(
  submitPaymentRequestInput,
  ['owner'],
  Sub.submitPaymentRequest,
);
export const adminReviewPayment = adminCallable(adminReviewPaymentInput, Sub.adminReviewPayment);
export const adminSetSubscription = adminCallable(
  adminSetSubscriptionInput,
  Sub.adminSetSubscription,
);

/** يوميًا 00:10 بتوقيت القاهرة: trial/active → past_due → suspended. */
export const updateSubscriptions = onSchedule(
  { schedule: '10 0 * * *', timeZone: 'Africa/Cairo' },
  async () => {
    const changed = await Sub.updateAllSubscriptions();
    console.log(`subscriptions updated: ${changed}`);
  },
);

// ---------- المرحلة 3 ----------
const MANAGERIAL: Roles = ['owner', 'manager'];
export const saveStockItem = tenantCallable(saveStockItemInput, MANAGERIAL, Inv.saveStockItem);
export const adjustStock = tenantCallable(adjustStockInput, MANAGERIAL, Inv.adjustStock);
export const addExpense = tenantCallable(addExpenseInput, MANAGERIAL, Inv.addExpense);
export const deleteExpense = tenantCallable(deleteExpenseInput, ['owner'], Inv.deleteExpense);
export const saveReservation = tenantCallable(saveReservationInput, ALL, Res.saveReservation);
export const setReservationStatus = tenantCallable(
  setReservationStatusInput,
  ALL,
  Res.setReservationStatus,
);

/** سجل تدقيق لتغيير الأسعار (التعديل يتم مباشرة من الواجهة بقواعد الأمان). */
export const auditRateChange = onDocumentUpdatedWithAuthContext(
  'tenants/{tenantId}/deviceTypes/{typeId}',
  (event) => auditPriceChange(event, 'deviceType.rates', (d) => d?.rates),
);
export const auditMenuPriceChange = onDocumentUpdatedWithAuthContext(
  'tenants/{tenantId}/menuItems/{itemId}',
  (event) => auditPriceChange(event, 'menuItem.price', (d) => d?.pricePiasters),
);

// ---------- المرحلة 4: التحكم الذكي ----------
export const setDeviceController = tenantCallable(
  setDeviceControllerInput,
  MANAGERIAL,
  Smart.setDeviceController,
);
export const testDevice = tenantCallable(testDeviceInput, MANAGERIAL, Smart.testDevice);
export const createPairingCode = tenantCallable(
  createPairingCodeInput,
  ['owner'],
  Smart.createPairingCode,
);
export const removeAgent = tenantCallable(removeAgentInput, ['owner'], Smart.removeAgent);

/** بدون تسجيل دخول: الوكيل يقدّم كود الاقتران أو سره. */
export const pairAgent = onCall(async (req) => {
  try {
    return await Smart.pairAgent(pairAgentInput.parse(req.data));
  } catch (e) {
    throw toHttpsError(e);
  }
});
export const agentToken = onCall(async (req) => {
  try {
    return await Smart.agentToken(agentTokenInput.parse(req.data));
  } catch (e) {
    throw toHttpsError(e);
  }
});

/** كل دقيقة: تحذير/إطفاء شاشات جلسات الوقت المحدد + تنظيف أكواد الاقتران. */
export const fixedSessionsTick = onSchedule(
  { schedule: 'every 1 minutes', timeZone: 'Africa/Cairo' },
  async () => {
    const r = await Smart.checkFixedSessions();
    const cleaned = (await Smart.cleanupPairingCodes()) + (await G.cleanupPrintJobs());
    if (r.warn || r.off || cleaned) console.log('fixedSessionsTick', { ...r, cleaned });
  },
);

// ---------- المرحلة 5: النمو ----------
export const createPrintJob = tenantCallable(createPrintJobInput, ALL, G.createPrintJob);
export const createBranch = tenantCallable(createBranchInput, ['owner'], G.createBranch);
export const listBranches = tenantCallable(listBranchesInput, ['owner'], (c) => G.listBranches(c));
export const switchBranch = tenantCallable(switchBranchInput, ['owner'], G.switchBranch);
export const createPaymobCheckout = tenantCallable(createPaymobCheckoutInput, ['owner'], (c, i) =>
  G.createPaymobCheckout(c, i),
);

/** إشعار Paymob بنتيجة المعاملة (HMAC-SHA512 في ?hmac=). */
export const paymobWebhook = onRequest(async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).send('method not allowed');
    return;
  }
  try {
    const r = await G.handlePaymobNotification(req.body, req.query.hmac);
    res.status(r.status).send(r.message);
  } catch (e) {
    console.error('paymobWebhook', e);
    res.status(500).send('error');
  }
});
