import { createServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { printRaster, sendRaw } from '../src/printer';

let port = 0;
const received: Buffer[] = [];
const server = createServer((sock) => {
  const chunks: Buffer[] = [];
  sock.on('data', (c) => chunks.push(c));
  sock.on('end', () => received.push(Buffer.concat(chunks)));
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('الطابعة الحرارية', () => {
  it('يرسل أوامر ESC/POS كاملة للطابعة', async () => {
    const raster = Buffer.alloc(2 * 3, 0xff).toString('base64'); // 16×3
    await printRaster('127.0.0.1', port, raster, 16, 3);
    await new Promise((r) => setTimeout(r, 50));
    const out = received.at(-1)!;
    expect([...out.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...out.subarray(2, 10)]).toEqual([0x1d, 0x76, 0x30, 0, 2, 0, 3, 0]);
    expect([...out.subarray(out.length - 4)]).toEqual([0x1d, 0x56, 0x42, 0]);
  });

  it('رسالة عربية واضحة عند رفض الاتصال', async () => {
    await expect(sendRaw('127.0.0.1', 1, new Uint8Array([1]), 2000)).rejects.toThrow(/الطابعة/);
  });
});
