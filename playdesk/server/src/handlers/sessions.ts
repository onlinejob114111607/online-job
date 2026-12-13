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
import { getParsed, insert, update, type Sql } from '../lib/db';
import { loadReservationForCheckIn } from './reservations';
import { queueCommand, smartEnabled } from '../lib/smart';
import type { Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { assertCanOperate, auditLog, getOpenShift, runOp, timelineFields } from '../lib/tx';

async function loadDevice(tx: Sql, tenantId: string, deviceId: string) {
  const device = await getParsed(tx, 'devices', tenantId, deviceId, deviceSchema);
  if (!device) fail('not-found', 'الجهاز غير موجود');
  return { id: deviceId, device };
}

async function rateFor(tx: Sql, tenantId: string, device: Device, playMode: PlayMode) {
  const type = await getParsed(tx, 'device_types', tenantId, device.typeId, deviceTypeSchema);
  if (!type) fail('not-found', 'نوع الجهاز غير موجود');
  return type.rates[playMode];
}

async function loadSession(tx: Sql, tenantId: string, sessionId: string) {
  const session = await getParsed(tx, 'sessions', tenantId, sessionId, sessionSchema);
  if (!session) fail('not-found', 'الجلسة غير موجودة');
  return { id: sessionId, session, timeline: toTimeline(session) };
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
  return runOp(caller, 'startSession', input, async ({ tx, at, tenant }) => {
    assertCanOperate(tenant);
    await getOpenShift(tx, caller, input.shiftId);
    const { device } = await loadDevice(tx, caller.tenantId, input.deviceId);
    assertAvailable(device);
    const ratePerHour = await rateFor(tx, caller.tenantId, device, input.playMode);
    const reservationId = input.reservationId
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
    const row = await insert(tx, 'sessions', {
      tenantId: caller.tenantId,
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
      reservationId: reservationId,
      startedBy: caller.uid,
      endedBy: null,
      startedAt: new Date(at),
      endedAt: null,
      cancelReason: null,
    });
    const sessionId = String(row.id);
    await update(tx, 'devices', caller.tenantId, input.deviceId, {
      status: 'busy',
      currentSessionId: sessionId,
    });
    if (reservationId) {
      await update(tx, 'reservations', caller.tenantId, reservationId, {
        status: 'checked_in',
        sessionId,
      });
    }
    await queueCommand(
      tx,
      smart,
      caller.tenantId,
      input.deviceId,
      device,
      'power_on',
      sessionId,
      at,
    );
    return { sessionId };
  });
}

/** عملية بسيطة تغيّر الجدول الزمني فقط (إيقاف، استئناف، تمديد). */
function simpleTransition(
  name: string,
  apply: (t: Timeline, at: number, input: SessionRefInput & { addMinutes?: number }) => Timeline,
) {
  return (caller: Caller, input: SessionRefInput & { addMinutes?: number }) =>
    runOp(caller, name, input, async ({ tx, at }) => {
      const { timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
      await update(
        tx,
        'sessions',
        caller.tenantId,
        input.sessionId,
        timelineFields(apply(timeline, at, input)),
      );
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
  return runOp(caller, 'transferSession', input, async ({ tx, at, tenant }) => {
    const { timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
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
    await update(tx, 'sessions', caller.tenantId, input.sessionId, {
      ...timelineFields(next),
      deviceId: input.toDeviceId,
      deviceTypeId: to.device.typeId,
    });
    if (!sameDevice) {
      await update(tx, 'devices', caller.tenantId, fromId, {
        status: 'available',
        currentSessionId: null,
      });
      await update(tx, 'devices', caller.tenantId, input.toDeviceId, {
        status: 'busy',
        currentSessionId: input.sessionId,
      });
      await queueCommand(
        tx,
        smart,
        caller.tenantId,
        fromId,
        from.device,
        'power_off',
        input.sessionId,
        at,
      );
      await queueCommand(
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
  return runOp(caller, 'endSession', input, async ({ tx, at, tenant }) => {
    const { timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
    const deviceId = currentDeviceId(timeline);
    const { device } = await loadDevice(tx, caller.tenantId, deviceId);
    const smart = await smartEnabled(tx, tenant);
    const ended = endTimeline(timeline, at);
    const { chargePiasters } = calculateTimeCharge(ended, tenant.settings, at);
    await update(tx, 'sessions', caller.tenantId, input.sessionId, {
      ...timelineFields(ended),
      timeChargePiasters: chargePiasters,
      endedBy: caller.uid,
      endedAt: new Date(at),
    });
    await queueCommand(
      tx,
      smart,
      caller.tenantId,
      deviceId,
      device,
      'power_off',
      input.sessionId,
      at,
    );
    return { timeChargePiasters: chargePiasters };
  });
}

/** جلسة لم تُدفع بعد: الجهاز ما زال مرتبطًا بها. */
export function isUnpaid(session: Session, device: Device, sessionId: string): boolean {
  return session.status !== 'cancelled' && device.currentSessionId === sessionId;
}

/** إلغاء جلسة (بسبب إلزامي + سجل تدقيق). الطلبات تبقى مفتوحة كطلبات مستقلة لتُدفع. */
export function cancelSession(caller: Caller, input: CancelSessionInput) {
  return runOp(caller, 'cancelSession', input, async ({ tx, at, tenant }) => {
    const { session, timeline } = await loadSession(tx, caller.tenantId, input.sessionId);
    const deviceId = currentDeviceId(timeline);
    const { device } = await loadDevice(tx, caller.tenantId, deviceId);
    if (!isUnpaid(session, device, input.sessionId)) {
      fail('failed-precondition', 'لا يمكن إلغاء جلسة مدفوعة أو ملغاة');
    }
    const smart = await smartEnabled(tx, tenant);
    const cancelled =
      session.status === 'ended'
        ? { ...timeline, status: 'cancelled' as const }
        : cancelTimeline(timeline, at);

    for (const orderId of session.orderIds) {
      await update(tx, 'orders', caller.tenantId, orderId, { sessionId: null });
    }
    await update(tx, 'sessions', caller.tenantId, input.sessionId, {
      ...timelineFields(cancelled),
      timeChargePiasters: 0,
      orderIds: [],
      cancelReason: input.reason,
      endedBy: caller.uid,
      endedAt: session.endedAt ?? new Date(at),
    });
    await update(tx, 'devices', caller.tenantId, deviceId, {
      status: 'available',
      currentSessionId: null,
    });
    if (session.status !== 'ended') {
      await queueCommand(
        tx,
        smart,
        caller.tenantId,
        deviceId,
        device,
        'power_off',
        input.sessionId,
        at,
      );
    }
    await auditLog(tx, caller, {
      action: 'session.cancel',
      targetPath: `sessions/${input.sessionId}`,
      before: { status: session.status, orderIds: session.orderIds },
      after: { status: 'cancelled' },
      reason: input.reason,
    });
    return { ok: true as const };
  });
}

export { loadDevice, loadSession };
