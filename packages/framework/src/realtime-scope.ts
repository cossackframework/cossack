import type { Context } from 'hono';
import type { PageOptions } from '@cossackframework/core';
import { filePathToHttpRoute, routeParameters } from './route-ids.js';

export async function resolveRealtimeScopeKey(c: Context, pageOptions: PageOptions | undefined): Promise<string> {
    if (pageOptions?.scope) return pageOptions.scope(c);
    const user = c.get('user');
    return `user:${user?.id || 'anonymous'}`;
}

export type RealtimeOwnerKind = 'page' | 'layout' | 'component';

export interface RealtimeOwner {
    kind: RealtimeOwnerKind;
    id: string;
    options: PageOptions | undefined;
}

export const REALTIME_SCOPE_KEY_MAX_LENGTH = 2048;

export class RealtimeScopeError extends Error {
    readonly authorizationCode = 'COSSACK_AUTH_FORBIDDEN';
    readonly code = 'COSSACK_REALTIME_SCOPE_INVALID';
    constructor(message: string) {
        super(message);
        this.name = 'RealtimeScopeError';
    }
}

export async function resolveRealtimeOwnerScope(c: Context, owner: RealtimeOwner): Promise<string | undefined> {
    const scope = owner.options?.scope;
    if (typeof scope !== 'function') {
        if (owner.kind === 'component') throw new RealtimeScopeError('A realtime component needs a scope function.');
        return undefined;
    }
    const key: unknown = await scope(c);
    if (typeof key !== 'string' || !key || key.length > REALTIME_SCOPE_KEY_MAX_LENGTH) {
        throw new RealtimeScopeError('A realtime scope function must return a non-empty string.');
    }
    return key;
}

export async function realtimeConnectionScopeKey(c: Context, owner: RealtimeOwner): Promise<string> {
    return await resolveRealtimeOwnerScope(c, owner) ?? resolveRealtimeScopeKey(c, undefined);
}

export function layoutRouteParams(layoutPath: string, params: Record<string, string>): Record<string, string> {
    const declared = routeParameters(filePathToHttpRoute(layoutPath.replace(/\/layout\.ts$/, '/index.ts')));
    const own: Record<string, string> = {};
    for (const { name } of declared) if (Object.hasOwn(params, name)) own[name] = params[name]!;
    return own;
}

/** The name of a live instance. Page rendering and the WebSocket upgrade must get the same name. */
export function realtimeInstanceName(owner: RealtimeOwner, scopeKey: string | undefined, params: Record<string, string>): string {
    if (typeof owner.options?.scope === 'function') {
        if (typeof scopeKey !== 'string' || !scopeKey) throw new RealtimeScopeError('A realtime scope function must return a non-empty string.');
        return `${owner.kind}:${JSON.stringify([owner.id, { scope: scopeKey }])}`;
    }
    if (owner.kind === 'component') throw new RealtimeScopeError('A realtime component needs a scope function.');
    const identity = owner.kind === 'layout' ? layoutRouteParams(owner.id, params) : params;
    const entries = Object.keys(identity).sort().map(key => [key, identity[key]]);
    return `${owner.kind}:${JSON.stringify([owner.id, entries])}`;
}

export function isRealtimeOwner(kind: RealtimeOwnerKind, options: PageOptions | undefined): boolean {
    return options?.transport === 'durable-object' || (kind === 'page' && options?.transport === 'websocket');
}
