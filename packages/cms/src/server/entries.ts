import type { Statement, Value } from '@cossackframework/romedb';
import { entryUrl, languageName, translationGroupOf, type CollectionDefinition } from '../collections';
import { CmsError } from '../errors';
import { mediaUrl } from '../media';
import { ANONYMOUS, hasPermission, systemPrincipal, type Principal } from '../permissions';
import type { RecordShape } from '../records';
import type { Resource } from '../resource';
import type { TermShape } from '../taxonomy';
import { readPaged } from './budget';
import type { CmsFile } from './files';
import type { HostKernel } from './kernel';
import type { SiteLanguages } from './languages';
import { lockedCopy } from './locked';
import { JOIN_GROUP, type OperationContext } from './repository';

export class CmsEntries {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    async urls(collection: CollectionDefinition, records: readonly RecordShape[], context: OperationContext = { principal: ANONYMOUS }): Promise<Map<string, string | null>> {
        const urls = new Map<string, string | null>();
        if (collection.path === null || collection.path === undefined || collection.slug === false) {
            for (const record of records) urls.set(record.id, null);
            return urls;
        }
        const known = new Map(records.map(record => [record.id, record]));
        const languages = await this.#kernel.host.languages.get();
        if (collection.hierarchical) {
            const roots = records.filter(record => typeof record.parent === 'string' && record.parent && !known.has(record.parent)).map(record => record.id);
            const chains = await this.#kernel.definitions.repository(`cms/${collection.name}`).ancestors(roots, 'parent', context);
            for (const chain of chains.values()) for (const ancestor of chain) known.set(ancestor.id, ancestor);
        }
        const taxonomy = collection.permalink === 'category' ? collection.taxonomies?.[0] : undefined;
        const terms = taxonomy ? await this.#kernel.host.taxonomies.getMany([...new Set(records.map(record => firstTerm(record, taxonomy)).filter((id): id is string => !!id))]) : new Map<string, TermShape>();
        const front = collection.name === 'pages' ? await frontPage(this.#kernel, records, languages, context) : null;
        for (const record of records) {
            if (front && (record.id === front.id || (front.group && translationGroupOf(record) === front.group))) {
                urls.set(record.id, this.#kernel.host.languages.prefix(record.locale, languages) || '/');
                continue;
            }
            const slugs: string[] = [];
            let current: RecordShape | undefined = record;
            for (let depth = 0; current && depth < 9; depth++) {
                if (typeof current.slug !== 'string') { slugs.length = 0; break; }
                slugs.unshift(current.slug);
                const parent: string | null = collection.hierarchical ? current.parent as string | null : null;
                current = parent ? known.get(parent) : undefined;
                if (parent && !current) { slugs.length = 0; break; }
            }
            const term = taxonomy ? terms.get(firstTerm(record, taxonomy) ?? '') : undefined;
            if (term && slugs.length) slugs.unshift(term.slug);
            const url = entryUrl(collection.path, slugs);
            urls.set(record.id, url ? `${this.#kernel.host.languages.prefix(record.locale, languages)}${url}` : null);
        }
        return urls;
    }

    async translations(collection: CollectionDefinition, record: RecordShape, context: OperationContext = { principal: ANONYMOUS }): Promise<Map<string, RecordShape>> {
        return (await this.translationsOf(collection, [record], context)).get(translationGroupOf(record))!;
    }

    async translationsOf(collection: CollectionDefinition, records: readonly RecordShape[], context: OperationContext = { principal: ANONYMOUS }): Promise<Map<string, Map<string, RecordShape>>> {
        const languages = await this.#kernel.host.languages.get();
        const localeOf = (entry: RecordShape) => typeof entry.locale === 'string' ? entry.locale : languages.default;
        const groups = [...new Set(records.map(translationGroupOf))].slice(0, 100);
        const found = new Map(groups.map(group => [group, new Map<string, RecordShape>()]));
        const add = (entry: RecordShape) => {
            const members = found.get(translationGroupOf(entry));
            if (members && !members.has(localeOf(entry))) members.set(localeOf(entry), entry);
        };
        for (const record of records) add(record);
        if (!groups.length) return found;
        const repository = this.#kernel.definitions.repository(`cms/${collection.name}`);
        const known = new Set(records.map(record => record.id));
        for (const source of (await repository.getMany(groups.filter(group => !known.has(group)), context)).values()) add(source);
        for (let offset = 0; offset < 2000; offset += 100) {
            const page = (await repository.list({ where: { translationGroup: { in: groups } }, limit: 100, offset, order: { field: 'createdAt', direction: 'asc' } }, context)).records;
            for (const entry of page) add(entry);
            if (page.length < 100) break;
        }
        return found;
    }

    async translate(collectionName: string, id: string, locale: string, principal: Principal): Promise<RecordShape> {
        const languages = await this.#kernel.host.languages.get();
        if (!languages.all.includes(locale)) throw new CmsError('CMS_VALIDATION', `${locale} is not one of the site's languages.`);
        const collection = this.#kernel.host.collections.get(collectionName);
        const repository = this.#kernel.definitions.repository(`cms/${collection.name}`);
        const source = await repository.get(id, { principal });
        if (!source) throw new CmsError('CMS_NOT_FOUND', 'Entry not found.');
        if (lockedCopy(source, await repository.canUpdate(source, { principal }))) throw new CmsError('CMS_FORBIDDEN', 'Only its editors can translate a protected or members-only entry.');
        // A translation that the principal cannot read still exists, so do not start a second one.
        const existing = (await this.translations(collection, source, { principal: systemPrincipal('translations') })).get(locale);
        if (existing) {
            const visible = (await repository.getMany([existing.id], { principal })).get(existing.id);
            if (visible) return visible;
            throw new CmsError('CMS_CONFLICT', `A ${languageName(locale)} translation exists that you cannot open.`);
        }
        const input: { [field: string]: unknown } = {};
        for (const [name, declaration] of Object.entries(repository.resource.fields)) {
            if (['slug', 'status', 'publishedAt', 'locale', 'translationGroup', 'parent'].includes(name) || source[name] === undefined || source[name] === null) continue;
            if (declaration.access?.write && !hasPermission(principal, declaration.access.write)) continue;
            input[name] = source[name];
        }
        if (collection.hierarchical && typeof source.parent === 'string') {
            const parent = (await repository.getMany([source.parent], { principal })).get(source.parent);
            const translated = parent ? (await this.translations(collection, parent, { principal })).get(locale) : undefined;
            if (translated) input.parent = translated.id;
        }
        const group = typeof source.translationGroup === 'string' ? source.translationGroup : source.id;
        return repository.create({ ...input, locale, translationGroup: group, ...(collection.publishable === false ? {} : { status: 'draft' }) }, { principal, [JOIN_GROUP]: group } as OperationContext);
    }

    async sitemap(name: string, options: { offset?: number; limit?: number } = {}): Promise<{ id: string; url: string; title: string; locale: string | null; translationGroup: string | null; publishedAt: number | null; updatedAt: number; image?: string }[]> {
        const collection = this.#kernel.host.collections.get(name);
        if (collection.path === null || collection.path === undefined || collection.slug === false || collection.sitemap === false || collection.robots?.noindex || (collection.publishable === false && collection.visibility !== 'public')) return [];
        const limit = Math.min(Math.max(options.limit ?? 1000, 1), 1000);
        const offset = Math.min(Math.max(options.offset ?? 0, 0), 1_000_000);
        const resource = this.#kernel.definitions.resourceById(`cms/${collection.name}`);
        await this.#kernel.activation.assertActive(resource);
        const taxonomy = collection.permalink === 'category' ? collection.taxonomies?.[0] : undefined;
        const image = resource.fields.featuredImage?.media ? 'featuredImage' : undefined;
        const conditions = [
            ...(collection.publishable === false ? [] : [`"status" = 'published'`]),
            ...(resource.fields.password ? [`("password" IS NULL OR "password" = '')`] : []),
            ...(resource.fields.membersOnly ? ['NOT coalesce("membersOnly", false)'] : []),
        ];
        const rows = await readPaged(this.#kernel.db, (size, at) => ({
            rql: `SELECT id, "slug", "parent", "locale", "seo", "_updatedAt", "_createdAt", "_owner", ${taxonomy ? `"${taxonomy}"` : 'NULL'}, ${image ? `"${image}"` : 'NULL'}, "title", "translationGroup", ${collection.publishable === false ? 'NULL' : '"publishedAt"'} FROM ${resource.storage}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY "_createdAt", record::id(id) LIMIT $limit OFFSET $offset`,
            params: { $limit: size, $offset: at },
        }), limit, offset, { workLimits: this.#kernel.readLimits });
        const records = rows.map(([id, slug, parent, locale, seo, updatedAt, createdAt, owner, terms, picture, title, translationGroup, publishedAt]) => Object.freeze({
            id: String((id as { key: unknown }).key), rev: 0, slug, parent: parent && typeof parent === 'object' && 'key' in parent ? String((parent as { key: unknown }).key) : null,
            locale, seo, title, translationGroup, publishedAt: publishedAt === null || publishedAt === undefined ? null : Number(publishedAt as bigint), status: 'published', updatedAt: Number(updatedAt as bigint), createdAt: Number(createdAt as bigint), owner: (owner as string | null) ?? null,
            ...(taxonomy ? { [taxonomy]: Array.isArray(terms) ? terms : [] } : {}),
            ...(image ? { [image]: typeof picture === 'string' ? picture : null } : {}),
        }) as RecordShape);
        const indexable = records.filter(record => !(record.seo && typeof record.seo === 'object' && (record.seo as { noindex?: unknown }).noindex === true));
        const urls = await this.urls(collection, indexable);
        const files = image && this.#kernel.host.files ? await this.#kernel.host.files.getMany(indexable.map(record => record[image]).filter((id): id is string => typeof id === 'string')) : new Map<string, CmsFile>();
        return indexable.flatMap(record => {
            const url = urls.get(record.id);
            if (!url) return [];
            const file = image ? files.get(String(record[image] ?? '')) : undefined;
            return [{ id: record.id, url, title: String(record.title ?? ''), locale: typeof record.locale === 'string' ? record.locale : null, translationGroup: typeof record.translationGroup === 'string' ? record.translationGroup : null, publishedAt: record.publishedAt as number | null, updatedAt: record.updatedAt, ...(file && file.contentType.startsWith('image/') ? { image: mediaUrl(file) } : {}) }];
        });
    }

    async runSchedule(options: { limit?: number } = {}): Promise<{ published: number; unpublished: number }> {
        const scheduler = { principal: systemPrincipal('scheduler') };
        const done = { published: 0, unpublished: 0 };
        for (const collection of this.#kernel.definitions.collections.values()) {
            if (collection.publishable === false) continue;
            const repository = this.#kernel.definitions.repository(`cms/${collection.name}`);
            const now = this.#kernel.now();
            const due = [
                { kind: 'published', where: { status: 'scheduled', publishedAt: { lte: now } }, order: 'publishedAt', change: { status: 'published' } },
                { kind: 'unpublished', where: { status: 'published', unpublishAt: { lte: now } }, order: 'unpublishAt', change: { status: 'draft', unpublishAt: null } },
            ] as const;
            for (const step of due) {
                const limit = options.limit ?? 50;
                let skipped = 0;
                for (let round = 0; round < 5; round++) {
                    let records: readonly RecordShape[];
                    try {
                        records = (await repository.list({ where: step.where, order: { field: step.order, direction: 'asc' }, limit, offset: skipped }, scheduler)).records;
                    } catch (error) {
                        if (error instanceof CmsError && error.code === 'CMS_UNAVAILABLE') break;
                        throw error;
                    }
                    let failed = 0;
                    for (const record of records) {
                        try {
                            await repository.update(record.id, step.change, { ...scheduler, expectedRevision: record.rev });
                            done[step.kind]++;
                        } catch (error) {
                            if (error instanceof CmsError && error.code === 'CMS_CONFLICT') continue;
                            if (error instanceof CmsError && error.code === 'CMS_UNAVAILABLE') throw error;
                            failed++;
                            console.error(`[cms] could not ${step.kind === 'published' ? 'publish' : 'unpublish'} the scheduled entry ${collection.name}/${record.id}`, error);
                        }
                    }
                    skipped += failed;
                    if (records.length < limit || failed < records.length) break;
                }
            }
        }
        return done;
    }
}

export async function redirectStatements(kernel: HostKernel, resource: Resource, before: RecordShape, after: RecordShape, guard: { rql: string; params: { [key: string]: Value } }, by: string | null): Promise<Statement[]> {
    const collection = resource.owner === 'cms' ? kernel.definitions.collections.get(resource.name) : undefined;
    if (!collection || collection.path === null || collection.path === undefined || collection.slug === false) return [];
    const live = (record: RecordShape) => collection.publishable === false || record.status === 'published';
    const taxonomy = collection.permalink === 'category' ? collection.taxonomies?.[0] : undefined;
    const sameTerm = !taxonomy || firstTerm(before, taxonomy) === firstTerm(after, taxonomy);
    if (!live(before) || !live(after) || (before.slug === after.slug && before.parent === after.parent && before.locale === after.locale && sameTerm)) return [];
    const from = (await kernel.host.entries.urls(collection, [before])).get(before.id);
    const to = (await kernel.host.entries.urls(collection, [after])).get(after.id);
    return from && to && from !== to ? kernel.host.redirects.automatic(from, to, { guard: guard.rql, params: guard.params, by }) : [];
}

export async function rootSlugConflicts(kernel: HostKernel, resourceId: string, base: string, locale: string | null = null, stem = `${base}-`): Promise<string[]> {
    const name = resourceId.startsWith('cms/') ? resourceId.slice(4) : '';
    const collection = kernel.definitions.collections.get(name);
    if (!collection || collection.path !== '') return [];
    const reserved = new Set(kernel.reservedPaths);
    const languages = await kernel.host.languages.get();
    if (languages.multilingual) for (const code of languages.all) reserved.add(code);
    for (const other of kernel.definitions.collections.values()) if (other.path) reserved.add(other.path.split('/')[0]!);
    for (const taxonomy of kernel.definitions.taxonomies.values()) if (taxonomy.path) reserved.add(taxonomy.path);
    const taken = [...reserved].filter(word => word === base || word.startsWith(stem));
    const others = [...kernel.definitions.collections.values()].filter(other => other.name !== name && other.path === '' && other.slug !== false);
    const statements = others.map(other => ({
        rql: `SELECT "slug" FROM ${kernel.definitions.resourceById(`cms/${other.name}`).storage} WHERE ("slug" = $slug OR "slug" LIKE $prefix)${locale ? ' AND "locale" = $locale' : ''} LIMIT 1000`,
        params: { $slug: base, $prefix: `${stem}%`, ...(locale ? { $locale: locale } : {}) },
    }));
    if (statements.length) for (const result of (await kernel.db.read(statements)).results) for (const row of result.rows) taken.push(row[0] as string);
    return taken;
}

async function frontPage(kernel: HostKernel, records: readonly RecordShape[], languages: SiteLanguages, context: OperationContext): Promise<{ id: string; group: string } | null> {
    const settings = await kernel.host.settings.all().catch(() => null);
    const id = settings && settings['reading.showOnFront'] === 'page' ? String(settings['reading.pageOnFront'] ?? '') : '';
    if (!id) return null;
    if (!languages.multilingual) return { id, group: '' };
    const page = records.find(record => record.id === id) ?? await kernel.definitions.repository('cms/pages').get(id, context).catch(() => null);
    return { id, group: page ? translationGroupOf(page) : '' };
}

function firstTerm(record: RecordShape, taxonomy: string): string | null {
    const value = record[taxonomy];
    return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null;
}
