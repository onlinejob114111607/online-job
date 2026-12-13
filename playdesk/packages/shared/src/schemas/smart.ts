import { z } from 'zod';
import { idSchema, timestampSchema } from './common';

export const agentSchema = z.object({
  name: z.string().min(1),
  lastHeartbeatAt: timestampSchema.nullable(),
  version: z.string(),
  online: z.boolean(),
});

export const deviceCommandActionSchema = z.enum(['power_on', 'power_off', 'warn']);
export const deviceCommandStatusSchema = z.enum(['pending', 'done', 'failed']);

export const deviceCommandSchema = z.object({
  deviceId: idSchema,
  action: deviceCommandActionSchema,
  status: deviceCommandStatusSchema,
  createdAt: timestampSchema,
  executedAt: timestampSchema.nullable(),
  error: z.string().nullable(),
});

export type Agent = z.infer<typeof agentSchema>;
export type DeviceCommandAction = z.infer<typeof deviceCommandActionSchema>;
export type DeviceCommandStatus = z.infer<typeof deviceCommandStatusSchema>;
export type DeviceCommand = z.infer<typeof deviceCommandSchema>;
