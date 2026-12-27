# The Dashboard Package

`@cossackframework/dashboard` serves the sign-in pages and the dashboard on the database ORM, as described in [package-routes](package-routes.md). Tenants are in [dashboard-tenants](dashboard-tenants.md).

- One tracked source. Edit `packages/dashboard/app/src`. The rest of `packages/dashboard/app` is a development application that `pnpm sync` writes (`pnpm dev:dashboard`). The scaffold template has no shell files, only the list of served paths (`packages/scaffold/src/dashboard-recipe.js`).
- The CMS ships a copy written by its own `pnpm sync`. It replaces a few modules on purpose: `auth-options.ts`, `mail.ts`, `avatars.ts`, `auth-events.ts`, `brand.ts`, `lib/permissions.ts`, `services/rbac.ts` and some of `dashboard/`. One shared copy is not possible, because the shell's relative imports cannot resolve to a different package per project.
- The account tables and their migrations are in `@cossackframework/database/tables`, because only that package is built and used by both the dashboard and the CMS. The project keeps the lists (`src/models/index.ts`, `src/migrations/index.ts`), `src/seeders/`, `src/orm/` and `src/middlewares/orm.ts`. Served code imports the models from the package.
- Choices are values. `src/dashboard.config.ts` exports `dashboard: DashboardConfig` (sign-in methods, OAuth providers, modules, security, tenants). Served code reads it only through its `auth-options.ts`. The guard answers 404 for a page whose method or module is off. All account models are always installed, so no served query depends on the recipe.
- Screens for models. `defineResource()` in the configuration names a model, and `services/resources.ts` turns its ORM metadata into views without functions, so a model never reaches the browser. The pages are `pages/dashboard/[resource]/`. Every call checks the permission and the `only` values again on the server. The CMS copy has no resources.
- A new column is a new migration at the end of `accountMigrations`, with `managed: true`. Never edit a released one. [updates](updates.md) has the rules.

## Account rules

The store of second factors, limits and links is `services/security.ts`. Application passwords are `services/api-tokens.ts`.

- Every limit is one conditional write, so it holds for simultaneous requests on every database.
- A link's token is kept as a hash and spent in one conditional delete.
- The last administrator and the last network administrator stay. The write itself carries the condition (`services/admin-guard.ts`), with a row lock on PostgreSQL and MySQL.
- An administrator can grant only permissions they hold.
- Expired sessions, challenges, attempts and handoffs are deleted by `purgeExpiredInTurn()` after a request, at most once an hour per process and database. It runs inside the request, because the request's ORM closes with it.
