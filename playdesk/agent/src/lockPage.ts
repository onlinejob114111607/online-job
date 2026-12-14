import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { log } from './log';

export interface Brand {
  name: string;
  logoUrl: string | null;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** صفحة القفل التي تظهر على الشاشات السمارت عند انتهاء الوقت. */
export function lockHtml(b: Brand, hasLogo: boolean): string {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(b.name)}</title>
<style>
html,body{margin:0;height:100%;background:#07070D;color:#fff;font-family:Cairo,Tahoma,Arial,sans-serif;overflow:hidden;cursor:none}
.w{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4vh;text-align:center}
img{max-width:55vw;max-height:55vh;object-fit:contain}
h1{margin:0;font-size:9vh;color:#00E5FF;text-shadow:0 0 40px #00E5FF66}
p{margin:0;font-size:4vh;color:#ffffffaa}
</style></head><body><div class="w">
${hasLogo ? '<img src="/logo" alt="">' : ''}
<h1>${esc(b.name)}</h1>
<p>انتهى الوقت — شكرًا لزيارتكم 🎮</p>
</div></body></html>`;
}

/** أول عنوان IPv4 محلي (شبكة المحل) ليفتحه التلفزيون. */
export function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return '127.0.0.1';
}

/**
 * خادم صغير على الشبكة المحلية يعرض شعار المحل واسمه.
 * الشعار يُنزَّل مرة ويُحفظ في الذاكرة فيظهر حتى لو انقطع النت.
 */
export class LockPage {
  private brand: Brand = { name: 'PlayDesk', logoUrl: null };
  private logo: { type: string; body: Buffer } | null = null;
  private server: Server | null = null;

  constructor(
    private port: number,
    private host: string,
  ) {}

  url(): string {
    return `http://${this.host}:${this.port}/lock`;
  }

  async setBrand(b: Brand): Promise<void> {
    const changed = b.logoUrl !== this.brand.logoUrl;
    this.brand = b;
    if (!changed) return;
    this.logo = null;
    if (!b.logoUrl) return;
    try {
      const res = await fetch(b.logoUrl, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.logo = {
        type: res.headers.get('content-type') ?? 'image/png',
        body: Buffer.from(await res.arrayBuffer()),
      };
    } catch (e) {
      log.error(`تعذر تنزيل شعار المحل: ${(e as Error).message}`);
    }
  }

  start(): Promise<void> {
    this.server = createServer((req, res) => {
      if (req.url === '/logo' && this.logo) {
        res.writeHead(200, { 'Content-Type': this.logo.type, 'Cache-Control': 'no-cache' });
        res.end(this.logo.body);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(lockHtml(this.brand, !!this.logo));
    });
    return new Promise((resolve) => {
      this.server!.once('error', (e) => {
        log.error(`تعذر تشغيل صفحة الشعار على المنفذ ${this.port}: ${e.message}`);
        resolve();
      });
      this.server!.listen(this.port, '0.0.0.0', () => resolve());
    });
  }

  stop(): void {
    this.server?.close();
  }
}
