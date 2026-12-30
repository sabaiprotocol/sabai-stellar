import { defineConfig } from 'vitest/config';

/** Unit tests: no database and no network. */
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'openapi/**/*.spec.ts'],
    exclude: ['src/**/*.int.spec.ts', '**/node_modules/**'],
    setupFiles: ['./test/setup.ts'],
  },
});
