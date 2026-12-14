import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { driverFor } from '../src/drivers';
import { memoryTokenStore, type TvContext } from '../src/drivers/tvContext';
import { LockPage, lockHtml } from '../src/lockPage';

const LOCK = 'http://192.168.1.10:8787/lock';

function ctx(extra: Partial<TvContext> = {}): TvContext {
  return {
    lockUrl: () => LOCK,
    tokens: memoryTokenStore(),
    adbPath: 'adb',
    exec: async () => '',
    pairTimeoutMs: 2_000,
    warn: () => undefined,
    ...extra,
  };
}

describe('أندرويد تي في (ADB)', () => {
  const run = (out: (args: string[]) => string) => {
    const calls: string[][] = [];
    const exec: TvContext['exec'] = async (_f, args) => {
      calls.push(args);
      return out(args);
    };
    return { calls, exec };
  };

  it('القفل بالشعار يفتح صفحة الوكيل، والفتح يرجع لمدخل HDMI', async () => {
    const { calls, exec } = run((a) => (a[0] === 'connect' ? 'connected to 10.0.0.5:5555' : ''));
    const d = driverFor(
      {
        kind: 'android_tv',
        host: '10.0.0.5',
        port: null,
        deviceKey: null,
        hdmiInput: 2,
        lockMode: 'logo',
      },
      ctx({ exec }),
    );
    await d.setPower(false);
    await d.setPower(true);
    const shells = calls.filter((c) => c[2] === 'shell').map((c) => c[3]);
    expect(shells[0]).toContain(`-d '${LOCK}'`);
    expect(shells[1]).toContain('KEYCODE_TV_INPUT_HDMI_2');
  });

  it('بدون متصفح: يرجع للواجهة الرئيسية وينبّه', async () => {
    const warns: string[] = [];
    const { calls, exec } = run((a) =>
      a[0] === 'connect'
        ? 'already connected to 10.0.0.5:5555'
        : String(a[3]).startsWith('am start')
          ? 'Error: Activity not started, unable to resolve Intent'
          : '',
    );
    const d = driverFor(
      { kind: 'android_tv', host: '10.0.0.5', port: null, deviceKey: null, lockMode: 'logo' },
      ctx({ exec, warn: (m) => warns.push(m) }),
    );
    await d.setPower(false);
    expect(calls.at(-1)?.[3]).toBe('input keyevent KEYCODE_HOME');
    expect(warns[0]).toContain('متصفح');
  });

  it('رسائل واضحة: لم يُوافق على الشاشة، ونقص رقم HDMI', async () => {
    const { exec } = run(() => 'failed to authenticate to 10.0.0.5:5555');
    const c = { kind: 'android_tv' as const, host: '10.0.0.5', port: null, deviceKey: null };
    await expect(driverFor(c, ctx({ exec })).setPower(false)).rejects.toThrow('السماح بتصحيح');
    await expect(driverFor(c, ctx()).setPower(true)).rejects.toThrow('HDMI');
  });
});

/** خادم WebSocket يحاكي الشاشة */
let wss: WebSocketServer | null = null;
afterEach(() => {
  wss?.close();
  wss = null;
});
function fakeTv(
  onMsg: (ws: WebSocket, m: Record<string, unknown>, url: string) => void,
  onOpen?: (ws: WebSocket, url: string) => void,
) {
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  const got: Record<string, unknown>[] = [];
  wss.on('connection', (ws, req) => {
    onOpen?.(ws, req.url ?? '');
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as Record<string, unknown>;
      got.push(m);
      onMsg(ws, m, req.url ?? '');
    });
  });
  return new Promise<{ port: number; got: Record<string, unknown>[] }>((r) =>
    wss!.on('listening', () => r({ port: (wss!.address() as AddressInfo).port, got })),
  );
}

describe('سامسونج', () => {
  it('يحفظ مفتاح الاقتران ويرسل HDMI والواجهة الرئيسية والمتصفح', async () => {
    const urls: string[] = [];
    const { port, got } = await fakeTv(
      () => undefined,
      (ws, url) => {
        urls.push(url);
        ws.send(JSON.stringify({ event: 'ms.channel.connect', data: { token: 'T123' } }));
      },
    );
    const tokens = memoryTokenStore();
    const c = {
      kind: 'samsung_tv' as const,
      host: '127.0.0.1',
      port,
      deviceKey: null,
      hdmiInput: 3,
    };
    const tv = (mode: 'logo' | 'home') =>
      driverFor({ ...c, lockMode: mode }, ctx({ tokens, plainWs: true }));
    await tv('home').setPower(true);
    await tv('home').setPower(false);
    await tv('logo').setPower(false);
    expect(tokens.get(`127.0.0.1:${port}`)).toBe('T123');
    expect(urls[1]).toContain('token=T123');
    const keys = got.map((m) => m.params as { DataOfCmd?: string; data?: { metaTag?: string } });
    expect(keys[0]?.DataOfCmd).toBe('KEY_HDMI3');
    expect(keys[1]?.DataOfCmd).toBe('KEY_HOME');
    expect(keys[2]?.data?.metaTag).toBe(LOCK);
  });

  it('رفض الشاشة ← رسالة عربية', async () => {
    const { port } = await fakeTv(
      () => undefined,
      (ws) => ws.send(JSON.stringify({ event: 'ms.channel.unauthorized' })),
    );
    const d = driverFor(
      { kind: 'samsung_tv', host: '127.0.0.1', port, deviceKey: null },
      ctx({ plainWs: true }),
    );
    await expect(d.setPower(false)).rejects.toThrow('رفضت');
  });
});

describe('LG', () => {
  it('يقترن ثم يبدّل المدخل ويفتح الشعار', async () => {
    const { port, got } = await fakeTv((ws, m) => {
      if (m.type === 'register') {
        ws.send(JSON.stringify({ type: 'response', id: m.id, payload: { pairingType: 'PROMPT' } }));
        ws.send(JSON.stringify({ type: 'registered', id: m.id, payload: { 'client-key': 'K9' } }));
      } else {
        ws.send(JSON.stringify({ type: 'response', id: m.id, payload: { returnValue: true } }));
      }
    });
    const tokens = memoryTokenStore();
    const c = { kind: 'lg_tv' as const, host: '127.0.0.1', port, deviceKey: null, hdmiInput: 1 };
    await driverFor({ ...c, lockMode: 'logo' }, ctx({ tokens, plainWs: true })).setPower(false);
    await driverFor(c, ctx({ tokens, plainWs: true })).setPower(true);
    expect(tokens.get(`127.0.0.1:${port}`)).toBe('K9');
    const reqs = got.filter((m) => m.type === 'request').map((m) => [m.uri, m.payload]);
    expect(reqs).toEqual([
      ['ssap://system.launcher/open', { target: LOCK }],
      ['ssap://tv/switchInput', { inputId: 'HDMI_1' }],
    ]);
    const secondReg = got.filter((m) => m.type === 'register')[1]?.payload as Record<
      string,
      unknown
    >;
    expect(secondReg['client-key']).toBe('K9');
  });
});

describe('صفحة الشعار', () => {
  it('تعرض اسم المحل (مع حماية من HTML) وتعمل على الشبكة', async () => {
    expect(lockHtml({ name: '<مكانك>', logoUrl: null }, false)).toContain('&lt;مكانك&gt;');
    const page = new LockPage(0, '127.0.0.1');
    await page.start();
    page.stop();
  });
});
