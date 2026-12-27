import {
    siteEntryView, validateBlocks, type EntryViewParts, ANONYMOUS, slugify, authorUrl, fieldGroupDeclarations, hasBlockReference, parseBlockText, resolveBindings,
    type BindingScopes, type ParsedText, escapeHtml, formatSiteDate, imageSrcset, imageUrl, isCmsError, mediaUrl, recordTitle, richTextPlain, systemPrincipal,
    type AuthorView, type Block, type Principal, type ThemeData, type ThemePresets, type ArchiveView, type BodyPart, type BrandIcon, type CollectionDefinition,
    type CommentsView, type EntryView, type FieldDeclaration, type FieldFilter, type BreadcrumbView, type FieldView, type LanguageLink, type MediaView,
    type MenuItemView, type Paging, type RecordShape, type RenderedBlock, type RichTextDoc, type SiteSettings, type SiteView, type TermLink,
} from '@cossackframework/cms';
import {
    ENTRY_VIEW_REFUSED_BLOCKS, ARTICLE_TYPES, withContentFields, entryAuthors, blockDocuments, SHARE_BRAND_URLS, blockIsData, blocksPlain, editedSize,
    PATTERN_REFERENCE, resolveBlockBindings, siteBindingScope, textBlocks, usesUserBinding, flattenBlocks, formInputs, formSettings, imageWidths, IMAGE_WIDTHS,
    languageFlag, languageName, notificationRules, resolvePresets, richTextBlocks, richTextParts, templateCandidates, transformable, urlList, type TemplatePage,
    type CommentShape, type CommentView, type EntryReference, type ResolvedMenuItem, type TermShape,
} from '@cossackframework/cms/internal';
import { excerptOf, renderMarkdown, type AuthorProfile, type CmsHost, type CmsUser } from '@cossackframework/cms/server';
import { authorsOf } from './authors';
import { brandIcon, lockedView, type CmsFile, type LoadedForm, type SiteLanguages } from '@cossackframework/cms/server/internal';
import type { FormView } from '@cossackframework/cms';
import { formView, type FormRequest } from './site-forms';
import { withHeadingAnchors } from './headings';

export interface ThemeState {
    name: string | null;
    parent?: string | null;
    options: Record<string, unknown>;
    presets?: Required<ThemePresets>;
    customCss?: string;
    plugins?: readonly string[];
}

const visitor = { principal: ANONYMOUS };
const renderer = { principal: systemPrincipal('site') };

const PARSED = new WeakMap<CmsHost, Map<string, ParsedText>>();

function parsedText(cms: CmsHost, text: string): ParsedText {
    let texts = PARSED.get(cms);
    if (!texts) PARSED.set(cms, texts = new Map());
    let parsed = texts.get(text);
    if (!parsed) {
        parsed = parseBlockText(text, cms.blocks.types);
        if (texts.size >= 500) texts.delete(texts.keys().next().value!);
        texts.set(text, parsed);
    }
    return parsed;
}

function referencedBlocks(cms: CmsHost, block: { type: string; data: Record<string, unknown> }): Block[] {
    const found: Block[] = [];
    for (const [key, declaration] of Object.entries(cms.blocks.types.get(block.type)?.fields ?? {})) {
        const value = block.data[key];
        if (declaration.kind === 'text' && declaration.format === 'markdown' && hasBlockReference(value)) found.push(...flattenBlocks(textBlocks(parsedText(cms, value))));
    }
    return found;
}

export function bindingScopes(settings: SiteSettings, options: { entry?: Readonly<Record<string, unknown>> | null; user?: { readonly name: string } | null } = {}): BindingScopes {
    return {
        entry: options.entry ?? null,
        site: siteBindingScope(settings),
        user: options.user ?? null,
    };
}

export function resolvedOptions(options: Readonly<Record<string, unknown>>, scopes: BindingScopes): Record<string, unknown> {
    return Object.fromEntries(Object.entries(options).map(([name, value]) => [name, typeof value === 'string' ? resolveBindings(value, scopes) : value]));
}

export async function themeState(cms: CmsHost): Promise<ThemeState> {
    const name = await cms.themes.active();
    const theme = cms.themes.all().find(entry => entry.name === name);
    const settings = await cms.settings.all();
    const options = Object.fromEntries(Object.keys(theme?.options?.fields ?? {}).map(option => [option, settings[`${name}.${option}`]]));
    return { name, parent: theme?.parent ?? null, options, presets: resolvePresets(theme?.presets, name ? settings['appearance.presets']?.[name] : null), customCss: settings['appearance.customCss'] ?? '',
        plugins: cms.plugins.activeNames().filter(entry => entry !== name && entry !== theme?.parent) };
}

export async function activePresets(cms: CmsHost): Promise<Required<ThemePresets>> {
    const name = await cms.themes.active();
    const theme = cms.themes.all().find(entry => entry.name === name);
    const settings = await cms.settings.all();
    return resolvePresets(theme?.presets, name ? settings['appearance.presets']?.[name] : null);
}

export function themeData(cms: CmsHost, theme: ThemeState, page: TemplatePage | 'layout', view: SiteView | EntryView | ArchiveView, principal: Principal, locale?: string): Promise<ThemeData> {
    const input = page === 'layout' ? { site: view as SiteView } : page.kind === 'entry' ? { entry: view as EntryView } : { view: view as ArchiveView };
    return cms.themes.data(theme.name, page === 'layout' ? ['layout'] : templateCandidates(page), input, { principal, options: theme.options, ...(locale ? { locale } : {}) });
}

export function localePrefix(languages: SiteLanguages, locale: string): string {
    if (!languages.multilingual) return '';
    const code = languages.all.includes(locale) ? locale : languages.default;
    return code !== languages.default || languages.prefixDefault ? `/${code}` : '';
}

function localeWhere(languages: SiteLanguages, locale: string): { [field: string]: FieldFilter } {
    return languages.multilingual ? { locale } : {};
}

export async function siteView(cms: CmsHost, theme: ThemeState, options: { locale?: string; languages?: readonly LanguageLink[]; forms?: FormRequest; template?: string | null; entry?: RecordShape | null; user?: { name: string } | null; usage?: { user: boolean };
    url?: string; page?: Resolved | { kind: string; locale: string } } = {}): Promise<SiteView & { noindex: boolean }> {
    const settings = await cms.settings.all();
    useImageSettings(cms, settings);
    const languages = await cms.languages.get();
    const locale = options.locale ?? languages.default;
    const info = cms.themes.all().find(entry => entry.name === theme.name);
    const menus = await siteMenus(cms, theme, { locale, user: options.user, forms: options.forms, usage: options.usage });
    let blog: string | null = null;
    try { blog = await cms.collections.archiveUrl(cms.collections.get('posts'), locale); } catch { }
    return {
        title: settings['general.siteTitle'], tagline: settings['general.tagline'], logo: settings['general.logo'] || null, blog, menus, noindex: settings['reading.discourageSearchEngines'],
        locale, languages: options.languages ?? [], searchUrl: `${localePrefix(languages, locale)}/search`, homeUrl: localePrefix(languages, locale) || '/',
        areas: await areaViews(cms, info?.areas ?? [], options.forms, bindingScopes(settings, options), options.usage),
        template: options.template ?? null,
        url: options.url ?? '',
        breadcrumbs: await breadcrumbTrail(cms, options.page, languages, locale),
    };
}

async function breadcrumbTrail(cms: CmsHost, page: Resolved | { kind: string; locale: string } | undefined, languages: SiteLanguages, locale: string): Promise<BreadcrumbView[]> {
    const prefix = localePrefix(languages, locale);
    const home: BreadcrumbView = { label: __('Home'), url: prefix || '/' };
    if (!page || page.kind === 'home') return [{ label: home.label, url: null }];
    const crumbs: BreadcrumbView[] = [home];
    const resolved = page as Resolved;
    switch (resolved.kind) {
        case 'entry': {
            const archive = resolved.collection.hierarchical ? null : await cms.collections.archiveUrl(resolved.collection, locale).catch(() => null);
            if (archive && archive !== home.url) crumbs.push({ label: resolved.collection.label, url: archive });
            if (resolved.collection.hierarchical) for (const ancestor of await entryAncestors(cms, resolved.collection, resolved.record)) crumbs.push({ label: ancestor.name, url: ancestor.url });
            crumbs.push({ label: recordTitle(resolved.record, 'title'), url: null });
            break;
        }
        case 'archive': crumbs.push({ label: resolved.collection.label, url: null }); break;
        case 'term': {
            const taxonomy = cms.taxonomies.declaration(resolved.term.taxonomy);
            for (const ancestor of resolved.ancestors) crumbs.push({ label: ancestor.name, url: taxonomy.path ? `${prefix}/${taxonomy.path}/${ancestor.slug}` : null });
            crumbs.push({ label: resolved.term.name, url: null });
            break;
        }
        case 'search': crumbs.push({ label: __('Search'), url: null }); break;
        case 'author': crumbs.push({ label: resolved.user.name, url: null }); break;
        default: break;
    }
    return crumbs;
}

export async function entryAncestors(cms: CmsHost, collection: CollectionDefinition, record: RecordShape): Promise<{ name: string; url: string }[]> {
    const chain: RecordShape[] = [];
    let parent = typeof record.parent === 'string' ? record.parent : null;
    for (let depth = 0; parent && depth < 8; depth++) {
        const found = (await cms.resource(`cms/${collection.name}`).getMany([parent], { principal: { kind: 'anonymous' } })).get(parent);
        if (!found) break;
        chain.unshift(found);
        parent = typeof found.parent === 'string' ? found.parent : null;
    }
    const urls = await cms.entries.urls(collection, chain);
    return chain.flatMap(entry => urls.get(entry.id) ? [{ name: String(entry.title ?? ''), url: urls.get(entry.id)! }] : []);
}

export interface SiteInfo { readonly title: string; readonly tagline: string; readonly logo: string | null; readonly homeUrl: string; readonly searchUrl: string; readonly locale: string; readonly url: string; readonly breadcrumbs: readonly BreadcrumbView[] }

export async function siteInfo(cms: CmsHost, locale?: string, page: { url?: string; page?: Resolved | { kind: string; locale: string } } = {}): Promise<SiteInfo> {
    const settings = await cms.settings.all();
    const languages = await cms.languages.get();
    const prefix = localePrefix(languages, locale ?? languages.default);
    return { title: settings['general.siteTitle'], tagline: settings['general.tagline'], logo: settings['general.logo'] || null, homeUrl: prefix || '/', searchUrl: `${prefix}/search`,
        locale: locale ?? languages.default, url: page.url ?? '', breadcrumbs: await breadcrumbTrail(cms, page.page, languages, locale ?? languages.default) };
}

export async function siteMenus(cms: CmsHost, theme: ThemeState, options: { locale?: string; user?: { name: string } | null; forms?: FormRequest; usage?: { user: boolean }; patternDrafts?: ReadonlyMap<string, readonly Block[]> } = {}): Promise<Record<string, readonly MenuItemView[]>> {
    const settings = await cms.settings.all();
    const languages = await cms.languages.get();
    const locale = options.locale ?? languages.default;
    const info = cms.themes.all().find(entry => entry.name === theme.name);
    const declared = info?.locations.map(location => location.name) ?? [];
    const locations = declared.length ? declared : ['primary'];
    const menus: Record<string, readonly MenuItemView[]> = {};
    const scopes = bindingScopes(settings, { user: options.user ?? null });
    const views = await Promise.all(locations.map(async location => {
        const menu = await cms.menus.forLocation(location, languages.multilingual ? locale : undefined).catch(() => null);
        if (menu) return menuViews(cms, menu, { scopes, locale, forms: options.forms, usage: options.usage, patternDrafts: options.patternDrafts });
        return location === 'primary' ? pageMenu(cms, languages, locale) : null;
    }));
    locations.forEach((location, index) => { if (views[index]) menus[location] = views[index]!; });
    return menus;
}

export async function contentMenus(cms: CmsHost, theme: ThemeState, blocks: readonly RenderedBlock[], options: { locale?: string; user?: { name: string } | null; forms?: FormRequest; usage?: { user: boolean } } = {}): Promise<Record<string, readonly MenuItemView[]>> {
    let found = false;
    walkBlocks(blocks, block => { if (block.type === 'core/navigation') found = true; });
    return found ? siteMenus(cms, theme, options) : {};
}

export async function areaViews(cms: CmsHost, declared: readonly { name: string; defaults: readonly Block[] }[], forms?: FormRequest, scopes?: BindingScopes, usage?: { user: boolean }, drafts?: ReadonlyMap<string, readonly Block[]>, patternDrafts?: ReadonlyMap<string, readonly Block[]>): Promise<Record<string, RenderedBlock[]>> {
    if (!declared.length) return {};
    const saved = await cms.areas.all().catch(() => new Map<string, { blocks: readonly Block[] }>());
    const available = new Set((await cms.blocks.available()).map(block => block.name));
    const blocks = new Map(declared.map(area => [area.name, (drafts?.get(area.name) ?? saved.get(area.name)?.blocks ?? area.defaults).filter(block => available.has(block.type))]));
    const all = [...blocks.values()].flat() as Block[];
    const patterns = await usedPatterns(cms, blockDocuments(all, cms.blocks.types), all, patternDrafts);
    const expanded = new Map([...blocks].map(([name, list]) => [name, expandPatterns(list as Block[], patterns)]));
    const ids = new Set<string>();
    for (const list of expanded.values()) for (const block of list) blockMediaIds(cms, block as { type: string; data: Record<string, unknown> }, ids);
    const files = cms.files && ids.size ? await cms.files.getMany([...ids]) : new Map<string, CmsFile>();
    const richText = bodyRenderer(cms, files, patterns);
    const areas = Object.fromEntries([...expanded].map(([name, list]) => [name, list.map(block => renderedBlock(cms, block as { _id: string; type: string; data: Record<string, unknown> }, files, doc => richText(doc, scopes), scopes, { patterns, usage }))]));
    await withForms(cms, Object.values(areas).flat(), forms);
    await withLatest(cms, Object.values(areas).flat());
    return areas;
}

async function withLatest(cms: CmsHost, blocks: readonly RenderedBlock[], locale?: string, options: { exclude?: string } = {}): Promise<void> {
    const found: RenderedBlock[] = [];
    walkBlocks(blocks, block => { if (block.type === 'core/latest-entries') found.push(block); });
    const languages = found.length ? await cms.languages.get() : null;
    for (const block of found) {
        const name = typeof block.data.collection === 'string' ? block.data.collection : '';
        const collection = cms.collections.all().find(entry => entry.name === name);
        if (!collection || collection.publishable === false) continue;
        const term = typeof block.data.term === 'string' && block.data.term ? block.data.term : '';
        const count = Math.min(Math.max(Number(block.data.count) || 5, 1), 24);
        const order = block.data.order === 'title' ? { field: 'title', direction: 'asc' as const } : { field: 'publishedAt', direction: block.data.order === 'oldest' ? 'asc' as const : 'desc' as const };
        try {
            const where: { [field: string]: FieldFilter } = { status: 'published', ...(languages && locale ? localeWhere(languages, locale) : {}) };
            if (term) {
                const found = await cms.taxonomies.get(term);
                const field = found ? collection.taxonomies?.find(taxonomy => taxonomy === found.taxonomy) : undefined;
                if (!field) { (block as { entries?: readonly EntryView[] }).entries = []; continue; }
                where[field] = { containsAny: (await cms.taxonomies.subtree(term)).slice(0, 50) };
            }
            const resource = cms.schema.resource(`cms/${collection.name}`);
            const author = typeof block.data.author === 'string' && block.data.author && 'authors' in resource.fields ? block.data.author : '';
            if (author) where.authors = { contains: author };
            const offset = Math.min(Math.max(Math.trunc(Number(block.data.offset) || 0), 0), 100);
            const exclude = block.data.excludeCurrent !== false && options.exclude ? options.exclude : '';
            const stickyFirst = block.data.stickyFirst === true && 'sticky' in resource.fields;
            const page = await cms.resource(`cms/${collection.name}`).list({ where, order, limit: Math.min(count + offset + (exclude ? 1 : 0) + (stickyFirst ? 10 : 0), 100) }, visitor);
            let records = page.records.filter(record => record.id !== exclude);
            if (stickyFirst) records = [...records.filter(record => record.sticky === true), ...records.filter(record => record.sticky !== true)];
            (block as { entries?: readonly EntryView[] }).entries = await entryViews(cms, collection, records.slice(offset, offset + count));
        } catch (error) { if (!isCmsError(error)) throw error; }
    }
}

function walkBlocks(blocks: readonly RenderedBlock[], visit: (block: RenderedBlock) => void): void {
    for (const block of blocks) {
        visit(block);
        if (block.children) walkBlocks(block.children, visit);
        for (const parts of Object.values(block.content ?? {})) walkBlocks(parts.flatMap(part => part.kind === 'block' ? [part.block] : []), visit);
    }
}

function bodyRenderer(cms: CmsHost, files: ReadonlyMap<string, CmsFile>, patterns: ReadonlyMap<string, Block[]>, usage?: { user: boolean }): (doc: RichTextDoc, scope?: BindingScopes, depth?: number) => BodyPart[] {
    const resizes = imageOptions(cms);
    const media = (id: string) => {
        const view = mediaView(files.get(id), resizes);
        return view ? { url: view.url, width: view.width, height: view.height, srcset: view.srcset } : null;
    };
    const text = (scope: BindingScopes) => (value: string) => {
        if (scope.user && usage && usesUserBinding(value)) usage.user = true;
        return resolveBindings(value, scope);
    };
    const parts = (doc: RichTextDoc, scope?: BindingScopes, depth = 0): BodyPart[] => richTextParts(doc, { media, ...(scope ? { text: text(scope) } : {}) }).flatMap((part): BodyPart[] => {
        if (part.kind === 'html') return [part];
        const inner = depth === 0 ? (doc: RichTextDoc) => parts(doc, scope, 1) : undefined;
        if (part.block.type === 'core/pattern' && depth !== 0) return [];
        return expandPatterns([part.block as Block], patterns).map(block => ({ kind: 'block' as const, block: renderedBlock(cms, block, files, inner, scope, { patterns, usage }) }));
    });
    return parts;
}

async function withForms(cms: CmsHost, blocks: readonly RenderedBlock[], request: FormRequest | undefined): Promise<void> {
    if (!request) return;
    const found: RenderedBlock[] = [];
    walkBlocks(blocks, block => { if (block.type === 'core/form') found.push(block); });
    for (const block of found) {
        const slug = typeof block.data.form === 'string' ? block.data.form : '';
        try {
            const form = slug ? await cms.forms.get(slug) : null;
            if (!form?.published) continue;
            const ids = new Set<string>();
            for (const entry of form.blocks) blockMediaIds(cms, entry, ids);
            const files = cms.files && ids.size ? await cms.files.getMany([...ids]) : new Map<string, CmsFile>();
            (block as { form?: FormView }).form = await formView(cms, form, request, entry => renderedBlock(cms, entry, files));
        } catch (error) {
            if (!isCmsError(error)) throw error;
            console.warn(`[cms] the form "${slug}" was left off the page: ${error.message}`);
        }
    }
}

async function pageMenu(cms: CmsHost, languages: SiteLanguages, locale: string): Promise<MenuItemView[]> {
    try {
        const pages = cms.collections.get('pages');
        const where = { status: 'published', parent: null, ...localeWhere(languages, locale) };
        const repository = cms.resource('cms/pages');
        const top = await repository.list({ where, order: { field: 'menuOrder', direction: 'asc' }, limit: 12 }, visitor);
        const urls = await cms.entries.urls(pages, top.records);
        return top.records.flatMap(record => {
            const url = urls.get(record.id);
            return url ? [{ id: record.id, label: recordTitle(record, 'title'), url, newTab: false, kind: 'entry' as const, description: '', className: '', attributes: {}, fields: {}, panel: null, children: [] }] : [];
        });
    } catch { return []; }
}

export async function menuViews(cms: CmsHost, items: readonly ResolvedMenuItem[], options: { scopes?: BindingScopes; locale?: string; forms?: FormRequest; usage?: { user: boolean }; patternDrafts?: ReadonlyMap<string, readonly Block[]> } = {}): Promise<MenuItemView[]> {
    const all = flattenResolved(items);
    if (!all.length) return [];
    const settings = await cms.settings.all();
    useImageSettings(cms, settings);
    const scopes = options.scopes ?? bindingScopes(settings);
    const locale = options.locale ?? (await cms.languages.get()).default;
    const declarations = Object.entries(fieldGroupDeclarations(cms.fieldGroups.for({ kind: 'menus' }).flatMap(group => group.blocks), cms.blocks.types));
    const panelIds = [...new Set(all.map(item => item.panel).filter((id): id is string => !!id))];
    const panels = new Map<string, Block[]>();
    if (panelIds.length) {
        try {
            for (const [id, record] of await cms.resource('cms/patterns').getMany(panelIds, renderer)) if (Array.isArray(record.content)) panels.set(id, record.content as Block[]);
        } catch (error) { if (!isCmsError(error)) throw error; }
        for (const id of panelIds) { const draft = options.patternDrafts?.get(id); if (draft) panels.set(id, [...draft]); }
        for (const [id, blocks] of panels) panels.set(id, blocks.map(block => fromPattern(block, id)));
    }
    const metaBlocks = all.flatMap(item => declarations.flatMap(([name, declaration]) => declaration.kind === 'blocks' && Array.isArray(item.meta[name]) ? item.meta[name] as Block[] : []));
    const stored = [...[...panels.values()].flat(), ...metaBlocks];
    const patterns = await usedPatterns(cms, blockDocuments(stored, cms.blocks.types), stored, options.patternDrafts);
    const expanded = new Map([...panels].map(([id, blocks]) => [id, expandPatterns(blocks, patterns)]));
    const ids = new Set<string>();
    for (const list of expanded.values()) for (const block of list) blockMediaIds(cms, block, ids);
    for (const item of all) for (const [name, declaration] of declarations) {
        const value = item.meta[name];
        if (declaration.media && typeof value === 'string') ids.add(value);
        if (declaration.media && Array.isArray(value)) for (const id of value) ids.add(String(id));
        if (declaration.kind === 'blocks' && Array.isArray(value)) for (const block of expandPatterns(value as Block[], patterns)) blockMediaIds(cms, block, ids);
    }
    const files = cms.files && ids.size ? await cms.files.getMany([...ids]) : new Map<string, CmsFile>();
    const richText = bodyRenderer(cms, files, patterns, options.usage);
    const render = (block: RenderedBlock) => renderedBlock(cms, block, files, doc => richText(doc, scopes), scopes, { patterns, ...(options.usage ? { usage: options.usage } : {}) });
    const references = await referencedRecords(cms, declarations, all.map(item => ({ id: item.id, rev: 0, createdAt: 0, updatedAt: 0, owner: null, ...item.meta })));
    const context: FieldViewContext = { full: true, files, resizes: imageOptions(cms), terms: new Map(), termUrl: () => null, references, patterns, richText: doc => richText(doc, scopes), render };
    const rendered: RenderedBlock[] = [];
    const view = (item: ResolvedMenuItem): MenuItemView => {
        const fields: Record<string, FieldView> = {};
        for (const [name, declaration] of declarations) {
            const typed = fieldViewOf(name, declaration, item.meta[name], locale, item.meta, context);
            if (typed !== undefined) fields[name] = typed;
        }
        const panel = item.panel && expanded.has(item.panel) ? expanded.get(item.panel)!.map(block => render(block as RenderedBlock)) : null;
        if (panel) rendered.push(...panel);
        return { id: item.id, label: item.label, url: item.url, newTab: item.newTab, kind: item.kind, description: item.description, className: item.className, attributes: item.attributes, fields, panel, children: item.children.map(view) };
    };
    const views = items.map(view);
    await withForms(cms, rendered, options.forms);
    await withLatest(cms, rendered, locale);
    return views;
}

function flattenResolved(items: readonly ResolvedMenuItem[]): ResolvedMenuItem[] {
    return items.flatMap(item => [item, ...flattenResolved(item.children)]);
}

export interface ImageOptions { readonly resizes: boolean; readonly widths: readonly number[]; readonly placeholder: boolean; readonly sizes: string }

const IMAGE_SETTINGS = new WeakMap<CmsHost, Omit<ImageOptions, 'resizes'>>();

function useImageSettings(cms: CmsHost, settings: SiteSettings): void {
    IMAGE_SETTINGS.set(cms, { widths: imageWidths(settings['media.imageWidths']), placeholder: settings['media.placeholder'] !== 'none', sizes: settings['media.sizes'] || '(min-width: 768px) 768px, 100vw' });
}

function imageOptions(cms: CmsHost): ImageOptions {
    return { resizes: cms.files?.resizes ?? false, ...(IMAGE_SETTINGS.get(cms) ?? { widths: IMAGE_WIDTHS, placeholder: true, sizes: '(min-width: 768px) 768px, 100vw' }) };
}

export function mediaView(file: CmsFile | undefined, imageOptions: ImageOptions): MediaView | null {
    if (!file) return null;
    const source = { ...file, version: file.updatedAt };
    const variants = imageOptions.resizes && transformable(file.contentType);
    const size = variants ? editedSize(file) : null;
    const { widths } = imageOptions;
    const url = variants && file.edits?.crop && size ? imageUrl(source, { width: Math.min(size.width, widths[widths.length - 1]!) }) : mediaUrl(file);
    return {
        url, alt: file.alt, width: size?.width ?? file.width, height: size?.height ?? file.height, contentType: file.contentType, name: file.name, size: file.size, caption: file.caption,
        srcset: variants ? imageSrcset(source, { widths }) : '',
        placeholder: imageOptions.placeholder ? file.placeholder : null, sizes: imageOptions.sizes, focus: file.edits?.focus ?? null,
    };
}

function markFirstImage(image: MediaView | null, content: readonly RenderedBlock[]): MediaView | null {
    if (image) return { ...image, priority: true };
    let done = false;
    walkBlocks(content, block => {
        if (done) return;
        const behind = typeof block.style?.image === 'string' ? block.style.image : '';
        const key = behind && block.media[behind]?.contentType.startsWith('image/') ? behind : block.type === 'core/image' && block.media.image ? 'image' : '';
        if (!key) return;
        (block.media as Record<string, MediaView>)[key] = { ...block.media[key]!, priority: true };
        done = true;
    });
    return image;
}

function renderedBlock(cms: CmsHost, block: { _id: string; type: string; data: Record<string, unknown>; layout?: RenderedBlock['layout']; style?: RenderedBlock['style']; when?: RenderedBlock['when']; children?: readonly unknown[]; pattern?: string; sourceId?: string; drawnBy?: string; dataOnly?: boolean },
    files: ReadonlyMap<string, CmsFile>, richText?: (doc: RichTextDoc) => BodyPart[], scope?: BindingScopes, refs: { patterns?: ReadonlyMap<string, Block[]>; usage?: { user: boolean }; depth?: number } = {}): RenderedBlock {
    const html: Record<string, string> = {};
    const media: Record<string, MediaView> = {};
    const icons: Record<string, BrandIcon> = {};
    const content: Record<string, BodyPart[]> = {};
    const resizes = imageOptions(cms);
    const type = cms.blocks.types.get(block.type);
    // Do not resolve bindings in code. A value in a Custom HTML block would run as markup.
    const bound = Object.entries(type?.fields ?? {}).filter(([, declaration]) => (declaration.kind === 'string' && !declaration.media) || (declaration.kind === 'text' && declaration.format !== 'code')).map(([key]) => key);
    const data = scope && bound.length ? resolveBlockBindings(block.data, bound, scope) : block.data;
    if (scope?.user && refs.usage && bound.some(key => usesUserBinding(block.data[key]))) refs.usage.user = true;
    for (const [key, declaration] of Object.entries(type?.fields ?? {})) {
        const entry = data[key];
        const raw = block.data[key];
        if (declaration.kind === 'text' && declaration.format === 'markdown' && hasBlockReference(raw) && (refs.depth ?? 0) === 0) {
            // Parse references before bindings resolve, so quotes in a value cannot break a tag.
            const parsed = parsedText(cms, raw);
            if (scope?.user && refs.usage && usesUserBinding(raw)) refs.usage.user = true;
            const resolve = (text: string) => scope ? resolveBindings(text, scope) : text;
            const inner = { ...refs, depth: 1 };
            content[key] = parsed.parts.flatMap((part): BodyPart[] => {
                if (part.kind === 'text') return part.text.trim() ? [{ kind: 'html', html: renderMarkdown(resolve(part.text)) }] : [];
                const child = { ...part.block, _id: `${block._id}-${part.block._id}`.slice(0, 40) };
                if (child.type === PATTERN_REFERENCE) {
                    const blocks = refs.patterns?.get(String(child.data.pattern ?? '')) ?? [];
                    return blocks.filter(entry => entry.type !== PATTERN_REFERENCE).map(entry => ({ kind: 'block' as const, block: renderedBlock(cms, prefixIds(entry, `${child._id}-`), files, richText, scope, inner) }));
                }
                return [{ kind: 'block', block: renderedBlock(cms, child, files, richText, scope, inner) }];
            });
            html[key] = parsed.parts.map(part => part.kind === 'text' ? renderMarkdown(resolve(part.text)) : '').join('');
        } else if (declaration.kind === 'text' && declaration.format === 'markdown' && typeof entry === 'string') html[key] = renderMarkdown(entry);
        if (declaration.kind === 'richtext' && entry && typeof entry === 'object') content[key] = richText ? richText(entry as RichTextDoc) : richTextParts(entry as RichTextDoc).filter(part => part.kind === 'html');
        for (const id of declaration.media ? (Array.isArray(entry) ? entry : [entry]) : []) {
            const view = mediaView(files.get(id as string), resizes);
            if (view) media[id as string] = view;
        }
        for (const url of declaration.brand ? (Array.isArray(entry) ? entry : [entry]) : []) {
            const brand = typeof url === 'string' ? brandIcon(url) : null;
            if (brand) icons[url as string] = brand;
        }
    }
    if (block.type === 'core/share') for (const network of Array.isArray(data.networks) ? data.networks as string[] : []) {
        const brand = SHARE_BRAND_URLS[network as keyof typeof SHARE_BRAND_URLS];
        const icon = brand ? brandIcon(brand) : null;
        if (icon) icons[network] = icon;
    }
    for (const id of [block.style?.image, block.style?.video]) {
        const view = typeof id === 'string' && id ? mediaView(files.get(id), resizes) : null;
        if (view) media[id as string] = view;
    }
    const children = Array.isArray(block.children) ? (block.children as RenderedBlock[]).map(child => renderedBlock(cms, child, files, richText, scope, refs)) : undefined;
    return { _id: block._id, type: block.type, data, html, media, ...(Object.keys(icons).length ? { icons } : {}), ...(Object.keys(content).length ? { content } : {}), ...(block.dataOnly || (type && blockIsData(type)) ? { dataOnly: true } : {}),
        ...(block.pattern ? { pattern: block.pattern } : {}), ...(block.pattern || block.sourceId ? { sourceId: block.sourceId ?? block._id } : {}),
        ...(block.drawnBy ? { drawnBy: block.drawnBy } : {}),
        ...(block.layout ? { layout: block.layout } : {}), ...(block.style ? { style: block.style } : {}), ...(block.when ? { when: block.when } : {}), ...(children ? { children } : {}) };
}

function blockMediaIds(cms: CmsHost, block: { type: string; data: Record<string, unknown>; style?: RenderedBlock['style']; children?: readonly unknown[] }, into: Set<string>): void {
    for (const id of [block.style?.image, block.style?.video]) if (typeof id === 'string' && id) into.add(id);
    for (const [key, declaration] of Object.entries(cms.blocks.types.get(block.type)?.fields ?? {})) {
        const entry = block.data[key];
        if (declaration.media && typeof entry === 'string') into.add(entry);
        if (declaration.media && Array.isArray(entry)) for (const id of entry) into.add(id as string);
        if (declaration.kind === 'richtext' && entry && typeof entry === 'object') docMediaIds(cms, entry as RichTextDoc, into);
    }
    for (const child of Array.isArray(block.children) ? block.children as RenderedBlock[] : []) blockMediaIds(cms, child, into);
    for (const referenced of referencedBlocks(cms, block)) if (referenced.type !== PATTERN_REFERENCE) blockMediaIds(cms, referenced, into);
}

function docMediaIds(cms: CmsHost, doc: RichTextDoc, into: Set<string>): void {
    for (const node of doc.content) {
        if (node.type === 'cmsBlock' && node.attrs) blockMediaIds(cms, node.attrs as unknown as RenderedBlock, into);
        if (node.type === 'image' && typeof node.attrs?.mediaId === 'string') into.add(node.attrs.mediaId);
    }
}

/** The patterns that blocks use, by ID or name, and the blocks that server code of plugins draws, by `drawnKey()`. */
async function usedPatterns(cms: CmsHost, docs: readonly RichTextDoc[], blocks: readonly Block[], drafts?: ReadonlyMap<string, readonly Block[]>): Promise<Map<string, Block[]>> {
    const patterns = await storedPatterns(cms, docs, blocks);
    for (const [id, draft] of drafts ?? []) patterns.set(id, [...draft]);
    const all = [...docs.flatMap(doc => richTextBlocks(doc) as Block[]), ...flattenBlocks([...blocks, ...[...patterns.values()].flat()])];
    const drawn = new Map(all.filter(block => cms.blocks.types.get(block.type)?.server).map(block => [drawnKey(block), block]));
    await Promise.all([...drawn].map(async ([key, block]) => { patterns.set(key, await cms.plugins.drawBlock(block.type, block.data)); }));
    return patterns;
}

const drawnKey = (block: Block) => `${block.type} ${JSON.stringify(block.data)}`;

async function storedPatterns(cms: CmsHost, docs: readonly RichTextDoc[], blocks: readonly Block[]): Promise<Map<string, Block[]>> {
    const all = [...docs.flatMap(doc => richTextBlocks(doc)), ...flattenBlocks(blocks)];
    const ids = [...new Set(all.filter(block => block.type === 'core/pattern').map(block => String(block.data.pattern ?? '')))].filter(Boolean);
    const names = [...new Set(all.flatMap(block => referencedBlocks(cms, block as { type: string; data: Record<string, unknown> })).filter(block => block.type === PATTERN_REFERENCE).map(block => String(block.data.pattern ?? '')))].filter(Boolean).slice(0, 50);
    if (!ids.length && !names.length) return new Map();
    const repository = cms.resource('cms/patterns');
    const found = new Map<string, Block[]>();
    const keep = (key: string, record: RecordShape) => { if (Array.isArray(record.content)) found.set(key, record.content as Block[]); };
    const guarded = async (read: () => Promise<void>) => {
        try { await read(); } catch (error) { if (!isCmsError(error)) throw error; }
    };
    await guarded(async () => {
        for (const [id, record] of await repository.getMany([...new Set([...ids, ...names])], renderer)) keep(id, record);
    });
    const unnamed = names.filter(name => !found.has(name));
    if (unnamed.length) await guarded(async () => {
        const { records } = await repository.list({ limit: 100 }, renderer);
        for (const record of records) {
            const name = typeof record.title === 'string' ? slugify(record.title) : '';
            if (unnamed.includes(name) && !found.has(name)) keep(name, record);
        }
    });
    return found;
}

function expandPatterns(blocks: readonly Block[], patterns: ReadonlyMap<string, Block[]>): Block[] {
    return blocks.flatMap(block => {
        if (block.type === 'core/pattern') {
            const id = String(block.data.pattern ?? '');
            return drawnBlocks((patterns.get(id) ?? []).filter(inner => inner.type !== 'core/pattern').map(inner => fromPattern(inner, id)), patterns).map(inner => prefixIds(inner, `${block._id}-`));
        }
        return block.children ? [{ ...block, children: expandPatterns(block.children, patterns) }] : drawnBlocks([block], patterns);
    });
}

/** Puts a group with the drawn blocks in the place of each block that server code draws. An empty one stays, so the page keeps its cache tag. */
function drawnBlocks(blocks: readonly Block[], patterns: ReadonlyMap<string, Block[]>): Block[] {
    return blocks.map((block: Block & { pattern?: string; sourceId?: string }) => {
        const drawn = patterns.size && !block.type.startsWith('core/') ? patterns.get(drawnKey(block)) : undefined;
        if (!drawn) return block.children ? { ...block, children: drawnBlocks(block.children, patterns) } : block;
        const from = { sourceId: block.sourceId ?? block._id, ...(block.pattern ? { pattern: block.pattern } : {}) };
        const mark = (inner: Block): Block => ({ ...inner, ...from, ...(inner.children ? { children: inner.children.map(mark) } : {}) });
        return { ...block, type: 'core/group', data: {}, drawnBy: block.type.split('/')[0], ...(drawn.length ? {} : { dataOnly: true }), children: drawn.map(inner => prefixIds(mark(inner), `${block._id}-`)) };
    });
}

export function fromPattern(block: Block, pattern: string): Block {
    return { ...block, pattern, sourceId: block._id, ...(block.children ? { children: block.children.map(child => fromPattern(child, pattern)) } : {}) } as Block;
}

function prefixIds(block: Block, prefix: string): Block {
    return { ...block, _id: `${prefix}${block._id}`.slice(0, 40), ...(block.children ? { children: block.children.map(child => prefixIds(child, prefix)) } : {}) };
}

export function commentResult(value: string | undefined): Pick<CommentsView, 'notice' | 'error'> {
    if (value === 'held' || value === 'posted') return { notice: value, error: '' };
    if (value === 'closed' || value === 'sign-in' || value === 'too-fast' || value === 'invalid' || value === 'bot') return { notice: '', error: value };
    return { notice: '', error: '' };
}

export interface EntryViewOptions {
    full?: boolean;
    comment?: Pick<CommentsView, 'notice' | 'error'>;
    user?: { name: string } | null;
    roles?: readonly string[];
    editable?: ReadonlySet<string>;
    /** Set when a binding reads the signed-in user, so the page is not cached for everyone. */
    usage?: { user: boolean };
    unlocked?: ReadonlySet<string>;
    forms?: FormRequest;
    patternDrafts?: ReadonlyMap<string, readonly Block[]>;
}

const NOT_DETAILS = new Set(['title', 'slug', 'status', 'publishedAt', 'parent', 'menuOrder', 'excerpt', 'summary', 'sticky', 'seo', 'locale', 'translationGroup', 'commentsOpen', 'template']);
const NOT_FIELDS = new Set(['seo', 'translationGroup']);

async function referencedRecords(cms: CmsHost, fields: readonly (readonly [string, FieldDeclaration])[], records: readonly RecordShape[]): Promise<Map<string, EntryReference>> {
    const byTarget = new Map<string, Set<string>>();
    for (const [name, declaration] of fields) {
        if (declaration.kind !== 'reference' || !declaration.target) continue;
        for (const record of records) if (typeof record[name] === 'string' && record[name]) byTarget.set(declaration.target, (byTarget.get(declaration.target) ?? new Set()).add(record[name] as string));
    }
    const found = new Map<string, EntryReference>();
    for (const [target, ids] of byTarget) {
        try {
            const resource = cms.schema.resource(target);
            const rows = await cms.resource(target).getMany([...ids].slice(0, 100), visitor);
            const collection = target.startsWith('cms/') ? cms.collections.all().find(entry => entry.name === target.slice(4)) : undefined;
            const urls = collection ? await cms.entries.urls(collection, [...rows.values()]) : new Map<string, string | null>();
            for (const row of rows.values()) found.set(`${target}:${row.id}`, { id: row.id, title: recordTitle(row, resource.titleField ?? 'title'), url: urls.get(row.id) ?? null });
        } catch (error) { if (!isCmsError(error)) throw error; }
    }
    return found;
}

function isTextField(declaration: FieldDeclaration): boolean {
    return declaration.kind === 'richtext' || (declaration.kind === 'text' && declaration.format === 'markdown');
}

function textBlock(field: string, parts: readonly BodyPart[]): RenderedBlock {
    return { _id: `field-${field}`.slice(0, 40), type: 'core/richtext', data: {}, html: {}, media: {}, content: { text: parts }, field };
}

export function isProtected(record: RecordShape): boolean {
    return typeof record.password === 'string' && record.password.length > 0;
}

export function isMembersOnly(record: RecordShape): boolean {
    return record.membersOnly === true;
}

export function memberRoles(record: RecordShape): string[] {
    return Array.isArray(record.memberRoles) ? record.memberRoles.filter((role): role is string => typeof role === 'string' && role !== '') : [];
}

export interface EntryReader {
    readonly signedIn: boolean;
    readonly roles?: readonly string[];
    readonly editor?: boolean;
    readonly unlocked?: ReadonlySet<string> | undefined;
}

/** The password rule wins. Signing in does not unlock a protected entry. */
export function entryLock(record: RecordShape, reader: EntryReader): 'password' | 'members' | null {
    if (reader.editor) return null;
    if (isProtected(record) && !reader.unlocked?.has(record.id)) return 'password';
    if (!isMembersOnly(record)) return null;
    if (!reader.signedIn) return 'members';
    const roles = memberRoles(record);
    return roles.length && !roles.some(role => reader.roles?.includes(role)) ? 'members' : null;
}

export async function openMatches(cms: CmsHost, resourceId: string, records: readonly RecordShape[], principal: Principal): Promise<RecordShape[]> {
    const signedIn = principal.kind === 'user';
    const editable = signedIn ? await cms.resource(resourceId).editable(records, { principal }) : new Set<string>();
    return records.filter(record => !entryLock(record, { editor: editable.has(record.id), signedIn, roles: signedIn ? principal.roles : [] }));
}

export async function requestLock(cms: CmsHost, record: RecordShape, resourceId: string, principal: Principal, cookie: string | undefined): Promise<'password' | 'members' | null> {
    const editor = principal.kind === 'user' && await cms.resource(resourceId).canUpdate(record, { principal });
    const unlocked = isProtected(record) && cookie !== undefined && cookie === await unlockToken(record);
    return entryLock(record, { signedIn: principal.kind === 'user', roles: principal.kind === 'user' ? principal.roles : [], editor, unlocked: unlocked ? new Set([record.id]) : undefined });
}

export async function bindableEntry(cms: CmsHost, collection: string, record: RecordShape, principal: Principal, cookie: string | undefined): Promise<RecordShape> {
    const resource = `cms/${collection}`;
    if (await requestLock(cms, record, resource, principal, cookie)) return lockedView(record, cms.schema.resource(resource).fields);
    const { password: _password, ...open } = record;
    return open as RecordShape;
}

export function unlockCookie(record: RecordShape): string {
    return `cms_unlock_${record.id}`;
}
export async function unlockToken(record: RecordShape): Promise<string> {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cms-unlock:${record.id}:${String(record.password)}`)));
    return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

interface FieldViewContext {
    readonly full: boolean;
    readonly files: ReadonlyMap<string, CmsFile>;
    readonly resizes: ImageOptions;
    readonly terms: ReadonlyMap<string, TermShape>;
    readonly termUrl: (term: TermShape, locale: string) => string | null;
    readonly references: ReadonlyMap<string, EntryReference>;
    readonly patterns: ReadonlyMap<string, Block[]>;
    readonly richText: (doc: RichTextDoc, scope: Readonly<Record<string, unknown>>) => BodyPart[];
    readonly render: (block: RenderedBlock, scope: Readonly<Record<string, unknown>>) => RenderedBlock;
}

function fieldViewOf(name: string, declaration: FieldDeclaration, value: unknown, locale: string, scope: Readonly<Record<string, unknown>>, context: FieldViewContext): FieldView | undefined {
    const { full, files, resizes, terms, termUrl, references, patterns } = context;
    if (declaration.kind === 'vector' || declaration.kind === 'bigint') return undefined;
    if ((declaration.kind === 'richtext' || declaration.kind === 'blocks' || (declaration.kind === 'text' && declaration.format === 'markdown')) && !full) return undefined;
    if (value === undefined || value === null || value === '') return null;
    if (declaration.multiple && !declaration.taxonomy && !declaration.media && Array.isArray(value)) {
        const items = value.map((item, index) => fieldViewOf(`${name}-${index + 1}`, { ...declaration, multiple: false }, item, locale, scope, context));
        if (items.some(item => item === undefined)) return undefined;
        return declaration.kind === 'richtext' || (declaration.kind === 'text' && declaration.format === 'markdown')
            ? items.flatMap(item => (item as readonly RenderedBlock[] | null) ?? []).map(block => ({ ...block, field: name }))
            : items.filter((item): item is Exclude<FieldView, null> => item !== null) as FieldView;
    }
    if (declaration.taxonomy) return ((value as string[] | undefined) ?? []).map(id => terms.get(id)).filter((term): term is TermShape => !!term).map((term): TermLink => ({ name: term.name, url: termUrl(term, locale), icon: term.icon }));
    if (declaration.media && Array.isArray(value)) return value.map(id => mediaView(files.get(String(id)), resizes)).filter((view): view is MediaView => !!view);
    if (declaration.media) return mediaView(files.get(String(value)), resizes);
    if (declaration.kind === 'reference') return references.get(`${declaration.target}:${String(value)}`) ?? null;
    if (declaration.kind === 'richtext') return typeof value === 'object' ? [textBlock(name, context.richText(value as RichTextDoc, scope))] : null;
    if (declaration.kind === 'text' && declaration.format === 'markdown') {
        if (hasBlockReference(value)) return [textBlock(name, context.render({ _id: name, type: 'core/paragraph', data: { text: value }, html: {}, media: {} }, scope).content?.text ?? [])];
        return [textBlock(name, [{ kind: 'html', html: renderMarkdown(String(value)) }])];
    }
    if (declaration.kind === 'blocks') return Array.isArray(value) ? (expandPatterns(value as Block[], patterns) as RenderedBlock[]).map(block => context.render(block, scope)) : [];
    return value as FieldView;
}

export function readingTime(text: string): number {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return words ? Math.max(1, Math.round(words / 200)) : 0;
}

export async function entryViews(cms: CmsHost, collection: CollectionDefinition, records: readonly RecordShape[], options: EntryViewOptions = {}): Promise<EntryView[]> {
    const resource = cms.schema.resource(`cms/${collection.name}`);
    const settings = await cms.settings.all();
    useImageSettings(cms, settings);
    const languages = await cms.languages.get();
    const resizes = imageOptions(cms);
    const fields = Object.entries(resource.fields);
    const contentFields = fields.filter(([, declaration]) => (declaration.kind === 'blocks' && !declaration.form) || isTextField(declaration));
    const blocksFields = contentFields.filter(([, declaration]) => declaration.kind === 'blocks');
    const imageField = fields.find(([, declaration]) => declaration.kind === 'string' && declaration.media);
    const excerptField = fields.find(([name, declaration]) => name === 'excerpt' && declaration.kind === 'text');
    const docs = options.full ? records.flatMap(record => [
        ...fields.filter(([, declaration]) => declaration.kind === 'richtext').map(([name]) => record[name]).filter((value): value is RichTextDoc => !!value && typeof value === 'object'),
        ...fields.filter(([, declaration]) => declaration.kind === 'blocks').flatMap(([name]) => Array.isArray(record[name]) ? blockDocuments(record[name] as Block[], cms.blocks.types) : []),
    ]) : [];
    const stored = (record: RecordShape) => blocksFields.flatMap(([name]) => Array.isArray(record[name]) ? record[name] as Block[] : []);
    const patterns = await usedPatterns(cms, docs, options.full ? records.flatMap(stored) : [], options.patternDrafts);
    const contentPlain = (record: RecordShape): string => {
        let text = '';
        for (const [name, declaration] of contentFields) {
            const value = record[name];
            if (text.length >= 4000) break;
            if (declaration.kind === 'blocks' && Array.isArray(value)) text += ` ${blocksPlain(value as Block[], cms.blocks.types, doc => richTextPlain(doc), 4000 - text.length)}`;
            else if (declaration.kind === 'richtext' && value && typeof value === 'object') text += ` ${richTextPlain(value as RichTextDoc)}`;
            else if (declaration.kind === 'text' && typeof value === 'string') text += ` ${value}`;
        }
        return resolveBindings(text.trim(), bindingScopes(settings, { entry: record, user: null })).slice(0, 4000);
    };
    const mediaIds = new Set<string>();
    for (const record of records) for (const [name, declaration] of fields) {
        const value = record[name];
        if (declaration.media && typeof value === 'string') mediaIds.add(value);
        if (declaration.media && Array.isArray(value)) for (const id of value) mediaIds.add(id as string);
        if (!options.full) continue;
        if (declaration.kind === 'blocks' && Array.isArray(value)) for (const block of expandPatterns(value as Block[], patterns) as RenderedBlock[]) blockMediaIds(cms, block, mediaIds);
    }
    for (const doc of docs) docMediaIds(cms, doc, mediaIds);
    if (options.full) for (const list of patterns.values()) for (const block of list as RenderedBlock[]) blockMediaIds(cms, block, mediaIds);
    const files = cms.files ? await cms.files.getMany([...mediaIds]) : new Map<string, CmsFile>();
    const articles = ARTICLE_TYPES.has(collection.schema?.type ?? 'WebPage');
    const found = articles ? await authorsOf(cms, records.flatMap(record => entryAuthors(record))) : new Map<string, AuthorProfile>();
    const owners = articles && settings['seo.authorPages'] ? await cms.users.withSlugs(found) : found;
    const references = await referencedRecords(cms, fields, records);
    const taxonomyFields = fields.filter(([, declaration]) => declaration.taxonomy);
    const terms = await cms.taxonomies.getMany(records.flatMap(record => taxonomyFields.flatMap(([name]) => (record[name] as string[] | undefined) ?? [])));
    const urls = await cms.entries.urls(collection, records);
    const termUrl = (term: TermShape, locale: string) => {
        const taxonomy = cms.taxonomies.declaration(term.taxonomy);
        return taxonomy.path ? `${localePrefix(languages, locale)}/${taxonomy.path}/${term.slug}` : null;
    };
    const parts = bodyRenderer(cms, files, patterns, options.usage);
    const render = (block: RenderedBlock, record: RecordShape) => {
        const scopes = bindingScopes(settings, { entry: record, user: options.user ?? null });
        return renderedBlock(cms, block, files, doc => parts(doc, scopes), scopes, { patterns, ...(options.usage ? { usage: options.usage } : {}) });
    };
    const context: FieldViewContext = {
        full: options.full === true, files, resizes, terms, termUrl, references, patterns,
        richText: (doc, scope) => parts(doc, bindingScopes(settings, { entry: scope, user: options.user ?? null })),
        render: (block, scope) => render(block, scope as RecordShape),
    };
    const views: EntryView[] = [];
    for (const record of records) {
        const locale = typeof record.locale === 'string' ? record.locale : languages.default;
        const lock = entryLock(record, { unlocked: options.unlocked, signedIn: Boolean(options.user), roles: options.roles ?? [], editor: options.editable?.has(record.id) === true });
        const locked = lock !== null;
        if (isMembersOnly(record) && options.usage) options.usage.user = true;
        const typed: Record<string, FieldView> = {};
        for (const [name, declaration] of fields) {
            if (NOT_FIELDS.has(name) || name === 'password' || locked) continue;
            const view = fieldViewOf(name, declaration, record[name], locale, record, context);
            if (view !== undefined) typed[name] = view;
        }
        const parts = options.full && !locked ? contentFields.map(([name]) => [name, ((typed[name] as readonly RenderedBlock[] | null | undefined) ?? []).length] as const).filter(([, count]) => count > 0) : [];
        const content = withHeadingAnchors(parts.flatMap(([name]) => typed[name] as readonly RenderedBlock[]));
        // `withContentFields` reads these from `content`, so the page state holds the blocks once.
        for (const [name] of parts) delete typed[name];
        const details = options.full ? fields.filter(([name, declaration]) => !NOT_DETAILS.has(name) && !declaration.taxonomy && !declaration.media
            && !['text', 'blocks', 'richtext', 'json', 'reference', 'vector', 'bigint'].includes(declaration.kind) && typed[name] !== null && typed[name] !== undefined && typed[name] !== '' && !(Array.isArray(typed[name]) && !(typed[name] as unknown[]).length))
            .map(([name, declaration]) => ({ label: declaration.label ?? name, value: displayValue(declaration.kind, typed[name], settings) })) : [];
        const featured = imageField ? mediaView(files.get(String(record[imageField[0]] ?? '')), resizes) : null;
        views.push(withContentFields({
            id: record.id, title: recordTitle(record, 'title'), url: urls.get(record.id) ?? null, collection: collection.name, kind: collection.singular,
            date: typeof record.publishedAt === 'number' ? formatSiteDate(record.publishedAt, settings) : '',
            updated: collection.publishable === false ? '' : formatSiteDate(record.updatedAt, settings),
            readingTime: locked ? 0 : readingTime(contentPlain(record)),
            authors: articles ? entryAuthors(record).map(id => owners.get(id)).filter(user => user !== undefined)
                .map(user => ({ name: user.name, url: settings['seo.authorPages'] ? authorUrl(user.slug, localePrefix(languages, locale)) : null, avatar: user.avatar })) : [],
            excerpt: locked ? '' : excerptField && record.excerpt ? String(record.excerpt) : typeof record.summary === 'string' && record.summary ? excerptOf(record.summary, 40) : excerptOf(contentPlain(record), 40),
            summary: locked || typeof record.summary !== 'string' ? '' : record.summary,
            content,
            contentFields: parts,
            image: options.full && settings['media.eagerFirstImage'] && records.length === 1 ? markFirstImage(featured, content) : featured,
            terms: taxonomyFields.map(([name, declaration]) => ({
                label: cms.taxonomies.declaration(declaration.taxonomy!).label,
                terms: ((record[name] as string[] | undefined) ?? []).map(id => terms.get(id)).filter((term): term is TermShape => !!term).map(term => ({ name: term.name, url: termUrl(term, locale), icon: term.icon })),
            })),
            fields: typed,
            details,
            template: typeof record.template === 'string' && record.template ? record.template : null,
            locale,
            comments: options.full && collection.comments && !locked && cms.comments.enabled(settings) ? await commentsView(cms, collection, record, urls.get(record.id) ?? '/', settings, options) : null,
            locked: lock,
        }));
        if (options.full && !locked) {
            const parts = await entryViewParts(cms, collection, record, views.at(-1)!, Boolean(options.user));
            if (parts) {
                const view = views.at(-1)!;
                const around = (blocks: readonly Block[]) => (expandPatterns(blocks, patterns) as RenderedBlock[]).map(block => render(block, record));
                content.unshift(...around(parts.before));
                content.push(...around(parts.after));
                views[views.length - 1] = { ...view, title: parts.title, excerpt: parts.excerpt };
            }
        }
        if (options.full) {
            await withForms(cms, content, options.forms);
            await withLatest(cms, content, locale, { exclude: record.id });
        }
    }
    return views;
}

export async function entryViewParts(cms: CmsHost, collection: CollectionDefinition, record: RecordShape, view: EntryView, signedIn: boolean): Promise<EntryViewParts | null> {
    const original: EntryViewParts = { title: view.title, excerpt: view.excerpt, before: [], after: [] };
    const { password: _password, ...visible } = record;
    const changed = await cms.hooks.applyFilters(siteEntryView, original, { collection: collection.name, id: record.id, url: view.url, record: visible as RecordShape, signedIn }).catch(() => original);
    if (changed === original || !changed || typeof changed !== 'object') return null;
    const blocks = (value: unknown): Block[] => {
        if (!Array.isArray(value) || !value.length || value.length > 10 || JSON.stringify(value).length > 64_000) return [];
        const { blocks: valid, errors } = validateBlocks(value as Block[], cms.blocks.types);
        return Object.keys(errors).length || flattenBlocks(valid).some(block => ENTRY_VIEW_REFUSED_BLOCKS.has(block.type)) ? [] : valid;
    };
    const text = (value: unknown, fallback: string, max: number) => typeof value === 'string' ? value.slice(0, max) : fallback;
    return { title: text(changed.title, view.title, 300) || view.title, excerpt: text(changed.excerpt, view.excerpt, 1000), before: blocks(changed.before), after: blocks(changed.after) };
}

function commentHtml(text: string): string {
    return text.split(/\n{2,}/).map(paragraph => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br>')}</p>`).join('');
}

async function commentsView(cms: CmsHost, collection: CollectionDefinition, record: RecordShape, url: string, settings: SiteSettings, options: EntryViewOptions): Promise<CommentsView> {
    const open = cms.comments.open(collection, record, settings);
    let comments: CommentShape[] = [];
    let users = new Map<string, AuthorProfile>();
    try {
        comments = await cms.comments.forEntry(`cms/${collection.name}`, record.id);
        users = await authorsOf(cms, comments.map(comment => comment.userId).filter((id): id is string => !!id));
    } catch (error) {
        comments = [];
        console.warn(`[cms] the comments of ${collection.name}/${record.id} were left off the page: ${error instanceof Error ? error.message : String(error)}`);
    }
    const depth = settings['discussion.threadDepth'];
    const byParent = new Map<string | null, CommentShape[]>();
    const known = new Set(comments.map(comment => comment.id));
    for (const comment of comments) {
        const parent = comment.parentId && known.has(comment.parentId) ? comment.parentId : null;
        byParent.set(parent, [...(byParent.get(parent) ?? []), comment]);
    }
    const thread = (parent: string | null, level: number): CommentView[] => (byParent.get(parent) ?? []).map(comment => ({
        id: comment.id, author: comment.userId ? users.get(comment.userId)?.name || comment.authorName || __('Anonymous') : comment.authorName || __('Anonymous'),
        authorUrl: /^https?:\/\//.test(comment.authorUrl) ? comment.authorUrl : null,
        avatar: comment.userId ? users.get(comment.userId)?.avatar ?? null : null,
        date: formatSiteDate(comment.createdAt, settings, { time: settings['general.timeFormat'] }),
        html: commentHtml(comment.content),
        replies: level < depth ? thread(comment.id, level + 1) : [],
        replyable: open && level < depth,
    }));
    const siteKey = env('TURNSTILE_SITE_KEY', '');
    return {
        open, count: comments.length, items: thread(null, 1), notice: options.comment?.notice ?? '', error: options.comment?.error ?? '',
        form: open ? {
            action: '/api/cms/comments', collection: collection.name, entry: record.id, userName: options.user?.name ?? '',
            requireNameEmail: settings['discussion.requireNameEmail'], requireSignIn: settings['discussion.requireSignIn'] && !options.user,
            signInUrl: `/auth/login?next=${encodeURIComponent(url)}`,
            turnstileSiteKey: siteKey && env('TURNSTILE_SECRET_KEY', '') ? siteKey : null,
        } : null,
    };
}

function displayValue(kind: string, value: unknown, settings: SiteSettings): string {
    if (kind === 'boolean') return value ? 'Yes' : 'No';
    if (kind === 'datetime' && typeof value === 'number') return formatSiteDate(value, settings, { time: settings['general.timeFormat'] });
    if (kind === 'number' && typeof value === 'number') return value.toLocaleString('en-US');
    if (Array.isArray(value)) return value.join(', ');
    return String(value);
}

/** `list()` refuses a larger offset. */
const LIST_REACH = 10_000;
/** Entries of each collection that an author page over several collections reads. */
const MERGED_REACH = 1000;

function pagesOf(total: number, perPage: number, reach: number): number {
    return Math.max(1, Math.min(Math.ceil(total / perPage), Math.floor(reach / perPage) + 1));
}

export async function archive(cms: CmsHost, collection: CollectionDefinition, page: number, options: { where?: { [field: string]: FieldFilter }; base: string; perPage?: number; locale?: string }): Promise<Pick<ArchiveView, 'entries' | 'paging'>> {
    const perPage = options.perPage ?? await cms.settings.get('reading.postsPerPage');
    const languages = await cms.languages.get();
    const repository = cms.resource(`cms/${collection.name}`);
    const publishable = collection.publishable !== false;
    const where = { ...(publishable ? { status: 'published' } : {}), ...localeWhere(languages, options.locale ?? languages.default), ...(options.where ?? {}) };
    const order = publishable ? { field: 'publishedAt', direction: 'desc' as const } : { field: 'title', direction: 'asc' as const };
    const offset = (page - 1) * perPage;
    const [list, total] = await Promise.all([
        offset > LIST_REACH ? { records: [] } : repository.list({ where, order, limit: Math.min(perPage, 100), offset }, visitor),
        repository.count({ where }, visitor),
    ]);
    let records = [...list.records];
    if (page === 1 && collection.name === 'posts' && !options.where) records = [...records.filter(record => record.sticky === true), ...records.filter(record => record.sticky !== true)];
    return { entries: await entryViews(cms, collection, records), paging: { page, pages: pagesOf(total, perPage, LIST_REACH), base: options.base } };
}

export type Resolved =
    | { kind: 'entry'; collection: CollectionDefinition; record: RecordShape; locale: string }
    | { kind: 'archive'; collection: CollectionDefinition; locale: string }
    | { kind: 'term'; term: TermShape; ancestors: TermShape[]; locale: string }
    | { kind: 'home'; locale: string }
    | { kind: 'search'; locale: string }
    | { kind: 'author'; user: CmsUser; locale: string }
    | { kind: 'redirect'; url: string; status?: 301 | 302 | 307 | 308 }
    | { kind: 'gone' }
    | { kind: 'none'; locale: string };

export async function resolvePath(cms: CmsHost, segments: readonly string[]): Promise<Resolved> {
    const languages = await cms.languages.get();
    const prefixed = languages.multilingual && segments.length > 0 && languages.all.includes(segments[0]!);
    const locale = prefixed ? segments[0]! : languages.default;
    const rest = prefixed ? segments.slice(1) : segments;
    const resolved = await resolveIn(cms, languages, locale, rest, segments);
    // The default language can change, so these redirects are temporary.
    const prefix = localePrefix(languages, locale);
    if (['home', 'archive', 'term', 'author', 'search'].includes(resolved.kind) && prefix !== (prefixed ? `/${segments[0]}` : '')) {
        return { kind: 'redirect', url: `${prefix}/${rest.join('/')}`.replace(/\/$/, '') || '/', status: 302 };
    }
    return resolved;
}

async function resolveIn(cms: CmsHost, languages: SiteLanguages, locale: string, rest: readonly string[], segments: readonly string[]): Promise<Resolved> {
    const prefixed = rest.length < segments.length;
    if (!rest.length) return { kind: 'home', locale };
    if (prefixed && rest.length === 1 && rest[0] === 'search') return { kind: 'search', locale };
    if (rest.some(segment => !/^[a-z0-9-]{1,200}$/.test(segment))) return { kind: 'none', locale };
    const path = rest.join('/');
    // `/<path>` is the archive and `/<path>/<slug>` is an entry.
    for (const collection of cms.collections.all()) {
        if (!collection.path) continue;
        if (path === collection.path) return { kind: 'archive', collection, locale };
        if (!path.startsWith(`${collection.path}/`)) continue;
        const slugs = path.slice(collection.path.length + 1).split('/');
        if (!collection.hierarchical && slugs.length > (collection.permalink === 'category' ? 2 : 1)) return { kind: 'none', locale };
        const found = await bySlug(cms, collection, slugs.at(-1)!, languages, locale);
        return found ? canonical(cms, collection, found, segments) : { kind: 'none', locale };
    }
    if (rest.length === 2 && rest[0] === 'author' && await cms.settings.get('seo.authorPages')) {
        const user = await cms.users.bySlug(rest[1]!);
        return user && user.status === 'active' ? { kind: 'author', user, locale } : { kind: 'none', locale };
    }
    for (const taxonomy of cms.taxonomies.declarations) {
        if (!taxonomy.path || rest[0] !== taxonomy.path || rest.length < 2) continue;
        const term = await cms.taxonomies.bySlug(taxonomy.name, rest.at(-1)!);
        if (!term) return { kind: 'none', locale };
        return { kind: 'term', term, ancestors: await cms.taxonomies.ancestors(term), locale };
    }
    const roots = cms.collections.all().filter(collection => collection.path === '').sort((a, b) => Number(!a.hierarchical) - Number(!b.hierarchical) || a.name.localeCompare(b.name));
    const candidates = roots.filter(root => root.hierarchical || rest.length <= (root.permalink === 'category' ? 2 : 1));
    const found = await Promise.all(candidates.map(root => bySlug(cms, root, rest.at(-1)!, languages, locale)));
    const index = found.findIndex(record => record !== null);
    return index < 0 ? { kind: 'none', locale } : canonical(cms, candidates[index]!, found[index]!, segments);
}

export async function redirectFor(cms: CmsHost, path: string, query: string, later: (work: Promise<unknown>) => void): Promise<Resolved | null> {
    let match;
    let prefix = '';
    try {
        match = await cms.redirects.match(path);
        // Redirects of a moved collection have no language prefix, so try again without it.
        if (!match) {
            const languages = await cms.languages.get();
            const code = path.split('/')[1] ?? '';
            if (languages.multilingual && languages.all.includes(code)) {
                const rest = path.slice(code.length + 1) || '/';
                const unprefixed = await cms.redirects.match(rest);
                if (unprefixed?.redirect.prefix && unprefixed.location?.startsWith('/')) { match = unprefixed; prefix = `/${code}`; }
            }
        }
    }
    catch (error) { if (isCmsError(error) || /cms_redirects|no such table/i.test(String((error as Error).message))) return null; throw error; }
    if (!match) return null;
    later(cms.redirects.hit(match.redirect.id));
    if (match.location === null) return { kind: 'gone' };
    const target = prefix ? `${prefix}${match.location === '/' ? '' : match.location}` || '/' : match.location;
    const location = query && !target.includes('?') ? `${target}?${query}` : target;
    return { kind: 'redirect', url: location, status: match.redirect.status as 301 | 302 | 307 | 308 };
}

async function bySlug(cms: CmsHost, collection: CollectionDefinition, slug: string, languages: SiteLanguages, locale: string): Promise<RecordShape | null> {
    if (collection.slug === false) return null;
    const where: { [field: string]: FieldFilter } = { slug, ...(collection.publishable === false ? {} : { status: 'published' }) };
    const repository = cms.resource(`cms/${collection.name}`);
    const found = (await repository.list({ where: { ...where, ...localeWhere(languages, locale) }, limit: 1 }, visitor)).records[0];
    if (found || !languages.multilingual) return found ?? null;
    return (await repository.list({ where, limit: 1 }, visitor)).records[0] ?? null;
}

async function canonical(cms: CmsHost, collection: CollectionDefinition, record: RecordShape, segments: readonly string[]): Promise<Resolved> {
    const url = (await cms.entries.urls(collection, [record])).get(record.id);
    if (!url) return { kind: 'none', locale: (await cms.languages.get()).default };
    const languages = await cms.languages.get();
    const locale = typeof record.locale === 'string' && languages.all.includes(record.locale) ? record.locale : languages.default;
    if (url === `/${segments.join('/')}`) return { kind: 'entry', collection, record, locale };
    // Language settings can change, so a browser must not store this redirect.
    const requested = languages.multilingual && languages.all.includes(segments[0] ?? '') ? `/${segments[0]}` : '';
    return { kind: 'redirect', url, ...(requested !== localePrefix(languages, locale) ? { status: 302 as const } : {}) };
}

export async function termArchive(cms: CmsHost, term: TermShape, page: number, base: string, locale?: string): Promise<Pick<ArchiveView, 'entries' | 'paging' | 'collection' | 'taxonomy'>> {
    const subtree = (await cms.taxonomies.subtree(term.id)).slice(0, 50);
    const usage = cms.taxonomies.usage(term.taxonomy).filter(entry => entry.resource.startsWith('cms/'));
    const collection = usage.length ? cms.collections.get(usage[0]!.resource.slice(4)) : null;
    if (!collection) return { entries: [], paging: { page: 1, pages: 1, base }, collection: null, taxonomy: term.taxonomy };
    return { ...await archive(cms, collection, page, { where: { [usage[0]!.field]: { containsAny: subtree } }, base, ...(locale ? { locale } : {}) }), collection: collection.name, taxonomy: term.taxonomy };
}

export function authorView(user: CmsUser, prefix = ''): AuthorView {
    const meta = user.meta;
    return {
        name: user.name, slug: user.slug ?? '', url: authorUrl(user.slug, prefix) ?? '#', avatar: user.avatar,
        bio: typeof meta.bio === 'string' ? meta.bio : '', jobTitle: typeof meta.jobTitle === 'string' ? meta.jobTitle : '',
        website: typeof meta.website === 'string' && /^https?:\/\//.test(meta.website) ? meta.website : null, profiles: urlList(meta.profiles),
    };
}

export function authorCollections(cms: CmsHost): CollectionDefinition[] {
    return cms.collections.all().filter(collection => typeof collection.path === 'string' && collection.publishable !== false && ARTICLE_TYPES.has(collection.schema?.type ?? 'WebPage'));
}

export async function authorArchive(cms: CmsHost, user: CmsUser, page: number, base: string, locale?: string): Promise<Pick<ArchiveView, 'entries' | 'paging' | 'collection'>> {
    const perPage = await cms.settings.get('reading.postsPerPage');
    const languages = await cms.languages.get();
    const collections = authorCollections(cms);
    const where = { status: 'published', ...localeWhere(languages, locale ?? languages.default) };
    // The entries of several collections are merged, so read each from the start.
    const single = collections.length === 1;
    const reach = single ? LIST_REACH : MERGED_REACH - perPage;
    const offset = (page - 1) * perPage;
    const found: { collection: CollectionDefinition; record: RecordShape }[] = [];
    let total = 0;
    for (const collection of collections) {
        const repository = cms.resource(`cms/${collection.name}`);
        try {
            total += await repository.count({ where, owner: user.id }, visitor);
            if (offset > reach) continue;
            for (let at = single ? offset : 0, more = true; more && at < offset + perPage; at += 100) {
                const list = await repository.list({ where, owner: user.id, order: { field: 'publishedAt', direction: 'desc' }, limit: Math.min(offset + perPage - at, 100), offset: at }, visitor);
                found.push(...list.records.map(record => ({ collection, record })));
                more = list.more === true;
            }
        } catch (error) { if (!isCmsError(error)) throw error; }
    }
    found.sort((a, b) => Number(b.record.publishedAt ?? 0) - Number(a.record.publishedAt ?? 0));
    const slice = single ? found : found.slice(offset, offset + perPage);
    const entries: EntryView[] = [];
    for (const collection of collections) {
        const records = slice.filter(entry => entry.collection === collection).map(entry => entry.record);
        if (records.length) entries.push(...await entryViews(cms, collection, records));
    }
    entries.sort((a, b) => slice.findIndex(entry => entry.record.id === a.id) - slice.findIndex(entry => entry.record.id === b.id));
    return { entries, paging: { page, pages: pagesOf(total, perPage, reach), base }, collection: single ? collections[0]!.name : null };
}

export async function searchEntries(cms: CmsHost, query: string, options: { locale?: string; page?: number; base: string }): Promise<{ entries: EntryView[]; paging: Paging; loose: boolean }> {
    const languages = await cms.languages.get();
    const page = options.page ?? 1;
    const none = { entries: [], paging: { page, pages: page, base: options.base }, loose: false };
    const perPage = Math.min(await cms.settings.get('reading.postsPerPage'), 50);
    const found = await cms.search.query(query, { page, perPage, ...(languages.multilingual ? { locale: options.locale ?? languages.default } : {}) })
        .catch(error => { if (isCmsError(error)) return null; throw error; });
    if (!found) return none;
    const byCollection = new Map<string, string[]>();
    for (const hit of found.hits) byCollection.set(hit.collection, [...byCollection.get(hit.collection) ?? [], hit.id]);
    const views = new Map<string, EntryView>();
    for (const [name, ids] of byCollection) {
        const collection = cms.collections.all().find(entry => entry.name === name);
        if (!collection) continue;
        const records = await cms.resource(`cms/${name}`).getMany(ids, visitor);
        const readable = ids.map(id => records.get(id)).filter((record): record is RecordShape => record !== undefined && !isProtected(record) && !isMembersOnly(record));
        for (const view of await entryViews(cms, collection, readable)) views.set(`${name}:${view.id}`, view);
    }
    const entries = found.hits.flatMap(hit => { const view = views.get(`${hit.collection}:${hit.id}`); return view ? [{ ...view, snippet: hit.snippet }] : []; });
    return { entries, paging: { page, pages: found.next ? page + 1 : page, base: options.base }, loose: found.loose };
}

export function searchBase(path: string, query: string): string {
    return query ? `${path}?q=${encodeURIComponent(query)}` : path;
}

export async function languageLinks(cms: CmsHost, resolved: Resolved | { kind: 'other'; locale: string }): Promise<LanguageLink[]> {
    const languages = await cms.languages.get();
    if (!languages.multilingual) return [];
    const current = 'locale' in resolved ? resolved.locale : languages.default;
    const home = (code: string) => localePrefix(languages, code) || '/';
    let urls = new Map<string, string>();
    if (resolved.kind === 'entry') {
        const translations = await cms.entries.translations(resolved.collection, resolved.record);
        const entryUrls = await cms.entries.urls(resolved.collection, [...translations.values()]);
        urls = new Map([...translations].flatMap(([code, record]) => {
            const url = entryUrls.get(record.id);
            return url && (resolved.collection.publishable === false || record.status === 'published') ? [[code, url]] : [];
        }));
    } else if (resolved.kind === 'archive') {
        for (const code of languages.all) {
            const url = await cms.collections.archiveUrl(resolved.collection, code);
            if (url) urls.set(code, url);
        }
    } else if (resolved.kind === 'term') {
        const taxonomy = cms.taxonomies.declaration(resolved.term.taxonomy);
        if (taxonomy.path) for (const code of languages.all) urls.set(code, `${localePrefix(languages, code)}/${taxonomy.path}/${resolved.term.slug}`);
    } else if (resolved.kind === 'author') {
        for (const code of languages.all) { const url = authorUrl(resolved.user.slug, localePrefix(languages, code)); if (url) urls.set(code, url); }
    }
    return languages.all.map(code => ({ code, label: languageName(code), flag: languageFlag(code), url: urls.get(code) ?? home(code), current: code === current }));
}

export async function homeView(cms: CmsHost, locale: string, page: number, options: EntryViewOptions = {}): Promise<{ page: EntryView | null; record: RecordShape | null; view: Pick<ArchiveView, 'entries' | 'paging' | 'title' | 'description' | 'collection'> }> {
    const settings = await cms.settings.all();
    const languages = await cms.languages.get();
    const front = settings['reading.showOnFront'] === 'page' ? settings['reading.pageOnFront'] : '';
    if (front) {
        let record = await cms.resource('cms/pages').get(front, visitor);
        if (record && languages.multilingual && (record.locale ?? languages.default) !== locale) record = (await cms.entries.translations(cms.collections.get('pages'), record)).get(locale) ?? null;
        if (record && record.status === 'published') {
            return { page: (await entryViews(cms, cms.collections.get('pages'), [record], { ...options, full: true }))[0]!, record, view: { title: '', description: '', entries: [], paging: { page: 1, pages: 1, base: '/' }, collection: null } };
        }
    }
    const result = await archive(cms, cms.collections.get('posts'), page, { base: localePrefix(languages, locale) || '/', locale });
    return { page: null, record: null, view: { title: settings['general.siteTitle'], description: settings['general.tagline'], collection: 'posts', ...result } };
}

export async function notFoundPage(cms: CmsHost, locale: string): Promise<EntryView | null> {
    const id = String((await cms.settings.get('reading.notFoundPage').catch(() => '')) ?? '');
    if (!id || !cms.collections.all().some(collection => collection.name === 'pages')) return null;
    const languages = await cms.languages.get();
    let record = await cms.resource('cms/pages').get(id, visitor).catch(() => null);
    if (record && languages.multilingual && (record.locale ?? languages.default) !== locale) record = (await cms.entries.translations(cms.collections.get('pages'), record)).get(locale) ?? null;
    if (!record || record.status !== 'published') return null;
    return (await entryViews(cms, cms.collections.get('pages'), [record], { full: true }))[0] ?? null;
}

export function pageNumber(value: string | undefined): number {
    const page = Number(value);
    return Number.isSafeInteger(page) && page > 0 && page <= 500 ? page : 1;
}

declare module 'hono' {
    interface ContextVariableMap {
        'cms.site': Resolved | { kind: 'unavailable' };
    }
}

export async function formPreviewBlock(cms: CmsHost, saved: LoadedForm, record: RecordShape, request: FormRequest): Promise<RenderedBlock> {
    const blocks = Array.isArray(record.body) ? record.body as Block[] : [];
    const title = typeof record.title === 'string' ? record.title : '';
    const form: LoadedForm = Object.freeze({
        ...saved, record, blocks, settings: formSettings(record.settings), enabled: record.enabled !== false, published: true,
        ref: Object.freeze({ id: record.id, slug: typeof record.slug === 'string' ? record.slug : record.id, title, inputs: formInputs(blocks, cms.blocks.types) }),
        rules: Object.freeze(notificationRules(record.notifications).filter(rule => rule.enabled !== false)),
    });
    const ids = new Set<string>();
    for (const entry of blocks) blockMediaIds(cms, entry, ids);
    const files = cms.files && ids.size ? await cms.files.getMany([...ids]) : new Map<string, CmsFile>();
    const block: RenderedBlock & { form?: FormView } = { _id: 'preview', type: 'core/form', data: { form: form.ref.slug }, html: {}, media: {} };
    block.form = await formView(cms, form, request, entry => renderedBlock(cms, entry, files));
    return block;
}
