import { useState } from 'react';
import { orderBy, where } from 'firebase/firestore';
import { businessDayOf, expenseSchema, paths, reportRange, toMillis } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { dateTime, money } from '../lib/format';
import { run } from '../lib/run';
import {
  Button,
  Card,
  Confirm,
  Field,
  MoneyInput,
  Segmented,
  Spinner,
  Stat,
  TextInput,
} from '../components/ui';

export function Expenses() {
  const { tenantId, tenant, isOwner } = useTenant();
  const today = businessDayOf(
    Date.now(),
    tenant.settings.businessDayStartHour,
    tenant.settings.timezone,
  );
  const [kind, setKind] = useState<'day' | 'week' | 'month'>('day');
  const { from, to } = reportRange(today, kind);
  const expenses = useCollection(
    paths.expenses(tenantId),
    expenseSchema,
    [
      where('businessDay', '>=', from),
      where('businessDay', '<=', to),
      orderBy('businessDay', 'desc'),
    ],
    [from, to],
  );
  const [category, setCategory] = useState<string>(ar.expenses.categories[0] ?? '');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const total = expenses.data.reduce((s, e) => s + e.amountPiasters, 0);

  async function add() {
    if (!amount) return;
    setBusy(true);
    const r = await run(
      'addExpense',
      { category, amountPiasters: amount, note: note.trim() },
      ar.expenses.saved,
    );
    setBusy(false);
    if (r) {
      setAmount(null);
      setNote('');
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.expenses.title}</h1>
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.expenses.add}</h2>
        <div className="flex flex-wrap gap-2">
          {ar.expenses.categories.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`rounded-full border px-3 ${category === c ? 'border-primary bg-primary/15 text-primary' : 'border-border text-white/70'}`}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={ar.expenses.amount}>
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
          <Field label={ar.expenses.note}>
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button className="w-full" busy={busy} disabled={!amount} onClick={() => void add()}>
              {ar.expenses.add}
            </Button>
          </div>
        </div>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-72">
          <Segmented
            value={kind}
            onChange={setKind}
            options={(['day', 'week', 'month'] as const).map((k) => ({
              value: k,
              label: ar.report.range[k],
            }))}
          />
        </div>
        <span className="text-white/50" dir="ltr">
          {ar.report.rangeLabel(from, to)}
        </span>
      </div>
      <Stat label={ar.expenses.total} value={money(total)} accent />
      {expenses.loading ? (
        <Spinner />
      ) : expenses.data.length === 0 ? (
        <Card className="text-white/50">{ar.expenses.empty}</Card>
      ) : (
        <Card>
          {expenses.data.map((e) => (
            <div
              key={e.id}
              className="flex items-center justify-between gap-2 border-b border-border py-2 last:border-0"
            >
              <div>
                <div className="font-bold">{e.category}</div>
                <div className="text-xs text-white/40">
                  {dateTime(toMillis(e.createdAt))} {e.note && `· ${e.note}`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold">{money(e.amountPiasters)}</span>
                {isOwner && (
                  <Button
                    variant="ghost"
                    className="!min-h-9 !py-1 text-sm"
                    onClick={() => setDeleting(e.id)}
                  >
                    {ar.expenses.delete}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </Card>
      )}
      <Confirm
        open={deleting !== null}
        title={ar.expenses.delete}
        message={ar.expenses.deleteReason}
        requireReason
        variant="danger"
        onClose={() => setDeleting(null)}
        onConfirm={async (reason) => {
          if (deleting)
            await run('deleteExpense', { expenseId: deleting, reason }, ar.expenses.deleted);
          setDeleting(null);
        }}
      />
    </div>
  );
}
