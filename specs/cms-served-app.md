# The CMS Is Served from Its Package

A CMS project holds no CMS files. `@cossackframework/cms` mounts them as described in [package-routes](package-routes.md), and a release reaches a project as a package version. A project changes the CMS with a plugin, `src/cms.config.ts`, a child theme, or `cossack eject` for one page.

## What is where

| Kind | Files |
| --- | --- |
| Served by the package | Everything under `packages/cms/app/src` that `app/cossack-recipe.json` lists as `served` (the CMS's own) or `shell` (synced from the dashboard package) |
| The project's | `src/cms.config.ts`, `src/stores.client.ts`, `src/bootstrap/middlewares.ts`, the entry files, `src/config/`, the account schema (`orm.config.ts`, `src/orm/`, `src/models/`, `src/migrations/`, `src/seeders/`, `src/middlewares/orm.ts`), plugins and content |

- The host contract is the `cossack.host` list in `packages/cms/package.json`: `cms.config.ts`, `stores.client.ts`, `orm/factory.ts` and the account models. `packages/cms/tests/host-contract.test.ts` fails on any other `@/` import.
- `src/cms.config.ts` names the storage (`cloudflareStorage` or `nodeStorage` from `@cossackframework/cms/storage/*`), the resources and modules, and options such as `reservedPaths`, `blocks`, `settings` and providers. `cms/index.ts` merges them over its defaults.
- `cms/middlewares.ts` exports `cmsMiddlewares` in the order they must run: host, session, principal, sign-in guard. The project lists them and adds its own after.
- `cms/entry.ts` exports `cmsAppOptions`, `cmsScheduled` and `startCmsMaintenance` for the entry files. `cms/worker.ts` exports the Durable Object and Worker classes.
- Maintenance has no request. `cms/maintenance.ts` opens the main ORM from `orm/factory.ts` (`getORM` on Node, `createRequestORM` on Workers) and runs each site's steps in that site's scope.
- `vite.config.ts` is `cossackApp()`. The CMS's part (RomeDB in development, icon sprites, plugin policy and isolation) is `packages/cms/src/vite.js`.
- `cossack typecheck` writes the generated types before it runs `tsc`, because served config is typed by `.cossack/config.d.ts`.

## Rules

- A change that needs an edit in a project file raises `cossack.hostTemplate` and lists it in `hostSteps`. New files go in `hostFiles`.
- Reserved slugs are the CMS's defaults, the first segment of every page file, and the project's `reservedPaths`, so an entry cannot hide a page. `cms/index.ts` reads the names from `virtual:cossack-page-files`. Importing the page registry there makes an import cycle, which `packages/cms/tests/served-import-cycles.test.ts` prevents.
- The default theme is a served plugin. A child theme keeps getting its fixes. An ejected copy needs merges.
