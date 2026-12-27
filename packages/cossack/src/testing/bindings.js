import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const exists = file => fs.access(file).then(() => true, () => false);

async function installed(from, name) {
  for (let current = from; ; current = path.dirname(current)) {
    const candidate = path.join(current, 'node_modules', name);
    if (await exists(path.join(candidate, 'package.json'))) return fs.realpath(candidate);
    if (path.dirname(current) === current) return null;
  }
}

/** The project depends on the Vite plugin, and only the plugin depends on these packages. */
async function pluginDependency(root, name) {
  const plugin = await installed(root, '@cloudflare/vite-plugin');
  const directory = plugin && await installed(plugin, name);
  if (!directory) throw new Error('[cossack] Install @cloudflare/vite-plugin 2 or later to test with Cloudflare bindings.');
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
  const module = await import(/* @vite-ignore */ pathToFileURL(path.join(directory, manifest.exports?.['.']?.import ?? manifest.main)).href);
  return module.default ?? module;
}

const LOCAL = new Set(['d1', 'kv', 'r2']);

/** Empty D1, KV and R2 in memory, the variables, and a random value for each secret. */
export async function cloudflareBindings(root) {
  const file = path.join(root, 'cloudflare.config.ts');
  if (!await exists(file)) return null;
  const { loadAndParseConfig } = await pluginDependency(root, '@cloudflare/config');
  const { config } = await loadAndParseConfig(file, { mode: 'development', isPreview: false });
  const declared = Object.entries(config.worker?.env ?? {});
  const env = {};
  for (const [name, binding] of declared) {
    if (binding.type === 'text' || binding.type === 'json') env[name] = binding.value;
    else if (binding.type === 'secret') env[name] = `test-${crypto.randomUUID()}`;
  }
  const local = declared.filter(([, binding]) => LOCAL.has(binding.type));
  if (!local.length) return { env, async dispose() {} };
  const { Miniflare } = await pluginDependency(root, 'miniflare');
  const miniflare = new Miniflare({
    workers: [{ config: { name: 'test', compatibilityDate: config.worker.compatibilityDate,
      env: Object.fromEntries(local.map(([name, { type }]) => [name, { type, id: `test-${name}`.toLowerCase(), ...(type === 'r2' ? { name: `test-${name}`.toLowerCase().replaceAll('_', '-') } : {}) }])),
      manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: 'export default {}' } } } } }],
  });
  try { return { env: Object.assign(env, await miniflare.getBindings()), dispose: () => miniflare.dispose() }; }
  catch (error) { await miniflare.dispose(); throw error; }
}
