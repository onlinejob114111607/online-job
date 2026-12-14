import {
  calculateTimeCharge,
  fixedRemainingMs,
  formatDuration,
  type Device,
  type DeviceStatus,
  type Session,
  type TenantSettings,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { money } from '../lib/format';
import type { WithId } from '../lib/db';

const statusStyle: Record<DeviceStatus, string> = {
  available: 'border-available/70',
  busy: 'border-busy/70',
  reserved: 'border-reserved/70',
  maintenance: 'border-maintenance/70 opacity-60',
};
const dotStyle: Record<DeviceStatus, string> = {
  available: 'bg-available',
  busy: 'bg-busy',
  reserved: 'bg-reserved',
  maintenance: 'bg-maintenance',
};

interface Props {
  device: WithId<Device>;
  typeName: string;
  session: WithId<Session> | null;
  settings: TenantSettings;
  now: number;
  pendingSync: boolean;
  /** null = لا يوجد تحكم ذكي لهذا الجهاز */
  smartOnline: boolean | null;
  onClick: () => void;
}

export function DeviceCard({
  device,
  typeName,
  session,
  settings,
  now,
  pendingSync,
  smartOnline,
  onClick,
}: Props) {
  const charge = session ? calculateTimeCharge(session, settings, now) : null;
  const remaining = session && session.status !== 'ended' ? fixedRemainingMs(session, now) : null;
  const timeUp = remaining === 0;
  const ended = session?.status === 'ended';
  const playMode = session?.segments[session.segments.length - 1]?.playMode;

  return (
    <button
      onClick={onClick}
      className={`flex w-full flex-col rounded-2xl border-2 bg-surface p-3 text-start transition hover:bg-white/5 sm:p-4 ${statusStyle[device.status]} ${
        timeUp ? 'animate-pulse border-secondary' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-base font-extrabold leading-tight sm:text-lg">
          <bdi>{device.label}</bdi>
        </h3>
        <span
          className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dotStyle[device.status]}`}
          title={ar.devices.status[device.status]}
        />
      </div>
      <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-white/40 sm:text-sm">
        {smartOnline !== null && (
          <span
            title={smartOnline ? ar.smart.online : ar.smart.offline}
            className={smartOnline ? 'text-available' : 'text-busy'}
          >
            ⚡
          </span>
        )}
        {typeName}
        {playMode && ` · ${ar.playMode[playMode]}`}
      </p>

      {charge && session ? (
        <div className="mt-2 space-y-0.5">
          <div className="timer text-xl text-primary sm:text-2xl">
            {formatDuration(charge.activeMs)}
          </div>
          <div className="text-lg font-extrabold text-secondary">
            {money(ended ? session.timeChargePiasters : charge.chargePiasters)}
          </div>
          {remaining !== null && !timeUp && (
            <div className="text-xs text-white/60">
              {ar.devices.remaining}: <span className="timer">{formatDuration(remaining)}</span>
            </div>
          )}
          {session.status === 'paused' && (
            <div className="text-sm font-bold text-reserved">⏸ {ar.devices.paused}</div>
          )}
          {timeUp && <div className="text-sm font-bold text-secondary">{ar.devices.timeUp}</div>}
          {ended && !timeUp && (
            <div className="text-sm font-bold text-secondary">{ar.devices.awaitingPayment}</div>
          )}
        </div>
      ) : (
        <div className="mt-2 text-sm font-semibold text-white/60">
          {ar.devices.status[device.status]}
        </div>
      )}
      {pendingSync && <div className="mt-1 text-xs text-reserved">⟳ {ar.devices.pendingSync}</div>}
    </button>
  );
}
