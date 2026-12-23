import { beginDevelopmentRpcTrace, type DevelopmentRpcTrace, type DevelopmentRpcOutcome } from './development-trace';
import { collectReactiveMetadata } from './reactive-metadata';
import { createStateApplier, snapshotTransportState, rpcSseCursor } from './rpc-state';
import { callState, explainRequestTooLarge } from './call-state';
export { applyStateToComponent } from './rpc-state';
import { beginOptimisticCall, optimisticRequestState, finishOptimisticCall, optimisticHandlers as collectOptimisticHandlers, optimisticHandler, optimisticKeys, type OptimisticCall } from './optimistic-state';
import { collectServerMethodMetadata, validateServerMethodTimeout } from './server-method-metadata';
// src/shared/method-proxy.ts
import type { PageOptions } from './decorators';
import { RootContext } from './cossack';
import { RESERVED_STATE_KEYS } from './component-types';
import { isSharedMethod } from './shared-method';
import { createRpcCall, describeUnsupportedValue, snapshotRpcValue, readRpcNativeResponse, RPC_NATIVE_RESPONSE_HEADER, readRpcStream, RPC_STREAM_CONTENT_TYPE, RpcError, type RpcStreamFrame } from './rpc-stream';
import { readRpcJsonResponse, readRpcHttpError } from './rpc-json';
import { awaitRpcResponse } from './rpc-response';
import { sendRpcUpload } from './rpc-upload';
import { rpcFormData } from './rpc-files';
import { rpcUploadStreamBody, serverMethodUploadLimit } from './upload-stream';
import { TRANSPORT_ROUTES } from './transport-routes';
import { invalidateClientPageCache } from './page-cache';
import { isSocketPending, whenSocketOpen, wsPendingCalls } from './transport-connections';
import { isRealtimeComponent, isRealtimeHost, RealtimeHostContext } from './realtime-owner';

/** Install one transport proxy as the component's method. */
type ProxyInstaller = (name: string, proxy: (...args: any[]) => any) => void;

const installProxy = (component: any): ProxyInstaller => (name, proxy) => {
    component.__cossack_proxies.set(name, proxy);
    component.setProperty(name, proxy);
};

/**
 * The component whose transport a component without one uses: the nearest
 * realtime component above it, else its bootstrapped page or layout.
 */
function transportHost(component: any): any {
    return component.consume?.(RealtimeHostContext) ?? component.consume?.(RootContext) ?? undefined;
}

/**
 * The socket a call travels on and the target id the server dispatches it
 * to. A page, a layout or a realtime component sends its own calls on its own
 * connection (its server instance is the root). A child uses its host's
 * connection with its id relative to the host, because the host's server
 * instance numbers its children from `root`.
 */
function socketRoute(component: any): { ws: WebSocket | undefined; target: string; owner: any } {
    if (component._frameworkBootstrapped || isRealtimeComponent(component)) return { ws: component.websocket, target: 'root', owner: component };
    const host = transportHost(component);
    const id: string = component._id;
    const hostId: string | undefined = host?._id;
    const target = hostId && hostId !== 'root' && id.startsWith(`${hostId}:`) ? `root${id.slice(hostId.length)}` : id;
    return component.websocket ? { ws: component.websocket, target, owner: component } : { ws: host?.websocket, target, owner: host };
}

/** How long a call waits for a connecting or reconnecting socket before failing undispatched. */
const SOCKET_OPEN_WAIT_MS = 10_000;

/**
 * A call made while its socket is connecting or reconnecting: it waits for
 * the socket to open, then dispatches. Nothing is sent before then, so
 * waiting never runs a call twice. Cancelling it, or an rpc$ timeout, covers
 * both the wait and the dispatched call.
 */
function deferredSocketCall(owner: object, name: string, waitMs: number, dispatch: () => ReturnType<typeof createRpcCall>): ReturnType<typeof createRpcCall> {
    const controller = new AbortController();
    let inner: ReturnType<typeof createRpcCall> | undefined;
    let interruption: RpcError | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const operation = async function* (): AsyncGenerator<unknown, unknown> {
        try {
            const open = await whenSocketOpen(owner, waitMs, controller.signal);
            if (controller.signal.aborted) throw interruption ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
            if (!open) throw new RpcError('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                `The realtime connection did not open, so '${name}' was not dispatched.`);
            inner = dispatch();
            const iterator = inner[Symbol.asyncIterator]();
            while (true) {
                const next = await iterator.next();
                if (next.done) return next.value;
                yield next.value;
            }
        } finally { clearTimeout(deadline); }
    };
    return createRpcCall(operation(), () => {
        controller.abort();
        void inner?.cancel().catch(() => {});
    }, error => console.error(`Error calling server action '${name}':`, error), undefined, {
        signal: controller.signal,
        error: () => interruption ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.'),
        // rpc$(..., { timeout }) covers the wait and the dispatched call.
        setTimeout: timeoutMs => {
            clearTimeout(deadline);
            deadline = setTimeout(() => {
                interruption = new RpcError('COSSACK_RPC_TIMEOUT',
                    `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.`);
                controller.abort();
            }, timeoutMs);
        },
    });
}

interface ServerMethodBase {
    name: string;
}
interface ServerMethodWs extends ServerMethodBase {
    channel: string;
}

/**
 * Collect ALL reactive state-like keys on a component constructor: `@State`,
 * `@Store`, `@ClientState`, and `@ClientStore`. Used by the optimistic-UI
 * snapshot/lock logic so that optimistic handlers track changes to stores
 * and client-only state too, not just `@State` keys.
 */
function getAllReactiveStateKeys(constructor: any): string[] {
    return optimisticKeys(constructor);
}

/**
 * Decide whether an argument can be sent as JSON over a WebSocket. Keeps
 * primitives, plain objects, and arrays; drops DOM nodes and Event
 * instances. Unsupported data values are rejected with a diagnostic.
 */
function isWsTransportable(arg: unknown): boolean {
    if (arg === null) return true;
    const t = typeof arg;
    if (t !== 'object') return true; // primitive (string/number/boolean/undefined/bigint)
    // UI event arguments are ignored. Binary arguments must reach validation,
    // which rejects them before dispatch instead of silently changing arity.
    const obj = arg as { nodeType?: unknown };
    if (typeof obj.nodeType === 'number') return false; // DOM node
    if (typeof Event !== 'undefined' && arg instanceof Event) return false;
    return true; // plain object / array / Date — JSON.stringify-able
}

/**
 * Walk an argument tree, replacing DOM nodes / Events / Window with null and
 * File objects with `{ _cossack_file_id }` references collected into `files`
 * (so they can be sent as multipart parts alongside the JSON payload). Shared
 * by the SSE and HTTP upload proxies.
 */
function extractFilesFromArg(arg: any, files: Map<string, File>): any {
    if (arg && (
        arg instanceof Node ||
        arg instanceof Event ||
        arg instanceof Window ||
        (arg.constructor && arg.constructor.name && (
            arg.constructor.name.endsWith('Event') ||
            arg.constructor.name === 'Window' ||
            arg.constructor.name === 'Document'
        ))
    )) {
        return null;
    }
    if (arg instanceof File) {
        const id = `file_${files.size}`;
        files.set(id, arg);
        return { _cossack_file_id: id };
    }
    if (arg instanceof FileList) {
        return Array.from(arg).map(file => extractFilesFromArg(file, files));
    }
    // Dates serialize to ISO strings through JSON on every transport; keep
    // the value itself so the upload boundary matches WS/service behavior.
    if (arg instanceof Date) return arg;
    if (Array.isArray(arg)) {
        return arg.map(item => extractFilesFromArg(item, files));
    }
    if (arg && typeof arg === 'object' && arg !== null) {
        const newObj: any = Object.create(null);
        for (const key in arg) {
            newObj[key] = extractFilesFromArg(arg[key], files);
        }
        return newObj;
    }
    return arg;
}

/**
 * Run an optimistic UI handler (if registered for `name`) on `target`, then
 * snapshot/diff all reactive fields with separate ownership for each call.
 * Shared by the SSE, HTTP, and WebSocket proxies. Errors in the
 * handler are logged but never propagated (the server action still runs).
 */
function runOptimisticHandler(
    target: any,
    name: string,
    args: any[],
    optimisticHandlerName: string | symbol | undefined,
    stateKeys: string[],
): OptimisticCall {
    const handler = optimisticHandler(target, optimisticHandlerName, args);
    return beginOptimisticCall(target, name, handler, stateKeys);
}

/** Per-call loading and optimistic lifecycle shared by the transport proxies. */
function createCallLifecycle(component: any, name: string, call: OptimisticCall, trace?: DevelopmentRpcTrace) {
    let cleaned = false;
    let success = false;
    let outcome: DevelopmentRpcOutcome = 'failed';
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
            finishOptimisticCall(call, success);
            if (component.loading[name] > 0) component.loading[name]--;
            if (!component.loading[name]) delete component.loading[name];
            component.requestUpdate();
        } catch (error) {
            trace?.finish('failed');
            throw error;
        } finally { trace?.finish(success ? 'succeeded' : outcome); }
    };
    return { cleanup, succeed: () => { success = true; }, fail: (code: string) => {
        outcome = code === 'COSSACK_RPC_CANCELLED' ? 'cancelled' : code === 'COSSACK_RPC_TIMEOUT' ? 'timeout'
            : code === 'COSSACK_RPC_TRANSPORT_CLOSED' ? 'disconnected' : 'failed';
    } };

}

/** Ordered frame queue for request-scoped realtime calls. */
class SocketFrameQueue {
    constructor(private onFailure?: (frame: Extract<RpcStreamFrame, { type: 'error' }>) => void) {}
    private frames: Array<{ frame: RpcStreamFrame; bytes: number }> = [];
    private bytes = 0;
    private failed = false;
    private resolvers: Array<(result: IteratorResult<RpcStreamFrame>) => void> = [];

    /** `bytes` is the size measured when the frame was routed; it is never re-serialized. */
    push(frame: RpcStreamFrame, bytes?: number): void {
        if (this.failed) return;
        const resolve = this.resolvers.shift();
        if (resolve) resolve({ value: frame, done: false });
        else {
            bytes ??= new TextEncoder().encode(JSON.stringify(frame)).length;
            if (this.frames.length >= 256 || this.bytes + bytes > 4 * 1024 * 1024) {
                this.fail({ v: 1, type: 'error', requestId: frame.requestId,
                    code: 'COSSACK_RPC_BUFFER_EXCEEDED', message: 'RPC consumer fell behind the bounded realtime buffer.' });
                return;
            }
            this.frames.push({ frame, bytes });
            this.bytes += bytes;
        }
    }

    fail(frame: RpcStreamFrame): void {
        if (this.failed) return;
        this.failed = true;
        this.frames = [{ frame, bytes: 0 }];
        this.bytes = 0;
        for (const resolve of this.resolvers.splice(0)) resolve({ value: frame, done: false });
        if (frame.type === 'error') this.onFailure?.(frame);
    }

    next(): Promise<IteratorResult<RpcStreamFrame>> {
        const queued = this.frames.shift();
        if (queued) {
            this.bytes -= queued.bytes;
            return Promise.resolve({ value: queued.frame, done: false });
        }
        return new Promise(resolve => this.resolvers.push(resolve));
    }
}

/** A call that rejects without dispatching anything (for example, no socket). */
function rejectedRpcCall(code: string, message: string, name: string): ReturnType<typeof createRpcCall> {
    return createRpcCall((async function* () { throw new RpcError(code, message); })(), () => {},
        error => console.error(`Error calling server action '${name}':`, error));
}

/** Resolve the @Server({ timeout }) deadline declared for a method, if any. */
function serverMethodTimeout(constructor: any, name: string): number | undefined {
    const metadata = collectServerMethodMetadata(constructor);
    return validateServerMethodTimeout(metadata[name]?.timeout);
}

/** A constructor-injected service whose methods run as actions of the component that holds it. */
interface ForwardedService {
    serviceClass: Function;
    /** Copy the service's fields into the component's state before a call sends it. */
    syncState(): void;
}

/** HTTP and SSE actions share a single response-local promise/iterator call. */
export function proxyHttpMethods(component: any, serverMethods: ServerMethodBase[], install: ProxyInstaller = installProxy(component), service?: ForwardedService): void {
    const owner = service?.serviceClass ?? component.constructor;
    // Persistent App/layout instances outlive SPA navigations, which replace
    // the window state. Resolve scopeKey/pageParams (and a fallback route id)
    // on every call instead of freezing the first page's values.
    const resolveRouteId = (initialState: any) => component.constructor.name === 'App'
        ? initialState?.appRouteId
        : component.__cossack_componentRouteId || initialState?.componentRouteId;
    if (!resolveRouteId(component.getInitialStateFromWindow())) {
        console.error('[Cossack] Cannot create HTTP proxies: componentRouteId not found in initial state.');
        return;
    }
    const optimisticHandlers = service ? {} : collectOptimisticHandlers(component.constructor);
    const stateKeys = getAllReactiveStateKeys(component.constructor);
    for (const { name } of serverMethods) {
        if (isSharedMethod(owner, name)) continue;
        const defaultTimeoutMs = serverMethodTimeout(owner, name);
        const streamLimit = serverMethodUploadLimit(owner, name);
        const proxy = (...args: any[]) => {
            service?.syncState();
            const initialState = component.getInitialStateFromWindow();
            const componentRouteId = resolveRouteId(initialState);
            const optimisticCall = runOptimisticHandler(component, name, args, optimisticHandlers[name], stateKeys);
            component.loading[name] = (component.loading[name] || 0) + 1;
            component.requestUpdate();
            let requestId: string = crypto.randomUUID();
            optimisticCall.requestId = requestId;
            const controller = new AbortController();
            let timedOut = false;
            let timeoutMs = defaultTimeoutMs;
            let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
            const setDeadline = (timeout: number) => {
                if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
                timeoutMs = timeout;
                deadlineTimer = setTimeout(() => {
                    timedOut = true;
                    controller.abort();
                }, timeout);
            };
            // A deadline aborts the call but never retries it: the mutation may
            // have completed server-side, so its outcome stays unknown.
            if (timeoutMs !== undefined) setDeadline(timeoutMs);
            const trace = import.meta.env?.DEV ? beginDevelopmentRpcTrace(component, 'http', requestId) : undefined;
            const { cleanup: finish, succeed, fail } = createCallLifecycle(component, name, optimisticCall, trace);
            const cleanup = () => {
                if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
                finish();
            };
            let requestState: Record<string, any> = {};
            let payload: unknown[] = args;
            let request: Promise<Response>;
            let requestBytes: number | undefined;
            let upload = false;
            // Validate the RAW arguments before the walker runs: the upload
            // walker replaces DOM/Event values with null and Files with
            // references by design, but would silently EMPTY Maps, Sets, and
            // class instances (for..in copies nothing). Reject those with the
            // original path so every transport behaves identically — and
            // reject the CALL rather than throwing synchronously, matching
            // the realtime proxies' contract.
            const handledByUpload = (value: object) =>
                value instanceof File || value instanceof FileList ||
                value instanceof Node || value instanceof Event || value === (globalThis as any);
            try {
                const files = new Map<string, File>();
                const normalizedArgs = snapshotRpcValue(args, 'payload', { handled: handledByUpload }) as unknown[];
                payload = normalizedArgs.map(arg => extractFilesFromArg(arg, files));
                // `send: false` fields stay out of the call (the reply brings them back if the method sets them).
                const liveState = callState(component, optimisticRequestState(component, component.getPublicState()));
                requestState = liveState;
                requestState = snapshotTransportState(liveState);
                const call = {
                    componentRouteId, target: component._id, action: name,
                    state: requestState, payload, scopeKey: initialState?.scopeKey,
                    // The page the browser is on. A persistent layout's
                    // action runs under that page's guards and params.
                    pageRouteId: initialState?.componentRouteId,
                    pageParams: initialState?.metadata?.params || {},
                };
                if (files.size || streamLimit !== undefined) {
                    let uploadBody: FormData | Blob;
                    if (streamLimit !== undefined) {
                        const streamed = rpcUploadStreamBody(name, call, files, streamLimit);
                        uploadBody = streamed.body;
                        // The server bounds the call like a JSON one; the file has its own limit.
                        requestBytes = streamed.callBytes;
                    } else {
                        uploadBody = rpcFormData(call, files);
                        upload = true;
                    }
                    const property = `${name}Progress`;
                    // Fetch keeps native response streaming/backpressure. XHR
                    // is required only when the author requests upload progress.
                    request = typeof component.getProperty?.(property) === 'number'
                        ? sendRpcUpload(`${TRANSPORT_ROUTES.upload}${window.location.search}`, uploadBody, controller.signal, event => {
                            if (event.lengthComputable) {
                                component.setProperty(property, event.loaded / event.total * 100);
                                component.requestUpdate();
                            }
                        }, requestId, trace?.requestHeaders)
                        : fetch(`${TRANSPORT_ROUTES.upload}${window.location.search}`, {
                            method: 'POST', body: uploadBody, signal: controller.signal,
                            headers: { ...trace?.requestHeaders, 'X-Cossack-Request-Id': requestId, Accept: `${RPC_STREAM_CONTENT_TYPE}, application/json` },
                        });
                } else {
                    const body = JSON.stringify(call);
                    requestBytes = new TextEncoder().encode(body).byteLength;
                    request = fetch(`${TRANSPORT_ROUTES.rpc}${window.location.search}`, {
                        method: 'POST',
                        headers: { ...trace?.requestHeaders, 'X-Cossack-Request-Id': requestId, 'Content-Type': 'application/json', Accept: `${RPC_STREAM_CONTENT_TYPE}, application/json` },
                        signal: controller.signal,
                        body,
                    });
                }
            } catch (cause) {
                // Pre-dispatch validation already produced a path-accurate
                // diagnostic; never bury it under a generic message.
                if (cause instanceof RpcError) {
                    request = Promise.reject(cause);
                } else {
                    const where = describeUnsupportedValue(payload) ?? describeUnsupportedValue(requestState);
                    request = Promise.reject(new RpcError('COSSACK_RPC_SERIALIZATION_FAILED',
                        `Cannot serialize arguments or state for '${name}'` +
                        `${where ? `: unsupported value at ${where}` : ''}.`, { cause }));
                }
            }
            // The request starts immediately; selecting a result consumer never dispatches it again.
            request = awaitRpcResponse(request, controller.signal, () => requestId);
            void request.catch(() => {});
            const apply = createStateApplier(component, requestState, optimisticCall, trace ? () => trace.state() : undefined);
            const operation = async function* (): AsyncGenerator<unknown, unknown> {
                try {
                    if (controller.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
                    const response = await request;
                    requestId = response.headers?.get('X-Cossack-Request-Id') ?? requestId;
                    optimisticCall.requestId = requestId;
                    trace?.response(requestId);
                    trace?.server(response);
                    if (!response.ok) {
                        throw explainRequestTooLarge(await readRpcHttpError(response, controller.signal),
                            { action: name, state: requestState, bytes: requestBytes, upload });
                    }
                    if (response.headers?.get(RPC_NATIVE_RESPONSE_HEADER) === 'native') {
                        const result = await readRpcNativeResponse(response, controller.signal);
                        invalidateClientPageCache();
                        succeed();
                        return result;
                    }
                    if (response.headers?.get('Content-Type')?.split(';', 1)[0] === RPC_STREAM_CONTENT_TYPE) {
                        let invalidated = false;
                        for await (const frame of readRpcStream(response, controller.signal)) {
                            if (frame.requestId !== requestId) {
                                requestId = frame.requestId;
                                optimisticCall.requestId = requestId;
                                trace?.response(requestId);
                            }
                            trace?.stream(frame);
                            if (frame.type === 'error') throw new RpcError(frame.code, frame.message,
                                { requestId: frame.requestId, fieldErrors: frame.fieldErrors });
                            if (!invalidated) { invalidateClientPageCache(); invalidated = true; }
                            apply(frame.state);
                            if (frame.type === 'done') { succeed(); return frame.value; }
                            yield frame.value;
                        }
                    } else {
                        const data = await readRpcJsonResponse(response, 'component', controller.signal);
                        invalidateClientPageCache();
                        if (typeof data._cossack_redirect === 'string') {
                            succeed();
                            window.location.href = data._cossack_redirect;
                            return data._cossack_return;
                        }
                        const cursor = rpcSseCursor(response);
                        apply(cursor === undefined ? data : { ...data, _cossack_sse_cursor: cursor });
                        succeed();
                        return data._cossack_return;
                    }
                } catch (cause) {
                    fail(controller.signal.aborted ? (timedOut ? 'COSSACK_RPC_TIMEOUT' : 'COSSACK_RPC_CANCELLED')
                        : cause instanceof RpcError ? cause.code : 'COSSACK_RPC_NETWORK_FAILED');
                    if (controller.signal.aborted) {
                        if (timedOut) throw new RpcError('COSSACK_RPC_TIMEOUT',
                            `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.`, { cause, requestId });
                        throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { cause, requestId });
                    }
                    if (cause instanceof RpcError) throw cause;
                    throw new RpcError('COSSACK_RPC_NETWORK_FAILED',
                        'RPC request failed. The server outcome is unknown and is never retried.', { cause, requestId });
                } finally { cleanup(); }
            };
            return createRpcCall(operation(), () => {
                controller.abort();
                fail(timedOut ? 'COSSACK_RPC_TIMEOUT' : 'COSSACK_RPC_CANCELLED');
                cleanup();
            }, error => console.error(`Error calling server action '${name}':`, error), () => requestId, {
                signal: controller.signal,
                error: () => new RpcError(timedOut ? 'COSSACK_RPC_TIMEOUT' : 'COSSACK_RPC_CANCELLED',
                    timedOut ? `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.` : 'RPC call was cancelled.', { requestId }),
                setTimeout: setDeadline,
            });
        };
        install(name, proxy);
    }
}

/**
 * Create WebSocket-based proxies for @Server methods (client-side only).
 * Every call is one request-scoped realtime RPC: correlated yield/done/error
 * frames by request id, promise-or-iterator consumption, cancellation, and
 * the same optimistic and loading lifecycle as HTTP/SSE calls.
 */
export function proxyServerMethods(component: any, serverMethods: ServerMethodWs[], install: ProxyInstaller = installProxy(component)): void {
    const optimisticHandlers = collectOptimisticHandlers(component.constructor);
    const stateKeys = getAllReactiveStateKeys(component.constructor);

    for (const method of serverMethods) {
        const { name, channel } = method;
        if (isSharedMethod(component.constructor, name)) continue;
        const defaultTimeoutMs = serverMethodTimeout(component.constructor, name);
        const proxy = (...args: any[]): ReturnType<typeof createRpcCall> => {
            // A child uses its host's connection (a realtime component, or its
            // page or layout); an owner uses its own.
            const { ws, target, owner } = socketRoute(component);
            if (ws && ws.readyState === WebSocket.OPEN) return dispatch(ws, target, args);
            // Calls made before the socket opens, or while it reconnects, wait for it.
            if (owner && isSocketPending(owner)) {
                return deferredSocketCall(owner, name, Math.min(defaultTimeoutMs ?? SOCKET_OPEN_WAIT_MS, SOCKET_OPEN_WAIT_MS), () => {
                    const route = socketRoute(component);
                    return route.ws && route.ws.readyState === WebSocket.OPEN ? dispatch(route.ws, route.target, args)
                        : rejectedRpcCall('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                            `The realtime connection is not open, so '${name}' was not dispatched.`, name);
                });
            }
            if (import.meta.env?.DEV) beginDevelopmentRpcTrace(component, 'websocket', crypto.randomUUID())?.finish('failed');
            return rejectedRpcCall('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                `The realtime connection is not open, so '${name}' was not dispatched.`, name);
        };
        const dispatch = (ws: WebSocket, target: string, args: any[]): ReturnType<typeof createRpcCall> => {
            const requestId = crypto.randomUUID();
            const trace = import.meta.env?.DEV ? beginDevelopmentRpcTrace(component, 'websocket', requestId) : undefined;

            const optimisticCall = runOptimisticHandler(component, name, args, optimisticHandlers[name], stateKeys);
            component.loading[name] = (component.loading[name] || 0) + 1;
            component.requestUpdate();

            optimisticCall.requestId = requestId;
            const controller = new AbortController();
            let interruptionError: RpcError | undefined;
            let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
            let timeoutMs = defaultTimeoutMs;
            const setDeadline = (timeout: number) => {
                if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
                timeoutMs = timeout;
                deadlineTimer = setTimeout(() => {
                    interruptionError = new RpcError('COSSACK_RPC_TIMEOUT',
                        `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.`, { requestId });
                    controller.abort();
                }, timeout);
            };
            const { cleanup: finish, succeed, fail } = createCallLifecycle(component, name, optimisticCall, trace);
            const cleanup = () => { if (deadlineTimer !== undefined) clearTimeout(deadlineTimer); finish(); };
            // Keep serializable args (primitives, plain objects, arrays) and
            // replace non-transportable UI objects (DOM nodes, Event) with
            // null, exactly like the HTTP path, so positional parameters keep
            // their slots: save(evt, id) still receives id second.
            let payload = args.map(arg => isWsTransportable(arg) ? arg : null);
            const queue = new SocketFrameQueue(frame => {
                if (controller.signal.aborted) return;
                interruptionError = new RpcError(frame.code, frame.message, { requestId, fieldErrors: frame.fieldErrors });
                controller.abort();
            });
            let message: string;
            let requestState: Record<string, unknown> = {};
            try {
                requestState = optimisticRequestState(component, component.getPublicState());
                payload = snapshotRpcValue(payload, 'payload') as unknown[];
                requestState = snapshotTransportState(requestState);
                message = JSON.stringify({
                    v: 1,
                    type: 'action',
                    requestId,
                    ...(import.meta.env.DEV && trace ? { developmentTrace: trace.callId } : {}),
                    action: name,
                    payload: payload,
                    channel: channel,
                    target,
                });
            } catch (cause) {
                cleanup();
                if (cause instanceof RpcError) return rejectedRpcCall(cause.code, cause.message, name);
                const where = describeUnsupportedValue(payload, 'payload') ?? describeUnsupportedValue(requestState, 'state');
                return rejectedRpcCall('COSSACK_RPC_SERIALIZATION_FAILED',
                    `Cannot serialize the realtime request for '${name}'` +
                    `${where ? `: unsupported value at ${where}` : ''}.`, name);
            }
            const apply = createStateApplier(component, requestState, optimisticCall, trace ? () => trace.state() : undefined);
            wsPendingCalls(ws).set(requestId, (frame, interrupted, bytes) => {
                // Application error frames follow their earlier yields; only local
                // transport failures discard queued data and interrupt a paused call.
                if (interrupted && frame.type === 'error') { trace?.response(requestId); queue.fail(frame); }
                else queue.push(frame, bytes);
            });
            try {
                ws.send(message);
            } catch (cause) {
                wsPendingCalls(ws).delete(requestId);
                cleanup();
                return rejectedRpcCall('COSSACK_RPC_TRANSPORT_FAILED',
                    `Cannot send the realtime request for '${name}'.`, name);
            }
            invalidateClientPageCache();

            if (timeoutMs !== undefined) setDeadline(timeoutMs);
            const operation = async function* (): AsyncGenerator<unknown, unknown> {
                try {
                    while (true) {
                        const next = await queue.next();
                        const frame = next.value;
                        trace?.response(requestId);
                        trace?.socket(frame);
                        if (frame.type === 'error') throw new RpcError(frame.code, frame.message,
                            { requestId, fieldErrors: frame.fieldErrors });
                        apply(frame.state);
                        if (frame.type === 'done') {
                            // A page prefetched while the action ran may predate its changes.
                            invalidateClientPageCache();
                            succeed();
                            return frame.value;
                        }
                        yield frame.value;
                    }
                } catch (error) {
                    fail(error instanceof RpcError ? error.code : 'COSSACK_RPC_TRANSPORT_FAILED');
                    throw error;
                } finally {
                    wsPendingCalls(ws).delete(requestId);
                    cleanup();
                }
            };
            return createRpcCall(operation(), () => {
                // Fail local consumption immediately; server cancellation remains best effort.
                interruptionError ??= new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
                controller.abort();
                queue.fail({ v: 1, type: 'error', requestId, code: interruptionError.code, message: interruptionError.message });
                wsPendingCalls(ws).delete(requestId);
                fail(interruptionError.code);
                cleanup();
                if (['COSSACK_RPC_CANCELLED', 'COSSACK_RPC_TIMEOUT', 'COSSACK_RPC_BUFFER_EXCEEDED',
                    'COSSACK_RPC_STREAM_INVALID', 'COSSACK_RPC_STREAM_TOO_LARGE'].includes(interruptionError.code)) {
                    try { ws.send(JSON.stringify({ type: 'cancel', requestId })); } catch { /* socket already gone */ }
                }
            }, error => console.error(`Error calling server action '${name}':`, error), () => requestId, {
                signal: controller.signal,
                error: () => interruptionError ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId }),
                setTimeout: setDeadline,
            });
        };

        // Store proxy in the map so stubbed methods can find it, and set it
        // as the method on the instance.
        install(name, proxy);
    }
}

/**
 * Discover @Server methods (and un-decorated methods, which are server-only by
 * default) on the component class and wire them up via the appropriate transport.
 * Called on the client once per component during state initialization.
 */
export function setupServerMethodProxies(component: any): void {
    if (component._serverMethodsProxied) {
        return; // Already proxied
    }

    // Get server methods directly from Reflect metadata
    const serverMethodsMetadata = collectServerMethodMetadata(component.constructor);

    // Build the server methods list from metadata
    const serverMethods = Object.entries(serverMethodsMetadata)
        .filter(([name]) => !isSharedMethod(component.constructor, name))
        .map(([name, options]: [string, any]) => ({
            name,
            channel: options.channel || 'global',
        }));

    // Also detect methods without decorators (server-only by default)
    const clientSafeMethods = new Set(
        Object.keys(Reflect.getMetadata('cossack:client-methods', component.constructor) || {})
    );
    const optimisticHandlers = collectOptimisticHandlers(component.constructor);
    const computedMethods = Reflect.getMetadata('computed', component.constructor) || {};

    // Add client-safe methods to the set
    Object.values(optimisticHandlers || {}).forEach((handler: any) => clientSafeMethods.add(handler));
    Object.keys(computedMethods || {}).forEach(key => clientSafeMethods.add(key));

    // Add @PreventNavigation() decorated methods as client-safe
    const preventNavigationMethod = Reflect.getMetadata('cossack:prevent-navigation', component.constructor);
    if (preventNavigationMethod) {
        clientSafeMethods.add(preventNavigationMethod);
    }

    // Add @Task decorated methods as client-safe
    const taskMethods = Reflect.getMetadata('cossack:tasks', component.constructor) || [];
    taskMethods.forEach((reg: { propertyKey: string }) => clientSafeMethods.add(reg.propertyKey));

    // Add @ClientTask decorated methods as client-safe
    const clientTaskMethods = Reflect.getMetadata('cossack:client-tasks', component.constructor) || [];
    clientTaskMethods.forEach((reg: { propertyKey: string }) => clientSafeMethods.add(reg.propertyKey));

    // Add @VisibleTask decorated methods as client-safe
    const visibleTaskMethods = Reflect.getMetadata('cossack:visible-tasks', component.constructor) || [];
    visibleTaskMethods.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));

    // Add @On, @OnDocument, @OnWindow decorated methods as client-safe
    const domEvents = Reflect.getMetadata('cossack:dom-events', component.constructor) || [];
    domEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));
    const documentEvents = Reflect.getMetadata('cossack:document-events', component.constructor) || [];
    documentEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));
    const windowEvents = Reflect.getMetadata('cossack:window-events', component.constructor) || [];
    windowEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));

    // Only methods explicitly registered via @Server metadata (or the
    // compile-time __serverOnly injection for @Server) become RPC methods.
    // Undecorated helpers are NOT auto-registered — they fail loudly if called
    // from the client, matching the compile-time security plugin behavior.
    const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', component.constructor);
    const transport = pageOptions?.transport;

    if (isRealtimeComponent(component)) {
        // Its own connection and live instance.
        component.proxyServerMethods(serverMethods);
    } else if (transport === 'http' || transport === 'sse') {
        component.proxyHttpMethods(serverMethods);
    } else if (transport === undefined && !component._frameworkBootstrapped) {
        // A child without a transport runs where its host runs: over the
        // host's realtime connection when the host is realtime, else HTTP.
        // The host is resolved per call: the tree can change after setup.
        const http = new Map<string, (...args: any[]) => any>();
        const socket = new Map<string, (...args: any[]) => any>();
        proxyHttpMethods(component, serverMethods, (name, proxy) => http.set(name, proxy));
        proxyServerMethods(component, serverMethods, (name, proxy) => socket.set(name, proxy));
        const install = installProxy(component);
        for (const { name } of serverMethods) {
            if (!http.has(name) && !socket.has(name)) continue;
            install(name, (...args: any[]) => {
                const proxy = isRealtimeHost(transportHost(component)) ? socket.get(name) : http.get(name);
                if (!proxy) return rejectedRpcCall('COSSACK_RPC_TRANSPORT_UNAVAILABLE', `No transport is available for '${name}'.`, name);
                return proxy(...args);
            });
        }
    } else {
        component.proxyServerMethods(serverMethods);
    }
    component._serverMethodsProxied = true;
}

/**
 * Framework-internal members that are decorated with `@Server()` purely as a
 * server-only marker. They are NOT RPC endpoints and must never be invocable
 * by a remote client.
 */
const RPC_BLOCKED_INTERNAL_METHODS: ReadonlySet<string> = new Set([
    'proxyClientMethods',
    'validateChannels',
    '_runtime',
    '_cossack_ws_context',
]);

/**
 * Authorisation gate for RPC dispatch (HTTP `/crpc`, `/upload`, and WebSocket
 * action messages).
 *
 * Only methods registered in the `cossack:server-methods` metadata — i.e.
 * `@Server()`-decorated methods — are eligible for remote invocation. This is
 * the server-side counterpart to the client-side bundle stripping: without it,
 * any public or inherited method on a component instance (e.g. `bootstrap`,
 * `getMethod`, `setProperty`, `getPublicState`, `destroy`) could be invoked by
 * a crafted request, fully bypassing the "secure by default" guarantee.
 *
 * `Reflect.getMetadata` returns only the nearest ancestor's own metadata, so
 * the prototype chain is walked manually to honour inherited `@Server` methods
 * (such as the base-class `redirect`).
 */
export function isRpcCallableAction(constructor: unknown, action: unknown): action is string {
    if (typeof action !== 'string' || action.length === 0) return false;
    // Prototype-pollution / builtin guards.
    if (action === '__proto__' || action === 'prototype' || action === 'constructor') return false;
    // Framework-internal @Server lifecycle hooks are not RPC endpoints.
    if (RPC_BLOCKED_INTERNAL_METHODS.has(action)) return false;
    if (isSharedMethod(constructor, action)) return false;

    let proto: object | null = typeof constructor === 'function' ? constructor : null;
    while (proto !== null && proto !== Function.prototype) {
        const serverMethods = Reflect.getOwnMetadata('cossack:server-methods', proto) as
            | Record<string, unknown>
            | undefined;
        if (serverMethods && Object.prototype.hasOwnProperty.call(serverMethods, action)) {
            return true;
        }
        proto = Object.getPrototypeOf(proto);
    }
    return false;
}

/**
 * Reduce a client-supplied `state` blob (from `/crpc` or `/upload`) to only the
 * keys registered as `@State` on the target component. This is the server-side
 * guard against state-injection / privilege escalation: without it a crafted
 * request could overwrite framework-internal or security-sensitive properties
 * such as `user`, `_runtime`, `_cossack_ws_context`, `loading`, etc.
 *
 * Prototype-pollution vectors (`__proto__`, `prototype`, `constructor`) are
 * refused unconditionally even if they somehow appeared in metadata.
 */
export function sanitizeClientState(
    constructor: unknown,
    state: unknown
): Record<string, unknown> {
    const clean: Record<string, unknown> = {};
    if (!state || typeof state !== 'object') return clean;

    const { state: publicState, store } = collectReactiveMetadata(constructor);
    const allowed = new Set([...Object.keys(publicState), ...Object.keys(store)]);

    const source = state as Record<string, unknown>;
    for (const key of Object.keys(source)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
        if (allowed.has(key)) clean[key] = source[key];
    }
    return clean;
}
