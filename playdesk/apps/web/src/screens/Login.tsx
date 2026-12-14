import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { ar } from '../i18n/ar';
import { Button, Card, Field, TextInput } from '../components/ui';

/** رموز أخطاء Supabase Auth → رسالة عربية */
function authMessage(code: string): string {
  if (code.includes('already') || code === 'email_exists') return ar.auth.emailInUse;
  if (code.includes('weak_password')) return ar.auth.weakPassword;
  if (code === 'email_not_confirmed') return ar.auth.confirmEmail;
  if (code.includes('invalid_credentials')) return ar.auth.invalid;
  if (/fetch|network/i.test(code)) return ar.errors.network;
  // رمز الخطأ يظهر بين قوسين لتسهيل التشخيص
  return `${ar.errors.generic} (${code})`;
}

export function Login() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const auth = supabase().auth;
      const creds = { email: email.trim(), password };
      const { data, error } =
        mode === 'login' ? await auth.signInWithPassword(creds) : await auth.signUp(creds);
      if (error) setError(authMessage(error.code ?? error.message));
      // تأكيد البريد مفعّل في المشروع: لا جلسة حتى يضغط الرابط
      else if (mode === 'register' && !data.session) setError(ar.auth.confirmEmail);
    } catch {
      setError(ar.errors.network);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-3xl font-extrabold text-primary">{ar.appName}</h1>
        <p className="mb-6 text-center text-white/50">
          {mode === 'login' ? ar.auth.login : ar.auth.register}
        </p>
        <form onSubmit={submit} className="space-y-4">
          <Field label={ar.auth.email}>
            <TextInput
              type="email"
              dir="ltr"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </Field>
          <Field label={ar.auth.password}>
            <TextInput
              type="password"
              dir="ltr"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </Field>
          {error && <p className="text-sm text-busy">{error}</p>}
          <Button type="submit" className="w-full" busy={busy}>
            {mode === 'login' ? ar.auth.login : ar.auth.register}
          </Button>
        </form>
        <button
          type="button"
          className="mt-4 w-full text-sm text-primary"
          onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
        >
          {mode === 'login' ? ar.auth.noAccount : ar.auth.haveAccount}
        </button>
      </Card>
    </main>
  );
}
