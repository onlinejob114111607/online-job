import { useState } from 'react';
import { limit, orderBy, where } from 'firebase/firestore';
import {
  buildFullReport,
  businessDayOf,
  expenseSchema,
  invoiceSchema,
  orderSchema,
  paths,
  reportRange,
  sessionSchema,
  shiftSchema,
  toMillis,
  type PaymentMethod,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { dateTime, money } from '../lib/format';
import { useStaffNames } from '../lib/useStaff';
import { Card, Field, Segmented, Spinner, Stat, TextInput } from '../components/ui';

type Kind = 'day' | 'week' | 'month';

export function Report() {
  const { tenantId, tenant, deviceById, can, isOwner } = useTenant();
  const full = can('fullReports');
  const [day, setDay] = useState(() =>
    businessDayOf(Date.now(), tenant.settings.businessDayStartHour, tenant.settings.timezone),
  );
  const [kind, setKind] = useState<Kind>('day');
  const { from, to } = reportRange(day, full ? kind : 'day');
  const range = [where('businessDay', '>=', from), where('businessDay', '<=', to)];
  const deps = [from, to];

  const invoices = useCollection(paths.invoices(tenantId), invoiceSchema, range, deps);
  const sessions = useCollection(paths.sessions(tenantId), sessionSchema, range, deps);
  const orders = useCollection(full ? paths.orders(tenantId) : null, orderSchema, range, deps);
  const expenses = useCollection(
    full ? paths.expenses(tenantId) : null,
    expenseSchema,
    range,
    deps,
  );
  const shiftIds = [...new Set(invoices.data.map((i) => i.shiftId))];
  const shifts = useCollection(
    paths.shifts(tenantId),
    shiftSchema,
    [orderBy('openedAt', 'desc'), limit(100)],
    [],
  );
  const names = useStaffNames(tenantId, full);

  const r = buildFullReport({
    invoices: invoices.data,
    sessions: sessions.data,
    orders: orders.data,
    expenses: expenses.data,
  });
  const shiftById = Object.fromEntries(shifts.data.map((s) => [s.id, s]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-extrabold">{ar.report.title}</h1>
        <div className="flex flex-wrap items-end gap-3">
          {full && (
            <div className="w-64">
              <Segmented
                value={kind}
                onChange={setKind}
                options={(['day', 'week', 'month'] as const).map((k) => ({
                  value: k,
                  label: ar.report.range[k],
                }))}
              />
            </div>
          )}
          <Field label={ar.report.day}>
            <TextInput
              type="date"
              dir="ltr"
              value={day}
              onChange={(e) => e.target.value && setDay(e.target.value)}
            />
          </Field>
        </div>
      </div>
      {from !== to && (
        <div className="text-white/50" dir="ltr">
          {ar.report.rangeLabel(from, to)}
        </div>
      )}
      {!full && <p className="text-sm text-white/40">{ar.report.fullLocked}</p>}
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
            {full && <Stat label={ar.report.expenses} value={money(r.expensesPiasters)} />}
            {full && isOwner && <Stat label={ar.report.cogs} value={money(r.cogsPiasters)} />}
            {full && isOwner && (
              <Stat label={ar.report.netProfit} value={money(r.netProfitPiasters)} accent />
            )}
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
              <h2 className="mb-2 font-bold">
                {full ? ar.report.shiftsCompare : ar.report.byShift}
              </h2>
              {shiftIds.map((id, i) => {
                const s = r.byShift[id];
                const sh = shiftById[id];
                const label = sh
                  ? `${names[sh.cashierUid] ?? `#${i + 1}`} · ${dateTime(toMillis(sh.openedAt))}`
                  : `#${i + 1}`;
                return s ? (
                  <Row key={id} label={`${label} (${s.count})`} value={money(s.totalPiasters)}>
                    {sh?.differencePiasters != null && sh.differencePiasters !== 0 && (
                      <span className={sh.differencePiasters < 0 ? 'text-busy' : 'text-available'}>
                        {' '}
                        ({money(sh.differencePiasters)})
                      </span>
                    )}
                  </Row>
                ) : null;
              })}
            </Card>
            {full && (
              <Card>
                <h2 className="mb-2 font-bold">{ar.report.topItems}</h2>
                {r.topItems.slice(0, 10).map((it) => (
                  <Row
                    key={it.itemId}
                    label={`${it.name} × ${it.qty}`}
                    value={money(it.revenuePiasters)}
                  />
                ))}
              </Card>
            )}
            {full && from !== to && (
              <Card>
                <h2 className="mb-2 font-bold">{ar.report.byDay}</h2>
                {Object.entries(r.byDay)
                  .sort((a, b) => a[0].localeCompare(b[0]))
                  .map(([d, v]) => (
                    <Row
                      key={d}
                      label={`${d} (${v.invoiceCount})`}
                      value={money(v.totalPiasters)}
                    />
                  ))}
              </Card>
            )}
            {full && r.expensesPiasters > 0 && (
              <Card>
                <h2 className="mb-2 font-bold">{ar.report.expensesByCategory}</h2>
                {Object.entries(r.expensesByCategory).map(([c, v]) => (
                  <Row key={c} label={c} value={money(v)} />
                ))}
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex justify-between border-b border-border py-1.5 last:border-0">
      <span className="text-white/70">
        {label}
        {children}
      </span>
      <span className="font-bold">{value}</span>
    </div>
  );
}
