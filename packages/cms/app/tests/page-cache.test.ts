import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setRequestContextGetter } from '@cossackframework/core/internal';
import type { CachePurgeEvent, CmsHost } from '@cossackframework/cms/server';

const workers = vi.hoisted(() => ({
    exports: {} as Record<string, any>,
    WorkerEntrypoint: class { constructor(public ctx: any, public env: unknown) {} },
    DurableObject: class {},
    env: {},
}));
vi.mock('cloudflare:workers', () => workers);

const sites = vi.hoisted(() => ({ found: {} as Record<string, unknown>, purger: undefined as undefined | (() => any) }));
vi.mock('../src/cms/index', () => ({
    setPluginRunner() {},
    setPagesPurger(purger: () => unknown) { sites.purger = purger; },
    networkFor: () => ({ async resolve(host: string) { if (!(host in sites.found)) throw new Error('database is down'); return sites.found[host]; } }),
}));

const { cmsFetch, cmsPages } = await import('../src/cms/worker');
const { cacheHeaders } = await import('../src/cms/cache');
const { isPageRequest } = await import('../src/cms/page-cache');

const cms = { settings: { get: async () => 'auto' }, purge: { shared: false, tag: { site: () => 'cms:main' } } } as unknown as CmsHost;
const context = new AsyncLocalStorage<object>();

/** Follows the documented rules of Workers Cache: the key is the path, the query and the props. */
class WorkersCache {
    readonly entries = new Map<string, { response: Response; tags: string[] }>();
    readonly purges: string[][] = [];
    refuse = false;
    runs = 0;

    constructor(private readonly Entrypoint: new (ctx: any, env: unknown) => { fetch(request: Request): Promise<Response>; purge(tags: readonly string[]): Promise<unknown> }) {}

    get export() {
        const open = (props?: unknown) => new this.Entrypoint({ props, waitUntil() {}, cache: { purge: async ({ tags }: { tags: string[] }) => {
            this.purges.push(tags);
            if (this.refuse) return { success: false, errors: [{ code: 1, message: 'Too many purges.' }] };
            for (const [key, entry] of this.entries) if (entry.tags.some(tag => tags.includes(tag))) this.entries.delete(key);
            return { success: true, errors: [] };
        } } }, {});
        return Object.assign(({ props }: { props: unknown }) => ({ fetch: (request: Request) => this.#fetch(request, props, open(props)) }), { purge: (tags: string[]) => open().purge(tags) });
    }

    async #fetch(request: Request, props: unknown, page: { fetch(request: Request): Promise<Response> }): Promise<Response> {
        const url = new URL(request.url);
        const key = JSON.stringify([url.pathname + url.search, props]);
        const marked = (response: Response, status: string) => { const copy = new Response(response.body, response); copy.headers.set('cf-cache-status', status); if (status === 'HIT') copy.headers.set('age', '9'); return copy; };
        const held = this.entries.get(key);
        if (held) return marked(held.response.clone(), 'HIT');
        this.runs++;
        const response = await page.fetch(request);
        const control = response.headers.get('cloudflare-cdn-cache-control') ?? response.headers.get('cache-control') ?? 'public';
        if (response.headers.has('set-cookie') || /private|no-store/.test(control)) return marked(response, 'BYPASS');
        const stored = new Response(await response.text(), response);
        this.entries.set(key, { response: stored, tags: (stored.headers.get('cache-tag') ?? '').split(',') });
        return marked(stored.clone(), 'MISS');
    }
}

let cache: WorkersCache;
let extra: (request: Request) => ResponseInit | undefined;
const served: Request[] = [];
const serve = (request: Request, _env: unknown, ctx: object) => context.run({ executionCtx: ctx }, async () => {
    served.push(request);
    const changed = extra(request);
    const headers = new Headers({ ...await cacheHeaders(cms, []), vary: 'Accept', 'x-cossack-request-id': crypto.randomUUID() });
    for (const [name, value] of new Headers(changed?.headers)) value === 'none' ? headers.delete(name) : headers.set(name, value);
    const { method, url } = request;
    return new Response(method === 'HEAD' ? null : JSON.stringify({ url, headers: [...request.headers] }), { status: changed?.status ?? 200, headers });
});
const site = (id: string, host: string | null = null) => ({ kind: 'site', site: { id, name: id, database: id, status: 'active', host } });
const get = (url: string, init: RequestInit = {}, options = {}) => cmsFetch(serve as never, options)(new Request(url, init), {}, { exports: workers.exports, waitUntil() {} });

beforeEach(() => {
    vi.stubEnv('DEV', false);
    setRequestContextGetter(() => context.getStore() as never);
    cache = new WorkersCache(cmsPages(serve as never) as never);
    workers.exports = { CmsPages: cache.export };
    sites.found = { 'a.test': site('main'), 'b.test': site('shop', 'b.test') };
    extra = () => undefined;
    served.length = 0;
});
afterEach(() => { vi.unstubAllEnvs(); setRequestContextGetter(null); });

describe('page views through Workers Cache', () => {
    it('answers the second view from the cache, with the headers that the application sends', async () => {
        const first = await get('https://a.test/posts/hello');
        const second = await get('https://a.test/posts/hello', { headers: { cookie: '_ga=GA1.1; __cf_bm=x', 'accept-language': 'fr' } });
        expect(await second.text()).toBe(await first.text());
        expect(served).toHaveLength(1);
        expect(second.headers.get('cf-cache-status')).toBe('HIT');
        for (const response of [first, second]) {
            expect(response.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300, stale-while-revalidate=60');
            expect(response.headers.has('cloudflare-cdn-cache-control')).toBe(false);
            expect(response.headers.has('age')).toBe(false);
        }
        expect(first.headers.has('x-cossack-request-id')).toBe(true);
        expect(second.headers.has('x-cossack-request-id')).toBe(false);
    });

    it('stores a page for a day and answers with the old page during a refresh', async () => {
        await get('https://a.test/');
        const [{ response, tags }] = [...cache.entries.values()] as [{ response: Response; tags: string[] }];
        expect(response.headers.get('cloudflare-cdn-cache-control')).toBe('public, max-age=86400, stale-while-revalidate=60, stale-if-error=3600');
        expect(tags).toEqual(['cms:main', 'cms:main:p:-']);
    });

    it('gives the application the normal headers outside the cached entrypoint', async () => {
        const response = await get('https://a.test/', { headers: { cookie: 'session=1' } });
        expect(response.headers.has('cloudflare-cdn-cache-control')).toBe(false);
        expect(cache.runs).toBe(0);
    });

    it('never shares a page between hosts, protocols, sites or queries', async () => {
        const urls = ['https://a.test/about', 'https://b.test/about', 'http://a.test/about', 'https://a.test/about?page=2'];
        for (const url of [...urls, ...urls]) expect((await (await get(url)).json()).url).toBe(url);
        expect(cache.runs).toBe(4);
        sites.found['b.test'] = site('other', 'b.test');
        await get('https://b.test/about');
        expect(cache.runs).toBe(5);
    });

    it('hides from the page what the cache key does not contain', async () => {
        await get('https://a.test/about', { headers: { cookie: '_ga=1', 'accept-language': 'fr', accept: 'text/html;q=0.9,*/*', 'cf-ipcountry': 'FR', 'x-forwarded-host': 'evil.test', 'if-none-match': '"1"', 'user-agent': 'Googlebot', referer: 'https://ref.test/' } });
        expect(Object.fromEntries(served[0]!.headers)).toEqual({ accept: 'text/html', 'user-agent': 'Googlebot', referer: 'https://ref.test/' });
    });

    it.each([
        ['a private page', { headers: { 'cache-control': 'private, no-store' } }],
        ['a page that sets a cookie', { headers: { 'set-cookie': 'flash=1' } }],
        ['a page with a CSP nonce', { headers: { 'content-security-policy': "script-src 'nonce-abc'" } }],
        ['a page that varies on something else', { headers: { vary: 'Accept, Cookie' } }],
        ['a response without the headers of the CMS', { headers: { 'cache-control': 'none', 'cache-tag': 'none', 'cloudflare-cdn-cache-control': 'none' } }],
        ['a redirect', { status: 301 }],
        ['the maintenance page', { status: 503 }],
    ])('does not store %s', async (_name, init) => {
        extra = () => init;
        await get('https://a.test/about');
        await get('https://a.test/about');
        expect(served).toHaveLength(2);
        expect(cache.entries.size).toBe(0);
    });

    it('gives the original request to the application when the site is not served or the lookup fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        sites.found['old.test'] = { kind: 'archived', site: { id: 'old' } };
        sites.found['www.test'] = { kind: 'redirect', host: 'a.test', site: 'main' };
        sites.found['none.test'] = { kind: 'missing' };
        for (const host of ['old.test', 'www.test', 'none.test', 'down.test']) await get(`https://${host}/`, { headers: { 'accept-language': 'fr' } });
        expect(served.map(request => request.headers.get('accept-language'))).toEqual(['fr', 'fr', 'fr', 'fr']);
        expect(cache.runs).toBe(0);
    });

    it('works without the entrypoint, in development, and when the entrypoint fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const headers = { 'accept-language': 'fr' };
        workers.exports = { CmsPages: () => ({ fetch: async () => { throw new Error('limit'); } }) };
        expect((await get('https://a.test/', { headers })).status).toBe(200);
        workers.exports = {};
        expect((await get('https://a.test/', { headers })).status).toBe(200);
        expect((await cmsFetch(serve as never)(new Request('https://a.test/', { headers }), {}, undefined)).status).toBe(200);
        workers.exports = { CmsPages: cache.export };
        vi.stubEnv('DEV', true);
        await get('https://a.test/', { headers });
        expect(served.map(request => request.headers.get('accept-language'))).toEqual(['fr', 'fr', 'fr', 'fr']);
        expect(cache.runs).toBe(0);
    });
});

describe('the requests that the cache can answer', () => {
    const reserved = new Set(['api', 'auth', 'dashboard', 'feed', 'media', 'preview', 'search', 'author', 'indexnow', 'sitemaps', 'sitemap.xml', 'robots.txt', 'pricing']);
    const asks = (path: string, headers: Record<string, string> = {}, options = {}, method = 'GET') => isPageRequest(new Request(`https://a.test${path}`, { method, headers }), reserved, options);

    it('takes the pages and the text files of the site', () => {
        for (const path of ['/', '/about', '/posts/hello?page=2', '/fr/a-propos', '/author/ada', '/feed', '/sitemap.xml', '/sitemaps/posts-1.xml', '/robots.txt', '/llms.txt', '/manifest.webmanifest', '/about?format=md', '/about?utm_source=x']) expect(asks(path), path).toBe(true);
        expect(asks('/about', {}, {}, 'HEAD')).toBe(true);
    });

    it('leaves every other path to the application', () => {
        for (const path of ['/dashboard', '/auth/login', '/api/cms/entries', '/media/1/a.png', '/preview/posts/1', '/search?q=a', '/indexnow', '/pricing', '/crpc', '/upload', '/sse/x', '/ws/x', '/.well-known/cossack-site', '/_cossack/x', '/logo.svg', '/favicon.ico']) expect(asks(path), path).toBe(false);
        expect(asks('/about', {}, {}, 'POST')).toBe(false);
    });

    it('leaves editing, previews, form results and passwords to the application', () => {
        for (const query of ['edit', 'edit=1', 'token=x', 'form=contact&result=r1', 'comment=pending', 'password=wrong']) expect(asks(`/about?${query}`), query).toBe(false);
    });

    it('leaves a request with a credential or an unknown cookie to the application', () => {
        for (const headers of [{ authorization: 'Bearer x' }, { 'cf-access-jwt-assertion': 'x' }, { upgrade: 'websocket' }] as Record<string, string>[]) expect(asks('/about', headers)).toBe(false);
        for (const cookie of ['session=1', 'cms_unlock_1=x', 'cossack_locale=fr', 'cossack_flash=x', 'CF_Authorization=x', '_ga=1; session=1', 'consent', '_gaffe=1']) expect(asks('/about', { cookie }), cookie).toBe(false);
        for (const cookie of ['_ga=1; _ga_ABC=2; _gid=3', '__cf_bm=x; cf_clearance=y', '_fbp=1', ' ; ']) expect(asks('/about', { cookie }), cookie).toBe(true);
    });

    it('leaves Markdown and JSON that `Accept` selects to the application', () => {
        expect(asks('/about', { accept: 'text/markdown' })).toBe(false);
        expect(asks('/about?format=xml', { accept: 'text/markdown' })).toBe(false);
        expect(asks('/about', { accept: 'application/json' })).toBe(false);
        expect(asks('/about?format=md', { accept: 'text/markdown' })).toBe(true);
        expect(asks('/about', { accept: 'text/html,application/json,*/*' })).toBe(true);
    });

    it('takes the options of the project', () => {
        expect(asks('/about', { cookie: 'consent=1' }, { ignoreCookies: ['consent'] })).toBe(true);
        expect(asks('/about', { cookie: 'consent=1; session=1' }, { ignoreCookies: ['consent'] })).toBe(false);
        expect(asks('/about', {}, { skip: (request: Request) => request.url.endsWith('/about') })).toBe(false);
    });
});

describe('the purger of Workers Cache', () => {
    const state = new Map<string, unknown>();
    const store = {
        getMany: async (keys: string[]) => keys.map(key => state.get(key)),
        set: async (key: string, value: unknown) => { state.set(key, value); },
        setMany: async (entries: { key: string; value: unknown }[]) => { for (const { key, value } of entries) value === undefined ? state.delete(key) : state.set(key, value); },
    };
    const purge = (event: Partial<CachePurgeEvent>) => sites.purger!().purge({ eventId: 'e', topic: 'cache.purge', at: Date.now(), site: 'main', reason: 'test', tags: [], urls: [], ...event }, { cache: store, signal: new AbortController().signal });
    beforeEach(() => state.clear());

    it('removes the pages with the tag, and the page of an address', async () => {
        for (const path of ['/about', '/posts/hello', '/posts/hello?format=md', '/posts/other']) await get(`https://a.test${path}`);
        await purge({ urls: ['https://a.test/posts/hello'] });
        expect([...cache.entries.keys()].map(key => JSON.parse(key)[0])).toEqual(['/about', '/posts/other']);
        await purge({ tags: ['cms:main'] });
        expect(cache.entries.size).toBe(0);
        expect(cache.purges).toEqual([['cms:main:p:-posts-hello'], ['cms:main']]);
    });

    it('replaces the waiting purges with one purge of the site after a refusal', async () => {
        cache.refuse = true;
        const waiting = [1, 2, 3].map(index => ({ at: Date.now(), tags: [`cms:main:e:posts:${index}`] }));
        await expect(purge(waiting[0]!)).rejects.toMatchObject({ name: 'PurgeError', retry: true, message: 'Too many purges.' });
        cache.refuse = false;
        cache.purges.length = 0;
        for (const event of waiting) await purge(event);
        expect(cache.purges).toEqual([['cms:main']]);
        await purge({ at: Date.now() + 1, tags: ['cms:main:e:posts:4'] });
        expect(cache.purges.at(-1)).toEqual(['cms:main:e:posts:4']);
    });

    it('is absent without the entrypoint and in development', () => {
        expect(sites.purger!()).toMatchObject({ name: 'workers-cache', internal: true });
        vi.stubEnv('DEV', true);
        expect(sites.purger!()).toBeNull();
        vi.stubEnv('DEV', false);
        workers.exports = {};
        expect(sites.purger!()).toBeNull();
    });
});
