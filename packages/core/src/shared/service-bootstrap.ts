import { assertNoLockedState } from './locked-state';
import { collectReactiveMetadata } from './reactive-metadata';
import { noteOptimisticWrite } from './optimistic-state';
import { collectServerMethodMetadata } from './server-method-metadata';
import './metadata';
import { getServiceMetadata, isService } from './container';
import { isSharedMethod } from './shared-method';
import { proxyHttpMethods } from './method-proxy';
import { createStoreProxy, isPlainObjectOrArray } from './store';
import { noteInjectedUnsentKey, noteStateWrite, recordStateWrites } from './call-state';
import { collectClientMethodMetadata } from './reactive-metadata';

type ServiceRuntime = {
    values: Map<string, unknown>;
    stores: Set<string>;
    proxies: Map<string, object>;
    listeners: Set<(key: string, value: unknown) => void>;
};

const serviceRuntimes = new WeakMap<object, ServiceRuntime>();

const forwardedServerMethods = new WeakMap<object, Map<string, { constructor: Function; method: Function }>>();

export function getForwardedServerMethodClass(component: any, action: unknown): Function | undefined {
    if (typeof action !== 'string') return undefined;
    const registered = forwardedServerMethods.get(component)?.get(action);
    return registered && component[action] === registered.method ? registered.constructor : undefined;
}


export function bootstrapService(
    instance: any,
): void {
    if (serviceRuntimes.has(instance)) return;
    const { state: stateProperties, store: storeProperties } = collectReactiveMetadata(instance.constructor);
    const stateKeys = [...new Set([...Object.keys(stateProperties), ...Object.keys(storeProperties)])];

    const runtime: ServiceRuntime = {
        values: new Map(),
        stores: new Set(Object.keys(storeProperties)),
        proxies: new Map(),
        listeners: new Set(),
    };
    serviceRuntimes.set(instance, runtime);

    if (stateKeys.length === 0) {
        return;
    }

    for (const key of stateKeys) {
        runtime.values.set(key, instance[key]);

        Object.defineProperty(instance, key, {
            get() {
                const value = runtime.values.get(key);
                if (
                    !runtime.stores.has(key)
                    || value === null
                    || typeof value !== 'object'
                    || !isPlainObjectOrArray(value)
                ) return value;
                let proxy = runtime.proxies.get(key);
                if (!proxy) {
                    proxy = createStoreProxy(
                        value as Record<PropertyKey, unknown>,
                        key,
                        () => {
                            noteStateWrite(instance, key);
                            noteOptimisticWrite(instance, key);
                            const current = runtime.values.get(key);
                            for (const listener of runtime.listeners) listener(key, current);
                        },
                    );
                    runtime.proxies.set(key, proxy);
                }
                return proxy;
            },
            set(newValue: any) {
                noteStateWrite(instance, key);
                const oldValue = runtime.values.get(key);
                if (oldValue === newValue) return;
                runtime.values.set(key, newValue);
                runtime.proxies.delete(key);
                noteOptimisticWrite(instance, key);
                for (const listener of runtime.listeners) listener(key, newValue);
            },
            enumerable: true,
            configurable: true,
        });
    }
}

export function getServiceState(instance: any): Record<string, unknown> {
    bootstrapService(instance);
    const runtime = serviceRuntimes.get(instance)!;
    return Object.fromEntries(runtime.values);
}

export function hydrateServiceState(instance: any, state: unknown): void {
    bootstrapService(instance);
    if (!state || typeof state !== 'object') return;
    const runtime = serviceRuntimes.get(instance)!;
    for (const key of runtime.values.keys()) {
        if (Object.prototype.hasOwnProperty.call(state, key)) instance[key] = (state as any)[key];
    }
}

export function subscribeToService(
    instance: any,
    listener: (key: string, value: unknown) => void,
): () => void {
    bootstrapService(instance);
    const runtime = serviceRuntimes.get(instance)!;
    runtime.listeners.add(listener);
    return () => runtime.listeners.delete(listener);
}

export function bootstrapServices(component: any): void {
    const paramTypes: any[] = Reflect.getMetadata('design:paramtypes', component.constructor) || [];

    for (const dep of paramTypes) {
        if (isService(dep)) {
            const serviceInstance = findServiceInstance(component, dep);
            if (serviceInstance) {
                // Layout services keep their own state, so their names cannot collide with component fields.
                if (component._isExplicitlyScopedService?.(dep, serviceInstance)) {
                    component._subscribeScopedConstructorService?.(dep);
                    continue;
                }
                assertNoSingletonState(dep);
                bootstrapService(serviceInstance);

                registerServiceState(component, serviceInstance);

                if (component.isServer) {
                    forwardServiceMethods(component, serviceInstance);
                } else {
                    proxyServiceMethods(component, serviceInstance);
                }
            }
        }
    }
}

/** A singleton lives for the whole isolate, so its state would reach other users. */
function assertNoSingletonState(serviceClass: any): void {
    if (getServiceMetadata(serviceClass)?.scope !== 'singleton') return;
    const { state, store } = collectReactiveMetadata(serviceClass);
    const keys = [...new Set([...Object.keys(state), ...Object.keys(store)])];
    if (keys.length === 0) return;
    const name = serviceClass.name || 'Service';
    throw new Error(`[Cossack] ${name} is a global singleton service with @State/@Store (${keys.join(', ')}). `
        + 'Singleton services are shared by every request in an isolate, so their state would leak between users. '
        + `Declare it on the owning layout with @Page({ services: [${name}] }) and inject it there, `
        + "or use @Service({ scope: 'transient' }) for per-component state.");
}

export function registerServiceState(component: any, serviceInstance: any): void {
    const serviceStateMeta = getServiceState(serviceInstance);
    const stateContainer = component._stateContainer;
    assertNoLockedState(serviceInstance);
    const { unsent } = collectReactiveMetadata(serviceInstance.constructor);

    for (const key of Object.keys(serviceStateMeta)) {
        stateContainer.setPublic(key, serviceInstance[key]);
        if (unsent.has(key)) noteInjectedUnsentKey(component, key);

        Object.defineProperty(component, key, {
            get: () => serviceInstance[key],
            set: (newValue: any) => {
                noteStateWrite(component, key);
                serviceInstance[key] = newValue;
                stateContainer.setPublic(key, newValue);

                if (component.isServer) {
                    component._scheduleStateBroadcast(key);
                } else if (!component.isBootstrapping) {
                    component.requestUpdate(key, newValue);
                }
            },
            enumerable: true,
            configurable: true,
        });
    }
}

export function forwardServiceMethods(component: any, serviceInstance: any): void {
    const serverMethods = collectServerMethodMetadata(serviceInstance.constructor);
    const clientMethods = collectClientMethodMetadata(serviceInstance.constructor);
    const serviceStateMeta = getServiceState(serviceInstance);
    const serviceStateKeys = Object.keys(serviceStateMeta);
    const stateContainer = component._stateContainer;

    for (const methodName of Object.keys(serverMethods)) {
        if (clientMethods[methodName] || isSharedMethod(serviceInstance.constructor, methodName)) continue;
        if (component.hasMethod(methodName)) continue;

        const original = serviceInstance[methodName];
        if (typeof original === 'function') {
            component[methodName] = async (...args: any[]) => {
                const writes = recordStateWrites(serviceInstance);
                let result: unknown;
                try { result = await original.apply(serviceInstance, args); }
                finally {
                    writes.stop();
                    for (const key of writes.keys) noteStateWrite(component, key);
                }
                for (const key of serviceStateKeys) {
                    stateContainer.setPublic(key, serviceInstance[key]);
                }
                return result;
            };
            let registered = forwardedServerMethods.get(component);
            if (!registered) forwardedServerMethods.set(component, registered = new Map());
            registered.set(methodName, { constructor: serviceInstance.constructor, method: component[methodName] });
        }
    }
}

export function proxyServiceMethods(component: any, serviceInstance: any): void {
    const serviceClass = serviceInstance.constructor;
    const clientMethods = collectClientMethodMetadata(serviceClass);
    const methods = Object.keys(collectServerMethodMetadata(serviceClass))
        .filter(name => !clientMethods[name] && !isSharedMethod(serviceClass, name))
        .map(name => ({ name }));
    if (methods.length === 0) return;
    const stateKeys = Object.keys(getServiceState(serviceInstance));
    proxyHttpMethods(component, methods, (name, proxy) => { serviceInstance[name] = proxy; }, {
        serviceClass,
        syncState: () => { for (const key of stateKeys) component._stateContainer.setPublic(key, serviceInstance[key]); },
    });
}

export function findServiceInstance(component: any, serviceClass: new (...args: any[]) => any): any | null {
    for (const key of Object.keys(component)) {
        const value = component[key];
        if (value instanceof serviceClass) {
            return value;
        }
    }
    const paramTypes: any[] = Reflect.getMetadata('design:paramtypes', component.constructor) || [];
    const paramNames = getConstructorParamNames(component);
    for (let i = 0; i < paramTypes.length; i++) {
        if (paramTypes[i] === serviceClass && paramNames[i]) {
            const val = component[paramNames[i]];
            if (val instanceof serviceClass) {
                return val;
            }
        }
    }
    return null;
}

export function getConstructorParamNames(component: any): string[] {
    const proto = Object.getPrototypeOf(component);
    const constructorStr = proto.constructor.toString();
    const match = constructorStr.match(/constructor\s*\(([^)]*)\)/);
    if (!match) return [];

    return match[1]
        .split(',')
        .map((param: string) => {
            const parts = param.trim().split(/\s+/);
            if (parts.length < 2) return '';
            const modifiers = ['private', 'protected', 'public', 'readonly'];
            let nameIdx = 0;
            while (nameIdx < parts.length && modifiers.includes(parts[nameIdx])) {
                nameIdx++;
            }
            if (nameIdx >= parts.length) return '';
            const nameWithColon = parts[nameIdx];
            return nameWithColon.split(':')[0].trim();
        })
        .filter(Boolean);
}
