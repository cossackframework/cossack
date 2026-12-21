# Tenants

A tenant is an organization with its own database, members and roles. Accounts are shared:
one person signs in with the same email and password on every tenant they belong to.
Tenants are part of `@cossackframework/dashboard` and are off by default.

A CMS project does not use this: the CMS has a network of sites (`docs/cms/multisite.md`).

## Turn them on

```ts
// src/dashboard.config.ts
export const dashboard: DashboardConfig = {
  tenants: { enabled: true },
};
```

Set `APP_URL` to the application's address. Its host is the **main host**: the main tenant,
where accounts are made and tenants are managed. A tenant answers at `<slug>.<main host>`,
so the main host needs a wildcard DNS record (`*.app.example.com`), and at any domain you
give it on the Tenants screen. Without `APP_URL` every request is the main tenant's.

## What is where

| In the main database | In each tenant's database |
| --- | --- |
| Accounts (`users`, with the password) | A member row in `users` under the account's ID: email and name copied, no password |
| The main host's sessions, OAuth accounts, second factors, passkeys, application passwords | The tenant's sessions, `roles` and `user_roles` |
| `tenants`, `tenant_domains`, `tenant_members`, `tenant_sessions`, `tenant_handoffs`, `tenant_network` | Your own tables |

`tenants`, `tenant_domains` and `tenant_members` each have a `meta` column (JSON, as `users`,
`roles`, `sessions`, `oauth_accounts` and `api_tokens` do) for the project's own data about a
row: a plan, a billing ID, a member's title.

Every database has the same schema: each gets all of the project's migrations. A request
for a tenant's host runs in that tenant's database, so your models and services need no
change. Code that must reach the main database from a tenant's request wraps itself:

```ts
import { accounts, currentTenant } from '@cossackframework/dashboard/app/tenants';

const tenant = currentTenant();          // null on the main host
const total = await accounts(() => User.count());
```

## Managing tenants

Dashboard → Tenants, on the main host, for network administrators:

- **Create** a tenant from a name and an address (`acme`). Its database is opened, the
  migrations run, the main tenant's roles are copied, and you become its administrator.
- **Members**: add an account by its email. On the tenant's own host, Users → Add user does
  the same, and makes the account when the email has none.
- **Domains**: add a host name of the tenant's own and point it at the application. Press
  **Verify**: the application asks the domain for `/.well-known/cossack-tenant` and expects
  the tenant's ID, which it answers itself for every host a tenant asked for. A verified
  domain reaches the tenant. **Make primary** makes it the tenant's address: its other hosts
  redirect there. `tenants: { verifyDomains: false }` skips the check.
- **Archive**: the tenant's hosts answer 503 and its data stays.
- **Delete**: its hosts answer 404. It can be restored for 30 days. After that
  `purgeDeletedTenants()` (from `@cossackframework/dashboard/app/services/tenants`) forgets
  it and returns what it forgot, so a schedule of yours can drop each database.
- **Turn the network off**: only the main host answers, and tenants keep their data.
- **Let accounts register tenants**: a signed-in account then makes tenants of its own on
  Dashboard → Your tenants, at most three a day, and is each one's administrator.

### A tenant's own accounts

An account can also belong to one tenant only. Its password, second factors, application
passwords and sessions are in that tenant's database, and it signs in on that tenant's host
and nowhere else. Such an account is made when someone registers on the tenant's host, and
when the tenant's administrator adds a user whose email no main account has. The tenant's
administrators manage it fully. A member with a main account is managed by its owner; the
tenant chooses its roles.

Passkey sign-in and OAuth are for main accounts only today.

On a tenant's host a member's shared account is changed by its owner only: the tenant's
administrators cannot change its profile, make application passwords for it or remove its
second factors. Email links for a tenant's own account open on that tenant's host.

An account that is not a member of a tenant cannot sign in on its host. A network
administrator can, on every tenant, with every permission: it is a flag on the account (the
first account has it), set on the Tenants screen, and the last one cannot lose it. Only
network administrators see the Tenants screen. The setup page is on the main host only.
A tenant's administrators choose a member's roles; a member's profile, password and sign-in
methods belong to the account's owner.

## Sign-in: per host or shared

```ts
tenants: { enabled: true, signIn: 'host' }    // default
tenants: { enabled: true, signIn: 'shared' }
```

- **`host`**: each tenant's host has its own sign-in page. A person signs in once per host,
  with the same account.
- **`shared`**: people with a main account sign in on the main host. A tenant's host sends a
  visitor there once on its own: someone signed in there comes back with a one-time code
  (one minute, one use, and only in the browser that started), and the tenant's host makes
  its own session from it. Anyone else comes back to the tenant's sign-in page, which signs
  in the tenant's own accounts and links to the main host's sign-in. Signing out on any host
  ends the session on the main host and on every tenant's host.
  A tenant's own domain is run by the tenant, so a code for it is sent only after the visitor
  confirms the tenant and the account on the main host, and never on its own.

Accounts are in the main database in both modes, so the setting can change later. A
tenant's sessions are in its own database; with shared sign-in the main database records
which tenants a session reached. Shared sign-in works for subdomains and for a tenant's own domain, because each host
keeps its own cookie.

## Where a tenant's database is

`src/orm/factory.ts` has `tenantORM(env, tenant)`, written for the project's database. A
tenant's migrations are applied the first time its database is opened in a process.

| Database | A tenant's database | Who creates it |
| --- | --- | --- |
| SQLite (Node) | `tenants/<name>.sqlite` beside the main file | The application, on first use |
| RomeDB file (Node) | `tenants/<name>.romedb` beside the main file | The application, on first use |
| RomeDB service or Cloud | `TENANT_DATABASE_URL`, with `{tenant}` in it | You |
| PostgreSQL, MySQL (Node) | `TENANT_DATABASE_URL`, with `{tenant}` in it | You |
| Turso | `TENANT_DATABASE_URL`, with `{tenant}` in it; `TENANT_DATABASE_TOKEN` | You |
| D1 | The binding `DB_<SLUG>` | You, in `wrangler.jsonc` |
| Hyperdrive | The binding `HYPERDRIVE_<SLUG>` | You, in `wrangler.jsonc` |

`<name>` is the tenant's address with `-` as `_` (`acme-labs` is `acme_labs`). `<SLUG>` is
the address in capitals with `-` as `_` (`DB_ACME_LABS`).

### PostgreSQL and MySQL

Create the database before you create the tenant on the Tenants screen. The application
applies the migrations when it first opens it.

```bash
# .env
TENANT_DATABASE_URL=postgres://app:secret@db.example.com:5432/app_{tenant}
```

```bash
createdb --host db.example.com --username app app_acme
```

```bash
mysql --host db.example.com --user app --password --execute "CREATE DATABASE app_acme"
```

To create the databases of several tenants at once:

```bash
for tenant in acme globex initech; do createdb --host db.example.com --username app "app_$tenant"; done
```

The database user needs the right to create tables in each tenant's database.

## Migrating every tenant

The application applies a tenant's pending migrations when it first opens that tenant's
database in a process. To apply them before the application serves a request, for example in
a deploy step, run one command:

```bash
cossack migration up --tenants       # the main database, then each tenant's
cossack migration status --tenants   # what is applied and pending in each
cossack migration check --tenants    # fails unless every database is up to date
```

The command migrates the main database first and then reads the tenants from it: every
tenant that is not deleted, in the order of their addresses. Each line of a tenant starts with
its address (`[acme] Applied: 0010_create_orders`). A tenant that fails does not stop the
others; the command then exits with an error that names each failed tenant. With `--json`
the result has one entry per tenant under `data.tenants`.

It reads `tenants` in `orm.config.ts`, which a new Node project with sign-in has:

```ts
// orm.config.ts
import { createTenantAdapter, createToolingAdapter, tenantDatabases } from './src/orm/factory';

export default defineConfig({
  adapter: createToolingAdapter,
  // …
  tenants: { list: tenantDatabases, adapter: createTenantAdapter },
});
```

`list` runs in the main database's scope and returns `{ database, slug }` for each tenant;
`adapter` opens one tenant's database. In a project made before this command, add both to
`src/orm/factory.ts`: export the function that `createTenantORMs` takes as `adapter` under
the name `createTenantAdapter`, and add

```ts
import { sql, type TenantDatabase } from '@cossackframework/database';

export async function tenantDatabases(): Promise<TenantDatabase[]> {
  const found = await sql<TenantDatabase>`SELECT ${sql.id('database')}, slug FROM tenants WHERE status <> 'deleted' ORDER BY slug`;
  return found.rows.map(row => ({ database: row.database, slug: row.slug }));
}
```

A tenant's database that the application migrated with a release before this command can
read as changed (`[acme] failed: Applied migration … has a changed checksum`): that release
recorded the built server's text of the migration with its operations. Record the current
checksums once, in every database that reads so:

```bash
cossack migration status --tenants
cossack migration rehash 0001_create_users 0002_create_sessions --tenants
```

One process owns a RomeDB file: with RomeDB files, stop the server before the command. On
Workers (D1, Hyperdrive) a tenant's database is a binding, which the command does not open:
there a tenant is migrated when the application first opens it.

## Files of a tenant

The dashboard stores no files itself. For the application's own uploads, keep each tenant's
files under its own key prefix and let the storage refuse every other key:

```ts
import { Storage } from '@cossackframework/core/storage';
import { inTenantStorage, tenantStoragePrefix } from '@cossackframework/dashboard/app/tenants';

const storage = new Storage({
  provider,
  // Every read, write and delete: only keys of the tenant the request is for.
  authorize: ({ key }) => inTenantStorage(key),
});

const key = `${tenantStoragePrefix()}invoices/${crypto.randomUUID()}`;
```

`tenantStoragePrefix()` is `tenants/<name>/` on a tenant's host (`<name>` as in the table
above) and `main/` on the main host, so a request for one tenant cannot read, replace or
delete a file of another, or of the main tenant. Files stored before, without a prefix, stay
where they are: move them, or keep serving them with a rule of your own.

## Limits today

- A member's email and name in a tenant are copied when they join and are not updated when
  the account changes.
- Nothing purges deleted tenants on a schedule or drops their databases: call
  `purgeDeletedTenants()` from a schedule of yours and drop each returned database.
- The dashboard gives the key prefix and the check for a tenant's files (above); it does not
  move files stored without a prefix, and a deleted tenant's files stay until you delete the
  prefix.
- `cossack migration up --tenants` does not open the tenants of a Workers project (D1 and
  Hyperdrive bindings).
- The Workers bindings (D1, Hyperdrive, RomeDB Cloud) are written and not yet run in a test.
