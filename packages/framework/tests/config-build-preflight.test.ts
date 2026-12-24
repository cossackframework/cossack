// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { cossackConfig } from '../src/vite-plugin';
import { linkCloudflarePackages, writeCloudflareConfig } from './fixtures/cloudflare-project';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const privateValue = 'COSSACK_PRIVATE_CONFIG_VALUE_SENTINEL';
const text = (value: string) => ({ type: 'text', value });
async function fixture(requirements: string, env: Record<string, unknown> = {}, pkg: Record<string, unknown> = { cossack: { runtime: 'cloudflare' } }) {
  const root = mkdtempSync(join(tmpdir(), 'cossack-config-preflight-')); roots.push(root);
  mkdirSync(join(root, 'src/config'), { recursive: true });
  await linkCloudflarePackages(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', ...pkg }));
  await writeCloudflareConfig(root, { env });
  writeFileSync(join(root, 'src/config/app.ts'), `export const requirements = ${requirements}; export default () => { throw new Error('FACTORY_EXECUTED_SENTINEL'); };`);
  writeFileSync(join(root, 'entry.ts'), `import factories, { requirements } from 'virtual:cossack-config'; console.log(factories, requirements);`);
  return root;
}
function actualBuild(root: string, options: Parameters<typeof cossackConfig>[0] = {}, plugins: Plugin[] = [], mode = 'production') {
  return build({ root, mode, configFile: false, logLevel: 'silent', plugins: [cossackConfig(options), ...plugins],
    build: { outDir: 'dist', emptyOutDir: true, lib: { entry: join(root, 'entry.ts'), formats: ['es'], fileName: 'client' } } });
}
async function rejectsWithCode(operation: Promise<unknown>, code: string) {
  let failure: any;
  try { await operation; } catch (error) { failure = error; }
  expect(failure, 'preflight must reject the build').toBeDefined();
  const text = String(failure) + String(failure?.code ?? '');
  expect(text).toContain(code);
  expect(text).not.toContain(privateValue);
  expect(text).not.toContain('FACTORY_EXECUTED_SENTINEL');
}
it.each([
  ['{ bindings: { DB: { kind: "d1" } } }', {}, 'COSSACK_CONFIG_REQUIRED_MISSING'],
  ['{ variables: { PORT: { type: "number", coerce: true } } }', { PORT: text(privateValue) }, 'COSSACK_CONFIG_VARIABLE_INVALID'],
  ['{ bindings: { DB: { kind: "d1" } } }', { DB: { type: 'kv' } }, 'COSSACK_CONFIG_BINDING_INVALID'],
  ['dynamicRequirements()', {}, 'COSSACK_CONFIG_REQUIREMENTS_UNKNOWN'],
])('rejects %s before factory transforms, output cleanup, SSG hooks or type generation', async (requirements, env, code) => {
  const root = await fixture(requirements, env);
  mkdirSync(join(root, 'dist')); writeFileSync(join(root, 'dist/previous.txt'), 'preserved');
  const activity: string[] = [];
  const observer: Plugin = { name: 'observe-preflight-order', transform(_code, id) { activity.push('transform:' + id); }, closeBundle() { activity.push('closeBundle'); } };
  await rejectsWithCode(actualBuild(root, {}, [observer]), code);
  expect(activity).toEqual([]);
  expect(readFileSync(join(root, 'dist/previous.txt'), 'utf8')).toBe('preserved');
  expect(existsSync(join(root, 'dist/client.js'))).toBe(false);
  expect(existsSync(join(root, '.cossack/config.d.ts'))).toBe(false);
});
it('checks the declarations of the build mode', async () => {
  const root = await fixture('{ variables: { PORT: { type: "number", coerce: true } } }');
  await writeCloudflareConfig(root, { env: { PORT: text('81') } }, { staging: { env: {} }, complete: { env: { PORT: text('82') } } });
  await rejectsWithCode(actualBuild(root, {}, [], 'staging'), 'COSSACK_CONFIG_REQUIRED_MISSING');
  await expect(actualBuild(root, {}, [], 'complete')).resolves.toBeDefined();
  await expect(actualBuild(root)).resolves.toBeDefined();
});
it('allows unverified remote secrets and keeps values, metadata and factories out of client output', async () => {
  const root = await fixture('{ variables: { TOKEN: { type: "string", secret: true } } }', { PUBLIC_SETTING: text(privateValue) });
  await actualBuild(root);
  const output = readFileSync(join(root, 'dist/client.js'), 'utf8');
  expect(output).not.toContain(privateValue);
  expect(output).not.toContain('TOKEN');
  expect(output).not.toContain('FACTORY_EXECUTED_SENTINEL');
});
it.each(['node'] as const)('uses %s package metadata despite a leftover Cloudflare configuration', async runtime => {
  const root = await fixture('{ bindings: { DB: { kind: "d1", runtimes: ["cloudflare"] } }, variables: { PORT: { type: "number" } } }', {}, { cossack: { runtime } });
  await expect(actualBuild(root)).resolves.toBeDefined();
});
it('uses explicit runtime before scaffold metadata, and scaffold metadata before package metadata', async () => {
  const root = await fixture('{ bindings: { DB: { kind: "d1", runtimes: ["cloudflare"] } } }', {}, { cossack: { runtime: 'cloudflare' } });
  mkdirSync(join(root, '.cossack')); writeFileSync(join(root, '.cossack/scaffold.json'), JSON.stringify({ runtime: 'node' }));
  await expect(actualBuild(root)).resolves.toBeDefined();
  await rejectsWithCode(actualBuild(root, { runtime: 'cloudflare' }), 'COSSACK_CONFIG_REQUIRED_MISSING');
});
it('does not hard fail development startup against deployment declarations', async () => {
  const root = await fixture('{ variables: { PORT: { type: "number", coerce: true } } }');
  const plugin = cossackConfig() as any;
  await expect(Promise.resolve(plugin.configResolved({ root, command: 'serve', plugins: [] }))).resolves.toBeUndefined();
  expect(existsSync(join(root, '.cossack/config.d.ts'))).toBe(true);
});
it('rechecks edited declarations at buildStart and watches their origins', async () => {
  const root = await fixture('{ variables: { PORT: { type: "number", coerce: true } } }', { PORT: text('81') });
  const plugin = cossackConfig() as any;
  await plugin.configResolved({ root, command: 'build', plugins: [] });
  const watched: string[] = [];
  const context = { environment: { mode: 'build', name: 'client' }, addWatchFile(file: string) { watched.push(file); },
    error(error: any) { throw typeof error === 'string' ? new Error(error) : Object.assign(new Error(error.message), error); }, warn() {} };
  await plugin.buildStart.call(context);
  expect(watched).toContain(join(root, 'src/config/app.ts'));
  expect(watched).toContain(join(root, 'cloudflare.config.ts'));
  await writeCloudflareConfig(root, { env: { PORT: text(privateValue) } });
  await rejectsWithCode(Promise.resolve().then(() => plugin.buildStart.call(context)), 'COSSACK_CONFIG_VARIABLE_INVALID');
});

it('uses adapter dependency metadata without a Cloudflare configuration, and permits schema-only unknown targets', async () => {
  for (const pkg of [{ dependencies: { '@cossackframework/node-adapter': '0.8.3' } }, {}]) {
    const root = await fixture('{ variables: { PORT: { type: "number" } } }', {}, pkg);
    rmSync(join(root, 'cloudflare.config.ts'));
    await expect(actualBuild(root)).resolves.toBeDefined();
  }
});
it('rechecks changed requirement source instead of caching a successful inspection', async () => {
  const root = await fixture('{}'); const plugin = cossackConfig() as any;
  await plugin.configResolved({ root, command: 'build', plugins: [] });
  const context = { environment: { mode: 'build', name: 'client' }, addWatchFile() {},
    error(error: any) { throw typeof error === 'string' ? new Error(error) : Object.assign(new Error(error.message), error); }, warn() {} };
  await plugin.buildStart.call(context);
  writeFileSync(join(root, 'src/config/app.ts'), 'export const requirements = { bindings: { DB: { kind: "d1" } } }; export default () => ({});');
  await rejectsWithCode(Promise.resolve().then(() => plugin.buildStart.call(context)), 'COSSACK_CONFIG_REQUIRED_MISSING');
});
it('rejects required Cloudflare binding kinds on an active Node target', async () => {
  const root = await fixture('{ bindings: { DB: { kind: "d1" } } }', {}, { cossack: { runtime: 'node' } });
  await rejectsWithCode(actualBuild(root), 'COSSACK_CONFIG_RUNTIME_UNSUPPORTED');
});
it('checks conflicting scalar declarations without claiming Node environment values were inspected', async () => {
  const root = await fixture('{ variables: { PORT: { type: "number" } } }', {}, { cossack: { runtime: 'node' } });
  writeFileSync(join(root, 'src/config/other.ts'), 'export const requirements = { variables: { PORT: { type: "string" } } }; export default () => ({});');
  await rejectsWithCode(actualBuild(root), 'COSSACK_CONFIG_REQUIREMENT_CONFLICT');
});

it('names the upgrade command when the project still has a Wrangler configuration', async () => {
  const root = await fixture('{}');
  rmSync(join(root, 'cloudflare.config.ts')); writeFileSync(join(root, 'wrangler.jsonc'), '{}');
  await rejectsWithCode(actualBuild(root), 'COSSACK_WRANGLER_CONFIG_UNSUPPORTED');
});
