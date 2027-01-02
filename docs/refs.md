---
title: "References (`createRef`)"
description: "Get a DOM element from the template to set focus or connect a library."
---

# References (`createRef`)

A ref gives a component direct access to a DOM element of its template. Create the field with `createRef()` and set the `ref` attribute on the element. Then read `.value`.

```typescript
import { Cossack, Page, createRef, html } from '@cossackframework/core';

@Page()
export default class RefExample extends Cossack {
    inputRef = createRef<HTMLInputElement>();

    onMount() {
        this.inputRef.value?.focus();
    }

    render() {
        return html`<input type="text" ref=${this.inputRef} />`;
    }
}
```

`.value` is `undefined` on the server and before the first render in the browser. Read it in `onMount()` or later.

If the element changes, such as in a list, pass a function. It receives the element:

```typescript
html`<div ref=${(el: HTMLElement) => console.log('Element mounted:', el)}>Hello</div>`
```
