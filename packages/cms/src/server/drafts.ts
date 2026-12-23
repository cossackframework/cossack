import { statementBytes, type RomeDB, type Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';

const WRITE = { kind: 'cms.drafts', retryConflicts: 5 } as const;
const KEY = /^[A-Za-z0-9_-]{1,80}$/;

const SAVE_OVERHEAD = 6144;

/** An upper estimate. Typed nested values weigh about three times their JSON. */
export function saveBytes(values: unknown, shared: readonly string[] = []): number {
    const json = JSON.stringify(values ?? {});
    let bytes = typedBytes(values, json) + 3 * requestBytes(json) + SAVE_OVERHEAD;
    if (shared.length && values && typeof values === 'object' && !Array.isArray(values)) {
        const subset = Object.fromEntries(shared.filter(name => Object.hasOwn(values, name)).map(name => [name, (values as Record<string, unknown>)[name]]));
        if (Object.keys(subset).length) {
            const subsetJson = JSON.stringify(subset);
            bytes += typedBytes(subset, subsetJson) + requestBytes(subsetJson);
        }
    }
    return bytes;
}

function typedBytes(values: unknown, json: string): number {
    try { return statementBytes([{ rql: '', params: { $values: values as Value } }]); } catch { return 4 * encoder.encode(json).length; }
}

export async function checkDraftSize(db: RomeDB, json: string, what: string, shared: readonly string[] = []): Promise<void> {
    const limit = await db.maxRequestBytes();
    if ((shared.length ? 12 : 8) * requestBytes(json) + SAVE_OVERHEAD <= limit) return;
    if (saveBytes(JSON.parse(json) as unknown, shared) > limit) throw new CmsError('CMS_LIMIT', `The ${what} is too large: an entry this size could not be saved. Shorten it, or split it into several entries.`);
}

const encoder = new TextEncoder();

export function requestBytes(value: string): number {
    return encoder.encode(JSON.stringify(value)).length;
}
export const EDITING_WINDOW = 90_000;

export interface Draft {
    readonly baseRev: number;
    readonly values: Record<string, unknown>;
    readonly versions: Record<string, number>;
    readonly editors: readonly string[];
    readonly at: number;
}

export interface DraftInput {
    readonly baseRev: number;
    readonly values: Record<string, unknown>;
    readonly versions: Record<string, number>;
    readonly editors: readonly string[];
}

export type SharedFieldsOf = (resource: string) => readonly string[];

export class CmsDrafts {
    readonly #db: RomeDB;
    readonly #now: () => number;
    readonly #shared: SharedFieldsOf;

    constructor(db: RomeDB, options: { now?: () => number; sharedFields?: SharedFieldsOf } = {}) {
        this.#db = db;
        this.#now = options.now ?? Date.now;
        this.#shared = options.sharedFields ?? (() => []);
    }

    async save(resource: string, recordId: string, draft: DraftInput): Promise<number> {
        check(recordId);
        if (!Number.isSafeInteger(draft.baseRev) || draft.baseRev < 0) throw new CmsError('CMS_VALIDATION', 'baseRev must be a nonnegative integer.');
        const data = JSON.stringify(draft.values ?? {});
        await checkDraftSize(this.#db, data, 'draft', this.#shared(resource));
        const at = this.#now();
        await this.#db.write([{
            rql: `INSERT INTO cms_drafts (id, resource, record_id, base_rev, data, logs, editors, editors_at, at) VALUES ($id, $resource, $record, $rev, $data, $logs, $editors, $at, $at)
                ON CONFLICT (id) DO UPDATE SET base_rev = excluded.base_rev, data = excluded.data, logs = excluded.logs, editors = excluded.editors, editors_at = excluded.editors_at, at = excluded.at`,
            params: { $id: key(resource, recordId), $resource: resource, $record: recordId, $rev: draft.baseRev, $data: data, $logs: JSON.stringify(draft.versions ?? {}), $editors: JSON.stringify(editorList(draft.editors)), $at: at },
        }], WRITE);
        return at;
    }

    async get(resource: string, recordId: string): Promise<Draft | null> {
        check(recordId);
        const result = await this.#db.read([{ rql: 'SELECT base_rev, data, logs, editors, at FROM cms_drafts WHERE id = $id', params: { $id: key(resource, recordId) } }]);
        const row = result.results[0]!.rows[0];
        if (!row) return null;
        try {
            const values = JSON.parse(row[1] as string) as unknown;
            const versions = JSON.parse(row[2] as string) as unknown;
            return {
                baseRev: Number(row[0] as bigint), at: Number(row[4] as bigint),
                values: values && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, unknown> : {},
                versions: versions && typeof versions === 'object' && !Array.isArray(versions) ? versions as Record<string, number> : {},
                editors: editorList(JSON.parse(row[3] as string)),
            };
        } catch { return null; }
    }

    async editing(resource: string, recordId: string, editors: readonly string[]): Promise<void> {
        check(recordId);
        const at = this.#now();
        await this.#db.write([{
            rql: `INSERT INTO cms_drafts (id, resource, record_id, base_rev, data, logs, editors, editors_at, at) VALUES ($id, $resource, $record, 0, '{}', '{}', $editors, $at, 0)
                ON CONFLICT (id) DO UPDATE SET editors = excluded.editors, editors_at = excluded.editors_at`,
            params: { $id: key(resource, recordId), $resource: resource, $record: recordId, $editors: JSON.stringify(editorList(editors)), $at: at },
        }], WRITE);
    }

    async editors(resource: string, recordIds: readonly string[], window = EDITING_WINDOW): Promise<Map<string, string[]>> {
        const wanted = new Set(recordIds);
        const found = new Map<string, string[]>();
        if (!wanted.size) return found;
        const result = await this.#db.read([{ rql: 'SELECT record_id, editors FROM cms_drafts WHERE resource = $resource AND editors_at > $since LIMIT 1000', params: { $resource: resource, $since: this.#now() - window } }]);
        for (const row of result.results[0]!.rows) {
            const id = row[0] as string;
            if (!wanted.has(id)) continue;
            try { const editors = editorList(JSON.parse(row[1] as string)); if (editors.length) found.set(id, editors); } catch { }
        }
        return found;
    }

    async discard(resource: string, recordId: string): Promise<void> {
        check(recordId);
        await this.#db.write([{ rql: 'DELETE FROM cms_drafts WHERE id = $id', params: { $id: key(resource, recordId) } }], WRITE);
    }

    async purge(olderThanMs = 30 * 24 * 60 * 60 * 1000): Promise<void> {
        const before = this.#now() - olderThanMs;
        const old = await this.#db.read([{ rql: 'SELECT 1 FROM cms_drafts WHERE at <= $before AND editors_at <= $before LIMIT 1', params: { $before: before } }]);
        if (!old.results[0]!.rows.length) return;
        await this.#db.write([{ rql: 'DELETE FROM cms_drafts WHERE id IN (SELECT id FROM cms_drafts WHERE at <= $before AND editors_at <= $before LIMIT 500)', params: { $before: before } }], WRITE);
    }
}

function key(resource: string, recordId: string): string {
    return `${resource}:${recordId}`;
}

function check(recordId: string): void {
    if (!KEY.test(recordId)) throw new CmsError('CMS_VALIDATION', 'Invalid entry.');
}

function editorList(value: unknown): string[] {
    return Array.isArray(value) ? [...new Set(value.filter((entry): entry is string => typeof entry === 'string' && KEY.test(entry)))].slice(0, 100) : [];
}
