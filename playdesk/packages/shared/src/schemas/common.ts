import { z } from 'zod';

/**
 * طابع زمني: Postgres يعيده كـ Date (postgres.js) أو نص ISO (supabase-js / jsonb)، ويُحوَّل دائمًا إلى Date.
 * يقبل أيضًا رقم ms.
 */
export const timestampSchema = z.preprocess(
  (v) => (typeof v === 'string' || typeof v === 'number' ? new Date(v) : v),
  z.date({ message: 'طابع زمني غير صالح' }),
);

/** مبلغ بالقرش: عدد صحيح غير سالب. */
export const piastersSchema = z.number().int().nonnegative();

/** مبلغ بالقرش قد يكون سالبًا (فروقات الوردية). */
export const signedPiastersSchema = z.number().int();

export const idSchema = z.string().min(1);

/** "YYYY-MM-DD" */
export const businessDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة يوم العمل YYYY-MM-DD');

/** "HH:mm" */
export const clockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'صيغة الوقت HH:mm');
