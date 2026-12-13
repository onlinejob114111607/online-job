import {
  calculateTimeCharge,
  fixedRemainingMs,
  formatDuration,
  formatPiasters,
  type DeviceStatus,
  type PricingSession,
  type PricingSettings,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';

const statusClasses: Record<DeviceStatus, string> = {
  available: 'border-available/60 text-available',
  busy: 'border-busy/60 text-busy',
  reserved: 'border-reserved/60 text-reserved',
  maintenance: 'border-maintenance/60 text-maintenance',
};

interface Props {
  label: string;
  typeName: string;
  status: DeviceStatus;
  session: PricingSession | null;
  settings: PricingSettings;
  now: number;
}

export function DeviceCard({ label, typeName, status, session, settings, now }: Props) {
  const charge = session ? calculateTimeCharge(session, settings, now) : null;
  const remaining = session ? fixedRemainingMs(session, now) : null;

  return (
    <article className={`rounded-2xl border-2 bg-surface p-4 ${statusClasses[status]}`}>
      <header className="flex items-center justify-between">
        <h3 className="text-lg font-bold text-white">{label}</h3>
        <span className="rounded-full bg-white/5 px-3 py-1 text-sm">
          {ar.devices.status[status]}
        </span>
      </header>
      <p className="text-sm text-white/50">{typeName}</p>

      {charge && (
        <dl className="mt-4 grid grid-cols-2 gap-2 text-white">
          <div>
            <dt className="text-xs text-white/50">{ar.devices.elapsed}</dt>
            <dd className="timer text-2xl text-primary">{formatDuration(charge.activeMs)}</dd>
          </div>
          <div>
            <dt className="text-xs text-white/50">{ar.devices.cost}</dt>
            <dd className="text-2xl font-bold text-secondary">
              {formatPiasters(charge.chargePiasters)}
            </dd>
          </div>
          {remaining !== null && (
            <div className="col-span-2">
              <dt className="text-xs text-white/50">{ar.devices.remaining}</dt>
              <dd className="timer text-lg">{formatDuration(remaining)}</dd>
            </div>
          )}
        </dl>
      )}
    </article>
  );
}
