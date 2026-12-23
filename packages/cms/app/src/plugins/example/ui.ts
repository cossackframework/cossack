/** The server and the browser both load this file, so do not use the database here. */
import { Component, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import type { PluginHead } from '@cossackframework/cms';

@Component()
export class ExampleWidget extends Cossack {
    render() {
        return html`<section class="rounded-lg border border-border bg-card p-4" data-testid="example-widget">
            <h2 class="text-sm font-semibold text-foreground">Example plugin</h2>
            <p class="mt-1 text-sm text-muted-foreground">A box from the plugin's <code>ui.ts</code>. Its screen keeps a reading list and counts posts.</p>
            <a href="/dashboard/example" class="mt-2 inline-block text-sm text-primary hover:underline">Open Example</a>
        </section>`;
    }
}

@Component()
export class ExampleCallout extends Cossack {
    declare props: { block: { data: { title?: string; text?: string; tone?: string } } };
    render() {
        const { title, text, tone } = this.props.block.data;
        return html`<aside class="example-callout" data-tone=${tone ?? 'info'}>
            ${title ? html`<p class="example-callout__title">${title}</p>` : null}
            <p class="example-callout__text">${text ?? ''}</p>
        </aside>`;
    }
}

/** Components for dashboard slots. The manifest holds navigation and taskbar links. */
export const slots = { 'dashboard.overview': [ExampleWidget] };

/** The key is the part of the block name after the slash. */
export const blocks = { callout: ExampleCallout };

/** Adds the stylesheet to each site page while the plugin is active. */
export const head: PluginHead = ({ plugin }) => {
    const href = plugin.asset('assets/example.css');
    return href ? { links: [{ tag: 'link', attributes: { rel: 'stylesheet', href } }] } : {};
};
