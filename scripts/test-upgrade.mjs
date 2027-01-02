/** Upgrades projects of the last published release to this workspace, and once more to a release after it.
Usage: node scripts/test-upgrade.mjs [--from <version>] [--project node|cms] [--keep] */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { compareVersions } from '../packages/cossack/src/upgrade-handoff.js';

const execFileAsync = promisify(execFile);
const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UPSTREAM = 'https://registry.npmjs.org';
const { values: flags } = parseArgs({ options: { from: { type: 'string' }, project: { type: 'string' }, keep: { type: 'boolean' } } });

const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const exists = file => fs.access(file).then(() => true, () => false);
const read = (root, file) => fs.readFile(path.join(root, file), 'utf8');
async function write(root, file, content) {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), content);
}

async function command(cwd, name, args, env = {}) {
  try {
    const running = execFileAsync(name, args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 300_000, env: { ...process.env, ...env } });
    running.child.stdin.end();
    return (await running).stdout;
  } catch (error) {
    throw new Error(`${name} ${args.join(' ')} failed in ${cwd}:\n${(error.stdout ?? '').slice(-6000)}\n${(error.stderr ?? '').slice(-4000)}`);
  }
}

function after(version, step) {
  if (version.includes('-')) return `${version}.${step}`;
  const [major, minor, patch] = version.split('.').map(Number);
  return `${major}.${minor}.${patch + step}`;
}

/** Packs every published package once, and rewrites the version for each release. */
async function packReleases(directory, current, releases) {
  // `pnpm pack` skips the scripts, so write the files that prepack writes.
  for (const name of ['dashboard', 'cms']) await command(repository, 'pnpm', ['--filter', `@cossackframework/${name}`, 'run', 'sync']);
  const packed = [];
  const directories = await fs.readdir(path.join(repository, 'packages'));
  await Promise.all(directories.map(async name => {
    const root = path.join(repository, 'packages', name);
    const manifest = await readJson(path.join(root, 'package.json')).catch(() => null);
    if (!manifest || manifest.private || manifest.version !== current) return;
    const destination = path.join(directory, name);
    await fs.mkdir(destination, { recursive: true });
    await command(root, 'pnpm', ['pack', '--config.ignore-scripts=true', '--pack-destination', destination]);
    const [tarball] = await fs.readdir(destination);
    await command(destination, 'tar', ['-xzf', tarball]);
    packed.push({ name: manifest.name, root: destination });
  }));
  const names = new Set(packed.map(item => item.name));
  const published = new Map(packed.map(item => [item.name, new Map()]));
  for (const { version, change } of releases) {
    for (const item of packed) {
      const manifestPath = path.join(item.root, 'package/package.json');
      const manifest = await readJson(manifestPath);
      const previous = manifest.version;
      manifest.version = version;
      for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) for (const [name, range] of Object.entries(manifest[field] ?? {})) {
        if (names.has(name)) manifest[field][name] = range.replace(previous, version);
      }
      await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
      await change?.(item.name, path.join(item.root, 'package'));
      const file = path.join(item.root, `${version}.tgz`);
      await command(item.root, 'tar', ['-czf', file, 'package']);
      published.get(item.name).set(version, { manifest, file });
    }
  }
  return published;
}

/** Serves npm and the first `state.released` new releases. The newest has the tag `next`. */
async function registry(published, state) {
  const documents = new Map();
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const [name, tarball] = decodeURIComponent(url.pathname.slice(1)).split('/-/');
      const versions = published.has(name) ? new Map([...published.get(name)].slice(0, state.released)) : undefined;
      if (tarball && versions?.has(tarball.replace(/\.tgz$/, ''))) {
        response.setHeader('content-type', 'application/octet-stream');
        return response.end(await fs.readFile(versions.get(tarball.replace(/\.tgz$/, '')).file));
      }
      if (!versions) return response.writeHead(307, { location: UPSTREAM + request.url }).end();
      if (!documents.has(name)) documents.set(name, fetchJson(UPSTREAM + url.pathname));
      const document = structuredClone(await documents.get(name));
      const origin = `http://${request.headers.host}`;
      for (const [version, { manifest, file }] of versions) {
        const integrity = `sha512-${createHash('sha512').update(await fs.readFile(file)).digest('base64')}`;
        document.versions[version] = { ...manifest, dist: { tarball: `${origin}/${name}/-/${version}.tgz`, integrity } };
      }
      if (versions.size) document['dist-tags'].next = [...versions.keys()].at(-1);
      document.time = Object.fromEntries(Object.keys(document.versions).map(version => [version, '2020-01-01T00:00:00.000Z']));
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(document));
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}

const PROBE = '0010_upgrade_probe';
/** The second release changes an account table, as a later minor release can. */
async function addAccountColumn(name, root) {
  if (name !== '@cossackframework/database') return;
  const model = path.join(root, 'dist/tables/models/User.js');
  const source = await fs.readFile(model, 'utf8');
  const marker = '__decorate([';
  assert.ok(source.includes(marker));
  await fs.writeFile(model, source.replace(marker, `__decorate([
    Column({ type: 'varchar', length: 20, name: 'upgrade_probe', nullable: true }),
], User.prototype, "upgradeProbe", void 0);
${marker}`));
  const index = path.join(root, 'dist/tables/index.js');
  const list = await fs.readFile(index, 'utf8');
  assert.match(list, /accountMigrations = \[[^\]]+\]/);
  await fs.writeFile(index, `import { sql as probeSql } from '../index.js';\n${list.replace(/(accountMigrations = \[[^\]]+)\]/, `$1, {
    name: '${PROBE}', managed: true, operations: {
      up: [probeSql.fragment\`ALTER TABLE users ADD COLUMN upgrade_probe VARCHAR(20)\`],
      down: [probeSql.fragment\`ALTER TABLE users DROP COLUMN upgrade_probe\`],
    } }]`)}`);
}

const OWN_FILES = {
  'src/pages/upgrade-notes/index.ts': `import { Cossack, Page, Server, State, html } from '@cossackframework/core';
import { Note } from '@/models/Note';
import { greeting } from '@/services/greeting';

@Page({ transport: 'http' })
export default class UpgradeNotesPage extends Cossack {
  @State() count = 0;
  async init() { this.count = await this.total(); }
  @Server() async total() { return Note.count(); }
  render() { return html\`<main>\${greeting('upgrade')} notes=\${this.count}</main>\`; }
}
`,
  'src/pages/api/upgrade-data.ts': `import { defineApi } from '@cossackframework/framework/api';
import { sql } from '@cossackframework/database';
import { Note, User } from '@/models';

export const POST = defineApi({ handler: async ({ c }) => {
  await User.insert({ id: 'kept', email: 'kept@example.com', createdAt: new Date() });
  await Note.insert({ id: 'n1', body: 'kept' });
  return c.json({ saved: true });
} });
export const GET = defineApi({ handler: async ({ c }) => {
  if (c.req.query('probe')) await sql\`UPDATE users SET upgrade_probe = \${'new column'} WHERE id = \${'kept'}\`;
  return c.json({ user: await User.findOne({ where: { id: 'kept' } }), note: await Note.findOne({ where: { id: 'n1' } }) });
} });
`,
  'src/services/greeting.ts': "export const greeting = (name: string) => `Hello ${name}`;\n",
  'src/models/Note.ts': `import { BaseEntity, Column, Entity, PrimaryColumn } from '@cossackframework/database';

@Entity({ tableName: 'upgrade_notes' })
export class Note extends BaseEntity {
  @PrimaryColumn({ type: 'varchar', name: 'id', length: 40 })
  declare id: string;

  @Column({ type: 'text', name: 'body' })
  declare body: string;
}
`,
  'src/migrations/0100_create_notes.ts': `import { sql, type Migration } from '@cossackframework/database';

export default {
  name: '0100_create_notes',
  operations: {
    up: [sql.fragment\`CREATE TABLE upgrade_notes (id VARCHAR(40) PRIMARY KEY, body TEXT NOT NULL)\`],
    down: [{ kind: 'drop-table', tableName: 'upgrade_notes' }],
  },
} satisfies Migration;
`,
  'notes/dummy.txt': 'A file that Cossack does not know.\n',
  'public/own.txt': 'own public file\n',
};
const EDITS = {
  'src/style.css': '\n.upgrade-own { color: rebeccapurple; }\n',
  'src/config/app.ts': '\n// Edited by the project.\n',
  'README.md': '\nEdited by the project.\n',
  '.gitignore': '\nown-folder/\n',
};

const HELPERS_PAGE = `import { Cossack, Page, State, bind, cache, guard, html, ifDefined, repeat } from '@cossackframework/core';

@Page()
export default class Helpers extends Cossack {
  @State() name = 'Ada';

  render() {
    return html\`<main id="helpers" title=\${ifDefined(undefined)}>\${repeat(['a', 'b'], row => row, row => html\`<i>\${row}</i>\`)}<input .value=\${bind(this, 'name')}>\${guard([1], () => html\`<b>guard</b>\`)}\${cache(html\`<u>cache</u>\`)}</main>\`;
  }
}
`;
const HELPERS_OUTPUT = /<main id="helpers"><i>a<\/i><i>b<\/i><input value="Ada"><b>guard<\/b><u>cache<\/u><\/main>/;

// A release up to 1.0.0-rc.7 has these imports in the renderer only, and the upgrade gives the page its folder.
const helpersPage = base => compareVersions(base, '1.0.0-rc.7') > 0 ? ['src/pages/upgrade-helpers/index.ts', HELPERS_PAGE] : ['src/pages/upgrade-helpers.ts',
  HELPERS_PAGE.replace(", bind, cache, guard, html, ifDefined, repeat } from '@cossackframework/core';", " } from '@cossackframework/core';\nimport { bind, cache, guard, html, ifDefined, repeat } from '@cossackframework/renderer';")];

async function customize(root, base) {
  await write(root, ...helpersPage(base));
  for (const [file, content] of Object.entries(OWN_FILES)) await write(root, file, content);
  for (const [file, addition] of Object.entries(EDITS)) await fs.appendFile(path.join(root, file), addition);
  const models = await read(root, 'src/models/index.ts');
  await write(root, 'src/models/index.ts', `import { Note } from './Note';\n${models.replace(/export const models = \[/, 'export { Note };\n\n$&Note, ')}`);
  const migrations = await read(root, 'src/migrations/index.ts');
  await write(root, 'src/migrations/index.ts', `import createNotes from './0100_create_notes';\n${migrations.replace(/\] as const;/, ', createNotes] as const;')}`);
  const pkg = await readJson(path.join(root, 'package.json'));
  Object.assign(pkg.scripts, { own: 'node own.mjs', 'migrate:latest': 'cossack migrate latest --local' });
  pkg.dependencies['is-odd'] = '3.0.1';
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
}

/** The one change in docs/upgrading.md that a project older than the packaged account tables needs. */
async function movePackagedTables(root) {
  if (!await exists(path.join(root, 'src/models/CacheItem.ts'))) return false;
  for (const folder of ['src/models', 'src/migrations']) for (const file of await fs.readdir(path.join(root, folder))) {
    if (!['index.ts', 'Note.ts', '0100_create_notes.ts'].includes(file)) await fs.rm(path.join(root, folder, file));
  }
  await write(root, 'src/models/index.ts', `import 'reflect-metadata';
import { accountModels, cacheModels } from '@cossackframework/database/tables';
import { Note } from './Note';

export * from '@cossackframework/database/tables';
export { Note };

export const models = [...accountModels, ...cacheModels, Note] as const;
`);
  await write(root, 'src/migrations/index.ts', `import { accountMigrations, cacheMigrations } from '@cossackframework/database/tables';
import createNotes from './0100_create_notes';

export const migrations = [...accountMigrations, ...cacheMigrations, createNotes] as const;
`);
  const seeder = path.join(root, 'src/seeders/application.seeder.ts');
  await fs.writeFile(seeder, (await fs.readFile(seeder, 'utf8')).replace(/'\.\.\/models\/\w+'/g, "'../models'"));
  return true;
}

/** The step of docs/upgrading.md for projects that import one style of an icon by its path. */
async function importIconStyles(root) {
  let changed = false;
  for (const file of ['src/components/Chat.ts', 'src/pages/(public)/layout.ts']) {
    const source = await fs.readFile(path.join(root, file), 'utf8').catch(() => '');
    const next = source.replace(/\{ (\w+Icon) as (\w+) \} from '(@cossackframework\/solar-icons\/[a-z0-9-]+)\/line'/g, "{ $1Line as $2 } from '$3'");
    if (next === source) continue;
    await fs.writeFile(path.join(root, file), next);
    changed = true;
  }
  return changed;
}

async function snapshot(root) {
  const files = new Map();
  for (const file of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const relative = path.relative(root, path.join(file.parentPath, file.name));
    if (/^(?:node_modules|dist|storage|\.cossack|\.vite)\/|\.sqlite|^pnpm-lock/.test(relative)) continue;
    files.set(relative, await fs.readFile(path.join(root, relative), 'utf8'));
  }
  return files;
}

async function fetchJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      return await response.json();
    } catch (error) { if (attempt === 3) throw error; }
  }
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function serve(root, env, check, { file = 'dist/server/index.js', host = '127.0.0.1' } = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--env-file-if-exists=.env', file],
    { cwd: root, env: { ...process.env, ...env, PORT: String(port), APP_URL: `http://${host}:${port}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    const deadline = Date.now() + 60_000;
    while (!await fetch(`http://${host}:${port}/own.txt`).catch(() => null)) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error(`The server did not start:\n${output.slice(-4000)}`);
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    await check(async (url, expected, options) => {
      const response = await fetch(`http://${host}:${port}${url}`, { redirect: 'manual', signal: AbortSignal.timeout(60_000), ...options });
      const text = await response.text();
      assert.equal(response.status, 200, `${url} answered ${response.status}: ${text.slice(0, 500)}\n${output.slice(-3000)}`);
      assert.match(text.replaceAll(/<!--.*?-->/g, ''), expected, url);
    });
  } catch (error) {
    throw new Error(`${error.message}\n${output.slice(-3000)}`);
  } finally {
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  }
}

const PROJECTS = {
  node: { create: ['--adapter', 'node', '--preset', 'full-stack', '--database', 'sqlite'], tooling: true, pages: [['/auth/login', /password/i]] },
  cms: { create: ['--adapter', 'node', '--preset', 'minimal', '--features', 'cms'], tooling: false, pages: [['/auth/setup', /<form/i]] },
};

async function verifyProject(name, { directory, base, releases, published }) {
  const { create, tooling, pages } = PROJECTS[name];
  const root = path.join(directory, name);
  const state = { released: 0 };
  const npm = await registry(published, state);
  const env = { pnpm_config_registry: npm.origin, npm_config_registry: npm.origin, pnpm_config_cache_dir: path.join(directory, `cache-${name}`),
    // The last release can be younger than pnpm's minimum age.
    pnpm_config_minimum_release_age: '0', COSSACK_DISABLE_UPDATE_CHECK: '1', CI: 'true' };
  const started = Date.now();
  try {
    const say = message => console.log(`[${name}] ${message} (${Math.round((Date.now() - started) / 1000)} s)`);
    await command(directory, 'pnpm', ['dlx', `cossack@${base}`, 'create', name, ...create, '--package-manager', 'pnpm', '--yes'], env);
    await customize(root, base);
    await command(root, 'pnpm', ['install', '--no-frozen-lockfile'], env);
    assert.equal((await readJson(path.join(root, 'node_modules/cossack/package.json'))).version, base);
    if (tooling) await command(root, 'pnpm', ['exec', 'cossack', 'migration', 'up'], env);
    await command(root, 'pnpm', ['run', 'build'], env);
    await serve(root, env, get => get('/api/upgrade-data', /"saved":true/, { method: 'POST' }));
    say(`created with ${base}`);

    for (const [index, { version }] of releases.entries()) {
      state.released = index + 1;
      const before = await snapshot(root);
      // Releases before the handover upgrade with their own code, so docs/upgrading.md starts the new CLI there.
      const handover = await exists(path.join(root, 'node_modules/cossack/src/upgrade-handoff.js'));
      const upgrade = handover ? ['exec', 'cossack', 'upgrade', '--tag', 'next'] : ['dlx', `cossack@${version}`, 'upgrade', '--tag', version];
      assert.ok(handover || index === 0, 'The second upgrade must run through the installed CLI');
      const result = JSON.parse((await command(root, 'pnpm', [...upgrade, '--yes', '--json'], env)).trim().split('\n').at(-1));
      assert.equal(result.ok, true, JSON.stringify(result));
      for (const file of ['cossack', '@cossackframework/core', '@cossackframework/database']) {
        assert.equal((await readJson(path.join(root, 'node_modules', file, 'package.json'))).version, version, file);
      }
      const now = await snapshot(root);
      const changed = [...before].filter(([file, content]) => now.get(file) !== content).map(([file]) => file);
      const added = [...now.keys()].filter(file => !before.has(file));
      say(`upgraded to ${version}: changed ${changed.join(', ') || 'nothing'}; added ${added.join(', ') || 'nothing'}`);
      const settings = before.get('tsconfig.json');
      const converted = index === 0 && /"emitDecoratorMetadata"/.test(settings);
      const optional = content => content.replace(/\benv\('(\w+)'\)/g, "env('$1', '')");
      const configFiles = index === 0 ? changed.filter(file => file.startsWith('src/config/') && now.get(file) === optional(before.get(file))) : [];
      // The upgrade writes the imports that only have another path now, and gives each flat page a folder.
      const rewritten = file => index === 0 && file.startsWith('src/') && (/@cossackframework\/(?:renderer|core\/(?:input|url-state|routes))['"]/.test(before.get(file)) || now.has(file.replace(/\.ts$/, '/index.ts')));
      assert.deepEqual(changed.filter(file => !rewritten(file) && !['package.json', ...configFiles, 'pnpm-workspace.yaml', ...(converted ? ['tsconfig.json'] : [])].includes(file)), [], 'An upgrade changes no other file of the project');
      if (converted) assert.equal(now.get('tsconfig.json').replace(/\s/g, ''), settings.replace(/"emitDecoratorMetadata":\s*true,?/, '').replace(/\s/g, ''), 'The upgrade removes only emitDecoratorMetadata');
      const pkg = JSON.parse(now.get('package.json'));
      assert.equal(pkg.scripts.own, 'node own.mjs');
      assert.equal(pkg.scripts['migrate:latest'], 'cossack migration up --target local');
      assert.equal(pkg.dependencies['is-odd'], '3.0.1');

      const moved = await movePackagedTables(root), renamed = await importIconStyles(root);
      assert.ok(!moved && !renamed || index === 0, 'The second upgrade needs no change in the project');
      if (tooling) {
        await command(root, 'pnpm', ['run', 'migrate:latest'], env);
        await command(root, 'pnpm', ['exec', 'cossack', 'migration', 'check'], env);
      }
      await command(root, 'pnpm', ['exec', 'cossack', 'typecheck'], env);
      await command(root, 'pnpm', ['run', 'build'], env);
      say('type check and build passed');
      await serve(root, env, async get => {
        await get('/own.txt', /own public file/);
        await get('/upgrade-notes', /Hello upgrade notes=1/);
        for (const [url, expected] of pages) await get(url, expected);
        await get('/api/upgrade-data', /kept@example\.com.*"body":"kept"/);
        if (index) await get('/api/upgrade-data?probe=1', /"upgradeProbe":"new column"/);
      });
      say('pages and data are intact');
      // Only an installed app shows this: with linked packages, development always has one renderer.
      if (index === 0) {
        await serve(root, env, get => get('/upgrade-helpers', HELPERS_OUTPUT), { file: 'scripts/dev.js', host: 'localhost' });
        say('development renders the template helpers');
      }
    }
  } finally { npm.close(); }
}

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-upgrade-test-'));
try {
  const current = (await readJson(path.join(repository, 'packages/cossack/package.json'))).version;
  const tags = await fetchJson(`${UPSTREAM}/-/package/cossack/dist-tags`);
  const base = flags.from ?? Object.values(tags).sort(compareVersions).at(-1);
  const newest = compareVersions(base, current) > 0 ? base : current;
  const releases = [{ version: after(newest, 1) }, { version: after(newest, 2), change: addAccountColumn }];
  console.log(`Upgrading ${base} to ${releases.map(release => release.version).join(', then ')} in ${temporary}`);
  const published = await packReleases(path.join(temporary, 'packages'), current, releases);
  const names = flags.project ? [flags.project] : Object.keys(PROJECTS);
  const results = await Promise.allSettled(names.map(name => verifyProject(name, { directory: temporary, base, releases, published })));
  const failed = results.filter(result => result.status === 'rejected');
  for (const { reason } of failed) console.error(reason);
  if (failed.length) process.exitCode = 1;
  else console.log('Upgrades passed.');
} finally {
  if (flags.keep) console.log(`Kept ${temporary}`);
  else await fs.rm(temporary, { recursive: true, force: true });
}
