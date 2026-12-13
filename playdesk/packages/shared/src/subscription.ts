import type { PlanFeatures, Plan } from './schemas/platform';
import type { Subscription, SubscriptionStatus } from './schemas/tenant';
import { toMillis } from './time';

const DAY = 24 * 60 * 60 * 1000;

/**
 * الحالة التالية للاشتراك (القسم 8):
 * trial/active بعد انتهاء الفترة → past_due لمدة graceDays → suspended (قراءة فقط).
 * cancelled و suspended لا تتغير تلقائيًا.
 */
export function nextSubscriptionStatus(sub: Subscription, nowMs: number): SubscriptionStatus {
  const end = toMillis(sub.currentPeriodEnd);
  switch (sub.status) {
    case 'trial':
    case 'active':
      if (nowMs < end) return sub.status;
      return nowMs < end + sub.graceDays * DAY ? 'past_due' : 'suspended';
    case 'past_due':
      if (nowMs < end) return 'active';
      return nowMs < end + sub.graceDays * DAY ? 'past_due' : 'suspended';
    default:
      return sub.status;
  }
}

export type BillingPeriod = 'monthly' | 'yearly';

/** نهاية الفترة الجديدة بعد الدفع: تُضاف للنهاية الحالية إن لم تنتهِ، وإلا من الآن. */
export function extendPeriodEnd(
  currentEndMs: number,
  nowMs: number,
  period: BillingPeriod,
): number {
  const base = new Date(Math.max(currentEndMs, nowMs));
  if (period === 'monthly') base.setUTCMonth(base.getUTCMonth() + 1);
  else base.setUTCFullYear(base.getUTCFullYear() + 1);
  return base.getTime();
}

export function planPrice(plan: Plan, period: BillingPeriod): number {
  return period === 'monthly' ? plan.priceMonthlyPiasters : plan.priceYearlyPiasters;
}

export function hasFeature(plan: Plan | null | undefined, feature: keyof PlanFeatures): boolean {
  return plan?.features[feature] ?? false;
}

/** هل يُسمح بإضافة عنصر جديد مع الحد (null = غير محدود)؟ */
export function withinLimit(limit: number | null, currentCount: number): boolean {
  return limit === null || currentCount < limit;
}

/** الإيراد الشهري المتكرر (MRR) بالقرش من الاشتراكات النشطة. */
export function monthlyRecurringRevenue(
  tenants: ReadonlyArray<{ status: SubscriptionStatus; planId: string; period?: BillingPeriod }>,
  plans: Record<string, Plan>,
): number {
  let total = 0;
  for (const t of tenants) {
    if (t.status !== 'active' && t.status !== 'past_due') continue;
    const plan = plans[t.planId];
    if (!plan) continue;
    total +=
      t.period === 'yearly' ? Math.round(plan.priceYearlyPiasters / 12) : plan.priceMonthlyPiasters;
  }
  return total;
}
