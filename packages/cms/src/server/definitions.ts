import { ClientError } from '@cossackframework/romedb';
import { blockId, blockMedia, blockProblems, htmlBlocksChanged, textFieldProblem, validateBlocks, type Block, type BlockDeclaration } from '../blocks';
import { collectionProblems, collectionResource, extendCollection, RESERVED_FIELDS, type CollectionDefinition } from '../collections';
import { CmsError } from '../errors';
import { fieldGroupDeclarations, fieldVisibility, flattenGroupFields, groupsForTarget, metaProblems, type FieldGroup, type FieldGroupTarget } from '../field-groups';
import type { FieldDeclaration } from '../fields';
import { hasPermission, PERMISSIONS, type Principal } from '../permissions';
import { canonicalJson, memberRuleProblems, resolveResource, ResourceDeclarationError, type Resource } from '../resource';
import { normalizeRichText, richTextBlocks, richTextMedia, withRichTextBlocks, type RichTextDoc } from '../richtext';
import { AUTHOR_FIELDS } from '../seo';
import { taxonomyProblems, type TaxonomyDeclaration } from '../taxonomy';
import { readPagedTogether } from './budget';
import { FieldGroupStore } from './field-group-store';
import { FieldValues } from './field-values';
import type { CmsOptions } from './host';
import type { HostKernel } from './kernel';
import { groupMedia, ResourceRepository } from './repository';

export const USER_FIELDS = 'cms/user_fields';

/** Taxonomy names can be too long for a resource name, so those get a hash. */
export function termFieldsId(taxonomy: string): string {
    if (/^[a-z][a-z0-9]{0,37}$/.test(taxonomy)) return `cms/tf_${taxonomy}`;
    let hash = 0x811c9dc5;
    for (let index = 0; index < taxonomy.length; index++) hash = Math.imul(hash ^ taxonomy.charCodeAt(index), 0x01000193) >>> 0;
    return `cms/tf_${taxonomy.toLowerCase().slice(0, 28)}_${hash.toString(16).padStart(8, '0')}`;
}

export class SiteDefinitions {
    readonly #kernel: HostKernel;
    readonly declared = new Map<string, Resource>();
    readonly builtinCollections = new Map<string, CollectionDefinition>();
    readonly builtinTaxonomies = new Map<string, TaxonomyDeclaration>();
    readonly blocks = new Map<string, BlockDeclaration & { readonly plugin?: string }>();
    readonly repositories = new Map<string, ResourceRepository>();
    readonly termFields = new Map<string, FieldValues>();
    readonly groupStore: FieldGroupStore;
    readonly userFields: FieldValues;
    resources = new Map<string, Resource>();
    collections = new Map<string, CollectionDefinition>();
    taxonomies = new Map<string, TaxonomyDeclaration>();
    groups: readonly FieldGroup[] = [];

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
        this.groupStore = new FieldGroupStore(this.#kernel.db, { now: this.#kernel.now });
        this.userFields = new FieldValues(this.#kernel.db, {
            resource: () => this.resources.get(USER_FIELDS)!,
            storageOf: id => this.resourceById(id).storage,
            media: values => this.valuesMedia(this.resources.get(USER_FIELDS)!.fields, values),
            now: this.#kernel.now,
        });
    }

    declareResources(options: CmsOptions): void {
        const modules = options.modules ?? [];
        for (const module of modules) for (const declaration of module.resources) this.register(resolveResource(declaration, module.owner));
        for (const declaration of options.resources ?? []) this.register(resolveResource(declaration, declaration.owner ?? 'app'));
        for (const resource of this.declared.values()) {
            const problems = memberRuleProblems(resource, resource.owner, id => this.declared.get(id));
            if (problems.length) throw new ResourceDeclarationError(resource.id, problems);
        }
    }

    declareTypes(options: CmsOptions): void {
        const modules = options.modules ?? [];
        for (const taxonomy of [...modules.flatMap(module => module.taxonomies ?? []), ...(options.taxonomies ?? [])]) {
            const problems = taxonomyProblems(taxonomy);
            if (problems.length || this.builtinTaxonomies.has(taxonomy.name)) throw new Error(`Taxonomy ${taxonomy.name}: ${problems.join(' ') || 'declared twice.'}`);
            this.builtinTaxonomies.set(taxonomy.name, Object.freeze({ ...taxonomy, builtin: true }));
        }
        for (const definition of modules.flatMap(module => module.collections ?? [])) {
            const problems = collectionProblems(definition);
            if (problems.length || this.builtinCollections.has(definition.name)) throw new Error(`Collection ${definition.name}: ${problems.join(' ') || 'declared twice.'}`);
            this.builtinCollections.set(definition.name, Object.freeze({ ...definition, builtin: true }));
        }
        for (const plugin of [...this.#kernel.runtime.plugins.values()]) {
            if (plugin.problems.length) continue;
            const taken = (plugin.manifest.collections ?? []).filter(definition => this.builtinCollections.has(definition.name)).map(definition => `Collection ${definition.name} is already declared.`);
            if (taken.length) { this.#kernel.runtime.plugins.set(plugin.manifest.name, { ...plugin, problems: taken, requested: [] }); continue; }
            for (const definition of plugin.manifest.collections ?? []) this.builtinCollections.set(definition.name, Object.freeze({ ...definition, builtin: true, plugin: plugin.manifest.name }));
        }
        const blocks = [...modules.flatMap(module => (module.blocks ?? []).map(block => ({ block, owner: undefined as string | undefined }))), ...(options.blocks ?? []).map(block => ({ block, owner: undefined }))];
        for (const plugin of this.#kernel.runtime.plugins.values()) if (!plugin.problems.length) blocks.push(...(plugin.manifest.blocks ?? []).map(block => ({ block, owner: plugin.manifest.name })));
        for (const { block, owner } of blocks) {
            const problems = blockProblems(block);
            if (problems.length || this.blocks.has(block.name)) throw new Error(`Block ${block.name}: ${problems.join(' ') || 'declared twice.'}`);
            this.blocks.set(block.name, Object.freeze({ ...block, ...(owner ? { plugin: owner } : {}) }));
        }
        this.apply(new Map(), new Map());
    }

    /** Without the CMS's own resources. */
    get visible(): readonly Resource[] { return [...this.resources.values()].filter(resource => !resource.internal); }

    get stored(): readonly Resource[] { return [...this.resources.values()]; }

    register(resource: Resource): Resource {
        if (this.declared.has(resource.id)) throw new Error(`Resource ${resource.id} is declared twice.`);
        if ([...this.declared.values()].some(other => other.storage === resource.storage)) throw new Error(`Resource ${resource.id} collides with another storage name.`);
        this.declared.set(resource.id, resource);
        this.resources.set(resource.id, resource);
        return resource;
    }

    resourceById(id: string): Resource {
        const resource = this.resources.get(id) ?? this.#kernel.host.forms.resourceById(id);
        if (!resource) throw new CmsError('CMS_NOT_FOUND', `Unknown resource ${id}.`);
        return resource;
    }

    repository(id: string): ResourceRepository {
        let repository = this.repositories.get(id);
        if (!repository) {
            if (this.resourceById(id).internal) throw new CmsError('CMS_NOT_FOUND', `Unknown resource ${id}.`);
            repository = new ResourceRepository(this.#kernel, id);
            this.repositories.set(id, repository);
        }
        return repository;
    }

    sharedFields(id: string): readonly string[] {
        const resource = this.resources.get(id);
        if (!resource?.fields.translationGroup) return [];
        return Object.entries(resource.fields).filter(([, declaration]) => declaration.translatable === false).map(([name]) => name);
    }

    collectionResource(definition: CollectionDefinition, labels: { [name: string]: string }): Resource {
        const groups = this.groupFields({ kind: 'collection', name: definition.name });
        const taken = new Set([...RESERVED_FIELDS, ...(definition.taxonomies ?? []), ...Object.keys(definition.fields)]);
        const fields = { ...definition.fields, ...Object.fromEntries(Object.entries(groups.fields).filter(([name]) => !taken.has(name))) };
        const layout = groups.layout;
        return resolveResource({ ...collectionResource({ ...definition, fields }, labels), ...(layout.length ? { layout } : {}) }, 'cms');
    }

    taxonomyLabels(): { [name: string]: string } {
        return Object.fromEntries([...this.taxonomies.values()].map(taxonomy => [taxonomy.name, taxonomy.label]));
    }

    groupsFor(target: FieldGroupTarget): FieldGroup[] {
        return groupsForTarget(this.groups, target);
    }

    groupFields(target: FieldGroupTarget): { fields: { [name: string]: FieldDeclaration }; layout: Block[] } {
        const fields: { [name: string]: FieldDeclaration } = {};
        const layout: Block[] = [];
        for (const group of this.groupsFor(target)) {
            const { blocks } = validateBlocks(group.blocks, this.blocks, { fieldGroup: true });
            Object.assign(fields, fieldGroupDeclarations(blocks, this.blocks));
            layout.push(...blocks);
        }
        return { fields, layout };
    }

    targetScope(target: FieldGroupTarget): string[] {
        switch (target.kind) {
            case 'collection': {
                const definition = this.collections.get(target.name);
                return [...RESERVED_FIELDS, ...(definition?.taxonomies ?? []), ...Object.keys(definition?.fields ?? {})];
            }
            case 'taxonomy': return ['name', 'slug', 'description', 'parent', 'icon', 'path', 'depth', 'taxonomy'];
            case 'users': return ['email', 'name', 'avatar', 'status', 'roles', 'password', 'slug', ...Object.keys(AUTHOR_FIELDS)];
            case 'menus': return ['label', 'kind', 'url', 'collection', 'entry', 'taxonomy', 'term', 'description', 'panel', 'newTab', 'className', 'attributes', 'children'];
        }
    }

    async checkMeta(target: FieldGroupTarget, meta: unknown, previous: { readonly [field: string]: unknown } | null, principal?: Principal): Promise<{ readonly [field: string]: unknown }> {
        const { fields: groupFields, layout } = this.groupFields(target);
        const fields = target.kind === 'users' ? { ...AUTHOR_FIELDS, ...groupFields } : groupFields;
        if (meta !== undefined && (meta === null || typeof meta !== 'object' || Array.isArray(meta))) throw new CmsError('CMS_VALIDATION', 'Meta must be an object of fields.', { fields: { meta: 'must be an object of fields.' } });
        const merged = { ...previous, ...(meta as { [field: string]: unknown } | undefined) };
        const { errors, values } = metaProblems(fields, merged, () => blockId());
        const { hidden, values: cleared } = fieldVisibility(layout, this.blocks, values);
        const names = new Map(flattenGroupFields(layout).map(block => [block._id, block.data.name as string]));
        for (const key of hidden) { const name = key.includes('/') ? undefined : names.get(key); if (name) { delete errors[name]; delete cleared[name]; } }
        const html = principal !== undefined && hasPermission(principal, PERMISSIONS.unfilteredHtml);
        for (const [name, value] of Object.entries(cleared)) {
            const declaration = Object.hasOwn(fields, name) ? fields[name] : undefined;
            if (!declaration || errors[name] || value === undefined || value === null) continue;
            if ((declaration.kind === 'blocks' || declaration.kind === 'richtext') && !html && htmlBlocksChanged(value, previous?.[name])) { errors[name] = 'has a Custom HTML block, which only people allowed to post HTML can add or change.'; continue; }
            if (declaration.kind === 'blocks') {
                const checked = validateBlocks(value as Block[], this.blocks, declaration.blocks ? { allowed: declaration.blocks } : {});
                const [path, message] = Object.entries(checked.errors)[0] ?? [];
                if (path) errors[name] = `block ${path} ${message}`;
                else cleared[name] = checked.blocks;
            } else if (declaration.kind === 'richtext') {
                const doc = normalizeRichText(value);
                const checked = validateBlocks(richTextBlocks(doc), this.blocks, declaration.blocks ? { allowed: declaration.blocks } : {});
                const [path, message] = Object.entries(checked.errors)[0] ?? [];
                if (path) errors[name] = `block ${path} ${message}`;
                else cleared[name] = withRichTextBlocks(doc, checked.blocks);
            } else {
                const problem = textFieldProblem(declaration, value, this.blocks);
                if (problem) errors[name] = problem;
            }
        }
        if (Object.keys(errors).length) throw new CmsError('CMS_VALIDATION', Object.entries(errors).map(([name, error]) => `${fields[name]?.label ?? name} ${error}`).join(' '), { fields: errors });
        return cleared;
    }

    valuesMedia(fields: { readonly [name: string]: FieldDeclaration }, values: { readonly [field: string]: unknown }): string[] {
        const files: string[] = [];
        for (const [name, value] of Object.entries(values)) {
            const declaration = Object.hasOwn(fields, name) ? fields[name] : undefined;
            if (!declaration || value === null || value === undefined) continue;
            files.push(...(declaration.media ? (Array.isArray(value) ? value as string[] : [value as string])
                : declaration.kind === 'blocks' ? blockMedia(value as Block[], this.blocks)
                : declaration.kind === 'richtext' ? [...richTextMedia(value as RichTextDoc), ...blockMedia(richTextBlocks(value as RichTextDoc), this.blocks)]
                : declaration.fields ? groupMedia(declaration, value as { [key: string]: unknown }) : []));
        }
        return files.filter(file => typeof file === 'string' && file);
    }

    termValues(taxonomy: string): FieldValues | null {
        const id = termFieldsId(taxonomy);
        if (!this.resources.has(id)) return null;
        let store = this.termFields.get(taxonomy);
        if (!store) {
            store = new FieldValues(this.#kernel.db, {
                resource: () => this.resources.get(id)!,
                storageOf: target => this.resourceById(target).storage,
                media: values => this.valuesMedia(this.resources.get(id)!.fields, values),
                now: this.#kernel.now,
            });
            this.termFields.set(taxonomy, store);
        }
        return store;
    }

    #termFieldsResource(taxonomy: TaxonomyDeclaration): Resource | null {
        let fields: { [name: string]: FieldDeclaration } = {};
        try { fields = this.groupFields({ kind: 'taxonomy', name: taxonomy.name }).fields; } catch { return null; }
        if (!Object.keys(fields).length) return null;
        return resolveResource({ name: termFieldsId(taxonomy.name).slice(4), label: `${taxonomy.label} fields`, schemaless: true, internal: true, revisions: false, fields }, 'cms');
    }

    #userFieldsResource(): Resource {
        let fields: { [name: string]: FieldDeclaration } = {};
        try { fields = this.groupFields({ kind: 'users' }).fields; } catch { }
        return resolveResource({ name: USER_FIELDS.slice(4), label: 'User fields', schemaless: true, internal: true, revisions: false, fields: { ...AUTHOR_FIELDS, ...fields } }, 'cms');
    }

    async load(): Promise<void> {
        let collections: readonly (readonly unknown[])[] = [];
        let taxonomies: readonly (readonly unknown[])[] = [];
        this.groupStore.reset();
        const groups = this.groupStore.all();
        groups.catch(() => undefined);
        try {
            [collections = [], taxonomies = []] = await readPagedTogether(this.#kernel.db, [
                (size, at) => ({ rql: 'SELECT name, definition FROM cms_collections ORDER BY name LIMIT $limit OFFSET $offset', params: { $limit: size, $offset: at } }),
                (size, at) => ({ rql: 'SELECT name, definition FROM cms_taxonomies ORDER BY name LIMIT $limit OFFSET $offset', params: { $limit: size, $offset: at } }),
            ], 200);
        } catch (error) {
            if (!(error instanceof ClientError) || !/cms_collections|cms_taxonomies|no such table|not found/i.test(error.message)) throw error;
        }
        const parse = <T>(rows: readonly (readonly unknown[])[]) => new Map(rows.flatMap(([name, definition]) => {
            try { return [[name as string, JSON.parse(definition as string) as T] as const]; } catch { return []; }
        }));
        this.groups = await groups;
        this.apply(parse<CollectionDefinition>(collections), parse<TaxonomyDeclaration>(taxonomies));
    }

    apply(storedCollections: ReadonlyMap<string, CollectionDefinition>, storedTaxonomies: ReadonlyMap<string, TaxonomyDeclaration>): void {
        const taxonomies = new Map(this.builtinTaxonomies);
        for (const [name, stored] of storedTaxonomies) {
            const builtin = this.builtinTaxonomies.get(name);
            const next = builtin ? { ...builtin, label: stored.label ?? builtin.label, singular: stored.singular ?? builtin.singular, path: stored.path === undefined ? builtin.path : stored.path, ...(stored.description !== undefined ? { description: stored.description } : {}), ...(stored.noindex !== undefined ? { noindex: stored.noindex } : {}) } : { ...stored, builtin: false };
            if (!taxonomyProblems(next).length) taxonomies.set(name, Object.freeze(next));
        }
        const collections = new Map<string, CollectionDefinition>();
        for (const builtin of this.builtinCollections.values()) {
            const stored = storedCollections.get(builtin.name);
            collections.set(builtin.name, stored ? extendCollection(builtin, stored) : builtin);
        }
        for (const [name, stored] of storedCollections) if (!this.builtinCollections.has(name)) collections.set(name, { ...stored, builtin: false });
        const labels = Object.fromEntries([...taxonomies.values()].map(taxonomy => [taxonomy.name, taxonomy.label]));
        const resources = new Map(this.declared);
        const userFields = this.#userFieldsResource();
        const sameFields = this.resources.get(USER_FIELDS);
        resources.set(USER_FIELDS, sameFields && canonicalJson(sameFields) === canonicalJson(userFields) && sameKeyOrder(sameFields.fields, userFields.fields) ? sameFields : userFields);
        for (const taxonomy of taxonomies.values()) {
            const termFields = this.#termFieldsResource(taxonomy);
            if (!termFields) continue;
            const previous = this.resources.get(termFields.id);
            resources.set(termFields.id, previous && canonicalJson(previous) === canonicalJson(termFields) && sameKeyOrder(previous.fields, termFields.fields) ? previous : termFields);
        }
        const effective = new Map<string, CollectionDefinition>();
        for (const definition of collections.values()) {
            const known = { ...definition, taxonomies: (definition.taxonomies ?? []).filter(name => taxonomies.has(name)) };
            if (collectionProblems(known).length || this.declared.has(`cms/${known.name}`)) continue;
            try {
                const resource = this.collectionResource(known, labels);
                const previous = this.resources.get(resource.id);
                // Callers keep this object, so reuse it when nothing changed.
                resources.set(resource.id, previous && canonicalJson(previous) === canonicalJson(resource) && sameKeyOrder(previous.fields, resource.fields) ? previous : resource);
                effective.set(known.name, Object.freeze(known));
            } catch { }
        }
        this.taxonomies = taxonomies;
        this.collections = effective;
        this.resources = resources;
        for (const id of this.repositories.keys()) if (!resources.has(id)) this.repositories.delete(id);
    }
}

export function authorizeBuilder(principal: Principal): void {
    if (!hasPermission(principal, PERMISSIONS.manageCollections)) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to change collections.');
}

function sameKeyOrder(a: object, b: object): boolean {
    return Object.keys(a).join('\n') === Object.keys(b).join('\n');
}
