import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import type { TvContext } from './tvContext';
import { DriverError, type Driver } from './types';
import { WsClient } from './wsClient';

const PERMISSIONS = [
  'LAUNCH',
  'LAUNCH_WEBAPP',
  'APP_TO_APP',
  'CONTROL_AUDIO',
  'CONTROL_DISPLAY',
  'CONTROL_INPUT_TV',
  'CONTROL_POWER',
  'READ_APP_STATUS',
  'READ_INPUT_DEVICE_LIST',
  'READ_POWER_STATE',
  'READ_RUNNING_APPS',
  'WRITE_NOTIFICATION_TOAST',
];

/**
 * LG سمارت (webOS) عبر SSAP على WebSocket (3001 مشفر، أو 3000 للموديلات القديمة).
 * أول مرة تظهر رسالة موافقة على الشاشة، ثم يُحفظ مفتاح العميل على جهاز الوكيل.
 */
export function lgTv(c: DeviceController, ctx: TvContext): Driver {
  const port = c.port ?? 3001;
  const key = `${c.host}:${port}`;
  let seq = 0;

  async function session<T>(
    fn: (req: (uri: string, payload?: object) => Promise<unknown>) => Promise<T>,
  ) {
    const scheme = port === 3000 || ctx.plainWs ? 'ws' : 'wss';
    const ws = await WsClient.open(`${scheme}://${c.host}:${port}`, 5_000);
    try {
      const clientKey = ctx.tokens.get(key);
      ws.send({
        type: 'register',
        id: 'register_0',
        payload: {
          forcePairing: false,
          pairingType: 'PROMPT',
          ...(clientKey ? { 'client-key': clientKey } : {}),
          manifest: { manifestVersion: 1, appVersion: '1.0', permissions: PERMISSIONS },
        },
      });
      const reg = await ws.waitFor(
        (m) => m.id === 'register_0' && (m.type === 'registered' || m.type === 'error'),
        clientKey ? 8_000 : ctx.pairTimeoutMs,
        'لم تتم الموافقة على الشاشة — اضغط «قبول» على التلفزيون ثم أعد المحاولة',
      );
      if (reg.type === 'error')
        throw new DriverError(`الشاشة رفضت الاقتران: ${String(reg.error ?? '')}`);
      const k = (reg.payload as { 'client-key'?: string } | undefined)?.['client-key'];
      if (k) ctx.tokens.set(key, k);

      const req = async (uri: string, payload: object = {}) => {
        const id = `req_${++seq}`;
        ws.send({ type: 'request', id, uri, payload });
        const r = await ws.waitFor((m) => m.id === id, 8_000, 'الشاشة لم ترد على الأمر');
        const p = r.payload as { returnValue?: boolean; errorText?: string } | undefined;
        if (r.type === 'error' || p?.returnValue === false) {
          throw new DriverError(`الشاشة رفضت الأمر: ${p?.errorText ?? String(r.error ?? uri)}`);
        }
        return p;
      };
      return await fn(req);
    } finally {
      ws.close();
    }
  }

  return {
    async setPower(on) {
      await session(async (req) => {
        if (on) {
          if (!c.hdmiInput)
            throw new DriverError('حدّد رقم مدخل HDMI للبلايستيشن في إعدادات الجهاز');
          await req('ssap://tv/switchInput', { inputId: `HDMI_${c.hdmiInput}` });
        } else if ((c.lockMode ?? 'home') === 'logo') {
          await req('ssap://system.launcher/open', { target: ctx.lockUrl() });
        } else {
          await req('ssap://system.launcher/launch', { id: 'com.webos.app.home' });
        }
      });
    },
    async warn() {
      await session((req) =>
        req('ssap://system.notifications/createToast', { message: '⏰ الوقت قرب يخلص' }),
      );
    },
    async status() {
      const p = (await session((req) =>
        req('ssap://com.webos.service.tvpower/power/getPowerState'),
      )) as { state?: string } | undefined;
      return { on: p?.state ? p.state === 'Active' : null };
    },
  };
}
