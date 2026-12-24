import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '@cossackframework/scaffold';
import { cossackApp, projectModule, packageEntries, viteRequestsSkipTheWorker } from '../src/vite.js';

const roots = [];
afterEach(async () => { for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });

async function install(root, name, files) {
  const directory = path.join(root, 'node_modules', name);
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(directory, rel)), { recursive: true });
    await fs.writeFile(path.join(directory, rel), typeof content === 'string' ? content : JSON.stringify(content));
  }
}

const recorded = name => `options => ({ name: '${name}', options })`;
async function project(options, mounted = []) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-vite-preset-'));
  roots.push(cwd);
  const { projectDir: root } = await createApp('app', { cwd, interactive: false, preset: 'minimal', ...options });
  await install(root, '@cossackframework/framework', {
    'package.json': { name: '@cossackframework/framework', type: 'module', exports: {
      './vite-plugin': { types: './types.d.ts', import: './plugin.js' }, './vite-security-plugin': { import: './security.js' },
      './vite-ssg-plugin': { import: './ssg.js' }, './package-mounts': { import: './mounts.js' }, './markdown-processor': { import: './markdown.js' } } },
    'plugin.js': ['cossackPages', 'cossackLang', 'cossackMiddlewares', 'cossackConfig', 'cossackBuildBudgets', 'cossackWorkflows', 'cossackSchedules']
      .map(name => `export const ${name} = ${recorded(name)};`).join('\n'),
    'security.js': `export const cossackSecurityPlugin = ${recorded('cossackSecurityPlugin')};`,
    'ssg.js': `export const cossackSsg = ${recorded('cossackSsg')};`,
    'markdown.js': `export const processMarkdown = Object.assign(async () => ({ html: '', frontmatter: {} }), { framework: true });`,
    'mounts.js': `export const mountedPackages = () => ${JSON.stringify(mounted)};`,
  });
  await install(root, '@cloudflare/vite-plugin', { 'package.json': { name: '@cloudflare/vite-plugin', type: 'module', exports: { '.': { import: './index.js' } } }, 'index.js': `export const cloudflare = ${recorded('cloudflare')};` });
  await install(root, '@cossackframework/node-adapter', { 'package.json': { name: '@cossackframework/node-adapter', type: 'module', exports: { './vite': { import: './vite.js' } } }, 'vite.js': `export const cossackNode = ${recorded('cossackNode')};` });
  await install(root, '@tailwindcss/vite', { 'package.json': { name: '@tailwindcss/vite', type: 'module', exports: { '.': { require: './no.cjs', import: './index.js' } } }, 'index.js': `export default ${recorded('tailwind')};` });
  return root;
}
const configOf = (root, options = {}, env = { mode: 'production', command: 'build' }) => cossackApp({ root, ...options })(env);
const plugin = (config, name) => config.plugins.find(entry => entry.name === name);
const names = config => config.plugins.map(entry => entry.name);

describe('cossack/vite preset', () => {
  it('resolves a project dependency by its import condition', async () => {
    const root = await project({ adapter: 'node' });
    expect(projectModule(root, '@tailwindcss/vite')).toBe(path.join(await fs.realpath(root), 'node_modules/@tailwindcss/vite/index.js'));
    expect(projectModule(root, '@cossackframework/framework/vite-plugin')).toMatch(/plugin\.js$/);
    expect(projectModule(root, 'not-installed')).toBeNull();
  });

  it('composes the Cloudflare runtime, and sends one Wrangler configuration path to every plugin that reads it', async () => {
    const root = await project({ adapter: 'cloudflare' });
    const config = await configOf(root, { configPath: 'deployment/worker.jsonc', cloudflare: { auxiliaryWorkers: [] } });
    expect(names(config)).toEqual(['tailwind', 'cloudflare', 'cossackBuildBudgets', 'cossackSecurityPlugin', 'cossackPages', 'cossackLang', 'cossackMiddlewares', 'cossackConfig', 'cossackSsg']);
    expect(plugin(config, 'cloudflare').options).toEqual({ viteEnvironment: { name: 'ssr' }, configPath: 'deployment/worker.jsonc', auxiliaryWorkers: [] });
    for (const name of ['cossackBuildBudgets', 'cossackConfig', 'cossackPages']) expect(plugin(config, name).options.configPath).toBe('deployment/worker.jsonc');
    expect(plugin(config, 'cossackPages').options.capabilities).toEqual({ runtime: 'cloudflare', requirements: [] });
    expect(config.resolve.alias).toEqual({ '@': path.join(root, 'src'), '~': path.join(root, 'dist/client') });
    expect(config.build.minify).toBe(true);
    expect(config.server.watch.ignored).toEqual(['**/.wrangler/**', '**/storage/**', '**/.cossack/*-pending/**']);
  });

  it('names the supported version when the Cloudflare Vite plugin 2 is installed', async () => {
    const root = await project({ adapter: 'cloudflare' });
    await install(root, '@cloudflare/vite-plugin', { 'package.json': { name: '@cloudflare/vite-plugin', version: '2.2.3', type: 'module', exports: { '.': { import: './index.js' } } } });
    await expect(configOf(root)).rejects.toThrow('Install @cloudflare/vite-plugin@^1.48.0');
    await expect(configOf(root, { runtime: 'node' })).resolves.toBeDefined();
  });

  it('builds the browser and the server of a Node project with one command', async () => {
    const root = await project({ adapter: 'node' });
    const config = await configOf(root);
    expect(config.environments.ssr.build).toMatchObject({ ssr: true, outDir: 'dist/server', rolldownOptions: { input: 'src/index.ts' } });
    const built = [];
    await config.builder.buildApp({ environments: { client: 'client', ssr: 'ssr' }, build: async environment => { built.push(environment); } });
    expect(built).toEqual(['client', 'ssr']);
    let running = 0, most = 0;
    const slow = { environments: { client: 'client', ssr: 'ssr' }, build: async () => { most = Math.max(most, ++running); await new Promise(done => setTimeout(done, 5)); running--; } };
    await config.builder.buildApp(slow);
    expect(most).toBe(2);
    most = 0;
    await (await configOf(root, { parallelBuild: false })).builder.buildApp(slow);
    expect(most).toBe(1);
    const serverOnly = await configOf(root, {}, { mode: 'production', command: 'build', isSsrBuild: true });
    expect(serverOnly.builder).toBeUndefined();
    expect((await configOf(root, {}, { mode: 'development', command: 'serve' })).builder).toBeUndefined();
    const bundled = async (project, env) => {
      const { noExternal } = (await configOf(project, {}, env)).environments.ssr.resolve;
      return ['@cossackframework/core/routes', '@hono/otel'].every(id => noExternal.some(entry => entry instanceof RegExp && entry.test(id)));
    };
    expect(await bundled(root, { mode: 'production', command: 'build' })).toBe(true);
    expect(await bundled(root, { mode: 'development', command: 'serve' })).toBe(false);
    expect((await configOf(await project({ adapter: 'cloudflare' }))).builder).toBeUndefined();
  });

  it('gives the build what the recorded features need from the runtime', async () => {
    const root = await project({ adapter: 'node', preset: 'database' });
    const source = { file: 'package.json' };
    const web = await configOf(root);
    expect(names(web)).toContain('cossackNode');
    expect(names(web)).not.toContain('cloudflare');
    expect(plugin(web, 'cossackPages').options.capabilities).toEqual({ runtime: 'node', requirements: [{ feature: 'database/sqlite', source, requires: { filesystem: true } }] });
    expect(web.environments.ssr.resolve.noExternal).toEqual(expect.arrayContaining(['hono', 'css-tree']));
    expect(web.environments.ssr.optimizeDeps.include).toContain('@cossackframework/database');
    expect(web.environments.ssr.build.sourcemap).toBe(true);
    const stated = await configOf(root, { pages: { capabilities: { bindings: [], runtime: 'cloudflare' } } });
    expect(plugin(stated, 'cossackPages').options.capabilities).toMatchObject({ bindings: [], runtime: 'cloudflare', requirements: [expect.objectContaining({ feature: 'database/sqlite' })] });
  });

  it('names only the optional packages the project has', async () => {
    const minimal = await configOf(await project({ adapter: 'node' }));
    expect(minimal.resolve.dedupe).toEqual(['@cossackframework/core', '@cossackframework/renderer', '@cossackframework/framework', 'hono', 'reflect-metadata']);
    expect(minimal.environments.ssr.optimizeDeps.include).not.toContain('@cossackframework/ui');
    expect(minimal.environments.ssr.optimizeDeps.include).not.toContain('@cossackframework/ui/blocks');
    const full = await configOf(await project({ adapter: 'node', preset: 'full-stack' }));
    expect(full.resolve.dedupe).toEqual(expect.arrayContaining(['@cossackframework/ui', '@cossackframework/solar-icons', '@cossackframework/auth']));
    expect(full.environments.ssr.resolve.noExternal).toEqual(expect.arrayContaining(['@cossackframework/ui', '@cossackframework/solar-icons']));
    expect(full.environments.ssr.optimizeDeps.include).toEqual(expect.arrayContaining(['@cossackframework/ui', '@cossackframework/auth', '@cossackframework/database']));
    expect(full.environments.ssr.optimizeDeps.include).toContain('@cossackframework/ui/blocks');
  });

  it('adds the plugins of the workflow and schedule features', async () => {
    const config = await configOf(await project({ adapter: 'cloudflare', features: ['workflows', 'schedules'] }));
    expect(names(config)).toEqual(expect.arrayContaining(['cossackWorkflows', 'cossackSchedules']));
    expect(names(await configOf(await project({ adapter: 'cloudflare' })))).not.toContain('cossackWorkflows');
  });

  it('keeps Vite\'s own requests away from the Worker in development', async () => {
    const root = await project({ adapter: 'cloudflare' });
    const skipped = ['!/@vite/*', '!/@fs/*', '!/@id/*', '!/node_modules/*', '!/src/*'];
    expect(viteRequestsSkipTheWorker({ assets: { run_worker_first: ['/*', '!/assets/*'] } })).toEqual({ assets: { run_worker_first: skipped } });
    expect(viteRequestsSkipTheWorker({ assets: { run_worker_first: ['/*', '!/src/*'] } }).assets.run_worker_first).not.toContain('!/src/*');
    expect(viteRequestsSkipTheWorker({ assets: { run_worker_first: true } })).toEqual({ assets: { run_worker_first: ['/*', ...skipped] } });
    expect(viteRequestsSkipTheWorker({ assets: { binding: 'ASSETS' } })).toEqual({});
    expect(viteRequestsSkipTheWorker({})).toEqual({});
    const worker = { name: 'app', assets: { run_worker_first: ['/*', '!/assets/*'] } };
    const serve = plugin(await configOf(root, { cloudflare: { config: () => ({ vars: { A: '1' } }) } }, { mode: 'development', command: 'serve' }), 'cloudflare').options;
    expect(serve.config(worker)).toEqual({ vars: { A: '1' }, assets: { run_worker_first: skipped } });
    expect(plugin(await configOf(root, {}, { mode: 'development', command: 'serve' }), 'cloudflare').options.config(worker)).toEqual({ assets: { run_worker_first: skipped } });
    expect(plugin(await configOf(root), 'cloudflare').options.config).toBeUndefined();
  });

  it('adds up the Worker configuration of every part and the project\'s, none replacing another', async () => {
    const root = await project({ adapter: 'cloudflare' });
    const worker = { name: 'app', assets: { run_worker_first: ['/*'] } };
    const cms = () => ({ cloudflare: { config: () => ({ vars: { ROMEDB_URL: 'http://127.0.0.1:1', ROMEDB_TOKEN: 'local' }, exports: { PluginBridge: { type: 'worker-entrypoint' } } }) } });
    const other = () => ({ cloudflare: { config: { vars: { PART: '1' }, compatibility_flags: ['a'] } } });
    const changes = () => ({ cloudflare: { config: workerConfig => { workerConfig.changed = true; } } });
    const options = { parts: [cms, other, changes], cloudflare: { config: () => ({ vars: { ROMEDB_TOKEN: 'project' }, compatibility_flags: ['b'] }) } };
    const serve = plugin(await configOf(root, options, { mode: 'development', command: 'serve' }), 'cloudflare').options;
    const merged = serve.config(worker);
    expect(merged.vars).toEqual({ ROMEDB_URL: 'http://127.0.0.1:1', ROMEDB_TOKEN: 'project', PART: '1' });
    expect(merged.exports).toEqual({ PluginBridge: { type: 'worker-entrypoint' } });
    expect(merged.compatibility_flags).toEqual(['a', 'b']);
    expect(merged.assets.run_worker_first).toContain('!/@vite/*');
    expect(worker.changed).toBe(true);
    const build = plugin(await configOf(root, options), 'cloudflare').options;
    expect(build.config({ name: 'app' })).toEqual({ vars: { ROMEDB_URL: 'http://127.0.0.1:1', ROMEDB_TOKEN: 'project', PART: '1' }, exports: { PluginBridge: { type: 'worker-entrypoint' } }, compatibility_flags: ['a', 'b'] });
  });

  it('bundles every entry of core and the renderer for the development server, and neither for a build', async () => {
    const root = await project({ adapter: 'cloudflare' });
    await install(root, '@cossackframework/core', { 'package.json': { name: '@cossackframework/core', exports: {
      '.': './dist/index.js', './hooks': './dist/hooks/index.js', './package.json': './package.json', './theme/*': './dist/theme/*.css' } } });
    await install(root, '@cossackframework/renderer', { 'package.json': { name: '@cossackframework/renderer', exports: { '.': './dist/index.js', './server': './dist/server.js' } } });
    expect(packageEntries(root, '@cossackframework/core')).toEqual(['@cossackframework/core', '@cossackframework/core/hooks']);
    expect(packageEntries(root, 'not-installed')).toEqual([]);
    const entries = ['@cossackframework/core', '@cossackframework/core/hooks', '@cossackframework/renderer', '@cossackframework/renderer/server'];
    const serve = (await configOf(root, {}, { mode: 'development', command: 'serve' })).environments.ssr;
    expect(serve.optimizeDeps.include).toEqual(expect.arrayContaining(entries));
    expect(serve.optimizeDeps.exclude).toBeUndefined();
    expect(serve.dev).toEqual({ preTransformRequests: true });
    const built = (await configOf(root)).environments.ssr.optimizeDeps;
    expect(built.exclude).toEqual(['@cossackframework/core', '@cossackframework/renderer']);
    for (const entry of entries) expect(built.include).not.toContain(entry);
  });

  it('adds the part of a mounted package: its plugins, its options and its configuration', async () => {
    const root = await project({ adapter: 'node' }, []);
    const part = path.join(root, 'part.js');
    await fs.writeFile(part, `export const cossackVite = ({ runtime }) => ({
      setup: [{ name: 'database-dev' }], plugins: [{ name: 'icons' }], pluginPolicy: true,
      pages: { pluginIsolation: { runtime: 'kit/isolate' } }, cloudflare: { config: 'vars' },
      config: { environments: { ssr: { resolve: { external: ['native-' + runtime] } } } },
    });`);
    await install(root, '@cossackframework/framework', { 'mounts.js': `export const mountedPackages = () => [{ name: 'kit', vite: ${JSON.stringify(part)} }];` });
    const config = await configOf(root);
    expect(names(config)[0]).toBe('database-dev');
    expect(names(config).indexOf('icons')).toBeGreaterThan(names(config).indexOf('cossackConfig'));
    expect(names(config)).toContain('cossack-plugin-policy');
    expect(plugin(config, 'cossackPages').options.pluginIsolation).toEqual({ runtime: 'kit/isolate' });
    expect(config.environments.ssr.resolve.external).toEqual(['native-node']);
    expect(config.environments.ssr.resolve.noExternal).toContain('hono');
  });

  it('takes the project\'s own options last', async () => {
    const root = await project({ adapter: 'node', features: ['markdown'] });
    const processor = () => null;
    const config = await configOf(root, {
      markdownProcessor: processor, ssg: false, plugins: [{ name: 'own' }], pages: { developmentTraces: true },
      config: ({ mode }) => ({ build: { minify: false }, define: { MODE: JSON.stringify(mode) } }),
    });
    expect(plugin(config, 'cossackPages').options).toMatchObject({ markdownProcessor: processor, developmentTraces: true });
    expect(plugin(await configOf(root), 'cossackPages').options.markdownProcessor.framework).toBe(true);
    expect(plugin(await configOf(await project({ adapter: 'node' })), 'cossackPages').options).not.toHaveProperty('markdownProcessor');
    expect(names(config)).not.toContain('cossackSsg');
    expect(names(config).at(-1)).toBe('own');
    expect(config.build.minify).toBe(false);
    expect(config.define).toEqual({ MODE: '"production"' });
    expect((await configOf(root, { ssg: { baseUrl: 'https://example.test' } })).plugins.find(entry => entry.name === 'cossackSsg').options).toEqual({ baseUrl: 'https://example.test' });
  });
});
