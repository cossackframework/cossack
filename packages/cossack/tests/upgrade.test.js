import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';

import * as scaffold from '@cossackframework/scaffold';
import {
  addFeature,
  createApp,
  putBase,
  readBase,
  readManifest,
  renderRecipe,
} from '@cossackframework/scaffold';
import {
  collectCossackDeps,
  detectPackageManager,
  upgradeCommand,
} from '../src/commands/upgrade.js';
import { parseFlags } from '../src/flags.js';

const releases = vi.hoisted(() => ({ older: null }));
vi.mock('../src/upgrade-scaffold.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadUpgradeScaffold: tag => tag === releases.older?.version ? releases.older : actual.loadUpgradeScaffold(tag) };
});

const installs = vi.hoisted(() => ({ recorded: null, answer: null }));
vi.mock('../src/package-manager.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, execPackageManager: async (...args) => installs.answer ? installs.answer(args[1]) : installs.recorded ? void installs.recorded.push(args.slice(0, 2)) : actual.execPackageManager(...args) };
});

let temporaryParent;
const installedVersion = JSON.parse(await fs.readFile(new URL('../../scaffold/package.json', import.meta.url), 'utf8')).version;

function sha(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

async function write(root, relative, content) {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return sha(content);
}

async function seedProject(options = {}) {
  const result = await createApp('app', {
    cwd: temporaryParent,
    adapter: 'node',
    preset: 'minimal',
    interactive: false,
    ...options,
  });
  const pkg = JSON.parse(await fs.readFile(path.join(result.projectDir, 'package.json'), 'utf8'));
  await fs.writeFile(
    path.join(result.projectDir, 'package.json'),
    JSON.stringify({ name: 'app', type: 'module', cossack: pkg.cossack }, null, 2) + '\n',
  );
  return result;
}

function makeContext(root, flags) {
  const { args, flags: parsed } = parseFlags([`--tag=${installedVersion}`, ...flags]);
  return {
    args,
    context: {
      flags: parsed,
      cwd: root,
      force: parsed.force === true,
      dryRun: parsed['dry-run'] === true,
    },
  };
}

async function runUpgrade(root, flags) {
  const { args, context } = makeContext(root, flags);
  return upgradeCommand(args, context);
}

beforeEach(async () => {
  temporaryParent = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-upgrade-test-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  releases.older = null;
  installs.recorded = null;
  installs.answer = null;
  vi.restoreAllMocks();
  await fs.rm(temporaryParent, { recursive: true, force: true });
});

describe('collectCossackDeps', () => {
  it('gathers cossack and @cossackframework packages across dependency sections', () => {
    const deps = collectCossackDeps({
      dependencies: {
        '@cossackframework/framework': '^0.7.4',
        cossack: '^0.7.4',
        hono: '^5.0.0',
      },
      devDependencies: {
        '@cossackframework/core': '^0.7.4',
      },
    });
    expect(Object.keys(deps).sort()).toEqual([
      '@cossackframework/core',
      '@cossackframework/framework',
      'cossack',
    ]);
  });
});

describe('upgrade package manager detection', () => {
  it.each([
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
  ])('detects %s', async (lockfile, manager) => {
    await fs.writeFile(path.join(temporaryParent, lockfile), '');
    await expect(detectPackageManager(temporaryParent)).resolves.toBe(manager);
  });

  it('uses packageManager metadata when no lockfile exists', async () => {
    await fs.writeFile(
      path.join(temporaryParent, 'package.json'),
      JSON.stringify({ packageManager: 'bun@1.2.20' }),
    );
    await expect(detectPackageManager(temporaryParent)).resolves.toBe('bun');
  });

  it('uses the package manager of the workspace that the project is in', async () => {
    const member = path.join(temporaryParent, 'sites/docs');
    await write(member, 'package.json', '{}');
    await write(temporaryParent, 'pnpm-lock.yaml', '');
    await write(temporaryParent, 'pnpm-workspace.yaml', 'allowBuilds:\n  esbuild: true\n');
    await expect(detectPackageManager(member)).resolves.toBe('npm');
    await write(temporaryParent, 'pnpm-workspace.yaml', 'packages:\n  - sites/*\n');
    await expect(detectPackageManager(member)).resolves.toBe('pnpm');
  });
});

describe('recipe upgrades', () => {
  it('migrates legacy pnpm build approvals before reinstalling', async () => {
    const project = await seedProject();
    const packagePath = path.join(project.projectDir, 'package.json');
    await fs.writeFile(
      packagePath,
      JSON.stringify({
        name: 'app',
        type: 'module',
        cossack: { runtime: 'node', features: [], template: installedVersion },
        pnpm: {
          onlyBuiltDependencies: ['esbuild', 'sharp', 'workerd', 'canvas'],
        },
      }, null, 2) + '\n',
    );
    const workspacePath = path.join(project.projectDir, 'pnpm-workspace.yaml');
    await fs.rm(workspacePath);

    await runUpgrade(project.projectDir, ['--dry-run']);
    expect(JSON.parse(await fs.readFile(packagePath, 'utf8')))
      .toHaveProperty('pnpm.onlyBuiltDependencies');
    await expect(fs.access(workspacePath)).rejects.toThrow();

    await runUpgrade(project.projectDir, []);
    expect(JSON.parse(await fs.readFile(packagePath, 'utf8')))
      .not.toHaveProperty('pnpm');
    const workspace = await fs.readFile(workspacePath, 'utf8');
    expect(workspace).toContain('sharp: true');
    expect(workspace).toContain('canvas: true');
  });

  it('writes no pnpm settings and no empty sections in a member of a workspace', async () => {
    const { projectDir } = await seedProject();
    await fs.rm(path.join(projectDir, 'pnpm-workspace.yaml'));
    await write(temporaryParent, 'pnpm-workspace.yaml', 'packages:\n  - app\n');

    const [code, output] = await upgradeJson(projectDir, []);
    expect(code).toBe(0);
    expect(output.data.plan.files.writes).toEqual([]);
    await expect(fs.access(path.join(projectDir, 'pnpm-workspace.yaml'))).rejects.toThrow();
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
    expect(Object.keys(pkg)).not.toContain('optionalDependencies');
  });

  it('rejects obsolete manifests instead of taking a legacy template path', async () => {
    const project = await seedProject();
    const manifestPath = path.join(project.projectDir, '.cossack/scaffold.json');
    const manifest = { ...await readManifest(project.projectDir), schemaVersion: 1 };
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(runUpgrade(project.projectDir, ['--dry-run'])).resolves.toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Unsupported scaffold manifest schema 1'));
    } finally {
      errorSpy.mockRestore();
    }
  });
});

async function seedOlderFile(projectDir, relative, old, edited = old) {
  const manifest = await readManifest(projectDir);
  manifest.files[relative].hash = sha(old);
  manifest.files[relative].base = await putBase(projectDir, old);
  await fs.writeFile(path.join(projectDir, '.cossack/scaffold.json'), JSON.stringify(manifest, null, 2) + '\n');
  await write(projectDir, relative, edited);
}

async function upgradeJson(root, flags) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const code = await runUpgrade(root, [...flags, '--json']);
  const output = JSON.parse(log.mock.calls.at(-1)[0]);
  return [code, output];
}

describe('projects from before the served CMS', () => {
  it('refuses a project that holds a copied CMS, and writes nothing', async () => {
    const project = await seedProject();
    const manifestPath = path.join(project.projectDir, '.cossack/scaffold.json');
    const manifest = { ...await readManifest(project.projectDir), files: { 'src/cms/index.ts': { capability: 'cms', hash: sha('// copied\n') } } };
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    const source = JSON.stringify(manifest, null, 2) + '\n';
    await fs.writeFile(manifestPath, source);
    const [code, output] = await upgradeJson(project.projectDir, []);
    expect(code).toBe(1);
    expect(JSON.stringify(output)).toContain('COSSACK_UPGRADE_CMS_COPIED');
    expect(JSON.stringify(output)).toContain('cossack create --features cms');
    expect(await fs.readFile(manifestPath, 'utf8')).toBe(source);
  });
});


describe('a project\'s own files', () => {
  async function cmsProject() {
    return (await createApp('app', { cwd: temporaryParent, adapter: 'cloudflare', preset: 'minimal', features: ['cms'], interactive: false })).projectDir;
  }
  async function installCms(root, field) {
    const directory = path.join(root, 'node_modules/@cossackframework/cms');
    await fs.mkdir(path.join(directory, 'app/src'), { recursive: true });
    await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ name: '@cossackframework/cms', version: '0.9.0',
      cossack: { root: 'app/src', host: ['cms.config.ts', 'stores.client.ts'], ...field } }));
  }
  const exists = file => fs.access(file).then(() => true, () => false);

  it('changes dependencies only, and leaves the project\'s files as they are', async () => {
    const root = await cmsProject();
    const entry = path.join(root, 'src/index.ts');
    const edited = (await fs.readFile(entry, 'utf8')) + '\n// The project\'s own line.\n';
    await fs.writeFile(entry, edited);
    await fs.rm(path.join(root, 'vitest.config.ts'));
    await fs.appendFile(path.join(root, 'pnpm-workspace.yaml'), "# The project's own.\noverrides:\n  left-pad: 1.3.0\n");
    await installCms(root, {});

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(output.data.status).toBe('completed');
    expect(output.data.plan.files.writes.map(file => file.path).filter(file => file !== 'pnpm-workspace.yaml')).toEqual([]);
    expect(output.data.plan.recipe.moves).toBe(false);
    expect(await fs.readFile(entry, 'utf8')).toBe(edited);
    expect(await exists(path.join(root, 'vitest.config.ts'))).toBe(false);
    const workspace = await fs.readFile(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toContain('left-pad: 1.3.0');
    expect(workspace).toContain('workerd: true');
    expect(await exists(path.join(root, '.cossack'))).toBe(false);
    expect(output.data.applied.hostSteps).toEqual([]);
    const [, again] = await upgradeJson(root, []);
    expect(again.data.plan.files.writes).toEqual([]);
    expect(await fs.readFile(path.join(root, 'pnpm-workspace.yaml'), 'utf8')).toBe(workspace);
  });

  it('replaces the Wrangler configuration, and only shows that in a dry run', async () => {
    const root = await cmsProject();
    const wrangler = '{ "name": "shop", "main": "src/index.ts", "compatibility_date": "2026-06-06", "env": { "staging": {} } }';
    await fs.rm(path.join(root, 'cloudflare.config.ts'));
    await write(root, 'wrangler.jsonc', wrangler);
    await installCms(root, {});

    const [, planned] = await upgradeJson(root, ['--dry-run']);
    expect(planned.data.plan.files.writes).toContainEqual({ path: 'cloudflare.config.ts' });
    expect(planned.data.plan.files.deletes).toContain('wrangler.jsonc');
    expect(await fs.readFile(path.join(root, 'wrangler.jsonc'), 'utf8')).toBe(wrangler);
    expect(await exists(path.join(root, 'cloudflare.config.ts'))).toBe(false);

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(output.data.applied.files).toContain('cloudflare.config.ts');
    expect(await exists(path.join(root, 'wrangler.jsonc'))).toBe(false);
    expect(await fs.readFile(path.join(root, 'cloudflare.config.ts'), 'utf8')).toContain("name: 'shop'");
  });

  it('changes the source forms of an older project once, and only shows that in a dry run', async () => {
    const root = await cmsProject();
    await installCms(root, {});
    const page = "import { Cossack } from '@cossackframework/core';\nexport class Page extends Cossack<Env> {}\n";
    await write(root, 'src/pages/own/index.ts', page);
    await write(root, 'src/pages/own/view.ts', "import { html } from '@cossackframework/core';\nexport const view = Card => html`<p><${Card} size=\"sm\">Body</${Card}></p>`;\n");
    await fs.rm(path.join(root, 'src/env.d.ts'));
    const file = path.join(root, 'package.json');
    const declare = async version => {
      releases.older = { version, close: async () => {}, api: scaffold };
      const pkg = JSON.parse(await fs.readFile(file, 'utf8'));
      pkg.dependencies['@cossackframework/framework'] = version;
      await fs.writeFile(file, JSON.stringify(pkg));
    };
    await declare('1.0.0-rc.4.1');
    const { writes } = (await upgradeJson(root, ['--dry-run']))[1].data.plan.files;
    expect(writes).not.toContainEqual({ path: 'src/pages/own/index.ts' });
    expect(writes).toContainEqual({ path: 'src/pages/own/view.ts' });
    await declare('0.9.8');
    expect((await upgradeJson(root, ['--dry-run']))[1].data.plan.files.writes).toEqual(expect.arrayContaining([{ path: 'src/pages/own/index.ts' }, { path: 'src/env.d.ts' }]));
    expect(await fs.readFile(path.join(root, 'src/pages/own/index.ts'), 'utf8')).toBe(page);
    installs.recorded = [];
    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(installs.recorded).toHaveLength(1);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).dependencies['@cossackframework/framework']).toBe(installedVersion);
    expect(output.data.applied.files).toEqual(expect.arrayContaining(['src/pages/own/index.ts', 'src/env.d.ts']));
    expect(await fs.readFile(path.join(root, 'src/pages/own/index.ts'), 'utf8')).toContain('class Page extends Cossack {}');
    expect(await fs.readFile(path.join(root, 'src/pages/own/view.ts'), 'utf8')).toContain("html`<p>${component(Card, { size: 'sm' }, 'Body')}</p>`");
  });

  it('moves a flat page of the last release, and writes the imports of core', async () => {
    const root = await cmsProject();
    await installCms(root, {});
    const file = path.join(root, 'package.json');
    const project = JSON.parse(await fs.readFile(file, 'utf8'));
    project.dependencies['@cossackframework/framework'] = '1.0.0-rc.7';
    await fs.writeFile(file, JSON.stringify(project));
    releases.older = { version: '1.0.0-rc.7', close: async () => {}, api: scaffold };
    await write(root, 'src/pages/own.ts', "import { Cossack } from '@cossackframework/core';\nimport { html } from '@cossackframework/renderer';\nimport { text } from '../text';\nexport default class Own extends Cossack { render() { return html`${text}`; } }\n");
    const { files } = (await upgradeJson(root, ['--dry-run']))[1].data.plan;
    expect(files.writes).toContainEqual({ path: 'src/pages/own/index.ts' });
    expect(files.writes).not.toContainEqual({ path: 'src/pages/own.ts' });
    expect(files.deletes).toEqual(['src/pages/own.ts']);
    const [code] = await upgradeJson(root, []);
    expect(code).toBe(0);
    await expect(fs.access(path.join(root, 'src/pages/own.ts'))).rejects.toThrow();
    expect(await fs.readFile(path.join(root, 'src/pages/own/index.ts'), 'utf8')).toMatch(/^import \{ Cossack, html \} from '@cossackframework\/core';\nimport \{ text \} from '\.\.\/\.\.\/text';/);
  });

  it('writes the current command names into the scripts, and names the workflows that need them', async () => {
    const root = await cmsProject();
    const file = path.join(root, 'package.json');
    const project = JSON.parse(await fs.readFile(file, 'utf8'));
    project.scripts = { ...project.scripts, 'migrate:remote': 'cossack migrate latest --remote', seed: 'cossack seed run', own: 'node own.mjs --remote' };
    await fs.writeFile(file, JSON.stringify(project, null, 2));
    await write(root, '.github/workflows/deploy.yml', 'run: |\n  pnpm exec cossack migration up --remote\n  pnpm exec cossack deploy\n');
    await installCms(root, {});
    const renamed = { 'migrate:remote': 'cossack migration up --target remote', seed: 'cossack seeder run' };

    const [, planned] = await upgradeJson(root, ['--dry-run']);
    expect(Object.fromEntries(planned.data.plan.scripts.map(({ name, to }) => [name, to]))).toEqual(renamed);
    expect(planned.data.plan.nextActions).toContain('.github/workflows/deploy.yml runs cossack commands with removed names. Each command prints the name to write.');
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(project);

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(output.data.applied.scripts).toEqual(['migrate:remote', 'seed']);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).scripts).toEqual({ ...project.scripts, ...renamed });
    expect((await upgradeJson(root, []))[1].data.plan.scripts).toEqual([]);
  });

  it('adds the AWS SDK packages to a project that uses S3 storage', async () => {
    installs.recorded = [];
    const sdk = scaffold.s3Dependencies();
    const names = Object.keys(sdk);
    const project = async (name, options) => {
      const { projectDir } = await createApp(name, { cwd: temporaryParent, adapter: 'node', preset: 'minimal', interactive: false, ...options });
      const file = path.join(projectDir, 'package.json');
      return { projectDir, file, read: async () => JSON.parse(await fs.readFile(file, 'utf8')) };
    };
    const cms = await project('cms-app', { features: ['cms'] });
    const before = await cms.read();
    expect(before.dependencies).toMatchObject(sdk);
    delete before.dependencies['@aws-sdk/s3-request-presigner'];
    before.dependencies['@cossackframework/framework'] = '1.0.0-rc.6';
    await fs.writeFile(cms.file, JSON.stringify(before));
    releases.older = { version: '1.0.0-rc.6', close: async () => {}, api: { ...scaffold, renderRecipe: async (...args) => {
      const rendered = await scaffold.renderRecipe(...args);
      const pkg = JSON.parse(rendered.get('package.json').content.toString());
      delete pkg.dependencies['@aws-sdk/s3-request-presigner'];
      return rendered.set('package.json', { ...rendered.get('package.json'), content: Buffer.from(JSON.stringify(pkg)) });
    } } };
    await upgradeJson(cms.projectDir, []);
    expect((await cms.read()).dependencies).toMatchObject(sdk);

    const own = await project('own-storage');
    expect((await upgradeJson(own.projectDir, ['--dry-run']))[1].data.plan.dependencies.additions).toEqual([]);
    await write(own.projectDir, 'src/files.ts', "import { createS3StorageProvider } from '@cossackframework/framework/storage/s3';\n");
    await upgradeJson(own.projectDir, []);
    expect((await own.read()).dependencies).toMatchObject(sdk);
    expect((await upgradeJson(own.projectDir, ['--dry-run']))[1].data.plan.dependencies.additions).toEqual([]);

    const pkg = await own.read();
    delete pkg.cossack;
    pkg.dependencies = { '@cossackframework/framework': 'workspace:*', [names[0]]: '^3.0.0' };
    pkg.devDependencies = {};
    await fs.writeFile(own.file, JSON.stringify(pkg));
    installs.answer = () => ({ stdout: JSON.stringify(installedVersion) });
    await upgradeJson(own.projectDir, []);
    expect((await own.read()).dependencies).toMatchObject({ [names[0]]: '^3.0.0', [names[1]]: sdk[names[1]] });
  });

  it('keeps wrangler for a script of the project, but not for the script that the conversion removes', async () => {
    const root = await cmsProject();
    await fs.rm(path.join(root, 'cloudflare.config.ts'));
    await write(root, 'wrangler.jsonc', '{ "name": "shop", "main": "src/index.ts", "compatibility_date": "2026-06-06" }');
    await installCms(root, {});
    const file = path.join(root, 'package.json');
    const project = JSON.parse(await fs.readFile(file, 'utf8'));
    releases.older = { version: '0.9.8', close: async () => {}, api: { ...scaffold, renderRecipe: async (...args) => {
      const rendered = await scaffold.renderRecipe(...args);
      const pkg = JSON.parse(rendered.get('package.json').content.toString());
      pkg.devDependencies.wrangler = '^4.115.0';
      return rendered.set('package.json', { ...rendered.get('package.json'), content: Buffer.from(JSON.stringify(pkg)) });
    } } };
    const upgraded = async scripts => {
      await fs.writeFile(file, JSON.stringify({ ...project, scripts: { ...project.scripts, 'cf-typegen': 'wrangler types', ...scripts },
        dependencies: { ...project.dependencies, '@cossackframework/framework': '^0.9.8' },
        devDependencies: { ...project.devDependencies, wrangler: '^4.115.0' } }));
      const [, output] = await upgradeJson(root, ['--dry-run']);
      return output.data.plan.dependencies;
    };
    expect((await upgraded({})).removals.map(item => item.name)).toContain('wrangler');
    const kept = await upgraded({ 'deploy:static': 'wrangler deploy --config wrangler.static.jsonc' });
    expect(kept.removals.map(item => item.name)).not.toContain('wrangler');
    expect(kept.preserved).toContainEqual(expect.objectContaining({ name: 'wrangler', scripts: ['deploy:static'] }));
  });

  it('writes a host module the package needs and the project lacks, and lists the changes it asks for', async () => {
    const root = await cmsProject();
    await fs.rm(path.join(root, 'src/stores.client.ts'));
    await installCms(root, { hostTemplate: '99.0.0', hostSteps: { '99.0.0': ['cloudflare.config.ts: add the SEARCH binding.'], '0.1.0': ['An old step.'] } });
    const before = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).cossack.template;

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(output.data.applied.files).toContain('src/stores.client.ts');
    expect(await exists(path.join(root, 'src/stores.client.ts'))).toBe(true);
    expect(output.data.applied.hostSteps).toEqual([{ package: '@cossackframework/cms', version: '0.9.0', template: '99.0.0',
      steps: ['cloudflare.config.ts: add the SEARCH binding.'], files: ['src/stores.client.ts'] }]);
    expect(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).cossack.template).toBe(before);
  });

  it('writes the files a newer template adds when the project lacks them, and nothing into a folder of the project\'s own', async () => {
    const root = await cmsProject();
    for (const relative of ['orm.config.ts', 'src/orm', 'src/models', 'src/seeders']) await fs.rm(path.join(root, relative), { recursive: true });
    await fs.rm(path.join(root, 'src/migrations'), { recursive: true });
    await write(root, 'src/migrations/0001_own.ts', '// The project\'s own migration.\n');
    await installCms(root, { host: ['cms.config.ts', 'stores.client.ts', 'orm/factory.ts'], hostTemplate: '99.0.0',
      hostSteps: { '99.0.0': ['src/bootstrap/middlewares.ts: list ormRequestMiddleware first.'] },
      hostFiles: { '99.0.0': ['orm.config.ts', 'src/orm/', 'src/models/', 'src/migrations/', 'src/seeders/'], '0.1.0': ['src/old.ts'] } });

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    const [steps] = output.data.applied.hostSteps;
    expect(steps.steps).toEqual(['src/bootstrap/middlewares.ts: list ormRequestMiddleware first.']);
    expect(steps.files).toContain('orm.config.ts');
    expect(steps.files).toContain('src/orm/factory.ts');
    expect(steps.files).toContain('src/models/index.ts');
    expect(steps.files).toContain('src/seeders/index.ts');
    expect(steps.files.filter(file => file.startsWith('src/migrations/'))).toEqual([]);
    expect(await fs.readdir(path.join(root, 'src/migrations'))).toEqual(['0001_own.ts']);

    await fs.writeFile(path.join(root, 'src/models/index.ts'), '// The project\'s own model.\n');
    const [, again] = await upgradeJson(root, []);
    expect(again.data.applied.hostSteps[0].files).toEqual([]);
    expect(await fs.readFile(path.join(root, 'src/models/index.ts'), 'utf8')).toBe('// The project\'s own model.\n');
  });

  it('completes a folder that holds only files of the release, as the first run of a 0.9.2 project leaves it', async () => {
    const root = await cmsProject();
    const cms = { host: ['cms.config.ts', 'stores.client.ts', 'orm/factory.ts'], hostTemplate: '99.0.0',
      hostFiles: { '99.0.0': ['src/orm/', 'src/models/', 'src/seeders/'] } };
    const hostModules = ['src/orm/factory.ts', 'src/seeders/index.ts'];
    const afterFirstRun = async () => {
      const kept = await Promise.all(hostModules.map(file => fs.readFile(path.join(root, file))));
      for (const folder of ['src/orm', 'src/models', 'src/seeders']) await fs.rm(path.join(root, folder), { recursive: true });
      for (const [index, file] of hostModules.entries()) await write(root, file, kept[index]);
    };
    await afterFirstRun();
    await installCms(root, cms);

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    const [steps] = output.data.applied.hostSteps;
    expect(steps.files).toContain('src/models/index.ts');
    expect(steps.files).toContain('src/seeders/application.seeder.ts');
    expect(steps.files.filter(file => hostModules.includes(file))).toEqual([]);
    expect(await exists(path.join(root, 'src/models/index.ts'))).toBe(true);

    for (const own of [{ file: 'src/seeders/index.ts', text: '// The project\'s own seeders.\n' }, { file: 'src/seeders/Own.ts', text: 'export {};\n' }]) {
      await afterFirstRun();
      await write(root, own.file, own.text);
      const [, next] = await upgradeJson(root, []);
      expect(next.data.applied.hostSteps[0].files.filter(file => file.startsWith('src/seeders/'))).toEqual([]);
      expect(await exists(path.join(root, 'src/seeders/application.seeder.ts'))).toBe(false);
      await fs.rm(path.join(root, 'src/seeders'), { recursive: true });
      await upgradeJson(root, []);
    }
  });

  const older = text => String(text).replaceAll(`^${installedVersion}`, '^0.9.2');
  async function declareOlder(root) {
    const file = path.join(root, 'package.json');
    await fs.writeFile(file, older(await fs.readFile(file, 'utf8')));
  }
  const olderRelease = (overrides = {}) => ({ version: '0.9.2', close: async () => {}, api: {
    ...scaffold,
    resolveRecipe(input) {
      if (input.database === 'romedb') throw new Error('Unknown database provider "romedb". Supported values: d1, sqlite.');
      return scaffold.resolveRecipe(input);
    },
    async readManifest(root) {
      const own = await scaffold.readManifest(root);
      return { ...own, config: { ...own.config, database: undefined } };
    },
    async renderRecipe(recipe, options) {
      const files = await scaffold.renderRecipe(recipe, options);
      const pkg = files.get('package.json');
      files.set('package.json', { ...pkg, content: Buffer.from(older(pkg.content)) });
      return files;
    },
    ...overrides,
  } });

  it('renders what the declared release owned from that release\'s own reading of the recipe', async () => {
    const root = await cmsProject();
    await declareOlder(root);
    releases.older = olderRelease();
    const [code, output] = await upgradeJson(root, ['--dry-run']);
    expect(code).toBe(0);
    expect(output.data.status).toBe('dry-run');
    expect(output.data.plan.dependencies.updates).toContainEqual(expect.objectContaining({
      name: '@cossackframework/framework', from: '^0.9.2', to: `^${installedVersion}`, changed: true }));
  });

  it('names the release that refuses the recipe', async () => {
    const root = await cmsProject();
    await declareOlder(root);
    releases.older = olderRelease({ readManifest: undefined });
    const [code, output] = await upgradeJson(root, ['--dry-run']);
    expect(code).toBe(1);
    const text = JSON.stringify(output);
    expect(text).toContain('COSSACK_UPGRADE_RECIPE_REFUSED');
    expect(text).toContain('Cossack 0.9.2 cannot render this project\'s recipe: Unknown database provider \\"romedb\\"');
  });

  it('moves a recipe from an older manifest into package.json and removes the file records', async () => {
    const root = await cmsProject();
    const manifestFile = path.join(root, '.cossack/scaffold.json');
    const packageFile = path.join(root, 'package.json');
    const recorded = await readManifest(root);
    const pkg = JSON.parse(await fs.readFile(packageFile, 'utf8'));
    const { features: _features, template: _template, ...cossack } = pkg.cossack;
    await fs.writeFile(packageFile, JSON.stringify({ ...pkg, cossack }, null, 2) + '\n');
    await fs.mkdir(path.dirname(manifestFile), { recursive: true });
    const base = await putBase(root, '// an old base\n');
    await fs.writeFile(manifestFile, JSON.stringify({ ...recorded, recordsFiles: undefined, templateVersion: '0.8.5',
      dependencyBaseline: { dependencies: {}, devDependencies: {} }, files: { 'src/index.ts': { capability: 'base', hash: sha('x'), base } } }));
    await installCms(root, {});

    const [code, output] = await upgradeJson(root, []);
    expect(code).toBe(0);
    expect(output.data.status).toBe('completed');
    expect(JSON.parse(await fs.readFile(packageFile, 'utf8')).cossack).toMatchObject({ runtime: 'cloudflare', packages: ['@cossackframework/cms'], features: ['cms'], template: '0.8.5' });
    expect(await exists(path.join(root, '.cossack'))).toBe(false);
    const [, again] = await upgradeJson(root, []);
    expect(again.data.applied.recipe).toBe(false);
  });
});

describe('a project without a recipe', () => {
  const dependencies = { '@cossackframework/framework': '^1.0.0-rc.5', '@cossackframework/solar-icons': '^0.9.0', '@cossackframework/old-icons': '^0.8.0' };
  const registry = missing => async ([command, spec, field]) => {
    if (command === 'install') throw Object.assign(new Error('failed'), { stdout: 'Progress: resolved 1\nERR_PNPM_LINKED_PKG_DIR_NOT_FOUND  No folder ../engine' });
    if (field === 'dist-tags') {
      if (missing) throw new Error('offline');
      return { stdout: JSON.stringify({ latest: '0.9.0' }) };
    }
    if (/-icons@/.test(spec)) throw new Error('No matching version');
    return { stdout: JSON.stringify(installedVersion) };
  };
  const seed = async () => {
    const root = path.join(temporaryParent, 'plain');
    await write(root, 'package.json', JSON.stringify({ name: 'plain', dependencies }));
    await write(root, 'pnpm-lock.yaml', '');
    return root;
  };

  it('keeps the newest version of a package with its own releases, and shows why the installation failed', async () => {
    const root = await seed();
    installs.answer = registry(false);
    expect(await runUpgrade(root, ['--yes'])).toBe(1);
    const next = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).dependencies;
    expect(next).toEqual({ '@cossackframework/framework': `^${installedVersion}`, '@cossackframework/solar-icons': '^0.9.0', '@cossackframework/old-icons': '^0.9.0' });
    const printed = [...console.log.mock.calls, ...console.error.mock.calls].flat().join('\n');
    expect(printed).toContain('ERR_PNPM_LINKED_PKG_DIR_NOT_FOUND');
    expect(printed).not.toContain('Progress:');
  });

  it('prints why it refuses, and changes nothing', async () => {
    const root = await seed();
    installs.answer = registry(true);
    expect(await runUpgrade(root, ['--yes'])).toBe(1);
    expect(console.error.mock.calls.flat().join('\n')).toContain('Could not resolve @cossackframework/solar-icons');
    expect(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).dependencies).toEqual(dependencies);
  });
});
