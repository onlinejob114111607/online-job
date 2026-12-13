import { useState } from 'react';
import { where } from 'firebase/firestore';
import {
  buildDailyReport,
  businessDayOf,
  invoiceSchema,
  paths,
  sessionSchema,
  type PaymentMethod,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { money } from '../lib/format';
import { Card, Field, Spinner, Stat, TextInput } from '../components/ui';

export function Report() {
  const { tenantId, tenant, deviceById } = useTenant();
  const [day, setDay] = useState(() =>
    businessDayOf(Date.now(), tenant.settings.businessDayStartHour, tenant.settings.timezone),
  );
  const invoices = useCollection(
    paths.invoices(tenantId),
    invoiceSchema,
    [where('businessDay', '==', day)],
    [day],
  );
  const sessions = useCollection(
    paths.sessions(tenantId),
    sessionSchema,
    [where('businessDay', '==', day)],
    [day],
  );
  const r = buildDailyReport(invoices.data, sessions.data);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-extrabold">{ar.report.title}</h1>
        <Field label={ar.report.day}>
          <TextInput
            type="date"
            dir="ltr"
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value)}
          />
        </Field>
      </div>
      {invoices.loading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={ar.report.total} value={money(r.totalPiasters)} accent />
            <Stat label={ar.report.time} value={money(r.timePiasters)} />
            <Stat label={ar.report.cafe} value={money(r.ordersPiasters)} />
            <Stat label={ar.report.discounts} value={money(r.discountPiasters)} />
            <Stat label={ar.report.invoices} value={String(r.invoiceCount)} />
            <Stat label={ar.report.sessions} value={String(r.sessionsCount)} />
            <Stat label={ar.report.cancelled} value={String(r.cancelledSessions)} />
          </div>
          {r.invoiceCount === 0 && <p className="text-white/50">{ar.report.empty}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <h2 className="mb-2 font-bold">{ar.report.byMethod}</h2>
              {(Object.keys(r.byPaymentMethod) as PaymentMethod[]).map((m) => (
                <Row key={m} label={ar.checkout.methods[m]} value={money(r.byPaymentMethod[m])} />
              ))}
            </Card>
            <Card>
              <h2 className="mb-2 font-bold">{ar.report.byDevice}</h2>
              {Object.entries(r.byDevice)
                .sort((a, b) => b[1].timePiasters - a[1].timePiasters)
                .map(([id, d]) => (
                  <Row
                    key={id}
                    label={`${deviceById[id]?.label ?? id} (${d.sessions})`}
                    value={money(d.timePiasters)}
                  />
                ))}
            </Card>
            <Card>
              <h2 className="mb-2 font-bold">{ar.report.byShift}</h2>
              {Object.entries(r.byShift).map(([id, s], i) => (
                <Row key={id} label={`#${i + 1} (${s.count})`} value={money(s.totalPiasters)} />
              ))}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b border-border py-1.5 last:border-0">
      <span className="text-white/70">{label}</span>
      <span className="font-bold">{value}</span>
    </div>
  );
}
