import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { defineApi } from '../src/api';
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

@Page()
class Home extends Cossack { render() { return html`<main>home</main>`; } }
@Page()
class NotFound extends Cossack { render() { return html`<h1>app not found</h1>`; } }

registry.pages['/src/pages/index.ts'] = { default: Home };
registry.pages['/src/pages/404/index.ts'] = { default: NotFound };
registry.pages['/src/pages/feed.xml/index.ts'] = { GET: defineApi({ handler: ({ c }) => c.text('<rss/>', 200, { 'content-type': 'application/rss+xml' }) }) };
registry.pages['/src/pages/webhooks/crm/index.ts'] = { POST: defineApi({ handler: async ({ c }) => c.json({ received: await c.req.json() }) }) };
registry.pages['/src/pages/downloads/[file]/index.ts'] = { DELETE: defineApi({ handler: ({ c }) => c.text(`download ${c.req.param('file')}`) }) };
registry.pages['/src/pages/private/report/index.ts'] = { GET: defineApi({ handler: () => { throw Object.assign(new Error('no'), { authorizationCode: 'COSSACK_AUTH_FORBIDDEN' }); } }) };
const { createApp } = await import('../src/router');

describe('endpoints outside /api', () => {
  const app = createApp();

  it('serve their exported methods at the file path', async () => {
    const feed = await app.request('/feed.xml');
    expect(feed.status).toBe(200);
    expect(feed.headers.get('content-type')).toBe('application/rss+xml');
    expect(await feed.text()).toBe('<rss/>');
    const hook = await app.request('/webhooks/crm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 7 }) });
    expect(hook.status).toBe(200);
    expect(await hook.json()).toEqual({ received: { id: 7 } });
    const download = await app.request('/downloads/report.pdf', { method: 'DELETE' });
    expect(await download.text()).toBe('download report.pdf');
  });

  it('answer 405 for another method, and 404 for another path', async () => {
    const other = await app.request('/webhooks/crm', { headers: { accept: 'text/html' } });
    expect([other.status, other.headers.get('allow')]).toEqual([405, 'POST']);
    expect(await other.json()).toEqual({ error: 'Method Not Allowed', code: 'COSSACK_METHOD_NOT_ALLOWED' });
    const page = await app.request('/webhooks/other', { headers: { accept: 'text/html' } });
    expect(page.status).toBe(404);
    expect(await page.text()).toContain('app not found');
  });

  it('answer denials as JSON even to a browser navigation', async () => {
    const denied = await app.request('/private/report', { headers: { accept: 'text/html' } });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('content-type')).toMatch(/application\/json/);
    expect(await denied.json()).toMatchObject({ code: 'COSSACK_AUTH_FORBIDDEN' });
  });

  it('refuse a default class that is not a page', () => {
    registry.pages['/src/pages/legacy/index.ts'] = { default: class NotAComponent {} };
    expect(() => createApp()).toThrow('/src/pages/legacy/index.ts');
  });
});
