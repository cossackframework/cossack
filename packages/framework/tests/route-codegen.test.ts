// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRouteBuilder } from '@cossackframework/core';
import { discoverRoutes, generateRoutes } from '../src/route-codegen';
import { cossackPages } from '../src/vite-plugin';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function project() { const root = mkdtempSync(join(tmpdir(), 'cossack-route-codegen-')); roots.push(root); return root; }
function write(root: string, file: string, content = 'export default class Page {}') {
  const absolute = join(root, file); mkdirSync(dirname(absolute), { recursive: true }); writeFileSync(absolute, content); return absolute;
}

describe('shared structural route model', () => {
  it('keeps winning source identities, source ancestry and nearest boundaries in generated metadata', () => {
    const root = project();
    for (const file of ['layout.ts', '(public)/layout.ts', '(public)/users/[id]/index.ts',
      '(public)/users/404/index.ts', '(public)/error/index.ts', 'error/index.ts', '404/index.ts',
      'docs/[...path]/index.ts', 'api/items/[id].ts', 'home/index.ts', '(shadow)/home/index.ts']) write(root, `src/pages/${file}`);
    const generated = generateRoutes(root);
    expect(generated.manifest.routes.find(route => route.name === '/users/[id]')).toMatchObject({
      pattern: '/users/:id', filePath: '/src/pages/(public)/users/[id]/index.ts',
      parameters: [{ name: 'id', catchAll: false }],
      layoutPaths: ['/src/pages/layout.ts', '/src/pages/(public)/layout.ts'],
      errorBoundary: '/src/pages/(public)/error/index.ts', notFoundBoundary: '/src/pages/(public)/users/404/index.ts',
    });
    expect(generated.manifest.routes.find(route => route.name === '/home')?.filePath).toBe('/src/pages/home/index.ts');
    expect(generated.source).toContain('"/docs/[...path]": "/docs/:path{.+}"');
    expect(generated.source).toContain('"/api/items/[id]": "/api/items/:id"');
    expect(generated.source).toContain('typeof import("../src/pages/api/items/[id].ts")');
    expect(generated.source).not.toMatch(/^import\s.*["']\.\.\/src\/pages/m);
    expect(generated.source).not.toContain('404');
    expect(generated.source).not.toContain('error');
    const patterns = Object.fromEntries(generated.manifest.routes.filter(route => route.addressable).map(route => [route.name, route.pattern]));
    const routes = (createRouteBuilder as (patterns: Record<string, string>) => (...args: any[]) => string)(patterns);
    expect(routes('/users/[id]', { id: 'alice' })).toBe('/users/alice');
  });

  it('excludes declarations, tests, fixtures and Markdown without an explicit processor selection', () => {
    const root = project();
    for (const file of ['home/index.ts', 'types.d.ts', 'page.test.ts', 'page.spec.ts', '__tests__/layout.ts',
      '__fixtures__/p.ts', 'fixtures/q.ts', 'guide.mdx', 'intro.md', 'loading.ts']) write(root, `src/pages/${file}`);
    expect(discoverRoutes(root).pageKeys).toEqual(['/src/pages/home/index.ts']);
    expect(discoverRoutes(root).layoutKeys).toEqual([]);
    expect(discoverRoutes(root, true).pageKeys).toEqual(['/src/pages/guide.mdx', '/src/pages/home/index.ts', '/src/pages/intro.md']);
  });

  it('previews generation without writes, preserves authored files and avoids rewriting unchanged contracts', () => {
    const root = project(); write(root, 'src/pages/index.ts');
    const preview = generateRoutes(root, { write: false });
    expect(preview.changed).toBe(true); expect(existsSync(preview.file)).toBe(false);
    const first = generateRoutes(root); const mtime = statSync(first.file).mtimeMs;
    expect(generateRoutes(root).changed).toBe(false); expect(statSync(first.file).mtimeMs).toBe(mtime);
    writeFileSync(first.file, 'export const authored = true;');
    expect(() => generateRoutes(root)).toThrowError(expect.objectContaining({ code: 'COSSACK_ROUTE_GENERATION_CONFLICT' }));
    expect(readFileSync(first.file, 'utf8')).toBe('export const authored = true;');
  });

  it('rejects ambiguous files before producing a contract', () => {
    const root = project(); write(root, 'src/pages/users/[id]/index.ts'); write(root, 'src/pages/users/[slug]/index.ts');
    expect(() => generateRoutes(root)).toThrow('Duplicate page route');
    expect(existsSync(join(root, '.cossack/routes.ts'))).toBe(false);
  });

  it('refuses flat pages and names the folder of each one', () => {
    const root = project(); const page = 'export default class Page {}';
    write(root, 'src/pages/about.ts', page); write(root, 'src/pages/posts/[[id]].ts', page);
    write(root, 'src/pages/index.ts', page); write(root, 'src/pages/api/users.ts', page); write(root, 'src/pages/broken.ts', 'export default class {');
    const refused = { code: 'COSSACK_PAGE_FILE_FLAT', message: expect.stringMatching(/^\[Cossack\] COSSACK_PAGE_FILE_FLAT: .*\n {2}Move src\/pages\/about\.ts to src\/pages\/about\/index\.ts\n {2}Move src\/pages\/posts\/\[\[id\]\]\.ts to src\/pages\/posts\/\[\[id\]\]\/index\.ts$/) };
    expect(() => generateRoutes(root)).toThrowError(expect.objectContaining(refused));
    expect(() => (cossackPages().configResolved as Function)({ root })).toThrowError(expect.objectContaining(refused));
  });

  it('uses Vite root for types, warnings and emitted manifest when cwd belongs to another project', async () => {
    const root = project(); write(root, 'src/pages/only-here/index.ts'); write(root, 'src/pages/omitted.md');
    const plugin = cossackPages();
    (plugin.configResolved as Function)({ root });
    const warn = vi.fn();
    await (plugin.buildStart as Function).call({ warn });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Markdown routes were omitted'));
    const file = (plugin.resolveId as Function)('virtual:cossack-routes');
    expect(file).toBe(join(root, '.cossack/routes.ts'));
    expect(readFileSync(file, 'utf8')).toContain('/only-here');
    write(root, 'dist/client/.vite/manifest.json', '{}');
    (plugin.writeBundle as Function).call({ environment: { name: 'client', config: { build: { outDir: 'dist/client' } } } });
    expect(JSON.parse(readFileSync(join(root, 'dist/client/cossack-routes.json'), 'utf8'))).toEqual(discoverRoutes(root));
  });

  it.each(['dist/client', '../dist/app/client'])('emits the SSR manifest in the configured client output %s', outDir => {
    const root = join(project(), 'app');
    write(root, 'src/pages/index.ts');
    const plugin = cossackPages();
    (plugin.configResolved as Function)({ root });
    const manifest = JSON.stringify({ 'src/client/entry-client.ts': { file: 'assets/client.js' } });
    write(root, `${outDir}/.vite/manifest.json`, manifest);
    (plugin.writeBundle as Function).call({ environment: { name: 'client', config: { build: { outDir } } } });
    expect(readFileSync(join(root, outDir, 'cossack-manifest.json'), 'utf8')).toBe(manifest);
    expect(existsSync(join(root, outDir, 'cossack-routes.json'))).toBe(true);
  });

  it('fails the build when the SSR manifest or the routes manifest cannot be written', () => {
    const fail = (message: unknown) => { throw new Error(String(message)); };
    const manifestRoot = project(); write(manifestRoot, 'src/pages/index.ts');
    const plugin = cossackPages(); (plugin.configResolved as Function)({ root: manifestRoot });
    write(manifestRoot, 'dist/client/.vite/manifest.json', '{}');
    mkdirSync(join(manifestRoot, 'dist/client/cossack-manifest.json'), { recursive: true });
    const context = (error = vi.fn(fail), warn = vi.fn()) =>
      ({ environment: { name: 'client', config: { build: { outDir: 'dist/client' } } }, error, warn });
    const first = context();
    expect(() => (plugin.writeBundle as Function).call(first)).toThrow(/cossack-manifest\.json/);
    expect(first.error).toHaveBeenCalledTimes(1);

    const routesRoot = project(); write(routesRoot, 'src/pages/index.ts');
    const routesPlugin = cossackPages(); (routesPlugin.configResolved as Function)({ root: routesRoot });
    write(routesRoot, '.cossack/routes.ts', 'export const authored = true;');
    write(routesRoot, 'dist/client/.vite/manifest.json', '{}');
    const second = context();
    expect(() => (routesPlugin.writeBundle as Function).call(second)).toThrow(/routes manifest.*authored \.cossack\/routes\.ts/s);
    expect(second.error).toHaveBeenCalledTimes(1);
  });

  it('updates additions and deletions under the selected root and releases watcher listeners', () => {
    const root = project(); write(root, 'src/pages/home/index.ts');
    const plugin = cossackPages({ templateDiagnostics: false }); (plugin.configResolved as Function)({ root });
    const watcher = new EventEmitter(); const httpServer = new EventEmitter(); const module = {};
    const invalidateModule = vi.fn(); const error = vi.fn();
    (plugin.configureServer as { handler: Function }).handler({ watcher, httpServer, ws: { send: vi.fn() }, moduleGraph: { getModuleById: () => module, invalidateModule }, config: { logger: { error } } });
    const file = write(root, 'src/pages/new/[id]/index.ts'); watcher.emit('add', file);
    expect(readFileSync(join(root, '.cossack/routes.ts'), 'utf8')).toContain('/new/:id');
    unlinkSync(file); watcher.emit('unlink', file);
    expect(readFileSync(join(root, '.cossack/routes.ts'), 'utf8')).not.toContain('/new/:id');
    expect(invalidateModule).toHaveBeenCalledTimes(2); expect(error).not.toHaveBeenCalled();
    httpServer.emit('close');
    expect(watcher.listenerCount('add')).toBe(0); expect(watcher.listenerCount('unlink')).toBe(0); expect(watcher.listenerCount('change')).toBe(0);
  });
});

describe('functional handlers outside /api', () => {
  it('classifies endpoints by their syntax, in the application and in plugins, without executing them', () => {
    const root = project();
    write(root, 'src/pages/index.ts');
    write(root, 'src/pages/about/index.ts', "import { Cossack } from '@cossackframework/core';\nexport default class About extends Cossack {}");
    write(root, 'src/pages/feed.xml/index.ts', "import { defineApi } from '@cossackframework/framework/api';\nexport const GET = defineApi({ handler: () => new Response('<rss/>') });");
    write(root, 'src/pages/downloads/[file]/index.ts', "throw new Error('never executed');\nexport default async (c: any) => c.text(c.req.param('file'));");
    write(root, 'src/pages/webhooks/crm/index.ts', "import { defineApi } from '@cossackframework/framework/api';\nexport const POST = defineApi({ handler: () => new Response() });");
    write(root, 'src/pages/intro.md', '# Intro');
    write(root, 'src/plugins/crm/plugin.json', JSON.stringify({ name: 'crm', version: '1.0.0' }));
    write(root, 'src/plugins/crm/pages/webhooks/stripe/index.ts', "import { defineApi } from '@cossackframework/framework/api';\nexport const POST = defineApi({ handler: () => new Response(null, { status: 204 }) });");
    const generated = generateRoutes(root, { includeMarkdown: true });
    const kinds = Object.fromEntries(generated.manifest.routes.map(route => [route.name, route.kind]));
    expect(kinds).toEqual({ '/': 'page', '/about': 'page', '/intro': 'page', '/feed.xml': 'api', '/downloads/[file]': 'api', '/webhooks/crm': 'api', '/webhooks/stripe': 'api' });
    expect(generated.manifest.handlers).toEqual([
      '/src/pages/downloads/[file]/index.ts', '/src/pages/feed.xml/index.ts', '/src/pages/webhooks/crm/index.ts', '/src/pages/webhooks/stripe/index.ts',
    ]);
    expect(generated.source).toContain('"/feed.xml": "/feed.xml"');
    expect(generated.source).toContain('"/feed.xml": typeof import("../src/pages/feed.xml/index.ts")');
    expect(generated.source).toContain('"/downloads/[file]": typeof import("../src/pages/downloads/[file]/index.ts")');
    expect(generated.source).toContain('"/webhooks/stripe": typeof import("../src/plugins/crm/pages/webhooks/stripe/index.ts")');
    expect(generated.source).not.toContain('about/index.ts');
  });

  it('follows a module whose exports change shape', () => {
    const root = project();
    const file = write(root, 'src/pages/hook/index.ts', "import { defineApi } from '@cossackframework/framework/api';\nexport const POST = defineApi({ handler: () => new Response() });");
    expect(generateRoutes(root).manifest.routes[0]).toMatchObject({ name: '/hook', kind: 'api' });
    writeFileSync(file, "import { Cossack } from '@cossackframework/core';\nexport default class Hook extends Cossack { POST() { return 'a method, not an export'; } }");
    expect(generateRoutes(root).manifest.routes[0]).toMatchObject({ name: '/hook', kind: 'page' });
    expect(generateRoutes(root).manifest.handlers).toBeUndefined();
  });
});
