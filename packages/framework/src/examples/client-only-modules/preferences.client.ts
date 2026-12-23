import { createStore } from '@cossackframework/core';

export type Theme = 'light' | 'dark';

// The server never runs a `.client.ts` module, so browser globals work here.
const savedTheme = window.localStorage.getItem('client-only-example-theme');

export const themeStore = createStore<Theme>(savedTheme === 'light' ? 'light' : 'dark');

export function describeBrowser(): string {
    return `${window.navigator.userAgent} · ${window.innerWidth}×${window.innerHeight}`;
}

export function saveTheme(theme: Theme): void {
    window.localStorage.setItem('client-only-example-theme', theme);
}
