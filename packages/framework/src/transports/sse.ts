import { getModuleDefault } from '../module-default.js';
import { Cossack, getLocale, type PageOptions } from '@cossackframework/core';
import { __parseWire, __stringifyWire, createInstance, isOriginAllowed, sanitizeClientState, type CossackServerRuntime } from '@cossackframework/core/internal';
import type { Context } from 'hono';
import type { RouterContext } from '../route-ids.js';
import { createServiceScopeChain } from '../service-scope-chain.js';
import { withRuntimeRouteParams } from '../runtime-websocket.js';
import { checkSseRouteParams } from './security.js';
import { captureRealtimeIdentity, revalidateRealtimeIdentity, RealtimeIdentityConfigurationError, snapshotRealtimeRequest } from '../realtime-context.js';
import { resolveRealtimeScopeKey } from '../realtime-scope.js';
export { resolveRealtimeScopeKey as resolveSseScopeKey } from '../realtime-scope.js';

interface SseStoreEntry {
    state: Record<string, unknown>;
    stateVersion: number;
    requestId?: string;
    connectionCount: number;
    lastActive: number;
}

const SSE_STORE_MAX = 500;
/** The browser connects after the page renders and reconnects after a delay, so keep idle entries. */
export const SSE_STORE_IDLE_TTL_MS = 60_000;
const sseStateStore = new Map<string, SseStoreEntry>();
const localSseWaiters = new Map<string, Set<() => void>>();
/** The events that each open connection still has to send. */
const localSseQueues = new Map<string, Set<SseFrame[]>>();

function notifyLocalSse(storeKey: string): void {
    const waiters = localSseWaiters.get(storeKey);
    if (!waiters) return;
    localSseWaiters.delete(storeKey);
    for (const wake of waiters) wake();
}

function waitForLocalSse(storeKey: string, waitMs: number, signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal.aborted) return resolve();
        let waiters = localSseWaiters.get(storeKey);
        if (!waiters) localSseWaiters.set(storeKey, waiters = new Set());
        const wake = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', wake);
            const current = localSseWaiters.get(storeKey);
            if (current?.delete(wake) && current.size === 0) localSseWaiters.delete(storeKey);
            resolve();
        };
        const timer = setTimeout(wake, waitMs);
        signal.addEventListener('abort', wake, { once: true });
        waiters.add(wake);
    });
}
let localSseCursor = 0;
function nextLocalSseCursor(): number {
    if (localSseCursor === Number.MAX_SAFE_INTEGER) throw new Error('Process-local SSE cursor exhausted');
    return ++localSseCursor;
}

function enforceSseStoreBound(now = Date.now(), keep?: string): void {
    for (const [key, entry] of sseStateStore) {
        if (entry.connectionCount === 0 && now - entry.lastActive >= SSE_STORE_IDLE_TTL_MS) sseStateStore.delete(key);
    }
    while (sseStateStore.size > SSE_STORE_MAX) {
        let oldestKey: string | undefined;
        let oldestTime = Infinity;
        for (const [k, v] of sseStateStore) {
            if (k === keep || v.connectionCount > 0) continue;
            if (v.lastActive < oldestTime) {
                oldestTime = v.lastActive;
                oldestKey = k;
            }
        }
        if (oldestKey === undefined) break;
        sseStateStore.delete(oldestKey);
    }
}

export function __sseStoreSize(): number {
    return sseStateStore.size;
}

export function __sweepSseStore(now = Date.now()): number {
    enforceSseStoreBound(now);
    return sseStateStore.size;
}

export function __sseStoreState(storeKey: string): Record<string, unknown> | undefined {
    return sseStateStore.get(storeKey)?.state;
}

export function __resetSseStore(): void {
    sseStateStore.clear();
}

function sseStoreKey(componentRouteId: string, scopeKey: string): string {
    return `${componentRouteId}:${scopeKey}`;
}

export const SSE_COORDINATOR_BINDING = 'COSSACK_SSE';

export interface SseCoordinatorNamespace {
    getByName(name: string): SseCoordinatorStub;
}

export interface SseCoordinatorStub {
    initialize(state: string): Promise<{ state: string; cursor: number; fresh: boolean }>;
    currentState(): Promise<{ state: string; cursor: number } | null>;
    updates(after: number, waitMs?: number, waiterId?: string): Promise<{
        snapshot: { state: string; cursor: number };
        resync: boolean;
        events: Array<{ cursor: number; event: string; data: string }>;
        retryAfterMs?: number;
    }>;
    cancelWait(waiterId: string): Promise<void>;
    publish(state: string, requestId?: string): Promise<{ state: string; cursor: number }>;
    broadcast(event: string, data: string): Promise<unknown>;
    execute(action: (state: string) => Promise<Response>, operationId?: string, abort?: () => Promise<void>): Promise<Response>;
    cancel(operationId: string): Promise<void>;
}

export function isCloudflareRuntime(): boolean {
    return typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
}

export function getSseCoordinator(env: unknown): SseCoordinatorNamespace | undefined {
    const binding = (env as Record<string, unknown> | null | undefined)?.[SSE_COORDINATOR_BINDING];
    return typeof (binding as SseCoordinatorNamespace | null | undefined)?.getByName === 'function'
        ? (binding as SseCoordinatorNamespace)
        : undefined;
}

export function sseScopeName(componentRouteId: string, scopeKey: string): string {
    return JSON.stringify([componentRouteId, scopeKey]);
}

export function getSseScopeStub(
    env: unknown,
    componentRouteId: string,
    scopeKey: string,
): SseCoordinatorStub | undefined {
    return getSseCoordinator(env)?.getByName(sseScopeName(componentRouteId, scopeKey));
}

export function sseBindingMissingMessage(): string {
    return '[Cossack] SSE pages on Cloudflare need the SseDurableObject Durable Object. Export it from your Worker entry ' +
        "('@cossackframework/framework/SseDurableObject'), and add SseDurableObject: exports.durableObject({ storage: 'sqlite' }) " +
        'to "exports" in cloudflare.config.ts.';
}

export function sseBindingMissingResponse(): Response {
    return Response.json({ code: 'COSSACK_SSE_BINDING_MISSING', error: sseBindingMissingMessage() }, { status: 500 });
}

class CoordinatorSseRuntime implements CossackServerRuntime {
    private pendingBroadcasts: Promise<unknown>[] = [];
    constructor(private readonly stub: Pick<SseCoordinatorStub, 'broadcast'>) {}

    private enqueue(event: string, data: string): void {
        const pending = this.stub.broadcast(event, data);
        void pending.catch(() => {});
        this.pendingBroadcasts.push(pending);
    }

    async flush(): Promise<void> {
        while (this.pendingBroadcasts.length) await Promise.all(this.pendingBroadcasts.splice(0));
    }

    async onClientMessage(): Promise<void> {
    }

    broadcastState(_partialState: Record<string, any>): void {
    }

    broadcastEvent(eventName: string, payload: any[]): void {
        this.enqueue('event', __stringifyWire({ eventName, payload }));
    }

    sendClientAction(_client: unknown, action: string, payload: any[]): void {
        this.enqueue('client-action', __stringifyWire({ action, payload }));
    }

    async persistState(): Promise<void> {
    }
}

class LocalSseRuntime extends CoordinatorSseRuntime {
    constructor(storeKey: string) {
        super({ async broadcast(event: string, data: string) {
            for (const queue of localSseQueues.get(storeKey) ?? []) queue.push({ event, data });
            notifyLocalSse(storeKey);
        } });
    }
}

export function attachLocalSseRuntime(instance: any, storeKey: string): LocalSseRuntime {
    return instance._runtime = new LocalSseRuntime(storeKey);
}

export function attachCoordinatorRuntime(instance: any, stub: SseCoordinatorStub): CoordinatorSseRuntime {
    const runtime = new CoordinatorSseRuntime(stub);
    instance._runtime = runtime;
    return runtime;
}

export function hydrateSseScopeState(instance: any, state: Record<string, unknown> | undefined | null): void {
    if (!state || typeof state !== 'object') return;
    const safeState = sanitizeClientState(instance.constructor, state);
    for (const key in safeState) instance[key] = safeState[key];
    const publicStateKeys = new Set(Object.keys(instance.getPublicState()));
    for (const key of Object.keys(state)) {
        if (key in safeState) continue;
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
        if (publicStateKeys.has(key)) instance[key] = (state as Record<string, unknown>)[key];
    }
}

function detachSseState(state: Record<string, unknown>): Record<string, unknown> {
    return __parseWire(__stringifyWire(state ?? {}));
}

export function registerSseStoreEntry(
    ctx: RouterContext,
    path: string,
    scopeKey: string,
    publicState: Record<string, unknown>,
): void {
    const componentRouteId = ctx.routePathToIdMap.get(path);
    if (componentRouteId) {
        const storeKey = sseStoreKey(componentRouteId, scopeKey);
        sseStateStore.set(storeKey, {
            state: detachSseState(publicState),
            stateVersion: nextLocalSseCursor(),
            connectionCount: sseStateStore.get(storeKey)?.connectionCount ?? 0,
            lastActive: Date.now(),
        });
        enforceSseStoreBound(Date.now(), storeKey);
        notifyLocalSse(storeKey);
    }
}

const SSE_HEADERS = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
};

export function handleSseEndpoint(ctx: RouterContext) {
    return async (c: Context) => {
        // EventSource sends no Origin header on the same origin, so check it only when present.
        const requestOrigin = c.req.header('origin');
        if (requestOrigin && !isOriginAllowed(requestOrigin, c.req.url, ctx.allowedOrigins)) {
            return new Response('Origin not allowed', { status: 403 });
        }
        const { componentRouteId } = c.req.param();
        const requestedScopeKey = c.req.query('scopeKey');
        const componentPath = ctx.routeIdMap.get(componentRouteId);
        if (!componentPath) return new Response('Invalid component ID', { status: 400 });

        const module = ctx.pages[componentPath] || ctx.layouts[componentPath];
        if (!module) return new Response('Component not found', { status: 404 });
        const PageComponent = getModuleDefault(module as object) as new () => Cossack;
        if (!PageComponent || typeof PageComponent !== 'function') return new Response('Invalid component', { status: 500 });

        const pageOptions = Reflect.getMetadata('page:options', PageComponent) as PageOptions | undefined;
        const params = checkSseRouteParams(ctx, componentPath, c.req.query('params'));
        if (!params) return c.json({ error: 'Invalid route params', code: 'COSSACK_RPC_REQUEST_INVALID' }, 400);
        const componentContext = withRuntimeRouteParams(c, params);
        const effectiveScopeKey = await resolveRealtimeScopeKey(componentContext, pageOptions);
        if (!requestedScopeKey || requestedScopeKey !== effectiveScopeKey) {
            return new Response('Forbidden: scopeKey does not match the authenticated scope', { status: 403 });
        }

        let identity: Awaited<ReturnType<typeof captureRealtimeIdentity>>;
        try { identity = await captureRealtimeIdentity(c); }
        catch (error) {
            if (error instanceof RealtimeIdentityConfigurationError) return c.json({ code: 'COSSACK_REALTIME_AUTH_REQUIRED',
                error: 'Realtime authentication needs a valid revalidation provider.' }, 409);
            return c.json({ code: 'COSSACK_REALTIME_AUTH_UNAVAILABLE', error: 'Realtime authentication is unavailable. Reload to try again.' }, 503);
        }
        const originalUserId = c.get('user')?.id;
        const locale = getLocale();
        const authSnapshot = snapshotRealtimeRequest(c, params, locale);
        const authorize = () => revalidateRealtimeIdentity(authSnapshot, params, identity, ctx.getMiddlewares?.(componentPath) ?? [], async fresh =>
            fresh.get('user')?.id === originalUserId && await resolveRealtimeScopeKey(fresh, pageOptions) === effectiveScopeKey, locale);

        const coordinator = getSseCoordinator(c.env);
        if (coordinator) {
            return handleCoordinatorSubscription(componentContext, ctx, componentRouteId, effectiveScopeKey, PageComponent, authorize);
        }
        if (isCloudflareRuntime()) return sseBindingMissingResponse();

        const storeKey = sseStoreKey(componentRouteId, effectiveScopeKey);
        let entry = sseStateStore.get(storeKey);

        if (!entry) {
            const state = await buildColdStartState(componentContext, ctx, componentPath, effectiveScopeKey, PageComponent);
            entry = sseStateStore.get(storeKey);
            if (!entry) {
                entry = { state, stateVersion: nextLocalSseCursor(), connectionCount: 0, lastActive: Date.now() };
                sseStateStore.set(storeKey, entry);
                enforceSseStoreBound(Date.now(), storeKey);
            }
        }

        entry.connectionCount++;
        entry.lastActive = Date.now();

        const pending: SseFrame[] = [
            { event: 'state-update', data: __stringifyWire(entry.state), cursor: entry.stateVersion },
            { event: 'connected', data: '{}' },
        ];
        let lastVersion = entry.stateVersion;
        const queue: SseFrame[] = [];
        localSseQueues.set(storeKey, (localSseQueues.get(storeKey) ?? new Set()).add(queue));
        const read = (): SseFrame[] => {
            const events = queue.splice(0);
            const current = sseStateStore.get(storeKey);
            if (!current || current.stateVersion === lastVersion) return events;
            lastVersion = current.stateVersion;
            return [...events, { event: 'state-update', cursor: lastVersion, data: __stringifyWire({ ...current.state,
                ...(current.requestId === undefined ? {} : { _cossack_request_id: current.requestId }) }) }];
        };
        const poll: SsePoll = async (waitMs, pollSignal) => {
            const events = read();
            if (events.length || waitMs <= 0) return events;
            await waitForLocalSse(storeKey, waitMs, pollSignal);
            return read();
        };
        const cleanup = () => {
            const queues = localSseQueues.get(storeKey);
            if (queues?.delete(queue) && !queues.size) localSseQueues.delete(storeKey);
            const e = sseStateStore.get(storeKey);
            if (e) {
                e.connectionCount = Math.max(0, e.connectionCount - 1);
                e.lastActive = Date.now();
            }
            enforceSseStoreBound();
        };
        return new Response(authorizedSseStream(c.req.raw.signal, pending, poll, authorize, cleanup), { headers: SSE_HEADERS });
    };
}

async function buildColdStartState(
    c: Context,
    ctx: RouterContext,
    componentPath: string,
    scopeKey: string,
    PageComponent: new () => Cossack,
): Promise<Record<string, unknown>> {
    const facilities = { context: c, user: c.get('user'), env: c.env };
    const chain = await createServiceScopeChain({
        componentPath, layouts: ctx.layouts, owners: ctx.owners, routePathToIdMap: ctx.routePathToIdMap, scopeKey, facilities,
    });
    let instance: Cossack | undefined;
    try {
        instance = createInstance(PageComponent, { serviceScope: chain.scope });
        await instance.bootstrap({ ...facilities, runtime: await ctx.runtimeInfo?.(), skipInit: true });
        instance._render();
        return detachSseState(instance.getPublicState());
    } finally {
        try { await instance?.destroyAsync(); }
        finally { await chain.root.disposeAsync(); }
    }
}

async function handleCoordinatorSubscription(
    c: Context,
    ctx: RouterContext,
    componentRouteId: string,
    scopeKey: string,
    PageComponent: new () => Cossack,
    authorize: () => Promise<boolean>,
): Promise<Response> {
    const stub = getSseScopeStub(c.env, componentRouteId, scopeKey)!;
    const rawCursor = c.req.header('last-event-id') ?? c.req.query('cursor');
    const cursor = rawCursor === undefined || rawCursor === '' ? undefined : Number(rawCursor);
    if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 0)) {
        return new Response('Invalid SSE cursor', { status: 400 });
    }

    let snapshot = await stub.currentState();
    if (!snapshot) {
        const path = ctx.routeIdMap.get(componentRouteId)!;
        const state = await buildColdStartState(c, ctx, path, scopeKey, PageComponent);
        snapshot = await stub.initialize(__stringifyWire(state));
    }

    const signal = c.req.raw.signal;
    let after = cursor ?? snapshot.cursor;
    const initial = await stub.updates(after);
    // Send the old events first. A newer cursor tells the browser it already has them.
    const pending: SseFrame[] = [];
    if (initial.resync) pending.push({ event: 'resync', data: JSON.stringify({ cursor: initial.snapshot.cursor }) });
    else pending.push(...initial.events);
    pending.push({ event: 'state-update', data: initial.snapshot.state, cursor: initial.snapshot.cursor });
    pending.push({ event: 'connected', data: JSON.stringify({ cursor: initial.snapshot.cursor }) });
    after = initial.snapshot.cursor;

    const poll: SsePoll = async (waitMs, pollSignal) => {
        if (pollSignal.aborted) return [];
        const waiterId = crypto.randomUUID();
        const call = stub.updates(after, waitMs, waiterId);
        let release: (() => void) | undefined;
        const aborted = new Promise<null>(resolve => {
            release = () => {
                resolve(null);
                try { void stub.cancelWait(waiterId).catch(() => {}); } catch { }
            };
            pollSignal.addEventListener('abort', release, { once: true });
        });
        let updates: Awaited<typeof call> | null;
        try { updates = await Promise.race([call, aborted]); }
        finally { pollSignal.removeEventListener('abort', release!); }
        if (!updates) { void call.catch(() => {}); return []; }
        if (updates.resync) {
            after = updates.snapshot.cursor;
            return [{ event: 'resync', data: JSON.stringify({ cursor: updates.snapshot.cursor }) },
                { event: 'state-update', data: updates.snapshot.state, cursor: updates.snapshot.cursor }];
        }
        after = updates.events.at(-1)?.cursor ?? after;
        return updates.events;
    };
    return new Response(authorizedSseStream(signal, pending, poll, authorize), { headers: SSE_HEADERS });
}

type SseFrame = { event: string; data: string; cursor?: number };
type SsePoll = (waitMs: number, signal: AbortSignal) => Promise<SseFrame[]>;

export const SSE_HEARTBEAT_MS = 15_000;
export const SSE_AUTH_MAX_AGE_MS = 5_000;
const SSE_EMPTY_POLL_BACKOFF_MS = 1_000;

function authorizedSseStream(
    signal: AbortSignal,
    pending: SseFrame[],
    poll: SsePoll,
    authorize: () => Promise<boolean>,
    onClose: () => void = () => {},
): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    const local = new AbortController();
    let closed = false;
    let lastWrite = Date.now();
    let lastAuth = 0;
    let batchAuthorized = false;
    let streamController: ReadableStreamDefaultController<Uint8Array>;
    const cleanup = () => {
        if (closed) return;
        closed = true;
        signal.removeEventListener('abort', abort);
        local.abort();
        onClose();
    };
    const abort = () => {
        if (closed) return;
        cleanup();
        streamController.close();
    };
    const sleep = (ms: number) => new Promise<void>(resolve => {
        if (local.signal.aborted) return resolve();
        const done = () => { clearTimeout(timer); local.signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, ms);
        local.signal.addEventListener('abort', done, { once: true });
    });
    return new ReadableStream<Uint8Array>({
        start(controller) {
            streamController = controller;
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
        },
        async pull(controller) {
            try {
                while (!closed) {
                    const heartbeat = Date.now() - lastWrite >= SSE_HEARTBEAT_MS;
                    if (pending.length || heartbeat) {
                        if (!batchAuthorized || heartbeat || Date.now() - lastAuth >= SSE_AUTH_MAX_AGE_MS) {
                            const allowed = await authorize();
                            if (closed) return;
                            if (!allowed) {
                                controller.enqueue(encoder.encode('event: authorization-error\ndata: {"code":"COSSACK_REALTIME_AUTH_CHANGED"}\n\n'));
                                cleanup(); controller.close(); return;
                            }
                            lastAuth = Date.now();
                            batchAuthorized = true;
                        }
                        const event = pending.shift();
                        controller.enqueue(encoder.encode(event
                            ? `event: ${event.event}\n${event.cursor === undefined ? '' : `id: ${event.cursor}\n`}data: ${event.data}\n\n`
                            : ': heartbeat\n\n'));
                        lastWrite = Date.now();
                        return;
                    }
                    const waitMs = Math.max(0, SSE_HEARTBEAT_MS - (Date.now() - lastWrite));
                    const started = Date.now();
                    const events = await poll(waitMs, local.signal);
                    if (closed) return;
                    if (events.length) {
                        pending.push(...events);
                        batchAuthorized = false;
                        continue;
                    }
                    // Without this wait, an early empty answer makes a busy loop.
                    const backoff = Math.min(waitMs, SSE_EMPTY_POLL_BACKOFF_MS) - (Date.now() - started);
                    if (backoff > 0) await sleep(backoff);
                }
            } catch (error) {
                if (closed) return;
                cleanup();
                controller.error(error);
            }
        },
        cancel() { cleanup(); },
    }, { highWaterMark: 0 });
}

export function readSseState(storeKey: string): Record<string, unknown> | undefined {
    const entry = sseStateStore.get(storeKey);
    return entry && detachSseState(entry.state);
}

export function syncSseState(
    storeKey: string,
    responseData: Record<string, any>,
    requestId?: string,
): number | undefined {
    const entry = sseStateStore.get(storeKey);
    if (entry) {
        const cursor = nextLocalSseCursor();
        const next = detachSseState(responseData);
        for (const k in next) {
            if (k !== '_cossack_return' && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
                entry.state[k] = next[k];
            }
        }
        entry.stateVersion = cursor;
        entry.requestId = requestId;
        entry.lastActive = Date.now();
        notifyLocalSse(storeKey);
        return entry.stateVersion;
    }
}
