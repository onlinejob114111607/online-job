import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const env = import.meta.env;

let client: SupabaseClient | null = null;

/** عميل Supabase واحد للتطبيق (الجلسة تُحفظ في localStorage وتتجدد تلقائيًا). */
export function supabase(): SupabaseClient {
  if (!client) {
    const url = env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
    const key = env.VITE_SUPABASE_ANON_KEY || 'missing-anon-key';
    client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'playdesk-auth' },
      realtime: { params: { eventsPerSecond: 10 } },
    });
  }
  return client;
}
