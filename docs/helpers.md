---
title: "Component Helpers"
description: "Read the current path, mark active links, and redirect from a component."
---

# Component Helpers

Every component has these helpers for navigation.

| Helper | What it does |
| :--- | :--- |
| `this.c.req.path` | The current path, on the server and in the browser. The component renders again after navigation |
| `this.isActive(path, exact = true)` | Tests whether `path` is the current path. With `false`, it tests whether the current path starts with `path` |
| `this.back(fallback = '/')` | Goes to the previous page |
| `this.redirect(url, status = 302)` | Goes to `url` |
| `this.confirmNavigation(allow)` | Continues or cancels a [blocked navigation](./prevent-navigation.md) |

## Active links

```typescript
render() {
  return html`
    <nav>
      <a href="/" class="${this.isActive('/') ? 'active' : ''}">Home</a>
      <a href="/docs" class="${this.isActive('/docs', false) ? 'active' : ''}">Docs</a>
    </nav>
  `;
}
```

## Redirects

On the server, `back()` and `redirect()` return a `Response`, so `return` it:

```typescript
post() {
  // Handle the form.
  return this.redirect('/thank-you', 303);
}
```

`redirect()` in `init()` stops the page: the visitor goes to the new address and the page does not render. In a layout or the App, it also stops the pages inside. `init()` does not run again for a call to a server method, so protect the methods too. See [Authorization](./authorization.md).

`back()` follows the `Referer` header on the server only when it has the same origin as the request. Otherwise it uses the fallback. In the browser it calls `history.back()`, or goes to the fallback when there is no earlier entry.

The second argument of `redirect()` can also be `{ status, types, scroll }`. `types` and `scroll` set the [view transition](./view-transitions.md) and the scroll behavior in the browser.
