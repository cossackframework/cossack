import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createD1JobStore, createSqlJobOutbox, jobOutboxSchema, jobStateSchema, type JobStateDatabase } from '../src/jobs/d1-store';
const key = 'a'.repeat(64);
function binding(database: DatabaseSync): JobStateDatabase {
    return { prepare(sql) { return { bind(...values) { const statement = database.prepare(sql); return {
        async first<T>() { return (statement.get(...values) ?? null) as T | null; },
        async all<T>() { return { results: statement.all(...values) as T[] }; },
        async run() { return { meta: { changes: Number(statement.run(...values).changes) } }; },
    }; } }; } };
}
const claim = { now: 1000, leaseMs: 2000, job: 'send-report', attempt: 1 };
describe('durable D1 job ledger SQL', () => {
    it('atomically admits one overlapping claimant and fences old tokens after expiry', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobStateSchema);
        try {
            const store = createD1JobStore(binding(db));
            const claims = await Promise.all([store.claim(key, claim), store.claim(key, claim)]);
            expect(claims.map(value => value.status)).toEqual(['acquired', 'busy']);
            const first = claims[0]; if (first.status !== 'acquired') throw Error('Missing claim');
            const second = await store.claim(key, { ...claim, now: 3001 });
            expect(second).toMatchObject({ status: 'acquired', attempt: 2 });
            if (second.status !== 'acquired') throw Error('Missing second claim');
            expect(await store.complete(key, first.token, 3002)).toBe(false);
            expect(await store.complete(key, second.token, 3002)).toBe(true);
            expect(await store.claim(key, { ...claim, now: 9000 })).toEqual({ status: 'completed' });
        } finally { db.close(); }
    });
    it('retains terminal completion across fresh connection and store instances', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'cossack-job-state-')); const file = join(directory, 'state.sqlite');
        let db = new DatabaseSync(file);
        try {
            db.exec(jobStateSchema); const store = createD1JobStore(binding(db)); const acquired = await store.claim(key, claim);
            if (acquired.status !== 'acquired') throw Error('Missing claim');
            expect(await store.complete(key, acquired.token, 1001)).toBe(true); db.close(); db = new DatabaseSync(file);
            expect(await createD1JobStore(binding(db)).claim(key, { ...claim, now: 9999 })).toEqual({ status: 'completed' });
        } finally { db.close(); await rm(directory, { recursive: true, force: true }); }
    });
    it('owns attempt counts and exposes only actionable structural failure state', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobStateSchema);
        try {
            const store = createD1JobStore(binding(db)); const first = await store.claim(key, { ...claim, attempt: 999 });
            expect(first).toMatchObject({ status: 'acquired', attempt: 1 }); if (first.status !== 'acquired') throw Error('Missing claim');
            expect(await store.fail(key, first.token, { terminal: false, now: 1001, retryAt: 1002, code: 'JOB_TRANSIENT_FAILURE', action: 'inspect-handler-and-provider' })).toBe(true);
            const second = await store.claim(key, { ...claim, now: 1002, attempt: 1 });
            expect(second).toMatchObject({ status: 'acquired', attempt: 2 }); if (second.status !== 'acquired') throw Error('Missing claim');
            expect(await store.fail(key, first.token, { terminal: true, now: 1003, retryAt: 1003, code: 'JOB_PERMANENT_FAILURE', action: 'fix-handler-and-dispatch-new-key' })).toBe(false);
            expect(await store.fail(key, second.token, { terminal: true, now: 1004, retryAt: 1004, code: 'JOB_RETRY_EXHAUSTED', action: 'fix-handler-and-dispatch-new-key' })).toBe(true);
            expect(await store.claim(key, { ...claim, now: 9000 })).toEqual({ status: 'failed' });
            expect(await store.inspect({ status: 'failed' })).toEqual([{ key, job: 'send-report', status: 'failed', attempt: 2, updatedAt: 1004, code: 'JOB_RETRY_EXHAUSTED', action: 'fix-handler-and-dispatch-new-key' }]);
        } finally { db.close(); }
    });
    it('inspection performs no schema setup writes and validates bounded options', async () => {
        const db = new DatabaseSync(':memory:');
        try {
            const store = createD1JobStore(binding(db)); await expect(store.inspect()).rejects.toThrow();
            expect(db.prepare("SELECT name FROM sqlite_master WHERE name='cossack_jobs'").get()).toBeUndefined();
            await expect(store.inspect({ limit: 1001 })).rejects.toThrow('Invalid job inspection');
            await expect(store.claim('not-a-key', claim)).rejects.toThrow('runtime-generated');
        } finally { db.close(); }
    });
});
it('retains retry backoff through fresh connections and does not count early duplicate deliveries', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cossack-job-backoff-')); const file = join(directory, 'state.sqlite');
    let db = new DatabaseSync(file);
    try {
        db.exec(jobStateSchema); let store = createD1JobStore(binding(db)); const first = await store.claim(key, claim);
        if (first.status !== 'acquired') throw Error('Missing claim');
        await store.fail(key, first.token, { terminal: false, now: 1001, retryAt: 7001, code: 'JOB_TRANSIENT_FAILURE', action: 'inspect-handler-and-provider' });
        expect(await store.claim(key, { ...claim, now: 1002 })).toEqual({ status: 'busy', retryAfterSeconds: 6 });
        db.close(); db = new DatabaseSync(file); store = createD1JobStore(binding(db));
        expect(await store.claim(key, { ...claim, now: 6000 })).toEqual({ status: 'busy', retryAfterSeconds: 2 });
        expect((await store.inspect())[0]?.attempt).toBe(1);
        expect(await store.claim(key, { ...claim, now: 7001 })).toMatchObject({ status: 'acquired', attempt: 2 });
    } finally { db.close(); await rm(directory, { recursive: true, force: true }); }
});

describe('durable job outbox SQL', () => {
    const envelope = (id: string, k: string) => ({ version: 1 as const, namespace: 'staging', id, job: 'send-report', key: k, scope: {}, payload: { value: id }, createdAt: 1000 });
    const keys = ['a', 'b', 'c'].map(letter => letter.repeat(64));
    function save(db: DatabaseSync, outbox: ReturnType<typeof createSqlJobOutbox>, k: string, createdAt: number, runAt = createdAt) {
        for (const statement of outbox.statements({ key: k, envelope: envelope(k.slice(0, 4), k), runAt, createdAt })) db.prepare(statement.sql).run(...statement.params);
    }
    it('commits or rolls back a job with the data of the same transaction', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobOutboxSchema); db.exec('CREATE TABLE orders (id TEXT PRIMARY KEY)');
        try {
            const outbox = createSqlJobOutbox(binding(db));
            db.exec('BEGIN'); db.prepare('INSERT INTO orders (id) VALUES (?)').run('lost'); save(db, outbox, keys[0]!, 1000); db.exec('ROLLBACK');
            expect((await outbox.claim({ now: 2000, leaseMs: 1000, limit: 10, keys: [keys[0]!] })).entries).toEqual([]);
            db.exec('BEGIN'); db.prepare('INSERT INTO orders (id) VALUES (?)').run('kept'); save(db, outbox, keys[0]!, 1000, 31_000); db.exec('COMMIT');
            // The same key saved again changes nothing.
            save(db, outbox, keys[0]!, 5000);
            const claim = await outbox.claim({ now: 2000, leaseMs: 1000, limit: 10, keys: [keys[0]!] });
            expect(claim.entries).toEqual([{ key: keys[0], envelope: envelope('aaaa', keys[0]!), runAt: 31_000 }]);
            expect(await outbox.sent([keys[0]!], 'another-token')).toBe(0);
            expect(await outbox.sent([keys[0]!], claim.token)).toBe(1);
            expect(db.prepare('SELECT count(*) AS rows FROM cossack_job_outbox').get()).toEqual({ rows: 0 });
        } finally { db.close(); }
    });
    it('gives each row to one claimant until its lease ends, oldest first', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobOutboxSchema);
        try {
            const outbox = createSqlJobOutbox(binding(db));
            save(db, outbox, keys[2]!, 1000); save(db, outbox, keys[0]!, 2000); save(db, outbox, keys[1]!, 3000);
            const [first, second] = await Promise.all([outbox.claim({ now: 4000, leaseMs: 1000, limit: 2 }), outbox.claim({ now: 4000, leaseMs: 1000, limit: 2 })]);
            expect(first.entries.map(entry => entry.key)).toEqual([keys[2], keys[0]]);
            expect(second.entries.map(entry => entry.key)).toEqual([keys[1]]);
            expect((await outbox.claim({ now: 4999, leaseMs: 1000, limit: 10 })).entries).toEqual([]);
            expect((await outbox.claim({ now: 4999, leaseMs: 1000, limit: 10, keys })).entries).toEqual([]);
            // A lease that ended gives the row to the next claimant and fences the old token.
            const third = await outbox.claim({ now: 5000, leaseMs: 1000, limit: 10, before: 2000 });
            expect(third.entries.map(entry => entry.key)).toEqual([keys[2], keys[0]]);
            expect(await outbox.sent([keys[2]!], first.token)).toBe(0);
            expect(await outbox.sent([keys[2]!, keys[0]!], third.token)).toBe(2);
        } finally { db.close(); }
    });
    it('removes the rows of a claim in one write for each 50 rows', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobOutboxSchema);
        try {
            const writes: string[] = [];
            const inner = binding(db);
            const outbox = createSqlJobOutbox({ prepare(sql) { if (sql.startsWith('DELETE')) writes.push(sql); return inner.prepare(sql); } });
            const many = Array.from({ length: 100 }, (_, index) => index.toString(16).padStart(64, '0'));
            many.forEach((k, index) => save(db, outbox, k, 1000 + index));
            const claim = await outbox.claim({ now: 5000, leaseMs: 1000, limit: 100 });
            expect(claim.entries).toHaveLength(100);
            expect(await outbox.sent(many, claim.token)).toBe(100);
            expect(writes).toHaveLength(2);
            expect(db.prepare('SELECT count(*) AS rows FROM cossack_job_outbox').get()).toEqual({ rows: 0 });
        } finally { db.close(); }
    });
    it('claims rows that no delivery tried before rows whose lease ended', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobOutboxSchema);
        try {
            const outbox = createSqlJobOutbox(binding(db));
            save(db, outbox, keys[0]!, 1000);
            // The oldest row was claimed and its send failed: its lease ends at 3000.
            expect((await outbox.claim({ now: 2000, leaseMs: 1000, limit: 1 })).entries).toHaveLength(1);
            save(db, outbox, keys[1]!, 2500);
            const next = await outbox.claim({ now: 4000, leaseMs: 1000, limit: 1 });
            expect(next.entries.map(entry => entry.key)).toEqual([keys[1]]);
            expect((await outbox.claim({ now: 4000, leaseMs: 1000, limit: 1 })).entries.map(entry => entry.key)).toEqual([keys[0]]);
        } finally { db.close(); }
    });
    it('reads only when nothing is due, and validates its input', async () => {
        const db = new DatabaseSync(':memory:'); db.exec(jobOutboxSchema);
        try {
            const writes: string[] = [];
            const inner = binding(db);
            const outbox = createSqlJobOutbox({ prepare(sql) { if (!/^SELECT/.test(sql)) writes.push(sql); return inner.prepare(sql); } });
            expect((await outbox.claim({ now: 1000, leaseMs: 1000, limit: 10 })).entries).toEqual([]);
            expect(writes).toEqual([]);
            await expect(outbox.claim({ now: 1000, leaseMs: 1000, limit: 101 })).rejects.toThrow('Invalid job outbox claim');
            await expect(outbox.claim({ now: 1000, leaseMs: 1000, limit: 1, keys: ['not-a-key'] })).rejects.toThrow('runtime-generated');
            expect(() => outbox.statements({ key: 'not-a-key', envelope: envelope('x', keys[0]!), runAt: 1, createdAt: 1 })).toThrow('runtime-generated');
        } finally { db.close(); }
    });
});
