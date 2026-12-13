import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { invoiceSchema, paths, type CloseShiftInput, type OpenShiftInput } from '@playdesk/shared';
import { db } from '../lib/admin';
import { isManagerial, type Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { getOpenShift, getTenant, runOp } from '../lib/tx';

export function openShift(caller: Caller, input: OpenShiftInput) {
  return runOp(caller, 'openShift', input, async ({ tx, at }) => {
    await getTenant(tx, caller.tenantId);
    const open = await tx.get(
      db
        .collection(paths.shifts(caller.tenantId))
        .where('cashierUid', '==', caller.uid)
        .where('closedAt', '==', null)
        .limit(1),
    );
    if (!open.empty) fail('already-exists', 'لديك وردية مفتوحة بالفعل');

    const ref = db.collection(paths.shifts(caller.tenantId)).doc();
    tx.create(ref, {
      cashierUid: caller.uid,
      openedAt: Timestamp.fromMillis(at),
      closedAt: null,
      openingCashPiasters: input.openingCashPiasters,
      expectedCashPiasters: null,
      countedCashPiasters: null,
      differencePiasters: null,
      notes: '',
    });
    return { shiftId: ref.id };
  });
}

/** إغلاق الوردية: المتوقع = الرصيد الافتتاحي + فواتير الكاش في الوردية. */
export function closeShift(
  caller: Caller,
  input: Required<Omit<CloseShiftInput, 'at'>> & { at?: number },
) {
  return runOp(caller, 'closeShift', input, async ({ tx }) => {
    const shiftRef = db.doc(`${paths.shifts(caller.tenantId)}/${input.shiftId}`);
    const shift = await getOpenShift(tx, caller, input.shiftId);
    if (shift.cashierUid !== caller.uid && !isManagerial(caller)) {
      fail('permission-denied', 'لا يمكنك إغلاق وردية موظف آخر');
    }
    const invoices = await tx.get(
      db.collection(paths.invoices(caller.tenantId)).where('shiftId', '==', input.shiftId),
    );
    const cash = invoices.docs
      .map((d) => invoiceSchema.parse(d.data()))
      .filter((i) => i.paymentMethod === 'cash')
      .reduce((sum, i) => sum + i.totalPiasters, 0);

    const expectedCashPiasters = shift.openingCashPiasters + cash;
    const differencePiasters = input.countedCashPiasters - expectedCashPiasters;
    tx.update(shiftRef, {
      closedAt: FieldValue.serverTimestamp(),
      expectedCashPiasters,
      countedCashPiasters: input.countedCashPiasters,
      differencePiasters,
      notes: input.notes,
    });
    return { expectedCashPiasters, differencePiasters };
  });
}
