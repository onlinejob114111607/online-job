import type { PaymentMethod } from './schemas/billing';

export interface ReportInvoice {
  timeChargePiasters: number;
  ordersPiasters: number;
  discountPiasters: number;
  totalPiasters: number;
  paymentMethod: PaymentMethod;
  shiftId: string;
  sessionId: string | null;
}

export interface ReportSession {
  id: string;
  status: string;
  segments: ReadonlyArray<{ deviceId: string }>;
}

export interface DailyReport {
  invoiceCount: number;
  timePiasters: number;
  ordersPiasters: number;
  discountPiasters: number;
  totalPiasters: number;
  byPaymentMethod: Record<PaymentMethod, number>;
  byShift: Record<string, { count: number; totalPiasters: number }>;
  /** دخل الوقت لكل جهاز (حسب آخر جهاز في الجلسة) */
  byDevice: Record<string, { sessions: number; timePiasters: number }>;
  sessionsCount: number;
  cancelledSessions: number;
}

/** يجمع تقرير يوم عمل من فواتيره وجلساته. الإجمالي = مجموع الفواتير دائمًا. */
export function buildDailyReport(
  invoices: ReadonlyArray<ReportInvoice>,
  sessions: ReadonlyArray<ReportSession>,
): DailyReport {
  const report: DailyReport = {
    invoiceCount: invoices.length,
    timePiasters: 0,
    ordersPiasters: 0,
    discountPiasters: 0,
    totalPiasters: 0,
    byPaymentMethod: { cash: 0, instapay: 0, vodafone_cash: 0, card: 0 },
    byShift: {},
    byDevice: {},
    sessionsCount: sessions.filter((s) => s.status !== 'cancelled').length,
    cancelledSessions: sessions.filter((s) => s.status === 'cancelled').length,
  };
  const sessionDevice = new Map(
    sessions.map((s) => [s.id, s.segments[s.segments.length - 1]?.deviceId ?? 'unknown']),
  );

  for (const inv of invoices) {
    report.timePiasters += inv.timeChargePiasters;
    report.ordersPiasters += inv.ordersPiasters;
    report.discountPiasters += inv.discountPiasters;
    report.totalPiasters += inv.totalPiasters;
    report.byPaymentMethod[inv.paymentMethod] += inv.totalPiasters;

    const shift = (report.byShift[inv.shiftId] ??= { count: 0, totalPiasters: 0 });
    shift.count += 1;
    shift.totalPiasters += inv.totalPiasters;

    if (inv.sessionId) {
      const deviceId = sessionDevice.get(inv.sessionId) ?? 'unknown';
      const d = (report.byDevice[deviceId] ??= { sessions: 0, timePiasters: 0 });
      d.sessions += 1;
      d.timePiasters += inv.timeChargePiasters;
    }
  }
  return report;
}

// ---------- المرحلة 3: التقارير الكاملة ----------

export interface ReportInvoiceFull extends ReportInvoice {
  id: string;
  businessDay: string;
  orderIds: ReadonlyArray<string>;
}

export interface ReportOrder {
  id: string;
  status: string;
  items: ReadonlyArray<{
    itemId: string;
    name: string;
    qty: number;
    unitPricePiasters: number;
    unitCostPiasters?: number;
  }>;
}

export interface ReportExpense {
  category: string;
  amountPiasters: number;
  businessDay: string;
}

export interface FullReport extends DailyReport {
  /** الدخل لكل يوم عمل */
  byDay: Record<string, { invoiceCount: number; totalPiasters: number }>;
  /** أكثر الأصناف مبيعًا (مرتبة تنازليًا بالكمية) */
  topItems: Array<{ itemId: string; name: string; qty: number; revenuePiasters: number }>;
  expensesPiasters: number;
  expensesByCategory: Record<string, number>;
  /** تكلفة البضاعة المباعة */
  cogsPiasters: number;
  /** صافي الربح = الدخل − المصاريف − تكلفة البضاعة */
  netProfitPiasters: number;
}

/**
 * تقرير فترة (يومي/أسبوعي/شهري). الطلبات تُحتسب فقط إذا كانت ضمن فواتير الفترة،
 * فيبقى الإجمالي مطابقًا لمجموع الفواتير.
 */
export function buildFullReport(input: {
  invoices: ReadonlyArray<ReportInvoiceFull>;
  sessions: ReadonlyArray<ReportSession>;
  orders: ReadonlyArray<ReportOrder>;
  expenses: ReadonlyArray<ReportExpense>;
}): FullReport {
  const base = buildDailyReport(input.invoices, input.sessions);
  const byDay: FullReport['byDay'] = {};
  const billedOrderIds = new Set<string>();
  for (const inv of input.invoices) {
    const d = (byDay[inv.businessDay] ??= { invoiceCount: 0, totalPiasters: 0 });
    d.invoiceCount += 1;
    d.totalPiasters += inv.totalPiasters;
    inv.orderIds.forEach((id) => billedOrderIds.add(id));
  }

  const items = new Map<string, FullReport['topItems'][number]>();
  let cogsPiasters = 0;
  for (const order of input.orders) {
    if (order.status !== 'billed' || !billedOrderIds.has(order.id)) continue;
    for (const line of order.items) {
      const it = items.get(line.itemId) ?? {
        itemId: line.itemId,
        name: line.name,
        qty: 0,
        revenuePiasters: 0,
      };
      it.qty += line.qty;
      it.revenuePiasters += line.qty * line.unitPricePiasters;
      items.set(line.itemId, it);
      cogsPiasters += line.qty * (line.unitCostPiasters ?? 0);
    }
  }

  const expensesByCategory: Record<string, number> = {};
  let expensesPiasters = 0;
  for (const e of input.expenses) {
    expensesPiasters += e.amountPiasters;
    expensesByCategory[e.category] = (expensesByCategory[e.category] ?? 0) + e.amountPiasters;
  }

  return {
    ...base,
    byDay,
    topItems: [...items.values()].sort(
      (a, b) => b.qty - a.qty || b.revenuePiasters - a.revenuePiasters,
    ),
    expensesPiasters,
    expensesByCategory,
    cogsPiasters,
    netProfitPiasters: base.totalPiasters - expensesPiasters - cogsPiasters,
  };
}

/** نطاق أيام العمل [from, to] لتقرير يومي/أسبوعي/شهري ينتهي في يوم العمل المعطى. */
export function reportRange(
  businessDay: string,
  kind: 'day' | 'week' | 'month',
): { from: string; to: string } {
  if (kind === 'day') return { from: businessDay, to: businessDay };
  if (kind === 'month') return { from: `${businessDay.slice(0, 7)}-01`, to: businessDay };
  const d = new Date(`${businessDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 6);
  return { from: d.toISOString().slice(0, 10), to: businessDay };
}
