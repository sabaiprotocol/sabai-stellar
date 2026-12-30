import { defineConfig } from 'vitest/config';

/**
 * Integration tests: a real PostgreSQL, with the migrations of this package.
 *
 *   INT_DATABASE_URL=postgresql://.../<name>_int npm run test:int
 *
 * The tests delete all rows. They refuse a database whose name does not end
 * in `_int`.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.int.spec.ts'],
    setupFiles: ['./test/setup.ts'],
    globalSetup: ['./test/int-database.ts'],
    // All files use one database.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
