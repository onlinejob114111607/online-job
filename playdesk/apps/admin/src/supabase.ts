import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CallableInputs, CallableOutputs } from '@playdesk/shared';
import { ar } from './ar';

const env = import.meta.env;
const url = (env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321').replace(/\/+$/, '');
const anonKey = env.VITE_SUPABASE_ANON_KEY || 'missing-anon-key';

export const supabase: SupabaseClient = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'playdesk-admin-auth' },
});

type AdminCallable = 'adminReviewPayment' | 'adminSetSubscription' | 'adminDeleteTenant';

/** استدعاء عمليات الأدمن على Edge Function "api" (السيرفر يتحقق من دور super_admin). */
export async function call<N extends AdminCallable>(
  name: N,
  input: CallableInputs[N],
): Promise<CallableOutputs[N]> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`${url}/functions/v1/api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session?.access_token ?? anonKey}`,
      apikey: anonKey,
    },
    body: JSON.stringify({ name, input }),
  });
  const body = (await res.json().catch(() => null)) as {
    data?: CallableOutputs[N];
    error?: { message?: string };
  } | null;
  if (!res.ok || !body || body.error || body.data === undefined) {
    throw new Error(body?.error?.message ?? ar.common.error);
  }
  return body.data;
}
