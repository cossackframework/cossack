// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = { pending: true };
vi.mock('prosemirror-collab', () => ({
    collab: () => ({}), getVersion: () => 1, receiveTransaction: () => ({}),
    sendableSteps: () => state.pending ? { version: 1, steps: [{ toJSON: () => ({}) }] } : null,
}));
const module = await import('../src/cms/collab/rich-text-collab.client');

beforeEach(() => { state.pending = true; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('waits longer after each failure, and stops when the editor closes', async () => {
    const steps = vi.fn(async () => { throw new Error('closed'); });
    const editor = { state: { schema: {} }, view: { dispatch: () => {} }, unregisterPlugin: () => {}, registerPlugin: () => {}, commands: {} };
    const Session = Object.values(module).find(value => typeof value === 'function' && 'flush' in (value.prototype ?? {})) as new (...args: unknown[]) => { flush(): void; destroy(): void };
    const session = new Session(editor, { transport: { steps, document: async () => ({ doc: null, version: 0 }) }, clientID: 'me', version: 1 });
    session.flush();
    await vi.advanceTimersByTimeAsync(900);
    expect(steps).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6200);
    expect(steps).toHaveBeenCalledTimes(4);
    session.destroy();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(steps).toHaveBeenCalledTimes(4);
});
