# Reactive store

`createStore` holds browser state that unrelated components share, such as a theme or an open command palette.

```typescript
import { Cossack, Component, ClientState, createStore, connectStore } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';

export const themeStore = createStore<'light' | 'dark'>('light');

@Component()
export class ThemeBadge extends Cossack {
    @ClientState() theme: 'light' | 'dark' = 'light';
    private unsubscribe?: () => void;

    onMount() { this.unsubscribe = connectStore(themeStore, this as any, 'theme'); }
    onCleanup() { this.unsubscribe?.(); }

    render() { return html`<span>${this.theme}</span>`; }
}
```

| Method | Use |
|---|---|
| `get()`, `set(value)` | Read and replace |
| `update(current => next)` | Return a new value. If you change the old object and return it, nobody is notified |
| `subscribe(listener)` | Calls the listener now and on each change. Returns the unsubscribe function |

Never keep user or request data in a module-level store. On the server, all requests share it. A change on the server also does not reach the browser, so do not call `set()` in `@Server()` methods.

| State | Use |
|---|---|
| Of one component | `@State`, `@ClientState` |
| From a parent to its descendants | Props, or `createContext` with `this.provide()` and `this.consume()`. A consumer does not update when the value changes |
| Shared below a layout, also on the server | A `@Service()` in `@Page({ services })` |
| Browser state across the page | `createStore` |
