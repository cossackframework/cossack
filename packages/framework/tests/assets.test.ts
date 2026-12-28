import { describe, expect, it, vi } from 'vitest';
import { Hono, type MiddlewareHandler } from 'hono';
import { createAssetsMiddleware } from '../src/assets';
import { computeRouteIds, type RouterContext } from '../src/route-ids';

const privatePath = '/src/pages/(private)/users/[id]/index.ts';
const catchAllPath = '/src/pages/(private)/docs/[...slug]/index.ts';
const publicPath = '/src/pages/users/new/index.ts';

function harness() {
  const policies = vi.fn<MiddlewareHandler>(async (c, next) => {
    if (c.req.header('x-role') !== 'admin') return c.text('denied', 403);
    await next();
    c.header('x-policy-param', c.req.param('id') ?? c.req.param('slug') ?? 'none');
  });
  const fetch = vi.fn(async (request: Request) => {
    return new URL(request.url).pathname === '/missing' ? new Response('missing', { status: 404 })
      : new Response('asset-content', { headers: { 'content-type': 'text/html' } });
  });
  const files = [privatePath, catchAllPath, publicPath];
  const ctx: RouterContext = {
    ...computeRouteIds(files, []), pages: Object.fromEntries(files.map(file => [file, {}])), layouts: {},
    getMiddlewares: file => file === privatePath || file === catchAllPath ? [policies] : [],
  };
  const app = new Hono();
  app.use('*', async (c, next) => { await next(); c.header('x-global-policy', 'ran'); });
  app.use('*', createAssetsMiddleware(ctx));
  app.get('/missing', c => c.text('SSR fallback'));
  app.get('/ws/connection', c => c.text('transport handler'));
  app.post('/users/alice', c => c.text('server action'));
  const env = { ASSETS: { fetch } };
  return { app, env, fetch, policies };
}

describe('Worker-first static assets', () => {
  it.each(['/cossack-manifest.json', '/cossack-routes.json', '/cossack-ssg-report.json', '/.vite/manifest.json'])
    ('keeps the build metadata %s from visitors', async path => {
      const { app, env, fetch } = harness();
      app.get(path, c => c.text('SSR fallback', 404));
      const response = await app.request(path, undefined, env);
      expect(response.status).toBe(404);
      expect(fetch).not.toHaveBeenCalled();
    });

  it.each(['websocket', 'WebSocket', 'h2c'])
    ('leaves %s upgrade requests in the transport pipeline without probing ASSETS', async upgrade => {
      const { app, env, fetch, policies } = harness();
      fetch.mockImplementation(async () => { throw new Error('HTTP asset bridge received an upgrade'); });
      const response = await app.request('/ws/connection', {
        headers: { Upgrade: upgrade, Connection: 'Upgrade' },
      }, env);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('transport handler');
      expect(response.headers.get('x-global-policy')).toBe('ran');
      expect(fetch).not.toHaveBeenCalled();
      expect(policies).not.toHaveBeenCalled();
    });

  it.each(['/users/alice', '/users/alice/file.pdf', '/users/alice/index.html', '/users/alice.html', '/docs/one/two'])
    ('applies the owning page policy before returning %s', async path => {
      const { app, env } = harness();
      const response = await app.request(path, undefined, env);
      expect(response.status).toBe(403);
      expect(await response.text()).toBe('denied');
      expect(response.headers.get('x-global-policy')).toBe('ran');
    });

  it('preserves parameters and after-next policy headers for authorized assets', async () => {
    const { app, env } = harness();
    const response = await app.request('/users/alice/photo.png', { headers: { 'x-role': 'admin' } }, env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('asset-content');
    expect(response.headers.get('x-policy-param')).toBe('alice');
    const catchAll = await app.request('/docs/one/two', { headers: { 'x-role': 'admin' } }, env);
    expect(catchAll.headers.get('x-policy-param')).toBe('one/two');
  });

  it('applies the policy of an optional-segment page to its URLs and to files below them', async () => {
    const optional = '/src/pages/posts/[[id]]/index.ts';
    const seen: string[] = [];
    const policy: MiddlewareHandler = async (c, next) => { seen.push(c.req.param('id') ?? 'none'); await next(); };
    const files = [optional, '/src/pages/notes/[[id]].ts', '/src/pages/notes/index.ts'];
    const ctx: RouterContext = {
      ...computeRouteIds(files, []), pages: Object.fromEntries(files.map(file => [file, {}])), layouts: {},
      getMiddlewares: file => file === optional || file === files[1] ? [policy] : [],
    };
    const app = new Hono();
    app.use('*', createAssetsMiddleware(ctx));
    const env = { ASSETS: { fetch: async () => new Response('asset-content') } };
    for (const path of ['/posts', '/posts/42', '/posts/42/photo.png', '/notes', '/notes/7']) {
      expect((await app.request(path, undefined, env)).status).toBe(200);
    }
    expect(seen).toEqual(['none', '42', '42', '7']);
  });

  it('uses the literal page policy ahead of a dynamic sibling', async () => {
    const { app, env, policies } = harness();
    const response = await app.request('/users/new', undefined, env);
    expect(response.status).toBe(200);
    expect(policies).not.toHaveBeenCalled();
  });

  it('redirects known HTML aliases to a canonical guarded request with its query', async () => {
    const { app, env, fetch } = harness();
    const response = await app.request('/users/alice/index.html?view=full', { headers: { 'x-role': 'admin' } }, env);
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe('/users/alice?view=full');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('leaves missing files and mutations in the normal request pipeline', async () => {
    const { app, env, fetch } = harness();
    expect(await (await app.request('/missing', undefined, env)).text()).toBe('SSR fallback');
    fetch.mockClear();
    expect(await (await app.request('/users/alice', { method: 'POST' }, env)).text()).toBe('server action');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('serves public client assets through global middleware and supports HEAD', async () => {
    const { app, env } = harness();
    const response = await app.request('/assets/app.js', { method: 'HEAD' }, env);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
    expect(response.headers.get('x-global-policy')).toBe('ran');
  });

  it('does not delegate encoded path separators to a different asset matcher', async () => {
    const { app, env, fetch } = harness();
    const response = await app.request('/users%2falice/photo.png', undefined, env);
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['http://localhost//evil.com/index.html', 'http://localhost//evil.com.html', 'http://localhost/\\evil.com/index.html', 'http://localhost/docs//evil.com/index.html'])
    ('never redirects %s to a protocol-relative Location under a root catch-all', async url => {
      const fetch = vi.fn(async () => new Response('missing', { status: 404 }));
      const files = ['/src/pages/[...slug]/index.ts'];
      const ctx: RouterContext = {
        ...computeRouteIds(files, []), pages: Object.fromEntries(files.map(file => [file, {}])), layouts: {},
        getMiddlewares: () => [],
      };
      const app = new Hono();
      app.use('*', createAssetsMiddleware(ctx));
      app.get('*', c => c.text('SSR fallback'));
      const response = await app.request(url, undefined, { ASSETS: { fetch } });
      const location = response.headers.get('Location') ?? '';
      expect(location.startsWith('//')).toBe(false);
      expect(location.startsWith('/\\')).toBe(false);
      expect(response.status).not.toBe(308);
    });
});

describe('paths without a file', () => {
  const page = '/src/pages/index.ts';
  function app(immutable: boolean) {
    const files = new Set(['/logo.svg']);
    const fetch = vi.fn(async (request: Request) => files.has(new URL(request.url).pathname)
      ? new Response('file') : new Response(null, { status: 404 }));
    const app = new Hono();
    app.use('*', createAssetsMiddleware({ ...computeRouteIds([page], []), pages: { [page]: {} }, layouts: {} }, { immutable }));
    app.get('*', c => c.text('page'));
    const get = async (path: string) => (await app.request(path, undefined, { ASSETS: { fetch } })).text();
    return { get, fetch, files };
  }

  it('asks the binding once for a page, and each time for a file', async () => {
    const { get, fetch } = app(true);
    for (const path of ['/', '/?tab=2', '/']) expect(await get(path)).toBe('page');
    expect(fetch).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 2; i++) expect(await get('/logo.svg')).toBe('file');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('asks again after a minute, and drops the oldest path when there are too many', async () => {
    vi.useFakeTimers();
    try {
      const { get, fetch, files } = app(true);
      await get('/late.txt');
      files.add('/late.txt');
      expect(await get('/late.txt')).toBe('page');
      vi.advanceTimersByTime(60_000);
      expect(await get('/late.txt')).toBe('file');
      await get('/first');
      for (let i = 0; i < 2000; i++) await get(`/p/${i}`);
      fetch.mockClear();
      await get('/p/1999');
      expect(fetch).not.toHaveBeenCalled();
      await get('/first');
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('asks each time where files can change', async () => {
    const { get, fetch, files } = app(false);
    expect(await get('/new.txt')).toBe('page');
    files.add('/new.txt');
    expect(await get('/new.txt')).toBe('file');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
