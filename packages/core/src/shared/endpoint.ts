import type { Context } from 'hono';

// The auth package has no dependency on core, so it writes this mark itself.
const ENDPOINT = Symbol.for('cossack.endpoint');

/** Marks the handler of a factory, such as `defineApi`. The router accepts only marked handlers. */
export function markEndpoint<H extends (c: Context, ...rest: any[]) => unknown>(handler: H): H {
    return Object.defineProperty(handler, ENDPOINT, { value: true });
}

export function isEndpoint(value: unknown): value is (c: Context) => Promise<Response> {
    return typeof value === 'function' && ENDPOINT in value;
}
