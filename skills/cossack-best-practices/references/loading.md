# Loading UI

Do not write your own `isLoading` fields.

| When | Use |
|---|---|
| The user navigates to a page | `loading.ts` in the route directory |
| The first load must not wait for `init()` | `loadingTemplate()` with `clientInit()` |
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

## First load

With both methods below, the server skips `init()` and sends the loading template. The browser then runs `clientInit()`. Without `clientInit()`, the server waits for `init()`.

```typescript
@Page()
export default class DataPage extends Cossack {
    @State() data: string[] = [];

    async init() { this.data = await loadItems(); }
    async clientInit() { await this.init(); }

    loadingTemplate() { return html`<div class="skeleton">Loading…</div>`; }
    render() { return html`<ul>${this.data.map(i => html`<li>${i}</li>`)}</ul>`; }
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
