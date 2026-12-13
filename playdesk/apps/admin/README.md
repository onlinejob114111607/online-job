# لوحة الأدمن — `apps/admin`

لوحة صاحب النظام (`super_admin`): المحلات واشتراكاتها، مراجعة صور التحويلات، الباقات، والإحصائيات (MRR، النشطة، التجارب).

## التشغيل محليًا

```bash
# من مجلد playdesk
pnpm install
cp apps/admin/.env.example apps/admin/.env.local   # نفس VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY الخاصة بـ apps/web

# إنشاء حساب مدير النظام (مرة واحدة) — المفتاح service_role لا يوضع في أي ملف داخل المستودع
SUPABASE_URL=https://<project-ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
  node server/scripts/create-super-admin.mjs admin@example.com 'Admin12345'

pnpm --filter @playdesk/admin dev                   # http://localhost:5174
```

## البناء والنشر

```bash
pnpm --filter @playdesk/admin build     # الناتج في apps/admin/dist
```

ارفع `dist` على أي استضافة ملفات ثابتة (Netlify / Vercel / Cloudflare Pages). التفاصيل في `../../DEPLOY.md`.

## الأمان

- الدخول مقصور على الحسابات التي `app_metadata.role = super_admin` (يضبطه السيرفر فقط).
- قراءة كل المحلات وطلبات الدفع وكتابة الباقات تسمح بها قواعد RLS لهذا الدور فقط.
- عمليات الاشتراك تمر عبر Edge Function `api` (`adminSetSubscription`، `adminReviewPayment`) التي تتحقق من الدور على السيرفر.
- صور التحويلات تُعرض بروابط موقّعة مؤقتة (10 دقائق) من bucket `payments` الخاص.
