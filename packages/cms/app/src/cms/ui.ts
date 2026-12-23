import { Client, ClientState, Component, Cossack } from '@cossackframework/core';
import { component, html, ifDefined, type TemplateResult } from '@cossackframework/renderer';
import { Alert, Badge, Icon, Tooltip } from '@cossackframework/ui';
import { icon } from './icons';

export function iconButton(id: string, name: string, label: string, run: (event: Event) => void, options: { disabled?: boolean; danger?: boolean; pressed?: boolean; class?: string; size?: 'sm' | 'md' } = {}): TemplateResult {
    const size = options.size === 'md' ? 'h-8 w-8' : 'h-7 w-7';
    const tone = options.danger ? 'hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-muted hover:text-foreground';
    return component(Tooltip, { id: `${id}-tip`, label }, html`<button type="button" aria-describedby=${`${id}-tip`} aria-label=${label} ?disabled=${options.disabled === true}
        aria-pressed=${ifDefined(options.pressed === undefined ? undefined : options.pressed ? 'true' : 'false')}
        class=${`inline-flex ${size} items-center justify-center rounded border border-border bg-background text-muted-foreground cursor-pointer disabled:cursor-default disabled:opacity-40 [&_svg]:size-4 ${tone} ${options.class ?? ''}`}
        @click=${run}>${component(Icon, { entry: icon(name), size: 16 })}</button>`);
}

export { countBadge, rememberTab, tabFromQuery } from '../dashboard/tabs';
export { clampPerPage, saveScreenPreferences, screenCookie, screenHelp, screenOptions, screenPreferences, type ScreenPreferences } from '../dashboard/page';
export { linkButton, notice, pageHeader, type NoticeTone } from '@cossackframework/ui/blocks';

export const STATUS_LABELS: Record<string, string> = { draft: 'Draft', pending: 'Pending review', scheduled: 'Scheduled', published: 'Published', trash: 'Trash' };

export function statusBadge(status: unknown): TemplateResult | null {
    if (status === 'published') return component(Badge, { variant: 'success' }, __('Published'));
    if (status === 'scheduled') return component(Badge, { variant: 'default' }, __('Scheduled'));
    if (status === 'pending') return component(Badge, { variant: 'warning' }, __('Pending review'));
    if (status === 'draft') return component(Badge, { variant: 'secondary' }, __('Draft'));
    if (status === 'trash') return component(Badge, { variant: 'destructive' }, __('Trash'));
    return null;
}

/** Formats the time in UTC. */
export function shortDate(value: unknown): string {
    if (typeof value !== 'number') return '';
    const date = new Date(value);
    const pad = (part: number) => String(part).padStart(2, '0');
    const hours = date.getUTCHours();
    return `${date.getUTCFullYear()}/${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())} ${__('at')} ${hours % 12 || 12}:${pad(date.getUTCMinutes())} ${hours < 12 ? 'am' : 'pm'}`;
}

export const CONTROL = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

export type MetaBoxProps = {
    title: string;
    body: TemplateResult | TemplateResult[] | null;
    id?: string;
    extra?: TemplateResult | null;
    collapsed?: boolean;
};

@Component()
export class MetaBox extends Cossack {
    declare props: MetaBoxProps;
    @ClientState() private open: boolean | null = null;

    private get key(): string {
        return `cms.box.${this.props.id ?? this.props.title}`;
    }

    private get isOpen(): boolean {
        return this.open ?? this.props.collapsed !== true;
    }

    onMount() {
        try {
            const stored = localStorage.getItem(this.key);
            if (stored === 'open' || stored === 'closed') this.open = stored === 'open';
        } catch { }
    }

    @Client()
    toggle() {
        this.open = !this.isOpen;
        try { localStorage.setItem(this.key, this.open ? 'open' : 'closed'); } catch { }
    }

    render(): TemplateResult {
        const open = this.isOpen;
        const heading = this.props.id ?? '';
        const panel = heading ? `${heading}-panel` : '';
        return html`<section class="cs-meta-box rounded-lg border border-border bg-card" aria-labelledby=${ifDefined(heading || undefined)}>
            <h2 id=${ifDefined(heading || undefined)} class=${`flex items-center gap-2 bg-muted/50 px-4 py-2.5 text-sm font-semibold text-foreground ${open ? 'rounded-t-lg border-b border-border' : 'rounded-lg'}`}>
                <button type="button" class="flex min-w-0 flex-1 items-center gap-2 border-none bg-transparent p-0 text-left text-sm font-semibold text-foreground cursor-pointer"
                    aria-expanded=${open ? 'true' : 'false'} aria-controls=${ifDefined(panel || undefined)} aria-label=${`${open ? __('Collapse') : __('Expand')} ${this.props.title}`} @click=${() => this.toggle()}>
                    <span class=${`inline-flex shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none [&_svg]:size-4 ${open ? 'rotate-90' : ''}`} aria-hidden="true">${component(Icon, { entry: icon('alt-arrow-right'), size: 16 })}</span>
                    <span class="min-w-0 flex-1 truncate">${this.props.title}</span>
                </button>
                ${this.props.extra ?? null}
            </h2>
            <div id=${ifDefined(panel || undefined)} class=${`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`} ?inert=${!open} aria-hidden=${open ? 'false' : 'true'}>
                <div class="min-h-0 overflow-hidden"><div class="space-y-3 p-4">${this.props.body}</div></div>
            </div>
        </section>`;
    }
}

export function box(title: string, body: TemplateResult | TemplateResult[] | null, options: { id?: string; extra?: TemplateResult | null; collapsed?: boolean } = {}): TemplateResult {
    return component(MetaBox, { title, body, ...options });
}

export function authorLine(author: { name: string; url: string; email: string } | null | undefined): TemplateResult | null {
    if (!author) return null;
    let host = '';
    try { host = author.url ? new URL(author.url).host.replace(/^www\./, '') : ''; } catch { host = author.url; }
    return html`<p class="text-xs text-muted-foreground">${__('By')} <span class="text-foreground">${author.name}</span>${author.url ? html` · <a href=${author.url} target="_blank" rel="noopener noreferrer" class="text-primary hover:underline">${host}</a>` : null}${author.email ? html` · <a href=${`mailto:${author.email}`} class="text-primary hover:underline">${__('Email')}</a>` : null}</p>`;
}

function hue(name: string): number {
    let hash = 0;
    for (const character of name) hash = (hash * 31 + character.codePointAt(0)!) % 360;
    return hash;
}

export function initials(label: string): string {
    return label.split(/[\s-]+/).filter(Boolean).slice(0, 2).map(word => [...word][0]!.toUpperCase()).join('') || '?';
}

export function artwork(kind: 'logo' | 'cover', url: string | null, name: string, label: string, className = ''): TemplateResult {
    if (url) return html`<img src=${url} alt="" loading="lazy" class=${`${kind === 'logo' ? 'size-12 rounded-lg' : 'w-full'} object-cover ${className}`}>`;
    const tone = hue(name);
    if (kind === 'logo') return html`<span aria-hidden="true" class=${`flex size-12 shrink-0 items-center justify-center rounded-lg text-base font-semibold text-white ${className}`}
        style=${`background: hsl(${tone} 55% 45%)`}>${initials(label)}</span>`;
    return html`<div aria-hidden="true" class=${`flex w-full items-center justify-center ${className}`}
        style=${`background: linear-gradient(135deg, hsl(${tone} 70% 58%), hsl(${(tone + 45) % 360} 65% 38%))`}>
        <span class="rounded-lg bg-white/15 px-4 py-2 text-lg font-semibold text-white backdrop-blur-sm">${label}</span>
    </div>`;
}

export function unrestrictedNotice(name: string, action: TemplateResult | null): TemplateResult {
    return html`<div data-testid=${`plugin-unrestricted-${name}`}>${component(Alert, { variant: 'destructive', title: `${__('Danger:')} ${name} ${__('asks for unrestricted access')}` }, html`
        <p>${__('It can do anything: read and change all content and accounts, use the database directly, read the application\'s secrets, reach every site, and send data anywhere. It skips the checks other plugins pass, and its code is already part of this application. Grant this only if you trust its author.')}</p>
        ${action}`)}</div>`;
}

export function unrestrictedConfirm(field: { name: string; value: string }, submit: { name: string; value: string; label: string }, hidden: Record<string, string> = {}): TemplateResult {
    return html`<form method="post" class="mt-3 flex flex-wrap items-center gap-3">
        ${Object.entries(hidden).map(([name, value]) => html`<input type="hidden" name=${name} value=${value}>`)}
        <label class="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name=${field.name} value=${field.value} class="size-4 cursor-pointer accent-destructive">${__('I trust this plugin with everything in this application')}</label>
        <button type="submit" name=${submit.name} value=${submit.value} class="inline-flex items-center justify-center rounded-md border-none bg-destructive px-2.5 py-1 text-xs font-medium text-destructive-foreground cursor-pointer">${submit.label}</button>
    </form>`;
}
