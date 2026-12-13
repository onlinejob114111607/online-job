/** كل المبالغ في النظام أعداد صحيحة بالقرش. 1 جنيه = 100 قرش. */
export type Piasters = number;

export const PIASTERS_PER_POUND = 100;

/** تحويل مبلغ بالجنيه (قد يحوي كسورًا من إدخال المستخدم) إلى قروش صحيحة. */
export function poundsToPiasters(pounds: number): Piasters {
  if (!Number.isFinite(pounds)) throw new RangeError('مبلغ غير صالح');
  return Math.round(pounds * PIASTERS_PER_POUND);
}

/** للعرض فقط: لا تستخدم الناتج في أي حساب. */
export function piastersToPounds(piasters: Piasters): number {
  return piasters / PIASTERS_PER_POUND;
}

/**
 * تنسيق للعرض بالأرقام الغربية: 1250 → "12.50 ج.م"، 1200 → "12 ج.م".
 */
export function formatPiasters(piasters: Piasters, currencyLabel = 'ج.م'): string {
  assertPiasters(piasters);
  const sign = piasters < 0 ? '-' : '';
  const abs = Math.abs(piasters);
  const pounds = Math.floor(abs / PIASTERS_PER_POUND);
  const rest = abs % PIASTERS_PER_POUND;
  const poundsStr = pounds.toLocaleString('en-US');
  const body = rest === 0 ? poundsStr : `${poundsStr}.${String(rest).padStart(2, '0')}`;
  return `${sign}${body} ${currencyLabel}`;
}

export function assertPiasters(value: number): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`المبلغ يجب أن يكون عددًا صحيحًا بالقرش: ${value}`);
  }
}
