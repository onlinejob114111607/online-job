import { controllerKindSchema, type ControllerKind } from '@playdesk/shared';
import { loadConfig, saveConfig, configPath, tvTokensPath } from './config';
import { callable, connect, signInAgent } from './cloud';
import { AGENT_VERSION, runAgent } from './agent';
import { driverFor, fileTokenStore } from './drivers';
import { defaultTvContext } from './drivers/tvContext';
import { LockPage, lanAddress } from './lockPage';
import { execute } from './executor';
import { log } from './log';

const HELP = `PlayDesk Agent ${AGENT_VERSION} — الوكيل المحلي للتحكم بالشاشات

الاستخدام:
  playdesk-agent pair <كود-6-أرقام>     ربط الوكيل بالمحل (الكود من الإعدادات ← التحكم الذكي)
  playdesk-agent run                     تشغيل الوكيل (خدمة دائمة)
  playdesk-agent test <kind> <host> <on|off|warn|status> [--port N] [--key K]
                     [--hdmi 1-4] [--mode logo|home]
                                         اختبار فيشة أو شاشة سمارت على الشبكة المحلية مباشرة
                                         kind: tasmota | sonoff_diy | esp32 | android_tv | samsung_tv | lg_tv
                                         (الشاشات: on = رجوع لمدخل HDMI، off = الشعار/الواجهة الرئيسية)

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
      const kinds = controllerKindSchema.options;
      if (!kind || !kinds.includes(kind as ControllerKind) || !host || !action) {
        console.log(HELP);
        return 1;
      }
      const port = flag(args, 'port');
      const hdmi = flag(args, 'hdmi');
      const cfg = loadConfig();
      const page = new LockPage(cfg.tv.lockPort, cfg.tv.lanHost ?? lanAddress());
      await page.start();
      const driver = driverFor(
        {
          kind: kind as ControllerKind,
          host,
          port: port ? Number(port) : null,
          deviceKey: flag(args, 'key'),
          hdmiInput: hdmi ? Number(hdmi) : null,
          lockMode: flag(args, 'mode') === 'logo' ? 'logo' : 'home',
        },
        {
          ...defaultTvContext(),
          lockUrl: () => page.url(),
          tokens: fileTokenStore(tvTokensPath()),
          adbPath: cfg.tv.adbPath,
          warn: (m) => log.error(m),
        },
      );
      if (flag(args, 'mode') === 'logo' && action === 'off') {
        log.info(`صفحة الشعار: ${page.url()} — اتركها مفتوحة دقيقة ثم Ctrl+C`);
      }
      if (action === 'status') {
        log.info('الحالة:', await driver.status());
        page.stop();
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
      // صفحة الشعار يخدمها هذا البرنامج: نبقيه دقيقة ليتمكن التلفزيون من فتحها
      if (r.ok && a === 'power_off' && flag(args, 'mode') === 'logo') {
        await new Promise((res) => setTimeout(res, 60_000));
      }
      page.stop();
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
