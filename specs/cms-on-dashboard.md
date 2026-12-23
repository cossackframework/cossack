# The CMS on the Dashboard's Accounts and Tenants

The CMS has no account store of its own. It uses the dashboard's `auth.ts`, services and ORM tables, on its own RomeDB instance. CMS sites are the dashboard's [tenants](dashboard-tenants.md). User guide: [multisite](../docs/cms/multisite.md).

## Ports

The CMS library does not import the application. The application fills three ports:

| Port | Defined in `packages/cms/src/server` | Filled by `packages/cms/app/src/cms` |
| --- | --- | --- |
| `PeoplePort`: people, roles, membership | `people.ts` | `people.ts` |
| `SitesStore`: sites and domains | `sites.ts` | `sites.ts` |
| `inSite`, `memberSites`: work in a site's database, and an account's sites | `network.ts` | `index.ts` |

`memoryPeople()` and `memorySites()` are for tests. `createCMS` without `people` uses the first.

## Who stores what

- `cms.users` (`CmsUsers`) is a facade. People and roles come from the port. The CMS keeps only author slugs (`cms_authors`) and field values (`cms/user_fields`, see [cms-field-values](cms-field-values.md)).
- The principal is built in `cms/middleware.ts` from the dashboard's user, or from an application password (`Bearer cms_…`). `Principal` is the only identity the library knows.
- A role's ID is its handle (`admin`, `editor`) and never changes. Its name is for people.
- Counters for forms and comments are the CMS's (`cms_attempts`).
- Two-step sign-in and registration read Settings → General through the CMS's `auth-options.ts`.

## Sites

- A site is a tenant whose ID and slug are the site's ID. Its database holds the ORM tables beside the CMS's. The CMS opens the database, and the project's `tenantORM` runs on that connection.
- `cms/middleware.ts` runs a site's request in the site's database.
- `moveAccount` moves an account between a site and the network. The password and the authenticator app move with it. Passkeys and application passwords are dropped.
- An export leaves out the account tables that hold secrets, the tenant tables and password hashes. An import turns its users into members or into accounts of the site through `PeoplePort.adopt`. Without the application, users are not imported.

`runMaintenance` purges deleted CMS sites. A plain dashboard project must call `purgeDeletedTenants()` itself.
