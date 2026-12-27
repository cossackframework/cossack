import { isServer } from './environment';

export interface FlashStore {
    outgoing: Record<string, unknown>;
    incoming: Record<string, unknown>;
    /** Incoming keys to keep for one more request. `true` keeps all. */
    kept?: true | Set<string>;
    assertWritable?: () => void;
}

const INPUT_NAMESPACE = '__input';

export interface FlashInputOptions {
    /** Dot paths such as `address.city`. The cookie is readable, so do not list private fields. */
    fields: readonly string[];
}

function allowedInputPath(path: string): boolean {
    return path.length > 0 && path.split('.').every(part => {
        if (!part || part === '__proto__' || part === 'prototype' || part === 'constructor') return false;
        const name = part.replace(/[^a-z0-9]/gi, '').toLowerCase();
        return !/(password|passwd|passphrase|secret|token|credential|authorization|cookie|apikey|privatekey|sessionid|csrf)/.test(name)
            && !['pin', 'otp', 'cvv', 'cvc'].includes(name);
    });
}

function ownValue(object: unknown, key: string): unknown {
    if (object === null || typeof object !== 'object') return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

function inputScalar(value: unknown): boolean {
    return value === null || typeof value === 'string' || typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value));
}

export function selectInput(data: Record<string, unknown>, options: FlashInputOptions): Record<string, unknown> {
    const selected: Record<string, unknown> = Object.create(null);
    if (!Array.isArray(options?.fields)) return selected;
    for (const path of options.fields) {
        if (typeof path !== 'string' || !allowedInputPath(path)) continue;
        const parts = path.split('.');
        const parents: unknown[] = [];
        let value: unknown = data;
        for (const part of parts) {
            parents.push(value);
            if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(part)) { value = undefined; break; }
            value = ownValue(value, part);
        }
        if (Array.isArray(value)) {
            const copy: unknown[] = [];
            for (let i = 0; i < value.length; i++) {
                const item = ownValue(value, String(i));
                if (!inputScalar(item)) { value = undefined; break; }
                copy.push(item);
            }
            if (value !== undefined) value = copy;
        } else if (!inputScalar(value)) continue;
        if (value === undefined) continue;
        let target = selected;
        for (let i = 0; i < parts.length - 1; i++) {
            const key = parts[i];
            if (ownValue(target, key) === undefined) {
                target[key] = Array.isArray(parents[i + 1]) ? [] : Object.create(null);
            }
            target = target[key] as Record<string, unknown>;
        }
        target[parts[parts.length - 1]] = value;
    }
    return selected;
}

let flashStoreGetter: (() => FlashStore | undefined) | null = null;

function requestStore(): FlashStore | undefined {
    if (isServer && flashStoreGetter) return flashStoreGetter();
    return undefined;
}

export function setFlashStoreGetter(
    getter: (() => FlashStore | undefined) | null,
): void {
    flashStoreGetter = getter;
}

export function __resetFlashForTests(): void {
    flashStoreGetter = null;
}

/** Keep a value for the next request, such as the page after a redirect. */
export function flash(key: string, value: unknown): void;
export function flash(values: Record<string, unknown>): void;
/** `flash().keep()` keeps the current flash data for one more request. */
export function flash(): FlashHandle;
export function flash(...args: [] | [string | Record<string, unknown>, unknown?]): void | FlashHandle {
    if (args.length === 0) return flashHandle;
    const [keyOrValues, value] = args;
    const store = requestStore();
    if (!store) {
        return;
    }
    store.assertWritable?.();
    if (keyOrValues === INPUT_NAMESPACE || (typeof keyOrValues === 'object'
        && Object.prototype.hasOwnProperty.call(keyOrValues, INPUT_NAMESPACE))) {
        throw new TypeError('[Cossack] Old input requires flashInput(data, { fields }).');
    }
    if (typeof keyOrValues === 'string') {
        store.outgoing[keyOrValues] = value;
    } else {
        Object.assign(store.outgoing, keyOrValues);
    }
}

/** Keep these submitted fields for `old()` on the next request. The cookie is not encrypted. */
export function flashInput(data: Record<string, unknown>, options: FlashInputOptions): void {
    const store = requestStore();
    if (!store) return;
    store.assertWritable?.();
    store.outgoing[INPUT_NAMESPACE] = selectInput(data, options);
}

export interface FlashHandle {
    /** Without keys, keeps everything, including the old input. */
    keep(...keys: (string | readonly string[])[]): void;
}

const flashHandle: FlashHandle = Object.freeze({
    keep(...keys: (string | readonly string[])[]): void {
        const store = requestStore();
        if (!store) return;
        store.assertWritable?.();
        const names = keys.flat();
        if (names.some(name => typeof name !== 'string')) throw new TypeError('[Cossack] flash().keep() takes flash keys.');
        if (names.includes(INPUT_NAMESPACE)) {
            throw new TypeError('[Cossack] Old input is kept with flash().keep() or reflash(), not by name.');
        }
        if (store.kept === true) return;
        if (names.length === 0) { store.kept = true; return; }
        store.kept ??= new Set();
        for (const name of names) store.kept.add(name);
    },
});

/** Keep all flash data for one more request. */
export function reflash(): void {
    flashHandle.keep();
}

export function keptFlash(store: FlashStore): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    if (!store.kept) return result;
    for (const key of Object.keys(store.incoming)) {
        if (store.kept !== true && !store.kept.has(key)) continue;
        if (!Object.prototype.hasOwnProperty.call(store.outgoing, key)) result[key] = store.incoming[key];
    }
    return result;
}

/** Read a value that the previous request set with `flash()`. */
export function flashed<T = unknown>(key: string): T | undefined {
    const store = requestStore();
    if (!store) return undefined;
    return store.incoming[key] as T | undefined;
}

export function flashedAll(): Record<string, unknown> {
    const store = requestStore();
    if (!store) return {};
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(store.incoming)) {
        if (k !== INPUT_NAMESPACE) result[k] = v;
    }
    return result;
}

export function hasFlashed(key: string): boolean {
    const store = requestStore();
    if (!store) return false;
    return key in store.incoming;
}

/** Read a submitted field from `flashInput()`, such as `old('address.street')`. */
export function old<T = unknown>(key: string): T | undefined {
    const store = requestStore();
    if (!store) return undefined;
    const input = store.incoming[INPUT_NAMESPACE] as Record<string, unknown> | undefined;
    if (!input) return undefined;
    if (!allowedInputPath(key)) return undefined;
    let current: unknown = input;
    for (const part of key.split('.')) {
        current = ownValue(current, part);
    }
    return current as T | undefined;
}
