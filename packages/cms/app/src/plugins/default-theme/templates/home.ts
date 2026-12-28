import { html, type TemplateResult } from '@cossackframework/renderer';
import type { ArchiveContext } from '@cossackframework/cms';
import { list } from '../parts/list';

export default function home({ view, site }: ArchiveContext): TemplateResult {
    return html`<h1 class="sr-only">${site.title}</h1>${list(view, __('Nothing published yet.'))}`;
}
