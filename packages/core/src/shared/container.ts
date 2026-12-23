import './metadata';

export interface ServiceMetadata {
    scope: 'singleton' | 'transient';
}

export type ServiceClass<T = any> = new (...args: any[]) => T;

export function isService(target: any): boolean {
    return Reflect.hasMetadata('cossack:service', target);
}

export function getServiceMetadata(target: any): ServiceMetadata | undefined {
    return Reflect.getMetadata('cossack:service', target);
}

export class DIContainer {
    private singletons = new Map<Function, any>();
    private resolving = new Set<Function>();

    resolve<T>(target: new (...args: any[]) => T): T {
        const serviceMeta = getServiceMetadata(target);
        if (!serviceMeta) {
            throw new Error(`[Cossack] ${target.name} is not decorated with @Service()`);
        }

        if (serviceMeta.scope === 'singleton' && this.singletons.has(target)) {
            return this.singletons.get(target);
        }

        if (this.resolving.has(target)) {
            const chain = Array.from(this.resolving).map(t => t.name).join(' -> ');
            throw new Error(`[Cossack] Circular dependency detected: ${chain} -> ${target.name}`);
        }

        this.resolving.add(target);
        try {
            const paramTypes: any[] = Reflect.getMetadata('design:paramtypes', target) || [];
            const deps = paramTypes.map((dep: any) => {
                if (isService(dep)) {
                    return this.resolve(dep);
                }
                return undefined;
            });
            const instance = new target(...deps);

            if (serviceMeta.scope === 'singleton') {
                this.singletons.set(target, instance);
            }

            return instance;
        } finally {
            this.resolving.delete(target);
        }
    }

    clear(): void {
        this.singletons.clear();
    }
}

let globalContainer: DIContainer | null = null;

export function getContainer(): DIContainer {
    if (!globalContainer) {
        globalContainer = new DIContainer();
    }
    return globalContainer;
}

/** For tests. */
export function resetContainer(): void {
    if (globalContainer) {
        globalContainer.clear();
    }
    globalContainer = null;
}

export interface CreateInstanceOptions {
    serviceScope?: import('./service-scope').ServiceScope;
    ownsServiceScope?: boolean;
}

export function createInstance<T>(
    ComponentClass: new (...args: any[]) => T,
    options: CreateInstanceOptions = {},
): T {
    const paramTypes: any[] = Reflect.getMetadata('design:paramtypes', ComponentClass) || [];

    const deps = paramTypes.map((dep: any) => {
        if (isService(dep)) {
            return options.serviceScope ? options.serviceScope.resolve(dep) : getContainer().resolve(dep);
        }
        return undefined;
    });

    const instance = new ComponentClass(...deps);
    if (options.serviceScope && typeof (instance as any)._setServiceScope === 'function') {
        (instance as any)._setServiceScope(options.serviceScope, options.ownsServiceScope === true);
    } else if (typeof (instance as any)._prepareInjectedServices === 'function') {
        (instance as any)._prepareInjectedServices();
    }
    return instance;
}
