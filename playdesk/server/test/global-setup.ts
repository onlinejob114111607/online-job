import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

/**
 * قاعدة اختبار نظيفة: تُنشأ من جديد ثم يُطبَّق عليها محاكي Supabase (auth/storage) وكل migrations.
 * PG_ADMIN_URL: اتصال بصلاحية إنشاء قواعد (افتراضيًا postgres محلي).
 */
const ADMIN_URL =
  process.env.PG_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const TEST_DB = process.env.PG_TEST_DB ?? 'playdesk_test';

export default async function setup() {
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`drop database if exists ${TEST_DB} with (force)`);
  await admin.unsafe(`create database ${TEST_DB}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${TEST_DB}`;
  const sql = postgres(url.toString(), { max: 1, onnotice: () => undefined });
  const root = fileURLToPath(new URL('../..', import.meta.url));
  await sql.unsafe(readFileSync(`${root}/server/test/db/supabase-stub.sql`, 'utf8'));
  const dir = `${root}/supabase/migrations`;
  for (const f of readdirSync(dir)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    await sql.unsafe(readFileSync(`${dir}/${f}`, 'utf8'));
  }
  await sql.end();
  process.env.DATABASE_URL = url.toString();
}
