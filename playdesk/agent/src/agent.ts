import {
  AGENT_HEARTBEAT_MS,
  COMMAND_STALE_MS,
  deviceCommandSchema,
  deviceSchema,
  printJobSchema,
  sessionSchema,
  tables,
  tenantSchema,
  toMillis,
  toTimeline,
  type Device,
  type DeviceCommand,
  type DeviceCommandAction,
  type PrintJob,
  type TenantSettings,
} from '@playdesk/shared';
import type { ZodType, ZodTypeDef } from 'zod';
import type { AgentConfig } from './config';
import { camelRow, connect, signInAgent, type Cloud } from './cloud';
import { driverFor, fileTokenStore, type TvContext } from './drivers';
import { defaultTvContext } from './drivers/tvContext';
import { LockPage, lanAddress } from './lockPage';
import { tvTokensPath } from './config';
import { execute } from './executor';
import { log } from './log';
import { OfflineGuard } from './offline';
import { printRaster } from './printer';

export const AGENT_VERSION = '1.0.0';
const LOCAL_TICK_MS = 10_000;
const OFFLINE_AFTER_MS = 60_000;

/** تشغيل الوكيل: الاستماع للأوامر، النبض، والفحص المحلي كل 10 ثوانٍ. */
export async function runAgent(cfg: AgentConfig): Promise<() => Promise<void>> {
  if (!cfg.agent) throw new Error('الوكيل غير مقترن بعد. شغّل: playdesk-agent pair <الكود>');
  const { tenantId, agentId } = cfg.agent;
  const cloud = connect(cfg);
  await signInAgent(cloud, cfg);
  log.info(`متصل بالمحل ${tenantId} كوكيل ${agentId}`);

  const lockPage = new LockPage(cfg.tv.lockPort, cfg.tv.lanHost ?? lanAddress());
  await lockPage.start();
  const tv: TvContext = {
    ...defaultTvContext(),
    lockUrl: () => lockPage.url(),
    tokens: fileTokenStore(tvTokensPath()),
    adbPath: cfg.tv.adbPath,
    warn: (m) => log.error(m),
  };

  const devices = new Map<string, Device>();
  const guard = new OfflineGuard();
  const inFlight = new Set<string>();
  let printer: TenantSettings['printer'] = null;
  let lastServerOk = Date.now();
  const online = () => Date.now() - lastServerOk < OFFLINE_AFTER_MS;

  async function runAction(deviceId: string, action: DeviceCommandAction) {
    const device = devices.get(deviceId);
    if (!device?.controller)
      return { ok: false, attempts: 0, error: 'لم يُضبط جهاز تحكم لهذا الجهاز' };
    const r = await execute(driverFor(device.controller, tv), action);
    (r.ok ? log.info : log.error)(`${device.label}: ${action} ${r.ok ? '✓' : `فشل — ${r.error}`}`);
    return r;
  }

  /** يحجز الأمر لهذا الوكيل ذريًا (لو أكثر من وكيل في نفس المحل): pending وغير محجوز لغيره. */
  async function claim(table: string, id: string): Promise<boolean> {
    const { data, error } = await cloud
      .from(table)
      .update({ agent_id: agentId })
      .eq('id', id)
      .eq('status', 'pending')
      .or(`agent_id.is.null,agent_id.eq.${agentId}`)
      .select('id');
    if (error) throw new Error(error.message);
    return (data ?? []).length === 1;
  }

  async function finish(table: string, id: string, patch: Record<string, unknown>) {
    const { error } = await cloud
      .from(table)
      // executed_at يُستبدل بوقت السيرفر داخل القاعدة (trigger)
      .update({ ...patch, executed_at: new Date().toISOString(), agent_id: agentId })
      .eq('id', id);
    if (error) throw new Error(error.message);
  }

  async function handleCommand(id: string, cmd: DeviceCommand) {
    if (inFlight.has(id)) return;
    inFlight.add(id);
    try {
      if (cmd.agentId && cmd.agentId !== agentId) return;
      if (!(await claim(tables.deviceCommands, id))) return;
      const age = Date.now() - toMillis(cmd.createdAt);
      if (age > COMMAND_STALE_MS && cmd.action !== 'power_off') {
        await finish(tables.deviceCommands, id, {
          status: 'failed',
          error: 'أمر قديم تم تجاهله (وصل بعد عودة الاتصال)',
        });
        return;
      }
      const r = await runAction(cmd.deviceId, cmd.action);
      guard.markHandled(cmd.sessionId, cmd.action);
      await finish(tables.deviceCommands, id, {
        status: r.ok ? 'done' : 'failed',
        error: r.error,
        attempts: r.attempts,
      });
    } catch (e) {
      log.error('تعذر معالجة الأمر', id, (e as Error).message);
    } finally {
      inFlight.delete(id);
    }
  }

  async function handlePrint(id: string, job: PrintJob) {
    if (inFlight.has(id)) return;
    inFlight.add(id);
    try {
      if (job.agentId && job.agentId !== agentId) return;
      if (!(await claim(tables.printJobs, id))) return;
      let error: string | null = null;
      if (!printer) error = 'لم تُضبط الطابعة في الإعدادات';
      else if (Date.now() - toMillis(job.createdAt) > COMMAND_STALE_MS)
        error = 'أمر طباعة قديم تم تجاهله';
      else {
        try {
          await printRaster(printer.host, printer.port, job.raster, job.widthPx, job.heightPx);
        } catch (e) {
          error = (e as Error).message;
        }
      }
      (error ? log.error : log.info)(`طباعة فاتورة: ${error ?? '✓'}`);
      await finish(tables.printJobs, id, { status: error ? 'failed' : 'done', error });
    } catch (e) {
      log.error('تعذر معالجة أمر الطباعة', id, (e as Error).message);
    } finally {
      inFlight.delete(id);
    }
  }

  const stops: Array<() => void> = [
    live(
      cloud,
      tables.devices,
      tenantId,
      (q) => q,
      deviceSchema,
      (rows) => {
        lastServerOk = Date.now();
        devices.clear();
        for (const r of rows) devices.set(r.id, r.data);
      },
    ),
    live(
      cloud,
      tables.tenants,
      tenantId,
      (q) => q,
      tenantSchema,
      (rows) => {
        const t = rows[0]?.data;
        if (t) {
          guard.warningMinutes = t.settings.warningBeforeEndMinutes;
          printer = t.settings.printer;
          void lockPage.setBrand({ name: t.name, logoUrl: t.logoUrl });
        }
      },
    ),
    live(
      cloud,
      tables.deviceCommands,
      tenantId,
      (q) => q.eq('status', 'pending').order('created_at'),
      deviceCommandSchema,
      (rows) => {
        lastServerOk = Date.now();
        for (const r of rows) void handleCommand(r.id, r.data);
      },
    ),
    live(
      cloud,
      tables.printJobs,
      tenantId,
      (q) => q.eq('status', 'pending').order('created_at'),
      printJobSchema,
      (rows) => {
        for (const r of rows) void handlePrint(r.id, r.data);
      },
    ),
    live(
      cloud,
      tables.sessions,
      tenantId,
      (q) => q.eq('mode', 'fixed').eq('status', 'running'),
      sessionSchema,
      (rows) =>
        guard.setSessions(
          rows.map(({ id, data }) => ({
            ...toTimeline(data),
            id,
            deviceId: data.deviceId,
            warnSentAt: data.warnSentAt,
            powerOffSentAt: data.powerOffSentAt,
          })),
        ),
    ),
  ];

  async function heartbeat(isOnline = true) {
    // last_heartbeat_at يُستبدل بوقت السيرفر داخل القاعدة (trigger)
    const write = cloud
      .from(tables.agents)
      .update({
        last_heartbeat_at: new Date().toISOString(),
        online: isOnline,
        version: AGENT_VERSION,
      })
      .eq('id', agentId)
      .select('id');
    const ok = await Promise.race([
      Promise.resolve(write).then((r) => !r.error && (r.data ?? []).length === 1),
      new Promise<boolean>((r) => setTimeout(() => r(false), 10_000)),
    ]).catch(() => false);
    if (ok) lastServerOk = Date.now();
    else if (!online()) log.warn('لا يوجد اتصال بالسحابة — وضع عدم الاتصال يعمل');
  }
  void heartbeat();
  const hb = setInterval(() => void heartbeat(), AGENT_HEARTBEAT_MS);

  const tick = setInterval(() => {
    for (const a of guard.tick(Date.now(), online())) {
      log.info(`فحص محلي: ${a.action} للجلسة ${a.sessionId}${online() ? '' : ' (بدون نت)'}`);
      void runAction(a.deviceId, a.action);
    }
  }, LOCAL_TICK_MS);

  return async () => {
    clearInterval(hb);
    clearInterval(tick);
    stops.forEach((s) => s());
    lockPage.stop();
    await Promise.race([heartbeat(false), new Promise((r) => setTimeout(r, 3_000))]);
    await cloud.removeAllChannels();
    await cloud.auth.signOut();
  };
}

type Builder = ReturnType<ReturnType<Cloud['from']>['select']>;
const REFRESH_MS = 30_000;
let channelSeq = 0;

/**
 * استعلام حي لبيانات المحل: جلب أولي، ثم إعادة الجلب عند أي تغيير يصل عبر Realtime،
 * وإعادة جلب دورية كل 30 ثانية (احتياطًا لو فات حدث أثناء انقطاع النت).
 */
function live<T>(
  cloud: Cloud,
  table: string,
  tenantId: string,
  build: (q: Builder) => Builder,
  schema: ZodType<T, ZodTypeDef, unknown>,
  onRows: (rows: Array<{ id: string; data: T }>) => void,
): () => void {
  const key = table === tables.tenants ? 'id' : 'tenant_id';
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function load() {
    const { data, error } = await build(cloud.from(table).select('*').eq(key, tenantId));
    if (stopped) return;
    if (error) {
      log.error(`قراءة ${table}`, error.message);
      return;
    }
    const out: Array<{ id: string; data: T }> = [];
    for (const raw of (data ?? []) as unknown as Record<string, unknown>[]) {
      const row = camelRow(raw);
      const p = schema.safeParse(row);
      if (p.success) out.push({ id: String(row.id), data: p.data });
    }
    onRows(out);
  }
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void load().catch(() => undefined), 200);
  };

  void load().catch((e: unknown) => log.error(`قراءة ${table}`, (e as Error).message));
  const channel = cloud
    .channel(`agent-${table}-${++channelSeq}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table, filter: `${key}=eq.${tenantId}` },
      schedule,
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') schedule(); // بعد إعادة الاتصال: لا يفوتنا شيء
    });
  const poll = setInterval(schedule, REFRESH_MS);

  return () => {
    stopped = true;
    clearInterval(poll);
    if (timer) clearTimeout(timer);
    void cloud.removeChannel(channel);
  };
}
