import type { TemplateResult } from '@cossackframework/renderer';
import * as blocks from '@cossackframework/ui/blocks';
import type { BulkBarOptions } from '@cossackframework/ui/blocks';

export type { BulkChoice } from '@cossackframework/ui/blocks';
export { toggleSelected } from '@cossackframework/ui/blocks';

export function selectAllBox(ids: readonly string[], selected: readonly string[], change: (ids: string[]) => void): TemplateResult {
    return blocks.selectAllBox(ids, selected, change, __('Select all'));
}

export function selectBox(id: string, label: string, selected: readonly string[], change: (ids: string[]) => void): TemplateResult {
    return blocks.selectBox(id, `${__('Select')} ${label}`, selected, change);
}

export function bulkBar(options: Omit<BulkBarOptions, 'labels'>): TemplateResult {
    return blocks.bulkBar({ ...options, labels: { bulkActions: __('Bulk actions'), apply: __('Apply'), selected: __('selected') } });
}
