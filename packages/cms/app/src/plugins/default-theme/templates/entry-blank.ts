/** Shows only the entry's blocks. The layout omits its header and footer for this template. */
import { html, type TemplateResult } from '@cossackframework/renderer';
import type { EntryContext } from '@cossackframework/cms';

export default function entryBlank({ entry, helpers }: EntryContext): TemplateResult {
    return html`<article class="cms-blank" data-template="entry-blank">
        ${helpers.layout(entry.content)}
    </article>`;
}
