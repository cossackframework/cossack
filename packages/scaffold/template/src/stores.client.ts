import { createStore } from '@cossackframework/core';

export type Theme = 'light' | 'dark';

function initialTheme(): Theme {
    // root.ts has already set the theme on `<html>`, so read it from there.
    if (typeof document !== 'undefined') {
        return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'dark';
}

export const themeStore = createStore<Theme>(initialTheme());
