import { describe, expect, it } from 'vitest';
import { buildDailyReport, type ReportInvoice } from '../src';

const inv = (p: Partial<ReportInvoice>): ReportInvoice => ({
  timeChargePiasters: 0,
  ordersPiasters: 0,
  discountPiasters: 0,
  totalPiasters: 0,
  paymentMethod: 'cash',
  shiftId: 'sh1',
  sessionId: null,
  ...p,
});

describe('buildDailyReport', () => {
  it('الإجمالي يطابق مجموع الفواتير', () => {
    const invoices = [
      inv({ sessionId: 's1', timeChargePiasters: 3833, ordersPiasters: 5000, totalPiasters: 8833 }),
      inv({ ordersPiasters: 2500, totalPiasters: 2500, paymentMethod: 'instapay', shiftId: 'sh2' }),
      inv({
        sessionId: 's2',
        timeChargePiasters: 4000,
        discountPiasters: 500,
        totalPiasters: 3500,
      }),
    ];
    const r = buildDailyReport(invoices, [
      { id: 's1', status: 'ended', segments: [{ deviceId: 'ps5-1' }, { deviceId: 'ps4-1' }] },
      { id: 's2', status: 'ended', segments: [{ deviceId: 'ps5-1' }] },
      { id: 's3', status: 'cancelled', segments: [{ deviceId: 'ps5-2' }] },
    ]);
    expect(r.totalPiasters).toBe(8833 + 2500 + 3500);
    expect(r.totalPiasters).toBe(r.timePiasters + r.ordersPiasters - r.discountPiasters);
    expect(r.byPaymentMethod.cash).toBe(8833 + 3500);
    expect(r.byPaymentMethod.instapay).toBe(2500);
    expect(r.byShift.sh2).toEqual({ count: 1, totalPiasters: 2500 });
    expect(r.byDevice['ps4-1']).toEqual({ sessions: 1, timePiasters: 3833 });
    expect(r.byDevice['ps5-1']).toEqual({ sessions: 1, timePiasters: 4000 });
    expect(r.sessionsCount).toBe(2);
    expect(r.cancelledSessions).toBe(1);
  });

  it('يوم فارغ', () => {
    expect(buildDailyReport([], []).totalPiasters).toBe(0);
  });
});
