import type { RomeDB } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { checkDraftSize } from './drafts';
import type { HostKernel } from './kernel';
import { type Principal, evaluateRule } from '../permissions';
import { editableRecord } from './previews';

const WRITE = { kind: 'cms.autosaves', retryConflicts: 5 } as const;
const KEY = /^[A-Za-z0-9_-]{1,80}$/;

export interface Autosave {
    readonly data: unknown;
    readonly at: number;
}

export class CmsAutosaves {
    readonly #kernel: HostKernel;
    readonly #db: RomeDB;
    readonly #now: () => number;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
        this.#db = kernel.db;
        this.#now = kernel.now;
    }

    async save(resource: string, recordId: string, principal: Principal, data: unknown): Promise<number> {
        const userId = await autosaver(this.#kernel, resource, recordId, principal);
        check(recordId, userId);
        const json = JSON.stringify(data ?? null);
        await checkDraftSize(this.#db, json, 'autosave', this.#kernel.definitions.sharedFields(resource));
        const at = this.#now();
        await this.#db.write([{
            rql: `INSERT INTO cms_autosaves (id, resource, record_id, user_id, data, at) VALUES ($id, $resource, $record, $user, $data, $at)
                ON CONFLICT (id) DO UPDATE SET data = excluded.data, at = excluded.at`,
            params: { $id: key(resource, recordId, userId), $resource: resource, $record: recordId, $user: userId, $data: json, $at: at },
        }], WRITE);
        return at;
    }

    async latest(resource: string, recordId: string, principal: Principal): Promise<Autosave | null> {
        if (principal.kind !== 'user') return null;
        const userId = principal.id;
        check(recordId, userId);
        const result = await this.#db.read([{ rql: 'SELECT data, at FROM cms_autosaves WHERE id = $id', params: { $id: key(resource, recordId, userId) } }]);
        const row = result.results[0]!.rows[0];
        if (!row) return null;
        try { return { data: JSON.parse(row[0] as string), at: Number(row[1] as bigint) }; } catch { return null; }
    }

    async discard(resource: string, recordId: string, principal: Principal): Promise<void> {
        if (principal.kind !== 'user') return;
        const userId = principal.id;
        check(recordId, userId);
        await this.#db.write([{ rql: 'DELETE FROM cms_autosaves WHERE id = $id', params: { $id: key(resource, recordId, userId) } }], WRITE);
    }

    async purge(olderThanMs = 30 * 24 * 60 * 60 * 1000): Promise<void> {
        const old = await this.#db.read([{ rql: 'SELECT 1 FROM cms_autosaves WHERE at <= $before LIMIT 1', params: { $before: this.#now() - olderThanMs } }]);
        if (!old.results[0]!.rows.length) return;
        await this.#db.write([{ rql: 'DELETE FROM cms_autosaves WHERE id IN (SELECT id FROM cms_autosaves WHERE at <= $before LIMIT 500)', params: { $before: this.#now() - olderThanMs } }], WRITE);
    }
}

function key(resource: string, recordId: string, userId: string): string {
    return `${resource}:${recordId}:${userId}`;
}

function check(recordId: string, userId: string): void {
    if (!KEY.test(recordId) || !KEY.test(userId)) throw new CmsError('CMS_VALIDATION', 'Invalid entry or user.');
}

async function autosaver(kernel: HostKernel, resourceId: string, id: string, principal: Principal): Promise<string> {
    if (principal.kind !== 'user') throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to save drafts.');
    if (id === 'new') {
        if (evaluateRule(kernel.definitions.resourceById(resourceId).access.create, principal) === 'deny') throw new CmsError('CMS_FORBIDDEN', `Not allowed to create ${resourceId}.`);
    } else await editableRecord(kernel, resourceId, id, principal);
    return principal.id;
}
