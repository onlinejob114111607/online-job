import { fixedTimerState, type PricingSession } from '@playdesk/shared';

export interface GuardSession extends PricingSession {
  id: string;
  status: string;
  deviceId: string;
  warnSentAt: unknown;
  powerOffSentAt: unknown;
}

export interface LocalAction {
  sessionId: string;
  deviceId: string;
  action: 'warn' | 'power_off';
}

/** مهلة قبل أن يتصرف الوكيل محليًا وهو متصل (المجدول السحابي يعمل كل دقيقة) */
export const ONLINE_GRACE_MS = 75_000;

/**
 * وضع عدم الاتصال (القسم 9.3): نسخة محلية من جلسات الوقت المحدد الجارية،
 * وفحص كل 10 ثوانٍ يطفئ الشاشة في موعدها حتى لو انقطع النت.
 * - غير متصل: يتصرف فورًا.
 * - متصل: ينتظر ONLINE_GRACE_MS ليعطي الأولوية لأمر السحابة (لا تنبيه مزدوج).
 */
export class OfflineGuard {
  private sessions = new Map<string, GuardSession>();
  private handled = new Set<string>(); // `${sessionId}:${action}`
  private dueSince = new Map<string, number>();
  warningMinutes = 5;

  setSessions(list: ReadonlyArray<GuardSession>): void {
    this.sessions = new Map(list.map((s) => [s.id, s]));
    for (const s of list) {
      if (s.warnSentAt) this.handled.add(`${s.id}:warn`);
      if (s.powerOffSentAt) this.handled.add(`${s.id}:power_off`);
    }
  }

  /** تسجيل أمر نُفّذ من السحابة حتى لا يُكرر محليًا */
  markHandled(sessionId: string | null, action: string): void {
    if (sessionId) this.handled.add(`${sessionId}:${action}`);
  }

  tick(now: number, online: boolean): LocalAction[] {
    const out: LocalAction[] = [];
    for (const s of this.sessions.values()) {
      const state = fixedTimerState(s, this.warningMinutes, now);
      if (!state) continue;
      const action = state.expired ? 'power_off' : state.warnDue ? 'warn' : null;
      if (!action) continue;
      const key = `${s.id}:${action}`;
      if (this.handled.has(key)) continue;
      const since = this.dueSince.get(key) ?? now;
      this.dueSince.set(key, since);
      if (!online || now - since >= ONLINE_GRACE_MS) {
        this.handled.add(key);
        if (action === 'power_off') this.handled.add(`${s.id}:warn`);
        const deviceId = s.segments[s.segments.length - 1]?.deviceId ?? s.deviceId;
        out.push({ sessionId: s.id, deviceId, action });
      }
    }
    return out;
  }
}
