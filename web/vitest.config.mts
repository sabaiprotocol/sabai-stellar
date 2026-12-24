import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The kit imports names from a CommonJS package. A bundler resolves that; Node alone does not.
    server: { deps: { inline: [/@creit\.tech/] } },
  },
});
