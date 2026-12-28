import 'reflect-metadata';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, unknown>, layouts: {}, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [async (c: any, next: any) => {
    await next();
    if (c.req.query('policy')) c.header('Content-Security-Policy', c.req.query('policy'));
    if (c.req.query('frame')) c.header('X-Frame-Options', c.req.query('frame'));
}] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

@Page({ transport: 'http' })
class Home extends Cossack {
    render() { return html`<p>home</p>`; }
}
registry.pages['/src/pages/index.ts'] = { default: Home };
const { createApp } = await import('../src/router');
const { documentHeaders } = await import('../src/document-headers');
const get = (path: string, accept = 'text/html') => createApp().request(path, { headers: { accept } }, {} as any);

it('sends security headers with a page', async () => {
    const { headers } = await get('/');
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('x-frame-options')).toBe('SAMEORIGIN');
});

it('keeps the headers of the application', async () => {
    expect((await get('/?frame=DENY')).headers.get('x-frame-options')).toBe('DENY');
    expect((await get('/?policy=frame-ancestors+*')).headers.get('x-frame-options')).toBeNull();
    expect((await get('/?policy=object-src+none')).headers.get('x-frame-options')).toBe('SAMEORIGIN');
});

it('adds them to a response with read-only headers', async () => {
    const app = new Hono();
    app.use('*', documentHeaders);
    app.get('/', () => fetch('data:text/html,<p>proxied</p>'));
    const response = await app.request('/');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(await response.text()).toBe('<p>proxied</p>');
});

it('answers an unknown address with a page for browsers and with text for other clients', async () => {
    const page = await get('/missing');
    expect(page.status).toBe(404);
    const markup = await page.text();
    expect(markup).toContain('<title>Page not found</title>');
    expect(markup).toContain('<a href="/">');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await get('/missing', '*/*');
    expect([text.status, await text.text()]).toEqual([404, '404 Not Found']);
    expect(text.headers.get('x-frame-options')).toBeNull();
});
