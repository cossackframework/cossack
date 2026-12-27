import { describe, expect, it } from 'vitest';
import { createStateChanges, snapshotRpcValue, snapshotStateRecord } from '../src/shared/rpc-stream';
import { parseWire, stringifyWire } from '../src/shared/wire';

const roundTrip = (value: unknown) => parseWire(JSON.stringify(snapshotRpcValue(value)));

describe('values that JSON cannot hold', () => {
    it('restores dates, maps, sets and bigints at any depth', () => {
        const value = {
            when: new Date('2026-01-02T03:04:05.678Z'),
            byId: new Map<unknown, unknown>([[1, { seen: new Set(['a', new Date(0)]) }], ['two', 2n]]),
            total: 12345678901234567890n,
            plain: [{ text: 'x' }, null],
        };
        expect(roundTrip(value)).toEqual(value);
        expect(parseWire(stringifyWire(value))).toEqual(value);
    });

    it('writes plain data and values with toJSON as JSON.stringify does', () => {
        const nested = Object.assign(Object.create(null), { list: [undefined, null, NaN, 'x'], none: undefined });
        for (const value of [nested, { url: new URL('https://a.test/') }, { a: { toJSON: () => ({ b: 1 }) } }, Object.assign([1], { toJSON: () => 'x' })]) {
            expect(stringifyWire(value)).toBe(JSON.stringify(value));
        }
        expect(stringifyWire({ a: { toJSON: () => ({ n: 2n }) } })).toBe('{"a":{"n":{"$cossack":"bigint","value":"2"}}}');
        const loop: Record<string, unknown> = {}; loop.self = loop;
        expect(() => stringifyWire(loop)).toThrow(/circular/i);
    });

    it('rejects a field named like the marker, so data cannot pose as another type', () => {
        expect(() => snapshotRpcValue({ row: { $cossack: 'date', value: 'x' } })).toThrow(/row \(reserved field '\$cossack'\)/);
    });

    it.each([
        '{"$cossack":"date","value":"nope"}', '{"$cossack":"map","value":[[1]]}', '{"$cossack":"set","value":{}}',
        '{"$cossack":"bigint","value":"1n"}', '{"$cossack":"number","value":"NaN"}', '{"$cossack":"constructor"}',
    ])('rejects the malformed value %s', text => {
        expect(() => parseWire(text)).toThrow(expect.objectContaining({ code: 'COSSACK_RPC_REQUEST_INVALID' }));
    });

    it('keeps an own __proto__ key as data', () => {
        const value = parseWire('{"__proto__":{"when":{"$cossack":"date","value":"2026-01-01T00:00:00.000Z"}}}');
        expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
        expect(Object.getOwnPropertyDescriptor(value, '__proto__')!.value.when).toBeInstanceOf(Date);
    });
});

describe('createStateChanges', () => {
    it('returns only fields that differ from the sent state, then only fields that differ from the last result', () => {
        const rows = [{ id: 1 }];
        const changes = createStateChanges({ rows, name: 'a', when: new Date(0) });
        expect(changes({ rows, name: 'a', when: new Date(0) })).toEqual({});
        rows.push({ id: 2 });
        expect(changes({ rows, name: 'a', when: new Date(0) })).toEqual({ rows: [{ id: 1 }, { id: 2 }] });
        expect(changes({ rows, name: 'b', when: new Date(0) })).toEqual({ name: 'b' });
    });

    it('reports a cleared field once, and a field that was not sent', () => {
        const changes = createStateChanges({ error: 'bad' });
        const first = changes({ error: undefined, extra: null });
        expect(parseWire(JSON.stringify(first))).toEqual({ error: undefined, extra: null });
        expect(Object.keys(parseWire(JSON.stringify(first)))).toEqual(['error', 'extra']);
        expect(changes({ error: undefined, extra: null })).toEqual({});
    });

    it('does not run toJSON again when its result is encoded', () => {
        let calls = 0;
        const result = createStateChanges()({ row: { toJSON() { calls++; return { id: 1 }; } } });
        expect(snapshotStateRecord(result)).toBe(result);
        expect(calls).toBe(1);
    });
});
