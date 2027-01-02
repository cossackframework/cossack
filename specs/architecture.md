# Cossack Framework Architecture

This is the map of the system: the packages, the life of a request, and the invariants each part must keep. Detailed design is in the linked specs. User guides are in `docs/`.

## Packages

Libraries never import `framework` or an application. Core and renderer code uses Web APIs only. Node APIs belong in `node-adapter`, the CLI, the scaffold, and Node-only build entries of `framework`.

| Package | Role |
| --- | --- |
| `core` | Base class, decorators, state, RPC clients, input schemas, and the portable models for jobs, schedules, notifications, storage, workflows and hooks. |
| `renderer` | `html` templates, SSR, hydration, directives, scoped CSS. Core exports the part that applications use, and `removed-exports.ts` in `framework` refuses the second path. |
| `framework` | Router, transports, Vite plugins, client navigation, config, cache, SSG, Durable Objects. |
| `node-adapter` | Hono server, WebSocket runtime, static assets, local storage, email. It depends on core only. |
| `auth` | Sessions, passwords, OAuth, passkeys, two-factor, Turnstile, resource policies. It depends on neither framework nor database. |
| `database` | Active Record ORM, migrations, seeders, SQL adapters. Framework does not depend on it. The application connects the two in `src/middlewares/orm.ts`. |
| `romedb` | RomeDB request bindings with exact write recovery, and RomeDB entities ([romedb-orm](romedb-orm.md)). |
| `dashboard` | Served sign-in pages and dashboard ([dashboard-package](dashboard-package.md), [tenants](dashboard-tenants.md)). |
| `cms` | Served CMS on RomeDB ([cms-served-app](cms-served-app.md), [cms-package-app](cms-package-app.md), [cms-on-dashboard](cms-on-dashboard.md), [invariants](cms-invariants.md)). |
| `ui` | shadcn-inspired components. |
| `studio` | Local database inspector in the browser. |
| `typescript-plugin` | Diagnostics and completions for `html` templates. |
| `scaffold` | Node-only recipe engine. Runtime packages must not import it. |
| `cossack` | The CLI, the MCP server and the Vite preset. |

Structure that crosses packages:

- Vite preset. `vite.config.ts` is `cossackApp()` from `cossack/vite`. A mounted package adds its part through `cossack.vite` in its `package.json` ([Vite plugins](../docs/vite-plugins.md)).
- Served packages. A project lists packages in `package.json#cossack.packages`, and the framework mounts their routes ([package-routes](package-routes.md)). Served code reaches the project only through the `@/` imports named in `cossack.host`.
- Shell sync. The sign-in and dashboard sources live in `packages/dashboard/app/src`. `pnpm sync` copies them into `packages/cms/app`. Edit the dashboard source, never the copy.
- Recipes. A project records its recipe in `package.json#cossack` and no scaffold files ([upgrade-merges](upgrade-merges.md)).
- Shared contracts live in core and framework re-exports them: `runtime-capabilities`, `storage-capabilities`, `CossackRuntimeAdapter`, `transport-routes`, `server-diagnostics`. The scaffold, the CLI and the build then use the same checks without depending on framework.

## Request lifecycle

`createApp()` in `framework/src/router.ts` registers, in this order:

1. Draining of unread request bodies (outermost, needed by workerd).
2. The request context in AsyncLocalStorage (ALS), then the config scope ([config](config.md)).
3. CORS ([cors](cors.md)), then global middleware ([middleware](middleware.md)).
4. Locale, then flash cookies, then static assets. Assets come after global middleware, so auth also protects static HTML.
5. The transports: `/crpc`, `/upload`, `/sse/:componentRouteId`, `/ws/:id`. Their guards run first.
6. Application routes.

### SSR of a page

1. Layout middleware runs from root to leaf, then the page's middleware.
2. The App, the layouts and the page are created and bootstrapped. `init()` runs on the server.
3. The templates render inside-out: `App(RootLayout(...(Page)))`. Rendering repeats until `server$` resources settle, at most 10 passes.
4. `head()` merges from the page through the layouts to the App.
5. The response holds the HTML and the initial state: public state, layout stack, route IDs, locale catalog, and one public user at the root. Client-only state is never in it.

If a component fails, the router renders the nearest `error/index.ts` up the tree. An unknown URL uses the nearest `404/index.ts`.

### In the browser

The page carries its state in `<script type="application/json" id="cossack-state">`, which a Content Security Policy does not block. The client reads it into `window.__INITIAL_STATE__`, creates the same components from it and replaces server methods with proxies. Links become soft navigation: the client fetches the next page's HTML, reads its state and swaps the page. It prefetches on hover and keeps visited pages in a memory cache.

### Calls and state

A call goes through the page's transport: HTTP for `http` and `sse` pages, a WebSocket for `websocket` pages. The server rebuilds the component tree, restores the target's public state, runs the action and returns the new state ([state isolation](state-isolations.md)).

On a WebSocket page, a `@State` change queues a microtask that broadcasts the properties of the changed channels to connected clients. When clients must query again with their own permissions, `broadcastEvent()` and `@OnEvent` send only a signal.

`@State` of a stateful Durable Object page is stored in the object and survives restarts. On Node it is in memory only.

## Code stripping

`framework/src/vite-security-plugin.ts` changes the client build only.

- Methods are server-only unless marked. `@Server` methods and `init()` become RPC stubs. An event handler without a decorator stops the build, so every endpoint is visible in the source.
- Kept: `@Client`, `@Optimistic`, `@Shared` and `@OnEvent` methods, accessors, and the lifecycle methods in `BUILTIN_METHODS`.
- The client build registers the server methods through an injected `__registerServerOnlyMethods()`. Stubs look up `this.__cossack_proxies`.
- `@Shared` methods run on both sides and are never RPC actions.
- Whole modules become stubs: `src/middlewares/`, `src/server/`, `*.server.ts`, `src/config/`, `src/auth.ts`, HTTP handler modules, and modules that import server-only packages or `node:` builtins.
- Input schemas, authorization callbacks and private policy imports of `@Server` are removed, with the imports that become unused.
- The build fails when it cannot parse a file or decide what is safe.

User rules are in [client bundle](../docs/client-bundle.md).

Core imports the private `#cossack-environment` entry. Its browser condition sets `isServer = false`, so bundlers drop server dispatch. The conditions `workerd`, `worker` and `node` come before `browser` because Workers tools can enable both. The renderer's browser entry leaves out the SSR parser (parse5). `/server` always has it.

## Routes

- A page is `<name>/index.ts`. `discoverRoutes` refuses another TypeScript file with a default export below `src/pages`, except for an endpoint. A Markdown page can be a flat file.
- `core/routes` builds URLs. The ID of a page or layout is a hash of its path, so it stays the same between builds. `framework/route-ids` owns route identity, layout ancestry and 404 selection. The Node-only `route-codegen` scans files for Vite and the CLI and writes `.cossack/routes.ts`.
- A module is an endpoint when it exports `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. Each handler has the mark `Symbol.for('cossack.endpoint')`, which `defineApi`, `defineMcp` and the handlers of `auth` set and `RateLimit` keeps. `framework/endpoint` refuses an unmarked handler, a default function and a class without `render()` at registration. The build and `cossack check` report the cases that the source shows (`findEndpointMistake`).
- `core/removed-methods` lists the lifecycle methods that no longer exist, with their replacement.
- Only authored methods of a page become form handlers. Lookup stops before the Cossack base prototype, so a framework default never exposes a verb.
- 404 and error components are found by source path and have no public URL.
- `createApp({ isPluginActive })` decides per request whether a plugin's pages, handlers and RPC targets answer. An inactive plugin answers like an unknown URL before its guards run. Without the option, plugin routes are always live.
- `framework/api` owns declared HTTP contracts (`defineApi`). Parsing and authorization run before the handler, and the output schema runs before serialization.
- `AppDurableObject` uses the same page registry as the router. A WebSocket upgrade can name only registered pages, layouts and realtime components.

## Transport security

- Page and layout guards run before a component or service is created, on every transport, with route params that were checked against the page's route (`framework/src/transports/security.ts`).
- RPC, uploads and WebSocket upgrades require an allowed `Origin`. SSE rejects a disallowed one.
- The server computes the scope key of an SSE or WebSocket target. The browser never chooses it.
- Durable Object proxy requests replace identity headers from the client with the authenticated context.
- Authenticated SSE is authorized again while it is open ([sse](sse.md#live-subscription-authorization)).
- Guards do not replace resource checks. Actions must still check the record they change.

## RPC

### Server input and authorization

Before an action runs, the dispatcher checks that it is in the class's server-method metadata, applies its rate limit, parses input with its `input` schema and runs `@Server({ authorize })`. Only `true` grants access. A native call of the same method on the server skips these gates, so internal callers must check for themselves.

`auth` owns `createResourcePolicy()`. If a record can change between the check and the write, the write must repeat the ownership condition.

### Values

`core/src/shared/rpc-json.ts`, `rpc-files.ts` and `rpc-stream.ts` own the wire values. All transports take one JSON snapshot. `wire.ts` writes `Date`, `Map`, `Set`, `bigint` and a cleared state field as `{ "$cossack": kind, "value": ... }`, so an own field named `$cossack` is rejected. Undefined fields inside an object disappear, array holes become null, and `toJSON` is honored. A reply has only the state fields that differ from the state in the call (`createStateChanges`). `locked-state.ts` signs locked fields per component kind, user and route params, and the browser returns the last signed values as `_cossack_sealed`. Cycles, non-finite numbers, binary values and deep nesting are rejected with a path. `RpcSerialized`, `RpcResult` and `RpcYield` are the matching types.

`/crpc` takes JSON. `/upload` takes multipart data, or `application/vnd.cossack.upload` for a `@Server({ upload: { maxBytes } })` method: one line of JSON (the call and the file's name, type and size), a newline, then the bytes. Guards, limits, input and authorization run while that file is unread.

Default limits: 1 MiB for a JSON request, 32 MiB for an upload request, 1 MiB for a response, a stream frame or a native response body. `rpc.*` options and `@Server({ maxResponseBytes })` (at most 16 MiB) change some of them.

### Streams

Generator actions send NDJSON frames (`application/x-cossack-rpc+ndjson`). A frame has a version, a type, the request ID, public state, and a value or an error. A call runs its action once. The client iterates it or awaits the final result. The client applies final state only at EOF.

A returned `Response` carries `X-Cossack-Rpc-Response: native`. Clients and the SSE coordinator must read this header before the MIME type, so that a native NDJSON body is never parsed as frames.

### Cancellation and lifetimes

- Abort, deadline and iterator return all settle one owner per call. Cancellation frees framework resources. It does not stop application I/O or undo writes. Actions are never replayed.
- A streamed response keeps its components, service scope and request context alive until it ends. Middleware that owns a resource calls `deferCleanup()` on `cossack:response-lifetime`. If it returns true, the response closes the resource.
- Headers are sealed after all middleware ran (`cossack:response-header-state`). Set cookies or flash before returning a generator.

### Rate limits

HTTP and WebSocket calls share one counter per route owner, action class, method and caller. Changing child, socket or request IDs does not reset it. A decision has a 5-second deadline and runs before the action. A store failure rejects the call. The Durable Object store is exact, memory is per process, and KV is approximate. See [rate limiting](../docs/rate-limiting.md).

## State in the browser

### Reactive fields and optimistic updates

Field metadata is collected from parent to child, and a child declaration replaces the parent's whole contract. Request state can set only public `@State` fields. A field changes only when code assigns a value: nothing watches the inside of an object, and a development build reports a nested change.

A call to a child component sends a `targetPath`: the state of each parent, and a kind and prop hashes for each child (`core/src/shared/child-target.ts`). The server renders the parents one after the other and selects the child by kind and props, not by its position. When two children could be meant, it answers `COSSACK_RPC_NOT_FOUND`. It loads the `server$` fields of a parent only when the child is not found without them.

SSR renders in passes until no `server$` field is pending. `ServerRenderPass` keeps the data of child components between the passes.

`core/src/shared/optimistic-state.ts` keeps a ledger per target. Each pending call owns only the fields it changed, so a failure removes that call's preview and nothing else. `optimistic(target)` operations are replayed over the confirmed base in call order. Handlers are never run again. A direct assignment owns the whole field, and one handler cannot mix both on a field. See [optimistic updates](../docs/optimistic.md).

### Resources and tasks

`server$` loaders are compiled into server methods. A resource entry has an identity made of its field and JSON dependencies, and a late result of an older entry is dropped. RPC target rendering does not start resource loads. `reconcile$()` refreshes resources after a failed mutation whose outcome is unknown. It never retries the mutation. Task runs get an abort signal and a `commit` that returns false once the run is superseded.

### URL state and navigation

`core/src/shared/url-state.ts` parses and builds typed query state for pages. RPC methods get query values as arguments, because their own URL is the transport's.

`framework/src/client/navigation-owner.ts` and `client/app.ts` own navigation:

- Imports resolve before the live tree changes, and a newer navigation wins.
- Moving within the same path and page class keeps `@ClientState` drafts and focus. Drafts move through a one-time capability in memory, never through serialized state. A change of user, transport or service owner drops them.
- Retained layouts keep their service instances.
- A blocked or failed back/forward navigation restores the previous history entry.

## Services

Layouts own services. See [service](service.md). There is no service-provider layer ([decision](service-providers.md)).

## Sessions, OAuth and flash

- Auth errors have fixed codes. Raw provider or storage errors never reach responses.
- Session rotation must replace the record atomically, with one winner. Cookies are set after the storage write succeeds.
- A session has a random public reference that survives rotation. Only that reference, timestamps and origin information reach the dashboard.
- OAuth state is stored before the cookie is issued and consumed by one conditional delete before the token exchange. Reading and then deleting is not enough.
- Flash cookies are signed, not encrypted, and live 30 seconds. A page read deletes the cookie. Nothing stores them, so a copied cookie shows its message again until it expires. `flashInput()` copies only the listed scalar fields and never credentials.

## Cache, jobs, schedules, notifications, storage

- Cache: [cache](cache.md).
- `core/jobs` owns the registry, delivery and the SQL ledger. `framework/jobs` re-exports the D1 names. Leases and fencing stop duplicate runs of a claim, but external effects are not exactly-once.
- `core/schedules` declares schedules and dispatches jobs. It has no clock: Cloudflare Cron calls it, and Node needs an external scheduler or a loop in the application.
- `core/notifications` writes a marker before it sends. An attempt with an unknown result becomes `unknown` and is not sent again.
- `core/storage` owns the object-storage contract, byte limits and signed URLs. Adapters: `node-adapter/storage`, `framework/storage/r2`, `framework/storage/s3`.
- `core/workflows` owns types, clients and the test adapter. Cloudflare owns step persistence and retries. `framework/workflows` is the Worker entry, and `framework/workflows/provider` is the client for server code.

## Rendering contracts

- SSR writes `.value` into the HTML: an attribute for inputs, text for textareas, `selected` for selects. Bind `.value` on a textarea. Do not interpolate its children.
- `component()` accepts only declared props. UI wrappers type native attributes and events and keep their own props apart.
- UI choice controls take the disabled style from the native input, so a disabled `fieldset` works. `DataTable` is controlled: the parent owns queries, rows and the selected IDs.

## Durable Object readiness

`core/src/shared/CossackDurableObject.ts` keeps one pending initialization. Joins, messages and state reads wait for it. A failed start is disposed, and the next one uses a fresh component. Restored state comes only from storage.

## Node hosting

`nodeApplication()` serves the built client, creates bindings and installs shutdown: on SIGTERM or SIGINT it stops listening, drains responses and closes the WebSocket runtime within 10 seconds, then destroys what is left. Importing the adapter installs no process handlers. `node-adapter/vite` serves the application in development without importing framework.

## Development tools and logs

- The CLI and the MCP server share static inspection services (`cossack/src/*-service.js`). They read source and manifests and do not run application modules. MCP requests run in isolated workers. This is not a sandbox for an untrusted repository. See [local agent tools](../docs/local-agent-tools.md).
- `core/devtools` records RPC and navigation events without payloads, URLs or state. Production builds remove it. `cossackPages({ developmentTraces: true })` stores sessions for the CLI and MCP. See [development traces](../docs/development-traces.md).
- The router's failure logs hold a fixed code, a request ID, the route template and the class, code and stack of the error, not its message or the request's data. See [server logging](../docs/server-logging.md).
- Build budgets are Node-only. They run `cf workers check` on the build output. See [build budgets](../docs/build-budgets.md).

## Tests

`pnpm build`, then `pnpm typecheck` and `pnpm test:unit`. E2E tests: `pnpm test:e2e`. One package: `pnpm --filter <package> exec vitest run <file>`. See `AGENTS.md` for the CLI integration tests, which must run through pnpm.
