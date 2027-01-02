import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import { component, html } from '@cossackframework/renderer';
import { Component, Page } from '../src/shared/decorators';
import { Cossack } from '../src/shared/cossack';

const unavailable = (message: string) => expect.objectContaining({ code: 'COSSACK_BROADCAST_UNAVAILABLE', message: expect.stringContaining(message) });

function renderChild(Parent: new () => Cossack): { page: Cossack; child: Cossack } {
    const page = new Parent();
    void page.bootstrap({ context: { req: { param: () => ({}), path: '/', url: 'http://localhost/' }, get: () => undefined } as any, skipInit: true, skipGet: true } as any);
    page._render();
    return { page, child: [...page.activeComponents.values()][0]! };
}

it.each([['a page without a transport', undefined], ['an http page', 'http' as const]])('throws on %s', (_name, transport) => {
    @Page(transport ? { transport } : {})
    class Tasks extends Cossack {}
    expect(() => new Tasks().broadcastEvent('tasks:changed')).toThrow(unavailable(
        "broadcastEvent('tasks:changed') in Tasks reaches no browser, because Tasks has no realtime transport. Write @Page({ transport: 'websocket' }) or @Page({ transport: 'sse' }) on Tasks"));
});

it.each(['websocket', 'sse'] as const)('sends nothing while a %s page renders, because no browser is connected', transport => {
    @Page({ transport })
    class Tasks extends Cossack {}
    expect(() => new Tasks().broadcastEvent('tasks:changed')).not.toThrow();
});

it('a child component uses the connection of its page', () => {
    @Component() class Row extends Cossack { render() { return html`row`; } }
    @Page({ transport: 'websocket' }) class Live extends Cossack { render() { return html`${component(Row, {})}`; } }
    @Page() class Plain extends Cossack { render() { return html`${component(Row, {})}`; } }

    const { page, child } = renderChild(Live);
    const broadcastEvent = vi.fn();
    (page as any)._runtime = { broadcastEvent };
    child.broadcastEvent('row:changed', 1);
    expect(broadcastEvent).toHaveBeenCalledWith('row:changed', [1]);

    (page as any)._runtime = undefined;
    page.__cossack_httpCall = true;
    expect(() => child.broadcastEvent('row:changed')).toThrow(unavailable('Remove the transport of Row, so that it uses the connection of Live.'));
    expect(() => renderChild(Plain).child.broadcastEvent('row:changed')).toThrow(unavailable('because Plain has no realtime transport'));
});
