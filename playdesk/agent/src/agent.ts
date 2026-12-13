import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentSnapshot,
} from 'firebase/firestore';
import {
  AGENT_HEARTBEAT_MS,
  COMMAND_STALE_MS,
  deviceCommandSchema,
  deviceSchema,
  paths,
  printJobSchema,
  type TenantSettings,
  sessionSchema,
  tenantSchema,
  toMillis,
  toTimeline,
  type Device,
  type DeviceCommandAction,
} from '@playdesk/shared';
import type { AgentConfig } from './config';
import { connect, signInAgent } from './cloud';
import { driverFor } from './drivers';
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
    const r = await execute(driverFor(device.controller), action);
    (r.ok ? log.info : log.error)(`${device.label}: ${action} ${r.ok ? '✓' : `فشل — ${r.error}`}`);
    return r;
  }

  async function handleCommand(snap: DocumentSnapshot) {
    if (inFlight.has(snap.id)) return;
    inFlight.add(snap.id);
    try {
      // حجز الأمر (لو أكثر من وكيل في نفس المحل)
      const claimed = await runTransaction(cloud.db, async (tx) => {
        const fresh = await tx.get(snap.ref);
        const c = deviceCommandSchema.safeParse(fresh.data());
        if (!c.success || c.data.status !== 'pending') return null;
        if (c.data.agentId && c.data.agentId !== agentId) return null;
        tx.update(snap.ref, { agentId });
        return c.data;
      });
      if (!claimed) return;
      const age = Date.now() - toMillis(claimed.createdAt);
      if (age > COMMAND_STALE_MS && claimed.action !== 'power_off') {
        await updateDoc(snap.ref, {
          status: 'failed',
          error: 'أمر قديم تم تجاهله (وصل بعد عودة الاتصال)',
          executedAt: serverTimestamp(),
          agentId,
        });
        return;
      }
      const r = await runAction(claimed.deviceId, claimed.action);
      guard.markHandled(claimed.sessionId, claimed.action);
      await updateDoc(snap.ref, {
        status: r.ok ? 'done' : 'failed',
        error: r.error,
        attempts: r.attempts,
        executedAt: serverTimestamp(),
        agentId,
      });
    } catch (e) {
      log.error('تعذر معالجة الأمر', snap.id, (e as Error).message);
    } finally {
      inFlight.delete(snap.id);
    }
  }

  async function handlePrint(snap: DocumentSnapshot) {
    if (inFlight.has(snap.id)) return;
    inFlight.add(snap.id);
    try {
      const job = await runTransaction(cloud.db, async (tx) => {
        const fresh = await tx.get(snap.ref);
        const j = printJobSchema.safeParse(fresh.data());
        if (!j.success || j.data.status !== 'pending') return null;
        if (j.data.agentId && j.data.agentId !== agentId) return null;
        tx.update(snap.ref, { agentId });
        return j.data;
      });
      if (!job) return;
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
      await updateDoc(snap.ref, {
        status: error ? 'failed' : 'done',
        error,
        executedAt: serverTimestamp(),
        agentId,
      });
    } catch (e) {
      log.error('تعذر معالجة أمر الطباعة', snap.id, (e as Error).message);
    } finally {
      inFlight.delete(snap.id);
    }
  }

  const unsubs: Array<() => void> = [];
  unsubs.push(
    onSnapshot(collection(cloud.db, paths.devices(tenantId)), (s) => {
      devices.clear();
      for (const d of s.docs) {
        const p = deviceSchema.safeParse(d.data());
        if (p.success) devices.set(d.id, p.data);
      }
    }),
    onSnapshot(doc(cloud.db, paths.tenant(tenantId)), (s) => {
      const t = tenantSchema.safeParse(s.data());
      if (t.success) {
        guard.warningMinutes = t.data.settings.warningBeforeEndMinutes;
        printer = t.data.settings.printer;
      }
    }),
    onSnapshot(
      query(
        collection(cloud.db, paths.deviceCommands(tenantId)),
        where('status', '==', 'pending'),
        orderBy('createdAt'),
      ),
      (s) => {
        if (!s.metadata.fromCache) lastServerOk = Date.now();
        for (const ch of s.docChanges()) if (ch.type === 'added') void handleCommand(ch.doc);
      },
      (e) => log.error('مستمع الأوامر', e.message),
    ),
    onSnapshot(
      query(
        collection(cloud.db, paths.printJobs(tenantId)),
        where('status', '==', 'pending'),
        orderBy('createdAt'),
      ),
      (s) => {
        for (const ch of s.docChanges()) if (ch.type === 'added') void handlePrint(ch.doc);
      },
      (e) => log.error('مستمع الطباعة', e.message),
    ),
    onSnapshot(
      query(
        collection(cloud.db, paths.sessions(tenantId)),
        where('mode', '==', 'fixed'),
        where('status', '==', 'running'),
      ),
      (s) => {
        const list = [];
        for (const d of s.docs) {
          const p = sessionSchema.safeParse(d.data());
          if (!p.success) continue;
          list.push({
            ...toTimeline(p.data),
            id: d.id,
            deviceId: p.data.deviceId,
            warnSentAt: p.data.warnSentAt,
            powerOffSentAt: p.data.powerOffSentAt,
          });
        }
        guard.setSessions(list);
      },
      (e) => log.error('مستمع الجلسات', e.message),
    ),
  );

  async function heartbeat(isOnline = true) {
    const write = updateDoc(doc(cloud.db, paths.agents(tenantId), agentId), {
      lastHeartbeatAt: serverTimestamp(),
      online: isOnline,
      version: AGENT_VERSION,
    });
    const ok = await Promise.race([
      write.then(() => true),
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
    unsubs.forEach((u) => u());
    await Promise.race([heartbeat(false), new Promise((r) => setTimeout(r, 3_000))]);
  };
}
