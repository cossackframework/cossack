// @vitest-environment jsdom
import 'reflect-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connectSSE, disconnectSSE } from '../src/shared/transport-connections';

class Source {
    static CLOSED = 2;
    static all: Source[] = [];
    closed = false;
    listeners = new Map<string, (event: unknown) => void>();
    constructor(readonly url: string) { Source.all.push(this); }
    addEventListener(type: string, listener: (event: unknown) => void) { this.listeners.set(type, listener); }
    close() { this.closed = true; }
}

const show = (state: 'hidden' | 'visible') => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
};
const page = () => ({ constructor: class Feed {}, requestUpdate: vi.fn(), setProperty: vi.fn(), getPublicState: () => ({}), loading: {},
    getInitialStateFromWindow: () => ({ componentRouteId: 'feed', scopeKey: 'one' }) });

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('EventSource', Source); Source.all = []; show('visible'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('disconnects a tab that stays hidden, and continues after the last event', () => {
    const feed = page();
    connectSSE(feed);
    Source.all[0]!.listeners.get('state-update')!({ lastEventId: '7', data: '{}' });
    show('hidden');
    vi.advanceTimersByTime(4 * 60_000);
    show('visible');
    vi.advanceTimersByTime(10 * 60_000);
    expect(Source.all.map(source => source.closed)).toEqual([false]);

    show('hidden');
    vi.advanceTimersByTime(5 * 60_000);
    expect(Source.all.map(source => source.closed)).toEqual([true]);
    show('visible');
    expect(Source.all.map(source => source.closed)).toEqual([true, false]);
    expect(new URL(Source.all[1]!.url, 'https://app.test').searchParams.get('cursor')).toBe('7');
    disconnectSSE(feed);
});

it('does not connect again after the component leaves the page', () => {
    const feed = page();
    connectSSE(feed);
    show('hidden');
    disconnectSSE(feed);
    vi.advanceTimersByTime(5 * 60_000);
    show('visible');
    expect(Source.all.map(source => source.closed)).toEqual([true]);
});
