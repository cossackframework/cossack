import type { TemplateResult } from '@cossackframework/renderer';
import * as blocks from '@cossackframework/ui/blocks';
import type { ListFiltersOptions, ListFooterOptions, ListTableOptions } from '@cossackframework/ui/blocks';
import { shellIcons } from './icons';

export type { ListColumn, RowAction } from '@cossackframework/ui/blocks';
export { rowActions } from '@cossackframework/ui/blocks';

export function listTable<T>(options: ListTableOptions<T>): TemplateResult {
    const selection = options.selection && { ...options.selection, selectAllLabel: __('Select all'), label: (row: T) => `${__('Select')} ${options.selection!.label(row)}` };
    return blocks.listTable({ ...options, selection, empty: options.empty ?? __('Nothing found.') });
}

export function listFilters(options: ListFiltersOptions): TemplateResult {
    return blocks.listFilters({ filterLabel: __('Filter'), searchIcon: shellIcons().search, ...options });
}

export function listFooter(options: Omit<ListFooterOptions, 'labels'>): TemplateResult {
    return blocks.listFooter({ ...options, labels: { item: __('item'), items: __('items'), pagination: __('Pagination'), previous: __('Previous page'), next: __('Next page'),
        page: (page: number) => `${__('Page')} ${page}` } });
}
