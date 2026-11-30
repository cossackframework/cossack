# Background jobs

Jobs run independently of component `@Task` lifecycle methods. A job registry
defines validated JSON payloads and handlers. The runtime publishes work through
an adapter and records delivery ownership in an atomic store.

```ts
import { input } from '@cossackframework/core/input';
import {
  createJobRuntime, defineJob, LocalJobAdapter, MemoryJobStore,
} from '@cossackframework/core/jobs';

const adapter = new LocalJobAdapter();
const jobs = createJobRuntime({
  namespace: 'staging', adapter, store: new MemoryJobStore(), now: adapter.now,
  jobs: {
    sendReceipt: defineJob({
      schema: input.object({ orderId: input.string({ required: true }) }),
      maxAttempts: 3, retryDelaySeconds: 10,
      async handle(payload, context) {
        // Resolve credentials and facilities for this job, never from a retained request.
        const client = await openReceiptClient(context.scope.tenantId);
        context.onCleanup(() => client.close());
        await client.send(payload.orderId, { idempotencyKey: context.key });
      },
    }),
  },
});

await jobs.dispatch('sendReceipt', { orderId: 'order-123' }, {
  scope: { tenantId: 'tenant-1', actorId: 'user-1' },
  idempotencyKey: 'receipt:order-123', delaySeconds: 30,
});
adapter.advance(30);
await adapter.drain(jobs);
```

`openReceiptClient` above is an application-owned facility. Actor and tenant IDs
are explicit serialized context. The consumer must independently authorize the
actor and tenant against trusted application data. A serialized ID grants no
permission. Do not expose dispatch directly to untrusted browser payloads.
Do not place credentials in job payloads. Request objects, functions, accessors,
non-finite numbers, and cycles are rejected. Payloads are bounded to 120 KiB and validated at dispatch
and again before handling. Use JSON schemas without coercions that change on
each parse. Unknown names and invalid envelopes are acknowledged as permanent
invalid input and emit a fixed diagnostic. They do not invoke a handler.

Local tests use an explicit clock. `LocalJobAdapter` and `MemoryJobStore` retain
only process state. Their snapshots simulate runtime restarts for deterministic
tests. They provide no persistence after process loss.

## Cloudflare and durable storage

`createCloudflareJobAdapter(env.JOBS)` publishes through a structural Queues
binding. It requires an explicitly configured `JobStore` with
`durability: 'durable'`. The runtime never substitutes an in-memory store.
Expose `queue(batch) { return jobs.queue(batch); }` from the Worker entry and
await it. Bindings and the durable ledger belong to the selected environment.

Queues delivers at least once. A send resolves after Queues persists the message.
The adapter passes `contentType: 'json'` and an explicit dispatch delay between
0 and 86,400 seconds. Retries use a positive delay up to 86,400 seconds.
Per-message configuration overrides queue defaults. Configure provider retry limits
and dead-letter routing to allow the application's attempt limit and lease
contention. Queues can dead-letter a message before the runtime acquires it.
See the [Queues JavaScript API](https://developers.cloudflare.com/queues/configuration/javascript-apis/)
and [retry and delay behavior](https://developers.cloudflare.com/queues/configuration/batching-retries/).

The `JobStore` contract requires these guarantees:

- `claim` atomically creates or reclaims a lease and increments a stored logical
  attempt counter. `options.attempt` is provider delivery metadata. It must not
  reset the persisted counter. Return `acquired` with a fresh opaque token and
  the stored attempt, `busy` with remaining lease delay, or a terminal status.
- `complete` and `fail` update only the matching current token. A stale owner
  cannot complete or release a newer worker's claim. False means ownership was
  lost and delivery must retry. `fail.retryAt` is the earliest permitted next
  execution (equal to `now` for terminal failure). A retrying record remains
  busy until that persisted deadline, including after worker restart. Duplicate
  deliveries before it must not acquire a claim or increment attempts.
- Terminal records survive worker restart for the documented retention period.
  Removing a terminal record permits the same key to execute again.
- Inspection returns only the declared bounded metadata. Never store payloads,
  actor/tenant IDs, original idempotency keys, exceptions, tokens, or credentials
  in failure records or diagnostic events.

The logical key is SHA-256 of environment namespace, job name, tenant ID, actor
ID, and the caller's idempotency key. Repeated dispatch with the same tuple
represents the same work. A payload change does not create another effect.
Use a new key for intentional new work. Without an authored key each dispatch
gets a new identity. `context.id` identifies one dispatch, while `context.key`
identifies logical work across duplicate dispatches and worker restarts.

The default lease (`leaseMs`) is 15 minutes. Set it longer than the handler's maximum
execution time, including cleanup. There is no heartbeat. After lease expiry a
new worker can run the handler while the old handler is still completing an
external call. Token fencing protects the ledger, not that external call.
Persist an effect receipt transactionally with database writes, or pass
`context.key` to a provider that supports idempotent operations. A crash after
an external effect but before `complete` can repeat that effect. A queue ack
does not provide exactly-once external execution.

## Jobs in the same write as the data

`dispatch()` sends the job to the queue in a request of its own. If the process
stops between the database commit and the send, the job is lost. If the send
comes first and the commit then fails, the job runs for data that does not exist.
To prevent both, save the job in the batch or the transaction that writes the
data, and send it after the commit. The saved job is an outbox row: a row in the
table `cossack_job_outbox`, in the same database as the data.

Give the runtime an outbox in the database that holds the data:

```ts
import { createJobRuntime, createSqlJobOutbox } from '@cossackframework/core/jobs';

const jobs = createJobRuntime({ jobs: registry, adapter, store, namespace, outbox: createSqlJobOutbox(env.DB) });
```

Create the table with `jobOutboxSchema`, in a migration or in the `schema` list of
`rqlDatabase`. `createSqlJobOutbox` takes the same `prepare().bind()` database as
`createSqlJobStore`. Beside a durable adapter, the outbox must be durable too.

A write that dispatches a job has three steps:

1. Call `jobs.prepare(name, payload, { scope, idempotencyKey, delaySeconds })`. It
   checks the payload as `dispatch()` does and returns `{ id, key, statements }`.
   Nothing is saved or sent yet.
2. Run `statements` in the same batch as the data. A batch that fails saves no job.
3. After the commit, call `jobs.deliver(job)`. It sends the job, removes its row,
   and also sends up to ten jobs that earlier requests left behind.

On D1, the statements join `env.DB.batch()`:

```ts
const job = await jobs.prepare('sendReceipt', { orderId }, { scope, idempotencyKey: `order:${orderId}` });
await env.DB.batch([
    env.DB.prepare('INSERT INTO orders (id, total) VALUES (?, ?)').bind(orderId, total),
    ...job.statements.map(statement => env.DB.prepare(statement.sql).bind(...statement.params)),
]);
ctx.waitUntil(jobs.deliver(job));
```

On RomeDB, `rqlStatement()` from `@cossackframework/romedb` turns each statement into
a statement of `db.write()`:

```ts
import { rqlStatement } from '@cossackframework/romedb';

await db.write([
    { rql: 'INSERT INTO orders (id, total) VALUES ($id, $total)', params: { $id: orderId, $total: total } },
    ...job.statements.map(rqlStatement),
]);
ctx.waitUntil(jobs.deliver(job));
```

Make sure that `deliver()` runs past the response: on Workers, pass it to
`ctx.waitUntil()`. A delivery that does not finish leaves the job in the outbox.
Each `deliver()` also sends up to ten jobs that earlier requests left, so on a busy
site those jobs leave with the next write. Call `jobs.deliverPending({ limit })`
from the Worker's `scheduled` handler to send the jobs that no later request took:

```ts
async scheduled(controller, env, ctx) {
    ctx.waitUntil(createJobs(env).deliverPending({ limit: 50 }));
}
```

A sweep with nothing to send reads one row and writes nothing. A read still counts
as use on a database that stops when it is idle: RomeDB Cloud stops a database 10
minutes after its last request, so a sweep every minute keeps it running all day.
Run the sweep less often than the idle time of the database, for example every 15
minutes on RomeDB Cloud (`*/15 * * * *` in `triggers.crons`).

A delivery claims the jobs of a write in parts of 50 rows. Each part costs one
write to claim its rows, one read, and one write to remove the rows that were sent.
The time a delivery takes grows with the number of jobs, because each job is one
send to the queue. Save no more jobs in one request than a delivery sends within
`ctx.waitUntil()` (30 seconds after the response). On a hosted database far from
the Worker, measure it. The jobs left over wait for the next delivery or sweep.

A send that the queue refuses stays in the outbox. The runtime's `logger` receives
an event with the job's key, the code `JOB_SEND_FAILED`, the status `retrying` and
attempt 0. A send that reached the queue but whose row was not removed gives
`JOB_OUTBOX_FAILED`: the job is sent again later, and the ledger acknowledges the
second copy. The next delivery tries the row again after its lease of 60 seconds.
A sweep claims rows that no delivery tried before rows whose lease ended, so rows
that keep failing do not hold back new jobs.

Delivery stays at least once. A job can reach the queue twice: for example, when a
send succeeded and the process stopped before it removed the row. The consumer then
finds the key in the ledger and acknowledges the second delivery as a duplicate.
A delayed job is sent with the delay that is left. The same idempotency key saves
one row, and the first payload wins.

An outbox row holds the payload, the scope and the envelope until the job is sent,
and then the row is deleted. The ledger rules in the section above do not apply to
it, so keep secrets out of job payloads.

## Retries and failure inspection

`PermanentJobError` ends retries. `TransientJobError` and other handler errors
retry after `retryDelaySeconds` (default 5) until the store's logical attempt reaches
`maxAttempts` (default 3).
Provider attempt counters cannot reset this limit. Registered cleanup runs in
reverse order and all hooks are awaited even when one throws. A failed handler
retains its own retry classification. Cleanup failure after a successful handler
is terminal `JOB_CLEANUP_FAILED`. The framework does not automatically repeat
completed effects in that case. Inspect and resolve it before you deliberately
dispatch new work.

`await jobs.inspect({ status: 'failed', limit: 100 })` returns job name, hashed
key, state, stored attempt, timestamp, fixed code, and an actionable next step.
The optional logger receives the same redacted shape. Logger failure does not
change delivery outcomes. Store failure retries without acknowledging unrecorded
work. Terminal completion/failure is persisted before acknowledgement.

## Generated Cloudflare applications

Use `cossack add jobs` in a Cloudflare application. The recipe adds the `JOBS`
producer/consumer (`max_retries: 5`), a separate `JOB_STATE` D1 ledger, the
`JOB_NAMESPACE` variable, `src/jobs/index.ts`, a `queue(batch, env)` handler in
`src/index.ts`, and the ledger/receipt migration (`cossack_jobs` and
`cossack_job_receipts`). It does not add the ORM. The factory validates payloads
and passes explicit actor/tenant scope. Call it from authorized server code:

```ts
await createJobs(bindings).dispatch('record', { value: 'report-ready' }, {
  scope: { tenantId: authorizedTenantId, actorId: authorizedUserId },
  idempotencyKey: logicalOperationId,
  delaySeconds: 10,
});
```

Import `createJobs` from your application's `src/jobs`. Derive actor/tenant IDs
from server authorization, not submitted user input. The generated example records
one database receipt per `context.key`. This protects that receipt across the
handler/acknowledgement crash window. It does not make an unrelated external API
idempotent. `JOB_NAMESPACE` must identify the environment. Use a distinct value
for each environment that shares a ledger. Wrangler named environments must
explicitly declare their Queue/D1 bindings.

Apply `pnpm exec wrangler d1 migrations apply JOB_STATE --local` before consuming
local jobs. This uses the recipe's independent `src/jobs/migrations` directory.
Select/create a Queue and D1 database and set the actual remote `database_id`
before remote deployment. Apply its migration with an explicit remote target.
Inspect the resource plan first. Generated local references are not evidence of
remote resource ownership or existence. No framework code auto-creates tables.

### The ledger in a CMS project

A project with the CMS keeps the ledger in its RomeDB database instead, and needs no
D1 binding. The recipe adds `src/jobs/ledger.ts`: `jobLedger(env)` opens the
database that `storage` in `src/cms.config.ts` names (`ROMEDB_URL`), with the CMS's
store of unconfirmed writes (`ROMEDB_PENDING`), and wraps it in `rqlDatabase`. The
facade creates the tables on its first statement (`jobStateSchema`, the example
job's receipts and, with notifications, `notificationStateSchema` and the
preferences), so there is no migration to apply. The stores take the facade as it
is: `createD1JobStore(jobLedger(env))`, with no cast.

To keep a ledger in another RomeDB database, pass any binding to `rqlDatabase`:

```ts
import { createRomeDB, rqlDatabase } from '@cossackframework/romedb';
import { createD1JobStore, jobStateSchema } from '@cossackframework/framework/jobs';

const ledger = rqlDatabase(createRomeDB({ url, token, pending }), { kind: 'jobs', schema: jobStateSchema });
const store = createD1JobStore(ledger);
```

`createD1JobStore(binding)` and `jobStateSchema` are available from
`@cossackframework/framework/jobs` (and `@cossackframework/core/jobs`) for manual
composition. `createSqlJobStore` is the same store under a backend-neutral name: it takes
any database with D1's `prepare().bind()` shape (`JobStateDatabase`) and keeps its rows in
`cossack_jobs`. Apply schema statements
through migrations or D1 prepared statements. D1's `exec` treats lines as separate
statements and cannot directly consume multiline CREATE TABLE statements.
Completed/failed ledger keys persist until an application-owned retention policy
removes them. Deleting them also removes that deduplication protection. Keep the
ledger's lease longer than the complete handler/cleanup duration. Read-only
inspection never initializes the schema.

The generated jobs recipe requires Cloudflare bindings and rejects Node
composition before writing files. Other runtimes can use explicit durable queue
and store adapters through the portable contracts. `LocalJobAdapter` is for local
tests. It does not provide durable production scheduling or autonomous execution.
