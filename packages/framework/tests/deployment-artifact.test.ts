// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { readCloudflareDeclarationConfig } from '../src/config-preflight';
import { clientOutputDirectory, inspectBuiltDeployment, removeCloudflareOutput } from '../src/deployment-artifact';
import { linkCloudflarePackages, writeCloudflareConfig, writeCloudflareOutput } from './fixtures/cloudflare-project';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });

async function fixture(fields: object, modes: Record<string, object> = {}, mode?: string) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'cossack-deployment-'));
  roots.push(root);
  await linkCloudflarePackages(root);
  await writeCloudflareConfig(root, fields, modes);
  return { root, expected: await readCloudflareDeclarationConfig(root, path.join(root, 'cloudflare.config.ts'), mode) };
}

const bindingCases: { field: string; original: object; changed?: object }[] = [
  { field: 'd1_databases', original: { type: 'd1', name: 'private-original-db' }, changed: { type: 'd1', name: 'private-other-db' } },
  { field: 'kv_namespaces', original: { type: 'kv', id: 'private-original-kv' }, changed: { type: 'kv', id: 'private-other-kv' } },
  { field: 'r2_buckets', original: { type: 'r2', name: 'private-original' }, changed: { type: 'r2', name: 'private-other' } },
  { field: 'vars', original: { type: 'text', value: 'private-original' }, changed: { type: 'text', value: 'private-other' } },
  { field: 'hyperdrive', original: { type: 'hyperdrive', id: 'private-original' }, changed: { type: 'hyperdrive', id: 'private-other' } },
  { field: 'vectorize', original: { type: 'vectorize', name: 'private-original' }, changed: { type: 'vectorize', name: 'private-other' } },
  { field: 'analytics_engine_datasets', original: { type: 'analytics-engine-dataset', name: 'private_original' }, changed: { type: 'analytics-engine-dataset', name: 'private_other' } },
  { field: 'mtls_certificates', original: { type: 'mtls-certificate', id: '11111111-1111-4111-8111-111111111111' }, changed: { type: 'mtls-certificate', id: '22222222-2222-4222-8222-222222222222' } },
  { field: 'send_email', original: { type: 'send-email', allowedDestinationAddresses: ['private-original@example.test'] }, changed: { type: 'send-email', allowedDestinationAddresses: ['private-other@example.test'] } },
  { field: 'services', original: { type: 'worker', worker: 'private-original' }, changed: { type: 'worker', worker: 'private-other' } },
  { field: 'secrets', original: { type: 'secret' } },
  { field: 'ai', original: { type: 'ai' } },
  { field: 'browser', original: { type: 'browser' } },
  { field: 'images', original: { type: 'images' } },
  { field: 'version_metadata', original: { type: 'version-metadata' } },
];

it.each(bindingCases)('compares $field bindings and does not print their values', async ({ field, original, changed }) => {
  const { root, expected } = await fixture({ env: { BINDING: original } });
  const directory = await writeCloudflareOutput(root, { env: { BINDING: original } });
  expect(await inspectBuiltDeployment(root, expected)).toBe(directory);
  const mismatch = { code: 'COSSACK_DEPLOY_TARGET_MISMATCH', message: `Built ${field} differs from cloudflare.config.ts. Check the Vite configuration.` };
  for (const env of [{ OTHER: original }, {}, ...(changed ? [{ BINDING: changed }] : [])]) {
    await writeCloudflareOutput(root, { env });
    await expect(inspectBuiltDeployment(root, expected)).rejects.toMatchObject(mismatch);
  }
});

it.each([
  ['name', { name: 'other' }],
  ['compatibility_date', { compatibilityDate: '2026-01-01' }],
  ['triggers', { triggers: [{ type: 'scheduled', schedule: '0 * * * *' }] }],
  ['exports', { exports: { Room: { type: 'durable-object', storage: 'sqlite' } } }],
  ['assets.html_handling', { assets: { htmlHandling: 'none' } }],
])('rejects a build with another %s', async (field, changed) => {
  const { root, expected } = await fixture({ assets: { htmlHandling: 'drop-trailing-slash' }, env: { ASSETS: { type: 'assets' } } });
  const common = { assets: { htmlHandling: 'drop-trailing-slash' }, env: { ASSETS: { type: 'assets' } } };
  await writeCloudflareOutput(root, common);
  await expect(inspectBuiltDeployment(root, expected)).resolves.toBeDefined();
  await writeCloudflareOutput(root, { ...common, ...changed });
  await expect(inspectBuiltDeployment(root, expected)).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_TARGET_MISMATCH', message: expect.stringContaining(`Built ${field} differs`) });
});

it('accepts only a build of the selected mode', async () => {
  const staging = { name: 'fixture-staging' };
  const { root, expected } = await fixture({}, { staging }, 'staging');
  const directory = await writeCloudflareOutput(root, staging, 'staging');
  await expect(inspectBuiltDeployment(root, expected, 'staging')).resolves.toBe(directory);
  await expect(inspectBuiltDeployment(root, expected)).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_TARGET_MISMATCH', message: 'The build used mode "staging", not "production".' });
});

it('reports a build without output, also after the output is removed', async () => {
  const { root, expected } = await fixture({});
  await expect(inspectBuiltDeployment(root, expected)).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_ARTIFACT_MISSING' });
  await writeCloudflareOutput(root);
  await removeCloudflareOutput(root);
  await expect(inspectBuiltDeployment(root, expected)).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_ARTIFACT_MISSING' });
});

it('names the folder of the browser files for each runtime', () => {
  expect(clientOutputDirectory('/app', 'cloudflare')).toBe(path.join('/app', '.cloudflare/output/v1/workers/default/assets'));
  expect(clientOutputDirectory('/app', 'node')).toBe(path.join('/app', 'dist/client'));
});
