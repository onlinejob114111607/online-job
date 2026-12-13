import { z } from 'zod';
import { idSchema, piastersSchema } from './common';

export const playModeSchema = z.enum(['single', 'multi']);

export const deviceTypeSchema = z.object({
  name: z.string().min(1),
  /** سعر الساعة بالقرش */
  rates: z.object({ single: piastersSchema, multi: piastersSchema }),
  sortOrder: z.number().int(),
});

export const deviceStatusSchema = z.enum(['available', 'busy', 'reserved', 'maintenance']);

export const controllerKindSchema = z.enum(['tasmota', 'sonoff_diy', 'esp32']);

export const deviceControllerSchema = z.object({
  kind: controllerKindSchema,
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).nullable(),
  deviceKey: z.string().nullable(),
});

export const deviceSchema = z.object({
  label: z.string().min(1),
  typeId: idSchema,
  status: deviceStatusSchema,
  currentSessionId: idSchema.nullable(),
  controller: deviceControllerSchema.nullable(),
  sortOrder: z.number().int(),
});

export type PlayMode = z.infer<typeof playModeSchema>;
export type DeviceType = z.infer<typeof deviceTypeSchema>;
export type DeviceStatus = z.infer<typeof deviceStatusSchema>;
export type ControllerKind = z.infer<typeof controllerKindSchema>;
export type DeviceController = z.infer<typeof deviceControllerSchema>;
export type Device = z.infer<typeof deviceSchema>;
