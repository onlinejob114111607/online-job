import { describe, expect, it } from 'vitest';
import { buildFullReport, reportRange } from '../src/report';

const inv = (
  id: string,
  day: string,
  total: number,
  orderIds: string[] = [],
  sessionId: string | null = null,
) => ({
  id,
  businessDay: day,
  orderIds,
  sessionId,
  timeChargePiasters: total,
  ordersPiasters: 0,
  discountPiasters: 0,
  totalPiasters: total,
  paymentMethod: 'cash' as const,
  shiftId: 's1',
});

describe('buildFullReport', () => {
  it('يجمع الأيام والأصناف وتكلفة البضاعة والمصاريف وصافي الربح', () => {
    const r = buildFullReport({
      invoices: [inv('i1', '2026-12-01', 10000, ['o1']), inv('i2', '2026-12-02', 5000, ['o2'])],
      sessions: [],
      orders: [
        {
          id: 'o1',
          status: 'billed',
          items: [
            {
              itemId: 'coffee',
              name: 'قهوة',
              qty: 2,
              unitPricePiasters: 2500,
              unitCostPiasters: 800,
            },
          ],
        },
        {
          id: 'o2',
          status: 'billed',
          items: [
            {
              itemId: 'pepsi',
              name: 'بيبسي',
              qty: 1,
              unitPricePiasters: 1500,
              unitCostPiasters: 900,
            },
            { itemId: 'coffee', name: 'قهوة', qty: 1, unitPricePiasters: 2500 },
          ],
        },
        // طلب لا يخص فواتير الفترة لا يُحتسب
        {
          id: 'o3',
          status: 'billed',
          items: [{ itemId: 'pepsi', name: 'بيبسي', qty: 9, unitPricePiasters: 1500 }],
        },
      ],
      expenses: [
        { category: 'كهرباء', amountPiasters: 3000, businessDay: '2026-12-01' },
        { category: 'كهرباء', amountPiasters: 1000, businessDay: '2026-12-02' },
        { category: 'نظافة', amountPiasters: 500, businessDay: '2026-12-02' },
      ],
    });
    expect(r.totalPiasters).toBe(15000);
    expect(r.byDay['2026-12-01']).toEqual({ invoiceCount: 1, totalPiasters: 10000 });
    expect(r.topItems[0]).toEqual({
      itemId: 'coffee',
      name: 'قهوة',
      qty: 3,
      revenuePiasters: 7500,
    });
    expect(r.topItems[1]?.qty).toBe(1);
    expect(r.cogsPiasters).toBe(2 * 800 + 900);
    expect(r.expensesPiasters).toBe(4500);
    expect(r.expensesByCategory['كهرباء']).toBe(4000);
    expect(r.netProfitPiasters).toBe(15000 - 4500 - 2500);
  });
});

describe('reportRange', () => {
  it('يوم / أسبوع / شهر', () => {
    expect(reportRange('2026-12-13', 'day')).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(reportRange('2026-12-13', 'week')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(reportRange('2026-03-03', 'week')).toEqual({ from: '2026-02-25', to: '2026-03-03' });
    expect(reportRange('2026-12-13', 'month')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
  });
});
