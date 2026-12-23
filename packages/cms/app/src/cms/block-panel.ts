import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { Button, Icon, Sheet } from '@cossackframework/ui';
import type { ThemePresets } from '@cossackframework/cms';
import type { BlockOption } from './editor';
import { blockIcon, blockIconColor } from './icons';
import { presenceChip, type Someone } from './collab/presence';
import { blockTabs, styleControls, type BlockTab, type StyleMediaHooks, type StyleValues } from './style-controls';

export interface BlockPanelProps {
    id: string;
    open: boolean;
    option: BlockOption | null;
    tab: BlockTab;
    general: TemplateResult;
    style: StyleValues;
    presets: Required<ThemePresets>;
    styleTab?: boolean;
    doneLabel?: string;
    block?: string;
    field?: string;
    editing?: readonly Someone[];
    taken?: ReadonlySet<string>;
    media?: StyleMediaHooks;
    onTab(tab: BlockTab): void;
    onStyle(values: StyleValues): void;
    onClose(): void;
}

export function blockPanel(props: BlockPanelProps): TemplateResult {
    const option = props.option;
    const withStyle = props.styleTab !== false && !!option && option.supports.length > 0 && option.category !== 'data';
    return component(Sheet, { id: `${props.id}-panel`, open: props.open && !!option, side: 'right', size: '30rem', 'aria-label': option?.label ?? __('Block'), onOpenChange: (open: boolean) => { if (!open) props.onClose(); } },
        option ? html`<form class="flex h-full flex-col" data-block-sheet=${props.block ?? ''} data-field=${props.field ?? ''} @submit=${(event: Event) => { event.preventDefault(); props.onClose(); }}>
            <header class="flex items-start gap-3 border-b border-border px-5 py-4">
                <span class=${`mt-0.5 inline-flex shrink-0 [&_svg]:size-5 ${blockIconColor(option.category)}`}>${component(Icon, { entry: blockIcon(option.icon), size: 20 })}</span>
                <div class="min-w-0 flex-1">
                    <h2 class="text-base font-semibold text-foreground">${option.label}</h2>
                    ${option.description ? html`<p class="text-xs text-muted-foreground">${option.description}</p>` : null}
                    ${props.editing?.length ? html`<p class="mt-1">${presenceChip(props.editing, __('is editing this block too'))}</p>` : null}
                </div>
                <button type="button" class="inline-flex size-8 shrink-0 items-center justify-center rounded-md border-none bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer" aria-label=${__('Close')} @click=${() => props.onClose()}>✕</button>
            </header>
            <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
                ${withStyle ? blockTabs(props.tab, tab => props.onTab(tab), `${props.id}-settings`, {
                    general: props.general,
                    style: styleControls(props.style, option.supports, props.presets, `${props.id}-panel-style`, values => props.onStyle(values), { ...(props.taken ? { taken: props.taken } : {}), ...(props.media ? { media: props.media } : {}) }),
                }) : props.general}
            </div>
            <footer class="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
                <p class="text-xs text-muted-foreground">${__('Changes apply as you make them.')}</p>
                ${component(Button, { type: 'submit' }, props.doneLabel ?? __('Done'))}
            </footer>
        </form>` : html``);
}
