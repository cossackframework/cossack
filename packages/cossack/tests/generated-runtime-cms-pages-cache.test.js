import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { builtWorker, clientRoot } from './fixtures/cloudflare-project.js';
import { cleanupRoots, project, vite } from './fixtures/generated-app.js';
import { browserless, contains, lacks } from './fixtures/cms-client.js';
import { liveRomeDBTests, startRomeDBService } from '../../romedb/src/testing.ts';

afterEach(cleanupRoots);

const SETTINGS = 'dashboard/(cms)/settings/index.ts';
const EDITOR = 'dashboard/(cms)/content/[collection]/[id]/index.ts';
const SETUP = { code: 'setup-code-for-tests', siteTitle: 'Held', name: 'Ada', email: 'ada@example.com', password: 'long password', starter: 'on' };
const post = (title, extra = {}) => ({ title, slug: '', excerpt: '', content: [{ _id: 'p', type: 'core/paragraph', data: { text: `${title} body` } }], status: 'published', publishedAt: '', sticky: false, featuredImage: '', categories: [], tags: [], ...extra });

// The local runtime has no Workers Cache. This follows its documented key (path, query and props) and storage rules.
const LOCAL_CACHE = `
type Held = { body: ArrayBuffer; status: number; headers: [string, string][]; tags: string[] };
const answer = ({ body, status, headers }: Held) => new Response(body.slice(0), { status, headers });
const held = new Map<string, Held>();
const counts = { hits: 0, runs: 0, direct: 0, purges: [] as (readonly string[])[] };
export class CmsPages extends cmsPages(app.fetch) {
  async purge(tags: readonly string[]) {
    counts.purges.push(tags);
    for (const [key, entry] of held) if (entry.tags.some(tag => tags.includes(tag))) held.delete(key);
    return { ok: true, message: '' };
  }
}
const local = (open: any) => ({ props }: any) => ({
  async fetch(request: Request) {
    const url = new URL(request.url);
    const key = JSON.stringify([url.pathname + url.search, props]);
    const entry = held.get(key);
    if (entry) { counts.hits++; return answer(entry); }
    counts.runs++;
    const response: Response = await open({ props }).fetch(request);
    const control = response.headers.get('cloudflare-cdn-cache-control') ?? response.headers.get('cache-control') ?? '';
    if (response.headers.has('set-cookie') || /private|no-store/.test(control)) return response;
    const stored = { body: await response.arrayBuffer(), status: response.status, headers: [...response.headers], tags: (response.headers.get('cache-tag') ?? '').split(',') };
    held.set(key, stored);
    return answer(stored);
  },
});
const visit = cmsFetch((request, env, ctx) => { counts.direct++; return app.fetch(request, env, ctx); });
export default {
  async fetch(request: Request, env: any, ctx: any) {
    if (new URL(request.url).pathname === '/test-cache') return Response.json({ ...counts, keys: [...held.keys()] });
    return visit(request, env, { waitUntil: ctx.waitUntil.bind(ctx), exports: { CmsPages: local(ctx.exports.CmsPages) } });
  },
`;

describe.skipIf(!liveRomeDBTests())('Workers Cache in a CMS project', () => {
  it('shares pages between visitors only, and purges them when they change', async () => {
    const root = await project('cloudflare', ['cms']);
    const entry = path.join(root, 'src/index.ts');
    const source = await fs.readFile(entry, 'utf8');
    const changed = source.replace('export const CmsPages = cmsPages(app.fetch);\n', '').replace('export default {\n  fetch: cmsFetch(app.fetch),\n', LOCAL_CACHE);
    expect(changed).not.toContain('fetch: cmsFetch(app.fetch),');
    await fs.writeFile(entry, changed);
    const database = await startRomeDBService();
    try {
      await vite(root, []);
      expect(builtWorker(root).exports.CmsPages).toEqual({ type: 'worker', cache: { enabled: true } });
      const { createTestServer, textBindings } = await import('./fixtures/test-server.js');
      const runtime = createTestServer({ workers: [{ projectDir: root, envOverrides: textBindings({ APP_SECRET: 'generated-cms-test-secret-0123456789abcdef', ROMEDB_URL: database.url, ROMEDB_TOKEN: database.token, CMS_SETUP_CODE: SETUP.code }) }] });
      try {
        const { origin } = new URL((await runtime.listen()).url);
        const routeIds = JSON.parse(await fs.readFile(path.join(clientRoot(root), 'cossack-routes.json'), 'utf8')).filePathToId;
        const web = browserless(origin, routeIds);
        const visitor = () => browserless(origin, routeIds);
        const cache = async () => (await fetch(`${origin}/test-cache`)).json();
        const save = async values => (await web.action(EDITOR, 'save', [values, 'update', 0], { params: { collection: 'posts', id: 'new' }, state: { route: 'posts', id: 'new' } })).id;
        const settings = async document => expect((await web.action(SETTINGS, 'saveAll', [{ document, languages: null, permalinks: null, groups: {} }]))._cossack_return.error).toBe('');

        expect((await visitor().request('/')).status).toBe(503);
        expect((await cache()).keys).toEqual([]);
        expect((await web.post('/auth/setup', SETUP)).headers.get('location')).toBe('/dashboard');
        const id = await save(post('Shared'));
        await vi.waitFor(async () => expect((await cache()).purges.flat()).toContain(`cms:main:e:posts:${id}`), { timeout: 20_000, interval: 200 });

        const admin = await web.page('/posts/shared');
        contains(admin, 'data-cms-taskbar');
        const before = await cache();
        const first = await visitor().request('/posts/shared');
        const second = await fetch(`${origin}/posts/shared`, { headers: { 'accept-language': 'fr', cookie: '_ga=1' } });
        const body = await second.text();
        expect(await first.text()).toBe(body);
        lacks(body, 'data-cms-taskbar');
        expect(second.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300, stale-while-revalidate=60');
        expect(second.headers.has('cloudflare-cdn-cache-control')).toBe(false);
        expect(second.headers.get('x-content-type-options')).toBe('nosniff');
        let now = await cache();
        expect([now.runs - before.runs, now.hits - before.hits, now.direct - before.direct]).toEqual([1, 1, 0]);
        contains(await web.page('/posts/shared'), 'data-cms-taskbar');
        expect(await (await fetch(`${origin}/posts/shared`, { headers: { accept: 'text/markdown' } })).text()).toMatch(/^---|^# /);
        expect(await (await fetch(`${origin}/posts/shared`)).text()).toBe(body);

        for (const page of ['/', '/feed', '/sitemap.xml', '/robots.txt', '/llms.txt', '/posts/shared?format=md', '/category/uncategorized', '/missing']) {
          const { runs, direct } = await cache();
          const [one, two] = [await fetch(origin + page), await fetch(origin + page)];
          expect(await two.text(), page).toBe(await one.text());
          expect(two.headers.get('content-type'), page).toBe(one.headers.get('content-type'));
          now = await cache();
          expect([now.runs - runs, now.direct - direct], page).toEqual([1, 0]);
        }

        await save(post('Locked', { password: 'open sesame' }));
        await save(post('Members', { membersOnly: true }));
        const reader = visitor();
        for (const name of ['locked', 'members']) {
          lacks(await visitor().page(`/posts/${name}`), `${name} body`.replace(/^./, letter => letter.toUpperCase()));
          contains(await web.page(`/posts/${name}`), 'body');
        }
        expect((await reader.post('/posts/locked', { password: 'open sesame' })).headers.get('location')).toBe('/posts/locked');
        contains(await reader.page('/posts/locked'), 'Locked body');
        lacks(await visitor().page('/posts/locked'), 'Locked body');

        const contact = await visitor().page('/contact');
        contains(contact, 'Send us a message');
        const failed = await visitor().post('/api/cms/forms/contact-form', { _page: '/contact', name: 'Secret Name' });
        const result = failed.headers.get('location');
        expect(result).toMatch(/[?&]result=/);
        const shown = await fetch(new URL(result, origin));
        expect(shown.headers.get('cache-control')).toBe('private, no-store');
        contains(await shown.text(), 'Secret Name');
        expect((await cache()).keys.filter(key => /locked|members|result=|dashboard|auth|test-cache/.test(key))).toEqual([]);

        const { rev } = (await (await web.request(`/api/cms/content/posts/${id}`)).json()).item;
        const edited = await web.action(EDITOR, 'save', [post('Shared again', { slug: 'shared' }), 'update', rev ?? 1], { params: { collection: 'posts', id }, state: { route: 'posts', id } });
        expect(edited.error, JSON.stringify(edited.errors)).toBe('');
        await vi.waitFor(async () => contains(await visitor().page('/posts/shared'), 'Shared again'), { timeout: 20_000, interval: 200 });

        await settings({ general: { siteTitle: 'New name' } });
        await vi.waitFor(async () => contains(await visitor().page('/posts/shared'), 'New name'), { timeout: 20_000, interval: 200 });
        expect((await cache()).purges.at(-1)).toEqual(['cms:main']);

        await settings({ general: { maintenance: 'maintenance' } });
        await vi.waitFor(async () => expect((await visitor().request('/posts/shared')).status).toBe(503), { timeout: 20_000, interval: 200 });
        expect((await cache()).keys.filter(key => key.includes('/posts/shared'))).toEqual([]);
        await settings({ general: { maintenance: 'off' } });
        expect((await visitor().request('/posts/shared')).status).toBe(200);
      } finally { await runtime.close(); }
    } finally { await database.stop(); }
  }, 400_000);
});
