import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { planResources } from '../src/resource-plan.js';
import { writeCloudflareConfig } from './fixtures/cloudflare-project.js';

const accountId = 'a'.repeat(32);
let root;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-resources-'));
  await writeCloudflareConfig(root, {
    d1_databases: [{ binding: 'DB', database_name: 'shop' }, { binding: 'LOGS', database_name: 'logs', database_id: 'logs-id' }],
    kv_namespaces: [{ binding: 'CACHE' }], r2_buckets: [{ binding: 'FILES', bucket_name: 'files' }],
    queues: { producers: [{ binding: 'JOBS', queue: 'jobs' }] },
  });
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const remotes = plan => Object.fromEntries(plan.resources.map(item => [item.name, item.remote]));

it('lists the resources without a call to Cloudflare', async () => {
  const run = vi.fn();
  expect(remotes(await planResources(root, { run }))).toEqual({ DB: 'not-checked', LOGS: 'not-checked', CACHE: 'not-checked', FILES: 'not-checked', JOBS: 'not-checked' });
  expect(run).not.toHaveBeenCalled();
});

it('finds resources by ID or exact name in the selected account', async () => {
  const run = vi.fn(async (_root, _tool, args) => {
    const command = args.join(' ');
    if (command === 'd1 list --name shop') return { code: 0, stdout: '[{"name":"shop-old"}]', stderr: '' };
    if (command === 'd1 get logs-id') return { code: 0, stdout: '{}', stderr: '' };
    if (command === 'queues list --name jobs') return { code: 0, stdout: '[{"queue_name":"jobs"}]', stderr: '' };
    return { code: 1, stdout: '', stderr: '{"error":{"kind":"api","message":"Not found","status":404}}' };
  });
  expect(remotes(await planResources(root, { verify: true, accountId, run })))
    .toEqual({ DB: 'missing', LOGS: 'found', CACHE: 'not-checked', FILES: 'missing', JOBS: 'found' });
  for (const call of run.mock.calls) expect(call[3]).toEqual({ env: { CLOUDFLARE_ACCOUNT_ID: accountId } });
});

it('fails when Cloudflare refuses the lookup', async () => {
  const run = async () => ({ code: 1, stdout: '', stderr: 'Authentication error' });
  await expect(planResources(root, { verify: true, run })).rejects.toMatchObject({ code: 'COSSACK_RESOURCE_LOOKUP_FAILED', message: expect.stringContaining('Authentication error') });
});
