import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { repository, scaffoldLinkedApp } from './fixtures/linked-app.js';
import { changeCloudflareConfig } from './fixtures/cloudflare-project.js';
import { deployCommand } from '../src/commands/deploy.js';
import { buildCommand } from '../src/commands/build.js';

let parent, root;
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); if (parent) await fs.rm(parent, { recursive: true, force: true }); });

async function setBudgets(cossack) {
  const file = path.join(root, 'package.json');
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...manifest, cossack: { runtime: 'cloudflare', ...cossack } }));
}
async function fixture(cossack) {
  vi.stubEnv('VITEST', ''); vi.stubEnv('NODE_ENV', 'production');
  parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-budget-integration-'));
  root = await scaffoldLinkedApp(parent, { adapter: 'cloudflare' });
  await changeCloudflareConfig(root, config => { config.vars.APP_URL = 'https://budget.example.test'; });
  await setBudgets(cossack);
}
const vite = async () => {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [path.join(repository, 'node_modules/vite/bin/vite.js'), 'build'],
      { cwd: root, env: process.env, maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
    return { code: 0, output: stdout + stderr };
  } catch (error) { return { code: error.code, output: error.stdout + error.stderr }; }
};
const command = async (run, flags = {}) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const code = await run([], { cwd: root, flags: { json: true, ...flags }, dryRun: Boolean(flags['dry-run']) });
  return { code, ...JSON.parse(log.mock.calls.at(-1)[0]) };
};

it('measures the Worker in vite build, and fails above the error limit', async () => {
  await fixture({ buildBudgets: { uploadKiB: { warning: 0.001 }, localStartupProfileMs: { error: 100000 } } });
  const warned = await vite();
  expect(warned.code, warned.output).toBe(0);
  expect(warned.output).toContain('COSSACK_BUILD_BUDGET_EXCEEDED');
  await setBudgets({ buildBudgets: { uploadKiB: { error: 0.001 } } });
  const rejected = await vite();
  expect(rejected.code).toBe(1);
  expect(rejected.output).toContain('COSSACK_BUILD_BUDGET_EXCEEDED');
}, 240000);

it('measures auxiliary Workers in build and deploy, and does not deploy above a limit', async () => {
  const jobs = budgets => ({ buildBudgets: { uploadKiB: { warning: 0.001 } }, auxiliaryBuildBudgets: [{ worker: 'budget-jobs', budgets }] });
  await fixture(jobs({ uploadKiB: { warning: 0.001 } }));
  await fs.mkdir(path.join(root, 'workers'));
  await fs.writeFile(path.join(root, 'workers/jobs.ts'), 'export default { fetch() { return new Response("jobs") } };');
  const config = path.join(root, 'vite.config.ts');
  await fs.writeFile(config, (await fs.readFile(config, 'utf8')).replace('cossackApp({',
    "cossackApp({ cloudflare: { auxiliaryWorkers: [{ config: { name: 'budget-jobs', entrypoint: './workers/jobs.ts', compatibilityDate: '2026-06-06' } }] },"));

  const built = await command(buildCommand);
  expect(built.code, JSON.stringify(built)).toBe(0);
  expect(built.data.buildBudgets).toMatchObject({ valid: true, measurements: [{ metric: 'uploadKiB', value: expect.any(Number) }] });
  expect(built.data.auxiliaryBuildBudgets).toMatchObject([{ worker: 'budget-jobs', valid: true }]);
  expect(built.data.auxiliaryBuildBudgets[0].measurements[0].value).toBeLessThan(built.data.buildBudgets.measurements[0].value);

  const deployed = await command(deployCommand, { 'dry-run': true });
  expect(deployed.code, JSON.stringify(deployed)).toBe(0);
  expect(deployed.data.steps.map(step => step.name)).toEqual(['build', 'deploy']);

  await setBudgets(jobs({ uploadKiB: { error: 0.001 } }));
  const rejected = await command(deployCommand, { 'dry-run': true });
  expect(rejected.code).toBe(1);
  expect(rejected.diagnostics).toContainEqual(expect.objectContaining({ code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity: 'error' }));
  expect(rejected.data.steps.map(step => step.name)).toEqual(['build']);
}, 240000);
