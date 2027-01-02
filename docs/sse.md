---
title: "Server-Sent Events (SSE) Transport"
description: "Send real-time state updates from the server to the browser."
---

# Server-Sent Events (SSE) Transport

With the SSE transport, the server sends state updates to every connected browser that shares the page's state. Server methods still use HTTP POST. For two-way communication, use [WebSockets](./websockets.md).

## Usage

```typescript
import { Page, State, Server, Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page({ transport: 'sse' })
export default class LiveCounter extends Cossack {
    @State()
    private count: number = 0;

    @Server()
    private increment() {
        this.count++;
    }

    render() {
        return html`
            <p>Count: ${this.count}</p>
            <button @click=${this.increment}>Increment</button>
        `;
    }
}
```

| Runtime | Where the state is kept |
| --- | --- |
| Cloudflare Workers | In a Durable Object (`SseDurableObject`). Every Worker instance shares it, and it survives restarts. This needs `compatibilityDate` 2025-11-17 or later. |
| Node.js | In the memory of one process. It is lost on restart and is not shared between processes, and rendering the page resets it. |

## Cloudflare setup

Generated Cloudflare applications already have this. In another application, declare the class and export it:

```ts
// cloudflare.config.ts
compatibilityFlags: ['nodejs_als', 'enable_request_signal'],
exports: {
  SseDurableObject: exports.durableObject({ storage: 'sqlite' }),
},
```

```typescript
// src/index.ts
import { SseDurableObject } from '@cossackframework/framework/SseDurableObject';
export { SseDurableObject };
```

Keep your other compatibility flags.

An open subscription keeps its Durable Object running, and Cloudflare bills this time. A tab that is hidden for five minutes disconnects. When the visitor returns, it connects again and gets the current state and the events it missed. If a page must react while it is hidden, or many visitors keep it open, use [WebSockets](./websockets.md): an idle WebSocket costs no running time.

| Error | Cause |
| --- | --- |
| `COSSACK_SSE_BINDING_MISSING` (HTTP 500) | `SseDurableObject` is not in `exports`, or `src/index.ts` does not export it. |
| `COSSACK_REQUEST_SIGNAL_REQUIRED` | The `enable_request_signal` flag is missing (deployment check). |

## Scope

The scope decides who shares state. By default, each signed-in user has a separate state, and all guests share one. Set `scope` to a function that returns a key:

```typescript
@Page({
    transport: 'sse',
    scope: (c) => `team:${c.get('user').teamId}`
})
```

Use `scope: () => 'shared'` to share one state with everyone.

The server computes the scope again for every subscription and action, and it rejects a different key with 403. If the key contains a room or tenant ID from the URL, make sure in the function that the user is a member. Do not show private data of guests in the default scope, because all guests share it.

For the `websocket` transport, `scope` selects the [Durable Object instance](./websockets.md#scope--controlling-which-durable-object-instance-a-page-connects-to).

## Shared state

- Only the state of the page is shared, including the state of services that the page injects. A child component returns its own state to its caller only.
- On Cloudflare, actions of one scope run one at a time. When 32 actions wait, further calls fail with HTTP 429 `COSSACK_SSE_BUSY`. An action uses the shared state, not the state in the caller's browser.
- The first page render creates the shared state. Later renders show the current state.
- `broadcastEvent(...)` sends an event to all subscribers, on Cloudflare and on Node.js. See [Reload data with events](./websockets.md#reload-data-with-events).
- If a call is cancelled while it waits, it does not run. If it already started, its effects can remain. Calls are never retried automatically.

HTTP calls and uploads need an allowed `Origin` header. The default is the application's own origin. Add others with `createApp({ allowedOrigins: [...] })`.

## Session changes on an open subscription

The page's middleware and guards run when the subscription opens. They run again before updates and at least with each heartbeat, about every 15 seconds. If the session ended, the user changed, or a guard denies access, the server sends `authorization-error` with `COSSACK_REALTIME_AUTH_CHANGED` and closes the stream. The browser does not reconnect. Reload the page to subscribe again.

These checks remove the cookie and authorization headers from the request, so guards must read `c.get('user')`. Keep guards fast and do not write data in them. An update that was already sent when the session ended still arrives.

Generated authentication supports this. For your own authentication, pass `realtime` to `createAuth()`:

| Option | Purpose |
| --- | --- |
| `key` | A fixed name, such as `app.sessions`. |
| `capture(sessionId, userId, context)` | Returns a small JSON value that identifies the session: at most 1 KiB, 128 values, and 16 levels. |
| `validate(data, context)` | Reads the current session and returns the user ID, or `null`. |

Do not put the session token in the captured value. Use a fingerprint that changes when the token rotates, because otherwise an old subscription stays valid.

| Error | Cause |
| --- | --- |
| `COSSACK_REALTIME_AUTH_REQUIRED` (HTTP 409) | A signed-in user subscribes, but `realtime` is not configured. |
| `COSSACK_REALTIME_AUTH_UNAVAILABLE` (HTTP 503) | `capture` or the session storage failed. |

## Async Generator Streaming

On HTTP and SSE pages, a server method can be an `async *` generator. Its state reaches the caller after each `yield`. On Cloudflare SSE pages, the other subscribers see it too. Use it for chat or AI responses:

```typescript
import { Page, State, Server, Client, ClientState, Cossack } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { html } from '@cossackframework/renderer';

interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
}

@Page({ transport: 'sse' })
export default class SseChat extends Cossack {
    @State()
    messages: ChatMessage[] = [];

    @State()
    streamingText: string = '';

    @State()
    isStreaming: boolean = false;

    @ClientState()
    inputValue: string = '';

    @Client()
    handleSubmit(e: Event) {
        e.preventDefault();
        const text = this.inputValue;
        if (!text.trim() || this.isStreaming) return;
        this.inputValue = '';
        this.sendMessage(text);
    }

    @Server({ input: input.string({ required: true, maxLength: 2000 }) })
    async *sendMessage(text: string) {
        this.messages = [...this.messages, { role: 'user', content: text.trim() }];
        this.isStreaming = true;
        this.streamingText = '';

        const words = text.split(' ');
        for (const word of words) {
            await new Promise(r => setTimeout(r, 200));
            this.streamingText += word + ' ';
            yield word;
        }

        this.messages = [...this.messages, { role: 'assistant', content: this.streamingText.trim() }];
        this.streamingText = '';
        this.isStreaming = false;
    }

    render() {
        return html`
            <div class="messages">
                ${this.messages.map((m: ChatMessage) => html`
                    <div class="msg ${m.role}">${m.content}</div>
                `)}
                ${this.isStreaming ? html`
                    <div class="msg streaming">${this.streamingText}|</div>
                ` : ''}
            </div>
            <form @submit=${this.handleSubmit}>
                <input .value=${this.inputValue} @input=${(e: Event) => this.inputValue = (e.target as HTMLInputElement).value} />
                <button type="submit" ?disabled=${this.isStreaming}>Send</button>
            </form>
        `;
    }
}
```

Use `for await` to read the yielded values. If you leave the loop, the call is cancelled:

```typescript
@Client()
async displayWords(text: string) {
    try {
        for await (const word of this.sendMessage(text)) {
            console.log(word);
        }
    } catch (error) {
        console.error('Streaming failed', error);
    }
}
```

If you `await` the call instead, you get the generator's return value. For typed values, wrap the call in `rpc$()`. See [server calls and client types](./rpc.md).

- One yielded frame can have at most 1 MiB.
- Set cookies, sessions, and redirects before you return the generator. Inside it, a cookie write fails with `COSSACK_RESPONSE_HEADERS_COMMITTED`.
- After cancellation, the generator stops at its next `yield`. Pass the request's abort signal to external calls to stop them earlier.
- A streaming call on a Cloudflare SSE page blocks other actions of the same scope until it ends.
- A failed call rejects with an `RpcError` that has `code`, `status`, and `requestId`.

## Optimistic confirmation and snapshot order

Every update has an increasing ID. An update from the server confirms the matching [optimistic change](./optimistic.md) once, and an older reply cannot replace newer state. `@ClientState` and `@ClientStore` fields are not affected.

## Connection status and recovery

`this.realtime.sse` describes the connection:

| Field | Meaning |
| --- | --- |
| `state` | `connecting`, `open`, `reconnecting`, or `closed` |
| `attempts` | Number of reconnect attempts |
| `lastEventId` | ID of the last update |
| `lastError` | The last error |
| `resynced` | The browser got a full snapshot, because the updates that it missed were no longer kept |

The browser reconnects automatically and continues after the last update. Cloudflare keeps up to 128 events and 1 MiB per scope. After that, the browser gets a full snapshot.

If the connection is lost during a call, the call can reject although the server finished it. See [Handle an uncertain result](./optimistic.md#handle-an-uncertain-result).

## SSE Event Types

| Event | Description |
|-------|-------------|
| `state-update` | A full snapshot or changed state. |
| `event` | An event from `broadcastEvent(...)`. |
| `client-action` | A client method that the server calls. |
| `connected` | The subscription is active. |
| `authorization-error` | The session or access changed. The stream closes. |
| `: heartbeat` | A periodic comment. |
