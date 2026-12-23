import './metadata';
import type { StateOptions, StoreOptions, TaskRegistration } from './decorators';

export interface ReactiveMetadata {
    readonly state: Readonly<Record<string, StateOptions>>;
    readonly store: Readonly<Record<string, StoreOptions>>;
    readonly clientState: ReadonlySet<string>;
    readonly clientStore: ReadonlySet<string>;
    readonly keys: readonly string[];
    readonly unsent: ReadonlySet<string>;
}

interface TaskMetadata {
    readonly server: readonly TaskRegistration[];
    readonly client: readonly TaskRegistration[];
}

// A static field would let a subclass read the entry of its parent.
const reactiveCache = new WeakMap<Function, ReactiveMetadata>();
const taskCache = new WeakMap<Function, TaskMetadata>();

const emptyReactive: ReactiveMetadata = Object.freeze({
    state: Object.freeze(Object.create(null)), store: Object.freeze(Object.create(null)),
    clientState: new Set<string>(), clientStore: new Set<string>(), keys: Object.freeze([]), unsent: new Set<string>(),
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
    const unsent = new Set([...Object.keys(state), ...Object.keys(store)]
        .filter(key => (state[key] ?? store[key])?.send === false));
    return Object.freeze({ state: Object.freeze(state), store: Object.freeze(store), clientState, clientStore,
        keys: Object.freeze([...Object.keys(state), ...clientState, ...Object.keys(store), ...clientStore]), unsent });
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
