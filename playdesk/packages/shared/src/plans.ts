import type { Plan, PlanName } from './schemas/platform';

/** الباقات الافتراضية (القسم 8). المبالغ بالقرش. */
export const DEFAULT_PLANS: Record<PlanName, Plan> = {
  starter: {
    name: 'starter',
    displayName: 'ستارتر',
    priceMonthlyPiasters: 30_000,
    priceYearlyPiasters: 300_000,
    limits: { maxDevices: 6, maxUsers: 2, maxBranches: 1 },
    features: {
      inventory: false,
      vip: false,
      shifts: false,
      fullReports: false,
      multiBranch: false,
      ownerApp: false,
      loyalty: false,
      printing: false,
      smartControl: false,
    },
    active: true,
  },
  pro: {
    name: 'pro',
    displayName: 'برو',
    priceMonthlyPiasters: 60_000,
    priceYearlyPiasters: 600_000,
    limits: { maxDevices: 15, maxUsers: 5, maxBranches: 1 },
    features: {
      inventory: true,
      vip: true,
      shifts: true,
      fullReports: true,
      multiBranch: false,
      ownerApp: false,
      loyalty: false,
      printing: false,
      smartControl: false,
    },
    active: true,
  },
  business: {
    name: 'business',
    displayName: 'بيزنس',
    priceMonthlyPiasters: 100_000,
    priceYearlyPiasters: 1_000_000,
    limits: { maxDevices: null, maxUsers: null, maxBranches: 10 },
    features: {
      inventory: true,
      vip: true,
      shifts: true,
      fullReports: true,
      multiBranch: true,
      ownerApp: true,
      loyalty: true,
      printing: true,
      smartControl: true,
    },
    active: true,
  },
};

export const TRIAL_DAYS = 14;
export const TRIAL_PLAN: PlanName = 'pro';
