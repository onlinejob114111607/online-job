import { useState } from 'react';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { firebase } from '../lib/firebase';
import { ar } from '../i18n/ar';
import { Button, Card, Field, TextInput } from '../components/ui';

function authMessage(code: string): string {
  if (code.includes('email-already-in-use')) return ar.auth.emailInUse;
  if (code.includes('weak-password')) return ar.auth.weakPassword;
  if (
    code.includes('invalid') ||
    code.includes('user-not-found') ||
    code.includes('wrong-password')
  )
    return ar.auth.invalid;
  return ar.errors.generic;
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
      const { auth } = firebase();
      if (mode === 'login') await signInWithEmailAndPassword(auth, email.trim(), password);
      else await createUserWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setError(authMessage((err as { code?: string }).code ?? ''));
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
