---
title: "Components"
description: "Build reusable components with the same base class and state decorators as pages."
---

# Components

A component is a reusable part of a page. It extends the same `Cossack` class as a page.

```typescript
import { html } from "@cossackframework/renderer";
import type { ButtonAttributes } from "@cossackframework/renderer/attributes";
import { Cossack, Component } from "@cossackframework/core";

interface ButtonProps extends ButtonAttributes {
    variant?: 'primary' | 'secondary';
}

@Component()
export class Button extends Cossack<ButtonProps> {
    render() {
        const { variant = 'primary', ...rest } = this.props;

        return html`
            <button data-variant="${variant}" ...=${rest}>
                ${this.children}
            </button>
        `;
    }
}
```

`this.props` has the type in `Cossack<...>`. Without one, every prop is `any`, and nothing finds a wrong name.

`ButtonAttributes` has the attributes and listeners of a `<button>`, such as `class`, `disabled` and `@click`. `@cossackframework/renderer/attributes` has a type for other elements too, for example `InputAttributes`, `AnchorAttributes`, and `GlobalAttributes<HTMLDivElement>` for a plain element. If a component passes no attributes on, list only its own props. Do not add `[key: string]: any`: `cossack check` then finds no wrong prop.

A generic base class passes the type on: `abstract class Field<Props extends FieldProps> extends Cossack<Props>`.

Use it as a tag. Attributes become props, and the content becomes `this.children`:

```typescript
html`<${Button} variant="secondary" @click=${() => this.handleClick()}>Click Me</${Button}>`
```

Listen for browser events with `@click`, not `onClick`. If you choose the class at runtime, use `component(Class, props, children)`. See [Template](./template.md#using-components-in-templates).

You can put shared code in an abstract class that extends `Cossack`, and extend it in pages and components.

## State

A component receives values from its parent in `this.props`. It keeps its own values in `@State` (shared with the server) or `@ClientState` (browser only). See [States](./states.md).

```typescript
@Component()
export class FileUploader extends Cossack<{ uploading?: boolean; onUpload?: (file: File) => void }> {
    @ClientState() selectedFile: File | null = null;

    render() {
        const { uploading = false, onUpload } = this.props;
        return html`
            <input type="file" @change="${(e: any) => this.selectedFile = e.target.files[0]}" />
            <button
                ?disabled="${!this.selectedFile || uploading}"
                @click="${() => onUpload?.(this.selectedFile!)}"
            >Upload</button>
        `;
    }
}
```

A prop does not change a field with the same name. When the parent renders again, the child gets the new props. To send a value to the parent, call a callback prop:

```typescript
// Parent
html`<${FileUploader} onUpload=${(file) => this.upload(file)} />`
```

## Server Actions in Components

A component can have its own `@Server` methods:

```typescript
@Component()
export class Counter extends Cossack {
    @State() count = 0;

    @Server()
    increment() {
        this.count++;
    }

    render() {
        return html`<button @click="${this.increment}">Count: ${this.count}</button>`;
    }
}
```

Each `Counter` on a page has its own state. The server receives the current state with the call, and returns the new state. The state comes from the browser, so check it before you trust it.

In the method, `this.props` has the props of this component. To get them, the server renders the parents again, with their state from the browser. This has two rules:

- The parents must render the component from `@State`, `@Store`, a `server$` field or route params. If they render it from a `@ClientState` field or from a `send: false` field, the call fails with `COSSACK_RPC_NOT_FOUND`.
- Components in a list need props that tell them apart, such as an `id` or the row itself. The server finds the row by its props, so a call reaches the correct row after you sort the list or remove a row.

Check permissions in the method. A row that comes from `@State` has values from the browser.

`this.user`, `this.env` and `this.c` work as in a page. See [Framework Context API](./framework-context.md).

### Where a component's server actions run

`@Component()` accepts the same options as `@Page()`. `transport` decides where the server methods run:

| `transport` | Server methods run |
| :--- | :--- |
| Not set | Where the parent runs: in its live instance if it is a realtime page, layout or component, and over HTTP elsewhere. |
| `'http'` or `'sse'` | Over HTTP. |
| `'websocket'` (with `scope`) | In the component's own live instance, over its own connection. |

### Realtime components

A component with its own `scope` shares one live instance between all pages that use it. This cart badge stays up to date in every tab of a user:

```typescript
// src/components/CartBadge.ts
import { Component, Cossack, Server, State } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { perUser } from '../realtime'; // throws for anonymous users

@Component({ transport: 'websocket', scope: perUser })
export class CartBadge extends Cossack {
    @State() count = 0;

    @Server()
    add() {
        this.count++;
    }

    render() {
        return html`<button @click=${this.add}>Cart (${this.count})</button>`;
    }
}
```

- Export the class from a file in `src/`, and write the options directly in the decorator.
- `scope` is required. If it throws or returns an empty string, the connection is refused.
- The guards of the page, the `middlewares` of the component and the `scope` run for the connection and again for each action.
- The server instance does not see `props`.
- The component must be on the page when the server renders it.

See [Share live state across page files](./websockets.md#share-live-state-across-page-files).

To test components, see [Testing](./testing.md).
