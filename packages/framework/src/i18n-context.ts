import { AsyncLocalStorage } from 'node:async_hooks';
import { setLocaleStoreGetter, type LocaleStore } from '@cossackframework/core/internal';

const localeAls = new AsyncLocalStorage<LocaleStore>();

let wired = false;
export function ensureLocaleAlsWired(): void {
    if (wired) return;
    setLocaleStoreGetter(() => localeAls.getStore());
    wired = true;
}

export function runWithLocale<T>(
    store: LocaleStore,
    fn: () => T | Promise<T>,
): T | Promise<T> {
    return localeAls.run(store, fn as () => T);
}
