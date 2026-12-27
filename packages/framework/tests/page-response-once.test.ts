// @vitest-environment node
import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cossack, Page } from '@cossackframework/core';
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
registry.pages['/src/pages/index.ts'] = { default: Plain };
registry.pages['/src/pages/moved/index.ts'] = { default: Moved };
registry.pages['/src/pages/broken/index.ts'] = { default: Broken };
const { createApp } = await import('../src/router');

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
