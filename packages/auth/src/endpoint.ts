import type { Context } from 'hono';

/** A handler to export as `GET` or `POST` of a route file, or to give to `app.get()`. */
export type EndpointHandler = (c: Context<any, any, any>) => Promise<Response>;

/** The router of Cossack accepts only handlers with this mark. */
export function endpoint(handler: EndpointHandler): EndpointHandler {
    return Object.defineProperty(handler, Symbol.for('cossack.endpoint'), { value: true });
}
