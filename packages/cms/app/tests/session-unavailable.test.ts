import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('env', (_name: string, fallback: string) => fallback);
vi.stubGlobal('config', (_name: string, fallback: string) => fallback);
vi.stubGlobal('__', (text: string) => text);
vi.mock('../src/auth', () => ({
    apiTokenUser: async () => ({ user: { id: 'u1', roles: [] }, scope: 'full' }),
    secondFactorRequired: async () => false, accountNeedsSecondFactor: async () => false, securityStatus: vi.fn(),
}));

const { cmsPrincipal } = await import('../src/cms/middleware');

function site(unavailable: boolean) {
    const app = new Hono();
    app.use(async (c, next) => {
        c.set('cms' as never, { settings: { get: async () => 'off', all: async () => ({}) } } as never);
        if (unavailable) c.set('auth.sessionUnavailable', true);
        await next();
    });
    app.use(cmsPrincipal);
    app.all('*', c => c.text('served'));
    return (path: string, headers = {}) => app.request(path, { headers });
}

it('answers 503 for the API when the session could not be read, and still serves the public site', async () => {
    const busy = site(true);
    const refused = await busy('/api/cms/entries/posts');
    expect([refused.status, refused.headers.get('retry-after')]).toEqual([503, '5']);
    expect(await refused.json()).toMatchObject({ code: 'CMS_UNAVAILABLE' });
    for (const path of ['/', '/about', '/api/auth/session', '/api/cms/search']) expect((await busy(path)).status, path).toBe(200);
    expect((await busy('/api/cms/entries/posts', { authorization: 'Bearer cms_token' })).status).toBe(200);
    expect((await site(false)('/api/cms/entries/posts')).status).toBe(200);
});
