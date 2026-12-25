// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findCloudflareConfig, readCloudflareDeclarationConfig, resolveConfigRuntime } from '../src/config-preflight.js';
import { linkCloudflarePackages, writeCloudflareConfig } from './fixtures/cloudflare-project';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'cossack-cloudflare-config-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('finds cloudflare.config.ts, also next to an old Wrangler configuration', async () => {
  expect(await findCloudflareConfig(root)).toBeUndefined();
  await writeCloudflareConfig(root);
  await writeFile(join(root, 'wrangler.jsonc'), '{}');
  expect(await findCloudflareConfig(root)).toBe(join(root, 'cloudflare.config.ts'));
});

it.each(['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'])('names the upgrade command for a project that has only %s', async name => {
  await writeFile(join(root, name), '{}');
  await expect(findCloudflareConfig(root)).rejects.toMatchObject({ code: 'COSSACK_WRANGLER_CONFIG_UNSUPPORTED', message: expect.stringContaining('cossack upgrade') });
});

it('reads the Worker of the selected mode, production by default', async () => {
  await linkCloudflarePackages(root);
  await writeCloudflareConfig(root, { env: { APP_URL: { type: 'text', value: 'https://production.test' } } },
    { staging: { name: 'fixture-staging', env: { APP_URL: { type: 'text', value: 'https://staging.test' } } } });
  const file = join(root, 'cloudflare.config.ts');
  expect(await readCloudflareDeclarationConfig(root, file)).toMatchObject({ name: 'fixture', vars: { APP_URL: 'https://production.test' } });
  expect(await readCloudflareDeclarationConfig(root, file, 'staging')).toMatchObject({ name: 'fixture-staging', vars: { APP_URL: 'https://staging.test' } });
});

it('reports a missing plugin, a broken file and a configuration without a Worker', async () => {
  await writeCloudflareConfig(root);
  const file = join(root, 'cloudflare.config.ts');
  await expect(readCloudflareDeclarationConfig(root, file)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_UNAVAILABLE' });
  await linkCloudflarePackages(root);
  await writeFile(file, "export default { worker: { name: 'fixture', compatibilityDate: 7 } };");
  await expect(readCloudflareDeclarationConfig(root, file)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_INVALID', message: expect.stringContaining('compatibilityDate') });
  await writeFile(file, 'export default {};');
  await expect(readCloudflareDeclarationConfig(root, file)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_INVALID', message: expect.stringContaining('does not define a Worker') });
});

it('recognizes the runtime from the installed packages or the configuration file', async () => {
  const manifest = (dependencies: object) => writeFile(join(root, 'package.json'), JSON.stringify({ devDependencies: dependencies }));
  await manifest({});
  expect(await resolveConfigRuntime(root)).toBe('unknown');
  await manifest({ cf: '1' });
  expect(await resolveConfigRuntime(root)).toBe('cloudflare');
  await manifest({ '@cloudflare/vite-plugin': '2' });
  expect(await resolveConfigRuntime(root)).toBe('cloudflare');
  await manifest({});
  await writeCloudflareConfig(root);
  expect(await resolveConfigRuntime(root)).toBe('cloudflare');
  await manifest({ '@cossackframework/node-adapter': '1' });
  expect(await resolveConfigRuntime(root)).toBe('node');
});
