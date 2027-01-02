import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { Alert } from '../../components/Alert.js';

export interface PageHeaderOptions {
    /** One line under the title. */
    description?: string;
    /** Controls on the right, such as a filter. */
    actions?: TemplateResult | null;
    /** Controls beside the title. */
    titleActions?: TemplateResult | null;
}

export function pageHeader(title: string, options: PageHeaderOptions = {}): TemplateResult {
    return html`<div class="cs-dashboard-page__header">
        <div>
            <div class="cs-dashboard-page__title-row">
                <h1 class="cs-dashboard-page__title">${title}</h1>
                ${options.titleActions ?? null}
            </div>
            ${options.description ? html`<p class="cs-dashboard-page__description">${options.description}</p>` : null}
        </div>
        ${options.actions ? html`<div class="cs-dashboard-page__actions">${options.actions}</div>` : null}
    </div>`;
}

export type LinkButtonVariant = 'primary' | 'outline';

export function linkButton(label: string, href: string, variant: LinkButtonVariant = 'primary', options: { size?: 'sm' | 'md' } = {}): TemplateResult {
    return html`<a href=${href} class=${`cs-dashboard-page__link cs-dashboard-page__link--${variant}${options.size === 'sm' ? ' cs-dashboard-page__link--sm' : ''}`}>${label}</a>`;
}

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

const VARIANTS = { info: 'default', success: 'success', warning: 'warning', error: 'destructive' } as const;

export function notice(text: string, tone: NoticeTone = 'info'): TemplateResult {
    return component(Alert, { variant: VARIANTS[tone], announcement: tone === 'error' ? 'assertive' : 'polite', 'data-notice': tone }, text);
}
