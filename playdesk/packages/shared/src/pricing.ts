import type { BillingRounding } from './schemas/tenant';
import type { PlayMode } from './schemas/devices';
import type { SessionMode } from './schemas/sessions';
import { toMillis, type TimestampLike } from './time';

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

export interface PricingSegment {
  deviceId?: string;
  playMode?: PlayMode;
  /** سعر الساعة بالقرش، منسوخ وقت بداية المقطع */
  ratePerHour: number;
  startedAt: TimestampLike;
  endedAt: TimestampLike | null;
}

export interface PricingPause {
  startedAt: TimestampLike;
  endedAt: TimestampLike | null;
}

export interface PricingSession {
  mode?: SessionMode;
  plannedMinutes?: number | null;
  segments: ReadonlyArray<PricingSegment>;
  pauses: ReadonlyArray<PricingPause>;
}

export interface PricingSettings {
  billingRounding: BillingRounding;
  minimumChargeMinutes: number;
}

export interface SegmentCharge {
  segmentIndex: number;
  /** الدقائق المحتسبة لهذا المقطع (قد تكون كسرية؛ للعرض) */
  minutes: number;
  /** الوقت الفعلي للعب في المقطع بعد طرح الإيقاف */
  activeMs: number;
  /** الوقت المحتسب بعد توزيع الحد الأدنى/التقريب */
  billedMs: number;
  ratePerHour: number;
  chargePiasters: number;
}

export interface TimeCharge {
  /** إجمالي الدقائق المحتسبة بعد الحد الأدنى والتقريب (عدد صحيح) */
  billableMinutes: number;
  /** إجمالي وقت اللعب الفعلي بالميلي ثانية (للمؤقت الحي) */
  activeMs: number;
  chargePiasters: number;
  breakdown: SegmentCharge[];
}

export const ROUNDING_STEP_MINUTES: Record<BillingRounding, number> = {
  minute: 1,
  '5min': 5,
  '15min': 15,
};

type Interval = readonly [start: number, end: number];

/** دمج فترات الإيقاف المتداخلة، مع اعتبار الإيقاف الجاري منتهيًا عند now. */
function normalizePauses(pauses: ReadonlyArray<PricingPause>, nowMs: number): Interval[] {
  const intervals = pauses
    .map((p): Interval => [toMillis(p.startedAt), p.endedAt === null ? nowMs : toMillis(p.endedAt)])
    .map(([s, e]): Interval => [s, Math.min(e, nowMs)])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const [s, e] of intervals) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

function overlapMs(pauses: ReadonlyArray<Interval>, start: number, end: number): number {
  let total = 0;
  for (const [s, e] of pauses) {
    const o = Math.min(e, end) - Math.max(s, start);
    if (o > 0) total += o;
  }
  return total;
}

/**
 * يحسب تكلفة وقت اللعب لجلسة. نفس الدالة تُستخدم للعرض الحي في الواجهة وللحساب النهائي في Functions.
 *
 * القواعد (القسم 6 في CLAUDE.md):
 * 1. دقائق كل مقطع = (endedAt ?? now) − startedAt − فترات الإيقاف المتداخلة معه.
 * 2. تكلفة المقطع = الوقت × سعر الساعة، بالقرش، مقرّبة لأقرب قرش.
 * 3. بعد الجمع: تطبيق الحد الأدنى ثم التقريب للأعلى حسب billingRounding.
 *    الدقائق الإضافية الناتجة عن الحد الأدنى/التقريب تُحتسب بسعر **آخر مقطع** (السعر الحالي).
 * 4. وقت محدد (fixed): لا يُحتسب أكثر من plannedMinutes حتى لو ظلت الجلسة مفتوحة بانتظار الدفع.
 *
 * التقريب يتم على الثواني الكاملة (أجزاء الثانية تُهمل قبل التقريب للأعلى).
 */
export function calculateTimeCharge(
  session: PricingSession,
  settings: PricingSettings,
  now: TimestampLike,
): TimeCharge {
  const nowMs = toMillis(now);
  const pauses = normalizePauses(session.pauses, nowMs);

  // 1) الوقت الفعلي لكل مقطع
  const activePerSegment = session.segments.map((seg) => {
    const start = toMillis(seg.startedAt);
    const end = Math.min(seg.endedAt === null ? nowMs : toMillis(seg.endedAt), nowMs);
    if (end <= start) return 0;
    return Math.max(0, end - start - overlapMs(pauses, start, end));
  });

  // 4) سقف الوقت المحدد
  const isFixed = session.mode === 'fixed' && session.plannedMinutes != null;
  if (isFixed) {
    let budget = (session.plannedMinutes as number) * MS_PER_MINUTE;
    for (let i = 0; i < activePerSegment.length; i++) {
      const v = Math.min(activePerSegment[i] as number, budget);
      activePerSegment[i] = v;
      budget -= v;
    }
  }

  const activeMs = activePerSegment.reduce((a, b) => a + b, 0);

  if (session.segments.length === 0) {
    return { billableMinutes: 0, activeMs: 0, chargePiasters: 0, breakdown: [] };
  }

  // 3) الحد الأدنى ثم التقريب للأعلى
  const step = ROUNDING_STEP_MINUTES[settings.billingRounding];
  const rawMinutes = Math.floor(activeMs / MS_PER_SECOND) / 60;
  let billableMinutes =
    Math.ceil(Math.max(rawMinutes, settings.minimumChargeMinutes) / step) * step;
  if (isFixed) billableMinutes = Math.min(billableMinutes, session.plannedMinutes as number);

  // توزيع الفرق (موجب غالبًا، وسالب بأقل من ثانية بسبب إهمال أجزاء الثانية)
  const billedPerSegment = [...activePerSegment];
  let extra = billableMinutes * MS_PER_MINUTE - activeMs;
  for (let i = billedPerSegment.length - 1; i >= 0 && extra !== 0; i--) {
    const current = billedPerSegment[i] as number;
    const next = Math.max(0, current + extra);
    extra -= next - current;
    billedPerSegment[i] = next;
  }

  // 2) التكلفة بالقرش
  const breakdown: SegmentCharge[] = session.segments.map((seg, i) => {
    const billedMs = billedPerSegment[i] as number;
    return {
      segmentIndex: i,
      minutes: billedMs / MS_PER_MINUTE,
      activeMs: activePerSegment[i] as number,
      billedMs,
      ratePerHour: seg.ratePerHour,
      chargePiasters: Math.round((billedMs * seg.ratePerHour) / MS_PER_HOUR),
    };
  });

  return {
    billableMinutes,
    activeMs,
    chargePiasters: breakdown.reduce((sum, b) => sum + b.chargePiasters, 0),
    breakdown,
  };
}

/** الوقت المتبقي في جلسة الوقت المحدد (بالميلي ثانية)، أو null للوقت المفتوح. */
export function fixedRemainingMs(session: PricingSession, now: TimestampLike): number | null {
  if (session.mode !== 'fixed' || session.plannedMinutes == null) return null;
  const { activeMs } = calculateTimeCharge(
    session,
    { billingRounding: 'minute', minimumChargeMinutes: 0 },
    now,
  );
  return Math.max(0, session.plannedMinutes * MS_PER_MINUTE - activeMs);
}

/** تنسيق مؤقت: 3725000 → "01:02:05" */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / MS_PER_SECOND));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}
