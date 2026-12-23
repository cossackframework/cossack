import type { Context } from 'hono';
import { getRequestContext } from '@cossackframework/core';

declare module 'hono' {
    interface ContextVariableMap {
        'cms.requestCalls'?: AbortController;
        'cms.answered'?: boolean;
    }
}

/** On Workers, a database call never settles after its request ends.
Without this signal it keeps one of the client's 32 slots. */
export function requestCallsSignal(): AbortSignal | undefined {
    const c = getRequestContext();
    return c && c.get('cms.answered') !== true ? c.get('cms.requestCalls')?.signal : undefined;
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
