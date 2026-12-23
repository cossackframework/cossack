# The Dashboard Package

`@cossackframework/dashboard` serves the sign-in pages and the dashboard on the database ORM, as described in [package-routes](package-routes.md). Tenants are in [dashboard-tenants](dashboard-tenants.md).

- One tracked source. Edit `packages/dashboard/app/src`. The rest of `packages/dashboard/app` is a development application that `pnpm sync` writes (`pnpm dev:dashboard`). The scaffold template has no shell files, only the list of served paths (`packages/scaffold/src/dashboard-recipe.js`).
- The CMS ships a copy written by its own `pnpm sync`. It replaces a few modules on purpose: `auth-options.ts`, `mail.ts`, `avatars.ts`, `auth-events.ts`, `brand.ts`, `lib/permissions.ts`, `services/rbac.ts` and some of `dashboard/`. One shared copy is not possible, because the shell's relative imports cannot resolve to a different package per project.
- The project keeps its schema: `src/models/`, `src/migrations/`, `src/seeders/`, `src/orm/`, `src/middlewares/orm.ts`. Served code imports the models as `@/models/<Name>`.
- Choices are values. `src/dashboard.config.ts` exports `dashboard: DashboardConfig` (sign-in methods, OAuth providers, modules, security, tenants). Served code reads it only through its `auth-options.ts`. The guard answers 404 for a page whose method or module is off. All account models are always installed, so no served query depends on the recipe.
- A new column needs a migration in the project, so list it in `cossack.hostSteps`.

## Account rules

The store of second factors, limits and links is `services/security.ts`. Application passwords are `services/api-tokens.ts`.

- Every limit is one conditional write, so it holds for simultaneous requests on every database.
- A link's token is kept as a hash and spent in one conditional delete.
- The last administrator and the last network administrator stay. The write itself carries the condition (`services/admin-guard.ts`), with a row lock on PostgreSQL and MySQL.
- An administrator can grant only permissions they hold.
- Expired sessions, challenges, attempts and handoffs are deleted by `purgeExpiredInTurn()` after a request, at most once an hour per process and database. It runs inside the request, because the request's ORM closes with it.
