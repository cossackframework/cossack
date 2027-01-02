import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addFeature, createApp, renderRecipe, resolveRecipe } from '../src/index.js';
import { authStore } from '../src/registry.js';
import { readWorker } from './cloudflare-config.js';

const directories = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true }))); });
const text = (files, rel) => files.get(rel)?.content.toString();

describe('cms recipe', () => {
  it('brings auth and the dashboard, with accounts on the ORM in the CMS\'s database', () => {
    const recipe = resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] });
    expect(recipe.resolvedFeatures).toEqual(['ui', 'database', 'auth', 'dashboard', 'markdown', 'cms']);
    expect(recipe.config.database).toBe('romedb');
    expect(authStore(recipe.resolvedFeatures)).toBe('cms');
    expect(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['auth'] }).resolvedFeatures).toContain('database');
    expect(() => resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'], authMethods: 'oauth', oauth: 'github' })).toThrow(/always signs in with email and password/);
  });

  it('keeps a CMS project on RomeDB whatever database an older release read for it', async () => {
    for (const [adapter, database] of [['cloudflare', 'd1'], ['node', 'sqlite']]) {
      const recipe = resolveRecipe({ adapter, preset: 'minimal', features: ['cms'], database });
      expect(recipe.config.database).toBe('romedb');
      const files = await renderRecipe(recipe);
      expect(text(files, 'src/orm/factory.ts')).toContain("import { romedb } from '@cossackframework/romedb/orm';");
      expect(text(files, 'src/orm/factory.ts')).not.toMatch(/\bd1\(|sqlite/);
    }
  });

  it('refuses another database a person names for a CMS project', async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-cms-database-'));
    directories.push(cwd);
    await expect(createApp('site', { cwd, adapter: 'cloudflare', preset: 'minimal', features: ['cms'], database: 'd1', interactive: false }))
      .rejects.toMatchObject({ code: 'COSSACK_CMS_DATABASE', message: expect.stringContaining('--database d1') });
    await createApp('site', { cwd, adapter: 'cloudflare', preset: 'minimal', features: ['cms'], database: 'romedb', interactive: false });
    const root = path.join(cwd, 'site');
    await expect(addFeature(root, 'jobs', { database: 'postgres', runtime: 'cloudflare', interactive: false })).rejects.toMatchObject({ code: 'COSSACK_CMS_DATABASE' });
  });

  it('mounts the CMS from its package: the project holds its own configuration and no shell', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }));
    const pkg = JSON.parse(text(files, 'package.json'));
    expect(pkg.cossack).toEqual({ runtime: 'node', packages: ['@cossackframework/cms'], features: ['cms'], template: expect.stringMatching(/^\d+\.\d+\.\d+/) });
    for (const rel of ['src/pages/auth/login/index.ts', 'src/pages/dashboard/layout.ts', 'src/pages/dashboard/users/index.ts', 'src/dashboard/list-table.ts', 'src/dashboard/registry.ts',
      'src/dashboard/modules/users.ts', 'src/dashboard/types.ts', 'src/auth.ts', 'src/auth-input.ts', 'src/brand.ts', 'src/services/users.ts', 'src/middlewares/auth.ts', 'src/config/auth.ts', 'src/lib/permissions.ts'])
      expect(files.has(rel), rel).toBe(false);
    const own = rel => !/^src\/(?:models|migrations|seeders)\//.test(rel) && rel !== 'src/orm/factory.ts' && rel !== 'src/middlewares/orm.ts';
    expect([...files.keys()].filter(rel => rel.startsWith('src/') && own(rel)).sort()).toEqual([
      'src/App.ts', 'src/bootstrap/middlewares.ts', 'src/client/entry-client.ts', 'src/cms.config.ts', 'src/components/ui/index.ts', 'src/config/app.ts', 'src/config/cache.ts', 'src/config/cors.ts',
      'src/env.d.ts', 'src/index.ts', 'src/root.ts', 'src/stores.client.ts', 'src/style.css', 'src/tests/config.test.ts', 'src/vite-env.d.ts',
    ]);
    expect([...files.keys()].filter(rel => /^src\/(?:models|migrations)\//.test(rel)).sort()).toEqual(['src/migrations/index.ts', 'src/models/index.ts']);
    expect([...files].filter(([, entry]) => entry.capability === 'cms').map(([rel]) => rel).sort()).toEqual(['.github/workflows/cossack-update.yml', 'src/cms.config.ts']);
    expect(text(files, 'src/cms.config.ts')).toContain('export const options: CmsProjectConfig = {');
    expect(text(files, 'src/cms.config.ts')).toContain('export const modules = [contentModule, formsModule];');
    expect(text(files, 'src/cms.config.ts')).toContain("import { nodeStorage } from '@cossackframework/cms/storage/node';");
    expect(text(files, 'src/cms.config.ts')).toContain('export const storage = nodeStorage;');
    expect([...files.keys()].filter(rel => rel.startsWith('src/pages/') || rel.startsWith('src/plugins/') || rel.startsWith('src/cms/') || rel.startsWith('src/dashboard/'))).toEqual([]);
    expect(files.has('src/pages/index.ts')).toBe(false);
    for (const rel of ['src/lib/uuid.ts', 'src/services/security.ts', 'src/tenants.ts']) expect(files.has(rel), rel).toBe(false);
    expect(text(files, 'src/seeders/application.seeder.ts')).toContain('Add application seed data here.');
    expect(text(files, 'src/bootstrap/middlewares.ts')).toContain('  ormRequestMiddleware,\n  ...cmsMiddlewares,');
    const middlewares = text(files, 'src/bootstrap/middlewares.ts');
    expect(middlewares).toContain("import { cmsMiddlewares } from '@cossackframework/cms/app/cms/middlewares';");
    expect(middlewares).toContain('  ...cmsMiddlewares,');
    expect(middlewares).not.toContain('../auth');
    expect(text(files, 'src/index.ts')).toContain("import { cmsAppOptions, startCmsMaintenance } from '@cossackframework/cms/app/cms/entry';");
    expect(text(files, 'src/index.ts')).toContain('  started: startCmsMaintenance,');
    expect(text(files, 'vite.config.ts')).not.toContain('@cossackframework/cms');
    expect(text(files, 'src/style.css')).toContain('@import "@cossackframework/cms/app/cms/blocks.css";');
    expect(text(files, 'src/style.css')).toContain('@source "../node_modules/@cossackframework/cms/app/src";');
    expect(pkg.dependencies).toMatchObject({ '@cossackframework/cms': expect.any(String), '@cossackframework/auth': expect.any(String), '@aws-sdk/client-s3': expect.any(String), '@aws-sdk/s3-request-presigner': expect.any(String), sharp: expect.any(String) });
    for (const name of ['@tiptap/core', '@simplewebauthn/browser', 'uqr']) expect(pkg.dependencies).not.toHaveProperty(name);
    expect(pkg.dependencies).toHaveProperty('@cossackframework/database');
    expect(pkg.dependencies['@romedb/client']).toMatch(/^\d/);
    expect(pkg.dependencies['@romedb/client']).toBe(pkg.dependencies['@romedb/node']);
    expect(text(files, '.gitignore')).toContain('storage/media/');
    const orm = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['dashboard'] }), { servedFiles: true });
    expect(text(orm, 'src/auth.ts')).toContain('export const twoFactorAvailable = true;');
    expect(orm.has('src/services/security.ts')).toBe(true);
    expect(text(orm, 'src/models/index.ts')).toContain('...accountModels');
    expect(text(orm, 'src/passkeys.client.ts')).not.toContain('@simplewebauthn');
    expect(JSON.parse(text(orm, 'package.json')).cossack.packages).toEqual(['@cossackframework/dashboard']);
    expect(orm.has('src/pages/dashboard/index.ts')).toBe(true);
    expect(orm.has('src/dashboard/registry.ts')).toBe(true);
    expect(text(orm, 'src/bootstrap/middlewares.ts')).toContain('  ...authMiddlewares,');
  });

  it('keeps the served shell for the package\'s own application', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }), { servedFiles: true });
    for (const rel of ['src/pages/auth/login/index.ts', 'src/pages/dashboard/layout.ts', 'src/dashboard/list-table.ts', 'src/dashboard/registry.ts', 'src/middlewares/auth.ts', 'src/config/auth.ts'])
      expect(files.has(rel), rel).toBe(true);
  });

  it('renders the workflow that the dashboard\'s Update button starts', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }));
    const workflow = text(files, '.github/workflows/cossack-update.yml');
    expect(files.get('.github/workflows/cossack-update.yml').capability).toBe('cms');
    expect(workflow).toContain('repository_dispatch:\n    types: [cossack-update]');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain("VERSION: ${{ github.event.client_payload.version || inputs.version || 'latest' }}");
    expect(workflow.indexOf('Check the requested version')).toBeLessThan(workflow.indexOf('actions/checkout'));
    expect(workflow).not.toMatch(/run:[^\n]*\$\{\{/);
    expect(workflow).toContain('pnpm exec cossack upgrade --tag "$VERSION" --json');
    expect(workflow).toContain("MODE: ${{ vars.COSSACK_UPDATE_MODE || 'pull-request' }}");
    expect(workflow).toContain('if [ "$MODE" = "push" ] && [ "$NEEDS_REVIEW" = "false" ] && [ "$CHECKS" = "success" ]; then');
    expect(workflow).not.toMatch(/secrets\./);
    const plain = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['dashboard'] }));
    expect(plain.has('.github/workflows/cossack-update.yml')).toBe(false);
  });

  it('renders the same project files on every runtime, apart from the storage it names', async () => {
    const node = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }));
    const worker = await renderRecipe(resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: ['cms'] }));
    const cms = files => [...files].filter(([, entry]) => entry.capability === 'cms').map(([rel]) => rel).sort();
    expect(cms(worker)).toEqual(cms(node));
    expect(text(worker, 'src/index.ts')).toContain("export { RomeDBPendingWrites, PluginBridge, PluginTail } from '@cossackframework/cms/app/cms/worker';");
    expect(text(worker, 'src/index.ts')).toContain('    cmsScheduled(env, ctx);');
    expect(text(node, 'src/index.ts')).not.toContain('cmsFetch');
    expect(text(worker, 'src/cms.config.ts')).toContain("import { cloudflareStorage } from '@cossackframework/cms/storage/cloudflare';");
    expect(text(worker, 'src/cms.config.ts')).toContain('export const storage = cloudflareStorage;');
    const afterStorage = source => source.slice(source.indexOf('export const resources'));
    expect(afterStorage(text(worker, 'src/cms.config.ts'))).toBe(afterStorage(text(node, 'src/cms.config.ts')));
  });

  it('binds the Images binding and runs maintenance every minute on Workers', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: ['cms'] }));
    const config = readWorker(text(files, 'cloudflare.config.ts'));
    expect(config.env.IMAGES.type).toBe('images');
    expect(config.triggers.map(trigger => trigger.schedule)).toEqual(['* * * * *']);
    const dependencies = JSON.parse(text(files, 'package.json')).dependencies;
    expect(dependencies).not.toHaveProperty('sharp');
    expect(dependencies).not.toHaveProperty('@romedb/node');
  });

  it('holds the pages of visitors in Workers Cache, and leaves the default entrypoint uncached', async () => {
    for (const features of [['cms'], ['cms', 'schedules', 'jobs']]) {
      const files = await renderRecipe(resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features }));
      const config = readWorker(text(files, 'cloudflare.config.ts'));
      expect(config.exports.CmsPages).toEqual({ type: 'worker', cache: { enabled: true } });
      expect(config).not.toHaveProperty('cache');
      const entry = text(files, 'src/index.ts');
      expect(entry).toContain('export const CmsPages = cmsPages(app.fetch);');
      expect(entry).toContain('  fetch: cmsFetch(app.fetch),');
      expect(entry).not.toContain('fetch: app.fetch');
    }
    const plain = await renderRecipe(resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: ['dashboard'] }));
    expect(readWorker(text(plain, 'cloudflare.config.ts')).exports).not.toHaveProperty('CmsPages');
    expect(text(plain, 'src/index.ts')).toContain('fetch: app.fetch,');
  });

  it('binds R2 media on Workers', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: ['cms'] }));
    const config = readWorker(text(files, 'cloudflare.config.ts'));
    expect(config.env.MEDIA.type).toBe('r2');
    expect(Object.keys(JSON.parse(text(files, 'package.json')).dependencies).filter(name => name.startsWith('@aws-sdk/'))).toEqual([]);
  });

  it('starts a CMS project from the minimal preset and refuses the examples', async () => {
    const recipe = resolveRecipe({ adapter: 'cloudflare', features: ['cms'] });
    expect(recipe.preset).toBe('minimal');
    expect(recipe.resolvedFeatures).not.toContain('examples');
    const files = await renderRecipe(recipe);
    expect([...files.keys()].filter(file => file.startsWith('src/pages/'))).toEqual([]);
    expect(resolveRecipe({ adapter: 'node' }).preset).toBe('full-stack');
    expect(() => resolveRecipe({ adapter: 'node', preset: 'full-stack', features: ['cms'] })).toThrow(/cannot be combined with examples/);
    expect(() => resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms', 'examples'] })).toThrow(/cannot be combined with examples/);
  });

  it('lists the OAuth providers in src/cms.config.ts and serves their routes from the package', async () => {
    const recipe = resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: ['cms'], authMethods: 'credentials,oauth', oauth: 'github,google' });
    const files = await renderRecipe(recipe, { authSecret: 'abcdefghijklmnopqrstuvwxyz123456' });
    expect(text(files, 'src/cms.config.ts')).toContain("    oauth: ['github', 'google'],");
    expect(text(files, '.dev.vars.example')).toContain('GOOGLE_CLIENT_ID=');
    expect(readWorker(text(files, 'cloudflare.config.ts')).env).toMatchObject({ OAUTH_SECRET: { type: 'secret' }, GITHUB_CLIENT_SECRET: { type: 'secret' } });
    expect(files.has('src/pages/auth/[provider]/callback.ts')).toBe(false);
    expect((await import('../src/cms-recipe.js')).isServedCmsPath('src/pages/auth/[provider]/callback.ts')).toBe(true);
    expect(text(files, 'src/index.ts')).not.toContain('oauth');
    const plain = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }));
    expect(text(plain, 'src/cms.config.ts')).toContain("    // oauth: ['github'],");
  });

  it('leaves the default theme and the editor out of applications without cms', async () => {
    const files = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['dashboard'] }));
    expect([...files.keys()].some(rel => rel.startsWith('src/plugins/'))).toBe(false);
    expect(JSON.parse(text(files, 'package.json')).dependencies).not.toHaveProperty('@tiptap/core');
  });

  it('keeps the application seeder that makes an administrator for projects without the CMS', async () => {
    const both = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms', 'database'] }));
    expect(text(both, 'src/seeders/application.seeder.ts')).toContain('Add application seed data here.');
    expect(text(both, 'src/models/index.ts')).toContain('...accountModels');
    const plain = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['dashboard'] }));
    expect(text(plain, 'src/seeders/application.seeder.ts')).toContain('ADMIN_EMAIL');
    expect(both.has('src/auth.ts')).toBe(false);
    expect(text(both, 'src/bootstrap/middlewares.ts')).toContain('  ormRequestMiddleware,\n  ...cmsMiddlewares,');
  });

  it('refuses to add cms to a project whose data is in another database', async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-cms-recipe-'));
    directories.push(cwd);
    const { projectDir } = await createApp('orm-auth', { cwd, adapter: 'node', preset: 'auth', interactive: false });
    await expect(addFeature(projectDir, 'cms', { interactive: false })).rejects.toThrow(/keeps its data in another database/);
  });
  it('reads the recipe from the CMS application: what is served and rendered', async () => {
    const { isCmsPath, isServedCmsPath } = await import('../src/cms-recipe.js');
    const cmsAppDir = path.join(path.dirname(createRequire(import.meta.url).resolve('@cossackframework/cms/package.json')), 'app');
    const manifest = JSON.parse(await fs.readFile(path.join(cmsAppDir, 'cossack-recipe.json'), 'utf8'));
    const copy = JSON.parse(await fs.readFile(new URL('../src/cms-recipe.json', import.meta.url), 'utf8'));
    expect(copy, 'copy packages/cms/app/cossack-recipe.json to packages/scaffold/src/cms-recipe.json').toEqual(manifest);
    for (const rel of manifest.served) await expect(fs.access(path.join(cmsAppDir, rel)), rel).resolves.toBeUndefined();
    for (const rel of manifest.rendered) expect(isCmsPath(rel), rel).toBe(true);
    for (const rel of ['src/cms/site.ts', 'src/pages/dashboard/index.ts', 'src/pages/dashboard/layout.ts', 'src/pages/auth/login/index.ts', 'src/dashboard/list-table.ts', 'src/auth.ts'])
      expect(isServedCmsPath(rel), rel).toBe(true);
    for (const rel of ['src/cms.config.ts', 'src/stores.client.ts', 'src/App.ts', 'src/config/app.ts', 'src/bootstrap/middlewares.ts']) expect(isServedCmsPath(rel), rel).toBe(false);
    const held = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }), { servedFiles: true });
    const project = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['cms'] }));
    for (const rel of held.keys()) expect(project.has(rel), rel).toBe(!isServedCmsPath(rel));
    const database = await renderRecipe(resolveRecipe({ adapter: 'node', preset: 'minimal', features: ['auth'] }), { servedFiles: true });
    expect(text(database, 'src/auth.ts')).not.toContain('@cossackframework/cms');
  });
});
