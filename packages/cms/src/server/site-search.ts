import { defineAction } from '@cossackframework/core/hooks';
import { isLockedRecord } from './locked';
import { uuidv7 } from '@cossackframework/core/internal';
import type { Statement, Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { ANONYMOUS, hasPermission, ruleScope } from '../permissions';
import { isSearchSyntaxError, searchQuery, type SnippetPart } from '../search';
import type { CollectionDefinition } from '../collections';
import type { RecordShape } from '../records';
import type { Resource } from '../resource';
import { searchedAsText, searchTextPath } from './schema';
import type { HostKernel } from './kernel';

export const SITE_SEARCH = {
    collection: 'cms_search',
    index: 'cms_search__text',
    topic: 'search.rebuild',
    round: 200,
    batch: 100,
    /** The largest limit that `search::text` accepts. */
    hits: 10_000,
    /** Characters. `search::snippet` takes 40 to 1000. */
    snippet: 160,
} as const;

export interface SearchRebuildEvent {
    readonly eventId: string;
    readonly topic: 'search.rebuild';
    readonly at: number;
    readonly run: string;
    readonly only: string | null;
    readonly collection: string | null;
    readonly after: string | null;
    readonly step: number;
}

export const searchRebuild = defineAction<SearchRebuildEvent>('cms.search.rebuild', { version: 1, timeoutMs: 60_000 });

export interface SearchedCollection {
    readonly collection: CollectionDefinition;
    readonly resource: Resource;
}

export interface SiteSearchHit {
    readonly collection: string;
    readonly id: string;
    readonly score: number;
    readonly snippet: readonly SnippetPart[];
}

export interface SiteSearchPage {
    readonly hits: readonly SiteSearchHit[];
    readonly page: number;
    readonly next: boolean;
    readonly loose: boolean;
}

export interface SiteSearchOptions {
    readonly locale?: string;
    readonly collections?: readonly string[];
    readonly page?: number;
    readonly perPage?: number;
    readonly signal?: AbortSignal;
}

const WRITE = { kind: 'cms.search', retryConflicts: 5 } as const;

export class SiteSearch {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    collections(): SearchedCollection[] {
        const found: SearchedCollection[] = [];
        for (const collection of this.#kernel.host.collections.all()) {
            if (collection.path === null || collection.path === undefined) continue;
            const resource = this.#kernel.definitions.resourceById(`cms/${collection.name}`);
            if (!Object.values(resource.fields).some(field => field.search) || ruleScope(resource.access.read, ANONYMOUS) === 'deny') continue;
            found.push({ collection, resource });
        }
        return found.sort((a, b) => a.collection.name < b.collection.name ? -1 : a.collection.name > b.collection.name ? 1 : 0);
    }

    signature(name: string): string | null {
        const searched = this.collections().find(entry => entry.collection.name === name);
        if (!searched) return null;
        const fields = Object.entries(searched.resource.fields).filter(([, declaration]) => declaration.search).map(([field, declaration]) => [field, searchedAsText(declaration), declaration.access?.read ?? null]);
        return JSON.stringify({ path: searched.collection.path, publishable: searched.collection.publishable !== false, read: searched.resource.access.read, fields, title: Boolean(searched.resource.fields.title), locale: Boolean(searched.resource.fields.locale) });
    }

    statements(resource: Resource, key: string, op: string, readable: RecordShape | null): Statement[] {
        const searched = this.#searched(resource);
        if (!searched) return [];
        const guard = 'EXISTS (SELECT 1 FROM cms_audit WHERE id = $sOp)';
        if (readable && this.#visible(searched, readable)) {
            return [this.#upsert(searched, `d.id = type::record('${resource.storage}', $sKey) AND ${guard}`, { $sKey: key, $sOp: op })];
        }
        return [{ rql: `DELETE FROM ${SITE_SEARCH.collection} WHERE id = type::record('${SITE_SEARCH.collection}', $sId) AND ${guard}`, params: { $sId: `${searched.collection.name}:${key}`, $sOp: op } }];
    }

    async rebuild(options: { only?: string; signal?: AbortSignal } = {}): Promise<void> {
        const run = uuidv7();
        const at = this.#kernel.now();
        const event: SearchRebuildEvent = { eventId: `search:${run}:0`, topic: 'search.rebuild', at, run, only: options.only ?? null, collection: null, after: null, step: 0 };
        await this.#kernel.host.outbox.enqueue(SITE_SEARCH.topic, event, options.signal ? { signal: options.signal } : {});
        this.#kernel.host.outbox.written();
    }

    async step(event: SearchRebuildEvent, options: { signal?: AbortSignal } = {}): Promise<void> {
        const call = options.signal ? { signal: options.signal } : {};
        const searched = this.collections().filter(entry => event.only === null || entry.collection.name === event.only);
        if (event.collection === null && event.after === null) {
            await this.#kernel.db.write([event.only === null
                ? { rql: `DELETE FROM ${SITE_SEARCH.collection}` }
                : { rql: `DELETE FROM ${SITE_SEARCH.collection} WHERE collection = $collection`, params: { $collection: event.only } }], { ...call, ...WRITE });
        }
        let position = event.collection === null ? 0 : searched.findIndex(entry => entry.collection.name >= event.collection!);
        let after = position >= 0 && searched[position]?.collection.name === event.collection ? event.after : null;
        let budget: number = SITE_SEARCH.round;
        while (position >= 0 && position < searched.length && budget > 0) {
            const entry = searched[position]!;
            const storage = entry.resource.storage;
            const size = Math.min(budget, SITE_SEARCH.batch);
            const page = await this.#kernel.db.read([{
                rql: `SELECT record::id(id) FROM ${storage}${after === null ? '' : ` WHERE id > type::record('${storage}', $after)`} ORDER BY id LIMIT ${size}`,
                params: after === null ? {} : { $after: after },
            }], call);
            const ids = page.results[0]!.rows.map(row => row[0] as string);
            if (ids.length) {
                const visible = this.#visibleRql(entry);
                await this.#kernel.db.write([this.#upsert(entry, [`d.id >= type::record('${storage}', $from)`, `d.id <= type::record('${storage}', $to)`, ...visible.rql].join(' AND '), { ...visible.params, $from: ids[0]!, $to: ids.at(-1)! })], { ...call, ...WRITE });
                budget -= ids.length;
                after = ids.at(-1)!;
            }
            if (ids.length < size) {
                position++;
                after = null;
            }
        }
        if (position < 0 || position >= searched.length) return;
        const next: SearchRebuildEvent = { ...event, eventId: `search:${event.run}:${event.step + 1}`, at: this.#kernel.now(), collection: searched[position]!.collection.name, after, step: event.step + 1 };
        await this.#kernel.host.outbox.enqueue(SITE_SEARCH.topic, next, { ...call, ignoreDuplicate: true });
    }

    async status(options: { signal?: AbortSignal } = {}): Promise<{ entries: number; rebuilding: boolean }> {
        const result = await this.#kernel.db.read([
            { rql: `SELECT count(*) FROM ${SITE_SEARCH.collection}` },
            { rql: 'SELECT count(*) FROM cms_outbox WHERE topic = $topic AND delivered_at IS NULL', params: { $topic: SITE_SEARCH.topic } },
        ], options.signal ? { signal: options.signal } : {});
        return { entries: Number(result.results[0]!.rows[0]![0] as bigint), rebuilding: Number(result.results[1]!.rows[0]![0] as bigint) > 0 };
    }

    async query(text: string, options: SiteSearchOptions = {}): Promise<SiteSearchPage> {
        const page = options.page ?? 1;
        const perPage = options.perPage ?? 10;
        if (!Number.isInteger(perPage) || perPage < 1 || perPage > 50) throw new CmsError('CMS_VALIDATION', 'perPage must be 1..50.');
        if (!Number.isInteger(page) || page < 1) throw new CmsError('CMS_VALIDATION', 'page must be a positive integer.');
        const parsed = searchQuery(text);
        const empty: SiteSearchPage = { hits: [], page, next: false, loose: false };
        const offset = (page - 1) * perPage;
        if (!parsed || offset + perPage > SITE_SEARCH.hits) return empty;
        const shown = this.collections().map(entry => entry.collection.name);
        const wanted = options.collections ? shown.filter(name => options.collections!.includes(name)) : shown;
        if (!wanted.length) return empty;
        const params: { [key: string]: Value } = {};
        const conditions = [`s.collection IN (${wanted.map((name, index) => { params[`$c${index}`] = name; return `$c${index}`; }).join(', ')})`];
        if (options.locale !== undefined) {
            conditions.push('s.locale = $locale');
            params.$locale = options.locale;
        }
        const filtered = options.locale !== undefined || wanted.length < shown.length;
        const run = async (query: string, from = offset, size = perPage + 1) => {
            // A snippet beside ORDER BY would be cut for every hit, so pick the page first.
            const onPage = `SELECT h.id, h.score FROM search::text('${SITE_SEARCH.index}', $query, $limit) h JOIN ${SITE_SEARCH.collection} s ON s.id = h.id WHERE ${conditions.join(' AND ')} ORDER BY h.score DESC, h.id LIMIT ${size}${from ? ` OFFSET ${from}` : ''}`;
            const result = await this.#kernel.db.read([{
                rql: `SELECT s.collection, s.entry, search::snippet('${SITE_SEARCH.index}', s.text, $query, ${SITE_SEARCH.snippet}), p.score FROM (${onPage}) p JOIN ${SITE_SEARCH.collection} s ON s.id = p.id ORDER BY p.score DESC, p.id`,
                params: { ...params, $query: query, $limit: Math.min((from + size) * (filtered ? 4 : 1), SITE_SEARCH.hits) },
            }], { ...(options.signal ? { signal: options.signal } : {}), workLimits: this.#kernel.readLimits }).catch(error => {
                if (isSearchSyntaxError(error)) throw new CmsError('CMS_VALIDATION', 'That search could not be read.');
                throw error;
            });
            return result.results[0]!.rows;
        };
        let rows = await run(parsed.all);
        let loose = false;
        if (!rows.length && parsed.any && (page === 1 || !(await run(parsed.all, 0, 1)).length)) {
            rows = await run(parsed.any);
            loose = rows.length > 0;
        }
        const hits = rows.slice(0, perPage).map(([collection, id, snippet, score]) => ({
            collection: collection as string, id: id as string, score: Number(score), snippet: snippetOf(snippet),
        }));
        return { hits, page, next: rows.length > perPage, loose };
    }

    #searched(resource: Resource): SearchedCollection | undefined {
        if (!resource.id.startsWith('cms/')) return undefined;
        return this.collections().find(entry => entry.resource.id === resource.id);
    }

    #visible(searched: SearchedCollection, record: RecordShape): boolean {
        if (searched.collection.publishable !== false && record.status !== 'published') return false;
        return !isLockedRecord(record);
    }

    #visibleRql(searched: SearchedCollection): { rql: string[]; params: { [key: string]: Value } } {
        const fields = searched.resource.fields;
        const rql: string[] = [];
        const params: { [key: string]: Value } = {};
        if (searched.collection.publishable !== false) rql.push(`d.status = 'published'`);
        if (fields.password) rql.push(`(d.password IS NULL OR d.password = '')`);
        if (fields.membersOnly) rql.push('NOT coalesce(d."membersOnly", false)');
        const scope = ruleScope(searched.resource.access.read, ANONYMOUS);
        if (scope !== 'allow' && scope !== 'deny') {
            const rules = scope.where.map((rule, ruleIndex) => Object.entries(rule).map(([name, value], index) => {
                params[`$v${ruleIndex}_${index}`] = value as Value;
                return `d."${name}" = $v${ruleIndex}_${index}`;
            }).join(' AND '));
            rql.push(rules.length ? `(${rules.map(rule => `(${rule})`).join(' OR ')})` : 'false');
        }
        return { rql, params };
    }

    #upsert(searched: SearchedCollection, where: string, params: { [key: string]: Value }): Statement {
        const fields = searched.resource.fields;
        const parts = Object.entries(fields)
            .filter(([name, declaration]) => declaration.search && name !== 'title' && (!declaration.access?.read || hasPermission(ANONYMOUS, declaration.access.read)))
            .map(([name, declaration]) => `d."${searchedAsText(declaration) ? searchTextPath(name) : name}"`);
        const text = parts.length ? `concat_ws(char(10), ${parts.join(', ')})` : `''`;
        const title = fields.title && (!fields.title.access?.read || hasPermission(ANONYMOUS, fields.title.access.read)) ? 'd.title' : 'NULL';
        const locale = fields.locale ? 'd.locale' : 'NULL';
        const at = fields.publishedAt ? 'd."publishedAt"' : 'NULL';
        return {
            rql: `INSERT OR REPLACE INTO ${SITE_SEARCH.collection} (id, collection, entry, locale, title, text, at) SELECT type::record('${SITE_SEARCH.collection}', $sCollection || ':' || record::id(d.id)), $sCollection, record::id(d.id), ${locale}, ${title}, ${text}, ${at} FROM ${searched.resource.storage} d WHERE ${where}`,
            params: { ...params, $sCollection: searched.collection.name },
        };
    }
}

function snippetOf(value: unknown): SnippetPart[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap(part => part !== null && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' && (part as { text: string }).text !== ''
        ? [{ text: (part as { text: string }).text, match: (part as { match?: unknown }).match === true }] : []);
}
