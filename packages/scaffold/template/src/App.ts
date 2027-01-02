import { Cossack, Page, html } from '@cossackframework/core';
import { themeStore } from './stores.client';

@Page({ transport: 'http' })
export class App extends Cossack {
    private _unsub?: () => void;

    onCleanup() {
        this._unsub?.();
    }

    onMount() {
        this._unsub = themeStore.subscribe((value) => {
            if (typeof document !== 'undefined') {
                document.documentElement.classList.toggle('dark', value === 'dark');
                document.documentElement.style.colorScheme = value;
            }
        });
    }

    render() {
        return html`
            <div class="min-h-screen bg-background text-foreground antialiased">
                ${this.children}
            </div>
        `;
    }
}
