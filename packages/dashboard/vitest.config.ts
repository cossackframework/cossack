import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    // The served code imports project files through `@/`.
    resolve: { alias: { '@': fileURLToPath(new URL('./app/src', import.meta.url)) } },
    test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
