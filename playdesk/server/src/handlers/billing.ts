import {
  businessDayOf,
  customerSchema,
  isValidPhone,
  normalizePhone,
  pointsFor,
  redeemValue,
  currentDeviceId,
  orderSchema,
  toTimeline,
  type PaymentMethod,
} from '@playdesk/shared';
import type { Caller } from '../lib/caller';
import { getParsed, insert, update } from '../lib/db';
import { fail } from '../lib/errors';
import { requireFeature, tenantPlan } from '../lib/plan';
import { auditLog, getOpenShift, runOp } from '../lib/tx';
import { getMany } from './orders';
import { isUnpaid, loadDevice, loadSession } from './sessions';

export interface PayParams {
  opId: string;
  at?: number;
  shiftId: string;
  sessionId: string | null;
  orderIds: string[];
  discountPiasters: number;
  paymentMethod: PaymentMethod;
  customer?: { phone: string; name: string } | null;
  redeemHours?: number;
}

/**
 * الدفع وإصدار الفاتورة برقم تسلسلي (عدّاد counters.invoiceNumber داخل نفس الـ Transaction).
 * للجلسة: يجب أن تكون منتهية. الطلبات المفتوحة للجلسة تُضاف تلقائيًا، ويمكن إضافة طلبات مستقلة.
 */
export function pay(caller: Caller, input: PayParams) {
  return runOp(caller, 'pay', input, async ({ tx, at, tenant }) => {
    await getOpenShift(tx, caller, input.shiftId);

    let timeChargePiasters = 0;
    let businessDay = businessDayOf(
      at,
      tenant.settings.businessDayStartHour,
      tenant.settings.timezone,
    );
    const orderIds = new Set(input.orderIds);
    let sessionDeviceId: string | null = null;
    let reservationId: string | null = null;
    let lastRate = 0;

    if (input.sessionId) {
      const { session } = await loadSession(tx, caller.tenantId, input.sessionId);
      const deviceId = currentDeviceId(toTimeline(session));
      const { device } = await loadDevice(tx, caller.tenantId, deviceId);
      if (!isUnpaid(session, device, input.sessionId))
        fail('failed-precondition', 'الجلسة مدفوعة أو ملغاة');
      if (session.status !== 'ended') fail('failed-precondition', 'أنهِ الجلسة قبل الدفع');
      timeChargePiasters = session.timeChargePiasters;
      businessDay = session.businessDay;
      session.orderIds.forEach((id) => orderIds.add(id));
      sessionDeviceId = deviceId;
      lastRate = session.segments[session.segments.length - 1]?.ratePerHour ?? 0;
      reservationId = session.reservationId;
    }

    const orderRows = await getMany(tx, 'orders', caller.tenantId, [...orderIds]);
    let ordersPiasters = 0;
    const billedIds: string[] = [];
    const tables = new Set<string>();
    for (const id of orderIds) {
      const row = orderRows.get(id);
      if (!row) fail('not-found', 'طلب غير موجود');
      const order = orderSchema.parse(row);
      if (order.status === 'cancelled') continue;
      if (order.status !== 'open') fail('failed-precondition', 'أحد الطلبات تمت محاسبته بالفعل');
      if (order.sessionId !== null && order.sessionId !== input.sessionId) {
        fail('failed-precondition', 'أحد الطلبات يخص جلسة أخرى');
      }
      ordersPiasters += order.totalPiasters;
      billedIds.push(id);
      if (order.tableNumber) tables.add(order.tableNumber);
    }

    const subtotal = timeChargePiasters + ordersPiasters;

    // ---- الولاء (المرحلة 5) ----
    const redeemHours = input.redeemHours ?? 0;
    let customerId: string | null = null;
    let customerBefore: {
      points: number;
      totalSpentPiasters: number;
      visits: number;
      name: string;
    } | null = null;
    let pointsRedeemed = 0;
    let redeemPiasters = 0;
    if (input.customer) {
      requireFeature(await tenantPlan(tx, tenant), 'loyalty');
      if (!isValidPhone(input.customer.phone)) fail('invalid-argument', 'رقم الهاتف غير صحيح');
      customerId = normalizePhone(input.customer.phone);
      const existing = await getParsed(
        tx,
        'customers',
        caller.tenantId,
        customerId,
        customerSchema,
      );
      customerBefore = existing ?? {
        points: 0,
        totalSpentPiasters: 0,
        visits: 0,
        name: input.customer.name || customerId,
      };
      if (redeemHours > 0) {
        if (!sessionDeviceId) fail('invalid-argument', 'الساعات المجانية تُستبدل على جلسة لعب فقط');
        pointsRedeemed = redeemHours * tenant.settings.loyalty.pointsPerFreeHour;
        if (pointsRedeemed > customerBefore.points)
          fail('failed-precondition', 'نقاط العميل لا تكفي');
        redeemPiasters = redeemValue(redeemHours, lastRate, timeChargePiasters);
      }
    } else if (redeemHours > 0) {
      fail('invalid-argument', 'اختر العميل أولًا');
    }

    const discountPiasters = input.discountPiasters + redeemPiasters;
    if (discountPiasters > subtotal) fail('invalid-argument', 'الخصم أكبر من قيمة الفاتورة');

    const [counter] = await tx`insert into counters (tenant_id, name, value)
      values (${caller.tenantId}, 'invoiceNumber', 1)
      on conflict (tenant_id, name) do update set value = counters.value + 1
      returning value`;
    const number = Number(counter!.value);

    // ---- الكتابة ----
    const totalPiasters = subtotal - discountPiasters;
    const pointsEarned = customerId
      ? pointsFor(totalPiasters, tenant.settings.loyalty.piastersPerPoint)
      : 0;
    const invoice = await insert(tx, 'invoices', {
      tenantId: caller.tenantId,
      number,
      sessionId: input.sessionId,
      orderIds: billedIds,
      timeChargePiasters,
      ordersPiasters,
      discountPiasters,
      totalPiasters,
      customerId,
      pointsEarned,
      pointsRedeemed,
      paymentMethod: input.paymentMethod,
      shiftId: input.shiftId,
      businessDay,
      paidAt: new Date(at),
      cashierUid: caller.uid,
      tableNumber: tables.size ? [...tables].join('، ').slice(0, 20) : null,
    });
    const invoiceId = String(invoice.id);
    for (const id of billedIds) {
      await update(tx, 'orders', caller.tenantId, id, { status: 'billed', invoiceId, businessDay });
    }
    if (reservationId) {
      await update(tx, 'reservations', caller.tenantId, reservationId, { status: 'completed' });
    }
    if (sessionDeviceId && input.sessionId) {
      await update(tx, 'devices', caller.tenantId, sessionDeviceId, {
        status: 'available',
        currentSessionId: null,
      });
      if (customerId)
        await update(tx, 'sessions', caller.tenantId, input.sessionId, { customerId });
    }
    if (customerId && customerBefore && input.customer) {
      const c = {
        name: input.customer.name || customerBefore.name,
        phone: customerId,
        points: customerBefore.points - pointsRedeemed + pointsEarned,
        totalSpentPiasters: customerBefore.totalSpentPiasters + totalPiasters,
        visits: customerBefore.visits + 1,
        lastVisitAt: new Date(at),
      };
      await tx`insert into customers ${tx({ tenantId: caller.tenantId, id: customerId, ...c })}
        on conflict (tenant_id, id) do update set
          name = excluded.name, phone = excluded.phone, points = excluded.points,
          total_spent_piasters = excluded.total_spent_piasters, visits = excluded.visits,
          last_visit_at = excluded.last_visit_at`;
    }
    if (input.discountPiasters > 0) {
      await auditLog(tx, caller, {
        action: 'invoice.discount',
        targetPath: `invoices/${invoiceId}`,
        after: { discountPiasters: input.discountPiasters, subtotal },
      });
    }
    return { invoiceId, number, totalPiasters };
  });
}
