// @vitest-environment node
import 'reflect-metadata';
import { expect, it } from 'vitest';
import { Hono, type Context } from 'hono';
import { component, html } from '@cossackframework/renderer';
import { ClientState, Component, Cossack, State, Task } from '../src';
import { __ServerRenderPass } from '../src/internal';

const context = async () => {
    let current!: Context;
    const app = new Hono().get('/', c => { current = c; return c.text(''); });
    await app.request('/');
    return current;
};

// An accessor turns the instance into a slow object, for each component of a page.
const accessors = (instance: object) => Object.entries(Object.getOwnPropertyDescriptors(instance))
    .filter(([, field]) => field.get).map(([name]) => name);

it('keeps the fields of a component without state as plain fields on the server', async () => {
    let child!: Cossack;
    let cleaned = 0;
    @Component()
    class Label extends Cossack {
        render() { child = this; return html`<b>${this.children}</b>`; }
        onCleanup() { cleaned++; }
    }
    class Parent extends Cossack { render() { return html`${component(Label, {}, 'x')}`; } }
    const parent = new Parent();
    await parent.bootstrap({ context: await context(), skipInit: true });
    expect(parent._render()).toContain('<b>');
    expect(accessors(child)).toEqual([]);
    await parent.destroyAsync();
    expect(cleaned).toBe(1);
});

it('keeps the state of a child as plain fields in a page render, and still sends it', async () => {
    let child!: Counter;
    @Component()
    class Counter extends Cossack {
        @State() count = 1;
        @State() list = { items: ['a'] };
        @ClientState() open = false;
        render() {
            child = this;
            this.count = 5;
            this.list = { items: [...this.list.items, 'b'] };
            return html`<b>${this.count}${this.list.items.join()}${String(this.open)}</b>`;
        }
    }
    class Page extends Cossack {
        @State() title = 'x';
        render() { return html`${component(Counter)}`; }
    }
    const page = new Page();
    await page.bootstrap({ context: await context(), skipInit: true });
    const output = new __ServerRenderPass([page]).run(() => page._render());
    expect(output.replace(/<!--.*?-->/g, '')).toContain('5a,bfalse');
    expect(accessors(child)).toEqual([]);
    expect(accessors(page)).toEqual(['title']);
    expect(child.getPublicState()).toEqual({ count: 5, list: { items: ['a', 'b'] } });
    await page.destroyAsync();
});

it('keeps the accessors of a child that has a server task', async () => {
    let child!: Tracked;
    const runs: boolean[] = [];
    @Component()
    class Tracked extends Cossack {
        @State() count = 1;
        @ClientState() open = false;
        @Task({ track: ['open'] }) follow() { runs.push(this.open); }
        render() { child = this; return html`<b>${this.count}</b>`; }
    }
    class Page extends Cossack { render() { return html`${component(Tracked)}`; } }
    const page = new Page();
    await page.bootstrap({ context: await context(), skipInit: true });
    new __ServerRenderPass([page]).run(() => page._render());
    expect(accessors(child)).toEqual(expect.arrayContaining(['count', 'open']));
    child.open = true;
    child.count = 2;
    await new Promise(resolve => setTimeout(resolve));
    expect(runs).toEqual([true]);
    await page.destroyAsync();
});

it('waits for the cleanup of a child, and reports its error', async () => {
    const events: string[] = [];
    @Component()
    class Slow extends Cossack {
        async onCleanup() { await new Promise(resolve => setTimeout(resolve)); events.push('slow'); }
        render() { return html`<i></i>`; }
    }
    @Component()
    class Quick extends Cossack {
        onCleanup() { events.push('quick'); }
        render() { return html`<i></i>`; }
    }
    @Component()
    class Broken extends Cossack {
        onCleanup() { throw new Error('broken cleanup'); }
        render() { return html`<i></i>`; }
    }
    class Page extends Cossack {
        broken = false;
        render() { return html`${component(Slow)}${component(Quick)}${this.broken ? component(Broken) : ''}`; }
    }
    for (const broken of [false, true]) {
        events.length = 0;
        const page = new Page();
        page.broken = broken;
        await page.bootstrap({ context: await context(), skipInit: true });
        page._render();
        const result = await page.destroyAsync().then(() => undefined, error => error);
        expect(events).toEqual(['quick', 'slow']);
        if (broken) expect(result.errors[0].errors[0].message).toBe('broken cleanup');
        else expect(result).toBeUndefined();
    }
});
