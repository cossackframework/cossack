import type { Context } from 'hono';
import { deleteCookie, getCookie } from 'hono/cookie';
import { completeTenantHandoff, sharedSignInAvailable } from '#app/auth';
import { returnPath } from '#app/auth-input';

const TENANT_STATE_COOKIE = 'tenant_state';

/** The state cookie stops a link from signing a visitor in to another person's account. */
export const GET = async (c: Context) => {
    if (!sharedSignInAvailable) return c.notFound();
    const state = c.req.query('state') ?? '';
    const expected = getCookie(c, TENANT_STATE_COOKIE) ?? '';
    deleteCookie(c, TENANT_STATE_COOKIE, { path: '/' });
    const headers = state && state === expected ? await completeTenantHandoff(c, c.req.query('code') ?? '') : null;
    if (!headers) return c.text('This sign-in did not complete. Open the site again to retry.', 400);
    headers.forEach((value, key) => c.header(key, value, { append: true }));
    return c.redirect(returnPath(c.req.query('next')) ?? config('auth.redirectAfterLogin'));
};
