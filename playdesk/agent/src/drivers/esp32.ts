import type { DeviceControllerInput as DeviceController } from '@playdesk/shared';
import { baseUrl, request } from './http';
import type { Driver } from './types';

/** فيرموير PlayDesk على ESP32: POST /power و /warn و GET /status مع هيدر X-Key */
export function esp32(c: DeviceController): Driver {
  const base = baseUrl(c.host, c.port);
  const headers = { 'Content-Type': 'application/json', 'X-Key': c.deviceKey ?? '' };
  return {
    async setPower(on) {
      await request(`${base}/power`, { method: 'POST', headers, body: JSON.stringify({ on }) });
    },
    async warn() {
      await request(`${base}/warn`, { method: 'POST', headers, body: '{}' });
    },
    async status() {
      const r = (await request(`${base}/status`, { headers })) as { on?: boolean } | null;
      return { on: typeof r?.on === 'boolean' ? r.on : null };
    },
  };
}
