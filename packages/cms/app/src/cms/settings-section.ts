import { Client, Component, Cossack } from '@cossackframework/core';
import { html, type TemplateResult } from '@cossackframework/renderer';
import { settingsSectionId } from './settings-search';

@Component()
export class SettingsSection extends Cossack {
    declare props: { id: string; heading: TemplateResult; content: () => TemplateResult; onConnect?: (id: string, element: Element | undefined) => void };
    private element?: Element;

    @Client()
    connect(element: Element | undefined) {
        if (element === this.element) return;
        this.element = element;
        this.props.onConnect?.(this.props.id, element);
    }

    onCleanup() {
        // Cleanup also runs after a server render, where `onConnect` does not exist.
        if (this.isServer) return;
        this.element = undefined;
        this.props.onConnect?.(this.props.id, undefined);
    }

    render() {
        return html`<section id=${settingsSectionId(this.props.id)} ref=${this.connect} data-settings-section=${this.props.id}
            data-settings-loaded="true" class="min-w-0 space-y-4" style="scroll-margin-top:calc(var(--settings-toolbar-height, 56px) + 24px)">
            ${this.props.heading}
            ${this.props.content()}
        </section>`;
    }
}
