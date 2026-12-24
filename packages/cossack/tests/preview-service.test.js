import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanupPreview, createPreview, sharedResources } from '../src/preview-service.js';
import { linkCloudflareTools } from './fixtures/cloudflare-project.js';

const accountId = 'a'.repeat(32);
const stateFile = '.cossack/preview.json';
let root, run, request;
const readState = async () => JSON.parse(await fs.readFile(path.join(root, stateFile), 'utf8'));
const config = (database = "{ id: isPreview ? 'preview-id' : 'live-id' }", extra = '') => fs.writeFile(path.join(root, 'cloudflare.config.ts'), `
import { bindings, defineConfig, exports } from 'cf/config';
export default defineConfig(({ isPreview }) => ({ worker: {
  name: 'shop', entrypoint: './index.ts', compatibilityDate: '2026-06-06', compatibilityFlags: ['nodejs_als', 'enable_request_signal'],
  env: { TOKEN: bindings.secret(), DB: bindings.d1(${database}), ${extra} },
  exports: { SseDurableObject: exports.durableObject({ storage: 'sqlite' }) },
} }));`);
const create = (options = {}) => createPreview(root, { accountId, name: 'pr-1', secretsFile: 'secrets.json', run, request, ...options });

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-preview-'));
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await fs.writeFile(path.join(root, 'index.ts'), 'export default {}');
  await fs.writeFile(path.join(root, 'secrets.json'), '{"TOKEN":"private-value"}');
  await linkCloudflareTools(root);
  await config();
  run = vi.fn(async () => ({ code: 0, stdout: '{"preview_id":"p1","preview_urls":["https://pr-1.example.workers.dev/"]}', stderr: '' }));
  request = vi.fn(async () => new Response('ok'));
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

it('deploys a preview, requests the smoke path and records the preview', async () => {
  const state = await create({ smokePath: '/health', mode: 'production' });
  expect(state).toMatchObject({ status: 'ready', worker: 'shop', previewId: 'p1', name: expect.stringMatching(/^pr-1-[0-9a-f]{8}$/) });
  expect(run).toHaveBeenCalledWith(root, 'cf', ['previews', 'deploy', '--preview-name', state.name, '--mode', 'production', '--secrets-file', path.join(root, 'secrets.json')],
    { env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
  expect(String(request.mock.calls[0][0])).toBe('https://pr-1.example.workers.dev/health');
  expect(await readState()).toEqual(state);
  expect(JSON.stringify(state)).not.toContain('private-value');
  await expect(create()).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_STATE_EXISTS' });
});

it('writes and deploys nothing with dryRun', async () => {
  expect(await create({ dryRun: true })).toMatchObject({ status: 'planned' });
  expect(run).not.toHaveBeenCalled();
  await expect(readState()).rejects.toThrow();
});

it.each([
  ['the production database', "{ id: 'live-id' }", ''],
  ['a database without an ID', "{ name: isPreview ? 'shop-preview' : 'shop' }", ''],
  ['a bucket of production', undefined, "FILES: bindings.r2({ name: 'files' }),"],
  ['a Durable Object of the deployed Worker', undefined, "SSE: bindings.durableObject({ worker: 'shop', exportName: 'SseDurableObject' }),"],
])('refuses %s', async (_label, database, extra) => {
  await config(database, extra);
  await expect(create()).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_SHARED_RESOURCE' });
  expect(run).not.toHaveBeenCalled();
});

it.each([['{}'], ['{"TOKEN":""}'], ['{"TOKEN":"x","OTHER":"y"}'], ['nonsense']])('refuses the secrets file %s', async text => {
  await fs.writeFile(path.join(root, 'secrets.json'), text);
  await expect(create()).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_SECRETS_INVALID' });
  await expect(create({ secretsFile: undefined })).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_SECRETS_REQUIRED' });
});

it.each([
  [{ name: 'PR 1' }, 'NAME_INVALID'], [{ name: 'a'.repeat(41) }, 'NAME_INVALID'],
  [{ smokePath: '//other.example' }, 'SMOKE_PATH_INVALID'], [{ state: '../preview.json' }, 'STATE_PATH_INVALID'],
])('refuses %j', async (options, code) => {
  await expect(create(options)).rejects.toMatchObject({ code: `COSSACK_PREVIEW_${code}` });
});

it('keeps the state of a preview that does not answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  try {
    request = vi.fn(async () => new Response('', { status: 500 }));
    const failed = expect(create()).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_SMOKE_FAILED' });
    while (request.mock.calls.length < 10) { await new Promise(resolve => setImmediate(resolve)); await vi.advanceTimersByTimeAsync(3000); }
    await failed;
  } finally { vi.useRealTimers(); }
  expect(await readState()).toMatchObject({ status: 'deployed', url: 'https://pr-1.example.workers.dev/' });
});

describe('cleanup', () => {
  it('deletes the recorded preview and the state file', async () => {
    const { name } = await create();
    run.mockClear();
    expect(await cleanupPreview(root, { run })).toMatchObject({ status: 'deleted' });
    expect(run).toHaveBeenCalledWith(root, 'cf', ['previews', 'delete', name, '--worker', 'shop', '--force'], { env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
    await expect(readState()).rejects.toThrow();
    await expect(cleanupPreview(root, { run })).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_STATE_MISSING' });
  });

  it('refuses another account, and keeps the state when Cloudflare fails', async () => {
    await create();
    await expect(cleanupPreview(root, { accountId: 'b'.repeat(32), run })).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_ACCOUNT_MISMATCH' });
    await expect(cleanupPreview(root, { run: async () => ({ code: 1, stdout: '', stderr: '"status":404 Not found' }) })).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_CLOUDFLARE_FAILED' });
    expect(await readState()).toMatchObject({ status: 'ready' });
  });

  it('accepts a preview that Cloudflare never created', async () => {
    run = vi.fn(async () => ({ code: 1, stdout: '', stderr: 'Upload failed' }));
    await expect(create()).rejects.toMatchObject({ code: 'COSSACK_PREVIEW_CLOUDFLARE_FAILED' });
    expect(await readState()).toMatchObject({ status: 'creating' });
    expect(await cleanupPreview(root, { run: async () => ({ code: 1, stdout: '', stderr: 'Preview not found' }) })).toMatchObject({ status: 'deleted' });
  });
});

it('compares names and IDs, and ignores bindings that hold no data', () => {
  const live = { name: 'shop', d1_databases: [{ binding: 'DB', database_name: 'shop', database_id: 'live' }], queues: { producers: [{ binding: 'JOBS', queue: 'jobs' }] } };
  expect(sharedResources({ name: 'shop', d1_databases: [{ binding: 'DB', database_name: 'shop', database_id: 'other' }] }, live)).toHaveLength(1);
  expect(sharedResources({ name: 'shop', d1_databases: [{ binding: 'DB', database_id: 'other' }], queues: { producers: [{ binding: 'JOBS', queue: 'preview-jobs' }] }, ai: { binding: 'AI' } }, live)).toEqual([]);
});
