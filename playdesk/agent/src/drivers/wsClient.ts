import WebSocket from 'ws';
import { DriverError } from './types';

type Json = Record<string, unknown>;

/** اتصال WebSocket قصير مع شاشة على الشبكة المحلية (الشاشات تستخدم شهادات ذاتية التوقيع). */
export class WsClient {
  private ws: WebSocket;
  private queue: Json[] = [];
  private waiters: Array<{ pred: (m: Json) => boolean; resolve: (m: Json) => void }> = [];
  private closed: Error | null = null;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      let m: Json;
      try {
        m = JSON.parse(String(data)) as Json;
      } catch {
        return;
      }
      const i = this.waiters.findIndex((w) => w.pred(m));
      if (i >= 0) this.waiters.splice(i, 1)[0]!.resolve(m);
      else this.queue.push(m);
    });
    ws.on('close', () => {
      this.closed = new DriverError('الشاشة أغلقت الاتصال');
    });
  }

  static open(url: string, timeoutMs: number): Promise<WsClient> {
    const host = new URL(url).host;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: timeoutMs });
      const fail = (e: Error) =>
        reject(new DriverError(`تعذر الاتصال بالشاشة ${host}: ${e.message}`));
      ws.once('error', fail);
      ws.once('open', () => {
        ws.off('error', fail);
        ws.on('error', () => undefined);
        resolve(new WsClient(ws));
      });
    });
  }

  send(m: Json): void {
    if (this.closed) throw this.closed;
    this.ws.send(JSON.stringify(m));
  }

  /** ينتظر أول رسالة تطابق الشرط (من الطابور أو القادمة). */
  waitFor(pred: (m: Json) => boolean, timeoutMs: number, timeoutMsg: string): Promise<Json> {
    const i = this.queue.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0]!);
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolve, reject) => {
      const w = {
        pred,
        resolve: (m: Json) => {
          clearTimeout(t);
          resolve(m);
        },
      };
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x !== w);
        reject(new DriverError(timeoutMsg));
      }, timeoutMs);
      this.waiters.push(w);
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // مغلق بالفعل
    }
  }
}
