---
title: "Performance Optimizations"
description: "What Cossack does to make navigation and actions fast."
---

# Performance Optimizations

These work without configuration:

- When the pointer is on a link for 50 ms, or a finger touches it, Cossack fetches the page. The click then shows it without a wait.
- For a page change, the server sends only the state of the page, not its HTML.
- When a server method redirects to another page of the site, the page changes without a reload.
- The browser keeps up to 20 visited or prefetched pages in memory, so back and forward need no request. A successful server action clears them.

You can add these:

- `progressBar: true` in the client entry shows a bar during navigation. See [View Transitions](./view-transitions.md).
- [Optimistic updates](./optimistic.md) show the result of an action before the server answers.
- The [`Image` helper](./images.md) serves smaller images.
- [Static generation](./static-site-generation.md) renders pages at build time.
- [`hydrate: false`](./hydration.md#pages-without-javascript) sends a page without JavaScript.
- [Static paths that skip the Worker](./deployment.md) cost no Worker request.
- [Build budgets](./build-budgets.md) stop a build that is too large.
