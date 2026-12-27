import type { Context } from 'hono';
import { getLocale } from '@cossackframework/core';
import { isOriginAllowed } from '@cossackframework/core/internal';
import type { RouterContext } from '../route-ids.js';
import { withRuntimeRouteParams } from '../runtime-websocket.js';
import { realtimeConnectionScopeKey, realtimeInstanceName } from '../realtime-scope.js';
import { captureRealtimeIdentity } from '../realtime-identity.js';
import { resolveRealtimeConnection, type RealtimeTargetContext } from './realtime-target.js';

const INTERNAL_HEADERS = [
    'X-Component-Path', 'X-User-ID', 'X-User-Data',
    'X-Cossack-Realtime-Identity', 'X-Cossack-Realtime-Scope', 'X-Cossack-Realtime-Locale',
    'X-Cossack-Realtime-Target-Valid', 'X-Cossack-Realtime-Owner', 'X-Cossack-Realtime-Guard',
];

export function handleWebSocketProxy(ctx: Pick<RouterContext, 'allowedOrigins'> & RealtimeTargetContext) {
    return async (c: Context) => {
        // A WebSocket has no CORS, so another site can open one with the user's cookies.
        if (!isOriginAllowed(c.req.header('origin'), c.req.url, ctx.allowedOrigins)) {
            return new Response('Origin not allowed', { status: 403 });
        }
        const user = c.get('user');
        const durableObjectId = c.req.param('id');
        const resolved = resolveRealtimeConnection(ctx, name => c.req.query(name));
        if ('error' in resolved) return new Response(resolved.message, { status: resolved.status });
        const { owner, guardPath, params } = resolved.target;
        const scopeKey = await realtimeConnectionScopeKey(withRuntimeRouteParams(c, params), owner);

        const doBinding = c.env.COSSACK_OBJECT;
        let id: unknown;
        let rejectAuthorization = false;
        try {
            const expected = doBinding.idFromName(realtimeInstanceName(owner, owner.options?.scope ? scopeKey : undefined, params));
            if (expected.toString() !== durableObjectId) rejectAuthorization = true;
            id = doBinding.idFromString(durableObjectId);
        } catch { return new Response('Invalid WebSocket target', { status: 400 }); }
        const stub = doBinding.get(id);
        const url = new URL(c.req.url);
        url.searchParams.set('params', JSON.stringify(params));
        const request = new Request(url, c.req.raw);

        // Remove these if the client sent them. The Durable Object trusts them.
        for (const name of INTERNAL_HEADERS) request.headers.delete(name);
        request.headers.set('X-Component-Path', owner.id);
        request.headers.set('X-Cossack-Realtime-Owner', owner.kind);
        request.headers.set('X-Cossack-Realtime-Guard', guardPath);
        // Header values must be Latin-1, so encode the id.
        if (user) request.headers.set('X-User-ID', encodeURIComponent(String(user.id)));
        let identity: Awaited<ReturnType<typeof captureRealtimeIdentity>>;
        try { identity = await captureRealtimeIdentity(c); }
        catch { identity = null; rejectAuthorization = true; }
        if (identity) request.headers.set('X-Cossack-Realtime-Identity', JSON.stringify(identity));
        request.headers.set('X-Cossack-Realtime-Scope', encodeURIComponent(scopeKey));
        request.headers.set('X-Cossack-Realtime-Locale', getLocale());
        request.headers.set('X-Cossack-Realtime-Target-Valid', rejectAuthorization ? 'false' : 'true');

        return await stub.fetch(request);
    };
}
