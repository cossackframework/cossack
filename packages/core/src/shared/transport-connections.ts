import { parseWire } from './wire';
import { applyStateToComponent } from './method-proxy';
import { hasOptimisticCalls, resetOptimisticSnapshotHistory, optimisticCallForRequest } from './optimistic-state';
import { resetSseSnapshotCursor } from './rpc-state';
import { isSharedMethod } from './shared-method';
import { transportPath } from './transport-routes';
import { rpcCancellations, validateRpcFrame, RPC_STREAM_MAX_FRAME_BYTES, RpcError, type RpcStreamFrame, type RpcSocket } from './rpc-stream';
import { isRealtimeComponent, realtimeComponentId, type RealtimeDescriptor } from './realtime-owner';
import { collectClientMethodMetadata, collectEventHandlers } from './reactive-metadata';

export type SocketFrameSink = (frame: RpcStreamFrame, interrupted?: boolean, bytes?: number) => void;

export function wsPendingCalls(ws: RpcSocket): Map<string, SocketFrameSink> {
    const socket = ws as { __cossack_rpc_pending?: Map<string, SocketFrameSink> };
    return socket.__cossack_rpc_pending ??= new Map();
}

const encoder = new TextEncoder();

export function failPendingSocketCalls(ws: RpcSocket): void {
    const pending = wsPendingCalls(ws);
    for (const [requestId, sink] of [...pending]) {
        sink({ v: 1, type: 'error', requestId,
            code: 'COSSACK_RPC_TRANSPORT_CLOSED',
            message: 'The realtime connection closed before the call finished. The server result is unknown.' }, true);
    }
    pending.clear();
    rpcCancellations(ws).clear();
}

export function routeSocketFrame(ws: RpcSocket, data: unknown, raw?: string): boolean {
    if (!data || typeof data !== 'object' || typeof (data as any).requestId !== 'string') return false;
    const frame = data as unknown as RpcStreamFrame;
    const sink = wsPendingCalls(ws).get(frame.requestId);
    if (sink) {
        try {
            validateRpcFrame(frame);
            const bytes = encoder.encode(raw ?? JSON.stringify(frame)).length;
            if (bytes > RPC_STREAM_MAX_FRAME_BYTES) {
                throw new RpcError('COSSACK_RPC_STREAM_TOO_LARGE', 'RPC frame exceeds the byte limit.');
            }
            sink(frame, undefined, bytes);
            if (frame.type !== 'yield') wsPendingCalls(ws).delete(frame.requestId);
        } catch (error) {
            sink({ v: 1, type: 'error', requestId: frame.requestId,
                code: error instanceof RpcError ? error.code : 'COSSACK_RPC_STREAM_INVALID',
                message: error instanceof RpcError ? error.message : 'Invalid RPC frame.' }, true);
            wsPendingCalls(ws).delete(frame.requestId);
        }
    }
    return true;
}

export interface RealtimeConnectionStatus {
    state: 'connecting' | 'open' | 'reconnecting' | 'closed';
    attempts: number;
    lastEventId?: number | string;
    lastError?: string;
    /** True when the last reconnect loaded a full snapshot. */
    resynced?: boolean;
    updatedAt: number;
}

export interface RealtimeStatusRecord {
    sse: RealtimeConnectionStatus;
    websocket: RealtimeConnectionStatus;
}

export function realtimeStatus(component: any): RealtimeStatusRecord {
    return component.__realtimeStatus ??= {
        sse: { state: 'connecting', attempts: 0, updatedAt: Date.now() },
        websocket: { state: 'connecting', attempts: 0, updatedAt: Date.now() },
    };
}

function updateStatus(
    component: any,
    transport: 'sse' | 'websocket',
    patch: Partial<RealtimeConnectionStatus>,
): void {
    Object.assign(realtimeStatus(component)[transport], patch, { updatedAt: Date.now() });
    component.requestUpdate?.();
}

const socketOpenWaiters = new WeakMap<object, Set<(open: boolean) => void>>();

function settleSocketWaiters(component: object, open: boolean): void {
    const waiters = socketOpenWaiters.get(component);
    if (!waiters) return;
    socketOpenWaiters.delete(component);
    for (const settle of waiters) settle(open);
}

export function isSocketPending(component: any): boolean {
    const state = component?.__realtimeStatus?.websocket?.state;
    return state === 'connecting' || state === 'reconnecting';
}

export function whenSocketOpen(component: object, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
    return new Promise(resolve => {
        let waiters = socketOpenWaiters.get(component);
        if (!waiters) socketOpenWaiters.set(component, waiters = new Set());
        const settle = (open: boolean) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', aborted);
            waiters!.delete(settle);
            resolve(open);
        };
        const aborted = () => settle(false);
        const timer = setTimeout(() => settle(false), timeoutMs);
        if (signal.aborted) return settle(false);
        signal.addEventListener('abort', aborted, { once: true });
        waiters.add(settle);
    });
}

/** Milliseconds: 500, doubled on each attempt, at most 30,000. */
export function realtimeReconnectDelay(attempts: number): number {
    return Math.min(30_000, 500 * 2 ** Math.min(Math.max(attempts - 1, 0), 6));
}

const socketDisposers = new WeakMap<object, () => void>();

export function disconnectWebSocket(component: any): void {
    const socket: WebSocket | undefined = component.websocket;
    if (!socket) return;
    component.websocket = undefined;
    Object.assign(realtimeStatus(component).websocket, { state: 'closed', updatedAt: Date.now() });
    const dispose = socketDisposers.get(socket);
    if (dispose) dispose();
    else {
        (socket as any).__cossack_intentional_close = true;
        failPendingSocketCalls(socket);
        socket.close();
    }
}

interface RealtimeConnectionPlan {
    target: string;
    query: Record<string, string>;
}

function currentPage(component: any): Record<string, string> | undefined {
    const page = component.getInitialStateFromWindow();
    if (typeof page?.componentRouteId !== 'string') return undefined;
    return {
        page: page.componentRouteId,
        pathname: page.metadata?.pathname || page.pathname || '',
        params: JSON.stringify(page.metadata?.params || {}),
    };
}

/** Read the current page each time, because a layout keeps its connection across pages. */
function planRealtimeConnection(component: any): RealtimeConnectionPlan | { error: string } | undefined {
    if (isRealtimeComponent(component)) {
        const id = realtimeComponentId(component.constructor)!;
        const targets = component.getInitialStateFromWindow()?.realtimeComponents;
        const target = targets && Object.hasOwn(targets, id) ? targets[id] : undefined;
        const page = currentPage(component);
        if (typeof target !== 'string' || !target || !page) {
            return { error: 'The server did not authorize a realtime connection for this component.' };
        }
        return { target, query: { component: id, ...page } };
    }
    const descriptor: RealtimeDescriptor | null | undefined = component.__cossack_realtime;
    if (descriptor === null) return { error: 'The server did not authorize a realtime connection for this component.' };
    if (descriptor?.owner === 'layout') {
        const page = currentPage(component);
        const layout = component.__cossack_componentRouteId;
        if (!page || typeof layout !== 'string') return { error: 'The layout has no realtime route identity.' };
        return { target: descriptor.target, query: { layout, ...page } };
    }
    const initialState = component.getInitialStateFromWindow();
    const target = descriptor?.target ?? initialState?.realtimeTarget;
    if (!target) return undefined;
    const routePath = initialState?.routePath || initialState?.metadata?.routePath || initialState?.metadata?.componentPath;
    if (!routePath) {
        console.error('[Cossack] Cannot connect WebSocket: routePath not found in initial state.');
        return undefined;
    }
    return { target, query: {
        routePath,
        pathname: initialState?.metadata?.pathname || '',
        params: JSON.stringify(initialState?.metadata?.params || {}),
    } };
}

export function connectWebSocket(component: any): void {
    if (component._phase === 'Destroyed') return;
    disconnectWebSocket(component);
    const first = planRealtimeConnection(component);
    if (!first) return;
    if ('error' in first) {
        updateStatus(component, 'websocket', { state: 'closed', attempts: 0, lastError: first.error });
        settleSocketWaiters(component, false);
        return;
    }

    const socketUrl = (plan: RealtimeConnectionPlan) => {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${protocol}//${window.location.host}${transportPath('websocket', plan.target)}?${new URLSearchParams(plan.query)}`;
    };

    const connect = (attempt: number) => {
        const next = attempt === 0 ? first : planRealtimeConnection(component);
        const plan = next && !('error' in next) ? next : first;
        const ws = new WebSocket(socketUrl(plan));
        component.websocket = ws;
        let closed = false;
        let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
        let stopPing = () => {};
        const ownsSocket = () => component.websocket === ws &&
            !(ws as any).__cossack_intentional_close && component._phase !== 'Destroyed';
        const isCurrent = () => !closed && ownsSocket();
        updateStatus(component, 'websocket',
            attempt === 0 ? { state: 'connecting', attempts: 0 } : { state: 'reconnecting', attempts: attempt });

        ws.onopen = () => {
            if (!isCurrent()) return;
            attempt = 0;
            resetOptimisticSnapshotHistory(component);
            updateStatus(component, 'websocket', { state: 'open', attempts: 0, lastError: undefined });
            settleSocketWaiters(component, true);
        };
        ws.onmessage = (event: MessageEvent) => {
            if (!isCurrent()) return;
            if (event.data === 'pong') {
                return;
            }
            let data: any;
            try {
                data = parseWire(event.data);
            } catch (e) {
                console.error('[Cossack] Ignoring malformed WebSocket message:', e);
                return;
            }
            if (!data || typeof data !== 'object') return;
            if (data.type === 'authorization-error' && data.code === 'COSSACK_REALTIME_AUTH_CHANGED') {
                closed = true;
                stopPing();
                clearTimeout(reconnectTimer);
                (ws as any).__cossack_intentional_close = true;
                if (component.websocket === ws) component.websocket = undefined;
                socketDisposers.delete(ws);
                ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
                failPendingSocketCalls(ws);
                try { ws.close(1008, 'Realtime authorization changed'); } catch { }
                updateStatus(component, 'websocket', {
                    state: 'closed', attempts: 0,
                    lastError: 'Realtime authorization changed. Reload the page to reconnect.',
                });
                settleSocketWaiters(component, false);
                return;
            }
            if (routeSocketFrame(ws, data, typeof event.data === 'string' ? event.data : undefined)) return;
            if (typeof data.type !== 'string') return;
            if (data.type === 'state-update') {
                applyStateToComponent(component, data.state || {});
            } else if (data.type === 'action-complete') {
                const { action } = data;
                if (hasOptimisticCalls(component, action)) return;
                if (component.loading[action]) {
                    component.loading[action]--;
                    if (component.loading[action] <= 0) delete component.loading[action];
                }
                component.requestUpdate();
            } else if (data.type === 'client-action') {
                const { action, payload } = data;
                const clientMethods = collectClientMethodMetadata(component.constructor);
                if (clientMethods[action] && !isSharedMethod(component.constructor, action) && component.hasMethod(action)) {
                    const method = component.getMethod(action);
                    (method as any)(...payload);
                }
            } else if (data.type === 'event') {
                const { eventName, payload } = data;
                const eventHandlers = collectEventHandlers(component.constructor);
                if (eventHandlers[eventName]) {
                    for (const handlerMethod of eventHandlers[eventName]) {
                        if (!isCurrent()) return;
                        if (component.hasMethod(handlerMethod)) {
                            const method = component.getMethod(handlerMethod);
                            (method as any)(...payload);
                        }
                    }
                }
            }
        };

        const pingInterval = setInterval(() => {
            if (isCurrent() && ws.readyState === WebSocket.OPEN) {
                ws.send('ping');
            }
        }, 25000);
        stopPing = () => clearInterval(pingInterval);
        ws.onclose = () => {
            if (closed) return;
            closed = true;
            stopPing();
            failPendingSocketCalls(ws);
            if (component.websocket !== ws) return;
            if ((ws as any).__cossack_intentional_close || component._phase === 'Destroyed') {
                Object.assign(realtimeStatus(component).websocket, { state: 'closed', updatedAt: Date.now() });
                settleSocketWaiters(component, false);
                if (component._phase !== 'Destroyed') component.requestUpdate?.();
                return;
            }
            const nextAttempt = attempt + 1;
            updateStatus(component, 'websocket', {
                state: 'reconnecting',
                attempts: nextAttempt,
                lastError: 'WebSocket closed before the component was destroyed.',
            });
            reconnectTimer = setTimeout(() => {
                if (ownsSocket()) {
                    connect(nextAttempt);
                }
            }, realtimeReconnectDelay(nextAttempt));
        };
        ws.onerror = () => {
            if (!isCurrent()) return;
            stopPing();
            updateStatus(component, 'websocket', {
                lastError: 'WebSocket error; the connection is closed or reconnecting.',
            });
        };
        socketDisposers.set(ws, () => {
            closed = true;
            (ws as any).__cossack_intentional_close = true;
            stopPing();
            clearTimeout(reconnectTimer);
            socketDisposers.delete(ws);
            ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
            failPendingSocketCalls(ws);
            settleSocketWaiters(component, false);
            ws.close();
        });
    };
    connect(0);
}

// An open SSE connection keeps its Durable Object running, and that costs money.
const SSE_HIDDEN_LIMIT_MS = 5 * 60_000;
const sseVisibility = new WeakMap<object, () => void>();

function watchSseVisibility(component: any): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let paused = false;
    const change = () => {
        clearTimeout(timer);
        if (document.visibilityState === 'hidden') {
            timer = setTimeout(() => { paused = true; closeSSE(component); component.requestUpdate(); }, SSE_HIDDEN_LIMIT_MS);
        } else if (paused) {
            paused = false;
            openSSE(component, realtimeStatus(component).sse.lastEventId);
        }
    };
    document.addEventListener('visibilitychange', change);
    sseVisibility.set(component, () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', change);
        sseVisibility.delete(component);
    });
    if (document.visibilityState === 'hidden') change();
}

export function disconnectSSE(component: any): void {
    sseVisibility.get(component)?.();
    closeSSE(component);
}

/** `EventSource.close()` sends no event, so update the state first. */
function closeSSE(component: any): void {
    const source: EventSource | undefined = component._sseConnection;
    if (!source) return;
    component._sseConnection = undefined;
    Object.assign(realtimeStatus(component).sse, { state: 'closed', updatedAt: Date.now() });
    source.onopen = null;
    source.onerror = null;
    source.close();
}

export function connectSSE(component: any): void {
    if (component._phase === 'Destroyed') return;
    disconnectSSE(component);
    if (openSSE(component)) watchSseVisibility(component);
}

function openSSE(component: any, cursor?: string | number): boolean {
    if (component._phase === 'Destroyed') return false;
    const initialState = component.getInitialStateFromWindow();
    const componentRouteId = initialState?.componentRouteId;
    const scopeKey = initialState?.scopeKey;

    if (!componentRouteId) {
        console.error('[Cossack] Cannot connect SSE: componentRouteId not found in initial state.');
        return false;
    }

    if (!scopeKey) {
        console.error('[Cossack] Cannot connect SSE: scopeKey not found in initial state.');
        return false;
    }

    const params = new URLSearchParams(window.location.search);
    params.set('scopeKey', scopeKey);
    params.set('params', JSON.stringify(initialState?.metadata?.params || {}));
    if (cursor !== undefined) params.set('cursor', String(cursor));
    const es = new EventSource(`${transportPath('sse', componentRouteId)}?${params.toString()}`);
    component._sseConnection = es;
    const isCurrent = () => component._sseConnection === es && component._phase !== 'Destroyed';
    updateStatus(component, 'sse', { state: 'connecting', attempts: 0 });
    es.onopen = () => {
        if (!isCurrent()) return;
        resetOptimisticSnapshotHistory(component);
        resetSseSnapshotCursor(component);
        updateStatus(component, 'sse', { state: 'open', attempts: 0, lastError: undefined });
    };
    es.onerror = () => {
        if (!isCurrent()) return;
        const status = realtimeStatus(component).sse;
        updateStatus(component, 'sse', {
            state: es.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting',
            attempts: status.attempts + 1,
            lastError: 'The SSE connection failed; EventSource is reconnecting.',
        });
    };
    es.addEventListener('resync', (event: MessageEvent) => {
        if (!isCurrent()) return;
        resetOptimisticSnapshotHistory(component);
        updateStatus(component, 'sse', { resynced: true });
        try {
            const marker = parseWire((event as any).data);
            if (marker && typeof marker.cursor === 'number') {
                updateStatus(component, 'sse', { lastEventId: marker.cursor });
            }
        } catch { }
    });

    es.addEventListener('authorization-error', () => {
        if (!isCurrent()) return;
        disconnectSSE(component);
        updateStatus(component, 'sse', { state: 'closed', attempts: 0,
            lastError: 'Realtime authorization changed. Reload the page to reconnect.' });
        component.requestUpdate();
    });

    es.addEventListener('state-update', (event: MessageEvent) => {
        if (!isCurrent()) return;
        try {
            const stateUpdate = parseWire((event as any).data);
            const id = (event as any).lastEventId;
            if (id !== undefined && id !== '') {
                updateStatus(component, 'sse', { lastEventId: id });
            }
            const cursor = id !== undefined && id !== '' && /^\d+$/.test(id) ? Number(id) : undefined;
            applyStateToComponent(component, cursor === undefined ? stateUpdate : { ...stateUpdate, _cossack_sse_cursor: cursor },
                optimisticCallForRequest(component, stateUpdate._cossack_request_id));
            component.requestUpdate();
        } catch (e) {
            console.error('[Cossack] Error parsing SSE state-update:', e);
        }
    });

    es.addEventListener('action-complete', (event: MessageEvent) => {
        if (!isCurrent()) return;
        try {
            const { action } = parseWire((event as any).data);
            if (hasOptimisticCalls(component, action)) return;
            if (component.loading[action]) {
                component.loading[action]--;
                if (component.loading[action] <= 0) delete component.loading[action];
            }
            component.requestUpdate();
        } catch (e) {
            console.error('[Cossack] Error parsing SSE action-complete:', e);
        }
    });

    es.addEventListener('event', (event: MessageEvent) => {
        if (!isCurrent()) return;
        try {
            const { eventName, payload } = parseWire((event as any).data);
            const eventHandlers = collectEventHandlers(component.constructor);
            if (eventHandlers[eventName]) {
                for (const handlerMethod of eventHandlers[eventName]) {
                    if (!isCurrent()) return;
                    if (component.hasMethod(handlerMethod)) {
                        const method = component.getMethod(handlerMethod);
                        (method as any)(...payload);
                    }
                }
            }
        } catch (e) {
            console.error('[Cossack] Error parsing SSE event:', e);
        }
    });

    es.addEventListener('client-action', (event: MessageEvent) => {
        if (!isCurrent()) return;
        try {
            const { action, payload } = parseWire((event as any).data);
            const clientMethods = collectClientMethodMetadata(component.constructor);
            if (clientMethods[action] && !isSharedMethod(component.constructor, action) && component.hasMethod(action)) {
                const method = component.getMethod(action);
                (method as any)(...payload);
            }
        } catch (e) {
            console.error('[Cossack] Error parsing SSE client-action:', e);
        }
    });

    return true;
}
