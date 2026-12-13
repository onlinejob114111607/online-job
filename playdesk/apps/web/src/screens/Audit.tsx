import { limit, orderBy } from 'firebase/firestore';
import { auditLogSchema, paths, toMillis } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { dateTime } from '../lib/format';
import { useStaffNames } from '../lib/useStaff';
import { Card, Spinner } from '../components/ui';

/** آخر 200 عملية حساسة (إلغاءات، خصومات، تعديلات أسعار ومخزون). */
export function Audit() {
  const { tenantId } = useTenant();
  const logs = useCollection(paths.auditLogs(tenantId), auditLogSchema, [
    orderBy('at', 'desc'),
    limit(200),
  ]);
  const names = useStaffNames(tenantId);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.audit.title}</h1>
      {logs.loading ? (
        <Spinner />
      ) : logs.data.length === 0 ? (
        <Card className="text-white/50">{ar.audit.empty}</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="text-white/50">
              <tr>
                <th className="p-2">{ar.audit.at}</th>
                <th className="p-2">{ar.audit.action}</th>
                <th className="p-2">{ar.audit.actor}</th>
                <th className="p-2">{ar.audit.details}</th>
                <th className="p-2">{ar.audit.reason}</th>
              </tr>
            </thead>
            <tbody>
              {logs.data.map((l) => (
                <tr key={l.id} className="border-t border-border align-top">
                  <td className="whitespace-nowrap p-2 text-white/60">
                    {dateTime(toMillis(l.at))}
                  </td>
                  <td className="p-2 font-bold">{ar.audit.actions[l.action] ?? l.action}</td>
                  <td className="p-2">{names[l.actorUid] ?? l.actorUid}</td>
                  <td className="p-2 font-mono text-xs text-white/60" dir="ltr">
                    {l.before && <div>− {JSON.stringify(l.before)}</div>}
                    {l.after && <div>+ {JSON.stringify(l.after)}</div>}
                  </td>
                  <td className="p-2 text-white/70">{l.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
