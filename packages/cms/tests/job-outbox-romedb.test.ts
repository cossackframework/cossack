/**
 * The job outbox on RomeDB (requests.md R11 and R14). These cases come from RomeDB Cloud's
 * review of 0.9.7: a batch that fails, a send that fails, a removal that fails, a delayed job,
 * 100 jobs in one write, deliveries that overlap, and a schedule run with nothing to send.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rqlDatabase, rqlStatement, type RomeDB } from '@cossackframework/romedb';
import { createJobRuntime, createSqlJobOutbox, createSqlJobStore, defineJob, jobOutboxSchema, jobStateSchema, type JobAdapter, type JobEnvelope, type JobInspection, type JobOutbox } from '@cossackframework/core/jobs';
import { input } from '@cossackframework/core';
import { live, romedbService } from './helpers';

const TABLE = 'outbox_orders';

describe.skipIf(!live)('job outbox on RomeDB', () => {
    const service = romedbService();
    let db: RomeDB;
    let ledger: ReturnType<typeof rqlDatabase>;
    let clock = Date.now();
    const sent: { envelope: JobEnvelope; delaySeconds: number }[] = [];
    let failSends = false;
    const adapter: JobAdapter = {
        durability: 'durable',
        async publish(envelope, options) { if (failSends) throw new Error('queue down'); sent.push({ envelope: structuredClone(envelope), delaySeconds: options.delaySeconds }); },
    };
    const handled: string[] = [];
    const events: JobInspection[] = [];
    const build = (outbox?: JobOutbox) => createJobRuntime({
        jobs: { receipt: defineJob({ schema: input.object({ order: input.string({ required: true }) }), handle(payload: { order: string }) { handled.push(payload.order); } }) },
        adapter, store: createSqlJobStore(ledger), outbox: outbox ?? createSqlJobOutbox(ledger), namespace: 'review', now: () => clock, logger: event => events.push(event),
    });
    const count = async () => (await ledger.prepare('SELECT count(*) AS n FROM cossack_job_outbox').bind().first<{ n: number }>())?.n;
    const order = (id: string) => ({ rql: `INSERT INTO ${TABLE} (id) VALUES ($id)`, params: { $id: id } });
    /** Counts the writes that `db` sends while `run` runs. */
    async function writesDuring<T>(run: () => Promise<T>): Promise<{ result: T; writes: number }> {
        let writes = 0; const write = db.write.bind(db);
        (db as { write: unknown }).write = (...args: unknown[]) => { writes++; return (write as (...a: unknown[]) => unknown)(...args); };
        try { return { result: await run(), writes }; } finally { (db as { write: unknown }).write = write; }
    }

    beforeAll(async () => {
        db = service.database();
        ledger = rqlDatabase(db, { kind: 'jobs', schema: [jobStateSchema, jobOutboxSchema, `CREATE TABLE IF NOT EXISTS ${TABLE} (id TEXT PRIMARY KEY)`] });
        await ledger.prepare('SELECT 1').bind().first();
    }, 120_000);
    afterAll(() => { failSends = false; });

    it('a failed batch saves neither the row nor the job', async () => {
        const runtime = build();
        const lost = await runtime.prepare('receipt', { order: 'lost' }, { scope: {}, idempotencyKey: 'order:lost' });
        await expect(db.write([order('lost'), ...lost.statements.map(rqlStatement), order('lost')])).rejects.toThrow();
        expect(await count()).toBe(0);
        expect(await runtime.deliver(lost)).toEqual({ sent: 0, failed: 0 });
        expect(sent).toHaveLength(0);
    }, 120_000);

    it('a committed batch sends its job once, and the consumer runs it once', async () => {
        const runtime = build();
        const kept = await runtime.prepare('receipt', { order: 'kept' }, { scope: { tenantId: 't1' }, idempotencyKey: 'order:kept' });
        await db.write([order('kept'), ...kept.statements.map(rqlStatement)]);
        expect(await count()).toBe(1);
        expect(await runtime.deliver(kept)).toEqual({ sent: 1, failed: 0 });
        expect(await runtime.deliver(kept)).toEqual({ sent: 0, failed: 0 });
        expect(sent.map(item => item.envelope.id)).toEqual([kept.id]);
        expect(await runtime.consume(sent[0]!.envelope)).toEqual({ status: 'completed' });
        expect(await runtime.consume(sent[0]!.envelope, 2)).toEqual({ status: 'duplicate' });
        expect(handled).toEqual(['kept']);
        expect(await count()).toBe(0);
    }, 120_000);

    it('one idempotency key saves one row, and the first payload wins', async () => {
        const runtime = build(); sent.length = 0;
        const first = await runtime.prepare('receipt', { order: 'first' }, { scope: {}, idempotencyKey: 'order:same' });
        const second = await runtime.prepare('receipt', { order: 'second' }, { scope: {}, idempotencyKey: 'order:same' });
        expect(second.key).toBe(first.key);
        await db.write(first.statements.map(rqlStatement));
        await db.write(second.statements.map(rqlStatement));
        expect(await count()).toBe(1);
        expect(await runtime.deliver([first, second])).toEqual({ sent: 1, failed: 0 });
        expect(sent.map(item => item.envelope.payload)).toEqual([{ order: 'first' }]);
    }, 120_000);

    it('a send that fails is logged, keeps the row for the lease, then the schedule sends it', async () => {
        const runtime = build(); sent.length = 0; events.length = 0;
        const job = await runtime.prepare('receipt', { order: 'retry' }, { scope: {}, idempotencyKey: 'order:retry' });
        await db.write(job.statements.map(rqlStatement));
        failSends = true;
        expect(await runtime.deliver(job)).toEqual({ sent: 0, failed: 1 });
        failSends = false;
        expect(events).toEqual([expect.objectContaining({ key: job.key, job: 'receipt', code: 'JOB_SEND_FAILED' })]);
        expect(await count()).toBe(1);
        // The lease of the failed delivery still holds the row.
        expect(await runtime.deliverPending()).toEqual({ sent: 0, failed: 0 });
        clock += 61_000;
        expect(await runtime.deliverPending()).toEqual({ sent: 1, failed: 0 });
        expect(await count()).toBe(0);
    }, 120_000);

    it('a send whose row removal fails is sent again, and the ledger calls it a duplicate', async () => {
        const real = createSqlJobOutbox(ledger); let broken = true; sent.length = 0; events.length = 0;
        const runtime = build({ durability: 'durable', statements: entry => real.statements(entry), claim: options => real.claim(options),
            sent: (keys, token) => { if (broken) { broken = false; return Promise.reject(new Error('stopped')); } return real.sent(keys, token); } });
        const job = await runtime.prepare('receipt', { order: 'twice' }, { scope: {}, idempotencyKey: 'order:twice' });
        await db.write(job.statements.map(rqlStatement));
        expect(await runtime.deliver(job)).toEqual({ sent: 0, failed: 1 });
        expect(events).toEqual([expect.objectContaining({ key: job.key, code: 'JOB_OUTBOX_FAILED' })]);
        expect(sent).toHaveLength(1);
        clock += 61_000;
        expect(await runtime.deliverPending()).toEqual({ sent: 1, failed: 0 });
        expect(sent).toHaveLength(2);
        expect(await runtime.consume(sent[0]!.envelope)).toEqual({ status: 'completed' });
        expect(await runtime.consume(sent[1]!.envelope)).toEqual({ status: 'duplicate' });
        expect(await count()).toBe(0);
    }, 120_000);

    it('a delayed job goes to the queue with the delay that is left', async () => {
        const runtime = build(); sent.length = 0;
        const job = await runtime.prepare('receipt', { order: 'later' }, { scope: {}, delaySeconds: 3600 });
        await db.write(job.statements.map(rqlStatement));
        clock += 600_000;
        expect(await runtime.deliverPending()).toEqual({ sent: 1, failed: 0 });
        expect(sent[0]!.delaySeconds).toBe(3000);
    }, 120_000);

    it('one write saves 100 jobs, and one delivery sends them in four writes', async () => {
        const runtime = build(); sent.length = 0;
        const jobs = await Promise.all(Array.from({ length: 100 }, (_, index) => runtime.prepare('receipt', { order: `bulk-${index}` }, { scope: {}, idempotencyKey: `bulk:${index}` })));
        await db.write([order('bulk'), ...jobs.flatMap(job => job.statements.map(rqlStatement))]);
        expect(await count()).toBe(100);
        // Two claims of 50 rows and one removal for each.
        const { result, writes } = await writesDuring(() => runtime.deliver(jobs));
        expect(result).toEqual({ sent: 100, failed: 0 });
        expect(writes).toBe(4);
        expect(new Set(sent.map(item => item.envelope.id)).size).toBe(100);
        expect(await count()).toBe(0);
    }, 300_000);

    it('deliveries that run at the same time send each job once', async () => {
        const runtime = build(); sent.length = 0;
        const jobs = await Promise.all(Array.from({ length: 30 }, (_, index) => runtime.prepare('receipt', { order: `race-${index}` }, { scope: {}, idempotencyKey: `race:${index}` })));
        await db.write(jobs.flatMap(job => job.statements.map(rqlStatement)));
        const reports = await Promise.allSettled([
            runtime.deliver(jobs), runtime.deliver(jobs), runtime.deliverPending({ limit: 100 }), runtime.deliverPending({ limit: 100 }),
            ...jobs.slice(0, 10).map(job => runtime.deliver(job)),
        ]);
        const total = reports.reduce((sum, report) => sum + (report.status === 'fulfilled' ? report.value.sent : 0), 0);
        // No job reaches the queue twice from deliveries that overlap.
        expect(new Set(sent.map(item => item.envelope.id)).size).toBe(sent.length);
        expect(total).toBe(sent.length);
        // What a refused delivery left is sent after the lease.
        clock += 61_000;
        const rest = await runtime.deliverPending({ limit: 100 });
        expect(rest.failed).toBe(0);
        expect(new Set(sent.map(item => item.envelope.id)).size).toBe(30);
        expect(await count()).toBe(0);
    }, 300_000);

    it('a schedule run with nothing to send writes nothing', async () => {
        const runtime = build();
        const { result, writes } = await writesDuring(() => runtime.deliverPending({ limit: 50 }));
        expect(result).toEqual({ sent: 0, failed: 0 });
        expect(writes).toBe(0);
    }, 120_000);
});
