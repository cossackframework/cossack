---
title: "Lifecycle Tasks & Events"
description: "Run code when a component mounts, changes, or becomes visible, and handle DOM events."
---

# Lifecycle Tasks & Events

| You need to | Use | Runs on |
| --- | --- | --- |
| React to state changes on both sides | `@Task` | Server and browser |
| React to state changes on one side | `@ServerTask` or `@ClientTask` | Server or browser |
| Run setup once | `onMount()` | Browser |
| Wait until an element is visible | `@VisibleTask` | Browser |
| React to client navigation | `onNavigateComplete()` | Browser |
| Release resources | `onCleanup()`, or a function that a task returns | Both |
| Handle events of an element | `@click` in the [template](./template.md#event-binding) | Browser |
| Handle events of the component, document, or window | `@On`, `@OnDocument`, `@OnWindow` | Browser |

## Tasks

A task runs when the component mounts and again after each state change. `track` limits it to the fields that you name:

```typescript
import { ClientTask, Cossack, State } from '@cossackframework/core';

export default class LiveTicker extends Cossack {
    @State() symbol = 'AAPL';
    @State() price = 0;

    @ClientTask({ track: ['symbol'] })
    subscribe() {
        const ws = new WebSocket(`/quotes/${this.symbol}`);
        ws.onmessage = (e) => (this.price = JSON.parse(e.data).price);
        return () => ws.close();
    }
}
```

The returned function is the cleanup. It runs before the next run of the task and when the component is destroyed.

`@Task` also runs during SSR, where `window` and `document` do not exist. Use `@ClientTask` for browser code. The body of a `@ServerTask` is not in the client bundle.

### Tracking Dependencies: the `track` option

`track` takes field names, or paths into a `@Store`:

```typescript
import { Cossack, Task, Store } from '@cossackframework/core';

export default class CheckoutForm extends Cossack {
    @Store()
    form = {
        email: '',
        address: { zip: '' },
    };

    // Runs on mount and when form.email changes, not for other fields.
    @Task({ track: ['form.email'] })
    validateEmail() {
        this.emailValid = /^[^@]+@[^@]+\.[^@]+$/.test(this.form.email);
    }
}
```

- `track: ['form']` runs for every change inside `form`.
- `track: ['form.email']` runs when `form.email` changes or `form` is replaced.
- Without `track`, the task runs after every state change.
- Do not store the same object at two paths of one store. A change is reported under the path that was read first, so a task that tracks the other path does not run.

A name that is not a reactive field of the component throws `COSSACK_TASK_FIELD_UNKNOWN`. Pass the component type to see the mistake in the editor, for example `@Task<SearchPage>({ track: ['query'] as const })`. A path can have up to six parts. For private fields, pass their shape instead: `@Task<{ query: string }>(...)`.

### Async tasks

A task receives an `AbortSignal` and a context. When a tracked field changes or the component is destroyed, the signal aborts. Use `task.commit()` to write results, because it ignores a run that is no longer the latest:

```ts
import { ClientTask, type TaskContext } from '@cossackframework/core';

@ClientTask<SearchPage>({ track: ['query'] as const })
async load(signal: AbortSignal, task: TaskContext<SearchPage>) {
    const response = await fetch(`/search?q=${encodeURIComponent(this.query)}`, { signal });
    const results: SearchResult[] = await response.json();
    task.commit({ results });
}
```

`commit` takes new values for reactive fields only, and returns `false` if it ignored them. The context also has `signal`, `isCurrent`, `task`, `component`, and `trigger`.

If a child class decorates an inherited task method again, its decorator replaces the parent's. Errors in tasks and cleanups are logged.

## @VisibleTask

Runs once for each element that becomes visible:

```typescript
@VisibleTask({ selector: '#chart', threshold: 0.5 })
initChart(element: Element | null, entry: IntersectionObserverEntry | null) {
    drawChart(element);
}
```

| Option | Default | Description |
| --- | --- | --- |
| `selector` | the root of the component | The elements to watch. New matches after a navigation are included. |
| `threshold` | `0` | The visible part, from 0 to 1. |
| `strategy` | `'intersection-observer'` | `'document-ready'` runs once on mount, with `null` arguments. |

Nested components and pages inside the App have no root element of their own, so the task does not run there, even with a `selector`. Use `'document-ready'`, or an `IntersectionObserver` in `onMount()`.

## Lifecycle Methods

```typescript
import { Cossack, Page } from '@cossackframework/core';

@Page()
export default class MyComponent extends Cossack {
    private timer?: ReturnType<typeof setInterval>;

    onMount() {
        this.timer = setInterval(() => console.log('tick'), 1000);
    }

    onCleanup() {
        if (this.timer) clearInterval(this.timer);
    }
}
```

| Hook | Runs |
| --- | --- |
| `get()` | On the server when the page renders, and again before each server method that a browser calls over HTTP. |
| `init()` | On the server when the page renders, after `get()`. It does not run for a server method call. |
| `onMount()` | Once, after the first render in the browser. |
| `onNavigateComplete(pathname)` | After the first load and after each client navigation, on the App, the active layouts, the page, and then the mounted components. |
| `onCleanup()` | Before the component is destroyed. It can return a promise. |

Over HTTP, each server method call creates the page again and gives it the public state from the browser. So load the data to show in `init()`. Use `get()` for what every call needs, such as a private field that server methods read, and keep it fast:

```typescript
@State() title = '';
private project!: Project;

async get() { this.project = await findProject(this.c.req.param('id'), this.user!.id); }
async init() { this.title = this.project.title; }

@Server({ input: input.string({ maxLength: 200 }) })
async rename(title: string) { await this.project.rename(title); }
```

On a WebSocket page, `get()` runs when the server creates the live component, and not for each call.

A page is created again on each navigation, so its `onMount()` runs again. The App, the layouts and the components in them stay, so use `onNavigateComplete()` there, for example to mark the active link of a menu. A component that mounts after the navigation, such as in a list that loads later, gets only `onMount()`.

`destroy()` starts the cleanup, and `await destroyAsync()` waits for it.

## Event decorators

These listeners are removed when the component is destroyed. `@On` listens on the content of the component. On a page or layout, it listens on the whole document.

```typescript
import { Cossack, On, OnDocument, OnWindow } from '@cossackframework/core';

export default class MyComponent extends Cossack {
    @On('click')
    handleClick(event: MouseEvent) {}

    @OnDocument('keydown')
    handleKeydown(event: KeyboardEvent) {
        if (event.key === 'Escape') this.closeModal();
    }

    @OnWindow('resize', { debounce: 150 })
    handleResize() {}

    @OnWindow('scroll', { throttle: 200 })
    handleScroll() {}
}
```

`@OnDocument` and `@OnWindow` accept `throttle` or `debounce` in milliseconds.

## Rate-Limiting Method Calls: `@Debounce` and `@Throttle`

| Decorator | Behavior |
| --- | --- |
| `@Debounce(ms)` | Runs once after `ms` without a call, with the latest arguments. |
| `@Throttle(ms)` | Runs the first call and ignores further calls for `ms`. |

```typescript
@Client()
@Debounce(500)
async runSearch(query: string) {
    this.results = await this.searchServer(query);
}

@Server({ input: input.string({ maxLength: 200 }) })
async searchServer(query: string) {
    return await db.search(query);
}
```

Combine them with `@Client`, `@Server`, or `@Shared`. For event decorators, use the `throttle` and `debounce` options instead. A limited method returns nothing, so do not put them on a method whose result you need. On a `@Server` method they limit the calls that the browser sends.

They only work in the browser, so a client can bypass them. To protect the server, use [`@RateLimit`](/docs/rate-limiting.md).

Methods that are only called through a dynamic callback can be removed from the client bundle. Mark them with `@Client()`. See [Client Bundle & Method Stripping](./client-bundle.md).
