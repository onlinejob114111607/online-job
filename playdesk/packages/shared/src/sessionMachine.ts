import type { PlayMode } from './schemas/devices';
import type { SessionMode, SessionStatus } from './schemas/sessions';
import { toMillis, type TimestampLike } from './time';

/**
 * انتقالات حالة الجلسة كدوال نقية (القسم 7). تُستخدم في Cloud Functions،
 * وتُختبر بدون قاعدة بيانات. كل الطوابع الناتجة بالميلي ثانية؛ السيرفر يحوّلها إلى timestamptz.
 */

export interface TimelineSegment {
  deviceId: string;
  playMode: PlayMode;
  ratePerHour: number;
  startedAt: number;
  endedAt: number | null;
}
export interface TimelinePause {
  startedAt: number;
  endedAt: number | null;
}
export interface Timeline {
  status: SessionStatus;
  mode: SessionMode;
  plannedMinutes: number | null;
  segments: TimelineSegment[];
  pauses: TimelinePause[];
}

export interface TimelineInput {
  status: SessionStatus;
  mode: SessionMode;
  plannedMinutes: number | null;
  segments: ReadonlyArray<{
    deviceId: string;
    playMode: PlayMode;
    ratePerHour: number;
    startedAt: TimestampLike;
    endedAt: TimestampLike | null;
  }>;
  pauses: ReadonlyArray<{ startedAt: TimestampLike; endedAt: TimestampLike | null }>;
}

export type TransitionErrorCode =
  | 'not_running'
  | 'not_paused'
  | 'not_active'
  | 'not_fixed'
  | 'time_order'
  | 'same_target'
  | 'invalid';

export class SessionTransitionError extends Error {
  constructor(
    readonly code: TransitionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SessionTransitionError';
  }
}

const ms = (t: TimestampLike | null): number | null => (t === null ? null : toMillis(t));

export function toTimeline(s: TimelineInput): Timeline {
  return {
    status: s.status,
    mode: s.mode,
    plannedMinutes: s.plannedMinutes,
    segments: s.segments.map((x) => ({
      deviceId: x.deviceId,
      playMode: x.playMode,
      ratePerHour: x.ratePerHour,
      startedAt: toMillis(x.startedAt),
      endedAt: ms(x.endedAt),
    })),
    pauses: s.pauses.map((p) => ({ startedAt: toMillis(p.startedAt), endedAt: ms(p.endedAt) })),
  };
}

/** آخر لحظة حدث فيها تغيير في الجلسة. أي عملية جديدة يجب أن تكون بعدها. */
export function lastEventAt(t: Timeline): number {
  let last = 0;
  for (const s of t.segments) last = Math.max(last, s.startedAt, s.endedAt ?? 0);
  for (const p of t.pauses) last = Math.max(last, p.startedAt, p.endedAt ?? 0);
  return last;
}

function assertAfter(t: Timeline, at: number): void {
  if (at < lastEventAt(t)) {
    throw new SessionTransitionError('time_order', 'وقت العملية أقدم من آخر عملية على الجلسة');
  }
}

function currentSegment(t: Timeline): TimelineSegment {
  const seg = t.segments[t.segments.length - 1];
  if (!seg || seg.endedAt !== null) {
    throw new SessionTransitionError('invalid', 'الجلسة لا تحتوي على مقطع مفتوح');
  }
  return seg;
}

export function startTimeline(args: {
  at: number;
  deviceId: string;
  playMode: PlayMode;
  ratePerHour: number;
  mode: SessionMode;
  plannedMinutes: number | null;
}): Timeline {
  if (args.mode === 'fixed' && (args.plannedMinutes === null || args.plannedMinutes <= 0)) {
    throw new SessionTransitionError('invalid', 'حدد مدة الوقت المحدد');
  }
  return {
    status: 'running',
    mode: args.mode,
    plannedMinutes: args.mode === 'fixed' ? args.plannedMinutes : null,
    segments: [
      {
        deviceId: args.deviceId,
        playMode: args.playMode,
        ratePerHour: args.ratePerHour,
        startedAt: args.at,
        endedAt: null,
      },
    ],
    pauses: [],
  };
}

export function pauseTimeline(t: Timeline, at: number): Timeline {
  if (t.status !== 'running')
    throw new SessionTransitionError('not_running', 'الجلسة ليست قيد التشغيل');
  assertAfter(t, at);
  return { ...t, status: 'paused', pauses: [...t.pauses, { startedAt: at, endedAt: null }] };
}

export function resumeTimeline(t: Timeline, at: number): Timeline {
  if (t.status !== 'paused') throw new SessionTransitionError('not_paused', 'الجلسة ليست موقوفة');
  assertAfter(t, at);
  return {
    ...t,
    status: 'running',
    pauses: t.pauses.map((p) => (p.endedAt === null ? { ...p, endedAt: at } : p)),
  };
}

/** نقل لجهاز آخر و/أو تغيير نمط اللعب: يُغلق المقطع الحالي ويُفتح مقطع جديد بالسعر الجديد. */
export function transferTimeline(
  t: Timeline,
  at: number,
  target: { deviceId: string; playMode: PlayMode; ratePerHour: number },
): Timeline {
  if (t.status !== 'running' && t.status !== 'paused') {
    throw new SessionTransitionError('not_active', 'الجلسة منتهية');
  }
  assertAfter(t, at);
  const seg = currentSegment(t);
  if (seg.deviceId === target.deviceId && seg.playMode === target.playMode) {
    throw new SessionTransitionError('same_target', 'لا يوجد تغيير في الجهاز أو نمط اللعب');
  }
  return {
    ...t,
    segments: [
      ...t.segments.slice(0, -1),
      { ...seg, endedAt: at },
      { ...target, startedAt: at, endedAt: null },
    ],
  };
}

export function extendTimeline(t: Timeline, addMinutes: number): Timeline {
  if (t.status !== 'running' && t.status !== 'paused') {
    throw new SessionTransitionError('not_active', 'الجلسة منتهية');
  }
  if (t.mode !== 'fixed' || t.plannedMinutes === null) {
    throw new SessionTransitionError('not_fixed', 'التمديد متاح للوقت المحدد فقط');
  }
  if (!Number.isInteger(addMinutes) || addMinutes <= 0) {
    throw new SessionTransitionError('invalid', 'مدة التمديد غير صالحة');
  }
  return { ...t, plannedMinutes: t.plannedMinutes + addMinutes };
}

export function endTimeline(t: Timeline, at: number): Timeline {
  if (t.status !== 'running' && t.status !== 'paused') {
    throw new SessionTransitionError('not_active', 'الجلسة منتهية بالفعل');
  }
  assertAfter(t, at);
  return {
    ...t,
    status: 'ended',
    segments: t.segments.map((s) => (s.endedAt === null ? { ...s, endedAt: at } : s)),
    pauses: t.pauses.map((p) => (p.endedAt === null ? { ...p, endedAt: at } : p)),
  };
}

export function cancelTimeline(t: Timeline, at: number): Timeline {
  const ended = endTimeline(t, at);
  return { ...ended, status: 'cancelled' };
}

/** الجهاز الحالي للجلسة (آخر مقطع). */
export function currentDeviceId(t: Timeline): string {
  const seg = t.segments[t.segments.length - 1];
  if (!seg) throw new SessionTransitionError('invalid', 'جلسة بلا مقاطع');
  return seg.deviceId;
}
