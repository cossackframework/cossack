# Cache

`cache` stores results on the server. Use it only in server code: `@Server()` methods, `server$` loaders and middleware.

```typescript
import { cache } from '@cossackframework/framework/cache';

const products = await cache.remember('products:featured', 600_000, () =>
    Product.find({ where: { featured: true } }),
);

await cache.set<User>('user:1', user, 300_000);
const cached = await cache.get<User>('user:1'); // undefined if missing
await cache.store('kv').set('key', 'value', 60_000);
```

All times are in milliseconds.

| Method | Use |
|---|---|
| `get(key)`, `has(key)` | Read |
| `set(key, value, ttlMs?)` | Write. Default: 1 hour |
| `remember(key, ttlMs, fn)` | Read, or run `fn` and store the result |
| `delete(key)` or `forget(key)`, `flush()` | Remove one key or all keys. KV has no `flush()` |
| `getMany(keys)`, `setMany(entries, ttlMs?)`, `deleteMany(keys)` | Several keys. `setMany` without a time never expires |
| `store(name)` | Use another store |

- `remember()` does not lock, so `fn` can run twice at the same time. It must not have side effects.
- `get()` and then `set()` is not an atomic counter.
- If data belongs to a user, put the user ID in the key.

## Stores

```typescript
// src/config/cache.ts
import type { EnvFunction } from '@cossackframework/framework/config';
import type { CacheConfig } from '@cossackframework/framework/cache';

export default ({ env }: { env: EnvFunction }): CacheConfig => ({
    default: env('CACHE_DRIVER', 'memory'),
    stores: {
        memory: { driver: 'memory' },
        kv: { driver: 'kv', binding: 'CACHE' },
        'durable-object': { driver: 'durable-object', binding: 'CACHE_DO' },
        database: { driver: 'database' },
    },
});
```

| Driver | Behavior |
|---|---|
| `memory` | One process or isolate |
| `kv` | Shared. Can return old values. One write per key per second |
| `durable-object` | Shared and consistent. One object holds the whole cache |
| `database` | Shared through the app database |

For bindings and custom stores, see `docs/cache.md`.
