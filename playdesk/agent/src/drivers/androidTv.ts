import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import type { TvContext } from './tvContext';
import { DriverError, type Driver } from './types';

const ADB_TIMEOUT_MS = 8_000;

/**
 * أندرويد تي في / جوجل تي في عبر ADB على الشبكة (منفذ 5555).
 * يتطلب تفعيل «تصحيح الأخطاء عبر الشبكة» في خيارات المطوّر، والموافقة على الطلب أول مرة على الشاشة.
 * قفل: يفتح صفحة الشعار في متصفح الشاشة (أو الواجهة الرئيسية). فتح: يرجع لمدخل HDMI.
 */
export function androidTv(c: DeviceController, ctx: TvContext): Driver {
  const target = c.host.includes(':') ? c.host : `${c.host}:${c.port ?? 5555}`;
  const adb = (args: string[]) => ctx.exec(ctx.adbPath, args, ADB_TIMEOUT_MS);

  async function connect() {
    let out: string;
    try {
      out = await adb(['connect', target]);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      throw new DriverError(
        code === 'ENOENT'
          ? 'برنامج adb غير مثبت على جهاز الوكيل — راجع دليل التثبيت'
          : `تعذر تشغيل adb: ${(e as Error).message}`,
      );
    }
    if (/unauthorized|failed to authenticate/i.test(out)) {
      throw new DriverError('وافق على «السماح بتصحيح الأخطاء» على شاشة التلفزيون ثم أعد المحاولة');
    }
    if (!/connected to|already connected/i.test(out)) {
      throw new DriverError(`تعذر الاتصال بالشاشة ${target}: ${out.trim().slice(0, 120)}`);
    }
  }

  async function shell(cmd: string): Promise<string> {
    await connect();
    const out = await adb(['-s', target, 'shell', cmd]);
    if (/unauthorized|device offline|not found/i.test(out) && !/Activity/.test(out)) {
      throw new DriverError(`الشاشة لم تقبل الأمر: ${out.trim().slice(0, 120)}`);
    }
    return out;
  }

  const home = () => shell('input keyevent KEYCODE_HOME');

  return {
    async setPower(on) {
      if (on) {
        if (!c.hdmiInput) throw new DriverError('حدّد رقم مدخل HDMI للبلايستيشن في إعدادات الجهاز');
        await shell(
          `input keyevent KEYCODE_WAKEUP && input keyevent KEYCODE_TV_INPUT_HDMI_${c.hdmiInput}`,
        );
        return;
      }
      if ((c.lockMode ?? 'home') === 'logo') {
        const out = await shell(
          `am start -a android.intent.action.VIEW -d '${ctx.lockUrl().replace(/'/g, '')}'`,
        );
        if (/Error|unable to resolve/i.test(out)) {
          ctx.warn(`${target}: لا يوجد متصفح على الشاشة لعرض الشعار — تم الرجوع للواجهة الرئيسية`);
          await home();
        }
        return;
      }
      await home();
    },
    async warn() {
      // التنبيه يظهر للكاشير في التطبيق
    },
    async status() {
      const out = await shell('dumpsys power | grep -m1 mWakefulness=');
      const m = /mWakefulness=(\w+)/.exec(out);
      return { on: m ? m[1] === 'Awake' : null };
    },
  };
}
