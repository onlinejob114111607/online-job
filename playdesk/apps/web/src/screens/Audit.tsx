import type { ReactNode } from 'react';
import {
  auditLogSchema,
  menuItemSchema,
  stockItemSchema,
  toMillis,
  type AuditLog,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { limit, orderBy, paths, useCollection, type WithId } from '../lib/db';
import { dateTime, money } from '../lib/format';
import { useStaffNames } from '../lib/useStaff';
import { Card, EmptyState, Spinner } from '../components/ui';

const MONEY_FIELDS = new Set([
  'costPiasters',
  'totalPiasters',
  'discountPiasters',
  'subtotal',
  'depositPiasters',
  'amountPiasters',
]);

/** قيمة حقل واحد بصيغة مقروءة. */
function show(field: string, v: unknown): string {
  if (v === null || v === undefined) return ar.audit.none;
  if (MONEY_FIELDS.has(field) && typeof v === 'number') return money(v);
  if (field === 'status' && typeof v === 'string') return ar.audit.statusNames[v] ?? v;
  if (field === 'qty' && typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  if (field === 'rates' && typeof v === 'object') {
    const r = v as { single?: number; multi?: number };
    return `${ar.playMode.single} ${money(r.single ?? 0)} · ${ar.playMode.multi} ${money(r.multi ?? 0)}`;
  }
  if (field === 'price' && typeof v === 'number') return money(v);
  if (field === 'role' && typeof v === 'string')
    return ar.settings.roles[v as keyof typeof ar.settings.roles] ?? v;
  if (field === 'active' && typeof v === 'boolean') return v ? ar.common.active : ar.staff.inactive;
  if (field === 'permissions' && Array.isArray(v))
    return v.map((x) => ar.nav[x as keyof typeof ar.nav] ?? String(x)).join('، ');
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/** قبل/بعد ← أسطر «الحقل: قبل ← بعد». */
function changes(log: AuditLog): { label: string; before?: string; after?: string }[] {
  // تغييرات الأسعار من الـ trigger تُخزَّن كـ { value }
  const field =
    log.action === 'deviceType.rates' ? 'rates' : log.action === 'menuItem.price' ? 'price' : null;
  const b = (log.before ?? {}) as Record<string, unknown>;
  const a = (log.after ?? {}) as Record<string, unknown>;
  if (field) {
    return [
      {
        label: ar.audit.fields[field] ?? field,
        before: show(field, b.value),
        after: show(field, a.value),
      },
    ];
  }
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => k in ar.audit.fields,
  );
  return keys.map((k) => ({
    label: ar.audit.fields[k] ?? k,
    before: k in b ? show(k, b[k]) : undefined,
    after: k in a ? show(k, a[k]) : undefined,
  }));
}

/** آخر 200 عملية حساسة (إلغاءات، خصومات، تعديلات أسعار ومخزون). */
export function Audit() {
  const { tenantId, deviceById, typeById } = useTenant();
  const logs = useCollection(paths.auditLogs(tenantId), auditLogSchema, [
    orderBy('at', 'desc'),
    limit(200),
  ]);
  const stock = useCollection(paths.stockItems(tenantId), stockItemSchema);
  const items = useCollection(paths.menuItems(tenantId), menuItemSchema);
  const names = useStaffNames(tenantId);

  const byId = (rows: WithId<{ name: string }>[]) =>
    Object.fromEntries(rows.map((r) => [r.id, r.name]));
  const stockNames = byId(stock.data);
  const itemNames = byId(items.data);

  /** اسم العنصر المتأثر من مساره (جدول/معرّف). */
  function target(path: string, log?: AuditLog): string | null {
    const [table, id = ''] = path.split('/');
    const oldName = (log?.before as { name?: unknown } | null)?.name;
    switch (table) {
      case 'profiles':
        return names[id] ?? null;
      case 'stock_items':
        return stockNames[id] ?? (typeof oldName === 'string' ? oldName : ar.audit.deletedItem);
      case 'menu_items':
        return itemNames[id] ?? ar.audit.deletedItem;
      case 'device_types':
        return typeById[id]?.name ?? ar.audit.deletedItem;
      case 'devices':
        return deviceById[id]?.label ?? ar.audit.deletedItem;
      default:
        return null;
    }
  }

  function details(log: AuditLog): ReactNode {
    const rows = changes(log);
    if (rows.length === 0) return <span className="text-white/40">—</span>;
    return (
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div key={r.label}>
            <span className="text-white/50">{r.label}: </span>
            {r.before !== undefined && (
              <span className="text-white/60 line-through">{r.before}</span>
            )}
            {r.before !== undefined && r.after !== undefined && (
              <span className="mx-1 text-white/40">←</span>
            )}
            {r.after !== undefined && <span className="font-bold">{r.after}</span>}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-extrabold">{ar.audit.title}</h1>
      {logs.loading ? (
        <Spinner />
      ) : logs.data.length === 0 ? (
        <EmptyState text={ar.audit.empty} />
      ) : (
        <>
          {/* موبايل: كروت */}
          <div className="space-y-3 md:hidden">
            {logs.data.map((l) => {
              const t = target(l.targetPath, l);
              return (
                <Card key={l.id} className="space-y-1 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold">
                      {ar.audit.actions[l.action] ?? l.action}
                      {t && <span className="text-primary"> · {t}</span>}
                    </div>
                    <div className="shrink-0 text-xs text-white/40">{dateTime(toMillis(l.at))}</div>
                  </div>
                  {details(l)}
                  <div className="text-xs text-white/50">
                    {ar.audit.actor}: {names[l.actorUid] ?? l.actorUid}
                    {l.reason && ` · ${ar.audit.reason}: ${l.reason}`}
                  </div>
                </Card>
              );
            })}
          </div>
          {/* الشاشات الكبيرة: جدول */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-right text-sm">
              <thead className="text-white/50">
                <tr>
                  <th className="p-2">{ar.audit.at}</th>
                  <th className="p-2">{ar.audit.action}</th>
                  <th className="p-2">{ar.audit.target}</th>
                  <th className="p-2">{ar.audit.details}</th>
                  <th className="p-2">{ar.audit.actor}</th>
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
                    <td className="p-2 text-primary">{target(l.targetPath, l) ?? '—'}</td>
                    <td className="p-2">{details(l)}</td>
                    <td className="p-2">{names[l.actorUid] ?? l.actorUid}</td>
                    <td className="p-2 text-white/70">{l.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
