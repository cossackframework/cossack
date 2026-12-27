import type { RomeDB, Statement, Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { containsPattern, inList } from './users';
import { checkComment, COMMENT_STATUSES, type CommentRow, type CommentShape, type CommentStatus } from '../comments';
import { defineAction } from '@cossackframework/core/hooks';
import { readPaged, requestBatches } from './budget';
import type { HostKernel } from './kernel';
import type { SiteSettings } from '../settings';
import type { CollectionDefinition } from '../collections';
import type { RecordShape } from '../records';
import { type Principal, ANONYMOUS, hasPermission, PERMISSIONS, principalId } from '../permissions';
import { sha256Hex } from './tokens';
import { commentBeforeSave, type WriteActor } from '../hooks';
import { uuidv7 } from '@cossackframework/core/internal';

export interface CollectionDeletedEvent {
    readonly eventId: string;
    readonly topic: 'collection.deleted';
    readonly at: number;
    readonly resource: string;
}

export const collectionDeleted = defineAction<CollectionDeletedEvent>('cms.collection.deleted', { version: 1, timeoutMs: 60_000 });

export function collectionDeletedStatement(resource: string, eventId: string, at: number): Statement {
    const event: CollectionDeletedEvent = { eventId, topic: 'collection.deleted', at, resource };
    return {
        rql: 'INSERT INTO cms_outbox (id, topic, payload, created_at, available_at, attempts, lease_until) VALUES ($eventId, $topic, $payload, $at, $at, 0, 0)',
        params: { $eventId: eventId, $topic: event.topic, $payload: JSON.stringify(event), $at: at },
    };
}

export interface CommentImport {
    readonly key?: string;
    /** The `key` of another comment in this call, or the ID of a comment on the same entry. */
    readonly parent?: string | null;
    readonly authorName?: string;
    readonly authorEmail?: string;
    readonly authorUrl?: string;
    readonly content: string;
    readonly status: CommentStatus;
    readonly createdAt: number;
}

export interface CommentListOptions {
    readonly status?: CommentStatus;
    readonly resource?: string;
    readonly recordId?: string;
    readonly search?: string;
    readonly offset?: number;
    readonly limit?: number;
}

const WRITE = { kind: 'cms.comments', retryConflicts: 5 } as const;
const COLUMNS = 'id, resource, record_id, parent_id, user_id, author_name, author_email, author_url, content, status, created_at, updated_at';
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export class CmsComments {
    readonly #kernel: HostKernel;
    readonly #db: RomeDB;
    readonly #now: () => number;
    readonly #changed: ((entries: readonly { resource: string; recordId: string }[]) => void | Promise<void>) | undefined;

    constructor(kernel: HostKernel, options: { changed?: (entries: readonly { resource: string; recordId: string }[]) => void | Promise<void> } = {}) {
        this.#kernel = kernel;
        this.#db = kernel.db;
        this.#now = kernel.now;
        this.#changed = options.changed;
    }

    async get(id: string): Promise<CommentShape | null> {
        if (!ID.test(id)) return null;
        const result = await this.#db.read([{ rql: `SELECT ${COLUMNS} FROM cms_comments WHERE id = $id`, params: { $id: id } }]);
        const row = result.results[0]!.rows[0];
        return row ? commentOf(row) : null;
    }

    async list(options: CommentListOptions = {}): Promise<{ items: CommentShape[]; total: number }> {
        const { where, params } = conditions(options);
        const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
        const offset = Math.max(options.offset ?? 0, 0);
        if (offset > 10_000) throw new CmsError('CMS_VALIDATION', 'The list reaches the first 10,000 rows. Filter it.');
        const counted = await this.#db.read([{ rql: `SELECT count(*) FROM cms_comments${where}`, ...(Object.keys(params).length ? { params } : {}) }]);
        const rows = await readPaged(this.#db, (size, at) => ({
            rql: `SELECT ${COLUMNS} FROM cms_comments${where} ORDER BY created_at DESC, id DESC LIMIT $limit OFFSET $offset`, params: { ...params, $limit: size, $offset: at },
        }), limit, offset, { afterSequence: counted.sequence });
        return { items: rows.map(commentOf), total: Number(counted.results[0]!.rows[0]![0] as bigint) };
    }

    async counts(): Promise<{ [K in CommentStatus]: number }> {
        const result = await this.#db.read(COMMENT_STATUSES.map(status => ({ rql: 'SELECT count(*) FROM cms_comments WHERE status = $status', params: { $status: status } })));
        return Object.fromEntries(COMMENT_STATUSES.map((status, index) => [status, Number(result.results[index]!.rows[0]![0] as bigint)])) as { [K in CommentStatus]: number };
    }

    async forEntry(resource: string, recordId: string, status: CommentStatus = 'approved'): Promise<CommentShape[]> {
        const rows = await readPaged(this.#db, (limit, offset) => ({
            rql: `SELECT ${COLUMNS} FROM cms_comments WHERE resource = $resource AND record_id = $record AND status = $status ORDER BY created_at, id LIMIT $limit OFFSET $offset`,
            params: { $resource: resource, $record: recordId, $status: status, $limit: limit, $offset: offset },
        }), 500, 0);
        return rows.map(commentOf);
    }

    async approvedCounts(resource: string, recordIds: readonly string[]): Promise<Map<string, number>> {
        const ids = [...new Set(recordIds.filter(id => ID.test(id)))].slice(0, 100);
        if (!ids.length) return new Map();
        const list = inList('r', ids);
        const result = await this.#db.read([{
            rql: `SELECT record_id, count(*) FROM cms_comments WHERE resource = $resource AND status = 'approved' AND record_id IN ${list.rql} GROUP BY record_id`,
            params: { $resource: resource, ...list.params },
        }]);
        return new Map(result.results[0]!.rows.map(([id, count]) => [id as string, Number(count as bigint)]));
    }

    async hasApproved(email: string): Promise<boolean> {
        if (!email) return false;
        const result = await this.#db.read([{ rql: "SELECT 1 FROM cms_comments WHERE author_email = $email AND status = 'approved' LIMIT 1", params: { $email: email.toLowerCase() } }]);
        return result.results[0]!.rows.length > 0;
    }

    /** `guard` is an SQL condition. The insert happens only while it holds. */
    insert(row: Omit<CommentRow, 'createdAt' | 'updatedAt'> & { readonly createdAt?: number }, guard?: { readonly rql: string; readonly params: { readonly [key: string]: Value } }): Statement {
        const now = this.#now();
        const values = '$id, $resource, $record, $parent, $user, $name, $email, $url, $content, $status, $ip, $agent, $at, $now';
        return {
            rql: `INSERT INTO cms_comments (id, resource, record_id, parent_id, user_id, author_name, author_email, author_url, content, status, ip_hash, user_agent, created_at, updated_at)
                ${guard ? `SELECT ${values} WHERE ${guard.rql}` : `VALUES (${values})`}`,
            params: {
                ...guard?.params,
                $id: row.id, $resource: row.resource, $record: row.recordId, $parent: row.parentId, $user: row.userId, $name: row.authorName, $email: row.authorEmail.toLowerCase(),
                $url: row.authorUrl, $content: row.content, $status: row.status, $ip: row.ipHash, $agent: row.userAgent, $at: row.createdAt ?? now, $now: now,
            },
        };
    }

    async create(row: Omit<CommentRow, 'createdAt' | 'updatedAt'>, guard?: { readonly rql: string; readonly params: { readonly [key: string]: Value } }): Promise<CommentShape> {
        const result = await this.#db.write([this.insert(row, guard)], WRITE);
        if (result.results[0]!.affected === 0n) throw new CmsError('CMS_NOT_FOUND', 'The entry is gone.');
        if (row.status === 'approved') await this.#changed?.([{ resource: row.resource, recordId: row.recordId }]);
        return (await this.get(row.id))!;
    }

    async setStatus(ids: readonly string[], status: CommentStatus): Promise<number> {
        if (!COMMENT_STATUSES.includes(status)) throw new CmsError('CMS_VALIDATION', 'Unknown comment status.');
        const wanted = [...new Set(ids.filter(id => ID.test(id)))].slice(0, 100);
        if (!wanted.length) return 0;
        const list = inList('c', wanted);
        const entries = this.#changed ? await this.#entriesOf(list) : [];
        const result = await this.#db.write([{ rql: `UPDATE cms_comments SET status = $status, updated_at = $now WHERE id IN ${list.rql}`, params: { $status: status, $now: this.#now(), ...list.params } }], WRITE);
        if (entries.length) await this.#changed?.(entries);
        return Number(result.results[0]!.affected);
    }

    async update(id: string, input: { content?: string; authorName?: string; authorEmail?: string; authorUrl?: string }): Promise<CommentShape> {
        const current = await this.get(id);
        if (!current) throw new CmsError('CMS_NOT_FOUND', 'Comment not found.');
        const next = checkComment({
            content: input.content ?? current.content, authorName: input.authorName ?? current.authorName,
            authorEmail: input.authorEmail ?? current.authorEmail, authorUrl: input.authorUrl ?? current.authorUrl,
        }, false);
        await this.#db.write([{
            rql: 'UPDATE cms_comments SET content = $content, author_name = $name, author_email = $email, author_url = $url, updated_at = $now WHERE id = $id',
            params: { $content: next.content, $name: next.authorName, $email: next.authorEmail.toLowerCase(), $url: next.authorUrl, $now: this.#now(), $id: id },
        }], WRITE);
        if (current.status === 'approved') await this.#changed?.([{ resource: current.resource, recordId: current.recordId }]);
        return (await this.get(id))!;
    }

    /** Replies move up to the nearest parent that stays. */
    async delete(ids: readonly string[]): Promise<void> {
        const comments = (await Promise.all([...new Set(ids)].slice(0, 100).map(id => this.get(id)))).filter((comment): comment is CommentShape => comment !== null);
        if (!comments.length) return;
        const deleting = new Map(comments.map(comment => [comment.id, comment]));
        const keptParent = (comment: CommentShape): string | null => {
            let parent = comment.parentId;
            for (let depth = 0; parent && deleting.has(parent) && depth <= deleting.size; depth++) parent = deleting.get(parent)!.parentId;
            return parent && deleting.has(parent) ? null : parent;
        };
        const statements: Statement[] = [];
        for (const comment of comments) {
            statements.push({ rql: 'UPDATE cms_comments SET parent_id = $parent WHERE parent_id = $id', params: { $parent: keptParent(comment), $id: comment.id } });
            statements.push({ rql: 'DELETE FROM cms_comments WHERE id = $id', params: { $id: comment.id } });
        }
        for (const batch of await requestBatches(this.#db, statements, { group: 2 })) await this.#db.write(batch, WRITE);
        await this.#changed?.(comments.filter(comment => comment.status === 'approved').map(comment => ({ resource: comment.resource, recordId: comment.recordId })));
    }

    async #entriesOf(list: { rql: string; params: { [name: string]: Value } }): Promise<{ resource: string; recordId: string }[]> {
        const result = await this.#db.read([{ rql: `SELECT DISTINCT resource, record_id FROM cms_comments WHERE id IN ${list.rql}`, params: list.params }]);
        return result.results[0]!.rows.map(([resource, recordId]) => ({ resource: resource as string, recordId: recordId as string }));
    }

    /** An entry created again with the same ID keeps its later comments. */
    async deleteForEntry(resource: string, recordId: string, before: number): Promise<void> {
        await this.#deleteWhere('resource = $resource AND record_id = $record AND created_at <= $before', { $resource: resource, $record: recordId, $before: before });
    }

    async deleteForResource(resource: string, before: number): Promise<void> {
        await this.#deleteWhere('resource = $resource AND created_at <= $before', { $resource: resource, $before: before });
    }

    async #deleteWhere(where: string, params: { [key: string]: Value }): Promise<void> {
        for (;;) {
            const result = await this.#db.write([{ rql: `DELETE FROM cms_comments WHERE id IN (SELECT id FROM cms_comments WHERE ${where} LIMIT ${DELETE_BATCH})`, params }], WRITE);
            if (Number(result.results[0]!.affected) < DELETE_BATCH) return;
        }
    }

    enabled(settings: SiteSettings): boolean {
        return settings['discussion.enabled'] !== false;
    }

    open(collection: CollectionDefinition, record: RecordShape, settings: SiteSettings): boolean {
        if (!this.enabled(settings) || !collection.comments || record.commentsOpen === false) return false;
        const days = settings['discussion.closeAfterDays'];
        const since = typeof record.publishedAt === 'number' ? record.publishedAt : record.createdAt;
        return !days || this.#kernel.now() - since < days * 24 * 60 * 60 * 1000;
    }

    async post(input: { collection: string; entry: string; parent?: string | null; content?: string; authorName?: string; authorEmail?: string; authorUrl?: string; trap?: string },
        context: { principal: Principal; ip?: string; userAgent?: string }): Promise<{ comment: CommentShape; collection: CollectionDefinition; entry: RecordShape; url: string | null }> {
        const collection = this.#kernel.definitions.collections.get(input.collection);
        if (!collection?.comments) throw new CmsError('CMS_NOT_FOUND', 'This entry does not take comments.');
        const resource = `cms/${collection.name}`;
        const record = await this.#kernel.definitions.repository(resource).get(input.entry, { principal: ANONYMOUS });
        if (!record || (collection.publishable !== false && record.status !== 'published')) throw new CmsError('CMS_NOT_FOUND', 'This entry does not take comments.');
        const settings = await this.#kernel.host.settings.all();
        if (!this.enabled(settings)) throw new CmsError('CMS_FORBIDDEN', 'Discussions are turned off on this site.');
        if (!this.open(collection, record, settings)) throw new CmsError('CMS_FORBIDDEN', 'Comments are closed.');
        const user = context.principal.kind === 'user' ? await this.#kernel.host.users.get(context.principal.id) : null;
        if (settings['discussion.requireSignIn'] && !user) throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to comment.');
        const fields = checkComment(user ? { content: input.content, authorName: user.name, authorEmail: user.email, authorUrl: input.authorUrl } : input, !user && settings['discussion.requireNameEmail']);
        let parentId: string | null = null;
        if (input.parent) {
            const parent = await this.get(input.parent);
            if (!parent || parent.resource !== resource || parent.recordId !== record.id || parent.status !== 'approved') throw new CmsError('CMS_VALIDATION', 'The comment you reply to is gone.');
            let depth = 1;
            for (let current: CommentShape | null = parent; current?.parentId && depth <= 10; depth++) current = await this.get(current.parentId);
            if (depth >= settings['discussion.threadDepth']) throw new CmsError('CMS_VALIDATION', 'Replies cannot nest deeper here.');
            parentId = parent.id;
        }
        const ipHash = context.ip ? await sha256Hex(`cms-comment:${context.ip}`) : null;
        if (ipHash && !(await this.#kernel.host.attempts.attempt('comment', ipHash, 1, 15_000))) throw new CmsError('CMS_LIMIT', 'You are posting comments too quickly. Wait a moment and try again.');
        // An anonymous commenter can type any email, so only signed-in users count.
        const status: CommentStatus = input.trap ? 'spam' : hasPermission(context.principal, PERMISSIONS.moderateComments) ? 'approved'
            : await commentStatus(fields, settings, async () => user !== null && await this.hasApproved(fields.authorEmail));
        const filtered = await this.#kernel.hooks.applyFilters(commentBeforeSave, Object.freeze({ ...fields, status }), Object.freeze({
            collection: collection.name, entry: record.id, parent: parentId, actor: writeActorOf(context.principal), ...(context.ip ? { ip: context.ip } : {}), ...(context.userAgent ? { userAgent: context.userAgent } : {}),
        }));
        if (!filtered || typeof filtered !== 'object' || !(COMMENT_STATUSES as readonly string[]).includes(filtered.status)) throw new CmsError('CMS_VALIDATION', 'A plugin returned an invalid comment.');
        const checked = checkComment(filtered, !user && settings['discussion.requireNameEmail']);
        const storage = this.#kernel.definitions.resourceById(resource).storage;
        const comment = await this.create({ id: uuidv7(), resource, recordId: record.id, parentId, userId: user?.id ?? null, ...checked,
            status: filtered.status, ipHash, userAgent: context.userAgent?.slice(0, 300) ?? null },
            { rql: `EXISTS (SELECT 1 FROM ${storage} WHERE id = type::record('${storage}', $commentEntry))`, params: { $commentEntry: record.id } });
        const url = (await this.#kernel.host.entries.urls(collection, [record])).get(record.id) ?? null;
        return { comment, collection, entry: record, url };
    }

    /** Adds comments from another system with their dates and status. It sends no notifications. `ids` gives the new ID for each `key`. */
    async import(input: { collection: string; entry: string; comments: readonly CommentImport[] }, principal: Principal): Promise<{ ids: { [key: string]: string }; errors: string[] }> {
        if (!hasPermission(principal, PERMISSIONS.moderateComments)) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to moderate comments.');
        const collection = this.#kernel.definitions.collections.get(input.collection);
        if (!collection?.comments) throw new CmsError('CMS_NOT_FOUND', `${input.collection} does not take comments.`);
        if (!Array.isArray(input.comments) || !input.comments.length || input.comments.length > 100) throw new CmsError('CMS_VALIDATION', 'comments lists 1 to 100 comments.');
        const resource = `cms/${collection.name}`;
        const record = await this.#kernel.definitions.repository(resource).get(input.entry, { principal });
        if (!record) throw new CmsError('CMS_NOT_FOUND', 'Entry not found.');
        const ids: { [key: string]: string } = {};
        const errors: string[] = [];
        const checked = input.comments.flatMap((comment, index) => {
            const key = typeof comment?.key === 'string' && comment.key ? comment.key : String(index);
            try {
                if (!comment || typeof comment !== 'object') throw new CmsError('CMS_VALIDATION', 'comments lists objects.');
                if (!(COMMENT_STATUSES as readonly string[]).includes(comment.status)) throw new CmsError('CMS_VALIDATION', `status is one of ${COMMENT_STATUSES.join(', ')}.`);
                if (!Number.isSafeInteger(comment.createdAt) || comment.createdAt < 0) throw new CmsError('CMS_VALIDATION', 'createdAt is a time in milliseconds.');
                // Old comments can have an address that is not valid today.
                const url = typeof comment.authorUrl === 'string' && comment.authorUrl.length <= 200 && /^https?:\/\/[^\s]+$/.test(comment.authorUrl) ? comment.authorUrl : '';
                const email = typeof comment.authorEmail === 'string' && comment.authorEmail.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(comment.authorEmail.trim()) ? comment.authorEmail : '';
                const fields = checkComment({ ...comment, authorUrl: url, authorEmail: email }, false);
                ids[key] = uuidv7();
                return [{ key, parent: comment.parent ?? null, status: comment.status, createdAt: comment.createdAt, fields }];
            } catch (error) {
                if (!(error instanceof CmsError)) throw error;
                errors.push(`${key}: ${error.message}`);
                return [];
            }
        });
        const statements: Statement[] = [];
        for (const comment of checked) {
            let parentId: string | null = null;
            if (comment.parent) {
                parentId = ids[comment.parent] ?? null;
                if (!parentId) {
                    const parent = await this.get(comment.parent);
                    if (parent?.resource === resource && parent.recordId === record.id) parentId = parent.id;
                }
            }
            statements.push(this.insert({ id: ids[comment.key]!, resource, recordId: record.id, parentId, userId: null, ...comment.fields, status: comment.status, ipHash: null, userAgent: null, createdAt: comment.createdAt }));
        }
        for (const batch of await requestBatches(this.#db, statements)) await this.#db.write(batch, WRITE);
        if (checked.some(comment => comment.status === 'approved')) await this.#changed?.([{ resource, recordId: record.id }]);
        return { ids, errors };
    }

    async moderate(ids: readonly string[], status: CommentStatus | 'delete', principal: Principal): Promise<void> {
        if (!hasPermission(principal, PERMISSIONS.moderateComments)) throw new CmsError(principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to moderate comments.');
        if (status === 'delete') await this.delete(ids);
        else await this.setStatus(ids, status);
    }
}

const DELETE_BATCH = 1000;

function conditions(options: CommentListOptions): { where: string; params: { [key: string]: Value } } {
    const parts: string[] = [];
    const params: { [key: string]: Value } = {};
    if (options.status) { parts.push('status = $status'); params.$status = options.status; }
    else parts.push("status != 'trash' AND status != 'spam'");
    if (options.resource) { parts.push('resource = $resource'); params.$resource = options.resource; }
    if (options.recordId) { parts.push('record_id = $record'); params.$record = options.recordId; }
    if (options.search?.trim()) {
        parts.push("(lower(content) LIKE $q ESCAPE '\\' OR lower(author_name) LIKE $q ESCAPE '\\' OR author_email LIKE $q ESCAPE '\\')");
        params.$q = containsPattern(options.search.trim().slice(0, 100));
    }
    return { where: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params };
}

function commentOf(row: readonly Value[]): CommentShape {
    return Object.freeze({
        id: row[0] as string, resource: row[1] as string, recordId: row[2] as string, parentId: row[3] as string | null, userId: row[4] as string | null,
        authorName: row[5] as string, authorEmail: row[6] as string, authorUrl: row[7] as string, content: row[8] as string, status: row[9] as CommentStatus,
        createdAt: Number(row[10] as bigint), updatedAt: Number(row[11] as bigint),
    });
}

async function commentStatus(fields: { content: string; authorName: string; authorEmail: string; authorUrl: string }, settings: SiteSettings, approvedBefore: () => Promise<boolean>): Promise<CommentStatus> {
    const text = `${fields.content}\n${fields.authorName}\n${fields.authorEmail}\n${fields.authorUrl}`.toLowerCase();
    const blocked = settings['discussion.blockedWords'].split('\n').map(word => word.trim().toLowerCase()).filter(Boolean);
    if (blocked.some(word => text.includes(word))) return 'spam';
    const links = (fields.content.match(/https?:\/\//gi) ?? []).length;
    if (settings['discussion.maxLinks'] > 0 && links >= settings['discussion.maxLinks']) return 'pending';
    const moderation = settings['discussion.moderation'];
    if (moderation === 'all') return 'pending';
    if (moderation === 'first') return await approvedBefore() ? 'approved' : 'pending';
    return 'approved';
}
function writeActorOf(principal: Principal): WriteActor {
    return { kind: principal.kind, id: principalId(principal) };
}
