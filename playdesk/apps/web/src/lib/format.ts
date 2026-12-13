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
