/** A value outside a component that notifies its subscribers, such as a theme or a toast list. */

export interface ReactiveStore<T> {
    get(): T;
    set(value: T): void;
    update(fn: (current: T) => T): void;
    /** Calls the listener at once and on every change. Returns the unsubscribe function. */
    subscribe(listener: (value: T) => void): () => void;
}

export function createStore<T>(initial: T): ReactiveStore<T> {
    let value = initial;
    const listeners = new Set<(value: T) => void>();

    return {
        get: () => value,
        set: (next: T) => {
            if (Object.is(next, value)) return;
            value = next;
            for (const listener of listeners) {
                listener(value);
            }
        },
        update: (fn: (current: T) => T) => {
            const next = fn(value);
            if (Object.is(next, value)) return;
            value = next;
            for (const listener of listeners) {
                listener(value);
            }
        },
        subscribe: (listener: (value: T) => void) => {
            listeners.add(listener);
            listener(value);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}

/** Copies the store into a component field. Call the returned function in `onCleanup()`. */
export function connectStore<T extends Record<string, any>>(
    store: ReactiveStore<any>,
    target: T,
    key: keyof T,
): () => void {
    return store.subscribe((value) => {
        target[key] = value;
    });
}
