import { Cossack, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { Button } from '@cossackframework/ui';

/**
 * An optional last segment: this page answers `/optional-segment` and
 * `/optional-segment/42`. The `id` parameter is undefined on the first URL.
 */
@Page({ transport: 'http' })
export default class OptionalSegmentPage extends Cossack {
    @State()
    private confirmed: string = '';

    public head(): HeadValue {
        const id = this.c.req.param('id');
        return { title: id ? `Post ${id}` : 'All posts' };
    }

    /** The server sees the same parameters as the page the browser is on. */
    @Server()
    async confirm() {
        this.confirmed = this.c.req.param('id') ?? 'none';
    }

    render(): TemplateResult {
        const id = this.c.req.param('id');
        return html`
            <div>
                <h1 data-testid="optional-title">${id ? `Post ${id}` : 'All posts'}</h1>
                <p>
                    <code>src/pages/optional-segment/[[id]].ts</code> answers this URL with and without the last segment.
                </p>
                <nav class="flex gap-4 my-5">
                    <a href="/optional-segment" data-testid="optional-all">All posts</a>
                    <a href="/optional-segment/42" data-testid="optional-42">Post 42</a>
                    <a href="/optional-segment/first%20post" data-testid="optional-named">First post</a>
                </nav>
                ${component(Button, { '@click': this.confirm, 'data-testid': 'optional-confirm' }, 'Ask the server')}
                <p data-testid="optional-confirmed">Server parameter: ${this.confirmed || 'not asked'}</p>
            </div>
        `;
    }
}
