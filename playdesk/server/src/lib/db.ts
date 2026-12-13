import postgres from 'postgres';
import type { z } from 'zod';
import { requireEnv } from './env';

/**
 * الاتصال بـ Postgres مباشرة (SUPABASE_DB_URL في Edge Functions، أو DATABASE_URL محليًا).
 * السيرفر يتصل بدور يملك الجداول فلا يخضع للـ RLS؛ الصلاحيات تُفرض في الكود هنا.
 * أسماء الأعمدة تتحول تلقائيًا: snake_case في القاعدة ↔ camelCase في الكود.
 */
export type Sql = postgres.Sql;
export type Row = Record<string, unknown>;

let client: Sql | null = null;

export function db(): Sql {
  if (!client) {
    let url: string;
    try {
      url = requireEnv('SUPABASE_DB_URL');
    } catch {
      url = requireEnv('DATABASE_URL');
    }
    client = postgres(url, {
      prepare: false, // متوافق مع Supavisor (transaction pooler)
      max: 5,
      idle_timeout: 20,
      onnotice: () => undefined,
      transform: {
        undefined: null,
        column: { from: postgres.toCamel, to: postgres.fromCamel },
      },
    });
  }
  return client;
}

export async function closeDb(): Promise<void> {
  if (client) await client.end({ timeout: 5 });
  client = null;
}

/** Transaction بمستوى READ COMMITTED (الترتيب يُضمن بقفل صف المحل في runOp). */
export function transaction<R>(fn: (tx: Sql) => Promise<R>): Promise<R> {
  // TransactionSql يفقد توقيع الاستدعاء في أنواع postgres.js (Omit)، والسلوك مطابق لـ Sql.
  return db().begin((t) => fn(t as unknown as Sql)) as Promise<R>;
}

/** القيم المركبة (كائنات ومصفوفات) تُرسل كـ jsonb. */
function prepValue(sql: Sql, v: unknown): unknown {
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
    return sql.json(v as postgres.JSONValue);
  }
  return v;
}

function prep(sql: Sql, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) if (v !== undefined) out[k] = prepValue(sql, v);
  return out;
}

/** يحوّل صفًا إلى كائن مطابق للـ schema مع id. */
export function parseRow<S extends z.ZodTypeAny>(schema: S, row: Row): z.output<S> & { id: string } {
  return { ...(schema.parse(row) as object), id: String(row.id) } as z.output<S> & { id: string };
}

export async function insert(sql: Sql, table: string, row: Row): Promise<Row> {
  const data = prep(sql, row);
  const [r] = await sql`insert into ${sql(table)} ${sql(data as Record<string, postgres.ParameterOrJSON<never>>)} returning *`;
  return r as Row;
}

/** تحديث صف من محل بعينه بالمعرّف. */
export async function update(sql: Sql, table: string, tenantId: string, id: string, patch: Row): Promise<void> {
  const data = prep(sql, patch);
  if (Object.keys(data).length === 0) return;
  await sql`update ${sql(table)} set ${sql(data as Record<string, postgres.ParameterOrJSON<never>>)}
            where tenant_id = ${tenantId} and id = ${id}`;
}

/** قراءة صف من محل (مع قفل FOR UPDATE اختياريًا داخل Transaction). */
export async function getRow(
  sql: Sql,
  table: string,
  tenantId: string,
  id: string,
  opts: { lock?: boolean } = {},
): Promise<Row | null> {
  // معرّف بصيغة غير صالحة = غير موجود (بدل خطأ Postgres يُفسد الـ Transaction)
  if (!isUuid(tenantId) || (!TEXT_ID_TABLES.has(table) && !isUuid(id))) return null;
  const rows = opts.lock
    ? await sql`select * from ${sql(table)} where tenant_id = ${tenantId} and id = ${id} for update`
    : await sql`select * from ${sql(table)} where tenant_id = ${tenantId} and id = ${id}`;
  return (rows[0] as Row | undefined) ?? null;
}

export async function getParsed<S extends z.ZodTypeAny>(
  sql: Sql,
  table: string,
  tenantId: string,
  id: string,
  schema: S,
  opts: { lock?: boolean } = {},
): Promise<(z.output<S> & { id: string }) | null> {
  const row = await getRow(sql, table, tenantId, id, opts);
  return row ? parseRow(schema, row) : null;
}

/** جداول معرّفها نص وليس uuid */
const TEXT_ID_TABLES = new Set(['customers', 'ops', 'counters']);

export const isUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
