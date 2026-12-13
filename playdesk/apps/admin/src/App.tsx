import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { ar } from './ar';
import { Button, Card, inputClass } from './ui';
import { Dashboard } from './screens/Dashboard';
import { Tenants } from './screens/Tenants';
import { Payments } from './screens/Payments';
import { Plans } from './screens/Plans';

type Screen = keyof typeof ar.nav;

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

function Shell() {
  const [screen, setScreen] = useState<Screen>('dashboard');
  const screens = Object.keys(ar.nav) as Screen[];
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-4 py-2">
          <div className="font-extrabold text-primary">{ar.appName}</div>
          <nav className="flex flex-1 gap-1">
            {screens.map((s) => (
              <button
                key={s}
                onClick={() => setScreen(s)}
                className={`rounded-lg px-3 ${screen === s ? 'bg-primary/15 text-primary' : 'text-white/70 hover:bg-white/5'}`}
              >
                {ar.nav[s]}
              </button>
            ))}
          </nav>
          <Button variant="ghost" onClick={() => void supabase.auth.signOut()}>
            {ar.login.logout}
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4">
        {screen === 'dashboard' && <Dashboard />}
        {screen === 'tenants' && <Tenants />}
        {screen === 'payments' && <Payments />}
        {screen === 'plans' && <Plans />}
      </main>
    </div>
  );
}
