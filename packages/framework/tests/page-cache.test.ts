import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { cachedPage, type PageStore } from '../src/page-cache';

function site(headers: Record<string, string> = {}, user?: unknown) {
    const kept = new Map<string, Response>();
    const store: PageStore = { match: async key => kept.get(key)?.clone(), put: async (key, response) => { kept.set(key, response); } };
    const render = vi.fn();
    const app = new Hono<{ Variables: { user: unknown } }>();
    app.use(async (c, next) => { c.set('user', user); await next(); });
    app.get('*', c => cachedPage(c, { seconds: 60, staleSeconds: 600 }, 'v1', store, async () => { render(); return c.html('<p>page</p>', 200, headers); }));
    return { kept, render, get: (path: string, init: Record<string, string> = {}) => app.request(path, { headers: init }) };
}

describe('the cache option of a page', () => {
    it('renders once for visitors without cookies, and separates page changes and addresses', async () => {
        const { get, render } = site();
        const first = await get('/a');
        expect(first.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=600');
        expect(await (await get('/a', { cookie: '_ga=1; _fbp=2' })).text()).toBe('<p>page</p>');
        expect(render).toHaveBeenCalledTimes(1);
        await get('/a?page=2');
        expect(render).toHaveBeenCalledTimes(2);
        await get('/a', { 'X-Cossack-Navigation': '1' });
        const state = await get('/a', { 'X-Cossack-Navigation': '1' });
        expect(state.headers.get('Cache-Control')).toBe('private, no-store');
        expect(render).toHaveBeenCalledTimes(3);
    });

    it('renders for a visitor with a cookie, a token or an account', async () => {
        const { get, kept } = site();
        await get('/a');
        for (const init of [{ cookie: 'session=1' }, { authorization: 'Bearer x' }] as Record<string, string>[]) {
            expect((await get('/a', init)).headers.get('Cache-Control')).toBeNull();
        }
        const signedIn = site({}, { id: 1 });
        await signedIn.get('/a');
        expect(signedIn.kept.size).toBe(0);
        expect(kept.size).toBe(1);
    });

    it.each<Record<string, string>>([{ 'Set-Cookie': 'a=1' }, { 'Cache-Control': 'no-store' }])('does not keep a response with %o', async headers => {
        const { get, kept } = site(headers);
        const response = await get('/a');
        expect(kept.size).toBe(0);
        expect(response.headers.get('Cache-Control') ?? '').not.toContain('s-maxage');
    });
});
