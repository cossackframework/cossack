/**
 * Deterministic component-route ID derivation — the single source of truth.
 *
 * Both the SSR router (`router.ts`) and the SSG build derive component IDs
 * from {@link computeRouteIds}, and the Vite plugin emits a manifest from it
 * (`cossack-routes.json`) so the SSG CLI no longer needs to re-scan the
 * filesystem or re-derive IDs. Keeping this logic in one place guarantees the
 * IDs the client hydrates with match the IDs the server uses for RPC.
 *
 * This module is intentionally pure (no `fs`, no environment-specific APIs)
 * so it can be imported by both the edge/worker runtime and the Node build.
 */
import { routeParameters, type RouteParameter } from '@cossackframework/core/routes';
export { routeParameters };

/** Route ID reserved for the global `App` component. */
export const APP_ROUTE_ID = 'cossack_app';
/** File path the global `App` component is expected at. */
export const APP_FILE_PATH = '/src/App';

/**
 * Layout ancestry follows source directories, including groups and parameters.
 * A plugin's layout (one in `owners`) wraps only the same plugin's pages: an
 * application page under the same directory never gets it, nor its guards.
 */
export function resolveLayoutPaths(pageFilePath: string, availableLayouts: readonly string[], owners: Readonly<Record<string, string>> = {}): string[] {
  const owner = owners[pageFilePath];
  const available = new Set(availableLayouts.filter(layout => owners[layout] === undefined || owners[layout] === owner));
  const parts = pageFilePath.replace('/src/pages/', '').split('/');
  const stack: string[] = [];
  let directory = '/src/pages';
  if (available.has(`${directory}/layout.ts`)) stack.push(`${directory}/layout.ts`);
  for (const part of parts.slice(0, -1)) {
    directory += `/${part}`;
    const layout = `${directory}/layout.ts`;
    if (available.has(layout)) stack.push(layout);
  }
  return stack;
}

/**
 * Boundaries follow source ancestry, including directories omitted from the URL.
 * With `owners`, a plugin's boundary serves only the same plugin's pages.
 */
export function resolveNearestSpecialPage(pageFilePath: string, pageKeys: readonly string[], type: '404' | 'error', owners?: Readonly<Record<string, string>>): string | null {
  const parts = pageFilePath.replace('/src/pages/', '').split('/');
  const owner = owners?.[pageFilePath];
  const available = new Set(owners ? pageKeys.filter(key => owners[key] === undefined || owners[key] === owner) : pageKeys);
  for (let index = parts.length - 1; index >= 0; index--) {
    const directory = parts.slice(0, index).join('/');
    const candidate = `/src/pages/${directory ? `${directory}/` : ''}${type}/index.ts`;
    if (available.has(candidate)) return candidate;
  }
  return null;
}

export type RouteKind = 'page' | 'api' | '404' | 'error';

/**
 * Classify a route by its public pattern alone: boundaries by their last segment,
 * `/api` and everything below it as endpoints, the rest as pages. Unknown URLs and
 * request paths have no module, so this is all they can use. A discovered module
 * is classified with {@link classifyRouteModule}, which also knows its shape.
 */
export function classifyRoute(pattern: string): RouteKind {
  if (pattern.endsWith('/404')) return '404';
  if (pattern.endsWith('/error')) return 'error';
  if (pattern === '/api' || pattern.startsWith('/api/')) return 'api';
  return 'page';
}

/**
 * Classify a discovered route module. Boundaries follow their pattern. An HTTP
 * endpoint (`api`) is any module under `/api`, and a functional handler module (a
 * default function, `defineApi()` or `GET`/`POST`… exports) at any other path,
 * such as `/webhooks/crm` or `/feed.xml`. Component modules elsewhere are pages.
 */
export function classifyRouteModule(pattern: string, functionalHandler: boolean): RouteKind {
  const kind = classifyRoute(pattern);
  return kind === 'page' && functionalHandler ? 'api' : kind;
}

/**
 * Substitute both ordinary and catch-all static parameters without replacement-string expansion.
 * An optional last segment (`[[name]]`, `:name?`) is left out when `params` has no such key.
 */
export function resolveStaticRoutePath(pattern: string, params: Record<string, string>): string {
  const optional = /\/(?:\[\[([^\]]+)\]\]|:([A-Za-z0-9_-]+)\?)$/.exec(pattern);
  if (optional) {
    const key = (optional[1] ?? optional[2])!;
    const base = pattern.slice(0, optional.index);
    if (Object.hasOwn(params, key)) return resolveStaticRoutePath(`${base}/[${key}]`, params);
    return base ? resolveStaticRoutePath(base, params) : '/';
  }
  return pattern.replace(/\[(?:\.\.\.)?([^\]]+)\]|:([A-Za-z0-9_]+)/g, (_token, bracket: string | undefined, colon: string | undefined) => {
    const key = (bracket ?? colon)!;
    const value = params[key];
    if (typeof value !== 'string' || !value) {
      throw new Error(`[cossack/ssg] Missing static parameter ${key} for ${pattern}. Configure generateStaticParams.`);
    }
    return value;
  });
}

/**
 * Convert a file path to a simplified route path.
 * `/src/pages/hello/[name]/index.ts` -> `/hello/[name]`
 */
export function filePathToRoutePath(filePath: string): string {
  const route = filePath
    .replace('/src/pages/', '/')
    .replace('/index.ts', '')
    // NOTE: /index.mdx MUST be stripped before /index.md, because '/index.md'
    // is a substring of '/index.mdx' and would otherwise leave a trailing 'x'.
    .replace('/index.mdx', '')
    .replace('/index.md', '')
    .replace(/\.(ts|md|mdx)$/, '')
    .replace(/\/\([^)]+\)/g, ''); // route groups, e.g. /(public)/blog -> /blog

  // Normalize root: /index (from pages/index/index.ts) or empty (from pages/index.ts) -> /
  if (route === '/index' || route === '') {
    return '/';
  }
  return route;
}

/**
 * Convert a file path to an HTTP route pattern (the shape Hono registers).
 * Translates dynamic segments and catch-alls:
 *   `/src/pages/docs/[...slug]/index.ts` -> `/docs/:slug{.+}`
 *   `/src/pages/hello/[name]/index.ts`   -> `/hello/:name`
 *   `/src/pages/posts/[[id]]/index.ts`   -> `/posts/:id?`
 * Route groups `(group)` are removed, and `/index` collapses to `/`.
 *
 * One optional segment `[[name]]` is supported, as the last segment: the route
 * answers the URL with and without it. Other optional forms are refused here,
 * because they would translate to a pattern that silently never matches.
 *
 * Catch-all handling MUST run before single-segment handling so `[...slug]`
 * becomes `:slug{.+}` (a parameter spanning path segments).
 */
export function filePathToHttpRoute(filePath: string): string {
  let route = filePath
    .replace('/src/pages', '')
    .replace(/\.(ts|js|md|mdx)$/, '')
    .replace(/\/index$/, '')
    .replace(/\/\([^)]+\)/g, ''); // route groups, e.g. /(auth)/login -> /login
  if (route.includes('[[')) {
    const unsupported = (reason: string): never => {
      throw Object.assign(new Error(
        `[Cossack] COSSACK_ROUTE_PATTERN_UNSUPPORTED: ${filePath} ${reason}. ` +
        'Page routes support [name], [...name] and one optional [[name]] as the last segment. ' +
        'Use a sibling index page for the empty case instead.',
      ), { code: 'COSSACK_ROUTE_PATTERN_UNSUPPORTED' });
    };
    const segments = route.split('/');
    const optional = segments.filter(segment => segment.includes('[['));
    if (optional.length > 1) unsupported('has more than one optional segment ([[...]])');
    if (optional[0]!.includes('[[...')) unsupported('uses an optional catch-all segment ([[...name]])');
    const last = /^\[\[([^\[\]]+)\]\]$/.exec(segments[segments.length - 1]!);
    if (!last) {
      unsupported(/^\[\[[^\[\]]+\]\]$/.test(optional[0]!)
        ? 'has an optional segment ([[name]]) that is not the last segment'
        : `has a malformed optional segment (${optional[0]})`);
    }
    route = `${segments.slice(0, -1).join('/')}/:${last![1]}?`;
  }
  route = route
    .replace(/\[\.\.\.([^\]]+)\]/g, ':$1{.+}') // catch-all includes slashes
    .replace(/\[([^\]]+)\]/g, ':$1'); // dynamic [name] -> :name
  if (route === '/index') return '/';
  return route || '/';
}

/** A pattern without the mark of its optional last segment: `/posts/:id?` -> `/posts/:id`. */
export function requiredRoutePattern(pattern: string): string {
  return pattern.endsWith('?') ? pattern.slice(0, -1) : pattern;
}

/**
 * Specificity rank of a single path segment, used to order route registration.
 * Lower = more specific (registered first so it wins during matching).
 *   - literal segment (e.g. `users`):  0
 *   - param segment    (e.g. `:id`, `:id?`): 1
 *   - catch-all        (e.g. `:x{.+}`): 2
 *
 * Hono's RegExpRouter lets an earlier-registered param route shadow a later
 * static sibling at the same path position — so `/dashboard/users/:id`
 * registered before `/dashboard/users/new` captures `new` as `id`. Registering
 * more-specific (literal) routes first prevents that. Verified by repro:
 * glob order is lexicographic (`[id]` sorts before `new`), so without this
 * sort, every `[dir]/new` + `[dir]/[id]` pair is broken.
 */
function segmentSpecificity(segment: string): number {
  if (!segment) return 0;
  if (segment.endsWith('*') || segment.endsWith('{.+}')) return 2;
  if (segment.startsWith(':')) return 1; // param :name
  return 0; // literal
}

/**
 * Compare two HTTP route patterns for registration order. Returns negative
 * when `a` is more specific and should be registered first.
 *
 * Comparison walks segments left to right. At the first diverging segment the
 * one with the lower specificity rank wins; ties fall back to lexicographic
 * order (stable, deterministic regardless of glob insertion order). Shorter
 * paths sort before longer ones when all shared segments are equal, so
 * `/dashboard/users` precedes `/dashboard/users/:id`. For the same reason an
 * index page at `/posts` precedes `/posts/:id?` and answers `/posts`.
 */
export function compareHttpRoutes(a: string, b: string): number {
  const sa = a.split('/');
  const sb = b.split('/');
  const len = Math.min(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    if (sa[i] === sb[i]) continue;
    const rankDiff = segmentSpecificity(sa[i]) - segmentSpecificity(sb[i]);
    if (rankDiff !== 0) return rankDiff;
    return sa[i] < sb[i] ? -1 : 1;
  }
  return sa.length - sb.length;
}

function routeGroupCount(filePath: string): number {
  return filePath.match(/\/\([^)]+\)/g)?.length ?? 0;
}

/**
 * Canonical collision key for a public page route. Parameter names do not
 * affect matching, so `[id]` and `[slug]` at the same position collide just
 * like two routes made identical by removing route groups.
 */
function pageRouteCollisionKey(filePath: string): string {
  // `[...slug]` becomes `:slug{.+}` and `[id]` becomes `:id`; they match
  // different requests, so only same-kind parameters collide. An optional
  // `[[id]]` (`:id?`) collides with a sibling `[id]`: both answer `/x/42`.
  return filePathToHttpRoute(filePath).replace(/:[^/]+/g, (param) =>
    param.endsWith('{.+}') ? ':*' : ':param');
}

/**
 * Resolve page files to the single component that owns each public route.
 * A file with fewer route-group segments is more direct and wins. If the
 * highest-priority candidates are still tied, there is no safe implicit
 * choice, so fail with both source paths instead of depending on glob order.
 */
export function resolvePageRouteFiles(pageKeys: string[]): string[] {
  const candidates = new Map<string, string[]>();
  const boundaries: string[] = [];
  for (const path of pageKeys) {
    const kind = classifyRoute(filePathToHttpRoute(path));
    if (kind === '404' || kind === 'error') {
      // These components have source identities, not competing public URLs.
      boundaries.push(path);
      continue;
    }
    const key = pageRouteCollisionKey(path);
    const paths = candidates.get(key) ?? [];
    paths.push(path);
    candidates.set(key, paths);
  }

  const resolved: string[] = [...new Set(boundaries)];
  for (const [route, paths] of candidates) {
    paths.sort((a, b) => routeGroupCount(a) - routeGroupCount(b) || a.localeCompare(b));
    const winningGroupCount = routeGroupCount(paths[0]!);
    const tied = paths.filter((path) => routeGroupCount(path) === winningGroupCount);
    if (tied.length > 1) {
      throw new Error(
        `[Cossack] Duplicate page route "${route}": ${tied.join(' and ')} have equal precedence. ` +
        'Remove one route or place the lower-priority route inside an additional route group.',
      );
    }
    resolved.push(paths[0]!);
  }
  return resolved.sort();
}

export interface NotFoundSelection {
  path: string;
  params: Record<string, string>;
  /** Matching source scope, or the common source ancestor of equally ranked scopes. */
  scope: string;
  ambiguous: boolean;
}

function prefixMatcher(pattern: string) {
  const names: string[] = [];
  const ranks: number[] = [];
  const segments = pattern === '/' ? [] : pattern.slice(1).split('/');
  const expression = segments.map((segment, index) => {
    if (!segment.startsWith(':')) { ranks.push(0); return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`; }
    const catchAll = segment.endsWith('{.+}');
    const optional = segment.endsWith('?');
    names.push(segment.slice(1, catchAll ? -4 : optional ? -1 : undefined)); ranks.push(catchAll ? 2 : 1);
    // An optional segment (always the last) also matches the path without it; at the root that path is `/`.
    if (optional) return index === 0 ? '/([^/]+)?' : '(?:/([^/]+))?';
    return catchAll ? '/(.+)' : '/([^/]+)';
  }).join('');
  const regex = expression ? new RegExp(`^${expression}(?=/|$)`) : /^/;
  return { ranks, expression: expression ? `^${expression}` : '^/', match(pathname: string) {
    const matched = regex.exec(pathname);
    if (!matched) return null;
    const params: Record<string, string> = Object.create(null);
    names.forEach((name, index) => {
      if (matched[index + 1] === undefined) return; // an absent optional segment
      try { params[name] = decodeURIComponent(matched[index + 1]!); }
      catch { params[name] = matched[index + 1]!; } // Like Hono, retain malformed escapes for the owning guard.
    });
    return { params, depth: matched[0].split('/').filter(Boolean).length };
  } };
}

/**
 * The route file a public path reaches, in the router's registration order (most
 * specific pattern first), or `null`. Boundaries are not addressable and never match.
 */
export function createRouteMatcher(pageKeys: readonly string[]): (pathname: string) => string | null {
  const routes = resolvePageRouteFiles([...pageKeys])
    .map(path => ({ path, pattern: filePathToHttpRoute(path) }))
    .filter(route => { const kind = classifyRoute(route.pattern); return kind !== '404' && kind !== 'error'; })
    .sort((a, b) => compareHttpRoutes(a.pattern, b.pattern))
    .map(route => ({ path: route.path, regex: new RegExp(`${prefixMatcher(route.pattern).expression}$`) }));
  return pathname => {
    // Like Hono: the path is matched decoded (reserved characters kept), and one trailing slash is dropped.
    let path = pathname;
    try { path = decodeURI(pathname); } catch { /* Malformed escapes are matched as written. */ }
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return routes.find(route => route.regex.test(path))?.path ?? null;
  };
}

/**
 * Resolve unknown public paths through effective source branches, including
 * groups and parameter directories. Equal owners use their common source
 * ancestor; a public pathname cannot choose an arbitrary private group.
 * Compile once when the static registry is constructed, never during request I/O.
 */
export function createNotFoundResolver(pageKeys: readonly string[]) {
  const effective = resolvePageRouteFiles([...pageKeys]);
  const branches = effective.filter(path => classifyRoute(filePathToHttpRoute(path)) !== 'error').map(path => {
    const boundary = classifyRoute(filePathToHttpRoute(path)) === '404';
    const parts = path.slice('/src/pages/'.length).split('/');
    const directories = boundary ? parts.slice(0, -2) : parts.slice(0, -1);
    const scopes = Array.from({ length: directories.length + 1 }, (_, depth) => {
      const directory = directories.slice(0, depth).join('/');
      const source = `/src/pages/${directory ? `${directory}/` : ''}index.ts`;
      return { source, directoryDepth: depth, ...prefixMatcher(filePathToHttpRoute(source)) };
    });
    if (!boundary) scopes.push({ source: path, directoryDepth: directories.length, ...prefixMatcher(filePathToHttpRoute(path)) });
    return { groups: routeGroupCount(path), scopes };
  });
  type Match = { source: string; params: Record<string, string>; depth: number; ranks: number[]; groups: number };
  const compare = (a: Match, b: Match) => {
    if (a.depth !== b.depth) return b.depth - a.depth;
    for (let i = 0; i < Math.min(a.ranks.length, b.ranks.length); i++) if (a.ranks[i] !== b.ranks[i]) return a.ranks[i]! - b.ranks[i]!;
    return a.groups - b.groups;
  };
  return (pathname: string): NotFoundSelection | null => {
    if (!pathname.startsWith('/')) return null;
    const matches: Match[] = [];
    for (const branch of branches) {
      let best: (Match & { directoryDepth: number }) | null = null;
      for (const scope of branch.scopes) {
        const matched = scope.match(pathname);
        if (matched && (!best || matched.depth > best.depth || matched.depth === best.depth && scope.directoryDepth >= best.directoryDepth)) {
          best = { source: scope.source, ranks: scope.ranks, directoryDepth: scope.directoryDepth, groups: branch.groups, ...matched };
        }
      }
      if (best) matches.push(best);
    }
    matches.sort(compare);
    if (!matches.length) return null;
    const ranked = matches.filter(match => compare(match, matches[0]!) === 0);
    const directoryOf = (match: Match) => match.source.split('/').slice(0, -1).join('/');
    // An explicit descendant namespace owns a file route's otherwise equal
    // prefix. Disjoint groups remain ambiguous and use their common ancestor.
    const winners = ranked.filter(match => !ranked.some(other => directoryOf(other).startsWith(directoryOf(match) + '/')));
    const directories = winners.map(match => match.source.split('/').slice(0, -1));
    const common = [...directories[0]!];
    for (const directory of directories.slice(1)) {
      let length = 0;
      while (length < common.length && common[length] === directory[length]) length++;
      common.length = length;
    }
    const scope = common.join('/');
    const anchor = `${scope}/index.ts`;
    const path = resolveNearestSpecialPage(anchor, effective, '404');
    if (!path) return null;
    const ambiguous = directories.some(directory => directory.join('/') !== scope);
    const params = ambiguous ? prefixMatcher(filePathToHttpRoute(anchor)).match(pathname)?.params ?? {} : winners[0]!.params;
    return { path, params, scope, ambiguous };
  };
}

export interface RouteIdMaps {
  /** component route id (cmp_N) -> filePath */
  routeIdMap: Map<string, string>;
  /** filePath -> component route id (cmp_N) */
  routePathToIdMap: Map<string, string>;
  /** routePath -> filePath */
  routePathToFilePathMap: Map<string, string>;
}

/**
 * Shared context passed to the transport handlers (WebSocket, SSE, upload) and
 * the SSR router. Declared once here so the three transport modules and the
 * router agree on its shape (previously each transport redeclared its own
 * copy, and two of them were unused shadows).
 */
export interface RouterContext {
  routeIdMap: Map<string, string>;
  routePathToIdMap: Map<string, string>;
  routePathToFilePathMap: Map<string, string>;
  pages: Record<string, any>;
  layouts: Record<string, any>;
  /** Development: load the modules of these pages before reading them from `pages` (see the router). */
  loadPages?: (paths: readonly (string | undefined)[]) => Promise<void>;
  /** Route key -> plugin name for plugin pages and layouts (see {@link resolveLayoutPaths}). */
  owners?: Readonly<Record<string, string>>;
  /** Allowed Origin values for transport requests. Defaults to same-origin. */
  allowedOrigins?: string[];
  /** Request-body limits for `/crpc` and `/upload`. */
  rpcBodyLimits?: import('./transports/http.js').RpcBodyLimits;
  /** The application's `rpc.maxResponseBytes`, 1 MiB by default. */
  rpcResponseLimit?: number;
  /** Resolve framework-owned runtime identity for reconstructed components. */
  runtimeInfo?: () => Promise<import('@cossackframework/core').CossackRuntimeInfo>;
  /** Page and enclosing layout guards, also enforced on transport endpoints. */
  getMiddlewares?: (componentPath: string) => import('hono').MiddlewareHandler[];
  /**
   * Realtime child components by build-time registry id
   * (`virtual:cossack-realtime-components`). The server builds them from this
   * registry only; a client names an id, never a module.
   */
  realtimeComponents?: Record<string, new () => import('@cossackframework/core').Cossack>;
}

/**
 * Compute the `<link rel="modulepreload">` hrefs for a page: the page chunk,
 * the chunks of the layouts it renders in, their transitive imports, and the
 * entry-client's transitive imports (excluding entry-client itself, which is
 * already discovered via the `<script>` tag). Without the layouts, a layout's
 * chunk and its imports were found only once the page's code ran: a second
 * round of requests before the page could hydrate.
 *
 * The build manifest is keyed by a module's real path. `sources` maps a route
 * key to it where they differ (a plugin's page or layout); other keys are
 * their own path.
 *
 * Shared by the SSR router and the SSG renderer so their output matches.
 * Returns `[]` in dev (Vite serves modules directly) and for empty page paths.
 */
export function getModulePreloads(mfest: Record<string, any>, pagePath: string, layoutPaths: readonly string[] = [], sources: Readonly<Record<string, string>> = {}): string[] {
  if (!pagePath) return [];
  if (import.meta.env && import.meta.env.DEV) return [];

  const manifestKey = (routeKey: string) => (sources[routeKey] ?? routeKey).replace(/^\//, '');
  const collected = new Set<string>();

  const collect = (key: string) => {
    const entry = mfest[key];
    if (!entry) return;
    if (entry.file && !collected.has(entry.file)) {
      collected.add(entry.file);
    }
    if (entry.imports) {
      for (const imp of entry.imports) {
        if (!collected.has(imp)) collect(imp);
      }
    }
  };

  collect(manifestKey(pagePath));
  for (const layoutPath of layoutPaths) collect(manifestKey(layoutPath));

  const entryClient = mfest['src/client/entry-client.ts'];
  if (entryClient?.imports) {
    for (const imp of entryClient.imports) collect(imp);
  }

  const entryClientFile = entryClient?.file;
  const hrefs: string[] = [];
  for (const key of collected) {
    const entry = mfest[key];
    if (entry?.file) {
      if (entry.file !== entryClientFile) hrefs.push(`/${entry.file}`);
    } else if (key.startsWith('assets/')) {
      if (key !== entryClientFile) hrefs.push(`/${key}`);
    }
  }
  return hrefs;
}

/**
 * Compute deterministic component route IDs from the sorted set of page +
 * layout file paths. Keys are sorted lexicographically and assigned
 * `cmp_${index.toString(36)}`. The global App component receives the reserved
 * {@link APP_ROUTE_ID} (it is NOT a `cmp_N` id).
 */
export function computeRouteIds(pageKeys: string[], layoutKeys: string[]): RouteIdMaps {
  const routeIdMap = new Map<string, string>();
  const routePathToIdMap = new Map<string, string>();
  const routePathToFilePathMap = new Map<string, string>();

  // Register the App component (global component) with a special ID.
  routeIdMap.set(APP_ROUTE_ID, APP_FILE_PATH);

  const resolvedPageKeys = resolvePageRouteFiles(pageKeys);
  [...resolvedPageKeys, ...layoutKeys].sort().forEach((path, index) => {
    const id = `cmp_${index.toString(36)}`;
    routeIdMap.set(id, path);
    routePathToIdMap.set(path, id);
  });

  // Public route paths identify pages. Preserve the old layout fallback only
  // when no page owns that path, so a colocated layout can never overwrite the
  // page selected by SSR and the browser.
  for (const path of resolvedPageKeys) {
    const kind = classifyRoute(filePathToHttpRoute(path));
    if (kind !== '404' && kind !== 'error') routePathToFilePathMap.set(filePathToRoutePath(path), path);
  }
  for (const path of [...layoutKeys].sort()) {
    const routePath = filePathToRoutePath(path);
    if (!routePathToFilePathMap.has(routePath)) {
      routePathToFilePathMap.set(routePath, path);
    }
  }

  return { routeIdMap, routePathToIdMap, routePathToFilePathMap };
}

/** Shape of the `cossack-routes.json` manifest emitted by the Vite plugin. */
export interface RoutesManifest {
  /** Reserved App route id. */
  appRouteId: string;
  /** All page file paths (sorted). */
  pageKeys: string[];
  /** All layout file paths (sorted). */
  layoutKeys: string[];
  /** filePath -> component route id (cmp_N). */
  filePathToId: Record<string, string>;
  /** Structural facts only. Source decorators and executable policies are not inferred here. */
  routes: RouteDescriptor[];
  /** Route keys of functional HTTP handler modules outside `/api`, classified by their syntax. */
  handlers?: string[];
  /** Route key to real source path, where the module is not at the key: a plugin's or a mounted package's page. */
  sources?: Record<string, string>;
  /** Route key to the mounted package that serves it. */
  packages?: Record<string, string>;
  /** Route key to the package import specifier of its module, for a served file the package exports. */
  specifiers?: Record<string, string>;
}

export interface RouteDescriptor {
  /** Public bracket-form identity, with route groups removed. */
  name: string;
  pattern: string;
  filePath: string;
  routeId: string;
  /** `api` is an HTTP endpoint: a module under `/api`, or a functional handler module at any path. */
  kind: RouteKind;
  addressable: boolean;
  parameters: RouteParameter[];
  /** Source layout ancestry. Functional HTTP handlers do not execute component layouts. */
  layoutPaths: string[];
  errorBoundary: string | null;
  notFoundBoundary: string | null;
}

export interface RoutesManifestOptions {
  /**
   * Route keys of page modules whose syntax is a functional HTTP handler rather
   * than a component (see `route-codegen`). They are endpoints at any path.
   */
  handlers?: Iterable<string>;
  /** Plugin that owns each route or layout key, so plugin layouts and boundaries cover only its own pages, as in the router. */
  owners?: Readonly<Record<string, string>>;
}

/**
 * Build a serializable {@link RoutesManifest} from computed maps, suitable for
 * writing to disk by the Vite plugin and consuming by the SSG CLI.
 */
export function buildRoutesManifest(pageKeys: string[], layoutKeys: string[], maps: RouteIdMaps, options: RoutesManifestOptions = {}): RoutesManifest {
  const filePathToId: Record<string, string> = {};
  for (const [path, id] of maps.routePathToIdMap.entries()) {
    filePathToId[path] = id;
  }
  const handlers = new Set(options.handlers ?? []);
  return {
    appRouteId: APP_ROUTE_ID,
    pageKeys: resolvePageRouteFiles(pageKeys),
    layoutKeys: [...layoutKeys].sort(),
    filePathToId,
    ...(handlers.size ? { handlers: [...handlers].sort() } : {}),
    routes: resolvePageRouteFiles(pageKeys).map(filePath => {
      const pattern = filePathToHttpRoute(filePath);
      const kind = classifyRouteModule(pattern, handlers.has(filePath));
      return {
        name: filePathToRoutePath(filePath), pattern, filePath,
        routeId: filePathToId[filePath]!, kind,
        addressable: kind !== '404' && kind !== 'error',
        parameters: routeParameters(pattern),
        layoutPaths: resolveLayoutPaths(filePath, layoutKeys, options.owners),
        errorBoundary: resolveNearestSpecialPage(filePath, pageKeys, 'error', options.owners),
        notFoundBoundary: resolveNearestSpecialPage(filePath, pageKeys, '404', options.owners),
      };
    }),
  };
}
