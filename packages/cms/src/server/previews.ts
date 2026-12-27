import type { RomeDB } from '@cossackframework/romedb';
import { sha256Hex, randomToken } from './tokens';
import type { HostKernel } from './kernel';
import { type Principal, principalId, systemPrincipal } from '../permissions';
import type { Resource } from '../resource';
import type { RecordShape } from '../records';
import { CmsError } from '../errors';

const WRITE = { kind: 'cms.previews', retryConflicts: 5 } as const;
const TOKEN = /^[A-Za-z0-9_-]{40,64}$/;

export interface PreviewLink {
    readonly token: string;
    readonly expiresAt: number;
}

export class CmsPreviews {
    readonly #kernel: HostKernel;
    readonly #db: RomeDB;
    readonly #now: () => number;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
        this.#db = kernel.db;
        this.#now = kernel.now;
    }

    async create(resource: string, recordId: string, principal: Principal, ttlMs = 7 * 24 * 60 * 60 * 1000): Promise<PreviewLink> {
        await editableRecord(this.#kernel, resource, recordId, principal);
        const token = randomToken(32);
        const now = this.#now();
        await this.#db.write([{
            rql: 'INSERT INTO cms_preview_tokens (id, resource, record_id, created_by, created_at, expires_at) VALUES ($id, $resource, $record, $by, $now, $expires)',
            params: { $id: await sha256Hex(token), $resource: resource, $record: recordId, $by: principalId(principal), $now: now, $expires: now + ttlMs },
        }], WRITE);
        return { token, expiresAt: now + ttlMs };
    }

    async open(token: string): Promise<{ resource: Resource; record: RecordShape } | null> {
        const link = await this.verify(token);
        const { definitions } = this.#kernel;
        if (!link || !definitions.resources.has(link.resource)) return null;
        const record = await definitions.repository(link.resource).get(link.recordId, { principal: systemPrincipal('preview') });
        return record ? { resource: definitions.resourceById(link.resource), record } : null;
    }

    async verify(token: string): Promise<{ resource: string; recordId: string; expiresAt: number } | null> {
        if (typeof token !== 'string' || !TOKEN.test(token)) return null;
        const result = await this.#db.read([{ rql: 'SELECT resource, record_id, expires_at FROM cms_preview_tokens WHERE id = $id', params: { $id: await sha256Hex(token) } }]);
        const row = result.results[0]!.rows[0];
        if (!row || Number(row[2] as bigint) <= this.#now()) return null;
        return { resource: row[0] as string, recordId: row[1] as string, expiresAt: Number(row[2] as bigint) };
    }

    async count(resource: string, recordId: string): Promise<number> {
        const result = await this.#db.read([{ rql: 'SELECT count(*) FROM cms_preview_tokens WHERE resource = $resource AND record_id = $record AND expires_at > $now',
            params: { $resource: resource, $record: recordId, $now: this.#now() } }]);
        return Number(result.results[0]!.rows[0]![0] as bigint);
    }

    async revoke(resource: string, recordId: string, principal: Principal): Promise<void> {
        await editableRecord(this.#kernel, resource, recordId, principal);
        await this.#db.write([{ rql: 'DELETE FROM cms_preview_tokens WHERE resource = $resource AND record_id = $record', params: { $resource: resource, $record: recordId } }], WRITE);
    }

    async purgeExpired(): Promise<void> {
        const expired = await this.#db.read([{ rql: 'SELECT 1 FROM cms_preview_tokens WHERE expires_at <= $now LIMIT 1', params: { $now: this.#now() } }]);
        if (!expired.results[0]!.rows.length) return;
        await this.#db.write([{ rql: 'DELETE FROM cms_preview_tokens WHERE id IN (SELECT id FROM cms_preview_tokens WHERE expires_at <= $now LIMIT 500)', params: { $now: this.#now() } }], WRITE);
    }
}

export async function editableRecord(kernel: HostKernel, resourceId: string, id: string, principal: Principal): Promise<RecordShape> {
    const repository = kernel.definitions.repository(resourceId);
    const record = await repository.get(id, { principal });
    if (!record) throw new CmsError('CMS_NOT_FOUND', 'Record not found.');
    if (!await repository.canUpdate(record, { principal })) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to edit this entry.');
    return record;
}
