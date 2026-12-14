import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * عنوان مشروع Supabase ومفتاحه العام anon (ليسا سرًا)
 * + حساب الوكيل بعد الاقتران (سري: الملف بصلاحية 600).
 */
export const configSchema = z.object({
  supabase: z.object({
    url: z.string().url(),
    anonKey: z.string().min(1),
  }),
  agent: z
    .object({
      tenantId: z.string(),
      agentId: z.string(),
      email: z.string().email(),
      password: z.string().min(1),
    })
    .nullable()
    .default(null),
  /** الشاشات السمارت */
  tv: z
    .object({
      /** منفذ صفحة الشعار على جهاز الوكيل */
      lockPort: z.number().int().min(1).max(65535).default(8787),
      /** عنوان جهاز الوكيل على شبكة المحل (افتراضيًا يُكتشف تلقائيًا) */
      lanHost: z.string().nullable().default(null),
      /** مسار برنامج adb (لشاشات أندرويد) */
      adbPath: z.string().default('adb'),
    })
    .default({}),
});
export type AgentConfig = z.infer<typeof configSchema>;

export const configPath = (): string =>
  process.env.PLAYDESK_AGENT_CONFIG ?? join(homedir(), '.playdesk-agent.json');

/** يقرأ الملف، ويكمل إعداد Supabase من متغيرات البيئة إن وُجدت. */
export function loadConfig(): AgentConfig {
  const path = configPath();
  const file: Record<string, unknown> = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : {};
  const env = process.env;
  const fileSupabase = (file.supabase ?? {}) as Record<string, unknown>;
  return configSchema.parse({
    ...file,
    supabase: {
      ...fileSupabase,
      ...(env.PLAYDESK_SUPABASE_URL && { url: env.PLAYDESK_SUPABASE_URL }),
      ...(env.PLAYDESK_SUPABASE_ANON_KEY && { anonKey: env.PLAYDESK_SUPABASE_ANON_KEY }),
    },
  });
}

export function saveConfig(c: AgentConfig): void {
  const path = configPath();
  writeFileSync(path, JSON.stringify(c, null, 2), { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // ويندوز لا يدعم chmod بنفس الطريقة
  }
}

/** مفاتيح اقتران الشاشات السمارت (بجانب ملف الإعداد). */
export const tvTokensPath = (): string => `${configPath().replace(/\.json$/, '')}-tv.json`;
