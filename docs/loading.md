---
title: "Loading UI"
description: "Show a skeleton or a spinner during navigation, for slow data and during server calls."
---

# Loading UI

| When | Use |
| :--- | :--- |
| The user navigates to a page | A `loading.ts` file |
| The page must not wait for slow data | [`server$` with `defer: true`](./server-functions.md#slow-data) |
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

## Loading state of a button or form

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
