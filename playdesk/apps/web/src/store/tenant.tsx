import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { orderBy, where } from 'firebase/firestore';
import {
  DEFAULT_PLANS,
  deviceSchema,
  hasFeature,
  planSchema,
  type Plan,
  type PlanFeatures,
  deviceTypeSchema,
  paths,
  shiftSchema,
  tenantSchema,
  type Device,
  type DeviceType,
  type Role,
  type Shift,
  type Tenant,
} from '@playdesk/shared';
import { useCollection, useDoc, type WithId } from '../lib/firestore';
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
  const tenant = useDoc(tenantId ? paths.tenant(tenantId) : null, tenantSchema);
  const types = useCollection(tenantId ? paths.deviceTypes(tenantId) : null, deviceTypeSchema, [
    orderBy('sortOrder'),
  ]);
  const devices = useCollection(tenantId ? paths.devices(tenantId) : null, deviceSchema, [
    orderBy('sortOrder'),
  ]);
  const planId = tenant.data?.subscription.planId ?? null;
  const planDoc = useDoc(planId ? paths.plan(planId) : null, planSchema);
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
    return {
      plan,
      can: (f) => hasFeature(plan, f),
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
  ]);

  if (!value) return <>{loading}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
