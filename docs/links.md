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

A link to a functional API route, such as `/feed.xml`, loads as a document.

Two attributes change the navigation:

- `data-scroll="auto|top|preserve"` sets the [scroll behavior](./view-transitions.md#navigation-scroll-behavior).
- `data-transition-types="nav-forward"` sets the [View Transition types](./view-transitions.md#per-link-transition-types).

To navigate from code, call `await this.navigate(url, options)` in a client method. See [its result](./prevent-navigation.md#navigation-completion-contract).
