import { z } from 'zod';
import { idSchema, timestampSchema } from './common';

export const agentSchema = z.object({
  name: z.string().min(1),
  lastHeartbeatAt: timestampSchema.nullable(),
  version: z.string(),
  online: z.boolean(),
  createdAt: timestampSchema.optional(),
});

/** كود اقتران مؤقت: pairingCodes/{code} (للسيرفر فقط) */
export const pairingCodeSchema = z.object({
  tenantId: idSchema,
  name: z.string().min(1),
  createdBy: idSchema,
  expiresAt: timestampSchema,
});

/** وكيل يعتبر متصلًا إن وصل نبضه خلال هذه المدة */
export const AGENT_ONLINE_WINDOW_MS = 90_000;
export const AGENT_HEARTBEAT_MS = 30_000;
/** عدد محاولات تنفيذ الأمر قبل اعتباره فاشلًا */
export const COMMAND_MAX_ATTEMPTS = 3;
/** الأوامر الأقدم من هذا تُتجاهل (لا نشغّل شاشة بأمر قديم بعد عودة النت) */
export const COMMAND_STALE_MS = 10 * 60_000;

export const deviceCommandActionSchema = z.enum(['power_on', 'power_off', 'warn']);
export const deviceCommandStatusSchema = z.enum(['pending', 'done', 'failed']);

export const deviceCommandSchema = z.object({
  deviceId: idSchema,
  action: deviceCommandActionSchema,
  status: deviceCommandStatusSchema,
  createdAt: timestampSchema,
  executedAt: timestampSchema.nullable(),
  error: z.string().nullable(),
  /** المرحلة 4 */
  sessionId: idSchema.nullable().default(null),
  attempts: z.number().int().nonnegative().default(0),
  agentId: idSchema.nullable().default(null),
});

export type Agent = z.infer<typeof agentSchema>;
export type PairingCode = z.infer<typeof pairingCodeSchema>;
export type DeviceCommandAction = z.infer<typeof deviceCommandActionSchema>;
export type DeviceCommandStatus = z.infer<typeof deviceCommandStatusSchema>;
export type DeviceCommand = z.infer<typeof deviceCommandSchema>;
