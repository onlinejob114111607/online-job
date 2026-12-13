import { useEffect, useRef, useState } from 'react';
import { agentSchema, deviceCommandSchema, isAgentOnline, toMillis } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { paths, useCollection, where } from './db';
import { useNow } from './useNow';
import { useTenant } from '../store/tenant';
import { toast } from '../store/toast';

/** الوكلاء ومدى اتصالهم (نبض خلال 90 ثانية). */
export function useAgents() {
  const { tenantId, can } = useTenant();
  const now = useNow(15_000);
  const agents = useCollection(can('smartControl') ? paths.agents(tenantId) : null, agentSchema);
  const list = agents.data.map((a) => ({
    ...a,
    isOnline: isAgentOnline(a.lastHeartbeatAt ? toMillis(a.lastHeartbeatAt) : null, now),
  }));
  return { agents: list, anyOnline: list.some((a) => a.isOnline), loading: agents.loading };
}

/** تنبيه الكاشير عند فشل أمر شاشة (بعد 3 محاولات من الوكيل). */
export function useCommandFailureAlerts(): void {
  const { tenantId, can, deviceById } = useTenant();
  const enabled = can('smartControl');
  const [since] = useState(() => new Date());
  const seen = useRef(new Set<string>());
  const failed = useCollection(
    enabled ? paths.deviceCommands(tenantId) : null,
    deviceCommandSchema,
    [where('status', '==', 'failed'), where('executedAt', '>=', since)],
  );
  const devicesRef = useRef(deviceById);
  devicesRef.current = deviceById;
  useEffect(() => {
    for (const c of failed.data) {
      if (seen.current.has(c.id)) continue;
      seen.current.add(c.id);
      toast.error(
        ar.smart.failedAlert(
          devicesRef.current[c.deviceId]?.label ?? c.deviceId,
          ar.smart.action[c.action] ?? c.action,
          c.error ?? '',
        ),
      );
    }
  }, [failed.data]);
}
