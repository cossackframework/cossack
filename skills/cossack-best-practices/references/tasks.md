# Tasks and lifecycle

| Need | Use | Runs on |
|---|---|---|
| React to state changes | `@Task` | Server and browser |
| The same, on one side | `@ServerTask`, `@ClientTask` | Server or browser |
| Setup once | `onMount()` or `@On('mount')` | Browser |
| Wait until an element is visible | `@VisibleTask` | Browser |
| React to navigation | `onNavigateComplete(pathname)` in the App component | Browser |
| Release resources | `onCleanup()`, or a function that a task returns | Both |

A task runs on mount and after each state change. Limit it with `track`:

```typescript
import { ClientTask, Cossack, State } from '@cossackframework/core';

export default class LiveTicker extends Cossack {
    @State() symbol = 'AAPL';
    @State() price = 0;

    @ClientTask({ track: ['symbol'] })
    subscribe() {
        const ws = new WebSocket(`/quotes/${this.symbol}`);
        ws.onmessage = (e) => (this.price = JSON.parse(e.data).price);
        return () => ws.close(); // before the next run, and on destroy
    }
}
```

## `track`

- It takes field names or store paths: `['user', 'form.email']`. It does not take values such as `[this.user]`.
- `['form']` runs for every change in `form`. `['form.email']` runs when `form.email` changes or `form` is replaced.
- Do not store the same object at two paths of one store. The change is reported under only one path.

## Async tasks

A task gets an `AbortSignal` and a context. `task.commit()` ignores the result of an old run:

```ts
import { type TaskContext } from '@cossackframework/core';

@ClientTask<SearchPage>({ track: ['query'] as const })
async load(signal: AbortSignal, task: TaskContext<SearchPage>) {
    const response = await fetch(`https://api.example.com/search?q=${encodeURIComponent(this.query)}`, { signal });
    task.commit({ results: await response.json() });
}
```

## `@VisibleTask`

```typescript
@VisibleTask({ selector: '#chart', threshold: 0.5 })
initChart(element: Element | null) { drawChart(element); }
```

| Option | Default |
|---|---|
| `selector` | The root element of the component |
| `threshold` | `0` (from 0 to 1) |
| `strategy` | `'intersection-observer'`. `'document-ready'` runs once on mount |

In nested components and in pages inside the App, the observer does not run. Use `'document-ready'`, or an `IntersectionObserver` in `onMount()`.

## Mistakes

- `window` or `document` in `@Task`. They do not exist during SSR.
- `tracker` instead of `track`.
- A task to load data for `render()`. Use `server$` with `deps`.
- `@On('navigate-complete')` in a page or layout. It runs only in the App.
