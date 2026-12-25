import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadORMTooling, runORMToolingCommand } from '../src/commands/db-run.js';
import { migrationCommand } from '../src/commands/migration.js';

const temporaryDirectories = [];

async function createProject(toolingSource) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-orm-tooling-'));
  temporaryDirectories.push(root);
  const packageRoot = path.join(root, 'node_modules', '@cossackframework', 'database');
  await fs.mkdir(path.join(packageRoot, 'dist', 'tooling'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      dependencies: { '@cossackframework/database': '^0.9.0' },
    }),
  );
  await fs.writeFile(
    path.join(packageRoot, 'package.json'),
    JSON.stringify({
      name: '@cossackframework/database',
      version: '0.9.0',
      type: 'module',
      exports: { './package.json': './package.json' },
    }),
  );
  if (toolingSource !== undefined) {
    await fs.writeFile(path.join(packageRoot, 'dist', 'tooling', 'index.js'), toolingSource);
  }
  return root;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    fs.rm(directory, { recursive: true, force: true }),
  ));
});

describe('application ORM tooling loading', () => {
  it('forwards all rehash names and database options to the installed tooling', async () => {
    const root = await createProject('export async function runORMCommand(argv, options) { options.stdout(JSON.stringify({ schemaVersion: 1, command: argv[0], ok: true, data: { argv }, diagnostics: [] })); return 0; }');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await migrationCommand(['rehash', '001_first', '002_second'], { cwd: root,
      flags: { 'dry-run': true, mode: 'staging', target: 'remote', json: true },
    })).toBe(0);
    expect(JSON.parse(log.mock.calls[0][0]).data.argv).toEqual([
      'migration', 'rehash', '001_first', '002_second', '--dry-run', '--mode=staging', '--target=remote', '--json',
    ]);
  });

  it('loads runORMCommand from the application ORM package', async () => {
    const root = await createProject(
      'export async function runORMCommand() { return 0; }\n',
    );
    const tooling = await loadORMTooling(root);
    await expect(tooling.runORMCommand([])).resolves.toBe(0);
  });

  it('does not fall back when the application ORM package is absent', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-orm-tooling-'));
    temporaryDirectories.push(root);
    await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}\n');
    await expect(loadORMTooling(root)).rejects.toThrow(
      '@cossackframework/database is not installed',
    );
  });

  it('requires database 0.9 tooling to export runORMCommand', async () => {
    const root = await createProject('export const unsupported = true;\n');
    await expect(loadORMTooling(root)).rejects.toThrow(
      'does not export tooling support',
    );
  });

  it('preserves false values and repeated options while forwarding canonical aliases', async () => {
    const root = await createProject('export async function runORMCommand(argv, options) { options.stdout(JSON.stringify({ schemaVersion: 1, command: argv[0], ok: true, data: { argv }, diagnostics: [] })); return 0; }');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runORMToolingCommand(['migration', 'snapshot'], { cwd: root,
      flags: { f: false, force: false, 'dry-run': true, env: ['staging', 'production'], json: true },
    })).toBe(0);
    expect(JSON.parse(log.mock.calls[0][0]).data.argv).toEqual([
      'migration', 'snapshot', '--force=false', '--dry-run', '--env=staging', '--env=production', '--json',
    ]);
  });
});
