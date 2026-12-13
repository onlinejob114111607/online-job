/**
 * نظام الولاء (القسم 8 — باقة بيزنس): نقاط على المدفوع ← ساعات لعب مجانية.
 * العميل يُعرَّف برقم هاتفه (مُطبَّع) ليكون معرّف المستند ثابتًا داخل الـ Transaction.
 */

/** يطبّع رقم الموبايل المصري: +20 / 0020 / 20 → 0XXXXXXXXXX، ويحذف أي رموز. */
export function normalizePhone(phone: string): string {
  // أرقام عربية-هندية ← غربية، ثم حذف أي رموز
  let d = phone.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[^\d]/g, '');
  if (d.startsWith('0020')) d = `0${d.slice(4)}`;
  else if (d.startsWith('20') && d.length === 12) d = `0${d.slice(2)}`;
  else if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  return d;
}

export function isValidPhone(phone: string): boolean {
  return /^\d{8,15}$/.test(normalizePhone(phone));
}

/** النقاط المكتسبة من فاتورة (بعد الخصم). */
export function pointsFor(totalPiasters: number, piastersPerPoint: number): number {
  if (totalPiasters <= 0 || piastersPerPoint <= 0) return 0;
  return Math.floor(totalPiasters / piastersPerPoint);
}

/** أقصى عدد ساعات مجانية يمكن استبدالها. */
export function maxRedeemHours(points: number, pointsPerFreeHour: number): number {
  return pointsPerFreeHour > 0 ? Math.floor(points / pointsPerFreeHour) : 0;
}

/** قيمة الساعات المجانية = الساعات × سعر آخر مقطع، بحد أقصى تكلفة الوقت. */
export function redeemValue(
  hours: number,
  ratePerHour: number,
  timeChargePiasters: number,
): number {
  return Math.max(0, Math.min(hours * ratePerHour, timeChargePiasters));
}
