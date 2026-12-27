# @cossackframework/romedb

RomeDB for Cossack applications on Cloudflare Workers and Node.js. It saves each
write before it sends it, so a write with a lost response can be recovered.

```ts
import { createRomeDB } from '@cossackframework/romedb';
import { connectNode, FilePendingWriteStore } from '@cossackframework/romedb/node';

const url = process.env.ROMEDB_URL || 'storage/romedb/app.romedb';   // a file, or a service URL
const token = process.env.ROMEDB_TOKEN;                              // server-only; files need none
const db = createRomeDB({
  url,
  connect: () => connectNode({ url, token }),
  pending: new FilePendingWriteStore('.cossack/romedb-pending'),
});

const result = await db.write([{ rql: 'UPDATE posts SET title = $t WHERE id = posts:p1', params: { $t: 'Edited' } }]);
```

On Workers, pass `url` and `token` instead of `connect`.

| Entry | Use |
| --- | --- |
| `@cossackframework/romedb` | `createRomeDB`, `connect`, typed values, row helpers, `rqlDatabase` (server) |
| `@cossackframework/romedb/values` | `Float64`, `RecordId`, `Vector`, `toTransport`, `fromTransport` (safe on the client) |
| `@cossackframework/romedb/node` | `connectNode`, `FilePendingWriteStore` |
| `@cossackframework/romedb/cloudflare` | `RomeDBPendingWrites` Durable Object, `DurableObjectPendingWriteStore` |
| `@cossackframework/romedb/orm` | `romedb(db)`, the adapter for `@cossackframework/database`, and `romedbClient()`. See [the ORM guide](../database/docs/romedb.md) |
| `@cossackframework/romedb/dev` | `romedbDev()` Vite plugin that starts `romedb serve` for a loopback `ROMEDB_URL`. Without `ROMEDB_SITES_URL`, it also serves `storage/romedb/sites` on the next port for a CMS network. `romedbDevVars` passes the variables to the Cloudflare plugin |
| `@cossackframework/romedb/testing` | `startRomeDBService`, `startRomeDBDirectory` |

## Rules

- The engine must be RomeDB 0.2.21 or later. `preflight()` checks it.
- To open files on Node, install `@romedb/node` at the same version as
  `@romedb/client`. Mark both as external in Vite's SSR config.
- One process owns a file. To share a database between processes, such as the
  application and Studio, use `romedb serve`.
- If a response is lost, the write throws `UncertainWriteError`. Call
  `recoverPending()` to send the same request again. Do not write a replacement.
- Keep batches below `maxRequestBytes()` and `maxResultBytes()`.
- A client allows 32 calls at the same time. More calls wait
  up to 5 seconds for a place, then fail. `isClientFull(error)` tells you that a
  refusal was for a lack of places.
- Call `warm()` for a Cloud database from a schedule, not from a request.
- Print a `RecordId` as `` `${id.table}:${id.key}` ``.

## Requests that end early

On Workers, a call does not settle if its request ends first, and it keeps its place
until its deadline (`timeoutMs`, default 20 seconds). To give the place back at once,
pass the signal of the current request:

```ts
import { getRequestContext } from '@cossackframework/core';

const db = createRomeDB({ url, token, pending, requestSignal: () => getRequestContext()?.get('requestCalls')?.signal });
```

Abort that controller from your first middleware when the visitor leaves or the
request fails. The CMS does this for you. Do not use this signal for work in
`waitUntil`.

## Live tests

Live tests use the `romedb` executable in `COSSACK_TEST_ROMEDB_BIN` or on `PATH`. To
use an existing database, set `COSSACK_TEST_ROMEDB_URL` and
`COSSACK_TEST_ROMEDB_TOKEN`.
