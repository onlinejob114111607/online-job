import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import { baseUrl, request } from './http';
import { DriverError, type Driver } from './types';

/** Tasmota: GET /cm?cmnd=Power%20On|Off */
export function tasmota(c: DeviceController): Driver {
  const base = baseUrl(c.host, c.port);
  const cmnd = async (command: string) => request(`${base}/cm?cmnd=${encodeURIComponent(command)}`);
  return {
    async setPower(on) {
      const r = (await cmnd(on ? 'Power On' : 'Power Off')) as { POWER?: string } | null;
      if (r?.POWER && r.POWER !== (on ? 'ON' : 'OFF')) {
        throw new DriverError(`Tasmota أبلغ بحالة ${r.POWER}`);
      }
    },
    async warn() {
      // يعمل إن كان بالفيشة بازر؛ وإلا يتجاهله Tasmota بلا ضرر (لا نطفئ الشاشة للتنبيه)
      await cmnd('Buzzer 3,2');
    },
    async status() {
      const r = (await cmnd('Power')) as { POWER?: string } | null;
      return { on: r?.POWER ? r.POWER === 'ON' : null };
    },
  };
}
