import { RESERVED_STATE_KEYS } from './component-types';
import { snapshotStateRecord } from './rpc-stream';
import { parseWire, WIRE_UNDEFINED } from './wire';
import { holdSealedState, lockedStateKeys, SEALED_STATE_KEY } from './locked-state';
import { applyOptimisticState, acceptSettledOptimisticSnapshot, confirmOptimisticFields, ownsOptimisticField, type OptimisticCall } from './optimistic-state';
import { RpcError } from './rpc-stream';

const sseCursors = new WeakMap<object, number>();

/** The server can have restarted, and then its counter starts again. */
export function resetSseSnapshotCursor(target: object): void { sseCursors.delete(target); }

export function rpcSseCursor(response: Response): number | undefined {
    const value = response.headers.get('X-Cossack-SSE-Cursor');
    if (value === null) return undefined;
    const cursor = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new RpcError('COSSACK_RPC_RESPONSE_INVALID',
        'Invalid SSE snapshot cursor.', { requestId: response.headers.get('X-Cossack-Request-Id') ?? undefined });
    return cursor;
}

function isStateKey(key: string): boolean {
    return !key.startsWith('_cossack_') && !RESERVED_STATE_KEYS.has(key);
}

function acceptSseCursor(component: object, data: Record<string, any>, call?: OptimisticCall): boolean {
    const cursor = data._cossack_sse_cursor;
    if (cursor === undefined) return true;
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new RpcError('COSSACK_RPC_RESPONSE_INVALID',
        'Invalid SSE snapshot cursor.', { requestId: call?.requestId });
    const latest = sseCursors.get(component);
    if (latest !== undefined && cursor <= latest) return false;
    sseCursors.set(component, cursor);
    return true;
}

export function applyStateToComponent(component: any, data: Record<string, any>, call?: OptimisticCall): void {
    if (!acceptSseCursor(component, data, call)) {
        if (call) confirmOptimisticFields(call, Object.keys(data).filter(isStateKey));
        return;
    }
    const snapshot = data._cossack_sse_cursor !== undefined;
    for (const key in data) {
        if (!isStateKey(key)) continue;
        if (!call && !acceptSettledOptimisticSnapshot(component, key, data[key], snapshot)) continue;
        if (applyOptimisticState(component, key, data[key], call)) continue;
        if (call) acceptSettledOptimisticSnapshot(component, key, data[key], true);
        setState(component, key, data[key]);
        if (call) recordPublished(call, component, key);
    }
}

function setState(component: any, key: string, value: unknown): void {
    if (typeof component.setProperty === 'function') component.setProperty(key, value);
    else component[key] = value;
}

function transportForm(value: unknown, key: string): string | undefined {
    try { return JSON.stringify(snapshotTransportState({ [key]: value })[key]); } catch { return undefined; }
}

function recordPublished(call: OptimisticCall, component: any, key: string): void {
    const form = transportForm(component[key], key);
    if (form === undefined) return;
    (call.published ??= new Map()).set(key, form);
}

export function snapshotTransportState(state: Record<string, any>): Record<string, any> {
    return snapshotStateRecord(state);
}

const UNSERIALIZABLE = Symbol('unserializable');
type TransportJson = string | undefined | typeof UNSERIALIZABLE;

function liveJson(value: unknown, key: string): TransportJson {
    try { return JSON.stringify(snapshotTransportState({ [key]: value })[key]); } catch { return UNSERIALIZABLE; }
}

function sentJson(value: unknown): TransportJson {
    try { return JSON.stringify(value); } catch { return UNSERIALIZABLE; }
}

/** The live value can become cyclic or get a bigint while the call runs. */
function transportJsonEqual(live: unknown, liveForm: TransportJson, sent: unknown, sentForm: TransportJson): boolean {
    return liveForm === UNSERIALIZABLE || sentForm === UNSERIALIZABLE ? Object.is(live, sent) : liveForm === sentForm;
}

export function createStateApplier(component: any, requestState: Record<string, any>, call: OptimisticCall, onReconciled?: () => void) {
    const sent = (key: string) => Object.prototype.hasOwnProperty.call(requestState, key);
    const advance = (key: string) => { requestState[key] = snapshotTransportState({ [key]: component[key] })[key]; };
    const sealedValues = requestState[SEALED_STATE_KEY]?.values;
    const sentValues = { ...requestState,
        ...(sealedValues && Object.fromEntries([...lockedStateKeys(component)].map(key => [key, sealedValues[key] === undefined ? WIRE_UNDEFINED : sealedValues[key]]))) };
    const held = new Map<string, () => unknown>(Object.keys(sentValues)
        .map(key => [key, () => parseWire(JSON.stringify(sentValues[key]))]));
    return (reply: Record<string, unknown>) => {
        const { [SEALED_STATE_KEY]: sealed, ...changes } = reply as Record<string, any>;
        if (sealed) {
            holdSealedState(component, sealed);
            Object.assign(changes, sealed.values);
        }
        const state = { ...changes };
        // The server leaves out unchanged fields, but an optimistic value still needs the server's value.
        for (const [key, value] of held) {
            if (!Object.hasOwn(changes, key) && ownsOptimisticField(component, key, call)) state[key] = value();
        }
        for (const key of Object.keys(changes)) if (isStateKey(key)) held.set(key, () => changes[key]);
        // The broadcast of this call can arrive before its reply, and is not a user edit.
        let liveForms: Map<string, TransportJson> | undefined;
        if (call.published) {
            for (const key of Object.keys(state)) {
                const published = call.published.get(key);
                if (published === undefined || !sent(key)) continue;
                const live = liveJson(component[key], key);
                (liveForms ??= new Map()).set(key, live);
                if (live === published) advance(key);
            }
        }
        const fieldLive = (key: string) => liveForms?.has(key) ? liveForms.get(key) : liveJson(component[key], key);
        const applicable: string[] = [];
        if (!acceptSseCursor(component, state, call)) {
            for (const key of Object.keys(state)) {
                if (isStateKey(key) && (!sent(key) || transportJsonEqual(component[key], fieldLive(key), requestState[key], sentJson(requestState[key])))) applicable.push(key);
            }
            confirmOptimisticFields(call, Object.keys(state).filter(isStateKey));
        } else {
            for (const key in state) {
                if (!isStateKey(key)) continue;
                const wasSent = sent(key);
                const sentForm = wasSent ? sentJson(requestState[key]) : undefined;
                // The value changed after the request was sent, so the reply is older.
                const current = !wasSent || transportJsonEqual(component[key], fieldLive(key), requestState[key], sentForm);
                const echo = !call.fields.has(key) && wasSent && ownsOptimisticField(component, key, call) &&
                    transportJsonEqual(state[key], liveJson(state[key], key), requestState[key], sentForm);
                if (!applyOptimisticState(component, key, state[key], call, echo) && current) {
                    acceptSettledOptimisticSnapshot(component, key, state[key], true);
                    setState(component, key, state[key]);
                }
                if (current && Object.prototype.hasOwnProperty.call(state, key)) applicable.push(key);
            }
        }
        for (const key of applicable) advance(key);
        component.requestUpdate?.();
        onReconciled?.();
    };
}
