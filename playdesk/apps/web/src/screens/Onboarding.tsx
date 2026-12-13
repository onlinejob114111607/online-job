import { useState } from 'react';
import { registerTenantInput } from '@playdesk/shared';
import { callNow } from '../lib/api';
import { ar } from '../i18n/ar';
import { useAuth } from '../store/auth';
import { Button, Card, Field, MoneyInput, TextInput } from '../components/ui';

interface TypeRow {
  key: string;
  name: string;
  single: number | null;
  multi: number | null;
  count: number;
}

const DEFAULT_TYPES: TypeRow[] = [
  { key: 'ps5', name: 'PS5', single: 4000, multi: 6000, count: 5 },
  { key: 'ps4', name: 'PS4', single: 3000, multi: 4500, count: 4 },
  { key: 'vip', name: 'VIP Room', single: 8000, multi: 10000, count: 1 },
];

export function Onboarding() {
  const { refreshClaims, logout, user } = useAuth();
  const [tenantName, setTenantName] = useState('');
  const [ownerName, setOwnerName] = useState(user?.displayName ?? '');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [types, setTypes] = useState<TypeRow[]>(DEFAULT_TYPES);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const update = (key: string, patch: Partial<TypeRow>) =>
    setTypes((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const parsed = registerTenantInput.safeParse({
      tenantName,
      ownerName,
      phone,
      address: address || undefined,
      deviceTypes: types
        .filter((t) => t.name.trim())
        .map((t) => ({
          name: t.name,
          rates: { single: t.single ?? -1, multi: t.multi ?? -1 },
          count: t.count,
        })),
    });
    if (!parsed.success) {
      setError(ar.common.required);
      return;
    }
    setBusy(true);
    try {
      await callNow('registerTenant', parsed.data);
      await refreshClaims();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl p-4">
      <Card>
        <h1 className="text-2xl font-extrabold text-primary">{ar.onboarding.title}</h1>
        <p className="mb-6 text-white/50">{ar.onboarding.subtitle}</p>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ar.onboarding.tenantName}>
              <TextInput
                required
                value={tenantName}
                onChange={(e) => setTenantName(e.target.value)}
              />
            </Field>
            <Field label={ar.onboarding.ownerName}>
              <TextInput
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
              />
            </Field>
            <Field label={ar.onboarding.phone}>
              <TextInput
                required
                dir="ltr"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field label={ar.onboarding.address}>
              <TextInput value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          </div>

          <h2 className="pt-2 text-lg font-bold">{ar.onboarding.devicesTitle}</h2>
          {types.map((t) => (
            <div
              key={t.key}
              className="grid grid-cols-2 gap-2 rounded-xl border border-border p-3 sm:grid-cols-4"
            >
              <Field label={ar.onboarding.typeName}>
                <TextInput
                  value={t.name}
                  onChange={(e) => update(t.key, { name: e.target.value })}
                />
              </Field>
              <Field label={ar.onboarding.count}>
                <TextInput
                  type="number"
                  min={0}
                  max={50}
                  dir="ltr"
                  value={t.count}
                  onChange={(e) =>
                    update(t.key, { count: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </Field>
              <Field label={ar.onboarding.singleRate}>
                <MoneyInput value={t.single} onChange={(v) => update(t.key, { single: v })} />
              </Field>
              <Field label={ar.onboarding.multiRate}>
                <MoneyInput value={t.multi} onChange={(v) => update(t.key, { multi: v })} />
              </Field>
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setTypes((ts) => [
                ...ts,
                { key: crypto.randomUUID(), name: '', single: null, multi: null, count: 1 },
              ])
            }
          >
            + {ar.onboarding.addType}
          </Button>

          {error && <p className="text-busy">{error}</p>}
          <div className="flex gap-3">
            <Button type="submit" className="flex-1" busy={busy}>
              {ar.onboarding.submit}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void logout()}>
              {ar.auth.logout}
            </Button>
          </div>
        </form>
      </Card>
    </main>
  );
}
