# PlayDesk — نظام إدارة صالات البلايستيشن والكافيه

المرجع الكامل للمشروع: [`CLAUDE.md`](./CLAUDE.md).

## المتطلبات

- Node.js 22+ و pnpm (`corepack enable`)
- لاختبارات السيرفر وقواعد RLS: Postgres 15+ محلي (`PG_ADMIN_URL`، الافتراضي `postgres://postgres:postgres@localhost:5432/postgres`)

## أوامر سريعة (من هذا المجلد)

| الأمر                       | الوظيفة                                             |
| --------------------------- | --------------------------------------------------- |
| `pnpm install`              | تثبيت كل الحزم                                      |
| `pnpm dev`                  | تشغيل تطبيق المحل                                   |
| `pnpm test`                 | اختبارات Vitest (منطق التسعير، يوم العمل، المخططات) |
| `pnpm typecheck`            | فحص TypeScript لكل الحزم                            |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                                   |
| `pnpm build`                | بناء الواجهات والوكيل وحزمة Edge Function           |

## البنية

| المسار            | المحتوى                                                     |
| ----------------- | ----------------------------------------------------------- |
| `packages/shared` | الأنواع، Zod schemas، محرك التسعير، يوم العمل، أدوات المال  |
| `apps/web`        | تطبيق المحل (React PWA)                                     |
| `server`          | منطق السيرفر (Edge Function `api`) + اختباراته على Postgres |
| `supabase`        | المخطط وقواعد RLS (`migrations`) + الدالة + إعداد CLI       |
| `apps/admin`      | لوحة Super Admin                                            |
| `apps/landing`    | صفحة الهبوط التسويقية                                       |
| `agent`           | الوكيل المحلي للتحكم بالشاشات والطباعة الحرارية             |
| `firmware`        | فيرموير ESP32 للريليه                                       |

## النشر

راجع [`DEPLOY.md`](./DEPLOY.md) لخطوات النشر على Supabase خطوة بخطوة.
