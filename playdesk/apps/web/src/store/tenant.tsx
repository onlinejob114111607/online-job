import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  DEFAULT_PLANS,
  STAFF_SCREENS,
  defaultScreens,
  deviceSchema,
  userSchema,
  type StaffScreen,
  hasFeature,
  planSchema,
  type Plan,
  type PlanFeatures,
  deviceTypeSchema,
  shiftSchema,
  tenantSchema,
  type Device,
  type DeviceType,
  type Role,
  type Shift,
  type Tenant,
} from '@playdesk/shared';
import { orderBy, paths, useCollection, useDoc, where, type WithId } from '../lib/db';
import { useAuth } from './auth';

interface TenantContext {
  tenantId: string;
  uid: string;
  role: Exclude<Role, 'super_admin'>;
  tenant: WithId<Tenant>;
  deviceTypes: WithId<DeviceType>[];
  typeById: Record<string, WithId<DeviceType>>;
  devices: WithId<Device>[];
  deviceById: Record<string, WithId<Device>>;
  shift: WithId<Shift> | null;
  shiftLoading: boolean;
  isManagerial: boolean;
  isOwner: boolean;
  readOnly: boolean;
  plan: Plan;
  can: (feature: keyof PlanFeatures) => boolean;
  /** هل سمح المالك لهذا الموظف بالشاشة؟ (المالك: كل شيء) */
  canSee: (screen: StaffScreen) => boolean;
  /** الحساب موقوف من المالك */
  disabled: boolean;
}

const Ctx = createContext<TenantContext | null>(null);

export function useTenant(): TenantContext {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTenant خارج TenantProvider');
  return c;
}

export function TenantProvider({ children, loading }: { children: ReactNode; loading: ReactNode }) {
  const { tenantId, role, user } = useAuth();
  const uid = user?.uid ?? '';
  const tenant = useDoc(paths.tenants(), tenantId, tenantSchema);
  const types = useCollection(tenantId ? paths.deviceTypes(tenantId) : null, deviceTypeSchema, [
    orderBy('sortOrder'),
  ]);
  const devices = useCollection(tenantId ? paths.devices(tenantId) : null, deviceSchema, [
    orderBy('sortOrder'),
  ]);
  const profile = useDoc(paths.users(), uid || null, userSchema);
  const planId = tenant.data?.subscription.planId ?? null;
  const planDoc = useDoc(paths.plans(), planId, planSchema);
  const shifts = useCollection(
    tenantId ? paths.shifts(tenantId) : null,
    shiftSchema,
    [where('cashierUid', '==', uid), where('closedAt', '==', null)],
    [uid],
  );

  const value = useMemo<TenantContext | null>(() => {
    if (!tenantId || !role || role === 'super_admin' || !tenant.data) return null;
    const status = tenant.data.subscription.status;
    const plan =
      planDoc.data ??
      DEFAULT_PLANS[tenant.data.subscription.planId as keyof typeof DEFAULT_PLANS] ??
      DEFAULT_PLANS.starter;
    const p = profile.data;
    const screens: ReadonlyArray<StaffScreen> =
      role === 'owner' ? STAFF_SCREENS : (p?.permissions ?? defaultScreens(role));
    return {
      plan,
      can: (f) => hasFeature(plan, f),
      canSee: (s) => screens.includes(s),
      disabled: role !== 'owner' && p?.active === false,
      tenantId,
      uid,
      role,
      tenant: tenant.data,
      deviceTypes: types.data,
      typeById: Object.fromEntries(types.data.map((t) => [t.id, t])),
      devices: devices.data,
      deviceById: Object.fromEntries(devices.data.map((d) => [d.id, d])),
      shift: shifts.data[0] ?? null,
      shiftLoading: shifts.loading,
      isManagerial: role === 'owner' || role === 'manager',
      isOwner: role === 'owner',
      readOnly: status === 'suspended' || status === 'cancelled',
    };
  }, [
    tenantId,
    role,
    uid,
    tenant.data,
    types.data,
    devices.data,
    shifts.data,
    shifts.loading,
    planDoc.data,
    profile.data,
  ]);

  if (!value) return <>{loading}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
