import { RpcError } from './rpc-error';

/** JSON has no form for these values, so they travel as `{ "$cossack": kind, "value": ... }`. */
export const WIRE_TAG = '$cossack';
const MAX_DEPTH = 512;

type WireKind = 'date' | 'map' | 'set' | 'bigint' | 'undefined';
export type WireValue = { [WIRE_TAG]: WireKind; value?: unknown };

const tagged = (kind: WireKind, value?: unknown): WireValue => ({ [WIRE_TAG]: kind, ...(value === undefined ? {} : { value }) });
export const WIRE_UNDEFINED: WireValue = Object.freeze(tagged('undefined'));

/** JSON turns an `undefined` argument into `null`, which `.optional()` refuses. */
export const keepAbsentArguments = (args: readonly unknown[], encoded: unknown[]): unknown[] =>
    encoded.map((value, index) => args[index] === undefined ? WIRE_UNDEFINED : value);

/** `convert` runs on the content of a Map or Set. Returns `undefined` for a value that is plain JSON or not supported. */
export function toWireValue(value: unknown, convert: (value: unknown, path: string) => unknown = content => content): WireValue | undefined {
    if (typeof value === 'bigint') return tagged('bigint', String(value));
    if (value instanceof Date) return Number.isFinite(Date.prototype.getTime.call(value)) ? tagged('date', Date.prototype.toISOString.call(value)) : undefined;
    if (value instanceof Map) return tagged('map', [...value].map(([key, item], index) => [convert(key, `[key ${index}]`), convert(item, `[value ${index}]`)]));
    if (value instanceof Set) return tagged('set', [...value].map((item, index) => convert(item, `[${index}]`)));
    return undefined;
}

/** False for anything that a plain `JSON.stringify` could write in another way. */
function isPlainJson(value: unknown, depth = 0): boolean {
    if (typeof value !== 'object' || value === null) return typeof value !== 'bigint' && typeof value !== 'function';
    if (depth > 64) return false;
    if (Array.isArray(value)) {
        for (const item of value) if (!isPlainJson(item, depth + 1)) return false;
        return !('toJSON' in value);
    }
    const prototype = Object.getPrototypeOf(value);
    if ((prototype !== Object.prototype && prototype !== null) || 'toJSON' in value) return false;
    for (const key of Object.keys(value)) if (!isPlainJson((value as Record<string, unknown>)[key], depth + 1)) return false;
    return true;
}

export function stringifyWire(value: unknown): string {
    // A replacer makes JSON.stringify several times slower.
    if (isPlainJson(value)) return JSON.stringify(value);
    return JSON.stringify(value, function (this: any, key: string, item: unknown) {
        return toWireValue(this[key]) ?? item;
    });
}

function restoreTag(kind: unknown, value: unknown): unknown {
    if (kind === 'undefined') return undefined;
    if (kind === 'date' && typeof value === 'string') {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) return date;
    }
    if (kind === 'bigint' && typeof value === 'string' && /^-?\d{1,4096}$/.test(value)) return BigInt(value);
    if (kind === 'set' && Array.isArray(value)) return new Set(value);
    if (kind === 'map' && Array.isArray(value) && value.every(entry => Array.isArray(entry) && entry.length === 2)) return new Map(value);
    throw new RpcError('COSSACK_RPC_REQUEST_INVALID', 'Malformed value in RPC data.');
}

/** Changes the parsed JSON in place. */
export function restoreWire(value: unknown, depth = 0): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (depth > MAX_DEPTH) throw new RpcError('COSSACK_RPC_REQUEST_INVALID', 'RPC data is nested too deeply.');
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index++) value[index] = restoreWire(value[index], depth + 1);
        return value;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        const item = record[key];
        if (item !== null && typeof item === 'object') {
            Object.defineProperty(record, key, { value: restoreWire(item, depth + 1), writable: true, enumerable: true, configurable: true });
        }
    }
    return Object.hasOwn(record, WIRE_TAG) ? restoreTag(record[WIRE_TAG], record.value) : record;
}

export function parseWire(text: string): any {
    const value: unknown = JSON.parse(text);
    return text.includes(`"${WIRE_TAG}"`) ? restoreWire(value) : value;
}
