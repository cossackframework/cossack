---
title: "Services & Dependency Injection"
description: "Share state and business logic between the pages and components below a layout."
---

# Services & Dependency Injection

A service holds business logic and reactive state that several pages or components share. A layout owns the service, and every page and component below it can inject the same instance.

## Basic Usage

Decorate the class with `@Service()`. Extend `CossackService` if its server methods need the current request.

```typescript
// src/services/DashboardService.ts
import {
    CossackService,
    Service,
    Shared,
    State,
    Store,
    Server,
} from '@cossackframework/core';

interface Env {
    API_URL: string;
}

@Service()
export class DashboardService extends CossackService<Env> {
    @State() count = 0;
    @Store() filters = { query: '', archived: false };

    @Server()
    async increment(): Promise<number | Response> {
        if (!this.user) return this.redirect('/login');

        this.count++;
        return this.count;
    }

    @Shared()
    formatCount(): string {
        return `Count: ${this.count}`;
    }
}
```

Declare it in the layout's `services` array:

```typescript
// src/pages/dashboard/layout.ts
import { Cossack, Inject, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { DashboardService } from '../../services/DashboardService';

@Page({ services: [DashboardService] })
export default class DashboardLayout extends Cossack {
    @Inject(DashboardService)
    private dashboard!: DashboardService;

    render() {
        return html`
            <aside>${this.dashboard.formatCount()}</aside>
            ${this.children}
        `;
    }
}
```

Inject it in any page, layout, or nested component below that layout:

```typescript
// src/pages/dashboard/index.ts
import { Cossack, Inject, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
import { DashboardService } from '../../services/DashboardService';

@Page()
export default class DashboardPage extends Cossack {
    @Inject(DashboardService)
    private dashboard!: DashboardService;

    render() {
        return html`
            <button @click=${() => this.dashboard.increment()}>
                ${this.dashboard.formatCount()}
            </button>
        `;
    }
}
```

If no layout above the consumer declares the service, the framework throws an error that names it. Services are not discovered automatically. They are usually kept in `src/services/`.

## Scope and Lifetime

Each declaration creates one instance per layout. All consumers render again when a `@State` field or a `@Store` value of the service changes.

- On the server, every request and every SSG page gets a new instance, so requests do not share state. On a `durable-object` page, the instance lives as long as the page's Durable Object or Node instance.
- In the browser, the instance stays while the user navigates between pages below the layout. It is disposed when the user leaves that layout.
- While a service action runs, `this.loading.<action>` is set on every consumer of that service.

Use `onDispose()` for cleanup. It can return a promise.

```typescript
@Service()
export class SearchService {
    private controller = new AbortController();

    onDispose() {
        this.controller.abort();
    }
}
```

SSR, RPC, and SSG wait for this cleanup. If it fails, SSG fails the build and SSR logs the failure. In your own code, call `await component.destroyAsync()` to wait for the cleanup of a component and its services.

## Nested Layouts and Shadowing

The nearest layout wins. A nested layout can declare the same class to get its own instance:

```typescript
// src/pages/dashboard/layout.ts
@Page({ services: [PreferencesService] })
export default class DashboardLayout extends Cossack {}

// src/pages/dashboard/admin/layout.ts (gets its own instance)
@Page({ services: [PreferencesService] })
export default class AdminLayout extends Cossack {}
```

## Request-Aware Services

`CossackService<Env>` gives server methods:

| Member | Purpose |
| :--- | :--- |
| `this.c` | The Hono request context with the Cossack helpers. |
| `this.user` | The signed-in `User`, or `undefined`. |
| `this.env` | The runtime bindings, typed by `Env`. |
| `this.redirect(url, status?)` | Returns a redirect response. |

Do not keep these values in a module-level variable or a singleton, because they belong to one request.

## Reactive State and Hydration

Services support `@State()`, `@Store()`, `@Server()`, `@Shared()`, `@Client()`, and `@Computed()`, as components do. See [State Management](./states.md) for the types of values that state can hold. A service and its consumer can use the same member names.

## Server Actions

A `@Server()` method of an injected service runs on the server when the browser calls it. The guards of the current page and its layouts run first, and `this.c.req.param()` returns the page's params. The page, its params, and the service state come from the client, so validate them as input.

Only `@Server()` methods can be called from the browser.

To iterate or cancel a streaming service method, use `rpc$(this.service.action(...))`. See [server calls and client types](./rpc.md) and [cancel a stream](./optimistic.md#cancel-a-stream).

## Service Dependencies

A service can inject other services through its constructor. Declare them in the same layout or in a layout above it. Circular dependencies fail.

```typescript
@Service()
export class AuditService {
    @Server()
    record(message: string) {
        // Persist the audit event.
    }
}

@Service()
export class BillingService {
    constructor(private audit: AuditService) {}

    @Server()
    async charge(amount: number) {
        this.audit.record(`Charging ${amount}`);
        // Process the charge.
    }
}

@Page({ services: [AuditService, BillingService] })
export default class BillingLayout extends Cossack {}
```

## Constructor injection in components

A component can also inject a service through its constructor: `constructor(private logger: LoggerService) { super(); }`. If a layout declares the service, the component gets that instance. Otherwise a global container creates it and follows `@Service({ scope: 'singleton' | 'transient' })`. The default is `'singleton'`.

Every request in the process shares an undeclared singleton, so do not keep request or user data in it. A component that injects an undeclared singleton with `@State` or `@Store` fields fails at startup. Declare the service in a layout, or use `scope: 'transient'`.

## `services` Is Not `scope`

`services` declares shared logic and state. `scope` in `@Page` selects the SSE scope or real-time instance that a page connects to. See [SSE scope](./sse.md#scope).

For UI state in the browser that does not belong to a layout, such as a theme or toasts, use [`createStore()`](/docs/reactive-store.md).
