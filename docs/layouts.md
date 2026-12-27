---
title: "Layouts"
description: "Wrap the pages of a directory in a shared component with layout.ts."
---

# Layouts

A layout is a component in a file named `layout.ts`. It wraps every page in its directory and below. `this.children` holds the rendered page or the next layout.

```typescript
@Page({ transport: 'http' })
export default class MyLayout extends Cossack {
    render() {
        return html`
            <header>My Header</header>
            <main>${this.children}</main>
        `;
    }
}
```

A layout can have state, middleware and [services](./services.md), like a page. Its `init()` runs on the server before the `init()` of the page. `server$` data of the page and its layouts loads at the same time, so use it for data that the page does not need first.

When the user moves between pages of the same layout, the browser keeps the layout and its `@State` values. Only its `server$` resources, route params and user are refreshed. To show data of the current page in a layout, set it in the page with `this.c.set()` and read it in a `server$` field of the layout.

A layout with `@Page({ transport: 'websocket', scope })` shares live state between all its pages. See [Share live state across page files](./websockets.md#share-live-state-across-page-files).
