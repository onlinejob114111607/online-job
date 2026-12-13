import { useState } from 'react';
import type { PricingSession, PricingSettings } from '@playdesk/shared';
import { DeviceCard } from './components/DeviceCard';
import { ar } from './i18n/ar';
import { useNow } from './hooks';

const settings: PricingSettings = { billingRounding: 'minute', minimumChargeMinutes: 15 };

/** بيانات تجريبية لمعاينة محرك التسعير فقط، تُستبدل ببيانات Firestore في المرحلة 1. */
function useDemoSessions(): Record<string, PricingSession> {
  const [t0] = useState(() => Date.now());
  const min = 60_000;
  return {
    open: {
      mode: 'open',
      segments: [{ ratePerHour: 4000, startedAt: t0 - 47 * min, endedAt: null }],
      pauses: [{ startedAt: t0 - 20 * min, endedAt: t0 - 15 * min }],
    },
    fixed: {
      mode: 'fixed',
      plannedMinutes: 60,
      segments: [{ ratePerHour: 3000, startedAt: t0 - 52 * min, endedAt: null }],
      pauses: [],
    },
  };
}

export function App() {
  const now = useNow();
  const demo = useDemoSessions();

  return (
    <main className="mx-auto max-w-6xl p-6">
      <h1 className="text-3xl font-extrabold text-primary">{ar.appName}</h1>
      <p className="mt-1 text-sm text-white/50">{ar.phase0.banner}</p>

      <h2 className="mt-8 mb-4 text-xl font-bold">{ar.devices.title}</h2>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <DeviceCard
          label="PS5 - 1"
          typeName="PS5"
          status="busy"
          session={demo.open ?? null}
          settings={settings}
          now={now}
        />
        <DeviceCard
          label="PS4 - 1"
          typeName="PS4"
          status="busy"
          session={demo.fixed ?? null}
          settings={settings}
          now={now}
        />
        <DeviceCard
          label="PS5 - 2"
          typeName="PS5"
          status="available"
          session={null}
          settings={settings}
          now={now}
        />
        <DeviceCard
          label="VIP 1"
          typeName="VIP Room"
          status="reserved"
          session={null}
          settings={settings}
          now={now}
        />
      </section>
    </main>
  );
}
