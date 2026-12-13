import { formatPiasters, monthlyRecurringRevenue } from '@playdesk/shared';
import { ar } from '../ar';
import { usePaymentRequests, usePlans, useTenants } from '../data';
import { Stat } from '../ui';

export function Dashboard() {
  const { rows: all, loading } = useTenants();
  // الفروع تتبع اشتراك المحل الرئيسي فلا تُحسب مرتين
  const tenants = all.filter((t) => !t.parentTenantId);
  const { plans } = usePlans();
  const { rows: requests } = usePaymentRequests();

  if (loading) return <div className="text-white/60">{ar.common.loading}</div>;

  const count = (s: string) => tenants.filter((t) => t.subscription.status === s).length;
  const mrr = monthlyRecurringRevenue(
    tenants.map((t) => ({
      status: t.subscription.status,
      planId: t.subscription.planId,
      period: t.subscription.period,
    })),
    plans,
  );

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label={ar.stats.mrr} value={formatPiasters(mrr)} accent />
      <Stat label={ar.stats.tenants} value={String(tenants.length)} />
      <Stat label={ar.stats.active} value={String(count('active'))} />
      <Stat label={ar.stats.trial} value={String(count('trial'))} />
      <Stat label={ar.stats.pastDue} value={String(count('past_due'))} />
      <Stat label={ar.stats.suspended} value={String(count('suspended'))} />
      <Stat
        label={ar.stats.pending}
        value={String(requests.filter((r) => r.status === 'pending').length)}
        accent
      />
    </div>
  );
}
