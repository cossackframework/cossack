---
title: "Client Bundle Security: Method Stripping"
description: "Which methods reach the browser, and which are removed from the client build."
---

# Client Bundle Security: Method Stripping

The client build removes the body of every component method that the browser does not need. Database queries, secrets and business logic therefore stay on the server.

```typescript
@Page()
export default class Todos extends Cossack {
    // Removed: init() runs only on the server.
    async init() { this.todos = await db.todos.findMany(); }

    // Removed: a click calls it on the server.
    @Server()
    async remove(id: number) { await db.todos.delete(id); }

    // Kept: it runs in the browser.
    @Client()
    toggleMenu() { this.menuOpen = !this.menuOpen; }
}
```

Constructors, field initializers, accessors and kept methods do reach the browser. Never put secrets in them.

Statements at the top level of a page file reach the browser too, and so does everything that the file exports. If only server methods use a helper, do not export it, or move it to `src/server/`. The build warns about such an export.

## The Rule

A method is kept in the browser if one of these is true:

- It is a built-in method: `render`, `head`, `onMount`, `onCleanup`, `onNavigateComplete`, `clientInit`, `loadingTemplate`, `startViewTransition`, `escapeHtml`, or the validation methods `getError`, `hasError`, `validateProperty`, `validateAll` and `clearErrors`.
- It has a client decorator: `@Client()`, `@Optimistic()`, `@Computed()`, `@Shared()`, `@On()`, `@OnDocument()`, `@OnWindow()`, `@OnEvent()`, `@Task()`, `@ClientTask()`, `@VisibleTask()`, `@PreventNavigation()` or `@Validate()`.
- A kept method of the same class calls it with `this.method()`. An accessor counts as kept if it has `@Computed()` or a kept method reads it.

`init()` and `get()` are always removed, because they load data on the server. A method with `@Server()` is always removed too, also if it has a built-in name or a client decorator.

### Transitive preservation (helpers called from client-safe methods)

Helpers that a kept method calls directly are kept too, at any depth:

```typescript
onMount() {
    this.setupReveal(); // setupReveal() is kept
}

private setupReveal() { /* ... */ }
```

The build follows only direct calls. If you pass a removed method instead of calling it, as in `items.map(this.row)` or `this.row.bind(this)`, the build fails. Call it (`items.map(item => this.row(item))`) or mark it with `@Client()`.

### Event handlers call the server

A method without a decorator that you use as an event handler runs on the server. Both of these buttons call the server:

```typescript
render() {
    return html`
        <button @click=${this.remove}>Remove</button>
        <button @click=${() => this.remove(item.id)}>Remove</button>
    `;
}
```

The same applies to a function field, such as `remove = async () => {}`.

To run the handler in the browser, mark the method with `@Client()`.

`vite dev` lists the methods that became callable this way. To turn the list off, set `cossackApp({ security: { logRpcEndpoints: false } })` in `vite.config.ts`.

## Calling a removed method

A call to a `@Server` method goes to the server. A call to another removed method throws `App.helper was stripped from the client bundle`. To fix it, mark the helper with `@Client()`, or call it with `this.helper()` from a kept method. Do not add `@Server`, because the code would then run on the server and any visitor could call it.

## Server-only application code

The browser build replaces these modules with stubs:

- `src/server/**`, and `*.server.ts` or `*.server.js` files in `src/`
- `src/jobs/**`, `src/schedules/**` and `src/notifications/**`
- Modules that import a server package, such as `@cossackframework/database`, `@cossackframework/auth` or `node:*`

Use them only in `@Server` methods, `server$` loaders and middleware. A call from the browser throws and names the module. For `src/middlewares/`, see [Middleware in the browser build](./middlewares.md#middleware-in-the-browser-build).

## SSG `generateStaticParams`

`generateStaticParams` runs only during the build, and its body is removed from the browser code:

```typescript
@Page({
  ssg: {
    enabled: true,
    generateStaticParams: async () => {
      const users = await db.select().from('users');
      return users.map((u) => ({ username: u.name }));
    },
  },
})
export default class UserProfile extends Cossack { /* ... */ }
```

Write it in the decorator, or in a `const` object of the same module that the decorator uses. The build fails if it finds the function in another place, for example in options that a function returns.

## Build failures and class discovery

The build treats a class as a component if it extends `Cossack`, `CossackElement` or `CossackService` (also through your own base classes), has `@Page`, `@Component` or `@Service`, or has a `@Server` method.

The build fails, instead of sending server code to the browser, in these cases:

| Cause | Fix |
| --- | --- |
| Browser code still uses a server-only import | Use the import only in server methods. |
| The build cannot find out what a class extends, such as `extends makeBase()` or a TypeScript `paths` alias that Vite does not know | Add `@Page()` or `@Component()`. If the class is not a component, mark its browser methods with `@Client()`. |
| A component class is inside a method of another class | Move it to the top level of the module. |
| `@Server` is on an accessor or a computed name | Use a method with a fixed name. |
| A component extends a class of an installed package that uses Cossack, and has no decorator | Add `@Page()` or `@Component()`. |
| A mixin returns a class with methods that have no decorator | Mark them with `@Server()` or `@Client()`. |
| Browser code imports a file from `src/server/` that is not a script, such as JSON | Import it only in server code. |
| `src/auth.ts` has `export *` | Name the exports. |
| A component is in a `.js` file | Rename it to `.ts`. |

## Development

In development, Vite serves modules separately, so the number and size of the requests do not show the size of a production build.
