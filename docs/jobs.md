---
title: "Background jobs"
description: "Run work after the response with Cloudflare Queues, retries and a job ledger."
---

# Background jobs

A job is a named function with a validated JSON payload. It runs outside the request, on a queue. A table called the ledger records each job, so that a job that already ran does not run again.

On Cloudflare, run `cossack add jobs`. It adds a queue, a D1 database for the ledger and `src/jobs/index.ts`. Create the database:

```sh
pnpm exec cf d1 create --name my-app-job-state
```

Put its ID in `cloudflare.config.ts`, because the next command needs it:

```ts
JOB_STATE: bindings.d1({ name: 'my-app-job-state', id: '<DATABASE_ID>' }),
```

Then apply the ledger migrations to the local database:

```sh
pnpm exec cf d1 migrations apply <DATABASE_ID> --local --dir src/jobs/migrations
```

Send a job from server code:

```ts
await createJobs(env).dispatch('record', { value: 'report-ready' }, {
  scope: { tenantId, actorId: userId },
  idempotencyKey: 'report:42',
  delaySeconds: 10,
});
```

`createJobs` comes from your `src/jobs`. Take the IDs in `scope` from the signed-in user, not from the request body. The handler must check again that this user may do the work, because an ID in a job gives no permission.

Before you deploy, run the same command without `--local`. The deployment creates the queue. `JOB_NAMESPACE` must be different for each application or mode that shares a ledger.

## Define a job

```ts
import { input } from '@cossackframework/core/input';
import { createJobRuntime, createCloudflareJobAdapter, createSqlJobStore, defineJob } from '@cossackframework/core/jobs';

export const createJobs = (env: Env) => createJobRuntime({
  namespace: env.JOB_NAMESPACE,
  adapter: createCloudflareJobAdapter(env.JOBS),
  store: createSqlJobStore(env.JOB_STATE),
  jobs: {
    sendReceipt: defineJob({
      schema: input.object({ orderId: input.string({ required: true }) }),
      maxAttempts: 3, retryDelaySeconds: 10,
      async handle(payload, context) {
        const client = await openReceiptClient(context.scope.tenantId);
        context.onCleanup(() => client.close());
        await client.send(payload.orderId, { idempotencyKey: context.key });
      },
    }),
  },
});
```

The Worker entry passes the queue to the runtime: `queue(batch, env) { return createJobs(env).queue(batch); }`.

| Option | Default | Limit |
| :--- | :--- | :--- |
| `maxAttempts` (job) | 3 | 1 to 100 |
| `retryDelaySeconds` (job) | 5 | 1 to 86,400 |
| `leaseMs` (runtime) | 15 minutes | 1 second to 1 day |
| `delaySeconds` (dispatch) | 0 | 0 to 86,400 |
| Payload | | 120 KiB of JSON |

Do not put secrets in a payload. Make `leaseMs` longer than the longest job, including its cleanup. After the lease ends, another worker can start the same job.

The retry limit of the queue must be higher than `maxAttempts`. Otherwise the queue can drop a job before the runtime records the failure.

## A job can run twice

The queue delivers a message at least once. If a worker stops after an external call but before it records the result, the job runs again. Make the work safe to repeat:

- Pass `context.key` to services that accept an idempotency key.
- For a database write, save `context.key` in a receipt table in the same transaction.

`context.key` depends on the namespace, the job name, the scope and your `idempotencyKey`. A second dispatch with the same values is the same job, even with another payload. Without an `idempotencyKey`, every dispatch is a new job.

## Jobs in the same write as the data

`dispatch()` and the database write are separate requests, so one can succeed without the other. To prevent this, save the job in the same batch as the data and send it after the commit. The saved jobs are in the table `cossack_job_outbox`.

Create the table with `jobOutboxSchema` in a migration, and give the runtime an outbox in the database that holds the data:

```ts
import { createJobRuntime, createSqlJobOutbox } from '@cossackframework/core/jobs';

const jobs = createJobRuntime({ jobs: registry, adapter, store, namespace, outbox: createSqlJobOutbox(env.DB) });
```

Then prepare the job, run its statements with the data, and deliver it:

```ts
const job = await jobs.prepare('sendReceipt', { orderId }, { scope, idempotencyKey: `order:${orderId}` });
await env.DB.batch([
    env.DB.prepare('INSERT INTO orders (id, total) VALUES (?, ?)').bind(orderId, total),
    ...job.statements.map(statement => env.DB.prepare(statement.sql).bind(...statement.params)),
]);
ctx.waitUntil(jobs.deliver(job));
```

On RomeDB, convert the statements with `rqlStatement()`:

```ts
import { rqlStatement } from '@cossackframework/romedb';

await db.write([
    { rql: 'INSERT INTO orders (id, total) VALUES ($id, $total)', params: { $id: orderId, $total: total } },
    ...job.statements.map(rqlStatement),
]);
ctx.waitUntil(jobs.deliver(job));
```

Each `deliver()` also sends up to ten older jobs that were not sent. To send the rest, call `deliverPending()` on a schedule. Its `limit` is 20 by default and 100 at most.

```ts
async scheduled(controller, env, ctx) {
    ctx.waitUntil(createJobs(env).deliverPending({ limit: 50 }));
}
```

RomeDB Cloud stops an idle database after 10 minutes, and each sweep counts as use. Run the sweep every 15 minutes there (`*/15 * * * *`).

`ctx.waitUntil()` ends 30 seconds after the response, so do not save more jobs in one request than it can send in that time. If a send fails, the job stays in the table and a later delivery tries again after 60 seconds.

## Failures

Throw `PermanentJobError` to stop the retries. Any other error causes a retry until `maxAttempts`. Cleanup functions run in reverse order, also after an error.

`await jobs.inspect({ status: 'failed', limit: 100 })` lists the failed jobs with a code and the next step. `limit` is 100 by default and 1000 at most. The optional `logger` of the runtime receives the same events.

| Code | Meaning |
| :--- | :--- |
| `JOB_PAYLOAD_INVALID` | The payload or the job name is not valid. The handler did not run |
| `JOB_TRANSIENT_FAILURE` | The handler threw an error. The job runs again |
| `JOB_PERMANENT_FAILURE` | The handler threw `PermanentJobError` |
| `JOB_RETRY_EXHAUSTED` | All attempts are used |
| `JOB_CLEANUP_FAILED` | The work succeeded but a cleanup function failed. The job does not run again |
| `JOB_SEND_FAILED` | The queue refused a job from the outbox. It is sent again later |
| `JOB_OUTBOX_FAILED` | The job was sent but its row was not removed. It is sent again, and the second copy is ignored |

The ledger keeps finished jobs until you delete them. After you delete a row, the same key can run again.

### The ledger in a CMS project

A CMS project keeps the ledger in its RomeDB database. `cossack add jobs` creates `src/jobs/ledger.ts` for this, and there is no migration to apply.

To use another RomeDB database, wrap it with `rqlDatabase`:

```ts
import { createRomeDB, rqlDatabase } from '@cossackframework/romedb';
import { createSqlJobStore, jobStateSchema } from '@cossackframework/framework/jobs';

const ledger = rqlDatabase(createRomeDB({ url, token, pending }), { kind: 'jobs', schema: jobStateSchema });
const store = createSqlJobStore(ledger);
```

## Other queues and tests

`cossack add jobs` supports only Cloudflare. For another platform, write your own adapter (`publish`) and use `createSqlJobStore` with a database that has the `prepare().bind()` API of D1, or implement `JobStore`.

In tests, use `LocalJobAdapter` and `MemoryJobStore`, which keep everything in memory:

```ts
const adapter = new LocalJobAdapter();
const jobs = createJobRuntime({ namespace: 'test', adapter, store: new MemoryJobStore(), now: adapter.now, jobs: registry });

await jobs.dispatch('sendReceipt', { orderId: 'order-123' }, { scope: { tenantId: 't1', actorId: 'u1' }, delaySeconds: 30 });
adapter.advance(30);
await adapter.drain(jobs);
```
