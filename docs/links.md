---
title: "Link"
description: "Navigate between pages with the HTML anchor tag."
---

# Link

Use the HTML `<a>` tag. Cossack fetches the next page when the user points at the link for 50 ms or clicks it, and then updates the page without a reload.

The browser handles the link itself if:

- the URL has another origin, or `href` starts with `#`
- the link has a `target` or `download` attribute
- the user holds a modifier key or uses another mouse button
- a click handler calls `preventDefault()`

A link to an API route, such as `/feed.xml`, loads as a document.

Two attributes change the navigation:

- `data-scroll="auto|top|preserve"` sets the [scroll behavior](./view-transitions.md#navigation-scroll-behavior).
- `data-transition-types="nav-forward"` sets the [View Transition types](./view-transitions.md#per-link-transition-types).

## Navigate from code

| Where | Call |
| --- | --- |
| A client method | `await this.navigate(url, options)`. See [its result](./prevent-navigation.md#navigation-completion-contract) |
| A server method, `init()` or a guard in a page | `this.redirect(url)` |

Both update the page without a reload. The address of another site, or of an API route such as a download, loads as a document.

The App and the layouts that both pages have keep their state. If they must start again, such as after the user signs out or changes the language, load the whole page in a client method:

```typescript
window.location.assign('/');
```
