import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { __parseWire, __stringifyWire, readRpcStream } from '@cossackframework/core/internal';
import { html } from '@cossackframework/renderer';
import { computeRouteIds } from '../src/route-ids';
import { serializeInitialState } from '../src/root';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, any>, layouts: {}, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

@Page({ transport: 'http' })
class OrdersPage extends Cossack {
    @State() rows = [{ id: 1, at: new Date(0) }];
    @State() error: string | undefined = undefined;
    @State() seen = new Map<number, Date>();
    @Server() clearError() { this.error = undefined; }
    @Server() push() { this.rows.push({ id: 2, at: new Date(1) }); }
    @Server() see(id: number, at: Date) { this.seen = new Map([...this.seen, [id, at]]); return at.getTime(); }
    @Server() age() { return this.rows[0].at.getTime(); }
    @Server() async *work() { yield 1; this.error = 'x'; yield 2; yield 3; }
    render() { return html`orders`; }
}

const path = '/src/pages/orders/index.ts';
registry.pages[path] = { default: OrdersPage };
const componentRouteId = computeRouteIds([path], []).routePathToIdMap.get(path);
const { createApp } = await import('../src/router');
const app = createApp();
const state = () => ({ rows: [{ id: 1, at: new Date(5) }], error: 'bad' as string | undefined, seen: new Map<number, Date>() });
const call = (action: string, payload: unknown[] = [], sent: Record<string, unknown> = state()) => app.request('/crpc', {
    method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: __stringifyWire({ componentRouteId, scopeKey: 'user:anonymous', action, state: sent, payload }),
}, {} as any);
const reply = async (...args: Parameters<typeof call>) => __parseWire(await (await call(...args)).text());

describe('replies carry only the fields that changed', () => {
    it('leaves out state that the method did not change', async () => {
        expect(await reply('age')).toEqual({ _cossack_return: 5 });
    });

    it('sends a field that the method cleared', async () => {
        const data = await reply('clearError');
        expect(data).toEqual({ error: undefined });
        expect(Object.keys(data)).toEqual(['error']);
    });

    it('sends a field that the method changed in place', async () => {
        expect(await reply('push')).toEqual({ rows: [{ id: 1, at: new Date(5) }, { id: 2, at: new Date(1) }] });
    });

    it('gives the method dates and maps, and returns them', async () => {
        expect(await reply('see', [7, new Date(9)])).toEqual({ seen: new Map([[7, new Date(9)]]), _cossack_return: 9 });
    });

    it('sends each stream change once', async () => {
        const states = [];
        for await (const frame of readRpcStream(await call('work'))) states.push(frame.type === 'error' ? frame.message : frame.state);
        expect(states).toEqual([{}, { error: 'x' }, {}, {}]);
    });

    it('rejects a malformed value before the method runs', async () => {
        const response = await app.request('/crpc', {
            method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
            body: JSON.stringify({ componentRouteId, scopeKey: 'user:anonymous', action: 'age', state: { rows: { $cossack: 'map', value: 1 } }, payload: [] }),
        }, {} as any);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ code: 'COSSACK_RPC_REQUEST_INVALID' });
    });
});

it('keeps dates and maps in the state of the first page', () => {
    const script = serializeInitialState({ at: new Date(5), names: new Map([['a', '</script>']]) });
    expect(script).not.toContain('</script>');
    expect(__parseWire(script)).toEqual({ at: new Date(5), names: new Map([['a', '</script>']]) });
});
