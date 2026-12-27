# Tenants

A tenant is an organization with its own database, members, and roles. People use one account for all their tenants. Tenants are part of `@cossackframework/dashboard` and are off by default. CMS projects use [multisite](./cms/multisite.md) instead.

## Turn them on

```ts
// src/dashboard.config.ts
export const dashboard: DashboardConfig = {
  tenants: { enabled: true },
};
```

Set `APP_URL` to the address of the application. Its host is the main host, where you manage tenants. Each tenant answers at `<slug>.<main host>`, so add a wildcard DNS record such as `*.app.example.com`. Without `APP_URL`, every request goes to the main tenant.

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `false` | Turns tenants on. |
| `signIn` | `'host'` | [How people sign in](#sign-in-per-host-or-shared). |
| `verifyDomains` | `true` | `false` skips the test of a tenant's own domain. |

## What is where

| In the main database | In each tenant's database |
| --- | --- |
| Accounts with their passwords, OAuth accounts, second factors, passkeys, and the sessions of the main host | Members (`users`, without a password), `roles`, `user_roles`, and the tenant's sessions |
| `tenants`, `tenant_domains`, `tenant_members`, and other tenant tables | Your own tables |

`tenants`, `tenant_domains`, and `tenant_members` have a JSON column `meta` for your own data.

Every database has the same schema. A request to a tenant's host uses that tenant's database, so your models need no change. To read the main database during such a request, use `accounts`:

```ts
import { accounts, currentTenant } from '@cossackframework/dashboard/app/tenants';

const tenant = currentTenant();          // null on the main host
const total = await accounts(() => User.count());
```

## Managing tenants

Network administrators use Dashboard → Tenants on the main host. The first account is a network administrator and can sign in to every tenant with every permission.

- Create: opens the database, runs the migrations, copies the roles of the main tenant, and makes you the administrator.
- Members: add an account by its email.
- Domains: add a domain and point it at the application, then press Verify. The application requests `/.well-known/cossack-tenant` on that domain. After Make primary, the tenant's other hosts redirect to it.
- Archive: the hosts answer 503, and the data stays.
- Delete: the hosts answer 404. You can restore the tenant for 30 days.
- Let accounts register tenants: each account can then create up to three tenants a day.

Deleted tenants are not removed automatically. Call `purgeDeletedTenants()` from `@cossackframework/dashboard/app/services/tenants` on a schedule. It returns the tenants that it removed, so that you can drop their databases and files.

### A tenant's own accounts

A person who registers on a tenant's host, or whom the tenant's administrator adds with a new email, gets an account that only works on that tenant. The tenant's administrators manage it fully.

For a member with a main account, they only choose the roles. The profile, password, and sign-in methods belong to the account's owner. The email and name are copied when the member joins and are not updated later.

Passkeys and OAuth only work for main accounts.

## Sign-in: per host or shared

- `signIn: 'host'`: people sign in on each tenant's host.
- `signIn: 'shared'`: people with a main account sign in once on the main host, and signing out ends all their sessions. On a tenant's own domain, the visitor must confirm the first time, because the tenant controls that domain.

You can change this setting later.

## Where a tenant's database is

| Database | A tenant's database | Who creates it |
| --- | --- | --- |
| SQLite (Node) | `tenants/<name>.sqlite` beside the main file | The application |
| RomeDB file (Node) | `tenants/<name>.romedb` beside the main file | The application |
| PostgreSQL (Node) | The schema `tenant_<name>` in the main database | The application |
| RomeDB service or Cloud, MySQL | `TENANT_DATABASE_URL`, with `{tenant}` in it | You |
| Turso | `TENANT_DATABASE_URL` and `TENANT_DATABASE_TOKEN` | You |
| D1 | A Durable Object with a SQLite database, in the binding `TENANTS` | The application |
| Hyperdrive | The binding `HYPERDRIVE_<SLUG>` | You, in `cloudflare.config.ts` |

`<name>` is the tenant's address with `_` instead of `-`, and `<SLUG>` is the same in capitals: `acme-labs` becomes `acme_labs` and `HYPERDRIVE_ACME_LABS`. `tenantORM(env, tenant)` in `src/orm/factory.ts` opens the database.

### Cloudflare

The main database is D1. Each other tenant gets a Durable Object with its own SQLite database, so a new tenant needs no deploy. A new project has the class and the binding:

```ts
// src/index.ts
export { SQLiteObject as TenantDatabase } from '@cossackframework/database/durable-object';
```

```ts
// cloudflare.config.ts
env: { TENANTS: bindings.durableObject({ worker: 'my-app', exportName: 'TenantDatabase' }) },
exports: { TenantDatabase: exports.durableObject({ storage: 'sqlite' }) },
```

`sqliteObject(env.TENANTS.getByName(name))` from `@cossackframework/database/cloudflare` opens one. It has the limits of D1: no interactive transactions, and at most 100 parameters in a statement. A batch runs all its statements or none. One database holds up to 10 GB.

To delete a tenant's data, call `await env.TENANTS.getByName(tenant.database).deleteDatabase()`.

### PostgreSQL

The database user must be able to create a schema. A tenant's connection reads only its own schema, so call the functions of an extension by their full name, such as `public.similarity(…)`. Each tenant has its own pool with at most three connections. PgBouncer needs `ignore_startup_parameters = options`.

To use a database per tenant instead, set `TENANT_DATABASE_URL`.

### A database per tenant

Create the database before you create the tenant. The database user must be able to create tables.

```bash
# .env
TENANT_DATABASE_URL=postgres://app:secret@db.example.com:5432/app_{tenant}
```

```bash
createdb --host db.example.com --username app app_acme
```

## Migrating every tenant

The application applies pending migrations when it first opens a tenant's database. To apply them earlier, for example in a deploy step, run:

```bash
cossack migration up --tenants       # the main database, then each tenant's
cossack migration status --tenants
cossack migration check --tenants    # fails unless every database is up to date
```

If one tenant fails, the others continue, and the command exits with an error that names it.

- With RomeDB files, stop the server first, because one process owns a file.
- No test runs tenants on Hyperdrive or RomeDB Cloud yet.
- The command cannot open the bindings of a Workers project. There the application migrates each tenant.

The command needs `tenants` in `orm.config.ts`, which new Node projects have:

```ts
// orm.config.ts
import { createTenantAdapter, createToolingAdapter, tenantDatabases } from './src/orm/factory';

export default defineConfig({
  adapter: createToolingAdapter,
  // …
  tenants: { list: tenantDatabases, adapter: createTenantAdapter },
});
```

In an older project, add both functions to `src/orm/factory.ts`. `createTenantAdapter` is the function that `createTenantORMs` takes as `adapter`. The other one is:

```ts
import { sql, type TenantDatabase } from '@cossackframework/database';

export async function tenantDatabases(): Promise<TenantDatabase[]> {
  const found = await sql<TenantDatabase>`SELECT ${sql.id('database')}, slug FROM tenants WHERE status <> 'deleted' ORDER BY slug`;
  return found.rows.map(row => ({ database: row.database, slug: row.slug }));
}
```

If a tenant fails with `Applied migration … has a changed checksum` after an upgrade from a release before 0.9.10, record the checksums once:

```bash
cossack migration rehash 0001_create_users 0002_create_sessions --tenants
```

## Files of a tenant

Keep the uploads of each tenant under its own prefix, and let the [storage](./storage.md) refuse other keys:

```ts
import { Storage } from '@cossackframework/core/storage';
import { inTenantStorage, tenantStoragePrefix } from '@cossackframework/dashboard/app/tenants';

const storage = new Storage({
  provider,
  authorize: ({ key }) => inTenantStorage(key),
});

const key = `${tenantStoragePrefix()}invoices/${crypto.randomUUID()}`;
```

The prefix is `tenants/<name>/`, or `main/` on the main host. Files that you stored before without a prefix are refused by this rule, so move them.
