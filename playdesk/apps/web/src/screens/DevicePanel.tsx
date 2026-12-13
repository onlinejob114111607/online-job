import { useEffect, useRef, useState } from 'react';
import { where } from 'firebase/firestore';
import {
  calculateTimeCharge,
  fixedRemainingMs,
  formatDuration,
  orderSchema,
  paths,
  reservationSchema,
  type Device,
  type PaymentMethod,
  type PlayMode,
  type Session,
  type SessionMode,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection, useDoc, type WithId } from '../lib/firestore';
import { money } from '../lib/format';
import { run } from '../lib/run';
import {
  Button,
  Confirm,
  Drawer,
  Field,
  Modal,
  MoneyInput,
  Segmented,
  TextInput,
} from '../components/ui';
import { OrderPicker } from '../components/OrderPicker';
import { LoyaltyBox, type LoyaltyState } from '../components/LoyaltyBox';
import { Receipt, type ReceiptData } from '../components/Receipt';

interface Props {
  device: WithId<Device>;
  session: WithId<Session> | null;
  now: number;
  onClose: () => void;
  /** بعد النقل: اللوحة تتبع الجلسة إلى الجهاز الجديد */
  onSelect: (deviceId: string) => void;
}

export function DevicePanel({ device, session, now, onClose, onSelect }: Props) {
  const { typeById } = useTenant();
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const type = typeById[device.typeId];
  const title = `${device.label}${type ? ` — ${type.name}` : ''}`;

  return (
    <>
      <Drawer open onClose={onClose} title={title}>
        {device.status === 'available' && <StartForm device={device} onDone={onClose} />}
        {(device.status === 'maintenance' || device.status === 'reserved') && (
          <p className="text-white/60">{ar.devices.status[device.status]}</p>
        )}
        {device.status === 'busy' && !session && (
          <p className="text-white/50">{ar.common.loading}</p>
        )}
        {session && (session.status === 'running' || session.status === 'paused') && (
          <ActiveSession device={device} session={session} now={now} onTransferred={onSelect} />
        )}
        {session && session.status === 'ended' && (
          <Checkout device={device} session={session} onPaid={(r) => setReceipt(r)} />
        )}
      </Drawer>
      <Receipt
        data={receipt}
        onClose={() => {
          setReceipt(null);
          onClose();
        }}
      />
    </>
  );
}

const PRESETS = [30, 60, 90, 120];

function StartForm({ device, onDone }: { device: WithId<Device>; onDone: () => void }) {
  const { typeById, shift, readOnly } = useTenant();
  const rates = typeById[device.typeId]?.rates;
  const [playMode, setPlayMode] = useState<PlayMode>('single');
  const [mode, setMode] = useState<SessionMode>('open');
  const [minutes, setMinutes] = useState(60);
  const [busy, setBusy] = useState(false);

  return (
    <div className="space-y-5">
      <Field label="نمط اللعب">
        <Segmented
          value={playMode}
          onChange={setPlayMode}
          options={(['single', 'multi'] as const).map((m) => ({
            value: m,
            label: `${ar.playMode[m]}${rates ? ` · ${money(rates[m])}` : ''}`,
          }))}
        />
      </Field>
      <Field label="نوع الوقت">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: 'open', label: ar.session.open },
            { value: 'fixed', label: ar.session.fixed },
          ]}
        />
      </Field>
      {mode === 'fixed' && (
        <Field label={`${ar.session.duration} (${ar.common.minutes})`}>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <Button
                key={p}
                variant={minutes === p ? 'primary' : 'ghost'}
                onClick={() => setMinutes(p)}
              >
                {p}
              </Button>
            ))}
            <TextInput
              type="number"
              dir="ltr"
              min={1}
              className="!w-24"
              value={minutes}
              onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))}
            />
          </div>
        </Field>
      )}
      <Button
        className="w-full text-lg"
        variant="success"
        busy={busy}
        disabled={!shift || readOnly}
        onClick={async () => {
          if (!shift) return;
          setBusy(true);
          const r = await run('startSession', {
            deviceId: device.id,
            shiftId: shift.id,
            playMode,
            mode,
            plannedMinutes: mode === 'fixed' ? minutes : null,
          });
          setBusy(false);
          if (r) onDone();
        }}
      >
        ▶ {ar.session.start}
      </Button>
      {!shift && <p className="text-sm text-busy">{ar.session.noShift}</p>}
    </div>
  );
}

function useSessionOrders(sessionId: string) {
  const { tenantId } = useTenant();
  return useCollection(
    paths.orders(tenantId),
    orderSchema,
    [where('sessionId', '==', sessionId), where('status', '==', 'open')],
    [sessionId],
  ).data;
}

function OrdersList({ sessionId }: { sessionId: string }) {
  const orders = useSessionOrders(sessionId);
  const [cancelId, setCancelId] = useState<string | null>(null);
  return (
    <div>
      <h3 className="mb-2 font-bold">{ar.session.orders}</h3>
      {orders.length === 0 && <p className="text-sm text-white/40">{ar.session.noOrders}</p>}
      {orders.map((o) => (
        <div
          key={o.id}
          className="flex items-center justify-between border-b border-border py-1 text-sm"
        >
          <span>{o.items.map((i) => `${i.name} × ${i.qty}`).join('، ')}</span>
          <span className="flex items-center gap-2">
            {money(o.totalPiasters)}
            <button
              className="text-busy"
              aria-label={ar.cafe.cancelOrder}
              onClick={() => setCancelId(o.id)}
            >
              ✕
            </button>
          </span>
        </div>
      ))}
      <Confirm
        open={cancelId !== null}
        title={ar.cafe.cancelOrder}
        message={ar.cafe.cancelOrder}
        requireReason
        variant="danger"
        onClose={() => setCancelId(null)}
        onConfirm={async (reason) => {
          if (cancelId) await run('cancelOrder', { orderId: cancelId, reason });
        }}
      />
    </div>
  );
}

function ActiveSession({
  device,
  session,
  now,
  onTransferred,
}: {
  device: WithId<Device>;
  session: WithId<Session>;
  now: number;
  onTransferred: (deviceId: string) => void;
}) {
  const { tenant, devices, typeById, readOnly } = useTenant();
  const charge = calculateTimeCharge(session, tenant.settings, now);
  const remaining = fixedRemainingMs(session, now);
  const current = session.segments[session.segments.length - 1];
  const [dialog, setDialog] = useState<null | 'transfer' | 'extend' | 'order' | 'end' | 'cancel'>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [toDevice, setToDevice] = useState(device.id);
  const [toMode, setToMode] = useState<PlayMode>(
    current?.playMode === 'multi' ? 'single' : 'multi',
  );

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };
  const ref = { sessionId: session.id };
  const targets = devices.filter((d) => d.id === device.id || d.status === 'available');

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-bg p-3">
          <div className="text-xs text-white/40">{ar.devices.elapsed}</div>
          <div className="timer text-3xl text-primary">{formatDuration(charge.activeMs)}</div>
        </div>
        <div className="rounded-xl bg-bg p-3">
          <div className="text-xs text-white/40">{ar.devices.cost}</div>
          <div className="text-2xl font-extrabold text-secondary">
            {money(charge.chargePiasters)}
          </div>
        </div>
        {remaining !== null && (
          <div className="col-span-2 rounded-xl bg-bg p-3">
            <div className="text-xs text-white/40">{ar.devices.remaining}</div>
            <div className={`timer text-2xl ${remaining === 0 ? 'text-secondary' : ''}`}>
              {remaining === 0 ? ar.devices.timeUp : formatDuration(remaining)}
            </div>
          </div>
        )}
      </div>

      <details className="rounded-xl border border-border p-3 text-sm">
        <summary className="cursor-pointer font-bold">{ar.session.segments}</summary>
        {charge.breakdown.map((b) => {
          const seg = session.segments[b.segmentIndex];
          return (
            <div key={b.segmentIndex} className="flex justify-between py-1">
              <span>
                {seg
                  ? `${typeById[devices.find((d) => d.id === seg.deviceId)?.typeId ?? '']?.name ?? ''} · ${ar.playMode[seg.playMode]}`
                  : ''}
                {' — '}
                {Math.round(b.minutes)} {ar.common.minutes}
              </span>
              <span>{money(b.chargePiasters)}</span>
            </div>
          );
        })}
      </details>

      <div className="grid grid-cols-2 gap-2">
        {session.status === 'running' ? (
          <Button variant="ghost" busy={busy} onClick={() => act(() => run('pauseSession', ref))}>
            ⏸ {ar.session.pause}
          </Button>
        ) : (
          <Button
            variant="primary"
            busy={busy}
            onClick={() => act(() => run('resumeSession', ref))}
          >
            ▶ {ar.session.resume}
          </Button>
        )}
        <Button variant="ghost" onClick={() => setDialog('transfer')}>
          ⇄ {ar.session.transfer}
        </Button>
        {session.mode === 'fixed' && (
          <Button variant="ghost" onClick={() => setDialog('extend')}>
            + {ar.session.extend}
          </Button>
        )}
        <Button variant="secondary" disabled={readOnly} onClick={() => setDialog('order')}>
          ☕ {ar.session.addOrder}
        </Button>
        <Button variant="danger" className="col-span-2 text-lg" onClick={() => setDialog('end')}>
          ■ {ar.session.end}
        </Button>
      </div>

      <OrdersList sessionId={session.id} />

      <button className="text-sm text-white/40 underline" onClick={() => setDialog('cancel')}>
        {ar.session.cancelSession}
      </button>

      <Modal
        open={dialog === 'transfer'}
        onClose={() => setDialog(null)}
        title={ar.session.transfer}
      >
        <div className="space-y-4">
          <Field label={ar.session.transferTo}>
            <select
              className="min-h-[44px] w-full rounded-xl border border-border bg-bg px-3"
              value={toDevice}
              onChange={(e) => setToDevice(e.target.value)}
            >
              {targets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                  {d.id === device.id ? ` (${ar.session.sameDevice})` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Segmented
            value={toMode}
            onChange={setToMode}
            options={(['single', 'multi'] as const).map((m) => {
              const t = typeById[devices.find((d) => d.id === toDevice)?.typeId ?? ''];
              return { value: m, label: `${ar.playMode[m]}${t ? ` · ${money(t.rates[m])}` : ''}` };
            })}
          />
          <Button
            className="w-full"
            busy={busy}
            disabled={toDevice === device.id && toMode === current?.playMode}
            onClick={() =>
              act(async () => {
                const r = await run('transferSession', {
                  ...ref,
                  toDeviceId: toDevice,
                  playMode: toMode,
                });
                if (r) {
                  setDialog(null);
                  onTransferred(toDevice);
                }
              })
            }
          >
            {ar.common.confirm}
          </Button>
        </div>
      </Modal>

      <Modal open={dialog === 'extend'} onClose={() => setDialog(null)} title={ar.session.extend}>
        <div className="grid grid-cols-3 gap-2">
          {[15, 30, 60].map((m) => (
            <Button
              key={m}
              busy={busy}
              onClick={() =>
                act(async () => {
                  if (await run('extendSession', { ...ref, addMinutes: m })) setDialog(null);
                })
              }
            >
              +{m}
            </Button>
          ))}
        </div>
      </Modal>

      <Modal
        open={dialog === 'order'}
        onClose={() => setDialog(null)}
        title={`${ar.session.addOrder} — ${device.label}`}
      >
        <OrderPicker
          submitLabel={ar.cafe.submit}
          onSubmit={async (items) => {
            const r = await run('addOrder', { sessionId: session.id, items }, ar.cafe.added);
            if (r) setDialog(null);
            return r !== null;
          }}
        />
      </Modal>

      <Confirm
        open={dialog === 'end'}
        title={ar.session.end}
        message={`${ar.session.endConfirm} (${money(charge.chargePiasters)})`}
        variant="danger"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          await run('endSession', ref);
        }}
      />
      <Confirm
        open={dialog === 'cancel'}
        title={ar.session.cancelSession}
        message={ar.session.cancelConfirm}
        requireReason
        variant="danger"
        onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          await run('cancelSession', { ...ref, reason });
        }}
      />
    </div>
  );
}

function Checkout({
  device,
  session,
  onPaid,
}: {
  device: WithId<Device>;
  session: WithId<Session>;
  onPaid: (r: ReceiptData) => void;
}) {
  const { shift, tenantId, can } = useTenant();
  const orders = useSessionOrders(session.id);
  const [discount, setDiscount] = useState<number | null>(0);
  const [loyalty, setLoyalty] = useState<LoyaltyState>({
    customer: null,
    redeemHours: 0,
    redeemPiasters: 0,
  });
  // عربون حجز VIP يُقترح كخصم مرة واحدة
  const reservation = useDoc(
    session.reservationId ? `${paths.reservations(tenantId)}/${session.reservationId}` : null,
    reservationSchema,
  ).data;
  const depositApplied = useRef(false);
  const deposit = reservation?.depositPiasters ?? 0;
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [confirm, setConfirm] = useState(false);
  const [cancel, setCancel] = useState(false);

  const ordersTotal = orders.reduce((s, o) => s + o.totalPiasters, 0);
  const subtotal = session.timeChargePiasters + ordersTotal;
  const totalDiscount = (discount ?? 0) + loyalty.redeemPiasters;
  const total = subtotal - totalDiscount;
  const valid = discount !== null && totalDiscount <= subtotal && !!shift;
  useEffect(() => {
    if (deposit > 0 && !depositApplied.current) {
      depositApplied.current = true;
      setDiscount(Math.min(deposit, subtotal));
    }
  }, [deposit, subtotal]);

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-bold">{ar.checkout.title}</h3>
      <div className="space-y-1 rounded-xl bg-bg p-3">
        <div className="flex justify-between">
          <span>{ar.checkout.time}</span>
          <span>{money(session.timeChargePiasters)}</span>
        </div>
        {orders.flatMap((o) =>
          o.items.map((i, k) => (
            <div key={`${o.id}-${k}`} className="flex justify-between text-sm text-white/70">
              <span>
                {i.name} × {i.qty}
              </span>
              <span>{money(i.qty * i.unitPricePiasters)}</span>
            </div>
          )),
        )}
      </div>
      <Field label={ar.checkout.discount}>
        <MoneyInput value={discount} onChange={setDiscount} />
        {deposit > 0 && (
          <div className="mt-1 text-sm text-reserved">
            {ar.reservations.depositHint(money(deposit))}
          </div>
        )}
      </Field>
      {can('loyalty') && (
        <LoyaltyBox
          timeChargePiasters={session.timeChargePiasters}
          lastRatePiasters={session.segments[session.segments.length - 1]?.ratePerHour ?? 0}
          onChange={setLoyalty}
        />
      )}
      <Field label={ar.checkout.method}>
        <Segmented
          value={method}
          onChange={setMethod}
          options={(['cash', 'instapay', 'vodafone_cash', 'card'] as const).map((m) => ({
            value: m,
            label: ar.checkout.methods[m],
          }))}
        />
      </Field>
      <div className="flex justify-between rounded-xl bg-primary/10 p-4 text-2xl font-extrabold text-primary">
        <span>{ar.checkout.total}</span>
        <span>{money(Math.max(0, total))}</span>
      </div>
      <Button
        variant="success"
        className="w-full text-lg"
        disabled={!valid}
        onClick={() => setConfirm(true)}
      >
        {ar.checkout.pay}
      </Button>
      {!shift && <p className="text-sm text-busy">{ar.session.noShift}</p>}
      <button className="text-sm text-white/40 underline" onClick={() => setCancel(true)}>
        {ar.session.cancelSession}
      </button>
      <Confirm
        open={confirm}
        title={ar.checkout.pay}
        message={`${ar.checkout.payConfirm} ${money(total)} — ${ar.checkout.methods[method]}`}
        variant="success"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          if (!shift) return;
          const r = await run('pay', {
            shiftId: shift.id,
            sessionId: session.id,
            orderIds: [],
            discountPiasters: discount ?? 0,
            paymentMethod: method,
            customer: loyalty.customer,
            redeemHours: loyalty.redeemHours,
          });
          if (r?.status === 'done') {
            onPaid({
              number: r.data.number,
              deviceLabel: device.label,
              timePiasters: session.timeChargePiasters,
              orders: orders.flatMap((o) => o.items),
              discountPiasters: totalDiscount,
              totalPiasters: r.data.totalPiasters,
              method,
              paidAt: Date.now(),
            });
          }
        }}
      />
      <Confirm
        open={cancel}
        title={ar.session.cancelSession}
        message={ar.session.cancelConfirm}
        requireReason
        variant="danger"
        onClose={() => setCancel(false)}
        onConfirm={async (reason) => {
          await run('cancelSession', { sessionId: session.id, reason });
        }}
      />
    </div>
  );
}
