import { collectReactiveMetadata } from './reactive-metadata';
import { heldSealedState, lockedStateKeys, SEALED_STATE_KEY } from './locked-state';
import { RpcError } from './rpc-error';

const recorders = new WeakMap<object, Set<Set<string>>>();
const injectedUnsent = new WeakMap<object, Set<string>>();

export function noteStateWrite(target: object, key: string): void {
    const active = recorders.get(target);
    if (active) for (const keys of active) keys.add(key);
}

export interface StateWriteRecord {
    readonly keys: Set<string>;
    stop(): void;
}

export function recordStateWrites(target: object): StateWriteRecord {
    const keys = new Set<string>();
    let active = recorders.get(target);
    if (!active) recorders.set(target, active = new Set());
    active.add(keys);
    return {
        keys,
        stop() {
            const current = recorders.get(target);
            current?.delete(keys);
            if (current?.size === 0) recorders.delete(target);
        },
    };
}

export function noteInjectedUnsentKey(component: object, key: string): void {
    let keys = injectedUnsent.get(component);
    if (!keys) injectedUnsent.set(component, keys = new Set());
    keys.add(key);
}

export function unsentStateKeys(target: object): ReadonlySet<string> {
    const declared = collectReactiveMetadata((target as { constructor?: unknown }).constructor).unsent;
    const injected = injectedUnsent.get(target);
    if (!injected?.size) return declared;
    return new Set([...declared, ...injected]);
}

export function callState(target: object, state: Record<string, unknown>): Record<string, unknown> {
    const unsent = unsentStateKeys(target);
    const locked = lockedStateKeys(target);
    if (!unsent.size && !locked.size) return state;
    const sent: Record<string, unknown> = {};
    for (const key of Object.keys(state)) if (!unsent.has(key) && !locked.has(key)) sent[key] = state[key];
    const sealed = heldSealedState(target);
    if (sealed) sent[SEALED_STATE_KEY] = sealed;
    return sent;
}

/** Unassigned `send: false` fields hold initial values here, which must not replace the browser's. */
export function replyState(target: object, state: Record<string, unknown>, written: ReadonlySet<string>): Record<string, unknown> {
    const unsent = unsentStateKeys(target);
    if (!unsent.size) return state;
    const reply: Record<string, unknown> = {};
    for (const key of Object.keys(state)) if (!unsent.has(key) || written.has(key)) reply[key] = state[key];
    return reply;
}

export function measureCallState(target: object, state: Record<string, unknown>): { bytes: number; size: string; largest: string } | undefined {
    const sent = callState(target, state);
    const bytes = jsonBytes(sent);
    if (bytes === undefined) return undefined;
    return {
        bytes,
        get size() { return formatBytes(bytes); },
        get largest() { return describeStateFields(largestStateFields(sent)); },
    };
}

function jsonBytes(value: unknown): number | undefined {
    try {
        const text = JSON.stringify(value);
        return text === undefined ? undefined : new TextEncoder().encode(text).byteLength;
    } catch { return undefined; }
}

export function largestStateFields(state: Record<string, unknown>, count = 3): { field: string; bytes: number }[] {
    const sizes: { field: string; bytes: number }[] = [];
    for (const field of Object.keys(state)) {
        const bytes = jsonBytes(state[field]);
        if (bytes !== undefined) sizes.push({ field, bytes });
    }
    return sizes.sort((a, b) => b.bytes - a.bytes).slice(0, count);
}

export function describeStateFields(fields: { field: string; bytes: number }[]): string {
    return fields.map(({ field, bytes }) => `${field} (${formatBytes(bytes)})`).join(', ');
}

export function formatBytes(bytes: number): string {
    if (bytes < 1000) return `${bytes} B`;
    if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
    return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function explainRequestTooLarge(
    error: unknown,
    details: { action: string; state: Record<string, unknown>; bytes?: number; upload?: boolean },
): unknown {
    if (!(error instanceof RpcError) || error.code !== 'COSSACK_RPC_REQUEST_TOO_LARGE') return error;
    const fields = largestStateFields(details.state).filter(({ bytes }) => bytes > 0);
    const sent = details.bytes === undefined ? '' : ` sent ${formatBytes(details.bytes)} (${details.bytes} bytes)`;
    const largest = fields.length ? `; its largest state fields are ${describeStateFields(fields)}` : '';
    const option = details.upload ? 'rpc.maxUploadBytes' : 'rpc.maxRequestBytes';
    return new RpcError(error.code, `${error.message} The call to '${details.action}'${sent}. ` +
        `A call sends its arguments and the component's state${largest}. ` +
        `Keep a large field out of calls with @State({ send: false }), or raise ${option}.`,
        { requestId: error.requestId, status: error.status, cause: error });
}
