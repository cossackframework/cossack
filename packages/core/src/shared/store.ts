export type StoreProxyTrigger = (storeKey: string, path: string) => void;

/** One cache for each store field, because two components can share one raw object. */
const childProxyCache = new WeakMap<StoreProxyTrigger, WeakMap<object, object>>();

const storeProxyRaw = new WeakMap<object, object>();

export function toRawStoreValue<T>(value: T): T {
    if (value === null || typeof value !== 'object') return value;
    return (storeProxyRaw.get(value as object) as T | undefined) ?? value;
}

/** Methods of Date, Map, Set and class instances throw on a Proxy. */
export function isPlainObjectOrArray(value: object): boolean {
    if (Array.isArray(value)) return true;
    return Object.getPrototypeOf(value) === Object.prototype;
}

export function createStoreProxy(
    target: Record<PropertyKey, unknown>,
    storeKey: string,
    trigger: StoreProxyTrigger,
    basePath: string = storeKey,
): Record<PropertyKey, unknown> {
    target = toRawStoreValue(target);
    let inner = childProxyCache.get(trigger);
    if (!inner) childProxyCache.set(trigger, inner = new WeakMap<object, object>());
    const proxies = inner;

    const existing = proxies.get(target);
    if (existing) {
        return existing as Record<PropertyKey, unknown>;
    }

    const handler: ProxyHandler<Record<PropertyKey, unknown>> = {
        get(obj, prop, receiver) {
            const value = Reflect.get(obj, prop, receiver);
            if (value !== null && typeof value === 'object') {
                if (!isPlainObjectOrArray(value as object)) {
                    return value;
                }
                const raw = value as object;
                const childPath = `${basePath}.${String(prop)}`;
                const cached = proxies.get(raw)
                    ?? createStoreProxy(
                        value as Record<PropertyKey, unknown>,
                        storeKey,
                        trigger,
                        childPath,
                    );
                return cached;
            }
            if (typeof value === 'function') {
                // Array methods must write through the proxy.
                return (value as (...args: unknown[]) => unknown).bind(receiver);
            }
            return value;
        },
        set(obj, prop, value) {
            value = toRawStoreValue(value);
            const oldValue = Reflect.get(obj, prop);
            const ok = Reflect.set(obj, prop, value);
            if (oldValue !== value && !(Number.isNaN(oldValue) && Number.isNaN(value))) {
                trigger(storeKey, `${basePath}.${String(prop)}`);
            }
            return ok;
        },
        deleteProperty(obj, prop) {
            const ok = Reflect.deleteProperty(obj, prop);
            if (ok) {
                trigger(storeKey, `${basePath}.${String(prop)}`);
            }
            return ok;
        },
    };
    const proxy = new Proxy(target, handler);
    proxies.set(target, proxy);
    storeProxyRaw.set(proxy, target);
    return proxy;
}

export function resolveStatePath(component: any, path: string): unknown {
    const hasGetProperty = typeof component.getProperty === 'function';
    if (!path.includes('.')) {
        return hasGetProperty ? component.getProperty(path) : component[path];
    }
    const parts = path.split('.');
    let current: any = hasGetProperty
        ? component.getProperty(parts[0])
        : component[parts[0]];
    for (let i = 1; i < parts.length; i++) {
        if (current == null) return undefined;
        current = current[parts[i]];
    }
    return current;
}

/** `form.email` matches a change to `form`, but not to `form.password`. */
export function matchesTrackedPath(
    dep: string | symbol,
    changedPaths: Set<string>,
): boolean {
    if (typeof dep === 'symbol') {
        return changedPaths.has(dep.toString());
    }
    for (const changed of changedPaths) {
        if (changed === dep || isSegmentPrefix(dep, changed) || isSegmentPrefix(changed, dep)) return true;
    }
    return false;
}

function isSegmentPrefix(prefix: string, path: string): boolean {
    return path.length > prefix.length && path.charCodeAt(prefix.length) === 46 && path.startsWith(prefix);
}
