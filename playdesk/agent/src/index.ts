import type { ControllerKind } from '@playdesk/shared';
import { loadConfig, saveConfig, configPath } from './config';
import { callable, connect, signInAgent } from './cloud';
import { AGENT_VERSION, runAgent } from './agent';
import { driverFor } from './drivers';
import { execute } from './executor';
import { log } from './log';

const HELP = `PlayDesk Agent ${AGENT_VERSION} — الوكيل المحلي للتحكم بالشاشات

الاستخدام:
  playdesk-agent pair <كود-6-أرقام>     ربط الوكيل بالمحل (الكود من الإعدادات ← التحكم الذكي)
  playdesk-agent run                     تشغيل الوكيل (خدمة دائمة)
  playdesk-agent test <kind> <host> <on|off|warn|status> [--port N] [--key K]
                                         اختبار فيشة على الشبكة المحلية مباشرة
                                         kind: tasmota | sonoff_diy | esp32

ملف الإعداد: ${configPath()}  (أو PLAYDESK_AGENT_CONFIG)
⚠️ القطع عن فيشة الشاشة فقط — لا توصّل جهاز البلايستيشن نفسه بالريليه.`;

function flag(args: string[], name: string): string | null {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? null) : null;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case 'pair': {
      const code = args[0];
      if (!code || !/^\d{6}$/.test(code)) {
        log.error('اكتب كود الاقتران المكوّن من 6 أرقام');
        return 1;
      }
      const cfg = loadConfig();
      const r = await callable(cfg, 'pairAgent', { code, version: AGENT_VERSION });
      const next = {
        ...cfg,
        agent: { tenantId: r.tenantId, agentId: r.agentId, email: r.email, password: r.password },
      };
      saveConfig(next);
      // تأكيد أن الحساب يعمل قبل إبلاغ المستخدم بالنجاح
      await signInAgent(connect(next), next);
      log.info(`تم الربط ✓ (وكيل ${r.agentId}). شغّل الآن: playdesk-agent run`);
      return 0;
    }
    case 'run': {
      const stop = await runAgent(loadConfig());
      const shutdown = async () => {
        log.info('إيقاف الوكيل…');
        await stop();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
      return -1; // يبقى يعمل
    }
    case 'test': {
      const [kind, host, action] = args;
      const kinds: ControllerKind[] = ['tasmota', 'sonoff_diy', 'esp32'];
      if (!kind || !kinds.includes(kind as ControllerKind) || !host || !action) {
        console.log(HELP);
        return 1;
      }
      const port = flag(args, 'port');
      const driver = driverFor({
        kind: kind as ControllerKind,
        host,
        port: port ? Number(port) : null,
        deviceKey: flag(args, 'key'),
      });
      if (action === 'status') {
        log.info('الحالة:', await driver.status());
        return 0;
      }
      const map = { on: 'power_on', off: 'power_off', warn: 'warn' } as const;
      const a = map[action as keyof typeof map];
      if (!a) {
        console.log(HELP);
        return 1;
      }
      const r = await execute(driver, a);
      (r.ok ? log.info : log.error)(r.ok ? `تم ✓ (${r.attempts} محاولة)` : `فشل: ${r.error}`);
      return r.ok ? 0 : 2;
    }
    default:
      console.log(HELP);
      return cmd ? 1 : 0;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e: unknown) => {
    log.error((e as Error).message);
    process.exit(1);
  },
);
