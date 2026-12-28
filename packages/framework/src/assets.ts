import type { MiddlewareHandler } from 'hono';
import { TrieRouter } from 'hono/router/trie-router';
import { compareHttpRoutes, filePathToHttpRoute, requiredRoutePattern, resolvePageRouteFiles, type RouterContext } from './route-ids.js';
import { withRuntimeRouteParams } from './runtime-websocket.js';
import { isBuildMetadataPath } from './runtime-constants.js';

interface AssetOwner { filePath: string; pattern: string }
interface AssetsBinding { fetch(request: Request): Promise<Response> }

const NO_FILE_LIMIT = 2000;
const NO_FILE_MS = 60_000;

/** The paths where the binding had no file. Each question to it delays the page. */
function createNoFilePaths() {
  const until = new Map<string, number>();
  return {
    has(pathname: string): boolean {
      const end = until.get(pathname);
      if (end === undefined) return false;
      if (Date.now() < end) return true;
      until.delete(pathname);
      return false;
    },
    add(pathname: string): void {
      if (pathname.length > 256) return;
      if (until.size >= NO_FILE_LIMIT) until.delete(until.keys().next().value!);
      until.set(pathname, Date.now() + NO_FILE_MS);
    },
  };
}

/** Set `immutable` only where the files cannot change while the server runs, as on Cloudflare. */
export function createAssetsMiddleware(ctx: RouterContext, { immutable = false } = {}): MiddlewareHandler {
  const noFile = immutable ? createNoFilePaths() : undefined;
  const exact = new TrieRouter<AssetOwner>();
  const namespaces = new TrieRouter<AssetOwner>();
  const owners = resolvePageRouteFiles(Object.keys(ctx.pages)).map(filePath => ({
    filePath, pattern: filePathToHttpRoute(filePath),
  })).sort((a, b) => compareHttpRoutes(a.pattern, b.pattern));
  for (const owner of owners) {
    exact.add('GET', owner.pattern, owner);
  }
  for (const owner of [...owners].sort((a, b) => b.pattern.split('/').length - a.pattern.split('/').length || compareHttpRoutes(a.pattern, b.pattern))) {
    if (owner.pattern !== '/') namespaces.add('GET', `${requiredRoutePattern(owner.pattern)}/*`, owner);
  }

  return async (c, next) => {
    // The ASSETS binding serves HTTP only and cannot handle a WebSocket upgrade.
    if (c.req.header('upgrade')) return next();
    const assets = c.env?.ASSETS as AssetsBinding | undefined;
    if (!assets?.fetch || !['GET', 'HEAD'].includes(c.req.method)) return next();
    // Route and asset matchers can read encoded separators differently.
    const requested = new URL(c.req.url).pathname;
    if (/%(?:2f|5c)/i.test(requested)) return next();
    if (noFile?.has(requested)) return next();
    const pathname = c.req.path;
    // `//host` in a redirect Location sends the browser to another site.
    if (pathname.includes('//') || pathname.includes('\\')) return next();
    if (isBuildMetadataPath(pathname)) return next();
    const canonical = pathname.endsWith('/index.html')
      ? pathname.slice(0, -'/index.html'.length) || '/'
      : pathname.endsWith('.html') ? pathname.slice(0, -'.html'.length) || '/' : pathname;
    const exactMatch = exact.match('GET', canonical);
    const match = exactMatch[0].length ? exactMatch : namespaces.match('GET', pathname);
    const selected = match[0][0];
    const owner = selected?.[0];
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(selected?.[1] ?? {})) {
      const encoded = typeof value === 'number' ? match[1]?.[value] : value;
      if (encoded !== undefined) {
        try { params[key] = decodeURIComponent(encoded); } catch { return c.text('Invalid asset path', 400); }
      }
    }

    const alias = canonical !== pathname && exactMatch[0].length > 0;
    const fetched = alias ? undefined : await assets.fetch(c.req.raw);
    if (fetched?.status === 404) {
      // On Node, reading `body` turns the light response into a slow one.
      if (fetched.headers.get('Content-Length') !== '0') await fetched.body?.cancel();
      noFile?.add(requested);
      return next();
    }
    // Fetch responses can have immutable headers.
    const response = fetched ? new Response(fetched.body, fetched) : undefined;
    const middlewares = ctx.getMiddlewares?.(owner?.filePath ?? `/src/pages${pathname}/index.ts`) ?? [];
    const context = withRuntimeRouteParams(c, params);
    let index = -1;
    const dispatch = async (position: number): Promise<void> => {
      if (position <= index) throw new Error('next() called multiple times');
      index = position;
      const middleware = middlewares[position];
      if (!middleware) {
        c.res = alias ? c.redirect(`/${canonical.replace(/^[/\\]+/, '')}${new URL(c.req.url).search}`, 308) : response!;
        return;
      }
      const result = await middleware(context, () => dispatch(position + 1));
      if (result instanceof Response) c.res = result;
    };
    try {
      await dispatch(0);
      return c.res;
    } finally {
      if (response?.body && response.body !== c.res.body) await response.body.cancel();
    }
  };
}
