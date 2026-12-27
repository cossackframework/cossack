import { type BootstrapOptions, type Cossack, type ServiceScope, type ServiceScopeRequestContext } from '@cossackframework/core';
import { createInstance, createLayoutServiceScope, createRootServiceScope } from '@cossackframework/core/internal';
import { getModuleDefault } from './module-default.js';
import { resolveLayoutPaths } from './route-ids.js';

export interface ServiceScopeChainLayout {
    path: string;
    component: new () => Cossack;
    scope: ServiceScope;
}

export interface ServiceScopeChainOptions {
    componentPath: string;
    layouts: Record<string, unknown>;
    owners?: Readonly<Record<string, string>>;
    routePathToIdMap: Map<string, string>;
    scopeKey?: string;
    facilities: ServiceScopeRequestContext;
    root?: ServiceScope;
    onLayout?: (layout: ServiceScopeChainLayout) => void | Promise<void>;
}

export interface ServiceScopeChain {
    root: ServiceScope;
    scope: ServiceScope;
    layouts: ServiceScopeChainLayout[];
}

export async function createServiceScopeChain(options: ServiceScopeChainOptions): Promise<ServiceScopeChain> {
    const ownsRoot = options.root === undefined;
    const root = options.root ?? createRootServiceScope();
    if (ownsRoot) root.bindRequest(options.facilities);
    const layouts: ServiceScopeChainLayout[] = [];
    try {
        let scope = root;
        for (const path of resolveLayoutPaths(options.componentPath, Object.keys(options.layouts), options.owners)) {
            const component = getModuleDefault(options.layouts[path] as object) as new () => Cossack;
            scope = createLayoutServiceScope(scope, component, {
                ownerRouteId: options.routePathToIdMap.get(path),
                ownerRoutePath: path,
                scopeKey: options.scopeKey,
            });
            scope.bindRequest(options.facilities);
            const layout = { path, component, scope };
            layouts.push(layout);
            await options.onLayout?.(layout);
        }
        return { root, scope, layouts };
    } catch (error) {
        if (ownsRoot) await root.disposeAsync().catch(() => {});
        throw error;
    }
}

export interface ChainedComponentOptions extends Omit<ServiceScopeChainOptions, 'root' | 'onLayout'> {
    component: new () => Cossack;
    bootstrap: BootstrapOptions;
}

export async function createChainedComponent(options: ChainedComponentOptions): Promise<Cossack> {
    const { root, scope } = await createServiceScopeChain(options);
    let instance: Cossack | undefined;
    try {
        instance = createInstance(options.component, { serviceScope: scope }) as Cossack;
        instance.__cossack_rpcOwner = options.componentPath;
        instance._ownServiceScopeLifetime(root);
        await instance.bootstrap(options.bootstrap);
        return instance;
    } catch (error) {
        try { await instance?.destroyAsync(); }
        finally { await root.disposeAsync(); }
        throw error;
    }
}
