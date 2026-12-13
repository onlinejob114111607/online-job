import { setGlobalOptions } from 'firebase-functions/v2';
import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import type { z } from 'zod';
import {
  addOrderInput,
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
import { requireSignedIn, requireTenantCaller, type Caller } from './lib/caller';
import { toHttpsError } from './lib/errors';
import { createStaff as createStaffH, registerTenant as registerTenantH } from './handlers/tenants';
import { closeShift as closeShiftH, openShift as openShiftH } from './handlers/shifts';
import * as S from './handlers/sessions';
import { addOrder as addOrderH, cancelOrder as cancelOrderH } from './handlers/orders';
import { pay as payH } from './handlers/billing';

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
