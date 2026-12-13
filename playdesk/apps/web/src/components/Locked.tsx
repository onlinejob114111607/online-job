import type { ReactNode } from 'react';
import type { PlanFeatures } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useNav } from '../store/nav';
import { Button, Card } from './ui';

/** يعرض المحتوى إن كانت الميزة ضمن الباقة، وإلا رسالة "رقّي باقتك" (القسم 8). */
export function Locked({
  feature,
  children,
}: {
  feature: keyof PlanFeatures;
  children: ReactNode;
}) {
  const { can, isOwner } = useTenant();
  const go = useNav((s) => s.go);
  if (can(feature)) return <>{children}</>;
  return (
    <Card className="mx-auto max-w-md space-y-3 text-center">
      <div className="text-4xl">🔒</div>
      <h2 className="text-xl font-bold">{ar.subscription.features[feature]}</h2>
      <p className="text-white/60">{ar.subscription.locked}</p>
      {isOwner && <Button onClick={() => go('subscription')}>{ar.subscription.upgrade}</Button>}
    </Card>
  );
}
