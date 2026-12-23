import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The root has no tests. This stops an editor from running the Playwright files.
    include: ['.vitest-root-disabled/**/*.test.ts'],
  },
});
