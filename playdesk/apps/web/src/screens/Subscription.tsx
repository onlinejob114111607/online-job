import { useState } from 'react';
import {
  DEFAULT_PLANS,
  paymentRequestSchema,
  planPrice,
  planSchema,
  toMillis,
  type BillingPeriod,
  type PlanFeatures,
  PAYMENTS_BUCKET,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { orderBy, paths, useCollection } from '../lib/db';
import { supabase } from '../lib/supabase';
import { callNow } from '../lib/api';
import { dateTime, money } from '../lib/format';
import { toast } from '../store/toast';
import { Button, Card, Field, Segmented, TextInput } from '../components/ui';

export function Subscription() {
  const { tenant, tenantId, plan } = useTenant();
  const plansLive = useCollection(paths.plans(), planSchema).data.filter((p) => p.active);
  const plans = plansLive.length
    ? plansLive
    : Object.entries(DEFAULT_PLANS).map(([id, p]) => ({ ...p, id }));
  const ordered = [...plans].sort((a, b) => a.priceMonthlyPiasters - b.priceMonthlyPiasters);
  const requests = useCollection(paths.paymentRequests(tenantId), paymentRequestSchema, [
    orderBy('createdAt', 'desc'),
  ]).data;

  const sub = tenant.subscription;
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [chosen, setChosen] = useState<string>(sub.planId);
  const [method, setMethod] = useState<'instapay' | 'vodafone_cash'>('instapay');
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const chosenPlan = plans.find((p) => p.id === chosen);
  const payTo =
    method === 'instapay'
      ? import.meta.env.VITE_PAY_INSTAPAY
      : import.meta.env.VITE_PAY_VODAFONE_CASH;

  async function send() {
    if (!chosenPlan) return;
    setBusy(true);
    try {
      let proofPath: string | null = null;
      if (file) {
        // bucket "payments" بالمسار {tenantId}/{file} (الـ RLS يسمح للمالك بمجلد محله فقط)
        proofPath = `${tenantId}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`;
        const { error } = await supabase()
          .storage.from(PAYMENTS_BUCKET)
          .upload(proofPath, file, { contentType: file.type });
        if (error) throw new Error(ar.subscription.uploadFailed);
      }
      await callNow('submitPaymentRequest', {
        planId: chosen,
        period,
        method,
        reference,
        proofPath,
      });
      toast.success(ar.subscription.sent);
      setFile(null);
      setReference('');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">{ar.subscription.title}</h1>
      <Card className="flex flex-wrap items-center gap-6">
        <div>
          <div className="text-sm text-white/50">{ar.subscription.current}</div>
          <div className="text-2xl font-extrabold text-primary">{plan.displayName}</div>
        </div>
        <div>
          <div className="text-sm text-white/50">الحالة</div>
          <div className="font-bold">{ar.subscription.status[sub.status]}</div>
        </div>
        <div>
          <div className="text-sm text-white/50">{ar.subscription.endsAt}</div>
          <div className="font-bold">{dateTime(toMillis(sub.currentPeriodEnd))}</div>
        </div>
      </Card>

      <Segmented
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'monthly', label: ar.subscription.monthly },
          { value: 'yearly', label: ar.subscription.yearly },
        ]}
      />
      <div className="grid gap-4 md:grid-cols-3">
        {ordered.map((p) => (
          <button
            key={p.id}
            onClick={() => setChosen(p.id)}
            className={`rounded-2xl border-2 bg-surface p-5 text-start transition ${chosen === p.id ? 'border-primary' : 'border-border'}`}
          >
            <div className="text-xl font-extrabold">{p.displayName}</div>
            <div className="my-2 text-3xl font-extrabold text-secondary">
              {money(planPrice(p, period))}
              <span className="text-sm text-white/50">
                {' '}
                {period === 'monthly' ? ar.subscription.perMonth : ar.subscription.perYear}
              </span>
            </div>
            <div className="text-sm text-white/70">
              {ar.subscription.devices(
                p.limits.maxDevices === null
                  ? ar.subscription.unlimited
                  : String(p.limits.maxDevices),
              )}{' '}
              ·{' '}
              {ar.subscription.users(
                p.limits.maxUsers === null ? ar.subscription.unlimited : String(p.limits.maxUsers),
              )}
            </div>
            <ul className="mt-3 space-y-1 text-sm">
              {(Object.keys(ar.subscription.features) as (keyof PlanFeatures)[]).map((f) => (
                <li key={f} className={p.features[f] ? 'text-white' : 'text-white/30 line-through'}>
                  {p.features[f] ? '✓' : '✕'} {ar.subscription.features[f]}
                </li>
              ))}
            </ul>
          </button>
        ))}
      </div>

      <Card className="max-w-xl space-y-4">
        <h2 className="text-lg font-bold">
          {ar.subscription.renewTitle}: {chosenPlan?.displayName} —{' '}
          {chosenPlan ? money(planPrice(chosenPlan, period)) : ''}
        </h2>
        {import.meta.env.VITE_PAYMOB_ENABLED === 'true' && (
          <div className="space-y-2 rounded-xl border border-primary/30 p-3">
            <Button
              className="w-full"
              busy={busy}
              disabled={!chosenPlan}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await callNow('createPaymobCheckout', { planId: chosen, period });
                  window.location.assign(r.checkoutUrl);
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : ar.errors.generic);
                  setBusy(false);
                }
              }}
            >
              {ar.subscription.payOnline}
            </Button>
            <p className="text-center text-xs text-white/50">{ar.subscription.payOnlineHint}</p>
          </div>
        )}
        <p className="text-sm text-white/60">{ar.subscription.howToPay}</p>
        <Segmented
          value={method}
          onChange={setMethod}
          options={[
            { value: 'instapay', label: ar.checkout.methods.instapay },
            { value: 'vodafone_cash', label: ar.checkout.methods.vodafone_cash },
          ]}
        />
        {payTo && (
          <p className="rounded-xl bg-primary/10 p-3 text-primary">
            {ar.subscription.payTo}:{' '}
            <span dir="ltr" className="font-bold">
              {payTo}
            </span>
          </p>
        )}
        <Field label={ar.subscription.reference}>
          <TextInput dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label={ar.subscription.proof}>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm"
          />
        </Field>
        <Button
          className="w-full"
          busy={busy}
          disabled={!file && !reference.trim()}
          onClick={() => void send()}
        >
          {ar.subscription.send}
        </Button>
      </Card>

      {requests.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-bold">{ar.subscription.requests}</h2>
          {requests.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap justify-between gap-2 border-b border-border py-2 text-sm"
            >
              <span>
                {plans.find((p) => p.id === r.planId)?.displayName ?? r.planId} ·{' '}
                {ar.subscription[r.period]} · {money(r.amountPiasters)}
              </span>
              <span
                className={
                  r.status === 'approved'
                    ? 'text-available'
                    : r.status === 'rejected'
                      ? 'text-busy'
                      : 'text-reserved'
                }
              >
                {ar.subscription.reqStatus[r.status]}
                {r.note ? ` — ${r.note}` : ''}
              </span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}
