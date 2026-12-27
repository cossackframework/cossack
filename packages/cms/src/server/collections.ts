import { uuidv7 } from '@cossackframework/core/internal';
import { MAX_STATEMENTS, type Statement } from '@cossackframework/romedb';
import { htmlBlocksChanged, validateBlocks } from '../blocks';
import { collectionProblems, contentBlocks, extendCollection, orderedFields, RESERVED_FIELDS, type CollectionDefinition } from '../collections';
import { CmsError } from '../errors';
import { fieldGroupProblems, groupsForTarget, withTarget, type FieldGroup, type FieldGroupTarget } from '../field-groups';
import { ANONYMOUS, hasPermission, PERMISSIONS, principalId, systemPrincipal, type Principal } from '../permissions';
import { canonicalJson } from '../resource';
import { collectionSeoProblems } from '../seo';
import { collectionDeletedStatement } from './comments';
import { authorizeBuilder } from './definitions';
import type { HostKernel } from './kernel';
import { pathsMovedStatement } from './path-moves';
import type { FieldFilter } from './repository';
import { migrate, nextGenerationStatement, planSchema, readCatalog } from './schema';
import { SITE_SEARCH } from './site-search';

export class CmsCollections {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    all(): CollectionDefinition[] {
        return [...this.#kernel.definitions.collections.values()].filter(collection => this.#kernel.activation.shown(collection))
            .sort((a, b) => Number(!a.builtin) - Number(!b.builtin) || a.label.localeCompare(b.label));
    }

    get(name: string): CollectionDefinition {
        const definition = this.#kernel.definitions.collections.get(name);
        if (!definition || !this.#kernel.activation.shown(definition)) throw new CmsError('CMS_NOT_FOUND', `Unknown collection ${name}.`);
        return definition;
    }

    builtin(name: string): CollectionDefinition | undefined {
        return this.#kernel.definitions.builtinCollections.get(name);
    }

    async archiveUrl(collection: CollectionDefinition, locale?: string | null): Promise<string | null> {
        const prefix = this.#kernel.host.languages.prefix(locale, await this.#kernel.host.languages.get());
        if (collection.path) return `${prefix}/${collection.path}`;
        if (collection.path !== '' || collection.name !== 'posts') return null;
        const settings = await this.#kernel.host.settings.all();
        let page = settings['reading.pageForPosts'] && this.#kernel.definitions.collections.has('pages')
            ? await this.#kernel.definitions.repository('cms/pages').get(settings['reading.pageForPosts'], { principal: ANONYMOUS }).catch(() => null) : null;
        if (page && prefix) page = (await this.#kernel.host.entries.translations(this.get('pages'), page)).get(locale ?? (await this.#kernel.host.languages.get()).default) ?? null;
        if (page?.status === 'published') return (await this.#kernel.host.entries.urls(this.get('pages'), [page])).get(page.id) ?? null;
        return settings['reading.showOnFront'] === 'posts' ? prefix || '/' : null;
    }

    async save(given: CollectionDefinition, principal: Principal, options: { readonly groups?: readonly { readonly id: string; readonly order?: number }[] } = {}): Promise<CollectionDefinition> {
        authorizeBuilder(principal);
        await this.#kernel.activation.ready({ force: true });
        const before = this.#kernel.definitions.collections.get(given.name);
        const searched = this.#kernel.host.search.signature(given.name);
        const builtin = this.#kernel.definitions.builtinCollections.get(given.name);
        if (builtin?.managed) throw new CmsError('CMS_FORBIDDEN', `${builtin.label} is managed by its module and has its own screens.`);
        const { managed: _managed, ...input } = given;
        const stored: CollectionDefinition = builtin ? {
            name: input.name, label: input.label, singular: input.singular, ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.icon !== undefined ? { icon: input.icon } : {}), ...(input.path !== undefined ? { path: input.path } : {}),
            ...(input.permalink !== undefined ? { permalink: input.permalink } : {}),
            ...(input.sitemap !== undefined ? { sitemap: input.sitemap } : {}),
            ...(input.schema !== undefined ? { schema: input.schema } : {}),
            ...(input.robots !== undefined ? { robots: input.robots } : {}),
            ...(input.seoTemplates !== undefined ? { seoTemplates: input.seoTemplates } : {}),
            ...(input.comments !== undefined ? { comments: input.comments } : {}),
            ...(input.features !== undefined ? { features: input.features } : {}),
            ...(input.template !== undefined ? { template: input.template } : {}),
            ...(input.templateLock !== undefined ? { templateLock: input.templateLock } : {}),
            ...(input.editor !== undefined ? { editor: input.editor } : {}),
            taxonomies: (input.taxonomies ?? []).filter(name => !(builtin.taxonomies ?? []).includes(name)),
            fields: Object.fromEntries(Object.entries(input.fields ?? {}).filter(([name]) => !Object.hasOwn(builtin.fields, name))),
            fieldOrder: [...(input.fieldOrder ?? Object.keys(input.fields ?? {}))],
        } : (({ fieldOrder, ...rest }) => ({ ...rest, fields: orderedFields(input.fields ?? {}, fieldOrder), builtin: false }))(input);
        const definition = builtin ? extendCollection(builtin, stored) : stored;
        const problems = collectionProblems(definition);
        if (!builtin && this.#kernel.definitions.declared.has(`cms/${definition.name}`)) problems.push(`cms/${definition.name} is already a resource.`);
        if (!problems.length && definition.schema?.map) problems.push(...collectionSeoProblems({ schema: definition.schema, fields: Object.keys(this.#kernel.definitions.collectionResource(definition, this.#kernel.definitions.taxonomyLabels()).fields) }));
        for (const taxonomy of definition.taxonomies ?? []) if (!this.#kernel.definitions.taxonomies.has(taxonomy)) problems.push(`Taxonomy ${taxonomy} does not exist.`);
        for (const [name, declaration] of Object.entries(definition.fields)) {
            if (declaration.kind === 'reference' && declaration.target !== `cms/${definition.name}` && !this.#kernel.definitions.resources.has(declaration.target!)) problems.push(`Field ${name} refers to ${declaration.target}, which does not exist.`);
            for (const type of declaration.blocks ?? []) if (!this.#kernel.definitions.blocks.has(type)) problems.push(`Field ${name} allows ${type}, which is not a block type.`);
        }
        if (definition.template?.length && !problems.length) {
            const allowed = contentBlocks(definition.features?.content) ?? [];
            const { errors } = validateBlocks(definition.template, this.#kernel.definitions.blocks, allowed.length ? { allowed } : {});
            problems.push(...Object.entries(errors).map(([path, message]) => `Template block ${path}: ${message}`));
            if (!hasPermission(principal, PERMISSIONS.unfilteredHtml) && htmlBlocksChanged(definition.template, before?.template)) problems.push('The template has a Custom HTML block, which only people allowed to post HTML can add or change.');
        }
        const target: FieldGroupTarget = { kind: 'collection', name: definition.name };
        const changed: FieldGroup[] = [];
        if (options.groups) {
            const wanted = new Map(options.groups.map((entry, index) => [entry.id, entry.order ?? index]));
            for (const id of wanted.keys()) if (!this.#kernel.definitions.groups.some(group => group.id === id)) problems.push(`Field group ${id} does not exist.`);
            const attached = this.#kernel.definitions.groups.map(group => group.plugin ? group : wanted.has(group.id) ? withTarget(group, target, true, wanted.get(group.id)) : withTarget(group, target, false));
            for (const [index, group] of attached.entries()) if (canonicalJson(group) !== canonicalJson(this.#kernel.definitions.groups[index])) changed.push(group);
            const scope = [...RESERVED_FIELDS, ...(definition.taxonomies ?? []), ...Object.keys(definition.fields)];
            const taken = new Map<string, string>();
            for (const group of groupsForTarget(attached, target)) {
                const checked = fieldGroupProblems(group, this.#kernel.definitions.blocks, scope);
                problems.push(...checked.problems.map(problem => `Field group ${group.title}: ${problem}`));
                for (const name of Object.keys(checked.fields)) {
                    if (taken.has(name)) problems.push(`Field ${name} is in both “${taken.get(name)}” and “${group.title}”.`);
                    taken.set(name, group.title);
                }
            }
        }
        if (problems.length) throw new CmsError('CMS_VALIDATION', problems.join(' '), { fields: { definition: problems.join(' ') } });
        for (const group of changed) await this.#kernel.definitions.groupStore.put(group, principal);
        if (changed.length) this.#kernel.definitions.groups = await this.#kernel.definitions.groupStore.all();
        const resource = this.#kernel.definitions.collectionResource(definition, this.#kernel.definitions.taxonomyLabels());
        const row: Statement = {
            rql: 'INSERT INTO cms_collections (name, definition, updated_at, updated_by) VALUES ($name, $definition, $now, $by) ON CONFLICT (name) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at, updated_by = excluded.updated_by',
            params: { $name: definition.name, $definition: JSON.stringify(stored), $now: this.#kernel.now(), $by: principalId(principal) },
        };
        const moved = before && before.path !== definition.path && typeof before.path === 'string' && typeof definition.path === 'string' && before.slug !== false
            ? pathsMovedStatement({ at: this.#kernel.now(), kind: 'collection', name: definition.name, from: before.path, to: definition.path, by: principalId(principal) }) : null;
        const saving = moved ? [row, moved] : [row];
        const resources = [...[...this.#kernel.definitions.resources.values()].filter(entry => entry.id !== resource.id), resource];
        let attached = false;
        const plan = await planSchema(resources, await readCatalog(this.#kernel.db, resources.map(entry => entry.storage)));
        const blocked = plan.blocked.filter(problem => problem.resource === resource.id);
        if (blocked.length) throw new CmsError('CMS_VALIDATION', blocked.map(problem => problem.message).join(' '));
        const report = await migrate(this.#kernel.db, resources, { now: this.#kernel.now, only: [resource.id], attach: id => id === resource.id ? (attached = true, saving) : [] });
        if (report.failed) throw new CmsError('CMS_CONFLICT', `The collection could not be saved: ${report.failed.message}`);
        if (!attached) await this.#kernel.db.write(saving, { kind: 'cms.collections', retryConflicts: 5 });
        if (moved) this.#kernel.host.outbox.written();
        this.#kernel.activation.forget();
        await this.#kernel.activation.ready({ force: true });
        const saved = this.get(definition.name);
        if (before && this.#kernel.host.search.signature(saved.name) !== searched) await this.#kernel.host.search.rebuild({ only: saved.name });
        return saved;
    }

    async delete(name: string, principal: Principal): Promise<void> {
        authorizeBuilder(principal);
        await this.#kernel.activation.ready({ force: true });
        if (this.#kernel.definitions.builtinCollections.has(name)) throw new CmsError('CMS_FORBIDDEN', 'Built-in collections cannot be deleted.');
        const definition = this.get(name);
        const id = `cms/${definition.name}`;
        const referrers = this.#kernel.definitions.visible.filter(resource => resource.id !== id && Object.values(resource.fields).some(field => field.kind === 'reference' && field.target === id));
        if (referrers.length) throw new CmsError('CMS_CONFLICT', `${referrers.map(resource => resource.label ?? resource.id).join(', ')} refer to this collection.`);
        const storage = this.#kernel.definitions.resourceById(id).storage;
        const detach = groupsForTarget(this.#kernel.definitions.groups, { kind: 'collection', name }).map(group => this.#kernel.definitions.groupStore.putStatement(withTarget(group, { kind: 'collection', name }, false), principal));
        const room = MAX_STATEMENTS - 7;
        try {
            while (detach.length > room) await this.#kernel.db.write([...detach.splice(0, room), nextGenerationStatement(this.#kernel.now())], { kind: 'cms.fieldGroups' });
        } finally {
            this.#kernel.definitions.groupStore.reset();
        }
        const info = await this.#kernel.db.read([{ rql: 'INFO FOR DB' }]);
        const exists = ((info.results[0]!.rows[0]![0] as { tables?: { name: string }[] }).tables ?? []).some(table => table.name === storage);
        const at = this.#kernel.now();
        try {
            await this.#kernel.db.write([
                ...detach,
                ...(exists ? [{ rql: `DROP TABLE ${storage}` }] : []),
                { rql: 'DELETE FROM cms_collections WHERE name = $name', params: { $name: name } },
                { rql: 'DELETE FROM cms_schema_state WHERE resource = $id', params: { $id: id } },
                { rql: `DELETE FROM ${SITE_SEARCH.collection} WHERE collection = $name`, params: { $name: name } },
                collectionDeletedStatement(id, `collection.deleted:${id}:${uuidv7()}`, at),
                nextGenerationStatement(at),
            ], { kind: 'cms.collections' });
        } finally {
            this.#kernel.definitions.groupStore.reset();
        }
        this.#kernel.host.outbox.written();
        this.#kernel.activation.forget();
        await this.#kernel.activation.ready({ force: true });
    }
}

export async function pathRedirects(kernel: HostKernel, before: CollectionDefinition, after: CollectionDefinition, by: string | null): Promise<void> {
    if (before.path === null || before.path === undefined || after.path === null || after.path === undefined || before.slug === false) return;
    const pairs: { from: string; to: string; prefix?: boolean }[] = [];
    if (before.path) {
        pairs.push({ from: `/${before.path}`, to: after.path ? `/${after.path}` : '/', prefix: true });
        const archive = await kernel.host.collections.archiveUrl(after);
        if (archive) pairs.push({ from: `/${before.path}`, to: archive });
    } else {
        // A prefix redirect from `/` would catch every missing page.
        const repository = kernel.definitions.repository(`cms/${after.name}`);
        const where: { [field: string]: FieldFilter } = after.publishable === false ? {} : { status: 'published' };
        const context = { principal: systemPrincipal('redirects') };
        let cursor: string | undefined;
        do {
            const page = await repository.list({ where, order: { field: 'createdAt', direction: 'asc' }, limit: 100, ...(cursor ? { after: cursor } : {}) }, context);
            const [old, now] = [await kernel.host.entries.urls(before, page.records, context), await kernel.host.entries.urls(after, page.records, context)];
            for (const record of page.records) {
                const [from, to] = [old.get(record.id), now.get(record.id)];
                if (from && to && from !== to) pairs.push({ from, to });
            }
            cursor = page.next;
        } while (cursor);
    }
    await kernel.host.redirects.record(pairs, by);
    if (after.path) await kernel.host.redirects.dropPrefix(`/${after.path}`);
}
