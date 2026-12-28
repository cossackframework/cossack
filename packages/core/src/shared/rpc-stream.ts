/** One JSON frame on each line. */
import { isLeavingPage } from './page-exit';
import { validateRpcTimeout } from './server-method-metadata';
import { RpcError } from './rpc-error';
import { parseWire, toWireValue, WIRE_TAG, WIRE_UNDEFINED } from './wire';

export { RpcError };

export const RPC_STREAM_CONTENT_TYPE = 'application/x-cossack-rpc+ndjson';
export const RPC_STREAM_MAX_FRAME_BYTES = 1024 * 1024;
export const RPC_NATIVE_RESPONSE_HEADER = 'X-Cossack-Rpc-Response';
export const RPC_NATIVE_RESPONSE_MAX_BYTES = 1024 * 1024;

export type RpcStreamFrame = { developmentTrace?: unknown } & (
    | { v: 1; type: 'yield' | 'done'; requestId: string; state: Record<string, unknown>; value?: unknown; scopeState?: Record<string, unknown>; scopeTarget?: boolean }
    | { v: 1; type: 'error'; requestId: string; code: string; message: string; fieldErrors?: Record<string, unknown> });

/** True when the server can have done the work, although the call failed. */
export function isUncertainRpcError(error: unknown): error is RpcError {
    if (!(error instanceof RpcError)) return false;
    if (['COSSACK_RPC_NETWORK_FAILED', 'COSSACK_RPC_TRANSPORT_CLOSED', 'COSSACK_RPC_TIMEOUT',
        'COSSACK_RPC_CANCELLED', 'COSSACK_RPC_RESPONSE_INVALID', 'COSSACK_RPC_RESPONSE_TOO_LARGE',
        'COSSACK_RPC_STREAM_INVALID', 'COSSACK_RPC_STREAM_TOO_LARGE', 'COSSACK_RPC_STREAM_TRUNCATED',
        'COSSACK_RPC_BUFFER_EXCEEDED', 'COSSACK_RPC_INTERNAL_ERROR'].includes(error.code)) return true;
    if (error.code === 'COSSACK_RPC_SERIALIZATION_FAILED') return error.requestId !== undefined || (error.status ?? 0) >= 500;
    return error.code === 'COSSACK_RPC_FAILED' && (error.status ?? 0) >= 500;
}

function parseFrame(bytes: Uint8Array): RpcStreamFrame {
    let frame: any;
    try {
        frame = parseWire(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (cause) {
        throw new RpcError('COSSACK_RPC_STREAM_INVALID', 'Invalid RPC stream frame.', { cause });
    }
    return validateRpcFrame(frame);
}

export function validateRpcFrame(frame: any): RpcStreamFrame {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || frame.v !== 1 ||
        typeof frame.requestId !== 'string' || !frame.requestId.trim() ||
        !['yield', 'done', 'error'].includes(frame.type) ||
        (frame.type === 'error'
            ? typeof frame.code !== 'string' || !frame.code.trim() || typeof frame.message !== 'string' ||
                (frame.fieldErrors !== undefined && (!frame.fieldErrors || typeof frame.fieldErrors !== 'object' || Array.isArray(frame.fieldErrors)))
            : !frame.state || typeof frame.state !== 'object' || Array.isArray(frame.state) ||
                (frame.scopeState !== undefined && (!frame.scopeState ||
                    typeof frame.scopeState !== 'object' || Array.isArray(frame.scopeState))))) {
        throw new RpcError('COSSACK_RPC_STREAM_INVALID', 'Unsupported or malformed RPC stream frame.');
    }
    return frame;
}

export async function* readRpcStream(
    response: Response,
    signal?: AbortSignal,
): AsyncGenerator<RpcStreamFrame> {
    let requestId = response.headers.get('X-Cossack-Request-Id') || undefined;
    if (!response.body) throw new RpcError('COSSACK_RPC_STREAM_INVALID', 'RPC stream has no response body.', { requestId });
    const reader = response.body.getReader();
    let buffer = new Uint8Array(4096);
    let size = 0;
    let terminal = false;
    let completion: RpcStreamFrame | undefined;
    const abortError = () => new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
    const cancelReader = () => { void reader.cancel(signal?.reason).catch(() => {}); };
    signal?.addEventListener('abort', cancelReader, { once: true });
    const append = (part: Uint8Array) => {
        if (terminal && part.byteLength) throw new RpcError('COSSACK_RPC_STREAM_INVALID',
            'RPC stream contains data after its result.', { requestId });
        const nextSize = size + part.byteLength;
        if (nextSize > RPC_STREAM_MAX_FRAME_BYTES) {
            throw new RpcError('COSSACK_RPC_STREAM_TOO_LARGE', 'RPC stream frame exceeds the byte limit.', { requestId });
        }
        if (nextSize > buffer.length) {
            const grown = new Uint8Array(Math.min(RPC_STREAM_MAX_FRAME_BYTES, Math.max(nextSize, buffer.length * 2)));
            grown.set(buffer.subarray(0, size));
            buffer = grown;
        }
        buffer.set(part, size);
        size = nextSize;
    };
    const decode = () => {
        if (terminal) throw new RpcError('COSSACK_RPC_STREAM_INVALID', 'RPC stream contains frames after its result.', { requestId });
        const frame = parseFrame(buffer.subarray(0, size));
        size = 0;
        if (terminal || (requestId && frame.requestId !== requestId)) {
            throw new RpcError('COSSACK_RPC_STREAM_INVALID', 'RPC stream contains inconsistent frames.', { requestId });
        }
        requestId = frame.requestId;
        terminal = frame.type !== 'yield';
        return frame;
    };
    try {
        while (true) {
            if (signal?.aborted) throw abortError();
            const { value, done } = await reader.read();
            if (signal?.aborted) throw abortError();
            if (done) break;
            let start = 0;
            for (let i = 0; i < value.length; i++) {
                if (value[i] !== 10) continue;
                append(value.subarray(start, i));
                const frame = decode();
                if (frame.type === 'yield') yield frame;
                else completion = frame;
                start = i + 1;
            }
            append(value.subarray(start));
        }
        if (size) throw new RpcError('COSSACK_RPC_STREAM_TRUNCATED', 'RPC stream ended inside a frame.', { requestId });
        if (!terminal) throw new RpcError('COSSACK_RPC_STREAM_TRUNCATED', 'RPC stream ended without a result.', { requestId });
        // Hold the last frame until the body ends, because the body can still fail.
        yield completion!;
    } catch (cause) {
        if (cause instanceof RpcError) throw new RpcError(cause.code, cause.message,
            { cause, requestId: requestId ?? cause.requestId, status: cause.status, fieldErrors: cause.fieldErrors });
        throw new RpcError('COSSACK_RPC_NETWORK_FAILED',
            'RPC stream failed. The server outcome is unknown and is never retried.', { cause, requestId });
    } finally {
        signal?.removeEventListener('abort', cancelReader);
        // Do not wait, because `cancel()` can stay pending.
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

export async function readRpcNativeResponse(response: Response, signal?: AbortSignal): Promise<Response> {
    const requestId = response.headers.get('X-Cossack-Request-Id') ?? undefined;
    if (signal?.aborted) {
        void response.body?.cancel().catch(() => {});
        throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
    }
    if (!response.body) return new Response(null, response);
    const reader = response.body.getReader();
    let buffer = new Uint8Array(4096);
    let size = 0;
    const abort = () => { void reader.cancel(signal?.reason).catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
        while (true) {
            if (signal?.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
            const next = await reader.read();
            if (signal?.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId });
            if (next.done) break;
            size += next.value.byteLength;
            if (size > RPC_NATIVE_RESPONSE_MAX_BYTES) throw new RpcError('COSSACK_RPC_RESPONSE_TOO_LARGE',
                'Native RPC response exceeds the byte limit. Use an HTTP endpoint for larger or continuous bodies.', { requestId });
            if (size > buffer.length) {
                const grown = new Uint8Array(Math.min(RPC_NATIVE_RESPONSE_MAX_BYTES, Math.max(size, buffer.length * 2)));
                grown.set(buffer);
                buffer = grown;
            }
            buffer.set(next.value, size - next.value.byteLength);
        }
        // These statuses need a null body, but some runtimes give an empty stream.
        return new Response(size === 0 && [204, 205, 304].includes(response.status) ? null : buffer.slice(0, size), response);
    } finally {
        signal?.removeEventListener('abort', abort);
        void reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

export interface RpcCall<Result = unknown, Yield = unknown> extends PromiseLike<Result>, AsyncIterable<Yield> {
    catch<TResult = never>(onRejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<Result | TResult>;
    finally(onFinally?: (() => void) | null): Promise<Result>;
    cancel(): Promise<void>;
}

export type RpcSerialized<T> = 0 extends (1 & T) ? any
    : T extends string | number | boolean | null | undefined | void ? T
    : T extends symbol ? never
    : T extends bigint | Date ? T
    : T extends Map<infer Key, infer Value> ? Map<RpcSerialized<Key>, RpcSerialized<Value>>
    : T extends Set<infer Value> ? Set<RpcSerialized<Value>>
    : T extends (...args: any[]) => unknown ? never
    : T extends Response | Request | Headers | Blob | ArrayBuffer | ArrayBufferView |
        WeakMap<any, any> | WeakSet<any> | WeakRef<any> |
        RegExp | Error | PromiseLike<any> | Number | String | Boolean ? never
    : T extends { toJSON(...args: any[]): infer Value } ? Value extends T
        ? T extends readonly unknown[] ? RpcSerializedArray<T> : RpcSerializedFields<T>
        : RpcSerialized<Value>
    : T extends readonly unknown[] ? RpcSerializedArray<T>
    : T extends object ? RpcSerializedOptionalHook<T>
    : T;
type RpcSerializedArray<T extends readonly unknown[]> = { [K in keyof T]: RpcSerialized<Exclude<T[K], undefined>> | (undefined extends T[K] ? null : never) };
type RpcSerializedFields<T> = { [K in keyof T as K extends string | number
        ? Exclude<T[K], undefined> extends (...args: any[]) => unknown ? never : K
        : never]: RpcSerialized<T[K]> };
type RpcSerializedOptionalHook<T> = 'toJSON' extends keyof T
    ? Extract<T['toJSON' & keyof T], (...args: any[]) => unknown> extends infer Hook
        ? [Hook] extends [never] ? RpcSerializedFields<T>
            : Hook extends (...args: any[]) => infer Result ? RpcSerializedFields<T> | RpcSerialized<Result> : RpcSerializedFields<T>
        : RpcSerializedFields<T>
    : RpcSerializedFields<T>;
/** The value of an HTTP response, where a Date is a string. */
export type JsonSerialized<T> = 0 extends (1 & T) ? any
    : T extends string | number | boolean | null | undefined | void ? T
    : T extends symbol | bigint ? never
    : T extends (...args: any[]) => unknown ? never
    : T extends Date ? string
    : T extends Response | Request | Headers | Blob | ArrayBuffer | ArrayBufferView |
        Map<any, any> | Set<any> | WeakMap<any, any> | WeakSet<any> | WeakRef<any> |
        RegExp | Error | PromiseLike<any> | Number | String | Boolean ? never
    : T extends { toJSON(...args: any[]): infer Value } ? Value extends T
        ? T extends readonly unknown[] ? JsonSerializedArray<T> : JsonSerializedFields<T>
        : JsonSerialized<Value>
    : T extends readonly unknown[] ? JsonSerializedArray<T>
    : T extends object ? JsonSerializedOptionalHook<T>
    : T;
type JsonSerializedArray<T extends readonly unknown[]> = { [K in keyof T]: JsonSerialized<Exclude<T[K], undefined>> | (undefined extends T[K] ? null : never) };
type JsonSerializedFields<T> = { [K in keyof T as K extends string | number
        ? Exclude<T[K], undefined> extends (...args: any[]) => unknown ? never : K
        : never]: JsonSerialized<T[K]> };
type JsonSerializedOptionalHook<T> = 'toJSON' extends keyof T
    ? Extract<T['toJSON' & keyof T], (...args: any[]) => unknown> extends infer Hook
        ? [Hook] extends [never] ? JsonSerializedFields<T>
            : Hook extends (...args: any[]) => infer Result ? JsonSerializedFields<T> | JsonSerialized<Result> : JsonSerializedFields<T>
        : JsonSerializedFields<T>
    : JsonSerializedFields<T>;
type RpcClientValue<T> = T extends Response ? Response | undefined : RpcSerialized<T>;
type RpcTerminal<T> = RpcClientValue<Awaited<T>>;

export type RpcResult<T> = T extends RpcCall<infer Result, any> ? RpcTerminal<Result>
    : T extends PromiseLike<infer Value> ? RpcResult<Value>
    : T extends AsyncIterable<unknown> & AsyncIterator<unknown, infer Result, any> ? RpcSerialized<Awaited<Result>>
    : T extends AsyncIterable<unknown> ? unknown
    : T extends Response ? Response | undefined
    : RpcSerialized<T>;

export type RpcYield<T> = T extends RpcCall<any, infer Yield> ? RpcSerialized<Yield>
    : T extends PromiseLike<infer Value> ? RpcYield<Value>
    : T extends AsyncIterable<infer Yield> ? RpcSerialized<Awaited<Yield>>
    : never;

const rpcCalls = new WeakSet<object>();
type RpcCallControl = { setTimeout?: (timeoutMs: number) => void; addSignal: (signal: AbortSignal) => void };
const rpcCallControls = new WeakMap<object, RpcCallControl>();

export interface RpcCallOptions {
    /** Milliseconds, for this call only. */
    timeout?: number;
    signal?: AbortSignal;
}

function validateRpcSignal(value: unknown): asserts value is AbortSignal | undefined {
    if (value === undefined) return;
    if (!value || typeof value !== 'object' || typeof (value as AbortSignal).aborted !== 'boolean' ||
        typeof (value as AbortSignal).addEventListener !== 'function' ||
        typeof (value as AbortSignal).removeEventListener !== 'function') {
        throw new TypeError('[Cossack] RPC signal must be an AbortSignal.');
    }
}

/** Gives the type of a server call as the browser sees it. Call it before any `await`. */
export function rpc$<ServerReturn>(call: ServerReturn): RpcCall<RpcResult<ServerReturn>, RpcYield<ServerReturn>>;
export function rpc$<Factory extends () => unknown>(
    factory: Factory,
    options: RpcCallOptions,
): RpcCall<RpcResult<ReturnType<Factory>>, RpcYield<ReturnType<Factory>>>;
export function rpc$<ServerReturn>(
    callOrFactory: ServerReturn | (() => ServerReturn),
    options?: RpcCallOptions,
): RpcCall<RpcResult<ServerReturn>, RpcYield<ServerReturn>> {
    const timeout = options ? validateRpcTimeout(options.timeout) : undefined;
    validateRpcSignal(options?.signal);
    if (options && typeof callOrFactory !== 'function') {
        throw new RpcError('COSSACK_RPC_CALL_REQUIRED',
            'RPC call options require a factory, for example rpc$(() => this.save(), { timeout: 500 }).');
    }
    if (options?.signal?.aborted) {
        const error = new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
        return createRpcCall((async function* () { throw error; })(), () => {}, cause => console.error('RPC call failed:', cause)) as any;
    }
    const call = options ? (callOrFactory as () => ServerReturn)() : callOrFactory;
    if (!call || typeof call !== 'object' || !rpcCalls.has(call)) {
        throw new RpcError('COSSACK_RPC_CALL_REQUIRED',
            'rpc$ requires a browser server-method proxy call. Use it in @Client code before awaiting or iterating the call.');
    }
    if (options) {
        const controls = rpcCallControls.get(call);
        if (timeout !== undefined) controls?.setTimeout?.(timeout);
        if (options.signal) controls?.addSignal(options.signal);
    }
    return call as unknown as RpcCall<RpcResult<ServerReturn>, RpcYield<ServerReturn>>;
}

export function describeUnsupportedValue(
    value: unknown,
    path = '',
    seen = new WeakSet<object>(),
    options: { handled?: (value: object) => boolean } = {},
): string | null {
    try { snapshotValue(value, path, seen, { handled: options.handled }, 0, '', true); return null; }
    catch (error) { if (error instanceof UnsupportedRpcValue) return error.description; throw error; }
}

export function describeUnsupportedStateValue(value: unknown, path = 'state'): string | null {
    try {
        snapshotValue(value, path, new WeakSet(), { inspection: { remaining: 10000 } }, 0, '', true);
        return null;
    } catch (error) {
        return error instanceof UnsupportedRpcValue ? error.description : `${path} (inspection failed)`;
    }
}

class UnsupportedRpcValue extends Error {
    constructor(readonly description: string) { super(description); }
}

type SnapshotOptions = {
    /** JSON for other clients, where a Date is a string. */
    plain?: boolean;
    handled?: (value: object) => boolean;
    inspection?: { remaining: number };
};

function inheritedDescriptor(value: object, key: PropertyKey): PropertyDescriptor | undefined {
    let depth = 0;
    for (let current: object | null = value; current; current = Object.getPrototypeOf(current)) {
        if (++depth > 256) throw new Error('Prototype inspection limit exceeded.');
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (descriptor) return descriptor;
    }
    return undefined;
}

export function snapshotRpcValue(value: unknown, path = '', options: { handled?: (value: object) => boolean; plain?: boolean } = {}): unknown {
    try { return snapshotValue(value, path, new WeakSet(), { handled: options.handled, plain: options.plain }, 0, '', true); }
    catch (cause) {
        if (!(cause instanceof UnsupportedRpcValue)) throw cause;
        throw new RpcError('COSSACK_RPC_SERIALIZATION_FAILED',
            `Cannot serialize RPC data: unsupported value at ${cause.description}.`);
    }
}

const snapshots = new WeakSet<object>();

/** A field that holds `undefined` keeps its key, because the other side can hold a value. */
export function snapshotStateRecord(state: Record<string, unknown>, path = 'state'): Record<string, unknown> {
    if (snapshots.has(state)) return state;
    const result = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(state)) result[key] = snapshotRpcValue(state[key], `${path}.${key}`) ?? (state[key] === null ? null : WIRE_UNDEFINED);
    snapshots.add(result);
    return result;
}

/** Returns, for each state, only the fields that differ from what the browser holds. */
export function createStateChanges(sent: Record<string, unknown> = {}): (state: Record<string, unknown>) => Record<string, unknown> {
    const known = new Map<string, string>();
    const sentSnapshot = snapshotStateRecord(sent);
    for (const key of Object.keys(sentSnapshot)) known.set(key, JSON.stringify(sentSnapshot[key]));
    return state => {
        const snapshot = snapshotStateRecord(state);
        const changed = Object.create(null) as Record<string, unknown>;
        for (const key of Object.keys(snapshot)) {
            const text = JSON.stringify(snapshot[key]);
            if (known.get(key) === text) continue;
            known.set(key, text);
            changed[key] = snapshot[key];
        }
        snapshots.add(changed);
        return changed;
    };
}

export function snapshotRpcFrame(frame: RpcStreamFrame): unknown {
    if (frame.type === 'error') return snapshotRpcValue(frame);
    const metadata = snapshotRpcValue({ ...frame, value: undefined, state: undefined, scopeState: undefined }) as Record<string, unknown>;
    return { ...metadata, value: snapshotRpcValue(frame.value, 'value'), state: snapshotStateRecord(frame.state),
        ...(frame.scopeState ? { scopeState: snapshotStateRecord(frame.scopeState, 'scopeState') } : {}) };
}

function snapshotValue(value: unknown, path: string, seen: WeakSet<object>,
    options: SnapshotOptions, depth: number, key: string, applyToJSON: boolean): unknown {
    const fail = (reason: string): never => { throw new UnsupportedRpcValue(`${path || '(root)'} (${reason})`); };
    if (options.inspection && options.inspection.remaining-- <= 0) return undefined;
    if (depth > 256) return fail('maximum depth exceeded');
    if (value === null || value === undefined) return value;
    const type = typeof value;
    if (type === 'string' || type === 'boolean') return value;
    if (type === 'number') return Number.isFinite(value) ? value : fail('non-finite number');
    if (type === 'bigint' && !options.plain) return toWireValue(value);
    if (type !== 'object') return fail(type);
    const object = value as Record<string, unknown>;
    if (options.handled?.(object)) return value;
    if (seen.has(object)) return fail('cyclic reference');
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) {
        if (value instanceof Date) {
            if (!Number.isFinite(Date.prototype.getTime.call(value))) return fail('invalid Date');
            return options.plain ? Date.prototype.toISOString.call(value) : toWireValue(value);
        }
        if (value instanceof Response || value instanceof Request || value instanceof Headers)
            return fail(value instanceof Response ? 'Response' : value instanceof Request ? 'Request' : 'Headers');
        if (value instanceof WeakMap || value instanceof WeakSet || (typeof WeakRef !== 'undefined' && value instanceof WeakRef)) return fail('weak collection');
        if (value instanceof Map || value instanceof Set) {
            if (options.plain) return fail(value instanceof Map ? 'Map' : 'Set');
            seen.add(object);
            try {
                return toWireValue(value, (item, position) => snapshotValue(item, `${path}${position}`, seen, options, depth + 1, '', true) ?? null);
            } finally { seen.delete(object); }
        }
        if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob) return fail('binary value');
        if (value instanceof RegExp || value instanceof Error || value instanceof Promise ||
            value instanceof Number || value instanceof String || value instanceof Boolean) return fail('native object');
    }
    seen.add(object);
    try {
        let toJSON: unknown;
        if (options.inspection && applyToJSON) {
            const descriptor = inheritedDescriptor(object, 'toJSON');
            if (descriptor && (!('value' in descriptor) || typeof descriptor.value === 'function')) return undefined;
        }
        try { toJSON = applyToJSON && !options.inspection ? object.toJSON : undefined; }
        catch { return fail('toJSON access failed'); }
        if (typeof toJSON === 'function') {
            let representation: unknown;
            try { representation = toJSON.call(value, key); }
            catch { return fail('toJSON failed'); }
            if (representation === value) seen.delete(object);
            // `toJSON()` runs once for a value, as in `JSON.stringify`.
            return snapshotValue(representation, path, seen, options, depth + 1, key, false);
        }
        if (Array.isArray(value)) {
            const result: unknown[] = [];
            for (let index = 0; index < value.length; index++) {
                if (options.inspection && options.inspection.remaining <= 0) break;
                let field: unknown;
                if (options.inspection) {
                    const descriptor = inheritedDescriptor(value, String(index));
                    if (descriptor && !('value' in descriptor)) continue;
                    field = descriptor?.value;
                }
                try { if (!options.inspection) field = value[index]; }
                catch { throw new UnsupportedRpcValue(`${path}[${index}] (property access failed)`); }
                const normalized = snapshotValue(field, `${path}[${index}]`, seen, options, depth + 1, String(index), true);
                if (!options.inspection) result.push(normalized ?? null);
            }
            return result;
        }
        let tag: string;
        if (options.inspection) {
            const descriptor = inheritedDescriptor(object, Symbol.toStringTag);
            if (descriptor && !('value' in descriptor)) return undefined;
        }
        try { tag = Object.prototype.toString.call(value); }
        catch { return fail('object tag access failed'); }
        if (tag !== '[object Object]') return fail('native object');
        if (!options.plain && Object.hasOwn(object, WIRE_TAG)) return fail(`reserved field '${WIRE_TAG}'`);
        // A null prototype also keeps an own `__proto__` key.
        const result = Object.create(null) as Record<string, unknown>;
        let keys: string[];
        try { keys = Object.keys(object); }
        catch { return fail('property enumeration failed'); }
        for (const property of keys) {
            if (options.inspection && options.inspection.remaining <= 0) break;
            const location = path ? `${path}.${property}` : property;
            let field: unknown;
            if (options.inspection) {
                const descriptor = Object.getOwnPropertyDescriptor(object, property);
                if (!descriptor || !('value' in descriptor)) continue;
                field = descriptor.value;
            }
            try { if (!options.inspection) field = object[property]; }
            catch { throw new UnsupportedRpcValue(`${location} (property access failed)`); }
            const normalized = snapshotValue(field, location, seen, options, depth + 1, property, true);
            if (!options.inspection && normalized !== undefined) result[property] = normalized;
        }
        return result;
    } finally { seen.delete(object); }
}

export type RpcSocket = { readyState?: number; send: (data: string) => void };

export function sendRpcFrame(client: unknown, frame: RpcStreamFrame, development?: (type: RpcStreamFrame['type']) => string | undefined): void {
    const socket = client as RpcSocket | null | undefined;
    if (socket && socket.readyState === 1) {
        let serialized: string;
        try { serialized = JSON.stringify(snapshotRpcFrame(frame)); }
        catch (cause) { throw new RpcError('COSSACK_RPC_SERIALIZATION_FAILED',
            cause instanceof RpcError ? cause.message : 'Cannot serialize RPC frame.',
            { requestId: frame.requestId, cause }); }
        if (new TextEncoder().encode(serialized).length > RPC_STREAM_MAX_FRAME_BYTES) {
            throw new RpcError('COSSACK_RPC_STREAM_TOO_LARGE', 'RPC frame exceeds the byte limit.', { requestId: frame.requestId });
        }
        if (import.meta.env?.DEV && development) {
            const evidence = development(frame.type);
            if (evidence) {
                const withEvidence = JSON.stringify({ ...JSON.parse(serialized), developmentTrace: evidence });
                if (new TextEncoder().encode(withEvidence).length <= RPC_STREAM_MAX_FRAME_BYTES) serialized = withEvidence;
            }
        }
        try { socket.send(serialized); } catch { }
    }
}

export function rpcCancellations(client: unknown): Map<string, () => void> {
    const socket = client as { __cossack_rpc_cancellations?: Map<string, () => void> } | null | undefined;
    if (!socket || typeof socket !== 'object') return new Map();
    return socket.__cossack_rpc_cancellations ??= new Map();
}

/** Await it for the result, or iterate it for the streamed values. */
export function createRpcCall<Result, Yield>(
    operation: AsyncGenerator<Yield, Result>,
    abort: () => void,
    onUnobservedError?: (error: unknown) => void,
    getRequestId?: () => string | undefined,
    cancellation?: { signal: AbortSignal; error: () => RpcError; setTimeout?: (timeoutMs: number) => void },
): RpcCall<Result, Yield> {
    const report = onUnobservedError;
    if (report) onUnobservedError = error => {
        if (error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED' && isLeavingPage()) return;
        report(error);
    };
    let resolve!: (value: Result) => void;
    let reject!: (error: unknown) => void;
    const completion = new Promise<Result>((yes, no) => { resolve = yes; reject = no; });
    void completion.catch(() => {});
    let mode: 'promise' | 'iterator' | undefined;
    let settled = false;
    let observed = false;
    let queue: Promise<unknown> = Promise.resolve();
    let interruption: RpcError | undefined;
    let interruptionDelivered = false;
    let closing: Promise<void> | undefined;
    const externalSignals = new Map<AbortSignal, () => void>();
    const detach = () => {
        cancellation?.signal.removeEventListener('abort', onAbort);
        for (const [signal, abort] of externalSignals) signal.removeEventListener('abort', abort);
        externalSignals.clear();
    };
    const addSignal = (signal: AbortSignal) => {
        if (settled || externalSignals.has(signal)) return;
        const abort = () => { void cancel().catch(error => { if (!observed) onUnobservedError?.(error); }); };
        externalSignals.set(signal, abort);
        if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    };
    const next = (): Promise<IteratorResult<Yield, Result>> => {
        const pending = queue.then(async () => {
            if (settled) {
                if (interruption && !interruptionDelivered) { interruptionDelivered = true; throw interruption; }
                return { done: true as const, value: undefined as Result };
            }
            try {
                const result = await operation.next();
                if (interruption) throw interruption;
                if (result.done) { settled = true; detach(); resolve(result.value); }
                return result;
            } catch (error) {
                if (interruption) { error = interruption; interruptionDelivered = true; }
                settled = true;
                detach();
                reject(error);
                throw error;
            }
        });
        queue = pending.catch(() => {});
        return pending;
    };
    const drive = () => {
        if (mode) return;
        mode = 'promise';
        void (async () => {
            try { while (!(await next()).done) { } }
            catch (error) { if (!observed) onUnobservedError?.(error); }
        })();
    };
    const cancel = (): Promise<void> => {
        if (closing) return closing;
        if (settled) return Promise.resolve();
        interruption = cancellation?.error() ?? new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.', { requestId: getRequestId?.() });
        settled = true;
        detach();
        reject(interruption);
        let closed!: () => void, failed!: (error: unknown) => void;
        closing = new Promise<void>((resolve, reject) => { closed = resolve; failed = reject; });
        // Set this before the abort, because an abort listener can cancel again.
        let abortFailure: unknown, abortFailed = false;
        try { abort(); } catch (error) { abortFailed = true; abortFailure = error; }
        void queue.then(() => operation.return(undefined as Result)).then(() => {
            if (abortFailed) failed(abortFailure); else closed();
        }, failed);
        return closing;
    };
    const onAbort = () => { void cancel().catch(error => { if (!observed) onUnobservedError?.(error); }); };
    const call: RpcCall<Result, Yield> = {
        then(onFulfilled, onRejected) {
            observed = true;
            drive();
            return completion.then(onFulfilled, onRejected);
        },
        catch(onRejected) { observed = true; drive(); return completion.catch(onRejected); },
        finally(onFinally) { observed = true; drive(); return completion.finally(onFinally); },
        cancel() { observed = true; return cancel(); },
        [Symbol.asyncIterator]() {
            if (mode) throw new RpcError('COSSACK_RPC_ALREADY_CONSUMED', 'RPC results already have a consumer.');
            mode = 'iterator';
            observed = true;
            return {
                next,
                async return() { await cancel(); return { done: true, value: undefined as Result }; },
            };
        },
    };
    rpcCalls.add(call);
    rpcCallControls.set(call, {
        addSignal,
        setTimeout: cancellation?.setTimeout ? timeoutMs => {
            if (!settled) cancellation.setTimeout!(timeoutMs);
        } : undefined,
    });
    cancellation?.signal.addEventListener('abort', onAbort, { once: true });
    if (cancellation?.signal.aborted) onAbort();
    queueMicrotask(drive);
    return call;
}
