import type { Role } from '@playdesk/shared';
import type { AuthUser } from './auth';
import { fail } from './errors';

export type { AuthUser };

export interface Caller {
  uid: string;
  role: Exclude<Role, 'super_admin'>;
  tenantId: string;
}

export function requireSignedIn(user: AuthUser | undefined | null): AuthUser {
  if (!user) fail('unauthenticated', 'يجب تسجيل الدخول');
  return user;
}

/** المستخدم يجب أن ينتمي لمحل، وبأحد الأدوار المسموحة. */
export function requireTenantCaller(
  user: AuthUser | undefined | null,
  roles: ReadonlyArray<Caller['role']> = ['owner', 'manager', 'cashier'],
): Caller {
  const u = requireSignedIn(user);
  const c = u.claims;
  if (!c || c.tenantId === null || c.role === 'super_admin' || c.role === 'agent') {
    fail('permission-denied', 'الحساب غير مرتبط بمحل');
  }
  if (!roles.includes(c.role)) fail('permission-denied', 'ليست لديك صلاحية لهذه العملية');
  return { uid: u.uid, role: c.role, tenantId: c.tenantId };
}

export const isManagerial = (c: Caller) => c.role === 'owner' || c.role === 'manager';

/** صاحب النظام فقط. */
export function requireSuperAdmin(user: AuthUser | undefined | null): AuthUser {
  const u = requireSignedIn(user);
  if (u.claims?.role !== 'super_admin') fail('permission-denied', 'للأدمن فقط');
  return u;
}
