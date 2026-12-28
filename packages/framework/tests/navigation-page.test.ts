import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { Cossack, Page, State } from '@cossackframework/core';
import { __parseWire } from '@cossackframework/core/internal';
import { html } from '@cossackframework/renderer';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, unknown>, layouts: {}, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

@Page()
class PostPage extends Cossack {
    @State() published = new Date(0);
    render() { return html`<h1>Post</h1>`; }
}

@Page({ hydrate: false })
class LegalPage extends Cossack {
    @State() secret = 'state-value';
    render() { return html`<h1>Legal</h1><a href="/post">Post</a>`; }
}

registry.pages['/src/pages/post/index.ts'] = { default: PostPage };
registry.pages['/src/pages/legal/index.ts'] = { default: LegalPage };
const { createApp } = await import('../src/router');
const navigation = { headers: { 'X-Cossack-Navigation': '1' } };

describe('page responses', () => {
    it('answers a page change with the state only', async () => {
        const response = await createApp().request('/post', navigation, {} as any);
        expect(response.headers.get('content-type')).toBe('application/vnd.cossack.page+json');
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const text = await response.text();
        expect(text).not.toContain('<h1>');
        const page = __parseWire(text);
        expect(page.state).toMatchObject({ componentPath: '/src/pages/post/index.ts', pathname: '/post' });
        expect(JSON.stringify(page.state)).toContain('1970-01-01T00:00:00.000Z');

        const document = await createApp().request('/post', {}, {} as any);
        expect(await document.text()).toContain('id="cossack-state"');
    });

    it.each([{}, navigation])('sends a page with hydrate: false without the client entry and the state', async init => {
        const response = await createApp().request('/legal', init, {} as any);
        const markup = await response.text();
        expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(markup).toContain('<h1>Legal</h1>');
        expect(markup).not.toMatch(/entry-client|cossack-state|state-value|modulepreload/);
    });

    it.each(['sse', 'websocket'] as const)('rejects hydrate: false with the %s transport', transport => {
        expect(() => Page({ hydrate: false, transport })(class extends Cossack { render() { return html``; } })).toThrow(/no JavaScript/);
    });
});
