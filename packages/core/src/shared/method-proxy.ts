import { describeRpcTarget, rpcRoot } from './child-target';
import { CLIENT_BUILD_HEADER, __reportClientBuild, explainOutdatedClient } from './client-build';
import { beginDevelopmentRpcTrace, type DevelopmentRpcTrace, type DevelopmentRpcOutcome } from './development-trace';
import { collectReactiveMetadata } from './reactive-metadata';
import { createStateApplier, snapshotTransportState, rpcSseCursor } from './rpc-state';
import { callState, explainRequestTooLarge } from './call-state';
export { applyStateToComponent } from './rpc-state';
import { beginOptimisticCall, optimisticRequestState, finishOptimisticCall, optimisticHandlers as collectOptimisticHandlers, optimisticHandler, optimisticKeys, type OptimisticCall } from './optimistic-state';
import { collectServerMethodMetadata, validateServerMethodTimeout } from './server-method-metadata';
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
import { collectClientMethodMetadata, collectMethodRegistrations, collectTaskRegistrations } from './reactive-metadata';

type ProxyInstaller = (name: string, proxy: (...args: any[]) => any) => void;

const installProxy = (component: any): ProxyInstaller => (name, proxy) => {
    component.__cossack_proxies.set(name, proxy);
    component.setProperty(name, proxy);
};

function transportHost(component: any): any {
    return component.consume?.(RealtimeHostContext) ?? component.consume?.(RootContext) ?? undefined;
}

/** The host's server instance numbers its children from `root`, so make the ID relative to the host. */
function socketRoute(component: any): { ws: WebSocket | undefined; target: string; owner: any } {
    if (component._frameworkBootstrapped || isRealtimeComponent(component)) return { ws: component.websocket, target: 'root', owner: component };
    const host = transportHost(component);
    const id: string = component._id;
    const hostId: string | undefined = host?._id;
    const target = hostId && hostId !== 'root' && id.startsWith(`${hostId}:`) ? `root${id.slice(hostId.length)}` : id;
    return component.websocket ? { ws: component.websocket, target, owner: component } : { ws: host?.websocket, target, owner: host };
}

/** Milliseconds a call waits for a socket that is connecting. */
const SOCKET_OPEN_WAIT_MS = 10_000;

function deferredSocketCall(owner: object, name: string, defaultTimeoutMs: number | undefined, dispatch: (timeoutMs: number | null) => ReturnType<typeof createRpcCall>): ReturnType<typeof createRpcCall> {
    const controller = new AbortController();
    let inner: ReturnType<typeof createRpcCall> | undefined;
    let interruption: RpcError | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const operation = async function* (): AsyncGenerator<unknown, unknown> {
        try {
            const open = await whenSocketOpen(owner, Math.min(defaultTimeoutMs ?? SOCKET_OPEN_WAIT_MS, SOCKET_OPEN_WAIT_MS), controller.signal);
            if (controller.signal.aborted) throw interruption ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
            if (!open) throw new RpcError('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                `The realtime connection did not open, so '${name}' was not dispatched.`);
            // The wait is part of the timeout. `deadline` replaces the default timeout.
            inner = dispatch(deadline !== undefined || defaultTimeoutMs === undefined ? null : Math.max(1, defaultTimeoutMs - (Date.now() - started)));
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
        setTimeout: timeoutMs => {
            clearTimeout(deadline);
            deadline = setTimeout(() => {
                interruption = new RpcError('COSSACK_RPC_TIMEOUT', inner
                    ? `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.`
                    : `The call exceeded its ${timeoutMs}ms deadline before the realtime connection opened, so '${name}' was not dispatched.`);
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

function getAllReactiveStateKeys(constructor: any): string[] {
    return optimisticKeys(constructor);
}

function isWsTransportable(arg: unknown): boolean {
    if (arg === null) return true;
    const t = typeof arg;
    if (t !== 'object') return true;
    const obj = arg as { nodeType?: unknown };
    if (typeof obj.nodeType === 'number') return false;
    if (typeof Event !== 'undefined' && arg instanceof Event) return false;
    return true;
}

/** Files become references, so they can go as multipart parts beside the JSON. */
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

class SocketFrameQueue {
    constructor(private onFailure?: (frame: Extract<RpcStreamFrame, { type: 'error' }>) => void) {}
    private frames: Array<{ frame: RpcStreamFrame; bytes: number }> = [];
    private bytes = 0;
    private failed = false;
    private resolvers: Array<(result: IteratorResult<RpcStreamFrame>) => void> = [];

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

function rejectedRpcCall(code: string, message: string, name: string): ReturnType<typeof createRpcCall> {
    return createRpcCall((async function* () { throw new RpcError(code, message); })(), () => {},
        error => console.error(`Error calling server action '${name}':`, error));
}

function serverMethodTimeout(constructor: any, name: string): number | undefined {
    const metadata = collectServerMethodMetadata(constructor);
    return validateServerMethodTimeout(metadata[name]?.timeout);
}

interface ForwardedService {
    serviceClass: Function;
    syncState(): void;
}

export function proxyHttpMethods(component: any, serverMethods: ServerMethodBase[], install: ProxyInstaller = installProxy(component), service?: ForwardedService): void {
    const owner = service?.serviceClass ?? component.constructor;
    // The App and layouts stay across navigations, so read the page state on every call.
    const resolveRouteId = (initialState: any) => {
        const root = rpcRoot(component);
        return root.constructor.name === 'App' ? initialState?.appRouteId
            : root.__cossack_componentRouteId || initialState?.componentRouteId;
    };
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
            // Check first, because the upload code would send Maps, Sets and class instances as empty objects.
            const handledByUpload = (value: object) =>
                value instanceof File || value instanceof FileList ||
                value instanceof Node || value instanceof Event || value === (globalThis as any);
            try {
                const files = new Map<string, File>();
                const normalizedArgs = snapshotRpcValue(args, 'payload', { handled: handledByUpload }) as unknown[];
                payload = normalizedArgs.map(arg => extractFilesFromArg(arg, files));
                const liveState = callState(component, optimisticRequestState(component, component.getPublicState()));
                requestState = liveState;
                requestState = snapshotTransportState(liveState);
                const call = {
                    componentRouteId, target: component._id, action: name, targetPath: describeRpcTarget(component),
                    state: requestState, payload, scopeKey: initialState?.scopeKey,
                    // A layout action runs under the guards and params of the current page.
                    pageRouteId: initialState?.componentRouteId,
                    pageParams: initialState?.metadata?.params || {},
                };
                if (files.size || streamLimit !== undefined) {
                    let uploadBody: FormData | Blob;
                    if (streamLimit !== undefined) {
                        const streamed = rpcUploadStreamBody(name, call, files, streamLimit);
                        uploadBody = streamed.body;
                        requestBytes = streamed.callBytes;
                    } else {
                        uploadBody = rpcFormData(call, files);
                        upload = true;
                    }
                    const property = `${name}Progress`;
                    // Only XHR reports upload progress.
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
                if (cause instanceof RpcError) {
                    request = Promise.reject(cause);
                } else {
                    const where = describeUnsupportedValue(payload) ?? describeUnsupportedValue(requestState);
                    request = Promise.reject(new RpcError('COSSACK_RPC_SERIALIZATION_FAILED',
                        `Cannot serialize arguments or state for '${name}'` +
                        `${where ? `: unsupported value at ${where}` : ''}.`, { cause }));
                }
            }
            request = awaitRpcResponse(request, controller.signal, () => requestId);
            void request.catch(() => {});
            const apply = createStateApplier(component, requestState, optimisticCall, trace ? () => trace.state() : undefined);
            const operation = async function* (): AsyncGenerator<unknown, unknown> {
                try {
                    if (controller.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
                    const response = await request;
                    __reportClientBuild(response.headers?.get(CLIENT_BUILD_HEADER));
                    requestId = response.headers?.get('X-Cossack-Request-Id') ?? requestId;
                    optimisticCall.requestId = requestId;
                    trace?.response(requestId);
                    trace?.server(response);
                    if (!response.ok) {
                        throw explainOutdatedClient(explainRequestTooLarge(await readRpcHttpError(response, controller.signal),
                            { action: name, state: requestState, bytes: requestBytes, upload }));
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

export function proxyServerMethods(component: any, serverMethods: ServerMethodWs[], install: ProxyInstaller = installProxy(component)): void {
    const optimisticHandlers = collectOptimisticHandlers(component.constructor);
    const stateKeys = getAllReactiveStateKeys(component.constructor);

    for (const method of serverMethods) {
        const { name, channel } = method;
        if (isSharedMethod(component.constructor, name)) continue;
        const defaultTimeoutMs = serverMethodTimeout(component.constructor, name);
        const proxy = (...args: any[]): ReturnType<typeof createRpcCall> => {
            const { ws, target, owner } = socketRoute(component);
            if (ws && ws.readyState === WebSocket.OPEN) return dispatch(ws, target, args);
            if (owner && isSocketPending(owner)) {
                return deferredSocketCall(owner, name, defaultTimeoutMs, remainingMs => {
                    const route = socketRoute(component);
                    return route.ws && route.ws.readyState === WebSocket.OPEN ? dispatch(route.ws, route.target, args, remainingMs)
                        : rejectedRpcCall('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                            `The realtime connection is not open, so '${name}' was not dispatched.`, name);
                });
            }
            if (import.meta.env?.DEV) beginDevelopmentRpcTrace(component, 'websocket', crypto.randomUUID())?.finish('failed');
            return rejectedRpcCall('COSSACK_RPC_TRANSPORT_UNAVAILABLE',
                `The realtime connection is not open, so '${name}' was not dispatched.`, name);
        };
        const dispatch = (ws: WebSocket, target: string, args: any[], startTimeoutMs: number | null = defaultTimeoutMs ?? null): ReturnType<typeof createRpcCall> => {
            const requestId = crypto.randomUUID();
            const trace = import.meta.env?.DEV ? beginDevelopmentRpcTrace(component, 'websocket', requestId) : undefined;

            const optimisticCall = runOptimisticHandler(component, name, args, optimisticHandlers[name], stateKeys);
            component.loading[name] = (component.loading[name] || 0) + 1;
            component.requestUpdate();

            optimisticCall.requestId = requestId;
            const controller = new AbortController();
            let interruptionError: RpcError | undefined;
            let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
            const setDeadline = (timeout: number, timeoutMs = timeout) => {
                if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
                deadlineTimer = setTimeout(() => {
                    interruptionError = new RpcError('COSSACK_RPC_TIMEOUT',
                        `The call exceeded its ${timeoutMs}ms deadline. The server outcome is unknown and is never retried.`, { requestId });
                    controller.abort();
                }, timeout);
            };
            const { cleanup: finish, succeed, fail } = createCallLifecycle(component, name, optimisticCall, trace);
            const cleanup = () => { if (deadlineTimer !== undefined) clearTimeout(deadlineTimer); finish(); };
            // `null` keeps the position of the arguments after a DOM event.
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
                // An error from the server comes after its earlier values. A lost connection stops the call at once.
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

            if (startTimeoutMs !== null) setDeadline(startTimeoutMs, defaultTimeoutMs);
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
                            // A page prefetched while the action ran can be out of date.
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
                interruptionError ??= new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
                controller.abort();
                queue.fail({ v: 1, type: 'error', requestId, code: interruptionError.code, message: interruptionError.message });
                wsPendingCalls(ws).delete(requestId);
                fail(interruptionError.code);
                cleanup();
                if (['COSSACK_RPC_CANCELLED', 'COSSACK_RPC_TIMEOUT', 'COSSACK_RPC_BUFFER_EXCEEDED',
                    'COSSACK_RPC_STREAM_INVALID', 'COSSACK_RPC_STREAM_TOO_LARGE'].includes(interruptionError.code)) {
                    try { ws.send(JSON.stringify({ type: 'cancel', requestId })); } catch { }
                }
            }, error => console.error(`Error calling server action '${name}':`, error), () => requestId, {
                signal: controller.signal,
                error: () => interruptionError ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId }),
                setTimeout: setDeadline,
            });
        };

        install(name, proxy);
    }
}

export function setupServerMethodProxies(component: any): void {
    if (component._serverMethodsProxied) {
        return;
    }

    const serverMethodsMetadata = collectServerMethodMetadata(component.constructor);

    const serverMethods = Object.entries(serverMethodsMetadata)
        .filter(([name]) => !isSharedMethod(component.constructor, name))
        .map(([name, options]: [string, any]) => ({
            name,
            channel: options.channel || 'global',
        }));

    const clientSafeMethods = new Set(
        Object.keys(collectClientMethodMetadata(component.constructor))
    );
    const optimisticHandlers = collectOptimisticHandlers(component.constructor);

    Object.values(optimisticHandlers || {}).forEach((handler: any) => clientSafeMethods.add(handler));

    const preventNavigationMethod = Reflect.getMetadata('cossack:prevent-navigation', component.constructor);
    if (preventNavigationMethod) {
        clientSafeMethods.add(preventNavigationMethod);
    }

    collectTaskRegistrations(component.constructor, false).forEach(reg => clientSafeMethods.add(String(reg.propertyKey)));

    const visibleTaskMethods = collectMethodRegistrations(component.constructor, 'cossack:visible-tasks');
    visibleTaskMethods.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));

    const domEvents = collectMethodRegistrations(component.constructor, 'cossack:dom-events');
    domEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));
    const documentEvents = collectMethodRegistrations(component.constructor, 'cossack:document-events');
    documentEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));
    const windowEvents = collectMethodRegistrations(component.constructor, 'cossack:window-events');
    windowEvents.forEach((item: { propertyKey: string }) => clientSafeMethods.add(item.propertyKey));

    const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', component.constructor);
    const transport = pageOptions?.transport;

    if (isRealtimeComponent(component)) {
        component.proxyServerMethods(serverMethods);
    } else if (transport === 'http' || transport === 'sse') {
        component.proxyHttpMethods(serverMethods);
    } else if (transport === undefined && !component._frameworkBootstrapped) {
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

/** `@Server()` on these only removes them from the browser bundle. */
const RPC_BLOCKED_INTERNAL_METHODS: ReadonlySet<string> = new Set([
    'proxyClientMethods',
    'validateChannels',
    '_runtime',
    '_cossack_ws_context',
]);

/** Only `@Server` methods can be called from the browser. Includes inherited ones. */
export function isRpcCallableAction(constructor: unknown, action: unknown): action is string {
    if (typeof action !== 'string' || action.length === 0) return false;
    if (action === '__proto__' || action === 'prototype' || action === 'constructor') return false;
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

/** Keep only `@State` and `@Store` fields, so a request cannot set `user` or framework fields. */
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
