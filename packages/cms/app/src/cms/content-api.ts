import type { Context } from 'hono';
import { ClientVisibleError } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';
import type { Principal } from '@cossackframework/cms';
import { isCmsError, richTextHtml, systemPrincipal, type Block, type CollectionDefinition, type RecordShape, type RichTextDoc } from '@cossackframework/cms';
import { flattenBlocks, isSameOriginPost, richTextBlocks } from '@cossackframework/cms/internal';
import { type CmsHost } from '@cossackframework/cms/server';
import { withheldFieldNames } from '@cossackframework/cms/server/internal';
import { blocksHtml } from './content';
import { entryLock } from './site';

export interface ApiEntry { [field: string]: unknown; id: string; url: string | null }

export function withheldFields(cms: CmsHost, collection: CollectionDefinition): Set<string> {
    return withheldFieldNames(cms.schema.resource(`cms/${collection.name}`).fields);
}

export async function apiEntries(cms: CmsHost, collection: CollectionDefinition, records: readonly RecordShape[], html: boolean, principal?: Principal): Promise<ApiEntry[]> {
    const repository = cms.resource(`cms/${collection.name}`);
    const fields = Object.entries(cms.schema.resource(`cms/${collection.name}`).fields);
    const withheld = withheldFields(cms, collection);
    const editable = principal === undefined ? new Set<string>() : await repository.editable(records, { principal });
    records = records.map(record => {
        const { password, ...rest } = record;
        const editor = editable.has(record.id);
        const lock = entryLock(record, { editor, signedIn: principal?.kind === 'user', roles: principal?.kind === 'user' ? principal.roles : [] });
        if (!lock) return (typeof password === 'string' && password ? (editor ? record : rest) : rest) as RecordShape;
        const bare = Object.fromEntries(Object.entries(rest).filter(([name]) => !withheld.has(name))) as unknown as RecordShape;
        return { ...bare, ...(lock === 'password' ? { protected: true } : { membersOnly: true }), locked: lock };
    });
    const urls = await cms.entries.urls(collection, records);
    const rich = fields.filter(([, field]) => field.kind === 'richtext').map(([name]) => name);
    const blocks = fields.filter(([, field]) => field.kind === 'blocks' && !field.form).map(([name]) => name);
    const files = html && blocks.length && cms.files ? await cms.files.getMany([...new Set(records.flatMap(record => blocks.flatMap(name => Array.isArray(record[name]) ? flattenBlocks(record[name] as Block[]).flatMap(block => Object.values(block.data).filter((value): value is string => typeof value === 'string')) : [])))].slice(0, 200)).catch(() => new Map()) : new Map();
    return records.map(record => ({
        ...record, url: urls.get(record.id) ?? null,
        ...(html && (rich.length || blocks.length) ? { html: Object.fromEntries([
            ...rich.map(name => [name, record[name] ? richTextHtml(record[name] as RichTextDoc, { block: () => '' }) : '']),
            ...blocks.map(name => [name, Array.isArray(record[name]) ? blocksHtml(cms, record[name] as Block[], files) : '']),
        ]) } : {}),
    }));
}

export async function apiPatterns(cms: CmsHost, collection: CollectionDefinition, records: readonly { readonly [field: string]: unknown }[]): Promise<Record<string, { title: string; content: readonly Block[] }>> {
    const fields = Object.entries(cms.schema.resource(`cms/${collection.name}`).fields);
    const rich = fields.filter(([, field]) => field.kind === 'richtext').map(([name]) => name);
    const blocks = fields.filter(([, field]) => field.kind === 'blocks').map(([name]) => name);
    const ids = [...new Set(records.flatMap(record => [
        ...rich.flatMap(name => record[name] ? richTextBlocks(record[name] as RichTextDoc) : []),
        ...blocks.flatMap(name => Array.isArray(record[name]) ? flattenBlocks(record[name] as Block[]) : []),
    ]).filter(block => block.type === 'core/pattern').map(block => String(block.data.pattern ?? '')))].filter(Boolean);
    if (!ids.length) return {};
    const found = await cms.resource('cms/patterns').getMany(ids, { principal: systemPrincipal('api') }).catch(() => new Map<string, RecordShape>());
    return Object.fromEntries([...found].map(([id, record]) => [id, { title: String(record.title ?? ''), content: Array.isArray(record.content) ? record.content as Block[] : [] }]));
}

export function apiError(c: Context, error: unknown): Response {
    if (isCmsError(error)) return c.json({ error: error.message, code: error.code, ...(error.fields ? { fields: error.fields } : {}) }, error.status as 400 | 401 | 403 | 404 | 409 | 422 | 503);
    if (error instanceof ClientVisibleError) return c.json({ error: error.message, code: 'CMS_VALIDATION' }, 400);
    throw error;
}

export function apiHeaders(c: Context): void {
    c.header('cache-control', c.get('principal')?.kind === 'user' ? 'private, no-store' : 'public, max-age=60');
}

/** Application passwords use no cookies, so only session requests need the same-origin check. */
export function writeAllowed(c: Context): Response | null {
    if (!c.get('cms.token') && !isSameOriginPost(c.req.raw)) return c.json({ error: 'Cross-site writes are not allowed.', code: 'CMS_FORBIDDEN' }, 403);
    if (c.get('principal')?.kind !== 'user') return c.json({ error: 'Sign in, or send an application password.', code: 'CMS_UNAUTHENTICATED' }, 401, { 'www-authenticate': 'Bearer' });
    return null;
}

export async function cappedRequest(c: Context, maxBytes: number): Promise<Request | null> {
    const raw = c.req.raw;
    const declared = Number(raw.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) return null;
    if (!raw.body) return raw;
    const reader = raw.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) { await reader.cancel().catch(() => undefined); return null; }
        chunks.push(value);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { body.set(chunk, at); at += chunk.byteLength; }
    const headers = new Headers(raw.headers);
    headers.delete('content-length');
    headers.delete('transfer-encoding');
    return new Request(raw.url, { method: raw.method, headers, body });
}

export async function writeBody(c: Context): Promise<Record<string, unknown> | Response> {
    try {
        const body: unknown = await c.req.json();
        if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
    } catch { /* below */ }
    return c.json({ error: 'Send the fields as a JSON object.', code: 'CMS_VALIDATION' }, 400);
}

interface CmsRequest { c: Context; params: Record<string, string> }

async function respond(c: Context, work: () => unknown, status: 200 | 201 = 200): Promise<Response> {
    try {
        const data = await work();
        return data instanceof Response ? data : data === undefined ? c.body(null, 204) : c.json(data, status);
    } catch (error) { return apiError(c, error); }
}

/** A `GET` of the management API. The result is the JSON answer. */
export const cmsRead = (read: (request: CmsRequest) => unknown) => defineApi({
    timeoutMs: Infinity,
    handler: ({ c }) => {
        c.header('cache-control', 'private, no-store');
        return respond(c, () => read({ c, params: c.req.param() }));
    },
});

/** A change through the management API. It needs a signed-in user and answers 204 without a result. */
export const cmsWrite = (write: (request: CmsRequest & { body: Record<string, unknown> }) => unknown, options: { status?: 201; maxBodyBytes?: number } = {}) => defineApi({
    timeoutMs: Infinity,
    ...(options.maxBodyBytes ? { maxBodyBytes: options.maxBodyBytes } : {}),
    handler: async ({ c }) => {
        const refused = writeAllowed(c);
        if (refused) return refused;
        const hasBody = c.req.method !== 'DELETE' && c.req.header('content-length') !== '0' && c.req.header('content-type');
        const body = hasBody ? await writeBody(c) : {};
        if (body instanceof Response) return body;
        c.header('cache-control', 'no-store');
        return respond(c, () => write({ c, params: c.req.param(), body }), options.status);
    },
});
