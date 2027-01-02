import type { RouteParameter } from '@cossackframework/core';
import { routeParameters, __textHash } from '@cossackframework/core/routes';
export { routeParameters };

export const APP_ROUTE_ID = 'cossack_app';
export const APP_FILE_PATH = '/src/App';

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

export function classifyRoute(pattern: string): RouteKind {
  if (pattern.endsWith('/404')) return '404';
  if (pattern.endsWith('/error')) return 'error';
  if (pattern === '/api' || pattern.startsWith('/api/')) return 'api';
  return 'page';
}

export function classifyRouteModule(pattern: string, functionalHandler: boolean): RouteKind {
  const kind = classifyRoute(pattern);
  return kind === 'page' && functionalHandler ? 'api' : kind;
}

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

export function filePathToRoutePath(filePath: string): string {
  const route = filePath
    .replace('/src/pages/', '/')
    .replace('/index.ts', '')
    // Strip `/index.mdx` before `/index.md`, or an `x` stays behind.
    .replace('/index.mdx', '')
    .replace('/index.md', '')
    .replace(/\.(ts|md|mdx)$/, '')
    .replace(/\/\([^)]+\)/g, '');

  if (route === '/index' || route === '') {
    return '/';
  }
  return route;
}

/** `/src/pages/docs/[...slug]/index.ts` -> `/docs/:slug{.+}`
`/src/pages/posts/[[id]]/index.ts` -> `/posts/:id?` */
export function filePathToHttpRoute(filePath: string): string {
  let route = filePath
    .replace('/src/pages', '')
    .replace(/\.(ts|js|md|mdx)$/, '')
    .replace(/\/index$/, '')
    .replace(/\/\([^)]+\)/g, '');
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
    .replace(/\[\.\.\.([^\]]+)\]/g, ':$1{.+}')
    .replace(/\[([^\]]+)\]/g, ':$1');
  if (route === '/index') return '/';
  return route || '/';
}

export function requiredRoutePattern(pattern: string): string {
  return pattern.endsWith('?') ? pattern.slice(0, -1) : pattern;
}

/** Lower is more specific. In Hono an earlier `:id` route hides a later `new` route. */
function segmentSpecificity(segment: string): number {
  if (!segment) return 0;
  if (segment.endsWith('*') || segment.endsWith('{.+}')) return 2;
  if (segment.startsWith(':')) return 1;
  return 0;
}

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

function pageRouteCollisionKey(filePath: string): string {
  return filePathToHttpRoute(filePath).replace(/:[^/]+/g, (param) =>
    param.endsWith('{.+}') ? ':*' : ':param');
}

export function resolvePageRouteFiles(pageKeys: string[]): string[] {
  const candidates = new Map<string, string[]>();
  const boundaries: string[] = [];
  for (const path of pageKeys) {
    const kind = classifyRoute(filePathToHttpRoute(path));
    if (kind === '404' || kind === 'error') {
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
    if (optional) return index === 0 ? '/([^/]+)?' : '(?:/([^/]+))?';
    return catchAll ? '/(.+)' : '/([^/]+)';
  }).join('');
  const regex = expression ? new RegExp(`^${expression}(?=/|$)`) : /^/;
  return { ranks, expression: expression ? `^${expression}` : '^/', match(pathname: string) {
    const matched = regex.exec(pathname);
    if (!matched) return null;
    const params: Record<string, string> = Object.create(null);
    names.forEach((name, index) => {
      if (matched[index + 1] === undefined) return;
      try { params[name] = decodeURIComponent(matched[index + 1]!); }
      catch { params[name] = matched[index + 1]!; }
    });
    return { params, depth: matched[0].split('/').filter(Boolean).length };
  } };
}

export function createRouteMatcher(pageKeys: readonly string[]): (pathname: string) => string | null {
  const routes = resolvePageRouteFiles([...pageKeys])
    .map(path => ({ path, pattern: filePathToHttpRoute(path) }))
    .filter(route => { const kind = classifyRoute(route.pattern); return kind !== '404' && kind !== 'error'; })
    .sort((a, b) => compareHttpRoutes(a.pattern, b.pattern))
    .map(route => ({ path: route.path, regex: new RegExp(`${prefixMatcher(route.pattern).expression}$`) }));
  return pathname => {
    let path = pathname;
    try { path = decodeURI(pathname); } catch { }
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return routes.find(route => route.regex.test(path))?.path ?? null;
  };
}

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
  routeIdMap: Map<string, string>;
  routePathToIdMap: Map<string, string>;
  routePathToFilePathMap: Map<string, string>;
}

export interface RouterContext {
  routeIdMap: Map<string, string>;
  routePathToIdMap: Map<string, string>;
  routePathToFilePathMap: Map<string, string>;
  pages: Record<string, any>;
  layouts: Record<string, any>;
  loadPages?: (paths: readonly (string | undefined)[]) => Promise<void>;
  owners?: Readonly<Record<string, string>>;
  /** Allowed Origin values for transport requests. Defaults to the same origin. */
  allowedOrigins?: string[];
  rpcBodyLimits?: import('./transports/http.js').RpcBodyLimits;
  rpcResponseLimit?: number;
  runtimeInfo?: () => Promise<import('@cossackframework/core').CossackRuntimeInfo>;
  getMiddlewares?: (componentPath: string) => import('hono').MiddlewareHandler[];
  realtimeComponents?: Record<string, new () => import('@cossackframework/core').Cossack>;
}

/** Layout chunks are included, or they load in a second round of requests. */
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

export function computeRouteIds(pageKeys: string[], layoutKeys: string[]): RouteIdMaps {
  const routeIdMap = new Map<string, string>();
  const routePathToIdMap = new Map<string, string>();
  const routePathToFilePathMap = new Map<string, string>();

  routeIdMap.set(APP_ROUTE_ID, APP_FILE_PATH);

  const resolvedPageKeys = resolvePageRouteFiles(pageKeys);
  // The ID depends on the path only, so an open tab cannot reach another page after a deployment.
  for (const path of [...resolvedPageKeys, ...layoutKeys].sort()) {
    let id = `cmp_${__textHash(path)}`;
    while (routeIdMap.has(id)) id += '_';
    routeIdMap.set(id, path);
    routePathToIdMap.set(path, id);
  }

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

export interface RoutesManifest {
  appRouteId: string;
  pageKeys: string[];
  layoutKeys: string[];
  filePathToId: Record<string, string>;
  routes: RouteDescriptor[];
  handlers?: string[];
  sources?: Record<string, string>;
  packages?: Record<string, string>;
  specifiers?: Record<string, string>;
}

export interface RouteDescriptor {
  name: string;
  pattern: string;
  filePath: string;
  routeId: string;
  kind: RouteKind;
  addressable: boolean;
  parameters: RouteParameter[];
  layoutPaths: string[];
  errorBoundary: string | null;
  notFoundBoundary: string | null;
}

export interface RoutesManifestOptions {
  handlers?: Iterable<string>;
  owners?: Readonly<Record<string, string>>;
}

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

export const ssgNotSelected = (file: string) => ({ routePath: filePathToRoutePath(file), sourceFile: file,
  durationMs: 0, status: 'skipped' as const, diagnostic: { code: 'COSSACK_SSG_NOT_SELECTED',
    message: 'Source is not selected for static page generation.' } });
