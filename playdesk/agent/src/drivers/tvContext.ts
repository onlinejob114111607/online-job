import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** تنفيذ برنامج خارجي (adb) — قابل للاستبدال في الاختبارات. */
export type ExecFn = (file: string, args: string[], timeoutMs: number) => Promise<string>;

export const execFileText: ExecFn = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stdout ?? ''}${stderr ?? ''}`;
      if (err && !out) reject(err);
      else resolve(out);
    });
  });

/** مفاتيح الاقتران التي تعطيها الشاشات (سامسونج/LG) بعد موافقة أول مرة — تُحفظ على جهاز الوكيل فقط. */
export interface TokenStore {
  get(host: string): string | null;
  set(host: string, token: string): void;
}

export function fileTokenStore(path: string): TokenStore {
  const read = (): Record<string, string> => {
    try {
      return existsSync(path)
        ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>)
        : {};
    } catch {
      return {};
    }
  };
  return {
    get: (host) => read()[host] ?? null,
    set(host, token) {
      const all = read();
      if (all[host] === token) return;
      all[host] = token;
      writeFileSync(path, JSON.stringify(all, null, 2), { mode: 0o600 });
    },
  };
}

export function memoryTokenStore(): TokenStore {
  const m = new Map<string, string>();
  return { get: (h) => m.get(h) ?? null, set: (h, t) => void m.set(h, t) };
}

/** ما تحتاجه برامج تشغيل الشاشات السمارت من الوكيل. */
export interface TvContext {
  /** رابط صفحة الشعار التي يخدمها الوكيل على الشبكة المحلية */
  lockUrl: () => string;
  tokens: TokenStore;
  adbPath: string;
  exec: ExecFn;
  /** مهلة انتظار موافقة المستخدم على شاشة التلفزيون أول مرة */
  pairTimeoutMs: number;
  warn: (msg: string) => void;
  /** اتصال بدون تشفير دائمًا (للاختبارات) */
  plainWs?: boolean;
}

export const defaultTvContext = (): TvContext => ({
  lockUrl: () => 'http://127.0.0.1:8787/lock',
  tokens: memoryTokenStore(),
  adbPath: 'adb',
  exec: execFileText,
  pairTimeoutMs: 30_000,
  warn: () => undefined,
});
