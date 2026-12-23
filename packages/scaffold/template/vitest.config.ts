import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Does not use vite.config.ts, because Cloudflare's plugin does not work with Vitest.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
  },
});
