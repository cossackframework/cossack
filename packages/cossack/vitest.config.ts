import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** Slow tests (builds, servers, installs, CLI processes) go in `integration`.
Use a suffix from the list below, or add the file name. */
const INTEGRATION_FILES = [
  '*-acceptance.test.js',
  '*-integration.test.js',
  '*-native.test.js',
  '*-release-scenario.test.js',
  '*-guide-coverage.test.js',
  '*-browser.test.js',
  'generated-*.test.js',
  'production-source-maps.test.js',
  'hydration-diagnostics-runtime.test.js',
  'upgrade-release.test.js',
  'ui-ejection.test.js',
  'aggregate-budget-installed.test.js',
  'cli-json-matrix.test.js',
  'cli-subprocess.test.js',
  'config-command.test.js',
  'mcp.test.js',
  'workflows-inspection.test.js',
  'vitest-reporter.test.js',
  'cloudflare-*-faults.test.js',
  'cloudflare-resource-provider.test.js',
  'preview-service.test.js',
  'protected-resource-scenario.test.js',
  'documentation.test.js',
  'declaration-index.test.js',
  'skill-guide-consistency.test.js',
];

const UNIT_FILES = ['inspection-acceptance.test.js'];

const testsDirectory = fileURLToPath(new URL('./tests', import.meta.url));
const testFiles = fs.readdirSync(testsDirectory).filter(file => file.endsWith('.test.js'));
const isIntegration = (file: string) =>
  !UNIT_FILES.includes(file) && INTEGRATION_FILES.some(pattern => path.matchesGlob(file, pattern));
const toInclude = (files: string[]) => files.map(file => `tests/${file}`);

const unitWorkerLimit = 16;

export default defineConfig({
  test: {
    environment: 'node',
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: toInclude(testFiles.filter(file => !isIntegration(file))),
          ...(availableParallelism() - 1 > unitWorkerLimit ? { maxWorkers: unitWorkerLimit } : {}),
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: toInclude(testFiles.filter(isIntegration)),
          testTimeout: 120_000,
          hookTimeout: 120_000,
          maxWorkers: 3,
        },
      },
    ],
  },
});
