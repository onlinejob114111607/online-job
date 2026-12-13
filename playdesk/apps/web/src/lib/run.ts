import type { CallableName } from '@playdesk/shared';
import { call, type CallResult } from './api';
import { toast } from '../store/toast';
import { ar } from '../i18n/ar';

/** تنفيذ عملية مع عرض النتيجة/الخطأ للمستخدم. يُرجع null عند الفشل. */
export async function run<N extends CallableName>(
  name: N,
  input: Parameters<typeof call<N>>[1],
  successText?: string,
): Promise<CallResult<N> | null> {
  try {
    const r = await call(name, input);
    if (r.status === 'queued') toast.info(ar.offline.queued);
    else if (successText) toast.success(successText);
    return r;
  } catch (e) {
    toast.error((e as Error).message || ar.errors.generic);
    return null;
  }
}
