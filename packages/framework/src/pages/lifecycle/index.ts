import { Cossack, Page, Client, html, server$ } from '@cossackframework/core';
import { component } from '@cossackframework/renderer';
import { Button } from '@cossackframework/ui';

/** The page is sent before its slow data, and the browser loads the data. */
@Page()
export default class LifecycleDemo extends Cossack {
    names = server$(async () => {
        await new Promise(resolve => setTimeout(resolve, 2000));
        return ['Cossack', 'Hono', 'Cloudflare', 'Durable Objects'];
    }, { initial: [], defer: true });

    @Client()
    async reload() {
        await this.refresh$('names');
    }

    render() {
        const names = this.resourceStatus$('names');
        if (names.state === 'pending') return html`
            <h1>Loading Data...</h1>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 60%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 80%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 40%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 70%"></div>
        `;

        return html`
            <h1>Data Loaded!</h1>
            <p>The browser loaded the names after the first render. Load them again to see the loading UI.</p>
            <ul>
                ${names.value?.map(name => html`<li>${name}</li>`)}
            </ul>
            ${component(Button, { '@click': this.reload }, 'Refresh Data (Show Loading UI)')}
        `;
    }
}
