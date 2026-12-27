import { Client, ClientState, Component, Cossack, getTabbable } from '@cossackframework/core';
import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { AlertDialog, Badge, DropdownMenu, Icon } from '@cossackframework/ui';
import { blockId, type BlockDeclaration } from '@cossackframework/cms';
import {
    BLOCK_LIMITS, BREAKPOINTS, cloneBlocks, FIELD_GROUP_LAYOUT, insertBlock, placeBlocks, removeBlock, shiftBlock, updateBlock, type BlockMove, type Breakpoint,
} from '@cossackframework/cms/internal';
import { fieldName } from './builder';
import { BlockInserter } from './block-inserter';
import { reorderBlocks } from './block-rows';
import { blockErrorPath, blockErrorTarget, describeBlockError } from './block-errors';
import { newBlock, type BlockOption, type EditorBlock, type EditorField } from './editor';
import type { MediaPreview } from './field-controls';
import { blockIcon, blockIconColor, icon } from './icons';
import { iconButton } from './ui';
import { presenceChip, presenceOutline, type Someone } from './collab/presence';
import { noteMarker } from './notes-rail';

export type BlockTreeProps = {
    id: string;
    blocks: EditorBlock[];
    options: BlockOption[];
    allowed: string[];
    form?: boolean;
    fieldGroup?: boolean;
    onChange(blocks: EditorBlock[]): void;
    control(field: EditorField, value: unknown, change: (value: unknown) => void, block: EditorBlock, id: string): TemplateResult | null;
    onEdit?(id: string): void;
    lock?: 'all' | 'insert';
    onPatterns?(): void;
    previews?: Record<string, MediaPreview>;
    error?: string;
    pinned?: string[];
    expanded?: boolean;
    devices?: boolean;
    summary?(block: EditorBlock, option: BlockOption | undefined): string | undefined;
    editing?: Record<string, readonly Someone[]>;
    onDrag?(id: string | null): void;
    notes?: Record<string, number>;
    onNote?(id: string): void;
    onNotes?(id: string): void;
};

export const BREAKPOINT_DEVICES: { readonly [key in Breakpoint]: { label: string; icon: string } } = {
    sm: { label: 'phones', icon: 'smartphone' }, md: { label: 'tablets', icon: 'tablet' }, lg: { label: 'desktops', icon: 'monitor' },
};

export function offeredIn(options: readonly BlockOption[], parent: BlockOption | null, allowed: readonly string[] = [], form = false, fieldGroup = false): BlockOption[] {
    return options.filter(option => option.name !== 'core/pattern' && (form || !option.input) && !(parent?.input && option.input && option.children) && (fieldGroup ? !!option.field || option.common || FIELD_GROUP_LAYOUT.has(option.name) : !option.field) && (parent
        ? !!parent.children && (!parent.children.allowed.length || parent.children.allowed.includes(option.name)) && (!option.parent.length || option.parent.includes(parent.name))
        : !option.parent.length && (!allowed.length || allowed.includes(option.name))));
}

export function declarationsOf(options: readonly BlockOption[]): Map<string, BlockDeclaration> {
    return new Map(options.map(option => [option.name, {
        name: option.name, label: option.label, fields: {},
        ...(option.children ? { children: { ...(option.children.allowed.length ? { allowed: option.children.allowed } : {}), ...(option.children.max !== null ? { max: option.children.max } : {}) } } : {}),
        ...(option.parent.length ? { parent: option.parent } : {}),
    }]));
}

export function blockSummary(block: EditorBlock, previews: Record<string, MediaPreview> = {}, option?: BlockOption): string {
    const shown = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && !previews[value];
    // Collaboration patches can reorder the keys of `data`, so use the declared field order.
    const names = [...(option?.body ? [option.body] : []), ...(option?.fields.map(field => field.name) ?? []), ...Object.keys(block.data)];
    const text = names.map(name => block.data[name]).find(shown);
    return text ? text.replace(/[*_#>`]/g, '').slice(0, 120) : '';
}

export function levelBorder(depth: number): string {
    return `border-color: color-mix(in oklab, var(--primary) ${Math.min(15 + depth * 20, 95)}%, var(--border))`;
}

const SHORT_KINDS = new Set(['enum', 'integer', 'number', 'boolean', 'datetime']);

const GRIP = html`<svg aria-hidden="true" viewBox="0 0 10 16" class="h-4 w-2.5 fill-current"><circle cx="2" cy="2" r="1.5"/><circle cx="8" cy="2" r="1.5"/><circle cx="2" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="2" cy="14" r="1.5"/><circle cx="8" cy="14" r="1.5"/></svg>`;

interface Drag { id: string; blocks: EditorBlock[]; depth: number; moved: boolean }

function treeShape(blocks: readonly EditorBlock[]): string {
    return placeBlocks(blocks).map(place => `${place.block._id}:${place.depth}`).join(' ');
}

const SCROLL_EDGE = 56;

/** `overflow-x: hidden` makes `overflow-y` compute to `auto`, so an ancestor here may not scroll. */
function scrollersOf(element: HTMLElement): Element[] {
    const scrollers: Element[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const overflow = getComputedStyle(parent).overflowY;
        if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollHeight > parent.clientHeight) scrollers.push(parent);
    }
    const page = document.scrollingElement ?? document.documentElement;
    return scrollers.includes(page) ? scrollers : [...scrollers, page];
}

@Component()
export class BlockTree extends Cossack<BlockTreeProps> {
    @ClientState() private collapsed: Record<string, boolean> = {};
    @ClientState() private pendingRemove: string | null = null;
    @ClientState() private drag: Drag | null = null;
    private pointer: { id: number; x: number; y: number; depth: number } | null = null;
    /** The listeners are on the window because a re-render can remove the handle that started the drag. */
    private listeners: { move(event: PointerEvent): void; up(event: PointerEvent): void; cancel(): void; key(event: KeyboardEvent): void } | null = null;
    private last: { x: number; y: number } | null = null;
    private scrollers: Element[] = [];
    private scrollFrame = 0;
    private headers = new Map<string, HTMLElement>();
    private handles = new Map<string, HTMLElement>();

    private option(type: string): BlockOption | undefined {
        return this.props.options.find(option => option.name === type);
    }

    private get tree(): EditorBlock[] {
        return this.drag?.blocks ?? this.props.blocks;
    }

    private get startCollapsed(): boolean {
        return this.props.expanded !== true;
    }

    private isCollapsed(block: EditorBlock, option: BlockOption | undefined): boolean {
        return !!option?.children && (this.collapsed[block._id] ?? this.startCollapsed) && !this.errorPath.has(block._id) && !this.dropPath.has(block._id);
    }

    private dropPath = new Set<string>();

    private ancestors(blocks: readonly EditorBlock[], id: string): string[] {
        const places = placeBlocks(blocks);
        const path: string[] = [];
        for (let parent = places.find(place => place.block._id === id)?.parent ?? null; parent; parent = places.find(place => place.block._id === parent)?.parent ?? null) path.unshift(parent);
        return path;
    }

    private fits(next: readonly EditorBlock[]): boolean {
        const pinned = this.props.pinned ?? [];
        const allowed = this.props.allowed;
        if (allowed.length && next.some(block => !allowed.includes(block.type) && !pinned.includes(block._id) && !this.props.blocks.some(entry => entry._id === block._id))) return false;
        if (!pinned.length) return true;
        const where = (blocks: readonly EditorBlock[]) => new Map(placeBlocks(blocks).filter(place => pinned.includes(place.block._id)).map(place => [place.block._id, `${place.parent}:${place.index}`]));
        const after = where(next);
        return [...where(this.props.blocks)].every(([id, place]) => after.get(id) === place);
    }

    private errorPath = new Set<string>();
    private scrolledTo = '';

    @Client()
    private revealError() {
        const error = this.props.error;
        const target = blockErrorTarget(error);
        if (!target || !error || this.scrolledTo === error) return;
        this.scrolledTo = error;
        requestAnimationFrame(() => this.headers.get(target.id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    }

    @Client()
    private add(parent: string | null, type: string, variation?: string) {
        const block = newBlock(type, this.props.options, blockId, variation);
        if (!block) return;
        this.collapsed = { ...this.collapsed, [block._id]: false };
        this.props.onChange(insertBlock(this.props.blocks, parent, block));
        const option = this.props.options.find(entry => entry.name === type);
        if (option && this.props.onEdit && (option.fields.some(field => field.kind !== 'richtext') || this.props.form || this.props.fieldGroup)) {
            const edit = this.props.onEdit;
            requestAnimationFrame(() => {
                edit(block._id);
                setTimeout(() => {
                    const dialog = document.querySelector<HTMLElement>('dialog[open]');
                    if (dialog) getTabbable(dialog).find(element => element.matches('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]'))?.focus();
                }, 150);
            });
        }
    }

    @Client()
    private shift(id: string, move: BlockMove, into?: string) {
        const next = shiftBlock(this.props.blocks, id, move, declarationsOf(this.props.options));
        if (next !== this.props.blocks && this.fits(next)) {
            if (into) this.collapsed = { ...this.collapsed, [into]: false };
            this.props.onChange([...next]);
            requestAnimationFrame(() => this.handles.get(id)?.focus());
        }
    }

    @Client()
    private remove(id: string) {
        this.pendingRemove = null;
        this.props.onChange(removeBlock(this.props.blocks, id));
    }

    @Client()
    private duplicate(id: string, parent: string | null, index: number) {
        const block = placeBlocks(this.props.blocks).find(place => place.block._id === id)?.block;
        if (!block) return;
        const copy = cloneBlocks([block])[0]!;
        const next = insertBlock(this.props.blocks, parent, copy, index + 1);
        if (this.fits(next)) {
            this.props.onChange(next);
            requestAnimationFrame(() => this.handles.get(copy._id)?.focus());
        }
    }

    private moreMenu(block: EditorBlock, label: string, prefix: string, can: { devices: boolean; hide: readonly Breakpoint[]; up: boolean; down: boolean; out: boolean; into: string | undefined; duplicate: boolean; parent: string | null; index: number }): TemplateResult {
        const item = (name: string, text: string, run: () => void, enabled: boolean, options: { checked?: boolean } = {}) => html`<button type="button" role="menuitem" tabindex="-1" ?disabled=${!enabled} aria-label=${`${text} ${label}`}
            aria-pressed=${options.checked === undefined ? undefined : options.checked ? 'true' : 'false'}
            class=${`flex w-full items-center gap-2 rounded-sm border-none bg-transparent px-2 py-1.5 text-left text-sm cursor-pointer hover:bg-muted disabled:cursor-default disabled:opacity-40 [&_svg]:size-4 ${options.checked ? 'text-destructive' : 'text-foreground'}`}
            @click=${run}>${component(Icon, { entry: icon(name), size: 16 })}<span class="flex-1">${text}</span>${options.checked ? html`<span aria-hidden="true" class="text-xs">${__('Hidden')}</span>` : null}</button>`;
        const separator = html`<hr role="separator" class="-mx-1 my-1 border-t border-border">`;
        return component(DropdownMenu, { id: `${prefix}-more`, side: 'bottom', align: 'end', 'aria-label': `${__('More actions for')} ${label}`, title: __('More'),
            class: 'inline-flex h-7 shrink-0 items-center justify-center px-1.5 rounded border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4',
            trigger: component(Icon, { entry: icon('menu-dots'), size: 16 }) }, html`
            ${can.devices ? html`${BREAKPOINTS.map(breakpoint => {
                const hidden = can.hide.includes(breakpoint);
                const device = __(BREAKPOINT_DEVICES[breakpoint].label);
                return item(BREAKPOINT_DEVICES[breakpoint].icon, hidden ? `${__('Show on')} ${device}` : `${__('Hide on')} ${device}`, () => this.toggleHide(block._id, breakpoint), true, { checked: hidden });
            })}${separator}` : null}
            ${item('arrow-up', __('Move up'), () => this.shift(block._id, 'up'), can.up)}
            ${item('arrow-down', __('Move down'), () => this.shift(block._id, 'down'), can.down)}
            ${item('arrow-left', __('Move out'), () => this.shift(block._id, 'out'), can.out)}
            ${item('arrow-right', __('Move in'), () => this.shift(block._id, 'in', can.into), !!can.into)}
            ${can.duplicate ? html`${separator}${item('copy', __('Duplicate'), () => this.duplicate(block._id, can.parent, can.index), true)}` : null}`);
    }

    @Client()
    private setValue(id: string, key: string, value: unknown) {
        this.props.onChange(updateBlock(this.props.blocks, id, block => ({ ...block, data: { ...block.data, [key]: value } })));
    }

    @Client()
    private toggleHide(id: string, breakpoint: Breakpoint) {
        this.props.onChange(updateBlock(this.props.blocks, id, block => {
            const hide = block.layout?.hide ?? [];
            const next = hide.includes(breakpoint) ? hide.filter(entry => entry !== breakpoint) : [...BREAKPOINTS].filter(entry => entry === breakpoint || hide.includes(entry));
            return { ...block, layout: { ...block.layout, hide: next } };
        }));
    }

    @Client()
    private toggleCollapsed(id: string) {
        this.collapsed = { ...this.collapsed, [id]: !(this.collapsed[id] ?? this.startCollapsed) };
    }

    @Client()
    private collapseAll(collapsed: boolean) {
        this.collapsed = Object.fromEntries(this.containers().map(block => [block._id, collapsed]));
    }

    private containers(): EditorBlock[] {
        return placeBlocks(this.props.blocks).map(place => place.block).filter(block => !!this.option(block.type)?.children);
    }

    @Client()
    private startDrag(event: PointerEvent, id: string) {
        if (event.button !== 0 || this.props.lock === 'all' || this.props.pinned?.includes(id)) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        const depth = placeBlocks(this.props.blocks).find(place => place.block._id === id)?.depth ?? 0;
        this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, depth };
        this.drag = { id, blocks: this.props.blocks, depth, moved: false };
        this.props.onDrag?.(id);
        this.listen();
        // Set this after `listen`, which clears it.
        this.last = { x: event.clientX, y: event.clientY };
        this.scrollers = scrollersOf(event.currentTarget as HTMLElement);
        this.autoScroll();
    }

    @Client()
    private listen() {
        this.unlisten();
        const listeners = {
            move: (event: PointerEvent) => this.moveDrag(event), up: (event: PointerEvent) => this.endDrag(event), cancel: () => this.cancelDrag(),
            key: (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); this.cancelDrag(); } },
        };
        window.addEventListener('pointermove', listeners.move);
        window.addEventListener('pointerup', listeners.up);
        window.addEventListener('pointercancel', listeners.cancel);
        window.addEventListener('keydown', listeners.key);
        this.listeners = listeners;
    }

    @Client()
    private unlisten() {
        cancelAnimationFrame(this.scrollFrame);
        this.last = null;
        const listeners = this.listeners;
        if (!listeners) return;
        window.removeEventListener('pointermove', listeners.move);
        window.removeEventListener('pointerup', listeners.up);
        window.removeEventListener('pointercancel', listeners.cancel);
        window.removeEventListener('keydown', listeners.key);
        this.listeners = null;
    }

    @Client()
    private autoScroll() {
        cancelAnimationFrame(this.scrollFrame);
        const step = () => {
            const last = this.last;
            if (!this.drag || !last) return;
            const bottom = window.innerHeight - SCROLL_EDGE;
            const speed = Math.round(last.y < SCROLL_EDGE ? -(SCROLL_EDGE - last.y) / 3 : last.y > bottom ? (last.y - bottom) / 3 : 0);
            const scrolled = speed !== 0 && this.scrollers.some(scroller => {
                const before = scroller.scrollTop;
                scroller.scrollTop = before + speed;
                return scroller.scrollTop !== before;
            });
            if (scrolled && this.drag.moved) this.dragTo(last.x, last.y);
            this.scrollFrame = requestAnimationFrame(step);
        };
        this.scrollFrame = requestAnimationFrame(step);
    }

    @Client()
    private moveDrag(event: PointerEvent) {
        if (!this.pointer || event.pointerId !== this.pointer.id) return;
        this.last = { x: event.clientX, y: event.clientY };
        this.dragTo(event.clientX, event.clientY);
    }

    @Client()
    private dragTo(x: number, y: number) {
        const pointer = this.pointer;
        const drag = this.drag;
        if (!pointer || !drag) return;
        if (!drag.moved && Math.abs(y - pointer.y) < 4 && Math.abs(x - pointer.x) < 12) return;
        const original = placeBlocks(this.props.blocks);
        const from = original.findIndex(place => place.block._id === drag.id);
        const moving = new Set(placeBlocks([original[from]!.block]).map(place => place.block._id));
        const rest = placeBlocks(drag.blocks).filter(place => !moving.has(place.block._id));
        const depth = Math.min(Math.max(pointer.depth + Math.round((x - pointer.x) / 24), 0), BLOCK_LIMITS.depth - 1);
        let to: number | null = null;
        for (const [index, place] of rest.entries()) {
            const rect = this.headers.get(place.block._id)?.getBoundingClientRect();
            if (!rect || y < rect.top || y > rect.bottom) continue;
            to = y < rect.top + rect.height / 2 ? index : index + 1;
            break;
        }
        if (to === null) { if (!drag.moved) this.drag = { ...drag, moved: true }; return; }
        const reordered = reorderBlocks(this.props.blocks, from, to, depth, declarationsOf(this.props.options));
        const next = this.fits(reordered) ? reordered : [...this.props.blocks];
        if (treeShape(next) !== treeShape(drag.blocks) || !drag.moved) this.drag = { ...drag, blocks: next, depth, moved: true };
    }

    @Client()
    private endDrag(event: PointerEvent) {
        const drag = this.drag;
        if (!this.pointer || event.pointerId !== this.pointer.id) return;
        this.unlisten();
        this.pointer = null;
        this.drag = null;
        this.props.onDrag?.(null);
        if (drag?.moved && treeShape(drag.blocks) !== treeShape(this.props.blocks)) {
            const opened = this.ancestors(drag.blocks, drag.id);
            if (opened.length) this.collapsed = { ...this.collapsed, ...Object.fromEntries(opened.map(id => [id, false])) };
            this.props.onChange(drag.blocks);
            requestAnimationFrame(() => this.handles.get(drag.id)?.focus());
        }
    }

    @Client()
    private cancelDrag() {
        this.unlisten();
        this.pointer = null;
        this.drag = null;
        this.props.onDrag?.(null);
    }

    @Client()
    private handleKey(event: KeyboardEvent, id: string) {
        if (event.key === 'Escape' && this.drag) { this.cancelDrag(); return; }
        if (this.props.lock === 'all' || this.props.pinned?.includes(id)) return;
        const move = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'out', ArrowRight: 'in' } as const)[event.key as 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'];
        if (!move) return;
        event.preventDefault();
        this.shift(id, move);
    }

    private fields(block: EditorBlock, option: BlockOption, only?: readonly EditorField[]): TemplateResult {
        const runs: EditorField[][] = [];
        for (const field of only ?? option.fields) {
            const last = runs.at(-1);
            if (SHORT_KINDS.has(field.kind) && last && SHORT_KINDS.has(last[0]!.kind)) last.push(field); else runs.push([field]);
        }
        const control = (field: EditorField) => {
            const id = `${this.props.id}-${block._id}-${field.name}`;
            const fieldError = this.props.error?.includes(`${block._id}.${field.name}`) ? this.props.error : '';
            return html`<div class="min-w-0 space-y-1">
                ${field.kind === 'boolean' || field.kind === 'richtext' ? null : html`<label for=${id} class="block text-xs font-medium text-foreground">${field.label}${field.required ? ' *' : ''}</label>`}
                ${this.props.control(field, block.data[field.name], value => this.setValue(block._id, field.name, value), block, id)}
                ${field.description ? html`<p class="text-xs text-muted-foreground">${field.description}</p>` : null}
                ${fieldError ? html`<p role="alert" class="text-xs text-destructive">${fieldError}</p>` : null}
            </div>`;
        };
        return html`${runs.map(run => run.length > 1 || SHORT_KINDS.has(run[0]!.kind)
            ? html`<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">${run.map(control)}</div>` : control(run[0]!))}`;
    }

    private section(block: EditorBlock, index: number, siblings: readonly EditorBlock[], parent: EditorBlock | null, depth: number): TemplateResult {
        const option = this.option(block.type);
        const label = option?.label ?? block.type;
        const hide = block.layout?.hide ?? [];
        const ghost = this.drag?.moved && this.drag.id === block._id;
        const collapsed = this.isCollapsed(block, option);
        const held = collapsed ? placeBlocks(block.children ?? []).length : 0;
        const above = siblings[index - 1];
        const pinned = this.props.pinned?.includes(block._id) === true;
        const locked = this.props.lock === 'all' || pinned;
        const canGoIn = !ghost && !locked && !!above && !!this.option(above.type)?.children && shiftBlock(this.props.blocks, block._id, 'in', declarationsOf(this.props.options)) !== this.props.blocks;
        const target = blockErrorTarget(this.props.error);
        const error = target?.id === block._id ? describeBlockError(this.props.error!, this.props.blocks, this.props.options) : '';
        const summary = this.props.summary?.(block, option) ?? (option?.field ? (typeof block.data.description === 'string' ? block.data.description : '') : blockSummary(block, this.props.previews, option));
        const prefix = `${this.props.id}-${block._id}`;
        const inlineFields = option?.fields.filter(field => field.kind === 'richtext') ?? [];
        const data = option?.category === 'data';
        const here = this.props.editing?.[block._id] ?? [];
        return html`<section class=${`rounded-lg border bg-card ${ghost ? 'border-dashed border-primary bg-primary/5 opacity-50' : error ? 'cms-block-error border-destructive' : data ? 'border-dashed border-border' : 'border-border'}`} aria-label=${`${label} ${index + 1}`} data-block-tree-item=${block._id} style=${presenceOutline(here)}>
            <header class="flex flex-wrap items-center gap-1.5 border-b border-border px-2 py-1.5" ref=${(element: Element) => { if (element) this.headers.set(block._id, element as HTMLElement); else this.headers.delete(block._id); }}>
                <button type="button" class=${`flex h-7 w-5 shrink-0 touch-none items-center justify-center rounded border-none bg-transparent text-muted-foreground ${locked ? 'cursor-default opacity-40' : 'cursor-grab hover:bg-muted active:cursor-grabbing'}`} data-handle
                    aria-label=${pinned ? `${label}. ${__('This block stays where it is.')}` : locked ? `${label}. ${__('The template keeps this order.')}` : `${__('Move')} ${label}. ${__('Drag, or use the arrow keys.')}`} ?disabled=${locked}
                    ref=${(element: Element) => { if (element) this.handles.set(block._id, element as HTMLElement); else this.handles.delete(block._id); }}
                    @pointerdown=${(event: PointerEvent) => this.startDrag(event, block._id)}
                    @keydown=${(event: KeyboardEvent) => this.handleKey(event, block._id)}>${GRIP}</button>
                ${option?.children ? html`<button type="button" class="inline-flex h-7 w-6 shrink-0 items-center justify-center rounded border-none bg-transparent text-muted-foreground hover:bg-muted cursor-pointer [&_svg]:size-4"
                    aria-expanded=${collapsed ? 'false' : 'true'} aria-label=${`${collapsed ? __('Expand') : __('Collapse')} ${label}`} @click=${() => this.toggleCollapsed(block._id)}>
                    ${component(Icon, { entry: icon(collapsed ? 'alt-arrow-right' : 'alt-arrow-down'), size: 16 })}</button>` : null}
                <span class=${`inline-flex shrink-0 [&_svg]:size-4 ${blockIconColor(option?.category)}`}>${component(Icon, { entry: blockIcon(option?.icon), size: 16 })}</span>
                <span class="min-w-28 flex-1 truncate text-sm">
                    <span class="font-medium text-foreground">${option?.field && typeof block.data.label === 'string' && block.data.label ? block.data.label : label}</span>
                    ${option?.field ? html` <code class="text-xs text-muted-foreground">${typeof block.data.name === 'string' && block.data.name ? block.data.name : fieldName(String(block.data.label ?? ''))}</code> ${component(Badge, { variant: 'outline' }, label)}` : null}
                    ${data ? html` ${component(Badge, { variant: 'outline' }, __('Data only'))}` : null}
                    ${here.length ? html` ${presenceChip(here, __('is here'))}` : null}
                    ${this.props.notes?.[block._id] ? html` ${noteMarker(this.props.notes[block._id]!, label, () => this.props.onNotes?.(block._id))}` : null}
                    ${block.when ? html` ${component(Badge, { variant: 'outline' }, block.when.action === 'hide' ? __('Hidden if…') : __('Shown if…'))}` : null}
                    ${summary ? html`<span class="ml-2 text-muted-foreground">${summary}</span>` : null}
                    ${collapsed ? html`<span class="ml-2 text-muted-foreground">${held} ${held === 1 ? __('block') : __('blocks')}</span>` : null}
                </span>
                <span class="flex flex-wrap items-center gap-1">
                    ${hide.length && !data && this.props.devices !== false ? html`<span class="inline-flex items-center gap-0.5 text-destructive [&_svg]:size-3.5" title=${`${__('Hidden on')} ${hide.map(breakpoint => __(BREAKPOINT_DEVICES[breakpoint].label)).join(', ')}`}>
                        ${hide.map(breakpoint => component(Icon, { entry: icon(BREAKPOINT_DEVICES[breakpoint].icon), size: 14 }))}</span>` : null}
                    ${this.moreMenu(block, label, prefix, {
                        devices: !data && this.props.devices !== false, hide, up: !locked && index > 0, down: !locked && index < siblings.length - 1, out: !locked && !!parent, into: canGoIn ? above?._id : undefined,
                        duplicate: !locked && !option?.field && !!option, parent: parent?._id ?? null, index,
                    })}
                    ${option && this.props.onEdit && (option.fields.length > inlineFields.length || this.props.form || this.props.fieldGroup) ? iconButton(`${prefix}-edit`, 'pen', `${__('Edit')} ${label}`, () => this.props.onEdit!(block._id)) : null}
                    ${this.props.onNote ? iconButton(`${prefix}-note`, 'chat-round-line', `${__('Add a note on')} ${label}`, () => this.props.onNote!(block._id)) : null}
                    ${this.props.lock || pinned ? null : iconButton(`${prefix}-remove`, 'trash-bin-trash', `${__('Remove')} ${label}`, () => { this.pendingRemove = block._id; }, { danger: true })}
                </span>
            </header>
            ${collapsed || (option && !inlineFields.length && !option.children && !error) ? null : html`<div class="space-y-3 p-3">
                ${!option ? html`<p class="text-sm text-muted-foreground">${__('This block type is no longer available. Its content stays until you remove it.')}</p>`
                : inlineFields.length ? this.fields(block, option, inlineFields) : null}
                ${option?.children ? this.list(block.children ?? [], block, depth + 1) : null}
                ${error ? html`<p role="alert" class="text-xs text-destructive">${error}</p>` : null}
            </div>`}
        </section>`;
    }

    private list(blocks: readonly EditorBlock[], parent: EditorBlock | null, depth: number): TemplateResult {
        const container = parent ? this.option(parent.type) ?? null : null;
        const offered = offeredIn(this.props.options, container, this.props.allowed, this.props.form === true, this.props.fieldGroup === true);
        const full = container?.children?.max !== null && container?.children?.max !== undefined && blocks.length >= container.children.max;
        return html`<div class=${depth ? 'space-y-3 border-l-2 pl-3' : 'space-y-3'} style=${depth ? levelBorder(depth) : ''} data-block-tree-list=${parent?._id ?? ''}>
            ${blocks.length ? blocks.map((block, index) => this.section(block, index, blocks, parent, depth))
                : html`<p class="rounded-md border border-dashed border-border p-3 text-center text-sm text-muted-foreground">${parent ? __('Empty. Add a block below.') : __('No blocks yet. Add the first one below.')}</p>`}
            ${offered.length && !full && !this.props.lock ? html`<div class="flex flex-wrap items-center gap-2">
                ${component(BlockInserter, { id: `${this.props.id}-add-${parent?._id ?? 'top'}`, blocks: offered, compact: depth > 0, onPick: (type: string, variation?: string) => this.add(parent?._id ?? null, type, variation) })}
                ${!parent && this.props.onPatterns ? html`<button type="button" class="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-muted cursor-pointer [&_svg]:size-4"
                    @click=${() => this.props.onPatterns!()}>${component(Icon, { entry: icon('widget-plus'), size: 16 })}${__('Patterns')}</button>` : null}
            </div>` : null}
        </div>`;
    }

    render() {
        this.errorPath = blockErrorPath(this.props.error, this.props.blocks);
        this.dropPath = new Set(this.drag?.moved ? this.ancestors(this.drag.blocks, this.drag.id) : []);
        if (typeof window !== 'undefined') this.revealError();
        const places = placeBlocks(this.props.blocks);
        const containers = this.containers();
        const allCollapsed = containers.every(block => this.collapsed[block._id] ?? this.startCollapsed);
        const pending = this.pendingRemove ? places.find(place => place.block._id === this.pendingRemove) : undefined;
        const pendingLabel = pending ? this.option(pending.block.type)?.label ?? pending.block.type : '';
        const held = pending ? placeBlocks([pending.block]).length - 1 : 0;
        return html`<div class="space-y-2">
            ${containers.length ? html`<p class="flex justify-end text-xs"><button type="button" class="border-none bg-transparent text-muted-foreground hover:text-foreground cursor-pointer" @click=${() => this.collapseAll(!allCollapsed)}>${allCollapsed ? __('Expand all') : __('Collapse all')}</button></p>` : null}
            ${this.list(this.tree, null, 0)}
            ${component(AlertDialog, {
                id: `${this.props.id}-remove-dialog`, open: pending !== undefined, title: `${__('Remove')} ${pendingLabel}?`,
                description: held ? `${__('The block and the')} ${held} ${held === 1 ? __('block inside it are removed.') : __('blocks inside it are removed.')}` : __('The block and what it holds are removed from this entry.'),
                cancelLabel: __('Cancel'), actionLabel: __('Remove'), actionVariant: 'destructive',
                onAction: () => { if (this.pendingRemove) this.remove(this.pendingRemove); }, onOpenChange: () => { this.pendingRemove = null; },
            })}
        </div>`;
    }
}
