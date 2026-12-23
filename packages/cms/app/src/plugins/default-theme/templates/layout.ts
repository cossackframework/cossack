/** To make a theme, copy this directory to `src/plugins/<your-theme>/` and rename it in `plugin.json`.
Then activate it under Appearance → Themes. */
import { html, type TemplateResult } from '@cossackframework/renderer';
import { presetStyle, type LayoutContext } from '@cossackframework/cms';
import { accentStyle, measureStyle, typographyCss } from '../parts/options';

export default function layout({ site, content, helpers }: LayoutContext): TemplateResult {
    // Widget areas outside the content root also use these variables.
    const rootStyle = `${accentStyle(helpers)} ${presetStyle(helpers.presets)} ${measureStyle(helpers)}`;
    if (site.template === 'entry-blank') return html`<div class="min-h-screen bg-background text-foreground" style=${rootStyle} data-theme="default-theme" data-frame="blank">
        <style data-theme-typography>${typographyCss(helpers)}</style>
        <main id="content">${content}</main>
    </div>`;
    // The styles are here because a child theme can replace the head template.
    return html`<div class="flex min-h-screen flex-col bg-background text-foreground" style=${rootStyle} data-theme="default-theme">
        <style data-theme-typography>${typographyCss(helpers)}</style>
        <a href="#content" class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:shadow">${__('Skip to content')}</a>
        <header class="relative border-b border-border">${helpers.layout(site.areas.header ?? [])}</header>
        <main id="content" class="flex-1 py-10">${content}</main>
        <footer class="border-t border-border">
            ${site.areas.footer?.length ? html`<div class="border-b border-border py-8"><div class="cms-measure-wide grid gap-8 text-sm sm:grid-cols-2 lg:grid-cols-3">
                ${site.areas.footer.map(block => html`<div class="cms-content min-w-0">${helpers.block(block)}</div>`)}</div></div>` : null}
            ${helpers.layout(site.areas['footer-bar'] ?? [], { class: 'text-sm text-muted-foreground' })}
        </footer>
    </div>`;
}
