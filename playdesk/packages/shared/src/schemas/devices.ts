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

export const controllerKindSchema = z.enum([
  'tasmota',
  'sonoff_diy',
  'esp32',
  // شاشات سمارت عبر الشبكة: لا قطع كهرباء — «قفل» = عرض الشعار أو الواجهة الرئيسية، «فتح» = الرجوع لمدخل HDMI
  'android_tv',
  'samsung_tv',
  'lg_tv',
]);

/** عند انتهاء الوقت على شاشة سمارت: عرض شعار المحل أو الخروج للواجهة الرئيسية للتلفزيون. */
export const screenLockModeSchema = z.enum(['logo', 'home']);

export const deviceControllerSchema = z.object({
  kind: controllerKindSchema,
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).nullable(),
  deviceKey: z.string().nullable(),
  /** الشاشات السمارت: رقم مدخل HDMI الموصول به البلايستيشن (1-4) */
  hdmiInput: z.number().int().min(1).max(4).nullable().default(null),
  /** الشاشات السمارت: ماذا يظهر عند انتهاء الوقت */
  lockMode: screenLockModeSchema.default('home'),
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
export type ScreenLockMode = z.infer<typeof screenLockModeSchema>;

export const TV_CONTROLLER_KINDS: ReadonlyArray<ControllerKind> = [
  'android_tv',
  'samsung_tv',
  'lg_tv',
];
export const isTvController = (k: ControllerKind) => TV_CONTROLLER_KINDS.includes(k);
export type DeviceController = z.infer<typeof deviceControllerSchema>;
/** كما يُكتب (الحقول الجديدة اختيارية بقيمها الافتراضية) */
export type DeviceControllerInput = z.input<typeof deviceControllerSchema>;
export type Device = z.infer<typeof deviceSchema>;
