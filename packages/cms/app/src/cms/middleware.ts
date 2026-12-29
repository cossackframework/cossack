import type { Context, MiddlewareHandler, Next } from 'hono';
import { getCookie } from 'hono/cookie';
import { getClientIp, getSupportedLocales, setRequestLocale } from '@cossackframework/core';
import { enforceRateLimit, LOCALE_COOKIE_NAME } from '@cossackframework/core/internal';
import { ANONYMOUS, escapeHtml, hasPermission, PERMISSIONS, userPrincipal, type Principal } from '@cossackframework/cms';
import { DEFAULT_ICON_STYLE, isIconStyle } from '@cossackframework/cms/internal';
import { type SiteResolution } from '@cossackframework/cms/server';
import { MAIN_SITE, networkSite } from '@cossackframework/cms/server/internal';
import { cmsFor, networkFor, type CmsBindings } from './index';
import { inTenantDatabase, sharedSignInOnMainHost, sharedSignInOnTenantHost } from '../middlewares/tenant';
import { hostName, mainHost } from '../tenants';
import { dashboardPalette } from '../dashboard/head';
import { runMaintenance } from './maintenance';
import { answered, withRequestCalls } from './request-calls';
import { apiTokenUser, secondFactorRequired, securityStatus, type PublicUser } from '../auth';
import { authOptions } from '../auth-options';

export async function pluginRouteActive(plugin: string, c: Context): Promise<boolean> {
    try { return await (c.get('cms') ?? cmsFor(c.env as CmsBindings)).plugins.active(plugin); }
    catch { return false; }
}

const lastMaintenance = new Map<string, number>();

/** A visitor without a language cookie gets the site's default language, when the project has a catalog for it. */
export async function useSiteLanguage(c: Context, cms: { languages: { get(): Promise<{ default: string }> } }): Promise<void> {
    if (getCookie(c, LOCALE_COOKIE_NAME) || c.get('cossack.contentLocale')) return;
    const supported = getSupportedLocales();
    if (supported.length < 2) return;
    const main = (await cms.languages.get().catch(() => undefined))?.default?.toLowerCase();
    const match = main && (supported.find(code => code.toLowerCase() === main) ?? supported.find(code => code.toLowerCase() === main.split('-')[0]));
    if (match) setRequestLocale(match);
}

export const cmsMiddleware: MiddlewareHandler = (c, next) => withRequestCalls(c, () => serveSite(c, next));

async function serveSite(c: Context, next: Next): Promise<Response | void> {
    const network = networkFor(c.env as CmsBindings);
    const url = new URL(c.req.url);
    // Answer 503 when the lookup fails. The main site must not answer at another site's address.
    let found: SiteResolution;
    try { found = await network.resolve(url.host); }
    catch (error) {
        console.error('[cms] could not look up the site of', url.host, error);
        return c.text('The site is unavailable for a moment. Try again shortly.', 503, { 'retry-after': '5', 'cache-control': 'no-store' });
    }
    // API clients on the network host can name a site with `X-Cossack-Site`.
    const requested = requestedSite(c, url);
    if (requested && requested !== MAIN_SITE && found.kind === 'site' && found.site.id === MAIN_SITE) {
        if (!(await network.enabled().catch(() => false))) return c.json({ error: 'The network is off: only the main site answers.', code: 'CMS_NOT_FOUND' }, 404);
        const record = await network.sites.get(requested).catch(() => null);
        if (!record || record.status === 'deleted' || record.status === 'creating') return c.json({ error: `No site with the ID ${requested}.`, code: 'CMS_NOT_FOUND' }, 404);
        found = record.status === 'archived' ? { kind: 'archived', site: networkSite(record) } : { kind: 'site', site: networkSite(record) };
    }
    if (url.pathname === '/.well-known/cossack-site' && found.kind !== 'missing') {
        return c.text(found.kind === 'redirect' ? found.site : found.site.id, 200, { 'cache-control': 'no-store' });
    }
    if (found.kind === 'missing') return c.text('No site at this address.', 404);
    if (found.kind === 'redirect') {
        url.hostname = found.host;
        return c.redirect(url.toString(), 301);
    }
    if (found.kind === 'archived' && !/^\/(?:dashboard|auth)(?:\/|$)/.test(c.req.path)) {
        return c.req.path.startsWith('/api/') ? c.json({ error: 'This site is archived.', code: 'CMS_UNAVAILABLE' }, 503) : c.text('This site is archived.', 503);
    }
    const cms = network.hostOf(found.site);
    c.set('cms', cms);
    c.set('site', found.site);
    c.set('network', network);
    c.set('principal', ANONYMOUS);
    const site = found.site;
    const serve = async (): Promise<Response | void> => {
    await cms.ready().catch(error => console.error('[cms] could not load collections', error));
    const settings = await cms.settings.all().catch(() => undefined);
    const style = settings?.['interface.iconStyle'];
    c.set('cms.iconStyle', isIconStyle(style) ? style : DEFAULT_ICON_STYLE);
    c.set('cms.palette', dashboardPalette(settings?.['interface.palette'], settings?.['interface.accent']));
    c.set('cms.settings', settings ?? {});
    await useSiteLanguage(c, cms);
    const writes = cms.outbox.writes;
    await next();
    // Database calls after this point outlive the response.
    answered(c);
    securityHeaders(c, url);
    // A shared cache must keep one answer per site.
    if (url.pathname.startsWith('/api/') && !/(^|,)\s*x-cossack-site\s*(,|$)/i.test(c.res.headers.get('vary') ?? '')) c.header('vary', 'X-Cossack-Site', { append: true });
    const now = Date.now();
    if (cms.outbox.writes !== writes) later(c, cms.outbox.dispatch({ limit: 10 }).then(() => cms.webhooks.dispatch({ limit: 10 })));
    if (now - (lastMaintenance.get(found.site.database) ?? 0) > 60_000) {
        lastMaintenance.set(found.site.database, now);
        later(c, runMaintenance(cms, { warm: false }));
    }
    };
    if (site.id === MAIN_SITE) return sharedSignInOnMainHost(c) ?? serve();
    const main = mainHost();
    const routed = main && !requested ? sharedSignInOnTenantHost(c, hostName(c.req.url), main) : null;
    if (routed) return routed;
    return inTenantDatabase(c, { id: site.id, slug: site.id, name: site.name ?? site.id, database: site.database, status: 'active', ...(site.host ? { primaryHost: site.host } : {}) }, serve);
}

/** A route can replace any of these headers. A Content-Security-Policy is left to the deployment. */
function securityHeaders(c: Context, url: URL): void {
    const headers = c.res.headers;
    if (!headers.has('x-content-type-options')) c.header('x-content-type-options', 'nosniff');
    if (!headers.has('referrer-policy')) c.header('referrer-policy', 'strict-origin-when-cross-origin');
    if (!headers.has('x-frame-options') && !headers.has('content-security-policy')) c.header('x-frame-options', 'SAMEORIGIN');
    if (url.protocol === 'https:' && !headers.has('strict-transport-security')) c.header('strict-transport-security', 'max-age=31536000');
}

export function principalOf(user: PublicUser): Principal {
    return userPrincipal(user.id, user.roles.map(role => role.id), user.roles.flatMap(role => role.permissions));
}

async function accountNeedsSecondFactor(user: PublicUser): Promise<boolean> {
    const { requireTwoFactor, twoFactorRoles } = authOptions.security;
    if (!requireTwoFactor || (twoFactorRoles.length > 0 && !user.roles.some(role => twoFactorRoles.includes(role.id) || twoFactorRoles.includes(role.name)))) return false;
    const status = await securityStatus(user.id);
    return !status.totp && status.passkeys.length === 0;
}

export const cmsPrincipal: MiddlewareHandler = async (c, next) => {
    const user = c.get('user') as PublicUser | undefined;
    let session = user ? principalOf(user) : undefined;
    // Until required two-step sign-in is set up, treat the session as anonymous.
    if (session && !c.req.path.startsWith('/api/auth/') && await secondFactorRequired(user!, c).catch(() => true)) {
        if (API_PATH.test(c.req.path) && !VISITOR_API.test(c.req.path)) return secondFactorRefusal(c);
        session = undefined;
    }
    c.set('principal', session ?? ANONYMOUS);
    const header = c.req.header('authorization') ?? '';
    if (!user && /^Bearer cms_/i.test(header) && API_PATH.test(c.req.path)) {
        const verified = await apiTokenUser(header.slice(7).trim()).catch(() => null);
        if (!verified) return c.json({ error: 'The application password is not valid.', code: 'CMS_UNAUTHENTICATED' }, 401, { 'www-authenticate': 'Bearer' });
        const token = { principal: principalOf(verified.user), scope: verified.scope };
        if (await accountNeedsSecondFactor(verified.user).catch(() => true)) return secondFactorRefusal(c);
        if (token.scope === 'read' && c.req.path !== MCP_PATH && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return c.json({ error: 'This application password can only read.', code: 'CMS_FORBIDDEN' }, 403);
        c.set('principal', token.principal);
        c.set('cms.token', true);
        c.set('cms.tokenScope', token.scope);
    }
    if (c.get('auth.sessionUnavailable') && !c.get('cms.token') && API_PATH.test(c.req.path) && !VISITOR_API.test(c.req.path) && !c.req.path.startsWith('/api/auth/')) {
        return c.json({ error: 'Your session could not be checked. Try again in a moment.', code: 'CMS_UNAVAILABLE' }, 503, { 'retry-after': '5', 'cache-control': 'no-store' });
    }
    if (!HOLDING_EXEMPT.test(c.req.path) && !hasPermission(c.get('principal'), PERMISSIONS.dashboard)) {
        const mode = await c.get('cms').settings.get('general.maintenance').catch(() => 'off') as 'off' | 'maintenance' | 'soon';
        if (mode !== 'off') {
            const settings = await c.get('cms').settings.all();
            return c.html(holdingPage(mode, settings['general.siteTitle'], settings['general.maintenanceMessage']), 503, { 'retry-after': '3600', 'cache-control': 'private, no-store' });
        }
    }
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
        const principal = c.get('principal');
        const limited = await enforceRateLimit(c, 'cms-api', { window: 60_000, max: principal.kind === 'anonymous' ? API_LIMITS.anonymous : API_LIMITS.signedIn,
            key: () => principal.kind === 'user' ? `user:${principal.id}` : `ip:${getClientIp(c)}`, message: 'Too many requests. Slow down and try again in a minute.' });
        if (limited) return limited;
    }
    await next();
};

const API_PATH = /^\/api(?:\/|$)/;

const VISITOR_API = /^\/api\/cms\/(?:comments|search|recovery|payments\/webhook|menus\/[^/]+|forms\/[^/]+)\/?$/;

function secondFactorRefusal(c: Context) {
    return c.json({ error: 'This site requires two-step sign-in: set it up under Profile → Security first.', code: 'CMS_SECOND_FACTOR_REQUIRED' }, 403);
}

const HOLDING_EXEMPT = /^\/(?:dashboard|auth|api|crpc|sse|assets|media|_cossack|\.well-known|favicon\.ico|manifest\.webmanifest|robots\.txt)(?:\/|$)/;

export function holdingPage(mode: 'maintenance' | 'soon', title: string, message: string): string {
    const esc = escapeHtml;
    const heading = mode === 'soon' ? 'Coming soon' : 'Down for maintenance';
    const text = message.trim() || (mode === 'soon' ? 'This site has not launched yet. Check back soon.' : 'This site is being worked on and will be back shortly.');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(heading)} · ${esc(title)}</title>`
        + '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#f8fafc;color:#0f172a}main{max-width:36rem;padding:2rem;text-align:center}h1{font-size:1.75rem;margin:0 0 .5rem}p{margin:.5rem 0;white-space:pre-line;color:#475569}.site{font-size:.875rem;letter-spacing:.05em;text-transform:uppercase;color:#64748b}@media(prefers-color-scheme:dark){body{background:#0b1220;color:#e2e8f0}p{color:#94a3b8}}</style></head>'
        + `<body><main><p class="site">${esc(title)}</p><h1>${esc(heading)}</h1><p>${esc(text)}</p></main></body></html>`;
}

export const API_LIMITS = Object.freeze({ anonymous: 120, signedIn: 600 });

/** MCP clients can set only a URL, so that endpoint also accepts `?site=`. */
function requestedSite(c: Context, url: URL): string | null {
    if (!url.pathname.startsWith('/api/')) return null;
    const named = c.req.header('x-cossack-site') ?? (url.pathname === MCP_PATH ? url.searchParams.get('site') : null);
    return named && /^[a-z0-9][a-z0-9-]{0,62}$/.test(named) ? named : null;
}

export const MCP_PATH = '/api/cms/mcp';

declare module 'hono' {
    interface ContextVariableMap {
        'cms.token': boolean;
        'cms.tokenScope': 'read' | 'write';
    }
}

function later(c: Parameters<MiddlewareHandler>[0], work: Promise<unknown>): void {
    const settled = work.catch(error => console.error('[cms] background work failed', error));
    try { c.executionCtx.waitUntil(settled); } catch { }
}
