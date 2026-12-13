import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc, type Firestore } from 'firebase/firestore';

let env: RulesTestEnvironment;
const A = 'tenantA';
const B = 'tenantB';

const as = (uid: string, role: string, tenantId: string | null): Firestore =>
  env.authenticatedContext(uid, { role, tenantId }).firestore() as unknown as Firestore;

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST as string).split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-playdesk',
    firestore: {
      host,
      port: Number(port),
      rules: readFileSync(fileURLToPath(new URL('../../firestore.rules', import.meta.url)), 'utf8'),
    },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const t of [A, B]) {
      await setDoc(doc(db, `tenants/${t}`), {
        name: t,
        ownerUid: `owner-${t}`,
        settings: {
          currency: 'EGP',
          timezone: 'Africa/Cairo',
          businessDayStartHour: 6,
          billingRounding: 'minute',
          minimumChargeMinutes: 15,
        },
        subscription: { planId: 'pro', status: 'active', graceDays: 3 },
      });
      await setDoc(doc(db, `tenants/${t}/deviceTypes/ps5`), {
        name: 'PS5',
        rates: { single: 4000, multi: 6000 },
        sortOrder: 0,
      });
      await setDoc(doc(db, `tenants/${t}/devices/d1`), {
        label: 'PS5 - 1',
        typeId: 'ps5',
        status: 'available',
        currentSessionId: null,
        controller: null,
        sortOrder: 0,
      });
      await setDoc(doc(db, `tenants/${t}/devices/busy`), {
        label: 'PS5 - 2',
        typeId: 'ps5',
        status: 'busy',
        currentSessionId: 's1',
        controller: null,
        sortOrder: 1,
      });
      await setDoc(doc(db, `tenants/${t}/menuItems/coffee`), {
        name: 'قهوة',
        categoryId: 'c',
        pricePiasters: 2500,
        active: true,
        stockItemId: null,
        stockQtyPerUnit: 0,
      });
      await setDoc(doc(db, `tenants/${t}/sessions/s1`), { deviceId: 'busy', status: 'running' });
      await setDoc(doc(db, `tenants/${t}/invoices/i1`), { number: 1, totalPiasters: 4000 });
      await setDoc(doc(db, `tenants/${t}/auditLogs/l1`), { action: 'x' });
    }
    await setDoc(doc(db, 'tenants/S'), {
      name: 'S',
      subscription: { status: 'suspended' },
      settings: {},
    });
    await setDoc(doc(db, 'users/cashierA'), { tenantId: A, role: 'cashier' });
    await setDoc(doc(db, 'users/ownerA'), { tenantId: A, role: 'owner' });
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('معيار القبول 5: عزل المحلات', () => {
  it('مستخدم محل A لا يقرأ ولا يكتب بيانات محل B', async () => {
    const db = as('ownerA', 'owner', A);
    await assertSucceeds(getDoc(doc(db, `tenants/${A}/devices/d1`)));
    await assertFails(getDoc(doc(db, `tenants/${B}`)));
    await assertFails(getDoc(doc(db, `tenants/${B}/devices/d1`)));
    await assertFails(getDoc(doc(db, `tenants/${B}/sessions/s1`)));
    await assertFails(getDoc(doc(db, `tenants/${B}/invoices/i1`)));
    await assertFails(updateDoc(doc(db, `tenants/${B}/deviceTypes/ps5`), { 'rates.single': 1 }));
  });

  it('غير المسجّل لا يقرأ شيئًا', async () => {
    const db = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(db, `tenants/${A}/devices/d1`)));
  });
});

describe('معيار القبول 4: صلاحيات الكاشير', () => {
  const cashier = () => as('cashierA', 'cashier', A);

  it('لا يعدّل أسعار الأجهزة ولا المنيو', async () => {
    await assertFails(
      updateDoc(doc(cashier(), `tenants/${A}/deviceTypes/ps5`), { 'rates.single': 1000 }),
    );
    await assertFails(
      updateDoc(doc(cashier(), `tenants/${A}/menuItems/coffee`), { pricePiasters: 100 }),
    );
  });

  it('لا يحذف ولا يعدّل فاتورة', async () => {
    await assertSucceeds(getDoc(doc(cashier(), `tenants/${A}/invoices/i1`)));
    await assertFails(deleteDoc(doc(cashier(), `tenants/${A}/invoices/i1`)));
    await assertFails(updateDoc(doc(cashier(), `tenants/${A}/invoices/i1`), { totalPiasters: 0 }));
  });

  it('لا يكتب الجلسات مباشرة', async () => {
    await assertFails(setDoc(doc(cashier(), `tenants/${A}/sessions/new`), { status: 'running' }));
    await assertFails(deleteDoc(doc(cashier(), `tenants/${A}/sessions/s1`)));
  });

  it('لا يقرأ سجل التدقيق ولا يعدّل الإعدادات', async () => {
    await assertFails(getDoc(doc(cashier(), `tenants/${A}/auditLogs/l1`)));
    await assertFails(
      updateDoc(doc(cashier(), `tenants/${A}`), { 'settings.minimumChargeMinutes': 0 }),
    );
  });

  it('يقرأ ملفه فقط', async () => {
    await assertSucceeds(getDoc(doc(cashier(), 'users/cashierA')));
    await assertFails(getDoc(doc(cashier(), 'users/ownerA')));
  });
});

describe('المالك والمدير', () => {
  it('المالك يعدّل الأسعار والإعدادات', async () => {
    const db = as('ownerA', 'owner', A);
    await assertSucceeds(
      updateDoc(doc(db, `tenants/${A}/deviceTypes/ps5`), { 'rates.single': 4500 }),
    );
    await assertSucceeds(
      updateDoc(doc(db, `tenants/${A}`), { 'settings.minimumChargeMinutes': 10 }),
    );
    await assertSucceeds(getDoc(doc(db, 'users/cashierA')));
  });

  it('الأسعار يجب أن تكون أعدادًا صحيحة بالقرش', async () => {
    const db = as('ownerA', 'owner', A);
    await assertFails(updateDoc(doc(db, `tenants/${A}/deviceTypes/ps5`), { 'rates.single': 40.5 }));
    await assertFails(updateDoc(doc(db, `tenants/${A}/menuItems/coffee`), { pricePiasters: -1 }));
  });

  it('المالك لا يعدّل اشتراكه', async () => {
    const db = as('ownerA', 'owner', A);
    await assertFails(updateDoc(doc(db, `tenants/${A}`), { 'subscription.status': 'trial' }));
    await assertFails(updateDoc(doc(db, `tenants/${A}`), { ownerUid: 'x' }));
  });

  it('المدير يعدّل المنيو ويقرأ سجل التدقيق', async () => {
    const db = as('managerA', 'manager', A);
    await assertSucceeds(
      updateDoc(doc(db, `tenants/${A}/menuItems/coffee`), { pricePiasters: 3000 }),
    );
    await assertSucceeds(getDoc(doc(db, `tenants/${A}/auditLogs/l1`)));
  });

  it('لا يمكن تعديل جهاز مشغول ولا ربطه بجلسة يدويًا', async () => {
    const db = as('ownerA', 'owner', A);
    await assertFails(
      updateDoc(doc(db, `tenants/${A}/devices/busy`), {
        status: 'available',
        currentSessionId: null,
      }),
    );
    await assertFails(
      updateDoc(doc(db, `tenants/${A}/devices/d1`), { status: 'busy', currentSessionId: 'x' }),
    );
    await assertSucceeds(updateDoc(doc(db, `tenants/${A}/devices/d1`), { status: 'maintenance' }));
  });

  it('إنشاء الأجهزة عبر Function فقط (لفرض حد الباقة)', async () => {
    const db = as('ownerA', 'owner', A);
    await assertFails(
      setDoc(doc(db, `tenants/${A}/devices/new`), {
        label: 'x',
        typeId: 'ps5',
        status: 'available',
        currentSessionId: null,
      }),
    );
  });

  it('طلبات الدفع: المالك والأدمن يقرآن، والكاشير لا', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `tenants/${A}/paymentRequests/p1`), { status: 'pending' });
    });
    await assertSucceeds(getDoc(doc(as('ownerA', 'owner', A), `tenants/${A}/paymentRequests/p1`)));
    await assertSucceeds(
      getDoc(doc(as('root', 'super_admin', null), `tenants/${A}/paymentRequests/p1`)),
    );
    await assertFails(getDoc(doc(as('cashierA', 'cashier', A), `tenants/${A}/paymentRequests/p1`)));
    await assertFails(
      setDoc(doc(as('ownerA', 'owner', A), `tenants/${A}/paymentRequests/p2`), {
        status: 'approved',
      }),
    );
  });

  it('الاشتراك الموقوف = قراءة فقط', async () => {
    const db = as('ownerS', 'owner', 'S');
    await assertSucceeds(getDoc(doc(db, 'tenants/S')));
    await assertFails(
      setDoc(doc(db, 'tenants/S/devices/x'), {
        label: 'x',
        typeId: 't',
        status: 'available',
        currentSessionId: null,
      }),
    );
  });

  it('لا أحد يكتب الباقات إلا super_admin', async () => {
    await assertFails(setDoc(doc(as('ownerA', 'owner', A), 'plans/rules-test'), { name: 'pro' }));
    await assertSucceeds(
      setDoc(doc(as('root', 'super_admin', null), 'plans/rules-test'), { name: 'pro' }),
    );
  });
});

describe('قواعد الوكيل المحلي (المرحلة 4)', () => {
  const agent = (agentId = 'a1', tenantId = A) =>
    env
      .authenticatedContext(`agent:${agentId}`, { role: 'agent', tenantId, agentId })
      .firestore() as unknown as Firestore;

  beforeAll(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `tenants/${A}/agents/a1`), {
        name: 'لابتوب',
        lastHeartbeatAt: null,
        version: '1.0.0',
        online: false,
      });
      await setDoc(doc(db, `tenants/${A}/agents/a2`), {
        name: 'Pi',
        lastHeartbeatAt: null,
        version: '1.0.0',
        online: false,
      });
      await setDoc(doc(db, `tenants/${A}/deviceCommands/c1`), {
        deviceId: 'd1',
        action: 'power_on',
        status: 'pending',
        createdAt: new Date(),
        executedAt: null,
        error: null,
        sessionId: null,
        attempts: 0,
        agentId: null,
      });
    });
  });

  it('يقرأ الأجهزة والأوامر والجلسات فقط — لا الفواتير ولا محل آخر', async () => {
    await assertSucceeds(getDoc(doc(agent(), `tenants/${A}/devices/d1`)));
    await assertSucceeds(getDoc(doc(agent(), `tenants/${A}/deviceCommands/c1`)));
    await assertSucceeds(getDoc(doc(agent(), `tenants/${A}`)));
    await assertFails(getDoc(doc(agent(), `tenants/${A}/invoices/i1`)));
    await assertFails(getDoc(doc(agent(), `tenants/${B}/devices/d1`)));
  });

  it('يحدّث نتيجة الأمر فقط وباسمه', async () => {
    const ref = doc(agent(), `tenants/${A}/deviceCommands/c1`);
    await assertFails(updateDoc(ref, { action: 'power_off' }));
    await assertFails(updateDoc(ref, { status: 'done', agentId: 'a2' }));
    await assertSucceeds(
      updateDoc(ref, { status: 'done', executedAt: new Date(), attempts: 1, agentId: 'a1' }),
    );
  });

  it('يحدّث نبضه فقط، لا نبض وكيل آخر', async () => {
    await assertSucceeds(
      updateDoc(doc(agent(), `tenants/${A}/agents/a1`), {
        lastHeartbeatAt: new Date(),
        online: true,
      }),
    );
    await assertFails(updateDoc(doc(agent(), `tenants/${A}/agents/a2`), { online: true }));
    await assertFails(updateDoc(doc(agent(), `tenants/${A}/agents/a1`), { name: 'x' }));
  });

  it('المدير لا يضبط controller مباشرة، وأكواد الاقتران مغلقة', async () => {
    await assertFails(
      updateDoc(doc(as('ownerA', 'owner', A), `tenants/${A}/devices/d1`), {
        controller: { kind: 'tasmota', host: '1.2.3.4', port: null, deviceKey: null },
      }),
    );
    await assertSucceeds(
      updateDoc(doc(as('ownerA', 'owner', A), `tenants/${A}/devices/d1`), {
        status: 'maintenance',
      }),
    );
    await assertFails(getDoc(doc(as('ownerA', 'owner', A), 'pairingCodes/123456')));
    await assertFails(getDoc(doc(agent(), 'agentSecrets/a1')));
  });
});

describe('المرحلة 5: الطباعة والفروع والعملاء', () => {
  const agent = (agentId = 'a1') =>
    env
      .authenticatedContext(`agent:${agentId}`, { role: 'agent', tenantId: A, agentId })
      .firestore() as unknown as Firestore;

  beforeAll(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, `tenants/${A}/printJobs/p1`), {
        raster: 'AA==',
        widthPx: 576,
        heightPx: 1,
        status: 'pending',
        agentId: null,
      });
      await setDoc(doc(db, `tenants/${A}/customers/01001112222`), { name: 'أحمد', points: 10 });
    });
  });

  it('الوكيل يحدّث نتيجة الطباعة فقط، والموظف لا يكتب أوامر الطباعة', async () => {
    const ref = doc(agent(), `tenants/${A}/printJobs/p1`);
    await assertSucceeds(getDoc(ref));
    await assertFails(updateDoc(ref, { raster: 'BB==' }));
    await assertFails(updateDoc(ref, { status: 'done', agentId: 'a2' }));
    await assertSucceeds(updateDoc(ref, { status: 'done', executedAt: new Date(), agentId: 'a1' }));
    const cashier = as('cashierA', 'cashier', A);
    await assertSucceeds(getDoc(doc(cashier, `tenants/${A}/printJobs/p1`)));
    await assertFails(setDoc(doc(cashier, `tenants/${A}/printJobs/p2`), { status: 'pending' }));
    await assertFails(getDoc(doc(as('ownerB', 'owner', B), `tenants/${A}/printJobs/p1`)));
  });

  it('العملاء: قراءة لموظفي المحل فقط، والنقاط لا تُعدَّل مباشرة', async () => {
    const cashier = as('cashierA', 'cashier', A);
    await assertSucceeds(getDoc(doc(cashier, `tenants/${A}/customers/01001112222`)));
    await assertFails(
      updateDoc(doc(as('ownerA', 'owner', A), `tenants/${A}/customers/01001112222`), {
        points: 999,
      }),
    );
    await assertFails(getDoc(doc(agent(), `tenants/${A}/customers/01001112222`)));
  });

  it('المالك لا يغيّر تبعية الفرع (parentTenantId)', async () => {
    const owner = as('ownerA', 'owner', A);
    await assertFails(updateDoc(doc(owner, `tenants/${A}`), { parentTenantId: B }));
  });
});
