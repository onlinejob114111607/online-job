/**
 * اختبارات قواعد الأمان (RLS + صلاحيات الأعمدة) في Postgres كما ينفذها Supabase:
 * كل استعلام يعمل بدور authenticated/anon مع JWT claims (app_metadata.role و tenant_id).
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/lib/db';
import { createStaff } from '../src/handlers/tenants';
import { setSubscription, setupTenant, sql, type TestTenant } from './helpers';

interface Claims {
  uid: string;
  role: 'owner' | 'manager' | 'cashier' | 'super_admin' | 'agent';
  tenantId: string | null;
  agentId?: string;
}

interface Outcome {
  ok: boolean;
  count: number;
  error: string | null;
}

class Rollback extends Error {}

/** ينفّذ استعلامًا بهوية مستخدم ثم يتراجع عن أي تغيير (كل اختبار مستقل). */
async function as(
  who: Claims | null,
  q: (tx: Sql) => Promise<{ count: number }>,
): Promise<Outcome> {
  let outcome: Outcome = { ok: false, count: 0, error: null };
  await sql
    .begin(async (t) => {
      const tx = t as unknown as Sql;
      const claims = who
        ? {
            sub: who.uid,
            role: 'authenticated',
            app_metadata: {
              role: who.role,
              tenant_id: who.tenantId,
              agent_id: who.agentId ?? null,
            },
          }
        : { role: 'anon' };
      await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
      await tx.unsafe(`set local role ${who ? 'authenticated' : 'anon'}`);
      try {
        const r = await q(tx);
        outcome = { ok: true, count: r.count, error: null };
      } catch (e) {
        outcome = { ok: false, count: 0, error: e instanceof Error ? e.message : String(e) };
      }
      throw new Rollback();
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rollback)) throw e;
    });
  return outcome;
}

/** مرفوض: خطأ صلاحيات، أو لم يتأثر أي صف (الـ RLS يخفي الصفوف). */
function denied(o: Outcome) {
  expect(o.ok && o.count > 0, `كان يجب الرفض: ${JSON.stringify(o)}`).toBe(false);
}
function allowed(o: Outcome, count?: number) {
  expect(o.error).toBeNull();
  if (count === undefined) expect(o.count).toBeGreaterThan(0);
  else expect(o.count).toBe(count);
}

let A: TestTenant;
let B: TestTenant;
let ownerA: Claims;
let cashierA: Claims;
let managerA: Claims;
let ownerB: Claims;
const superAdmin: Claims = { uid: randomUUID(), role: 'super_admin', tenantId: null };
let typeA: string;
let invoiceA: string;

beforeAll(async () => {
  A = await setupTenant();
  B = await setupTenant();
  ownerA = { uid: A.owner.uid, role: 'owner', tenantId: A.tenantId };
  cashierA = { uid: A.cashier.uid, role: 'cashier', tenantId: A.tenantId };
  ownerB = { uid: B.owner.uid, role: 'owner', tenantId: B.tenantId };
  const { uid } = await createStaff(A.owner, {
    displayName: 'مدير',
    email: `manager-${randomUUID()}@test.local`,
    password: 'secret123',
    role: 'manager',
  });
  managerA = { uid, role: 'manager', tenantId: A.tenantId };
  const [t] = await sql`select id from device_types where tenant_id = ${A.tenantId} limit 1`;
  typeA = String(t!.id);
  const [inv] =
    await sql`insert into invoices (tenant_id, number, time_charge_piasters, orders_piasters,
      discount_piasters, total_piasters, payment_method, shift_id, business_day, paid_at, cashier_uid)
    values (${A.tenantId}, 1, 1000, 0, 0, 1000, 'cash', ${A.cashierShiftId}, '2026-12-13', now(), ${A.cashier.uid})
    returning id`;
  invoiceA = String(inv!.id);
  await sql`insert into audit_logs (tenant_id, action, actor_uid, target_path)
            values (${A.tenantId}, 'test', ${A.owner.uid}, 'x/y')`;
});

describe('معيار القبول 5: عزل المحلات', () => {
  it('مستخدم محل A لا يقرأ ولا يكتب بيانات محل B', async () => {
    allowed(await as(ownerA, (tx) => tx`select * from devices`), 4);
    allowed(await as(ownerA, (tx) => tx`select * from devices where tenant_id = ${B.tenantId}`), 0);
    allowed(await as(ownerA, (tx) => tx`select * from tenants`), 1);
    denied(
      await as(
        ownerA,
        (tx) => tx`update device_types set name = 'x' where tenant_id = ${B.tenantId}`,
      ),
    );
    denied(
      await as(
        ownerA,
        (tx) => tx`insert into menu_categories (tenant_id, name) values (${B.tenantId}, 'x')`,
      ),
    );
  });

  it('غير المسجّل لا يقرأ شيئًا', async () => {
    denied(await as(null, (tx) => tx`select * from tenants`));
    denied(await as(null, (tx) => tx`select * from plans`));
  });
});

describe('معيار القبول 4: صلاحيات الكاشير', () => {
  it('لا يعدّل أسعار الأجهزة ولا المنيو', async () => {
    denied(
      await as(
        cashierA,
        (tx) => tx`update device_types set rates = '{"single":1,"multi":1}' where id = ${typeA}`,
      ),
    );
    denied(
      await as(
        cashierA,
        (tx) => tx`update menu_items set price_piasters = 1 where id = ${A.menu.coffee}`,
      ),
    );
  });

  it('لا يحذف ولا يعدّل فاتورة', async () => {
    allowed(await as(cashierA, (tx) => tx`select * from invoices`), 1);
    denied(await as(cashierA, (tx) => tx`delete from invoices where id = ${invoiceA}`));
    denied(
      await as(cashierA, (tx) => tx`update invoices set total_piasters = 0 where id = ${invoiceA}`),
    );
    denied(await as(ownerA, (tx) => tx`delete from invoices where id = ${invoiceA}`));
  });

  it('لا يكتب الجلسات ولا الطلبات مباشرة', async () => {
    denied(
      await as(
        cashierA,
        (tx) => tx`update sessions set time_charge_piasters = 0 where tenant_id = ${A.tenantId}`,
      ),
    );
    denied(
      await as(
        cashierA,
        (tx) =>
          tx`insert into orders (tenant_id, items, total_piasters, status, created_by)
           values (${A.tenantId}, '[]', 0, 'open', ${cashierA.uid})`,
      ),
    );
  });

  it('لا يقرأ سجل التدقيق ولا يعدّل الإعدادات', async () => {
    allowed(await as(cashierA, (tx) => tx`select * from audit_logs`), 0);
    denied(await as(cashierA, (tx) => tx`update tenants set name = 'x' where id = ${A.tenantId}`));
  });

  it('يقرأ ملفه فقط', async () => {
    allowed(await as(cashierA, (tx) => tx`select * from profiles`), 1);
    allowed(await as(ownerA, (tx) => tx`select * from profiles`), 3);
  });
});

describe('المالك والمدير', () => {
  it('المالك يعدّل الأسعار والإعدادات، وتغيير السعر يُسجَّل في التدقيق', async () => {
    let logs = 0;
    allowed(
      await as(ownerA, async (tx) => {
        const r =
          await tx`update device_types set rates = '{"single":4500,"multi":6500}' where id = ${typeA}`;
        const l = await tx`select * from audit_logs where action = 'deviceType.rates'`;
        logs = l.length;
        return r;
      }),
      1,
    );
    expect(logs).toBe(1);
    allowed(
      await as(
        ownerA,
        (tx) =>
          tx`update tenants set settings = settings || '{"minimumChargeMinutes": 10}' where id = ${A.tenantId}`,
      ),
      1,
    );
  });

  it('الأسعار يجب أن تكون أعدادًا صحيحة بالقرش', async () => {
    denied(
      await as(
        ownerA,
        (tx) =>
          tx`update device_types set rates = '{"single":40.5,"multi":60}' where id = ${typeA}`,
      ),
    );
    denied(
      await as(
        ownerA,
        (tx) =>
          tx`update tenants set settings = settings || '{"minimumChargeMinutes": 1.5}' where id = ${A.tenantId}`,
      ),
    );
  });

  it('المالك لا يعدّل اشتراكه', async () => {
    denied(
      await as(
        ownerA,
        (tx) =>
          tx`update tenants set subscription = subscription || '{"planId":"business"}' where id = ${A.tenantId}`,
      ),
    );
  });

  it('المدير يعدّل المنيو ويقرأ سجل التدقيق', async () => {
    allowed(
      await as(
        managerA,
        (tx) => tx`update menu_items set price_piasters = 3000 where id = ${A.menu.coffee}`,
      ),
      1,
    );
    allowed(await as(managerA, (tx) => tx`select * from audit_logs`));
    denied(await as(managerA, (tx) => tx`delete from device_types where id = ${typeA}`));
  });

  it('لا يمكن تعديل جهاز مشغول ولا ربطه بجلسة يدويًا', async () => {
    const dev = A.devices['PS5 - 2'] as string;
    denied(await as(ownerA, (tx) => tx`update devices set status = 'busy' where id = ${dev}`));
    denied(
      await as(
        ownerA,
        (tx) => tx`update devices set current_session_id = ${randomUUID()} where id = ${dev}`,
      ),
    );
    allowed(
      await as(ownerA, (tx) => tx`update devices set status = 'maintenance' where id = ${dev}`),
      1,
    );
    await sql`update devices set status = 'busy' where id = ${dev}`;
    denied(await as(ownerA, (tx) => tx`update devices set label = 'x' where id = ${dev}`));
    denied(await as(ownerA, (tx) => tx`delete from devices where id = ${dev}`));
    await sql`update devices set status = 'available' where id = ${dev}`;
  });

  it('إنشاء الأجهزة عبر السيرفر فقط (لفرض حد الباقة)', async () => {
    denied(
      await as(
        ownerA,
        (tx) =>
          tx`insert into devices (tenant_id, label, type_id) values (${A.tenantId}, 'x', ${typeA})`,
      ),
    );
  });

  it('طلبات الدفع: المالك والأدمن يقرآن، والكاشير لا', async () => {
    await sql`insert into payment_requests (tenant_id, plan_id, period, amount_piasters, method, status, created_by)
              values (${A.tenantId}, 'pro', 'monthly', 60000, 'instapay', 'pending', ${A.owner.uid})`;
    allowed(await as(ownerA, (tx) => tx`select * from payment_requests`), 1);
    allowed(await as(cashierA, (tx) => tx`select * from payment_requests`), 0);
    allowed(await as(ownerB, (tx) => tx`select * from payment_requests`), 0);
    allowed(
      await as(
        superAdmin,
        (tx) => tx`select * from payment_requests where tenant_id = ${A.tenantId}`,
      ),
      1,
    );
    denied(
      await as(
        ownerA,
        (tx) => tx`update payment_requests set status = 'approved' where tenant_id = ${A.tenantId}`,
      ),
    );
  });

  it('الاشتراك الموقوف = قراءة فقط', async () => {
    const t = await setupTenant();
    await setSubscription(t.tenantId, { status: 'suspended' });
    const owner: Claims = { uid: t.owner.uid, role: 'owner', tenantId: t.tenantId };
    allowed(await as(owner, (tx) => tx`select * from devices`), 4);
    denied(
      await as(
        owner,
        (tx) => tx`update device_types set name = 'x' where tenant_id = ${t.tenantId}`,
      ),
    );
    denied(await as(owner, (tx) => tx`update tenants set name = 'x' where id = ${t.tenantId}`));
  });

  it('لا أحد يكتب الباقات إلا super_admin', async () => {
    allowed(await as(cashierA, (tx) => tx`select * from plans`));
    denied(await as(ownerA, (tx) => tx`update plans set active = false where id = 'pro'`));
    allowed(await as(superAdmin, (tx) => tx`update plans set active = true where id = 'pro'`), 1);
  });
});

describe('قواعد الوكيل المحلي (المرحلة 4)', () => {
  let agent: Claims;
  let otherAgent: string;
  let cmd: string;

  beforeAll(async () => {
    const id = randomUUID();
    otherAgent = randomUUID();
    await sql`insert into agents (id, tenant_id, name) values (${id}, ${A.tenantId}, 'لابتوب'),
              (${otherAgent}, ${A.tenantId}, 'Pi')`;
    agent = { uid: id, role: 'agent', tenantId: A.tenantId, agentId: id };
    const [c] = await sql`insert into device_commands (tenant_id, device_id, action)
      values (${A.tenantId}, ${A.devices['PS5 - 1'] as string}, 'power_on') returning id`;
    cmd = String(c!.id);
  });

  it('يقرأ الأجهزة والأوامر والجلسات فقط — لا الفواتير ولا محل آخر', async () => {
    allowed(await as(agent, (tx) => tx`select * from devices`), 4);
    allowed(await as(agent, (tx) => tx`select * from device_commands`), 1);
    allowed(await as(agent, (tx) => tx`select * from tenants`), 1);
    allowed(await as(agent, (tx) => tx`select * from invoices`), 0);
    allowed(await as(agent, (tx) => tx`select * from devices where tenant_id = ${B.tenantId}`), 0);
    allowed(await as(agent, (tx) => tx`select * from menu_items`), 0);
  });

  it('يحدّث نتيجة الأمر فقط وباسمه', async () => {
    allowed(
      await as(
        agent,
        (tx) =>
          tx`update device_commands set status = 'done', executed_at = now(), agent_id = ${agent.uid} where id = ${cmd}`,
      ),
      1,
    );
    denied(
      await as(
        agent,
        (tx) =>
          tx`update device_commands set status = 'done', agent_id = ${otherAgent} where id = ${cmd}`,
      ),
    );
    denied(
      await as(
        agent,
        (tx) => tx`update device_commands set action = 'power_off' where id = ${cmd}`,
      ),
    );
    denied(
      await as(cashierA, (tx) => tx`update device_commands set status = 'done' where id = ${cmd}`),
    );
  });

  it('يحدّث نبضه فقط، لا نبض وكيل آخر', async () => {
    allowed(
      await as(
        agent,
        (tx) =>
          tx`update agents set last_heartbeat_at = now(), online = true where id = ${agent.uid}`,
      ),
      1,
    );
    denied(await as(agent, (tx) => tx`update agents set online = true where id = ${otherAgent}`));
    denied(await as(agent, (tx) => tx`update agents set name = 'x' where id = ${agent.uid}`));
  });

  it('طابع النبض من ساعة السيرفر حتى لو أرسل الوكيل وقتًا خاطئًا', async () => {
    let ts: Date | undefined;
    const r = await as(agent, async (tx) => {
      const rows = await tx<{ ts: Date }[]>`
        update agents set last_heartbeat_at = ${new Date('2001-01-01T00:00:00Z')}
        where id = ${agent.uid} returning last_heartbeat_at as ts`;
      ts = rows[0]?.ts;
      return rows;
    });
    allowed(r, 1);
    expect(Math.abs(ts!.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('المدير لا يضبط controller مباشرة، وأكواد الاقتران مغلقة', async () => {
    denied(
      await as(
        managerA,
        (tx) =>
          tx`update devices set controller = '{"kind":"tasmota","host":"1.2.3.4","port":null,"deviceKey":null}'
           where tenant_id = ${A.tenantId}`,
      ),
    );
    denied(await as(ownerA, (tx) => tx`select * from pairing_codes`));
  });
});

describe('المرحلة 5: الطباعة والفروع والعملاء', () => {
  it('الوكيل يحدّث نتيجة الطباعة فقط، والموظف لا يكتب أوامر الطباعة', async () => {
    const agentId = randomUUID();
    await sql`insert into agents (id, tenant_id, name) values (${agentId}, ${A.tenantId}, 'طابعة')`;
    const agent: Claims = { uid: agentId, role: 'agent', tenantId: A.tenantId, agentId };
    const [j] =
      await sql`insert into print_jobs (tenant_id, raster, width_px, height_px, created_by)
      values (${A.tenantId}, 'AA==', 576, 1, ${A.cashier.uid}) returning id`;
    allowed(
      await as(
        agent,
        (tx) =>
          tx`update print_jobs set status = 'done', executed_at = now(), agent_id = ${agentId} where id = ${j!.id}`,
      ),
      1,
    );
    denied(await as(agent, (tx) => tx`update print_jobs set raster = 'x' where id = ${j!.id}`));
    denied(
      await as(
        cashierA,
        (tx) =>
          tx`insert into print_jobs (tenant_id, raster, width_px, height_px, created_by)
           values (${A.tenantId}, 'AA==', 576, 1, ${cashierA.uid})`,
      ),
    );
  });

  it('العملاء: قراءة لموظفي المحل فقط، والنقاط لا تُعدَّل مباشرة', async () => {
    await sql`insert into customers (tenant_id, id, name, phone, points)
              values (${A.tenantId}, '01001112222', 'أحمد', '01001112222', 10)`;
    allowed(await as(cashierA, (tx) => tx`select * from customers`), 1);
    allowed(await as(ownerB, (tx) => tx`select * from customers`), 0);
    denied(await as(ownerA, (tx) => tx`update customers set points = 999`));
  });

  it('المالك لا يغيّر تبعية الفرع (parentTenantId)', async () => {
    denied(
      await as(
        ownerA,
        (tx) => tx`update tenants set parent_tenant_id = ${B.tenantId} where id = ${A.tenantId}`,
      ),
    );
  });

  it('صور التحويل: المالك يرفع في مجلد محله فقط', async () => {
    allowed(
      await as(
        ownerA,
        (tx) =>
          tx`insert into storage.objects (bucket_id, name) values ('payments', ${`${A.tenantId}/proof.jpg`})`,
      ),
      1,
    );
    denied(
      await as(
        ownerA,
        (tx) =>
          tx`insert into storage.objects (bucket_id, name) values ('payments', ${`${B.tenantId}/proof.jpg`})`,
      ),
    );
    denied(
      await as(
        cashierA,
        (tx) =>
          tx`insert into storage.objects (bucket_id, name) values ('payments', ${`${A.tenantId}/proof.jpg`})`,
      ),
    );
  });
});
