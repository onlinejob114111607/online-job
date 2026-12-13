import { useEffect, useState } from 'react';
import type { CallableOutputs } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { callNow, newOpId } from '../lib/api';
import { useAuth } from '../store/auth';
import { useNav } from '../store/nav';
import { useTenant } from '../store/tenant';
import { toast } from '../store/toast';
import { Button, Card, Field, TextInput } from './ui';

type Branch = CallableOutputs['listBranches']['branches'][number];

function useBranches(enabled: boolean, version = 0) {
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    callNow('listBranches', {})
      .then((r) => alive && setBranches(r.branches))
      .catch((e: unknown) => console.warn('listBranches', e));
    return () => {
      alive = false;
    };
  }, [enabled, version]);
  return branches;
}

async function switchTo(tenantId: string) {
  try {
    await callNow('switchBranch', { tenantId });
    await useAuth.getState().refreshClaims();
    useNav.getState().go('devices');
    toast.success(ar.branches.switched);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : ar.errors.generic);
  }
}

/** قائمة تبديل الفرع في الهيدر (للمالك في باقة فيها فروع متعددة). */
export function BranchSwitcher() {
  const { isOwner, can, tenantId } = useTenant();
  const branches = useBranches(isOwner && can('multiBranch'));
  if (branches.length < 2) return null;
  return (
    <select
      aria-label={ar.branches.switch}
      className="rounded-lg border border-border bg-surface px-2 py-1 text-sm"
      value={tenantId}
      onChange={(e) => void switchTo(e.target.value)}
    >
      {branches.map((b) => (
        <option key={b.tenantId} value={b.tenantId}>
          {b.name}
          {b.isMain ? ` (${ar.branches.main})` : ''}
        </option>
      ))}
    </select>
  );
}

/** إدارة الفروع في الإعدادات. */
export function BranchesSettings() {
  const { plan, tenantId } = useTenant();
  const [version, setVersion] = useState(0);
  const branches = useBranches(true, version);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.settings.branches}</h2>
        <p className="text-sm text-white/50">{ar.branches.hint}</p>
        <p className="text-sm text-white/50">{ar.branches.limit(plan.limits.maxBranches)}</p>
        {branches.map((b) => (
          <div
            key={b.tenantId}
            className="flex items-center justify-between border-t border-border pt-2"
          >
            <span className="font-bold">
              {b.name}{' '}
              {b.isMain && <span className="text-sm text-primary">({ar.branches.main})</span>}
            </span>
            {b.tenantId !== tenantId && (
              <Button variant="ghost" onClick={() => void switchTo(b.tenantId)}>
                {ar.branches.switch}
              </Button>
            )}
          </div>
        ))}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.branches.add}</h2>
        <Field label={ar.branches.name}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={ar.branches.address}>
          <TextInput value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Button
          disabled={busy || name.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            try {
              await callNow('createBranch', {
                opId: newOpId(),
                name: name.trim(),
                address: address.trim() || null,
              });
              toast.success(ar.branches.created);
              setName('');
              setAddress('');
              setVersion((v) => v + 1);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : ar.errors.generic);
            } finally {
              setBusy(false);
            }
          }}
        >
          {ar.branches.add}
        </Button>
      </Card>
    </div>
  );
}
