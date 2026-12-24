import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupPreview, createPreview } from '../src/preview-service.js';
import { planResources } from '../src/resource-plan.js';

// The real cf CLI against a local copy of the API routes that the commands use.
const repository = fileURLToPath(new URL('../../..', import.meta.url));
const accountId = 'a'.repeat(32);
let root, server, calls, routes;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-cf-'));
  await fs.symlink(path.join(repository, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const files = {
    'package.json': '{"type":"module","devDependencies":{"vite":"*","@cloudflare/vite-plugin":"*","cf":"*"}}',
    'index.js': 'export default { fetch: (request, env) => new Response(env.GREETING) };',
    'vite.config.js': "import { cloudflare } from '@cloudflare/vite-plugin';\nexport default { build: { sourcemap: true }, plugins: [cloudflare()] };",
    'secrets.json': '{"TOKEN":"private-value"}',
    'cloudflare.config.ts': `import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './index.js' with { type: 'cf-worker' };
export default defineConfig(({ isPreview }) => ({ worker: { name: 'shop', entrypoint, compatibilityDate: '2026-06-06', env: {
  GREETING: bindings.text(isPreview ? 'preview' : 'live'), TOKEN: bindings.secret(),
  DB: bindings.d1(isPreview ? { id: 'preview-db-id' } : { name: 'shop-db' }), FILES: bindings.r2({ name: isPreview ? 'preview-files' : 'files' }),
} } }));`,
  };
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(root, file), text);
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url, 'http://localhost');
    const route = `${request.method} ${url.pathname.replace(`/client/v4/accounts/${accountId}/`, '')}`;
    calls.push({ route, body });
    const result = Object.entries(routes).find(([pattern]) => new RegExp(`^${pattern}$`).test(route))?.[1];
    response.writeHead(result ? 200 : 404, { 'content-type': 'application/json' });
    response.end(JSON.stringify(result ? { success: true, errors: [], messages: [], result }
      : { success: false, errors: [{ code: 10007, message: 'Not found' }], messages: [], result: null }));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  vi.stubEnv('CLOUDFLARE_API_BASE_URL', `http://127.0.0.1:${server.address().port}/client/v4`);
  vi.stubEnv('CLOUDFLARE_API_TOKEN', 'local-test');
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server?.close();
  await fs.rm(root, { recursive: true, force: true });
});
beforeEach(() => { calls = []; });

it('deploys and deletes a preview with its own bindings', async () => {
  const preview = { id: 'preview-1', name: 'pr-1', slug: 'pr-1', urls: ['http://preview.test/'], created_on: '2026-01-01T00:00:00Z' };
  routes = {
    'POST workers/workers': { id: 'worker-1', name: 'shop' },
    'GET .*subdomain': { subdomain: 'account', enabled: true },
    'POST .*/previews': preview,
    'POST .*/deployments': { id: 'deployment-1', urls: preview.urls },
    'DELETE .*/previews/.*': {},
  };
  const state = await createPreview(root, { accountId, name: 'pr-1', secretsFile: 'secrets.json', mode: 'production', request: async () => new Response('ok') });
  expect(state).toMatchObject({ status: 'ready', previewId: 'preview-1', url: 'http://preview.test/' });
  const upload = calls.find(call => call.route.endsWith('/deployments')).body;
  for (const text of ['"preview"', 'private-value', 'preview-db-id', 'preview-files', 'application/source-map']) expect(upload).toContain(text);

  calls = [];
  expect(await cleanupPreview(root, {})).toMatchObject({ status: 'deleted' });
  expect(calls.map(call => call.route)).toContainEqual(expect.stringMatching(new RegExp(`^DELETE .*/previews/${state.name}`)));
});

it('deletes the state of a preview that was never created', async () => {
  routes = {};
  await fs.mkdir(path.join(root, '.cossack'), { recursive: true });
  await fs.writeFile(path.join(root, '.cossack/preview.json'), JSON.stringify({ schemaVersion: 2, status: 'creating', accountId, worker: 'shop', name: 'pr-2' }));
  expect(await cleanupPreview(root, {})).toMatchObject({ status: 'deleted' });
});

it('looks up the resources of the Worker', async () => {
  routes = { 'GET d1/database': [{ uuid: 'id-1', name: 'shop-db' }] };
  const { resources } = await planResources(root, { accountId, verify: true });
  expect(Object.fromEntries(resources.map(item => [item.name, item.remote]))).toMatchObject({ DB: 'found', FILES: 'missing' });
});
