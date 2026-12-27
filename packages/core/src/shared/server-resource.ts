import type { Cossack } from './cossack';

/** The name of a public `server$` field. A member of `Cossack` is not one. */
export type ServerResourceName<Name extends string> = Name extends keyof Cossack ? never : Name;

export type ServerResourceStatus<Value> =
    | { state: 'ready'; hasValue: true; value: Value; stale: false; error?: undefined }
    | ({ state: 'pending'; stale: boolean; error?: undefined } & (
        | { hasValue: true; value: Value }
        | { hasValue: false; value: undefined }
    ))
    | ({ state: 'error'; stale: false; error: unknown } & (
        | { hasValue: true; value: Value }
        | { hasValue: false; value: undefined }
    ));

/** Recovery only reads data. It does not repeat the failed call. */
export type ServerResourceReconciliation<Name extends string = string> = {
    readonly resources: readonly Name[];
} & (
    | { readonly state: 'not-needed' | 'recovered' | 'disposed' | 'superseded'; readonly error?: undefined }
    | { readonly state: 'failed'; readonly error: unknown }
);

export interface ServerResourceOptions<T, Args extends readonly unknown[] = readonly unknown[]> {
    initial?: T;
    /** Send the page without waiting for this data. The browser loads it after the first render. */
    defer?: boolean;
    deps?: () => Args | Readonly<Args>;
}

/** Data that the server loads. The build replaces the call in a class field or in `render()`. */
export function server$<T, Args extends readonly unknown[]>(
    loader: (...args: Args) => T | Promise<T>,
    options: ServerResourceOptions<T, Args> & { initial: T },
): T;
export function server$<T, Args extends readonly unknown[] = readonly []>(
    loader: (...args: Args) => T | Promise<T>,
    options?: ServerResourceOptions<T, Args>,
): T | undefined;
export function server$(): never {
    throw new Error('[Cossack] server$() is a compiler macro. Enable cossackSecurityPlugin() in Vite.');
}

export class ServerResourceSerializationError extends Error {
    constructor(resource: string, detail: string) {
        super(`[Cossack server$:${resource}] ${detail}`);
        this.name = 'ServerResourceSerializationError';
    }
}
