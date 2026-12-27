import { describe, expect, it } from 'vitest';
import { addCloudflareBinding, addDevelopmentAddress, renderCloudflareConfig } from '../src/index.js';
import { readWorker } from './cloudflare-config.js';

const base = { name: 'shop', main: 'src/index.ts', compatibility_date: '2026-06-06', compatibility_flags: ['nodejs_als'] };
const convert = (config, mode) => { const { text, unsupported } = renderCloudflareConfig({ ...base, ...config }); return { text, unsupported, worker: readWorker(text, mode) }; };

describe('renderCloudflareConfig', () => {
  it('converts every binding that Cossack projects use', () => {
    const { worker, unsupported } = convert({
      vars: { APP_URL: 'https://shop.test', LIMITS: { a: 1 } },
      secrets: { required: ['APP_SECRET'] },
      assets: { binding: 'ASSETS', directory: 'dist/client', run_worker_first: ['/*', '!/assets/*'], html_handling: 'drop-trailing-slash' },
      d1_databases: [{ binding: 'DB', database_name: 'shop-db', database_id: 'id-1', preview_database_id: 'local', migrations_dir: 'src/migrations' }],
      kv_namespaces: [{ binding: 'KV', id: 'kv-1', remote: true }],
      r2_buckets: [{ binding: 'MEDIA', bucket_name: 'media' }],
      hyperdrive: [{ binding: 'HYPERDRIVE', id: 'hd-1', localConnectionString: 'postgres://localhost/shop' }],
      services: [{ binding: 'OTHER', service: 'other', entrypoint: 'Api' }],
      send_email: [{ name: 'EMAIL' }],
      images: { binding: 'IMAGES' },
      queues: { producers: [{ binding: 'JOBS', queue: 'shop-jobs' }], consumers: [{ queue: 'shop-jobs', max_batch_size: 10, dead_letter_queue: 'shop-dead' }] },
      workflows: [{ binding: 'WORKFLOWS', name: 'shop-approval', class_name: 'ApprovalWorkflow' }],
      triggers: { crons: ['0 * * * *'] },
      routes: ['shop.test/*', { pattern: 'www.shop.test', custom_domain: true }],
      observability: { enabled: true, head_sampling_rate: 0.5 },
    });
    expect(unsupported).toEqual([]);
    expect(worker).toMatchObject({
      name: 'shop', entrypoint: 'entrypoint', compatibilityDate: '2026-06-06', compatibilityFlags: ['nodejs_als'],
      assets: { runWorkerFirst: ['/*', '!/assets/*'], htmlHandling: 'drop-trailing-slash' },
      observability: { enabled: true, headSamplingRate: 0.5 },
      domains: ['www.shop.test'],
      env: {
        APP_URL: { type: 'text', value: 'https://shop.test' }, LIMITS: { type: 'json', value: { a: 1 } }, APP_SECRET: { type: 'secret' }, ASSETS: { type: 'assets' },
        DB: { type: 'd1', name: 'shop-db', id: 'id-1' }, KV: { type: 'kv', id: 'kv-1', dev: { remote: true } }, MEDIA: { type: 'r2', name: 'media' },
        HYPERDRIVE: { type: 'hyperdrive', id: 'hd-1', dev: { connectionString: 'postgres://localhost/shop' } },
        OTHER: { type: 'worker', worker: 'other', exportName: 'Api' }, IMAGES: { type: 'images' }, JOBS: { type: 'queue', name: 'shop-jobs' },
        WORKFLOWS: { type: 'workflow', name: 'shop-approval', worker: 'shop', exportName: 'ApprovalWorkflow' },
      },
      exports: { ApprovalWorkflow: { type: 'workflow', name: 'shop-approval' } },
    });
    expect(worker.assets).not.toHaveProperty('directory');
    expect(worker.triggers).toEqual([
      expect.objectContaining({ type: 'queue', name: 'shop-jobs', maxBatchSize: 10, deadLetterQueue: 'shop-dead' }),
      expect.objectContaining({ type: 'scheduled', schedule: '0 * * * *' }),
      expect.objectContaining({ type: 'fetch', pattern: 'shop.test/*' }),
    ]);
  });

  it('converts the cache of the Worker and of its entrypoints', () => {
    const { worker, unsupported } = convert({
      cache: { enabled: true, cross_version_cache: true },
      exports: { Pages: { type: 'worker', cache: { enabled: false } }, Plain: { type: 'worker' }, Other: { type: 'unknown' } },
    });
    expect(worker.cache).toEqual({ enabled: true, crossVersionCache: true });
    expect(worker.exports).toEqual({ Pages: { type: 'worker', cache: { enabled: false } }, Plain: { type: 'worker' } });
    expect(unsupported).toEqual(['exports: Other']);
  });

  it('replays Durable Object migrations', () => {
    const { worker } = convert({
      durable_objects: { bindings: [{ name: 'ROOM', class_name: 'Room' }, { name: 'FAR', class_name: 'Far', script_name: 'far-worker' }] },
      migrations: [{ tag: 'v1', new_classes: ['Old'], new_sqlite_classes: ['Chat', 'Gone'] }, { tag: 'v2', renamed_classes: [{ from: 'Chat', to: 'Room' }], deleted_classes: ['Gone'] }],
    });
    expect(worker.env.ROOM).toMatchObject({ worker: 'shop', exportName: 'Room' });
    expect(worker.env.FAR).toMatchObject({ worker: 'far-worker', exportName: 'Far' });
    expect(worker.exports).toMatchObject({ Old: { storage: 'legacy-kv' }, Room: { storage: 'sqlite' }, Chat: { state: 'renamed', renamedTo: 'Room' }, Gone: { state: 'deleted' } });
  });

  it('turns environments into modes, and does not inherit bindings', () => {
    const config = { vars: { APP_URL: 'https://shop.test' }, env: { staging: { vars: { APP_URL: 'https://staging.shop.test' } }, 'eu-west': { name: 'shop-eu' } } };
    expect(convert(config).worker).toMatchObject({ name: 'shop', env: { APP_URL: { value: 'https://shop.test' } } });
    expect(convert(config, 'staging').worker).toMatchObject({ name: 'shop-staging', compatibilityFlags: ['nodejs_als'], env: { APP_URL: { value: 'https://staging.shop.test' } } });
    expect(convert(config, 'eu-west').worker).toMatchObject({ name: 'shop-eu', env: {} });
  });

  it('names the settings that it cannot convert', () => {
    expect(convert({ tail_consumers: [{ service: 'tail' }], d1_databases: [{ binding: 'DB', database_name: 'x', new_field: 1 }] }).unsupported)
      .toEqual(['d1_databases: new_field', 'tail_consumers']);
  });

  it('escapes quotes and line breaks in values', () => {
    const value = 'it\'s "a" \\ b\nc';
    expect(convert({ vars: { TEXT: value } }).worker.env.TEXT.value).toBe(value);
  });
});

describe('addDevelopmentAddress', () => {
  const address = (text, mode) => readWorker(text, mode).env.APP_URL.value;
  it('uses the local address only in development', () => {
    const text = addDevelopmentAddress(renderCloudflareConfig({ ...base, vars: { APP_URL: 'https://shop.test' } }).text);
    expect(address(text, 'development')).toBe('http://localhost:5173');
    expect(address(text, 'production')).toBe('https://shop.test');
    expect(addDevelopmentAddress(text)).toBe(text);
  });
  it('changes nothing in a file with environments or without a public address', () => {
    for (const config of [{ vars: { APP_URL: 'https://shop.test' }, env: { staging: { vars: { APP_URL: 'https://staging.shop.test' } } } }, { vars: { APP_URL: 'http://shop.test' } }, {}]) {
      const { text } = renderCloudflareConfig({ ...base, ...config });
      expect(addDevelopmentAddress(text)).toBe(text);
    }
  });
});

describe('addCloudflareBinding', () => {
  const { text } = renderCloudflareConfig({ ...base, vars: { APP_URL: 'x' } });
  it('adds a binding to the Worker', () => {
    expect(readWorker(addCloudflareBinding(text, 'DB', "bindings.d1({ name: 'shop-db' })")).env).toMatchObject({ DB: { type: 'd1', name: 'shop-db' }, APP_URL: { type: 'text' } });
  });
  it.each(['env: {}', "env: { APP_URL: bindings.text('x') }"])('adds a binding to %s', env => {
    const file = `import { bindings, defineConfig } from 'cf/config';\nexport default defineConfig({ worker: { name: 'shop', ${env} } });`;
    expect(readWorker(addCloudflareBinding(file, 'DB', "bindings.d1({ name: 'shop-db' })")).env).toMatchObject({ DB: { type: 'd1', name: 'shop-db' } });
  });
  it('leaves a file alone when it is not clear where the binding belongs', () => {
    expect(addCloudflareBinding(`${text}\nconst other = {\n  env: {\n  } };`, 'DB', 'bindings.d1()')).toBeNull();
    expect(addCloudflareBinding(text.replace('bindings, ', ''), 'DB', 'bindings.d1()')).toBeNull();
    expect(addCloudflareBinding('export default {}', 'DB', 'bindings.d1()')).toBeNull();
  });
});
