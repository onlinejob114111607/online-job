import { Timestamp, type Transaction } from 'firebase-admin/firestore';
import {
  businessDayOf,
  calculateTimeCharge,
  cancelTimeline,
  currentDeviceId,
  deviceSchema,
  deviceTypeSchema,
  endTimeline,
  extendTimeline,
  pauseTimeline,
  paths,
  resumeTimeline,
  sessionSchema,
  startTimeline,
  toTimeline,
  transferTimeline,
  type CancelSessionInput,
  type Device,
  type ExtendSessionInput,
  type PlayMode,
  type Session,
  type SessionRefInput,
  type StartSessionParams,
  type Timeline,
  type TransferSessionInput,
} from '@playdesk/shared';
import { db } from '../lib/admin';
import { loadReservationForCheckIn } from './reservations';
import { queueCommand, smartEnabled } from '../lib/smart';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import {
  assertCanOperate,
  auditLog,
  getOpenShift,
  getTenant,
  runOp,
  timelineFields,
} from '../lib/tx';

async function loadDevice(tx: Transaction, tenantId: string, deviceId: string) {
  const ref = db.doc(`${paths.devices(tenantId)}/${deviceId}`);
  const snap = await tx.get(ref);
  if (!snap.exists) fail('not-found', 'الجهاز غير موجود');
  return { ref, device: deviceSchema.parse(snap.data()) };
}

async function rateFor(tx: Transaction, tenantId: string, device: Device, playMode: PlayMode) {
  const snap = await tx.get(db.doc(`${paths.deviceTypes(tenantId)}/${device.typeId}`));
  if (!snap.exists) fail('not-found', 'نوع الجهاز غير موجود');
  return deviceTypeSchema.parse(snap.data()).rates[playMode];
}

async function loadSession(tx: Transaction, tenantId: string, sessionId: string) {
  const ref = db.doc(`${paths.sessions(tenantId)}/${sessionId}`);
  const snap = await tx.get(ref);
  if (!snap.exists) fail('not-found', 'الجلسة غير موجودة');
  const session = sessionSchema.parse(snap.data());
  return { ref, session, timeline: toTimeline(session) };
}

function assertAvailable(device: Device): void {
  if (device.status !== 'available') {
    const why = { busy: 'مشغول', reserved: 'محجوز', maintenance: 'في الصيانة', available: '' }[
      device.status
    ];
    fail('failed-precondition', `الجهاز ${device.label} ${why}`);
  }
}

export function startSession(
  caller: Caller,
  input: Omit<StartSessionParams, 'reservationId'> & { reservationId?: string | null },
) {
  return runOp(caller, 'startSession', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    assertCanOperate(tenant);
    await getOpenShift(tx, caller, input.shiftId);
    const { ref: deviceRef, device } = await loadDevice(tx, caller.tenantId, input.deviceId);
    assertAvailable(device);
    const ratePerHour = await rateFor(tx, caller.tenantId, device, input.playMode);
    const reservation = input.reservationId
      ? await loadReservationForCheckIn(tx, caller.tenantId, input.reservationId, input.deviceId)
      : null;
    const smart = await smartEnabled(tx, tenant);

    const timeline = startTimeline({
      at,
      deviceId: input.deviceId,
      playMode: input.playMode,
      ratePerHour,
      mode: input.mode,
      plannedMinutes: input.plannedMinutes,
    });
    const sessionRef = db.collection(paths.sessions(caller.tenantId)).doc();
    tx.create(sessionRef, {
      deviceId: input.deviceId,
      deviceTypeId: device.typeId,
      shiftId: input.shiftId,
      businessDay: businessDayOf(
        at,
        tenant.settings.businessDayStartHour,
        tenant.settings.timezone,
      ),
      ...timelineFields(timeline),
      timeChargePiasters: 0,
      orderIds: [],
      customerId: null,
      reservationId: input.reservationId ?? null,
      startedBy: caller.uid,
      endedBy: null,
      startedAt: Timestamp.fromMillis(at),
      endedAt: null,
      cancelReason: null,
    });
    tx.update(deviceRef, { status: 'busy', currentSessionId: sessionRef.id });
    if (reservation) tx.update(reservation, { status: 'checked_in', sessionId: sessionRef.id });
    queueCommand(tx, smart, caller.tenantId, input.deviceId, device, 'power_on', sessionRef.id, at);
    return { sessionId: sessionRef.id };
  });
}

/** عملية بسيطة تغيّر الجدول الزمني فقط (إيقاف، استئناف، تمديد). */
function simpleTransition(
  name: string,
  apply: (t: Timeline, at: number, input: SessionRefInput & { addMinutes?: number }) => Timeline,
) {
  return (caller: Caller, input: SessionRefInput & { addMinutes?: number }) =>
    runOp(caller, name, input, async ({ tx, at }) => {
      const { ref, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
      tx.update(ref, timelineFields(apply(timeline, at, input)));
      return { ok: true as const };
    });
}

export const pauseSession = simpleTransition('pauseSession', (t, at) => pauseTimeline(t, at));
export const resumeSession = simpleTransition('resumeSession', (t, at) => resumeTimeline(t, at));
export const extendSession = simpleTransition('extendSession', (t, _at, i) =>
  extendTimeline(t, (i as ExtendSessionInput).addMinutes),
);

/** نقل لجهاز آخر و/أو تغيير نمط اللعب. */
export function transferSession(caller: Caller, input: TransferSessionInput) {
  return runOp(caller, 'transferSession', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    const { ref, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
    const fromId = currentDeviceId(timeline);
    const sameDevice = fromId === input.toDeviceId;
    const from = await loadDevice(tx, caller.tenantId, fromId);
    const to = sameDevice ? from : await loadDevice(tx, caller.tenantId, input.toDeviceId);
    if (!sameDevice) assertAvailable(to.device);
    const ratePerHour = await rateFor(tx, caller.tenantId, to.device, input.playMode);
    const smart = await smartEnabled(tx, tenant);

    const next = transferTimeline(timeline, at, {
      deviceId: input.toDeviceId,
      playMode: input.playMode,
      ratePerHour,
    });
    tx.update(ref, {
      ...timelineFields(next),
      deviceId: input.toDeviceId,
      deviceTypeId: to.device.typeId,
    });
    if (!sameDevice) {
      tx.update(from.ref, { status: 'available', currentSessionId: null });
      tx.update(to.ref, { status: 'busy', currentSessionId: input.sessionId });
      queueCommand(
        tx,
        smart,
        caller.tenantId,
        fromId,
        from.device,
        'power_off',
        input.sessionId,
        at,
      );
      queueCommand(
        tx,
        smart,
        caller.tenantId,
        input.toDeviceId,
        to.device,
        'power_on',
        input.sessionId,
        at,
      );
    }
    return { ok: true as const };
  });
}

/** إنهاء الوقت: يحسب التكلفة النهائية المعتمدة. الجهاز يبقى مشغولًا حتى الدفع. */
export function endSession(caller: Caller, input: SessionRefInput) {
  return runOp(caller, 'endSession', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    const { ref, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
    const deviceId = currentDeviceId(timeline);
    const { device } = await loadDevice(tx, caller.tenantId, deviceId);
    const smart = await smartEnabled(tx, tenant);
    const ended = endTimeline(timeline, at);
    const { chargePiasters } = calculateTimeCharge(ended, tenant.settings, at);
    tx.update(ref, {
      ...timelineFields(ended),
      timeChargePiasters: chargePiasters,
      endedBy: caller.uid,
      endedAt: Timestamp.fromMillis(at),
    });
    queueCommand(tx, smart, caller.tenantId, deviceId, device, 'power_off', input.sessionId, at);
    return { timeChargePiasters: chargePiasters };
  });
}

/** جلسة لم تُدفع بعد: الجهاز ما زال مرتبطًا بها. */
export function isUnpaid(session: Session, device: Device, sessionId: string): boolean {
  return session.status !== 'cancelled' && device.currentSessionId === sessionId;
}

/** إلغاء جلسة (بسبب إلزامي + سجل تدقيق). الطلبات تبقى مفتوحة كطلبات مستقلة لتُدفع. */
export function cancelSession(caller: Caller, input: CancelSessionInput) {
  return runOp(caller, 'cancelSession', input, async ({ tx, at }) => {
    const tenant = await getTenant(tx, caller.tenantId);
    const { ref, session, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
    const { ref: deviceRef, device } = await loadDevice(
      tx,
      caller.tenantId,
      currentDeviceId(timeline),
    );
    if (!isUnpaid(session, device, input.sessionId)) {
      fail('failed-precondition', 'لا يمكن إلغاء جلسة مدفوعة أو ملغاة');
    }
    const smart = await smartEnabled(tx, tenant);
    const cancelled =
      session.status === 'ended'
        ? { ...timeline, status: 'cancelled' as const }
        : cancelTimeline(timeline, at);

    for (const orderId of session.orderIds) {
      tx.update(db.doc(`${paths.orders(caller.tenantId)}/${orderId}`), { sessionId: null });
    }
    tx.update(ref, {
      ...timelineFields(cancelled),
      timeChargePiasters: 0,
      orderIds: [],
      cancelReason: input.reason,
      endedBy: caller.uid,
      endedAt: session.endedAt ?? Timestamp.fromMillis(at),
    });
    tx.update(deviceRef, { status: 'available', currentSessionId: null });
    if (session.status !== 'ended') {
      queueCommand(
        tx,
        smart,
        caller.tenantId,
        currentDeviceId(timeline),
        device,
        'power_off',
        input.sessionId,
        at,
      );
    }
    auditLog(tx, caller, {
      action: 'session.cancel',
      targetPath: ref.path,
      before: { status: session.status, orderIds: session.orderIds },
      after: { status: 'cancelled' },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}

export { loadDevice, loadSession };
