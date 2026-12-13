# apps/web — تطبيق المحل

تطبيق React + Vite + TypeScript + Tailwind، واجهة عربية RTL بخط Cairo.

## التشغيل

```bash
# من جذر playdesk/
pnpm install
cp .env.example apps/web/.env.local   # ثم عدّل القيم
pnpm dev                              # http://localhost:5173
```

للعمل على محاكيات Firebase المحلية (تحتاج Java و firebase-tools):

```bash
pnpm emulators        # Auth + Firestore + Functions + واجهة المحاكي على :4000
```

واضبط `VITE_USE_EMULATORS=true` في `.env.local`.

## البناء

```bash
pnpm --filter @playdesk/web build   # الناتج في apps/web/dist
```

## الشاشات

تسجيل الدخول/محل جديد ← فتح الوردية ← لوحة الأجهزة (بدء، إيقاف، نقل، تمديد، طلبات، إنهاء، دفع وفاتورة) ← الكافيه (طلبات مستقلة) ← إغلاق الوردية ← التقرير اليومي والإعدادات (للمالك/المدير).

## العمل دون اتصال

- Firestore بذاكرة محلية دائمة.
- عمليات الجلسات والطلبات تُحفظ في IndexedDB (`src/store/queue.ts`) وتُرسل عند عودة النت، مع شريط "غير متصل — X عمليات بانتظار المزامنة".
- كل عملية تحمل `opId` فلا تتكرر على السيرفر مهما أُعيد إرسالها.

## الهيكل

| المسار                 | المحتوى                                |
| ---------------------- | -------------------------------------- |
| `src/i18n/ar.ts`       | كل النصوص العربية                      |
| `src/lib/api.ts`       | استدعاء الـ Callables + الطابور        |
| `src/lib/firestore.ts` | مستمعات حية مع تحقق Zod                |
| `src/store/`           | حالة الدخول، المحل، الطابور، التنبيهات |
| `src/screens/`         | الشاشات                                |
