import { Cossack, Page, server$ } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { readVersion } from '../../../stores/cache-regression';

@Page({ transport: 'http' })
export class CacheRegressionDetail extends Cossack {
    version = server$(() => readVersion(), { initial: 0 });

    render() {
        return html`
            <main>
                <h1>Cache regression detail</h1>
                <p data-cache-version>Version: ${this.version}</p>
                <a href="/cache-regression/edit">Edit version</a>
            </main>
        `;
    }
}

export default CacheRegressionDetail;
