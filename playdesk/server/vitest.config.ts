import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const adminUrl = new URL(
  process.env.PG_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres',
);
adminUrl.pathname = `/${process.env.PG_TEST_DB ?? 'playdesk_test'}`;

export default defineConfig({
  resolve: {
    alias: {
      '@playdesk/shared': fileURLToPath(
        new URL('../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    globalSetup: ['./test/global-setup.ts'],
    env: { DATABASE_URL: adminUrl.toString() },
    // الاختبارات تشترك في نفس قاعدة البيانات
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
