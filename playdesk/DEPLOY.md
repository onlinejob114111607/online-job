# دليل نشر PlayDesk على Supabase (الإنتاج)

> كل الأوامر من مجلد `playdesk/`. المتطلبات: Node 22، pnpm (`corepack enable`)، وحساب على [supabase.com](https://supabase.com).
> الـ CLI يُشغَّل بـ `npx supabase …` (لا يحتاج تثبيتًا).

**لماذا Supabase؟** قاعدة Postgres حقيقية بدون عدّاد قراءات: الخطة المجانية والمدفوعة تُحسب بحجم القاعدة والتخزين،
وليس بعدد مرات القراءة — فلوحة الأجهزة الحية لا تستهلك حصة مهما فُتحت.

## 1. مشروع Supabase

1. من [supabase.com/dashboard](https://supabase.com/dashboard) أنشئ مشروعًا (مثلًا `playdesk-prod`)، واختر المنطقة **Frankfurt (eu-central-1)** — الأقرب لمصر. احفظ كلمة مرور القاعدة.
2. **Authentication ← Sign In / Providers ← Email:** فعّله، و**أوقف** "Confirm email" (حسابات الموظفين يُنشئها المالك من التطبيق).
3. **Authentication ← URL Configuration:** ضع رابط تطبيق المحل في Site URL.
4. **Project Settings ← API:** انسخ `Project URL` ومفتاح `anon` (عام) — ومفتاح `service_role` (سري: لا يوضع في أي واجهة ولا في المستودع).

## 2. قاعدة البيانات والدالة

```bash
pnpm install
npx supabase login
npx supabase link --project-ref <project-ref>        # من رابط المشروع
npx supabase db push                                 # المخطط + RLS + الباقات + المهام المجدولة

# أسرار الدالة (انظر server/.env.example)
cp server/.env.example server/.env                   # املأ CRON_SECRET (openssl rand -hex 32) و Paymob إن وُجد
npx supabase secrets set --env-file server/.env

pnpm --filter @playdesk/server build                 # يجمّع السيرفر في supabase/functions/api/server.js
npx supabase functions deploy api --no-verify-jwt    # الدالة تتحقق من المستخدم بنفسها
```

### المهام المجدولة (مرة واحدة)

`db push` يجدول مهمتين عبر pg_cron: فحص الجلسات الثابتة كل دقيقة، وتحديث الاشتراكات يوميًا 00:10 بتوقيت القاهرة.
تحتاجان رابط المشروع وسر المهام في Vault. من **SQL Editor** شغّل:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'playdesk_project_url');
select vault.create_secret('<نفس قيمة CRON_SECRET>', 'playdesk_cron_secret');
```

لو لم تُفعَّل pg_cron / pg_net تلقائيًا: **Database ← Extensions** فعّلهما ثم أعد `npx supabase db push`
(أو شغّل محتوى `supabase/migrations/20261213000200_cron.sql` من SQL Editor).
للتأكد: `select * from cron.job_run_details order by start_time desc limit 5;`

## 3. حساب مدير النظام (Super Admin)

```bash
SUPABASE_URL=https://<project-ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service_role> \
  node server/scripts/create-super-admin.mjs admin@example.com 'كلمة-مرور-قوية'
```

لا تحفظ مفتاح `service_role` في ملف داخل المستودع؛ مرّره في سطر الأمر فقط.

## 4. الواجهات

```bash
cp .env.example apps/web/.env.local          # VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY + أرقام التحويل
cp apps/admin/.env.example apps/admin/.env.local
pnpm lint && pnpm typecheck && pnpm test     # اختبارات السيرفر تحتاج Postgres محلي (PG_ADMIN_URL)
pnpm build
```

الناتج ملفات ثابتة — ارفعها على أي استضافة (Cloudflare Pages / Netlify / Vercel، كلها مجانية لهذا الحجم):

| الموقع      | المجلد            | ملاحظة                                                               |
| ----------- | ----------------- | -------------------------------------------------------------------- |
| تطبيق المحل | `apps/web/dist`   | فعّل إعادة توجيه كل المسارات إلى `/index.html` (SPA)                  |
| لوحة الأدمن | `apps/admin/dist` |                                                                      |
| صفحة الهبوط | `apps/landing`    | تستنتج رابط التطبيق `app.<domain>`، أو عدّل `APP_URL` في `index.html` |

بعدها أضف رابط تطبيق المحل ولوحة الأدمن في **Authentication ← URL Configuration**.

### Paymob (اختياري)

اجعل `PAYMOB_ENABLED=true` في `server/.env` و `VITE_PAYMOB_ENABLED=true` في الويب، وضع
`https://<project-ref>.supabase.co/functions/v1/api/paymob-webhook` في `PAYMOB_NOTIFICATION_URL`
وفي لوحة Paymob (Transaction processed callback)، ثم أعد `supabase secrets set`.

## 5. أول محل («مكانك»)

1. صاحب المحل يفتح تطبيق المحل، ينشئ حسابًا، ويكمل التسجيل (الأجهزة والأسعار) — تبدأ تجربة 14 يومًا على برو.
2. من الإعدادات: المنيو، الموظفون، وتثبيت التطبيق على اللابتوب (PWA: زر التثبيت في شريط العنوان).
3. للتحكم الذكي (باقة بيزنس): اتبع `agent/README.md` و `firmware/README.md`.

## 6. النشر التلقائي من GitHub (اختياري)

- `.github/workflows/playdesk-ci.yml` يشغّل الفحص والاختبارات (مع خدمة Postgres) على كل تعديل داخل `playdesk/`.
- `.github/workflows/playdesk-deploy.yml` نشر يدوي من تبويب Actions (migrations + الدالة وأسرارها، ويرفع الواجهات كـ Artifacts). يحتاج في إعدادات الريبو:
  - Secrets: `SUPABASE_ACCESS_TOKEN` و `SUPABASE_DB_PASSWORD` و `PLAYDESK_SERVER_ENV` (محتوى `server/.env`).
  - Variables: `SUPABASE_PROJECT_REF` وقيم `VITE_*`.

> تنبيه: هذا المستودع يُنشر أيضًا على GitHub Pages، وأي ملف في `playdesk/` مرئي للعامة إن كان الريبو عامًا. لا تضع أي مفاتيح في ملفات مرفوعة.

## 7. ما بعد النشر

- **النسخ الاحتياطي:** الخطة المجانية تحتفظ بنسخ يومية محدودة؛ للإنتاج فعّل Point-in-Time Recovery (خطة Pro)، أو صدّر دوريًا بـ `npx supabase db dump`.
- **المراقبة:** Edge Functions ← api ← Logs، و `cron.job_run_details` للمهام المجدولة.
- **تنبيه الخطة المجانية:** المشروع المجاني يتوقف مؤقتًا بعد أسبوع بلا نشاط — محل يعمل يوميًا لن يتأثر، لكن مشروع تجريبي مهمل قد يحتاج "Restore".
