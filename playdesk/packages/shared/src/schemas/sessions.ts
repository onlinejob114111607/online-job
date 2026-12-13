import { z } from 'zod';
import { businessDaySchema, idSchema, piastersSchema, timestampSchema } from './common';
import { playModeSchema } from './devices';

export const sessionModeSchema = z.enum(['open', 'fixed']);
export const sessionStatusSchema = z.enum(['running', 'paused', 'ended', 'cancelled']);

export const sessionSegmentSchema = z.object({
  deviceId: idSchema,
  playMode: playModeSchema,
  /** سعر الساعة بالقرش، منسوخ وقت بداية المقطع */
  ratePerHour: piastersSchema,
  startedAt: timestampSchema,
  endedAt: timestampSchema.nullable(),
});

export const pauseSchema = z.object({
  startedAt: timestampSchema,
  endedAt: timestampSchema.nullable(),
});

export const sessionSchema = z
  .object({
    deviceId: idSchema,
    deviceTypeId: idSchema,
    shiftId: idSchema,
    businessDay: businessDaySchema,
    mode: sessionModeSchema,
    plannedMinutes: z.number().int().positive().nullable(),
    segments: z.array(sessionSegmentSchema).min(1),
    pauses: z.array(pauseSchema),
    status: sessionStatusSchema,
    timeChargePiasters: piastersSchema,
    orderIds: z.array(idSchema),
    customerId: idSchema.nullable(),
    /** المرحلة 3: الحجز الذي بدأت منه الجلسة */
    reservationId: idSchema.nullable().default(null),
    /** المرحلة 4: متى أُرسل أمر التحذير/الإطفاء للوقت المحدد */
    warnSentAt: timestampSchema.nullable().default(null),
    powerOffSentAt: timestampSchema.nullable().default(null),
    startedBy: idSchema,
    endedBy: idSchema.nullable(),
    startedAt: timestampSchema,
    endedAt: timestampSchema.nullable(),
    cancelReason: z.string().nullable(),
  })
  .refine((s) => (s.mode === 'fixed') === (s.plannedMinutes !== null), {
    message: 'plannedMinutes مطلوب في الوقت المحدد فقط',
    path: ['plannedMinutes'],
  })
  .refine((s) => s.status !== 'cancelled' || (s.cancelReason ?? '').trim().length > 0, {
    message: 'إلغاء الجلسة يتطلب سببًا',
    path: ['cancelReason'],
  });

export type SessionMode = z.infer<typeof sessionModeSchema>;
export type SessionStatus = z.infer<typeof sessionStatusSchema>;
export type SessionSegment = z.infer<typeof sessionSegmentSchema>;
export type Pause = z.infer<typeof pauseSchema>;
export type Session = z.infer<typeof sessionSchema>;
