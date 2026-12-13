import { fixedRemainingMs, type PricingSession } from './pricing';
import type { TimestampLike } from './time';

export interface FixedTimerState {
  remainingMs: number;
  /** حان وقت التحذير (قبل النهاية بـ warningBeforeEndMinutes) */
  warnDue: boolean;
  /** انتهى الوقت: يجب إطفاء الشاشة */
  expired: boolean;
}

/**
 * حالة مؤقت الجلسة ذات الوقت المحدد (القسم 7)، تُستخدم في الـ Function المجدولة وفي الوكيل المحلي
 * (وضع عدم الاتصال) بنفس المنطق. الجلسة الموقوفة مؤقتًا لا تنتهي.
 */
export function fixedTimerState(
  session: PricingSession & { status: string },
  warningBeforeEndMinutes: number,
  now: TimestampLike,
): FixedTimerState | null {
  if (session.status !== 'running') return null;
  const remainingMs = fixedRemainingMs(session, now);
  if (remainingMs === null) return null;
  return {
    remainingMs,
    warnDue:
      warningBeforeEndMinutes > 0 &&
      remainingMs <= warningBeforeEndMinutes * 60_000 &&
      remainingMs > 0,
    expired: remainingMs <= 0,
  };
}

/** هل الوكيل متصل (نبض حديث)؟ */
export function isAgentOnline(
  lastHeartbeatMs: number | null,
  nowMs: number,
  windowMs = 90_000,
): boolean {
  return lastHeartbeatMs !== null && nowMs - lastHeartbeatMs <= windowMs;
}
