import type { DeviceCommandAction } from '@playdesk/shared';
import { COMMAND_MAX_ATTEMPTS } from '@playdesk/shared';
import type { Driver } from './drivers';

export interface ExecResult {
  ok: boolean;
  attempts: number;
  error: string | null;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** تنفيذ أمر مع إعادة المحاولة حتى 3 مرات (القسم 9.3) وانتظار متزايد بينها. */
export async function execute(
  driver: Driver,
  action: DeviceCommandAction,
  opts: { maxAttempts?: number; backoffMs?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<ExecResult> {
  const max = opts.maxAttempts ?? COMMAND_MAX_ATTEMPTS;
  const backoff = opts.backoffMs ?? 1_000;
  const wait = opts.wait ?? sleep;
  let error: string | null = null;
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      if (action === 'warn') await driver.warn();
      else await driver.setPower(action === 'power_on');
      return { ok: true, attempts: attempt, error: null };
    } catch (e) {
      error = (e as Error).message || 'خطأ غير معروف';
      if (attempt < max) await wait(backoff * attempt);
    }
  }
  return { ok: false, attempts: max, error };
}
