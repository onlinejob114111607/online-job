import { useState } from 'react';
import { businessDayOf, expenseSchema, reportRange, toMillis } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { limit, orderBy, paths, useCollection, where } from '../lib/db';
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
  EmptyState,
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
  // أنواع مخصصة استُخدمت سابقًا تظهر مع الأنواع الافتراضية
  const recent = useCollection(
    paths.expenses(tenantId),
    expenseSchema,
    [orderBy('createdAt', 'desc'), limit(200)],
    [],
  );
  const types = [
    ...new Set<string>([...ar.expenses.categories, ...recent.data.map((e) => e.category)]),
  ];
  const [category, setCategory] = useState<string>(ar.expenses.categories[0] ?? '');
  const [custom, setCustom] = useState<string | null>(null);
  const chosen = custom !== null ? custom.trim() : category;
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
      { category: chosen, amountPiasters: amount, note: note.trim() },
      ar.expenses.saved,
    );
    setBusy(false);
    if (r) {
      setAmount(null);
      setNote('');
      if (custom !== null) {
        setCategory(chosen);
        setCustom(null);
      }
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.expenses.title}</h1>
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.expenses.add}</h2>
        <div className="flex flex-wrap gap-2">
          {types.map((c) => (
            <button
              key={c}
              onClick={() => {
                setCategory(c);
                setCustom(null);
              }}
              className={`rounded-full border px-3 ${custom === null && category === c ? 'border-primary bg-primary/15 text-primary' : 'border-border text-white/70'}`}
            >
              {c}
            </button>
          ))}
          <button
            onClick={() => setCustom('')}
            className={`rounded-full border border-dashed px-3 ${custom !== null ? 'border-primary bg-primary/15 text-primary' : 'border-border text-white/70'}`}
          >
            {ar.expenses.newType}
          </button>
        </div>
        {custom !== null && (
          <Field label={ar.expenses.typeName}>
            <TextInput
              autoFocus
              maxLength={40}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={ar.expenses.amount}>
            <MoneyInput value={amount} onChange={setAmount} />
          </Field>
          <Field label={ar.expenses.note}>
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <Button
              className="w-full"
              busy={busy}
              disabled={!amount || !chosen}
              onClick={() => void add()}
            >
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
        <EmptyState text={ar.expenses.empty} />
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
