import { describe, expect, it } from 'vitest';
import { handle } from '../src/index';
import { doc, op, setupTenant, sql, user } from './helpers';

const call = async (name: string, input: unknown, who: ReturnType<typeof user>) => {
  const res = await handle(
    new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, input }),
    }),
    { authenticate: async () => who },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe('صلاحيات الموظفين', () => {
  it('المالك يحدد الشاشات، والدور يُشتق منها، والعمليات تُفرض على السيرفر', async () => {
    const t = await setupTenant();
    const owner = user(t.owner.uid, { role: 'owner', tenantId: t.tenantId, agentId: null });
    const cashier = user(t.cashier.uid, { role: 'cashier', tenantId: t.tenantId, agentId: null });

    // افتراضيًا الكاشير يستطيع الحجوزات
    const resv = {
      ...op(),
      deviceId: t.devices['PS5 - 1'],
      customerName: 'أحمد',
      customerPhone: '01012345678',
      startAt: Date.now() + 3_600_000,
      endAt: Date.now() + 7_200_000,
      depositPiasters: 0,
      note: '',
    };
    expect((await call('saveReservation', resv, cashier)).status).toBe(200);

    // المالك يقصره على الأجهزة والكافيه فقط
    const upd = await call(
      'updateStaff',
      { uid: t.cashier.uid, permissions: ['devices', 'cafe'], active: true },
      owner,
    );
    expect(upd.status).toBe(200);
    expect(await doc('profiles', t.cashier.uid)).toMatchObject({
      role: 'cashier',
      permissions: ['devices', 'cafe'],
    });
    const denied = await call('saveReservation', { ...resv, ...op() }, cashier);
    expect(denied.status).toBe(403);

    // اختيار شاشة إدارية يجعله مديرًا
    await call(
      'updateStaff',
      { uid: t.cashier.uid, permissions: ['devices', 'inventory'], active: true },
      owner,
    );
    expect((await doc('profiles', t.cashier.uid))?.role).toBe('manager');
    const [u] = await sql`select raw_app_meta_data from auth.users where id = ${t.cashier.uid}`;
    expect(u?.rawAppMetaData).toMatchObject({ role: 'manager' });

    // الكاشير لا يعدّل الموظفين، ولا أحد يعدّل المالك
    expect(
      (
        await call(
          'updateStaff',
          { uid: t.owner.uid, permissions: ['devices'], active: true },
          owner,
        )
      ).status,
    ).toBe(403);
  });

  it('الموظف الموقوف لا ينفّذ أي عملية', async () => {
    const t = await setupTenant();
    const owner = user(t.owner.uid, { role: 'owner', tenantId: t.tenantId, agentId: null });
    const cashier = user(t.cashier.uid, { role: 'cashier', tenantId: t.tenantId, agentId: null });
    await call(
      'updateStaff',
      { uid: t.cashier.uid, permissions: ['devices', 'cafe'], active: false },
      owner,
    );
    const r = await call(
      'addOrder',
      { ...op(), sessionId: null, items: [{ itemId: t.menu.coffee, qty: 1 }] },
      cashier,
    );
    expect(r.status).toBe(403);
  });
});

describe('الحذف', () => {
  it('حذف صنف مخزون يفصل المنيو المرتبط ويُسجَّل', async () => {
    const t = await setupTenant();
    const owner = user(t.owner.uid, { role: 'owner', tenantId: t.tenantId, agentId: null });
    const saved = await call(
      'saveStockItem',
      { ...op(), name: 'بن', unit: 'kg', lowStockThreshold: 1, costPiasters: 100, initialQty: 5 },
      owner,
    );
    const stockItemId = (saved.body.data as { stockItemId: string }).stockItemId;
    await sql`update menu_items set stock_item_id = ${stockItemId}, stock_qty_per_unit = 0.02
              where id = ${t.menu.coffee}`;
    expect((await call('deleteStockItem', { ...op(), stockItemId }, owner)).status).toBe(200);
    expect(await doc('stock_items', stockItemId)).toBeUndefined();
    expect(await doc('menu_items', t.menu.coffee)).toMatchObject({
      stockItemId: null,
      stockQtyPerUnit: 0,
    });
    // البيع مستمر بعد الحذف
    const cashier = user(t.cashier.uid, { role: 'cashier', tenantId: t.tenantId, agentId: null });
    const o = await call(
      'addOrder',
      { ...op(), sessionId: null, items: [{ itemId: t.menu.coffee, qty: 1 }] },
      cashier,
    );
    expect(o.status).toBe(200);
  });

  it('الأدمن يحذف المحل كاملًا فقط عند كتابة اسمه مطابقًا', async () => {
    const t = await setupTenant();
    const admin = user('00000000-0000-0000-0000-0000000000ad', {
      role: 'super_admin',
      tenantId: null,
      agentId: null,
    });
    const wrong = await call(
      'adminDeleteTenant',
      { tenantId: t.tenantId, confirmName: 'غلط' },
      admin,
    );
    expect(wrong.status).toBe(400);
    expect(await doc('tenants', t.tenantId)).toBeDefined();

    const ok = await call(
      'adminDeleteTenant',
      { tenantId: t.tenantId, confirmName: 'مكانك' },
      admin,
    );
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ tenants: 1, users: 2 });
    expect(await doc('tenants', t.tenantId)).toBeUndefined();
    const left = await sql`select count(*)::int as n from devices where tenant_id = ${t.tenantId}`;
    expect(left[0]?.n).toBe(0);
    const accounts =
      await sql`select id from auth.users where id in ${sql([t.owner.uid, t.cashier.uid])}`;
    expect(accounts).toHaveLength(0);
  });
});
