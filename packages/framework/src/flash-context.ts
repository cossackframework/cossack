import { AsyncLocalStorage } from 'node:async_hooks';
import { setFlashStoreGetter, type FlashStore } from '@cossackframework/core/internal';

const flashAls = new AsyncLocalStorage<FlashStore>();

let wired = false;
export function ensureFlashAlsWired(): void {
    if (wired) return;
    setFlashStoreGetter(() => flashAls.getStore());
    wired = true;
}

export function runWithFlash<T>(
    store: FlashStore,
    fn: () => T | Promise<T>,
): T | Promise<T> {
    return flashAls.run(store, fn as () => T);
}
