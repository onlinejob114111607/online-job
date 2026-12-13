import { toMillis } from '@playdesk/shared';
import { ar } from './i18n/ar';
import { useAuth } from './store/auth';
import { TenantProvider, useTenant } from './store/tenant';
import { useQueue } from './store/queue';
import { useToast } from './store/toast';
import { Button, Spinner } from './components/ui';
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

function Shell() {
  const { tenant, isManagerial, isOwner, role, can } = useTenant();
  const { logout, user } = useAuth();
  const { screen, go: setScreen } = useNav();
  useCommandFailureAlerts();
  const nav: Screen[] = [
    ...(isOwner && can('ownerApp') ? (['owner'] as const) : []),
    'devices',
    'cafe',
    'reservations',
    'shift',
    ...(can('loyalty') ? (['customers'] as const) : []),
    ...(isManagerial ? (['inventory', 'expenses', 'report', 'audit', 'settings'] as const) : []),
    ...(isOwner ? (['subscription'] as const) : []),
  ];

  return (
    <div className="min-h-screen pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-2">
          <div className="font-extrabold text-primary">{tenant.name}</div>
          <BranchSwitcher />
          <nav className="hidden flex-1 gap-1 overflow-x-auto md:flex">
            {nav.map((s) => (
              <NavButton
                key={s}
                active={screen === s}
                onClick={() => setScreen(s)}
                label={ar.nav[s]}
              />
            ))}
          </nav>
          <div className="ms-auto flex items-center gap-2 text-sm text-white/50">
            <span className="hidden sm:inline">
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
      <main className="mx-auto max-w-7xl p-4">
        {screen === 'devices' && <Devices />}
        {screen === 'cafe' && <Cafe />}
        {screen === 'shift' && <CloseShift />}
        {screen === 'report' && isManagerial && <Report />}
        {screen === 'settings' && isManagerial && <Settings />}
        {screen === 'subscription' && isOwner && <Subscription />}
        {screen === 'reservations' && <Reservations />}
        {screen === 'inventory' && isManagerial && <Inventory />}
        {screen === 'expenses' && isManagerial && <Expenses />}
        {screen === 'audit' && isManagerial && <Audit />}
        {screen === 'customers' && <Customers />}
        {screen === 'owner' && isOwner && <Owner />}
      </main>
      {/* شريط تنقل سفلي للموبايل */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-border bg-bg md:hidden">
        {nav.map((s) => (
          <button
            key={s}
            onClick={() => setScreen(s)}
            className={`min-w-20 flex-1 shrink-0 whitespace-nowrap px-2 py-3 text-sm font-semibold ${screen === s ? 'text-primary' : 'text-white/50'}`}
          >
            {ar.nav[s]}
          </button>
        ))}
      </nav>
    </div>
  );
}

function NavButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`whitespace-nowrap rounded-xl px-3 py-2 font-semibold ${active ? 'bg-primary/15 text-primary' : 'text-white/60 hover:text-white'}`}
    >
      {label}
    </button>
  );
}

function SubscriptionBanner() {
  const { tenant } = useTenant();
  const sub = tenant.subscription;
  let text: string | null = null;
  let tone = 'bg-primary/10 text-primary';
  if (sub.status === 'trial' && sub.trialEndsAt) {
    const days = Math.max(0, Math.ceil((toMillis(sub.trialEndsAt) - Date.now()) / 86_400_000));
    text = ar.subscription.trial(days);
  } else if (sub.status === 'past_due') {
    text = ar.subscription.pastDue;
    tone = 'bg-reserved/15 text-reserved';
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
