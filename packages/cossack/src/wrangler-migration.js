import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { addDevelopmentAddress, renderCloudflareConfig } from '@cossackframework/scaffold';
import ts from 'typescript-api';
import { mountedPackages } from '@cossackframework/framework/package-mounts';
import { exists } from './fs-utils.js';

const read = file => fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });

/** The secrets that the project and its mounted packages read. */
async function secretNames(root) {
  let mounted = [];
  try { mounted = mountedPackages(root).map(entry => entry.root); } catch { /* The packages are not installed. */ }
  const names = new Set();
  for (const directory of [path.join(root, 'src'), ...mounted]) {
    for (const entry of await fs.readdir(directory, { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || !/(?<!\.test)\.[cm]?tsx?$/.test(entry.name)) continue;
      const source = await fs.readFile(path.join(entry.parentPath, entry.name), 'utf8');
      for (const [, key] of source.matchAll(/(?:\benv(?:\([^()]*\))?\??\.|\benv\(\s*['"]|^\s*(?=[A-Z_0-9]+\??:))([A-Z][A-Z0-9_]*_(?:KEY|SECRET|TOKEN|PASSWORD))\b/gm)) names.add(key);
    }
  }
  return [...names].sort();
}

/** Plans the switch from `wrangler.jsonc` to `cloudflare.config.ts`. Returns null when there is nothing to convert. */
export async function planWranglerMigration(root) {
  if (await exists(path.join(root, 'cloudflare.config.ts'))) return null;
  const found = [];
  for (const name of ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']) if (await exists(path.join(root, name))) found.push(name);
  if (!found.length) return null;
  const [name] = found;
  if (name.endsWith('.toml')) throw Object.assign(new Error('Cossack converts wrangler.jsonc, not wrangler.toml. Run "npx cf migrate" first, then upgrade again.'),
    { code: 'COSSACK_UPGRADE_WRANGLER_TOML' });
  const { config, error } = ts.parseConfigFileTextToJson(name, await fs.readFile(path.join(root, name), 'utf8'));
  if (error || !config?.name) throw Object.assign(new Error(`${name} is not valid. Correct it, then upgrade again.`), { code: 'COSSACK_UPGRADE_WRANGLER_INVALID' });

  const { text, unsupported } = renderCloudflareConfig(config);
  const writes = new Map([['cloudflare.config.ts', addDevelopmentAddress(text)]]);
  const edit = async (relative, change) => {
    const before = await read(path.join(root, relative));
    const after = before === null ? null : change(before);
    if (after !== before) writes.set(relative, after);
  };
  await edit('tsconfig.json', source => source.replace(/(["'])(?:\.\/)?worker-configuration\.d\.ts\1/g, '$1.cloudflare/types/index.d.ts$1'));
  await edit('.gitignore', source => /^\/?\.cloudflare\/?$/m.test(source) ? source : `${source.replace(/\n?$/, '\n')}.cloudflare/\n`);
  await edit('package.json', source => {
    const manifest = JSON.parse(source);
    if (!manifest.scripts?.['cf-typegen']?.startsWith('wrangler types')) return source;
    delete manifest.scripts['cf-typegen'];
    return JSON.stringify(manifest, null, 2) + '\n';
  });
  for (const entry of await fs.readdir(path.join(root, 'src'), { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !/\.[cm]?tsx?$/.test(entry.name)) continue;
    await edit(path.relative(root, path.join(entry.parentPath, entry.name)), source => source.replace(/\bCloudflareBindings\b/g, 'Env'));
  }
  const declared = config.secrets?.required ?? [];
  const undeclared = [...(await read(path.join(root, '.dev.vars')) ?? '').matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)]
    .map(([, key]) => key).filter(key => !declared.includes(key));
  const known = new Set([...declared, ...undeclared, ...Object.keys(config.vars ?? {})]);
  const secrets = (await secretNames(root)).filter(key => !known.has(key));
  const deletes = [name];
  if (await exists(path.join(root, 'worker-configuration.d.ts'))) deletes.push('worker-configuration.d.ts');
  // Wrangler stored a local database without an ID by its binding name.
  const databases = (config.d1_databases ?? []).map(item => ({
    from: item.preview_database_id ?? item.database_id ?? item.binding, to: item.database_id ?? `${item.binding}-${config.name}` }));
  return { writes, deletes, databases, notes: [
    ...unsupported.map(setting => `${name}: "${setting}" was not converted. Add it to cloudflare.config.ts.`),
    ...(config.env ? [`The Wrangler environments are Vite modes now: ${Object.keys(config.env).join(', ')}. Use --mode instead of --env.`] : []),
    ...(undeclared.length ? [`These names of .dev.vars no longer reach the Worker: ${undeclared.join(', ')}. In cloudflare.config.ts, declare a secret with bindings.secret(), and choose another value by "mode".`] : []),
    ...(secrets.length ? [`The code reads secrets that ${name} does not declare: ${secrets.join(', ')}. If you set one with "wrangler secret put", declare it with bindings.secret() in cloudflare.config.ts. Otherwise it no longer reaches the Worker.`] : []),
    ...found.slice(1).map(other => `${other} was not read. Delete it.`),
  ] };
}

/** The file name of a local D1 database. Miniflare derives it from the database ID. */
function localDatabaseFile(id) {
  const key = createHash('sha256').update('miniflare-D1DatabaseObject').digest();
  const hmac = data => createHmac('sha256', key).update(data).digest().subarray(0, 16);
  const name = hmac(id);
  return Buffer.concat([name, hmac(name)]).toString('hex');
}

async function copyLocalData(root, databases) {
  const [source, target] = ['.wrangler', '.cloudflare'].map(directory => path.join(root, directory, 'state/v3'));
  if (!await exists(source) || await exists(target)) return;
  await fs.cp(source, target, { recursive: true });
  const directory = path.join(target, 'd1/miniflare-D1DatabaseObject');
  for (const { from, to } of databases) {
    if (from === to) continue;
    for (const suffix of ['', '-wal', '-shm']) {
      const file = path.join(directory, `${localDatabaseFile(from)}.sqlite${suffix}`);
      if (await exists(file)) await fs.rename(file, path.join(directory, `${localDatabaseFile(to)}.sqlite${suffix}`));
    }
  }
}

export async function applyWranglerMigration(root, { writes, deletes, databases }) {
  await copyLocalData(root, databases);
  for (const [relative, text] of writes) await fs.writeFile(path.join(root, relative), text);
  for (const relative of deletes) await fs.rm(path.join(root, relative));
}
