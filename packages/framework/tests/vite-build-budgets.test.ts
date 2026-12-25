// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BUDGET_REPORT_ENV, cossackBuildBudgets } from '../src/vite-build-budgets';
import { checkBuildBudgets, type BudgetReport } from '../src/build-budgets';
vi.mock('../src/build-budgets', async original => ({ ...await original<typeof import('../src/build-budgets')>(), checkBuildBudgets: vi.fn() }));
const roots: string[] = [];
afterEach(async () => { vi.clearAllMocks(); vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const passed = { measurements: [], diagnostics: [], valid: true };
const report = (severity?: 'warning' | 'error'): BudgetReport => ({ auxiliary: [], primary: severity
  ? { measurements: [], valid: severity === 'warning', diagnostics: [{ severity, code: 'COSSACK_BUILD_BUDGET_EXCEEDED', message: 'Too large.' }] } : passed });
async function fixture(budgets: unknown = { uploadKiB: { error: 100 } }, options: Parameters<typeof cossackBuildBudgets>[0] = {}, runtime = 'cloudflare') {
  const root = await mkdtemp(join(tmpdir(), 'cossack-vite-budgets-')); roots.push(root);
  await writeFile(join(root, 'package.json'), JSON.stringify({ cossack: { runtime, buildBudgets: budgets } }));
  const plugin = cossackBuildBudgets(options);
  const hook = plugin.buildApp as { order: string; handler: (builder: any) => Promise<void> };
  const warn = vi.fn();
  vi.mocked(checkBuildBudgets).mockResolvedValue(report());
  return { root, plugin, order: hook.order, warn,
    resolve: () => (plugin.configResolved as (config: any) => Promise<void>)({ root, mode: 'staging', }),
    finish: () => hook.handler({ config: { logger: { warn } } }) };
}
it('measures the Worker of the mode after the whole application is built', async () => {
  const { root, plugin, order, resolve, finish } = await fixture();
  expect(plugin).toMatchObject({ enforce: 'post', apply: 'build' }); expect(order).toBe('post');
  await resolve(); expect(checkBuildBudgets).not.toHaveBeenCalled();
  await finish();
  expect(checkBuildBudgets).toHaveBeenCalledWith(root, { primary: { uploadKiB: { error: 100 } }, auxiliary: [] }, 'staging');
});
it('reports warnings, and fails the build above an error limit', async () => {
  const { resolve, finish, warn } = await fixture(); await resolve();
  vi.mocked(checkBuildBudgets).mockResolvedValue(report('warning'));
  await finish(); expect(warn).toHaveBeenCalledWith('COSSACK_BUILD_BUDGET_EXCEEDED: Too large.');
  vi.mocked(checkBuildBudgets).mockResolvedValue(report('error'));
  await expect(finish()).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_FAILED', message: expect.stringContaining('Too large.') });
});
it('writes the measurements for the CLI, also when the build fails', async () => {
  const { root, resolve, finish } = await fixture(); await resolve();
  const file = join(root, 'report.json'); vi.stubEnv(BUDGET_REPORT_ENV, file);
  vi.mocked(checkBuildBudgets).mockResolvedValue(report('error'));
  await expect(finish()).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_FAILED' });
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(report('error'));
});
it('leaves builds without budgets unchanged on both runtimes', async () => {
  for (const runtime of ['cloudflare', 'node']) {
    const { resolve, finish } = await fixture({}, {}, runtime); await resolve(); await finish();
  }
  expect(checkBuildBudgets).not.toHaveBeenCalled();
});
it('rejects budgets on Node.js before the build', async () => {
  await expect((await fixture(undefined, {}, 'node')).resolve()).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_RUNTIME_UNSUPPORTED' });
  await expect((await fixture(undefined, { runtime: 'node' })).resolve()).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_RUNTIME_UNSUPPORTED' });
});
