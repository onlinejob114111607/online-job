import { useEffect, useMemo, useRef, useState } from 'react';
import { fixedRemainingMs, sessionSchema, type DeviceStatus } from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { useQueue } from '../store/queue';
import { paths, useDocsById } from '../lib/db';
import { useNow } from '../lib/useNow';
import { beep } from '../lib/beep';
import { DeviceCard } from '../components/DeviceCard';
import { DevicePanel } from './DevicePanel';
import { useAgents } from '../lib/useSmart';
import { useNav } from '../store/nav';
import { EmptyState } from '../components/ui';

const summaryDot: Record<DeviceStatus, string> = {
  available: 'bg-available',
  busy: 'bg-busy',
  reserved: 'bg-reserved',
  maintenance: 'bg-maintenance',
};

export function Devices() {
  const { tenantId, devices, typeById, tenant, can, isManagerial } = useTenant();
  const go = useNav((s) => s.go);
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
    return (
      <EmptyState
        text={ar.devices.empty}
        action={isManagerial ? ar.devices.addDevices : undefined}
        onAction={() => go('settings', 'devices')}
      />
    );

  const counts: Record<DeviceStatus, number> = {
    available: 0,
    busy: 0,
    reserved: 0,
    maintenance: 0,
  };
  for (const d of devices) counts[d.status] += 1;

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        {(Object.keys(counts) as DeviceStatus[])
          .filter((st) => counts[st] > 0 || st === 'available' || st === 'busy')
          .map((st) => (
            <span
              key={st}
              className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1"
            >
              <span className={`h-2 w-2 rounded-full ${summaryDot[st]}`} />
              <span className="font-bold">{counts[st]}</span>
              <span className="text-white/60">{ar.devices.status[st]}</span>
            </span>
          ))}
      </div>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
