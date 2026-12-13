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
import type { WithId } from '../lib/firestore';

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
      className={`w-full rounded-2xl border-2 bg-surface p-4 text-start transition hover:bg-white/5 ${statusStyle[device.status]} ${
        timeUp ? 'animate-pulse border-secondary' : ''
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-extrabold">{device.label}</h3>
        <span className="flex items-center gap-2 text-sm text-white/70">
          <span className={`h-2.5 w-2.5 rounded-full ${dotStyle[device.status]}`} />
          {ar.devices.status[device.status]}
        </span>
      </div>
      <p className="flex items-center gap-1 text-sm text-white/40">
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
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div>
            <div className="text-xs text-white/40">{ar.devices.elapsed}</div>
            <div className="timer text-2xl text-primary">{formatDuration(charge.activeMs)}</div>
          </div>
          <div>
            <div className="text-xs text-white/40">{ar.devices.cost}</div>
            <div className="text-xl font-extrabold text-secondary">
              {money(ended ? session.timeChargePiasters : charge.chargePiasters)}
            </div>
          </div>
          {remaining !== null && !timeUp && (
            <div className="col-span-2 text-sm text-white/60">
              {ar.devices.remaining}: <span className="timer">{formatDuration(remaining)}</span>
            </div>
          )}
          {session.status === 'paused' && (
            <div className="col-span-2 font-bold text-reserved">⏸ {ar.devices.paused}</div>
          )}
          {timeUp && <div className="col-span-2 font-bold text-secondary">{ar.devices.timeUp}</div>}
          {ended && (
            <div className="col-span-2 font-bold text-secondary">{ar.devices.awaitingPayment}</div>
          )}
        </div>
      ) : (
        <div className="hidden h-14 sm:mt-3 sm:block" />
      )}
      {pendingSync && <div className="mt-2 text-xs text-reserved">⟳ {ar.devices.pendingSync}</div>}
    </button>
  );
}
