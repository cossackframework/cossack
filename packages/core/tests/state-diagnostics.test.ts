// @vitest-environment jsdom
import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cossack } from '../src/shared/cossack';
import { ClientState, State } from '../src/shared/decorators';
import { bootstrapService, getServiceState, subscribeToService } from '../src/shared/service-bootstrap';
import { rawStateValue } from '../src/shared/state-mutation';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

class Panel extends Cossack {
    @State() config = { theme: 'light', nested: { depth: 1 } };
}

describe('shallow mutation diagnostics (RT-04)', () => {
    it('keeps identity stable before and after warning, including nested reads', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const panel = new Panel();
        panel.connectedCallback();
        const config = panel.config;
        const nested = config.nested;
        expect(panel.config).toBe(config);
        expect(panel.config.nested).toBe(nested);
        nested.depth = 2;
        expect(warn).toHaveBeenCalledTimes(1);
        expect(panel.config).toBe(config);
        expect(panel.config.nested).toBe(nested);
        warn.mockRestore();
    });
    it('keeps one proxy around a nested value through copies made from the state', () => {
        const panel = new Panel();
        panel.connectedCallback();
        const nested = panel.config.nested;
        for (let i = 0; i < 5; i++) panel.config = { ...panel.config, theme: `theme ${i}` };
        expect(panel.config.theme).toBe('theme 4');
        expect(panel.config.nested).toBe(nested);
        const raw = rawStateValue(nested);
        expect(raw).not.toBe(nested);
        expect(rawStateValue(raw)).toBe(raw);
        expect(raw).toEqual({ depth: 1 });
    });

    it('warns once with the component, field, and fix for plain @State', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const panel = new Panel();
        panel.connectedCallback();
        (panel as any).config.theme = 'dark';
        const first = warn.mock.calls[0]?.[0] as string;
        expect(first).toBe('[Cossack] COSSACK_STATE_MUTATED_IN_PLACE: a mutation of Panel.config.theme starts no render, because @State() sees only a new value of config. ' +
            'Assign a new value, for example this.config = { ...this.config, name: value }.');
        (panel as any).config.nested.depth = 2;
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockClear();
        (panel as any).config = { theme: 'blue', nested: { depth: 3 } };
        (panel as any).config.theme = 'red';
        expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
        warn.mockRestore();
    });

    it('names the nested client field and the fix without scheduling a render', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        class Local extends Cossack { @ClientState() draft = { rows: [{ label: 'old' }] }; }
        const page = new Local();
        page.connectedCallback();
        const update = vi.spyOn(page, 'requestUpdate').mockImplementation(() => Promise.resolve(true));
        page.draft.rows[0].label = 'new';
        expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(
            'COSSACK_STATE_MUTATED_IN_PLACE: a mutation of Local.draft.rows.0.label starts no render, because @ClientState() sees only a new value of draft.'));
        expect(update).not.toHaveBeenCalled();
        page.draft = { rows: [{ label: 'replacement' }] };
        expect(update).toHaveBeenCalledOnce();
    });

    it('does not warn for no-op assignments, missing deletes or rejected writes', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const page = new Panel();
        page.connectedCallback();
        page.config.theme = 'light';
        delete (page.config as any).missing;
        Object.freeze(page.config.nested);
        expect(() => { page.config.nested.depth = 2; }).toThrow(TypeError);
        expect(warn).not.toHaveBeenCalled();
    });

    it('retains raw identity when assigning diagnostic proxies inside another field', () => {
        const page = new Panel();
        page.connectedCallback();
        const raw = (page.getPublicState().config as any).nested;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        (page.config as any).alias = page.config.nested;
        expect((page.getPublicState().config as any).alias).toBe(raw);
        expect(warn).toHaveBeenCalledOnce();
    });

    it('warns about a nested change in a service, and keeps its plain values', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        class CartService { @State() lines = [{ quantity: 1 }]; @State() tags = new Set(['a']); }
        const cart = new CartService();
        const first = cart.lines[0];
        bootstrapService(cart);
        const changed = vi.fn();
        subscribeToService(cart, changed);
        cart.lines.push({ quantity: 2 });
        cart.lines[0].quantity = 3;
        expect(warn).toHaveBeenCalledExactlyOnceWith('[Cossack] COSSACK_STATE_MUTATED_IN_PLACE: a mutation of CartService.lines.1 starts no render, because @State() sees only a new value of lines. ' +
            'Assign a new value, for example this.lines = [...this.lines, item].');
        cart.tags.add('b');
        cart.lines = cart.lines;
        expect(changed).not.toHaveBeenCalled();
        expect((getServiceState(cart).lines as unknown[])[0]).toBe(first);
        cart.lines = [...cart.lines];
        expect(changed).toHaveBeenCalledOnce();
    });

    it('takes the plain value when a component and a service share it', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        class Settings { @State() config: object = {}; }
        const settings = new Settings();
        bootstrapService(settings);
        const panel = new Panel();
        panel.connectedCallback();
        settings.config = panel.config;
        expect(getServiceState(settings).config).toBe(panel.getPublicState().config);
        expect(warn).not.toHaveBeenCalled();
    });

    it('watches nothing in production', () => {
        vi.stubEnv('DEV', false);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        class CartService { @State() lines = [1]; }
        const cart = new CartService(), { lines } = cart;
        bootstrapService(cart);
        expect(cart.lines).toBe(lines);
        cart.lines.push(2);
        expect(warn).not.toHaveBeenCalled();
    });
});
