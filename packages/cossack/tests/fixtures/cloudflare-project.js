import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { convertToWranglerConfig } from '@cloudflare/config';
import { renderCloudflareConfig } from '@cossackframework/scaffold';
import { readCloudflareDeclarationConfig } from '@cossackframework/framework/config-preflight';

const OUTPUT = '.cloudflare/output/v1/workers/default';
const builtPart = (root, part, node) => existsSync(path.join(root, 'cloudflare.config.ts')) ? path.join(root, OUTPUT, part) : path.join(root, 'dist', node);
/** The public files of a build, for either runtime. */
export const clientRoot = root => builtPart(root, 'assets', 'client');
/** The server modules of a build, for either runtime. */
export const serverRoot = root => builtPart(root, 'bundle', 'server');

function ownObjects(config) {
  for (const binding of config.durable_objects?.bindings ?? []) if (binding.script_name === config.name) delete binding.script_name;
}

/** Writes the built Worker as a Wrangler configuration, which `createTestHarness` reads. Returns its path. */
export function builtWranglerConfig(root, change = config => config) {
  const { manifest: { mainModule }, ...worker } = JSON.parse(readFileSync(path.join(root, OUTPUT, 'worker.config.json'), 'utf8'));
  const { assets, ...config } = convertToWranglerConfig({ worker });
  ownObjects(config);
  const migrations = path.join(root, 'src/jobs/migrations');
  for (const database of config.d1_databases ?? []) if (database.binding === 'JOB_STATE' && existsSync(migrations)) database.migrations_dir = migrations;
  const file = path.join(root, OUTPUT, 'wrangler.json');
  const secrets = path.join(root, OUTPUT, '.dev.vars');
  if (existsSync(path.join(root, '.dev.vars')) && !existsSync(secrets)) copyFileSync(path.join(root, '.dev.vars'), secrets);
  writeFileSync(file, JSON.stringify(change({ ...config, main: `bundle/${mainModule}`, no_bundle: true, find_additional_modules: true, base_dir: 'bundle',
    rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }], ...(assets ? { assets: { ...assets, directory: 'assets' } } : {}) })));
  return file;
}

/** Changes the project's `cloudflare.config.ts` through the field names of a Wrangler configuration. */
export async function changeCloudflareConfig(root, change, modes) {
  const file = path.join(root, 'cloudflare.config.ts');
  const { exports = {}, ...config } = await readCloudflareDeclarationConfig(root, file, 'production');
  const main = readFileSync(file, 'utf8').match(/from '(\.[^']+)' with \{ type: 'cf-worker' \}/)?.[1];
  const classes = Object.keys(exports).filter(name => exports[name].storage);
  ownObjects(config);
  const next = { ...config, ...(main ? { main } : {}), migrations: [{ tag: 'v1', new_sqlite_classes: classes }], ...(modes ? { env: modes } : {}) };
  const { text, unsupported } = renderCloudflareConfig(change(next) ?? next);
  if (unsupported.length) throw new Error(`The test configuration has unsupported fields: ${unsupported.join(', ')}`);
  await fs.writeFile(file, text);
  return file;
}

const require = createRequire(import.meta.url);

export async function linkCloudflareTools(root) {
  for (const name of ['cf', '@cloudflare/vite-plugin']) {
    const link = path.join(root, 'node_modules', name);
    await fs.mkdir(path.dirname(link), { recursive: true });
    const directory = require.resolve.paths(name).map(folder => path.join(folder, name)).find(folder => existsSync(path.join(folder, 'package.json')));
    await fs.symlink(directory, link, 'junction').catch(error => { if (error.code !== 'EEXIST') throw error; });
  }
}

/** Writes `cloudflare.config.ts` from the field names of a Wrangler configuration. `env` has the modes. */
export async function writeCloudflareConfig(root, config = {}) {
  await linkCloudflareTools(root);
  const file = path.join(root, 'cloudflare.config.ts');
  await fs.writeFile(file, renderCloudflareConfig({ name: 'fixture', main: './index.ts', compatibility_date: '2026-06-06', ...config }).text);
  return file;
}

/** Writes the build output of the Cloudflare Vite plugin. */
export async function writeCloudflareOutput(root, worker, { mode = 'production' } = {}) {
  const directory = path.join(root, '.cloudflare/output/v1/workers/default');
  await fs.mkdir(path.join(directory, 'bundle'), { recursive: true });
  await fs.writeFile(path.join(directory, 'bundle/index.js'), 'export default {}');
  await fs.writeFile(path.join(directory, 'worker.config.json'), JSON.stringify(worker));
  await fs.writeFile(path.join(root, '.cloudflare/output/v1/config.json'), JSON.stringify({ buildContext: { mode, isPreview: false } }));
  return directory;
}
