# Services, storage and workflows

For signatures and more examples, run `cossack docs --package @cossackframework/core --json` and read `guidance.guides`.

## Services

A service shares logic and state between the pages and components below a layout. List it in the layout's `@Page({ services: [CartService] })`, and inject it with `@Inject(CartService)`. Extend `CossackService` if its server methods need `this.user` or `this.c`.

A class that no layout lists is shared by all requests on the server. It must not hold user data. The same is true for a module-level `createStore`.

Each `ServiceScope` has its own instances:

```typescript
import { createStore, Service, ServiceScope } from '@cossackframework/core';
@Service() class Draft { text = ''; }
const left = new ServiceScope(undefined, [Draft]);
const right = new ServiceScope(undefined, [Draft]);
left.resolve(Draft).text = 'left';
if (right.resolve(Draft).text !== '') throw new Error('Scope isolation failed');
const store = createStore(1);
let observed = 0;
const stop = store.subscribe(value => { observed = value; });
store.set(2); stop(); store.set(3);
if (observed !== 2) throw new Error('Store cleanup failed');
await left.disposeAsync(); await right.disposeAsync();
```

## Storage

`Storage` authorizes each operation and limits sizes and types. Use it only in server code.

```ts
import { Storage } from '@cossackframework/core/storage';
import { createR2StorageProvider } from '@cossackframework/framework/storage/r2';

const storage = new Storage<{ tenantId: string }>({
    provider: createR2StorageProvider(env.FILES),
    authorize: ({ context, key }) => key.startsWith(`${context.tenantId}/`),
    maxBytes: 10 * 1024 * 1024,
    contentTypes: ['image/png', 'image/jpeg'],
});
await storage.put({ tenantId }, `${tenantId}/${crypto.randomUUID()}`, file.stream(), { size: file.size, contentType: file.type });
```

- On Node, use `LocalStorageProvider` from `@cossackframework/node-adapter/storage`.
- Take the tenant or user from `this.user`, not from arguments. Do not use the name of the uploaded file as the key.
- Read or cancel the `body` that `get()` returns.
- Anyone with a signed URL can use it until it expires. Keep the signing secret on the server.

`validateStorageKey` rejects unsafe keys:

```typescript
import { validateStorageKey, StorageError } from '@cossackframework/core/storage';
validateStorageKey('tenant/readme.txt');
let rejected = false;
try { validateStorageKey('../secret'); }
catch (error) { rejected = error instanceof StorageError; }
if (!rejected) throw new Error('Traversal key accepted');
```

See `docs/storage.md`.

## Workflows

A workflow can wait and continue across requests, and keeps its finished steps after a restart. It works only on Cloudflare. Run `cossack add workflows`.

- Define it with `defineWorkflow` from `@cossackframework/core/workflows`.
- Import `@cossackframework/framework/workflows` only in the entry file that `src/index.ts` exports. In other server code, use `@cossackframework/framework/workflows/provider`.
- A step can run again after its side effect happened. Use an idempotency key for payments, emails and writes.
- Pass `authorize` to `createWorkflowClient`. An instance identity does not prove that the caller owns it.
- `createLocalWorkflowProvider` is for development and tests. It loses its state when the process stops.

See `docs/workflows.md`.
