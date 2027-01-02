# Loading UI

Do not write your own `isLoading` fields.

| When | Use |
|---|---|
| The user navigates to a page | `loading.ts` in the route directory |
| The page must not wait for slow data | `server$` with `defer: true` |
| A `@Server()` method runs | `this.loading.<method>` |

## Navigation

```typescript
// src/pages/dashboard/loading.ts
import { Cossack } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

export default class DashboardSkeleton extends Cossack {
    render() { return html`<div class="skeleton">Loading dashboard…</div>`; }
}
```

## Slow data

The server sends the page with `initial`, and the browser loads the data after the first render.

```typescript
@Page()
export default class DataPage extends Cossack {
    items = server$(async () => loadItems(), { initial: [], defer: true });

    render() {
        const items = this.resourceStatus$('items');
        if (items.state === 'pending') return html`<div class="skeleton">Loading…</div>`;
        return html`<ul>${items.value?.map(item => html`<li>${item}</li>`)}</ul>`;
    }
}
```

## Server calls

```typescript
@Server()
async save() { /* ... */ }

render() {
    return html`
        <button @click=${this.save} ?disabled=${this.loading.save}>
            ${this.loading.save ? 'Saving…' : 'Save'}
        </button>
    `;
}
```

`this.loading.save` is the number of running calls. `@Client()`, `@Shared()` and task methods are not counted.
