import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cossackVite } from '../src/vite.js';

const exportsOf = (name: string) => Object.keys(JSON.parse(readFileSync(new URL(`../../${name}/package.json`, import.meta.url), 'utf8')).exports);

describe('the CMS part of a project\'s Vite configuration', () => {
  it('pre-bundles the CMS library and the RomeDB bindings for the Workers development server', async () => {
    const part: any = await cossackVite({ root: process.cwd(), runtime: 'cloudflare', mode: 'development', command: 'serve' });
    const include: string[] = part.config.environments.ssr.optimizeDeps.include;
    expect(include).toEqual(expect.arrayContaining(['@cossackframework/cms', '@cossackframework/cms/server',
      '@cossackframework/cms/storage', '@cossackframework/cms/storage/cloudflare', '@cossackframework/cms/cloudflare',
      '@cossackframework/romedb', '@cossackframework/romedb/cloudflare']));
    for (const specifier of include) {
      const [, name, ...rest] = specifier.split('/');
      expect(exportsOf(name!), specifier).toContain(rest.length ? `./${rest.join('/')}` : '.');
    }
  });

  it('names the Worker entrypoints the project exports, in development only', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cossack-cms-vite-part-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(join(root, 'src/index.ts'), "export { RomeDBPendingWrites, PluginBridge, PluginTail } from '@cossackframework/cms/app/cms/worker';\n");
      const exportsIn = (part: any, exports?: object) => part.cloudflare.config({ worker: { name: 'site', entrypoint: join(root, 'src/index.ts'), exports } }).worker.exports;
      const serve = await cossackVite({ root, runtime: 'cloudflare', mode: 'development', command: 'serve' });
      expect(exportsIn(serve)).toEqual({ PluginBridge: { type: 'worker' }, PluginTail: { type: 'worker' } });
      const pending = { RomeDBPendingWrites: { type: 'durable-object', storage: 'sqlite' } };
      expect(exportsIn(serve, { ...pending, PluginTail: { type: 'worker', cache: { enabled: false } } }))
        .toEqual({ ...pending, PluginBridge: { type: 'worker' }, PluginTail: { type: 'worker', cache: { enabled: false } } });
      const build = await cossackVite({ root, runtime: 'cloudflare', mode: 'production', command: 'build' });
      expect(exportsIn(build)).toBeUndefined();
      writeFileSync(join(root, 'src/index.ts'), 'export const CmsPages = cmsPages(app.fetch);\n');
      expect(exportsIn(serve)).toEqual({ CmsPages: { type: 'worker' } });
      writeFileSync(join(root, 'src/index.ts'), "export { RomeDBPendingWrites } from '@cossackframework/cms/app/cms/worker';\n");
      expect(exportsIn(serve)).toEqual({});
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('leaves builds and the Node runtime as they were', async () => {
    expect((await cossackVite({ root: process.cwd(), runtime: 'cloudflare', mode: 'production', command: 'build' })).config).toBeUndefined();
    const node: any = await cossackVite({ root: process.cwd(), runtime: 'node', mode: 'development', command: 'serve' });
    expect(node.config.environments.ssr.optimizeDeps).toBeUndefined();
    expect(node.config.environments.ssr.resolve.external).toContain('@romedb/client');
  });
});
