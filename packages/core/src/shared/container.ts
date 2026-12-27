import './metadata';

/** Cossack creates services and components without arguments. */
export type ServiceClass<T = any> = new () => T;

export function isService(target: any): boolean {
    return Reflect.hasMetadata('cossack:service', target);
}

/** Creates a class of the application, which can have no constructor parameters. */
export function construct<T>(target: new () => T): T {
    if (target.length > 0) {
        throw new Error(`[Cossack] ${target.name || 'A class'} has constructor parameters. Cossack creates it without arguments. ` +
            'Use @Inject(ServiceClass) on a field to get a service.');
    }
    return new target();
}

const NO_INJECTIONS: ReadonlyMap<string | symbol, ServiceClass> = new Map();

export function injectedServices(target: object): ReadonlyMap<string | symbol, ServiceClass> {
    return Reflect.getMetadata('cossack:inject', target.constructor) ?? NO_INJECTIONS;
}

export function defineInjection(target: object, key: string | symbol, get: () => unknown): void {
    Object.defineProperty(target, key, {
        get,
        set: () => { throw new Error(`[Cossack] Injected property ${String(key)} is read-only.`); },
        enumerable: false,
        configurable: true,
    });
}

export interface CreateInstanceOptions {
    serviceScope?: import('./service-scope').ServiceScope;
    ownsServiceScope?: boolean;
}

export function createInstance<T>(ComponentClass: new () => T, options: CreateInstanceOptions = {}): T {
    const instance = construct(ComponentClass);
    if (options.serviceScope && typeof (instance as any)._setServiceScope === 'function') {
        (instance as any)._setServiceScope(options.serviceScope, options.ownsServiceScope === true);
    } else if (typeof (instance as any)._prepareInjectedServices === 'function') {
        (instance as any)._prepareInjectedServices();
    }
    return instance;
}
