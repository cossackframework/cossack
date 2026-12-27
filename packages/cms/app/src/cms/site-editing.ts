import { CmsError, hasPermission, PERMISSIONS, recordTitle, type Block, type CollectionDefinition, type EntryView, type Principal, type RecordShape, type RichTextDoc } from '@cossackframework/cms';
import { flattenBlocks, participantColor, richTextBlocks } from '@cossackframework/cms/internal';
import type { FormRequest } from './site-forms';
import type { CmsHost } from '@cossackframework/cms/server';
import { blockOptions, editorView, entryInput, entryValues, findMedia, mediaPreviews, saveEntry, sourceChoices } from './content';
import { blocksInput, editorBlocks, type BlockOption, type EditorBlock, type EditorValues, type EditorView } from './editor';
import { closedChooser } from './media-chooser';
import { activePresets, entryViews } from './site';
import type { DraftBlock, SiteDocument, SiteDraft, SiteEditable } from './site-editor';

export async function editableRecord(cms: CmsHost, collection: string, id: string, principal: Principal): Promise<{ collection: CollectionDefinition; record: RecordShape } | null> {
    if (principal.kind !== 'user') return null;
    try {
        const definition = cms.collections.get(collection);
        const repository = cms.resource(`cms/${definition.name}`);
        const record = await repository.get(id, { principal });
        return record && await repository.canUpdate(record, { principal }) ? { collection: definition, record } : null;
    } catch (error) {
        if (error instanceof CmsError) return null;
        throw error;
    }
}

export async function siteEditable(cms: CmsHost, collection: string, id: string, principal: Principal): Promise<SiteEditable | null> {
    const found = await editableRecord(cms, collection, id, principal);
    return found ? { collection: found.collection.name, id, dashboard: `/dashboard/content/${found.collection.name}/${id}` } : null;
}

export async function mentionableUsers(cms: CmsHost, principal: Principal): Promise<{ id: string; name: string }[]> {
    if (principal.kind !== 'user') return [];
    const emails = hasPermission(principal, PERMISSIONS.manageUsers);
    const users = (await cms.users.list({ limit: 100 }).catch(() => ({ items: [] }))).items;
    return users.filter(user => user.id !== principal.id && user.status === 'active')
        .map(user => ({ id: user.id, name: user.name || (emails ? user.email : __('Unnamed user')) }));
}

export async function siteDraft(cms: CmsHost, collection: CollectionDefinition, record: RecordShape, principal: Principal): Promise<SiteDraft> {
    const view = await editorView(cms, collection.name, principal);
    const values = await entryValues(cms, view, record);
    const blocksField = view.fields.find(field => field.kind === 'blocks')?.name ?? null;
    const bodyField = view.fields.find(field => field.name === 'body' && field.kind === 'richtext')?.name ?? view.fields.find(field => field.kind === 'richtext')?.name ?? null;
    if (blocksField) values[blocksField] = editorBlocks((values[blocksField] as DraftBlock[] | undefined) ?? [], view.blocks);
    const references: SiteDraft['references'] = {};
    for (const field of view.fields.filter(entry => entry.kind === 'reference')) {
        const page = await cms.resource(field.target).list({ limit: 100 }, { principal }).catch(() => ({ records: [] as RecordShape[] }));
        const target = cms.schema.resource(field.target);
        references[field.name] = page.records.filter(entry => entry.id !== record.id).map(entry => ({ id: entry.id, title: recordTitle(entry, target.titleField) }));
    }
    const me = principal.kind === 'user' ? principal.id : '';
    const notes = await cms.notes.forEntry(`cms/${collection.name}`, record.id).catch(() => []);
    const users = await cms.users.getMany([...new Set([me, ...notes.map(note => note.userId)].filter(Boolean))]);
    const mentionable = await mentionableUsers(cms, principal);
    return {
        collection: collection.name, id: record.id, rev: record.rev, view, values, previews: await mediaPreviews(cms, values, view), references,
        blocksField, bodyField, documents: await pageDocuments(cms, view, values, principal), changed: false, error: '', errors: {}, conflict: false, chooser: closedChooser(),
        notes, people: Object.fromEntries([...users.values()].map(user => [user.id, { user: user.id, name: user.name || __('Unnamed user'), avatar: user.avatar, color: participantColor(user.id) }])),
        me, admin: hasPermission(principal, PERMISSIONS.manageUsers), mentionable,
    };
}

export async function frameDraft(cms: CmsHost, principal: Principal): Promise<SiteDraft | null> {
    if (principal.kind !== 'user' || !hasPermission(principal, PERMISSIONS.manageAppearance)) return null;
    const view: EditorView = {
        resource: '', route: '', label: '', singular: '', titleField: '', titleRequired: false, slug: false, publishable: false, hierarchical: false, path: null,
        fields: [], restricted: [], taxonomies: [], blocks: await blockOptions(cms), presets: await activePresets(cms), template: [], groups: [], layout: { tabs: [], sidebar: [] }, collections: [], sources: await sourceChoices(cms),
    };
    return {
        collection: '', id: '', rev: 0, view, values: {}, previews: {}, references: {}, blocksField: null, bodyField: null,
        documents: await pageDocuments(cms, view, {}, principal), changed: false, error: '', errors: {}, conflict: false, chooser: closedChooser(),
        notes: [], people: {}, me: principal.id, admin: hasPermission(principal, PERMISSIONS.manageUsers), mentionable: [],
    };
}

export async function pageDocuments(cms: CmsHost, view: EditorView, values: EditorValues, principal: Principal): Promise<SiteDocument[]> {
    const areas = await siteDocuments(cms, view.blocks, principal);
    const ids = new Set<string>();
    const collect = (blocks: readonly Block[]) => { for (const block of flattenBlocks(blocks)) if (block.type === 'core/pattern' && typeof block.data.pattern === 'string' && block.data.pattern) ids.add(block.data.pattern); };
    for (const field of view.fields) {
        const value = values[field.name];
        if (field.kind === 'blocks' && Array.isArray(value)) collect(value as Block[]);
        if (field.kind === 'richtext') for (const doc of Array.isArray(value) ? value : [value]) if (doc && typeof doc === 'object') collect(richTextBlocks(doc as RichTextDoc));
    }
    for (const area of areas) collect(area.blocks as Block[]);
    const locations = (await cms.themes.menuLocations()).filter(location => location.active).map(location => location.name);
    for (const location of locations) {
        const items = await cms.menus.forLocation(location).catch(() => null);
        const visit = (list: readonly { panel: string | null; children: readonly unknown[] }[]) => { for (const item of list) { if (item.panel) ids.add(item.panel); visit(item.children as never); } };
        if (items) visit(items);
    }
    return [...areas, ...await patternDocuments(cms, [...ids], view.blocks, principal)];
}

async function patternDocuments(cms: CmsHost, ids: readonly string[], options: readonly BlockOption[], principal: Principal): Promise<SiteDocument[]> {
    if (!ids.length) return [];
    const repository = cms.resource('cms/patterns');
    let records: Map<string, RecordShape>;
    try { records = await repository.getMany(ids.slice(0, 50), { principal }); }
    catch (error) { if (error instanceof CmsError) return []; throw error; }
    const editable = await repository.editable([...records.values()], { principal });
    return ids.flatMap(id => {
        const record = records.get(id);
        if (!record || !Array.isArray(record.content)) return [];
        return [{ key: `pattern:${id}`, kind: 'pattern' as const, name: id, label: recordTitle(record, 'title'), revision: record.rev, blocks: editorBlocks(record.content as EditorBlock[], options), editable: editable.has(record.id), changed: false, error: '', conflict: false }];
    });
}

export async function siteDocuments(cms: CmsHost, options: readonly BlockOption[], principal: Principal): Promise<SiteDocument[]> {
    const editable = principal.kind === 'user' && hasPermission(principal, PERMISSIONS.manageAppearance);
    const saved = await cms.areas.all().catch(() => new Map<string, { readonly blocks: readonly Block[]; readonly revision: number }>());
    return (await cms.themes.areas()).filter(area => area.active).map(area => {
        const stored = saved.get(area.name);
        return { key: `area:${area.name}`, kind: 'area' as const, name: area.name, label: area.label, revision: stored?.revision ?? 0, blocks: editorBlocks((stored?.blocks ?? area.defaults) as EditorBlock[], options), editable, changed: false, error: '', conflict: false };
    });
}

export async function saveDocuments(cms: CmsHost, documents: readonly SiteDocument[], options: readonly BlockOption[], principal: Principal): Promise<SiteDocument[]> {
    const types = new Map(options.map(option => [option.name, option]));
    const known = (await cms.themes.areas()).map(area => area.name);
    const result: SiteDocument[] = [];
    for (const document of documents) {
        if (!document.changed || !document.editable) { result.push(document); continue; }
        const converted = blocksInput(document.blocks, types);
        if ('error' in converted) { result.push({ ...document, error: converted.error }); continue; }
        try {
            if (document.kind === 'pattern') {
                const record = await cms.resource('cms/patterns').update(document.name, { content: converted.value }, { principal, expectedRevision: document.revision });
                result.push({ ...document, revision: record.rev, blocks: editorBlocks((record.content ?? []) as EditorBlock[], options), changed: false, error: '', conflict: false });
                continue;
            }
            const saved = await cms.areas.save(document.name, converted.value, { principal, expectedRevision: document.revision, known });
            result.push({ ...document, revision: saved.revision, blocks: editorBlocks(saved.blocks as EditorBlock[], options), changed: false, error: '', conflict: false });
        } catch (error) {
            if (!(error instanceof CmsError)) throw error;
            result.push({ ...document, error: error.message, conflict: error.code === 'CMS_CONFLICT' });
        }
    }
    return result;
}

export function areaDraftBlocks(areas: readonly { name: string; blocks: EditorBlock[] }[], options: readonly BlockOption[]): Map<string, readonly Block[]> {
    const types = new Map(options.map(option => [option.name, option]));
    const drafts = new Map<string, readonly Block[]>();
    for (const area of areas) {
        const converted = blocksInput(area.blocks, types);
        if (!('error' in converted)) drafts.set(area.name, converted.value as unknown as Block[]);
    }
    return drafts;
}

export function patternDraftBlocks(patterns: readonly { id: string; blocks: EditorBlock[] }[], options: readonly BlockOption[]): Map<string, readonly Block[]> {
    return areaDraftBlocks(patterns.map(pattern => ({ name: pattern.id, blocks: pattern.blocks })), options);
}

export async function draftEntry(cms: CmsHost, collection: CollectionDefinition, record: RecordShape, values: EditorValues, forms?: FormRequest, documents: readonly SiteDocument[] = [], options: readonly BlockOption[] = []): Promise<EntryView> {
    const input = await entryInput(cms, collection.name, values);
    // New tags have no terms before the save, so the preview shows the saved tags.
    for (const name of Object.keys(input)) if (cms.schema.resource(`cms/${collection.name}`).fields[name]?.taxonomy) delete input[name];
    const patterns = documents.filter(document => document.kind === 'pattern' && document.changed);
    return (await entryViews(cms, collection, [{ ...record, ...input }], { full: true, editable: new Set([record.id]), ...(forms ? { forms } : {}), ...(patterns.length ? { patternDrafts: patternDraftBlocks(patterns.map(pattern => ({ id: pattern.name, blocks: pattern.blocks })), options) } : {}) }))[0]!;
}

/** The client sends the draft back, so do not trust its copy of the block options. */
export async function draftBlockOptions(cms: CmsHost, draft: Pick<SiteDraft, 'collection'>, principal: Principal): Promise<BlockOption[]> {
    if (!draft.collection) return principal.kind === 'user' && hasPermission(principal, PERMISSIONS.manageAppearance) ? blockOptions(cms) : [];
    return (await editorView(cms, draft.collection, principal)).blocks;
}

export function saveDraft(cms: CmsHost, draft: Pick<SiteDraft, 'collection' | 'id' | 'rev'>, values: EditorValues, principal: Principal): Promise<RecordShape> {
    return saveEntry(cms, draft.collection, draft.id, values, 'update', draft.rev, principal);
}

export async function draftMedia(cms: CmsHost, draft: Pick<SiteDraft, 'collection' | 'id'>, search: string, principal: Principal, kind = '') {
    if (principal.kind !== 'user') return null;
    const allowed = draft.collection ? Boolean(await editableRecord(cms, draft.collection, draft.id, principal)) : hasPermission(principal, PERMISSIONS.manageAppearance);
    return allowed ? findMedia(cms, search, kind) : null;
}
