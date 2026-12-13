import { userSchema } from '@playdesk/shared';
import { paths, useCollection, where } from './db';

/** أسماء موظفي المحل (uid → الاسم) للتقارير وسجل التدقيق. */
export function useStaffNames(tenantId: string, enabled = true): Record<string, string> {
  const users = useCollection(
    enabled ? paths.users() : null,
    userSchema,
    [where('tenantId', '==', tenantId)],
    [tenantId],
  );
  return Object.fromEntries(users.data.map((u) => [u.id, u.displayName]));
}
