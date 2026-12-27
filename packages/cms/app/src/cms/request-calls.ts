import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import { getRequestContext } from '@cossackframework/core';

declare module 'hono' {
    interface ContextVariableMap {
        'cms.requestCalls'?: AbortController;
        'cms.answered'?: boolean;
    }
}

const gateway = new AsyncLocalStorage<AbortSignal>();

/** For database calls that a request makes before the application gets it. */
export function withSignal<T>(signal: AbortSignal, run: () => T): T {
    return gateway.run(signal, run);
}

/** On Workers, a database call never settles after its request ends.
Without this signal it keeps one of the client's 32 slots. */
export function requestCallsSignal(): AbortSignal | undefined {
    const c = getRequestContext();
    if (!c) return gateway.getStore();
    return c.get('cms.answered') !== true ? c.get('cms.requestCalls')?.signal : undefined;
}

/** Call `answered(c)` before you start work that outlives the response. */
export async function withRequestCalls<T>(c: Context, run: () => Promise<T>): Promise<T> {
    const calls = new AbortController();
    c.set('cms.requestCalls', calls);
    const signal = c.req.raw.signal as AbortSignal | undefined;
    const left = () => calls.abort(new Error('The visitor left before the answer.'));
    signal?.addEventListener('abort', left, { once: true });
    let failed = false;
    try {
        return await run();
    } catch (error) {
        failed = true;
        throw error;
    } finally {
        signal?.removeEventListener('abort', left);
        answered(c);
        if (failed || c.error || c.res.status >= 500) calls.abort(new Error('The request failed.'));
    }
}

export function answered(c: Context): void {
    c.set('cms.answered', true);
}
