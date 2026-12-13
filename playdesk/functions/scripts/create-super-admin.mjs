/* global process, console */
// إنشاء حساب مدير النظام (super_admin) وزرع الباقات الافتراضية إن لم توجد.
//
// الاستخدام (من مجلد playdesk):
//   مع المحاكي:   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
//                 GCLOUD_PROJECT=demo-playdesk node functions/scripts/create-super-admin.mjs admin@example.com 'كلمة-مرور-قوية'
//   مع الإنتاج:   GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json GCLOUD_PROJECT=<project-id> \
//                 node functions/scripts/create-super-admin.mjs admin@example.com 'كلمة-مرور-قوية'
//
// ملف حساب الخدمة سرّي: لا ترفعه للمستودع أبدًا.
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const [email, password, displayName = 'مدير النظام'] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
  console.error('الاستخدام: node create-super-admin.mjs <email> <password ≥ 8 أحرف> [الاسم]');
  process.exit(1);
}

const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
initializeApp(projectId ? { projectId } : undefined);
const auth = getAuth();
const db = getFirestore();

const PLANS = {
  starter: {
    name: 'starter',
    displayName: 'ستارتر',
    priceMonthlyPiasters: 30000,
    priceYearlyPiasters: 300000,
    limits: { maxDevices: 6, maxUsers: 2, maxBranches: 1 },
    features: {
      inventory: false,
      vip: false,
      shifts: false,
      fullReports: false,
      multiBranch: false,
      ownerApp: false,
      loyalty: false,
      printing: false,
      smartControl: false,
    },
    active: true,
  },
  pro: {
    name: 'pro',
    displayName: 'برو',
    priceMonthlyPiasters: 60000,
    priceYearlyPiasters: 600000,
    limits: { maxDevices: 15, maxUsers: 5, maxBranches: 1 },
    features: {
      inventory: true,
      vip: true,
      shifts: true,
      fullReports: true,
      multiBranch: false,
      ownerApp: false,
      loyalty: false,
      printing: false,
      smartControl: false,
    },
    active: true,
  },
  business: {
    name: 'business',
    displayName: 'بيزنس',
    priceMonthlyPiasters: 100000,
    priceYearlyPiasters: 1000000,
    limits: { maxDevices: null, maxUsers: null, maxBranches: 10 },
    features: {
      inventory: true,
      vip: true,
      shifts: true,
      fullReports: true,
      multiBranch: true,
      ownerApp: true,
      loyalty: true,
      printing: true,
      smartControl: true,
    },
    active: true,
  },
};

let user;
try {
  user = await auth.getUserByEmail(email);
  console.log('الحساب موجود، سيتم ترقيته:', user.uid);
} catch {
  user = await auth.createUser({ email, password, displayName });
  console.log('تم إنشاء الحساب:', user.uid);
}

await auth.setCustomUserClaims(user.uid, { role: 'super_admin', tenantId: null });
await db.doc(`users/${user.uid}`).set({
  displayName,
  phone: null,
  email,
  tenantId: null,
  role: 'super_admin',
  active: true,
  createdAt: FieldValue.serverTimestamp(),
});

for (const [id, plan] of Object.entries(PLANS)) {
  const ref = db.doc(`plans/${id}`);
  if (!(await ref.get()).exists) {
    await ref.set(plan);
    console.log('زُرعت الباقة:', id);
  }
}
console.log('تم ✓ — سجّل الدخول في لوحة الأدمن بهذا البريد.');
