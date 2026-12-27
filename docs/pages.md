---
title: "Pages"
description: "Create a page with the @Page decorator and set its transport, scope and middleware."
---

# Pages

A page is a class with the `@Page` decorator. It is the default export of a file in `src/pages`, and the [file path](./routing.md) is its URL.

```typescript
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

@Page()
export default class MyPage extends Cossack {
    render() {
        return html`<h1>Hello World</h1>`;
    }
}
```

## Options

| Option | Default | Description |
| :--- | :--- | :--- |
| `transport` | `'http'` | How the page talks to the server. See below |
| `scope` | See below | A function that names the shared state of a realtime page |
| `stateful` | `false` | Keeps the state of a `websocket` page in storage |
| `stateVersion`, `migrateState` | `1` | For saved state that no longer fits the page. See [WebSockets](./websockets.md#change-saved-state) |
| `channels` | `['global']` | Channels for state updates. `global` is always included. See [WebSockets](./websockets.md) |
| `middlewares` | | Hono [middleware](./middlewares.md) for this page |
| `services` | | [Services](./services.md) that a layout shares with its pages |
| `ssg` | | Builds the page as a static file. See [Static Site Generation](./static-site-generation.md) |
| `cache` | | Keeps the page for visitors without cookies. See [Keep a page](./optimizations.md#keep-a-page) |
| `hydrate` | `true` | `false` sends the page [without JavaScript](./hydration.md#pages-without-javascript) |
| `allowCrossSiteForms` | `false` | Lets other sites post to `post()`. See [Forms](./forms.md#forms-from-other-sites) |

There is no `route` option.

## Transports

| Transport | Use |
| :--- | :--- |
| `http` | Requests and responses. No live updates |
| `sse` | Live updates from the server over Server-Sent Events. See [SSE](./sse.md) |
| `websocket` | Live updates and actions over WebSockets. See [WebSockets](./websockets.md) |

A Durable Object without `stateful: true` can lose its state when Cloudflare stops it. Set `stateful: true` if the state is not in a database.

## Scope

All visitors with the same scope key share the state of a realtime page.

```typescript
// src/pages/rooms/[room]/index.ts
@Page({
    transport: 'sse',
    scope: (c) => `room:${c.req.param('room')}`
})
```

The function receives the Hono context, so it can also use the user, for example `` `team:${c.get('user').teamId}` ``. Return a fixed text, such as `'shared'`, to share one state with all visitors.

| Transport | Default scope |
| :--- | :--- |
| `sse` | One state per user. All anonymous visitors share one |
| `websocket` | One state per page and route params |

A scope is not access control. If the key uses a query parameter, a visitor can change it and join another scope. Check permissions in middleware.

The state belongs to one page file. To share it between pages, see [Share live state across page files](./websockets.md#share-live-state-across-page-files).
