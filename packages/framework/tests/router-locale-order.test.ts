import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import { Cossack, Page, __, getSupportedLocales, setRequestLocale } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

const { registry, seen } = vi.hoisted(() => ({
    registry: { pages: {} as Record<string, unknown>, layouts: {}, loadings: {} },
    seen: { supported: [] as string[] },
}));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));
vi.mock('virtual:cossack-lang', () => ({
    supportedLocales: ['en', 'vi'], defaultLocale: 'en',
    loadCatalog: async (locale: string) => ({ en: { hello: 'Hello' }, vi: { hello: 'Xin chào' } } as Record<string, Record<string, string>>)[locale],
}));
vi.mock('virtual:cossack-middlewares', () => ({
    default: [async (c: { req: { path: string } }, next: () => Promise<void>) => {
        seen.supported = getSupportedLocales();
        if (c.req.path === '/vi') setRequestLocale('vi');
        await next();
    }],
}));

@Page({ transport: 'http' })
class Greeting extends Cossack {
    render() { return html`<p>${__('hello' as never)}</p>`; }
}

registry.pages['/src/pages/index.ts'] = { default: Greeting };
registry.pages['/src/pages/vi/index.ts'] = { default: Greeting };
const { createApp } = await import('../src/router');

it('lets a middleware of the project set the language of the request', async () => {
    const app = createApp();
    const translated = await app.request('/vi', {}, {} as any);
    expect(translated.status).toBe(200);
    const page = await translated.text();
    expect(page).toContain('Xin chào');
    expect(page).toMatch(/<html[^>]* lang="vi"/);
    expect([...seen.supported].sort()).toEqual(['en', 'vi']);
    expect(await (await app.request('/', {}, {} as any)).text()).toContain('Hello');
});
