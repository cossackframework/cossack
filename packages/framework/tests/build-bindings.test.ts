import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readBuildBindingNames } from '../src/build-bindings';
import { linkCloudflarePackages, writeCloudflareConfig } from './fixtures/cloudflare-project';
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-build-bindings-'));
  roots.push(root);
  await fs.writeFile(path.join(root, 'package.json'), '{}');
  await linkCloudflarePackages(root);
  return root;
}
it('returns the binding names of a mode without variables, secrets or resource values', async () => {
  const root = await fixture();
  const env = { APP_NAME: { type: 'text', value: 'PRIVATE_VALUE' }, APP_SECRET: { type: 'secret' },
    COSSACK_SSE: { type: 'durable-object', worker: 'fixture', exportName: 'SseDurableObject' } };
  await writeCloudflareConfig(root, { env: { ...env, FILES: { type: 'r2', name: 'private-bucket' } } }, { staging: { env } });
  expect(await readBuildBindingNames(root)).toEqual(['COSSACK_SSE', 'FILES']);
  expect(await readBuildBindingNames(root, 'staging')).toEqual(['COSSACK_SSE']);
});
it('reports a missing or broken configuration', async () => {
  const root = await fixture();
  await expect(readBuildBindingNames(root)).rejects.toThrow('COSSACK_BUILD_BINDINGS_UNKNOWN: No cloudflare.config.ts found.');
  await fs.writeFile(path.join(root, 'cloudflare.config.ts'), 'export default {');
  await expect(readBuildBindingNames(root)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_INVALID' });
});
