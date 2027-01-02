import { assertNoLockedState } from './locked-state';
import { collectReactiveMetadata } from './reactive-metadata';
import { noteOptimisticWrite } from './optimistic-state';
import './metadata';
import { noteStateWrite } from './call-state';

type ServiceRuntime = {
    values: Map<string, unknown>;
    listeners: Set<(key: string, value: unknown) => void>;
};

const serviceRuntimes = new WeakMap<object, ServiceRuntime>();

export function bootstrapService(
    instance: any,
): void {
    if (serviceRuntimes.has(instance)) return;
    const runtime: ServiceRuntime = {
        values: new Map(),
        listeners: new Set(),
    };
    serviceRuntimes.set(instance, runtime);

    for (const key of collectReactiveMetadata(instance.constructor).publicKeys) {
        runtime.values.set(key, instance[key]);

        Object.defineProperty(instance, key, {
            get: () => runtime.values.get(key),
            set(newValue: any) {
                noteStateWrite(instance, key);
                const oldValue = runtime.values.get(key);
                if (oldValue === newValue) return;
                runtime.values.set(key, newValue);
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
