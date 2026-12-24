import { blocksShapeProblem, type Block } from './blocks';
import { FIELD_NAME, field, fieldProblems, TAXONOMY_NAME, type FieldDeclaration } from './fields';
import { RESOURCE_NAME, type AccessRule, type ResourceDeclaration } from './resource';
import { collectionSeoProblems, type CollectionRobots, type CollectionSchema, type CollectionSeoTemplates } from './seo';
import { editorLayoutProblems, editorLayoutShapeProblem, type EditorLayout } from './editor-layout';

export const CONTENT_STATUSES = ['draft', 'pending', 'scheduled', 'published', 'trash'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const LOCALE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/;

export function translationGroupOf(record: { readonly id: string; readonly translationGroup?: unknown }): string {
    return typeof record.translationGroup === 'string' ? record.translationGroup : record.id;
}

export function languageName(code: string): string {
    try {
        const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
        return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
    } catch { return code; }
}

const LANGUAGE_REGIONS: Readonly<Record<string, string>> = Object.freeze({
    af: 'ZA', am: 'ET', ar: 'SA', az: 'AZ', be: 'BY', bg: 'BG', bn: 'BD', bs: 'BA', ca: 'ES', cs: 'CZ', cy: 'GB', da: 'DK', de: 'DE', el: 'GR', en: 'GB', es: 'ES', et: 'EE', eu: 'ES', fa: 'IR', fi: 'FI', fil: 'PH', fr: 'FR',
    ga: 'IE', gl: 'ES', gu: 'IN', he: 'IL', hi: 'IN', hr: 'HR', hu: 'HU', hy: 'AM', id: 'ID', is: 'IS', it: 'IT', ja: 'JP', ka: 'GE', kk: 'KZ', km: 'KH', kn: 'IN', ko: 'KR', lo: 'LA', lt: 'LT', lv: 'LV', mk: 'MK', ml: 'IN', mn: 'MN',
    mr: 'IN', ms: 'MY', mt: 'MT', my: 'MM', nb: 'NO', ne: 'NP', nl: 'NL', nn: 'NO', no: 'NO', pa: 'IN', pl: 'PL', pt: 'PT', ro: 'RO', ru: 'RU', si: 'LK', sk: 'SK', sl: 'SI', sq: 'AL', sr: 'RS', sv: 'SE', sw: 'KE', ta: 'IN', te: 'IN',
    th: 'TH', tl: 'PH', tr: 'TR', uk: 'UA', ur: 'PK', uz: 'UZ', vi: 'VN', zh: 'CN',
});
const SCRIPT_REGIONS: Readonly<Record<string, string>> = Object.freeze({ hant: 'TW', hans: 'CN' });

export function languageFlag(code: string): string {
    const [language = '', subtag = ''] = code.toLowerCase().split('-');
    const region = /^[a-z]{2}$/.test(subtag) ? subtag.toUpperCase() : SCRIPT_REGIONS[subtag] ?? LANGUAGE_REGIONS[language] ?? '';
    if (!region) return '';
    return [...region].map(letter => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65)).join('');
}

export const SEO_FIELDS = Object.freeze({
    title: field.string({ max: 200, label: 'SEO title' }),
    description: field.text({ max: 500, label: 'Meta description' }),
    image: field.media({ label: 'Social image' }),
    canonical: field.string({ max: 2000, pattern: '(?:https?://[^\\s]+|/[^\\s]*)?', label: 'Canonical URL' }),
    noindex: field.boolean({ label: 'Hide from search engines' }),
    nosnippet: field.boolean({ label: 'No snippets' }),
    maxSnippet: field.integer({ min: 0, max: 100_000, label: 'Snippet length' }),
    /** Bing keeps no cached copy, which also keeps the page out of Copilot's training. */
    noarchive: field.boolean({ label: 'No cached copy' }),
    socialTitle: field.string({ max: 200, label: 'Social title' }),
    socialDescription: field.text({ max: 500, label: 'Social description' }),
    cornerstone: field.boolean({ label: 'Cornerstone content' }),
});

export interface CollectionFeatures {
    readonly content?: boolean | { readonly blocks?: readonly string[] };
    readonly excerpt?: boolean;
    readonly featuredImage?: boolean;
    readonly revisions?: boolean;
    readonly password?: boolean;
    /** Only signed-in users can read the entry, or only those with one of `memberRoles`. */
    readonly members?: boolean;
}

export const FEATURE_FIELDS = Object.freeze(['content', 'excerpt', 'featuredImage', 'password', 'membersOnly', 'memberRoles'] as const);

export function contentBlocks(content: CollectionFeatures['content']): readonly string[] | null {
    if (content === true) return [];
    if (!content || typeof content !== 'object' || Array.isArray(content)) return null;
    const blocks = content.blocks ?? [];
    return Array.isArray(blocks) && blocks.every(type => typeof type === 'string') ? blocks : null;
}

export interface CollectionDefinition {
    readonly name: string;
    readonly label: string;
    readonly singular: string;
    readonly description?: string;
    readonly icon?: string;
    readonly slug?: boolean;
    readonly publishable?: boolean;
    readonly hierarchical?: boolean;
    readonly taxonomies?: readonly string[];
    /** Entries are at `/<path>/<slug>`. `''` means the site root, and null keeps them off the site. */
    readonly path?: string | null;
    /** `category` puts the slug of the entry's first term before its own slug. */
    readonly permalink?: 'slug' | 'category';
    readonly sitemap?: boolean;
    readonly schema?: CollectionSchema;
    readonly robots?: CollectionRobots;
    readonly seoTemplates?: CollectionSeoTemplates;
    readonly visibility?: 'public' | 'private';
    readonly comments?: boolean;
    readonly features?: CollectionFeatures;
    readonly fields: { readonly [name: string]: FieldDeclaration };

    readonly template?: readonly Block[];
    /** `insert` stops adding and removing blocks. `all` also keeps their order. */
    readonly templateLock?: 'all' | 'insert';
    readonly editor?: EditorLayout;
    readonly fieldOrder?: readonly string[];
    readonly builtin?: boolean;
    readonly plugin?: string;
    readonly managed?: boolean;
}

export const CORE_FIELDS = Object.freeze(['title', 'slug', 'status', 'publishedAt', 'unpublishAt', 'parent', 'menuOrder', 'authors', 'seo', 'summary', 'locale', 'translationGroup', 'commentsOpen', 'template']);

export function entryAuthors(record: { readonly owner?: string | null; readonly [field: string]: unknown }): string[] {
    const authors = Array.isArray(record.authors) ? record.authors.filter((id): id is string => typeof id === 'string' && id !== '') : [];
    return authors.length ? [...new Set(authors)] : record.owner ? [record.owner] : [];
}
export const RESERVED_FIELDS = Object.freeze([...CORE_FIELDS, ...FEATURE_FIELDS]);
const FEATURES = Object.freeze(['content', 'excerpt', 'featuredImage', 'revisions', 'password', 'members'] as const);
export const ENTRY_TEMPLATE = 'entry-[a-z][a-z0-9_-]{0,73}';
const RESERVED = new Set(['media', 'users', 'user_fields', 'roles', 'terms', 'settings', 'collections', 'taxonomies', 'blocks', 'plugins', 'schema', 'content', 'new']);
const PATH = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/;
const ICON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function collectionProblems(definition: CollectionDefinition): string[] {
    const problems: string[] = [];
    if (typeof definition?.name !== 'string' || !RESOURCE_NAME.test(definition.name) || definition.name.includes('__')) problems.push('The name must be lowercase letters, digits and single underscores, starting with a letter.');
    else if (RESERVED.has(definition.name)) problems.push(`${definition.name} is reserved.`);
    // Form submissions use `cms/form_<form id>`.
    else if (definition.name.startsWith('form_')) problems.push('Names starting with form_ are reserved for form submissions.');
    // The field values of terms use `cms/tf_<taxonomy>`.
    else if (definition.name.startsWith('tf_')) problems.push('Names starting with tf_ are reserved for the field values of terms.');
    for (const key of ['label', 'singular'] as const) {
        if (typeof definition?.[key] !== 'string' || !definition[key].trim() || definition[key].length > 60) problems.push(`The ${key === 'label' ? 'plural label' : 'singular label'} must be 1-60 characters.`);
    }
    if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 500)) problems.push('The description can be at most 500 characters.');
    if (definition.icon !== undefined && (typeof definition.icon !== 'string' || !ICON.test(definition.icon))) problems.push('The icon must be a Solar icon name.');
    if (definition.path !== undefined && definition.path !== null && definition.path !== '' && (typeof definition.path !== 'string' || !PATH.test(definition.path) || definition.path.length > 100)) problems.push('The URL path uses lowercase letters, digits, hyphens and slashes.');
    if (definition.visibility !== undefined && !['public', 'private'].includes(definition.visibility)) problems.push('Visibility is public or private.');
    if (definition.permalink !== undefined && !['slug', 'category'].includes(definition.permalink)) problems.push('The permalink structure is slug or category.');
    if (definition.permalink === 'category' && !(definition.taxonomies ?? []).length) problems.push('Category permalinks need a taxonomy.');
    if (definition.permalink === 'category' && definition.hierarchical) problems.push('Category permalinks do not apply to nested collections.');
    if (definition.comments !== undefined && typeof definition.comments !== 'boolean') problems.push('Comments are on or off.');
    if (definition.sitemap !== undefined && typeof definition.sitemap !== 'boolean') problems.push('The sitemap listing is on or off.');
    if (definition.managed !== undefined && typeof definition.managed !== 'boolean') problems.push('Managed is on or off.');
    problems.push(...collectionSeoProblems({ schema: definition.schema, robots: definition.robots, seoTemplates: definition.seoTemplates }));
    const taxonomies = definition.taxonomies ?? [];
    if (!Array.isArray(taxonomies) || taxonomies.length > 8 || taxonomies.some(name => typeof name !== 'string' || !TAXONOMY_NAME.test(name)) || new Set(taxonomies).size !== taxonomies.length) problems.push('Choose at most 8 distinct taxonomies.');
    const fields = Object.entries(definition.fields ?? {});
    if (fields.length > 32) problems.push('Add at most 32 fields.');
    if (definition.features !== undefined && (definition.features === null || typeof definition.features !== 'object' || Array.isArray(definition.features)
        || Object.entries(definition.features).some(([name, value]) => !(FEATURES as readonly string[]).includes(name) || (typeof value !== 'boolean' && !(name === 'content' && contentBlocks(value) !== null))))) problems.push(`Features are ${FEATURES.join(', ')}, each on or off.`);
    if (definition.template !== undefined) {
        const shape = blocksShapeProblem(definition.template);
        if (shape) problems.push(`The content template ${shape}`);
        else if (definition.template.length > 50) problems.push('The content template holds at most 50 blocks.');
        else if (definition.template.length && !definition.features?.content) problems.push('The content template needs the content feature.');
    }
    if (definition.templateLock !== undefined && !['all', 'insert'].includes(definition.templateLock)) problems.push('The template lock is all or insert.');
    if (definition.editor !== undefined) {
        const shape = editorLayoutShapeProblem(definition.editor);
        if (shape) problems.push(`The editor layout ${shape}`);
        else problems.push(...editorLayoutProblems(definition.editor).problems.map(problem => `Editor layout: ${problem}`));
    }
    if (definition.fieldOrder !== undefined && (!Array.isArray(definition.fieldOrder) || definition.fieldOrder.length > 64 || definition.fieldOrder.some(name => typeof name !== 'string' || !FIELD_NAME.test(name)))) problems.push('The field order names at most 64 fields.');
    const taken = new Set([...RESERVED_FIELDS, ...taxonomies]);
    for (const [name, declaration] of fields) {
        if (taken.has(name)) problems.push((FEATURE_FIELDS as readonly string[]).includes(name) ? `${name} is a feature; turn it on instead of declaring it.` : `${name} is a core field of every collection.`);
        if (!FIELD_NAME.test(name)) problems.push(`Field ${name}: names start with a lowercase letter and use letters and digits.`);
        if (declaration?.kind === 'vector' || declaration?.kind === 'bigint') problems.push(`Field ${name}: ${declaration.kind} fields are not available in collections.`);
        if (declaration?.taxonomy) problems.push(`Field ${name}: choose taxonomies on the collection instead.`);
        problems.push(...fieldProblems(name, declaration ?? ({} as FieldDeclaration)).map(problem => problem.replace(/^field /, 'Field ')));
    }
    return problems;
}

export function collectionResource(definition: CollectionDefinition, labels: { readonly [taxonomy: string]: string } = {}): ResourceDeclaration {
    const id = `cms/${definition.name}`;
    const slug = definition.slug !== false;
    const publishable = definition.publishable !== false;
    const features = definition.features ?? {};
    const fields: { [name: string]: FieldDeclaration } = {
        title: field.string({ required: true, max: 200, search: true, label: 'Title' }),
        ...(slug ? { slug: field.slug('title', { required: true, label: 'Slug', uniqueBy: ['locale'] }) } : {}),
        ...(contentBlocks(features.content) ? { content: field.blocks({ search: true, label: 'Content', ...(contentBlocks(features.content)!.length ? { blocks: contentBlocks(features.content)! } : {}) }) } : {}),
        ...(features.excerpt ? { excerpt: field.text({ max: 1000, label: 'Excerpt', description: 'A short summary for lists, feeds and link previews.' }) } : {}),
        ...(features.featuredImage ? { featuredImage: field.media({ placement: 'sidebar', label: 'Featured image' }) } : {}),
        ...(features.password ? { password: field.string({ max: 100, placement: 'sidebar', label: 'Password', description: 'Visitors type it to read this entry. Empty for none.' }) } : {}),
        ...(features.members ? {
            membersOnly: field.boolean({ nullable: true, placement: 'sidebar', label: 'Members only', description: 'Only signed-in users read it; visitors see its title and a sign-in link.' }),
            memberRoles: field.list('string', { max: 64, maxItems: 20, placement: 'sidebar', choicesFrom: 'roles', label: 'Member roles', description: 'With Members only: just these roles read it. None ticked: every signed-in user.' }),
        } : {}),
        ...(publishable ? {
            status: field.enum(CONTENT_STATUSES, { required: true, default: 'draft', index: true, label: 'Status' }),
            publishedAt: field.datetime({ nullable: true, index: true, label: 'Published at' }),
            unpublishAt: field.datetime({ nullable: true, index: true, label: 'Unpublish at' }),
        } : {}),
        ...(definition.hierarchical ? {
            parent: field.reference(id, { nullable: true, label: `Parent ${definition.singular.toLowerCase()}` }),
            menuOrder: field.integer({ default: 0, min: -1000, max: 1000, label: 'Order' }),
        } : {}),
        // User IDs, the main author first. Older entries have none and use their creator.
        authors: field.list('string', { max: 80, maxItems: 20, index: true, label: 'Authors' }),
        seo: field.group(SEO_FIELDS, { label: 'SEO' }),
        ...(typeof definition.path === 'string' ? { summary: field.text({ max: 600, label: 'Summary', description: 'Two or three sentences that answer what the entry is about.' }) } : {}),
        locale: field.string({ max: 16, nullable: true, index: true, pattern: LOCALE.source.slice(1, -1), label: 'Language' }),
        translationGroup: field.string({ max: 80, nullable: true, index: true, pattern: '[A-Za-z0-9_-]{1,80}', label: 'Translations' }),
        // Null means open.
        ...(definition.comments ? { commentsOpen: field.boolean({ nullable: true, label: 'Allow comments' }) } : {}),
        ...(typeof definition.path === 'string' ? { template: field.string({ max: 80, nullable: true, pattern: `(?:${ENTRY_TEMPLATE})?`, label: 'Template' }) } : {}),
    };
    for (const taxonomy of definition.taxonomies ?? []) fields[taxonomy] = field.terms(taxonomy, { label: labels[taxonomy] ?? taxonomy });
    for (const [name, declaration] of Object.entries(definition.fields)) fields[name] = declaration;
    const read: AccessRule = publishable ? { any: [{ where: { status: 'published' } }, 'owner', { permission: `${id}:read` }] }
        : definition.visibility === 'public' ? 'public' : { any: ['owner', { permission: `${id}:read` }] };
    return {
        name: definition.name,
        owner: 'cms',
        label: definition.label,
        titleField: 'title',
        ownership: true,
        coOwners: 'authors',
        schemaless: true,
        revisions: features.revisions !== false,
        fields,
        indexes: publishable ? [{ name: 'published', fields: ['status', 'publishedAt'] }] : [],
        access: {
            read,
            create: { permission: `${id}:create` },
            update: { any: ['owner', { permission: `${id}:update` }] },
            delete: { any: ['owner', { permission: `${id}:delete` }] },
        },
    };
}

export function entryUrl(path: string | null | undefined, slugs: readonly string[]): string | null {
    if (path === null || path === undefined || !slugs.length || slugs.some(slug => !slug)) return null;
    return `/${[...(path ? [path] : []), ...slugs].join('/')}`;
}

export function orderedFields<T>(fields: { readonly [name: string]: T }, order: readonly string[] = []): { [name: string]: T } {
    const result: { [name: string]: T } = {};
    for (const name of order) if (Object.hasOwn(fields, name)) result[name] = fields[name]!;
    for (const [name, value] of Object.entries(fields)) if (!Object.hasOwn(result, name)) result[name] = value;
    return result;
}

/** The built-in settings, features and fields win over the stored ones. */
export function extendCollection(builtin: CollectionDefinition, stored: Partial<CollectionDefinition>): CollectionDefinition {
    const added = Object.fromEntries(Object.entries(stored.fields ?? {}).filter(([name]) => !Object.hasOwn(builtin.fields, name)));
    return {
        ...builtin,
        label: stored.label ?? builtin.label,
        singular: stored.singular ?? builtin.singular,
        ...(stored.description !== undefined ? { description: stored.description } : {}),
        ...(stored.icon !== undefined ? { icon: stored.icon } : {}),
        ...(stored.path !== undefined ? { path: builtin.path === '' ? '' : stored.path } : {}),
        ...(stored.permalink !== undefined ? { permalink: stored.permalink } : {}),
        ...(stored.sitemap !== undefined ? { sitemap: stored.sitemap } : {}),
        ...(stored.schema !== undefined ? { schema: stored.schema } : {}),
        ...(stored.robots !== undefined ? { robots: stored.robots } : {}),
        ...(stored.seoTemplates !== undefined ? { seoTemplates: stored.seoTemplates } : {}),
        ...(stored.comments !== undefined ? { comments: stored.comments } : {}),
        ...(stored.template !== undefined ? { template: stored.template } : {}),
        ...(stored.templateLock !== undefined ? { templateLock: stored.templateLock } : {}),
        ...(stored.editor !== undefined ? { editor: stored.editor } : {}),

        ...(builtin.features || stored.features ? { features: { ...stored.features, ...builtin.features } } : {}),
        taxonomies: [...new Set([...(builtin.taxonomies ?? []), ...(stored.taxonomies ?? [])])],
        fields: orderedFields({ ...builtin.fields, ...added }, stored.fieldOrder),
        builtin: true,
    };
}

export const posts: CollectionDefinition = {
    name: 'posts',
    label: 'Posts',
    singular: 'Post',
    icon: 'document-text',
    builtin: true,
    taxonomies: ['categories', 'tags'],
    path: 'posts',
    comments: true,
    schema: { type: 'BlogPosting' },
    features: { content: true, excerpt: true, featuredImage: true, password: true, members: true },
    fields: {
        sticky: field.boolean({ default: false, placement: 'sidebar', label: 'Stick to the top of the blog' }),
    },
    template: [{ _id: 'text', type: 'core/richtext', data: {} }],
};

export const pages: CollectionDefinition = {
    name: 'pages',
    label: 'Pages',
    singular: 'Page',
    icon: 'notebook',
    builtin: true,
    hierarchical: true,
    path: '',
    schema: { type: 'WebPage' },
    features: { content: true, excerpt: true, featuredImage: true, password: true, members: true },
    fields: {},
    template: [{ _id: 'text', type: 'core/richtext', data: {} }],
};

export const patterns: CollectionDefinition = {
    name: 'patterns',
    label: 'Patterns',
    singular: 'Pattern',
    icon: 'widget-plus',
    builtin: true,
    slug: false,
    publishable: false,
    visibility: 'private',
    features: { content: true },
    fields: {
        synced: field.boolean({ default: true, placement: 'sidebar', label: 'Synced', description: 'Changes show everywhere the pattern is used.' }),
        starter: field.list('string', { placement: 'sidebar', label: 'Starting layout for', description: 'Collections whose new entries can start from this pattern.' }),
    },
};
