/** أي طابع زمني يمكن تحويله إلى ميلي ثانية: Firestore Timestamp (web أو admin)، Date، أو رقم. */
export type TimestampLike = { toMillis(): number } | Date | number;

export function toMillis(ts: TimestampLike): number {
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  return ts.toMillis();
}

export const DEFAULT_TIMEZONE = 'Africa/Cairo';
export const DEFAULT_BUSINESS_DAY_START_HOUR = 6;

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = partsFormatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatterCache.set(timeZone, f);
  }
  return f;
}

/** التاريخ والساعة المحلية في منطقة زمنية معينة. */
export function localDateHour(
  ts: TimestampLike,
  timeZone: string = DEFAULT_TIMEZONE,
): { year: number; month: number; day: number; hour: number } {
  const parts = formatterFor(timeZone).formatToParts(new Date(toMillis(ts)));
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const p = parts.find((x) => x.type === type);
    if (!p) throw new Error(`تعذر قراءة ${type} من التاريخ`);
    return Number(p.value);
  };
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

/**
 * يوم العمل بصيغة "YYYY-MM-DD".
 * أي لحظة قبل ساعة بداية يوم العمل (افتراضيًا 6 ص بتوقيت القاهرة) تُحسب على اليوم السابق،
 * فجلسة بدأت 1:00 فجرًا يوم 14 تُسجَّل على يوم العمل 13.
 */
export function businessDayOf(
  ts: TimestampLike,
  startHour: number = DEFAULT_BUSINESS_DAY_START_HOUR,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  if (!Number.isInteger(startHour) || startHour < 0 || startHour > 23) {
    throw new RangeError('ساعة بداية يوم العمل يجب أن تكون بين 0 و 23');
  }
  const { year, month, day, hour } = localDateHour(ts, timeZone);
  // نستخدم UTC كتقويم مجرد لطرح يوم بأمان عبر الشهور والسنوات.
  const d = new Date(Date.UTC(year, month - 1, day));
  if (hour < startHour) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
