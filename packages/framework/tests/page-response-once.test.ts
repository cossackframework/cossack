// @vitest-environment node
import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, unknown>, layouts: {} as Record<string, unknown>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

@Page()
class Plain extends Cossack {
  async init() { this.c.header('X-From-Init', 'yes'); }
  render() { return html`<p>page</p>`; }
}
@Page()
class Moved extends Cossack {
  async init() { this.c.redirect('/target'); }
  render() { return html`<p>page</p>`; }
}
@Page()
class Broken extends Cossack {
  async onCleanup() { throw new Error('cleanup'); }
  render() { return html`<p>page</p>`; }
}
@Page()
class Calls extends Cossack {
  @State() count = 1;
  @Server() async add(by: number) { this.c.header('Set-Cookie', 'seen=1'); this.count += by; return 'added'; }
  @Server() async file() { this.c.header('Set-Cookie', 'seen=1'); return new Response('raw', { headers: { 'X-Raw': 'yes' } }); }
  render() { return html`<p>${this.count}</p>`; }
}
registry.pages['/src/pages/calls/index.ts'] = { default: Calls };
registry.pages['/src/pages/index.ts'] = { default: Plain };
registry.pages['/src/pages/moved/index.ts'] = { default: Moved };
registry.pages['/src/pages/broken/index.ts'] = { default: Broken };
const { createApp } = await import('../src/router');
const { computeRouteIds } = await import('../src/route-ids');

const assets = { ASSETS: { fetch: async (asset: Request) => new URL(asset.url).pathname === '/cossack-manifest.json'
  ? Response.json({ 'src/client/entry-client.ts': { file: 'assets/entry.abc12345.js' } }) : new Response(null, { status: 404 }) } };
const load = (path: string) => createApp({}).request(path, { headers: { accept: 'text/html' } }, assets);

afterEach(() => vi.restoreAllMocks());

describe('the response of a page', () => {
  it('is built once, so its HTML does not go through a stream', async () => {
    const bodies: unknown[] = [];
    const Native = globalThis.Response;
    vi.stubGlobal('Response', class extends Native {
      constructor(body?: BodyInit | null, init?: ResponseInit) { super(body, init); if (body) bodies.push(body); }
    });
    try {
      const response = await load('/');
      expect(await response.text()).toContain('<p>page</p>');
      expect(response.headers.get('X-From-Init')).toBe('yes');
      expect(response.headers.get('X-Cossack-Request-Id')).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
    expect(bodies.filter(body => typeof body !== 'string')).toEqual([]);
    expect(bodies.filter(body => String(body).includes('<p>page</p>'))).toHaveLength(1);
  });

  it('is a redirect when init() redirects without returning it', async () => {
    const response = await load('/moved');
    expect([response.status, response.headers.get('Location')]).toEqual([302, '/target']);
  });

  it('has the request ID that a cleanup failure logs', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = (await load('/broken')).headers.get('X-Cossack-Request-Id');
    const failure = logged.mock.calls.map(call => call[0]).find(entry => entry?.code === 'COSSACK_COMPONENT_CLEANUP_FAILED');
    expect(failure).toMatchObject({ requestId: id });
  });
});

describe('the response of a server method', () => {
  const id = '8e2333bd-8e2b-4ebf-9c5d-3f3a41428162';
  const call = (action: string, payload: unknown[], length = true) => {
    const route = [...computeRouteIds(Object.keys(registry.pages), []).routeIdMap].find(([, path]) => path === '/src/pages/calls/index.ts')![0];
    const body = JSON.stringify({ componentRouteId: route, pageRouteId: route, target: 'root', action, state: {}, payload, pageParams: {} });
    return createApp({}).request('/crpc', { method: 'POST', body, headers: { Origin: 'http://localhost', 'Content-Type': 'application/json',
      'X-Cossack-Request-Id': id, ...(length ? { 'Content-Length': String(body.length) } : {}) } }, assets);
  };

  it.each([true, false])('is built once and keeps its headers (declared length: %s)', async length => {
    const bodies: unknown[] = [];
    const Native = globalThis.Response;
    vi.stubGlobal('Response', class extends Native {
      constructor(body?: BodyInit | null, init?: ResponseInit) { super(body, init); if (body) bodies.push(body); }
    });
    let response: Response;
    try { response = await call('add', [2], length); } finally { vi.unstubAllGlobals(); }
    expect(await response.json()).toEqual({ count: 3, _cossack_return: 'added' });
    expect(response.headers.get('X-Cossack-Request-Id')).toBe(id);
    expect(response.headers.getSetCookie()).toEqual(['seen=1']);
    expect(bodies.filter(body => typeof body !== 'string')).toEqual([]);
  });

  it('keeps the prepared headers when the method returns its own Response', async () => {
    const response = await call('file', []);
    expect(await response.text()).toBe('raw');
    expect(response.headers.get('X-Raw')).toBe('yes');
    expect(response.headers.get('X-Cossack-Request-Id')).toBe(id);
    expect(response.headers.getSetCookie()).toEqual(['seen=1']);
  });
});
