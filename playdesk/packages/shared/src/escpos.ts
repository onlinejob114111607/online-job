/**
 * طباعة حرارية ESC/POS (القسم 13 — المرحلة 5).
 * الواجهة ترسم الفاتورة على Canvas (لدعم العربية والخطوط) ثم تحوّلها لصورة 1-bit،
 * والوكيل المحلي يرسلها للطابعة بأمر GS v 0 على المنفذ 9100.
 */

/** يحوّل صورة رمادية (0=أسود..255=أبيض) لبتات: 1 = نقطة سوداء، صف بصف، البت الأعلى أولًا. */
export function packRaster(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  threshold = 160,
): Uint8Array {
  const bytesPerRow = Math.ceil(width / 8);
  const out = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if ((gray[y * width + x] ?? 255) < threshold) {
        out[y * bytesPerRow + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
  }
  return out;
}

/** يقلّص الصورة بحذف الصفوف البيضاء في آخرها (توفير ورق). */
export function trimBottom(packed: Uint8Array, width: number, height: number): number {
  const bpr = Math.ceil(width / 8);
  let h = height;
  while (h > 1) {
    const row = packed.subarray((h - 1) * bpr, h * bpr);
    if (row.some((b) => b !== 0)) break;
    h--;
  }
  return h;
}

const BAND = 256;

/** أوامر ESC/POS كاملة: تهيئة + الصورة على شرائح + تغذية + قص. */
export function escposRaster(packed: Uint8Array, widthPx: number, heightPx: number): Uint8Array {
  const bpr = Math.ceil(widthPx / 8);
  if (packed.length < bpr * heightPx) throw new RangeError('حجم الصورة لا يطابق الأبعاد');
  const parts: number[][] = [[0x1b, 0x40]]; // ESC @
  for (let y = 0; y < heightPx; y += BAND) {
    const h = Math.min(BAND, heightPx - y);
    parts.push([0x1d, 0x76, 0x30, 0x00, bpr & 0xff, bpr >> 8, h & 0xff, h >> 8]); // GS v 0
    parts.push(Array.from(packed.subarray(y * bpr, (y + h) * bpr)));
  }
  parts.push([0x1b, 0x64, 0x04]); // ESC d 4 — تغذية 4 أسطر
  parts.push([0x1d, 0x56, 0x42, 0x00]); // GS V 66 0 — قص
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** أقصى حجم مقبول لأمر طباعة (base64) */
export const MAX_PRINT_RASTER_BASE64 = 700_000;
