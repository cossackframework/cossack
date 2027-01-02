import { getModuleDefault } from './module-default.js';
import { Cossack, type PageOptions } from '@cossackframework/core';
import { CossackDurableObject, type DurableObjectComponentRequest } from '@cossackframework/core/internal';
import type { Context, MiddlewareHandler } from 'hono';
import applicationRegistry from 'virtual:cossack-pages';
import realtimeRegistry from 'virtual:cossack-realtime-components';
import { computeRouteIds, resolveLayoutPaths, type RouteIdMaps } from './route-ids.js';
import { createChainedComponent } from './service-scope-chain.js';
import { realtimeConnectionScopeKey, type RealtimeOwner } from './realtime-scope.js';
import { realtimeOwnerMiddlewares } from './transports/realtime-target.js';
import { withDurableObjectSettings, withRealtimeAuthorization, type RealtimeIdentity, type RealtimeRequestSnapshot } from './realtime-context.js';
import { ensureRequestContextAlsWired } from './request-context-als.js';
import { pluginActivityGate } from './plugin-activity.js';
import type { SocketPeerAttachment } from '@cossackframework/core/internal';

let routeIds: RouteIdMaps | undefined;

const realtimeComponents = (): Record<string, unknown> => realtimeRegistry?.components ?? {};

function componentOf(module: unknown): (new () => Cossack) | undefined {
    const Component = module && getModuleDefault(module as object);
    return typeof Component === 'function' && Component.prototype instanceof Cossack ? Component as new () => Cossack : undefined;
}

export class AppDurableObject extends CossackDurableObject {
    constructor(state: DurableObjectState, env: any) {
        super(state, env);
        // Socket actions can run here before any HTTP request sets up the context.
        ensureRequestContextAlsWired();
    }

    async getComponentRegistry(componentPath?: string): Promise<Map<string, new () => Cossack>> {
        const registry = new Map<string, new () => Cossack>();
        await applicationRegistry.load?.([componentPath]);
        for (const [path, module] of Object.entries({ ...applicationRegistry.pages, ...applicationRegistry.layouts })) {
            const Component = componentOf(module);
            if (Component) registry.set(path, Component);
        }
        for (const [id, Component] of Object.entries(realtimeComponents())) {
            if (typeof Component === 'function' && Component.prototype instanceof Cossack) registry.set(id, Component as new () => Cossack);
        }
        return registry;
    }

    protected override async createComponent(Component: new () => Cossack, request: DurableObjectComponentRequest): Promise<Cossack> {
        routeIds ??= computeRouteIds(Object.keys(applicationRegistry.pages), Object.keys(applicationRegistry.layouts));
        const { context, user } = request;
        const component = Object.hasOwn(realtimeComponents(), request.componentPath);
        return createChainedComponent({
            component: Component, componentPath: request.componentPath, scopeKey: request.scopeKey,
            layouts: component ? {} : applicationRegistry.layouts, owners: applicationRegistry.owners, routePathToIdMap: routeIds.routePathToIdMap,
            facilities: { context, user, env: this.env },
            bootstrap: { context, user, env: this.env, page: request.page, skipInit: true, initialState: request.initialState },
        });
    }

    protected override withSettings<T>(operation: () => Promise<T>): Promise<T> {
        return withDurableObjectSettings(this.env, operation);
    }

    private peerAuthorization(peer: SocketPeerAttachment): { owner: RealtimeOwner; guardPath: string; middlewares: MiddlewareHandler[] } | undefined {
        const componentPath = peer.componentPath!;
        const pages = applicationRegistry.pages as Record<string, unknown>;
        const layouts = applicationRegistry.layouts as Record<string, unknown>;
        let kind: RealtimeOwner['kind'];
        let Component: (new () => Cossack) | undefined;
        if (Object.hasOwn(realtimeComponents(), componentPath)) {
            kind = 'component';
            const registered = realtimeComponents()[componentPath];
            Component = typeof registered === 'function' ? registered as new () => Cossack : undefined;
        } else if (Object.hasOwn(layouts, componentPath)) {
            kind = 'layout';
            Component = componentOf(layouts[componentPath]);
        } else if (Object.hasOwn(pages, componentPath)) {
            kind = 'page';
            Component = componentOf(pages[componentPath]);
        } else return undefined;
        if (!Component || (peer.owner ?? 'page') !== kind) return undefined;
        const guardPath = kind === 'layout' ? componentPath : peer.guardPath ?? componentPath;
        if (!Object.hasOwn(pages, guardPath) && !Object.hasOwn(layouts, guardPath)) return undefined;
        const owner: RealtimeOwner = { kind, id: componentPath, options: Reflect.getMetadata('page:options', Component) as PageOptions | undefined };
        const paths = new Set([...resolveLayoutPaths(guardPath, Object.keys(layouts), applicationRegistry.owners), guardPath]);
        const middlewares: MiddlewareHandler[] = [...paths].flatMap(path => {
            const GuardComponent = componentOf(pages[path] ?? layouts[path]);
            const declared = GuardComponent ? Reflect.getMetadata('page:options', GuardComponent)?.middlewares ?? [] : [];
            return Array.isArray(declared) ? declared : [];
        });
        const owners = applicationRegistry.owners ?? {};
        const plugins = new Set([...paths, componentPath].map(path => owners[path]).filter((owner): owner is string => typeof owner === 'string'));
        const gates = [...plugins].map(plugin => pluginActivityGate(plugin));
        return { owner, guardPath, middlewares: [...gates, ...middlewares, ...realtimeOwnerMiddlewares(owner)] };
    }

    protected override async authorizeWebSocketPeer(
        _client: WebSocket,
        peer: SocketPeerAttachment,
        operation: (context: Context) => Promise<void>,
    ): Promise<boolean> {
        if (!peer.request || !peer.componentPath || !peer.scopeKey) return false;
        await applicationRegistry.load?.([peer.componentPath, peer.guardPath]);
        const authorization = this.peerAuthorization(peer);
        if (!authorization) return false;
        const request = peer.request;
        const snapshot: RealtimeRequestSnapshot = {
            url: request.url,
            path: new URL(request.url).pathname,
            headers: request.headers,
            env: this.env,
            params: request.params,
            locale: request.locale ?? 'en',
            guardPath: authorization.guardPath,
            targetPath: authorization.owner.id,
        };
        const originalUserId = (peer.user as { id?: unknown } | undefined)?.id;
        const result = await withRealtimeAuthorization(snapshot, (peer.identity as RealtimeIdentity | null | undefined) ?? null,
            authorization.middlewares, async fresh => fresh.get('user')?.id === originalUserId &&
                await realtimeConnectionScopeKey(fresh, authorization.owner) === peer.scopeKey, operation);
        return result !== null;
    }
}
