import { formatPiasters, monthlyRecurringRevenue } from '@playdesk/shared';
import { ar } from '../ar';
import { usePaymentRequests, usePlans, useTenants } from '../data';
import { Stat } from '../ui';
import type { Screen } from '../App';

export function Dashboard({ onOpen }: { onOpen: (s: Screen) => void }) {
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

  const pending = requests.filter((r) => r.status === 'pending').length;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label={ar.stats.mrr} value={formatPiasters(mrr)} accent className="col-span-2" />
      {pending > 0 && (
        <button
          onClick={() => onOpen('payments')}
          className="col-span-2 flex items-center justify-between rounded-xl border border-secondary/50 bg-secondary/10 p-4 text-start"
        >
          <span>
            <span className="block text-sm text-white/70">{ar.stats.pending}</span>
            <span className="text-2xl font-extrabold text-secondary">{pending}</span>
          </span>
          <span className="font-bold text-secondary">{ar.stats.review}</span>
        </button>
      )}
      <Stat label={ar.stats.tenants} value={String(tenants.length)} />
      <Stat label={ar.stats.active} value={String(count('active'))} />
      <Stat label={ar.stats.trial} value={String(count('trial'))} />
      <Stat label={ar.stats.pastDue} value={String(count('past_due'))} />
      <Stat label={ar.stats.suspended} value={String(count('suspended'))} />
      {pending === 0 && <Stat label={ar.stats.pending} value="0" />}
    </div>
  );
}
