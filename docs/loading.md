---
title: "Loading UI"
description: "Show a skeleton or a spinner during navigation, first load and server calls."
---

# Loading UI

| When | Use |
| :--- | :--- |
| The user navigates to a page | A `loading.ts` file |
| The first load must not wait for `init()` | `loadingTemplate()` with `clientInit()` |
| The page must not wait for some of its data | [`server$` with `defer: true`](./server-functions.md#slow-data) |
| A `@Server()` method runs | `this.loading.<method>` |

## During navigation: `loading.ts`

Put a `loading.ts` file in a route directory. The browser shows the nearest one while it fetches the next page. It is not used for the first load of the site.

```typescript
// src/pages/dashboard/loading.ts
import { Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

export default class DashboardSkeleton extends Cossack {
  render() {
    return html`<div class="skeleton">Loading dashboard...</div>`;
  }
}
```

## On the first load: `loadingTemplate()` and `clientInit()`

The server normally waits for `init()` before it sends the page. If the page has both `loadingTemplate()` and `clientInit()`, the server skips `init()` and sends the loading template. The browser then runs `clientInit()`, which calls `init()` on the server.

```typescript
import { Cossack, Page, State, html } from '@cossackframework/core';

@Page()
export default class DataPage extends Cossack {
    @State() data: string[] = [];

    async init() {
        this.data = await loadItems();
    }

    async clientInit() {
        await this.init();
    }

    loadingTemplate() {
        return html`<div class="skeleton">Loading...</div>`;
    }

    render() {
        return html`<ul>${this.data.map(item => html`<li>${item}</li>`)}</ul>`;
    }
}
```

`this.loading.init` is set while `init()`, `get()` or `clientInit()` runs. During that time Cossack renders `loadingTemplate()` instead of `render()`.

## During a server call

`this.loading` holds the number of running calls under the name of each `@Server()` method:

```typescript
@Server()
async save() {
    await this.performSave();
}

render() {
    return html`
        <button @click=${this.save} ?disabled=${this.loading.save}>
            ${this.loading.save ? 'Saving...' : 'Save Changes'}
        </button>
    `;
}
```
