import { Client, Cossack, Page, Server, State, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { AlertDialog, Badge, NativeSelect } from '@cossackframework/ui';
import { linkButton, notice, pageHeader } from '@cossackframework/ui/blocks';
import { component, html, type TemplateResult } from '@cossackframework/renderer';
import { bulkBar } from '#app/dashboard/bulk';
import { listFilters, listFooter, listTable, rowActions, type ListColumn } from '#app/dashboard/list-table';
import { deleteResourceRows, listResource, requireResource, type ResourceCell, type ResourceFieldView, type ResourceList, type ResourceQuery, type ResourceRow } from '#app/services/resources';

const FILTER = 'filter_';

@Page({ transport: 'http', middlewares: [requireResource] })
export default class ResourcePage extends Cossack {
    @State() list: ResourceList | null = null;
    @State() query: ResourceQuery = {};
    @State() message = '';
    @State() error = '';
    @State() selected: string[] = [];
    @State() action = '';
    @State() pending: { ids: string[]; title: string } | null = null;

    @Server()
    async init() {
        const query = this.c.req.query();
        this.query = {
            search: query.search?.trim() ?? '', page: Number(query.page) || 1, sort: query.sort?.replace(/^-/, '') ?? '', descending: query.sort?.startsWith('-') === true,
            filters: Object.fromEntries(Object.entries(query).filter(([key]) => key.startsWith(FILTER)).map(([key, value]) => [key.slice(FILTER.length), value ?? ''])),
        };
        this.list = await listResource(this.c, this.query);
    }

    @Server({ input: input.args(input.array(input.string({ minLength: 1, maxLength: 2000 }))) })
    async remove(ids: string[]) {
        this.message = '';
        this.error = '';
        try {
            const count = await deleteResourceRows(this.c, ids);
            this.message = count === 1 ? __('Deleted.') : `${count} ${__('deleted.')}`;
        } catch (error) {
            this.error = error instanceof Error && error.name === 'ClientVisibleError' ? error.message : __('This could not be deleted.');
            if (!(error instanceof Error && error.name === 'ClientVisibleError')) console.error(error);
        }
        this.selected = [];
        this.action = '';
        this.list = await listResource(this.c, this.query);
    }

    @Client()
    async confirm() {
        const { pending } = this;
        this.pending = null;
        if (pending) await this.remove(pending.ids);
    }

    private href(change: { page?: number; sort?: string }): string {
        const params = new URLSearchParams();
        if (this.query.search) params.set('search', this.query.search);
        for (const [key, value] of Object.entries(this.query.filters ?? {})) if (value) params.set(FILTER + key, value);
        const sort = change.sort ?? this.sortParam();
        if (sort) params.set('sort', sort);
        if (change.page && change.page > 1) params.set('page', String(change.page));
        const text = params.toString();
        return `/dashboard/${this.list!.view.name}${text ? `?${text}` : ''}`;
    }

    private sortParam(): string {
        const { sort, descending } = this.list!;
        return sort ? `${descending ? '-' : ''}${sort}` : '';
    }

    private cell(field: ResourceFieldView, value: ResourceCell): unknown {
        if (value === null || value === '') return html`<span class="text-muted-foreground">—</span>`;
        if (typeof value === 'object') return value.href ? html`<a href=${value.href} class="text-foreground hover:text-primary">${value.title}</a>` : value.title;
        if (typeof value === 'boolean') return value ? __('Yes') : __('No');
        if (field.type === 'select') return component(Badge, { variant: 'secondary' }, field.options?.find(option => option.value === value)?.label ?? String(value));
        if (field.type === 'datetime') return html`<time datetime=${String(value)} class="whitespace-nowrap">${String(value).slice(0, 16).replace('T', ' ')}</time>`;
        return String(value);
    }

    private columns(list: ResourceList): ListColumn<ResourceRow>[] {
        const { view } = list;
        return list.columns.map((field, index): ListColumn<ResourceRow> => {
            const active = list.sort === field.key;
            return {
                label: field.sortable ? html`<a href=${this.href({ sort: active && !list.descending ? `-${field.key}` : field.key })} class="text-muted-foreground no-underline hover:text-foreground">${field.label}${active ? html`<span aria-hidden="true"> ${list.descending ? '↓' : '↑'}</span>` : null}</a>` : field.label,
                sort: active ? list.descending ? 'descending' : 'ascending' : 'none',
                ...(index ? { class: field.type === 'number' ? 'tabular-nums' : 'text-muted-foreground' } : {}),
                cell: row => index ? this.cell(field, row.cells[field.key] ?? null) : html`
                    <a href=${`/dashboard/${view.name}/${encodeURIComponent(row.id)}`} class="font-medium text-foreground no-underline hover:text-primary">${typeof row.cells[field.key] === 'object' || row.cells[field.key] === '' ? row.title : this.cell(field, row.cells[field.key] ?? null)}</a>
                    ${rowActions([
                        { id: `row-${row.id}-open`, label: view.can.update ? __('Edit') : __('View'), href: `/dashboard/${view.name}/${encodeURIComponent(row.id)}` },
                        ...(view.can.delete ? [{ id: `row-${row.id}-delete`, label: __('Delete'), danger: true, run: () => { this.pending = { ids: [row.id], title: row.title }; } }] : []),
                    ])}`,
            };
        });
    }

    private filters(list: ResourceList): TemplateResult | null {
        if (!list.filters.length) return null;
        return html`${list.filters.map(field => {
            const value = this.query.filters?.[field.key] ?? '';
            const options = field.type === 'boolean' ? [{ value: 'true', label: __('Yes') }, { value: 'false', label: __('No') }] : field.options ?? [];
            return html`<div class="w-44">${component(NativeSelect, { name: FILTER + field.key, size: 'sm', 'aria-label': field.label }, html`
                <option value="" ?selected=${!value}>${field.label}: ${__('all')}</option>
                ${options.map(option => html`<option value=${option.value} ?selected=${option.value === value}>${option.label}</option>`)}`)}</div>`;
        })}`;
    }

    head(): HeadValue {
        return { title: this.list?.view.label ?? '' };
    }

    render() {
        const { list } = this;
        if (!list) return html`<div class="text-sm text-muted-foreground">${__('Loading…')}</div>`;
        const { view } = list;
        const filtered = !!this.query.search || Object.values(this.query.filters ?? {}).some(Boolean);
        return html`
            <div class="space-y-6">
                ${pageHeader(view.label, { titleActions: view.can.create ? linkButton(__('Add new'), `/dashboard/${view.name}/new`, 'primary', { size: 'sm' }) : null })}
                ${this.message && !this.error ? notice(this.message, 'success') : null}
                ${this.error ? notice(this.error, 'error') : null}
                <div class="flex flex-wrap items-center justify-between gap-3">
                    ${view.can.delete ? bulkBar({
                        id: 'bulk-top', choices: [{ key: 'delete', label: __('Delete') }], value: this.action, count: this.selected.length,
                        choose: key => { this.action = key; },
                        apply: () => { this.pending = { ids: this.selected, title: `${this.selected.length} ${__('selected')}` }; },
                    }) : null}
                    ${view.searchable || list.filters.length ? listFilters({
                        action: `/dashboard/${view.name}`, hidden: { sort: this.sortParam() }, filters: this.filters(list),
                        search: { name: 'search', value: this.query.search ?? '', placeholder: `${__('Search')} ${view.label.toLowerCase()}` },
                        ...(filtered ? { clearLabel: __('Clear') } : {}),
                    }) : null}
                </div>
                ${listTable<ResourceRow>({
                    rows: list.rows, key: row => row.id, caption: view.label, columns: this.columns(list),
                    empty: filtered ? __('Nothing matches this search.') : __('There is nothing here yet.'),
                    ...(view.can.delete ? { selection: { selected: this.selected, label: (row: ResourceRow) => row.title, change: (ids: string[]) => { this.selected = ids; } } } : {}),
                })}
                ${listFooter({ total: list.total, page: list.page, totalPages: list.pages, href: page => this.href({ page }) })}
                ${component(AlertDialog, {
                    id: 'delete-row-dialog', open: this.pending !== null, title: __('Delete?'),
                    description: this.pending ? `${this.pending.title}. ${__('This action cannot be undone.')}` : '',
                    cancelLabel: __('Cancel'), actionLabel: __('Delete'), actionVariant: 'destructive',
                    onAction: () => this.confirm(), onOpenChange: () => { this.pending = null; },
                })}
            </div>`;
    }
}
