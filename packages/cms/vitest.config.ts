/// <reference types="vitest" />
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Vitest starts one worker for each core but one. The longest files of this suite are
// the live RomeDB suites, and each of them runs slower when many files run beside it.
// On 80 cores, eight workers finish the suite in 103 s and Vitest's 79 in 169 s, where
// a search test reached its 120 s limit. `--maxWorkers` and `VITEST_MAX_WORKERS` still
// replace this value.
const testWorkerLimit = 8;

export default defineConfig({
    // The DOM environment transforms the linked framework package, whose plugin registry imports the build's virtual module.
    resolve: { alias: {
        'virtual:cossack-plugins': fileURLToPath(new URL('./tests/stubs/cossack-plugins.ts', import.meta.url)),
        'virtual:cossack-pages': fileURLToPath(new URL('./tests/stubs/cossack-pages.ts', import.meta.url)),
        'virtual:cossack-page-files': fileURLToPath(new URL('./tests/stubs/cossack-page-files.ts', import.meta.url)),
        // Served app code reaches the project through '@/'; here the project is the dev app.
        '@': fileURLToPath(new URL('./app/src', import.meta.url)),
    } },
    test: {
        include: ['tests/**/*.test.ts', 'app/tests/**/*.test.ts'],
        environment: 'node',
        // Live suites migrate real databases, and one test can run many migrations.
        testTimeout: 30_000,
        hookTimeout: 60_000,
        ...(availableParallelism() - 1 > testWorkerLimit ? { maxWorkers: testWorkerLimit } : {}),
    },
});
