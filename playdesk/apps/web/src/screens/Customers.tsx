import { useState } from 'react';
import { limit, orderBy } from 'firebase/firestore';
import { customerSchema, paths, toMillis } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useCollection } from '../lib/firestore';
import { dateTime, money } from '../lib/format';
import { Card, Spinner, TextInput } from '../components/ui';
import { Locked } from '../components/Locked';

/** عملاء نظام الولاء: النقاط والزيارات (يُسجَّل العميل تلقائيًا عند الدفع برقمه). */
export function Customers() {
  return (
    <Locked feature="loyalty">
      <CustomersList />
    </Locked>
  );
}

function CustomersList() {
  const { tenantId, tenant } = useTenant();
  const [q, setQ] = useState('');
  const customers = useCollection(paths.customers(tenantId), customerSchema, [
    orderBy('totalSpentPiasters', 'desc'),
    limit(500),
  ]);
  const term = q.trim();
  const list = term
    ? customers.data.filter((c) => c.name.includes(term) || c.phone.includes(term))
    : customers.data;
  const rules = tenant.settings.loyalty;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">{ar.loyalty.customersTitle}</h1>
          <p className="text-sm text-white/50">
            {ar.loyalty.rule(money(rules.piastersPerPoint), rules.pointsPerFreeHour)}
          </p>
        </div>
        <div className="w-72">
          <TextInput
            placeholder={ar.loyalty.search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>
      {customers.loading ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Card className="text-white/50">{ar.loyalty.none}</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="text-white/50">
              <tr>
                <th className="p-2">{ar.loyalty.name}</th>
                <th className="p-2">{ar.loyalty.phone}</th>
                <th className="p-2">{ar.loyalty.pointsCol}</th>
                <th className="p-2">{ar.loyalty.visits}</th>
                <th className="p-2">{ar.loyalty.spent}</th>
                <th className="p-2">{ar.loyalty.lastVisit}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="p-2 font-bold">{c.name}</td>
                  <td className="p-2 font-mono" dir="ltr">
                    {c.phone}
                  </td>
                  <td className="p-2 font-bold text-primary">{c.points}</td>
                  <td className="p-2">{c.visits}</td>
                  <td className="p-2">{money(c.totalSpentPiasters)}</td>
                  <td className="p-2 text-white/60">
                    {c.lastVisitAt ? dateTime(toMillis(c.lastVisitAt)) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
