---
title: "Performance Optimizations"
description: "What Cossack does to make navigation and actions fast."
---

# Performance Optimizations

These work without configuration:

- When the pointer is on a link for 50 ms, or a finger touches it, Cossack fetches the page. The click then shows it without a wait.
- For a page change, the server sends only the state of the page, not its HTML.
- A state change renders the component that owns the state, and not the page or the layouts around it.
- When a server method redirects to another page of the site, the page changes without a reload.
- The browser keeps up to 20 visited or prefetched pages in memory, so back and forward need no request. A successful server action clears them.

You can add these:

- `progressBar: true` in the client entry shows a bar during navigation. See [View Transitions](./view-transitions.md).
- [Optimistic updates](./optimistic.md) show the result of an action before the server answers.
- The [`Image` helper](./images.md) serves smaller images.
- [Static generation](./static-site-generation.md) renders pages at build time.
- [`hydrate: false`](./hydration.md#pages-without-javascript) sends a page without JavaScript.
- [Static paths that skip the Worker](./deployment.md) cost no Worker request.
- [`defer: true`](./server-functions.md#slow-data) sends a page before its slow data is loaded.
- [Build budgets](./build-budgets.md) stop a build that is too large.

## Keep a page

If a page is the same for every visitor, keep it instead of rendering it for each request:

```ts
@Page({ cache: { seconds: 60, staleSeconds: 600 } })
export default class Pricing extends Cossack {
  // ...
}
```

- On Cloudflare, the page is kept in the [Cache API](https://developers.cloudflare.com/workers/runtime-apis/cache/) of each location. This does not work on `workers.dev` addresses.
- The page also gets a `Cache-Control` header with `s-maxage`, so a CDN in front of a Node.js server can keep it.
- Middleware still runs. `init()` and `render()` do not.
- A visitor who is signed in or has a cookie gets a new page. Cookies of common analytics tools do not count.
- A page is not kept if its response sets a cookie, has its own `Cache-Control`, or uses a Content Security Policy with a nonce.
- A new deployment starts with an empty cache. There is no way to remove a page earlier.

For data that differs per visitor, use [`server$` with `defer: true`](./server-functions.md#slow-data).
