/** Parts of a list page: table, filters, footer, row actions and bulk actions.
The filters are a GET form, so the address keeps them. */
import { component, html, ifDefined, type TemplateResult } from '@cossackframework/renderer';
import type { IconEntry } from '@cossackframework/solar-icons/types';
import { MagnifierIconLine } from '@cossackframework/solar-icons/magnifier';
import { Badge } from '../../components/Badge.js';
import { Button } from '../../components/Button.js';
import { Card, CardBody } from '../../components/Card.js';
import { Checkbox } from '../../components/Checkbox.js';
import { Input } from '../../components/Input.js';
import { NativeSelect } from '../../components/NativeSelect.js';
import { Pagination } from '../../components/Pagination.js';
import { Icon } from '../../icons/Icon.js';

export function toggleSelected(selected: readonly string[], id: string, checked: boolean): string[] {
    return checked ? [...new Set([...selected, id])] : selected.filter(entry => entry !== id);
}

export function selectAllBox(ids: readonly string[], selected: readonly string[], change: (ids: string[]) => void, label = 'Select all'): TemplateResult {
    const all = ids.length > 0 && ids.every(id => selected.includes(id));
    return component(Checkbox, { checked: all, indeterminate: !all && ids.some(id => selected.includes(id)), disabled: ids.length === 0, 'aria-label': label,
        '@change': (event: Event) => change((event.target as HTMLInputElement).checked ? [...ids] : []) });
}

export function selectBox(id: string, label: string, selected: readonly string[], change: (ids: string[]) => void): TemplateResult {
    return component(Checkbox, { checked: selected.includes(id), 'aria-label': label,
        '@change': (event: Event) => change(toggleSelected(selected, id, (event.target as HTMLInputElement).checked)) });
}

export interface BulkChoice {
    key: string;
    label: string;
    confirm?: string;
}

export interface BulkBarLabels {
    /** Name and empty choice of the select. Default: "Bulk actions". */
    bulkActions?: string;
    /** Default: "Apply". */
    apply?: string;
    /** Text after the number of selected rows. Default: "selected". */
    selected?: string;
}

export interface BulkBarOptions {
    /** Unique per bar, such as `bulk-top`. */
    id: string;
    choices: readonly BulkChoice[];
    /** Key of the chosen action, or empty. */
    value: string;
    count: number;
    choose(key: string): void;
    apply(): void;
    labels?: BulkBarLabels;
}

export function bulkBar(options: BulkBarOptions): TemplateResult {
    const { bulkActions = 'Bulk actions', apply = 'Apply', selected = 'selected' } = options.labels ?? {};
    return html`<div class="flex flex-wrap items-center gap-2" data-bulk-bar>
        <div class="w-44">${component(NativeSelect, { id: options.id, size: 'sm', 'aria-label': bulkActions, '@change': (event: Event) => options.choose((event.target as HTMLSelectElement).value) }, html`
            <option value="" ?selected=${!options.value}>${bulkActions}</option>
            ${options.choices.map(choice => html`<option value=${choice.key} ?selected=${options.value === choice.key}>${choice.label}</option>`)}`)}</div>
        ${component(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: !options.value || !options.count, '@click': () => options.apply() }, apply)}
        ${options.count ? html`<span class="text-xs text-muted-foreground">${options.count} ${selected}</span>` : null}
    </div>`;
}

export interface ListColumn<T> {
    /** Header text. Empty for a column of controls. */
    label: string | TemplateResult;
    cell(row: T): unknown;
    /** Classes of the header and the cells. */
    class?: string;
    /** Current sort order, for `aria-sort`. Pass a link as the label to make the header sortable. */
    sort?: 'ascending' | 'descending' | 'none';
}

export interface ListSelection<T> {
    selected: readonly string[];
    /** Keys of the rows with a checkbox. Default: all. */
    selectable?: readonly string[];
    label(row: T): string;
    change(ids: string[]): void;
    /** Name of the header checkbox. Default: "Select all". */
    selectAllLabel?: string;
}

export interface ListTableOptions<T> {
    rows: readonly T[];
    key(row: T): string;
    /** Columns in order. Falsy entries are skipped. */
    columns: readonly (ListColumn<T> | false | null | undefined)[];
    /** Adds row checkboxes and a "select all" box. */
    selection?: ListSelection<T>;
    /** Accessible name of the table. Not visible. */
    caption?: string;
    /** Shown when there are no rows. Default: "Nothing found." */
    empty?: string | TemplateResult;
    /** Data attribute with the row key. Default: `data-row`. */
    rowAttribute?: string;
}

const SEARCH_ICON: IconEntry = { line: MagnifierIconLine };

const TH = 'px-3 py-2 font-medium';
const TD = 'px-3 py-2';

export function listTable<T>(options: ListTableOptions<T>): TemplateResult {
    const columns = options.columns.filter((column): column is ListColumn<T> => !!column);
    const selection = options.selection;
    const selectable = selection ? selection.selectable ?? options.rows.map(options.key) : [];
    const attribute = options.rowAttribute ?? 'data-row';
    return component(Card, {}, component(CardBody, { class: 'p-0' }, html`
        <div class="overflow-x-auto">
            <table class="w-full text-sm">
                ${options.caption ? html`<caption class="sr-only">${options.caption}</caption>` : null}
                <thead><tr class="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    ${selection ? html`<th class="w-10 px-3 py-2">${selectAllBox(selectable, selection.selected, ids => selection.change(ids), selection.selectAllLabel)}</th>` : null}
                    ${columns.map(column => html`<th class=${`${TH} ${column.class ?? ''}`} aria-sort=${column.sort ?? 'none'}>${column.label}</th>`)}
                </tr></thead>
                <tbody>${options.rows.map(row => {
                    const key = options.key(row);
                    const chosen = selection?.selected.includes(key) === true;
                    return html`<tr class=${`group border-b border-border last:border-0 align-top ${chosen ? 'bg-primary/5' : ''}`} ...=${{ [attribute]: key }}>
                        ${selection ? html`<td class=${TD}>${selectable.includes(key) ? selectBox(key, selection.label(row), selection.selected, ids => selection.change(ids)) : null}</td>` : null}
                        ${columns.map(column => html`<td class=${`${TD} ${column.class ?? ''}`}>${column.cell(row)}</td>`)}
                    </tr>`;
                })}</tbody>
            </table>
            ${options.rows.length ? null : html`<p data-empty class="px-3 py-8 text-center text-sm text-muted-foreground">${options.empty ?? 'Nothing found.'}</p>`}
        </div>`));
}

export interface ListFiltersOptions {
    /** Address of the list. The form uses GET. */
    action: string;
    /** Values sent as hidden inputs, such as the sort. */
    hidden?: Readonly<Record<string, string>>;
    /** Query name, value and placeholder of the search box. */
    search: { name: string; value: string; placeholder: string };
    /** Filters before the search box. */
    filters?: TemplateResult | null;
    id?: string;
    /** Button text. Default: "Filter". */
    filterLabel?: string;
    /** Default: the Solar magnifier. */
    searchIcon?: IconEntry;
    /** Text of a link that clears the search and filters but keeps `hidden`. Without it there is no link. */
    clearLabel?: string;
}

function clearHref(action: string, hidden: Readonly<Record<string, string>> = {}): string {
    const params = new URLSearchParams(Object.entries(hidden).filter(([, value]) => value !== ''));
    const query = params.toString();
    return query ? `${action}${action.includes('?') ? '&' : '?'}${query}` : action;
}

export function listFilters(options: ListFiltersOptions): TemplateResult {
    return html`<form method="get" action=${options.action} class="flex flex-wrap items-center gap-2" role="search" id=${ifDefined(options.id)}>
        ${Object.entries(options.hidden ?? {}).filter(([, value]) => value !== '').map(([name, value]) => html`<input type="hidden" name=${name} value=${value}>`)}
        ${options.filters ?? null}
        <div class="relative w-64 max-w-full">
            <span aria-hidden="true" class="pointer-events-none absolute left-2.5 top-1/2 inline-flex -translate-y-1/2 text-muted-foreground [&_svg]:size-4">${component(Icon, { entry: options.searchIcon ?? SEARCH_ICON, size: 16 })}</span>
            ${component(Input, { type: 'search', name: options.search.name, value: options.search.value, size: 'sm', class: 'pl-8', placeholder: options.search.placeholder, 'aria-label': options.search.placeholder })}
        </div>
        ${component(Button, { type: 'submit', size: 'sm', variant: 'outline' }, options.filterLabel ?? 'Filter')}
        ${options.clearLabel && options.search.value ? html`<a href=${clearHref(options.action, options.hidden)} data-clear-filters class="text-sm text-primary no-underline hover:underline">${options.clearLabel}</a>` : null}
    </form>`;
}

export interface ListFooterLabels {
    /** Text after a count of one. Default: "item". */
    item?: string;
    /** Text after other counts. Default: "items". */
    items?: string;
    /** Accessible name. Default: "Pagination". */
    pagination?: string;
    /** Default: "Previous page". */
    previous?: string;
    /** Default: "Next page". */
    next?: string;
    page?(page: number): string;
}

export interface ListFooterOptions {
    total: number;
    page: number;
    totalPages: number;
    /** Shows the count as `20+`. */
    more?: boolean;
    href(page: number): string;
    labels?: ListFooterLabels;
}

export function listFooter(options: ListFooterOptions): TemplateResult {
    const { item = 'item', items = 'items', pagination = 'Pagination', previous = 'Previous page', next = 'Next page', page = (number: number) => `Page ${number}` } = options.labels ?? {};
    return html`<div class="flex flex-col items-center justify-between gap-3 sm:flex-row">
        <p class="text-xs text-muted-foreground">${options.total}${options.more ? '+' : ''} ${options.total === 1 && !options.more ? item : items}</p>
        ${options.totalPages > 1 ? component(Pagination, {
            page: options.page, totalPages: options.totalPages, label: pagination, previousLabel: previous, nextLabel: next,
            pageLabel: page, href: (number: number) => options.href(number),
        }) : null}
    </div>`;
}

export interface RowAction {
    /** Unique on the page. */
    id: string;
    label: string;
    href?: string;
    run?(): void;
    danger?: boolean;
}

export function rowActions(actions: readonly RowAction[]): TemplateResult {
    const separator = html`<span aria-hidden="true" class="text-muted-foreground">|</span>`;
    return html`<div class="mt-1 flex flex-wrap items-center gap-2 text-xs opacity-80 group-hover:opacity-100 focus-within:opacity-100" data-quick-actions>${actions.flatMap((action, index) => {
        const tone = action.danger ? 'text-destructive' : 'text-primary';
        const control = action.href
            ? html`<a href=${action.href} id=${action.id} class=${`${tone} no-underline hover:underline`}>${action.label}</a>`
            : html`<button type="button" id=${action.id} class=${`${tone} cursor-pointer border-none bg-transparent p-0 text-xs hover:underline`} @click=${() => action.run?.()}>${action.label}</button>`;
        return index ? [separator, control] : [control];
    })}</div>`;
}

export function countBadge(count: number): TemplateResult {
    if (!count) return html``;
    return html`<span class="ml-1.5 inline-flex align-middle">${component(Badge, { variant: 'default' }, String(count))}</span>`;
}

export function tabFromQuery<T extends string>(query: string | undefined, values: readonly T[]): T {
    return values.find(value => value === query) ?? values[0]!;
}

/** Keeps the open tab in the address. Does nothing on the server. */
export function rememberTab(value: string, values: readonly string[], name = 'tab'): void {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (value === values[0]) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    window.history.replaceState(window.history.state, '', url);
}
