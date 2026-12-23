import {
    __,
    setLocale,
    getLocale,
    isLocale,
} from '@cossackframework/core';

let installed = false;

export function installI18nGlobals(): void {
    if (installed) return;
    installed = true;
    const g = globalThis as any;
    g.__ = __;
    g.setLocale = setLocale;
    g.getLocale = getLocale;
    g.isLocale = isLocale;
}

installI18nGlobals();
