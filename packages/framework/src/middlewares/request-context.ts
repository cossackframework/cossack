// Runs first, so cookie(), session() and getRequestContext() work in every later middleware.

import type { MiddlewareHandler } from 'hono';
import { assertResponseHeadersMutable, RESPONSE_HEADER_STATE_KEY, type ResponseHeaderState } from '@cossackframework/core';
import { ensureRequestContextAlsWired, runWithContext } from '../request-context-als.js';
import { RESPONSE_LIFETIME_KEY, ResponseLifetime } from '../response-lifetime.js';
import { REQUEST_STARTED_AT_KEY } from '../server-logging.js';

export function createRequestContextMiddleware(): MiddlewareHandler {
    return async (c, next) => {
        c.set(REQUEST_STARTED_AT_KEY, performance.now());
        ensureRequestContextAlsWired();
        c.set(RESPONSE_LIFETIME_KEY, new ResponseLifetime());
        const headers: ResponseHeaderState = { committed: false };
        c.set(RESPONSE_HEADER_STATE_KEY, headers);
        const writeHeader = c.header.bind(c);
        // Hono helpers also call c.header, which has no effect after the response starts.
        const header: typeof c.header = (name, value, options) => {
            assertResponseHeadersMutable(c);
            writeHeader(name, value, options);
        };
        // In Hono 5, `header` is a getter, so an assignment throws.
        Object.defineProperty(c, 'header', { value: header, configurable: true, writable: true });
        return runWithContext(c, async () => {
            try { await next(); }
            finally { headers.committed = true; }
        });
    };
}

export const requestContextMiddleware = createRequestContextMiddleware();
