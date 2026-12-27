import { Cossack, Page, type HeadValue } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ hydrate: false })
export default class NoJavaScript extends Cossack {
    head(): HeadValue { return { title: 'A page without JavaScript' }; }

    render() {
        return html`<h1 class="text-3xl font-bold">This page has no JavaScript</h1><p><a class="underline" href="/lifecycle">Next page</a></p>`;
    }
}
