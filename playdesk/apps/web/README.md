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

> الحالة الحالية (المرحلة 0): الصفحة تعرض معاينة لمحرك التسعير ببيانات تجريبية.
