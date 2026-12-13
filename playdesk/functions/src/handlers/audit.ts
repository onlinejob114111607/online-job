import { FieldValue } from 'firebase-admin/firestore';
import type {
  FirestoreAuthEvent,
  Change,
  QueryDocumentSnapshot,
} from 'firebase-functions/v2/firestore';
import { paths } from '@playdesk/shared';
import { db } from '../lib/admin';

type Data = Record<string, unknown> | undefined;

/** يسجّل تغيير السعر في auditLogs إن تغيّرت القيمة المختارة. */
export async function auditPriceChange(
  event: FirestoreAuthEvent<Change<QueryDocumentSnapshot> | undefined, { tenantId: string }>,
  action: string,
  pick: (d: Data) => unknown,
): Promise<void> {
  const before = pick(event.data?.before.data());
  const after = pick(event.data?.after.data());
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await db.collection(paths.auditLogs(event.params.tenantId)).add({
    action,
    actorUid: event.authId || 'system',
    targetPath: event.document,
    before: { value: before ?? null },
    after: { value: after ?? null },
    reason: null,
    at: FieldValue.serverTimestamp(),
  });
}
