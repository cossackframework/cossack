// @vitest-environment jsdom
import 'reflect-metadata';
import { afterEach, expect, it, vi } from 'vitest';
import { Server, Service, State } from '../src/shared/decorators';
import { bootstrapService, proxyServiceMethods, registerServiceState } from '../src/shared/service-bootstrap';

@Service({ scope: 'transient' })
class Cart {
    @State() count = 0;
    @Server() async add(_by: number): Promise<unknown> { return undefined; }
}

function setup(reply: () => Response) {
    const service: any = new Cart();
    bootstrapService(service);
    const container = new Map<string, unknown>([['note', 'mine']]);
    const component: any = {
        _id: 'page', constructor: class Page {}, loading: {}, isServer: false, isBootstrapping: false, note: 'mine',
        _stateContainer: { setPublic: (key: string, value: unknown) => { container.set(key, value); } },
        getPublicState: () => Object.fromEntries(container), getInitialStateFromWindow: () => ({ componentRouteId: 'route' }),
        getProperty: (key: string) => component[key], setProperty: (key: string, value: unknown) => { component[key] = value; },
        requestUpdate() {}, hasMethod: () => false, getMethod() {}, consume() {},
    };
    registerServiceState(component, service);
    const fetch = vi.fn(async (_url: string, _init: any) => reply());
    if (!('FileList' in globalThis)) vi.stubGlobal('FileList', class {});
    vi.stubGlobal('fetch', fetch);
    proxyServiceMethods(component, service);
    return { service, component, container, fetch };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete (globalThis as any).__cossack_invalidatePageCache; });

it('rejects a failed call of a constructor-injected service', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { service, component } = setup(() => json({ error: 'Denied', code: 'COSSACK_FORBIDDEN' }, 403));
    await expect(service.add(1)).rejects.toMatchObject({ code: 'COSSACK_FORBIDDEN', status: 403 });
    expect(component.loading).toEqual({});
});

it('keeps the component state in step with the service, both ways', async () => {
    const invalidate = vi.fn();
    (globalThis as any).__cossack_invalidatePageCache = invalidate;
    const { service, container, fetch } = setup(() => json({ count: 5, note: 'mine', _cossack_return: 'ok' }));
    service.count = 2; // a client method of the service
    expect(await service.add(3)).toBe('ok');
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({ action: 'add', payload: [3], state: { count: 2 } });
    expect(service.count).toBe(5);
    expect(container.get('count')).toBe(5);
    expect(service.note).toBeUndefined();
    expect(invalidate).toHaveBeenCalledOnce();
});
