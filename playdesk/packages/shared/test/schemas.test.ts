import { describe, expect, it } from 'vitest';
import { invoiceSchema, orderSchema, sessionSchema, userSchema } from '../src';

const ts = (ms = 0) => ({ toMillis: () => ms });

describe('schemas', () => {
  it('الجلسة الثابتة تتطلب plannedMinutes', () => {
    const base = {
      deviceId: 'd1',
      deviceTypeId: 'ps5',
      shiftId: 's1',
      businessDay: '2026-12-13',
      mode: 'fixed' as const,
      plannedMinutes: null,
      segments: [
        { deviceId: 'd1', playMode: 'single', ratePerHour: 4000, startedAt: ts(), endedAt: null },
      ],
      pauses: [],
      status: 'running',
      timeChargePiasters: 0,
      orderIds: [],
      customerId: null,
      startedBy: 'u1',
      endedBy: null,
      startedAt: ts(),
      endedAt: null,
      cancelReason: null,
    };
    expect(sessionSchema.safeParse(base).success).toBe(false);
    expect(sessionSchema.safeParse({ ...base, plannedMinutes: 60 }).success).toBe(true);
    expect(
      sessionSchema.safeParse({ ...base, plannedMinutes: 60, status: 'cancelled' }).success,
    ).toBe(false);
  });

  it('المبالغ يجب أن تكون صحيحة بالقرش', () => {
    const order = {
      sessionId: null,
      items: [{ itemId: 'i', name: 'قهوة', qty: 2, unitPricePiasters: 2500 }],
      totalPiasters: 5000,
      status: 'open',
      createdBy: 'u',
      createdAt: ts(),
    };
    expect(orderSchema.safeParse(order).success).toBe(true);
    expect(orderSchema.safeParse({ ...order, totalPiasters: 4999 }).success).toBe(false);
    expect(
      orderSchema.safeParse({
        ...order,
        items: [{ ...order.items[0], unitPricePiasters: 25.5 }],
        totalPiasters: 51,
      }).success,
    ).toBe(false);
  });

  it('إجمالي الفاتورة = الوقت + الطلبات − الخصم', () => {
    const inv = {
      number: 1,
      sessionId: 's',
      orderIds: [],
      timeChargePiasters: 4000,
      ordersPiasters: 5000,
      discountPiasters: 500,
      totalPiasters: 8500,
      paymentMethod: 'cash',
      shiftId: 'sh',
      businessDay: '2026-12-13',
      paidAt: ts(),
      cashierUid: 'u',
    };
    expect(invoiceSchema.safeParse(inv).success).toBe(true);
    expect(invoiceSchema.safeParse({ ...inv, totalPiasters: 9000 }).success).toBe(false);
  });

  it('super_admin فقط بلا محل', () => {
    const u = { displayName: 'x', phone: null, email: null, active: true, createdAt: ts() };
    expect(userSchema.safeParse({ ...u, role: 'super_admin', tenantId: null }).success).toBe(true);
    expect(userSchema.safeParse({ ...u, role: 'cashier', tenantId: null }).success).toBe(false);
    expect(userSchema.safeParse({ ...u, role: 'cashier', tenantId: 't1' }).success).toBe(true);
  });
});
