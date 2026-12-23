import type { MiddlewareHandler } from 'hono';

export function defineServerMiddleware(handler: MiddlewareHandler): MiddlewareHandler {
    return handler;
}
