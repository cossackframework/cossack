import { Cossack, Page, server$ } from '@cossackframework/core';
import { html, component } from '@cossackframework/renderer';

const items = [
    { id: 1, title: 'Mountain Sunset', color: '#f59e0b' },
    { id: 2, title: 'Ocean View', color: '#3b82f6' },
    { id: 3, title: 'Forest Trail', color: '#22c55e' },
    { id: 4, title: 'City Lights', color: '#8b5cf6' },
];

@Page()
export default class ViewTransitionsDetail extends Cossack {
    item = server$(
        () => items.find(item => item.id === Number(this.c.req.param('id'))) ?? null,
        { initial: null },
    );

    render() {
        const { id, title, color } = this.item ?? { id: 0, title: '', color: '#ccc' };
        return html`
            <style>
                .vt-detail-header {
                    height: 200px;
                    border-radius: 12px;
                }
            </style>
            <div class="p-5">
                <a href="/view-transitions"
                   data-transition-types="nav-back"
                   class="inline-block mb-4 text-blue-600 hover:underline">
                    &larr; Back to list
                </a>
                <h1>${title}</h1>
                <div id="item-preview" class="vt-detail-header mt-4"
                     style="background:${color}; view-transition-name: item-${id};">
                </div>
                <p class="mt-4 text-gray-700">This is the detail page for item #${id}. The colored header morphed from the card you clicked, thanks to <code>view-transition-name</code> matching between the list and detail pages.</p>
            </div>
        `;
    }
}
