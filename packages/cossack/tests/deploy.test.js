import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { deployCommand } from '../src/commands/deploy.js';
import { inspectDeployment, inspectBuiltDeployment, removeCloudflareOutput } from '../src/deployment.js';
import { inspectConfigurationRequirements } from '../src/config-inspection.js';
import { runProjectTool } from '../src/project-tools.js';
import { keepPreviousClientFiles } from '../src/previous-client-files.js';

vi.mock('../src/deployment.js', () => ({ DEFAULT_MODE: 'production', inspectDeployment: vi.fn(), inspectBuiltDeployment: vi.fn(), removeCloudflareOutput: vi.fn() }));
vi.mock('../src/config-inspection.js', () => ({ inspectConfigurationRequirements: vi.fn() }));
vi.mock('../src/project-tools.js', () => ({ runProjectTool: vi.fn() }));
vi.mock('../src/previous-client-files.js', () => ({ keepPreviousClientFiles: vi.fn() }));
const roots = [];
afterEach(async () => {
  vi.restoreAllMocks(); vi.resetAllMocks();
  await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true })));
});
async function setup(flags = {}) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-deploy-command-'));
  roots.push(cwd);
  await fs.writeFile(path.join(cwd, 'package.json'), '{}');
  inspectDeployment.mockResolvedValue({ config: {}, summary: { worker: 'app-staging' }, diagnostics: [] });
  inspectBuiltDeployment.mockResolvedValue(path.join(cwd, '.cloudflare/output'));
  inspectConfigurationRequirements.mockResolvedValue({ valid: true, diagnostics: [] });
  runProjectTool.mockResolvedValue(0);
  keepPreviousClientFiles.mockResolvedValue({ kept: 0, diagnostics: [] });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  return { cwd, flags: { json: true, ...flags }, dryRun: flags['dry-run'] === true, result: () => JSON.parse(log.mock.calls[0][0]), log };
}
const calls = () => runProjectTool.mock.calls.map(([, tool, args]) => [tool, ...args].join(' '));

describe('deploy command', () => {
  it('builds and dry-runs the selected mode', async () => {
    const ctx = await setup({ mode: 'staging', 'dry-run': true });
    expect(await deployCommand([], ctx)).toBe(0);
    expect(inspectDeployment).toHaveBeenCalledWith(ctx.cwd, 'staging');
    expect(inspectBuiltDeployment).toHaveBeenCalledWith(ctx.cwd, {}, 'staging');
    expect(calls()).toEqual(['vite build --mode staging', 'cf deploy --prebuilt --mode staging --dry-run']);
    expect(ctx.log).toHaveBeenCalledTimes(1);
    expect(ctx.result()).toMatchObject({ schemaVersion: 1, command: 'deploy', ok: true, data: { dryRun: true, steps: [{ name: 'build' }, { name: 'deploy' }] } });
  });

  it('deploys production by default, after it removed the earlier output', async () => {
    const ctx = await setup();
    runProjectTool.mockImplementation(async (_root, tool) => {
      if (tool === 'vite') expect(removeCloudflareOutput).toHaveBeenCalledWith(ctx.cwd);
      return 0;
    });
    expect(await deployCommand([], ctx)).toBe(0);
    expect(calls()).toEqual(['vite build --mode production', 'cf deploy --prebuilt --mode production']);
  });

  it('keeps the client files of earlier builds between the build and the upload', async () => {
    const ctx = await setup();
    const warning = { code: 'COSSACK_DEPLOY_PREVIOUS_FILES', severity: 'warning', message: 'One file is missing.' };
    keepPreviousClientFiles.mockImplementation(async () => {
      expect(calls()).toEqual(['vite build --mode production']);
      return { kept: 3, diagnostics: [warning] };
    });
    expect(await deployCommand([], ctx)).toBe(0);
    expect(keepPreviousClientFiles).toHaveBeenCalledWith(ctx.cwd, {}, { keep: true });
    expect(ctx.result()).toMatchObject({ ok: true, data: { previousFiles: 3 }, diagnostics: [warning] });
  });

  it('removes them with --no-previous-files, and reads nothing in a dry run', async () => {
    await deployCommand([], await setup({ 'no-previous-files': true }));
    expect(keepPreviousClientFiles).toHaveBeenCalledWith(expect.any(String), {}, { keep: false });
    keepPreviousClientFiles.mockClear();
    await deployCommand([], await setup({ 'dry-run': true }));
    expect(keepPreviousClientFiles).not.toHaveBeenCalled();
  });

  it('stops before deployment when the build fails', async () => {
    const ctx = await setup();
    runProjectTool.mockResolvedValueOnce(2);
    expect(await deployCommand([], ctx)).toBe(1);
    expect(runProjectTool).toHaveBeenCalledTimes(1);
    expect(inspectBuiltDeployment).not.toHaveBeenCalled();
    expect(ctx.result().diagnostics[0].code).toBe('COSSACK_DEPLOY_BUILD_FAILED');
  });

  it('does not upload a build for another target', async () => {
    const ctx = await setup();
    inspectBuiltDeployment.mockRejectedValue(Object.assign(new Error('Built name differs.'), { code: 'COSSACK_DEPLOY_TARGET_MISMATCH' }));
    expect(await deployCommand([], ctx)).toBe(1);
    expect(calls()).toEqual(['vite build --mode production']);
    expect(ctx.result().diagnostics[0].code).toBe('COSSACK_DEPLOY_TARGET_MISMATCH');
  });

  it('reports a failed upload', async () => {
    const ctx = await setup();
    runProjectTool.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    expect(await deployCommand([], ctx)).toBe(1);
    expect(ctx.result()).toMatchObject({ ok: false, diagnostics: [{ code: 'COSSACK_DEPLOY_UPLOAD_FAILED' }] });
  });

  it('stops before invoking tools when preflight finds an error', async () => {
    const ctx = await setup();
    inspectDeployment.mockResolvedValue({ config: {}, summary: {}, diagnostics: [{ code: 'COSSACK_SECRET_IN_VARS', severity: 'error', message: 'Move APP_SECRET.' }] });
    expect(await deployCommand([], ctx)).toBe(1);
    expect(runProjectTool).not.toHaveBeenCalled();
  });

  it('validates selected requirements before any tool or build write', async () => {
    const ctx = await setup({ mode: 'staging' });
    inspectConfigurationRequirements.mockResolvedValue({ valid: false, diagnostics: [{ code: 'COSSACK_CONFIG_REQUIRED_MISSING', severity: 'error', message: 'Configuration variable PORT is required.' }] });
    expect(await deployCommand([], ctx)).toBe(1);
    expect(inspectConfigurationRequirements).toHaveBeenCalledWith(ctx.cwd, { mode: 'staging', check: true });
    expect(runProjectTool).not.toHaveBeenCalled();
    expect(removeCloudflareOutput).not.toHaveBeenCalled();
    expect(ctx.result()).toMatchObject({ ok: false, data: { steps: [], configurationRequirements: { valid: false } } });
  });

  it.each([{ mode: true }, { mode: ['staging', 'production'] }, { env: 'staging' }, { typo: true }])('rejects ambiguous options %j', async flags => {
    const ctx = await setup(flags);
    expect(await deployCommand([], ctx)).toBe(1);
    expect(inspectDeployment).not.toHaveBeenCalled();
  });
});
