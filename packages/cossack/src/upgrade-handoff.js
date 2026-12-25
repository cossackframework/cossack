import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execPackageManager } from './package-manager.js';
import { run, runCaptured } from './spawn.js';

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/;

/** Compares two versions as semver does. */
export function compareVersions(a, b) {
  const [left, right] = [a, b].map(value => VERSION.exec(value) ?? []);
  for (let index = 1; index < 4; index++) if (left[index] !== right[index]) return Number(left[index]) - Number(right[index]);
  if (left[4] === right[4]) return 0;
  if (!left[4]) return 1;
  if (!right[4]) return -1;
  const [x, y] = [left[4].split('.'), right[4].split('.')];
  for (let index = 0; index < Math.min(x.length, y.length); index++) {
    if (x[index] === y[index]) continue;
    const [m, n] = [x[index], y[index]].map(part => /^\d+$/.test(part));
    if (m && n) return Number(x[index]) - Number(y[index]);
    if (m !== n) return m ? -1 : 1;
    return x[index] < y[index] ? -1 : 1;
  }
  return x.length - y.length;
}

/** The arguments every release accepts, because an older CLI passes them to a newer one. */
export function handoffArguments(root, version, { conflicts, dryRun, force, yes, json }) {
  return ['upgrade', root, '--tag', version, ...(conflicts ? ['--conflicts', conflicts] : []),
    ...(dryRun ? ['--dry-run'] : []), ...(force ? ['--force'] : []), ...(yes ? ['--yes'] : []), ...(json ? ['--json'] : [])];
}

/** Runs `cossack upgrade` of another release. Returns what a command handler returns. */
export async function runReleaseUpgrade(root, version, options) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-upgrade-cli-'));
  // Ctrl+C also reaches the child. Wait for it, so that the folder is removed.
  const wait = () => {};
  process.on('SIGINT', wait);
  try {
    let bin;
    try {
      await fs.writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
      await execPackageManager('pnpm', ['add', '--ignore-scripts', '--ignore-workspace', '--lockfile=false', '--save-exact', `cossack@${version}`],
        { cwd: directory, timeout: 120_000, maxBuffer: 1024 * 1024 });
      const manifest = createRequire(path.join(directory, 'package.json')).resolve('cossack/package.json');
      const pkg = JSON.parse(await fs.readFile(manifest, 'utf8'));
      if (pkg.version !== version) throw new Error(`Expected cossack ${version}, got ${pkg.version}.`);
      bin = path.resolve(path.dirname(manifest), typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.cossack);
      await fs.access(bin);
    } catch (cause) {
      throw Object.assign(new Error(`Cannot load the upgrade command of Cossack ${version}. Check the registry, then try again; no project changes were applied.`, { cause }),
        { code: 'COSSACK_UPGRADE_CLI_UNAVAILABLE' });
    }
    const args = [bin, ...handoffArguments(root, version, options)];
    if (!options.json) return await run(process.execPath, args);
    const { code, stdout } = await runCaptured(process.execPath, args);
    try {
      const result = JSON.parse(stdout.trim().split('\n').at(-1));
      if (result.command !== 'upgrade' || !Array.isArray(result.diagnostics)) throw new Error('Not an upgrade result');
      return { exitCode: code, data: result.data, diagnostics: result.diagnostics };
    } catch (cause) {
      throw Object.assign(new Error(`The upgrade command of Cossack ${version} stopped without a result. Run again without --json, and check the project with git status.`, { cause }),
        { code: 'COSSACK_UPGRADE_CLI_FAILED' });
    }
  } finally {
    process.removeListener('SIGINT', wait);
    await fs.rm(directory, { recursive: true, force: true });
  }
}
