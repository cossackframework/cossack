import { isPlainObjectOrArray } from './plain-object';

type Values = Record<PropertyKey, unknown>;

const rawValues = new WeakMap<object, object>();
const watchedFields = new WeakMap<object, Map<string, { proxies: WeakMap<object, object>; warned: boolean }>>();

/** The value behind a proxy of `watchStateValue()`. */
export function rawStateValue(value: unknown): unknown {
    return rawValues.get(value as object) ?? value;
}

/** In development, warns once for each field about a change inside the value, which starts no render. */
export function watchStateValue(owner: object, key: string, value: unknown, decorator: 'State' | 'ClientState'): unknown {
    if (value === null || typeof value !== 'object' || !isPlainObjectOrArray(value)) return value;
    let fields = watchedFields.get(owner);
    if (!fields) watchedFields.set(owner, fields = new Map());
    const field = fields.get(key) ?? { proxies: new WeakMap<object, object>(), warned: false };
    fields.set(key, field);
    const { proxies } = field;

    const warn = (operation: string, path: string) => {
        if (field.warned) return;
        field.warned = true;
        console.warn(`[Cossack] COSSACK_STATE_MUTATED_IN_PLACE: a ${operation} of ${owner.constructor.name}.${path} starts no render, ` +
            `because @${decorator}() sees only a new value of ${key}. ` +
            `Assign a new value, for example this.${key} = ${Array.isArray(value) ? `[...this.${key}, item]` : `{ ...this.${key}, name: value }`}.`);
    };
    const watch = (raw: object, path: string): object => {
        const known = proxies.get(raw);
        if (known) return known;
        const proxy = new Proxy(raw as Values, {
            get(target, property, receiver) {
                const child = Reflect.get(target, property, receiver);
                if (child === null || typeof child !== 'object') return child;
                const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
                // A Proxy must return the exact value of a frozen property.
                if (descriptor && !descriptor.configurable && 'value' in descriptor && !descriptor.writable) return child;
                if (rawValues.has(child) || !isPlainObjectOrArray(child)) return child;
                return watch(child, `${path}.${String(property)}`);
            },
            set(target, property, next) {
                next = rawStateValue(next);
                const descriptor = Object.getOwnPropertyDescriptor(target, property);
                const changed = !descriptor || !('value' in descriptor) || !Object.is(descriptor.value, next);
                const result = Reflect.set(target, property, next);
                if (result && changed) warn('mutation', `${path}.${String(property)}`);
                return result;
            },
            deleteProperty(target, property) {
                const existed = Object.hasOwn(target, property);
                const result = Reflect.deleteProperty(target, property);
                if (result && existed) warn('delete', `${path}.${String(property)}`);
                return result;
            },
        });
        proxies.set(raw, proxy);
        rawValues.set(proxy, raw);
        return proxy;
    };
    return watch(value, key);
}
