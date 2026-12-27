import type { Context } from 'hono';
import { tenantORM } from '@/orm/factory';
import { defineServerMiddleware } from '@cossackframework/core';
import type { ORM } from '@cossackframework/database';
import { getCookie, deleteCookie, setCookie } from 'hono/cookie';
import { hostName, mainHost, markTenantRequest, sharedSignIn, tenantClaimingHost, tenantOfHost, tenantsEnabled, tenantsRunning, type TenantInfo } from '../tenants';
import { returnPath } from '../auth-input';
import { SESSION_COOKIE_NAME } from '../auth';

/** Add this after the ORM middleware and before the session middleware. */
const TENANT_RETURN = 'tenant_return';
const TENANT_AUTO = 'tenant_auto';
const WELL_KNOWN = '/.well-known/cossack-tenant';
const TENANTS_SCREEN = /^\/dashboard\/tenants(?:\/|$)/;

export const tenantMiddleware = defineServerMiddleware(async (c, next) => {
    const screen = TENANTS_SCREEN.test(c.req.path);
    if (!tenantsEnabled) return screen ? c.notFound() : next();
    const main = mainHost();
    const host = hostName(c.req.url);
    if (!main || !host || host === main) {
        return sharedSignInOnMainHost(c) ?? next();
    }
    if (screen) return c.notFound();
    if (c.req.path === WELL_KNOWN) {
        const claimed = await tenantClaimingHost(host);
        return claimed ? c.text(claimed) : c.notFound();
    }
    if (!await tenantsRunning()) return c.notFound();
    const tenant = await tenantOfHost(host, main);
    if (!tenant || tenant.status === 'creating' || tenant.status === 'deleted') return c.notFound();
    if (tenant.primaryHost && host !== tenant.primaryHost && (c.req.method === 'GET' || c.req.method === 'HEAD')) {
        const url = new URL(c.req.url);
        url.hostname = tenant.primaryHost;
        return c.redirect(url.toString(), 301);
    }
    if (tenant.status === 'archived') return c.text('This site is archived.', 503);
    const routed = sharedSignInOnTenantHost(c, host, main);
    if (routed) return routed;
    return inTenantDatabase(c, tenant, () => next());
});

export function sharedSignInOnMainHost(c: Context): Response | null {
    const waiting = sharedSignIn && c.req.method === 'GET' && !c.req.path.startsWith('/auth/') ? getCookie(c, TENANT_RETURN) : undefined;
    if (!waiting || !getCookie(c, SESSION_COOKIE_NAME) || c.req.header('sec-fetch-dest') === 'empty') return null;
    deleteCookie(c, TENANT_RETURN, { path: '/' });
    return c.redirect(`/auth/tenant/redirect?${waiting}`);
}

export function sharedSignInOnTenantHost(c: Context, host: string, main: string): Response | null {
    const start = c.req.path === '/auth/tenant/start';
    const first = /^\/dashboard(?:\/|$)/.test(c.req.path) && !getCookie(c, TENANT_AUTO) && !getCookie(c, SESSION_COOKIE_NAME) && c.req.header('sec-fetch-dest') !== 'empty';
    if (!sharedSignIn || c.req.method !== 'GET' || !(start || first)) return null;
    const url = new URL(c.req.url);
    const secure = url.protocol === 'https:';
    const state = crypto.randomUUID().replaceAll('-', '');
    // One cookie for each attempt, so two tabs can sign in at the same time.
    setCookie(c, `tenant_state_${state}`, '1', { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 600, secure });
    // Once in five minutes, so a visitor without a main session does not loop.
    setCookie(c, TENANT_AUTO, '1', { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure });
    const back = returnPath(start ? c.req.query('next') : `${url.pathname}${url.search}`);
    const query = new URLSearchParams({ host, state, ...(back ? { next: back } : {}), ...(start ? {} : { auto: '1' }) });
    url.hostname = main;
    url.pathname = '/auth/tenant/redirect';
    url.search = query.toString();
    return c.redirect(url.toString());
}

export async function inTenantDatabase<T>(c: Context, tenant: TenantInfo, work: () => Promise<T>): Promise<T> {
    const opened = await tenantORM(c.env, tenant);
    try {
        markTenantRequest(c, tenant, c.get('orm' as never) as ORM, opened.orm);
        return await opened.orm.run(work);
    } finally {
        // A streamed response needs the database until its body ends.
        const lifetime = c.get('cossack:response-lifetime' as never) as { deferCleanup?(cleanup: () => Promise<void>): boolean } | undefined;
        if (!lifetime?.deferCleanup?.(() => opened.release())) await opened.release();
    }
}
