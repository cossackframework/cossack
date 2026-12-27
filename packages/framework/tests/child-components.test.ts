import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientState, Cossack, Page, Server, State } from '@cossackframework/core';
import { component, html } from '@cossackframework/renderer';
import { describeProps } from '../../core/src/shared/child-target';
import { componentKind } from '../../core/src/shared/component-kind';
import { computeRouteIds } from '../src/route-ids';

const { registry } = vi.hoisted(() => ({ registry: { pages: {} as Record<string, any>, layouts: {} as Record<string, any>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: registry }));
vi.mock('virtual:cossack-middlewares', () => ({ default: [] }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: {} }));

interface Order { id: number; name: string }
const loads: string[] = [];

class Note extends Cossack {
    declare props: { text: string };
    @State() saved = false;
    @Server() save() { this.saved = true; return this.props.text; }
    render() { return html`<i>${this.props.text}</i>`; }
}
class Row extends Cossack {
    static readonly __cossackResourceFields = ['detail'];
    declare props: { order: Order; selected?: boolean; onPick?: () => void };
    @State() quantity = 1;
    get detail() { return this.__serverResource('detail', () => this.load(), { initial: 'empty' })!; }
    @Server() load() { loads.push(this.props.order.name); return `detail of ${this.props.order.name}`; }
    @Server() add() { return { order: this.props.order.id, quantity: ++this.quantity }; }
    render() { return html`<li>${this.detail}${component(Note, { text: `note ${this.props.order.id}` })}</li>`; }
}
@Page({ transport: 'http' })
class Orders extends Cossack {
    @State() orders: Order[] = [];
    @ClientState() selected = 0;
    async init() { this.orders = [1, 2, 3].map(id => ({ id, name: `order ${id}` })); }
    render() {
        return html`<ul>${this.orders.map(order => component(Row, { order, selected: order.id === this.selected, onPick: () => {} }))}</ul>`;
    }
}
@Page({ transport: 'http' })
class Loaded extends Cossack {
    static readonly __cossackResourceFields = ['orders'];
    get orders() { return this.__serverResource('orders', () => this.read(), { initial: [] as Order[] })!; }
    @Server() read() { return [{ id: 7, name: 'order 7' }, { id: 8, name: 'order 8' }]; }
    render() { return html`<ul>${this.orders.map(order => component(Row, { order }))}</ul>`; }
}
let reads = 0;
class Plain extends Cossack {
    declare props: { site: unknown };
    render() { return html`<i>plain</i>`; }
}
@Page({ transport: 'http' })
class Shared extends Cossack {
    render() { return html`${component(Plain, { site: { toJSON() { reads++; return 1; }, get name() { reads++; return 'site'; } } })}`; }
}
class Shell extends Cossack {
    @State() label = '';
    async init() { this.label = 'shell'; }
    render() { return html`${this.label ? component(Note, { text: this.label }) : ''}${this.children}`; }
}

const paths = { orders: '/src/pages/orders/index.ts', loaded: '/src/pages/loaded/index.ts', shared: '/src/pages/shared/index.ts', shell: '/src/pages/layout.ts' };
registry.pages[paths.orders] = { default: Orders };
registry.pages[paths.loaded] = { default: Loaded };
registry.pages[paths.shared] = { default: Shared };
registry.layouts[paths.shell] = { default: Shell };
const routeIds = computeRouteIds([paths.orders, paths.loaded, paths.shared], [paths.shell]).routePathToIdMap;
const { createApp } = await import('../src/router');
const app = createApp();
const call = async (path: string, action: string, targetPath: any[], state = {}, extra = {}) => {
    const response = await app.request('/crpc', { method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
        body: JSON.stringify({ componentRouteId: routeIds.get(path), scopeKey: 'user:anonymous', action, state, payload: [],
            target: targetPath.at(-1).id, targetPath, ...extra }) }, {} as any);
    return { status: response.status, body: await response.json() as any };
};
const step = (type: Function, id: string, props: object) => ({ id, kind: componentKind(type), props: describeProps(props) });
const order = (id: number): Order => ({ id, name: `order ${id}` });
const pageState = async (path: string) => {
    const text = await (await app.request(path, { headers: { accept: 'text/html' } }, {} as any)).text();
    return { text, state: JSON.parse(text.match(/id="cossack-state"[^>]*>(.*?)<\/script>/s)![1]!) };
};
afterEach(() => { loads.length = 0; vi.restoreAllMocks(); });

describe('calls to components that the page renders from its data', () => {
    const orders = [order(1), order(2), order(3)];

    it('runs the method of a row that init() loaded', async () => {
        const { status, body } = await call(paths.orders, 'add', [{ state: { orders } }, step(Row, 'root:1', { order: order(2), selected: false })], { quantity: 4 });
        expect({ status, body }).toMatchObject({ status: 200, body: { _cossack_return: { order: 2, quantity: 5 }, quantity: 5 } });
    });

    it('follows the row and not its position after the browser removed and sorted rows', async () => {
        const { body } = await call(paths.orders, 'add', [{ state: { orders: [order(3), order(2)] } }, step(Row, 'root:1', { order: order(2), selected: true })]);
        expect(body._cossack_return.order).toBe(2);
        const moved = await call(paths.orders, 'add', [{ state: { orders: [order(3), order(2)] } }, step(Row, 'root:2', { order: order(3), selected: false })]);
        expect(moved.body._cossack_return.order).toBe(3);
    });

    it('refuses a row that the page no longer renders', async () => {
        const { status, body } = await call(paths.orders, 'add', [{ state: { orders: [order(1), order(3)] } }, step(Row, 'root:1', { order: order(2), selected: false })]);
        expect({ status, code: body.code }).toEqual({ status: 404, code: 'COSSACK_RPC_NOT_FOUND' });
    });

    it('reaches a component inside a row', async () => {
        const { body } = await call(paths.orders, 'save', [{ state: { orders } }, { ...step(Row, 'root:2', { order: order(3), selected: false }), state: { quantity: 1 } },
            step(Note, 'root:2:0', { text: 'note 3' })]);
        expect(body).toMatchObject({ _cossack_return: 'note 3', saved: true });
    });

    it('loads the server$ data of the page to find the row', async () => {
        const { status, body } = await call(paths.loaded, 'add', [{ state: {} }, step(Row, 'root:1', { order: order(8) })]);
        expect({ status, order: body._cossack_return?.order }).toEqual({ status: 200, order: 8 });
    });

    it('reaches a component of a layout', async () => {
        const { status, body } = await call(paths.shell, 'save', [{ state: { label: 'shell' } }, step(Note, 'root:0', { text: 'shell' })], {}, { pageRouteId: routeIds.get(paths.orders) });
        expect({ status, value: body._cossack_return }).toEqual({ status: 200, value: 'shell' });
    });

    it.each([[[{}]], [[{}, { id: 'root:0' }]], [[{ state: 'x' }, { id: 'root:0', kind: 'k', props: {} }]], ['x']])('rejects the malformed path %j', async targetPath => {
        const response = await app.request('/crpc', { method: 'POST', headers: { origin: 'http://localhost', 'Content-Type': 'application/json' },
            body: JSON.stringify({ componentRouteId: routeIds.get(paths.orders), action: 'add', state: {}, payload: [], target: 'root:0', targetPath }) }, {} as any);
        expect(response.status).toBe(400);
    });
});

describe('server$ fields of child components', () => {
    it('renders the data into the HTML, loads it once and gives it to the browser', async () => {
        const { text, state } = await pageState('/orders');
        for (const id of [1, 2, 3]) expect(text).toContain(`detail of order ${id}`);
        expect(text).not.toContain('empty');
        expect(loads.sort()).toEqual(['order 1', 'order 2', 'order 3']);
        expect(Object.keys(state.children)).toEqual(['root:0', 'root:1', 'root:2']);
        expect(state.children['root:1'].serverResources.detail.value).toBe('detail of order 2');
        expect(state.children['root:1'].public).toEqual({});
    });

    it('waits for children that appear after the data of the page', async () => {
        const { text } = await pageState('/loaded');
        expect(text).toContain('detail of order 7');
        expect(loads.sort()).toEqual(['order 7', 'order 8']);
    });

    it('shows the error page when a child cannot load', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Row.prototype, 'load').mockImplementation(() => { throw new Error('down'); });
        expect((await app.request('/orders', { headers: { accept: 'text/html' } }, {} as any)).status).toBe(500);
    });
});

it('does not read the props of a component without server$ data', async () => {
    expect((await pageState('/shared')).text).toContain('plain');
    expect(reads).toBe(0);
});
