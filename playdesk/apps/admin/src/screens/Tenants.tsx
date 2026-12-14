import { useState } from 'react';
import { extendPeriodEnd, toMillis, type Plan, type SubscriptionStatus } from '@playdesk/shared';
import { ar } from '../ar';
import { usePlans, useTenants } from '../data';
import { call } from '../supabase';
import { Badge, Button, Card, inputClass } from '../ui';

const dateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  dateStyle: 'medium',
  timeZone: 'Africa/Cairo',
});

interface SetPatch {
  status?: SubscriptionStatus;
  planId?: string;
  currentPeriodEnd?: number;
}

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

  async function remove(id: string, name: string, branches: number) {
    if (!confirm(ar.tenants.confirmDelete(name, branches))) return;
    const typed = prompt(ar.tenants.typeName(name));
    if (typed === null) return;
    if (typed.trim() !== name.trim()) {
      alert(ar.tenants.nameMismatch);
      return;
    }
    await act(id, async () => {
      const r = await call('adminDeleteTenant', { tenantId: id, confirmName: typed });
      alert(ar.tenants.deleted(r.tenants, r.users));
    });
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
        className={`${inputClass} md:max-w-sm`}
        placeholder={ar.tenants.search}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list.length === 0 && <div className="text-white/50">{ar.tenants.empty}</div>}
      {/* موبايل: كروت */}
      <div className="space-y-3 md:hidden">
        {list.map((t) => {
          const sub = t.subscription;
          const end = toMillis(sub.currentPeriodEnd);
          const set = (patch: SetPatch) =>
            act(t.id, () => call('adminSetSubscription', { tenantId: t.id, ...patch }));
          return (
            <div key={t.id} className="space-y-3 rounded-xl border border-border bg-bg p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-lg font-bold">{t.name}</div>
                  <div className="text-sm text-white/50" dir="ltr">
                    {t.phone ?? '—'}
                  </div>
                  {branchCount[t.id] ? (
                    <div className="text-xs text-white/50">
                      {ar.tenants.branches(branchCount[t.id] ?? 0)}
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 text-end">
                  <Badge status={sub.status} label={ar.status[sub.status] ?? sub.status} />
                  <div className="mt-1 text-xs text-white/40">{ar.period[sub.period]}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <PlanSelect
                  value={sub.planId}
                  plans={plans}
                  disabled={busy === t.id}
                  onChange={(planId) => void set({ planId })}
                />
                <span className="text-white/50">
                  {ar.tenants.until} {dateFmt.format(end)}
                </span>
              </div>
              <Actions
                name={t.name}
                status={sub.status}
                end={end}
                busy={busy === t.id}
                set={set}
                onDelete={() => void remove(t.id, t.name, branchCount[t.id] ?? 0)}
                full
              />
            </div>
          );
        })}
      </div>
      {/* الشاشات الكبيرة: جدول */}
      <div className="hidden overflow-x-auto md:block">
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
              const set = (patch: SetPatch) =>
                act(t.id, () => call('adminSetSubscription', { tenantId: t.id, ...patch }));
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
                    <PlanSelect
                      value={sub.planId}
                      plans={plans}
                      disabled={busy === t.id}
                      onChange={(planId) => void set({ planId })}
                    />
                  </td>
                  <td className="p-2">
                    <Badge status={sub.status} label={ar.status[sub.status] ?? sub.status} />
                    <span className="ms-1 text-xs text-white/40">{ar.period[sub.period]}</span>
                  </td>
                  <td className="p-2">{dateFmt.format(end)}</td>
                  <td className="p-2">
                    <Actions
                      name={t.name}
                      status={sub.status}
                      end={end}
                      busy={busy === t.id}
                      set={set}
                      onDelete={() => void remove(t.id, t.name, branchCount[t.id] ?? 0)}
                    />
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

function PlanSelect({
  value,
  plans,
  disabled,
  onChange,
}: {
  value: string;
  plans: Record<string, Plan>;
  disabled: boolean;
  onChange: (planId: string) => void;
}) {
  return (
    <select
      className={`${inputClass} !w-28 !py-1`}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {Object.entries(plans).map(([id, p]) => (
        <option key={id} value={id}>
          {p.displayName}
        </option>
      ))}
    </select>
  );
}

function Actions({
  name,
  status,
  end,
  busy,
  set,
  onDelete,
  full,
}: {
  name: string;
  status: SubscriptionStatus;
  end: number;
  busy: boolean;
  set: (patch: SetPatch) => Promise<void>;
  onDelete: () => void;
  /** موبايل: أزرار بعرض الكرت */
  full?: boolean;
}) {
  const size = full ? 'flex-1' : '!py-1 text-xs';
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="ghost"
        className={size}
        disabled={busy}
        onClick={() =>
          void set({
            status: 'active',
            currentPeriodEnd: extendPeriodEnd(end, Date.now(), 'monthly'),
          })
        }
      >
        {ar.tenants.extendMonth}
      </Button>
      {status !== 'active' && (
        <Button className={size} disabled={busy} onClick={() => void set({ status: 'active' })}>
          {ar.tenants.activate}
        </Button>
      )}
      {status !== 'suspended' && (
        <Button
          variant="danger"
          className={size}
          disabled={busy}
          onClick={() => {
            if (confirm(ar.tenants.confirmSuspend(name))) void set({ status: 'suspended' });
          }}
        >
          {ar.tenants.suspend}
        </Button>
      )}
      <Button
        variant="ghost"
        className={`${size} !text-red-400`}
        disabled={busy}
        onClick={onDelete}
      >
        🗑 {ar.tenants.delete}
      </Button>
    </div>
  );
}
