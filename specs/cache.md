# Cache

The server cache is `packages/framework/src/cache.ts`. Options, drivers and the API are in the [cache guide](../docs/cache.md).

## Ownership

- Framework owns the cache because it reads `config('cache')`, and core cannot import the config system. Bindings come from `getRequestContext().env`. Config names them as strings.
- The `database` driver belongs to `@cossackframework/database/cossack`. The application registers it in `src/middlewares/orm.ts` with `extendCacheDriver()`, so framework does not depend on the ORM. Both packages keep their own copy of the validators for the same reason.

## Store selection

- The default store is read from the current request's config, so one request cannot choose the store of another.
- Built-in KV and Durable Object stores are memoized by the binding object and the whole store spec. A missing or invalid binding fails before the lookup. Memory stores live per process, by name and spec.
- Custom drivers are reused only inside one request, and only while the factory, spec and environment fields are unchanged. The manager never disposes a store.
- `remember()` selects its store before it awaits. Concurrent misses can compute the value twice.
- At most 256 selections exist per binding or process. Do not build store names from request data.

## Values and limits

Values are JSON in every driver, memory included, so callers cannot change a cached object. `set(key, undefined)` deletes.

| Limit | Value |
| --- | --- |
| Key | 1 to 512 UTF-8 bytes |
| Value | 1 MiB of JSON |
| Batch | 128 entries, 2 MiB |
| Memory store | 10,000 entries and 8 MiB, LRU |

`ttlMs` is a nonnegative integer. The facade's `set()` defaults to one hour. Direct stores and batches do not expire unless told to. Input is checked before the first write, but a storage failure can leave a batch half written.

## Drivers

- `kv` keeps a versioned JSON envelope with a millisecond deadline, because KV's own expiry is in seconds with a 60-second minimum. Reads never delete an expired record: a newer write may exist. `flush()` throws.
- `durable-object` keeps everything in one object, `idFromName('default')`. Calls use `/entry?key=...` with a 5-second deadline and a 2 MiB reply limit. A cancelled write can still commit.
- `database` uses the table `cache_items(key, value, expires_at, updated_at)`. Cleanup deletes a row only if it is still the one that was read.
