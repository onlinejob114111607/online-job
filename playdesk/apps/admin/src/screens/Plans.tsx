import { useState } from 'react';
import {
  DEFAULT_PLANS,
  tables,
  piastersToPounds,
  planSchema,
  poundsToPiasters,
  type Plan,
  type PlanFeatures,
} from '@playdesk/shared';
import { ar } from '../ar';
import { supabase } from '../supabase';
import { usePlans } from '../data';
import { Button, Card, inputClass } from '../ui';

export function Plans() {
  const { plans, loading } = usePlans();
  if (loading) return <div className="text-white/60">{ar.common.loading}</div>;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {Object.entries(plans).map(([id, p]) => (
        <PlanEditor key={id} id={id} initial={p} />
      ))}
    </div>
  );
}

const limitText = (v: number | null) => (v === null ? '' : String(v));
const parseLimit = (s: string) => {
  const n = Number(s);
  return s.trim() === '' || !Number.isInteger(n) || n <= 0 ? null : n;
};

function PlanEditor({ id, initial }: { id: string; initial: Plan }) {
  const [p, setP] = useState<Plan>(initial);
  const [monthly, setMonthly] = useState(String(piastersToPounds(initial.priceMonthlyPiasters)));
  const [yearly, setYearly] = useState(String(piastersToPounds(initial.priceYearlyPiasters)));
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    const parsed = planSchema.safeParse({
      ...p,
      priceMonthlyPiasters: poundsToPiasters(Number(monthly)),
      priceYearlyPiasters: poundsToPiasters(Number(yearly)),
    });
    if (!parsed.success) {
      setMsg(ar.common.error);
      return;
    }
    try {
      const d = parsed.data;
      const { error } = await supabase.from(tables.plans).upsert({
        id,
        name: d.name,
        display_name: d.displayName,
        price_monthly_piasters: d.priceMonthlyPiasters,
        price_yearly_piasters: d.priceYearlyPiasters,
        limits: d.limits,
        features: d.features,
        active: d.active,
      });
      if (error) throw error;
      setMsg(ar.plans.saved);
    } catch {
      setMsg(ar.common.error);
    }
  }

  const feat = (k: keyof PlanFeatures, v: boolean) =>
    setP({ ...p, features: { ...p.features, [k]: v } });

  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-white/40">{id}</span>
        <label className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={p.active}
            onChange={(e) => setP({ ...p, active: e.target.checked })}
          />
          {ar.plans.active}
        </label>
      </div>
      <Labeled label={ar.plans.displayName}>
        <input
          className={inputClass}
          value={p.displayName}
          onChange={(e) => setP({ ...p, displayName: e.target.value })}
        />
      </Labeled>
      <div className="grid grid-cols-2 gap-2">
        <Labeled label={ar.plans.monthly}>
          <input
            className={inputClass}
            inputMode="decimal"
            value={monthly}
            onChange={(e) => setMonthly(e.target.value)}
          />
        </Labeled>
        <Labeled label={ar.plans.yearly}>
          <input
            className={inputClass}
            inputMode="decimal"
            value={yearly}
            onChange={(e) => setYearly(e.target.value)}
          />
        </Labeled>
      </div>
      <Labeled label={ar.plans.maxDevices}>
        <input
          className={inputClass}
          inputMode="numeric"
          value={limitText(p.limits.maxDevices)}
          onChange={(e) =>
            setP({ ...p, limits: { ...p.limits, maxDevices: parseLimit(e.target.value) } })
          }
        />
      </Labeled>
      <Labeled label={ar.plans.maxUsers}>
        <input
          className={inputClass}
          inputMode="numeric"
          value={limitText(p.limits.maxUsers)}
          onChange={(e) =>
            setP({ ...p, limits: { ...p.limits, maxUsers: parseLimit(e.target.value) } })
          }
        />
      </Labeled>
      <Labeled label={ar.plans.maxBranches}>
        <input
          className={inputClass}
          inputMode="numeric"
          value={String(p.limits.maxBranches)}
          onChange={(e) =>
            setP({ ...p, limits: { ...p.limits, maxBranches: parseLimit(e.target.value) ?? 1 } })
          }
        />
      </Labeled>
      <div className="grid grid-cols-2 gap-1 pt-1">
        {(Object.keys(DEFAULT_PLANS.business.features) as (keyof PlanFeatures)[]).map((k) => (
          <label key={k} className="flex items-center gap-1 text-sm">
            <input
              type="checkbox"
              checked={p.features[k]}
              onChange={(e) => feat(k, e.target.checked)}
            />
            {ar.plans.features[k] ?? k}
          </label>
        ))}
      </div>
      <div className="flex items-center gap-2 pt-2">
        <Button onClick={() => void save()}>{ar.plans.save}</Button>
        {msg && <span className="text-sm text-white/60">{msg}</span>}
      </div>
    </Card>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-white/60">{label}</span>
      {children}
    </label>
  );
}
