import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CallableInputs, CallableOutputs } from '@playdesk/shared';
import type { AgentConfig } from './config';

export type Cloud = SupabaseClient;

export function connect(cfg: AgentConfig): Cloud {
  return createClient(cfg.supabase.url, cfg.supabase.anonKey, {
    auth: { persistSession: false, autoRefreshToken: true },
  });
}

/** استدعاء عملية على Edge Function "api" (pairAgent لا يحتاج تسجيل دخول). */
export async function callable<N extends 'pairAgent'>(
  cfg: AgentConfig,
  name: N,
  input: CallableInputs[N],
): Promise<CallableOutputs[N]> {
  const base = cfg.supabase.url.replace(/\/+$/, '');
  const res = await fetch(`${base}/functions/v1/api`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.supabase.anonKey}`,
      apikey: cfg.supabase.anonKey,
    },
    body: JSON.stringify({ name, input }),
  });
  const body = (await res.json().catch(() => null)) as {
    data?: CallableOutputs[N];
    error?: { message?: string };
  } | null;
  if (!res.ok || !body || body.error || body.data === undefined) {
    throw new Error(body?.error?.message ?? `فشل الاتصال بالسيرفر (${res.status})`);
  }
  return body.data;
}

/** تسجيل دخول الوكيل بحسابه الخاص (دور agent في app_metadata). */
export async function signInAgent(cloud: Cloud, cfg: AgentConfig): Promise<void> {
  if (!cfg.agent) throw new Error('الوكيل غير مقترن بعد. شغّل: playdesk-agent pair <الكود>');
  const { error } = await cloud.auth.signInWithPassword({
    email: cfg.agent.email,
    password: cfg.agent.password,
  });
  if (error) throw new Error(`تعذر تسجيل دخول الوكيل: ${error.message}`);
}

const toCamel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** صف Postgres (snake_case) ← كائن بأسماء الحقول في المخططات المشتركة (camelCase). */
export function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out;
}
