import { useState } from 'react';
import { extendPeriodEnd, toMillis, type SubscriptionStatus } from '@playdesk/shared';
import { ar } from '../ar';
import { usePlans, useTenants } from '../data';
import { call } from '../supabase';
import { Badge, Button, Card, inputClass } from '../ui';

const dateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  dateStyle: 'medium',
  timeZone: 'Africa/Cairo',
});

export function Tenants() {
  const { rows, loading } = useTenants();
  const { plans } = usePlans();
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  async function act(tenantId: string, fn: () => Promise<unknown>) {
    setBusy(tenantId);
    try {
      await fn();
    } catch (e) {
      alert(e instanceof Error ? e.message : ar.common.error);
    } finally {
      setBusy(null);
    }
  }

  const q = search.trim();
  const branchCount: Record<string, number> = {};
  rows.forEach((t) => {
    if (t.parentTenantId) branchCount[t.parentTenantId] = (branchCount[t.parentTenantId] ?? 0) + 1;
  });
  const list = rows.filter(
    (t) => !t.parentTenantId && (!q || t.name.includes(q) || (t.phone ?? '').includes(q)),
  );

  if (loading) return <div className="text-white/60">{ar.common.loading}</div>;

  return (
    <Card className="space-y-3">
      <input
        className={`${inputClass} max-w-sm`}
        placeholder={ar.tenants.search}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list.length === 0 && <div className="text-white/50">{ar.tenants.empty}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="text-white/50">
            <tr>
              <th className="p-2">{ar.tenants.name}</th>
              <th className="p-2">{ar.tenants.phone}</th>
              <th className="p-2">{ar.tenants.plan}</th>
              <th className="p-2">{ar.tenants.status}</th>
              <th className="p-2">{ar.tenants.periodEnd}</th>
              <th className="p-2">{ar.tenants.actions}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const sub = t.subscription;
              const end = toMillis(sub.currentPeriodEnd);
              const set = (patch: {
                status?: SubscriptionStatus;
                planId?: string;
                currentPeriodEnd?: number;
              }) => act(t.id, () => call('adminSetSubscription', { tenantId: t.id, ...patch }));
              return (
                <tr key={t.id} className="border-t border-border">
                  <td className="p-2 font-bold">
                    {t.name}
                    {branchCount[t.id] ? (
                      <span className="ms-2 text-xs text-white/50">
                        {ar.tenants.branches(branchCount[t.id] ?? 0)}
                      </span>
                    ) : null}
                  </td>
                  <td className="p-2" dir="ltr">
                    {t.phone ?? '—'}
                  </td>
                  <td className="p-2">
                    <select
                      className={`${inputClass} !w-28 !py-1`}
                      value={sub.planId}
                      disabled={busy === t.id}
                      onChange={(e) => void set({ planId: e.target.value })}
                    >
                      {Object.entries(plans).map(([id, p]) => (
                        <option key={id} value={id}>
                          {p.displayName}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <Badge status={sub.status} label={ar.status[sub.status] ?? sub.status} />
                    <span className="ms-1 text-xs text-white/40">{ar.period[sub.period]}</span>
                  </td>
                  <td className="p-2">{dateFmt.format(end)}</td>
                  <td className="flex flex-wrap gap-1 p-2">
                    <Button
                      variant="ghost"
                      className="!py-1 text-xs"
                      disabled={busy === t.id}
                      onClick={() =>
                        void set({
                          status: 'active',
                          currentPeriodEnd: extendPeriodEnd(end, Date.now(), 'monthly'),
                        })
                      }
                    >
                      {ar.tenants.extendMonth}
                    </Button>
                    {sub.status !== 'active' && (
                      <Button
                        className="!py-1 text-xs"
                        disabled={busy === t.id}
                        onClick={() => void set({ status: 'active' })}
                      >
                        {ar.tenants.activate}
                      </Button>
                    )}
                    {sub.status !== 'suspended' && (
                      <Button
                        variant="danger"
                        className="!py-1 text-xs"
                        disabled={busy === t.id}
                        onClick={() => {
                          if (confirm(ar.tenants.confirmSuspend(t.name)))
                            void set({ status: 'suspended' });
                        }}
                      >
                        {ar.tenants.suspend}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
