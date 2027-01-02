import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuth } from '../../auth/src';
import { Cossack, CossackService, Inject, Page, RateLimit, Server, Service, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { defineApi } from '../src/api';
import { defineMcp } from '../src/mcp';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, unknown>, layouts: {} as Record<string, unknown>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [async (c: any, next: () => Promise<void>) => {
    c.set('user', c.env?.TEST_USER); await next();
}] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

let disposed = 0;

@Service()
class Greeting extends CossackService {
    @State() text = 'hello from layout';
    onDispose() { disposed++; }
}

@Service()
class Clock extends CossackService {
    now() { return 42; }
}

@Page({ services: [Greeting, Clock] })
class Layout extends Cossack {
    render() { return html`${this.children}`; }
}

const greet = defineApi({
    handler: async ({ c, inject }) => {
        const [greeting, clock] = await Promise.all([inject(Greeting), inject(Clock)]);
        return c.json({ text: greeting.text, now: clock.now(), user: c.get('user')?.id ?? null });
    },
});

@Page({ transport: 'http' })
class PlainPage extends Cossack {
    render() { return html`<p>plain</p>`; }
}

const calls: string[] = [];
@Page({ transport: 'http' })
class FormPage extends Cossack {
    @Inject(Greeting) greeting!: Greeting;
    init() { calls.push('init'); }
    @Server({ authorize: (_input: unknown, { context }: { context: any }) => context.get('user')?.role === 'admin' })
    async post() { calls.push('post'); return this.c.json({ text: this.greeting.text }); }
    async put() { this.redirect('/done'); }
    async patch() { return { ok: true }; }
    render() { return html`<p>form</p>`; }
}

registry.layouts['/src/pages/layout.ts'] = { default: Layout };
// The build refuses a written get(), so add it here.
function oldPage() {
    class Old extends PlainPage {}
    Object.defineProperty(Old.prototype, 'get', { value() {} });
    return Old;
}

const limited = RateLimit({ window: 60_000, max: 1 }, defineApi({ handler: ({ c }) => c.json({ ok: true }) }));
const pages: Record<string, unknown> = {
    '/src/pages/api/greet.ts': { GET: greet },
    '/src/pages/plain/index.ts': { default: PlainPage },
    '/src/pages/form/index.ts': { default: FormPage },
    '/src/pages/api/limited.ts': { GET: limited },
    '/src/pages/api/mcp.ts': { POST: defineMcp({ name: 'test', authorize: true, tools: {} }) },
    '/src/pages/api/login.ts': { POST: createAuth({} as never).createLoginHandler({ validateCredentials: async () => null }) },
};
Object.assign(registry.pages, pages);
const { createApp } = await import('../src/router');

afterEach(() => {
    disposed = 0; calls.length = 0;
    for (const path of Object.keys(registry.pages)) if (!(path in pages)) delete registry.pages[path];
});

describe('endpoints in the router', () => {
    it('give a handler the services of the layouts and the signed-in user', async () => {
        const response = await createApp().request('/api/greet', {}, { TEST_USER: { id: 'u1' } } as any);
        expect(response.status, await response.clone().text()).toBe(200);
        expect(await response.json()).toEqual({ text: 'hello from layout', now: 42, user: 'u1' });
        expect(disposed).toBe(1);
    });

    it('accept every factory, and RateLimit around one', async () => {
        const app = createApp();
        expect((await app.request('/api/limited')).status).toBe(200);
        expect((await app.request('/api/limited')).status).toBe(429);
        expect((await app.request('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
        const ping = { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) };
        expect(await (await app.request('/api/mcp', ping)).json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    });

    it('answer 405 with the other methods, which an MCP client expects for GET', async () => {
        const response = await createApp().request('/api/mcp');
        expect([response.status, response.headers.get('allow')]).toEqual([405, 'POST']);
        expect((await createApp().request('/api/greet', { method: 'HEAD' })).status).toBe(200);
    });

    it.each([
        ['a default function', { default: () => new Response() }, 'exports a function as default'],
        ['a default defineApi', { default: greet }, 'exports a function as default'],
        ['a plain function', { POST: () => new Response() }, 'POST is a plain function'],
        ['RateLimit around a plain function', { GET: RateLimit(() => new Response()) }, 'GET is a plain function'],
        ['a class without render()', { default: class Old extends Cossack { init() { return new Response(); } } }, 'Old has no render()'],
        ['a page with get()', { default: oldPage() }, 'Old.get() is not a lifecycle method'],
    ])('refuse %s and name the file and the replacement', (_name, module, message) => {
        registry.pages['/src/pages/api/old.ts'] = module;
        expect(() => createApp()).toThrow(message);
        expect(() => createApp()).toThrow('/src/pages/api/old.ts');
        expect(() => createApp()).toThrow('defineApi');
    });
});

describe('form posts of a page', () => {
    const post = (method: string, user?: object) => createApp().request('/form', { method }, { TEST_USER: user } as any);

    it('run post() with the services and without init()', async () => {
        const response = await post('POST', { id: 'u2', role: 'admin' });
        expect(await response.json()).toEqual({ text: 'hello from layout' });
        expect(calls).toEqual(['post']);
    });

    it('honour @Server({ authorize })', async () => {
        const response = await post('POST', { id: 'u1', role: 'member' });
        expect([response.status, calls]).toEqual([403, []]);
        expect(await response.json()).toMatchObject({ code: 'COSSACK_AUTH_FORBIDDEN' });
    });

    it('follow this.redirect(), and refuse another result', async () => {
        expect((await post('PUT')).headers.get('location')).toBe('/done');
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect((await post('PATCH')).status).toBe(500);
        expect(JSON.stringify(logged.mock.calls.map(call => call.map(String)))).toContain('must return a Response');
        logged.mockRestore();
    });

    it('does not expose verbs inherited from the framework base class as routes', async () => {
        const proto = Cossack.prototype as any;
        proto.patch = function () { return new Response('framework default'); };
        try {
            const response = await createApp().request('/plain', { method: 'PATCH' }, {} as any);
            expect(response.status).toBe(404);
            expect(await response.text()).not.toContain('framework default');
        } finally {
            delete proto.patch;
        }
    });
});
