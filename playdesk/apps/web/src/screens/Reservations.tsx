import { useMemo, useState } from 'react';
import { orderBy, Timestamp, where } from 'firebase/firestore';
import {
  businessDayOf,
  localDateHour,
  paths,
  reservationSchema,
  toMillis,
  zonedTimeToMs,
  type Reservation,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useNav } from '../store/nav';
import { useCollection, type WithId } from '../lib/firestore';
import { clock, money } from '../lib/format';
import { run } from '../lib/run';
import { Locked } from '../components/Locked';
import {
  Button,
  Card,
  Confirm,
  Field,
  Modal,
  MoneyInput,
  Spinner,
  TextInput,
  inputClass,
} from '../components/ui';

export function Reservations() {
  return (
    <Locked feature="vip">
      <ReservationsInner />
    </Locked>
  );
}

const HOUR = 3_600_000;

function ReservationsInner() {
  const { tenantId, tenant, devices, deviceById, shift } = useTenant();
  const go = useNav((s) => s.go);
  const tz = tenant.settings.timezone;
  const startHour = tenant.settings.businessDayStartHour;
  const [day, setDay] = useState(() => businessDayOf(Date.now(), startHour, tz));
  // يوم العمل: من ساعة البداية حتى نفس الساعة في اليوم التالي
  const from = zonedTimeToMs(day, `${String(startHour).padStart(2, '0')}:00`, tz);
  const to = from + 24 * HOUR;
  const list = useCollection(
    paths.reservations(tenantId),
    reservationSchema,
    [
      where('startAt', '>=', Timestamp.fromMillis(from)),
      where('startAt', '<', Timestamp.fromMillis(to)),
      orderBy('startAt'),
    ],
    [from],
  );
  const [editing, setEditing] = useState<WithId<Reservation> | 'new' | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const byDevice = useMemo(() => {
    const m: Record<string, WithId<Reservation>[]> = {};
    for (const r of list.data) (m[r.deviceId] ??= []).push(r);
    return m;
  }, [list.data]);

  async function checkIn(r: WithId<Reservation>) {
    if (!shift) {
      go('shift');
      return;
    }
    setBusy(r.id);
    const res = await run(
      'startSession',
      {
        deviceId: r.deviceId,
        shiftId: shift.id,
        playMode: 'single',
        mode: 'open',
        plannedMinutes: null,
        reservationId: r.id,
      },
      ar.reservations.checkedIn,
    );
    setBusy(null);
    if (res) go('devices');
  }

  async function setStatus(id: string, status: 'confirmed' | 'no_show') {
    setBusy(id);
    await run('setReservationStatus', { reservationId: id, status });
    setBusy(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-extrabold">{ar.reservations.title}</h1>
        <div className="flex items-end gap-2">
          <Field label={ar.reservations.date}>
            <TextInput
              type="date"
              dir="ltr"
              value={day}
              onChange={(e) => e.target.value && setDay(e.target.value)}
            />
          </Field>
          <Button onClick={() => setEditing('new')}>{ar.reservations.add}</Button>
        </div>
      </div>
      {list.loading ? (
        <Spinner />
      ) : list.data.length === 0 ? (
        <Card className="text-white/50">{ar.reservations.empty}</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {Object.entries(byDevice).map(([deviceId, rs]) => (
            <Card key={deviceId} className="space-y-2">
              <h2 className="font-bold">{deviceById[deviceId]?.label ?? deviceId}</h2>
              {rs.map((r) => {
                const open = r.status === 'pending' || r.status === 'confirmed';
                const device = deviceById[r.deviceId];
                return (
                  <div key={r.id} className="space-y-2 rounded-xl border border-border p-3">
                    <div className="flex items-center justify-between">
                      <span className="timer font-bold text-primary">
                        {clock(toMillis(r.startAt))} – {clock(toMillis(r.endAt))}
                      </span>
                      <span className="text-sm text-white/60">
                        {ar.reservations.status[r.status]}
                      </span>
                    </div>
                    <div>
                      {r.customerName} ·{' '}
                      <a className="text-white/60" dir="ltr" href={`tel:${r.customerPhone}`}>
                        {r.customerPhone}
                      </a>
                    </div>
                    {r.depositPiasters > 0 && (
                      <div className="text-sm text-white/60">
                        {ar.reservations.deposit}: {money(r.depositPiasters)}
                      </div>
                    )}
                    {r.note && <div className="text-sm text-white/50">{r.note}</div>}
                    {open && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="success"
                          busy={busy === r.id}
                          disabled={device?.status === 'busy'}
                          title={device?.status === 'busy' ? ar.reservations.deviceBusy : undefined}
                          onClick={() => void checkIn(r)}
                        >
                          {ar.reservations.checkIn}
                        </Button>
                        {r.status === 'pending' && (
                          <Button variant="ghost" onClick={() => void setStatus(r.id, 'confirmed')}>
                            {ar.reservations.status.confirmed}
                          </Button>
                        )}
                        <Button variant="ghost" onClick={() => setEditing(r)}>
                          {ar.common.edit}
                        </Button>
                        <Button variant="ghost" onClick={() => void setStatus(r.id, 'no_show')}>
                          {ar.reservations.noShow}
                        </Button>
                        <Button variant="danger" onClick={() => setCancelling(r.id)}>
                          {ar.reservations.cancel}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </Card>
          ))}
        </div>
      )}
      {!shift && list.data.length > 0 && (
        <p className="text-sm text-white/50">{ar.reservations.needShift}</p>
      )}
      {editing && (
        <ReservationForm
          reservation={editing === 'new' ? null : editing}
          defaultDay={day}
          devices={devices}
          onClose={() => setEditing(null)}
        />
      )}
      <Confirm
        open={cancelling !== null}
        title={ar.reservations.cancel}
        message={ar.reservations.cancelReason}
        requireReason
        variant="danger"
        onClose={() => setCancelling(null)}
        onConfirm={async (reason) => {
          if (cancelling)
            await run('setReservationStatus', {
              reservationId: cancelling,
              status: 'cancelled',
              reason,
            });
          setCancelling(null);
        }}
      />
    </div>
  );
}

function hhmm(ms: number, tz: string) {
  const { hour } = localDateHour(ms, tz);
  const min = new Intl.DateTimeFormat('en-US', { timeZone: tz, minute: '2-digit' }).format(ms);
  return `${String(hour).padStart(2, '0')}:${min.padStart(2, '0')}`;
}

function ReservationForm({
  reservation,
  defaultDay,
  devices,
  onClose,
}: {
  reservation: WithId<Reservation> | null;
  defaultDay: string;
  devices: ReturnType<typeof useTenant>['devices'];
  onClose: () => void;
}) {
  const { tenant } = useTenant();
  const tz = tenant.settings.timezone;
  const r = reservation;
  const startMs = r ? toMillis(r.startAt) : null;
  const [deviceId, setDeviceId] = useState(r?.deviceId ?? devices[0]?.id ?? '');
  const [name, setName] = useState(r?.customerName ?? '');
  const [phone, setPhone] = useState(r?.customerPhone ?? '');
  const [date, setDate] = useState(() => {
    if (startMs === null) return defaultDay;
    const d = localDateHour(startMs, tz);
    return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  });
  const [fromT, setFromT] = useState(startMs !== null ? hhmm(startMs, tz) : '20:00');
  const [toT, setToT] = useState(r ? hhmm(toMillis(r.endAt), tz) : '22:00');
  const [deposit, setDeposit] = useState<number | null>(r?.depositPiasters ?? 0);
  const [note, setNote] = useState(r?.note ?? '');
  const [busy, setBusy] = useState(false);

  async function save() {
    const startAt = zonedTimeToMs(date, fromT, tz);
    let endAt = zonedTimeToMs(date, toT, tz);
    if (endAt <= startAt) endAt += 24 * HOUR; // حجز يعبر منتصف الليل
    setBusy(true);
    const res = await run(
      'saveReservation',
      {
        id: r?.id ?? null,
        deviceId,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        startAt,
        endAt,
        depositPiasters: deposit ?? 0,
        note: note.trim(),
      },
      ar.reservations.saved,
    );
    setBusy(false);
    if (res) onClose();
  }

  return (
    <Modal open onClose={onClose} title={r ? ar.reservations.edit : ar.reservations.add}>
      <div className="space-y-3">
        <Field label={ar.reservations.device}>
          <select
            className={inputClass}
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={ar.reservations.customerName}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={ar.reservations.customerPhone}>
            <TextInput
              dir="ltr"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={ar.reservations.date}>
            <TextInput
              type="date"
              dir="ltr"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label={ar.reservations.from}>
            <TextInput
              type="time"
              dir="ltr"
              value={fromT}
              onChange={(e) => setFromT(e.target.value)}
            />
          </Field>
          <Field label={ar.reservations.to}>
            <TextInput type="time" dir="ltr" value={toT} onChange={(e) => setToT(e.target.value)} />
          </Field>
        </div>
        <Field label={ar.reservations.deposit}>
          <MoneyInput value={deposit} onChange={setDeposit} />
        </Field>
        <Field label={ar.reservations.note}>
          <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Button
          className="w-full"
          busy={busy}
          disabled={
            !deviceId ||
            name.trim().length < 2 ||
            phone.trim().length < 6 ||
            !date ||
            !fromT ||
            !toT
          }
          onClick={() => void save()}
        >
          {ar.common.save}
        </Button>
      </div>
    </Modal>
  );
}
