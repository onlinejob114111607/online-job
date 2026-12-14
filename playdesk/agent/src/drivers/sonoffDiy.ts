import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import { baseUrl, request } from './http';
import { DriverError, type Driver } from './types';

/** Sonoff DIY Mode (R3): POST :8081/zeroconf/switch */
export function sonoffDiy(c: DeviceController): Driver {
  const base = baseUrl(c.host, c.port, 8081);
  const post = async (path: string, data: Record<string, unknown>) => {
    const r = (await request(`${base}/zeroconf/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceid: c.deviceKey ?? '', data }),
    })) as { error?: number; data?: { switch?: string } } | null;
    if (r && typeof r.error === 'number' && r.error !== 0) {
      throw new DriverError(`Sonoff رد بالخطأ ${r.error}`);
    }
    return r;
  };
  return {
    async setPower(on) {
      await post('switch', { switch: on ? 'on' : 'off' });
    },
    async warn() {
      // لا يوجد بازر في Sonoff DIY — التنبيه يظهر للكاشير في التطبيق
    },
    async status() {
      const r = await post('info', {});
      const s = r?.data?.switch;
      return { on: s ? s === 'on' : null };
    },
  };
}
