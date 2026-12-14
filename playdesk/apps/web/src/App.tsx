import { useState } from 'react';
import { toMillis } from '@playdesk/shared';
import { ar } from './i18n/ar';
import { useAuth } from './store/auth';
import { TenantProvider, useTenant } from './store/tenant';
import { useQueue } from './store/queue';
import { useToast } from './store/toast';
import { Button, EmptyState, Spinner } from './components/ui';
import { Login } from './screens/Login';
import { Onboarding } from './screens/Onboarding';
import { CloseShift, OpenShift } from './screens/Shift';
import { Devices } from './screens/Devices';
import { Cafe } from './screens/Cafe';
import { Report } from './screens/Report';
import { Settings } from './screens/Settings';
import { Subscription } from './screens/Subscription';
import { Reservations } from './screens/Reservations';
import { Inventory } from './screens/Inventory';
import { Expenses } from './screens/Expenses';
import { Audit } from './screens/Audit';
import { Customers } from './screens/Customers';
import { Owner } from './screens/Owner';
import { BranchSwitcher } from './components/Branches';
import { useCommandFailureAlerts } from './lib/useSmart';
import { useNav, type Screen } from './store/nav';
import { Icon, type IconName } from './components/Icon';

export function App() {
  const { ready, user, tenantId, role, logout } = useAuth();
  return (
    <>
      <OfflineBanner />
      {!ready ? (
        <Spinner />
      ) : !user ? (
        <Login />
      ) : !tenantId ? (
        role === 'super_admin' ? (
          <div className="p-10 text-center">
            <p className="mb-4">{ar.auth.noTenant}</p>
            <Button variant="ghost" onClick={() => void logout()}>
              {ar.auth.logout}
            </Button>
          </div>
        ) : (
          <Onboarding />
        )
      ) : (
        <TenantProvider loading={<Spinner />}>
          <ShiftGate />
        </TenantProvider>
      )}
      <Toasts />
    </>
  );
}

function ShiftGate() {
  const { shift, shiftLoading } = useTenant();
  if (shiftLoading) return <Spinner />;
  if (!shift) return <OpenShift />;
  return <Shell />;
}

/** التبويبات الظاهرة دائمًا في الشريط السفلي على الموبايل (الباقي تحت «المزيد»). */
const PRIMARY: Screen[] = ['devices', 'cafe', 'reservations', 'shift'];

function Shell() {
  const { tenant, isManagerial, isOwner, role, can, canSee, disabled } = useTenant();
  const { logout, user } = useAuth();
  const { screen, go: setScreen } = useNav();
  const [moreOpen, setMoreOpen] = useState(false);
  useCommandFailureAlerts();
  const staffNav = (
    [
      'devices',
      'cafe',
      'reservations',
      'shift',
      ...(can('loyalty') ? (['customers'] as const) : []),
      ...(isManagerial ? (['inventory', 'expenses', 'report', 'audit', 'settings'] as const) : []),
    ] as const
  ).filter((s) => canSee(s));
  const nav: Screen[] = [
    ...(isOwner && can('ownerApp') ? (['owner'] as const) : []),
    ...staffNav,
    ...(isOwner ? (['subscription'] as const) : []),
  ];
  const allowed = (s: Screen) => nav.includes(s);
  const current: Screen | undefined = allowed(screen) ? screen : nav[0];
  const primary = nav.length <= 5 ? nav : nav.filter((s) => PRIMARY.includes(s));
  const rest = nav.filter((s) => !primary.includes(s));
  const restActive = current !== undefined && rest.includes(current);

  return (
    <div className="min-h-screen">
      {/* قائمة جانبية للشاشات المتوسطة والكبيرة */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-20 flex-col border-e border-border bg-surface/60 md:flex lg:w-56">
        <div className="truncate px-3 py-4 text-center text-lg font-extrabold text-primary lg:px-5 lg:text-start">
          <span className="lg:hidden">PD</span>
          <span className="hidden lg:inline">PlayDesk</span>
        </div>
        <nav className="no-scrollbar flex-1 space-y-1 overflow-y-auto px-2 pb-4">
          {nav.map((s) => (
            <button
              key={s}
              onClick={() => setScreen(s)}
              title={ar.nav[s]}
              className={`flex w-full flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-semibold lg:flex-row lg:gap-3 lg:px-3 lg:text-base ${
                current === s
                  ? 'bg-primary/15 text-primary'
                  : 'text-white/60 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon name={s} className="h-6 w-6 shrink-0" />
              <span className="truncate">{ar.nav[s]}</span>
            </button>
          ))}
        </nav>
      </aside>

      <div className="md:ms-20 lg:ms-56">
        <header className="sticky top-0 z-20 border-b border-border bg-bg/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2">
            <div className="min-w-0">
              <div className="truncate font-extrabold text-primary">{tenant.name}</div>
              <TrialPill />
            </div>
            <BranchSwitcher />
            <div className="ms-auto flex items-center gap-2 text-sm text-white/50">
              <span className="hidden lg:inline">
                {user?.email} · {role ? ar.settings.roles[role] : ''}
              </span>
              <Button
                variant="ghost"
                className="!min-h-9 !py-1 text-sm"
                onClick={() => void logout()}
              >
                {ar.auth.logout}
              </Button>
            </div>
          </div>
          <SubscriptionBanner />
        </header>
        <main className="mx-auto max-w-6xl p-3 pb-28 sm:p-4 md:pb-8">
          {disabled ? (
            <EmptyState text={ar.staff.disabled} />
          ) : (
            <>
              {current === 'devices' && <Devices />}
              {current === 'cafe' && <Cafe />}
              {current === 'shift' && <CloseShift />}
              {current === 'report' && <Report />}
              {current === 'settings' && <Settings />}
              {current === 'subscription' && <Subscription />}
              {current === 'reservations' && <Reservations />}
              {current === 'inventory' && <Inventory />}
              {current === 'expenses' && <Expenses />}
              {current === 'audit' && <Audit />}
              {current === 'customers' && <Customers />}
              {current === 'owner' && <Owner />}
            </>
          )}
        </main>
      </div>

      {/* شريط تنقل سفلي للموبايل: 4 تبويبات + المزيد */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-bg/95 backdrop-blur md:hidden">
        {primary.map((s) => (
          <TabButton
            key={s}
            icon={s}
            label={ar.nav[s]}
            active={current === s && !moreOpen}
            onClick={() => {
              setMoreOpen(false);
              setScreen(s);
            }}
          />
        ))}
        {rest.length > 0 && (
          <TabButton
            icon="more"
            label={restActive ? ar.nav[current ?? 'devices'] : ar.navMore}
            active={restActive || moreOpen}
            onClick={() => setMoreOpen((o) => !o)}
          />
        )}
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-20 md:hidden" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-0 bg-black/60" />
          <div
            className="absolute inset-x-0 bottom-16 rounded-t-3xl border-t border-border bg-surface p-4 pb-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
            <div className="grid grid-cols-3 gap-2">
              {rest.map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    setScreen(s);
                    setMoreOpen(false);
                  }}
                  className={`flex flex-col items-center gap-2 rounded-2xl border p-3 text-sm font-semibold ${
                    current === s
                      ? 'border-primary bg-primary/15 text-primary'
                      : 'border-border bg-white/5 text-white/80'
                  }`}
                >
                  <Icon name={s} className="h-7 w-7" />
                  {ar.nav[s]}
                </button>
              ))}
            </div>
            {user?.email && (
              <p className="mt-4 truncate text-center text-xs text-white/40">
                {user.email} · {role ? ar.settings.roles[role] : ''}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TabButton({
  icon,
  label,
  active,
  onClick,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 pb-1.5 pt-2 text-[11px] font-semibold ${
        active ? 'text-primary' : 'text-white/50'
      }`}
    >
      <Icon name={icon} className="h-6 w-6" />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

function trialDays(endsAt: Parameters<typeof toMillis>[0]): number {
  return Math.max(0, Math.ceil((toMillis(endsAt) - Date.now()) / 86_400_000));
}

/** شارة صغيرة تحت اسم المحل أثناء الفترة التجريبية. */
function TrialPill() {
  const { tenant } = useTenant();
  const sub = tenant.subscription;
  if (sub.status !== 'trial' || !sub.trialEndsAt) return null;
  const days = trialDays(sub.trialEndsAt);
  return (
    <div className={`text-xs ${days <= 3 ? 'text-reserved' : 'text-white/50'}`}>
      {ar.subscription.trialShort(days)}
    </div>
  );
}

/** شريط تحذير بعرض الشاشة لحالات الاشتراك المهمة فقط (انتهاء/إيقاف). */
function SubscriptionBanner() {
  const { tenant } = useTenant();
  const sub = tenant.subscription;
  let text: string | null = null;
  let tone = 'bg-reserved/15 text-reserved';
  if (sub.status === 'past_due') {
    text = ar.subscription.pastDue;
  } else if (sub.status === 'suspended' || sub.status === 'cancelled') {
    text = ar.subscription.suspended;
    tone = 'bg-busy/15 text-busy';
  }
  if (!text) return null;
  return <div className={`px-4 py-1 text-center text-sm ${tone}`}>{text}</div>;
}

function OfflineBanner() {
  const { pending, failed, online, syncing, dismissFailed } = useQueue();
  if (online && pending.length === 0 && failed.length === 0) return null;
  return (
    <div className="sticky top-0 z-50 space-y-1 bg-reserved px-4 py-2 text-center text-sm font-bold text-bg">
      {!online && (
        <div>{pending.length ? ar.offline.banner(pending.length) : ar.offline.offline}</div>
      )}
      {online && pending.length > 0 && (
        <div>
          {syncing ? ar.offline.syncing(pending.length) : ar.offline.banner(pending.length)}
        </div>
      )}
      {failed.length > 0 && (
        <div className="flex items-center justify-center gap-3 text-busy">
          <span>
            {ar.offline.failed(failed.length)}: {failed.map((f) => f.error).join(' · ')}
          </span>
          <button className="underline" onClick={() => void dismissFailed()}>
            {ar.offline.dismiss}
          </button>
        </div>
      )}
    </div>
  );
}

function Toasts() {
  const toasts = useToast((s) => s.toasts);
  return (
    <div className="fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`rounded-xl px-4 py-3 font-semibold shadow-xl ${
            t.kind === 'error'
              ? 'bg-busy text-white'
              : t.kind === 'success'
                ? 'bg-available text-bg'
                : 'bg-primary text-bg'
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
