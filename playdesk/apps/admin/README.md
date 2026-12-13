# لوحة الأدمن — `apps/admin`

لوحة صاحب النظام (`super_admin`): المحلات واشتراكاتها، مراجعة صور التحويلات، الباقات، والإحصائيات (MRR، النشطة، التجارب).

## التشغيل محليًا

```bash
# من مجلد playdesk
pnpm install
pnpm --filter @playdesk/functions build
pnpm emulators            # في نافذة منفصلة

# إنشاء حساب مدير النظام على المحاكي
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
GCLOUD_PROJECT=demo-playdesk node functions/scripts/create-super-admin.mjs admin@example.com 'Admin12345'

cp apps/admin/.env.example apps/admin/.env.local   # أو نفس قيم apps/web
pnpm --filter @playdesk/admin dev                   # http://localhost:5174
```

## البناء والنشر

```bash
pnpm --filter @playdesk/admin build
firebase deploy --only hosting:admin
```

الدخول مقصور على حسابات claim `role = super_admin`، وكل عمليات الاشتراك تمر عبر Callables
(`adminSetSubscription`، `adminReviewPayment`) التي تتحقق من الدور على السيرفر.
