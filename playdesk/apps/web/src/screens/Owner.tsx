import { orderBy, where } from 'firebase/firestore';
import {
  buildDailyReport,
  businessDayOf,
  calculateTimeCharge,
  invoiceSchema,
  paths,
  sessionSchema,
  stockItemSchema,
  toTimeline,
  currentDeviceId,
  formatDuration,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { money } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useAgents } from '../lib/useSmart';
import { Card, Spinner, Stat } from '../components/ui';
import { Locked } from '../components/Locked';

/** لوحة المالك (موبايل أولًا): ملخص اليوم الحي، الأجهزة المشغولة، النواقص، وحالة التحكم الذكي. */
export function Owner() {
  return (
    <Locked feature="ownerApp">
      <OwnerDashboard />
    </Locked>
  );
}

function OwnerDashboard() {
  const { tenantId, tenant, devices, deviceById, can } = useTenant();
  const now = useNow(1000);
  const day = businessDayOf(now, tenant.settings.businessDayStartHour, tenant.settings.timezone);
  const invoices = useCollection(
    paths.invoices(tenantId),
    invoiceSchema,
    [where('businessDay', '==', day)],
    [day],
  );
  const daySessions = useCollection(
    paths.sessions(tenantId),
    sessionSchema,
    [where('businessDay', '==', day)],
    [day],
  );
  const running = useCollection(paths.sessions(tenantId), sessionSchema, [
    where('status', 'in', ['running', 'paused']),
  ]);
  const stock = useCollection(
    can('inventory') ? paths.stockItems(tenantId) : null,
    stockItemSchema,
    [orderBy('name')],
  );
  const { agents, anyOnline } = useAgents();

  if (invoices.loading || running.loading) return <Spinner />;
  const r = buildDailyReport(invoices.data, daySessions.data);
  const busy = devices.filter((d) => d.status === 'busy').length;
  const live = running.data.reduce(
    (sum, s) => sum + calculateTimeCharge(s, tenant.settings, now).chargePiasters,
    0,
  );
  const low = stock.data.filter((s) => s.qty <= s.lowStockThreshold);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.owner.title}</h1>
      <p className="text-sm text-white/50">{ar.owner.today(day)}</p>
      <div className="grid grid-cols-2 gap-3">
        <Stat label={ar.owner.income} value={money(r.totalPiasters)} accent />
        <Stat label={ar.owner.liveCharge} value={money(live)} />
        <Stat label={ar.owner.busy} value={`${busy} / ${devices.length}`} />
        <Stat label={ar.owner.invoices} value={String(r.invoiceCount)} />
        <Stat label={ar.owner.time} value={money(r.timePiasters)} />
        <Stat label={ar.owner.cafe} value={money(r.ordersPiasters)} />
      </div>

      <Card className="space-y-2">
        <h2 className="font-bold">{ar.owner.running}</h2>
        {running.data.length === 0 ? (
          <p className="text-white/50">{ar.owner.noRunning}</p>
        ) : (
          running.data.map((s) => {
            const t = toTimeline(s);
            const c = calculateTimeCharge(s, tenant.settings, now);
            const label = deviceById[currentDeviceId(t)]?.label ?? '—';
            return (
              <div
                key={s.id}
                className="flex items-center justify-between border-t border-border pt-2"
              >
                <span className="font-bold">
                  {label}
                  {s.status === 'paused' && (
                    <span className="ms-2 text-sm text-reserved">{ar.owner.paused}</span>
                  )}
                </span>
                <span className="font-mono text-white/70" dir="ltr">
                  {formatDuration(c.activeMs)}
                </span>
                <span className="font-bold text-primary">{money(c.chargePiasters)}</span>
              </div>
            );
          })
        )}
      </Card>

      {can('inventory') && (
        <Card className="space-y-2">
          <h2 className="font-bold">{ar.owner.lowStock}</h2>
          {low.length === 0 ? (
            <p className="text-white/50">{ar.owner.stockOk}</p>
          ) : (
            low.map((s) => (
              <div key={s.id} className="flex justify-between text-busy">
                <span>{s.name}</span>
                <span>{s.qty}</span>
              </div>
            ))
          )}
        </Card>
      )}

      {can('smartControl') && agents.length > 0 && (
        <Card className="flex items-center justify-between">
          <span className="font-bold">{ar.owner.smart}</span>
          <span className={anyOnline ? 'text-available' : 'text-busy'}>
            {anyOnline ? ar.owner.online : ar.owner.offline}
          </span>
        </Card>
      )}
    </div>
  );
}
