import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { Cossack, Page, Server, State } from '@cossackframework/core';
import { __parseWire, __stringifyWire, readRpcStream } from '@cossackframework/core/internal';
import { component, html } from '@cossackframework/renderer';
import { describeProps } from '../../core/src/shared/child-target';
import { componentKind } from '../../core/src/shared/component-kind';
import { computeRouteIds } from '../src/route-ids';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [async (c: any, next: () => Promise<void>) => {
    const id = c.req.header('x-user');
    if (id) c.set('user', { id });
    await next();
}] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

class Rename extends Cossack {
    @State({ locked: true }) target = 0;
    @Server() pick(id: number) { this.target = id; }
    @Server() rename() { return `renamed ${this.target}`; }
    render() { return html`<i>${this.target}</i>`; }
}
@Page({ transport: 'http' })
class OrderPage extends Cossack {
    @State({ locked: true }) orderId = 0;
    @State({ locked: true }) seenAt: Date | undefined = undefined;
    @State() note = '';
    async init() { this.orderId = Number(this.c.req.param('id')); }
    @Server() pay() { return `paid ${this.orderId}`; }
    @Server() see() { this.seenAt = new Date(5); return this.orderId; }
    @Server() write() { this.note = 'x'; }
    @Server() async *work() { yield 1; this.orderId = 99; yield 2; }
    render() { return html`${this.orderId}${component(Rename, {})}`; }
}
@Page({ transport: 'sse' })
class RoomPage extends Cossack {
    @State({ locked: true }) owner = 'ann';
    @Server() who() { return this.owner; }
    render() { return html`room`; }
}
class Shell extends Cossack {
    @State({ locked: true }) team = 0;
    async init() { this.team = 3; }
    @Server() readTeam() { return this.team; }
    render() { return html`${this.children}`; }
}

const paths = { order: '/src/pages/orders/[id]/index.ts', room: '/src/pages/room/index.ts', shell: '/src/pages/layout.ts' };
registry.pages[paths.order] = { default: OrderPage };
registry.pages[paths.room] = { default: RoomPage };
registry.layouts[paths.shell] = { default: Shell };
const routeIds = computeRouteIds([paths.order, paths.room], [paths.shell]).routePathToIdMap;
const { createApp } = await import('../src/router');
const app = createApp();
const env = { APP_SECRET: 'a-secret-for-the-tests' };

const open = async (url: string, user?: string, bindings: object = env) => {
    const response = await app.request(url, { headers: { accept: 'text/html', ...(user ? { 'x-user': user } : {}) } }, bindings as any);
    const text = await response.text();
    const found = text.match(/id="cossack-state"[^>]*>(.*?)<\/script>/s);
    return { status: response.status, state: found && __parseWire(found[1]!) as any };
};
const call = async (action: string, state: Record<string, unknown>, { id = '7', user, path = paths.order, payload = [], targetPath }: {
    id?: string; user?: string; path?: string; payload?: unknown[]; targetPath?: any[];
} = {}) => {
    const response = await app.request('/crpc', {
        method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) },
        body: __stringifyWire({ componentRouteId: routeIds.get(path), ...(path === paths.shell ? { pageRouteId: routeIds.get(paths.order) } : {}), scopeKey: user ? `user:${user}` : 'user:anonymous', action, state, payload, pageParams: path === paths.room ? {} : { id },
            ...(targetPath ? { target: targetPath.at(-1).id, targetPath } : {}) }),
    }, env as any);
    return response;
};
const body = async (response: Response) => ({ status: response.status, data: __parseWire(await response.text()) as any });
const sealedOf = ({ state }: { state: any }) => ({ _cossack_sealed: { values: { orderId: state.public.orderId, seenAt: undefined }, seal: state.seal } });

describe('locked state', () => {
    it('gives a method the value that the server set', async () => {
        const page = await open('/orders/7');
        expect(page.state.public.orderId).toBe(7);
        expect(await body(await call('pay', { note: '', ...sealedOf(page) }))).toEqual({ status: 200, data: { _cossack_return: 'paid 7' } });
    });

    it('ignores the value of a field outside the seal', async () => {
        const page = await open('/orders/7');
        expect((await body(await call('pay', { orderId: 8 }))).data._cossack_return).toBe('paid 0');
        expect((await body(await call('pay', { note: '', orderId: 8, ...sealedOf(page) }))).data).toEqual({ _cossack_return: 'paid 7' });
    });

    it.each([
        ['a changed value', (sealed: any) => ({ ...sealed, values: { ...sealed.values, orderId: 8 } }), {}],
        ['a missing value', (sealed: any) => ({ ...sealed, values: {} }), {}],
        ['a field that is not locked', (sealed: any) => ({ ...sealed, values: { ...sealed.values, note: 'x' } }), {}],
        ['a wrong signature', (sealed: any) => ({ ...sealed, seal: `${sealed.seal.slice(0, -2)}AA` }), {}],
        ['no signature', ({ values }: any) => ({ values }), {}],
        ['null', () => null, {}],
        ['the values of another page', (sealed: any) => sealed, { id: '8' }],
        ['the values of another user', (sealed: any) => sealed, { user: 'bob' }],
    ])('refuses %s', async (_, change, options) => {
        const { _cossack_sealed } = sealedOf(await open('/orders/7', 'ann'));
        const { status, data } = await body(await call('pay', { _cossack_sealed: change(_cossack_sealed) }, { user: 'ann', ...options }));
        expect({ status, code: data.code }).toEqual({ status: 400, code: 'COSSACK_STATE_LOCKED' });
    });

    it('signs the values again only when a method changes one', async () => {
        const page = await open('/orders/7');
        expect((await body(await call('write', { note: '', ...sealedOf(page) }))).data).toEqual({ note: 'x' });
        const { data } = await body(await call('see', { note: '', ...sealedOf(page) }));
        expect(data).toEqual({ _cossack_return: 7, _cossack_sealed: { values: { orderId: 7, seenAt: new Date(5) }, seal: expect.any(String) } });
        expect((await body(await call('pay', { note: '', ...data }))).data).toEqual({ _cossack_return: 'paid 7' });
    });

    it('signs the values that a stream changes', async () => {
        const page = await open('/orders/7');
        const states: any[] = [];
        for await (const frame of readRpcStream(await call('work', { note: '', ...sealedOf(page) }))) states.push(frame.type === 'error' ? frame.message : frame.state);
        expect(states[0]).toEqual({});
        expect(states[1]._cossack_sealed.values.orderId).toBe(99);
        expect((await body(await call('pay', { note: '', ...states[1] }))).data).toEqual({ _cossack_return: 'paid 99' });
    });

    it('keeps the value of a component', async () => {
        const page = await open('/orders/7');
        const targetPath = [{ state: sealedOf(page) }, { id: 'root-0', kind: componentKind(Rename), props: describeProps({}) }];
        const picked = await body(await call('pick', {}, { targetPath, payload: [4] }));
        expect(picked.data._cossack_sealed.values).toEqual({ target: 4 });
        expect((await body(await call('rename', picked.data, { targetPath }))).data).toEqual({ _cossack_return: 'renamed 4' });
        picked.data._cossack_sealed.values.target = 5;
        expect((await call('rename', picked.data, { targetPath })).status).toBe(400);
    });

    it('accepts the values of a layout on each page', async () => {
        const { state } = await open('/orders/7');
        const layout = state._layout_stack[0].state;
        const sent = { _cossack_sealed: { values: { team: 3 }, seal: layout.seal } };
        for (const id of ['7', '8']) expect((await body(await call('readTeam', sent, { path: paths.shell, id }))).data).toEqual({ _cossack_return: 3 });
    });

    it('uses the value of the server on an SSE page', async () => {
        const page = await open('/room');
        expect(page.state.seal).toBeUndefined();
        expect((await body(await call('who', { owner: 'bob' }, { path: paths.room }))).data).toMatchObject({ _cossack_return: 'ann' });
    });

    it('needs a secret', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect((await open('/orders/7', undefined, {})).status).toBe(500);
        expect(log.mock.calls.flat().map(value => value instanceof Error ? value.message : JSON.stringify(value)).join()).toContain('APP_SECRET');
        log.mockRestore();
    });
});
