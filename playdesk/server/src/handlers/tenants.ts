import {
  DEFAULT_PLANS,
  DEFAULT_TENANT_SETTINGS,
  TRIAL_DAYS,
  TRIAL_PLAN,
  type CreateStaffInput,
  type RegisterTenantInput,
} from '@playdesk/shared';
import { authAdmin } from '../lib/auth';
import type { AuthUser, Caller } from '../lib/caller';
import { insert, transaction } from '../lib/db';
import { fail } from '../lib/errors';
import { tenantTx } from '../lib/tx';
import { assertUserLimit } from './subscriptions';

const MAX_DEVICES_ON_REGISTER = 60;

/** تسجيل محل جديد (Onboarding): ينشئ المحل والأجهزة والأسعار، ويجعل المستخدم مالكًا. */
export async function registerTenant(
  user: AuthUser,
  input: RegisterTenantInput,
): Promise<{ tenantId: string }> {
  if (
    user.claims?.tenantId ||
    user.claims?.role === 'super_admin' ||
    user.claims?.role === 'agent'
  ) {
    fail('already-exists', 'هذا الحساب مرتبط بمحل بالفعل');
  }
  const totalDevices = input.deviceTypes.reduce((n, t) => n + t.count, 0);
  if (totalDevices < 1) fail('invalid-argument', 'أضف جهازًا واحدًا على الأقل');
  if (totalDevices > MAX_DEVICES_ON_REGISTER) fail('invalid-argument', 'عدد الأجهزة كبير جدًا');

  const trialEnd = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);

  const tenantId = await transaction(async (tx) => {
    const existing = await tx`select tenant_id from profiles where id = ${user.uid} for update`;
    if (existing.length) fail('already-exists', 'هذا الحساب مرتبط بمحل بالفعل');

    for (const [id, plan] of Object.entries(DEFAULT_PLANS)) {
      await tx`insert into plans ${tx({ id, ...plan, limits: tx.json(plan.limits), features: tx.json(plan.features) })}
               on conflict (id) do nothing`;
    }

    const tenant = await insert(tx, 'tenants', {
      name: input.tenantName,
      phone: input.phone,
      address: input.address ?? null,
      logoUrl: null,
      ownerUid: user.uid,
      settings: DEFAULT_TENANT_SETTINGS,
      subscription: {
        planId: TRIAL_PLAN,
        status: 'trial',
        trialEndsAt: trialEnd,
        currentPeriodEnd: trialEnd,
        graceDays: 3,
        period: 'monthly',
      },
      parentTenantId: null,
    });
    const id = String(tenant.id);

    let sortOrder = 0;
    for (const [typeIndex, type] of input.deviceTypes.entries()) {
      const typeRow = await insert(tx, 'device_types', {
        tenantId: id,
        name: type.name,
        rates: type.rates,
        sortOrder: typeIndex,
      });
      for (let i = 1; i <= type.count; i++) {
        await insert(tx, 'devices', {
          tenantId: id,
          label: `${type.name} - ${i}`,
          typeId: String(typeRow.id),
          status: 'available',
          currentSessionId: null,
          controller: null,
          sortOrder: sortOrder++,
        });
      }
    }

    await insert(tx, 'counters', { tenantId: id, name: 'invoiceNumber', value: 0 });
    await insert(tx, 'profiles', {
      id: user.uid,
      displayName: input.ownerName,
      phone: input.phone,
      email: user.email,
      tenantId: id,
      role: 'owner',
      active: true,
      branchIds: [],
    });
    return id;
  });

  await authAdmin().setClaims(user.uid, { role: 'owner', tenantId, agentId: null });
  return { tenantId };
}

/** إضافة موظف (مدير أو كاشير) — للمالك فقط. */
export async function createStaff(
  caller: Caller,
  input: CreateStaffInput,
): Promise<{ uid: string }> {
  return tenantTx(caller.tenantId, async (tx) => {
    await assertUserLimit(tx, caller.tenantId);
    const { uid } = await authAdmin().createUser({
      email: input.email,
      password: input.password,
      displayName: input.displayName,
      claims: { role: input.role, tenantId: caller.tenantId, agentId: null },
    });
    try {
      await insert(tx, 'profiles', {
        id: uid,
        displayName: input.displayName,
        phone: null,
        email: input.email,
        tenantId: caller.tenantId,
        role: input.role,
        active: true,
        branchIds: [],
      });
    } catch (e) {
      await authAdmin().deleteUser(uid);
      throw e;
    }
    return { uid };
  });
}
