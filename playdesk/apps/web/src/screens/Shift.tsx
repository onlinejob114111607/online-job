import { useState } from 'react';
import { invoiceSchema, sessionSchema, toMillis, type PaymentMethod } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { BranchSwitcher } from '../components/Branches';
import { useTenant } from '../store/tenant';
import { useAuth } from '../store/auth';
import { paths, useCollection, where } from '../lib/db';
import { dateTime, money } from '../lib/format';
import { run } from '../lib/run';
import { Button, Card, Confirm, Field, MoneyInput, Stat, TextInput } from '../components/ui';

/** فتح وردية برصيد افتتاحي (يظهر بعد تسجيل الدخول إن لم تكن هناك وردية مفتوحة). */
export function OpenShift() {
  const { tenant } = useTenant();
  const { logout } = useAuth();
  const [cash, setCash] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm space-y-4">
        <div>
          <h1 className="text-2xl font-extrabold text-primary">{tenant.name}</h1>
          <p className="text-white/50">{ar.shift.openTitle}</p>
        </div>
        <BranchSwitcher />
        <Field label={ar.shift.openingCash}>
          <MoneyInput value={cash} onChange={setCash} />
        </Field>
        <Button
          className="w-full"
          busy={busy}
          disabled={cash === null}
          onClick={async () => {
            setBusy(true);
            await run('openShift', { openingCashPiasters: cash ?? 0 });
            setBusy(false);
          }}
        >
          {ar.shift.open}
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => void logout()}>
          {ar.auth.logout}
        </Button>
      </Card>
    </main>
  );
}

/** إغلاق الوردية: المتوقع مقابل الفعلي والفرق. */
export function CloseShift() {
  const { tenantId, shift } = useTenant();
  const invoices = useCollection(
    shift ? paths.invoices(tenantId) : null,
    invoiceSchema,
    [where('shiftId', '==', shift?.id ?? '')],
    [shift?.id],
  );
  const running = useCollection(
    shift ? paths.sessions(tenantId) : null,
    sessionSchema,
    [where('shiftId', '==', shift?.id ?? ''), where('status', 'in', ['running', 'paused'])],
    [shift?.id],
  );
  const [counted, setCounted] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<{
    expectedCashPiasters: number;
    differencePiasters: number;
  } | null>(null);

  if (result) {
    return (
      <Card className="mx-auto max-w-md space-y-3 text-center">
        <h2 className="text-xl font-bold">{ar.shift.closedResult}</h2>
        <Stat label={ar.shift.expected} value={money(result.expectedCashPiasters)} />
        <Stat label={ar.shift.difference} value={money(result.differencePiasters)} accent />
      </Card>
    );
  }
  if (!shift) return null;

  const byMethod: Record<PaymentMethod, number> = {
    cash: 0,
    instapay: 0,
    vodafone_cash: 0,
    card: 0,
  };
  for (const i of invoices.data) byMethod[i.paymentMethod] += i.totalPiasters;
  const expected = shift.openingCashPiasters + byMethod.cash;
  const diff = counted === null ? null : counted - expected;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.shift.closeTitle}</h1>
      <p className="text-white/50">
        {ar.shift.openedAt}: {dateTime(toMillis(shift.openedAt))} · {ar.shift.invoices}:{' '}
        {invoices.data.length}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(Object.keys(byMethod) as PaymentMethod[]).map((m) => (
          <Stat key={m} label={ar.checkout.methods[m]} value={money(byMethod[m])} />
        ))}
      </div>
      {running.data.length > 0 && (
        <p className="rounded-xl bg-reserved/15 p-3 text-reserved">{ar.shift.runningWarning}</p>
      )}
      <Card className="space-y-4">
        <div className="rounded-2xl border border-primary/40 bg-primary/5 p-4">
          <div className="space-y-1 text-sm text-white/60">
            <div className="flex justify-between">
              <span>{ar.shift.openingLine}</span>
              <span>{money(shift.openingCashPiasters)}</span>
            </div>
            <div className="flex justify-between">
              <span>+ {ar.shift.cashSales}</span>
              <span>{money(byMethod.cash)}</span>
            </div>
          </div>
          <div className="mt-2 flex items-baseline justify-between border-t border-border pt-2">
            <span className="font-bold">{ar.shift.expected}</span>
            <span className="text-3xl font-extrabold text-primary">{money(expected)}</span>
          </div>
        </div>
        <Field label={ar.shift.counted}>
          <MoneyInput value={counted} onChange={setCounted} />
        </Field>
        {diff !== null && (
          <p className={`text-lg font-bold ${diff === 0 ? 'text-available' : 'text-busy'}`}>
            {ar.shift.difference}: {money(diff)}
          </p>
        )}
        <Field label={ar.shift.notes}>
          <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Button
          variant="danger"
          className="w-full"
          disabled={counted === null}
          onClick={() => setConfirm(true)}
        >
          {ar.shift.close}
        </Button>
      </Card>
      <Confirm
        open={confirm}
        title={ar.shift.closeTitle}
        message={ar.shift.closeConfirm}
        variant="danger"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          const r = await run('closeShift', {
            shiftId: shift.id,
            countedCashPiasters: counted ?? 0,
            notes,
          });
          if (r?.status === 'done') setResult(r.data);
        }}
      />
    </div>
  );
}
