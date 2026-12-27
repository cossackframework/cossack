// @vitest-environment node
import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry, layout } = vi.hoisted(() => ({
  registry: { pages: {} as Record<string, unknown>, layouts: {} as Record<string, unknown>, loadings: {} },
  layout: { status: 0 },
}));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

const boundaryPage = (name: string) => {
  @Page({ transport: 'http' })
  class Boundary extends Cossack {
    render() { return html`<h1>${name}</h1><p data-told>${`${this.boundary?.type}|${this.boundary?.status}|${this.boundary?.requestId}`}</p>`; }
  }
  return { default: Boundary };
};
const failingPage = (create: () => unknown, stage: 'init' | 'render' = 'init') => {
  @Page({ transport: 'http' })
  class Failing extends Cossack {
    async init() { if (stage === 'init') throw create(); }
    render() { if (stage === 'render') throw create(); return html`<p>page</p>`; }
  }
  return { default: Failing };
};
@Page({ transport: 'http' })
class GuardedLayout extends Cossack {
  async init() { if (layout.status) throw new HTTPException(layout.status as 403, { message: 'Layout refused' }); }
  render() { return html`<section>${this.children}</section>`; }
}

const status = (code: number, message = 'Reason') => () => new HTTPException(code as 404, { message });
Object.assign(registry.pages, {
  '/src/pages/404/index.ts': boundaryPage('Root 404'),
  '/src/pages/error/index.ts': boundaryPage('Root error'),
  '/src/pages/docs/404/index.ts': boundaryPage('Docs 404'),
  '/src/pages/docs/[slug]/index.ts': failingPage(status(404)),
  '/src/pages/item/index.ts': failingPage(status(404)),
  '/src/pages/rendered/index.ts': failingPage(status(404), 'render'),
  '/src/pages/gone/index.ts': failingPage(status(410)),
  '/src/pages/unavailable/index.ts': failingPage(status(503)),
  '/src/pages/own/index.ts': failingPage(() => new HTTPException(409, { res: new Response('own body', { status: 409, headers: { 'X-Own': 'yes' } }) })),
  '/src/pages/broken/index.ts': failingPage(() => new Error('PRIVATE')),
  '/src/pages/loop/index.ts': failingPage(status(404)),
  '/src/pages/loop/404/index.ts': failingPage(status(404, 'Missing twice')),
  '/src/pages/area/index.ts': failingPage(() => new Error('PRIVATE')),
  '/src/pages/area/error/index.ts': boundaryPage('Area error'),
});
registry.layouts['/src/pages/area/layout.ts'] = { default: GuardedLayout };
const { createApp } = await import('../src/router');

const assets = { ASSETS: { fetch: async (asset: Request) => new URL(asset.url).pathname === '/cossack-manifest.json'
  ? Response.json({ 'src/client/entry-client.ts': { file: 'assets/entry.abc12345.js' } }) : new Response(null, { status: 404 }) } };
const browser = { accept: 'text/html,application/xhtml+xml' };
const failures: unknown[] = [];
const request = (path: string, headers: Record<string, string> = browser) =>
  createApp({ onServerFailure: (_failure, error) => { failures.push(error); } }).request(path, { headers }, assets);

beforeEach(() => { vi.stubEnv('DEV', false); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { failures.length = 0; layout.status = 0; vi.restoreAllMocks(); vi.unstubAllEnvs(); createApp(); });

describe('an HTTPException from a page', () => {
  it.each([
    ['/item', 404, 'Root 404', '404'],
    ['/docs/unknown', 404, 'Docs 404', '404'],
    ['/rendered', 404, 'Root 404', '404'],
    ['/gone', 410, 'Root error', 'error'],
    ['/unavailable', 503, 'Root error', 'error'],
  ])('%s answers %i with the page "%s" and logs no failure', async (path, code, heading, type) => {
    // Client navigation sends `*/*`.
    for (const headers of [browser, { accept: '*/*' }]) {
      const response = await request(path, headers);
      expect(response.status).toBe(code);
      expect(response.headers.get('content-type')).toMatch(/text\/html/);
      const markup = await response.text();
      expect(markup).toContain(heading);
      expect(markup).toContain(`${type}|${code}|${response.headers.get('X-Cossack-Request-Id')}`);
    }
    expect(failures).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('keeps the response that the exception carries', async () => {
    const response = await request('/own');
    expect(response.status).toBe(409);
    expect(response.headers.get('X-Own')).toBe('yes');
    expect(await response.text()).toBe('own body');
  });

  it('answers a JSON client with the exception itself', async () => {
    const response = await request('/item', { accept: 'application/json' });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Reason');
  });

  it('answers with the exception when the 404 page throws one too', async () => {
    const response = await request('/loop');
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('Missing twice');
  });

  it('keeps the status of a layout that also wraps the error page', async () => {
    layout.status = 403;
    const response = await request('/area');
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('Layout refused');
  });

  it('leaves other errors at status 500', async () => {
    const response = await request('/broken');
    expect(response.status).toBe(500);
    expect(await response.text()).toContain('Root error');
    expect(failures).toHaveLength(1);
  });
});
