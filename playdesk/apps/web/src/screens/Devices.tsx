import { useEffect, useMemo, useRef, useState } from 'react';
import { fixedRemainingMs, paths, sessionSchema } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useQueue } from '../store/queue';
import { useDocsById } from '../lib/firestore';
import { useNow } from '../lib/useNow';
import { beep } from '../lib/beep';
import { DeviceCard } from '../components/DeviceCard';
import { DevicePanel } from './DevicePanel';
import { useAgents } from '../lib/useSmart';

export function Devices() {
  const { tenantId, devices, typeById, tenant, can } = useTenant();
  const { anyOnline } = useAgents();
  const now = useNow();
  const [selected, setSelected] = useState<string | null>(null);
  const pending = useQueue((s) => s.pending);

  const sessionIds = useMemo(
    () => devices.map((d) => d.currentSessionId).filter((x): x is string => x !== null),
    [devices],
  );
  const sessions = useDocsById(paths.sessions(tenantId), sessionIds, sessionSchema);

  // الأجهزة التي عليها عمليات بانتظار المزامنة
  const pendingDevices = useMemo(() => {
    const set = new Set<string>();
    for (const op of pending) {
      const input = op.input as {
        deviceId?: string;
        toDeviceId?: string;
        sessionId?: string | null;
      };
      if (input.deviceId) set.add(input.deviceId);
      if (input.toDeviceId) set.add(input.toDeviceId);
      if (input.sessionId) {
        const d = devices.find((x) => x.currentSessionId === input.sessionId);
        if (d) set.add(d.id);
      }
    }
    return set;
  }, [pending, devices]);

  // تنبيه صوتي مرة واحدة لكل جلسة ينتهي وقتها المحدد
  const alerted = useRef(new Set<string>());
  useEffect(() => {
    for (const s of Object.values(sessions)) {
      if (s.status === 'running' && fixedRemainingMs(s, now) === 0 && !alerted.current.has(s.id)) {
        alerted.current.add(s.id);
        beep();
      }
    }
  }, [sessions, now]);

  const selectedDevice = selected ? (devices.find((d) => d.id === selected) ?? null) : null;
  const selectedSession = selectedDevice?.currentSessionId
    ? (sessions[selectedDevice.currentSessionId] ?? null)
    : null;

  if (devices.length === 0)
    return <p className="p-10 text-center text-white/50">{ar.devices.empty}</p>;

  return (
    <>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {devices.map((d) => (
          <DeviceCard
            key={d.id}
            device={d}
            typeName={typeById[d.typeId]?.name ?? ''}
            session={d.currentSessionId ? (sessions[d.currentSessionId] ?? null) : null}
            settings={tenant.settings}
            now={now}
            pendingSync={pendingDevices.has(d.id)}
            smartOnline={d.controller && can('smartControl') ? anyOnline : null}
            onClick={() => setSelected(d.id)}
          />
        ))}
      </section>
      {selectedDevice && (
        <DevicePanel
          device={selectedDevice}
          session={selectedSession}
          now={now}
          onClose={() => setSelected(null)}
          onSelect={setSelected}
        />
      )}
    </>
  );
}
