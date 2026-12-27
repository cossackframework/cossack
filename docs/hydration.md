---
title: "Hydration diagnostics"
description: "Find development warnings about HTML that differs between the server and the browser."
---

# Hydration diagnostics

Hydration connects a component in the browser to the HTML from the server. If the first render in the browser gives other HTML, Cossack fixes the text or renders that part again. In development, the console then shows a warning with `event: 'cossack.hydration.mismatch'`, the component, the source file and the path. Production shows no warning.

| Category | Meaning | Action |
| --- | --- | --- |
| `text-content` | The text is different | `text-reconcile`: the text is replaced |
| `element-tag`, `node-type` and other structure categories | The elements are different | `full-render-fallback`: that part renders again |
| `state-type` | A public state field has a different type than its initial value | `inspect-public-state-contract` |

For `state-type`, compare the value that the server sets with the initial value of the field. If the field is a union type on purpose, you can ignore the warning.

## Pages without JavaScript

A page that only shows content needs no JavaScript in the browser. Set `hydrate: false`, and the page is sent without the client code and without its state:

```ts
@Page({ hydrate: false })
export default class Terms extends Cossack {
  render() {
    return html`<h1>Terms</h1>`;
  }
}
```

This includes the layouts and the app component around it, so event handlers, `@Client` methods and lifecycle hooks do not run on this page. Links load the next page from the start. Forms post to [`post()`](./forms.md#without-javascript). The page must use the `http` transport. You can combine it with `ssg: true`.

## Input before hydration

A visitor can type or choose before the JavaScript loads. For fields with `.value` or `.checked`, hydration keeps that input and then sends `input` and `change` events, so your handlers and `bind()` get it.

## Expected client-only differences

If a component must differ in the browser, turn off the warnings for it and its children:

```ts
class BrowserOnlyStatus extends Cossack {
  get hydrationMetadata() {
    return { ...super.hydrationMetadata, expectedClientOnly: true };
  }
}
```

Use this on the smallest component that differs, so that you still see other warnings. If you call `hydrate(template, container, metadata)` of the renderer directly, pass `expectedClientOnly` in `metadata`.
