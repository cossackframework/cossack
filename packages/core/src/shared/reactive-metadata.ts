import './metadata';
import type { StateOptions, StoreOptions, TaskRegistration } from './decorators';

export interface ReactiveMetadata {
    readonly state: Readonly<Record<string, StateOptions>>;
    readonly store: Readonly<Record<string, StoreOptions>>;
    readonly clientState: ReadonlySet<string>;
    readonly clientStore: ReadonlySet<string>;
    readonly keys: readonly string[];
    /** The keys that the server sends. */
    readonly publicKeys: readonly string[];
    readonly unsent: ReadonlySet<string>;
    readonly locked: ReadonlySet<string>;
}

interface TaskMetadata {
    readonly server: readonly TaskRegistration[];
    readonly client: readonly TaskRegistration[];
}

// A static field would let a subclass read the entry of its parent.
const reactiveCache = new WeakMap<Function, ReactiveMetadata>();
const clientMethodCache = new WeakMap<Function, Readonly<Record<string, any>>>();
const taskCache = new WeakMap<Function, TaskMetadata>();

const emptyReactive: ReactiveMetadata = Object.freeze({
    state: Object.freeze(Object.create(null)), store: Object.freeze(Object.create(null)),
    clientState: new Set<string>(), clientStore: new Set<string>(), keys: Object.freeze([]), publicKeys: Object.freeze([]), unsent: new Set<string>(), locked: new Set<string>(),
});

export function collectReactiveMetadata(constructor: unknown): ReactiveMetadata {
    if (typeof constructor !== 'function') return emptyReactive;
    let metadata = reactiveCache.get(constructor);
    if (!metadata) {
        metadata = buildReactiveMetadata(constructor);
        reactiveCache.set(constructor, metadata);
    }
    return metadata;
}

function buildReactiveMetadata(constructor: Function): ReactiveMetadata {
    const fields = new Map<string, { kind: string; options: StateOptions | StoreOptions }>();
    const chain: Function[] = [];
    for (let current: Function | undefined = constructor; current && current !== Function.prototype; current = Object.getPrototypeOf(current)) chain.unshift(current);
    for (const current of chain) {
        for (const kind of ['state', 'store', 'client-state', 'client-store']) {
            const own = Reflect.getOwnMetadata(`cossack:${kind}`, current);
            if (kind.startsWith('client-')) {
                for (const key of own ?? []) if (typeof key === 'string') fields.set(key, { kind, options: {} });
            } else {
                for (const key of Object.keys(own ?? {})) fields.set(key, { kind, options: own[key] });
            }
        }
    }
    const state: Record<string, StateOptions> = Object.create(null);
    const store: Record<string, StoreOptions> = Object.create(null);
    const clientState = new Set<string>();
    const clientStore = new Set<string>();
    for (const [key, field] of fields) {
        if (field.kind === 'state') state[key] = field.options;
        else if (field.kind === 'store') store[key] = field.options;
        else if (field.kind === 'client-state') clientState.add(key);
        else clientStore.add(key);
    }
    const shared = [...Object.keys(state), ...Object.keys(store)];
    const unsent = new Set(shared.filter(key => (state[key] ?? store[key])?.send === false));
    const locked = new Set(shared.filter(key => (state[key] ?? store[key])?.locked));
    return Object.freeze({ state: Object.freeze(state), store: Object.freeze(store), clientState, clientStore,
        keys: Object.freeze([...Object.keys(state), ...clientState, ...Object.keys(store), ...clientStore]), publicKeys: Object.freeze(shared), unsent, locked });
}

export function collectTaskRegistrations(constructor: Function, isServer: boolean): readonly TaskRegistration[] {
    let metadata = taskCache.get(constructor);
    if (!metadata) {
        metadata = buildTaskMetadata(constructor);
        taskCache.set(constructor, metadata);
    }
    return isServer ? metadata.server : metadata.client;
}

function buildTaskMetadata(constructor: Function): TaskMetadata {
    const constructors: Function[] = [];
    for (let current: Function | undefined = constructor; current; current = Object.getPrototypeOf(current)) constructors.unshift(current);
    const registrations = new Map<string | symbol, TaskRegistration & { kind: string }>();
    for (const current of constructors) {
        for (const kind of ['tasks', 'server-tasks', 'client-tasks']) {
            for (const entry of (Reflect.getOwnMetadata(`cossack:${kind}`, current) || []) as TaskRegistration[]) {
                registrations.set(entry.propertyKey, { propertyKey: entry.propertyKey, track: entry.track, kind });
            }
        }
    }
    const side = (kind: string) => Object.freeze([...registrations.values()]
        .filter(entry => entry.kind === 'tasks' || entry.kind === kind)
        .map(({ propertyKey, track }) => Object.freeze({ propertyKey, track })));
    return { server: side('server-tasks'), client: side('client-tasks') };
}

/** The most derived class is first. */
function classChain(constructor: unknown): Function[] {
    const chain: Function[] = [];
    let current = typeof constructor === 'function' ? constructor : null;
    while (current && current !== Function.prototype) { chain.push(current); current = Object.getPrototypeOf(current); }
    return chain;
}

/** Merges a metadata record of a class and its base classes. The most derived class wins. */
export function collectMetadataRecord<T = any>(constructor: unknown, key: string): Record<string, T> {
    const result: Record<string, T> = Object.create(null);
    for (const current of classChain(constructor)) {
        for (const [name, value] of Object.entries((Reflect.getOwnMetadata(key, current) ?? {}) as Record<string, T>)) {
            if (!Object.hasOwn(result, name)) result[name] = value;
        }
    }
    return result;
}

export interface MethodRegistration { propertyKey: string; eventName: string; options: any }

/** The registrations of a class and its base classes, base class first. A subclass replaces an equal one. */
export function collectMethodRegistrations(constructor: unknown, key: string): MethodRegistration[] {
    let result: MethodRegistration[] = [];
    for (const current of classChain(constructor).reverse()) {
        const own = (Reflect.getOwnMetadata(key, current) ?? []) as MethodRegistration[];
        result = result.filter(entry => !own.some(item => item.propertyKey === entry.propertyKey && item.eventName === entry.eventName));
        result.push(...own);
    }
    return result;
}

export function collectEventHandlers(constructor: unknown): Record<string, string[]> {
    const result: Record<string, string[]> = Object.create(null);
    for (const current of classChain(constructor).reverse()) {
        const own = (Reflect.getOwnMetadata('cossack:event-handlers', current) ?? {}) as Record<string, string[]>;
        for (const [name, methods] of Object.entries(own)) result[name] = [...new Set([...(result[name] ?? []), ...methods])];
    }
    return result;
}

/** A subclass that declares a `@Client` method of its base class as `@Server` makes it a server method. */
export function collectClientMethodMetadata(constructor: unknown): Readonly<Record<string, any>> {
    if (typeof constructor !== 'function') return {};
    let metadata = clientMethodCache.get(constructor);
    if (!metadata) {
        metadata = Object.freeze(buildClientMethodMetadata(constructor));
        clientMethodCache.set(constructor, metadata);
    }
    return metadata;
}

function buildClientMethodMetadata(constructor: Function): Record<string, any> {
    const result: Record<string, any> = Object.create(null);
    const decided = new Set<string>();
    for (const current of classChain(constructor)) {
        const client = (Reflect.getOwnMetadata('cossack:client-methods', current) ?? {}) as Record<string, any>;
        const server = (Reflect.getOwnMetadata('cossack:server-methods', current) ?? {}) as Record<string, any>;
        for (const name of Object.keys(client)) if (!decided.has(name)) result[name] = client[name];
        for (const name of [...Object.keys(client), ...Object.keys(server)]) decided.add(name);
    }
    return result;
}
