// @vitest-environment jsdom
import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { html } from '@cossackframework/renderer';
import { Cossack } from '../src/shared/cossack';
import { Client, Debounce, On, OnEvent, OnDocument, OnWindow, Server, Validate } from '../src/shared/decorators';
import { collectClientMethodMetadata, collectEventHandlers } from '../src/shared/reactive-metadata';
import { getValidationRules } from '../src/shared/validation';

const emptyState = { public: {}, private: {}, metadata: {} } as any;
const calls: string[] = [];

class Base extends Cossack {
    protected override isServer = false;
    @Validate({ rules: { required: true } }) name = '';
    @On('click') baseClick() { calls.push('base-click'); }
    @OnDocument('keydown') baseKey() { calls.push('base-key'); }
    @OnWindow('resize') baseResize() { calls.push('base-resize'); }
    @Debounce(50) baseSearch() { calls.push('base-search'); }
    @OnEvent('saved') baseSaved() {}
    @Client() local() {}
    @Client() moved() {}
    render() { return html`<p></p>`; }
}
class Derived extends Base {
    @Validate({ rules: { email: true } }) email = '';
    @On('click') ownClick() { calls.push('own-click'); }
    @OnDocument('keydown') ownKey() { calls.push('own-key'); }
    @OnWindow('resize') override baseResize() { calls.push('own-resize'); }
    @Debounce(50) ownSearch() { calls.push('own-search'); }
    @OnEvent('saved') ownSaved() {}
    @Server() override moved() {}
}

beforeEach(() => { calls.length = 0; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('keeps the decorators of the base class when a subclass adds its own', async () => {
    const container = document.createElement('div');
    const page = new Derived();
    await page.bootstrap({ container, initialState: emptyState });
    container.dispatchEvent(new Event('click'));
    document.dispatchEvent(new Event('keydown'));
    window.dispatchEvent(new Event('resize'));
    expect(calls).toEqual(['base-click', 'own-click', 'base-key', 'own-key', 'own-resize']);
    calls.length = 0;
    page.baseSearch(); page.baseSearch(); page.ownSearch();
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(calls).toEqual(['base-search', 'own-search']);
    await page.destroy();

    expect(Object.keys(getValidationRules(page)).sort()).toEqual(['email', 'name']);
    expect(collectEventHandlers(Derived).saved).toEqual(['baseSaved', 'ownSaved']);
    expect(collectClientMethodMetadata(Derived)).toHaveProperty('local');
    expect(collectClientMethodMetadata(Derived)).not.toHaveProperty('moved');
    expect(collectClientMethodMetadata(Base)).toHaveProperty('moved');
});

it('debounces a listener that has @On and @Debounce', async () => {
    class Page extends Cossack {
        protected override isServer = false;
        @On('input') @Debounce(50) search() { calls.push('search'); }
        render() { return html`<p></p>`; }
    }
    const container = document.createElement('div');
    const page = new Page();
    await page.bootstrap({ container, initialState: emptyState });
    container.dispatchEvent(new Event('input'));
    container.dispatchEvent(new Event('input'));
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(calls).toEqual(['search']);
    await page.destroy();
});
