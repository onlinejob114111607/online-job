/**
 * قراءة متغيرات البيئة في Node (الاختبارات) و Deno (Supabase Edge Functions).
 * نقطة دخول Deno تمرّر Deno.env.get عبر setEnvSource.
 */
type Source = (name: string) => string | undefined;

let source: Source = (name) =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name];

export function setEnvSource(fn: Source): void {
  source = fn;
}

export function env(name: string): string | undefined {
  const v = source(name);
  return v === undefined || v === '' ? undefined : v;
}

export function requireEnv(name: string): string {
  const v = env(name);
  if (!v) throw new Error(`متغير البيئة ${name} غير مضبوط`);
  return v;
}
