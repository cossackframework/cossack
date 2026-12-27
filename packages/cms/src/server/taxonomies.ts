import { ClientError, type RomeDB, type Statement, type Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { slugify } from '../fields';
import { hasPermission, PERMISSIONS, principalId, type Principal } from '../permissions';
import type { TermDraft, TermWriteInput, WriteActor } from '../hooks';
import type { TaxonomyDeclaration, TermShape } from '../taxonomy';
import { containsPattern, inList } from './users';
import { uuidv7 } from '@cossackframework/core/internal';
import { readBatches, readByIds, readPaged } from './budget';
import { uniqueFieldOf, type FieldValues } from './field-values';
import { sha256Hex } from './tokens';
import type { HostKernel } from './kernel';
import { authorizeBuilder, termFieldsId } from './definitions';
import { taxonomyProblems } from '../taxonomy';
import { RESERVED_FIELDS } from '../collections';
import { pathsMovedStatement } from './path-moves';
import { storageName } from '../resource';
import { nextGenerationStatement } from './schema';

const HASHED_SLUG = 'term-x';

export type { TaxonomyDeclaration, TermShape };

export interface TermUsage {
    readonly resource: string;
    readonly storage: string;
    readonly field: string;
}

export interface TermInput {
    readonly name?: string;
    readonly slug?: string;
    readonly description?: string;
    readonly parent?: string | null;
    readonly icon?: string;
    readonly meta?: { readonly [field: string]: unknown };
}

export type MetaCheck = (meta: unknown, previous: { readonly [field: string]: unknown } | null, principal?: Principal) => Promise<{ readonly [field: string]: unknown }>;

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WRITE = { kind: 'cms.terms', retryConflicts: 5 } as const;
const COLUMNS = 'id, taxonomy, name, slug, description, parent_id, path, depth, created_at, updated_at, icon';
const ICON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_TERMS = 1000;

export class CmsTaxonomies {
    readonly #kernel: HostKernel;
    readonly #db: RomeDB;
    readonly #now: () => number;
    readonly #taxonomies: () => ReadonlyMap<string, TaxonomyDeclaration>;
    readonly #usage: (taxonomy: string) => readonly TermUsage[];
    readonly #canAssign: (principal: Principal, taxonomy: TaxonomyDeclaration) => boolean;
    readonly #slugChanged: ((taxonomy: TaxonomyDeclaration, from: string, to: string, guard: { rql: string; params: { [key: string]: Value } }) => Statement[]) | undefined;
    readonly #beforeSave: ((draft: TermDraft, input: TermWriteInput) => Promise<TermDraft>) | undefined;
    readonly #checkMeta: ((taxonomy: string) => MetaCheck) | undefined;
    readonly #fields: ((taxonomy: string) => FieldValues | null) | undefined;
    readonly #changed: (() => void | Promise<void>) | undefined;

    constructor(kernel: HostKernel, options: {
        taxonomies: () => ReadonlyMap<string, TaxonomyDeclaration>;
        usage: (taxonomy: string) => readonly TermUsage[];
        canAssign: (principal: Principal, taxonomy: TaxonomyDeclaration) => boolean;
        slugChanged?: (taxonomy: TaxonomyDeclaration, from: string, to: string, guard: { rql: string; params: { [key: string]: Value } }) => Statement[];
        beforeSave?: (draft: TermDraft, input: TermWriteInput) => Promise<TermDraft>;
        checkMeta?: (taxonomy: string) => MetaCheck;
        fields?: (taxonomy: string) => FieldValues | null;
        changed?: () => void | Promise<void>;
    }) {
        this.#kernel = kernel;
        this.#db = kernel.db;
        this.#now = kernel.now;
        this.#taxonomies = options.taxonomies;
        this.#usage = options.usage;
        this.#canAssign = options.canAssign;
        this.#slugChanged = options.slugChanged;
        this.#beforeSave = options.beforeSave;
        this.#checkMeta = options.checkMeta;
        this.#fields = options.fields;
        this.#changed = options.changed;
    }

    get declarations(): readonly TaxonomyDeclaration[] { return [...this.#taxonomies().values()]; }

    declaration(name: string): TaxonomyDeclaration {
        const taxonomy = this.#taxonomies().get(name);
        if (!taxonomy) throw new CmsError('CMS_NOT_FOUND', `Unknown taxonomy ${name}.`);
        return taxonomy;
    }

    usage(taxonomy: string): readonly TermUsage[] { return this.#usage(taxonomy); }

    async get(id: string): Promise<TermShape | null> {
        return (await this.getMany([id])).get(id) ?? null;
    }

    async getMany(ids: readonly string[]): Promise<Map<string, TermShape>> {
        const wanted = [...new Set(ids.filter(id => typeof id === 'string' && ID.test(id)))].slice(0, 200);
        if (!wanted.length) return new Map();
        const rows = await readByIds(this.#db, wanted, slice => { const list = inList('t', slice); return { rql: `SELECT ${COLUMNS} FROM cms_terms WHERE id IN ${list.rql}`, params: list.params }; });
        return new Map((await this.#terms(rows)).map(term => [term.id, term]));
    }

    async usingFile(fileId: string): Promise<TermShape[]> {
        const stores = [...this.#taxonomies().keys()].map(name => this.#fields?.(name)).filter((store): store is FieldValues => store !== null && store !== undefined);
        const ids: string[] = [];
        for (const batch of readBatches(stores)) {
            const read = await this.#db.read(batch.map(store => store.usingFileStatement(fileId)));
            for (const result of read.results) ids.push(...result.rows.map(row => String(row[0])));
        }
        if (!ids.length) return [];
        const terms = await this.getMany(ids.slice(0, 50));
        return ids.map(id => terms.get(id)).filter((term): term is TermShape => term !== undefined);
    }

    async bySlug(taxonomy: string, slug: string): Promise<TermShape | null> {
        this.declaration(taxonomy);
        if (!SLUG.test(slug)) return null;
        const result = await this.#db.read([{ rql: `SELECT ${COLUMNS} FROM cms_terms WHERE taxonomy = $taxonomy AND slug = $slug`, params: { $taxonomy: taxonomy, $slug: slug } }]);
        const row = result.results[0]!.rows[0];
        return row ? (await this.#terms([row]))[0]! : null;
    }

    async list(taxonomy: string, options: { search?: string; limit?: number; offset?: number } = {}): Promise<{ items: TermShape[]; total: number }> {
        this.declaration(taxonomy);
        const params: { [key: string]: Value } = { $taxonomy: taxonomy };
        let where = 'taxonomy = $taxonomy';
        if (options.search?.trim()) { where += " AND (lower(name) LIKE $q ESCAPE '\\' OR slug LIKE $q ESCAPE '\\')"; params.$q = containsPattern(options.search.trim().slice(0, 100)); }
        const counted = await this.#db.read([{ rql: `SELECT count(*) FROM cms_terms WHERE ${where}`, params }]);
        const rows = await readPaged(this.#db, (size, at) => ({ rql: `SELECT ${COLUMNS} FROM cms_terms WHERE ${where} ORDER BY lower(name), id LIMIT $limit OFFSET $offset`, params: { ...params, $limit: size, $offset: at } }),
            Math.min(Math.max(options.limit ?? 50, 1), 200), Math.max(options.offset ?? 0, 0), { afterSequence: counted.sequence });
        return { items: await this.#terms(rows), total: Number(counted.results[0]!.rows[0]![0] as bigint) };
    }

    async #terms(rows: readonly (readonly Value[])[]): Promise<TermShape[]> {
        const byTaxonomy = new Map<string, string[]>();
        for (const row of rows) byTaxonomy.set(row[1] as string, [...(byTaxonomy.get(row[1] as string) ?? []), row[0] as string]);
        const values = new Map<string, { readonly [field: string]: unknown }>();
        await Promise.all([...byTaxonomy].map(async ([taxonomy, ids]) => {
            const store = this.#fields?.(taxonomy);
            if (!store) return;
            for (let at = 0; at < ids.length; at += 200) {
                const found = store.decode(await readByIds(this.#db, ids.slice(at, at + 200), slice => store.readStatement(slice)));
                for (const [id, entry] of found) values.set(id, entry);
            }
        }));
        return rows.map(row => termOf(row, values.get(row[0] as string) ?? NO_VALUES));
    }

    async tree(taxonomy: string): Promise<TermShape[]> {
        this.declaration(taxonomy);
        const terms = await this.#terms(await readPaged(this.#db, (size, at) => ({ rql: `SELECT ${COLUMNS} FROM cms_terms WHERE taxonomy = $taxonomy ORDER BY path LIMIT $limit OFFSET $offset`, params: { $taxonomy: taxonomy, $limit: size, $offset: at } }), MAX_TERMS, 0));
        const children = new Map<string | null, TermShape[]>();
        const known = new Set(terms.map(term => term.id));
        for (const term of terms) {
            const parent = term.parent && known.has(term.parent) ? term.parent : null;
            children.set(parent, [...(children.get(parent) ?? []), term]);
        }
        const ordered: TermShape[] = [];
        const visit = (parent: string | null) => {
            for (const term of (children.get(parent) ?? []).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))) {
                ordered.push(term);
                visit(term.id);
            }
        };
        visit(null);
        return ordered;
    }

    async ancestors(term: TermShape): Promise<TermShape[]> {
        const ids = term.path.split('/').filter(Boolean).slice(0, -1);
        const found = await this.getMany(ids);
        return ids.map(id => found.get(id)).filter((entry): entry is TermShape => entry !== undefined);
    }

    async subtree(id: string): Promise<string[]> {
        const term = await this.get(id);
        if (!term) return [];
        const result = await this.#db.read([{ rql: `SELECT id FROM cms_terms WHERE taxonomy = $taxonomy AND path LIKE $prefix LIMIT ${MAX_TERMS}`, params: { $taxonomy: term.taxonomy, $prefix: `${term.path}%` } }]);
        return result.results[0]!.rows.map(row => row[0] as string);
    }

    async counts(taxonomy: string, ids: readonly string[]): Promise<Map<string, number>> {
        const usage = this.#usage(taxonomy);
        const counts = new Map(ids.map(id => [id, 0]));
        const statements: { id: string; statement: Statement }[] = [];
        for (const id of ids) for (const use of usage) {
            statements.push({ id, statement: { rql: `SELECT count(*) FROM ${use.storage} WHERE array::contains("${use.field}", $term)`, params: { $term: id } } });
        }
        for (const chunk of readBatches(statements)) {
            const result = await this.#db.read(chunk.map(entry => entry.statement));
            chunk.forEach((entry, index) => counts.set(entry.id, (counts.get(entry.id) ?? 0) + Number(result.results[index]!.rows[0]![0] as bigint)));
        }
        return counts;
    }

    async create(taxonomy: string, input: TermInput, context: { principal: Principal }): Promise<TermShape> {
        this.#authorize(context.principal);
        const declaration = this.declaration(taxonomy);
        const meta = await this.#meta(taxonomy, input.meta, null, context.principal);
        const draft = await this.#filtered({ name: checkName(input.name), slug: input.slug?.trim() ?? '', description: checkDescription(input.description), parent: input.parent ?? null, icon: checkIcon(input.icon), meta },
            { taxonomy, action: 'create', id: null, previous: null, actor: actorOf(context.principal) });
        const name = checkName(draft.name);
        const parent = await this.#parent(declaration, draft.parent);
        const id = uuidv7();
        const slug = await this.#uniqueSlug(taxonomy, draft.slug.trim() ? checkSlug(draft.slug) : slugify(name, 120) || 'term', null);
        const now = this.#now();
        const params = {
            $id: id, $taxonomy: taxonomy, $name: name, $slug: slug, $description: checkDescription(draft.description), $parent: parent?.id ?? null,
            $path: `${parent?.path ?? '/'}${id}/`, $depth: parent ? parent.depth + 1 : 0, $now: now, $parentPath: parent?.path ?? null, $icon: checkIcon(draft.icon),
        };
        // A parent that moved since it was read inserts nothing.
        const guard = parent ? ' WHERE EXISTS (SELECT 1 FROM cms_terms WHERE id = $parent AND path = $parentPath)' : '';
        const result = await this.#write([
            bound(`INSERT INTO cms_terms (${COLUMNS}) SELECT $id, $taxonomy, $name, $slug, $description, $parent, $path, $depth, $now, $now, $icon${guard}`, params),
            ...this.#values(taxonomy, id, draft.meta ?? {}, null, { rql: 'EXISTS (SELECT 1 FROM cms_terms WHERE id = $tId)', params: { $tId: id } }),
        ]);
        if (result.results[0]!.affected !== 1n) throw new CmsError('CMS_CONFLICT', 'The parent changed while the term was saved. Try again.');
        return (await this.get(id))!;
    }

    async update(id: string, input: TermInput, context: { principal: Principal }): Promise<TermShape> {
        this.#authorize(context.principal);
        const term = await this.get(id);
        if (!term) throw new CmsError('CMS_NOT_FOUND', 'Term not found.');
        const declaration = this.declaration(term.taxonomy);
        const draft = await this.#filtered({
            name: input.name === undefined ? term.name : checkName(input.name), slug: input.slug === undefined ? term.slug : input.slug.trim(),
            description: input.description === undefined ? term.description : checkDescription(input.description), parent: input.parent === undefined ? term.parent : input.parent,
            icon: input.icon === undefined ? term.icon : checkIcon(input.icon),
            meta: input.meta === undefined ? term.meta : await this.#meta(term.taxonomy, input.meta, term.meta, context.principal),
        }, { taxonomy: term.taxonomy, action: 'update', id, previous: term, actor: actorOf(context.principal) });
        const name = checkName(draft.name);
        const slug = draft.slug.trim() === term.slug ? term.slug
            : await this.#uniqueSlug(term.taxonomy, draft.slug.trim() ? checkSlug(draft.slug) : slugify(name, 120) || 'term', id);
        const description = checkDescription(draft.description);
        const icon = checkIcon(draft.icon);
        const now = this.#now();
        const statements: Statement[] = [];
        let path = term.path;
        let parentId = term.parent;
        if (draft.parent !== term.parent) {
            const parent = await this.#parent(declaration, draft.parent);
            if (parent && parent.path.startsWith(term.path)) throw new CmsError('CMS_VALIDATION', 'A term cannot move below itself.', { fields: { parent: 'is inside this term.' } });
            path = `${parent?.path ?? '/'}${id}/`;
            parentId = parent?.id ?? null;
            const depth = parent ? parent.depth + 1 : 0;
            const parentGuard = parent ? ' AND EXISTS (SELECT 1 FROM cms_terms p WHERE p.id = $parent AND p.path = $parentPath)' : '';
            statements.push(bound(`UPDATE cms_terms SET path = $path || substr(path, $oldLength + 1), depth = depth + $delta, updated_at = $now
                WHERE taxonomy = $taxonomy AND path LIKE $oldPrefix${parentGuard}`, {
                $path: path, $oldLength: term.path.length, $delta: depth - term.depth, $now: now, $taxonomy: term.taxonomy, $oldPrefix: `${term.path}%`,
                $parent: parent?.id ?? null, $parentPath: parent?.path ?? null,
            }));
        }
        statements.push({ rql: `UPDATE cms_terms SET name = $name, slug = $slug, description = $description, parent_id = $parentId, icon = $icon, updated_at = $now WHERE id = $id AND path = $path`,
            params: { $name: name, $slug: slug, $description: description, $parentId: parentId, $icon: icon, $now: now, $id: id, $path: path } });
        const own = statements.length - 1;
        const applied = { rql: 'EXISTS (SELECT 1 FROM cms_terms WHERE id = $tId AND slug = $tSlug AND updated_at = $tNow)', params: { $tId: id, $tSlug: slug, $tNow: now } };
        if (draft.meta !== term.meta) statements.push(...this.#values(term.taxonomy, id, draft.meta ?? {}, term.meta, applied));
        if (slug !== term.slug && this.#slugChanged) {
            statements.push(...this.#slugChanged(declaration, term.slug, slug, applied));
        }
        const result = await this.#write(statements);
        if (result.results[own]!.affected !== 1n) throw new CmsError('CMS_CONFLICT', 'The term changed while it was saved. Reload and try again.');
        return (await this.get(id))!;
    }

    async delete(id: string, context: { principal: Principal }): Promise<void> {
        this.#authorize(context.principal);
        const term = await this.get(id);
        if (!term) throw new CmsError('CMS_NOT_FOUND', 'Term not found.');
        const parentPath = term.path.slice(0, term.path.slice(0, -1).lastIndexOf('/') + 1);
        const guard = 'EXISTS (SELECT 1 FROM cms_terms t WHERE t.id = $id AND t.path = $path)';
        const params = { $id: id, $path: term.path, $parent: term.parent, $parentPath: parentPath, $length: term.path.length, $prefix: `${term.path}%`, $taxonomy: term.taxonomy, $now: this.#now() };
        const result = await this.#write([
            bound(`UPDATE cms_terms SET parent_id = $parent, updated_at = $now WHERE parent_id = $id AND ${guard}`, params),
            bound(`UPDATE cms_terms SET path = $parentPath || substr(path, $length + 1), depth = depth - 1, updated_at = $now
                WHERE taxonomy = $taxonomy AND path LIKE $prefix AND id != $id AND ${guard}`, params),
            bound('DELETE FROM cms_terms WHERE id = $id AND path = $path', params),
            ...this.#removed(term.taxonomy, id),
        ]);
        if (result.results[2]!.affected !== 1n) throw new CmsError('CMS_CONFLICT', 'The term changed while it was deleted. Reload and try again.');
    }

    async ensure(taxonomy: string, names: readonly string[], context: { principal: Principal }): Promise<string[]> {
        const declaration = this.declaration(taxonomy);
        if (declaration.hierarchical) throw new CmsError('CMS_VALIDATION', `${declaration.label} are chosen, not typed.`);
        // A name with no ASCII letters gets a slug from its hash.
        const wanted = [...new Map(await Promise.all(names.map(name => name.trim()).filter(Boolean).slice(0, 50)
            .map(async name => [slugify(name, 120) || `${HASHED_SLUG}${(await sha256Hex(name.toLowerCase())).slice(0, 16)}`, name] as const))).entries()];
        if (!wanted.length) return [];
        const list = inList('s', wanted.map(([slug]) => slug));
        const existing = await this.#db.read([{ rql: `SELECT id, slug FROM cms_terms WHERE taxonomy = $taxonomy AND slug IN ${list.rql}`, params: { $taxonomy: taxonomy, ...list.params } }]);
        const bySlug = new Map(existing.results[0]!.rows.map(row => [row[1] as string, row[0] as string]));
        // The slug of such a term can be different, for example when it was made in the dashboard.
        const unnamed = wanted.filter(([slug]) => slug.startsWith(HASHED_SLUG) && !bySlug.has(slug));
        if (unnamed.length) {
            const spellings = inList('n', [...new Set(unnamed.flatMap(([, name]) => [name, name.toLowerCase()]))]);
            const named = await this.#db.read([{ rql: `SELECT id, name FROM cms_terms WHERE taxonomy = $taxonomy AND name IN ${spellings.rql}`, params: { $taxonomy: taxonomy, ...spellings.params } }]);
            const byName = new Map(named.results[0]!.rows.map(row => [(row[1] as string).toLowerCase(), row[0] as string]));
            for (const [slug, name] of unnamed) { const id = byName.get(name.toLowerCase()); if (id) bySlug.set(slug, id); }
        }
        const missing = wanted.filter(([slug]) => !bySlug.has(slug));
        if (missing.length) {
            if (!this.#canAssign(context.principal, declaration) && !hasPermission(context.principal, PERMISSIONS.manageTerms)) throw new CmsError('CMS_FORBIDDEN', `Not allowed to add ${declaration.label.toLowerCase()}.`);
            const now = this.#now();
            const statements = missing.map(([slug, name]) => {
                const id = uuidv7();
                bySlug.set(slug, id);
                return { rql: `INSERT INTO cms_terms (${COLUMNS}) VALUES ($id, $taxonomy, $name, $slug, '', NULL, $path, 0, $now, $now, '') ON CONFLICT (taxonomy, slug) DO NOTHING`,
                    params: { $id: id, $taxonomy: taxonomy, $name: checkName(name), $slug: slug, $path: `/${id}/`, $now: now } };
            });
            await this.#write(statements);
            const again = await this.#db.read([{ rql: `SELECT id, slug FROM cms_terms WHERE taxonomy = $taxonomy AND slug IN ${list.rql}`, params: { $taxonomy: taxonomy, ...list.params } }]);
            for (const row of again.results[0]!.rows) bySlug.set(row[1] as string, row[0] as string);
        }
        return wanted.map(([slug]) => bySlug.get(slug)!).filter(Boolean);
    }

    async assertTerms(taxonomy: string, ids: readonly string[], field: string): Promise<void> {
        this.declaration(taxonomy);
        if (!ids.length) return;
        if (ids.length > 100) throw new CmsError('CMS_VALIDATION', `${field} can hold at most 100 terms.`, { fields: { [field]: 'has too many terms.' } });
        const unique = [...new Set(ids)];
        if (unique.some(id => !ID.test(id))) throw new CmsError('CMS_VALIDATION', `${field} holds an invalid term ID.`, { fields: { [field]: 'holds an invalid term ID.' } });
        const list = inList('t', unique);
        const result = await this.#db.read([{ rql: `SELECT count(*) FROM cms_terms WHERE taxonomy = $taxonomy AND id IN ${list.rql}`, params: { $taxonomy: taxonomy, ...list.params } }]);
        if (Number(result.results[0]!.rows[0]![0] as bigint) !== unique.length) throw new CmsError('CMS_VALIDATION', `${field} names a term that does not exist.`, { fields: { [field]: 'names a missing term.' } });
    }

    #values(taxonomy: string, id: string, values: { readonly [field: string]: unknown }, previous: { readonly [field: string]: unknown } | null, guard: { rql: string; params: { [key: string]: Value } }): Statement[] {
        const store = this.#fields?.(taxonomy);
        if (!store || (!Object.keys(values).length && !Object.keys(previous ?? {}).length)) return [];
        return store.save(id, values, previous, crypto.randomUUID(), guard);
    }

    #removed(taxonomy: string, id: string): Statement[] {
        const store = this.#fields?.(taxonomy);
        if (!store) return [];
        const remove = store.remove(id);
        return [{ rql: `${remove.rql} AND NOT EXISTS (SELECT 1 FROM cms_terms WHERE id = $tId)`, params: { ...remove.params, $tId: id } }];
    }

    async #meta(taxonomy: string, meta: unknown, previous: { readonly [field: string]: unknown } | null, principal: Principal): Promise<{ readonly [field: string]: unknown }> {
        if (this.#checkMeta) return this.#checkMeta(taxonomy)(meta, previous, principal);
        if (meta === undefined) return previous ?? {};
        if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) throw new CmsError('CMS_VALIDATION', 'Meta must be an object of fields.', { fields: { meta: 'must be an object of fields.' } });
        return { ...previous, ...(meta as { [field: string]: unknown }) };
    }

    async #filtered(draft: TermDraft, input: TermWriteInput): Promise<TermDraft> {
        if (!this.#beforeSave) return draft;
        const next = await this.#beforeSave(Object.freeze(draft), Object.freeze(input));
        if (!next || typeof next !== 'object') throw new CmsError('CMS_VALIDATION', 'A plugin returned an invalid term.');
        return { name: next.name, slug: typeof next.slug === 'string' ? next.slug : '', description: next.description ?? '', parent: next.parent ?? null, icon: typeof next.icon === 'string' ? next.icon : '', meta: next.meta && typeof next.meta === 'object' && !Array.isArray(next.meta) ? next.meta : draft.meta };
    }

    #authorize(principal: Principal): void {
        if (!hasPermission(principal, PERMISSIONS.manageTerms)) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to manage terms.');
    }

    async #parent(taxonomy: TaxonomyDeclaration, id: string | null): Promise<TermShape | null> {
        if (id === null || id === '') return null;
        if (!taxonomy.hierarchical) throw new CmsError('CMS_VALIDATION', `${taxonomy.label} have no parents.`, { fields: { parent: 'is not allowed.' } });
        const parent = await this.get(id);
        if (!parent || parent.taxonomy !== taxonomy.name) throw new CmsError('CMS_VALIDATION', 'The parent term does not exist.', { fields: { parent: 'does not exist.' } });
        if (parent.depth >= 15) throw new CmsError('CMS_LIMIT', 'Terms nest at most 16 levels deep.');
        return parent;
    }

    async #uniqueSlug(taxonomy: string, base: string, except: string | null): Promise<string> {
        const result = await this.#db.read([bound(`SELECT slug FROM cms_terms WHERE taxonomy = $taxonomy AND (slug = $slug OR slug LIKE $prefix ESCAPE '\\')${except ? ' AND id != $except' : ''} LIMIT 1000`,
            { $taxonomy: taxonomy, $slug: base, $prefix: `${base.replace(/[\\%_]/g, character => `\\${character}`)}-%`, $except: except })]);
        return freeSlug(base, result.results[0]!.rows.map(row => row[0] as string));
    }

    async #write(statements: Statement[]) {
        try {
            const result = await this.#db.write(statements, WRITE);
            await this.#changed?.();
            return result;
        } catch (error) {
            const name = error instanceof ClientError && error.outcome === 'rolled-back' ? uniqueFieldOf(error.message) : undefined;
            if (name !== undefined) throw new CmsError('CMS_CONFLICT', 'Another term has the same value in a unique field.', name ? { fields: { [name]: 'is taken.' } } : {});
            if (error instanceof ClientError && error.outcome === 'rolled-back' && /UNIQUE|constraint/i.test(error.message)) throw new CmsError('CMS_CONFLICT', 'A term with this slug already exists.', { fields: { slug: 'is taken.' } });
            throw error;
        }
    }

    async saveDeclaration(input: TaxonomyDeclaration, principal: Principal): Promise<TaxonomyDeclaration> {
        authorizeBuilder(principal);
        await this.#kernel.activation.ready({ force: true });
        const builtin = this.#kernel.definitions.builtinTaxonomies.get(input.name);
        const extras = { ...(input.description !== undefined ? { description: input.description } : {}), ...(input.noindex !== undefined ? { noindex: input.noindex } : {}) };
        const declaration: TaxonomyDeclaration = builtin ? { ...builtin, label: input.label, singular: input.singular, path: input.path ?? null, ...extras }
            : { name: input.name, label: input.label, singular: input.singular, hierarchical: input.hierarchical, path: input.path ?? null, ...extras };
        const problems = taxonomyProblems(declaration);
        if (!builtin && (RESERVED_FIELDS.includes(declaration.name) || [...this.#kernel.definitions.collections.values()].some(collection => Object.hasOwn(collection.fields, declaration.name)))) problems.push(`${declaration.name} is already a field name.`);
        if (problems.length) throw new CmsError('CMS_VALIDATION', problems.join(' '));
        const current = this.#kernel.definitions.taxonomies.get(declaration.name);
        if (current?.hierarchical && !declaration.hierarchical) {
            const nested = await this.#kernel.db.read([{ rql: 'SELECT count(*) FROM cms_terms WHERE taxonomy = $taxonomy AND parent_id IS NOT NULL', params: { $taxonomy: declaration.name } }]);
            if (Number(nested.results[0]!.rows[0]![0] as bigint)) throw new CmsError('CMS_CONFLICT', `Some ${declaration.label.toLowerCase()} have parents. Move them to the top level first.`);
        }
        const moved = current?.path && declaration.path && current.path !== declaration.path
            ? pathsMovedStatement({ at: this.#kernel.now(), kind: 'taxonomy', name: declaration.name, from: current.path, to: declaration.path, by: principalId(principal) }) : null;
        await this.#kernel.db.write([{
            rql: 'INSERT INTO cms_taxonomies (name, definition, updated_at, updated_by) VALUES ($name, $definition, $now, $by) ON CONFLICT (name) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at, updated_by = excluded.updated_by',
            params: { $name: declaration.name, $definition: JSON.stringify(declaration), $now: this.#kernel.now(), $by: principalId(principal) },
        }, ...(moved ? [moved] : [])], { kind: 'cms.collections', retryConflicts: 5 });
        if (moved) this.#kernel.host.outbox.written();
        await this.#kernel.activation.ready({ force: true });
        return this.declaration(declaration.name);
    }

    async deleteDeclaration(name: string, principal: Principal): Promise<void> {
        authorizeBuilder(principal);
        await this.#kernel.activation.ready({ force: true });
        if (this.#kernel.definitions.builtinTaxonomies.has(name)) throw new CmsError('CMS_FORBIDDEN', 'Built-in taxonomies cannot be deleted.');
        this.declaration(name);
        const users = this.#kernel.host.collections.all().filter(collection => collection.taxonomies?.includes(name));
        if (users.length) throw new CmsError('CMS_CONFLICT', `${users.map(collection => collection.label).join(', ')} use this taxonomy.`);
        const fields = termFieldsId(name);
        const storage = storageName('cms', fields.slice(4));
        const info = await this.#kernel.db.read([{ rql: 'INFO FOR DB' }]);
        const exists = ((info.results[0]!.rows[0]![0] as { tables?: { name: string }[] }).tables ?? []).some(table => table.name === storage);
        const at = this.#kernel.now();
        await this.#kernel.db.write([
            { rql: 'DELETE FROM cms_terms WHERE taxonomy = $name', params: { $name: name } },
            { rql: 'DELETE FROM cms_taxonomies WHERE name = $name', params: { $name: name } },
            ...(exists ? [{ rql: `DROP TABLE ${storage}` }, { rql: 'DELETE FROM cms_schema_state WHERE resource = $id', params: { $id: fields } }, nextGenerationStatement(at)] : []),
        ], { kind: 'cms.collections' });
        this.#kernel.definitions.termFields.delete(name);
        await this.#kernel.activation.ready({ force: true });
    }
}

export function freeSlug(base: string, taken: readonly string[]): string {
    const used = new Set(taken);
    if (!used.has(base)) return base;
    for (let suffix = 2; ; suffix++) if (!used.has(`${base}-${suffix}`)) return `${base}-${suffix}`;
}

function bound(rql: string, params: { readonly [key: string]: Value }): Statement {
    const used = Object.entries(params).filter(([name]) => new RegExp(`\\${name}(?![A-Za-z0-9_])`).test(rql));
    return used.length ? { rql, params: Object.fromEntries(used) } : { rql };
}

const NO_VALUES: { readonly [field: string]: unknown } = Object.freeze({});

function termOf(row: readonly Value[], meta: { readonly [field: string]: unknown }): TermShape {
    return Object.freeze({
        id: row[0] as string, taxonomy: row[1] as string, name: row[2] as string, slug: row[3] as string, description: row[4] as string,
        parent: row[5] as string | null, path: row[6] as string, depth: Number(row[7] as bigint), createdAt: Number(row[8] as bigint), updatedAt: Number(row[9] as bigint),
        icon: typeof row[10] === 'string' ? row[10] : '',
        meta,
    });
}

export function parseMeta(value: unknown): { readonly [field: string]: unknown } {
    if (typeof value !== 'string' || !value) return Object.freeze({});
    try {
        const parsed = JSON.parse(value) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.freeze(parsed as { [field: string]: unknown }) : Object.freeze({});
    } catch { return Object.freeze({}); }
}

function actorOf(principal: Principal): WriteActor {
    return { kind: principal.kind, id: principalId(principal) };
}

function checkIcon(icon: unknown): string {
    if (icon === undefined || icon === null || icon === '') return '';
    if (typeof icon !== 'string' || icon.length > 60 || !ICON.test(icon)) throw new CmsError('CMS_VALIDATION', 'Icons are Solar icon names, such as tag.', { fields: { icon: 'is not an icon name.' } });
    return icon;
}

function checkName(name: unknown): string {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) throw new CmsError('CMS_VALIDATION', 'Enter a name of at most 120 characters.', { fields: { name: 'is required.' } });
    return name.trim();
}

function checkSlug(slug: string): string {
    const value = slug.trim();
    if (!SLUG.test(value) || value.length > 120) throw new CmsError('CMS_VALIDATION', 'Slugs use lowercase letters, digits and single hyphens.', { fields: { slug: 'has an invalid format.' } });
    return value;
}

function checkDescription(description: unknown): string {
    if (description === undefined || description === null) return '';
    if (typeof description !== 'string' || description.length > 2000) throw new CmsError('CMS_VALIDATION', 'Descriptions can be at most 2000 characters.', { fields: { description: 'is too long.' } });
    return description.trim();
}
