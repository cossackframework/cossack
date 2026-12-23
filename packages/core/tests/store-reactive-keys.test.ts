import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { State, ClientState, Store, ClientStore } from '../src/shared/decorators';
import { sanitizeClientState } from '../src/shared/method-proxy';

function readAllReactiveKeys(constructor: any): Set<string> {
    const keys = new Set<string>();
    for (const k of Object.keys(Reflect.getMetadata('cossack:state', constructor) || {})) keys.add(k);
    for (const k of Object.keys(Reflect.getMetadata('cossack:store', constructor) || {})) keys.add(k);
    for (const k of (Reflect.getMetadata('cossack:client-state', constructor) || [])) keys.add(k);
    for (const k of (Reflect.getMetadata('cossack:client-store', constructor) || [])) keys.add(k);
    return keys;
}

class FullComponent {
    @State() publicState = '';
    @ClientState() clientState = '';
    @Store() publicStore = { x: '' };
    @ClientStore() clientStore = { y: '' };
}

describe('reactive state keys: all four sources merged', () => {
    it('includes @State, @Store, @ClientState, and @ClientStore keys', () => {
        const keys = readAllReactiveKeys(FullComponent);
        expect(keys.has('publicState')).toBe(true);
        expect(keys.has('clientState')).toBe(true);
        expect(keys.has('publicStore')).toBe(true);
        expect(keys.has('clientStore')).toBe(true);
        expect(keys.size).toBe(4);
    });

    it('excludes keys not declared as reactive', () => {
        class Comp {
            @State() a = '';
            b = '';
        }
        const keys = readAllReactiveKeys(Comp);
        expect(keys.has('a')).toBe(true);
        expect(keys.has('b')).toBe(false);
    });
});

describe('sanitizeClientState: @Store keys are accepted, @ClientStore rejected', () => {
    it('keeps @Store keys and strips @ClientStore/@ClientState keys', () => {
        const inbound = {
            publicState: 'a',
            publicStore: { x: 'b' },
            clientState: 'c',
            clientStore: { y: 'd' },
            prototype: { evil: true },
            constructor: { evil: true },
        };
        const clean = sanitizeClientState(FullComponent, inbound) as Record<string, unknown>;
        expect(clean.publicState).toBe('a');
        expect(clean.publicStore).toEqual({ x: 'b' });
        expect(clean.clientState).toBeUndefined();
        expect(clean.clientStore).toBeUndefined();
        const ownKeys = Object.keys(clean);
        expect(ownKeys).not.toContain('prototype');
        expect(ownKeys).not.toContain('constructor');
        expect(ownKeys).toEqual(['publicState', 'publicStore']);
        expect((clean as any).evil).toBeUndefined();
    });

    it('rejects unknown keys even when present in inbound state', () => {
        const inbound = { publicState: 'a', unknownKey: 'x' };
        const clean = sanitizeClientState(FullComponent, inbound) as Record<string, unknown>;
        expect(clean.publicState).toBe('a');
        expect(clean.unknownKey).toBeUndefined();
    });
});
