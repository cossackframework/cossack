import { afterEach, beforeEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyWranglerMigration, planWranglerMigration } from '../src/wrangler-migration.js';
import { readCloudflareDeclarationConfig } from '@cossackframework/framework/config-preflight';
import { linkCloudflareTools } from './fixtures/cloudflare-project.js';

// Miniflare's file names for these database IDs.
const NAMES = { DB: 'e7352547963de7050bd7d94658afc4fe78b61811b7815da12d90be8e863abf4d', 'DB-shop': '983284a1f9e47286fb4ce66a3e77efef531aac77c2933cbb69abf11ec4822004' };
let root;
const write = async (file, text) => { await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true }); await fs.writeFile(path.join(root, file), text); };
const read = file => fs.readFile(path.join(root, file), 'utf8');
const exists = file => fs.access(path.join(root, file)).then(() => true, () => false);
const migrate = async () => { const plan = await planWranglerMigration(root); await applyWranglerMigration(root, plan); return plan; };
const wrangler = `{
  // The shop.
  "name": "shop", "main": "src/index.ts", "compatibility_date": "2026-06-06",
  "vars": { "APP_URL": "https://shop.test" },
  "d1_databases": [{ "binding": "DB", "database_name": "shop-db" }],
  "env": { "staging": { "name": "shop-staging", "vars": { "APP_URL": "https://staging.shop.test" }, "d1_databases": [{ "binding": "DB", "database_name": "staging-db" }] } },
}`;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-wrangler-'));
  await write('package.json', '{"type":"module","scripts":{"dev":"vite dev","cf-typegen":"wrangler types"}}');
  await write('src/index.ts', 'export default { fetch(request: Request, env: CloudflareBindings) { return new Response(env.APP_URL); } };');
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

it('replaces the Wrangler files and the names that depend on them', async () => {
  await write('wrangler.jsonc', wrangler);
  await write('worker-configuration.d.ts', 'interface CloudflareBindings {}');
  await write('tsconfig.json', '{ "include": ["src", "./worker-configuration.d.ts"] }');
  await write('.gitignore', 'dist');
  const { notes } = await migrate();
  expect(notes).toEqual([expect.stringContaining('staging')]);
  expect([await exists('wrangler.jsonc'), await exists('worker-configuration.d.ts')]).toEqual([false, false]);
  expect(await read('tsconfig.json')).toBe('{ "include": ["src", ".cloudflare/types/index.d.ts"] }');
  expect(await read('.gitignore')).toBe('dist\n.cloudflare/\n');
  expect(await read('src/index.ts')).toContain('env: Env)');
  expect(JSON.parse(await read('package.json')).scripts).toEqual({ dev: 'vite dev' });

  await linkCloudflareTools(root);
  const config = mode => readCloudflareDeclarationConfig(root, path.join(root, 'cloudflare.config.ts'), mode);
  expect(await config('production')).toMatchObject({ name: 'shop', vars: { APP_URL: 'https://shop.test' }, d1_databases: [{ binding: 'DB', database_name: 'shop-db' }] });
  expect(await config('staging')).toMatchObject({ name: 'shop-staging', vars: { APP_URL: 'https://staging.shop.test' }, d1_databases: [{ binding: 'DB', database_name: 'staging-db' }] });
  expect(await planWranglerMigration(root)).toBeNull();
});

it('keeps the rows of the local databases under their new file name', async () => {
  await write('wrangler.jsonc', wrangler);
  const directory = 'state/v3/d1/miniflare-D1DatabaseObject';
  await write(`.wrangler/${directory}/${NAMES.DB}.sqlite`, 'rows');
  await write('.wrangler/state/v3/r2/files/blob', 'file');
  await migrate();
  expect(await read(`.cloudflare/${directory}/${NAMES['DB-shop']}.sqlite`)).toBe('rows');
  expect(await read('.cloudflare/state/v3/r2/files/blob')).toBe('file');
  expect(await exists(`.wrangler/${directory}/${NAMES.DB}.sqlite`)).toBe(true);
});

it('does not touch local data that is already there', async () => {
  await write('wrangler.jsonc', wrangler);
  await write('.wrangler/state/v3/r2/blob', 'old');
  await write('.cloudflare/state/v3/r2/blob', 'new');
  await migrate();
  expect(await read('.cloudflare/state/v3/r2/blob')).toBe('new');
});

it('names the values of .dev.vars that need a declaration', async () => {
  await write('wrangler.jsonc', '{ "name": "shop", "vars": { "APP_URL": "https://shop.test" }, "secrets": { "required": ["APP_SECRET"] } }');
  await write('.dev.vars', '# Local\nAPP_SECRET=private\nAPP_URL=http://localhost:5173\nTOKEN="private"\n');
  const { notes } = await planWranglerMigration(root);
  expect(notes).toEqual([expect.stringContaining('APP_URL, TOKEN.')]);
  expect(notes[0]).not.toContain('private');
});

it('names the secrets that only the code reads', async () => {
  await write('wrangler.jsonc', '{ "name": "shop", "vars": { "SITE_KEY": "public" }, "secrets": { "required": ["APP_SECRET"] } }');
  await write('src/pay.ts', `const { API_KEY } = {}; export const pay = (c: any) => [env('PAY_TOKEN', ''), c.env.HOOK_SECRET, env(c).BOT_KEY, env.SITE_KEY, env.APP_SECRET, env('APP_URL')];
export interface Bindings {
  MAIL_PASSWORD?: string;
}`);
  await write('src/pay.test.ts', "env('TEST_TOKEN')");
  await write('package.json', '{ "type": "module", "cossack": { "packages": ["shop-pages"] } }');
  await write('node_modules/shop-pages/package.json', '{ "name": "shop-pages", "version": "1.0.0", "cossack": { "root": "app" } }');
  await write('node_modules/shop-pages/app/config.ts', "export const schema = {\n  SITES_TOKEN: { type: 'string', secret: true },\n};");
  const { notes } = await planWranglerMigration(root);
  expect(notes).toEqual([expect.stringContaining('does not declare: BOT_KEY, HOOK_SECRET, MAIL_PASSWORD, PAY_TOKEN, SITES_TOKEN.')]);
});

it('names what it cannot convert', async () => {
  expect(await planWranglerMigration(root)).toBeNull();
  await write('wrangler.toml', 'name = "shop"');
  await expect(planWranglerMigration(root)).rejects.toMatchObject({ code: 'COSSACK_UPGRADE_WRANGLER_TOML' });
  await write('wrangler.json', '{ "main": "src/index.ts" }');
  await expect(planWranglerMigration(root)).rejects.toMatchObject({ code: 'COSSACK_UPGRADE_WRANGLER_INVALID' });
  await write('wrangler.json', '{ "name": "shop", "main": "src/index.ts", "made_up": true }');
  expect((await planWranglerMigration(root)).notes).toEqual([expect.stringContaining('"made_up" was not converted'), 'wrangler.toml was not read. Delete it.']);
});
