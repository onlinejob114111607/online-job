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
