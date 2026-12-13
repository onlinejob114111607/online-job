import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@playdesk/shared': fileURLToPath(
        new URL('../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    // الاختبارات تشترك في نفس قاعدة بيانات المحاكي
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
