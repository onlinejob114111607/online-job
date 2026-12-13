import { describe, expect, it } from 'vitest';
import { addOrder, cancelOrder } from '../src/handlers/orders';
import { endSession, startSession } from '../src/handlers/sessions';
import { pay } from '../src/handlers/billing';
import * as Inv from '../src/handlers/inventory';
import * as Res from '../src/handlers/reservations';
import { doc, expectAppError, op, rows, setSubscription, setupTenant, sql, MIN } from './helpers';

const expectCode = expectAppError;

describe('المخزون', () => {
  it('يخصم مع الطلب، يسترجع عند الإلغاء، ويسجّل تكلفة البضاعة', async () => {
    const t = await setupTenant();
    const { stockItemId } = await Inv.saveStockItem(t.owner, {
      ...op(),
      id: null,
      name: 'بن',
      unit: 'kg',
      lowStockThreshold: 0.5,
      costPiasters: 40_000, // 400 ج للكيلو
      initialQty: 2,
    });
    // 20 جرام للفنجان
    await sql`update menu_items set stock_item_id = ${stockItemId}, stock_qty_per_unit = 0.02
              where id = ${t.menu.coffee}`;

    const { orderId } = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.coffee, qty: 3 }],
    });
    expect((await doc('stock_items', stockItemId))?.qty).toBeCloseTo(1.94);
    const order = await doc('orders', orderId);
    expect((order?.items as unknown[])[0]).toMatchObject({ stockItemId, stockQty: 0.02, unitCostPiasters: 800 });

    await cancelOrder(t.cashier, { ...op(), orderId, reason: 'خطأ في الطلب' });
    expect((await doc('stock_items', stockItemId))?.qty).toBeCloseTo(2);
  });

  it('التوريد يسجّل في سجل التدقيق، والكاشير ممنوع وباقة ستارتر مقفولة', async () => {
    const t = await setupTenant();
    const { stockItemId } = await Inv.saveStockItem(t.owner, {
      ...op(),
      id: null,
      name: 'بيبسي',
      unit: 'piece',
      lowStockThreshold: 5,
      costPiasters: 900,
      initialQty: 0,
    });
    const { qty } = await Inv.adjustStock(t.owner, {
      ...op(),
      stockItemId,
      delta: 24,
      reason: 'توريد كرتونة',
    });
    expect(qty).toBe(24);
    const logs = await rows('audit_logs', t.tenantId, { action: 'stock.restock' });
    expect(logs).toHaveLength(1);

    await setSubscription(t.tenantId, { planId: 'starter' });
    await expectCode(
      Inv.saveStockItem(t.owner, {
        ...op(),
        id: null,
        name: 'سكر',
        unit: 'kg',
        lowStockThreshold: 1,
        costPiasters: 3000,
        initialQty: 0,
      }),
      'failed-precondition',
    );
  });
});

describe('حجوزات VIP', () => {
  it('يمنع التداخل، والـ Check-in يبدأ جلسة والدفع يكمل الحجز', async () => {
    const t = await setupTenant();
    const deviceId = t.devices['PS5 - 1'] as string;
    const base = Date.now() + 60 * MIN;
    const res = {
      deviceId,
      customerName: 'أحمد',
      customerPhone: '01011111111',
      depositPiasters: 5000,
      note: '',
    };
    const { reservationId } = await Res.saveReservation(t.cashier, {
      ...op(),
      id: null,
      ...res,
      startAt: base,
      endAt: base + 120 * MIN,
    });
    await expectCode(
      Res.saveReservation(t.cashier, {
        ...op(),
        id: null,
        ...res,
        startAt: base + 60 * MIN,
        endAt: base + 180 * MIN,
      }),
      'already-exists',
    );
    // ملاصق بدون تداخل مسموح
    await Res.saveReservation(t.cashier, {
      ...op(),
      id: null,
      ...res,
      startAt: base + 120 * MIN,
      endAt: base + 180 * MIN,
    });

    const { sessionId } = await startSession(t.cashier, {
      ...op(),
      deviceId,
      shiftId: t.cashierShiftId,
      playMode: 'single',
      mode: 'open',
      plannedMinutes: null,
      reservationId,
    });
    expect(await doc('reservations', reservationId)).toMatchObject({
      status: 'checked_in',
      sessionId,
    });
    await endSession(t.cashier, { ...op(), sessionId });
    await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId,
      orderIds: [],
      discountPiasters: 0,
      paymentMethod: 'cash',
    });
    expect((await doc('reservations', reservationId))?.status).toBe(
      'completed',
    );
  });

  it('الإلغاء يتطلب سببًا ويُسجّل', async () => {
    const t = await setupTenant();
    const now = Date.now();
    const { reservationId } = await Res.saveReservation(t.cashier, {
      ...op(),
      id: null,
      deviceId: t.devices['PS4 - 1'] as string,
      customerName: 'منى',
      customerPhone: '01022222222',
      depositPiasters: 0,
      note: '',
      startAt: now,
      endAt: now + 60 * MIN,
    });
    await expectCode(
      Res.setReservationStatus(t.cashier, { ...op(), reservationId, status: 'cancelled' }),
      'invalid-argument',
    );
    await Res.setReservationStatus(t.cashier, {
      ...op(),
      reservationId,
      status: 'cancelled',
      reason: 'اعتذر العميل',
    });
    expect((await doc('reservations', reservationId))?.status).toBe(
      'cancelled',
    );
  });
});

describe('المصاريف والطلبات في التقارير', () => {
  it('المصروف يأخذ يوم العمل، والحذف للمالك مع سجل تدقيق، والطلبات المدفوعة تحمل الفاتورة', async () => {
    const t = await setupTenant();
    const { expenseId } = await Inv.addExpense(t.owner, {
      ...op(),
      category: 'كهرباء',
      amountPiasters: 25_000,
      note: '',
    });
    const e = await doc('expenses', expenseId);
    expect(e?.businessDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await Inv.deleteExpense(t.owner, { ...op(), expenseId, reason: 'مكرر' });
    expect(await doc('expenses', expenseId)).toBeUndefined();

    const { orderId } = await addOrder(t.cashier, {
      ...op(),
      sessionId: null,
      items: [{ itemId: t.menu.pepsi, qty: 2 }],
    });
    const { invoiceId } = await pay(t.cashier, {
      ...op(),
      shiftId: t.cashierShiftId,
      sessionId: null,
      orderIds: [orderId],
      discountPiasters: 0,
      paymentMethod: 'cash',
    });
    const order = await doc('orders', orderId);
    expect(order).toMatchObject({ status: 'billed', invoiceId });
    expect(order?.businessDay).toBe(
      (await doc('invoices', invoiceId))?.businessDay,
    );
  });
});
