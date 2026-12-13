import type { ZodError } from 'zod';
import { SessionTransitionError } from '@playdesk/shared';

/** رموز الأخطاء التي ترجعها Edge Function للواجهة (الواجهة تعتمد عليها). */
export type ErrorCode =
  | 'invalid-argument'
  | 'failed-precondition'
  | 'not-found'
  | 'already-exists'
  | 'permission-denied'
  | 'unauthenticated'
  | 'resource-exhausted'
  | 'deadline-exceeded'
  | 'unavailable'
  | 'internal';

const HTTP_STATUS: Record<ErrorCode, number> = {
  'invalid-argument': 400,
  'failed-precondition': 412,
  'not-found': 404,
  'already-exists': 409,
  'permission-denied': 403,
  unauthenticated: 401,
  'resource-exhausted': 429,
  'deadline-exceeded': 410,
  unavailable: 503,
  internal: 500,
};

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
  get status(): number {
    return HTTP_STATUS[this.code];
  }
}

export function fail(code: ErrorCode, message: string): never {
  throw new AppError(code, message);
}

/** أخطاء Postgres الشائعة (postgres.js يضع الرمز في e.code). */
function pgCode(e: unknown): string | null {
  if (typeof e === 'object' && e !== null && 'code' in e && 'severity' in e) {
    const c = (e as { code: unknown }).code;
    return typeof c === 'string' ? c : null;
  }
  return null;
}

/** يحوّل أي خطأ إلى AppError برسالة عربية واضحة. */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof SessionTransitionError) return new AppError('failed-precondition', e.message);
  // بالاسم وليس instanceof: قد توجد نسختان من zod (الحزمة المشتركة والسيرفر)
  if (e instanceof Error && e.name === 'ZodError' && Array.isArray((e as ZodError).issues)) {
    const first = (e as ZodError).issues[0];
    const where = first?.path.join('.') ?? '';
    return new AppError(
      'invalid-argument',
      `بيانات غير صالحة${where ? ` (${where})` : ''}: ${first?.message ?? ''}`,
    );
  }
  switch (pgCode(e)) {
    case '22P02': // معرّف بصيغة غير صالحة (uuid)
      return new AppError('not-found', 'العنصر غير موجود');
    case '23505':
      return new AppError('already-exists', 'العنصر موجود بالفعل');
    case '23503':
      return new AppError('failed-precondition', 'العنصر مرتبط ببيانات أخرى');
    case '23514':
      return new AppError('invalid-argument', 'بيانات غير صالحة');
    case '40001':
    case '40P01':
      return new AppError('unavailable', 'تعارض مؤقت، حاول مرة أخرى');
  }
  console.error(e);
  return new AppError('internal', 'حدث خطأ غير متوقع، حاول مرة أخرى');
}
