import { formatPiasters, poundsToPiasters, piastersToPounds } from '@playdesk/shared';

export const money = (p: number) => formatPiasters(p);

/** تحويل نص إدخال بالجنيه إلى قروش، أو null إن كان غير صالح. */
export function parsePounds(text: string): number | null {
  const normalized = text.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.');
  if (normalized === '') return null;
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return poundsToPiasters(n);
}

export const poundsText = (p: number) => String(piastersToPounds(p));

export const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });

export const dateTime = (ms: number) =>
  new Date(ms).toLocaleString('ar-EG-u-nu-latn', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  });

/** "2026-12-14" ← { weekday: "الاثنين", date: "14/12/2026" } (التاريخ يُعرض LTR). */
export function dayParts(ymd: string): { weekday: string; date: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const [, y, mo, d] = m;
  const weekday = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).toLocaleDateString(
    'ar-EG',
    { weekday: 'long', timeZone: 'UTC' },
  );
  return { weekday, date: `${Number(d)}/${Number(mo)}/${y}` };
}

/** "21:30" ← "9:30" + علامة ص/م. */
export function timeParts(hm: string): { time: string; pm: boolean } | null {
  const m = /^(\d{2}):(\d{2})/.exec(hm);
  if (!m) return null;
  const h = Number(m[1]);
  return { time: `${h % 12 === 0 ? 12 : h % 12}:${m[2]}`, pm: h >= 12 };
}
