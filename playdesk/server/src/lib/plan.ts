import { DEFAULT_PLANS, hasFeature, planSchema, type Plan, type PlanFeatures, type Tenant } from '@playdesk/shared';
import { db, type Sql } from './db';
import { fail } from './errors';

/** باقة المحل (من جدول plans، أو الافتراضية إن لم تُنشأ بعد). */
export async function getPlan(tx: Sql | null, planId: string): Promise<Plan> {
  const sql = tx ?? db();
  const [row] = await sql`select * from plans where id = ${planId}`;
  if (row) return planSchema.parse(row);
  const fallback = DEFAULT_PLANS[planId as keyof typeof DEFAULT_PLANS];
  if (!fallback) fail('failed-precondition', 'باقة الاشتراك غير معروفة');
  return fallback;
}

export function requireFeature(plan: Plan, feature: keyof PlanFeatures): void {
  if (!hasFeature(plan, feature)) {
    fail('failed-precondition', `هذه الميزة غير متاحة في باقة ${plan.displayName} — رقّي باقتك`);
  }
}

export async function tenantPlan(tx: Sql | null, tenant: Tenant): Promise<Plan> {
  return getPlan(tx, tenant.subscription.planId);
}
