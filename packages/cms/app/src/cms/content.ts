import {
    bulkActions, escapeHtml, fieldGroupDeclarations, type FieldGroupTarget, CmsError, hasPermission, entryActions, entryColumns, isCmsError, mediaUrl,
    recordTitle, richTextHtml, type Block, type BlockDeclaration, type CollectionDefinition, type EntryAction, type EntryColumn, type ListOptions, type MediaKind,
    type Principal, type RecordShape, type Resource, type RichTextDoc, type WriteActor,
} from '@cossackframework/cms';
import {
    blockCategory, blockMedia, entryAuthors, blockSupports, cloneBlocks, editorBoxes, CORE_FIELDS, flattenBlocks, principalId, resolveEditorLayout, richTextMedia,
} from '@cossackframework/cms/internal';
import { renderMarkdown, type CmsHost } from '@cossackframework/cms/server';
import { lockedCopy } from '@cossackframework/cms/server/internal';
import { activePresets, entryLock } from './site';
import { controlValue, editorBlocks, editorField, editorFields, editorInput, type BlockOption, type EditorBlock, type EditorField, type EditorGroup, type EditorTaxonomy, type EditorValues, type EditorView, type SourceChoice, type SourceChoices, type TermOption } from './editor';

export function routeResource(cms: CmsHost, route: string): { resource: Resource; collection: CollectionDefinition | null } {
    const [owner, name] = route.includes('.') ? route.split('.', 2) : ['cms', route];
    if (owner === 'cms' && route.includes('.')) throw new CmsError('CMS_NOT_FOUND', 'Unknown content type.');
    const resource = cms.schema.resource(`${owner}/${name}`);
    return { resource, collection: owner === 'cms' ? cms.collections.get(name!) : null };
}

export async function sourceChoices(cms: CmsHost): Promise<SourceChoices> {
    const terms: SourceChoice[] = [];
    for (const declaration of cms.taxonomies.declarations) {
        if (terms.length >= 200) break;
        terms.push(...(await cms.taxonomies.tree(declaration.name)).slice(0, 200 - terms.length).map(term => ({ value: term.id, label: `${declaration.label}: ${'— '.repeat(term.depth)}${term.name}` })));
    }
    const forms = await cms.forms.all().catch(() => []);
    return {
        forms: forms.map(form => ({ value: String(form.record.slug ?? ''), label: `${recordTitle(form.record, 'title')} (${String(form.record.slug ?? '')})` })).filter(choice => choice.value),
        collections: cms.collections.all().filter(entry => entry.publishable !== false && !entry.managed).map(entry => ({ value: entry.name, label: entry.label })),
        terms,
        authors: (await cms.users.authors({ limit: 200 }).catch(() => [])).map(user => ({ value: user.id, label: user.name || user.email })),
        locations: (await cms.themes.menuLocations()).map(location => ({ value: location.name, label: location.active ? location.label : `${location.label} (${location.theme})` })),
        roles: (await cms.users.roles({ limit: 100 }).catch(() => [])).map(role => ({ value: role.id, label: role.name })),
    };
}

export async function termOptions(cms: CmsHost, taxonomy: string): Promise<TermOption[]> {
    return (await cms.taxonomies.tree(taxonomy)).map(term => ({ id: term.id, name: term.name, depth: term.depth }));
}

export async function editorView(cms: CmsHost, route: string, principal?: Principal): Promise<EditorView> {
    const { resource, collection } = routeResource(cms, route);
    const taxonomyFields = Object.entries(resource.fields).filter(([, field]) => field.taxonomy).map(([name, field]) => ({ name, taxonomy: field.taxonomy! }));
    const special = collection ? [...CORE_FIELDS, ...taxonomyFields.map(entry => entry.name)] : [resource.titleField ?? '', ...taxonomyFields.map(entry => entry.name)];
    const taxonomies: EditorTaxonomy[] = [];
    for (const { taxonomy } of taxonomyFields) {
        const declaration = cms.taxonomies.declaration(taxonomy);
        taxonomies.push({ name: declaration.name, label: declaration.label, singular: declaration.singular, hierarchical: declaration.hierarchical,
            terms: declaration.hierarchical ? await termOptions(cms, taxonomy) : (await cms.taxonomies.list(taxonomy, { limit: 100 })).items.map(term => ({ id: term.id, name: term.name, depth: 0 })) });
    }
    const blocks = await blockOptions(cms);
    const titleField = collection ? 'title' : resource.titleField ?? '';
    const groups = collection ? cms.fieldGroups.for({ kind: 'collection', name: collection.name }) : [];
    const boxes = editorBoxes({ collection: collection ?? { path: null }, fields: resource.fields, groups, taxonomies: taxonomies.map(taxonomy => ({ name: taxonomy.name, label: taxonomy.label })), special });
    const resolved = resolveEditorLayout(collection?.editor, boxes, collection ? cms.plugins.editorLayouts(collection.name) : []);
    return {
        resource: resource.id, route, label: resource.label ?? resource.id, singular: collection?.singular ?? 'Entry',
        titleField, titleRequired: Boolean(titleField && resource.fields[titleField]?.required),
        slug: Boolean(collection && collection.slug !== false), publishable: Boolean(collection && collection.publishable !== false), hierarchical: Boolean(collection?.hierarchical),
        path: collection?.path ?? null,
        fields: editorFields(resource.fields, special).filter(field => !principal || fieldAllowed(resource.fields[field.name], principal)),
        restricted: [...restrictedFields(cms, resource.id)],
        taxonomies, blocks, presets: await activePresets(cms),
        template: editorBlocks(cloneBlocks(collection?.template ?? []) as EditorBlock[], blocks), ...(collection?.templateLock ? { templateLock: collection.templateLock } : {}),
        collections: cms.collections.all().filter(entry => entry.publishable !== false && !entry.managed).map(entry => ({ name: entry.name, label: entry.label })),
        sources: await sourceChoices(cms),
        groups: groups.map(group => ({
            id: group.id, title: group.title, description: group.description ?? '', placement: group.placement ?? 'main', blocks: editorBlocks(group.blocks as EditorBlock[], blocks),
        })),
        layout: {
            tabs: resolved.tabs.map(tab => ({ id: tab._id, label: String(tab.data.label ?? ''), icon: String(tab.data.icon ?? ''), blocks: [...(tab.children ?? [])] as EditorBlock[] })),
            sidebar: [...resolved.sidebar] as EditorBlock[],
        },
    };
}

export interface GroupsView {
    groups: EditorGroup[];
    fields: EditorField[];
    options: BlockOption[];
}

export async function groupsView(cms: CmsHost, target: FieldGroupTarget): Promise<GroupsView> {
    const options = await blockOptions(cms);
    const groups = cms.fieldGroups.for(target);
    const fields = editorFields(fieldGroupDeclarations(groups.flatMap(group => group.blocks), cms.blocks.types), []);
    return {
        groups: groups.map(group => ({ id: group.id, title: group.title, description: group.description ?? '', placement: group.placement ?? 'main', blocks: editorBlocks(group.blocks as EditorBlock[], options) })),
        fields, options,
    };
}

export function metaValues(fields: readonly EditorField[], meta: { readonly [field: string]: unknown } | undefined): EditorValues {
    return Object.fromEntries(fields.map(field => [field.name, controlValue(field, meta?.[field.name])]));
}

export function metaInput(fields: readonly EditorField[], values: EditorValues): { meta: Record<string, unknown>; errors: Record<string, string> } {
    const { input, errors } = editorInput(fields, values);
    return { meta: input, errors };
}

export { contentField } from './editor';

export async function patternBlocks(cms: CmsHost, id: string, principal: Principal): Promise<Block[] | null> {
    const record = await cms.resource('cms/patterns').get(id, { principal }).catch(() => null);
    return Array.isArray(record?.content) ? cloneBlocks(record.content as Block[]) : null;
}

export function blocksHtml(cms: CmsHost, blocks: readonly Block[], files: ReadonlyMap<string, { id: string; name: string; alt: string }> = new Map()): string {
    const parts: string[] = [];
    for (const block of blocks) {
        const type = cms.blocks.types.get(block.type);
        if (!type || blockCategory(type) === 'data') continue;
        for (const [name, declaration] of Object.entries(type.fields)) {
            const value = block.data[name];
            if (declaration.kind === 'richtext' && value && typeof value === 'object') parts.push(richTextHtml(value as RichTextDoc, { block: () => '' }));
            else if (declaration.kind === 'text' && declaration.format === 'markdown' && typeof value === 'string') parts.push(renderMarkdown(value));
            else if (declaration.media && typeof value === 'string' && files.get(value)) parts.push(`<p><img src="${mediaUrl(files.get(value)!)}" alt="${(files.get(value)!.alt).replace(/"/g, '&quot;')}"></p>`);
            else if (block.type === 'core/heading' && name === 'text' && typeof value === 'string') { const level = typeof block.data.level === 'string' ? block.data.level : 'h2'; parts.push(`<${level}>${escape(value)}</${level}>`); }
            else if (block.type === 'core/list' && name === 'items' && Array.isArray(value)) parts.push(`<${block.data.ordered ? 'ol' : 'ul'}>${value.map(item => `<li>${escape(String(item))}</li>`).join('')}</${block.data.ordered ? 'ol' : 'ul'}>`);
            else if (block.type === 'core/quote' && name === 'text' && typeof value === 'string') parts.push(`<blockquote><p>${escape(value)}</p></blockquote>`);
        }
        if (block.children?.length) parts.push(blocksHtml(cms, block.children, files));
    }
    return parts.join('\n');
}

const escape = escapeHtml;

export async function entryValues(cms: CmsHost, view: EditorView, record: RecordShape | null): Promise<EditorValues> {
    const { resource } = routeResource(cms, view.route);
    const values: EditorValues = {};
    for (const [name, declaration] of Object.entries(resource.fields)) {
        const stored = record ? record[name] : declaration.default ?? null;
        values[name] = controlValue(editorField(name, declaration), stored);
    }
    for (const taxonomy of view.taxonomies) {
        const ids = (record?.[taxonomy.name] as string[] | undefined) ?? [];
        if (taxonomy.hierarchical) { values[taxonomy.name] = ids; continue; }
        const terms = await cms.taxonomies.getMany(ids);
        values[taxonomy.name] = ids.map(id => terms.get(id)?.name).filter(Boolean);
    }
    if (view.publishable) {
        values.status = (record?.status as string | undefined) ?? 'draft';
        values.publishedAt = record?.publishedAt ? new Date(record.publishedAt as number).toISOString().slice(0, 16) : '';
        values.unpublishAt = record?.unpublishAt ? new Date(record.unpublishAt as number).toISOString().slice(0, 16) : '';
    }
    if (view.hierarchical) {
        values.parent = (record?.parent as string | null | undefined) ?? '';
        values.menuOrder = String(record?.menuOrder ?? 0);
    }
    const languages = await cms.languages.get();
    values.locale = typeof record?.locale === 'string' ? record.locale : languages.default;
    if (resource.fields.commentsOpen) values.commentsOpen = record ? record.commentsOpen !== false : await cms.settings.get('discussion.defaultOpen');
    if (resource.fields.authors) values.authors = record ? entryAuthors(record) : [];
    return values;
}

export type { MediaPreview } from './field-controls';
import type { MediaPreview } from './field-controls';

export async function blockOptions(cms: CmsHost): Promise<BlockOption[]> {
    return (await cms.blocks.available()).map(blockOption);
}

export function optionsOf(types: ReadonlyMap<string, BlockDeclaration>): BlockOption[] {
    return [...types.values()].map(blockOption);
}

export function blockOption(block: BlockDeclaration): BlockOption {
    return { name: block.name, label: block.label, description: block.description ?? '', icon: block.icon ?? '',
        category: blockCategory(block), fields: editorFields(block.fields, []), ...(block.body ? { body: block.body } : {}),
        children: block.children ? { allowed: [...(block.children.allowed ?? [])], max: block.children.max ?? null } : null, parent: [...(block.parent ?? [])], supports: [...blockSupports(block)], field: block.field?.kind ?? '', input: Boolean(block.input), keywords: [...(block.keywords ?? [])], common: block.common === true,
        variations: (block.variations ?? []).map(variation => ({ name: variation.name, label: variation.label, description: variation.description ?? '', icon: variation.icon ?? block.icon ?? '', keywords: [...(variation.keywords ?? [])], data: { ...variation.data } })) };
}

export async function filePreviews(cms: CmsHost, ids: Iterable<string>): Promise<Record<string, MediaPreview>> {
    const wanted = [...new Set(ids)].filter(Boolean).slice(0, 200);
    if (!cms.files || !wanted.length) return {};
    const files = await cms.files.getMany(wanted);
    return Object.fromEntries([...files.values()].map(file => [file.id, { id: file.id, url: mediaUrl(file), title: file.title, alt: file.alt, contentType: file.contentType, width: file.width, height: file.height }]));
}

export function metaFilePreviews(cms: CmsHost, meta: { readonly [field: string]: unknown }): Promise<Record<string, MediaPreview>> {
    const ids: string[] = [];
    const walk = (value: unknown) => {
        if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value)) ids.push(value);
        else if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(meta);
    return filePreviews(cms, ids);
}

export function blockFilePreviews(cms: CmsHost, blocks: readonly Block[]): Promise<Record<string, MediaPreview>> {
    return filePreviews(cms, blockMedia(blocks, cms.blocks.types));
}

export async function findMedia(cms: CmsHost, search: string, kind = ''): Promise<MediaPreview[]> {
    if (!cms.files) return [];
    const page = await cms.files.list({ search: search.slice(0, 100), limit: 40, ...(kind ? { kind: kind as MediaKind } : {}) });
    return page.items.map(file => ({ id: file.id, url: mediaUrl(file), title: file.title, alt: file.alt, contentType: file.contentType, width: file.width, height: file.height }));
}

export async function mediaPreviews(cms: CmsHost, values: EditorValues, view: EditorView): Promise<Record<string, MediaPreview>> {
    const ids = new Set<string>();
    const collect = (fields: EditorView['fields'], source: Record<string, unknown>) => {
        for (const field of fields) {
            const value = source[field.name];
            if (field.media && typeof value === 'string' && value) ids.add(value);
            if (field.media && Array.isArray(value)) for (const id of value) if (typeof id === 'string') ids.add(id);
            if (field.kind === 'richtext' && value && typeof value === 'object') for (const id of richTextMedia(value as RichTextDoc)) ids.add(id);
            if (field.kind === 'blocks' && Array.isArray(value)) {
                for (const block of flattenBlocks(value as EditorBlock[])) {
                    collect(view.blocks.find(option => option.name === block.type)?.fields ?? [], block.data ?? {});
                    for (const id of [block.style?.image, block.style?.video]) if (typeof id === 'string' && id) ids.add(id);
                }
            }
        }
    };
    collect(view.fields, values);
    const seo = values.seo as Record<string, unknown> | undefined;
    if (typeof seo?.image === 'string' && seo.image) ids.add(seo.image);
    if (!cms.files || !ids.size) return {};
    const files = await cms.files.getMany([...ids]);
    return Object.fromEntries([...files.values()].map(file => [file.id, { id: file.id, url: mediaUrl(file), title: file.title, alt: file.alt, contentType: file.contentType, width: file.width, height: file.height }]));
}

export async function parentOptions(cms: CmsHost, resourceId: string, self: string | null, principal: Principal): Promise<TermOption[]> {
    const page = await cms.resource(resourceId).list({ where: { status: { ne: 'trash' } }, order: { field: 'title', direction: 'asc' }, limit: 100 }, { principal });
    const children = new Map<string | null, RecordShape[]>();
    for (const record of page.records) {
        const parent = (record.parent as string | null) ?? null;
        children.set(parent, [...(children.get(parent) ?? []), record]);
    }
    const known = new Set(page.records.map(record => record.id));
    const options: TermOption[] = [];
    const visit = (parent: string | null, depth: number) => {
        for (const record of children.get(parent) ?? []) {
            if (record.id === self) continue;
            options.push({ id: record.id, name: recordTitle(record, 'title'), depth });
            visit(record.id, depth + 1);
        }
    };
    visit(null, 0);
    // A parent outside this page of records is missing here. Show its children at the top level.
    for (const record of page.records) {
        const parent = record.parent as string | null;
        if (parent && !known.has(parent) && record.id !== self) options.push({ id: record.id, name: recordTitle(record, 'title'), depth: 0 });
    }
    return options;
}

export type SaveIntent = 'draft' | 'publish' | 'update' | 'trash' | 'restore';

export async function entryInput(cms: CmsHost, route: string, values: EditorValues): Promise<Record<string, unknown>> {
    const view = await editorView(cms, route);
    const { resource } = routeResource(cms, route);
    const fields = [...view.fields];
    const titleField = view.titleField;
    if (titleField && resource.fields[titleField]) fields.push(editorField(titleField, resource.fields[titleField]!));
    for (const name of ['slug', 'publishedAt', 'unpublishAt', 'parent', 'menuOrder', 'authors', 'seo', 'summary', 'locale', 'commentsOpen', 'template']) {
        if (resource.fields[name] && (name !== 'slug' || view.slug) && ((name !== 'publishedAt' && name !== 'unpublishAt') || view.publishable)) fields.push(editorField(name, resource.fields[name]!));
    }
    const { input, errors } = editorInput(fields, values, view.blocks);
    if (Object.keys(errors).length) throw new CmsError('CMS_VALIDATION', 'Some fields are invalid.', { fields: errors });
    return input;
}

export function restrictedFields(cms: CmsHost, resourceId: string): Set<string> {
    return new Set(Object.entries(cms.schema.resource(resourceId).fields).filter(([, declaration]) => declaration.access?.read || declaration.access?.write).map(([name]) => name));
}

function fieldAllowed(declaration: Resource['fields'][string] | undefined, principal: Principal): boolean {
    const access = declaration?.access;
    return !access || ((!access.read || hasPermission(principal, access.read)) && (!access.write || hasPermission(principal, access.write)));
}

export function writableInput(cms: CmsHost, resourceId: string, input: Record<string, unknown>, principal: Principal): Record<string, unknown> {
    const fields = cms.schema.resource(resourceId).fields;
    for (const name of Object.keys(input)) if (!fieldAllowed(fields[name], principal)) delete input[name];
    return input;
}

export async function saveEntry(cms: CmsHost, route: string, id: string | null, values: EditorValues, intent: SaveIntent, revision: number, principal: Principal): Promise<RecordShape> {
    const view = await editorView(cms, route);
    const { resource } = routeResource(cms, route);
    const repository = cms.resource(resource.id);
    // Moving to the trash does not save other edits.
    if (intent === 'trash' && id && view.publishable) return repository.update(id, { status: 'trash' }, { principal, expectedRevision: revision });
    const input = writableInput(cms, resource.id, await entryInput(cms, route, values), principal);
    for (const taxonomy of view.taxonomies) {
        const raw = values[taxonomy.name];
        const list = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
        input[taxonomy.name] = taxonomy.hierarchical ? list : await cms.taxonomies.ensure(taxonomy.name, list, { principal });
    }
    if (view.publishable) {
        const current = typeof values.status === 'string' && ['draft', 'pending', 'scheduled', 'published'].includes(values.status) ? values.status : 'draft';
        input.status = intent === 'publish' ? 'published' : intent === 'draft' ? 'draft' : intent === 'trash' ? 'trash' : intent === 'restore' ? 'draft' : current;
    }
    const record = id ? await repository.update(id, input, { principal, expectedRevision: revision }) : await repository.create(input, { principal });
    await cms.autosaves.discard(resource.id, id ?? 'new', principal).catch(() => undefined);
    return record;
}

const NOT_COPIED = new Set(['slug', 'status', 'publishedAt', 'unpublishAt', 'translationGroup']);

export async function duplicateEntry(cms: CmsHost, route: string, id: string, principal: Principal): Promise<RecordShape> {
    const { resource, collection } = routeResource(cms, route);
    const repository = cms.resource(resource.id);
    const source = await repository.get(id, { principal });
    if (!source) throw new CmsError('CMS_NOT_FOUND', 'The entry does not exist.');
    if (lockedCopy(source, await repository.canUpdate(source, { principal }))) throw new CmsError('CMS_FORBIDDEN', 'Only its editors can copy a protected or members-only entry.');
    const input: Record<string, unknown> = {};
    for (const [name, declaration] of Object.entries(resource.fields)) {
        // The repository refuses null for an empty field.
        if (NOT_COPIED.has(name) || source[name] === undefined || source[name] === null) continue;
        if (declaration.access?.write && !hasPermission(principal, declaration.access.write)) continue;
        input[name] = source[name];
    }
    const titleField = resource.titleField ?? 'title';
    if (typeof source[titleField] === 'string') input[titleField] = `${source[titleField]} (${__('Copy')})`;
    if (collection && collection.publishable !== false) input.status = 'draft';
    return repository.create(input, { principal });
}

function writeActor(principal: Principal): WriteActor {
    return { kind: principal.kind, id: principalId(principal) };
}

export async function listExtras(cms: CmsHost, resource: string, records: readonly RecordShape[], principal: Principal, builtin: (record: RecordShape) => EntryAction[] = () => []): Promise<{ actions: Record<string, EntryAction[]>; columns: EntryColumn[]; bulk: EntryAction[] }> {
    const actor = writeActor(principal);
    const actions: Record<string, EntryAction[]> = {};
    for (const record of records) {
        const own = builtin(record);
        const result = await cms.hooks.applyFilters(entryActions, own, { resource, record, actor }).catch(() => own);
        actions[record.id] = Array.isArray(result) ? result.filter(action => action && typeof action.label === 'string') : own;
    }
    const columns = await cms.hooks.applyFilters(entryColumns, [], { resource, records, actor }).catch(() => []);
    const bulk = await cms.hooks.applyFilters(bulkActions, [], { resource, actor }).catch(() => []);
    return { actions, columns: [...columns], bulk: [...bulk] };
}

export async function runEntryCommand(cms: CmsHost, action: EntryAction, input: { resource: string; id?: string; ids?: readonly string[] }, principal: Principal, signal?: AbortSignal): Promise<void> {
    if (!action.command) return;
    await cms.plugins.run(action.command.plugin, action.command.name, { resource: input.resource, ...(input.id ? { id: input.id } : {}), ...(input.ids ? { ids: input.ids.join(',') } : {}) }, { principal, ...(signal ? { signal } : {}) });
}

export function fieldErrors(error: unknown): Record<string, string> {
    return isCmsError(error) && error.fields ? { ...error.fields } : {};
}

export function writableEntryFields(fields: { readonly [name: string]: unknown }, declared: { readonly [name: string]: unknown }): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields).filter(([name]) => Object.hasOwn(declared, name)));
}

export async function entryJson(cms: CmsHost, route: string, record: RecordShape): Promise<string> {
    const { collection } = routeResource(cms, route);
    const url = collection ? (await cms.entries.urls(collection, [record])).get(record.id) ?? null : null;
    return JSON.stringify({ ...record, ...(collection ? { url } : {}) }, null, 2);
}

export interface ImportReport {
    created: number;
    updated: number;
    failed: { index: number; id: string | null; error: string; fields?: Record<string, string> }[];
}

export const IMPORT_LIMIT = 1000;

export function importItems(parsed: unknown): Record<string, unknown>[] | string {
    const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items) ? (parsed as { items: unknown[] }).items : null;
    if (!list) return 'Send a list of entries, or an export with its items.';
    if (list.length > IMPORT_LIMIT) return `Import at most ${IMPORT_LIMIT} entries at a time.`;
    if (!list.every(item => item && typeof item === 'object' && !Array.isArray(item))) return 'Every entry is a JSON object.';
    return list as Record<string, unknown>[];
}

export async function importEntries(cms: CmsHost, route: string, items: readonly Record<string, unknown>[], principal: Principal): Promise<ImportReport> {
    const { resource } = routeResource(cms, route);
    const repository = cms.resource(resource.id);
    const report: ImportReport = { created: 0, updated: 0, failed: [] };
    for (const [index, item] of items.entries()) {
        const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(item.id) ? item.id : null;
        const fields = writableEntryFields(item, resource.fields);
        try {
            let existing = id ? await repository.get(id, { principal }) : null;
            if (!existing && resource.fields.slug && typeof fields.slug === 'string' && fields.slug) {
                // A slug is unique only within a language.
                const locale = resource.fields.locale ? typeof fields.locale === 'string' ? fields.locale : (await cms.languages.get()).default : null;
                existing = (await repository.list({ where: { slug: fields.slug, ...(locale ? { locale } : {}) }, limit: 1 }, { principal })).records[0] ?? null;
            }
            if (existing) {
                await repository.update(existing.id, fields, { principal, expectedRevision: existing.rev });
                report.updated++;
            } else {
                await repository.create(fields, { principal, ...(id ? { id } : {}) });
                report.created++;
            }
        } catch (error) {
            if (!isCmsError(error)) throw error;
            report.failed.push({ index, id, error: error.message, ...(error.fields ? { fields: { ...error.fields } } : {}) });
        }
    }
    return report;
}

export async function listUpTo(cms: CmsHost, resourceId: string, options: Omit<ListOptions, 'limit' | 'offset'>, principal: Principal, most: number): Promise<RecordShape[]> {
    const records: RecordShape[] = [];
    for (let offset = 0; records.length < most; offset += 100) {
        const page = await cms.resource(resourceId).list({ ...options, limit: Math.min(100, most - records.length), offset }, { principal });
        records.push(...page.records);
        if (!page.more || !page.records.length) break;
    }
    return records;
}

export async function* exportEntries(cms: CmsHost, route: string, principal: Principal): AsyncGenerator<Record<string, unknown>[]> {
    const { resource, collection } = routeResource(cms, route);
    const repository = cms.resource(resource.id);
    for (let after: string | undefined; ;) {
        const page = await repository.list({ order: { field: 'createdAt', direction: 'asc' }, limit: 100, ...(after ? { after } : {}) }, { principal });
        if (!page.records.length) return;
        const roles = principal.kind === 'user' ? principal.roles : [];
        const editable = await repository.editable(page.records, { principal });
        const records = page.records.flatMap(record => {
            if (editable.has(record.id)) return [record];
            if (entryLock(record, { editor: false, signedIn: principal.kind === 'user', roles })) return [];
            const { password: _password, ...rest } = record;
            return [rest as RecordShape];
        });
        const urls = collection ? await cms.entries.urls(collection, records) : new Map<string, string | null>();
        yield records.map(record => ({ ...record, ...(collection ? { url: urls.get(record.id) ?? null } : {}) }));
        if (!page.next) return;
        after = page.next;
    }
}

export async function applyEntryJson(cms: CmsHost, route: string, id: string, text: string, revision: number, principal: Principal): Promise<RecordShape> {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch (error) { throw new CmsError('CMS_VALIDATION', `The JSON is not valid: ${(error as Error).message}`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CmsError('CMS_VALIDATION', 'The JSON must be an object of the entry\'s fields.');
    const { resource } = routeResource(cms, route);
    const fields = writableEntryFields(parsed as Record<string, unknown>, resource.fields);
    return cms.resource(resource.id).update(id, fields, { principal, expectedRevision: revision });
}
