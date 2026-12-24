// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkBuildBudgets, evaluateBuildBudgets, hasBudgets, readBudgetPolicies, summarizeBudgets, type WorkerCheck } from '../src/build-budgets';
const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const measured: WorkerCheck = { bundle: { sizeBytes: 2048, gzipSizeBytes: 512 }, startup: { profileWindowMs: 200, activeTimeMs: 150 } };
async function fixture(cossack?: unknown, script?: string) {
  const root = await mkdtemp(join(tmpdir(), 'cossack-budgets-')); roots.push(root);
  await writeFile(join(root, 'package.json'), JSON.stringify({ cossack }));
  if (script) {
    const tool = join(root, 'node_modules/cf'); await mkdir(tool, { recursive: true });
    await writeFile(join(tool, 'package.json'), '{"name":"cf","bin":{"cf":"bin.cjs"}}');
    await writeFile(join(tool, 'bin.cjs'), script);
  }
  return root;
}
const budgets = { uploadKiB: { warning: 1, error: 3 } };

it('reads the budgets of the Worker and of other Workers', async () => {
  const none = await readBudgetPolicies(await fixture());
  expect(none).toEqual({ primary: {}, auxiliary: [] });
  expect(hasBudgets(none)).toBe(false);
  const auxiliary = [{ worker: 'jobs', budgets }, { worker: 'mail', budgets: { localStartupActiveMs: { error: 30 } } }];
  const policies = await readBudgetPolicies(await fixture({ buildBudgets: budgets, auxiliaryBuildBudgets: auxiliary }));
  expect(policies).toEqual({ primary: budgets, auxiliary });
  expect(hasBudgets(policies)).toBe(true);
  expect(hasBudgets({ primary: {}, auxiliary })).toBe(true);
});
it.each([null, [], { other: { error: 1 } }, { uploadKiB: {} }, { uploadKiB: { error: 0 } }, { uploadKiB: { warning: -1 } },
  { uploadKiB: { error: '1' } }, { uploadKiB: { other: 1 } }, { uploadKiB: { warning: 2, error: 1 } }, { uploadKiB: [] }])('rejects the limits %j', async limits => {
  await expect(readBudgetPolicies(await fixture({ auxiliaryBuildBudgets: [{ worker: 'jobs', budgets: limits }] }))).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_INVALID' });
  if (limits) await expect(readBudgetPolicies(await fixture({ buildBudgets: limits }))).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_INVALID' });
});
it.each([{}, 'jobs', [null], [{}], [{ budgets }], [{ worker: '', budgets }], [{ worker: 'jobs', budgets }, { worker: 'jobs', budgets }]])('rejects the Worker list %j', async auxiliaryBuildBudgets => {
  await expect(readBudgetPolicies(await fixture({ auxiliaryBuildBudgets }))).rejects.toMatchObject({ code: 'COSSACK_AUXILIARY_BUILD_BUDGET_INVALID' });
});
it('rejects limits that are not finite, and a manifest it cannot read', async () => {
  const root = await fixture();
  await writeFile(join(root, 'package.json'), '{"cossack":{"buildBudgets":{"uploadKiB":{"error":1e999}}}}');
  await expect(readBudgetPolicies(root)).rejects.toMatchObject({ code: 'COSSACK_BUILD_BUDGET_INVALID' });
  await writeFile(join(root, 'package.json'), 'PRIVATE_SENTINEL');
  const error = await readBudgetPolicies(root).catch(error => error);
  expect(error.code).toBe('COSSACK_BUILD_BUDGET_READ_FAILED');
  expect(error.message).not.toContain('PRIVATE_SENTINEL');
});

it('measures each metric and compares it with its limits', () => {
  const result = evaluateBuildBudgets({ uploadKiB: { error: 2 }, gzipUploadKiB: { warning: 0.4 }, localStartupProfileMs: { warning: 100, error: 300 }, localStartupActiveMs: { warning: 10, error: 100 } }, measured);
  expect(result.valid).toBe(false);
  expect(result.measurements.map(({ metric, value, unit }) => [metric, value, unit])).toEqual([
    ['uploadKiB', 2, 'KiB'], ['gzipUploadKiB', 0.5, 'KiB'], ['localStartupProfileMs', 200, 'ms'], ['localStartupActiveMs', 150, 'ms']]);
  expect(result.diagnostics).toEqual([
    { code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity: 'warning', message: 'gzipUploadKiB is 0.5 KiB; the limit is 0.4 KiB.' },
    { code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity: 'warning', message: 'localStartupProfileMs is 200 ms; the limit is 100 ms.' },
    { code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity: 'error', message: 'localStartupActiveMs is 150 ms; the limit is 100 ms.' },
  ]);
  expect(evaluateBuildBudgets(budgets, measured).valid).toBe(true);
});
it('measures only the Workers that have budgets, and names the Worker in a report', async () => {
  const run = vi.fn(async (_root: string, { worker }: { worker?: string }) => {
    if (worker === 'broken') throw new Error('no such Worker');
    return measured;
  });
  const report = await checkBuildBudgets('/app', { primary: {}, auxiliary: [{ worker: 'jobs', budgets }, { worker: 'broken', budgets }] }, 'staging', run);
  expect(run.mock.calls).toEqual([['/app', { mode: 'staging', worker: 'jobs' }], ['/app', { mode: 'staging', worker: 'broken' }]]);
  expect(report.primary).toEqual({ measurements: [], diagnostics: [], valid: true });
  expect(summarizeBudgets(report)).toEqual({ valid: false, diagnostics: [
    { code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity: 'warning', message: 'jobs: uploadKiB is 2 KiB; the limit is 1 KiB.' },
    { code: 'COSSACK_BUILD_BUDGET_MEASUREMENT_FAILED', severity: 'error', message: 'broken: cf workers check could not measure Worker broken: no such Worker' },
  ] });
});

const policies = { primary: budgets, auxiliary: [{ worker: 'jobs', budgets }] };
it('runs cf workers check on the build of the mode and removes its profile', async () => {
  const root = await fixture(undefined, `const fs = require('node:fs'); const args = process.argv.slice(2);
    const file = args[args.indexOf('--outfile') + 1]; fs.writeFileSync(file, '{}');
    fs.appendFileSync('calls.jsonl', JSON.stringify(args.map(arg => arg === file ? 'FILE' : arg)) + '\\n');
    console.error('a note'); console.log(${JSON.stringify(JSON.stringify(measured))});`);
  const temporary = join(root, 'temporary'); await mkdir(temporary); vi.stubEnv('TMPDIR', temporary); vi.stubEnv('TEMP', temporary); vi.stubEnv('TMP', temporary);
  const report = await checkBuildBudgets(root, policies, 'staging');
  expect(report.primary.measurements[0]).toMatchObject({ value: 2 });
  expect(report.auxiliary[0]).toMatchObject({ worker: 'jobs', valid: true });
  const { readFile } = await import('node:fs/promises');
  const common = ['workers', 'check', '--prebuilt', '--mode', 'staging', '--outfile', 'FILE'];
  expect((await readFile(join(root, 'calls.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))).toEqual([common, [...common, '--worker', 'jobs']]);
  expect(await readdir(temporary)).toEqual([]);
});
it.each(["process.exit(1)", "console.log('not JSON')", "console.log('x'.repeat(2_000_000))", "console.log('{}')"])('fails when cf does not report a measurement: %s', async script => {
  const report = await checkBuildBudgets(await fixture(undefined, script), { primary: budgets, auxiliary: [] }, 'production');
  expect(report.primary).toMatchObject({ valid: false, measurements: [], diagnostics: [{ code: 'COSSACK_BUILD_BUDGET_MEASUREMENT_FAILED', severity: 'error' }] });
});
