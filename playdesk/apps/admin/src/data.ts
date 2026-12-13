import { useEffect, useState } from 'react';
import {
  DEFAULT_PLANS,
  paymentRequestSchema,
  planSchema,
  tables,
  tenantSchema,
  type PaymentRequest,
  type Plan,
  type Tenant,
} from '@playdesk/shared';
import { z, type ZodType, type ZodTypeDef } from 'zod';
import { supabase } from './supabase';

export type WithId<T> = T & { id: string };

const toCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out;
}

let channelSeq = 0;

/** صفوف جدول كاملة (الأدمن يرى كل المحلات عبر RLS) مع تحديث حي عبر Realtime. */
function useTable<T>(
  table: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  order?: string,
): { rows: WithId<T>[]; loading: boolean } {
  const [rows, setRows] = useState<WithId<T>[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    async function load() {
      let q = supabase.from(table).select('*');
      if (order) q = q.order(order, { ascending: false });
      const { data, error } = await q;
      if (!alive) return;
      if (error) {
        console.error(error);
        setLoading(false);
        return;
      }
      const out: WithId<T>[] = [];
      for (const raw of (data ?? []) as Record<string, unknown>[]) {
        const row = camelRow(raw);
        const parsed = schema.safeParse(row);
        if (parsed.success) out.push({ ...parsed.data, id: String(row.id) });
        else console.warn('صف غير صالح', table, row.id, parsed.error.issues);
      }
      setRows(out);
      setLoading(false);
    }
    void load();
    const channel = supabase
      .channel(`admin-${table}-${++channelSeq}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => void load())
      .subscribe();
    return () => {
      alive = false;
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, order]);

  return { rows, loading };
}

export const useTenants = () => useTable<Tenant>(tables.tenants, tenantSchema, 'created_at');

export function usePlans(): { plans: Record<string, Plan>; loading: boolean } {
  const { rows, loading } = useTable<Plan>(tables.plans, planSchema);
  const plans: Record<string, Plan> = { ...DEFAULT_PLANS };
  for (const { id, ...plan } of rows) plans[id] = plan;
  return { plans, loading };
}

export type PaymentRow = WithId<PaymentRequest> & { tenantId: string };

// tenant_id عمود في الجدول (وليس جزءًا من مخطط الطلب نفسه)
const paymentRowSchema = paymentRequestSchema.extend({ tenantId: z.string().uuid() });

/** كل طلبات الدفع من كل المحلات. */
export function usePaymentRequests(): { rows: PaymentRow[]; loading: boolean } {
  return useTable<PaymentRequest & { tenantId: string }>(
    tables.paymentRequests,
    paymentRowSchema,
    'created_at',
  );
}
