import { translationGroupOf } from '../collections';
import { CmsError } from '../errors';
import { recordTitle } from '../forms';
import type { MenuItem, ResolvedMenuItem } from '../menus';
import { ANONYMOUS } from '../permissions';
import type { RecordShape } from '../records';
import type { HostKernel } from './kernel';

export async function resolveMenu(kernel: HostKernel, items: readonly MenuItem[], locale?: string): Promise<ResolvedMenuItem[]> {
    const languages = await kernel.host.languages.get();
    const translate = Boolean(locale && languages.multilingual);
    const entries = new Map<string, Set<string>>();
    const terms = new Set<string>();
    const collect = (list: readonly MenuItem[]) => {
        for (const item of list) {
            if (item.kind === 'entry' && item.collection && item.entry) entries.set(item.collection, (entries.get(item.collection) ?? new Set()).add(item.entry));
            if (item.kind === 'term' && item.term) terms.add(item.term);
            collect(item.children);
        }
    };
    collect(items);
    const found = new Map<string, { title: string; url: string | null }>();
    for (const [name, ids] of entries) {
        const collection = kernel.definitions.collections.get(name);
        if (!collection) continue;
        try {
            const records = await kernel.definitions.repository(`cms/${name}`).getMany([...ids], { principal: ANONYMOUS });
            const shown = new Map<string, RecordShape>();
            const translations = translate ? await kernel.host.entries.translationsOf(collection, [...records.values()]) : null;
            for (const record of records.values()) shown.set(record.id, translations?.get(translationGroupOf(record))?.get(locale!) ?? record);
            const urls = await kernel.host.entries.urls(collection, [...shown.values()]);
            for (const [id, record] of shown) found.set(`${name}:${id}`, { title: recordTitle(record, 'title'), url: urls.get(record.id) ?? null });
        } catch (error) {
            if (!(error instanceof CmsError)) throw error;
        }
    }
    const termRows = terms.size ? await kernel.host.taxonomies.getMany([...terms]) : new Map();
    const archives = new Map<string, string | null>();
    const visitArchives = async (list: readonly MenuItem[]): Promise<void> => {
        for (const item of list) {
            const collection = item.kind === 'archive' && item.collection ? kernel.definitions.collections.get(item.collection) : undefined;
            if (collection && !archives.has(collection.name)) archives.set(collection.name, await kernel.host.collections.archiveUrl(collection, translate ? locale : null));
            await visitArchives(item.children);
        }
    };
    await visitArchives(items);
    const resolve = (list: readonly MenuItem[]): ResolvedMenuItem[] => list.flatMap(item => {
        const children = resolve(item.children);
        let target: { title: string; url: string | null } | undefined;
        if (item.kind === 'link') target = { title: item.label, url: item.url ?? null };
        else if (item.kind === 'heading') target = { title: item.label, url: null };
        else if (item.kind === 'entry') target = found.get(`${item.collection}:${item.entry}`);
        else if (item.kind === 'archive') {
            const collection = item.collection ? kernel.definitions.collections.get(item.collection) : undefined;
            const url = collection ? archives.get(collection.name) : null;
            target = collection && url ? { title: collection.label, url } : undefined;
        } else {
            const term = termRows.get(item.term ?? '');
            const taxonomy = term && term.taxonomy === item.taxonomy ? kernel.definitions.taxonomies.get(term.taxonomy) : undefined;
            target = term && taxonomy?.path ? { title: term.name, url: `${translate ? kernel.host.languages.prefix(locale, languages) : ''}/${taxonomy.path}/${term.slug}` } : undefined;
        }
        if (!target || (!target.url && item.kind !== 'heading')) return children;
        return [Object.freeze({ id: item.id, label: item.label || target.title, url: target.url, newTab: item.newTab === true, kind: item.kind, description: item.description ?? '',
            className: item.className ?? '', attributes: Object.freeze({ ...item.attributes }), meta: Object.freeze({ ...item.meta }), panel: item.panel || null, children: Object.freeze(children) })];
    });
    return resolve(items);
}
