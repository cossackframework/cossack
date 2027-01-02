---
title: "Rate Limiting"
description: "Limit how often a caller can use an API route or a server method."
---

# Rate Limiting

`RateLimit` counts the calls of each user or IP address on the server. Over the limit, the caller gets status 429 with a `Retry-After` header, and your code does not run. In the browser, the call rejects with `COSSACK_RPC_RATE_LIMITED`.

```typescript
import { Cossack, Page, Server, RateLimit } from '@cossackframework/core';

@Page()
export default class SearchPage extends Cossack {
    @Server()
    @RateLimit({ window: 10_000, max: 3 })
    async guardedSave() {}
}
```

The decorator works on `@Server()` methods of pages, components and scoped services, and on `post()` and the other form handlers of a page. In an [API route](./api-routes.md), wrap the handler:

```typescript
import { RateLimit } from '@cossackframework/core';
import { defineApi } from '@cossackframework/framework/api';

export const GET = RateLimit({ window: 10_000, max: 3 }, defineApi({ handler: ({ c }) => c.json([{ id: 1, name: 'Alice' }]) }));
export const POST = RateLimit(defineApi({ handler: ({ c }) => c.json({ ok: true }) })); // the defaults
```

An API route has one budget per method and route pattern, so `/api/items/1` and `/api/items/2` count together. A server method has one budget per page and method.

[`@Debounce` and `@Throttle`](/docs/tasks.md#rate-limiting-method-calls-debounce-and-throttle) run in the browser and do not protect the server.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `window` | `60_000` | Length of the window in milliseconds |
| `max` | `60` | Calls in one window. `0` refuses all calls |
| `key` | User ID, else IP address | A function `(c) => string` that names the caller, at most 512 bytes |
| `message` | `'Too Many Requests'` | The error message |
| `requires` | `{}` | Guarantees that the store must give. See below |
| `backendTimeoutMs` | `5000` | How long to wait for the store |

If the store fails or takes too long, the call fails and your code does not run.

## How callers are identified

- Signed-in users: the user ID.
- Cloudflare: the IP address in `cf-connecting-ip`.
- Node.js: the address of the connection. In a custom Node entry, record it with `setClientAddress(request, incoming.socket.remoteAddress)`.

Behind a reverse proxy on Node.js, set `RATE_LIMIT_TRUST_PROXY` to the header that the proxy sets, such as `x-real-ip` or `x-forwarded-for`. Do this only if users cannot reach the app without the proxy, because they could send the header themselves.

If no address is known, all anonymous callers share one budget.

To count by something else, set `key`:

```typescript
import { getClientIp, RateLimit } from '@cossackframework/core';

RateLimit({ window: 60_000, max: 100, key: (c) => `tenant:${c.get('user').tenantId}` }, handler);
RateLimit({ max: 5, key: (c) => `ip:${getClientIp(c)}` }, handler); // also for signed-in users
```

## Storage backends

The default store is the memory of one process. On Cloudflare, requests reach different instances, so choose a shared store with the variable `rateLimit` (or `RATE_LIMIT`):

| Value | Counting | What you also need |
| --- | --- | --- |
| not set | Exact in one process | Nothing |
| `"durable-object"` | Exact | The binding `RATE_LIMIT_DO` and the class export below |
| `"redis"` | Exact | An Upstash database: `UPSTASH_REDIS_REST_URL` and the secret `UPSTASH_REDIS_REST_TOKEN` |
| `"kv"` | Approximate | The KV binding `RATE_LIMITS` |

A wrong value or a missing binding throws. It does not fall back to memory.

KV can count too low, and it accepts only one write per second for each key. Do not use it if the limit must be reliable.

### Durable Object

```ts
// cloudflare.config.ts
env: {
  rateLimit: bindings.text('durable-object'),
  RATE_LIMIT_DO: bindings.durableObject({ worker: 'my-app', exportName: 'RateLimitDurableObject' }),
},
exports: {
  RateLimitDurableObject: exports.durableObject({ storage: 'sqlite' }),
},
```

Export the class from the Worker entry, next to the one that is already there:

```ts
// src/index.ts
import { AppDurableObject } from '@cossackframework/framework/DurableObject';
import { RateLimitDurableObject } from '@cossackframework/core';

export { AppDurableObject, RateLimitDurableObject };
```

### Set the store in code

`setRateLimitStore()` sets one store for the whole process and wins over the variable:

```ts
import { setRateLimitStore, redisRateLimitStoreFromEnv } from '@cossackframework/core';

setRateLimitStore(redisRateLimitStoreFromEnv(process.env));
```

| Store | Constructor |
| --- | --- |
| Memory | `new InMemoryRateLimitStore(maxEntries)`, default 10,000 callers, at most 100,000. When it is full, the oldest callers lose their count |
| Durable Object | `new DurableObjectRateLimitStore(env.RATE_LIMIT_DO)` |
| Redis | `new RedisRateLimitStore({ url, token })`. The URL must use HTTPS |
| KV | `new KvRateLimitStore(env.RATE_LIMITS, { namespace })`, default namespace `'cossack:rl:'` |

For another database, implement `RateLimitStore`. Its method `hit(key, windowMs, options)` adds one call and returns `{ count, resetAt }`, with `resetAt` in milliseconds.

## Required storage guarantees

To make sure that a limit never runs on a weak store, state what it needs. The call fails if the store does not have it.

```ts
@RateLimit({ requires: { shared: true, atomicIncrement: true } })
```

| Store | `shared` | `durable` | `strongConsistency` | `atomicIncrement` |
| --- | --- | --- | --- | --- |
| Memory | No | No | Yes | Yes |
| KV | Yes | Yes | No | No |
| Durable Object | Yes | Yes | Yes | Yes |
| Redis | Yes | Unknown | Yes | Yes |

An unknown guarantee counts as missing. A custom store lists its own in `capabilities`. `inspectRateLimitStore(env)` and `cossack inspect providers` show the selected store.
