# PlayDesk — نظام إدارة صالات البلايستيشن والكافيه

المرجع الكامل للمشروع: [`CLAUDE.md`](./CLAUDE.md).

## المتطلبات

- Node.js 22+ و pnpm (`corepack enable`)
- لمحاكيات Firebase واختبارات الـ Functions/القواعد: Java 21+ (`firebase-tools` مثبّت ضمن الحزم)

## أوامر سريعة (من هذا المجلد)

| الأمر                       | الوظيفة                                             |
| --------------------------- | --------------------------------------------------- |
| `pnpm install`              | تثبيت كل الحزم                                      |
| `pnpm dev`                  | تشغيل تطبيق المحل                                   |
| `pnpm test`                 | اختبارات Vitest (منطق التسعير، يوم العمل، المخططات) |
| `pnpm typecheck`            | فحص TypeScript لكل الحزم                            |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                                   |
| `pnpm build`                | بناء الواجهة والـ Functions                         |
| `pnpm emulators`            | تشغيل محاكيات Firebase                              |

## البنية

| المسار            | المحتوى                                                    |
| ----------------- | ---------------------------------------------------------- |
| `packages/shared` | الأنواع، Zod schemas، محرك التسعير، يوم العمل، أدوات المال |
| `apps/web`        | تطبيق المحل (React PWA)                                    |
| `functions`       | Cloud Functions                                            |
| `firestore.rules` | قواعد الأمان (مبدئية: كل الكتابة ممنوعة حتى المرحلة 1)     |
