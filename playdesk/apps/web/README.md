# apps/web — تطبيق المحل

تطبيق React + Vite + TypeScript + Tailwind، واجهة عربية RTL بخط Cairo.

## التشغيل

```bash
# من جذر playdesk/
pnpm install
cp .env.example apps/web/.env.local   # ثم عدّل القيم
pnpm dev                              # http://localhost:5173
```

الواجهة تتصل بمشروع Supabase المحدد في `.env.local` (`VITE_SUPABASE_URL` و `VITE_SUPABASE_ANON_KEY`).
للتطوير المحلي الكامل يمكن تشغيل Supabase محليًا (يحتاج Docker):

```bash
pnpm supabase start                 # Postgres + Auth + Realtime + Storage على :54321
pnpm supabase functions serve api   # بعد: pnpm --filter @playdesk/server build
```

وضع الرابط والمفتاح اللذين يطبعهما `supabase start` في `.env.local`.

## البناء

```bash
pnpm --filter @playdesk/web build   # الناتج في apps/web/dist
```

## الشاشات

تسجيل الدخول/محل جديد ← فتح الوردية ← لوحة الأجهزة (بدء، إيقاف، نقل، تمديد، طلبات، إنهاء، دفع وفاتورة) ← الكافيه (طلبات مستقلة) ← إغلاق الوردية ← التقرير اليومي والإعدادات (للمالك/المدير).

حسب الباقة والدور تظهر أيضًا: الحجوزات (VIP)، المخزون، المصاريف، التقارير الكاملة، سجل التدقيق، الاشتراك،
العملاء (الولاء)، لوحة المالك (موبايل)، التحكم الذكي، الفروع، وزر الطابعة الحرارية في الفاتورة.

## متغيرات البيئة

انظر `../../.env.example`. خطوات النشر في `../../DEPLOY.md`.

## العمل دون اتصال

- آخر نتيجة لكل استعلام تُحفظ محليًا (`src/lib/db.ts`) فتظهر الشاشة فورًا وتعمل بدون نت، وتتحدث حيًا عبر Supabase Realtime.
- عمليات الجلسات والطلبات تُحفظ في IndexedDB (`src/store/queue.ts`) وتُرسل عند عودة النت، مع شريط "غير متصل — X عمليات بانتظار المزامنة".
- كل عملية تحمل `opId` فلا تتكرر على السيرفر مهما أُعيد إرسالها.

## الهيكل

| المسار                | المحتوى                                |
| --------------------- | -------------------------------------- |
| `src/i18n/ar.ts`      | كل النصوص العربية                      |
| `src/lib/api.ts`      | استدعاء Edge Function "api" + الطابور  |
| `src/lib/db.ts`       | استعلامات حية (Realtime) مع تحقق Zod   |
| `src/lib/supabase.ts` | عميل Supabase                          |
| `src/store/`          | حالة الدخول، المحل، الطابور، التنبيهات |
| `src/screens/`        | الشاشات                                |
