import { randomUUID } from 'node:crypto';
import { tenantSchema } from '@playdesk/shared';
import { expect } from 'vitest';
import { authAdmin, setAuthAdmin, sqlAuthAdmin, type AuthUser } from '../src/lib/auth';
import type { Caller } from '../src/lib/caller';
import { db, type Row } from '../src/lib/db';
import { AppError } from '../src/lib/errors';
import { registerTenant, createStaff } from '../src/handlers/tenants';
import { openShift } from '../src/handlers/shifts';

// الاختبارات تكتب حسابات المستخدمين في auth.users مباشرة (لا يوجد GoTrue محليًا)
setAuthAdmin(sqlAuthAdmin);

export const sql = db();
export const op = () => ({ opId: randomUUID() });
export const MIN = 60_000;

export interface TestTenant {
  tenantId: string;
  owner: Caller;
  cashier: Caller;
  devices: Record<string, string>; // label → id
  menu: { coffee: string; pepsi: string };
  shiftId: string;
  cashierShiftId: string;
}

/** حساب جديد بلا محل (كما بعد التسجيل في Supabase Auth). */
export async function newUser(email = `owner-${randomUUID()}@test.local`): Promise<AuthUser> {
  const { uid } = await authAdmin().createUser({
    email,
    password: 'secret123',
    claims: { role: 'owner', tenantId: null, agentId: null },
  });
  await sql`update auth.users set raw_app_meta_data = '{}' where id = ${uid}`;
  return { uid, email, claims: null };
}

/** محل تجريبي كامل: PS5 (40/60 ج)، PS4 (30/45 ج)، منيو، مالك وكاشير بورديات مفتوحة. */
export async function setupTenant(): Promise<TestTenant> {
  const user = await newUser();
  const { tenantId } = await registerTenant(user, {
    tenantName: 'مكانك',
    ownerName: 'صاحب المحل',
    phone: '01000000000',
    deviceTypes: [
      { name: 'PS5', rates: { single: 4000, multi: 6000 }, count: 2 },
      { name: 'PS4', rates: { single: 3000, multi: 4500 }, count: 2 },
    ],
  });
  const owner: Caller = { uid: user.uid, role: 'owner', tenantId };

  const { uid: cashierUid } = await createStaff(owner, {
    displayName: 'كاشير',
    email: `cashier-${randomUUID()}@test.local`,
    password: 'secret123',
    role: 'cashier',
  });
  const cashier: Caller = { uid: cashierUid, role: 'cashier', tenantId };

  const devs = await sql`select id, label from devices where tenant_id = ${tenantId}`;
  const devices = Object.fromEntries(devs.map((d) => [String(d.label), String(d.id)]));

  const [cat] = await sql`insert into menu_categories (tenant_id, name, sort_order)
    values (${tenantId}, 'مشروبات', 0) returning id`;
  const item = async (name: string, pricePiasters: number) => {
    const [r] = await sql`insert into menu_items (tenant_id, name, category_id, price_piasters)
      values (${tenantId}, ${name}, ${cat!.id}, ${pricePiasters}) returning id`;
    return String(r!.id);
  };
  const coffee = await item('قهوة', 2500);
  const pepsi = await item('بيبسي', 1500);

  const { shiftId } = await openShift(owner, { ...op(), openingCashPiasters: 0 });
  const { shiftId: cashierShiftId } = await openShift(cashier, {
    ...op(),
    openingCashPiasters: 10_000,
  });

  return { tenantId, owner, cashier, devices, menu: { coffee, pepsi }, shiftId, cashierShiftId };
}

/** صف بالمعرّف (أعمدة camelCase، jsonb محلول، الطوابع Date). */
export async function doc(table: string, id: string): Promise<Row | undefined> {
  const [r] = await sql`select * from ${sql(table)} where id = ${id}`;
  return r as Row | undefined;
}

/** صفوف جدول لمحل، مع شرط مساواة اختياري على عمود. */
export async function rows(
  table: string,
  tenantId: string,
  where: Record<string, string | number | boolean> = {},
): Promise<Row[]> {
  let r =
    (await sql`select * from ${sql(table)} where tenant_id = ${tenantId}`) as unknown as Row[];
  for (const [k, v] of Object.entries(where)) r = r.filter((x) => x[k] === v);
  return r;
}

export async function setSubscription(tenantId: string, patch: Record<string, unknown>) {
  await sql`update tenants set subscription = subscription || ${sql.json(JSON.parse(JSON.stringify(patch)))}
            where id = ${tenantId}`;
}

export async function expectAppError(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code);
}

export function user(uid: string, claims: AuthUser['claims']): AuthUser {
  return { uid, email: null, claims };
}

/** المحل بعد التحقق بالـ schema (الاشتراك بطوابع Date). */
export async function tenantRow(tenantId: string) {
  const [r] = await sql`select * from tenants where id = ${tenantId}`;
  return tenantSchema.parse(r);
}

export const superAdmin: AuthUser = {
  uid: '00000000-0000-0000-0000-000000000001',
  email: null,
  claims: { role: 'super_admin', tenantId: null, agentId: null },
};
