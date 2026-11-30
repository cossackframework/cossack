import type { JobClaim, JobClaimOptions, JobEnvelope, JobFailureCode, JobInspection, JobOutbox, JobOutboxEntry, JobStore } from './contracts';

/**
 * Narrow structural SQL interface with D1's `prepare().bind()` shape. D1 bindings satisfy
 * it, and so does `rqlDatabase()` from `@cossackframework/romedb`.
 */
export interface JobStateDatabase {
    prepare(sql: string): {
        bind(...values: (string | number | null)[]): {
            first<T>(): Promise<T | null>;
            all<T>(): Promise<{ results: T[] }>;
            run(): Promise<{ meta: { changes?: number } }>;
        };
    };
}
/** Apply explicitly during setup/migration, never during read-only inspection. */
export const jobStateSchema = `CREATE TABLE IF NOT EXISTS cossack_jobs (
    key TEXT PRIMARY KEY, job TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('running','retrying','completed','failed')),
    attempt INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    lease_until INTEGER NOT NULL, token TEXT NOT NULL,
    code TEXT, action TEXT
);
CREATE INDEX IF NOT EXISTS cossack_jobs_status ON cossack_jobs(status, updated_at);`;
interface StateRow {
    key: string; job: string; status: JobInspection['status']; attempt: number;
    updated_at: number; lease_until: number; code: JobFailureCode | null; action: JobInspection['action'] | null;
}
function assertKey(key: string): void {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new TypeError('Job state requires a runtime-generated key.');
}
/** Durable atomic ledger shared across Worker instances. Terminal keys persist until
 * an application-owned retention migration removes them. Expired running leases
 * can be reclaimed; external side effects must independently honor idempotency. */
export function createSqlJobStore(database: JobStateDatabase): JobStore {
    if (!database || typeof database.prepare !== 'function') throw new TypeError('A job state database is required.');
    return {
        durability: 'durable',
        async claim(key: string, options: JobClaimOptions): Promise<JobClaim> {
            assertKey(key);
            if (!Number.isSafeInteger(options.now) || !Number.isSafeInteger(options.leaseMs) || options.leaseMs <= 0 ||
                !/^[A-Za-z0-9_.-]{1,128}$/.test(options.job)) throw new TypeError('Invalid job state claim.');
            const token = crypto.randomUUID();
            const acquired = await database.prepare(`INSERT INTO cossack_jobs
                (key,job,status,attempt,updated_at,lease_until,token) VALUES (?,?,'running',1,?,?,?)
                ON CONFLICT(key) DO UPDATE SET status='running', attempt=cossack_jobs.attempt+1,
                updated_at=excluded.updated_at, lease_until=excluded.lease_until, token=excluded.token, code=NULL, action=NULL
                WHERE cossack_jobs.status IN ('retrying','running') AND cossack_jobs.lease_until<=excluded.updated_at
                RETURNING attempt`).bind(key, options.job, options.now, options.now + options.leaseMs, token).first<{ attempt: number }>();
            if (acquired) return { status: 'acquired', token, attempt: acquired.attempt };
            const row = await database.prepare('SELECT status,lease_until FROM cossack_jobs WHERE key=?').bind(key).first<Pick<StateRow, 'status' | 'lease_until'>>();
            if (row?.status === 'completed' || row?.status === 'failed') return { status: row.status };
            return { status: 'busy', retryAfterSeconds: Math.max(1, Math.min(86400, Math.ceil(((row?.lease_until ?? options.now + 1000) - options.now) / 1000))) };
        },
        async complete(key, token, now) {
            assertKey(key);
            const result = await database.prepare("UPDATE cossack_jobs SET status='completed',updated_at=?,lease_until=0,code=NULL,action=NULL WHERE key=? AND token=? AND status='running'").bind(now, key, token).run();
            return result.meta.changes === 1;
        },
        async fail(key, token, failure) {
            assertKey(key);
            const result = await database.prepare("UPDATE cossack_jobs SET status=?,updated_at=?,lease_until=?,code=?,action=? WHERE key=? AND token=? AND status='running'")
                .bind(failure.terminal ? 'failed' : 'retrying', failure.now, failure.terminal ? 0 : failure.retryAt, failure.code, failure.action, key, token).run();
            return result.meta.changes === 1;
        },
        async inspect(options = {}) {
            const limit = options.limit ?? 100;
            if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || options.status !== undefined && !['running','retrying','completed','failed'].includes(options.status)) throw new TypeError('Invalid job inspection options.');
            const filtered = options.status !== undefined;
            const sql = `SELECT key,job,status,attempt,updated_at,code,action FROM cossack_jobs ${filtered ? 'WHERE status=? ' : ''}ORDER BY updated_at DESC,key LIMIT ?`;
            const rows = await database.prepare(sql).bind(...(filtered ? [options.status!, limit] : [limit])).all<StateRow>();
            return rows.results.map(row => ({ key: row.key, job: row.job, status: row.status, attempt: row.attempt,
                updatedAt: row.updated_at, ...(row.code ? { code: row.code } : {}), ...(row.action ? { action: row.action } : {}) }));
        },
    };
}

/** The same ledger on a D1 binding. */
export const createD1JobStore = createSqlJobStore;

/** The outbox table. Create it in the database that holds the application's data: a job
 * commits with the data only when both are in one database. Apply it during setup or in
 * a migration. A row holds the job's payload until the job is sent, then the row is deleted. */
export const jobOutboxSchema = `CREATE TABLE IF NOT EXISTS cossack_job_outbox (
    key TEXT PRIMARY KEY, envelope TEXT NOT NULL,
    run_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
    lease_until INTEGER NOT NULL, token TEXT
);
CREATE INDEX IF NOT EXISTS cossack_job_outbox_due ON cossack_job_outbox(lease_until, created_at);`;
interface OutboxRow { key: string; envelope: string; run_at: number; }
/** The outbox on a D1 binding, or on `rqlDatabase()` from `@cossackframework/romedb`. */
export function createSqlJobOutbox(database: JobStateDatabase): JobOutbox {
    if (!database || typeof database.prepare !== 'function') throw new TypeError('A job outbox database is required.');
    return {
        durability: 'durable',
        statements(entry) {
            assertKey(entry.key);
            if (!Number.isSafeInteger(entry.runAt) || !Number.isSafeInteger(entry.createdAt)) throw new TypeError('Invalid job outbox entry.');
            return [{
                sql: 'INSERT INTO cossack_job_outbox (key,envelope,run_at,created_at,lease_until) VALUES (?,?,?,?,0) ON CONFLICT(key) DO NOTHING',
                params: [entry.key, JSON.stringify(entry.envelope), entry.runAt, entry.createdAt],
            }];
        },
        async claim(options) {
            if (!Number.isSafeInteger(options.now) || !Number.isSafeInteger(options.leaseMs) || options.leaseMs <= 0 ||
                !Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) throw new TypeError('Invalid job outbox claim.');
            const token = crypto.randomUUID();
            const until = options.now + options.leaseMs;
            let changes: number | undefined;
            if (options.keys) {
                if (!options.keys.length || options.keys.length > 100) throw new TypeError('Invalid job outbox claim.');
                options.keys.forEach(assertKey);
                changes = (await database.prepare(`UPDATE cossack_job_outbox SET token=?, lease_until=? WHERE lease_until<=? AND key IN (${options.keys.map(() => '?').join(',')})`)
                    .bind(token, until, options.now, ...options.keys).run()).meta.changes;
            } else {
                const before = options.before ?? options.now;
                // A run with nothing to send reads only. Rows that no delivery tried yet
                // (lease_until 0) go first, so rows whose send keeps failing do not hold them back.
                const due = await database.prepare('SELECT 1 AS due FROM cossack_job_outbox WHERE lease_until<=? AND created_at<=? LIMIT 1').bind(options.now, before).first<{ due: number }>();
                if (!due) return { token, entries: [] };
                changes = (await database.prepare(`UPDATE cossack_job_outbox SET token=?, lease_until=? WHERE key IN
                    (SELECT key FROM cossack_job_outbox WHERE lease_until<=? AND created_at<=? ORDER BY lease_until, created_at, key LIMIT ?)`)
                    .bind(token, until, options.now, before, options.limit).run()).meta.changes;
            }
            if (changes === 0) return { token, entries: [] };
            const rows = await database.prepare('SELECT key,envelope,run_at FROM cossack_job_outbox WHERE token=? ORDER BY created_at, key').bind(token).all<OutboxRow>();
            const entries: JobOutboxEntry[] = rows.results.map(row => ({ key: row.key, envelope: JSON.parse(row.envelope) as JobEnvelope, runAt: Number(row.run_at) }));
            return { token, entries };
        },
        async sent(keys, token) {
            keys.forEach(assertKey);
            let removed = 0;
            // 50 keys and the token stay under D1's 100 bound parameters, so a claim of 100
            // rows takes two writes at most.
            for (let start = 0; start < keys.length; start += 50) {
                const part = keys.slice(start, start + 50);
                const result = await database.prepare(`DELETE FROM cossack_job_outbox WHERE token=? AND key IN (${part.map(() => '?').join(',')})`).bind(token, ...part).run();
                removed += result.meta.changes ?? 0;
            }
            return removed;
        },
    };
}
