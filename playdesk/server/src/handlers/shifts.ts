import type { CloseShiftInput, OpenShiftInput } from '@playdesk/shared';
import { isManagerial, type Caller } from '../lib/caller';
import { insert, update } from '../lib/db';
import { fail } from '../lib/errors';
import { getOpenShift, runOp } from '../lib/tx';

export function openShift(caller: Caller, input: OpenShiftInput) {
  return runOp(caller, 'openShift', input, async ({ tx, at }) => {
    const open = await tx`select 1 from shifts
      where tenant_id = ${caller.tenantId} and cashier_uid = ${caller.uid} and closed_at is null limit 1`;
    if (open.length) fail('already-exists', 'لديك وردية مفتوحة بالفعل');

    const row = await insert(tx, 'shifts', {
      tenantId: caller.tenantId,
      cashierUid: caller.uid,
      openedAt: new Date(at),
      closedAt: null,
      openingCashPiasters: input.openingCashPiasters,
      expectedCashPiasters: null,
      countedCashPiasters: null,
      differencePiasters: null,
      notes: '',
    });
    return { shiftId: String(row.id) };
  });
}

/** إغلاق الوردية: المتوقع = الرصيد الافتتاحي + فواتير الكاش في الوردية. */
export function closeShift(
  caller: Caller,
  input: Required<Omit<CloseShiftInput, 'at'>> & { at?: number },
) {
  return runOp(caller, 'closeShift', input, async ({ tx }) => {
    const shift = await getOpenShift(tx, caller, input.shiftId);
    if (shift.cashierUid !== caller.uid && !isManagerial(caller)) {
      fail('permission-denied', 'لا يمكنك إغلاق وردية موظف آخر');
    }
    const [{ cash }] = (await tx`select coalesce(sum(total_piasters), 0)::int as cash from invoices
      where tenant_id = ${caller.tenantId} and shift_id = ${input.shiftId} and payment_method = 'cash'`) as unknown as [
      { cash: number },
    ];

    const expectedCashPiasters = shift.openingCashPiasters + cash;
    const differencePiasters = input.countedCashPiasters - expectedCashPiasters;
    await update(tx, 'shifts', caller.tenantId, input.shiftId, {
      closedAt: new Date(),
      expectedCashPiasters,
      countedCashPiasters: input.countedCashPiasters,
      differencePiasters,
      notes: input.notes,
    });
    return { expectedCashPiasters, differencePiasters };
  });
}
