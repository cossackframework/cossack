# Middleware

User guide: [middleware](../docs/middlewares.md).

| Kind | Declared in | Runs |
| --- | --- | --- |
| Global | the array in `src/bootstrap/middlewares.ts`, then mounted packages' and plugins' lists | on every request, after the config scope and CORS, before locale |
| Route | `@Page({ middlewares })` on a layout, page or realtime component | on the route and on its transport calls |

## Route guards

`@Page` stores the function references in the `page:options` metadata of the class. `getMiddlewares(path)` in `packages/framework/src/router.ts` collects them from the root layout to the leaf layout, then the page. A child cannot skip or reorder its parents' middleware.

The same stack runs for:

- SSR `GET`, including the fetches of soft navigation
- `post`, `put`, `patch` and `delete` methods of an HTTP page
- `/crpc`, `/upload`, `/sse` and `/ws`, through `protectTransport` (`packages/framework/src/transports/security.ts`), before any component exists.

For a transport call the server decides whose guards run:

| Target | Guards |
| --- | --- |
| Page | the page's stack |
| Layout component or layout service over RPC | the stack of the page the browser is on, which must be under that layout |
| Layout with its own WebSocket | the layout's stack |
| Realtime component | the page's stack, then the component's own guards |
| `App` | its own guards |

The client's route params are checked against the page's route first. Guards see the transport's path. `transportGuardPath`, `transportTargetPath` and `transportAction` name the page, the code's file and the action. A redirect from a guard becomes `{ _cossack_redirect }` in an RPC response.

A plugin's global middleware runs only while the plugin is active for the request.

## In the client bundle

The browser's page module still imports its middleware. The security plugin replaces every module in `src/middlewares/` with an inert stub, so no server import reaches the browser. `defineServerMiddleware()` returns its handler unchanged and only states the intent.

## Module loading

`virtual:cossack-pages` holds the pages and layouts, and `virtual:cossack-page-files` only the sorted route keys. Code that a layout imports must read names from the second: importing the registry there makes a cycle, and in development Vite can then return `undefined` for an import that has not run.
