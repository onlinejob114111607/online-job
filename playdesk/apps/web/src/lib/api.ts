import {
  isQueueable,
  type CallableInputs,
  type CallableName,
  type CallableOutputs,
} from '@playdesk/shared';
import { supabase } from './supabase';
import { invalidate } from './db';
import { enqueue } from '../store/queue';
import { ar } from '../i18n/ar';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const env = import.meta.env;
const TIMEOUT_MS = 20_000;

/** عنوان Edge Function "api". */
function apiUrl(): string {
  const base = (env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321').replace(/\/+$/, '');
  return `${base}/functions/v1/api`;
}

/** أخطاء تعني أن الطلب لم يصل للسيرفر (فيُعاد لاحقًا بأمان بنفس opId). */
export function isNetworkError(e: unknown): boolean {
  return (
    !navigator.onLine ||
    (e instanceof ApiError && e.code === 'network') ||
    e instanceof TypeError || // fetch: Failed to fetch
    (e instanceof DOMException && e.name === 'AbortError')
  );
}

/** استدعاء مباشر (بدون طابور). العمليات تمر عبر السيرفر الذي يتحقق من الصلاحيات ويكتب في Transaction. */
export async function callNow<N extends CallableName>(
  name: N,
  input: CallableInputs[N],
): Promise<CallableOutputs[N]> {
  const { data: session } = await supabase().auth.getSession();
  const token = session.session?.access_token ?? env.VITE_SUPABASE_ANON_KEY ?? '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(apiUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: env.VITE_SUPABASE_ANON_KEY ?? '',
      },
      body: JSON.stringify({ name, input }),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (isNetworkError(e)) throw new ApiError('network', ar.errors.network);
    throw new ApiError('unknown', ar.errors.generic);
  } finally {
    clearTimeout(timer);
  }
  const body = (await res.json().catch(() => null)) as
    | { data?: CallableOutputs[N]; error?: { code?: string; message?: string } }
    | null;
  if (!res.ok || !body || body.error) {
    const code = body?.error?.code ?? (res.status >= 500 ? 'internal' : 'unknown');
    // 502/503/504 من البوابة = السيرفر غير متاح مؤقتًا: نعاملها كانقطاع (تُعاد لاحقًا بنفس opId)
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      if (!body?.error) throw new ApiError('network', ar.errors.network);
    }
    const message =
      code === 'unauthenticated'
        ? ar.errors.sessionExpired
        : body?.error?.message && code !== 'internal'
          ? body.error.message
          : ar.errors.generic;
    throw new ApiError(code, message);
  }
  // تحديث فوري للشاشات المفتوحة (Realtime يصل أيضًا لكن قد يتأخر)
  invalidate();
  return body.data as CallableOutputs[N];
}

export const newOpId = () => crypto.randomUUID();

type WithoutMeta<T> = T extends unknown ? Omit<T, 'opId' | 'at'> : never;

export type CallResult<N extends CallableName> =
  | { status: 'done'; data: CallableOutputs[N] }
  | { status: 'queued' };

/**
 * استدعاء عملية مع دعم عدم الاتصال: العمليات القابلة للتأجيل تُحفظ في IndexedDB
 * بطابعها الزمني المحلي وتُرسل عند عودة الاتصال (القسم 12).
 */
export async function call<N extends CallableName>(
  name: N,
  input: WithoutMeta<CallableInputs[N]>,
): Promise<CallResult<N>> {
  const at = Date.now();
  const full = { ...input, opId: newOpId() } as unknown as CallableInputs[N];
  if (isQueueable(name) && !navigator.onLine) {
    await enqueue({ name, input: { ...full, at } as never, createdAt: at });
    return { status: 'queued' };
  }
  try {
    return { status: 'done', data: await callNow(name, full) };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'network' && isQueueable(name)) {
      await enqueue({ name, input: { ...full, at } as never, createdAt: at });
      return { status: 'queued' };
    }
    throw e;
  }
}
