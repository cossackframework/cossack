import { decodeValue, MAX_STATEMENTS, RequestTooLargeError, type PortableValue, type Statement, type Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { NETWORK_ADMIN } from '../permissions';
import { UNRESTRICTED_GRANT } from '../manifest';
import { HOST_TABLES } from './host-schema';
import { EXPORT_SKIPPED_TABLES, newSecret, quote } from './site-export';
import type { CmsHost } from './host';
import type { CmsUser } from './users';

export interface SiteImportReport {
    readonly site: { readonly id: string; readonly name: string; readonly host: string | null };
    readonly exportedAt: string;
    readonly tables: number;
    readonly rows: number;
    readonly skipped: readonly string[];
    readonly members: { readonly network: number; readonly site: number; readonly pending: number };
}

export interface SiteImportOptions {
    readonly signal?: AbortSignal;
}

const KEPT_TABLES: ReadonlySet<string> = new Set(['cms_migrations', 'cms_schema_state', 'cms_schema_generations', 'cms_outbox', 'cms_webhook_deliveries', 'cossack_jobs']);
const HOST: ReadonlySet<string> = new Set(HOST_TABLES);
const IMPORT_KEY = 'import';
/** An import that wrote nothing for this long has stopped. */
const IMPORT_LEASE_MS = 5 * 60_000;
const WRITE = { kind: 'cms.import', retryConflicts: 3 } as const;
const BATCH_SHARE = 0.75;
const STATEMENT_TEXT = 1024;

export async function siteImport(host: CmsHost, source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array | string>, options: SiteImportOptions = {}): Promise<SiteImportReport> {
    const migrated = await host.migrate(options.signal ? { signal: options.signal } : {});
    if (migrated.failed) throw new CmsError('CMS_CONFLICT', `The schema could not be applied: ${migrated.failed.message}`);
    await host.ready({ force: true });
    const lease = await claim(host);
    try { return await importInto(host, source, lease, options); }
    catch (error) {
        await lease.stop().catch(() => undefined);
        throw error;
    }
}

async function importInto(host: CmsHost, source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array | string>, lease: Lease, options: SiteImportOptions): Promise<SiteImportReport> {
    const db = host.db;
    const batchText = Math.floor(await db.maxRequestBytes() * BATCH_SHARE);
    const write = async (statements: Statement[]) => {
        try { return await db.write(statements, { ...WRITE, ...(options.signal ? { signal: options.signal } : {}) }); }
        catch (error) {
            if (error instanceof RequestTooLargeError) throw new CmsError('CMS_LIMIT', 'A row in this export is larger than the database takes in one write, so the export cannot be imported here.', { cause: error });
            throw error;
        }
    };
    const before = (await allUsers(host)).filter(user => user.account === 'network');

    const reader = new ExportReader(source);
    const header = await reader.header();
    if (header.format !== 'cossack-site-export') throw new CmsError('CMS_VALIDATION', 'This is not a site export.');
    if (header.version !== 1) throw new CmsError('CMS_VALIDATION', `This export has version ${String(header.version)}; this install reads version 1. Update it first.`);

    let tables = await tablesHere(host);
    let collections = false;
    let count = 0;
    let rows = 0;
    const skipped: string[] = [];
    for (let table = await reader.table(); table; table = await reader.table()) {
        if (!collections && !HOST.has(table.name)) {
            collections = true;
            tables = await openCollections(host, options);
        }
        const here = tables.get(table.name);
        if (KEPT_TABLES.has(table.name) || EXPORT_SKIPPED_TABLES.has(table.name) || !here || here.model !== table.model) {
            if (!KEPT_TABLES.has(table.name) && !EXPORT_SKIPPED_TABLES.has(table.name)) skipped.push(table.name);
            while (await reader.row() !== undefined) { }
            continue;
        }
        const columns = table.model === 'relational' ? await columnsOf(host, table.name, table.columns ?? []) : null;
        let batch: Statement[] = [{ rql: `DELETE FROM ${quote(table.name)}` }];
        let size = 0;
        const flush = async () => {
            await write(batch);
            await lease.wrote();
            batch = [];
            size = 0;
        };
        for (let row = await reader.row(); row !== undefined; row = await reader.row()) {
            const statement = columns ? insertRow(table.name, columns, row) : { rql: `INSERT INTO ${quote(table.name)} DOCUMENT $document`, params: { $document: decoded(row) } };
            const text = reader.lastSize + STATEMENT_TEXT;
            if (batch.length >= MAX_STATEMENTS || size + text > batchText) await flush();
            batch.push(statement);
            size += text;
            rows++;
        }
        if (batch.length) await flush();
        count++;
    }
    await reader.end();
    // An export must not grant unrestricted access here.
    await write([
        { rql: 'DELETE FROM cms_grants WHERE permission = $permission', params: { $permission: UNRESTRICTED_GRANT } },
    ]);
    if (!collections) await openCollections(host, options);
    const members = await adoptPeople(host, before);
    await lease.release();
    forget(host);
    await host.ready({ force: true });
    await host.siteSearch.rebuild();
    return { site: header.site, exportedAt: header.exportedAt, tables: count, rows, skipped, members };
}

export async function siteImportState(host: CmsHost): Promise<'new' | 'stopped' | 'running' | 'used'> {
    if (!(await host.installed())) return 'new';
    const marker = (await host.db.read([{ rql: 'SELECT updated_at FROM cms_network WHERE key = $key', params: { $key: IMPORT_KEY } }])).results[0]!.rows[0];
    if (marker) return Number(marker[0] as bigint) > host.now() - IMPORT_LEASE_MS ? 'running' : 'stopped';
    return (await ownAccounts(host)) > 0 || await hasEntries(host) ? 'used' : 'new';
}

async function openCollections(host: CmsHost, options: SiteImportOptions): Promise<Map<string, { model: string }>> {
    forget(host);
    await host.ready({ force: true });
    const report = await host.migrate(options.signal ? { signal: options.signal } : {});
    if (report.failed) throw new CmsError('CMS_CONFLICT', `The imported collections could not be created: ${report.failed.message}`);
    return tablesHere(host);
}

function forget(host: CmsHost): void {
    host.settings.refresh();
    host.menus.refresh();
    host.refreshActivation();
}

async function tablesHere(host: CmsHost): Promise<Map<string, { model: string }>> {
    const info = (await host.db.read([{ rql: 'INFO FOR DB' }])).results[0]!.rows[0]![0] as unknown as { tables?: { name: string; model: string }[] };
    return new Map((info.tables ?? []).map(table => [table.name, { model: table.model }]));
}

async function columnsOf(host: CmsHost, table: string, columns: readonly string[]): Promise<readonly string[]> {
    const described = (await host.db.read([{ rql: `INFO FOR TABLE ${quote(table)}` }])).results[0]!.rows[0]![0] as unknown as { columns: { name: string }[] };
    const here = new Set(described.columns.map(column => column.name));
    const missing = columns.filter(column => !here.has(column));
    if (missing.length) throw new CmsError('CMS_VALIDATION', `This export comes from a newer CMS: ${table} has ${missing.join(', ')}, which this install does not. Update it first.`);
    return columns;
}

function decoded(value: unknown): Value {
    try { return decodeValue(value as PortableValue); }
    catch { throw new CmsError('CMS_VALIDATION', 'The export has a value that is not a RomeDB value. Export the site again.'); }
}

function insertRow(table: string, columns: readonly string[], row: unknown): Statement {
    if (!Array.isArray(row) || row.length !== columns.length) throw new CmsError('CMS_VALIDATION', `The export has a row of ${table} that does not match its columns.`);
    const values = columns.map((_, index) => decoded(row[index]));
    if (table === 'cms_webhooks') {
        // Exports leave out secrets. The webhook stays off until someone checks it.
        values[columns.indexOf('secret')] = newSecret();
        if (columns.includes('active')) values[columns.indexOf('active')] = 0n;
    }
    // Automations can send email, so they stay off until someone checks them.
    if (table === 'cms_automations' && columns.includes('active')) values[columns.indexOf('active')] = 0n;
    return {
        rql: `INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES (${columns.map((_, index) => `$c${index}`).join(', ')})`,
        params: Object.fromEntries(values.map((value, index) => [`$c${index}`, value as Value])),
    };
}

interface Lease {
    wrote(): Promise<void>;
    release(): Promise<void>;
    stop(): Promise<void>;
}

async function claim(host: CmsHost): Promise<Lease> {
    const db = host.db;
    const now = host.now();
    const marker = (await db.read([{ rql: 'SELECT updated_at FROM cms_network WHERE key = $key', params: { $key: IMPORT_KEY } }])).results[0]!.rows[0];
    if (marker) {
        if (Number(marker[0] as bigint) > now - IMPORT_LEASE_MS) throw new CmsError('CMS_CONFLICT', 'An import into this site is running. Wait for it to finish.');
    } else {
        if ((await ownAccounts(host)) > 0 || await hasEntries(host)) {
            throw new CmsError('CMS_CONFLICT', 'Import into a new site: this one has entries or accounts of its own.');
        }
    }
    // Only one import can take over, because the update checks the last write time.
    const result = await db.write([marker
        ? { rql: 'UPDATE cms_network SET updated_at = $now WHERE key = $key AND updated_at = $was', params: { $key: IMPORT_KEY, $now: now, $was: marker[0] as bigint } }
        : { rql: 'INSERT INTO cms_network (key, value, updated_at) VALUES ($key, $value, $now) ON CONFLICT (key) DO NOTHING', params: { $key: IMPORT_KEY, $value: JSON.stringify({ startedAt: now }), $now: now } }], WRITE);
    if (result.results[0]!.affected !== 1n) throw new CmsError('CMS_CONFLICT', 'An import into this site is running. Wait for it to finish.');
    let last = now;
    let written = !!marker;
    const release = async () => { await db.write([{ rql: 'DELETE FROM cms_network WHERE key = $key', params: { $key: IMPORT_KEY } }], WRITE); };
    return {
        async wrote() {
            written = true;
            const at = host.now();
            if (at - last < 30_000) return;
            await db.write([{ rql: 'UPDATE cms_network SET updated_at = $now WHERE key = $key', params: { $key: IMPORT_KEY, $now: at } }], WRITE);
            last = at;
        },
        release,
        async stop() {
            if (!written) return release();
            await db.write([{ rql: 'UPDATE cms_network SET updated_at = 0 WHERE key = $key', params: { $key: IMPORT_KEY } }], WRITE);
        },
    };
}

async function hasEntries(host: CmsHost): Promise<boolean> {
    const tables = await tablesHere(host);
    const storages = [...new Set(host.resources.map(resource => resource.storage))].filter(storage => tables.has(storage));
    if (!storages.length) return false;
    const result = await host.db.read(storages.map(storage => ({ rql: `SELECT 1 FROM ${quote(storage)} LIMIT 1` })));
    return result.results.some(rows => rows.rows.length > 0);
}

async function ownAccounts(host: CmsHost): Promise<number> {
    return host.people.ownCount ? host.people.ownCount() : host.people.count();
}

async function adoptPeople(host: CmsHost, before: readonly { id: string; roles: readonly string[] }[]): Promise<SiteImportReport['members']> {
    const counts = { ...(await host.people.adopt?.() ?? { network: 0, site: 0, pending: 0 }) };
    for (const member of before) {
        if (await host.users.get(member.id)) continue;
        const roles = [];
        for (const role of member.roles) if (await host.users.role(role)) roles.push(role);
        if (await host.users.addMember(member.id, { roles }).catch(() => null)) counts.network++;
    }
    return counts;
}

interface ExportHeader {
    readonly format: unknown;
    readonly version: unknown;
    readonly exportedAt: string;
    readonly site: SiteImportReport['site'];
}

class ExportReader {
    readonly #chunks: AsyncIterator<Uint8Array | string>;
    readonly #decoder = new TextDecoder();
    #text = '';
    #at = 0;
    #done = false;
    #inRows = false;
    #firstRow = true;
    #firstTable = true;
    lastSize = 0;

    constructor(source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array | string>) {
        const iterable: AsyncIterable<Uint8Array | string> = Symbol.asyncIterator in source ? source as AsyncIterable<Uint8Array | string> : readStream(source as ReadableStream<Uint8Array>);
        this.#chunks = iterable[Symbol.asyncIterator]();
    }

    async header(): Promise<ExportHeader> {
        await this.#expect('{');
        const fields: { [key: string]: unknown } = {};
        for (let first = true; ; first = false) {
            if (!first) await this.#expect(',');
            const key = await this.#value();
            if (typeof key !== 'string') throw truncated('a field name');
            await this.#expect(':');
            if (key === 'tables') break;
            fields[key] = await this.#value();
        }
        await this.#expect('[');
        const site = fields.site as SiteImportReport['site'] | undefined;
        return { format: fields.format, version: fields.version, exportedAt: String(fields.exportedAt ?? ''), site: { id: String(site?.id ?? ''), name: String(site?.name ?? ''), host: site?.host ?? null } };
    }

    async table(): Promise<{ name: string; model: string; columns: string[] | null } | null> {
        if (this.#inRows) throw new Error('Read the rows of the table before the next one.');
        if (await this.#peek() === ']') { this.#at++; return null; }
        if (!this.#firstTable) await this.#expect(',');
        this.#firstTable = false;
        await this.#expect('{');
        const fields: { [key: string]: unknown } = {};
        for (let first = true; ; first = false) {
            if (!first) await this.#expect(',');
            const key = await this.#value();
            await this.#expect(':');
            if (key === 'rows') break;
            fields[key as string] = await this.#value();
        }
        await this.#expect('[');
        this.#inRows = true;
        this.#firstRow = true;
        if (typeof fields.name !== 'string' || (fields.model !== 'relational' && fields.model !== 'document')) throw new CmsError('CMS_VALIDATION', 'The export has a table without a name or model.');
        return { name: fields.name, model: fields.model, columns: Array.isArray(fields.columns) ? fields.columns.map(String) : null };
    }

    async row(): Promise<unknown> {
        if (!this.#inRows) return undefined;
        if (await this.#peek() === ']') {
            this.#at++;
            await this.#expect('}');
            this.#inRows = false;
            return undefined;
        }
        if (!this.#firstRow) await this.#expect(',');
        this.#firstRow = false;
        return this.#value();
    }

    async end(): Promise<void> {
        await this.#expect('}');
        if (await this.#peek() !== null) throw new CmsError('CMS_VALIDATION', 'The export has text after its end.');
    }

    async #peek(): Promise<string | null> {
        for (;;) {
            while (this.#at < this.#text.length) {
                const code = this.#text.charCodeAt(this.#at);
                if (code === 0x20 || code === 0x0a || code === 0x0d || code === 0x09) this.#at++;
                else return this.#text[this.#at]!;
            }
            if (!(await this.#more())) return null;
        }
    }

    async #expect(character: string): Promise<void> {
        const next = await this.#peek();
        if (next !== character) throw next === null ? truncated(`"${character}"`) : new CmsError('CMS_VALIDATION', `The export is not valid: expected "${character}" but found "${next}".`);
        this.#at++;
    }

    async #value(): Promise<unknown> {
        const first = await this.#peek();
        if (first === null) throw truncated('a value');
        let index = this.#at;
        let depth = 0;
        let inString = false;
        let escaped = false;
        const literal = first !== '{' && first !== '[' && first !== '"';
        for (;;) {
            if (index >= this.#text.length) {
                // Reading more drops the text before this value, so the value then starts at 0.
                const start = this.#at;
                const more = await this.#more();
                index -= start;
                if (more) continue;
                if (literal && index > 0) break;
                throw truncated('a value');
            }
            const character = this.#text[index]!;
            if (literal) {
                if (character === ',' || character === '}' || character === ']' || /\s/.test(character)) break;
            } else if (inString) {
                if (escaped) escaped = false;
                else if (character === '\\') escaped = true;
                else if (character === '"') { inString = false; if (depth === 0) { index++; break; } }
            } else if (character === '"') inString = true;
            else if (character === '{' || character === '[') depth++;
            else if (character === '}' || character === ']') { if (--depth === 0) { index++; break; } }
            index++;
        }
        const text = this.#text.slice(this.#at, index);
        this.#at = index;
        this.lastSize = text.length;
        try { return JSON.parse(text); }
        catch { throw new CmsError('CMS_VALIDATION', 'The export is not valid JSON.'); }
    }

    async #more(): Promise<boolean> {
        this.#text = this.#text.slice(this.#at);
        this.#at = 0;
        if (this.#done) return false;
        const next = await this.#chunks.next();
        if (next.done) {
            this.#done = true;
            const rest = this.#decoder.decode();
            this.#text += rest;
            return rest.length > 0;
        }
        this.#text += typeof next.value === 'string' ? next.value : this.#decoder.decode(next.value, { stream: true });
        return true;
    }
}

async function* readStream(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
    const reader = stream.getReader();
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            yield value;
        }
    } finally { reader.releaseLock(); }
}

const truncated = (wanted: string) => new CmsError('CMS_VALIDATION', `The export ends early: expected ${wanted}. Download it again.`);

async function allUsers(host: CmsHost): Promise<CmsUser[]> {
    const users: CmsUser[] = [];
    for (let after: string | null = null; ;) {
        const page = await host.users.after(after, 200);
        users.push(...page.users);
        if (page.next === null) return users;
        after = page.next;
    }
}
