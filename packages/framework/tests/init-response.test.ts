import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import { Cossack, Page, Server } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { computeRouteIds } from '../src/route-ids';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

const ran: string[] = [];
const page = (name: string, init: (page: Cossack & { c: any }) => unknown, hook: 'init' | 'get' = 'init') => {
    @Page({ transport: 'http' })
    class Target extends Cossack {
        @Server() read() { ran.push('read'); return 1; }
        render() { ran.push('render'); return html`secret`; }
    }
    Object.defineProperty(Target.prototype, hook, { value(this: any) { ran.push(name); return init(this); }, writable: true, configurable: true });
    registry.pages[`/src/pages/${name}/index.ts`] = { default: Target };
};
page('plain', self => { self.redirect('/login'); });
page('returned', self => self.redirect('/login', 303));
page('context', self => { self.c.redirect('/login'); });
page('response', () => new Response('gone', { status: 410 }));
page('guard', self => { self.redirect('/login'); }, 'get');
page('open', () => ({ ignored: true }));
page('admin/users', () => undefined);
class AdminLayout extends Cossack {
    async init() { this.redirect('/login'); }
    render() { return html`${this.children}`; }
}
registry.layouts['/src/pages/admin/layout.ts'] = { default: AdminLayout };
const ids = computeRouteIds(Object.keys(registry.pages), Object.keys(registry.layouts)).routePathToIdMap;
const { createApp } = await import('../src/router');
const app = createApp();
const open = (path: string) => { ran.length = 0; return app.request(path, { headers: { accept: 'text/html' } }, {} as any); };

it.each([['/plain', 302], ['/returned', 303], ['/context', 302], ['/guard', 302]])('%s redirects and renders nothing', async (path, status) => {
    const response = await open(path);
    expect({ status: response.status, location: response.headers.get('Location'), body: await response.text() }).toEqual({ status, location: '/login', body: '' });
    expect(ran).not.toContain('render');
});
it('sends another response as it is', async () => {
    const response = await open('/response');
    expect({ status: response.status, body: await response.text() }).toEqual({ status: 410, body: 'gone' });
});
it('stops before the page when the layout redirects', async () => {
    expect((await open('/admin/users')).headers.get('Location')).toBe('/login');
    expect(ran).toEqual([]);
});
it('renders the page when init() returns other data', async () => {
    const response = await open('/open');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('secret');
});
it('does not run a method when get() redirects', async () => {
    ran.length = 0;
    const response = await app.request('/crpc', { method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ componentRouteId: ids.get('/src/pages/guard/index.ts'), action: 'read', state: {}, payload: [] }) }, {} as any);
    expect(await response.json()).toEqual({ _cossack_redirect: '/login' });
    expect(ran).toEqual(['guard']);
});
