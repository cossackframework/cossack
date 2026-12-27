import { cacheTagHeader, cacheTags } from '@cossackframework/cms/internal';
import { isTransportPath } from '@cossackframework/core/transport-routes';
import { wantsMarkdown } from './accept';

export const PAGES_CONTROL = 'cloudflare-cdn-cache-control';

export interface PagesCacheOptions {
    /** Names of cookies that never change a page, such as the cookie of a consent banner. */
    ignoreCookies?: readonly string[];
    /** Return true for a request that the cache must not answer. */
    skip?: (request: Request) => boolean;
}

/** Reserved first segments that serve the site and not a tool. */
const SITE_SEGMENTS = new Set(['author', 'feed', 'sitemap.xml', 'sitemaps', 'robots.txt', 'llms.txt', 'manifest.webmanifest']);
const ONE_TIME_PARAMETERS = ['edit', 'token', 'form', 'result', 'comment', 'password'];
const CREDENTIALS = ['authorization', 'proxy-authorization', 'cf-access-jwt-assertion', 'upgrade'];
/** Analytics, advertising and Cloudflare. `CF_Authorization` is a sign-in, so it is not here. */
const IGNORED_COOKIE = /^(?:_ga(?:_.*)?|_gid|_gat(?:_.*)?|_gcl_.*|__utm.*|_fbp|_fbc|_clck|_clsk|_hj.*|_pk_.*|__cf_bm|__cflb|__cfruid|__cfseq|_cfuvid|cf_clearance)$/;
/** The rest of the request must not reach the page, because the cache key does not contain it. */
const FORWARDED = ['user-agent', 'referer', 'cf-connecting-ip'];

export function isPageRequest(request: Request, reserved: ReadonlySet<string>, options: PagesCacheOptions = {}): boolean {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false;
    if (CREDENTIALS.some(name => request.headers.has(name))) return false;
    const url = new URL(request.url);
    if (!isPagePath(url.pathname, reserved) || ONE_TIME_PARAMETERS.some(name => url.searchParams.has(name))) return false;
    if (hasOwnCookie(request.headers.get('cookie') ?? '', options.ignoreCookies ?? [])) return false;
    const accept = request.headers.get('accept') ?? '';
    if (!/^(?:md|markdown)$/.test(url.searchParams.get('format') ?? '') && wantsMarkdown(request)) return false;
    if (/json/i.test(accept) && !/text\/html/i.test(accept)) return false;
    return !options.skip?.(request);
}

function isPagePath(pathname: string, reserved: ReadonlySet<string>): boolean {
    if (isTransportPath(pathname)) return false;
    const [first] = pathname.split('/').filter(Boolean);
    if (first === undefined || SITE_SEGMENTS.has(first)) return true;
    return !/^[._]/.test(first) && !reserved.has(first) && !/\.[a-z0-9]+$/i.test(pathname);
}

function hasOwnCookie(header: string, ignored: readonly string[]): boolean {
    return header.split(';').map(pair => pair.split('=', 1)[0]!.trim()).some(name => name !== '' && !IGNORED_COOKIE.test(name) && !ignored.includes(name));
}

export function pageRequest(request: Request): Request {
    const headers = new Headers({ accept: 'text/html' });
    for (const name of FORWARDED) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
    }
    return new Request(request.url, { method: request.method, headers, signal: request.signal, redirect: 'manual' });
}

const runs = new WeakSet<object>();

export function markPagesRun(ctx: object): void {
    runs.add(ctx);
}

export function isPagesRun(ctx: object | undefined): boolean {
    return ctx !== undefined && runs.has(ctx);
}

/** Workers Cache also stores a response without cache headers, so everything else gets `no-store`. */
export function storedPage(response: Response, site: string, path: string): Response {
    const headers = new Headers(response.headers);
    if (isShared(response)) headers.set('cache-tag', cacheTagHeader([...(headers.get('cache-tag') ?? '').split(',').filter(Boolean), cacheTags.path(site, path)]));
    else headers.set(PAGES_CONTROL, 'no-store');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function isShared({ status, headers }: Response): boolean {
    const policies = `${headers.get('content-security-policy') ?? ''} ${headers.get('content-security-policy-report-only') ?? ''}`;
    const vary = (headers.get('vary') ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
    return headers.has(PAGES_CONTROL)
        && (status === 200 || status === 404 || status === 410)
        && !headers.has('set-cookie')
        && !/\b(?:private|no-store)\b/i.test(headers.get('cache-control') ?? '')
        && !policies.includes("'nonce-")
        && vary.every(name => name === 'accept' || name === 'accept-encoding');
}

/** Removes what is only for Workers Cache, so that a browser gets the same headers as from the application. */
export function visitorResponse(response: Response): Response {
    const headers = new Headers(response.headers);
    headers.delete(PAGES_CONTROL);
    headers.delete('age');
    if (/^(?:HIT|STALE|UPDATING|REVALIDATED)$/.test(headers.get('cf-cache-status') ?? '')) headers.delete('x-cossack-request-id');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
