import { useState } from 'react';
import { orderSchema, type PaymentMethod } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { paths, useCollection, where } from '../lib/db';
import { money } from '../lib/format';
import { run } from '../lib/run';
import { OrderPicker } from '../components/OrderPicker';
import { Receipt, type ReceiptData } from '../components/Receipt';
import { Button, Card, Field, Modal, MoneyInput, Segmented, TextInput } from '../components/ui';

export function Cafe() {
  const { tenantId, devices, shift } = useTenant();
  const [target, setTarget] = useState<string>(''); // '' = طلب مستقل، وإلا sessionId
  const [selected, setSelected] = useState<string[]>([]);
  const [table, setTable] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  const busyDevices = devices.filter((d) => d.status === 'busy' && d.currentSessionId);
  const standalone = useCollection(paths.orders(tenantId), orderSchema, [
    where('sessionId', '==', null),
    where('status', '==', 'open'),
  ]).data;
  const chosen = standalone.filter((o) => selected.includes(o.id));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card>
        <h1 className="mb-4 text-2xl font-extrabold">{ar.cafe.title}</h1>
        <OrderPicker
          submitLabel={ar.cafe.submit}
          extra={
            <>
              <Field label={ar.cafe.target}>
                <select
                  className="min-h-[44px] w-full rounded-xl border border-border bg-bg px-3"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">{ar.cafe.standalone}</option>
                  {busyDevices.map((d) => (
                    <option key={d.id} value={d.currentSessionId ?? ''}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </Field>
              {!target && (
                <Field label={ar.cafe.tableNumber}>
                  <TextInput
                    value={table}
                    maxLength={20}
                    placeholder={ar.cafe.tablePlaceholder}
                    onChange={(e) => setTable(e.target.value)}
                  />
                </Field>
              )}
            </>
          }
          onSubmit={async (items) => {
            const r = await run(
              'addOrder',
              {
                sessionId: target || null,
                tableNumber: target ? null : table.trim() || null,
                items,
              },
              ar.cafe.added,
            );
            if (r?.status === 'done' && !target) setSelected((s) => [...s, r.data.orderId]);
            return r !== null;
          }}
        />
      </Card>

      <Card className="h-fit space-y-3">
        <h2 className="font-bold">{ar.cafe.openOrders}</h2>
        {standalone.length === 0 && <p className="text-sm text-white/40">{ar.session.noOrders}</p>}
        {standalone.map((o) => (
          <label
            key={o.id}
            className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-2"
          >
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#00E5FF]"
              checked={selected.includes(o.id)}
              onChange={(e) =>
                setSelected((s) => (e.target.checked ? [...s, o.id] : s.filter((x) => x !== o.id)))
              }
            />
            <span className="flex-1 text-sm">
              {o.tableNumber && (
                <b className="me-1 rounded-md bg-primary/15 px-1.5 text-primary">
                  {ar.cafe.table} {o.tableNumber}
                </b>
              )}
              {o.items.map((i) => `${i.name} × ${i.qty}`).join('، ')}
            </span>
            <span className="font-bold">{money(o.totalPiasters)}</span>
          </label>
        ))}
        <Button
          variant="success"
          className="w-full"
          disabled={chosen.length === 0 || !shift}
          onClick={() => setPayOpen(true)}
        >
          {ar.checkout.pay} ({money(chosen.reduce((s, o) => s + o.totalPiasters, 0))})
        </Button>
      </Card>

      <StandalonePay
        open={payOpen}
        orders={chosen}
        onClose={() => setPayOpen(false)}
        onPaid={(r) => {
          setSelected([]);
          setPayOpen(false);
          setReceipt(r);
        }}
      />
      <Receipt data={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}

function StandalonePay({
  open,
  orders,
  onClose,
  onPaid,
}: {
  open: boolean;
  orders: {
    id: string;
    tableNumber: string | null;
    totalPiasters: number;
    items: { name: string; qty: number; unitPricePiasters: number }[];
  }[];
  onClose: () => void;
  onPaid: (r: ReceiptData) => void;
}) {
  const { shift } = useTenant();
  const [discount, setDiscount] = useState<number | null>(0);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [busy, setBusy] = useState(false);
  const subtotal = orders.reduce((s, o) => s + o.totalPiasters, 0);
  const total = subtotal - (discount ?? 0);

  return (
    <Modal open={open} onClose={onClose} title={ar.checkout.title}>
      <div className="space-y-4">
        <Field label={ar.checkout.discount}>
          <MoneyInput value={discount} onChange={setDiscount} />
        </Field>
        <Segmented
          value={method}
          onChange={setMethod}
          options={(['cash', 'instapay', 'vodafone_cash', 'card'] as const).map((m) => ({
            value: m,
            label: ar.checkout.methods[m],
          }))}
        />
        <div className="flex justify-between text-2xl font-extrabold text-primary">
          <span>{ar.checkout.total}</span>
          <span>{money(Math.max(0, total))}</span>
        </div>
        <Button
          variant="success"
          className="w-full"
          busy={busy}
          disabled={!shift || discount === null || discount > subtotal}
          onClick={async () => {
            if (!shift) return;
            setBusy(true);
            const r = await run('pay', {
              shiftId: shift.id,
              sessionId: null,
              orderIds: orders.map((o) => o.id),
              discountPiasters: discount ?? 0,
              paymentMethod: method,
            });
            setBusy(false);
            if (r?.status === 'done') {
              onPaid({
                number: r.data.number,
                deviceLabel: null,
                tableNumber:
                  [...new Set(orders.map((o) => o.tableNumber).filter(Boolean))].join('، ') || null,
                timePiasters: 0,
                orders: orders.flatMap((o) => o.items),
                discountPiasters: discount ?? 0,
                totalPiasters: r.data.totalPiasters,
                method,
                paidAt: Date.now(),
              });
            }
          }}
        >
          {ar.checkout.pay}
        </Button>
      </div>
    </Modal>
  );
}
