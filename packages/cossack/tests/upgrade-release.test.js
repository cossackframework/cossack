import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '@cossackframework/scaffold';
import { compareVersions, handoffArguments } from '../src/upgrade-handoff.js';
import { currentNames } from '../src/removed-names.js';
import { loadUpgradeScaffold } from '../src/upgrade-scaffold.js';

const exec = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/cossack.js', import.meta.url));
const cli = fileURLToPath(new URL('../', import.meta.url));
const modules = fileURLToPath(new URL('../../../node_modules/', import.meta.url));
const scaffold = fileURLToPath(new URL('../../scaffold/', import.meta.url));
const installed = JSON.parse(await fs.readFile(path.join(cli, 'package.json'), 'utf8')).version;
let root, app, release, releaseCli, tools;
const hash = content => createHash('sha256').update(content).digest('hex');
const read = relative => fs.readFile(path.join(app, relative), 'utf8');
const json = async relative => JSON.parse(await read(relative));
const write = (relative, value) => fs.writeFile(path.join(app, relative), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-release-upgrade-'));
  app = (await createApp('app', { cwd: root, adapter: 'node', preset: 'minimal', features: ['auth'], interactive: false })).projectDir;
  const applicationPackage = await json('package.json');
  applicationPackage.packageManager = 'pnpm@11.19.0';
  await write('package.json', applicationPackage);
  release = path.join(root, 'release');
  await fs.mkdir(release);
  for (const directory of ['src', 'template']) await fs.cp(path.join(scaffold, directory), path.join(release, directory), { recursive: true });
  await fs.copyFile(path.join(scaffold, 'tsconfig.template.json'), path.join(release, 'tsconfig.template.json'));
  const pkg = JSON.parse(await fs.readFile(path.join(scaffold, 'package.json'), 'utf8'));
  pkg.version = '1.2.3';
  await fs.writeFile(path.join(release, 'package.json'), JSON.stringify(pkg));
  await fs.mkdir(path.join(release, 'node_modules'));
  for (const [name, directory] of Object.entries({
    '@cossackframework': path.join(scaffold, 'node_modules/@cossackframework'),
    prompts: fileURLToPath(new URL('../../../node_modules/prompts', import.meta.url)),
    yaml: fileURLToPath(new URL('../../../node_modules/yaml', import.meta.url)),
    'node-diff3': fileURLToPath(new URL('../../../node_modules/node-diff3', import.meta.url)),
  })) await fs.symlink(directory, path.join(release, 'node_modules', name), 'junction');
  let source = await fs.readFile(path.join(release, 'src/index.js'), 'utf8');
  source = source.replace("dependencies.ws = dependencyVersion('ws');", "dependencies['release-added'] = '^2.0.0';");
  await fs.writeFile(path.join(release, 'src/index.js'), source);
  await fs.appendFile(path.join(release, 'template/src/App.ts'), '\n// target release 1.2.3\n');
  releaseCli = path.join(root, 'release-cli');
  for (const directory of ['bin', 'src']) await fs.cp(path.join(cli, directory), path.join(releaseCli, directory), { recursive: true });
  await fs.writeFile(path.join(releaseCli, 'package.json'), JSON.stringify({ ...JSON.parse(await fs.readFile(path.join(cli, 'package.json'), 'utf8')), version: '1.2.3' }));
  await fs.mkdir(path.join(releaseCli, 'node_modules/@cossackframework'), { recursive: true });
  await fs.symlink(release, path.join(releaseCli, 'node_modules/@cossackframework/scaffold'), 'junction');
  for (const name of ['core', 'framework', 'renderer']) await fs.symlink(path.join(cli, 'node_modules/@cossackframework', name), path.join(releaseCli, 'node_modules/@cossackframework', name), 'junction');
  for (const name of ['prompts', 'tsx', 'typescript-api', 'vite', 'zod']) await fs.symlink(path.join(modules, name), path.join(releaseCli, 'node_modules', name), 'junction');
  tools = path.join(root, 'tools'); await fs.mkdir(tools);
  await fs.writeFile(path.join(tools, 'pnpm'), `#!/usr/bin/env node
const fs = require('node:fs'); const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === 'view') console.log(JSON.stringify(process.env.FIXTURE_LATEST ?? '1.2.3'));
else if (args[0] === 'add') {
  const releases = JSON.parse(process.env.FIXTURE_RELEASES);
  const [name, target] = Object.entries(releases).find(([name]) => args.includes(name)) ?? [];
  if (!target || !['--ignore-scripts', '--ignore-workspace', '--save-exact', '--lockfile=false'].every(value => args.includes(value))) process.exit(9);
  fs.appendFileSync(process.env.FIXTURE_DOWNLOADS, process.cwd() + '\\n');
  if (process.env.FIXTURE_FAIL_DOWNLOAD) { console.error('download-private-value'); process.exit(1); }
  fs.mkdirSync('node_modules/@cossackframework', { recursive: true });
  fs.symlinkSync(target, path.resolve('node_modules', name.slice(0, name.lastIndexOf('@'))), 'junction');
  if (process.env.FIXTURE_EDIT) fs.appendFileSync(process.env.FIXTURE_EDIT, '\\n');
} else if (args[0] === 'install') {
  fs.appendFileSync(process.env.FIXTURE_INSTALLS, 'install\\n');
  if (process.env.CI && !args.includes('--no-frozen-lockfile')) { console.error('ERR_PNPM_OUTDATED_LOCKFILE'); process.exit(1); }
  if (process.env.FIXTURE_FAIL_INSTALL) { console.error('install-private-value'); process.exit(1); }
} else process.exit(8);
`, { mode: 0o755 });
}, 15000);
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

function environment(overrides = {}) {
  return { ...process.env, PATH: tools + path.delimiter + process.env.PATH,
    FIXTURE_RELEASES: JSON.stringify({ 'cossack@1.2.3': releaseCli, ['@cossackframework/scaffold@' + installed]: scaffold }), FIXTURE_DOWNLOADS: path.join(root, 'downloads'), FIXTURE_INSTALLS: path.join(root, 'installs'), ...overrides };
}

async function run(args = [], env = {}) {
  let result;
  try {
    result = { ...await exec(process.execPath, [bin, 'upgrade', '--json', ...args], { cwd: app, timeout: 20000,
      env: environment(env) }), code: 0 };
  } catch (error) { result = error; }
  expect(result.stderr).toBe('');
  expect(result.stdout).not.toContain('private-value');
  expect(result.stdout.trim().split('\n')).toHaveLength(1);
  const value = JSON.parse(result.stdout);
  expect(value).toMatchObject({ schemaVersion: 1, command: 'upgrade', ok: result.code === 0 });
  const downloads = await fs.readFile(path.join(root, 'downloads'), 'utf8').catch(() => '');
  for (const directory of downloads.trim().split('\n').filter(Boolean)) await expect(fs.access(directory)).rejects.toThrow();
  return value;
}

async function snapshot() {
  const entries = {};
  async function visit(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else entries[path.relative(app, target)] = await fs.readFile(target, 'base64');
    }
  }
  await visit(app); return entries;
}

describe('release-aligned upgrade planning and application', () => {
  it('plans the requested release, preserves edits, applies owned changes, and repeats without effects', async () => {
    const pkg = await json('package.json');
    pkg.dependencies.hono = '^999.0.0';
    pkg.dependencies['@cossackframework/auth'] = '^999.0.0';
    pkg.dependencies['user-only'] = 'file:private-value';
    delete pkg.devDependencies.typescript;
    await write('package.json', pkg);
    await write('src/models/User.ts', '// local user model\n');
    const appSource = await read('src/App.ts');
    const before = await snapshot();
    const preview = await run(['--tag=next', '--dry-run']);
    expect(preview.ok, JSON.stringify(preview.diagnostics)).toBe(true);
    expect(preview.data.plan.templateVersion).toBe('1.2.3');
    expect(preview.data.plan.dependencies.additions).toContainEqual({ name: 'release-added', section: 'dependencies', to: '^2.0.0' });
    expect(preview.data.plan.dependencies.removals).toContainEqual(expect.objectContaining({ name: 'ws' }));
    expect(preview.data.plan.dependencies.conflicts.map(item => item.name)).toEqual(expect.arrayContaining(['hono', '@cossackframework/auth', 'typescript']));
    expect(preview.data.plan.files.writes).toEqual([]);
    expect(preview.data.plan.hasRecipe).toBe(true);
    expect(await snapshot()).toEqual(before);
    const applied = await run(['--tag=1.2.3']);
    expect(applied.ok, JSON.stringify(applied.diagnostics)).toBe(true);
    expect(await read('src/App.ts')).toBe(appSource);
    expect(await read('src/models/User.ts')).toBe('// local user model\n');
    const changed = await json('package.json');
    expect(changed.dependencies).toMatchObject({ '@cossackframework/core': '^1.2.3', '@cossackframework/auth': '^999.0.0',
      hono: '^999.0.0', 'release-added': '^2.0.0', 'user-only': 'file:private-value' });
    expect(changed.dependencies).not.toHaveProperty('ws');
    expect(changed.devDependencies).not.toHaveProperty('typescript');
    await expect(fs.access(path.join(app, '.cossack'))).rejects.toThrow();
    expect(changed.cossack.template).not.toBe('1.2.3');
    const completed = await snapshot();
    const repeat = await run(['--tag=1.2.3']);
    expect(repeat.ok).toBe(true);
    expect(repeat.data.effects).toEqual([]);
    expect(repeat.data.plan.install.required).toBe(false);
    expect(await snapshot()).toEqual(completed);
    expect(await fs.readFile(path.join(root, 'installs'), 'utf8')).toBe('install\n');
  }, 20000);

  it('updates the lockfile when CI is set', async () => {
    const applied = await run(['--tag=1.2.3'], { CI: '1' });
    expect(applied.ok, JSON.stringify(applied.diagnostics)).toBe(true);
    expect(await fs.readFile(path.join(root, 'installs'), 'utf8')).toBe('install\n');
  }, 20000);

  it('takes what the recipe owns from the release the project declares', async () => {
    const pkg = await json('package.json'); pkg.dependencies.hono = '^999.0.0'; await write('package.json', pkg);
    const result = await run(['--tag=1.2.3', '--dry-run']);
    expect(result.ok).toBe(true);
    expect(result.data.plan.dependencies.ownershipSource).toBe('recipe');
    expect(result.data.plan.dependencies.updates).toContainEqual(expect.objectContaining({ name: '@cossackframework/core', to: '^1.2.3' }));
    expect(result.data.plan.dependencies.conflicts).toContainEqual({ name: 'hono', reason: 'locally-modified', resolution: 'preserve' });
  });

  it('fails before project effects when the CLI of the release cannot load', async () => {
    const before = await snapshot();
    const result = await run(['--tag=1.2.3'], { FIXTURE_FAIL_DOWNLOAD: '1' });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_CLI_UNAVAILABLE');
    await expect(exec(process.execPath, [bin, 'upgrade', '--tag=1.2.3'], {
      cwd: app, timeout: 10000, env: environment({ FIXTURE_FAIL_DOWNLOAD: '1' }),
    })).rejects.toMatchObject({ stderr: expect.stringContaining('download-private-value') });
    expect(await snapshot()).toEqual(before);
  });

  it('records applied changes and recovery when dependency installation fails', async () => {
    const result = await run(['--tag=1.2.3'], { FIXTURE_FAIL_INSTALL: '1' });
    expect(result.ok).toBe(false);
    expect(result.data).toMatchObject({ status: 'partial-failure', applied: { dependencies: true, installed: false } });
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_INSTALL_FAILED');
    expect(result.data.nextActions).toContain('pnpm install');
    expect((await json('package.json')).dependencies['@cossackframework/core']).toBe('^1.2.3');
  });

  it('detects an edit to pnpm-workspace.yaml made during target package loading', async () => {
    const before = await read('package.json');
    const result = await run(['--tag=1.2.3'], { FIXTURE_EDIT: path.join(app, 'pnpm-workspace.yaml') });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_PLAN_STALE');
    expect(await read('package.json')).toBe(before);
  });

  it('has no option that replaces a project file', async () => {
    const before = await snapshot();
    const result = await run(['--tag=1.2.3', '--force-file=src/App.ts']);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_OPTION_UNKNOWN');
    expect(await snapshot()).toEqual(before);
  });

  it('rejects malformed ownership instead of silently treating the application as unmanaged', async () => {
    const before = await read('package.json');
    await fs.mkdir(path.join(app, '.cossack'), { recursive: true });
    await write('.cossack/scaffold.json', '{"secret":"parser-private-value"');
    const result = await run(['--tag=1.2.3']);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_MANIFEST_INVALID');
    expect(await read('package.json')).toBe(before);
  });

  it('rejects a symbolic link at a file the upgrade writes, before changing the app or the linked file', async () => {
    const outside = path.join(root, 'shared.yaml');
    const original = await read('pnpm-workspace.yaml');
    await fs.writeFile(outside, original);
    await fs.rm(path.join(app, 'pnpm-workspace.yaml'));
    await fs.symlink(outside, path.join(app, 'pnpm-workspace.yaml'));
    const before = await read('package.json');
    const result = await run(['--tag=1.2.3']);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_PATH_UNSAFE');
    expect(await fs.readFile(outside, 'utf8')).toBe(original);
    expect(await read('package.json')).toBe(before);
  });

  it('redacts custom specifiers from an unmanaged application dependency plan', async () => {
    await write('package.json', { dependencies: { '@cossackframework/core': 'https://user:private-value@example.test/core.tgz' } });
    const result = await run(['--tag=1.2.3', '--dry-run']);
    expect(result.ok).toBe(true);
    expect(result.data.plan.dependencies.updates).toEqual([
      { name: '@cossackframework/core', section: 'dependencies', from: '[custom specifier]', to: '^1.2.3', changed: true },
    ]);
  });

  it('runs the upgrade code of the requested release, not its own', async () => {
    const file = path.join(releaseCli, 'src/upgrade-dependencies.js');
    const source = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, source.replace('export async function planUpgradeDependencies(', `
export async function planUpgradeDependencies(...args) {
  const result = await plan(...args);
  result.next.releaseCode = '1.2.3';
  return result;
}
async function plan(`));
    const applied = await run(['--tag=latest']);
    expect(applied.ok, JSON.stringify(applied.diagnostics)).toBe(true);
    expect((await json('package.json')).releaseCode).toBe('1.2.3');
    const { stdout } = await exec(process.execPath, [bin, 'upgrade', '--dry-run'], { cwd: app, timeout: 20000, env: environment() });
    expect(stdout).toContain('Running the upgrade command of Cossack 1.2.3...');
    expect(stdout).toContain('Upgrading app at');
  }, 20000);

  it('reports a release whose CLI stops without a result', async () => {
    await fs.writeFile(path.join(releaseCli, 'bin/cossack.js'), 'process.exit(3);');
    const result = await run(['--tag=1.2.3']);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].code).toBe('COSSACK_UPGRADE_CLI_FAILED');
  });

  it('refuses a tag that points to an older release', async () => {
    const before = await snapshot();
    const result = await run([], { FIXTURE_LATEST: '0.9.11' });
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]).toMatchObject({ code: 'COSSACK_UPGRADE_OLDER', message: expect.stringContaining('--tag next') });
    expect(await snapshot()).toEqual(before);
  });

  it('uses real pnpm to fetch the CLI and an ESM-only scaffold from a local registry', async () => {
    const source = pathToFileURL(path.join(scaffold, 'src/index.js')).href;
    const packages = {
      cossack: { manifest: { bin: { cossack: './bin.js' } }, file: 'bin.js', text: `
        console.log(JSON.stringify({ schemaVersion: 1, command: 'upgrade', ok: true, data: { args: process.argv.slice(2) }, diagnostics: [] }));` },
      '@cossackframework/scaffold': { manifest: { exports: { '.': { import: './index.js' }, './package.json': './package.json' } }, file: 'index.js',
        text: `export * from ${JSON.stringify(source)}; export const fetched = true;` },
    };
    let origin;
    for (const [name, entry] of Object.entries(packages)) {
      entry.id = name.replace(/\W/g, '');
      const stage = path.join(root, 'packed-' + entry.id); await fs.mkdir(path.join(stage, 'package'), { recursive: true });
      entry.manifest = { name, version: '1.2.3', type: 'module', ...entry.manifest };
      await fs.writeFile(path.join(stage, 'package/package.json'), JSON.stringify(entry.manifest));
      await fs.writeFile(path.join(stage, 'package', entry.file), entry.text);
      await exec('tar', ['-czf', path.join(root, entry.id + '.tgz'), '-C', stage, 'package']);
      entry.bytes = await fs.readFile(path.join(root, entry.id + '.tgz'));
    }
    const server = createServer((req, res) => {
      const url = decodeURIComponent(req.url);
      const tarball = Object.values(packages).find(entry => url === `/${entry.id}.tgz`);
      if (tarball) { res.end(tarball.bytes); return; }
      const [name, entry] = Object.entries(packages).find(([name]) => url.startsWith('/' + name)) ?? [];
      if (!entry) { res.writeHead(404); res.end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ name, 'dist-tags': { latest: '1.2.3' }, time: { '1.2.3': '2020-01-01T00:00:00.000Z' },
        versions: { '1.2.3': { ...entry.manifest, dist: { tarball: `${origin}/${entry.id}.tgz`,
          shasum: createHash('sha1').update(entry.bytes).digest('hex') } } } }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    // Another pnpm would come from this registry.
    const manifest = JSON.parse(await fs.readFile(path.join(app, 'package.json'), 'utf8'));
    delete manifest.packageManager;
    delete manifest.devEngines;
    await fs.writeFile(path.join(app, 'package.json'), JSON.stringify(manifest, null, 2));
    const env = { pnpm_config_registry: origin, pnpm_config_store_dir: path.join(root, 'pnpm-store'), pnpm_config_cache_dir: path.join(root, 'pnpm-cache'), CI: 'true' };
    try {
      const { stdout, stderr } = await exec(process.execPath, [bin, 'upgrade', '--dry-run', '--json', '--conflicts=markers'],
        { cwd: app, timeout: 45000, env: { ...process.env, ...env } });
      expect(stderr).toBe('');
      expect(JSON.parse(stdout)).toMatchObject({ ok: true, data: { args: ['upgrade', app, '--tag', '1.2.3', '--conflicts', 'markers', '--dry-run', '--json'] } });
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      const loaded = await loadUpgradeScaffold('1.2.3');
      expect(loaded.api.fetched).toBe(true);
      await loaded.close();
    } finally { vi.unstubAllEnvs(); await new Promise(resolve => server.close(resolve)); }
  }, 60000);
});

describe('the hand-over to another release', () => {
  it('orders versions as semver does', () => {
    const sorted = ['0.9.11', '1.0.0-canary.2', '1.0.0-rc.1', '1.0.0-rc.2', '1.0.0-rc.10', '1.0.0', '1.0.1', '1.10.0', '2.0.0-rc.1'];
    expect([...sorted].reverse().sort(compareVersions)).toEqual(sorted);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  it('passes only options that this release accepts too', async () => {
    const { parseFlags } = await import('../src/flags.js');
    const { commandSpecs } = await import('../src/command-specs.js');
    const [, ...args] = handoffArguments('/app', '1.2.3', { conflicts: 'markers', dryRun: true, force: true, yes: true, json: true });
    expect(currentNames(['upgrade', ...args]).notes).toEqual([]);
    expect(parseFlags(args, commandSpecs.upgrade)).toEqual({ args: ['/app'],
      flags: { tag: '1.2.3', conflicts: 'markers', 'dry-run': true, force: true, yes: true, json: true } });
  });
});
