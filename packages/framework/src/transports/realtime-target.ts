import type { Cossack, PageOptions } from '@cossackframework/core';
import type { MiddlewareHandler } from 'hono';
import { resolveLayoutPaths, type RouterContext } from '../route-ids.js';
import { getModuleDefault } from '../module-default.js';
import { isRealtimeOwner, type RealtimeOwner } from '../realtime-scope.js';
import { checkPageRouteParams, isPage } from './rpc-target.js';

// Everything in the upgrade query comes from the client, so check the owner, page and params.

export type RealtimeTargetContext = Pick<RouterContext, 'routeIdMap' | 'routePathToFilePathMap' | 'pages' | 'layouts' | 'owners' | 'realtimeComponents'>;

export interface RealtimeConnectionTarget {
    owner: RealtimeOwner;
    Component: new () => Cossack;
    guardPath: string;
    pagePath: string;
    params: Record<string, string>;
}

export type RealtimeTargetResult =
    | { target: RealtimeConnectionTarget }
    | { error: 'owner' | 'params' | 'transport'; status: 400 | 404; message: string };

const ownerError = (message: string): RealtimeTargetResult => ({ error: 'owner', status: 404, message });
const paramsError: RealtimeTargetResult = { error: 'params', status: 400, message: 'Invalid WebSocket route params' };
const transportError: RealtimeTargetResult = { error: 'transport', status: 400, message: 'The WebSocket target is not a realtime owner' };

function componentClass(module: unknown): (new () => Cossack) | undefined {
    const Component = module && getModuleDefault(module as object);
    return typeof Component === 'function' ? Component as new () => Cossack : undefined;
}

function optionsOf(Component: Function): PageOptions | undefined {
    return Reflect.getMetadata('page:options', Component) as PageOptions | undefined;
}

function parseParams(encoded: string | undefined): unknown {
    if (encoded === undefined) return {};
    try { return JSON.parse(encoded); } catch { return undefined; }
}

export function realtimeComponentClass(ctx: Pick<RouterContext, 'realtimeComponents'>, id: string): (new () => Cossack) | undefined {
    const registry = ctx.realtimeComponents;
    if (!registry || !Object.hasOwn(registry, id)) return undefined;
    const Component = registry[id];
    return typeof Component === 'function' ? Component : undefined;
}

export function resolveRealtimeConnection(ctx: RealtimeTargetContext, query: (name: string) => string | undefined): RealtimeTargetResult {
    const layoutRouteId = query('layout');
    const componentId = query('component');
    if (layoutRouteId !== undefined && componentId !== undefined) return ownerError('A WebSocket upgrade names one realtime owner');

    if (layoutRouteId === undefined && componentId === undefined) {
        const routePath = query('routePath') || query('componentPath');
        if (!routePath) return { error: 'owner', status: 400, message: 'routePath query parameter is required' };
        const pagePath = ctx.routePathToFilePathMap.get(routePath) ?? routePath;
        if (!isPage(ctx, pagePath)) return ownerError('Component not found');
        const Component = componentClass(ctx.pages[pagePath])!;
        const options = optionsOf(Component);
        if (!isRealtimeOwner('page', options)) return transportError;
        const params = checkPageRouteParams(ctx, pagePath, parseParams(query('params')));
        if (!params) return paramsError;
        return { target: { owner: { kind: 'page', id: pagePath, options }, Component, guardPath: pagePath, pagePath, params } };
    }

    const pageRouteId = query('page');
    const pagePath = pageRouteId === undefined ? undefined : ctx.routeIdMap.get(pageRouteId);
    if (!pagePath || !isPage(ctx, pagePath)) return paramsError;
    const params = checkPageRouteParams(ctx, pagePath, parseParams(query('params')));
    if (!params) return paramsError;

    if (layoutRouteId !== undefined) {
        const layoutPath = ctx.routeIdMap.get(layoutRouteId);
        if (!layoutPath || !Object.hasOwn(ctx.layouts, layoutPath)) return ownerError('Layout not found');
        if (!resolveLayoutPaths(pagePath, Object.keys(ctx.layouts), ctx.owners).includes(layoutPath)) return paramsError;
        const Component = componentClass(ctx.layouts[layoutPath]);
        if (!Component) return ownerError('Layout not found');
        const options = optionsOf(Component);
        if (!isRealtimeOwner('layout', options)) return transportError;
        return { target: { owner: { kind: 'layout', id: layoutPath, options }, Component, guardPath: layoutPath, pagePath, params } };
    }

    const Component = realtimeComponentClass(ctx, componentId!);
    if (!Component) return ownerError('Realtime component not found');
    const options = optionsOf(Component);
    if (!isRealtimeOwner('component', options)) return transportError;
    return { target: { owner: { kind: 'component', id: componentId!, options }, Component, guardPath: pagePath, pagePath, params } };
}

export function realtimeOwnerMiddlewares(owner: RealtimeOwner): MiddlewareHandler[] {
    if (owner.kind !== 'component') return [];
    const declared = owner.options?.middlewares;
    return Array.isArray(declared) ? declared : [];
}
