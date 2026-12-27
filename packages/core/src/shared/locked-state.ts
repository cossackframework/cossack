import { componentKind } from './component-kind';
import { constantTimeEqual, signText } from './crypto';
import { collectReactiveMetadata } from './reactive-metadata';
import { RpcError } from './rpc-error';
import { parseWire, stringifyWire, WIRE_UNDEFINED } from './wire';

/** Locked values with the signature of the server. A call sends them back without changes. */
export interface SealedState {
    values: Record<string, unknown>;
    seal: string;
}

export interface SealContext {
    secret: string | undefined;
    userId: unknown;
    /** Route params of a page. A layout keeps its state on other pages, so it has none. */
    params?: Record<string, string>;
}

export const SEALED_STATE_KEY = '_cossack_sealed';
const held = new WeakMap<object, SealedState>();

export function lockedStateKeys(target: object): ReadonlySet<string> {
    return collectReactiveMetadata((target as { constructor?: unknown }).constructor).locked;
}

const detached = (values: Record<string, unknown>): Record<string, unknown> => parseWire(stringifyWire(values));

/** JSON leaves out an undefined value, so a missing field means `undefined`. */
export function lockedValues(target: object, values: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries([...lockedStateKeys(target)].sort().map(key => [key, values[key]]));
}

export function holdSealedState(target: object, sealed: SealedState | undefined): void {
    if (sealed) held.set(target, { seal: sealed.seal, values: detached(sealed.values) });
}

export function heldSealedState(target: object): SealedState | undefined {
    return held.get(target);
}

async function sign(target: object, values: Record<string, unknown>, context: SealContext): Promise<string> {
    if (!context.secret) {
        throw new Error(`[Cossack] ${target.constructor.name} has locked state, which needs a signing secret. Set APP_SECRET (min 16 chars).`);
    }
    const fields = Object.entries(lockedValues(target, values)).map(([key, value]) => [key, value === undefined ? WIRE_UNDEFINED : value]);
    const params = context.params && Object.entries(context.params).sort(([a], [b]) => a < b ? -1 : 1);
    return signText(stringifyWire(['cossack.locked.v1', componentKind(target.constructor), String(context.userId ?? ''), params ?? null, fields]), context.secret);
}

export async function sealState(target: object, state: Record<string, unknown>, context: SealContext): Promise<SealedState | undefined> {
    if (!lockedStateKeys(target).size) return undefined;
    // Sign the values as the browser returns them, after `toJSON()`.
    const values = detached(lockedValues(target, state));
    return { values: lockedValues(target, values), seal: await sign(target, values, context) };
}

/** Returns the locked values of a call. Without a seal, the fields keep their initial values. */
export async function openSealedState(target: object, state: Record<string, unknown> | undefined, context: SealContext): Promise<Record<string, unknown>> {
    const sealed = state?.[SEALED_STATE_KEY] as SealedState | undefined;
    if (sealed === undefined || !lockedStateKeys(target).size) return {};
    const { values, seal } = sealed ?? {};
    if (typeof seal === 'string' && values && typeof values === 'object' &&
        Object.keys(values).every(key => lockedStateKeys(target).has(key)) &&
        constantTimeEqual(seal, await sign(target, values, context))) return lockedValues(target, values);
    throw new RpcError('COSSACK_STATE_LOCKED',
        'The locked state of this call was changed, or it belongs to another user or page. Reload the page.');
}

export function assertNoLockedState(service: object): void {
    const [field] = lockedStateKeys(service);
    if (field) throw new Error(`[Cossack] Locked state works only in components, not in a service: ${service.constructor.name}.${field}. Read the value from the database, or keep it in a component.`);
}
