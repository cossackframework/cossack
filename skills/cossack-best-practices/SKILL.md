---
name: cossack-best-practices
description: Rules and built-in features of the Cossack Framework. Use when you write or change pages, components, services, middleware, forms, data loading or real-time code in a Cossack app.
user-invocable: false
paths:
  - "src/pages/**"
  - "src/components/**"
  - "src/services/**"
  - "src/middlewares/**"
  - "src/App.ts"
  - "src/root.ts"
---

# Cossack Framework Best Practices

One component class runs on the server and in the browser. Before you write custom logic, look for the built-in feature in the table below.

To check the API of the installed version, run these in the app:

```bash
cossack docs --package @cossackframework/core --json                       # guides, under guidance.guides
cossack docs --package @cossackframework/core --symbols --symbol Storage --json   # one signature
```

## Where a method runs

| Method | Runs on | In the browser bundle | Browser can call it |
|---|---|---|---|
| `@Server()` | Server | No | Yes, as RPC |
| `@Client()` | Browser | Yes | Locally |
| `@Shared()` | Where it is called | Yes | Locally |
| No decorator, used as a template event handler | Server | No | Yes, as RPC |
| No decorator, called by a method that the browser keeps | Where it is called | Yes | Locally |
| No decorator, otherwise (also `init()`) | Server | No | No, the call throws |

- Mark every handler `@Client()` or `@Server()`. Do not depend on the default.
- `render`, `head`, `onMount` and `onCleanup` need no decorator.
- Arguments and client state come from the visitor. In each `@Server()` method, validate them (`@Server({ input })`), read the user from `this.user`, and check access to the record.
- Never put secrets in `@Client()`, `@Shared()`, field initializers, or helpers that those call.

## Call the server without `fetch()`

```typescript
@Server({ input: input.number({ integer: true }) })
async loadUser(id: number) {
    const user = await User.findOne({ where: { id } });
    this.name = user?.name ?? ''; // a changed @State field goes to the browser
}

@Client()
async open() { await this.loadUser(42); }
```

Do not add an API route for your own pages. For other programs, write one:

```typescript
// src/pages/api/users.ts → GET /api/users
import { defineApi } from '@cossackframework/framework/api';

export const GET = defineApi({ handler: async ({ c }) => c.json(await User.find()) });
```

Export `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. A plain function, a default export or a class is an error.

A handler with a required `input.body` accepts only JSON, so a form on another site cannot call it. A `POST` handler without `input.body`, or with an optional one, that trusts the session cookie must check `Sec-Fetch-Site` or `Origin`.

For read-only data that `render()` shows, use `server$` instead. See `references/server-client-rpc.md` and `references/server-functions.md`.

## Use the built-in feature

| Need | Use | Reference |
|---|---|---|
| Call the server | `@Server()` method, called as `this.method()` | `server-client-rpc.md` |
| Read-only data for `render()` | `server$(() => query(), { initial })` | `server-functions.md` |
| Database | Models from `@cossackframework/database`, in server code | `database.md` |
| Cache | `cache.remember(key, ttlMs, fn)` in server code | `cache.md` |
| Validation | One schema for `@Server({ input })`, forms and API routes | `validation.md` |
| Forms | `createForm(this, schema, { values, action: this.save })` | `forms.md` |
| Loading state | `this.loading.method`, `loading.ts`, `server$` with `defer: true` | `loading.md` |
| Images | `Image({ src, width, height, alt })` from core | |
| DOM element | `createRef()`, not `querySelector` | `directives.md` |
| Setup in the browser | `onMount()`, and `onCleanup()` to release | `tasks.md` |
| Run on state changes | `@Task`, `@ClientTask`, `@ServerTask`, with `track` | `tasks.md` |
| Run when visible | `@VisibleTask` | `tasks.md` |
| Window and document events | `@OnWindow('resize', { debounce: 150 })`, `@OnDocument` | `decorators.md` |
| Derived value | A plain getter | `decorators.md` |
| Change an object or array in state | Assign a new one: `this.rows = [...this.rows, row]` | `decorators.md` |
| Browser state shared by unrelated components | `createStore()`, `connectStore()` | `reactive-store.md` |
| Logic shared below a layout | `@Page({ services: [...] })`, `@Service()`, `@Inject()` | `services-storage-workflows.md` |
| Buttons, inputs, dialogs | `@cossackframework/ui` | `ui.md` |
| Focus in custom overlays | `focusTrap()`, `focusNext()` | `ui.md` |
| Lists | `.map()`, or `repeat` with a key when rows move | `directives.md` |
| Conditions, classes, styles | A ternary in the template | `directives.md` |
| Two-way binding | `bind` | `directives.md` |
| Cookies | `cookie().get(name)`, `cookie().set(name, value, options)` from core | |
| Animate navigation or a state change | `viewTransitions: true`, `this.startViewTransition()` | `view-transitions.md` |
| Change the page | `this.redirect(url)` on the server, `this.navigate(url)` in the browser. `window.location.assign(url)` only when the App and the layouts must start again | |
| Title and social tags | `head(context)` that returns `HeadValue` | |
| 404 and error pages | `404/index.ts`, `error/index.ts` | `errors.md` |
| Sign-in | `cossack add auth` | `auth.md` |
| Dashboard, CMS, tenants | `cossack add dashboard`, `cossack add cms` | `dashboard-cms.md` |
| Real-time state | `@Page({ transport: 'sse' })` or `'websocket'` | `realtime.md` |
| Middleware | `defineServerMiddleware()` and `@Page({ middlewares })` | `decorators.md` |
| Block leaving a page | `@PreventNavigation()` | |
| Static page | `@Page({ ssg: true })` | |
| Optimistic UI | `@Optimistic('serverMethod')` | `decorators.md` |
| Files and uploads | `Storage` from `@cossackframework/core/storage` | `services-storage-workflows.md` |
| Processes that wait across requests | Workflows (Cloudflare only) | `services-storage-workflows.md` |
| Upgrade, eject, type checks, Vite | `cossack upgrade`, `eject`, `typecheck`, `cossackApp()` | `project-upkeep.md` |

## Component context

| Property | Value |
|---|---|
| `this.c` | Hono request context. Server only |
| `this.user` | The signed-in user. The browser gets only `id`, unless `createApp({ publicUser })` adds fields |
| `this.isServer` | Whether the code runs on the server |
| `this.loading` | Number of running calls by method name |
| `this.props`, `this.children` | Values and content from the parent. `extends Cossack<Props>` types the props |

## Settings and bindings

These are global functions on the server. Do not import them.

| To read | Write |
|---|---|
| A setting | `config('app.url')`, from the files in `src/config/` |
| A variable or a secret | `env('SEARCH_URL')`, only in a file in `src/config/`. It throws when the variable is missing. Optional: `env('SEARCH_URL', '')` |
| A Cloudflare binding | `binding('DB')`, typed in `src/env.d.ts`. It throws when the binding is missing. Optional: `binding('DB', null)` |

## Routes in `src/pages/`

| File | URL |
|---|---|
| `index/index.ts` | `/` |
| `blog/[slug]/index.ts` | `/blog/:slug` |
| `(auth)/login/index.ts` | `/login` |
| `api/hello.ts` | `/api/hello` (API route) |

`layout.ts` wraps all pages below its directory. The file path sets the URL, and `@Page({ route })` throws.

## Templates

```typescript
import { html, component } from '@cossackframework/renderer';

html`
    <p>${this.message}</p>
    <button @click=${this.save} ?disabled=${this.loading.save}>Save</button>
    <input .value=${this.value} />
    ${this.show ? html`<p>Hi</p>` : ''}
    ${component(Child, { prop: 'x' }, 'content')}
`;
```

## Common mistakes

- A component as a tag, such as `<${Card}>`. Write `${component(Card, { ... }, children)}`.
- `init()` with `@State` for data that `render()` only shows. Use `server$`. `init()` is for guards, redirects and state that the user edits.
- Models or `cache` in `@Client()`, `@Shared()` or `render()`. Use them in `@Server()` methods and `server$` loaders.
- A form without `post() { return this.form.post(); }`. It then needs JavaScript.
- `window` or `document` in `@Task`. It also runs during SSR. Use `@ClientTask` or `onMount()`.
- Arrow-function fields or `.bind(this)` for handlers. Methods are bound already.
- `addEventListener`. Use `@On`, `@OnWindow` or `@OnDocument`, which clean up themselves.
- `connectStore()` without a call to its unsubscribe function in `onCleanup()`.
- `focusTrap` on a `<dialog>` (`Modal`, `Sheet`). It traps focus itself.
- User data in module-level variables or stores. All requests on the server share them.
