import { Cossack } from '@cossackframework/core';
import { TrieRouter } from 'hono/router/trie-router';
import { APP_FILE_PATH, classifyRoute, compareHttpRoutes, filePathToHttpRoute, resolveLayoutPaths, resolvePageRouteFiles, routeParameters, type RouterContext } from '../route-ids.js';
import { getModuleDefault } from '../module-default.js';

// The page, layout and params come from the client, so accept only what the router can produce.

type TargetContext = Pick<RouterContext, 'routeIdMap' | 'pages' | 'layouts' | 'owners'>;

export interface ServiceRpcTarget {
    ownerPath: string;
    slot: string;
    pagePath: string;
    params: Record<string, string>;
}

export interface ComponentRpcTarget {
    componentPath: string;
    guardPath: string;
    params: Record<string, string>;
}

const PARAMETER_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const isDotSegment = (segment: string) => segment === '.' || segment === '..';

export const isPage = (ctx: TargetContext, path: string) => {
    if (!Object.hasOwn(ctx.pages, path)) return false;
    const Page = getModuleDefault(ctx.pages[path]);
    return typeof Page === 'function' && Page.prototype instanceof Cossack;
};

export function resolveServiceRpcTarget(ctx: TargetContext, body: Record<string, unknown>): ServiceRpcTarget | undefined {
    const service = body.service as { ownerRouteId?: unknown; slot?: unknown } | undefined;
    if (!service || typeof service !== 'object' || typeof service.ownerRouteId !== 'string' || typeof service.slot !== 'string') return undefined;
    const ownerPath = ctx.routeIdMap.get(service.ownerRouteId);
    if (!ownerPath || !Object.hasOwn(ctx.layouts, ownerPath)) return undefined;
    if (typeof body.componentRouteId !== 'string') return undefined;
    const pagePath = ctx.routeIdMap.get(body.componentRouteId);
    if (!pagePath || !isPage(ctx, pagePath)) return undefined;
    if (!resolveLayoutPaths(pagePath, Object.keys(ctx.layouts), ctx.owners).includes(ownerPath)) return undefined;
    const params = checkPageRouteParams(ctx, pagePath, body.pageParams);
    return params && { ownerPath, slot: service.slot, pagePath, params };
}

export function resolveComponentRpcTarget(ctx: TargetContext, body: Record<string, unknown>):
    { target: ComponentRpcTarget } | { error: 'component' | 'params' } {
    const componentPath = typeof body.componentRouteId === 'string' ? ctx.routeIdMap.get(body.componentRouteId) : undefined;
    if (!componentPath) return { error: 'component' };
    if (componentPath === APP_FILE_PATH) return { target: { componentPath, guardPath: componentPath, params: {} } };
    let pagePath = componentPath;
    if (Object.hasOwn(ctx.layouts, componentPath)) {
        const page = typeof body.pageRouteId === 'string' ? ctx.routeIdMap.get(body.pageRouteId) : undefined;
        if (!page || !isPage(ctx, page) || !resolveLayoutPaths(page, Object.keys(ctx.layouts), ctx.owners).includes(componentPath)) {
            return { error: 'params' };
        }
        pagePath = page;
    } else if (!Object.hasOwn(ctx.pages, componentPath)) {
        return { error: 'component' };
    }
    const params = checkPageRouteParams(ctx, pagePath, body.pageParams ?? {});
    return params ? { target: { componentPath, guardPath: pagePath, params } } : { error: 'params' };
}

interface RouteShape { pattern: string; kind: ReturnType<typeof classifyRoute>; declared: ReturnType<typeof routeParameters> }
const routeShapes = new Map<string, RouteShape>();

/** The keys are files of the application, so the map stays small. */
function routeShape(filePath: string): RouteShape {
    let shape = routeShapes.get(filePath);
    if (!shape) {
        const pattern = filePathToHttpRoute(filePath);
        routeShapes.set(filePath, shape = { pattern, kind: classifyRoute(pattern), declared: routeParameters(pattern) });
    }
    return shape;
}

export function checkRouteParams(componentPath: string, value: unknown, layout = false): Record<string, string> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    let shape: RouteShape;
    try { shape = routeShape(layout ? componentPath.replace(/\/layout\.ts$/, '/index.ts') : componentPath); }
    catch { return undefined; }
    const { declared, kind } = shape;
    const supplied = Reflect.ownKeys(value);
    const params: Record<string, string> = Object.create(null);
    for (const key of supplied) {
        if (typeof key !== 'string' || !PARAMETER_NAME.test(key)) return undefined;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !('value' in descriptor) || typeof descriptor.value !== 'string' || !descriptor.value) return undefined;
        if (isDotSegment(descriptor.value)) return undefined;
        params[key] = descriptor.value;
    }
    for (const { name, catchAll, optional } of declared) {
        const param = params[name];
        if (param === undefined) { if (optional) continue; return undefined; }
        if (catchAll && param.split('/').some(isDotSegment)) return undefined;
    }
    if (kind === 'api') return undefined;
    if (kind === 'page' && !layout && supplied.some(key => !declared.some(({ name }) => name === key))) return undefined;
    return { ...params };
}

const pageMatchers = new WeakMap<object, TrieRouter<string>>();

function pageMatcher(pages: Record<string, unknown>): TrieRouter<string> {
    let matcher = pageMatchers.get(pages);
    if (!matcher) {
        matcher = new TrieRouter<string>();
        const routes = resolvePageRouteFiles(Object.keys(pages))
            .map(path => ({ path, pattern: filePathToHttpRoute(path) }))
            .filter(({ pattern }) => classifyRoute(pattern) === 'page')
            .sort((a, b) => compareHttpRoutes(a.pattern, b.pattern));
        for (const { path, pattern } of routes) matcher.add('GET', pattern, path);
        pageMatchers.set(pages, matcher);
    }
    return matcher;
}

function routePathFor(pattern: string, params: Record<string, string>): string | undefined {
    const encode = (value: string) => decodeURI(encodeURIComponent(value));
    try {
        return pattern.split('/').flatMap(segment => {
            const match = /^:([^{}?]+)(\{\.\+\}|\?)?$/.exec(segment);
            if (!match) return [segment];
            const value = params[match[1]];
            if (value === undefined) return [];
            return [match[2] === '{.+}' ? value.split('/').map(encode).join('/') : encode(value)];
        }).join('/') || '/';
    } catch { return undefined; }
}

/** Refuses params of another page, such as `team: 'new'` when `/teams/new` exists. */
export function checkPageRouteParams(ctx: Pick<TargetContext, 'pages'>, pagePath: string, value: unknown): Record<string, string> | undefined {
    const params = checkRouteParams(pagePath, value);
    if (!params) return undefined;
    const { pattern, kind } = routeShape(pagePath);
    if (kind !== 'page') return params;
    const path = routePathFor(pattern, params);
    if (path === undefined) return undefined;
    const winner = pageMatcher(ctx.pages).match('GET', path)[0][0]?.[0];
    return winner === pagePath ? params : undefined;
}
