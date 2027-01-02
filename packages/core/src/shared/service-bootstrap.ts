import { assertNoLockedState } from './locked-state';
import { assertDeclaredNames } from './declared-names';
import { collectReactiveMetadata } from './reactive-metadata';
import { noteOptimisticWrite } from './optimistic-state';
import './metadata';
import { createStoreProxy, isPlainObjectOrArray } from './store';
import { noteStateWrite } from './call-state';

type ServiceRuntime = {
    values: Map<string, unknown>;
    stores: Set<string>;
    proxies: Map<string, object>;
    listeners: Set<(key: string, value: unknown) => void>;
};

const serviceRuntimes = new WeakMap<object, ServiceRuntime>();

export function bootstrapService(
    instance: any,
): void {
    if (serviceRuntimes.has(instance)) return;
    assertDeclaredNames(instance.constructor);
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
