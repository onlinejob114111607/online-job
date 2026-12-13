import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLANS,
  extendPeriodEnd,
  hasFeature,
  monthlyRecurringRevenue,
  nextSubscriptionStatus,
  withinLimit,
  type Subscription,
} from '../src';

const DAY = 86_400_000;
const END = Date.UTC(2027, 0, 1);
const sub = (status: Subscription['status']): Subscription => ({
  planId: 'pro',
  status,
  trialEndsAt: null,
  currentPeriodEnd: new Date(END),
  graceDays: 3,
  period: 'monthly',
});

describe('nextSubscriptionStatus', () => {
  it('trial/active تبقى كما هي قبل نهاية الفترة', () => {
    expect(nextSubscriptionStatus(sub('trial'), END - DAY)).toBe('trial');
    expect(nextSubscriptionStatus(sub('active'), END - 1)).toBe('active');
  });
  it('بعد النهاية → past_due خلال فترة السماح', () => {
    expect(nextSubscriptionStatus(sub('active'), END)).toBe('past_due');
    expect(nextSubscriptionStatus(sub('trial'), END + 2 * DAY)).toBe('past_due');
    expect(nextSubscriptionStatus(sub('past_due'), END + 2 * DAY)).toBe('past_due');
  });
  it('بعد فترة السماح → suspended', () => {
    expect(nextSubscriptionStatus(sub('past_due'), END + 3 * DAY)).toBe('suspended');
    expect(nextSubscriptionStatus(sub('active'), END + 10 * DAY)).toBe('suspended');
  });
  it('suspended و cancelled لا تتغير تلقائيًا', () => {
    expect(nextSubscriptionStatus(sub('suspended'), END + 100 * DAY)).toBe('suspended');
    expect(nextSubscriptionStatus(sub('cancelled'), END - DAY)).toBe('cancelled');
  });
});

describe('extendPeriodEnd', () => {
  it('يمدد من النهاية الحالية إن لم تنتهِ', () => {
    expect(extendPeriodEnd(END, END - 5 * DAY, 'monthly')).toBe(Date.UTC(2027, 1, 1));
  });
  it('يمدد من الآن إن انتهت', () => {
    const now = Date.UTC(2027, 2, 10);
    expect(extendPeriodEnd(END, now, 'yearly')).toBe(Date.UTC(2028, 2, 10));
  });
});

describe('الباقات', () => {
  it('المميزات والحدود', () => {
    expect(hasFeature(DEFAULT_PLANS.starter, 'inventory')).toBe(false);
    expect(hasFeature(DEFAULT_PLANS.pro, 'inventory')).toBe(true);
    expect(hasFeature(null, 'vip')).toBe(false);
    expect(withinLimit(6, 5)).toBe(true);
    expect(withinLimit(6, 6)).toBe(false);
    expect(withinLimit(null, 1000)).toBe(true);
  });
  it('MRR يحسب النشط فقط ويقسم السنوي على 12', () => {
    const mrr = monthlyRecurringRevenue(
      [
        { status: 'active', planId: 'pro', period: 'monthly' },
        { status: 'active', planId: 'business', period: 'yearly' },
        { status: 'trial', planId: 'pro' },
        { status: 'suspended', planId: 'pro' },
      ],
      DEFAULT_PLANS,
    );
    expect(mrr).toBe(60_000 + Math.round(1_000_000 / 12));
  });
});
