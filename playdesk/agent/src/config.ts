import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

/** إعداد مشروع Firebase (عام وليس سرًا) + بيانات الوكيل بعد الاقتران (سرية: الملف بصلاحية 600). */
export const configSchema = z.object({
  firebase: z.object({
    apiKey: z.string().min(1),
    authDomain: z.string().optional(),
    projectId: z.string().min(1),
    appId: z.string().optional(),
  }),
  region: z.string().default('europe-west1'),
  useEmulators: z.boolean().default(false),
  agent: z
    .object({ tenantId: z.string(), agentId: z.string(), secret: z.string() })
    .nullable()
    .default(null),
});
export type AgentConfig = z.infer<typeof configSchema>;

export const configPath = (): string =>
  process.env.PLAYDESK_AGENT_CONFIG ?? join(homedir(), '.playdesk-agent.json');

/** يقرأ الملف، ويكمل إعداد Firebase من متغيرات البيئة إن وُجدت. */
export function loadConfig(): AgentConfig {
  const path = configPath();
  const file: Record<string, unknown> = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : {};
  const env = process.env;
  const fileFirebase = (file.firebase ?? {}) as Record<string, unknown>;
  return configSchema.parse({
    ...file,
    firebase: {
      ...fileFirebase,
      ...(env.PLAYDESK_FIREBASE_API_KEY && { apiKey: env.PLAYDESK_FIREBASE_API_KEY }),
      ...(env.PLAYDESK_FIREBASE_PROJECT_ID && { projectId: env.PLAYDESK_FIREBASE_PROJECT_ID }),
      ...(env.PLAYDESK_FIREBASE_AUTH_DOMAIN && { authDomain: env.PLAYDESK_FIREBASE_AUTH_DOMAIN }),
      ...(env.PLAYDESK_FIREBASE_APP_ID && { appId: env.PLAYDESK_FIREBASE_APP_ID }),
    },
    ...(env.PLAYDESK_USE_EMULATORS && { useEmulators: env.PLAYDESK_USE_EMULATORS === 'true' }),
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
