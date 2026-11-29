/**
 * The job and notification ledgers on RomeDB (requests.md A1): a CMS project keeps them in its
 * RomeDB database through `rqlDatabase`, with no D1 binding. The stores take the facade as it is.
 */
import { describe, expect, it } from 'vitest';
import { rqlDatabase, rqlStatement } from '@cossackframework/romedb';
import { createJobRuntime, createSqlJobOutbox, createSqlJobStore, defineJob, jobOutboxSchema, jobStateSchema, LocalJobAdapter, type JobStateDatabase } from '@cossackframework/core/jobs';
import { input } from '@cossackframework/core';
import { createSqlNotificationStore, notificationStateSchema, type NotificationStateDatabase } from '@cossackframework/core/notifications';
import { live, romedbService } from './helpers';

const KEY = 'b'.repeat(64);

describe.skipIf(!live)('job ledger on RomeDB', () => {
    const service = romedbService();

    it('creates its tables on first use and runs the job and notification stores', async () => {
        const ledger = rqlDatabase(service.database(), { kind: 'jobs', schema: [
            jobStateSchema,
            'CREATE TABLE IF NOT EXISTS cossack_job_receipts (key TEXT PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, value TEXT NOT NULL)',
            notificationStateSchema,
        ] });
        // No cast: the facade is what the stores take.
        const jobsDatabase: JobStateDatabase = ledger;
        const notificationsDatabase: NotificationStateDatabase = ledger;
        const jobs = createSqlJobStore(jobsDatabase);
        const claim = await jobs.claim(KEY, { job: 'record', now: 1_000, leaseMs: 60_000, attempt: 1 });
        expect(claim).toMatchObject({ status: 'acquired', attempt: 1 });
        expect(await jobs.claim(KEY, { job: 'record', now: 2_000, leaseMs: 60_000, attempt: 2 })).toMatchObject({ status: 'busy' });
        expect(await jobs.complete(KEY, (claim as { token: string }).token, 3_000)).toBe(true);
        expect(await jobs.inspect({ status: 'completed' })).toEqual([expect.objectContaining({ key: KEY, status: 'completed', attempt: 1 })]);
        // The example job's receipt: one per key.
        for (let i = 0; i < 2; i++) await ledger.prepare('INSERT INTO cossack_job_receipts (key,tenant,actor,value) VALUES (?,?,?,?) ON CONFLICT (key) DO NOTHING').bind(KEY, 't', 'a', 'v').run();
        expect((await ledger.prepare('SELECT count(*) AS n FROM cossack_job_receipts').bind().first<{ n: number }>())?.n).toBe(1);

        const notifications = createSqlNotificationStore(notificationsDatabase);
        const value = { id: 'n1', key: 'a'.repeat(64), recipient: { tenantId: 't', userId: 'u' }, channel: 'in-app' as const, template: 'notice', data: { title: 'Hi', body: 'There' },
            status: 'queued' as const, attempt: 0, read: false, createdAt: 1_000, updatedAt: 1_000 };
        const first = await notifications.insert(value as never);
        expect(first.created).toBe(true);
        expect((await notifications.insert(value as never)).created).toBe(false);
        expect(await notifications.get('n1')).toMatchObject({ id: 'n1', status: 'queued', read: false });
    });

    it('saves a job in the batch that writes the data, and sends it once the batch committed', async () => {
        const db = service.database();
        const ledger = rqlDatabase(db, { kind: 'jobs', schema: [jobStateSchema, jobOutboxSchema, 'CREATE TABLE IF NOT EXISTS outbox_orders (id TEXT PRIMARY KEY)'] });
        await ledger.prepare('SELECT 1').bind().first();
        const adapter = new LocalJobAdapter(Date.now());
        const runtime = createJobRuntime({
            jobs: { receipt: defineJob({ schema: input.object({ order: input.string({ required: true }) }), handle() {} }) },
            adapter, store: createSqlJobStore(ledger), outbox: createSqlJobOutbox(ledger), namespace: 'tests', now: adapter.now,
        });
        // A batch that fails writes neither the order nor its job.
        const lost = await runtime.prepare('receipt', { order: 'lost' }, { scope: {}, idempotencyKey: 'order:lost' });
        await expect(db.write([
            { rql: 'INSERT INTO outbox_orders (id) VALUES ($id)', params: { $id: 'lost' } },
            ...lost.statements.map(rqlStatement),
            { rql: 'INSERT INTO outbox_orders (id) VALUES ($id)', params: { $id: 'lost' } },
        ])).rejects.toThrow();
        expect(await runtime.deliver(lost)).toEqual({ sent: 0, failed: 0 });

        const kept = await runtime.prepare('receipt', { order: 'kept' }, { scope: {}, idempotencyKey: 'order:kept' });
        await db.write([{ rql: 'INSERT INTO outbox_orders (id) VALUES ($id)', params: { $id: 'kept' } }, ...kept.statements.map(rqlStatement)]);
        expect(await runtime.deliver(kept)).toEqual({ sent: 1, failed: 0 });
        expect(adapter.snapshot().map(item => item.envelope)).toMatchObject([{ id: kept.id, job: 'receipt', payload: { order: 'kept' } }]);
        expect(await adapter.drain(runtime)).toEqual([{ status: 'completed' }]);
        expect((await ledger.prepare('SELECT count(*) AS n FROM cossack_job_outbox').bind().first<{ n: number }>())?.n).toBe(0);

        // A request that stopped after its commit leaves the job for the schedule.
        const left = await runtime.prepare('receipt', { order: 'left' }, { scope: {}, idempotencyKey: 'order:left' });
        await db.write(left.statements.map(rqlStatement));
        expect(await runtime.deliverPending()).toEqual({ sent: 1, failed: 0 });
        expect(await runtime.deliverPending()).toEqual({ sent: 0, failed: 0 });
    });
});
