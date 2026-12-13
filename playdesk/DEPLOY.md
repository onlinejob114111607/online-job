# دليل نشر PlayDesk على Firebase (الإنتاج)

> كل الأوامر من مجلد `playdesk/`. المتطلبات: Node 22، pnpm (`corepack enable`)، وحساب Google.

## 1. مشروع Firebase

1. من [console.firebase.google.com](https://console.firebase.google.com) أنشئ مشروعًا (مثلًا `playdesk-prod`)، واختر منطقة Firestore **`eur3` أو `europe-west1`** (الأقرب لمصر، والـ Functions مضبوطة على `europe-west1`).
2. فعّل خطة **Blaze** (الدفع حسب الاستخدام): مطلوبة لـ Cloud Functions والمهام المجدولة. الاستهلاك لمحل أو عدة محلات يبقى غالبًا داخل الحصة المجانية؛ ضع تنبيه ميزانية (Budget alert) من Google Cloud Billing.
3. **Authentication ← Sign-in method:** فعّل Email/Password.
4. **Firestore Database:** أنشئ قاعدة بوضع Production (القواعد تُنشر من المستودع).
5. **Storage:** فعّله (لصور إثبات التحويل).
6. **Project settings ← Your apps ← Web app:** أنشئ تطبيق ويب وانسخ قيم الإعداد (apiKey, authDomain, projectId, storageBucket, appId).

### صلاحية إصدار توكنات الوكيل المحلي

دالة `pairAgent` و `agentToken` تصدران Custom Tokens. في Google Cloud Console ← IAM أعطِ حساب الخدمة الافتراضي للـ Functions
(`<project-number>-compute@developer.gserviceaccount.com`) دور **Service Account Token Creator**. بدونها يفشل ربط الوكيل.

## 2. ربط المستودع بالمشروع

```bash
pnpm install
npx firebase login
npx firebase use --add                  # اختر المشروع وسمّه prod
# مواقع الاستضافة الثلاثة (أنشئ الموقعين الإضافيين من Hosting ← Add another site أو بالأمر):
npx firebase hosting:sites:create <project-id>-admin
npx firebase hosting:sites:create <project-id>-landing
npx firebase target:apply hosting web     <project-id>
npx firebase target:apply hosting admin   <project-id>-admin
npx firebase target:apply hosting landing <project-id>-landing
```

> صفحة الهبوط تستنتج رابط التطبيق من اسم موقعها (`xxx-landing.web.app` ← `xxx.web.app`)؛ لو استخدمت دومين خاص عدّل `APP_URL` في `apps/landing/index.html`.

## 3. ملفات البيئة (لا تُرفع للمستودع)

```bash
cp .env.example apps/web/.env.local       # قيم تطبيق الويب + VITE_USE_EMULATORS=false
cp apps/admin/.env.example apps/admin/.env.local
cp functions/.env.example functions/.env  # اختياري: Paymob
```

- `VITE_USE_EMULATORS=false` في الإنتاج.
- `VITE_PAY_INSTAPAY` / `VITE_PAY_VODAFONE_CASH`: أرقام استلام تحويلات الاشتراك.
- Paymob (اختياري): املأ المفاتيح في `functions/.env` واجعل `PAYMOB_ENABLED=true`، ثم `VITE_PAYMOB_ENABLED=true` في الويب.
  بعد أول نشر ضع رابط `paymobWebhook` في `PAYMOB_NOTIFICATION_URL` وفي لوحة Paymob (Transaction processed callback) ثم انشر الـ Functions مرة أخرى.

## 4. البناء والنشر

```bash
pnpm lint && pnpm typecheck && pnpm test    # اختبارات Functions تحتاج Java 21+
pnpm build
npx firebase deploy                          # القواعد + الفهارس + Functions + Storage + الاستضافة
```

نشر جزئي: `npx firebase deploy --only hosting:web` أو `--only functions` أو `--only firestore:rules`.
الفهارس المركّبة قد تأخذ بضع دقائق لتصبح جاهزة بعد أول نشر.

## 5. حساب مدير النظام (Super Admin)

```bash
# حساب خدمة: Project settings ← Service accounts ← Generate new private key (احفظه خارج المستودع)
GOOGLE_APPLICATION_CREDENTIALS=~/keys/playdesk-sa.json GCLOUD_PROJECT=<project-id> \
  node functions/scripts/create-super-admin.mjs admin@example.com 'كلمة-مرور-قوية'
```

السكربت يزرع الباقات الافتراضية (ستارتر/برو/بيزنس) إن لم تكن موجودة. ادخل بعدها لوحة الأدمن على `https://<project-id>-admin.web.app`.

## 6. أول محل («مكانك»)

1. صاحب المحل يفتح `https://<project-id>.web.app`، ينشئ حسابًا، ويكمل التسجيل (الأجهزة والأسعار) — تبدأ تجربة 14 يومًا على برو.
2. من الإعدادات: المنيو، الموظفون، وتثبيت التطبيق على اللابتوب (PWA: زر التثبيت في شريط العنوان).
3. للتحكم الذكي (باقة بيزنس): اتبع `agent/README.md` و `firmware/README.md`.

## 7. النشر التلقائي من GitHub (اختياري)

- `.github/workflows/playdesk-ci.yml` يشغّل الفحص والاختبارات على كل تعديل داخل `playdesk/`.
- `.github/workflows/playdesk-deploy.yml` نشر يدوي من تبويب Actions. يحتاج في إعدادات الريبو:
  - Secret `FIREBASE_SERVICE_ACCOUNT` (JSON حساب خدمة بدور Firebase Admin + Cloud Functions Admin + Service Account User).
  - Secret `PLAYDESK_FUNCTIONS_ENV` (اختياري، محتوى `functions/.env`).
  - Variables: `FIREBASE_PROJECT_ID` وقيم `VITE_*`.

> تنبيه: هذا المستودع يُنشر أيضًا على GitHub Pages، وأي ملف في `playdesk/` مرئي للعامة إن كان الريبو عامًا. لا تضع أي مفاتيح في ملفات مرفوعة.

## 8. ما بعد النشر

- **النسخ الاحتياطي:** فعّل Firestore scheduled backups (Firestore ← Disaster recovery) يوميًا.
- **المراقبة:** Functions ← Logs؛ و `updateSubscriptions` تعمل يوميًا 00:10 و `fixedSessionsTick` كل دقيقة.
- **الدومين:** Hosting ← Add custom domain لكل موقع.
