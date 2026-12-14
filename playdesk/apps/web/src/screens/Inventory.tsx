import { useState } from 'react';
import { stockItemSchema, type StockItem, type StockUnit } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { orderBy, paths, useCollection, type WithId } from '../lib/db';
import { money } from '../lib/format';
import { run } from '../lib/run';
import { Locked } from '../components/Locked';
import {
  DeleteButton,
  Button,
  Card,
  Field,
  Modal,
  MoneyInput,
  Segmented,
  Spinner,
  TextInput,
  EmptyState,
} from '../components/ui';

export function Inventory() {
  return (
    <Locked feature="inventory">
      <InventoryInner />
    </Locked>
  );
}

const isLow = (s: StockItem) => s.qty <= s.lowStockThreshold;

function InventoryInner() {
  const { tenantId } = useTenant();
  const stock = useCollection(paths.stockItems(tenantId), stockItemSchema, [orderBy('name')]);
  const [editing, setEditing] = useState<WithId<StockItem> | 'new' | null>(null);
  const [adjusting, setAdjusting] = useState<WithId<StockItem> | null>(null);
  const low = stock.data.filter(isLow);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold">{ar.inventory.title}</h1>
        <Button onClick={() => setEditing('new')}>{ar.inventory.add}</Button>
      </div>
      {low.length > 0 && (
        <Card className="border-reserved/60 bg-reserved/10 text-reserved">
          ⚠️ {ar.inventory.lowAlert(low.length)}: {low.map((s) => s.name).join('، ')}
        </Card>
      )}
      <p className="text-sm text-white/50">{ar.inventory.linkHint}</p>
      {stock.loading ? (
        <Spinner />
      ) : stock.data.length === 0 ? (
        <EmptyState
          text={ar.inventory.empty}
          action={ar.inventory.add}
          onAction={() => setEditing('new')}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {stock.data.map((s) => (
            <Card key={s.id} className={isLow(s) ? 'border-reserved/60' : ''}>
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-bold">{s.name}</div>
                  <div className="text-sm text-white/50">
                    {ar.inventory.cost}: {money(s.costPiasters)} / {ar.inventory.units[s.unit]}
                  </div>
                </div>
                {isLow(s) && (
                  <span className="rounded-full bg-reserved/20 px-2 text-xs font-bold text-reserved">
                    {ar.inventory.low}
                  </span>
                )}
              </div>
              <div className="my-3 text-3xl font-extrabold">
                <span className="timer">{formatQty(s.qty)}</span>{' '}
                <span className="text-base text-white/50">{ar.inventory.units[s.unit]}</span>
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" onClick={() => setAdjusting(s)}>
                  {ar.inventory.changeQty}
                </Button>
                <Button variant="ghost" onClick={() => setEditing(s)}>
                  {ar.inventory.edit}
                </Button>
                <DeleteButton
                  name={s.name}
                  onDelete={() => run('deleteStockItem', { stockItemId: s.id }, ar.del.done)}
                />
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <StockForm item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
      {adjusting && <AdjustForm item={adjusting} onClose={() => setAdjusting(null)} />}
    </div>
  );
}

const formatQty = (q: number) => String(Math.round(q * 1000) / 1000);

function StockForm({ item, onClose }: { item: WithId<StockItem> | null; onClose: () => void }) {
  const [name, setName] = useState(item?.name ?? '');
  const [unit, setUnit] = useState<StockUnit>(item?.unit ?? 'piece');
  const [threshold, setThreshold] = useState(String(item?.lowStockThreshold ?? 0));
  const [cost, setCost] = useState<number | null>(item?.costPiasters ?? 0);
  const [initial, setInitial] = useState('0');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const r = await run(
      'saveStockItem',
      {
        id: item?.id ?? null,
        name: name.trim(),
        unit,
        lowStockThreshold: Number(threshold) || 0,
        costPiasters: cost ?? 0,
        initialQty: item ? 0 : Number(initial) || 0,
      },
      ar.inventory.saved,
    );
    setBusy(false);
    if (r) onClose();
  }

  return (
    <Modal open onClose={onClose} title={item ? ar.inventory.edit : ar.inventory.add}>
      <div className="space-y-3">
        <Field label={ar.inventory.name}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={ar.inventory.unit}>
          <Segmented
            value={unit}
            onChange={setUnit}
            options={(['piece', 'kg', 'liter'] as const).map((u) => ({
              value: u,
              label: ar.inventory.units[u],
            }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={ar.inventory.threshold}>
            <TextInput
              inputMode="decimal"
              dir="ltr"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </Field>
          <Field label={ar.inventory.cost}>
            <MoneyInput value={cost} onChange={setCost} />
          </Field>
        </div>
        {!item && (
          <Field label={ar.inventory.initialQty}>
            <TextInput
              inputMode="decimal"
              dir="ltr"
              value={initial}
              onChange={(e) => setInitial(e.target.value)}
            />
          </Field>
        )}
        <Button className="w-full" busy={busy} disabled={!name.trim()} onClick={() => void save()}>
          {ar.common.save}
        </Button>
      </div>
    </Modal>
  );
}

function AdjustForm({ item, onClose }: { item: WithId<StockItem>; onClose: () => void }) {
  const [kind, setKind] = useState<'restock' | 'adjust' | 'count'>('restock');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const n = Number(amount.replace(',', '.'));
  const counting = kind === 'count';
  // الجرد: الفرق بين الكمية الفعلية والمسجّلة
  const delta = counting ? Math.round((n - item.qty) * 1000) / 1000 : kind === 'restock' ? n : -n;
  const why = reason.trim() || (counting ? ar.inventory.countReason : '');
  const valid =
    amount.trim() !== '' &&
    Number.isFinite(n) &&
    (counting ? n >= 0 : n > 0) &&
    delta !== 0 &&
    why.length >= 3;

  async function save() {
    setBusy(true);
    const r = await run(
      'adjustStock',
      { stockItemId: item.id, delta, reason: why },
      ar.inventory.restockDone,
    );
    setBusy(false);
    if (r) onClose();
  }

  return (
    <Modal open onClose={onClose} title={item.name}>
      <div className="space-y-3">
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'restock', label: ar.inventory.restock },
            { value: 'adjust', label: ar.inventory.adjust },
            { value: 'count', label: ar.inventory.count },
          ]}
        />
        <p className="text-sm text-white/60">
          {ar.inventory.current}:{' '}
          <span className="timer font-bold text-white">{formatQty(item.qty)}</span>{' '}
          {ar.inventory.units[item.unit]}
        </p>
        <Field
          label={`${counting ? ar.inventory.newQty : ar.inventory.amount} (${ar.inventory.units[item.unit]})`}
        >
          <TextInput
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={ar.inventory.reason}>
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Button className="w-full" busy={busy} disabled={!valid} onClick={() => void save()}>
          {ar.common.save}
        </Button>
      </div>
    </Modal>
  );
}
