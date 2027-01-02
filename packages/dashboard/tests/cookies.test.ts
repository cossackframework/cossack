import { AsyncLocalStorage } from 'node:async_hooks';
import { Hono, type Context } from 'hono';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { setRequestContextGetter } from '@cossackframework/core/internal';

vi.mock('../app/src/auth', () => ({
    SESSION_COOKIE_NAME: 'session_id', TWO_FACTOR_COOKIE: 'two_factor', sharedSignInAvailable: true, twoFactorAvailable: true,
    loginUser: async () => ({ id: 'user' }), consumeMagicLink: async () => 'user', beginTwoFactor: async () => 'pending code', SignInPasskeyError: class extends Error {},
    completeTwoFactor: async (_pending: string, code: string) => code === 'good' ? { user: { id: 'user' } } : { error: 'Wrong.', expired: true },
    createSession: async () => ({ headers: new Headers() }), completeTenantHandoff: async () => new Headers(),
}));
vi.mock('../app/src/tenants', () => ({ sharedSignIn: true, tenantsEnabled: true }));
vi.mock('@/orm/factory', () => ({ tenantORM: async () => null }));
vi.mock('../app/src/auth-bot-check', () => ({ botCheckKey: () => null, passesBotCheck: async () => true }));
vi.mock('../app/src/auth-options', () => ({ authOptions: { authMethods: ['credentials'], oauth: [] } }));
vi.stubGlobal('config', () => '/dashboard');
vi.stubGlobal('__', (text: string) => text);

const requests = new AsyncLocalStorage<Context>();
beforeAll(() => { setRequestContextGetter(() => requests.getStore()); });
afterAll(() => { setRequestContextGetter(null); vi.unstubAllGlobals(); });

async function cookiesOf(run: (c: Context) => unknown, url = 'https://main.example/', headers: Record<string, string> = {}): Promise<string[]> {
    const app = new Hono();
    app.all('*', c => requests.run(c, async () => {
        const answer = await run(c);
        return answer instanceof Response ? answer : c.text('ok');
    }));
    const response = await app.request(url, { headers });
    return response.headers.getSetCookie().map(value => value.replace(/[0-9a-f]{32}/, '<state>')).sort();
}

const page = async (load: Promise<{ default: new () => object }>, c: Context) =>
    Object.assign(new (await load).default(), { c, redirect: () => undefined }) as unknown as Record<string, (...args: unknown[]) => Promise<void>>;

it.each([['https', '; Secure'], ['http', '']])('keeps the two-step cookie of a sign-in over %s', async (scheme, secure) => {
    const expected = [`two_factor=pending%20code; Max-Age=300; Path=/; HttpOnly${secure}; SameSite=Lax`];
    const url = `${scheme}://main.example/auth/login`;
    expect(await cookiesOf(async c => (await page(import('../app/src/pages/auth/login/index'), c)).login({ email: 'a@example.com', password: 'p' }), url)).toEqual(expected);
    expect(await cookiesOf(async c => (await page(import('../app/src/pages/auth/magic/index'), c)).signIn('token'), url)).toEqual(expected);
});

it.each(['good', 'expired'])('removes the two-step cookie after a %s code', async code => {
    expect(await cookiesOf(async c => (await page(import('../app/src/pages/auth/two-factor/index'), c)).verify(code), undefined, { cookie: 'two_factor=pending' }))
        .toEqual(['two_factor=; Max-Age=0; Path=/']);
});

it('keeps the cookies of a shared sign-in', async () => {
    const { sharedSignInOnMainHost, sharedSignInOnTenantHost } = await import('../app/src/middlewares/tenant');
    expect(await cookiesOf(c => sharedSignInOnTenantHost(c, 'acme.example', 'main.example'), 'https://acme.example/dashboard')).toEqual([
        'tenant_auto=1; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax',
        'tenant_state_<state>=1; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax',
    ]);
    expect(await cookiesOf(c => sharedSignInOnTenantHost(c, 'acme.example', 'main.example'), 'https://acme.example/dashboard', { cookie: 'session_id=x' })).toEqual([]);
    expect(await cookiesOf(c => sharedSignInOnMainHost(c), undefined, { cookie: 'session_id=x; tenant_return=host%3Dacme.example' })).toEqual(['tenant_return=; Max-Age=0; Path=/']);

    const state = 'a'.repeat(32);
    const redirect = (await import('../app/src/pages/auth/tenant/redirect')).GET as unknown as (c: Context) => Promise<Response>;
    expect(await cookiesOf(c => redirect(c), `https://main.example/auth/tenant/redirect?host=acme.example&state=${state}`))
        .toEqual(['tenant_return=host%3Dacme.example%26state%3D<state>; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax']);
    const callback = (await import('../app/src/pages/auth/tenant/callback')).GET as unknown as (c: Context) => Promise<Response>;
    expect(await cookiesOf(c => callback(c), `https://acme.example/auth/tenant/callback?code=x&state=${state}`, { cookie: `tenant_state_${state}=1` }))
        .toEqual(['tenant_state_<state>=; Max-Age=0; Path=/']);
});
