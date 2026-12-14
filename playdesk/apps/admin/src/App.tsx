import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { ar } from './ar';
import { Button, Card, inputClass } from './ui';
import { Dashboard } from './screens/Dashboard';
import { Tenants } from './screens/Tenants';
import { Payments } from './screens/Payments';
import { Plans } from './screens/Plans';
import { usePaymentRequests } from './data';

export type Screen = keyof typeof ar.nav;

export function App() {
  const [state, setState] = useState<{ ready: boolean; user: User | null; admin: boolean }>({
    ready: false,
    user: null,
    admin: false,
  });

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user ?? null;
      // الدور في app_metadata (يضبطه السيرفر فقط، والمستخدم لا يعدّله)
      const admin = user?.app_metadata.role === 'super_admin';
      setState({ ready: true, user, admin });
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!state.ready) return <div className="p-8 text-center text-white/60">{ar.common.loading}</div>;
  if (!state.user || !state.admin) return <Login notAdmin={!!state.user && !state.admin} />;
  return <Shell />;
}

function Login({ notAdmin }: { notAdmin: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
    } catch {
      setError(ar.login.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <form onSubmit={submit} className="space-y-3">
          <h1 className="text-xl font-extrabold text-primary">{ar.login.title}</h1>
          <input
            className={inputClass}
            type="email"
            dir="ltr"
            placeholder={ar.login.email}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            className={inputClass}
            type="password"
            dir="ltr"
            placeholder={ar.login.password}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {(error || notAdmin) && (
            <div className="text-sm text-busy">{error ?? ar.login.notAdmin}</div>
          )}
          <Button className="w-full" disabled={busy || !email || !password}>
            {ar.login.submit}
          </Button>
          {notAdmin && (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => void supabase.auth.signOut()}
            >
              {ar.login.logout}
            </Button>
          )}
        </form>
      </Card>
    </div>
  );
}

const icons: Record<Screen, string> = {
  dashboard: 'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  tenants:
    'M3 9 4.5 4h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0',
  payments: 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20M6 15h4',
  plans: 'm12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
};

function Icon({ name }: { name: Screen }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
      aria-hidden
    >
      <path d={icons[name]} />
    </svg>
  );
}

function Shell() {
  const [screen, setScreen] = useState<Screen>('dashboard');
  const screens = Object.keys(ar.nav) as Screen[];
  const { rows: requests } = usePaymentRequests();
  const pending = requests.filter((r) => r.status === 'pending').length;
  const badge = (s: Screen) =>
    s === 'payments' && pending > 0 ? (
      <span className="absolute -top-1 end-0 min-w-5 rounded-full bg-secondary px-1 text-center text-[11px] font-bold leading-5 text-white">
        {pending}
      </span>
    ) : null;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2">
          <div className="flex items-center gap-2">
            <span className="font-extrabold text-primary">PlayDesk</span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/70">
              {ar.adminTag}
            </span>
          </div>
          {/* تبويبات الشاشات الكبيرة */}
          <nav className="hidden flex-1 gap-1 md:flex">
            {screens.map((s) => (
              <button
                key={s}
                onClick={() => setScreen(s)}
                className={`relative rounded-lg px-3 font-semibold ${
                  screen === s ? 'bg-primary/15 text-primary' : 'text-white/70 hover:bg-white/5'
                }`}
              >
                {ar.nav[s]}
                {badge(s)}
              </button>
            ))}
          </nav>
          <Button
            variant="ghost"
            className="ms-auto !min-h-9 !py-1 text-sm"
            onClick={() => void supabase.auth.signOut()}
          >
            {ar.login.logout}
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-3 pb-28 sm:p-4 md:pb-8">
        <h1 className="mb-3 text-2xl font-extrabold md:hidden">{ar.nav[screen]}</h1>
        {screen === 'dashboard' && <Dashboard onOpen={setScreen} />}
        {screen === 'tenants' && <Tenants />}
        {screen === 'payments' && <Payments />}
        {screen === 'plans' && <Plans />}
      </main>
      {/* شريط تنقل سفلي للموبايل */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-bg/95 backdrop-blur md:hidden">
        {screens.map((s) => (
          <button
            key={s}
            onClick={() => setScreen(s)}
            className={`flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-xs font-semibold ${
              screen === s ? 'text-primary' : 'text-white/50'
            }`}
          >
            <span className="relative px-2">
              <Icon name={s} />
              {badge(s)}
            </span>
            {ar.nav[s]}
          </button>
        ))}
      </nav>
    </div>
  );
}
