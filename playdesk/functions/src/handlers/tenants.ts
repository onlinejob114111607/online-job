import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  DEFAULT_PLANS,
  DEFAULT_TENANT_SETTINGS,
  paths,
  TRIAL_DAYS,
  TRIAL_PLAN,
  type CreateStaffInput,
  type RegisterTenantInput,
} from '@playdesk/shared';
import { auth, db } from '../lib/admin';
import type { AuthInfo, Caller } from '../lib/caller';
import { fail } from '../lib/errors';
import { assertUserLimit } from './subscriptions';

const MAX_DEVICES_ON_REGISTER = 60;

/** تسجيل محل جديد (Onboarding): ينشئ المحل والأجهزة والأسعار، ويجعل المستخدم مالكًا. */
export async function registerTenant(
  user: AuthInfo & { email?: string | undefined },
  input: RegisterTenantInput,
): Promise<{ tenantId: string }> {
  if (user.token.tenantId) fail('already-exists', 'هذا الحساب مرتبط بمحل بالفعل');
  const totalDevices = input.deviceTypes.reduce((n, t) => n + t.count, 0);
  if (totalDevices < 1) fail('invalid-argument', 'أضف جهازًا واحدًا على الأقل');
  if (totalDevices > MAX_DEVICES_ON_REGISTER) fail('invalid-argument', 'عدد الأجهزة كبير جدًا');

  const userRef = db.doc(paths.user(user.uid));
  const tenantRef = db.collection(paths.tenants()).doc();
  const tenantId = tenantRef.id;
  const now = Date.now();
  const trialEnd = Timestamp.fromMillis(now + TRIAL_DAYS * 24 * 60 * 60 * 1000);

  await db.runTransaction(async (tx) => {
    const planRefs = Object.keys(DEFAULT_PLANS).map((id) => db.doc(paths.plan(id)));
    const [existingUser, ...plans] = await tx.getAll(userRef, ...planRefs);
    if (existingUser?.exists && existingUser.get('tenantId')) {
      fail('already-exists', 'هذا الحساب مرتبط بمحل بالفعل');
    }
    plans.forEach((snap, i) => {
      if (!snap.exists) {
        const plan = Object.values(DEFAULT_PLANS)[i];
        if (plan) tx.set(snap.ref, plan);
      }
    });

    tx.set(tenantRef, {
      name: input.tenantName,
      phone: input.phone,
      address: input.address ?? null,
      logoUrl: null,
      ownerUid: user.uid,
      settings: DEFAULT_TENANT_SETTINGS,
      subscription: {
        planId: TRIAL_PLAN,
        status: 'trial',
        trialEndsAt: trialEnd,
        currentPeriodEnd: trialEnd,
        graceDays: 3,
        period: 'monthly',
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    let sortOrder = 0;
    input.deviceTypes.forEach((type, typeIndex) => {
      const typeRef = db.collection(paths.deviceTypes(tenantId)).doc();
      tx.set(typeRef, { name: type.name, rates: type.rates, sortOrder: typeIndex });
      for (let i = 1; i <= type.count; i++) {
        tx.set(db.collection(paths.devices(tenantId)).doc(), {
          label: `${type.name} - ${i}`,
          typeId: typeRef.id,
          status: 'available',
          currentSessionId: null,
          controller: null,
          sortOrder: sortOrder++,
        });
      }
    });

    tx.set(db.doc(`${paths.counters(tenantId)}/invoiceNumber`), { value: 0 });
    tx.set(userRef, {
      displayName: input.ownerName,
      phone: input.phone,
      email: user.email ?? null,
      tenantId,
      role: 'owner',
      active: true,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  await auth.setCustomUserClaims(user.uid, { role: 'owner', tenantId });
  return { tenantId };
}

/** إضافة موظف (مدير أو كاشير) — للمالك فقط. */
export async function createStaff(
  caller: Caller,
  input: CreateStaffInput,
): Promise<{ uid: string }> {
  await assertUserLimit(caller.tenantId);
  let uid: string;
  try {
    const created = await auth.createUser({
      email: input.email,
      password: input.password,
      displayName: input.displayName,
    });
    uid = created.uid;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'auth/email-already-exists')
      fail('already-exists', 'البريد الإلكتروني مستخدم بالفعل');
    throw e;
  }
  await auth.setCustomUserClaims(uid, { role: input.role, tenantId: caller.tenantId });
  await db.doc(paths.user(uid)).set({
    displayName: input.displayName,
    phone: null,
    email: input.email,
    tenantId: caller.tenantId,
    role: input.role,
    active: true,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { uid };
}
