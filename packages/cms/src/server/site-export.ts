import { ClientError, encodeValue, isClientFull, type DatabaseFile, type RecordId, type RomeDB, type Statement, type Value } from '@cossackframework/romedb';
import { HOST_TABLES } from './host-schema';

export const EXPORT_SKIPPED_TABLES: ReadonlySet<string> = new Set([
    'cms_preview_tokens', 'cms_cache', 'cms_attempts', 'cms_schedules', 'cms_network',
    'cms_search',
    // An imported row could name any stored object, so these rows are not exported.
    'cms_file_variants',
    'cms_schema_generations',
    'sessions', 'user_security', 'passkeys', 'api_tokens', 'auth_challenges', 'auth_attempts', 'oauth_accounts',
    'tenants', 'tenant_domains', 'tenant_members', 'tenant_handoffs', 'tenant_network', 'tenant_sessions', 'cache_items', '_cossack_migrations',
]);

export const EXPORT_REDACTED_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({ cms_webhooks: ['secret'], users: ['password_hash'] });

/** Sessions, secrets and pending work. A copy of them could act on the live site. */
export const FILE_EXPORT_EMPTIED_TABLES: readonly string[] = [
    'cms_preview_tokens', 'cms_cache', 'cms_attempts', 'cms_outbox', 'cms_webhooks', 'cms_webhook_deliveries', 'cossack_jobs', 'cms_schedules',
    'cms_file_variants',
];

export const ACCOUNT_SECRET_TABLES: readonly string[] = ['sessions', 'user_security', 'api_tokens', 'auth_challenges', 'auth_attempts', 'tenant_handoffs', 'tenant_sessions', 'cache_items'];

/** RomeDB Cloud builds the copy in a job first, so it can start late. */
const FILE_EXPORT_TIMEOUT = 120_000;

export async function siteFile(db: RomeDB, options: { signal?: AbortSignal } = {}): Promise<DatabaseFile> {
    const signal = options.signal ? { signal: options.signal } : {};
    const info = await db.read([{ rql: 'INFO FOR DB' }], signal);
    const present = new Set(((info.results[0]!.rows[0]![0] as { tables?: { name: string }[] }).tables ?? []).map(table => table.name));
    return db.exportFile({ ...signal, timeoutMs: FILE_EXPORT_TIMEOUT, emptyTables: [...FILE_EXPORT_EMPTIED_TABLES, ...ACCOUNT_SECRET_TABLES.filter(table => present.has(table))] });
}

export function newSecret(): string {
    return [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface SiteExportOptions {
    readonly site: { readonly id: string; readonly name: string; readonly host: string | null };
    readonly now?: () => number;
    readonly pageSize?: number;
    readonly signal?: AbortSignal;
}

export async function* siteExport(db: RomeDB, options: SiteExportOptions): AsyncGenerator<string> {
    const read = (statements: Statement[], after?: number) => db.read(statements, { ...(after === undefined ? {} : { afterSequence: after }), ...(options.signal ? { signal: options.signal } : {}) });
    const first = await read([{ rql: 'INFO FOR DB' }]);
    const sequence = first.sequence;
    const info = first.results[0]!.rows[0]![0] as unknown as { tables?: { name: string; model: string }[] };
    const tables = (info.tables ?? []).filter(table => !EXPORT_SKIPPED_TABLES.has(table.name) && (table.model === 'relational' || table.model === 'document'))
        .sort((a, b) => Number(!HOST.has(a.name)) - Number(!HOST.has(b.name)) || a.name.localeCompare(b.name));
    const json = (value: unknown) => JSON.stringify(value);
    const pageSize = Math.min(Math.max(options.pageSize ?? 200, 1), 1000);
    yield `{"format":"cossack-site-export","version":1,"exportedAt":${json(new Date((options.now ?? Date.now)()).toISOString())},"site":${json(options.site)},`
        + `"skipped":${json([...EXPORT_SKIPPED_TABLES].sort())},"redacted":${json(EXPORT_REDACTED_COLUMNS)},"tables":[`;
    for (const [index, table] of tables.entries()) {
        const name = quote(table.name);
        let columns: string[] = [];
        // Page by key, so writes to other rows cannot repeat or skip a row.
        let keys: string[] = [];
        if (table.model === 'relational') {
            const described = (await read([{ rql: `INFO FOR TABLE ${name}` }], sequence)).results[0]!.rows[0]![0] as unknown as { columns: { name: string; pk: bigint | number }[] };
            columns = described.columns.map(column => column.name);
            keys = described.columns.filter(column => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map(column => column.name);
        }
        const redacted = new Set(EXPORT_REDACTED_COLUMNS[table.name] ?? []);
        yield `${index ? ',' : ''}{"name":${json(table.name)},"model":${json(table.model)},${table.model === 'relational' ? `"columns":${json(columns)},` : ''}"rows":[`;
        let count = 0;
        let size = pageSize;
        const rowid = table.model === 'relational' && !keys.length;
        const order = table.model === 'document' ? 'id' : rowid ? 'rowid' : keys.map(quote).join(', ');
        let last: Value[] | null = null;
        for (;;) {
            const select = table.model === 'relational' ? [...columns.map(quote), ...(rowid ? ['rowid'] : [])].join(', ') : '*';
            const params: { [key: string]: Value } = { $limit: size };
            let after = '';
            if (last) {
                if (table.model === 'document') after = `WHERE id > type::record('${table.name.replaceAll("'", "''")}', $k0)`;
                else if (rowid) after = 'WHERE rowid > $k0';
                else after = `WHERE ${keys.map((_, i) => `(${[...keys.slice(0, i).map((key, j) => `${quote(key)} = $k${j}`), `${quote(keys[i]!)} > $k${i}`].join(' AND ')})`).join(' OR ')}`;
                last.forEach((value, i) => { params[`$k${i}`] = value; });
            }
            let page;
            try { page = (await read([{ rql: `SELECT ${select} FROM ${name} ${after} ORDER BY ${order} LIMIT $limit`, params }], sequence)).results[0]!; }
            catch (error) {
                // The page is too large for one response, so read fewer rows.
                if (error instanceof ClientError && (error.code === 'RDB_LIMIT' || error.code === 'RDB_RESULT_TOO_LARGE') && !isClientFull(error) && size > 1) { size = Math.max(1, Math.floor(size / 2)); continue; }
                throw error;
            }
            const rows = page.rows.map(row => table.model === 'relational'
                ? json(row.slice(0, columns.length).map((value, column) => encodeValue(redacted.has(columns[column]!) ? null : value as Value)))
                : json(encodeValue(row[0] as Value)));
            if (rows.length) yield `${count ? ',' : ''}${rows.join(',')}`;
            count += rows.length;
            const end = page.rows.at(-1);
            if (end) {
                if (table.model === 'document') last = [((end[0] as { id: RecordId }).id).key as Value];
                else if (rowid) last = [end[columns.length] as Value];
                else last = keys.map(key => end[columns.indexOf(key)] as Value);
            }
            if (page.rows.length < size) break;
        }
        yield ']}';
    }
    yield ']}\n';
}

const HOST: ReadonlySet<string> = new Set(HOST_TABLES);

export function quote(name: string): string {
    return /^[a-z_][a-z0-9_]*$/.test(name) ? name : `"${name.replaceAll('"', '""')}"`;
}
