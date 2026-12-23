import type { TemplateResult } from '@cossackframework/renderer';
import type { ArchiveContext } from '@cossackframework/cms';
import { list } from '../parts/list';

export default function home({ view }: ArchiveContext): TemplateResult {
    return list(view, __('Nothing published yet.'));
}
