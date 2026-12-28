import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as installed from '@cossackframework/scaffold';
import { execPackageManager } from './package-manager.js';

const require = createRequire(import.meta.url);
const NAME = '@cossackframework/scaffold';
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;

async function registryView(spec, field) {
  try {
    const { stdout } = await execPackageManager('pnpm', ['view', spec, field, '--json'],
      { timeout: 30_000, maxBuffer: 256 * 1024 });
    return JSON.parse(stdout);
  } catch { return null; }
}

export async function resolveRegistryVersion(name, tag) {
  const found = await registryView(`${name}@${tag}`, 'version');
  const version = Array.isArray(found) ? found.at(-1) : found;
  return typeof version === 'string' && VERSION.test(version) ? version : null;
}

/** The newest version of a package that has its own releases, so it does not have this tag or version. */
export async function resolveOwnRelease(name, tag) {
  const tags = await registryView(name, 'dist-tags');
  return tags && typeof tags === 'object' && !Object.hasOwn(tags, tag) && VERSION.test(tags.latest ?? '') ? tags.latest : null;
}

export async function resolveUpgradeVersion(tag) {
  const version = VERSION.test(tag) ? tag : await resolveRegistryVersion('cossack', tag);
  if (!version) throw Object.assign(new Error('Could not resolve the requested release. Check the registry and --tag.'),
    { code: 'COSSACK_UPGRADE_VERSION_UNRESOLVED' });
  return version;
}

export async function loadUpgradeScaffold(version) {
  const local = JSON.parse(await fs.readFile(require.resolve(`${NAME}/package.json`), 'utf8'));
  if (version === local.version) return { version, api: installed, close: async () => {} };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-upgrade-scaffold-'));
  const close = () => fs.rm(directory, { recursive: true, force: true });
  try {
    await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    await execPackageManager('pnpm', ['add', '--ignore-scripts', '--ignore-workspace', '--lockfile=false', '--save-exact', `${NAME}@${version}`],
      { cwd: directory, timeout: 120_000, maxBuffer: 1024 * 1024 });
    const fromTemporary = createRequire(path.join(directory, 'package.json'));
    const packagePath = fromTemporary.resolve(`${NAME}/package.json`);
    const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
    if (pkg.name !== NAME || pkg.version !== version) throw new Error('Scaffold identity mismatch');
    // The scaffold package has only an import entry, which createRequire cannot resolve.
    const exported = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.'];
    const entry = typeof exported === 'string' ? exported : exported?.import ?? exported?.default ?? pkg.main;
    if (typeof entry !== 'string') throw new Error('Scaffold import entry unavailable');
    const api = await import(pathToFileURL(path.resolve(path.dirname(packagePath), entry)).href);
    if (!['renderRecipe', 'resolveRecipe', 'migratePnpmBuildSettings'].every(key => typeof api[key] === 'function')) {
      throw new Error('Scaffold API unavailable');
    }
    return { version, api, close };
  } catch (cause) {
    await close();
    throw Object.assign(new Error('Cannot load the requested scaffold release. Check package availability and compatibility; no project changes were applied.', { cause }),
      { code: 'COSSACK_UPGRADE_TEMPLATE_UNAVAILABLE' });
  }
}
