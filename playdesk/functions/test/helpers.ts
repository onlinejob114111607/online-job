import { randomUUID } from 'node:crypto';
import { paths } from '@playdesk/shared';
import { auth, db } from '../src/lib/admin';
import type { Caller } from '../src/lib/caller';
import { registerTenant, createStaff } from '../src/handlers/tenants';
import { openShift } from '../src/handlers/shifts';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('شغّل الاختبارات عبر: pnpm --filter @playdesk/functions test (يحتاج المحاكي)');
}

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

/** محل تجريبي كامل: PS5 (40/60 ج)، PS4 (30/45 ج)، منيو، مالك وكاشير بورديات مفتوحة. */
export async function setupTenant(): Promise<TestTenant> {
  const email = `owner-${randomUUID()}@test.local`;
  const user = await auth.createUser({ email, password: 'secret123' });
  const { tenantId } = await registerTenant(
    { uid: user.uid, token: {}, email },
    {
      tenantName: 'مكانك',
      ownerName: 'صاحب المحل',
      phone: '01000000000',
      deviceTypes: [
        { name: 'PS5', rates: { single: 4000, multi: 6000 }, count: 2 },
        { name: 'PS4', rates: { single: 3000, multi: 4500 }, count: 2 },
      ],
    },
  );
  const owner: Caller = { uid: user.uid, role: 'owner', tenantId };

  const { uid: cashierUid } = await createStaff(owner, {
    displayName: 'كاشير',
    email: `cashier-${randomUUID()}@test.local`,
    password: 'secret123',
    role: 'cashier',
  });
  const cashier: Caller = { uid: cashierUid, role: 'cashier', tenantId };

  const devicesSnap = await db.collection(paths.devices(tenantId)).get();
  const devices = Object.fromEntries(devicesSnap.docs.map((d) => [d.get('label') as string, d.id]));

  const cat = await db
    .collection(paths.menuCategories(tenantId))
    .add({ name: 'مشروبات', sortOrder: 0 });
  const item = (name: string, pricePiasters: number) =>
    db.collection(paths.menuItems(tenantId)).add({
      name,
      categoryId: cat.id,
      pricePiasters,
      active: true,
      stockItemId: null,
      stockQtyPerUnit: 0,
    });
  const coffee = await item('قهوة', 2500);
  const pepsi = await item('بيبسي', 1500);

  const { shiftId } = await openShift(owner, { ...op(), openingCashPiasters: 0 });
  const { shiftId: cashierShiftId } = await openShift(cashier, {
    ...op(),
    openingCashPiasters: 10_000,
  });

  return {
    tenantId,
    owner,
    cashier,
    devices,
    menu: { coffee: coffee.id, pepsi: pepsi.id },
    shiftId,
    cashierShiftId,
  };
}

export async function doc(path: string) {
  return (await db.doc(path).get()).data();
}
