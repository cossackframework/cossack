---
title: "Cache"
description: "Store results on the server with cache.get(), cache.set() and cache.remember()."
---

# Cache

The `cache` API keeps results, such as API responses and database queries, on the server until they expire.

```typescript
import { cache } from '@cossackframework/framework/cache';

// Return the cached value, or compute it and store it for 10 minutes.
const settings = await cache.remember('settings', 600_000, () => loadSettings());

await cache.set<User>('user:1', user, 300_000);
const cached = await cache.get<User>('user:1'); // Promise<User | undefined>

// Use another store.
await cache.store('kv').set('key', 'value', 60_000);
```

Times are in milliseconds.

## API

| Method | Description |
| --- | --- |
| `cache.get<T>(key)` | Read a value. Returns `undefined` if it is missing or expired. |
| `cache.set<T>(key, value, ttlMs?)` | Write a value (default: 1 hour). |
| `cache.remember<T>(key, ttlMs, fn)` | Read the value, or call `fn` and store its result. |
| `cache.has(key)` | Whether the key exists and is not expired. |
| `cache.delete(key)` / `cache.forget(key)` | Remove a key. |
| `cache.flush()` | Remove every key. Not supported by KV. |
| `cache.getMany<T>(keys)` | Read several keys. |
| `cache.setMany<T>(entries, defaultTtlMs?)` | Write several `{ key, value, ttlMs? }` entries. Without a time, they never expire. |
| `cache.deleteMany(keys)` | Remove several keys. |
| `cache.store(name)` | Use a named store. It has the same methods. |
| `cache.setDefaultStore(store)` | Replace the default store. |
| `cache.inspect()`, `cache.require(...)` | See [Required guarantees](#required-guarantees-and-inspection). |

`remember()` does not lock. Several requests can compute the same key at the same time, so `fn` must not have side effects.

## Configuration

Declare the stores in `src/config/cache.ts`. Without this file, the cache uses memory.

```typescript
// src/config/cache.ts
import type { EnvFunction } from '@cossackframework/framework/config';
import type { CacheConfig } from '@cossackframework/framework/cache';

declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        cache: CacheConfig;
    }
}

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

| Driver | Shared | Consistency | Options |
| --- | --- | --- | --- |
| `memory` | No, one process or isolate | Strong in the process | `maxEntries` (default 10,000), `maxBytes` (default 8 MiB) |
| `kv` | Yes | Eventual: other locations can read an old value | `binding` (default `CACHE`), `namespace` (default `cossack:cache:`) |
| `durable-object` | Yes | Strong | `binding` (default `CACHE_DO`) |
| `database` | Depends on the database | Depends on the database | |

A full memory store removes expired entries first, and then the least recently used ones.

### Cloudflare KV

```jsonc
// wrangler.jsonc
{
  "kv_namespaces": [{ "binding": "CACHE", "id": "..." }]
}
```

KV accepts one write per key per second.

### Durable Object

One Durable Object holds the whole cache. Add its binding and a migration:

```jsonc
// wrangler.jsonc
{
  "durable_objects": {
    "bindings": [
      // ...keep the generated bindings
      { "name": "CACHE_DO", "class_name": "CacheDurableObject" }
    ]
  },
  "migrations": [
    // ...keep the generated entries
    { "tag": "cache-v1", "new_sqlite_classes": ["CacheDurableObject"] }
  ]
}
```

Export the class from `src/index.ts`:

```ts
export { CacheDurableObject } from '@cossackframework/framework/cache';
```

### Database

Projects with the `database` feature register this driver in `src/middlewares/orm.ts` and have a migration for the `cache_items` table. Run `cossack migration up`, and then set `CACHE_DRIVER=database`.

To register it yourself:

```ts
import { createDatabaseCacheStore } from '@cossackframework/database/cossack';
import { extendCacheDriver } from '@cossackframework/framework/cache';

extendCacheDriver('database', () => createDatabaseCacheStore());
```

`createDatabaseCacheStore(orm?, { tableName })` accepts another table.

## Custom stores

Implement `CacheStore` and register it as a driver:

```ts
import type { CacheStore } from '@cossackframework/framework/cache';
import { extendCacheDriver } from '@cossackframework/framework/cache';

class RedisCacheStore implements CacheStore {
    async get<T>(key: string): Promise<T | undefined> { /* ... */ }
    async set<T>(key: string, value: T, ttlMs?: number): Promise<void> { /* ... */ }
    async has(key: string): Promise<boolean> { /* ... */ }
    async delete(key: string): Promise<void> { /* ... */ }
    async flush(): Promise<void> { /* ... */ }
    async getMany<T>(keys: string[]): Promise<(T | undefined)[]> { /* ... */ }
    async setMany<T>(entries): Promise<void> { /* ... */ }
    async deleteMany(keys: string[]): Promise<void> { /* ... */ }
}

extendCacheDriver('redis', () => new RedisCacheStore());
```

Then add `redis: { driver: 'redis' }` to `stores`. The factory runs once per request and store, and Cossack does not close the connections that it opens.

## Limits

| Item | Limit |
| --- | --- |
| Key | 512 bytes, not empty |
| Value | 1 MiB as JSON |
| Batch | 128 entries, 2 MiB in total |
| Durable Object call | 5 seconds |

A batch that fails halfway keeps the entries that it already wrote.

## Required guarantees and inspection

If your code depends on a property of the store, require it. An unsuitable store then throws `COSSACK_STORAGE_GUARANTEE_UNSUPPORTED` before the operation.

```typescript
const shared = cache.require({ shared: true, strongConsistency: true });
await shared.set('settings', { theme: 'dark' }, 60_000);
```

You can require `shared`, `durable`, `strongConsistency`, `millisecondExpiry` and `operations` (a list of method names). To apply a requirement to every use, set `requires` on the store in `src/config/cache.ts`. No cache store supports `atomicIncrement`. For counters, use [rate limiting](./rate-limiting.md).

The database driver and custom stores do not say whether they are shared or consistent, so those requirements fail. A custom store can declare its own `capabilities`.

`cache.inspect()` returns the properties of the store. `cossack inspect providers` lists all stores, and `cossack check providers` fails if a binding or requirement is wrong.
