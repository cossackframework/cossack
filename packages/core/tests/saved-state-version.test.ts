// @vitest-environment node
import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Cossack } from '../src/shared/cossack';
import { CossackDurableObject } from '../src/shared/CossackDurableObject';
import { Page, State, type PageOptions } from '../src/shared/decorators';
vi.mock('../src/shared/environment', () => ({ isServer: true }));

const PATH = '/src/pages/live/index.ts';
beforeEach(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
});
afterEach(() => { vi.unstubAllGlobals(); });

function live(options: Partial<PageOptions>) {
    @Page({ transport: 'durable-object', stateful: true, ...options })
    class Live extends Cossack {
        @State() count = 0;
        @State() title = 'new field';
        async init() { this.count = 500; }
    }
    return Live;
}

function objectOf(Component: new () => Cossack, saved: Record<string, unknown>) {
    const values = new Map<string, unknown>(Object.entries({ stateful: true, componentPath: PATH, url: '/live', params: {}, ...saved }));
    const storage = {
        get: async (key: string | string[]) => Array.isArray(key) ? new Map(key.map(item => [item, values.get(item)])) : values.get(key),
        put: vi.fn(async (entries: Record<string, unknown>) => { for (const [key, value] of Object.entries(entries)) values.set(key, value); }),
        delete: async (keys: string[]) => { for (const key of keys) values.delete(key); },
    };
    class Fixture extends CossackDurableObject { async getComponentRegistry() { return new Map([[PATH, Component]]); } }
    const object = new Fixture({ storage, setWebSocketAutoResponse() {}, getWebSockets: () => [] } as unknown as DurableObjectState, {});
    const read = async () => (await (await object.handleStateRequest(new Request('https://fixture.test/state'))).json() as { public: Record<string, unknown> }).public;
    return { read, values, storage };
}

it('restores state that an earlier release saved, and gives a new field its default', async () => {
    const { read, storage } = objectOf(live({}), { componentState: { public: { count: 37, removed: true } } });
    expect(await read()).toMatchObject({ count: 37, title: 'new field' });
    expect(storage.put).not.toHaveBeenCalled();
});

it('gives saved state to migrateState once', async () => {
    const migrateState = vi.fn((state: Record<string, unknown>, version: number) => ({ count: Number(state.total), title: `from ${version}` }));
    const Live = live({ stateVersion: 3, migrateState });
    const first = objectOf(Live, { stateVersion: 2, componentState: { public: { total: '12' }, metadata: { componentId: 'Live' } } });
    expect(await first.read()).toMatchObject({ count: 12, title: 'from 2' });
    expect(first.values.get('stateVersion')).toBe(3);
    expect(first.values.get('componentState')).toEqual({ public: { count: 12, title: 'from 2' }, metadata: { componentId: 'Live' } });
    const again = objectOf(Live, Object.fromEntries(first.values));
    expect(await again.read()).toMatchObject({ count: 12 });
    expect(migrateState).toHaveBeenCalledTimes(1);
});

it.each([['without migrateState', undefined], ['when migrateState returns nothing', () => undefined]])('drops state of another version %s', async (_name, migrateState) => {
    const { read, values } = objectOf(live({ stateVersion: 2, migrateState }), { componentState: { public: { count: 37 } } });
    expect(await read()).toEqual({});
    expect(values.has('stateful')).toBe(false);
    expect(values.has('componentState')).toBe(false);
});

it('keeps saved state when migrateState fails', async () => {
    const saved = { public: { count: 37 } };
    const { read, values } = objectOf(live({ stateVersion: 2, migrateState: () => { throw new Error('broken'); } }), { componentState: saved });
    await expect(read()).rejects.toThrow('broken');
    expect(values.get('componentState')).toEqual(saved);
    expect(values.get('stateful')).toBe(true);
});
