import { cookie } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';
import { completeTenantHandoff, sharedSignInAvailable } from '#app/auth';
import { returnPath } from '#app/auth-input';

/** The cookie with the state in its name stops a link from signing a visitor in to another person's account. */
export const GET = defineApi({ timeoutMs: 60_000, handler: async ({ c }) => {
    if (!sharedSignInAvailable) return c.notFound();
    const state = c.req.query('state') ?? '';
    const name = `tenant_state_${state}`;
    const started = /^[0-9a-f]{32}$/.test(state) && cookie().get(name) === '1';
    if (started) cookie().delete(name, { path: '/' });
    const headers = started ? await completeTenantHandoff(c, c.req.query('code') ?? '') : null;
    if (!headers) return c.text('This sign-in did not complete. Open the site again to retry.', 400);
    headers.forEach((value, key) => c.header(key, value, { append: true }));
    return c.redirect(returnPath(c.req.query('next')) ?? config('auth.redirectAfterLogin'));
} });
