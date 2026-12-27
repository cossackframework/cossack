import type { Context } from 'hono';
import { createServerFailureContext, logServerFailure, type ServerFailureStage } from './server-logging.js';
import { HTTPException } from 'hono/http-exception';
import { routePath } from './hono-route.js';
import { Cossack, getAuthorizationFailure, type CossackRuntimeInfo } from '@cossackframework/core';
import { createInstance, enforceActionAuthorization, enforceMethodRateLimit } from '@cossackframework/core/internal';
import { createServiceScopeChain } from './service-scope-chain.js';
import { resolveRealtimeScopeKey } from './realtime-scope.js';

export interface ApiHandlerOptions {
    componentPath?: string;
    layouts?: Record<string, unknown>;
    owners?: Readonly<Record<string, string>>;
    routePathToIdMap?: Map<string, string>;
    runtimeInfo?: () => Promise<CossackRuntimeInfo>;
    /** Largest request body in bytes. Default 32 MiB. A class can set a static `maxBodyBytes`. */
    maxBodyBytes?: number;
}

export const API_HANDLER_BODY_MAX_BYTES = 32 * 1024 * 1024;

/** Wrap only a body without a declared length: R2 put() needs a stream of known length. */
function boundRequestBody(c: Context, limit: number): { refused: boolean; exceeded: () => boolean } {
    const raw = c.req.raw;
    const unbounded = { refused: false, exceeded: () => false };
    if (!raw.body) return unbounded;
    const declared = raw.headers.get('content-length')?.trim();
    if (declared && /^\d+$/.test(declared)) return Number(declared) > limit ? { refused: true, exceeded: () => true } : unbounded;
    const cache = (c.req as unknown as { bodyCache?: Record<string, unknown> }).bodyCache;
    if (raw.bodyUsed || raw.body.locked || (cache && Object.keys(cache).length > 0)) return unbounded;
    let exceeded = false;
    let size = 0;
    const bounded = raw.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > limit) {
                exceeded = true;
                controller.error(new HTTPException(413, { message: 'Request body is too large.' }));
                return;
            }
            controller.enqueue(chunk);
        },
    }));
    c.req.raw = new Request(raw, { body: bounded, duplex: 'half' } as RequestInit);
    return { refused: false, exceeded: () => exceeded };
}

function tooLarge(c: Context) {
    return c.json({ error: 'Request body is too large.', code: 'COSSACK_API_INPUT_TOO_LARGE' }, 413);
}

export function getAuthoredRouteMember(ComponentClass: new () => Cossack, name: string): PropertyDescriptor | undefined {
    for (let prototype = ComponentClass.prototype;
        prototype && prototype !== Cossack.prototype;
        prototype = Object.getPrototypeOf(prototype)) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
        if (descriptor) return descriptor;
    }
    return undefined;
}

export function createApiHandler(ComponentClass: new () => Cossack, methodNames: string | string[], options: ApiHandlerOptions = {}) {
    const names = Array.isArray(methodNames) ? methodNames : [methodNames];
    return async (c: Context) => {
        let methodName: string | undefined;
        const logContext = createServerFailureContext(c);
        let stage: ServerFailureStage = 'handler';
        const classLimit = (ComponentClass as unknown as { maxBodyBytes?: unknown }).maxBodyBytes;
        const limit = typeof classLimit === 'number' && Number.isSafeInteger(classLimit) && classLimit > 0
            ? classLimit : options.maxBodyBytes ?? API_HANDLER_BODY_MAX_BYTES;
        let body: { refused: boolean; exceeded: () => boolean } = { refused: false, exceeded: () => false };
        try {
            for (const name of names) {
                if (typeof getAuthoredRouteMember(ComponentClass, name)?.value === 'function') {
                    methodName = name;
                    break;
                }
            }
            if (!methodName) {
                return c.json({ error: 'Method Not Allowed' }, 405);
            }
            body = boundRequestBody(c, limit);
            if (body.refused) return tooLarge(c);

            logContext.action = methodName;
            stage = 'authorize';
            const rateLimited = await enforceMethodRateLimit(
                c,
                ComponentClass,
                methodName,
                `api:${c.req.method}:${routePath(c) || c.req.path}`,
            );
            if (rateLimited) return rateLimited;
            await enforceActionAuthorization(ComponentClass, methodName, [], c, c.req.raw.signal);

            stage = 'handler';
            const user = c.get('user');
            const facilities = { context: c, user, env: c.env };
            const chain = await createServiceScopeChain({
                componentPath: options.componentPath ?? '',
                layouts: options.layouts ?? {},
                owners: options.owners,
                routePathToIdMap: options.routePathToIdMap ?? new Map(),
                scopeKey: await resolveRealtimeScopeKey(c, undefined),
                facilities,
            });
            let instance: Cossack | undefined;
            try {
                instance = createInstance(ComponentClass, { serviceScope: chain.scope });
                // Skip get() here: it runs twice for a GET, and before post() for a POST.
                await instance.bootstrap({ ...facilities, runtime: await options.runtimeInfo?.(), skipInit: true, skipGet: true });

                const result = await (instance as any)[methodName]();
                if (body.exceeded()) return tooLarge(c);

                if (result instanceof Response) {
                    return result;
                }

                stage = 'output';
                const state = instance.getPublicState();
                return c.json(state);
            } finally {
                try { await instance?.destroyAsync(); }
                finally { await chain.root.disposeAsync(); }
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
