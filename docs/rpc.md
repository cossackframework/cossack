---
title: "Server calls and client types"
description: "Call server methods from the browser: results, streams, timeouts, files, limits and errors."
---

# Server calls and client types

When client code calls a `@Server()` method, Cossack sends a request (RPC) and the method runs on the server. The call returns an `RpcCall`. Await it for the result, or iterate it to receive the yields of a generator.

```typescript
import { Client, Cossack, Page, Server, rpc$ } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';

@Page({ transport: 'http' })
export default class ProgressPage extends Cossack {
  @Server({ input: input.number({ integer: true, min: 1, max: 100 }) })
  async *generate(limit: number) {
    for (let step = 1; step <= limit; step++) yield { step };
    return { total: limit };
  }

  @Client()
  async start() {
    const call = rpc$(this.generate(3));
    for await (const progress of call) console.log(progress.step);
    const result = await call;
    console.log(result.total);
  }
}
```

For a normal method, `await this.save(data)` is enough. `rpc$()` gives the call its browser type, which TypeScript cannot see from the method. Put it directly around the call, without `await`, and use it only in client code. Otherwise it throws `COSSACK_RPC_CALL_REQUIRED`.

| Operation | Behavior |
| --- | --- |
| `await call` | Returns the result. More than one `await` does not run the method again |
| `for await (const value of call)` | Receives the yields. Only one loop can read a call, and it must start before you await anything else |
| `call.catch(fn)`, `call.finally(fn)` | Like a Promise |
| `await call.cancel()` | Stops the call in the browser |

## Timeout and cancellation

```typescript
const controller = new AbortController();
const call = rpc$(() => this.generate(3), { timeout: 5_000, signal: controller.signal });
```

`@Server({ timeout: 5_000 })` sets a timeout for every call of the method. The value is in milliseconds. A call without either has no timeout.

A timeout or a cancel stops only the waiting in the browser. The server can still finish and save its changes. Cossack never repeats a call. Do not repeat it yourself after `COSSACK_RPC_TIMEOUT`, `COSSACK_RPC_CANCELLED` or a network failure, because the change may already be saved. Read the data again instead. See [Handle an uncertain result](./optimistic.md#handle-an-uncertain-result).

To stop work on the server when the browser disconnects, pass `getRequestContext().req.raw.signal` to your I/O. On Workers, this needs the compatibility flag `enable_request_signal`, which generated projects have.

## What you can send and return

Arguments, results, yields and public state keep these types: strings, finite numbers, booleans, `null`, arrays, plain objects, `Date`, `Map`, `Set` and `bigint`. Other values change on the way, and the browser type shows the converted value:

| Server value | In the browser |
| --- | --- |
| A field with `undefined` | Missing |
| `undefined` in an array | `null` |
| A model or class instance | Plain object with its own fields, without methods |
| An object with `toJSON()` | The result of `toJSON()` |

An HTTP client of an [API route](./api-routes.md) gets JSON, where a `Date` is a string.

An argument that is `undefined` stays `undefined`, so a method can have optional parameters before others.

Functions, invalid dates, `NaN`, circular objects, binary data and an object with a field named `$cossack` fail with `COSSACK_RPC_SERIALIZATION_FAILED`, and the error names the path. A returned model sends all its fields, also `private` ones, so return only the fields that the browser may see.

## Upload files

A method on an HTTP or SSE page can receive `File` arguments, also nested in objects and arrays:

```typescript
@ClientState() uploadProgress = 0; // optional, percentage sent

@Server({ input: input.object({
  title: input.string({ required: true }),
  files: input.array(input.file({ maxBytes: 1_048_576 }), { minItems: 1, maxItems: 4 }),
}) })
async upload(value: { title: string; files: File[] }) {
  return { name: value.files[0].name };
}
```

A numeric `@ClientState()` field named `<method>Progress` receives the upload progress. If the method also returns a long stream, leave it out, because the browser then keeps the whole response in memory.

The server holds these files in memory.

### Stream a large file

To read a large file without holding it in memory, declare `upload` and take an `UploadStream`. Guards, rate limits and validation run before the method reads the file.

```typescript
import { Client, Cossack, Page, Server, type UploadStream } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';

@Page({ transport: 'http' })
export default class FilesPage extends Cossack {
  @Server({ upload: { maxBytes: 100 * 1024 * 1024 }, input: input.args(input.string(), input.upload()) })
  async upload(folder: string, file: UploadStream) {
    const key = `${this.user!.id}/${crypto.randomUUID()}`;
    await storage.put({ user: this.user }, key, file.stream(), { size: file.size, contentType: file.type });
    return { key, name: file.name };
  }

  @Client()
  async send(file: File) {
    await this.upload('docs', file);
  }
}
```

- `UploadStream` has `name`, `type`, `size` and `stream()`. Call `stream()` once, before the method ends.
- `name` and `type` come from the browser. Do not use the name as a storage path, and check the content if the type matters.
- A file over `maxBytes` fails with `COSSACK_RPC_UPLOAD_TOO_LARGE`.
- Each call takes one file. To accept only some types, write `input.upload({ mediaTypes: ['image/png'] })`.
- It does not work over WebSockets. On a Cloudflare SSE page, a slow upload delays the other actions of the same scope.
- Cloudflare limits the request size by plan, and Node.js ends a request after 5 minutes. For larger files, upload from the browser to the bucket with [`presignedUpload`](./storage.md#browser-uploads-of-any-size).

## Size limits

| Limit | Default | Change it with |
| --- | --- | --- |
| Request: arguments and public state | 1 MiB | `createApp({ rpc: { maxRequestBytes } })`, at most 16 MiB |
| Request with files | 32 MiB | `createApp({ rpc: { maxUploadBytes } })` |
| Response: result and state | 1 MiB | `@Server({ maxResponseBytes })` or `createApp({ rpc: { maxResponseBytes } })`, at most 16 MiB |
| Native `Response` | 1 MiB | Use an [API route](./api-routes.md) |

Every call sends the public state of the component. If one field is large, keep it out of calls with [`@State({ send: false })`](./states.md#keep-large-fields-out-of-calls).

## Responses, redirects and cookies

A method can return a native `Response`, for example a file. The browser receives a `Response` with the same status, headers and body. This does not work over WebSockets.

```typescript
const response = await rpc$(this.exportReport());
if (response) console.log((await response.blob()).size);
```

`this.redirect()` in a method navigates the browser, and the call returns the value of the method. If a guard redirects, the method does not run and the call returns `undefined`.

Set cookies, flash data and headers before you return a stream. The body of a generator runs too late, even before its first `yield`, and fails with `COSSACK_RESPONSE_HEADERS_COMMITTED`. Return the generator from a normal method instead:

```typescript
@Server()
async generate() {
  cookie().set('job_started', '1', { httpOnly: true, path: '/' });
  return (async function* () {
    yield { step: 1 };
    return { total: 1 };
  })();
}
```

## Errors

A failed call rejects with an `RpcError`. It has a `code`, and usually a `requestId` and a `status`. Use the `code` in your program.

| Code | Meaning |
| --- | --- |
| `COSSACK_RPC_CLIENT_ERROR` | The method threw a `ClientVisibleError`. The message is its message |
| `COSSACK_VALIDATION_FAILED` | The input is not valid. See `fieldErrors` |
| `COSSACK_RPC_INTERNAL_ERROR` | The method threw another error. The server log has the request ID |
| `COSSACK_RPC_RATE_LIMITED` | [Rate limit](./rate-limiting.md) |
| `COSSACK_RPC_FORBIDDEN`, `COSSACK_RPC_NOT_FOUND` | The method or the component cannot be called |
| `COSSACK_CLIENT_OUTDATED` | The tab is from an earlier build, and the new build does not have this page, component or method. Ask the user to load the page again |
| `COSSACK_RPC_REQUEST_INVALID` | The request is malformed |
| `COSSACK_RPC_REQUEST_TOO_LARGE`, `COSSACK_RPC_UPLOAD_TOO_LARGE`, `COSSACK_RPC_RESPONSE_TOO_LARGE` | Over a size limit |
| `COSSACK_RPC_SERIALIZATION_FAILED` | A value cannot be sent as JSON |
| `COSSACK_RPC_TIMEOUT`, `COSSACK_RPC_CANCELLED` | The browser stopped waiting |
| `COSSACK_RPC_NETWORK_FAILED`, `COSSACK_RPC_TRANSPORT_CLOSED` | The connection broke |
| `COSSACK_RPC_RESPONSE_INVALID`, `COSSACK_RPC_STREAM_INVALID` | The response is malformed |
| `COSSACK_RPC_ALREADY_CONSUMED` | A second loop tried to read the call |
| `COSSACK_RPC_HTTP_RESPONSE_REQUIRED` | A WebSocket method returned a native `Response` |

See [Error Handling](./errors-handling.md#errors-in-server-methods) for errors that you throw, and [Server logging](./server-logging.md) for the log.
