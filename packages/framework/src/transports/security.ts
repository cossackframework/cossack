import { RpcError } from '@cossackframework/core';
import { isOriginAllowed } from '@cossackframework/core/internal';
import type { Context, MiddlewareHandler } from 'hono';
import type { RouterContext } from '../route-ids.js';
import { readRpcRequest, RPC_JSON_REQUEST_MAX_BYTES, RpcRequestTooLarge } from './http.js';
import { logRpcFailure } from './rpc-logging.js';
import { discardRequestBody } from '../request-body.js';
import { keepPreparedHeaders } from '../server-logging.js';
import { withRuntimeRouteParams } from '../runtime-websocket.js';
import { isTransportPath, TRANSPORT_ACTION, TRANSPORT_GUARD_PATH, TRANSPORT_TARGET_PATH } from '../transport-routes.js';
import { checkPageRouteParams, checkRouteParams, resolveComponentRpcTarget, resolveServiceRpcTarget } from './rpc-target.js';
import { realtimeOwnerMiddlewares, resolveRealtimeConnection } from './realtime-target.js';

export function checkSseRouteParams(
    ctx: Pick<RouterContext, 'routeIdMap' | 'pages' | 'layouts'>,
    componentPath: string,
    encoded: string | undefined,
): Record<string, string> | undefined {
    const layout = Object.hasOwn(ctx.layouts, componentPath) && !Object.hasOwn(ctx.pages, componentPath);
    try {
        const value: unknown = JSON.parse(encoded ?? '{}');
        return layout ? checkRouteParams(componentPath, value, true) : checkPageRouteParams(ctx, componentPath, value);
    }
    catch { return undefined; }
}

export function protectTransport(ctx: RouterContext): MiddlewareHandler {
    return async (c, next) => {
        let componentPath: string | undefined;
        let targetPath: string | undefined;
        let action: string | undefined;
        let ownerMiddlewares: MiddlewareHandler[] = [];
        let guarded: Context = c;
        if (c.req.method === 'POST') {
            // A browser sends multipart and text/plain without a CORS preflight, so check the origin here.
            if (!isOriginAllowed(c.req.header('origin'), c.req.url, ctx.allowedOrigins)) {
                await discardRequestBody(c.req.raw, ctx.rpcBodyLimits?.jsonBytes ?? RPC_JSON_REQUEST_MAX_BYTES);
                return c.text('Origin not allowed', 403);
            }
            const suppliedId = c.req.header('X-Cossack-Request-Id');
            const requestId = suppliedId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(suppliedId)
                ? suppliedId : crypto.randomUUID();
            c.header('X-Cossack-Request-Id', requestId);
            const startedAt = performance.now();
            try {
                const body = await readRpcRequest(c, ctx.rpcBodyLimits);
                if (!body || typeof body !== 'object' || Array.isArray(body)) {
                    return c.json({ error: 'Invalid transport body' }, 400);
                }
                if (typeof body.action === 'string') action = body.action;
                await ctx.loadPages?.([body.componentRouteId, body.pageRouteId]
                    .map(id => typeof id === 'string' ? ctx.routeIdMap.get(id) : undefined));
                if (body.service !== undefined) {
                    const target = resolveServiceRpcTarget(ctx, body);
                    if (!target) return c.json({ error: 'Invalid service target', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
                    componentPath = target.pagePath;
                    targetPath = target.ownerPath;
                    guarded = withRuntimeRouteParams(c, target.params);
                } else {
                    const resolved = resolveComponentRpcTarget(ctx, body);
                    if ('error' in resolved) {
                        if (resolved.error === 'params') return c.json({ error: 'Invalid route params', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
                    } else {
                        componentPath = resolved.target.guardPath;
                        targetPath = resolved.target.componentPath;
                        guarded = withRuntimeRouteParams(c, resolved.target.params);
                    }
                }
            } catch (error) {
                if (error instanceof RpcRequestTooLarge) {
                    const info = await ctx.runtimeInfo?.();
                    logRpcFailure({ requestId, route: c.req.path, action: 'unknown', runtime: info?.adapter ?? info?.platform ?? 'unknown', startedAt },
                        'request', 'COSSACK_RPC_REQUEST_TOO_LARGE', { bytes: error.bytes, limitBytes: error.limitBytes });
                    return c.json({ error: error.message, code: error.code, requestId }, 413);
                }
                return c.json({ error: error instanceof RpcError ? error.message : 'Invalid transport body',
                    code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
            }
        } else if (isTransportPath(c.req.path, 'sse')) {
            // An EventSource on the same origin sends no Origin header.
            const origin = c.req.header('origin');
            if (origin && !isOriginAllowed(origin, c.req.url, ctx.allowedOrigins)) return c.text('Origin not allowed', 403);
            const path = ctx.routeIdMap.get(c.req.param('componentRouteId') ?? '');
            await ctx.loadPages?.([path]);
            if (path && (Object.hasOwn(ctx.pages, path) || Object.hasOwn(ctx.layouts, path))) {
                const params = checkSseRouteParams(ctx, path, c.req.query('params'));
                if (!params) return c.json({ error: 'Invalid route params', code: 'COSSACK_RPC_REQUEST_INVALID' }, 400);
                componentPath = path;
                guarded = withRuntimeRouteParams(c, params);
            }
        } else {
            if (!isOriginAllowed(c.req.header('origin'), c.req.url, ctx.allowedOrigins)) return c.text('Origin not allowed', 403);
            const routePath = c.req.query('routePath') || c.req.query('componentPath');
            await ctx.loadPages?.([ctx.routeIdMap.get(c.req.query('page') ?? ''),
                routePath ? ctx.routePathToFilePathMap.get(routePath) ?? routePath : undefined]);
            const resolved = resolveRealtimeConnection(ctx, name => c.req.query(name));
            if ('error' in resolved) {
                if (resolved.error === 'owner' && resolved.status === 404) return c.json({ error: 'Invalid component ID' }, 400);
                return c.text(resolved.message, 400);
            }
            componentPath = resolved.target.guardPath;
            targetPath = resolved.target.owner.id;
            ownerMiddlewares = realtimeOwnerMiddlewares(resolved.target.owner);
            guarded = withRuntimeRouteParams(c, resolved.target.params);
        }
        if (!componentPath) return c.json({ error: 'Invalid component ID', code: 'COSSACK_RPC_NOT_FOUND' }, 400);
        guarded.set(TRANSPORT_GUARD_PATH, componentPath);
        guarded.set(TRANSPORT_TARGET_PATH, targetPath ?? componentPath);
        if (action !== undefined) guarded.set(TRANSPORT_ACTION, action);
        const middlewares = [...ctx.getMiddlewares?.(componentPath) ?? [], ...ownerMiddlewares];
        let index = -1;
        const dispatch = async (position: number): Promise<void> => {
            if (position <= index) throw new Error('next() called multiple times');
            index = position;
            const middleware = middlewares[position];
            if (!middleware) return next();
            const response = await middleware(guarded, () => dispatch(position + 1));
            // `return next()` gives the Context, not a Response.
            if (response instanceof Response) {
                keepPreparedHeaders(c);
                c.res = response;
            }
        };
        await dispatch(0);
        if (c.req.method === 'POST' && c.res.status >= 300 && c.res.status < 400) {
            const location = c.res.headers.get('Location');
            if (location) {
                c.res.headers.delete('Location');
                c.res = c.json({ _cossack_redirect: location }, 200);
            }
        }
        return c.res;
    };
}
