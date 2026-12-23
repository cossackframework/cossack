/// <reference types="vitest" />
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The live RomeDB suites time out when many files run beside them.
const testWorkerLimit = 8;

export default defineConfig({
    // The framework's plugin registry imports a virtual module that only the build provides.
    resolve: { alias: {
        'virtual:cossack-plugins': fileURLToPath(new URL('./tests/stubs/cossack-plugins.ts', import.meta.url)),
        'virtual:cossack-pages': fileURLToPath(new URL('./tests/stubs/cossack-pages.ts', import.meta.url)),
        'virtual:cossack-page-files': fileURLToPath(new URL('./tests/stubs/cossack-page-files.ts', import.meta.url)),
        // The served code imports project files through `@/`. Here the project is the development app.
        '@': fileURLToPath(new URL('./app/src', import.meta.url)),
    } },
    test: {
        include: ['tests/**/*.test.ts', 'app/tests/**/*.test.ts'],
        environment: 'node',
        testTimeout: 30_000,
        hookTimeout: 60_000,
        ...(availableParallelism() - 1 > testWorkerLimit ? { maxWorkers: testWorkerLimit } : {}),
    },
});
