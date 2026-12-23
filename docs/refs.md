---
title: "References (`@Ref`)"
description: "Get a DOM element from the template to set focus or connect a library."
---

# References (`@Ref`)

A ref gives a component direct access to a DOM element of its template. Declare the field with `@Ref()` and set the `ref` attribute on the element. Then read `.value`.

```typescript
import { Cossack, Page, Ref, html, type RefObject } from '@cossackframework/core';

@Page()
export default class RefExample extends Cossack {
    @Ref()
    declare inputRef: RefObject<HTMLInputElement>;

    onMount() {
        this.inputRef.value?.focus();
    }

    render() {
        return html`<input type="text" ref=${this.inputRef} />`;
    }
}
```

`.value` is `undefined` on the server and before the first render in the browser. Read it in `onMount()` or later.

Outside a class field, use `createRef<T>()` from `@cossackframework/core`:

```typescript
const dialogRef = createRef<HTMLDialogElement>();
html`<dialog ref=${dialogRef}></dialog>`;
```

You can also pass a function, which receives the element:

```typescript
html`<div ref=${(el: HTMLElement) => console.log('Element mounted:', el)}>Hello</div>`
```
