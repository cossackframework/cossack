import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/** Playwright has no browser build for some platforms, such as Ubuntu 26.04. */
function hasSystemChrome(): boolean {
  for (const c of ['google-chrome', 'google-chrome-stable', 'chrome']) {
    try {
      execSync(`command -v ${c}`, { stdio: 'ignore' });
      return true;
    } catch {
    }
  }
  return false;
}

const chromeChannel = !process.env.CI && hasSystemChrome() ? { channel: 'chrome' as const } : {};

/** The default is build and preview. COSSACK_E2E_SERVER=dev uses the dev server. */
const ssgMode = !!process.env.COSSACK_TEST_SSG;
const devMode = process.env.COSSACK_E2E_SERVER === 'dev' && !ssgMode;
const requestedPort = process.env.COSSACK_E2E_PORT;
const port = requestedPort === undefined ? (devMode ? 5173 : 4173) : Number(requestedPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('COSSACK_E2E_PORT must be an integer between 1 and 65535');
}
const host = requestedPort === undefined ? 'localhost' : '127.0.0.1';
const address = `http://${host}:${port}`;
// Playwright can wait minutes on a closed port, so the launcher checks the server.
const reuse = !process.env.CI && requestedPort === undefined
  && (devMode || process.env.COSSACK_E2E_REUSE === '1');
const command = `node scripts/e2e-server.mjs --mode ${devMode ? 'dev' : 'production'} --host ${host} --port ${port}${reuse ? ' --reuse' : ''}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 4,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: address,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], ...chromeChannel },
      testMatch: ssgMode ? '**/e2e/pages/ssg.spec.ts' : '**/e2e/**/*.spec.ts',
      testIgnore: devMode ? ['**/e2e/pages/ssg.spec.ts'] : [],
    },
  ],
  webServer: {
    command,
    wait: { stdout: /\[e2e\] Server ready at http:/ },
    stdout: 'pipe',
    reuseExistingServer: false,
    timeout: devMode ? 180 * 1000 : 240 * 1000,
    cwd: __dirname,
  },
});
