import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { driverFor } from '../src/drivers';

interface Hit {
  method: string;
  url: string;
  body: string;
  key: string | undefined;
}
let server: Server;
let port = 0;
let hits: Hit[] = [];
let reply: (h: Hit) => { status: number; body: unknown } = () => ({ status: 200, body: {} });

const readBody = (req: IncomingMessage) =>
  new Promise<string>((r) => {
    let b = '';
    req.on('data', (c: Buffer) => (b += c.toString()));
    req.on('end', () => r(b));
  });

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const hit = {
      method: req.method ?? '',
      url: req.url ?? '',
      body: await readBody(req),
      key: req.headers['x-key'] as string | undefined,
    };
    hits.push(hit);
    const r = reply(hit);
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server.close());
beforeEach(() => {
  hits = [];
  reply = () => ({ status: 200, body: {} });
});

describe('Tasmota', () => {
  it('Power On/Off عبر /cm', async () => {
    reply = (h) => ({ status: 200, body: { POWER: h.url.includes('On') ? 'ON' : 'OFF' } });
    const d = driverFor({ kind: 'tasmota', host: '127.0.0.1', port, deviceKey: null });
    await d.setPower(true);
    await d.setPower(false);
    expect(hits.map((h) => decodeURIComponent(h.url))).toEqual([
      '/cm?cmnd=Power On',
      '/cm?cmnd=Power Off',
    ]);
  });
  it('يرفض لو الحالة لم تتغير', async () => {
    reply = () => ({ status: 200, body: { POWER: 'OFF' } });
    const d = driverFor({ kind: 'tasmota', host: '127.0.0.1', port, deviceKey: null });
    await expect(d.setPower(true)).rejects.toThrow('OFF');
  });
});

describe('Sonoff DIY', () => {
  it('POST /zeroconf/switch بالـ deviceid', async () => {
    reply = () => ({ status: 200, body: { error: 0 } });
    const d = driverFor({ kind: 'sonoff_diy', host: '127.0.0.1', port, deviceKey: '1000abc' });
    await d.setPower(false);
    expect(hits[0]).toMatchObject({ method: 'POST', url: '/zeroconf/switch' });
    expect(JSON.parse(hits[0]?.body ?? '')).toEqual({
      deviceid: '1000abc',
      data: { switch: 'off' },
    });
  });
  it('خطأ من الجهاز', async () => {
    reply = () => ({ status: 200, body: { error: 400 } });
    const d = driverFor({ kind: 'sonoff_diy', host: '127.0.0.1', port, deviceKey: null });
    await expect(d.setPower(true)).rejects.toThrow('400');
  });
});

describe('ESP32', () => {
  it('POST /power و /warn مع X-Key، و401 = مفتاح خطأ', async () => {
    reply = (h) =>
      h.key === 'secret' ? { status: 200, body: { on: true } } : { status: 401, body: {} };
    const d = driverFor({ kind: 'esp32', host: '127.0.0.1', port, deviceKey: 'secret' });
    await d.setPower(true);
    await d.warn();
    expect(await d.status()).toEqual({ on: true });
    expect(hits.map((h) => `${h.method} ${h.url}`)).toEqual([
      'POST /power',
      'POST /warn',
      'GET /status',
    ]);
    expect(JSON.parse(hits[0]?.body ?? '')).toEqual({ on: true });
    const bad = driverFor({ kind: 'esp32', host: '127.0.0.1', port, deviceKey: 'x' });
    await expect(bad.setPower(false)).rejects.toThrow('X-Key');
  });
  it('جهاز غير موجود ← رسالة واضحة', async () => {
    const d = driverFor({ kind: 'esp32', host: '127.0.0.1', port: 1, deviceKey: null });
    await expect(d.setPower(true)).rejects.toThrow('تعذر الاتصال');
  });
});
