/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/browser/**/*.test.js'],
        environment: 'node',
        globalSetup: ['tests/browser/global-setup.js'],
        maxWorkers: 4,
        testTimeout: 120_000,
        hookTimeout: 120_000,
    },
});
