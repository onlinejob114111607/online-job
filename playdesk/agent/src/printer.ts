import { Socket } from 'node:net';
import { escposRaster } from '@playdesk/shared';

/** يرسل أوامر ESC/POS خام لطابعة شبكية (المنفذ 9100 عادة). */
export function sendRaw(
  host: string,
  port: number,
  data: Uint8Array,
  timeoutMs = 8000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const sock = new Socket();
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      sock.destroy();
      if (err) reject(err);
      else resolve();
    };
    sock.setTimeout(timeoutMs, () => finish(new Error('انتهت مهلة الاتصال بالطابعة')));
    sock.once('error', (e: NodeJS.ErrnoException) =>
      finish(
        new Error(
          e.code === 'ECONNREFUSED'
            ? 'الطابعة رفضت الاتصال — تأكد من المنفذ'
            : e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH'
              ? 'الطابعة غير موجودة على الشبكة'
              : `خطأ اتصال بالطابعة: ${e.code ?? e.message}`,
        ),
      ),
    );
    sock.connect(port, host, () => {
      sock.end(Buffer.from(data), () => finish());
    });
  });
}

/** يفك صورة الفاتورة (base64) ويطبعها. */
export async function printRaster(
  host: string,
  port: number,
  rasterBase64: string,
  widthPx: number,
  heightPx: number,
): Promise<void> {
  const packed = new Uint8Array(Buffer.from(rasterBase64, 'base64'));
  await sendRaw(host, port, escposRaster(packed, widthPx, heightPx));
}
