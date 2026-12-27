import 'reflect-metadata';
import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { cookie, getRequestContext } from '@cossackframework/core';
import { __resetRequestContextForTests } from '@cossackframework/core/internal';
import { createRequestContextMiddleware } from '../src/middlewares/request-context';
import { runWithContext, ensureRequestContextAlsWired } from '../src/request-context-als';

function makeApp() {
    const app = new Hono();
    app.use('*', createRequestContextMiddleware());

    app.use('*', async (c, next) => {
        c.header('X-Seen-Theme', cookie().get('theme') ?? 'none');
        await next();
    });

    app.get('/cookie/get', async (c) => {
        const theme = cookie().get('theme') ?? 'default';
        return c.json({ theme });
    });

    app.post('/cookie/set', async (c) => {
        cookie().set('theme', 'dark', { maxAge: 3600, httpOnly: true, path: '/' });
        return c.json({ ok: true });
    });

    app.post('/cookie/delete', async (c) => {
        cookie().delete('theme');
        return c.json({ ok: true });
    });

    return app;
}

describe('request-context + cookie() — scope errors', () => {
    beforeEach(() => __resetRequestContextForTests());

    it('getRequestContext() returns undefined outside a scope', () => {
        expect(getRequestContext()).toBeUndefined();
    });

    it('cookie() throws a clear [Cossack] error outside a scope', () => {
        expect(() => cookie()).toThrow(/\[Cossack\] No request context in scope/);
    });

    it('cookie() resolves inside a runWithContext scope', async () => {
        ensureRequestContextAlsWired();
        const fakeReq = new Request('https://test/');
        const fakeC = {
            req: { raw: fakeReq, header: (n: string) => fakeReq.headers.get(n), url: 'https://test/' },
            header: () => {},
            res: { headers: new Headers() },
        } as any;
        let captured: string | undefined;
        await runWithContext(fakeC, async () => {
            captured = cookie().get('anything');
        });
        expect(captured).toBeUndefined();
    });
});

describe('request-context middleware — cookie() end-to-end', () => {
    const app = makeApp();

    it('cookie().get reads the request cookie', async () => {
        const res = await app.request('/cookie/get', {
            headers: { cookie: 'theme=ocean' },
        });
        const body = (await res.json()) as any;
        expect(body.theme).toBe('ocean');
        expect(res.headers.get('X-Seen-Theme')).toBe('ocean');
    });

    it('cookie().get defaults when no cookie is present', async () => {
        const res = await app.request('/cookie/get');
        const body = (await res.json()) as any;
        expect(body.theme).toBe('default');
        expect(res.headers.get('X-Seen-Theme')).toBe('none');
    });

    it('cookie().set writes a Set-Cookie header on the response', async () => {
        const res = await app.request('/cookie/set', { method: 'POST' });
        const setCookies = res.headers.getSetCookie?.() ?? [];
        expect(setCookies.some((s) => s.startsWith('theme=dark'))).toBe(true);
    });

    it('cookie().delete expires the cookie', async () => {
        const res = await app.request('/cookie/delete', { method: 'POST' });
        const setCookies = res.headers.getSetCookie?.() ?? [];
        expect(
            setCookies.some((s) => s.startsWith('theme=') && /Max-Age=0|max-age=0/i.test(s)),
        ).toBe(true);
    });
});
