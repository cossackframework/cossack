# Layout-Scoped Services

User guide: [services](../docs/services.md).

A layout declares services in `@Page({ services: [...] })` and owns their lifetime. `@Inject(ServiceClass)` resolves on first read from the nearest layout up. A page cannot own services: `cossack check routes` reports `COSSACK_PAGE_SERVICES_UNSUPPORTED`.

## Scopes

`ServiceScope` is a tree. A fresh root scope exists for each SSR request, SSG render and RPC request. The browser has one root scope, and layout scopes live as long as the layout stays on the route stack.

- An inner declaration of the same class hides the outer one.
- A service that no layout declares is an error for `@Inject`, with the scope chain in the message. A duplicate entry, or one without `@Service()`, is an error too.
- `@Inject` works the same in components and services. A service resolves its dependencies when its layout is created, so a missing one fails at once. Two services can inject each other.
- There is no container outside the layouts. `createInstance()` creates a class without arguments and refuses constructor parameters.

## Disposal

- `dispose()` and `destroy()` start cleanup and do not wait. `disposeAsync()` and `destroyAsync()` wait and report failures together. `onDispose()` runs once, and one failing hook does not stop the others.
- SSR and RPC wait for cleanup. A streamed or native response keeps the scope until it ends.
- SSG fails the render when cleanup fails.

## State

A layout serializes its services as `services: { "<slot>": state }` beside its `public` state. The slot is the index in the declaration, because class names differ between the minified client and the server. Only `@State` and `@Store` fields hydrate. Unknown keys are ignored.

A change notifies every component that injected the instance. When navigation keeps a layout, its live services stay, and the new page's SSR state for them is ignored.

## RPC

A service call is not a component call. The client sends to `/crpc` or `/upload`:

```ts
{
  service: { ownerRouteId: string, slot: string },
  componentRouteId: string, // the page the browser is on
  pageParams: Record<string, string>,
  action: string, payload: unknown[], state: object
}
```

The server requires a layout that encloses that page and params that fit the page's route. It runs the page's guards, rebuilds the scopes, restores the allowed state and accepts only methods in `cossack:server-methods`. The reply is `{ _cossack_service_state, _cossack_return?, _cossack_redirect? }`.

## Code

| File in `packages/core/src/shared` | Role |
| --- | --- |
| `service-scope.ts` | Scope tree, slots, disposal, client proxy |
| `service-bootstrap.ts` | State setup, hydration, subscriptions |
| `cossack-service.ts` | Base class: `c`, `user`, `env`, `redirect()` |
| `container.ts` | `createInstance()` and the injected fields |

`packages/framework/src/router.ts` dispatches, and `client/app.ts` keeps or disposes scopes during navigation.
