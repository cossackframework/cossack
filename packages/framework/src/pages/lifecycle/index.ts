import { Cossack, Page, Client, State, html } from '@cossackframework/core';
import { component } from '@cossackframework/renderer';
import { Button } from '@cossackframework/ui';

/** A page with loadingTemplate() and clientInit() skips init() during server rendering. */
@Page()
export default class LifecycleDemo extends Cossack {
    @State()
    data: string[] = [];

    async init() {
        await new Promise(resolve => setTimeout(resolve, 2000));
        this.data = ['Cossack', 'Hono', 'Cloudflare', 'Durable Objects'];
    }

    async clientInit() {
        await this.init();
    }

    @Client()
    async reload() {
        await this.init();
    }

    loadingTemplate() {
        return html`
            <h1>Loading Data...</h1>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 60%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 80%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 40%"></div>
            <div class="bg-gray-200 h-6 mb-3 rounded animate-pulse" style="width: 70%"></div>
        `;
    }

    render() {
        if (this.loading.init) {
            return this.loadingTemplate();
        }

        return html`
            <h1>Data Loaded!</h1>
            <p>The initialization logic (init) was called. You can trigger it again manually to see the loading UI.</p>
            <ul>
                ${this.data.map(item => html`<li>${item}</li>`)}
            </ul>
            ${component(Button, { '@click': this.reload }, 'Refresh Data (Show Loading UI)')}
        `;
    }
}
