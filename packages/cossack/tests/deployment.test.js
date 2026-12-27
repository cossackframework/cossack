import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectDeployment, inspectBuiltDeployment } from '../src/deployment.js';
import { writeCloudflareConfig, writeCloudflareOutput } from './fixtures/cloudflare-project.js';

const roots = [];
async function project(config) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-deployment-'));
  roots.push(root);
  await fs.writeFile(path.join(root, 'package.json'), '{}');
  await fs.writeFile(path.join(root, 'index.ts'), 'export default { fetch: () => new Response("ok") };');
  await writeCloudflareConfig(root, config);
  return root;
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });

const codes = ({ diagnostics }) => diagnostics.map(item => item.code);
const assets = run_worker_first => ({ assets: { binding: 'ASSETS', run_worker_first } });

describe('deployment inspection', () => {
  it.each([undefined, false, ['/private/*'], ['/*'], ['!/assets/*', '/*'], ['/*', '!/assets/*', '/private/*'], ['/*', '!/*']])(
    'rejects assets that can bypass the Worker (%j)', async runWorkerFirst => {
      const root = await project({ assets: { binding: 'ASSETS', html_handling: 'drop-trailing-slash', run_worker_first: runWorkerFirst } });
      expect((await inspectDeployment(root)).diagnostics).toContainEqual({ code: 'COSSACK_ASSETS_WORKER_FIRST_REQUIRED', severity: 'error',
        message: 'Set assets.runWorkerFirst to true or to ["/*","!/assets/*"]. To serve static pages without the Worker, add their paths after it, such as "!/docs/*". Any other value lets Cloudflare serve public files before authentication and route policies run.' });
    });

  it.each([true, ['/*', '!/assets/*']])('accepts %j and rejects a renamed framework binding', async runWorkerFirst => {
    expect((await inspectDeployment(await project(assets(runWorkerFirst)))).diagnostics).toEqual([]);
    const renamed = await project({ assets: { binding: 'FILES', run_worker_first: runWorkerFirst } });
    expect(codes(await inspectDeployment(renamed))).toEqual(['COSSACK_ASSETS_BINDING_REQUIRED']);
  });

  it('reserves /assets for hashed build output', async () => {
    const root = await project(assets(['/*', '!/assets/*']));
    await fs.mkdir(path.join(root, 'public/assets'), { recursive: true });
    await fs.mkdir(path.join(root, 'src/pages/(files)/assets'), { recursive: true });
    await fs.writeFile(path.join(root, 'src/pages/(files)/assets/index.ts'), 'export default class Files {}');
    const { diagnostics } = await inspectDeployment(root);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'COSSACK_ASSETS_NAMESPACE_RESERVED', severity: 'error',
        message: expect.stringContaining('public/assets/ uses the /assets/ namespace, which is reserved for hashed build output') }),
      expect.objectContaining({ code: 'COSSACK_ASSETS_NAMESPACE_RESERVED', severity: 'error',
        message: expect.stringContaining('src/pages/(files)/assets/index.ts resolves to /assets') }),
    ]);
  });

  it('rejects routes that framework transport endpoints shadow and allows near misses', async () => {
    const root = await project(assets(['/*', '!/assets/*']));
    const routes = ['crpc/index.ts', 'upload.ts', '(live)/sse/[id]/index.ts', 'ws/rooms/[room].ts',
      'crpcx/index.ts', 'websocket.ts', 'sse-info/index.ts', 'ws/index.ts', 'crpc/x/index.ts', 'upload/files.ts'];
    for (const route of routes) {
      await fs.mkdir(path.dirname(path.join(root, 'src/pages', route)), { recursive: true });
      await fs.writeFile(path.join(root, 'src/pages', route), 'export default class Route {}');
    }
    const { diagnostics } = await inspectDeployment(root);
    expect(diagnostics.map(diagnostic => diagnostic.message.split(' resolves to ')[0])).toEqual([
      'src/pages/(live)/sse/[id]/index.ts', 'src/pages/crpc/index.ts', 'src/pages/upload.ts', 'src/pages/ws/rooms/[room].ts']);
    for (const diagnostic of diagnostics) expect(diagnostic).toMatchObject({ code: 'COSSACK_TRANSPORT_ROUTE_RESERVED', severity: 'error' });
    expect(diagnostics[0].message).toContain('resolves to /sse/:id, inside the /sse/ namespace reserved for framework server-sent event streams');
    expect(diagnostics[1].message).toContain('resolves to /crpc, which is reserved for framework RPC calls');
    expect(diagnostics[2].message).toContain('resolves to /upload, which is reserved for framework RPC calls with file uploads');
    expect(diagnostics[3].message).toContain('resolves to /ws/rooms/:room, inside the /ws/ namespace reserved for framework component WebSocket connections');
  });

  it('reads the configuration of the selected mode and exposes names, not values', async () => {
    const root = await project({ vars: { APP_URL: 'https://production.test' },
      env: { staging: { vars: { APP_URL: 'https://staging.test' }, secrets: { required: ['APP_SECRET'] },
        d1_databases: [{ binding: 'DB', database_name: 'staging-db' }] } } });
    const inspection = await inspectDeployment(root, 'staging');
    expect(inspection.diagnostics).toEqual([]);
    expect(inspection.config.vars.APP_URL).toBe('https://staging.test');
    expect(inspection.summary).toMatchObject({ mode: 'staging', worker: 'fixture-staging', requiredSecrets: ['APP_SECRET'] });
    expect(inspection.summary.bindings).toEqual([expect.objectContaining({ type: 'd1_databases', name: 'DB', resource: 'staging-db', referenceKind: 'name', remote: 'not-checked' })]);
    expect(inspection.summary).not.toHaveProperty('vars');
    expect((await inspectDeployment(root)).summary).toMatchObject({ mode: 'production', worker: 'fixture', bindings: [] });
  });

  it('says which resources cf deploy creates, and which ones need a choice', async () => {
    const root = await project({
      d1_databases: [{ binding: 'DB', database_name: 'app-db' }, { binding: 'DB_ID', database_id: '12345678-1234-1234-1234-123456789012' }],
      kv_namespaces: [{ binding: 'CACHE' }, { binding: 'CACHE_ID', id: '1234567890abcdef1234567890abcdef' }],
      r2_buckets: [{ binding: 'FILES', bucket_name: 'app-files' }],
      hyperdrive: [{ binding: 'HYPERDRIVE', id: '0'.repeat(32) }],
      queues: { producers: [{ binding: 'EVENTS', queue: 'app-events' }] },
    });
    const { summary, diagnostics } = await inspectDeployment(root);
    const byName = Object.fromEntries(summary.bindings.map(binding => [binding.name, binding]));
    expect(byName.DB).toMatchObject({ resource: 'app-db', referenceKind: 'name', configuration: 'provisioned', nextAction: expect.stringContaining('cf deploy creates this D1 database') });
    expect(byName.DB_ID).toMatchObject({ resource: '12345678-1234-1234-1234-123456789012', referenceKind: 'id', configuration: 'configured' });
    expect(byName.CACHE).toMatchObject({ resource: null, configuration: 'provisioned' });
    expect(byName.CACHE_ID).toMatchObject({ referenceKind: 'id', configuration: 'configured' });
    expect(byName.FILES).toMatchObject({ resource: 'app-files', configuration: 'configured' });
    expect(byName.EVENTS).toMatchObject({ resource: 'app-events', configuration: 'configured' });
    expect(byName.HYPERDRIVE).toMatchObject({ configuration: 'unresolved', nextAction: 'Replace the placeholder for this Hyperdrive configuration.' });
    expect(summary.bindings.every(binding => binding.remote === 'not-checked')).toBe(true);
    expect(diagnostics).toEqual([{ code: 'COSSACK_BINDING_PLACEHOLDER', severity: 'error', message: 'HYPERDRIVE: Replace the placeholder for this Hyperdrive configuration.' }]);
  });

  it.each([[[]], [['disable_request_signal']]])('rejects a coordinator without disconnect signals (%j)', async flags => {
    const durable_objects = { bindings: [{ name: 'COSSACK_SSE', class_name: 'SseDurableObject' }] };
    const root = await project({ compatibility_flags: ['enable_request_signal'], durable_objects, env: { staging: { compatibility_flags: flags, durable_objects } } });
    expect((await inspectDeployment(root)).diagnostics).toEqual([]);
    expect(codes(await inspectDeployment(root, 'staging'))).toEqual(['COSSACK_REQUEST_SIGNAL_REQUIRED']);
  });

  it('reports secret names and placeholder resources without disclosing values', async () => {
    const secret = 'test-sensitive-value-do-not-print';
    const root = await project({ vars: { APP_SECRET: secret, APP_URL: 'https://example.com' },
      d1_databases: [{ binding: 'DB', database_name: 'placeholder', database_id: '00000000-0000-0000-0000-000000000000' }] });
    const { summary, diagnostics } = await inspectDeployment(root);
    expect(codes({ diagnostics })).toEqual(['COSSACK_SECRET_IN_VARS', 'COSSACK_APP_URL_INVALID', 'COSSACK_BINDING_PLACEHOLDER']);
    expect(JSON.stringify({ summary, diagnostics })).not.toContain(secret);
  });

  it('names the problem when there is no usable configuration', async () => {
    const root = await project({});
    const file = path.join(root, 'cloudflare.config.ts');
    await fs.writeFile(file, 'export default { worker: ');
    await expect(inspectDeployment(root)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_INVALID' });
    await fs.rm(file);
    await expect(inspectDeployment(root)).rejects.toMatchObject({ code: 'COSSACK_CLOUDFLARE_CONFIG_MISSING' });
    await fs.writeFile(path.join(root, 'wrangler.jsonc'), '{}');
    await expect(inspectDeployment(root)).rejects.toMatchObject({ code: 'COSSACK_WRANGLER_CONFIG_UNSUPPORTED', message: expect.stringContaining('cossack upgrade') });
  });
});

describe('built deployment', () => {
  const worker = { name: 'fixture-staging', compatibilityDate: '2026-06-06', compatibilityFlags: ['enable_request_signal'],
    env: { APP_URL: { type: 'text', value: 'https://staging.test' }, DB: { type: 'd1', name: 'staging-db' } } };
  const staging = { compatibility_flags: ['enable_request_signal'], vars: { APP_URL: 'https://staging.test' }, d1_databases: [{ binding: 'DB', database_name: 'staging-db' }] };

  it('accepts the output of the selected mode only', async () => {
    const root = await project({ env: { staging } });
    const { config } = await inspectDeployment(root, 'staging');
    await expect(inspectBuiltDeployment(root, config, 'staging')).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_ARTIFACT_MISSING' });
    const directory = await writeCloudflareOutput(root, worker, { mode: 'staging' });
    expect(await inspectBuiltDeployment(root, config, 'staging')).toBe(directory);
    await expect(inspectBuiltDeployment(root, config, 'production')).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_TARGET_MISMATCH' });
  });

  it.each([{ name: 'other' }, { compatibilityFlags: [] }, { compatibilityDate: '2026-01-01' },
    { env: { ...worker.env, APP_URL: { type: 'text', value: 'https://wrong.test' } } }, { env: { ...worker.env, DB: { type: 'd1', name: 'production-db' } } }])(
    'rejects a build with other settings (%j)', async change => {
      const root = await project({ env: { staging } });
      const { config } = await inspectDeployment(root, 'staging');
      await writeCloudflareOutput(root, { ...worker, ...change }, { mode: 'staging' });
      await expect(inspectBuiltDeployment(root, config, 'staging')).rejects.toMatchObject({ code: 'COSSACK_DEPLOY_TARGET_MISMATCH' });
    });
});
