import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import type { TvContext } from './tvContext';
import { DriverError, type Driver } from './types';
import { WsClient } from './wsClient';

const APP_NAME = Buffer.from('PlayDesk').toString('base64');

/**
 * سامسونج سمارت (Tizen 2016+) عبر WebSocket على المنفذ 8002.
 * أول مرة تظهر رسالة «السماح» على الشاشة — بعد الموافقة تُحفظ مفتاح الاقتران على جهاز الوكيل.
 */
export function samsungTv(c: DeviceController, ctx: TvContext): Driver {
  const port = c.port ?? 8002;
  const key = `${c.host}:${port}`;

  async function session<T>(fn: (ws: WsClient) => Promise<T>): Promise<T> {
    const token = ctx.tokens.get(key);
    const scheme = port === 8001 || ctx.plainWs ? 'ws' : 'wss';
    const url =
      `${scheme}://${c.host}:${port}/api/v2/channels/samsung.remote.control?name=${APP_NAME}` +
      (token ? `&token=${encodeURIComponent(token)}` : '');
    const ws = await WsClient.open(url, 5_000);
    try {
      const m = await ws.waitFor(
        (x) => x.event === 'ms.channel.connect' || x.event === 'ms.channel.unauthorized',
        token ? 8_000 : ctx.pairTimeoutMs,
        'لم يتم السماح على الشاشة — اضغط «سماح» على التلفزيون ثم أعد المحاولة',
      );
      if (m.event === 'ms.channel.unauthorized') {
        throw new DriverError(
          'الشاشة رفضت الاتصال — اسمح لـ PlayDesk من إعدادات التلفزيون (الأجهزة المتصلة)',
        );
      }
      const t = (m.data as { token?: string } | undefined)?.token;
      if (t) ctx.tokens.set(key, t);
      const r = await fn(ws);
      await new Promise((res) => setTimeout(res, 300)); // مهلة قصيرة ليصل الأمر قبل الإغلاق
      return r;
    } finally {
      ws.close();
    }
  }

  const sendKey = (ws: WsClient, k: string) =>
    ws.send({
      method: 'ms.remote.control',
      params: { Cmd: 'Click', DataOfCmd: k, Option: 'false', TypeOfRemote: 'SendRemoteKey' },
    });

  return {
    async setPower(on) {
      await session(async (ws) => {
        if (on) {
          sendKey(ws, c.hdmiInput ? `KEY_HDMI${c.hdmiInput}` : 'KEY_HDMI');
        } else if ((c.lockMode ?? 'home') === 'logo') {
          ws.send({
            method: 'ms.channel.emit',
            params: {
              event: 'ed.apps.launch',
              to: 'host',
              data: {
                appId: 'org.tizen.browser',
                action_type: 'NATIVE_LAUNCH',
                metaTag: ctx.lockUrl(),
              },
            },
          });
        } else {
          sendKey(ws, 'KEY_HOME');
        }
      });
    },
    async warn() {
      // لا توجد رسائل منبثقة في واجهة سامسونج — التنبيه يظهر للكاشير
    },
    async status() {
      await session(async () => undefined);
      return { on: true };
    },
  };
}
