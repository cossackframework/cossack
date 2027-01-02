import type { Context } from 'hono';
import { createServerFailureContext, logServerFailure, type ServerFailureStage } from './server-logging.js';
import { HTTPException } from 'hono/http-exception';
import { routePath } from './hono-route.js';
import { getAuthorizationFailure, type Cossack, type CossackRuntimeInfo } from '@cossackframework/core';
import { createInstance, enforceActionAuthorization, enforceMethodRateLimit } from '@cossackframework/core/internal';
import { boundRequestBody, RAW_BODY_MAX_BYTES } from './request-body.js';
import type { ServiceScopeChain } from './service-scope-chain.js';

export interface PageMethodOptions {
    services?: (c: Context) => Promise<ServiceScopeChain>;
    runtimeInfo?: () => Promise<CossackRuntimeInfo>;
    /** Largest request body in bytes. Default 32 MiB. A page can set a static `maxBodyBytes`. */
    maxBodyBytes?: number;
}

function tooLarge(c: Context) {
    return c.json({ error: 'Request body is too large.', code: 'COSSACK_API_INPUT_TOO_LARGE' }, 413);
}

/** Answers a form post with `post()`, `put()`, `patch()` or `delete()` of a page. */
export function createPageMethodHandler(PageComponent: new () => Cossack, method: 'post' | 'put' | 'patch' | 'delete', options: PageMethodOptions = {}) {
    return async (c: Context) => {
        const logContext = createServerFailureContext(c, { action: method });
        let stage: ServerFailureStage = 'authorize';
        const own = (PageComponent as unknown as { maxBodyBytes?: unknown }).maxBodyBytes;
        const body = boundRequestBody(c, typeof own === 'number' && Number.isSafeInteger(own) && own > 0
            ? own : options.maxBodyBytes ?? RAW_BODY_MAX_BYTES);
        if (body.refused) return tooLarge(c);
        try {
            const rateLimited = await enforceMethodRateLimit(c, PageComponent, method, `api:${c.req.method}:${routePath(c) || c.req.path}`);
            if (rateLimited) return rateLimited;
            await enforceActionAuthorization(PageComponent, method, [], c, c.req.raw.signal);

            stage = 'handler';
            const facilities = { context: c, user: c.get('user'), env: c.env };
            const chain = await options.services?.(c);
            let instance: Cossack | undefined;
            try {
                instance = createInstance(PageComponent, chain ? { serviceScope: chain.scope } : {});
                await instance.bootstrap({ ...facilities, runtime: await options.runtimeInfo?.(), skipInit: true });
                const result = await (instance as any)[method]() ?? (instance as any)._redirectResponse;
                if (body.exceeded()) return tooLarge(c);
                if (result instanceof Response) return result;
                throw new Error(`${PageComponent.name}.${method}() must return a Response, such as this.redirect(url) or this.form.post().`);
            } finally {
                try { await instance?.destroyAsync(); }
                finally { await chain?.root.disposeAsync(); }
            }
        } catch (error) {
            if (body.exceeded()) return tooLarge(c);
            const denial = getAuthorizationFailure(error);
            if (denial) {
                const requestId = logContext.requestId;
                c.header('X-Cossack-Request-Id', requestId);
                return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
            }
            if (error instanceof HTTPException) {
                throw error;
            }
            logServerFailure(logContext, 'api', stage, 'COSSACK_API_INTERNAL', error);
            c.header('X-Cossack-Request-Id', logContext.requestId);
            return c.json({ error: 'Internal Server Error', code: 'COSSACK_API_INTERNAL', requestId: logContext.requestId }, 500);
        }
    };
}
