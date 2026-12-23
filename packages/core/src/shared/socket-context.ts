import { Context } from 'hono';

export interface SocketRequestSnapshot {
    url: string;
    params: Record<string, string>;
    headers: [string, string][];
    locale?: string;
}

export type RealtimeOwnerKind = 'page' | 'layout' | 'component';

export interface SocketPeerAttachment {
    user?: unknown;
    request?: SocketRequestSnapshot;
    identity?: unknown;
    componentPath?: string;
    scopeKey?: string;
    owner?: RealtimeOwnerKind;
    guardPath?: string;
}

export function snapshotSocketRequest(request: Request, params: Record<string, string>): SocketRequestSnapshot {
    const headers: [string, string][] = [];
    const locale = request.headers.get('x-cossack-realtime-locale') ?? request.headers.get('accept-language') ?? 'en';
    for (const [name, value] of request.headers) {
        if (['cookie', 'authorization', 'proxy-authorization', 'set-cookie', 'x-api-key', 'x-auth-token',
            'x-user-id', 'x-user-data', 'x-component-path',
            'x-cossack-realtime-identity', 'x-cossack-realtime-scope', 'x-cossack-realtime-locale', 'x-cossack-realtime-target-valid',
            'x-cossack-realtime-owner', 'x-cossack-realtime-guard',
            'connection', 'upgrade'].includes(name) || name.startsWith('sec-websocket-')) continue;
        headers.push([name, value]);
    }
    return { url: request.url, params: { ...params }, headers, locale };
}

export function socketRequestContext(snapshot: SocketRequestSnapshot, env: unknown, user: unknown): Context {
    const context = new Context(new Request(snapshot.url, { headers: snapshot.headers }), {
        env, path: new URL(snapshot.url).pathname,
    });
    context.set('user', user);
    const request = new Proxy(context.req, {
        get(target, property) {
            if (property === 'param') return (key?: string) => key === undefined ? { ...snapshot.params }
                : Object.hasOwn(snapshot.params, key) ? snapshot.params[key] : undefined;
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return new Proxy(context, {
        get(target, property) {
            if (property === 'req') return request;
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}
