import { DriverError } from './types';

export const HTTP_TIMEOUT_MS = 5_000;

/** طلب HTTP على الشبكة المحلية مع مهلة، ويرمي DriverError برسالة عربية واضحة. */
export async function request(
  url: string,
  init: RequestInit = {},
  timeoutMs = HTTP_TIMEOUT_MS,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const name = (e as Error).name;
    throw new DriverError(
      name === 'TimeoutError' || name === 'AbortError'
        ? `لا يوجد رد من ${new URL(url).host} خلال ${timeoutMs / 1000} ث`
        : `تعذر الاتصال بـ ${new URL(url).host}: ${(e as Error).message}`,
    );
  }
  if (res.status === 401 || res.status === 403)
    throw new DriverError('مفتاح الجهاز (X-Key) غير صحيح');
  if (!res.ok) throw new DriverError(`الجهاز رد بخطأ HTTP ${res.status}`);
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function baseUrl(host: string, port: number | null, defaultPort?: number): string {
  const p = port ?? defaultPort;
  return `http://${host}${p && p !== 80 ? `:${p}` : ''}`;
}
