import type { Context } from 'hono';
import { defineServerMiddleware } from '@cossackframework/core';
import { isTransportPath, transportAction, transportGuardPath, transportTargetPath } from '@cossackframework/core/transport-routes';
import { createAuthorizer } from '@cossackframework/auth';
import { auth, purgeExpiredInTurn, secondFactorRequired, setupRequired, type PublicUser } from '../auth';
import { authOptions } from '../auth-options';

const RETRY = { 'retry-after': '5', 'cache-control': 'no-store' };

/** A redirect to the login page would tell a signed-in person that the session ended. */
function sessionUnavailable(c: Context): Response {
    const error = 'Your session could not be checked. Try again in a moment.';
    return isTransportPath(c.req.path, 'rpc', 'upload', 'sse', 'websocket')
        ? c.json({ error, code: 'COSSACK_AUTH_SESSION_READ_FAILED' }, 503, RETRY)
        : c.text(error, 503, RETRY);
}

const dashboardAuthorizer = createAuthorizer({
    onUnauthorized: (c, reason) => {
        if (reason === 'unauthenticated' && c.get('auth.sessionUnavailable')) return sessionUnavailable(c);
        if (isTransportPath(c.req.path, 'rpc', 'upload', 'websocket')) {
            return c.json({ error: reason === 'unauthenticated' ? 'Authentication required' : 'Forbidden',
                code: reason === 'unauthenticated' ? 'COSSACK_RPC_UNAUTHENTICATED' : 'COSSACK_RPC_FORBIDDEN' },
                reason === 'unauthenticated' ? 401 : 403);
        }
        return c.redirect(config('auth.redirectAfterLogout'));
    },
});

const SECOND_FACTOR_SETUP = /\/pages\/dashboard\/profile\/security\/index\.[jt]s$/;

/** The browser names the page of a layout action, so check the page and the code that runs. */
function secondFactorSetupAction(c: { get: (key: any) => unknown }): boolean {
    return SECOND_FACTOR_SETUP.test(transportGuardPath(c) ?? '') && SECOND_FACTOR_SETUP.test(transportTargetPath(c) ?? '');
}

const DASHBOARD_LAYOUT = /\/pages\/dashboard\/layout\.[jt]s$/;
function signOutAction(c: { get: (key: any) => unknown }): boolean {
    return DASHBOARD_LAYOUT.test(transportTargetPath(c) ?? '') && transportAction(c) === 'doLogout';
}

// RPC requests use `/crpc`, so the path check in `authGuard` does not see them.
export const requireDashboardUser = defineServerMiddleware(async (c, next) => {
    const user = c.get('user') as PublicUser | undefined;
    if (user && isTransportPath(c.req.path, 'rpc', 'upload', 'sse', 'websocket')
        && !secondFactorSetupAction(c) && !signOutAction(c)
        && await secondFactorRequired(user, c).catch(() => true)) {
        return c.json({ error: 'This site requires two-step sign-in: set it up under Profile → Security first.', code: 'COSSACK_RPC_FORBIDDEN' }, 403);
    }
    return dashboardAuthorizer.requireUser(c, next);
});

const PASSWORD_PAGES = /^\/auth\/(?:register|forgot-password|reset-password)(?:\/|$)/;
const MAGIC_PAGE = /^\/auth\/magic(?:\/|$)/;
const TWO_FACTOR_PAGE = /^\/auth\/two-factor(?:\/|$)/;
const OAUTH_ROUTE = /^\/auth\/[^/]+\/(?:redirect|callback)$/;
const SIGNED_IN_PAGES = /^\/auth\/register-site\/?$/;
const MODULE_PAGES: Record<string, RegExp> = {
    users: /^\/dashboard\/users(?:\/|$)/,
    roles: /^\/dashboard\/roles(?:\/|$)/,
    sessions: /^\/dashboard\/sessions(?:\/|$)/,
    settings: /^\/dashboard\/profile(?:\/|$)/,
};

function turnedOff(path: string): boolean {
    const methods = authOptions.authMethods as readonly string[];
    if (PASSWORD_PAGES.test(path)) return !methods.includes('credentials');
    if (MAGIC_PAGE.test(path)) return !methods.includes('magic-link');
    if (TWO_FACTOR_PAGE.test(path)) return !methods.includes('credentials') && !methods.includes('magic-link');
    if (!path.startsWith('/dashboard')) return false;
    if (!authOptions.dashboard) return true;
    return Object.entries(MODULE_PAGES).some(([module, pages]) => pages.test(path) && !(authOptions.modules as readonly string[]).includes(module));
}

export const authGuard = defineServerMiddleware(async (c, next) => {
    const { path } = c.req;
    const user = c.get('user');

    if (turnedOff(path)) return c.notFound();
    if (path.startsWith('/auth/') && user && !OAUTH_ROUTE.test(path) && !SIGNED_IN_PAGES.test(path)) {
        return c.redirect(config('auth.redirectAfterLogin'));
    }
    if (path === '/auth/login' && c.req.method === 'GET' && await setupRequired()) {
        return c.redirect('/auth/setup');
    }
    if (path.startsWith('/dashboard') && !user) {
        if (c.get('auth.sessionUnavailable')) return sessionUnavailable(c);
        return c.redirect(config('auth.redirectAfterLogout'));
    }
    if (path.startsWith('/dashboard') && !path.startsWith('/dashboard/profile/security')) {
        const reading = c.req.method === 'GET' || c.req.method === 'HEAD';
        if (await secondFactorRequired(user as PublicUser, c).catch(() => !reading)) {
            return c.redirect('/dashboard/profile/security?required=1', reading ? 302 : 303);
        }
    }
    await next();
    if (user || path.startsWith('/auth/')) await purgeExpiredInTurn();
});

export const authMiddlewares = [auth.middleware, authGuard];
