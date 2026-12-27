import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import { setActionIdentityScope, setRequestContextGetter, type ActionIdentity } from '@cossackframework/core/internal';

const ctxAls = new AsyncLocalStorage<Context>();
// A streaming action runs on after the queue moves to the next caller, so keep its user here.
const actionIdentityAls = new AsyncLocalStorage<ActionIdentity>();

let wired = false;
export function ensureRequestContextAlsWired(): void {
    if (wired) return;
    setRequestContextGetter(() => ctxAls.getStore());
    setActionIdentityScope({
        run: (identity, fn) => actionIdentityAls.run(identity, fn),
        get: () => actionIdentityAls.getStore(),
    });
    wired = true;
}

export function runWithContext<T>(
    c: Context,
    fn: () => T | Promise<T>,
): T | Promise<T> {
    return ctxAls.run(c, fn as () => T);
}
