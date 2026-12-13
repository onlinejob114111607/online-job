import { z } from 'zod';

/** طابع زمني مخزّن في Firestore (Timestamp من أي SDK، أو Date). */
export const timestampSchema = z.custom<{ toMillis(): number } | Date>(
  (v) =>
    v instanceof Date ||
    (typeof v === 'object' &&
      v !== null &&
      typeof (v as { toMillis?: unknown }).toMillis === 'function'),
  { message: 'طابع زمني غير صالح' },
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
