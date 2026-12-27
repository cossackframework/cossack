import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkBuildBudgets } from '@cossackframework/framework/build-budgets';
import { buildWithBudgets } from '../src/build-budgets.js';
import { buildCommand } from '../src/commands/build.js';
import { deployCommand } from '../src/commands/deploy.js';
import { inspectDeployment, inspectBuiltDeployment } from '../src/deployment.js';
import { inspectConfigurationRequirements } from '../src/config-inspection.js';
import { runProjectTool, runProjectToolCaptured } from '../src/project-tools.js';

vi.mock('@cossackframework/framework/build-budgets', async original => ({ ...await original(), checkBuildBudgets: vi.fn() }));
vi.mock('../src/deployment.js', () => ({ DEFAULT_MODE: 'production', inspectDeployment: vi.fn(), inspectBuiltDeployment: vi.fn(), removeCloudflareOutput: vi.fn() }));
vi.mock('../src/config-inspection.js', () => ({ inspectConfigurationRequirements: vi.fn() }));
vi.mock('../src/project-tools.js', async original => ({ ...await original(), runProjectTool: vi.fn(), runProjectToolCaptured: vi.fn() }));

const roots = [];
afterEach(async () => { vi.restoreAllMocks(); vi.resetAllMocks(); await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function project(cossack = { buildBudgets: { uploadKiB: { error: 10 } } }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-budgets-')); roots.push(root);
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ cossack }));
  return root;
}
const result = (value, severity) => ({ valid: severity !== 'error', measurements: [{ metric: 'uploadKiB', value }],
  diagnostics: severity ? [{ code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity, message: `uploadKiB is ${value} KiB.` }] : [] });
const report = (value, severity, auxiliary = []) => ({ primary: result(value, severity), auxiliary });
const building = (written, code = 0) => vi.fn(async env => { if (written) await fs.writeFile(env.COSSACK_BUDGET_REPORT, JSON.stringify(written)); return code; });

describe('buildWithBudgets', () => {
  it('only builds when the project has no budgets', async () => {
    const build = vi.fn(async () => 3);
    expect(await buildWithBudgets(await project({}), 'production', build)).toEqual({ exitCode: 3 });
    expect(build).toHaveBeenCalledWith({});
    expect(checkBuildBudgets).not.toHaveBeenCalled();
  });

  it('reads the measurements of the build, and removes the report', async () => {
    const build = building(report(5));
    expect(await buildWithBudgets(await project(), 'production', build)).toEqual({ exitCode: 0, budgets: { buildBudgets: result(5), auxiliaryBuildBudgets: [] }, diagnostics: [] });
    expect(checkBuildBudgets).not.toHaveBeenCalled();
    await expect(fs.access(build.mock.calls[0][0].COSSACK_BUDGET_REPORT)).rejects.toThrow();
  });

  it('measures a build that has no budget plugin', async () => {
    checkBuildBudgets.mockResolvedValue(report(20, 'error'));
    const root = await project();
    expect(await buildWithBudgets(root, 'staging', building())).toMatchObject({ exitCode: 1, diagnostics: [{ code: 'COSSACK_BUILD_BUDGET_EXCEEDED' }] });
    expect(checkBuildBudgets).toHaveBeenCalledWith(root, { primary: { uploadKiB: { error: 10 } }, auxiliary: [] }, 'staging');
  });

  it('does not blame the budgets for a build that failed before the measurement', async () => {
    expect(await buildWithBudgets(await project(), 'production', building(undefined, 2))).toEqual({ exitCode: 2 });
    expect(checkBuildBudgets).not.toHaveBeenCalled();
  });

  it('keeps a failure after a passing measurement', async () => {
    expect(await buildWithBudgets(await project(), 'production', building(report(5), 2))).toMatchObject({ exitCode: 2, diagnostics: [] });
  });

  it('names the auxiliary Worker of an exceeded budget', async () => {
    const written = report(5, undefined, [{ worker: 'jobs', ...result(50, 'error') }]);
    expect(await buildWithBudgets(await project(), 'production', building(written))).toMatchObject({ exitCode: 1, diagnostics: [{ message: 'jobs: uploadKiB is 50 KiB.' }] });
  });
});

describe('commands', () => {
  async function context(written, code = 0) {
    const cwd = await project();
    const run = async (_root, tool, _args, options) => {
      if (tool === 'vite' && written) await fs.writeFile(options.env.COSSACK_BUDGET_REPORT, JSON.stringify(written));
      return tool === 'vite' ? code : 0;
    };
    runProjectTool.mockImplementation(run);
    runProjectToolCaptured.mockImplementation(async (...args) => ({ code: await run(...args), stdout: 'transforming...', stderr: 'error during build:\n\u001b[31m[COSSACK_TEMPLATE_UNKNOWN_EVENT] src/pages/index.ts:12:7: @clik is not an event\u001b[39m\n    at build (node.js:1:1)' }));
    inspectDeployment.mockResolvedValue({ config: {}, summary: {}, diagnostics: [] });
    inspectBuiltDeployment.mockResolvedValue('output');
    inspectConfigurationRequirements.mockResolvedValue({ valid: true, diagnostics: [] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    return { cwd, flags: { json: true }, result: () => JSON.parse(log.mock.calls.at(-1)[0]) };
  }

  it.each([['build', buildCommand], ['deploy', deployCommand]])('%s fails on an exceeded budget, and shows the measurement', async (name, command) => {
    const ctx = await context(report(20, 'error'), 1);
    expect(await command([], ctx)).toBe(1);
    expect(ctx.result()).toMatchObject({ command: name, ok: false, data: { buildBudgets: { measurements: [{ value: 20 }] } }, diagnostics: [{ code: 'COSSACK_BUILD_BUDGET_EXCEEDED' }] });
    expect(ctx.result().diagnostics).toHaveLength(1);
    expect(runProjectTool.mock.calls.some(([, tool]) => tool === 'cf')).toBe(false);
  });

  it.each([['build', buildCommand], ['deploy', deployCommand]])('%s passes with a warning', async (_name, command) => {
    const ctx = await context(report(20, 'warning'));
    expect(await command([], ctx)).toBe(0);
    expect(ctx.result()).toMatchObject({ ok: true, diagnostics: [{ severity: 'warning' }] });
  });

  it('build reports the error of a failed Vite build', async () => {
    const ctx = await context(undefined, 1);
    expect(await buildCommand([], ctx)).toBe(1);
    expect(ctx.result().diagnostics).toEqual([{ code: 'COSSACK_TEMPLATE_UNKNOWN_EVENT', severity: 'error',
      message: '[COSSACK_TEMPLATE_UNKNOWN_EVENT] src/pages/index.ts:12:7: @clik is not an event',
      file: 'src/pages/index.ts', line: 12, column: 7, source: 'src/pages/index.ts:12:7' }]);
  });
});
