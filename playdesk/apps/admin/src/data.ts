import { useEffect, useState } from 'react';
import {
  collection,
  collectionGroup,
  onSnapshot,
  orderBy,
  query,
  type Query,
} from 'firebase/firestore';
import {
  DEFAULT_PLANS,
  paths,
  paymentRequestSchema,
  planSchema,
  tenantSchema,
  type PaymentRequest,
  type Plan,
  type Tenant,
} from '@playdesk/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import { db } from './firebase';

export type WithId<T> = T & { id: string; path: string };

function useQuery<T>(q: Query, schema: ZodType<T, ZodTypeDef, unknown>) {
  const [rows, setRows] = useState<WithId<T>[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    return onSnapshot(
      q,
      (snap) => {
        const out: WithId<T>[] = [];
        for (const d of snap.docs) {
          const parsed = schema.safeParse(d.data());
          if (parsed.success) out.push({ ...parsed.data, id: d.id, path: d.ref.path });
          else console.warn('مستند غير صالح', d.ref.path, parsed.error.issues);
        }
        setRows(out);
        setLoading(false);
      },
      (err) => {
        console.error(err);
        setLoading(false);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return { rows, loading };
}

const tenantsQuery = query(collection(db, 'tenants'), orderBy('createdAt', 'desc'));
const plansQuery = query(collection(db, paths.plans()));
const requestsQuery = query(collectionGroup(db, 'paymentRequests'), orderBy('createdAt', 'desc'));

export const useTenants = () => useQuery<Tenant>(tenantsQuery, tenantSchema);

export function usePlans(): { plans: Record<string, Plan>; loading: boolean } {
  const { rows, loading } = useQuery<Plan>(plansQuery, planSchema);
  const plans: Record<string, Plan> = { ...DEFAULT_PLANS };
  for (const r of rows) {
    const { id, path: _path, ...plan } = r;
    void _path;
    plans[id] = plan;
  }
  return { plans, loading };
}

export type PaymentRow = WithId<PaymentRequest> & { tenantId: string };

/** كل طلبات الدفع من كل المحلات (collection group). المسار: tenants/{t}/paymentRequests/{id} */
export function usePaymentRequests(): { rows: PaymentRow[]; loading: boolean } {
  const { rows, loading } = useQuery<PaymentRequest>(requestsQuery, paymentRequestSchema);
  return { rows: rows.map((r) => ({ ...r, tenantId: r.path.split('/')[1] ?? '' })), loading };
}
