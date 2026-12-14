import { useState } from 'react';
import {
  deviceCommandSchema,
  toMillis,
  isTvController,
  type ControllerKind,
  type ScreenLockMode,
  type Device,
  type DeviceCommandAction,
} from '@playdesk/shared';
import { ar } from '../i18n/ar';
import { useTenant } from '../store/tenant';
import { limit, orderBy, paths, useCollection, type WithId } from '../lib/db';
import { callNow } from '../lib/api';
import { dateTime, clock } from '../lib/format';
import { useAgents } from '../lib/useSmart';
import { toast } from '../store/toast';
import { Locked } from '../components/Locked';
import {
  Button,
  Card,
  Confirm,
  Field,
  Segmented,
  Spinner,
  TextInput,
  inputClass,
} from '../components/ui';

export function SmartControl() {
  return (
    <Locked feature="smartControl">
      <SmartInner />
    </Locked>
  );
}

async function attempt<T>(fn: () => Promise<T>, success?: string): Promise<T | null> {
  try {
    const r = await fn();
    if (success) toast.success(success);
    return r;
  } catch (e) {
    toast.error((e as Error).message || ar.errors.generic);
    return null;
  }
}

function SmartInner() {
  const { tenantId, devices, deviceById, isOwner } = useTenant();
  const commands = useCollection(paths.deviceCommands(tenantId), deviceCommandSchema, [
    orderBy('createdAt', 'desc'),
    limit(15),
  ]);
  return (
    <div className="space-y-4">
      <Guide />
      <div className="grid gap-4 lg:grid-cols-2">
        <Agents canPair={isOwner} />
        <Card className="space-y-2">
          <h2 className="font-bold">{ar.smart.recent}</h2>
          {commands.loading ? (
            <Spinner />
          ) : (
            commands.data.map((c) => (
              <div
                key={c.id}
                className="flex justify-between border-b border-border py-1 text-sm last:border-0"
              >
                <span>
                  {deviceById[c.deviceId]?.label ?? c.deviceId} · {ar.smart.action[c.action]}
                  <span className="text-white/40"> · {clock(toMillis(c.createdAt))}</span>
                </span>
                <span
                  className={
                    c.status === 'done'
                      ? 'text-available'
                      : c.status === 'failed'
                        ? 'text-busy'
                        : 'text-reserved'
                  }
                  title={c.error ?? undefined}
                >
                  {ar.smart.status[c.status]}
                  {c.error ? ` — ${c.error}` : ''}
                </span>
              </div>
            ))
          )}
        </Card>
      </div>
      <Card className="space-y-3">
        <h2 className="font-bold">{ar.smart.controllers}</h2>
        {devices.map((d) => (
          <ControllerRow key={d.id} device={d} />
        ))}
      </Card>
    </div>
  );
}

function Guide() {
  return (
    <>
      <Card className="space-y-2 border-primary/40 bg-primary/5">
        <h2 className="font-bold text-primary">{ar.smart.tvGuideTitle}</h2>
        <ul className="list-disc space-y-1 ps-5 text-sm text-white/80">
          {ar.smart.tvGuide.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      </Card>
      <Card className="space-y-2 border-reserved/50 bg-reserved/5">
        <h2 className="font-bold text-reserved">{ar.smart.guideTitle}</h2>
        <ul className="list-disc space-y-1 ps-5 text-sm text-white/80">
          {ar.smart.guide.map((g) => (
            <li
              key={g}
              dangerouslySetInnerHTML={{ __html: g.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') }}
            />
          ))}
        </ul>
      </Card>
    </>
  );
}

function Agents({ canPair }: { canPair: boolean }) {
  const { agents, loading } = useAgents();
  const [name, setName] = useState('');
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  return (
    <Card className="space-y-3">
      <h2 className="font-bold">{ar.smart.agents}</h2>
      {loading ? (
        <Spinner />
      ) : agents.length === 0 ? (
        <p className="text-white/50">{ar.smart.noAgents}</p>
      ) : (
        agents.map((a) => (
          <div
            key={a.id}
            className="flex items-center justify-between border-b border-border py-1 last:border-0"
          >
            <div>
              <div className="flex items-center gap-2 font-bold">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${a.isOnline ? 'bg-available' : 'bg-maintenance'}`}
                />
                {a.name} <span className="text-xs font-normal text-white/40">v{a.version}</span>
              </div>
              <div className="text-xs text-white/40">
                {ar.smart.lastSeen}:{' '}
                {a.lastHeartbeatAt ? dateTime(toMillis(a.lastHeartbeatAt)) : ar.smart.never}
              </div>
            </div>
            {canPair && (
              <Button
                variant="ghost"
                className="!min-h-9 !py-1 text-sm"
                onClick={() => setRemoving(a.id)}
              >
                {ar.smart.remove}
              </Button>
            )}
          </div>
        ))
      )}
      {canPair && (
        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="font-semibold">{ar.smart.pair}</h3>
          <div className="flex gap-2">
            <TextInput
              placeholder={ar.smart.agentName}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              busy={busy}
              disabled={name.trim().length < 2}
              onClick={async () => {
                setBusy(true);
                setCode(await attempt(() => callNow('createPairingCode', { name: name.trim() })));
                setBusy(false);
              }}
            >
              {ar.smart.generate}
            </Button>
          </div>
          {code && (
            <div className="space-y-1 rounded-xl bg-bg p-3">
              <p className="text-sm text-white/70">{ar.smart.codeHint}</p>
              <code
                className="block rounded bg-white/5 p-2 text-left font-mono text-primary"
                dir="ltr"
              >
                playdesk-agent pair {code.code}
              </code>
              <div className="timer text-center text-4xl font-extrabold tracking-[0.3em] text-primary">
                {code.code}
              </div>
              <p className="text-center text-xs text-white/40">
                {ar.smart.expires(clock(code.expiresAt))}
              </p>
            </div>
          )}
        </div>
      )}
      <Confirm
        open={removing !== null}
        title={ar.smart.remove}
        message={ar.smart.removeConfirm}
        variant="danger"
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing) await attempt(() => callNow('removeAgent', { agentId: removing }));
          setRemoving(null);
        }}
      />
    </Card>
  );
}

function ControllerRow({ device }: { device: WithId<Device> }) {
  const c = device.controller;
  const [kind, setKind] = useState<ControllerKind | ''>(c?.kind ?? '');
  const [host, setHost] = useState(c?.host ?? '');
  const [port, setPort] = useState(c?.port ? String(c.port) : '');
  const [key, setKey] = useState(c?.deviceKey ?? '');
  const [hdmi, setHdmi] = useState(c?.hdmiInput ?? 1);
  const [mode, setMode] = useState<ScreenLockMode>(c?.lockMode ?? 'logo');
  const [busy, setBusy] = useState(false);
  const tv = !!kind && isTvController(kind);
  const changed =
    (kind || null) !== (c?.kind ?? null) ||
    host !== (c?.host ?? '') ||
    port !== (c?.port ? String(c.port) : '') ||
    key !== (c?.deviceKey ?? '') ||
    (tv && (hdmi !== (c?.hdmiInput ?? 1) || mode !== (c?.lockMode ?? 'logo')));

  async function save() {
    setBusy(true);
    await attempt(
      () =>
        callNow('setDeviceController', {
          deviceId: device.id,
          controller: kind
            ? {
                kind,
                host: host.trim(),
                port: port ? Number(port) : null,
                deviceKey: tv ? null : key.trim() || null,
                hdmiInput: tv ? hdmi : null,
                lockMode: tv ? mode : 'home',
              }
            : null,
        }),
      ar.smart.saved,
    );
    setBusy(false);
  }

  const test = (action: DeviceCommandAction) =>
    attempt(() => callNow('testDevice', { deviceId: device.id, action }), ar.smart.testSent);

  return (
    <div className="space-y-2 border-b border-border pb-3 last:border-0">
      <div className="grid items-end gap-2 md:grid-cols-[120px_190px_1fr_90px_1fr]">
        <div className="pb-2 font-bold">{device.label}</div>
        <Field label={ar.smart.kind}>
          <select
            className={inputClass}
            value={kind}
            onChange={(e) => setKind(e.target.value as ControllerKind | '')}
          >
            <option value="">{ar.smart.none}</option>
            <optgroup label={ar.smart.groupTv}>
              {(['android_tv', 'samsung_tv', 'lg_tv'] as const).map((k) => (
                <option key={k} value={k}>
                  {ar.smart.kinds[k]}
                </option>
              ))}
            </optgroup>
            <optgroup label={ar.smart.groupPlug}>
              {(['tasmota', 'sonoff_diy', 'esp32'] as const).map((k) => (
                <option key={k} value={k}>
                  {ar.smart.kinds[k]}
                </option>
              ))}
            </optgroup>
          </select>
        </Field>
        <Field label={tv ? ar.smart.tvHost : ar.smart.host}>
          <TextInput
            dir="ltr"
            placeholder="192.168.1.50"
            value={host}
            disabled={!kind}
            onChange={(e) => setHost(e.target.value)}
          />
        </Field>
        <Field label={ar.smart.port}>
          <TextInput
            dir="ltr"
            inputMode="numeric"
            value={port}
            disabled={!kind}
            onChange={(e) => setPort(e.target.value)}
          />
        </Field>
        {tv ? (
          <Field label={ar.smart.hdmi}>
            <select
              className={inputClass}
              value={hdmi}
              onChange={(e) => setHdmi(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  HDMI {n}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label={ar.smart.deviceKey}>
            <TextInput
              dir="ltr"
              value={key}
              disabled={!kind || kind === 'tasmota'}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
        )}
      </div>
      {tv && (
        <div className="space-y-1">
          <div className="text-sm text-white/60">{ar.smart.lockMode}</div>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'logo', label: ar.smart.lockModes.logo },
              { value: 'home', label: ar.smart.lockModes.home },
            ]}
          />
          <p className="text-xs text-white/40">{ar.smart.lockHint[kind as 'android_tv']}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        <Button
          busy={busy}
          disabled={!changed || (!!kind && !host.trim())}
          onClick={() => void save()}
        >
          {ar.smart.save}
        </Button>
        {c && !changed && (
          <>
            <Button variant="ghost" onClick={() => void test('power_on')}>
              {tv ? ar.smart.testUnlock : ar.smart.testOn}
            </Button>
            <Button variant="ghost" onClick={() => void test('power_off')}>
              {tv ? ar.smart.testLock : ar.smart.testOff}
            </Button>
            {(!tv || kind === 'lg_tv') && (
              <Button variant="ghost" onClick={() => void test('warn')}>
                {ar.smart.testWarn}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
