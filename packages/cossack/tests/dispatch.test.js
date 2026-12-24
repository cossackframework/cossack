import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findProjectRoot } from '../src/fs-utils.js';
import { COMMANDS, dispatch } from '../src/dispatch.js';
import { run, runCaptured } from '../src/spawn.js';
import { runLifecycle } from '../src/lifecycle-process.js';

vi.mock('../src/spawn.js', () => ({
  run: vi.fn(async () => 0),
  runCaptured: vi.fn(async () => ({ code: 0, stdout: 'built\n', stderr: '' })),
}));
vi.mock('../src/lifecycle-process.js', () => ({
  runLifecycle: vi.fn(async () => ({ exitCode: 0, data: { event: 'started' }, diagnostics: [] })),
}));

const projectRoot = await findProjectRoot(process.cwd());
const projectRequire = createRequire(path.join(projectRoot, 'package.json'));
const viteExecutable = path.join(path.dirname(projectRequire.resolve('vite/package.json')), 'bin/vite.js');
const viteOptions = { cwd: projectRoot };

const temporaryDirectories = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map(dir =>
    fs.rm(dir, { recursive: true, force: true })));
});

describe('command dispatch', () => {
  it.each(Object.keys(COMMANDS))('%s help succeeds without running the command', async command => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const loaded = await COMMANDS[command].load();
    const handler = vi.spyOn(loaded, 'run');
    expect(await dispatch([command, '--help'])).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledWith(loaded.help());
  });

  it.each([
    ['build', ['--mode', 'staging', '--outDir=dist/staging'], 'build'],
    ['dev', ['--host', '127.0.0.1', '--port', '5174'], 'dev'],
    ['ssg', ['--mode', 'production'], 'build'],
  ])('forwards %s options to Vite', async (command, args, viteCommand) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch([command, ...args])).toBe(0);
    if (command === 'dev') {
      expect(runLifecycle).toHaveBeenCalledWith('dev', process.execPath, [viteExecutable, viteCommand, ...args], expect.objectContaining({
        cwd: projectRoot, metadata: { tool: 'vite', mode: 'development' }, json: false,
      }));
    } else expect(run).toHaveBeenCalledWith(process.execPath, [viteExecutable, viteCommand, ...args], command === 'build' ? { ...viteOptions, env: {} } : viteOptions);
  });

  it.each([
    ['build', ['--mode', 'staging', '--minify', 'false'], ['build', '--mode', 'staging', '--minify', 'false']],
    ['ssg', ['-m', 'staging'], ['build', '--mode', 'staging']],
    ['build', [], ['build', '--mode', 'production']],
  ])('%s %j selects the Vite mode', async (command, args, expected) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch([command, ...args])).toBe(0);
    expect(run).toHaveBeenCalledWith(process.execPath, [viteExecutable, ...expected], command === 'build' ? { ...viteOptions, env: {} } : viteOptions);
  });

  it.each([[['--mode=staging', '--host', '127.0.0.1'], ['--mode', 'staging', '--host', '127.0.0.1'], 'staging'], [[], [], 'development']])('dev %j reports its mode', async (args, expected, mode) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(['dev', ...args])).toBe(0);
    expect(runLifecycle).toHaveBeenCalledWith('dev', process.execPath, [viteExecutable, 'dev', ...expected], expect.objectContaining({ metadata: { tool: 'vite', mode } }));
  });

  it.each(['build', 'ssg'])('%s reports the mode in JSON', async command => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch([command, '--mode=staging', '--json'])).toBe(0);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ command, ok: true, data: { mode: 'staging' } });
  });

  it.each([
    [['--mode'], 'COSSACK_OPTION_VALUE_REQUIRED'],
    [['--mode='], 'COSSACK_OPTION_VALUE_REQUIRED'],
    [['--mode=staging', '-m', 'production'], 'COSSACK_OPTION_REPEATED'],
  ])('rejects the mode %j before starting a process', async (args, code) => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(['build', ...args, '--json'])).toBe(1);
    expect(run).not.toHaveBeenCalled();
    expect(runCaptured).not.toHaveBeenCalled();
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      command: 'build', ok: false, diagnostics: [{ code, severity: 'error' }],
    });
  });

  it('leaves arguments after -- untouched, including help', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await dispatch(['dev', '--', '--help']);
    expect(runLifecycle).toHaveBeenCalledWith('dev', process.execPath, [viteExecutable, 'dev', '--', '--help'], expect.any(Object));
  });

  it('leaves a mode after -- to the underlying tool', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await dispatch(['dev', '--', '--mode', 'staging']);
    expect(runLifecycle).toHaveBeenCalledWith('dev', process.execPath, [viteExecutable, 'dev', '--', '--mode', 'staging'], expect.any(Object));
  });

  it.each(['build', 'ssg'])('%s consumes --json and emits exactly one envelope', async command => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch([command, '--json', '--mode', 'staging'])).toBe(0);
    expect(runCaptured).toHaveBeenCalledWith(process.execPath, [viteExecutable, 'build', '--mode', 'staging'], { ...viteOptions, ...(command === 'build' ? { env: {} } : {}), discardOutput: true });
    expect(run).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledTimes(1);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      schemaVersion: 1, command, ok: true, data: { exitCode: 0 },
    });
  });

  it('preserves --json after the forwarding boundary and handles explicit false', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await dispatch(['build', '--json=false', '--', '--json']);
    expect(run).toHaveBeenCalledWith(process.execPath, [viteExecutable, 'build', '--mode', 'production', '--', '--json'], { ...viteOptions, env: {} });
  });

  it('reaches legacy SSG option diagnostics while preserving Vite flags', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await dispatch(['ssg', '--base-url', 'https://example.test', '--mode', 'staging']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('--base-url https://example.test'));
    expect(run).toHaveBeenCalledWith(process.execPath, [viteExecutable, 'build', '--mode', 'staging'], viteOptions);
  });

  it('creates no project or manifest for create --dry-run', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-dispatch-'));
    temporaryDirectories.push(parent);
    const target = path.join(parent, 'app');
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(['create', target, '--adapter', 'node', '--preset', 'minimal', '--dry-run'])).toBe(0);
    expect(await fs.readdir(parent)).toEqual([]);
    expect(output).toHaveBeenCalledWith('  write package.json');
    expect(output).toHaveBeenCalledWith('No files were changed.');
  });

  it('emits one JSON creation plan with no secret values or filesystem writes', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-json-'));
    temporaryDirectories.push(parent);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(['create', path.join(parent, 'app'), '--adapter=node',
      '--preset=auth', '--dry-run', '--json'])).toBe(0);
    expect(output).toHaveBeenCalledTimes(1);
    const result = JSON.parse(output.mock.calls[0][0]);
    expect(result).toMatchObject({ schemaVersion: 1, command: 'create', ok: true,
      diagnostics: [], data: { status: 'dry-run' } });
    expect(result.data.recipe.config).not.toHaveProperty('authSecret');
    expect(result.data.changes.writes).toContainEqual(expect.objectContaining({ path: 'package.json' }));
    expect(await fs.readdir(parent)).toEqual([]);
  });

  it('emits structured creation errors', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(['create', '--json'])).toBe(1);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({
      schemaVersion: 1, command: 'create', ok: false,
      diagnostics: [{ code: 'COSSACK_ARGUMENT_MISSING', severity: 'error' }],
    });
  });
});
